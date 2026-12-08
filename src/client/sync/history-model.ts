/**
 * m-sync-ui (P2b)：SyncHistoryView 的纯函数投影。
 *
 * 现状：本地祖先快照目录（manifest.json）→ SnapshotHistoryEntry；倒序排序 + ISO 格式化。
 * 方案 A 扩展：/sync/history 现返回 { entries: SyncHistoryEntry[] }（快照 kind=apply
 * + 自动同步 kind=autosync），投影需统一处理两源，并生成自动同步跳过冲突的可读明细。
 */
import type { AutosyncHistoryEntry, SyncHistoryEntry } from './sync-api.ts'
// 跳过原因码 → 字典键的映射键类型（**type-only**：不把 zh/en 目录按值带进本条 import）
import type { SyncKey } from './sync-locales.ts'
import { formatMinuteStamp, parseDateInput } from '../../utils/time.ts'
import type { TranslateNS } from '../client-types.ts'

/** 同步命名空间翻译器（本文件的标签一律走它 —— 硬编码中文在英文界面下会原样透出）。 */
export type SyncTranslate = TranslateNS<'config-manager-sync'>;

/** 兼容旧快照条目（manifest.json 投影）。 */
export interface SnapshotHistoryEntry {
  id: string;
  createdAt: string;
  /** 分区数（manifest.sectionHashes 的 key 数） */
  sectionCount: number;
  /** 关联到该快照的待审项数（来自 sync-review-queue.json 中的 items） */
  reviewCount: number;
}

/** 把快照 entries 排序（createdAt 倒序）并组装展示字段。 */
export function projectHistoryRows(entries: readonly SnapshotHistoryEntry[]): SnapshotHistoryEntry[] {
  return [...entries].sort(byCreatedAtDesc);
}

/** 统一历史条目（快照 + 自动同步）按 createdAt 倒序排序。 */
export function projectSyncHistoryEntries(entries: readonly SyncHistoryEntry[]): SyncHistoryEntry[] {
  return [...entries].sort(byCreatedAtDesc);
}

function byCreatedAtDesc(a: { createdAt: string }, b: { createdAt: string }): number {
  return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
}

/** ISO 时间 → 本地可读字符串（短格式）；空串显示占位符、非法输入原样回显。 */
export function formatDateTime(iso: string): string {
  if (!iso) return '—';
  const d = parseDateInput(iso);
  return d === null ? iso : formatMinuteStamp(d);
}

/**
 * ISO 时间 → 完整本地时间字符串（含秒，用于 td 的 title 悬停提示）。
 * 非法/空输入回退 ''（不渲染 title，避免出现无意义的提示）。
 */
export function formatDateTimeFull(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString();
}

/**
 * 导出附件名（history-A1）：本地时间到秒。
 *
 * 为什么要时间戳：浏览器对同名下载只会追加 " (1)"，用户分不清哪份才是刚导出的那份；
 * 导出是「把审计记录带走」的动作，文件名必须能自证时间。
 *
 * @param ext 'json'（JSON 报告）| 'md'（Markdown 报告）
 */
export function historyExportFileName(ext: 'json' | 'md', now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `migration-history-${stamp}.${ext}`;
}

/* ---------------------------------------------------------------- 自动同步记录投影 */

/**
 * 自动同步执行记录的方向可读标签。
 *
 * client-F1：文案一律走字典（history.autosyncPull/Push/Both 早已存在且英文值就绪）——
 * 此前返回硬编码中文，英文界面下这一格恒为中文。
 */
export function directionLabel(direction: AutosyncHistoryEntry['direction'], t: SyncTranslate): string {
  switch (direction) {
    case 'pull': return t('history.autosyncPull');
    case 'push': return t('history.autosyncPush');
    default: return t('history.autosyncBoth');
  }
}

/** 自动同步执行状态可读标签（client-F1：走 autosync.* 字典键）。 */
export function autosyncStatusLabel(status: AutosyncHistoryEntry['status'], t: SyncTranslate): string {
  switch (status) {
    case 'success': return t('autosync.success');
    case 'skipped': return t('autosync.skipped');
    case 'partial': return t('autosync.partial');
    default: return t('autosync.failed');
  }
}

/**
 * 跳过原因 → 可读描述（host 透传语义；未知原因回退原串）。
 *
 * client-F1（本次收口）：conflict / no-remote / not-configured / network / encrypted /
 * mutation-locked / conflict-kept-local / 未知 **八类全部**走 history.autosyncReason* 字典键 —— 此前部分码是
 * 硬编码中文（sync-locales.ts 当时不可写），英文界面下会原样透出。
 */
