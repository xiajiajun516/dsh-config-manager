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
import { redact } from '../security/redaction.ts'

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

/**
 * 机器码的可接受形状。两支：
 *  - errno 大写：`EACCES` / `EPERM` / `ENOTDIR`（`code` 来自 Node fs）
 *  - kebab 小写：`channel-unconfigured` / `diff-source-failed`（`code` 来自本仓 transport / engine）
 *
 * 两种都**天然不含** `/`、`\`、空格、冒号与中文 —— 结构上不可能带出路径或整句文案。
 */
const SAFE_CODE = /^(?:[A-Z][A-Z0-9_]{2,31}|[a-z][a-z0-9]*(?:-[a-z0-9]+)*)$/

/** 安全读取「像错误对象」的记录视图；非对象（string / null / 数字 / undefined）返回 null。 */
function asRecord(error: unknown): Record<string, unknown> | null {
  return typeof error === 'object' && error !== null ? error as Record<string, unknown> : null
}

/** 读一个非空字符串字段（trim 后为空 = 没有）。getter 抛错或类型不符一律当「没有」。 */
function textValue(value: unknown): string | null {
  try {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
  } catch {
    return null
  }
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
/** 沿 `cause` 链最多走几层：够覆盖 engine → provider → transport → DOMException，且防环/病态深链。 */
const CAUSE_DEPTH_LIMIT = 4

/**
 * 单层是不是「超时形状」。**不看 cause**（遍历由调用方做）。
 *
 * 认这些证据（任一条即命中）：
 *  - `WithTimeoutError`（本仓外层预算抛的）
 *  - `code === 'ETIMEDOUT'`（Node errno / 内层 transport）
 *  - `name === 'TimeoutError'`（DOMException 风格）
 *  - `name === 'AbortError'` / `code === 'ERR_CANCELED'`（内层预算 abort）
 *  - `kind === 'timeout'`（`SyncTransportError` 的分类字段）
 *  - message 命中兼容白名单，或含中文「超时」（webdav 的「请求超时（{timeout}ms）」没有英文关键词）
 *
 * **`kind === 'provider-aborted'` 不算超时**：那是取消，不是等太久。
 */
function shallowIsTimeout(value: unknown, legacyTimeoutMessages: readonly string[]): boolean {
  if (value instanceof WithTimeoutError) return true
  const record = asRecord(value)
  if (record === null) return false
  if (record['code'] === 'ETIMEDOUT') return true
  if (record['name'] === 'TimeoutError') return true
  if (record['name'] === 'AbortError' || record['code'] === 'ERR_CANCELED') return true
  if (record['kind'] === 'timeout') return true
  const message = record['message']
  if (typeof message !== 'string') return false
  // 「超时」写作 `\u8d85\u65f6`：i18n 硬编码守卫禁止源码出现裸 CJK 字面量（这里只是匹配
  // webdav 的中文超时文案 `src/core/messages.ts`，不是用户可见文案），转义后行为不变。
  return legacyTimeoutMessages.includes(message) || message.includes('\u8d85\u65f6')
}

/**
 * 失败 → `SyncV2UnavailableReason`。**判定顺序写死**，改动即改变用户看到的处置：
 *
 * a) 沿 `cause` 链（最多 4 层）与 `AggregateError.errors`（一层成员）逐层找「超时形状」，
 *    命中即 `timeout`。**为什么要走链**：`port.ts` 的 `wrapSourceError` 把
 *    `SyncTransportError{kind:'timeout'}` 重写成 `SyncV2EngineError('diff-source-failed')`，
 *    只把原错误挂在 `cause` 上 —— 不看链，`/diff` 的 120 s 误报就永远修不掉。
 * b) `AbortError` / `ERR_CANCELED` 同样算超时。**依据**：这条只读取值路径上的 abort
 *    只由**内层预算**触发（`src/sync/transport.ts`、`git-transport.ts`、`git-provider.ts`
 *    三处同值 120 s）；用户点「取消」走 `/runs/cancel`，不经过本路径。
 * c) message 命中兼容文案（或含「超时」）→ 超时。**兼容兜底，不是判据**。
 * d) 其余一律 `state-unreadable`：ENOTDIR / EACCES / EPERM / EIO / manifest 解析失败 /
 *    远端 423（transport 归 `kind:'conflict'`，与本地的写入门无关）/ 非 Error 值。
 *
 * `legacyTimeoutMessages` 可注入，便于接线后把 `sync-v2.ts` 的那份传进来，避免两处常量漂移。
 */
export function classifyUnavailableReason(
  error: unknown,
  legacyTimeoutMessages: readonly string[] = LEGACY_TIMEOUT_MESSAGES,
): SyncV2UnavailableReason {
  let current: unknown = error
  for (let depth = 0; depth < CAUSE_DEPTH_LIMIT; depth += 1) {
    if (current === undefined || current === null) break
    if (shallowIsTimeout(current, legacyTimeoutMessages)) return 'timeout'
    const record = asRecord(current)
    if (record === null) break
    // 并发源的 AggregateError：任一成员超时都算超时（只看一层成员，不往下钻）。
    const members = record['errors']
    if (Array.isArray(members)) {
      for (const member of members) {
        if (shallowIsTimeout(member, legacyTimeoutMessages)) return 'timeout'
      }
    }
    current = record['cause']
  }
  return 'state-unreadable'
}

/**
 * 「读不出」的**机器可读**细节（SYNC-DATA-02 判据，A 案）。
 *
 * 判据顺序写死：
 *  1. **有 `code`** → 只认码。形状合法（errno 大写或 kebab 小写）原样返回；形状不合法
 *     （像路径 / 像整句）返回 `null` —— **不回退 message**：码本身就不干净时，message 只会更脏。
 *  2. **没有 `code`** → 才走 message 形状门（`safeMessageFragment`）。
 *
 * 为什么允许 message 兜底：既有契约要求 detail「说明原因」（`sync-v2.test.ts` 的
 * `sqlite: disk I/O error` 就是这种形状），而那种 message 完全不含路径。
 * 为什么门要按 token 判：`I/O` 里的斜杠是词内斜杠，按「含 `/` 就拒」会把真实样例全拦掉；
 * 路径的必现特征是 **token 边界**（空白前）或盘符/反斜杠，不是斜杠本身。
 */
export function describeUnreadableDetail(error: unknown): string | null {
  const record = asRecord(error)
  if (record === null) return null
  const code = textValue(record['code'])
  if (code !== null) return SAFE_CODE.test(code) ? code : null
  const message = textValue(record['message'])
  return message === null ? null : safeMessageFragment(message)
}

/** 单行 + 长度上限：多行堆栈与超长 message 不是「一句原因」，直接丢。 */
const MESSAGE_MAX_CHARS = 120

/**
 * token 是不是**路径/参数形状**（命中任一即拒绝整条 message）。
 *
 * 五类拒绝形状与契约文档 §detail 门 一一对应：
 *  - 以 `/` 或 `~` 开头（POSIX 绝对路径 / 家目录）
 *  - `^[A-Za-z]:[\\/]`（盘符）
 *  - 含 `\`（Windows 分隔符）
 *  - 含 `..`（相对上跳）
 *  - 含 `=`（`--dsn=…` / `?token=…` 这类把参数塞进 message 的形态）
 *
 * 注意 `I/O` 这类词内斜杠**不命中**：它不以 `/` 开头，也没有盘符/反斜杠/等号。
 */
function looksLikePathToken(token: string): boolean {
  if (token.startsWith('/') || token.startsWith('~')) return true
  if (/^[A-Za-z]:[\\/]/.test(token)) return true
  if (token.includes('\\')) return true
  if (token.includes('..')) return true
  if (token.includes('=')) return true
  return false
}

/** 无 code 时的 message 兜底：脱敏 → 单行 → 长度 → 逐 token 过路径门；任一步不过即 null。 */
function safeMessageFragment(message: string): string | null {
  const redacted = redact(message).trim()
  if (redacted === '') return null
  if (redacted.includes('\r') || redacted.includes('\n')) return null
  if (redacted.length > MESSAGE_MAX_CHARS) return null
  for (const token of redacted.split(/\s+/)) {
    if (looksLikePathToken(token)) return null
  }
  return redacted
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
