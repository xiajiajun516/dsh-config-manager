# 同步页 13 屏 · Phase A 差异表

> 范围：`space=sync-page` 的 13 屏（`screen-map.json`），对应产品 `src/client/sync/**`。
> 口径：`AGENTS.md` 硬规矩 1——**Mockup 是视觉唯一依据，不是代码依据**；本文件**零代码、零样式改动**。
> 判据来源：Mockup 侧取 13 个 html 的最后一个 `data-slot="main"`（正文槽位，前面 15 处都在 `<style>` 选择器里）之后的全部可见文案、控件与 `data-for` 状态；产品侧取组件 `file:line`、`sync-locales.ts` 的 597 个 zh 键、`common/ui.tsx` 的 20 个原语、以及 `src/routes/sync*.ts` 的 34 条路由。

**计数：`已实现` 5 屏 / `部分` 6 屏 / `缺失` 2 屏；`功能缺` 3 条。**

---

## 0. 判据（写死，不临场改）

| 判据 | 内容 |
| --- | --- |
| 状态 | `已实现` = 该屏每个 `data-for` 状态在产品里都有**渲染分支**；`部分` = 落点存在但至少一个状态无分支；`缺失` = 没有能被认作该屏的落点 |
| 类型 | 只两级：`视觉差` = 落点与分支都在，形态/文案/位置/密度不同；`功能缺` = 缺数据源、缺端点或缺状态，靠改 UI 造不出来 |
| 控件级缺失 | **只记「差在哪」，不升状态**（否则 13 屏全变「部分」，表失去分辨率） |
| 承载方式 | 二级页 `← 返回`、右置抽屉**不做**（已裁决）：产品单页滚动 + 弹窗 / `Modal wide`。「产品用弹窗、Mockup 用二级页」**不算差距** |
| 假数据 | 数据源不存在就写「暂无数据源」，不用 mock 填满画面 |

---

## 1. 13 屏归位

**页面只有一个**：`PanelId='sync'`，由 `ConfigManagerSection` 渲染 `SyncPanel`（`src/client/sync/SyncPanel.tsx:1550` 行，`export SyncPanel`，页面根 `viewBody` 在 `:1364`）。13 屏分三种承载形态：

| # | 屏 id | Mockup 文件 | 标题 | 形态 | 真实落点（组件 + 关键 `file:line`） |
| --- | --- | --- | --- | --- | --- |
| 1 | SY-01 | `sync-main.html` | 同步主页（8 态） | **独立屏（页面）** | `SyncPanel.tsx:1363-1548`；通道循环 `:1383-1387`；卡渲染 `renderChannelCard` `:1234-1359` |
| 2 | SY-02 | `sync-channel-menu.html` | 通道卡 + `⋯` 菜单 | **同屏多态**（SY-01 的卡头） | `SyncChannelEntryCard.tsx:243`（`export SyncChannelEntryCard`）；卡头 `:106-114`；徽章行 `:115-144`；动作行 `:198-240` |
| 3 | SY-03 | `sync-channel-config.html` | 通道配置（6 态） | 弹窗（`Modal`） | `ChannelConfigDialog.tsx:482`（`export ChannelConfigDialog`）；私有仓库提示 `:138`；仓库下拉 `:146-152`；GitHub 登录块 `:201`；gist 表单 `:417-433`；仓库列表 `SyncRepositoryPicker.tsx:248` |
| 4 | SY-04 | `sync-autosync.html` | 自动同步（3 态） | 弹窗内块 + 选择弹窗 | `AutosyncCard.tsx:297`（`export AutosyncCard`）挂 `SyncSettingsDialog` 的 `settings` tab（`:226-243`）；`pick` 态 = `AutoApplyPickerDialog.tsx:182` |
| 5 | SY-05 | `sync-settings.html` | 同步设置（5 态） | 弹窗（`Modal wide`） | `SyncSettingsDialog.tsx:378`（`export SyncSettingsDialog`）；tab `:217-226`；会话参数 `:332-359`；插件开关 `:260-292`；分组勾选 `:299-365`；加密段 `SyncSecuritySection.tsx:165` |
| 6 | SY-06 | `sync-workdir.html` | 工作副本（3 态） | **同屏多态**（git 卡的嵌入区块） | `WorkDirCard.tsx:147`（`export WorkDirCard`）；三动作 `:116-134`；`reclone` 二次确认 `:135-144`；挂载点 `SyncPanel.tsx:1352` |
| 7 | SY-07 | `sync-push-preview.html` | 推送预览 | 弹窗（`Modal wide`） | `PushPreviewCard.tsx:73`（`export PushPreviewCard`）；六条提示带 `:31-53`；force 勾选 `SyncPanel.tsx:1480-1485`；分区报表 `PushReportSections.tsx:35` |
| 8 | SY-08 | `sync-banners.html` | 提示条（5 类） | **同屏多态**（页面顶部/卡内） | `UnreadableSnapshotsBanner.tsx:35`（`:1355`）；`Banner` 原语 `common/ui.tsx`；分区未选 `SyncPanel.tsx:1276`；Gist 风险 `:1277`；私有仓库提示 `ChannelConfigDialog.tsx:138`；失败条**无落点**（见 §2） |
| 9 | SY-09 | `sync-confirm.html` | 差异确认（3 态） | **任务面板**（`TaskKind='sync-merge'`） | `SyncConfirmView.tsx:621`（`export SyncConfirmView`）；`SyncMergeTask.tsx:76` 承载；Stepper `:246/:270`；三方对比 `:399-422`；确认态 `:436-483` |
| 10 | SY-10 | `sync-diff.html` | 差异预览（v2 diff） | 弹窗（拟） | **无落点**。只有路由常量缺位：`common/routes.ts` 的 `SYNC_V2_API` 里没有 `diff`（`:166-179`），`sync-api.ts` 对 `v2/diff` 命中 0 |
| 11 | SY-11 | `sync-conflict.html` | 冲突详情（3 态） | **任务面板内的一态** | 内联三方在 `SyncConfirmView.tsx:401-422`；格式化 `src/ui/sync-conflict-preview.ts:54`；无独立详情视图 |
| 12 | SY-12 | `sync-restore.html` | 回到某一版（5 态） | 页面（拟） | **无落点**。快照下拉 `SyncPanel.tsx:1302-1345` 是「整份快照同步」，Mockup 明确否认它（「不是把整份快照覆盖回来」）。路由常量 `routes.ts:172-178` 有 `snapshotObjects`，**全仓零消费者** |
| 13 | SY-13 | `sync-v2-tasks.html` | 任务队列（6 态） | **同屏区块（默认收起）** | `v2/SyncV2Section.tsx:240`（`:78` `useState(false)` 默认收起）；`SyncV2TaskProgress.tsx:153`；`SyncV2Dashboard.tsx:77`；`SyncV2Devices.tsx:76`；`SyncV2UnavailableNote.tsx:29` |

