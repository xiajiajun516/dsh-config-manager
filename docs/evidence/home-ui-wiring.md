# 首页接线台账（2026-12-07）

> 作用域：`src/client/home/**`（`HomePanel.tsx` / `BackupScheduleCard.tsx` / `BackupSectionsPicker.tsx`）+ 壳层对首页的装配（`src/client/ConfigManagerSection.tsx` 的 `case 'home'` 分支）+ 首页消费的 5 个只读端点与 1 个写端点。
> 目的：回答「首页上每一个能点的东西，点下去到底接了什么；哪些信息定义了却没显示；哪些说法与代码不一致」。后续所有页面 Mockup 以本台账为基准。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读；未运行 `npm test` / `npm run build`；**未在真机上逐个点击**（§9 给出复验口径）。
> 证据口径：每条带 `路径:行号` 或 `路径:行号-行号`；行号 = 2026-12-07 工作副本（`main`，快照 `refs/agent-checkpoints/20261207-213613-ckpt`）。**行号会随重排漂移，复验按符号名 grep 而不是按行号定位。**
> 落位理由：本台账与 `docs/evidence/sync-ui-wiring.md` 是同一类载体（接线台账），`AGENTS.md` 的口径是「证据与实测 → `docs/evidence/<域>.md`」，`docs/index.md` §2 规则 2 的 architecture 面向「这块代码怎么工作」，接线台账面向「已经接了什么、断在哪」，跟同步页那份保持一致。

---

## 0 结论

**首页 = 状态条 + 动作工具栏 + 最近活动表 三块 + 1 个设置弹窗；11 个可点项，11 个都有真实去处，0 个「点了没反应」。**

缺口集中在三处，全部是**信息层**而不是动作层：

| 类 | 数量 | 形态 |
| --- | --- | --- |
| A | 6 | 定义/算出来了但**没人消费**：5 个附注文案键永不可达（A1）+ 1 个模型入参是死字段（A2） |
| B | 1 | 冗余写入：同一动作连写两次 store，净结果正确（B1） |
| C | 4 | 注释与 `DESIGN.md` 的说法落后于代码（含一处「首页有 X 按钮」的假事实） |

**没有发现的**：首页不存在指向不存在的面板的跳转、不存在没有 handler 的按钮、不存在「读到失败却显示成未配置」的假状态（同步段有专门的三态）。空态、加载态、失败态都有独立实现。

---

## 1 页面结构（区块 / 层级）

一级是三个纵向区块 + 一个条件区块（首用空态**替换**活动表）+ 一个 Modal：

| # | 区块 | 内容 | 何时出现 | 证据 |
| --- | --- | --- | --- | --- |
| 0 | 读取失败横幅 | 红条 + 重试按钮；访问方式被拒时换黄条**且不给重试** | 5 个只读请求里有失败 | `src/client/home/HomePanel.tsx:433-453` |
| 1 | 状态条 `.statStrip` | 健康段 + 4 个指标段（备份文件 / 安全快照 / 定时备份 / 远程同步），每段是按钮 | 恒在 | `HomePanel.tsx:455-499` |
| 2 | 动作工具栏 `.toolRow` | 立即备份（主）/ 导出 ZIP / 导入 / 从其它 agent 导入 | 恒在 | `HomePanel.tsx:504-525` |
| 3a | 首用空态卡 | 三步 Stepper（创建备份 → 导出 ZIP → 新机器导入） | 备份与快照都为空 | `HomePanel.tsx:527-541` |
| 3b | 最近活动卡 | 四列表头（时间 / 动作 / 详情 / 结果）+ 列表内滚 + 每行复制按钮 | 非空态 | `HomePanel.tsx:548-628` |
| 4 | 定时备份设置 Modal | `BackupScheduleCard`（间隔 / 保留 / 自定义 cron / 位置小节） | 点状态条「定时备份」段 | `HomePanel.tsx:635-658` |

区块归属与 `DESIGN.md` 一致：`DESIGN.md:51` 把首页定义为「状态条 + 工具栏 + 最近活动表」，`DESIGN.md:1076-1078` 规定活动表吃掉剩余高度、列表自身内滚。**备份位置与配额卡不在首页**（`DESIGN.md:1077` 记的 2026-10-06 定案），代码里也确实没有（`HomePanel.tsx:11-13` 注释 + 全文无该卡）。

