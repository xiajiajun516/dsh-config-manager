/**
 * ADV-1（issue #155 的崩溃窗口）：apply **之前**先把「本轮要写的分区」落盘，再动第一个字节。
 *
 * 缺陷形态（对抗实测 `.tmp/adv1/b6b7-probe.mjs`）：`applyMergePlan` / `applyItems` 都是先
 * `executeImportPlan(...)`、再 `recordUnlandedAfterApply(...)` —— 中间是整个 apply 执行期
 * （大分区 / 慢磁盘可到分钟级）。窗口内被 kill / 断电 ⇒ 盘上 `unlandedSections` 为空、半落地
 * 无任何痕迹 ⇒ 下一轮 push 把半成品当成本机正常改动上行并推进基线（远端被压小、来回横跳）。
 *
 * 三道纪律（顺序本身就是判据）：
 *  1. **先记后写**：`markApplyingSections` 在 `executeImportPlan` 之前落盘（`applyingSections`），
 *     写第一个字节时标记已在盘上 ⇒ 崩溃窗口从「整个 apply 期」压到「标记写盘之前」；
 *  2. **记完再摘**：`settleLandedSections` 先 `recordUnlandedAfterApply`（按未生效项收窄），
 *     **之后**才摘标记 —— 先摘再记账就重新打开「写完但没记账」的窗口（plugins 的 npm 安装
 *     就在这段里，别把它当成瞬间完成的几行代码）；
 *  3. **残留只收敛一次**：`convergeApplyingResidue` 是**唯一**实现，push / previewPush / pull /
 *     merge / applyMergePlan 全部调它（引擎侧只剩 `convergeResidue` 一行转调，别在第二个入口再写一份）。
 *     它先比基线：本机已与基线一致 ⇒ 残留**已真正落地**，直接丢弃（A-2）；证明不了才转未落地。
 *
 * 失败侧一律 fail-closed：回滚**未证明完整**（`rollbackFull:false`）时**不摘标记**，让它当残留收敛；
 * 抛错路径同理（标记留着 = 下一轮扣下这些分区，宁可多扣也不把「不知道写没写完」的状态推上去）。
 *
 * 为什么单独成模块：`sync-engine.ts` 顶在体量棘轮上限（`tests/file-size-ratchet.test.ts`），
 * 这些判定与 IO 形状无关、能被单测直接钉住（分层理由与 `unlanded.ts` / `pending-merge.ts` 相同，
 * 见 `docs/known-issues/tech-debt.md` #26）。
 */
import { registerMessageCatalog } from '../core/engine-locale.ts';
import { isSectionId } from '../schema/section-registry.ts';
import { hashSection } from './sync-state.ts';
import { updateSyncStateKeys } from './state-writes.ts';
import { landedAfterUnlanded, recordUnlandedAfterApply } from './unlanded.ts';
import type { SyncState } from './sync-state.ts';
import type { SnapshotFs } from './fs.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { ImportIneffectiveItem } from '../core/types.ts';
import type { SectionData, SectionId } from '../schema/types.ts';

/** 只碰状态文件的依赖（标记的写 / 摘 / 收敛）。 */
export interface StateStoreDeps {
  stateDir: string
  fsx: SnapshotFs
  msg: MsgFunc
}

/**
 * 重新导出「应用到本机之后的分区现状」的回调（引擎侧实现：adapter.export + 脱敏）。
 * 返回 null = 有分区导出失败 ⇒ 无法证明「基线 == 本机现状」。
 */
export type ExportAppliedSections = (ids: readonly SectionId[]) => Promise<Record<string, SectionData> | null>

