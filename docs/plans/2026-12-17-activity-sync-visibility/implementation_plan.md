# 活动页显示运行中的同步与有意义的同步记录（implementation plan）

**Goal:** 运行中心（活动页）在同步进行中时始终显示带真实对象进度的卡片；结束后只保留用户发起（手动 / 重试 / 启用触发）或真正有改动 / 失败的轮次 30 分钟，纯后台空转轮不占卡片。

**依据：** 用户 2026-12-17 会话确认的口径（运行中必显 + 有意义的终态 30 分钟）与截图；适用规则用指针：`docs/architecture/client-ui-rules.md`、`docs/architecture/sync-rules.md`、`docs/plans/README.md`、`DESIGN.md`、根 `AGENTS.md`。

## 0 已核实事实

- 活动页 `RunsCenter` 只消费宿主 `GET /api/dsh-config-manager/runs?scope=recent`（`src/client/shell/RunsCenter.tsx:123`，`src/client/api.ts:707`）。
- `/runs` 两条路径都用 `!isBackgroundAutosyncRun(run)` 过滤（`src/routes/import.ts:386-395`）；当前 `isBackgroundAutosyncRun` 对 `running` 的自动同步也返回 true（`src/core/run-registry.ts:211-220`），后台触发（`timer` / `remote-poll` / `local-change` / `startup` 等）的轮次在运行中也从活动页消失。
- `AutoSyncScheduler.runOnceInternal` 注册 `kind:'autosync'` 的 run；v2 路径的 `runV2AutosyncRound` 调 `runV2Round` 时没有建立进度上下文（`src/sync/autosync-scheduler.ts:777-809`、`:905-955`）。v2 的对象级进度经宿主 `onProgress` 调 `updateCurrentOperation(runs, …)`（`src/index.ts:1360-1363`），后者只写 `operationRunStorage`（`trackOperation` 设置的 ALS，`src/core/run-registry.ts:406-425`），所以自动同步 run 目前没有 `item/itemTotal/log`。
- 同步页进度由页面自己轮询 `/sync/v2/tasks`（`src/client/sync/use-sync-progress.ts:145-183`）；实测状态栏仍显示「1 个任务运行中 同步」，但活动页只有别的 run，没有同步卡片。
- 用户确认活动页口径：运行中必显；结束后保留手动 / 重试 / 真正有改动或失败的轮次 30 分钟，纯轮询不保留。
- 任务面板底页透出：当前源码（未提交的 `2026-12-17-task-panel-content-swap` / `-close-return`）已包含 `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain { visibility: hidden }`；本轮在临时 DSH Web 实例中实测打开活动面板时 `.shellMain` 计算样式为 `visibility: hidden`。桌面端进程仍运行旧前端包，需要完全重启桌面端加载新 `lib/`；本计划不改任务面板文件。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 把可见性判据改为 `isHiddenAutosyncRun(state)`：非 autosync 永不隐藏；`running` 永不隐藏；终态若是用户发起触发词（`manual` / `enable-toggle` / `unlanded-retry`）保留；否则仅当 `result.worked === true` 保留 | 用一个宿主判据同时服务 `/runs` 两条 scope、状态栏与活动页，避免客户端各自拼装与两处口径漂移 |
| 2 | v2 自动轮完成时写 `result.worked`：`status === 'partial'` / `'failed'` 或「无 skipReason 的 success（确实发生收敛变化）」为 true；`skipped` / `upToDate` 空轮为 false | 「真正有改动或失败」由调度器按本轮 outcome 写入，UI 不猜 `skipReason` |
| 3 | 调度器在 v2 自动轮调用 `runV2Round` 外层执行 `withOperationRunContext(run.runId, …)`（复用 `operationRunStorage` ALS），让现有 `updateCurrentOperation` / `appendCurrentOperationLog` 直接把 section / item / itemTotal / detail / log 写进已登记的 autosync run | 复用既有进度通道与 `run-progress.ts` 映射，不新建第二套进度协议，也不改客户端渲染结构 |
| 4 | 路由仍是唯一的过滤点，只把两个过滤函数名换成 `isHiddenAutosyncRun`；状态栏、活动页继续消费同一份 `/runs` | 保持「运行中心看不见的，状态栏也不闪」的既有不变量 |
| 5 | 移除不再有生产调用方的 `isIdleAutosyncRun` / `isLocalChangeAutosyncRun` 导出及对应旧测试，改由 `isHiddenAutosyncRun` 的反向/正向用例覆盖 | 避免并存两套语义相反的过滤函数，符合「规范冲突不折中」 |
| 6 | 任务面板底页透出不在本计划中重复改代码：现有工作区改动已修，本轮只重建 `lib/` 并记录真机实测与桌面端需完整重启 | 避免与同仓库在途改动冲突；根因是旧进程持有旧前端包 |

