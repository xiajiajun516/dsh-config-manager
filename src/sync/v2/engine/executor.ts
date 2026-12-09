/**
 * `SectionExecutor` 的生产实现（D 类 MVP，WS-E）。
 *
 * 职责：把「一个分区 × 一个 provider」执行成一组**带条件**的对象写入。
 * 它只做四步，每步都复用既有实现，不另起第二套运行时：
 * 1. 本机清单：`createLocalScanner`（`scan.ts`，分区面由 v1 适配器给）；
 * 2. 远端现状：provider 的三态 `listDetailed`（`providers/listing.ts`），
 *    `corrupt` 一律抛错，绝不折成「空远端」（R-03）；
 * 3. 每个对象的条件断言：`ExpectedCurrent` **只取自远端真相** ——
 *    `ref.hash`（通道自带摘要）或「把远端字节读回来自己算」；
 *    绝不拿本机 before hash 当条件（那只证明本机没变，防不住远端被别人改）；
 *    远端既没摘要又读不回来 ⇒ `conflict`，禁止降级成无条件写；
 * 4. 写入：`writeGuarded`（`providers/write-guard.ts`）—— CAS 走 CAS，无 CAS 走
 *    「写前核对 + 写后复核」，并把降级如实标在返回值里（这里不吞掉 notice）。
 *
 * 失败粒度是**分区**：任一对象抛错就往外抛，由 `sync-group` 的 catch 记成该执行单元失败
 * （`landed` 不含它、基线不推进）。本轮不做删除语义与对象库/账本，也不做 mirror 特化。
 */
