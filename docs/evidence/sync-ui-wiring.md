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

## 同步页账本与冲突工作台接线（2026-12-18）

- **同步页**：`SyncConflictResolveCard` 只统计 open 冲突；1–5 条保留逐行动作并提供「打开冲突页」，>5 条只出摘要 + 「处理 N 项冲突」；`SyncConflictWorkbench` 支持路径搜索、类型/分区筛选、分组、逐条与批量裁决、现有 `SyncConflictDetail` 证据（原文读不出时仅哈希）。
- **账本**：`SyncRecentUndoCard` 请求最近 5 条并只在 `nextCursor` 非空时给「查看全部」；`SyncUndoListPage` 使用 `PageHeader`/`Toolbar`/`SearchInput`/`Select` 做筛选与加载更多；`SyncUndoRow`/`SyncUndoDetail` 负责行内逐路径动作与按需 diff；撤销仍由 `SyncUndoDialog` 三段式确认。
- **接线**：新增客户端 API 方法均走 `SyncApi`；无新顶层路由；`POST /sync/v2/undo` 与 `POST /sync/v2/conflict` 的 action 契约见 `docs/contracts/sync-v2-api-v1.md`。
- **实测**：隔离 web 实例真实构建中，冲突卡/工作台/账本卡/账本全量与详情均可渲染、控制台零错误；账本与冲突列表用只读 mock 验证，未对真实数据执行 resolve 或 apply。

## 撤销账本行动作区固定与整行宽详情（2026-12-18）

- **问题**：账本行原先把展开箭头放在左侧内容区、撤销按钮交给 `RowList` 的居中对齐；展开详情把行撑高后，撤销按钮被重新居中发生位移，详情也只能占动作列左侧的内容宽度。
- **改动**：`SyncUndoRow.tsx` 改为专用 `UndoList`（仍复用 `rowList`/`rowListItem` 外观）；行头 `.undoRowHead` 顶部对齐，右侧 `.undoRowActions` 固定放「撤销」+ 展开/收起箭头按钮；详情放在行头下方 `.undoRowDetail` 中横跨整行，差异行改为 `width: max-content` 由 `.undoDetailScroll` 横向滚动。展开/收起按钮带 `aria-expanded` 与中英 `aria-label`/`title`，去掉行文本区域的整块点击切换。
- **实测**（真实构建、只读 mock、1280×900）：卡片行展开前后「撤销」按钮 `x=904, y=606.8` 不变，展开按钮位于其右侧（`x=948`）且中心同高；行宽 501、行头内宽 481、详情滚动区 479（面板 1px 边框内），详情已横跨整行。全量子视图同样通过；控制台 errors `[]`。
- **行点击与动画**：`UndoRow` 把整行（含卡片空白）接为点击展开/收起；`undoRowActions` 与 `undoRowDetailInner` 阻止冒泡，避免点撤销或详情内路径按钮时误收。详情改用既有 `Collapse` 原语（与产物库相同的 `grid-template-rows: 0fr ⇄ 1fr` 0.18s 过渡），内层 `.undoRowDetailInner` 做间距过渡与内容 60ms 延后淡入；`motion.css` 的 reduced-motion 块关闭这些过渡。首次展开前不挂载详情，因此收起行不会提前请求 detail。
- **实测（补充）**：点击行正文展开/收起、箭头按钮与详情内路径按钮均只切换预期状态；行高 76 → 174.5（采样中）→ 175.5；计算样式 `transition-property: grid-template-rows, visibility`、`duration: 0.18s, 0s`；全量页同样通过；控制台 errors `[]`。

### 临时演示入口与冲突预览数据（2026-12-18，验收后已移除）

- **当前状态**：用户查看真实页面并验收后要求移除临时演示。`src/client/sync/v2/conflict-demo.ts` 已删除；`SyncConflictResolveCard` 不再有 `onOpenDemo` 入口，`SyncSubviews` 不再有 `conflicts-demo` 子视图，`SyncConflictWorkbench` 与 `SyncConflictEvidence` 不再有 `demo` 分支，中英 `v2Conflict.demo*` 文案已删除。冲突卡恢复「open 0 条且无错误时不渲染」，工作台与证据只走真实 `conflict` 接口。
- **原用途（当时记录）**：真实冲突为 0 时在卡片上提供「预览冲突工作台（演示数据）」按钮，以 8 条 open + 1 条 `resolved-pending` 本地演示数据预览冲突工作台；演示裁决只改内存列表、不发 `conflict` 请求、不写真实冲突库。当时实测入口、工作台、批量与 `pending` 计数均可见且控制台 errors `[]`。

### 撤销确认弹窗对象清单内边距（2026-12-18）

- `SyncUndoDialog` 的计划清单容器同时使用 `diffScroll` 与 `planScrollPadded`；实测计算样式 `padding: 4px 8px`，清单文字不再贴住边框。

### 冲突工作台行：动作固定、证据整行宽与展开动画（2026-12-18）

- **结构**：`RowList` 新增可选 `below`（全宽次级内容）；传入后使用堆叠行头（`.rowListItemStacked` + `.rowListItemHead` + `.rowListItemBelow`），行头在顶部横排、动作固定在右上，`below` 横跨整行。现有未传 `below` 的 `RowList` 用法保持不变。
- **证据**：冲突工作台把证据从路径文本列移到 `below`，用既有 `Collapse` 原语（`grid-template-rows: 0fr⇄1fr` 0.18s、内容 60ms 淡入）播放展开/收起；`SyncConflictEvidence` 按行持有加载状态，首次展开才请求真实三方证据，收起时保留内容以播放收尾动画。
- **单边框**：工作台证据内的 `.conflictDetail` 去掉外框/内边距/背景，只保留 `SyncConflictDetail` 内部的 `.diffScroll` 边框。
- **实测**（真实构建、只读 mock、1280×900）：展开前后「采用远端」`x=902, y=454.3` 与展开按钮 `x=966, y=457.3` 完全不变；行宽 525、证据面板 505（行内左右 10px 内边距）；外层 `.conflictDetail` 边框 `0px`、内层 `.diffScroll` 边框 `1px`；行高 `40 → 287.8（采样中）→ 292.3`，计算样式 `grid-template-rows, visibility`、`0.18s`；收起期间内容仍挂载、动作位置不变；控制台 errors `[]`。

