# 活动记录接线台账（2026-12-08）

> 定位：规则与事故的实测证据存档 ｜ 真源：对应复现脚本与单测 ｜ 最后核对：2026-12-27
>
> **2026-12-12 复核**：本页是 2026-12-08 快照，其中部分条目已被后续 UI 重建修掉。**仍存在**的缺口与**已修**清单在 `docs/known-issues/known-gaps.md` 的 G-46–G-52 与复核说明。
>
> 作用域：`src/client/common/RunsCenter.tsx`（正文）+ `src/client/common/runs-center-view.ts`（时序纯函数）+ `src/ui/runs-view.ts`（渲染模型）+ 壳层装配（`src/client/ConfigManagerSection.tsx` 的 `activeTask.kind === 'runs'` 分支）+ 它消费的 4 个端点（`GET /runs`、`POST /runs/cancel`、`POST /runs/cancel/decision`、`POST /execute/skip`）+ 1 个跨域读取（`POST /recovery/lock/recover`）。
> 目的：回答「活动记录面板上每一个能点的东西，点下去接了什���；哪些定义出来的能力到不了界面」。三页 Mockup 以本台账为基准之一。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读；**未运行 `npm test` / `npm run build`**；**未在真机上逐个点击**（§6 给出复验口径）。
> 证据口径：每条带 `路径:行号`。行号 = 2026-12-08 工作副本（`main`，快照 `refs/agent-checkpoints/20261208-005028-ckpt`）。**行号会随重排漂移，复验按符号名 grep 而不是按行号定位。**
> 同族载体：`home-ui-wiring.md` / `library-ui-wiring.md` / `sync-ui-wiring.md` / `environment-ui-wiring.md`。

---

## 0 结论

**「活动」不是页面，是侧滑面板视图**：`TaskShell` 内 `task.kind === 'runs'` → `RunsCenter`。界面标题「活动记录」（`src/client/locales/sessions.ts:20`），导航按钮却叫「活动」（`src/client/locales/overview-control.ts:17`）—— **同一个视图两个名字，且「活动」这个词在首页还指第三样东西**（见 §7.1）。

**面板 = 1 个摘要行 + 条件环境锁卡 + 卡片列表 + 1 个决策框；可点项 5 个，5 个都接了真实端点，0 个「点了没反应」。**

缺口全部是**能力到不了**，不是断线：

| 类 | 数量 | 形态 |
| --- | --- | --- |
| A | 7 | 枚举/字段/端点存在，界面无控件（A1–A7） |
| B | 2 | 注释与实现相反 / 死字段（B1–B2） |
| C | 2 | 设计边界，需用户点头才动（C1–C2） |

最严重一条：**`RunKind` 有 8 类，界面只为 `import` 开终止/跳过 → 另外 7 类运行中的任务在活动面板里没有任何操作按钮**（A1）。长时间跑的「恢复快照 / 导出 / 切换档案」只能等。

---

## 1 层级与关系

### 1.1 挂载链

| 层 | 内容 | 证据 |
| --- | --- | --- |
| 壳（唯一容器） | `activeTask.kind === 'runs'` → `<RunsCenter/>`，包在 `<TaskShell>` 里 | `src/client/ConfigManagerSection.tsx:682-691`、`:620-630` |
| TaskShell | 标题 = `t('task.title.runs')`；返回 = `t('task.back',{page})`；`escToClose = true`；`resetKey = 'runs'` | `ConfigManagerSection.tsx:622`、`:623`、`:626`、`:628` |
| 外壳不重挂 | 按 kind 换视图 = 原地换内容，不卸载外壳（避免闪一帧底页） | `src/client/task/TaskShell.tsx:15-18`、`:52-56` |
| 面板定位 | `absolute` 且 `inset:0` 贴合 `.shellContent`；底下页面不卸载 | `TaskShell.tsx:8-11`、`:58-82` |
| 正文根节点 | `.runsCenter`（**不是** `.viewBody`，与历史/关于不同 —— 见交叉页台账） | `src/client/common/RunsCenter.tsx:237` |

