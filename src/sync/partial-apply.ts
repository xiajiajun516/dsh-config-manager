/**
 * 分区级部分落地（`rollbackOnError: false`）：把「写了又失败」的项变成可判定的结论。
 *
 * 缺陷形态（本票需求 2）：用户关掉「失败回滚」后，`executeImportPlan` 走「单项失败继续」——
 * 失败项之前的其余分区照常写进本机，而 `ImportResult.ok` **仍是 true**：
 * analyzer 的出口是 `ok: !keptPartial`，硬失败只在 `if (opts.rollbackOnError && anyFailed)
 * return rollbackApplied(...)`（`src/core/analyzer.ts`）里才把结果改成 `ok:false`。
 * 于是引擎照旧 `settleLandedSections` + `recordBaseline`：**半成品被当成本机现状记进基线**，
 * 下一轮 push 把它推上去 —— 正是 issue #155 的伤，只是入口换成「用户主动关掉回滚」。
 * ⇒ partial 的判据**不能**只看 `ok`，只能落在 executed 的失败项上（本模块 `settleApplyOutcome`）。
 *
 * 三层分工（与 `unlanded.ts` / `apply-accounting.ts` 同一条纪律）：
 *  1. 判据：谁算「写了又失败」—— `failedAsIneffective` / `realFailures`；
 *  2. 结算：`settlePartialApply`（先记 unlanded → 再摘标记 → 最后只导出干净落地的分区）；
 *  3. 接线：`settleApplyOutcome`（引擎唯一调用点：判定 partial、选结算口径、给出报告字段）。
 *
 * 为什么单独成模块：`sync-engine.ts` 顶在体量棘轮上限（`tests/file-size-ratchet.test.ts`，
 * tech-debt #26 的先例），而这里的判定全是纯逻辑、能被单测直接钉住。本模块零 IO、零 node 依赖：
 * 状态写盘一律经 `apply-accounting.ts` / `unlanded.ts` 的既有入口（写盘口径不许有第二份）。
 */
import { clearApplyingSections, settleLandedSections } from './apply-accounting.ts';
import type { ExportAppliedSections, StateStoreDeps } from './apply-accounting.ts';
import { landedAfterUnlanded, recordUnlandedAfterApply } from './unlanded.ts';
import { registerMessageCatalog } from '../core/engine-locale.ts';
import type { ExecutedItem, ImportIneffectiveItem, ImportPlan, ImportResult, PlanItemKind } from '../core/types.ts';
import type { SectionData, SectionId } from '../schema/types.ts';

/**
 * `plan.items` 的 id → `adapter`（= 真分区 id）。
 *
 * 只认 `PlanItem.adapter`：**绝不**按 `itemId` 前缀反推分区（`plugins:install:xxx` 会误判，
 * R9）。plan 覆盖不到 `:finalize` / `:finalizeImport` 这类收尾项（它们不在 `plan.items` 里），
 * 那些项的分区只能来自 `ImportResult.executedSectionIds`（analyzer 已经算好的那份）。
 */
export function sectionOfPlanItem(plan: ImportPlan): ReadonlyMap<string, SectionId> {
  const map = new Map<string, SectionId>();
  for (const item of plan.items) map.set(item.id, item.adapter);
  return map;
}

/**
 * executed 里「真的写了又失败」的项 → `ImportIneffectiveItem`（**含映射不到分区的**，缺 `sectionId`）。
 *
 * 两类必须排除第一类、保留第二类：
 *  ① `plan.items` 里 `kind === 'Error'` 的项：analyzer 刻意给它们 `status:'failed'`（用户可见），
 *    但执行前就被策略拦下，**一个字节都没碰目标** —— 算 dirty 会让该分区被永久扣住
 *    （`nextUnlandedSections` 只在「应用了且本轮无未生效项」时清除）；
 *  ② 映射不到分区的项**不丢**：那等于「哪一块没落地不可证」，交给
 *    `hasUnattributedIneffective` 走保守侧（本轮 applied 全扣），绝不静默放行。
 *
 * 公开面 `failedAsIneffective` 只给可归属的那些；本函数是它的超集，供结算侧兜底。
 */