### 工具栏搜索在左、筛选在右（2026-12-18）

- `Toolbar` 新增可选 `searchFirst`：搜索框先渲染、用 `.statusSpacer` 把筛选推到右侧；其它调用方不传该参数，布局不变。
- 冲突工作台与账本全量页都传 `searchFirst`；实测工作台搜索框 `x=494`、类型筛选 `x=771`、分区筛选 `x=887`，搜索在左、筛选在右，控制台 errors `[]`。

## 冲突裁决按钮目标状态化（2026-12-18）

- **按钮与提示**：`v2Conflict.keepLocal/useRemote/delete` 改为「本机为准 / 远端为准 / 两边都删除」；单侧缺席时 `title` 说明实际后果（本机已删除→删除远端；远端已删除→删除本机）。`SyncConflictResolveCard` 与 `SyncConflictWorkbench` 使用同一 hint 映射；批量条只显示公共的本机/远端为准，始终不含两边都删除。
- **实测**（真实构建、当时使用的临时演示数据，该演示入口已移除）：`skills/demo-portal/SKILL.md`（本机删除/远端有）与 `settings/model.json`（远端删除/本机有）都显示「本机为准」「远端为准」，无「两边都删除」；`mcp/connectors.json`（两侧都有）显示三个按钮且 `title` 为「删除本机与远端」；在演示工作台点单侧行的「本机为准」后该行消失、pending 从 1 增至 2；选中两行后批量条显示「本机为准 2 项」「远端为准 2 项」且无两边都删除；控制台 errors `[]`。

## 从某一版恢复对象：后台化与恢复副本界面（2026-12-18）

- **入口与弹窗**：同步通道卡 `⋯` 的「从某一版恢复对象」打开 `SyncRestoreDialog`；确认后立即重置并关闭，只发一次 `api.restoreBatch(snapshotId, items)`；进度由 `withMutationGate('sync-v2-restore')` 登记的 operation run 显示在运行中心（`sync-v2-restore` 已在 `KNOWN_RUN_OPS` / `RUNNING_OP_TARGETS` / `runs.op.*`）。
- **恢复副本**：选快照步骤的「恢复副本」按钮调用 `api.listRestoreCopies()` 显示 `RestoreCopiesBody` 列表；每项「退回」调用 `api.applyRestoreCopy(token, planId)`，成功 toast 并刷新，失败显示脱敏原因；新 op `sync-v2-restore-copy` 已登记运行中心标签。
- **时间线首开只读**：`loadSnapshots` 传 `api.v2Versions({ fetch: announce })`，首开/切通道不联网，手动刷新（`announce=true`）才 fetch。
- **验证**：`node --test src/client/sync/sync-restore-wiring.test.ts src/ui/sync-restore.test.ts src/client/common/feedback/progress-indicator-guard.test.ts src/client/sync/sync-api.test.ts src/ui/runs-view.test.ts` 通过；`npm run build` + `src/client/bundle-selfcontained.test.ts` 通过；真实 DSH Web 截图因 `http://127.0.0.1:53013` 需要 Host 登录令牌而 NOT VERIFIED。

## 环境 › 空间：同步账本与祖先缓存卡（2026-12-18）

- **入口**：环境页「空间」子视图在 `DiskUsageCard` 下增加 `SyncLedgerSpaceCard`；`ConfigManagerSection` 把 `syncApi`/`syncT` 经 `EnvironmentPanel` 传入 `EnvironmentSpaceView`。卡片只读 `GET /sync/v2/ledger`；点「清理」时重新取 `preview` 的 `planId`，二次确认后带 `planId` 调 `apply`；成功后刷新本卡并递增 `DiskUsageCard` 的 `refreshToken` 触发 fresh 重扫。
- **状态**：正常态显示撤销账本/祖先缓存两行（事务数、对象数、占用、上限 100 / 256.0 MB）、可释放量与清理按钮；超限与最新一条超预算显示提示；加载失败显示错误与重试；`blocked` 显示「读不出账本或基线，清理已停用 · 基线清单损坏/账本记录损坏」并禁用清理；确认弹窗写明将删事务数与对象数及释放量。
- **真实渲染验证**：通过独立预览页（`.tmp/design/real-ui/preview.html`，tsdown 打包真实 `SyncLedgerSpaceCard` 与样式，mock API）用 Chromium 1255 在 900×1000 DPR2 渲染：正常 2 个列表行且清理可用；点击清理出现确认弹窗（「将删除 4 条旧事务和 6 个对象，释放 5.1 MB」），确认后卡片变为 100 条/124 对象/可释放 0 B 且按钮禁用；超预算与阻塞态文案可见、阻塞时按钮禁用；空账本显示 0 条事务/0 个对象/0 B 且按钮禁用；控制台 errors `[]`。截图：`ledger-space-01-normal.png` … `ledger-space-06-empty.png`（`.tmp/design/real-ui/shots/`，未入库）。
- **未验证**：真实 DSH Web 实例（`http://127.0.0.1:53013`）需要 Host 登录令牌，无法用 Playwright 登录；真实页面的外框/主题与宿主 token 未做整页验收，隔离预览中的 `--dsw-*` 为近似值。