### 1.2 正文区块树（自上而下）

| # | 区块 | 内容 | 何时出现 | 证据 |
| --- | --- | --- | --- | --- |
| 0 | 摘要行 `.runsSummary` | 标题 `.runsSummaryTitle` + 运行中徽章 + 待决策徽章 | 恒在 | `RunsCenter.tsx:238-244` |
| 1 | 锁读取失败横幅 | 黄条，带 redact 后的原因 | `/recovery/status` 失败 | `:245` |
| 2 | 环境锁卡 `LockCard` | 锁态徽章 + 说明 + 条件「回收残留锁」 | `state !== 'FREE'` 且（非活锁 或 有任务在跑） | `:248-250`、`:429-457` |
| 3 | 运行读取失败横幅 | 红条 | `GET /runs?scope=recent` 失败 | `:251` |
| 4 | 首屏骨架 `SkeletonList` | 行骨架 | `runs === null && error === null` | `:252` |
| 5 | 空态 `Empty` | 「暂无进行中的任务」 | 已加载且 `cards.length === 0` | `:253` |
| 6 | 任务卡列表 `Card` | 见 §1.3 | 有卡片 | `:254-342` |
| 7 | 终止决策框 `RunCancelDialog`（Modal） | 见 §3.4 | `pendingDecision === 'cancel'` | `:343-353`、`:364-409` |

### 1.3 任务卡内部（`.runsCardStack`）

| 行 | 内容 | 条件 | 证据 |
| --- | --- | --- | --- |
| 头行 | 类型标签（`runs.kind.*`）+ 状态徽章 + 待决策徽章 + 相对时间 | 恒在；后两者条件 | `:259-265` |
| 进度行 | `ProgressBar` + 右端状态字（执行中/已完成/已失败，`data-status` 决定色） | 恒在 | `:268-281` |
| 计数行 | `ok/warn/fail/skip` 四数 | `card.counts !== null`（仅导入有） | `:282-291` |
| 日志尾 | 最多 `RUN_CARD_LOG_TAIL` 行，逐行 redact | `logTail.length > 0` | `:292-298`、`src/ui/runs-view.ts:102` |
| 终止等待行 | 「已等待 X 分钟」+ 卡死提示 | `cancelWait !== null` | `:301-313` |
| 操作行 | 跳过 / 立即决策 / 终止 | 见 §3.1 | `:314-339` |

---

## 2 功能入口（进入「活动记录」的 3 条路）

| # | 入口 | 行为 | 落点 | 证据 |
| --- | --- | --- | --- | --- |
| E1 | 导航条右侧「活动」图标（`ActivityIcon`，任何页面都可见） | `openTask('runs')` | `task = {kind:'runs', origin:当前页}` | `ConfigManagerSection.tsx:555-560` |
| E2 | 底部状态栏「N 个任务进行中」（仅 `runningCount > 0` 才可点） | `openTask('runs')` | 同上 | `:703-714` |
| E3 | 命令面板 `activity.open` | `openTask('runs')` | 同上 | `:439`、`src/ui/commands.ts:156` |

- 三条入口的 `origin` 都是**当前所在页**，所以「← 返回」回到的不是固定页（见 §5）。
- 没有第四入口：首页「最近活动」卡**不**指向本视图（那是另一份数据，见 §7.1）。
- 导航图标 `active` 态只在 `activeTask?.kind === 'runs'` 时点亮（`:558`）。

---

## 3 每个按钮与交互元素的行为

### 3.1 卡片操作行（3 个按钮，条件互斥）

