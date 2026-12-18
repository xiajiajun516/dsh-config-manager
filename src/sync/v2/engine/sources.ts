/**
 * SyncV2EnginePort 的五个数据源适配（WS-A/C · Wave 4）。
 *
 * 为什么是一个「装配器」而不是一个扫描器：`port.ts:5-14` 已经把纪律写死 ——
 * 端口不扫描、不合并、不算差异；数据源是**注入**的，缺哪个就报 `capability-missing`。
 * 本文件因此只做三件事，一件事都不多做：
 *
 * 1. **装配**：把调用方注入的「能力读入器」拼成冻结接口要求的五个源对象
 *    （`SyncV2DiffSource` / `SyncV2DeviceSource` / `SyncV2ConflictSource` /
 *    `SyncV2VersionSource` / `SyncV2UndoSource`）；
 * 2. **判定**：只做那些必须只有一份实现的**纯分类**（文件级差异五分类、undo 台账 → 可执行
 *    `UndoPlan` 的投影）。这类判定若散在路由/UI 里就会长出第二份口径；
 * 3. **诚实**：读入器缺失 ⇒ **不产出该源**（端口据此报 `capability-missing`、端点回
 *    `state-unreadable`），绝不产出一个「可用但恒空」的对象；读入器给出不可判定的数据 ⇒
 *    抛带码的错误并**点名路径**，绝不把「不知道」并进「没差异」（R-04 同族）。
 *
 * 不新增任何写路径：本文件不 import 任何 fs / 通道模块，全部 IO 由读入器承担；
 * 唯一会被写动作穿过的 `versions.restore` 必须经注入的 `withMutationGate`（与路由同一道门），
 * 拿不到门就**不产出 versions 源**——宁可少一个能力，也不开一条没门的写路径。
 *
 * i18n：本文件所有字面量都是 ASCII 机器码/机器碎片；面向用户的文案由 `src/ui/sync-v2/`
 * 字典按码映射（口径见 `src/routes/sync-v2.ts` 的 detail 约定）。
 */
import { randomUUID } from 'node:crypto';

import { redact } from '../../../security/redaction.ts';
import { diffLines } from '../../../utils/line-diff.ts';
import type {
  ChangeRecord,
  ContentHash,
  DeviceId,
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  UndoPlan,
} from '../contracts.ts';
import type { RemoteObservation } from '../coordinator/safety-gate.ts';
import type {
  SyncV2ConflictSide,
  SyncV2ConflictTriple,
  SyncV2Device,
  SyncV2DiffEntry,
  SyncV2RestoreResult,
  SyncV2UndoDetail,
  SyncV2UndoDiff,
  SyncV2UndoDiffLine,
  SyncV2UndoDecision,
} from '../view-types.ts';
import { SyncV2NotFoundError, summarizeUndoRecords, undoActionOf } from '../view-types.ts';
import {
  BoundedObservationHandleTable,
  SyncV2ObservationError,
  assertDiffPreviewHandle,
} from './port.ts';
import type {
  SyncV2ConflictSource,
  SyncV2DeviceSource,
  SyncV2DiffObservation,
  SyncV2DiffSource,
  SyncV2UndoSource,
  SyncV2VersionSource,
} from './port.ts';

/* ════════════════════════════════════════════════════════════════
 * 错误：本层只给机器码，不给人话
 * ════════════════════════════════════════════════════════════════ */

/** 本层失败码（ASCII）。端口会把它翻成 `diff-source-failed` 等结构原因。 */
export type SyncV2SourceErrorCode =
  | 'diff-undetermined'
  | 'diff-duplicate-path'
  | 'device-record-invalid'
  | 'conflict-record-invalid'
  | 'conflict-undetermined'
  | 'credential-missing'
  | 'provider-unavailable'
  | 'remote-observe-failed'
  | 'restore-write-failed'
  | 'restore-verify-failed'
  | 'current-hashes-undetermined'
  | 'object-bytes-undetermined'
  | 'object-bytes-unusable'
  | 'version-record-invalid'
  | 'version-not-retained'
  | 'version-undetermined'
  | 'version-precondition-failed'
  | 'version-restore-unavailable'
  | 'undo-ledger-invalid';

/** 适配层的显式失败：带码 + ASCII 细节，调用方不必解析 message。 */
export class SyncV2SourceError extends Error {
  readonly code: SyncV2SourceErrorCode;

  constructor(code: SyncV2SourceErrorCode, detail: string) {
    super(`sync-v2-sources:${code}: ${detail}`);
    this.name = 'SyncV2SourceError';
    this.code = code;
  }
}

/* ════════════════════════════════════════════════════════════════
 * 注入面：每个读入器都是调用方已有的能力
 * ════════════════════════════════════════════════════════════════ */

/** 上次双方一致的对象清单 + 本机当前对象清单（一次读入，避免两份观测不同步）。 */
export interface SyncV2BaselineFacts {
  /** 上次一致的清单；首次同步 / 从未建基线为 `null`（**不是**空清单）。 */
  readonly baseline: ManifestV2 | null;
  /** 本机当前对象（由适配器层扫描/导出，本文件不自己扫）。 */
  readonly local: readonly ObjectEntry[];
}

/**
 * 本模块只需的 canonical 本机事实面（与冻结的 `LocalObjectIndex` 结构兼容）。
 *
 * 不从 `repair-contracts.ts` import type：那条链会经 runtime 回到本文件形成依赖环，
 * 冻结模块本身也禁止被 engine 实现反向依赖（T0 契约只导出类型/常量）。
 */
