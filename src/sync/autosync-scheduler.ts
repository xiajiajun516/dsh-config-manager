/**
 * AutoSyncScheduler：宿主后台自动同步调度器（按同步通道独立调度）。
 *
 * 生命周期：
 *  - start()：读两个通道（git/webdav）的 autosync 配置；每个 enabled 通道启动独立定时器
 *    （按各自 interval）；延迟 2 分钟后对每个 enabled 通道执行一次「启动触发下载合并」
 *    （受各自 startupMinIntervalMs 阈值约束）。
 *  - stop()：清全部定时器、标记不再调度。
 *  - runOnce(channel)：对指定通道执行一次完整双向自动同步（§6.1 流程）。
 *
 * 双通道语义：git 与 webdav 的自动同步配置（enabled/interval/运行状态）各自独立，
 * 互不干扰；同一时刻至多执行一个通道的 runOnce（runs.register('autosync') 全局防重，
 * 避免两个引擎并发写本地配置），另一通道的定时触发在本轮结束后自然补跑。
 *
 * 「真·自动」（VS Code 式）两条即时通道（realtime=true 时生效）：
 *  - **本地改动即时上行**：SyncWatcher 监听本机可同步分区（watch-scope.ts 的清单，已排除
 *    sessions/、sync-autosync.json 等自写回声路径）→ 去抖后 trigger(channel,'local-change')；
 *  - **远端改动即时下行**：每 remoteCheckMs（缺省 60s，可 15s–1h）廉价探测一次远端是否有新快照
 *    → trigger(channel,'remote-poll')。定时器 interval 只作兜底。
 *
 * 核心逻辑（runOnce）：
 *  - 读该通道配置；若 !enabled → return
 *  - runs.register('autosync') 防重复；同 kind running → 跳过
 *  - readSyncConfig(该通道) → 按通道判定未配置（git 无 git.repoUrl / webdav 无 webdav.url）
 *    → 记 skipped(未配置) → return
 *  - Phase A: engine.merge() 三方合并 → 判定 needsReview（冲突/缺失依赖/Install/Error）
 *  - 冲突 → 只挡**下行**：跳过 Phase B（绝不写本地）+ 记 conflictedSections[]，
 *    但**继续**走到 Phase C（issue #79：远端冲突不该连坐「把本机配置推上去当备份」）
 *  - Phase B: 无冲突 → 按 risk.ts 的 classifyMergePlan 分流（audit-sync sync-F5）：
 *    低风险自动应用；medium 仅当 autoApplyTier='medium'（缺省）自动应用；
 *    high/未注册/冲突项**不自动应用**并进 conflictedSections（待人工确认，绝不静默）
 *    → engine.applyMergePlan(autoApply) 写入本地
 *  - Phase C: 完整双向 → engine.push() 上传。两处策略：
 *    ① 无冲突且推送被远端推进挡下 → skipped/partial + skipReason='conflict'（等人工）；
 *    ② conflictPolicy='local'（**只有用户显式选过才生效**；缺省 ask）且本轮有冲突**或仍有待裁决存量** → **不写本地**，
 *       改 engine.push({force:true}) 把本机版本推成新的远端最新（被覆盖的远端旧版本仍在远端历史快照里
 *       可回滚），状态记 partial + skipReason='conflict-kept-local'（绝不谎报 success）；
 *       SYN-05：首轮 / 远端有新快照时即使选了 local 也降级 ask 并记 forced=true（见
 *       resolveConflictPushPolicy）——这两个时刻覆盖远端等于替用户丢数据。
 *  - 收尾：写该通道 autosync-config（lastRunAt, lastRunStatus, consecutiveFailures,
 *    lastRunHistoryId, lastRunMessage/跳过原因 —— 每轮覆盖上一轮，绝不残留旧错误）
 *
 * 连续失败计数（issue #79 起）：只有**真的失败**（网络/传输/apply）才 +1；success / skipped /
 * partial 一律归零 —— 否则「2 次真失败 + 16 次跳过」会长期显示「连续失败 2 次」，把用户引向网络排查。
 * 连续失败 ≥ 3 → host.log.warn 通知 + 记 notifiedAt。
 */
import crypto from 'node:crypto';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Logger } from '../utils/logger.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { SectionId } from '../schema/types.ts';
import { withOperationRunContext, type RunRegistry } from '../core/run-registry.ts';
import type { JournalRunContext } from '../core/phase3-host.ts';
import type { SyncEngine } from './sync-engine.ts';
import type { SyncSnapshotMeta } from './transport.ts';
import type { MutationLockPort, MutationLockContext } from '../utils/env-lock.ts';
import { withMutationLock, LOCK_BLOCK_MESSAGE, lockSkipToken } from '../utils/env-lock.ts';
import { engineMsg } from './messages.ts';
import {
  readAutosyncConfig, writeAutosyncConfig, clampRemoteCheckMs,
  DEFAULT_AUTOSYNC_REALTIME, DEFAULT_AUTOSYNC_REMOTE_CHECK_MS, DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
  DEFAULT_AUTOSYNC_CONFLICT_POLICY,
} from './autosync-config.ts';
import type { AutosyncConfig, AutosyncInterval } from './autosync-config.ts';
import { readSyncConfigFor, isGitConfig, isWebDavConfig, isS3Config, isGistConfig, SYNC_CHANNELS } from './sync-config.ts';
import type { SyncConfig, SyncConfigIssue, SyncTransportType } from './sync-config.ts';
import type { AutosyncV2RoundFn } from './v2/coordinator/host-autosync.ts';
import type { RemoteChangeProbe, RemoteChangeProbeResult } from './v2/coordinator/types.ts';
import { readSyncHistory, appendAutosyncEntry, markAutosyncNotified } from './sync-history.ts';
import { loadSyncState } from './sync-state.ts';
// issue #155：未生效项的判据只有一处实现（`sectionId` 才是真分区 id，`adapter` 不是）
import { ineffectiveSectionsOf } from './unlanded.ts';
import { repeatHistorySignature } from './autosync-repeat.ts';
import { classifyMergePlan } from './risk.ts';
import type { AutosyncHistoryEntry } from './sync-history.ts';
import type { AutosyncConflictPolicy } from './autosync-config.ts';
import type { MergePlan, MergePlanReport } from './merge.ts';
import type { SyncApplyPlan } from './risk.ts';
import { SyncWatcher } from './sync-watcher.ts';
import { buildWatchTargets } from './watch-scope.ts';
import { RoundExportCache } from './round-export-cache.ts';
import {
  DEFAULT_LOCK_RETRY_BASE_MS,
  MAX_LOCK_RETRY_ATTEMPTS,
  computeLockRetryDelayMs,
  computeNextRetryIso,
  effectiveTimerDelayMs,
  isScheduledTriggerDuringBackoff,
  isTransientLockSkipReason,
} from './autosync-backoff.ts';

/** BUG-13：检测 `<syncDir>/v2/baseline/*.json` 是否存在；存在说明 Sync v2 已激活，应互斥停用 v1 调度器。 */
function hasV2BaselineOnDisk(syncDir: string): boolean {
  try {
    return readdirSync(join(syncDir, 'v2', 'baseline')).some((name) => name.endsWith('.json'));
  } catch {
    return false;
  }
}

/** 间隔 → ms 换算（§4.3） */
export function intervalToMs(interval: AutosyncInterval): number {
  const table: Record<AutosyncInterval, number> = {
    '5m': 5 * 60 * 1000,
    '15m': 15 * 60 * 1000,
    '30m': 30 * 60 * 1000,
    '60m': 60 * 60 * 1000,
    '6h': 6 * 60 * 60 * 1000,
    '12h': 12 * 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
  };
  return table[interval];
}

/**
 * 启动触发检查并满足阈值（now - lastSuccessAt >= startupMinIntervalMs）？
 * lastSuccessAt 为 undefined / '' / 不可解析（从未成功同步或旧配置无该字段）→ true（立即跑启动轮）。
 */
export function shouldTriggerStartupRun(
  lastSuccessAt: string | undefined,
  startupMinIntervalMs: number,
  nowMs: number = Date.now(),
): boolean {
  if (lastSuccessAt === undefined || lastSuccessAt === '') return true;
  const lastMs = Date.parse(lastSuccessAt);
  if (Number.isNaN(lastMs)) return true;
  return nowMs - lastMs >= startupMinIntervalMs;
}

/** issue #227：启动触发延迟 2 分钟，避开宿主插件激活期；内部常量，不做成配置项。 */
export const STARTUP_TRIGGER_DELAY_MS = 2 * 60 * 1000;

/**
 * 审计 AS2-4：自动同步的失败原因会进持久化台账（`lastRunMessage`）、历史条目、通知与界面，
 * 必须自带长度上限 —— 一轮里几十个分区都失败时，未截断的多项拼接会把台账写成一篇日志。
 * 上限是**整条字符串**（含截断标记）的硬上限，UTF-16 长度计。
 */
const APPLY_ERROR_MAX_CHARS = 800;

/**
 * 按码点截断到给定 UTF-16 长度预算内：`for...of` 迭代码点，绝不切出孤立代理对（审计 FS-1）。
 * 用 `slice` 直接切会让 emoji/生僻字变成半个代理对，落进台账后 JSON 转义成 `\ud83c` 之类垃圾。
 */
function truncateToBudget(text: string, budget: number): string {
  let out = '';
  let used = 0;
  for (const ch of text) {
    if (used + ch.length > budget) break;
    out += ch;
    used += ch.length;
  }
  return out;
}

/**
 * 把多项失败原因拼成一条有界字符串：优先**整项保留**，绝不切半个项（审计 FS-2）；
 * 唯一例外是首项自身就超限 —— 此时必须保留它的前缀，否则台账里只剩一个 `(+N)`、诊断信息全丢（审计 FS-1）。
 *
 * `(+N)` = **未能完整保留的项数**（整项被丢弃的 + 被截断的那一项），也计入 800 上限；
 * 标记用本地化无关的 ASCII：本文件不在字典写域内（禁改 `src/sync/messages.ts` 等目录文件），
 * 而 `src/**` 的中文字面量会被 i18n 守卫判成缺陷。
 */
function joinReasonsBounded(parts: readonly string[]): string {
  const items = parts.filter((p) => p.length > 0);
  const joined = items.join('; ');
  if (joined.length <= APPLY_ERROR_MAX_CHARS) return joined;
  // 最坏情况标记（所有项都没能完整保留）先预留出来，保证「内容 + 标记」整体不越界。
  const budget = Math.max(0, APPLY_ERROR_MAX_CHARS - `(+${items.length})`.length);
  const kept: string[] = [];
  let used = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i] as string;
    const cost = (kept.length > 0 ? 2 : 0) + item.length;
    if (used + cost <= budget) {
      kept.push(item);
      used += cost;
      continue;
    }
    const marker = `(+${items.length - i})`;
    if (kept.length > 0) return `${kept.join('; ')}${marker}`;
    return `${truncateToBudget(item, budget)}${marker}`;
  }
  return kept.join('; ');
}

/** runOnce 执行结果 */
export interface AutosyncRunResult {
  status: 'success' | 'skipped' | 'failed' | 'partial';
  direction: 'pull' | 'push' | 'both' | 'none';
  skipReason?: string;
  conflictedSections?: SectionId[];
  appliedSections?: SectionId[];
  pushedSnapshotId?: string;
  pulledSnapshotId?: string;
  error?: string;
  historyId: string;
  consecutiveFailures: number;
  /**
   * SYN-05：本轮 ask 是**被强制**的（首轮或远端有新快照），不是用户选的 ask。
   * 界面据此说清「这次没让你选」，避免用户以为自己的 local 设置失效了。
   */
  forced?: boolean;
  /**
   * SEC-03：本轮 skipReason='unconfigured' 时，已落盘配置为何被读侧丢弃（地址被白名单拒绝）。
   * 缺省 undefined = 真的没配。有值就必须让用户看见 —— 否则「保存过却被拒」和
   * 「从来没配」在界面上长得一模一样，用户会反复重填同一个被拒地址。
   */
  configIssue?: string;
  /**
   * issue #136：本轮下行**实际产生的告警**（例：patch 行里被脱敏剥空的叶子已保留本机值、
   * 叶级未裁决冲突被扣下）。非空 = 有内容没落地，终态不得再报成「成功且零告警」。
   */
  warnings?: string[];
  /** issue #136：本轮被保留待裁决的叶级冲突所在分区（与 warnings 同源，供界面定位）。 */
  heldSections?: SectionId[];
}

/**
 * SYN-05：本轮冲突（下行冲突）该不该 force push —— 唯一判定点。
 *
 * 规则（缺省 ask 之上再加两道高危闸）：
 *  - 用户没选过策略 → 用缺省（ask）；
 *  - **首轮**（从未跑过）或**远端有新快照**：即使显式选了 'local' 也强制降级 ask（forcedAsk）——
 *    这两个时刻正是「远端最新改动只在历史快照里」的事故现场，静默覆盖等于替用户丢数据；
 *    降级记 forced，界面才能说清「这次没按你的 local 走」；
 *  - 只有「显式 local + 非高危时刻 + 真有冲突」才 force；
 *  - 「真有冲突」= **本轮新判出的冲突** ∪ **磁盘上仍在等裁决的分区**（`held`，issue #146 F9）：
 *    local 是用户的**长期决定**，不能只对本轮新冲突生效 —— 否则上一轮攒下的待裁决永远等不到结论，
 *    每轮都「不推也不报错」地空转（用户明明选了「本机优先」）。只读条数、不读内容，判定仍是纯函数。
 *
 * 纯函数（无状态、无 I/O）：调度层与单测共用同一份判定，避免两处各写一遍阈值。
 */
export function resolveConflictPushPolicy(args: {
  configuredPolicy?: AutosyncConflictPolicy;
  firstRun: boolean;
  remoteNew: boolean;
  conflicted: number;
  /** 磁盘上仍在等裁决的分区数（缺省 0 = 只看本轮冲突；读不到状态也按 0 处理，绝不因此 force）。 */
  held?: number;
}): { policy: AutosyncConflictPolicy; force: boolean; forcedAsk: boolean } {
  const configured = args.configuredPolicy ?? DEFAULT_AUTOSYNC_CONFLICT_POLICY;
  // forcedAsk 只描述「用户选了 local，但本轮被降级」——缺省 ask 不算被强制（那不是用户的决定被推翻）。
  const forcedAsk = configured === 'local' && (args.firstRun || args.remoteNew);
  const policy: AutosyncConflictPolicy = forcedAsk ? 'ask' : configured;
  const outstanding = args.conflicted + (args.held ?? 0);
  return { policy, force: policy === 'local' && outstanding > 0, forcedAsk };
}

