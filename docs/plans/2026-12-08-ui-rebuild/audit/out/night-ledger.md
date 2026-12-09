# 57 屏台账 · 终版（2026-12-09 夜 · 分片官，只读）

**绑定与口径**

- 「改」：`audit/style-diff.mjs --space X --screens <全部> --json … --settle 1500`，求和 `counts.changed`。
  **R2 ↔ R3 逐屏完全一致**（29 屏，`fdea2b76` → `130f9714`，两轮树均干净）。
- 像素：`compare_design`（整槽位 562×664）与 `audit/pixel-diff.mjs`（指定区域，如 `.ev-body`）。
  pixel-diff 的整槽位对照实测 17.74% ↔ `compare_design` 17.5~17.7%，**尺子已证**。
- `pixel-diff.mjs` 目前在盘上但**尚未入仓**（`git status` = `??`），HEAD `130f9714` 里还没有它 —— 这是它唯一的可复算风险，已写进 NOT VERIFIED。

## 表 A：达标与接近（11 屏有像素数）

| 屏 | 百分比 | 口径 | 判定 |
| --- | ---: | --- | --- |
| `library` | **0.7%** | 整槽位 | ✅ 达标 |
| `sync-v2-tasks` | **9.3%** | 整槽位（`no-impl-state`，只测到主面板） | ✅ 达标 |
| `env-repair` | **9.3%** | `.ev-body`（实测 `53c35fe3`） | ✅ 达标 |
| `sync-workdir` | **10.0%** | 整槽位（隐藏两个功能按钮后） | 差 **0.0pp** |
| `sync-conflict` | **11.1%** | 整槽位（`view` 档） | 差 **1.1pp** |
| `sync-channel-menu` | 13.4% | 整槽位 | 差 3.4pp |
| `sync-confirm` | 13.5% | 整槽位（`decide` 档） | 差 3.5pp |
| `history` | 25.8% | 整槽位（中段 24.2%） | 结构差 |
| `activity` | 14.4% | 整槽位（中段 14.0%） | 结构差 |
| `about` | 15.1% | 整槽位（中段 13.7%） | 结构差 |
| **`env-health`** | **14.96%** | `.ev-body`（本轮 post-grid 实测） | 差 4.96pp |

> `env-health` 栅格两条约束落地后（`46a67236`）实测 15.41 → **14.96%**，`env-health-attention` 17.55 → **17.04%**。环境夹具注入验证时推算的 13.6% **未复现**（差 1.4pp），以本表实测为准。

## 表 B：全项目面板（可测 49 / 57）

「改」总条数 **6961**：home 2388 / env 1396 / three-pages 1192 / market 758 / sync 622 / library 605。

### library-page（6 屏 · 605）

| 屏 | 可测 | 改 | 像素 | 主因 |
| --- | --- | ---: | ---: | --- |
| library | ✅ | 0 | **0.7%** | 已达标 |
| inspect | ✅ | 240 | 14.3% | 结构差 |
| consult | ✅ | 164 | 待测 | 结构差 |
| restore | ✅ | 98 | 待测 | 结构差 |
| pull | ✅ | 59 | 待测 | 结构差 |
| delete | ✅ | 44 | 待测 | 结构差 |

### home-page（7 屏 · 2388）

| 屏 | 可测 | 改 | 像素 | 主因 |
| --- | --- | ---: | ---: | --- |
| home | ✅ | 544 | 16.8% | 夹具限制（13 行 ↔ 11 行） |
| picker | ✅ | 441 | 待测 | 未判 |
| export | ✅ | 436 | 待测 | 未判 |
| foreign | ✅ | 395 | 待测 | 未判 |
| schedule | ✅ | 343 | 待测 | 未判 |
| import-detail | ✅ | 139 | 待测 | 未判 |
| import | ✅ | 90 | 待测 | 未判 |

### three-pages（7 屏 · 1192）

| 屏 | 可测 | 改 | 像素（整槽位 / 中段） | 主因 |
| --- | --- | ---: | ---: | --- |
| home-recent-runs | ✅ | 269 | 17.0 / 17.1 | 未判 |
| history | ✅ | 263 | 25.8 / 24.2 | 结构差（工具条少一行、筛选少两个） |
| about-update | ✅ | 160 | **58.1 / 52.7** | 疑档位不匹配（待核） |
| about-release-notes | ✅ | 151 | **40.7 / 42.8** | 疑档位不匹配（待核） |
| about | ✅ | 141 | 15.1 / 13.7 | 结构差 |
| activity-cancel | ✅ | 112 | **44.2 / 47.6** | 疑档位不匹配（待核） |
| activity | ✅ | 96 | 14.4 / 14.0 | 结构差（缺页头） |

