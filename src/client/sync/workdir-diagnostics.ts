/**
 * 工作副本自检结果 → **可区分**的诊断条目（SYNC-DIAG-01，2026-12-12）。
 *
 * ## 为什么需要这个模块
 * 修前 `WorkDirCard` 的「明细」弹窗只判「有没有 workDir」，而自检失败回的是 `{ error }`（没有 facts）：
 * 于是弹窗把「路径」「origin」两行都渲染成同一句 `workdir.unknown`（「读不出工作副本状态」）——
 * 用户看到同一句话出现两遍，真正的原因（自检超时 / git 报错 / 只是还没回来）在数据里却一个字都没显示。
 * `workdirStateKey` 同样把「error 存在」与「facts 缺失」归成同一个键，两种**不同**的失败被合并成一句状态文案。
 *
 * 本模块把这件事拆成**判别联合**：每个分支给出
 *  - `stage`：失败/成功发生在哪一步（互不重叠的标识，供埋点、单测与条件渲染用）；
 *  - `reasonKey`：**用户可读原因**的 i18n 键（每类一句自己的话，**不许**回落成状态标签 `workdir.unknown`）；
 *  - `fields`：可展示事实（路径 / origin / 错误码），**缺什么就在 `missing` 里明确列出**，不留空也不伪造；
 *  - `nextStep`：下一步出口，`key` 只指向**已有**入口（重试探测 / 重指向仓库地址 / 重新克隆），
 *    日志排查走 `hintKey`（既有 `workdir.unreadableHint` 的文案里本来就写了「看 DSH 日志」），不发明新按钮。
 *
 * ## 纪律
 * - **纯函数**：同步、无 I/O、无全局状态、不改入参、不引依赖（只用 `security/redaction` 的既有 `redact`）。
 * - **脱敏在出口**：任何可能来自宿主/远端/用户的文本（路径、origin、错误 message 与 code）返回前一律过 `redact()`；
 *   远端 URL 里的 userinfo（`https://oauth2:<token>@host`）与 `token=` 一类 query 由此掩码。
 * - **返回值不带凭据字段**：`WorkDirDiagnostics` 里没有任何 token/password 类字段，脱敏后的文本也只是展示副本。
 */

import { redact } from '../../security/redaction.ts'

/* ---------------------------------------------------------------- 入参形状 */

/**
 * 自检事实的**宽松**入参形状：只声明本模块真正读取的字段。
 *
 * 用结构类型而不是 `SyncWorkDirFacts`：① 少一层对 `sync-api.ts` 的耦合（那边正被另一位在改）；
 * ② 允许「字段部分缺失」的真实输入（`facts: {}` / `path: ''` / `origin: null`）直接进函数，
 * 由 `stage` 如实说出缺哪一段，而不是在调用点先补一堆 `??` 把差异抹平。
 */
export interface WorkDirFactsInput {
  /** 工作副本路径（读不出/未给出 → null 或缺省） */
  readonly path?: string | null
  /** `.git` 是否存在（`false` 才代表「还没克隆」；缺省 = 不知道） */
  readonly exists?: boolean | null
  /** 当前 origin（读不出 → null） */
  readonly origin?: string | null
  /** fetch / push 地址是否都已跟随 repoUrl（缺省 = 不知道） */
  readonly match?: boolean | null
}

/** 自检错误：宿主可能回字符串，也可能回 `{ message, code }`（或 Error 实例，结构同形）。 */
export type WorkDirErrorInput =
  | string
  | { readonly message?: string | null; readonly code?: string | null }
  | null
  | undefined

/** `GET /sync/status` 的 `workDir` 字段（`{ facts }` 成功 / `{ error }` 读不出）及其外层包裹。 */
export interface WorkDirDiagnosticsInput {
  readonly workDir?: { readonly facts?: WorkDirFactsInput | null; readonly error?: WorkDirErrorInput } | null
}

/* ---------------------------------------------------------------- 出参形状 */

/**
 * 诊断阶段（互斥、可判别）。命名口径：`probe-*` = 自检本身没给出结论；`facts-*` = 有结论但字段不全；
 * `workdir-*` = 结论完整（缺失 / 未跟随 / 已跟随）。
 */
