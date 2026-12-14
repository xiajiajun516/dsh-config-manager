/**
 * Sync 2.0 数据面「往返次数」基准（只读、纯内存、无网络）。
 *
 * 为什么需要它：同步的墙钟不由字节数决定，而由「对象数 × 每对象往返次数 ÷ 并发」决定。
 * 本脚本用真实 `createSectionExecutor` 跑 push / pull，配一个带人造时延、会真的执行
 * 条件写断言的假 provider，把「多少字节要走多少次往返」变成可复核的数字。
 *
 * 运行：node scripts/bench/sync-v2-roundtrips.ts [--objects=200] [--rtt=50] [--concurrency=8]
 * 输出：每场景一行 JSON（方法计数、总往返、实测墙钟、按往返算的理论串行墙钟）。
 */
import { createSectionExecutor, configuredObjectConcurrency, DEFAULT_OBJECT_CONCURRENCY } from '../../src/sync/v2/engine/executor.ts';
import type { LocalSectionSnapshot, LocalSectionSource } from '../../src/sync/v2/engine/executor.ts';
import type { SectionExecutionContext } from '../../src/sync/v2/coordinator/sync-group.ts';
import type { ManifestV2, ProviderCapability, RemoteObjectRef, SyncProvider } from '../../src/sync/v2/contracts.ts';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../../src/sync/v2/contracts.ts';
import { hashBytes } from '../../src/sync/v2/core/handlers/conflict.ts';
import { providerConflict } from '../../src/sync/v2/providers/errors.ts';
import type { ObjectListOutcome } from '../../src/sync/v2/providers/listing.ts';
import { SyncTransportError } from '../../src/sync/transport.ts';

function argOf(name: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (hit === undefined) return fallback;
  const value = Number(hit.split('=')[1]);
  return Number.isFinite(value) ? value : fallback;
}

const OBJECTS = argOf('objects', 200);
const RTT_MS = argOf('rtt', 50);
const CONCURRENCY = argOf('concurrency', DEFAULT_OBJECT_CONCURRENCY);
const SECTION = 'pluginData' as const;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const utf8 = new TextEncoder();

const calls: Record<string, number> = {};
function count(method: string): void {
  calls[method] = (calls[method] ?? 0) + 1;
}

const keyOf = (i: number): string => `${SECTION}/file-${String(i).padStart(4, '0')}.json`;
const remoteBody = (i: number): Uint8Array => utf8.encode(`{"n":${i}}`);
const localBody = (i: number): Uint8Array => utf8.encode(`{"n":${i},"v":2}`);

interface FakeOptions {
  readonly capabilities: readonly ProviderCapability[];
  /** 是否实现 `readWithVersion`（一次往返拿到字节 + 版本）。 */
  readonly atomicVersionRead: boolean;
  /** 列举是否带内容身份摘要（S3/WebDAV 带 ETag；加密栈不带）。 */
  readonly listingCarriesHash: boolean;
  /** 列举是否带版本令牌。`false` = 复刻改造前的路径（取版本 → 读全文 → 复核版本）。 */
  readonly listingCarriesVersion?: boolean;
  /** 远端现状：none = 空，seeded = 与 v1 内容一致。 */
  readonly remote: 'none' | 'seeded';
}

