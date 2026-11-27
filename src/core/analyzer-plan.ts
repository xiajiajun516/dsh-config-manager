/**
 * 计划装配（Dry Run 的纯计算半边）：从**已经分析过**的 bundle 产出 ImportPlan。
 *
 * 为什么独立成文件：`analyzeWithPlan` 要在同一次 `loadBundle` + `analyzeBundle` 之后依次产出
 * analysis 与 plan（470 MB 包上每遍全量约 18 s，少跑一遍就是 /consult 提速的本体），而
 * `analyzer.ts` 受 `tests/file-size-ratchet.test.ts` 的 1400 行红线约束 —— 这段整体外提，
 * 那边只留薄委托。
 *
 * ⚠️ 入参 `analyzed.sections` 会被 `applyMappingsToSections` **原地改写**：调用方必须在算完
 * analysis 之后再调本函数（顺序写死在 `Analyzer.analyzeWithPlan` 里，别在别处复用同一份 analyzed）。
 */
import path from 'node:path';
import { loadTombstones } from '../schema/tombstones.ts';
import { applyItemResolution } from './conflict-decisions.ts';
import {
  applyMappingsToSections, applyTombstoneFilter, buildCredentialPlanItems, mergePathMappings,
  rebaseMapping, sessionUnitVersion, workspaceRootMappings,
} from './import-planning.ts';
import { markSessionVerdicts } from './session-verdict-plan.ts';
import { planItemsNeedRestart } from './analyzer-ineffective.ts';
import type { MsgFunc } from './messages.ts';
import type { AnalyzedBundle, Bundle } from './bundle-types.ts';
import type { HostContext, ImportDecisions, ImportPlan } from './types.ts';

export interface PlanBuildDeps {
  /** 只用到文件系统/家目录/平台这三项；凭据服务的判据不由本模块持有（见 isCredentialConfigured）。 */
  ctx: Pick<HostContext, 'fs' | 'homeDir' | 'platform'>;
  msg: MsgFunc;
  /** 文件集合分区 id：这些分区的相对路径逐字保留，映射一律跳过。 */
  fileCollectionIds: ReadonlySet<string>;
  /** ref → 本机是否已配置：唯一判据仍在 Analyzer（`isCredentialConfigured`），这里只注入不重写。 */
  isCredentialConfigured: (ref: string) => Promise<boolean>;
}

/**
 * `createImportPlan` 的装配主体（零写入）。
 *
 * @param decryptedCredentials 宿主解开的 ref→值（仅内存）。**必须**传进来：加密备份可能携带
 *   未被任何 settings namespace 引用的 ref，这些值若不在计划里出现就永远不会被写回。
 */
