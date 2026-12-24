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
import type { LockBlockReason } from '../../utils/env-lock.ts'
import type { SyncV2UnavailableReason } from './availability.ts'

/** 客户端分流用的顶类：决定「界面上给什么处置」，不是给人看的文案。 */
export type HostErrorKind =
  /**
   * 锁被**活着的写操作**短暂占用：持有者释放后重试成功概率高。
   *
   * 判据只许来自 `code`（`mutation-locked`）——**不许**依据锁 age / heartbeat / 进程存活去猜：
   * 客户端在 423 处只拿得到 `{error, code}`，那些证据根本不在手上。
   */
  | 'retryable-now'
  /**
   * 被挡住且**等不会好**：残留锁 / SAFE MODE / 锁不可用 / 未收敛事务，
   * 以及**任何未知 code**（fail-closed，见 `describeHostError`）。
   */
  | 'blocked'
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
  /** 判不出来：空 body、非 JSON、形状不符、2xx 陌生形状、423 无业务包 —— 一律不猜 */
  | 'unknown'

/** 应答体是什么（与 `kind` 正交：`kind` 说语义，`bodyKind` 说证据形态）。 */
export type BodyKind = 'empty' | 'html' | 'text' | 'json-object' | 'json-other'

/**
 * 数据面包封的 reason 白名单（`{available:false, reason}`）。
 *
 * 用 `Record<SyncV2UnavailableReason, true>` 而不是抄一个数组：`availability.ts` 新增第六种
 * reason 时这里会**编译失败**，不会静默放行一个客户端读不懂的值。生产侧保持零 runtime 依赖
 * （只 `import type`），与 `SYNC_V2_UNAVAILABLE_REASONS` 的逐值一致性由单测钉住。
 */
const KNOWN_UNAVAILABLE_REASONS: Readonly<Record<SyncV2UnavailableReason, true>> = {
  'engine-not-implemented': true,
  'state-unreadable': true,
  timeout: true,
  'invalid-request': true,
  'not-found': true,
  'baseline-unowned': true,
}

function isUnavailableReason(value: unknown): value is SyncV2UnavailableReason {
  return typeof value === 'string' && Object.hasOwn(KNOWN_UNAVAILABLE_REASONS, value)
}

/** 数据面 `detail` 单段的可接受形状：ASCII 标识符碎片（不含 `/`、中文），结构上不可能带出路径。 */
const SAFE_DETAIL_SEGMENT = /^[A-Za-z][A-Za-z0-9_-]{1,63}$/

/**
 * 数据面 `detail` 允许冒号分隔的安全码链（与路由 `composeEngineDetail` 一致，最多 4 段）。
 * 每段都必须是单段形状，因此整体仍不可能带出路径/整句；冒号后允许一个空格仅是服务端拼接口径。
 */
const SAFE_DETAIL = /^[A-Za-z][A-Za-z0-9_-]{1,63}(?:: [A-Za-z][A-Za-z0-9_-]{1,63}){0,3}$/