export type LocalObjectFactsObservation =
  | { readonly kind: 'found'; readonly hash: ContentHash }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'invalid-path'; readonly reason: string }
  | { readonly kind: 'inaccessible' }
  | { readonly kind: 'scan-failed' };

export interface LocalObjectFactsSource {
  query(path: string): Promise<LocalObjectFactsObservation>;
}

/** 远端观测三态 + 是否加密（`RemoteObservation` 由通道层给出，含 `corrupt`）。 */
export interface SyncV2RemoteFacts {
  readonly remote: RemoteObservation;
  readonly encrypted: boolean;
  /** 骤降阈值覆盖；缺省留给 `safety-gate` 的 0.3，本文件不另立一套。 */
  readonly maxDropRatio?: number;
}

/** 一台设备的原始记录：缺字段就是缺字段，不许在这里补默认值。 */
export interface SyncV2DeviceRecord {
  readonly deviceId: DeviceId;
  /** 空串 / 缺失 = 该设备没报名字（UI 用 `deviceId` 兜底并标 `nameMissing`）。 */
  readonly deviceName?: string | null;
  /** `null` / 缺失 = 不知道上次在线时间（**不是** epoch，也不是「刚见过」）。 */
  readonly lastSeenAt?: string | null;
}

/** 待裁决冲突的原始事实（`pendingMerge` 分区 + `reviewQueue` 条目合流的产物）。 */
export interface SyncV2ConflictFacts {
  readonly path: ObjectPath;
  readonly reason: SyncV2ConflictTriple['reason'];
  readonly ancestor: SyncV2ConflictSide;
  readonly local: SyncV2ConflictSide;
  readonly remote: SyncV2ConflictSide;
}

/**
 * 装配输入。
 *
 * 每个读入器都可缺省；缺省的后果是**对应的源整个不出现**（端口报 `capability-missing`），
 * 而不是出现一个恒空的源。这条是本文件最重要的一条契约，改它等于把「假就绪」放回来。
 */
export interface SyncV2SourcesInput {
  /**
   * 差异源直接注入（Wave 8 起）：给了就以它为准，不再走本文件的 `readBaseline`/`observeRemote` 组合。
   *
   * 为什么不合并成一种写法：`diff-source.ts` 才是「本机扫描 + 远端观测 + 基线」的真正接线点
   * （它自己缓存同一 group 的观测、自己产 `unknown`）；本文件只保留一条更窄的旧通道，
   * 供只有两份清单的调用方使用。两条并存时**注入的那条赢**，绝不各算一半。
   */
  readonly diffSource?: SyncV2DiffSource
  /** 差异源必需：基线 + 本机对象清单。 */
  readonly readBaseline?: () => Promise<SyncV2BaselineFacts>;
  /** 差异源必需：远端观测（三态）+ 是否加密。 */
  readonly observeRemote?: (groupId: string | null) => Promise<SyncV2RemoteFacts>;
  /** 设备源必需：设备记录（远端 manifest 的 device 记录 + 本机身份）。 */
  readonly readDeviceRecords?: () => Promise<readonly SyncV2DeviceRecord[]>;
  /** 设备源必需：活跃设备数（活跃窗口/心跳协议属于读入器，本文件不猜阈值）。 */
  readonly countActiveDevices?: () => Promise<number>;
  /**
   * 本机身份（`isCurrent` 的唯一依据）；缺省 = 没有一台能标成当前设备。
   *
   * 允许惰性取值（`() => string | undefined`）：装配点是**同步**函数，而身份存在
   * `sync-state.json` 里要异步读盘。给一个同步常量会在装配期拿不到值、把所有设备标成
   * 「不是本机」——那是伪造结论。取到值时返回 id，取不到（旧档案没生成过身份）返回 `undefined`。
   */
  readonly localDeviceId?: string | (() => string | undefined);
  /** 冲突源必需：按对象路径取待裁决事实；无该路径的未裁决冲突即返回 `null`。 */
  readonly readConflict?: (path: ObjectPath) => Promise<SyncV2ConflictFacts | null>;
  /** 版本源必需：`(path, hash)` 是否是本机可恢复的一版（只读）。 */
  readonly resolveVersion?: (path: ObjectPath, hash: ContentHash) => Promise<boolean>;
  /**
   * 版本源必需：恢复某一版（**写路径**，必须经 `withMutationGate`）。
   * 归属校验由本层 `resolve` 单独完成，第三参 `'preverified'` 让宿主执行器不重复扫描证据。
   */
  readonly restoreVersion?: (
    path: ObjectPath,
    hash: ContentHash,
    options?: { readonly preverified?: boolean; readonly snapshotId?: string },
  ) => Promise<SyncV2RestoreResult>;
  /**
   * 写前条件与撤销计划的 canonical 本机事实源（T2/H1）。给了它就不再依赖
   * `readCurrentHashes`（后者可能来自被 selection 收窄的扫描）。
   */
  readonly localObjectIndex?: LocalObjectFactsSource;
  /** 版本源/撤销源写路径的门；与路由 `withMutationGate` 同一道。 */
  readonly withMutationGate?: <T>(operation: string, run: () => Promise<T>) => Promise<T>;
  /** 撤销源必需：该 tx 触及的变更记录（`ChangeRecord` 账本）。 */
  readonly readChangeRecords?: (txId: string) => Promise<readonly ChangeRecord[]>;
  /** 撤销源必需：当前各对象 hash（缺 = 该对象不存在）。 */
  readonly readCurrentHashes?: () => Promise<Readonly<Record<ObjectPath, ContentHash>>>;
  /** 撤销源必需：读某版内容字节（`UndoPlan.restores[].bytes` 的可执行面）。 */
  readonly readObjectBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
}