/**
 * runOnce 的触发语义（只影响「做什么」的两个分支，不改变同步流程本身）。
 * reason 只进日志，用来说明这一轮是被谁叫醒的（排障时能区分「定时兜底」与「真有事发生」）。
 */
export interface AutosyncRunOptions {
  /** true = 启动触发轮次（支持先下行合并，再在无越权冲突策略保护下推送离线本地改动）。 */
  startup?: boolean;
  /** 触发来源：interval / remote-poll / local-change / manual / startup / enable-toggle / unlanded-retry。 */
  reason?: string;
}

/** watcher 工厂入参（缺省实现 = 真实 SyncWatcher；测试注入内存实现）。 */
export interface WatcherFactoryOptions {
  homeDir: string;
  osHomeDir?: string;
  profile: string | undefined;
  log: Logger;
  /** 一批本地改动落地（已去抖）→ 交给调度器触发一轮同步。 */
  onFlush: (changed: readonly string[]) => void;
}

/** Phase 1（只读预检）的产出：要么本轮无事可做（skip），要么带回给 Phase A/B/C 的检测结论。 */
type AutosyncDetectOutcome =
  | { kind: 'skip'; result: AutosyncRunResult }
  | { kind: 'work'; engine: SyncEngine; remoteNew: boolean; localDirty: boolean; firstRun: boolean };

export interface AutoSyncSchedulerOptions {
  syncDir: string;
  host: { log: Logger };
  /** 注入 SyncEngine 构造器：已废弃（Batch 4 随 v1 引擎整体移除），仅兼容未迁移的单测。 */
  makeSyncEngine?: (cfg: SyncConfig) => SyncEngine;
  /** 消息翻译器 */
  msg: MsgFunc;
  runs: RunRegistry;
  /** 时间源（测试注入） */
  now?: () => Date;
  /** 注入 autosync-config 读写（按通道；测试可内存实现） */
  readConfig?: (channel: SyncTransportType) => Promise<AutosyncConfig>;
  writeConfig?: (channel: SyncTransportType, cfg: AutosyncConfig) => Promise<void>;
  /** 注入 sync-config 读取（按通道） */
  /**
   * SEC-03：可选第二参收集「读侧被丢弃的配置成因」。既有注入实现（单参闭包）依然合法 ——
   * 少一个参数不是类型错误，缺省接线才负责真正回填。
   */
  readSyncConfigFn?: (channel: SyncTransportType, issues?: SyncConfigIssue[]) => Promise<SyncConfig | null>;
  /** 注入 sync-history 读写 */
  readHistoryFn?: () => Promise<Awaited<ReturnType<typeof readSyncHistory>>>;
  appendHistoryFn?: (entry: AutosyncHistoryEntry) => Promise<void>;
  /** 注入计时器（测试用；缺省 setInterval/clearInterval） */
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (timer: ReturnType<typeof setTimeout>) => void;
  /**
   * 远端新快照检测（§3.2「下载=检测到远端新快照才拉取」）。
   * 缺省：若 engine 实现了 hasNewRemoteSnapshot() 则调用；否则视为 true（保持旧行为=每次拉取）。
   * `listed` = 本轮已取到的远端列表（查加密快照时顺手拿到）—— 传下去就不必再 list 一次。
   */
  detectRemoteNew?: (engine: SyncEngine, listed?: readonly SyncSnapshotMeta[]) => Promise<boolean>;
  /**
   * 本地配置变化检测（§3.1「上传=本地改动才推」）。
   * 缺省：若 engine 实现了 hasLocalChanges() 则调用；否则视为 true（保持旧行为=每次都推）。
   */
  detectLocalChange?: (engine: SyncEngine) => Promise<boolean>;
  /** Phase 2 跨进程环境锁端口（可选注入；缺省无锁环境——自动同步 apply（写本地配置）属 GLOBAL mutation） */
  mutationLock?: MutationLockPort;
  /** Phase 3 SAFE MODE：注入同步谓词（被挡 → autosync skip），供 withMutationLock isBlocked 用。 */
  isBlocked?: () => boolean;
  /** Phase 3 recovery（可选注入）：apply/push 包 intent journal（P0-A 接线）。 */
  phase3Recovery?: {
    runExternalIntent(opts: {
      operationType: string;
      lockCtx: MutationLockContext;
      intent: { adapter: string; ref: string; kind: string };
      /**
       * 审计 P0-23：上下文与 runJournaled **共用同一份绑定面**（含 recordRollback）。
       * 自动同步 apply 必须把它透传给 applyMergePlan，否则引擎内部完成的整体回滚
       * 会被 executeImportPlan 正常返回，最终被记成 COMMITTED（已回滚却报成功）。
       */
      fn: (ctx?: JournalRunContext) => Promise<unknown>;
    }): Promise<{ operationId: string; result: unknown }>;
  };
  /**
   * 家目录（= DSH 的 $DSH_HOME）。提供时才启用「本地改动即时上行」的文件监听；
   * 缺省（测试/未接线）→ 只靠定时器与远端轮询，行为退化为改造前。
   */
  homeDir?: string;
  /** 系统主目录（`~`）：提供时自动补充 `~/.agents/skills` 与 `~/.agents/AGENTS.md` 监听。 */
  osHomeDir?: string;
  /** 当前 profile（决定监听 profiles/<profile>/ 下的组合 patch 与插件清单）。 */
  profile?: string;
  /** 注入 watcher 工厂（缺省 = 真实 SyncWatcher；测试可传内存实现）。 */
  makeWatcher?: (opts: WatcherFactoryOptions) => SyncWatcher;
  /** Phase 3：注入 Sync v2 自动同步执行器（提供时非 Gist 通道默认走 Sync v2，不再因 v2 基线自抑）。 */
  runV2Round?: AutosyncV2RoundFn;
  /**
   * 廉价远端变化探测（2026-12-18-autosync-cheap-poll）：
   * 仅提供时启用「检查与执行分离」；缺省（旧调用/测试）保持既有完整轮行为。
   */
  probeRemoteChange?: RemoteChangeProbe;
  /** 触发合并窗口（ms）：连续保存/连续远端探测只跑一轮。缺省 3000。 */
  minTriggerGapMs?: number;
  /** J 项：短暂环境锁阻塞后补偿重试基础延迟（ms；缺省 DEFAULT_LOCK_RETRY_BASE_MS=15s，测试可注入小值） */
  lockRetryDelayMs?: number;
  /**
   * 读磁盘上仍在等裁决的分区（issue #146 F9）。缺省读 `<syncDir>/sync-state.json` 的 pendingMerge，
   * 与 SyncEngine 的 stateDir 同源（装配处两处都是 syncDir）；测试注入内存实现，免碰真实文件。
   * 读失败 → 空数组（判定退回「只看本轮冲突」的老口径），绝不因为读不到状态就 force。
   */
  readPendingMerge?: () => Promise<readonly SectionId[]>;
  /**
   * 读磁盘上「上一轮没完整落地」的分区（issue #155）。缺省读 `<syncDir>/sync-state.json` 的
   * `unlandedSections`（与引擎 stateDir 同源）；测试注入内存实现，免碰真实文件。
   * 读失败 → 空数组（本轮结论仍由 applyReport.ineffective 给出），绝不因为读不到就当成「全都落地了」再宣称成功。
   */
  readUnlandedSections?: () => Promise<readonly SectionId[]>;
}

export class AutoSyncScheduler {
  private readonly syncDir: string;
  private readonly host: { log: Logger };
  private readonly makeSyncEngine?: (cfg: SyncConfig) => SyncEngine;
  private readonly runs: RunRegistry;
  private readonly now: () => Date;
  private readonly readConfig: (channel: SyncTransportType) => Promise<AutosyncConfig>;
  private readonly writeConfig: (channel: SyncTransportType, cfg: AutosyncConfig) => Promise<void>;
  private readonly readSyncConfigFn: (channel: SyncTransportType, issues?: SyncConfigIssue[]) => Promise<SyncConfig | null>;
  private readonly readHistoryFn: () => Promise<Awaited<ReturnType<typeof readSyncHistory>>>;
  private readonly appendHistoryFn: (entry: AutosyncHistoryEntry) => Promise<void>;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
  private readonly detectRemoteNew: (engine: SyncEngine, listed?: readonly SyncSnapshotMeta[]) => Promise<boolean>;
  private readonly detectLocalChange: (engine: SyncEngine) => Promise<boolean>;
  private readonly mutationLock: MutationLockPort | undefined;
  private readonly isBlocked: (() => boolean) | undefined;
  private readonly phase3Recovery: { runExternalIntent(opts: { operationType: string; lockCtx: MutationLockContext; intent: { adapter: string; ref: string; kind: string }; fn: (ctx?: JournalRunContext) => Promise<unknown> }): Promise<{ operationId: string; result: unknown }> } | undefined;
  /** 本次 runOnce 由 withMutationLock 取得的下游锁上下文（供 apply/push journal-wrap），非线程级。 */
  private lockCtxForJournal: MutationLockContext | null = null;

  /** 每通道一个定时器（git/webdav 各自 enabled 时独立排期）。 */
  private readonly timers = new Map<SyncTransportType, ReturnType<typeof setTimeout>>();
  /** realtime 通道的远端轮询定时器：与 interval 定时器**分开**，否则每次轮询都会重置兜底间隔。 */
  private readonly remoteTimers = new Map<SyncTransportType, ReturnType<typeof setTimeout>>();
  /** 本地改动监听（只有 enabled && realtime 的通道才挂；全关 → null）。 */
  private watcher: SyncWatcher | null = null;
  /** 当前需要监听的通道（setupWatchers 计算）。 */
  private realtimeChannels: SyncTransportType[] = [];
  /**
   * 运行期到达的触发：本轮收尾后立刻补跑（绝不并发写本地配置，也绝不丢）。
   * **每通道各存一个**：单槽字段会让后到的通道覆盖先到的（审计实测：git 运行期间 webdav 的
   * remote-poll 被 git 的 local-change 覆盖 ⇒ 该通道这一轮触发永久丢失，违反上面那句「绝不丢」）。
   */
  private readonly pendingTriggers = new Map<SyncTransportType, string>();
  /** 上次开始运行的时刻（trigger 的最小间隔合并用）。 */
  private readonly lastRunAtMs = new Map<SyncTransportType, number>();
  /** 因最小间隔被推迟的触发（每通道至多一个）。 */
  private readonly gapTimers = new Map<SyncTransportType, ReturnType<typeof setTimeout>>();
  private readonly homeDir: string | undefined;
  private readonly osHomeDir: string | undefined;
  private readonly profile: string | undefined;
  private readonly makeWatcher: ((opts: WatcherFactoryOptions) => SyncWatcher) | undefined;
  private readonly runV2Round: AutosyncV2RoundFn | undefined;
  private readonly probeRemoteChange: RemoteChangeProbe | undefined;
  /** 每通道上次已确认观察到的远端不透明令牌（内存；scope 已含配置/凭据/分区指纹）。 */
  private readonly observedRemoteTokens = new Map<SyncTransportType, string>();
  private readonly minTriggerGapMs: number;
  private readonly lockRetryBaseMs: number;
  private readonly readPendingMerge: () => Promise<readonly SectionId[]>;
  /** issue #155：未落地相关的用户可见说明要走目录（引擎侧文案键同名）；缺省直接回 key。 */
  private readonly msg: MsgFunc;
  /** issue #155：磁盘上未落地的分区（与 readPendingMerge 同源、同样可注入） */
  private readonly readUnlandedSections: () => Promise<readonly SectionId[]>;
  /** J 项：内存中缓存各通道的退避截止时间，供 trigger() 同步过滤后台轮询 */
  private readonly nextRetryAtMs = new Map<SyncTransportType, number>();
  /** J 项：因短暂环境锁阻塞（mutation-locked）而未落定的脏通道，待定时重试或下轮轮询补扫 */
  private readonly pendingDirtyChannels = new Set<SyncTransportType>();
  private readonly lockRetryTimers = new Map<SyncTransportType, ReturnType<typeof setTimeout>>();
  private readonly lockRetryAttempts = new Map<SyncTransportType, number>();
  /** SEC-03：已 warn 过的「地址被拒」成因（键 = 通道 + 成因文本），进程内去重。 */
  private readonly reportedConfigIssues = new Set<string>();
  /** issue #227：启动触发首轮的延迟定时器（未触发时由 stop() 清除）。 */
  private startupTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  private running = false;
  /**
   * P1（2026-11-14 真机事故）：上一轮真正落盘的历史签名，见 autosync-repeat.ts。
   * 与本轮签名相同 → 这一轮不追加历史（同一结论连续播报把 200 条历史刷满、首页变成
   * 每 1 分钟一条的噪音）；但 lastRunAt / lastRunStatus / 跳过计数仍逐轮刷新。
   */
  private repeatSignature: string | null = null;
  /** 本轮历史是否被压掉 —— writeFinalConfig 据此保留上一条真记录的 lastRunHistoryId。 */
  private historyDeduped = false;