### environment-page（12 屏 · 1396）—— 验收口径 `.ev-body`

| 屏 | 可测 | 改 | 整槽位% | `.ev-body`% | 主因 |
| --- | --- | ---: | ---: | ---: | --- |
| env-repair | ✅ | 24 | 12.7 | **9.3 ✅** | 结构差 |
| env-health | ✅ | 115 | 17.7 | **14.96**（本轮） | 状态带 5.7 + 卡内 8.2 + 其余 |
| env-repair-sessions | ✅ | 64 | 19.8 | 17.5 | 结构差 |
| env-repair-layout | ✅ | 41 | 19.4 | 17.6 | 结构差 |
| env-health-attention | ✅ | 163 | 19.5 | **17.04**（本轮） | 混合 + 缺待办块 |
| env-space | ✅ | 99 | 19.9 | 18.2 | 结构差 |
| env-profiles | ✅ | 361 | 22.3 | 19.9 | 结构差 |
| env-incident-drawer | ✅ | 138 | 29.3 | 27.8 | 结构差（缺抽屉 + 背板） |
| env-profile-drawer | ✅ | 142 | 42.7 | 43.9 | 容器形态（全屏 mask） |
| env-rollback | ✅ | 260 | 58.5 | 58.7 | 容器形态（遮罩 36.5pp） |
| env-rollback-preview | ✅ | 36 | 60.6 | 60.3 | 容器形态（遮罩 34.2pp） |
| env-cleanup | ✅ | 65 | 93.2 | 94.1 | `confirm` 档；`done` 档无实现 |

### sync-page（14 屏 · 622）

| 屏 | 可测 | 改 | 像素 | 主因 |
| --- | --- | ---: | ---: | --- |
| sync-settings | ✅ | 139 | 33.6% | 弹窗高度（稿 740） |
| sync-push-preview | ✅ | 87 | 45.6% | 含底页口径差 16% + `reportList li` 32 行 |
| sync-channel-config | ✅ | 58 | 29.9% | 弹窗位置 + 夹具缺 repos |
| sync-autosync | ✅ | 69 | 28.3% | 弹窗位置（坐标已修） |
| sync-conflict | ✅ | 56 | **11.1%** | 结构差（三卡 + `pre.sy-code`） |
| sync-confirm | ✅ | 42 | **13.5%** | 结构差（手风琴 + 行内 tag） |
| sync-diff | ✅ | 37 | 待测 | 结构差 |
| sync-restore | ✅ | 36 | 55.0%（`files`） | 容器 + 内容 |
| sync-main | ✅ | 25 | 18.5% | 结构差（缺概览卡 + 进度条） |
| sync-channel-menu | ✅ | 6 | 13.4% | 结构差（单卡 ↔ 整页） |
| sync-v2-tasks | ✅ | 6 | **9.3%** | ✅ 达标（`no-impl-state`） |
| sync-workdir | ✅ | 6 | **10.0%** | 差 0.0pp（多两个功能按钮） |
| sync-banners | ✅ | 1 | 37.4% | 夹具限制 |
| sync-restore-objects | ✅ | 62 | 待测 | 新屏，仅服务像素 |

### market-chat（3 可测 / 4 屏 · 758）

| 屏 | 可测 | 改 | 像素 | 主因 |
| --- | --- | ---: | ---: | --- |
| market-detail | ✅ | 441 | 待测 | 结构差（事实块 26 组 ↔ 11 组） |
| market-browse | ✅ | 171 | 25.4% | 结构差（页头 + 整块列表卡） |
| market-myconfigs | ✅ | 146 | 29.5% | 同上 |
| chat-entry | ❌ | — | — | 无实现（宿主槽位） |

## 表 C：明天的队列（10 条，按 pp ÷ 工作量）

