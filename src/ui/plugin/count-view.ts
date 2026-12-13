/**
 * 插件计数口径（issue #177）：备份里的「插件」分区**不含本插件自身**，市场「已安装(N)」含它。
 *
 * 成因只有一个落点：`src/adapters/plugins.ts:507` 在导出/预览时跳过 `selfName`
 * （缺省 `dsh-config-manager`，见 :419），于是同一台机器上两个数字天然差 1。
 * 界面上不给这句话，就会被读成「备份丢了一个插件」——本模块负责判定「该说不说、说什么、差值归谁」。
 *
 * 职责边界：零 I/O、零 React 依赖、不产出中文文案（文案在 client 字典
 * `overview.sections.pluginsExcludesSelf`，zh/en 两行）。调用方只拿「键 + 参数」去查字典。
 */

/** 适配器跳过自身的缺省包名（与 `src/adapters/plugins.ts:419` 的构造缺省值同口径）。 */
export const DEFAULT_PLUGIN_SELF_NAME = 'dsh-config-manager'

/** 带自身排除语义的分区（`SectionId` 里的插件分区）。 */
export const PLUGIN_SECTION = 'plugins'

/** 口径说明文案键：含「不含备份插件自身」语义（zh/en 由字典给）。 */
export const PLUGINS_EXCLUDES_SELF_KEY = 'overview.sections.pluginsExcludesSelf' as const

/** 本模块可能要求渲染的文案键（目前只有一句口径说明）。 */
export type PluginCountNoteKey = typeof PLUGINS_EXCLUDES_SELF_KEY

/**
 * 差值归因：
 * - `none` —— 不解释（数字对得上 / 只有备份条数 / 空清单）；
 * - `self` —— 差值 1 且自身确实在已装清单里，唯一解释就是自身被排除；
 * - `unexplained` —— 差值存在但甩不给自身（差 >1、备份反而更多、自身不在已装清单）；
 *   这一档**只说明口径**，不声称差值被解释完了。
 */
export type PluginCountAttribution = 'none' | 'self' | 'unexplained'

export interface PluginCountInput {
  /** 备份清单内条数（`plugins.json` 的 `plugins.length`；不含本插件自身） */
  backupCount: number
  /**
   * 本机已安装插件数（市场「已安装(N)」口径，含本插件自身）。
   * 不传 = 只做口径说明、不谈差值（总览 / 导出页拿不到市场数字，就是这条路径）。
   */
  installedCount?: number
  /** 被适配器跳过的自身包名；缺省 `DEFAULT_PLUGIN_SELF_NAME`（空串 = 适配器不过滤自身） */
  selfName?: string
  /** 已装清单里确实存在 `selfName` —— **只有它为 true** 才允许把差值归因到自身 */
  selfInstalled?: boolean
}

export interface PluginCountView {
  /** 已装数（未给 = null） */
  installedCount: number | null
  backupCount: number
  /** 差值 = 已装数 − 备份条数（未给已装数 = null） */
  diff: number | null
  attribution: PluginCountAttribution
  /** 归因成立时的包名（`attribution === 'self'` 时才有值） */
  attributedTo: string | null
  /** 要渲染的文案键；null = 这一行不出注记 */
  noteKey: PluginCountNoteKey | null
  /** 文案参数（`{self}` = 自身包名） */
  noteParams: { self: string }
}

/** 计数归一：缺省 / 非有限值 / 负数一律按不可用处理，避免 NaN 渗进文案。 */
function normalizeCount(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value)) return null
  return Math.max(0, Math.trunc(value))
}

/**
 * 判定插件计数的注记与差值归因。
 *
 * 三条硬规则（issue #177）：
 * 1. 空备份清单不出注记 —— 0 条时「少一条」不成立，写口径说明只会读成「差 1」；
 * 2. 差值为 0 不出注记 —— 数字对得上时再挂一句话就是噪音；
 * 3. 归因到自身必须同时满足「差 1」+「自身在已装清单里」+「selfName 非空」，
 *    其余情况一律 `unexplained`：宁可只说口径，也不把别的差值甩给自身。
 */
export function pluginCountView(input: PluginCountInput): PluginCountView {
  const self = input.selfName ?? DEFAULT_PLUGIN_SELF_NAME
  const backupCount = normalizeCount(input.backupCount) ?? 0
  const installedCount = normalizeCount(input.installedCount)
  const base = { installedCount, backupCount, attributedTo: null, noteParams: { self } }

  // 规则 1：空清单没有「少一条」可言
  if (backupCount === 0) {
    return {
      ...base,
      diff: installedCount === null ? null : installedCount - backupCount,
      attribution: 'none',
      noteKey: null,
    }
  }

  // 只有备份条数（总览 / 导出页）：只说口径，不谈差值
  if (installedCount === null) {
    return { ...base, diff: null, attribution: 'none', noteKey: PLUGINS_EXCLUDES_SELF_KEY }
  }

  const diff = installedCount - backupCount

  // 规则 2：对得上就别说话
  if (diff === 0) {
    return { ...base, diff, attribution: 'none', noteKey: null }
  }

  // 规则 3：差 1 且自身确实在清单里 —— 唯一解释就是「备份不含自身」
  if (diff === 1 && self !== '' && input.selfInstalled === true) {
    return { ...base, diff, attribution: 'self', attributedTo: self, noteKey: PLUGINS_EXCLUDES_SELF_KEY }
  }

  // 其余：口径照说（这句永远成立），但差值不归因给自身
  return { ...base, diff, attribution: 'unexplained', noteKey: PLUGINS_EXCLUDES_SELF_KEY }
}