| 控件 | 出现条件 | 点了做什么 | 端点 | 证据 |
| --- | --- | --- | --- | --- |
| 「跳过当前」 | `running && kind === 'import' && pendingDecision !== 'cancel'` | `api.skipExecute(runId)` → toast「已请求跳过」→ 立即 `refresh()` | `POST /execute/skip` | `runs-view.ts:132`；`RunsCenter.tsx:176-183`；`api.ts:697-699` |
| 「立即决策」 | `awaitingDecision`（= `running && pendingDecision === 'cancel'`） | 打开决策框，默认项 = 跟随用户「失败不回滚」偏好 | 无请求（纯开框） | `runs-view.ts:110`；`RunsCenter.tsx:321-323`、`:227-230` |
| 「终止」（`danger`） | `running && kind === 'import' && !awaitingDecision && cancelWait === null` | `api.cancelRun(runId)` → toast「终止请求已发送」→ 等宿主在**计划项边界**暂停 | `POST /runs/cancel` | `runs-view.ts:127`；`RunsCenter.tsx:324-337`、`:167-174`；`api.ts:713-715` |

三个按钮共用 `busyId === runId` 做 loading/防重（`:316-337`）。

### 3.2 环境锁卡（1 个按钮，条件出现）

| 控件 | 出现条件 | 点了做什么 | 端点 | 证据 |
| --- | --- | --- | --- | --- |
| 「回收残留锁」（`danger`） | `lockKind(state) === 'attention'`（即 state ∉ {`FREE`,`LOCKED`}） | `recoveryApi.recoverStaleLock(true)` → 成功 toast / 被拒 toast 带 state / 失败 toast → `refresh()` | `POST /recovery/lock/recover` | `RunsCenter.tsx:416-420`、`:449-455`、`:203-215` |

`LOCKED`（活锁）**故意不给按钮**：宿主按设计拒绝回收活锁，放了只会制造「点了没用」。活锁的唯一出路是等它自己结束（`:422-428`）。

### 3.3 面板级交互

| 元素 | 行为 | 证据 |
| --- | --- | --- |
| 「← 返回{page}」 | `closeTask()` → `task = null` → 露出底下的页面 | `TaskShell.tsx:74-79`、`:30`；`ConfigManagerSection.tsx:624` |
| `Esc` | 关闭面板（只读视图才开） | `TaskShell.tsx:66-72`；`ConfigManagerSection.tsx:626` |
| 打开时焦点 | `rootRef.focus()`（不是 dialog，导航条仍可点） | `TaskShell.tsx:47-50`、`:62-65` |

### 3.4 终止决策框（Modal：4 个可点元素）

| 控件 | 行为 | 证据 |
| --- | --- | --- |
| 选项「回滚」/「保留已应用项」 | 单选（`aria-pressed`），默认项来自 `cancelDialogModel(...).defaultDecision`，跟随 `defaultRollbackOnError` | `RunsCenter.tsx:382-398`、`:159`；`:689`（壳层传入偏好） |
| 关闭 `×` / 「取消」 | `dismissDialog()` = 记入忽略集合 + 关框 | `:222-225`、`:379`、`:403` |
| 「确认终止」（`danger`） | `api.decideRunCancel(runId, decision)` → `accepted=true` toast「已提交」/ `false` toast「已太晚」→ 登记忽略 → `refresh()` | `:185-200`、`:405`；`api.ts:718-720` |
| 正文 | 代价句（已应用 N 项 / 待 N 项，或「代价未知」）+ 选项 + 「保留」的诚实边界黄条（审计只压低概率，不承诺能起来） | `:374-376`、`:400` |

`busy` 期间：`Modal busy` + 关闭按钮 `closeDisabled` + 选项与页脚全禁用（`:378`、`:389`、`:403-405`）。

### 3.5 本面板没有的控件（对照 sync/library 台账口径）

无刷新按钮（靠 1.5s 轮询）、无筛选、无排序、无分页、无「查看历史」、无导出、无搜索。

---

## 4 触发条件与状态变化

### 4.1 轮询与陈旧响应

| 条件 | 状态变化 | 证据 |
| --- | --- | --- |
| 挂载 | 立刻 `refresh()` + `setInterval(1500ms)`；卸载 `clearInterval` | `RunsCenter.tsx:43`、`:131-135` |
| 两个通道（runs / lock）各记已落地序号 | 晚到的旧响应整份丢弃（`incomingSeq <= appliedSeq`） | `runs-center-view.ts:54-56`；`RunsCenter.tsx:104-106`、`:118-120` |
| runs 通道失败 | 只丢这一份数据 + `setError`，**不 return**（锁通道照跑） | `:102-114` |
| lock 通道失败 | `setLockError`，任务列表照常可用（fail-soft） | `:116-128` |

