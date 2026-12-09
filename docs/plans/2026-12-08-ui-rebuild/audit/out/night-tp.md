# night-tp · three-pages 7 屏夹具与测量

作者：首页夹具（只造夹具与测量，不改任何 CSS、不改 `src/**`）
时间：2026-12-09 夜 第二轮
数据：`audit/out/style-diff-tp-<屏>.{json,md}`（7 份，可复跑，命令见 §7）

本轮只建**测量能力**，不出施工单（按指派：施工单等 19 屏数字齐了再排）。

---

## 0 结论摘要

1. **7 / 7 屏可渲染、可出数**。`market-chat` 12 屏本轮**未开始**（见 §8）。
2. 合计「改」**1 192 行**，折叠成 **390 条待改声明**：缺 23 / 多 17 / 文案 62。
3. 映射表新增 **1 个空间 + 7 屏 + 31 条组件**（全部带 `only` 白名单，因为 `[class*=]` 会前缀碰撞）。
4. **3 处「缺」是真缺口**，其余缺口是夹具行数或选择器粒度问题（§5 逐条归因）。
5. 最贵的三组：`关于·徽章` 170 行（3 屏）、`历史·筛选下拉` 51 行、`最近活动·行` 96 行。

---

## 1 屏清单与落点

`.tmp/design/three-pages/` 共 7 个 html；每屏都能落到**已实现**的真实组件（无需新建组件）：

| 屏 | 稿声明状态 | 覆盖 | 渲染的真实组件 | 与稿的关系 |
| --- | --- | --- | --- | --- |
| `activity` | 4（live / attention / empty / error） | live | `RunsCenter` | 1 屏对 1 组件 |
| `activity-cancel` | 1（live + 终止弹窗） | live + 弹窗 | `RunsCenter`（`pendingDecision:'cancel'` 自动弹） | **同组件另一态**，不是独立屏 |
| `history` | 4（ready / corrupted / empty / loading） | ready | `HistoryPanel` | 1:1 |
| `about` | 4（upToDate / available / loading / error） | upToDate | `AboutPanel` | 1:1 |
| `about-update` | 1（available + 更新弹窗） | available + 弹窗 | `AboutPanel`（弹「更新到 0.14.1」） | 同组件另一态 |
| `about-release-notes` | 1（upToDate + 更新内容弹窗） | 弹窗 | `AboutPanel`（弹「版本更新内容」） | 同组件另一态 |
| `home-recent-runs` | 无 | 局部稿 | `HomePanel` | **局部稿**：只比「最近活动」块 |

稿共 15 种状态，本批覆盖 7 种（每屏默认态或指派态）。其余 8 种要另建夹具页。

---

## 2 逐屏数字

口径同 `night-home.md` §2：节点数 = 映射表本屏命中的组件条目；规则命中行 = 逐元素 × 属性比对行。

| 屏 | 节点数 | 改行 | 折叠 | 缺 | 多 | 文案 |
| --- | --- | --- | --- | --- | --- | --- |
| `activity` | 20 | 96 | 59 | 0 | 5 | 6 |
| `activity-cancel` | 20 | 112 | 65 | 0 | 8 | 7 |
| `history` | 22 | 263 | 74 | 6 | 4 | 23 |
| `about` | 18 | 141 | 42 | 4 | 0 | 8 |
| `about-update` | 18 | 160 | 50 | 6 | 0 | 9 |
| `about-release-notes` | 18 | 151 | 43 | 6 | 0 | 8 |
| `home-recent-runs` | 21 | 269 | 57 | 1 | 0 | 1 |
| **合计** | **137** | **1 192** | **390** | **23** | **17** | **62** |

> 「改」行数含同一元素的多条属性行；施工单按折叠后的 390 条算，跨屏去重后见 §4。

---

## 3 按组件聚合（施工优先级依据）

