/**
 * 路由组：Sync 2.0 数据面（WS-G）。
 *
 * 覆盖 `docs/evidence/sync-v2-audit-ui.md` §3.3 列出的 7 个缺失端点（计划 §11.2 派活）：
 *
 * | # | 审计条目 | 路由 |
 * |---|---------|------|
 * | 1 | 进度/任务（列表 + 详情 + 取消/暂停/恢复） | `GET/POST /sync/v2/tasks` |
 * | 2 | Dashboard 五计数聚合 | `GET /sync/v2/dashboard` |
 * | 3 | `previewDiff`（§10 A7 五类） | `POST /sync/v2/diff` |
 * | 4 | 设备列表 | `GET /sync/v2/devices` |
 * | 5 | 历史恢复 + 恢复前安全副本凭证 | `POST /sync/v2/restore` |
 * | 6 | 冲突三方（ancestor/local/remote） | `POST /sync/v2/conflict` |
 * | 7 | `planUndo(txId)` | `POST /sync/v2/undo` |
 *
 * 第 8 条是 D3 接线时补的（不在上述 7 条审计条目里）：
 * `POST /sync/v2/run` —— 把「v2 任务入队」与「消费一轮」暴露成可显式触发的动作。
 * 补之前队列永远是空的（没有任何生产调用点），任务面板三动作（取消 / 暂停 / 恢复）点下去只能 404。
 * 它**不接管**同步主按钮：v1 仍是默认路径，这条只提供显式入口。
 *
 * 第 9 条同样不在审计的 7 条里：`GET /sync/v2/snapshot-objects` —— 按 `snapshotId` 列出一份
 * 历史快照里的对象（`path` → `hash`）。`POST /restore` 的入参就是 `(path, hash)`，而界面
 * 此前**没有任何**可恢复对象的清单 ⇒ 「挑对象逐个恢复」这层设计没有数据源。只读、无写门。
 *
 * 三条口径（决定了本文件长这样）：
 *
 * 1. **引擎未就绪就诚实说未就绪**。Sync 2.0 的 `TaskQueue` / 设备注册表 / 差异引擎 /
 *    撤销器此刻都不存在（`src/sync/v2/` 只有 contracts + model + core + providers + security），
 *    所以 7 条端点今天全部回 `{ available: false, reason: 'engine-not-implemented' }`。
 *    绝不退化成空数组 / 0 / 假百分比（见 `src/ui/sync-v2/availability.ts` 的类型设计）。
 * 2. **唯一接缝**是 `resolveSyncV2Engine(env)`：`RoutesEnv` 上目前没有 `syncV2Engine` 成员，
 *    因此它恒回 `undefined`。这不是桩函数 —— 它是「引擎来了以后从这里接」的那一处，
 *    刻意**不提供**默认实现，谁想造假数据就得先违反这个签名。
 * 3. **真读盘面**：状态类端点每次都真的 `stat` 计划 §6.4 冻结的两个文件
 *    （`<syncDir>/v2/tasks.json`、`tasks.journal.jsonl`），把「在不在、多大、何时写的」
 *    如实带出去。文件形状计划未冻结 → 不解析（解析就是替 WS-A 钉格式），但盘面事实是真的。
 *
 * 路由声明规则（AGENTS.md「架构与路由」）：同一 path 只许一条 exact 路由，多方法在
 * handler 内按 `req.method` 分发（真机 webserver 对重复 `(kind, path)` 直接抛错 ⇒ 插件启动失败）。
 */

import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { endpoint, requireJsonObject, writeJson } from './kit.ts'
import type { WebRoute } from './kit.ts'
import { withTimeout } from './route-support.ts'
// SYNC-DATA-02：判据与预算的**单一真相**在 sync-v2-reason.ts（纯函数、可单测）。
// 这里只做接线，不在本文件重新实现阈值或 reason 判定。
import {
  classifyUnavailableReason,
  describeUnreadableDetail,
  PROVIDER_READ_TIMEOUT_TARGET_MS,
} from './sync-v2-reason.ts'
import { isSectionId, SECTION_REGISTRY } from '../schema/section-registry.ts'
import type { SectionId } from '../schema/types.ts'
import { redact } from '../security/redaction.ts'
import type { ContentHash, ObjectPath, SyncTask } from '../sync/v2/contracts.ts'
import { SYNC_V2_CONFLICT_BATCH_MAX_ITEMS, decodeUndoTxCursor } from '../sync/v2/view-types.ts'
import type { CancelDecision, TaskControlResult } from '../sync/v2/repair-contracts.ts'
import {
  SYNC_V2_STATE_DIRNAME,
  SYNC_V2_TASKS_FILE,
  SYNC_V2_TASKS_JOURNAL_FILE,
  SyncV2NotFoundError,
  available,
  unavailable,
} from '../ui/sync-v2/availability.ts'
import type {
  SyncV2FileProbe,
  SyncV2Result,
  SyncV2StateProbe,
  SyncV2UnavailableReason,
} from '../ui/sync-v2/availability.ts'
import {
  isSyncTaskState,
  projectConflictTriple,
  projectDashboard,
  projectDevices,
  projectDiff,
  projectRestoreResult,
  projectTaskRow,
  projectTaskRows,
  projectUndoApplyResult,
  projectUndoPlan,
} from '../ui/sync-v2/read-models.ts'
import { listSnapshotObjects } from '../sync/v2/engine/snapshot-objects.ts'
import type { SnapshotObjectsFailureCode } from '../sync/v2/engine/snapshot-objects.ts'
import {
  diffCacheFingerprint,
  readDiffCache,
  writeDiffCache,
} from '../sync/v2/state/diff-cache.ts'
import type { HostCredentialPort } from '../sync/v2/engine/host-diff.ts'
import {
  isRemoteV2VersionId,
  listHostRemoteV2Timeline,
  parseArchiveVersionId,
  parseGitVersionId,
  readHostRemoteV2VersionObjects,
} from '../sync/v2/timeline/remote-timeline.ts'
import { isSafeFailureSummary, sanitizeFailureSummary } from '../sync/v2/engine/port.ts'
import type { SyncV2EnginePort } from '../sync/v2/engine/port.ts'
import { resolveObjectPath } from '../sync/v2/engine/object-path-resolver.ts'
import { parseSyncChannel, runWithSyncChannel } from '../sync/sync-config.ts'
import type { SyncTransportType } from '../sync/sync-config.ts'
import { currentOperationRunId, updateCurrentOperation, type RunRegistry } from '../core/run-registry.ts'
import { createSyncV2ConflictStore } from '../sync/v2/state/conflict-store.ts'
import {
  SyncV2SpaceCleanupError,
  applySyncV2LedgerCleanup,
  applySyncV2LedgerWipe,
  previewSyncV2LedgerCleanup,
  previewSyncV2LedgerWipe,
  readSyncV2LedgerSpace,
} from '../sync/v2/space-maintenance.ts'
import {
  SyncV2NamespaceError,
  applySyncV2BaselineReset,
  applySyncV2NamespaceMigration,
  previewSyncV2BaselineReset,
  previewSyncV2NamespaceMigration,
  readSyncV2Namespace,
  type SyncV2NamespaceApiOptions,
} from '../sync/v2/namespace/api.ts'
import type { SyncV2NamespaceChannel } from '../sync/v2/namespace/types.ts'

/**
 * 本组用到的 env 成员：`syncDir` 与写门这一件。
 *
 * **刻意不 import `./context.ts`**：`context.ts` 从 `../index.ts` 取 `RouteEnvInferred`，
 * 而 `../index.ts` 又 import `./index.ts` 的 `buildRoutes`
 * ⇒ 组文件一旦 import context 就成了 `routes/index → 组文件 → context → index → routes/index`
 * 的环。存量环登记在 `.dependency-cruiser-known-violations.json`（只降不升），新环直接失败。
 * 结构类型化之后 `RoutesEnv` 照样赋值得进来，环却不存在。
 */
export interface SyncV2MutationGate {
  (
    operation: string,
    handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
    options?: { journaled?: boolean; deferredSnapshot?: boolean },
  ): (req: IncomingMessage, res: ServerResponse) => Promise<void>
}

export interface SyncV2RouteEnv {
  readonly syncDir: string
  readonly withMutationGate: SyncV2MutationGate
  /** 宿主运行中心（可选）：`/run` 在 handler 内把真实同步失败/冲突结果写回当前 operation run。 */
  readonly runs?: RunRegistry
  /**
   * 历史快照根（v1 `localSnapshotsDir`）。**可选**：缺省按 `<syncDir>/snapshots` 推导
   * （与 `SYNC_V2_LOCAL_SNAPSHOTS_DIR` 同源）。生产 env 上一定有它 —— 与 v1 `POST /restore`
   * 读的是同一个目录，两处不能各推一份。
   */
  readonly snapshotsDir?: string
  /** 可选凭据端口（生产 env 恒提供，用于远端 v2 时间线读取与解密）。 */
  readonly credentials?: HostCredentialPort
  /** 测试注入：命名空间云端迁移的 provider 工厂（生产缺省 createProvider）。 */
  readonly providerFactory?: SyncV2NamespaceApiOptions['providerFactory']
  readonly gitExec?: SyncV2NamespaceApiOptions['exec']
}

/** 读当前 open 冲突数；读不出返回 undefined（调用方如实省略，不伪造 0）。 */
async function countOpenConflicts(syncDir: string): Promise<number | undefined> {
  try {
    const store = createSyncV2ConflictStore({ syncDir })
    const records = await store.list()
    return records.filter((record) => record.state === 'open').length
  } catch {
    return undefined
  }
}

// 路径必须逐字写字符串字面量：tests/route/route-fence.test.ts 的声明计数器只认
// 'path: <字面量>' 与 'path: API.x' 两种形态（模板串整条跳过），用模板串拼路径
// 会让新增路由对「路由声明总数」这道完整性守卫隐身。
// 前缀：/api/dsh-config-manager/sync/v2

/* ------------------------------------------------------------------ 时限 */

/** 盘面探测上限：两次 `stat`，2 s 已是「文件系统卡死」的判定线。 */
const PROBE_TIMEOUT_MS = 2_000

/** 本地状态读取上限（队列 / 设备表 / 冲突三方：都只读本机）。 */
const DATA_READ_TIMEOUT_MS = 30_000

/**
 * 远端差异上限（`previewDiff` 要访问 provider，按网络故障的可判定窗口给）。
 *
 * 值取 `sync-v2-reason.ts` 的 `PROVIDER_READ_TIMEOUT_TARGET_MS`（150 s）：它必须**严格大于**
 * 内层 `DEFAULT_SYNC_TIMEOUT_MS`（120 s），否则外层与内层同刻到点、谁先 reject 是竞态，
 * 内层的 `AbortError` 冒上来就会被判成「读不出」而不是「太慢」。
 */
