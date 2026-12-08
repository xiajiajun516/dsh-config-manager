# 阶段 1 · 45 屏 ↔ 真实代码 映射表

> 产物：`screen-map.md`（人读）+ `screen-map.json`（机器读，其他五个成员按它查活）。
> 作者：重构审计 · 2026-12-08 · 唯一派活方：重构总队长。
> 校验：本文件由 `screen-map.json` 同源生成，生成前逐行验过「落点文件存在 + export 可 grep + 屏文件存在 + Stitch 引用存在」，退出码见阶段报告。

## 已知视觉风险

### 配置市场（7 屏）（只有 Stitch 稿）

- **风险**：这 7 屏**只有 Stitch 稿**（`.stitch-refactor/out/`），设计台 `.tmp/design/` 里没有对应屏。做市场的人视觉依据与其余五人**不同档**。
- **涉及屏**：`T-04`、`T-05`、`D-34`、`D-35`、`D-36`、`D-37`、`D-38`
- **裁决**：2026-12-08 重构总队长裁决：**不补设计台稿**（Stitch 与原 45 屏同源同生成器，视觉语言一致；补 7 屏 ≈ 一天以上，会堵住市场这条线）。等四个页做完再回头补。
- **怎么做**：视觉取 `T-04.html` / `T-05.html` / `D-34..D-38.html`；结构与文案仍按真实组件（`MarketPanel.tsx:189` / `MyConfigsView.tsx:111` / `MarketImportReview.tsx:94` / `MyConfigsWizard.tsx:50` / `MyConfigsInstall.tsx:39` / `MyConfigsList.tsx:48`）。**不要因为「设计台里找不到」就跳过这 7 屏。**

## 0. 先回答核心问题：5 个设计空间 ≠ 5 个页面

真实插件只有 **4 个页 id**，代码是唯一判据（`src/client/run-store.ts`）：

```ts
export type PanelId = 'home' | 'library' | 'sync' | 'environment'
export type TaskKind = 'export' | 'import' | 'market' | 'runs' | 'history' | 'about' | 'sync-merge'
```

`ConfigManagerSection.tsx` 的 `NAV_ITEMS` 也只有 **4 项**（home / library / sync / environment）。所以 5 个设计空间的真实身份是：

| 设计空间 | 屏数 | 真实身份 | 依据 |
| --- | --- | --- | --- |
| `home-page` | 7 | 首页（`PanelId='home'`）+ 它发起的 3 个流程面板（export / import / foreign）与 2 个弹窗 | NAV_ITEMS[0]；TaskKind 联合类型 |
| `library-page` | 6 | 产物库（`PanelId='library'`）+ 5 个行内弹窗 | NAV_ITEMS[1] |
| `sync-page` | 13 | 同步（`PanelId='sync'`）的单页多态 | NAV_ITEMS[2] |
| `three-pages` | 7 | **不是页**：`runs`（运行中）/ `history`（迁移历史）/ `about`（关于）三个**流程面板** + 首页局部稿 | `TaskKind='runs'\|'history'\|'about'`；三者由 `TaskShell` 全宽覆盖内容区，**没有自己的 PanelId** |
| `environment-page` | 12 | 环境（`PanelId='environment'`）的**两个子视图**：`subView='list'`（档案）/ `subView='maintenance'`（恢复/维护） | `run-store.ts` 的 `subView: 'list' \| 'maintenance'`；`ConfigManagerSection.tsx:339` 切视图 |

三条结论，后面五个人都按这个对：

1. **`three-pages` 是三个 flow panel，不是三个页。** 它们是 `TaskShell` 承载的只读面板，`origin` 记着从哪页发起（切走收起、切回续做）。改它们不碰导航、不碰页 id。
2. **「环境」一个页 id 里塞了两个视觉空间。** P-04（档案）与 P-05（维护与诊断）不是两页，是 `subView` 两态；**做这两屏的人必须先约定切视图那一条的状态归属**，否则会各写一套导航。
3. **`design space 数 = 5` 只是画布分组，不是架构分组。** 按空间分工 = 按画布分工；按 `PanelId`/`TaskKind` 分工才是按代码分工。

## 1. 映射方法（三跳，缺一跳都不算）

```text
第 1 跳  屏文件            .tmp/design/<space>/*.html   （45 个，实测）
第 2 跳  设计说明/登记     <space>/{README.md,page-settings.json,build-pages.mjs,REDESIGN.md}
第 3 跳  真实组件 + 样式   src/client/**/*.tsx + config-manager.module.css 的行号与所属节
```

- 第 1 跳用 `node .tmp/audit/scan-mockups.mjs` 扫（标题 / `<h1>` / 引用的 CSS / 类名前缀命中），**不用 PowerShell 读 HTML**（本环境 PS 读 UTF-8 中文会乱码）。
- 第 2 跳以各空间 README 的「控件 → 真实控件 → 路由」表为准；`page-settings.json` 只提供画幅，不提供落点。
- 第 3 跳用 `node .tmp/audit/styles-map.mjs` 从组件里的 `css.*` 键反查 `module.css` 的**实际行号与所属节头**，46 个组件、0 悬空键（唯一例外 `TaskShell` 的 `css.spacer`，见 §6）。

## 1.1 同屏多态被拆成多文件 —— 重构时不能当两个页面

（补充：重构总队长，2026-12-09，来自基准图集实测 45 屏 / 131 状态）

45 屏里 **16 屏没有 `dsh-states`**，其中 15 屏是「本来就只有单场景」（环境页 11 屏是 11 个独立场景：health / profiles / repair / rollback / space…；`sync-diff` / `sync-push-preview` / `sync-banners` / `sync-channel-menu` 是纯展示片段）。

**但有 1 对是例外，必须按「一个组件两个 state」做**：

| 文件对 | 关系 | 正确做法 | 错误做法 |
| --- | --- | --- | --- |
| `env-health.html` + `env-health-attention.html` | **同一屏的两态**（`attention` = 有恢复事项待处理） | 一个组件 + `state: 'ok' \| 'attention'` | 两个独立页面 / 两个路由 |

判断依据：`env-health-attention` 与 `env-health` 的槽位结构、区块顺序、卡内字段完全一致，只有顶部状态带与「需处理」徽章不同 —— 这是状态差异，不是页面差异。设计者用两个文件表达两态（省去在同文件里写 `data-state` 分流），重构时**必须合回一个组件**。

同类风险提醒：`env-repair` / `env-repair-layout` / `env-repair-sessions`、`env-rollback` / `env-rollback-preview` 是**三组独立场景**（各自的区块结构不同），不是同屏多态，可以分别做。

**给环境页重构的验收点**：`env-health-attention` 落地时，`grep` 不到第二个页面级组件、只有一个 `EnvironmentHealth` 带 state 分支 —— 否则就是做成了两个页面。

## 2. 主表：45 屏

状态口径：`已实现` = 落点组件在、屏上内容都有真实数据源；`部分` = 落点在但屏上有一部分是新形态/未接线；`缺失` = 真实代码里没有这条能力；`多屏合一` = 本屏没有独立落点，与同空间另一屏共用同一组件。