**独立屏 1 / 弹窗 4 / 任务面板 2 / 同屏多态 6。**

> Mockup 侧状态数已经比 `screen-map.md` 新：`sync-settings` = 5 态（不是 3，`mode` 里已加 `p4 插件数据` / `p5 插件数据未选`）；`sync-workdir` = 3 态（不是 2，`blocked commits` 合并）；`sync-conflict` = 3 态；`sync-restore` = 5 态；`sync-v2-tasks` = 6 态。`sync-page/README.md`（设计目录里那份）也落后于 html，引用时以 html 的 `<meta name="dsh-states">` 为准。

---

## 2. 13 屏实现差异

### SY-01 同步主页（8 态）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 标题 + 上次同步 + `2 个通道 · 各自独立`；概览 4 计数（12 待推 / 0 远端待拉 / 1 冲突 / 0 失败）+「12 设备」；任务队列一行（推送 · 排队中 / 7-12）；通道卡 ×2；`+ 添加通道`；设备一行；`最近操作与回滚` | `SyncPanel.tsx:1363-1548`；4 张卡循环 `:1383-1387`；`AddChannelCard :1387`；概览 5 计数在 `SyncV2Dashboard.tsx:33-39`（`v2.dashboard.*` 键）；设备在 `SyncV2Devices.tsx:60-68`；队列在 `SyncV2TaskProgress.tsx:124-142` | **部分** | 8 态逐条：`multi` ✔（`channelExpanded` `:1226-1230`）、`snapshot` ✔（`:1302-1345`）、`add` ✔、`empty` ✔、`pending` **✘ 无「N 个待推」与卡内差异列表**（`待推` 在 597 个 zh 键里命中 0）、`default` **✘**（`syncflow.upToDate` 字典有、组件零引用）、`syncing` **✘ 无 7/12 进度、无取消**（只有 `SyncActivityBar.tsx:20-30` 不定态条）、`failed` **✘ 无顶部失败条**（全部失败走 toast，见 SY-08）。概览/设备/队列三块**在页面最底且默认收起**（`:1547` 在 `SyncLogList` 之后，`SyncV2Section.tsx:78`），Mockup 放顶部展开 | 视觉差 |
| —— | 数据侧：主按钮已走 v2（`dispatchSmartSync` `:1117-1141` → `runV2SyncAndClassify`），进度与日志在 v2 任务里**有源**（见 SY-13）；待推数需 `merge-preview` 或 `v2/diff` 现算（两者都是真端点） | —— | 这一屏的缺口**全是接线与排版**，没有一条要新造能力 | 视觉差 |

### SY-02 通道卡 + `⋯` 菜单

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 卡头：通道名 + `12 个待推` + 状态 + `⋯` + chevron；`⋯` 五条：修改连接配置 / 同步内容与加密 / 自动同步 / 重试未落地的 2 个 / 断开这个通道（红） | `SyncChannelEntryCard.tsx:106-144` 卡头（名称 + 上次同步 + 6 类徽章）；`:198-240` 动作行是**5 颗 inline 按钮**（配置 / 断开 danger / 裁决冲突 / 自动同步 / chevron）；未落地重试在 `:148-170`；`MoreMenu` 已支持 `mode='command'`（`common/MoreMenu.tsx`，本轮设计系统官 `ad4542da` 落地） | **已实现** | ① 承载是**并排按钮**而非 `⋯` 命令菜单（`MoreMenu` 现成，属「该复用没复用」）；② 卡头**无「N 个待推」**（徽章里只有已连接/令牌/自动同步态）；③「同步内容与加密」在产品拆成两处（摘要行「设置」按钮 `:1272` + 配置弹窗）；④ 断开有 `clearGitSignOut` 说明但不在菜单项里 | 视觉差 |

### SY-03 通道配置（6 态：git / git-pick / git-new / webdav / s3 / gist）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 一次只配一个通道、无 tab；Git：登录态（`已登录 · @you` + 取消登录）、仓库下拉（私有 · 2 小时前）+ 刷新 + 新建、仓库地址、访问令牌（可选）、私有仓库常驻提示；WebDAV：地址/用户名/密码 + 4 个常见服务；S3：厂商/Endpoint/Region/Bucket/前缀/AK/SK；Gist：Gist ID/API 地址/文件前缀/Token + 单文件 1 MB 提示 | `ChannelConfigDialog.tsx:482`：`git` 表单 + `githubSignedIn` 登录块 `:201` + 仓库下拉 `:146-152` + 私有仓库提示 `:138` + `gitSubdir`；`webdav`（预设 `WEBDAV_PRESETS` + `presetIdForUrl`）；`s3`（`DEFAULT_S3_PROVIDER` + provider/endpoint/region/bucket/prefix/AK/SK/pathStyle）；`gist` `:417-433`；三者都有「只写入本机凭据库，不回显」提示；静默保存回执 `config.savedTick` | **已实现** | ①「新建仓库」在 `SyncRepositoryPicker` 的二级 Modal（`:170-` `repoPicker.create*`），Mockup 画成下拉里的 `+ 新建仓库` 一行 —— 承载差异，按裁决不算差距；② `最近推送 2 小时前` 用的是 `repoPicker.updatedAt`（仓库更新时间，不是推送时间）；③ 无 Mockup 的「厂商 AWS S3」下拉分组视觉，产品是 `cloud.provider` 单字段 | 视觉差 |

