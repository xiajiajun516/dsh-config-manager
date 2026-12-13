# 产物库接线台账（2026-12-07）

> 载体类型 = 接线台账（与 `home-ui-wiring.md`、`sync-ui-wiring.md` 同型）：只写「界面元素 → handler → 端点/落点 → 状态」的实测对照与缺口。
> 复核口径：所有 `file:line` 都能按**符号名**重新定位；行号漂移时以符号为准。
> 范围 = 产物库页面（`panel === 'library'`）及其**全部可达下级**：行展开、行内动作、7 个弹窗、4 个 Task 面板流程、命令面板入口、跨页入口。
> 三态区分铁律：**已实现**（代码在跑）/ **PROPOSED**（只存在于模型或文案，界面/端点缺一环）/ **UNVERIFIED**（本文没验到）。

---

## 0 结论（先看这五条）

1. **产物库没有「子页面」路由。** 全部下级只有三种容器：①行展开（同页内联）②弹窗 Modal ③Task 面板（侧滑流程页）。跳转只有两类：切一级页（`runStore.patch({panel})`）与开/关 Task 面板（`openTask` / `closeTask`）。依据：`ConfigManagerSection.tsx:306-322`（`goto` / `openTask` / `closeTask`）。
2. **动作矩阵只有一个事实源**：`ui/artifact-view.ts:88-91` 的 `ArtifactCapability` 联合类型 + 四种行 builder 各自给 `capabilities` 数组（`artifact-view.ts:224/252/290/317`）。**不存在**第二份「kind → 动作」映射表。
3. **三条断链最值钱**：排序无界面入口（A1）、置顶能力的路由缺环（A2）、`unreadable` 徽章永不产出（A3）。三条都不是「点了没反应」，而是「能力在模型里、界面到不了」。
4. **最容易被当成 bug 的正常行为**（见 §6「明确不是缺陷」）：页首无标题行、底栏无合计体积、无手动刷新按钮、市场条目只有一个动作。
5. **与同步页文案无冲突**：产物库的「拉取」（`library.cap.pull`，`i18n.ts:379`）是**单份快照落地成 ZIP 再进导入向导**；同步页「从远端拉取」是**通道级**合并。同词不同义 → 见 D1 待确认。

---

## 1 页面层级与关系

```text
产物库页（panel='library'，一级导航第 2 项）
├─ 页首：无（标题行 2026-10-04 用户要求移除，LibraryPanel.tsx:232-233）
├─ ①来源筛选条（5 个 chip：全部 / 本机快照 / 备份文件 / 远端快照 / 市场配置）  LibraryPanel.tsx:236-249
├─ ②搜索框（type=search）                                                     LibraryPanel.tsx:252-259
├─ ③状态带（条件渲染，3 种）
│   ├─ 快照目录读不出（warn 徽章 + 原因）                                       :262-267
│   ├─ N 个来源读取失败 + 重试                                                 :270-277
│   └─ 加载骨架 8 行 / 空态                                                     :285-302
├─ ④混合平铺列表（四源合一，时间倒序）                                          :304-325
│   └─ 行 li.artifactRow（ArtifactRow.tsx:100）
│       ├─ 行头 div（鼠标点击 = 展开/收回）                                     ArtifactRow.tsx:101
│       ├─ 展开按钮（键盘/读屏唯一入口，aria-expanded + aria-controls）          :102-111
│       ├─ 主区：来源 Chip + 主标识 + 元数据自由序列                            :112-132
│       ├─ 徽章区（置顶/当前基线/加密/读不到 + 来源档案）                        :133-145
│       ├─ 动作区（主操作 1 个 + ⋯ 菜单 / 或 spinner）                          :146-175
│       └─ 展开详情（始终挂载，data-expanded 驱动 CSS 过渡）                     :180-184 → ArtifactDetail.tsx:19-33
├─ ⑤计数条（筛掉时显分数 + 加密计数）                                           LibraryPanel.tsx:328-342
└─ ⑥底栏 4 个按钮（手动导出 / 从文件导入 / 逛市场 / 发布到市场）                  :343-351

弹窗层（LibraryActions 渲染，**在 task 面板之外**，ConfigManagerSection.tsx:610-619）
├─ 迁移前咨询（ConsultCard）                    LibraryActions.tsx:402-429
├─ 拉取 / 下载进度（两模式同一 Modal）           :434-483
├─ 恢复计划预览（RestorePlanView）               :486-526
├─ 执行恢复二次确认（ConfirmDialog）             :529-539
├─ 删除二次确认（三类行共用）                    :543-572
├─ 查看与对比（BackupInspectView）               :575-587
└─ 执行恢复报告（RestoreReport）                 :590-609

Task 面板层（侧滑流程页，只在 origin 页渲染，ConfigManagerSection.tsx:505）
├─ 导入向导（import，9 步 + 6 阶段）            ImportWizardView.tsx:529-737
├─ 逛市场 / 发布到市场（market，2 子视图）       MarketPanel.tsx:433-446
├─ 手动导出（export）                           ExportView.tsx（单页表单）
└─ 活动 / 历史 / 关于（runs / history / about，壳层图标入口，跨页常驻）
```