### 4.2 首屏四态

| 态 | 判据 | 渲染 |
| --- | --- | --- |
| 加载 | `runs === null && error === null` | `SkeletonList` |
| 失败 | `error !== null` | 红条（保留旧列表） |
| 空 | `cards.length === 0` | `<Empty>` |
| 有数据 | 其他 | 卡片列表 |

`runs === null` 与「空列表」刻意分开（`:68`）。

### 4.3 决策框的自动弹出（时序最复杂的一块）

| 条件 | 状态变化 | 证据 |
| --- | --- | --- |
| 快照出现第一条「在等决定且未被忽略」的 run | `setDialogRun(waiting)` + 默认决策 | `:148-160`；`runs-center-view.ts:62-73` |
| 用户关掉框 | 按 `dialogKeyOf(run)`（= `runId:pendingDecision`）记忽略；轮询再送来同一条也不会弹回来 | `:222-225`；`runs-center-view.ts:26-28` |
| 忽略集合裁剪 | 每轮先裁掉「已不在等待」的键（有界，不随历史 run 增长） | `runs-center-view.ts:82-96`；`RunsCenter.tsx:149` |
| 框里那条 run 已不在等 | 自动关框（宿主 5 分钟超时裁决 / 已从别处提交） | `:150-155`；`runs-center-view.ts:38-41` |
| 快照还没落地（`runs === null`） | 不裁、不关（没有「已结案」的证据） | `runs-center-view.ts:39`、`:86` |
| 提交决策后 | 先登记忽略再关框，避免 effect 重跑把框重新弹回 | `:193-197` |

### 4.4 锁卡的显示条件（三态）

| `state` | `lockKind` | 是否显示 | 有按钮 |
| --- | --- | --- | --- |
| `FREE` | `free` | 不显示 | — |
| `LOCKED` | `held` | 仅 `summary.running > 0` 时显示 | 无 |
| 其他（`STALE` / `CORRUPT` / `UNKNOWN_STATE` / `RECOVERY_REQUIRED` 等） | `attention` | 显示 | 「回收残留锁」 |

证据：`RunsCenter.tsx:248`、`:416-420`、`:437-455`。

---

## 5 跳转与返回

| 动作 | 结果 | 证据 |
| --- | --- | --- |
| 「← 返回{page}」 | `openTask` 时记的 `origin` 页；`← 返回` 的 `{page}` 文案由 `origin` 反查 `NAV_ITEMS` 得出 | `ConfigManagerSection.tsx:505-509`、`:623` |
| 切到别的页（点导航 tab） | `activeTask = null`（`task.origin !== panel`）→ 面板**收起但 task 还在**；切回来面板原地恢复，滚动位置保留 | `:505`；`TaskShell.tsx:52-56` |
| 切到另一个 task 视图（如历史） | TaskShell 不卸载，正文原地替换 + 滚动归零 | `:626-628`；`TaskShell.tsx:15-18` |
| 面板内的跳转 | **零跳转**。RunsCenter 不调用 `runStore.patch({panel})`，也不开其他 task | 全文无 `runStore.patch`、无 `openTask` |

→ 结论：活动记录是**纯内循环视图**，唯一出口是「← 返回」/ `Esc` / 切页。

---

## 6 已接线 / 未接线 / 异常 / 待确认

### A 类：能力到不了（枚举/字段/端点存在，界面无控件）

