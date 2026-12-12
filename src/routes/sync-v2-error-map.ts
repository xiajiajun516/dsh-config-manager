/**
 * SYNC-LOCK-01：宿主错误应答 → 客户端可判别形状的**唯一纯映射**。
 *
 * **供 client 侧接线，勿在宿主侧包装业务逻辑**：本模块只回答「这条应答在说什么」，
 * 不决定界面怎么渲染、不重试、不读环境变量、不碰文件/网络。
 *
 * 为什么要有这一层：宿主 423 家族在 `routes/kit.ts` 的 `writeMutationError()` 里曾把分类
 * 拍平成单一 `'mutation-locked'`。分类能力（`env-lock.ts` 的 `lockSkipToken()` 四值）与
 * 客户端字典键其实都已存在，缺的只是这一处保真转换 —— 于是客户端只能把「SAFE MODE
 * 保护中」说成「另一个写操作在跑，稍后重试」，而 SAFE MODE 重试一百次也不会好，
 * 出口在「事故恢复」。用户实测报障的 `HTTP 423：无效的 JSON 响应` 就是这条链的末端。
 *
 * 三条设计约束（改动时不许破）：
 *  1. **零 runtime 依赖**：只 `import type`，靠 `error.name` 结构化判别，不 `instanceof`、
 *     不 `import node:http` —— 否则 client 侧接线会踩 `client-no-node` 架构护栏。
 *  2. **不猜**：分类只由「宿主错误包里的 code」决定；状态码单独不能证明「被锁挡」，
 *     未知 code 一律 `unknown` 并保留原文，绝不塞进 lock 家族。
 *  3. **不含凭据**：`snippet` 出模块前先遮挡 token/password 一类字面值（安全不变量：
 *     凭据值一旦上行就收不回来）。
 */
import type { LockBlockReason } from '../utils/env-lock.ts'

/** 客户端分流用的顶类：决定「界面上给什么处置」，不是给人看的文案。 */
export type HostErrorKind =
  /** 写入门家族：环境锁被占 / SAFE MODE / 残留锁 / 锁不可用 / 未收敛事务 */
  | 'lock'
  /** 401 / 403 */
  | 'auth'
  /** 404 */
  | 'not-found'
  /** 409 */
  | 'conflict'
  /** 其余 4xx（参数不合法等） */
  | 'client'
  /** 5xx */
  | 'server'
  /** 传输层超时（含主动中止） */
  | 'timeout'
  /** 其余传输层失败（断连 / DNS / 证书…） */
  | 'network'
  /** 判不出来：空 body、非 JSON、形状不符、未知 code —— 一律不猜 */
  | 'unknown'

/** 应答体是什么（与 `kind` 正交：`kind` 说语义，`bodyKind` 说证据形态）。 */
export type BodyKind = 'empty' | 'html' | 'text' | 'json-object' | 'json-other'

/** 423 家族的机器码（四值与 `env-lock.ts` 的 `lockSkipToken()` 逐值对应）。 */
export type MutationLockCode =
  | 'mutation-locked'
  | 'mutation-safe-mode'
  | 'mutation-lock-stale'
  | 'mutation-lock-unavailable'

/** 锁分类 → 机器码。`Record<LockBlockReason, …>` 是**编译期**守卫：
 *  `env-lock.ts` 新增第六种 reason 而这里漏改，类型检查当场失败。 */
const LOCK_CODE_BY_REASON: Readonly<Record<LockBlockReason, MutationLockCode>> = {
  locked: 'mutation-locked',
  blocked: 'mutation-safe-mode',
  stale: 'mutation-lock-stale',
  'stale-degraded': 'mutation-lock-stale',
  unavailable: 'mutation-lock-unavailable',
}

/**
 * 锁分类 → 机器码（宿主 423 出口接线用：`writeJsonError(res, 423, error.message, lockCodeOf(error.reason))`）。
 *
 * 未知分类退回 `mutation-lock-unavailable`（与 `lockSkipToken()` 的 default 同口径）：
 * 宁可说「锁暂时不可用」，也不谎称「被另一个任务占着」—— 后者会把排查方向带偏。
 */
export function lockCodeOf(reason: unknown): MutationLockCode {
  if (typeof reason === 'string' && Object.hasOwn(LOCK_CODE_BY_REASON, reason)) {
    return LOCK_CODE_BY_REASON[reason as LockBlockReason]
  }
  return 'mutation-lock-unavailable'
}

/** 已知 code 的处置描述符。`reasonKey` / `hintKey` 是**客户端字典键**（本模块不持有文案）。 */
export interface MutationRejectionDescriptor {
  readonly kind: 'lock'
  /** 原因文案键；`null` = 该码没有独立原因键，客户端应直接用 `serverMessage`。 */
  readonly reasonKey: string | null
  /** 出口指引键（处置入口在哪一页）。 */
  readonly hintKey: string
  /**
   * **用户手动重试**是否有意义。注意与 `sync/autosync-backoff.ts` 的
   * `isTransientLockSkipReason()` 不是同一问题：那个判据决定要不要排**自动**补偿重试
   * （只认瞬时占用，避免对不可用/残留空转）；这里回答的是「界面该不该给『重试』」。
   */
  readonly retryable: boolean
}