## 2 改动面

- `src/core/run-registry.ts`：以 `isHiddenAutosyncRun` 取代 `isBackgroundAutosyncRun`；移除不再使用的 `isIdleAutosyncRun` / `isLocalChangeAutosyncRun`；导出 `withOperationRunContext` 供调度器绑定 runId。
- `src/sync/autosync-scheduler.ts`：`runV2AutosyncRound` 记录 `worked` 并写入 `finishRun` 的 result；v2 分支用 `withOperationRunContext` 包住 `runV2AutosyncRound`。
- `src/routes/import.ts`：`/runs` 的两条 scope 过滤改用 `isHiddenAutosyncRun`，同步注释口径。
- 测试：`src/core/run-registry-runs.test.ts`（新判据 + `withOperationRunContext`）、`src/sync/v2/coordinator/v2-autosync-round.test.ts`（进度落入 run、worked 正负例、manual idle 保留）、`src/sync/autosync-scheduler.test.ts`（移除旧函数引用、保留 v1 相关断言）、`tests/host/run-cancel-api.test.ts`（H-05 源码守卫改新判据）。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]` 修复组追加一条（中英）；`docs/ui/primitives-and-shell.md` 的运行中心小节补同步轮可见口径；`docs/evidence/sync-channel.md` 追加本次实测证据小节。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 后台触发（`timer` / `remote-poll` / `local-change` / `startup`）的 autosync run 在 `running` 时 `isHiddenAutosyncRun === false`，`/runs` 两种 scope 都返回它，活动页出现「自动同步」卡片并显示真实 `item/itemTotal` 与阶段 |
| AC2 | v2 自动轮运行中 `item/itemTotal/section/detail/log` 经现有 `onProgress` 写入该 autosync run；结束后 result 带 `worked`：成功有改动 / partial / failed 为 true，upToDate / skipped 为 false |
| AC3 | 终态后台轮只有 `worked === true` 才保留；`manual` / `enable-toggle` / `unlanded-retry` 无论是否空转都保留；非 autosync 与 legacy 缺字段轮按既定规则不误伤 |
| AC4 | 临时 DSH Web 实例（当前构建）实测打开活动面板时 `.shellMain` 为 `visibility: hidden`、底页不透出；最终 `lib/` 重建后桌面端完整重启可同时加载底页隐藏与同步卡片 |
| AC5 | `npm run typecheck`、相关守卫与全量 `npm test`、`npm run build`（TEMP/TMP→`.tmp/buildtmp`）、`bundle-selfcontained.test.ts`、`npm run check:all` 全部通过 |

## 4 边界 / 风险

- 运行中后台同步现在会进入状态栏的宿主 run 列表；`statusBarRunningModel` 用宿主 run 标题（`runs.kind.autosync`「自动同步」）替代此前本地兜底的「同步」，计数仍去重。
- 终态 v1 Gist 回退路径没有 `worked` 字段：终态后台轮仍按旧口径隐藏，运行中可见；Gist 非本轮目标，记录在 walkthrough。
- 进度事件只带 `sectionId` 与计数/日志行，不新增任何敏感字段；日志渲染继续过 `redact()`。
- `run.onProgress` 是 fire-and-forget 场景里的同步回调，ALS 上下文只在 `runOnce` 调用链内有效；每轮结束不得残留到下一轮（测试覆盖）。
- 同仓库有在途未提交的任务面板改动；本轮只改上述文件并重建 `lib/`，不触碰 `TaskShell.tsx` / `shell.css` / 相关计划。

## 5 非目标

- 不改客户端 `RunsCenter` 的渲染结构、卡片样式或文案键；不新增同步专属页签。
- 不把自动同步进度改走 `/sync/v2/tasks` 轮询，也不改同步页自己的轮询实现。
- 不修复本次之外的 v1 Gist 回退路径进度采集。
- 不重新设计任务面板的透明底色或关闭动画（已有在途计划负责）。
