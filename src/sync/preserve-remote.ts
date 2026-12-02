/**
 * ADV-15 / ADV-16 收口（计划 2026-11-28-sync-attachments §11）：**沿用远端副本** 的唯一实现点。
 *
 * 问题形态：`push` 的快照只装本轮导出成功的分区。某个分区这轮**读不出/导不出**（EACCES、磁盘满、
 * 体积闸门）或**被扣下**（未裁决冲突 / 未落地 / 显式 skip）时，上传一份不含它的快照等于把远端
 * 那份备份删掉。既有两道守卫（`sync.pushSkipUnlandedDropped` / `sync.pushExportFailedDropped`）
 * 对此一律整轮拒绝 —— 安全，但用户只要有一处读权限坏掉，自动同步就永久卡死。
 *
 * 本模块给出第三条路：**该分区本轮不在载荷里、而远端最新快照带着它的明文副本 ⇒ 把远端那份原样
 * 填进本轮快照**。于是「上传不会抹掉远端那一份」这件事仍然成立，但不必整轮拒绝。
 *
 * 纪律（缺一条就会退化成数据损坏，改动前请先读 `docs/evidence/sync-channel.md`）：
 *  - **沿用 ≠ 合并**：只把副本塞进要上传的快照，`state.sections[sid].hash` 一个字节都不动
 *    （基线不推进 ⇒ 下一轮 `hasLocalChanges` 仍为真 ⇒ 修好权限后照样真推）。
 *    `pushedSections`（本轮真推口径）也不含它 —— 它没有从本机推出去任何东西。
 *  - **能沿用才不拒**：远端最新快照是密文（`manifest.encrypted` / 密文载荷）或清单里没有该分区 ⇒
 *    沿用不了 ⇒ 调用方必须**保持既有整轮拒绝**（文案带两条出路）。`sessions` 见下。
 *  - **只沿用「本来会被上传抹掉」的那两类**（`heldUnlanded` = 未落地/正在应用，`failed` = 导不出）：
 *    它们缺席本轮快照是**事故**，补上远端副本正是本模块的目的。点名扣下（`skipSections`）与待裁决
 *    冲突（`pendingMerge.sections`）缺席是**有意的**，塞回远端副本会违反「未裁决分区绝不上行」
 *    （判据：`sync-engine.test.ts` 的 `#146 磁盘上仍待裁决的分区也一并扣下` 直接断言快照里不得出现
 *    该分区）⇒ 它们不进候选，只在窄化报数里当「有意不含」。
 *  - **`sessions` 永不沿用**：会话簿记把 `sessionUnits` 写成「本机实际读出的单元集」
 *    （`sync-engine.ts` 的 `computeSessionBookkeeping` → `planSessionBookkeeping`），
 *    `nextSessionTombstones(previousUnits, localUnits)` 随后按「上次推过、本机这次没有」判本机删除。
 *    一旦把**对端**的 sessions 副本当成本轮推送载荷记进台账，下一轮就会把对端独有单元判成本机删除
 *    ⇒ 墓碑上行 ⇒ 别的设备删掉那些对话。宁可让它继续走硬拒绝（修权限即可），也不碰这条台账。
 *  - **零额外网络成本**：只有真的有待填分区才下载，且至多 1 次；上一轮 merge 刚拿到的同一份远端
 *    快照（`cached.id === latestMeta.id`）直接复用，不重复下载。
 *  - **绝不覆盖本机产物**：填充只写快照里还没有的键（本机这轮导出的分区永远优先）。
 */
import type { MsgFunc } from '../core/messages.ts';
import type { SectionData, SectionId } from '../schema/types.ts';
import { exportFailedDroppedByUpload, unlandedDroppedByUpload } from './push-skip.ts';
import { hashSection } from './sync-state.ts';
import { isEncryptedSections } from './transport.ts';
import type { SyncSnapshot, SyncSnapshotMeta } from './transport.ts';