外壳层的公共框架（不属于首页实现，但决定了首页周围有什么）：一级导航 4 页 `NAV_ITEMS`（`ConfigManagerSection.tsx:79-84`，与 `run-store.ts:85` 的 `PanelId` 同值域）、右上 4 个图标动作（`ConfigManagerSection.tsx:549-572`）、底部状态栏（`ConfigManagerSection.tsx:699-719`）。

---

## 2 入口 → handler → 落点 → 端点

### 2.1 状态条（5 个可点项 + 1 个纯展示）

| 控件 | 点了做什么 | 落点 | 证据 |
| --- | --- | --- | --- |
| 健康段（有恢复事项） | `navRecovery()` → 环境页 + 维护与诊断子视图 | `panel:'environment'` + `profiles.subView:'maintenance'` | `HomePanel.tsx:356-358`、`:468-471`；与命令 `recovery.open` 同落点（`ConfigManagerSection.tsx:443`） |
| 健康段（自动同步失败） | 壳层 `runStore.patch({panel:'sync'})` | 同步页 | `HomePanel.tsx:471` |
| 健康段（待裁决冲突） | `navMerge()` → 同步页 + 拉起合并裁决 | `panel:'sync'` + 一次性信号 | `HomePanel.tsx:368-371`（信号见 `src/client/sync/merge-request.ts`） |
| 健康段（无 action） | 纯展示 `span`，不可点 | — | `HomePanel.tsx:478-482` |
| 备份文件段 | 产物库 + 预置来源筛选 `backup-file` | `panel:'library'` + `library.sourceFilter` | `HomePanel.tsx:125-131`、`:346-349`；筛选真被列表消费（`src/client/library/LibraryPanel.tsx:160`） |
| 安全快照段 | 产物库 + 筛选 `snapshot` | 同上 | 同上 |
| 定时备份段 | **不跳页**，开本页 Modal | `setScheduleOpen(true)` | `HomePanel.tsx:340`；定案见 `DESIGN.md:1085` |
| 远程同步段 | 有 `pendingMerge` 时先 `navMerge()`，否则去同步页 | `panel:'sync'` | `HomePanel.tsx:341-345` |

### 2.2 动作工具栏（4 个按钮）

| 按钮 | 点了做什么 | 端点 / 结果 | 证据 |
| --- | --- | --- | --- |
| 立即备份（primary） | `runBackupNow()`：在途防重 → 写操作 → 按 `run.status` 分档 Toast → 重载页面数据 | `POST /api/dsh-config-manager/backup-schedule/run` | `HomePanel.tsx:285-304`；`api.runBackupNow` `src/client/api.ts:853`；路由 `src/routes/backup.ts:276` |
| 导出 ZIP | `openExportTask()` → 开导出流程面板（不切页） | `runStore.patch({task:{kind:'export',origin:'home'}})` | `HomePanel.tsx:333-335`；`ConfigManagerSection.tsx:630` 渲染 `ExportView` |
| 导入 | `openImportTask()` → 开导入面板 | `task.kind='import'` | `HomePanel.tsx:313-315`；`ConfigManagerSection.tsx:660-663` |
| 从其它 agent 导入 | `openForeignImportTask()` → 导入面板**直达来源选择** | `task.kind='import'` + `payload.foreign=true` → `ForeignImportView` | `HomePanel.tsx:324-327`、`:520-524`；壳层注入 `ConfigManagerSection.tsx:467`；分派 `ConfigManagerSection.tsx:640-658`；入参判定 `ConfigManagerSection.tsx:794`；文案键在 `src/client/locales/foreign.ts:12` |

### 2.3 最近活动表（每个数据行 1 个可点项 + 1 个按钮）

| 控件 | 点了做什么 | 证据 |
| --- | --- | --- |
| 待裁决行（`result='pending'` 且 `kind='autosync'`） | 整行是 `<button>`，`onClick={navMerge}` → 同步页 + 拉起裁决 | 建模 `src/ui/overview-view.ts:343-370`（`jumpTo:'sync'` 只在此条件置上）；渲染 `HomePanel.tsx:612-623` |
| 其余行 | 纯信息 `<div>`，不可点（不伪造交互） | `HomePanel.tsx:624` |
| 每行复制按钮 | `CopyButton` 复制**未截断**的摘要（`item.summary`），不是渲染用的中段省略文本 | `HomePanel.tsx:607`（`text={item.summary}`） |

