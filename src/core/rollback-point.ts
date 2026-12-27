/**
 * 工作区 + 会话回滚点引擎（t1：把「三态同点检查点」改写为「工作区 + 会话回滚」）。
 *
 * ## 口径（S1–S8）
 * - **S1 自动留点**：不再有手动「拍点」表单，也没有 capture 子路径。宿主订阅
 *   `session/event`，每见到一个 `turn/end` 就为**当前会话**留一个回滚点 =
 *   工作区快照（内容寻址入对象仓）+ 会话游标（事件数 / 字节长度 / fork 边界）。
 * - **S2 两态**：只有 `workspace` 与 `session`。**没有** config 第三态，**没有**
 *   `samePointVerdictOf`（两态之间没有「同点」可判；`spreadMs` 只作为诚实事实回传）。
 * - **S3 会话回退 = fork 子会话**：在**目标回合开始前的稳定边界**（boundarySeq =
 *   该回合 `turn/start` 事件的 seq − 1）用 `ctx.sessions.fork(source, boundary, childId?)`
 *   切一个子会话；**原会话日志只读、绝不改写**（这与旧版「逐字节写回日志」相反，
 *   旧版的静止期门 / 分叉门 / 字节副本写回因此全部下线）。结果回传 `childSessionId`。
 *   fork 由宿主注入的 seam 提供（core 不 import @deepseek-ai/* —— 架构边界）。
 * - **S4 工作区恢复 = 只覆盖记录在案的路径 + 只删「未记录且可证」的路径**：写回前先做**只读校验**
 *   （路径必须落在记录里的分块内 + 对象仓内容 SHA-256 必须与记录一致），任何一条不合格 →
 *   **零写入**整体失败。
 *   删除（用户 2026-10-11 定案 A + 2026-10-12 修法 A+B）只作用于**能证明「留点时刻不存在」**的路径：
 *   候选 = 当前存在、在分块内、且**不在**证明名单里（证明名单 = `files` ∪ `skipped` ∪
 *   `unreadableFiles` ∪ `excludedDirs` ∪ **路径索引** `pathIndex` —— 捕获时走查过的全部路径，
 *   gzip 对象；逐条跳过名单被记录上限截断时它就是那份完整名单）。候选再过安全判据才删
 *   （`.git`/`node_modules` 段、插件数据区、分块外、非绝对路径、单文件超上限一律**拒删**并如实进
 *   `createdSkipped`）；**证明名单不完整时一条都不删**（只有两类情形：跳过名单被截断时路径索引缺失/读不出
 *   —— 老台账、对象丢失、gzip 坏；或有读不出的目录）。**「预算截断」本身不再拒删** —— 旧口径拿它当「捕获不完整」整体放弃，
 *   于是大工作区（本仓实测 88 138 个文件）里每个点都不删，中间回合新建的文件全部留在工作区。
 *   预览与执行**共用同一份规划**（`planCreatedRemovals`）⇒ 预览说会删的 = 实际删的。
 *   **捕获边界口径（t13 冻结）**：单文件上限 `maxFileBytes`（缺省 = 总量预算 `maxBytes`）**先 stat 判大小**，
 *   超限就跳过、绝不整份读进内存；文件数预算（maxFiles）与字节预算（maxBytes）耗尽时其后**每一条**都进
 *   `skipped` 并带原因（`too-large` / `budget-bytes` / `budget-files`）；`skipped` 列表记录上限
 *   `maxSkippedEntries`（缺省 5000）只影响**记录条数**，超出只计数 + 置 `skippedTruncated`，
 *   `skippedCount` 仍是跳过事件总数、如实回传 —— **绝不静默丢弃，也不整点丢弃**。
 * - **S5 安全链**：只读预览（零写入）→ 二次确认（`userConfirmed` 必须**恰好** true，
 *   否则 `confirmation-required`）→ 恢复前自动留**救援点**（guard）→ 写回 →
 *   **T10：救援点的成败判据是「台账真的写进去了」（`appendRecord` 成功）**，不是「拿到了内存 record」：
 *   写失败时 `require` 档整体中止（`guard-failed`、零写入），`warn` 档只告警继续且**不报** `guardPointId`。
 *   **逐文件重新读回并核对 SHA-256**；任一不符或任一写失败 → **整体回滚到恢复前状态**
 *   （把每个被触碰文件写回前像；本来不存在的就删掉我们刚创建的那个）→ 结构化失败。
 *   写路径由路由层过 withMutationLock + SAFE MODE（引擎不持锁）。
 *   **准入判定只有一份口径（t22）**：回退只拒 `protected`（不可回退）与 `incomplete`（需显式
 *   `allowPartial`）；`kind:'guard'` 的救援点**可以**作为回退目标 —— 它是「回到回退前那一刻」的
 *   唯一路径。`canRestore`（能否回退）与 `canRemove`（能否删除，排除 guard）**互相独立**。
 * - **S6 留存（t14 冻结 + 2026-10-12 追加 guard 全局上限）**：自动点每会话最多
 *   `maxRecordsPerSession`（缺省 20）、全局最多 `maxRecords`（缺省 50），**只删最旧的自动点**。
 *   `kind:'guard'` 的救援点（回退前自动留）**不占**自动点预算、**不受** 20/50 淘汰，也**不被用户
 *   删除**（`remove` 一律 `protected-point`）—— 因此它有**自己的两道**上限：每会话
 *   `maxGuardsPerSession`（`ROLLBACK_MAX_GUARDS_PER_SESSION`，缺省 20）→ 全局 `maxGuards`
 *   （`ROLLBACK_MAX_GUARDS`，缺省 50）；两轮都只淘汰最旧的 guard，否则「反复回退 + 多会话」
 *   会让台账无界增长。guard 的全局 50 与自动点的全局 50 **互相独立**（谁也不吃谁的额度）。
 *   `protected:true` 的点仍「只进不出」（生产路径造不出来：capture 端点已下线、tracker 不设 protect）。
 *
 * ## 机器可读、零用户可见文案
 * 本模块只回 code / reasonCode（枚举）与技术细节（路径、errno、计数）；用户可见文案一律
 * 由界面层按字典键映射。code → HTTP 的映射在路由层 `rollbackHttpStatus`。
 *
 * ## 会话日志是不透明字节流
 * 本模块不解析会话日志格式（不做 generation 归位）：会话态只记录 sessionId / 事件游标 / 字节数 /
 * 内容指纹，**且只在容量允许时**把字节副本放进对象仓（仅为审计证据；回退不依赖它）。
 *
 * **唯一的例外（t9）**：为了把「fork 子会话的继承回合」解析到祖先点上，需要知道
 * **谁是从谁播种来的** —— 这只能读会话日志的**第一帧头**（只读、有界 64 KiB、带 mtime+size 缓存，
 * 见 {@link readSessionForkHeader}）。它**不参与任何捕获**（点的字节仍是不透明流），
 * 也只登记「历史被继承」的 fork 子会话（子代理会话的回合号是它自己的，按回合上溯会误命中）。
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  hasAsarSegment,
  isInsidePath,
  ROLLBACK_CAPTURE_LIST_LIMIT,
  ROLLBACK_CAPTURE_STAT_BATCH,
  ROLLBACK_PATH_CACHE_NAME,
  ROLLBACK_PATH_CACHE_VERSION,
  ROLLBACK_UNWALKED_DIRS_LIMIT,
  RollbackCaptureStore,
  type ChunkWalkSink,
  type RollbackFileStat,
} from './rollback/index.ts'
export {
  hasAsarSegment,
  isInsidePath,
  ROLLBACK_CAPTURE_LIST_LIMIT,
  ROLLBACK_CAPTURE_STAT_BATCH,
  ROLLBACK_PATH_CACHE_NAME,
  ROLLBACK_PATH_CACHE_VERSION,
  ROLLBACK_UNWALKED_DIRS_LIMIT,
}

import { atomicWriteFile } from '../utils/atomic-write.ts'
import { isRecord } from '../utils/guards.ts'
import type { DiffHunk } from '../utils/line-diff.ts'
import {
  ROLLBACK_DEFAULT_POLL_INTERVAL_MS,
  RollbackAutoTracker,
  rollbackSessionBindingOf,
  rollbackTrackedEventOf,
  turnOfData,
  type RollbackActivityPort,
  type RollbackActivityRecorder,
  type RollbackBindingNarrowResult,
  type RollbackEventNarrowResult,
  type RollbackSessionBinding,
  type RollbackTrackedEvent,
  type RollbackTrackerOptions,
  type RollbackTrackerResult,
} from './rollback/index.ts'
export {
  ROLLBACK_DEFAULT_POLL_INTERVAL_MS,
  RollbackAutoTracker,
  rollbackSessionBindingOf,
  rollbackTrackedEventOf,
  type RollbackActivityPort,
  type RollbackActivityRecorder,
  type RollbackBindingNarrowResult,
  type RollbackEventNarrowResult,
  type RollbackSessionBinding,
  type RollbackTrackedEvent,
  type RollbackTrackerOptions,
  type RollbackTrackerResult,
}
import type { IgnoreRules } from './rollback-ignore-rules.ts'
import type { RollbackWriteAttributionPort } from './rollback-attribution.ts'
import { UndoJournalWriter, type InterruptedUndo } from './rollback-undo-journal.ts'
import { errorDetail, findInterruptedRollbacks, recoverInterruptedRollbackDir, UndoStager, withLedgerWriteLock } from './rollback/index.ts'
import {
  ROLLBACK_FILE_DIFF_LIMITS,
  ROLLBACK_PREVIEW_DIFF_MAX_FILE_BYTES,
  ROLLBACK_PREVIEW_DIFF_MAX_TOTAL_BYTES,
  ROLLBACK_PREVIEW_DIFF_MAX_WORK,
  ROLLBACK_PREVIEW_DIFF_TOTAL_WORK,
  RollbackPreviewService,
  classifyPreviewStatFailure,
} from './rollback/index.ts'
export {
  ROLLBACK_FILE_DIFF_LIMITS,
  ROLLBACK_PREVIEW_DIFF_MAX_FILE_BYTES,
  ROLLBACK_PREVIEW_DIFF_MAX_TOTAL_BYTES,
  ROLLBACK_PREVIEW_DIFF_MAX_WORK,
  ROLLBACK_PREVIEW_DIFF_TOTAL_WORK,
  classifyPreviewStatFailure,
}
import {
  ROLLBACK_DETAIL_LIMIT,
  ROLLBACK_LEFTOVER_LIST_LIMIT,
  ROLLBACK_MAX_CREATED_REMOVALS,
  ROLLBACK_REWIND_ORDER,
  RollbackRewindService,
} from './rollback/index.ts'
export {
  ROLLBACK_DETAIL_LIMIT,
  ROLLBACK_LEFTOVER_LIST_LIMIT,
  ROLLBACK_MAX_CREATED_REMOVALS,
  ROLLBACK_REWIND_ORDER,
}
import {
  ROLLBACK_ANCESTOR_MAX_DEPTH,
  ROLLBACK_FORK_LINKS_MAX_READS,
  ROLLBACK_FORK_LINKS_TTL_MS,
  ROLLBACK_INHERITED_LEDGER_TTL_MS,
  ROLLBACK_INHERITED_VIEW_MAX,
  RollbackLineageIndex,
} from './rollback/index.ts'
export {
  ROLLBACK_ANCESTOR_MAX_DEPTH,
  ROLLBACK_FORK_LINKS_MAX_READS,
  ROLLBACK_FORK_LINKS_TTL_MS,
  ROLLBACK_INHERITED_LEDGER_TTL_MS,
  ROLLBACK_INHERITED_VIEW_MAX,
}
import {
  applyByteBudget,
  nextDeltaBase,
  pathKey,
  planDeltaStorage,
  selectPruneEntries,
  type RollbackDeltaBase,
} from './rollback/index.ts'
import {
  cleanupOrphanTempFiles,
  entrySummaryOf,
  ROLLBACK_DEFAULT_LEDGER_BYTES,
  ROLLBACK_UNDO_DIR_NAME,
  RollbackLedger,
  type RollbackLedgerManifestEntry,
  type RollbackLedgerMigration,
  type RollbackLedgerPrepared,
} from './rollback-ledger.ts'
import type {
  RollbackCode,
  RollbackGuidance,
  RollbackGuardPolicy,
  RollbackMode,
  RollbackOutcome,
  RollbackPathIndex,
  RollbackPointKind,
  RollbackPointRecord,
  RollbackPointSummary,
  RollbackSegmentStatus,
  RollbackSegmentSummary,
  RollbackSessionPayload,
  RollbackStateKind,
  RollbackTrack,
  RollbackWorkspaceFile,
  RollbackWorkspacePayload,
} from './rollback-types.ts'
export type {
  RollbackCode,
  RollbackGuidance,
  RollbackGuardPolicy,
  RollbackMode,
  RollbackOutcome,
  RollbackPathIndex,
  RollbackPointKind,
  RollbackPointRecord,
  RollbackPointSummary,
  RollbackSegmentStatus,
  RollbackSegmentSummary,
  RollbackSessionPayload,
  RollbackStateKind,
  RollbackTrack,
  RollbackWorkspaceFile,
  RollbackWorkspacePayload,
} from './rollback-types.ts'

/* ------------------------------------------------ 跨会话回退的归属证据 */

