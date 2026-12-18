# 修复 RowList 行项越界（按钮贴右边框、分割线越界）

**Goal:** 让 `RowList` 行项宽度收在卡片内容区内，同步页「最近同步操作」与「未裁决冲突」两张卡片的按钮右侧留出与左侧一致的间距、分割线不再贴到或超出右边框。

**依据：** 用户 2026-12-17 截图反馈（「最近操作面板和裁决面板按钮与右边框的间距还有分割线的位置和大小」）；适用规则 `docs/architecture/client-ui-rules.md`、`AGENTS.md`。

## 0 已核实事实

- 两张卡都用 `RowList`（`src/client/sync/v2/SyncRecentUndoCard.tsx`、`SyncConflictResolveCard.tsx`），未传 `onSelect` ⇒ 行走 `<div>` 分支（`src/client/common/layout/RowList.tsx`）。
- `.rowListItem`（`src/client/styles/base/overlays.css:729`）有 `width: 100%` + `padding: 8px 10px`，但没有 `box-sizing: border-box`；仓库无全局 `box-sizing` 复位（`css-motion-guard.test.ts` 已记录该事实）。
- 截图实测（1113×789）：卡片边框 x=267..979；分割线 y=537 从 x=280 起，行项边框盒在卡外仍画到 x=986（超出右边框 7px）；撤销按钮右边框在 x≈976，距卡片右边框仅约 3px。
- `.rowListItem` 的 `<button>` 分支因浏览器 UA 默认 `border-box` 未暴露该问题，`<div>` 分支（两张卡片与历史页）暴露。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 给 `.rowListItem` 增加 `box-sizing: border-box` | 根因修复；行项外宽 = 卡片内容宽，左右内边距不撑出容器 |
| 2 | 不改 RowList 的 padding/行高/密度档位 | 修复后左右对称：文字与按钮距卡片边框同为 22px（卡 12 + 行 10），分割线两端各内缩 12px |
| 3 | 在 `layout-guard.test.ts` 加 `L-06` 源码级守卫（带负向自检） | 防止无全局 reset 下再次出现 `width:100% + padding` 撑出 |

## 2 改动面

- `src/client/styles/base/overlays.css`：`.rowListItem` 增加 `box-sizing: border-box;`。
- `src/client/common/layout/layout-guard.test.ts`：新增 L-06 守卫与负向自检。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]` 修复条目补一条；审计清单如变动则重生成。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 守卫测试先红（无 box-sizing）后绿；`.rowListItem` 含显式 `box-sizing: border-box` |
| AC2 | Chromium 夹具：两张卡片行项右边界 ≤ 卡片内边界；按钮右边框距卡片外边框 22px；分割线不再越界 |
| AC3 | 现有历史页 RowList 与其它卡片无布局回归；`npm run check:all`、相关测试通过 |

## 4 边界 / 风险

- `button.rowListItem` 原本即 border-box，改动不改变其尺寸；仅让 `div` 行项与按钮行项口径一致。
- 历史页（`HistoryPanel`）同样使用 `RowList`，修复后其分割线也收进卡片。

## 5 非目标

- 不调整卡片内边距、按钮尺寸、行高与密度档位。
- 不改 RowList 的 JSX 结构、hover/选中态。
