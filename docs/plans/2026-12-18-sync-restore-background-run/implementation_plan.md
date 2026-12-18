# 回到某一版：客户端后台化与入口收敛（implementation plan）

**Goal:** 恢复确认后立即关闭弹窗、重置向导状态，由单次批量请求在后端运行并经运行中心展示进度；弹窗不再保留不可见的进度/结果态；入口文案如实表达「从某一版逐对象恢复」，并提供恢复副本的查看与退回入口。

**依据：** 用户 2026-12-18 决策 D1-A、D4-B、D7-B（客户端首开不联网）、D3-A 的界面消费；依赖 `2026-12-18-sync-restore-version-completion` 的后端接口。规则指针 `AGENTS.md`、`docs/architecture/client-ui-rules.md`、`DESIGN.md`、`docs/contracts/sync-v2-api-v1.md`。

## 0 已核实事实

- `src/client/sync/SyncRestoreDialog.tsx` 的 `run()` 先 `onClose()` 再由 `runRestoreSerially` 逐项 POST，并把 `progress` / `result` 写回已关闭弹窗；关闭后进度与结果页不可见，下次打开因未重置仍停在上一轮结果。父层 `src/client/sync/SyncDialogsHost.tsx` 在 `onClose` 时直接 `setRestoreOpen(false)`。
- `src/client/sync/SyncRestoreViews.tsx` 的 `RestoreResultBody` / `RestoreConfirmBody` 与 `src/ui/sync-restore.ts` 的 `runRestoreSerially` 只服务该弹窗；相关接线断言在 `src/client/sync/sync-restore-wiring.test.ts`、`src/ui/sync-restore.test.ts`。
- 运行中心已识别该操作：`src/ui/runs-view.ts` 的 `KNOWN_RUN_OPS` 含 `sync-v2-restore`，`RUNNING_OP_TARGETS['sync-v2-restore']` 指向同步页，字典键 `runs.op.sync-v2-restore` 已存在于 `src/client/locales/shell.ts`；`src/routes/sync-v2.ts` 的写门 `withMutationGate('sync-v2-restore', …)` 经 `src/core/env-lock-lifecycle.ts` 的 `trackOperation` 自动登记 `operation` run。
- 时间线首开默认联网：`src/client/sync/use-sync-panel-controller.ts` 的 `loadSnapshots` 调 `api.v2Versions()` 无参，路由默认 `fetch=1`。
- 同步页 `⋯` 菜单由 `src/client/sync/SyncChannelEntryCard.tsx` / `SyncChannelCard.tsx` 提供，`SyncDialogsHost` 统一挂弹窗。
- 现状入口/标题文案在 `src/client/sync/sync-locales.ts`：`syncflow.restoreEntry` / `syncflow.restoreTitle` 均为「回到某一版」。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 弹窗只保留 `pick` / `objects` / `confirm` 三步；点确认后重置状态、立即 `onClose()`，调用一次 `api.restoreBatch(snapshotId, items)`；完成后只弹汇总 toast，进度与结果由运行中心展示 | D4-B：消除「关闭后才写结果」的不可见状态；与导入后台化同模式 |
| 2 | 删除弹窗内 `running` / `result` 状态、`RestoreResultBody`、逐项 `ProgressRing` 与 `runRestoreSerially`；批量响应解析为纯函数汇总（restored/noop/failed 计数）用于 toast | 不留不再可达的 UI 与死代码 |
| 3 | 入口与标题如实表达逐对象语义：中文「从某一版恢复对象」、英文 `Restore objects from a version`；确认页与结果 toast 同步口径 | D1-A：避免用户以为是整版原子回滚 |
| 4 | 同步页新增「恢复副本」入口：列出后端保留的安全副本（时间、路径、原本是否存在），每项「退回」按 `planId` 调用退回接口 | D3-A 的界面消费；因结果弹窗已移除，需要常驻查看点 |
| 5 | 打开「回到某一版」时先用 `v2Versions({ fetch: false })` 只读本地时间线；手动刷新快照时再 `fetch: true`；v1 列表行为不变 | D7-B：首开不触发网络 fetch |
| 6 | 保留 v1 快照分支与合并列表行为 | D8-A：等 v1 快照被迁移淘汰后再删 |

## 2 改动面

