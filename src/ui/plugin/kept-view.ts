/**
 * 「保留的插件（N）+ 为什么没删」的**展示模型**（issue #176，纯函数、零 I/O、不依赖 React）。
 *
 * 数据侧早在 #132 / #145 就判好了「哪些插件不删、为什么」（`sync/plugin-removals.ts` 的
 * `kept` / `conflicts`），但直到 #176 之前全仓没有消费点 —— 数据有、出口无，用户看到删除清单
 * 却看不到「那些没被删的又是什么情况」。本模块就是那个出口的可测部分。
 *
 * 三条口径（照 issue #176 定稿，别在渲染侧另立一套）：
 *  1. **只逐条列 4 类真保留原因**（self / bundles-only / not-installed / switch-off）——
 *     它们都是「有理由地不删」，用户需要逐项知道为什么。
 *  2. `still-in-remote` **折成一句汇总**（含条数）：远端仍然装着它 ⇒ 本轮本来就没有任何删除动作，
 *     这不是「保留原因」而是「无需动作」，逐条列出来只会淹掉真正的保留项。全节只出现一次。
 *  3. **版本方向必须是真实数据**：只有两侧版本都能证明且**不相等**时才拼 `0.5.1 → 0.5.3`；
 *     缺一侧或两侧相等就只写原因，绝不拿空串 / 远端版本 / 「最新」之类的字眼补位。
 *     版本改变（`version-changed`）落在 `conflicts` 而不是 `kept`，但语义上同样是「这个插件留下了
 *     等你判断」，因此也进本节（渲染侧按 reason 区分文案即可）。
 *
 * 空清单**不出节**：`isEmpty === true` 时本模块连 `t` 都不调，`copyText` 为空串 ——
 * 一个「保留 0 个」的空卡片比不显示更糟。
 *
 * 文案：本模块只产出**词典键 + 已本地化文本**（`translate` 由调用方注入，与
 * `ui/session-issue-labels.ts` 同一手法），不硬编码任何用户可见文案。
 */
import type { PluginRemovalKeptReason } from '../../sync/plugin-removals.ts'

/**
 * 一行保留项的展示原因。
 *
 * = 数据侧的 4 类真保留原因（去掉 `still-in-remote`，它折成汇总句）+ `version-changed`
 * （来自 `conflicts`：本机版本改过，于是不替用户删）。`satisfies` 保证新增原因时 typecheck 红灯。
 */
export type PluginKeptRowReason = Exclude<PluginRemovalKeptReason, 'still-in-remote'> | 'version-changed'

/** 展示原因 → 词典键（config-manager-sync 命名空间，落位由队长在 `sync-locales.ts` 完成）。 */
export const PLUGIN_KEPT_REASON_KEYS = {
  'version-changed': 'sync.pluginKept.reason.versionChanged',
  self: 'sync.pluginKept.reason.self',
  'bundles-only': 'sync.pluginKept.reason.bundlesOnly',
  'switch-off': 'sync.pluginKept.reason.switchOff',
  'not-installed': 'sync.pluginKept.reason.notInstalled',
} as const satisfies Record<PluginKeptRowReason, string>

export type PluginKeptReasonTextKey = (typeof PLUGIN_KEPT_REASON_KEYS)[PluginKeptRowReason]

/** 节标题 / 汇总句 / 复制按钮 / 版本方向模板的词典键（参数见本文件末尾的「键清单」注释）。 */
export const PLUGIN_KEPT_TEXT = {
  title: 'sync.pluginKept.title',
  stillInRemote: 'sync.pluginKept.stillInRemote',
  copy: 'sync.pluginKept.copy',
  versionArrow: 'sync.pluginKept.versionArrow',
} as const

export type PluginKeptTextKey = PluginKeptReasonTextKey | (typeof PLUGIN_KEPT_TEXT)[keyof typeof PLUGIN_KEPT_TEXT]

/** 注入式翻译（签名与 `TranslateNS<'config-manager-sync'>` 兼容，params 用 unknown 对齐）。 */
export type PluginKeptTranslate = (key: PluginKeptTextKey, params?: Record<string, unknown>) => string