/** 残留收敛的结论：`recovered` 空 = 没有崩溃残留（不影响任何判定）。 */
export interface ApplyingConvergence {
  /** 收敛掉的残留 = `dropped + unlanded`（排序后） */
  recovered: SectionId[]
  /** 本机已与基线一致 ⇒ **已真正落地**，直接丢弃（A-2：这类残留不该再扣着分区） */
  dropped: SectionId[]
  /** 无法证明已落地 ⇒ 并入 `unlandedSections`（fail-closed） */
  unlanded: SectionId[]
  /** 给用户看的告警行（只有真收敛了才有；调用方必须塞进报告） */
  warning?: string
  /** A-5：状态写盘失败 ⇒ 判定只在内存生效、盘面未收敛（调用方仍必须给出结构化返回） */
  writeFailed?: boolean
  /** 收敛后（dryRun 下 = 「将会是」）的状态；读不到状态时 undefined */
  state?: SyncState
  /**
   * ADV2-B-1：`load()` 读不到状态（sync-state.json 损坏/截断/schema 不认识）⇒ 判定权交给调用方：
   * pull / merge / previewMerge 必须据此给出**结构化**返回（`state-read-failed`），
   * 既不许在这里抛裸异常，也不许把「没读过」当成「确知为空」继续走远端调用。
   */
  stateReadFailed?: boolean
}

/** 残留收敛的可选开关。 */
export interface ConvergeOptions {
  /** 只判定、不写盘（preview / merge 这类零写入入口）；返回的 `state` 是内存里的收敛形态 */
  dryRun?: boolean
  /** 重新导出本机分区现状（判定「已真正落地」用）；缺省 ⇒ 证明不了 ⇒ 一律按未落地 */
  exportApplied?: ExportAppliedSections
}

/**
 * 只认**真实分区 id**：`applyItems` 的 `appliedIds` 里混着插件项的展示串 `'plugin'`（不是 SectionId），
 * 写进状态只会在用户文案里冒出一个匹配不到任何适配器的名字。与 `unlanded.ts` 同一条纪律。
 */
function normalizeApplying(ids: readonly SectionId[]): SectionId[] {
  const out = new Set<string>();
  for (const id of ids) if (isSectionId(id)) out.add(id);
  return [...out].sort() as SectionId[];
}

/**
 * apply **之前**落盘「本轮要写的分区」。并集语义：上轮崩溃留下的标记绝不被本轮覆盖掉
 * （覆盖 = 顺手抹掉残余证据，正是本票要堵的那个洞）。它由本轮结算或 `convergeApplyingResidue` 收尾。
 *
 * 返回**本轮新增**的那部分（= 写盘前不存在的 id）：失败回滚时只许摘掉这些，
 * 上一轮的残留必须留着继续 fail-closed（见 `clearApplyingSections` 的 `only` 参数）。
 *
 * 写盘失败**必须抛**（调用方据此不开始写配置）：标记没落盘就动配置 = 窗口还在。
 */
export async function markApplyingSections(deps: StateStoreDeps, sections: readonly SectionId[]): Promise<SectionId[]> {
  const add = normalizeApplying(sections);
  if (add.length === 0) return [];
  let added: SectionId[] = [];
  // 定向更新：重读盘面后只改 `applyingSections`，别的写者刚落盘的键原样带走（A-3）
  await updateSyncStateKeys(deps, (latest) => {
    const prev = latest.applyingSections ?? [];
    const prevSet = new Set<string>(prev);
    added = add.filter((id) => !prevSet.has(id));
    if (added.length === 0) return { applyingSections: prev.length === 0 ? undefined : prev };
    return { applyingSections: [...new Set<string>([...prev, ...added])].sort() as SectionId[] };
  });
  return added;
}

/**
 * 摘掉标记：**只减**，减哪些由调用方点名。
 *
 * - 成功路径传 `applied`（这轮真的写完并记完账 ⇒ 连上一轮的残留一起解除）；
 * - 失败但**回滚已被证明完整**时只传 `markApplyingSections` 返回的「本轮新增」——
 *   上一轮残留不是这轮回滚能证明的东西，留着继续 fail-closed；
 * - 回滚没被证明完整 ⇒ 一个都不摘（标记留着，下次读状态入口收敛成未落地）。
 *
 * 清理失败不抛：清不掉的后果是「保守侧」（下次读状态入口把它收敛成 unlanded），
 * 绝不让一次清理把已经成功的应用结果打成异常。
 */