### 2.4 设置弹窗内的入口

`BackupScheduleCard` 自带保存、立即跑一次、分区选择（`BackupSectionsPicker.tsx:1-2` 明示复用外层 Modal 不叠第二层遮罩）。执行备份成功后回调 `onBackupDone` → **关弹窗 + 重载首页数据**（`HomePanel.tsx:651-656`）。

---

## 3 状态变化（谁在什么时候变）

| 状态 | 触发 | 表现 | 证据 |
| --- | --- | --- | --- |
| 首屏骨架 | `loading`，只等 3 个快请求（备份文件 / 快照 / 定时备份） | 指标值位置换成骨架条，段宽度不变 | `HomePanel.tsx:203-222`、`:493-496` |
| 活动卡加载 | `historyState='loading'` | 16 行骨架（与真实行同 grid / 行高 / 分隔线），列头照常显示；**不写「暂无记录」** | `HomePanel.tsx:557-575` |
| 活动卡失败 | `historyState='failed'` | 文案「活动记录读取失败（这不是「没有记录」）」 | `HomePanel.tsx:577`；键 `src/client/locales/overview.ts:63` |
| 同步段加载 / 失败 | `syncState` | 加载：骨架；失败：值 `—` + 附注「读取超时」，**绝不显示「未配置」** | `HomePanel.tsx:408-410`、`:415`；键 `overview.ts:36` |
| 同步请求超时 | 30 s 上限 | 读完即算失败，不参与首屏骨架 | `HomePanel.tsx:63`、`:246-259` |
| 健康态 | `overviewHealth()` 7 级优先级（恢复 → 无备份 → 定时失败 → 自动同步失败 → 待裁决 → 自动备份关 → ok） | 点是绿/黄/红 + `data-tone` | `src/ui/overview-view.ts:282-304`；渲染 `HomePanel.tsx:455`、`:474-481` |
| 首用空态 | 备份与快照**都**加载完且都为空 | 活动表整块被三步卡替换（活动表不渲染） | `overview-view.ts:373-376`；`HomePanel.tsx:527-541` |
| 备份在途 | `useFlight('home.backup')`（跨挂载保留） | 按钮 loading 且不可点，切页回来仍是进行中 | `HomePanel.tsx:186`、`:286-287`；`src/client/in-flight.ts` |
| 备份结果分档 | `backupRunOutcome(run)` | ok → Toast 成功；skipped → 按 8 种原因各自文案；failed → `redact()` 后报错 | `HomePanel.tsx:288-297`、`:75-84`；键 `overview.ts:42-54` |
| 读取失败横幅 | `loadError` | 普通失败：红条 + 重试；访问方式被拒：黄条 + 页面地址 + 改法，**不给重试** | `HomePanel.tsx:177-201`、`:433-453`；键 `overview.ts:65-69` |
| 相对时间 | `relTime()` 超 7 天回退绝对日期 | 列表与附注共用 | `overview-view.ts:121-132`；`HomePanel.tsx:134-141` |

---

## 4 未接线 / 缺失 / 交互异常

### A1（实证，**最值得先定**）指标段附注：5 个文案键在首页永不可达

模型层为 4 个段都算出了 `metaKey` + `metaParams`（`overview-view.ts:169-257`），`renderMetaShort()` 也实现了**全部 11 个** key（`HomePanel.tsx:666-686`）。但组件只在两种情况下调它（`HomePanel.tsx:401-405`）：

1. 告警类 4 个 key：`meta.scheduleFail` / `meta.autosyncFail` / `meta.autosyncFailCount` / `meta.autosyncPending`；
2. `key === 'backups'` 且带时间。

于是下面 5 个 key **在首页永远不会渲染**（字典里有、函数里实现了、没有调用路径）：

| 永不显示的键 | 文案 | 字典位置 | 模型何时产出它 |
| --- | --- | --- | --- |
| `overview.meta.scheduleOn` | 已开启 · 上次 {time} | `src/client/locales/overview.ts:28` | 定时备份开启且上次成功/未跑过之外的情形 `overview-view.ts:210-216` |
| `overview.meta.scheduleOff` | 未开启（建议开启自动保护） | `overview.ts:29` | 定时备份关闭 `overview-view.ts:210-212` |
| `overview.meta.syncOn` | 已配置 · 上次 {time} | `overview.ts:31` | 同步已配置且无故障无待裁决 `overview-view.ts:244-246` |
| `overview.meta.syncOff` | 未配置 | `overview.ts:32` | 同步未配置 `overview-view.ts:238-239` |
| `overview.meta.never` | 从未运行 | `overview.ts:37` | 状态开着但没跑过 `overview-view.ts:216`、`:246` |

