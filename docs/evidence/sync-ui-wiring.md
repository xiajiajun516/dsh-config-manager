# 同步页接线台账（2026-12-04）

> 作用域：`src/client/sync/**`（26 个 `.tsx` + `sync-api.ts` / `sync-view.ts` 等）、`src/client/common/routes.ts` 的两个路由族、`src/routes/sync.ts`（24 条端点）、`src/routes/sync-v2.ts`（7 条端点）。
> 目的：回答一个具体问题 —— **同步页上每一个能点的东西，后面到底接了什么；哪些点下去没有后端**。与 `sync-v2-audit-ui.md` 的分工：那份判「缺什么能力」，本份判「已有什么接线、断在哪」，可直接用于排期与验收。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读；未运行 `npm test` / `npm run build`；未改任何源码；**未在真机上逐个点击**（见 §4）。
> 证据口径：每条带 `路径:行号`。行号 = 2026-12-04 工作副本（`main`，快照 `refs/agent-checkpoints/20261204-193548-docs-evidence-sync-ui-wiring.md`）。**行号会随重排漂移，复核时按符号名 grep 而不是按行号定位。**
>
> **2026-12-11 复核（夜间自主）**：本文件 §3 的「没接」清单已被后续提交推进，**读 §3 前先看这张表**。
>
> | 项 | 2026-12-04 判定 | 2026-12-11 实测 | 证据 |
> | --- | --- | --- | --- |
> | `v2/diff` | 客户端连方法都没有 | **已接**：`previewDiff()` + SY-10 一屏（`SyncDiffDialog`/`SyncDiffView`） | `sync-api.ts` 的 `previewDiff`、`sync-diff-wiring.test.ts` |
> | `v2/restore` | 同上 | **已接**：`snapshotObjects()` + `restoreObject()` + SY-12 五步（`SyncRestoreDialog`/`SyncRestoreViews`） | `sync-restore-wiring.test.ts` |
> | `v2/conflict` | 同上 | **仍空**，路由侧如实回 `capability-missing`（对象级三侧无数据源，F-3 已裁） | `assemble.ts` 文件头、`SyncConflictDetail.tsx` |
> | `v2/undo` | 引擎缺账本 | **仍空**：`readChangeRecords` 无生产者 ⇒ 端点 `capability-missing`；客户端零方法 | `engine/assemble.ts` 装配注释 |
> | `SyncApi.pull()` / `applyMerge()` | 有方法、界面零调用 | **方法已删除**（不是「未接」），`mergePreview()` 由主按钮经 `sync-entry.ts` 使用 | 全仓 grep 零命中 |
> | `v2` 任务三动作 | 半接（缺 executor） | **已接**：`engine/executor.ts` 有生产实现（`groups.ts` 装配），`/sync/v2/run` 由 `runner.ts` 产任务 | `engine/{executor,groups,runner}.ts` |
>
> 结论订正：**§3.A 的「后端有路由、客户端连方法都没有」现在只剩 `undo` 与 `conflict` 两条，且都是数据源缺失而非接线活。**

---

## 0 结论

**51 个可点项里 45 个已接线，6 个没接。**（2026-12-04 时点；**2026-12-11 复核后只剩 `v2/undo` 与 `v2/conflict` 两条数据源缺口 —— 见文件顶部复核表**。）

没接的 6 项分四类（§3 详表）：

| 类 | 数量 | 形态 |
| --- | --- | --- |
| A | 4 | 后端有路由，**客户端连方法都没有**（`/sync/v2/diff`、`/conflict`、`/restore`、`/undo`） |
| B | 2 | 客户端有方法，**同步页零调用点**（`pull`、`applyMerge`） |
| C | 2 | 别的页面接了、同步页没接（`download`、`deleteSnapshot`） |
| D | 1 处 | 界面与路由都完整，**后端能力缺**（v2 任务三动作没有 executor） |

> B 与 C 会重复计数（`download`/`deleteSnapshot` 既是「有方法没调用」也是「别的页面在用」），按最具体的那一类归。

---

## 1 页面级（通道卡）

