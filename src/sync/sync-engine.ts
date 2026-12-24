/**
 * m-sync-flow：push/pull 编排（SyncEngine）。
 *
 * push：createAdapters 逐个 export（includeSecrets=false 恒成立）→ SecretScanner 剥离 →
 *       组装 SyncSnapshot（只含 portable 分区）→ 本地散文件副本（复用 t2 layout，不写 ZIP）→
 *       transport.upload → 更新 sync-state（每分区 hash + updatedAt + lastSyncAt + transport 绑定）。
 * pull：transport.list/download 取远端快照 → 过滤 portable 分区 → 转临时标准 ZIP
 *       （buildManifest + checksums，喂给现有 Importer）→ analyzeImport/createImportPlan 预览差异。
 *       绝不直接写配置、绝不执行导入（executeImportPlan 由上层按用户确认驱动）。
 *
 * 安全不变量：
 *  - 默认（includeSecrets=false）secret 值永不参与同步：敏感字段扫描剥离 + 凭据分区结构性排除断言；
 *  - 显式勾选「导出密钥」（includeSecrets=true）时，凭据值**只能**以 scrypt+AES-256-GCM 密文
 *    随加密快照上行（`snapshot.credentials` 独立载荷；强制 encrypt，绝不明文进通道）；
 *  - 远端快照声明 containsSecrets=true 且未加密 → 拒绝拉取；
 *  - 同步只做 portable 分区（deviceSpecific/platformSpecific 永不进入同步通道）。
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAdapters } from '../adapters/index.ts';
import { defaultSecretScanner } from '../core/exporter.ts';
import { Importer } from '../core/importer.ts';
import { DEFAULT_ROLLBACK_ON_ERROR } from '../core/import-defaults.ts';
// issue #91：只读预览与基线 hash 的口径判定（本地源插件在预览里不会被 npm pack）
import type {
  ConfigAdapter, ExportSection, GlobalConflictStrategy, HostContext,
  ImportAnalysis, ImportIneffectiveItem, ImportPlan, ImportResult, PathMapping,
  RollbackReport, SecretScanner,
} from '../core/types.ts';
import { isFileSection } from '../schema/config.ts';
import type { Platform, SectionData, SectionId } from '../schema/types.ts';
// D1/D2：伴随分区的唯一派生入口与附件白名单（计划 2026-11-28-sync-attachments；本文件不得再写第二套规则）
import { isCompanionSection, withCompanions } from './companion-sections.ts';
import { CURRENT_SCHEMA_VERSION } from '../schema/versions.ts';
import { buildSnapshotZip } from './snapshot-zip.ts';
import { buildConflictIsolatedSnapshot, hasLocalDirtyTarget } from './partial-conflict-push.ts';
import { RoundExportCache } from './round-export-cache.ts';
import {
  fileSectionRedactionWarnings, packageSectionData, SectionExporter, sectionPayloadBytes, sectionWarningsText, type SessionsExportOption,
} from './section-export.ts';
import { createSnapshotFs, joinFs } from './fs.ts';
import type { SnapshotFs } from './fs.ts';
import { writeSnapshotToDir } from './layout.ts';
import { resolvePushBase } from './push-precheck.ts';
import {
  credentialsMapFromYaml, decryptCredentialsPayload, decryptSectionsPayload,
  encryptCredentialsPayload, encryptSectionsPayload,
} from './snapshot-crypto.ts';
import {
  applyPluginRemovalStep,
  pluginRemovalPlanOf,
  pluginRemovalPreviewOf,
  recordPluginRemovalUndo,
} from './plugin-removal-apply.ts';
import type { PluginRemovalConflictItem, PluginRemovalReportItem, PluginRemovalSkippedItem } from './plugin-removal-apply.ts';
import type { PluginRemovalPlan } from './plugin-removals.ts';
import { gatePluginInstalls, pluginInstallsLanded, projectApplyReport } from './plugin-removals.ts';
import type { SkippedApplyItem } from './plugin-removals.ts';
import { OPT_IN_SYNC_SECTIONS } from './sync-selection.ts';
import { sessionSideOf, sessionSidePickNote } from './session-side-pick.ts';
import {
  listRemoteSnapshotIndex, planSessionBookkeeping, remoteTombstonesOf, stripTombstonedSessionsInPlace,
} from './session-tombstones.ts';
import type { SessionBookkeepingResult } from './session-tombstones.ts';
import { DEFAULT_RETENTION_POLICY, selectPruneCandidatesByPolicy } from './retention-policy.ts';
import type { RetentionPolicy } from './retention-policy.ts';
import { hashSection, loadSyncState, resolveDeviceIdentity } from './sync-state.ts';
import {
  pendingMergeFor as buildPendingMerge,
  recordPendingMerge as persistPendingMerge,
  writeMergeBaseline as persistMergeBaseline,
} from './pending-merge.ts';
import type { PendingMerge, SectionHashes, SyncState } from './sync-state.ts';
import { conflictsIntoIsolatingRound, explainFullyHeld, HELD_REASON_KEYS, mergeStateReadFailure, pendingMergeAfterPush, previewMergeStateReadFailure, previewStateReadFailure, pullStateReadFailure, pushStateReadFailure, remoteCarryOverSnapshotId, resolveHeldSections, resolvePushTargets, unlandedGuardExempt, type PushTargets } from './push-skip.ts';
// ADV-15/ADV-16（计划 2026-11-28 §11）：held ∪ failed 且远端带着的分区**沿用远端副本**，不再整轮拒绝；判据与填充全在那边（体量棘轮）
import { droppedRemoteSections, preserveRemoteSections, preservableFromRemote, pushStructuralFacts, remoteDropGuard, remoteSectionIds, sessionLedgerFacts } from './preserve-remote.ts';
import type {
  PullChange,
  SyncPullReport,
  SyncPushPreview,
  SyncPushPreviewSection,
  SyncPushReport,
} from './sync-report-types.ts';
export type {
  PullChange,
  SyncPullReport,
  SyncPushPreview,
  SyncPushPreviewSection,
  SyncPushReport,
} from './sync-report-types.ts';
// ADV-1 / issue #155：apply 前预标记、结算后收窄、崩溃残留收敛（判据在 apply-accounting.ts 头注释）
import { clearApplyingSections, convergeApplyingResidue, markApplyingSections, type ApplyingConvergence } from './apply-accounting.ts';
import { settleApplyOutcome } from './partial-apply.ts';
import { memoAsync } from '../utils/async-once.ts';
import { hasLocalSectionChanges } from './local-changes.ts';
// 写基线（祖先副本 + sync-state）的实现整体下沉，引擎只做环境透传（体量棘轮 + G-44 口径集中）
import { recordBaseline as recordBaselineAt } from './baseline-record.ts';
import type { RecordBaselineOptions } from './baseline-record.ts';
// issue #140：内容判定（拉取/推送共用同一处实现，绝不各自比 id）
import { diffSnapshotContent, hashSections } from './content-diff.ts';
import type { EncryptedCredentials, SyncProbeResult, SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { isEncryptedSections, PROBE_UNSUPPORTED_CODE, SyncTransportError } from './transport.ts';
import { msgOf, zhMsg } from '../core/messages.ts';
import { engineMsg } from './messages.ts';
import type { MsgFunc } from '../core/messages.ts';
import { tryLoadAncestor } from './ancestor.ts';
import { appendCredentialPlanItems as appendCredentialPlanItemsAt } from './credential-plan.ts';
import type { MergePlanReport, MergeSectionResult } from './merge.ts';
import { merge as mergeSections } from './merge.ts';
import { prepareApplyBundle } from './apply-bundle.ts';
import { reportFileSectionRedactions } from './file-section-redaction-report.ts';
import { mergePreviewSectionView, previewCaliberDiffersFromExport } from './merge-preview-view.ts';
import type { MergePreview } from './merge-preview-view.ts';
export type { MergePreview, MergePreviewConflictView, MergePreviewSectionView } from './merge-preview-view.ts';
import { gcSkipWarning, readGcSkipCode, reportGcSkipOnce } from './gc-skip.ts';
import { classifyMergePlan } from './risk.ts';
import type { SyncApplyPlan } from './risk.ts';
import { createMergeApplySnapshot, planMergeApply } from './merge-apply-plan.ts';
import { registerMessageCatalog } from '../core/engine-locale.ts';
import { createSnapshot, selectPruneCandidates } from '../core/backup.ts';
import { rollback } from '../core/rollback.ts';
import { FileSnapshotStore } from '../core/backup.ts';
import type { Snapshot, SnapshotStore, TransactionSnapshotContext } from '../core/types.ts';
import type { PlanItemProgress } from '../core/analyzer.ts';

/* ------------------------------------------- 合并预览：本域追加文案目录 + 可读预览工具 */

/**
 * 本模块新增文案的追加目录（zh 源 / en 镜像；与 adapters / foreign 域同模式）。
 *
 * 为什么不写进 `src/sync/messages.ts`：该文件由**并行会话**维护、且不在本任务写入范围内；
 * 追加目录的查找顺序是「既有目录（当前语言）→ 注册目录 → 键名」，新键不可能遮蔽既有键。
 */
const zh = {
  'sync.pushRemoteAdvanced': '远端最新快照 {remote} 与本地基线 {base} 不一致：本次推送未执行（远端未写入、基线未改动）。请先同步远端改动；确认要用本机覆盖远端时，再显式选择强制推送。',
  'sync.pushAdvanceCheckFailed': '无法确认远端是否已被其它设备推进（{reason}）：本次推送按原样继续',
  'sync.sessionTombstonesInherited': '已从远端快照继承 {count} 条会话删除墓碑：删除继续跨设备传播（本机数据不动）',
  'sync.applyMergeResolutionsNoImporter': 'applyMergeResolutions: SyncEngine 缺少 importer（需在 options 中注入）',
  'sync.mergePendingConflicts': '仍有 {count} 个分区未裁决（{sections}）：已裁决的部分已写入本机，但基线不推进，冲突下一轮会重新出现',
  'sync.mergeHeldConflicts': '有 {count} 个叶级冲突未裁决（分区：{sections}）：这些项保持本机原值、未写入，其余内容已应用；确认后下一轮再合并',
  'sync.baselineRexportFailed': '写回成功但重新导出本机分区失败（{sections}）：无法证明基线与本机一致，本次**不记基线**（远端指针保持原值，下一轮重新合并收敛）',
  'sync.pushBaselineAdopted': '远端最新快照 {remote} 是本机上次推送的（本机基线停在 {base}，上次推送在记录基线前被打断）：已把它收养为基线并继续本次推送',
  'sync.pushBaselineAdoptedNoAncestor': '远端最新快照 {remote} 是本机上次推送的，但本机没有它的本地祖先副本：已收养基线（下次合并退化为两方合并，结果仍安全）',
} as const;

const en: Record<keyof typeof zh, string> = {
  'sync.pushRemoteAdvanced': 'The newest remote snapshot {remote} differs from the local baseline {base}: this push did not run (nothing written remotely, baseline untouched). Sync the remote changes first, or explicitly force the push if this machine should overwrite the remote.',
  'sync.pushAdvanceCheckFailed': 'Cannot tell whether another device advanced the remote ({reason}): this push continues as-is',
  'sync.sessionTombstonesInherited': 'Inherited {count} session deletion tombstone(s) from the remote snapshot: deletions keep propagating across devices (local data untouched)',
  'sync.applyMergeResolutionsNoImporter': 'applyMergeResolutions: SyncEngine is missing the importer (must be injected via options)',
  'sync.mergePendingConflicts': '{count} section(s) still have no decision ({sections}): the decided parts were written locally, but the baseline is not advanced, so the conflicts will reappear next round',
  'sync.mergeHeldConflicts': '{count} leaf-level conflict(s) remain undecided (sections: {sections}): those items keep the local value and were not written, while the rest was applied; they merge again next round once decided',
  'sync.baselineRexportFailed': 'The write succeeded but re-exporting the local section(s) failed ({sections}): the baseline cannot be proven to match this machine, so no baseline was recorded (the remote pointer keeps its old value and the next merge converges again)',
  'sync.pushBaselineAdopted': 'The newest remote snapshot {remote} was pushed by this device (its baseline stopped at {base}: that push was interrupted before recording the baseline): the baseline has been adopted and this push continues',
  'sync.pushBaselineAdoptedNoAncestor': 'The newest remote snapshot {remote} was pushed by this device, but no local ancestor copy exists for it: the baseline has been adopted (the next merge degrades to a two-way merge, which is still safe)',
};

registerMessageCatalog({ id: 'sync-engine-merge', zh, en });

export interface SyncEngineOptions {
  ctx: HostContext;
  transport: SyncTransport;
  /** sync-state.json 所在目录 */
  stateDir: string;
  /** 分区 adapter 列表（缺省 createAdapters()；宿主应注入 namespaces 等） */
  adapters?: ConfigAdapter[];
  /** 秘密扫描器（缺省 defaultSecretScanner：敏感字段名剥离） */
  scanner?: SecretScanner;
  /** pull 需要；不注入则 pull 抛错（push 不受影响） */
  importer?: Importer;
  now?: () => Date;
  /** 快照 id 生成器（缺省 sync-<uuid>；须符合通道安全字符集） */
  snapshotId?: () => string;
  /** 记录到 sync-state.transport.ref（如 git 分支名） */
  transportRef?: string;
  /** 本地散文件快照副本目录（push 落盘审计副本；不传则跳过本地落盘） */
  localSnapshotsDir?: string;
  /** 一键回滚兜底快照目录（apply-items / apply-merge-plan 落盘；缺省 <stateDir>/snapshots，
   *  与 Host /sync/rollback 路由读取的目录保持一致，否则回滚找不到 snapshot.json） */
  rollbackSnapshotsDir?: string;
  /** pull 临时 ZIP 目录（缺省 os.tmpdir()） */
  zipDir?: string;
  exporterVersion?: string;
  fsx?: SnapshotFs;
  /** 消息翻译器（缺省 ctx.msg ?? zh） */
  msg?: MsgFunc;
  /**
   * 本次运行**显式放行的「可选分区」集合**（拉取/合并/应用 + 推送两侧共用）。
   *
   * 缺省空集 —— 可选分区默认永不参与同步。宿主按「该分区允许哪种驱动」决定传什么：
   *  - 手动 push/pull / 一键同步 → 持久化选择里的全部可选分区（OPT_IN_SYNC_SECTIONS ∩ 勾选）；
   *  - 自动同步 / model-tools → 只传 'auto' 档（AUTO_SYNC_OPT_IN_SECTION_IDS ∩ 勾选），
   *    sessions（'manual'）因此**绝不悄悄下行/上行**。
   *
   * 为什么是集合而不是布尔：布尔只能表达「全放行 / 全不放行」，勾了 mcp 会连带放行
   * sessions（issue #78 的回归点）。集合化后每个分区独立放行。
   */
  optInSections?: readonly SectionId[];
  /**
   * 同步范围（高级/自定义导出模式持久化配置）：只处理这些 portable 分区。
   * 缺省 = 全部 portable 推荐分区。应用于 push / merge / applyMergePlan / applyItems
   * 等全部链路（portableAdapters 层过滤），供自动同步等后台流程复用用户选择；
   * 手动请求仍可用 push(opts.sections) 覆盖。
   */
  sections?: SectionId[];
  /**
   * issue #132 / #152：两个插件环境开关，方向刻意相反、各自归一（不共用 `?? true/false` 助手）：
   * - `deletePlugins` 跟随远端删除（缺省 **false**：破坏性动作必须显式授权，`dsh plugin remove`）；
   * - `installPlugins` 恢复时安装/升级（缺省 **true**：延续改造前的现有行为，关 = 只写配置不碰插件）。
   * 都只由宿主的持久化选择注入，手动合并与自动同步共享同一判据（不再由调用点各自决定）。
   */
  deletePlugins?: boolean;
  installPlugins?: boolean;
  /** pluginData 区域白名单（`pluginData:<relPath>`；缺省/空 = 不带任何区域，绝不退化成全量）。 */
  pluginDataInclude?: readonly string[];
  /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；缺省/空 = 不带任何区域，绝不退化成全量）。 */
  pluginAssetsInclude?: readonly string[];
  /** customData 区域白名单（`customData:<区域身份>`；缺省/空 = 不带任何区域）。 */
  customDataInclude?: readonly string[];
  /**
   * 本插件自己的包名（跟随删除时**永不**碰它；'' = 不设防，只用于不关心自身的测试）。
   * 宿主注入 `PLUGIN_NAME`：删掉正在运行的宿主插件会让下一次启动直接缺功能。
   */
  selfPluginName?: string;
  /**
   * 远端快照保留策略提供者（m-retention 接线）：缺省 = DEFAULT_RETENTION_POLICY
   * （keepLast=10，与改造前的硬编码 FIFO 逐字等价）。
   *
   * 注入后远端 prune 走 GFS 分层（最近 N / 每月一份 / 每年一份），与本地备份产物、
   * 本地快照共用同一份 RetentionPolicy——「对话寿命 = 推了几次配置」这个反直觉行为
   * 由此消除：策略按月/年分层时，早先同步到远端的会话不再被后续 push 冲掉。
   * 提供者抛错 → 回退缺省策略（保守多留，绝不因读取失败而误删远端快照）。
   */
  retentionPolicy?: () => RetentionPolicy | Promise<RetentionPolicy>;
}

