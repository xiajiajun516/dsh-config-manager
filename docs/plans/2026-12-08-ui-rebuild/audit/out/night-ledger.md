# 57 屏台账 · 终版 2（2026-12-09 夜 · 分片官，只读）

> **硬规则（引用任何 sync 屏像素前先核这一条）**：夹具覆盖块必须是 `margin-left: -73px`（按 **content box**：380−453），**不是 −49**（那按 border box 380−429 算，差 24px `padding-left`）；`sync-push-preview` 的 `margin-top` 必须是 **143**（稿实测），不是 −33。核法：`grep 'data-cm-dialog' audit/harness/<屏>.html`；数值不符时读数一律标「夹具偏移不可用」，不进台账。
>
> **硬规则 2（引用任何弹窗屏像素前先核帧）**：`pixel-diff` 只等 **280ms**，而弹窗有入场动画 —— 280ms 时 DOM 里**可能还没有 `[data-cm-dialog]`**。判据三步：① 280ms 时读 `[data-cm-dialog]` 是否存在；② 读它的 `opacity` 是否已到 1；③ 与 1600ms 稳定帧对比。三步有一项不成立 ⇒ 该读数标「**帧未核**」，不进台账。
> 实证：`sync-channel-config` 280ms 空帧 **54.63%**，稳定帧 **25.25%**，差 **29.4pp**；同一对截图只差等待时间。

- 结算 HEAD：`188beb9e`（`pp.item` 落地：`.pushPreviewCard` 根类 + `.reportList>li` 作用域）。两轮测于该 sha 及其前一提交窗口，`src/client` 均 **0 脏文件**。
- 「改」：`style-diff --settle 1500` 的 `counts.changed`；像素：`compare_design`（整槽位 562×664）／`pixel-diff.mjs`（指定区域，已入仓 `130f9714`）。
- sync 两轮逐屏一致（14 屏），env/market 两轮一致（R2↔R3，见上一版）；本版只把 sync 与 push-preview 的末笔改动并进来。

## 三个数（明早对外只说这三个）

| # | 项 | 值 | 口径 |
| --- | --- | --- | --- |
| 1 | 达标屏（<10%） | **3 屏** | `library` **0.7%**（整槽位）、`sync-v2-tasks` **9.3%**（整槽位）、`env-repair` **9.33%**（`.ev-body`） |
| 2 | 到顶但未达标 | **2 屏** | `sync-workdir` **10.0%**、`sync-conflict` **11.1%** |
| 3 | 规模 | 可测 **49 / 57**；「改」总条数 **6941** | 含新屏 `sync-restore-objects`（54）；不含则 6887 |

空间分布（13 屏口径 + 新屏）：home 2388 / env 1396 / three-pages 1192 / market 758 / library 605 / **sync 548**（14 屏 602）。

## 表 A：达标与接近

| 屏 | 百分比 | 口径 | 判定 |
| --- | ---: | --- | --- |
| `library` | **0.7%** | 整槽位 | ✅ |
| `sync-v2-tasks` | **9.3%** | 整槽位（`no-impl-state`，只测到主面板） | ✅ |
| `env-repair` | **9.33%** | `.ev-body`（来源 `130f9714` §十九） | ✅ |
| `sync-workdir` | **10.0%** | 整槽位 | 差 0.0pp，**到顶**（实现多两个功能按钮） |
| `sync-conflict` | **11.1%** | 整槽位（`view` 档） | 差 1.1pp，**到顶**（稿三张卡） |
| `sync-channel-menu` | 13.4% | 整槽位 | 差 3.4pp（单卡 ↔ 整页，夹具可解） |
| `sync-confirm` | 13.5% | 整槽位（`decide` 档） | 差 3.5pp（手风琴结构） |
| `env-health` | **14.96%** | `.ev-body`（栅格后实测） | 差 4.96pp，**CSS 到顶** |
| `activity` | 14.4% | 整槽位（中段 14.0） | 缺页头 |
| `about` | 15.1% | 整槽位（中段 13.7） | 缺页壳/状态条 |
| `env-health-attention` | 17.04% | `.ev-body` | 缺待办块 |

## 表 B：全项目面板（可测 49 / 57）

### sync-page（14 屏 · 13 屏 548 + 新屏 54 = 602）

| 屏 | 改 | 像素 | 主因 |
| --- | ---: | ---: | --- |
| sync-settings | 139 | 33.6% | 弹窗高度（稿 740） |
| sync-autosync | 69 | 28.3% | 弹窗高度（同源） |
| **sync-push-preview** | **67**（87→67） | **44.3%**（45.6→44.3） | 弹窗底页口径差 ~16% + 容器 |
| sync-channel-config | 58 | 29.9% | 弹窗高度 + 夹具缺 repos |
| sync-conflict | 56 | **11.1%** | 结构差（三卡 + `pre.sy-code`） |
| sync-restore-objects | 54 | 待测 | 新屏，仅服务像素 |
| sync-confirm | 42 | **13.5%** | 结构差（手风琴 + 行内 tag） |
| sync-diff | 37 | 待测 | 结构差（页内区块 ↔ 模态） |
| sync-restore | 36 | 55.0%（`files`） | 容器 + 内容双重错配 |
| sync-main | 25 | 18.5% | 结构差（缺概览卡 + 进度条） |
| sync-channel-menu | 6 | 13.4% | 结构差（单卡 ↔ 整页） |
| sync-v2-tasks | 6 | **9.3%** ✅ | `no-impl-state` |
| sync-workdir | 6 | **10.0%** | 到顶（多两个按钮） |
| sync-banners | 1 | 37.4% | 夹具限制 |

### environment-page（12 屏 · 1396）· 验收口径 `.ev-body`

| 屏 | 改 | 整槽位% | `.ev-body`% | 主因 |
| --- | ---: | ---: | ---: | --- |
| env-repair | 24 | 12.7 | **9.33 ✅** | 结构差 |
| env-health | 115 | 17.7 | **14.96** | band 缺 5.7（结构）+ 卡内 8（内容/字体）+ 1.3（CSS） |
| env-health-attention | 163 | 19.5 | **17.04** | 缺待办块（结构） |
| env-repair-sessions | 64 | 19.8 | 17.5 | 结构差 |
| env-repair-layout | 41 | 19.4 | 17.6 | 结构差 |
| env-space | 99 | 19.9 | 18.2 | 结构差 |
| env-profiles | 361 | 22.3 | 19.9 | 结构差 |
| env-incident-drawer | 138 | 29.3 | 27.8 | 缺抽屉 + 背板 |
| env-profile-drawer | 142 | 42.7 | 43.9 | 全屏 mask 14.9pp |
| env-rollback | 260 | 58.5 | **52.76** | 全屏 mask 36.5pp |
| env-rollback-preview | 36 | 60.6 | **55.38** | 全屏 mask 34.2pp |
| env-cleanup | 65 | 93.2 | 94.26 | `confirm` 档；`done` 无实现 |

### 其余三空间（未变）

| 空间 | 屏 | 改 | 要点 |
| --- | ---: | ---: | --- |
| library | 6 | 605 | `library` 0.7%；其余 5 屏结构差（Portal 模态 ↔ 页内区块） |
| home | 7 | 2388 | `home` 16.8%（夹具 13 行 ↔ 11 行） |
| three-pages | 7 | 1192 | `activity` 14.4 / `history` 25.8 / `about` 15.1；`about-update` 58.1（**稿态在 desktop 档案不可达**）、`about-release-notes` 53.2（弹窗内容空）、`activity-cancel` 35.3（容器 + 夹具数据 6↔12 项） |
| market-chat | 3 可测 | 758 | `browse` 25.4 / `myconfigs` 29.5 / `detail` 待测；徽章已作用域化（−392 行）但像素未动，主块是**页头面包屑** |

## 表 C：明天能靠 CSS 吃的（新标准：掉 ≥1pp **且** 不动 tsx）

| # | 屏 | 现在 | 改什么 | 在哪 | 预计 pp | 工作量 |
| --- | --- | ---: | --- | --- | --- | --- |
| 1 | `sync-settings` | 33.6% | 弹窗高度（稿 740）：正文块间距/行高 | `.dialogSync` 作用域 | −8~12 | M |
| 2 | `sync-autosync` | 28.3% | 同上（三屏同源，一次改三处收益） | 同上 | −6~10 | S |
| 3 | `sync-channel-config` | 29.9% | 同上 + 夹具补 `repos` mock（夹具侧，非 CSS） | 同上 | −4~8 | S |
| 4 | `env-health` | 14.96% | **只剩**分段行与间隙 ~1.3pp | `.envPage .segItem` | −1.3 | S |

> 表 C 只剩 4 条 —— 这是今晚的结论，不是我偷懒。前三条其实是**同一处**（弹窗高度），修好一次三屏一起掉。

## §CSS 已到顶（需结构）—— 明天申请动 tsx 的清单

到顶时的实测百分比写在括号里。**这一节比表 C 重要。**

| 屏 | 到顶 | 为什么再改 CSS 也没用 |
| --- | ---: | --- |
| `sync-workdir` | 10.0% | 差 0.0pp，卡在「实现多两个功能按钮」（不删功能） |
| `sync-conflict` | 11.1% | 差 1.1pp，差的是**稿画三张卡 + `pre.sy-code`**，实现是一张横卡 + hint |
| `env-health` | 14.96% | 5.7pp 缺 `.p-band` 状态带（元素不存在）+ 8pp 文本内容与字体度量（`4 会话 vs 6 会话`、`1,284`、字重字距） |
| `env-health-attention` | 17.04% | 缺 `.p-todo` 待办块（元素不存在） |
| `activity` / `activity-cancel` | 14.4 / 35.3% | 缺页头（返回 + 标题 + 状态行） |
| `history` | 25.8% | 缺 2 个筛选控件 + 导出键（控件本身不存在） |
| `about` | 15.1% | 缺页壳与底部状态条 |
| `sync-main` | 18.5% | 「概览卡」「推送进度条 7/12」渲染单元不存在 |
| `sync-settings` 之外的三屏容器 | — | 见 `night-structure.md`（13 屏四要素） |
| `library` inspect/consult/restore/pull/delete | 14.3%（inspect） | Radix Portal 模态 ↔ 稿的页内区块 |
| `sync-diff` / `sync-restore` | 待测 / 55.0% | 同上；restore 还有「稿列对象清单、实现列快照」 |
| `market-browse` / `market-myconfigs` | 25.4 / 29.5% | 稿有**面包屑**，实现只有分段条 → 整列错位 |
| `market-detail` | 待测 | 事实块 26 组 ↔ 11 组（信息密度） |
| `env-rollback` / `env-rollback-preview` | 52.76 / 55.38% | 全屏 mask 值 36.5 / 34.2pp；只挪位置 ±0.6pp 无收益 |
| `env-profile-drawer` | 43.9% | mask 14.9pp；按稿盒子摆反而 −3.6pp（弹窗内容为居中 480 排的） |
| `env-incident-drawer` | 27.8% | 缺抽屉容器 + 背板 |
| `env-cleanup` `done` 档 | 不可测 | 实现清理完只 `setReport()` + toast，**没有结果页渲染单元** |

**夹具/口径侧（不派 tsx）**：`home`（13 行 ↔ 11 行）、`sync-banners`（没喂 status）、`about-update`（稿态在 `desktop` 档案下产品有意不给，代码判据 `if (profile === '' || profile === 'desktop') return null`）、`about-release-notes`（弹窗内容需 mock release 数据）、`activity-cancel`（夹具数据 6↔12 项）、弹窗屏「底页」约 16%（稿的弹窗页没有底页）。

## PASS / FAIL / NOT VERIFIED

- **PASS**：sync 14 屏两轮逐屏一致（548 / 602）@`188beb9e`；`pp.item` 落地后 push-preview 改 87→67、像素 45.6→44.3%（**条数降、像素也降**）；env 12 屏用入仓脚本的最终数；表 A/B/C 按新标准重排；「CSS 已到顶」清单 17 条带实测百分比。
- **FAIL**：表 C 只剩 4 条，且 3 条同源；达标仍 3 屏；`sync-settings` 33.6%。
- **NOT VERIFIED**：29 屏未跑像素；`sync-restore-objects`（54 条）与 `market-detail` 无像素；`env-health` 那 8pp 只归因到「内容+字体」未逐字拆；`about-release-notes` 补数据后仍是待测。

---

# 终版 3（2026-12-09 23:5x · 结算 `ed311fa9`）

## 一、本轮更新

| 项 | 值 | 口径 / 来源 |
| --- | ---: | --- |
| sync 13 屏「改」 | **548** | 两轮逐屏一致 @`ed311fa9`（`sync-settings=139` 起） |
| `sync-settings` 像素 | **20.0%** | 我本轮用 `compare_design` 复核（工兵报 20.1，差 0.1pp）；`071e952f` 的 `min-height:740px` 子类 |
| `sync-autosync` 像素 | **31.3%（回归 +3.0）** | 28.3 → 31.3；归因：夹具 `sync-page-screens.tsx:405` 的 `setTimeout(openAutosyncTab, 260)` 晚于抓图 ⇒ `tab` 仍是 `'content'`、`dialogSyncSettings` 被错挂。修法：压到 ≤60ms（同步页重构在改） |
| 「改」总条数 | **6887** | home 2388 / env 1396 / three-pages 1192 / market 758 / library 605 / sync 548 |

## 二、「CSS 侧已榨干」用哪些数字支撑（逐条可核）

十一批施工里，**只有 4 批让像素真的动**：

| 批次 | 条数变化 | 像素变化 |
| --- | ---: | ---: |
| **设置弹窗 740 高**（`min-height` 子类） | 139（不变） | **33.6 → 20.0（−13.6pp）** |
| 推送预览明细行（`.pushPreviewCard .reportList>li`） | 87 → 67 | 45.6 → 44.3（−1.3） |
| env 组 E + 栅格约束 | −44 | 15.9 → 14.96（−0.94） |
| sync-main 页面栅格 | −40 | 19.6 → 18.3（−1.3） |

其余批次**条数降、像素零**：market 徽章 **−208 条 → 像素 +0.1**（25.3→25.4）、sync 徽章 −110 条、`.mono` −59、`.envPage` 23 条（−44 条）、`hint` 拆条 −157 条、`dialogSync` 坐标修正（autosync −8.0pp 属位置、settings 无效）、`pp.item` 前半批。

另两条上界：

- **env 全量注入天花板**：把 `env-health` 剩余 22 条声明一次性注入，只换来 **0.14pp**（14.96 → 14.82）。
- **market 徽章**：−208 条声明，像素 **+0.1pp**。

**规律（已写进 `night-css-ceiling.md`）**：越靠近**容器/盒模型**的改动，像素收益越大（一条 `min-height` = 十一批里最大单项 −13.6pp）；越靠近**文字参数**的改动，收益趋零。

## 三、试点顺序（回应裁决 ①）

**同意把第二屏换成 `env-rollback-preview`**，但补一条：**`env-rollback` 同一轮做对照测量（不改代码）**。

理由：两屏同族，mask 值分别是 **34.2 / 36.5pp**。如果假设成立，两屏应各自下降约等于自己的 mask 值；若只有 preview 降、rollback 不降，说明主块不是 mask。只测一屏拿不到这个判别力。

同时说清试点目标：**验证假设，不是进门**。注入实验给的落点是 preview ~26.1%、rollback ~22.2%，两屏都到不了 10%；preview 还多一块「文件表缺」。

## 四、一句话结论：与台账**有一处对不上**，必须改口径

原句：「剩下 13 屏卡在同一个 `Modal` 原语上」——**不准确**，两个集合不是同一个。

