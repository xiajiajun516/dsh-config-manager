# 57 屏台账（2026-12-09 夜 · 第 3 版 · 分片官，只读）

**时刻与口径**

- 命令：`audit/style-diff.mjs --space X --screens <全部> --json … --settle 1500`，求和字段 `counts.changed`。
- **两轮逐屏完全一致**（48 屏，A/B 对比差异 0 屏）；HEAD 在 `b23e3589` → `53c35fe3` 之间移动，**期间提交未改 CSS**，故两轮等价。
- `src/client/` 两轮开始时均为 **0 个未提交文件**。
- 「改」= 声明级条数；`compare_design` = 像素百分比。**两把尺子不可换算**（本轮 `market-browse` 是活证据：改 379→171，像素 25.3→25.4 没动）。

## 表一：能测与达标

| 项 | 值 | 算法 |
| --- | ---: | --- |
| 可测屏 | **48 / 57** | 映射 49 − 缺实现 1（`chat-entry`） |
| 已进 10% | **3 屏**（其中 1 屏依赖口径，见注） | `library` 0.7%（整槽位）、`sync-v2-tasks` 9.3%（整槽位）、**`env-health` 6.4%（`.ev-body` 口径）** |
| 12 屏平均（原口径，整槽位） | **18.5%** | 222.2/12 |
| 12 屏平均（口径修正后） | **17.6%** | 211.05/12，env-health 用 `.ev-body` 的 6.4 替换 17.5 |
| 13 屏平均（修正后 + `sync-restore@files`） | **20.5%** | 266.05/13 |

> 注：`env-health` 只有按 `.ev-body` 口径才进 10%（整槽位 17.5%）。`sync-restore` 的 `files` 档 55.0% 是**新可比的第 13 屏**（来源：`同步页重构`，提交 `0fc1e7b9`），把它加进平均会把均值从 17.6 抬到 20.5 —— 差距没变，是**分母变了**。

「改」总条数（48 屏）：**7053**（home 2388 / environment 1508 / three-pages 1192 / market-chat 758 / library 605 / sync 602）。
比上一版（`1f7f5b45` 的 7944）**降 891**：env −499（`.envPage` 23 条）、market −392（徽章作用域）、其余不变。

## 表二：逐屏台账

`档` 一列：env 12 屏里 11 屏无 `dsh-states`（用稿的 baked 页面态）、`env-cleanup` 有 `confirm,done`；sync 屏按 `measurement-protocol.md` 定档。

### library-page（6 屏 · 605）

| 屏 | 可测 | 改 | 像素% | 档 | 主因 |
| --- | --- | ---: | ---: | --- | --- |
| library | ✅ | 0 | **0.7%** | baked | 已达标 |
| inspect | ✅ | 240 | 14.3%（沿用） | baked | 结构差（页内区块 ↔ 模态） |
| consult | ✅ | 164 | 未跑 | baked | 结构差 |
| restore | ✅ | 98 | 未跑 | baked | 结构差 |
| pull | ✅ | 59 | 未跑 | baked | 结构差 |
| delete | ✅ | 44 | 未跑 | baked | 结构差 |

### home-page（7 屏 · 2388）

| 屏 | 可测 | 改 | 像素% | 档 | 主因 |
| --- | --- | ---: | ---: | --- | --- |
| home | ✅ | 544 | 16.8%（沿用） | baked | 夹具限制（13 行 ↔ 11 行） |
| picker | ✅ | 441 | 未跑 | baked | 未判 |
| export | ✅ | 436 | 未跑 | baked | 未判 |
| foreign | ✅ | 395 | 未跑 | baked | 未判 |
| schedule | ✅ | 343 | 未跑 | baked | 未判 |
| import-detail | ✅ | 139 | 未跑 | baked | 未判 |
| import | ✅ | 90 | 未跑 | baked | 未判 |

### three-pages（7 屏 · 1192）

| 屏 | 可测 | 改 | 像素% | 档 | 主因 |
| --- | --- | ---: | ---: | --- | --- |
| home-recent-runs | ✅ | 269 | 未跑 | baked | 未判 |
| history | ✅ | 263 | 25.4%（沿用） | baked | 结构差（工具条少一行、筛选少两个） |
| about-update | ✅ | 160 | 未跑 | baked | 未判 |
| about-release-notes | ✅ | 151 | 未跑 | baked | 未判 |
| about | ✅ | 141 | 14.9%（来源：同步页重构） | `upToDate` | 结构差（缺页壳与底部状态条） |
| activity-cancel | ✅ | 112 | 未跑 | baked | 结构差 |
| activity | ✅ | 96 | 14.1%（沿用） | baked | 结构差（缺页头） |

