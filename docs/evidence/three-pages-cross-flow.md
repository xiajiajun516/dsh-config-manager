# 活动 / 迁移历史 / 关于 —— 三页交叉一致性台账（2026-12-08）

> 定位：规则与事故的实测证据存档 ｜ 真源：对应复现脚本与单测 ｜ 最后核对：2026-12-27
>
> **2026-12-12 复核**：本页是 2026-12-08 快照，其中部分条目已被后续 UI 重建修掉。**仍存在**的缺口与**已修**清单在 `docs/known-issues/known-gaps.md` 的 G-46–G-52 与复核说明。
>
> 作用域：`task.kind ∈ {runs, history, about}` 三个只读 TaskShell 视图之间的**容器、节奏、状态表达、命名、互链**一致性。
> 目的：这是用户新增的第 5 步（独立验收项）的证据底座。**单页台账只管一页内部**；本台账只回答「三页放在一起像不像同一个产品、跳得通不通」。
> 方法：三页源码逐项对照 + 壳层装配；**未运行 `npm test` / `npm run build`**；**未在真机上并排截图**（§7 给 Mockup 阶段的判据）。
> 证据口径：每条带 `路径:行号`。行号 = 2026-12-08 工作副本（快照 `refs/agent-checkpoints/20261208-005028-ckpt`）。
> 前置：`activity-ui-wiring.md` / `history-ui-wiring.md` / `about-ui-wiring.md`。

---

## 0 结论

**三页共用同一个外壳，却没有共用同一套「页面」写法。**

`TaskShell` 层（标题 / ← 返回 / Esc / 滚动归零 / 焦点）**完全一致**，这是好的。正文层三页各写一套：

| 维度 | 活动 | 迁移历史 | 关于 | 一致？ |
| --- | --- | --- | --- | --- |
| 正文根容器 | `.runsCenter` | `.viewBody` | `.viewBody` | ❌ |
| 顶部状态行 | `.runsSummary`（自定义） | `.statRow` + Badge | `.statRow` + Badge | ❌ |
| 加载态 | `SkeletonList` | 手写骨架复刻真实几何 | `Skeleton count={3}` | ❌ |
| 错误态 | `Banner kind="error"`（无重试） | `ErrorBanner` + 重试 | `ErrorBanner` + 重试 | ❌ |
| 卡片变体 | `.runsCardStack` | `.historyTightCard` | 默认 `Card` | ❌ |
| 空态 | `Empty` | `Empty` | **无** | ⚠ |
| 危险色 | 有（终止 / 回收锁） | 无 | 无 | ✅（按职责） |
| primary 按钮 | 无 | 无 | 1 颗（立即更新） | ✅（设计纪律） |
| `escToClose` | true | true | true | ✅ |
| 页面互链 | 0 | 0 | 0 | ❌（三页互不相识） |

**一句话**：外壳一致、正文四分五裂；三页之间零互链；同一件事（历史数据）在两处叫两个名字。

统计：视觉不一致 5 条（V1–V5）、交互不一致 4 条（I1–I4）、命名冲突 3 条（N1–N3）、跨页断链 3 条（X1–X3）。

---

## 1 一致的部分（不要动）

| # | 事实 | 证据 |
| --- | --- | --- |
| S1 | 三页都走 `TaskShell`：`← 返回{origin 页名}` + 标题 + `.taskBody` 整页滚动 | `src/client/task/TaskShell.tsx:74-80`；`ConfigManagerSection.tsx:620-694` |
| S2 | 三页 `escToClose = true`（只读视图才开；多阶段流程不给） | `ConfigManagerSection.tsx:626` |
| S3 | 三页 `resetKey = kind`：换视图原地换内容 + 滚动归零，外壳不重挂 | `:628`；`TaskShell.tsx:15-18`、`:52-56` |
| S4 | 三页打开时都把焦点移进面板（`role="region"`，非 dialog） | `TaskShell.tsx:47-50`、`:62-65` |
| S5 | 三个导航图标 `active` 态互斥（`activeTask.kind` 唯一） | `ConfigManagerSection.tsx:558`、`:564`、`:570` |
| S6 | 错误文本渲染前统一 `redact()` | `RunsCenter.tsx:40`、`HistoryPanel.tsx:223`、`AboutPanel.tsx:117` |
| S7 | 无 primary 的滥用：关于页全页只有 1 颗 primary；活动/历史 0 颗 | `AboutPanel.tsx:213-216` |
| S8 | 危险操作只用 `variant="danger"`（终止 / 回收残留锁），不用 primary 承载 | `RunsCenter.tsx:330`、`:451` |

---

## 2 视觉不一致（V）

