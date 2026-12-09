# 57 屏台账 · 终版 2（2026-12-09 夜 · 分片官，只读）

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