台账口径的「结构差 13 屏」= `library` 5（inspect/consult/restore/pull/delete）+ `sync` 5（main/workdir/channel-menu/diff/restore）+ `three-pages` 3（activity/activity-cancel/history）。

其中**卡在 `Modal` 容器上的是 8 屏**：`library` 5 + `sync-diff` + `sync-restore` + `activity-cancel`。
**另外 5 屏与原语无关，是缺渲染单元**：`sync-main`（概览卡 + 进度条）、`sync-workdir`（实现多两个功能按钮）、`sync-channel-menu`（单卡 ↔ 整页）、`activity`（页头）、`history`（2 个筛选控件 + 导出键）。

`Modal` 族里还有 **6 屏不在这 13 里**、但同样受容器影响：`env-rollback`、`env-rollback-preview`、`env-profile-drawer`、`env-incident-drawer`、`about-release-notes`、`sync-push-preview`。

`sync-settings` / `autosync` / `channel-config` 三屏虽同用原语，但主块是**弹窗高度**（已有 `min-height` 子类），不是遮罩，页内化不会让它们进门。

**建议改成**：「纯 CSS 到此为止；结构差 13 屏里 **8 屏卡在同一个 `Modal` 原语**（另有 6 屏同族受容器影响），方案已就绪、试点 2 屏、需用户点头动 tsx；另 **5 屏是缺渲染单元**（概览卡/工具条/页头/单卡/多按钮），需同样点头。」

## 五、终版 3 的 PASS / FAIL / NOT VERIFIED

- **PASS**：sync 13 屏两轮同值 548 @`ed311fa9`；`sync-settings` 20.0% 复核；「CSS 榨干」四条数字逐条点名；试点顺序给判别设计与目标；一句话结论的对不上之处逐屏点名。
- **FAIL**：`sync-autosync` 回归 +3.0pp（夹具时序，修法已定未验）；`sync-settings` 仍 20.0%。
- **NOT VERIFIED**：autosync 修好后能否回到 28.3%；试点两屏的真实 pp（全是注入实验推算）。

---

# 终版 4（2026-12-10 00:0x · 结算 `ed311fa9` 的数 + `14f91872` 的四类修正）

## 一、三处数字更正（都推翻了我上一版的写法）

| 项 | 终版 3 写的 | 终版 4（实测） | 证据 |
| --- | --- | --- | --- |
| `sync-settings` 剩余主块 | 「弹窗高度，页内化可救」 | **内容差**：弹窗内是分组卡片（设置/Provider/插件清单…），稿是 12 项分区名 + 等宽值 | 工兵底页实验：隐藏底页 20.1 → **20.0（−0.1pp）**，底页几乎不贡献；红块 1 始终是 544×664 整块 |
| `sync-autosync` | 「31.3%（回归 +3.0），归因夹具 260ms 时序」 | **31.3%，成因不明；28.3 作废** | 时序压到 40/120ms 后数字不变、截图 hash 相同；`tab='settings'` 时 `dialogSyncSettings` 未挂载；`on`/`off` 两档实测 31.3 / 31.4 |
| 试点顺序 | 试点 A = `sync-push-preview` | **试点 = `env-rollback`（乙类）；push-preview 是甲类，`inline` 无用** | 见下「四类」 |

## 二、四类修正（同步页重构 DOM 实测，直接改掉了「五个空间撞同一处」）

| 类 | 屏 | 稿 | 实现 | `inline` |
| --- | --- | --- | --- | --- |
| **甲 两边都是模态** | `sync-push-preview` | 全窗遮罩 1280×800 + 弹窗 520×341 @y=143 | `dialogMask` + 弹窗 522×537 @(-49,-33) | **无用**（会把它推离稿） |
| **乙 稿纯页 / 实现模态** | `env-rollback` | **完全没有弹窗**，纯页卡片 542 | 514×400 + 全屏 mask | **有用 —— 试点** |
| **丙 稿页内抽屉 / 实现居中** | `env-profile-drawer` | wrap 542×530 + 抽屉 340×530，无全屏遮罩 | 514×583 + mask | 有用，**但正文要按 340 重排** |
| **丁 两边都没弹窗** | `env-incident-drawer` | 有 wrap、缺 `.p-drawer` | 无 dialog、无 mask | 无意义 |

**「左贴边 544」误读的几何来源**：稿弹窗在 1280 窗里**居中**，映射到 562 槽位时 x 变负数、左半出画 —— 那是几何，不是「稿画的是页内」。