import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { SectionId } from '../../../schema/types.ts';
import type { ContentHash, DeviceId, ManifestV2, ObjectEntry, ObjectPath, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { SectionExecution, SectionExecutionContext, SectionExecutor } from '../coordinator/sync-group.ts';
import type { SectionPlanItem } from '../coordinator/types.ts';
import { providerConflict, unsupportedCapability } from '../providers/errors.ts';
import type { ObjectListOutcome } from '../providers/listing.ts';
import { writeGuarded } from '../providers/write-guard.ts';
import type { ExpectedCurrent } from '../providers/write-guard.ts';
import { SyncTransportError } from '../../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { createLocalScanner } from './scan.ts';
import type { LocalScanSectionSurface } from './scan.ts';
import { makeSectionSurfaceOf } from './section-scan.ts';
import { resolveHomeBase } from '../migrate/home-base.ts';

/** 三态列表的结构面：六个 provider 都实现了它（契约之外的增量，不改冻结接口）。 */
export interface DetailedLister {
  listDetailed(prefix: string): Promise<ObjectListOutcome>;
}

/** 一次本机分区快照：清单（hash 口径来自 `scan.ts`）+ 按对象路径取同一份字节。 */
export interface LocalSectionSnapshot {
  readonly manifest: ManifestV2;
  read(path: ObjectPath): Promise<Uint8Array>;
}

/** 本机侧端口：生产用 `makeAdapterSectionSource`，测试可直接构造。 */
export interface LocalSectionSource {
  scan(section: SectionId): Promise<LocalSectionSnapshot>;
}

export interface SectionExecutorOptions {
  readonly providers: readonly SyncProvider[];
  readonly local: LocalSectionSource;
  /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
  readonly objectsPrefix?: string;
  /**
   * 逐对象进度回调。`done` 含**跳过 in-sync 的对象**（否则进度到不了 100%），
   * `line` 用 `ui/import/import-log.ts` 的格式（`✓ path` / `– path` / `✗ path — code`），
   * 让前端零改动复用 `ImportLogPanel`。
   */
  readonly onProgress?: (event: SectionProgressEvent) => void;
}

/** 一次对象级进度事件（只带可直出的元数据，不带内容）。 */
export interface SectionProgressEvent {
  readonly sectionId: SectionId;
  readonly done: number;
  readonly total: number;
  readonly line?: string;
}

/** 归一化前缀：去掉前导 `/`、补齐尾部 `/`；空串表示对象根。 */
function normalizePrefix(raw: string): string {
  const trimmed = raw.replace(/^\/+/, '').replace(/\/+$/, '');
  return trimmed === '' ? '' : `${trimmed}/`;
}

function objectKeyOf(prefix: string, path: ObjectPath): string {
  return prefix === '' ? path : `${prefix}${path}`;
}

function asLister(provider: SyncProvider): DetailedLister {
  const candidate = provider as Partial<DetailedLister>;
  if (typeof candidate.listDetailed !== 'function') {
    throw unsupportedCapability(provider.id, 'list', 'channel has no three-state object listing');
  }
  return candidate as DetailedLister;
}

function assertWritable(provider: SyncProvider): void {
  if (!provider.capabilities.has('write')) {
    throw unsupportedCapability(provider.id, 'write', 'channel does not declare write capability');
  }
}

/** 远端对象现状。`missing` = 对象根还不存在（首次推送）；`corrupt` 一律抛（R-03）。 */
async function listRemote(lister: DetailedLister, prefix: string): Promise<Map<string, RemoteObjectRef>> {
  const outcome = await lister.listDetailed(prefix);
  if (outcome.kind === 'ok') {
    const map = new Map<string, RemoteObjectRef>();
    for (const ref of outcome.objects) map.set(ref.key, ref);
    return map;
  }
  if (outcome.kind === 'missing') return new Map();
  throw new SyncTransportError(`object list unreadable: ${outcome.detail}`, {
    kind: 'protocol',
    retryable: false,
    code: 'object-list-corrupt',
  });
}

/**
 * 这个对象写入时可以对远端断言什么。
 *
 * 三种来源，按可信度排序：
 * 1. `ref.hash`：通道自己给的摘要，直接当条件；
 * 2. 读回远端字节自己算 hash：这是**远端真相**，不是本机 before hash；
 * 3. 两样都拿不到 ⇒ `conflict`。没有条件时写下去就是「无条件覆盖」，比失败更糟。
 */
async function expectedFor(
  provider: SyncProvider,
  ref: RemoteObjectRef | undefined,
  localHash: ContentHash,
): Promise<ExpectedCurrent | 'in-sync'> {
  if (ref === undefined) return { kind: 'absent' };
  if (ref.hash !== undefined) {
    return ref.hash === localHash ? 'in-sync' : { kind: 'hash', hash: ref.hash };
  }
  if (!provider.capabilities.has('read')) {
    throw providerConflict(
      provider.id,
      ref.key,
      'remote object has no hash and the channel cannot read it back; refusing an unconditional write',
    );
  }
  const remoteBytes = await provider.read(ref.version === undefined ? { key: ref.key } : { key: ref.key, version: ref.version });
  const remoteHash = hashBytes(remoteBytes);
  return remoteHash === localHash ? 'in-sync' : { kind: 'hash', hash: remoteHash };
}

function byPath(left: ObjectEntry, right: ObjectEntry): number {
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
}

/**
 * 造一个 SectionExecutor。
 *
 * 返回值只报「成功/跳过」：失败用抛错表达，让 `sync-group` 统一记账（它才是基线与部分成功的裁决者）。
 */
export function createSectionExecutor(options: SectionExecutorOptions): SectionExecutor {
  const providers = new Map<string, SyncProvider>();
  for (const provider of options.providers) providers.set(provider.id, provider);
  const prefix = normalizePrefix(options.objectsPrefix ?? '');

  return {
    async execute(item: SectionPlanItem, context: SectionExecutionContext): Promise<SectionExecution> {
      const provider = providers.get(item.providerId);
      if (provider === undefined) {
        throw new SyncTransportError(`provider not configured: ${item.providerId}`, {
          kind: 'config',
          retryable: false,
          code: 'provider-not-configured',
        });
      }
      const lister = asLister(provider);
      assertWritable(provider);
      await provider.connect();

      const local = await options.local.scan(item.sectionId);
      const remote = await listRemote(lister, prefix);

      const entries = Object.values(local.manifest.objects).sort(byPath);
      const total = entries.length;
      let done = 0;
      const report = (line?: string): void => {
        options.onProgress?.({
          sectionId: item.sectionId,
          done,
          total,
          ...(line === undefined ? {} : { line }),
        });
      };
      for (const entry of entries) {
        if (context.signal?.aborted === true) {
          throw new SyncTransportError(`execution cancelled before ${entry.path}`, {
            kind: 'timeout',
            retryable: false,
            code: 'provider-aborted',
          });
        }
        const key = objectKeyOf(prefix, entry.path);
        try {
          const expected = await expectedFor(provider, remote.get(key), entry.hash);
          if (expected === 'in-sync') {
            // 跳过也算「处理过」：否则进度条永远到不了 100%（对象全在远端时一条 done 都没有）。
            done += 1;
            report(`\u2013 ${entry.path}`);
            continue;
          }

          const body = await local.read(entry.path);
          // 本机在扫描与写入之间被改过：宁可报错重扫，也不把「对不上的字节」按旧条件写上去。
          const actual = hashBytes(body);
          if (actual !== entry.hash) {
            throw new SyncTransportError(`local object changed during sync: ${entry.path}`, {
              kind: 'protocol',
              retryable: false,
              code: 'local-changed-during-sync',
            });
          }
          await writeGuarded(provider, key, body, expected);
          done += 1;
          report(`\u2713 ${entry.path}`);
        } catch (error) {
          // 失败对象也计入 done（它是「处理过」的），并先留一行 ✗ 再抛 —— 用户要看到卡在哪个对象。
          done += 1;
          const code = error instanceof SyncTransportError ? (error.code ?? error.kind) : 'write-failed';
          report(`\u2717 ${entry.path} \u2014 ${code}`);
          throw error;
        }
      }
      return { status: 'succeeded' };
    },
  };
}

export interface AdapterSectionSourceOptions {
  readonly adapters: readonly ConfigAdapter<unknown>[];
  readonly host: HostContext;
  /** 缺省 `local-device`（清单里的设备身份，不参与内容判定）。 */
  readonly deviceId?: DeviceId;
  readonly now?: () => number;
}

/**
 * 生产用本机侧：分区面来自 v1 适配器（`makeSectionSurfaceOf`），清单口径来自 `scan.ts`。
 *
 * 字节只 export 一次并缓存：同一次 scan 里 `listRelPaths` 与 `readBytes` 问的是同一份数据，
 * 二次 export 会让「hash 用 A 份、写入用 B 份」——那正是 R-02 要灭的错位。
 */
export function makeAdapterSectionSource(options: AdapterSectionSourceOptions): LocalSectionSource {
  const surfaceOf = makeSectionSurfaceOf({ adapters: options.adapters, host: options.host });
  const deviceId = options.deviceId ?? 'local-device';

  return {
    async scan(section: SectionId): Promise<LocalSectionSnapshot> {
      const base = surfaceOf(section);
      if (base === undefined) {
        throw unsupportedCapability('local', 'list', `section has no object form in v2: ${section}`);
      }
      const cache = new Map<string, Uint8Array>();
      const cached: LocalScanSectionSurface = {
        section,
        encrypted: base.encrypted,
        listRelPaths: () => base.listRelPaths(),
        readBytes: async (relativePath: string) => {
          const hit = cache.get(relativePath);
          if (hit !== undefined) return hit;
          const bytes = await base.readBytes(relativePath);
          cache.set(relativePath, bytes);
          return bytes;
        },
      };
      const scanner = createLocalScanner({
        groupId: 'local',
        providerId: 'local',
        surfaceOf: (candidate) => (candidate === section ? cached : undefined),
        ...(options.now === undefined ? {} : { now: () => new Date(options.now!()).toISOString() }),
      });
      const result = await scanner.scan({ deviceId, sections: [section] });

      const homeBase = resolveHomeBase(section);
      const basePath = homeBase === null || homeBase === undefined ? '' : homeBase.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
      return {
        manifest: result.manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          const relPath = basePath !== '' && path.startsWith(`${basePath}/`) ? path.slice(basePath.length + 1) : path;
          const hit = cache.get(relPath);
          if (hit !== undefined) return hit;
          // 缓存未命中（被读侧跳过、或被本机改过）：重读一次，让 hash 校验去揭穿不一致。
          return base.readBytes(relPath);
        },
      };
    },
  };
}
