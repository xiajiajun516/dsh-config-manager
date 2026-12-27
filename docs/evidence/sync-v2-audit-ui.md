# Sync 2.0 界面审计（WS-0b · 只读）

> 定位：规则与事故的实测证据存档 ｜ 真源：对应复现脚本与单测 ｜ 最后核对：2026-12-27
>
> 作用域：`src/client/sync/**`（29 个实现文件 + 测试）、`src/client/common/**`（同步用到的原语）、`src/ui/` 中同步相关纯函数、`src/routes/sync.ts` 的 25 条端点、`DESIGN.md`、`src/client/config-manager.module.css` 中同步相关类。本文件是本次审计**唯一写入**的产物。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读，未整读任何 >400 行文件；未运行 `npm test` / `npm run build`；未改任何源码；未动 git 索引/历史（含未执行 `git-checkpoint`）。
> 证据口径：每条结论带 `路径:行号`，行号 = 本次审计读取的工作副本行号（工作区有他人在飞改动，若后续重排需按符号名复核）。
> 未确证项一律写「未确证」并给出「要看到什么才能确证」，汇总在 §7。
> 引用计划：`docs/plans/2026-12-02-sync-2-rearchitecture/implementation_plan.md`（下称「计划」），编号沿用其 §6.x / §10 / §11.1。

---

## 0 读法（给 Wave 2 界面工程师 / WS-G 路由工程师）

| 你负责 | 先读 | 为什么 |
| --- | --- | --- |
| F 界面（十项 / 双模式 / Toast） | §1 全节、§2、§4、§5.1 | 十项里 4 项「无」、4 项「半」、2 项「有」；「半」的共同形态是**数据有、视图没有**或**视图有、数据没有**，不是纯样式问题 |
| F 界面（新页面/新卡片落点） | §4.1、§4.2 | 只有一份 CSS 文件、四页 id、四档字号、页内不许第二套导航；写成别的形状会被守卫判红 |
| G 路由（数据面） | §3 | Dashboard / 进度 / 设备 / 差异 / 历史恢复 五类数据现在**没有端点**，逐条列在 §3.3 |
| E/A（阶段与队列） | §1.1 第 3 行、§3.2、§5.2（R2） | 界面能显示的唯一进度来源是 `SyncPhase` + `SyncTask.progress`；现在页面上的进度是**本地 useState 推的**（`SyncPanel.tsx:344`） |
| 队长 | §7 | 有 3 条需裁决：任务书「高级菜单 7 项」清单不在仓库内、「双模式」与 `DESIGN.md:1040` 冲突、`sync-view.ts` 未进体量棘轮 |

---

## 1 现有同步 UI 能力矩阵

### 1.1 页面骨架现状（先看清画布）

同步页的结构只有一条竖线，**没有任何页级汇总区**：

| 区块 | 渲染点 | 内容 |
| --- | --- | --- |
| 页标题 | `src/client/sync/SyncPanel.tsx:1346` | `<SectionTitle title={t('section.label')} tooltip={t('section.description')} />` |
| 首屏骨架 | `src/client/sync/SyncPanel.tsx:1342` + `src/client/sync/SyncChannelSection.tsx:16-23` | `syncChannelSkeletonPlan` 非 null 时只铺骨架，与真实内容二选一 |
| 通道卡列表 | `src/client/sync/SyncPanel.tsx:1363-1369` | `SYNC_CHANNEL_ORDER` 过滤后逐通道渲染 + 末尾 `<AddChannelCard>`（未配置通道） |
| 工作副本卡 | `src/client/sync/SyncPanel.tsx:1333` | `WorkDirCard`，仅 git 通道且远端就绪 |
| 历史日志表 | `src/client/sync/SyncPanel.tsx:1441` | `<SyncLogList api t sectionName />` |
| 3 个弹窗 | `SyncPanel.tsx:1370`（通道配置）、`:1389`（清除确认）、`:1404`（同步内容/设置） | Modal |
| 2 个结果弹窗 | `SyncPanel.tsx:1443-1486`（推送预览）、`:1487-1521`（推送报告） | Modal |

- 卡片即唯一信息容器：`SyncChannelEntryCard` 三段式 —— 头部摘要 `:106-112`、状态徽章行 `.statRow` `:115-142`、事实栅格 `.factGrid` `:188-192`，再接动作行 `:198-207` / `:211-228`。
- 卡片杆件展开后才出现内容区：`SyncPanel.tsx:1237` `<Collapse open={ready && isChannelExpanded(channel)} id={channelContentId(channel)} className={css.syncChannelBody}>`，展开状态是本地 `useState`（`:1207-1213`，默认展开活跃通道）。
- 内容区结构：分区摘要行 `:1244-1256` → 提示 Banner `:1257-1258` → 双按钮动作行 `:1263-1278` → 进度条 `:1280` → 快照下拉 `:1283-1326`。

### 1.2 十项逐项判定