  constructor(opts: AutoSyncSchedulerOptions) {
    this.syncDir = opts.syncDir;
    this.msg = opts.msg;
    this.host = opts.host;
    this.makeSyncEngine = opts.makeSyncEngine;
    this.runs = opts.runs;
    this.now = opts.now ?? (() => new Date());
    this.readConfig = opts.readConfig ?? ((channel) => readAutosyncConfig(this.syncDir, channel));
    this.writeConfig = opts.writeConfig ?? ((channel, cfg) => writeAutosyncConfig(this.syncDir, channel, cfg));
    this.readSyncConfigFn = opts.readSyncConfigFn ?? ((channel, issues) => readSyncConfigFor(this.syncDir, channel, issues));
    this.readHistoryFn = opts.readHistoryFn ?? (() => readSyncHistory(this.syncDir));
    this.appendHistoryFn = opts.appendHistoryFn ?? ((entry) => appendAutosyncEntry(this.syncDir, entry));
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t));
    this.mutationLock = opts.mutationLock;
    this.isBlocked = opts.isBlocked;
    this.phase3Recovery = opts.phase3Recovery;
    this.detectRemoteNew = opts.detectRemoteNew ?? defaultDetectRemoteNew;
    this.detectLocalChange = opts.detectLocalChange ?? defaultDetectLocalChange;
    this.homeDir = opts.homeDir;
    this.osHomeDir = opts.osHomeDir;
    this.profile = opts.profile;
    this.makeWatcher = opts.makeWatcher ?? defaultMakeWatcher;
    this.runV2Round = opts.runV2Round;
    this.probeRemoteChange = opts.probeRemoteChange;
    this.minTriggerGapMs = opts.minTriggerGapMs ?? 3000;
    this.lockRetryBaseMs = opts.lockRetryDelayMs ?? DEFAULT_LOCK_RETRY_BASE_MS;
    this.readPendingMerge = opts.readPendingMerge ?? (async () => {
      try {
        return (await loadSyncState(this.syncDir)).pendingMerge?.sections ?? [];
      } catch {
        return [];
      }
    });
    this.readUnlandedSections = opts.readUnlandedSections ?? (async () => {
      try {
        return (await loadSyncState(this.syncDir)).unlandedSections ?? [];
      } catch {
        return [];
      }
    });
  }

  /**
   * 追加一条自动同步历史（自动带上触发通道；0x 安全：绝不覆盖调用方显式 transport）。
   *
   * SYN-05：额外允许 forced（本轮 ask 是被强制的）。该字段不在 sync-history.ts 的
   * AutosyncHistoryEntry 里（那是另一个模块的公开契约，本轮不扩），但读写两侧都按普通对象
   * 原样透传（readSyncHistory 逐条 cast），所以运行时可稳定往返；界面按「字段有无」渲染。
   */
  /**
   * 写一条自动同步历史。
   *
   * 去重（`repeatHistorySignature` 命中）时**只刷新「上次运行」、不追加历史**，因此
   * `entry.failureCountAtRun` 的语义是「**首次观察到该结论时**的连续失败计数」——
   * 同一结论连续出现时台账里的数字停在首轮，而 `lastRun.consecutiveFailures` 会继续涨，
   * 于是界面可能显示「历史：失败 1 次 / 状态：连续失败 2 次」。这是有意的：历史记的是
   * 这一条结论何时第一次成立，不是每轮都复写一遍（审计 FS-3：语义注释，不改行为）。
   */
  private async appendHistory(
    channel: SyncTransportType,
    entry: AutosyncHistoryEntry & { forced?: boolean; configIssue?: string },
  ): Promise<void> {
    const signature = repeatHistorySignature(channel, entry);
    if (signature !== null && signature === this.repeatSignature) {
      // 同一状态的第 N 轮（典型：远端快照一直比基线新，60s 轮询每轮都撞同一份冲突）。
      // 不写 sync-history、也不写首页统一历史；但这一轮仍要刷新「上次运行」，
      // 否则界面会停在几十分钟前的 lastRunAt，用户以为自动同步停了。
      this.historyDeduped = true;
      return;
    }
    this.repeatSignature = signature;
    this.historyDeduped = false;
    await this.appendHistoryFn({ ...entry, transport: channel });
  }

  /**
   * SEC-03：「地址被拒」是持久状态，而自动同步每 interval（缺省 60s）就转一圈 ——
   * 每轮打一条日志等于把日志刷成噪音。同一 (通道 + 成因) 只 warn 一次。
   * 用户改了配置后成因文本会变（message 带真实地址/原因），自然再报一次。
   */
  private reportConfigIssue(channel: SyncTransportType, detail: string): void {
    const key = channel + '/' + detail;
    if (this.reportedConfigIssues.has(key)) return;
    this.reportedConfigIssues.add(key);
    this.host.log.warn(`自动同步已跳过（${channel}）：同步通道配置被安全校验拒绝，请重新填写地址（${detail}）`);
  }

  /** 启动：读两个通道配置 → enabled 通道各自排定时器 → 2 分钟后对每个 enabled 通道执行一次启动触发。 */
  start(): void {
    if (this.stopped) return;
    if (this.runV2Round === undefined && hasV2BaselineOnDisk(this.syncDir)) {
      this.stop();
      this.host.log.info('Sync v2 baseline detected; v1 AutoSyncScheduler suppressed to prevent dual-scheduler contention');
      return;
    }
    this.refreshTimers();
    this.startupTimer = this.setTimer(() => {
      this.startupTimer = undefined;
      if (this.stopped) return;
      void this.startupRuns();
    }, STARTUP_TRIGGER_DELAY_MS);
  }

  /** 停止：清全部定时器、拆掉文件监听、标记不再调度；正在执行的任务允许自然结束。 */
  stop(): void {
    this.stopped = true;
    if (this.startupTimer !== undefined) {
      this.clearTimer(this.startupTimer);
      this.startupTimer = undefined;
    }
    for (const timer of this.timers.values()) this.clearTimer(timer);
    this.timers.clear();
    for (const timer of this.remoteTimers.values()) this.clearTimer(timer);
    this.remoteTimers.clear();
    for (const timer of this.gapTimers.values()) this.clearTimer(timer);
    this.gapTimers.clear();
    for (const timer of this.lockRetryTimers.values()) this.clearTimer(timer);
    this.lockRetryTimers.clear();
    this.pendingTriggers.clear();
    this.pendingDirtyChannels.clear();
    this.lockRetryAttempts.clear();
    this.nextRetryAtMs.clear();
    this.watcher?.stop();
    this.watcher = null;
    this.realtimeChannels = [];
  }

  /** 重新加载配置（路由 POST /sync/autosync 后调用；重排所有通道定时器）。 */
  async reload(): Promise<void> {
    if (this.stopped) return;
    if (this.runV2Round === undefined && hasV2BaselineOnDisk(this.syncDir)) {
      this.stop();
      return;
    }
    this.nextRetryAtMs.clear();
    this.refreshTimers();
  }

  private syncRetryCache(channel: SyncTransportType, lastRunNextRetryAt: string | undefined): void {
    if (lastRunNextRetryAt === undefined || lastRunNextRetryAt === '') {
      this.nextRetryAtMs.delete(channel);
      return;
    }
    const ms = Date.parse(lastRunNextRetryAt);
    if (Number.isNaN(ms)) this.nextRetryAtMs.delete(channel);
    else this.nextRetryAtMs.set(channel, ms);
  }

  private clearDirtyRetry(channel: SyncTransportType): void {
    this.pendingDirtyChannels.delete(channel);
    this.lockRetryAttempts.delete(channel);
    const existing = this.lockRetryTimers.get(channel);
    if (existing !== undefined) {
      this.clearTimer(existing);
      this.lockRetryTimers.delete(channel);
    }
  }

  private scheduleDirtyLockRetry(channel: SyncTransportType): void {
    this.pendingDirtyChannels.add(channel);
    if (this.stopped) return;
    const prevTimer = this.lockRetryTimers.get(channel);
    if (prevTimer !== undefined) {
      this.clearTimer(prevTimer);
      this.lockRetryTimers.delete(channel);
    }
    const attempt = (this.lockRetryAttempts.get(channel) ?? 0) + 1;
    this.lockRetryAttempts.set(channel, attempt);
    if (attempt > MAX_LOCK_RETRY_ATTEMPTS) return;
    const delayMs = computeLockRetryDelayMs(this.lockRetryBaseMs, attempt);
    const timer = this.setTimer(() => {
      this.lockRetryTimers.delete(channel);
      if (this.stopped) return;
      this.trigger(channel, 'local-change');
    }, delayMs);
    (timer as unknown as { unref?: () => void })?.unref?.();
    this.lockRetryTimers.set(channel, timer);
  }

  private refreshTimers(): void {
    this.scheduleIntervalTimers();
    this.scheduleRemoteTimers();
    void this.setupWatchers();
  }

  /**
   * 外部触发一次运行（本地改动 / 远端探测 / 另一通道让位）。
   *
   * - 正在跑 → 记进 pendingTriggers（按通道去重，同通道后来的 reason 覆盖先前的），本轮收尾后**逐通道立刻补跑**
   *   （不并发写本地配置，也绝不丢 —— 单槽时代后到的通道会吃掉先到的 → 该通道这轮触发永久丢失）；
   * - 距上次开始不足 minTriggerGapMs → 合并成一次（连续保存只跑一轮，每通道至多一个定时器）。
   */
  trigger(channel: SyncTransportType, reason: string = 'manual'): void {
    if (this.stopped) return;
    const nowMs = this.now().getTime();
    if (isScheduledTriggerDuringBackoff(this.nextRetryAtMs.get(channel), nowMs, reason)) {
      return;
    }
    if (this.running) {
      if (reason === 'local-change') this.pendingDirtyChannels.add(channel);
      const prev = this.pendingTriggers.get(channel);
      if (!(prev === 'local-change' && reason === 'remote-poll')) {
        this.pendingTriggers.set(channel, reason);
      }
      return;
    }
    const waitMs = this.minTriggerGapMs - (nowMs - (this.lastRunAtMs.get(channel) ?? 0));
    if (waitMs > 0) {
      if (this.gapTimers.has(channel)) return;
      const timer = this.setTimer(() => {
        this.gapTimers.delete(channel);
        this.trigger(channel, reason);
      }, waitMs);
      this.gapTimers.set(channel, timer);
      return;
    }
    void this.runOnce(channel, { reason }).catch((err) => {
      this.host.log.error(`自动同步触发失败（${channel}/${reason}）`, { error: err instanceof Error ? err.message : String(err) });
    });
  }

  /**
   * 兜底间隔定时器：每个 enabled 通道按各自 interval 排一次性定时器，触发后**只重排自己**。
   *
   * 早期实现是「清掉全部通道再统一重排」：webdav 5m 每跑一轮就把 git 30m 的定时器清掉重排，
   * 30m 永远等不到 → 纯定时器模式下慢通道永久饥饿（审计 P5-1，虚拟时钟 180min 实测 git 只跑 1 次）。
   */
  private scheduleIntervalTimers(): void {
    for (const timer of this.timers.values()) this.clearTimer(timer);
    this.timers.clear();
    // 通道清单唯一来源 = SYNC_CHANNELS（此前同一数组在本文件写了两遍：漏改一处即某通道永不排期）
    for (const channel of SYNC_CHANNELS) this.scheduleChannelTimer(channel);
  }

  /** 单个通道的一次性 interval 排期（触发后只重排这一个通道；失败退避期间拉长到 lastRunNextRetryAt）。 */
  private scheduleChannelTimer(channel: SyncTransportType): void {
    const existing = this.timers.get(channel);
    if (existing !== undefined) this.clearTimer(existing);
    this.timers.delete(channel);
    void this.readConfig(channel).then((cfg) => {
      if (this.stopped || !cfg.enabled) return;
      this.syncRetryCache(channel, cfg.lastRunNextRetryAt);
      const ms = effectiveTimerDelayMs(intervalToMs(cfg.interval), cfg.lastRunNextRetryAt, this.now().getTime());
      const timer = this.setTimer(() => {
        // 一次性定时器：触发后立即从表移除，避免 reload() 清理到已失效的句柄
        this.timers.delete(channel);
        if (this.stopped) return;
        const nowMs = this.now().getTime();
        const hadDirty = this.pendingDirtyChannels.has(channel);
        const nextReason = hadDirty ? 'local-change' : 'interval';
        if (!hadDirty && isScheduledTriggerDuringBackoff(this.nextRetryAtMs.get(channel), nowMs, 'interval')) {
          this.scheduleChannelTimer(channel);
          return;
        }
        void this.runOnce(channel, { reason: nextReason })
          .catch((err) => {
            this.host.log.error(`自动同步定时触发失败（${channel}）`, { error: err instanceof Error ? err.message : String(err) });
          })
          .then(() => {
            // 只重排自己的 interval 定时器（远端轮询有自己的节奏，别的通道也不得被本通道重置）
            if (!this.stopped) this.scheduleChannelTimer(channel);
          });
      }, ms);
      this.timers.set(channel, timer);
    }).catch(() => { /* 读配置失败静默 */ });
  }

  /**
   * realtime 通道的远端轮询：按 channel 独立排一次性定时器，不因另一通道触发重置别人，
   * 并在连续失败时随 lastRunNextRetryAt 指数退避（J 项，避免固定节奏失败风暴）。
   */
  private scheduleRemoteTimers(): void {
    for (const timer of this.remoteTimers.values()) this.clearTimer(timer);
    this.remoteTimers.clear();
    for (const channel of SYNC_CHANNELS) this.scheduleRemoteChannelTimer(channel);
  }

  private scheduleRemoteChannelTimer(channel: SyncTransportType): void {
    const existing = this.remoteTimers.get(channel);
    if (existing !== undefined) this.clearTimer(existing);
    this.remoteTimers.delete(channel);
    void this.readConfig(channel).then((cfg) => {
      if (this.stopped || !cfg.enabled || !(cfg.realtime ?? DEFAULT_AUTOSYNC_REALTIME)) return;
      this.syncRetryCache(channel, cfg.lastRunNextRetryAt);
      const baseMs = clampRemoteCheckMs(cfg.remoteCheckMs ?? DEFAULT_AUTOSYNC_REMOTE_CHECK_MS);
      const ms = effectiveTimerDelayMs(baseMs, cfg.lastRunNextRetryAt, this.now().getTime());
      const timer = this.setTimer(() => {
        this.remoteTimers.delete(channel);
        if (this.stopped) return;
        const nextReason = this.pendingDirtyChannels.has(channel) ? 'local-change' : 'remote-poll';
        this.trigger(channel, nextReason);
        // 固定节奏：只重排当前这一条通道（避免某通道重置别的通道，P5-1 同理）
        if (!this.stopped) this.scheduleRemoteChannelTimer(channel);
      }, ms);
      this.remoteTimers.set(channel, timer);
    }).catch(() => { /* 读配置失败静默 */ });
  }

  /** 按「enabled && realtime」重算监听集合：需要就挂、全关就拆（绝不留下空转句柄）。 */
  private async setupWatchers(): Promise<void> {
    const realtime: SyncTransportType[] = [];
    for (const channel of SYNC_CHANNELS) {
      try {
        const cfg = await this.readConfig(channel);
        if (cfg.enabled && (cfg.realtime ?? DEFAULT_AUTOSYNC_REALTIME)) realtime.push(channel);
      } catch { /* 读配置失败 → 该通道不挂监听 */ }
    }
    this.realtimeChannels = realtime;
    if (realtime.length === 0) {
      this.watcher?.stop();
      this.watcher = null;
      return;
    }
    if (this.homeDir === undefined || this.makeWatcher === undefined) return; // 未接线（测试）→ 只靠定时器
    if (this.watcher === null) {
      this.watcher = this.makeWatcher({
        homeDir: this.homeDir,
        ...(this.osHomeDir === undefined ? {} : { osHomeDir: this.osHomeDir }),
        profile: this.profile,
        log: this.host.log,
        onFlush: (changed) => this.onLocalChange(changed),
      });
      this.watcher.start();
      this.host.log.info(`自动同步已开启本地改动监听（${realtime.join('/')}）`);
    }
  }

  /** watcher 回调：任一批改动 → 让所有 realtime 通道各跑一轮（各自有变化检测，不会空转传输）。 */
  private onLocalChange(changed: readonly string[]): void {
    if (this.stopped || changed.length === 0) return;
    this.host.log.debug(`检测到本地配置改动（${changed.length} 个路径）→ 触发自动同步`);
    for (const channel of this.realtimeChannels) this.trigger(channel, 'local-change');
  }

  /** 启动触发同步（每个 enabled 通道；受各自 lastSuccessAt 与 startupMinIntervalMs 阈值约束）。 */
  private async startupRuns(): Promise<void> {
    // 通道清单唯一来源 = SYNC_CHANNELS（此前同一数组在本文件写了两遍：漏改一处即某通道永不排期）
    const channels = SYNC_CHANNELS;
    for (const channel of channels) {
      try {
        const cfg = await this.readConfig(channel);
        if (!cfg.enabled) continue; // 该通道总开关关闭 → 启动触发不执行
        if (!shouldTriggerStartupRun(cfg.lastSuccessAt, cfg.startupMinIntervalMs, this.now().getTime())) {
          this.host.log.info(`自动同步启动触发跳过（${channel}）：距上次成功同步未达阈值`);
          continue;
        }
        await this.runOnce(channel, { startup: true, reason: 'startup' });
      } catch (err) {
        this.host.log.error(`启动触发下载合并失败（${channel}）`, { error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  /**
   * Phase 3：Sync v2 自动同步单轮（定时 / 实时 / 重试统一入口）。
   * 复用 `AutoSyncScheduler` 的 SAFE MODE 守卫、watcher 暂停/恢复、运行中心登记与状态/历史落盘。
   */
  private async runV2AutosyncRound(
    channel: SyncTransportType,
    cfg: AutosyncConfig,
    nowIso: string,
    historyId: string,
    opts: AutosyncRunOptions,
    finishRun: (extra?: {
      idle?: true;
      worked?: true;
      failure?: { readonly error: string; readonly failedSections?: readonly string[] };
    }) => void,
  ): Promise<AutosyncRunResult> {
    let idle = false;
    let worked = false;
    let failure: { readonly error: string; readonly failedSections?: readonly string[] } | undefined;
    try {
      if (this.isBlocked?.() === true) {
        return await this.finalizeV2AutosyncRound(channel, cfg, nowIso, historyId, {
          status: 'skipped',
          skipReason: 'safe-mode',
          consecutiveOverride: cfg.consecutiveFailures,
        });
      }
      const outcome = await this.runV2Round!(channel, { ...(opts.reason === undefined ? {} : { reason: opts.reason }) });
      idle = outcome.idle === true;
      // 「真正有改动或失败」由本轮 outcome 判定：空转（upToDate）与各类 skipped 不算；
      // 只有真实 success（无 skipReason）、partial、failed 才在活动页保留终态卡片。
      worked = outcome.status === 'partial'
        || outcome.status === 'failed'
        || (outcome.status === 'success' && outcome.skipReason === undefined);
      if (outcome.status === 'failed' || outcome.status === 'partial') {
        failure = {
          error: outcome.error ?? `sync-v2-${outcome.status}`,
          ...(outcome.failedSections === undefined ? {} : { failedSections: outcome.failedSections }),
        };
      }
      if (outcome.skipReason === 'mutation-locked') {
        // GLOBAL 被别的进程持有不是失败；保留 dirty 重试触发（与 v1 的锁忙路径同口径）。
        this.scheduleDirtyLockRetry(channel);
      }
      return await this.finalizeV2AutosyncRound(channel, cfg, nowIso, historyId, {
        status: outcome.status,
        ...(outcome.skipReason === undefined ? {} : { skipReason: outcome.skipReason }),
        ...(outcome.error === undefined ? {} : { error: outcome.error }),
      });
    } finally {
      this.watcher?.resume();
      finishRun({
        ...(idle ? { idle: true as const } : {}),
        ...(worked ? { worked: true as const } : {}),
        ...(failure === undefined ? {} : { failure }),
      });
    }
  }

  /**
   * v2 自动轮的收尾统一走 scheduler（T5 / S-15）：与 v1 共用 `appendHistory` /
   * `writeFinalConfig` / `maybeNotify`，因此 history 条目、nextAttemptAt、连续失败计数、
   * 重试定时与 lastRunStatus/skipReason 的口径不会出现第二套。
   *
   * 映射口径：`failed` 与 `partial` 都计一次连续失败；`success` / `skipped` 清零连续失败
   * （mutation-locked 不视为失败、清零并保留 dirty 重试触发）；history 去重与 v1 同一实现。
   */
  private async finalizeV2AutosyncRound(
    channel: SyncTransportType,
    cfg: AutosyncConfig,
    nowIso: string,
    historyId: string,
    outcome: {
      readonly status: 'success' | 'partial' | 'failed' | 'skipped';
      readonly skipReason?: string;
      readonly error?: string;
      readonly consecutiveOverride?: number;
    },
  ): Promise<AutosyncRunResult> {
    // M1：v1 空轮/无变化轮口径 = success + skipReason:'upToDate'，只刷新
    // lastRunAt/lastCheckStatus，保留上次真实同步结论（lastRunStatus / error /
    // consecutiveFailures / lastRunNextRetryAt）。旧 runner 若仍报 skipped/upToDate，
    // 在这里归一，绝不能按普通 skipped 清零失败计数与退避。
    const upToDate = outcome.skipReason === 'upToDate'
      && (outcome.status === 'success' || outcome.status === 'skipped');
    const status: AutosyncRunResult['status'] = upToDate ? 'success' : outcome.status;
    const countsFailure = status === 'failed' || status === 'partial';
    const consecutiveFailures =
      upToDate
        ? cfg.consecutiveFailures
        : outcome.consecutiveOverride ?? (countsFailure ? cfg.consecutiveFailures + 1 : 0);
    const direction: AutosyncRunResult['direction'] =
      upToDate ? 'none' : status === 'success' || status === 'partial' ? 'both' : 'none';
    const result: AutosyncRunResult = {
      status,
      direction,
      ...(outcome.skipReason === undefined ? {} : { skipReason: outcome.skipReason }),
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
      historyId,
      consecutiveFailures,
    };
    // v1 的跳因/计数是 v1 轮次的字段：v2 轮次必须覆盖或清掉，否则升级前留下的
    // 「conflict / N 个分区待裁决」会一直挂在状态里（v2 不再写 pendingMerge 去收口它们）。
    await this.appendHistory(channel, {
      direction: 'both',
      status,
      ...(outcome.skipReason === undefined ? {} : { skipReason: outcome.skipReason }),
      ...(outcome.error === undefined ? {} : { error: outcome.error }),
      createdAt: nowIso,
      failureCountAtRun: consecutiveFailures,
    });
    await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
    if (countsFailure) this.maybeNotify(consecutiveFailures, historyId, nowIso, channel);
    return result;
  }

  /**
   * 执行一次指定通道的自动同步（§6.1）。
   * @param channel - 同步通道（git / webdav；各自独立的配置与运行状态）
   * @param opts.startup - true 表示启动触发（支持先合并下行，再按冲突策略保护上行离线本地改动）
   */
  async runOnce(channel: SyncTransportType, opts: AutosyncRunOptions = {}): Promise<AutosyncRunResult> {
    // 互斥的「判 + 置位」必须在**同一个同步段**里，且位于任何 await 之前：此前判据在
    // `await readConfig()` 之前、置位在其后，两个并发调用（最典型是 POST /sync/autosync/run 连点两次）
    // 都能越过守卫，第二个最后被 runs.register 的冲突兜住 —— 拿到 skipReason='conflict'
    // 与一个**不会写历史**的 historyId。复位放进 finally，覆盖 readConfig 抛错、
    // !cfg.enabled 早返回与所有失败分支。
    if (this.running) {
      return { status: 'skipped', direction: 'none', skipReason: 'running', historyId: '', consecutiveFailures: 0 };
    }
    this.running = true;
    let result: AutosyncRunResult;
    try {
      result = await this.runOnceInternal(channel, opts);
    } finally {
      this.running = false;
    }
    // 收尾后补跑：运行期到达的触发（watcher 连续保存 / 远端轮询 / 定时器到期）不会丢。
    // 放在内部实现之外（而不是 finally 里）是为了让锁与 run 账**完全释放之后**才开始下一轮。
    // 逐通道排空：多个通道同时排队时都要补跑（单槽时代只有最后那个能活下来）。
    // **串行 await**：并发 fire-and-forget 会在 RunRegistry 里撞同 kind conflict（第二个被 skip 掉，
    // 等于换个方式又丢一次触发）。补跑期间新到达的触发重新进 map，由那一轮自己排空（自然收敛）。
    if (this.pendingTriggers.size > 0 && !this.stopped) {
      const pending = [...this.pendingTriggers];
      this.pendingTriggers.clear();
      for (const [pendingChannel, pendingReason] of pending) {
        if (this.stopped) break;
        await this.runOnce(pendingChannel, { reason: pendingReason });
      }
    }
    return result;
  }

  private async runOnceInternal(channel: SyncTransportType, opts: AutosyncRunOptions = {}): Promise<AutosyncRunResult> {
    // 并发互斥由 runOnce 的同步段负责（判 + 置位在首个 await 之前）：这里不能再判 `this.running`，
    // runOnce 已经置位，重复判断会把每一轮都挡掉。
    const cfg = await this.readConfig(channel);
    if (!cfg.enabled) {
      return { status: 'skipped', direction: 'none', skipReason: 'disabled', historyId: '', consecutiveFailures: cfg.consecutiveFailures };
    }

    const isV2 = this.runV2Round !== undefined && channel !== 'gist';
    const isBackgroundCheck = opts.reason === 'remote-poll' || opts.reason === 'interval';
    const localDirty = this.pendingDirtyChannels.has(channel) || opts.reason === 'local-change';
    let observedTokenForRound: string | undefined;
    // 检查与执行分离：无本地 dirty 的后台定时/远端轮询先做一次廉价远端版本探测；
    // 令牌与上次已确认观察一致时直接收尾，不登记活动 run、不入队任务、不取 GLOBAL、不碰看门狗。
    if (
      isV2
      && this.probeRemoteChange !== undefined
      && isBackgroundCheck
      && !localDirty
      && this.isBlocked?.() !== true
    ) {
      let probe: RemoteChangeProbeResult;
      try {
        probe = await this.probeRemoteChange(channel);
      } catch {
        probe = { kind: 'unknown', reason: 'probe-threw' };
      }
      if (probe.kind === 'ok') {
        const known = this.observedRemoteTokens.get(channel);
        if (known !== undefined && known === probe.token) {
          const now = this.now();
          this.lastRunAtMs.set(channel, now.getTime());
          const historyId = `autosync-${crypto.randomUUID()}`;
          return await this.finalizeV2AutosyncRound(channel, cfg, now.toISOString(), historyId, {
            status: 'success',
            skipReason: 'upToDate',
          });
        }
        observedTokenForRound = probe.token;
      }
      // unknown（探测失败/不支持/版本缺失）→ 回退完整轮；绝不把"不知道"当"没变化"。
    }

    this.lastRunAtMs.set(channel, this.now().getTime());
    if (isV2 && opts.reason === 'local-change') this.pendingDirtyChannels.add(channel);
    // 本轮会写本机配置（apply）→ 暂停监听，别把自己的写入当成「用户改了配置」（否则自激循环）。
    this.watcher?.suspend();
    const nowIso = this.now().toISOString();
    const historyId = `autosync-${crypto.randomUUID()}`;

    // runs 防重复：同 kind running → 跳过（内部语义，不打搅用户）
    let runId: string | null = null;
    try {
      const run = this.runs.register('autosync', { trigger: opts.reason ?? 'manual' });
      runId = run.runId;
    } catch {
      return { status: 'skipped', direction: 'none', skipReason: 'conflict', historyId, consecutiveFailures: cfg.consecutiveFailures };
    }

    /**
     * 收敛 run 账。**注册之后的每一条提前 return 都必须先调用它**。
     *
     * 为什么要有这个函数（真机 bug，2026-09）：锁获取段（下面 Phase 2）位于主 try **之外**，
     * 那两个 mutation-locked 早退曾经直接 return —— run 于是永久停在 running。实测证据：
     * sync-history 记下 `skipped / mutation-locked @19:30:45.104`，同刻注册的 run 直到 25 分钟后
     * 仍 updatedAt == createdAt；此后每次 autosync 都 `register('autosync')` → RunConflictError
     * → 后台同步静默停摆（正是下面 finally 注释警告的后果），运行中心里那张卡片也「一直在加载」。
     */
    const finishRun = (extra: {
      idle?: true;
      worked?: true;
      failure?: { readonly error: string; readonly failedSections?: readonly string[] };
    } = {}): void => {
      if (runId === null) return;
      try {
        // trigger 写进 result 供运行中心/状态栏辨识触发来源（见 core/run-registry 的
        // isHiddenAutosyncRun）：后台轮终态按 worked 决定是否保留，运行中一律可见。
        const { failure, ...resultExtra } = extra;
        const result = {
          kind: 'autosync',
          trigger: opts.reason ?? 'manual',
          ...resultExtra,
          ...(failure?.failedSections === undefined
            ? {}
            : { syncOutcome: { failedSections: [...failure.failedSections] } }),
        };
        if (failure !== undefined) this.runs.fail(runId, failure.error, result);
        else this.runs.finish(runId, result);
      } catch {
        /* 尽力而为：收尾失败不影响同步结果 */
      }
    };

    // Phase 3：注入 Sync v2 自动同步执行器时，非 Gist 通道默认直接走 Sync v2（含定时、实时与重试）。
    if (this.runV2Round !== undefined && channel !== 'gist') {
      const round = async (): Promise<AutosyncRunResult> =>
        await this.runV2AutosyncRound(channel, cfg, nowIso, historyId, opts, finishRun);
      // 把 v2 对象级进度（宿主 onProgress → updateCurrentOperation）绑到本轮登记的 autosync run。
      const result = runId === null ? await round() : await withOperationRunContext(runId, round);
      // 只有成功收尾才把「本轮开始前探测到的远端令牌」记为已观察；
      // 失败/部分失败/被锁跳过一律清掉已知令牌，下一轮必须重新探测并重试完整轮。
      if (result.status === 'success') {
        if (observedTokenForRound !== undefined) this.observedRemoteTokens.set(channel, observedTokenForRound);
        this.pendingDirtyChannels.delete(channel);
      } else {
        this.observedRemoteTokens.delete(channel);
      }
      return result;
    }


    // Phase 1：无锁预检（只读：读配置 + 列远端 + 检测两端变化）。
    //
    // 为什么先检测再取锁（2026-11-07 真机事故）：检测里的 plugins 分区导出会为本机源插件跑 npm pack
    // （实测单个 210MB 插件 44.7s/次、每轮重算）。旧实现把这段整个放进 GLOBAL mutation 锁内，60s 一轮的
    // 轮询于是让锁几乎全程被占（45s/60s），用户任何 destructive 操作（删除档案…）都撞 423「另一个任务正在运行」。
    // 现在稳态（upToDate）根本不取锁；命中「有活干」才取，并在锁内重跑检测再写。
    // 远端轮询轮跳过本地导出（reason='remote-poll'）：本地改动由 realtime 监听（local-change 触发）
    // 与 30 分钟兜底 interval 负责；这里每 60s 再跑一次全量导出 = 白跑 plugins 的 npm pack
    // （真机单插件 44.7s/轮）。判定口径不变 —— 真要比对时比的仍是载荷字节，不做任何近似。
    const preflightLocalCheck = opts.reason !== 'remote-poll' || this.pendingDirtyChannels.has(channel);
    const preflightCache = new RoundExportCache();
    const preflight = await this.detectPhase(channel, cfg, nowIso, historyId, {
      localCheck: preflightLocalCheck,
      exportCache: preflightCache,
    });
    if (preflight.kind === 'skip') {
      if (preflightLocalCheck) this.clearDirtyRetry(channel);
      this.watcher?.resume();
      // 空转轮（什么都没传）打上 idle：运行中心据此不为它留卡片（见 core/run-registry 的 isIdleAutosyncRun）。
      finishRun(preflight.result.skipReason === 'upToDate' ? { idle: true } : {});
      return preflight.result;
    }

    const hasPendingLocalDirty = this.pendingDirtyChannels.has(channel)
      || opts.reason === 'local-change'
      || (preflight.kind === 'work' && preflight.localDirty);

    let releaseLock: (() => Promise<void>) | null = null;
    if (this.mutationLock !== undefined) {
      try {
        // 本轮开始前先自愈：上一轮异常退出留下的**可证** stale 残留锁只会让每轮静默 skip，
        // 用户不重启就永远不同步。只删可证的（owner 确证死亡 / PID 复用），其余保持下面既有的 warn 路径。
        try { await this.mutationLock.reclaimProvableStaleLock?.() } catch { /* 预检失败不改变既有路径 */ }
        const lk = await withMutationLock(this.mutationLock, { op: 'autosync', target: channel, isBlocked: this.isBlocked });
        if (lk.context === null) {
          this.watcher?.resume();
          const skipReason = lockSkipToken(lk.reason);
          if (hasPendingLocalDirty && isTransientLockSkipReason(skipReason)) {
            this.scheduleDirtyLockRetry(channel);
          }
          // issue #27：被挡时按分类告知用户。stale 残留锁「重试不会自愈」，必须显式回收——
          // 这里把与 423 响应同文案的指引写进日志，否则自动同步只会静默跳过，用户无从下手。
          // issue #31：与 backup-scheduler 对齐——非 stale 分类也留一行（不再只对 stale 说话）；
          // 更重要的是**补写历史**：此前该分支 return 前不写 sync-history，用户看历史面板
          // 只能发现「自动同步不再更新」，却看不到任何一条「为什么跳过」（实测 9 天 0 条记录）。
          // stale 与 stale-degraded 同属「重试不会自愈」，都走 warn（都带显式回收指引）。
          if (lk.reason === 'stale' || lk.reason === 'stale-degraded') {
            this.host.log.warn(`自动同步已跳过（${channel}）：${LOCK_BLOCK_MESSAGE[lk.reason]}`);
          } else if (lk.reason !== undefined) {
            this.host.log.info(`自动同步已跳过（${channel}）：${LOCK_BLOCK_MESSAGE[lk.reason]}`);
          }
          // issue #79：被挡不是「失败」，连续失败计数归零 —— 真机现场「2 次真失败 + 16 次跳过」
          // 长期把计数挂在 2 上，面板却说「连续失败」，误导用户去查网络。
          await this.appendHistory(channel, {
            direction: 'both',
            status: 'skipped',
            skipReason,
            createdAt: nowIso,
            failureCountAtRun: cfg.consecutiveFailures,
          });
          finishRun();
          return {
            status: 'skipped', direction: 'none', skipReason, historyId,
            consecutiveFailures: cfg.consecutiveFailures,
          };
        }
        releaseLock = lk.release;
        this.lockCtxForJournal = lk.context;
      } catch {
        // issue #31 D：acquire 本身抛错（锁目录 IO/权限）也是「被挡」，同样必须留历史 ——
        // 否则用户在历史面板只会看到「自动同步不再更新」，而没有任何一条解释。
        this.watcher?.resume();
        const skipReason = lockSkipToken('unavailable');
        if (hasPendingLocalDirty && isTransientLockSkipReason(skipReason)) {
          this.scheduleDirtyLockRetry(channel);
        }
        await this.appendHistory(channel, {
          direction: 'both',
          status: 'skipped',
          // acquire 本身抛错（锁目录 IO/权限）：既不是「被占」也不是「残留」，如实报不可用。
          skipReason,
          createdAt: nowIso,
          failureCountAtRun: cfg.consecutiveFailures,
        });
        finishRun();
        return { status: 'skipped', direction: 'none', skipReason, historyId, consecutiveFailures: cfg.consecutiveFailures };
      }
    }
    try {
      // 锁内重跑一次检测：预检到写入之间可能被别的进程推进（远端新快照 / 本机配置改动），
      // 拿过期结论去写等于覆盖别人的成果。无锁环境（测试）直接用预检结果 —— 同一份数据，没有竞态。
      // P0（2026-11-14 真机事故）：锁内重跑必须与预检同口径传 localCheck。
      // 此前这里漏传 → 60s 远端轮询在锁内又跑了一遍全量本地导出（plugins 的 npm pack，
      // 实测单插件 44.7s/轮），预检省下的开销全被这一步还回去。
      const activeCache = releaseLock === null ? preflightCache : new RoundExportCache();
      const phase = releaseLock === null
        ? preflight
        : await this.detectPhase(channel, cfg, nowIso, historyId, {
            localCheck: preflightLocalCheck,
            exportCache: activeCache,
          });
      if (preflightLocalCheck || phase.kind === 'work') this.clearDirtyRetry(channel);
      if (phase.kind === 'skip') return phase.result;
      const { engine, remoteNew, localDirty, firstRun } = phase;
      const executeSyncedPhases = async (): Promise<AutosyncRunResult> => {

      let appliedSections: SectionId[] = [];
      // audit-sync sync-F5：被风险分级扣下、需人工确认的分区（medium/high）。在 Phase A 赋值、
      // Phase C 与收尾写历史都要用，故声明在两者之外。
      let deferredSections: SectionId[] = [];
      /**
       * 本轮远端冲突分区（issue #79）。非空 = **下行**被冲突挡下（绝不写本地），
       * 但 **上行 push 与冲突无关** —— 不再像改造前那样整轮 return 连纯上行一起封死：
       * 真机现场「推本机配置当备份」这条链路被远端冲突连续阻塞，用户却只看到 skipped/conflict。
       */
      let conflictedSections: SectionId[] = [];
      //
      // issue #136：Phase B 的「成功但没全写进去」必须能被看见 —— 旧实现只看 applyReport.ok，
      // ok 时把 warnings / 待裁决项整包丢掉，于是「patch 行被剥空→守卫保留本机」与
      // 「叶级冲突被扣下」都表现为一轮干净的成功。
      let downlinkWarnings: string[] = [];
      let heldLeafSections: SectionId[] = [];
      // issue #155：本轮**没完整落地**的分区（来自 applyReport.ineffective 的真分区 id）。
      // 终态必须显式反映它 —— 否则「本机状态已知不完整」会被记成一轮干净的成功。
      let unlandedSections: SectionId[] = [];
      // 需求 2（rollbackOnError=false）：本轮下行有项写失败 → 失败信号必须带到两条收尾路径
      // （有本地改动 / 纯下行），否则「部分落地」会被记成一轮干净的成功。
      let applyFailed = false;
      let applyError = '';

      // Phase A: pull 合并（下载）—— 仅当远端有新快照才拉取（§3.2）。
      if (remoteNew) {
        let mergePlan: MergePlanReport;
        try {
          mergePlan = await engine.merge();
          // ADV2-B-1：读不到状态是结构化失败（不是抛异常）—— 转成同一轮的 failed，绝不当成「没有分区要合并」
          if (mergePlan.ok === false) throw new Error(mergePlan.message ?? engineMsg('sync.stateReadFailedRemedy'));
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          const result: AutosyncRunResult = {
            status: 'failed', direction: 'pull', error, historyId,
            consecutiveFailures: cfg.consecutiveFailures + 1,
          };
          await this.appendHistory(channel, {
            direction: 'pull', status: 'failed', error, createdAt: nowIso,
            failureCountAtRun: cfg.consecutiveFailures + 1,
          });
          await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
          this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
          return result;
        }

        // 判定 needsReview
        const reviewSections = mergePlan.sections.filter((s) => s.decision === 'conflict');
        conflictedSections = reviewSections.map((s) => s.id);

        // 冲突：跳过 Phase B（绝不把冲突内容写进本地），但**继续**走到 Phase C 做纯上行导出。
        // 风险分级（audit-sync sync-F5）照旧只在无冲突时执行。
        if (conflictedSections.length === 0) {
          // 无冲突：按 risk.ts 的风险分级契约分流（audit-sync sync-F5）。
          // autoApplyTier（缺省 'medium'）= 「真·自动同步所有改动」的开关：low 档只自动落
          // 低风险分区（settings/ui/providers/prompts/skills/agentPresets/agentInstructions/self），
          // medium 档连 plugins / mcp 这两个中风险分区也自动落盘；**high 档永不自动**
          // （类型上限即 medium：secrets/credentialsStatus/pluginData/pluginFiles 根本不在同步面内）。
          // firstSync 恒 false：真正的首次同步没有祖先基线，merge 已把两侧差异判成 conflict → 走人工确认。
          const apply = classifyMergePlan(mergePlan, {
            firstSync: false,
            maxAutoTier: cfg.autoApplyTier ?? DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
            // 需求 1：白名单优先于等级阈值。undefined 时不传 —— 旧路径（只按 tier）逐字不变。
            ...(cfg.autoApplySections !== undefined ? { autoApplySections: cfg.autoApplySections } : {}),
          });
          // 待审项（medium/high：决策明确但不该自动应用）必须可见 —— 进历史 conflictedSections，
          // 绝不静默丢弃；真正的冲突已在上方记入 conflictedSections。
          deferredSections = apply.review.map((s) => s.id);
          if (apply.autoApply.length === 0) {
            // 远端快照无物可应用（全部 skip / 无变化）→ 无远端合并产出；若本地有改动则仅走上传。
            // 此处不立即返回，让 Phase C 依据 localDirty 决定是否上传本地改动。
          } else {
            // Phase B: 写入本地（applyMergePlan，无 review-queue 写）。P0-A：包 intent journal。
            const rawApply = async (ctx?: JournalRunContext) => engine.applyMergePlan(
              apply,
              // 审计 P0-23（真实调用方提供绑定）：把 intent journal 的绑定面透传下去，使
              // applyMergePlan 内部的整体回滚经 recordRollback 上报 → 终态 ROLLED_BACK 而非 COMMITTED。
              // 无 phase3Recovery（无锁环境/测试）时不传绑定，行为与改造前逐字一致。
              // 需求 2：缺省 true = 整体回滚（旧行为逐字不变）；false ⇒ 分区级部分落地。
              {
                ...(ctx !== undefined ? { snapshotBinding: ctx } : {}),
                rollbackOnError: cfg.rollbackOnError ?? true,
              },
            );
            const applyReport = (this.phase3Recovery !== undefined && this.lockCtxForJournal !== null)
              ? (await this.phase3Recovery.runExternalIntent({
                  operationType: 'autosync-apply', lockCtx: this.lockCtxForJournal,
                  intent: { adapter: 'sync', ref: channel, kind: 'Apply' }, fn: rawApply,
                })).result as import('./sync-engine.ts').ApplyReport
              : await rawApply();
            appliedSections = applyReport.applied as SectionId[];
            // issue #155：只认 sectionId（真分区 id）；`ineffective` 与 `skipped` 是两回事，后者是用户主动跳过。
            unlandedSections = ineffectiveSectionsOf(applyReport.ineffective);
            downlinkWarnings = applyReport.warnings;
            heldLeafSections = [...new Set(applyReport.review.map((r) => r.sectionId as SectionId))];
            // 需求 2：部分落地 = 本轮开关允许分区级落地（rollbackOnError=false）+ 有分区写了又失败
            // （unlanded 非空）+ 仍有分区干净落地。开关本身必须进判据：只认引擎字段等于把调度语义
            // 寄托在引擎的实现巧合上（审计 F-4）；一个分区都没落地时仍按 failed 收尾
            // （否则「什么都没写却报成功并上行」）。
            const partialEnabled = (cfg.rollbackOnError ?? true) === false;
            const reportedUnlanded = applyReport.unlandedSections ?? [];
            const partialApply = partialEnabled
              && !applyReport.ok
              && reportedUnlanded.length > 0
              && appliedSections.length > 0;
            // 审计 AS2-5：契约外形状 `ok:true + unlandedSections` 不得被静默放过。引擎当前只在
            // ok:false 时带 unlandedSections（这里是防御，不是正常路径）：一旦契约漂移，该形状会
            // 直接走成功分支并照常上行 —— 恰好是「未落地分区绝不上行」的反面。
            const contractViolation = applyReport.ok && reportedUnlanded.length > 0;
            if (!applyReport.ok || contractViolation) {
              applyFailed = true;
              // 审计 AS2-3：硬失败的原始原因在 ineffective 的行级 message 里，warnings 不含它
              // （analyzer 的硬失败只置 anyFailed，不 push warning）；两段都要留 —— 只取一段会让
              // 「既有硬失败又有告警」的那一轮丢掉一半事实（旧版纯硬失败还会退化成通用常量）。
              const failedReasons = (applyReport.ineffective ?? [])
                .filter((item) => typeof item.message === 'string' && item.message.length > 0)
                .map((item) => `${item.sectionId ?? item.adapter}: ${item.message as string}`);
              // 审计 AS2-4：去重后再拼，且整串有上限（超长时标出被截掉的项数）。
              const merged = joinReasonsBounded([...new Set([...failedReasons, ...applyReport.warnings])]);
              // 审计 FS-4：文案一律走注入缝（`this.msg`），与调度器内其它消息同源；
              // 模块级 `engineMsg` 只用于构造期之前（实例还不存在）的那几处。
              applyError = merged.length > 0 ? merged : this.msg('sync.autosyncApplyMergeFailed');
              // 以引擎给的同一份为准（`ineffectiveSectionsOf` 是兜底，防引擎未带该字段）
              unlandedSections = reportedUnlanded.length > 0 ? [...reportedUnlanded] : unlandedSections;
            }
            if (!applyReport.ok && !partialApply) {
              const error = applyError;
              const result: AutosyncRunResult = {
                status: 'failed', direction: 'pull', error, historyId,
                consecutiveFailures: cfg.consecutiveFailures + 1,
              };
              await this.appendHistory(channel, {
                direction: 'pull', status: 'failed', error, createdAt: nowIso,
                failureCountAtRun: cfg.consecutiveFailures + 1,
              });
              await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
              this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
              return result;
            }
          }
        }
      }

      // Phase C: push 上传（完整双向 + 启动轮离线本地改动上行）—— 仅当本地真有改动才上传（§3.1）；
      // 冲突策略与 SYN-05 高危闸（firstRun / remoteNew 强制降级 ask）同口径约束，绝不隐式 force。
      if (localDirty) {
        try {
          /**
           * 冲突策略（conflictPolicy，缺省 'ask'）：
           * - 'ask'：不强制，推送会被引擎的「远端已推进」前置检测挡下 → skipped/partial(conflict)；
           * - 'local'：用户显式选中才生效 —— **不写本地**（下行被冲突挡下），但把本机版本强制推成
           *   新的远端最新。force 只跳过「基线是否落后」这一道检查，仍走正常快照上传与基线记录；
           *   被覆盖的远端旧版本留在远端历史快照里，可手动回滚。
           *
           * SYN-05：首轮 / 远端有新快照时即使显式选了 local 也强制降级 ask（forced=true 进结果与
           * 历史），绝不在这两个高危时刻替用户覆盖远端最新。
           */
          // issue #146（F9）：local 是用户的长期决定 —— 存量待裁决必须能被它消解，否则上一轮攒下的
          // 分区永远等不到结论（每轮"既不推也不报错"地空转）。只在策略是 local 时读一次磁盘，
          // 读失败按 0 处理（退回老口径：只扣不推 + 由下面的 all-conflicted 如实上报）。
          const heldFromState = cfg.conflictPolicy === 'local' ? await this.readPendingMerge() : [];
          const pushDecision = resolveConflictPushPolicy({
            ...(cfg.conflictPolicy !== undefined ? { configuredPolicy: cfg.conflictPolicy } : {}),
            firstRun,
            remoteNew,
            conflicted: conflictedSections.length,
            held: heldFromState.length,
          });
          const forcePush = pushDecision.force;
          const forcedMark = pushDecision.forcedAsk ? { forced: true as const } : {};
          // issue #146 / C组：本轮**仍未裁决**的分区（分区级冲突 + 风险分级扣下 + 下行叶级冲突）绝不上行。
          // 冲突分区在 Phase B 被有意跳过（绝不写本地），但推送侧原本照样导出本机版本 ——
          // 真机事故里 plugins 就这样被 30 → 28 → 26 一路压小。force = 用户明确「用本机覆盖远端」，不扣。
          const heldUp = forcePush ? [] : [...new Set([...conflictedSections, ...deferredSections, ...heldLeafSections])];
          // 先落盘待裁决：引擎推送成功时只在**已有记录**上保留 since，本轮首次判出的冲突要靠这里写下来。
          const pendingRecorded = heldUp.length > 0;
          if (pendingRecorded) await this.recordPendingMerge(engine, heldUp);
          // 审计 AS2-7：未落地分区由调度器自己再扣一道 —— 引擎侧虽然恒扣 unlanded，
          // 但 `force` 会清空 `heldUp`（用户明确「本机覆盖远端」），那一道就只剩这里；
          // 两道同口径才能保证「未落地分区绝不上行」不依赖引擎实现细节（force 也不解除）。
          const pushSkipSections = [...new Set([...heldUp, ...unlandedSections])];
          // Phase C: 完整双向 → engine.push() 上传。P0-A：外部 push 包 intent journal。
          const rawPush = async () => engine.push({
            ...(forcePush ? { force: true } : {}),
            // 空数组也传：本轮没判出新冲突时，磁盘上上一轮留下的待裁决仍要扣下（issue #146）。
            skipSections: pushSkipSections,
          });
          const pushReport = (this.phase3Recovery !== undefined && this.lockCtxForJournal !== null)
            ? (await this.phase3Recovery.runExternalIntent({
                operationType: 'autosync-push', lockCtx: this.lockCtxForJournal,
                intent: { adapter: 'sync', ref: channel, kind: 'Push' }, fn: rawPush,
              })).result as import('./sync-engine.ts').SyncPushReport
            : await rawPush();
          if (!pushReport.ok && pushReport.conflict === true) {
            // 引擎前置检测拒绝写入：远端已被别的设备推进 —— 这是**有冲突待处理**，不是通道/凭据故障。
            // 绝不记 failed（那会累加连续失败计数并对用户发通知，把「需要用『检查远程合并』处理」
            // 谎报成「同步坏了」）；错误摘要保留引擎给出的说明（用户能看见到底为什么没推上去）。
            const message = pushReport.message ?? engineMsg('sync.autosyncPushFailed');
            // issue #136：下行自身的告警/待裁决与「推送被冲突挡下」合并进同一条记录，
            // 不因上行受阻就把下行的事实抹掉。
            const blockedConflicted = [...new Set([...conflictedSections, ...deferredSections, ...heldLeafSections])];
            const blockedDegraded = downlinkWarnings.length > 0 || heldLeafSections.length > 0 || deferredSections.length > 0;
            // 审计必修 1：Phase B 已部分落地后 push 撞上远端推进 —— 这不是「无事可做」，而是
            // 「有分区写失败 + 上行被挡」：status 不得低于 partial、连续失败计数必须涨、两条原因
            // 都要留下（apply 的写失败原因 + 引擎的冲突说明），否则真失败会被打成 skipped 且计数归零。
            // 审计 AS2-1：跳因必须落到 unlanded，不能落 conflict —— 写失败的那批分区没有待裁决项，
            // 记成 conflict 会把用户送去一个点不出东西的裁决入口（权威清单仍是 /sync/status 的 unlandedSections）。
            const conflictStatus = blockedConflicted.length > 0 || blockedDegraded || applyFailed
              ? ('partial' as const)
              : ('skipped' as const);
            const conflictSkipReason = applyFailed ? 'unlanded' : 'conflict';
            const conflictError = applyFailed ? [applyError, message].filter(Boolean).join('; ') : message;
            const conflictFailureCount = applyFailed ? cfg.consecutiveFailures + 1 : 0;
            // 同一条「未落地」也要在这里说清：本轮 + 磁盘上存量未落地分区（与 push 成功尾同一句文案）。
            const conflictUnlanded = applyFailed
              ? [...new Set([...unlandedSections, ...(await this.readUnlandedSections())])]
              : [];
            const conflictWarnings = conflictUnlanded.length > 0
              ? [...downlinkWarnings, this.msg('sync.autosyncUnlandedHeld', { sections: conflictUnlanded.join(', ') })]
              : downlinkWarnings;
            const conflictResult: AutosyncRunResult = {
              status: conflictStatus,
              direction: appliedSections.length ? 'both' : 'push',
              skipReason: conflictSkipReason, error: conflictError, historyId,
              appliedSections,
              ...(blockedConflicted.length > 0 ? { conflictedSections: blockedConflicted } : {}),
              ...(conflictWarnings.length > 0 ? { warnings: conflictWarnings } : {}),
              ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
              consecutiveFailures: conflictFailureCount,
              ...forcedMark,
            };
            await this.appendHistory(channel, {
              direction: appliedSections.length ? 'both' : 'push', status: conflictResult.status,
              skipReason: conflictSkipReason, error: conflictError,
              appliedSections,
              ...(blockedConflicted.length > 0 ? { conflictedSections: blockedConflicted } : {}),
              ...(conflictWarnings.length > 0 ? { warnings: conflictWarnings } : {}),
              ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
              createdAt: nowIso, failureCountAtRun: conflictFailureCount,
              ...forcedMark,
            });
            // 冲突分区落成待裁决（P2）：首页与同步页据此给出裁决入口。推送前已写过就不再写一次
            // （重复写会按 lastMergedRemoteSnapshotId 重算 since，抹掉首次判出冲突的时间）。
            if (!pendingRecorded) await this.recordPendingMerge(engine, blockedConflicted);
            await this.writeFinalConfig(cfg, conflictResult, nowIso, historyId, channel);
            if (applyFailed) this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
            return conflictResult;
          }
          if (!pushReport.ok) {
            const error = pushReport.message ?? engineMsg('sync.autosyncPushFailed');
            const result: AutosyncRunResult = {
              status: 'failed', direction: appliedSections.length ? 'both' : 'push',
              appliedSections, error, historyId,
              consecutiveFailures: cfg.consecutiveFailures + 1,
            };
            await this.appendHistory(channel, {
              direction: appliedSections.length ? 'both' : 'push', status: 'failed',
              appliedSections, error,
              createdAt: nowIso, failureCountAtRun: cfg.consecutiveFailures + 1,
            });
            await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
            this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
            return result;
          }
          // issue #79：上行成功但下行被冲突挡下 → partial（绝不把「半个方向完成」报成 success，
          // 也绝不因为它报成 failed：网络与凭据都是好的，只是远端有内容要用户确认）。
          // conflictPolicy='local' 时冲突已被「本机覆盖远端」消解，但远端那一版确实被盖掉了 →
          // 同样记 partial，skipReason 换成 conflict-kept-local（界面据此说清「本机已覆盖远端」）。
          // force 消解的对象 = 本轮冲突 ∪ 磁盘存量（F9）：只覆盖本轮会让台账把「覆盖了远端」这件事
          // 说成一次普通成功 —— 用户从来看不出自己那句「本机优先」到底动过哪些分区。
          const keptLocalSections = forcePush
            ? [...new Set([...conflictedSections, ...heldFromState])]
            : [];
          const keptLocal = keptLocalSections.length > 0;
          const partial = keptLocal || conflictedSections.length > 0;
          // issue #146（follow-up）：引擎把「冲突未裁决 ⇒ 本轮一个分区都没上行」回成 skipped:'all-conflicted'。
          // 以前这里只看 ok/conflict，于是整轮被记成「上传·成功」—— 用户从此看不出有分区被扣下，
          // #146 的「显示成已推送」在自动同步路径原地复发。全扣下与部分扣下都必须落到台账。
          const allConflicted = pushReport.skipped === 'all-conflicted';
          // issue #155：磁盘上「上一轮没落地」的分区与本轮重新合并仍未生效的分区都要算进来。
          // 它们不是待裁决冲突 —— 跳因必须自己一档，否则用户会去找根本不存在的待裁决分区。
          const unlandedHeld = [...new Set([...unlandedSections, ...(await this.readUnlandedSections())])];
          const allUnlanded = pushReport.skipped === 'all-unlanded';
          // issue #158：未落地守卫的拒绝 = 远端已有这些分区的新版本、本轮沿不到那份明文 ⇒ 按设计整轮扣下。
          // 它既不是待裁决冲突，也不是「其它分区照推、这批下次重试」的 unlanded，必须自己一档。
          const unlandedDropped = pushReport.skipped === 'unlanded-dropped';
          const pushWarnings = pushReport.warnings ?? [];
          const skipReason = keptLocal
            ? ('conflict-kept-local' as const)
            : partial
              ? ('conflict' as const)
              : allConflicted
                ? ('all-conflicted' as const)
                : allUnlanded
                  ? ('all-unlanded' as const)
                  : unlandedDropped
                    ? ('unlanded-dropped' as const)
                  : unlandedHeld.length > 0
                    ? ('unlanded' as const)
                    : undefined;
          const reportedConflicted = keptLocal
            ? keptLocalSections
            : partial
              ? conflictedSections
              : deferredSections;
          // 0.4.1：推送前收养了「本机自己推上去的」远端快照（上次推送在写基线前被打断）→
          // 如实记一条 skipReason，让历史与首页能说清「这次推上去之前先修好了基线」，
          // 而不是让用户以为又发生了一次莫名冲突。冲突原因优先（真有冲突时更该被看见）。
          const adoptedReason = pushReport.adoptedBase !== undefined ? ('baseline-adopted' as const) : undefined;
          // issue #136：下行有告警 / 有待裁决叶级项 → 终态只能是 partial。
          // 「推送成功」不能替下行的未完成背书：用户会从 success 得出「两端一样了」，而实际上
          // 有些叶子被有意扣下（保留本机 / 等待裁决）。
          // 两类降级必须分开说：只有「叶级冲突被扣下」才是冲突待裁决；
          // 纯告警（插件没装上、undo 有残留等）与冲突无关，套上 'conflict' 会让
          // 界面上出现「跳过原因：冲突」「另有 N 个分区待确认」，而 conflictedSections 是空的。
          const heldDegraded = heldLeafSections.length > 0 || deferredSections.length > 0;
          // 引擎告警（分区导出失败 / 非 portable 跳过 / 扣下说明）同样要上屏：静默少推比失败更糟。
          // issue #155：其它分区照推、只有未落地分区被扣时，引擎不会报 all-unlanded（它只判「整轮」），
          // 所以这里自己补一条 —— 否则用户只看到 partial，却找不到任何解释。
          const unlandedWarning = unlandedHeld.length > 0 && !allUnlanded
            ? this.msg('sync.autosyncUnlandedHeld', { sections: unlandedHeld.join(', ') })
            : undefined;
          const allWarnings = [
            ...downlinkWarnings,
            ...pushWarnings,
            ...(unlandedDropped && pushReport.message !== undefined ? [pushReport.message] : []),
            ...(unlandedWarning !== undefined ? [unlandedWarning] : []),
          ];
          // 引擎 push 回传的告警（provider namespace 未配置、目录为空…）是常规事实噪声，只上屏不降级；
          // 状态降级只认「有分区被扣下（叶级冲突 / 风险分级扣下）」与下行冲突 —— 否则每轮都变成 partial，用户就学不会 partial 的含义。
          // issue #155：未落地同样是一种「没全做完」—— 本机状态已知不完整，不能写成 success，
          // 也不能借 'conflict'（那些分区没有待裁决）或 'warning'（它比告警更硬：基线故意没推进）。
          const degraded = downlinkWarnings.length > 0 || heldDegraded || unlandedHeld.length > 0 || unlandedDropped;
          const finalPartial = partial || degraded || allConflicted || allUnlanded || unlandedDropped;
          // 一个分区都没上行 = 「成功但跳过」，不是「成功」也不是「失败」（#146 验收口径②）。
          // #155：整轮只因「没落地」被扣下同样是 skipped，但跳因必须是 all-unlanded 而不是 all-conflicted。
          const finalStatus = (allConflicted || allUnlanded || unlandedDropped) && appliedSections.length === 0
            ? ('skipped' as const)
            : finalPartial ? ('partial' as const) : ('success' as const);
          const finalSkipReason = skipReason
            ?? (heldDegraded ? ('conflict' as const) : degraded ? ('warning' as const) : undefined);
          // 扣下的叶级冲突 / 风险扣下所在分区也要出现在「待处理分区」里（与分区级冲突合并去重）
          const finalConflicted = [...new Set([...reportedConflicted, ...deferredSections, ...heldLeafSections])];
          const result: AutosyncRunResult = {
            // 需求 2：部分落地 = 失败信号 —— 终态不得写 success（连续失败计数同时递增）。
            status: applyFailed ? ('partial' as const) : finalStatus,
            direction: appliedSections.length ? 'both' : 'push',
            appliedSections, historyId,
            // issue #146：全扣下时 snapshotId 为空 —— 绝不写空 id（界面会当成「推了某份快照」）。
            ...(pushReport.snapshotId !== '' ? { pushedSnapshotId: pushReport.snapshotId } : {}),
            ...(finalSkipReason !== undefined || adoptedReason !== undefined ? { skipReason: finalSkipReason ?? adoptedReason } : {}),
            ...(finalConflicted.length > 0 ? { conflictedSections: finalConflicted } : {}),
            ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
            ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
            consecutiveFailures: applyFailed ? cfg.consecutiveFailures + 1 : 0,
            ...(applyFailed ? { error: applyError } : {}),
            ...forcedMark,
          };
          await this.appendHistory(channel, {
            direction: appliedSections.length ? 'both' : 'push',
            status: applyFailed ? ('partial' as const) : finalStatus,
            appliedSections,
            ...(pushReport.snapshotId !== '' ? { pushedSnapshotId: pushReport.snapshotId } : {}),
            ...(finalSkipReason !== undefined || adoptedReason !== undefined ? { skipReason: finalSkipReason ?? adoptedReason } : {}),
            ...(finalConflicted.length > 0 ? { conflictedSections: finalConflicted } : {}),
            ...(allWarnings.length > 0 ? { warnings: allWarnings } : {}),
            ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
            createdAt: nowIso, failureCountAtRun: applyFailed ? cfg.consecutiveFailures + 1 : 0,
            ...(applyFailed ? { error: applyError } : {}),
            ...forcedMark,
          });
          await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
          // 需求 2：连续失败计数涨了就该按同一门槛通知（与其它 failed 收尾一致）。
          if (applyFailed) this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
          return result;
        } catch (err) {
          const error = err instanceof Error ? err.message : String(err);
          const result: AutosyncRunResult = {
            status: 'failed', direction: appliedSections.length ? 'both' : 'push',
            appliedSections, error, historyId,
            consecutiveFailures: cfg.consecutiveFailures + 1,
          };
          await this.appendHistory(channel, {
            direction: appliedSections.length ? 'both' : 'push', status: 'failed',
            appliedSections, error,
            createdAt: nowIso, failureCountAtRun: cfg.consecutiveFailures + 1,
          });
          await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
          this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
          return result;
        }
      }

      // 本轮下行被冲突挡下、且没有可上行内容（本地无改动）→ 如实 skipped/conflict。
      // 这里看不到 `applyFailed`：`conflictedSections` 非空时 Phase B 整段被跳过（见上方 `if (conflictedSections.length === 0)`），
      // 所以「写失败 + 分区冲突」不可能同时出现在这一条收尾上。
      if (conflictedSections.length > 0) {
        // issue #136 / C组：被扣下的叶级冲突与风险分级扣下分区也一并落 pendingMerge，与分区级冲突同列。
        const skipConflicted = [...new Set([...conflictedSections, ...deferredSections, ...heldLeafSections])];
        const conflictResult: AutosyncRunResult = {
          status: 'skipped', direction: 'pull', skipReason: 'conflict',
          conflictedSections: skipConflicted, historyId, consecutiveFailures: 0,
          ...(downlinkWarnings.length > 0 ? { warnings: downlinkWarnings } : {}),
          ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
        };
        await this.appendHistory(channel, {
          direction: 'pull', status: 'skipped', skipReason: 'conflict',
          conflictedSections: skipConflicted, createdAt: nowIso, failureCountAtRun: 0,
          ...(downlinkWarnings.length > 0 ? { warnings: downlinkWarnings } : {}),
          ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
        });
        await this.recordPendingMerge(engine, skipConflicted);
        await this.writeFinalConfig(cfg, conflictResult, nowIso, historyId, channel);
        return conflictResult;
      }

      // 仅远端合并（无本地改动可推）：只做 pull 合并（不上传），或远端无新生且本地无改动（已在上方 upToDate 短路上）。
      // issue #136 / C组：纯下行的告警 / 风险扣下（deferredSections）/ 叶级冲突（heldLeafSections）同样算「没全做完」——
      // 终态不得写成 success，且被扣下分区必须落 pendingMerge（否则基线推进 + lastRemoteSections 保留会让被扣分区永不重提）。
      const heldOrDeferred = deferredSections.length > 0 || heldLeafSections.length > 0;
      // issue #155：未落地分区（磁盘上一轮的 + 本轮重新合并仍未生效的）同样算「没全做完」：
      // 本机状态已知不完整（基线故意没推进它们），终态不得写 success，更不得记成 'conflict'。
      const unlandedHeld = [...new Set([...unlandedSections, ...(await this.readUnlandedSections())])];
      const degraded = downlinkWarnings.length > 0 || heldOrDeferred || unlandedHeld.length > 0;
      // issue #155：未落地不是「告警」也不是「待裁决」—— 给它自己的文案键，用户才知道要等干净落地。
      const pullWarnings = unlandedHeld.length > 0
        ? [...downlinkWarnings, this.msg('sync.autosyncUnlandedHeld', { sections: unlandedHeld.join(', ') })]
        : downlinkWarnings;
      const pulledConflicted = [...new Set([...deferredSections, ...heldLeafSections])];
      const pullSkipReason = !degraded && appliedSections.length === 0
        ? ('unchanged' as const)
        : heldOrDeferred
          ? ('conflict' as const)
          : unlandedHeld.length > 0
            ? ('unlanded' as const)
            : degraded ? ('warning' as const) : undefined;
      // 零应用 + 零失败不许报 `partial`：白名单为空 / 全部按策略扣下时，本轮什么都没写、也没失败，
      // 报 partial 会让「按策略扣下」看起来像写坏了。跳因保持 `conflict`（review 里确实都是待人工确认），
      // 也不新增 skipReason 码（新增要连带动 client 字典与 skipReasonKey，本票不收这份成本）。
      // 边界：只降级「本来会报 partial」的轮次（degraded 为真）；applied 非空时仍是 partial
      // （例如 unlanded 扣留了一个分区），而无变化轮沿用既有 success(pull,unchanged) 契约。
      const zeroAppliedPartial = degraded && appliedSections.length === 0 && !applyFailed;
      const result: AutosyncRunResult = {
        status: zeroAppliedPartial ? 'skipped' : degraded || applyFailed ? 'partial' : 'success', direction: 'pull', appliedSections,
        ...(pullSkipReason !== undefined ? { skipReason: pullSkipReason } : {}),
        ...(pulledConflicted.length > 0 ? { conflictedSections: pulledConflicted } : {}),
        ...(pullWarnings.length > 0 ? { warnings: pullWarnings } : {}),
        ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
        historyId, consecutiveFailures: applyFailed ? cfg.consecutiveFailures + 1 : 0,
        ...(applyFailed ? { error: applyError } : {}),
      };
      await this.appendHistory(channel, {
        direction: 'pull', status: zeroAppliedPartial ? 'skipped' : degraded || applyFailed ? 'partial' : 'success', appliedSections,
        ...(pullSkipReason !== undefined ? { skipReason: pullSkipReason } : {}),
        ...(pulledConflicted.length > 0 ? { conflictedSections: pulledConflicted } : {}),
        ...(pullWarnings.length > 0 ? { warnings: pullWarnings } : {}),
        ...(heldLeafSections.length > 0 ? { heldSections: heldLeafSections } : {}),
        createdAt: nowIso, failureCountAtRun: applyFailed ? cfg.consecutiveFailures + 1 : 0,
        ...(applyFailed ? { error: applyError } : {}),
      });
      if (pulledConflicted.length > 0) await this.recordPendingMerge(engine, pulledConflicted);
      await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
      if (applyFailed) this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
      return result;
      };
      return typeof (engine as Partial<SyncEngine>).withRoundExportCache === 'function'
        ? await engine.withRoundExportCache(executeSyncedPhases, activeCache)
        : await executeSyncedPhases();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      const result: AutosyncRunResult = {
        status: 'failed', direction: 'none', error, historyId,
        consecutiveFailures: cfg.consecutiveFailures + 1,
      };
      await this.appendHistory(channel, {
        direction: 'both', status: 'failed', error,
        createdAt: nowIso, failureCountAtRun: cfg.consecutiveFailures + 1,
      });
      await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
      this.maybeNotify(cfg.consecutiveFailures + 1, historyId, nowIso, channel);
      return result;
    } finally {
      this.watcher?.resume();
      // 收尾 RunRegistry：不 finish 会让 autosync 的 running 记录滞留，期间任何再次 runOnce
      // 都会 register('autosync') → RunConflictError → 永远 skip(conflict)，后台同步就此停摆。
      // 同一收敛点也必须在**主 try 之外**的早退路径上调用（见 finishRun 的注释）。
      finishRun();
      // Phase 2 锁：始终释放（若本次成功获取）
      if (releaseLock !== null) {
        await releaseLock().catch(() => { /* 尽力而为 */ });
      }
    }
  }

  /**
   * 收尾：写该通道 autosync-config（lastRunAt / lastRunStatus / consecutiveFailures /
   * lastRunHistoryId / 本轮消息与跳过原因）。
   *
   * issue #79：**每一轮都必须覆盖上一轮的 lastRunMessage 与 lastRunSkipReason**。
   * 此前只在 `result.error !== undefined` 时写 lastRunMessage → 真机现场连续 16 次 skipped 期间，
   * 面板一直挂着几天前「旧地址连接超时」，用户据此去查网络；跳过原因则只进了 info 级日志
   * （默认日志级别 warn），所以「为什么没同步」在界面与日志里都看不见。
   * 现在：失败写错误原文；跳过写**结构化原因码**（界面按码取字典，语言在渲染那刻解析）；
   * 成功清空两者（空串/undefined 不进文件，见 autosync-config.toChannelPayload）。
   */
  /**
   * Phase 1：只读预检 —— 读该通道配置、列远端快照、判断「远端有新 / 本地有改动」。
   *
   * 为什么不持锁：这些步骤全是只读，但 plugins 分区的导出会为本机源（link: / file:）插件跑 npm pack
   * （真机实测 210MB 插件 44.7s/次、每轮重算）。放进 GLOBAL mutation 锁内，60s 一轮的轮询就让锁几乎
   * 全程被占，用户任何 destructive 操作都撞 423（2026-11-07 真机事故的根因）。
   * 结论**不具权威性**：调用方取到锁之后必须重跑一次（见 runOnceInternal 的 Phase 2）。
   */
  private async detectPhase(
    channel: SyncTransportType,
    cfg: AutosyncConfig,
    nowIso: string,
    historyId: string,
    /**
     * localCheck=false = 本轮只回答「远端有没有新快照」，不跑本地导出（60s 远端轮询专用）。
     * 本地是否改动由 realtime 监听与兜底 interval 负责；这不是近似判定 —— 需要比对时比的仍是载荷字节。
     */
    opts: { localCheck?: boolean; exportCache?: RoundExportCache } = {},
  ): Promise<AutosyncDetectOutcome> {
    // 读该通道 sync-config：按通道判定「已配置」——git 看 git.repoUrl、webdav 看 webdav.url。
    // SEC-03：「未配置」有两种成因 —— 真的没配，或存过的地址被白名单拒掉（读侧丢弃）。
    // 必须区分：后者如果说成前者的「尚未配置」，用户会一遍遍重填同一个被拒地址。
    const configIssues: SyncConfigIssue[] = [];
    const syncCfg = await this.readSyncConfigFn(channel, configIssues);
    if (!syncIsConfigured(syncCfg)) {
      const configIssue = describeConfigIssue(configIssues, channel);
      if (configIssue !== undefined) this.reportConfigIssue(channel, configIssue);
      const result: AutosyncRunResult = {
        status: 'skipped', direction: 'none', skipReason: 'unconfigured', historyId,
        consecutiveFailures: 0,
        ...(configIssue === undefined ? {} : { configIssue }),
      };
      await this.appendHistory(channel, {
        direction: 'both',
        status: 'skipped',
        skipReason: 'unconfigured',
        createdAt: nowIso,
        failureCountAtRun: 0,
        ...(configIssue === undefined ? {} : { configIssue }),
      });
      await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
      return { kind: 'skip', result };
    }

    if (!this.makeSyncEngine) {
      return {
        kind: 'skip',
        result: {
          status: 'skipped',
          direction: 'none',
          skipReason: 'disabled',
          historyId,
          consecutiveFailures: 0,
        },
      };
    }
    const engine = this.makeSyncEngine(syncCfg!);

    // 加密快照检测：远端最新快照为加密 → 自动同步无密码无法解密 → 整体跳过，
    // 同步历史记录 skipReason='encrypted'（提示需手动输入密码同步）。
    // 加密快照只通过手动推送/拉取产生与消费；自动同步仅处理普通快照。
    // list 失败宽容处理：视为无加密快照，继续正常流程（网络问题由后续链路暴露为 failed）。
    let encryptedRemote = false;
    // 本轮远端列表：加密快照检查与「远端是否有新快照」共用同一次 list。
    // 每次 list 都是一次真实网络往返（git = `pull --ff-only`，webdav = PROPFIND/GET），
    // 缺省 60s 轮询下多 list 一次 = 一天白跑 1440 次往返。
    let remoteMetas: readonly SyncSnapshotMeta[] | null = null;
    try {
      const metas = await engine.listSnapshots();
      remoteMetas = metas;
      const latestMeta = metas.length > 0 ? metas[metas.length - 1]! : null;
      encryptedRemote = latestMeta !== null && latestMeta.manifest.encrypted === true;
    } catch {
      encryptedRemote = false;
    }
    if (encryptedRemote) {
      const result: AutosyncRunResult = {
        status: 'skipped', direction: 'pull', skipReason: 'encrypted', historyId,
        consecutiveFailures: 0,
      };
      await this.appendHistory(channel, {
        direction: 'pull', status: 'skipped', skipReason: 'encrypted',
        createdAt: nowIso, failureCountAtRun: 0,
      });
      await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
      return { kind: 'skip', result };
    }

    // G 项（P1）：同一版远端快照已经评估过并写进 pendingMerge 时，远端轮询（不查本地）不再每 5 分钟
    // 重下载整包再 merge 一遍；只有远端出现了更新快照（latestId !== pending.remoteSnapshotId）才重新拉取。
    const latestMeta = remoteMetas !== null && remoteMetas.length > 0 ? remoteMetas[remoteMetas.length - 1]! : null;
    if (opts.localCheck === false && latestMeta !== null && typeof (engine as Partial<SyncEngine>).pendingMergeRemoteId === 'function') {
      const pending = await engine.pendingMergeRemoteId().catch(() => null);
      if (pending !== null && pending.remoteSnapshotId === latestMeta.id && pending.sections.length > 0) {
        const result: AutosyncRunResult = {
          status: 'skipped', direction: 'pull', skipReason: 'conflict',
          conflictedSections: pending.sections, historyId, consecutiveFailures: 0,
        };
        await this.appendHistory(channel, {
          direction: 'pull', status: 'skipped', skipReason: 'conflict',
          conflictedSections: pending.sections, createdAt: nowIso, failureCountAtRun: 0,
        });
        await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
        return { kind: 'skip', result };
      }
    }

    // 事件驱动触发（§3.1/§3.2/§3.3 看变化不看时间）：
    // - remoteNew：远端是否出现比本地祖先更新的快照 → 决定是否做下载合并（Phase A）；
    // - localDirty：本地 portable 配置相对基线是否真的变了 → 决定是否上传（Phase C）。
    // 定时器只是兜底轮询；真正驱动是这两个「变化」信号。
    // 列表拿不到（网络失败）时 remoteMetas 为 null → 检测自己再 list 一次，行为与改造前一致
    const remoteNew = await this.detectRemoteNew(engine, remoteMetas ?? undefined);
    // 关掉本地检测时 localDirty 恒 false：远端也没变 → 立刻 upToDate，一次导出都不跑。
    const localDirty = opts.localCheck === false
      ? false
      : (opts.exportCache !== undefined && typeof (engine as Partial<SyncEngine>).withRoundExportCache === 'function'
          ? await engine.withRoundExportCache(() => this.detectLocalChange(engine), opts.exportCache)
          : await this.detectLocalChange(engine));
    // SYN-05：首轮（从未跑过）与「远端有新快照」是覆盖风险最高的两个时刻 —— 由
    // resolveConflictPushPolicy 统一把这两处的 ask 标成 forced。
    const firstRun = (cfg.lastSuccessAt === undefined || cfg.lastSuccessAt === '')
      && (cfg.lastRunAt === undefined || cfg.lastRunAt === '');

    // 两端都无变化 → 什么都不做，记为 upToDate（不重复拉取/不空转）。
    // P0-2：upToDate 空轮不得洗白上一轮真实同步结论（failed 状态、错误信息、连续失败计数）；
    // 只刷新检查时间 lastRunAt 与检查态 lastCheckStatus（见 writeFinalConfig）。
    if (!remoteNew && !localDirty) {
      const result: AutosyncRunResult = {
        status: 'success', direction: 'none', skipReason: 'upToDate', historyId,
        consecutiveFailures: cfg.consecutiveFailures,
      };
      await this.appendHistory(channel, {
        direction: 'both', status: 'success', skipReason: 'upToDate',
        createdAt: nowIso, failureCountAtRun: cfg.consecutiveFailures,
      });
      await this.writeFinalConfig(cfg, result, nowIso, historyId, channel);
      return { kind: 'skip', result };
    }
    return { kind: 'work', engine, remoteNew, localDirty, firstRun };
  }

  /**
   * P2（2026-11-14 真机事故）：把「本轮被冲突挡下的分区」写进 sync-state.pendingMerge。
   *
   * 过去自动同步只在历史里留一句「冲突」，sync-state 里没有可挂入口的持久对象 ——
   * 首页「待裁决」徽章于是只有颜色没有去处，用户点不动、也不知道该去哪裁决。
   * 这里由引擎按**本轮实际合并过的远端快照 id** 落 pendingMerge（同远端快照连续冲突保留首次 since），
   * 界面据 /sync/status 的 pendingMerge 显示待裁决分区，首页那一行据此跳到同步页。
   *
   * 尽力而为：写待裁决失败绝不能把「远端有冲突」这一事实变成 failed（那会累加连续失败计数）。
   */
  private async recordPendingMerge(engine: SyncEngine, sections: SectionId[]): Promise<void> {
    if (sections.length === 0) return;
    if (typeof (engine as Partial<SyncEngine>).recordPendingMerge !== 'function') return;
    try {
      await engine.recordPendingMerge(sections);
    } catch (err) {
      this.host.log.warn(`自动同步待裁决分区未能落盘：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async writeFinalConfig(
    base: AutosyncConfig,
    result: AutosyncRunResult,
    nowIso: string,
    historyId: string,
    channel: SyncTransportType,
  ): Promise<void> {
    // P0-2：upToDate 空轮只更新「最近一次检查」字段组（lastRunAt + lastCheckStatus），
    // 原样保留「最近一次真实同步结论」字段组（lastSyncAt / lastSuccessAt / lastRunStatus /
    // lastRunMessage / lastRunSkipReason / lastRunSkipCount / lastRunHistoryId / consecutiveFailures / lastRunNextRetryAt）。
    if (result.status === 'success' && result.skipReason === 'upToDate') {
      this.syncRetryCache(channel, base.lastRunNextRetryAt);
      await this.writeConfig(channel, {
        ...base,
        lastRunAt: nowIso,
        lastCheckStatus: 'upToDate',
      });
      return;
    }
    const skipReason = result.status === 'failed' ? undefined : result.skipReason;
    const countsConflicts = skipReason === 'conflict' || skipReason === 'conflict-kept-local';
    const skipCount = !countsConflicts || result.conflictedSections === undefined
      ? undefined
      : result.conflictedSections.length;
    const isRealSuccess = result.status === 'success' && result.skipReason !== 'upToDate';
    // 需求 2：partial 也是失败信号（连续失败计数已递增），退避与定时器必须跟着走，
    // 否则部分失败会按正常间隔无限重跑、永远不进入退避。
    const failedRun = result.status === 'failed' || (result.status === 'partial' && result.consecutiveFailures > 0);
    const lastSuccessAt = isRealSuccess ? nowIso : base.lastSuccessAt;
    let nextRetryIso: string | undefined;
    if (failedRun && result.consecutiveFailures > 0) {
      const nowMs = Date.parse(nowIso);
      const isRealtime = base.realtime ?? DEFAULT_AUTOSYNC_REALTIME;
      const pollMs = clampRemoteCheckMs(base.remoteCheckMs ?? DEFAULT_AUTOSYNC_REMOTE_CHECK_MS);
      const scheduleBaseMs = isRealtime ? Math.min(intervalToMs(base.interval), pollMs) : intervalToMs(base.interval);
      nextRetryIso = computeNextRetryIso(
        Number.isNaN(nowMs) ? this.now().getTime() : nowMs,
        scheduleBaseMs,
        result.consecutiveFailures,
      );
    }
    this.syncRetryCache(channel, nextRetryIso);
    const updated: AutosyncConfig = {
      ...base,
      lastRunAt: nowIso,
      lastCheckStatus: result.status,
      lastSyncAt: nowIso,
      ...(lastSuccessAt !== undefined && lastSuccessAt !== '' ? { lastSuccessAt } : {}),
      lastRunStatus: result.status,
      consecutiveFailures: result.consecutiveFailures,
      // 历史被压掉的轮次没有新记录 id —— 保留上一条真记录的 id，绝不指向不存在的条目。
      lastRunHistoryId: this.historyDeduped ? (base.lastRunHistoryId ?? historyId) : historyId,
      lastRunMessage: result.error ?? '',
      lastRunSkipReason: skipReason,
      lastRunSkipCount: skipCount,
      ...(nextRetryIso === undefined ? {} : { lastRunNextRetryAt: nextRetryIso }),
    };
    if (nextRetryIso === undefined) delete updated.lastRunNextRetryAt;
    await this.writeConfig(channel, updated);
    if (failedRun && !this.stopped && this.remoteTimers.has(channel)) {
      this.scheduleRemoteChannelTimer(channel);
    }
  }

  /**
   * 连续失败 ≥ 3 → 通知（host.log.warn）。
   *
   * issue #105：通知的持久痕迹只留历史 entry 的 notifiedAt。
   * 此前这里把通知文案写进 autosync-config.lastRunMessage —— 那是「本轮错误原文」的字段，
   * 一个字段两种语义，界面就无法判断该显示什么；而且 entry.notifiedAt 只在内存对象上改、
   * 从未落盘（sync-history 当时只有 append），通知事实其实没留下。现在两者都走一处：
   * 通知文案只进日志，notifiedAt 落盘到历史记录。
   */
  private maybeNotify(failures: number, historyId: string, nowIso: string, channel: SyncTransportType): void {
    if (failures < 3) return;
    this.host.log.warn(`自动同步连续失败 ${failures} 次，请检查仓库配置/凭据（${channel}）`);
    // readHistory 走注入的 readHistoryFn（测试可替换），写入仍是原子落盘
    void markAutosyncNotified(this.syncDir, nowIso, nowIso, { readHistory: this.readHistoryFn })
      .catch(() => { /* 尽力而为 */ });
  }
}

/**
 * 从 MergePlan 构造 SyncApplyPlan —— **单一决策源 = risk.ts 的 classifyMergePlan**
 * （audit-sync sync-F5）。
 *
 * 此前本函数自己写了一套「非 skip 非 conflict 一律 autoApply」的分流，绕过了风险分级：
 * medium/high 分区（plugins/mcp/workspaces…）会在无人确认时被自动写进本地，与
 * `classifyMergePlan`（低风险自动应用；medium/high → 待审）分叉；`merged === undefined`
 * 的项还会被静默丢进 skipped。
 *
 * 现在委托 classifyMergePlan（firstSync=false：真正的首次同步没有祖先基线，merge 已把
 * 两侧差异判成 conflict → 走人工确认），并把「决策明确但缺 merged 数据」的项保守改判为
 * review —— 绝不静默应用空载荷。
 */
export function buildAutoApplyPlan(plan: MergePlan): SyncApplyPlan {
  const split = classifyMergePlan(plan, { firstSync: false });
  const autoApply = split.autoApply.filter((s) => s.merged !== undefined);
  const review = [
    ...split.review,
    ...split.autoApply.filter((s) => s.merged === undefined),
  ];
  return { autoApply, review, skipped: split.skipped };
}

/**
 * 同步通道是否「已配置」：git 看 git.repoUrl 非空；webdav 看 webdav.url 非空；
 * 未配置（null / 缺字段）→ false。作为 autosync 未配置跳过的判定依据。
 */
export function syncIsConfigured(cfg: SyncConfig | null): boolean {
  if (cfg === null || typeof cfg !== 'object') return false;
  if (isWebDavConfig(cfg)) {
    return typeof cfg.webdav.url === 'string' && cfg.webdav.url !== '';
  }
  if (isGitConfig(cfg)) {
    return typeof cfg.git.repoUrl === 'string' && cfg.git.repoUrl !== '';
  }
  // 云端点通道：非密字段已解析出来（读取层对未配置一律回 null）；这里再核一次必填项。
  // 缺任一必填 → 视为未配置 → autosync 安静跳过（unconfigured），不抛错、不空转。
  if (isS3Config(cfg)) {
    return cfg.s3.bucket !== '' && cfg.s3.accessKeyId !== '';
  }
  if (isGistConfig(cfg)) {
    return cfg.gist.gistId !== '';
  }
  return false;
}

/**
 * SEC-03：从读侧收集到的 issue 里挑出本通道的成因（`code(channel): message`），
 * 没有就返回 undefined —— 「真的没配」绝不伪造原因（无幻影告警）。
 * 多通道并存时只取本通道，git 的拒因不该挂在 webdav 的历史里。
 */
export function describeConfigIssue(
  issues: readonly SyncConfigIssue[],
  channel: SyncTransportType,
): string | undefined {
  const own = issues.filter((issue) => issue.channel === channel);
  if (own.length === 0) return undefined;
  return own.map((issue) => `${issue.code} (${issue.channel}): ${issue.message}`).join('; ');
}

/**
 * 缺省远端新快照检测（§3.2）：engine 实现了 hasNewRemoteSnapshot() → 调用；
 * 否则（测试 mock 未实现）保守返回 true（假设有新生，保持旧行为=每次都尝试拉取）。
 * `listed` 透传给引擎：本轮已 list 过就直接复用，不再多跑一次网络往返。
 */
async function defaultDetectRemoteNew(engine: SyncEngine, listed?: readonly SyncSnapshotMeta[]): Promise<boolean> {
  const fn = (engine as unknown as { hasNewRemoteSnapshot?: (listed?: readonly SyncSnapshotMeta[]) => Promise<boolean> }).hasNewRemoteSnapshot;
  if (typeof fn === 'function') {
    try {
      return await fn.call(engine, listed);
    } catch {
      return true; // 检测失败保守视为有新生，避免漏拉
    }
  }
  return true;
}

/**
 * 缺省本地变化检测（§3.1）：engine 实现了 hasLocalChanges() → 调用；
 * 否则（测试 mock 未实现）保守返回 true（假设有本地改动，保持旧行为=每次都尝试上传）。
 */
/**
 * 缺省 watcher 工厂 = 真实 fs.watch（SyncWatcher）。
 * targets 由 watch-scope 的静态清单派生（纯函数、不读磁盘），profile 只影响 profiles/ 下的路径。
 */
function defaultMakeWatcher(opts: WatcherFactoryOptions): SyncWatcher {
  return new SyncWatcher({
    homeDir: opts.homeDir,
    ...(opts.osHomeDir === undefined ? {} : { osHomeDir: opts.osHomeDir }),
    targets: buildWatchTargets({ homeDir: opts.homeDir, osHomeDir: opts.osHomeDir, profile: opts.profile }),
    log: opts.log,
    onFlush: opts.onFlush,
  });
}

async function defaultDetectLocalChange(engine: SyncEngine): Promise<boolean> {
  const fn = (engine as unknown as { hasLocalChanges?: () => Promise<boolean> }).hasLocalChanges;
  if (typeof fn === 'function') {
    try {
      return await fn.call(engine);
    } catch {
      return true; // 检测失败保守视为有改动，避免漏传
    }
  }
  return true;
}