export function skipReasonKey(reason: string | undefined): SyncKey | null {
  switch (reason) {
    case 'conflict': return 'history.autosyncReasonConflict';
    case 'no-remote': return 'history.autosyncReasonNoRemote';
    case 'not-configured':
    // issue #79：宿主同一语义两处命名（历史写 'unconfigured'，旧口径是 'not-configured'）→ 同一文案
    case 'unconfigured': return 'history.autosyncReasonNotConfigured';
    case 'network': return 'history.autosyncReasonNetwork';
    case 'encrypted': return 'history.autosyncReasonEncrypted';
    // issue #79：状态行新增两类（无变化 / 已是最新）——此前会落到 default 渲染裸码
    case 'upToDate': return 'history.autosyncReasonUpToDate';
    case 'unchanged': return 'history.autosyncReasonUnchanged';
    // issue #146：全被冲突扣下 = 「成功但跳过」，必须有独立文案（落到 default 会渲染裸码 'all-conflicted'）。
    case 'all-conflicted': return 'history.autosyncReasonAllConflicted';
    // issue 152：全被「上一轮没落地」扣下 —— 同样零上传，但处置方向是「重新合并至干净落地」，不是裁决冲突
    case 'all-unlanded': return 'history.autosyncReasonAllUnlanded';
    // 审计 AC2-5：宿主 scheduler 已写 skipReason:'unlanded'（本轮有分区没落地 ⇒ 扣下不上行），
    // 此前没有映射 ⇒ 界面把真实原因渲染成「未知」。与 'all-unlanded'（上一轮遗留）不是同一件事。
    case 'unlanded': return 'history.autosyncReasonUnlanded';
    // issue #158：本轮被未落地守卫**按设计拒绝**（远端已有这些分区的新版本、本轮沿不到那份明文）。
    // 与 'unlanded'（这批分区没落地但其它照推了）不是同一件事：这里整轮零上传，处置方向是「重新合并至干净落地」。
    case 'unlanded-dropped': return 'history.autosyncReasonUnlandedDropped';
    // FC-1：宿主真回传的两类「没真跑」原因（`autosync-scheduler.ts:733/736`，`routes/sync.ts:1288`
    // 的注释也写明「前端据此说清『未开启』『已在跑』」）。此前无映射 ⇒ toast 落到「未知」、历史行露裸码。
    // `disabled` 尤其常见：未落地行的「立即重试」**不要求**自动同步已开启，那正是它的典型落点。
    case 'disabled': return 'history.autosyncReasonDisabled';
    case 'running': return 'history.autosyncReasonRunning';
    // issue：宿主此前把分类锁判定（LOCKED/STALE/UNKNOWN/SAFE MODE）一律落成 'mutation-locked'，
    // 客户端只能写一句「被占用或残留」——真机上 locks 目录是空的，这句把排查方向带偏（用户实测反馈）。
    // 现在宿主按 lockSkipToken() 分档发 token，一类一个文案 + 一个处置方向；旧 token 仍认。
    case 'mutation-locked': return 'history.autosyncReasonMutationLocked';
    case 'mutation-lock-stale': return 'history.autosyncReasonLockStale';
    case 'mutation-lock-unavailable': return 'history.autosyncReasonLockUnavailable';
    case 'mutation-safe-mode': return 'history.autosyncReasonSafeMode';
    // 真·自动同步（conflictPolicy='local'）：冲突已按策略「保留本机并推上去」消解，
    // 远端那一版被覆盖（仍在远端历史快照里，可回滚）—— 必须与「冲突待裁决」分开说。
    case 'conflict-kept-local': return 'history.autosyncReasonConflictKeptLocal';
    // 0.4.1：推送前收养了本机自己推的远端快照（上次推送在写基线前被打断）—— 结果仍是 success，
    // 这条原因只是把「基线是被修好的」讲明白。
    case 'baseline-adopted': return 'history.autosyncReasonBaselineAdopted';
    // issue #136：下行有告警（内容没全落地）但没有叶级冲突 —— 与「冲突待裁决」必须分开说，
    // 否则界面把插件安装失败之类的事情也说成冲突，且待确认分区计数被虚增。
    case 'warning': return 'history.autosyncReasonWarning';
    // 未知原因：没有字典键（调用方决定回退策略）
    default: return null;
  }
}

/**
 * 跳过原因码 → 可读描述（历史行与自动同步状态行**共用同一份映射**）。
 *
 * 参数取「码 → 文案」的最小取词器（只要吃 SyncKey 即可），这样 UiT / 组件 t / 活目录
 * 三种取词器都能直接传入，不必为了类型对齐再造一个包装。
 */
export function describeSkipReason(reason: string | undefined, t: (key: SyncKey) => string): string {
  const key = skipReasonKey(reason);
  return key === null ? (reason ?? t('history.autosyncReasonUnknown')) : t(key);
}