| # | 能力项 | 判定 | 现在长什么样（组件 + 渲染点） | 缺什么 |
| --- | --- | --- | --- | --- |
| 1 | Dashboard（全局/本地/远程状态、最后同步、当前版本、待同步数、上传/下载/冲突数、活跃设备、多 Provider 状态） | **无** | 全部状态都碎在**每张通道卡内部**：`SyncChannelEntryCard.tsx:115-142` 每通道若干徽章（已配置/令牌已存/密码已存/工作副本状态/自动同步；自动同步视角由 `channelAutosyncBadgeView` 在 `:67` 算好，`:142` 渲染），`:106-112` 才有一个时间戳；页级只有标题（`SyncPanel.tsx:1346`） | 页级没有任何汇总块；`SyncStatusResponse`（`src/client/sync/sync-api.ts:94-156`）里**根本没有**上传/下载/冲突计数、设备表、版本号字段。要出 Dashboard 必须先有数据面（§3.3） |
| 2 | 本地 vs 远程**文件级**差异视图 | **无** | `api.pull()`（`sync-api.ts:1053`）没有任何 UI 调用方；`api.download()`（`:1063`）/`api.deleteSnapshot()`（`:1073`）/`api.applyMerge()`（`:1223`）同样零 UI 调用方（grep `api\.(pull\|download\|deleteSnapshot\|applyMerge)` 在 `src/client/sync/**` 仅命中测试） | 差异渲染原语存在但没接进来：`src/client/common/DiffTable.tsx:66` 只被 `src/client/library/RestorePlanView.tsx:129` 与 `src/client/recovery/RollbackDiffPane.tsx:73` 使用。且 2026-11-30 同步侧**主动删掉了**差异渲染点（`src/client/common/plan-text-redaction.test.ts:211-214`） |
| 3 | 真实进度面板（任务/阶段/当前文件/已处理总数/速度/ETA/实时日志） | **无** | 只有一个不确定进度条：`src/client/sync/SyncActivityBar.tsx:22-26`，文案二选一 `syncflow.checkingRemote` / `syncflow.syncing`（`:26`）。阶段来自**本地状态** `SyncPanel.tsx:344` `useState<'preview' \| 'sync' \| null>`，由 `:1076` 的 busy 注释推着走 | 没有任务 id、阶段枚举、当前文件、done/total、速度、ETA；没有 `/sync` 进度端点（§3.2）。计划 §11 R2（`:336`）明确「禁止 UI 自算进度」——现存的 `syncPhase` 就是自算 |
| 4 | 冲突中心（三方差异 / 字段级 / 行级 / 保留双方 / 处理前留安全副本） | **半** | 有**裁决**能力，无**查看**能力：`src/client/sync/SyncConfirmView.tsx:323` `.conflictList`，`:336-377` 按分区分组（danger/unknown 分组标题 `:140-141`），`:381-396` 逐项复选框 + 类型 + 严重度 + 描述（`redact(it.description)` `:396`），`:306-315` 批量「全部保留当前/全部使用远端」 | ① 三方差异无渲染：`conflict.detail`（`sync-api.ts:467-483` 的 `detail`）与 `conflict.diff`（`:486-493`）的渲染点在 2026-11-30 被删除，并被测试钉死不可回归（`sync-confirm-view.test.ts:111` 断言视图不得含 `conflictDetail`）；② 「保留双方」没有语义：`SyncItemAdoption`（`sync-api.ts:513-519`）只有 `useRemote`/`keepLocal`；③ 安全副本只有一个**回滚开关**（`SyncConfirmView.tsx:424`）与事后回滚（`:220` `api.rollback`），不是「处理前自动留副本」的可见承诺 |
| 5 | 同步历史页 | **半** | 只读两列表：`src/client/sync/SyncLogList.tsx:110-129`（时间列 104px + 明细列），行组件 `OperationRow` `:135-154`、`AutosyncRow` `:160-231`（含 `<details>` 二级明细 `:188-227`）；顶部统计徽章 `:104-109`；投影全在 `src/client/sync/history-model.ts` | 无「恢复到某版本」、无下载/删除快照入口（`api.download`/`deleteSnapshot` 零调用方）；`/sync/history` 响应只有 `{entries}`（`src/routes/sync.ts:747-802`），不支持按快照恢复。注意：**没有 `SyncHistoryView` 组件**，全仓只有 `src/client/sync/SyncHistoryView.test.ts`（1336 B），它测的是 `history-model` 的纯函数 |
| 6 | 设备管理 | **无** | 设备信息只有一处露面：快照下拉选项文案里带 `deviceLabel`（`SyncPanel.tsx:1298-1304`），来源 `SyncSnapshotLite.deviceName?`/`deviceId?`（`sync-api.ts:430-432`，老快照缺字段，注释要求 UI 不得渲染 undefined） | 无设备列表、无「本机是哪台」、无按设备过滤/清理；`deviceLabelsById`（`src/client/sync/remote-device-view.ts:15`）只有测试调用方；状态面没有设备字段（`sync-api.ts:94-156`） |
| 7 | 远程存储管理（增删 / 测凭证 / 同步组 / 主备 / 独立状态 / 重试 / 暂停恢复） | **半** | 有：添加通道 `AddChannelCard`（`SyncPanel.tsx:1368`）、通道配置 `ChannelConfigDialog`（`:1370`）、凭证校验 `SyncProbeRow`（`presentation: 'card' \| 'action' \| 'icon'`，`SyncProbeRow.tsx:34-48`；页面里以 icon 形态挂在动作行 `:1316`）、清除通道 `ChannelClearConfirmDialog`（`:1389`）、git 工作副本三条修复（relink/adopt/reclone，`WorkDirCard.tsx:116-131`）、未落地分区重试（`SyncChannelEntryCard.tsx:149-159` `onRetryUnlanded`） | 无「同步组」概念、无主备切换、无 per-provider 独立启停与暂停恢复；每条通道状态是**同一份 status 的切片**（`SyncStatusResponse.transport` `:126` / `lastTransport` `:128` / `autosyncByChannel` `:142` / `syncSelectionByChannel` `:136`），没有「组」这一层 |
| 8 | 快速操作中心（立即同步 / 暂停 / 恢复 + 高级菜单 7 项） | **半** | 动作散落在卡片里，没有中心：一键同步 + 推送（`SyncPanel.tsx:1263-1278`，等分双按钮 `data-split`，主/次由 `pickSyncPrimary` 决定）、刷新快照（`:1311-1314` 图标按钮）、测试连接（`:1316`）、通道设置（`:1253`）、清除通道（`SyncChannelEntryCard.tsx:207`）、自动同步开关（`AutosyncCard.tsx:147-151`）、取消当前应用（`SyncConfirmView.tsx:211` `api.cancel`） | 无「暂停/恢复同步」；无高级菜单容器；任务书那份「7 项」清单**不在仓库内**（`docs/` 全域 grep `高级菜单\|高级模式\|普通模式` 仅命中两条历史存档：`docs/archive/2026-10-info-hint-migration.md:52`、`docs/archive/2026-11-28-sync-attachments.md:56`）→ 见 §7 待裁决 |
| 9 | 双模式（普通 / 高级） | **无（已被设计移除）** | 类型还在：`export type SyncMode = 'default' \| 'advanced'`（`src/client/sync/sync-view.ts:65`），落盘恒为 `'advanced'`（`sync-view.ts:430-431`，注释 `:364-367`），持久化在 `src/client/run-store.ts:934`（byChannel）与 legacy 迁移 `:1563-1569`；服务端归一 `src/routes/sync.ts:1307` | 界面上**没有任何切换控件**：`DESIGN.md:1040` 写明「`.tabRow` — 当前无调用点：同步页的「默认 / 高级」模式分段已移除（分区恒由用户手动勾选）」；`mode.hint` 仍留在字典（`docs/archive/2026-10-info-hint-migration.md:52`） |
| 10 | Toast | **有** | 统一宿主：`src/client/ConfigManagerSection.tsx:747` `<ToastViewport t={t} />`；实现 `src/client/common/ToastViewport.tsx:46`，队列上限 `MAX_VISIBLE = 4`（`src/client/common/toast-store.ts:55`）、默认时长 `:47`；同步侧用法：`SyncPanel.tsx:1164-1189`（自动同步改设置的 ok/error）、`SyncConfirmView.tsx:197-234`（导入/回滚部分与完成）；探测 `action` 形态也走 toast（`SyncProbeRow.tsx:17-18` 注释） | 无缺口，但注意 `DESIGN.md` §9 的反模式：一次性成功只许 `toast.ok`，不许再挂持久 Banner |

### 1.3 一段话结论（只陈述现状，不给改法）

现有同步 UI 是「**四张通道卡 + 一张日志表**」的形状：能力集中在**单通道的配置、自检、推送、应用**这条主链上，且每一步都能看到结果（预览卡、报告卡、确认向导、日志）；但**跨通道/跨设备/跨时间的视图全部缺失** —— 没有 Dashboard、没有文件级差异、没有真实进度、没有设备维度、没有历史恢复，冲突只能「裁决」不能「看清」，双模式已被设计移除。因此 Wave 2 的十项里，真正需要「新建视图」的是 1/2/3/6（Dashboard、差异、进度、设备），4/5/7/8 是「在已有骨架上补维度」，9 是「要不要恢复」的裁决项，10 已具备。

---

## 2 可复用清单

### 2.1 直接复用（不改签名，直接摆进 v2 视图）

| 件 | 签名 / 位置 | 用途 | 复用注意 |
| --- | --- | --- | --- |
| `Card` / `SectionTitle` / `Badge` / `Banner` / `Button` / `IconButton` / `Checkbox` / `Switch` / `Segmented` / `Stepper` / `Field` / `Empty` / `Chip` / `StatusDot` / `Spinner` | `src/client/common/ui.tsx`：`Button :46`、`IconButton :115`、`Badge :213`、`Banner :258`、`Card :272`、`Field :350`、`SectionTitle :384`、`Empty :408`、`Checkbox :427`、`Switch :473`、`Segmented :522`、`Stepper :563`、`StatusDot :181`、`Chip :244`、`Spinner :308` | v2 全部卡片/行/工具栏 | 原语已覆盖「按钮三变体 primary/ghost/danger」，禁自造按钮（AGENTS UI 段） |
| `Icon` / `ExpandChevron` / `CopyStateIcon` | `src/client/common/Icon.tsx:109 / :183 / :219` | 图标与折叠箭头 | 唯一允许的图标入口；形变只这两个 |
| `Modal` | `src/client/common/Modal.tsx:87` | 单次决策 + 报告 | 只在「单次决策」用；多步向导必须 TaskShell |
| `TaskShell` | `src/client/task/TaskShell.tsx:43` | 多步向导/只读浏览容器 | `SyncMergeTask.tsx:2-11` 记录了从 Modal 迁到它的原因（三层嵌套滚动） |
| `Collapse` / `ViewSwitch` | `src/client/common/Motion.tsx:59 / :41` | 展开区、视图切换 | 动效令牌在 body（`--cm-motion-*`） |
| `Skeleton` / `SkeletonList` / `SkeletonTable` / `SkeletonActivityRows` | `src/client/common/Skeleton.tsx:65 / :88 / :115 / :159` | 首屏骨架 | 骨架只给尺寸与圆角，禁颜色/字号（`DESIGN.md:1481` 段） |
| `DiffTable` | `src/client/common/DiffTable.tsx:66`（`hunks, beforeLabel, afterLabel, title, sanitize`） | **文件级差异视图的唯一现成件** | 单元格正文是磁盘原文，必须靠 `sanitize` 过 `redact()`（`RollbackDiffPane.tsx:8` 注释） |
| `ProgressBar` + `computeProgressView` | `src/client/common/ProgressBar.tsx:41`、`src/client/common/progress-view.ts:78`（`RunProgress :19`、`ProgressBarMode :60`） | 确定/不确定进度 | 现只服务导出/导入 run；同步要复用得先把 `SyncTask.progress` 映射成 `RunProgress` 形状 |
| `ErrorBanner` / `ErrorList` | `src/client/common/ErrorBanner.tsx:32 / :67` | 错误链 `toActionableError()→Banner` | 展示前 `redact()`（AGENTS 安全不变量） |
| `ToastViewport` / `toast` | `src/client/common/ToastViewport.tsx:46`、`src/client/common/toast-store.ts:174` | 一次性结果 | 上限 4 条（`:55`），禁堆 5 条 |
| `Select` / `ConfirmDialog` | `src/client/common/Select.tsx:130`、`ConfirmDialog :59` | 下拉、二次确认 | 长列表必须 `onOpen` 惰取（`SyncPanel.tsx:1286` 快照下拉即此模式） |