/** 装配产物：每个键存在与否就是「这个能力到底有没有」。 */
export interface SyncV2SourceBundle {
  readonly diff?: SyncV2DiffSource;
  readonly devices?: SyncV2DeviceSource;
  readonly conflicts?: SyncV2ConflictSource;
  readonly versions?: SyncV2VersionSourceWithPrecondition;
  readonly undo?: SyncV2UndoSource;
}

/* ════════════════════════════════════════════════════════════════
 * 文件级差异：五分类（计划 §10 A7）
 * ════════════════════════════════════════════════════════════════ */

const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/;

function assertHashShape(hash: ContentHash, where: string): void {
  if (!HASH_SHAPE.test(hash)) {
    throw new SyncV2SourceError('diff-undetermined', `${where} has an unusable hash`);
  }
}

/**
 * 一条对象的分类依据。三个 hash 都为 `undefined` 表示「这一侧没有该对象」——
 * 与「读不到」不是同一件事：读不到在进入本函数之前就必须已经被判成 undetermined。
 */
export interface SyncV2ObjectFacts {
  readonly path: ObjectPath;
  readonly localHash?: ContentHash;
  readonly remoteHash?: ContentHash;
  readonly baselineHash?: ContentHash;
}

/**
 * 五分类的**唯一实现**（计划 §10 A7 只给了名字，语义在这里定死并接受测试钉住）。
 *
 * | 本机 | 远端 | 判定 |
 * |---|---|---|
 * | 有=同 | 有=同 | 基线无 → `new`（这一版是新增且已一致）；基线有 → `both` |
 * | 有≠ | 有≠ | 一方等于基线（单侧改动，可收敛）→ `both`；否则 → `conflict` |
 * | 有 | 无 | 基线无 → `new`（本机新增）；等于基线 → `local-only`（远端删了）；否则 `conflict`（删改相撞） |
 * | 无 | 有 | 对称：`new` / `remote-only` / `conflict` |
 * | 无 | 无 | 两侧都没有 → **不出条目**（基线有也意味着双方都删了，没有可执行差异）|
 *
 * 为什么 `both` 敢包含「不同」：五类里没有「单侧改动」这一格，而把它算进 `conflict`
 * 会让仪表盘的冲突数虚高（每个远端更新都变成冲突）。`both` = 「两侧都持有、且不是真冲突」，
 * 真正的双方改写才是 `conflict`。
 */
export function classifyObjectFacts(facts: SyncV2ObjectFacts): SyncV2DiffEntry['class'] | null {
  const { localHash, remoteHash, baselineHash } = facts;

  if (localHash !== undefined && remoteHash !== undefined) {
    if (localHash === remoteHash) return baselineHash === undefined ? 'new' : 'both';
    if (baselineHash === undefined) return 'conflict';
    if (localHash === baselineHash || remoteHash === baselineHash) return 'both';
    return 'conflict';
  }
  if (localHash !== undefined) {
    if (baselineHash === undefined) return 'new';
    return localHash === baselineHash ? 'local-only' : 'conflict';
  }
  if (remoteHash !== undefined) {
    if (baselineHash === undefined) return 'new';
    return remoteHash === baselineHash ? 'remote-only' : 'conflict';
  }
  return null;
}

function indexObjects(
  entries: readonly ObjectEntry[],
  side: 'local' | 'remote' | 'baseline',
): Map<ObjectPath, ContentHash> {
  const out = new Map<ObjectPath, ContentHash>();
  for (const entry of entries) {
    if (typeof entry.path !== 'string' || entry.path === '') {
      throw new SyncV2SourceError('diff-undetermined', `${side} has an object without a path`);
    }
    assertHashShape(entry.hash, `${side}:${entry.path}`);
    const seen = out.get(entry.path);
    if (seen !== undefined && seen !== entry.hash) {
      throw new SyncV2SourceError('diff-duplicate-path', `${entry.path} appears twice in ${side}`);
    }
    out.set(entry.path, entry.hash);
  }
  return out;
}

/**
 * manifest → 对象条目（**带码校验**，绝不把坏形状当成「没有对象」）。
 *
 * `Object.values(undefined)` 会抛 TypeError —— 那不是可诊断的失败；而 `objects` 是数组/字符串时
 * `Object.values` 会交出一堆非条目。两种都必须在读入这一层变成带码错误（F8）。
 */
function manifestObjects(manifest: ManifestV2 | null): readonly ObjectEntry[] {
  if (manifest === null) return [];
  const objects: unknown = manifest.objects;
  if (typeof objects !== 'object' || objects === null || Array.isArray(objects)) {
    throw new SyncV2SourceError('diff-undetermined', 'manifest.objects is not a path-keyed map');
  }
  return Object.values(objects) as readonly ObjectEntry[];
}

/**
 * 三方对象事实 → 差异条目（按 path 升序，path 唯一 —— UI 侧对重复 path 直接抛）。
 *
 * 未知（R-04）：`local` / `remote` / `baseline` 中任何一侧无法给出「有或没有 + hash」时，
 * 该路径必须被**点名**抛错，绝不当成 `both` 或干脆不出现。冻结契约里没有 `unknown` 这一格，
 * 所以「单列」只能落在错误明细里 —— 这是契约能表达的诚实上限。
 */