| 屏 | 改行最多的 6 个组件 |
| --- | --- |
| activity | 任务卡 26 / 危险按钮 15 / 卡头 14 / 进度条 12 / 时间 8 / 进度说明 8 |
| activity-cancel | 危险按钮 31 / 任务卡 26 / 卡头 14 / 进度条 12 / 时间 8 / 进度说明 8 |
| history | 筛选下拉 51 / 行 48 / 结果列 45 / 摘要列 37 / 时间列 36 / 分区列 20 |
| about | 徽章 53 / 卡 45 / 次按钮 20 / 卡标题 12 / 区块标题 8 / 说明行 3 |
| about-update | 徽章 64 / 卡 45 / 次按钮 25 / 卡标题 12 / 区块标题 8 / 说明行 6 |
| about-release-notes | 徽章 53 / 卡 45 / 次按钮 30 / 卡标题 12 / 区块标题 8 / 说明行 3 |
| home-recent-runs | 行 96 / 时间 40 / 详情 40 / 动作 30 / 结果 30 / 卡容器 13 |

跨屏最值钱的三组（一次改多处受益）：

1. **`关于·徽章`**（`[class*="statRow"] [class*="badge"]`）：3 屏 × ~53 行 = 170 行
2. **`关于·卡`**（`[class*="card"]`）：3 屏 × 45 = 135 行
3. **`关于·次按钮`**（`button[class*="ghostButton"]`）：3 屏 × 25 = 75 行

`activity` 与 `activity-cancel` 是**同一组件两个态**：任务卡 / 卡头 / 进度条的声明完全同源，改一次两屏同时受益（合计 38 + 14 + 24 行）。

---

## 4 结构差（缺 / 多）逐条归因

| 屏 | 差异 | 判定 |
| --- | --- | --- |
| activity | 任务卡/卡头/卡标题 稿 2 实 3；结果计数 稿 1 实 2；危险按钮 稿 1 实 2 | **稿只画了局部**：稿写「运行中 2」但只画 1 张任务卡 + 1 张环境锁卡；实现把两张任务卡都画了。夹具按稿的「2 个 run」建，所以多 1 张卡。**不是实现差** |
| activity-cancel | 同上，且多 1 张（待决策 run） | 同上 |
| history | 分组标题 稿 1 实 6；分组计数 稿 3 实 6 | **实现真差（形态）**：稿不按日期分组，实现按日期分了 6 组 |
| history | 卡 稿 1 实 2 | **实现真差**：实现多一层卡（统计卡 + 列表卡） |
| history | 行/时间列/分区列/结果列 稿 7 实 6 | **实现真差（少 1 行）**：7 条记录只渲染出 6 行，需查是哪一条被合并/吞掉 |
| history | 摘要列 稿 7 实 8 | 嵌套：`historySummary` 与 `historySummaryText` 同时命中，选择器待收窄 |
| history | 工具条 稿 2 实 1；筛选下拉 稿 5 实 3 | **实现真差**：稿有两行工具条 + 5 个筛选控件，实现 1 行 + 3 个 |
| about / about-update / about-release-notes | 徽章、卡、卡标题、说明行、次按钮、区块标题普遍少于稿 | **实现真差（信息密度低）**：稿在「关于」上画的信息块（KV 行、说明行、按钮）比实现多。三屏同源，改 `AboutPanel` 一处三屏受益 |
| home-recent-runs | 查看全部 稿 1 实 0 | **真缺口**：`HomePanel` 活动卡没有「查看全部」按钮（与 `three-pages-plan.md` TP-07 记的「①数据来源标注 ②查看全部」一致；本轮实测「来自迁移历史」标注已存在，「查看全部」确实没有） |

**归因汇总**：23 条「缺」里，真缺口 **3 类**（history 少 1 行、history 工具条/筛选、about 三屏信息块、home 查看全部），其余 8 条是稿只画局部或选择器嵌套。

---

## 5 这轮踩到并已修掉的三个坑

1. **`RunsCenter` 的终止弹窗不是点击驱动的**。`pendingDecision === 'cancel'` 的 run 存在时组件自己弹（`pickWaitingRun`）。所以 `activity-cancel` 只改 fixture、不重放点击 —— 重放反而会点到别处。
2. **`AboutPanel` 自己挂弹窗**。我先在夹具里显式挂 `ReleaseNotesDialog`，又在底页挂了 `AboutPanel`，结果实测**同时出现 2 个**同名弹窗（比出来的画幅是叠影）。改为「只渲染底页 + 一次点击重放」，弹窗由组件自己开。
3. **弹窗走 Radix portal，挂在 `#root` 外面**。只读 `#root.innerText` 会以为弹窗没开（home 那轮同一坑）。判据要用 `[role="dialog"]` 查整页。