### 2.2 扩展（签名稳定，v2 在其上加参数或拆子件）

| 件 | 位置 | 现状签名 | 扩展方向（只是形状，不是决策） |
| --- | --- | --- | --- |
| 状态汇总纯函数 | `src/client/sync/sync-view.ts:576 computeSyncStatus`、`:555 computeSyncButtons`、`:612 formatLastSync`、`:606 formatDateTime` | `computeSyncStatus(...)→SyncStatusSummary`、`computeSyncButtons(...)→SyncButtons` | Dashboard 的「全局状态/主按钮态」可直接吃它，但注意它按**单通道**算（入参含 `state`） |
| 拉取差异摘要 | `sync-view.ts:187 summarizePullChanges`、`:649 pushReportView`、`:903 pushPreviewView` | 纯函数，返回 counts/rows | 文件级差异视图的行模型可从这里借「分类 → 文案 key」的写法，但**没有文件维度**（按 section 计数） |
| 历史投影 | `src/client/sync/history-model.ts:28 projectHistoryRows`、`:33 projectSyncHistoryEntries`、`:218 summarizeSyncHistory`、`:237 projectAutosyncEntry`、`:42/:52 formatDateTime(Full)`、`:92 skipReasonKey`、`:146 describeSkipReason` | 纯函数 + `SyncTranslate` | 历史页扩「恢复」列时复用投影，别在组件里拼文案（该文件头注释已立法） |
| 确认向导模型 | `src/ui/sync-confirm-groups.ts:60 groupSyncConfirmItems / :81 countBulkDecidable`；`src/ui/sync-confirm-stepper.ts:63 syncConfirmStepperModel` | 纯函数 | 冲突中心若要「按文件分组」而非「按分区分组」，改这里而不是改视图 |
| 通道表单/校验 | `src/ui/sync-settings-view.ts`：`validateS3Form :445`、`validateGistForm :463`、`validateCloudForm :477`、`channelRemoteReady :539`、`buildSyncPushBody :586`、`buildSelectionRequest :612`、`computeEncryptInvalid :747`、`saveQueueOnRequest/Settled :819/:831` | 纯函数集合 | 新增 provider 的校验与请求体必须加在这一处（`SyncApi` 只做 HTTP） |
| 探测结论投影 | `src/client/sync/probe-view.ts:41 projectProbeResult` | `(result, fallbackUnsupportedMessage) → ProbeView` | Provider 状态卡可直接复用 |
| 合并裁决归一 | `src/client/sync/merge-view.ts:47 decideSyncEntry`、`:36 hasMergeBaseline` | 纯函数 | v2 三方合并若要「保留双方」，语义层要新增，不能只加按钮 |
| 应用跳过说明 | `src/client/sync/apply-skipped.ts:77 applySkippedNotice`、`:32 normalizeApplySkipped` | 纯函数 | 「部分成功」提示的现成文案装配 |
| 设备标签 | `src/client/sync/remote-device-view.ts:8 deviceLabel` | `(snapshot, format) → string` | 设备管理页的第一块砖；`deviceLabelsById :15` 目前无生产调用方 |
| 自动同步卡 | `src/client/sync/AutosyncCard.tsx:82` | 一整套 props（含 `autoApplyOptions`/`pendingMerge`） | 已按通道内嵌，可直接进「Provider 管理」；但没有「暂停」语义 |
| 通道卡 | `src/client/sync/SyncChannelEntryCard.tsx:21` | 18 个 props | 头/徽章/事实/动作四段可拆成 v2 Dashboard 的行件 |

### 2.3 新建（v2 十项需要、仓库里没有的东西）

| 需要的东西 | 为什么没有现成件 | 最少需要的输入 |
| --- | --- | --- |
| Dashboard 汇总视图 | 页级无任何汇总块（§1.1），状态字段里也没有计数（`sync-api.ts:94-156`） | 全通道状态 + 计数 + 设备列表（§3.3） |
| 真实进度面板 | 只有不确定条（`SyncActivityBar.tsx:22-26`） | `SyncPhase` + `SyncTask.progress`（计划 §6.3/§6.4） |
| 文件级差异视图 | `previewDiff` 无 UI 调用方，且 2026-11-30 删了差异渲染点（`plan-text-redaction.test.ts:211-214`） | 5 类差异行（计划 §10 A7） |
| 三方冲突视图 | `conflict.detail/diff` 渲染点被删且被测试钉死（`sync-confirm-view.test.ts:111`） | 字段级/行级三方值 |
| 设备列表 | 无端点、无视图，只有快照里的两个可选字段 | 设备表 + 最后活跃时间 + 当前设备标记 |
| 任务列表（队列视图） | 无队列（计划 §3 现状：grep `taskQueue\|pendingTasks` 为 0） | `TaskQueue.list()` |

---

## 3 数据面现实（25 条端点 → UI 用途）

### 3.1 端点清单（`src/routes/sync.ts`，共 25 条 `endpoint()`）

| 端点 | 方法 | 行号 | 现在谁在用（UI） |
| --- | --- | --- | --- |
| `/sync/status` | GET | `:324` | `SyncPanel.tsx:480` loadStatus；`?detail=0` 由 `sync-api.ts:996` 控制 |
| `/sync/workdir/reset` | POST | `:345` | `WorkDirCard.tsx:65`（relink/adopt/reclone） |
| `/sync/config` | POST | `:382` | 保存/清除通道：`SyncPanel.tsx:666 saveConfig`、`:742` 清除（`sync-api.ts:1185/:1192`） |
| `/sync/ui-prefs` | POST | `:460` | `sync-api.ts:1198 saveUiPrefs` |
| `/sync/push` | POST | `:484` | `SyncPanel.tsx:905`（真实推送）、`sync-api.ts:1048`（**预览复用同端点** `preview:true`） |
| `/sync/pull` | POST | `:552` | **无 UI 调用方** |
| `/sync/github/start` | POST | `:592` | `SyncPanel.tsx:760` 起登录流程 |
| `/sync/github/poll` | POST | `:625` | `SyncPanel.tsx:790` 轮询 |
| `/sync/github/cancel` | POST | `:668` | `sync-api.ts:1088`（登录取消） |
| `/sync/github/validate` | POST | `:683` | 仓库选择器校验 |
| `/sync/github/repositories` | GET+POST | `:718` | `SyncRepositoryPicker` |
| `/sync/history` | GET | `:747` | `SyncLogList.tsx:49` |
| `/sync/probe` | POST | `:814` | `SyncProbeRow.tsx:85` |
| `/sync/download` | POST | `:849` | **无 UI 调用方** |
| `/sync/snapshot-delete` | POST | `:887` | **无 UI 调用方** |
| `/sync/snapshots-list` | POST | `:907` | `SyncPanel.tsx:588` |
| `/sync/sync` | POST | `:951` | 一键同步入口（`SyncApi.sync :1126`） |
| `/sync/apply-items` | POST | `:1021` | 确认向导执行（`SyncConfirmView`） |
| `/sync/cancel` | POST | `:1157` | `SyncConfirmView.tsx:211`、`SyncPanel.tsx:1035/:1110`（清理陈旧会话） |
| `/sync/autosync` | GET+POST | `:1178` | `AutosyncCard` / `sync-api.ts:1141-1152` |
| `/sync/autosync/run` | POST | `:1264` | `sync-api.ts:1173` |
| `/sync/selection` | POST | `:1289` | 分区勾选保存（`sync-api.ts:1179`） |
| `/sync/rollback` | POST | `:1375` | `SyncConfirmView.tsx:220` |
| `/sync/merge-preview` | POST | `:1406` | `src/client/sync/sync-entry.ts:44`（一键同步前的预检） |
| `/sync/apply-merge` | POST | `:1426` | **无 UI 调用方**（`sync-api.ts:1223` 有方法但无调用点） |

> 注：`/sync/push` 一条路径承担「预览 + 执行」两态（`sync-api.ts:1048`），因此端点总数 25 ≠ 能力数 26。

### 3.2 每类视图能拿到什么