/** 合并被拒绝的机器原因（界面映射成字典键，绝不裸渲染） */

/** 逐字节相等（救援点当 base 的自证用） */

/* ------------------------------------------------------------------ 常量 */

export const ROLLBACK_SCHEMA_VERSION = 2
/** 回滚点库目录名（dataDir/rollback-points）——路由族 /recovery/rollback-points/* 同源 */
export const ROLLBACK_POINTS_DIR_NAME = 'rollback-points'
/**
 * 台账**清单**文件名（v3，issue #89）：它只是一份小清单（元数据 + 段摘要），
 * 完整记录在 records/<id>.json、工作区载荷在 payloads/<sha256>.json —— 清单里绝不含大数组。
 */
export const ROLLBACK_LEDGER_NAME = 'index.json'
export const ROLLBACK_OBJECTS_DIR_NAME = 'objects'
/**
 * 台账字节预算（records/ + payloads/）的缺省值，可由 RollbackEngineOptions.ledgerBytesBudget 覆盖。
 * 为什么需要它：ROLLBACK_MAX_RECORDS（50）只限**条数**；本机实测 50 条 = 473 MB 直接把宿主撑爆。
 */
export { ROLLBACK_DEFAULT_LEDGER_BYTES }
/** 全局自动点上限（S6）；protected / guard 点不占预算、只进不出 */
export const ROLLBACK_MAX_RECORDS = 50
/** 每会话自动点上限（S6） */
export const ROLLBACK_MAX_RECORDS_PER_SESSION = 20
/**
 * 每会话 **guard 点**上限（S6 的显式例外，t14 冻结）：guard 是「回退前自动救援点」，
 * 用户无法手动删除（remove 一律回 protected-point），所以**必须**有自己的上限，
 * 否则反复回退会让台账无界增长。超过上限时只淘汰**最旧的 guard**（每会话各自计）。
 *
 * 与 20/50 的关系：guard **不占**自动点预算、也**不**被自动点的 20/50 淘汰；
 * 反过来自动点也不会因 guard 的淘汰而受影响。protected 点（只有测试能造出来 ——
 * capture 端点已下线、tracker 从不设 protect）仍保持「只进不出」。
 */
export const ROLLBACK_MAX_GUARDS_PER_SESSION = 20
/**
 * **全局** guard 点上限（S6 的第二道 guard 预算，用户 2026-10-12 追加）。
 *
 * 每会话 20 只挡住单个会话：本机 1300+ 会话时，跨会话的 guard 仍会无界增长（台账 + 对象仓
 * 都留在磁盘上）。所以全局再设一道 —— 全部会话的 guard 合计最多 50，超出只淘汰**最旧的 guard**。
 *
 * 与自动点的全局 `ROLLBACK_MAX_RECORDS`（50）**互相独立**：两类各自计预算，谁也不吃谁的额度
 * （数值相同纯属巧合，不构成耦合 —— 改一个不必改另一个）。
 */
export const ROLLBACK_MAX_GUARDS = 50
export const ROLLBACK_DEFAULT_MAX_FILES = 20000
export const ROLLBACK_DEFAULT_MAX_BYTES = 512 * 1024 * 1024
/** 单文件上限（缺省 = 总量预算）：超限文件**先 stat 判大小后跳过**，绝不整份读进内存 */
export const ROLLBACK_DEFAULT_MAX_FILE_BYTES = 64 * 1024 * 1024
/**
 * 用户可在分块根放的忽略规则文件名（语法同 .gitignore 的常用子集；见 rollback-ignore-rules.ts）。
 * 被忽略的**文件**照旧进 skipped（证明名单仍完整）；被忽略的**整个目录**不进走查，
 * 因此证明名单不完整 ⇒ 该点的删除集整体拒绝（fail-closed）。
 */
export const ROLLBACK_IGNORE_FILE_NAME = '.dsh-rollback-ignore'
/** skipped / excludedDirs 列表的**记录条数**上限：超出只计数 + 置 skippedTruncated（计数仍如实回传） */
export const ROLLBACK_SKIPPED_LIST_LIMIT = 5000
/** 会话日志超过此大小则只记游标 + 弱指纹（字节副本不进对象仓） */
export const ROLLBACK_DEFAULT_SESSION_MAX_BYTES = 32 * 1024 * 1024
/** 预览里「该会话日志刚被写过」的窗口（仅供提示；fork 只读，不再据此拒绝） */
export const ROLLBACK_DEFAULT_SESSION_QUIESCENT_MS = 30_000

/**
 * 工作区捕获的**挂钟时间预算**（缺省 30 s）。
 *
 * 为什么需要（对标 dsh-turn-rewind 的 `deadline.ts`、dsh-checkpoint-rewind 至今未合并的 PR #25）：
 * 捕获路径此前只有「文件数 / 总字节 / 单文件字节」三个**规模**上限，没有**时间**上限 ——
 * 一个「文件数很多但总量不大」的工作区能让 walk + stat + sha256 跑很久。
 * 超预算**不是失败**：已收条目照常成点（ok=true），未走查的部分按 `budget-time` 逐条留痕、
 * `truncated` 置真 ⇒ 删除集自动 fail-closed（证明名单不完整就一条都不删）。
 */
export const ROLLBACK_DEFAULT_CAPTURE_BUDGET_MS = 30_000
/**
 * 自适应预算区间（见 RollbackEngineOptions.captureBudgetMs）：上一次留点被截断 ⇒ 下次 ×2，
 * 上一次只用掉不到 1/4 ⇒ 下次 ÷2。区间外不再调整（避免无限拉长 / 缩到不可用）。
 */
export const ROLLBACK_MIN_CAPTURE_BUDGET_MS = 10_000
export const ROLLBACK_MAX_CAPTURE_BUDGET_MS = 120_000
/**
 * 捕获期「读内容 + 写对象仓」的并发上限。
 *
 * 为什么必须并发：真机实测（34k 文件 / 512 MiB）一次全量捕获 175 s，其中 **148 s 花在
 * 31,702 次对象写**（一次 4.7 ms：temp + fsync + rename），而走查本身只要 0.66 s。
 * 对象写入是纯 I/O，串行做等于把预算全花在等待上 ⇒ 覆盖永远只有一小半。
 * 并发上限与**在飞字节闸门**共同限流（在飞内容上界 = `captureInFlightBytes`）。
 */
export const ROLLBACK_DEFAULT_CAPTURE_CONCURRENCY = 16
/**
 * 捕获期**读入内存、尚未落对象仓**的内容字节上限（真正的内存闸门）。
 *
 * 为什么必须独立于 `maxFileBytes`（0.1.74 真机闪退事故，2026-10-16）：
 *  `maxFileBytes` 的缺省是**总量预算** `maxBytes`（512 MiB）。并发捕获把闸门接到它上面，
 *  于是「同时在飞的内容」可以到 ~512 MiB —— 串行实现的上界是「一份文件」，并发实现的
 *  上界是「闸门限额」，两者差着两三个数量级。真机表现：发出消息后 1–2 s（= `turn/start`
 *  开始留点）DSH Desktop 宿主被系统终止 ⇒ 桌面闪退（无 JS 栈、插件零错误、
 *  退出码是「被外部终止」形状）。这里取一个小常量当闸门；要放宽只能显式传
 *  `captureInFlightBytes`，且被 `maxBytes` 夹住。
 */
export const ROLLBACK_DEFAULT_CAPTURE_INFLIGHT_BYTES = 32 * 1024 * 1024

/**
 * 「删除回退点之后新建的路径」的**整套上限**（用户 2026-10-11 定案 A）。
 * 超过就整套拒绝（fail-closed），绝不删一半 —— 半套删除既没有可解释的状态，也无法整体回滚。
 */

/**
 * E1：预览里「逐文件行级统计」的规模上限。四条**只影响** `workspace.files[].added/removed`：
 * 触到任一条的条目仍然照给 status，但 added/removed 置 null 且 truncated=true ——
 * **宁可说「不知道」，也绝不谎报行数**。
 *
 * 为什么需要：预览要读「快照对象 + 当前文件」两份内容再做行级 diff，而一个点的记录可能有上千条目；
 * 没有上限时一次预览就能把宿主的 I/O 与 CPU 拖住。
 * - 单文件 1 MiB：单条目的读写/解码都钉在一个小上限内（绝大多数源码文件远小于它）；
 * - 单张预览累计 32 MiB：与捕获期字节预算（`ROLLBACK_DEFAULT_MAX_BYTES`）同量级；
 * - 单文件 8e6 步 / 单张预览 32e6 步：行级 diff 是 Myers O((N+M)·D)，步数上限就是时间上限
 *   （32e6 步在毫秒~百毫秒量级），避免「大文件被整篇改写」这种最坏情形把请求拖死。
 */
/**
 * 单文件前后对照（fileDiff）的展示上限：
 *  · maxFileBytes 与预览行数统计**同一档**（同一份数据不该有两个口径）；
 *  · context = 变更块外保留的上下文行数（3，与 git unified diff 一致）。
 * 超限时的行为是**说「看不了」**（结构化 reason + 空 hunks），绝不截半截差异。
 */

/** 恢复顺序（工作区在前；工作区失败即中止后面的会话段） */

/** 存储栈缺失时给出的组合指引（技术标识；界面按 code 映射字典键） */
export const ROLLBACK_STORAGE_REQUIREMENTS: readonly string[] = [
  '@deepseek-ai/dsh-storage',
  '@deepseek-ai/dsh-storage-json',
  '@deepseek-ai/dsh-storage-domain',
]

/* ------------------------------------------------------------------ 类型 */

/* 类型定义已统一移至 ./rollback-types.ts 并在文件头 re-export */

/**
 * 台账（records/ + payloads/）的可观测快照。
 * 路由层转发给界面时必须**照抄字段名与形状**（issue #89 的交付契约）。
 */
export interface RollbackLedgerStatus {
  /** 清单里的记录条数 */
  records: number
  /** records/ + payloads/ 当前总字节 */
  bytes: number
  /** 生效的字节预算（缺省 ROLLBACK_DEFAULT_LEDGER_BYTES） */
  budgetBytes: number
  /** 本进程内被**预算**淘汰的自动点累计数（条数淘汰不计入） */
  evicted: number
  /**
   * 当前磁盘字节**已超**预算、且已无处可淘汰（典型：单条点本身就大于预算）。
   * 界面据此说「台账已超预算、无法再自动回收」，绝不静默成「一切正常」。
   */
  overBudget: boolean
}

export interface RollbackStorageStatus {
  available: boolean
  root: string
  detail?: string
  guidance: RollbackGuidance[]
  requirements: readonly string[]
  /** 新增，可选（不破坏既有构造点）；存储栈不可用时缺省 */
  ledger?: RollbackLedgerStatus
}

/** 捕获一个回滚点的输入（宿主/测试构造；无 HTTP capture 端点） */
export interface RollbackPointInput {
  kind?: RollbackPointKind
  sessionId?: string | null
  unitId?: string | null
  sessionLogPath?: string | null
  /** 会话事件游标（session.seq） */
  cursorSeq?: number | null
  /** 目标回合（1 基） */
  turnSeq?: number | null
  /** 目标回合开始前最后一个事件 seq */
  boundarySeq?: number | null
  /** 目标回合 turn/end 的 seq */
  boundaryEndSeq?: number | null
  /** 工作区显式路径分块（绝对路径） */
  chunks?: readonly string[]
  note?: string | null
  protect?: boolean
  /**
   * 调用方的取消信号（插件卸载 / 会话销毁）：已中止时捕获在**下一个文件边界**停下，
   * 已收条目照常成点（部分点 + truncated）。缺省不传 = 只受时间预算约束。
   */
  signal?: AbortSignal
}