| # | 问题 | 活动 | 迁移历史 | 关于 | 后果 |
| --- | --- | --- | --- | --- | --- |
| **V1** | **正文根容器不同** | `.runsCenter` | `.viewBody` | `.viewBody` | 三页的左右内距/上下节奏不在同一份 CSS 规则上 → 换视图时内容区会「跳一下」 |
| **V2** | **顶部状态行不同构** | 自定义 `.runsSummary`：标题 + 2 枚条件 Badge | `.statRow`：4 枚恒在 Badge | `.statRow`：4 枚恒在 Badge（+ 条件诊断段） | 活动页顶行是「标题句」风格，另两页是「指标条」风格 |
| **V3** | **加载态三种观感** | `SkeletonList`（行骨架） | **手写骨架复刻真实几何**（4 徽章 + 2 卡 + 5 行两行式） | `Skeleton count={3}`（3 行文本条） | 历史页花了 60 行做几何对齐（`HistoryPanel.tsx:158-217`，注释记录了用户 2026-11-14 的反馈），另两页没做 → 三页三种「加载中」 |
| **V4** | **错误态两套** | `Banner kind="error"`（**无重试按钮**，只能等 1.5s 轮询） | `ErrorBanner` + `onRetry` | `ErrorBanner` + `onRetry` | 活动页读失败时用户没有任何动作可做（A4 关联） |
| **V5** | **卡片变体三种** | `.runsCardStack` | `.historyTightCard`（紧内距） | 默认 `Card` | 同一面板里，卡片的描边/内距/圆角不走同一条规则 |

证据：`RunsCenter.tsx:237`、`:238`、`:251-252`、`:258`；`HistoryPanel.tsx:164`、`:258`、`:279`、`:305`、`:158-217`、`:223`；`AboutPanel.tsx:112`、`:120`、`:115`；`.runsCenter` / `.runsSummary` / `.runsCardStack` / `.historyTightCard` / `.viewBody` 定义在 `src/client/config-manager.module.css`。

### V5 附注

`config-manager.module.css:551` 有一段注释解释 `.taskPanel` 必须是不透明色（底页不卸载）。这说明外壳层被认真对齐过，而**正文层的三套写法没有被同样对待** —— 这是 V1–V5 的共同成因。

---

## 3 交互不一致（I）

| # | 问题 | 事实 | 证据 |
| --- | --- | --- | --- |
| **I1** | **刷新手段不一致** | 活动：无按钮，纯 1.5s 轮询；历史：有「刷新」按钮 + quiet 刷新（不闪骨架）；关于：无刷新（只有「检查更新」） | `RunsCenter.tsx:131-135`；`HistoryPanel.tsx:349-355`、`:78-95`；`AboutPanel.tsx:198-206` |
| **I2** | **读失败后的出路不一致** | 活动：只能等；历史：`ErrorBanner` 重试；关于：`ErrorBanner` 重试 | 同 V4 |
| **I3** | **「读不到」与「没有」的表达不一致** | 活动：`runs === null` 与空列表刻意分开（`:68`）；历史：`retention` 读失败**静默隐藏整块**（`:100-105`）；关于：诊断位缺省整段隐藏（`:130`） | 三页三种「缺失」策略 |
| **I4** | **弹窗 Esc 语义不一致** | `TaskShell` 的 Esc 三页一致；但「更新内容」弹窗在壳层实例里 Esc = 确认（写 prefs），在关于页实例里 Esc = 只关窗（不写 prefs） | `ConfigManagerSection.tsx:269-272`；`AboutPanel.tsx:263` |

I3 是最容易漏的一条：**同一个「读不到」在三页有三种处理**（分开表达 / 静默隐藏 / 静默隐藏），而且历史页那个静默隐藏的是**写策略**（自动清理上限），用户永远不知道有这功能。

---

## 4 命名冲突（N）

| # | 词 | 指什么 | 出现在 | 证据 |
| --- | --- | --- | --- | --- |
| **N1** | 「活动」 | 按钮 label | 导航条右侧图标 | `src/client/locales/overview-control.ts:17` |
| | 「活动记录」 | RunRegistry **内存瞬时态**（终态保留 30 分钟） | 面板标题 | `src/client/locales/sessions.ts:20` |
| | 「最近活动」 | migration history **持久审计**（`limit:100`） | 首页卡片 | `src/client/locales/overview.ts:64`；`src/client/home/HomePanel.tsx:226` |
| **N2** | 「迁移历史」 | 持久审计全量视图 | 面板标题 / 导航图标 label | `src/client/locales/sessions.ts:16` |
| | 「历史记录」 | —— 界面里**不存在**这个词，但用户口头这么叫 | —— | 本群需求原文 |
| **N3** | 「关于」 | 面板标题 = 导航图标 label（一致） | 两处 | `locales/sessions.ts:14`；`locales/overview-control.ts:18` |

**N1 是硬冲突**：用户点「活动」icon 看到的是运行任务；但他记忆里「活动」可能是首页那张写满历史记录的「最近活动」表。两者数据源完全不同（内存 vs 磁盘）。

**N2 是软冲突**：界面叫「迁移历史」，用户叫「历史记录」。Mockup 阶段必须定一个（建议界面保留「迁移历史」并在副标题给「（历史记录）」一次，或整体改成「历史记录」—— 取决于用户）。