/**
 * 行序：先「需要你判断的」（版本改过），再「系统主动不删」（自身 / 外壳层），
 * 再「你自己关着开关」，最后「本机根本没有它」。同组内按包名升序 ⇒ 输出稳定、可断言。
 */
const ROW_ORDER: readonly PluginKeptRowReason[] = [
  'version-changed',
  'self',
  'bundles-only',
  'switch-off',
  'not-installed',
]

export interface PluginKeptRow {
  readonly name: string
  readonly reason: PluginKeptRowReason
  readonly reasonKey: PluginKeptReasonTextKey
  /** 已本地化的原因（不含包名与版本） */
  readonly reasonText: string
  /** 版本方向（`0.5.1 → 0.5.3`）；两侧版本缺一或相等时**没有**这个字段 */
  readonly versionArrow?: string
  /** 整行可复制文本：`包名 · 原因[ · 版本方向]`（复制粒度是整节，逐行只为渲染） */
  readonly line: string
}

export interface PluginKeptView {
  /** 本节总条数 = 逐条行数 + still-in-remote 条数（与标题里的 N 同源） */
  readonly total: number
  /** 逐条保留项（最多 5 组 reason，同组内按名升序） */
  readonly rows: readonly PluginKeptRow[]
  /** 远端仍装着、本轮无动作的条数（只以汇总句出现，绝不逐条列） */
  readonly stillInRemote: number
  /** 汇总句；`stillInRemote === 0` 时为 null（不渲染空句） */
  readonly summary: string | null
  readonly title: string
  readonly copyLabel: string
  /** 整段可复制文本（一次复制整节）；空清单为空串 */
  readonly copyText: string
  /** true = 空清单：渲染侧**整节不出现**（不是「保留 0 个」） */
  readonly isEmpty: boolean
}

export interface PluginKeptInput {
  /**
   * 本轮保留项（缺省 = 没有计划）。
   *
   * 为什么按**线上形状**收（`reason: string`）而不是计划里的联合类型：这一节吃的是
   * 应用结果 JSON（宿主 / 旧版本 / 未来新增原因码都在内），按联合类型收会让调用方
   * 为了通过类型检查去伪造一个 `reason`。未知原因码在下面 `isRowReason` 处被丢掉，
   * 不会渲染成 `[object Object]`。
   */
  readonly kept?: readonly { name: string; reason: string; ancestorVersion?: string; localVersion?: string }[] | undefined
  /** 待人工确认项（远端删了、本机改过版本）：只要名字与两侧版本，不要求 `reason` 字段 */
  readonly conflicts?: readonly { name: string; ancestorVersion: string; localVersion: string; reason?: string }[] | undefined
}

/** 自有键判定：脏数据（`__proto__` / 未来新增码）一律不进本节，而不是渲染成 `[object Object]`。 */
function isRowReason(reason: string): reason is PluginKeptRowReason {
  return Object.prototype.hasOwnProperty.call(PLUGIN_KEPT_REASON_KEYS, reason)
}

/**
 * 版本方向：两侧都**有值且不相等**才成立。
 *
 * 相等时返回 undefined —— 「0.5.3 → 0.5.3」不携带任何信息，写出来只会让人以为版本动过。
 * 空串沿用数据侧「版本未知」的表示，同样不算证据。
 */
function arrowOf(
  translate: PluginKeptTranslate,
  from: string | undefined,
  to: string | undefined,
): string | undefined {
  if (from === undefined || to === undefined) return undefined
  if (from === '' || to === '' || from === to) return undefined
  return translate(PLUGIN_KEPT_TEXT.versionArrow, { from, to })
}

function rowOf(
  translate: PluginKeptTranslate,
  name: string,
  reason: PluginKeptRowReason,
  versionArrow: string | undefined,
): PluginKeptRow {
  const reasonKey = PLUGIN_KEPT_REASON_KEYS[reason]
  const reasonText = translate(reasonKey)
  const parts = [name, reasonText]
  if (versionArrow !== undefined) parts.push(versionArrow)
  return {
    name,
    reason,
    reasonKey,
    reasonText,
    ...(versionArrow === undefined ? {} : { versionArrow }),
    line: parts.join(' · '),
  }
}