### SY-04 自动同步（3 态：on / off / pick）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 标题栏带开关 + 「运行中 / 已暂停」；间隔（每 15 分钟）、方向、本机改动即触发、出错整体回滚、冲突策略（停下来问我）、自动应用 `8 个分区 选择`、上次运行 / 下次运行；`pick` = 分区勾选（12 个 + 全选 / 清空） | `AutosyncCard.tsx:297`：`Switch enable`、`interval` 下拉 `:215-229`、`realtime` `:190-197`、`rollbackOnError` `:199-212`、`conflictPolicy` `:230-247`、`autoApplyScope` 按钮 + 摘要 `:248-259`、状态/上次检查/倒计时三枚徽章 `:260-276`、跳过原因 + 最后消息 `:277-292`；`pick` = `AutoApplyPickerDialog.tsx:182`（勾选 + `全选/清空` + 风险档 + 手动专属提示） | **已实现** | ① Mockup 把「运行中/已暂停」做成标题栏一部分，产品是内容区里的徽章；② 产品**多**两个 Mockup 没画的字段（跳过原因、最后消息）与风险分级说明 —— 见 §6 保留 | 视觉差 |

### SY-05 同步设置（5 态：p1 内容 / p2 加密 / p3 选择会话 / p4 插件数据 / p5 插件数据未选）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 顶栏 3 tab（内容 / 加密 / 插件数据）+ 选择会话是第 3 个**tab**；p1 = 12 个分区（`已选 9 / 12`）+ 插件数据分组（`已选 2 个插件 · 5 个目录`）+ 恢复时安装/升级插件 + 跟随远端删除；p2 = 加密快照 + 加密密码 + 解密密码 + 清除已保存 + 包含密钥；p3 = 会话勾选（`已选 3 个`）；p4 = 逐插件目录树（路径 + 体积 + 勾选）；p5 = 插件数据未选提示 | `SyncSettingsDialog.tsx:378`：**2 个 tab**（`content` / `settings`，`:217-226`）；p1 = 分组 `Card` + 分区 `Checkbox` + 5 类 portability 徽章 `:299-365` + `sessionsLimit` 数字框与「选择」按钮 `:332-359` + 插件两开关 `:260-292`；p2 = `SyncSecuritySection.tsx:165`（加密 + 解密 + 包含密钥 + 清除）；p3 = **嵌套 Modal**（`view==='sessions'` `:176-`，`mode.sessionsPick*`） | **部分** | 5 态里 3 态有分支：p1 ✔ / p2 ✔（并进 `settings` tab）/ p3 ✔（用嵌套弹窗而非 tab）。**p4 与 p5 无分支**：产品没有「按插件目录列清单 + 勾选」，只有两个布尔开关（`installPlugins` / `deletePlugins`）。数据形状见 F-1 | 视觉差 + 功能缺 |

### SY-06 工作副本（3 态：healed / blocked / commits）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| `healed`：`工作副本已自动重建 · 3 秒前`；`blocked`：`有 3 个未推提交，没有自动重建` + `查看` → 提交列表（sha · 同步：设置 3 项 · 3 分钟前）+ 说明 + `稍后再说` / `重建并丢弃这 3 个`；摘要行 + 三个修复动作 | `WorkDirCard.tsx:147`：状态徽章 `:79-89`（`workdir.match/mismatch/missing`）+ `backlogAhead` 徽章（带 `ahead` 数字）+ 事实网格（path / origin / remoteSnapshots）`:93-114` + 三动作 `:116-134`（重指 / 采纳远端历史 / 重新克隆 danger）+ 二次确认 `:135-144` | **部分** | 3 态里 1 态有分支：`blocked` ✔（`workdir.backlogAhead`「有本地提交还没上传到远端」+ 数字）。`healed` **✘**：重建成功只有一句 toast（`toast.workdirRecloned`），卡内无回执；`commits` **✘**：只有 `ahead` **计数**，没有 sha / subject / 时间（`SyncWorkDirFacts` `sync-api.ts:162-179` 无提交字段）→ F-2 | 视觉差 + 功能缺 |

### SY-07 推送预览

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 将推送 `12 个分区、34 个文件` 到 GitHub；按大类（配置 3 / 插件 5 / 会话 4）计数；`远端已有一份更新的快照（2 小时前，来自工作台式机）`；`就算内容没变也新建快照`；取消 / 确认推送 | `SyncPanel.tsx:1463-1504` 弹窗 + `PushPreviewCard.tsx:31-53`：headline、`remoteDropHint`、远端快照数三档（`remote-count.ts`，未知/0/正数分开说）、加密提示、凭据提示、引擎告警、体积告警；分区行 `Chip` + 名称 + 数量 + 体积 `:54-70`；force `Checkbox` `:1480-1485` | **已实现** | ① 汇总口径不同：Mockup 按**大类** 3 行，产品按**分区**逐行（更细，不是缺）；② Mockup 的「远端有**更新的**快照 + 时间 + 设备」产品只说「远端现有快照：N 份」——`snapshots-list` 已有 `createdAt` / `deviceName`，能补（接线）；③ Mockup 的「34 个文件」产品是每行 `count`，无合计 | 视觉差 |