**共用关系（不重复登记）**：同一子流程被两条入口共用时只写一次并标两条入口 ——

- 「查看与对比」：备份文件行（本机路径）与远端快照行（先落地 ZIP 再走同一份 `api.inspectBackup`）共用 `LibraryActions.tsx:226-252`；
- 「下载」：备份文件行（Blob + `<a download>`）与远端快照行（先 `/sync/download` 落地再调同一 `api.download`）共用 `:253-285`；
- 「删除」：快照 / 备份文件 / 远端快照三类行共用同一 ConfirmDialog 与 `doDelete`：`:286-289`、`:366-396`、`:543-572`；
- 「迁移前咨询」：四类可迁移源共用 `consultInput`：`:290-315`、`:704-715`。

---

## 2 每页功能入口（入口 → handler → 落点 → 端点）

### 2.1 产物库主页面：四个来源各自加载

`LibraryPanel.tsx:107-148`，一个 effect 并发拉四份清单，**各自失败互不牵连**（§6.7 契约）：

| 来源 | 客户端方法 | 端点 | 失败时界面 |
| --- | --- | --- | --- |
| 本机快照 | `api.snapshotsDetailed()` | `GET /api/dsh-config-manager/snapshots`（`routes.ts:72`） | 该源 `status='error'`；`unreadable` 另走顶部 warn 条 |
| 备份文件 | `api.listBackupFiles()` | `GET …/backup-files`（`routes.ts:78`） | 同上 |
| 远端快照 | `syncApi.status()` → `syncApi.snapshotsList(payload)` | `GET …/sync/status` → `POST …/sync/snapshots-list`（`routes.ts:126,135`） | 未配置/无可用通道 → **空列表**（不是错误）；有通道但请求失败 → 错误 |
| 市场配置 | `marketApi.browse()` | `POST …/market/browse`（`routes.ts:181`） | 同上 |
| 当前档案 | `api.status()` | `GET …/status`（`routes.ts:58`） | 失败 → `currentProfile=null`，**不影响任何源状态**（`:140-146`） |

刷新语义 = **stale-while-revalidate**：已有数据的源在 `refreshTick` 变化时**原地保持**，只有首屏才进 loading（`:107-117`）。这是「删一个文件整页闪一下、滚动条跳回顶部」的修复点。

### 2.2 行结构：三层分离（可点列表行 + 行内按钮通则在产物库的落地）

`ArtifactRow.tsx` 文件头 `:1-13` 写明三层不可合并：`li` 整行（鼠标） / `button.artifactExpand`（键盘与读屏） / `div.artifactActions`（全部 `stopPropagation`）。

| 区域 | 位置 | 行为 |
| --- | --- | --- |
| `li.artifactRow` | `:100` | 无 `role`/`tabIndex`（避免 button 套 button + 与全局焦点环打架） |
| 行头 `div` | `:101` | `onClick=onToggle`（展开/收回） |
| 展开按钮 | `:102-111` | `aria-expanded` / `aria-controls` / `aria-label='展开 {name}'`；`ExpandChevron` 形变 |
| 主区 | `:112-132` | 来源 Chip（`ARTIFACT_KIND_LABEL_KEY`）+ 主标识（文件名走 `midEllipsis` 中段省略 + 等宽栈）+ 元数据自由序列（缺项整段不出现，不补「—」） |
| 徽章区 | `:133-145` | 四态映射 `BADGE_KIND`（`:29-34`：置顶 info / 当前基线 ok / 加密 warn / 读不到 error）；来源档案徽章排在状态徽章之后 |
| 动作区 | `:146-175` | 主操作恒 1 个（删除恒 danger，其余 ghost，悬停升 primary）；其余进 `MoreMenu`；`pending` 三态（`:93-94`） |
| 展开详情 | `:180-184` | **始终挂载**，`data-expanded` 驱动过渡（条件渲染会让收回没有收尾帧） |

### 2.3 动作矩阵（四类行各自的可点项，唯一事实源）

| 行类型 | `capabilities`（首项 = 主操作） | 依据 |
| --- | --- | --- |
| 本机快照 | `restore` → ⋯(`consult`, `delete`) | `artifact-view.ts:224` |
| 备份文件 | `import` → ⋯(`consult`, `inspect`, `download`, `delete`) | `:252` |
| 远端快照 | `pull` → ⋯(`consult`, `inspect`, `download`, `delete`) | `:290` |
| 市场配置 | `install`（仅此一个） | `:317` |

加密行主操作**文案**切换为「解锁后导入」，动作仍是 `import`（`ArtifactRow.tsx:190-193`；`i18n.ts:378`）。「置顶/取消置顶」枚举成员仍在（`artifact-view.ts:91`、`i18n.ts:384-385`）但**没有任何行产出** → A2。

### 2.4 Task 面板流程的入口参数