| # | 事实 | 证据 | 影响 |
| --- | --- | --- | --- |
| **A1** | `RunKind` 有 **8** 类（`export`/`import`/`autosync`/`sync-apply`/`backup-schedule`/`restore`/`profile-switch`/`recovery`），`canCancel` / `canSkip` 都硬绑 `kind === 'import'` → **另外 7 类运行中的任务零操作按钮** | `src/core/run-registry.ts:27`；`src/ui/runs-view.ts:127`、`:132` | 长跑的「恢复快照 / 导出 / 切换档案」只能干等；`/runs/cancel` 对它们也只会回 409（`:397-412`） |
| **A2** | 409 文案 `runs.cancelUnsupported`（「这个任务类型不支持终止」）**永不出现** —— 按钮只在 `import` 出现，而 `import` 一定建了 cancel 通道（`runCancels.set` 只在 import.ts 内） | `src/routes/import.ts:397-412`、`:249-287`；`RunsCenter.tsx:167-174` | 一条死文案键；用户永远看不到这条「能力边界」解释 |
| **A3** | `runSummary().total` 算出来但**没有任何渲染点**（只用了 `running` / `awaiting`） | `runs-view.ts:152`；`RunsCenter.tsx:139`、`:240-241` | 死字段 |
| **A4** | 面板无刷新按钮：`load` 的唯一触发是挂载与 1.5s 轮询 | `RunsCenter.tsx:131-135` | 轮询卡住（宿主慢）时用户无手动恢复手段；`error` 态也只能等 |
| **A5** | 面板无任何指向「迁移历史」的链接 | 全文无 `openTask` / `runStore.patch` | 看到「已完成」卡片后想看持久审计，必须关面板 → 点另一个图标（2 步） |
| **A6** | 卡片类型标签走 `runs.kind.<kind>` 动态键，但 `env-*` 之外的 8 个 kind 是否**全部**有 zh/en 字典条目未逐个核对 | `RunsCenter.tsx:260` | 缺条目会在界面显示原始 key（`UNVERIFIED`：本台账未跑字典完整性检查） |
| **A7** | `LockCard` 的 `held` 分支只给描述、无按钮；「长时间等不到安全点」的出路只能靠 `runs.lock.heldDesc` 文案提示重启 DSH | `RunsCenter.tsx:446-448`、`:422-428` | 文案承担了唯一的操作指引 |

### B 类：注释与实现相反 / 死字段

| # | 事实 | 证据 |
| --- | --- | --- |
| **B1** | `RunsCenter` 头注释说「活动抽屉第三段」「运行中心是 task 面板的『进行中』视图」—— 但实际列表含**刚结束的** run（`scope=recent`，终态保留 30 分钟），不是纯「进行中」 | `RunsCenter.tsx:2`、`:14`；`src/routes/import.ts:389-391`；`run-registry.ts:101` |
| **B2** | 「活动记录」标题只在 `.runsSummaryTitle` 渲染一次，且带 `runs.retentionHint` 悬停说明；但 `TaskShell` 头部已经渲染过一次 `task.title.runs` → **页面上「活动记录」出现两次** | `RunsCenter.tsx:239`；`ConfigManagerSection.tsx:622` |

### C 类：设计边界（需用户点头才动）

| # | 事实 | 理由 |
| --- | --- | --- |
| **C1** | 活动（内存瞬时态）与迁移历史（持久审计）**刻意不合并** | `RunsCenter.tsx:10-12` 给出理由：混一页会出现「刷新后历史里少了一半」的认知撕裂 |
| **C2** | 决策框不复用 `ConfirmDialog` | 需要两个语义不同的处置 + 默认项跟随偏好（`:358-363`） |

### 待确认（UNVERIFIED）

| # | 问题 | 怎么验 |
| --- | --- | --- |
| U1 | `runs.kind.*` 8 个键在 zh/en 字典是否齐全 | 逐键 grep `src/client/locales/*.ts`；或跑字典完整性守卫 |
| U2 | 真机上 `summary.running > 0` 之外的活锁场景（`held` 但无任务）是否真的不显示 | 造一个 LOCKED 锁且无 run，看面板 |
| U3 | 宿主 5 分钟决策超时后，卡片是否从 `awaitingDecision` 掉回普通 running | 需真机等 5 分钟（或用假宿主） |
| U4 | 8 类 run 在真机上的出现频率（决定 A1 的严重度） | 跑一轮导出 / 恢复 / 切换档案，看 `/runs?scope=recent` |