| UI 用途 | 现成端点 | 实际能给出的字段 | 缺什么 |
| --- | --- | --- | --- |
| Dashboard | `/sync/status` `:324` | `SyncStatusResponse`（`sync-api.ts:94-156`）：`configured`、`repoUrl`、`lastSyncAt`（`''`=从未）、`sectionCount`、`transport/lastTransport`、`syncSections/Selection(ByChannel)`、`autosync(ByChannel)`、`pendingMerge{sections,since}`、`workDir{facts\|error}`、`credentialConfigured/Writable`、`cloudSavedProviders` | 上传/下载/冲突计数、当前版本号、活跃设备、多 Provider 汇总；`pendingMerge` 注释写明**不含远端快照 id**（`:149`） |
| 进度 | **无** | 只有本地 `syncPhase`（`SyncPanel.tsx:344`） | 任务、阶段、当前文件、done/total、速度、ETA、实时日志流；`/sync` 前缀下没有任何 progress/SSE 端点 |
| 历史 | `/sync/history` `:747`、`/sync/snapshots-list` `:907` | 历史行 `{id, createdAt, sectionCount, reviewCount, transport}` + autosync 记录（`:793-801`）；快照列表含 `currentSnapshotId`（`sync-api.ts:408`）与 `unreadable[{file,reason}]`（`:415`） | 恢复（`restoreVersion`）、单快照 diff、下载/删除（端点有、UI 无） |
| 设备 | 无 | 仅快照 `deviceName?`/`deviceId?`（`sync-api.ts:430-432`） | 设备表、在线/离线、最后活跃、按设备清理 |
| Provider 管理 | `/sync/config` `:382`、`/sync/probe` `:814`、`/sync/workdir/reset` `:345`、`/sync/selection` `:1289`、`/sync/autosync` `:1178` | 单通道配置/自检/工作副本/勾选/自动同步 | 同步组、主备、per-provider 独立启停、暂停/恢复 |

### 3.3 要 WS-G 补的端点（按视图分组，不含实现建议）

1. **进度/任务**：队列列表（`SyncTask[]`，含 `phase`、`progress{done,total}`、`attempts`、`nextAttemptAt`）、单任务详情、取消、暂停/恢复。
2. **Dashboard 计数**：一次请求返回「本地待推 / 远端待拉 / 冲突 / 失败 / 活跃设备数」的聚合（现 status 无）。
3. **差异**：`previewDiff`（计划 §10 A7 五类：local-only / remote-only / both / new / conflict）。
4. **设备**：设备列表（`deviceId`/`deviceName`/`lastSeenAt`/`isCurrent`）。
5. **历史恢复**：`restoreVersion(path, hash)` 或按快照恢复；配套「恢复前安全副本」的可见凭证。
6. **冲突三方**：能给出 `ancestor/local/remote` 三值的字段级/行级数据（现 `conflict.detail` 只有 `local?/remote?/ancestor?/diff?`，`sync-api.ts:486-493`）。
7. **撤销**：`planUndo(txId)`（计划 §10 A10）。

### 3.4 `SyncMode` 的落点与持久化键（全量）

| 位置 | 内容 |
| --- | --- |
| `src/client/sync/sync-view.ts:65` | `export type SyncMode = 'default' \| 'advanced'` |
| `src/client/sync/sync-view.ts:364-367` | 注释：2026-09 起分区恒由用户手动勾选 → 客户端落盘恒为 `'advanced'` |
| `src/client/sync/sync-view.ts:430-431` | `defaultChannelSyncState()` 返回 `syncMode: 'advanced'` |
| `src/client/sync/sync-api.ts:191` | `SyncSelection.mode: 'default' \| 'advanced'`（请求体字段） |
| `src/client/run-store.ts:934` | 每通道持久化：`syncMode: c.syncMode` |
| `src/client/run-store.ts:1563-1569` | 旧版顶层 `syncMode` 迁移到 git 通道 |
| `src/client/run-store.test.ts:938, :1186-1216` | 迁移与默认值用例 |
| `src/routes/sync.ts:1307` | 服务端归一：`body['mode'] === 'advanced' ? 'advanced' : 'default'` |
| 其它持久化键 | 通道选择走 `localStorage`：`SYNC_CHANNEL_STORAGE_KEY = 'dsh.configManager.syncChannel'`（`sync-view.ts:460`，读写 `:464/:476`）；分区勾选/凭据布尔走 `/sync/ui-prefs`（`src/routes/sync.ts:460`）与 `/sync/selection`（`:1289`） |

---

## 4 设计与 i18n 约束（「允许什么」= 能直接判死违规写法）

### 4.1 样式 / 视觉

**① 只有一个 CSS 文件。** `src/client/**` 下 `*.css` 全量 glob 结果唯一：`src/client/config-manager.module.css`（本次实测）。因此：

- 新建 `sync-v2.module.css` 之类文件 = **违规**（AGENTS「样式只进 `src/client/config-manager.module.css`」；计划 §5 把该文件本身列为「WS-F 带 captain 批准才可动」）。
- `SyncChannelSection.tsx:5-6` 的注释是同一约束的另一面：新逻辑要**下沉成新 `.tsx` 模块**（体量棘轮），但**样式仍回写那份唯一 CSS**。
- 想要「组件内自带样式」的写法（`style={{…}}`、`<style>`、第三方 css）全部违规；TSX 内联样式还被额外扫（下条）。

**② 颜色三层单向依赖，且 TSX 内联样式一并被扫。**

- 组件规则**只能**消费 `--cm-*`；`--dsw-*` 只许出现在 `--cm-*` 的**定义行**（`src/client/css-token-guard.test.ts:4-9`）。
- 被钉死的 6 个语义 token（`:29-38`）：`--dsw-alias-state-business-primary`、`--dsw-alias-state-success-primary`、`--dsw-alias-state-warn-primary`、`--dsw-alias-state-error-primary`、`--dsw-alias-button-info-fill`、`--dsw-alias-button-info-hover`。定义行判定正则 `DEF_LINE`（`:41`），`token-01`（`:53-60`）逐行判红。
- 必填 `--cm-*`（`:44-49`）：`--cm-accent/-hover/-ok/-info/-warn/-error`、`--cm-fs-meta/-table/-base/-title`、`--cm-r-1/2/3`、`--cm-z-task/-modal/-pop/-toast`。
- TSX 覆盖（`:11-14`）：`style={{…}}` 里的裸 `var(--dsw-*)`、越界字号、硬编码间距/颜色都算命中；豁免只能进 `TSX_STYLE_WHITELIST`（`:150`），**数量只许减不许增**（`:13-14`、`:177-194`）。
- **判死写法**：`color: var(--dsw-alias-state-success-primary)`；`background: #1f6feb`；`style={{ color: 'var(--dsw-alias-button-info-fill)' }}`；`style={{ fontSize: 12, padding: 8 }}`。
- tint 的唯一合法形状：`color-mix(in srgb, var(--cm-*) <pct>%, transparent)`（AGENTS UI 段）。

**③ scale 越界即红。** `src/client/css-scale-guard.test.ts`：

- 字号只 4 档：`11px / 12px / 12.5px / 13px`（`:25`）；圆角只 `0 / 4px / 6px / 8px / 999px / 50%`（`:26`）；行高只 `1.25 / 1.5`（`:27`）；间距只 `0 / 1 / 2 / 4 / 6 / 8 / 10 / 12 / 14 / 16 / 24`（`:29`），豁免只有 3 条且带上限（`:30-34`：`38px×2`、`22px×1`、`-4px×1`）。
- 覆盖属性：font-size / border-radius / line-height / z-index / padding / margin / gap（`:8`）；不覆盖宽高/定位/断点（`:9`）。
- **判死写法**：`font-size: 14px`、`gap: 18px`、`border-radius: 10px`、`line-height: 1.4`、`z-index: 1000`（z-index 必须用 `--cm-z-*`）。
- `DESIGN.md` §9 另有四条同族禁令：不得新增字号/间距/圆角/z-index 档位、不得裸用 `--dsw-alias-state-*` / `--dsw-alias-button-info-*`、不得手写字符图标、不得对静态图标做形变。

**④ 图标与动效只有一条路。** 图标只 `lucide-react`，且必须经 `src/client/common/Icon.tsx`（`Icon :109`、`ExpandChevron :183`、`CopyStateIcon :219`）；形变只许这两个组件、且 `reducedMotion="user"`（`DESIGN.md` §5）。→ **判死**：`<svg>` 手绘、Unicode 箭头字符、给其它图标加 morph。

**⑤ 长列表必须限高内滚。** 现成容器：限高内滚组 `.mergeScroll` / `.logScroll`（`src/client/config-manager.module.css:2721/:2739`，同一规则组）、表内 `.tableScroll`（`SyncLogList.tsx:111`）、历史行 `.historyRow` padding 6px 8px（CSS `:5992`）。注意**没有** `.historyScroll` 这个类（grep 无命中）——历史表的滚动由 `.tableScroll` 承担。卡片内滚动区**不得**再画边框/背景/圆角（`DESIGN.md` §9「卡片套卡片」条）。→ **判死**：把任务列表/差异列表直接铺进页面主体让页面变长。

**⑥ 页与容器。** 只有四页 `home / library / sync / environment`，市场不是页面；改页 id 必须同步 `parsePersistedState` 与 `run-store.test.ts` 迁移用例（AGENTS UI 段）。容器选择唯一口径：多步向导 → Task 面板；只读浏览 → Task 面板；单次决策 + 报告 → Modal；其余 → 页（`DESIGN.md` §1）。→ **判死**：为「冲突中心」另起一套 Modal 树；为「历史」新增第五个页 id；在同步页内再加一层 `.tabRow` 分段（`DESIGN.md:1040` 已把它标为无调用点的历史件）。

