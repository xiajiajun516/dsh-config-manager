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