| 控件 | 渲染点 | 点了做什么 | 路由 | 态 |
| --- | --- | --- | --- | --- |
| 「同步」主按钮 | `SyncPanel.tsx:1270` | `runSyncSmart` → `resolveSmartSync` 做一次只读合并预览 → 有变更走 `runSync` 进差异确认 → 逐项确认后导入 | `POST /sync/merge-preview`（`sync-entry.ts:44`）→ `/sync/sync` → `/sync/apply-items` | ✅ |
| 「推送」按钮 | `SyncPanel.tsx:1276` | `runPushPreview` 开预览弹窗（`push:true` 体） | `POST /sync/push`（`preview:true`） | ✅ |
| 「强制推送」勾选 | `SyncPanel.tsx:1462` | 只改本地 `forcePush`，确认时带上（issue 140：内容没变时缺省不新建快照） | 随 `/sync/push` | ✅ |
| 「确认推送」 | `SyncPanel.tsx:1481` | `runPush` | `POST /sync/push` | ✅ |
| 快照下拉 | `SyncPanel.tsx:1287` | 展开即拉列表；选中立即按该快照同步 | `POST /sync/snapshots-list` → `/sync/sync` | ✅ |
| 刷新快照（图标） | `SyncPanel.tsx:1312` | `loadSnapshots(…, true)` | `POST /sync/snapshots-list` | ✅ |
| 连通性自检（图标） | `SyncPanel.tsx:1317` | `SyncProbeRow` → `api.probe` | `POST /sync/probe`（`sync.ts:814`） | ✅ |
| 「同步设置」入口 | `SyncPanel.tsx:1254` | 打开分区/加密弹窗 | 无请求（本地） | ✅ |
| 「通道配置」入口 | `SyncPanel.tsx:1227` → `SyncChannelEntryCard.tsx:97` | 打开连接配置弹窗 | 无请求 | ✅ |
| 「断开」通道 | `SyncPanel.tsx:1228` → `SyncChannelEntryCard.tsx:207` → `ChannelClearConfirmDialog` | 确认后清配置 + 凭据 | `POST /sync/config`（`clear:true`） | ✅ |
| 「重试未落地」 | `SyncPanel.tsx:1230` → `SyncChannelEntryCard.tsx:164` | `retryUnlanded` 真跑一轮自动同步 | `POST /sync/autosync/run`（`sync.ts:1264`） | ✅ |
| 「自动同步」入口 | `SyncPanel.tsx:1232` → `SyncChannelEntryCard.tsx:216` | 打开自动同步设置 tab | 无请求 | ✅ |
| 通道卡折叠 / 未落地展开 | `SyncChannelEntryCard.tsx:150`, `:234` | 本地显示 | — | ✅ |

---

## 2 弹窗与面板

### 2.1 通道配置（`ChannelConfigDialog`）

| 控件 | 渲染点 | 路由 |
| --- | --- | --- |
| GitHub 登录（device flow） | `ChannelConfigDialog.tsx:225` | `POST /sync/github/start`（`sync.ts:592`）→ `/github/poll`（`:625`） |
| 取消登录 | `ChannelConfigDialog.tsx:230` | `POST /sync/github/cancel`（`sync.ts:668`） |
| token 有效性校验 | `SyncPanel.tsx:840` | `POST /sync/github/validate`（`sync.ts:683`） |
| 刷新仓库列表 | `SyncRepositoryPicker.tsx:196` | `GET /sync/github/repositories`（`sync.ts:718`） |
| 新建仓库 | `SyncRepositoryPicker.tsx:237` | `POST /sync/github/repositories`（同 path，handler 内按 method 分发） |
| 仓库下拉选择 | `SyncRepositoryPicker.tsx:180` | 本地 |
| GitHub / WebDAV / S3 / Gist 表单字段（约 15 个） | `ChannelConfigDialog.tsx:163–465` | 写 form state；保存 → `POST /sync/config`（`sync.ts:382`） |

### 2.2 同步设置（`SyncSettingsDialog`）

| 控件 | 渲染点 | 路由 |
| --- | --- | --- |
| 分区勾选 | `SyncSettingsDialog.tsx:310` → `toggleSyncSection`（`SyncPanel.tsx:961`） | `POST /sync/selection`（`sync.ts:1289`） |
| 逐会话选择 | `SyncSettingsDialog.tsx:191`, `:348` | `POST /sync/selection` |
| 清空会话点名 | `SyncSettingsDialog.tsx:353` | `POST /sync/selection` |
| 插件安装开关 / 插件删除开关 | `SyncSettingsDialog.tsx:273`, `:286` | `POST /sync/selection` |
| 加密开关 / 包含密钥开关 | `SyncSecuritySection.tsx:60`, `:70` | `POST /sync/selection` |
| 加密密码 / 解密密码输入 | `SyncSecuritySection.tsx:87`, `:105`, `:148` | 本地；保存时写 DSH credentials |
| 清除已保存密码 | `SyncSecuritySection.tsx:157` | `POST /sync/selection` |
| 完成 / 关闭 | `SyncSettingsDialog.tsx:374` | 本地 |

### 2.3 自动同步卡（`AutosyncCard`）

