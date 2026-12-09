# 57 屏台账（2026-12-09 夜 · 更新版 · 分片官）

**口径与时刻**

- 测量命令：`audit/style-diff.mjs --space <空间> --screens <全部> --json … --settle 1500`，逐屏一个 json，求和字段 `counts.changed`。
- 本轮测于 **HEAD `1f7f5b45`**，测时 `src/client/` **干净（0 个未提交文件）**。
- **两轮逐屏完全一致**（48 屏，`r2` 与 `r3` 对比：差异 0 屏），r3 全程 HEAD 未变。
- `--design-state` 已由 `同步页重构` 落地（`e818178a`）；「改」按工具默认口径（设计稿自带默认态）取数，**不再标注「未修口径」**。
- `compare_design` 统一 `size=1280x800`（只比外壳 main 槽位 562×664）。百分比与「改」条数**不可换算**。

## 表一：能测与达标

| 项 | 值 | 算法 |
| --- | ---: | --- |
| 映射屏 | 49 | `style-map.json` 六个空间 |
| **可测屏（能出数）** | **48 / 57** | 49 − 缺实现 1（`chat-entry`）；另 8 个 market-chat 屏无映射 |
| 已进 10% 的屏 | **2 屏** | `library` **0.7%**、`sync-v2-tasks` **9.3%** |
| 12 屏算术平均差距 | **18.5%** | (18.5+33.3+10.4+13.4+9.3+37.4+16.8+17.8+0.7+14.1+25.4+25.3)/12 = 222.4/12；**不含**未跑的 36 屏 |

「改」总条数（48 屏）：**7944**（home 2388 / environment 2007 / three-pages 1192 / market-chat 1150 / library 605 / sync 602）。

## 表二：逐屏台账

`比较%` 一列：**本轮重跑**的 4 屏 = `sync-settings 33.3`、`sync-main 18.5`、`sync-workdir 10.4`、`sync-v2-tasks 9.3`；
其余 8 屏的 `改` 条数与上一轮**逐屏同值**（说明该屏未被本轮提交影响），沿用其百分比并标 `沿用`。

### library-page（6 屏 · 605）

| 屏 | 可测 | 改 | 比较% | 主因 | 备注 |
| --- | --- | ---: | ---: | --- | --- |
| library | ✅ | 0 | **0.7%** | 已达标 | 全项目最干净的一屏 |
| inspect | ✅ | 240 | 14.3%（沿用） | 结构差 | 稿页内区块 ↔ 实现 Radix 模态 |
| consult | ✅ | 164 | 未跑 | 结构差 | 同族弹窗 |
| restore | ✅ | 98 | 未跑 | 结构差 | 稿 `pick` 档是页内区块 |
| pull | ✅ | 59 | 未跑 | 结构差 | — |
| delete | ✅ | 44 | 未跑 | 结构差 | — |

### home-page（7 屏 · 2388）

| 屏 | 可测 | 改 | 比较% | 主因 | 备注 |
| --- | --- | ---: | ---: | --- | --- |
| home | ✅ | 544 | 16.8%（沿用） | 夹具限制 | 夹具 13 行 ↔ 稿 11 行，多 1 张卡 |
| picker | ✅ | 441 | 未跑 | 未判 | 3 态 |
| export | ✅ | 436 | 未跑 | 未判 | 7 态 |
| foreign | ✅ | 395 | 未跑 | 未判 | 5 态 |
| schedule | ✅ | 343 | 未跑 | 未判 | 3 态 |
| import-detail | ✅ | 139 | 未跑 | 未判 | 3 态 |
| import | ✅ | 90 | 未跑 | 未判 | 与复核页共用 8 原语 |

### three-pages（7 屏 · 1192）

| 屏 | 可测 | 改 | 比较% | 主因 | 备注 |
| --- | --- | ---: | ---: | --- | --- |
| home-recent-runs | ✅ | 269 | 未跑 | 未判 | 无态 |
| history | ✅ | 263 | 25.4%（沿用） | 结构差 | 稿 2 行工具条 + 5 筛选 ↔ 1 行 + 3 |
| about-update | ✅ | 160 | 未跑 | 未判 | 13 个 `data-for` |
| about-release-notes | ✅ | 151 | 未跑 | 未判 | 同上 |
| about | ✅ | 141 | 未跑 | 未判 | 同上 |
| activity-cancel | ✅ | 112 | 未跑 | 结构差 | 与 activity 同组件两态 |
| activity | ✅ | 96 | 14.1%（沿用） | 结构差 | 稿 `tp-content` 页头 ↔ `runsCardStack` |