/** 内存远端 + 人造时延；每个方法开头 sleep(RTT_MS) 并计数。 */
function makeFakeProvider(options: FakeOptions): SyncProvider {
  const store = new Map<string, Uint8Array>();
  const versions = new Map<string, string>();
  let versionSeq = 0;
  const caps = new Set<ProviderCapability>(options.capabilities);
  const capabilitySet: ReadonlySet<ProviderCapability> = Object.freeze(caps);

  if (options.remote === 'seeded') {
    for (let i = 0; i < OBJECTS; i += 1) {
      store.set(keyOf(i), remoteBody(i));
      versionSeq += 1;
      versions.set(keyOf(i), `v${versionSeq}`);
    }
  }

  const refOf = (key: string, bytes: Uint8Array): RemoteObjectRef => {
    const ref: Record<string, unknown> = { key, size: bytes.byteLength };
    if (options.listingCarriesVersion !== false) ref['version'] = versions.get(key);
    if (options.listingCarriesHash) ref['hash'] = hashBytes(bytes);
    return ref as unknown as RemoteObjectRef;
  };

  const missing = (key: string): SyncTransportError => new SyncTransportError(`not found: ${key}`, { kind: 'notfound', retryable: false });

  const provider = {
    id: 'fake',
    kind: 's3' as const,
    capabilities: capabilitySet,
    async connect(): Promise<void> {},
    async test() {
      return { ok: true, message: 'ok', capabilities: capabilitySet };
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      count('list');
      await sleep(RTT_MS);
      return [...store].filter(([k]) => k.startsWith(prefix)).map(([k, b]) => refOf(k, b));
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      count('listDetailed');
      await sleep(RTT_MS);
      // 空 store 且本次不是「远端已有」⇒ 对象根不存在（首次推送）。
      if (store.size === 0 && options.remote === 'none') return { kind: 'missing' };
      const objects: RemoteObjectRef[] = [];
      for (const [k, b] of store) if (k.startsWith(prefix)) objects.push(refOf(k, b));
      return { kind: 'ok', objects };
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      count('read');
      await sleep(RTT_MS);
      const bytes = store.get(ref.key);
      if (bytes === undefined) throw missing(ref.key);
      return bytes;
    },
    async write(key: string, body: Uint8Array, opts?: { ifMatch?: string; ifNoneMatch?: string }): Promise<RemoteObjectRef> {
      count('write');
      await sleep(RTT_MS);
      const current = versions.get(key);
      // 真做条件写断言：假 provider 不执行断言就等于把 CAS 测成假通过。
      if (opts?.ifNoneMatch === '*' && current !== undefined) {
        throw providerConflict('fake', key, 'conditional write assertion failed: object exists');
      }
      if (opts?.ifMatch !== undefined && opts.ifMatch !== current) {
        throw providerConflict('fake', key, `conditional write assertion failed: version ${current ?? 'none'} != ${opts.ifMatch}`);
      }
      store.set(key, body);
      versionSeq += 1;
      versions.set(key, `v${versionSeq}`);
      return refOf(key, body);
    },
    async remove(key: string): Promise<void> {
      count('remove');
      await sleep(RTT_MS);
      store.delete(key);
      versions.delete(key);
    },
    async getVersion(key: string): Promise<string | undefined> {
      count('getVersion');
      await sleep(RTT_MS);
      const version = versions.get(key);
      if (version === undefined) throw missing(key);
      return version;
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok';
    },
  } as SyncProvider & {
    readWithVersion?(ref: RemoteObjectRef): Promise<{ bytes: Uint8Array; version: string | undefined }>;
  };

  if (options.atomicVersionRead) {
    provider.readWithVersion = async (ref: RemoteObjectRef) => {
      count('readWithVersion');
      await sleep(RTT_MS);
      const bytes = store.get(ref.key);
      if (bytes === undefined) throw missing(ref.key);
      return { bytes, version: versions.get(ref.key) };
    };
  }

  return provider;
}

function buildManifest(files: Map<string, Uint8Array>): ManifestV2 {
  const objects: Record<string, unknown> = {};
  for (const [path, bytes] of files) {
    objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' };
  }
  const sections: Record<string, unknown> = {
    [SECTION]: { hash: hashBytes(utf8.encode('section')), objectCount: files.size, encrypted: false },
  };
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'group-a',
    generation: 1,
    parentGeneration: 0,
    createdAt: '2026-12-14T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'fake',
    objects,
    tombstones: {},
    sections,
    capabilitiesUsed: [],
  } as unknown as ManifestV2;
}

function makeLocal(mode: 'empty' | 'v2'): LocalSectionSource {
  const files = new Map<string, Uint8Array>();
  if (mode === 'v2') for (let i = 0; i < OBJECTS; i += 1) files.set(keyOf(i), localBody(i));
  const manifest = buildManifest(files);
  return {
    async scan(): Promise<LocalSectionSnapshot> {
      return {
        manifest,
        async read(p) {
          const bytes = files.get(p);
          if (bytes === undefined) throw new Error(`no local object ${p}`);
          return bytes;
        },
      };
    },
    async writeObject(_section, path, body) {
      files.set(path, body);
    },
    async removeObject(_section, path) {
      files.delete(path);
    },
  };
}