export interface RollbackCaptureResult {
  ok: boolean
  code: RollbackCode
  detail?: string
  point?: RollbackPointRecord
  guidance: RollbackGuidance[]
  storage: RollbackStorageStatus
}

/** 会话 fork seam（宿主注入；core 不 import @deepseek-ai/*） */
export interface RollbackForkInput {
  sessionId: string
  /** inclusive 边界 seq */
  boundarySeq: number
}
export type RollbackForkOutcome =
  /**
   * 成功 fork。`warning` 非空 = 子会话**没能挂回原工作区**（宿主侧三档匹配全落空），
   * 它会出现在侧栏「未分组」—— 回退本身仍然成功，但必须如实告诉用户（绝不假装已归位）。
   */
  | { ok: true; childSessionId: string; warning?: string }
  | { ok: false; code: RollbackCode; detail?: string }
export type RollbackForkSeam = (input: RollbackForkInput) => Promise<RollbackForkOutcome>
/** 宿主侧的 fork 载体（DshSessionStoreFacade 结构性实现；路由侧只做窄化读取） */
export interface RollbackForkCarrier {
  forkSession?: (sessionId: string, boundarySeq: number) => Promise<{ childSessionId: string; warning?: string } | { error: string }>
}

/** 预览里「回退会改动的一个文件」的动作。 */
export type RollbackPreviewFileStatus = 'overwrite' | 'create' | 'delete'

/**
 * E1：逐文件的行级统计（简洁版预览弹窗的数据源）。
 * **只列真的会被改动的文件** —— 已与快照一致的条目一个都不列（353 项里 0 项不同 ⇒ 空数组）。
 */
export interface RollbackPreviewFile {
  path: string
  /**
   * overwrite = 覆盖已有文件；create = 当前不存在（回退会重新创建）。
   *
   * `delete` **不由 `files[]` 产出**：整文件删除是**另一条**清单 —— 该点**未记录**的路径
   * （`RollbackPreviewWorkspace.removals` = 会被删的，`createdSkipped` = 按安全判据拒删的）。
   * 那些路径**不在**这个点的记录里，所以既不进这份逐文件行级统计，也读不出前后对照。
   * 保留该取值只为契约形状向前兼容。
   */
  status: RollbackPreviewFileStatus
  /** 回退会让该文件**新增**的行数；null = 本次不给数字（见 truncated） */
  added: number | null
  /** 回退会从该文件**删除**的行数；null = 本次不给数字（见 truncated） */
  removed: number | null
  /**
   * true = 本次没有可信行数（added/removed 均为 null）：任一侧超过单文件上限、单张预览累计上限、
   * 行级比对步数上限，或内容不是文本，或对象仓读不出，或**当前文件 stat 失败但不是 ENOENT**
   * （存在性未知 —— 这种条目 status 仍给 'overwrite'，绝不谎报成 create）。
   * **宁可说「不知道」，也绝不谎报行数。**
   */
  truncated: boolean
  /**
   * true = 该文件在留点**之后**是**别的会话**写的（写入归属台账证明；见 core/rollback-attribution.ts）。
   * 界面据此默认不勾选它（用户仍可勾上）。缺字段 / false = **没有归属证据**，
   * 而不是「本会话写的」——「未判定」与「确知是本会话」必须分开。
   */
  foreign?: boolean
  /** 那些「别的会话」的会话 id（仅当 foreign 为 true） */
  foreignSessionId?: string
  /** 那次写入的时间（毫秒；仅当 foreign 为 true） */
  foreignAt?: number
  /**
   * true = 这次回退**不会改动它**：要么与其它对话的改动冲突、要么无法安全合并（缺共同祖先 / 二进制 /
   * 差异被降级 / 对方删了它）。行级统计一律为 null —— 「不改动」不是「0 行变化」。
   */
  skipped?: boolean
  /** 不改动的机器原因（界面映射成字典键，绝不裸渲染） */
  mergeReason?: string
}

/** 单文件差异里一侧（当前磁盘 / 回退点快照）的展示信息。 */
export interface RollbackFileDiffSide {
  /** 该侧当前存在吗（快照侧 false = 对象仓里那份读不出来，**不是**「空文件」） */
  exists: boolean
  bytes: number
  /** 行数；null = 未读取（二进制 / 超限 / 不可读）—— 只有真读到文本才有数字 */
  lines: number | null
  binary: boolean
  oversized: boolean
  unreadable: boolean
}

/**
 * 单文件差异**无法逐行对比**的原因。有值时 hunks 恒为空数组 ——
 * 「不知道」与「没有差异」是两件事，界面必须分开说。
 */
export type RollbackFileDiffReason = 'missing-blob' | 'binary' | 'too-large' | 'unreadable'

/**
 * fileDiff 的返回：**一个记录在案的文件**的前后逐行对照。
 *
 * 方向（与预览行数统计同一口径，别读反）：before = **当前磁盘**，after = **回退点快照**
 * —— 也就是「点下回退之后该文件会变成的样子」。界面左右双栏与之一致。
 */
export interface RollbackFileDiffResult {
  ok: boolean
  code: RollbackCode
  detail?: string
  id: string
  /** 记录里的绝对路径（收窄后 = 请求路径逐字命中记录的那一条） */
  path: string
  status: RollbackPreviewFileStatus
  before: RollbackFileDiffSide
  after: RollbackFileDiffSide
  hunks: DiffHunk[]
  added: number
  removed: number
  identical: boolean
  /** 规模超限 → 结果仍是完整替换，只是不是最小编辑脚本 */
  degraded: boolean
  /** 无法逐行对比的原因（有值时 hunks 为空） */
  reason?: RollbackFileDiffReason
  /** true = 「回退后」一侧显示的是**三方合并**的结果，而不是记录里的原文 */
  merged?: boolean
  /**
   * true = 这次回退**不会改动**它（与其它对话的改动冲突 / 无法安全合并）—— 此时 after 与 before 相同。
   * 界面必须把「不会改动」与「0 行变化」分开说。
   */
  mergeSkipped?: boolean
  /** 不改动的机器原因（界面映射成字典键，绝不裸渲染） */
  mergeReason?: string
  limits: typeof ROLLBACK_FILE_DIFF_LIMITS
}

export interface RollbackPreviewWorkspace {
  /** 记录在案、会被覆盖的条目数 */
  overwrite: number
  /** 与当前内容不同、确实会被改动 */
  different: number
  /** 记录里的文件当前已不存在（恢复会重新创建） */
  missing: number
  /**
   * 该点**未记录**的条目总数（含留点时被跳过的既有文件）。**不是**「之后新建」，
   * 也**不是**「会被删除」—— 会被删的是 {@link removals}。
   */
  createdAfter: number
  /** E1：逐文件行级统计；**只含会被改动的文件**（内容已一致的一个都不列） */
  files: RollbackPreviewFile[]
  /**
   * **能证明「留点之后新建」**的路径（含被拒删的；逐条清单上限 `ROLLBACK_LEFTOVER_LIST_LIMIT`）。
   * 判据 = 当前存在、在分块内、且不在证明名单（`files` ∪ `skipped` ∪ `unreadableFiles` ∪
   * `excludedDirs` ∪ 路径索引）里 —— 留点时被预算挡下的既有文件同样在名单里，**不算**新建。
   * **不是删除清单**：删除清单是 {@link removals}（逐条过了同一套安全判据）。
   */
  leftovers: string[]
  leftoversTruncated: boolean
  /**
   * **会被删除**的路径（= 该点未记录 **且**通过安全判据）—— **全量**（不切上限）：
   * 界面直接把这份清单渲染成「删除」行，所以它逐条等于实际会删的。
   *
   * 与 rewind 执行阶段**共用同一个函数**（`planCreatedRemovals`）⇒ 「预览说会删的」与
   * 「实际删的」逐条一致（旧实现两处各算一次：预览用未过滤的 leftovers、执行用过滤后的
   * 全量清单，于是预览里混进永不删除的 .git 路径、又会漏掉第 21 条之后的会删路径）。
   */
  removals: string[]
  /** 会被删除的条数（= {@link removals}.length；两者同源，恒相等） */
  removalsCount: number
  /** 遍历被文件数上限截断 ⇒ 清单可能不完整（实践中蕴含捕获也截断 ⇒ 删除已整体拒绝、清单为空） */
  removalsTruncated: boolean
  /**
   * 按安全判据**拒删**的路径（逐条清单有界，总数见 {@link createdSkippedCount}）：
   * `.git`/`node_modules` 段、插件数据区、分块外、非绝对路径、单文件超上限，
   * 以及**证明名单不完整**时全部候选（见 {@link createdRefusedReason}）。
   */
  createdSkipped: string[]
  createdSkippedCount: number
  createdSkippedTruncated: boolean
  /**
   * 非 null = **证明名单不完整** ⇒「未记录」不能证明「新建」，故**一条都不删**。
   * 只有两种成因：跳过名单被记录上限截断而路径索引缺失/读不出、有读不出的目录
   * （**不是**「预算截断」—— 那正是 2026-10-12 修掉的那一条假判据）。
   */
  createdRefusedReason: 'capture-incomplete' | null
  chunks: string[]
  available: boolean
  reasonCode: RollbackCode | null
  /**
   * `skipped` 桶的跳过事件**总数**（含超出记录上限只计数的那部分）。
   *
   * **不含** `excludedDirs`（内置运行时依赖目录等**预期内的忽略**：逐条记在 `excludedDirs` 里，
   * 另有自己的列表、不使该点降级）与 `ignoredDirs`（用户忽略规则整棵跳过的目录，总数见
   * `ignoredDirCount`）。与引擎内部的 `ChunkWalkSink.skippedCount` 同一口径 ——
   * `recordSkip` 只对 `skipped` 桶 +1。上限截断只影响逐条列表，不影响本计数。
   */
  skippedCount: number
  /** 捕获是否被上限截断（超单文件上限 / 字节预算 / 文件数预算任一命中即为 true） */
  truncated: boolean
  /**
   * **冲突**：两侧改到同一处（含同一插入点）⇒ 回退会**跳过**该文件（零写入）。
   * 与执行阶段的 `conflictCount` 同一判据（调用同一份 `mergeForeignRecord`）⇒「预览说有冲突的」=「执行时真的跳过」。
   */
  conflictCount: number
  /** 冲突路径逐条清单（上限 {@link ROLLBACK_LEFTOVER_LIST_LIMIT}） */
  conflictPaths: string[]
  /**
   * **无法安全撤销**而会被跳过的文件总数（冲突之外的成因：没有共同祖先 / 二进制 / 差异被降级 /
   * 对方把它改成了不存在 / 读不出）。预览把它们**列出来**而不是静默略过 —— 逐条原因在
   * {@link files} 的 `mergeReason` 上。
   */
  unavailableCount: number
  /**
   * **落点无人认领**而会被跳过的文件总数（时间窗归属判定：文件在目标会话静默之后被改过，
   * 且当时没有任何会话处于活跃窗口 —— 手改 / 外部工具 / 另一个进程）。
   * 成因逐条在 {@link files} 的 `mergeReason`（`external-edits`）上。
   */
  externalCount: number
}

export interface RollbackPreviewSession {
  /** fork 的 inclusive 边界 seq（目标回合开始前最后一个事件）；null = 无边界 */
  from: number | null
  /** 目标回合 turn/end 的 seq；null = 未知 */
  to: number | null
  /** 目标回合号（1 基） */
  turns: number | null
  cursorSeq: number | null
  cursorNowBytes: number | null
  cursorTargetBytes: number | null
  restorable: boolean
  /** 会话日志刚被写过（仅供参考：fork 只读，不会覆盖日志） */
  active: boolean
  reasonCode: RollbackCode | null
}

export interface RollbackPreviewResult {
  ok: boolean
  code: RollbackCode
  detail?: string
  id: string
  point?: RollbackPointSummary
  workspace: RollbackPreviewWorkspace
  session: RollbackPreviewSession
  /**
   * 能否作为**回退目标**（t22 冻结口径）：`!protected && !incomplete && 至少一个段可恢复`。
   * **不**包含 `kind !== 'guard'` —— 救援点正是「回到回退前」的唯一路径，必须可回退。
   * 与 rewind() 的准入判定**逐条一致**（preview 说能恢复，rewind 就必须真能成功）。
   */
  canRestore: boolean
  /**
   * 能否**删除**：`!protected && kind !== 'guard'`。
   * 与 canRestore **互相独立**（t22）：guard 用户删不掉（自动淘汰见 ROLLBACK_MAX_GUARDS_PER_SESSION），
   * 但它照样可以回退 —— 把「不可删除」当成「不可恢复」是曾经的缺陷。
   */
  canRemove: boolean
  storage: RollbackStorageStatus
  guidance: RollbackGuidance[]
  warnings: RollbackGuidance[]
}