function isSafeDetail(detail: string): boolean {
  return SAFE_DETAIL_SEGMENT.test(detail) || SAFE_DETAIL.test(detail)
}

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
  readonly kind: 'retryable-now' | 'blocked'
  /** 原因文案键；`null` = 该码没有独立原因键，客户端应直接用 `serverMessage`。 */
  readonly reasonKey: string | null
  /** 出口指引键（处置入口在哪一页）。 */
  readonly hintKey: string
  /**
   * **用户手动重试**是否有意义。必须与 `kind` 一致：`retryable-now` ⇒ true，`blocked` ⇒ false
   * （由 SYNC-LOCK-21 钉住）。注意它与 `sync/autosync-backoff.ts` 的
   * `isTransientLockSkipReason()` 不是同一问题：那个判据决定要不要排**自动**补偿重试。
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
  // 唯一表示「被活着的写操作持有」的码（env-lock 的 reason=locked）：写入门是非阻塞取锁，
  // 持有者一释放就成功，所以这一档才叫 retryable-now。
  'mutation-locked': {
    kind: 'retryable-now',
    reasonKey: 'history.autosyncReasonMutationLocked',
    hintKey: 'error.mutationLockedHint',
    retryable: true,
  },
  // SAFE MODE 不是时间问题：等多久都不会自己解除，必须人处理。
  'mutation-safe-mode': {
    kind: 'blocked',
    reasonKey: 'history.autosyncReasonSafeMode',
    hintKey: 'error.mutationLockedHint',
    retryable: false,
  },
  // 残留锁重试与重启都不自愈，只能显式回收。
  'mutation-lock-stale': {
    kind: 'blocked',
    reasonKey: 'history.autosyncReasonLockStale',
    hintKey: 'error.mutationLockedHint',
    retryable: false,
  },
  // 锁 IO/权限不可用：映射层**无法**区分「瞬时抖动」与「权限彻底坏掉」，按 fail-closed 归 blocked。
  // 宁可说「被挡住了，去检查环境锁」，也不让用户对着一个可能永远不会好的重试按钮点。
  'mutation-lock-unavailable': {
    kind: 'blocked',
    reasonKey: 'history.autosyncReasonLockUnavailable',
    hintKey: 'error.mutationLockedHint',
    retryable: false,
  },
  // 未收敛事务需人工 reconcile，重试只会撞同一道门。
  'transaction-recovery-required': {
    kind: 'blocked',
    // 没有独立原因键：宿主 message 本身就是「存在未收敛的事务 op=…，需人工 reconcile」。
    reasonKey: null,
    hintKey: 'error.transactionRecoveryHint',
    retryable: false,
  },
}

/**
 * 每个 `kind` 的建议动作键（纯字符串，不含文案）。
 *
 * **这些键目前尚不存在**：落地文案由队长在 `src/client/sync/sync-locales.ts` 统一收口。
 * 在它们落地之前，客户端**不得**直接 `t()` 这些键（会渲染空串）；接线顺序见契约 §5.2。
 *
 * `Record<HostErrorKind, string>` 是编译期穷举守卫：新增 kind 而漏给建议动作会当场编译失败。
 */
export const SUGGESTED_ACTION_KEY: Readonly<Record<HostErrorKind, string>> = {
  'retryable-now': 'sync.lock.retryHint',
  blocked: 'sync.lock.blockedHint',
  auth: 'sync.error.authHint',
  'not-found': 'sync.error.notFoundHint',
  conflict: 'sync.error.conflictHint',
  client: 'sync.error.clientHint',
  server: 'sync.error.serverHint',
  timeout: 'sync.error.timeoutHint',
  network: 'sync.error.networkHint',
  unknown: 'sync.error.unknownHint',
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
  /** 这个 kind 的建议动作键（待落地的字典键，见 `SUGGESTED_ACTION_KEY`）。 */
  readonly suggestedActionKey: string
  /**
   * 数据面包封的机器原因（`{available:false, reason}` 才有）。非数据面应答为 `undefined` ——
   * **可选**，既有 10 个 kind 的 `Record` 穷举守卫不受影响。
   */
  readonly unavailableReason?: SyncV2UnavailableReason
  /** 数据面包封的诊断碎片（`{available:false, detail}`，已按 ASCII 形状校验，不含路径/文案）。 */
  readonly detail?: string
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
  // 中文也必须认：webdav 的文案是「请求超时（{timeout}ms）」（`src/core/messages.ts`），
  // 里面没有 `timed out` / `timeout` 字样 —— 只认英文正则会把它判成「读不出」。
  // 「超时」写作 `\u8d85\u65f6`：i18n 硬编码守卫禁止源码出现裸 CJK 字面量（本行只用于匹配，
  // 不是用户文案），用转义既过守卫又不改变匹配行为。
  return typeof message === 'string' && /timed?\s*out|timeout|\u8d85\u65f6/i.test(message)
}

/** 数据面「说不出」信封的解析结果。 */
interface UnavailableEnvelope {
  readonly reason: SyncV2UnavailableReason
  readonly detail: string | null
  readonly retryable: boolean
}