export function computeDiffEntries(input: {
  readonly local: readonly ObjectEntry[];
  readonly remote: readonly ObjectEntry[];
  readonly baseline: readonly ObjectEntry[] | null;
}): SyncV2DiffEntry[] {
  const local = indexObjects(input.local, 'local');
  const remote = indexObjects(input.remote, 'remote');
  const baseline = input.baseline === null ? null : indexObjects(input.baseline, 'baseline');

  const paths = new Set<string>([...local.keys(), ...remote.keys()]);
  if (baseline !== null) for (const path of baseline.keys()) paths.add(path);

  const entries: SyncV2DiffEntry[] = [];
  for (const path of paths) {
    const facts: SyncV2ObjectFacts = {
      path,
      ...(local.has(path) ? { localHash: local.get(path) as ContentHash } : {}),
      ...(remote.has(path) ? { remoteHash: remote.get(path) as ContentHash } : {}),
      ...(baseline !== null && baseline.has(path)
        ? { baselineHash: baseline.get(path) as ContentHash }
        : {}),
    };
    const cls = classifyObjectFacts(facts);
    if (cls === null) continue;
    entries.push({ path, class: cls });
  }

  entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return entries;
}

/* ════════════════════════════════════════════════════════════════
 * 撤销：账本 → 可执行 UndoPlan
 * ════════════════════════════════════════════════════════════════ */

/**
 * 同一路径在一个 tx 内被写多次时，撤销只回滚到**最早一条的 before**、校验**最晚一条的 after**。
 *
 * 坏 record（既无 `beforeHash` 也无 `afterHash`）不再让整份账本不可用：它按路径记进
 * `conflicted`，由 `buildUndoPlan` 单独进 `skipped: 'conflict'`（F3）—— 一条坏记录不该
 * 让同 tx 里其它可撤销的路径一起消失。
 */
function collapseByPath(records: readonly ChangeRecord[]): {
  readonly facts: Map<ObjectPath, { before?: ContentHash; after?: ContentHash; firstSeq: number; lastSeq: number }>;
  readonly conflicted: Set<ObjectPath>;
} {
  const facts = new Map<ObjectPath, { before?: ContentHash; after?: ContentHash; firstSeq: number; lastSeq: number }>();
  const conflicted = new Set<ObjectPath>();
  for (const record of records) {
    if (typeof record.path !== 'string' || record.path === '') {
      throw new SyncV2SourceError('undo-ledger-invalid', 'change record without path');
    }
    if (record.beforeHash === undefined && record.afterHash === undefined) {
      conflicted.add(record.path);
      continue;
    }
    const current = facts.get(record.path);
    if (current === undefined) {
      facts.set(record.path, {
        ...(record.beforeHash === undefined ? {} : { before: record.beforeHash }),
        ...(record.afterHash === undefined ? {} : { after: record.afterHash }),
        firstSeq: record.seq,
        lastSeq: record.seq,
      });
      continue;
    }
    if (record.seq < current.firstSeq) {
      current.firstSeq = record.seq;
      if (record.beforeHash === undefined) delete current.before;
      else current.before = record.beforeHash;
    }
    if (record.seq > current.lastSeq) {
      current.lastSeq = record.seq;
      if (record.afterHash === undefined) delete current.after;
      else current.after = record.afterHash;
    }
  }
  return { facts, conflicted };
}

/** 撤销一条路径时的判定。 */
export type UndoPathDecision =
  | { readonly kind: 'restore'; readonly path: ObjectPath; readonly expectedCurrentHash: ContentHash; readonly targetHash: ContentHash }
  /** 重建一个被该 tx 删除的对象：契约里用 `expectedCurrentHash: null`（if-none-exists）表达。 */
  | { readonly kind: 'recreate'; readonly path: ObjectPath; readonly targetHash: ContentHash }
  | { readonly kind: 'delete'; readonly path: ObjectPath; readonly expectedCurrentHash: ContentHash }
  | { readonly kind: 'skip'; readonly path: ObjectPath; readonly reason: 'moved-on' | 'missing' | 'not-recreatable' };

/**
 * 单路径撤销判定（纯函数，无 IO）。
 *
 * 硬规则（契约 `UndoPlan` 注释）：当前 hash 必须仍等于该 tx 的 `afterHash`，否则不撤销。
 * 删除型事务（只有 `beforeHash`）走 `recreate`：写前条件写作 `expectedCurrentHash: null`，
 * 即「要求该路径当前不存在」—— 该位置已经又长出别的内容时不覆盖，进 `moved-on`（F2）。
 */
export function decideUndoPath(
  path: ObjectPath,
  facts: { readonly before?: ContentHash; readonly after?: ContentHash },
  currentHash: ContentHash | undefined,
): UndoPathDecision {
  const { before, after } = facts;
  if (after === undefined) {
    if (before === undefined) {
      throw new SyncV2SourceError('undo-ledger-invalid', `${path} has neither beforeHash nor afterHash`);
    }
    // 该 tx 是**删除**（`ChangeRecord.source === 'delete'`，无 afterHash），撤销 = 重建。
    if (currentHash !== undefined) return { kind: 'skip', path, reason: 'moved-on' };
    return { kind: 'recreate', path, targetHash: before };
  }
  if (currentHash === undefined) {
    return { kind: 'skip', path, reason: 'missing' };
  }
  if (currentHash !== after) {
    return { kind: 'skip', path, reason: 'moved-on' };
  }
  if (before === undefined) {
    // 该 tx 是「新建」，撤销 = 删除。
    return { kind: 'delete', path, expectedCurrentHash: after };
  }
  return { kind: 'restore', path, expectedCurrentHash: after, targetHash: before };
}