另外两处是**夹具行数**不是实现差，已按稿修正：`history` 原来喂 128 条（实现侧 112 个可见行 vs 稿 7 行），`home-recent-runs` 原来 6 行（稿 10 行）。修正后 history 306→263、home 缺 6→1。

---

## 6 映射表改动（只追加）

新增空间 `three-pages`（`designDir: .tmp/design/three-pages`）+ 7 屏的 `design/impl` 对照 + **31 条组件**，全部带 `only` 白名单（`activity`/`activity-cancel` 共用一组，`about` 三屏共用一组）。

修掉的两个选择器缺陷（都是 `[class*=]` 前缀碰撞 / 嵌套）：

- `tp.hRow`：`[class*="rowListItem"]` → 加 `:not([class*="rowListItemMain"])`（否则一层行算两遍，稿 7 实 224）
- `tp.rRow`：`[class*="activityRow"]` → 加 `:not([class*="activityRows"]):not([class*="activityRowAction"])`（`activityRows` 是容器，`activityRowAction` 是动作列）

> 上一轮报告里记的 `sync-head` / `sync-meta` 无 `only` 白名单的老问题，在本空间 7 屏同样产生「设计稿 0 命中」告警（每条 json 的 `notes` 里都能看到）。仍未修，因为那是别人的条目。

---

## 7 复跑命令与判定

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space three-pages `
  --screens activity,activity-cancel,history,about,about-update,about-release-notes,home-recent-runs `
  --settle 800 `
  --json docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-tp.json `
  --md   docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-tp.md
```

`--settle 800` 是必须的：`about-update` / `about-release-notes` 要等点击重放 + 弹窗挂载（实测约 600–700ms 才出现 `[role="dialog"]`）。

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 7 屏夹具可渲染、无 console error | **PASS** | 7 页 `pageerror` 全 0；`[role=dialog]` 在 activity-cancel / about-update / about-release-notes 各 1 个 |
| 7 屏 style-diff 出数 | **PASS** | 7 份 json/md 落盘，批次退出码 **0** |
| 映射条目只追加不删 | **PASS** | `git diff --stat style-map.json` 只有新增行（提交前核对，见 §9） |
| 结构差已归因 | **PASS** | §4 逐条 |
| 施工单可直接执行 | **NOT VERIFIED** | 本轮按指派**不出施工单**；且 `about` 三屏的「缺」是信息密度差，需要先裁「补组件还是承认不做」 |
| 稿的其余 8 种状态 | **NOT VERIFIED** | 每屏只建了指派态夹具 |
| `market-chat` 12 屏 | **NOT VERIFIED（未开始）** | 见 §8 |

实测退出码：`build.mjs` → `0`；`style-diff --screens …`（7 屏）→ `0`。

---

## 8 market-chat 的现状（本轮没动）

- 已有夹具：`market-page-screens.tsx` + `market-browse.html`（前一轮建的，只渲 `market-browse`）。
- **映射表里没有 `market-chat` 空间**，所以那 12 屏现在**一条数字都没有**（`market-browse` 也不例外 —— 夹具在，但没条目可比）。
- 本轮按指派顺序先做 three-pages，7 屏做完已到时间预算；market-chat 12 屏需另起一轮。
- 成本预警（前一轮实测，`83d0f55b` 提交里记的）：`MarketPanel` 要 7 个 props、`MarketImportReview` 要 15 个 + 四个重形状，**单屏 30–40 分钟**，12 屏不是一夜的量。

---

## 9 跳过清单（别人未提交的改动，一律没碰）

动手前 `git status --porcelain` 显示：`AGENTS.md`、`state-inventory.md`、`src/client/**` 下 16 个 `*.module.css` 与若干 `.tsx` 已被他人修改；`src/client/page-library.module.css` 与 `audit/out/` 下 100+ 个 sync/env 产物未跟踪。全部跳过。

本轮提交只含：`three-pages-screens.tsx`、7 个 `*.html`、`entry.tsx`（只加 2 行转发）、`style-map.json`（只追加）、`style-diff-tp-*.{json,md}`（14 个）。