/** 报告字段（定义只有这一份，引擎的两个返回类型 `extends` 它们）。 */
export interface PreservedRemoteSectionsField {
  /**
   * 本轮快照里**沿用远端副本**的分区：它们不在 `sections`（= 本轮真推）里，基线也没动。
   * 读者要按「远端那份被保住了，但本机这轮没推它」理解 —— 不是失败，也不是已同步。
   */
  preservedRemoteSections?: SectionId[];
}

export interface DroppedRemoteSectionsField {
  /**
   * 本轮快照**主动丢掉**的远端分区（远端最新快照有、本轮载荷没有、也不是被扣下/导不出造成的）：
   * 唯一成因是 `opts.sections` 显式收窄。旧快照仍在远端历史里，但「最新」这一份不再包含它们。
   */
  droppedRemoteSections?: SectionId[];
}

export interface PreservedFlagField {
  /** 该行不是本轮推上去的：快照里放的是远端最新快照的原样副本（`count`/`sizeBytes` 如实为 0） */
  preserved?: boolean;
}

/**
 * 恒不参与沿用的分区（理由见文件头「sessions 永不沿用」）。
 *
 * 用集合而不是逐处 `!== 'sessions'`：这条排除是**安全不变量**，不该散落在判据里被顺手改掉。
 */
const PRESERVE_EXCLUDED: ReadonlySet<SectionId> = new Set<SectionId>(['sessions']);

/** 远端最新快照里清单可见的分区（密文快照恒空：密文载荷不参与明文 hash 比较）。 */
export function remoteSectionIds(meta: SyncSnapshotMeta | undefined): SectionId[] {
  if (meta === undefined) return [];
  return Object.keys(meta.sections) as SectionId[];
}

/**
 * 该分区能否从远端最新快照取到**明文副本**（只读判定：不下载、不猜）。
 *
 * 判据只有 `meta.sections` 的键：它由 `computeSnapshotMeta` 在**明文**载荷上算出，
 * 密文快照恒为空对象 ⇒ 「清单看得见」与「取得到明文」是同一件事。
 * 刻意不看 `manifest.sectionIds`：加密快照的 manifest 仍写着分区清单（推送侧写入），
 * 拿它当判据会认为「远端有明文副本」，然后下载到密文 —— 那正是 ADV-12 的第二条回归用例。
 */
export function preservableFromRemote(sid: SectionId, meta: SyncSnapshotMeta | undefined): boolean {
  if (meta === undefined) return false;
  if (PRESERVE_EXCLUDED.has(sid)) return false;
  if (meta.manifest.encrypted === true) return false;
  return meta.sections[sid] !== undefined;
}

/**
 * 远端**清单写着**该分区、却取不到它的明文 hash：`manifest.sectionIds` 看得见（推送侧对密文快照也写），
 * `meta.sections` 里没有 ⇒ 要么远端是加密的，要么清单被抹掉了。
 *
 * 「看不见」绝不等于「没有」：这种分区被上传抹掉的风险与「远端有明文副本」完全一样，只是补不回来 ——
 * 回退到整轮拒绝 + 两条出路，别让一份少了它的快照悄悄落进远端历史。
 */
export function remoteCarriesButUnreadable(sid: SectionId, meta: SyncSnapshotMeta | undefined): boolean {
  if (meta === undefined) return false;
  return meta.manifest.sectionIds.includes(sid) && meta.sections[sid] === undefined;
}

/**
 * 窄化丢弃报数：远端最新快照有、本轮载荷没有、且不是 `blocked`（被扣下 / 导不出）造成的分区。
 *
 * 只在 `narrowed`（调用方显式给了 `opts.sections`）时才有意义 —— 没窄化时载荷本来就是「全量 −
 * 扣下」，任何缺口都是扣下造成的，报出来只会是噪音。
 */
export function droppedRemoteSections(input: {
  remote: readonly SectionId[];
  /** 本轮快照最终的分区键（已含沿用的那些） */
  payload: ReadonlySet<SectionId>;
  /** 沿用的分区（预览侧还没填进载荷，故与 `payload` 分开传） */
  preserved: readonly SectionId[];
  /** 被扣下 / 导不出的候选分区（它们不是「被窄化丢掉」） */
  blocked: ReadonlySet<SectionId>;
  narrowed: boolean;
}): SectionId[] {
  if (!input.narrowed) return [];
  const kept = new Set<SectionId>(input.preserved);
  return input.remote.filter(
    (sid) => !input.payload.has(sid) && !kept.has(sid) && !input.blocked.has(sid),
  );
}