export async function clearApplyingSections(deps: StateStoreDeps, only: readonly SectionId[]): Promise<void> {
  try {
    await updateSyncStateKeys(deps, (latest) => {
      const prev = latest.applyingSections ?? [];
      const drop = new Set<string>(only);
      const next = prev.filter((id) => !drop.has(id));
      return { applyingSections: next.length === 0 ? undefined : next };
    });
  } catch {
    // 见函数注释：留在盘上会由 `convergeApplyingResidue` 收敛，不改变本轮结论
  }
}

/**
 * issue #178：本轮之后的「连续未落地轮数」。
 *
 * 判据（与 `nextUnlandedSections` 同一条时间轴，不另造口径）：
 *  - 本轮结算后**仍在**未落地集合里 ⇒ 轮数 +1（它这一轮又没落地）；
 *  - 不在集合里 ⇒ **删键**（干净落地 / 不再跟踪），绝不写 0 —— `{"plugins": 0}` 与「从未记过」
 *    在判定层是两种结论，盘上只留「有轮数」一种形状；
 *  - 集合为空 ⇒ 整表 `undefined`（`sync-state.ts` 的 `withoutEmptyLists` 因此不写这个键）。
 *
 * 为什么「本轮没碰过的分区」也要 +1：`nextUnlandedSections` 会保留它们（没碰过就证不了完整），
 * 而基线同样没为它们推进 —— 「连续未落地轮数」数的正是「基线停了几轮」，不是「失败了几次」。
 *
 * 纯函数：不读盘、不写盘，直接吃 `SyncState` 里的两件事实。
 */
export function nextUnlandedRounds(
  prev: Partial<Record<SectionId, number>> | undefined,
  unlanded: readonly SectionId[],
): Partial<Record<SectionId, number>> | undefined {
  const ids = [...new Set<string>(unlanded)].sort() as SectionId[];
  if (ids.length === 0) return undefined;
  const out: Record<string, number> = {};
  for (const id of ids) out[id] = (prev?.[id] ?? 0) + 1;
  return out;
}

/**
 * 把轮数落盘（issue #178）。写盘走 `updateSyncStateKeys`：进程内串行链 + 写前重读 + 只覆盖
 * `unlandedRounds` 这一个键，绝不整份 save（那会抹掉并发写者的 `pendingMerge` / `sections`）。
 *
 * 失败一律吞掉：轮数只是**提示的证据**，写不进去等于面板说「说不准」（`undefined`），
 * 既不改变本轮落地结论，也不许把已经成功的 apply 变成失败。
 */
async function advanceUnlandedRounds(deps: StateStoreDeps): Promise<void> {
  try {
    await updateSyncStateKeys(deps, (latest) => ({
      unlandedRounds: nextUnlandedRounds(latest.unlandedRounds, latest.unlandedSections ?? []),
    }));
  } catch {
    // 见函数注释：证据缺失 ≠ 落地失败
  }
}

/**
 * 成功路径的「落地记账」：先记未落地（按未生效项收窄），**再**摘 applying 标记，最后导出本机现状。
 *
 * 返回 null = 重新导出失败 ⇒ 调用方**不推进基线**（远端指针保持原值，下一轮重新合并收敛）。
 */
export async function settleLandedSections(
  deps: StateStoreDeps,
  applied: readonly SectionId[],
  ineffective: readonly ImportIneffectiveItem[] | undefined,
  exportApplied: ExportAppliedSections,
): Promise<Record<string, SectionData> | null> {
  const unlanded = await recordUnlandedAfterApply(
    { stateDir: deps.stateDir, fsx: deps.fsx, msg: deps.msg },
    { applied, ineffective },
  );
  // issue #178：清单落定后再数轮数（`unlandedSections` 是唯一事实源，轮数只跟着它走）
  await advanceUnlandedRounds(deps);
  await clearApplyingSections(deps, applied);
  return await exportApplied(landedAfterUnlanded(applied, unlanded));
}