**修正后的铺开顺序**：`env-rollback`（乙，试点）→ `env-profile-drawer`（丙，先定 340 重排）→ sync 四弹窗屏**不走 inline**，改走「按屏高度」（稿 740/519/470/**341** vs 实现共用 `.dialogSync`；settings 的 `min-height:740px` 已证 **−13.6pp**，push-preview 的 341 同法可试，现 537、差 196px）。

## 三、终版 4 的规模数（不变）

可测 **49 / 57**；「改」总条数 **6941**（含新屏 54）／**6887**（13 屏口径）；sync 13 屏 **548** @`ed311fa9` 两轮逐屏一致。
达标 **3 屏**：`library` 0.7%（整槽位）、`sync-v2-tasks` 9.3%（整槽位）、`env-repair` 9.33%（`.ev-body`）。
到顶未达标：`sync-workdir` 10.0%、`sync-conflict` 11.1%。

---

# 终版 5（2026-12-10 00:2x · `85cefadd` 试点落地后的四处更新）

## 一、`env-rollback`：结构改造第一屏，两套口径（我本轮亲手复测）

| 口径 | 改前 | 改后 | 兑现 |
| --- | ---: | ---: | --- |
| **`.ev-body`** | 52.76% | **15.90%** | 预测 mask 36.5pp → 实得 **36.86pp**（兑现比 1.01） |
| 整槽位 | 58.5% | **18.72%** | — |

对照（默认 `inline=false` 的零影响）：`sync-settings` **20.92%**、`library` **0.73%**。
说明：`sync-settings` 前值记 **20.0%（我 23:5x 复核）／20.1%（工兵）**，本轮的 20.92 是**不同时刻**的对照测值，三者差 ≤0.9pp，属测量时刻差异，不是回归。

## 二、`sync-settings` / `sync-autosync` 的最终口径

| 屏 | 可引用值 | 说明 |
| --- | ---: | --- |
| `sync-settings` | **20.0%（我复核）/ 20.92%（对照轮）** | 主块是弹窗**内部内容结构**（稿 12 项分区名 + 等宽值 ↔ 实现分组卡片），不是底页（隐藏底页仅 −0.1pp），也不是容器 |
| `sync-autosync` | **31.3%（`on`）/ 31.4%（`off`）@`14f91872`** | **28.3% 作废**：夹具坐标未改回、`.dialogSync` 逐字未变、`compare_design` 不读 `style-map.json`（映射改动按构造不可能改百分比）、时序压到 40/120ms 后数字与截图 hash 均不变；唯一未排除候选是底页（未验证） |

## 三、`sync` 13 屏「改」：548（重测确认）

两轮逐屏一致，测时工作区有 4 个未提交文件（工兵在做 preview inline 与 env band），但 13 屏计数与本轮前一致 ⇒ 归因稳定。

## 四、接近门的屏新增 `env-rollback`

`env-rollback` **15.90%（`.ev-body`）** 进入「接近」一档，距门 5.9pp；它与 `env-rollback-preview`（55.38% → 预计 ~21%，1 行改动）是同一条代码路径，是明天最低风险的下一笔。

## 终版 5 的 PASS / FAIL / NOT VERIFIED

- **PASS**：`env-rollback` 两套口径亲手复测并与工兵逐位一致（15.9 / 18.72）；`sync-settings` 三种时刻的数值差异写清来源；`sync-autosync` 28.3 作废理由四条；sync 13 屏 548 两轮一致。
- **FAIL**：达成标的仍 3 屏；`env-rollback` 余下 15.9% 未拆（内容/字体 vs 缺渲染单元 vs CSS 可吃）。
- **NOT VERIFIED**：`env-rollback-preview` 挂 `inline` 后的真实值（工兵在做）；ESC / Tab 循环的真按键验证（同步页重构在做）；`sync-autosync` 31.3 的成因。

---

# 终版 6（2026-12-10 00:1x · 同族两屏落地后的接近门重排）

## 一、接近门（明早最有说服力的一张表）

| 屏 | 当前 | 口径 | 距门 | 来源 |
| --- | ---: | --- | ---: | --- |
| `library` | **0.7%** | 整槽位 | ✅ 达标 | 我 23:0x 实测 |
| `sync-v2-tasks` | **9.3%** | 整槽位 | ✅ 达标 | 我 23:1x 实测 |
| `env-repair` | **9.33%** | `.ev-body` | ✅ 达标 | 环境夹具 `130f9714` §十九 |
| `sync-workdir` | **10.0%** | 整槽位 | 0.0pp | 工兵（需删功能，不做） |
| `sync-conflict` | **10.4%** | 整槽位 | **0.4pp** | 同步页重构（夹具数据修正后 11.1 → 10.4；「改」仍 56，`style-diff` 不比位置） |
| **`env-rollback`** | **15.90%** | `.ev-body` | 5.9pp | `85cefadd`；我本轮复测逐位一致 |
| **`env-rollback-preview`** | **22.01%** | `.ev-body` | 12.0pp | `7fa1ac94`；我本轮复测逐位一致 |
| `sync-settings` | 20.0~20.9% | 整槽位 | 内容差 | 见终版 5 三时刻说明 |

## 二、同族两屏 70.23pp 的兑现比（明天决定要不要一次铺开乙类屏的依据）

| 屏 | mask 预测 | 实得 | 兑现比 |
| --- | ---: | ---: | ---: |
| `env-rollback` | 36.5pp | **36.86pp** | **1.01** |
| `env-rollback-preview` | 34.2pp | **33.37pp** | **0.98** |
| 合计 | 70.7pp | **70.23pp** | — |

两个独立屏上兑现比落在 **0.98~1.01**，误差约 **2%** ⇒ **以后可以用注入实验测出的 mask 值直接预测页内化收益**，不必先实现再试。这条只对「乙类（稿纯页 / 实现模态）」成立；甲类（两边都是模态）不适用，丙类要先扣「内容重排」的成本。

改动成本：`Modal.tsx` 加一个默认 `false` 的 `inline` prop（一处），加两行传参（`RollbackCard.tsx:563`、`:754`）。对照组零回归（`sync-settings` 20.1→20.92、`library` 0.7→0.73、`env-profile-drawer` 42.7→42.66）。

## 三、market 六屏：**4 处 JSX 插入**，不是 6 处

首页夹具发现实现侧的既有约定：`MarketImportReview.tsx:15` 注释写着「**由父页给出「标题 + 返回列表」页头**」。所以页头挂在 `MarketPanel` / `MyConfigsView` 层，detail 与 install 共用同一个组件、只换返回链文案（install 是「返回我的配置」，97 宽）。两个暗色屏走同一组件、只换 token。

⇒ 挂载点：`MarketPanel.tsx:430`（browse）、`:567` 父层（detail）、`MyConfigsView` 渲染 install 的父层、`MyConfigsView.tsx:111`（myconfigs）。**4 处救 6 屏。**

## 四、`sync-autosync` 与 `sync` 总数复核

本轮重测（两轮逐屏一致 @`3c531164`）：13 屏 **548**；`sync-autosync`「改」**69**、`sync-settings`「改」**139**、`sync-conflict`「改」**56** —— **与终版 5 完全相同**，说明工兵这两轮改的是 `RollbackCard` 的传参（env 侧），未触碰 sync 的 CSS/映射。`sync-autosync` 像素仍记 **31.3%（`on`）**。

## 终版 6 的 PASS / FAIL / NOT VERIFIED

- **PASS**：接近门重排（8 行带来源）；兑现比一节（两屏实测 + 误差 2%）；market 改 4 处；sync 548 与三项「改」复核未变；`env-rollback-preview` 22.01 由我复测。
- **FAIL**：达标仍 3 屏；`sync-conflict` 差 0.4pp 需专用页（结构），`sync-workdir` 差 0.0pp 需删功能（不做）。
- **NOT VERIFIED**：`env-rollback` 余下 15.9% 的三分类已由工兵拆（130 文字参数 / ~120 盒模型 / 12 结构），但其中「1~2pp 可吃」仍是推算；其余乙类屏未铺开。

---

# 终版 7（2026-12-10 00:3x · 达标 4 屏，含 1 屏注入待落盘）

## 一、接近门（每行带「注入 / 落盘」与「口径」两个标记）

| 屏 | 当前 | 口径 | 状态 | 距门 | 来源 |
| --- | ---: | --- | --- | ---: | --- |
| `library` | **0.7%** | 整槽位 | **落盘** | ✅ 达标 | 我 23:0x 实测 |
| `sync-v2-tasks` | **9.3%** | 整槽位 | **落盘** | ✅ 达标 | 我 23:1x 实测 |
| `env-repair` | **9.33%** | `.ev-body` | **落盘** | ✅ 达标 | 环境夹具 `130f9714` |
| **`env-health`** | **7.94%** | `.ev-body` | **注入（待落盘）** | ✅ 达标 | 我本轮用 `pixel-diff --inject` 亲手复现，与环境夹具逐位一致；落盘那一行是 `.envPage .segGroup{margin-bottom:0}` |
| `sync-workdir` | 10.0% | 整槽位 | 落盘 | 0.0pp | 工兵（需删功能，不做） |
| `sync-conflict` | 10.4% | 整槽位 | 落盘 | 0.4pp | 同步页重构（夹具数据修正 11.1→10.4） |
| **`env-health-attention`** | **12.80%** | `.ev-body` | **注入（待落盘）** | 2.8pp | 同上；另缺 `.p-todo` |
| `env-rollback` | 15.90% | `.ev-body` | 落盘 | 5.9pp | `85cefadd` |
| `env-rollback-preview` | 22.01% | `.ev-body` | 落盘 | 12.0pp | `7fa1ac94` |
| `sync-settings` | 20.0~20.9% | 整槽位 | 落盘 | 内容差 | 见终版 5 |

**两套口径都要写清**：修完 10px 位移后 `env-health` 的**整槽位是 20.96%**（比修前 17.44 更高，因为槽位含稿的 44px 页签条、实现没有）；`env-health-attention` 整槽位 24.03%。**env 只认 `.ev-body`，整槽位与它不可混引。**

## 二、这一屏为什么进门：修的是「间距写了两次」，不是新增渲染单元

- `.segGroup` 自带 `margin-bottom:10px`，而稿的间距来自 `.ev-body` 的 `row-gap:12px` ⇒ 间距被算了两次。
- 环境夹具用 `.actionRow{height:28px}` 硬压复现了**完全相同**的 7.94 / 12.80 ⇒ 那 10px 只有这一条来源。
- band 本身尺寸/配色已与稿一致（33 高 / 542 宽），但整块低了 10px，350px 高的网格跟着低 10px ⇒ 「band 画对了反而差 0.37pp」的怪现象就是这么来的。

**⇒ 明天的第一件事：全项目扫一遍「`margin` + `gap/row-gap` 重复计算间距」。** 这类问题的特征是「元素都对、整体偏固定像素」，和缺渲染单元完全不同，而且修一条能连带对齐整块内容（这一条值 **5.71pp**）。扫描判据：父容器有 `gap/row-gap` 且首个子元素或某个子元素自带 `margin-top/bottom`，且该 `margin` 恰好等于 `gap` 的邻值。

## 三、注入验证的一个工具坑（我本轮踩到）

第一次注入写 `.envPage [class*="segGroup"]{margin-bottom:0}`，数字**一点没变**（13.65 / 16.67）——因为 `.envPage` 在 DOM 里是**哈希类名**，字面类选择器不命中。
改成 `[class*="envPage"] [class*="segGroup"]` 后立刻得到 7.94 / 12.80。
⇒ **注入与查询必须用属性选择器（`[class*=...]`），不能用 CSS Modules 的类名。**

## 终版 7 的 PASS / FAIL / NOT VERIFIED

- **PASS**：达标 4 屏（含 1 屏标注注入待落盘）；两套口径并列（7.94 / 20.96、12.80 / 24.03）；「间距写两次」的机制与硬压复现证据；注入选择器坑记录。
- **FAIL**：`env-health` 的 7.94% 目前是**注入**，落盘前只能当「预期」不能当验收；`env-health-attention` 12.80% 未达标。
- **NOT VERIFIED**：落盘后的真实值（与注入是否逐位相同）；attention 补 `.p-todo` 后的落点（面积上界 27.66pp，但 band 兑现比 0.30 是位移未修时的旧值，新比值要落盘后重算）。

---

# 终版 8（2026-12-10 00:5x · 达标 4 屏落盘确认 + 甲类改判）

## 一、达标 4 屏（全部落盘，我自己无注入复跑确认）

| 屏 | 值 | 口径 | 状态 |
| --- | ---: | --- | --- |
| `library` | **0.7%** | 整槽位 | 落盘 |
| `sync-v2-tasks` | **9.3%** | 整槽位 | 落盘 |
| `env-repair` | **9.33%** | `.ev-body` | 落盘 |
| **`env-health`** | **7.94%** | `.ev-body` | **落盘确认**：我本轮去掉注入直接跑，得 7.94 / 12.80，与注入预测**逐位相同** |

**那一行 `margin-bottom:0` 的独值 = 5.71pp**（13.65 → 7.94）。同批 attention 13.65→? 实测 16.67→12.80 = **−3.87pp**。

## 二、band 兑现比：0.30 → **0.94**（位移修好后的新参数）

旧值 0.30 是「10px 位移还没修」时算的，严重低估。修好后按「区域残差」法重算（环境夹具 `98502c34`，`--offset-top` 独立复算）：

| 区域 | 面积 | 残差 | 折算进 body |
| --- | ---: | ---: | ---: |
| band（health 33px） | 5.67pp | 16.83% | 0.95pp |
| band（attention 38px） | 6.53pp | 30.91% | 2.02pp |
| `.p-todo`（161px） | 27.66pp | 18.89% | 5.23pp |
| metrics 区（310px） | 53.26pp | 15.48% | 8.25pp |

**`env-health-attention` 的判断（落盘前就该说清）**：todo 上界 5.23pp，但 metrics 区还有 8.25pp 是**文本内容 + 字体度量**（与 env-health、env-rollback 同型，CSS 收不动）。⇒ **补 todo 是「12.80 → 8~11」的动作，不是进门保证；落地后若仍在 10% 外，没有更多结构项可补。**

## 三、归类改判（今晚第二次改判）：`library` 5 屏不是「Portal 模态 ↔ 页内区块」

**判据（可复算，两条几何事实）**：
1. 稿五个弹窗**都有 `.sy-veil` 1280×800 全窗遮罩**；
2. 弹窗 x 分别 **380 / 380 / 380 / 430 / 410**，全部等于 `(1280 − w)/2`（容差 4px）。

两条都满足 ⇒ **稿本身就是模态**，映到 562 槽位时 x 变负、左半出画 —— 是**几何投影**，不是页内。

`about-release-notes` / `activity-cancel` 同理：`.tp-veil` fixed 1280×800 + `.tp-dialog` x=379 = (1280−522)/2。

**改写后的四类（11 屏 → 实际分类）**：

| 类 | 屏数 | 屏 | `inline` |
| --- | ---: | --- | --- |
| **甲 两边都是模态** | **11** | sync 4（diff/restore/settings/push-preview）+ **library 5** + about-release-notes + activity-cancel | **无用**（会把它们推离稿），要改「按屏宽高」 |
| 乙 稿纯页 | 2 | env-rollback / -preview | **已做完**（−36.86 / −33.37） |
| 丙 稿页内抽屉 | 1 | env-profile-drawer | 有用但要重排内容（正文按 340） |
| 丁 两边都没弹窗 | 1 | env-incident-drawer | 无意义 |

**影响**：原计划「给 library 5 屏做 inline」这条方向作废；正确解法是**按屏宽高的尺寸子类**，同法已在 `sync-settings` 兑现 **−13.5pp**（`min-height:740px`）。

**甲类差的是宽高，差最小的三屏最可能一条规则进门**：`library-inspect` 差 **7px**（稿 520×588 ↔ 522×595，当前 14.3%）、`library-delete` 差 **15px**、`library-pull` 差 **28px**；最大的是 `library-restore` **160px**（520×692 ↔ 522×532）与 `sync-push-preview` **196px**（520×341 ↔ 522×537）。

## 四、`inline` 的总账（决策用）

- 已做：1 处原语 prop + 2 行传参，得 **70.23pp**（乙类两屏）。
- 再铺只剩 **1 屏**（丙类 `env-profile-drawer`），且需内容重排，推算只到 ~28%、不进门。
- **明天全铺 `inline` 能进门的屏 = 0**；该铺的是「按屏宽高」的 11 处尺寸类（合并约 6–8 条 CSS 规则，不动原语、不动 tsx）。

## 终版 8 的 PASS / FAIL / NOT VERIFIED

- **PASS**：达标 4 屏全部落盘并经我无注入复跑确认；兑现比更新为 0.94 并附区域残差表；甲类改判有两条可复算判据；`inline` 总账与尺寸类方向。
- **FAIL**：`env-health-attention` 12.80% 未达标（todo 落地后仍可能差 0.3~2.5pp）；甲类 11 屏的尺寸类尚未实装。
- **NOT VERIFIED**：甲类各屏尺寸类的真实收益（只有 `sync-settings` 一处已验证）；丙类 ~28% 是推算；`library-inspect/delete/pull` 改完能否进门未实测。

---

# 终版 9（2026-12-10 00:2x · 达标 5 屏 + 第 6 条被证伪）

## 一、达标 5 屏

| 屏 | 值 | 口径 | 来源 |
| --- | ---: | --- | --- |
| `library` | **0.7%** | 整槽位 | 我 23:0x |
| `sync-v2-tasks` | **9.3%** | 整槽位 | 我 23:1x |
| `env-repair` | **9.33%** | `.ev-body` | 环境夹具 `130f9714` |
| `env-health` | **7.94%** | `.ev-body` | 落盘，我无注入复跑确认 |
| **`library-delete`** | **7.7%** | 整槽位（稿 `data-for`=0，页面态） | 工兵实测；**本轮我用 `compare_design` 重新量到 7.7%，逐位一致** |

`library-delete` 此前不在台账里 —— 它在门内已经有一段时间，只是没人量过。这条说明台账的「未跑像素」一栏里可能还藏着已达标的屏。

## 二、第 6 条被证伪的结论：「按屏宽高能救 11 屏」不成立

同步页重构把三处基类逐条读了：`.sy-dialog`（`sync-ui.css:229`）、`.lb-dlg`（`library-ui.css`）、`.tp-dialog`（`tp-ui.css:555`）——**都只写 `max-height: 740px`，没有 `height`**。
⇒ 量到的稿高是**内容自然高**，不是盒子尺寸。逐屏「稿外框高 − 稿正文内容高」恒为 library 113 / sync 111 / tp 106（head+foot+内距+边框）。

**所以**：`min-height` 只在稿顶到 740 上限时才成立 —— 11 屏里只有 `sync-settings` 一屏（已做，−13.5pp）。其余 10 屏补 `min-height` **只补空白、补不到内容**；反过来实现比稿高的 5 屏要 `max-height` 收，而稿的正文体全部 `scrollHeight == clientHeight`（稿不滚），收下来会造出稿里没有的内滚条。

**真正的缺口只有 3 处**（规则数由「6–8 条」修正为 **3–4 条**）：

| 缺口 | 屏 | 事实 | 做法 |
| --- | --- | --- | --- |
| **宽 8px** | `activity-cancel`（35.4%）、`about-release-notes`（37.2%） | 正文**内容已一致**（`scrollHeight == clientHeight`，269==269）；实现只挂 `dialogCard`，宽被 `max-width: calc(100vw−48)` 钳成 514，稿 520 | 一条 `.dialogTp { width:520px; max-width:none }` 修两屏 |
| **类冲突** | `library-restore` | classList = `dialogCard / dialogWide / dialogLibrary`；`.dialogWide` 后置且同特异性，把 `.dialogLibrary` 的 `max-height:692` 压掉（computed 读回 `min(620px,600px,92%)`） | 先删 `wide`（1 行 tsx），再量；还有 68px 未解释 |
| **尺寸类无效的** | `inspect` / `consult` / `autosync` / `push-preview` / `channel-config` | `inspect` 稿 588 ↔ 实现 595 只差 7px，但正文内容 **475 vs 7012**（15 倍，内滚塞进去）；`channel-config` 净框 54 vs 111 ⇒ 缺 footer（57px） | 归内容差 / 结构差，**尺寸类无效** |

## 三、`env-health-attention`：todo 保留（裁决），最终状态 13.5% 附近、不再排人

- 补 todo 后实测从 **12.80% 变差到 15.48%**（无 CSS 中间态）；按稿 CSS 近似注入 13.97%；再把卡行高压到 attention 态的 149 只到 13.47%。
- **两个推算都被否**：我的「面积×残差」估 10.3%、工兵的「兑现比 0.94」估 5~9%，实测都是变差。
- 裁决（Chief）：**保留 todo**。稿里有这块，渲染它结构正确；像素上涨是「指标惩罚正确结构」（对齐后 metrics 区的内容差被暴露），不该靠删真实元素换数字。
- **单列一条结论**：`grid-auto-rows:169px` 是按 **health 态**定的固定值，attention 态稿卡是 **149**。将来要修必须**按态取值**（`:has()` 或按 `data-tone` 分支），不能直接改成 149，否则破坏 health。

## 终版 9 的 PASS / FAIL / NOT VERIFIED

- **PASS**：达标 5 屏（`library-delete` 我重新量到 7.7%）；第 6 条被证伪有基类源码依据；3 处真缺口与「尺寸类无效」的 5 屏分开；attention 裁决与「卡行高两态冲突」单列。
- **FAIL**：`env-health-attention` 最终仍在 13.5% 附近（内容差主导）；`library-restore` 删 `wide` 后 68px 未解释。
- **NOT VERIFIED**：`activity-cancel` / `about-release-notes` 加 `dialogTp` 后的真实值；`library-restore` 删 `wide` 后的落点；台账「未跑像素」的 30 屏里是否还有别的达标屏（`library-delete` 就是先例）。

---

# 终版 10（2026-12-10 00:5x · sync 六屏夹具偏移修正前后）

## 一、达标 6 屏（含本轮新挖出的 `home/import`）

| 屏 | 差异 | 口径 | 备注 |
| --- | ---: | --- | --- |
| `library` | **0.7%** | 整槽位 | 首页夹具独立复核逐位一致；残余 3 小块约 1.2% 面积，压到 0 收益 ≤0.7pp，不排人 |
| **`home/import`** | **4.4%** | 整槽位 | 本轮 sweep 新发现（此前从未测像素） |
| `library-delete` | **7.7%** | 整槽位 | 首页夹具复核一致 |
| `env-health` | **7.19%** | `.ev-body` | 清 `metricCard` margin 后的值（7.94 是清之前，别混用） |
| `sync-v2-tasks` | **9.3%** | 整槽位 · baked `single` | **带折扣**：实现只渲染主面板、稿 6 态无渲染单元；不等于一比一 |
| `env-repair` | **9.33% / 9.38%** | `.ev-body` | 我 9.33、首页夹具独立复核 9.38，差 0.05pp 属测量时刻，两个都标 |

## 二、sync 六屏：偏移修正前 → 修正后（`-49` → `-73`，push-preview 的 y `-33` → `143`）

| 屏 | 档 | 修正前 | **修正后** | 变化 |
| --- | --- | ---: | ---: | --- |
| `sync-settings` | `p1` | 20.0~20.92% | **14.87%** | **−5.1~6.1pp** |
| `sync-autosync` | `off` | 31.81% | **24.56%** | **−7.25pp** |
| `sync-conflict` | `view` | 10.45% | **10.45%** | 不变（它本来就钉对了） |
| `sync-channel-config` | `git` | 54.63% | **54.63%** | **完全不变** ⇒ 见 §三 |
| `sync-push-preview` | 无态 | 45.44% | **41.98%** | −3.46pp（y 修好后仍有 42%，主因是底页口径 + 内容） |
| `sync-main` | `pending` | 18.50% | **18.66%** | **+0.16pp（略变差）**，如实记 |

修正后 sync 的接近门：`sync-conflict` **10.45%**（差 0.45pp）、`sync-settings` **14.87%**（差 4.87pp，从 20.9 掉下来）、`sync-main` 18.66%。
其余 sync 屏（banners / channel-menu / diff / restore / workdir / v2-tasks）在修正前后都是「无弹窗或不依赖该偏移」，数值不受影响。

## 三、一条被推翻的因果：`channel-config` 的 24.7pp 差**不是**偏移造成的

修正偏移后它仍是 **54.63%**（与修正前逐位相同）⇒ 先前「29.9 vs 54.63 = 偏移算错」的推断不成立。
两个数分属不同夹具状态或不同映射版本，**仍需查夹具缺 `repos` mock 那条**；在此之前该屏任何像素数都标「不可引用」。

## 终版 10 的 PASS / FAIL / NOT VERIFIED

- **PASS**：达标 6 屏表（含 `home/import`、`env-repair` 双值、`env-health` 报 7.19）；sync 六屏前后双值（含 1 屏略变差如实记）；`channel-config` 因果被推翻并点名；台账开头已加硬规则。
- **FAIL**：`sync-channel-config` 仍无可引用值；`sync-push-preview` 修正后仍 41.98%（底页 + 内容）。
- **NOT VERIFIED**：`channel-config` 真实值（需查 `repos` mock）；`sync-main` 的 +0.16pp 是单次读数、未复跑，可能是噪声。

---

# 终版 11（2026-12-10 01:0x · `sync-settings` 12.46 vs 14.87 定案）

## 一、结论：**12.46 是对的，我那个 14.87 作废**

三条证据：

1. **两个工具同一比对框**。`compare_design(state=p1)` 本轮实测 **12.4%**，`pixel-diff --clip slot` 实测 **12.46%**，差 **0.06pp**（在 0.8pp 工具口径内）。两边报的都写明是 **562×664 content box** —— 不是 610×688 的 border box。
2. `pixel-diff` 本轮对同一屏跑两次（不传态 / 传 `p1`）**都是 12.46%** —— 而稿的 `data-state="p1"` 本来就是 baked，两个档位等价。
3. 我那个 **14.87% 现在复现不出来**（同一命令、同一档位、同一偏移值 `-73 / -33`）。

**归因**：14.87 是在工兵改夹具 `df3835f3`（`-49` → `-73`）的前后窗口里测的 —— 与今晚 `channel-config` 29.9/54.63、`activity-cancel` 35.4/44.7 是同一类：**夹具重写窗口内的读数不可用**。

## 二、跨工具对照的硬规则（补进台账开头第二条）

`pixel-diff --clip slot` 与 `compare_design`（不传 size 时的 main 槽位）**比的是同一块 562×664 content box**，可以直接对照，容差 0.8pp。
但两条前提缺一不可：**① 同一时刻（夹具不在重写窗口）② 同一档位（`--design-state` 与 `compare_design --state` 取同一个 token）**。

## 三、sync 六屏最终值（定稿）

| 屏 | 档 | 最终值 | 来源 |
| --- | --- | ---: | --- |
| `sync-settings` | `p1` | **12.46%** | 工兵 `df3835f3`；我本轮双工具复核 12.4 / 12.46 |
| `sync-autosync` | `off` | **24.49%** | 工兵（我 24.56，差 0.07 可接受） |
| `sync-push-preview` | 无态 | **41.98%** | 工兵（`-73 / 143` 组合最好） |
| `sync-main` | `pending` | **18.66%** | 单次读数，+0.16pp 属噪声量级 |
| `sync-conflict` | `view` | **10.45%** | 偏移修正前后完全不变（本来就钉对） |
| `sync-channel-config` | `git` | **不可引用** | 偏移修正后仍 54.63 vs 口径表 29.9，需查 `repos` mock |

## 终版 11 的 PASS / FAIL / NOT VERIFIED

- **PASS**：12.46 由两个独立工具交叉确认（差 0.06pp）；14.87 作废并给出归因（夹具重写窗口）；跨工具框一致性的判定写成可执行规则；六屏最终值定稿。
- **FAIL**：`sync-channel-config` 仍不可引用；我先前把 14.87 写进台账（已在本节更正）。
- **NOT VERIFIED**：`channel-config` 真实值；`sync-main` +0.16pp 是否噪声。

---

# 终版 12（2026-12-10 00:4x · 帧核规则 + `channel-config` 定案 + `home-export`）

## 一、sync 六屏定稿（加「帧核」列）

| 屏 | 档 | 最终值 | 帧核 | 说明 |
| --- | --- | ---: | --- | --- |
| `sync-settings` | `p1` | **12.46%** | 待工兵三步核 | 双工具交叉确认（12.4 / 12.46，差 0.06pp） |
| `sync-autosync` | `off` | **24.49%** | 待核 | 我 24.56，差 0.07 |
| `sync-push-preview` | 无态 | **41.98%** | 待核 | `-73 / 143` 组合最优 |
| `sync-main` | `pending` | **18.66%** | 待核 | 单次读数，+0.16 属噪声量级 |
| `sync-conflict` | `view` | **10.45%** | 待核 | 偏移修正前后不变（本来就钉对） |
| `sync-channel-config` | `git` | **25.25%（稳定帧）** | **作废 54.63 / 29.9** | 280ms 时弹窗**尚未挂载**，54.63 量的是空帧；去遮罩 inject 一分未变、隐藏底页只值 0.78pp、两档同值，三条排除都实测 |

## 二、`sync-channel-config` 25.25% 的构成

弹窗框内 **16.51pp**、下方带 7.84pp、上方 0.38、右外 0.51。
弹窗正文里有红字 `Cannot read properties of null (reading 'repos')` ⇒ **夹具缺 `repos` mock**（夹具问题，不是实现 bug）；它属「弹窗框内 16.51 格」的一部分，不是那 24.7pp 差的原因。

## 三、`home-export`：11.73%，差 1.73pp

CSS 批落地后从 12.46 降到 **11.73%**；预测 7.3~8.0 未兑现（见 §五）。
**剩下的差在几何，不在文字**：卡片容器宽 **536 vs 稿 542**（内距差 6px 会整体压缩每行文字起点）、行的纵向起点需与稿比（工兵在量）。
⇒ 状态标「**CSS 已到顶，剩差在几何**」，工兵正在量这两条，量完判断能否挤过 1.73pp。

## 四、`sync-diff` / `sync-restore` 的 pin 仍是旧值 `-49`

两屏稿里没有弹窗 ⇒ 改数值预期无收益。但工兵要补一条前提：**实现侧是否存在 `[data-cm-dialog]`**？（存在则说明「有弹窗、只是稿没有」，结论要改成「因为稿侧无对应物」而不是「改数值无收益」。）本轮不改它们的 pin，避免撞车。

## 五、今晚第 4 次「推算被打脸」

| # | 推算 | 实测 | 差 |
| --- | --- | --- | --- |
| 1 | band「面积×残差」→ 10.3% | 变差 1.17~2.68pp | 方向反了 |
| 2 | todo 落点 5~9% | attention 14.89% | 未兑现 |
| 3 | `home-export` 三种取法 7.3~8.0 / 6.8 / 4.9 | **11.73%** | 最保守取法也没到 |
| 4 | env 注入预测 13.6% | 14.96% | +1.4pp |

**规律：凡是基于「面积 × 残差」的推算都偏乐观，实测一律低于推算。** 明天排班不得用推算当承诺，只能作方向参考。

## 终版 12 的 PASS / FAIL / NOT VERIFIED

- **PASS**：台账加「帧核」硬规则（三步判据 + 29.4pp 实证）；六屏表加帧核列；`channel-config` 改为 25.25% 并作废两个旧值；`home-export` 11.73% 与几何方向；推算偏乐观的 4 条汇总。
- **FAIL**：`sync-channel-config` 仍 25.25%，弹窗内 16.51pp 与 `repos` mock 未解；`home-export` 差 1.73pp 未挤过。
- **NOT VERIFIED**：六屏的帧核结果（工兵在做）；`home-export` 两条几何能掉多少；`sync-diff/restore` 实现侧有无 `[data-cm-dialog]`。

---

# 终版 13（2026-12-10 00:5x · 三处更正，其中一条撤掉明天的活）

## 一、`env-cleanup`：94.26% 是**夹具占位**，不是最差屏

`env-cleanup.html` 里有一条写着「先给 0，跑通 style-diff 校正」的占位样式 `left:0!important; top:0!important; transform:none` —— 弹窗被钉在**左上角**（实测 rect 514×165 @0,0），而稿在中下。

| 状态 | 差异 |
| --- | ---: |
| 现状（占位 0,0） | 94.26% |
| **补位置+尺寸（`+49 / +175 / 464×261`）** | **69.99%（−24.27pp）** |

算式：slot content 原点 453,87 → 稿 `.ev-body` 453,**131**（低 44px = `.ev-nav`）→ 稿 `.p-dialog` **502,306 464×261** ⇒ 相对裁剪框 **+49 / +175**。
剩余 69.99% 是弹窗内部：宽 +50、**高 −96**（261 vs 165）⇒ `done` 档无结果渲染单元，**结构差，无 CSS 可收**。

⇒ **它不是「全项目最差屏」**；台账此前把它当最高值屏是错的。真实值 **69.99%**，且不进 CSS 队列。

## 二、`market` 两屏的步数差：**撤出施工单**

| 项 | 事实 | 处理 |
| --- | --- | --- |
| `market-detail` 稿 5 格 ↔ 实现 4 格 | 缺的那格是「冲突」，而实现**在有冲突时就是 5 步**、同序同文案（`market-import.ts:152` + 单测 `marketReviewSteps(true) → ['preview','select','conflicts','confirm','result']`） | **既不是稿缺陷也不是实现差**，是夹具没喂冲突数据（`conflictResolutions: {}`）。**撤出施工单**；正确做法是建一屏带冲突的夹具 |
| `market-install` 稿 6 格 ↔ 实现 4 格 | 拆两条：「冲突」格同上（数据驱动）；「下载」格是**真结构差**（`marketReviewSteps` 无 download 键），且**不是稿缺陷**——市场安装「先下载再预览」是真实阶段 | 「下载」格补它要动联合类型 + 2 个字典键 + 初始步推进，收益上界 **≤1pp**（步骤条整带 21px = 3.16%）⇒ **建议不排** |

## 三、`sync-channel-config` 定 **29.52%**（补 mock 后稳定帧），三个旧值一并作废

| 值 | 作废原因 |
| --- | ---: |
| **54.63%** | 280ms 空帧（弹窗未挂载） |
| **25.25%** | 错误态（`repos` 未 mock，页面报错、元素更少） |
| **29.9%** | 来源不明（旧夹具版本） |
| **29.52%（现行）** | 补 mock 后稳定帧，@HEAD 可复现：`--settle 1600` |

**要注意的方向**：补 mock 后**反而 +4.27pp**（25.25 → 29.52）—— 因为**错误态元素更少、恰好更像稿**。这是「**像素惩罚正确结构**」的第三次实例（前两次：attention 的 todo、以及 `env-health` 的 band 起初 +0.37pp）。

## 终版 13 的 PASS / FAIL / NOT VERIFIED

- **PASS**：`env-cleanup` 从「最差屏」更正为夹具占位（含可复算的 +49/+175 算式）；market 两屏步数差撤出施工单并给替代做法；`channel-config` 定 29.52 且三个旧值逐一说明作废原因；「像素惩罚正确结构」三例成组。
- **FAIL**：`env-cleanup` 69.99% 仍无 CSS 可收（缺 `done` 渲染单元）；`channel-config` 离门 19.5pp。
- **NOT VERIFIED**：`env-cleanup` 高 96px 缺哪几个渲染单元未逐行枚举；`channel-config` 补 mock 后四块构成（同步页重构在做）；market「下载」格补完的真实像素。

---

# 终版 14（2026-12-10 01:0x · 遮罩口径差（今晚最大一笔）+ 两处改判）

## 一、遮罩口径差：4 屏双值（含 / 不含）

环境夹具扫完 57 屏（58 个稿文件）：**稿只有画布外壳（`.dsh-modal` 白底）、实现却画了 32% 遮罩**的屏有 **4 个**。判据是纯 DOM：`.dsh-modal` 是 slot 的**祖先**（沿祖先链找），18 屏另有真 `sy-veil`/`tp-veil`（`rgba(15,17,21,.32)` + `blur(3px)`），与实现的 `--cm-mask` 一致。

| 屏 | 含口径差 | **不含** | 口径差 |
| --- | ---: | ---: | ---: |
| **`sync-restore`** | 73.11% | **18.20%** | **54.91pp** |
| **`sync-diff`** | 66.27% | **26.81%** | **39.46pp** |
| `env-cleanup` | 81.25% | 59.14% | 22.11pp |
| `env-profile-drawer` | 40.40% | 27.78% | 12.62pp |

**两屏此前一直没进台账**（只记「pin −49、结构差」），实测 73.11 / 66.27 看着很差，但其中 54.9 / 39.5pp 是遮罩造成的 ⇒ **`sync-restore` 的真实差是 18.20%，不是「结构差得离谱」**。
`env-cleanup` 的 94.26 作废（夹具占位）；`env-profile-drawer` 的旧「只去遮罩 32.34」改为 **27.78**（稿是白画布不是透明露底页）。
**不许改 `--cm-mask`**（全局 token，会坏所有弹窗屏）；改白只作诊断口径。

另：17 屏「实现缺 blur」实测只值 **0.14pp**（`sync-settings` 12.46 → 12.32），噪声级、不立项。

## 二、`sync-conflict` 改判：**不是第 7 屏候选**

0.45pp **不在口径上** —— 四项全排除：底页（两侧都无弹窗节点，页面态）、遮罩（稿 `.dsh-scrim` 在内容**之下**，6 个取样点两侧全白）、整体位移（`translateY` 扫描最优 **0.29pp**）、字号（13px → **0.00pp**）。
7.73pp 全在 `sy-conf3`：稿是**三张卡**（本地/远端/共同祖先，各含 `sha256` 徽章 + 四行 JSON），实现是合并任务面板，三卡不存在。
⇒ 记 **10.45%，干净真实差、结构差、建议不排**，不再列进明天的候选。

## 三、`market-detail` 的「26 组 ↔ 11 组」是口径错

首页夹具更正：baked 可见是 **12 ↔ 11**，**真差 1 组**（只有「体积」真缺，`review.content.*` 里没有体积键）；26 是**跨全部组态**的合计（本次导入 5 + 执行结果 5 + 校验错误 2 都 `display:none`）。

**补数据反而 +8.49pp**（22.72 → 31.21）：数据一真，`selection` 覆盖到插件清单/MCP/Agent 预设，实现多渲染一块**稿上没有的 60px「已勾选高风险分区」banner**。
⇒ 台账此条改为 **12↔11、真差 1 组**，并注明「补数据无收益，属**像素惩罚正确结构的第 2 例**」。

## 终版 14 的 PASS / FAIL / NOT VERIFIED

- **PASS**：四屏双值（含/不含）入台账并各给口径差 pp；`sync-conflict` 改判四项排除；`market-detail` 组数更正与补数据实测；blur 0.14pp 排除。
- **FAIL**：`sync-restore` 18.20% / `sync-diff` 26.81% 仍远离门；`env-cleanup` 59.14% 无 CSS 可收。
- **NOT VERIFIED**：`env-cleanup` 的 `p-scrim` 只测了「不遮 59.14 / 全遮 81.25」两端，未做按稿 16% 的中间档；`sync-restore` / `sync-diff` 去掉遮罩后剩下的构成未拆。

---

# 终版 15（2026-12-10 01:1x · restore/diff 改判不可比 + 第 8 个判据坑 + install 改判）

## 一、`sync-restore` / `sync-diff`：**不可比（容器形态不同）**

三档数值并列记录，性质单列：

| 屏 | 含遮罩口径差 | 不含遮罩 | 性质 |
| --- | ---: | ---: | --- |
| `sync-restore` | 73.11% | 18.20% | **不可比（容器形态不同）** |
| `sync-diff` | 66.27% | 26.81% | **不可比（容器形态不同）** |

**决定性实验**（把实现内容整个移出视口）：

| 屏 | 白遮罩现状 | **实现只剩白** | 实现内容的额外贡献 |
| --- | ---: | ---: | ---: |
| `sync-restore` | 18.20 | **7.39** | **+10.81pp** |
| `sync-diff` | 26.81 | **6.55** | **+17.72pp** |

⇒ `18.20 ≈ 7.39 + 10.81`、`26.81 ≈ 6.55 + 20.26`，**几乎没有重合抵扣**：实现的弹窗内容与稿的页内区块基本不重叠。

**根因不是内容多少，是「容器形态 + 高度」**：

| 判据 | restore | diff |
| --- | --- | --- |
| 弹窗高 vs 稿内容高 | **279 vs 591（缺 312）** | **411 vs 558（缺 147）** |
| 高度不足造成的差 | **7.88pp** | **9.12pp** |
| 弹窗区不重合 | **7.08pp** | **17.69pp** |
| 位置是否主因 | **否**，对齐只值 0.29pp | **否**，只值 0.65pp |

⇒ 此前记的「正文 1260 vs 579」「净框 56 vs 113」在 18.20 里**不是主块**。
**唯一路径 = 实现改成页内区块**（同 `env-rollback` 那次 inline −36.86pp），属实现行为变更、要点头；**无 CSS 路径**。

## 二、第 8 个判据坑：**裁决前先选区域口径**

**「整槽位」对整块纵向位移是失明的。**
实证：`market` 页头挂上后整槽位 **25.96 → 25.96（0.00pp）**；换卡区域口径（562×528）立刻看出 **28.27 → 27.38（−0.89pp）**。
⇒ 规则：**凡改动涉及整块位移 / 容器高度，必须同时给「整槽位」与「受影响区域」两个口径**，只给整槽位不算数。

## 三、`market-install` 的 3.18pp 改判：**阶段差**

- 细拆 10 条带：**7 条带（287px = 槽位 43% 面积）残差 0.36%**，是纯空白对纯空白的抗锯齿噪声；真正有差的只占槽位 **18.5%** 面积。
- 两侧 DOM 叶子对照：稿在 y≥240 只有 **1 个叶子**（一行提示），实现有 **11 个**（3 组键值 + 3 个徽章 + 2 个按钮）。
- 性质：**稿画「下载中」、实现渲染「复核预览」**——实现没错，只是阶段不同。
- **换序进不了门**：只把步骤条移到标题后的上界 = 12.95 − 2.97 = **9.98**（贴门），且换序会把下方内容整体下移 ~60px、偏差重新分布。
- **真正的门 = 补 `download` 渲染单元**：一次解决标题文案（~0.8）、步骤条第 1 格、`statRow` 徽章行（1.63）、`actionRow`（0.57）、卡片形态（2.23 主要部分）⇒ 合计上界 **≈5.2pp**，且与稿同构。

## 终版 15 的 PASS / FAIL / NOT VERIFIED

- **PASS**：restore/diff 三档数值与「不可比」性质并列；决定性实验与逐带增量（加总对上）；高度不足与不重合两个 pp 分量；第 8 个判据坑带 0.00 vs −0.89 实证；install 阶段差定性与进门路径改判。
- **FAIL**：两屏仍不可比、无 CSS 路径；install 12.95% 未进门。
- **NOT VERIFIED**：inline 后两屏真实像素（工兵在试）；补 `download` 后真实像素（5.2pp 是逐项上界相加的推算）；`MarketDownloadResult` 有无进度字段。

---

# 终版 16（2026-12-10 01:2x · 达标 7 屏 + 三笔数字修正 + sync 终盘）

## 一、`market-install` 同档 **8.38%** → 达标 **7 屏（带限定）**

**12.95% 是档位不匹配的假差**：稿 baked 档是 `download:下载中`（DOM `[data-for="download"]` 是 flex、另两个 none），而夹具一直渲染「复核态」。同档（稿 download ↔ 实现下载中）实测 **8.38%**（两帧 8.40 / 8.39）。

**必须带的限定（同一行写清）**：
- **57.68% 面积残差精确为 0**（两侧都空白）；8.38 全来自前 **36.5%** 面积，那片平均残差 **20.4%**。
- 稿 5 块、实现只有 2 块；**页头带残差 52.81%**。
- 性质：**「像素奖励空白」**，与今晚「像素惩罚正确结构」互为镜像。记「**数值达标、结构未对齐**」，**不与 `library` 0.7% 混为一类**。

**达标 7 屏**：`library` 0.7 / `home/import` 4.4 / `library-delete` 7.7 / `env-health` 7.19 / **`market-install` 8.38（带限定）** / `env-repair` 9.33 / `sync-v2-tasks` 9.34。

## 二、`env-cleanup` 真值 **33.66%**（不是 59.14）

稿 `p-scrim` 实测 **16% / 542×532 @(10,84)**；按形状对齐后 81.25 → **33.66（−47.59pp）**。
**不单调**：0% 比 16% 差 **23.56pp**（稿底页确实被 16% 压暗）⇒ 「改白 59.14」是错的档。

**替换「一律改白」的三类规则**：

| 稿的情况 | 做法 |
| --- | --- |
| 真遮罩 `sy-veil`/`tp-veil` 32%+blur | 与实现本来就一致，**不动**（17 屏） |
| `p-scrim` 16% / 542×532 | **按浓度 + 范围对齐**（`env-cleanup`） |
| 只有白画布 | **改白**，标「遮罩口径差」（`sync-diff` / `sync-restore` / `env-profile-drawer`） |

## 三、`env-profile-drawer` 不含口径差：27.78 → **27.58**

稿无 `p-scrim`、实现遮罩应透明；透明档实测 **27.58**。16% 档一分未变（40.40），因弹窗 514×583 几乎盖满视口、遮罩可见面积太小。

## 四、`sync` 终盘（同一份包 mtime `01:08:42`、`--settle 1600`、HEAD `c77bcbb9`）

| 屏 | 档 | 像素 | 归类 |
| --- | --- | ---: | --- |
| `sync-v2-tasks` | `single` | **9.34%** | **达标**（带折扣：只测到主面板） |
| `sync-conflict` | `view` | 10.45% | 结构差（7.73 全在三卡结构） |
| `sync-workdir` | `healed` | **10.42%** | 结构差（多两按钮）——**不是 10.0** |
| `sync-settings` | `p1` | 12.46% | **CSS 到顶**（上界 1.7 < 缺口 2.46） |
| `sync-confirm` | `decide` | 12.86% | 结构差 |
| `sync-channel-menu` | 页面态 | 13.45% | 结构差 |
| `sync-main` | `pending` | 18.66% | 结构差（缺概览卡 + 进度条） |
| `sync-autosync` | `on` | 24.49% | 结构差 |
| `sync-channel-config` | `git` | 29.52% | 结构差 + 口径（框内 21.24 / 底页 7.31） |
| `sync-banners` | 页面态 | 37.49% | 结构差 |
| `sync-push-preview` | 页面态 | 41.98% | 结构差 + 口径 |
| `sync-diff` | 页面态 | 66.27 / 26.81 | **不可比** |
| `sync-restore` | `pick` | 73.11 / 18.20 | **不可比** |

**四类统计**：达标 1 / CSS 到顶 1 / 结构差 9 / 不可比 2 = 13。**纯 CSS 路径只剩 settings 底部按钮 1.7pp，且不够 2.46pp 缺口。**
⇒ sync 空间**往前走全部要动 tsx，按屏分档、没有通用修法**。

## 终版 16 的 PASS / FAIL / NOT VERIFIED

- **PASS**：达标 7 屏（install 带四条限定）；cleanup 真值 33.66 与三类遮罩规则；profile-drawer 27.58；sync 13 屏终盘四类合计 13、workdir 改 10.42。
- **FAIL**：`env-cleanup` 33.66% 无 CSS 可收（缺 done 结果渲染单元）；sync 仍只 1 屏达标。
- **NOT VERIFIED**：cleanup 33.66 的三块构成（环境夹具在做）；install 三批落地后像素；`sync-diff/restore` 的 inline 结论。

---

# 终版 17（2026-12-10 01:3x · 最大一次翻案：inline 生效 + 四处修正）

## 一、`sync-restore` / `sync-diff`：**inline 生效 → 可比、部分改善**

上一轮「inline 零效果」是**测错了页面**：用 library 空间的 `restore.html`（classList 是 `dialogContentCenter dialogCard dialogWide dialogLibrary`）去验 `SyncRestoreDialog`。换回 `sync-restore.html` 后 classList 实测 **含 `dialogInline`**（`dialogInline dialogCard dialogSync`），正文 `max-height: none`。

| 屏 | inline 前 | **inline 后** | 变化 |
| --- | ---: | ---: | ---: |
| **`sync-restore`** | 73.11% | **16.55%** | **−56.56pp** |
| **`sync-diff`** | 66.27% | **22.56%** | **−43.71pp** |
| 对照 `sync-settings` | 12.46% | 12.46% | 未变 |
| 对照 `sync-conflict` | 10.45% | 10.45% | 未变 |

两屏都**优于「遮罩改白」诊断值**（18.20 / 26.81）⇒ 页内化不只是消口径差，真把容器形态往稿挪了。
**台账引用改为 16.55 / 22.56，性质「可比、部分改善」**；18.20 / 26.81 降为历史诊断口径。
按环境夹具四档判据：两屏都落在「12~18 / 12~23 = 部分改善」、**未进门**。

## 二、`sync` 终盘四类（更新后合计 13）

| 类 | 数 | 屏 |
| --- | ---: | --- |
| 达标 | 1 | `sync-v2-tasks` 9.34 |
| CSS 已到顶 | 1 | `sync-settings` 12.46（上界 1.7 < 缺口 2.46） |
| **结构差** | **8** | conflict 10.45 / workdir 10.42 / confirm 12.86 / channel-menu 13.45 / main 18.66 / autosync 24.49 / channel-config 29.52 / push-preview 41.98 |
| **夹具限制** | **1** | `sync-banners` 37.49 |
| **可比、部分改善** | **2** | `sync-restore` 16.55 / `sync-diff` 22.56 |

`sync-banners` 迁到夹具限制的依据：5 条告警合计 **34.88pp（93%）**，而稿把 5 条**互斥**告警并排画在一屏（真实 `status` 不可能同时满足），实现侧只渲染一条 `Cannot read properties of null (reading 'entries')` ⇒ **mock 不全**，不是实现差。

## 三、`env-cleanup` 的理论下限 **≈12.31%**（单列）

逐带（16% 按稿形状，`.ev-body` 562×582）：弹窗上方 9.69 + 弹窗区 7.49 + **稿弹窗多出带 13.86（主块，残差 84.04%）** + 弹窗下方 2.62 = 33.66。
尺寸补齐后：+高 261 → **23.21（−10.45）**；再 +宽 464 → **20.79（−12.87）** ⇒ **尺寸独值 12.87pp**。

**但弹窗上方 9.69 + 下方 2.62 = 12.31pp 与弹窗无关**（两侧都是底页，就是 `env-space` 那套内容）⇒ **即使弹窗完全对齐 + 补完结果渲染单元，cleanup 也不可能低于 ≈12.3%**。
补结果渲染单元的理论落点：20.79 → **约 14~17%（推算）**。**别指望它进门。**

**方法论反例**：32% 档下测出「宽 464 是负收益 +0.67」，16% 档下**翻转成 −2.42** ⇒ **浓度没对齐时测出的几何收益不可信**。

## 四、`env-profile-drawer` 27.58 的依据更正

不是「遮罩可见面积太小」——实测 **19.7%**（弹窗覆盖遮罩 80.3%），不小。16% 注入**确实生效**（computed `rgba(15,17,21,0.16)`），但 40.40 一分未变，原因是**逐通道阈值 8 的二值判定饱和**：32% → ≈178、16% → ≈217，与稿的差 ~77 / ~38，**都远超阈值 8** ⇒ 判定相同。

**方法论**：**computed 变了 + 像素没变 = 二值判定饱和**，不是注入失效。先读 computed 确认落地，再解释像素。

## 终版 17 的 PASS / FAIL / NOT VERIFIED

- **PASS**：restore/diff 改判（含 classList 实证与对照组零影响）；sync 终盘四类合计 13；banners 迁移依据（34.88pp / 93%）；cleanup 12.31 下限与尺寸独值 12.87；profile-drawer 依据更正与方法论。
- **FAIL**：restore 16.55 / diff 22.56 仍未进门；`sync-banners` 在 mock 补齐前不可引用。
- **NOT VERIFIED**：两屏剩余块的构成（工兵在拆）；`width 562` 放开 `!important` 后的收益；补 `entries` mock 后 banners 的真实值。

---

# 终版 18（2026-12-10 01:2x · `sync-confirm` 改判 + 终盘四类更新）

## 一、`sync-confirm`：从「结构差」改为「**夹具数据不足**」

同步页重构查清：**手风琴 + 折叠实现里本来就有** —— `SyncConfirmView.tsx:136` `groupSyncConfirmItems(displayItems)`、`:138` `collapsed` 状态、`:331` `open = collapsed[group.key] !== true`；分组键就是 `item.adapter`（`sync-confirm-groups.ts:30` `SyncConfirmGroupKey = SectionId | 'danger' | 'unknown'`）。
而夹具 11 项**全是 `adapter:'settings'`** ⇒ DOM 只出**一组「设置 11 项」**；稿是**三组**（配置 3 / 插件 4 / 会话 2，第 2 组折叠、item 高全 0）。

⇒ 7.57pp 里最大一块是「1 组 ↔ 3 组」，**补夹具数据比改代码便宜、风险为零**（P1 只动夹具）。推算 **2~4pp**，而它差 **2.86pp** 就进门。
P2/P3（批量按钮移到顶部、行内 tag + 行高 34/46）待 P1 实测后再定。

**必带提醒**：补三组后列表从 557 矮到 ~420、底部按钮上移 ⇒ **整屏纵向重排**，验收必须**同时给整槽位与清单区两个口径**（第 8 个判据坑）。
与 `sync-conflict` 的耦合：`SyncConflictDetail` 搜 `conflictGroup / conflictList / groupSyncConfirmItems` **0 命中**，只共用样式类名；P2/P3 新增类**不要叫 `conflictGroup*`**。

## 二、`sync` 终盘四类（合计 13，最终版）

| 类 | 数 | 屏 |
| --- | ---: | --- |
| 达标 | 1 | `sync-v2-tasks` 9.34 |
| CSS 已到顶 | 1 | `sync-settings` 12.46（上界 1.7 < 缺口 2.46） |
| **结构差** | **7** | conflict 10.45 / workdir 10.42 / channel-menu 13.45 / main 18.66 / autosync 24.49 / channel-config 29.52 / push-preview 41.98 |
| **夹具数据不足** | **1** | `sync-confirm` 12.86（补三组即可，推算 2~4pp） |
| 夹具限制 | 1 | `sync-banners` 37.49 |
| 可比、部分改善 | 2 | `sync-restore` 16.55 / `sync-diff` 22.56 |

**纯 CSS 只剩 settings 底部按钮 1.7pp，不够 2.46pp 缺口**；`sync-confirm` 是唯一「只动夹具就可能进门」的屏（差 2.86pp）。

## 终版 18 的 PASS / FAIL / NOT VERIFIED

- **PASS**：`sync-confirm` 改判带三处源码定位（分组/折叠/键类型）与夹具数据事实；终盘四类合计 13 且结构差 8→7、新增夹具数据不足 1。
- **FAIL**：`sync-confirm` 仍 12.86（P1 未落）。
- **NOT VERIFIED**：P1 补三组后的真实像素（2~4pp 是推算）；`sync-diff` 的 12.56pp 缺口是否可能靠内容补齐（缺口 > 内容空间 11.46）。

---

# 终版 19（2026-12-10 01:4x · 三处数字更新）

## 一、`market-browse`：页面级间距收口，主战场转卡内

七条尺寸**逐项命中稿值**（`box-probe` 实测）：页头 **44 @0** → 分段 **30 @54** → 筛选 **32 @94** → **卡顶 136**（一分不差）。

| 口径 | 前 | **后** | 判定 |
| --- | ---: | ---: | --- |
| 整槽位 | 25.96% | **23.17%（−2.79pp）** | 真实收益 |
| **卡区域（562×528）** | 27.38% | **28.23%（+0.85pp）** | **反而变差** |

**卡区域变差的原因**：位置对到 136 之后，卡内每行从「偶然部分重叠」变成「**稳定错位**」（之前卡顶 127/130 时行与行碰巧压上几条）。
⇒ 性质是「**位移对齐把内容差暴露出来**」，与 env 那批同型、不是改坏。
**页面级间距到此收口**（卡顶与稿逐位一致）；**主战场转卡内 28.23%**（需拆行高/内距/徽章）。

**落地时抓到一处真因**：`.marketView` 有**两块**规则，后置的 `gap: var(--cm-sp-4)`（8px）压掉了新加的 `row-gap:10px`（卡顶停在 130）；改成在原位把 `gap` 直接写 10、删掉重复声明（单一来源）才到 136。

## 二、`sync-confirm` 定性第二次改：**产品语义待决**

前一轮「夹具数据不足」也被证伪：三行源码 —— `SyncConfirmView.tsx:128` `displayItems = reviewItems(items)` → `sync-view.ts:1148` `reviewItems = items.filter(isListedItem)` → `:1143` `isListedItem = CONFIRM_REVIEW_KINDS.has(kind) || isToolchainChangeItem(it)`。
⇒ **只有需人工决策的 kind 才进列表**，`Update`/`Create` 默认自动采用、不渲染；夹具 9 项里只有 1 条 `Conflict` ⇒ 只出 1 组。
DOM 实证：body 里没有 `config/ui.json`、`sessions/2026-12-02-0905`、`wallpaper-engine`；「11 项」是 `config/settings.json` 里的 **11 个冲突键**，不是 11 个计划项。

⇒ 真差是**产品语义**：稿列**全量 9 项**（含「修改/新增」tag）↔ 实现只列**需决策项**。**夹具改不动它。**

**两条可选方案（明早一眼选）**：
- **A 改产品**：`isListedItem` 的可见性口径改成列全量 ⇒ 才谈得上三组；届时实现按 `SectionId` 分是 **4 组**，稿按类分 3 组，分组口径还要再定。
- **B 改稿**：把稿画成「只列需决策项」，向实现靠。

本轮补测（同一份包 `01:20:09`、`--settle 1600`）：`sync-confirm` 整槽位 **12.86%** / 清单区（`.sy-conf-list` 562×420）**14.09%**；对照 `sync-conflict` **10.45% 未变**。

## 三、`sync` 终盘四类（合计 13，第二次更新）

| 类 | 数 | 屏 |
| --- | ---: | --- |
| 达标 | 1 | `sync-v2-tasks` 9.34 |
| CSS 已到顶 | 1 | `sync-settings` 12.46 |
| 结构差 | 7 | conflict / workdir / channel-menu / main / autosync / channel-config / push-preview |
| **产品语义待决** | **1** | `sync-confirm` 12.86（A 改产品 / B 改稿） |
| 夹具限制 | 1 | `sync-banners` 37.49 |
| 可比、部分改善 | 2 | restore 16.55 / diff 22.56 |

## 四、`market-install` 8.38 基线加限定

install 分支**本来就有 `headRow`**（`MyConfigsView.tsx:778-789`：`SectionTitle`「条目详情」+ itemId + 按钮「返回我的配置」），而 `market-install-download` 夹具**直接渲染 `MyConfigsInstall`、绕开了它** ⇒ **8.38 里「页头带 52.81% / 3.50pp」含夹具偏差**，不能整块算作页头收益。
⇒ 达标 7 屏那条的限定补一句：**「页头带 3.50pp 含夹具偏差，待夹具按真实 `:778-789` 路径修正后重测」**。

## 终版 19 的 PASS / FAIL / NOT VERIFIED

- **PASS**：三处数字更新（browse 两口径 + 收口结论；confirm 定性第二次改 + 两方案；install 基线限定）；sync 终盘四类合计 13；`.marketView` 双规则覆盖的真因记录。
- **FAIL**：`market-browse` 卡区域 +0.85pp（内容差暴露）；`sync-confirm` 12.86 卡在产品决策。
- **NOT VERIFIED**：卡内 28.23% 的构成（未拆）；夹具按真实路径修正后 install 的真基线；「列全量」若采纳后的真实像素。

---

# 终版 20（2026-12-10 01:5x · 三处数字：install 真基线 / browse 到顶 / 第 9 个坑）

## 一、`market-install` 达标值 8.38 → **8.64%（真实路径基线）**

首页夹具按 `MyConfigsView.tsx:778-789` 复现了真实路径（有 `headRow`）：

| 变体 | 页头 | 整槽位 |
| --- | --- | ---: |
| 旧夹具（无 headRow） | 无 | 8.38 |
| **真实路径（有 headRow）** | 562×52 | **8.64** |
| 换 `MarketPageHead`（CSS 未覆盖，23 高） | 562×23 | 8.77 |
| 同上 + 注入到 44 | 562×44 | **8.87** |

- **夹具偏差 +0.26pp**（旧夹具比真实路径还「好」，因为少画一条 `headRow`）。
- **页头批次对 install 是负收益 −0.23pp**（8.64 → 8.87）；此前推算的 −2.56 **作废**。
- 逐块抵消：页头带 **52.81 → 13.95（−2.58）**，但标题块 **15.65 → 44.72（+2.19）**、步骤条 21.77 → 40.39（+0.56）⇒ 净 +0.26。
- 反直觉：`headRow`（文案错的「条目详情」）13.95% 比文案逐字一致的 `MarketPageHead`（23 高时 19.38%）更好 ⇒ **页头带残差由高度与垂直分布决定，不是文案**。
- `28px vs 26px` 返回链：**不修**（28 那版残差更低，方向不成立）。

⇒ 达标表 install 改 **8.64%**；它**本来就达标**，补三块是为结构正确、不是进门。门在**标题块 3.37 + 步骤条 1.22 + 任务卡**（稿有标题块与 6 格步骤条、实现只有骨架）。

## 二、`market-browse` 定性：**CSS 已到顶（颜色/内容差）**

三级口径放大（逐层）：

| 口径 | 比对框 | 差异 |
| --- | --- | ---: |
| 整槽位 | 562×664 | **23.17%** |
| 卡区域 `.mc-list-card` | 562×528 | **28.23%** |
| **行区域 `.mc-item`** | 536×78 | **41.37%** |

行内 169 条「改」按属性归类：**颜色类 83 条（49%）** —— `color` 26、`background-color` 21、四边 `border-*-color` 36；文字参数 15；padding 14（≤4px）。
**徽章那批尺寸零差**：`padding / border-radius / line-height` **0 条**，只剩 `color` 17（`rgb(42,93,158)` ↔ `rgb(57,103,199)`，无等价 token）、`bg` 17 条同浓度仅色相、4 条配对 artifact ⇒ 之前 `.marketView .badge`（500/1.25/pad 0 8/r999）**确实生效**。

⇒ `market-browse` **CSS 已到顶**，唯一剩 segItem 形态批（10 条值差、<1pp）。**要进门只剩两条路**：
- **补 market 专属色板 token**（立一层 `--cm-market-*`，像 `--cm-lib-*` 那样）——设计系统决策；
- **接受颜色口径差**并记入台账。

`--inject '#root{opacity:.5}'` 自检：28.23 → **21.63%**（生效，本轮数据可信）。

## 三、第 9 个判据坑：**`--inject` 用字面类名不命中**

`--inject '.marketHead{...}'` 无效（8.77 → 8.77），因为运行时类名是哈希 `H87Y1q_marketHead`；换 `[class$="_marketHead"]` 立刻生效（8.78 → 8.87）。
今晚第二次撞（第一次是 `.envPage` 字面类名不命中）。
⇒ **规则：`--inject` 与任何选择器诊断，一律用属性选择器（`[class*=...]` / `[class$=...]`），不用字面类名。**

## 终版 20 的 PASS / FAIL / NOT VERIFIED

- **PASS**：install 真基线 8.64 与四档实测；页头批次负收益 −0.23 与逐块抵消；browse 三级放大与 83 条颜色 token、徽章尺寸零差；第 9 个坑与两次实证。
- **FAIL**：`market-install` 的页头批次无效；`market-browse` 23.17% 无 CSS 路径。
- **NOT VERIFIED**：行区内「文本内容差」占比未逐字比对；补 `--cm-market-*` 色板能降多少；segItem 形态批实际收益。

---

# 终版 21（2026-12-10 02:0x · browse 18.75（今晚单项最大收益）+ 两处 stale + 第 10 个坑）

## 一、`market-browse` 23.17 → **18.75%（−4.42pp）**

分段条形态批落地（`73775788`）：

| 口径 | 改前 | **改后** | 变化 |
| --- | ---: | ---: | ---: |
| **分段条那一带**（562×30 @ offset 54） | 98.30% | **1.12%** | **−97.18pp** |
| **整槽位** | 23.17% | **18.75%** | **−4.42pp** |
| 卡区域（562×528 @136） | 21.50% | 21.50% | 0（与本批无关） |

**算术自洽**：带宽面积 562×30 / 373 168 = **4.52%**；4.52% × 97.18% = **4.39pp ≈ 实测 4.42pp**（差 0.03pp 量化误差）⇒ 收益全在这一带，**没有第二条暗收益**。「改前」用 `--inject` 注回旧值测，整槽位精确回到 23.17，归因成立。

**性质：值差，不是结构差** —— 稿与实现 DOM 都是「容器 + 2 个 button」，差的只是容器被画成「带底色的槽」。

| 项 | 改前 | 改后 | 稿 |
| --- | --- | --- | --- |
| 项 padding | `0 10` | **`0 14`** | `0 14` |
| 项 radius | 12 | **999（`--cm-r-pill`）** | 999 |
| 项 line-height | 21 | **12.5** | 1 |
| 选中态 | 白底 + 阴影 | **反色实心**（底 `--cm-text-1` / 字 `--cm-surface-1`） | 反色实心 |
| 容器 | gap 2 + 灰底槽 | **gap 8 / `background:none` / padding 0** | 无底无内距 |

⇒ 定性改为「**尺寸与形态已全部到位，剩颜色 token**」，离门 8.75pp。

## 二、两处 stale（**盘面变更**导致历史数失配）

| 项 | 台账旧值 | **当前盘面** | 判定 |
| --- | ---: | ---: | --- |
| `market-browse` **卡区域** | 28.23 | **21.50%**（offset 136，`--settle` 280/1600 同值，**不是未挂载帧**） | **stale，不再引用**；卡内「83 条颜色 + 内容差」的定性不变，基线用 21.50 |
| `market-myconfigs` | 29.5 | **25.53%** | **stale**，给 25.53 |

**原因**：它们**是在别的盘面上取的**（夹具或实现改过），不是测量错误 —— 与 `14.87 / 29.9 / 54.63 / 35.4` 同类，但那四个是「帧/包问题」，这两个是「**盘面变更**」。

## 三、第 10 个判据坑：**盘面变更导致历史数失配**

同一个屏、同一命令、不同时间的数字对不上，除了「帧未挂载」「包不一致」，还有第三种成因：**实现或夹具在这期间被改过**，旧数在新盘面上物理上不可能复现。
⇒ 规则：**引用任何历史像素前，先在同一盘面上复跑一次**；复跑不出就标 `stale（盘面变更）`，不要试图解释差值。
本晚实例：`market-browse` 卡区域 28.23 → 21.50、`market-myconfigs` 29.5 → 25.53。

## 终版 21 的 PASS / FAIL / NOT VERIFIED

- **PASS**：browse 18.75 与带内 98.30→1.12、算术自洽；形态批五项前后对照；两处 stale 与盘面变更归因；第 10 个坑。
- **FAIL**：browse 仍 18.75%（离门 8.75pp）；标题块/步骤条/任务卡仍缺。
- **NOT VERIFIED**：两处 stale 的盘面差异具体来自哪次改动（只证明「今天不是这个值」）；暗色档下反色实心的对比度；`--cm-market-*` 试验结果（工兵在做）。

---

# 终版 22（2026-12-10 02:1x · 墨迹上限 13.84% + CSS 闭合清单）

## 一、颜色/文字参数收益的可引用上限：**13.84%**

纯注入试验（零源文件改动，`1eceeb38`）：

| 项 | 结果 |
| --- | ---: |
| 83 条色值全对齐（整槽位） | 18.75 → **18.63（−0.12pp）** |
| 同上（行区域 536×78） | 19.70 → **20.07（+0.37pp，更差）** |
| 去掉 4 条 artifact 的子集 | 18.75 → 18.62（−0.13pp） |
| **`#root > * {visibility:hidden}`** | **13.84%** |

**13.84% 是「稿的墨迹面积」**（稿在槽位里真正画了东西的像素占比）—— 任何样式对齐的天花板。
于是 **18.75 = 13.84（稿有墨、实现画不出同样的墨：字形/内容/位置）+ 4.91（两边都画了墨但不一样：形状与颜色）**。

**因果链**：颜色只作用在「墨」上，而每条颜色差只覆盖几个像素 ⇒ **83 条全对齐只换 0.12pp**。
⇒ **`--cm-market-*` 色板路线作废**（省掉一整层设计系统决策）。

**自检纪律（新）**：这一屏**不能用 `opacity` 做注入自检**（只动 0.25pp，因墨迹稀疏），必须用**隐藏整棵树**（18.75 → 13.84，决定性）。前三条自检只动 0.1~0.7pp，差点被误判成「注入未生效」。

## 二、三处 stale 第二次确认（盘面变更）

| 项 | 台账旧值 | 当前（同一次构建） | 各偏移/档位 |
| --- | ---: | ---: | --- |
| `market-browse` 卡区域 562×528 | 28.23 | **21.50%**（offset 136） | offset 0 = 24.24；280/1600 同值 |
| `market-browse` 行区域 536×78 | 41.37 | **19.70%**（offset 281） | offset 0 = 23.88 |
| `market-myconfigs` | 29.5 | **25.53%** | 同上不复现 |

三个数在任何偏移、任何 settle 下**都不复现**（差 6.7 / 21.7pp）⇒ **不是口径问题，是盘面变了**（夹具或实现被改过）。

## 三、CSS 侧闭合清单（明早一眼看：CSS 真的没剩活）

| # | 项 | 状态 |
| --- | --- | --- |
| 1 | 页面级七条尺寸（页头 44 / 分段 30 / 筛选 32 / 卡顶 136） | **已做**（逐项命中稿值） |
| 2 | 分段条形态批（padding/radius/line-height/反色选中/去灰槽） | **已做**（带内 −97.18pp、整槽位 −4.42pp） |
| 3 | market 徽章作用域（500 / 1.25 / pad 0 8 / r999） | **已做**（尺寸零差） |
| 4 | `--cm-market-*` 色板 | **已作废**（全对齐 −0.12pp） |
| 5 | `envPage` 23 条 + 组 E + 栅格 + `metricCard` margin + `segGroup` margin | **已做**（`env-health` 7.19% 进门） |
| 6 | `sync` 按屏高度子类（`dialogSyncSettings` min-height:740） | **已做**（−13.6pp）；其余 10 屏稿弹窗无 `height`，**已作废** |
| 7 | `.pushPreviewCard .reportList>li` 作用域 | **已做**（−1.3pp） |
| 8 | `.syncPage .mono` / `.badge` / `hint` 拆条 | **已做**（条数降、像素有限） |
| 9 | `install` 三块的 CSS 部分（标题块 18/600、步骤条顺序、任务卡形态） | **待做**（P1/P2 无外部依赖；P3 待「能否取消」决定）。**注明：它本来就达标（8.64%），这三块是「结构正确」而非「进门」的活 ⇒ 任何能让别的屏进门的活优先于它** |
| 10 | `library-restore` 宽度 6px / inline 宽度 562 | **已作废**（0.00pp / +0.05·+0.78pp） |
| 11 | `segItem` 形态批（第 2 条已含） | **已做** |
| 12 | `env-cleanup` 遮罩浓度+范围、`profile-drawer` 透明档 | **已做**（诊断口径，33.66 / 27.58） |
| 13 | 剩余所有「差 <5pp 但 CSS 上界更小」的屏（settings / home-export / attention / browse） | **CSS 到顶**，转结构或接受 |

⇒ **CSS 侧只剩第 9 项（install 三块，且它本来就达标）**；其余不是已做、就是已作废、或已定性 CSS 到顶。**明天 CSS 侧没有别的活。**

## 终版 22 的 PASS / FAIL / NOT VERIFIED

- **PASS**：13.84% 墨迹上限与两个分量（13.84 + 4.91 = 18.75）；色板作废的量化依据；三处 stale 与盘面变更归因；CSS 闭合清单 13 项逐条状态。
- **FAIL**：`market-browse` 18.75% 无 CSS 路径（差 8.75pp）；`market-install` 三块未落。
- **NOT VERIFIED**：墨迹 13.84% 的构成（字形 vs 边框 vs 底色未逐类拆）；`marketItem` 79→78 的真实收益（只量到 1px/行）；暗色档反色实心对比度。

---

# 终版 23（2026-12-10 02:2x · browse 17.71 + 行高路线作废 + 暗色对比度）

## 一、`market-browse` 18.75 → **17.71%（−1.04pp）**，累计 **25.96 → 17.71 = −8.25pp**

来源**与预期相反**：不是行高，是**徽章高度**。

| 层 | 稿 | 实现（改前） |
| --- | ---: | ---: |
| `head` | **19**（最高子元素 badge 19） | **21**（继承根行高） |
| `desc` | 18 | 18 |
| `meta` | **19**（badge `height:19`） | **18**（基类 `.badge{height:18}`） |
| content | **62 → item 78** | **63 → item 79** |

**是 `head +2` 与 `meta −1` 的组合差**，不是单一值差，净 +1。

| 口径 | 改前 | **改后** |
| --- | ---: | ---: |
| 整槽位 | 18.75% | **17.71%** |
| 卡区域 562×528 | 21.50% | **20.19%** |
| 行区域 536×78 | 19.70% | 20.13（**+0.43**，offset 可能已失效，工兵在核） |

落地 CSS：`.marketView .marketItem .badge { height: 19px }`（作用域最小，未动基类、未动与 myconfigs 共用的声明）。
**几何反而更差**（条目 80/81 vs 稿 78/79）但像素两个口径都更好 ⇒ **视觉上起作用的是徽章面积，不是那 1px 行高**。

## 二、行高 78 路线**作废**（第 9 条被证伪结论）

六变体矩阵（整槽位，失败项已撤回）：

| 变体 | 整槽位 | 相对基线 |
| --- | ---: | ---: |
| 两条都注回（=改前） | 18.75% | — |
| A 只压 head `line-height:18.75` | 20.07% | **+1.32（更差）** |
| **B 只把条目内 badge 改 19** | **17.71%** | **−1.04（唯一收益）** |
| A+B（行高真回到 78） | 19.85% | +1.10 |
| B + 条目 `padding 8→7` | 19.68% | +0.93 |
| B 但 badge 不收作用域 | 19.56% | +0.81 |

**原因**：head 字号 12.5 的行盒变矮 → **基线上移 → 字形错位，比省下的 1px 影响更大**；卡头也有 badge，涨 1px 会把整张列表下移 1px。
⇒ **行高差是「基线差的副产物」，无法独立消除**；「压到 78」这条路三变体全部更差，作废。

## 三、暗色「反色实心」对比度：**结构性保证，无需修改**

规则 `background: var(--cm-text-1)` + `color: var(--cm-surface-1)` = 用 `label-primary` 作底、`bg-layer-1` 作字，与「正文在表面上」是**同一对 token 的反向使用**。

| 档 | 底 / 字 | WCAG |
| --- | --- | ---: |
| 浅色·选中 | `rgb(15,17,21)` / `rgb(255,255,255)` | **18.90 : 1** |
| **暗色·选中** | `rgb(249,250,251)` / `rgb(35,35,36)` | **15.03 : 1** |
| 浅色·未选中 | `rgb(97,102,107)` / 白 | 5.80 : 1 |

**限制必须注明**：`harness/styles/tokens.css` **没有暗色块**（`data-theme="dark"` 不生效），所以 `market-browse-dark` 是「暗色稿 vs 浅色实现」⇒ 98.5% 是帧级差；上表暗色值取自**宿主 token 源文件** `design-platform.css`，**不是夹具实测**。

## 四、新线索（下一步）：卡头 chrome **145 vs 稿 156，少 11px**

稿卡顶 136 → 列表 292（chrome 156），实现 136 → 281（chrome 145）。属**整块高度差**而非 1px 级，按今晚规律比行高更可能有像素收益。工兵在拆。另需校正**行区域 offset**（几何变了 1px，281 可能已不是行区域起点）。

## 终版 23 的 PASS / FAIL / NOT VERIFIED

- **PASS**：browse 17.71 与累计 −8.25pp；1px 定位到 `head +2 / meta −1`；六变体矩阵与行高作废；暗色 15.03:1 与限制说明；卡头 chrome 11px 新线索。
- **FAIL**：browse 仍 17.71%（差 7.71pp）；行高几何未达成（80/81 vs 78/79）。
- **NOT VERIFIED**：卡头 11px 的真实收益；行区域 offset 是否需跟随校正；暗色实渲染（无暗色 token 快照）。

---

# 终版 24（2026-12-10 02:3x · browse 15.72（累计 −10.24pp）+ 第 11 个坑 + 收口检查）

## 一、`market-browse` 17.71 → **15.72%（−1.99pp）**，累计 **25.96 → 15.72 = −10.24pp**

那 11px **定位到两层，没有第三层**（`tree-probe` 逐层）：

| 层 | 稿 | 实现（改前） | 差 |
| --- | --- | --- | ---: |
| 卡内距 top（含 1px 边框） | 13 | 13 | 0 |
| 搜索行 | 536×**30** | 536×**28** | −2 |
| 下拉行 1 / 2（各 ×2） | 264×**30** | 264×**28** | −2 / −2 |
| **筛选格合计**（gap 8） | **106** | **100** | **−6** |
| **meta 行** | **29**（badge 19 + pad-bottom 10） | **24**（18 + 6） | **−5** |
| **列表起点** | **156** | **145** | **−11** |

落地（全部 `.marketView` 作用域，原语一行未改）：`.marketSearchBox{height:30}`、`.selectTrigger{height:30}`、`.marketFilterMeta{padding-bottom:10}`、`.marketFilterMeta .badge{height:19}`。改后复读：筛选格 **106 @13**、meta **29 @127**、列表 **156**，与稿逐层吻合。

| 口径 | 改前 | **改后** |
| --- | ---: | ---: |
| 整槽位 | 17.71% | **15.72%** |
| 卡区域 @136 | 20.19% | **17.69%** |
| 行区域 @292 | 20.13% | 20.13% |

自检（隐藏树）**13.84% 未变**；门槛 ≥0.5 ⇒ **保留**。回归：`market-myconfigs` 25.53、`market-detail` 22.46 均未变。

## 二、第 11 个判据坑：行区域 offset 必须随 chrome 同步

**规则：`行区域 offset = 卡顶 136 + chrome 高度`。** chrome 145 → offset 281；chrome 156 → offset **292**。
用错会**虚高 5.35pp**（281 读成 **25.48%**，292 才是 **20.13%**）。

并且它解释了上一批的「行区域 +0.43」**不是 offset 错**：那时行顶确实是 281（chrome 145），基准没错；上升来自**行内容变了**（head 21 + meta 19 ⇒ 行 80，而窗口仍是稿的 78）—— 是内容差。

## 三、剩余：卡高 **510 vs 稿 528，差 18px**（未做）

已定位：卡内距 bottom 稿 **10** / 实现 **0**（−10）+ 列表底 `padding-bottom: 2`（−2）+ **6px 未拆**。属容器级，按今晚规律比文字参数值得做。工兵在做最后一批。

## 四、CSS 闭合清单：第 9 项状态补充

**第 9 项（install 三块：标题块 18/600、步骤条顺序、任务卡形态）仍是唯一待做项**，并在表中补一句：**它本来就达标（8.64%），这三块是「结构正确」而非「进门」的活** ⇒ 任何能让别的屏进门的活优先于它。

## 五、收口检查（四项）

| 项 | 状态 |
| --- | --- |
| 达标 7 屏数字最新（`market-install` **8.64**、**`market-browse` 不在达标里**） | ✅ |
| 「13.84 墨迹上限」用当前基线：**15.72 = 13.84 + 1.88**（1.88 标「待最后一批落地后复核」） | ✅ 待复核 |
| CSS 闭合清单 13 项，待做 1 项已注明「本来就达标、属结构正确而非进门」 | ✅ |
| 被证伪清单 **9 条**、判据坑 **11 条** | ✅ |

## 终版 24 的 PASS / FAIL / NOT VERIFIED

- **PASS**：11px 两层定位与逐层复读；三口径 15.72 / 17.69 / 20.13；门槛判定保留；隐藏树自检；回归未变；第 11 个坑与上批 +0.43 的正解；收口四项。
- **FAIL**：browse 15.72% 仍差 5.72pp；卡高 18px 未落。
- **NOT VERIFIED**：18px 里剩下 6px 的构成；行区域 20.13 里「行高 80 vs 78」占比；暗色实渲染。

# 终版 25（2026-12-10 02:4x · 数学边界入 brief + browse 轨迹补全 + 卡高判定不落地）

## 一、brief 新增「§三之二：CSS 路线的数学边界」（队长本轮指定，**结构变更、非只改数字**）

位置：§三（为什么转向）之后、§四（明天要你点头）之前，位于 brief 第 46 行。**这是 brief 冻结以来唯一一次新增小节，依据是本轮队长明确指令**，其余内容仍只许改数字。

节内四条：

| 内容 | 要点 |
| --- | --- |
| 数值表 | 现状 **15.72** / 墨迹上限 **13.84** / **距上限 1.88** / **进门缺口 5.72** |
| 结论 | **缺口 5.72 > 距上限 1.88 ⇒ 即使画到与稿墨迹完全重合也进不了 10%**；原因：**门（10%）比稿的墨（13.84%）还低** |
| 可推广判据 | 测 `#root > *{visibility:hidden}` 得 M、缺口 G = 当前% − 10：**M < 10 ⇒ 数学上封闭不排人**；**G > M − 10 ⇒ 同样封闭**；其余才值得排 CSS |
| 出路 | 只有两条：**补内容**（抬高 13.84 这条上限本身）或 **改稿** |

## 二、`market-browse` 五步轨迹补全（终态「到顶」）

| 步 | 到 | 收益 | 来源 |
| --- | ---: | ---: | --- |
| 起点 | 25.96 | — | — |
| 页面级七条尺寸 | 23.17 | −2.79 | 位置对齐（卡顶 136 一分不差） |
| 分段条形态 | 18.75 | −4.42 | 值差（带内 98.30 → 1.12） |
| 条目内徽章 18→19 | 17.71 | −1.04 | 视觉面积 |
| 卡头 chrome 11px | **15.72** | −1.99 | 容器级（筛选格 −6 + meta −5） |
| **到顶** | 15.72 | — | 缺口 5.72 > 距上限 1.88 |

累计 **−10.24pp**。两条作废路线并列写明：**行高压到 78**（三变体全更差 +1.10~+1.32，基线上移导致字形错位大于省下的 1px）、**专用色板 token**（−0.12pp）。两条都是**实测否掉的**，不是推断。

## 三、卡高 18px：**判定不落地**（推翻终版 24 §三 的「6px 未拆」估法）

工兵实测（`91bb0b31`）：18 = **卡内距 bottom 10 + 列表区 8**，**没有第三层**；上一版「列表 pb 2 + 6px 待拆」的估法**不成立**。

| 项 | 值 |
| --- | --- |
| 强制 528 + pad 10 + 列表 pb 2（整槽位） | **−0.05pp**（15.72 → 15.67） |
| 门槛 | 0.2pp ⇒ **撤回，不写生产 CSS** |
| 原因 | 那 18px 是**空白**：两侧本来就都是背景，多 18px 只把边框往下推、**不增加墨** |
| 列表区 8 的性质 | **果不是因**（两侧都在卡内滚，列表高由卡高决定；与行数无关） |

## 四、`1.88` 由「待复核」改为**终值**

终版 24 §五第 2 项当时标「待最后一批落地后复核」。卡高批已判定不落地、仅 −0.05pp ⇒ **1.88 即终值**，brief §三 与 §三之二 两处均已改为终值口径。

## 五、顺带两处旧说法已清（brief 内部一致性）

- §附三「下一步线索：卡头 chrome 145 vs 稿 156（工兵在拆）」→ 改为**已落地 156、−1.99pp**，并把**行区域 offset 规则**（`offset = 卡顶 136 + chrome`，chrome 156 → 292）写在该条。
- §附二之二的 browse 引述补上「→ **到顶**」，卡高由「还在做」改为「已判定不落地」。

## 终版 25 的 PASS / FAIL / NOT VERIFIED

- **PASS**：brief 新增 §三之二（数值表 / 结论 / 可推广判据 / 两条出路）；五步轨迹含「到顶」与两条作废路线的实测依据；卡高 18px 判定入档并推翻上版估法；1.88 定终值；三处旧说法清理（标题结构仅新增一节，其余未动）。
- **FAIL**：`market-browse` 仍 15.72%，且判明**纯 CSS 数学上不可能**；卡高 18px 不落地（判定，非失败）。
- **NOT VERIFIED**：若「补内容」推进，13.84 这条上限本身会变，**届时须重测隐藏树**；暗色实渲染仍无夹具可测（`harness/styles/tokens.css` 无暗色块）。

# 终版 26（2026-12-10 03:0x · **撤回 ink 判据**，立 `blank` / `net`）

## 一、撤回（含我自己上一条的错误传递）

终版 25 把「隐藏整棵树测得的 ink 是硬下限 ⇒ 缺口大于它就不可能进门」当成结论写进了 brief，并往外传。**这个推理错了。**

隐藏整棵树 ⇒ 实现变白 ⇒ 差异 = **「画白会得多少分」**。完美实现在同一把尺子上得 **0**，所以它不是任何意义的天花板。

**自家反例（工兵 `86cab178` 找到，决定性）**：

| 屏 | 当前 | 画白（blank） | 差值 |
| --- | ---: | ---: | ---: |
| `library` | **0.73%** | **10.70%** | 比画白好 **9.97pp** |
| `home/import` | 4.40 | 2.92 | 更好 1.48 |
| `sync-v2-tasks` | 9.34 | 8.25 | 更好 1.09 |
| `market-install` | 12.95 | 3.83 | 更好 9.12 |

若 ink 是下限，`library` 这一屏根本不可能存在。⇒ **终版 25 §一 的判据、`market-browse` 的「5.72 > 1.88 ⇒ 不可能」全部作废。**

## 二、换成的两个数

| 数 | 含义 |
| --- | --- |
| **blank** | 画白会得多少分 = 该屏「不画内容」的底分 |
| **net = cur − blank** | 实现自己的墨是净收益还是净损失；**正数 = 画在错的地方** |

**新判据**：① 先看 `blank` —— `< 10` ⇒ **画白就能过门**（不缺内容，只缺摆对）；② `blank ≥ 10` ⇒ 必须复刻内容，再看 `gap vs blank`：**`gap < blank` ⇒ 墨量够、修位置可进**；**`gap ≥ blank` ⇒ 内容量不够，CSS 无用**。

## 三、I 型 11 屏（明早主战场，按 gap 升序）

| 屏 | blank | cur | gap | net |
| --- | ---: | ---: | ---: | ---: |
| `chat-entry` | 8.47 | 8.49 | −1.51（已过门，未在达标清单；口径待核） | +0.02 |
| `sync-workdir` | 9.30 | 10.42 | **0.42** | +1.12 |
| `sync-conflict` | 5.88 | 10.45 | **0.45** | +4.57 |
| `export` | 7.77 | 11.73 | 1.73 | +3.96 |
| `sync-confirm` | 8.37 | 12.86 | 2.86 | +4.49 |
| `activity` | 9.00 | 14.38 | 4.38 | +5.38 |
| `foreign` | 5.77 | 14.83 | 4.83 | +9.06 |
| `about` | 9.04 | 15.15 | 5.15 | +6.11 |
| `import-detail` | 7.48 | 16.47 | 6.47 | +8.99 |
| `home` | 9.99 | 17.05 | 7.05 | +7.06 |
| `history` | 9.67 | 25.79 | 15.79 | **+16.12** |

`net = 0.00` 是最糟一类（画了一堆、对齐为零）：`picker` / `env-profile-drawer` / `env-cleanup` / `chat-rollback-preview`。

## 四、`sync-conflict` 改判：**待重审**（不再「结构差、不排」）

blank **5.88**、cur **10.45**、gap **0.45**、net **+4.57** ⇒ **墨量够、只是摆错**。原判「7.73pp 全在 `sy-conf3` 三卡结构 ⇒ 不排」**收回**，改「**可能不需动 tsx，只需摆对位置**」，等工兵四屏错位诊断（本批与工兵并行）落定后再定性。

## 五、`history` 单列：全项目**画得最错**的一屏

blank **9.67** / cur **25.79** / net **+16.12**。它不是缺内容（画白只 9.67），是**大量墨画在错的位置** —— 整块画白反而比现在好 16.12pp。修法只有「摆对位置」。

## 六、brief 本次改动（撤回式改写，共 8 处）

| # | 位置 | 改法 |
| --- | --- | --- |
| 1 | `## 三之二` 标题 | 「CSS 路线的数学边界（可推广判据）」→「**`blank` / `net` 判据（含一次撤回）**」 |
| 2 | §三之二 前半（旧数值表 + 旧 3 条判据） | **整段删除**，换成撤回声明 + `blank`/`net` 定义 + 新判据 |
| 3 | §三之二 新增 | **I 型 11 屏表**（blank/cur/gap/net 四列）、`history` 单列、`net = 0.00` 一类、**II 型 gap 最小 12**、**三条口径限制**、**交叉提醒（I 型 3 屏另有前置决定）** |
| 4 | §三之二 后半（五步轨迹 / 两条作废 / 卡高） | **保留**（不依赖被撤推理），但末行「到顶｜缺口 5.72 > 距上限 1.88」→「当前｜属 II 型、gap 5.72 < blank 13.84 ⇒ 修位置可进」 |
| 5 | §三 第 1 条 | 「13.84 = 稿墨迹面积 = 天花板」→「13.84 = **画白得分**，不是天花板；`15.72 = 13.84(blank) + 1.88(net)`」 |
| 6 | 附一 | **9 条 → 10 条**，新增第 10 条（ink 非下限，`library` 反例，含教训一句） |
| 7 | 附二之二 | `sync-conflict` 行改 **待重审**；四类计数改「结构差 **6** / 待重审 **1**」；表后加「**「CSS 到顶」与新判据不矛盾**」区分说明（上界 = 这批 CSS 能改多大；`gap<blank` = 还有没有摆对空间） |
| 8 | 附三两处 + §四第 2 条 | `--cm-market-*` 作废理由改「颜色只作用在墨上」并注明**与已撤的 ink 判据无关**；§四 `sync-conflict` 补「本轮再改：收回不排、改待重审」 |

## 七、我发现的一处**数据矛盾**（标为待核，不作依据）

工兵把判据写为「`gap ≥ blank` ⇒ 内容量不够」，但所举三例中 **`about-update` 是 gap 50.78 < blank 57.46**，与 `gap ≥ blank` **方向相反**（另两例 `env-cleanup` 78.11 ≥ 88.11⁻、`sync-push-preview` 31.98 < 41.16 也不同向）。
⇒ 该处的**归类与数字至少有一处错**（抄错数 / 括号放错位置 / 判据符号写反）。**我不据此落任何结论**，已在该屏留待核；请工兵下一轮自校 `about-update` 与 `sync-push-preview` 两个 blank 值。

**更进一步的判断（我的复核意见，提请裁决）**：即便符号修正，**`gap vs blank` 作为准入判据仍缺严格依据** —— 完美对齐的目标差异是 **0**，与 blank 无关（blank 只描述「稿墨有多少」，不描述「能压到多低」）。所以建议只保留两个可靠的数：**`blank`（决定 I/II 分型：画白就已过门的那类屏该优先）** 与 **`net`（决定「摆错」的代价有多大）**；`gap vs blank` 标为**待论证**，暂不当排班依据。

## 终版 26 的 PASS / FAIL / NOT VERIFIED

- **PASS**：撤回落笔（含我自己传错的结论）；`blank`/`net` 两数定义与新判据两条；I 型 11 屏四列全表；`history` 单列；`net=0` 一类；II 型 12 屏；三条口径限制先声明；交叉提醒（3 屏另有前置决定）；`sync-conflict` 改待重审；brief 8 处逐条列明；**发现并标出工兵的一处数据矛盾**。
- **FAIL**：我上一轮把「数学封闭」写进 brief 并外传，**已撤回**；`market-browse` 仍未进门（改判「修位置可进」，非「不可能」）。
- **NOT VERIFIED**：env 12 屏按 `.ev-body` 的真实 blank（本表整槽位，偏差约 11pp）；暗色 2 屏口径无效；I 型各屏「墨摆对」后的真实降幅；`chat-entry` 8.49 是否应计入达标；`about-update` / `sync-push-preview` 的 blank 值与判据方向。

# 终版 27（2026-12-10 03:2x · 外壳口径入表 + conflict 第三次改判 + `gap vs blank` 退休 + I 型限制）

## 一、口径表新增 `## 2.6 外壳口径之二`（今晚**第二条**外壳发现，方向与 §2.5 相反）

文件：`measurement-protocol.md`（§2.5 之后、§2.7 之前，第 106 行）。

| 项 | §2.5（旧） | §2.6（新） |
| --- | --- | --- |
| 谁多画了外壳 | **稿**把宿主外壳画进槽位 | **实现**套了一层原语外壳 |
| 涉及 | env 12 屏（`.ev-nav`+`.ev-status` 11.0pp）、three-pages 7 屏（`.tp-nav`+`.tp-status` 11.4pp） | `sync-conflict`、`sync-confirm`（`TaskPanel`：`taskHead` 45 + `taskBody` pad 12/16、内容宽 **530**、起 **y=57**） |
| 该比哪块 | `.ev-body` / `.tp-content` | `taskBody`（内容区） |
| 是否冲突 | **不冲突、不重复**：前者是宿主外壳（sync 空间仍在槽位外，0），后者是原语外壳（实现在内部多出来的一层） | 同左 |

**入表规则 4 条**：① 两口径必须**并列给**（整槽位 + `taskBody`），并注明是哪个；② −0.39 / −0.41 记**测量口径差**，不计入实现差、不派给工兵；③ **扣减是推算不是实测**，要进验收必须真按区域（y=57、宽 530）截一次（与 §2.5 规则 3 同纪律）；④ **不得据此提前宣告达标**。

## 二、`sync-conflict` 第三次改判：**结构差（三卡）维持** + 口径数待重测

我把两个来源合并，结论比任何单边都严格：

| 来源 | 结论 |
| --- | --- |
| 工兵 `41038464` | **结构差维持**：稿 `sy-head` 49.5 + `sy-conf3` 484.8 + `sy-acts` 53 vs 实现 `blockStack` 693 + `footer` 39，**整块布局不同**；4.57pp 错墨分散在整个堆叠，**最便宜的错位只值 0.49** ⇒ 「搬几行就行」不成立 |
| 外壳口径 | 按 `taskBody` **10.06%（差 0.06）**；整槽位 10.45%（差 0.45） |

⇒ 台账与 brief 写：**「结构差（三卡）维持；按 `taskBody` 口径 10.06%，是否计入达标待正式重测」**。
⇒ **明确不提前写成达标**（队长也要求等正式数）。两口径并列引用。

## 三、`gap vs blank` **退休**，不作准入判据（我上轮的复核意见被采纳）

理由（写进 brief §三之二，与判据并列）：
1. **完美对齐的目标差异是 0，与 blank 无关** —— blank 只说明「稿的墨有多少」，不说明「能压到多低」；
2. 工兵所给三例方向**全部与标签相反**（`about-update` 50.78 < 57.46、`env-cleanup` 78.11 < 88.11、`sync-push-preview` 31.98 < 41.16）。

⇒ **准入只看两个数：`blank` 分型 + `net` 算代价。** brief 里凡再出现 `gap vs blank` 一律只当信息（附二之二的「CSS 到顶」说明已同步改写，不再用 `gap < blank` 说「可进」）。

## 四、I 型表新增限制：**`I 型 ≠ 接近`**

四屏诊断（`41038464`）证明三屏的「接近」是**稿墨稀的副产品**：

| 屏 | gap | blank | 真相 |
| --- | ---: | ---: | --- |
| `sync-workdir` | 0.42 | 9.30 | 稿只 head 49.5 + 一张 285 卡（总高 356.5），实现 805（溢出视口）⇒ **完全两个页面** |
| `sync-conflict` | 0.45 | 5.88 | 墨稀 ⇒ 「什么都不改也能到 10.45」 |
| `sync-confirm` | 2.86 | 8.37 | 同上 |

**唯一真「差一点点」的是 `export`**：全组唯一干净 CSS = `viewBody` 补 `padding-top:12`（稿 `hm-page` pad 12 12）⇒ **11.73 → 10.92（−0.81）**，**仍差 0.92**；且它根上只有 `viewBody`、缺页级作用域，要先加（1 行 tsx）**本轮未落地**。
⇒ brief 写死：**I 型的含义是「不需要新增内容」，不是「快好了」；按 gap 排序排班是错的。**

## 五、我本轮的一次自查失误（如实自报）

改 `measurement-protocol.md` 插 §2.6 时，`edit` 的 `old_string` 把 `## 2.7` 标题一起吃掉，导致 §2.7 正文（`**唯一写者分区**`…）挂到 §2.6 名下。**我随即用标题列表复核发现并补回**，复核结果：`2.5 / 2.6 / 2.7 / 3 …` 层次完整、`replacementChar=false`。教训：**插入小节后必须重列一次标题，光看 diff 不够。**

## 终版 27 的 PASS / FAIL / NOT VERIFIED

- **PASS**：§2.6 入表（现象 / DOM 实测 / 与 §2.5 的关系 / 4 条规则 / 待办）；conflict 第三次改判（结构维持 + 口径数 + 待重测，**未提前写达标**）；`gap vs blank` 退休并给两条理由；I 型加「≠ 接近」限制并点名 `export` 是唯一真接近；brief 三处 + 附二之二说明同步改写；口径表标题结构已复核恢复；如实自报一次误删并修复。
- **FAIL**：`export` 的 −0.81 **未落地**（缺页级作用域，属 tsx 一行，按「只读为主」本轮未改）；四屏无一进门。
- **NOT VERIFIED**：`sync-conflict` / `sync-confirm` 按 `taskBody` 区域的**正式读数**（现有 −0.39 / −0.41 是「隐藏外壳」诊断值，非区域截图）；`export` 补内距后是否与稿逐层对齐；`workdir` 的 `errorBanner`（`Cannot read properties`）缺哪个字段、补后像素（夹具 P0，工兵在做）。

# 终版 28 · **最终状态**（2026-12-10 03:4x · 收工版，数字全部收敛到一处）

## 一、达标 7 屏（门 <10%，**各带口径，不可混用**）

| 屏 | 值 | 口径 | 限定（必须一并引用） |
| --- | ---: | --- | --- |
| `library` | **0.7%** | 整槽位 | — |
| `home/import` | **4.4%** | 整槽位 | 扫描新发现 |
| `env-health` | **7.19%** | **`.ev-body`** | 稿侧外壳 11.0pp 不计 |
| `library-delete` | **7.7%** | 整槽位 | 工兵发现 + 我重测 |
| `market-install` | **8.64%** | 整槽位 | **真实路径**；57.68% 面积残差 0 ⇒ 带「**像素奖励空白**」限定 |
| `env-repair` | **9.33%** | **`.ev-body`** | 首页夹具独立测 9.38 |
| `sync-v2-tasks` | **9.34%** | 整槽位 | **带折扣**：只测到主面板 |

## 二、差一点但**未达标**（差 0.06~2.46，逐屏给口径）

| 屏 | 整槽位 | 内容区口径 | 差 | 卡在哪 |
| --- | ---: | ---: | ---: | --- |
| `export` | **10.92%** | — | 0.92 | `secretFields`（106 高）需**产品决定**；藏掉 −1.14 ⇒ 10.59 |
| `sync-workdir` | **10.42%** | — | 0.42 | **不是接近**：稿 356.5 高 / 2 块 vs 实现 805 高 / 8 块 |
| `sync-conflict` | **10.45%** | **`taskBody` 10.06%** | 0.45 / **0.06** | **不达标**（10.06 > 10）；`taskBody` 属**口径差**，产品里外壳必须存在 |
| `home-export` | **11.73%** | — | 1.73 | 6px 宽度几何实测 **0.00pp** ⇒ 内容差 |
| `sync-settings` | **12.46%** | — | 2.46 | CSS 单批上界 1.7 < 缺口 |
| `sync-confirm` | **12.86%** | **`taskBody` 12.45%** | **2.45** | 挂**产品语义**（列全量 vs 只列需决策） |

## 三、其余按四类归档（sync 13 屏）

**达标 1**（`v2-tasks`）/ **CSS 到顶 1**（`settings`）/ **结构差 7**（`conflict` / `workdir` / `channel-menu` / `main` / `autosync` / `channel-config` / `banners`）/ **产品语义待决 1**（`confirm`）/ **夹具限制 1**（`banners` 的 5 条互斥告警）/ **可比部分改善 2**（`restore` 16.55 / `diff` 22.56）。
其余空间：`market-browse` 15.72（II 型，修位置可进）｜`market-myconfigs` 25.53｜`market-detail` 22.46｜`env-cleanup` 33.66（下限 ≈12.31）｜`env-health-attention` 14.89｜`env-rollback` 15.90 / `-preview` 22.01｜`history` 25.79（net **+16.12**，全项目画得最错）｜`about-release-notes` 27.94｜`about-update` 60.78（不可比，产品有意不给弹窗）。

## 四、口径三条铁律（引用任何数字前先认这三条）

1. **整槽位 / `.ev-body`｜`.tp-content` / `taskBody` 三种口径不可混用**，两口径必须并列（`measurement-protocol.md` §2.5 稿侧外壳、§2.6 实现侧外壳）。
2. **遮罩口径差 4 屏**（`sync-restore` 73.11/18.20、`sync-diff` 66.27/26.81、`env-cleanup` 81.25/33.66、`env-profile-drawer` 40.40/27.58）**必须给两个值**；**不许改 `--cm-mask`**。
3. **判据只认两个数**：`blank`（画白得分，<10 分型）+ `net = cur − blank`（摆错代价）。**ink 当上限**、**`gap vs blank`** 两条均已退休，不作准入。

## 五、今晚被实测否掉的 10 条（不重走）

行高 78（三变体全更差）｜专用色板 token（−0.12pp）｜按屏宽高救 11 屏｜**ink 当硬下限**（`library` 0.73 vs 10.70 反例）｜`gap vs blank` 准入（方向全反）｜opacity 自检稀疏屏（只动 0.25pp，须隐藏整棵树）｜字面类名注入（运行时是哈希，须属性选择器）｜行区域 offset 不随 chrome（虚高 5.35pp）｜Tab 计数测焦点｜整槽位裁决整块位移（失明 0.00pp）。

## 六、今晚的净结果（一句话）

> **不是「7 屏达标」，而是：明天再也不是靠猜谁接近门 —— 每屏只看两个数（`blank` 分型、`net` 代价）就知道它是「不缺内容只缺摆对」「必须复刻内容」还是「产品里永远进不了门」，而且这件事有工具、有口径、有反例。**

## 终版 28 的 PASS / FAIL / NOT VERIFIED

- **PASS**：达标 7 屏逐屏带口径与限定；差一点的 6 屏双口径；四类归档收敛；口径三条铁律；10 条被否路线一次列全；一句净结果。
- **FAIL**：达标仍 7 屏（`conflict` 10.06 > 10 **判定不达标**，未放水；`export` 卡产品决定）。
- **NOT VERIFIED**：暗色实渲染（无暗色 token 夹具）；env 12 屏按 `.ev-body` 的真实 `blank`；`secretFields` 在稿上是否真不存在（按高度推断）；若启动结构改造，`blank` 会随内容补齐变化，需重测隐藏树。