**⑦ 文件体量棘轮。** `tests/file-size-ratchet.test.ts:90` 钉 `src/client/sync/SyncPanel.tsx` 上限 **1590 行**（当前约 1505）；`F-01`（`:119-132`）逐文件判红、`F-02`（`:134-141`）要求登记项 ≥1400 行。→ **判死**：往 `SyncPanel.tsx` 继续堆视图逻辑。**已知漏洞（不是许可）**：`src/client/sync/sync-view.ts` 实测 ≥1749 行却**不在** `CEILINGS` 里（该表仅登记 SyncPanel），所以它涨不红 —— 见 §7。

### 4.2 i18n：三套入口的分工与判定方法

| 入口 | 类型 / 位置 | 适用层 | 判定方法 |
| --- | --- | --- | --- |
| `UiT` | `src/ui/i18n.ts:1205`（`type UiT = (key: UiTextKey, params?) => string`）、`makeUiT :1220`、`liveUiT :1285`（`makeLiveUiT :1257` 供装配期后的活取） | `src/ui/**` 纯函数、`src/client/common/**` 视图模型 | 这段文案是否由**不依赖 React 的纯函数**产出？是 → 传 `UiT`（或返回 key，由壳层解析）。同步侧纯函数用的是更窄的 `SyncTextFn`（`src/client/sync/sync-view.ts:1283`） |
| `t()` | `TranslateNS<'config-manager-sync'>`（`src/client/client-types.ts:24`），字典 `src/client/sync/sync-locales.ts`：`zh` `:7-604`、`en` `:606-1165`、`SyncKey` `:1168`；注册在 `src/client/index.ts:31` 与 `:76 const SYNC_NS = 'config-manager-sync'` | React 组件（`SyncPanel`/`SyncConfirmView`/…） | 这段文案是**组件渲染**出来的？→ `t()`。键类型是 `keyof typeof zh`，en 缺键即编译错 |
| `engineMsg` | 宿主侧：`src/core/engine-locale.ts`（`registerMessageCatalog`）+ `src/adapters/messages.ts:158-159`（`export const engineMsg: MsgFunc = engineMsgOf`） | host / adapters（API 返回值、warnings、report 文案） | 这段文字**离开浏览器**（进 JSON、进日志、进报告）？→ `engineMsg`。客户端组件里出现 `engineMsg` 即为错层 |

**字典纪律（会被测试判红）**：

- `zh` 逐字保留、`en` 每个键都要补齐；键集合由 `Record<keyof typeof zh, string>` 在编译期钉死（`sync-locales.ts:606`）。
- 既有键指纹冻结在 `src/core/engine-locale.test.ts`，**只许追加**（AGENTS 代码段）。
- 语言必须在**取文案那一刻**解析（`liveUiT`/`makeLiveUiT`），不得装配期快照（AGENTS 代码段）。
- 静态守卫：`node --test tests/i18n-hardcoded-guard.test.ts`（退出码 0 = 零命中）。扫描集 = `src/**/*.{ts,tsx,json}` − `src/cli/**` − `*.test.ts(x)` − `src/**/fixtures/**` + `locale/{en,zh}.json`（`tests/helpers/i18n-scan.ts:9-14`）；豁免 E1 注释、E2 `log.*/console.*` 实参、E3 **已登记**字典的 zh 对象字面量（`:12-13`、`:16-34`，归属 fail-closed）；`.css` **不在扫描集**（`:43-45`，故 CSS `content:'中文'`/中文字体名会静默漏过 —— 见 §7）。
- **判死写法**：JSX 里写 `'立即同步'`、`title="Sync now"`、`toast.ok('已保存')`、`aria-label="删除"`；把中文塞进 `Alert`/`Empty` 的 props 默认值。
- 作用域自检：`DCM_I18N_GUARD_SCOPE='src/client/sync,src/ui'`（`tests/i18n-hardcoded-guard.test.ts:5-7`、`:41-56`）。

**CSS Modules 命名**：类名 camelCase（AGENTS 代码段「CSS 类 camelCase」），组件侧 `import css from '../config-manager.module.css'` 后只读 `css.xxx`；同一语义不得在 v2 新建第二套类名（复用优先）。

---

## 5 20 项验收里属于 UI 的部分

计划 §10（`docs/plans/2026-12-02-sync-2-rearchitecture/implementation_plan.md:305-331`）把任务书 20 项映射成 A1–A10 / B1–B8 / C1–C10 / D1–D4。UI 的归属是 **F（C1–C10）**，另有 9 条 A/B 项含 UI 判据。

### 5.1 C1–C10（十项 UI，判据 = F 的 view-model 单测 + 真机截图，计划 `:327`）

| # | 能力项 | 用哪个组件/纯函数满足 | 判据 | 现在能否满足 |
| --- | --- | --- | --- | --- |
| C1 | Dashboard | 新建汇总视图 + `sync-view.ts:576 computeSyncStatus`、`:612 formatLastSync` | 纯函数单测（给定 status 夹具 → 断言 6 个字段文案/计数）+ 截图 | **不能**：缺计数/设备/版本数据面（§3.3） |
| C2 | 文件级差异 | `common/DiffTable.tsx:66` + 新建 `previewDiff` 视图模型 | 5 类差异各一 case（计划 A7）+ 截图 | **不能**：无数据面、无调用方 |
| C3 | 真实进度 | 新建进度面板，只渲染 `SyncPhase` + `SyncTask.progress`（计划 §11 R2 `:336`） | 断言组件不接收任何「自算百分比」入参；对阶段枚举做穷举快照 | **不能**：无队列/无端点；现有 `SyncActivityBar` 是不确定条 |
| C4 | 冲突中心 | `SyncConfirmView.tsx:323-396` 扩「三方查看」+ `ui/sync-confirm-groups.ts:60` | 分组/批量/逐项裁决的现有用例（`sync-confirm-view.test.ts`）保持绿 + 新增三方渲染用例 | **半**：裁决有、查看无（`sync-confirm-view.test.ts:111` 明确禁止回归 `conflictDetail`，改它必须同轮改该用例并说明） |
| C5 | 历史页 | `SyncLogList.tsx` + `history-model.ts` | 投影单测（`SyncHistoryView.test.ts` 已有基础设施）+ 截图 | **半**：只读日志，无恢复 |
| C6 | 设备管理 | 新建 + `remote-device-view.ts:8 deviceLabel` | 设备行文案单测（缺 `deviceName` 时不得渲染 undefined） | **不能**：无端点 |
| C7 | Provider 管理 | `AddChannelCard` / `ChannelConfigDialog` / `SyncProbeRow` / `WorkDirCard` / `AutosyncCard` | 每通道独立状态 + 增删 + 测凭证的现有用例；新增「组/主备」需新模型 | **半** |
| C8 | 快速操作中心 | `sync-view.ts:555 computeSyncButtons` + 动作行；`SyncConfirmView.tsx:211` 取消 | 按钮态矩阵单测（可推/不可推/忙碌/加密非法） | **半**：无中心、无暂停恢复、7 项清单缺失（§7） |
| C9 | 双模式 | 若要恢复：`run-store.ts:934` + `sync-api.ts:191` + 服务端 `:1307` 均在，只缺 UI 控件 | 切换后落盘断言 + 请求体 `mode` 断言 | **不能**：`DESIGN.md:1040` 已移除，与任务书冲突（§7） |
| C10 | Toast | `toast.ok/info/warn/error` + `ToastViewport` | 一次成功只出 1 条（`DESIGN.md` §9）+ 队列不超 4 条（`toast-store.ts:55`） | **能** |

### 5.2 含 UI 判据的 A/B 项

