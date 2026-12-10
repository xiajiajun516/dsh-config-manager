# market 页头批次：9px 的五条确切声明（含分段条形态差）

- 只出规格，未改任何 CSS / 实现 / 夹具
- 所有「稿」值来自 `.tmp/design/market-chat/market-chat-ui.css` 原文，标 **稿实测**；推导出来的标 **推断**
- 依据：`night-market-head-9px.md` 的逐层实测（页头 45 / gap 8 / seg 28 / 筛选行 28 / 卡 mt 2 ⇒ 卡顶 127；稿 44 / 10 / 30 / 10 / 32 / 10 ⇒ 136）

## ① 五条声明（第 5 条是把 9px 补满必需的，原以为 3 条）

| # | 要改的 | 确切声明 | 稿的出处 | 性质 |
| --- | --- | --- | --- | --- |
| 1 | 块间间隔 | `.marketView { row-gap: 10px; }` | `.mc-b { display:flex; gap: 10px }` **稿实测** | 值差（已实测单独做 **+0.56pp 变差**） |
| 2 | 分段条高 | `.marketView .segGroup { padding: 0; }`<br>`.marketView .segItem { height: 30px; }` | `.mc-seg { height:30px }` + `.mc-seg-item { height:30px; padding:0 14px }` **稿实测** | **值差 + 形态差**（见 ②） |
| 3 | 筛选行按钮高 | `.marketView .marketRepoRow button { min-height: 32px; }` | `.sy-btn { height: 32px }` **稿实测**（该行 32 高由按钮撑起，行本身无 height） | 值差（控件档 28→32） |
| 4 | 页头高 | `.marketView .marketHead { border-bottom: none; box-shadow: inset 0 -1px 0 var(--cm-line-1); }` | `.mc-head { height:44px; box-sizing:border-box; border-bottom:1px solid }` **稿实测**（44 **含**边框） | 值差 1px |
| 5 | 卡的顶边距 | `.marketView .marketListCard { margin-top: 0; }` | 稿卡无 margin，间距全由父 `gap:10` 给 **稿实测** | 值差 2px |

**算式**（改完）：`44 + 10 + 30 + 10 + 32 + 10 = 136` ✅ 与稿卡顶边逐位吻合。只改前 3 条会停在 `45 + 10 + 30 + 10 + 32 + (10+2) = 139`（多 3），所以第 4、5 条不能省。

## ② 第 2 条不只是高度：分段条形态也不同（这条必须知情）

| 项 | 稿（`mc-seg` / `mc-seg-item`） | 实现（`segGroup` / `segItem`） | 
| --- | --- | --- |
| 容器 | **无底色、无描边、无内距**，`height:30` 的 flex 行 | `padding:2px` + 底色 + 圆角容器（分段控件槽） |
| 项 | **独立描边胶囊**：`height:30 / padding 0 14 / border 1px / radius 999 / background transparent` | `height:24`，无描边，active 用底色 + `box-shadow` |
| 选中 | **反色实心**（`background: var(--dsh-fg)`，字 `var(--dsh-bg)`） | 白块 + 阴影 |

⇒ 只写第 2 条那两行得到的是「高 30 的分段槽」，**不是稿的两个胶囊**。若要形态一起对齐，需再加：

```css
/* 形态（推断：按稿逐项翻译，未实测） */
.marketView .segGroup { padding: 0; background: transparent; box-shadow: none; }
.marketView .segItem {
  height: 30px; padding: 0 14px;
  border: 1px solid var(--cm-line-1); border-radius: 999px; background: transparent;
  font-weight: 500; font-size: 12.5px;
}
.marketView .segItem[data-active] {
  background: var(--cm-text-1); color: var(--cm-surface-1); border-color: transparent; box-shadow: none;
}
```

**建议分两步**：先只补高度（第 1–5 条，纯尺寸，风险低、可量化），形态单独一批（要验选中态反色与暗色）。

