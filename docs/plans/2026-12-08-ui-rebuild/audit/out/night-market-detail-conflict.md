# market-detail 带冲突变体：两版对比 + 块级构成 + 位移扫描

- 新夹具：`audit/harness/market-detail-conflict.{tsx,html}` + `entry.tsx` 两行挂载（新增屏，不动共享 tsx 的内容）
- 新工具：`audit/night-band-probe.mjs`（按稿的纵向块切带比像素）；`night-frame-probe.mjs` 增 `--design-screen` / `--inject`；`night-step-probe.mjs` 增 `--design-screen`
- 口径：与 `pixel-diff` 一致（稿 `[data-slot="main"]` 内容区 562×664、夹具同宽同高、每通道阈值 8），稳定帧 1600ms
- 夹具时刻：本轮自己重建过 `harness.js`（`BUILD OK ["harness.js"]`）；`market-detail` 回归实测 **22.46%（未变）**

## ① 为什么单独成文件而不是加在 `market-page-screens.tsx`

写这一轮时，`market-page-screens.tsx` 处于 **staged（未提交）** 状态，内容是同步页重构的 chat-rollback-preview 数据（`rollbackPoint` / `rollbackPreview`）。在该文件加屏再 `git add` 会把他的改动一起提交 —— 今晚已被卷走过三次。

处理：新建 `market-detail-conflict.tsx`（自包含：`makeT` / `freezeClock` / `lazyApi` / plan / ReviewBody 全在本文件），`entry.tsx` 只加 **1 行 import + 1 行分支**（`git diff` 逐行核对过，只有这两处）。这样提交面里不含任何他人内容。

## ② 两版对比

| 版本 | 步骤条 | 整槽位 |
| --- | --- | ---: |
| `market-detail`（原夹具，`plan.items` 无 `kind:'Conflict'`） | **4 格**：预览 / 选择内容 / 确认 / 结果 | **22.46%** |
| `market-detail-conflict`（新增一条 `kind:'Conflict'` 项） | **5 格**：预览 / 选择内容 / **冲突** / 确认 / 结果 | **22.72%** |

5 格版与稿**逐字逐态一致**（稿 baked 第一组：预览 current，其余 todo；实现 `night-step-probe` 读到完全相同的 5 条 label 与 state）。

**新数比 4 步版高 0.26pp** ⇒ 按「稿画的是 5 格那一版」的口径，`market-detail` 的台账基线应改为 **22.72%**（带冲突版），22.46 只作「4 步夹具」的历史值保留。
0.26pp 的来源：多一格让步骤条更接近稿，但 `statRow` 同时多出一个「冲突」徽章，行更长 —— 两者相抵后略涨。

## ③ 块级构成（带冲突版，`night-band-probe.mjs`）

| 块（稿选择器） | rect | 面积占比 | 块内残差 | **pp 贡献** |
| --- | --- | ---: | ---: | ---: |
| `.sy-alert-warn`（供应链警示） | 562×40 @(0,144) | 6.02% | **97.12%** | **5.85** |
| 第二张卡 `section:nth-of-type(2)`（分区与内容选择） | 562×294 @(0,370) | 44.28% | 12.98% | **5.75** |
| `.sy-head`（标题块） | 562×50 @(0,84) | 7.53% | **62.63%** | **4.72** |
| 第一张卡（来源与审核 = 事实块） | 562×167 @(0,193) | 25.15% | 12.99% | **3.27** |
| `.mc-head`（页头 44px） | 562×44 @(0,0) | 6.63% | 13.49% | 0.89 |
| `.hm-wire-steps`（步骤条） | 562×20 @(0,54) | 3.01% | 21.54% | 0.65 |
| 块间空隙 + 尾部（未覆盖） | — | 7.38% | — | 1.59 |

**加总对上**：21.13 + 1.59 = **22.72**（与整槽位实测逐位一致）。

## ④ 主块不是文本差，是「页头缺失导致整体上移」——这是本轮最要紧的一条

两侧块 rect 对照（实现侧 DOM 实测）：

| 块 | 稿 y | 实现 y | 位移 |
| --- | ---: | ---: | ---: |
| 步骤条 | 54 | **0** | −54 |
| 标题块 | 84 | **52** | −32 |
| 供应链警示 | 144 | **104** | −40 |
| 第一张卡（事实块） | 193 | **153** | −40 |
| 第二张卡 | 370 | **291** | −79 |

实现侧根下只有 `marketReviewPage`，**没有 44px 页头**（稿 `.mc-head`），所以整条内容链上移。