/**
 * 把远端快照里的原样 `SectionData` 填进本轮快照分区表（返回新对象，绝不改入参）。
 *
 * 三条硬约束：已有键一律不覆盖（本机产物优先）；远端缺这一块 ⇒ 记进 `missing` 由调用方决定是否
 * fail-closed；只写 `sections`，不碰基线。
 */
export function fillPreservedSections(input: {
  snapshotSections: Readonly<Partial<Record<SectionId, SectionData>>>;
  preserved: readonly SectionId[];
  remoteSections: Readonly<Partial<Record<SectionId, SectionData>>>;
}): {
  sections: Partial<Record<SectionId, SectionData>>;
  filled: SectionId[];
  missing: SectionId[];
} {
  const sections: Partial<Record<SectionId, SectionData>> = { ...input.snapshotSections };
  const filled: SectionId[] = [];
  const missing: SectionId[] = [];
  for (const sid of input.preserved) {
    const data = input.remoteSections[sid];
    if (data === undefined) {
      missing.push(sid);
      continue;
    }
    if (sections[sid] !== undefined) continue;
    sections[sid] = data;
    filled.push(sid);
  }
  return { sections, filled, missing };
}

export interface RemoteDropGuardInput {
  /** `unlanded`：未落地分区被上传抹掉；`export-failed`：导不出的分区被上传抹掉 */
  reason: 'unlanded' | 'export-failed';
  /** 被扣下 / 导不出的分区（各自守卫的输入集） */
  blocked: readonly SectionId[];
  remoteHashes: Readonly<Partial<Record<SectionId, string>>>;
  baseline: Readonly<Partial<Record<SectionId, { hash: string }>>>;
  latestMeta?: SyncSnapshotMeta;
  msg: MsgFunc;
}

export interface RemoteDropGuardResult {
  /** 仍要整轮拒绝的分区（远端补不上：密文快照 / 远端没有 / 只在基线里） */
  hard: SectionId[];
  /** 远端有明文副本、可以沿用 ⇒ 不再进硬拒绝 */
  soft: SectionId[];
  /**
   * `hard` 里「远端清单写着有、却取不到明文」的那些（`remoteCarriesButUnreadable`）。
   *
   * 它们不能按「同类 all-unlanded」放行（ok:true + skipped）：那份副本明明存在、只是这条路读不出，
   * 上传一份不含它的快照就是把远端那份抹掉，且事后无法用「本机还有」自证（别处也没有）。
   * 调用方据此把这一档保持为整轮拒绝（ADV-15/ADV-16 文件头第 ② 条）。
   */
  unreadable: SectionId[];
  /** 非空 = 保持既有整轮拒绝；文案已在既有键后追加「两条出路」 */
  message?: string;
}

/**
 * 两道「上传会不会抹掉远端那份」守卫的**唯一判定点**（软/硬集与文案都从这里出）。
 *
 * 软化只做一件事：把「远端有明文副本可沿用」的分区从硬集里拿出来。沿用的实际填充在其后的
 * `preserveRemoteSections` 里做；填充失败会在那里 fail-closed 整轮拒绝（绝不放行一份少了它的快照）。
 */