| 屏 ID | 屏标题 | 空间 | 私有 CSS | 真实落点（路径 :: 导出） | 状态 | 证据 |
| --- | --- | --- | --- | --- | --- | --- |
| HP-01 | 首页（控制中心） | `home-page` | home-ui.css | `src/client/home/HomePanel.tsx` :: `HomePanel`<br>`src/client/common/ui.tsx` :: `Card` | **已实现** | HomePanel.tsx:157 为首页唯一入口；状态条 / 动作工具栏 / 活动卡 / 磁盘卡 / 备份位置卡 / 分区构成卡六块在 module.css §7（3443/3563/3627/3644/4001/4139）逐块有节；鉴 STATUS：状态条四指标段来自 true 数据（§7 3443 注释「可点击导航」）。 |
| HP-02 | 定时备份 · 选择 | `home-page` | home-ui.css | `src/client/home/BackupScheduleCard.tsx` :: `BackupScheduleCard`<br>`src/client/home/BackupSectionsPicker.tsx` :: `BackupSectionsPicker` | **已实现** | HomePanel.tsx:662 渲染 `<BackupScheduleCard>`、Modal 壳在 :650（**pages.md 原写 `:576`，现已漂移到活动卡的列头文案**，见附录 C）；分区勾选那一块是 BackupSectionsPicker.tsx:82；两卡样式落在 §6 Overlays 2779-2964 与 §3 Primitives。 |
| HP-03 | 导出 | `home-page` | home-ui.css | `src/client/export/ExportView.tsx` :: `ExportView` | **已实现** | TaskKind='export'（run-store.ts PanelId/TaskKind 段）；ExportView.tsx:87；样式 §9 Page: Export / Import 4327 起。 |
| HP-04 | 选择要导出的内容 | `home-page` | home-ui.css | `src/client/common/ContentPicker.tsx` :: `ContentPicker` | **已实现** | ExportView.tsx:548 渲染 `<ContentPicker>`、开关在 :530 `open={pickerOpen}`（**原写 `:471` 已漂移到 includeSecrets 的 label**，见附录 C）；ContentPicker.tsx:136。 |
| HP-05 | 导入（选择备份文件） | `home-page` | home-ui.css | `src/client/import/ImportWizardView.tsx` :: `ImportWizardView`<br>`src/client/import/import-wizard-steps.tsx` :: `SelectStep`<br>`src/client/import/import-wizard-steps.tsx` :: `AnalyzingStep` | **已实现** | TaskKind='import'；ImportWizardView.tsx:781 承载 9 步向导，第 1-2 步是 SelectStep / AnalyzingStep（import-wizard-steps.tsx 543 行）；本屏对应 Stitch 的 T-02a + T-02b 两屏（一屏两态）。 |
| HP-06 | 导入 · 决策详情（解决冲突） | `home-page` | home-ui.css | `src/client/import/import-wizard-steps.tsx` :: `ConflictsStage`<br>`src/client/import/ConflictList.tsx` :: `ConflictList` | **已实现** | import-wizard-steps.tsx:243 ConflictsStage；决策页分组样式在 module.css 4808（「决策页分组（T3，2026-11-28）」）；ConflictList.tsx 291 行提供逐条裁决行。 |
| HP-07 | 从其它 agent 导入 | `home-page` | home-ui.css | `src/client/import/ForeignImportView.tsx` :: `ForeignImportView` | **已实现** | ForeignImportView.tsx:114；独立一节 §16 Page: Foreign agent import（6704-6842，139 行）。 |
| LB-01 | 产物库 | `library-page` | library-ui.css | `src/client/library/LibraryPanel.tsx` :: `LibraryPanel`<br>`src/client/library/ArtifactRow.tsx` :: `ArtifactRowView`<br>`src/client/library/ArtifactDetail.tsx` :: `ArtifactDetail` | **部分** | LibraryPanel.tsx:76 / ArtifactRow.tsx:79 均在；但 2026-12-08 用户定案的「列表 = 时间线（左竖轴 + 来源色轴点）」在代码里零命中（grep timeline\|axis 于 ArtifactRow/LibraryPanel 均 false），属待实现形态差异，不是缺组件。 |
| LB-02 | 恢复计划（双栏 diff） | `library-page` | library-ui.css | `src/client/library/RestorePlanView.tsx` :: `RestorePlanView`<br>`src/client/common/DiffTable.tsx` :: `DiffTable` | **部分** | RestorePlanView.tsx:139 + DiffTable.tsx；现有样式是「git 风格恢复预览：分组行 + 左右双栏逐行对照」（5551），而 library-page/README 定的新形态是「逐行差异**行内展开**、单列、红减绿增」——需按 README 改，不是重建。 |
| LB-03 | 迁移前咨询 | `library-page` | library-ui.css | `src/client/consult/ConsultCard.tsx` :: `ConsultCard`<br>`src/client/library/LibraryActions.tsx` :: `LibraryActions` | **已实现** | ConsultCard.tsx:23；入口 LibraryActions.tsx:118，`:422` 渲染 `<ConsultCard>`（**pages.md 原写 `:396` 已是空行**，见附录 C）；样式 8516（「D-03 迁移前咨询」）。 |
| LB-04 | 查看与对比（备份内容） | `library-page` | library-ui.css | `src/client/library/BackupInspectView.tsx` :: `BackupInspectView` | **已实现** | BackupInspectView.tsx:23（94 行）；入口 `:582` 渲染 `<BackupInspectView>`（**原写 `:542` 已漂移到远端删除的注释**）；样式 8617（「D-05 备份内容查看」）。 |
| LB-05 | 删除确认（含远端快照） | `library-page` | library-ui.css | `src/client/library/LibraryActions.tsx` :: `LibraryActions`<br>`src/client/common/ConfirmDialog.tsx` :: `ConfirmDialog` | **已实现** | 两态（删文件 / 删远端快照）由 LibraryActions.tsx:118 同一组件按类型分流；「当前基线」注意盒样式 8705（「D-07 删除确认里的『当前基线』注意盒（稿 D-07:214-219）」）。 |
| LB-06 | 拉取进度 | `library-page` | library-ui.css | `src/client/library/LibraryActions.tsx` :: `LibraryActions` | **已实现** | LibraryActions.tsx:118；进度条为不定态（library-page/README：「宿主不回报分区级进度，不编百分比」，对应 LibraryActions.tsx:465-475）；样式 8562（「D-04 拉取 / 下载」）。 |
| SY-01 | 同步主页（8 态） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/SyncPanel.tsx` :: `SyncPanel`<br>`src/client/sync/SyncChannelEntryCard.tsx` :: `SyncChannelEntryCard`<br>`src/client/sync/SyncChannelSection.tsx` :: `SyncChannelSection` | **部分** | SyncPanel.tsx:328（1550 行）承载页面；样式 8726（「W2 同步屏（P-03）」）。差三处：①「先看差异」无客户端方法（sync-api.ts 中 v2/diff 命中 0）；②「取消同步」**端点与客户端方法都已存在**（sync-api.ts:1251 SyncApi.cancel），缺的只是 UI 入口——sync-page/README「需新增端点或复用 /sync/cancel」这句已落后；③设备视图实为 SyncV2Devices.tsx（76 行，由 SyncV2Section 渲染），README 记『无对应』同样落后。 |
| SY-02 | 通道卡 + ⋯ 菜单 | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/SyncChannelEntryCard.tsx` :: `SyncChannelEntryCard`<br>`src/client/common/MoreMenu.tsx` :: `MoreMenu` | **已实现** | SyncChannelEntryCard.tsx:21（243 行）；菜单项五条（改配置/同步内容/自动同步/重试未落地/断开）对应的入口在 SyncPanel.tsx 内；sync-page/README「页面级控件覆盖情况」表逐项标了已覆盖。 |
| SY-03 | 通道配置（6 态：git / git-pick / git-new / webdav / s3 / gist） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/ChannelConfigDialog.tsx` :: `ChannelConfigDialog` | **已实现** | ChannelConfigDialog.tsx:61（482 行）；配套 SyncRepositoryPicker.tsx 248 行摊仓库下拉；静默保存回执有专节 1743。 |
| SY-04 | 自动同步（3 态） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/AutosyncCard.tsx` :: `AutosyncCard`<br>`src/client/sync/AutoApplyPickerDialog.tsx` :: `AutoApplyPickerDialog` | **已实现** | AutosyncCard.tsx:82（297 行）+ AutoApplyPickerDialog.tsx:69（182 行，对应第 3 态 pick）；无对应 Stitch 屏（D 系列未单出此屏）。 |
| SY-05 | 同步设置（3 态：内容 / 加密 / 选择会话） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/SyncSettingsDialog.tsx` :: `SyncSettingsDialog` | **已实现** | SyncSettingsDialog.tsx:57（378 行）；样式两处 8818（同步设置弹窗）+ 8858（行式设置页 D-39）；pages.md 把 D-39 标为唯一 done 的同步屏。 |
| SY-06 | 工作副本（2 态：正常 / 地址不匹配） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/WorkDirCard.tsx` :: `WorkDirCard` | **已实现** | WorkDirCard.tsx:35（147 行）；嵌入通道卡而非独立菜单项（页内区块，surface 记 page）；重新克隆确认在 `:135` `<ConfirmDialog>`、开关 `:45` `recloneOpen`（**原写 `:137` 落在 `danger` 属性行**）。 |
| SY-07 | 推送预览 | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/PushPreviewCard.tsx` :: `PushPreviewCard` | **已实现** | PushPreviewCard.tsx:23（73 行）+ PushReportSections.tsx 35 行；入口 SyncPanel.tsx:1462；体积阈值常量 PUSH_PREVIEW_WARN_UNIT_BYTES / PUSH_PREVIEW_WARN_TOTAL_BYTES 在 sync-view.ts。 |
| SY-08 | 提示条（5 类） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/UnreadableSnapshotsBanner.tsx` :: `UnreadableSnapshotsBanner`<br>`src/client/common/ui.tsx` :: `Banner` | **多屏合一** | 五类提示条没有独立落点，全部由 SyncPanel 在页面顶部按状态渲染（SyncPanel.tsx 引用 UnreadableSnapshotsBanner 3 处）；四态底色由 common/ui.tsx 的 Banner 提供（样式 1782「横幅（四态；紧凑）」）；其余文案键在 sync-view.ts（gistSessionsRiskKey / privateRepoHint / cloudIssueKey）。→ 与 SY-01 同一落点。 |
| SY-09 | 差异确认（逐项裁决） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/SyncConfirmView.tsx` :: `SyncConfirmView` | **已实现** | SyncConfirmView.tsx:102（621 行）；样式 5333（「一键同步差异确认：单条待确认项（2026-10）」）；批量裁决判据 isBulkDecidable 在 sync-view.ts（与 AGENTS.md 的一键同步硬规则同源）。 |
| SY-10 | 差异预览（v2 diff） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/sync-api.ts` :: `SYNC_CREDENTIAL_REF` | **缺失** | **宿主端已实现**：`src/routes/sync-v2.ts:495` 就是 `POST /api/dsh-config-manager/sync/v2/diff`，走 `port.previewDiff(groupId)` → `projectDiff`（接线矩阵见同文件 `:10` 与 `:736`）。缺口纯在客户端——`sync-api.ts` 与 `common/routes.ts` 对 `v2/diff` 均命中 0。⇒ **不需要开票，只需补客户端方法 + 这一屏的 UI**。targets 只列了将要扩展的文件，不代表已实现。 |
| SY-11 | 冲突详情 | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/SyncMergeTask.tsx` :: `SyncMergeTask`<br>`src/client/sync/SyncConfirmView.tsx` :: `SyncConfirmView` | **部分** | 落点已从 Modal 搬到任务面板：`merge-view.ts:5/14` 注释明写「原先与之并存的 MergeModal + MergePreviewView」已删，改用 SyncMergeTask（TaskKind='sync-merge'，SyncMergeTask.tsx:46 渲染 SyncConfirmView）。**pages.md D-13 指向的 `sync/MergeModal.tsx` + `MergePreviewView.tsx` 两个文件已不存在** —— 那份清单（2026-11-10）已过期。冲突详情是合并任务页的一态，不是独立弹窗。另：`v2/conflict` 端点在 `sync-v2.ts:554` **已实现、客户端零引用**（见附录 D）。 |
| SY-12 | 回到某一版（快照回滚） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/SyncPanel.tsx` :: `SyncPanel` | **多屏合一** | 没有独立的「回到某一版」页面：它是 sync-main 的 snapshot 下拉态（sync-page/README 状态表 `snapshot`：「该下拉**向上展开**（同一张卡，不跳页）」），选中即 POST /sync/sync 带 snapshotId，实现在 SyncPanel.tsx 的 1284-1327 动作行。→ 与 SY-01 同一落点。另：`v2/undo` 端点在 `sync-v2.ts:573` **已实现、客户端零引用**（见附录 D），ready-made 的「回退」语义不要另造。 |
| SY-13 | 任务队列（Sync 2.0） | `sync-page` | sync-ui.css（共用层，本空间无私有层） | `src/client/sync/v2/SyncV2Section.tsx` :: `SyncV2Section`<br>`src/client/sync/v2/SyncV2TaskProgress.tsx` :: `SyncV2TaskProgress`<br>`src/client/sync/v2/SyncV2Dashboard.tsx` :: `SyncV2Dashboard`<br>`src/client/sync/v2/SyncV2Devices.tsx` :: `SyncV2Devices` | **已实现** | SyncV2Section.tsx:76（240 行）按序渲染 SyncV2Dashboard / SyncV2Devices / SyncV2TaskProgress / SyncV2TaskRow / SyncV2Unavailable；被 SyncPanel 引用 3 处。样式是**独立追加块** 9069-9234（「Sync 2.0 视图层（WS-F）」），挂在「§? 覆盖面体检卡（S8）」节头之后。 |
| TP-01 | 运行中（运行中心） | `three-pages` | tp-ui.css | `src/client/common/RunsCenter.tsx` :: `RunsCenter` | **已实现** | TaskKind='runs'（run-store.ts）；RunsCenter.tsx:67（458 行）；样式 3077 起的 Overlays 长块 + §10-13 过渡页 6039 之后的运行中块。three-pages/README 记录了 2026-12-08 改名「活动 → 运行中」。 |
| TP-02 | 运行中 · 终止导入决策 | `three-pages` | tp-ui.css | `src/client/common/RunsCenter.tsx` :: `RunsCenter`<br>`src/client/common/ConfirmDialog.tsx` :: `ConfirmDialog` | **已实现** | 取消确认 Modal 在 `:378` `<Modal title={t('runs.cancelTitle')}>`（**原写 `:307` 已漂移到等待态文案**，见附录 C）；本屏是 RunsCenter 上的一个 Modal（surface=modal），落点与 TP-01 同一组件。 |
| TP-03 | 迁移历史 | `three-pages` | tp-ui.css | `src/client/history/HistoryPanel.tsx` :: `HistoryPanel` | **已实现** | TaskKind='history'；HistoryPanel.tsx:69（486 行）；骨架样式 6098（「迁移历史加载骨架（2026-11-14）」）；字典 history/history-locales.ts 173 行。 |
| TP-04 | 关于 | `three-pages` | tp-ui.css | `src/client/about/AboutPanel.tsx` :: `AboutPanel` | **已实现** | TaskKind='about'；AboutPanel.tsx:84（359 行）+ about-view.ts 255 行纯函数；纯函数有单测，UI 只装配。 |
| TP-05 | 关于 · 更新到新版本 | `three-pages` | tp-ui.css | `src/client/about/PluginUpdateDialog.tsx` :: `PluginUpdateDialog` | **已实现** | PluginUpdateDialog.tsx:58（187 行）；样式 2965（「插件自更新弹窗（『新版本 → 立即更新』，2026-10）」）；失败码映射在 plugin-update-view.ts。 |
| TP-06 | 关于 · 更新内容 | `three-pages` | tp-ui.css | `src/client/about/ReleaseNotesDialog.tsx` :: `ReleaseNotesDialog`<br>`src/client/about/ReleaseBody.tsx` :: `ReleaseBody` | **已实现** | ReleaseNotesDialog.tsx:81 + ReleaseBody.tsx:**103**（原写 `:114` 是文件末行 `}`）；Markdown 结构化块样式 6369（「更新日志（ReleaseBody 结构化 Markdown 块 / ReleaseNotesDialog 卡片流）」）；解析在 release-notes-view.ts 364 行。 |
| TP-07 | 首页 · 最近活动（局部稿 X1） | `three-pages` | tp-ui.css + tp-x1.css + home-ui.css（跨两层） | `src/client/home/HomePanel.tsx` :: `HomePanel`<br>`src/client/history/HistoryPanel.tsx` :: `HistoryPanel` | **部分** | 落点是首页活动卡（§7 3627），但本屏新增两件东西在代码里没有：①数据来源标注「来自迁移历史」；②「查看全部」按钮（`data-go="task.kind=history"`）。three-pages/README 明确「首页『最近活动』的数据来自迁移历史…跳运行中心 = 一行都对不上」，故必须接 TaskKind='history' 而非 runs。→ 改 HomePanel，不是新建页。 |
| EV-01 | 环境 · 档案（列表） | `environment-page` | env-ui.css | `src/client/environment/EnvironmentPanel.tsx` :: `EnvironmentPanel`<br>`src/client/task/TaskShell.tsx` :: `TaskShell` | **已实现** | PanelId='environment' 且 profiles 切片 subView='list'（run-store.ts）；EnvironmentPanel.tsx:127（981 行）；行样式 `.profileRow` 等 12 个选择器在 6225-6290 —— **注意它们寄居在「§10-13 过渡页样式」节头之下**（6039），注释还写着「迁移历史加载骨架」，节头与内容不符。 |
| EV-02 | 环境 · 档案 · 抽屉 | `environment-page` | env-ui.css | `src/client/environment/EnvironmentPanel.tsx` :: `EnvironmentPanel` | **已实现** | 同一组件内的详情态：EnvironmentPanel.tsx 的 `detail / detailLoading / detailError` 三态 + 详情抽屉是 `:786` `<Modal open={state.selectedName !== null} wide>`（**原写 `:742` 已漂移到图标按钮可辨识性的注释**，见附录 C）；复制/改名/删除三个行内动作在 P07 行（env README §四）。 |
| EV-03 | 环境 · 健康（空/健康态） | `environment-page` | env-ui.css | `src/client/recovery/RecoveryPanel.tsx` :: `RecoveryPanel`<br>`src/client/recovery/CoverageAuditCard.tsx` :: `CoverageAuditCard` | **已实现** | 维护与诊断 = 同一页的另一个子视图：`runStore.patch({ panel:'environment', profiles:{ subView:'maintenance' } })`（ConfigManagerSection.tsx:339，⌘K `maintenance.open` 同路）；RecoveryPanel.tsx:226（1011 行）。四张诊断卡（磁盘/覆盖面/会话体检/回滚）各有组件，覆盖面体检卡样式 8928（141 行）。 |
| EV-04 | 环境 · 健康（有事态） | `environment-page` | env-ui.css | `src/client/recovery/RecoveryPanel.tsx` :: `RecoveryPanel` | **已实现** | 同一子视图的事态分支；横幅规格来自 recovery-view.ts 的 `recoveryBannerSpec` / `recoveryBlockReason`（378 行纯函数，有单测）。 |
| EV-05 | 环境 · 事故处置 | `environment-page` | env-ui.css | `src/client/recovery/RecoveryPanel.tsx` :: `RecoveryPanel`<br>`src/client/recovery/incident-api.ts` | **已实现** | RecoveryPanel.tsx:226 内四个确认弹窗开关（confirmOpen / dismissOpen / retryOpen / lockConfirmOpen）+ recovery/incident-api.ts；四个确认弹窗在 `:932 / :947 / :960 / :975`（`<ConfirmDialog>`），恢复执行开关 `:234` `confirmOpen`（**原写 `:851` 已漂移到救援态徽章**，见附录 C）。 |
| EV-06 | 环境 · 空间（磁盘占用） | `environment-page` | env-ui.css | `src/client/environment/maintenance/DiskUsageCard.tsx` :: `DiskUsageCard` | **已实现** | DiskUsageCard.tsx:40（305 行）；分区行样式见 §7 3692（「磁盘明细：单行式分区行（2026-11-14）」）与清理块 3759；本屏只有分区与清理入口，不含覆盖面（实测 env-space.html 无「覆盖面」字样）。 |
| EV-07 | 环境 · 空间 · 清理确认 | `environment-page` | env-ui.css | `src/client/environment/maintenance/DiskUsageCard.tsx` :: `DiskUsageCard`<br>`src/client/common/ConfirmDialog.tsx` :: `ConfirmDialog` | **已实现** | 清理确认在 `:293` `<ConfirmDialog>`（**原写 `:280` 落在清理按钮的 `variant` 行**，见附录 C）；清理候选只含可重建区 + 显式勾选的过期导出（AGENTS.md 硬规则，snapshots/sync 永不进候选）。 |
| EV-08 | 环境 · 修复（恢复流程） | `environment-page` | env-ui.css | `src/client/recovery/RecoveryPanel.tsx` :: `RecoveryPanel` | **已实现** | environment-page/README §五 口径：维护子视图的标题是「恢复」（真实 `view.recovery`），不是「维护与诊断」；RecoveryPanel.tsx:226 + recovery-view.ts 的 `toRecoveryView` / `toRecoveryPreviewView`。 |
| EV-09 | 环境 · 修复 · 布局归位 | `environment-page` | env-ui.css | `src/client/recovery/SessionLayoutSection.tsx` :: `SessionLayoutSection` | **已实现** | SessionLayoutSection.tsx:59（284 行）；二次页标题用 `.p-repairhead h1`（environment-page/README 记 build-redesign.mjs:206，15px）。 |
| EV-10 | 环境 · 修复 · 会话体检 | `environment-page` | env-ui.css | `src/client/recovery/SessionHealthDialog.tsx` :: `SessionHealthDialog`<br>`src/client/recovery/SessionHealthCard.tsx` :: `SessionHealthCard` | **已实现** | SessionHealthDialog.tsx:79（665 行）+ SessionHealthCard.tsx:**41**（原写 `:134` 是文件末行 `}`）；专节 §16 会话体检弹窗（7658-7972，315 行，内含概览/区块头/行卡/计划结果四段）。 |
| EV-11 | 环境 · 修复 · 回滚台账 | `environment-page` | env-ui.css | `src/client/recovery/RollbackCard.tsx` :: `RollbackCard` | **已实现** | RollbackCard.tsx:106（1004 行，全库第二大组件）；专节 §17 Rollback points（7379-7657）；开关 `recovery/rollback-enabled.ts`。 |
| EV-12 | 环境 · 修复 · 回退预览 | `environment-page` | env-ui.css | `src/client/recovery/RollbackCard.tsx` :: `RollbackCard`<br>`src/client/recovery/RollbackFileChanges.tsx` :: `RollbackFileChanges` | **已实现** | 预览弹窗在 `:563` `<Modal title={t('rollback.dialog.title')} wide>`（**原写 `:692` 落在回滚点行 `<div className={css.rollbackPoint}>`**，见附录 C）；文件变更列表 RollbackFileChanges.tsx 220 行（样式 7158-7340 的简洁版列表）。 |

