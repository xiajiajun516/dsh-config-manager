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
 * 失败粒度是**分区**，但失败用**返回值**表达（`status:'failed'` + `error` + `landedObjects`），
 * 不抛错：`sync-group` 按返回值记账（`54c54e54` / DD-03）。抛错会让已落地对象失去基线推进
 * 资格 —— 半写失败时整轮落地记录被当成「什么都没发生」。本轮不做删除语义与对象库/账本，
 * 也不做 mirror 特化。
 */
import type { ConfigAdapter, HostContext, ImportContext, PlanItem } from '../../../core/types.ts';
import type { Manifest, SectionId } from '../../../schema/types.ts';
import { isFileSection, jsonPathOf, SECTION_IDS } from '../../../schema/section-registry.ts';
import { createLogger } from '../../../utils/logger.ts';
import type { ContentHash, DeviceId, ManifestV2, MergeConflictReason, ObjectEntry, ObjectPath, RemoteObjectRef, SyncProvider } from '../contracts.ts';
import type { StoredConflictRecord } from '../state/conflict-store.ts';
import type { SectionDigest } from './landed-baseline.ts';
import type { SectionExecution, SectionExecutionContext, SectionExecutor } from '../coordinator/sync-group.ts';
import type { LandedObjectRecord, SectionPlanItem } from '../coordinator/types.ts';
import { providerConflict, unsupportedCapability } from '../providers/errors.ts';
import type { ObjectListOutcome } from '../providers/listing.ts';
import { SYNC_V2_MANIFEST_KEY } from '../providers/observe.ts';
import { removeGuarded, writeGuarded } from '../providers/write-guard.ts';
import type { ExpectedCurrent } from '../providers/write-guard.ts';
import { SyncTransportError } from '../../transport.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import type { DomainHashRef } from '../security/integrity.ts';
import { relative, resolve, sep } from 'node:path';
import { osHomeDirOf, resolveFileTargetWithFs } from '../../../core/backup.ts';
import type { FileSystemFacade } from '../../../core/types.ts';
import { createTargetSafetyChecker } from '../../../utils/target-safety.ts';
import { isReservedInternalRel, normalizePath } from '../../../utils/paths.ts';
import { mergeObject } from '../core/merge.ts';
import { createLocalScanner } from './scan.ts';
import type { LocalScanSectionSurface } from './scan.ts';
import { canonicalJsonBytes, makeSectionSurfaceOf, resolveSyncV2ObjectBase } from './section-scan.ts';
import type { ScanScopeProvider } from './section-scan.ts';

/** 三态列表的结构面：六个 provider 都实现了它（契约之外的增量，不改冻结接口）。 */
export interface DetailedLister {
  listDetailed(prefix: string): Promise<ObjectListOutcome>;
}

/**
 * 已提交远端清单的墓碑事实（BUG-04 执行侧）。
 *
 * 为什么执行器要这份东西：**远端「缺失」不等于「远端删了」**。远端对象可能因为
 * 观测窗口、GC、别人清空目录而消失；只有「已提交清单里有一条墓碑」才是删除意图的证明。
 * 没有墓碑就删本机文件 = 用一次观测事故换用户数据丢失（PROBE-10 的反向断言）。
 *
 * 形状由 `runtime.ts` 从**执行前捕获的远端清单**填（`observed.tombstones` 与
 * `tombstoneFloorOf(observed)`），执行器只消费、不自己推。
 */
export interface RemoteTombstoneFacts {
  /** 已提交远端清单的墓碑表：`path → 墓碑代次`。 */
  readonly tombstones: Readonly<Record<ObjectPath, { readonly generation: number }>>;
  /** 墓碑保留水位；`null` = 水位未知（老清单），按「可能被截断」保守处理，绝不当成 0。 */
  readonly minTombstoneGeneration: number | null;
}

/** 单个对象是否允许跟随远端删除（`allowed=false` 时 `reason` 进冲突文案与日志）。 */
export type RemoteDeletionVerdict =
  | { readonly allowed: true; readonly tombstoneGeneration: number }
  | {
      readonly allowed: false;
      readonly reason: 'tombstone-facts-missing' | 'tombstone-truncated' | 'tombstone-missing';
    };

/**
 * 删除守卫：墓碑表 + 水位 + 祖先代次三件事全过才允许（BUG-04）。
 *
 * - `facts === undefined`：调用方没给事实 ⇒ 不能证明「远端真的删了」⇒ 拒绝；
 * - `minTombstoneGeneration !== null && baseline.generation < floor`：墓碑历史被截断，
 *   「没有这条墓碑」既可解释为「从未删过」也可解释为「墓碑被淘汰了」⇒ 拒绝，禁止静默复活；
 * - 没有该路径的墓碑 ⇒ 拒绝。
 *
 * 「本机未改」由调用方在进入本函数前用「本机哈希 === 基线哈希」判过（改了就是 delete-vs-modify）。
 */
export function evaluateRemoteDeletion(input: {
  readonly facts: RemoteTombstoneFacts | undefined;
  readonly path: ObjectPath;
  readonly baselineGeneration: number;
}): RemoteDeletionVerdict {
  if (input.facts === undefined) return { allowed: false, reason: 'tombstone-facts-missing' };
  const floor = input.facts.minTombstoneGeneration;
  if (floor !== null && input.baselineGeneration < floor) {
    return { allowed: false, reason: 'tombstone-truncated' };
  }
  const stone = input.facts.tombstones[input.path];
  if (stone === undefined) return { allowed: false, reason: 'tombstone-missing' };
  return { allowed: true, tombstoneGeneration: stone.generation };
}

/** 一次本机分区快照：清单（hash 口径来自 `scan.ts`）+ 按对象路径取同一份字节。 */
export interface LocalSectionSnapshot {
  readonly manifest: ManifestV2;
  read(path: ObjectPath): Promise<Uint8Array>;
}

/** 本机侧端口：生产用 `makeAdapterSectionSource`，测试可直接构造。 */
export interface LocalSectionSource {
  scan(section: SectionId): Promise<LocalSectionSnapshot>;
  /**
   * 本轮扫描刚产出的分区摘要（SYNC-FAST）。
   *
   * 为什么需要它：收尾要算「新基线里该分区的摘要」，而摘要在扫描时就已经算出来了。
   * 没有这个口子，收尾只能把一个分区**重读一遍**（2074 个文件的 skills 分区实测 8 分钟），
   * 界面就表现为「进度 100% 卡住」。有它则零重扫，且口径就是那次扫描的产物本体 ——
   * 比「从落地记录重建摘要」更安全（后者要在两套输入上证明等价）。
   *
   * 缺省不实现 ⇒ 调用方退回重扫（行为与改造前一致）。
   */
  cachedSectionDigest?(section: SectionId): SectionDigest | undefined;
  /** 清空摘要缓存（每轮开始时调用，避免拿到上一轮的旧摘要）。 */
  resetSectionDigests?(): void;
  /**
   * 条件写入本机对象（pull / bidirectional 使用）。
   * `expectedHash`: 写前本机预期摘要（`null` = 预期不存在）；不符时必须抛 conflict 拒写。
   */
  writeObject?(
    section: SectionId,
    path: ObjectPath,
    body: Uint8Array,
    expectedHash: ContentHash | null,
  ): Promise<void>;
  /**
   * 条件删除本机对象（跟随远端删除时使用）。
   * `expectedHash`: 删前本机预期摘要；不符时必须抛 conflict 拒删。
   */
  removeObject?(
    section: SectionId,
    path: ObjectPath,
    expectedHash: ContentHash,
  ): Promise<void>;
}

/** 本机对象变更事件（供运行时按「先写 blob → 后 append → 最后 .done」写入撤销账本）。 */
export interface LocalObjectChangeEvent {
  readonly path: ObjectPath;
  readonly beforeBytes?: Uint8Array;
  readonly beforeHash?: ContentHash;
  readonly afterHash?: ContentHash;
  readonly source: 'remote' | 'merge' | 'delete';
  readonly encrypted: boolean;
}