- `src/client/sync/SyncRestoreDialog.tsx`：三步状态机、确认即关闭并重置、调用 `restoreBatch`、完成 toast、移除 `running` / `result`。
- `src/client/sync/SyncRestoreViews.tsx`：删除 `RestoreResultBody` 与进度相关展示；`RestoreConfirmBody` 文案按逐对象口径。
- `src/ui/sync-restore.ts`：删除 `runRestoreSerially` / 进度结果汇总中的废弃部分，新增 `summarizeRestoreBatch`（纯函数）与批量响应类型投影。
- `src/client/sync/sync-api.ts`：`restoreObject` 增可选 `snapshotId`；新增 `restoreBatch` / `listRestoreCopies` / `applyRestoreCopy`（类型与错误信封按现有 `syncV2Answer`）。
- 新增 `src/client/sync/RestoreCopiesDialog.tsx` + 纯模型 `src/ui/restore-copies-view.ts`：列表、退回确认、刷新；接入 `SyncDialogsHost` 与通道卡 `⋯` 菜单（`SyncChannelEntryCard.tsx` / `SyncChannelCard.tsx` / `SyncPanel.tsx` / `use-sync-panel-controller.ts` 的开关状态）。
- `src/client/sync/use-sync-panel-controller.ts`：`loadSnapshots` 区分首开只读与手动刷新联网（`v2Versions({ fetch: false })` / `{ fetch: true }`）。
- `src/client/sync/sync-locales.ts`：`syncflow.restoreEntry` / `restoreTitle` 等文案改名；删除不再使用的 running/result 键；新增副本弹窗与 toast 的 zh/en 键（英文必需）。
- `src/client/locales/shell.ts`：如副本退回操作需要新的 `runs.op.*`，登记对应 key（否则复用 `sync-v2-restore`）；`src/ui/runs-view.ts` 同步。
- 测试：`src/client/sync/sync-restore-wiring.test.ts`、`src/ui/sync-restore.test.ts`、`src/client/sync/sync-api.test.ts`、`src/client/common/feedback/progress-indicator-guard.test.ts`（删除对已移除进度的断言）、新增 `restore-copies-view.test.ts` 与副本文案/接线测试；`src/client/locales/*` guard。
- 文档面：`CHANGELOG.md`、`docs/evidence/sync-ui-wiring.md`、`docs/known-issues/known-limits.md`、`docs/ui/primitives-and-shell.md`、`docs/contracts/sync-v2-api-v1.md`（若客户端行为口径变化）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 点击确认后弹窗立即关闭且内部状态重置（重新打开回到选快照）；只发出一次 `restoreBatch` 请求；不再有任何弹窗内进度/结果渲染代码。 |
| AC2 | 后端批量执行期间运行中心出现「恢复同步版本」操作卡并显示 `item/itemTotal` 进度，结束后保留终态；客户端完成时给出含成功/已是最新/失败计数的 toast，失败不丢单。 |
| AC3 | 入口与标题文案、确认页说明在 zh/en 均如实表达「从某一版恢复对象」；旧 running/result 键无残留引用。 |
| AC4 | 恢复副本入口仅在同步页可见；列表展示保留副本与 planId；点「退回」成功后有 toast 并刷新列表；409 `plan-changed` 显示可重新读取的失败而非成功；不展示副本字节内容。 |
| AC5 | 首开「回到某一版」不触发带 `fetch=1` 的 `/versions` 请求；手动刷新快照会触发并更新合并列表；v1 列表行为不回归。 |
| AC6 | 真实渲染验收：构建后在 DSH Web 中用 Playwright 渲染弹窗三步与恢复副本列表并截图，确认按钮可用、无不可见/重复状态；`npm run typecheck`、相关测试、`npm run build`、`src/client/bundle-selfcontained.test.ts`、`npm run check:all` 全过。 |

## 4 边界 / 风险

- 弹窗关闭后批量请求若失败，用户仍可在运行中心看到失败态，客户端 toast 不得谎报成功；网络断开时只保留运行中心结果。
- 恢复副本弹窗列出的是后端已裁剪后的集合；窗口打开期间被裁剪的 token 在退回时按 404/`not-found` 显示并刷新列表。
- 副本列表含用户路径，仅回环/已认证会话可见；不返回字节、不经日志。
- 文案改动涉及 `src/core/engine-locale.test.ts` 冻结指纹的键不得改签（该测试只管 `src/core/messages.ts`，客户端 sync 字典不在内）；仍按 `client-ui-rules.md` 保持 zh 原样 + en 补齐。
- 不得改变 `RunsCenter` 既有卡片结构、文案键与区段；只复用现有 operation run 展示。
- 不新增第二套后台任务协议（复用 `withMutationGate` + `updateCurrentOperation`）。
- `SyncRestoreDialog` 已有测试对 `runRestoreSerially` 的源码断言需随删除同步移除，避免留下假断言。

## 5 非目标

- 不实现整版回滚入口或事务。
- 不修改运行中心的渲染模型，仅登记/展示已有 operation run。
- 不改导入/导出弹窗的后台化模式。
- 不处理 v1 快照分支的退役。
- 不在本计划里改后端归档/证据/副本存储（由后端计划交付）。