/** 基线 = 远端那份（v1 内容）⇒ 本机 v2 属于「单侧改动」。 */
function makeBaseline(): ManifestV2 {
  const files = new Map<string, Uint8Array>();
  for (let i = 0; i < OBJECTS; i += 1) files.set(keyOf(i), remoteBody(i));
  return buildManifest(files);
}

const BASE_CAPS: readonly ProviderCapability[] = ['read', 'write', 'delete', 'list', 'conditional-write', 'object-version'];

interface Scenario {
  readonly name: string;
  readonly direction: 'push' | 'pull';
  readonly local: 'empty' | 'v2';
  readonly withBaseline: boolean;
  readonly fake: FakeOptions;
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'push 首次（全是新建）',
    direction: 'push',
    local: 'v2',
    withBaseline: false,
    fake: { capabilities: BASE_CAPS, atomicVersionRead: true, listingCarriesHash: true, remote: 'none' },
  },
  {
    name: 'push 增量（远端未变，本机改了）',
    direction: 'push',
    local: 'v2',
    withBaseline: true,
    fake: { capabilities: BASE_CAPS, atomicVersionRead: true, listingCarriesHash: true, remote: 'seeded' },
  },
  {
    name: 'push 增量（列举不带版本 ⇒ 改造前的 3 次校验往返）',
    direction: 'push',
    local: 'v2',
    withBaseline: true,
    fake: { capabilities: BASE_CAPS, atomicVersionRead: true, listingCarriesHash: true, listingCarriesVersion: false, remote: 'seeded' },
  },
  {
    name: 'push 无基线且两侧不同 ⇒ 拒绝覆盖（P0-01 红线，恒 1 次往返）',
    direction: 'push',
    local: 'v2',
    withBaseline: false,
    fake: { capabilities: BASE_CAPS, atomicVersionRead: true, listingCarriesHash: true, remote: 'seeded' },
  },
  {
    name: 'pull 首次（本机全空）',
    direction: 'pull',
    local: 'empty',
    withBaseline: false,
    fake: { capabilities: BASE_CAPS, atomicVersionRead: true, listingCarriesHash: true, remote: 'seeded' },
  },
];

const CONTEXT: SectionExecutionContext = {
  groupId: 'group-a',
  mode: 'manual',
  direction: 'push',
  trigger: 'manual',
};

async function runScenario(scenario: Scenario, concurrency: number): Promise<void> {
  for (const key of Object.keys(calls)) delete calls[key];
  const provider = makeFakeProvider(scenario.fake);
  const local = makeLocal(scenario.local);
  const baseline = scenario.withBaseline ? makeBaseline() : null;
  const executor = createSectionExecutor({
    providers: [provider],
    local,
    concurrency,
    ...(baseline === null ? {} : { getBaseline: async () => baseline }),
  });
  const started = process.hrtime.bigint();
  const result = await executor.execute(
    { sectionId: SECTION, providerId: 'fake' },
    { ...CONTEXT, direction: scenario.direction },
  );
  const wallMs = Number(process.hrtime.bigint() - started) / 1e6;
  const roundTrips = Object.entries(calls).reduce((sum, [, n]) => sum + n, 0);
  process.stdout.write(`${JSON.stringify({
    scenario: scenario.name,
    concurrency,
    objects: OBJECTS,
    rttMs: RTT_MS,
    status: result.status,
    calls,
    roundTrips,
    roundTripsPerObject: Number((roundTrips / OBJECTS).toFixed(2)),
    measuredWallMs: Math.round(wallMs),
    theoreticalSerialMs: roundTrips * RTT_MS,
  })}\n`);
}

process.stdout.write(`${JSON.stringify({ note: 'env override', envConcurrency: configuredObjectConcurrency({ DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY: '16' }) })}\n`);
for (const scenario of SCENARIOS) {
  await runScenario(scenario, 1);
  await runScenario(scenario, CONCURRENCY);
}
