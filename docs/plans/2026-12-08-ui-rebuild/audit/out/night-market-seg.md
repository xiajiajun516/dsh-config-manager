# market-browse · 分段条形态批（segItem 10 条值差）

> 2026-12-10 夜间批。规格来源：`market-chat-ui.css:47-56`（稿）+ 首页夹具早前给的形态对照；
> 结论全部为运行时实测（`computed-probe.mjs` / `pixel-diff.mjs`），非推算。

## 1 稿 vs 实现（computed 实读）

| 项 | 稿 `.mc-seg-item` | 实现（改前） | 实现（改后） |
| --- | --- | --- | --- |
| `height` | 30（`box-sizing:border-box`） | 30（无 box-sizing ⇒ 加 border 会变 32） | **30** |
| `padding` | `0 14px` | `0 10px` | **`0 14px`** |
| `border` | `1px solid var(--dsh-line)` | `0` | **`1px solid var(--cm-line-1)`** |
| `border-radius` | `999px` | `12px`（`--cm-r-3`） | **`999px`（`--cm-r-pill`）** |
| `background` | `transparent` | `transparent`（未选中） | transparent |
| `line-height` | `1`（= 12.5px） | `21px` | **`12.5px`** |
| 选中 `[data-on]` | `background:var(--dsh-fg)` / `border-color:transparent` / `color:var(--dsh-bg)`（**反色实心**） | `background:#fff` + `box-shadow` 白块 | **`background:var(--cm-text-1)` / `color:var(--cm-surface-1)` / `box-shadow:none`** |
| 容器 `.mc-seg` | `display:flex; gap:8px; height:30`，**无底色无描边无内距** | `gap:2px` + `background:var(--cm-hover)`（像「槽」） | **`gap:8px` / `background:none` / `padding:0`** |

**实现盒子**：改前 `70×30 @(0,54)` / `70×30 @(72,54)`；改后 `80×30 @(0,54)` / `80×30 @(88,54)`（padding 14 + gap 8）。

## 2 这是「值差」还是「结构差」——**是值差，CSS 够**

稿与实现的 DOM 都是「容器 + 两个 button」，只是实现的容器画成了「带底色的槽」。改 `background/gap/padding`
把槽去掉、给项加描边与 999 圆角，形态即与稿一致。**不需要改 tsx**。

## 3 像素（`--settle 1600`，同一份 harness 构建）

| 口径 | 改前 | **改后** | 变化 |
| --- | ---: | ---: | ---: |
| **分段条那一带**（稿 `.mc-seg` 562×30 @`--offset-top 54`） | **98.30%** | **1.12%** | **−97.18pp** |
| **browse 整槽位** 562×664 | 23.17% | **18.75%** | **−4.42pp** |
| 卡区域 `.mc-list-card` 562×528 @`--offset-top 136` | 21.50% | **21.50%** | 0（见 §5） |

**算术自洽**：分段条面积 562×30 = 16 860 / 373 168 = **4.52%**，带内残差 98.30 − 1.12 = 97.18pp
⇒ 4.52% × 97.18% = **4.39pp**，与整槽位实测 −4.42pp 吻合（差 0.03pp 是量化误差）。

**「改前」怎么测的**：用 `--inject` 把旧值注回去（`gap:2px` / `background:var(--cm-hover)` /
`padding:0 10px` / `border:0` / `border-radius:12px` / `line-height:21px` / 选中白底+阴影），
实测整槽位回到 **23.17**（与历史基线逐位一致）⇒ **注入有效、差值可归因**。

## 4 生效性自检（每轮必做）

`--inject '#root{opacity:0.5}'`：23.17 → **19.1** ⇒ 注入生效。

## 5 一处必须更正的历史数：卡区域 28.23 不复现

今天在**当前 harness 构建**上重测卡区域，两种偏移都不是 28.23：

| 测法 | 读数 |
| --- | ---: |
| `--clip '.mc-list-card'`（夹具侧 offset 0） | 24.24% |
| `--clip '.mc-list-card' --offset-top 136`（对齐卡顶） | **21.50%** |
| 同上 + 注入旧 seg CSS | 21.50%（**与本批无关**） |

`--settle 280 / 1600` 两档同值（该屏帧稳定，非未挂载帧问题）。同一批里 `market-myconfigs` 整槽位
今天读 **25.53%**，而历史台账写 29.5% —— 两个历史数都不复现，说明 **卡片/整槽位的历史值是在别的盘面上取的**。
本批只采用今天同一次构建的读数；`28.23` 标 **stale，不再引用**。

## 6 结论

- **segItem 形态批是纯收益**：带内 98.30 → 1.12，整槽位 −4.42pp。这批不是「到顶」，是**之前没人做**。
- `market-browse` 现 **18.75%**，离门 8.75pp；剩余主块是卡内颜色 token（83 条）与文本内容，
  与 §5 的更正一起看：卡区域 21.50 里能靠 CSS 拿的仍是 0.x pp 量级。
- **不再排 CSS 的结论要改口径**：不是「CSS 已到顶」，而是「**尺寸与形态已到顶，剩颜色/内容**」。
