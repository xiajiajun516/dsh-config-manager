/**
 * 方案 A 的「一键同步」入口编排（宿主调用 + 结果归类）。
 *
 * 分工：**决策**是纯函数（merge-view.ts 的 `decideSyncEntry()`，判据在那里冻结）；
 * 本文件只负责「按需发**一次** /sync/merge-preview + 把结果归成三类」，让 SyncPanel 保持装配层。
 * 单独成文件的第二个理由：fail-safe 回退（无基准 / 请求失败 / ok=false 一律回老导入确认路径）
 * 是最需要单测的地方，而组件层在本仓库没有测试框架（见 AGENTS.md）。
 */
import { decideSyncEntry, hasMergeBaseline } from './merge-view.ts'
import type {
  MergePreviewResponse,
  SyncApi,
  SyncPushPayload,
  SyncV2PluginRemovalConflict,
  SyncV2PluginRemovalSkipped,
  SyncV2RunResponse,
} from './sync-api.ts'
import type { TranslateNS } from '../client-types.ts'
import type { SectionId } from '../../schema/types.ts'
import { unavailableReasonKey, unavailableReasonText } from './v2/v2-labels.ts'
export { unavailableReasonText }

export interface SmartSyncDeps {
  api: SyncApi
  /** /sync/status 的 hasBaseline；unknown = 缺省/旧宿主（一律按无基准走老路径） */
  hasBaseline: unknown
  /** 通道请求体（含 transport / 地址 / 凭据引用；与 push/pull 同源） */
  channelPayload: () => SyncPushPayload
  /** 解密密码（可选，仅内存） */
  decryptPassword?: string
}

/**
 * 分派结果：
 *  - 'fallback'：走老路径（`runSync()` 导入确认）。可能带 error（预览请求失败或宿主 ok=false）；
 *  - 'merge'   ：打开裁决视图，**复用本次 preview**（调用方不得再请求一次）；
 *  - 'upToDate'：全部 skip / 无分区 → 提示「已是最新」，零写入。
 */
export type SmartSyncOutcome =
  | { kind: 'merge'; preview: MergePreviewResponse }
  | { kind: 'upToDate' }
  | { kind: 'fallback'; error?: string }

/**
 * 解析本次一键同步该走哪条路。**无基准时不发任何请求**（行为与方案 A 之前逐字一致）。
 * 预览请求失败绝不抛：转成 'fallback' + error 文本，由调用方 toast 后继续走老路径。
 */
export async function resolveSmartSync(deps: SmartSyncDeps): Promise<SmartSyncOutcome> {
  // 判据与 decideSyncEntry 的第一条**同源**（hasMergeBaseline）；这里提前返回只是为了不发请求
  if (!hasMergeBaseline(deps.hasBaseline)) return { kind: 'fallback' }
  const password = deps.decryptPassword !== undefined && deps.decryptPassword !== ''
    ? { decryptPassword: deps.decryptPassword }
    : {}
  try {
    const preview = await deps.api.mergePreview({ ...deps.channelPayload(), ...password })
    const decision = decideSyncEntry(deps.hasBaseline, preview)
    if (decision === 'merge') return { kind: 'merge', preview }
    if (decision === 'upToDate') return { kind: 'upToDate' }
    // 远端无快照（reason='remote-empty'）：不是故障 —— 老路径的 /sync/sync 预览会给出「先推送」引导，
    // 这里再抛「预览失败」就会先红后蓝、自相矛盾（issue 116）。
    if (preview.reason === 'remote-empty') return { kind: 'fallback' }
    // ok === false：宿主明确说预览没产出（其它原因）→ 老路径 + 如实带出原因
    return { kind: 'fallback', ...(preview.message !== undefined ? { error: preview.message } : {}) }
  } catch (err) {
    return { kind: 'fallback', error: err instanceof Error ? err.message : String(err) }
  }
}

/* ------------------------------------------ 一键同步：v2 任务执行 + 结果归类 */

/**
 * 一次 v2 一键同步的**诚实结论**。UI 只按 `kind` 选文案，不自己解释计数。
 *
 * 为什么要分成这么多种而不是「成功 / 失败」两档：
 * - `rejected`（安全门整轮拒绝）与 `conflict`（对象级条件写冲突）对用户是两件事 ——
 *   前者**一个字节都没写**，后者**已经写进去的对象不会回滚**。混成「同步失败」就是在撒谎。
 * - `busy` 是正常结果（同一时刻只许一轮），不是错误，不能报红。
 * - `idle`（队列里没有可跑的任务）与 `succeeded` 也不同：一个没干活，一个干完了。
 */