export interface RollbackListResult {
  ok: boolean
  storage: RollbackStorageStatus
  points: RollbackPointSummary[]
  maxRecords: number
  maxRecordsPerSession: number
  /** **全局** guard 救援点上限（S6 第二道 guard 预算，见 ROLLBACK_MAX_GUARDS） */
  maxGuards: number
  /**
   * **继承链**（fork 子会话 id → 父会话 id；只登记「历史被继承」的 fork 子会话，t9）。
   *
   * 客户端据此在「本会话/本回合未命中」时沿链只上溯找祖先的同回合点（环保护 + 深度上限在客户端）。
   * 缺省 = 本次没算出来（未知，不是「没有」）—— 客户端此时保持今天的口径，绝不猜。
   */
  inheritLinks?: Record<string, string>
  /** 继承链是否**完整**（false = 扫描被预算截断 ⇒ 未命中不得当成「确知没有」） */
  inheritLinksComplete?: boolean
  /** 继承视图条目是否被上限截断（`points` 里补的继承条目） */
  inheritedViewTruncated?: boolean
  error?: string
}

export interface RollbackRemoveResult {
  ok: boolean
  code: RollbackCode
  id: string
  detail?: string
}

export interface RollbackSegmentResult {
  state: RollbackStateKind
  status: RollbackSegmentStatus
  reasonCode?: RollbackCode
  /** 逐条事实（技术细节，非用户可见文案） */
  detail: string[]
  restored: number
  failed: number
  /**
   * 能证明「留点之后新建」的路径（逐条清单有界；含被拒删的）。缺省只报告；
   * 开 `removeCreated` 时其中通过安全判据的会被删 —— 那一份是 `removedPaths`，**不是**本字段。
   */
  leftovers: string[]
  leftoversTruncated: boolean
  /** 本次真的**删除**的「该点未记录」路径数（用户 2026-10-11 定案 A） */
  removed?: number
  /**
   * 已删除路径（**全量**；与预览的 `workspace.removals` 同源同序 —— 两份清单逐条相等，
   * 界面因此可以把「预览说会删的」当成「实际删的」）。
   */
  removedPaths?: string[]
  /**
   * 按安全判据**拒删**的路径（越界 / 落在插件数据区 / `.git` / `node_modules` / 单文件过大；
   * 证明名单不完整时是**全部候选**）。逐条清单有界，总数见 `createdSkippedCount`。
   */
  createdSkipped?: string[]
  /** 拒删路径的**真实总数**（不受逐条清单上限影响） */
  createdSkippedCount?: number
  /** 拒删逐条清单不完整（条数超上限 / 遍历被截断） */
  createdSkippedTruncated?: boolean
  /**
   * 非 null = 该点捕获**不完整** ⇒ 一条都没删（安全拒删，绝不误删既有文件）；
   * 与 preview.workspace.createdRefusedReason 同一判据。
   */
  createdRefusedReason?: 'capture-incomplete'
  writtenBytes?: number
  /**
   * 因路径选择（onlyPaths）而未恢复 / 未删除的条目数。
   * 与 createdSkipped（安全拒删）**分开**：这里的原因是用户自己没勾它，不是安全判据挡下。
   */
  selectionSkipped?: number
  /**
   * 因**归属隔离**（2026-10-17 定案 B）而跳过的记录条目数：该文件在留点之后是**别的会话**写的。
   * 只在**没有显式点名**（`onlyPaths` 缺省）时生效；显式点名 = 用户明确要它，归属不再拦。
   */
  foreignSkipped?: number
  /**
   * **落点无人认领**而未写回的文件总数（时间窗归属判定：文件在目标会话静默之后被改过，
   * 而那一刻没有任何会话处于活跃窗口 ⇒ 手改 / 外部工具 / 另一个 DSH 进程）。
   * 与 conflictCount / unavailableCount 一样是「故意没退」，绝不能并进「0 变更」。
   */
  externalCount?: number
  /** 无人认领而未写回的路径逐条清单（上限 {@link ROLLBACK_LEFTOVER_LIST_LIMIT}） */
  externalPaths?: string[]
  /** 三方合并成功、写回「撤销本会话 + 保留对方改动」的条目数（有界清单同给） */
  mergedCount?: number
  mergedPaths?: string[]
  /** 冲突：两侧改到同一处 ⇒ **未写**，交给用户处理 */
  conflictCount?: number
  conflictPaths?: string[]
  /** 无法安全撤销（无中间版本 / 二进制 / 差异被降级 / 对方改成了不存在）⇒ **未写** */
  unavailableCount?: number
  unavailablePaths?: string[]
  /** 写入前发现又被改过（并发）⇒ **未写** */
  concurrentCount?: number
  concurrentPaths?: string[]
  /** 会话段：fork 出来的子会话 id */
  childSessionId?: string
  guidance?: RollbackGuidance[]
}

export interface RollbackRewindInput {
  id: string
  /** fail-closed 确认门：必须**恰好** true */
  userConfirmed: boolean
  mode?: RollbackMode
  segments?: readonly RollbackStateKind[]
  allowPartial?: boolean
  guardPolicy?: RollbackGuardPolicy
  /**
   * 是否**删除**「回退点之后新建」的路径（用户 2026-10-11 定案 A：回退要连文件一起退回去）。
   *
   * 缺省 false = 老口径（只报告 leftovers）。开启后：先读前像 → 删 → 任一失败就**整体回滚**
   * （把已写回的文件还原、把已删的文件写回）。拒删判据见 createdRemovalRefusal。
   */
  removeCreated?: boolean
  /**
   * **路径级选择性恢复**（2026-10-17 用户定案 A）：只恢复 / 只删除这些路径。
   *
   * 缺省（undefined）= 既有全量口径，行为一字不变。给了值就：
   *  · 记录在案的文件里**不在**清单中的：不写（计入 selectionSkipped）；
   *  · 「留点后新建」的候选里**不在**清单中的：不删（同样计入）。
   * 清单里出现**既未记录、也不在删除候选**里的路径 ⇒ **fail-closed 拒绝、零写入**（invalid-input）：
   * 绝不把「用户打错一个路径」变成「静默少恢复几个文件」。
   */
  onlyPaths?: readonly string[]
}

export interface RollbackRewindResult {
  ok: boolean
  outcome: RollbackOutcome
  code: RollbackCode
  detail?: string
  id: string
  segments: RollbackSegmentResult[]
  skippedSegments: RollbackStateKind[]
  /** S3：会话段的 fork 产物 */
  childSessionId?: string
  /** S5：恢复前自动救援点 */
  guardPointId?: string
  storage: RollbackStorageStatus
  guidance: RollbackGuidance[]
  warnings: RollbackGuidance[]
}

export type RollbackStorageProbe = () => Promise<{ ok: true } | { ok: false; detail: string }>

export interface RollbackEngineOptions {
  /** 插件数据目录（= $DSH_HOME/dsh-config-manager）；回滚点库在 dataDir/rollback-points */
  dataDir: string
  /**
   * 写入归属台账（2026-10-17 用户定案 B）。缺省 = 没有归属信息 ⇒ 预览不标 foreign，
   * 回退行为与旧版**逐字一致**（未判定绝不当作「别的会话写的」）。
   */
  attribution?: RollbackWriteAttributionPort
  /**
   * 会话活跃时间窗（2026-10-18 新增）。缺省 = 没有时间证据 ⇒ 归属判定退回归属台账那一条，
   * 回退行为与加它之前**逐字一致**（未判定绝不当作「别的会话写的」，也绝不凭空拦截）。
   */
  activity?: RollbackActivityPort
  /** DSH home（会话根 = homeDir/sessions） */
  homeDir: string
  now?: () => number
  maxFiles?: number
  maxBytes?: number
  /** 单文件上限（缺省 = maxBytes）：超限文件先 stat 判大小后跳过，绝不整份读进内存 */
  maxFileBytes?: number
  /** skipped / excludedDirs 的逐条记录上限（缺省 5000）；超出只计数 + 置 skippedTruncated */
  maxSkippedEntries?: number
  sessionMaxBytes?: number
  sessionQuiescentMs?: number
  maxRecords?: number
  maxRecordsPerSession?: number
  /** 每会话 guard 点上限（缺省 20，见 ROLLBACK_MAX_GUARDS_PER_SESSION） */
  maxGuardsPerSession?: number
  /** **全局** guard 点上限（缺省 50，见 ROLLBACK_MAX_GUARDS；与自动点的 maxRecords 无关） */
  maxGuards?: number
  /**
   * 台账字节预算（records/ + payloads/ 的总字节，缺省 ROLLBACK_DEFAULT_LEDGER_BYTES）。
   * 超预算时**只淘汰最旧的 auto 点**（guard / protected 不淘汰，沿用 selectPrune 的类别口径）。
   */
  ledgerBytesBudget?: number
  /**
   * 工作区捕获的挂钟时间预算（毫秒，缺省 ROLLBACK_DEFAULT_CAPTURE_BUDGET_MS）。
   * 超时留**部分点**，不拒绝留点；见该常量的说明。
   *
   * 运行期**自适应**：被截断 ⇒ 下次翻倍；用得很少 ⇒ 下次减半（区间见
   * ROLLBACK_MIN/MAX_CAPTURE_BUDGET_MS）。回退期走查的预算见 rewindBudgetMs。
   */
  captureBudgetMs?: number
  /** 自适应区间下界（缺省 ROLLBACK_MIN_CAPTURE_BUDGET_MS；测试可注入更小值） */
  captureBudgetMinMs?: number
  /** 自适应区间上界（缺省 ROLLBACK_MAX_CAPTURE_BUDGET_MS；测试可注入更小值） */
  captureBudgetMaxMs?: number
  /** 回退期走查的时间预算（缺省 = captureBudgetMs 初值；**不参与自适应**） */
  rewindBudgetMs?: number
  /** 捕获期读 + 写并发上限（缺省 ROLLBACK_DEFAULT_CAPTURE_CONCURRENCY，1..64） */
  captureConcurrency?: number
  /**
   * 捕获期**在飞内容字节**上限（缺省 ROLLBACK_DEFAULT_CAPTURE_INFLIGHT_BYTES = 32 MiB，
   * 有效范围 1..maxBytes）。与 `maxFileBytes`（单文件「要不要读」的判据）是两件事：
   * **这个才是并发的内存闸门**。
   */
  captureInFlightBytes?: number
  guardPolicy?: RollbackGuardPolicy
  /** 存储栈探针（缺省 = 真实磁盘探测）；注入失败探针可测「缺失时仍可挂载」 */
  storage?: RollbackStorageProbe
  /** 会话 fork seam（宿主注入 ctx.get('sessions').fork） */
  fork?: RollbackForkSeam
  /** 写回 seam（缺省 = atomicWriteFile + symlink:'reject'）；测试可注入以验证「校验失败整体回滚」 */
  writeFile?: (target: string, bytes: Uint8Array) => Promise<void>
  /**
   * 读文件 seam（缺省 = node:fs/promises readFile）：只用于**捕获期读内容**这一步。
   * 测试用它计数「真的读了几次」，从而钉住路径身份缓存命中时**零重读**。
   */
  readFile?: (target: string) => Promise<Uint8Array>
  /**
   * 台账读盘观测 seam（缺省不观测）：每次「读一条记录文件 / 一份载荷文件」前回调一次。
   * 与 readFile seam 同一用途 —— 测试用它**确定性地**计数「一次留点到底读了几份记录」，
   * 而不是靠无法复现的堆采样（issue #89 的内存护栏）。
   */
  ledgerReadFile?: (file: string) => void
  /** E1：预览行级统计的规模上限（缺省见 ROLLBACK_PREVIEW_DIFF_*）；注入小值即可确定性地覆盖 truncated 分支 */
  previewDiffMaxFileBytes?: number
  previewDiffMaxTotalBytes?: number
  previewDiffMaxWork?: number
  previewDiffTotalWork?: number
  /** best-effort 日志（清理失败等；绝不抛给调用方） */
  log?: (line: string) => void
}

