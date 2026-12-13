/**
 * Importer 门面：封装导入 14 步流程（规范 §9），委托 Analyzer 三段式。
 *
 *  1 选 ZIP → 2 校验 ZIP → 3 读 manifest → 4 完整性 → 5 schema → 6 兼容
 *  → 7 扫描 → 8 ImportPlan → 9 Preview(Dry Run) → 10 用户确认
 *  → 11 快照 → 12 执行 → 13 校验 → 14 结果（失败则回滚）
 *
 * 安全阀：executeImportPlan 必须显式 confirm，否则拒绝（ImportNotConfirmedError）。
 * Dry Run：analyzeImport / createImportPlan 零写入（ZIP 全程内存解析，不进磁盘）。
 */
import type { ZipArchive, ZipSafetyLimits } from '../utils/zip.ts';
import type { MsgFunc } from './messages.ts';
import type { BundleMemoryBudget } from './bundle-memory.ts';
import { Analyzer } from './analyzer.ts';
import { DEFAULT_ROLLBACK_ON_ERROR } from './import-defaults.ts';

/**
 * 缺省值的规范定义在 `./import-defaults.ts`（零依赖，UI 向导与浏览器 bundle 也引入它）；
 * 这里再导出一份，宿主侧调用方（路由、同步通道、CLI）可以从引擎门面拿，不必记两个路径。
 */
export { DEFAULT_ROLLBACK_ON_ERROR };
import type { PlanItemProgress } from './analyzer.ts';
import type { BootSafetyReport } from './boot-safety.ts';
import type {
  ConfigAdapter, HostContext, ImportAnalysis, ImportDecisions, ImportPlan,
  ImportResult, SessionFormatProbeResult, SnapshotStore, TransactionSnapshotContext,
} from './types.ts';
import type { SectionId } from '../schema/types.ts';
import type { ConsultAnalysisBundle } from './bundle-types.ts';

export interface ImporterOptions {
  ctx: HostContext;
  adapters: ConfigAdapter[];
  snapshotStore: SnapshotStore;
  limits?: ZipSafetyLimits;
  /** 整包内存预算闸门（透传给 Analyzer；缺省读 os.freemem()，见 core/bundle-memory.ts） */
  memoryBudget?: BundleMemoryBudget;
  /** 依赖存在性检查器（缺省不检查） */
  dependencyChecker?: (command: string) => Promise<boolean>;
  /** m4 可注入强化版 ZIP 安全解析 */
  parseZipOverride?: (buf: Uint8Array, limits?: ZipSafetyLimits) => ZipArchive;
  /** 消息翻译器（缺省 ctx.msg ?? zh） */
  msg?: MsgFunc;
  /** 会话格式探针（宿主注入；core 只消费结果，见 types.ts 的 SessionFormatProbeResult） */
  sessionFormatProbe?: (files: readonly { relativePath: string; data: Uint8Array }[]) => SessionFormatProbeResult;
  /** 可选已知分区白名单注入点（透传给 Analyzer；缺省 = `SECTION_IDS`） */
  knownSectionIds?: readonly string[];
}

export interface ExecuteOptions {
  /** 用户确认（UI 收集）；非 true 一律拒绝执行 */
  confirm: boolean;
  /** 用户补录的秘密值（仅内存） */
  secretInputs?: Record<string, string>;
  /** 加密备份解密结果（仅内存；解密必须经 m4 encryption provider） */
  decryptedCredentials?: Map<string, string>;
  /**
   * 任一项失败立即整体回滚。缺省 = `DEFAULT_ROLLBACK_ON_ERROR`（`./import-defaults.ts`，全仓唯一一份）；
   * 要「单项失败如实记录并继续其余项」必须显式传 `false`。
   */
  rollbackOnError?: boolean;
  /** m1：每完成一个计划项的进度回调（透传给 Analyzer；不传则无埋点） */
  onItem?: (info: PlanItemProgress) => void;
  /** m1：每开始一个计划项的进度回调（供 UI 显示「正在执行项 X」/ 判定跳过按钮；不传则无埋点） */
  onItemStart?: (info: { adapter: SectionId; index: number; total: number; detail: string }) => void;
  /** 执行日志回调（逐计划项操作 + 子进程命令行，仅非敏感文本；透传给 Analyzer → ImportContext） */
  onLog?: (line: string) => void;
  /** Phase 4 生产 journal↔snapshot 绑定（deferred；透传给 Analyzer；不传 = 无 journal 绑定） */
  snapshotBinding?: TransactionSnapshotContext;
  /** 用户终止信号（透传给 Analyzer；只在计划项边界生效，见 analyzer.executeImportPlan） */
  cancelSignal?: AbortSignal;
  /** 安全点询问用户如何处置已应用部分（透传；缺省/抛错一律按 rollback 安全侧） */
  onCancelDecision?: () => Promise<'rollback' | 'keep'>;
  /** 「保留已应用项」分支的启动自洽审计（透传；不传 = 未审计，结果里如实标注） */
  bootSafetyAudit?: () => Promise<BootSafetyReport>;
}