| 验收项 | UI 侧的判据（组件/纯函数） | 备注 |
| --- | --- | --- |
| A5 多设备状态正确（`:313`） | 设备维度必须可显示：新建设备列表 + `remote-device-view.ts:8 deviceLabel`；快照下拉已有 `deviceLabel`（`SyncPanel.tsx:1302`） | 现只有下拉文案一处 |
| A6 多 Provider 部分成功（`:314`） | 「部分成功」必须是**一等可见终态**：字典里已有自动同步侧的 `autosync.partial`（`sync-locales.ts:300` zh / `:881` en），但阶段/任务级的 `partially_completed`、`recovering`、镜像降级三类**没有键**（grep `partially\|recovering\|mirror` 仅命中 `autosync.partial` 与 `syncflow.compat.partial` `:454`） | 与 R-08（`:354`）同源 |
| A7 文件级差异（`:315`） | `DiffTable` + 5 类差异 | 计划 §10 A7 的 5 类正是视图的行类型 |
| A8 冲突检测+处理+安全副本（`:316`） | 冲突行要有「处理前已留副本」的可见凭证；现只有 rollback 开关（`SyncConfirmView.tsx:424`）与事后回滚（`:220`） | 语义缺「保留双方」 |
| A9 历史恢复（`:317`） | 历史行要能触发恢复并显示结果：`SyncLogList` 行 + `/sync/history` + 新 restore 端点 | 端点缺 |
| A10 精确撤销（`:318`） | 撤销计划要能预览（复用 `DiffTable` 展示 `UndoPlan.restores/deletions/skipped`） | 端点缺 |
| B2 无「无法解释」状态（`:320`） | 「UI 只渲染 `SyncPhase` 枚举」= 组件入参类型必须来自队列，禁止本地 `useState<'preview'\|'sync'>` 这类自造阶段（现存反例 `SyncPanel.tsx:344`） | 硬判据 |
| B6 删除不复活（`:324`） | 墓碑冲突必须在界面显式出现（不能静默跳过） | 需新文案键 |
| B8 完整性四态（`:326`） | `ok/mismatch/missing/unsupported` 四态必须各有可见表达（现 `Badge` 四态 `ok/info/warn/error` 可承载，`ui.tsx:213`） | 数据面缺 `checkIntegrity` |
| §11.1 R-06（`:352`） | 「镜像模式降级为单写者 + 版本复核，UI 如实说清」→ 必须在 Provider 卡上有一条常在说明 | 现无该文案 |
| §11.1 R-07（`:353`） | 祖先缺失 → `recovering` 阶段 + 告警，界面不得静默 | 需阶段枚举 |
| §11.1 R-08（`:354`） | `partially_completed` 一等终态；「未落地分区」提示已有雏形（`SyncChannelEntryCard.tsx:149-159` unlanded + 重试） | 部分具备 |
| §11.1 R-14（`:360`） | 「历史读失败不得使同步失败」→ 日志面板必须独立于主状态呈现错误（`SyncLogList.tsx:70-79` 现已独立 ErrorBanner） | 已具备 |

### 5.3 只能真机视觉确认的（标 NOT VERIFIED-able）

| 项 | 为什么本审计给不出结论 | 需要什么证据 |
| --- | --- | --- |
| 十项的全部「视觉验收」 | 本次未跑构建、未启动 DSH、未截图；仓库内**未确证**存在视觉快照基线目录（`docs/` 下未见 screenshot 基线约定） | 在 `http://127.0.0.1:64518` 打开同步页，对每个新视图出一张截图 + DOM 断言；或用组件的 jsdom 用例 + 手写视觉清单 |
| 跨机同步、真 GitHub/OSS 账号 | 计划 §11 R3（`:337`）已声明只能夹具模拟或人工确认 | 两台物理机 + 真实账号的操作录像/日志 |
| 速度 / ETA 的真实性 | 无数据面（§3.2），任何数字都只能是本地估算 | 队列的真实时间戳序列（`SyncTask` 落盘后可由历史反推） |
| 「长列表内滚在真机上是否夹住」 | 需真实滚动容器高度与内容溢出 | 真机截图（不同窗口高度 2 张） |

---

## 6 给 Wave 2 的落点事实（不是建议，只列约束与现成位置）

1. **新视图放哪**：计划 §5 给 F 的写作用域是 `src/client/sync/v2/`（视图）与 `src/ui/sync-v2/`（纯 view-model）。现有一切同步视图在 `src/client/sync/*.tsx` 平铺，**没有 `v2/` 目录**。
2. **样式回写点**：唯一 CSS `src/client/config-manager.module.css`；同步相关类已按语义分块（通道 `.syncChannelBody :627`、日志 `.logPanel :5140`、历史 `.historyGroup :5983`、合并/冲突 `.mergeView :7922`、骨架 `.skc* :2000-2075`）。
3. **纯函数落点**：`src/ui/` 同步侧已有 4 个模块（`sync-confirm-groups` / `sync-confirm-stepper` / `sync-repository-picker` / `sync-settings-view`）；`src/client/sync/*.ts` 里另有 8 个纯模块（`history-model` / `probe-view` / `merge-view` / `preview-failure` / `remote-count` / `remote-device-view` / `apply-skipped` / `merge-request`）。新纯函数按现有惯例**同目录**放 `.ts` + 同名 `.test.ts`（AGENTS 代码段）。
4. **状态归属**：低频面板状态进 `run-store` 切片（`src/client/run-store.ts`，同步状态在 `:934` 一带有 byChannel 结构）；高频可恢复流程（Export/Import）才进 store 的 run 通道。凭据只存内存（`SyncPanel.tsx:118-230` 的 state 注释即此纪律）。

---

## 7 缺口清单（只列缺口，不给改法）

### 7.1 数据面缺口（交 WS-G）

1. 无任务队列端点：任务列表/详情/取消/暂停恢复（`/sync/*` 25 条里没有任何 progress 或 tasks 路径，§3.1）。
2. 无 Dashboard 计数聚合：`SyncStatusResponse`（`sync-api.ts:94-156`）无上传/下载/冲突计数、无版本号、无设备表。
3. 无文件级差异端点（计划 A7 的 `previewDiff` 未实现，`api.pull` 的返回值只能给 section 级摘要，且 UI 零调用方）。
4. 无设备端点（仅快照内可选字段 `sync-api.ts:430-432`）。
5. 无历史恢复/撤销端点（`/sync/history` 只读列表，`routes/sync.ts:747-802`）。
6. 冲突数据只有两方：`SyncConflictDetail`（`sync-api.ts:486-493`）虽有 `ancestor?`，但缺「双方各自 hash/时间」这类可判「谁更新」的字段。

### 7.2 视图缺口（交 WS-F）

1. Dashboard、进度面板、差异视图、设备列表、任务列表、三方冲突视图 —— 全部不存在（§2.3）。
2. 「部分成功（阶段级）/ 恢复中（`recovering`）/ 完整性四态 / 镜像降级」四类状态**没有文案键**：字典里只有自动同步侧的 `autosync.partial`（`sync-locales.ts:300`）与兼容性侧的 `syncflow.compat.partial`（`:454`），没有阶段/任务级词条（grep `partially|recovering|mirror` 结果见 §5.2）。
3. `syncPhase` 是本地自造阶段（`SyncPanel.tsx:344`），与计划 §11 R2「禁止 UI 自算进度」直接冲突 —— 是现存代码与计划的**既有冲突点**，不是 Wave 2 引入的。
4. 「保留双方」在类型层不存在（`SyncItemAdoption :513-519`）。

### 7.3 既有技术债 / 反常现象（照实记录）

1. `src/client/sync/sync-view.ts` 实测 ≥1749 行，**未登记**在 `tests/file-size-ratchet.test.ts` 的 `CEILINGS`（该表同步侧只有 `SyncPanel.tsx:90`）→ 体量守卫对它无效。
2. 冲突的字段级/行级渲染在 2026-11-30 被**主动移除**，并由 `src/client/common/plan-text-redaction.test.ts:211-214` + `src/client/sync/sync-confirm-view.test.ts:111` 双重钉死；`.conflictLine*` 类（CSS `:4951-4970`）现只服务导入向导（`src/client/import/ConflictList.tsx:245-254`）。
3. `SyncHistoryView` 只有测试文件（`src/client/sync/SyncHistoryView.test.ts`，1336 B），没有组件 —— 计划 §3 把它当作「历史页缺失」的证据，此处确认。
4. 4 个 API 方法无生产调用方：`pull`（`sync-api.ts:1053`）、`download`（`:1063`）、`deleteSnapshot`（`:1073`）、`applyMerge`（`:1223`）；`remote-device-view.ts:15 deviceLabelsById` 也无生产调用方。
5. i18n 静态守卫不扫 `.css`（`tests/helpers/i18n-scan.ts:43-45`）→ 将来 CSS 里的中文 `content`/字体名会静默漏过。

### 7.4 需队长裁决（我不自行决定）

1. **「高级菜单 7 项」清单不在仓库内**：`docs/` 全域 grep `高级菜单\|高级模式\|普通模式` 只命中两条历史存档（`docs/archive/2026-10-info-hint-migration.md:52`、`docs/archive/2026-11-28-sync-attachments.md:56`），没有任何 7 项定义。→ 要么给原文，要么按仓库现有动作盘点（已列 §1.2 第 8 行）。
2. **「双模式（普通/高级）」与 `DESIGN.md:1040` 冲突**：设计明确记录该分段已移除且当前无调用点，而任务书仍要求该项。类型/落盘/服务端字段都在（§3.4），只缺控件 —— 恢复 UI 还是维持移除，属产品决策。
3. **`docs/evidence/README.md` 索引需他人补一行**：本文件是本次唯一写入产物，索引文件在我的写作用域之外。
4. **冲突三方视图要不要推翻 2026-11-30 的删除决定**：现有测试把「渲染 `conflictDetail`」判为回归（`sync-confirm-view.test.ts:111`），恢复它必须同轮改该用例并说明理由。