### 2.1 状态分布

| 状态 | 屏数 | 屏 ID |
| --- | --- | --- |
| 已实现 | 37 | HP-01、HP-02、HP-03、HP-04、HP-05、HP-06、HP-07、LB-03、LB-04、LB-05、LB-06、SY-02、SY-03、SY-04、SY-05、SY-06、SY-07、SY-09、SY-13、TP-01、TP-02、TP-03、TP-04、TP-05、TP-06、EV-01、EV-02、EV-03、EV-04、EV-05、EV-06、EV-07、EV-08、EV-09、EV-10、EV-11、EV-12 |
| 部分 | 5 | LB-01、LB-02、SY-01、SY-11、TP-07 |
| 多屏合一 | 2 | SY-08、SY-12 |
| 缺失 | 1 | SY-10 |

## 3. 图里没有、代码里有的东西

硬规矩：**Mockup 是视觉依据，不是功能依据**。下面每一条都写清它现在干什么、为什么不能删。

### 配置市场全族（7 个文件 / 2595 行）

- **它是什么**：配置市场（浏览 T-04 / 我的配置 T-05）+ 5 个市场弹窗（D-34..D-38）：免责确认、回滚、上传向导、装回本地、删除确认。
- **为什么不能直接删**：2026-12-08 的 45 屏设计台稿里**一屏都没有**（实测 45 个 HTML 中无市场页面；只有 `.stitch-refactor/out/T-04.html`、`T-05.html`、`D-34..D-38.html`）。市场是产品功能不是装饰：入口在产物库底栏「逛市场」+ ⌘K（ConfigManagerSection 注释：「v3 把市场移出一级导航…入口是产物库底栏与 ⌘K」），删了等于砍功能。**这是本次重构最大的视觉缺口。**
- **文件**：`src/client/market/MarketPanel.tsx`、`src/client/market/MyConfigsView.tsx`、`src/client/market/MarketImportReview.tsx`、`src/client/market/MyConfigsWizard.tsx`、`src/client/market/MyConfigsInstall.tsx`、`src/client/market/MyConfigsList.tsx`、`src/client/market/MyConfigsLoginCard.tsx`