### SY-08 提示条（5 类）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| ① 快照读不出（`看是哪两份`）② 一个分区都没选（`去选`）③ Gist + 勾了会话（`换通道`）④ 私有仓库常驻提示 ⑤ 上次失败（`远端拒绝写入（403）· 没有文件被改动` + `看详情`） | ① `UnreadableSnapshotsBanner.tsx:35`（`snapshots.unreadableHint`，挂 `SyncPanel.tsx:1355`）② `SyncPanel.tsx:1276`（`mode.atLeastOne`）③ `:1277`（`gistSessionsRiskKey` → `mode.gistSessionsWarn`）④ `ChannelConfigDialog.tsx:138`（`privateRepoHint`，在配置弹窗内）⑤ **无**：`syncflow.syncFailed` 只在 `preview-failure.ts:38` 拼 toast | **部分** | 4/5 有分支。⑤ 页面级失败条**没有落点**：产品所有失败走 `toast.error`（`SyncPanel.tsx:1068/1096/1101/1139` 等），刷新即消失，Mockup 的「没有文件被改动」这类边界声明无处停。②③ 的「去选 / 换通道」在 Mockup 是带跳转的动作，产品是纯文本 Banner（控件级缺失） | 视觉差 |

### SY-09 差异确认（3 态：decide / running / result）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| `12 项 · 保留本地 5 · 用远端 4 · 待定 3`；全部保留本地 / 全部用远端；分组（配置 3 / 插件 4 / 会话 2）+ 逐项（冲突 `看三方`）+ 出错整体回滚 + `执行导入 9 项`；running = `正在写入 5/9 项` + 分组进度 + `12:03:21 配置 · 写入 config/settings.json` 时间线 + 取消导入；result = 已导入 9 项 + 逐项跳过/失败原因（`format-unreadable` / `conflict-409`）+ 需要重启 + 一键回滚 + 完成 | `SyncConfirmView.tsx:621`：Stepper 4 步 `:246/:270`；decide = 分组 + 逐组批量 + 逐项 `Checkbox` + 严重度徽章 + 描述 + 三方预览 `:379-430`；confirm = 采纳计数 + `rollbackOnError` + 结果卡；result = `ApplyResultCard` + 一键回滚 + 未完成项逐条 `:457-481`；`syncflow.importFailedItems` / `ineffectiveItems` / `needsRestart` / `importPartial` 全在 | **已实现** | ① running 态**无逐条时间线与分组进度**（v1 `apply-items` 是单次 POST）；② 入口变窄：主按钮已改走 v2（`SyncPanel.tsx:1110-1115` 注释自证），本屏仍是 `sync-merge` 任务面板（`:1541`），从「一键同步的必经步」变成「另一条入口」——**这是 IA 事实，要队长裁决要不要在 Mockup 口径里体现**；③ 逐项选择用 `Checkbox`（勾 = 用远端）而非 Mockup 的四态按钮组，`syncflow.adoptHint` 已写明 | 视觉差 |

### SY-10 差异预览（v2 diff）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| `13 个对象 · 只读，不改任何东西`；筛选 chips 6 类（全部 13 / 新增 1 / 双方都有 1 / 仅本地 9 / 仅远端 0 / 冲突 1 / 不可比 1）；按类分组 + 每行「看三方」；空态与「其余 N 个」折叠 | **零**。`sync-api.ts` 与 `common/routes.ts` 对 `v2/diff` 命中 0（`routes.ts:164` 注释字面写着「diff / conflict / restore / undo 四条写或半写端点不在本族：界面今天不接」） | **缺失** | 整屏缺席。数据侧**齐**：`POST /sync/v2/diff`（`src/routes/sync-v2.ts:495`）→ `projectDiff`（`src/ui/sync-v2/read-models.ts:217`，五类含 `unknown`，「重复 path / 未知类别抛错不静默计 0」有单测）；引擎侧 `createLazyHostDiffSource` 已注入（`src/index.ts:2757` 传 `credentials` + `scanLocal` → `engine/assemble.ts:99-108`）。缺**筛选文案键**（`新增/双方都有/仅本地/不可比` 在 597 个 zh 键里命中 0） | 视觉差（整屏） |

### SY-11 冲突详情（3 态：view / resolve / norender）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| 独立详情：`config/settings.json · 两边改了同一段`；三块全文（本地 / 远端 / 共同祖先，带 sha256 短码）+ diff；`保留本地` / `用远端` / `取消`；`norender` = 二进制冲突，三侧只给 `sha256:7d10…` + `原文读不出，只有哈希` + `只读，不在这里做选择` | **内联版**：`SyncConfirmView.tsx:401-422`（`syncflow.conflictLocal/Remote/Ancestor/Diff` 三段 + diff，逐块 600 字截断 `src/ui/sync-conflict-preview.ts:34`）；裁决 = 同一行 `Checkbox`（`:387-392`）；无 sha256、无独立视图、无 `norender` 分支（`hasConflictPreview` 为假时**整块不渲染**，`sync-conflict-preview.ts:63-67`） | **部分** | 3 态里 1 态有真实分支（`view` 的内联等价物）；`resolve` 用勾选代替按钮组（`syncflow.adoptHint` 已写在按钮 title）；`norender` **✘** 无分支也不显示哈希。对象级三侧 hash 源见 F-3 | 视觉差 + 功能缺 |