export type SyncV2RunSummary =
  | { kind: 'empty-sections' }
  | { kind: 'not-wired' }
  | { kind: 'unavailable'; reason: string; detail?: string }
  | { kind: 'busy' }
  | { kind: 'idle' }
  | { kind: 'remote-missing' }
  | { kind: 'rejected'; failed: number }
  | { kind: 'conflict'; failed: number }
  /**
   * 用户在途点了「取消」（`report.stopped === 'aborted'`）。
   *
   * 与 `succeeded` 分开：取消时剩下的分区**没跑**，而已经写进去的对象**不会回滚** ——
   * 报成成功会让用户以为整轮都落地了；报成失败又会让用户以为出了故障。
   */
  | { kind: 'cancelled'; succeeded: number }
  | { kind: 'failed'; succeeded: number; failed: number; retried: number }
  | { kind: 'partial'; succeeded: number; failed: number; retried: number }
  | { kind: 'succeeded'; succeeded: number }

/** 归类的输入：数据面答案 + 本轮入队任务的 `error.kind`（拿不到就不给，绝不用猜的补）。 */
export interface SyncV2RunSignal {
  readonly available: boolean
  readonly reason?: string
  readonly detail?: string
  readonly data?: SyncV2RunResponse | null
  readonly taskErrorKinds?: readonly string[]
}

/** 安全门整轮拒绝时 runner 记的 `kind`（`verdictFailure` 在 outcomes 为空时的产物）。 */
const VERDICT_CONFLICT = 'verdict-conflict'

/**
 * 数据面答案 → 诚实结论。**纯函数**（无 IO、无 t），所以每条分支都能单测。
 *
 * 判定顺序是刻意的：先「说不出」再「没跑」，再看失败（冲突优先），最后才算成功 ——
 * 任何一步都不允许把「可能有失败」的轮次说成成功。
 */
export function summarizeSyncV2Run(signal: SyncV2RunSignal): SyncV2RunSummary {
  if (!signal.available) {
    return signal.reason === 'engine-not-implemented'
      ? { kind: 'not-wired' }
      : {
          kind: 'unavailable',
          reason: signal.reason ?? 'unknown',
          ...(signal.detail !== undefined && signal.detail !== '' ? { detail: signal.detail } : {}),
        }
  }
  const data = signal.data ?? null
  if (data === null) return { kind: 'unavailable', reason: 'no-data' }
  if (data.busy) return { kind: 'busy' }
  const report = data.report
  if (report === null) return { kind: 'unavailable', reason: 'no-report' }

  const kinds = signal.taskErrorKinds ?? []
  // 整轮拒绝：安全门在**执行任何单元之前**就返回，故「未写入任何内容」是可证的。
  if (kinds.some((kind) => kind === VERDICT_CONFLICT)) return { kind: 'rejected', failed: report.failed }

  if (report.failed > 0 || report.retried > 0) {
    // 对象级冲突：分区没被记为已落地，但失败之前写成功的对象留在远端/本机 —— 不能说「零写入」。
    if (kinds.some((kind) => kind.includes('conflict'))) return { kind: 'conflict', failed: report.failed }
    if (report.succeeded > 0) {
      return { kind: 'partial', succeeded: report.succeeded, failed: report.failed, retried: report.retried }
    }
    return { kind: 'failed', succeeded: report.succeeded, failed: report.failed, retried: report.retried }
  }
  // 取消排在「有没有失败」之后：真出过错的分区必须照实报错，不能被一句「已取消」盖掉。
  // 但**必须排在 `remoteMissing` 之前**：取消的轮次也可能刚好看过「远端还没有 v2 清单」，
  // 那时若先命中 remote-missing，调用方会顺手拉起 v1 合并向导 —— 用户刚按了取消却又开了新流程。
  if (report.stopped === 'aborted') return { kind: 'cancelled', succeeded: report.succeeded }
  if (report.remoteMissing === true) return { kind: 'remote-missing' }
  if (report.succeeded > 0) return { kind: 'succeeded', succeeded: report.succeeded }
  return { kind: 'idle' }
}

/** 一次执行的归类结果（`enqueued` 供任务卡定位与诊断）。 */
export interface SyncV2RunCall {
  readonly summary: SyncV2RunSummary
  readonly enqueued: readonly string[]
  /** issue #176：本轮保留的插件与原因（缺省 = 本轮没有任何保留项可展示）。 */
  readonly pluginRemovalSkipped?: readonly SyncV2PluginRemovalSkipped[]
  /** issue #176：远端已删、本机改过版本而保留的插件（版本方向证据）。 */
  readonly pluginRemovalConflicts?: readonly SyncV2PluginRemovalConflict[]
}

/**
 * 读本轮任务的 `error.kind`（只读、失败即放弃）。
 *
 * 为什么必须读：`RunPendingReport` 只有计数、没有 `verdict`，「整轮拒绝」与「对象级冲突」
 * 都表现为 `failed += 1`。**读不到就不给**（返回 undefined）→ 归类退化成 `failed`，
 * 绝不凭空断言「未写入」。
 */