### 聊天节点接管（chat/*）（12 个文件 / 2689 行）

- **它是什么**：挂在宿主会话流里的用户消息接管点 + 回滚评审弹窗 + 右侧栏 diff 页签。
- **为什么不能直接删**：pages.md §5 已把它明确列为「范围外（记录一次，不生成）」：它不在 564×720 设置画布内，属聊天节点内自绘。AGENTS.md 硬规则：接管聊天用户消息后正文不得自绘，必须 `renderFactorySlot` 委托宿主，自绘只能当 fallback——这套逻辑本身是合规要求，不能当作「图里没有」删掉。
- **文件**：`src/client/chat/ChatEntryView.tsx`、`src/client/chat/RollbackReviewDialog.tsx`、`src/client/chat/rollback-entry-view.ts`、`src/client/chat/rollback-diff-tab.ts`、`src/client/chat/chat-entry-view.ts`、`src/client/chat/chat-node-registration.ts`、`src/client/chat/chat-point-window.ts`、`src/client/chat/chat-slots.ts`、`src/client/chat/sidebar-slots.ts`、`src/client/chat/RollbackDiffTab.tsx`、`src/client/chat/RollbackFileIcon.tsx`、`src/client/chat/chat-locales.ts`

### ⌘K 命令面板（1 个文件 / 175 行）