/* ------------------------------------------------------------ 纯函数/工具 */


function storageGuidance(root: string, detail: string): RollbackGuidance[] {
  return [
    { code: 'rollback.guidance.mountStorage', detail: ROLLBACK_STORAGE_REQUIREMENTS.join(' ') },
    { code: 'rollback.guidance.fixDataDir', detail: root },
    { code: 'rollback.guidance.readOnlyFallback' },
    { code: 'rollback.guidance.probeDetail', detail },
  ]
}

async function defaultStorageProbe(root: string): Promise<{ ok: true } | { ok: false; detail: string }> {
  try {
    await fs.mkdir(root, { recursive: true })
    // **F-3（t12 修复）**：probe 名必须逐次唯一 —— 同进程同毫秒的并发留点曾因文件名碰撞
    // 互相 rm/读失败，被判成 storage-unavailable(EPERM)（真机 4 路并发稳定失败 1 条）。
    const probe = path.join(root, '.dshcm-probe-' + String(process.pid) + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(6).toString('hex'))
    await atomicWriteFile(probe, 'ok')
    await fs.readFile(probe, 'utf8')
    await fs.rm(probe, { force: true })
    return { ok: true }
  } catch (error) {
    return { ok: false, detail: errorDetail(error) }
  }
}

function newPointId(createdAt: number): string {
  return 'rb-' + createdAt.toString(36) + '-' + crypto.randomUUID().slice(0, 8)
}

/* ------------------------------------------------------- 回合边界的纯函数 */

/** 会话事件的最小形状（宿主把 session/event 的载荷窄化后喂进来；core 不认识 DSH 事件类型）。 */
export interface RollbackEventLike {
  seq: number
  type: string
  data?: unknown
}

export interface RollbackTurnBoundary {
  turn: number
  /** turn/start 的 seq */
  startSeq: number
  /** turn/end 的 seq；回合还没结束 = null */
  endSeq: number | null
  /**
   * **稳定边界** = 该回合开始前最后一个事件的 seq（startSeq − 1）。
   * startSeq === 0（本会话第一条事件就是 turn/start，首回合）→ null = 无前置边界。
   */
  boundarySeq: number | null
}

/**
 * 从事件流里抽出回合边界（只认 turn/start 与 turn/end 的 seq；不解析日志字节）。
 */
export function turnBoundariesOf(events: readonly RollbackEventLike[]): RollbackTurnBoundary[] {
  const out: RollbackTurnBoundary[] = []
  for (const event of events) {
    if (!Number.isFinite(event.seq)) continue
    if (event.type === 'turn/start') {
      out.push({
        turn: turnOfData(event.data) ?? out.length + 1,
        startSeq: event.seq,
        endSeq: null,
        boundarySeq: event.seq > 0 ? event.seq - 1 : null,
      })
      continue
    }
    if (event.type === 'turn/end') {
      const turn = turnOfData(event.data)
      for (let i = out.length - 1; i >= 0; i -= 1) {
        const item = out[i]
        if (item === undefined) continue
        if (item.endSeq === null && (turn === null || item.turn === turn)) {
          item.endSeq = event.seq
          break
        }
      }
    }
  }
  return out
}

/**
 * 求「回退到第 turnSeq 回合末」所需的 fork 边界。
 * 首回合无前置边界（turn/start 在 seq 0）→ **结构化 no-boundary**（绝不猜一个不存在的 seq）。
 */
export function resolveTurnBoundary(
  events: readonly RollbackEventLike[],
  turnSeq: number,
): { ok: true; boundarySeq: number; endSeq: number | null } | { ok: false; code: 'no-boundary'; detail: string } {
  const boundary = turnBoundariesOf(events).find((item) => item.turn === turnSeq)
  if (boundary === undefined) {
    return { ok: false, code: 'no-boundary', detail: 'turn=' + String(turnSeq) + ' not-found' }
  }
  if (boundary.boundarySeq === null) {
    return { ok: false, code: 'no-boundary', detail: 'turn=' + String(turnSeq) + ' startSeq=0' }
  }
  return { ok: true, boundarySeq: boundary.boundarySeq, endSeq: boundary.endSeq }
}

/**
 * 记录在案的文件条目数：优先用载荷自带的 `fileCount`（增量视图下 `files` 可能只是子集），
 * 老载荷没有该字段才回落到 `files.length`。
 */
export function workspaceFileCount(payload: RollbackWorkspacePayload | null): number {
  if (payload === null) return 0
  if (typeof payload.fileCount === 'number' && Number.isFinite(payload.fileCount)) return payload.fileCount
  return payload.files.length
}

export function summarizeRollbackPoint(record: RollbackPointRecord): RollbackPointSummary {
  const workspace = record.workspace.payload
  const session = record.session.payload
  const segment = (
    state: RollbackStateKind,
    track: RollbackTrack<unknown>,
    entries: number,
    bytes: number,
    cursorBytes: number | null,
    restorable: boolean,
    skippedCount: number,
    truncated: boolean,
  ): RollbackSegmentSummary => ({
    state,
    ok: track.ok,
    degraded: track.degraded,
    capturedAt: track.capturedAt,
    fingerprint: track.fingerprint,
    reasonCode: track.reasonCode,
    entries,
    bytes,
    cursorBytes,
    restorable,
    skippedCount,
    truncated,
  })
  return {
    id: record.id,
    createdAt: record.createdAt,
    sessionId: record.sessionId,
    unitId: record.unitId,
    turn: record.turnSeq,
    boundarySeq: record.boundarySeq,
    kind: record.kind,
    protected: record.protected,
    incomplete: record.incomplete,
    note: record.note,
    spreadMs: record.spreadMs,
    segments: [
      segment(
        'workspace',
        record.workspace,
        workspaceFileCount(workspace),
        workspace?.bytes ?? 0,
        null,
        workspaceFileCount(workspace) > 0,
        workspace?.skippedCount ?? 0,
        workspace?.truncated ?? false,
      ),
      segment(
        'session',
        record.session,
        session === null ? 0 : 1,
        session?.bytes ?? 0,
        session?.cursorBytes ?? null,
        session !== null && session.sessionId !== null && session.boundarySeq !== null,
        0,
        false,
      ),
    ],
  }
}

/* ------------------------------------------------------------ 记录校验 */

function isTrack(value: unknown, kind: RollbackStateKind): boolean {
  if (!isRecord(value)) return false
  if (value['kind'] !== kind) return false
  if (typeof value['capturedAt'] !== 'number' || !Number.isFinite(value['capturedAt'])) return false
  if (typeof value['ok'] !== 'boolean') return false
  return true
}

/** 浅层形状校验：台账被篡改 / 半写时不把它当记录用（宁可当「读不到」）。 */
export function isRollbackPointRecord(value: unknown): value is RollbackPointRecord {
  if (!isRecord(value)) return false
  if (typeof value['id'] !== 'string' || value['id'] === '') return false
  if (typeof value['createdAt'] !== 'number' || !Number.isFinite(value['createdAt'])) return false
  if (value['kind'] !== 'auto' && value['kind'] !== 'guard') return false
  if (typeof value['spreadMs'] !== 'number') return false
  return isTrack(value['workspace'], 'workspace') && isTrack(value['session'], 'session')
}

/** mode → 要恢复的段（显式 segments 优先，路由层负责优先级） */
export function statesForMode(mode: RollbackMode | undefined): RollbackStateKind[] {
  if (mode === 'files') return ['workspace']
  if (mode === 'session') return ['session']
  return ['workspace', 'session']
}

/* ------------------------------------------------- 台账写序列化（F-1）

/**
 * 进程内台账写互斥：key = 台账文件**绝对路径**。
 *
 * 为什么必须有：同一 dataDir 下**同时存在多个引擎实例** —— 宿主自动留点器（src/index.ts 的
 * `ctx.on('session/event')` 那条链）持一个，recovery 路由**每个请求新建**一个；两者都对
 * index.json 做「读全文 → 改 → 原子写」。没有互斥就会丢更新（评审实测 20 轮并发
 * capture vs remove：12 轮「删除后点复活」、5 轮「新点丢失」；15 轮 capture vs rewind：
 * 2 轮「响应回了 guardPointId 但台账里已被覆盖」）。
 *
 * 覆盖范围（**所有**台账变更入口，只此一份序列化实现）：
 *   - `capturePoint` → `appendRecord`（合并 + S6 淘汰/prune + 原子写 + 对象回收）
 *   - `remove`（读 → 过滤 → 原子写 + 对象回收）
 *   - `rewind` 的 guard 救援点（内部走 `capturePoint` → `appendRecord`，同一条队列）
 * 读路径（list / read / preview）**不进队列**：纯读，最多读到稍旧的快照，不会破坏台账。
 *
 * 边界（**不可混淆**）：本队列只保证**单进程内**的读-改-写原子。跨进程（另一个 DSH 实例、
 * 离线 CLI）仍由路由层的 runWithMutationLock（EnvironmentLockManager，
 * `<dataDir>/locks/environment.lock`）负责 —— 进程内队列**不能**替代它：env 锁管「谁能写」，
/* ------------------------------------------------------------------ 引擎 */

/**
 * 一次「证明为留点之后新建的路径」的**完整规划**：预览与执行共用同一份（单一事实源）。
 * 逐条清单**不截断**（删除不能只删前 20 条）—— 展示层的上限只在渲染时切。
 */

export class RollbackPointEngine {
  private readonly dataDir: string
  private readonly homeDir: string
  private readonly sessionsRoot: string
  private readonly root: string
  private readonly objectsDir: string
  private readonly ledgerPath: string
  private readonly nowFn: () => number
  private readonly maxFiles: number
  private readonly maxBytes: number
  private readonly maxFileBytes: number
  private readonly captureInFlightBytes: number
  private readonly maxSkippedEntries: number
  private readonly sessionMaxBytes: number
  private readonly sessionQuiescentMs: number
  private readonly maxRecords: number
  private readonly maxRecordsPerSession: number
  private readonly maxGuardsPerSession: number
  private readonly maxGuards: number
  private readonly guardPolicy: RollbackGuardPolicy
  private readonly probe: RollbackStorageProbe | undefined
  private readonly forkSeam: RollbackForkSeam | undefined
  private readonly writeSeam: ((target: string, bytes: Uint8Array) => Promise<void>) | undefined
  private readonly captureStore: RollbackCaptureStore
  private readonly rewindService: RollbackRewindService
  private readonly previewService: RollbackPreviewService
  private readonly previewDiffMaxFileBytes: number
  private readonly previewDiffMaxTotalBytes: number
  private readonly previewDiffMaxWork: number
  private readonly previewDiffTotalWork: number
  private readonly log: ((line: string) => void) | undefined

  private lastStamp = 0

  /**
   * fork **继承链**（子会话 → 父会话，t9）。两个来源：
   *  ① 活会话登记（{@link noteSessionBinding}，本次运行里刚 fork 的立刻可用）；
   *  ② 台账所在项目键下的会话日志头扫描（{@link refreshForkLinks}，覆盖「已存在的坏子会话」）。
   */
  private readonly lineage = new RollbackLineageIndex()
  private deltaBase: RollbackDeltaBase | null = null
  /** 台账存储层（v3：清单 + 单条记录 + 内容寻址载荷；issue #89） */
  private readonly ledger: RollbackLedger
  /** 写入归属（2026-10-17 定案 B）。undefined = 没有归属信息 ⇒ 预览不标 foreign */
  private readonly attribution: RollbackWriteAttributionPort | undefined
  private readonly activity: RollbackActivityPort | undefined
  private readonly ledgerBytesBudget: number
  /**
   * 工作区捕获的挂钟时间预算（毫秒；见 ROLLBACK_DEFAULT_CAPTURE_BUDGET_MS）。**可变**：
   * 每次留点后按「是否被截断 / 用掉多少」自适应（见 ROLLBACK_MIN/MAX_CAPTURE_BUDGET_MS）。
   */
  private readonly rewindBudgetMs: number
  /**
   * 启动期一次性初始化（流式迁移 v2 -> v3 + 孤儿 tmp 清理）的惰性单飞。
   * 为什么惰取而不是构造时同步跑：构造发生在每个请求路径上，同步扫盘/迁移会把请求卡死；
   * 而「每回合都扫一遍」正是要避免的浪费 —— 所以只跑一次并记住结果。
   */
  private initPromise: Promise<void> | null = null
  /** 启动期初始化失败的如实记录（读路径必须报出来，绝不假装台账是空的） */
  private initError: string | undefined