### environment-page（12 屏 · 2007）

| 屏 | 可测 | 改 | 比较% | 主因 | 备注 |
| --- | --- | ---: | ---: | --- | --- |
| env-profiles | ✅ | 447 | 未跑 | 未判 | — |
| env-rollback | ✅ | 302 | 未跑 | 未判 | — |
| env-health-attention | ✅ | 204 | 未跑 | CSS可改 | 主数字口径已按稿改 |
| env-incident-drawer | ✅ | 185 | 未跑 | 未判 | 宿主抽屉 |
| env-profile-drawer | ✅ | 178 | 未跑 | 未判 | 宿主抽屉 |
| env-space | ✅ | 165 | 未跑 | 未判 | — |
| env-health | ✅ | 159 | 17.8%（沿用） | CSS可改 | 指标卡栅格 |
| env-repair-sessions | ✅ | 108 | 未跑 | 未判 | — |
| env-repair-layout | ✅ | 83 | 未跑 | 未判 | — |
| env-cleanup | ✅ | 65 | 未跑 | 未判 | — |
| env-rollback-preview | ✅ | 65 | 未跑 | 未判 | — |
| env-repair | ✅ | 46 | 未跑 | 未判 | — |

### sync-page（13 屏 · 602）

| 屏 | 可测 | 改 | 比较% | 主因 | 备注 |
| --- | --- | ---: | ---: | --- | --- |
| sync-settings | ✅ | 139 | **33.3%**（本轮） | CSS可改 | 单块 544×664：稿 dialog ↔ 实现 `dialogMask` 铺满 |
| sync-push-preview | ✅ | 105 | 未跑 | 未判 | 弹窗态，待成对量 |
| sync-channel-config | ✅ | 74 | 未跑 | 未判 | 6 种通道类型 |
| sync-autosync | ✅ | 69 | 未跑 | 未判 | 稿默认 `on`，夹具 `off` |
| sync-conflict | ✅ | 56 | 未跑 | 未判 | — |
| sync-confirm | ✅ | 42 | 未跑 | 未判 | — |
| sync-diff | ✅ | 37 | 未跑 | 结构差 | 稿页内区块 ↔ 模态 |
| sync-restore | ✅ | 36 | 未跑 | 结构差 | `pick` 档页内区块 |
| sync-main | ✅ | 25 | **18.5%**（本轮） | 结构差 | 稿有概览卡 + 推送进度条 7/12 |
| sync-channel-menu | ✅ | 6 | 13.4%（沿用） | 结构差 | 稿单卡 ↔ 实现整页 |
| sync-v2-tasks | ✅ | 6 | **9.3%**（本轮） | 已达标 | 6 = 「只测到主面板」，不是「已很好」 |
| sync-workdir | ✅ | 6 | **10.4%**（本轮） | 结构差 | 差 0.4pp；实现多两个按钮 |
| sync-banners | ✅ | 1 | 37.4%（沿用） | 夹具限制 | 稿 5 条告警，实现一条没渲染 |

### market-chat（3 可测 / 4 屏 · 1150）

| 屏 | 可测 | 改 | 比较% | 主因 | 备注 |
| --- | --- | ---: | ---: | --- | --- |
| market-browse | ✅ | 379 | 25.3%（沿用） | CSS可改 | 徽章 246 行 |
| market-myconfigs | ✅ | 330 | 未跑 | CSS可改 | 徽章 228 行 |
| market-detail | ✅ | 441 | 未跑 | CSS可改 | 本轮新出数（复核页） |
| chat-entry | ❌ | — | — | 无实现 | 宿主槽位，无上下文不渲染 |

## 表三：明天的施工队列（≤12 条，按「预计 pp 收益 ÷ 工作量」）

只放 `CSS可改` 和「差 <2pp 就能进门」的屏。收益是**推算**（依据：该屏本轮 diff 图里最大红块的面积占比），不是实测。

