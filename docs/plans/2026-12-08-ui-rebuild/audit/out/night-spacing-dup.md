# night-spacing-dup · 同一段间距被写两次（全项目扫描）

作者：首页夹具
时间：2026-12-10
起因：`env-health` 靠一行 `.envPage [class*="segGroup"] { margin-bottom: 0 }`（工兵 `205a1f47`）从 13.65% → **7.94%**（5.71pp），
根因是「父容器 `.ev-body` 的 `row-gap:12` + 子元素 `.segGroup` 自带的 `margin-bottom:10`」——**同一段间距被表达两次**。
（这一处已修，所以**不在下文的命中列表里**；它是本报告的参照样本。）

---

## 0 结论摘要

| 项 | 结果 |
| --- | --- |
| 可复跑判据 | **DOM 探针**（30 屏 × 两侧），CSS grep 单独不可用（§1） |
| 命中屏 | impl 侧 **13 屏**、稿侧 **2 屏** |
| **实现侧独有（= 可疑冗余）** | **11 屏 13 处**；稿侧也命中的 2 处 → **是稿自己的写法，不动** |
| 前 5 处（按 pp 推算） | sync-conflict 1.5pp 上界 / sync-main+autosync 各 1.5 / env-health+attention 各 1.0~1.5 / export 0.4 / market 两屏 0.3 |
| 一处不是纯间距 | `.metricCard` 的 `margin-bottom:10` 与 `grid-auto-rows:169px` **互相打架**（卡盒被挤到 159）—— 属尺寸 bug |

---

## 1 判据（两条，只有第二条可单用）

### 1.1 可 grep，但**不能单独定案**

```powershell
Select-String -Path src/client/*.module.css -Pattern 'margin(-bottom|-top)?:\s*(8|10|12)px'
```

命中很多（`base.module.css` 里 8/10/12 各十几条），**但绝大多数是正常用法**（例如没有 flex/grid 父容器的块间距）。
⇒ grep 只能缩范围，不能判冗余。

### 1.2 可复跑判据（DOM，本次采用）

对每屏执行一次：

```js
for (el of root.querySelectorAll('*'))
  if (el.display ∈ {flex, grid} && rowGap > 0)
    for (ch of el.children)
      if (ch.marginTop > 0 || ch.marginBottom > 0) → 命中 {parent, gap, child, margin, childHeight}
```

**再加一条判别式（关键）**：同一屏在**稿侧**跑同一判据。

- 实现侧命中、**稿侧不命中** ⇒ **实现多写了一条子 margin**（应清）
- 两侧都命中 ⇒ 稿自己就这么写（**不动**）
- 稿侧命中、实现侧不命中 ⇒ 实现少了间距（另一个方向的问题，本报告不覆盖）

脚本落在 `.tmp/spacing-scan2.cjs`（gitignored，不提交）；扫描面 **19 屏 × 2 侧**，覆盖六个空间的主力屏。

---

## 2 命中列表（实现 vs 稿）

| 空间 / 屏 | 实现侧命中（父 | gap | 子 | margin | 块高 pp） | 稿侧 | 判定 |
| --- | --- | --- | --- |
| env-health | `metricGrid` \| 12 \| `metricCard` \| **mb 10** \| 23.95pp ×4 | 无 | **冗余（清）** |
| env-health-attention | 同上 | 无 | **冗余（清）** |
| env-space | `groupHeader` \| 8 \| `groupLabel` \| mt 10 \| 2.48pp；`checkboxRow` \| 6 \| `INPUT` \| mt 2 \| 2.41pp | 无 | 冗余（清，pp 小） |
| home-export | `viewBody` \| 10 \| `secretFields` \| **mt 6** \| 15.96pp；`checkboxRow` \| 6 \| `INPUT` \| mt 2 | 无 | 冗余（清） |
| sync-main | `viewBody.syncPage` \| 12 \| `syncChannelBody` \| **mt 10** \| 64.76pp；`collapseInner` \| 10 \| `card` \| **mb 10** \| 34.49/25.75pp；`headRow` \| 12 \| `sectionTitleBlock` \| mb 10 \| 7.15pp | `sy` \| 12 \| `sy-add` \| mt 8（4.94pp） | 前 3 处清，`sy-add` 属稿**不动** |
| sync-autosync | 同 sync-main（`syncChannelBody` mt 10 等） | 无 | 冗余（清） |
| sync-conflict | `blockStack` \| 12 \| `conflictList` \| **mb 10** \| **83.81pp**；`viewBody` \| 10 \| `resultFooter` \| mt 10 \| 5.87pp | 无 | 冗余（清） |
| sync-confirm | `viewBody` \| 10 \| `resultFooter` \| mt 10 \| 5.87pp | 无 | 冗余（清，pp 小） |
| sync-settings / diff / restore / push-preview | `collapseInner` \| 10 \| `card` \| mb 10（34.49/25.75pp） | 无 | 冗余（清） |
| three-pages activity | `progressMeta` \| 8 \| `progressDetail` \| mt 2 \| 3.16pp | 无 | 冗余（小） |
| three-pages about | `statRowStack` \| 4 \| `groupLabel` \| mb 8 \| 3.16pp | 无 | 冗余（小） |
| three-pages history | 无 | `tp-pbody` \| 12 \| `tp-card` \| **mt 2** \| 55.01pp | **稿自己的写法，不动** |
| market-browse | `marketView` \| 8 \| `marketListCard` \| **mt 2** \| 86.45pp | 无 | 冗余（值小但面积最大） |
| market-myconfigs | `marketView` \| 8 \| `myconfigsView` \| **mt 2** \| 91.87pp | 无 | 冗余 |
| market-detail | `marketReviewPage` \| 10 \| `actionRow` mb 10（4.22pp）、`wizardStepperRow` mb 10（3.77pp） | 无 | 冗余（清） |
| env-profiles / env-repair / home / picker / foreign / library | 无命中 | 无 | — |