---

## 5 跨页断链（X）

| # | 断在哪 | 现状 | 成本 | 建议 |
| --- | --- | --- | --- | --- |
| **X1** | 首页「最近活动」→ 完整迁移历史 | 卡上没有「查看全部」；`ConfigManagerSection.tsx:679` 注释声称有按钮，实际不存在 | 1 个按钮 | **最优先**：卡标题行右侧「查看全部」→ `openTask('history')` |
| **X2** | 活动（运行任务）→ 迁移历史 | 两个数据源无共享键（`RunState.runId` vs `StoredMigrationHistoryEntry`），且注释明确「刻意不合并」 | 需先加字段 | 暂不动；若要动，先在 `MigrationHistoryEntry` 加源引用 |
| **X3** | 关于（访问范围卡）→ 环境页维护与诊断 | 说的是同一件事（`--host` / 反代 / 数据读不到），但卡上只有一句 hint | 1 个按钮 | 低成本，建议做 |

三页之间的互链总数：**0**。用户要从活动切到历史，必须关面板 + 点另一个图标（2 次动作）。

---

## 6 三页对照：可点项与状态一览（Mockup 基准）

| 项 | 活动 | 迁移历史 | 关于 |
| --- | --- | --- | --- |
| 入口数 | 3（图标 / 状态栏 / ⌘K） | 2（图标 / ⌘K） | 2（图标 / ⌘K） |
| 可点项 | 5 | 10 | 17 |
| 写端点 | 3（cancel / decision / execute-skip）+ 跨域 1（lock recover） | 1（retention POST） | 1（update-apply） |
| 只读端点 | 2（runs / recovery-status） | 3（history / export / retention GET） | 3（status / update-check / release-notes-prompt） |
| 弹窗 | 1（终止决策） | 0 | 2（更新内容 / 立即更新） |
| 空态 | 有 | 有（不区分「无数据」与「筛没了」） | 无 |
| 加载态 | SkeletonList | 手写几何骨架 | Skeleton ×3 |
| 顶行 | 标题 + 2 条件 Badge | 4 恒在 Badge | 4 恒在 Badge |
| 长列表滚动 | 面板正文滚 | 面板正文滚 | 面板正文滚 |
| 列表虚拟化 | 无（≤50 条） | 无（**全量**，实测可达 2360 条） | — |

---

## 7 Mockup 阶段的一致性判据（逐条可查）

做三屏设计稿时，以下每条都要能回答「一致 / 刻意不一致，理由是什么」：

| # | 判据 | 通过标准 |
| --- | --- | --- |
| C1 | 正文左边距、上内距 | 三屏同一数值 |
| C2 | 顶部信息行的形态 | 三屏同一套（要么都用指标条 Badge，要么都带标题句），**不允许两种** |
| C3 | 加载态骨架 | 三屏都用「复刻真实几何」的骨架，不是三行文本条 |
| C4 | 错误态 | 三屏都给「原因 + 可重试动作」 |
| C5 | 卡片描边/内距/圆角 | 同一变体走同一 class；「紧内距」若需要，必须三屏统一命名 |
| C6 | 空态 | 有列表的三屏（活动 / 历史）都有；文案区分「没有数据」与「筛没了」 |
| C7 | 危险操作 | 只用 danger 色，不出现红色 primary |
| C8 | primary 数量 | 每屏 ≤1，且必须是该屏的主行动 |
| C9 | 按钮文案 | 语义动词（终止 / 立即决策 / 回收残留锁 / 刷新 / 导出 / 立即更新 / 确认），不出现裸「确定 / 提交」 |
| C10 | 「读不到」的表达 | 三屏同一策略（显式告警，不静默隐藏功能块） |
| C11 | 命名 | 「活动 / 活动记录 / 最近活动」「迁移历史 / 历史记录」在 Mockup 上只有一个答案 |
| C12 | 互链 | 至少 X1 与 X3 两条断链在 Mockup 上给出入口（或明确写「本轮不做」） |

---

## 8 复验口径

```powershell
# V1/V2：三页正文根容器与顶行
Select-String -Path src/client/common/RunsCenter.tsx -Pattern "runsCenter|runsSummary"
Select-String -Path src/client/history/HistoryPanel.tsx -Pattern "viewBody|statRow"
Select-String -Path src/client/about/AboutPanel.tsx -Pattern "viewBody|statRow"
# V3：三种加载态
Select-String -Path src/client -Pattern "SkeletonList|Skeleton count" -Recurse
# N1/N2：命名
Select-String -Path src/client/locales -Pattern "nav.activity|task.title.runs|overview.activity.title|task.title.history"
# X1：首页是否有进入历史面板的按钮（期望 0 命中）
Select-String -Path src/client/home/HomePanel.tsx -Pattern "openTask|history.open"
```

第 4 条期望**零命中** —— 一旦命中，说明 X1 已被实现，本台账需同步改。