function realFailures(
  plan: ImportPlan,
  executed: readonly ExecutedItem[],
  sectionOfItem: ReadonlyMap<string, SectionId>,
): ImportIneffectiveItem[] {
  const kindOf = new Map<string, PlanItemKind>();
  for (const item of plan.items) kindOf.set(item.id, item.kind);
  const out: ImportIneffectiveItem[] = [];
  for (const e of executed) {
    if (e.status !== 'failed') continue;
    if (kindOf.get(e.itemId) === 'Error') continue;
    const sectionId = sectionOfItem.get(e.itemId);
    out.push({
      itemId: e.itemId,
      // 展示分类沿用既有 ineffective 口径（itemId 前缀）；真分区由 sectionId 单独给出
      // 展示分类沿用既有 ineffective 口径（itemId 前缀）；真分区由 sectionId 单独给出。
      // `?? e.itemId` 在运行时不可达，但 `noUncheckedIndexedAccess` 让 `split(':')[0]` 是 `string | undefined`
      // —— 删掉它 typecheck 直接红（TS2322），所以这里是类型必需而不是兜底逻辑。
      adapter: e.itemId.split(':')[0] ?? e.itemId,
      ...(e.message === undefined ? {} : { message: e.message }),
      ...(e.category === undefined ? {} : { category: e.category }),
      ...(sectionId === undefined ? {} : { sectionId }),
    });
  }
  return out;
}

/**
 * 把 executed 里「真的写了又失败」的项合成为 `ImportIneffectiveItem`（**只收映射得到分区的**）。
 *
 * 为什么只收可归属的：#155 的判据（`unlanded.ts`）只认 `sectionId`；把映射不到的项混进
 * 「精确 dirty 集合」会让调用方以为「只有这几个分区脏了」，而实际是整轮都不可证
 * （兜底口径在 `settleApplyOutcome` 里显式表达，不靠这个函数隐式夹带）。
 */
export function failedAsIneffective(
  plan: ImportPlan,
  executed: readonly ExecutedItem[],
  sectionOfItem: ReadonlyMap<string, SectionId>,
): ImportIneffectiveItem[] {
  return realFailures(plan, executed, sectionOfItem).filter((i) => i.sectionId !== undefined);
}

/**
 * 部分落地收尾：**与 `settleLandedSections` 同一套内部步骤**
 * （`recordUnlandedAfterApply` → `clearApplyingSections` → `landedAfterUnlanded` → `exportApplied`）。
 *
 * 与成功路径唯一的区别：把 `unlanded` 一并回传，且它**就是**落盘那一份
 * （`recordUnlandedAfterApply` 的返回值）—— 不在调用方二次推导：报告说 A、盘上写 B
 * 会在下一轮变成「明明报过未落地却上行」的真事故。
 *
 * `failed` 与 `ineffective` 合成**一份**未生效项再结算：两份分开算等于给
 * `nextUnlandedSections` 两次不同的输入，清/留的判定会互相打架。
 */
export async function settlePartialApply(
  deps: StateStoreDeps,
  applied: readonly SectionId[],
  ineffective: readonly ImportIneffectiveItem[],
  failed: readonly ImportIneffectiveItem[],
  exportApplied: ExportAppliedSections,
): Promise<{ landed: Record<string, SectionData> | null; unlanded: SectionId[] }> {
  const unlanded = await recordUnlandedAfterApply(
    { stateDir: deps.stateDir, fsx: deps.fsx, msg: deps.msg },
    { applied, ineffective: [...ineffective, ...failed] },
  );
  // FE-1：只摘「干净落地」的标记。写了又失败的分区必须留在 `applyingSections` 里继续 fail-closed ——
  // `apply-accounting.ts` 的口径是「失败侧只许摘本轮新增 / 已证明」，摘全量等于替它宣布已证。
  const clean = landedAfterUnlanded(applied, unlanded);
  await clearApplyingSections(deps, clean);
  return { landed: await exportApplied(clean), unlanded };
}