export function remoteDropGuard(input: RemoteDropGuardInput): RemoteDropGuardResult {
  const droppedByUpload = input.reason === 'unlanded'
    ? unlandedDroppedByUpload(input.blocked, input.remoteHashes, input.baseline)
    : exportFailedDroppedByUpload(input.blocked, input.remoteHashes, input.baseline);
  // 远端写着「有」但读不出明文的分区：既有判据都看不见它们（hash 不可见）。只在**本机基线也带着它**时
  // 才算进来 —— 基线是这台机器「曾经推过 / 拉过它」的证据；没有基线就不猜（全新机器的首次同步不该被拦）。
  const unreadable = input.blocked.filter(
    (sid) => input.baseline[sid] !== undefined && remoteCarriesButUnreadable(sid, input.latestMeta),
  );
  const dropped = [...new Set<SectionId>([...droppedByUpload, ...unreadable])];
  const hard = dropped.filter((sid) => !preservableFromRemote(sid, input.latestMeta));
  const soft = dropped.filter((sid) => preservableFromRemote(sid, input.latestMeta));
  // `unreadable ⊆ hard`（能沿用的必然取得到明文），但仍按 hard 再交集一次：判据不靠这条隐含关系成立。
  const unreadableHard = hard.filter((sid) => unreadable.includes(sid));
  if (hard.length === 0) return { hard, soft, unreadable: unreadableHard };
  const key = input.reason === 'unlanded' ? 'sync.pushSkipUnlandedDropped' : 'sync.pushExportFailedDropped';
  return {
    hard,
    soft,
    unreadable: unreadableHard,
    message: `${input.msg(key, { sections: hard.join(', ') })} ${input.msg('sync.pushPreserveRemedy')}`,
  };
}

export interface PreserveRemoteRequest {
  /** 本轮快照的明文分区表（已含 isolated 沿用结果；本函数返回填好的新对象） */
  snapshotSections: Readonly<Partial<Record<SectionId, SectionData>>>;
  /** 沿用候选 = heldUnlanded ∪ failed（顺序即报告顺序，重复项自动去掉） */
  candidates: readonly SectionId[];
  /**
   * 「本轮**有意**不含」的全集（点名 / 待裁决 / 未落地 / 导不出），只用于窄化报数。
   * 缺省 = `candidates`：调用方若另有扣下分区（pendingMerge、显式 skip）必须传全，
   * 否则那些分区会被误报成「被 opts.sections 窄化丢掉」。
   */
  blocked?: readonly SectionId[];
  /** 已判「远端补不上就不许推」的软集：这些填不上必须 fail-closed */
  guarded: readonly SectionId[];
  latestMeta?: SyncSnapshotMeta;
  /** 上一轮 merge 留下的远端快照（同 id ⇒ 零下载） */
  cached?: SyncSnapshot | null;
  /** 调用方显式给了 `opts.sections`（只有它才会造成「主动丢掉远端分区」） */
  narrowed: boolean;
  msg: MsgFunc;
  download: (snapshotId: string) => Promise<SyncSnapshot>;
}

export interface PreserveRemoteResult {
  /** 可上传的明文分区表（原入参 ∪ 沿用的远端副本） */
  sections: Partial<Record<SectionId, SectionData>>;
  /** 真正填进去的分区（远端副本进了本轮快照） */
  preserved: SectionId[];
  /** 本轮主动丢掉的远端分区（窄化所致；见 `droppedRemoteSections`） */
  droppedRemote: SectionId[];
  warnings: string[];
  /** 非空 = 沿不了却必须沿用 ⇒ 调用方整轮拒绝（零远端写入、基线未变） */
  message?: string;
  /** 直接展开进 `SyncPushReport` 的两个可选字段（无内容就不出键） */
  report: PreservedRemoteSectionsField & DroppedRemoteSectionsField;
}

/**
 * 真推前的最后一步：为 held ∪ failed 里「远端带着」的分区沿用远端副本。
 *
 * 顺序不可换：必须在 `buildConflictIsolatedSnapshot` 之后（它已把整份远端快照的分区带进来，
 * 那时待填集合为空 ⇒ 这里零下载早退）、在加密与 `transport.upload` 之前。
 */
