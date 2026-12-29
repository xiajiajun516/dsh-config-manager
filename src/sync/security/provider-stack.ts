/**
 * Sync 2.0 包装栈唯一装配点（BUG-14 算法侧）。
 *
 * 为什么必须有这一层：加密层与分块层此前在 `engine/runtime.ts` 与 `engine/host-diff.ts` 里
 * 各拼一遍，拼法还不一样 —— 一处把分块套在加密外却共用 `chunks/`，另一处（`observeRemote` /
 * `createHostRemoteReader`）干脆只包了加密、没包分块，于是 `chunks/*` 泄露到清单里、
 * >16 MiB 的对象也读不回来。层序与分块命名空间从此只在这里决定。
 *
 * ## 层序（由外到内）：`chunked → encrypted → provider`
 *
 * 先分块、再逐块加密，而不是「先把整个对象封成一个 SealedBlob 再切块」：
 * - 前者内存峰值只有 `chunkSizeBytes`（默认 16 MiB）；
 * - 后者要先把整个对象读进内存做 GCM 封装，必然撞 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB），
 *   Phase 4 存在的理由（突破单对象上限）当场消失。
 *
 * 「块名泄露明文」不靠层序解决，靠块名与内容解耦：块名是不透明随机十六进制，明文块哈希只出现
 * 在指针内容里，而指针在加密通道下本身是被密封的。
 *
 * ## 对外只承诺一个哈希域：明文域
 *
 * - `write()` 返回的 `hash` **恒为明文摘要**（加密层的密文摘要降到 `physicalHash` 做旁证）；
 *   这样 `writeGuarded` 的 `assertExpectedCurrent`（`read()` 后算摘要）才比得上；
 * - `list()` / `listDetailed()` **恒不给 `hash`**（物理摘要冒充不了身份），要身份哈希就
 *   `logicalHashOf()` / `readLogical()` —— 两者都与 `read()` 严格同域；
 * - 判不了的对象（密文解不开）列表照给、`hash` 留空、`logicalHashOf()` 显式抛，
 *   绝不编造（R-02 口径）。
 */
import crypto from 'node:crypto';
import type {
  ContentHash,
  IntegrityVerdict,
  ObjectPath,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SnapshotCipher,
  SyncProvider,
} from '../contracts.ts';
import type { DetailedListing, ObjectListOutcome } from '../providers/listing.ts';
import type {
  BatchWritableProvider,
  RemoteCommitTreeViewProvider,
} from '../providers/git-provider.ts';
import type { RemoteCommitTreeView } from '../providers/git-remote-view.ts';
import type { PostWriteVerifyView } from '../providers/write-guard.ts';
import { objectListCorrupt, objectListMissing } from '../providers/errors.ts';
import {
  SYNC_V2_CHUNKS_PREFIX,
  wrapChunkedProvider,
  type ChunkedNamespace,
} from '../providers/chunked-provider.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { wrapEncryptedProvider } from './encrypted-provider.ts';
import type { DomainHashRef } from './integrity.ts';

/** 栈里的加密层参数：cipher 只进不出，`keyId` 进 AAD / 密封描述。 */
export interface ProviderStackEncryption {
  readonly cipher: SnapshotCipher;
  readonly keyId: string;
}

export interface ProviderStackChunking {
  readonly chunkSizeBytes?: number;
  /** 密钥域 id；缺省由 `defaultChunkKeyDomainId()` 从通道身份 + 观测前缀派生。 */
  readonly keyDomainId?: string;
}

export interface ProviderStackOptions {
  /** 观测前缀（参与默认密钥域派生，避免同一通道的不同前缀共用块键）。 */
  readonly objectsPrefix?: string;
  /** 通道加密参数；缺省 = 明文通道（不叠加密层）。 */
  readonly encryption?: ProviderStackEncryption;
  /** 分块层：`false`/缺省 = 不分块；`true` = 按默认参数分块；对象 = 带参分块。 */
  readonly chunking?: ProviderStackChunking | boolean;
}