### SY-12 回到某一版（5 态：pick / files / filesdiff / confirm / result）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| pick：三份快照（`3 小时前 · 工作台式机 · 12 个分区`）+ `回到这一版`；files：`已选 9 / 34 个对象` + 全选/清空 + 按分区列对象 + 行内 diff（`- theme: light` / `+ theme: dark`）；filesdiff 展开差异；confirm：`已选 9 个对象（配置 3 · 技能 4 · 会话 2）` + 逐对象写入 + 各自安全副本的说明；result：`已写入 2 · 已是最新 1` + 逐项回执（`已最新，没写盘`）+ 安全副本 token `9f3c2a71 · 12:41` | **无对象级恢复**。产品只有快照下拉（`SyncPanel.tsx:1302-1345`）：选中即 `runSync(snapshotId)` **整份同步**。宿主能力**齐**：`GET /sync/v2/snapshot-objects`（`sync-v2.ts:688`，真读盘：`objects` + `nonObjectSections` + `skipped`，`view-types.ts:104-134`）+ `POST /sync/v2/restore`（`:531`，写门 + `safetyCopy.token/createdAt`，`view-types.ts:96-102`）。客户端只有常量 `routes.ts:172-178`（`snapshotObjects` **全仓零消费者**） | **缺失** | 5 态 0 态有对象级分支。Mockup 自己写明「不是把整份快照覆盖回来」，所以快照下拉**不能**算这屏的落点。安全副本、逐对象写入、`已是最新不写盘` 三件事宿主都做得了，缺的是客户端方法与 UI；**批量语义要自己套**：`restore` 一次只吃一个 `(path, hash)`，Mockup 的「一次恢复 9 个 + 逐项结果 + 已成功不回滚」= 客户端串行循环 + 逐项累积结果（不新增端点） | 视觉差（整屏） |

### SY-13 任务队列（6 态：single / multi / log / failed / empty / queue）

| Mockup 要求的核心内容 | 产品现状 | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- |
| `4 个通道 · 队列里 2 个任务`；任务行（推送 · 运行中 · `settings 3/12` + 取消）；`执行日志 · 18 行` + 展开 + `✓ 6 · 跳过 1 · ✗ 0` + 日志行（`$ dsh sync pull…` / `✓ settings/app.json` / `– settings/secrets.json` / `重试 1/3，退避 2s`）；failed = `重试 2 次` + `conflict-409` + 回退说明；empty = `还没开始上报进度，这次也不写执行日志`；queue = `排队中 · 第 1 位` + 取消 / 暂停 / 恢复 | `SyncV2Section.tsx:240`（默认收起 `:78`）→ `SyncV2TaskProgress.tsx:153`：phase 徽章、partial、`done/total`、attempts、进度条（唯一 `style=` `:75`）、重试倒计时 `:51-58`、error `:121-123`、动作（cancel danger / pause / resume）`:124-142` + 确认弹窗 `SyncV2Section.tsx:225-237`；`SyncV2Dashboard.tsx:33-39` 5 计数；`SyncV2Devices.tsx:60-68` | **部分** | 6 态里 5 态有分支：single ✔ / multi ✔ / failed ✔ / empty ✔（`v2.progress.empty`） / queue+paused ✔（`projectActionVisibility` 以队列为准，`src/ui/sync-v2/task-actions.ts:106-113`）。`log` **✘**：无展开、无统计、无日志行。**数据有**：`SyncTask.log?: string[]`（`src/sync/v2/contracts.ts:326-335`，≤100 行，格式与导入页逐字相同），但 UI 投影 `SyncV2TaskRow`（`src/ui/sync-v2/read-models.ts:67-106`）**没带这个字段** | 视觉差 |

---

## 3. `功能缺` 汇总（3 条）

**判据：宿主给不出、改 UI 造不出来。** 凡「宿主已有、只是客户端没接」的一律不算，归接线（见 §3.2）。

| # | 屏 | 缺什么 | 归到哪 | 处置建议 |
| --- | --- | --- | --- | --- |
| F-1 | SY-05（p4/p5） | **插件数据的目录级勾选**。Mockup 要「逐插件列目录 + 体积 + 勾选」（`~/.mnemon/memory 1.6 MB`、`web-search 声明版本不受支持`）。同步侧选择面只有分区级：`SyncSelectionPayload`（`sync-api.ts:191-230`）只有 `sections` + `sessionsInclude`，**没有 `includeItems` 维度** | 契约扩展（宿主 + 客户端同时改） | 不做「造目录树」。要么扩 `SyncSelectionPayload`（导出侧 `selection-model.ts` 已有同构能力，可对齐命名空间），要么 p4/p5 按「未支持」画可解释占位（`v2.unavailable` 同款诚实文案）。**建议先问**：目录级同步会让「分区级未裁决冲突」的粒度跟着变，属高风险 |
| F-2 | SY-06（commits） | **未推提交清单**。`SyncWorkDirFacts`（`sync-api.ts:162-179`）只有 `ahead: number \| null`，无 sha / subject / 时间 ⇒ Mockup 的 `a41f9c2 · 同步：设置 3 项 · 3 分钟前` 三行造不出来 | 宿主侧 `/sync/status` 的 workdir 自检加字段（`git log --oneline -n`，只读） | 值得做：`reclone` 会**丢弃**这些提交（`workdir.recloneConfirmMessage` 已警告），不给清单就让用户在看不见的内容上签字 |
| F-3 | SY-11（norender / 独立 view） | **对象级三侧 hash**。装配点自证：`readConflict` 只接「分区级 pendingMerge」，pending 分区返回 `conflict-undetermined`（读不出），非 pending 返回 `null`（确知没有）——`src/sync/v2/engine/assemble.ts:17-19` | 数据源（v1 没有对象级三侧 hash） | **不补**。产品现有能力是**分区级三方**（v1 `merge-preview` → `SyncConfirmView:401-422` 已渲染，真数据）。对象级 hash 要等 v2 差异引擎把 `diff` 的三侧信息落成对象级；在那之前 Mockup 的 `sha256:7d10…` 三块只能用「暂无数据源」占位 |