export async function preserveRemoteSections(req: PreserveRemoteRequest): Promise<PreserveRemoteResult> {
  const payloadKeys = new Set<SectionId>(Object.keys(req.snapshotSections) as SectionId[]);
  const blocked = new Set<SectionId>(req.blocked ?? req.candidates);
  const candidates = [...new Set<SectionId>(req.candidates)];
  const preservable = candidates.filter((sid) => preservableFromRemote(sid, req.latestMeta));
  const needed = preservable.filter((sid) => !payloadKeys.has(sid));
  const guarded = new Set<SectionId>(req.guarded);
  let sections: Partial<Record<SectionId, SectionData>> = { ...req.snapshotSections };
  let preserved: SectionId[] = [];
  const warnings: string[] = [];
  let message: string | undefined;

  if (needed.length > 0 && req.latestMeta !== undefined) {
    let snap: SyncSnapshot | undefined;
    try {
      snap = req.cached !== undefined && req.cached !== null && req.cached.id === req.latestMeta.id
        ? req.cached
        : await req.download(req.latestMeta.id);
    } catch {
      // 下载失败与「下到密文」等价：拿不到明文副本 ⇒ 下面按 stuck 判 fail-closed（绝不猜内容）
      snap = undefined;
    }
    // 密文载荷取不到明文分区（与 `preservableFromRemote` 同一口径；防御通道改写 meta 的情况）
    const plaintext = snap !== undefined && snap.manifest.encrypted !== true && !isEncryptedSections(snap.sections)
      ? (snap.sections as Partial<Record<SectionId, SectionData>>)
      : undefined;
    if (plaintext === undefined) {
      const stuck = needed.filter((sid) => guarded.has(sid));
      if (stuck.length > 0) message = req.msg('sync.pushPreserveFailed', { sections: stuck.join(', ') });
    } else {
      const filled = fillPreservedSections({ snapshotSections: sections, preserved: needed, remoteSections: plaintext });
      sections = filled.sections;
      preserved = filled.filled;
      const stuck = filled.missing.filter((sid) => guarded.has(sid));
      if (stuck.length > 0) message = req.msg('sync.pushPreserveFailed', { sections: stuck.join(', ') });
    }
  }

  if (preserved.length > 0) {
    warnings.push(req.msg('sync.pushPreservedRemoteSections', { sections: preserved.join(', ') }));
  }
  const finalKeys = new Set<SectionId>(Object.keys(sections) as SectionId[]);
  const droppedRemote = droppedRemoteSections({
    remote: remoteSectionIds(req.latestMeta),
    payload: finalKeys,
    preserved,
    blocked,
    narrowed: req.narrowed,
  });
  if (droppedRemote.length > 0) {
    warnings.push(req.msg('sync.pushDroppedRemoteSections', {
      sections: droppedRemote.join(', '),
      count: droppedRemote.length,
    }));
  }
  return {
    sections,
    preserved,
    droppedRemote,
    warnings,
    ...(message !== undefined ? { message } : {}),
    report: {
      ...(preserved.length > 0 ? { preservedRemoteSections: preserved } : {}),
      ...(droppedRemote.length > 0 ? { droppedRemoteSections: droppedRemote } : {}),
    },
  };
}

/**
 * ADV-18（复验纵深项）：`sessions` 不进沿用候选只挡住了**本模块**，而隔离路径
 * （`buildConflictIsolatedSnapshot`）仍会把远端 sessions 副本原样塞进载荷。当前之所以没造成数据损坏，
 * 完全靠 `computeSessionBookkeeping` 在「sessions ∉ targets」时 `tracked:false`（`sync-engine.ts`）——
 * 一次把判据改成「载荷里有 sessions 就记」的重构，就会把**对端**单元集写进 `state.sessionUnits`，
 * 下一轮 `nextSessionTombstones(previousUnits, localUnits)` 判成「本机删除」⇒ 墓碑上行 ⇒ 别的设备删对话。
 *
 * 这里给出**结构性**判据（与台账实现无关）：快照里的 sessions 必须逐字节等于本轮本机导出；
 * 本轮没导出 sessions（`localSections.sessions === undefined`）⇒ 快照里就不许出现 sessions。
 *
 * 命中时**不整轮拒绝**（隔离路径带远端新版 sessions 是正常流程：别的设备改了会话、本机推无关分区，
 * 拒绝会让自动同步在多设备下长期卡死），而是把台账整体扣下 —— 见 `sessionLedgerFacts`：
 * 台账只按本机口径推进，绝不把外来单元集写进 `state.sessionUnits`。
 */