const PROVIDER_READ_TIMEOUT_MS = PROVIDER_READ_TIMEOUT_TARGET_MS

/** 超时错误消息：`withTimeout` 抛的是普通 `Error`，只能按消息识别 → 集中在这里，只此三处。 */
const PROBE_TIMEOUT_MESSAGE = 'sync-v2-state-probe-timeout'
const DATA_TIMEOUT_MESSAGE = 'sync-v2-data-read-timeout'
const PROVIDER_TIMEOUT_MESSAGE = 'sync-v2-provider-read-timeout'

const TIMEOUT_MESSAGES: readonly string[] = [PROBE_TIMEOUT_MESSAGE, DATA_TIMEOUT_MESSAGE, PROVIDER_TIMEOUT_MESSAGE]

/**
 * 原因码 → HTTP 状态。
 *
 * `engine-not-implemented` 用 **501 Not Implemented**（这就是它的 HTTP 语义，且不会被当
 * 「暂时性错误」重试）；读不出与超时用 503（可重试）；参数错 400；记录不存在 404。
 * 四种都不影响响应体：形状恒为 `SyncV2Result`，UI 按 `reason` 说话。
 */
const STATUS_OF_REASON: Record<SyncV2UnavailableReason, number> = {
  'engine-not-implemented': 501,
  'state-unreadable': 503,
  timeout: 503,
  'invalid-request': 400,
  'not-found': 404,
  'baseline-unowned': 409,
}

/* -------------------------------------------------- 引擎端口（唯一接线点） */

/**
 * 端口类型定义在 engine 侧（`src/sync/v2/engine/port.ts`）：那里实现它（`SyncV2Engine` 就 extends 它）。
 * 若定义留在本文件，engine 必须反向 import 路由，立刻成环
 * （`routes/sync-v2.ts → engine/snapshot-objects.ts → … → engine/port.ts → routes/sync-v2.ts`）。
 * 依赖方向固定为 route → engine；这里只 import 并 re-export，调用方（`routes/context.ts` 等）无需改。
 */
export type { SyncV2EnginePort }

/** 端口必须实现的方法名（运行时形状校验用）。 */
const PORT_METHODS: ReadonlyArray<keyof SyncV2EnginePort> = [
  'listTasks',
  'getTask',
  'cancelTask',
  'setPaused',
  'dashboardCounts',
  'previewDiff',
  'listDevices',
  'conflictTriple',
  'restoreVersion',
  'planUndo',
]

const INVALID_CHANNEL_MESSAGE = 'channel must be git, webdav, s3, or gist'

/** issue #223：可选通道参数（body/query 通用）；缺省 = 活动通道兼容旧调用。 */
function parseOptionalChannel(raw: unknown): { readonly ok: true; readonly channel?: SyncTransportType } | { readonly ok: false } {
  if (raw === undefined || raw === null) return { ok: true }
  if (typeof raw !== 'string') return { ok: false }
  const channel = parseSyncChannel(raw.trim())
  return channel === undefined ? { ok: false } : { ok: true, channel }
}

/**
 * 从 env 解出数据面端口。**本构建恒为 `undefined`**：`RoutesEnv` 上没有 `syncV2Engine`，
 * v2 引擎模块也还不存在。
 *
 * 为什么做成可选成员而不是直接 `undefined`：接线那天只需要 env 上多一个成员，本文件
 * 一行不改；而「缺方法 / 形状不符」一律当未接线（不回退到半个端口 —— 半个端口的读数
 * 比没有读数更容易被当成真的）。
 */
export function resolveSyncV2Engine(env: SyncV2RouteEnv): SyncV2EnginePort | undefined {
  const candidate: unknown = (env as SyncV2RouteEnv & { syncV2Engine?: unknown }).syncV2Engine
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const record = candidate as Record<string, unknown>
  for (const method of PORT_METHODS) {
    if (typeof record[method] !== 'function') return undefined
  }
  return candidate as SyncV2EnginePort
}

/* ---------------------------------------------- 运行入口（D3 第二个接线点） */

/** 一轮消费的报告形状：字段口径归 runner，这里只镜像路由要原样带出去的几项。 */
export interface SyncV2RunReportView {
  readonly claimed: number
  readonly succeeded: number
  readonly failed: number
  readonly retried: number
  readonly stopped: 'idle' | 'limit' | 'aborted'
  /** 本轮失败/重试任务所属分区（去重；缺省 = 无失败或未上报）。 */
  readonly failedSections?: readonly string[]
  readonly remoteMissing?: boolean
  readonly notices?: readonly string[]
  /** issue #176 / #178：本轮跟随远端删除插件的执行结果、保留项与版本冲突（缺省 = 不适用）。 */
  readonly pluginRemovals?: readonly {
    readonly name: string
    readonly version: string
    readonly reinstallTarget: string
    readonly ok: boolean
    readonly message?: string
  }[]
  readonly pluginRemovalSkipped?: readonly {
    readonly name: string
    readonly reason: string
    readonly ancestorVersion?: string
    readonly localVersion?: string
  }[]
  readonly pluginRemovalConflicts?: readonly {
    readonly name: string
    readonly ancestorVersion: string
    readonly localVersion: string
  }[]
}

/**
 * `POST /sync/v2/run` 的宿主端口（`env.syncV2Run`，生产实现是 `createSyncV2RunHost`）。
 *
 * 为什么又是**结构类型**而不是 import 引擎模块：`engine/port.ts` 为了取本文件的
 * `SyncV2EnginePort` 已经 import 了这里，反向 import 立刻成环
 * （`assemble.ts` 文件头记着这条：`route-support → engine/port → routes/sync-v2 → route-support`）。
 */
export interface SyncV2RunHostPort {
  /**
   * 排任务。`trigger` 必须显式给：缺省落 `timer`（= 自动档）会把用户手动点的那一次
   * 当成无人值守同步，手动专属分区（sessions / workspaces / pluginData）就被剥掉了。
   */
  enqueue(intent: {
    readonly sections: readonly string[]
    readonly trigger?: 'manual' | 'timer'
    readonly direction?: 'pull' | 'push' | 'bidirectional'
    /** issue #223：目标通道；缺省走活动通道兼容旧调用。 */
    readonly channel?: SyncTransportType
  }): Promise<readonly { readonly id: string }[]>
  runOnce(options?: { readonly maxTasks?: number; readonly channel?: SyncTransportType }): Promise<
    { readonly kind: 'ran'; readonly report: SyncV2RunReportView } | { readonly kind: 'busy' }
  >
  /** 中止当前正在执行的轮次（无阻塞，P1-11）。 */
  abort?(): void
  /** 当前是否有轮在跑（可选；有则 /run 在入队前短路，不留下「排了但本轮没跑」的残留）。 */
  isRunning?(): boolean
  /** 等待在跑的轮次结束（可选；手动入口先等后台轮次跑完再开自己的轮，避免“假忙”）。 */
  waitForIdle?(): Promise<void>
  /** T4B：精准取消（不存在/queued/paused/当前 active/非 active/commit 后 too-late）。 */
  requestCancel?(taskId: string): Promise<CancelDecision>
  /** T4B：暂停/恢复指定 queued 任务（非 queued 回 invalid-state）。 */
  setPaused?(taskId: string, paused: boolean): Promise<TaskControlResult>
  /** 命名空间迁移成功后让缓存 runtime 失效。 */
  invalidateRuntime?(reason: string): void
}

/**
 * 从 env 解出运行入口；缺成员一律当未接线。
 *
 * 不回退成「有 enqueue 就先接 enqueue」：只入队不消费的半个入口会让任务面板永远停在
 * 「排队中」，用户以为在同步 —— 半个入口比没有入口更容易被当成真的。
 */
export function resolveSyncV2RunHost(env: SyncV2RouteEnv): SyncV2RunHostPort | undefined {
  const candidate: unknown = (env as SyncV2RouteEnv & { syncV2Run?: unknown }).syncV2Run
  if (typeof candidate !== 'object' || candidate === null) return undefined
  const record = candidate as Record<string, unknown>
  if (typeof record['enqueue'] !== 'function' || typeof record['runOnce'] !== 'function') return undefined
  return candidate as SyncV2RunHostPort
}

/**
 * 失败 detail：优先给**原因码**（ASCII 机器碎片，UI 映射成人话），没有码才退回异常消息。
 *
 * `channel-unconfigured` / `sections-required` / `run-already-active` 这类码是界面要分支的依据；
 * 只把一句英文人话塞进 detail，前端就只能拿它做正则。
 */
/** `/run` 失败的 detail：只取机器可读码，**绝不拼 message 原文**（它可能带出绝对路径或 JSON 片段）。 */
function runFailureDetail(error: unknown): string | undefined {
  return describeUnreadableDetail(error) ?? undefined
}

/* ------------------------------------------------------------ 盘面探测 */

/** ENOENT 才是「没有」；ENOTDIR / EACCES / EIO 都是「读不出」（R-03 同口径）。 */
function isMissingPath(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT'
}

/**
 * 一个状态文件的盘面事实。
 *
 * 非普通文件（目录、符号链接指向别处）报 `present: true` + `bytes: null`：
 * 「有这个路径，但不是我要的那种文件」是真实状态，不折叠成「没有」。
 */
async function probeFile(absolutePath: string): Promise<SyncV2FileProbe> {
  try {
    const info = await stat(absolutePath)
    if (!info.isFile()) return { present: true, bytes: null, mtimeMs: null }
    return { present: true, bytes: info.size, mtimeMs: Math.round(info.mtimeMs) }
  } catch (error) {
    if (isMissingPath(error)) return { present: false, bytes: null, mtimeMs: null }
    throw error
  }
}

/** 探测计划 §6.4 的两个文件（有界：两次 stat 共用一个 2 s 预算）。 */
async function probeState(env: SyncV2RouteEnv): Promise<SyncV2StateProbe> {
  const stateDir = join(env.syncDir, SYNC_V2_STATE_DIRNAME)
  const [tasks, journal] = await withTimeout(
    Promise.all([
      probeFile(join(stateDir, SYNC_V2_TASKS_FILE)),
      probeFile(join(stateDir, SYNC_V2_TASKS_JOURNAL_FILE)),
    ]),
    PROBE_TIMEOUT_MS,
    PROBE_TIMEOUT_MESSAGE,
  )
  return { stateDir, tasks, journal }
}

/**
 * 探测失败 → 原因码。
 *
 * 超时单独成档（可重试，界面提示「稍后再试」），其余（ENOTDIR / EACCES / EIO）都是
 * 「读不出」—— 一条都不会退化成「没有状态文件」。
 */
export function reasonFromError(error: unknown): SyncV2UnavailableReason {
  // 判据搬到 `sync-v2-reason.ts`：按类型 / code / name / kind / **cause 链**认超时，
  // message 白名单只作兼容兜底（传进去保持单一真相，不在两处各存一份）。
  return classifyUnavailableReason(error, TIMEOUT_MESSAGES)
}