/** 引擎唯一调用点的入参（判定口径 / 结算口径 / 报告字段都在这里定，引擎只负责接线）。 */
export interface ApplyOutcomeInput {
  /** 状态文件依赖（与引擎同源的 stateDir / fsx / msg） */
  deps: StateStoreDeps;
  /** 本轮 autoApply 的分区（`apply.autoApply.map((r) => r.id)`） */
  applied: readonly SectionId[];
  plan: ImportPlan;
  result: ImportResult;
  /** `projectApplyReport(...).ineffective`（Importer 报的未生效项 + 卸载失败项） */
  ineffective: readonly ImportIneffectiveItem[];
  /** `rollbackOnError` 是否已关闭：只有关掉才可能「部分落地」；false 之外 ⇒ 与改造前逐字一致 */
  partialEnabled: boolean;
  exportApplied: ExportAppliedSections;
}

/** 结算结论：`landed` 给基线，其余三项直接进报告。 */
export interface ApplyOutcome {
  /** 真的发生了「写了又失败」（false ⇒ 基线照旧推进，与改造前同一条路径） */
  partial: boolean;
  /**
   * 重新导出的本机现状；null = 无法证明「基线 == 本机现状」⇒ 调用方不推进基线。
   * **partial 为 true 时它无意义**：fail-closed 清空 applied 后导出的是空集（`{}`），与「导出成功但零分区」
   * 无法区分 —— 调用方必须先看 `partial`，不能只看 `landed` 决定推不推基线（引擎侧 `:2037` 即如此短路）。
   */
  landed: Record<string, SectionData> | null;
  /** 未落地分区（= 落盘那一份，同一次计算；只有 partial 时出现） */
  unlanded?: SectionId[];
  /** 报告 `applied`（partial 时 = 真正干净落地的分区；其余情况 = 本轮应用过的，逐字不变） */
  applied: SectionId[];
  /** 报告 `ineffective`（partial 时 = 投影项 ∪ **可归属**的失败项；不可归属的只进结算，不进报告） */
  ineffective: ImportIneffectiveItem[];
  /** 只在本轮「证不出落地状态」时出现：一条与「部分成功」可区分的告警（缺省不出现） */
  warnings?: string[];
}

/**
 * 「整轮结构上失败、但证不出是哪一块」的占位未生效项（`sectionId` 故意缺省）。
 *
 * 它唯一的作用是让 `nextUnlandedSections` 走到 `hasUnattributedIneffective` 的保守侧：
 * 本轮 applied 全记未落地、既有扣留一个都不清除。用既有机制而不是另写一套判定 —— 两套
 * 「哪些分区不许上行」的实现迟早会分叉，而分叉的方向必然是少扣（本票的伤）。
 */
const UNPROVEN_FAILURE: ImportIneffectiveItem = { itemId: 'apply:unproven', adapter: 'apply' };

/**
 * 引擎侧结算：判定 partial → 选结算口径 → 给出报告字段。
 *
 * **判据**（计划 §4.5 只写了 `partialFailed` 而全文没定义它，这里把它钉死）：
 *  1. `failed.length > 0 && !rolledBack`：知道**哪一块**写了又失败 ⇒ 精确 dirty（不可归属的项另有保守兜底）；
 *  2. `failed.length === 0 && !ok`，或 `rolledBack`（`ImportResult.rollback !== null`）：整轮结构上失败
 *     （整体回滚 / 取消+保留已应用项）⇒ **不知道写了什么**。既不能当没事，也不能当成「已知的几块脏」：
 *     本轮 applied 全记未落地、既有扣留**一个都不清除**（复用 `hasUnattributedIneffective` 的兜底，
 *     不另写一套），报告 `applied: []`，并给一条与「部分成功」可区分的告警 —— 否则用户看到失败却
 *     从报告里读不出「其实一个都没落地」。**FE-2**：`rolledBack` 时 `executed` 里可能还留着回滚前的
 *     手术记录，但整体回滚已经把字节抹掉了，那份记录不再描述磁盘现状 ⇒ 一律按不可证处理（否则会把
 *     已经回滚掉的分区报成 `applied`）。
 *  3. 其余（`failed.length === 0 && ok && !rolledBack`）：干净轮次，直接转调 `settleLandedSections`。
 *
 * **FE-3**：支 1 也可能「一个分区都没落地」（`failed` 全不可归属 ⇒ applied 全扣），此时同样必须给告警 ——
 * 用户只看到 `ok:false` + 空 `applied`，读不出「一个都没落地」。判据统一成「干净落地集合为空」。
 *
 * `partialEnabled === false`（缺省 / `rollbackOnError: true`）时**直接转调**
 * `settleLandedSections`：既有行为不是「等价」而是**同一个实现**，`rollbackOnError` 缺省路径
 * 因而不可能被这次改造挪动哪怕一个字节。
 */