/**
 * 已知 code → 处置描述符。键必须能被 `code` 原样命中；未列出的 code 走 `unknown`。
 *
 * `reasonKey` 复用 `client/sync/history-model.ts` 已在用的 `history.autosyncReason*` 四值，
 * 不新造字典；`hintKey` 复用 `ui/i18n.ts` 的 `error.*Hint`。
 */
export const MUTATION_REJECTION_DESCRIPTORS: Readonly<Record<string, MutationRejectionDescriptor>> = {
  'mutation-locked': {
    kind: 'lock',
    reasonKey: 'history.autosyncReasonMutationLocked',
    hintKey: 'error.mutationLockedHint',
    retryable: true,
  },
  'mutation-safe-mode': {
    kind: 'lock',
    reasonKey: 'history.autosyncReasonSafeMode',
    hintKey: 'error.mutationLockedHint',
    retryable: false,
  },
  'mutation-lock-stale': {
    kind: 'lock',
    reasonKey: 'history.autosyncReasonLockStale',
    hintKey: 'error.mutationLockedHint',
    retryable: false,
  },
  'mutation-lock-unavailable': {
    kind: 'lock',
    reasonKey: 'history.autosyncReasonLockUnavailable',
    hintKey: 'error.mutationLockedHint',
    retryable: true,
  },
  'transaction-recovery-required': {
    kind: 'lock',
    // 没有独立原因键：宿主 message 本身就是「存在未收敛的事务 op=…，需人工 reconcile」。
    reasonKey: null,
    hintKey: 'error.transactionRecoveryHint',
    retryable: false,
  },
}

/** 输入：一条失败的应答（`body` 可以是原始文本，也可以是已解析对象）。 */
export interface HostErrorInput {
  readonly httpStatus?: number
  /** 原始 body：string（未解析文本）或已解析的对象。 */
  readonly body?: unknown
  /** 传输层错误（fetch 抛出值）；给了它就不会从 `body` 里读业务 code。 */
  readonly transportError?: unknown
}

/** 输出：客户端可判别的稳定形状（不含凭据）。 */
export interface HostErrorView {
  readonly ok: false
  readonly kind: HostErrorKind
  /** 数字状态码；传输层失败为 `null`。 */
  readonly httpStatus: number | null
  /** 宿主 `code` **原文**（未知码也原样保留，不吞不译）。 */
  readonly code: string | null
  /** 宿主 `error` **原文**（宿主已按分类本地化，客户端不要重写一遍）。 */
  readonly serverMessage: string | null
  readonly bodyKind: BodyKind
  /** 诊断片段：脱敏 + 截断；**不得直接渲染给用户**。 */
  readonly snippet: string | null
  readonly reasonKey: string | null
  readonly hintKey: string | null
  readonly retryable: boolean
}

const SNIPPET_MAX = 160

const HTML_HEAD = /^<(?:!doctype\s+html|html[\s>])/i

const PARSE_FAILED = Symbol('json-parse-failed')