export interface SyncPushOptions {
  /** 覆盖自动生成的快照 id */
  snapshotId?: string;
  /** 仅同步指定分区（缺省 = 全部 portable 推荐分区，即「默认/快速导出」模式）。
   *  传入非 portable 或未知分区 → 忽略并告警（同步通道安全约束：
   *  deviceSpecific/platformSpecific 默认永不进入同步通道；未知 id 不静默吞掉）。
   *  例外：构造期显式放行的可选分区（SyncEngineOptions.optInSections）才纳入 ——
   *  未被放行的一律按非 portable 跳过并告警（不静默）。 */
  sections?: SectionId[];
  /**
   * sessions（历史会话）分区的**导出参数**（「最新 N 个会话」上限 / 逐会话点名）。
   *
   * 注意：它**不再兼任放行开关** —— 是否允许 sessions 进通道只由构造期
   * SyncEngineOptions.optInSections 决定（issue #78 把「放行」与「参数」拆开，
   * 否则勾了 mcp 会顺带解锁 sessions）。这里只决定「带哪几个会话」。
   *
   * include（显式勾选的会话单元 id，形如 sessions:<projectKey>/<sessionId>）非空时
   * **优先于 limit**：用户点名的对话必须赢；此时不施加「最新 N 个」数量筛选，否则会退化成
   * 「最新 N 个里被我勾中的那几个」。宿主侧由 sync-selection.json 的 sessionsInclude 持久化。
   */
  sessions?: { limit?: number; include?: string[] };
  /** 覆盖本次推送的 pluginData 区域白名单（缺省沿用构造期 pluginDataInclude）。 */
  pluginDataInclude?: readonly string[];
  /** 覆盖本次推送的 pluginAssets 区域白名单（缺省沿用构造期 pluginAssetsInclude）。 */
  pluginAssetsInclude?: readonly string[];
  /** 覆盖本次推送的 customData 区域白名单（缺省沿用构造期 customDataInclude）。 */
  customDataInclude?: readonly string[];
  /**
   * 本轮**必须扣下**的分区（issue #146）：未裁决冲突的分区绝不上行。语义看「传没传」，不是「空不空」：
   * - 不传（`undefined`）= 手动推送：只按本参数扣，**不读磁盘**上的历史待裁决；
   * - 传了（含空数组）= 本参数 ∥ 磁盘 pendingMerge 一起扣（自动同步必须传，否则上一轮留下的待裁决
   *   会被任何一轮别的分区的改动顺手推上去 —— #146 的复发路径）；
   * - `force: true` 时整个扣下语义不生效（强推 = 明确要用本机覆盖远端）。实现见 `push-skip.ts`。
   */
  skipSections?: SectionId[];
  /** 加密快照：sections 载荷整体加密（AES-256-GCM），manifest.encrypted=true。
   *  开启时必须提供 password（仅本次调用内存使用，绝不落盘/落日志）。 */
  encrypt?: boolean;
  /** 加密密码（仅内存；encrypt=true 时必填）。 */
  password?: string;
  /** 导出真实凭据值：读取 `$DSH_HOME/.credentials.yaml` 原文，加密后作为快照的独立
   *  凭据载荷（`snapshot.credentials`）随快照上行（issue #38）。安全不变量：
   *  includeSecrets=true 必须同时 encrypt=true，否则拒绝（密钥绝不明文进入同步通道）；
   *  自动同步恒 includeSecrets=false（推普通快照）。 */
  includeSecrets?: boolean;
  /**
   * 强制推送（缺省 false）：跳过「远端已被其它设备推进」的前置检测。
   *
   * 为什么默认要拦：本机基线 X、别的设备推了 Y、本机再推 Z（不含 Y 的改动）时，
   * 远端保留策略随后会淘汰 Y ⇒ **Y 的改动在远端与本机都消失**（静默丢数据）。
   * 只有用户明确知道「要用本机覆盖远端」时才传 true。
   */
  force?: boolean;
}

export interface SyncPullOptions {
  /** 指定远端快照 id（缺省 = 最新） */
  snapshotId?: string;
  /** 冲突全局策略（缺省 merge：冲突保留待决策） */
  strategy?: GlobalConflictStrategy;
  /** 解密密码（加密快照需要；仅内存，绝不落盘/落日志） */
  password?: string;
  /**
   * 用户路径映射（issue #45）：与导入向导同一套 PathMapping，排在**自动重定基之后**生效。
   * 缺省 [] = 只用自动重定基（导出机 home ≠ 本机时由 analyzer.rebaseMapping 生成）。
   * 只作用于结构化分区的路径叶值 + 会话首帧 cwd，永不改写文件集合分区的 relativePath。
   */
  pathMappings?: PathMapping[];
}

/** 一键 sync 预览结果（preview() 返回；临时 ZIP 由调用方持有并负责清理）。 */
export interface SyncPreviewResult {
  ok: boolean;
  /** 临时标准 ZIP 路径（apply-items 复用 executeImportPlan 需要；调用方清理） */
  zipPath: string;
  plan: ImportPlan | null;
  analysis: ImportAnalysis | null;
  snapshotId: string;
  /**
   * 被拉取的远端快照本身是否加密（issue #107 补漏）：apply-items 路径据此决定
   * 祖先副本落密文（有密码）还是干脆不落（没有密码）—— 绝不落明文。
   */
  encrypted?: boolean;
  /**
   * 从快照凭据载荷解密出的 `Map<ref, value>`（issue #38；无凭据载荷 → undefined）。
   * **仅内存**：绝不落盘、绝不进响应体/日志/报告；apply-items 时作为
   * executeImportPlan 的 decryptedCredentials 交给 credentials adapter 写回本机。
   */
  credentials?: Map<string, string>;
  message?: string;
  reason?: 'remote-empty'; // 远端还没有任何快照：首次同步的正常起点，不是故障（issue 116；客户端据此引导「先推送」而不是报失败）
}

/** 自动应用执行器（P2b）报告 */
export interface ApplyReport {
  ok: boolean;
  /** 实际写入本地的分区 id 列表 */
  applied: string[];
  /** 应用前快照 id（UI 可借此一键回滚）；失败时仍透传以便排查 */
  restoreId: string;
  /** 是否触发了整体回滚 */
  rolledBack: boolean;
  /**
   * 整体回滚是否**完整**（诚实性，2026-10）。rolledBack=true 只说明触发了回滚，
   * 不代表每一项都补偿成功（典型：原本已存在的凭据值 DSH 不可回读、无法自动恢复）。
   * false 时失败项已并入 warnings，界面不得渲染成「整体成功回滚」。
   * 缺省 undefined = 没触发回滚（既有布尔字段语义不变）。
   */
  rollbackFull?: boolean;
  /** 失败时移到 review 队列的项（ReviewQueueItem 形态供 UI 直接渲染） */
  review: import('./review-queue.ts').ReviewQueueItem[];
  /** 来自 Importer.ImportResult 的 warnings；UI 可用于红条提示（含回滚未完成项） */
  warnings: string[];
  /**
   * 跟随远端删除插件的逐项结果（issue #132；缺省不出现 = 本轮没有该步骤）。
   *
   * 之所以逐项回传而不是只回一条汇总：卸载是**不可回滚**的外部进程动作（plugins 分区没有
   * snapshot/rollback 钩子），界面与报告必须能逐条说清「删了哪个版本、哪个没删成、为什么」。
   */
  pluginRemovals?: PluginRemovalReportItem[];
  /**
   * issue #176：本轮**保留**了哪些插件、为什么（应用结果里「保留的插件（N）」这一节就吃它）。
   * 缺省 = 这一轮没跑插件判据（不是「全删了」也不是「全留了」）——渲染侧据此整节不出现。
   */
  pluginRemovalSkipped?: PluginRemovalSkippedItem[];
  /** issue #176：远端删了、本机改过版本 ⇒ 交人裁决的那些（与 kept 同源同轮） */
  pluginRemovalConflicts?: PluginRemovalConflictItem[];
  /** 删过插件 → 必须重启（与安装同语义；导入结果说不用也不能吞） */
  needsRestart?: boolean;
  /** 本次应用**没有落地**的计划项（issue #154；Importer 报的 + 卸载失败的；空数组 = 明确「没有」） */
  ineffective?: ImportIneffectiveItem[];
  /** 引擎**主动跳过**的计划项（issue #154 / D-7；口径见 `projectApplyReport`）。 */
  skipped?: SkippedApplyItem[];
  unlandedSections?: SectionId[]; // 需求 2：本轮没完整落地的分区（缺省不出现 = 没有；与落盘 unlandedSections 同一次计算）
  /** ADV2-B-1：`state-read-failed` = 读不到 sync-state.json（结构化返回，一次配置写入都没发生）。 */
  errorCode?: string;
}

/** 一条插件卸载结果（实现与 undo 编排见 ./plugin-removal-apply.ts；此处再导出保持既有导入面）。 */
export type { PluginRemovalReportItem } from './plugin-removal-apply.ts';

/**
 * 失败路径的**显式兜底回滚**：把 core 的 RollbackReport 翻成「是否完整 + 告警行」。
 *
 * 为什么不能像改造前那样 catch 后 noop：回滚抛错或部分补偿失败会被静默吞掉，而调用方
 * 紧接着写 rolledBack: true，界面于是把「有改动没恢复」渲染成「已整体回滚」。
 * 现在失败项逐条进 warnings，完整度经 rollbackFull 如实回传。
 */
async function rollbackForFailure(
  ctx: HostContext,
  snapshot: Snapshot,
  store: SnapshotStore,
  adapters: ConfigAdapter[] | undefined,
): Promise<{ full: boolean; warnings: string[] }> {
  try {
    const report = await rollback({ ctx, snapshot, store, adapters })
    return { full: report.full, warnings: rollbackFailureWarnings(report, msgOf(ctx)) }
  } catch (err) {
    // 回滚自身抛错 = 无法证明任何一项已还原：如实报「不完整」并留痕，绝不 noop
    return {
      full: false,
      warnings: [engineMsg('sync.rollbackProofFailed', { err: err instanceof Error ? err.message : String(err) })],
    }
  }
}

/** RollbackReport.failed → 可读告警行（带 manualHint：人工怎么补）。 */
function rollbackFailureWarnings(report: RollbackReport, msg: MsgFunc = engineMsg): string[] {
  return report.failed.map((f) => {
    const hint = f.manualHint !== undefined && f.manualHint !== '' ? msg('sync.rollbackManualHintParen', { hint: f.manualHint }) : ''
    return msg('sync.rollbackIncomplete', { item: f.item, reason: f.reason, hint })
  })
}

/** applyItems 报告（§3.4 ApplyItemsResponse 的服务端形态） */
export interface ApplyItemsReport {
  ok: boolean;
  /** 实际写入的分区 id 列表（去重） */
  applied: string[];
  /** 未采纳的 itemId 列表 */
  skipped?: string[];
  /** 应用前快照 id（UI 一键回滚用；失败时仍透传以便排查） */
  restoreId: string;
  /** 任一失败是否整体回滚 */
  rolledBack: boolean;
  /**
   * 整体回滚是否**完整**（诚实性，2026-10；与 ApplyReport.rollbackFull 同一语义）：
   * rolledBack=true 只说明触发了整体回滚。false = 有改动没能恢复，失败项已并入 warnings。
   * 缺省 undefined = 未触发回滚（既有布尔字段语义不变）。
   */
  rollbackFull?: boolean;
  warnings: string[];
  failed: { itemId: string; message?: string }[];
  /**
   * 未生效项（issue #56 第二条线）：`status='warning'` 的计划项 —— **非致命但确实没写进去**。
   *
   * 为什么同步层要有自己的字段：`ok` 不因 warning 变 false（刻意如此），所以上层
   * （路由 / 历史 / 界面）必须靠这个字段才能把「部分成功」讲出来，而不是只报一句「同步完成」。
   * 真机：插件安装失败（warning）排在凭据写入之前，密钥因此没导进来，用户以为成功了。
   */
  ineffective: ImportIneffectiveItem[];
  /** 透传 executeImportPlan 结果 */
  result: ImportResult | null;
  /** issue #176：本轮保留的插件与原因（缺省 = 没跑插件判据 ⇒ 界面整节不出现） */
  pluginRemovalSkipped?: PluginRemovalSkippedItem[];
  /** issue #176：远端删了、本机改过版本 ⇒ 待人工确认的那些 */
  pluginRemovalConflicts?: PluginRemovalConflictItem[];
  needsRestart?: boolean;
  /**
   * 关掉整体回滚（`rollbackOnError:false`）且本轮**真的写了又失败**（需求 2）：`applied` 只含干净落地
   * 的分区，其余进 `unlandedSections` 并**不推基线**。缺省 undefined = 整体回滚语义（改造前逐字不变）。
   */
  partial?: boolean;
  /** 未落地分区（与 `partial` 同一次结算，只有 partial 时出现；同 ApplyReport.unlandedSections） */
  unlandedSections?: SectionId[];
}

/** 同步通道结构性排除的敏感分区（即使 portable 判定有误也双保险拒绝；
 * 注：'credentials' 不是合法 SectionId——凭据状态分区为 credentialsStatus） */
const FORBIDDEN_SECTIONS: readonly SectionId[] = ['credentialsStatus', 'secrets'];

/**
 * 远端快照保留数量上限（**缺省策略**的 keepLast 层）：每次 push 上传成功后对远端裁剪，
 * 保留最新 N 个（按 createdAt 升序的最末 N 个，含刚 push 的），更旧的逐个删除。
 * 删除失败只告警（进 push 的 warnings），不上抛阻断主流程。
 *
 * m-retention：真正的裁剪规则来自 SyncEngineOptions.retentionPolicy（GFS 三层）；
 * 本常量只是**缺省策略**的 keepLast 取值（= 10，与改造前的硬编码 FIFO 逐字等价），
 * 保留导出是为了让既有调用方/测试仍能引用「缺省保留份数」这一事实，不再作为唯一判据。
 */
export const MAX_REMOTE_SNAPSHOTS = DEFAULT_RETENTION_POLICY.keepLast;

/**
 * 用户对**单个分区**的裁决（分区粒度：没有冲突项粒度 / 复合 id）。
 *  - useRemote：用远端整分区原值（对键级冲突而言 = 放弃本机该分区里除冲突键以外的改动）；远端没有该分区 → 无法表达删除，计入 pendingConflicts；
 *  - keepLocal ：保持本机整分区原值（本机没有该分区 = 无写入，直接跳过）；
 *  - useMerged ：取 merge() 的 merged 结果 —— 仅 decision === 'merge' 的分区有效；'conflict' 分区没有 merged，按冲突处理并计入 pendingConflicts；
 *  - skip     ：本轮不裁决该分区 → 计入 pendingConflicts，基线不推进（冲突下一轮重新出现）。
 */
export type MergeResolution = { id: SectionId; action: 'keepLocal' | 'useRemote' | 'useMerged' | 'skip' };

/** applyMergeResolutions 报告：ApplyReport + 仍未裁决的冲突分区（非空 = 基线未推进）。 */
export type ApplyMergeResolutionsReport = ApplyReport & { pendingConflicts: SectionId[] };

// 空 ApplyReport 工厂（审计 AUD-S2-1）：`ineffective` / `skipped` 是**可选**字段，typecheck 拦不住新增的
// 早返回漏掉它们（漏了会被界面读成「本机没这回事」）。所有「什么都没落地」的出口统一经这里组装。
function emptyApplyReport(extra: Partial<ApplyReport> = {}): ApplyReport { return { ok: true, applied: [], restoreId: '', rolledBack: false, review: [], warnings: [], ineffective: [], skipped: [], ...extra }; }

/**
 * 删除远端快照的结果（F3：显式删除路径此前对「本轮 blob GC 被放弃」完全静默）。
 * `warnings` 与 push 报告同风格（空数组 = 本轮什么都没被放弃）：快照已按用户意图删除，
 * 「孤儿 blob 没回收」不是失败（下一轮 GC 还会再试），所以进 warnings、不进 ok。
 */
export interface DeleteSnapshotResult {
  warnings: string[];
}

export class SyncEngine {
  private readonly ctx: HostContext;
  private readonly transport: SyncTransport;
  private readonly stateDir: string;
  private readonly adapters: ConfigAdapter[];
  private readonly scanner: SecretScanner;
  private readonly importer: Importer | undefined;
  private readonly now: () => Date;
  private readonly snapshotIdFn: () => string;
  private readonly transportRef: string;
  private readonly localSnapshotsDir: string | undefined;
  private readonly rollbackSnapshotsDir: string;
  private readonly zipDir: string;
  private readonly exporterVersion: string;
  private readonly fsx: SnapshotFs;
  private readonly msg: MsgFunc;
  private readonly sections: readonly SectionId[] | undefined;
  /** 本次显式放行的可选分区（构造期已归一：只可能是 OPT_IN_SYNC_SECTIONS 的注册项） */
  private readonly optInSections: ReadonlySet<SectionId>;
  /** 远端快照保留策略提供者（缺省 = 保守的「保留最近 10 个」，与改造前逐字等价） */
  private readonly retentionPolicyProvider: () => RetentionPolicy | Promise<RetentionPolicy>;
  /**
   * 最近一次 merge() 命中的**远端**快照 id（P0-7）：紧接其后的 applyMergePlan() 用它写基线远端指针，
   * 避免把本地临时快照 id 当成远端 id（那会让 hasNewRemoteSnapshot() 永远判「远端有新生」）。
   * 每次 merge() 重设；merge 失败/远端为空时置 null（= 远端 id 未知）。
   */
  private lastMergedRemoteSnapshotId: string | null = null;
  private lastMergedRemoteSnapshot: SyncSnapshot | null = null;
  /**
   * 最近一次 merge() 命中的**远端快照各分区哈希**（G-44，C 组修复）：
   * 紧随其后的 applyMergePlan() 推进 lastSnapshotId 时必须同时传给 recordBaseline.remoteSections，
   * 否则 baseline-record 会在指针变化时 `delete state.lastRemoteSections`，使下轮远端同内容检测退化回比 id。
   * 加密快照或远端为空时恒为 undefined。
   */
  private lastMergedRemoteSections: SectionHashes | undefined = undefined;
  /**
   * 最近一次 merge() 命中的**远端**快照的 sourceHome（issue #45 跨机重定基）。
   * applyMergePlan 构造临时 ZIP 时把它写进 manifest.sourceHome，Importer 才会生成
   * 「源机 home → 本机 home」的重定基规则；'' = 旧快照/未知（不猜，行为不变）。
   */
  private lastMergedRemoteSourceHome = '';
  /**
   * 最近一次 merge() 命中的远端快照是否加密（issue #107）：
   * applyMergeResolutions → applyMergePlan 写基线时据此决定祖先副本是否也落**密文**。
   * false = 明文通道/未知（保持既有明文副本，行为逐字不变）。
   */
  private lastMergedRemoteEncrypted = false;
  /** 最近一次 merge() 收到的用户路径映射（applyMergePlan 复用；缺省 []） */
  private lastMergedPathMappings: PathMapping[] = [];
  /**
   * 最近一次 merge() 是否拿到了本地祖先副本（false = 两方合并）。
   * previewMerge 用它如实告诉界面「为什么全都是冲突」，绝不让两方差异看起来像三方结论。
   */
  private lastMergeHadAncestor = false;
  /**
   * 最近一次 merge() 的三方输入（仅内存）。
   * applyMergeResolutions 需要它还原「整分区」语义：merge() 的 MergePlan 只携带冲突处的
   * 原始值（键级冲突只给键值），而 'useRemote' / 'keepLocal' 必须落**整分区**数据才能进导入计划。
   */
  private lastMergeInputs: {
    local: Partial<Record<SectionId, SectionData>>;
    remote: Partial<Record<SectionId, SectionData>>;
    ancestor: Partial<Record<SectionId, SectionData>>;
    /** 本机侧被单分区字节闸门剔除的条目数（按分区）—— 合并预览的「本机 N 个没入包」只有这份来源。 */
    dropped: Partial<Record<SectionId, number>>;
  } | null = null;
  /** issue #132：跟随远端删除插件（缺省 false） */
  private readonly deletePlugins: boolean;
  private readonly installPlugins: boolean;
  private readonly pluginDataInclude: readonly string[] | undefined;
  private readonly pluginAssetsInclude: readonly string[] | undefined;
  private readonly customDataInclude: readonly string[] | undefined;
  /** 本插件自己的包名（永不跟随删除；'' = 不设防） */
  private readonly selfPluginName: string;
  /** I 项：单轮自动同步作用域内的本地导出缓存（null = 停用，外部手动 API 不走缓存）。 */
  private roundExportCache: RoundExportCache | null = null;
  /** 最近一次基线记下时用的 sessions 导出参数（AUD-E2）：比对必须同参，否则受限推送后永远「有改动」。 */
  private baselineSessions: SessionsExportOption | undefined = undefined;

