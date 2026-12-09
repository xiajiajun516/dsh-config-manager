/**
 * Sync 2.0 视图层的**枚举 → 字典键**映射（WS-F）。
 *
 * 为什么单独一份而不是写进组件：组件（`.tsx`）在 node:test 里 import 不了，
 * 而这层映射恰恰是最需要钉住的东西 —— 每一个枚举值都必须真有字典键，否则界面会露出裸枚举
 * （`partially_completed` 直接打在用户脸上）。放在 `.ts` 里就能被 `v2-labels.test.ts` 逐项验证：
 * 每条键在 `syncZh` 里真实存在、每个契约成员都有落点。
 *
 * 三态语义色（`SyncV2Tone`）与 `common/ui.tsx` 的 `BadgeKind` **同形**（info/ok/warn/error），
 * 这里故意用结构化字面量而不是 `import type { BadgeKind } from '../../common/ui.tsx'`：
 * 组件库是 `.tsx`，让一个纯函数模块为了一个联合类型去依赖它，会把 node:test 拖进 JSX 解析。
 */

import type { SyncPhase, SyncTask } from '../../../sync/v2/contracts.ts'
import type { SyncV2UnavailableReason } from '../../../ui/sync-v2/availability.ts'
import type { SyncV2TaskAction } from '../../../ui/sync-v2/task-actions.ts'
import type { SyncKey } from '../i18n/sync-locales.ts'

/** 四态语义（与 `Badge` 的 `BadgeKind` 同形）。 */
export type SyncV2Tone = 'info' | 'ok' | 'warn' | 'error'

/* -------------------------------------------------------------- 阶段 */

/**
 * 20 个 FSM 阶段 → 文案键。**契约增删阶段时这张表会编译失败**（`Record<SyncPhase, …>`），
 * 这是故意的：新阶段必须同时给出用户能读的中英文，不允许「先漏着」。
 */
export const PHASE_LABEL_KEYS: Readonly<Record<SyncPhase, SyncKey>> = {
  idle: 'v2.phase.idle',
  detecting: 'v2.phase.detecting',
  scanning: 'v2.phase.scanning',
  comparing: 'v2.phase.comparing',
  planning: 'v2.phase.planning',
  validating: 'v2.phase.validating',
  snapshotting: 'v2.phase.snapshotting',
  merging: 'v2.phase.merging',
  uploading: 'v2.phase.uploading',
  downloading: 'v2.phase.downloading',
  verifying: 'v2.phase.verifying',
  committing: 'v2.phase.committing',
  completed: 'v2.phase.completed',
  partially_completed: 'v2.phase.partiallyCompleted',
  conflict: 'v2.phase.conflict',
  retrying: 'v2.phase.retrying',
  paused: 'v2.phase.paused',
  cancelled: 'v2.phase.cancelled',
  failed: 'v2.phase.failed',
  recovering: 'v2.phase.recovering',
}

/** 运行时的阶段值 → 文案键；不认识的阶段返回 null（由界面退回队列状态，不猜、不显裸枚举）。 */
export function phaseLabelKey(phase: string | null): SyncKey | null {
  if (phase === null) return null
  const keys: Readonly<Record<string, SyncKey>> = PHASE_LABEL_KEYS
  return keys[phase] ?? null
}

/**
 * 阶段 → 四态：
 * 完成 = ok；部分完成 / 暂停 / 重试 / 冲突前 = warn；冲突 / 失败 / 取消 = error；其余进行中 = info。
 *
 * `partially_completed` 必须是 warn 而不是 ok —— R-08 要求它是**一等终态**，
 * 画成绿色等于把「有分区没落地」说成成功。
 */
export function phaseTone(phase: SyncPhase | null): SyncV2Tone {
  switch (phase) {
    case 'completed':
      return 'ok'
    case 'partially_completed':
    case 'paused':
    case 'retrying':
    case 'conflict':
      return 'warn'
    case 'failed':
    case 'cancelled':
      return 'error'
    default:
      return 'info'
  }
}

/* -------------------------------------------------------------- 队列状态 */

