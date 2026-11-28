/**
 * 分析器（`analyzer.ts`）的纯类型：包、分区提取产出、分析产出。
 *
 * 为什么单独一份：`analyzer.ts` 撞体量棘轮（`tests/file-size-ratchet.test.ts`），
 * 这些声明零运行时、零行为，搬出来只让那个文件少 30 行；没有第二份定义、也没有转发层，
 * 使用者直接从本模块 import（`analyzer.ts` 不 re-export，避免出现「两个 import 路径」）。
 */

import type { Manifest, SectionId } from '../schema/types.ts';
import type { ZipArchive } from '../utils/zip.ts';
import type {
  ImportAnalysis, ImportPlan, PlanItem, SensitiveHit, SessionCompareSummary,
} from './types.ts';
import type { ResolvedSessionFormats } from './session-analyze.ts';

/** 已解包 + 已校验的导入包（`loadBundle` 的产出）。 */
export interface Bundle {
  archive: ZipArchive;
  manifest: Manifest;
  /**
   * `integrity/checksums.json` 原文（null = 表缺失/不可解析）。
   *
   * T3 方案 B 起这里只放**表**，不再放「校验通过否」：逐条 SHA-256 比对与分区提取合并成一次
   * inflate（`core/analyzer-integrity.ts`），因此完整性结论与 `unverifiedEntries` 只在
   * `AnalyzedBundle` 上存在 —— 缓存下来的 Bundle 也无法自称「已校验」。
   */
  checksums: Record<string, string> | null;
  zipWarnings: string[];
  /** G-06：schema 迁移链实际执行的步骤告警（`import.migrated`；CURRENT=MIN=1 时恒为空） */
  migrationWarnings: string[];
}

/** 分区提取产出：数据 + 被跳过分区的原因分类（G-01/G-02/G-03/G-05） */
export interface SectionExtraction {
  sections: Map<SectionId, unknown>;
  /** manifest 声明启用但本版本不认识的 id（不在 SECTION_IDS）→ 独立告警，不计入 missingSections */
  unsupportedSections: string[];
  /** 已知分区、但数据 version 高于本版本支持的 1 → 已跳过该分区（warning，不阻断） */
  unsupportedVersions: { section: SectionId; version: number }[];
  /** 提取期产生的分区级告警（未知分区汇总 + 版本过高被跳过） */
  warnings: string[];
  /**
   * P2 落盘旁路表：相对路径 → 临时文件（解压后 > 阈值的大条目，`files[].data` 为空）。
   * 生命周期 = 一次 analyzeBundle 调用；调用结束（含失败）由 analyzer 删除临时目录。
   */
  externalEntries?: Map<string, { path: string; size: number }>;
  /** 进过旁路表的分区 id（守卫：适配器必须声明 `supportsExternalEntries`） */
  externalSectionIds?: Set<SectionId>;
}


/** 包 + 提取结果 + 一次性分析事实（会话格式 / 会话比对 / 适配器计划项）。 */
export interface AnalyzedBundle extends Bundle {
  /** 表外条目（反向覆盖）—— SEC-05 阻断与「未登记进校验表」告警的唯一输入 */
  unverifiedEntries: string[];
  sections: Map<SectionId, unknown>;
  unsupportedSections: string[];
  unsupportedVersions: { section: SectionId; version: number }[];
  sectionWarnings: string[];
  /** 只算一次：分析、计划项标记、ImportAnalysis 三方共用同一份结果 */
  sessionFormats: ResolvedSessionFormats | null;
  /** P3：会话逐条比对（同样只跑一次，三方共用；本机读不到会话目录时为 null） */
  sessionCompare: SessionCompareSummary | null;
  /**
   * P3：落盘旁路表（相对路径 → 临时文件）。只在**本次分析**内有效 —— 执行路径必须让临时
   * 目录活到 apply 结束（见 executeImportPlan 的 externalDir 生命周期）。
   */
  externalEntries?: ReadonlyMap<string, { path: string; size: number }>;
  adapterItems: PlanItem[];
  adapterIssues: string[];
  /**
   * 本次扫描顺带算出的条目 SHA-256（条目名 → 十六进制；未做正向校验时为空表）。
   *
   * 为什么挂在分析结果上：摘要本来就在 `inflateEntry` 里无条件算（`analyzer-integrity.ts`），
   * 咨询侧再自己算一遍等于把整包白读第二遍。除咨询外的入口都不看它。
   */
  digests: ReadonlyMap<string, string>;
}

/**
 * 咨询专用：一次 `loadBundle + analyzeBundle` 同时产出报告与计划，并交出「同一次 pass 的副产物」。
 *
 * `pass.archive` 是融合分析打开的那个归档：咨询侧用它再读 manifest / 校验表 / 分区 JSON，
 * **不再重新打开整包**。文件后端的 fd 是按需租用的（一段读结束就排到下一轮宏任务关闭），
 * 没有「谁打开谁关闭」这回事。
 */
export interface ConsultAnalysisBundle {
  analysis: ImportAnalysis;
  plan: ImportPlan;
  pass: {
    archive: ZipArchive;
    /** 与 `checksums.json` 同集的摘要（`verifyChecksumsByDigest` 对超集无副作用） */
    digests: ReadonlyMap<string, string>;
    /** 文件分区文本扫描的命中（`path` 形如 `${name}:line:N`） */
    sensitiveHits: SensitiveHit[];
  };
}