### 3.1 三条宿主能力的接线进度（派工单要求的那一行）

| 能力 | 端点 | 引擎/数据源 | 客户端 | 结论 |
| --- | --- | --- | --- | --- |
| `v2/diff` | `sync-v2.ts:495`（POST，只读不过写门） | **真源已注入**：`index.ts:2757` 传 `credentials` + `scanLocal` → `assemble.ts:99-108` 造 `createLazyHostDiffSource`；投影 `read-models.ts:217` 五类含 `unknown` | `sync-api.ts` / `routes.ts` 命中 **0** | **纯接线活**（+ 一屏 UI）。SY-10 与 SY-01「先看差异」共用这条链路 |
| `v2/conflict` | `sync-v2.ts:554` | **对象级源不存在**：`assemble.ts:17-19` 明写只接分区级、pending 返回读不出 | 命中 0 | **不是接线活**（F-3）。分区级三方已在 v1 落地 |
| `v2/undo` | `sync-v2.ts:573` | **账本无生产者**：`assemble.ts:20-21`「`readChangeRecords` 装配点拿不到 ⇒ undo 源不出现、端点如实 `capability-missing`」 | 命中 0 | **不能当「回到某一版」**。真正可用的是 `v2/snapshot-objects` + `v2/restore`（两条都有真源，见 SY-12） |

### 3.2 听着像功能缺、实测是接线活（6 条，不要当欠账）

| # | 项 | 为什么是接线 |
| --- | --- | --- |
| W-1 | SY-10 整屏 + SY-01「先看差异」 | 端点 + 引擎源 + 投影函数全在，缺客户端方法与 UI |
| W-2 | SY-12 整屏 | `snapshot-objects` 真读盘、`restore` 带安全副本凭证；缺客户端方法 + 5 步 UI（批量 = 客户端串行） |
| W-3 | SY-13 `log` 态 | `SyncTask.log` 已有（≤100 行、格式与导入页一致），缺 `SyncV2TaskRow` 投影字段 + UI |
| W-4 | SY-08 ⑤ 失败条 | 上次结果在 `GET /sync/history`（`routes.ts` 有 `history`），把 toast 的一句话变成常驻条 |
| W-5 | SY-01 `syncing` 的 7/12 与取消 | 主按钮已走 v2：进度在 task `progress.done/total`，取消在 `POST /sync/v2/tasks {action:'cancel'}`（`task-actions.ts:110` 对 `queued \|\| running` 都允许）。缺口：客户端要先 `GET tasks` 找到当前 running 的 id |
| W-6 | SY-01 `default` 的「已是最新」 | `syncflow.upToDate` 键已在字典（`sync-locales.ts:146`），组件零引用 |

---

## 4. 承载方式（按已裁决口径，不重算）

| 项 | Mockup | 产品 | 处置 |
| --- | --- | --- | --- |
| `sync-conflict` 的「返回差异」二级页 | 页面切换 | 弹窗/任务面板内一态 | **不算差距** |
| `sync-settings` 的「返回 / 确定」 | 二级页 | 嵌套 Modal（`view==='sessions'`） | **不算差距** |
| 右置抽屉 | 无此屏用到 | —— | —— |
| `sync-diff` / `sync-restore` / `sync-push-preview` | 弹窗 | `Modal wide`（`common/Modal.tsx`，已有 `dialogWide` + `dialogBodyScroll`） | 按 `Modal wide` 实现 |
| 通道卡折叠 | Mockup 有 chevron | 产品有 `Collapse` + `aria-expanded/controls`（`SyncPanel.tsx:1226-1256`） | 保留 |

> 视觉（排版 / 层级 / 间距 / 控件外观 / 密度）**全按 Mockup**；本节只管「用页面还是弹窗」这一层。

---

## 5. 原语缺口

`common/ui.tsx` 20 个原语 + `common/MoreMenu.tsx`（已支持 `mode='command'`）。核对结果：**13 屏零新增原语**。

### 5.1 该复用没复用（4 处，全部可直接换）

| 处 | 现在 | 应复用 | 依据 |
| --- | --- | --- | --- |
| SY-02 通道动作 | 5 颗 inline `Button`（`SyncChannelEntryCard.tsx:198-240`） | `MoreMenu mode='command'`（含 danger 项、`menuitem` 不带 `aria-checked`） | 环境页 `ad4542da` 已把这套落地并带 `M-6` 守卫；同步页同类需求不必再写一套 |
| SY-10 筛选 chips | 无 | `Chip`（`ui.tsx`，`PushPreviewCard.tsx:61` 已在用） | Mockup 的 `.sy-chip` / `.sy-chip-on` / `.sy-chip-warn` 与 `Chip` 同形，只需扩 2 个布尔/色调 |
| SY-12 五步流程 | 无 | `Stepper`（`ui.tsx`；`SyncConfirmView.tsx:270` 已在用，外壳类 `wizardStepperRow`） | 5 步 ≤ 原语支持的任意步数 |
| SY-09/SY-12 结果逐项 | `SyncConfirmView` 已用 `Banner` + `ul` | 沿用；SY-12 result 态复用同一套「已写入/已最新/失败」措辞 | 不必新建 |

### 5.2 需要小幅扩展（2 处，扩展优先于新建）

| 原语 | 扩展 | 理由 |
| --- | --- | --- |
| `Chip` | 加 `selected` 与 `tone='warn'`（或 `data-tone`） | 差异筛选需要「选中 / 有冲突」两态；不加就得新建 `.syncDiffChip*` 三个类 |
| `ProgressBar` / `Spinner` | 已有 `progressIndeterminate`（`SyncActivityBar.tsx:24` 在用）；若要「7/12 + 条」需允许 `label` 同行 | 否则每个进度块自带一套排版 |