| 入口 | handler | Task 入参 | 落点 |
| --- | --- | --- | --- |
| 底栏「从文件导入」 | `onOpenTask('import')` `LibraryPanel.tsx:348` | 无 | `ImportWizardView`（9 步，`ui/types.ts:91-100`） |
| 备份文件行「导入」/「解锁后导入」 | `runStorePatchImport` + `onOpenTask('import')` `LibraryActions.tsx:179-185` | 经 `runStore.library.pendingZip`（含 `containerType`） | 向导启动时消费（`use-import-wizard-controller.ts:314-327`） |
| 远端行「拉取」 | `/sync/download` 落地后同一通道 `LibraryActions.tsx:196-215` | 同上（`path` 换成落地 ZIP） | 导入向导 |
| 市场行「安装」 | `onOpenTask('market', marketId)` `:221-225` | `{marketId}` → `marketTaskItemId`（`ConfigManagerSection.tsx:797-801`） | `MarketPanel` 就绪后直达该条目（`MarketPanel.tsx:338-368`） |
| 底栏「逛市场」 | `onOpenTask('market')` `LibraryPanel.tsx:349` | 无 | 市场列表（`browse` 子视图） |
| 底栏「发布到市场」 | `onOpenPublish` → `openTask('market',{subView:'myconfigs'})` `ConfigManagerSection.tsx:482` | `{subView:'myconfigs'}` | 「我的配置」子视图（`MarketPanel.tsx:433-446`） |
| 底栏「手动导出」 | `onOpenExport` → `openTask('export')` `:481` | 无 | `ExportView` 单页表单 |

**Task 面板的两条硬语义**（`ConfigManagerSection.tsx:505`、`:601-607`）：①只在 `task.origin === panel` 时渲染 ⇒ 切走收起、切回续做；②底下的页面保持挂载（`pagePad key={panel}`），关闭面板是瞬时的，滚动位置/展开行/已拉数据都还在。

---

## 3 每个按钮与交互元素的逐项对照

状态列：**已接** = 控件有 handler 且 handler 打到真实端点/落点；**PROPOSED** = 模型或文案存在、界面无入口或无端点；**UNVERIFIED** = 本文未验。

### 区块 A：筛选条与搜索（`LibraryPanel.tsx:236-259`，共 6 个控件）

| # | 控件 | 位置 | handler | 落点 | 状态 |
| --- | --- | --- | --- | --- | --- |
| A1 | chip「全部 {n}」 | `:185` | `setSource(null)` | `runStore.patch({library:{sourceFilter:null}})` `:183` | 已接 |
| A2 | chip「本机快照 {n}」 | `:186` | `setSource('snapshot')` | 同上 | 已接 |
| A3 | chip「备份文件 {n}」 | `:187` | `setSource('backup-file')` | 同上 | 已接 |
| A4 | chip「远端快照 {n}」 | `:188` | `setSource('remote-snapshot')` | 同上 | 已接 |
| A5 | chip「市场配置 {n}」 | `:189` | `setSource('market')` | 同上 | 已接 |
| A6 | 搜索框 | `:252-259` | `onChange` 写 `library.query` | 本地过滤（`filterArtifacts`，`artifact-view.ts:377-385`，AND 分词） | 已接 |

计数显示规则（`:184-190` + `:236-248`）：`count` 为 `null` 时**只显示来源名、不显示 0** —— 加载中/失败时绝不给出「0 条」的结论。

### 区块 B：行内控件（每行，四类行共用 `ArtifactRow.tsx`）

| # | 控件 | 位置 | handler | 落点 | 状态 |
| --- | --- | --- | --- | --- | --- |
| B1 | 展开按钮（每行 1 个） | `ArtifactRow.tsx:102-111` | `onToggle` → `runStore.patch({library:{expandedKey}})`（`LibraryPanel.tsx:314-316`） | 展开状态落盘（`run-store.ts:1095`） | 已接 |
| B2 | 主操作按钮（每行 1 个） | `:147-161` | `onAction(primary,row)` → 壳层 `setLibraryAction`（`ConfigManagerSection.tsx:479`） | `LibraryActions.dispatch` | 已接 |
| B3 | ⋯「更多操作」触发器 | `:162-169` | `MoreMenu.onSelect → onAction(id,row)` | 同 B2 | 已接 |
| B4 | ⋯ 运行中替身（Spinner + 该动作文案） | `:170-174` | 无（纯状态） | 防连点：同一时刻只允许一个动作（`:91-92`） | 已接 |

**每行的 ⋯ 菜单项数**（由 §2.3 矩阵决定）：快照 2 项（迁移前咨询 / 删除）、备份文件 4 项（咨询 / 查看与对比 / 下载 / 删除）、远端快照 4 项（同左）、市场配置 0 项（无 ⋯，只有「安装」）。

### 区块 C：底栏 4 按钮（`LibraryPanel.tsx:343-351`）

| # | 控件（zh 文案，`locales/sessions.ts:135-137` + `:19`） | handler | 落点 | 状态 |
| --- | --- | --- | --- | --- |
| C1 | 手动导出（primary，唯一强调按钮） | `onOpenExport` `:347` | `openTask('export')` | 已接 |
| C2 | 从文件导入 | `onOpenTask('import')` `:348` | 导入向导 | 已接 |
| C3 | 逛市场 | `onOpenTask('market')` `:349` | 市场列表 | 已接 |
| C4 | 发布到市场 | `onOpenPublish` `:350` | 市场「我的配置」 | 已接 |