## ③ 作用域边界（不许动共用类）

| 选择器 | 共用面 | 结论 |
| --- | --- | --- |
| `.segGroup, .modeTabs`（CSS:2340） | 环境页、设置弹窗页签 | **不能裸改**；一律加 `.marketView` 前缀 |
| `.segItem, .modeTab`（CSS:2354） | 同上 | 同上 |
| `.marketRepoRow`（CSS:3431） | market 专用（`MarketPanel.tsx:487`） | 可裸改，但加前缀更稳 |
| `.marketHead` | 已由工兵写成 `.marketView .marketHead, .marketReviewPage .marketHead` | **第 4 条要两个前缀都写**，否则 install 侧的页头仍是 45 |
| `.marketListCard` | market/myconfigs 共用（`marketListCard` vs `myconfigsView`） | 先只写 `.marketView`，myconfigs 待它自己的批次 |

**注意**：`.marketView` 只覆盖 `browse`（myconfigs 的根是 `myconfigsView`）。所以这一批**只影响 browse 一屏**，myconfigs 的分段条/按钮不动 —— 这是有意的（myconfigs 的 29.5% 尚未拆块，不一起动）。

## ④ 六项验收值（改完逐项量）

| 项 | 现在 | 应为 |
| --- | ---: | ---: |
| 页头高 | 45 | **44** |
| 页头 → 分段条 | 8 | **10** |
| 分段条高 | 28 | **30** |
| 分段条 → 筛选行 | 8 | **10** |
| 筛选行高 | 28 | **32** |
| 筛选行 → 卡 | 10（8 + mt2） | **10**（gap 10 + mt 0） |
| **卡顶边** | 127 | **136** |

## ⑤ 预测（全部标推算，需实测）

| 屏 | 口径 | 现在 | 预测 |
| --- | --- | ---: | ---: |
| `market-browse` | **卡区域**（562×528） | 27.38 | **12~18**（推算：卡内各行从「偏 9px」回到对齐） |
| `market-browse` | 整槽位 | 25.96 | **20~23**（推算：整槽位对纵向位移失明，变化必然小于卡区） |
| `market-install` | 整槽位 | 8.38 | **8.38 不变**（不是推算，是作用域结论：install 根是 `.marketReviewPage`，这五条都在 `.marketView` 下） |

**`market-install` 不要指望这一批**：它的 8.38 里页头带 3.50pp，要的是「把页头挂到 install 的父层」（第 2 处挂载点）+ 标题/步骤条/任务卡，与本批无关。

## ⑥ 两个口径提醒（写进口径表）

1. **改完必须同时给整槽位与卡区域两个读数**——本批正是「整块纵向位移」，整槽位对位移失明（今晚第八个判据坑）。
2. **改完先跑一次 `--inject` 生效性自检**（`#root{opacity:.5}` 应明显变化），确认注入/改动真的落地，再解释像素。

## ⑦ PASS / FAIL / NOT VERIFIED

- **PASS**：五条确切声明且每条带稿原文出处（44 含边框、`.mc-seg` 30、`.mc-b` gap 10、`.sy-btn` 32、卡无 margin）；算式 `44+10+30+10+32+10=136` 与实测卡顶边吻合；第 2 条形态差的逐项对照（稿胶囊 vs 实现分段槽）；作用域边界（四处共用类逐个点名，`.marketView` 只覆盖 browse）；六项验收值与现状对照；install 不变的**作用域结论**（不是推算）。
- **FAIL**：未改代码（本轮出规格）；分段条形态未给实测验证的 CSS（形态那 6 行是推断）。
- **NOT VERIFIED**：五条一起改后的真实像素（browse 卡区 12~18 是推算；且整块下移会重排下方带）；分段条形态对齐后的读数与暗色表现；`.marketReviewPage` 侧页头高 44 的收益（install 的 3.50pp 里有多少是「高 1px」、多少是「整块缺失」，未拆）。