export class Importer {
  private readonly analyzer: Analyzer;

  constructor(opts: ImporterOptions) {
    this.analyzer = new Analyzer(opts);
  }

  /**
   * 步骤 1-8 + 分析：只读，返回 ImportAnalysis（含兼容性/路径/依赖/秘密摘要）。
   * `opts.decryptedCredentials`（仅内存）= 宿主已用备份密码解开的凭据，用于填充
   * `analysis.credentials`（issue #39 Feature 2）；不传 = refs 为空数组。
   */
  analyzeImport(
    zipPath: string,
    opts: { decryptedCredentials?: Map<string, string> } = {},
  ): Promise<ImportAnalysis> {
    return this.analyzer.analyzeImport(zipPath, opts);
  }

  /**
   * 咨询专用融合入口：**一次**读包同时产出 analysis 与 plan（= analyzeImport + createImportPlan，
   * 但只 loadBundle/analyzeBundle 一遍）。复用只发生在**这一次调用内** —— 它不构成跨请求缓存，
   * 写盘入口 executeImportPlan 仍按 'refresh' 重读（门面语义不变）。
   */
  analyzeWithPlan(
    zipPath: string,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string> } = {},
  ): Promise<{ analysis: ImportAnalysis; plan: ImportPlan }> {
    return this.analyzer.analyzeWithPlan(zipPath, decisions, opts);
  }

  /**
   * 咨询（/consult）专用：在 `analyzeWithPlan` 之上再交出同一次 pass 的副产物 —— 条目 SHA-256 与
   * 文件分区文本命中，以及那个已经打开的归档（文件后端的 fd 按需租用，无需调用方收尾）。
   *
   * 为什么值得单列一个入口：咨询原来要把同一份字节读两遍（分析一遍、自己扫描一遍），墙钟相加；
   * 这条路让第二遍变成「同一次 inflate 的旁路消费者」。
   */
  analyzeForConsult(
    zipPath: string,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string>; highEntropy?: boolean } = {},
  ): Promise<ConsultAnalysisBundle> {
    return this.analyzer.analyzeForConsult(zipPath, decisions, opts);
  }

  /**
   * 步骤 9：Dry Run / Preview —— 合并用户冲突决策与路径映射，输出最终可执行计划（零写入）。
   * `opts.decryptedCredentials`（仅内存）= 宿主已用备份密码解开的凭据：**参与计划生成**，
   * 让「归档里有值」的凭据都进计划（否则它们永远不会被写回，见 Analyzer.createImportPlan）。
   */
  createImportPlan(
    zipPath: string,
    decisions: ImportDecisions,
    opts: { decryptedCredentials?: Map<string, string> } = {},
  ): Promise<ImportPlan> {
    return this.analyzer.createImportPlan(zipPath, decisions, opts);
  }

  /** 步骤 10-14：确认 → 快照 → 执行 → 校验 → 结果；失败可整体回滚并如实报告 */
  executeImportPlan(zipPath: string, plan: ImportPlan, opts: ExecuteOptions): Promise<ImportResult> {
    return this.analyzer.executeImportPlan(zipPath, plan, {
      confirm: opts.confirm,
      secretInputs: opts.secretInputs,
      decryptedCredentials: opts.decryptedCredentials,
      rollbackOnError: opts.rollbackOnError ?? DEFAULT_ROLLBACK_ON_ERROR,
      onItem: opts.onItem,
      onItemStart: opts.onItemStart,
      onLog: opts.onLog,
      snapshotBinding: opts.snapshotBinding,
      cancelSignal: opts.cancelSignal,
      onCancelDecision: opts.onCancelDecision,
      bootSafetyAudit: opts.bootSafetyAudit,
    });
  }
}