async function errorKindsOf(api: SyncApi, ids: readonly string[]): Promise<readonly string[] | undefined> {
  if (ids.length === 0) return []
  const wanted = new Set(ids)
  try {
    const answer = await api.getSyncV2Tasks()
    if (!answer.available) return undefined
    return answer.data
      .filter((row) => wanted.has(row.id))
      .map((row) => row.error?.kind)
      .filter((kind): kind is string => typeof kind === 'string')
  } catch {
    // 传输失败只影响「能否分辨冲突」，不影响「跑没跑成」—— 不抛，交给归类降档。
    return undefined
  }
}

/**
 * 跑一轮 v2 同步并归类。
 *
 * `sections` 为空时**不发任何请求**：空集合不是「全部」，猜了就是替用户决定动哪些分区。
 */
export async function runV2SyncAndClassify(
  api: SyncApi,
  sections: readonly SectionId[],
  options?: { readonly direction?: 'pull' | 'push' | 'bidirectional'; readonly channel?: 'git' | 'webdav' | 's3' | 'gist' },
): Promise<SyncV2RunCall> {
  if (sections.length === 0) return { summary: { kind: 'empty-sections' }, enqueued: [] }

  const answer = options === undefined ? await api.runSyncV2(sections) : await api.runSyncV2(sections, options)
  if (!answer.available) {
    return {
      summary: summarizeSyncV2Run({
        available: false,
        reason: answer.reason,
        ...(answer.detail !== undefined ? { detail: answer.detail } : {}),
      }),
      enqueued: [],
    }
  }

  const data = answer.data
  const enqueued = data.enqueued
  const taskErrorKinds = data.busy || data.report === null ? undefined : await errorKindsOf(api, enqueued)
  const report = data.busy ? null : data.report
  const skipped = report?.pluginRemovalSkipped
  const conflicts = report?.pluginRemovalConflicts
  return {
    summary: summarizeSyncV2Run({
      available: true,
      data,
      ...(taskErrorKinds === undefined ? {} : { taskErrorKinds }),
    }),
    enqueued,
    ...(skipped !== undefined && skipped.length > 0 ? { pluginRemovalSkipped: skipped } : {}),
    ...(conflicts !== undefined && conflicts.length > 0 ? { pluginRemovalConflicts: conflicts } : {}),
  }
}

/** toast 的语气：`ok` 绿 / `info` 中性 / `error` 红。 */
export type SyncV2RunTone = 'ok' | 'info' | 'error'

/** 结论 → 要显示的那句话 + 语气。纯映射（`t` 由调用方注入），文案全在字典里。 */
export function describeSyncV2Run(
  summary: SyncV2RunSummary,
  t: TranslateNS<'config-manager-sync'>,
): { tone: SyncV2RunTone; text: string } {
  switch (summary.kind) {
    case 'empty-sections':
      return { tone: 'error', text: t('mode.atLeastOne') }
    case 'not-wired':
      return { tone: 'error', text: t('toast.syncV2NotWired') }
    case 'unavailable': {
      // 原因码经 unavailableReasonKey 映射成人话，不向用户直出裸机器码（SYNC-DATA-C4）。
      const reasonKey = unavailableReasonKey(summary.reason, summary.detail)
      const localizedReason = summary.detail !== undefined
        ? t(reasonKey, { code: summary.detail })
        : t(reasonKey)
      return { tone: 'error', text: t('toast.syncV2Unavailable', { reason: localizedReason }) }
    }
    case 'busy':
      return { tone: 'info', text: t('toast.syncV2Busy') }
    case 'idle':
      return { tone: 'info', text: t('toast.syncV2Idle') }
    case 'remote-missing':
      return { tone: 'info', text: t('toast.syncV2Idle') }
    case 'rejected':
      return { tone: 'error', text: t('toast.syncV2Rejected') }
    case 'conflict':
      return { tone: 'error', text: t('toast.syncV2Conflict') }
    case 'failed':
      return {
        tone: 'error',
        text: t('toast.syncV2Failed', {
          succeeded: String(summary.succeeded),
          failed: String(summary.failed),
          retried: String(summary.retried),
        }),
      }
    case 'partial':
      return {
        tone: 'error',
        text: t('toast.syncV2Partial', {
          succeeded: String(summary.succeeded),
          failed: String(summary.failed),
          retried: String(summary.retried),
        }),
      }
    case 'succeeded':
      return { tone: 'ok', text: t('toast.syncV2Succeeded', { succeeded: String(summary.succeeded) }) }
    case 'cancelled':
      // 中性语气：取消是用户自己按的，不是故障；但「已写入的不回滚」必须说清楚。
      return { tone: 'info', text: t('toast.syncV2Cancelled', { succeeded: String(summary.succeeded) }) }
  }
}
