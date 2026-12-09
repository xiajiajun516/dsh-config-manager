# 陷阱 6 复核：market / three-pages 六屏 + market 步骤差判定

- 工具：`audit/night-frame-probe.mjs`（本轮新增）、`audit/night-step-probe.mjs`（本轮新增）。
- 口径：与 `pixel-diff` **逐字对齐**（稿按 `[data-slot="main"]` 内容区 clip、夹具同宽同高视口、每通道阈值 8），只多读一份 DOM/动画状态与第二个采样时刻。
- 采样：首帧 ≈280ms（实测 elapsed 284~294ms，截图开销几十毫秒，判「挂载与否」为主）、稳定帧 1600ms。以下所有百分比均为**同一份稿截图 vs 同一份实现截图**算得，两帧只用实现侧截图不同。
- 夹具时刻：`harness.js` 未重建期间（本轮只读，未碰 harness / CSS / `src/**` / `.tmp/design/**`）。

## ① 六屏帧核查表

| 屏 | 空间 | 280ms 有 `[data-cm-dialog]` | opacity | 动画在跑 | 旧数 | **280ms 帧** | **1600ms 稳定帧** | 判定 |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| `market-dialogs` | market-chat | **是** | 1.000 | 0 | 19.69 | **19.69** | **19.69** | ✅ 已核，旧数有效 |
| `market-detail` | market-chat | 否（本屏无弹窗） | — | 0 | 22.2 | **22.46** | **22.46** | ✅ 已核（非弹窗屏，两帧逐位相同；22.2→22.46 来自夹具时刻） |
| `market-install` | market-chat | 否（本屏无弹窗） | — | 0 | 12.9 | **12.95** | **12.95** | ✅ 已核（同上，差 0.05） |
| `activity-cancel` | three-pages | **是** | 1.000 | 0 | 37.31 | **37.31** | **37.31** | ✅ 已核，旧数有效 |
| `about-release-notes` | three-pages | **是** | **0.997** | **1** | 27.94 | **27.94** | **27.94** | ✅ 已核（入场动画仍在跑，但 0.3% 透明度差被阈值 8 吞掉，两帧同值）；旧数有效 |
| `about-update` | three-pages | 否（**实现不渲染弹窗**） | — | 0 | 60.78 | **60.78** | **60.78** | ⚠ 作废（不是帧问题：实现侧根本没有 `[data-cm-dialog]`，是「稿有弹窗 / 实现无弹窗」的结构投影差，与「`desktop` 档案下稿态不可达」同源） |

**结论：六屏里 0 屏踩陷阱 6。** 每一屏的 280ms 帧与 1600ms 稳定帧**逐位相同**（19.69 / 22.46 / 12.95 / 37.31 / 27.94 / 60.78），没有一屏出现 channel-config 那种「空帧 → 稳定帧差 29pp」的落差。

## ② 机制：为什么只有 `sync-channel-config` 踩坑

| 屏 | 弹窗怎么进 DOM | 280ms 时 |
| --- | --- | --- |
| `market-dialogs` / `activity-cancel` / `about-release-notes` | 夹具 `screen` 分支**同步渲染**，首帧就在 | 已挂载、opacity 已到 1 |
| `sync-channel-config` | 真实 app 内点击 → **异步取数后**才渲染弹窗 | 未挂载 |

⇒ 判据可以收紧成一句：**「有异步取数的弹窗」才有此坑**，纯同步渲染的弹窗屏不受影响（本表 6 屏全是这一类）。
**风险提示**：若将来把 market / three-pages 的弹窗夹具改成走真实 app 内点击链（需要真数据 mock），这个坑会回来——那时必须重跑本探针，不能沿用今天的「已核」。

## ③ `market-detail` 步骤差：**数据驱动，不是稿缺陷、也不是实现差 —— 不排改动**

两侧逐字并排（`night-step-probe.mjs`）：

| 侧 | 步骤序列 |
| --- | --- |
| 稿 `market-detail` | 预览 / 选择内容 / **冲突** / 确认 / 结果（5 格） |
| 实现 | 预览 / 选择内容 / 确认 / 结果（4 格） |

实现源码是同一条规则决定步数（`src/ui/import/market-import.ts:152`）：