### 区块 D：弹窗内控件（`LibraryActions.tsx`）

| # | 控件 | 位置 | handler / 落点 | 状态 |
| --- | --- | --- | --- | --- |
| D1 | 恢复计划：组头「无动作」折叠开关 | `RestorePlanView.tsx:216-219` | `setSkipsOpen`（默认折叠，`:145`） | 已接 |
| D2 | 恢复计划：每个可展开文件行 | `RestorePlanView.tsx:254-257` | `toggle` → `api.snapshotFileDiff` → `POST …/snapshots/file-diff`（`routes.ts:75`） | 已接 |
| D3 | 恢复计划：取消 / 关闭 | `LibraryActions.tsx:515-516`、`:493-498` | `setPlan(null)`（`running` 时禁用） | 已接 |
| D4 | 恢复计划：执行（danger） | `:517-524` | `setConfirmRestore(true)`；无任何可执行动作时禁用（`planHasExecutableActions`） | 已接 |
| D5 | 执行确认：确认 | `:529-539` | `execute()` → `POST …/restore`（`routes.ts:73`，带 `planFingerprint`） | 已接 |
| D6 | 执行确认：取消 / Esc / 遮罩 | `ConfirmDialog` | `setConfirmRestore(false)` | 已接 |
| D7 | 报告：完成 / 关闭 | `:590-609` | `setReport(null)` | 已接 |
| D8 | 咨询：关闭（header + footer） | `:409-414`、`:426-428` | `setConsult(null)`（loading 时禁用） | 已接 |
| D9 | 查看与对比：关闭（header + footer） | `:575-587` | `setInspect(null)` | 已接 |
| D10 | 拉取/下载进度：关闭（header + footer） | `:434-483` | `setPull(null)`（`phase==='running'` 时禁用） | 已接 |
| D11 | 删除确认：确认 | `:543-572` | `doDelete()` 返回 Promise（弹窗自管 busy） | 已接 |
| D12 | 删除确认：取消 / Esc / 遮罩 | `ConfirmDialog` | `setConfirmDelete(null)` | 已接 |

### 区块 E：跨页与命令入口

| # | 入口 | 位置 | handler | 落点 | 状态 |
| --- | --- | --- | --- | --- | --- |
| E1 | 导航页签「产物库」 | `ConfigManagerSection.tsx:517-534` | `goto('library')` | `runStore.patch({panel})` | 已接 |
| E2 | ⌘K `go.library` | `ui/commands.ts:85` → `:420` | `goto('library')` | 同上 | 已接 |
| E3 | ⌘K `library.source.all` | `commands.ts:97` → `:424` | `openLibrarySource(null)` | 切页 + 落定筛选（`ConfigManagerSection.tsx:329-331`） | 已接 |
| E4 | ⌘K `library.source.snapshot` | `commands.ts:98` → `:425` | 同上 | `sourceFilter='snapshot'` | 已接 |
| E5 | ⌘K `library.source.backupFile` | `commands.ts:99` → `:426` | 同上 | `'backup-file'` | 已接 |
| E6 | ⌘K `library.source.remote` | `commands.ts:100` → `:427` | 同上 | `'remote-snapshot'` | 已接 |
| E7 | ⌘K `library.source.market` | `commands.ts:101` → `:428` | 同上 | `'market'` | 已接 |
| E8 | ⌘K `market.publish.open` | `commands.ts` → `:434` | `openTask('market',{subView:'myconfigs'})` | 市场「我的配置」 | 已接 |
| E9 | 首页指标卡 → 产物库对应来源 | `HomePanel.tsx:127` | `runStore.patch({panel:'library',library:{sourceFilter}})` | 同一筛选事实源 | 已接 |
| E10 | Task 面板「← 返回 {页面}」 | `ConfigManagerSection.tsx:620-630` | `closeTask()` | `runStore.patch({task:null})` | 已接 |
| E11 | 底栏状态条（有任务时变按钮） | `:699-719` | `openTask('runs')` | 运行中心 | 已接 |

---

## 4 触发条件与状态变化

### 4.1 什么在什么时候变

