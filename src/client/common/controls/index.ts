/**
 * 控件层统一出口（`common/controls/`，2026-12-09）。
 *
 * 与 `common/ui.tsx`（16 个无状态原语）和 `common/layout/`（7 件页面骨架）并列：
 * 这里是**带业务语义的薄控件** —— 它们由原语与既有 CSS 类装配而成，不新增视觉体系。
 *
 * 已建三件：
 *   - `StatTile` / `StatTiles`：指标磁贴（复用 `.factCell` / `.factValue` / `.factLabel`）
 *   - `KeyValueList`：键值清单（同上，标签在前）
 *   - `SearchInput`：搜索框（复用 `.searchRow` / `.searchRowInput`，与历史页 `.historySearch` 并联同规则）
 *
 * 未建两件（本次裁决，理由见 DESIGN.md §6 组件名册）：
 *   - `Table`：`.dataTable` 已有 20+ 条规则与 6 种变体（sticky 表头 / 行悬停 / 选中 / 操作列 /
 *     数字列 / 暗色列 / 首屏逐行入场），再包一层 `Table` 只是给同一套 CSS 起第二个名字。
 *     新表格直接用 `.dataTable` 那一族类。
 *   - `Tooltip`：§7 已裁决「说明文字只有两个承载体 —— 原生 `title` 与常驻正文」，
 *     且 2026-11-14 把 71 处 ⓘ 自绘气泡整体下线。再建 Tooltip 等于把刚拆掉的那套装回来。
 */
export { StatTile, StatTiles } from './StatTile.tsx'
export type { StatTileProps, StatTilesProps } from './StatTile.tsx'
export { KeyValueList } from './KeyValueList.tsx'
export type { KeyValueListProps, KeyValueItem } from './KeyValueList.tsx'
export { SearchInput } from './SearchInput.tsx'
export type { SearchInputProps } from './SearchInput.tsx'