  constructor(options: RollbackEngineOptions) {
    this.dataDir = path.resolve(options.dataDir)
    this.homeDir = path.resolve(options.homeDir)
    this.sessionsRoot = path.join(this.homeDir, 'sessions')
    this.root = path.join(this.dataDir, ROLLBACK_POINTS_DIR_NAME)
    this.objectsDir = path.join(this.root, ROLLBACK_OBJECTS_DIR_NAME)
    this.ledgerPath = path.join(this.root, ROLLBACK_LEDGER_NAME)
    this.nowFn = options.now ?? (() => Date.now())
    this.maxFiles = options.maxFiles ?? ROLLBACK_DEFAULT_MAX_FILES
    this.maxBytes = options.maxBytes ?? ROLLBACK_DEFAULT_MAX_BYTES
    // 单文件上限缺省 = 总量预算（一个文件不可能比整个点的预算更大）
    this.maxFileBytes = options.maxFileBytes ?? this.maxBytes
    // **内存闸门与单文件上限分开**：拿 maxFileBytes 当闸门 = 允许把整个点的预算同时驻留
    // （0.1.74 真机闪退的根因），见 ROLLBACK_DEFAULT_CAPTURE_INFLIGHT_BYTES。
    const inFlight = options.captureInFlightBytes ?? ROLLBACK_DEFAULT_CAPTURE_INFLIGHT_BYTES
    this.captureInFlightBytes = Math.max(1, Math.min(this.maxBytes, Math.floor(inFlight)))
    this.maxSkippedEntries = options.maxSkippedEntries ?? ROLLBACK_SKIPPED_LIST_LIMIT
    this.sessionMaxBytes = options.sessionMaxBytes ?? ROLLBACK_DEFAULT_SESSION_MAX_BYTES
    this.sessionQuiescentMs = options.sessionQuiescentMs ?? ROLLBACK_DEFAULT_SESSION_QUIESCENT_MS
    this.maxRecords = options.maxRecords ?? ROLLBACK_MAX_RECORDS
    this.maxRecordsPerSession = options.maxRecordsPerSession ?? ROLLBACK_MAX_RECORDS_PER_SESSION
    this.maxGuardsPerSession = options.maxGuardsPerSession ?? ROLLBACK_MAX_GUARDS_PER_SESSION
    this.maxGuards = options.maxGuards ?? ROLLBACK_MAX_GUARDS
    this.guardPolicy = options.guardPolicy ?? 'warn'
    this.probe = options.storage
    this.attribution = options.attribution
    this.activity = options.activity
    this.forkSeam = options.fork
    this.writeSeam = options.writeFile
    this.previewDiffMaxFileBytes = options.previewDiffMaxFileBytes ?? ROLLBACK_PREVIEW_DIFF_MAX_FILE_BYTES
    this.previewDiffMaxTotalBytes = options.previewDiffMaxTotalBytes ?? ROLLBACK_PREVIEW_DIFF_MAX_TOTAL_BYTES
    this.previewDiffMaxWork = options.previewDiffMaxWork ?? ROLLBACK_PREVIEW_DIFF_MAX_WORK
    this.previewDiffTotalWork = options.previewDiffTotalWork ?? ROLLBACK_PREVIEW_DIFF_TOTAL_WORK
    this.log = options.log
    this.ledgerBytesBudget = options.ledgerBytesBudget ?? ROLLBACK_DEFAULT_LEDGER_BYTES
    const initialCaptureBudgetMs = options.captureBudgetMs ?? ROLLBACK_DEFAULT_CAPTURE_BUDGET_MS
    this.rewindBudgetMs = options.rewindBudgetMs ?? initialCaptureBudgetMs
    const captureBudgetMinMs = options.captureBudgetMinMs ?? ROLLBACK_MIN_CAPTURE_BUDGET_MS
    const captureBudgetMaxMs = options.captureBudgetMaxMs ?? ROLLBACK_MAX_CAPTURE_BUDGET_MS
    const captureConcurrency = Math.max(1, Math.min(64, Math.floor(options.captureConcurrency ?? ROLLBACK_DEFAULT_CAPTURE_CONCURRENCY)))
    this.captureStore = new RollbackCaptureStore({
      root: this.root,
      objectsDir: this.objectsDir,
      sessionsRoot: this.sessionsRoot,
      maxFiles: this.maxFiles,
      maxBytes: this.maxBytes,
      maxFileBytes: this.maxFileBytes,
      captureInFlightBytes: this.captureInFlightBytes,
      maxSkippedEntries: this.maxSkippedEntries,
      sessionMaxBytes: this.sessionMaxBytes,
      captureConcurrency,
      captureBudgetMs: initialCaptureBudgetMs,
      captureBudgetMinMs,
      captureBudgetMaxMs,
      readSeam: options.readFile,
      listChunkFilesHook: (...args) => this.listChunkFiles(...args),
      stamp: () => this.stamp(),
      warn: (line) => this.warn(line),
    })
    this.ledger = new RollbackLedger({
      root: this.root,
      bytesBudget: this.ledgerBytesBudget,
      // 摘要与记录校验的单一事实源都在本模块：注入而不是反向 import，避免运行期循环依赖
      summarize: summarizeRollbackPoint,
      isLedgerRecord: isRollbackPointRecord,
      now: () => this.stamp(),
      log: (line) => this.warn(line),
      onFileRead: options.ledgerReadFile,
    })
    this.rewindService = new RollbackRewindService({
      root: this.root,
      dataDir: this.dataDir,
      maxFileBytes: this.maxFileBytes,
      sessionQuiescentMs: this.sessionQuiescentMs,
      guardPolicy: this.guardPolicy,
      rewindBudgetMs: this.rewindBudgetMs,
      captureConcurrency,
      attribution: this.attribution,
      activity: this.activity,
      forkSeam: this.forkSeam,
      stamp: () => this.stamp(),
      warn: (line) => this.warn(line),
      writeFile: (target, bytes) => this.writeFile(target, bytes),
      openUndoStager: () => this.openUndoStager(),
      storageStatus: () => this.storageStatus(),
      readManifest: () => this.readManifest(),
      readFullRecord: (id) => this.readFullRecord(id),
      capturePoint: (input) => this.capturePoint(input),
      readObject: (sha) => this.readObject(sha),
      readPathIndex: (index) => this.readPathIndex(index),
      listChunkFiles: (...args) => this.listChunkFiles(...args),
      fileStatOf: (target) => this.fileStatOf(target),
      unchangedByIdentity: (file, identity) => this.unchangedByIdentity(file, identity),
      readFileBytes: (target) => this.readFileBytes(target),
      emptyTrack: (kind, capturedAt, code, detail) => this.emptyTrack(kind, capturedAt, code, detail),
      statesForMode,
    })
    this.previewService = new RollbackPreviewService({
      maxFileBytes: this.maxFileBytes,
      sessionQuiescentMs: this.sessionQuiescentMs,
      captureConcurrency,
      previewDiffMaxFileBytes: this.previewDiffMaxFileBytes,
      previewDiffMaxTotalBytes: this.previewDiffMaxTotalBytes,
      previewDiffMaxWork: this.previewDiffMaxWork,
      previewDiffTotalWork: this.previewDiffTotalWork,
      attribution: this.attribution,
      activity: this.activity,
      rewind: this.rewindService,
      nowFn: () => this.nowFn(),
      storageStatus: () => this.storageStatus(),
      readManifest: () => this.readManifest(),
      readFullRecord: (id) => this.readFullRecord(id),
      readObject: (sha) => this.readObject(sha),
      readFileBytes: (target) => this.readFileBytes(target),
      unchangedByIdentity: (file, identity) => this.unchangedByIdentity(file, identity),
      summarizeRollbackPoint,
    })
  }

  /** 回滚点库根目录（只读侦察用；写路径全部经本类的门） */
  get storeDir(): string {
    return this.root
  }

  get captureBudgetMs(): number {
    return this.captureStore.currentCaptureBudgetMs
  }

  get sessionsRootDir(): string {
    return this.sessionsRoot
  }

  private stamp(): number {
    const raw = this.nowFn()
    const value = Number.isFinite(raw) && raw > this.lastStamp ? raw : this.lastStamp
    this.lastStamp = value
    return value
  }

  private warn(line: string): void {
    try { this.log?.(line) } catch { /* 日志失败绝不影响主流程 */ }
  }

  /**
   * 记一条留痕。`skipped` 桶：列表未满就逐条落盘，满了只计数 + 置 skippedTruncated（上限只影响
   * **记录条数**，不影响 skippedCount —— 绝不静默丢弃）；`excluded` 桶（预期内的忽略目录，如
   * node_modules）逐条记录、**不计入 skippedCount**，因此不会把点判成 degraded。
   */
  private async readFileBytes(target: string): Promise<Uint8Array> {
    return await this.captureStore.readFileBytes(target)
  }

  /**
   * 打开一次回退的前像暂存目录（`<root>/undo/<pid>-<ts36>-<8hex>/`）。
   * 返回 null = 建不出来（权限 / 磁盘满）⇒ 调用方必须**零写入失败**。
   */
  private async openUndoStager(): Promise<UndoStager | null> {
    const name = String(process.pid) + '-' + this.stamp().toString(36) + '-' + crypto.randomBytes(4).toString('hex')
    const dir = path.join(this.root, ROLLBACK_UNDO_DIR_NAME, name)
    try {
      await fs.mkdir(dir, { recursive: true })
    } catch (error) {
      this.warn('rollback undo staging unavailable: ' + errorDetail(error))
      return null
    }
    // 前像 journal（2026-10-18）：**先落 bin → 再 append 一行索引 + fsync**；全部写完才落 done。
    // 崩在写入中途时这个目录会被启动期认出是「中断的回退」并保持可重放，
    // 而不会被 cleanupOrphanTempFiles 当垃圾删掉（见 rollback-ledger 的同名判据）。
    try {
      return new UndoStager(dir, await UndoJournalWriter.create(dir, { now: () => this.stamp() }))
    } catch (error) {
      // journal 建不出来 = 没有安全网 ⇒ **零写入失败**（与「暂存目录建不出来」同一条判据）
      this.warn('rollback undo journal unavailable: ' + errorDetail(error))
      return null
    }
  }

  private async writeFile(target: string, bytes: Uint8Array): Promise<void> {
    if (this.writeSeam !== undefined) {
      await this.writeSeam(target, bytes)
      return
    }
    await atomicWriteFile(target, bytes, { symlink: 'reject' })
  }

  /* ---------------------------------------------------------- 存储栈探针 */

  /**
   * 启动期一次性初始化（惰性单飞）：先**流式**迁移 v2 单文件 -> v3，再清理崩溃残留的原子写 tmp。
   *
   * 为什么惰取而不是在构造里同步跑：引擎在每个请求路径上都会被新建（路由层不缓存引擎），
   * 构造里同步扫盘/迁移会把请求卡死；而「每回合扫一遍」又是纯浪费 —— 所以只跑一次并记住结果。
   * 迁移失败**不抛**：如实记进 initError，由读路径报出来，并**拒写**（绝不覆盖还没迁完的 v2 文件）。
   */
  private async ensureReady(): Promise<void> {
    if (this.initPromise === null) this.initPromise = this.runInit()
    await this.initPromise
  }

  private async runInit(): Promise<void> {
    let migration: RollbackLedgerMigration
    try {
      migration = await this.ledger.migrateIfNeeded()
    } catch (error) {
      this.initError = 'ledger unreadable: ' + errorDetail(error)
      return
    }
    if (migration.error !== undefined) {
      this.initError = migration.error
      this.warn('rollback ledger migration failed: ' + migration.error)
      return
    }
    if (migration.migrated) {
      this.warn('rollback ledger migrated: records=' + String(migration.records) + ' skipped=' + String(migration.skipped))
    }
    // 迁移**之后**再清残留：连本次迁移自己的 tmp 一并收掉（只放行可自证形状的崩溃残留）
    try {
      const cleaned = await cleanupOrphanTempFiles(this.root)
      if (cleaned.removed > 0) {
        this.warn('rollback temp cleanup: removed=' + String(cleaned.removed) + ' bytes=' + String(cleaned.bytes) + ' skipped=' + String(cleaned.skipped))
      }
    } catch (error) {
      this.warn('rollback temp cleanup failed: ' + errorDetail(error))
    }
  }