/* -------------------------------------------------------- 统一取值出口 */

/** 一次数据面取值的入参。 */
interface DataPlaneRequest<T> {
  /** 只读取值上限；写路径传 null —— 写不设宿主超时（超时后引擎仍在写盘，重演 ADV-2 竞态）。 */
  timeoutMs: number | null
  timeoutMessage?: string
  /** 本次真的探到的盘面（只有状态类端点传）。 */
  state?: SyncV2StateProbe
  call: (engine: SyncV2EnginePort) => Promise<T>
}

/** 组装一条 unavailable 答案 + 它的状态码。 */
function failure(
  reason: SyncV2UnavailableReason,
  state?: SyncV2StateProbe,
  detail?: string,
): { status: number; body: SyncV2Result<never> } {
  return {
    status: STATUS_OF_REASON[reason],
    body: unavailable(reason, { state, detail: safeFailureDetail(detail) }),
  }
}

/**
 * 错误出口 detail 的严格形状门（T7/S-30 · #W160 M1）：与端口失败摘要共用 `isSafeFailureSummary`。
 * 任意位置的路径样式 / 控制字符 / 引号 / `=` 等一律丢弃（detail 变 undefined），绝不回显原文。
 */
function safeFailureDetail(detail: string | undefined): string | undefined {
  if (detail === undefined || detail === '') return undefined
  return isSafeFailureSummary(detail) ? detail : undefined
}

/**
 * 端口失败的 `detail`：干净码 + **缺的是哪一个源**。
 *
 * 为什么不能只用 `describeUnreadableDetail`：它按契约只回码（`docs/contracts/sync-v2-error-map.md`
 * §9.1「有 `code` → 只认码」），而「缺哪个源」引擎单独放在 `SyncV2EngineError.detail` 里
 * （`src/sync/v2/engine/port.ts:233` 的 `requireSource(value, 'diff')` ⇒ `code: 'capability-missing'`、
 * `detail: 'diff'`）。丢掉它，`/diff`、`/conflict`、`/devices`、`/undo` 四个端点会回**同一句**
 * `capability-missing` —— 界面只能说出「缺能力」，说不出缺哪一块，用户与排查者都无从下手。
 *
 * 尾巴走 `describeUnreadableDetail` 的**同一道形状门**（不另立判据、不新造码表）：形状不像
 * 机器码就当没有 ⇒ 与「宁可丢 detail，也不带路径」（error-map §9.1）同口径。拼出来的
 * `code: tail` 与 `/snapshot-objects` 的 `code: detail`（本文件 `:790`）同一个形状
 * （`docs/contracts/sync-v2-api-v1.md` §1「`detail` 为 ASCII 机器码/说明」）。
 */
function safeEngineDetailTail(raw: unknown): string | null {
  // 优先按单码判（原行为）；引擎 detail 常是 `resolve: restore-write-failed: 人话` 这种链，
  // 逐段保留开头连续的安全码（最多 3 段），碰到路径/整句立刻停 —— 只回传结构上不可能带路径的码。
  const direct = describeUnreadableDetail({ code: raw })
  if (direct !== null) return direct
  if (typeof raw !== 'string') return null
  const segments = raw.split(':').map((part) => part.trim())
  if (segments.length < 2) return null
  const safe: string[] = []
  for (const segment of segments) {
    if (safe.length >= 3) break
    if (segment === '' || describeUnreadableDetail({ code: segment }) === null) break
    safe.push(segment)
  }
  return safe.length === 0 ? null : safe.join(': ')
}

function composeEngineDetail(error: unknown): string | undefined {
  const code = describeUnreadableDetail(error)
  if (code === null) return undefined
  // 只读一次属性访问：非对象 / getter 抛错一律当「没有尾巴」，绝不因拼 detail 让端点崩。
  let raw: unknown
  try {
    raw = (error as { detail?: unknown }).detail
  } catch {
    raw = undefined
  }
  const tail = safeEngineDetailTail(raw)
  return tail === null || tail === code ? code : `${code}: ${tail}`
}

/**
 * 取一次数据：先解端口，再调它，最后投影。
 *
 * 任何一步「说不出」都走 unavailable：没有端口 → `engine-not-implemented`；
 * 端口说没有这条 → `not-found`；端口抛别的 → `timeout` / `state-unreadable`。
 * **绝不**把异常吞成空数据。
 */
async function runDataPlane<T>(
  env: SyncV2RouteEnv,
  request: DataPlaneRequest<T>,
): Promise<{ status: number; body: SyncV2Result<T> }> {
  const engine = resolveSyncV2Engine(env)
  if (engine === undefined) return failure('engine-not-implemented', request.state)
  try {
    const pending = request.call(engine)
    const data = request.timeoutMs === null
      ? await pending
      : await withTimeout(pending, request.timeoutMs, request.timeoutMessage ?? DATA_TIMEOUT_MESSAGE)
    return { status: 200, body: available(data, request.state) }
  } catch (error) {
    if (error instanceof SyncV2NotFoundError) return failure('not-found', request.state, redact(error.message))
    return failure(reasonFromError(error), request.state, composeEngineDetail(error))
  }
}

/** 探盘；失败就地写出 503 并回 `undefined`（调用方 `if (state === undefined) return`）。 */
async function probeOrFail(res: ServerResponse, env: SyncV2RouteEnv): Promise<SyncV2StateProbe | undefined> {
  try {
    return await probeState(env)
  } catch (error) {
    const answer = failure(reasonFromError(error), undefined, (describeUnreadableDetail(error) ?? undefined))
    writeJson(res, answer.status, answer.body)
    return undefined
  }
}

/** 参数非法：400 + `invalid-request`（detail 只放 ASCII 机器碎片，人话由 UI 字典映射）。 */
function rejectInvalid(res: ServerResponse, detail: string, state?: SyncV2StateProbe): void {
  const answer = failure('invalid-request', state, detail)
  writeJson(res, answer.status, answer.body)
}

/* ------------------------------------------------------------ 参数校验 */

/** 内容摘要形状（contracts §6.1：`sha256:<64 hex>`）。 */
const CONTENT_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/

function isContentHash(value: unknown): value is ContentHash {
  return typeof value === 'string' && CONTENT_HASH_PATTERN.test(value)
}

/**
 * 对象路径形状（contracts §6.1：相对 `DSH_HOME` 的 POSIX 路径，已规范化）。
 *
 * 拒绝绝对路径、反斜杠、空段、`.`/`..` —— 这条 path 会被拿去恢复文件，形状就是安全边界。
 */
function isObjectPath(value: unknown): value is ObjectPath {
  if (typeof value !== 'string' || value.length === 0) return false
  if (value.startsWith('/') || value.includes('\\') || /^[A-Za-z]:/.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/** 非空字符串参数。 */
function isNonEmptyText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/** `/sync/v2/ledger` 写/读失败出口：保留策略 cleanup 与整块 wipe 共用同一错误映射。 */
function writeLedgerSpaceError(res: ServerResponse, error: unknown): void {
  if (error instanceof SyncV2SpaceCleanupError) {
    if (error.code === 'plan-changed') {
      writeJson(res, 409, unavailable('invalid-request', { detail: 'plan-changed' }))
      return
    }
    writeJson(res, 409, unavailable('state-unreadable', { detail: 'cleanup-blocked' }))
    return
  }
  const out = failure(reasonFromError(error), undefined, composeEngineDetail(error))
  writeJson(res, out.status, out.body)
}

/** 错误 detail 回显调用方输入时的安全形状：短 ASCII token（不含路径分隔符/引号/空白）。 */
const SAFE_ECHO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/
function echoToken(value: unknown): string {
  return typeof value === 'string' && SAFE_ECHO_PATTERN.test(value) ? value : '<invalid>'
}

/** 严格整数解析：只接受 `^[1-9][0-9]*$`（拒 `01` / `1.5` / `10abc` / `1e2` / `0`）。 */
const STRICT_POSITIVE_INT_PATTERN = /^[1-9][0-9]*$/
function parseBoundedInt(raw: string, min: number, max: number): number | null {
  if (!STRICT_POSITIVE_INT_PATTERN.test(raw)) return null
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max) return null
  return value
}

/** 路由参数上界（T7/S-31 单一常量；报告与测试按此核对）。 */
const MAX_VERSIONS_LIMIT = 100 // 与 remote-timeline 的有效上界（clamp 100）一致
const MAX_RUN_TASKS = 64
const MAX_GROUP_ID_CHARS = 200
/** 批量恢复单次上限（路径数）；每项独立安全副本，超限要求分批确认。 */
const MAX_RESTORE_BATCH_ITEMS = 200

/** 版本 ID 形状：仅 Sync v2 的 `v2git:<40hex>` / `v2hist:<归档文件名>`（v1 快照不再支持）。 */
function isRestoreSnapshotId(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) return false
  if (value.startsWith('v2git:')) return parseGitVersionId(value) !== null
  if (value.startsWith('v2hist:')) return parseArchiveVersionId(value) !== null
  return false
}

/**
 * 快照失败 `detail` 的出口形状门（T7/S-30 · #W160 M1）：直接复用端口失败摘要的严格 helper，
 * 任意位置的路径样式 / 盘符 / 反斜杠 / `..` / 引号 / 控制字符 / 超长一律丢弃，响应只留机器码。
 * `snapshot-objects.ts` 源头已只产出安全摘要，这里是第二层兜底。
 */
function safeSnapshotDetail(detail: string | undefined): string | undefined {
  return safeFailureDetail(detail)
}

/** 任务动作（POST /tasks 的 `action`）。 */
type TaskAction = 'cancel' | 'pause' | 'resume'

function isTaskAction(value: unknown): value is TaskAction {
  return value === 'cancel' || value === 'pause' || value === 'resume'
}

/* ------------------------------------------------- 快照对象清单的失败映射 */

/**
 * 八种失败机器码 → 信封原因码（HTTP 状态由 `STATUS_OF_REASON` 统一给）。
 *
 * 为什么不新造 reason 成员：`reason` 是**界面字典的键**（`SYNC_V2_UNAVAILABLE_REASONS` 只有 5 个，
 * 新增一个就要求 UI 同步加一条人话）。这里要区分的粒度（哪个目录、坏在哪一步）本来就属于
 * `detail` 的职责 —— 它是 ASCII 机器碎片，界面按码分支。
 *
 * 映射原则：
 * - 目录不存在 / 那目录不是同步快照 ⇒ `not-found`（「没有这份同步快照」是事实，不是故障）；
 * - 存在但读不出（损坏 / 加密 / 权限 / 摘要缺失）⇒ `state-unreadable`（绝不说成「没有」）。
 */