| 状态 | 位置 | 谁改它 | 何时 |
| --- | --- | --- | --- |
| `library.sourceFilter` | `run-store.ts:351` | 筛选 chip、⌘K 五条命令、首页指标卡、旧状态迁移（`run-store.ts:1198`） | 点 chip / 跑命令 |
| `library.query` | `:352` | 搜索框 `onChange` | 每次键入 |
| `library.sort` | `:353` | **无人写**（默认 `'time'`，`run-store.ts:760`；持久化 `:1094`；读 `LibraryPanel.tsx:160`） | — → A1 |
| `library.expandedKey` | `:355` | 行展开 `onToggle` | 点行头/展开按钮 |
| `library.pendingZip` | `:361` | `runStorePatchImport`（`LibraryActions.tsx:735-749`）、向导消费后置 null（`use-import-wizard-controller.ts:327`）、外部来源产包（`ConfigManagerSection.tsx:651-656`） | 行内「导入/拉取」、外部导入完工 |
| 四源 `SourceState` | `LibraryPanel.tsx:67-73` | 加载 effect + 重试 `localTick` + 外部 `refreshTick` | 首屏 / 重试 / 恢复·删除后 |
| `libraryAction`（待执行动作） | `ConfigManagerSection.tsx:158` | 行内 `onAction`；`LibraryActions.onDone` 置 null | 点行内动作 |
| `libraryPending`（行内忙态） | `:168` | `LibraryActions.onPendingChange`（`LibraryActions.tsx:145-147`） | 动作开始/收尾；**传 null 是硬要求**，否则该行永远转圈 |
| `libraryTick`（刷新信号） | `:160` | `onChanged`：恢复执行完、删除完成、拉取落地 | 动作收尾 |
| `task` | `run-store.ts` | `openTask` / `closeTask`；`task` 不持久化 | 开/关流程面板 |

### 4.2 关键条件分支（都是「不满足就不做」，不是提示）

- **重复派发防护**：`LibraryActions.tsx:329-335` 按 `target` 的**引用身份**记账（此前用 `Date.now()` 拼 key，面板任何一次重渲染都会让同一动作重复派发 —— 真机表现「点开查看与对比后再点行展开，弹窗又弹一次」）。
- **dry-run 代际**：`:150`、`:154-155`，快速连点时作废在途响应，晚到的结果不覆盖新选择。
- **执行前磁盘已变**：宿主回 `409 plan-changed` → 不执行，`toast` 提示重新预览（`:348-353`；文案 `locales/sessions.ts:122`）。
- **删除快照被恢复引用挡住**：宿主码 `snapshot-referenced-by-recovery` / `recovery-reference-unreadable` 映射成本地化文案（`:56-61`；文案 `sessions.ts:124-125`）。
- **加密备份不能查看**：`inspect` 命中 `encrypted` 徽章 → 不请求，直接给原因（`:229-232`；文案 `sessions.ts:107`）。
- **远端动作缺通道地址**：`remotePayload` 抛 `sync channel address is unavailable`（`:692-698`），四类远端动作（咨询 / 拉取 / 下载 / 删除）共用这一份判定，失败经 `redact` 上屏 + toast。
- **空态判据**：必须**四源全部落定**才敢说「没有」——`anySourcePending` 期间即便本机两源已就绪且为空也留在骨架态（`LibraryPanel.tsx:226-228`、`:285`），否则远端/市场行会晚几百毫秒冒出来。
- **计数只说眼前**：加密计数按 `filtered` 而非 `rows`（`:220`，真机反馈「切到本机快照后底部仍显示 1 个加密」）。

---

## 5 跳转与返回

| 从 | 动作 | 到 | 返回方式 |
| --- | --- | --- | --- |
| 任意页 | 点导航「产物库」/ ⌘K `go.library` | 产物库（保持上次 `sourceFilter`/`query`/`expandedKey`） | 点其它页签 |
| 产物库 | 行内动作 / ⋯ | **不离开页面**，弹窗覆盖（Modal 在 task 面板之外渲染） | 关闭键 / Esc / 遮罩 / 完成 |
| 产物库 | 底栏 4 按钮、行内导入/拉取/安装 | Task 面板（侧滑覆盖，页面仍挂载） | 「← 返回 {页面}」`ConfigManagerSection.tsx:620-630` |
| 产物库 + Task 面板 | 切到别的页 | 面板**收起但不销毁**（`task` 保留，`origin` 仍是 library） | 切回产物库 → 面板自动重开，进度/输入都在（`:505`） |
| 弹窗内动作完成 | 恢复 / 删除 / 拉取成功 | 留在原页 + 列表刷新（`refreshTick`） | — |

