# Walkthrough — 修复 RowList 行项越界

> 状态：done

## 1 改动

- `src/client/styles/base/overlays.css`：`.rowListItem` 增加 `box-sizing: border-box;`（并注明无全局 `*{box-sizing}` 复位的原因）。
- `src/client/common/layout/layout-guard.test.ts`：新增 `L-06 RowList 行项必须 border-box` 与负向自检（正则在剥掉 CSS 注释后匹配，避免注释里的 `*{box-sizing}` 截断规则体）。
- `CHANGELOG.md`：`## [Unreleased]` 修复分组新增「列表行项不再撑出卡片边框」中英条目。
- 未改 RowList JSX、行高/密度、卡片 padding 或其他样式。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 回归守卫（先红后绿） | `node --test src/client/common/layout/layout-guard.test.ts` | 先 FAIL（`.rowListItem` 缺 `box-sizing: border-box`）；修复后 6/6 PASS |
| 视觉夹具（修复前） | `node .tmp/rowlist-card-check.mjs` | 两张卡片：`rowRight=752` 超出卡内右边界 8px；按钮右边框距卡片边框仅 2px；`rowComputedBoxSizing=content-box` |
| 视觉夹具（修复后） | `node .tmp/rowlist-card-check.mjs` + `read_image` 查看 `.tmp/visual-rowlist-cards.png` | 两张卡片：`rowRight=732`（卡内右边界 744，内缩 12px），`actionGapToCardBorder=22`（与左侧正文 `contentLeftGap=22` 对称），`rowComputedBoxSizing=border-box`；截图按钮与分割线均在卡片内 |
| 类型检查 / 构建 / 产物自检 | `npm run typecheck`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts` | PASS（`lib/client.js` 609.97 kB） |
| 全量门禁 | `npm run check:all` | PASS（exit 0） |
| 全量测试 | `npm test` | 9332 tests：9328 pass、0 fail、4 skipped（约 338s） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | L-06 先红后绿（6/6）；`.rowListItem` 含显式 `box-sizing: border-box` |
| AC2 | PASS | 夹具前后对比：按钮右间距 2px → 22px；行项右溢出 +8px → -12px，分割线不再越界；截图 `.tmp/visual-rowlist-cards.png` |
| AC3 | PASS | 历史页与两张卡片共用 RowList，同一规则修复；`npm run check:all` PASS；`npm test` 9332 项 0 fail |

## 4 决策 / 偏差（ruling）

- `Ruling: 只补 box-sizing: border-box — 不改行高/内边距数值 — 修复后左右对称（正文与按钮距边框 22px、分割线内缩 12px），属于原语本来口径`。

## 5 未验证 / 遗留

- 未在 DS Bot 桌面进程内实测；夹具使用 DSH 主题 CSS + 插件 bundled CSS 在 Chromium 真实渲染。插件需使用新构建 `lib/` 重载/重启生效。