- **它是什么**：全局命令面板（导航 inspect 图标 + ⌘K）。
- **为什么不能直接删**：有 Stitch 稿 D-30，但**没有**设计台稿。它是全站快捷入口（`maintenance.open` / `export.open` / `import.open` / `history.open` 等命令都从这里进），删掉会同时切断若干页面的第二入口。样式在 §3 Primitives 1353-1459（107 行，唯一一个不跨节的原语）。
- **文件**：`src/client/common/CommandPalette.tsx`

### 环境页的覆盖面体检（独立卡）（2 个文件 / 463 行）

- **它是什么**：覆盖面三桶 + 分页明细；未完成副本分区。
- **为什么不能直接删**：env-health 屏里只把它当一行摘要引用，没有独立屏；但 CSS 有 141 行专节（8928「§? 覆盖面体检卡（S8）」）说明它是真实存在的完整卡。environment-page/README §四 只挡了「对账模式」入口（D04）和 `includeSessions` 开关（D03）两项未接线能力，没挡这张卡本身。
- **文件**：`src/client/recovery/CoverageAuditCard.tsx`、`src/client/recovery/IncompleteCopiesSection.tsx`

### 导入的报告与缺口块（4 个文件 / 544 行）

- **它是什么**：导入日志、只读计划卡与缺口面板、可执行文件清单、路径映射表单。
- **为什么不能直接删**：HP-05/HP-06 只画了向导的头两步与决策页；这几块是无屏覆盖的真实步骤组件（A01「分析页『备份包含可执行文件』清单」在 5967 有专段）。删掉会让 9 步向导断步。
- **文件**：`src/client/import/ImportLogPanel.tsx`、`src/client/import/import-gap-panels.tsx`、`src/client/import/ExecutableEntriesBlock.tsx`、`src/client/import/PathMappingForm.tsx`