### 复验口径

```powershell
# 1. 确认挂载点仍然唯一
Select-String -Path src/client/ConfigManagerSection.tsx -Pattern "activeTask.kind === 'runs'"
# 2. 确认 A1：canCancel / canSkip 仍然硬绑 import
Select-String -Path src/ui/runs-view.ts -Pattern "canCancel|canSkip"
# 3. 确认 A2：cancelUnsupported 文案的存在与零引用
Select-String -Path src -Pattern "runs.cancelUnsupported" -Recurse
```

---

## 7 必要的页面间流程

### 7.1 「活动」一词在界面上指三样东西（**命名冲突，最高优先级**）

| 界面位置 | 文案键 | 实际数据 | 证据 |
| --- | --- | --- | --- |
| 导航条右侧图标 | `overview.nav.activity` = 「活动」 | —— （按钮标签） | `ConfigManagerSection.tsx:557`；`locales/overview-control.ts:17` |
| 点开后面板标题 | `task.title.runs` = 「活动记录」 | `GET /runs?scope=recent` = **内存瞬时态**，终态保留 30 分钟 | `locales/sessions.ts:20`；`run-registry.ts:101` |
| 首页卡片 | `overview.activity.title` = 「最近活动」 | `historyApi.list({limit:100})` = **持久审计**（migration history） | `locales/overview.ts:64`；`src/client/home/HomePanel.tsx:66`、`:226` |

→ 用户说「活动」时，三处指向两套完全不同的数据源。**Mockup 必须统一或明确区分命名**（建议：面板叫「运行中」或「任务活动」，首页卡片保留「最近活动」并注明来自迁移历史）。

### 7.2 活动 → 历史（当前不存在，PROPOSED）

```text
[任务卡 · 已完成]  ──✗──  [迁移历史 · 同 runId 的审计条目]
```

- 现状：两条数据**没有共享键**可跳（`RunState.runId` 与 `StoredMigrationHistoryEntry` 无对应字段；历史条目有 `summary`/`sections`/`at`，无 runId）。
- 注释引用：`RunsCenter.tsx:10-12` 明确两者是不同东西。
- PROPOSED（需用户点头）：卡片尾给「在历史中查看」按钮 → 按 `kind` + 时间窗跳历史面板并预置过滤。**代价**：会打破「两个数据源不混」的既有定论，且过滤只能按 kind+时间近似，不能精确到条。

### 7.3 首页「最近活动」→ 完整历史（当前不存在，PROPOSED）

- 首页卡片消费的是 `historyApi.list({limit: 100})`（`HomePanel.tsx:66`、`:226`），渲染 `overviewActivity(..., 30)`（`:391`）。
- `ConfigManagerSection.tsx:679` 注释声称「首页的『迁移历史』按钮 = 本视图」→ **该按钮不存在**（`HomePanel.tsx` 全文无 `openTask('history')`，只有 `overview.activity.openMerge` 一条行内动作 `:634`）。
- PROPOSED：首页卡片标题行给「查看全部」→ `openTask('history')`。这是本轮 3 条跨页断链里**成本最低、收益最高**的一条。

### 7.4 状态栏 → 活动（已接）

| 从 | 条件 | 到 | 证据 |
| --- | --- | --- | --- |
| 底部状态栏 | `runningCount > 0` | `openTask('runs')` | `ConfigManagerSection.tsx:703-714` |

这是「关掉设置弹窗后还能回到正在跑的任务」的唯一入口（注释 `:701-702` 记录了修复前的死文本状态）。

### 7.5 返回路径

三条入口都记 `origin = 当前页`，所以「← 返回{page}」的目标随入口变：

| 从哪进 | 返回文案 | 返回到 |
| --- | --- | --- |
| 首页 | ← 返回首页 | home |
| 产物库 | ← 返回产物库 | library |
| 同步 | ← 返回同步 | sync |
| 环境 | ← 返回环境 | environment |
