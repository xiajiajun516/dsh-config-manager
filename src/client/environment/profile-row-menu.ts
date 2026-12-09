/**
 * 档案行 `⋯` 菜单的纯函数模型：**哪些项出现** 与 **每项点下去写什么状态**。
 *
 * 为什么单独成模块（而不是写在组件里）：
 *  1. 本仓库 React 侧没有组件测试框架，判据只有在纯函数里才能被 node:test 逐条钉住；
 *  2. 「残留行只留删除」是 cross-F3 的硬不变量（`profileRowCapabilities` 已经把判据集中），
 *     本模块只**消费**它，不再自行推断第二次 —— 两处各写一份判据就会分叉；
 *  3. 三个动作写的是**三种不同的 state 片段**（改不同的 target 名），必须能被断言区分开：
 *     「三个按钮都弹了同一个框」这种缺陷靠点击是看不出来的。
 */
import type { ProfileRowCapabilities } from '../../ui/profiles/dsh-profiles-view.ts'

export type ProfileRowMenuAction = 'duplicate' | 'rename' | 'delete'

export interface ProfileRowMenuItem {
  id: ProfileRowMenuAction
  /** 破坏性动作（菜单项标红 + 依赖现有 danger 语义色） */
  danger: boolean
}

/**
 * 菜单项顺序固定：复制 → 改名 → 删除。
 *
 * 删除**恒出现**（它是残留行的唯一动作，`profileRowCapabilities.delete` 恒 true —— 这里也不再用
 * caps 把守一次，否则就是同一判据写两遍）。
 */
export function profileRowMenuItems(caps: ProfileRowCapabilities): ProfileRowMenuItem[] {
  const items: ProfileRowMenuItem[] = []
  if (caps.duplicate) items.push({ id: 'duplicate', danger: false })
  if (caps.rename) items.push({ id: 'rename', danger: false })
  if (caps.delete) items.push({ id: 'delete', danger: true })
  return items
}

/** 菜单项 → 国际化键。**不含** `profiles.` 前缀以外的拼接，保证键名可静态检查。 */
export function profileRowMenuLabelKey(id: ProfileRowMenuAction): 'profiles.duplicate' | 'profiles.rename' | 'profiles.delete' {
  switch (id) {
    case 'duplicate': return 'profiles.duplicate'
    case 'rename': return 'profiles.rename'
    case 'delete': return 'profiles.delete'
  }
}

/**
 * 点下某一项要写进面板状态的片段。
 *
 * 三种动作写**互不相同**的字段（`copy*` / `rename*` / `delete*`），且都带 `error: null`
 * （清掉上一轮错误）。这份形状就是「三个 handler 不是同一个」的可断言证据。
 */
export interface ProfileRowMenuPatch {
  copyTargetName?: string
  copyValue?: string
  copyIncludeModules?: boolean
  renameTargetName?: string
  renameValue?: string
  deleteTargetName?: string
  deleteCurrentConfirmed?: boolean
  error: null
}

export interface ProfileRowMenuContext {
  /** 该行的档案名 */
  name: string
  /** 复制时的建议新名（由调用方用 `suggestCopyName` 在整张列表上算；这里只接收结果） */
  copyName: string
  /** 该档案是否已装 node_modules（复制时默认带上，与行内按钮原行为一致） */
  hasNodeModules: boolean
}

export function profileRowMenuPatch(id: ProfileRowMenuAction, ctx: ProfileRowMenuContext): ProfileRowMenuPatch {
  switch (id) {
    case 'duplicate':
      return {
        copyTargetName: ctx.name,
        copyValue: ctx.copyName,
        copyIncludeModules: ctx.hasNodeModules,
        error: null,
      }
    case 'rename':
      return { renameTargetName: ctx.name, renameValue: ctx.name, error: null }
    case 'delete':
      return { deleteTargetName: ctx.name, deleteCurrentConfirmed: false, error: null }
  }
}