### 同步页内部块（无独立屏）（7 个文件 / 996 行）

- **它是什么**：仓库下拉、首屏骨架、连通性自检行、在途活动条、日志列表、加密区、设备视图。
- **为什么不能直接删**：这些都是 sync-main / sync-settings 的组成块，没有单出屏。**其中 SyncV2Devices（设备视图）与 sync-page README 的『设备一行：无对应』矛盾**——代码已有 76 行组件并被 SyncV2Section 渲染，README 追赶不上代码，接入时以代码为准。
- **文件**：`src/client/sync/SyncRepositoryPicker.tsx`、`src/client/sync/SyncChannelSkeleton.tsx`、`src/client/sync/SyncProbeRow.tsx`、`src/client/sync/SyncActivityBar.tsx`、`src/client/sync/SyncLogList.tsx`、`src/client/sync/SyncSecuritySection.tsx`、`src/client/sync/v2/SyncV2Devices.tsx`

### 原语与工具层（18 个文件 / 3712 行）

- **它是什么**：20 个原语（Button/IconButton/FoldToggle/StatusDot/Badge/Chip/Banner/Card/Spinner/Field/SectionTitle/Empty/Checkbox/Switch/Segmented/Stepper …）+ 下拉/菜单/弹窗/动效/骨架/通知/错误条/报告/进度/差异表。
- **为什么不能直接删**：pages.md §5：「原语级浮层，不单独出稿，由所属页面稿承载其样式」。它们是被 44 屏共同组合的积木，不是缺屏。**组件层属于『收口』而非新建**（DESIGN.md 记 20 个原语 + §3 Primitives 1392 行）。
- **文件**：`src/client/common/ui.tsx`、`src/client/common/Select.tsx`、`src/client/common/MoreMenu.tsx`、`src/client/common/Modal.tsx`、`src/client/common/Motion.tsx`、`src/client/common/Skeleton.tsx`、`src/client/common/ToastViewport.tsx`、`src/client/common/CopyButton.tsx`、`src/client/common/DataDirHints.tsx`、`src/client/common/SectionComposition.tsx`、`src/client/common/ErrorBanner.tsx`、`src/client/common/ReportView.tsx`、`src/client/common/ProgressBar.tsx`、`src/client/common/DiffTable.tsx`、`src/client/common/ContentPicker.tsx`、`src/client/export/IdentityMigrationHint.tsx`、`src/client/common/access-mode.ts`、`src/client/common/compat-label.ts`

## 4. 三向缺口：55 屏 Stitch 稿 / 45 屏设计台稿 / 真实代码

`.stitch-refactor/out/` 有 **55 屏** Stitch 稿，`.tmp/design/` 有 **45 屏**设计台稿。两者不是同一批：

- **19 屏 Stitch 稿在设计台里没有对应屏**（`D-06`、`D-09`、`D-12`、`D-14`、`D-14b`、`D-17`、`D-18`、`D-19`、`D-25`、`D-29`、`D-30`、`D-33`、`D-34`、`D-35`、`D-36`、`D-37`、`D-38`、`T-04`、`T-05`）。
  其中最要紧的是 **T-04 / T-05（配置市场 / 我的配置）与 D-34..D-38 五个市场弹窗**——市场在 45 屏设计台稿里完全缺席。

- 反过来，设计台有 **6 屏** Stitch 没有（SY-04、SY-10、SY-12、SY-13、EV-06、EV-09），都是本轮在设计台新开的状态屏（自动同步、v2 任务队列、回滚台账细分等）。

**对派工的直接影响**：谁做市场，必须回到 `.stitch-refactor/out/T-04.html` / `T-05.html` / `D-34..D-38.html` 取视觉依据，**不能用设计台稿**（没有）。

## 5. 附录 A：46 个组件在 `module.css` 里的跨节分布（给设计系统官的证据）

这张表是「分节骨架必须先做」的实测依据：**40/46 个组件的样式跨了不止一个节**。节头不是组件边界。