export interface SectionExecutorOptions {
  readonly providers: readonly SyncProvider[];
  readonly local: LocalSectionSource;
  /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
  readonly objectsPrefix?: string;
  /**
   * 已提交远端清单的墓碑事实（BUG-04）：缺省 = 无事实 ⇒ 一律不跟随远端删除（报冲突、零删除）。
   * 由 `runtime.ts` 用「执行前捕获的远端清单」填，执行器只消费。
   */
  readonly remoteTombstones?: RemoteTombstoneFacts;
  /** 读取当前同步组的基线清单（用于三方合并判定单侧改动 / 删除 / 冲突）。 */
  readonly getBaseline?: (groupId: string) => Promise<ManifestV2 | null>;
  /** 可选：按 (path, hash) 读取祖先对象字节（双方均改时供 `mergeObject` 做内容级三方合并）。 */
  readonly readBaseBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
  /** 可选（BUG-15）：对象双端收敛后持久化共同祖先字节进 `v2/base-blobs/`。 */
  readonly onBaseBlob?: (hash: ContentHash, bytes: Uint8Array) => Promise<void>;
  /** 本机写/删发生前后的变更记录回调（写撤销账本用）。 */
  readonly onLocalChange?: (event: LocalObjectChangeEvent) => Promise<void>;
  /** 检测到对象级冲突时的持久化回调（供 `POST /sync/v2/conflict` 消费）。 */
  readonly onConflict?: (record: StoredConflictRecord) => Promise<void>;
  /** 对象收敛成功时清除旧冲突的回调。 */
  readonly onPathConverged?: (path: ObjectPath) => Promise<void>;
  /** 逐对象进度回调。`done` 含**跳过 in-sync 的对象**（否则进度到不了 100%），
   * `line` 用 `ui/import-log.ts` 的格式（`✓ path` / `– path` / `✗ path — code`），
   * 让前端零改动复用 `ImportLogPanel`。
   */
  readonly onProgress?: (event: SectionProgressEvent) => void;
  /** BUG-21：降级/告警出口（如 `writeGuarded` 无条件写降级时的 `notice`），绝不静默丢弃。 */
  readonly onNotice?: (notice: string) => void;
  /**
   * 对象级并发上限（缺省 `1` = 串行）。
   *
   * 为什么这件事值一条选项：同步墙钟 ≈ 「对象数 × 每对象往返次数」× RTT。每对象的往返次数
   * 已经压到 1–2 次（见 `providers/write-guard.ts` 的条件写直通），剩下的大头就是**串行**——
   * 200 个对象 × 2 次往返 × 50 ms 的链路 = 20 s，而其中没有一个字节需要等上一个字节。
   *
   * 为什么缺省仍是 `1`：并发会改变「对象处理顺序」与「失败后是否还有别的对象被写」这两条
   * 可观测口径，单测与契约断言依赖串行语义。生产由 `engine/groups.ts` 显式给值
   * （`DEFAULT_OBJECT_CONCURRENCY`），执行器自身不动默认值。
   */
  readonly concurrency?: number;
}

/** 生产口径的对象级并发上限（`groups.ts` 用它填 `concurrency`）。 */
export const DEFAULT_OBJECT_CONCURRENCY = 8;

/** 覆盖并发上限的环境变量（运维手调口；非整数/越界一律回落缺省，不猜）。 */
export const OBJECT_CONCURRENCY_ENV = 'DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY';

/** 并发上限的硬上界：再高只会在服务端撞限流（429/503），不会更快。 */
const MAX_OBJECT_CONCURRENCY = 32;

/** 读环境变量里的并发上限；缺省 / 非法 / 越界 → `DEFAULT_OBJECT_CONCURRENCY`。 */
export function configuredObjectConcurrency(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[OBJECT_CONCURRENCY_ENV];
  if (raw === undefined || raw.trim() === '') return DEFAULT_OBJECT_CONCURRENCY;
  const parsed = Number(raw.trim());
  if (!Number.isInteger(parsed) || parsed < 1) return DEFAULT_OBJECT_CONCURRENCY;
  return Math.min(parsed, MAX_OBJECT_CONCURRENCY);
}