/**
 * 账本 + 当前 hash + 内容读入器 → `UndoPlan`。
 *
 * `restores[].bytes` 缺失 = 内容已不在本地（例如被 GC），该路径进 `skipped`：
 * 给一个没有字节的 restore 是假的可执行面，界面上的「撤销」会变成静默失败。
 * 原因按语义分开：普通回滚缺字节 = `missing`（目标内容不在本地）；重建缺字节 = `not-recreatable`
 * （这一版本身没了，撤不了 —— 不是「文件丢了」）。
 */
export async function buildUndoPlan(input: {
  readonly txId: string;
  readonly records: readonly ChangeRecord[];
  readonly currentHashes: Readonly<Record<ObjectPath, ContentHash>>;
  readonly readObjectBytes: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>;
}): Promise<UndoPlan | null> {
  if (input.records.length === 0) return null;

  const collapsed = collapseByPath(input.records);
  const plan: UndoPlan = { txId: input.txId, restores: [], deletions: [], skipped: [] };
  const paths = [...new Set([...collapsed.facts.keys(), ...collapsed.conflicted])].sort();

  for (const path of paths) {
    if (collapsed.conflicted.has(path)) {
      plan.skipped.push({ path, reason: 'conflict' });
      continue;
    }
    const facts = collapsed.facts.get(path) as { before?: ContentHash; after?: ContentHash };
    const decision = decideUndoPath(path, facts, input.currentHashes[path]);
    if (decision.kind === 'skip') {
      plan.skipped.push({ path, reason: decision.reason });
      continue;
    }
    if (decision.kind === 'delete') {
      plan.deletions.push({ path, expectedCurrentHash: decision.expectedCurrentHash });
      continue;
    }
    const bytes = await input.readObjectBytes(path, decision.targetHash);
    if (bytes === null) {
      plan.skipped.push({ path, reason: decision.kind === 'recreate' ? 'not-recreatable' : 'missing' });
      continue;
    }
    plan.restores.push({
      path,
      expectedCurrentHash: decision.kind === 'recreate' ? null : decision.expectedCurrentHash,
      bytes,
    });
  }

  return plan;
}

/* ════════════════════════════════════════════════════════════════
 * 设备：排序是数据面的责任
 * ════════════════════════════════════════════════════════════════ */