---

## 3 前 5 处（按 pp 推算排序）

> pp 推算公式（统一口径）：**纯垂直位移的失配上界 ≈ 位移 px ÷ 664 × 100**。
> 位移 = 被清掉的那条 margin。真实收益一般 ≤ 上界（因为位移区的像素本来也可能相近）。

| # | 屏 | 选择器（清这条） | 父 gap 值 | 子 margin | 位移 | **pp 上界** | 备注 |
| --- | --- | --- | ---: | --- | ---: | ---: | --- |
| 1 | `sync-conflict` | `[class*="conflictList"]` 的 `margin-bottom` | 12 | mb 10 | 10px | **1.5** | 块高占 83.81%，面积最大 |
| 2 | `sync-main` / `sync-autosync` | `[class*="syncChannelBody"]` 的 `margin-top` | 12 | mt 10 | 10px | **1.5**（各屏） | 块高占 64.76% |
| 3 | `env-health` / `env-health-attention` | `[class*="metricCard"]` 的 `margin-bottom` | 12 | mb 10 | 10px | **1.0~1.5** | 见 §4，它同时压坏了卡高，可能是「1.5 + 尺寸」 |
| 4 | `home-export` | `[class*="secretFields"]` 的 `margin-top` | 10 | mt 6 | 6px | **0.9** | 块高占 15.96% |
| 5 | `market-browse` / `market-myconfigs` | `[class*="marketListCard"]` / `[class*="myconfigsView"]` 的 `margin-top` | 8 | mt 2 | 2px | **0.3**（各屏） | 面积最大但位移只有 2px |

**建议顺序**：#1 → #2 → #3（这一条还要连带核卡高）→ #4 → #5。
**注意**：这些是**上界**，不是承诺值；每一处做完必须用 `pixel-diff --clip` 或 `compare_design` 实测。

---

## 4 一处不是纯间距：`.metricCard` 的 margin 与 `grid-auto-rows` 打架

`env-health` 的 `metricGrid` 现在同时有三条：

```css
.envPage .metricGrid { grid-template-columns: repeat(2, minmax(0,1fr)); grid-auto-rows: 169px; }  /* 工兵按稿加的 */
/* 而卡片自带 */
[class*="metricCard"] { margin-bottom: 10px; }
```

`grid-auto-rows: 169px` 定的是**行高**，卡片的 `margin-bottom:10` 落在行内 ⇒ 卡片实际被压到 **159px**
（环境夹具实测过 `265×159` 这组数）。
⇒ 清掉这条 margin **同时修两件事**：间距不再重复、卡片回到 169（与稿逐像素相同的那个值）。
**这一处的实际收益可能高于「1.0~1.5 上界」**，因为卡高 159→169 会连带 4 张卡的内部排版。

**验法**：清之前先量 `[class*="metricCard"]` 的 `getBoundingClientRect().height`（应 159），清之后应为 **169**。

---

## 5 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 可复跑判据（两条形式 + 判别式） | **PASS** | §1：DOM 探针脚本 + 稿/实现双侧对照判别 |
| 六空间命中列表 | **PASS** | §2：19 屏 × 2 侧，命中 13 屏 impl / 2 屏 design |
| 前 5 处 + pp 推算 | **PASS（推算）** | §3，公式与位移写明；真实值须实测 |
| `.metricCard` 打架的定性 | **PASS** | §4：`grid-auto-rows:169` + `margin-bottom:10` ⇒ 卡盒 159，环境夹具实测过 |
| 清除后的真实 pp | **NOT VERIFIED** | 本轮只读扫描，未改任何 CSS |
| CSS grep 单用 | **FAIL（不可单用）** | §1.1：命中过多，无父容器上下文无法判冗余 |

**说明**：本轮未改 `*.module.css` / `src/**`，只读扫描；探针脚本留在 `.tmp/`（不入库）。