---

## 8 方法学自检（本次怎么读的 / 没读的）

- 读过的文件（定点读，未整读 >400 行）：`src/client/sync/{SyncPanel,SyncConfirmView,SyncLogList,SyncChannelEntryCard,SyncChannelSection,SyncProbeRow,SyncMergeTask,SyncActivityBar,SyncSettingsDialog,SyncSecuritySection,WorkDirCard,AutosyncCard}.tsx`、`src/client/sync/{sync-view,sync-api,history-model,remote-device-view,probe-view,merge-view}.ts`（导出面 + 关键段）、`src/client/common/{ui,Icon,ProgressBar,progress-view,Motion,Skeleton,DiffTable,ToastViewport,toast-store}.tsx`、`src/client/{index,client-types,run-store,ConfigManagerSection}.ts(x)`、`src/ui/{i18n.ts,sync-confirm-groups,sync-confirm-stepper,sync-settings-view,sync-repository-picker}`、`src/routes/sync.ts`（端点注册面）、`src/client/css-token-guard.test.ts`、`src/client/css-scale-guard.test.ts`、`tests/{i18n-hardcoded-guard.test.ts,helpers/i18n-scan.ts,file-size-ratchet.test.ts}`、`DESIGN.md`、计划 §10/§11.1。
- **没读**：`sync-locales.ts` 的 1168 行键表逐条（只读了结构与键名样例）、`sync-view.ts` 1749 行以下全部实现细节、`sync-settings-view.ts` 各校验函数体、`SyncSettingsDialog` 内容页 370 行以下、`SyncConfirmView` 的 480 行以下流程实现、`config-manager.module.css` 全文（按类名 grep）。因此本文件对「某函数怎么算」的结论只到签名级，需要行为级细节时必须回读原文件。
- 未运行任何命令（未 `npm test` / 未 `npm run build` / 未开真机）。

---

## 9 第二轮：视图挂载与数据面接线（WS-F，2026-12-02）

第一轮只交付了三块视图组件与投影层，但**没有任何挂载点**（`grep -rn "SyncV2Dashboard\|SyncV2TaskProgress\|SyncV2Devices\|SyncV2UnavailableNote" src/client/ src/index.ts | grep -v src/client/sync/v2/` 为空，`src/client/api.ts` 也无 `sync/v2` 方法），用户看不见。本节记录把「组件」接到「路由」的每一处真实改动与判据。

### 9.1 挂载落位（不新增页面）

- 落点：`src/client/sync/SyncPanel.tsx` 根 `.viewBody` 内、末尾 Modal 之后渲染 `<SyncV2Section api={api} t={t} />`，**恰好一次**。
- 形态：页面内折叠区块，标题 `Sync 2.0（实验）`，**默认收起**（`useState(false)`）。理由是可验证的：`GET /sync/v2/{dashboard,diff,devices,conflict,restore,undo}` 在本构建回 503 `state-unreadable` / `detail: 'capability-missing'`（`docs/known-issues/known-limits.md` 第 25 条），摊开会是一屏「读不出」，被当成同步坏了。
- 页落位不变：`home`/`library`/`sync`/`environment` 四页约束未破，`parsePersistedState` 与 `run-store.test.ts` 一行未动。
- 取数时机只有两个：首次展开（守卫 `if (!open || loaded) return`）与手动刷新（Dashboard 卡上的 `onRefresh`）。**收起态零请求、二次展开不再请求、无任何定时器**（`setInterval`/`setTimeout` 一律不出现）。
- 三个端点并行（`Promise.allSettled`），各自兜底：一条传输失败只让那张卡说「读不出」，另外两张照常出数。

### 9.2 传输层：为什么不能复用 `readJson`

`src/routes/sync-v2.ts` 的 `STATUS_OF_REASON` 把「说不出」挂在非 2xx 上（`engine-not-implemented` 501、`state-unreadable`/`timeout` 503、`invalid-request` 400、`not-found` 404），而应答体 `{available:false, reason, detail?}` 里**没有** `message`/`error` 字段。`readJson`（`src/client/common/http.ts:120`）遇非 2xx 只会抛 `ConfigManagerApiError('HTTP 503')` —— 原因码 `reason` 当场丢失，界面只能把「工具说它读不出」渲染成整页红条，语义错一个档。

因此新增 `getJsonAnswer`（同文件，`JsonAnswer{status, body}`）：同一套超时 / 取消 / 文案，但非 2xx 不抛错；仍然抛的是网络失败、超时、应答不是 JSON（含 404 的网关兜底页 —— 那是路径没命中，不是数据面答案）。

### 9.3 路由常量与客户端一致性

- `src/client/common/routes.ts` 新增 `SYNC_V2_API = { tasks, dashboard, devices }`，值逐字等于宿主 `SYNC_V2_ROUTE_PATHS`（`src/routes/sync-v2.ts:533-541`）的前三条。
- 同轮把 `SYNC_V2_API` 登记进 `src/client/common/client-route-parity.test.ts` 的 `ROUTE_FAMILIES` —— 不登记则该守卫**看不到**新族，常量拼错也没人拦。
- `diff`/`conflict`/`restore`/`undo` 四条故意不进客户端：界面今天不接（无数据源、无写入面）。

### 9.4 方法归属（一处与任务书文字的偏差，理由如下）

任务书写「`src/client/api.ts` 加 v2 读方法」，但该文件的 `ConfigManagerApi`（`api.ts:358`）**没有任何 sync 方法**：同步族全部由 `src/client/sync/sync-api.ts:1000` 的 `SyncApi` 承载（`SYNC_OPTS`、`getJson/postJson`、`SYNC_API` 常量均在此）。为了不出现「两个类各一半同步方法」，三个方法落在 `SyncApi`：

| 方法 | 路由 | 返回 |
| --- | --- | --- |
| `getSyncV2Tasks(state?)` | `GET SYNC_V2_API.tasks[?state=…]` | `SyncV2Result<SyncV2TaskRow[]>` |
| `getSyncV2Dashboard()` | `GET SYNC_V2_API.dashboard` | `SyncV2Result<SyncV2DashboardView>` |
| `getSyncV2Devices()` | `GET SYNC_V2_API.devices` | `SyncV2Result<SyncV2DevicesView>` |

形状守卫 `syncV2Answer()`：`available` 必须是布尔，否则抛 `httpInvalidJson`（带状态码）—— 陌生 JSON（反代兜底页、老宿主）不许被冒充成「读不出」。组件因此仍然**零 fetch**（`src/client/common/http-usage-guard.test.ts` 也钉住 api 文件里不许出现裸 `fetch(`）。