**位移扫描**（诊断性注入 `[class*=marketReviewPage]{padding-top:Npx}`，只作用于稳定帧，不写回实现）：

| padding-top | 0 | 20 | 34 | 38 | **40** | 42 | 46 | 54 | 66 | 78 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 差异 | 22.72 | 20.36 | 18.38 | 17.79 | **17.34** | 17.80 | 18.26 | 19.47 | 21.04 | 22.57 |

- **最优 40px → 17.34%（−5.38pp）**；54px（= 稿页头 44 + 间距 10）反而是 19.47，说明稿的块间距与实现不同，单一整体位移不能逐块对齐。
- 即使取最优位移，**仍差 7.34pp** ⇒ 进门需要位移**加**内容两件事。

所以「警示块 97% / 标题块 62%」不是文本全错，而是**同 y 带里根本不是同一样东西**（错位 40px 量级的行高，整条带几乎全差）。这也解释了为什么警示块 6% 面积能吃掉 5.85pp。

## ⑤ 结论：`market-detail` 的门在哪

| 项 | 值 | 性质 |
| --- | --- | --- |
| 稿画的版式（5 格）当前差异 | **22.72%** | 台账基线 |
| 补页头 + 顶部间距（上界） | ≈ **17.34%**（单一整体位移最优） | 结构差（缺 44px 页头），且 17.34 是**乐观上界**——真画页头要重画 44px 内容，文字与稿是否一致未验 |
| 剩余 7.34pp | 事实块 26 组 ↔ 11 组、第二张卡的渲染单元 | **内容/结构差**，CSS 吃不掉 |

⇒ **`market-detail` 不是 CSS 可进门的屏**：位移这一项最多值 5.4pp，且要新增页头单元；剩下 7.3pp 全是内容差。与 `home-export` / `env-health-attention` 同型（结构对了以后，剩的是内容）。

## ⑥ 工具（本轮入仓）

| 工具 | 用途 | 新增能力 |
| --- | --- | --- |
| `audit/night-band-probe.mjs` | 按稿的纵向块切带、两侧同坐标比，出「面积占比 × 块内残差 = pp」并加总 | 新文件 |
| `audit/night-frame-probe.mjs` | 280ms / 稳定帧 + DOM/opacity/动画三判据 | `--design-screen`（变体屏）、`--inject`（诊断注入，只作用稳定帧） |
| `audit/night-step-probe.mjs` | 两侧步骤条文案与状态并排 | `--design-screen` |

复现：

```bash
node docs/plans/2026-12-08-ui-rebuild/audit/night-frame-probe.mjs --space market-chat \
  --screen market-detail-conflict --design-screen market-detail
node docs/plans/2026-12-08-ui-rebuild/audit/night-frame-probe.mjs --space market-chat \
  --screen market-detail-conflict --design-screen market-detail --inject '[class*=marketReviewPage]{padding-top:40px}'
node docs/plans/2026-12-08-ui-rebuild/audit/night-band-probe.mjs --space market-chat \
  --screen market-detail-conflict --design-screen market-detail \
  --selectors ".mc-head,.hm-wire-steps,.sy-head,.sy-alert-warn,.mc-b-scroll>section:nth-of-type(1),.mc-b-scroll>section:nth-of-type(2)"
```

## ⑦ PASS / FAIL / NOT VERIFIED

- **PASS**：带冲突夹具建成并可渲染（步骤条 5 格、与稿逐字逐态一致）；两版对比 22.46 / 22.72；块级构成 6 块 + 未覆盖加总 = 22.72；实现侧块 rect 与稿逐块对照（位移 −32 ~ −79）；位移扫描 10 个点、最优 17.34；`market-detail` 回归未变（22.46）；`entry.tsx` diff 只有 2 行；三个探针可复跑。
- **FAIL**：`market-detail` 带冲突版 **22.72%** 未进门，且确认非 CSS 可吃；5 格版比 4 格版略高 0.26pp（`statRow` 多一个冲突徽章）。
- **NOT VERIFIED**：真补页头后的像素（17.34 是「单一整体位移」的乐观上界，未真的渲染 44px 页头）；逐块对齐（每块各自最优位移）的下限未测；事实块「26 组 ↔ 11 组」在当前 22.72 里占多少 pp 未单独量（块内残差 12.99% 混了错位与组数）；稿 8 组组态里其余 7 组（选择内容 / 冲突 / 确认 / 结果 current）未建夹具，只对齐了 baked 第一组。