用户可见后果：状态条读作「定时备份 开启」「远程同步 开启」，**看不到「上次什么时候跑的」**；关闭态也看不到「建议开启自动保护」这句唯一的引导。而失败态反而能显示附注 —— 成功/关闭态缺、失败态有，语义不对称。

**这是缺陷还是有意收敛，UNVERIFIED**：`DESIGN.md:1083-1086` 只规定了指标段「跳哪儿」，没规定附注该不该显示；`src/ui/overview-view.test.ts:112`、`:131` 只断言模型产出了 `meta.scheduleOn` / `meta.syncOn`，没有任何测试钉子钉「UI 必须渲染它」。按「模型算了却没人用」的形状看更像漏接；按「为了段宽只留告警」看又像是刻意。**改之前需要一次裁决。**

### A2（实证，小）`OverviewInputs.runningCount` 是死字段

`HomePanel.tsx:386` 恒传 `runningCount: 0`；`overview-view.ts:74` 声明了它，但 `buildOverviewMetrics` / `overviewHealth` / `overviewActivity` / `overviewEmptyState` **四个纯函数没有一个读它**（`overview-view.ts:169-257`、`:282-304`、`:343-370`、`:373-376` 内均无引用）。做「进行中任务数」的指标段时可直接删掉这个入参，或补上真正的消费点。

### B1（实证，无害）「从其它 agent 导入」连写两次 store

`HomePanel.tsx:325-326` 先 `patch({task:{kind:'import',origin:'home'}})`，紧接着调用壳层注入的 `openForeignImport`（`ConfigManagerSection.tsx:467`），后者是 `openTask('import', {foreign:true})` → 又 `patch({panel:'home', task:{kind:'import', origin:'home', payload:{foreign:true}}})`（`ConfigManagerSection.tsx:317-320`）。第二次写入完整覆盖第一次，**净结果正确**（`payload.foreign` 在），只是多一次 store 通知。同一事件内两次 patch 走 React 批处理，未观察到可见闪动 —— 但这是「靠框架副作用保证正确」的写法，删掉第一行即可。

### C：文档 / 注释漂移（4 处，全部与代码冲突，以代码为准）

| 位置 | 说法 | 代码事实 |
| --- | --- | --- |
| `src/client/home/HomePanel.tsx:5-6` | 状态行右端有「**[立即备份]**」 | 立即备份在**动作工具栏最左**；注释自己在 `:501-503` 解释了这次搬家，头注释没跟着改 |
| `src/client/home/HomePanel.tsx:8` | 工具栏 = 立即备份 / **手动导出** / 导入 / 从其它 agent 导入 / **一键同步** | 工具栏只有 4 项且写「导出 ZIP」；**首页没有任何同步动作按钮**，`一键同步` 在同步页（`src/client/sync/SyncPanel.tsx:1032`）；「一键同步」字样全仓 113 处，首页 0 处消费 |
| `src/client/ConfigManagerSection.tsx:679` | 「首页的**『迁移历史』按钮** = 本视图」 | 首页没有迁移历史按钮；历史面板只有两个入口：右上 `HistoryIcon`（`ConfigManagerSection.tsx:561-566`）与命令 `history.open`（`:440`） |
| `DESIGN.md:1076` | 动作工具栏 = 主操作 + **活动入口右对齐** | 工具栏无活动入口（`HomePanel.tsx:504-525`）；活动中心入口是右上 `ActivityIcon`（`ConfigManagerSection.tsx:555-560`）与状态栏（`:703-714`） |

### 明确不是缺陷（已定案，别当 bug 改回去）