/**
 * 逐个残留分区判「是否已经真正落地」：基线条目存在、且与本机现值同 hash ⇒ 已落地。
 *
 * 导出失败 / 缺基线条目一律按**未落地**（fail-closed）：证明不了就继续扣着，绝不猜。
 * 只有残留非空时调用方才需要导出（`convergeApplyingResidue` 在空集上直接短路，不付导出成本）。
 */
async function classifyResidue(
  residue: readonly SectionId[],
  state: SyncState,
  exportApplied: ExportAppliedSections | undefined,
): Promise<{ dropped: SectionId[]; unlanded: SectionId[] }> {
  let exported: Record<string, SectionData> | null = null;
  if (exportApplied !== undefined) {
    try {
      exported = await exportApplied(residue);
    } catch {
      exported = null; // 导出失败 = 无法证明「基线 == 本机现状」
    }
  }
  const dropped: SectionId[] = [];
  const unlanded: SectionId[] = [];
  for (const sid of residue) {
    const baseline = state.sections[sid]?.hash;
    const local = exported?.[sid];
    if (baseline !== undefined && local !== undefined && hashSection(local) === baseline) dropped.push(sid);
    else unlanded.push(sid);
  }
  return { dropped, unlanded };
}

/** 把「已落地丢弃」与「转未落地」分开讲清楚；写盘失败再补一句（A-5 的可见面）。 */
function convergenceWarning(
  deps: StateStoreDeps,
  dropped: readonly SectionId[],
  unlanded: readonly SectionId[],
  writeFailed: boolean,
): string | undefined {
  const parts: string[] = [];
  if (unlanded.length > 0) parts.push(deps.msg('sync.applyingRecovered', { sections: unlanded.join(', ') }));
  if (dropped.length > 0) parts.push(deps.msg('sync.applyingRecoveredLanded', { sections: dropped.join(', ') }));
  if (writeFailed) parts.push(deps.msg('sync.stateWriteFailed'));
  return parts.length === 0 ? undefined : parts.join(' · ');
}

/**
 * 崩溃残留收敛（**唯一**入口，五个读状态入口共用）：
 *  - 残留分区本机已与基线一致 ⇒ **已真正落地**，直接丢弃（A-2：否则「重新合并到干净落地后自动解除」
 *    永远不可达 —— 没人再写 `unlandedSections`，已落地的分区被永久扣死）；
 *  - 证明不了 ⇒ 并进 `unlandedSections` 并清空标记（fail-closed），下一轮推送必然扣下它们。
 *
 * 写盘走 `updateSyncStateKeys`：**写前重读**、只覆盖自己那两个键（A-3，别抹掉并发写者的
 * `pendingMerge` / `sections`），并在进程内串行链上执行。
 *
 * `dryRun` 只判定不写盘（A-4：preview 与 merge 是零写入入口）；返回值里的 `state` 仍是
 * 「收敛后会是什么样」，好让预览与真实推送同口径。
 *
 * 读不到状态（文件损坏 / 截断）⇒ 返回空并 **`stateReadFailed:true`**：错误由调用方按
 * **结构化结果**处理（`push-skip.ts` 的 `state-read-failed` 一族），这里绝不抢先抛一个裸异常
 * 把判定权拿走，也绝不让调用方把「没读过」误当成「确知为空」。
 * 写盘失败（A-5）⇒ 判定留在内存、`writeFailed:true` + 告警，**绝不裸抛**（EPERM 不得打断 push/preview）。
 */