export type WorkDirDiagStage =
  /** ① facts 缺失且无 error：自检结果还没回来（首次加载中 / 请求超时前） */
  | 'probe-pending'
  /** ② 自检报了错：读不出 ≠ 不存在 */
  | 'probe-failed'
  /** ③ facts 明确说 `.git` 不存在：尚未创建（首次同步才 clone） */
  | 'workdir-missing'
  /** ④ 有 facts，但 `exists` / `match` 这一段没给：连结论都拼不出来 */
  | 'facts-incomplete'
  /** ⑤ 有 facts，但路径缺失/为空：展示不出工作副本在哪 */
  | 'facts-partial-path'
  /** ⑥ 有 facts、路径可读，但 origin 缺失：不知道它跟着哪个远端 */
  | 'facts-partial-origin'
  /** ⑦ 齐全，但 origin 未跟随当前仓库地址 */
  | 'workdir-mismatch'
  /** ⑧ 齐全且已跟随 */
  | 'workdir-ok'

/** 可展示事实。`null` = 该字段确实取不到（不是空串），`missing` 是同一条事实的显式清单。 */
export interface WorkDirDiagFields {
  /** 工作副本路径（已脱敏） */
  readonly path: string | null
  /** 当前 origin（已脱敏） */
  readonly origin: string | null
  /** 自检错误码（已脱敏；宿主没给 / 自检成功 → null） */
  readonly errorCode: string | null
  /** 缺失的**事实字段**清单（前端逐项标「缺」，不再拿一句话糊住两行）；错误码只在自检失败时才有意义，不列入 */
  readonly missing: readonly ('path' | 'origin')[]
}

/** 出口类型只列**已有**入口；`none` = 这一类没有该点的按钮（比如已跟随 / 尚未创建）。 */
export type WorkDirExitEntry = 'retryProbe' | 'relink' | 'reclone' | 'none'

export interface WorkDirNextStep {
  readonly entry: WorkDirExitEntry
  /** 入口文案键（`none` 时 null）；只允许既有键，见 `EXISTING_ENTRY_KEYS` */
  readonly key: string | null
}

export interface WorkDirDiagnostics {
  readonly stage: WorkDirDiagStage
  /** 徽章语义：`ok` 绿 / `info` 中性 / `warn` 黄（读不出既不是成功也不是失败） */
  readonly severity: 'ok' | 'info' | 'warn'
  /** 用户可读原因的 i18n 键：每类一句自己的话，**不得**回落成状态标签 */
  readonly reasonKey: string
  /** 出口说明的 i18n 键（既有 `workdir.unreadableHint`：解释「为什么读不出 + 去看 DSH 日志」）；无则 null */
  readonly hintKey: string | null
  readonly fields: WorkDirDiagFields
  /** 已脱敏的错误原文（宿主没给 message → null；要看错误码请读 `fields.errorCode`） */
  readonly detail: string | null
  readonly nextStep: WorkDirNextStep
}

/* ---------------------------------------------------------------- 键表 */

/**
 * 本模块会返回的原因键。**只有这些 `reasonKey` 需要新增**（`workdir.diag.*`，文案由共享文件作者落进
 * `sync-locales.ts`）；出口一律复用既有键，避免出现点了没反应的死按钮。
 */
export const WORKDIR_DIAG_REASON_KEYS = {
  pending: 'workdir.diag.pendingReason',
  failed: 'workdir.diag.failedReason',
  missing: 'workdir.diag.missingReason',
  incomplete: 'workdir.diag.incompleteReason',
  pathUnavailable: 'workdir.diag.pathUnavailableReason',
  originUnavailable: 'workdir.diag.originUnavailableReason',
  mismatch: 'workdir.diag.mismatchReason',
  /** 已跟随：直接复用既有状态键（它就是结论，不需要第二句话） */
  ok: 'workdir.match',
} as const

/** 已有入口的文案键（`workdir.*` 现成键；单测钉住本模块不会返回自造键）。 */
export const EXISTING_ENTRY_KEYS = {
  retryProbe: 'workdir.retryProbe',
  relink: 'workdir.relink',
  reclone: 'workdir.reclone',
} as const

/** 出口说明：既有「读不出」长文案（内含「看 DSH 日志」这一步）。 */
const UNREADABLE_HINT_KEY = 'workdir.unreadableHint'

const NO_STEP: WorkDirNextStep = { entry: 'none', key: null }

/* ---------------------------------------------------------------- 脱敏与归一 */