| 组件 | `css.*` 键 | 解析到 | 行号区间 | 起始节 | 结束节 | 跨节 |
| --- | --- | --- | --- | --- | --- | --- |
| `home` | 26 | 26 | 493–4207 | §2 Shell | §7 Page: Overview（控制中心） | **是** |
| `schedule` | 17 | 17 | 228–4096 | §1 Tokens & Base | §7 Page: Overview（控制中心） | **是** |
| `backup-sections` | 23 | 23 | 228–4702 | §1 Tokens & Base | §9 Page: Export / Import | **是** |
| `export` | 18 | 18 | 493–4720 | §2 Shell | §9 Page: Export / Import | **是** |
| `picker` | 30 | 30 | 228–8573 | §1 Tokens & Base | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `import` | 19 | 19 | 493–5922 | §2 Shell | §9 Page: Export / Import | **是** |
| `import-steps` | 17 | 17 | 493–5948 | §2 Shell | §9 Page: Export / Import | **是** |
| `foreign` | 20 | 20 | 493–6836 | §2 Shell | §16 Page: Foreign agent import | **是** |
| `library` | 18 | 18 | 493–2453 | §2 Shell | §5 Data Display | **是** |
| `artifact-row` | 13 | 13 | 228–1322 | §1 Tokens & Base | §3 Primitives | **是** |
| `restore-plan` | 19 | 19 | 2026–5743 | §3 Primitives | §9 Page: Export / Import | **是** |
| `consult` | 13 | 13 | 1929–8554 | §3 Primitives | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `library-actions` | 20 | 20 | 2142–8720 | §4 Surfaces | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `backup-inspect` | 13 | 13 | 2026–8662 | §3 Primitives | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `sync-panel` | 14 | 14 | 380–5190 | §2 Shell | §9 Page: Export / Import | **是** |
| `sync-channel-card` | 15 | 15 | 228–8729 | §1 Tokens & Base | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `channel-config` | 9 | 9 | 374–2453 | §2 Shell | §5 Data Display | **是** |
| `autosync` | 16 | 16 | 2026–8919 | §3 Primitives | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `autoapply` | 11 | 11 | 726–8907 | §2 Shell | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `workdir` | 9 | 9 | 228–4708 | §1 Tokens & Base | §9 Page: Export / Import | **是** |
| `push-preview` | 4 | 4 | 1929–5328 | §3 Primitives | §9 Page: Export / Import | **是** |
| `sync-confirm` | 27 | 27 | 493–5929 | §2 Shell | §9 Page: Export / Import | **是** |
| `merge-task` | 0 | 0 | — | — | — | 否 |
| `sync-settings` | 22 | 22 | 813–8907 | §3 Primitives | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `v2-dashboard` | 8 | 8 | 9077–9122 | §? 覆盖面体检卡（S8） | §? 覆盖面体检卡（S8） | 否 |
| `v2-tasks` | 12 | 12 | 9077–9192 | §? 覆盖面体检卡（S8） | §? 覆盖面体检卡（S8） | 否 |
| `v2-devices` | 9 | 9 | 9077–9234 | §? 覆盖面体检卡（S8） | §? 覆盖面体检卡（S8） | 否 |
| `runs-center` | 22 | 22 | 726–3321 | §2 Shell | §6 Overlays | **是** |
| `history` | 28 | 28 | 228–6209 | §1 Tokens & Base | §10-13 过渡页样式（逐页重建时替换/细化） | **是** |
| `about` | 12 | 12 | 493–6351 | §2 Shell | §10-13 过渡页样式（逐页重建时替换/细化） | **是** |
| `update-dialog` | 6 | 6 | 2190–2986 | §4 Surfaces | §6 Overlays | **是** |
| `release-notes` | 13 | 13 | 2453–6504 | §5 Data Display | §10-13 过渡页样式（逐页重建时替换/细化） | **是** |
| `env-panel` | 25 | 25 | 228–6329 | §1 Tokens & Base | §10-13 过渡页样式（逐页重建时替换/细化） | **是** |
| `recovery` | 19 | 19 | 228–5328 | §1 Tokens & Base | §9 Page: Export / Import | **是** |
| `disk` | 21 | 21 | 63–3799 | §1 Tokens & Base | §7 Page: Overview（控制中心） | **是** |
| `coverage` | 30 | 30 | 228–9049 | §1 Tokens & Base | §? 覆盖面体检卡（S8） | **是** |
| `health-dialog` | 35 | 35 | 228–7954 | §1 Tokens & Base | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `layout-section` | 23 | 23 | 228–7932 | §1 Tokens & Base | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `rollback` | 51 | 51 | 228–7675 | §1 Tokens & Base | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `market` | 28 | 28 | 493–8393 | §2 Shell | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `my-configs` | 5 | 5 | 493–8422 | §2 Shell | §16 会话体检弹窗（2026-10-12 重构） | **是** |
| `market-review` | 14 | 14 | 2026–6588 | §3 Primitives | §14 Responsive | **是** |
| `cmd-palette` | 8 | 8 | 1358–1451 | §3 Primitives | §3 Primitives | 否 |
| `task-shell` | 5 | 4 | 552–590 | §2 Shell | §2 Shell | 否 |
| `ui-primitives` | 37 | 37 | 312–2638 | §2 Shell | §5 Data Display | **是** |
| `modal` | 13 | 13 | 380–2957 | §2 Shell | §6 Overlays | **是** |

## 6. 附录 B：`pages.md`（2026-11-10）已失效的条目

| 清单里的落点 | 现状 | 证据 |
| --- | --- | --- |
| D-13 `sync/MergeModal.tsx` + `MergePreviewView.tsx` | **文件已删除**，改为任务面板 `SyncMergeTask.tsx`（`TaskKind='sync-merge'`） | `merge-view.ts:5/14` 注释自证「原先与之并存的 …」；`git log --diff-filter=D` 有据 |
| D-14 `sync/SyncSectionPickerDialog.tsx` | 组件名已变，能力并入 `SyncRepositoryPicker.tsx` / `SyncSettingsDialog.tsx` | 全库 grep `SyncSectionPickerDialog` 只命中 `SyncRepositoryPicker.tsx` 与测试文件 |
| 45 屏 vs 54/55 屏的口径 | `README.md` 写「54 项」，`pages.md` 写「53 项」，`out/` 实际 55 个 HTML，设计台 45 屏 | 三个数字都要在报告里点名，别互相引用 |

另外两处**代码里的真实缺陷**（不改，只记录）：

| 位置 | 现象 | 判据 |
| --- | --- | --- |
| `src/client/task/TaskShell.tsx:77` | `<span className={css.spacer} />` 是**悬空类名**，`module.css` 里没有 `.spacer`（只有两条注释解释「为什么不用 spacer」） | 46 个组件 0 悬空键的唯一例外 |
| `module.css` 节头与内容错位 | `.profileRow` 一族（12 个选择器，6225-6290）躺在「§10-13 过渡页样式」节下，邻近注释却写「迁移历史加载骨架」；`.marketView`（8220）躺在「同步在途活动条」注释下 | 节头行号 6039 / 8193 / 8220 实测 |

## 7. 待查（这一版没查到，下一版补）

| # | 待查项 | 已查到什么 | 还缺什么 |
| --- | --- | --- | --- |
| 1 | 覆盖面体检卡要不要独立屏 | 组件 334 行 + CSS 专节 141 行（8928）都在；健康屏只当一行摘要 | 产品是否要求它单独成屏，需用户裁决 |
| 2 | 55 屏 Stitch 稿里19 屏没有设计台对应稿，是否都要补 | 已列出清单；市场 7 屏已由总队长裁决「不补」 | 其余 12 屏的补稿优先级需总队长定 |
| 3 | `v2/dashboard`、`v2/restore`、`v2/snapshot-objects` 三条只有 routes 常量、无 api 方法 | 见附录 D：宿主都有端点，客户端只引常量 | 是「预留未用」还是「视图直接读常量」，需同步页重构的人确认 |

## 8. 给其余五人的查表说明

- 只看 `screen-map.json`：`screens[].targets[]` 是你的改动面，`screens[].status` 决定你是「补形态」还是「从零做」，`screens[].css.lineRange` 告诉你现有样式在哪一段。
- `pageId` 为 `null` 的行 = 不占页 id 的流程面板（改它不碰导航、不碰 `run-store` 的 `PanelId`）。
- `surface`：`page` = 页面本体；`task` = `TaskShell` 承载的流程面板；`modal` = `Modal`/`ConfirmDialog` 弹窗。三种容器的既有规则不同，别混。
- `privateCssVerified` 是实测该屏 `<link>` 引的 CSS 文件名，`prefixHits` 是实测类名前缀命中——用来判断「这屏到底归哪层样式」，比目录名可靠。

## 附录 C：`pages.md` 过期落点全表（11 条行号漂移 + 1 条错弹窗）

做法：把本表所有从 `pages.md` 抄来的 `file:line` 逐条打开核对（`node .tmp/audit/audit-citations.mjs`，共 56 条引用、0 条无法解析）。**路径与组件名全部还有效**（73 个 target 的 `export` 都能 grep 到），过期的是**行号**——2026-11-10 之后的重构把它们推走了。