export async function buildPlanFromAnalyzed(
  bundle: Bundle,
  analyzed: AnalyzedBundle,
  decisions: ImportDecisions,
  deps: PlanBuildDeps,
  decryptedCredentials: Map<string, string> | undefined,
): Promise<ImportPlan> {
  const { ctx, msg } = deps;
  const { manifest } = bundle;

  // 跨机基础路径自动重定基（issue #45 用户补充）：导出机 DSH home ≠ 本机时，备份里位于导出机
  // 基础路径之下的绝对路径（会话首帧 cwd / 工作区 path / mcp cwd…）一律改成「本机基础路径 +
  // 同一后缀」。基础路径是机器身份、本机可精确得知，比让用户手填自由前缀映射更安全可控；
  // 用户映射排在其后依次生效（可覆盖本规则），因此这是「默认更安全 + 仍可人工微调」。
  // 只作用于结构化分区的路径叶值；文件集合分区（sessions 的 relativePath）永不被改写（见 applyMappingsToSections）。
  const rebase = rebaseMapping(manifest.sourceHome, ctx.homeDir);
  // P4「导入到 <目录>」：先按用户给的根目录推导每个工作区的落点（重名顺延、按目标平台清洗），
  // 再拼基础路径重定基与用户映射。**顺序有语义**：applyPrefixMappings 顺序在已改写值上继续匹配，
  // 段边界命中才生效 —— 根目录规则必须先于 home 重定基，否则工作区路径先被改成「本机 home + 后缀」，
  // 根目录规则就再也匹配不上原始路径（等于静默失效）。用户手填映射仍在最前：被它命中的源路径不推导
  // （见 workspaceRootMappings 的 isClaimed），因此「显式优先」不会被这条自动规则覆盖。
  const rootMappings = workspaceRootMappings(
    analyzed.sections, decisions.workspaceRoot, ctx.platform, decisions.pathMappings,
  );
  const baseMappings = rebase === undefined ? decisions.pathMappings : [rebase, ...decisions.pathMappings];
  const effectiveMappings = rootMappings.length === 0 ? baseMappings : [...rootMappings, ...baseMappings];
  // 先应用映射（PathMapper 先行：applyItem 拿到的已是映射后数据）
  applyMappingsToSections(analyzed.sections, effectiveMappings, deps.fileCollectionIds);

  const items = analyzed.adapterItems.map((item) => applyItemResolution(item, decisions, msg));
  const planMappings = mergePathMappings(items, effectiveMappings);

  // F4 删除墓碑过滤：读取本地删除墓碑（<dataDir>/tombstones.json；缺失/损坏 → 空列表安全降级），
  // 剔除命中墓碑的计划项（插件 / 技能 / 文件类条目 + 分区级墓碑整分区跳过）。
  // 过滤是纯函数（applyTombstoneFilter），此处只负责加载数据并调用。
  const tombstones = await loadTombstones(ctx.fs, path.join(ctx.homeDir, 'dsh-config-manager'));
  const { items: planItems, skipped: skippedTombstoned } = applyTombstoneFilter(items, tombstones);

  // 会话格式处置的落点：把「本机读不了」标到**具体计划项**上（unitId = projectKey/会话目录）。
  // 标记是纯附加字段：不拦执行、不改变 kind/conflict —— 决策权交给 UI（中止 / 跳过 / 引导升级）。
  const formats = analyzed.sessionFormats;
  if (formats !== null && formats.unreadable.length > 0) {
    const byUnit = new Map(formats.unreadable.map((unit) => [unit.unitId, unit.version]));
    for (const item of planItems) {
      // 键空间对齐的两个形态：探针的单元键来自分区内的相对路径（`projectKey/会话目录`），
      // 而计划项（file-collection）的 unitId 带适配器前缀（`sessions:projectKey/会话目录`）。
      // 只用其中一种会**静默失配**（真机：探针报 v4、计划项一条都不带标记），两种都试。
      const version = sessionUnitVersion(byUnit, item.unitId ?? item.id);
      if (version !== undefined) {
        item.formatUnsupported = { version, target: formats.target };
        // severity 只是展示语义（写盘项标 warning；Skip/Warning 等诊断项保持原样），
        // 让同步确认页/报告把它显式标成「这条会被 DSH 跳过」，而不是与普通项混在一起。
        if (item.kind === 'Create' || item.kind === 'Update' || item.kind === 'Conflict') item.severity = 'warning';
      }
    }
  }

  // P3 的落点：标比对结论；`identical`+无单边领先的 sessions 冲突项改判 Skip（D6，不写入）。
  markSessionVerdicts(planItems, analyzed.sessionCompare?.rows ?? [], msg);

  // 凭据计划项（MissingSecret / Skip）的唯一生成点 —— 规则见 buildCredentialPlanItems 文档。
  await buildCredentialPlanItems(
    planItems, analyzed.sections, decryptedCredentials, msg,
    (ref) => deps.isCredentialConfigured(ref),
  );

  const missingSecrets = planItems
    .filter((i) => i.kind === 'MissingSecret')
    .map((i) => ({ ref: i.id.replace(/^secret:/, ''), required: true }));

  const estimatedActions = {} as ImportPlan['estimatedActions'];
  for (const item of planItems) {
    if (item.kind === 'Skip' || item.kind === 'Warning') continue;
    estimatedActions[item.adapter] = (estimatedActions[item.adapter] ?? 0) + 1;
  }

  return {
    items: planItems,
    globalStrategy: decisions.strategy,
    pathMappings: planMappings,
    ...((rootMappings.length > 0 || rebase !== undefined)
      ? { automaticMappings: [...rootMappings, ...(rebase === undefined ? [] : [rebase])] }
      : {}),
    missingSecrets,
    needsRestart: planItemsNeedRestart(planItems),
    estimatedActions,
    skippedTombstoned,
  };
}
