/**
 * 布局层统一出口（`common/layout/`，2026-12-09）。
 *
 * 七件的依赖顺序：PageHeader → Toolbar → SectionCard（页面骨架三件套，每个页面第一眼就是它们）
 * → TwoColumn → RowList → Drawer → DiffView（具体形态）。
 *
 * 纪律：这七件**只准布局**（flex / grid / gap / 顺序），不写颜色、字号、控件尺寸、圆角 ——
 * 那是 `config-manager.module.css` 里原子/复合类的职责（`css-layout-only-guard.test.ts` 守）。
 * 样式仍只进 `src/client/config-manager.module.css`，类名走 CSS Modules。
 */
export { PageHeader } from './PageHeader.tsx'
export type { PageHeaderProps } from './PageHeader.tsx'
export { Toolbar } from './Toolbar.tsx'
export type { ToolbarProps } from './Toolbar.tsx'
export { SectionCard } from './SectionCard.tsx'
export type { SectionCardProps } from './SectionCard.tsx'
export { TwoColumn } from './TwoColumn.tsx'
export type { TwoColumnProps } from './TwoColumn.tsx'
export { RowList } from './RowList.tsx'
export type { RowListProps, RowListItem } from './RowList.tsx'
export { Drawer } from './Drawer.tsx'
export type { DrawerProps } from './Drawer.tsx'
export { DiffView } from './DiffView.tsx'
export type { DiffViewProps } from './DiffView.tsx'