/**
 * 造出本节展示模型。
 *
 * 只读输入、不改入参；同名条目只留一行（`conflicts` 优先 —— 那一条既有版本方向又是用户要裁决的），
 * 于是「保留」与「待裁决」不会对同一个包各说一遍。
 */
export function buildPluginKeptView(input: PluginKeptInput, translate: PluginKeptTranslate): PluginKeptView {
  /** name → 行；Map 保留插入序，最终由 ROW_ORDER + 包名重排 */
  const rows = new Map<string, PluginKeptRow>()
  let stillInRemote = 0;

  for (const conflict of input.conflicts ?? []) {
    if (conflict === null || typeof conflict !== 'object') continue
    const name = conflict.name
    if (typeof name !== 'string' || name === '') continue
    rows.set(
      name,
      rowOf(translate, name, 'version-changed', arrowOf(translate, conflict.ancestorVersion, conflict.localVersion)),
    )
  }

  for (const kept of input.kept ?? []) {
    if (kept === null || typeof kept !== 'object') continue
    const name = kept.name
    if (typeof name !== 'string' || name === '') continue
    if (kept.reason === 'still-in-remote') {
      stillInRemote += 1
      continue
    }
    if (!isRowReason(kept.reason)) continue
    if (rows.has(name)) continue
    rows.set(
      name,
      rowOf(translate, name, kept.reason, arrowOf(translate, kept.ancestorVersion, kept.localVersion)),
    )
  }

  const rank = new Map<PluginKeptRowReason, number>(ROW_ORDER.map((reason, index) => [reason, index] as const))
  const ordered = [...rows.values()].sort((left, right) => {
    const leftRank = rank.get(left.reason) ?? ROW_ORDER.length
    const rightRank = rank.get(right.reason) ?? ROW_ORDER.length
    if (leftRank !== rightRank) return leftRank - rightRank
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  })

  const total = ordered.length + stillInRemote
  if (total === 0) {
    // 空清单：一个键都不调，一个字都不产出（渲染侧据此整节不出现）。
    return { total: 0, rows: [], stillInRemote: 0, summary: null, title: '', copyLabel: '', copyText: '', isEmpty: true }
  }

  const title = translate(PLUGIN_KEPT_TEXT.title, { n: total })
  const summary = stillInRemote === 0
    ? null
    : translate(PLUGIN_KEPT_TEXT.stillInRemote, { n: stillInRemote })
  const copyText = [title, ...ordered.map((row) => row.line), ...(summary === null ? [] : [summary])].join('\n')
  return {
    total,
    rows: ordered,
    stillInRemote,
    summary,
    title,
    copyLabel: translate(PLUGIN_KEPT_TEXT.copy),
    copyText,
    isEmpty: false,
  }
}

/**
 * 键清单（交给 `sync-locales.ts` 落位；本模块只引用不定义文案）：
 *
 * | 键 | 参数 | 语义 |
 * |---|---|---|
 * | `sync.pluginKept.title` | `{n}` | 节标题：保留的插件（N） |
 * | `sync.pluginKept.copy` | — | 复制按钮（整节） |
 * | `sync.pluginKept.stillInRemote` | `{n}` | 汇总句：另有 N 个插件远端仍装着，本轮本来就没有删除动作 |
 * | `sync.pluginKept.versionArrow` | `{from}` `{to}` | 版本方向模板：`{from} → {to}` |
 * | `sync.pluginKept.reason.versionChanged` | — | 本机版本改过，不替你删 |
 * | `sync.pluginKept.reason.self` | — | 本插件自己 |
 * | `sync.pluginKept.reason.bundlesOnly` | — | 外壳层条目（由 DSH 安装位置解析） |
 * | `sync.pluginKept.reason.switchOff` | — | 「跟随远端删除」开关关着 |
 * | `sync.pluginKept.reason.notInstalled` | — | 本机没装 |
 */