export interface ComposedProviderStack {
  /** 装配好的 provider（含三态列表能力）。 */
  readonly provider: SyncProvider & DetailedListing;
  readonly encrypted: boolean;
  readonly chunked: boolean;
  /** 分块命名空间根（`chunks/`）。 */
  readonly chunksPrefix: string;
  /** 本密钥域实际写入前缀；未分块时为 `null`。 */
  readonly chunkKeyPrefix: string | null;
  /** 生效的密钥域 id（显式给出或从通道身份派生）。 */
  readonly keyDomainId: string;
  /** 对象身份（明文域摘要）= `read()` 返回字节的摘要；解不开则显式抛。 */
  logicalHashOf(ref: RemoteObjectRef): Promise<ContentHash>;
  /** 读逻辑明文并同时给出同域摘要，供 remoteReader / observer 一次拿全。 */
  readLogical(ref: RemoteObjectRef): Promise<{ readonly bytes: Uint8Array; readonly hash: ContentHash }>;
  /** 底层 provider 若支持批处理提交（如 GitProvider），透出给运行时按轮次合并 commit/push。 */
  readonly batch?: BatchWritableProvider;
  /**
   * 提交前完整性复核（T11 / S-32）：对「逻辑路径 → 期望明文域摘要」逐个调用本栈的
   * `checkIntegrity`（加密/分块层在明文域自行解密/拼块后比对），返回逐对象 verdict。
   * 只做映射与透传，不改任何加解密/分块语义；仅显式调用，绝不挂在普通读写路径上。
   */
  readonly checkObjectIntegrity: (
    targets: readonly ProviderStackIntegrityTarget[],
  ) => Promise<ProviderStackIntegrityCheck[]>;
}

/** 完整性复核目标：`expected` 为对象身份的明文域摘要（与 manifest.objects[path].hash 同域）。 */
export interface ProviderStackIntegrityTarget {
  readonly path: ObjectPath;
  readonly expected: ContentHash;
}

/** 完整性复核结果：形状与 `coordinator/safety-gate.ts` 的 `ObjectIntegrityCheck` 结构兼容。 */
export interface ProviderStackIntegrityCheck {
  readonly path: ObjectPath;
  readonly expected: ContentHash;
  readonly verdict: IntegrityVerdict;
}

function asBatchWritable(candidate: unknown): BatchWritableProvider | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const rec = candidate as Record<string, unknown>;
  if (
    typeof rec['beginBatch'] !== 'function'
    || typeof rec['flushBatch'] !== 'function'
    || typeof rec['abortBatch'] !== 'function'
  ) {
    return undefined;
  }
  return candidate as BatchWritableProvider;
}

/** 写后验证钩子（duck-typed 可选；不改冻结 SyncProvider 签名）。 */
interface PostWriteVerifier {
  openWritePostVerify(): Promise<PostWriteVerifyView>;
}

function asPostWriteVerifier(candidate: unknown): PostWriteVerifier | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const rec = candidate as Record<string, unknown>;
  if (typeof rec['openWritePostVerify'] !== 'function') return undefined;
  return candidate as PostWriteVerifier;
}

interface PreWriteVerifier {
  openWritePreVerify(): Promise<PostWriteVerifyView>;
}

function asPreWriteVerifier(candidate: unknown): PreWriteVerifier | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const rec = candidate as Record<string, unknown>;
  if (typeof rec['openWritePreVerify'] !== 'function') return undefined;
  return candidate as PreWriteVerifier;
}

function asRemoteCommitTreeViewProvider(candidate: unknown): RemoteCommitTreeViewProvider | undefined {
  if (typeof candidate !== 'object' || candidate === null) return undefined;
  const rec = candidate as Record<string, unknown>;
  if (typeof rec['openRemoteCommitTreeView'] !== 'function') return undefined;
  return candidate as RemoteCommitTreeViewProvider;
}

/** 列表前缀归一（与 GitProvider 的 normalizeListPrefix 同口径：非法前缀返回 null，不误判为根）。 */
function normalizePinnedTreePrefix(prefix: string): string | null {
  if (prefix.includes('\\') || prefix.includes('\u0000')) return null;
  const segments = prefix.split('/').filter((s) => s !== '');
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return null;
    if (/[\u0000-\u001f]/.test(seg)) return null;
  }
  return segments.join('/');
}