const SNAPSHOT_OBJECTS_FAILURE_REASONS: Record<SnapshotObjectsFailureCode, SyncV2UnavailableReason> = {
  'snapshot-id-invalid': 'invalid-request',
  'sync-root-missing': 'not-found',
  'snapshot-not-found': 'not-found',
  'snapshot-manifest-foreign': 'not-found',
  'snapshot-manifest-corrupt': 'state-unreadable',
  'snapshot-encrypted-locked': 'state-unreadable',
  'snapshot-unreadable': 'state-unreadable',
  'snapshot-hashes-incomplete': 'state-unreadable',
}

/* -------------------------------------------------------------- 路由组 */

export function syncV2Routes(env: SyncV2RouteEnv): WebRoute[] {
  const { withMutationGate } = env
  return [
    /* ------------------------------------------------ 1. 任务（列表 / 详情 / 动作） */
    /**
     * `GET  ?id=<taskId>`：单任务详情；不带 id：队列列表（`?state=` 可选过滤）。
     * `POST { action: 'cancel' | 'pause' | 'resume', id }`：三个**控制**动作。
     *
     * 控制动作**不过写入门**（与其它写端点不同，理由见下面那段注释）：门保护的是
     * 「destructive 配置写」，而这三个动作只改任务队列账本 —— runner 自己写那份账本时
     * 也不经门。走门会让「取消」被它要取消的那一轮自己挡死（门是非阻塞的）。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/tasks', methods: ['GET', 'POST'] }, async (req, res) => {
      const state = await probeOrFail(res, env)
      if (state === undefined) return

      if (req.method !== 'POST') {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const id = url.searchParams.get('id')
        const stateParam = url.searchParams.get('state')
        let filter: { state: SyncTask['state'] } | undefined
        if (stateParam !== null) {
          if (!isSyncTaskState(stateParam)) {
            rejectInvalid(res, `unknown task state: ${echoToken(stateParam)}`, state)
            return
          }
          filter = { state: stateParam }
        }
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          state,
          call: async (port) => {
            if (id !== null && id.length > 0) return projectTaskRow(await port.getTask(id))
            return projectTaskRows(await port.listTasks(filter))
          },
        })
        writeJson(res, answer.status, answer.body)
        return
      }

      // 先解析请求体：`cancel` 要在入锁/取数之前就把在飞那一轮**无阻塞**中止掉。
      //
      // P1-11 的真实缺陷（2026-12-12 实测）：取消曾经整条链路过写入门，而 `/sync/v2/run`
      // 在整个一轮执行期间都持着 GLOBAL 环境锁、门的取锁是**非阻塞**的（拿不到就 423）。
      // 于是「用户在同步页点取消」= 423 `mutation-locked` + 客户端把错误静默吞掉：
      // 只有 abort 生效、`cancelTask` 永远没跑，队列里那条任务停在 `running`，
      // 界面上看不出任何变化。控制动作（cancel/pause/resume）只写任务队列账本、
      // 不写用户配置，因此与 runner 自己写账本同口径：**不占锁、不写审计条目**。
      const body = await requireJsonObject(req)
      const action = body['action']
      const rawId = body['id']
      if (!isTaskAction(action)) {
        rejectInvalid(res, `unsupported task action: ${echoToken(action)}`, state)
        return
      }
      if (!isNonEmptyText(rawId)) {
        rejectInvalid(res, 'task id is required', state)
        return
      }
      const taskId = rawId.trim()
      const runHost = resolveSyncV2RunHost(env)
      try {
        // T4B：控制动作走协调器的精准语义（只取 queue lock，不无条件 abort 整轮）。
        if (action === 'cancel' && typeof runHost?.requestCancel === 'function') {
          const decision = await runHost.requestCancel(taskId)
          if (decision.kind === 'not-found') {
            const out = failure('not-found', state, 'task-not-found')
            writeJson(res, out.status, out.body)
            return
          }
          writeJson(res, 200, available({ id: taskId, action, decision }, state))
          return
        }
        if (action !== 'cancel' && typeof runHost?.setPaused === 'function') {
          const result = await runHost.setPaused(taskId, action === 'pause')
          if (result.kind === 'not-found') {
            const out = failure('not-found', state, 'task-not-found')
            writeJson(res, out.status, out.body)
            return
          }
          if (result.kind === 'invalid-state') {
            writeJson(res, 409, unavailable('invalid-request', { state, detail: 'task-state' }))
            return
          }
          writeJson(res, 200, available({ id: taskId, action, control: result }, state))
          return
        }
        const answer = await runDataPlane<{ id: string; action: TaskAction }>(env, {
          timeoutMs: null,
          state,
          call: async (port) => {
            if (action === 'cancel') await port.cancelTask(taskId)
            else await port.setPaused(taskId, action === 'pause')
            return { id: taskId, action }
          },
        })
        writeJson(res, answer.status, answer.body)
      } catch (error) {
        const answer = failure(reasonFromError(error), state, (describeUnreadableDetail(error) ?? undefined))
        writeJson(res, answer.status, answer.body)
      }
    }),

    /* ------------------------------------------------ 2. Dashboard 五计数 */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/dashboard', methods: ['GET'] }, async (_req, res) => {
      const state = await probeOrFail(res, env)
      if (state === undefined) return
      const answer = await runDataPlane(env, {
        timeoutMs: DATA_READ_TIMEOUT_MS,
        state,
        call: async (port) => projectDashboard(await port.dashboardCounts()),
      })
      writeJson(res, answer.status, answer.body)
    }),

    /* ------------------------------------------------ 3. 差异预览（只读 POST） */
    /**
     * 只读但参数在体里（`groupId` 可选）→ POST。不经写入门：它不写任何东西，
     * 与 `/sync/merge-preview` 同口径。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/diff', methods: ['POST'] }, async (req, res) => {
      const body = await requireJsonObject(req)
      const parsedChannel = parseOptionalChannel(body['channel'])
      if (!parsedChannel.ok) {
        rejectInvalid(res, INVALID_CHANNEL_MESSAGE)
        return
      }
      const channel = parsedChannel.channel
      const cacheOptions = channel === undefined ? {} : { channel }
      const rawGroup = body['groupId']
      let groupId: string | null = null
      if (rawGroup !== undefined && rawGroup !== null) {
        if (typeof rawGroup !== 'string') {
          rejectInvalid(res, 'groupId must be a non-empty string when present')
          return
        }
        const trimmedGroup = rawGroup.trim()
        if (
          trimmedGroup.length === 0
          || trimmedGroup.length > MAX_GROUP_ID_CHARS
          || /[\u0000-\u001f\u007f]/.test(trimmedGroup)
        ) {
          rejectInvalid(res, `groupId must be a non-empty string of at most ${MAX_GROUP_ID_CHARS} characters`)
          return
        }
        groupId = trimmedGroup
      }
      const rawPreferCache = body['preferCache']
      if (rawPreferCache !== undefined && typeof rawPreferCache !== 'boolean') {
        rejectInvalid(res, 'preferCache must be a boolean when present')
        return
      }
      // 概览首屏可以先拿上一次成功结果：进页面 <10ms 画出四格，随后 fresh 重验（带 cacheAgeMs 的
      // 结果按 stale 渲染）。引擎未就绪时不读缓存，仍按原口径回 engine-not-implemented。
      if (rawPreferCache === true && resolveSyncV2Engine(env) !== undefined) {
        const cached = await readDiffCache(env.syncDir, cacheOptions)
        if (cached !== null) {
          writeJson(res, 200, available({ ...projectDiff(cached.entries), cacheAgeMs: cached.ageMs }))
          return
        }
      }
      // 旧 v1 无主 baseline + 当前远端还没有 v2 清单：不猜归属、不按 R-01 当「同目标被清空」，
      // 返回独立结构化失败，让界面引导用户显式重置本机旧基线。
      try {
        const ns = await readSyncV2Namespace({
          syncDir: env.syncDir,
          ...(env.credentials === undefined ? {} : { credentials: env.credentials }),
          ...(env.providerFactory === undefined ? {} : { providerFactory: env.providerFactory }),
          ...(env.gitExec === undefined ? {} : { exec: env.gitExec }),
        })
        const blocked = ns.views.some((v) => (channel === undefined || v.channel === channel)
          && v.baseline === 'unowned' && !v.initialized && v.mode !== 'unsupported' && v.mode !== 'error')
        if (blocked) {
          const out = failure('baseline-unowned', undefined, 'origin-unknown')
          writeJson(res, out.status, out.body)
          return
        }
      } catch { /* 探测失败走既有 data-plane 失败路径 */ }
      const fingerprint = await diffCacheFingerprint(env.syncDir, cacheOptions)
      const answer = await runWithSyncChannel(channel, () => runDataPlane(env, {
        timeoutMs: PROVIDER_READ_TIMEOUT_MS,
        timeoutMessage: PROVIDER_TIMEOUT_MESSAGE,
        call: async (port) => projectDiff(await port.previewDiff(groupId)),
      }))
      if (answer.body.available) {
        await writeDiffCache(env.syncDir, fingerprint, answer.body.data.entries).catch(() => undefined)
      }
      writeJson(res, answer.status, answer.body)
    }),

    /* ------------------------------------------------ 4. 设备列表 */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/devices', methods: ['GET'] }, async (_req, res) => {
      const state = await probeOrFail(res, env)
      if (state === undefined) return
      const answer = await runDataPlane(env, {
        timeoutMs: DATA_READ_TIMEOUT_MS,
        state,
        call: async (port) => projectDevices(await port.listDevices()),
      })
      writeJson(res, answer.status, answer.body)
    }),

    /* ------------------------------------------------ 5. 历史恢复（写） */
    /**
     * 写盘 → 必过写入门。**调用引擎时不设宿主超时**：写超时只放弃等待，引擎还在写，
     * 之后读到的是一半状态（AGENTS.md ADV-2 同一条教训）。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/restore', methods: ['POST'] }, async (req, res) => {
      const engine = resolveSyncV2Engine(env)
      await withMutationGate('sync-v2-restore', async (gatedReq, gatedRes) => {
        const body = await requireJsonObject(gatedReq)
        const targetPath = body['path']
        const hash = body['hash']
        if (!isObjectPath(targetPath) || !resolveObjectPath(targetPath).ok) {
          rejectInvalid(gatedRes, 'path must be a normalized path relative to DSH_HOME')
          return
        }
        if (!isContentHash(hash)) {
          rejectInvalid(gatedRes, 'hash must match sha256:<64 hex>')
          return
        }
        const rawExpected = body['expectedCurrentHash']
        let expected: { readonly current: ContentHash | null } | undefined
        if (rawExpected !== undefined) {
          if (rawExpected !== null && !isContentHash(rawExpected)) {
            rejectInvalid(gatedRes, 'expectedCurrentHash must be null or match sha256:<64 hex>')
            return
          }
          expected = { current: rawExpected }
        }
        const rawSnapshotId = body['snapshotId']
        let snapshotId: string | undefined
        if (rawSnapshotId !== undefined) {
          if (!isRestoreSnapshotId(rawSnapshotId)) {
            rejectInvalid(gatedRes, 'snapshotId must be a v2git: or v2hist: version')
            return
          }
          snapshotId = rawSnapshotId
        }
        const parsedChannel = parseOptionalChannel(body['channel'])
        if (!parsedChannel.ok) {
          rejectInvalid(gatedRes, INVALID_CHANNEL_MESSAGE)
          return
        }
        const channel = parsedChannel.channel
        if (engine === undefined) {
          const out = failure('engine-not-implemented')
          writeJson(gatedRes, out.status, out.body)
          return
        }
        try {
          const result = await runWithSyncChannel(channel, () => snapshotId !== undefined
            ? (expected === undefined
                ? engine.restoreVersion(targetPath, hash, undefined, snapshotId)
                : engine.restoreVersion(targetPath, hash, expected, snapshotId))
            : (expected === undefined
                ? engine.restoreVersion(targetPath, hash)
                : engine.restoreVersion(targetPath, hash, expected)))
          writeJson(gatedRes, 200, available(projectRestoreResult(result)))
        } catch (error) {
          if (error instanceof SyncV2NotFoundError) {
            const out = failure('not-found')
            writeJson(gatedRes, out.status, out.body)
            return
          }
          const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
          if (code === 'restore-precondition-failed' || code === 'version-precondition-failed') {
            writeJson(gatedRes, 409, unavailable('invalid-request', { detail: 'precondition-failed' }))
            return
          }
          const reason = reasonFromError(error)
          const out = failure(reason, undefined, composeEngineDetail(error))
          writeJson(gatedRes, out.status, out.body)
        }
      }, { journaled: engine !== undefined })(req, res)
    }),

    /* ------------------------------------------ 5b. 批量历史恢复（D6-B） */
    /**
     * `POST { snapshotId, items: [{ path, hash, expectedCurrentHash? }] }`。
     * 整个请求只过一次写门：先按所选版本清单校验全部条目（任一不匹配 → 整批 404 零写入），
     * 再逐项写入；某项失败只记该项，已成功项不回滚。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/restore-batch', methods: ['POST'] }, async (req, res) => {
      const engine = resolveSyncV2Engine(env)
      await withMutationGate('sync-v2-restore', async (gatedReq, gatedRes) => {
        const body = await requireJsonObject(gatedReq)
        const snapshotId = body['snapshotId']
        if (!isRestoreSnapshotId(snapshotId)) {
          rejectInvalid(gatedRes, 'snapshotId must be a v2git: or v2hist: version')
          return
        }
        const rawItems = body['items']
        if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > MAX_RESTORE_BATCH_ITEMS) {
          rejectInvalid(gatedRes, `items must be an array of 1..${MAX_RESTORE_BATCH_ITEMS} items`)
          return
        }
        const parsedChannel = parseOptionalChannel(body['channel'])
        if (!parsedChannel.ok) {
          rejectInvalid(gatedRes, INVALID_CHANNEL_MESSAGE)
          return
        }
        const channel = parsedChannel.channel
        const seen = new Set<string>()
        const items: Array<{ path: ObjectPath; hash: ContentHash; expectedCurrentHash?: ContentHash | null }> = []
        for (const raw of rawItems) {
          if (typeof raw !== 'object' || raw === null) {
            rejectInvalid(gatedRes, 'items entries must be objects')
            return
          }
          const rec = raw as Record<string, unknown>
          const pathValue = rec['path']
          const hashValue = rec['hash']
          if (!isObjectPath(pathValue) || !resolveObjectPath(pathValue).ok) {
            rejectInvalid(gatedRes, 'item path must be a normalized path relative to DSH_HOME')
            return
          }
          if (!isContentHash(hashValue)) {
            rejectInvalid(gatedRes, 'item hash must match sha256:<64 hex>')
            return
          }
          if (seen.has(pathValue)) {
            rejectInvalid(gatedRes, 'duplicate item path')
            return
          }
          seen.add(pathValue)
          const rawExpected = rec['expectedCurrentHash']
          let expectedCurrentHash: ContentHash | null | undefined
          if (rawExpected !== undefined) {
            if (rawExpected !== null && !isContentHash(rawExpected)) {
              rejectInvalid(gatedRes, 'item expectedCurrentHash must be null or match sha256:<64 hex>')
              return
            }
            expectedCurrentHash = rawExpected
          }
          items.push({
            path: pathValue,
            hash: hashValue,
            ...(expectedCurrentHash === undefined ? {} : { expectedCurrentHash }),
          })
        }
        if (engine === undefined || typeof engine.restoreVersions !== 'function') {
          const out = failure('engine-not-implemented')
          writeJson(gatedRes, out.status, out.body)
          return
        }
        try {
          const result = await runWithSyncChannel(channel, () => engine.restoreVersions!(
            { snapshotId, items },
            (item, done, total) => {
              updateCurrentOperation(env.runs, {
                item: done,
                itemTotal: total,
                detail: item.action === 'failed' ? 'restore-failed' : item.action,
              })
            },
          ))
          writeJson(gatedRes, 200, available(result))
        } catch (error) {
          if (error instanceof SyncV2NotFoundError) {
            const out = failure('not-found')
            writeJson(gatedRes, out.status, out.body)
            return
          }
          const answer = failure(reasonFromError(error), undefined, composeEngineDetail(error))
          writeJson(gatedRes, answer.status, answer.body)
        }
      }, { journaled: engine !== undefined })(req, res)
    }),

    /* ------------------------------------------ 5c. 安全副本生命周期（D3-A） */
    /**
     * `GET`：列出保留中的恢复前安全副本（含退回 planId；不返回字节）。
     * `POST { action:'apply', token, planId }`：按当前盘面重算 planId 后退回一份安全副本（写门）。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/restore-copies', methods: ['GET', 'POST'] }, async (req, res) => {
      if (req.method === 'GET') {
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          call: async (engine) => {
            if (typeof engine.listRestoreCopies !== 'function') {
              throw Object.assign(new Error('restore-copies-not-wired'), { code: 'capability-missing' })
            }
            return { copies: await engine.listRestoreCopies() }
          },
        })
        writeJson(res, answer.status, answer.body)
        return
      }
      const engine = resolveSyncV2Engine(env)
      await withMutationGate('sync-v2-restore-copy', async (gatedReq, gatedRes) => {
        const body = await requireJsonObject(gatedReq)
        const action = body['action']
        if (action !== 'apply') {
          rejectInvalid(gatedRes, 'action must be apply')
          return
        }
        const token = body['token']
        if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) {
          rejectInvalid(gatedRes, 'token must be 32 hex characters')
          return
        }
        const planId = body['planId']
        if (typeof planId !== 'string' || !/^[0-9a-f]{64}$/.test(planId)) {
          rejectInvalid(gatedRes, 'planId must be 64 hex characters')
          return
        }
        if (engine === undefined || typeof engine.applyRestoreCopy !== 'function') {
          const out = failure('engine-not-implemented')
          writeJson(gatedRes, out.status, out.body)
          return
        }
        try {
          const result = await engine.applyRestoreCopy(token, planId)
          writeJson(gatedRes, 200, available(result))
        } catch (error) {
          if (error instanceof SyncV2NotFoundError) {
            const out = failure('not-found')
            writeJson(gatedRes, out.status, out.body)
            return
          }
          const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
          if (code === 'restore-copy-plan-changed' || code === 'restore-precondition-failed' || code === 'version-precondition-failed') {
            writeJson(gatedRes, 409, unavailable('invalid-request', { detail: 'plan-changed' }))
            return
          }
          const answer = failure(reasonFromError(error), undefined, composeEngineDetail(error))
          writeJson(gatedRes, answer.status, answer.body)
        }
      }, { journaled: engine !== undefined })(req, res)
    }),

    /* ------------------------------------------------ 6. 冲突列表 / 三方预览 / 三段式裁决 */
    /**
     * - 缺省或 `action === 'preview'`：只读查询单路径三方冲突（含 `planId`），不过写入门；
     * - `action === 'list'`：只读列出所有未裁决冲突摘要（含各自 `planId`），不过写入门；
     * - `action === 'resolve'`：三段式裁决（`path` + `choice` + `planId`），必过写入门，
     *   盘面变化或前置条件不满足返 HTTP 409 (`plan-changed`)。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/conflict', methods: ['POST'] }, async (req, res) => {
      const body = await requireJsonObject(req)
      const rawAction = body['action']
      if (
        rawAction !== undefined
        && rawAction !== 'preview'
        && rawAction !== 'list'
        && rawAction !== 'resolve'
        && rawAction !== 'resolve-batch'
      ) {
        rejectInvalid(res, 'action must be list, preview, resolve, or resolve-batch')
        return
      }
      const action = rawAction ?? 'preview'
      if (action === 'list') {
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          call: async (port) => {
            if (typeof port.listConflicts !== 'function') {
              throw Object.assign(new Error('conflict-list-not-wired'), { code: 'capability-missing' })
            }
            const conflicts = await port.listConflicts()
            return { conflicts: [...conflicts] }
          },
        })
        writeJson(res, answer.status, answer.body)
        return
      }
      if (action === 'resolve-batch') {
        const batchChoice = body['choice']
        if (batchChoice !== 'keep-local' && batchChoice !== 'use-remote') {
          rejectInvalid(res, 'choice must be keep-local or use-remote')
          return
        }
        const rawItems = body['items']
        if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > SYNC_V2_CONFLICT_BATCH_MAX_ITEMS) {
          rejectInvalid(res, `items must be an array of 1..${SYNC_V2_CONFLICT_BATCH_MAX_ITEMS} items`)
          return
        }
        const items: Array<{ path: ObjectPath; planId: string }> = []
        const seenPaths = new Set<string>()
        for (const raw of rawItems) {
          if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
            rejectInvalid(res, 'items must contain objects with path and planId')
            return
          }
          const item = raw as Record<string, unknown>
          const itemPath = item['path']
          const itemPlanId = item['planId']
          if (!isObjectPath(itemPath) || !resolveObjectPath(itemPath).ok) {
            rejectInvalid(res, 'item.path must be a normalized path relative to DSH_HOME')
            return
          }
          if (!isNonEmptyText(itemPlanId)) {
            rejectInvalid(res, 'item.planId is required')
            return
          }
          if (seenPaths.has(itemPath)) {
            rejectInvalid(res, 'items must not contain duplicate paths')
            return
          }
          seenPaths.add(itemPath)
          items.push({ path: itemPath, planId: itemPlanId.trim() })
        }
        const engine = resolveSyncV2Engine(env)
        await withMutationGate('sync-v2-conflict-resolve-batch', async (_gatedReq, gatedRes) => {
          if (engine === undefined || typeof engine.resolveConflicts !== 'function') {
            const out = failure('engine-not-implemented', undefined, 'conflict-resolve-batch-not-wired')
            writeJson(gatedRes, out.status, out.body)
            return
          }
          try {
            const result = await engine.resolveConflicts({ items, choice: batchChoice })
            writeJson(gatedRes, 200, available(result))
          } catch (error) {
            if (error instanceof SyncV2NotFoundError) {
              const out = failure('not-found', undefined, 'conflict-not-found')
              writeJson(gatedRes, out.status, out.body)
              return
            }
            const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
            if (code === 'conflict-plan-changed' || code === 'conflict-precondition-failed') {
              writeJson(gatedRes, 409, unavailable('invalid-request', { detail: 'plan-changed' }))
              return
            }
            if (code === 'conflict-choice-invalid') {
              writeJson(gatedRes, 400, unavailable('invalid-request', { detail: composeEngineDetail(error) }))
              return
            }
            const reason = reasonFromError(error)
            const out = failure(reason, undefined, composeEngineDetail(error))
            writeJson(gatedRes, out.status, out.body)
          }
        }, { journaled: engine !== undefined && typeof engine.resolveConflicts === 'function' })(req, res)
        return
      }
      const targetPath = body['path']
      if (!isObjectPath(targetPath)) {
        rejectInvalid(res, 'path must be a normalized path relative to DSH_HOME')
        return
      }
      if (action === 'preview') {
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          call: async (port) => projectConflictTriple(await port.conflictTriple(targetPath)),
        })
        writeJson(res, answer.status, answer.body)
        return
      }

      const choice = body['choice']
      if (choice !== 'keep-local' && choice !== 'use-remote' && choice !== 'delete') {
        rejectInvalid(res, 'choice must be keep-local, use-remote, or delete')
        return
      }
      const planId = body['planId']
      if (!isNonEmptyText(planId)) {
        rejectInvalid(res, 'planId is required when action is resolve')
        return
      }
      const engine = resolveSyncV2Engine(env)
      await withMutationGate('sync-v2-conflict-resolve', async (_gatedReq, gatedRes) => {
        if (engine === undefined || typeof engine.resolveConflict !== 'function') {
          const out = failure('engine-not-implemented', undefined, 'conflict-resolve-not-wired')
          writeJson(gatedRes, out.status, out.body)
          return
        }
        try {
          const result = await engine.resolveConflict({
            path: targetPath,
            choice,
            planId: planId.trim(),
          })
          writeJson(gatedRes, 200, available(result))
        } catch (error) {
          if (error instanceof SyncV2NotFoundError) {
            const out = failure('not-found', undefined, 'conflict-not-found')
            writeJson(gatedRes, out.status, out.body)
            return
          }
          const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
          if (code === 'conflict-plan-changed' || code === 'conflict-precondition-failed') {
            writeJson(gatedRes, 409, unavailable('invalid-request', { detail: 'plan-changed' }))
            return
          }
          if (code === 'conflict-choice-invalid') {
            writeJson(gatedRes, 400, unavailable('invalid-request', { detail: composeEngineDetail(error) }))
            return
          }
          const reason = reasonFromError(error)
          const out = failure(reason, undefined, composeEngineDetail(error))
          writeJson(gatedRes, out.status, out.body)
        }
      }, { journaled: engine !== undefined && typeof engine.resolveConflict === 'function' })(req, res)
    }),

    /* ------------------------------------------------ 7. 撤销列表、详情、差异、预览与三段式执行 */
    /**
     * - `action === 'list'`：只读列出已提交（含 `.done`）的可撤销事务摘要（cursor 分页 + 搜索/筛选），不过写入门；
     * - `action === 'detail'`：只读逐路径动作与当前撤销判定，不过写入门；
     * - `action === 'diff'`：只读单个事务内路径的 before→after 有界差异，不过写入门；
     * - 缺省或 `action === 'preview'`：只算不做，产出带 `planId` 的 `SyncV2UndoView`，不过写入门；
     * - `action === 'apply'`：必带 `planId`，过写入门并在锁内重算比对；盘面变更返 HTTP 409 (`plan-changed`)。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/undo', methods: ['POST'] }, async (req, res) => {
      const body = await requireJsonObject(req)
      const rawAction = body['action']
      if (
        rawAction !== undefined
        && rawAction !== 'preview'
        && rawAction !== 'apply'
        && rawAction !== 'list'
        && rawAction !== 'detail'
        && rawAction !== 'diff'
      ) {
        rejectInvalid(res, 'action must be list, detail, diff, preview, or apply')
        return
      }
      const action = rawAction ?? 'preview'
      if (action === 'list') {
        const rawLimit = body['limit']
        let limit: number | undefined
        if (rawLimit !== undefined) {
          if (typeof rawLimit !== 'number' || !Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
            rejectInvalid(res, 'limit must be an integer between 1 and 50')
            return
          }
          limit = rawLimit
        }
        const rawCursor = body['cursor']
        let cursor: string | undefined
        if (rawCursor !== undefined) {
          if (typeof rawCursor !== 'string' || rawCursor.length > 160 || decodeUndoTxCursor(rawCursor) === null) {
            rejectInvalid(res, 'cursor is invalid')
            return
          }
          cursor = rawCursor
        }
        const rawQuery = body['query']
        let query: string | undefined
        if (rawQuery !== undefined) {
          if (typeof rawQuery !== 'string' || rawQuery.length > 256) {
            rejectInvalid(res, 'query must be a string up to 256 characters')
            return
          }
          const trimmed = rawQuery.trim()
          if (trimmed !== '') query = trimmed
        }
        const rawSource = body['source']
        let source: 'local' | 'remote' | 'merge' | 'delete' | undefined
        if (rawSource !== undefined) {
          if (rawSource !== 'local' && rawSource !== 'remote' && rawSource !== 'merge' && rawSource !== 'delete') {
            rejectInvalid(res, 'source must be local, remote, merge, or delete')
            return
          }
          source = rawSource
        }
        const rawSectionId = body['sectionId']
        let sectionId: SectionId | undefined
        if (rawSectionId !== undefined) {
          if (!isSectionId(rawSectionId)) {
            rejectInvalid(res, 'sectionId is invalid')
            return
          }
          sectionId = rawSectionId
        }
        const rawSince = body['since']
        let since: string | undefined
        if (rawSince !== undefined) {
          if (typeof rawSince !== 'string' || rawSince.length > 64 || Number.isNaN(Date.parse(rawSince))) {
            rejectInvalid(res, 'since must be a valid ISO date string')
            return
          }
          since = rawSince
        }
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          call: async (port) => {
            if (typeof port.listUndoTxs !== 'function') {
              throw Object.assign(new Error('undo-list-not-wired'), { code: 'capability-missing' })
            }
            const page = await port.listUndoTxs({
              ...(limit === undefined ? {} : { limit }),
              ...(cursor === undefined ? {} : { cursor }),
              ...(query === undefined ? {} : { query }),
              ...(source === undefined ? {} : { source }),
              ...(sectionId === undefined ? {} : { sectionId }),
              ...(since === undefined ? {} : { since }),
            })
            return {
              txs: page.txs.map((tx) => ({
                txId: tx.txId,
                at: tx.at,
                sectionId: tx.sectionId,
                objectCount: tx.objectCount,
                sourceCounts: tx.sourceCounts,
                paths: [...tx.paths],
              })),
              nextCursor: page.nextCursor,
            }
          },
        })
        writeJson(res, answer.status, answer.body)
        return
      }
      const txId = body['txId']
      if (!isNonEmptyText(txId)) {
        rejectInvalid(res, 'txId is required')
        return
      }
      if (action === 'detail' || action === 'diff') {
        const targetPath = body['path']
        if (action === 'diff' && !isObjectPath(targetPath)) {
          rejectInvalid(res, 'path must be a normalized path relative to DSH_HOME')
          return
        }
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          call: async (port) => {
            if (action === 'detail') {
              if (typeof port.undoDetail !== 'function') {
                throw Object.assign(new Error('undo-detail-not-wired'), { code: 'capability-missing' })
              }
              return await port.undoDetail(txId.trim())
            }
            if (typeof port.undoDiff !== 'function') {
              throw Object.assign(new Error('undo-diff-not-wired'), { code: 'capability-missing' })
            }
            return await port.undoDiff(txId.trim(), targetPath as ObjectPath)
          },
        })
        writeJson(res, answer.status, answer.body)
        return
      }
      if (action === 'preview') {
        const answer = await runDataPlane(env, {
          timeoutMs: DATA_READ_TIMEOUT_MS,
          call: async (port) => projectUndoPlan(await port.planUndo(txId.trim())),
        })
        writeJson(res, answer.status, answer.body)
        return
      }

      const planId = body['planId']
      if (!isNonEmptyText(planId)) {
        rejectInvalid(res, 'planId is required when action is apply')
        return
      }
      const engine = resolveSyncV2Engine(env)
      await withMutationGate('sync-v2-undo-apply', async (_gatedReq, gatedRes) => {
        if (engine === undefined || typeof engine.applyUndo !== 'function') {
          const out = failure('engine-not-implemented', undefined, 'undo-apply-not-wired')
          writeJson(gatedRes, out.status, out.body)
          return
        }
        try {
          const result = await engine.applyUndo(txId.trim(), planId.trim())
          // #W160 M1：`failed[].reason` 是错误出口；端口已做一次形状门，这里对伪造/注入的
          // 引擎结果再做同一道严格门（任意位置路径样式 → `error`），响应全文不带绝对路径/原文。
          const sanitized = {
            ...result,
            failed: result.failed.map((entry) => ({
              path: entry.path,
              reason: sanitizeFailureSummary(entry.reason),
            })),
          }
          writeJson(gatedRes, 200, available(projectUndoApplyResult(sanitized)))
        } catch (error) {
          if (error instanceof SyncV2NotFoundError) {
            const out = failure('not-found')
            writeJson(gatedRes, out.status, out.body)
            return
          }
          const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
          if (code === 'undo-plan-changed') {
            writeJson(gatedRes, 409, unavailable('invalid-request', { detail: 'plan-changed' }))
            return
          }
          const reason = reasonFromError(error)
          const out = failure(reason, undefined, composeEngineDetail(error))
          writeJson(gatedRes, out.status, out.body)
        }
      }, { journaled: engine !== undefined && typeof engine.applyUndo === 'function' })(req, res)
    }),

    /* ------------------------------------------------ 8. 入队 / 跑一轮（写） */
    /**
     * `POST { action: 'enqueue' | 'run', sections: SectionId[], maxTasks?: number }`
     *
     * 为什么需要它：任务面板的取消 / 暂停 / 恢复此前恒 404 —— 因为**没有任何一处往队列里放任务**，
     * 队列永远是空的。这条端点只补「存在 + 可显式触发」，**不改同步主按钮走向**（v1 仍是默认路径）。
     *
     * 口径：
     * - 必过写入门：`run` 会真的读写用户配置，不能和只读端点共用一个入口；
     * - `sections` 空或缺省一律 400，**不猜「全部」**（猜了就是替用户决定动哪些分区）；
     * - 宿主未接线 → 501 `engine-not-implemented`（与其它端点同一档，不假装排队成功）；
     * - 已有轮在跑 → 200 + `busy: true` + `report: null`（并发不是错误，见 `host-run.ts`）。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/run', methods: ['POST'] }, async (req, res) => {
      const host = resolveSyncV2RunHost(env)
      // 用户在后台自动同步轮次在跑时点「合并/推送」：先等那一轮自然结束（不抢锁、不丢用户点击），
      // 再走自己的写入门与一轮执行；否则会立即返回 busy，界面看起来「没有任何 v2 在跑」。
      if (host?.isRunning?.() === true && typeof host.waitForIdle === 'function') {
        try {
          await withTimeout(host.waitForIdle(), 120_000, 'sync-v2-run-wait-idle-timeout')
        } catch {
          // 等不到就让下面的 normal path 回 busy（绝不在这里伪造成功）。
        }
      }
      const state = await probeOrFail(res, env)
      if (state === undefined) return

      await withMutationGate('sync-v2-run', async (gatedReq, gatedRes) => {
        const body = await requireJsonObject(gatedReq)
        const parsedChannel = parseOptionalChannel(body['channel'])
        if (!parsedChannel.ok) {
          rejectInvalid(gatedRes, INVALID_CHANNEL_MESSAGE, state)
          return
        }
        const channel = parsedChannel.channel
        const action = body['action']
        if (action !== 'enqueue' && action !== 'run') {
          rejectInvalid(gatedRes, `unsupported run action: ${echoToken(action)}`, state)
          return
        }

        const rawSections = body['sections']
        if (!Array.isArray(rawSections) || rawSections.length === 0) {
          rejectInvalid(gatedRes, 'sections must be a non-empty array of section ids', state)
          return
        }
        const sections: string[] = []
        const seenSections = new Set<string>()
        for (const raw of rawSections) {
          if (!isNonEmptyText(raw)) {
            rejectInvalid(gatedRes, 'every section id must be a non-empty string', state)
            return
          }
          const trimmed = raw.trim()
          // T7/S-31：重复 section（含 trim 后相同）明确 400，绝不静默去重让语义漂移。
          if (seenSections.has(trimmed)) {
            rejectInvalid(gatedRes, `duplicate section id: ${echoToken(trimmed)}`, state)
            return
          }
          // P1-06：校验 SectionId 合法性并禁止 syncOptIn === 'off' 的非 portable 分区绕过同步红线。
          if (!isSectionId(trimmed)) {
            rejectInvalid(gatedRes, `unknown section id: ${echoToken(trimmed)}`, state)
            return
          }
          const meta = SECTION_REGISTRY[trimmed]
          if (meta.portability !== 'portable' && meta.syncOptIn === 'off') {
            rejectInvalid(gatedRes, `section not allowed in sync: ${echoToken(trimmed)}`, state)
            return
          }
          seenSections.add(trimmed)
          sections.push(trimmed)
        }

        const rawDirection = body['direction']
        let direction: 'pull' | 'push' | 'bidirectional' | undefined
        if (rawDirection !== undefined) {
          if (rawDirection !== 'pull' && rawDirection !== 'push' && rawDirection !== 'bidirectional') {
            rejectInvalid(gatedRes, `unsupported run direction: ${echoToken(rawDirection)}`, state)
            return
          }
          direction = rawDirection
        }

        const rawMaxTasks = body['maxTasks']
        if (
          rawMaxTasks !== undefined
          && (
            typeof rawMaxTasks !== 'number'
            || !Number.isInteger(rawMaxTasks)
            || rawMaxTasks < 1
            || rawMaxTasks > MAX_RUN_TASKS
          )
        ) {
          rejectInvalid(gatedRes, `maxTasks must be an integer between 1 and ${MAX_RUN_TASKS} when present`, state)
          return
        }

        if (host === undefined) {
          const answer = failure('engine-not-implemented', state, 'sync-v2-run-host-not-wired')
          writeJson(gatedRes, answer.status, answer.body)
          return
        }

        try {
          // 已有轮次在跑：直接回 busy，绝不再入队（否则这些任务挂着本轮没跑，下一轮会被顺带消费）。
          if (action === 'run' && host.isRunning?.() === true) {
            writeJson(gatedRes, 200, available({ enqueued: [], busy: true, report: null }, state))
            return
          }
          // 这个端点是**用户点出来的**（POST /run）：档位必须是 manual。
          // 不传的话任务 payload 没有 trigger ⇒ 引擎按 `timer`（自动档）处理 ⇒ 用户勾的
          // sessions / workspaces / pluginData 在载荷里被剥掉，而界面看不出原因。
          const enqueued = await host.enqueue({
            sections,
            trigger: 'manual',
            ...(direction === undefined ? {} : { direction }),
            ...(channel === undefined ? {} : { channel }),
          })
          const taskIds = enqueued.map((task) => task.id)
          if (action === 'enqueue') {
            writeJson(gatedRes, 200, available({ enqueued: taskIds, busy: false, report: null }, state))
            return
          }
          const runMaxTasks = rawMaxTasks ?? (sections.length > 10 ? Math.min(sections.length, 64) : undefined)
          const outcome = await host.runOnce({
            ...(runMaxTasks === undefined ? {} : { maxTasks: runMaxTasks }),
            ...(channel === undefined ? {} : { channel }),
          })
          if (outcome.kind === 'ran' && env.runs !== undefined) {
            const runId = currentOperationRunId()
            if (runId !== undefined) {
              const report = outcome.report
              const hasFailed = report.failed > 0 || report.retried > 0
              const failedSections = report.failedSections === undefined ? [] : [...report.failedSections]
              const conflictCount = hasFailed ? await countOpenConflicts(env.syncDir) : undefined
              const syncOutcome = {
                failedSections,
                ...(conflictCount === undefined ? {} : { conflictCount }),
              }
              // 有失败/重试时主动落 failed 并带真实结果；trackOperation 看到 run 已不是 running 就不会再用 { op } 覆写。
              // 成功轮交给 trackOperation 正常 finish，不额外改写既有结果形状。
              if (hasFailed) env.runs.fail(runId, 'sync-v2-run-failed', { syncOutcome })
            }
          }
          writeJson(
            gatedRes,
            200,
            available(
              {
                enqueued: taskIds,
                busy: outcome.kind === 'busy',
                report: outcome.kind === 'ran' ? outcome.report : null,
              },
              state,
            ),
          )
        } catch (error) {
          const answer = failure(reasonFromError(error), state, runFailureDetail(error))
          writeJson(gatedRes, answer.status, answer.body)
        }
      }, { journaled: host !== undefined })(req, res)
    }),
    /* ------------------------------------------ 9. 快照对象清单（只读：恢复的数据源） */
    /**
     * `GET ?snapshotId=<快照目录名>` —— 一份历史快照里的对象（`path` → `hash`）。
     *
     * 为什么必须有它：`POST /sync/v2/restore` 的入参是 `(path, hash)`，但界面此前拿不到
     * 任何可恢复对象的清单 —— 引擎能恢复，却没人知道能恢复什么。「挑对象逐个恢复」那层
     * 设计的数据源就是这条；**没有它，那层设计是空的**。
     *
     * 口径（每条都能被代码逐条证明）：
     * - `snapshotId` = `<snapshotsDir>` 下的目录名（与 v1 `POST /restore` 的
     *   `join(snapshotsDir, snapshotId)` 同一约定）⇒ 必须先过目录名形状校验，否则 `../`
     *   会把「列一份快照」变成「读任意目录」；
     * - 只读、无写门：不碰 ROOT、不留审计条目；
     * - 失败**不是**空数组，而是八种机器码之一（同步根不在 / 快照不在 / manifest 损坏 /
     *   外来代际 / 加密无密码 / 读不出 / 摘要缺失 / id 形状非法）。加密快照**绝不**假装
     *   「里面没有对象」—— 「读不出」与「确知为空」是两句话（`availability.ts` 铁律）。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/snapshot-objects', methods: ['GET'] }, async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const parsedChannel = parseOptionalChannel(url.searchParams.get('channel') ?? undefined)
      if (!parsedChannel.ok) {
        rejectInvalid(res, INVALID_CHANNEL_MESSAGE)
        return
      }
      const channel = parsedChannel.channel
      const rawId = url.searchParams.get('snapshotId')
      if (rawId === null || rawId.trim() === '') {
        rejectInvalid(res, 'snapshotId is required')
        return
      }
      const snapshotId = rawId.trim()
      const timelineCreds: HostCredentialPort = env.credentials ?? { resolve: async () => undefined }
      try {
        const read = await runWithSyncChannel(channel, () => withTimeout(
          isRemoteV2VersionId(snapshotId)
            ? readHostRemoteV2VersionObjects({
                syncDir: env.syncDir,
                credentials: timelineCreds,
                snapshotId,
              })
            : listSnapshotObjects({
                syncDir: env.syncDir,
                ...(env.snapshotsDir === undefined ? {} : { snapshotsDir: env.snapshotsDir }),
                snapshotId,
              }),
          DATA_READ_TIMEOUT_MS,
          DATA_TIMEOUT_MESSAGE,
        ))
        if (read.kind === 'ok') {
          writeJson(res, 200, available(read.data))
          return
        }
        const safeDetail = safeSnapshotDetail(read.detail)
        const answer = failure(
          SNAPSHOT_OBJECTS_FAILURE_REASONS[read.code],
          undefined,
          safeDetail === undefined ? read.code : `${read.code}: ${safeDetail}`,
        )
        writeJson(res, answer.status, answer.body)
      } catch (error) {
        const answer = failure(reasonFromError(error), undefined, (describeUnreadableDetail(error) ?? undefined))
        writeJson(res, answer.status, answer.body)
      }
    }),
    /* ------------------------------------------ 11. v2 远端多版本时间线（Phase 5） */
    /** 只读列出当前通道的 Sync v2 远端版本时间线（最新在前），供「回到某一版」选择历史版本。 */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/versions', methods: ['GET'] }, async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const rawLimit = url.searchParams.get('limit')
      let parsedLimit: number | undefined
      if (rawLimit !== null) {
        const parsed = parseBoundedInt(rawLimit, 1, MAX_VERSIONS_LIMIT)
        if (parsed === null) {
          rejectInvalid(res, `limit must be an integer between 1 and ${MAX_VERSIONS_LIMIT}`)
          return
        }
        parsedLimit = parsed
      }
      const rawFetch = url.searchParams.get('fetch')
      if (rawFetch !== null && rawFetch !== '0' && rawFetch !== '1') {
        rejectInvalid(res, 'fetch must be 0 or 1 when present')
        return
      }
      const parsedChannel = parseOptionalChannel(url.searchParams.get('channel') ?? undefined)
      if (!parsedChannel.ok) {
        rejectInvalid(res, INVALID_CHANNEL_MESSAGE)
        return
      }
      const channel = parsedChannel.channel
      const fetchRemote = rawFetch !== '0'
      const timelineCreds: HostCredentialPort = env.credentials ?? { resolve: async () => undefined }
      try {
        const result = await runWithSyncChannel(channel, () => withTimeout(
          listHostRemoteV2Timeline({
            syncDir: env.syncDir,
            credentials: timelineCreds,
            ...(parsedLimit === undefined ? {} : { limit: parsedLimit }),
            fetchRemote,
          }),
          PROVIDER_READ_TIMEOUT_MS,
          PROVIDER_TIMEOUT_MESSAGE,
        ))
        if (result.kind === 'unsupported') {
          const answer = failure('engine-not-implemented', undefined, result.reason)
          writeJson(res, answer.status, answer.body)
          return
        }
        writeJson(res, 200, available({ versions: result.versions }))
      } catch (error) {
        const answer = failure(reasonFromError(error), undefined, (describeUnreadableDetail(error) ?? undefined))
        writeJson(res, answer.status, answer.body)
      }
    }),
    /* ------------------------------------------ 12. 账本 + base-blobs 空间与手动清理 */
    /**
     * - `GET`：只读返回账本 / base-blobs 占用与当前清理计划摘要（含 planId），不写盘；
     * - `POST { action: 'preview' }`：只读重算保留策略清理计划并返回带 planId 的预览；
     * - `POST { action: 'apply', planId }`：过写入门并在锁内按当前盘面重算比对；
     *   过期回 409 `plan-changed`，blocked 回 409 `cleanup-blocked`，两种都零删除；
     * - `POST { action: 'wipe-preview' }`：只读整块 wipe 预览（ledger + base-blobs，独立 planId）；
     * - `POST { action: 'wipe-apply', planId }`：过写入门（`sync-v2-ledger-wipe`）门内重算比对后
     *   整块清空 ledger + base-blobs 内容；同样映射 `plan-changed` / `cleanup-blocked`。
     */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/ledger', methods: ['GET', 'POST'] }, async (req, res) => {
      if (req.method === 'GET') {
        try {
          const space = await withTimeout(
            readSyncV2LedgerSpace({ syncDir: env.syncDir }),
            DATA_READ_TIMEOUT_MS,
            DATA_TIMEOUT_MESSAGE,
          )
          writeJson(res, 200, available(space))
        } catch (error) {
          const out = failure(reasonFromError(error), undefined, composeEngineDetail(error))
          writeJson(res, out.status, out.body)
        }
        return
      }
      const body = await requireJsonObject(req)
      const rawAction = body['action']
      if (
        rawAction !== undefined
        && rawAction !== 'preview'
        && rawAction !== 'apply'
        && rawAction !== 'wipe-preview'
        && rawAction !== 'wipe-apply'
      ) {
        rejectInvalid(res, 'action must be preview, apply, wipe-preview, or wipe-apply')
        return
      }
      const action = rawAction ?? 'preview'
      if (action === 'preview' || action === 'wipe-preview') {
        try {
          const preview = action === 'preview'
            ? await withTimeout(
                previewSyncV2LedgerCleanup({ syncDir: env.syncDir }),
                DATA_READ_TIMEOUT_MS,
                DATA_TIMEOUT_MESSAGE,
              )
            : await withTimeout(
                previewSyncV2LedgerWipe({ syncDir: env.syncDir }),
                DATA_READ_TIMEOUT_MS,
                DATA_TIMEOUT_MESSAGE,
              )
          writeJson(res, 200, available(preview))
        } catch (error) {
          writeLedgerSpaceError(res, error)
        }
        return
      }
      const planId = body['planId']
      if (!isNonEmptyText(planId)) {
        rejectInvalid(res, `planId is required when action is ${action}`)
        return
      }
      const gateOp = action === 'wipe-apply' ? 'sync-v2-ledger-wipe' : 'sync-v2-ledger-cleanup'
      await withMutationGate(gateOp, async (_gatedReq, gatedRes) => {
        try {
          const result = action === 'wipe-apply'
            ? await applySyncV2LedgerWipe({ syncDir: env.syncDir, planId: planId.trim() })
            : await applySyncV2LedgerCleanup({ syncDir: env.syncDir, planId: planId.trim() })
          writeJson(gatedRes, 200, available(result))
        } catch (error) {
          writeLedgerSpaceError(gatedRes, error)
        }
      })(req, res)
    }),
    /* ------------------------------------------------ 命名空间视图与旧分支迁移（阶段 1） */
    endpoint({ path: '/api/dsh-config-manager/sync/v2/namespace', methods: ['GET', 'POST'] }, async (req, res) => {
      if (req.method === 'GET') {
        try {
          const result = await readSyncV2Namespace({
            syncDir: env.syncDir,
            ...(env.credentials === undefined ? {} : { credentials: env.credentials }),
            ...(env.providerFactory === undefined ? {} : { providerFactory: env.providerFactory }),
            ...(env.gitExec === undefined ? {} : { exec: env.gitExec }),
          })
          writeJson(res, 200, available(result))
        } catch (error) {
          const out = failure(reasonFromError(error))
          writeJson(res, out.status, out.body)
        }
        return
      }
      let body: Record<string, unknown>
      try {
        body = await requireJsonObject(req)
      } catch {
        rejectInvalid(res, 'request body must be a JSON object')
        return
      }
      const action = body['action']
      const knownActions = ['migrate-preview', 'migrate-apply', 'baseline-reset-preview', 'baseline-reset-apply']
      if (typeof action !== 'string' || !knownActions.includes(action)) {
        rejectInvalid(res, 'action must be migrate-preview, migrate-apply, baseline-reset-preview, or baseline-reset-apply')
        return
      }
      const rawChannel = body['channel']
      let channel: SyncV2NamespaceChannel | undefined
      if (rawChannel !== undefined) {
        if (rawChannel !== 'git' && rawChannel !== 'webdav' && rawChannel !== 's3' && rawChannel !== 'gist') {
          rejectInvalid(res, 'channel must be git, webdav, s3, or gist')
          return
        }
        channel = rawChannel
      }
      const mapError = (error: unknown, target: ServerResponse): void => {
        if (error instanceof SyncV2NamespaceError) {
          if (error.code === 'plan-changed') {
            writeJson(target, 409, unavailable('invalid-request', { detail: 'plan-changed' }))
            return
          }
          if (error.code === 'migration-blocked') {
            writeJson(target, 409, unavailable('state-unreadable', { detail: 'migration-blocked' }))
            return
          }
          if (error.code === 'unsupported' || error.code === 'unconfigured') {
            writeJson(target, 400, unavailable('invalid-request', { detail: error.code === 'unsupported' ? 'channel-unsupported' : 'channel-unconfigured' }))
            return
          }
          writeJson(target, 400, unavailable('invalid-request', { detail: error.detail ?? 'invalid-request' }))
          return
        }
        const out = failure(reasonFromError(error))
        writeJson(target, out.status, out.body)
      };
      if (action === 'migrate-preview' || action === 'baseline-reset-preview') {
        try {
          const baseOptions = {
            syncDir: env.syncDir,
            ...(channel === undefined ? {} : { channel }),
            ...(env.credentials === undefined ? {} : { credentials: env.credentials }),
            ...(env.providerFactory === undefined ? {} : { providerFactory: env.providerFactory }),
            ...(env.gitExec === undefined ? {} : { exec: env.gitExec }),
          }
          const preview = action === 'migrate-preview'
            ? await previewSyncV2NamespaceMigration(baseOptions)
            : await previewSyncV2BaselineReset(baseOptions)
          writeJson(res, 200, available(preview))
        } catch (error) {
          mapError(error, res)
        }
        return
      }
      const rawPlanId = body['planId']
      if (typeof rawPlanId !== 'string' || rawPlanId.trim() === '' || rawPlanId.length > 256) {
        rejectInvalid(res, 'planId is required')
        return
      }
      const planId = rawPlanId.trim()
      const gateOp = action === 'baseline-reset-apply' ? 'sync-v2-baseline-reset' : 'sync-v2-namespace-migrate'
      await withMutationGate(gateOp, async (_gatedReq, gatedRes) => {
        try {
          const baseOptions = {
            syncDir: env.syncDir,
            planId,
            ...(channel === undefined ? {} : { channel }),
            ...(env.credentials === undefined ? {} : { credentials: env.credentials }),
            ...(env.providerFactory === undefined ? {} : { providerFactory: env.providerFactory }),
            ...(env.gitExec === undefined ? {} : { exec: env.gitExec }),
          }
          if (action === 'baseline-reset-apply') {
            const result = await applySyncV2BaselineReset(baseOptions)
            resolveSyncV2RunHost(env)?.invalidateRuntime?.('baseline-reset')
            writeJson(gatedRes, 200, available(result))
          } else {
            const result = await applySyncV2NamespaceMigration(baseOptions)
            if (result.migrated) {
              resolveSyncV2RunHost(env)?.invalidateRuntime?.('namespace-migrated')
            }
            writeJson(gatedRes, 200, available(result))
          }
        } catch (error) {
          mapError(error, gatedRes)
        }
      })(req, res)
    }),
  ]
}

