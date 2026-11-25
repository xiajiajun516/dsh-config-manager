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
 *  3. **残留只收敛一次**：`convergeApplyingResidue` 在读状态入口（引擎的 `pushTargets` —— push 与
 *     previewPush 共用的唯一漏斗）把崩溃残留并进 `unlandedSections` 并清空标记，同一次给出可见告警。
 *     只此一处，别在第二个入口再写一份（两处各写必然分叉）。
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
import { loadSyncState, saveSyncState } from './sync-state.ts';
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
  recovered: SectionId[]
  /** 给用户看的告警行（只有真收敛了才有；调用方必须塞进报告） */
  warning?: string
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
  const state = await loadSyncState(deps.stateDir, deps.fsx, deps.msg);
  const prev = state.applyingSections ?? [];
  const prevSet = new Set<string>(prev);
  const added = add.filter((id) => !prevSet.has(id));
  if (added.length === 0) return [];
  state.applyingSections = [...new Set<string>([...prev, ...added])].sort() as SectionId[];
  await saveSyncState(deps.stateDir, state, deps.fsx);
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
    const state = await loadSyncState(deps.stateDir, deps.fsx, deps.msg);
    const prev = state.applyingSections ?? [];
    const drop = new Set<string>(only);
    const next = prev.filter((id) => !drop.has(id));
    if (next.length === prev.length) return;
    if (next.length === 0) delete state.applyingSections;
    else state.applyingSections = next;
    await saveSyncState(deps.stateDir, state, deps.fsx);
  } catch {
    // 见函数注释：留在盘上会由 `convergeApplyingResidue` 收敛，不改变本轮结论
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
  await clearApplyingSections(deps, applied);
  return await exportApplied(landedAfterUnlanded(applied, unlanded));
}

/**
 * 崩溃残留收敛（**唯一**入口）：`applyingSections` 非空 ⇒ 上次 apply 没走完 ——
 * 并进 `unlandedSections`、清空 `applyingSections`，于是下一轮推送必然扣下这些分区（fail-closed）。
 *
 * 读不到状态（文件损坏 / 截断）⇒ 什么都不做、返回空：错误由调用方按**结构化结果**处理
 * （`resolveHeldSections` 的 `stateReadFailed`），这里绝不抢先抛一个裸异常把判定权拿走。
 */
export async function convergeApplyingResidue(
  deps: StateStoreDeps,
  load: () => Promise<SyncState>,
): Promise<ApplyingConvergence> {
  let state: SyncState;
  try {
    state = await load();
  } catch {
    return { recovered: [] };
  }
  const residue = state.applyingSections ?? [];
  if (residue.length === 0) return { recovered: [] };
  const unlanded = [...new Set<string>([...(state.unlandedSections ?? []), ...residue])].sort() as SectionId[];
  const next: SyncState = { ...state, unlandedSections: unlanded };
  delete next.applyingSections;
  await saveSyncState(deps.stateDir, next, deps.fsx);
  return { recovered: residue, warning: deps.msg('sync.applyingRecovered', { sections: residue.join(', ') }) };
}

const zh = {
  // ADV-1：崩溃残留被收敛时必须让用户看见 —— 否则「本机为什么推不上去」无从解释
  'sync.applyingRecovered': '上次同步应用中途中断：{sections} 已被标记为「未落地」（本机状态可能不完整，其上行已扣下；重新合并至干净落地后自动解除）',
};

const en: Record<keyof typeof zh, string> = {
  'sync.applyingRecovered': 'The previous sync apply was interrupted: {sections} were marked as not fully landed (local state may be incomplete, so they are held from upload; it clears once they land cleanly again)',
};

registerMessageCatalog({ id: 'sync-apply-accounting', zh, en });
