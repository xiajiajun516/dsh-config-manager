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
import type { SyncKey } from '../sync-locales.ts'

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
  'baseline-unowned': 'v2.unavailable.reason.baselineUnowned',
  unknown: 'v2.unavailable.reason.unknown',
}

/** 运行时原因码 → 文案键（不认识的码一律落到 `unknown`，不显裸原因码）。 */
export function unavailableReasonKey(reason: string, detail?: string): SyncKey {
  const keys: Readonly<Record<string, SyncKey>> = UNAVAILABLE_REASON_KEYS
  const base = keys[reason] ?? UNAVAILABLE_REASON_KEYS.unknown
  // 只有 state-unreadable 才按 detail 细分：别的 reason 的 detail 与「读不出本机状态」无关，
  // 传了也不改键（旧的单参调用行为逐字不变，向后兼容）。
  if (reason !== 'state-unreadable') return base
  const head = detailHead(detail)
  if (head !== undefined) {
    const engineKey = Object.hasOwn(STATE_UNREADABLE_ENGINE_KEYS, head)
      ? STATE_UNREADABLE_ENGINE_KEYS[head]
      : undefined
    if (engineKey !== undefined) return engineKey
  }
  const tier = stateUnreadableTier(detail)
  return tier === null ? base : STATE_UNREADABLE_TIER_KEYS[tier]
}

/**
 * 原因码 + detail → 本地化文案：`state-unreadable` 按 detail 分档，未知档把 `{code}` 填上。
 * 组件不得只调 `unavailableReasonKey(reason)` 丢掉 detail，否则权限/超时/路径/未知全落成一句笼统话。
 */
export function unavailableReasonText(
  reason: string,
  detail: string | undefined,
  t: (key: SyncKey, params?: Record<string, string>) => string,
): string {
  const key = unavailableReasonKey(reason, detail)
  return detail === undefined ? t(key) : t(key, { code: detail })
}

/* -------------------------------------------------------------- 冲突裁决失败码 */

const CONFLICT_FAILURE_PATTERNS: ReadonlyArray<{ readonly key: SyncKey; readonly pattern: RegExp }> = [
  { key: 'v2Conflict.reason.notFound', pattern: /(?:^|[:\s])conflict-not-found(?=$|[:\s])/ },
  { key: 'v2Conflict.planChanged', pattern: /(?:^|[:\s])(?:plan-changed|conflict-plan-changed|conflict-precondition-failed)(?=$|[:\s])/ },
  { key: 'v2Conflict.reason.writeFailed', pattern: /(?:^|[:\s])(?:restore-write-failed|restore-verify-failed)(?=$|[:\s])/ },
  { key: 'v2Conflict.reason.versionUnreadable', pattern: /(?:^|[:\s])(?:object-bytes-undetermined|object-bytes-unusable|version-undetermined|current-hashes-undetermined)(?=$|[:\s])/ },
  { key: 'v2Conflict.reason.choiceInvalid', pattern: /(?:^|[:\s])conflict-choice-invalid(?=$|[:\s])/ },
  { key: 'v2Conflict.reason.capabilityMissing', pattern: /(?:^|[:\s])capability-missing(?=$|[:\s])/ },
  { key: 'v2Conflict.reason.sourceFailed', pattern: /(?:^|[:\s])conflict-source-failed(?=$|[:\s])/ },
]

/**
 * 冲突裁决失败的 detail（可能是 `conflict-source-failed: resolve: restore-write-failed` 这样的链）
 * → 本地化原因键。按最具体的内层码优先匹配；认不出保留通用键，由调用方附上原 detail。
 */
export function conflictFailureKey(detail: string | undefined): SyncKey {
  if (detail === undefined || detail.trim() === '') return 'v2Conflict.failed'
  for (const entry of CONFLICT_FAILURE_PATTERNS) {
    if (entry.pattern.test(detail)) return entry.key
  }
  return 'v2Conflict.reason.unknown'
}

/**
 * 冲突裁决应答（`SyncV2Unavailable` 形状的 `{ reason, detail? }`）→ 文案键。
 *
 * 旧宿主 404 `not-found` 不带 detail 时也必须识别为「冲突记录已不存在」，
 * 不能落回笼统的 `裁决失败`。
 */
export function conflictResolveFailureKey(answer: {
  readonly reason?: string
  readonly detail?: string
}): SyncKey {
  if (answer.reason === 'not-found' && (answer.detail === undefined || answer.detail.trim() === '')) {
    return 'v2Conflict.reason.notFound'
  }
  return conflictFailureKey(answer.detail)
}

/**
 * 冲突裁决失败 → 本地化文案。detail 缺失时按 reason 给出原因（不再只剩「裁决失败」）。
 */