| 控件 | 渲染点 | 路由 |
| --- | --- | --- |
| 总开关 | `AutosyncCard.tsx:152` → `toggleAutosync` | `POST /sync/autosync`（`sync.ts:1178`） |
| 实时 / 失败回滚 / 间隔 / 冲突策略 | `AutosyncCard.tsx:195`, `:209`, `:225`, `:240` | `POST /sync/autosync` |
| 「自动应用范围」弹窗（勾选 / 全选 / 清空 / 取消 / 确定） | `AutoApplyPickerDialog.tsx:153`, `:167`, `:170`, `:175`, `:176` | 确定 → `POST /sync/autosync` |

### 2.4 工作副本卡（`WorkDirCard`，git 专属）

| 控件 | 渲染点 | 路由 |
| --- | --- | --- |
| relink（重指地址，非破坏） | `WorkDirCard.tsx:118` | `POST /sync/workdir/reset` `{mode:'relink'}`（`sync.ts:345`，过 mutation gate） |
| adopt（合并远端历史） | `WorkDirCard.tsx:124` | 同上 `{mode:'adopt'}` |
| reclone（重建，需确认） | `WorkDirCard.tsx:130` | 同上 `{mode:'reclone',confirm:true}` |

### 2.5 差异确认（`SyncConfirmView`，跑在任务面板里）

| 控件 | 渲染点 | 路由 |
| --- | --- | --- |
| 全部保留本地 / 全部用远端（全局 + 分组级） | `SyncConfirmView.tsx:307`, `:310`, `:362`, `:370` | 本地决策 |
| 逐项勾选 / 分组折叠 / 回滚开关 / 上一步 / 下一步 / 关闭 | `SyncConfirmView.tsx:389`, `:344`, `:423`, `:470`, `:464`, `:484` | 本地 |
| 「执行导入」 | `SyncConfirmView.tsx:473` → `api.applyItems`（`:182`） | `POST /sync/apply-items`（`sync.ts:1021`，过 mutation gate） |
| 取消会话 | `SyncConfirmView.tsx:252`, `:478` → `api.cancel`（`:211`） | `POST /sync/cancel`（`sync.ts:1157`） |
| 「一键回滚」 | `SyncConfirmView.tsx:589` → `api.rollback`（`:220`） | `POST /sync/rollback`（`sync.ts:1375`） |

### 2.6 日志与 Sync 2.0 区块

| 控件 | 渲染点 | 路由 | 态 |
| --- | --- | --- | --- |
| 日志「刷新」 | `SyncLogList.tsx:99` → `api.history`（`:49`） | `GET /sync/history`（`sync.ts:747`） | ✅ |
| v2 折叠 | `SyncV2Section.tsx:179` | 首次展开并行取三张卡 | ✅ |
| v2 概览「刷新」 | `SyncV2Dashboard.tsx:56` → `loadAll` | `GET /sync/v2/tasks` + `/dashboard` + `/devices` | ✅ |
| v2 任务「取消 / 暂停 / 恢复」 | `SyncV2TaskProgress.tsx:137` → `askAction` → `ConfirmDialog` → `confirmAction` | `POST /sync/v2/tasks`（`sync-v2.ts:356`） | ⚠️ 见 §3.D |

---

## 3 没接的 6 项

### A. 后端有路由，客户端连方法都没有（4 条）

| 路由 | 端点 | 引擎侧现状 |
| --- | --- | --- |
| `POST /sync/v2/diff` | `sync-v2.ts:429` | 文件级差异五类（`local-only` / `remote-only` / `both` / `conflict` / `unknown`）**已完整**（`engine/e2e-diff.test.ts` 9 pass） |
| `POST /sync/v2/conflict` | `sync-v2.ts:488` | 冲突三方（本地 / 远端 / 祖先） |
| `POST /sync/v2/restore` | `sync-v2.ts:465` | 历史恢复，读写闭环已验（带真锁，`acquire calls = 1`） |
| `POST /sync/v2/undo` | `sync-v2.ts:507` | 撤销：引擎侧缺账本，本身不可用 |

**硬证据**：`src/client/common/routes.ts:166` 原注释 —— 「diff / conflict / restore / undo 四条写或半写端点不在本族：界面今天不接（无数据源）」；`routes.ts:168-172` 的 `SYNC_V2_API` 只声明了 `tasks` / `dashboard` / `devices` 三个键。全仓 grep `SYNC_V2_API` 共 9 处命中，无一处引用这四个。

### B. 客户端有方法、同步页零调用（2 条）

| 方法 | 定义 | 路由 | 现状 |
| --- | --- | --- | --- |
| `SyncApi.pull()` | `sync-api.ts:1124` | `POST /sync/pull`（`sync.ts:552`） | 全仓只有 `sync-api.test.ts:102`（S-03）、`:420`（S-20）、`:551`（S-27）在调；界面无调用点 |
| `SyncApi.applyMerge()` | `sync-api.ts:1294` | `POST /sync/apply-merge`（`sync.ts:1426`） | 全仓**零调用**（只有定义与路由常量） |