  async storageStatus(): Promise<RollbackStorageStatus> {
    const base = { root: this.root, requirements: ROLLBACK_STORAGE_REQUIREMENTS }
    await this.ensureReady()
    let result: { ok: true } | { ok: false; detail: string }
    if (this.probe !== undefined) {
      try {
        result = await this.probe()
      } catch (error) {
        result = { ok: false, detail: errorDetail(error) }
      }
    } else {
      result = await defaultStorageProbe(this.root)
    }
    if (!result.ok) {
      return { ...base, available: false, detail: result.detail, guidance: storageGuidance(this.root, result.detail) }
    }
    const out: RollbackStorageStatus = { ...base, available: true, guidance: [] }
    const ledger = await this.ledgerStatus()
    if (ledger !== undefined) out.ledger = ledger
    if (this.initError !== undefined) {
      // 磁盘本身没问题，但台账读不出来（迁移失败 / 迁到一半被别人占着）：如实上屏，不谎报可用
      out.detail = this.initError
      out.guidance = storageGuidance(this.root, this.initError)
    }
    return out
  }

  /** 台账可观测快照（清单条数 + 磁盘字节 + 预算 + 本进程淘汰计数） */
  private async ledgerStatus(): Promise<RollbackLedgerStatus | undefined> {
    try {
      const manifest = await this.ledger.readManifest()
      const stats = await this.ledger.stats()
      return {
        records: manifest.entries.length,
        bytes: stats.bytes,
        budgetBytes: this.ledgerBytesBudget,
        evicted: this.ledger.evictedCount,
        // 每次 append 都会尽力淘汰到预算内 ⇒「bytes > budget」本身就等于「淘汰到极限了」
        // （单条点大于预算时恒为 true）。这里不额外读盘，只用已有 stats。
        overBudget: stats.bytes > this.ledgerBytesBudget,
      }
    } catch (error) {
      this.warn('rollback ledger status failed: ' + errorDetail(error))
      return undefined
    }
  }

  private emptyTrack<TPayload = never>(kind: RollbackStateKind, capturedAt: number, code: RollbackCode, detail: string | null): RollbackTrack<TPayload> {
    return this.captureStore.emptyTrack(kind, capturedAt, code, detail)
  }

  private async readObject(sha: string): Promise<Uint8Array> {
    return await this.captureStore.readObject(sha)
  }

  private async readPathIndex(index: RollbackPathIndex): Promise<string[]> {
    return await this.captureStore.readPathIndex(index)
  }

  private async captureSession(input: {
    sessionId: string | null
    logPath: string | null
    cursorSeq: number | null
    turnSeq: number | null
    boundarySeq: number | null
    boundaryEndSeq: number | null
  }): Promise<RollbackTrack<RollbackSessionPayload>> {
    return await this.captureStore.captureSession(input)
  }

  private async listChunkFiles(
    chunk: string,
    sink: ChunkWalkSink,
    limit: number,
    collect?: string[],
    ignore?: IgnoreRules,
    shouldStop?: () => boolean,
  ): Promise<{ files: string[]; truncated: boolean; walkAborted: boolean; unwalkedDirs: string[] } | null> {
    return await this.captureStore.listChunkFiles(chunk, sink, limit, collect, ignore, shouldStop)
  }

  private async captureWorkspace(
    chunks: readonly string[],
    signal?: AbortSignal,
  ): Promise<RollbackTrack<RollbackWorkspacePayload>> {
    return await this.captureStore.captureWorkspace(chunks, signal)
  }

  private async fileStatOf(target: string): Promise<RollbackFileStat> {
    return await this.captureStore.fileStatOf(target)
  }

  private async unchangedByIdentity(file: RollbackWorkspaceFile, identity: string | null): Promise<boolean> {
    return await this.captureStore.unchangedByIdentity(file, identity)
  }

  private async gcPathCache(referencedPaths: ReadonlySet<string>): Promise<void> {
    await this.captureStore.gcPathCache(referencedPaths)
  }

  /* -------------------------------------------------------------- 台账 */

  /**
   * 读台账**清单**（只读元数据 + 段摘要；代价与工作区文件数**无关**）。
   *
   * 与 v2 的差别只在实现：v2 每回合把整份 index.json 读进内存并 parse（473 MB 那条路），
   * v3 读的是一份小清单。**外部语义一个字没变**：返回 entries + 同一套 error 文案。
   * 启动期初始化失败时如实回报（不读 v2 文件、不假装台账为空）。
   */
  private async readManifest(): Promise<{ entries: RollbackLedgerManifestEntry[]; error?: string }> {
    await this.ensureReady()
    if (this.initError !== undefined) return { entries: [], error: this.initError }
    return await this.ledger.readManifest()
  }

  /**
   * 读**完整**记录（引用解析对调用方透明）。失败一律如实回报，**绝不返回半个记录**：
   * 载荷缺失 / 哈希不符 / 形状不符 ⇒ error（调用方走 record-incomplete 路径）。
   */
  private async readFullRecord(id: string): Promise<{ record?: RollbackPointRecord; error?: string }> {
    await this.ensureReady()
    if (this.initError !== undefined) return { error: this.initError }
    return await this.ledger.readRecord(id)
  }

  /**
   * S6 淘汰（t14 冻结 + 2026-10-12 guard 全局上限）：三类点各按各的预算裁，**只删最旧的**。
   *
   * | 类别 | 预算 | 说明 |
   * |---|---|---|
   * | auto 自动点 | 每会话 `maxRecordsPerSession`（20）→ 全局 `maxRecords`（50） | 两次裁剪都只删最旧 |
   * | guard 救援点 | 每会话 `maxGuardsPerSession`（20）→ 全局 `maxGuards`（`ROLLBACK_MAX_GUARDS`，50） | **不占**自动点预算、**不受**自动点的 20/50 影响；用户删不掉 ⇒ 必须有自己的两道预算（单会话挡住不够，跨会话也要收敛） |
   * | protected 点 | 无上限（只进不出） | 生产路径**造不出来**（capture 端点已下线、tracker 从不设 protect），只有测试能造 |
   */
  /**
   * 条数淘汰（口径与 v2 逐字相同，只是从「记录」换成「清单条目」）：三类点各按各的预算裁，**只删最旧的**。
   *
   * | 类别 | 预算 | 说明 |
   * |---|---|---|
   * | auto 自动点 | 每会话 maxRecordsPerSession（20）→ 全局 maxRecords（50） | 两次裁剪都只删最旧 |
   * | guard 救援点 | 每会话 maxGuardsPerSession（20）→ 全局 maxGuards（ROLLBACK_MAX_GUARDS，50） | **不占**自动点预算、**不受**自动点的 20/50 影响；用户删不掉 ⇒ 必须有自己的两道预算（单会话挡住不够，跨会话也要收敛） |
   * | protected 点 | 无上限（只进不出） | 生产路径**造不出来**（capture 端点已下线、tracker 从不设 protect），只有测试能造 |
   */
  private selectPruneEntries(entries: readonly RollbackLedgerManifestEntry[]): { kept: RollbackLedgerManifestEntry[]; removed: string[] } {
    return selectPruneEntries(entries, {
      maxRecords: this.maxRecords,
      maxRecordsPerSession: this.maxRecordsPerSession,
      maxGuards: this.maxGuards,
      maxGuardsPerSession: this.maxGuardsPerSession,
    })
  }

  private async applyByteBudget(
    all: readonly RollbackLedgerManifestEntry[],
    keptInput: readonly RollbackLedgerManifestEntry[],
    extraBytes: number,
    protectedNewId: string | null,
  ): Promise<RollbackLedgerManifestEntry[]> {
    return await applyByteBudget(all, keptInput, extraBytes, protectedNewId, {
      ledger: this.ledger,
      ledgerBytesBudget: this.ledgerBytesBudget,
      warn: (line) => this.warn(line),
    })
  }

  private async gcObjects(entries: readonly RollbackLedgerManifestEntry[]): Promise<void> {
    const result = await this.ledger.collectObjects(entries)
    if (result.aborted !== null) {
      this.warn('rollback gc skipped: ' + result.aborted)
      return
    }
    await this.gcPathCache(new Set([...result.referencedPaths].map(pathKey)))
  }

  private async storagePlanFor(
    record: RollbackPointRecord,
    entries: readonly RollbackLedgerManifestEntry[],
  ): Promise<{ record: RollbackPointRecord; reuse: { hash: string; bytes: number; chain: string[] } | null }> {
    return await planDeltaStorage(record, entries, this.deltaBase, this.ledger)
  }

  private rememberDeltaBase(record: RollbackPointRecord, prepared: RollbackLedgerPrepared): void {
    this.deltaBase = nextDeltaBase(record, prepared)
  }