const SECRET_JSON = /("(?:token|password|passwd|secret|authorization|api[-_]?key|access[-_]?token|refresh[-_]?token)"\s*:\s*)"[^"]*"/gi
const SECRET_BEARER = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi
const SECRET_QUERY = /\b(token|password|passwd|secret|api[-_]?key|access_token|refresh_token)=([^&\s"'<>]+)/gi

/** 把常见的「键: 值」「Bearer …」「k=v」形态里的值遮挡掉。 */
function maskSecrets(text: string): string {
  return text
    .replace(SECRET_JSON, '$1"<redacted>"')
    .replace(SECRET_BEARER, 'Bearer <redacted>')
    .replace(SECRET_QUERY, '$1=<redacted>')
}

function rawTextOf(body: unknown): string | null {
  if (typeof body === 'string') return body
  if (body === undefined || body === null) return null
  try {
    const text = JSON.stringify(body)
    return typeof text === 'string' ? text : null
  } catch {
    // 循环引用等：片段本来就拿不到，不为此抛错。
    return null
  }
}

function makeSnippet(body: unknown): string | null {
  const raw = rawTextOf(body)
  if (raw === null) return null
  // 先取一个够用的窗口再脱敏，避免对大 HTML 全文跑正则；窗口远大于最终片段长，
  // 被截断的尾部不可能单独构成一条可用凭据。
  const window = raw.replace(/\s+/g, ' ').trim().slice(0, SNIPPET_MAX * 4)
  if (window === '') return null
  const masked = maskSecrets(window)
  return masked.length <= SNIPPET_MAX ? masked : masked.slice(0, SNIPPET_MAX) + '…'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return PARSE_FAILED
  }
}

/** body 分类：JSON 对象 → 可读错误包；HTML / 纯文本 / 空 → 不可读（客户端据此说「反代兜底页」）。 */
function classifyBody(body: unknown): { kind: BodyKind; record: Record<string, unknown> | null } {
  if (body === undefined || body === null) return { kind: 'empty', record: null }
  if (typeof body === 'string') {
    const text = body.trim()
    if (text === '') return { kind: 'empty', record: null }
    if (HTML_HEAD.test(text)) return { kind: 'html', record: null }
    const parsed = tryParseJson(text)
    if (parsed === PARSE_FAILED) return { kind: 'text', record: null }
    const record = asRecord(parsed)
    return record === null ? { kind: 'json-other', record: null } : { kind: 'json-object', record }
  }
  const record = asRecord(body)
  return record === null ? { kind: 'json-other', record: null } : { kind: 'json-object', record }
}

function normalizeStatus(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : null
}

/** 读一个字符串字段。异常型属性（getter 抛错）一律当作「读不到」：
 *  本模块在客户端 catch 块里跑，再从这儿抛出去会把真因彻底埋掉。 */
function textField(record: Record<string, unknown>, key: string): string | null {
  try {
    const value = record[key]
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
  } catch {
    return null
  }
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const name = (error as { name?: unknown }).name
  if (name === 'TimeoutError' || name === 'AbortError') return true
  const code = (error as { code?: unknown }).code
  if (code === 'ETIMEDOUT' || code === 'ESOCKETTIMEDOUT' || code === 'ABORT_ERR') return true
  const message = (error as { message?: unknown }).message
  return typeof message === 'string' && /timed?\s*out|timeout/i.test(message)
}

/** 状态码大类（仅在「没有宿主错误包」时兜底用；423 不走这里，见 `describeHostError`）。 */
function statusKind(status: number): HostErrorKind {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not-found'
  if (status === 409) return 'conflict'
  if (status >= 400 && status < 500) return 'client'
  if (status >= 500) return 'server'
  return 'unknown'
}

/** 无描述符时的重试判断：5xx / 超时 / 断连可重试；其余不猜。 */
function defaultRetryable(kind: HostErrorKind): boolean {
  return kind === 'server' || kind === 'timeout' || kind === 'network'
}

/**
 * 把一次失败应答收成稳定形状。**不抛异常**（任何输入都有返回值）。
 *
 * 判定顺序（顺序本身是契约，改动即破坏客户端分流）：
 *  1. `transportError` 在 → `timeout` / `network`（没有应答可读，不假装读到了业务码）。
 *  2. 非 2xx + 宿主错误包里有 `code` → 按 code 精确分类；未知 code → `unknown` 且保留原文。
 *  3. 其余 → 按状态码大类兜底，**但 423 必须留白**：状态码单独不能证明「是被锁挡的」，
 *     反代/网关的 423 错误页与宿主写入门是两回事，误判成 lock 会把用户引向「等一会」。
 */
export function describeHostError(input?: HostErrorInput): HostErrorView {
  const httpStatus = normalizeStatus(input?.httpStatus)
  const body = classifyBody(input?.body)
  const snippet = makeSnippet(input?.body)

  const transportError = input?.transportError
  if (transportError !== undefined && transportError !== null) {
    const kind: HostErrorKind = isTimeoutError(transportError) ? 'timeout' : 'network'
    return {
      ok: false,
      kind,
      httpStatus,
      code: null,
      serverMessage: null,
      bodyKind: body.kind,
      snippet,
      reasonKey: null,
      hintKey: null,
      retryable: defaultRetryable(kind),
    }
  }

  const code = body.record === null ? null : textField(body.record, 'code')
  const serverMessage = body.record === null ? null : textField(body.record, 'error')

  // 2xx 里出现 `{error, code}` 是陌生形状，不是业务拒绝（与 sync-api 的 `status >= 400` 判据同源）。
  const rejectionStatus = httpStatus === null || httpStatus >= 400
  if (code !== null && rejectionStatus) {
    const descriptor = MUTATION_REJECTION_DESCRIPTORS[code]
    if (descriptor !== undefined) {
      return {
        ok: false,
        kind: descriptor.kind,
        httpStatus,
        code,
        serverMessage,
        bodyKind: body.kind,
        snippet,
        reasonKey: descriptor.reasonKey,
        hintKey: descriptor.hintKey,
        retryable: descriptor.retryable,
      }
    }
    return {
      ok: false,
      kind: 'unknown',
      httpStatus,
      code,
      serverMessage,
      bodyKind: body.kind,
      snippet,
      reasonKey: null,
      hintKey: null,
      retryable: false,
    }
  }

  const kind: HostErrorKind = httpStatus !== null && httpStatus >= 400 && httpStatus !== 423
    ? statusKind(httpStatus)
    : 'unknown'
  return {
    ok: false,
    kind,
    httpStatus,
    code,
    serverMessage,
    bodyKind: body.kind,
    snippet,
    reasonKey: null,
    hintKey: null,
    retryable: defaultRetryable(kind),
  }
}