/** 用固定 pin 的物理读取视图重建「同参数、同一逻辑域」的读取栈（加密/分块与正常写入一致）。 */
function logicalOverlay(
  inner: SyncProvider,
  pinnedRead: (ref: RemoteObjectRef) => Promise<Uint8Array>,
  options: ProviderStackOptions,
  chunked: boolean,
  chunking: ProviderStackChunking,
  keyDomainId: string,
  pinnedList?: (prefix: string) => Promise<ObjectListOutcome>,
): SyncProvider {
  const pinnedRaw = new Proxy(inner, {
    get(target, prop) {
      if (prop === 'read') {
        return async (ref: RemoteObjectRef): Promise<Uint8Array> => await pinnedRead(ref);
      }
      if (pinnedList !== undefined && prop === 'listDetailed') {
        return async (prefix: string): Promise<ObjectListOutcome> => await pinnedList(prefix);
      }
      if (pinnedList !== undefined && prop === 'list') {
        return async (prefix: string): Promise<RemoteObjectRef[]> => {
          const outcome = await pinnedList(prefix);
          if (outcome.kind === 'ok') return outcome.objects;
          if (outcome.kind === 'missing') throw objectListMissing(inner.id, prefix);
          throw objectListCorrupt(inner.id, prefix, `${outcome.reason}: ${outcome.detail}`);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  }) as unknown as SyncProvider;
  let logical: SyncProvider = pinnedRaw;
  if (options.encryption !== undefined) {
    logical = wrapEncryptedProvider(logical, options.encryption.cipher, options.encryption.keyId);
  }
  if (chunked) {
    logical = wrapChunkedProvider(logical, {
      keyDomain: { id: keyDomainId },
      ...(chunking.chunkSizeBytes === undefined ? {} : { chunkSizeBytes: chunking.chunkSizeBytes }),
    });
  }
  return logical;
}

/** 密钥域派生域前缀（固定版本，改它等于让所有旧块不可达）。 */
const CHUNK_DOMAIN_SALT = 'dcm-sync-v2-chunk-domain-v1';

/**
 * 默认密钥域：由通道身份（`provider.id`）与观测前缀派生。
 *
 * 同一通道同一前缀必须稳定（否则每次重算都写到新命名空间、旧块全成孤儿），
 * 不同通道或不同前缀必须不同（否则两个档案会覆盖同一批块 —— BUG-14 的跨配置覆盖）。
 */
export function defaultChunkKeyDomainId(
  provider: Pick<SyncProvider, 'id'>,
  objectsPrefix: string,
): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${CHUNK_DOMAIN_SALT}:${provider.id}\u0000${objectsPrefix}`)
    .digest('hex')
    .slice(0, 8);
  return `${provider.id}#${digest}`;
}

/** 把包装器给出的写回值改写成栈口径：`hash` 恒为明文摘要，物理摘要留在 `physicalHash`。 */
function asStackWritten(ref: RemoteObjectRef): RemoteObjectRef {
  const annotated = ref as DomainHashRef;
  const logical = annotated.logicalHash ?? annotated.hash;
  if (logical === undefined) return ref;
  const isPlaintextDomain = annotated.hashDomain === undefined || annotated.hashDomain === 'plaintext';
  const physical = annotated.physicalHash ?? (isPlaintextDomain ? undefined : annotated.hash);
  const out: DomainHashRef = {
    ...annotated,
    hashDomain: 'plaintext',
    hash: logical,
    logicalHash: logical,
  };
  const withPhysical: DomainHashRef = physical === undefined ? out : { ...out, physicalHash: physical };
  return withPhysical;
}

/**
 * 装配包装栈 —— **唯一**决定层序与 chunk 命名空间的地方。
 *
 * 两个调用点（`makeSyncV2Runtime` 造执行器用的 provider、`createHostRemoteReader` 造远端读源，
 * 以及观测器）都应改成调它，而不是各自 `wrapEncryptedProvider` / `wrapChunkedProvider`。
 */
export function composeProviderStack(
  inner: SyncProvider,
  options: ProviderStackOptions = {},
): ComposedProviderStack {
  const encrypted = options.encryption !== undefined;
  const chunkingOption = options.chunking;
  const chunked = chunkingOption === true
    || (typeof chunkingOption === 'object' && chunkingOption !== null);
  const chunking: ProviderStackChunking = typeof chunkingOption === 'object' && chunkingOption !== null
    ? chunkingOption
    : {};
  const keyDomainId = chunking.keyDomainId
    ?? defaultChunkKeyDomainId(inner, options.objectsPrefix ?? '');

  let provider: SyncProvider = inner;
  if (options.encryption !== undefined) {
    provider = wrapEncryptedProvider(provider, options.encryption.cipher, options.encryption.keyId);
  }
  let namespace: ChunkedNamespace | null = null;
  if (chunked) {
    const wrapped = wrapChunkedProvider(provider, {
      keyDomain: { id: keyDomainId },
      ...(chunking.chunkSizeBytes === undefined ? {} : { chunkSizeBytes: chunking.chunkSizeBytes }),
    });
    provider = wrapped;
    namespace = wrapped;
  }

  const base = provider as SyncProvider & DetailedListing;

  const readLogical = async (
    ref: RemoteObjectRef,
  ): Promise<{ readonly bytes: Uint8Array; readonly hash: ContentHash }> => {
    const bytes = await base.read(ref);
    return { bytes, hash: hashBytes(bytes) };
  };

  const stackProvider: SyncProvider & DetailedListing = {
    get id(): string {
      return base.id;
    },
    get kind(): ProviderKind {
      return base.kind;
    },
    get capabilities(): ReadonlySet<ProviderCapability> {
      return base.capabilities;
    },
    async connect(): Promise<void> {
      await base.connect();
    },
    async test(): Promise<ProviderProbeResult> {
      return await base.test();
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      const outcome = await base.listDetailed(prefix);
      if (outcome.kind === 'ok') return outcome.objects;
      if (outcome.kind === 'missing') throw objectListMissing(base.id, prefix);
      throw objectListCorrupt(base.id, prefix, `${outcome.reason}: ${outcome.detail}`);
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      return await base.listDetailed(prefix);
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      return await base.read(ref);
    },
    async write(
      key: string,
      body: Uint8Array,
      opts?: { ifMatch?: string; ifNoneMatch?: string },
    ): Promise<RemoteObjectRef> {
      return asStackWritten(await base.write(key, body, opts));
    },
    async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
      await base.remove(key, opts);
    },
    async getVersion(key: string): Promise<string | undefined> {
      return await base.getVersion(key);
    },
    async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash) {
      return await base.checkIntegrity(ref, expected);
    },
  };

  const wrapPinnedView = (innerView: PostWriteVerifyView): PostWriteVerifyView => {
    if (innerView.kind === 'deferred') return innerView;
    const reader = logicalOverlay(
      inner,
      (ref: RemoteObjectRef) => innerView.read(ref),
      options,
      chunked,
      chunking,
      keyDomainId,
    );
    return {
      kind: 'pinned',
      read: async (ref: RemoteObjectRef): Promise<Uint8Array> => await reader.read(ref),
    };
  };

  // 写后/删后复核钩子：仅当内层 provider 支持时暴露，无钩子的通道行为不变。
  // 单写/单删：把内层固定 pin 的物理读取视图按本栈同样的加密/分块参数包回逻辑明文域；
  // 批写/批删：内层返回 deferred，由 GitProvider.flushBatch push 成功后逐项核验，批内绝不读旧 pin。
  const postWriteVerifier = asPostWriteVerifier(inner);
  if (postWriteVerifier !== undefined) {
    (
      stackProvider as SyncProvider & DetailedListing & Partial<PostWriteVerifier>
    ).openWritePostVerify = async (): Promise<PostWriteVerifyView> => {
      const innerView = await postWriteVerifier.openWritePostVerify();
      return wrapPinnedView(innerView);
    };
  }

  // 写前复核钩子：默认 pin 陈旧时由内层显式 fetch 新鲜远端 pin；同样回到本栈逻辑明文域。
  const preWriteVerifier = asPreWriteVerifier(inner);
  if (preWriteVerifier !== undefined) {
    (
      stackProvider as SyncProvider & DetailedListing & Partial<PreWriteVerifier>
    ).openWritePreVerify = async (): Promise<PostWriteVerifyView> => {
      const innerView = await preWriteVerifier.openWritePreVerify();
      return wrapPinnedView(innerView);
    };
  }

  // 固定 pin 逻辑树视图（B-12(a)）：仅当内层 provider 支持时暴露，无钩子的 provider 不伪造能力。
  // 内层视图的 list/read 只读固定 commit 的 committed-tree；这里用同一组加密/分块参数重建
  // 逻辑明文域读取栈（chunks/* 由分块层过滤，read 解密/去分块），不移动任何 pin。
  const wrapPinnedTreeView = (innerView: RemoteCommitTreeView): RemoteCommitTreeView => {
    const reader = logicalOverlay(
      inner,
      (ref: RemoteObjectRef) => innerView.read(ref),
      options,
      chunked,
      chunking,
      keyDomainId,
      (prefix: string) => innerView.listDetailed(prefix),
    ) as SyncProvider & DetailedListing;
    // 逻辑域（分块过滤/加密透传后）根级为空一律归一为 missing，不返回 ok([]) 假阴性；
    // 子前缀无对象保持 ok([])，非法前缀不按根处理（由下层返回 corrupt）。
    const listDetailed = async (prefix = ''): Promise<ObjectListOutcome> => {
      const outcome = await reader.listDetailed(prefix);
      if (
        outcome.kind === 'ok'
        && outcome.objects.length === 0
        && normalizePinnedTreePrefix(prefix) === ''
      ) {
        return { kind: 'missing' };
      }
      return outcome;
    };
    return {
      kind: 'pinned',
      pin: innerView.pin,
      listDetailed,
      list: async (prefix = '') => {
        const outcome = await listDetailed(prefix);
        if (outcome.kind === 'ok') return outcome.objects;
        if (outcome.kind === 'missing') throw objectListMissing(inner.id, prefix);
        throw objectListCorrupt(inner.id, prefix, `${outcome.reason}: ${outcome.detail}`);
      },
      read: async (ref: RemoteObjectRef | string): Promise<Uint8Array> => {
        const target: RemoteObjectRef = typeof ref === 'string' ? { key: ref } : ref;
        return await reader.read(target);
      },
    };
  };

  const treeViewProvider = asRemoteCommitTreeViewProvider(inner);
  if (treeViewProvider !== undefined) {
    const exposed = stackProvider as SyncProvider & DetailedListing & Partial<RemoteCommitTreeViewProvider>;
    exposed.openRemoteCommitTreeView = async (pin): Promise<RemoteCommitTreeView> => {
      const innerView = await treeViewProvider.openRemoteCommitTreeView(pin);
      return wrapPinnedTreeView(innerView);
    };
  }

  const batch = asBatchWritable(inner);
  const checkObjectIntegrity = async (
    targets: readonly ProviderStackIntegrityTarget[],
  ): Promise<ProviderStackIntegrityCheck[]> => {
    const checks: ProviderStackIntegrityCheck[] = [];
    for (const target of targets) {
      // 逐对象串行：保持顺序确定，也避免对大清单一次打爆通道限流。
      const verdict = await stackProvider.checkIntegrity({ key: target.path }, target.expected);
      checks.push({ path: target.path, expected: target.expected, verdict });
    }
    return checks;
  };
  return {
    provider: stackProvider,
    encrypted,
    chunked,
    chunksPrefix: namespace?.chunksPrefix ?? SYNC_V2_CHUNKS_PREFIX,
    chunkKeyPrefix: namespace?.chunkKeyPrefix ?? null,
    keyDomainId,
    logicalHashOf: async (ref: RemoteObjectRef): Promise<ContentHash> => (await readLogical(ref)).hash,
    readLogical,
    checkObjectIntegrity,
    ...(batch === undefined ? {} : { batch }),
  };
}