  private async appendRecord(record: RollbackPointRecord): Promise<{ ok: boolean; detail?: string }> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await this.appendRecordOnce(record)
      if (result.conflict !== true) {
        return result.detail !== undefined ? { ok: result.ok, detail: result.detail } : { ok: result.ok }
      }
    }
    this.warn('rollback ledger busy: another instance kept changing the manifest (auto point skipped)')
    return { ok: false, detail: 'ledger-busy: manifest changed by another instance' }
  }

  /** `appendRecord` 的单次尝试；`conflict: true` = 这期间清单被别的实例改过，调用方应当重试。 */
  private async appendRecordOnce(record: RollbackPointRecord): Promise<{ ok: boolean; detail?: string; conflict?: boolean }> {
    return await withLedgerWriteLock(this.ledgerPath, async () => {
      // 读之前先取一次代际戳（不参与锁：它天生是跨进程的探针）
      const stampBefore = await this.ledger.manifestStamp()
      let manifest = await this.readManifest()
      if (this.initError !== undefined) {
        // 台账还有 v2 没迁完（或迁移失败）：**拒写**，绝不覆盖原文件（下次启动重试）
        return { ok: false, detail: this.initError }
      }
      if (manifest.error !== undefined) {
        // 清单**读不出来**：先**从 records/ 重建**（旧点的最终真相在记录文件里），
        // 而不是拿一个空 entries 覆盖 —— 后者会把旧点整批从清单抹掉，紧接着 prunePayloads
        // 还会删掉它们的载荷 ⇒ 永久不可恢复。重建后**仍**读不出来才拒写（fail-closed）。
        manifest = await this.ledger.recoverManifest()
        if (manifest.error !== undefined) {
          return { ok: false, detail: 'ledger unreadable: ' + manifest.error }
        }
      }
      // 清单增量化：能省就把这份载荷改写成「相对最近一个同分块载荷的增量」（读路径由 ledger 物化回来）。
      // 失败 / 不划算 / 没有可用基准一律**原样返回** —— 增量只影响磁盘占用，绝不参与正确性判断。
      const storage = await this.storagePlanFor(record, manifest.entries)
      const prepared = this.ledger.prepareRecord(storage.record, storage.reuse ?? undefined)
      const merged = [prepared.entry, ...manifest.entries.filter((r) => r.id !== record.id)]
      const pruned = this.selectPruneEntries(merged)
      // 本次新增字节：记录文件 + **首次落盘**的载荷（同一工作区态已存在 ⇒ 零额外字节）
      const payloadIsNew = prepared.payloadHash !== null && !(await this.ledger.hasPayload(prepared.payloadHash))
      const extraBytes = prepared.entry.recordBytes + (payloadIsNew ? prepared.entry.workspace.payloadBytes : 0)
      // 刚写入的这一条不参与本轮字节淘汰（否则 capturePoint 会回一个台账里查不到的幽灵点）
      const kept = await this.applyByteBudget(merged, pruned.kept, extraBytes, prepared.entry.id)
      kept.sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0))
      // 写之前复核：这份清单在这期间有没有被别的实例改过？改过就**不写**，交给调用方重读重试。
      // 读不出代际戳（任一时刻为 null）⇒ 不参与判定、照常写 —— 绝不因为一个可选探针失败就拒绝留点。
      const stampAfter = await this.ledger.manifestStamp()
      if (stampBefore !== null && stampAfter !== null && stampBefore !== stampAfter) {
        return { ok: false, conflict: true, detail: 'manifest changed by another instance' }
      }
      try {
        await fs.mkdir(this.root, { recursive: true })
        await this.ledger.writePrepared(prepared)
      } catch (error) {
        return { ok: false, detail: errorDetail(error) }
      }
      try {
        await this.ledger.writeManifest(kept)
      } catch (error) {
        // 清单没写成 ⇒ 这一条**不算落进台账**：撤掉刚落的记录文件与无人引用的载荷（不留半截）
        await this.ledger.deleteRecords([prepared.entry.id])
        await this.ledger.prunePayloads(manifest.entries)
        return { ok: false, detail: errorDetail(error) }
      }
      // 记下「这次留点」作为下一次的增量基准（只在真正写成功后；失败不更新 ⇒ 链只跨成功落盘的点）
      this.rememberDeltaBase(record, prepared)
      const keptIds = new Set(kept.map((entry) => entry.id))
      const dropped = merged.filter((entry) => !keptIds.has(entry.id)).map((entry) => entry.id)
      await this.ledger.deleteRecords(dropped)
      await this.ledger.prunePayloads(kept)
      // **只在真的淘汰了记录时**才扫对象仓：对象回收需要逐份读被引用的载荷（代价 ∝ 载荷总量），
      // 而没有淘汰时不可能产生无人引用的对象 —— 每回合都扫一遍等于把「读全账本」搬进了留点热路径
      // （issue #89 正是要消灭这条路）。删除点 / 预算淘汰 / 清理入口都会走到这里。
      if (dropped.length > 0) await this.gcObjects(kept)
      return { ok: true }
    })
  }

  /* -------------------------------------------------------------- 留点 */

  /**
   * 留一个回滚点（宿主自动留点 / 恢复前救援点 / 测试构造都走这一条）。
   * 没有 HTTP capture 端点 —— 手动「拍点」已随规格 S1 下线。
   */
  async capturePoint(input: RollbackPointInput = {}): Promise<RollbackCaptureResult> {
    const storage = await this.storageStatus()
    if (!storage.available) {
      return { ok: false, code: 'storage-unavailable', detail: storage.detail, guidance: storage.guidance, storage }
    }
    const createdAt = this.stamp()
    const kind: RollbackPointKind = input.kind === 'guard' ? 'guard' : 'auto'
    const chunks = (input.chunks ?? []).filter((c): c is string => typeof c === 'string' && c !== '')
    const session = await this.captureSession({
      sessionId: typeof input.sessionId === 'string' && input.sessionId !== '' ? input.sessionId : null,
      logPath: typeof input.sessionLogPath === 'string' && input.sessionLogPath !== '' ? input.sessionLogPath : null,
      cursorSeq: typeof input.cursorSeq === 'number' && Number.isFinite(input.cursorSeq) ? input.cursorSeq : null,
      turnSeq: typeof input.turnSeq === 'number' && Number.isFinite(input.turnSeq) ? input.turnSeq : null,
      boundarySeq: typeof input.boundarySeq === 'number' && Number.isFinite(input.boundarySeq) ? input.boundarySeq : null,
      boundaryEndSeq: typeof input.boundaryEndSeq === 'number' && Number.isFinite(input.boundaryEndSeq) ? input.boundaryEndSeq : null,
    })
    const workspace = await this.captureWorkspace(chunks, input.signal)
    const spreadMs = Math.abs(session.capturedAt - workspace.capturedAt)
    const record: RollbackPointRecord = {
      schemaVersion: ROLLBACK_SCHEMA_VERSION,
      id: newPointId(createdAt),
      kind,
      createdAt,
      spreadMs,
      protected: input.protect === true && kind !== 'guard',
      incomplete: !(session.ok && workspace.ok),
      note: typeof input.note === 'string' && input.note !== '' ? input.note : null,
      sessionId: session.payload?.sessionId ?? null,
      unitId: typeof input.unitId === 'string' && input.unitId !== '' ? input.unitId : null,
      turnSeq: session.payload?.turnSeq ?? null,
      boundarySeq: session.payload?.boundarySeq ?? null,
      workspace,
      session,
    }
    const stored = await this.appendRecord(record)
    if (!stored.ok) {
      // T10（S5 安全链）：台账**真的没写进去** ⇒ 不返回这个内存 record。
      // 旧实现把它一起返回，消费方（rewind 的救援点 / tracker）拿 `point.id` 当「留点成功」，
      // 于是对外报出一个台账里根本查不到的**幽灵 id**。判据只有一条：appendRecord 真的成功。
      return { ok: false, code: 'ledger-write-failed', detail: stored.detail, guidance: [], storage }
    }
    return { ok: true, code: 'ok', point: record, guidance: [], storage }
  }

  /* ------------------------------------------------- fork 继承链（t9） */

  /**
   * 活会话登记时喂进来的 fork 关系（宿主每见一个会话对象调一次；非 fork 子会话不记）。
   *
   * 为什么需要：磁盘扫描只覆盖**台账里有点的项目键**，而「本次运行里刚 fork 出来的子会话」
   * 必须立刻可用（否则用户刚回退完、打开子会话还是灰的）。
   */
  noteSessionBinding(binding: RollbackSessionBinding): void {
    this.lineage.noteSessionBinding(binding)
  }

  ancestorIdsOf(sessionId: string): string[] {
    return this.lineage.ancestorIdsOf(sessionId)
  }

  async ancestorPointForTurn(sessionId: string, turn: number): Promise<RollbackPointSummary | null> {
    return await this.lineage.ancestorPointForTurn(sessionId, turn, this.stamp(), () => this.readManifest())
  }

  /* -------------------------------------------------------------- 列 / 读 */

  async list(): Promise<RollbackListResult> {
    const storage = await this.storageStatus()
    const ledger = await this.readManifest()
    await this.lineage.refreshForkLinks(ledger.entries, this.sessionsRoot, this.stamp())
    const points = [...ledger.entries]
      .sort((a, b) => (a.createdAt > b.createdAt ? -1 : a.createdAt < b.createdAt ? 1 : 0))
      .map(entrySummaryOf)
    const inherited = this.lineage.inheritedViews(ledger.entries)
    const out: RollbackListResult = {
      ok: storage.available,
      storage,
      points: inherited.entries.length === 0 ? points : [...points, ...inherited.entries],
      maxRecords: this.maxRecords,
      maxRecordsPerSession: this.maxRecordsPerSession,
      maxGuards: this.maxGuards,
      inheritLinks: Object.fromEntries(this.lineage.links),
      inheritLinksComplete: this.lineage.complete,
    }
    if (inherited.truncated) out.inheritedViewTruncated = true
    if (ledger.error !== undefined) out.error = ledger.error
    return out
  }

  async read(id: string): Promise<{ point?: RollbackPointRecord; records: RollbackPointRecord[]; error?: string; storage: RollbackStorageStatus }> {
    const storage = await this.storageStatus()
    const ledger = await this.readManifest()
    const entry = ledger.entries.find((r) => r.id === id)
    // v3：records 只回传命中的那一条 —— 调用方只用 point；逐条读全部记录文件是不可接受的代价
    const out: { point?: RollbackPointRecord; records: RollbackPointRecord[]; error?: string; storage: RollbackStorageStatus } = {
      records: [],
      storage,
    }
    let error = ledger.error
    if (entry !== undefined) {
      const resolved = await this.readFullRecord(entry.id)
      if (resolved.record !== undefined) {
        out.point = resolved.record
        out.records = [resolved.record]
      } else if (resolved.error !== undefined) {
        error = error === undefined ? resolved.error : error + '; ' + resolved.error
      }
    }
    if (error !== undefined) out.error = error
    return out
  }

  async interruptedRollbacks(): Promise<InterruptedUndo[]> {
    return await findInterruptedRollbacks(this.root, (line) => this.warn(line))
  }

  async recoverInterruptedRollback(dir: string): Promise<{ ok: boolean; restored: number; skipped: string[]; failed: string[]; detail: string }> {
    return await recoverInterruptedRollbackDir(this.root, dir, {
      readFileBytes: (target) => this.readFileBytes(target),
      writeFile: (target, bytes) => this.writeFile(target, bytes),
      warn: (line) => this.warn(line),
    })
  }

  async preview(id: string): Promise<RollbackPreviewResult> {
    return await this.previewService.preview(id)
  }

  async fileDiff(id: string, filePath: string): Promise<RollbackFileDiffResult> {
    return await this.previewService.fileDiff(id, filePath)
  }

  async rewind(input: RollbackRewindInput): Promise<RollbackRewindResult> {
    return await this.rewindService.rewind(input)
  }

  async remove(id: string): Promise<RollbackRemoveResult> {
    const storage = await this.storageStatus()
    if (!storage.available) return { ok: false, code: 'storage-unavailable', detail: storage.detail, id }
    return await withLedgerWriteLock<RollbackRemoveResult>(this.ledgerPath, async () => {
      const ledger = await this.readManifest()
      if (this.initError !== undefined) {
        return { ok: false, code: 'ledger-write-failed', detail: this.initError, id }
      }
      // 删除只看**清单元数据**（protected / kind 都在清单里）—— 一个记录文件都不读、一个载荷都不读
      const entry = ledger.entries.find((r) => r.id === id)
      if (entry === undefined) return { ok: false, code: 'record-not-found', id }
      if (entry.protected || entry.kind === 'guard') {
        return { ok: false, code: 'protected-point', detail: entry.kind, id }
      }
      const kept = ledger.entries.filter((r) => r.id !== id)
      try {
        await this.ledger.writeManifest(kept)
      } catch (error) {
        return { ok: false, code: 'ledger-write-failed', detail: errorDetail(error), id }
      }
      await this.ledger.deleteRecords([id])
      await this.ledger.prunePayloads(kept)
      await this.gcObjects(kept)
      return { ok: true, code: 'deleted', id }
    })
  }

  /**
   * 磁盘清理入口（引擎侧）：删**全部**自动点（includeGuards=true 时连 guard 也删），
   * protected 点**永不删**（生产路径造不出来，只有测试能造）。随后回收无人引用的载荷与对象。
   *
   * 零写入拒绝路径照旧：存储不可用 / 清单读不出来（形状不符、迁移失败、迁移中）⇒ **抛带 code 的错误**，
   * 一个字节都不动、也绝不静默返回全 0（「什么都没删」与「读不出来所以没删」是两件事）。
   * 返回的 bytes = 本次真正删掉的字节（记录文件 + 载荷文件 + 对象文件）。
   */
  async purgeLedger(options: { includeGuards?: boolean } = {}): Promise<{
    removedRecords: number
    removedPayloads: number
    removedObjects: number
    bytes: number
  }> {
    const storage = await this.storageStatus()
    if (!storage.available) {
      throw new RollbackLedgerRefusedError('storage-unavailable', storage.detail ?? 'rollback storage unavailable')
    }
    return await withLedgerWriteLock(this.ledgerPath, async () => {
      const ledger = await this.readManifest()
      if (this.initError !== undefined) throw new RollbackLedgerRefusedError('ledger-unreadable', this.initError)
      if (ledger.error !== undefined) throw new RollbackLedgerRefusedError('ledger-unreadable', ledger.error)
      const includeGuards = options.includeGuards === true
      const victims = ledger.entries.filter((entry) => !entry.protected && (includeGuards || entry.kind === 'auto'))
      if (victims.length === 0) return { removedRecords: 0, removedPayloads: 0, removedObjects: 0, bytes: 0 }
      const victimIds = new Set(victims.map((entry) => entry.id))
      const kept = ledger.entries.filter((entry) => !victimIds.has(entry.id))
      // 先落清单、再删文件：崩在中途也只会留下「清单已删、文件还在」的垃圾，不会留下指向空文件的清单
      await this.ledger.writeManifest(kept)
      const records = await this.ledger.deleteRecords([...victimIds])
      const payloads = await this.ledger.prunePayloads(kept)
      const objects = await this.ledger.collectObjects(kept)
      if (objects.aborted === null) {
        await this.gcPathCache(new Set([...objects.referencedPaths].map(pathKey)))
      } else {
        this.warn('rollback purge: object gc skipped: ' + objects.aborted)
      }
      return {
        removedRecords: records.removed,
        removedPayloads: payloads.removed,
        removedObjects: objects.removed,
        bytes: records.bytes + payloads.bytes + objects.bytes,
      }
    })
  }
}

/**
 * 台账清理的**显式拒绝**（形状不符 / 存储不可用）：带机器可读 code，绝不静默返回全 0。
 * 路由层按 code 映射 HTTP（与既有 RollbackCode 冻结集同源）。
 */
export class RollbackLedgerRefusedError extends Error {
  readonly code: RollbackCode
  constructor(code: RollbackCode, detail: string) {
    super(detail)
    this.name = 'RollbackLedgerRefusedError'
    this.code = code
  }
}