| # | 屏 | 现在 | 要改什么 | 在哪 | 预计收益 | 工作量 |
| --- | --- | ---: | --- | --- | --- | --- |
| 1 | `sync-workdir` | 10.4% | 页头 `sy-meta` 位置 + 底部多出的两个按钮（`采纳远端历史` / `重新克隆工作副本`）——**按裁决不删功能，只在 harness 隐藏后量** | `sync-workdir.html` 夹具 + `.syncPage .sy-meta` | **−0.5~1pp（进门）** | S |
| 2 | `sync-settings` | 33.3% | 弹窗几何：稿 dialog 544 宽左贴边、右侧留遮罩条；实现 `dialogMask` 铺满 + dialog 520 居中 | `.dialogSync{width;margin-inline-start}` + settings 子作用域 | −12~18pp | M |
| 3 | `env-health` | 17.8% | 四张指标卡栅格（稿 2×2 `ev-card.p-metric-card`，实现竖排 `metricCard`） | `.envPage .metricCard` / 新增 `.envMetricGrid` | −8~12pp | M |
| 4 | `market-browse` | 25.3% | 徽章纯文本作用域类（246/379 行）+ 列表卡行高 | `.marketPage .marketBadge` | −10~15pp | M |
| 5 | `market-myconfigs` | 未跑 | 同上（228 行） | 同上 | −8~12pp | S |
| 6 | `market-detail` | 未跑 | 复核页沿用导入页的卡片/步骤条（Jaccard 0.30，只有原语共用） | `.marketPage` 作用域 | −8~12pp | L |
| 7 | `env-health-attention` | 未跑 | 主数字切到「需处理数」后，卡头排版复核 | `.envPage .sessionCardHeadline` | −4~8pp | S |
| 8 | `sync-channel-config` | 未跑 | 6 种通道类型的表单行（先成对量 `--design-state` 再动） | `.syncPage` 表单行 | −5~10pp | M |
| 9 | `sync-push-preview` | 未跑 | 先成对量（可能属口径错配），再决定 | — | 未知 | S（先测） |
| 10 | `library-library` 类小项 | 0.7% | 已达标，**不动**（避免回退） | — | — | — |

**不进队列（改 CSS 永远到不了门）**：13 屏 —— 见下一节的统计。

## 结构差统计（决定明天要不要申请动结构）

按本轮逐屏归因，**差距主因是「结构差」的屏 = 13 屏**：

`library: inspect / consult / restore / pull / delete`（5，稿页内区块 ↔ 实现模态）、
`sync: main / workdir / channel-menu / diff / restore`（5）、
`three-pages: activity / activity-cancel / history`（3）。

另有 **2 屏「夹具限制」**（`home`、`sync-banners`）、**1 屏「无实现」**（`chat-entry`）。
⇒ 这 13 屏**无论 CSS 怎么改都进不了 10%**，要进门必须动 tsx 挂载点或夹具装配。

## 与上一版台账的差异

| 项 | 上一版（`e4926e63`） | 本版（`1f7f5b45`） | 说明 |
| --- | ---: | ---: | --- |
| 可测屏 | 47 | **48** | `market-detail` 出数 |
| 「改」合计 | 7537 | **7944** | 口径修复（+53）+ market-detail（+441）+ 工兵施工（sync 622→602） |
| sync 13 屏 | 622 | **602** | 工兵继续施工 |
| 已进 10% | 2 | 2 | 不变 |
| 平均差距（12 屏） | 18.6% | 18.5% | settings 33.6→33.3 |

## PASS / FAIL / NOT VERIFIED

- **PASS**：48 屏「改」两轮逐屏同值 @`1f7f5b45`（树干净）；4 屏本轮重跑、8 屏以「逐屏 `改` 同值」为依据沿用；表一/二/三齐；结构差 13 屏统计；与上一版逐项差异。
- **FAIL**：可测屏仍只有 48/57；已进 10% 仅 2 屏；12 屏平均差距 18.5% 离门很远；表三收益是推算，未实测。
- **NOT VERIFIED**：36 屏未跑 `compare_design`（成本）；`chat-entry` 无实现；8 个 market-chat 屏无映射；表三的 pp 收益要施工后才有真值。