export function conflictResolveFailureText(
  answer: { readonly reason?: string; readonly detail?: string },
  t: (key: SyncKey, params?: Record<string, string>) => string,
): string {
  const detail = answer.detail !== undefined && answer.detail.trim() !== '' ? answer.detail : undefined
  const key = conflictResolveFailureKey(answer)
  if (key === 'v2Conflict.reason.notFound') return t(key)
  if (detail === undefined) {
    if (typeof answer.reason === 'string' && answer.reason !== '') {
      return unavailableReasonText(answer.reason, undefined, t)
    }
    return t(key)
  }
  return t(key, { code: detail })
}
/* -------------------------------------------------------------- state-unreadable 的 detail 分档 */

/**
 * `state-unreadable` 的四档细分。
 *
 * 为什么必须分档：修前这句无条件写「文件损坏或权限不足」，而超时、权限、路径不存在、未识别是被
 * **同一个 reason** 包住的四种完全不同的处境 —— 说成「损坏」会让用户去重装/重建，实际只是忙或没权限。
 */
export type StateUnreadableTier = 'timeout' | 'permission' | 'path' | 'unknown'

/**
 * 四档 → 文案键。
 *
 * `detail` 是宿主的 **ASCII 机器可读碎片**（errno / 字段名 / 被拒参数，见
 * `src/ui/sync-v2/availability.ts:89`），不含人话；因此分档只认「首个 token 是哪个 errno」，
 * 认不出就落 `unknown` 档（该档文案带 `{code}` 占位，由调用方传 detail）。
 */
export const STATE_UNREADABLE_TIER_KEYS: Readonly<Record<StateUnreadableTier, SyncKey>> = {
  timeout: 'v2.unavailable.reason.stateUnreadableTimeout',
  permission: 'v2.unavailable.reason.stateUnreadablePermission',
  path: 'v2.unavailable.reason.stateUnreadablePath',
  unknown: 'v2.unavailable.reason.stateUnreadableUnknown',
}

/**
 * `state-unreadable` 的 detail 是已知引擎机器码时的专用文案键。
 *
 * 这些码来自宿主透传的 `describeUnreadableDetail()`（kebab 小写，不是 errno）：
 * `remote-manifest-corrupt` 是被 R-03 拒绝的真实远端清单损坏，`diff-source-failed`
 * 是读远端差异失败。两者都该给出人话与处置方向，不再落「未识别的读取失败」。
 */
export const STATE_UNREADABLE_ENGINE_KEYS: Readonly<Record<string, SyncKey>> = {
  'remote-manifest-corrupt': 'v2.unavailable.reason.remoteManifestCorrupt',
  'diff-source-failed': 'v2.unavailable.reason.diffSourceFailed',
  'version-not-retained': 'v2.unavailable.reason.versionNotRetained',
  'remote-vanished': 'v2.unavailable.reason.remoteVanished',
}

/**
 * errno → 档（大小写不敏感；**只列判据里点名的码**，别的码不许猜）。
 *
 * - 超时：`ETIMEDOUT` / `TIMEOUT` / `ABORT` / `ERR_CANCELED`
 * - 权限：`EACCES` / `EPERM`
 * - 路径：`ENOENT` / `ENOTDIR`
 */
const STATE_UNREADABLE_CODES: Readonly<Record<string, StateUnreadableTier>> = {
  etimedout: 'timeout',
  timeout: 'timeout',
  abort: 'timeout',
  err_canceled: 'timeout',
  eacces: 'permission',
  eperm: 'permission',
  enoent: 'path',
  enotdir: 'path',
}

/** detail 的首个 ASCII token（小写，含连字符/下划线）；空或非字符串返回 undefined。 */
function detailHead(detail: string | undefined): string | undefined {
  if (typeof detail !== 'string') return undefined
  const trimmed = detail.trim()
  if (trimmed === '') return undefined
  return /^[A-Za-z_][A-Za-z0-9_-]*/.exec(trimmed)?.[0].toLowerCase()
}

/**
 * `detail` → 分档；`undefined` / 空串 / 全空白 → `null`（调用方回落到不分档的原键）。
 *
 * 判定只看 detail 的**首个 token**（截到 `:` / `=` / 空白为止），因此 `EACCES`、`eacces`、
 * `EACCES: state.json`、`ENOENT (open)` 都能命中；`state file: EACCES` 这种「先人话后码」的形态
 * 首 token 是 `state`，按判据落 `unknown` 档 —— 不猜。
 */
export function stateUnreadableTier(detail: string | undefined): StateUnreadableTier | null {
  const head = detailHead(detail)
  if (head === undefined) return null
  const tier = Object.hasOwn(STATE_UNREADABLE_CODES, head) ? STATE_UNREADABLE_CODES[head] : undefined
  return tier ?? 'unknown'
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