/** 统一出口脱敏（`redact` 幂等：重复调用不改变结果，可安全套多层）。 */
function mask(text: string): string {
  return redact(text)
}

/** 非空字符串才算「有值」；空白串与空串一律当缺失（避免弹窗里出现一行空白）。 */
function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * 从自然语言里挖出错误码（`code=EACCES` / `(code: ENOENT)` / `errno EPERM`）。
 *
 * 只认「code / errno」前有分隔符或行首、后跟可选 `=`/`:` 与 `[A-Za-z][\w]{1,31}` 的形态：
 * 路径里的 `\code\` 因为 `code` 紧跟 `\` 不会命中，`mycode=1` 因为前一个字符是字母也不会命中。
 */
const ERROR_CODE_RE = /(?:^|[\s([{,;:'"])(?:code|errno)[ \t]*[=:]?[ \t]*([A-Za-z][A-Za-z0-9_]{1,31})/i

function codeFromText(text: string): string | null {
  const hit = ERROR_CODE_RE.exec(text)
  return hit?.[1] ?? null
}

interface NormalizedError {
  readonly message: string | null
  readonly code: string | null
}

/**
 * 错误入参 → `{ message, code }`（两者都可能为 null）。
 *
 * 兼容三种真实形状：宿主回字符串、回 `{ message, code }`、抛 Error 实例（结构上等价于 `{ message }`）。
 * 只有 code 没有 message 时也要能取出 code —— 否则「读不出」又退化成一句无信息量的话。
 */
function normalizeError(error: WorkDirErrorInput): NormalizedError {
  if (error === null || error === undefined) return { message: null, code: null }
  if (typeof error === 'string') {
    const message = textOrNull(error)
    return { message, code: message === null ? null : codeFromText(message) }
  }
  const message = textOrNull(error.message)
  const code = textOrNull(error.code) ?? (message === null ? null : codeFromText(message))
  return { message, code }
}

function isFactsObject(value: unknown): value is WorkDirFactsInput {
  return typeof value === 'object' && value !== null
}

/** 组装一条诊断条目（唯一构造点：所有分支都从这里出去，脱敏不会被某个分支漏掉）。 */
function makeDiag(
  stage: WorkDirDiagStage,
  severity: WorkDirDiagnostics['severity'],
  reasonKey: string,
  parts: {
    readonly path?: string | null
    readonly origin?: string | null
    readonly errorCode?: string | null
    readonly detail?: string | null
    readonly nextStep?: WorkDirNextStep
    readonly hintKey?: string | null
  },
): WorkDirDiagnostics {
  const path = textOrNull(parts.path)
  const origin = textOrNull(parts.origin)
  const errorCode = textOrNull(parts.errorCode)
  const detail = textOrNull(parts.detail)
  const missing: ('path' | 'origin')[] = []
  if (path === null) missing.push('path')
  if (origin === null) missing.push('origin')
  return {
    stage,
    severity,
    reasonKey,
    hintKey: parts.hintKey ?? null,
    fields: {
      path: path === null ? null : mask(path),
      origin: origin === null ? null : mask(origin),
      errorCode: errorCode === null ? null : mask(errorCode),
      missing,
    },
    detail: detail === null ? null : mask(detail),
    nextStep: parts.nextStep ?? NO_STEP,
  }
}

/* ---------------------------------------------------------------- 主函数 */

/**
 * 工作副本 facts/error → 可区分诊断条目。
 *
 * 返回 `null` 的唯一情形与既有 `workdirDetail` 对齐：**压根没有 workDir**（非 git 通道 / 未配置）——
 * 那种场景下调用方本来就不渲染这一区，给它编一条诊断只会制造假问题。
 *
 * 判定顺序即优先级（先问「有没有结论」，再问「结论里缺哪段」）：
 * ① facts 缺失 + 无 error → `probe-pending`（还没回来，**不是**读不出）
 * ② error 有值 → `probe-failed`（读不出，带 message/code）
 * ③ facts.exists === false → `workdir-missing`（明确不存在，首次同步才 clone）
 * ④ facts.exists 未给 → `facts-incomplete`
 * ⑤ path 缺失 → `facts-partial-path`
 * ⑥ origin 缺失 → `facts-partial-origin`
 * ⑦ match === true → `workdir-ok`；match === false → `workdir-mismatch`；match 未给 → `facts-incomplete`
 */
export function buildWorkDirDiagnostics(
  input: WorkDirDiagnosticsInput | null | undefined,
): WorkDirDiagnostics | null {
  const workDir = input?.workDir ?? null
  if (workDir === null) return null

  const error = normalizeError(workDir.error)
  const factsInput: unknown = workDir.facts
  const facts = isFactsObject(factsInput) ? factsInput : null

  if (facts === null) {
    // ② error 有值：读不出，但**有原因**（宿主原文 + 错误码，两者都过脱敏）
    if (error.message !== null || error.code !== null) {
      return makeDiag('probe-failed', 'warn', WORKDIR_DIAG_REASON_KEYS.failed, {
        errorCode: error.code,
        detail: error.message,
        nextStep: { entry: 'retryProbe', key: EXISTING_ENTRY_KEYS.retryProbe },
        hintKey: UNREADABLE_HINT_KEY,
      })
    }
    // ① 既没 facts 也没 error：自检结果还没回来（首次加载 / 请求超时前）——与 ② 是两件事，键也不同
    return makeDiag('probe-pending', 'info', WORKDIR_DIAG_REASON_KEYS.pending, {
      nextStep: { entry: 'retryProbe', key: EXISTING_ENTRY_KEYS.retryProbe },
    })
  }

  const path = textOrNull(facts.path)
  const origin = textOrNull(facts.origin)
  /** 有 facts 时错误码没有意义（读数成功），一律 null —— 不把「没报错」说成「缺错误码」。 */
  const errorCode: string | null = null

  // ③ 明确不存在：路径可能仍然给了（目录在但不是仓库），origin 通常为空 —— 不把「没有」说成「读不出」
  if (facts.exists === false) {
    return makeDiag('workdir-missing', 'info', WORKDIR_DIAG_REASON_KEYS.missing, {
      path,
      origin,
      errorCode,
      nextStep: NO_STEP,
    })
  }

  // ④ 「在不在」都没给：什么都判不了，但已给的字段仍然展示
  if (facts.exists !== true) {
    return makeDiag('facts-incomplete', 'warn', WORKDIR_DIAG_REASON_KEYS.incomplete, {
      path,
      origin,
      errorCode,
      nextStep: { entry: 'retryProbe', key: EXISTING_ENTRY_KEYS.retryProbe },
      hintKey: UNREADABLE_HINT_KEY,
    })
  }

  // ⑤ 路径缺失：工作副本在哪都说不出来
  if (path === null) {
    return makeDiag('facts-partial-path', 'warn', WORKDIR_DIAG_REASON_KEYS.pathUnavailable, {
      path,
      origin,
      errorCode,
      nextStep: { entry: 'retryProbe', key: EXISTING_ENTRY_KEYS.retryProbe },
      hintKey: UNREADABLE_HINT_KEY,
    })
  }

  // ⑥ origin 缺失：路径可信，但不知道它跟着哪个远端
  if (origin === null) {
    return makeDiag('facts-partial-origin', 'warn', WORKDIR_DIAG_REASON_KEYS.originUnavailable, {
      path,
      origin,
      errorCode,
      nextStep: { entry: 'retryProbe', key: EXISTING_ENTRY_KEYS.retryProbe },
      hintKey: UNREADABLE_HINT_KEY,
    })
  }

  // ⑦ match 未给：字段不全，不冒充「已跟随」
  if (facts.match !== true && facts.match !== false) {
    return makeDiag('facts-incomplete', 'warn', WORKDIR_DIAG_REASON_KEYS.incomplete, {
      path,
      origin,
      errorCode,
      nextStep: { entry: 'retryProbe', key: EXISTING_ENTRY_KEYS.retryProbe },
      hintKey: UNREADABLE_HINT_KEY,
    })
  }

  // ⑧ 齐全但 origin 仍指旧地址：出口是「重指向仓库地址」（既有入口）
  if (facts.match === false) {
    return makeDiag('workdir-mismatch', 'warn', WORKDIR_DIAG_REASON_KEYS.mismatch, {
      path,
      origin,
      errorCode,
      nextStep: { entry: 'relink', key: EXISTING_ENTRY_KEYS.relink },
    })
  }

  // ⑨ 已跟随：结论即状态标签本身
  return makeDiag('workdir-ok', 'ok', WORKDIR_DIAG_REASON_KEYS.ok, { path, origin, errorCode })
}