```ts
export function marketReviewSteps(hasConflicts: boolean): MarketReviewStep[] {
  ...
}
// 单测 src/ui/import/market-import.test.ts:125-126
marketReviewSteps(false) → ['preview','select','confirm','result']              // 4 步
marketReviewSteps(true)  → ['preview','select','conflicts','confirm','result']  // 5 步
```

⇒ **实现在「有冲突」时就是 5 步，且与稿同序同文案**；现在只显示 4 步，是因为夹具数据 `conflictResolutions: {}` 没有冲突条目，条件步被正确隐藏。

- **不记稿缺陷**：稿画的「冲突」步不是市场流程里不存在的步骤，实现自己在有冲突时也画它。
- **不记实现差**：这是数据驱动的条件步，实现行为正确。
- **不进施工单**：`market-detail` 的 5↔4 不进结构改造；要让这屏与稿对齐，正确做法是**加一屏带冲突的夹具**（那时步数、冲突态、下方内容都会变，像素要重新量，不是补一格的问题）。

## ④ `market-install` 步骤差：**一格真结构差 + 一格数据驱动**

| 侧 | 步骤序列 | 当前步 |
| --- | --- | --- |
| 稿 `market-install` | **下载** / 预览 / 选择内容 / 冲突 / 确认 / 结果（6 格） | **下载**（`is-on`） |
| 实现 | 预览 / 选择内容 / 确认 / 结果（4 格） | 预览 |

拆成两条：

1. **「冲突」格**：与 ③ 同源，数据驱动，不计差。
2. **「下载」格**：`marketReviewSteps` 里根本没有 download 键 ⇒ **真结构差（实现少一格真步骤）**，而且**不是稿缺陷**——市场安装「先下载包、再预览」是真实阶段，稿把它画成流程第 1 格是对的。

**收益上界（推算）**：步骤条整带高 21px = 槽位 3.16%；补一格只改变「中间几个字符格」的分布，不是整条错位 ⇒ 现实 **≤1pp**，与 `night-stepper.md` 的结论一致（那批 62 条值差 + 本轮这两格结构差合起来，`market-install` 12.95% 也进不了门）。
⇒ **建议不排**（若排，需改 `MarketReviewStep` 联合类型 + `marketReviewSteps` + `STEP_LABEL` + zh/en 两键 + install 初始 step 推进，工作量 ≥1 批，收益 ≤1pp）。

## ⑤ 工具（本轮入仓，只读工具，不改任何被测量对象）

- `audit/night-frame-probe.mjs`：一屏一次出「首帧 / 稳定帧」两组 DOM 状态 + 两个百分比 + 一个 `verdict`（`no-dialog` / `first-frame-unmounted` / `first-frame-animating` / `first-frame-ok`）。与工兵的 `frame-probe.mjs` 不撞名、可并行。
- `audit/night-step-probe.mjs`：两侧步骤条文案与状态并排（稿 `.hm-wire-t` + `is-on/is-done`；实现 `[class*="stepperStep"]` + `data-state`）。

复现命令：

```bash
node docs/plans/2026-12-08-ui-rebuild/audit/night-frame-probe.mjs --space market-chat --screen market-dialogs
node docs/plans/2026-12-08-ui-rebuild/audit/night-frame-probe.mjs --space three-pages --screen about-release-notes
node docs/plans/2026-12-08-ui-rebuild/audit/night-step-probe.mjs  --space market-chat --screen market-install
```

## ⑥ PASS / FAIL / NOT VERIFIED

- **PASS**：六屏帧核查（每屏两个采样时刻、DOM/opacity/动画三个字段、逐屏作废判定）；「六屏 0 屏踩坑」的实测依据（两帧逐位相同）；`market-detail` 步数差定性（源码 + 单测 + 两侧文案三方一致）；`market-install` 拆成「数据驱动一格 + 真结构差一格」；两个工具入仓可复跑。
- **FAIL**：`about-update` 60.78 仍不可比（实现侧无弹窗，非帧问题，无法用像素判定）；`market-install` 的「下载」格未实现（本轮只判定，不改 `src/**`）。
- **NOT VERIFIED**：补「下载」格后的真实像素（推算 ≤1pp）；channel-config 踩坑的机制解释「异步取数后才挂载」是按 6 屏对照推的因果，未逐行读其取数路径（属同步页重构范围）；market 两屏若改用 app 内点击链是否复现陷阱 6（未建这样的夹具）。