  /** I 项：在给定单轮缓存作用域内执行 `fn`（自动清理）。 */
  async withRoundExportCache<T>(fn: () => Promise<T>, cache = new RoundExportCache()): Promise<T> {
    const prev = this.roundExportCache;
    this.roundExportCache = cache;
    try { return await fn(); } finally { this.roundExportCache = prev; }
  }

  /**
   * 分区导出编排（六处接入的唯一入口）：伴随分区白名单、缓存口径、sessions 同源纪律都在
   * `section-export.ts` 里只有一份实现，引擎这里只把当下环境交出去（每次现取，不吃旧状态）。
   */
  private sectionExport(): SectionExporter {
    return new SectionExporter({
      ctx: this.ctx,
      adapters: this.adapters,
      scanner: this.scanner,
      cache: this.roundExportCache,
      msg: this.msg,
      ...(this.pluginDataInclude === undefined ? {} : { pluginDataInclude: this.pluginDataInclude }),
      ...(this.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: this.pluginAssetsInclude }),
      ...(this.customDataInclude === undefined ? {} : { customDataInclude: this.customDataInclude }),
    });
  }

  constructor(opts: SyncEngineOptions) {
    if (opts.ctx === null || typeof opts.ctx !== 'object') throw new Error(zhMsg('sync.missingCtx'));
    if (opts.transport === null || typeof opts.transport !== 'object'
      || typeof opts.transport.upload !== 'function' || typeof opts.transport.list !== 'function'
      || typeof opts.transport.download !== 'function' || typeof opts.transport.delete !== 'function') {
      throw new Error(zhMsg('sync.missingTransport'));
    }
    if (typeof opts.stateDir !== 'string' || opts.stateDir.length === 0) {
      throw new Error(zhMsg('sync.missingStateDir'));
    }
    this.ctx = opts.ctx;
    this.transport = opts.transport;
    this.stateDir = opts.stateDir;
    this.adapters = opts.adapters ?? createAdapters();
    this.scanner = opts.scanner ?? defaultSecretScanner();
    this.importer = opts.importer;
    this.now = opts.now ?? (() => new Date());
    this.snapshotIdFn = opts.snapshotId ?? (() => `sync-${crypto.randomUUID()}`);
    this.transportRef = opts.transportRef ?? '';
    this.localSnapshotsDir = opts.localSnapshotsDir;
    this.rollbackSnapshotsDir = opts.rollbackSnapshotsDir ?? path.join(opts.stateDir, 'snapshots');
    this.zipDir = opts.zipDir ?? os.tmpdir();
    this.exporterVersion = opts.exporterVersion ?? '0.1.0';
    this.fsx = opts.fsx ?? createSnapshotFs();
    this.msg = opts.msg ?? msgOf(opts.ctx);
    this.sections = opts.sections !== undefined && opts.sections.length > 0 ? [...opts.sections] : undefined;
    // 归一：只有注册表声明的「可选分区」能被放行 —— 调用方传错 id 不会凭空解锁别的分区
    this.optInSections = new Set(
      (opts.optInSections ?? []).filter((id) => OPT_IN_SYNC_SECTIONS.includes(id)),
    );
    this.retentionPolicyProvider = opts.retentionPolicy ?? (() => DEFAULT_RETENTION_POLICY);
    this.deletePlugins = opts.deletePlugins === true;
    // issue #152：缺省**开**（`!== false`）—— 延续改造前的行为；与上一行方向相反是刻意的，不合并成助手。
    this.installPlugins = opts.installPlugins !== false;
    this.pluginDataInclude = opts.pluginDataInclude === undefined ? undefined : [...opts.pluginDataInclude];
    this.pluginAssetsInclude = opts.pluginAssetsInclude === undefined ? undefined : [...opts.pluginAssetsInclude];
    this.customDataInclude = opts.customDataInclude === undefined ? undefined : [...opts.customDataInclude];
    this.selfPluginName = opts.selfPluginName ?? '';
  }

  /** 删除计划（预览与执行共用同一份判据；本机清单读不到 → undefined = 本轮不判也不删）。 */
  private async pluginRemovalPlan(): Promise<PluginRemovalPlan | undefined> {
    const inputs = this.lastMergeInputs;
    if (inputs === null) return undefined;
    let installed;
    try {
      installed = await this.ctx.plugins.listInstalled();
    } catch {
      return undefined; // 读不到本机清单 = 无法证明「本机装着」→ 一个都不删（绝不盲删）
    }
    return pluginRemovalPlanOf({
      ancestor: inputs.ancestor['plugins'],
      remote: inputs.remote['plugins'],
      installed,
      enabled: this.deletePlugins,
      selfName: this.selfPluginName,
    });
  }

  /** 同步只做 portable 分区（deviceSpecific/platformSpecific 永不参与）。
   *  构造注入 sections（同步范围）时再按注入范围过滤 —— 自动同步等后台流程
   *  merge/apply/push 全链路复用用户选择；手动请求仍可用 push(opts.sections) 覆盖。 */
  private portableAdapters(): ConfigAdapter[] {
    const portable = this.adapters.filter((a) => a.portability === 'portable');
    if (this.sections === undefined) return portable;
    const wanted = new Set(this.sections);
    return portable.filter((a) => wanted.has(a.id));
  }

  /**
   * 拉取/合并侧的分区范围 id 集合：portable（受注入的同步范围约束）
   * + **本次显式放行**的可选分区（optInSections）。
   *
   * 为什么单独一个助手：pull/preview/merge 都要把「远端快照里的哪些分区转进临时 ZIP」，
   * 三处必须同一口径；散开写 `portableAdapters().map(...)` 迟早漏掉一处（漏掉的表现是
   * 「推上去了、拉下来静默没有」）。
   */
  private pullSectionIds(): Set<SectionId> {
    return new Set(this.candidateAdapters().map((a) => a.id));
  }

  /**
   * 会进载荷的分区 adapter = portable（受注入范围约束）+ 本次放行的可选分区。
   * 「哪些分区算数」只留这一处：hasLocalChanges / pullSectionIds / pushTargets 三处各写一份候选集合时，
   * 漏掉一处就出现「推上去了、拉下来静默没有」或「有改动却判成无变化」（#146 的候选面纪律）。
   */
  private candidateAdapters(): ConfigAdapter[] {
    // 键盘入口：D1 —— 「会进载荷的分区」必须经 `withCompanions` 派生（sessions ⇒ attachments），
    // 否则 hasLocalChanges / pullSectionIds / pull / preview / merge 会各自漏掉伴随分区（六处接入之一）。
    const base = [...this.portableAdapters(), ...this.optInAdapters()];
    if (base.length === 0) return base;
    const byId = new Map(this.adapters.map((a) => [a.id, a] as const));
    const out: ConfigAdapter[] = [];
    const seen = new Set<SectionId>();
    for (const id of withCompanions(base.map((a) => a.id))) {
      const adapter = byId.get(id);
      if (adapter === undefined || seen.has(id)) continue;
      seen.add(id);
      out.push(adapter);
    }
    return out;
  }

  /** 本次显式放行的「可选分区」adapter（空集 = 一个都不放行；顺序跟随 adapters） */
  private optInAdapters(): ConfigAdapter[] {
    if (this.optInSections.size === 0) return [];
    return this.adapters.filter((a) => this.optInSections.has(a.id));
  }

  /** 崩溃残留收敛的唯一转调（实现全在 `apply-accounting.ts`；`dryRun` = preview/merge 的零写入路径）。 */
  private convergeResidue(dryRun: boolean): Promise<ApplyingConvergence> {
    return convergeApplyingResidue({ stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, () => loadSyncState(this.stateDir, this.fsx, this.msg), { dryRun, exportApplied: (ids) => this.exportAppliedSections(ids) });
  }

  /**
   * push 候选 adapter：缺省 = portable 全量 + 放行的可选分区；显式 sections 只取命中项，非 portable 警告跳过。
   * issue #146 的「扣下」判定一并解完（`push-skip.ts`）⇒ 过滤只有一处，push 与 previewPush 必然同口径。
   */
  private async pushTargets(
    opts: SyncPushOptions, warnings: string[], load: () => Promise<SyncState>, dryRun: boolean,
  ): Promise<PushTargets & { stateReadFailed: boolean }> {
    const residue = await this.convergeResidue(dryRun);
    if (residue.warning !== undefined) warnings.push(residue.warning);
    // 收敛结果（dryRun 下是「将会是」）就是扣下判定的输入：按旧盘面会把已丢弃的残留继续扣住（A-2）
    const held = await resolveHeldSections(opts, load, residue.state);
    // D1 第二处接入：允许集合与派生同源 —— 伴随分区只能从 `companions` 进来（既不在 portable
    // 也不在 optIn 里），显式 sections 里的伴随 id 由 `resolvePushTargets` 剔除后重新派生。
    const resolved = resolvePushTargets(
      this.portableAdapters(), this.optInAdapters(), opts.sections, held,
      (id) => { warnings.push(this.msg('sync.skipNonPortable', { section: id })); },
      this.sectionExport().companions(),
    );
    return { ...resolved, stateReadFailed: held.stateReadFailed || residue.stateReadFailed === true }; // ADV-5 / B-1：读失败只回传事实，文案在 push-skip.ts
  }

  /** 结构性断言：凭据/秘密分区绝不进入同步载荷（双保险，portable 过滤之上） */
  private assertNoForbiddenSections(sections: Record<string, unknown>): void {
    for (const sid of FORBIDDEN_SECTIONS) {
      if (sid in sections) {
        throw new Error(this.msg('sync.denySensitiveSection', { section: sid }));
      }
    }
  }

  /**
   * 快照读取准备（download 后、使用前）：
   * - 加密快照（manifest.encrypted）→ 用 password 解密回明文 sections（原地替换）；
   *   无密码 → 明确报错（自动同步等无密码场景在调用方先行跳过）。
   * - 普通快照声明 containsSecrets=true → 拒绝（同步通道永不携带秘密，防御篡改/旧坏数据）。
   * 密码仅本次调用内存使用，绝不落盘/落日志。
   */
  private async prepareSnapshot(snapshot: SyncSnapshot, password?: string): Promise<void> {
    if (snapshot.manifest.encrypted) {
      if (password === undefined || password === '') {
        throw new Error(this.msg('sync.encryptedNeedsPassword', { id: snapshot.id }));
      }
      if (!isEncryptedSections(snapshot.sections)) {
        throw new Error(this.msg('sync.encryptedNeedsPassword', { id: snapshot.id }));
      }
      const decrypted = await decryptSectionsPayload(snapshot.sections.encrypted, password);
      snapshot.sections = decrypted;
      return;
    }
    if (snapshot.manifest.containsSecrets) {
      throw new Error(this.msg('sync.remoteContainsSecrets', { id: snapshot.id }));
    }
    // issue #38 双保险：凭据载荷只允许存在于加密快照。未加密快照携带凭据载荷 = 与
    // 「明文快照携带秘密」同类（防御篡改/旧坏数据），一律拒绝，绝不尝试解密后静默使用。
    if (snapshot.credentials !== undefined) {
      throw new Error(this.msg('sync.remoteContainsSecrets', { id: snapshot.id }));
    }
  }

  /* ------------------------------------------------ issue #38：凭据载荷（导出密钥） */

  /**
   * push 侧凭据载荷：includeSecrets=true 时读取 `$DSH_HOME/.credentials.yaml` 原文并加密。
   * 读不到 / 解析不出任何凭据 → 返回 undefined 并**告警**（不阻断推送：其余配置照常同步，
   * 但用户必须能看见「勾了导出密钥却没导出任何值」，而不是静默成功）。
   */
  private async buildCredentialsPayload(
    password: string,
    warnings: string[],
  ): Promise<EncryptedCredentials | undefined> {
    const credentialsFile = path.join(this.ctx.homeDir, '.credentials.yaml');
    let plaintext: string;
    try {
      plaintext = Buffer.from(await this.ctx.fs.readFile(credentialsFile)).toString('utf8');
    } catch (err) {
      warnings.push(this.msg('sync.credentialsReadFailed', { reason: err instanceof Error ? err.message : String(err) }));
      return undefined;
    }
    if (credentialsMapFromYaml(plaintext).size === 0) {
      warnings.push(this.msg('sync.credentialsEmpty'));
      return undefined;
    }
    return await encryptCredentialsPayload(plaintext, password);
  }

  /**
   * pull/preview 侧凭据载荷解密：快照携带凭据载荷时用同一次调用的密码解开为
   * `Map<ref, value>`（与宿主导入路径 tryDecryptCredentials 同口径）。无载荷 → undefined。
   * 值仅在内存流转：绝不落盘、绝不进日志/报告/响应体。
   */
  private async decryptSnapshotCredentials(
    snapshot: SyncSnapshot,
    password?: string,
  ): Promise<Map<string, string> | undefined> {
    const payload = snapshot.credentials;
    if (payload === undefined) return undefined;
    if (password === undefined || password === '') {
      throw new Error(this.msg('sync.credentialsNeedPassword', { id: snapshot.id }));
    }
    return credentialsMapFromYaml(await decryptCredentialsPayload(payload, password));
  }

  /** 凭据计划项补录（实现下沉至 credential-plan.ts，口径与安全不变量见该模块注释）。 */
  private async appendCredentialPlanItems(plan: ImportPlan, credentials: Map<string, string> | undefined): Promise<void> {
    await appendCredentialPlanItemsAt({ ctx: this.ctx, msg: this.msg, plan, credentials });
  }

  /**
   * push：导出 portable 分区 → 组装快照 → 本地散文件副本 → transport.upload → 更新 sync-state。
   * 单项分区导出失败只告警跳过（§34.17），全部失败才整体失败；includeSecrets ⇒ encrypt（密码仅内存）。
   * opts：sections = 仅同步这些分区（缺省全部 portable）、encrypt/password/includeSecrets。前置：
   * **远端已被其它设备推进时默认拒绝写入**（见 assertRemoteNotAdvanced）—— 它在导出之前执行，
   * 因为「本机这一版要不要推」由远端状态决定，先别做无谓导出（plugins 还会 npm pack）。
   */
  async push(opts: SyncPushOptions = {}): Promise<SyncPushReport> {
    const warnings: string[] = [];
    let adopted: string | undefined; // 0.4.1：本次推送前收养的「本机自己推的」远端快照（非空 ⇒ 上次推送被打断过；字段说明见 SyncPushReport.adoptedBase）
    const includeSecrets = opts.includeSecrets ?? false;
    const encrypt = opts.encrypt ?? false;
    // 安全不变量：导出密钥必须加密；加密必须给密码（密码绝不落盘）
    if (includeSecrets && !encrypt) {
      throw new Error(this.msg('sync.includeSecretsRequiresEncryption'));
    }
    if (encrypt && (opts.password === undefined || opts.password === '')) {
      throw new Error(this.msg('sync.encryptRequiresPassword'));
    }
    const loadState = memoAsync(() => loadSyncState(this.stateDir, this.fsx, this.msg));
    const { targets, held, heldConflicted, heldUnlanded, stateReadFailed } = await this.pushTargets(opts, warnings, loadState, false);
    if (stateReadFailed) return pushStateReadFailure(this.msg); // ADV-5：结构化失败，零远端写入（与 previewPush 同码同文案）
    // SYN-02：本轮只列一次远端 index（推进检测 + 继承会话删除墓碑共用；墓碑累积在最新快照里）
    const remoteIndex = await listRemoteSnapshotIndex(this.transport);
    const remoteTombstones = remoteIndex.reason === undefined ? remoteTombstonesOf(remoteIndex.metas) : [];
    const latestMeta = remoteIndex.reason === undefined ? remoteIndex.metas[remoteIndex.metas.length - 1] : undefined;
    const stateBefore = await loadState();
    let carryOverFromRemoteId: string | null = null;
    let precheckConflicted = false;
    // 远端推进检测（判据与 0.4.1 自愈收养在 push-precheck.ts）：冲突时不抛错/不 upload/不记基线/不改 state；
    // G 项：显式 skipSections + 待裁决扣下分区 + 该快照已进 pendingMerge.remoteSnapshotId ⇒ 允许局部推送。
    if (opts.force !== true) {
      const pre = await resolvePushBase({
        stateDir: this.stateDir, fsx: this.fsx, localSnapshotsDir: this.localSnapshotsDir,
        index: remoteIndex, transport: { type: this.transport.type, ref: this.transportRef },
        msg: this.msg, warnings,
      });
      if (pre.ok) adopted = pre.adopted;
      else {
        // issue #155 AUD-S3-1：隔离只认冲突类 held；判据在 push-skip（预览吃同一份，否则预览说拦实推放行）
        precheckConflicted = true;
        const isolating = conflictsIntoIsolatingRound({
          precheckConflicted, narrowed: opts.skipSections !== undefined, encrypted: encrypt,
          heldConflicted, latestMeta, pendingMergeRemoteId: stateBefore.pendingMerge?.remoteSnapshotId,
        });
        if (!isolating || latestMeta === undefined) return { ok: false, snapshotId: '', sections: [], warnings, conflict: true, message: pre.message };
        carryOverFromRemoteId = latestMeta.id;
      }
    }
    // 同理：即使 lastSnapshotId 已推进到最新混合快照，若远端仍带着被扣下的另一设备变更，仍须沿用远端被扣分区。判据收敛在 push-skip 的一份实现里（#158），previewPush 也吃它，否则「预览说拦、实推放行」(#146 翻版)。
    if (carryOverFromRemoteId === null && opts.force !== true) {
      carryOverFromRemoteId = remoteCarryOverSnapshotId({ narrowed: opts.skipSections !== undefined, heldConflicted, encrypted: encrypt, latestMeta, baseline: stateBefore.sections }) ?? null;
    }
    // issue #155/#146：整轮扣下必须说清原因，且按来源分派（审计 AUD-S3R2-4/-5）—— 分派规则在 push-skip.ts 里只有一份。
    if (targets.length === 0 && held.length > 0) {
      const reason = explainFullyHeld(held, heldConflicted, heldUnlanded, HELD_REASON_KEYS.push, this.msg);
      return { ok: true, snapshotId: '', sections: [], warnings: [...warnings, ...reason.warnings], message: reason.message, skipped: reason.skipped };
    }
    // issue #155 AUD-S3-1④ / ADV-15：快照只装 targets ⇒ 远端带着未落地分区时上传会抹掉远端那份 —— 有明文副本可沿用的不再整轮拒绝（见下方 preserve），沿不了的才拒。
    const unlandedGuard = remoteDropGuard({ reason: 'unlanded', blocked: heldUnlanded, remoteHashes: latestMeta?.sections ?? {}, baseline: stateBefore.sections, latestMeta, msg: this.msg });
    // issue #158：拦之前先看两个出口 —— force 与沿用（守卫照旧求值，`soft` 还要拿去 preserve）。
    if (unlandedGuard.message !== undefined && !unlandedGuardExempt({ force: opts.force, carriedOver: carryOverFromRemoteId !== null })) {
      // ADV-15/ADV-16 文件头第 ② 条：远端清单写着有、却取不到明文（加密 / 密文载荷 / 清单被抹）⇒ 沿不了 ⇒ 整轮拒绝。
      // 这一档不得并入「按设计扣下」的 ok:true：那会让一份少了它的快照落进远端历史，事后又无从自证。
      // 形态与导出失败那一档对齐（ok:false + conflict + 零远端写入 + 基线不动）。
      if (unlandedGuard.unreadable.length > 0) {
        return { ok: false, snapshotId: '', sections: [], warnings, conflict: true, message: unlandedGuard.message };
      }
      // 按设计扣下（同类 all-unlanded）：ok:true + snapshotId:'' 是仓库口径，也让手动推送走终局回执而非「推送失败」
      return { ok: true, snapshotId: '', sections: [], warnings, message: unlandedGuard.message, skipped: 'unlanded-dropped' };
    }
    // 只有真的丢弃了才有损失可报（隔离轮里这些分区是被沿用上行的，写「丢弃」就是谎报）。
    if (unlandedGuard.message !== undefined && carryOverFromRemoteId === null) warnings.push(this.msg('sync.pushForceDroppedUnlanded', { sections: unlandedGuard.hard.join(', ') }));
    // D1/D2 第三处接入：伴随分区排在来源之后、sessions 产物顺着参数传下去（编排在 `section-export.ts`）
    const { sections: plainSections, warnings: exportWarnings, failed, fileSectionRedactions } = await this.sectionExport()
      .pushSections(targets, {
        includeSecrets,
        sessions: opts.sessions,
        ...(opts.pluginDataInclude === undefined ? {} : { pluginDataInclude: opts.pluginDataInclude }),
        ...(opts.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: opts.pluginAssetsInclude }),
        ...(opts.customDataInclude === undefined ? {} : { customDataInclude: opts.customDataInclude }),
      });
    warnings.push(...exportWarnings);
    // ADV-12 / ADV-16：导出失败 ≠ 分区没了 ⇒ 远端带着它时沿用远端副本（计划 §11），沿不了才整轮拒绝。ADV-14：走隔离时不拦 —— buildConflictIsolatedSnapshot 已沿用该分区。
    const exportGuard = carryOverFromRemoteId === null ? remoteDropGuard({ reason: 'export-failed', blocked: failed, remoteHashes: latestMeta?.sections ?? {}, baseline: stateBefore.sections, latestMeta, msg: this.msg }) : undefined;
    if (exportGuard?.message !== undefined) return { ok: false, snapshotId: '', sections: [], warnings, message: exportGuard.message };

    if (Object.keys(plainSections).length === 0) return { ok: false, snapshotId: '', sections: [], warnings, message: this.msg('sync.noPortableSections') };
    this.assertNoForbiddenSections(plainSections as Record<string, unknown>);
    this.baselineSessions = opts.sessions; // AUD-E2：基线口径随载荷走，比对时同参

    let pushedLocalSections: Partial<Record<SectionId, SectionData>> = plainSections;
    let snapshotPlainSections: Partial<Record<SectionId, SectionData>> = plainSections;
    let ancestorRecordSections: Partial<Record<SectionId, SectionData>> | undefined;
    if (carryOverFromRemoteId !== null) {
      if (!hasLocalDirtyTarget(plainSections, stateBefore.sections)) {
        // 进到这里必有冲突类 held（canIsolate / carryOver 的前置）⇒ 文案只列冲突类，别把 unlanded 说成待裁决。
        const message = this.msg('sync.pushSkipConflicted', { sections: heldConflicted.join(', ') });
        return { ok: true, snapshotId: '', sections: [], warnings: [...warnings, message], message, skipped: 'all-conflicted' };
      }
      const remoteSnap = this.lastMergedRemoteSnapshot?.id === carryOverFromRemoteId
        ? this.lastMergedRemoteSnapshot
        : await this.transport.download(carryOverFromRemoteId);
      const prevAncestor = stateBefore.ancestorId !== undefined && stateBefore.ancestorId !== '' && this.localSnapshotsDir !== undefined
        ? await tryLoadAncestor(this.localSnapshotsDir, stateBefore.ancestorId, this.fsx)
        : undefined;
      const isolated = buildConflictIsolatedSnapshot({ held: heldConflicted, plainSections, stateBefore, remoteSnap, prevAncestor });
      if (!isolated.ok) {
        return {
          ok: false, snapshotId: '', sections: [], warnings, conflict: true,
          message: this.msg('sync.pushRemoteAdvanced', { remote: carryOverFromRemoteId, base: stateBefore.lastSnapshotId }),
        };
      }
      pushedLocalSections = isolated.pushedSections;
      snapshotPlainSections = isolated.snapshotSections;
      ancestorRecordSections = isolated.ancestorSections;
    }

    // ADV-15/ADV-16（计划 §11）：held ∪ failed 且远端带着明文副本 ⇒ 沿用远端副本（isolated 之后、加密与 upload 之前；至多 1 次 download，上一轮 merge 的同一份直接复用）。基线不动、不进 pushedSections。
    const preserve = await preserveRemoteSections({
      snapshotSections: snapshotPlainSections, candidates: [...heldUnlanded, ...failed], blocked: [...held, ...failed], guarded: [...unlandedGuard.soft, ...(exportGuard?.soft ?? [])], latestMeta,
      cached: this.lastMergedRemoteSnapshot, narrowed: opts.sections !== undefined, download: (id) => this.transport.download(id), msg: this.msg,
    });
    if (preserve.message !== undefined) return { ok: false, snapshotId: '', sections: [], warnings, conflict: true, message: preserve.message };
    snapshotPlainSections = preserve.sections; warnings.push(...preserve.warnings);
    // ADV-18/ADV-20（复验纵深项）：载荷里的 sessions 不是本机导出 ⇒ 台账扣下（见下方 ledger）；force 覆盖清单不可见的远端时明说风险
    const structural = pushStructuralFacts({ snapshotSections: snapshotPlainSections, localSections: pushedLocalSections, force: opts.force === true, latestMeta, msg: this.msg });
    warnings.push(...structural.warnings);

    // 加密：整个明文 sections 载荷加密为密文（manifest 只存非秘密参数）
    let sections: SyncSnapshot['sections'] = snapshotPlainSections;
    const encrypted = encrypt;
    if (encrypt) {
      sections = await encryptSectionsPayload(snapshotPlainSections, opts.password!);
    }
    // issue #38：勾选导出密钥 ⇒ .credentials.yaml 加密为独立载荷上行（includeSecrets ⇒ encrypt，恒密文；读不到只告警）
    const credentials = includeSecrets
      ? await this.buildCredentialsPayload(opts.password!, warnings)
      : undefined;

    // P1-5 + SYN-02：本机墓碑（上次推过、本机已删）叠加上远端继承的墓碑 ——
    // 不继承的话「A 删 → B 推」会漏掉墓碑，C 带旧快照就能把已删会话复活（删除只在本机传播）。
    const pushedSections = Object.keys(pushedLocalSections) as SectionId[];
    const snapshotSectionIds = Object.keys(snapshotPlainSections) as SectionId[];
    const bookkeeping = await this.computeSessionBookkeeping(targets, snapshotPlainSections, remoteTombstones);
    // ADV-18：载荷带着外来的 sessions 副本（隔离路径带远端新版）⇒ 台账与墓碑**整体扣下**，只按本机口径推进
    const ledger = sessionLedgerFacts({ ...bookkeeping, foreignSessions: structural.foreignSessions, msg: this.msg });
    const sessionBookkeeping = ledger.sessionBookkeeping; warnings.push(...ledger.warnings);

    // issue #146：待裁决只剔除**真正推上去**的分区（导出失败/不在候选里的分区一律保留）。
    const pendingAfterPush = await pendingMergeAfterPush(loadState, pushedSections);
    // issue #140：内容没变就不新建快照（不 upload/不建目录），只收养远端最新指针；判据只在 content-diff.ts。
    // - force:true = 明确要求「一样也新建」⇒ 跳过；加密快照 sections 恒空 ⇒ unknown ⇒ 维持既有行为；
    // - 本轮新发现会话墓碑时不跳过：墓碑只随新快照 manifest 传播，跳过等于丢掉删除。
    if (!encrypted && opts.force !== true && bookkeeping.deletedNow.length === 0) {
      const latest = remoteIndex.metas[remoteIndex.metas.length - 1];
      const diff = diffSnapshotContent(latest, undefined, hashSections(snapshotPlainSections));
      if (diff.reason === 'same-content' && latest !== undefined) {
        await this.recordBaseline(latest.id, pushedLocalSections, this.now().toISOString(), {
          remoteSnapshotId: latest.id,
          // P2：本轮内容已被远端收下 ⇒ 待裁决已有结论；但 issue #146 被扣下的分区仍待裁决，绝不一起清掉。
          pendingMerge: pendingAfterPush,
          // G-44：远端观测必须是**远端快照自己**的 sections，绝不由 state.sections 反推
          remoteSections: latest.sections,
          ...(ancestorRecordSections !== undefined ? { ancestorSections: ancestorRecordSections } : {}),
          ...sessionBookkeeping,
        });
        return {
          ok: true, snapshotId: latest.id, sections: pushedSections, warnings, skipped: 'unchanged', adoptedSnapshotId: latest.id,
          // 0.4.1 的基线收养是独立事实：本轮可能刚收养了「本机上次被打断的推送」，紧接着又判定内容一致 —— 两件事都要如实回报（否则面板看不到基线自己动过）。
          ...(adopted !== undefined ? { adoptedBase: adopted } : {}), ...preserve.report,
        };
      }
    }

    // ⑥ 设备身份（cloud-sync 借鉴项 ⑥）：首次生成后持久化在 sync-state.json（已有则纯读），随 manifest 上行 → 别的设备在历史列表里能看到「这份快照是哪台机器推的」。
    const device = await resolveDeviceIdentity(this.stateDir, os.hostname(), this.fsx, this.msg);

    const nowIso = this.now().toISOString();
    const id = opts.snapshotId ?? this.snapshotIdFn();
    const snapshot: SyncSnapshot = {
      id,
      createdAt: nowIso,
      manifest: {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        dshVersion: this.ctx.dshVersion,
        platform: this.ctx.platform as Platform,
        sectionIds: snapshotSectionIds,
        containsSecrets: includeSecrets,
        // 记录触发通道（git/webdav），供同步历史展示「由哪个通道触发」
        transport: this.transport.type,
        // issue #45：记录导出机 DSH home → 跨机拉取时由 Importer 自动重定基
        // （工作区 path + 会话首帧 cwd 一并改写；缺字段的旧快照不猜，行为不变）
        ...(this.ctx.homeDir !== '' ? { sourceHome: this.ctx.homeDir } : {}),
        // P1-5：累积墓碑随每份快照传播（拉取侧据此不让旧快照复活已删除的对话）；ADV-18：台账扣下时墓碑同扣
        ...(sessionBookkeeping.deletedSessions !== undefined && sessionBookkeeping.deletedSessions.length > 0 ? { deletedSessions: sessionBookkeeping.deletedSessions } : {}),
        // ⑥：产生该快照的设备身份（历史列表展示「哪台机器推的」；旧读侧忽略未知字段）
        deviceId: device.id,
        deviceName: device.name,
        ...(encrypted ? { encrypted: true } : {}),
        // issue #165：文件类分区被脱敏/排除的条目（只路径 + 动作 + 原因码，不含值）。
        // 加密快照不写：manifest 是明文，列文件名本身就会泄露「哪些文件带凭据」—— 加密通道整体加密，语义不变。
        ...(!encrypted && fileSectionRedactions.length > 0 ? { fileSectionRedactions } : {}),
      },
      sections,
      ...(credentials !== undefined ? { credentials } : {}),
    };

    // ① 本地散文件快照副本（审计；复用 t2 layout，不写 ZIP）。
    //    加密快照不写本地散文件副本（磁盘不落任何密文/明文载荷；远端已存密文）。
    if (this.localSnapshotsDir !== undefined && !encrypted) {
      await writeSnapshotToDir(snapshot, joinFs(this.localSnapshotsDir, id), this.fsx);
    }
    // ② 上传远端（传输通道负责散文件落盘 + 提交推送）
    await this.transport.upload(snapshot);
    // issue #141：git 的 latest/ 视图只由明文快照生成（密文无明文镜像）；显式告警，否则用户看到「push 成功但 latest/ 是旧内容」无从解释。
    if (encrypted && this.transport.type === 'git') warnings.push(this.msg('sync.latestSkippedEncrypted'));
    // ②·1 裁剪远端快照：保留最新 MAX_REMOTE_SNAPSHOTS 个（含刚 push 的）。
    //      删除失败只告警（进 warnings），不上抛 —— 不阻断 push 主流程。
    //      放在 upload 之后（保证新快照已推送成功）与 recordBaseline 之前（先管好远端再记基线）。
    await this.pruneRemoteSnapshots(id, warnings);
    // ③ 记录祖先基线：写 sync-state（lastSnapshotId + 每分区 hash/updatedAt + lastSyncAt + transport）+ 裁剪。
    //    基线 hash 用明文（hasLocalChanges 与本地明文可比）；加密快照不写明文祖先副本（密钥不落盘）。
    const nextPendingMerge = pendingAfterPush === null || pendingAfterPush === undefined
      ? pendingAfterPush
      : carryOverFromRemoteId !== null
        ? { ...pendingAfterPush, remoteSnapshotId: id }
        : pendingAfterPush;
    await this.recordBaseline(id, pushedLocalSections, nowIso, {
      // issue #107：加密快照也落**密文**祖先副本（密码只在本进程内存里用；磁盘上只有密文）。
      // 不落任何副本的旧行为会让每轮合并都缺共同祖先 → 三方退化成两方、整分区冲突，
      // 用户被迫反复人工裁决。明文通道不受影响（缺省走 writeAncestor 的明文散文件布局）。
      ...(encrypted ? { ancestorPassword: opts.password! } : {}),
      ...sessionBookkeeping,
      // issue #140：远端刚收下的就是这份完整快照 hash ⇒ 记录远端观测（下一次推送/拉取的内容判定起点）。
      // 加密快照的 sections 恒空 ⇒ 不写（指针一变就清空该字段，判定因此回落 id 比较）。
      ...(encrypted ? {} : { remoteSections: hashSections(snapshotPlainSections) }),
      ...(ancestorRecordSections !== undefined ? { ancestorSections: ancestorRecordSections } : {}),
      // P2：本机配置已经推成远端最新 ⇒ 之前的待裁决已被这次推送消解，不再挂着误导用户。
      // issue #146：被扣下的分区没推上去，它们的待裁决必须留下（只剔除已推分区）。
      pendingMerge: nextPendingMerge,
      // issue #168：本机刚推上去的那份清单也要记进本地祖先副本 —— 否则本机自己下一轮做
      // 三方合并/展示历史时，同样说不清「这些文件为什么是空的」。
      ...(snapshot.manifest.fileSectionRedactions !== undefined
        ? { fileSectionRedactions: snapshot.manifest.fileSectionRedactions }
        : {}),
    });

    return {
      ok: true,
      snapshotId: id,
      sections: pushedSections,
      warnings,
      ...(adopted !== undefined ? { adoptedBase: adopted } : {}), ...preserve.report,
    };
  }

  /**
   * P0-②：push 前只读预览「将推送什么」—— 零写入、零远端变更（崩溃残留只判定、不落盘）：
   *  - 导出目标 portable 分区（与 push 同口径：sections 过滤 + secret 剥离），逐分区标 changed；
   *  - 远端现有快照数（list 只读；首次推送 = 0）；加密快照不再比基线（密文不可比），只带计数。
   * 任何失败都不写任何内容；预览只是 push 的「确认前说明书」—— 全扣下时也必须把崩溃成因带出来。
   */
  async previewPush(opts: SyncPushOptions = {}): Promise<SyncPushPreview> {
    const warnings: string[] = [];
    const includeSecrets = opts.includeSecrets ?? false;
    const encrypted = opts.encrypt ?? false;
    if (includeSecrets && !encrypted) {
      throw new Error(this.msg('sync.includeSecretsRequiresEncryption'));
    }
    // issue #38：只读探测「本次是否真的会带上凭据」（不解密、不返回值，只看有没有可用凭据）
    let credentialsIncluded = false;
    if (includeSecrets) {
      try {
        const raw = Buffer.from(
          await this.ctx.fs.readFile(path.join(this.ctx.homeDir, '.credentials.yaml')),
        ).toString('utf8');
        credentialsIncluded = credentialsMapFromYaml(raw).size > 0;
      } catch {
        credentialsIncluded = false; // 读不到 = 不会带凭据；预览如实显示 false
      }
    }
    // 与 push 共用同一次状态读（memoAsync：只读一次 fs）—— 扣下集合与 dropped 守卫必须吃同一份 state。
    const loadState = memoAsync(() => loadSyncState(this.stateDir, this.fsx, this.msg));
    const { targets, held, heldConflicted, heldUnlanded, stateReadFailed } = await this.pushTargets(opts, warnings, loadState, true);
    if (stateReadFailed) return previewStateReadFailure(this.msg, { encrypted, credentialsIncluded }); // ADV-5：与 push 同码同文案
    const stateBefore = await loadState().catch(() => undefined);
    if (targets.length === 0) {
      // 全扣下：口径同 push（分派规则只有 push-skip.ts 一份）；`held` 为空 = 真没有可同步分区。
      if (held.length === 0) {
        return { ok: false, sections: [], remoteSnapshotCount: 0, encrypted, credentialsIncluded, message: this.msg('sync.noPortableSections') };
      }
      const reason = explainFullyHeld(held, heldConflicted, heldUnlanded, HELD_REASON_KEYS.preview, this.msg);
      return { ok: true, sections: [], remoteSnapshotCount: 0, encrypted, credentialsIncluded, skipped: reason.skipped, message: [...warnings, reason.message].join('; ') };
    }
    // 远端 index 必须在分派前取：dropped 守卫要和 push 同口径 —— 预览说「将推 N 个」而实推整轮拒绝，
    // 就是 push-skip.ts 的「预览必等于实际」被破坏（issue #146 复发；审计 AUD-S3R2-2）。
    const remoteIndex = await listRemoteSnapshotIndex(this.transport);
    const latestMeta = remoteIndex.reason === undefined ? remoteIndex.metas[remoteIndex.metas.length - 1] : undefined;
    // 与 push 同一处判据、同一套文案（AUD-S3-1④ / ADV-15）：远端有明文副本的分区改为沿用，沿不了的才拒。
    const unlandedGuard = remoteDropGuard({ reason: 'unlanded', blocked: heldUnlanded, remoteHashes: latestMeta?.sections ?? {}, baseline: stateBefore?.sections ?? {}, latestMeta, msg: this.msg });
    // issue #158：出口与 push 同口径（force / 隔离沿用）—— 预览说「会拦」而实推放行同样是谎报（#146）。
    // 预览只复刻「远端那份与基线分叉」这一个沿用来源：隔离轮那一路要求前置闸门报冲突，而预览不跑闸门。
    // 残留差异只落在「硬扣下 + 隔离轮」这一种局面（明文下能被沿用的分区不会硬扣，硬扣只剩被排除沿用的 sessions），
    // 判据写进 docs/evidence/sync-channel.md 的 #158 一节。
    const carriedOver = remoteCarryOverSnapshotId({ narrowed: opts.skipSections !== undefined, heldConflicted, encrypted, latestMeta, baseline: stateBefore?.sections ?? {} }) !== undefined;
    if (unlandedGuard.message !== undefined && !unlandedGuardExempt({ force: opts.force, carriedOver })) {
      return { ok: false, sections: [], remoteSnapshotCount: remoteIndex.metas.length, encrypted, credentialsIncluded, skipped: 'unlanded-dropped', message: unlandedGuard.message };
    }
    const plainSections: Partial<Record<SectionId, SectionData>> = {};
    /** ADV-3：导出失败的分区也要占一行（否则决策面上整行消失，用户看不出「它没被推」） */
    const failed = new Set<SectionId>();
    const counts: Partial<Record<SectionId, number>> = {};
    /** D4：逐分区体积 = 本趟真正入包的载荷字节（附件 = 白名单集合，不是整库） */
    const sizes: Partial<Record<SectionId, number>> = {};
    /** issue #91：本趟只读预览省掉了本地源打包 ⇒ 与基线不可比的分区（不可断言「无变化」） */
    const unpackedSections = new Set<SectionId>();
    // 与 push 同一条顺序纪律：伴随分区排在来源之后，sessions 产物只在循环内传递（不二次导出）
    const ordered = [...targets].sort(
      (a, b) => Number(isCompanionSection(a.id)) - Number(isCompanionSection(b.id)),
    );
    let sessionsExport: ExportSection | null = null;
    for (const adapter of ordered) {
      const exportOptions = {
        includeSecrets,
        // 与 push 同口径：显式勾选清单 > 「最新 N 个」上限；pluginData 走区域白名单
        ...SectionExporter.sectionOptions(adapter.id, opts.sessions, opts.pluginDataInclude ?? this.pluginDataInclude, opts.pluginAssetsInclude ?? this.pluginAssetsInclude, opts.customDataInclude ?? this.customDataInclude),
      };
      let section: ExportSection;
      try {
        // issue #91：**非文件类**走 adapter.preview()（预览须零进程副作用：plugins 的 export() 对每个
        // `link:`/`file:` 插件真跑 npm pack，真机 2 GB = 297 s 且占满全局写锁 ⇒ 其它写操作静默 423）。
        // 文件类**不能**走它：产物是无内容形态（data/contentHash 为空），既不能比基线也过不了脱敏断言 ⇒ 会谎报「都变了」。
        const summary = !isFileSection(adapter.id) && adapter.preview !== undefined
          ? await adapter.preview(this.ctx, exportOptions)
          : undefined;
        // D2/D4：文件类分区（含 attachments）走统一入口 ⇒ 附件预览吃的是**同一份**白名单
        section = summary?.section ?? await this.sectionExport()
          .forTarget(adapter, exportOptions, isCompanionSection(adapter.id) ? sessionsExport : undefined);
        if (summary !== undefined && previewCaliberDiffersFromExport(adapter.id, section.data as SectionData)) {
          unpackedSections.add(adapter.id);
        }
      } catch (err) {
        warnings.push(this.msg('sync.sectionFailed', { adapter: adapter.id, reason: err instanceof Error ? err.message : String(err) }));
        failed.add(adapter.id);
        continue;
      }
      if (adapter.id === 'sessions') sessionsExport = section;
      warnings.push(...section.warnings);
      const packaged = packageSectionData({
        adapter,
        data: section.data as SectionData,
        includeSecrets,
        scanner: this.scanner,
      });
      warnings.push(...fileSectionRedactionWarnings(this.msg, adapter.id, packaged.redactions));
      const data = packaged.data;
      plainSections[adapter.id] = data;
      counts[adapter.id] = section.counts ? Object.values(section.counts).reduce((a, b) => a + b, 0) : 0;
      // 载荷同源：传的就是上面刚脱敏的那一份（附件天然是白名单集合）
      sizes[adapter.id] = sectionPayloadBytes(adapter.id, data as SectionData);
    }
    if (Object.keys(plainSections).length === 0) return { ok: false, sections: [], remoteSnapshotCount: 0, encrypted, credentialsIncluded, message: failed.size > 0 ? [this.msg('sync.noPortableSections'), ...warnings].join('; ') : this.msg('sync.noPortableSections') };
    this.assertNoForbiddenSections(plainSections as Record<string, unknown>);

    // 基线对比（复用上面那次状态读）：条目是 {hash, updatedAt} 不是裸 hash —— 直接比对象会恒真、对每个分区都报有变化。
    const baselineHashes: Record<string, string> = {};
    for (const [sid, rec] of Object.entries(stateBefore?.sections ?? {})) {
      if (rec !== undefined && typeof rec.hash === 'string') baselineHashes[sid] = rec.hash;
    }
    if (unpackedSections.size > 0) {
      // 如实说明：本次预览没有为本地源插件执行 npm pack，故这些分区的基线比对不可得
      warnings.push(this.msg('sync.pushPreviewUnpackedLocalSources', { sections: [...unpackedSections].join(', ') }));
    }
    const sections: SyncPushPreviewSection[] = Object.keys(plainSections).map((sid) => {
      const id = sid as SectionId;
      // issue #91：只读预览省掉本地源打包 ⇒ 这些分区与基线不同口径，**绝不**据此断言「无变化」
      const changed = encrypted || unpackedSections.has(id) || baselineHashes[id] === undefined || baselineHashes[id] !== hashSection(plainSections[id] as SectionData);
      return { section: id, count: counts[id] ?? 0, changed, sizeBytes: sizes[id] ?? 0 };
    });
    // ADV-15/ADV-16（计划 §11）：heldUnlanded ∪ failed 里远端带明文副本的那些 ⇒ push 会沿用远端副本、行标 preserved（缺省 sizeBytes 保持 0）。
    const preservedSet = new Set<SectionId>([...heldUnlanded, ...failed].filter((sid) => preservableFromRemote(sid, latestMeta)));
    for (const id of failed) sections.push({ section: id, count: 0, changed: false, sizeBytes: 0, ...(preservedSet.has(id) ? { preserved: true } : {}) });
    for (const id of held) if (preservedSet.has(id) && !failed.has(id)) sections.push({ section: id, count: 0, changed: false, sizeBytes: 0, preserved: true });
    // opts.sections 显式窄化把远端分区挤出新快照 ⇒ 不沿用但必须报数（计划 §11.3）。只给结构化字段：预览面的文案归 UI（同一事实不在 message 里再说一遍），文本只随 push 报告的 warnings 走（非 GUI 调用者只看得到 warnings）。
    const droppedRemote = droppedRemoteSections({ remote: remoteSectionIds(latestMeta), payload: new Set(Object.keys(plainSections) as SectionId[]), preserved: [...preservedSet], blocked: new Set<SectionId>([...held, ...failed]), narrowed: opts.sections !== undefined });

    // 快照数直接用分派前那次 list（同一份远端视图；list 失败已在 listRemoteSnapshotIndex 里回落成空列表）。
    return { ok: true, sections, remoteSnapshotCount: remoteIndex.metas.length, encrypted, credentialsIncluded, ...(droppedRemote.length > 0 ? { droppedRemoteSections: droppedRemote } : {}), message: sectionWarningsText(warnings) };
  }

  /**
   * P1-5：会话删除墓碑簿记（只在**本次真的推送 sessions** 时才做，避免无谓的全树扫描）。
   *
   * `tracked=false` 的三种情形一律**不动既有记录**：没推 sessions / 适配器不支持全量枚举 /
   * 本机枚举失败或为空。用「读不到」覆盖成「全删了」会一次性标错几百条墓碑，绝不猜。
   */
  private async computeSessionBookkeeping(
    targets: readonly ConfigAdapter[],
    plainSections: Partial<Record<SectionId, SectionData>>,
    remoteTombstones: readonly string[] = [],
  ): Promise<SessionBookkeepingResult> {
    const sessions = targets.find((a) => a.id === 'sessions');
    if (sessions === undefined || sessions.listAllUnitIds === undefined) {
      return { tracked: false, sessionUnits: [], tombstones: [], deletedNow: [], inherited: 0 };
    }
    let localUnits: string[];
    try {
      localUnits = await sessions.listAllUnitIds(this.ctx);
    } catch {
      return { tracked: false, sessionUnits: [], tombstones: [], deletedNow: [], inherited: 0 };
    }
    if (localUnits.length === 0) {
      return { tracked: false, sessionUnits: [], tombstones: [], deletedNow: [], inherited: 0 };
    }
    const state = await loadSyncState(this.stateDir, this.fsx, this.msg);
    return {
      tracked: true,
      ...planSessionBookkeeping({
        previousUnits: state.sessionUnits ?? [],
        previousTombstones: state.deletedSessions ?? [],
        localUnits,
        exportedSessions: plainSections['sessions'],
        remoteTombstones,
      }),
    };
  }

  /**
   * 裁剪远端快照：调用 transport.list() 获取全部快照（按 createdAt 升序），
   * 按 retentionPolicyProvider() 给出的 GFS 策略（最近 N / 每月一份 / 每年一份）
   * 算出待清理的 id，逐个调用 transport.delete()。
   *
   * 与改造前的关系：缺省策略（keepLast=10，无分层）走 core 的 selectPruneCandidates 快速路径
   * → 与旧的「保留最新 10 个」**逐字等价**；用户启用分层后，远端保留不再绑死在
   * 「推了几次配置」上（早先同步的会话不会被后续 push 冲掉）。
   *
   * 两条硬保证：
   *  - **刚 push 的 pushedId 恒保留**（策略三层全关时也不删它，否则等于推完立刻删）；
   *  - 策略提供者抛错 → 回退缺省策略（保守多留）。
   *
   * 失败语义：list/delete 失败均只 push 进 warnings，不上抛 —— 裁剪是「尽力而为」的后台整理，
   * 绝不影响 push 主流程的成功与否（§34.17 分区级告警同款语义）。
   */
  private async pruneRemoteSnapshots(pushedId: string, warnings: string[]): Promise<void> {
    let metas: SyncSnapshotMeta[];
    try {
      metas = await this.transport.list();
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      warnings.push(this.msg('sync.pruneListFailed', { reason }));
      return;
    }
    const policy = await this.resolveRetentionPolicy();
    // selectPruneCandidates 作为缺省策略的快速路径 → 与改造前逐字等价（见 retention-policy.ts）
    const doomed = selectPruneCandidatesByPolicy(
      metas.map((m) => ({ id: m.id, createdAt: m.createdAt })),
      policy,
      selectPruneCandidates,
    );
    // 刚 push 的快照永不进删除集（防御性：策略三层全关时也保住它）
    const keep = new Set<string>([pushedId]);
    // SYN-04b：本轮 GC 是否已放弃 —— 每次 transport.delete() 内部会重跑一轮 blob GC，
    // 而放弃码是「本轮」的结论；同一次 push 里删 N 个快照会设置 N 次同一个原因，
    // 逐条报会把「一样的事实」刷 N 遍，所以本轮只报一次。
    const gcReported = { done: false };
    for (const m of metas) {
      if (doomed.includes(m.id) && !keep.has(m.id)) {
        try {
          await this.transport.delete(m.id);
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          warnings.push(this.msg('sync.pruneDeleteFailed', { id: m.id, reason }));
        }
        reportGcSkipOnce(this.transport, this.msg, warnings, gcReported);
      }
    }
  }

  /** 读取远端保留策略；提供者缺失/抛错 → 缺省策略（保守多留，绝不因读取失败误删）。 */
  private async resolveRetentionPolicy(): Promise<RetentionPolicy> {
    try {
      return await this.retentionPolicyProvider();
    } catch {
      return DEFAULT_RETENTION_POLICY;
    }
  }

  /**
   * pull：拉取远端最新（或指定）快照 → 过滤 portable 分区 → 转临时标准 ZIP → 复用 Importer 预览流程
   * （analyzeImport/createImportPlan）产出差异报告。绝不直接写配置、绝不执行导入；执行由上层确认后走
   * executeImportPlan。崩溃残留在这里也收敛（真写），成因并进 message（pull 没有 warnings 通道）。
   */
  async pull(opts: SyncPullOptions = {}): Promise<SyncPullReport> {
    if (!this.importer) {
      throw new Error(this.msg('sync.missingImporter'));
    }
    // A-1：pull 是默认路径（autosync 缺省关闭）—— 崩溃残留必须在这里收敛，成因随差异报告带出
    const residue = await this.convergeResidue(false);
    if (residue.stateReadFailed === true) return pullStateReadFailure(this.msg); // ADV2-B-1：零远端调用
    const residueNote = residue.warning === undefined ? '' : ' · ' + residue.warning;
    const metas = await this.transport.list();
    if (metas.length === 0) {
      return { ok: true, snapshotId: '', changes: [], needsReview: false, message: this.msg('sync.remoteEmpty') + residueNote };
    }
    const targetId = opts.snapshotId ?? metas[metas.length - 1]!.id; // list 按 createdAt 升序 → 最新
    const snapshot = await this.transport.download(targetId);
    // 加密快照 → 用密码解密回明文（无密码明确报错）；普通快照 → containsSecrets 拒绝
    await this.prepareSnapshot(snapshot, opts.password);
    // P1-5：按远端墓碑剔除已删除的会话（旧快照不复活）
    const tombstoned = stripTombstonedSessionsInPlace(snapshot);
    // issue #38：快照携带凭据载荷 → 解密出 ref→值（仅内存），供计划项与后续 apply 使用
    const credentials = await this.decryptSnapshotCredentials(snapshot, opts.password);

    const portableIds = this.pullSectionIds();
    const zipPath = await this.snapshotToZip(snapshot, portableIds);
    try {
      const analysis = await this.importer.analyzeImport(zipPath);
      const plan = await this.importer.createImportPlan(zipPath, {
        strategy: opts.strategy ?? 'merge',
        resolutions: {},
        // issue #45：自动重定基（导出机 home ≠ 本机）由 analyzer 依快照 manifest.sourceHome 生成，
        // 排在用户映射之前；同步链路此前恒传 [] → 跨机拉取的会话 cwd/工作区 path 不重定基。
        pathMappings: opts.pathMappings ?? [],
      });
      // 凭据迁移项（ref 名进计划/报告，值绝不进）
      await this.appendCredentialPlanItems(plan, credentials);
      const changes: PullChange[] = plan.items.map((i) => ({
        id: i.id,
        adapter: i.adapter,
        kind: i.kind,
        description: i.description,
        severity: i.severity,
      }));
      const needsReview = plan.items.some((i) =>
        i.kind === 'Conflict' || i.kind === 'MissingSecret' || i.kind === 'MissingDependency' || i.kind === 'Error')
        || analysis.pathIssues.length > 0;
      const baseMessage = changes.length === 0
        ? this.msg('sync.unchanged')
        : this.msg('sync.changesSummary', { compatibility: analysis.compatibility, count: String(changes.length) });
      // P1-5：墓碑剔除必须可见（绝不静默少带）
      const tombstoneNote = tombstoned.length === 0
        ? ''
        : ' · ' + this.msg('sync.sessionsTombstoned', { count: String(tombstoned.length) });
      // 分析期告警（会话格式不可读、包内会话缺工作区…）必须随差异报告一起可见 —— 这条链路只回一个
      // message，不并进来就是静默。
      const analysisNote = analysis.warnings.length === 0 ? '' : ' · ' + analysis.warnings.join(' · ');
      const message = baseMessage + tombstoneNote + analysisNote + residueNote;
      return { ok: analysis.valid, snapshotId: targetId, changes, needsReview, message };
    } finally {
      await fs.rm(path.dirname(zipPath), { recursive: true, force: true });
    }
  }

  /**
   * 把远端快照**落地成本机 ZIP**（供「拉取即导入」）。
   *
   * 与 `pull()` 的区别：pull 只做只读差异预览并在 finally 里删掉临时 ZIP；
   * 本方法把 ZIP 留在**调用方指定的目录**（由调用方负责清理），返回它的绝对路径。
   *
   * 三条边界：
   *  - **只读远端**：不改远端、不写 sync-state（同步基线只在 apply 之后才动）；
   *  - **加密快照仍要密码**：`prepareSnapshot` 会在缺密码时明确报错，绝不静默产出空包；
   *  - **墓碑剔除同样生效**：与 pull 一致，已删除的会话不随包复活。
   */
  async downloadSnapshot(opts: { snapshotId?: string; password?: string; dir: string; name?: string }): Promise<{ path: string; snapshotId: string; tombstonedSessions?: number }> {
    const metas = await this.transport.list()
    if (metas.length === 0) throw new Error(this.msg('sync.remoteEmpty'))
    const targetId = opts.snapshotId ?? metas[metas.length - 1]!.id
    const snapshot = await this.transport.download(targetId)
    await this.prepareSnapshot(snapshot, opts.password)
    // audit-sync sync-F6：剔除结果必须**可见**（与 pull/preview 同一口径）。
    // 此前返回值丢弃了它 —— 产物里少了哪些会话，调用方与用户都无从得知（绝不静默少带）。
    const tombstonedSessions = stripTombstonedSessionsInPlace(snapshot).length
    const portableIds = this.pullSectionIds()
    const zipPath = await this.snapshotToZip(snapshot, portableIds)
    // snapshotToZip 产出在临时目录；搬到调用方指定目录（同盘 rename，跨盘退化为复制）
    // name 由调用方给（产物库「下载」需要一个可辨识的文件名，而不是固定的 snapshot.zip）。
    // **只接受 basename 形态**：校验在宿主路由（isValidExportFileName 白名单），引擎侧只做拼接。
    const dest = path.join(opts.dir, opts.name ?? path.basename(zipPath))
    await fs.mkdir(opts.dir, { recursive: true })
    try {
      await fs.rename(zipPath, dest)
    } catch {
      await fs.copyFile(zipPath, dest)
      await fs.rm(path.dirname(zipPath), { recursive: true, force: true }).catch(() => undefined)
    }
    return { path: dest, snapshotId: targetId, ...(tombstonedSessions > 0 ? { tombstonedSessions } : {}) }
  }

  /**
   * 删除**远端**的一份快照（产物库「远端快照 → 删除」，不可恢复）。
   *
   * 三条边界：
   *  - **只动远端**：不写 sync-state、不碰本机配置 —— 本机的 `lastSnapshotId` 只是「上次共同祖先」
   *    的记录，远端少一份不会让本机配置变坏；若删掉的正是它，下一次 `hasNewRemoteSnapshot()`
   *    会把远端最新快照当作新的可拉项（远端为空时它返回 false，不会拿空列表去取快照）；
   *  - **与保留策略裁剪共用同一条 `transport.delete`**（两条通道的删除语义只有一份实现），
   *    区别只在「谁点名」：这里是用户显式指定的 id，pruneRemoteSnapshots 由 RetentionPolicy 挑；
   *  - **不存在视为成功**（SyncTransport 契约），所以重复点删除 / 已被裁剪掉都不会报错。
   *
   * F3：通道侧的 blob GC 可能「放弃本轮」（SYN-04：引用快照 404 / 读不出 ⇒ 证明不了没人引用）。
   * 放弃不是删除失败，但**必须可见**（否则孤儿 blob 无人知晓地一直堆）⇒ 放弃码用与 push 报告
   * 同一条 `gcSkipWarning` 渲染进返回体的 warnings。
   */
  async deleteSnapshot(id: string): Promise<DeleteSnapshotResult> {
    await this.transport.delete(id)
    // transport.delete 内部是 await 完 gcBlobStore 才返回的（两条通道同型），所以此时取到的是
    // **本次删除那一轮**的放弃码，而不是上一轮的残留。
    const code = this.lastGcSkipCode()
    return code === null ? { warnings: [] } : { warnings: [gcSkipWarning(this.msg, code)] }
  }

  /**
   * SYN-04b：通道最近一轮 GC 的放弃码（无则 null）。
   *
   * 保留为 public 只读出口（不删）：属本类已发布的可见 API，路由/诊断不跑删除流程也能读到通道能力；
   * 引擎内已由 deleteSnapshot 消费（放弃码 → warnings），不再是死方法。读不到（通道没这能力）= null。
   */
  lastGcSkipCode(): string | null {
    return readGcSkipCode(this.transport)
  }

  /** 列出远端已有快照（按 createdAt 升序）—— 供「选择历史快照」下拉。 */
  async listSnapshots(): Promise<SyncSnapshotMeta[]> {
    return this.transport.list();
  }

  /**
   * 列表时**读不出来/解析失败**的远端快照（issue #59）：通道实现可选暴露该诊断。
   *
   * 为什么要有：列表把坏快照跳过是必要防御（不能因为一条坏数据让整体失败），但**静默跳过**
   * 会让「push 报成功 + 远端列表为空」变成用户无从自查的矛盾状态。路由层把它随列表一起回传。
   */
  unreadableSnapshots(): readonly { file: string; reason: string }[] {
    const fn = (this.transport as unknown as { unreadableSnapshots?: readonly { file: string; reason: string }[] }).unreadableSnapshots;
    return Array.isArray(fn) ? fn : [];
  }

  /**
   * 远端是否出现比本地共同祖先更新的快照（§3.2「检测到远端新快照」）。
   * - 远端为空 → false（无物可拉）；
   * - 远端指针未知（lastSnapshotId=''：从未同步 / 远端 id 未知）且远端非空 → true（首次可拉）；
   * - 否则比较**内容**（issue #140）：远端最新快照实际携带的分区哈希 vs 上次记录的远端观测。
   *   只比 id 时，任何一次新推送（哪怕分区逐字相同）都会判成「有新生」，白跑 download + 合并。
   * - 两边任一观测缺失（加密快照 sections 恒空 / 旧 state 没记过观测）⇒ 回落 id 比较，
   *   绝不把「读不到」猜成「没变」（判据与回落规则只在 content-diff.ts）。
   * 只读远端列表（transport.list），不做下载/合并。
   *
   * 前提：lastSnapshotId 必须是**远端**快照 id（P0-7）。旧实现把本地生成的快照 id 也写进去，
   * 于是合并/应用之后这里恒为 true → 每轮白跑 list + download + merge。
   *
   * `listed` 可选：调用方本轮已经 list 过（如自动同步先查加密快照）时直接传进来，
   * 避免同一个回合对远端做两次 list —— 每条通道的 list 都是一次真实网络往返
   * （git 通道 = `pull --ff-only`，webdav 通道 = PROPFIND/GET）。
   */
  async hasNewRemoteSnapshot(listed?: readonly SyncSnapshotMeta[]): Promise<boolean> {
    const metas = listed ?? await this.transport.list();
    if (metas.length === 0) return false;
    const latest = metas[metas.length - 1]!; // list 按 createdAt 升序 → 最新在末
    const state = await loadSyncState(this.stateDir, this.fsx, this.msg);
    if (state.lastSnapshotId === '') return true;
    const diff = diffSnapshotContent(latest, state.lastRemoteSections);
    // unknown（加密快照 / 旧 state 没有远端观测）⇒ 只能比 id：这是「读不到」的唯一退路。
    if (diff.reason === 'unknown') return latest.id !== state.lastSnapshotId;
    return diff.changed;
  }

  /**
   * 连通性探针（cloud-sync 借鉴项 ②）：把当前通道的**只读**自检透出给宿主路由。
   *
   * 通道没实现 probe（如 git 通道按 fast-forward 语义自证）时**如实报不支持**，
   * 绝不返回「连接正常」—— 谎报成功比不支持更糟。
   */
  async probe(): Promise<SyncProbeResult> {
    const probe = this.transport.probe;
    if (typeof probe !== 'function') {
      // 带稳定错误码：路由/UI 据此把它当**能力边界**（中性提示）而不是「操作失败」
      throw new SyncTransportError(this.msg('sync.probeUnsupported'), { kind: 'client', retryable: false, code: PROBE_UNSUPPORTED_CODE });
    }
    return await probe.call(this.transport);
  }

  /**
   * 本地**会进载荷**的配置与上次基线相比是否有变化（§3.1，「看变化」）。
   * 判定集合 == 推送载荷集合（candidateAdapters），字节口径与载荷同源 —— 实现与理由见 local-changes.ts。
   */
  async hasLocalChanges(): Promise<boolean> {
    const state = await loadSyncState(this.stateDir, this.fsx, this.msg);
    const exporter = this.sectionExport(); // 同一实例：sessions 既当分区又当白名单来源，否则会导两遍（AUD-E1）
    const adapters = this.candidateAdapters();
    const withSessions = adapters.some((a) => a.id === 'sessions');
    return hasLocalSectionChanges({
      state,
      adapters,
      ctx: this.ctx,
      scanner: this.scanner,
      exportSection: (a) => exporter.forBaseline(a, this.baselineSessions, withSessions),
    });
  }

  /**
   * 一键同步预览：拉取远端（最新或指定历史快照）→ 转临时 ZIP → Importer 分析出计划。
   * 与 pull 的区别：临时 ZIP **不清理**（由调用方 / 会话持有，供 apply-items 复用），并返回完整 plan/analysis/snapshotId 供会话登记。
   * 调用方负责在会话消费或取消后清理 zipPath 所在目录。
   */
  async preview(opts: SyncPullOptions = {}): Promise<SyncPreviewResult> {
    if (!this.importer) {
      throw new Error(this.msg('sync.missingImporter'));
    }
    const metas = await this.transport.list();
    if (metas.length === 0) {
      return { ok: false, zipPath: '', plan: null, analysis: null, snapshotId: '', message: this.msg('sync.remoteEmpty'), reason: 'remote-empty' };
    }
    const targetId = opts.snapshotId ?? metas[metas.length - 1]!.id;
    const snapshot = await this.transport.download(targetId);
    // issue #107 补漏：解密**前**记下「远端快照本身是否加密」——apply-items 落地时据此决定
    // 共同基线的祖先副本落密文（有密码）还是不落（没密码），绝不因走了另一条路径就落明文。
    const encrypted = snapshot.manifest.encrypted === true;
    // 加密快照 → 用密码解密回明文（无密码明确报错）；普通快照 → containsSecrets 拒绝
    await this.prepareSnapshot(snapshot, opts.password);
    // P1-5：按远端墓碑剔除已删除的会话（旧快照不复活；一键同步复用本 plan）
    const tombstoned = stripTombstonedSessionsInPlace(snapshot);
    // issue #38：凭据载荷解密（仅内存；由调用方登记进同步会话，apply-items 时写回本机）
    const credentials = await this.decryptSnapshotCredentials(snapshot, opts.password);
    const portableIds = this.pullSectionIds();
    const zipPath = await this.snapshotToZip(snapshot, portableIds);
    const analysis = await this.importer.analyzeImport(zipPath);
    const plan = await this.importer.createImportPlan(zipPath, {
      strategy: opts.strategy ?? 'merge',
      resolutions: {},
      // issue #45：自动重定基 + 用户映射（与 pull 同口径；一键同步的 apply-items 复用本 plan）
      pathMappings: opts.pathMappings ?? [],
    });
    await this.appendCredentialPlanItems(plan, credentials);
    return {
      ok: analysis.valid, zipPath, plan, analysis, snapshotId: targetId, credentials, encrypted,
      message: tombstoned.length === 0
        ? undefined
        : this.msg('sync.sessionsTombstoned', { count: String(tombstoned.length) }),
    };
  }

  /**
   * 三方合并（不写本地配置、不执行导入）：local = 现场 export，remote = 下载的远端快照，ancestor = 本地
   * 祖先副本（缺失 → 两方合并，整分区 conflict 交用户裁决）。副作用只有进程内备忘（远端快照 id /
   * sourceHome / 用户映射 / 祖先可用性 / plan / 三方输入），供 previewMerge / applyMergePlan /
   * applyMergeResolutions 复用（同一次调用只下载一次远端）。崩溃残留只做**零写入**判定，成因走 warnings。
   */
  async merge(opts: { snapshotId?: string; password?: string; pathMappings?: PathMapping[] } = {}): Promise<MergePlanReport> {
    const residue = await this.convergeResidue(true);
    if (residue.stateReadFailed === true) return mergeStateReadFailure(this.msg); // ADV2-B-1：远端调用之前
    const residueWarnings = residue.warning === undefined ? {} : { warnings: [residue.warning] };
    const metas = await this.transport.list();
    if (metas.length === 0) {
      // 远端为空：清掉全部缓存（绝不把上一轮的输入留在内存里被后续调用误用）
      this.lastMergedRemoteSnapshotId = null; this.lastMergedRemoteSnapshot = null;
      this.lastMergedRemoteSections = undefined; this.lastMergedRemoteSourceHome = '';
      this.lastMergedPathMappings = []; this.lastMergeHadAncestor = false;
      this.lastMergeInputs = null; this.lastMergedRemoteEncrypted = false;
      return { sections: [], ...residueWarnings };
    }
    const targetId = opts.snapshotId ?? metas[metas.length - 1]!.id;
    const remote = await this.transport.download(targetId);
    // 加密快照 → 用密码解密；普通快照 containsSecrets=true → 拒绝（防御）
    await this.prepareSnapshot(remote, opts.password);
    // issue #107：记下远端快照是否加密 —— applyMergePlan 据此决定祖先副本也落密文
    this.lastMergedRemoteEncrypted = remote.manifest.encrypted === true;
    // C 组（G-44）：在墓碑剔除之前保存本次远端快照的分区哈希观测（仅非加密快照）；
    // applyMergePlan 据此保留 state.lastRemoteSections，绝不拿本机 landed 哈希冒充。
    const matchedMeta = metas.find((m) => m.id === targetId);
    if (this.lastMergedRemoteEncrypted || isEncryptedSections(remote.sections)) {
      this.lastMergedRemoteSections = undefined;
      this.lastMergedRemoteSnapshot = null;
    } else {
      this.lastMergedRemoteSnapshot = structuredClone(remote);
      if (matchedMeta !== undefined && Object.keys(matchedMeta.sections).length > 0) {
        this.lastMergedRemoteSections = { ...matchedMeta.sections };
      } else {
        this.lastMergedRemoteSections = hashSections(remote.sections as Partial<Record<SectionId, SectionData>>);
      }
    }
    // P1-5：按远端墓碑剔除已删除的会话（三方合并的 remote 侧同样不许复活）
    stripTombstonedSessionsInPlace(remote);
    // 本次合并的远端基准（P0-7）：紧随其后的 applyMergePlan() 用它写基线远端指针
    this.lastMergedRemoteSnapshotId = targetId;
    // issue #45：把远端快照的 sourceHome 与用户映射一并备忘 —— applyMergePlan 重建临时 ZIP 时
    // 写进 manifest.sourceHome，Importer 才能对工作区 path / 会话首帧 cwd 做跨机重定基。
    this.lastMergedRemoteSourceHome = remote.manifest.sourceHome ?? '';
    this.lastMergedPathMappings = opts.pathMappings ?? [];
    // 共同祖先用本地祖先**副本目录名** = state.ancestorId（'' = 无本地祖先副本）。
    // 不能用 state.lastSnapshotId —— 那是远端快照 id；混用会让 merge 去 load 一个并不存在的目录
    // → 抛「快照目录缺少 manifest.json」→ 整轮自动同步 failed 且每轮复现。
    const state = await loadSyncState(this.stateDir, this.fsx, this.msg);
    const ancestorId = state.ancestorId ?? '';
    let ancestor: SyncSnapshot | undefined;
    if (ancestorId !== '' && this.localSnapshotsDir !== undefined) {
      // 副本缺失/被裁剪/损坏 → undefined（两方合并），绝不上抛成整轮失败（P0-7）
      ancestor = await tryLoadAncestor(this.localSnapshotsDir, ancestorId, this.fsx);
    }
    // issue #107：加密祖先副本（manifest.encrypted + 单密文载荷）→ 用本次合并的密码解密回明文。
    // 密码缺失 / 与副本不同 / 副本损坏，一律按「无祖先」降级为两方合并 —— 祖先只是本地缓存，
    // 它的形态问题绝不能让整轮合并失败（与 tryLoadAncestor 的 P0-7 契约同一精神）。
    if (ancestor !== undefined && ancestor.manifest.encrypted) {
      const ancestorPassword = opts.password ?? '';
      if (ancestorPassword !== '' && isEncryptedSections(ancestor.sections)) {
        try {
          ancestor.sections = await decryptSectionsPayload(ancestor.sections.encrypted, ancestorPassword);
        } catch {
          ancestor = undefined;
        }
      } else {
        ancestor = undefined;
      }
    }
    // 本地当前：现场导出（含 secret 剥离、伴随分区走 D2 白名单），与 push 同口径
    const localIds = this.pullSectionIds();
    const { sections: localSections, dropped: localDropped } = await this.sectionExport().localSections(localIds);
    const portableIds = this.pullSectionIds();
    const remotePortable: Partial<Record<SectionId, SectionData>> = {};
    for (const [id, data] of Object.entries(remote.sections)) {
      if (portableIds.has(id as SectionId)) remotePortable[id as SectionId] = data as SectionData;
    }
    const ancestorPortable: Partial<Record<SectionId, SectionData>> = {};
    if (ancestor) {
      for (const [id, data] of Object.entries(ancestor.sections)) {
        if (portableIds.has(id as SectionId)) ancestorPortable[id as SectionId] = data as SectionData;
      }
    }
    const plan = mergeSections(localSections, remotePortable, ancestorPortable, { deletePlugins: this.deletePlugins, installPlugins: this.installPlugins, selfPluginName: this.selfPluginName });
    // 结果**经返回值**交给调用方（previewMerge / applyMergeResolutions 都用这一份，不会二次下载）；
    // 这里只留两个进程内备忘：祖先可用性（预览要如实说明「为什么全是冲突」）与三方输入。
    this.lastMergeHadAncestor = ancestor !== undefined;
    this.lastMergeInputs = { local: localSections, remote: remotePortable, ancestor: ancestorPortable, dropped: localDropped };
    return { ...plan, ...residueWarnings };
  }

  /**
   * 合并预览（只读、零写入）：把 merge() 的三方结果翻成界面可渲染的结构化视图。
   * **复用**同一次 merge()（同一实例只下载一次远端快照、只 export 一次本地），不改远端、不写
   * sync-state、不落祖先副本、不动本机配置；崩溃残留成因走 message。每侧预览文本先过 redact()
   * 再截断到 2 KiB，原始值对象**绝不**上抛给调用方。
   */
  async previewMerge(opts: { snapshotId?: string; password?: string; pathMappings?: PathMapping[] } = {}): Promise<MergePreview> {
    const plan = await this.merge(opts);
    if (plan.ok === false) return previewMergeStateReadFailure(this.msg); // 旧 lastMerged* 不可信
    // A-1：merge 的崩溃残留判定（零写入）必须随预览可见 —— 这里唯一的通道就是 message
    const residueWarnings = plan.warnings ?? [];
    const summary = { auto: 0, review: 0, conflicts: 0, skipped: 0 };
    const snapshotId = this.lastMergedRemoteSnapshotId;
    if (snapshotId === null) {
      // merge() 已清掉全部缓存；这里如实报「远端无快照」（ok:false，而不是一个空成功）
      return { ok: false, snapshotId: '', hasAncestor: false, sections: [], summary, reason: 'remote-empty', message: [this.msg('sync.remoteEmpty'), ...residueWarnings].join('; ') };
    }
    const split = classifyMergePlan(plan, { firstSync: false });
    summary.auto = split.autoApply.length;
    summary.review = split.review.length;
    summary.skipped = split.skipped.length;
    summary.conflicts = plan.sections.filter((s) => s.decision === 'conflict').length;
    const removalView = pluginRemovalPreviewOf({
      plan: await this.pluginRemovalPlan(),
      sections: plan.sections,
    });
    return {
      ok: true,
      snapshotId,
      hasAncestor: this.lastMergeHadAncestor,
      sections: plan.sections.map((section) => mergePreviewSectionView(section, this.lastMergeInputs)),
      summary,
      ...(removalView === undefined ? {} : removalView),
      ...(residueWarnings.length === 0 ? {} : { message: residueWarnings.join('; ') }),
    };
  }

  /**
   * 按用户裁决应用合并结果（**分区粒度**），并严守基线纪律。
   *
   * 与 applyMergePlan 的关系：把 resolutions 映射成 SyncApplyPlan 后走**同一条执行路径**
   * （applyMergePlan：兜底快照 + 失败整体回滚 + 成功才记基线）。本方法只额外负责两件事：
   *  1. 把 merge() 的分区级结论翻成「远端整分区 / 本机整分区 / 自动合并结果」的实际数据
   *     （键级冲突的 conflicts 只带键值，进不了导入计划，必须回到整分区语义）；
   *  2. 基线纪律 —— 只要还有未裁决分区，就**不推进远端基线指针**并记 pendingMerge
   *     （冲突下一轮重新出现）；全部裁决完才清空 pendingMerge 并推进基线。
   *
   * 裁决语义（与 MergeResolution 的文档一致）：
   *  - 未点名的分区按 merge() 的既有结论处理：可决断（useRemote / keepLocal / merge）→ 应用；
   *    'skip' → 跳过；'conflict' → 计入 pendingConflicts；
   *  - action='skip'（点名了但不裁决）：该分区若有内容可裁决 → 计入 pendingConflicts（**不算解决**，
   *    否则基线推进会让它下一轮不再被提出 = 静默丢改动）；本来就无变化的 'skip' 分区 → 跳过；
   *  - useMerged 而 merge() 没给 merged（典型：'conflict' 分区）→ 计入 pendingConflicts；
   *  - useRemote 而远端没有该分区（= 远端删了它）→ 导入计划表达不了删除 → 计入 pendingConflicts；
   *  - keepLocal 而本机没有该分区 → 保持现状（无写入）→ 跳过。
   */
  async applyMergeResolutions(
    resolutions: MergeResolution[],
    opts: {
      snapshotId?: string;
      password?: string;
      pathMappings?: PathMapping[];
      snapshotBinding?: TransactionSnapshotContext;
    } = {},
  ): Promise<ApplyMergeResolutionsReport> {
    if (!this.importer) {
      throw new Error(this.msg('sync.applyMergeResolutionsNoImporter'));
    }
    // 1) 先合并一次（一次下载）：plan / 三方输入留在实例缓存里，供本次裁决取整分区值
    const plan = await this.merge({ snapshotId: opts.snapshotId, password: opts.password, pathMappings: opts.pathMappings });
    if (plan.ok === false) return { ...emptyApplyReport({ ok: false, ...(plan.errorCode === undefined ? {} : { errorCode: plan.errorCode }), warnings: plan.warnings ?? [] }), pendingConflicts: [] };
    const remoteSnapshotId = this.lastMergedRemoteSnapshotId;
    if (remoteSnapshotId === null) {
      return { ...emptyApplyReport(), pendingConflicts: [] };
    }
    const inputs = this.lastMergeInputs ?? { local: {}, remote: {}, ancestor: {}, dropped: {} };
    const byId = new Map<SectionId, MergeResolution>();
    for (const r of resolutions) byId.set(r.id, r);

    const autoApply: MergeSectionResult[] = [];
    const skipped: MergeSectionResult[] = [];
    const pendingConflicts: SectionId[] = [];
    for (const section of plan.sections) {
      const res = byId.get(section.id);
      if (res === undefined) {
        if (section.decision === 'skip') { skipped.push(section); continue; }
        if (section.decision === 'conflict' || section.merged === undefined) { pendingConflicts.push(section.id); continue; }
        autoApply.push(section);
        continue;
      }
      switch (res.action) {
        case 'skip': {
          if (section.decision === 'skip') skipped.push(section);
          else pendingConflicts.push(section.id);
          break;
        }
        case 'useMerged': {
          if (section.merged === undefined) { pendingConflicts.push(section.id); break; }
          autoApply.push({ ...section, decision: 'merge', merged: section.merged, conflicts: [] });
          break;
        }
        case 'useRemote': {
          const remoteData = inputs.remote[section.id];
          if (remoteData === undefined) { pendingConflicts.push(section.id); break; }
          autoApply.push({ id: section.id, decision: 'useRemote', merged: remoteData, conflicts: [] });
          break;
        }
        case 'keepLocal': {
          const localData = inputs.local[section.id];
          if (localData === undefined) { skipped.push(section); break; } // 本机本就没有 → 无写入
          autoApply.push({ id: section.id, decision: 'keepLocal', merged: localData, conflicts: [] });
          break;
        }
      }
    }

    const applyPlan: SyncApplyPlan = { autoApply, review: [], skipped };
    const hasPending = pendingConflicts.length > 0;
    const pendingMessage = this.msg('sync.mergePendingConflicts', { count: String(pendingConflicts.length), sections: pendingConflicts.join(', ') });
    const stateBefore = await loadSyncState(this.stateDir, this.fsx, this.msg);

    // 2) 无物可应用：只落基线纪律的状态（待裁决记录 / 清空 + 按需推进远端指针），
    //    不构造临时 ZIP、不碰本机配置、不动祖先副本。
    if (autoApply.length === 0) {
      await this.writeMergeBaseline(
        hasPending
          ? { pending: this.pendingMergeFor(stateBefore, remoteSnapshotId, pendingConflicts) }
          // 全部裁决完但无需写入任何分区（全部是本来就无变化的 'skip'）→ 基线可以推进到这一版
          : { advanceRemoteId: remoteSnapshotId },
      );
      return { ...emptyApplyReport({ warnings: hasPending ? [pendingMessage] : [] }), pendingConflicts };
    }

    // 3) 有物可应用 → 复用 applyMergePlan 的既有执行路径（兜底快照 + 失败整体回滚 + 成功才记基线）
    const report = await this.applyMergePlan(applyPlan, {
      ...(hasPending
        ? {
            // 待裁决：**不推进**远端指针（首同步时如实留空），并把祖先副本保持为共同基线 ——
            // 已裁决分区下一轮 local === remote → skip，既不会被重判成冲突，也不会被远端覆盖。
            remoteSnapshotId: stateBefore.lastSnapshotId,
            preserveAncestor: true,
            pendingMerge: this.pendingMergeFor(stateBefore, remoteSnapshotId, pendingConflicts),
          }
        : { pendingMerge: null }),
      ...(opts.snapshotBinding !== undefined ? { snapshotBinding: opts.snapshotBinding } : {}),
      ...(opts.pathMappings !== undefined ? { pathMappings: opts.pathMappings } : {}),
      // issue #107：远端是加密快照且本次有密码 → 祖先副本也落密文（下轮三方合并可解密）
      ...(this.lastMergedRemoteEncrypted && opts.password !== undefined && opts.password !== ''
        ? { ancestorPassword: opts.password }
        : {}),
    });
    if (!report.ok) {
      // 失败已整体回滚：基线未动、本机配置没变 → 不写 pendingMerge（冲突下一轮照旧出现）
      return { ...report, pendingConflicts };
    }
    const note = sessionSidePickNote(sessionSideOf(autoApply), inputs.local['sessions'], inputs.remote['sessions'], this.msg);
    const extra = [note, hasPending ? pendingMessage : null].filter((row): row is string => row !== null);
    return { ...report, warnings: [...report.warnings, ...extra], pendingConflicts };
  }

  /** P2（2026-11-14 真机事故）：自动同步撞冲突时把分区落成待裁决；实现与为什么见 pending-merge.ts。 */
  async recordPendingMerge(sections: readonly SectionId[]): Promise<PendingMerge | null> {
    const deps = { stateDir: this.stateDir, fsx: this.fsx, msg: this.msg };
    return persistPendingMerge(deps, this.lastMergedRemoteSnapshotId, sections, this.now().toISOString());
  }

  /** 只读读取已落盘的 pendingMerge 远端快照 id 与待裁决分区（供调度器识别重复轮询）。 */
  async pendingMergeRemoteId(): Promise<{ remoteSnapshotId: string; sections: SectionId[] } | null> {
    const state = await loadSyncState(this.stateDir, this.fsx, this.msg);
    return state.pendingMerge
      ? { remoteSnapshotId: state.pendingMerge.remoteSnapshotId, sections: [...state.pendingMerge.sections] }
      : null;
  }

  /** 组装 pendingMerge 记录（同一远端快照上连续冲突保留首次时间）；见 pending-merge.ts。 */
  private pendingMergeFor(state: SyncState, remoteSnapshotId: string, sections: SectionId[]): PendingMerge {
    return buildPendingMerge(state, remoteSnapshotId, sections, this.now().toISOString());
  }

  /** 基线纪律的纯状态写入（不碰祖先副本、不推远端）；为什么不用 recordBaseline 见 pending-merge.ts。 */
  private async writeMergeBaseline(opts: { pending?: PendingMerge; advanceRemoteId?: string }): Promise<void> {
    await persistMergeBaseline({ stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, opts, this.now().toISOString());
  }

  /**
   * 重新导出**已应用**的分区（F-2，2026-10）：基线的唯一正确来源是「实际落地的本机内容」。
   *
   * 为什么不能用计划/远端的 merged 载荷：写回时 adapter 会自增本机侧字段（如
   * settings.namespaces[*].revision），而 merged 记录的是**远端快照里的值**；据此记基线会让
   * 下一轮 merge 同时判「本地改了」与「远端改了」→ both-modified 冲突 → 每轮重复冲突。
   *
   * 口径与 merge() 的本地侧导出一致：文件类分区直接取 data，其余过 SecretScanner 剥离。
   * 任一分区导出失败 → 返回 null（调用方**不推进基线**并明确告警）：绝不写半个基线。
   */
  private async exportAppliedSections(ids: readonly SectionId[]): Promise<Record<string, SectionData> | null> {
    // 白名单同源（附件不二次导出 sessions）、fresh 口径、失败即 null —— 全在 section-export.ts
    return this.sectionExport().appliedSections(ids, this.baselineSessions);
  }

  /**
   * 记录祖先基线：写本地祖先副本 + 更新 sync-state（每分区 hash/updatedAt、lastSyncAt、transport、
   * 远端指针 lastSnapshotId、本地祖先目录名 ancestorId）+ 裁剪到 keep。
   *
   * 实现整体在 `baseline-record.ts`：P0-7 的两个 id 语义、G-44 的「远端观测 vs 本机观测」口径
   * 都写在那份文件头里，改这里之前先读它。引擎只把本机环境（快照目录、通道身份、时钟、文案）交出去。
   */
  async recordBaseline(
    snapshotId: string,
    sections: Partial<Record<SectionId, SectionData>>,
    nowIso?: string,
    opts: RecordBaselineOptions = {},
  ): Promise<void> {
    await recordBaselineAt({
      snapshotId,
      sections,
      ...(nowIso === undefined ? {} : { nowIso }),
      opts,
      env: {
        fsx: this.fsx,
        stateDir: this.stateDir,
        ...(this.localSnapshotsDir === undefined ? {} : { localSnapshotsDir: this.localSnapshotsDir }),
        dshVersion: this.ctx.dshVersion,
        platform: this.ctx.platform as Platform,
        transport: { type: this.transport.type, ref: this.transportRef },
        now: () => this.now(),
        msg: this.msg,
      },
    });
  }

  /**
   * issue #168：源机在本轮合并所用远端快照里「因携带凭据被脱敏 / 被排除」的报告行。
   *
   * 数据来源只有一个：`lastMergedRemoteSnapshot.manifest.fileSectionRedactions`（真实链路，
   * 由 `manifestSummaryFrom` 从远端 manifest 透传出来）。**不从本机导出反推** —— 本机看不到
   * 源机做了什么；清单缺失（旧快照 / 加密快照 / 坏形状）时返回空数组 = 不出行，
   * 绝不渲染成「源机没脱敏过任何文件」。
   */
  private fileSectionRedactionWarnings(): string[] {
    return reportFileSectionRedactions(this.lastMergedRemoteSnapshot?.manifest.fileSectionRedactions, this.msg) ?? [];
  }

  /**
   * 应用自动应用计划：写本地（走 Importer.executeImportPlan 标准路径；应用前调 backup.createSnapshot 兜底）；
   * 任一 auto 项失败 → 整体 rollback；成功后 recordBaseline 更新祖先基线。不抛错：失败返回 ok:false +
   * rolledBack:true；待审语义走同步历史 skipped（不再写 review-queue，§2.3/§7.4）。入口先收敛崩溃残留。
   * @param opts.snapshotBinding journal 绑定面（审计 P0-23）——由 runJournaled / runExternalIntent 的 ctx
   *   透传。**自动同步必须传**：否则 ctx 的 recordRollback 到不了引擎，内部整体回滚会被 executeImportPlan
   *   正常返回、记成 COMMITTED（已回滚却报成功）。
   * @param opts.remoteSnapshotId 本次应用对应的**远端**快照 id（写进 sync-state.lastSnapshotId，P0-7）；
   *   缺省 = 本实例最近一次 merge() 命中的远端快照，都拿不到则写 ''（不冒充远端 id）。
   */
  async applyMergePlan(apply: SyncApplyPlan, opts: {
    remoteSnapshotId?: string;
    /** 本次应用对应的远端快照分区哈希观测（G-44）；缺省自动取最近一次 merge() 的观测。 */
    remoteSections?: SectionHashes;
    snapshotBinding?: TransactionSnapshotContext;
    /**
     * issue #45：路径映射。缺省 = 复用最近一次 merge() 记下的用户映射；
     * 自动重定基则取自 merge() 记下的远端 sourceHome（写进临时 ZIP 的 manifest.sourceHome，
     * 由 analyzer.rebaseMapping 生成「源机 home → 本机 home」规则并排在用户映射之前）。
     */
    pathMappings?: PathMapping[];
    /** 覆盖自动重定基的源 home（缺省 = merge() 记下的远端 sourceHome） */
    sourceHome?: string;
    /**
     * 保留祖先副本与 ancestorId（缺省 false = 既有行为逐字不变）。
     * applyMergeResolutions 在**仍有未裁决冲突**时必须传 true：共同基线仍是「本机与远端都认可的上一版」。
     */
    preserveAncestor?: boolean;
    rollbackOnError?: boolean; // 需求 2：缺省 true = 既有行为逐字不变；false ⇒ 分区级部分落地（见 partial-apply.ts）
    /**
     * 待裁决冲突记录（基线纪律）：null = 清除（全部裁决完）；缺省 = 不动该字段。
     * 与 recordBaseline 同语义，随本次成功的基线写入**同一次落盘**（原子，不留中间态）。
     */
    pendingMerge?: PendingMerge | null;
    /**
     * issue #107：本次基线对应的远端快照是加密快照时传解密密码 → 祖先副本也落**密文**。
     * 缺省 = 明文祖先副本（既有行为逐字不变）。密码仅本进程内存使用。
     */
    ancestorPassword?: string;
  } = {}): Promise<ApplyReport> {
    if (!this.importer) {
      throw new Error(this.msg('sync.applyMergePlanNoImporter'));
    }
    const importer = this.importer;
    const appliedIds: SectionId[] = apply.autoApply.map((r) => r.id);
    // AUD-E3：`baseIds` 只服务 `companionWorkspaces` 判定 —— 临时快照的 manifest 由 `buildSnapshotZip` 按
    // `pullSectionIds()` 的数据重造，`prepareApplyBundle` 的 `sectionIds` 从不被读 ⇒ 这里不做派生（否则是假防护）。
    const rollbackOnError = opts.rollbackOnError ?? DEFAULT_ROLLBACK_ON_ERROR; // 需求 2：缺省归一化一次，执行期/失败守卫/partial 判定共用
    const residue = await this.convergeResidue(false); // A-1：入口先收敛上轮崩溃残留（真写），成因并进每条返回
    const withResidue = (r: ApplyReport): ApplyReport => (residue.warning === undefined ? r : { ...r, warnings: [residue.warning, ...r.warnings] });
    // 0) 空 autoApply：无物可应用，直接短路（不构造 ZIP、不调 Importer）
    if (appliedIds.length === 0) {
      // issue #154：早返回也带 `ineffective` / `skipped`（空数组 = 明确「没有」，不是缺字段）
      return withResidue(emptyApplyReport());
    }
    // 0'/1) issue #127：会话落地必须伴随工作区（口径见 apply-bundle.ts）；临时 ZIP 只装 autoApply 的 merged 载荷
    const bundle = await prepareApplyBundle({
      autoApply: apply.autoApply,
      baseIds: appliedIds,
      pullAllowsWorkspaces: this.pullSectionIds().has('workspaces'),
      planEntries: [...apply.review, ...apply.skipped],
      remote: this.lastMergeInputs?.remote['workspaces'],
      ancestor: this.lastMergeInputs?.ancestor['workspaces'],
      adapter: this.adapters.find((a) => a.id === 'workspaces'),
      ctx: this.ctx,
      snapshotId: this.snapshotIdFn(),
      createdAt: this.now().toISOString(),
      dshVersion: this.ctx.dshVersion,
      platform: this.ctx.platform as Platform,
      sourceHome: opts.sourceHome ?? this.lastMergedRemoteSourceHome,
      // issue #168：源机清单原样搬进临时快照（缺省不写 = 未知；加密快照本来就取不到）
      ...(this.lastMergedRemoteSnapshot?.manifest.fileSectionRedactions !== undefined
        ? { fileSectionRedactions: this.lastMergedRemoteSnapshot.manifest.fileSectionRedactions }
        : {}),
    });
    if (bundle.companion !== undefined) appliedIds.push('workspaces');
    const tempSnapshot = bundle.tempSnapshot;
    const zipPath = await this.snapshotToZip(tempSnapshot, this.pullSectionIds());
    try {
      // issue #136 B：两趟计划 + 待裁决面（判定与理由见 `planMergeApply` 的文档注释；不再兜底 replace）。
      const { plan: rawPlan, heldReview, heldWarnings } = await planMergeApply({
        zipPath,
        pathMappings: opts.pathMappings ?? this.lastMergedPathMappings,
        appliedIds,
        createImportPlan: (zip, decisions) => importer.createImportPlan(zip, decisions),
        heldConflictMessage: (count, sections) => this.msg('sync.mergeHeldConflicts', { count: String(count), sections: sections.join(', ') }),
      });
      const plan = gatePluginInstalls(rawPlan, this.installPlugins); // issue #152 / D-6：开关关则摘掉 npm 安装项
      if (!plan.items.length) {
        // 没有可执行项 → 视为 ok 但空 applied
        return withResidue(emptyApplyReport());
      }
      // 2) 兜底：先建快照（拿到 restoreId 给 UI 一键回滚用）
      const snap = await createMergeApplySnapshot({ ctx: this.ctx, plan, zipPath, storeDir: this.rollbackSnapshotsDir, adapters: this.adapters });
      if (!snap.ok) {
        const backupErr = snap.error;
        return withResidue(emptyApplyReport({ ok: false, warnings: [this.msg('sync.preApplySnapshotFailed', { err: backupErr instanceof Error ? backupErr.message : String(backupErr) })] }));
      }
      const { store, snapshot } = snap;
      // ADV-1：先记后写 —— 本轮要写的分区在动第一个字节前落盘（写盘失败即抛：窗口还在）
      const applyingAdded = await markApplyingSections({ stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, appliedIds);
      // 3) 真正执行：rollbackOnError 取单一缺省 → 任一失败整体回滚；自动同步无密码，恒不注入凭据。
      const result = await this.importer.executeImportPlan(zipPath, plan, {
        confirm: true,
        rollbackOnError,
        secretInputs: undefined,
        decryptedCredentials: undefined,
        // 审计 P0-23：把 journal 绑定面透传给引擎（自动同步路径由 autosync-scheduler 提供），
        // 使 fn 内部的整体回滚能经 recordRollback 上报 → 终态 ROLLED_BACK 而非 COMMITTED。
        snapshotBinding: opts.snapshotBinding,
      });
      if (!result.ok && rollbackOnError) {
        this.roundExportCache?.clear();
        // 兜底回滚：把「是否完整」与失败项一并回传（绝不吞掉，也绝不把部分回滚说成整体回滚）
        const rb = await rollbackForFailure(this.ctx, snapshot, store, this.adapters);
        // ADV-1：只有回滚被证明完整才摘**本轮新增**的标记；否则留作残留（宁可多扣，不让未知状态上行）
        if (rb.full) await clearApplyingSections({ stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, applyingAdded);
        // 失败路径不再写 review-queue（§7.4）；整体回滚后什么都不算落地，故不转述 result.ineffective（空数组由工厂给）。
        return withResidue(emptyApplyReport({ ok: false, restoreId: snapshot.id, rolledBack: true, rollbackFull: rb.full, warnings: [...(result.warnings ?? []), ...rb.warnings] }));
      }
      // 4') issue #132：跟随远端删除插件（手动与自动共享此路径），必须先于基线重导出（基线要记录「删完之后」的真实清单）。
      // 4'') undo 线索：删掉的插件写进本次回滚快照，恢复计划据此反向重装；记不上只告警。
      // FE-4：失败轮次（走到这里只可能是关掉回滚）不做破坏性步骤，插件删除留待下一轮 merge 重新规划。
      const removalPlan = await this.pluginRemovalPlan();
      const pluginStep = await applyPluginRemovalStep({ appliedIds, plan: removalPlan,
        enabled: this.deletePlugins && result.ok, uninstall: (name) => this.ctx.plugins.uninstall(name), msg: this.msg });
      const projection = projectApplyReport({ executed: result.executed, items: plan.items, ineffective: result.ineffective,
        removalPlan, removalResults: pluginStep.removals, msg: this.msg });
      // 审计 AUD-D2-3：装/升级成功同样要重启（DSH 只在启动时装载插件），删过插件同理 —— 报告不能只说「已应用」
      const restartNeeded = pluginStep.removals.length > 0 || pluginInstallsLanded(plan.items, result.executed);
      const undoWarnings = await recordPluginRemovalUndo({
        removals: pluginStep.removals, snapshotId: snapshot.id,
        record: store.recordPluginRemovals?.bind(store), msg: this.msg,
      });
      // 5) 全成功 → recordBaseline（更新祖先基线）。**基线必须以「实际落地的本地导出」为准（F-2，
      //    2026-10）**：写回时 adapter 会自增本机侧字段（如 settings.namespaces[*].revision），用 merged
      //    记录会带成远端值 → 下一轮 merge 判「本地与远端都改了」→ both-modified 冲突且每轮复现。
      // I 项：已写盘分区必须从本轮导出缓存失效，使后续基线重导出与推送读到最新状态；未写入分区继续复用。
      this.roundExportCache?.invalidate(pluginStep.removals.length > 0 ? [...appliedIds, 'plugins'] : appliedIds);
      // issue #155 / ADV-1 + 需求 2：先记未落地**再**摘标记，最后只重导出干净落地的分区；判定/结算/报告字段全在 partial-apply.ts
      // issue #168：源机清单的报告行（清单缺失 = 空数组 = 不出行，绝不写成「没脱敏过」）
      const redactionWarnings = this.fileSectionRedactionWarnings();
      const settled = await settleApplyOutcome({ deps: { stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, applied: appliedIds, plan, result, ineffective: projection.ineffective, partialEnabled: !rollbackOnError, exportApplied: (ids) => this.exportAppliedSections(ids) });
      if (settled.landed === null || settled.partial) {
        // 重新导出失败 = 证明不了「基线 == 本机现状」，或本轮部分落地/不可证 → **不推进基线**，绝不写半个基线
        return withResidue({
          ok: !settled.partial,
          applied: settled.applied,
          restoreId: snapshot.id,
          rolledBack: false,
          review: heldReview,
          warnings: [...(result.warnings ?? []), ...redactionWarnings, ...pluginStep.warnings, ...undoWarnings, ...heldWarnings, ...projection.warnings, ...(settled.warnings ?? []), ...(settled.landed === null ? [this.msg('sync.baselineRexportFailed', { sections: appliedIds.join(', ') })] : [])],
          ...(restartNeeded ? { ...(pluginStep.removals.length === 0 ? {} : { pluginRemovals: pluginStep.removals }), needsRestart: true } : {}),
          ...(pluginStep.skipped.length === 0 ? {} : { pluginRemovalSkipped: pluginStep.skipped }),
          ...(pluginStep.conflicts.length === 0 ? {} : { pluginRemovalConflicts: pluginStep.conflicts }),
          ineffective: settled.ineffective,
          skipped: projection.skipped,
          ...(settled.unlanded !== undefined ? { unlandedSections: settled.unlanded } : {}),
        });
      }
      const targetRemoteId = opts.remoteSnapshotId ?? this.lastMergedRemoteSnapshotId ?? '';
      const sameMergeTarget = opts.remoteSnapshotId === undefined || opts.remoteSnapshotId === this.lastMergedRemoteSnapshotId;
      const resolvedRemoteSections = opts.remoteSections
        ?? (opts.preserveAncestor !== true && sameMergeTarget ? this.lastMergedRemoteSections : undefined);
      await this.recordBaseline(tempSnapshot.id, settled.landed, undefined, {
        remoteSnapshotId: targetRemoteId,
        // issue #168：源机清单随基线落到本地祖先副本（缺省不写 = 未知；密文祖先副本由 baseline-record 拒写）
        ...(this.lastMergedRemoteSnapshot?.manifest.fileSectionRedactions !== undefined
          ? { fileSectionRedactions: this.lastMergedRemoteSnapshot.manifest.fileSectionRedactions }
          : {}),
        ...(resolvedRemoteSections !== undefined ? { remoteSections: resolvedRemoteSections } : {}),
        ...(opts.preserveAncestor !== undefined ? { preserveAncestor: opts.preserveAncestor } : {}),
        ...(opts.pendingMerge !== undefined ? { pendingMerge: opts.pendingMerge } : {}),
        ...(opts.ancestorPassword !== undefined ? { ancestorPassword: opts.ancestorPassword } : {}),
      });
      return withResidue({
        ok: true,
        applied: appliedIds,
        restoreId: snapshot.id,
        rolledBack: false,
        review: heldReview,
        warnings: [...(result.warnings ?? []), ...redactionWarnings, ...pluginStep.warnings, ...undoWarnings, ...heldWarnings, ...projection.warnings],
        ...(restartNeeded ? { ...(pluginStep.removals.length === 0 ? {} : { pluginRemovals: pluginStep.removals }), needsRestart: true } : {}),
        ...(pluginStep.skipped.length === 0 ? {} : { pluginRemovalSkipped: pluginStep.skipped }),
        ...(pluginStep.conflicts.length === 0 ? {} : { pluginRemovalConflicts: pluginStep.conflicts }),
        ineffective: projection.ineffective,
        skipped: projection.skipped,
      });
    } finally {
      try { await fs.rm(path.dirname(zipPath), { recursive: true, force: true }); } catch { /* noop */ }
    }
  }

  /**
   * applyItems：按用户对差异项的逐项决策执行导入（§3.4/§5.3）。
   *
   * 与 applyMergePlan 的区别：收「会话级临时 ZIP + 子计划」直接执行（快照兜底 → executeImportPlan →
   * 成功 recordBaseline / 失败 rollback），不构造中间 SyncApplyPlan。**结算与 applyMergePlan 同一个
   * 实现**（`settleApplyOutcome`）：`rollbackOnError` 缺省 true 时它内部直接转调 `settleLandedSections`，
   * 因此缺省路径逐字不变；关掉才走分区级部分落地（partial-apply.ts）。
   */
  async applyItems(
    zipPath: string,
    subPlan: ImportPlan,
    opts: {
      onItem?: (info: PlanItemProgress) => void;
      /** Phase 4 生产 journal↔snapshot 绑定（deferred；透传给 Importer.executeImportPlan） */
      snapshotBinding?: TransactionSnapshotContext;
      /** issue #38：preview() 拆出的 ref→值（**仅内存**）→ 写回本机；缺省 = 无凭据可写 */
      credentials?: Map<string, string>;
      /** P0-7：远端快照 id → sync-state.lastSnapshotId；'' = 未知（绝不拿本地随机 id 冒充） */
      remoteSnapshotId?: string;
      /** issue #107 补漏：加密快照的祖先副本只落**密文**；无密码由调用方传 `suppressAncestor`，绝不落明文 */
      ancestorPassword?: string;
      /** 加密通道拿不到密码时：不落祖先副本、`ancestorId` 置 ''（下轮退回两方合并） */
      suppressAncestor?: boolean;
      /** 任一项失败是否整体回滚（缺省 true = 既有行为）。false ⇒ 分区级部分落地：干净落地的分区照常上行，失败项记未落地 */
      rollbackOnError?: boolean;
    } = {},
  ): Promise<ApplyItemsReport> {
    if (!this.importer) {
      throw new Error(this.msg('sync.applyItemsNoImporter'));
    }
    const rollbackOnError = opts.rollbackOnError ?? DEFAULT_ROLLBACK_ON_ERROR; // 需求 2：归一化一次，执行期/结算共用
    subPlan = gatePluginInstalls(subPlan, this.installPlugins); // issue #152 / D-6：一键同步路径同口径
    if (subPlan.items.length === 0) {
      return { ok: true, applied: [], restoreId: '', rolledBack: false, warnings: [], failed: [], ineffective: [], result: null };
    }
    // 兜底快照（拿到 restoreId 给 UI 一键回滚用）
    const store: SnapshotStore = new FileSnapshotStore({ dir: this.rollbackSnapshotsDir });
    let snapshot: Snapshot | undefined;
    try {
      snapshot = await createSnapshot({ ctx: this.ctx, plan: subPlan, sourceZip: zipPath, store, adapters: this.adapters });
    } catch (backupErr) {
      // 快照都没建成 ⇒ 一项都没执行，全部项都算失败（界面按硬失败处理）
      const err = backupErr instanceof Error ? backupErr.message : String(backupErr);
      return {
        ok: false, applied: [], restoreId: '', rolledBack: false, ineffective: [], result: null,
        warnings: [this.msg('sync.preApplySnapshotFailed', { err })],
        failed: subPlan.items.map((i) => ({ itemId: i.id })),
      };
    }
    // 真正执行：rollbackOnError 归一化后的单一判定 → 失败守卫与结算共用。
    // ADV-1：appliedIds 必须在**执行之前**算出来，好把本轮要写的分区先落盘（崩溃后收敛成未落地并被扣下）。
    const appliedIds = [...new Set(subPlan.items.map((i) => i.adapter))];
    const applyingAdded = await markApplyingSections({ stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, appliedIds);
    const result = await this.importer.executeImportPlan(zipPath, subPlan, {
      confirm: true,
      rollbackOnError,
      secretInputs: undefined,
      decryptedCredentials: opts.credentials, // issue #38：快照解出的 ref→值（仅内存）
      onItem: opts.onItem,
      snapshotBinding: opts.snapshotBinding,
    });
    const failed = result.executed.filter((e) => e.status === 'failed').map((e) => ({ itemId: e.itemId, message: e.message }));
    // 「未写入项」的口径（需求 2 顺带修正）：计划里显式 Skip + 执行时被跳过/未生效的项。
    // **不是**「全部采纳项」—— 路由此前把 subItems 全量当 skipped 回传，结果区每次都虚报
    // 「N 项未写入」（`apply-skipped.ts` 的语义就是「本轮未写入」，两处口径必须一致）。
    const skipped = [...new Set([...subPlan.items.filter((i) => i.kind === 'Skip').map((i) => i.id), ...result.executed.filter((e) => e.status === 'skipped').map((e) => e.itemId)])];

    if (!result.ok && rollbackOnError) {
      // executeImportPlan 已内部回滚；这里再显式 rollback 兜底（幂等），并把「是否完整」与失败项如实回传
      // （改造前 noop + 硬编码 rolledBack:true 会掩盖半回滚）
      const rb = await rollbackForFailure(this.ctx, snapshot, store, this.adapters)
      if (rb.full) await clearApplyingSections({ stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, applyingAdded); // ADV-1：回滚完整才摘
      return {
        ok: false, applied: [], restoreId: snapshot.id, rolledBack: true, result, rollbackFull: rb.full,
        warnings: [...(result.warnings ?? []), ...rb.warnings],
        failed, ineffective: result.ineffective ?? [],
      };
    }

    // 成功 / 已关掉整体回滚：**与 applyMergePlan 同一处结算**（缺省档内部就是 settleLandedSections ——
    // 既有行为不是「等价」而是同一个实现；只有关掉才可能 partial）。基线以「实际落地的本地导出」为准
    // （F-2）：用计划/远端载荷记基线会因 adapter 自增 revision 造成下一轮假冲突。
    const settled = await settleApplyOutcome({ deps: { stateDir: this.stateDir, fsx: this.fsx, msg: this.msg }, applied: appliedIds, plan: subPlan, result, ineffective: result.ineffective ?? [], partialEnabled: !rollbackOnError, exportApplied: (ids) => this.exportAppliedSections(ids) });
    if (settled.landed === null || settled.partial) {
      // 证不出「基线 == 本机现状」/ 本轮部分落地或不可证 → **不推进基线**（下一轮重新合并收敛），绝不写半个基线
      return {
        ok: !settled.partial, applied: settled.applied, skipped, restoreId: snapshot.id, rolledBack: false, result,
        warnings: [
          ...(result.warnings ?? []),
          ...(settled.warnings ?? []),
          ...(settled.landed === null ? [this.msg('sync.baselineRexportFailed', { sections: appliedIds.join(', ') })] : []),
        ],
        failed, ineffective: settled.ineffective,
        ...(settled.partial ? { partial: true } : {}),
        ...(settled.unlanded !== undefined ? { unlandedSections: settled.unlanded } : {}),
        ...(result.needsRestart ? { needsRestart: true } : {}),
      };
    }
    await this.recordBaseline(this.snapshotIdFn(), settled.landed, undefined, {
      remoteSnapshotId: opts.remoteSnapshotId ?? '',
      // issue #107 补漏：加密通道绝不落明文祖先副本（有密码落密文；没密码干脆不落，下轮两方合并）
      ...(opts.suppressAncestor === true ? { writeAncestor: false } : {}),
      ...(opts.ancestorPassword !== undefined && opts.ancestorPassword !== '' ? { ancestorPassword: opts.ancestorPassword } : {}),
    });
    return {
      ok: true, applied: appliedIds, skipped, restoreId: snapshot.id, rolledBack: false, result,
      warnings: result.warnings ?? [],
      failed: [],
      // ok:true 也可以带着「未生效项」—— 这正是 issue #56 里被藏起来的那一半事实
      ineffective: settled.ineffective,
      ...(result.needsRestart ? { needsRestart: true } : {}),
    };
  }

  /** 散文件快照 → 标准导出 ZIP（临时目录，用完即删）：实现下沉至 snapshot-zip.ts */
  private async snapshotToZip(snapshot: SyncSnapshot, portableIds: Set<SectionId>): Promise<string> {
    return buildSnapshotZip({
      snapshot, portableIds, exporterVersion: this.exporterVersion, zipDir: this.zipDir,
      stillEncryptedMessage: this.msg('sync.snapshotStillEncrypted'),
    });
  }
}