| # | 屏 | 现在 | 改什么 | 在哪 | 预计 pp | 工作量 |
| --- | --- | ---: | --- | --- | --- | --- |
| 1 | `sync-workdir` | 10.0% | 只差 0.0pp：把多出的两个功能按钮在夹具侧隐藏（或记有意差异） | `sync-workdir.html` | **−0.5（进门）** | S |
| 2 | `sync-conflict` | 11.1% | 三卡结构 + `pre.sy-code` 代码块 | `.syncPage` 作用域 | −1.5（进门） | S |
| 3 | `sync-confirm` | 13.5% | 分组手风琴 + 行内 tag | `.syncPage` 作用域 | −4~6 | M |
| 4 | `env-health` | 14.96% | 补 `.p-band` 状态带（5.7pp 上界） | `.envPage` 作用域 | −4~5 | M |
| 5 | `sync-channel-menu` | 13.4% | 单卡渲染（夹具只渲该卡） | 夹具 | −4~6 | S |
| 6 | `sync-settings` | 33.6% | 弹窗**高度**（稿 740）：正文块间距/行高 | `.dialogSync` 作用域 | −8~12 | M |
| 7 | `sync-autosync` | 28.3% | 同上（弹窗高度，同源） | 同上 | −6~10 | S |
| 8 | `sync-push-preview` | 45.6% | `reportList li` 32 行作用域化（真差，映射已还原） | `.syncPage` | −2~4 | S |
| 9 | `market-browse` | 25.4% | 页头（面包屑 ↔ 分段条）——**结构差，见下表** | 需 tsx | — | L |
| 10 | `env-health-attention` | 17.04% | 补 `.p-todo` 待办块（5.7pp 上界） | `.envPage` | −4~5 | M |

## 结构差清单（改 CSS 永远到不了门，明天申请动 tsx 的依据）

| # | 屏 | 为什么 CSS 到不了门 |
| --- | --- | --- |
| 1-5 | `library` inspect / consult / restore / pull / delete | 实现是 Radix **Portal 模态框**（节点在文档流外），稿是**页内区块**；CSS 改不出「排在页内把下面内容推下去」 |
| 6 | `sync-main` | 「概览卡」「推送进度条 7/12」**渲染单元不存在** |
| 7 | `sync-diff` | 页内区块 ↔ 模态（同 1-5） |
| 8 | `sync-restore` | 容器（`pick` 页内区块 ↔ 弹窗）+ 内容（稿列对象清单、实现列快照）双重错配 |
| 9 | `activity` | 稿 `tp-shell` 有**页头**（返回 + 标题 + 状态行），实现无此单元 |
| 10 | `activity-cancel` | 同 activity（同组件另一态） |
| 11 | `history` | 缺 **2 个筛选控件 + 导出键**（控件本身不存在） |
| 12 | `market-browse` / `market-myconfigs` | 稿有**面包屑**，实现只有分段条 → 整列错位；徽章已作用域化（−392 行）但像素未动 |
| 13 | `market-detail` | 事实块 **26 组 ↔ 11 组**（信息密度，非排版） |
| 14 | `env-rollback` / `env-rollback-preview` | **全屏 mask** 值 36.5 / 34.2pp；只挪位置无收益（±0.6pp） |
| 15 | `env-profile-drawer` | 全屏 mask 值 14.9pp；按稿盒子摆反而 **−3.6pp**（弹窗内容为居中 480 宽排的） |
| 16 | `env-incident-drawer` | 缺**抽屉容器 + 背板**（无 mask 可扣，27.8% 全是缺容器） |
| 17 | `env-cleanup` `done` 档 | 实现清理完只刷数字 + 弹 toast，**没有结果页渲染单元** |

夹具/口径侧（不算结构差，别派 tsx）：`home`（行数 13↔11）、`sync-banners`（没喂 status）、`about-update` / `about-release-notes` / `activity-cancel`（疑档位不匹配，待核）、弹窗屏「底页」口径差约 16%（稿的弹窗页没有底页）。

## PASS / FAIL / NOT VERIFIED

- **PASS**：sync/env/market 三空间两轮逐屏同值（R2↔R3，29 屏 2776）；env 两屏用 pixel-diff 实测（栅格前后 15.41→14.96、17.55→17.04）；表 A/B/C 齐；结构差 17 条逐屏一句原因。
- **FAIL**：环境夹具推算的 13.6% 未复现（实测 14.96%）；`sync-settings` 仍 33.6%；达标屏只有 3 个。
- **NOT VERIFIED**：`pixel-diff.mjs` **尚未入仓**（`??`，HEAD 里没有）；three-pages 三屏疑档位未核（`about-update` 58.1%、`activity-cancel` 44.2%、`about-release-notes` 40.7%）；29 屏未跑像素；`env-cleanup` `done` 档无实现。