/** 把一条自动同步记录投影为展示行（摘要文本 + 可展开的被跳过冲突分区明细）。 */
export interface AutosyncHistoryRow {
  id: string;
  createdAt: string;
  direction: string;
  status: string;
  /** 摘要行文本（如「下载 · 已跳过 · 冲突项被跳过」）。 */
  summary: string;
  /** 状态徽章语义色（列表类型列，见 autosyncBadgeKind）。 */
  badgeKind: 'ok' | 'warn' | 'error';
  /** 跳过原因可读文本（列表第二行小字）；无跳过原因则 undefined。 */
  skipReasonText?: string;
  /** 被跳过的冲突分区 id（展开明细用）；无则 undefined。 */
  conflictedSections?: string[];
  /** 实际应用的分区 id。 */
  appliedSections?: string[];
  /** 本轮下行用户可见告警（被保住的脱敏叶子 / 被扣下的叶级冲突）。 */
  warnings?: string[];
  /** 被保留待裁决的叶级冲突所在分区。 */
  heldSections?: string[];
  /** SYN-05：因首次推送或远端领先被强制降级为 ask。 */
  forced?: boolean;
  /** SEC-03：配置被安全白名单拒绝时的说明。 */
  configIssue?: string;
  error?: string;
  notifiedAt?: string;
  /** 是否有关联的跳过分区明细可展开。 */
  hasDetail: boolean;
}

/* ---------------------------------------------------------------- 展示辅助（UI 重构新增） */
/**
 * 中段省略：唯一实现在 `../../ui/mid-ellipsis.ts`（t6 去重——此前本文件自带一份与
 * `ui/snapshots-view.ts`、`HomePanel.tsx`（原 OverviewPanel）逐字相同的实现，默认 `max = 26`）。
 * 此处保留同名再导出，让既有调用点（`./SyncLogList.tsx` 与本目录单测）按原路径引用。
 */
export { midEllipsis } from '../../ui/mid-ellipsis.ts';

/**
 * 自动同步状态 → Badge 语义色。
 * success → ok（成功）/ skipped → warn（被动放弃）/ failed → error / partial → warn（未完整成功）。
 */
export function autosyncBadgeKind(status: AutosyncHistoryEntry['status']): 'ok' | 'warn' | 'error' {
  switch (status) {
    case 'success': return 'ok';
    case 'failed': return 'error';
    // skipped / partial：都不是失败，但都需要用户注意
    default: return 'warn';
  }
}

/** 同步历史统计摘要（列表头部徽章行）。 */
export interface SyncHistorySummary {
  total: number;
  snapshots: number;
  autosync: number;
  failed: number;
  skipped: number;
}

/**
 * 统计同步历史条目。基于 projectSyncHistoryEntries 的投影结果（本函数不排序）。
 * - snapshots：apply / push / pull / rollback（快照类）
 * - autosync：kind='autosync' 的条目数
 * - failed：自动同步 status='failed'（含 error）
 * - skipped：自动同步 status='skipped' 或 'partial'（部分成功也计入「需注意」）
 */
export function summarizeSyncHistory(rows: readonly SyncHistoryEntry[]): SyncHistorySummary {
  let snapshots = 0;
  let autosync = 0;
  let failed = 0;
  let skipped = 0;
  for (const r of rows) {
    if (r.kind === 'autosync') {
      autosync += 1;
      const status = r.autosync?.status;
      if (status === 'failed') failed += 1;
      else if (status === 'skipped' || status === 'partial') skipped += 1;
    } else {
      snapshots += 1;
    }
  }
  return { total: rows.length, snapshots, autosync, failed, skipped };
}

/** 自动同步记录 → 展示行投影（client-F1：全部标签经 t 取字典）。 */
export function projectAutosyncEntry(entry: AutosyncHistoryEntry, t: SyncTranslate): AutosyncHistoryRow {
  const parts: string[] = [directionLabel(entry.direction, t), autosyncStatusLabel(entry.status, t)];
  if (entry.skipReason !== undefined) parts.push(describeSkipReason(entry.skipReason, t));
  return {
    id: entry.createdAt,
    createdAt: entry.createdAt,
    direction: directionLabel(entry.direction, t),
    status: autosyncStatusLabel(entry.status, t),
    summary: parts.join(' · '),
    badgeKind: autosyncBadgeKind(entry.status),
    // E：跳过原因从摘要串里拆出来，单独走第二行小字（摘要串保留以兼容既有测试/调用方）
    skipReasonText: entry.skipReason !== undefined ? describeSkipReason(entry.skipReason, t) : undefined,
    conflictedSections: entry.conflictedSections,
    appliedSections: entry.appliedSections,
    warnings: entry.warnings,
    heldSections: entry.heldSections,
    forced: entry.forced,
    configIssue: entry.configIssue,
    error: entry.error,
    notifiedAt: entry.notifiedAt,
    hasDetail:
      (entry.conflictedSections !== undefined && entry.conflictedSections.length > 0) ||
      (entry.appliedSections !== undefined && entry.appliedSections.length > 0) ||
      (entry.heldSections !== undefined && entry.heldSections.length > 0) ||
      (entry.warnings !== undefined && entry.warnings.length > 0) ||
      entry.configIssue !== undefined ||
      entry.error !== undefined,
  };
}
