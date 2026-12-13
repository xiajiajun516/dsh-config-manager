/**
 * 合并预览的**可渲染视图**（分区结果 → 界面结构），与「预览产物能否与基线比对」的判定。
 *
 * 为什么独立成文件：sync-engine 已顶到文件体量棘轮（tests/file-size-ratchet.test.ts），
 * 而这两件事都只依赖 merge.ts 的结果类型与预览文本工具，不碰引擎实例状态；放这里可单测，
 * 也让引擎只管编排。类型经 sync-engine 再导出，既有导入方（model-tools 等）无需改动。
 */
import { isLocalPluginSpec } from '../core/local-plugin-pack.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { CONTENT_ADDRESSED_SECTIONS } from './companion-sections.ts';
import type { MergeConflictReason, MergeSectionResult } from './merge.ts';
import { previewTextOf } from './merge-preview-text.ts';
import { sectionPayloadBytes } from './section-export.ts';

/**
 * 伴随分区的对象计数（计划 D7 / A16-③ 的宿主侧生产者）。
 *
 * 字段与客户端 `src/client/sync/sync-api.ts` 的 `MergePreviewCompanionCounts` **逐字一致**
 * （`selected` / `union` / `dropped?` / `sizeBytes?`）：客户端已声明为前向可选字段，
 * 宿主这里补齐生产者，界面才能把「随所选会话 N 个」与「并集带入对端 M 个」分开报。
 *
 * 每个数都只用**已有中间量**（merge() 的三方输入 + merge 结果 + 本机导出的闸门剔除清单），
 * 绝不为它再导一次 sessions/attachments（那会把「一次 push/merge 只导一次 sessions」的探针打歪）。
 */
export interface MergePreviewCompanionCountsView {
  /** 随所选会话写入的对象数（本机会话白名单内的引用，且不是「两侧已有同字节」的对象） */
  selected: number;
  /** 并集带入的对端对象数（不被本机会话引用） */
  union: number;
  /** 被本机单分区字节闸门整单元剔除的对象数（0 = 确定没有剔除） */
  dropped: number;
  /** 本机白名单载荷的字节数（0 = 本趟没有载荷） */
  sizeBytes: number;
}

/** 产伴随计数所需的 merge() 三方输入（引擎的 `lastMergeInputs`，只读借用，不复制）。 */
export interface MergePreviewCompanionInputs {
  local: Partial<Record<SectionId, SectionData>>;
  remote: Partial<Record<SectionId, SectionData>>;
  /** 按分区统计的闸门剔除条目数（`SectionExporter.localSections()` 的 `dropped`） */
  dropped?: Partial<Record<SectionId, number>>;
}