function trimOrEmpty(value: string | null | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

function compareDevices(left: SyncV2Device, right: SyncV2Device): number {
  if (left.isCurrent !== right.isCurrent) return left.isCurrent ? -1 : 1;
  const leftSeen = left.lastSeenAt === null ? null : Date.parse(left.lastSeenAt);
  const rightSeen = right.lastSeenAt === null ? null : Date.parse(right.lastSeenAt);
  const leftValid = leftSeen !== null && Number.isFinite(leftSeen);
  const rightValid = rightSeen !== null && Number.isFinite(rightSeen);
  if (leftValid && rightValid) {
    if (leftSeen !== rightSeen) return (rightSeen as number) - (leftSeen as number);
  } else if (leftValid !== rightValid) {
    // 读得到时间戳的排在「不知道」之前：null 垫底（read-models 的既定口径）。
    return leftValid ? -1 : 1;
  }
  return left.deviceId < right.deviceId ? -1 : left.deviceId > right.deviceId ? 1 : 0;
}

/** 原始设备记录 → 视图设备（保留「不知道」：名字空就是空，时间 null 就是 null）。 */
export function projectDeviceRecords(
  records: readonly SyncV2DeviceRecord[],
  localDeviceId: string | undefined,
): SyncV2Device[] {
  const seen = new Set<DeviceId>();
  const rows: SyncV2Device[] = [];
  for (const record of records) {
    if (typeof record.deviceId !== 'string' || record.deviceId === '') {
      throw new SyncV2SourceError('device-record-invalid', 'device record without deviceId');
    }
    if (seen.has(record.deviceId)) {
      throw new SyncV2SourceError('device-record-invalid', `${record.deviceId} appears twice`);
    }
    seen.add(record.deviceId);
    const rawSeen = record.lastSeenAt ?? null;
    // 读不出来的时间戳不能变成「刚见过」，也不能变成 epoch；降成 null 让 UI 说「不知道」。
    const lastSeenAt = rawSeen !== null && Number.isFinite(Date.parse(rawSeen)) ? rawSeen : null;
    rows.push({
      deviceId: record.deviceId,
      deviceName: trimOrEmpty(record.deviceName),
      lastSeenAt,
      isCurrent: record.deviceId === localDeviceId,
    });
  }
  rows.sort(compareDevices);
  return rows;
}

/* ════════════════════════════════════════════════════════════════
 * 装配
 * ════════════════════════════════════════════════════════════════ */

function projectConflict(facts: SyncV2ConflictFacts): SyncV2ConflictTriple {
  if (typeof facts.path !== 'string' || facts.path === '') {
    throw new SyncV2SourceError('conflict-record-invalid', 'conflict record without path');
  }
  const reason = facts.reason;
  const allowed: readonly string[] = [
    'both-modified-same-region',
    'delete-vs-modify',
    'both-renamed-differently',
    'type-changed',
    'unparseable',
    'binary-conflict',
  ];
  if (!allowed.includes(reason)) {
    // 未知原因 = 上层用了契约外的枚举 ⇒ 抛，绝不默认成某一类（那会让「未裁决」伪装成已分类）。
    throw new SyncV2SourceError('conflict-record-invalid', `${facts.path} has reason ${String(reason)}`);
  }
  return {
    path: facts.path,
    reason,
    ancestor: facts.ancestor,
    local: facts.local,
    remote: facts.remote,
  };
}

/**
 * 装配五个源。
 *
 * 每个源的产出条件写在 build* 函数的守卫里：读入器不齐 ⇒ 返回 `undefined` ⇒ 端口
 * `requireSource` 抛 `capability-missing`。这正是「缺源如实报缺」，不是「假装可用」。
 */
export function createSyncV2Sources(input: SyncV2SourcesInput): SyncV2SourceBundle {
  const diff = buildDiffSource(input);
  const devices = buildDeviceSource(input);
  const conflicts = buildConflictSource(input);
  const versions = buildVersionSource(input);
  const undo = buildUndoSource(input);

  return {
    ...(diff === undefined ? {} : { diff }),
    ...(devices === undefined ? {} : { devices }),
    ...(conflicts === undefined ? {} : { conflicts }),
    ...(versions === undefined ? {} : { versions }),
    ...(undo === undefined ? {} : { undo }),
  };
}

function buildDiffSource(input: SyncV2SourcesInput): SyncV2DiffSource | undefined {
  // 注入优先：`diff-source.ts` 的实现在扫描 / 观测 / 基线三件事上都比这里的组合更完整
  // （含 `corrupt` 与 `missing` 两种现场的六类判定），两条并存时不许各算一半。
  if (input.diffSource !== undefined) return input.diffSource;
  const { readBaseline, observeRemote } = input;
  if (readBaseline === undefined || observeRemote === undefined) return undefined;

  // T7/S-29：旧的按 groupId 缓存（并发同 groupId 串台 + 条数无上限）已删除。
  // 每次 observe mint 一个一次性句柄；preview 按 handleId 取回这一份观测并消费。
  const handles = new BoundedObservationHandleTable<{
    readonly observation: SyncV2DiffObservation;
    readonly facts: SyncV2BaselineFacts;
    readonly remote: SyncV2RemoteFacts;
  }>();

  return {
    async observe(groupId) {
      const facts = await readBaseline();
      const remote = await observeRemote(groupId);
      const observation: SyncV2DiffObservation = {
        id: randomUUID(),
        kind: 'diff-preview',
        groupId,
        providerId: 'diff',
        providerIdentity: 'diff:sources',
        observedAt: new Date().toISOString(),
        pin: { kind: 'provider-version', version: 'diff-preview' },
        remote: remote.remote,
        singleUse: true,
        baseline: facts.baseline,
        encrypted: remote.encrypted,
        ...(remote.maxDropRatio === undefined ? {} : { maxDropRatio: remote.maxDropRatio }),
      };
      handles.put(observation.id, { observation, facts, remote });
      return observation;
    },

    async preview(handle) {
      // F4：没有可消费的句柄（未 observe / 过期 / 已用过 / 伪造）**不得**自读远端 ——
      // 自读只看得懂 `status`，会把安全门（骤降/加密）整段绕过去。
      assertDiffPreviewHandle(handle);
      const cached = handles.get(handle.id);
      if (cached === undefined) {
        // F4：cache-miss **不得**自读远端。自读只看得懂 `status`，会把安全门（骤降/加密）整段
        // 绕过去 —— 端口是 `observe` → 安全门 → `preview`，任何直接调 preview 的路径都必须先 observe。
        throw new SyncV2ObservationError('observation-expired', 'diff observation handle is unknown, expired, or already used');
      }
      if (cached.observation.groupId !== handle.groupId) {
        throw new SyncV2ObservationError('observation-invalid', 'diff observation handle does not match the stored observation');
      }
      handles.delete(handle.id);
      if (cached.remote.remote.status !== 'ok') {
        // `missing` / `corrupt` 不是「没有差异」：安全门已经在端口侧拦过一次，这里是第二道，
        // 防止有人绕开端口直接调 preview 时把「远端读不出」算成「没有远端对象」。
        throw new SyncV2SourceError(
          'diff-undetermined',
          `remote status is ${cached.remote.remote.status}`,
        );
      }
      return computeDiffEntries({
        local: cached.facts.local,
        remote: manifestObjects(cached.remote.remote.manifest),
        baseline: cached.facts.baseline === null ? null : manifestObjects(cached.facts.baseline),
      });
    },
  };
}

function buildDeviceSource(input: SyncV2SourcesInput): SyncV2DeviceSource | undefined {
  const { readDeviceRecords, countActiveDevices } = input;
  if (readDeviceRecords === undefined || countActiveDevices === undefined) return undefined;
  const declared = input.localDeviceId;

  return {
    async list() {
      const records = await readDeviceRecords();
      // 惰性身份在 `list()` 里解析：此时 `readDeviceRecords` 已经把身份读进读入器的缓存，
      // 同步取值就能拿到，不需要在装配期做同步 IO。
      const localDeviceId = typeof declared === 'function' ? declared() : declared;
      return projectDeviceRecords(records, localDeviceId);
    },
    async activeCount() {
      const count = await countActiveDevices();
      if (!Number.isInteger(count) || count < 0) {
        throw new SyncV2SourceError('device-record-invalid', `activeCount returned ${String(count)}`);
      }
      return count;
    },
  };
}

function buildConflictSource(input: SyncV2SourcesInput): SyncV2ConflictSource | undefined {
  const { readConflict } = input;
  if (readConflict === undefined) return undefined;

  return {
    async get(path) {
      const facts = await readConflict(path);
      // `null` = 该路径没有**未裁决**冲突（不是「读不到」）。读不到必须抛，由读入器决定抛什么。
      return facts === null ? null : projectConflict(facts);
    },
  };
}

/**
 * 版本源 + 撤销写前条件（F1）。
 *
 * 端口 `SyncV2VersionSource.restore(path, hash)` 是冻结的两参签名；第三参是**可选扩展**，
 * 因此本类型仍可赋给端口（多一个可选参数不影响可赋值性），而撤销执行器能带着条件调用。
 */
export type SyncV2VersionSourceWithPrecondition = Omit<SyncV2VersionSource, 'restore'> & {
  restore(
    path: ObjectPath,
    hash: ContentHash,
    expected?: { readonly current: ContentHash | null },
    snapshotId?: string,
    preverified?: boolean,
  ): Promise<SyncV2RestoreResult>;
};

function buildVersionSource(input: SyncV2SourcesInput): SyncV2VersionSourceWithPrecondition | undefined {
  const { resolveVersion, restoreVersion, withMutationGate, readCurrentHashes, localObjectIndex } = input;
  // F9：**读侧不该被写门拦**。只要有 `resolveVersion` 就有 versions 源；缺门/缺恢复器时
  // `restore` 自己报 `version-restore-unavailable`，而不是让整个能力凭空消失。
  if (resolveVersion === undefined) return undefined;

  return {
    async resolve(path, hash) {
      const known = await resolveVersion(path, hash);
      if (typeof known !== 'boolean') {
        throw new SyncV2SourceError('version-record-invalid', `resolveVersion returned ${String(known)}`);
      }
      return known;
    },
    /**
     * 恢复某一版。第三参是可选的写前条件（F1）：`expected.current === null` 表示
     * 「要求该路径当前不存在」（撤销一次删除时重建对象），否则要求当前 hash 精确等于它。
     * 条件不满足即拒写 —— 绝不静默覆盖预览之后才发生的本机改动。
     */
    async restore(path, hash, expected, snapshotId, preverified) {
      if (restoreVersion === undefined || withMutationGate === undefined) {
        throw new SyncV2SourceError(
          'version-restore-unavailable',
          'restore requires restoreVersion and withMutationGate',
        );
      }
      return withMutationGate('sync-v2-restore-version', async () => {
        if (expected !== undefined) {
          if (localObjectIndex === undefined && readCurrentHashes === undefined) {
            // 验不了条件就不写：这是 fail-closed，不是「条件通不过」。
            throw new SyncV2SourceError(
              'version-precondition-failed',
              `cannot verify precondition for ${path}: no current-hash reader`,
            );
          }
          let current: ContentHash | null;
          if (localObjectIndex !== undefined) {
            const observation = await localObjectIndex.query(path);
            if (observation.kind === 'found') {
              current = observation.hash;
            } else if (observation.kind === 'not-found') {
              current = null;
            } else if (observation.kind === 'invalid-path') {
              throw new SyncV2SourceError(
                'version-precondition-failed',
                `cannot verify precondition for ${path}: invalid-path (${observation.reason})`,
              );
            } else {
              // inaccessible / scan-failed：读不出绝不当作不存在。
              throw new SyncV2SourceError(
                'version-precondition-failed',
                `cannot verify precondition for ${path}: local state unreadable`,
              );
            }
          } else {
            const currentHashes = await readCurrentHashes!();
            current = currentHashes[path] ?? null;
          }
          if (current !== expected.current) {
            throw new SyncV2SourceError(
              'version-precondition-failed',
              `${path} expected ${expected.current ?? 'absent'}, found ${current ?? 'absent'}`,
            );
          }
        }
        let result: SyncV2RestoreResult;
        if (snapshotId !== undefined) {
          // D5-B：按所选版本清单校验与取字节，宿主执行器里只认这一份证据。
          result = await restoreVersion(path, hash, { snapshotId });
        } else {
          if (preverified !== true) {
            const known = await resolveVersion(path, hash);
            if (typeof known !== 'boolean') {
              throw new SyncV2SourceError('version-record-invalid', `resolveVersion returned ${String(known)}`);
            }
            if (!known) throw new SyncV2NotFoundError(`sync-v2-engine:version-not-found: ${path}`);
          }
          result = await restoreVersion(path, hash, { preverified: true });
        }
        if (result.path !== path || result.hash !== hash) {
          // 恢复到了别的版本 = 比失败更坏：用户以为撤回了这一版。宁可抛。
          throw new SyncV2SourceError(
            'version-record-invalid',
            `restoreVersion returned ${result.path}@${result.hash}`,
          );
        }
        return result;
      });
    },
  };
}

function buildUndoSource(input: SyncV2SourcesInput): SyncV2UndoSource | undefined {
  const { readChangeRecords, readCurrentHashes, readObjectBytes, localObjectIndex } = input;
  if (
    readChangeRecords === undefined
    || readObjectBytes === undefined
    || (readCurrentHashes === undefined && localObjectIndex === undefined)
  ) {
    return undefined;
  }

  const currentHashesOf = async (records: readonly ChangeRecord[]): Promise<Readonly<Record<ObjectPath, ContentHash>>> => {
    if (localObjectIndex !== undefined) {
      const fromIndex: Record<ObjectPath, ContentHash> = {};
      const paths = new Set<string>();
      for (const record of records) {
        if (typeof record.path === 'string') paths.add(record.path);
      }
      for (const rawPath of paths) {
        const observation = await localObjectIndex.query(rawPath);
        if (observation.kind === 'found') {
          fromIndex[rawPath as ObjectPath] = observation.hash;
          continue;
        }
        if (observation.kind === 'not-found') continue;
        if (observation.kind === 'invalid-path') {
          throw new SyncV2SourceError(
            'undo-ledger-invalid',
            `${rawPath}: invalid-path (${observation.reason})`,
          );
        }
        throw new SyncV2SourceError(
          'version-undetermined',
          `${rawPath}: local state unreadable (${observation.kind})`,
        );
      }
      return fromIndex;
    }
    return await readCurrentHashes!();
  };

  const loadRecords = async (txId: string): Promise<readonly ChangeRecord[] | null> => {
    const records = await readChangeRecords(txId);
    return records.length === 0 ? null : records;
  };

  const loadPlan = async (txId: string, records: readonly ChangeRecord[]): Promise<UndoPlan | null> => {
    const currentHashes = await currentHashesOf(records);
    return buildUndoPlan({ txId, records, currentHashes, readObjectBytes });
  };

  const unavailable = (path: ObjectPath, reason: Extract<SyncV2UndoDiff, { available: false }>['reason']): SyncV2UndoDiff => ({
    path,
    available: false,
    reason,
  });

  const decodeText = (bytes: Uint8Array): string | null => {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return null;
    }
  };
  const looksBinaryBytes = (bytes: Uint8Array): boolean => bytes.subarray(0, 8192).includes(0);

  return {
    async plan(txId) {
      const records = await readChangeRecords(txId);
      const currentHashes = await currentHashesOf(records);
      return buildUndoPlan({ txId, records, currentHashes, readObjectBytes });
    },

    async detail(txId) {
      const records = await loadRecords(txId);
      if (records === null) return null;
      const plan = await loadPlan(txId, records);
      if (plan === null) return null;
      const summary = summarizeUndoRecords(records);
      const decisions = new Map<ObjectPath, SyncV2UndoDecision>();
      for (const item of plan.restores) decisions.set(item.path, { kind: 'restore' });
      for (const item of plan.deletions) decisions.set(item.path, { kind: 'delete' });
      for (const item of plan.skipped) decisions.set(item.path, { kind: 'skip', reason: item.reason });
      const entries = summary.paths.map((fact) => ({
        path: fact.path,
        source: fact.source,
        action: undoActionOf(fact),
        beforeHash: fact.beforeHash,
        afterHash: fact.afterHash,
        undo: decisions.get(fact.path) ?? { kind: 'skip' as const, reason: 'conflict' as const },
      }));
      return { txId, at: summary.at, sectionId: summary.sectionId, objectCount: entries.length, entries } satisfies SyncV2UndoDetail;
    },

    async diff(txId, path) {
      const records = await loadRecords(txId);
      if (records === null) return null;
      const summary = summarizeUndoRecords(records);
      const fact = summary.paths.find((entry) => entry.path === path);
      if (fact === undefined) return null;
      if (fact.conflicted || (fact.beforeHash === null && fact.afterHash === null)) {
        return unavailable(path, 'unreadable');
      }
      const beforePresent = fact.beforeHash !== null;
      const afterPresent = fact.afterHash !== null;
      let beforeBytes: Uint8Array | null = null;
      let afterBytes: Uint8Array | null = null;
      if (beforePresent) {
        beforeBytes = await readObjectBytes(path, fact.beforeHash as ContentHash);
        if (beforeBytes === null) return unavailable(path, 'missing-before');
      }
      if (afterPresent) {
        afterBytes = await readObjectBytes(path, fact.afterHash as ContentHash);
        if (afterBytes === null) return unavailable(path, 'missing-after');
      }
      if ((beforeBytes !== null && looksBinaryBytes(beforeBytes)) || (afterBytes !== null && looksBinaryBytes(afterBytes))) {
        return unavailable(path, 'binary');
      }
      const maxBytes = 256 * 1024;
      if ((beforeBytes !== null && beforeBytes.byteLength > maxBytes) || (afterBytes !== null && afterBytes.byteLength > maxBytes)) {
        return unavailable(path, 'too-large');
      }
      let beforeText = '';
      let afterText = '';
      if (beforeBytes !== null) {
        const decoded = decodeText(beforeBytes);
        if (decoded === null) return unavailable(path, 'unreadable');
        beforeText = decoded;
      }
      if (afterBytes !== null) {
        const decoded = decodeText(afterBytes);
        if (decoded === null) return unavailable(path, 'unreadable');
        afterText = decoded;
      }
      const result = diffLines(beforeText, afterText, { context: 3, maxLines: 4000, maxD: 800 });
      const maxLines = 400;
      const lines: SyncV2UndoDiffLine[] = [];
      let truncated = false;
      outer: for (const hunk of result.hunks) {
        lines.push({
          kind: 'hunk',
          text: `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`,
        });
        for (const line of hunk.lines) {
          if (lines.length >= maxLines) {
            truncated = true;
            break outer;
          }
          lines.push({ kind: line.kind, text: redact(line.text) });
        }
      }
      return {
        path,
        available: true,
        before: beforePresent ? 'present' : 'absent',
        after: afterPresent ? 'present' : 'absent',
        lines,
        truncated,
      } satisfies SyncV2UndoDiff;
    },
  };
}