export async function settleApplyOutcome(input: ApplyOutcomeInput): Promise<ApplyOutcome> {
  const sectionOfItem = input.result.executedSectionIds ?? sectionOfPlanItem(input.plan);
  const failed = input.partialEnabled ? realFailures(input.plan, input.result.executed, sectionOfItem) : [];
  // 只关心「关掉回滚」这一档的回滚报告：缺省路径不走本函数的新判据
  const rolledBack = input.partialEnabled && input.result.rollback !== null;
  if (failed.length === 0 && !rolledBack && (input.result.ok || !input.partialEnabled)) {
    const landed = await settleLandedSections(input.deps, input.applied, input.ineffective, input.exportApplied);
    return { partial: false, landed, applied: [...input.applied], ineffective: [...input.ineffective] };
  }
  const unproven = failed.length === 0 || rolledBack;
  // 一个分区都没有时不能套「{sections} 全部记为未落地」的模板（会渲染成「不可证： 全部记为未落地」）
  const unprovenWarning = (): string => (input.applied.length === 0
    ? input.deps.msg('sync.partialApplyUnprovenEmpty')
    : input.deps.msg('sync.partialApplyUnproven', { sections: input.applied.join(', ') }));
  const { landed, unlanded } = await settlePartialApply(
    input.deps, input.applied, input.ineffective, unproven ? [UNPROVEN_FAILURE] : failed, input.exportApplied,
  );
  // fail-closed：unproven 时 unlanded 已覆盖全部 applied，这里把结论写明，不依赖 `nextUnlandedSections` 的内部实现
  const appliedSections = unproven ? [] : landedAfterUnlanded(input.applied, unlanded);
  return {
    partial: true,
    landed,
    unlanded,
    applied: appliedSections,
    ineffective: [...input.ineffective, ...(unproven ? [] : failedAsIneffective(input.plan, input.result.executed, sectionOfItem))],
    // FE-3：干净落地集合为空就必须说一声 —— 含「failed 全都不可归属 ⇒ applied 全扣」那支
    ...(appliedSections.length === 0 ? { warnings: [unprovenWarning()] } : {}),
  };
}

const zh = {
  // 「部分落地」与「一个都没落地」必须能区分：前者是分区级结论，后者是「证不出任何结论」
  'sync.partialApplyUnproven':
    '本轮应用结果不可证：{sections} 全部记为未落地（可能是整体回滚，或取消时保留了已应用项），未上传、未推进基线',
  // 本轮一个分区都没应用时用这条：不点名分区，避免空 {sections} 留下「不可证： 全部记为未落地」的病句
  'sync.partialApplyUnprovenEmpty':
    '本轮应用结果不可证：没有任何分区算作已落地（可能是整体回滚，或取消时保留了已应用项），未上传、未推进基线',
};

const en: Record<keyof typeof zh, string> = {
  'sync.partialApplyUnproven':
    'This round could not prove any section landed: {sections} are all held back (full rollback, or applied items kept on cancel) - nothing uploaded, baseline untouched',
  'sync.partialApplyUnprovenEmpty':
    'This round could not prove any section landed: no section is counted as landed (full rollback, or applied items kept on cancel) - nothing uploaded, baseline untouched',
};

registerMessageCatalog({ id: 'sync-partial-apply', zh, en });