export function carriesForeignSessions(
  snapshotSections: Readonly<Partial<Record<SectionId, SectionData>>>,
  localSections: Readonly<Partial<Record<SectionId, SectionData>>>,
): boolean {
  const carried = snapshotSections.sessions;
  if (carried === undefined) return false;
  const local = localSections.sessions;
  return local === undefined || hashSection(carried) !== hashSection(local);
}

/**
 * ADV-20（复验 info）：`force:true` 覆盖**清单不可见**的远端时，`droppedRemoteSections` 结构性报不出来
 * （加密快照的 `meta.sections` 恒空，远端有哪些分区根本看不见）⇒ 零提示就把对端分区从最新快照抹掉。
 * 这里只判「该不该出风险句」，不改变 force 语义（force 仍然覆盖）。
 */
export function forceOverInvisibleRemote(force: boolean, meta: SyncSnapshotMeta | undefined): boolean {
  if (!force || meta === undefined) return false;
  return meta.manifest.encrypted === true || (meta.manifest.sectionIds.length > 0 && remoteSectionIds(meta).length === 0);
}

export interface PushStructuralFacts {
  /** true = 快照里的 sessions 不是本机本轮导出（隔离路径带上了远端新版）⇒ 会话台账本轮整体扣下 */
  foreignSessions: boolean;
  warnings: string[];
}

/** ADV-18 + ADV-20 的唯一组装点：引擎只留一次调用（体量棘轮），判据与文案都在这边。 */
export function pushStructuralFacts(input: {
  snapshotSections: Readonly<Partial<Record<SectionId, SectionData>>>;
  localSections: Readonly<Partial<Record<SectionId, SectionData>>>;
  force: boolean;
  latestMeta?: SyncSnapshotMeta;
  msg: MsgFunc;
}): PushStructuralFacts {
  const foreignSessions = carriesForeignSessions(input.snapshotSections, input.localSections);
  const warnings: string[] = [];
  if (foreignSessions) warnings.push(input.msg('sync.pushForeignSessionsLedgerSkipped'));
  if (forceOverInvisibleRemote(input.force, input.latestMeta)) warnings.push(input.msg('sync.pushForceOverEncryptedRemote'));
  return { foreignSessions, warnings };
}

export interface SessionLedgerFacts {
  /** 直接展开进 `recordBaseline`：空对象 = 本轮不动台账 */
  sessionBookkeeping: { sessionUnits?: string[]; deletedSessions?: string[] };
  warnings: string[];
}

/**
 * ADV-18 的第二半：**台账只按本机口径推进**。
 *
 * `planSessionBookkeeping` 的 `sessionUnits` 取自「载荷里的 sessions」，而隔离路径可能把远端新版
 * 原样带进载荷 —— 那种单元集不是本机的。写进 `state.sessionUnits` 后，下一轮
 * `nextSessionTombstones(previousUnits, localUnits)` 会把对端独有单元判成「本机删除」，墓碑上行后
 * 别的设备会**真删**那些对话。因此 `foreignSessions` 时整轮不写台账（也不报删除/继承告警：
 * 那两条描述的是本次要写进去的墓碑，不写就不能报）。
 */
export function sessionLedgerFacts(input: {
  tracked: boolean;
  sessionUnits: readonly string[];
  tombstones: readonly string[];
  deletedNow: readonly string[];
  inherited: number;
  foreignSessions: boolean;
  msg: MsgFunc;
}): SessionLedgerFacts {
  if (input.foreignSessions) return { sessionBookkeeping: {}, warnings: [] };
  const warnings: string[] = [];
  if (input.deletedNow.length > 0) warnings.push(input.msg('sync.sessionDeletionsRecorded', { count: String(input.deletedNow.length) }));
  if (input.inherited > 0) warnings.push(input.msg('sync.sessionTombstonesInherited', { count: String(input.inherited) }));
  const sessionBookkeeping = input.tracked ? { sessionUnits: [...input.sessionUnits], deletedSessions: [...input.tombstones] } : {};
  return { sessionBookkeeping, warnings };
}