**CSS 侧配比**：同步页 TSX 引用 **137 个类名，`module.css` 里 0 个未定义**（`view-06` 守卫同口径）；名字含同步词的规则 **105 条**；`module.css` 现 **9125 行**（`npm run css-budget` 口径封顶 9124 → 已 +1，Phase B 每次加规则要同轮减）。新增体量预估：diff 屏 ≈ 40 行、restore 屏 ≈ 60 行、日志块 ≈ 15 行；`⋯` 菜单 / 失败条 / chips 复用原语 ≈ 0 行。

**同步页几乎不落 `LAYOUT_ONLY`（A 组）**：`page-shell-triage.md` 里只有 `syncChannelBody` 一条被列入（B 组「应换原语」）。也就是本轮样式改动主要在**组件节**，不受 A 组「只许布局属性」约束 —— 但也不许新开 css 文件（`AGENTS.md`）。

---

## 6. 保留清单（硬规矩 3：图里没有、代码里有）

同步是最危险的域：删任何一条「Mockup 没画」的东西都可能让人**以为同步成功**或**丢掉恢复能力**。

| # | 功能 | 干什么 | 为什么不能删 |
| --- | --- | --- | --- |
| P-1 | `SyncProbeRow`（`SyncProbeRow.tsx:176`） | 只读连通性自检（凭据/地址是否真能用），回 `snapshotCount` / `createdCollections` | 唯一能**事前**证明凭据可用而不写任何东西的入口；没了就只剩「推一次看它报什么错」 |
| P-2 | `SyncLogList`（`SyncLogList.tsx:240`） | 操作日志：4 项统计 + 17 类自动同步跳过原因 + 通道 + 时间 | 失败后唯一的留痕（产品**没有**常驻失败条，只有 toast）；`history.autosyncReason*` 那 17 个键全挂在它身上 |
| P-3 | `SyncMergeTask`（`SyncMergeTask.tsx:76`） | `sync-merge` 任务面板，承载逐项裁决 + `restoreId` 回滚 | 一键同步改走 v2 后，这是**逐项裁决**（Mockup SY-09）唯一的实施载体；删了就没有「我能一项一项看」的路 |
| P-4 | `SyncSecuritySection` 的**解密密码**（`:165`） | 保存解密密码 / 清除 | Mockup p2 只画加密密码 + 包含密钥。加密快照必须在另一台机器能解开，删了就断恢复 |
| P-5 | 未落地分区明细（`SyncChannelEntryCard.tsx:148-184`） | `未落地的 N 个` + 原因 + 分区名 + 单独的重试进行态 | `AGENTS.md` 硬规则「未裁决冲突与未落地分区绝不上行」的唯一可见面；`skipped:'unlanded-dropped'` 的出口（`force` / 沿用远端）也靠它解释 |
| P-6 | `AutoApplyPickerDialog` 风险分级与手动专属提示（`:182`） | 低/中风险档、`sessions/workspaces/pluginData` 不进自动、`hiddenPicked` 说明 | 「自动同步只传 `auto` 档」是硬规则（`AGENTS.md` 同步节）；Mockup 的 pick 态只画 12 个勾选框，看不出哪些永远不自动应用 |
| P-7 | `SyncV2UnavailableNote`（`:29`） | 6 类 `reason`「读不出」+ 13 条 `v2.unavailable.*` 文案 | Mockup 假定数据都有。删了就会退化成空数组/0/假百分比（`availability.ts` 的设计初衷） |
| P-8 | `SyncChannelSkeleton`（`SyncChannelSkeleton.tsx:117`） | 首屏骨架（`syncChannelSkeletonPlan`） | 没有它，`status` 未回来时页面显示「未配置」假象（`SyncPanel.tsx:1367-1376` 的教训） |
| P-9 | 分区的 5 类徽章（`SyncSettingsDialog.tsx:316-326`） | `portable` / `platformSpecific` / `deviceSpecific` / `manualOnly` / `recommended` | 「逐分区放行」与「设备相关默认不同步」是安全边界；Mockup p1 只有分区名 + 勾选框 |
| P-10 | 推送侧的 `pushPreserved` / `remoteDropHint` / 体积告警（`PushPreviewCard.tsx:37-53`） | 沿用行、不进最新快照的分区、单分区 >100 MiB / 合计 >500 MiB | ADV-15/16 的诚实性：不写清「这一行没重新导出」「这个分区不进最新」，用户会把预览读成全量 |
| P-11 | `channel.clearGitSignOut` 说明（`sync-locales.ts`） | 断开 Git 会连带删 token、GitHub 登录失效 | Mockup 断开项只有一行红字；不留这句就是一次静默的凭据删除 |
| P-12 | GitHub device flow（`ChannelConfigDialog.tsx:201`）+ `repoPicker` 新建仓库 | 免手输 token 授权；建私有仓库 | Mockup 画了登录态；删了就得让用户去手工敲 PAT —— 与「token 只写凭据库」的既有实现冲突 |

---

## 7. 派工单四条情报的核对结果（**3 处需要更正**）