/** `data` 当成 FilesSection 读出的「相对路径 → 字节」表；形态不符（JSON 分区 / 空）返回 undefined。 */
function filesOf(data: SectionData | undefined): Map<string, Uint8Array> | undefined {
  const files = (data as FilesSection | undefined)?.files;
  if (!Array.isArray(files)) return undefined;
  const out = new Map<string, Uint8Array>();
  for (const file of files) {
    if (typeof file?.relativePath !== 'string') continue;
    out.set(file.relativePath, file.data ?? new Uint8Array());
  }
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * 内容寻址分区（当前只有 `attachments`）的对象计数；其余分区与「不知道」一律 `undefined`。
 *
 * 口径（与 merge.ts 的 `mergeFilesSectionGranular` 逐条对齐，**不重算合并**，只对已有并集结果分类）：
 *  - 并集 = `result.merged.files`（这就是本轮会写进本机的对象集合）；
 *  - `union` = 并集里**本机没有**的条目 —— 只能是并集从对端带进来的（本机会话不引用它们）；
 *  - `selected` = 并集里本机**有**的条目，但排除「两侧同字节」的那部分：那种条目本机已有、不是变更点
 *    （`mergeFilesSectionGranular` 对它们 `mergePoints` 不计），算进 `selected` 就变成了「会多写一份」；
 *  - 于是 `selected + union` = 本轮并集的对象数；内容寻址分区合并时**恒无祖先**
 *    （`merge.ts` 传 `undefined` 祖先），逐路径都是变更点 ⇒ 该和与 `autoMerged`（`mergePoints` 口径）
 *    相等。决策不是 'merge'（useRemote / keepLocal）时 `autoMerged` 缺省，两个分项照报。
 */
function companionCountsOf(
  result: MergeSectionResult,
  inputs: MergePreviewCompanionInputs | null,
): MergePreviewCompanionCountsView | undefined {
  if (!CONTENT_ADDRESSED_SECTIONS.has(result.id)) return undefined; // 只对伴随分区产出，别给所有分区都塞一遍
  const merged = filesOf(result.merged);
  // 冲突（无 merged）或形态不符 ⇒ 这一趟不会有任何对象落地，但也**不知道**有几个：报 undefined 而非 0
  if (merged === undefined || inputs === null) return undefined;
  const localData = inputs.local[result.id];
  const local = filesOf(localData);
  const remote = filesOf(inputs.remote[result.id]);
  let selected = 0;
  let union = 0;
  for (const [relativePath, data] of merged) {
    if (local === undefined || !local.has(relativePath)) { union += 1; continue; }
    const remoteData = remote?.get(relativePath);
    if (remoteData !== undefined && sameBytes(remoteData, data)) continue; // 两侧同字节：本机已有，不是变更点
    selected += 1;
  }
  return {
    selected,
    union,
    dropped: inputs.dropped?.[result.id] ?? 0,
    sizeBytes: sectionPayloadBytes(result.id, localData ?? ({ version: 1, files: [] } as FilesSection)),
  };
}

/** plan 的单个分区结果 → 预览视图（三侧都只回传可读文本，绝不回传原始值）。 */
export function mergePreviewSectionView(
  result: MergeSectionResult,
  inputs: MergePreviewCompanionInputs | null = null,
): MergePreviewSectionView {
  const conflicts: MergePreviewConflictView[] = result.conflicts.map((c) => ({
    path: c.path,
    kind: c.kind,
    ...(c.reason !== undefined ? { reason: c.reason } : {}),
    localPreview: previewTextOf(c.local),
    remotePreview: previewTextOf(c.remote),
    ancestorPreview: previewTextOf(c.ancestor),
  }));
  const counts = companionCountsOf(result, inputs);
  return {
    id: result.id,
    decision: result.decision,
    ...(result.autoMerged !== undefined ? { autoMerged: result.autoMerged } : {}),
    conflictCount: result.conflicts.length,
    conflicts,
    ...(counts !== undefined ? { companionCounts: counts } : {}),
  };
}

/**
 * issue #91：走只读 `preview()` 拿到的产物，能否直接与该分区**基线 hash**（push 时按 export() 产物记录）比对。
 *
 * 为什么需要这个判定：`plugins` 适配器的 `preview()` 走 `collect(…, pack=false)` —— 刻意**不做**
 * 本地源（`link:` / `file:`）插件的 `npm pack`。于是当 profile 里存在本地源插件时，预览产物既没有
 * `localTarballs`、插件 spec 也保持原样（export() 会改写成 `file:<tarball>`），与基线**不同口径**：
 * 此时既不能断言「无变化」（本地插件源码改了体积/内容，预览看不见），也不该为了比对去打包
 * （那正是本 issue 的缺陷本身）。
 *
 * 返回 true = 该分区本趟**不可比** ⇒ 调用方只能保守报「有变化」并如实说明原因。
 * 其余分区的 preview() 产物与 export() 逐字节相同（文件类分区不走 preview()，见 previewPush）。
 */
export function previewCaliberDiffersFromExport(sectionId: SectionId, data: SectionData): boolean {
  if (sectionId !== 'plugins') return false;
  const plugins = (data as { plugins?: { spec?: string }[] }).plugins;
  return Array.isArray(plugins) && plugins.some((p) => isLocalPluginSpec(p?.spec));
}

/** previewMerge 的单条冲突视图（三侧文本都已截断 + redact；绝不回传原始值对象）。 */
export interface MergePreviewConflictView {
  /** 冲突位置：JSON 分区是 top-level key；文件类分区是 relativePath；'$' = 整分区冲突。 */
  path: string;
  kind: 'key' | 'file';
  /** 冲突成因（可选：旧数据/旧 merge 结果没有该字段，界面缺省按 'both-modified' 措辞）。 */
  reason?: MergeConflictReason;
  /** 本机侧的可读预览（≤ 2 KiB，超出截断加省略号；已过 redact()）。 */
  localPreview: string;
  /** 远端侧的可读预览（同上）。 */
  remotePreview: string;
  /** 共同祖先侧的可读预览（同上；无祖先时为空串）。 */
  ancestorPreview: string;
}

/** previewMerge 的单个分区视图。 */
export interface MergePreviewSectionView {
  id: SectionId;
  decision: MergeSectionResult['decision'];
  /** 自动合并并入的变更点数量（仅 decision === 'merge' 时有意义；缺省 = 未统计）。 */
  autoMerged?: number;
  conflictCount: number;
  conflicts: MergePreviewConflictView[];
  /**
   * 伴随分区的对象计数（仅 `CONTENT_ADDRESSED_SECTIONS` 才有；冲突或缺载荷时缺省 = 未知）。
   * 字段见 `MergePreviewCompanionCountsView`，与客户端 `MergePreviewCompanionCounts` 逐字一致。
   */
  companionCounts?: MergePreviewCompanionCountsView;
}

/** previewMerge 结果（只读、零写入）。 */
export interface MergePreview {
  /** 预览是否成功产出（远端无快照 → false + message，分区清单为空）。 */
  ok: boolean;
  /** 本次预览针对的**远端**快照 id；'' = 远端无快照。 */
  snapshotId: string;
  /** 是否拿到了本地祖先副本（false = 退化为两方合并 → 所有双侧差异都会呈现为 conflict）。 */
  hasAncestor: boolean;
  sections: MergePreviewSectionView[];
  /** 与 risk.ts 的 classifyMergePlan 同口径计数：auto = 可自动应用，review = 需人工，conflicts = 冲突，skipped = 跳过。 */
  summary: { auto: number; review: number; conflicts: number; skipped: number };
  message?: string;
  /** ADV2-B-1：`state-read-failed` = 读不到 sync-state.json（零远端调用）；成功路径不出现该键。 */
  errorCode?: string;
  reason?: 'remote-empty'; // 远端没有任何快照：首次同步的正常起点，不是故障（客户端据此给「先推送」引导，issue 116）
  /**
   * 本轮合并**将卸载**的插件（issue #132）：确认页必须单列出来，用户据此可以整轮取消。
   * 仅在 plugins 分区可应用（useRemote/keepLocal/merge）时才有条目 —— 分区冲突时不删。
   */
  pluginRemovals?: { name: string; version: string }[];
  /** 远端删了、本机却改过 → 不删，等人工裁决（与 conflict 清单同语义，这里为插件专列） */
  pluginRemovalConflicts?: { name: string; ancestorVersion: string; localVersion: string }[];
  /**
   * 考察过但没删的条目及原因（含开关关闭 = 'switch-off'，界面据此如实说明）。
   *
   * issue #176：`ancestorVersion` / `localVersion` 是**可选**字段（与 `sync/plugin-removals.ts`
   * 的 `PluginRemovalKept` 逐字一致），只在那一侧确实有版本时出现 —— 缺字段 = 不知道，不是「0」。
   * 保留项的展示模型见 `ui/plugin-kept-view.ts`（4 类逐条 + still-in-remote 一句汇总）。
   */
  pluginRemovalSkipped?: { name: string; reason: string; ancestorVersion?: string; localVersion?: string }[];
}