| 现象 | 定案依据 |
| --- | --- |
| 首页没有「一键同步 / 立即同步」按钮 | `DESIGN.md:1510-1511`：三处都能进远程同步时删掉工具栏那颗；实际保留的是状态条指标段 |
| 首页不请求 `export-preview`（分区构成） | `HomePanel.tsx:262-272`：它是最慢一步（真机 12~30 s），唯一消费者「分区构成卡」已移出首页 |
| 同步状态不参与首屏骨架、独立 30 s 超时 | `HomePanel.tsx:240-259`；被 `tests/home-load-availability.test.ts` 的 `L-01`（`:23`）、`L-02`（`:45`）钉住 |
| 空态时最近活动表整块不渲染 | `HomePanel.tsx:527-541`（空态给三步引导而不是空表格）。**注意**：`DESIGN.md:1076-1077` 说「首页最后一个数据块」时没写这个例外 |
| SAFE MODE 横幅不在首页 | 壳层统一承担（`ConfigManagerSection.tsx:576-591`）；首页头注释 `HomePanel.tsx:15` 已声明 |

---

## 5 数据请求与骨架纪律

首页挂载后共发 **5 个只读请求 + 0 个写请求**（写只在用户点「立即备份」/弹窗保存时发生）：

| 请求 | 客户端方法 | 端点 | 参与的骨架 | 证据 |
| --- | --- | --- | --- | --- |
| 备份文件列表 | `api.listBackupFiles()` | `GET /api/dsh-config-manager/backup-files` | 是（3 个快请求之一） | `HomePanel.tsx:220`；`api.ts:860`；`src/routes/backup.ts:289` |
| 安全快照 | `api.snapshots()` | `GET /api/dsh-config-manager/snapshots` | 是 | `HomePanel.tsx:221`；`api.ts:724`；`src/routes/snapshots.ts:36` |
| 定时备份状态 | `api.backupSchedule()` | `GET /api/dsh-config-manager/backup-schedule` | 是 | `HomePanel.tsx:222`；`api.ts:837`；`src/routes/backup.ts:255` |
| 迁移历史（最近 100 条） | `historyApi.list({limit:100})` | `GET /api/dsh-config-manager/history` | **否**（独立三态） | `HomePanel.tsx:66`、`:226`；`src/routes/history.ts:53` |
| 同步状态 | `syncApi.status({timeoutMs:30000, workDirDetail:false})` | `GET /api/dsh-config-manager/sync/status` | **否**（独立三态） | `HomePanel.tsx:63`、`:246`；`src/routes/sync.ts:324` |

骨架纪律的源码守卫：`tests/home-load-availability.test.ts`（`L-01` 禁把同步状态塞回快请求桶、`L-02` 钉同步段三态、`L-03` 钉服务端总预算、`L-04` 钉 `workDirDetail` 四层贯通）、`tests/skeleton-guard.test.ts:21`。

---

## 6 与 `DESIGN.md` 的对照

| `DESIGN.md` 规定 | 代码 | 判定 |
| --- | --- | --- |
| 首页 = 状态条 + 工具栏 + 最近活动表（`:51`） | 三块齐全 + 首用空态替换活动表 | 一致 |
| 活动表吃满剩余高度、列表内滚（`:1076-1078`、`:1087-1088`） | `activityCardFill` + `.activityRows` | 一致 |
| 备份位置与配额不在首页（`:1077`） | 首页无该卡 | 一致 |
| 指标段精确跳转四条（`:1083-1085`） | 四条全对 | 一致 |
| 健康段仅恢复事项时才是按钮（`:1086`） | 代码里**还有两种可点态**：自动同步失败、待裁决冲突（`HomePanel.tsx:456-476`） | **不一致，以代码为准**（`DESIGN.md:1086` 落后于 P2 之后的实现） |
| 工具栏含活动入口（`:1076`） | 无 | **不一致，以代码为准**（见 §4 C） |

---

## 7 设计台：共享 CSS 跨目录实测结论（阶段二前置）

背景：阶段二要在**独立设计目录**里画首页，但要求「复用不复制」同步页的 `sync-ui.css` / `dsh-shell.css`。设计台把**每个设计目录当独立根**对外提供文件，因此先做了三轮实测（探针屏 `_probe-*.html`，测完删除）。