| 情报 | 核对 | 结论 |
| --- | --- | --- |
| ① `POST /sync/v2/diff` / `conflict` / `undo` 都活着，不需要开票 | 端点确实都在（`sync-v2.ts:495/554/573`）；但 `sync-v2.ts:31` 与 `:170` 的注释「本构建恒为 undefined」「RoutesEnv 上没有 syncV2Engine」**已过期**：`src/index.ts:2757` 已传 `makeSyncV2Engine(...)`，`:2758` 传 `createSyncV2RunHost(...)` | **成立**，另附：那两处注释要当「过期文档」看，别据它判断端点不可用 |
| ② `SyncApi.cancel()` 已存在，缺的只是 UI 入口，不是需新增端点 | 方法在（`sync-api.ts:1251`），**但语义不是中止同步**：宿主 handler（`src/routes/sync.ts:1163-1177`）的注释是「取消 / 清理差异确认会话（丢弃临时 ZIP，零副作用）」，只删 `syncSessions` 里那张临时包 | **半对**：`cancel` 不能当中止按钮用。真正的中止能力在 **v2 任务**（`POST /sync/v2/tasks {action:'cancel'}`，`task-actions.ts:110` 对 `queued \|\| running` 都允许）。所以「取消同步」= 接线活 W-5，**不是**「复用 `/sync/cancel`」 |
| ③ `SyncV2Devices.tsx`（76 行）已存在，由 `SyncV2Section.tsx:76` 渲染 | 已在（`SyncV2Devices.tsx:76`，`export SyncV2Devices`），挂在 `SyncV2Section.tsx:221` | **成立**（行号 `:76` 实为 `:221` 渲染） |
| ④ `pages.md` 路径有效、行号全过期 | 成立；另加一条：`screen-map.md` 的状态列也已落后于 Mockup（`sync-settings` 3 态 → 实际 5 态、`sync-workdir` 2 → 3、`sync-restore` 被记成「多屏合一」但 Mockup 有完整 5 态流程） | **成立 + 补充** |
| 补充（**原情报未提，必须报**） | `v2/undo` **不是**现成的「回到某一版」：`assemble.ts:20-21` 明写账本（`ChangeRecord` 流）在 v2 里没有生产者，装配点拿不到 `readChangeRecords`，因此 undo 源不出现、端点如实 `capability-missing` | 「回到某一版」只有 `snapshot-objects` + `restore` 这条路（两条都有真源） |

---

## 8. 四个数

| 项 | 数 | 说明 |
| --- | --- | --- |
| `已实现` | **5** | SY-02 / SY-03 / SY-04 / SY-07 / SY-09 |
| `部分` | **6** | SY-01 / SY-05 / SY-06 / SY-08 / SY-11 / SY-13 |
| `缺失` | **2** | SY-10（diff，接线活）/ SY-12（对象级恢复，接线活） |
| `功能缺` | **3** | F-1 插件数据目录级勾选 / F-2 未推提交清单 / F-3 对象级三侧 hash |

> 与 `screen-map.md` 的差异说明：那份表 `状态` 列写的是「落点是否存在」（13 屏里 10 已实现 / 2 部分 / 1 缺失），我判的是「每个 `data-for` 状态有无渲染分支」。两者不冲突，是两种口径；建议把列名改成 `落点状态`（那是审计的文件，我不动）。

---

## 9. Phase B 风险与守卫

| 风险 | 具体 | 处置 |
| --- | --- | --- |
| `sync-v2-views.test.ts` 的 `view-01` | 4 个 v2 视图文件**禁止自持状态/定时器/请求**（`:66-71`）。SY-13 的「日志展开」需要展开态 ⇒ 直接加 `useState` 会红 | 展开态放**装配层**（`SyncV2Section.tsx:78` 已有 `open`，同款做法），视图只收 `logOpen` + `onToggleLog` |
| 同文件 `view-04` | 整块视图只许**一处** `style=`，且必须是 `bar.percent`（`:102-109`） | 日志块宽度不许内联；`<pre>` 用现成类（`conflictPreviewText` 先例） |
| 同文件 `view-05` / `view-06` | 引用的字典键 zh+en 必须都在；`css.X` 必须在样式表里定义 | 新增键只能**追加**（`engine-locale.test.ts` 指纹冻结只许追加）；新增类必须同轮写进 `module.css` |
| `file-size-ratchet` | `SyncPanel.tsx` 1550 行（上限见 `tests/file-size-ratchet.test.ts`）、`module.css` 9125 | 新 UI 一律**新文件**（`sync/diff/*`、`sync/restore/*` 平铺同目录），主文件只加装配行；`module.css` 加多少同轮减多少 |
| `i18n-hardcoded-guard` | 全部文案进 `sync-locales.ts` 的 zh + en 两段 | 差异五类/恢复五步/日志统计三组新键同轮进两侧 |
| 禁区 | `src/sync/*.ts` 只读 | `snapshot-objects` / `restore` / `diff` 都只经 HTTP |

---

## 附. 复核命令（`.tmp/` 已 gitignore，脚本不入库）

```powershell
cd D:\Projects\personal\dsh-config-manager
node .tmp\sync-pilot\mockup.mjs     # 13 屏 Mockup：main 槽位文案 / 控件 / dsh-states / data-for
node .tmp\sync-pilot\census.mjs     # 34 个产品文件的 export / i18n 键 / 原语 / 特征标记
node .tmp\sync-pilot\lines.mjs      # 关键证据行号（cancel / snapshotId / Stepper / conflict 三侧）
node .tmp\sync-pilot\v2sem.mjs      # 客户端对 v2 各 path 引用计数 + /sync/cancel handler
node .tmp\sync-pilot\v2handlers.mjs # 9 条 v2 端点逐条：是否过引擎 / 是否真读盘
node .tmp\sync-pilot\dict.mjs       # zh 597 键 + 概念检索（待推/差异/安全副本/提交… 各命中几条）
node .tmp\sync-pilot\reuse.mjs      # 内联 style / px 字面量 / 原生控件（该复用没复用的量化）
node .tmp\sync-pilot\cssmap.mjs     # 同步页引用的 137 个类 vs module.css 定义（0 未定义）
```

**基线（本文件定稿时）**：`SyncPanel.tsx` 1550 行、`sync/**` 30 个 `.tsx`、`sync-locales.ts` 1361 行（zh 597 键）、`module.css` 9125 行、`v2` 路由 9 条、`sync` 路由 25 条。