### 9.5 实测（本轮真实退出码）

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck > .tmp/tc.log 2>&1; echo $?` | **EXIT=0**，`grep -c "error TS"` = **0** |
| `npm run build`（`TEMP`/`TMP` 指向 `.tmp/buildtmp`） | **EXIT=0**，`Build complete`，`lib/client.d.ts 498.81 kB` |
| `node --test src/client/bundle-selfcontained.test.ts`（build 之后单独跑） | **1 pass / 0 fail** |
| `node --test src/client/common/client-route-parity.test.ts` | **6 pass / 0 fail** |
| `node --test src/client/common/http.test.ts` | **18 pass / 0 fail** |
| `node --test src/client/css-token-guard.test.ts src/client/css-scale-guard.test.ts` | **15 pass / 0 fail** |
| `node --test src/client/sync/v2/*.test.ts` | **27 pass / 0 fail**（原 26 + 新增 section-13 三卡「读不出」不兜 0） |
| `node --test tests/i18n-hardcoded-guard.test.ts` | **EXIT=0**，`scope=ALL files=681 hits=0 allowlisted=134`（新增唯一键 `v2.section.title` 双侧进入字典，白名单一条未加） |
| `npm run check:docs` | **EXIT=0**，`0 issues` / `missing=0` |
| `npm test`（全量） | **EXIT=1**，7440 tests / 7434 pass / **2 fail** —— 两条均不在本轮改动面：① `src/sync/sync-attachments-preserve.test.ts:194`「ADV-15 远端清单不可见」`blocked.ok` 实为 `true`（单独复跑同红；该用例依赖 `createAdapters`，工作区有他人未提交的 `src/adapters/{messages,plugin-data}.ts`）；② `tests/file-size-ratchet.test.ts` F-01 `src/index.ts: 3817 行 > 上限 3796 行`（`git show HEAD:src/index.ts \| wc -l` = 3817，是**已提交**的 v2 引擎接线，棘轮未同轮上调） |

### 9.6 未验证 / 未做（不许当已验）

1. **真机视觉**：本机没有 564×720 画布截图，折叠区在窄画布下的实际观感未验（样式全部复用既有类，未新增选择器）。
2. **取消 / 暂停 / 恢复按钮不渲染**：本轮只加了三个读方法，没有 `POST /sync/v2/tasks` 的写入面，`SyncV2TaskProgress` 的 `onCancel/onPause/onResume` 因此不传 —— 按钮不出现，不是禁用态。
3. **`user-visible` 改动未写 `CHANGELOG.md`**：该文件在我的永久禁区（属队长）。

## 10 第三棒：写操作按钮（取消 / 暂停 / 恢复，WS-F，2026-12-03）

### 10.1 宿主侧（只读引用，未改）

| 事实 | 位置 |
|---|---|
| `GET` + `POST` 同一条 path，handler 内按 `req.method` 分发 | `src/routes/sync-v2.ts:356`（`methods: ['GET','POST']`）、`:386-407`（POST 分支） |
| POST 体 `{ action: 'cancel' \| 'pause' \| 'resume', id }`，先过 `withMutationGate('sync-v2-task-action')` | `src/routes/sync-v2.ts:388-407` |
| 端口方法 `cancelTask(id)` / `setPaused(id, paused)` | `src/sync/v2/engine/port.ts`（`SyncV2EnginePort`） |
| 成功应答 = `SyncV2Result<{ id, action }>`（**不是** `{ok:true}`） | `src/routes/sync-v2.ts:398-406` 的 `runDataPlane<{ id, action }>` |

### 10.2 可见性矩阵（`src/ui/sync-v2/task-actions.ts`）

| 队列状态 | 取消 | 暂停 | 恢复 |
|---|---|---|---|
| `queued` 未暂停 | ✔ | ✔ | — |
| `queued` 已暂停 | ✔ | — | ✔ |
| `running`（含已暂停的 running） | ✔ | — | — |
| `succeeded` / `failed` / `cancelled` / `dead` | — | — | — |

判据：`projectActionVisibility({ state, paused })`；`visibleActions()` 固定顺序 cancel → pause → resume。终态零按钮、`pause` 与 `resume` 不同时出现，由 `task-actions.test.ts` 的 12 格矩阵穷举钉住。

**为什么不用行上的 `canPause` / `canResume`**：`read-models.ts:142-144` 的 `canPause` 是 `queued || running`（比队列宽 —— 队列只对 `queued` 放开），`canResume` 依赖 `phase === 'paused'`（契约 `SyncTask.state` 是冻结六值、无 `paused`）。照抄会渲染出必然失败或被引擎拒绝的按钮，所以可见性改由矩阵决定。

### 10.3 确认门与刷新范围

- 点按钮 → `askAction(action, taskId)` 只摆 `ConfirmDialog`（仓库唯一确认原语，初始焦点在取消按钮），**不发请求**；确认后才 `POST`，全文只有一处发出点（`sync-v2-actions.test.ts` act-05 钉住）。
- 取消用 `danger`，暂停/恢复用 `ghost`（危险操作不用 primary）。
- 成功只重取 `tasks` 一张卡（动作改的是队列，概览计数与设备表不跟着动）；失败把原因码渲染在任务卡下方（`v2.task.failed - <原因>`），不静默、不改判成功。
- 不可操作就不渲染按钮，**没有 `disabled`**：灰按钮是对「本来能点」的承诺。

### 10.4 实测

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | **EXIT=0**，`grep -c "error TS"` = **0** |
| `node --test src/client/sync/v2/*.test.ts` | **37 pass / 0 fail**（含新增 act-01…09 与 section-08 多行 JSX 修正） |
| `node --test src/ui/sync-v2/*.test.ts` | **47 pass / 0 fail**（含 task-actions 的 6 条矩阵用例） |
| `npm run build`（TEMP/TMP → `.tmp/buildtmp`） | **EXIT=0**，`lib/client.d.ts 500.46 kB` |
| `node --test src/client/bundle-selfcontained.test.ts`（build 后单独跑） | **1 pass** |
| `node --test tests/i18n-hardcoded-guard.test.ts` | **EXIT=0**，`scope=ALL files=683 hits=0 allowlisted=134`（新增 10 个键双侧入字典，白名单一条未加） |
| `node --test tests/file-size-ratchet.test.ts` | **3 pass**（`src/index.ts` 3794 ≤ 3796） |
| `node --test src/client/common/client-route-parity.test.ts` | **6 pass**（POST 与 GET 同 path，未新增常量） |

### 10.5 未验证 / 上报缺口

1. **`pausedAt` 在客户端不可观测**（本轮硬缺口）：队长要求「恢复：仅 `pausedAt` 存在」，但 `SyncTask` 契约无该字段、`read-models.projectTaskRow` 不投影它，且队列暂停时 `phase` 保持原值（实测 `phase: 'scanning'` 而非 `'paused'`）。组件因此传 `paused: row.canResume`，其恒 `false` ⇒ 暂停过的任务仍显示「暂停」、永不显示「恢复」。数据面修法一行：`SyncV2TaskRow` 加 `paused: boolean`（`pausedAt !== undefined`）。该文件不属我作用域，已上报。
2. **真机交互未验**：确认框出现、POST 往返、失败原因码在画布上的实际呈现需要宿主环境；本节只证明源码形状与判据。
3. **CHANGELOG**：写操作按钮属用户可见改动，`CHANGELOG.md` 在永久禁区，由队长收口。

## 11 第四棒：`pausedAt` 可观测（WS-F，2026-12-03）

### 11.1 缺口与修法

| 事实 | 位置 |
|---|---|
| 队列在 `queued` 上写 `pausedAt` 锚点，`state` **不变**、`phase` 保持暂停前阶段 | `src/sync/v2/state/task-queue.ts:155`（内部字段 `pausedAt?: string`）、`:279`（注释「状态仍是 queued」）、`:460-470`（写/删锚点） |
| `list()` 用 `structuredClone` 原样返回，故运行时 `pausedAt` 在 | `src/sync/v2/state/task-queue.ts:287-294` |
| 端口 `listTasks` 原样透传队列对象（不投影、不裁剪） | `src/sync/v2/engine/port.ts:302-308` |
| 契约 `SyncTask` 无该字段（冻结，不改） | `src/sync/v2/contracts.ts` |
| 投影层此前把它丢掉，`canResume` 依赖不存在的 `phase === 'paused'` ⇒ 恒 false | `src/ui/sync-v2/read-models.ts`（本轮修） |

修法（只动 UI 投影层，契约与端口零改动）：

1. `SyncV2TaskRow` 新增 `paused: boolean`（注释写明「这是 `pausedAt` 锚点，不是第七种队列状态」）；
2. `projectTaskRow(task: SyncTask & { readonly pausedAt?: string })`，入参放宽到运行时形状，`const paused = task.pausedAt !== undefined`；
3. `canPause = state === 'queued' && !paused`（`running` 会被队列拒成 `task-state`，不再算可暂停）；
4. `canResume = paused && state === 'queued'`；
5. `SyncV2TaskProgressRow` 增 `paused` 透传（`progress-view.ts`），视图改传 `paused: row.paused`（不再借 `canResume` 冒充）；
6. 矩阵 `projectActionVisibility` **未改**（它本来就对）。

**一处收窄，需备案**：队长给的写法是 `canResume: paused`，实现为 `paused && state === 'queued'`。原因有据：`cancelLocked` 只改 `state`，**不清理 `pausedAt`**（`:460-470` 只在 `setPausedLocked` 动它），所以「已取消但曾暂停」的行会带着锚点；单看锚点会把它读成「可恢复」。测试 `projectTaskRow 反向自检：取消不清理 pausedAt，故终态即便带锚点也不可恢复` 钉住这一格。

### 11.2 实测

| 命令 | 结果 |
|---|---|
| `npm run typecheck` | **EXIT=0**，`grep -c "error TS"` = **0** |
| `node --test src/ui/sync-v2/*.test.ts src/client/sync/v2/*.test.ts` | **89 pass / 0 fail**（新增 5 条：暂停锚点、无锚点、`phase:'paused'` 死路反向自检、取消不清锚点反向自检、进度层透传） |
| `npm run build`（TEMP/TMP→`.tmp/buildtmp`） | **EXIT=0**，`lib/client.d.ts 500.81 kB`；build 后 `node --test src/client/bundle-selfcontained.test.ts` → **1 pass** |
| `node --test tests/i18n-hardcoded-guard.test.ts` | **EXIT=0**，`scope=ALL files=683 hits=0 allowlisted=134`（本轮零新增文案，白名单未动） |
| `node --test tests/file-size-ratchet.test.ts` | **3 pass** |

### 11.3 未验证

真机交互仍未验：暂停后按钮从「暂停」翻成「继续」的实际呈现需要宿主环境；本节只证明投影值与矩阵输入正确。
