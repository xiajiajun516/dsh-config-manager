/**
 * 市场条目行 `⋯` 菜单的纯函数模型：**哪些项出现** 与 **每项点下去是什么意图**。
 *
 * 为什么单独成模块（而不是写在组件里）：
 *  1. 本仓库 React 侧没有组件测试框架，判据只有在纯函数里才能被 `node:test` 逐条钉住；
 *  2. 三个动作必须是**三种不同的意图**，否则「三个按钮弹同一个框」这种缺陷靠点击看不出来；
 *  3. 定稿裁决 2（2026-12-09）：行内只留 `更新` / `装回本地` / `⋯`，实心红「删除」收进菜单 ——
 *     菜单项的集合与顺序因此是**契约**，不能各处各写一份。
 *
 * 与 `environment/profile-row-menu.ts` 同构，差别只有一处：那里三个动作直接写 state 片段，
 * 这里返回**意图**（`MarketRowMenuIntent`）—— 因为市场面板的 state 字段属于组件自己的事，
 * 本模块不猜字段名，只保证「三个动作互不相同」可被断言。
 */

/** 菜单里可出现的三个动作（顺序即渲染顺序：打开仓库 → 查看收录 PR → 删除）。 */
export type MarketRowMenuAction = 'open-repo' | 'view-pr' | 'delete'

/** 一条菜单项。`separatorBefore` = 该项前画一条发丝线（危险分组前）。 */
export interface MarketRowMenuItem {
  id: MarketRowMenuAction
  /** 破坏性动作（菜单项标红 + 依赖现有 danger 语义色）。 */
  danger: boolean
  /** 该项之前是否插分隔线（只允许危险组前，见 `marketRowMenuItems`）。 */
  separatorBefore: boolean
}

/**
 * 行内能力 → 菜单项。删除**恒出现**（它是这一行唯一的破坏性出口），
 * 另两项按能力出现（仓库地址缺失就没有「打开仓库」）。
 */
export function marketRowMenuItems(caps: {
  openRepo: boolean
  viewPr: boolean
  delete: boolean
}): MarketRowMenuItem[] {
  const items: MarketRowMenuItem[] = []
  if (caps.openRepo) items.push({ id: 'open-repo', danger: false, separatorBefore: false })
  if (caps.viewPr) items.push({ id: 'view-pr', danger: false, separatorBefore: false })
  if (caps.delete) items.push({ id: 'delete', danger: true, separatorBefore: items.length > 0 })
  return items
}

/** 菜单项 → 字典键。**不含** `market.` 前缀以外的拼接，保证键名可静态检查。 */
export function marketRowMenuLabelKey(
  id: MarketRowMenuAction,
): 'market.openRepo' | 'market.viewPr' | 'market.delete' {
  switch (id) {
    case 'open-repo': return 'market.openRepo'
    case 'view-pr': return 'market.viewPr'
    case 'delete': return 'market.delete'
  }
}

/**
 * 点下某一项要产生的**意图**。三种意图的 `kind` 互不相同，且都带 `itemId` ——
 * 这是「三个 handler 不是同一个」的可断言证据（对照 `profile-row-menu.ts` 的写法）。
 */
export type MarketRowMenuIntent =
  | { kind: 'open-repo'; itemId: string }
  | { kind: 'view-pr'; itemId: string }
  | { kind: 'confirm-delete'; itemId: string }

export function marketRowMenuIntent(id: MarketRowMenuAction, itemId: string): MarketRowMenuIntent {
  switch (id) {
    case 'open-repo': return { kind: 'open-repo', itemId }
    case 'view-pr': return { kind: 'view-pr', itemId }
    case 'delete': return { kind: 'confirm-delete', itemId }
  }
}