Esc 关闭只在只读 Task 视图开放（`runs` / `history` / `about`，`:626）；导入/市场/导出这类有未保存计划的流程不给 Esc 关（避免误丢密码/计划）。

---

## 6 已接线 / 未接线 / 异常 / 待确认

### 6.1 已接线（本文逐项验过）

- 四源加载 + 各自失败 + 重试（`LibraryPanel.tsx:107-148`、`:270-277`）
- 5 个来源筛选 + 1 个搜索 + 计数随源就绪才显示
- 行展开（鼠标 + 键盘双入口，aria 完整）+ 展开态持久化
- 四类行的动作矩阵全部落到真实 handler（§2.3）
- 7 个弹窗的开关与 disabled 条件（§区块 D）
- 4 条 Task 入口 + 入参传递（`pendingZip` / `marketId` / `subView`）
- 命令面板 7 条相关命令与壳层分发一一对应（`commands.ts` ↔ `runStore`/`openTask`，无孤儿 id）
- 跨页入口：首页指标卡带 `sourceFilter` 直达（`HomePanel.tsx:127`）

### 6.2 未接线（A 类）

**A1（实证，值得先定）排序能力有模型、无界面。**
`library.sort: 'time' | 'name'` 存在于 store（`run-store.ts:353`）、落盘（`:1094`）、迁移时校验（`:1646`）、被面板读取（`LibraryPanel.tsx:160`）并参与排序（`artifact-view.ts:356-372`），但**全仓没有任何写入点**，界面上也没有排序控件（筛选条只有 5 个 chip + 1 个搜索框）。⇒ 名称排序是死路径，用户永远只能看时间倒序。
代价：`library.sort` 的持久化字段与 `compareRows` 的 name 分支均为死代码（测试仍在跑）。

**A2（实证，三重断链）置顶能力从「枚举」到「路由」全断。**
① `ArtifactCapability` 仍含 `'pin' | 'unpin'`，文案也在（`artifact-view.ts:91`；`i18n.ts:384-385`），但**没有任何行 builder 产出它们**（四类 `capabilities` 见 §2.3）；② 快照行的展开详情仍有一行「置顶：是/否」（`artifact-view.ts:231`），徽章映射也留着 `pinned → info`（`ArtifactRow.tsx:30`）；③ 宿主侧 `setSnapshotPinned` 存在（`core/restore.ts:1595-1609`），但 `src/routes/snapshots.ts` 只有 4 条路由（`:36/:58/:209/:254`），**没有 `/snapshots/pin`** —— 而 `routes/consult.ts:28` 的注释还把它当作既有端点引用。
现状：置顶只能靠快照写盘时 `pinned` 字段（`restore.ts:1559` 透传），界面上**不可设置也不可取消**，徽章仅对历史数据可见。
注：`artifact-view.ts:222-223` 明确写着「置顶已移除（用户要求）」—— 所以「移除动作」是有意的；本文只登记**遗留物**（枚举 / 徽章 / 详情行 / core 函数 / 注释引用）未同步清理。

**A3（实证，小）`unreadable` 徽章永不产出。**
`ArtifactBadge` 含 `'unreadable'`，四态映射与文案都在（`ArtifactRow.tsx:33`、`i18n.ts:375`），但快照行 builder 只在 `pinned` 时推徽章（`artifact-view.ts:210-211`）。真实「快照目录读不出」走的是页面顶部 warn 条（`LibraryPanel.tsx:262-267`，数据来自 `snapshotsDetailed().unreadable`）。
⇒ 徽章分支是死枚举；两处表达同一事实，`unreadable` 这一档永远不会出现在行上。

**A4（实证，小）死文案键 2 个。**
`library.summary.count`（`i18n.ts:408`、`sessions.ts:133/272`）零使用点 —— 底栏在无筛选时**故意不显示合计**（`LibraryPanel.tsx:332-336` 注释：同一数字不在一屏出现两处）。`library.cap.pin` / `library.cap.unpin` 同上（随 A2）。`librarySummary()`（`artifact-view.ts:394-411`）在 `src/client/**` 零调用，只有单测用。

**A5（实证，小）`library.summary.encrypted` 之外的「未知体积」无界面表达。**
`librarySummary` 的 `unknownSize` / `bytes: null` 语义（「有一条没体积就不给合计」）在界面上没有落点 —— 底栏按设计不显示体积（`LibraryPanel.tsx:327`）。这属于有意收敛，登记在案以免后人以为漏了。

### 6.3 异常（B 类）

**B1（行为与标签不符，建议定口径）远端行「查看与对比」有写入副作用。**
按钮文案与模态标题都叫「查看与对比」（只读语义，`i18n.ts:381`、`LibraryActions.tsx:575`），但远端快照这一支会**先调 `/sync/download` 把快照落地成宿主 incoming 目录里的 ZIP**，再拿它做只读分析（`LibraryActions.tsx:236-252`、`:727-732`）。即：一次「只读」查看会在宿主侧产生文件。同样的落地也发生在「下载」与「拉取」上（那两处有进度 Modal 明示），**只有 inspect 这条没有任何提示**。

**B2（文案与页面语义不符，小）空态说的是「备份文件」。**
四源皆空时复用 `backupFiles.empty` =「暂无备份文件」（`LibraryPanel.tsx:293-302`、`locales/backup.ts:89`），而这一页同时装着快照/远端/市场。代码注释自承这是复用。筛选/搜索后的空态用的是 `library.emptyFiltered`「没有匹配的产物」，倒是准确的。

**B3（交互一致，无害）同一动作两种反馈并存。**
咨询失败时同时给 Modal 内的 Banner 与 toast（`LibraryActions.tsx:305-312`，注释解释「弹窗可能被立刻关掉」）；拉取失败同理（`:208-212`）。不是缺陷，登记以免被当重复渲染改掉。

**B4（竞态，已防）重建行闪烁。**
`refreshTick` 变化时若把源置回 loading 并清空 items，列表会卸载（滚动归零）—— 已用函数式更新保持旧数据（`LibraryPanel.tsx:107-117`）。改这里等于回退该修复。

### 6.4 已定案（D 类，2026-12-08 用户拍板：**四条全部按本文建议**）

> 下面每条保留原「建议」原文作为决定内容；设计稿已按此落地（`.tmp/design/library-page/`，六屏 20 状态）。
> **实现阶段尚未开工**：D2/D3 的代码侧改动（排序控件接线、清置顶残留四处）随实现一起做。

**D1 文案：产物库远端行的「拉取」是否要与同步页「从远端拉取」统一？**
现状：`library.cap.pull` =「拉取」（`i18n.ts:379`），语义是**取单份快照落地后再进导入向导**；同步页的「从远端拉取」是**通道级**把远端差异合并进本机。两者是不同动作。若统称，会把「单份快照落地」读成「整通道合并」。建议保持「拉取」但在弹窗正文里点明「拉取该快照并进入导入向导」（现文案 `library.pullTitle` / `library.pulling` 已部分表达）。

**D2 排序（对应 A1）：名称排序还做不做？** 做则需在筛选条右侧加一个排序控件；不做则删 `library.sort` 三处（store / 持久化 / 迁移校验）与 `compareRows` 的 name 分支。

**D3 置顶（对应 A2）：残留物是清还是补？** 清 = 删枚举成员 + 徽章映射 + 详情行 + 文案键（core 的 `setSnapshotPinned` 已无调用方）；补 = 加 `/snapshots/pin` 路由 + 客户端方法 + 行内动作。当前状态是「界面上留着痕迹但做不到」，最容易被当成 bug 报上来。

**D4 空态文案（对应 B2）：是否给产物库单独一条「暂无产物」？** 需要新文案键（zh 逐字保留、en 补齐），属 §i18n 规矩内的追加。

### 6.5 明确不是缺陷（已定案，别当 bug 改回去）

| 现象 | 依据 |
| --- | --- |
| 页首没有标题行、没有手动刷新按钮 | `LibraryPanel.tsx:232-233`：标题与页签重复、手动刷新与 `refreshTick` 重复（2026-10-04 用户要求） |
| 底栏不显示合计体积 | `:327`：只有备份文件有体积，求和会把「未知」混进「合计」 |
| 无筛选时底栏不显示总数 | `:329-331`：与上方「全部 N」同一个数，一个数字只出现一处 |
| 市场行没有「查看与对比」 | `artifact-view.ts:314-317`：与「安装」同入口（都开市场流程），2026-10-04 按用户要求移除 |
| 快照行没有独立的「查看差异」 | `artifact-view.ts:222`：查看差异 = 恢复的 dry-run，同入口 |
| 加密行没有「解锁」动作 | `artifact-view.ts:83-86`：解锁是导入的第一阶段，主操作文案切换、动作不变 |
| 远端行 ⋯ 里 4 项与备份文件对齐 | `artifact-view.ts:286-289`（2026-10-04 用户要求） |
| 列表首屏是骨架而非居中转圈 | `LibraryPanel.tsx:285-291`：行高与 `.artifactRowHead` 对齐，数据到货时从同一位置长出 |
| 空态卡必须吃满剩余高度 | `:293-302`（`.libraryEmptyFill`）：居中悬空曾被读成「这里坏了」 |

---

## 7 页面间流程（三条主流程）

### F1 备份文件 → 导入（最常见的入口）

```text
产物库行「导入」(ArtifactRow.tsx:147-161)
  → 壳层 setLibraryAction (ConfigManagerSection.tsx:479)
  → LibraryActions.dispatch case 'import' (LibraryActions.tsx:179-185)
      runStorePatchImport: 写 library.pendingZip {zipPath,name,containerType?}  (:735-749)
      onOpenTask('import') → task={kind:'import',origin:'library'}
  → ImportWizardView 挂载；控制器消费 pendingZip → 清空字段 (:314-327)
  → 向导 9 步（ui/types.ts:91-100）：select → analyzing → compatibility → preview
      →（preview 内 6 阶段 ui/flow.ts:15：conflicts → path-mapping → secrets → confirm）
      → importing → result
  → result 页「完成」按钮 (ImportWizardView.tsx:435) → onReset（范围为向导自身）
  → 关面板 = closeTask → 回产物库；只有恢复/删除/拉取会 bump libraryTick
```

注：导入完成后**不会**自动刷新产物库列表（`onChanged` 只挂恢复/删除/拉取），下一次进入或用其它动作才会看到新快照/新备份文件。

### F2 本机快照 → 恢复（带指纹的两次请求）

```text
行主操作「恢复」 → dispatch case 'restore' (:157-177)
  → Modal 打开 + 骨架 + 行内 pending='restore'
  → api.restoreSnapshot(id, dryRun=true) → POST …/restore（回 plan + changeSummary + planFingerprint）
  → RestorePlanView（分组：变更/删除/插件/人工/无动作；每文件可展开 → POST …/snapshots/file-diff）
  → 「执行」(danger) → ConfirmDialog → execute() (:337-357)
      api.restoreSnapshot(id, dryRun=false, planFingerprint) —— 指纹不符 ⇒ 宿主 409 plan-changed
    成功 → 报告 Modal + libraryTick++（列表重拉）
```

边界：无任何可执行动作时「执行」按钮禁用（`:519`）；`running` 期间关闭被禁（`:488/:497`）。

### F3 远端快照 → 拉取即导入 / 下载 / 咨询 / 删除（共用「先取通道载荷」）

```text
任一远端动作 → remotePayload() (:692-698)
  syncApi.status({workDirDetail:false}) → resolveRemoteChannelPayload (:659-690)
    优先 lastSyncChannel / transport.type，未就绪按 SYNC_CHANNEL_ORDER 顺延
  无可用通道 ⇒ throw（四类动作同一份失败文案）
├─ 咨询：POST …/consult（type:'remote-snapshot', 带通道载荷）
├─ 拉取：POST …/sync/download → {zipPath} → pendingZip → 导入向导
├─ 下载：POST …/sync/download → api.download(zipPath)（Blob + a download）
└─ 删除：POST …/sync/snapshot-delete（只动远端；命中「当前基线」时弹窗多一个警告盒 :566-571）
```

进度反馈：拉取/下载共用一个**阻塞式 Modal**（遮罩 + focus trap + 不定态进度条），因为宿主 `/sync/download` 是一次 RPC、不回报分区级进度 —— 所以只表达「在动」，**不编造百分比**（`:465-475`）。

---

## 8 复验口径

```bash
# 页面与四源加载
rg -n "snapshotsDetailed|listBackupFiles|snapshotsList|browse\(\)" src/client/library/LibraryPanel.tsx

# 动作矩阵（唯一事实源）
rg -n "capabilities: \[" src/ui/artifact-view.ts

# 动作实现与端点
rg -n "case 'restore'|case 'import'|case 'pull'|case 'install'|case 'inspect'|case 'download'|case 'consult'|case 'delete'" src/client/library/LibraryActions.tsx
rg -n "snapshots:|restore:|snapshotDelete:|snapshotFileDiff:|backupFiles:|backupFilesDelete:|consult:" src/client/common/routes.ts

# 断链三处
rg -n "sort: 'time' | 'name'|library\.sort" src/client/run-store.ts src/client/library/LibraryPanel.tsx   # A1
rg -n "'pin'|'unpin'|pinned" src/ui/artifact-view.ts src/routes/snapshots.ts src/core/restore.ts              # A2
rg -n "unreadable" src/ui/artifact-view.ts src/client/library/ArtifactRow.tsx                                 # A3

# 文档守卫（新增本文件后必须 0 违规）
npm run check:all
```

---

## 9 实现状态（2026-12-08）

用户 2026-12-08 拍板「D1–D4 全部按默认方案」，随后追加一条：**D1 + B1 的弹窗文案不做**。
落地结果：

| 条目 | 状态 | 落点 |
| --- | --- | --- |
| D2 排序（A1） | **已接线** | `LibraryPanel.tsx` 筛选条右侧「时间倒序 / 名称」切换 ↔ `library.sort`（`run-store.ts:353`，持久化 `:1094`）；样式 `.libraryFilterRow` / `.librarySort`（`config-manager.module.css`）；文案 `library.sort.time` / `library.sort.name` / `library.sort.hint` |
| D3 置顶（A2） | **已清** | `ArtifactCapability` 去掉 `pin` / `unpin`、`ArtifactBadge` 去掉 `pinned`、`ARTIFACT_*_LABEL_KEY` 去映射、`snapshotRow` 去徽章与「置顶：是/否」详情行、`ArtifactRow.tsx` 的 `BADGE_KIND` 去 `pinned` |
| D4 空态（B2） | **已换** | `library.empty` + `library.emptyHint`（zh/en），`LibraryPanel.tsx` 不再借用 `backupFiles.empty` |
| D1 拉取弹窗文案 | **不做**（用户决定） | 弹窗正文保持现状 |
| B1 远端 inspect 落地提示 | **不做**（用户决定） | 副作用仍在：远端行「查看与对比」会先 `/sync/download` 落地一份 ZIP 到宿主机临时区（`LibraryActions.tsx:236-252`）。**已知限制**，未加提示 |

边界与遗留（都是有意为之，别当漏项）：

1. **`SnapshotMeta.pinned` 字段保留、界面不读**（`artifact-view.ts` 的 `SnapshotInput.pinned` 带注释）。`core/restore.ts` 的 `setSnapshotPinned` 与单测也保留 —— 但**无生产调用方**、**无 `/snapshots/pin` 路由**；要恢复置顶必须先补路由与客户端方法，别只接一半（注释已写进函数头）。
2. **4 个文案键保留**：`library.badge.pinned` / `library.cap.pin` / `library.cap.unpin` / `library.detail.pinned`。原因是 `src/core/engine-locale.test.ts` 冻结既有键指纹（只许追加），删键即违规；它们是死键，**不要再引用**。
3. **A3 的另一半仍未做**：`unreadable` 徽章依然永不产出（真事实走页面顶部 warn 条）。属 PROPOSED，未在本轮处理。
4. **A4 死键**：`library.summary.count` 仍无使用点（底栏按设计不显示合计）。保留。

验证（真实退出码）：`npm run typecheck` 通过；`npm test` 7981 pass / 0 fail；`npm run build` 通过（`TEMP` 必须指 `.tmp/buildtmp`，用系统 Temp 会因 `rolldown-plugin-dts` 建目录被拒而失败 —— 与代码无关，见 `docs/evidence/git-and-release.md`）。