| 走法 | 结果 | 证据 |
| --- | --- | --- |
| 同目录 `<link href="x.css">` | **可用**（红字加粗样式生效） | `check_design` 无「文件没载出来」；截图确认渲染 |
| `../sync-page/sync-ui.css` 相对越级 | **不可用**：两个样式表都载不出来，页面全裸 | `check_design` 报「样式表 sync-page/dsh-shell.css 载不出来」「…sync-ui.css 载不出来」；截图按钮无样式 |
| 目录 junction `_shared` → `sync-page`（零复制） | **不可用**：同样报载不出来 | `check_design` 报「样式表 _shared/*.css 载不出来」 |
| `file:///D:/…/sync-page/sync-ui.css` 绝对引用 | **假通过**：`check_design` 不报错，但截图里样式**完全没生效** | 只看工具结论会误判；必须 `look_design` 对图 |

推论（实证）：**设计台不服务设计目录之外的任何文件**，也不跟随 junction；`check_design` 只校验相对路径，`file://` 的失效它看不见。

**结论：把共享样式提到 `.tmp/design/shared/` 解决不了问题** —— 对 `sync-page` 也是越级目录，同样载不出来。唯一可行形态是「设计目录内自有实体 CSS 文件」。

**采用的解法（已实测通过）**：`home-page/build-pages.mjs` 在每次生成时把 `../sync-page/sync-ui.css`、`../sync-page/dsh-shell.css` **读进来原样写成本地文件**（带生成头注释），页面一律引 `sync-ui.css` / `dsh-shell.css` 这两个本地名。于是：

- 共享样式的**唯一源仍是同步页设计目录**，不手写第二份、不会各自漂移；
- 改同步页样式 → 在 `home-page` 跑一次 `node build-pages.mjs` 即同步；
- 产物是生成物（文件头写明「勿手改」），属「生成」而非「复制」；
- **不改同步页任何文件**（13 屏的 `<link>`、`build-pages.mjs`、`_shell.html` 全不动），不需要额外报批；
- 实测：`_probe-generated.html` 生成后 `check_design` 0 问题，`look_design` 里主按钮是黑底、描边按钮是细边，外壳侧栏「备份与迁移」与同步图标都正常 —— 与同步页同一套观感。

外壳复用同理：`home-page/build-pages.mjs` 直接读 `../sync-page/_shell.html`，只替换 `title`、入口图标/标签、槽位内容，不复制外壳。

---

## 8 阶段二设计目录方案（本轮不画，只定形）

| 项 | 定案 |
| --- | --- |
| 目录 | `.tmp/design/home-page/`（独立，`sync-page` 保留原 13 屏与 60 页预算） |
| 生成源 | `home-page/build-pages.mjs`（骨架已建：读 `_shell.html` + 生成两份共享 CSS + 逐页写 HTML，页对象支持 `title` / `states` / `style` / `body`） |
| 画幅 | 与同步页一致：DSH 设置分区外壳，槽位 **564 × 690**，一屏放下 |
| 屏数 | **1 屏 8 状态**（与同步页同规格：一屏内用 `data-state` 分流，不拆屏） |
| 状态 | 默认（有备份有活动）/ 首用空态 / 加载骨架 / 读取失败 / 访问方式被拒 / 同步读取超时 / 待裁决冲突 / 定时备份弹窗 |
| 断言 | 每个状态 `check_design` 0 问题、一屏放下；`look_design` 逐屏对图 |

状态清单直接对着本台账的 §1–§3 取，每个状态都能指到代码：空态 `overview-view.ts:373-376`、骨架 `HomePanel.tsx:567-575`、失败 `:447-452`、访问方式 `:437-445`、同步超时 `:408-410`、待裁决 `overview-view.ts:297-299` + `:368`、弹窗 `:635-658`。**A1 附注缺失在 Mockup 里先按「显示附注」画，等裁决**（画出来用户才看得出要不要）。

---

## 9 复验口径

```bash
# 代码事实（本文所有 file:line 都可这样复核；行号漂移时按符号名）
node --test tests/home-load-availability.test.ts tests/skeleton-guard.test.ts
# 文档守卫（新增本文件后必须绿）
npm run check:docs
# 全量
npm run check:all
```

真机复验（本轮未做，属 `NOT VERIFIED`）：在 DSH 设置里打开「备份与迁移 › 首页」，逐项点 §2 的 11 个可点项，核对落点；把宿主 `/sync/status` 打成超时，确认指标段显示「—· 读取超时」而不是「未配置」。

改这份文档时：**它只描述现状**。「应该怎么改」写 `docs/plans/`；「为什么这么定」写回 `DESIGN.md` 或对应域的 `docs/evidence/`；本文件只更新「现在接成什么样」。