/** 6 个队列状态 → 文案键（阶段为 null 时界面用这组，避免「阶段未开始」时整行没有状态词）。 */
export const STATE_LABEL_KEYS: Readonly<Record<SyncTask['state'], SyncKey>> = {
  queued: 'v2.state.queued',
  running: 'v2.state.running',
  succeeded: 'v2.state.succeeded',
  failed: 'v2.state.failed',
  cancelled: 'v2.state.cancelled',
  dead: 'v2.state.dead',
}

/* -------------------------------------------------------------- 不可用原因 */

/**
 * 五类「说不出」的原因 → 文案键。
 *
 * 这五句必须彼此可区分：把它们统一成「加载失败」等于让用户无法判断该重试、该改请求、
 * 还是该去装引擎（`engine-not-implemented` 就是这个构建的常态，见 `sync-v2.ts` 的端口解析）。
 */
export const UNAVAILABLE_REASON_KEYS: Readonly<Record<SyncV2UnavailableReason | 'unknown', SyncKey>> = {
  'engine-not-implemented': 'v2.unavailable.reason.engineNotImplemented',
  'state-unreadable': 'v2.unavailable.reason.stateUnreadable',
  timeout: 'v2.unavailable.reason.timeout',
  'invalid-request': 'v2.unavailable.reason.invalidRequest',
  'not-found': 'v2.unavailable.reason.notFound',
  unknown: 'v2.unavailable.reason.unknown',
}

/** 运行时原因码 → 文案键（不认识的码一律落到 `unknown`，不显裸原因码）。 */
export function unavailableReasonKey(reason: string): SyncKey {
  const keys: Readonly<Record<string, SyncKey>> = UNAVAILABLE_REASON_KEYS
  return keys[reason] ?? UNAVAILABLE_REASON_KEYS.unknown
}

/* -------------------------------------------------------------- 时间差 / 倒计时 */

/** 上次在线的七种事实 → 文案键。 */
export const ELAPSED_LABEL_KEYS: Readonly<Record<'unknown' | 'invalid' | 'skew' | 'just-now' | 'minutes' | 'hours' | 'days', SyncKey>> = {
  unknown: 'v2.elapsed.unknown',
  invalid: 'v2.elapsed.invalid',
  skew: 'v2.elapsed.skew',
  'just-now': 'v2.elapsed.justNow',
  minutes: 'v2.elapsed.minutes',
  hours: 'v2.elapsed.hours',
  days: 'v2.elapsed.days',
}

/** 重试倒计时四种事实 → 文案键（`none` 不渲染任何文字）。 */
export const COUNTDOWN_LABEL_KEYS: Readonly<Record<'due' | 'seconds' | 'minutes' | 'invalid', SyncKey>> = {
  due: 'v2.retry.due',
  seconds: 'v2.retry.seconds',
  minutes: 'v2.retry.minutes',
  invalid: 'v2.retry.invalid',
}

/* -------------------------------------------------------------- 写动作 */

/**
 * 三个写动作 → 按钮文案键。与 `POST /sync/v2/tasks` 的 `action` 一一对应，
 * `Record<SyncV2TaskAction, …>` 保证「队列新增一个动作、界面忘了给字」会编译失败。
 */
export const ACTION_LABEL_KEYS: Readonly<Record<SyncV2TaskAction, SyncKey>> = {
  cancel: 'v2.task.cancel',
  pause: 'v2.task.pause',
  resume: 'v2.task.resume',
}

/**
 * 写动作的确认文案（标题 + 后果说明）。
 *
 * 后果必须说清「会发生什么、不会发生什么」：取消不会回滚已写快照、暂停会让队列不再领取、
 * 继续只是回到队列而不是立刻执行。确认框里说含糊话，等于没有门。
 */
export const ACTION_CONFIRM_KEYS: Readonly<
  Record<SyncV2TaskAction, { readonly title: SyncKey; readonly body: SyncKey }>
> = {
  cancel: { title: 'v2.task.cancel.title', body: 'v2.task.cancel.body' },
  pause: { title: 'v2.task.pause.title', body: 'v2.task.pause.body' },
  resume: { title: 'v2.task.resume.title', body: 'v2.task.resume.body' },
}
