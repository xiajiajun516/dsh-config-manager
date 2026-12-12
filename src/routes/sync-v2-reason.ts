/**
 * Sync 2.0 只读端点的「读不出 / 读得慢」判定（SYNC-LOCK-05）。
 *
 * 为什么单独成模块：判据只能有一份，而且要能被单测直接喂假错误。留在 `src/routes/sync-v2.ts`
 * 里既导不出（那个文件是路由注册点，不该为测试开口子），也会让「按类型判超时」与
 * 「按 message 兜底」混在两处。
 *
 * 背景（真机）：外层 `PROVIDER_READ_TIMEOUT_MS` 与内层 `DEFAULT_SYNC_TIMEOUT_MS` 同为 120 s，
 * 外层打不赢内层；内层 abort 先冒出来时带的是 `AbortError` / `ERR_CANCELED`，旧的 message
 * 白名单认不出，于是被说成 `state-unreadable` —— 用户看到「读不出」而不是「太慢」，
 * 这两句话的处置方向完全相反（前者要查权限/盘面，后者只要再点一次）。
 */
import type { SyncV2UnavailableReason } from '../ui/sync-v2/availability.ts'
import { WithTimeoutError } from './route-support.ts'

/**
 * 兼容兜底用的三条 timeout message —— `src/routes/sync-v2.ts` 的 `TIMEOUT_MESSAGES` 逐字副本。
 *
 * 它们是 message 判据时代留下的**兼容通道，不是判据**。接线后应把 `sync-v2.ts` 里那份
 * 作为第二参数传进来（保持单一真相），或在这条分支被证明无用时直接删掉。
 */
export const LEGACY_TIMEOUT_MESSAGES: readonly string[] = [
  'sync-v2-state-probe-timeout',
  'sync-v2-data-read-timeout',
  'sync-v2-provider-read-timeout',
]

/** ASCII 错误码形状（大写开头，只含大写字母 / 数字 / 下划线）：天然不含 `/`，所以不可能带出路径。 */
const ASCII_ERROR_CODE = /^[A-Z][A-Z0-9_]{2,31}$/

/** 安全读取「像错误对象」的记录视图；非对象（string / null / 数字 / undefined）返回 null。 */
function asRecord(error: unknown): Record<string, unknown> | null {
  return typeof error === 'object' && error !== null ? error as Record<string, unknown> : null
}

/**
 * 失败 → `SyncV2UnavailableReason`。**判定顺序写死**，改动即改变用户看到的处置：
 *
 * a) 类型 / `code` / `name` 三路认超时：`WithTimeoutError`（外层自己抛的）、`ETIMEDOUT`
 *    （Node errno 与内层 transport 冒上来的）、`TimeoutError`（DOMException 风格）。
 * b) `AbortError` / `ERR_CANCELED` → 同样算超时。**依据**：这条只读取值路径上的 abort
 *    只由**内层预算**触发（`src/sync/transport.ts`、`git-transport.ts`、`git-provider.ts`
 *    三处同值 120 s）；用户点「取消」走 `/runs/cancel`，不经过本路径 —— 所以这里不存在
 *    「用户主动取消被误报成超时」的情形。
 * c) message 命中兼容文案 → 超时。**这是兼容兜底，不是判据**（白名单外的新超时点仍被 a/b 兜住）。
 * d) 其余一律 `state-unreadable`：ENOTDIR / EACCES / EIO / manifest 解析失败 / 非 Error 值。
 *
 * `legacyTimeoutMessages` 可注入，便于接线后把 `sync-v2.ts` 的那份传进来，避免两处常量漂移。
 */
export function classifyUnavailableReason(
  error: unknown,
  legacyTimeoutMessages: readonly string[] = LEGACY_TIMEOUT_MESSAGES,
): SyncV2UnavailableReason {
  if (error instanceof WithTimeoutError) return 'timeout'
  const record = asRecord(error)
  if (record === null) return 'state-unreadable'
  if (record['code'] === 'ETIMEDOUT') return 'timeout'
  if (record['name'] === 'TimeoutError') return 'timeout'
  if (record['name'] === 'AbortError' || record['code'] === 'ERR_CANCELED') return 'timeout'
  const message = record['message']
  if (typeof message === 'string' && legacyTimeoutMessages.includes(message)) return 'timeout'
  return 'state-unreadable'
}

/**
 * 「读不出」的**机器可读**细节：只取 `error.code` 里形状合法的 ASCII 码。
 *
 * 为什么不能用 message：message 是给人看的文案，常带绝对路径（`EACCES: open /home/…`）或
 * 整段 JSON。这条 detail 会进 `SyncV2Result.detail` 回浏览器，掺进路径就等于泄露本机目录结构。
 * 所以这里**只认 code**，并要求形状是 ASCII 标识符（天然不含 `/`）。
 *
 * 常见值是 `EACCES` / `EPERM` / `ENOENT` / `ENOTDIR`；其它形状合法的码原样返回，无白名单限制。
 * 返回 `null` = 没有可说的（例如 `SyntaxError` 没有 `code`，manifest 解析失败就是这一类）。
 */
export function describeUnreadableDetail(error: unknown): string | null {
  const record = asRecord(error)
  if (record === null) return null
  const code = record['code']
  if (typeof code !== 'string') return null
  const trimmed = code.trim()
  return ASCII_ERROR_CODE.test(trimmed) ? trimmed : null
}

/**
 * 远端差异读取（认 provider 的只读端点）的**外层**预算目标值。
 *
 * 为什么从 120 s 抬到 150 s：内层 `DEFAULT_SYNC_TIMEOUT_MS` 也是 120 s
 * （`src/sync/transport.ts`，git / webdav / git-provider 三处同值）。外层与内层同刻到点是竞态，
 * 谁先 reject 不确定；内层先到时冒出来的是 `AbortError` / `ERR_CANCELED`，外层据此只能说
 * 「我这边没超时」。把外层抬到高于内层，才能让「慢」这件事由**内层预算**先定性。
 *
 * 30 s 余量的依据（收尾实测）：内层 120 s abort 之后，git 通道要 kill 子进程再落盘，`< 10 s`；
 * webdav 只需中断 fetch 并收尾，`< 5 s`。30 s ≈ 3 倍最长收尾时间，留足竞态余量；
 * 总时长只比原值多 25%，仍是「卡死」的可判定上限。
 *
 * **禁止反过来收紧内层**：`webdav-transport.test.ts:882` 的 `>= 120_000` 断言原样保留 ——
 * 内层预算决定「单次传输最多等多久」，为外层好看而缩短会误杀正常的大包上传。
 */
export const PROVIDER_READ_TIMEOUT_TARGET_MS = 150_000