export async function convergeApplyingResidue(
  deps: StateStoreDeps,
  load: () => Promise<SyncState>,
  opts: ConvergeOptions = {},
): Promise<ApplyingConvergence> {
  let state: SyncState;
  try {
    state = await load();
  } catch {
    return { recovered: [], dropped: [], unlanded: [], stateReadFailed: true };
  }
  const residue = state.applyingSections ?? [];
  if (residue.length === 0) return { recovered: [], dropped: [], unlanded: [], state };

  /** 在给定状态上算出「收敛后」的形态（不写盘、不改入参）。 */
  const settle = async (base: SyncState, ids: readonly SectionId[]): Promise<{
    cls: { dropped: SectionId[]; unlanded: SectionId[] };
    next: SyncState;
  }> => {
    const cls = await classifyResidue(ids, base, opts.exportApplied);
    const unlanded = [...new Set<string>([...(base.unlandedSections ?? []), ...cls.unlanded])].sort() as SectionId[];
    const next: SyncState = { ...base, unlandedSections: unlanded };
    // issue #178：崩溃残留转未落地也是一轮「没落地」，轮数跟着同一次结算前进（干净落地的那批
    // 不在 unlanded 里，自然被删键）。dryRun 下只改内存形态，口径与真实落盘一致。
    const rounds = nextUnlandedRounds(base.unlandedRounds, unlanded);
    if (rounds !== undefined) next.unlandedRounds = rounds;
    else delete next.unlandedRounds;
    delete next.applyingSections;
    return { cls, next };
  };

  if (opts.dryRun === true) {
    const { cls, next } = await settle(state, residue);
    return { recovered: residue, ...cls, state: next, warning: convergenceWarning(deps, cls.dropped, cls.unlanded, false) };
  }

  let recovered: SectionId[] = residue;
  let cls: { dropped: SectionId[]; unlanded: SectionId[] } = { dropped: [], unlanded: [] };
  let written: SyncState;
  try {
    written = await updateSyncStateKeys(deps, async (latest) => {
      recovered = latest.applyingSections ?? [];
      const settled = await settle(latest, recovered);
      cls = settled.cls;
      return { applyingSections: undefined, unlandedSections: settled.next.unlandedSections, unlandedRounds: settled.next.unlandedRounds };
    });
  } catch {
    const settled = await settle(state, recovered);
    return {
      recovered, ...settled.cls, state: settled.next, writeFailed: true,
      warning: convergenceWarning(deps, settled.cls.dropped, settled.cls.unlanded, true),
    };
  }
  return { recovered, ...cls, state: written, warning: convergenceWarning(deps, cls.dropped, cls.unlanded, false) };
}

const zh = {
  // ADV-1：崩溃残留被收敛时必须让用户看见 —— 否则「本机为什么推不上去」无从解释
  'sync.applyingRecovered': '上次同步应用中途中断：{sections} 已被标记为「未落地」（本机状态可能不完整，其上行已扣下；重新合并至干净落地后自动解除）',
  // A-2：残留经比对确认已落地 —— 同一句成因前缀，结论相反（解除而不是扣下）
  'sync.applyingRecoveredLanded': '上次同步应用中途中断：{sections} 与基线逐字节一致（已真正落地），残留标记已解除，其上行不再扣下',
  // A-5：写盘失败必须可见，但不得把 push/preview 变成裸异常
  'sync.stateWriteFailed': '同步状态写入失败：本轮崩溃残留判定只在内存生效，盘面尚未收敛（下次读状态入口会再收敛一次）',
};

const en: Record<keyof typeof zh, string> = {
  'sync.applyingRecovered': 'The previous sync apply was interrupted: {sections} were marked as not fully landed (local state may be incomplete, so they are held from upload; it clears once they land cleanly again)',
  'sync.applyingRecoveredLanded': 'The previous sync apply was interrupted: {sections} match the baseline byte for byte (they did land), so the residue is cleared instead of held from upload',
  'sync.stateWriteFailed': 'Writing the sync state failed: this round\'s residue verdict only lives in memory and the state file is still unconverged (the next state read converges it again)',
};

registerMessageCatalog({ id: 'sync-apply-accounting', zh, en });