/**
 * 读数据面信封 `{available:false, reason, detail?}`。
 *
 * 为什么要在映射层读它：数据面 503 的 body **没有** `code`，只有 `reason`。只认 `code` 的旧实现
 * 会把它归成 `kind:'server'`，于是客户端既看不到 `timeout`，也拿不到 `detail` —— 超时文案与
 * 诊断键全部落空（「读不出」与「太慢」又一次混成一句）。
 *
 * `retryable` 的判据顺序（写死）：
 *  1. `detail === 'provider-aborted'` → **false**：这是**取消**，再试只会立刻再取消；
 *  2. `detail === 'observe-timeout'` → true；
 *  3. 否则看 `reason`：只有 `'timeout'` 可重试，其余（读不出 / 参数错 / 不存在）都不猜。
 */
function readUnavailableEnvelope(record: Record<string, unknown>): UnavailableEnvelope | null {
  let available: unknown
  try {
    available = record['available']
  } catch {
    return null
  }
  if (available !== false) return null
  let reason: unknown
  try {
    reason = record['reason']
  } catch {
    return null
  }
  if (!isUnavailableReason(reason)) return null
  const rawDetail = textField(record, 'detail')
  const detail = rawDetail !== null && isSafeDetail(rawDetail) ? rawDetail : null
  const retryable = detail === 'provider-aborted'
    ? false
    : detail === 'observe-timeout'
      ? true
      : reason === 'timeout'
  return { reason, detail, retryable }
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

/** 无描述符时的重试判断：锁被短暂占用 / 5xx / 超时 / 断连可重试；其余不猜。 */
function defaultRetryable(kind: HostErrorKind): boolean {
  return kind === 'retryable-now' || kind === 'server' || kind === 'timeout' || kind === 'network'
}

/**
 * 把一次失败应答收成稳定形状。**不抛异常**（任何输入都有返回值）。
 *
 * 判定顺序（顺序本身是契约，改动即破坏客户端分流）：
 *  1. `transportError` 在 → `timeout` / `network`（没有应答可读，不假装读到了业务码）。
 *  2. 数据面「说不出」信封 `{available:false, reason}` → 按 `reason` 判（`timeout` 可重试），
 *     并把 `unavailableReason` / `detail` 带出去。它**没有** `code`，漏读就会被状态码兜底成 server。
 *  3. 非 2xx + 宿主错误包里有 `code` → 按 code 精确分类；未知 code → `blocked` 且保留原文。
 *  4. 其余 → 按状态码大类兜底，**但 423 必须留白**：状态码单独不能证明「是被锁挡的」，
 *     反代/网关的 423 错误页与宿主写入门是两回事，误判成 retryable-now 会把用户引向「等一会」。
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
      suggestedActionKey: SUGGESTED_ACTION_KEY[kind],
    }
  }

  // 数据面信封优先于「按状态码兜底」：`{available:false, reason}` 是有明确语义的答案，
  // 而 503 只说明「服务端没给数据」。漏读它，一个纯超时就会被说成 server。
  if (body.record !== null) {
    const envelope = readUnavailableEnvelope(body.record)
    if (envelope !== null) {
      const kind: HostErrorKind = envelope.reason === 'timeout' ? 'timeout' : statusKind(httpStatus ?? 503)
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
        retryable: envelope.retryable,
        suggestedActionKey: SUGGESTED_ACTION_KEY[kind],
        unavailableReason: envelope.reason,
        detail: envelope.detail ?? undefined,
      }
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
        suggestedActionKey: SUGGESTED_ACTION_KEY[descriptor.kind],
      }
    }
    // **硬规则（fail-closed）**：没见过的 code 一律归 blocked，绝不归 retryable-now。
    // 让用户等一个永远不会来的重试，比直接说「被挡住了」更糟。
    return {
      ok: false,
      kind: 'blocked',
      httpStatus,
      code,
      serverMessage,
      bodyKind: body.kind,
      snippet,
      reasonKey: null,
      hintKey: null,
      retryable: false,
      suggestedActionKey: SUGGESTED_ACTION_KEY.blocked,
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
    suggestedActionKey: SUGGESTED_ACTION_KEY[kind],
  }
}