> 注：`mergePreview()` **不是**死方法 —— 它经 `sync-entry.ts:44` 被「同步」主按钮间接使用。审计旧文（`sync-v2-audit-ui.md` §1.2 第 2 行）把它与 `pull` 并列为「零 UI 调用方」，那是 2026-11 的时点，现已不准确。

### C. 别的页面接了、同步页没接（2 条，说明能力已存在）

| 方法 | 路由 | 现有调用方 |
| --- | --- | --- |
| `SyncApi.download()`（`sync-api.ts:1134`） | `POST /sync/download`（`sync.ts:849`） | 产物库 `src/client/library/LibraryActions.tsx:731` |
| `SyncApi.deleteSnapshot()`（`sync-api.ts:1144`） | `POST /sync/snapshot-delete`（`sync.ts:887`，过 mutation gate） | 产物库 `LibraryActions.tsx:387` |

这两条意味着：**「拉取即导入」「删远端快照」在同步页缺席，但在产物库可完成。**

### D. 半接：界面与路由都完整，后端能力缺（1 处）

v2 任务的取消 / 暂停 / 恢复：`SyncV2Section` 的取数与写动作链路完整（确认门 → `postSyncV2TaskAction` → 成功后只刷任务卡、失败把原因码原样显示），但 v2 **没有 `SectionExecutor` 生产实现** —— `sync-group.ts:39` 定义接口，`src/` 下零生产实现（全在 `*.test.ts` 的 `FakeExecutor` / `RecordingExecutor`）。队列里不会产生真任务，点下去大概率得到 `not-found`（404）或 `state-unreadable`（503）。界面守卫如实显示，不假装成功。

---

## 4 验证口径

| 项 | 状态 |
| --- | --- |
| 静态阅读（前端交互点 + 客户端方法 + 宿主路由三方对照） | 已完成 |
| `npm test` / `npm run build` | 未跑（本次只写文档，未改代码） |
| 真机逐个点击 | **NOT VERIFIED** |

**为什么没真机验**：本次是盘点任务，改动为零；逐个点击需要起 DSH、配好 git/webdav 通道、造差异数据，成本远大于静态对照，且静态证据（路由声明 + 客户端方法 + 调用点）已能判定「接没接」。

**用户怎么继续验**：起 web profile（`dsh web`）→ 设置 › 备份与迁移 › 同步，按 §1/§2 的表逐行点，重点看 §3 的 6 项在界面上确实没有入口。

**复核命令**（改完行号后重跑即可对上）：

```bash
# 前端所有交互点
grep -rn "onClick=\{\|onChange=\{\|onAction=\{" src/client/sync --include=*.tsx
# 界面实际调用的 SyncApi 方法
grep -rn "api\.[a-zA-Z]*(" src/client/sync --include=*.tsx
# v2 路由族常量（只应有 3 个键）
sed -n '161,172p' src/client/common/routes.ts
# 两条死方法的调用方（应只剩测试）
grep -rn "\.pull(\|\.applyMerge(" src/client
```

---

## 5 排期建议（建议，非判据）

1. **`/sync/v2/diff` 先接** —— 引擎侧五类齐全、有 9 条通过用例，只缺客户端方法与视图；这是用户最缺的一块（「这次同步会改哪些文件」在界面上看不见）。
2. `/sync/v2/conflict` 次之 —— 依赖 diff 的 `conflict` 类先落地。
3. **先定 `pull` / `applyMerge` 的去留** —— 要么接进界面，要么删掉，别留着当死代码（`knip` 口径会盯上）。
4. `/sync/v2/restore` 可以直接接 —— 读写闭环已验证；`/sync/v2/undo` 等 executor + 对象库 + 账本三件套齐了再说。
5. v2 任务三动作（§3.D）在 executor 落地前，界面上点下去只会得到「读不出」，考虑临时隐藏或标注「实验」。

---

## 6 与既有文档的关系

| 文档 | 关系 |
| --- | --- |
| `sync-v2-audit-ui.md` | 2026-11 的能力缺口审计（十项：无 4 / 半 4 / 有 2）。本份不重复其结论，只修正一处时点变化（`mergePreview` 已被主按钮使用），并补上「接线」这一维度 |
| `docs/plans/2026-12-02-sync-2-rearchitecture/implementation_plan.md` §15 / §16 | 24 行映射表的逐项判定，与本份的 §3.A 对应（A1/A2/B1/A10 卡在 executor） |
| `AGENTS.md` 同步节 | 本份不新增规则；`/sync/v2/*` 四条端点「界面不接」的现状由 `routes.ts:166` 注释承载 |