### environment-page（12 屏 · 1508）——**两列口径**

`.ev-body` 列 = 整槽位 − **11.15pp**（`.ev-nav` 6.63 + `.ev-status` 4.52；来源：`环境夹具` §十五实测，`.ev-nav`/`.ev-status` 在实现里不存在，由宿主 `shellNav`/`statusBar` 渲染）。§十六 出数后以实测替换本列。

| 屏 | 可测 | 改 | 整槽位% | **`.ev-body`%** | 档 | 主因 |
| --- | --- | ---: | ---: | ---: | --- | --- |
| env-repair | ✅ | 24 | 12.7% | **1.6%** | baked | 结构差（3 张进入卡 ↔ 维护整页） |
| env-health | ✅ | 115 | **17.5%**（本轮实测） | **6.4%** | baked | 混合：band 4.8 + 卡片 ~1.9 |
| env-repair-layout | ✅ | 41 | 19.3% | 8.2% | baked | 结构差（缺重复 id 选择块） |
| env-health-attention | ✅ | 163 | 19.5% | 8.4% | baked | 混合 + 缺待办块 |
| env-space | ✅ | 99 | 19.8% | 8.7% | baked | 结构差（两列 ↔ 单列） |
| env-repair-sessions | ✅ | 64 | 19.9% | 8.8% | baked | 结构差（缺体征条与行列表） |
| env-profiles | ✅ | 361 | 21.5% | 10.4% | baked | 结构差（实现多出两段） |
| env-incident-drawer | ✅ | 138 | 30.0% | 18.9% | baked | 结构差（稿抽屉 + 背板） |
| env-profile-drawer | ✅ | 142 | 42.5% | 31.4% | baked | 抽屉 ↔ 居中弹窗 |
| env-rollback | ✅ | 260 | 58.4% | 47.3% | baked | 页内台账 ↔ 弹窗 + mask |
| env-rollback-preview | ✅ | 36 | 60.4% | 49.3% | baked | 同上 + 文件表缺 |
| env-cleanup | ✅ | 65 | 93.2% | 82.1% | **`confirm`** | 夹具限制 + 结构（mask 铺满） |

> 整槽位百分比来源：`环境夹具` §十五（12 屏一次实测）；其中 `env-health` 本轮由我复测确认 17.5%（与 17.8 差 0.3，是 `.envPage` 23 条落地后的收益）。**改条数**是本轮我自己的两轮同值。

### sync-page（13 屏 · 602）

| 屏 | 可测 | 改 | 像素% | 档 | 主因 |
| --- | --- | ---: | ---: | --- | --- |
| sync-settings | ✅ | 139 | 33.6% | `p1` | 弹窗高度差（稿 740 vs 实现更矮） |
| sync-push-preview | ✅ | 105 | 未跑 | 无态（baked） | banner/reportList/planScroll 三个作用域批 |
| sync-channel-config | ✅ | 74 | **29.9%** | `git` | 弹窗整块位置 + 夹具缺 `repos` |
| sync-autosync | ✅ | 69 | **28.3%** | `off` | 弹窗位置（坐标已修，−8.0pp） |
| sync-conflict | ✅ | 56 | **11.1%** | `view` | 结构差（三卡 + `pre.sy-code`） |
| sync-confirm | ✅ | 42 | **13.5%** | `decide` | 结构差（手风琴 + 行内 tag） |
| sync-diff | ✅ | 37 | 未跑 | 无态 | 结构差（页内区块 ↔ 模态） |
| sync-restore | ✅ | 36 | **55.0%**（`files`） | `files` | **可比**（夹具已推进到对象清单） |
| sync-main | ✅ | 25 | **18.5%** | `pending` | 结构差（缺概览卡 + 进度条） |
| sync-channel-menu | ✅ | 6 | 13.4% | baked | 结构差（单卡 ↔ 整页） |
| sync-v2-tasks | ✅ | 6 | **9.3%** | `no-impl-state` | 已达标（但只测到主面板） |
| sync-workdir | ✅ | 6 | **10.0%** | `no-impl-state` | CSS 已达标 + 多两个功能按钮 |
| sync-banners | ✅ | 1 | 37.4% | 无态 | 夹具限制（没喂 status） |