/**
 * 本组的路由声明（给 `src/routes/index.ts` 的 `buildRoutes` 用）。
 *
 * 接线已于 WS-G 收尾完成：`src/routes/index.ts` 里 `import { syncV2Routes }` 并
 * `...syncV2Routes(env),`（紧跟 `...syncRoutes(env),` 之后）。可达性由
 * `src/routes/sync-v2-wiring.test.ts` 逐条断言，不靠注释。
 *
 * 仍待队长裁决：`tests/route/route-fence.test.ts` 与 `tests/route/route-parity.test.ts`
 * 的硬编码计数（84 / 77）不在本组写作用域，加这 7 条后它们会报 91 / 84。
 */
export const SYNC_V2_ROUTE_PATHS: readonly string[] = [
  '/api/dsh-config-manager/sync/v2/tasks',
  '/api/dsh-config-manager/sync/v2/dashboard',
  '/api/dsh-config-manager/sync/v2/diff',
  '/api/dsh-config-manager/sync/v2/devices',
  '/api/dsh-config-manager/sync/v2/restore',
  '/api/dsh-config-manager/sync/v2/restore-batch',
  '/api/dsh-config-manager/sync/v2/restore-copies',
  '/api/dsh-config-manager/sync/v2/conflict',
  '/api/dsh-config-manager/sync/v2/undo',
  '/api/dsh-config-manager/sync/v2/run',
  '/api/dsh-config-manager/sync/v2/snapshot-objects',
  '/api/dsh-config-manager/sync/v2/versions',
  '/api/dsh-config-manager/sync/v2/ledger',
  '/api/dsh-config-manager/sync/v2/namespace',
]