| 屏 id | 表里原写的（pages.md） | 该行号现在是 | 真实位置 | 漂移 |
| --- | --- | --- | --- | --- |
| HP-02 | HomePanel.tsx:576（D-01 定时备份 Modal） | L576 = `overview.activity.colDetail`（活动卡列头文案） | L662 渲染 `<BackupScheduleCard>`；Modal 壳 L650 | 86 行 |
| HP-04 | ExportView.tsx:471（D-32 ContentPicker 打开处） | L471 = includeSecrets 的 label | L548 `<ContentPicker>`；开关 L530 `open={pickerOpen}` | 77 行 |
| LB-03 | LibraryActions.tsx:396（D-03 咨询 Modal） | L396 = `}`（空行） | L422 `<ConsultCard report={consult.report} />` | 26 行 |
| LB-04 | LibraryActions.tsx:542（D-05 BackupInspectView） | L542 = 注释文字（远端删除说明） | L582 `<BackupInspectView result={inspect.result} />` | 40 行 |
| SY-06 | WorkDirCard.tsx:137（D-15 重新克隆确认） | L137 = `danger`（按钮属性行） | L135 `<ConfirmDialog>`；开关 L45 `recloneOpen` | 2 行，同一块内 |
| TP-02 | RunsCenter.tsx:307（D-31 取消确认） | L307 = `runs.cancelWaitingJustNow`（等待态文案） | L378 `<Modal title={t('runs.cancelTitle')}>` | 71 行 |
| TP-06 | ReleaseBody.tsx:114 | L114 = `}`（文件末行） | L103 `export function ReleaseBody` | 11 行，越到尾 |
| EV-02 | EnvironmentPanel.tsx:742（D-16 档案详情） | L742 = 注释（图标按钮悬停可辨识性） | L786 `<Modal open={state.selectedName !== null} wide>` | 44 行 |
| EV-05 | RecoveryPanel.tsx:851（D-20 恢复执行确认） | L851 = `recovery.rescue.activeBadge`（救援态徽章） | L932/947/960/975 四个 `<ConfirmDialog>`；开关 L234 `confirmOpen` | 81 行 |
| EV-07 | DiskUsageCard.tsx:280（D-26 磁盘清理确认） | L280 = `variant={includeExpired ? 'danger' : 'primary'}`（清理按钮） | L293 `<ConfirmDialog>` | 13 行，同一块内 |
| EV-10 | SessionHealthCard.tsx:134 | L134 = `}`（文件末行） | L41 `export function SessionHealthCard` | 93 行，越到尾 |
| EV-12 | RollbackCard.tsx:692（D-24 回退预览弹窗） | L692 = `<div className={css.rollbackPoint}>`（回滚点行） | L563 `<Modal title={t('rollback.dialog.title')} wide>` | 129 行，指到了另一个元素 |
| T-05 / D-34 / D-35 / D-36 / D-38（市场 7 屏，供做市场的人） | MarketPanel.tsx:727 / MarketImportReview.tsx:410 / MyConfigsView.tsx:788 与 :807 | 727 = `</Button>`（下载按钮闭合，同元素 ±2 行）；410 = `<ConfirmDialog open={rollbackOpen} danger>`（**准确**）；788 = 注释行（上传卡 L786-790 内，同块）；807 = 免责确认里的 `<Checkbox dontAsk>` | D-34 应写 L725（下载按钮）；D-35 保持 L410；D-36 应写 L786（上传卡）；**D-38 应改到 L809 之后的删除确认 `<ConfirmDialog>`**——原值 L807 落在**免责弹窗**里，是四个里唯一真错位的 | D-38 错弹窗；其余 3 处同元素 ±4 行 |

**结论**：`pages.md` 可以继续当「有哪些屏 / 屏叫什么」的索引，**不要再引用它的行号**。要行号就来这张表或 `screen-map.json`（本表已把 12 条全部改成本轮实测值）。

## 附录 D：Sync 2.0 端点覆盖（宿主都有了，客户端差三条）

授权只读 `src/routes/**` 后的实测（`node .tmp/audit/audit-citations.mjs` 的 A 段）：`src/routes/sync-v2.ts` 里 **9 条 v2 端点全部是活代码**，每条都走 `endpoint()`。对照客户端引用：

| 端点 | 方法 | 客户端命中 | 判定 |
| --- | --- | --- | --- |
| `sync/v2/tasks` | GET,POST | 5 | 已在用 |
| `sync/v2/run` | POST | 3 | 已在用 |
| `sync/v2/dashboard` | GET | 1 | 仅 routes 常量 + 视图，无 api 方法 |
| `sync/v2/devices` | GET | 1 | 仅 routes 常量 + 视图 |
| `sync/v2/restore` | POST | 1 | 仅 routes 常量，无 api 方法 |
| `sync/v2/snapshot-objects` | GET | 1 | 仅 routes 常量 |
| `sync/v2/diff` | POST | 0 | **宿主 `sync-v2.ts:495` 已实现，客户端零引用** → SY-10 纯 UI 缺口 |
| `sync/v2/conflict` | POST | 0 | **宿主 `sync-v2.ts:554` 已实现，客户端零引用** → SY-11 可走这条 |
| `sync/v2/undo` | POST | 0 | **宿主 `sync-v2.ts:573` 已实现，客户端零引用** → SY-12 已有现成语义 |

**`sync-diff` 的结论（单独一行）**：**有**。`POST /api/dsh-config-manager/sync/v2/diff` 在 `src/routes/sync-v2.ts:495` 已实现（`port.previewDiff(groupId)` → `projectDiff`），**不是缺端点，是纯客户端 + UI 缺口，不需要开票**。

顺带两条同样「宿主有、客户端零引用」的：`v2/conflict`（`:554`）、`v2/undo`（`:573`）。做同步页的人**别另造回退/冲突语义**。

### `.tmp/design/sync-page/README.md` 两处订正（只报不改）

**文件**：`.tmp/design/sync-page/README.md`　**可写**：**否**　—— 该文件在 `.tmp/` 下，被 `.gitignore:51` 忽略、且 `git ls-files` 查无此文件（不在 HEAD）——改了不进版本库，也到不了同步页重构的人手上。**只报不改**，订正落进本文件的附录 D。

- **原文**：控件 → 真实控件 → 路由：『「取消」（syncing）｜**新控件**，现无「取消同步」入口｜需新增端点或复用 `/sync/cancel`』
  - **实况**：端点与客户端方法**都已存在**：`src/client/sync/sync-api.ts:1251` `async cancel(syncSessionId)`；宿主 `POST .../sync/github/cancel`（登录流）与同步会话 cancel 分开。**缺的只是 UI 入口**，不是端点。
  - **影响**：照 README 会去开一张「新增端点」的错票。
- **原文**：控件 → 真实控件 → 路由：『设备一行｜无对应（现只有快照下拉里带 `deviceLabel`）｜GET /sync/v2/devices』
  - **实况**：`src/client/sync/v2/SyncV2Devices.tsx`（76 行）**已存在**并被 `SyncV2Section.tsx:76` 渲染；`common/routes.ts` 有 `sync/v2/devices` 常量。实测 `sync-api.ts` 里 `v2/devices` 命中 0（走的是 routes 常量），所以不是「无对应」，是「已有视图、取数路径待核」。
  - **影响**：照 README 会重复造一个设备视图。

因为该文件被 `.gitignore:51` 忽略、`git ls-files` 也查不到，**改它既进不了版本库、也到不了同步页重构的人手上**，所以订正写在这里（本节随 `screen-map.md` 一起提交）。