/** 把并发上限夹到 `[1, total]`；非整数/NaN 一律退回 1（不猜意图）。 */
export function resolveObjectConcurrency(configured: number | undefined, total: number): number {
  if (total <= 0) return 1;
  const raw = configured === undefined ? 1 : Math.trunc(configured);
  if (!Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(raw, total));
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

function objectPathFromKey(prefix: string, key: string): ObjectPath | null {
  if (prefix === '') return key;
  return key.startsWith(prefix) ? key.slice(prefix.length) : null;
}

/** 所有明确拥有专属路径/前缀的分区表（用于避免 home 根分区误领其它分区的对象）。 */
const EXPLICIT_JSON_PATHS = new Set<string>(
  SECTION_IDS.map((id) => jsonPathOf(id)).filter((p): p is string => p !== null),
);
const EXPLICIT_FILE_PREFIXES: readonly string[] = SECTION_IDS
  .map((id) => resolveSyncV2ObjectBase(id))
  .filter((base): base is string => typeof base === 'string' && base !== '')
  .map((base) => `${base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')}/`);

const AGENT_INSTRUCTION_PATHS = new Set<string>(['AGENTS.md', 'CLAUDE.md']);

/** 判定一个对象路径是否归属指定分区（恒排除远端清单 `manifest.json` 自身）。 */
export function pathBelongsToSection(path: ObjectPath, section: SectionId): boolean {
  if (path === '' || path === SYNC_V2_MANIFEST_KEY) return false;
  const jsonPath = jsonPathOf(section);
  if (jsonPath !== null) return path === jsonPath;
  const base = resolveSyncV2ObjectBase(section);
  if (base === null || base === undefined) return false;
  const normalizedBase = base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (normalizedBase !== '') {
    return path === normalizedBase || path.startsWith(`${normalizedBase}/`);
  }
  if (section === 'agentInstructions') {
    return AGENT_INSTRUCTION_PATHS.has(path);
  }
  // 其它 home 根分区（pluginData / pluginFiles / pluginAssets / extras）绝不得抢领 agentInstructions 文件
  if (AGENT_INSTRUCTION_PATHS.has(path)) return false;
  if (EXPLICIT_JSON_PATHS.has(path)) return false;
  for (const explicitPrefix of EXPLICIT_FILE_PREFIXES) {
    if (path.startsWith(explicitPrefix)) return false;
  }
  return true;
}

/**
 * 对象的**显式分区归属**（R1 冻结面：BUG-06 的消费面）。
 *
 * 今天归属只能由 `pathBelongsToSection` 从路径前缀反推，而 `pluginData` / `pluginFiles` /
 * `pluginAssets` / `extras` 四个分区的对象根是同一条 `''`，于是互相串台：只推 `extras`
 * 会把远端的 `pluginData` 对象纳入本分区，再按「本机没有 = 本机删了」把它们删掉。
 *
 * 归属的**持久化**由队列在 `ObjectEntry` 上落 `sectionId`（`model/manifest.ts`）；
 * 执行层只读这一份，读不到就返回 `null`，由调用方退回路径判定 —— 绝不靠猜。
 *
 * TODO(BUG-06)：`sectionId` 正式落到 `contracts.ts` 的 `ObjectEntry` 之后，删除本过渡类型
 * 与 `sectionIdOfEntry`，调用方直接读 `entry.sectionId`。
 */
export interface SectionTaggedObjectEntry extends ObjectEntry {
  /** 对象所属分区。缺省 = 老清单没落该字段（此时必须退回路径判定）。 */
  readonly sectionId?: SectionId;
}

/** 读对象的显式分区归属；没有就是 `null`（不是空串，也不猜）。 */
export function sectionIdOfEntry(entry: ObjectEntry | SectionTaggedObjectEntry): SectionId | null {
  const tagged = (entry as SectionTaggedObjectEntry).sectionId;
  return typeof tagged === 'string' ? tagged : null;
}

/**
 * 对象是否归属本分区（BUG-06 规则面）。
 *
 * 两条路**不可混用**：
 * - 记录带了 `sectionId`（新清单 / 新落地记录）⇒ **只认它**，绝不再拿路径前缀投票；
 *   四个同根分区（`pluginData` / `pluginFiles` / `pluginAssets` / `extras`）靠它才分得开。
 * - 记录没有 `sectionId`（BUG-06 之前写下的旧清单）⇒ 回退路径前缀。这是向后兼容路径，
 *   不会因为「新代码要干净」就把旧清单的对象丢掉或错判。
 */
function ownsObject(
  candidate: SectionTaggedObjectEntry | undefined,
  path: ObjectPath,
  section: SectionId,
): boolean {
  const explicit = candidate === undefined ? null : sectionIdOfEntry(candidate);
  if (explicit !== null) return explicit === section;
  // ↓ 旧清单路径（无 `sectionId` 字段）：只能按路径反推。
  return pathBelongsToSection(path, section);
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

function assertReadable(provider: SyncProvider): void {
  if (!provider.capabilities.has('read')) {
    throw unsupportedCapability(provider.id, 'read', 'channel does not declare read capability');
  }
}

/** 远端对象现状。`missing` = 对象根还不存在（首次推送）；`corrupt` 一律抛（R-03）。 */
interface RemoteListing {
  /** `missing` 只说明对象根不存在，**不能**用来证明「远端删掉了某对象」。 */
  readonly kind: 'ok' | 'missing';
  readonly objects: Map<string, RemoteObjectRef>;
}

async function listRemote(lister: DetailedLister, prefix: string): Promise<RemoteListing> {
  const outcome = await lister.listDetailed(prefix);
  if (outcome.kind === 'ok') {
    const map = new Map<string, RemoteObjectRef>();
    for (const ref of outcome.objects) map.set(ref.key, ref);
    return { kind: 'ok', objects: map };
  }
  if (outcome.kind === 'missing') return { kind: 'missing', objects: new Map() };
  throw new SyncTransportError(`object list unreadable: ${outcome.detail}`, {
    kind: 'protocol',
    retryable: false,
    code: 'object-list-corrupt',
  });
}

async function readRemoteObject(
  provider: SyncProvider,
  ref: RemoteObjectRef,
): Promise<{ readonly bytes: Uint8Array; readonly hash: ContentHash }> {
  assertReadable(provider);
  const bytes = await provider.read(ref.version === undefined ? { key: ref.key } : { key: ref.key, version: ref.version });
  return { bytes, hash: hashBytes(bytes) };
}

/**
 * 引用上的**明文域身份哈希**（BUG-14：对象身份只有一个域）。
 *
 * 栈会把身份投影到 `logicalHash`，而 `hash` 可能是密文摘要或分块指针摘要
 * （`hashDomain` 为 `ciphertext` / `chunked`）。拿物理域摘要当身份的后果不是「误判一次」：
 * `remoteInfo.hash !== baselineHash` 恒成立，两侧明明一致也会被判成「远端改过」，
 * pull 于是用同一份内容覆盖本机；`writeGuarded` / `removeGuarded` 的 CAS 期望值也一起错域。
 *
 * 取不到明文身份时返回 `undefined`，由调用方按能力读回明文自算（读不了就 fail-closed 报冲突）。
 */
function plaintextIdentityOf(ref: RemoteObjectRef): ContentHash | undefined {
  const annotated = ref as DomainHashRef;
  if (annotated.logicalHash !== undefined) return annotated.logicalHash;
  if (annotated.hashDomain === undefined || annotated.hashDomain === 'plaintext') return ref.hash;
  return undefined;
}

async function resolveRemoteInfo(
  provider: SyncProvider,
  ref: RemoteObjectRef,
): Promise<{ readonly hash: ContentHash; readonly bytes?: Uint8Array }> {
  const identity = plaintextIdentityOf(ref);
  if (identity !== undefined) return { hash: identity };
  if (!provider.capabilities.has('read')) {
    throw providerConflict(
      provider.id,
      ref.key,
      'remote object has no hash and the channel cannot read it back; refusing an unconditional write',
    );
  }
  const read = await readRemoteObject(provider, ref);
  return { hash: read.hash, bytes: read.bytes };
}

async function readLocalChecked(local: LocalSectionSnapshot, path: ObjectPath, expectedHash: ContentHash): Promise<Uint8Array> {
  const body = await local.read(path);
  const actual = hashBytes(body);
  if (actual !== expectedHash) {
    throw new SyncTransportError(`local object changed during sync: ${path}`, {
      kind: 'protocol',
      retryable: false,
      code: 'local-changed-during-sync',
    });
  }
  return body;
}

function assertLocalWriter(local: LocalSectionSource): NonNullable<LocalSectionSource['writeObject']> {
  if (typeof local.writeObject !== 'function') {
    throw unsupportedCapability('local', 'write', 'local section source does not support writing objects');
  }
  return local.writeObject.bind(local);
}

/**
 * 把「副作用落库」类回调串成一条链（对象级并发的前提）。
 *
 * 为什么必须串：账本 append、冲突库 `record` / `resolve` 都是「读—改—写」模型，
 * 并发调用会丢更新（A 读到旧表 → B 读到旧表 → 两份都写回，后写的赢）。而它们只做本机 I/O，
 * 排队成本远小于一次网络往返 —— 该并发的是字节搬运，不是落库顺序。
 *
 * 语义边界：
 * - 每个分区执行（`execute()` 调用）各自一条链，跨分区不互相等；
 * - 回调自身抛错只影响它自己的调用方，不毒化链（否则一次失败会把整轮串行化通道卡死）；
 * - 只包装写类回调；`readBaseBytes` / `onProgress` / `onNotice` 原样透传。
 */
function serializeSectionCallbacks(options: SectionExecutorOptions): SectionExecutorOptions {
  let chain: Promise<unknown> = Promise.resolve();
  const queue = <T>(run: () => Promise<T>): Promise<T> => {
    // 前一个成功或失败都照跑（失败已在它自己的调用方处上报）。
    const next = chain.then(run, run);
    chain = next.catch(() => undefined);
    return next;
  };
  const onLocalChange = options.onLocalChange;
  const onBaseBlob = options.onBaseBlob;
  const onPathConverged = options.onPathConverged;
  const onConflict = options.onConflict;
  return {
    ...options,
    ...(onLocalChange === undefined
      ? {}
      : { onLocalChange: (event: LocalObjectChangeEvent) => queue(() => onLocalChange(event)) }),
    ...(onBaseBlob === undefined
      ? {}
      : { onBaseBlob: (hash: ContentHash, bytes: Uint8Array) => queue(() => onBaseBlob(hash, bytes)) }),
    ...(onPathConverged === undefined
      ? {}
      : { onPathConverged: (path: ObjectPath) => queue(() => onPathConverged(path)) }),
    ...(onConflict === undefined
      ? {}
      : { onConflict: (record: StoredConflictRecord) => queue(() => onConflict(record)) }),
  };
}

/**
 * 造一个 SectionExecutor（支持 push / pull / bidirectional）。
 *
 * 返回值只报「成功/跳过」：失败用抛错表达，让 `sync-group` 统一记账（它才是基线与部分成功的裁决者）。
 */
export function createSectionExecutor(options: SectionExecutorOptions): SectionExecutor {
  const providers = new Map<string, SyncProvider>();
  for (const provider of options.providers) providers.set(provider.id, provider);
  const prefix = normalizePrefix(options.objectsPrefix ?? '');

  return {
    async execute(item: SectionPlanItem, context: SectionExecutionContext): Promise<SectionExecution> {
      // 回调串行化（对象级并发的前提）：账本 append 与冲突库都是「读—改—写」模型，
      // 并发调用会丢更新；而它们只做本机 I/O，排队不会拖慢网络段。
      // 网络与字节搬运照旧并发，这里排的只是副作用落库的顺序。
      const opts = serializeSectionCallbacks(options);
      const provider = providers.get(item.providerId);
      if (provider === undefined) {
        throw new SyncTransportError(`provider not configured: ${item.providerId}`, {
          kind: 'config',
          retryable: false,
          code: 'provider-not-configured',
        });
      }
      const lister = asLister(provider);
      const direction = context.direction;
      if (direction === 'push' || direction === 'bidirectional') assertWritable(provider);
      if (direction === 'pull' || direction === 'bidirectional') assertReadable(provider);
      await provider.connect();

      const local = await opts.local.scan(item.sectionId);
      const remoteListing = await listRemote(lister, prefix);
      const remote = remoteListing.objects;
      const baseline = opts.getBaseline === undefined ? null : await opts.getBaseline(context.groupId);

      const localMap = new Map<ObjectPath, ObjectEntry>();
      for (const entry of Object.values(local.manifest.objects)) {
        localMap.set(entry.path, entry);
      }

      const pathSet = new Set<ObjectPath>(localMap.keys());
      // pull / bidirectional 纳入远端属于本分区的对象；push 也纳入基线中属于本分区且远端仍存在的对象以传播删除。
      for (const key of remote.keys()) {
        const path = objectPathFromKey(prefix, key);
        // BUG-06：归属优先读显式 `sectionId`（基线/本机记录里带的），旧清单才回退路径前缀。
        if (path === null || !ownsObject(baseline?.objects[path] ?? localMap.get(path), path, item.sectionId)) {
          continue;
        }
        if (direction !== 'push' || baseline?.objects[path] !== undefined) {
          pathSet.add(path);
        }
      }
      // C4（INV-03）：基线里有、本机与远端都没有的对象也必须进评估集。
      // 否则它永远不在 `paths` 里 —— 基线条目永久占位，哪天任一侧重现就被误判成「单侧新增/删除」。
      // 只在远端列举为 `ok` 时补：`missing`（对象根还不存在）证明不了「远端删掉了它」。
      if (baseline !== null && remoteListing.kind === 'ok') {
        for (const path of Object.keys(baseline.objects)) {
          // BUG-06：同上 —— 显式 `sectionId` 优先，旧清单才回退前缀。
          if (!ownsObject(baseline.objects[path], path, item.sectionId)) continue;
          if (localMap.has(path)) continue;
          if (remote.has(objectKeyOf(prefix, path))) continue;
          pathSet.add(path);
        }
      }
      const paths = [...pathSet].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      const total = paths.length;
      let done = 0;
      // BUG-02：逐对象落地记录是基线推进的唯一增量来源（不再事后重扫本机当基线）。
      // 只记录「本执行器真的看过并处理完」的对象；未收敛（单侧为 null 或两侧不等）也照实记，
      // 由 `advanceLocalBaseline` 判定「不推进」，绝不在这里就地猜。
      const landed: LandedObjectRecord[] = [];
      const markLanded = (
        path: ObjectPath,
        action: LandedObjectRecord['action'],
        localHash: ContentHash | null,
        remoteHash: ContentHash | null,
        shape?: ObjectEntry,
      ): void => {
        landed.push({
          path,
          action,
          localHash,
          remoteHash,
          // BUG-06：归属由执行上下文给出，不靠后续按路径反推。
          sectionId: item.sectionId,
          ...(shape === undefined
            ? {}
            : {
                size: shape.size,
                kind: shape.kind,
                ...(shape.mode === undefined ? {} : { mode: shape.mode }),
                ...(shape.mtimeMs === undefined ? {} : { mtimeMs: shape.mtimeMs }),
              }),
        });
      };
      const report = (line?: string): void => {
        opts.onProgress?.({
          sectionId: item.sectionId,
          done,
          total,
          ...(line === undefined ? {} : { line }),
        });
      };

      const writeLocal = direction === 'push' ? undefined : assertLocalWriter(opts.local);
      const removeLocal = opts.local.removeObject?.bind(opts.local);
      const sectionEncrypted = local.manifest.sections[item.sectionId]?.encrypted === true;

      const recordConflictAndThrow = async (
        path: ObjectPath,
        key: string,
        reason: MergeConflictReason,
        message: string,
        sides: {
          readonly ancestorHash?: ContentHash;
          readonly localHash?: ContentHash;
          readonly remoteHash?: ContentHash;
        },
      ): Promise<never> => {
        if (opts.onConflict !== undefined) {
          await opts.onConflict({
            path,
            reason,
            detectedAt: new Date().toISOString(),
            ancestor: { hash: sides.ancestorHash ?? null, modifiedAt: null },
            local: { hash: sides.localHash ?? null, modifiedAt: null },
            remote: { hash: sides.remoteHash ?? null, modifiedAt: null },
          });
        }
        throw providerConflict(provider.id, key, message);
      };

      const emittedNotices = new Set<string>();
      const surfaceGuardNotice = (res: { readonly degraded: boolean; readonly notice: string | undefined }): void => {
        if (!res.degraded || res.notice === undefined) return;
        if (emittedNotices.has(res.notice)) return;
        emittedNotices.add(res.notice);
        opts.onNotice?.(res.notice);
      };

      /**
       * 覆盖远端时的断言选择（纯省往返，不降级语义）。
       *
       * 前提：列举在同一份快照上给了**内容身份**与**版本令牌**两个事实。此时把版本交给服务端
       * 做 `If-Match`，与「把全文读回来自己算 hash 再比」等价（同一版本 ⇒ 同一内容），
       * 但省掉「取版本 → 读全文 → 复核版本」三次往返。
       *
       * 只要有一项缺失（列举不带摘要、不带版本、或身份是读回来的而不是列举给的），
       * 就退回 hash 断言 —— 那条路径的读回校验一次不少。
       */
      const writeExpectationFor = (
        ref: RemoteObjectRef,
        resolved: { readonly hash: ContentHash },
      ): ExpectedCurrent => {
        const listedIdentity = plaintextIdentityOf(ref);
        if (listedIdentity !== undefined && ref.version !== undefined && listedIdentity === resolved.hash) {
          return { kind: 'version-pinned', version: ref.version, hash: listedIdentity };
        }
        return { kind: 'hash', hash: resolved.hash };
      };

      // 并发下「第一个失败」仍必须是一个确定值：按**路径序号最小者**胜，而不是按时间先后。
      // 否则同一次失败在不同时序下会带出不同的 error，重试判定就成了掷骰子。
      let failure: { readonly index: number; readonly error: unknown } | undefined;
      const recordFailure = (index: number, error: unknown): void => {
        if (failure === undefined || index < failure.index) failure = { index, error };
      };
      let cursor = 0;
      const runWorker = async (): Promise<void> => {
        for (;;) {
          if (cursor >= total) return;
          const index = cursor;
          cursor += 1;
          // 失败后不再领新对象：串行口径下失败点之后的对象本来就不会被碰。
          if (failure !== undefined) return;
          const path = paths[index] as ObjectPath;
          // 取消后不再领新对象，但**不在这里抛**：已在飞的那一批跑完再统一判定，
          // 否则 `execute()` 先返回、后台 worker 还在写 —— 「取消之后仍有写入」是更坏的形态。
          if (context.signal?.aborted === true) return;
          const key = objectKeyOf(prefix, path);
          const localEntry = localMap.get(path);
          const remoteRef = remote.get(key);
          const baselineHash = baseline?.objects[path]?.hash;

          try {
            if (localEntry === undefined && remoteRef === undefined) {
              // C4：两侧都不存在 = 双端一致地「没有」。落一条 both-null 记录，让
              // `advanceLocalBaseline` 走「落墓碑 + 从 objects 移除」，把僵尸条目清掉。
              markLanded(path, 'in-sync', null, null);
              done += 1;
              report(`\u2013 ${path}`);
              continue;
            }

            // 1. 仅本机有
            if (localEntry !== undefined && remoteRef === undefined) {
              if (baselineHash !== undefined) {
                if (localEntry.hash !== baselineHash) {
                  await recordConflictAndThrow(
                    path,
                    key,
                    'delete-vs-modify',
                    `delete-vs-modify: remote deleted ${path} while local modified it`,
                    { ancestorHash: baselineHash, localHash: localEntry.hash },
                  );
                }
                // 远端单侧删除，本机未动
                if (direction === 'pull' || direction === 'bidirectional') {
                  // BUG-04（PROBE-10）：远端「缺失」不是删除意图的证明，只有**已提交墓碑**才是。
                  // 没有墓碑就删本机文件 = 拿一次观测事故换用户数据；这里一律报冲突、零删除。
                  const deletion = evaluateRemoteDeletion({
                    facts: opts.remoteTombstones,
                    path,
                    baselineGeneration: baseline?.generation ?? 0,
                  })
                  if (!deletion.allowed) {
                    await recordConflictAndThrow(
                      path,
                      key,
                      'delete-vs-modify',
                      `remote object ${path} is missing without a committed tombstone (${deletion.reason}); keeping the local file`,
                      { ancestorHash: baselineHash, localHash: localEntry.hash },
                    );
                  }
                  if (removeLocal !== undefined) {
                    const beforeBytes = await readLocalChecked(local, path, localEntry.hash);
                    await opts.onLocalChange?.({
                      path,
                      beforeBytes,
                      beforeHash: localEntry.hash,
                      source: 'delete',
                      encrypted: sectionEncrypted,
                    });
                    await removeLocal(item.sectionId, path, localEntry.hash);
                    await opts.onPathConverged?.(path);
                    markLanded(path, 'removed-local', null, null);
                    done += 1;
                    report(`\u2713 ${path}`);
                    continue;
                  }
                }
                // C6-B：合法跳过也要留痕（方向不允许 / 本机不支持删除），
                // 否则上层分不清「对象不存在」与「执行器漏报」。
                markLanded(path, 'skipped', localEntry.hash, null);
                done += 1;
                report(`\u2013 ${path}`);
                continue;
              }
              // 无基线：本机单侧新增
              if (direction === 'push' || direction === 'bidirectional') {
                const body = await readLocalChecked(local, path, localEntry.hash);
                  // `absent-listed`：本轮开头的那次 `listDetailed` 已经证明远端没有这个键
              // （`ok` = 完整索引里没有；`missing` = 对象根整个不存在）。条件写通道据此
              // 直接发 `If-None-Match: *`，省掉一次「预读确认不存在」的往返；
              // 断言仍在服务端执行，被别人抢先创建照样 412/409 回来。
              surfaceGuardNotice(await writeGuarded(provider, key, body, { kind: 'absent-listed' }));
                await opts.onBaseBlob?.(localEntry.hash, body);
                await opts.onPathConverged?.(path);
                markLanded(path, 'pushed', localEntry.hash, localEntry.hash, localEntry);
                done += 1;
                report(`\u2713 ${path}`);
              } else {
                markLanded(path, 'skipped', localEntry.hash, null);
                done += 1;
                report(`\u2013 ${path}`);
              }
              continue;
            }

            // 2. 仅远端有
            if (localEntry === undefined && remoteRef !== undefined) {
              const remoteInfo = await resolveRemoteInfo(provider, remoteRef);
              if (baselineHash !== undefined) {
                if (remoteInfo.hash !== baselineHash) {
                  await recordConflictAndThrow(
                    path,
                    key,
                    'delete-vs-modify',
                    `delete-vs-modify: local deleted ${path} while remote modified it`,
                    { ancestorHash: baselineHash, remoteHash: remoteInfo.hash },
                  );
                }
                // 本机单侧删除，远端未动
                if ((direction === 'push' || direction === 'bidirectional') && provider.capabilities.has('delete')) {
                  surfaceGuardNotice(await removeGuarded(provider, key, { kind: 'hash', hash: remoteInfo.hash }));
                  await opts.onPathConverged?.(path);
                  markLanded(path, 'removed-remote', null, null);
                  done += 1;
                  report(`\u2713 ${path}`);
                } else {
                  markLanded(path, 'skipped', null, remoteInfo.hash);
                  done += 1;
                  report(`\u2013 ${path}`);
                }
                continue;
              }
              // 无基线：远端单侧新增
              if (direction === 'pull' || direction === 'bidirectional') {
                const remoteBytes = remoteInfo.bytes ?? (await readRemoteObject(provider, remoteRef)).bytes;
                const afterHash = hashBytes(remoteBytes);
                await opts.onLocalChange?.({
                  path,
                  afterHash,
                  source: 'remote',
                  encrypted: sectionEncrypted,
                });
                await writeLocal!(item.sectionId, path, remoteBytes, null);
                await opts.onBaseBlob?.(afterHash, remoteBytes);
                await opts.onPathConverged?.(path);
                markLanded(path, 'pulled', afterHash, afterHash, {
                  path,
                  hash: afterHash,
                  // C6-D：尺寸优先取远端 listing 的真值；listing 不给才用刚读到/写下的字节长度。
                  size: remoteRef.size ?? remoteBytes.length,
                  // `LocalSectionSource.writeObject` 落盘的是普通文件（写的是字节，不建符号链接），
                  // 所以这里的 kind 是写入动作的结果，不是对远端形态的猜测。
                  kind: 'file',
                });
                done += 1;
                report(`\u2713 ${path}`);
              } else {
                markLanded(path, 'skipped', null, remoteInfo.hash);
                done += 1;
                report(`\u2013 ${path}`);
              }
              continue;
            }

            // 3. 两侧都有
            const localOk = localEntry!;
            const remoteOk = remoteRef!;
            const remoteInfo = await resolveRemoteInfo(provider, remoteOk);
            if (remoteInfo.hash === localOk.hash) {
              if (opts.onBaseBlob !== undefined && baselineHash !== localOk.hash) {
                const body = await readLocalChecked(local, path, localOk.hash);
                await opts.onBaseBlob(localOk.hash, body);
              }
              await opts.onPathConverged?.(path);
              markLanded(path, 'in-sync', localOk.hash, localOk.hash, localOk);
              done += 1;
              report(`\u2013 ${path}`);
              continue;
            }

            if (direction === 'push') {
              // 红线（P0-01）：仅当有共同基线且远端未偏离基线时才允许单侧覆盖推送；
              // 无基线或远端已被他机修改时必须报冲突，绝不静默覆盖远端。
              if (baselineHash === undefined || remoteInfo.hash !== baselineHash) {
                await recordConflictAndThrow(
                  path,
                  key,
                  'both-modified-same-region',
                  baselineHash === undefined
                    ? `ancestor-missing: refusing to overwrite remote ${path} without baseline`
                    : `remote-diverged: refusing to overwrite remote ${path} modified since baseline`,
                  { ancestorHash: baselineHash, localHash: localOk.hash, remoteHash: remoteInfo.hash },
                );
              }
              const body = await readLocalChecked(local, path, localOk.hash);
              surfaceGuardNotice(await writeGuarded(provider, key, body, writeExpectationFor(remoteOk, remoteInfo)));
              await opts.onBaseBlob?.(localOk.hash, body);
              await opts.onPathConverged?.(path);
              markLanded(path, 'pushed', localOk.hash, localOk.hash, localOk);
              done += 1;
              report(`\u2713 ${path}`);
              continue;
            }

            // pull / bidirectional：先看是否单侧改动
            if (baselineHash !== undefined && localOk.hash === baselineHash) {
              // 远端单侧改动 → 写本机
              const beforeBytes = await readLocalChecked(local, path, localOk.hash);
              const remoteBytes = remoteInfo.bytes ?? (await readRemoteObject(provider, remoteOk)).bytes;
              const afterHash = hashBytes(remoteBytes);
              await opts.onLocalChange?.({
                path,
                beforeBytes,
                beforeHash: localOk.hash,
                afterHash,
                source: 'remote',
                encrypted: sectionEncrypted,
              });
              await writeLocal!(item.sectionId, path, remoteBytes, localOk.hash);
              await opts.onBaseBlob?.(afterHash, remoteBytes);
              await opts.onPathConverged?.(path);
              markLanded(path, 'pulled', afterHash, afterHash, {
                path,
                hash: afterHash,
                // C6-D：尺寸取远端 listing 真值；listing 不给才退回字节长度。
                size: remoteOk.size ?? remoteBytes.length,
                kind: 'file',
              });
              done += 1;
              report(`\u2713 ${path}`);
              continue;
            }

            if (baselineHash !== undefined && remoteInfo.hash === baselineHash) {
              // 本机单侧改动 → bidirectional 推远端，pull 保留本机
              if (direction === 'bidirectional') {
                const body = await readLocalChecked(local, path, localOk.hash);
                surfaceGuardNotice(await writeGuarded(provider, key, body, writeExpectationFor(remoteOk, remoteInfo)));
                await opts.onBaseBlob?.(localOk.hash, body);
                await opts.onPathConverged?.(path);
                markLanded(path, 'pushed', localOk.hash, localOk.hash, localOk);
                done += 1;
                report(`\u2713 ${path}`);
              } else {
                markLanded(path, 'skipped', localOk.hash, remoteInfo.hash);
                done += 1;
                report(`\u2013 ${path}`);
              }
              continue;
            }

            // 双方都改了或无共同基线 → 有祖先字节才做内容级三方合并，否则按 R-07 显式报冲突
            const baseBytes =
              baselineHash !== undefined && opts.readBaseBytes !== undefined
                ? await opts.readBaseBytes(path, baselineHash)
                : null;
            if (baseBytes === null) {
              await recordConflictAndThrow(
                path,
                key,
                'both-modified-same-region',
                baselineHash === undefined
                  ? `ancestor-missing: both local and remote have different versions of ${path}`
                  : `both-modified: local and remote diverged on ${path} without base bytes`,
                { ancestorHash: baselineHash, localHash: localOk.hash, remoteHash: remoteInfo.hash },
              );
            }

            const localBytes = await readLocalChecked(local, path, localOk.hash);
            const remoteBytes = remoteInfo.bytes ?? (await readRemoteObject(provider, remoteOk)).bytes;
            const merged = await mergeObject({ path, base: baseBytes!, local: localBytes, remote: remoteBytes });
            if (merged.outcome.kind === 'conflict' || merged.outcome.kind === 'unmergeable') {
              return await recordConflictAndThrow(
                path,
                key,
                merged.outcome.reason,
                `merge-conflict(${merged.outcome.reason}): ${path}`,
                { ancestorHash: baselineHash, localHash: localOk.hash, remoteHash: remoteInfo.hash },
              );
            }
            if (merged.outcome.kind === 'deleted') {
              // BUG-04（聚合删除）：两侧都解析成删除时，口径与单侧删除**完全一致** ——
              // 「本机未改」+「已提交墓碑」两个条件缺一不可（DD-05：读侧只认已提交清单，
              // 本机基线只回答「本机改没改」）。
              //
              // 可达性说明（**本分支当前不可达**，别误以为这里被覆盖了）：
              // `mergeObject` 的生产者 `deleted` 只有三处（`core/merge.ts:105` 两侧都缺、
              // `:115` 取到的一侧缺失、`:128` 留下的一侧等于 base），而执行器调它时
              // local/remote 都是读出来的实体字节；「某一侧等于 base」又已被上游两处截走
              // （`executor.ts` 的 `localOk.hash === baselineHash` 与 `remoteInfo.hash === baselineHash`）。
              // 守卫按口径留下：一旦 merge 的删除语义被放宽，这里不会成为第二个无围栏的删除点。
              if (baselineHash === undefined || localOk.hash !== baselineHash) {
                await recordConflictAndThrow(
                  path,
                  key,
                  'delete-vs-modify',
                  `both sides resolved to deletion but the local copy diverged from the baseline: ${path}`,
                  { ancestorHash: baselineHash, localHash: localOk.hash, remoteHash: remoteInfo.hash },
                );
              }
              const deletion = evaluateRemoteDeletion({
                facts: opts.remoteTombstones,
                path,
                baselineGeneration: baseline?.generation ?? 0,
              });
              if (!deletion.allowed) {
                await recordConflictAndThrow(
                  path,
                  key,
                  'delete-vs-modify',
                  `both sides resolved to deletion without a committed tombstone (${deletion.reason}): ${path}`,
                  { ancestorHash: baselineHash, localHash: localOk.hash, remoteHash: remoteInfo.hash },
                );
              }
              if (removeLocal !== undefined) {
                await opts.onLocalChange?.({
                  path,
                  beforeBytes: localBytes,
                  beforeHash: localOk.hash,
                  source: 'delete',
                  encrypted: sectionEncrypted,
                });
                await removeLocal(item.sectionId, path, localOk.hash);
              }
              if (direction === 'bidirectional' && provider.capabilities.has('delete')) {
                surfaceGuardNotice(await removeGuarded(provider, key, { kind: 'hash', hash: remoteInfo.hash }));
              }
              await opts.onPathConverged?.(path);
              markLanded(path, 'merged', null, null);
              done += 1;
              report(`\u2713 ${path}`);
              continue;
            }

            const mergedBytes = merged.outcome.bytes;
            const mergedHash = hashBytes(mergedBytes);
            if (mergedHash !== localOk.hash) {
              await opts.onLocalChange?.({
                path,
                beforeBytes: localBytes,
                beforeHash: localOk.hash,
                afterHash: mergedHash,
                source: 'merge',
                encrypted: sectionEncrypted,
              });
              await writeLocal!(item.sectionId, path, mergedBytes, localOk.hash);
            }
            if (direction === 'bidirectional' && mergedHash !== remoteInfo.hash) {
              surfaceGuardNotice(await writeGuarded(provider, key, mergedBytes, writeExpectationFor(remoteOk, remoteInfo)));
            }
            if (direction === 'bidirectional' || mergedHash === remoteInfo.hash) {
              await opts.onBaseBlob?.(mergedHash, mergedBytes);
            }
            await opts.onPathConverged?.(path);
            markLanded(
              path,
              'merged',
              mergedHash,
              direction === 'bidirectional' ? mergedHash : remoteInfo.hash,
              { path, hash: mergedHash, size: mergedBytes.length, kind: 'file' },
            );
            done += 1;
            report(`\u2713 ${path}`);
          } catch (error) {
            // 失败对象也计入 done（它是「处理过」的），并先留一行 ✗ 再结束 —— 用户要看到卡在哪个对象。
            done += 1;
            const code = error instanceof SyncTransportError ? (error.code ?? error.kind) : 'write-failed';
            report(`\u2717 ${path} \u2014 ${code}`);
            // C5（DD-03）：用返回值而不是 `throw` 表达失败，把**已处理完**对象的落地记录带出去。
            // 否则同分区后面一个冲突就让前面已改写本机的对象永远进不了基线（BUG-10 形态）。
            recordFailure(index, error);
            return;
          }
        }
      };
      const workers = resolveObjectConcurrency(opts.concurrency, total);
      await Promise.all(Array.from({ length: workers }, runWorker));
      // 取消是「整轮不算成功」：原实现发现取消就抛出；并发下改成「在飞的跑完再抛」，
      // 语义不变（分区不报成功），但不会留下后台仍在写的 worker。
      if (context.signal?.aborted === true) {
        throw new SyncTransportError(`execution cancelled after ${done}/${total} objects`, {
          kind: 'protocol',
          retryable: false,
          code: 'provider-aborted',
        });
      }
      if (failure !== undefined) return { status: 'failed', error: failure.error, landedObjects: landed };
      return { status: 'succeeded', landedObjects: landed };
    },
  };
}

export interface AdapterSectionSourceOptions {
  readonly adapters: readonly ConfigAdapter<unknown>[];
  readonly host: HostContext;
  /** 活取扫描作用域（与 dashboard/diff 共用 `includeItems` 白名单）。 */
  readonly scope?: ScanScopeProvider;
  /** 缺省 `local-device`（清单里的设备身份，不参与内容判定）。 */
  readonly deviceId?: DeviceId;
  readonly now?: () => number;
  /**
   * 通道加密态（BUG-12）：必须与 `SyncRunInput.encrypted` 同源。
   * 缺省 `false` 会让 `manifest.sections[id].encrypted` 说假话，撤销账本按「明文分区」记账。
   */
  readonly encrypted?: boolean;
}

function assertSafeRelativePath(path: ObjectPath): void {
  if (
    path === ''
    || path.startsWith('/')
    || path.startsWith('\\')
    || /^[A-Za-z]:/.test(path)
    || path.split(/[\\/]/).some((seg) => seg === '..' || seg === '.')
  ) {
    throw new SyncTransportError(`unsafe local object path: ${path}`, {
      kind: 'protocol',
      retryable: false,
      code: 'unsafe-object-path',
    });
  }
}

function buildJsonImportContext(host: HostContext, section: SectionId, data: unknown): ImportContext {
  const sectionsRecord = Object.fromEntries(
    SECTION_IDS.map((id) => [id, id === section]),
  ) as Record<SectionId, boolean>;
  const platform: Manifest['source']['platform'] =
    host.platform === 'win32' || host.platform === 'darwin' || host.platform === 'linux'
      ? host.platform
      : 'linux';
  const manifest: Manifest = {
    schemaVersion: 1,
    exporter: { name: 'dsh-config-manager', version: '2.0.0' },
    source: { dshVersion: host.dshVersion ?? '0.0.0', platform, arch: process.arch },
    exportedAt: new Date().toISOString(),
    sourceHome: host.homeDir,
    sections: sectionsRecord,
    security: { containsSecrets: false, encrypted: false, encryption: null },
  };
  return {
    manifest,
    targetPlatform: host.platform,
    target: host,
    sections: new Map<SectionId, unknown>([[section, data]]),
    pathMappings: [],
    resolutions: {},
    secretInputs: {},
    log: createLogger({ level: 'error' }),
    msg: (key: string) => key,
  };
}

export async function applyJsonSectionPayload(
  adapter: ConfigAdapter<unknown>,
  host: HostContext,
  section: SectionId,
  body: Uint8Array,
  expectedHash: ContentHash | null,
): Promise<void> {
  // 写前条件复核：重新导出本机该分区，验证 hash 与 expectedHash 一致
  const currentExported = await adapter.export(host, { includeSecrets: false });
  const currentHash = currentExported.data === undefined ? null : hashBytes(canonicalJsonBytes(currentExported.data));
  if (expectedHash !== currentHash) {
    throw providerConflict('local', jsonPathOf(section) ?? section, `local section ${section} changed before write`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch (error) {
    throw new SyncTransportError(`invalid JSON payload for ${section}: ${error instanceof Error ? error.message : String(error)}`, {
      kind: 'protocol',
      retryable: false,
      code: 'invalid-json-payload',
    });
  }

  const validation = await adapter.validate(parsed);
  if (!validation.valid) {
    const details = validation.issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ');
    throw new SyncTransportError(`validation failed for ${section}: ${details}`, {
      kind: 'protocol',
      retryable: false,
      code: 'json-validation-failed',
    });
  }

  const importCtx = buildJsonImportContext(host, section, parsed);
  const items: PlanItem[] = await adapter.analyzeImport(parsed, importCtx);
  const errorItems = items.filter((planItem) => planItem.kind === 'Error');
  if (errorItems.length > 0) {
    const details = errorItems.map((entry) => `${entry.id}: ${entry.description}`).join('; ');
    throw new SyncTransportError(`plan errors for ${section}: ${details}`, {
      kind: 'protocol',
      retryable: false,
      code: 'json-plan-error',
    });
  }

  const appliedIds = new Set<string>();
  const rollbackApplied = async (): Promise<void> => {
    if (appliedIds.size === 0 || currentExported.data === undefined) return;
    try {
      const rollbackCtx = buildJsonImportContext(host, section, currentExported.data);
      const rollbackItems = await adapter.analyzeImport(currentExported.data, rollbackCtx);
      for (const rbItem of rollbackItems) {
        if (!appliedIds.has(rbItem.id)) continue;
        if (rbItem.kind === 'Skip' || rbItem.kind === 'Error' || rbItem.kind === 'MissingDependency') continue;
        if (rbItem.kind === 'Conflict') rollbackCtx.resolutions[rbItem.id] = 'useImported';
        await adapter.applyItem(rbItem, rollbackCtx).catch((rbErr) => {
          host.log.warn(`sync-v2 json rollback applyItem failed (${section}/${rbItem.id}): ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        });
      }
      if (adapter.finalizeApply !== undefined) {
        await adapter.finalizeApply(rollbackCtx).catch((rbErr) => {
          host.log.warn(`sync-v2 json rollback finalizeApply failed (${section}): ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
        });
      }
    } catch (rbErr) {
      host.log.warn(`sync-v2 json rollback failed (${section}): ${rbErr instanceof Error ? rbErr.message : String(rbErr)}`);
    }
  };

  try {
    for (const planItem of items) {
      if (planItem.kind === 'Skip' || planItem.kind === 'MissingDependency') continue;
      if (planItem.kind === 'Conflict') {
        importCtx.resolutions[planItem.id] = 'useImported';
      }
      const result = await adapter.applyItem(planItem, importCtx);
      if (!result.ok) {
        throw new SyncTransportError(`applyItem failed for ${section}/${planItem.id}: ${result.message ?? 'unknown'}`, {
          kind: 'protocol',
          retryable: false,
          code: 'local-apply-failed',
        });
      }
      appliedIds.add(planItem.id);
      if (result.warning === true) {
        importCtx.log.warn(`sync-v2 json apply warning (${section}/${planItem.id}): ${result.message ?? 'warning'}`);
      }
    }
    if (adapter.finalizeApply !== undefined) {
      const finalized = await adapter.finalizeApply(importCtx);
      const failed = finalized.find((entry) => !entry.ok);
      if (failed !== undefined) {
        throw new SyncTransportError(`finalizeApply failed for ${section}: ${failed.message ?? 'unknown'}`, {
          kind: 'protocol',
          retryable: false,
          code: 'local-finalize-failed',
        });
      }
    }
  } catch (error) {
    await rollbackApplied();
    throw error;
  }
}

/**
 * 生产用本机侧：分区面来自 v1 适配器（`makeSectionSurfaceOf`），清单口径来自 `scan.ts`。
 *
 * 字节只 export 一次并缓存：同一次 scan 里 `listRelPaths` 与 `readBytes` 问的是同一份数据，
 * 二次 export 会让「hash 用 A 份、写入用 B 份」——那正是 R-02 要灭的错位。
 */
/* ------------------------------------------------------------ BUG-17：本机落盘目标的围栏 */

/**
 * v2 自己的状态目录（`<syncDir>/v2/**`，含分档案作用域）。
 *
 * 为什么单独列：`isReservedInternalRel()` 收的是控制面（快照 / 事务 / 锁 / safe-mode / vault），
 * 不含 v2 状态目录本身；而 v2 的账本、基线、队列全在这一层，一旦被镜像对象写进来，
 * 下一次同步就不是「配置不一致」，而是「状态被投毒」。
 */
const V2_STATE_REL = /^dsh-config-manager\/(?:sync|sync-profiles\/[^/]+)\/v2(?:\/|$)/;

/** 本机落盘目标的拒绝码（与 `atomic-write` 的 `SYMLINK_REJECTED`、`IMPORT_PATH_ESCAPE` 同族不同源）。 */
export const LOCAL_TARGET_REJECTED_CODE = 'LOCAL_TARGET_REJECTED' as const;

function localTargetRejected(section: SectionId, path: ObjectPath, reason: string): SyncTransportError {
  return new SyncTransportError(`refusing to touch local object ${path} in ${section}: ${reason}`, {
    kind: 'protocol',
    retryable: false,
    code: LOCAL_TARGET_REJECTED_CODE,
  });
}

/** 目标该落在哪个根：`osHome` 分区是系统 home，其余是 `$DSH_HOME`（取最长前缀，避免 homeDir 嵌在 osHome 里时判错）。 */
function rootAbsOf(host: HostContext, abs: string): string | null {
  const candidates = [osHomeDirOf(host), host.homeDir]
    .filter((entry) => typeof entry === 'string' && entry !== '')
    .map((entry) => resolve(entry))
    .sort((left, right) => right.length - left.length);
  for (const candidate of candidates) {
    if (abs === candidate || abs.startsWith(`${candidate}${sep}`)) return candidate;
  }
  return null;
}

/**
 * 一个本机对象路径的落盘目标：**门面 + 根内相对路径**，并且三处围栏都在这里合上。
 *
 * BUG-17 的三条缺陷都源于「写路径自己猜」：
 * 1. 根：`pluginData` / `pluginAssets` 的根是**系统 home**（`sectionFileRoot()`），拿 `host.fs`
 *    （`$DSH_HOME`）去写会落进错误目录，还会让 `self` 的 `comparableContent` 哈希对不上；
 *    根选择只走 `core/backup.ts` 的 `resolveFileTargetWithFs`（`fsForSection` 内部按
 *    `sectionFileRoot` 选门面，osHome 缺 `homeFs` 时**显式抛错**而不是退回 `ctx.fs`）。
 * 2. symlink / junction：门面写入口的 `symlink: 'reject'` 只挡**目标自身**那一段；祖先目录被换成
 *    链接（含 Windows junction）仍能逃出根。判据用 `utils/target-safety.ts` 的单一实现。
 * 3. 保留内部路径：落在 `$DSH_HOME` 的控制面（快照 / 事务 / 锁 / safe-mode / vault）与 v2 状态目录
 *    一律拒绝 —— 远端对象不得改写本机的同步账本。
 */
function localTargetOf(
  host: HostContext,
  section: SectionId,
  objectPath: ObjectPath,
): { readonly fs: FileSystemFacade; readonly rel: string; readonly abs: string; readonly rootAbs: string } {
  const base = resolveSyncV2ObjectBase(section);
  const basePath = base === null || base === undefined
    ? ''
    : base.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  const ref = basePath !== '' && objectPath.startsWith(`${basePath}/`)
    ? objectPath.slice(basePath.length + 1)
    : objectPath;

  const { fs, abs } = resolveFileTargetWithFs(host, section, ref);
  const rootAbs = rootAbsOf(host, abs);
  if (rootAbs === null) {
    throw localTargetRejected(section, objectPath, 'target is outside both the DSH home and the OS home');
  }

  const homeAbs = resolve(host.homeDir);
  if (abs === homeAbs || abs.startsWith(`${homeAbs}${sep}`)) {
    const relToHome = normalizePath(relative(homeAbs, abs));
    if (isReservedInternalRel(relToHome) || V2_STATE_REL.test(relToHome)) {
      throw localTargetRejected(section, objectPath, `reserved internal path ${relToHome}`);
    }
  }

  const denied = createTargetSafetyChecker(rootAbs)(abs);
  if (denied !== null) {
    throw localTargetRejected(section, objectPath, `unsafe target (${denied})`);
  }

  return { fs, rel: normalizePath(relative(rootAbs, abs)), abs, rootAbs };
}

export function makeAdapterSectionSource(options: AdapterSectionSourceOptions): LocalSectionSource {
  const surfaceOf = makeSectionSurfaceOf({
    adapters: options.adapters,
    host: options.host,
    ...(options.scope === undefined ? {} : { scope: options.scope }),
    // BUG-12：执行器侧的分区面必须与扫描侧同域，否则两边对同一分区说法不一致。
    ...(options.encrypted === undefined ? {} : { encrypted: options.encrypted }),
  });
  const adapterById = new Map<SectionId, ConfigAdapter<unknown>>();
  for (const adapter of options.adapters) adapterById.set(adapter.id, adapter);
  const deviceId = options.deviceId ?? 'local-device';
  /**
   * 本轮扫描产出的分区摘要（SYNC-FAST）：收尾直接取这里，不再为算摘要重扫分区。
   * 每轮开始由 runtime 调 `resetSectionDigests()` 清空，因此缓存不可能是上一轮的旧值。
   */
  const sectionDigests = new Map<SectionId, SectionDigest>();

  return {
    cachedSectionDigest(section: SectionId): SectionDigest | undefined {
      return sectionDigests.get(section);
    },
    resetSectionDigests(): void {
      sectionDigests.clear();
    },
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
        homeBaseOf: resolveSyncV2ObjectBase,
        ...(options.now === undefined ? {} : { now: () => new Date(options.now!()).toISOString() }),
      });
      const result = await scanner.scan({ deviceId, sections: [section] });
      const scannedDigest = result.manifest.sections[section];
      if (scannedDigest !== undefined) sectionDigests.set(section, scannedDigest);

      const homeBase = resolveSyncV2ObjectBase(section);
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

    async writeObject(
      section: SectionId,
      path: ObjectPath,
      body: Uint8Array,
      expectedHash: ContentHash | null,
    ): Promise<void> {
      assertSafeRelativePath(path);
      if (!isFileSection(section) && jsonPathOf(section) !== null) {
        const adapter = adapterById.get(section);
        if (adapter === undefined) {
          throw unsupportedCapability('local', 'write', `no adapter registered for json section: ${section}`);
        }
        await applyJsonSectionPayload(adapter, options.host, section, body, expectedHash);
        return;
      }

      // BUG-17：根由分区决定（osHome 分区是 `~`），门面与相对路径都从这里取；
      // 目标自身/祖先的 symlink 与保留内部路径已在 `localTargetOf` 里判完。
      const target = localTargetOf(options.host, section, path);
      const exists = await target.fs.exists(target.rel);
      const currentHash = exists ? hashBytes(new Uint8Array(await target.fs.readFile(target.rel))) : null;
      if (currentHash !== expectedHash) {
        throw providerConflict('local', path, `local file ${path} changed before write`);
      }
      await target.fs.writeFile(target.rel, body, { symlink: 'reject' });
    },
    async removeObject(
      section: SectionId,
      path: ObjectPath,
      expectedHash: ContentHash,
    ): Promise<void> {
      assertSafeRelativePath(path);
      if (!isFileSection(section)) {
        throw unsupportedCapability('local', 'delete', `cannot remove whole json section object: ${section}`);
      }
      const target = localTargetOf(options.host, section, path);
      const exists = await target.fs.exists(target.rel);
      if (!exists) return;
      const currentHash = hashBytes(new Uint8Array(await target.fs.readFile(target.rel)));
      if (currentHash !== expectedHash) {
        throw providerConflict('local', path, `local file ${path} changed before delete`);
      }
      await target.fs.remove(target.rel);
    },
  };
}