### market-chat（3 可测 / 4 屏 · 758）

| 屏 | 可测 | 改 | 像素% | 档 | 主因 |
| --- | --- | ---: | ---: | --- | --- |
| market-detail | ✅ | 441 | 未跑 | baked | 结构差（事实块 26 组 ↔ 11 组） |
| market-browse | ✅ | 171 | **25.4%**（本轮实测） | baked | 结构差（整块列表卡）；徽章已作用域化但像素未动 |
| market-myconfigs | ✅ | 146 | 未跑 | baked | 同上 |
| chat-entry | ❌ | — | — | — | 无实现（宿主槽位） |

## 表三：口径修正对平均值的账

| 口径 | 12 屏和 | 平均 | 与上一版的差 |
| --- | ---: | ---: | --- |
| 原（12 屏全整槽位） | 222.2 | **18.5%** | 上一版 18.5%，持平（env-health −0.3、market-browse +0.1） |
| 修正（env-health 换 `.ev-body` 6.4） | 211.05 | **17.6%** | −0.9pp，**全部来自 env 的外壳 11.15pp** |
| 修正 + 新增 `sync-restore@files` 55.0（13 屏） | 266.05 | **20.5%** | +2.9pp，**来自分母变大**，不是实现变差 |

结论：**「平均 18.5%」和「平均 20.5%」不矛盾**，差别在分母与口径。对外只报一种时，必须写明「12 屏 / 整槽位」或「13 屏 / env 扣外壳」。

## 表四：明天施工队列（更新，≤10 条）

| # | 屏 | 现在 | 要改什么 | 预计收益 | 工作量 |
| --- | --- | ---: | --- | --- | --- |
| 1 | `sync-conflict` | 11.1% | 三卡结构 + `pre.sy-code` 代码块 | −1~2pp（进门） | S |
| 2 | `sync-confirm` | 13.5% | 分组手风琴 + 行内 tag | −4~6pp | M |
| 3 | `sync-channel-menu` | 13.4% | 单卡渲染（夹具或组件开关） | −4~6pp | S |
| 4 | `sync-settings` | 33.6% | 弹窗**高度**（稿 740）：正文块间距/行高 | −8~12pp | M |
| 5 | `sync-autosync` | 28.3% | 弹窗高度（同上，同源） | −6~10pp | S |
| 6 | `sync-channel-config` | 29.9% | 夹具补 `repos` mock + 弹窗高度 | −8~14pp | S/M |
| 7 | `env-health` | 6.4%（`.ev-body`） | **已达标**；补 `.p-band` 可到 ~1.6% | −4.8pp | M |
| 8 | `market-browse` | 25.4% | 整块列表卡结构（徽章已做完，像素未动） | 未估 | L |
| 9 | `sync-push-preview` | 未跑 | banner/reportList/planScroll 三批作用域 | −60 条（改），像素未估 | M |
| 10 | `sync-restore` | 55.0% | 稿的 `files` 内容已可比，容器仍差；按结构方案走 | — | L |

## 与上一版（`1f7f5b45` / 7944）的差异

| 项 | 上一版 | 本版 | 说明 |
| --- | ---: | ---: | --- |
| 「改」合计 | 7944 | **7053** | env −499、market −392 |
| env 12 屏 | 2007 | **1508** | `.envPage` 23 条落地 |
| market 3 屏 | 1150 | **758** | 徽章作用域（browse 379→171、myconfigs 330→146） |
| sync 13 屏 | 602 | 602 | 无变化 |
| 已进 10% | 2 | **3** | 新增 `env-health`（`.ev-body` 口径） |
| restore | 不可比 | **`files` 55.0% 可比** | 夹具推进到对象清单 |

## PASS / FAIL / NOT VERIFIED

- **PASS**：48 屏两轮逐屏同值（合计 7053）；env 两列口径；restore 改判可比 55.0%；三个平均并列且写明差异来源；与上一版逐项对账。
- **FAIL**：`market-browse` 徽章改完 208 条、像素 25.3→25.4 **没动** —— 「改」降不等于像素降，表三第 8 条因此无法估收益；`sync-settings` 仍 33.6%。
- **NOT VERIFIED**：`环境夹具` §十六 的 `.ev-body` 实测未出，本表该列为按固定 11.15pp 推算；36 屏未跑 `compare_design`；`env-cleanup` 的 `done` 态未重放。
