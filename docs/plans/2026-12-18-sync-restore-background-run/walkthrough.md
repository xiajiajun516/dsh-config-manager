# Walkthrough — 回到某一版：客户端后台化与入口收敛

> 状态：done

## 1 改动

- **弹窗后台化（D4-B）**：`SyncRestoreDialog.tsx` 只保留 `pick / objects / confirm / copies`；点确认即 `reset(); onClose()`，只发一次 `api.restoreBatch(snapshotId, items)`，完成只弹汇总 toast（已写入/已是最新/失败三数）；删除 running/result 状态、`runRestoreSerially` 调用、弹窗内进度与结果页；`SyncRestoreViews.tsx` 删除 `RestoreResultBody` 与相关结果渲染（保留 `PluginKeptSection` 供同步确认视图复用）；`src/ui/sync-restore.ts` 只保留候选/选择/摘要/覆盖纯函数。
- **入口文案（D1-A）**：`sync-locales.ts` 将 `syncflow.restoreEntry` / `restoreTitle` 改为「从某一版恢复对象」/`Restore objects from a version`，`restorePick` 改「选这一版」/`Pick this version`；删除旧 running/result 文案键，新增批量失败与恢复副本相关 zh/en 键。
- **恢复副本 UI（D3-A 消费）**：在选快照步骤提供「恢复副本」入口，`RestoreCopiesBody` 列出保留副本（时间、路径、原本是否存在）并带「退回」按钮；退回调用 `api.applyRestoreCopy(token, planId)`，失败（含 409 plan-changed）展示脱敏后的错误并刷新列表；`RestoreCopiesLoad` 覆盖加载/不可用/空态。
- **运行中心**：新增 `sync-v2-restore-copy` 操作名到 `KNOWN_RUN_OPS`、`RUNNING_OP_TARGETS`（指向同步页）与 `runs.op.sync-v2-restore-copy` 中英文字典；批量恢复继续复用已有 `sync-v2-restore` 操作卡，进度由后端 `updateCurrentOperation` 写入。
- **首开时间线只读（D7-B 客户端）**：`use-sync-panel-controller.ts` 的 `loadSnapshots` 用 `api.v2Versions({ fetch: announce })`，首开/切通道只读本地，`announce=true`（手动刷新）才联网。
- **文档**：`CHANGELOG.md`（与后端同批）、`docs/evidence/sync-ui-wiring.md` 追加本次接线证据。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | PASS |
| 客户端定向测试 | `node --test src/client/sync/sync-restore-wiring.test.ts src/ui/sync-restore.test.ts src/client/common/feedback/progress-indicator-guard.test.ts src/client/sync/sync-api.test.ts src/ui/runs-view.test.ts` | PASS（其中含 102/102 的合并运行） |
| 构建 | `npm run build`（TEMP=`.tmp/buildtmp`） | PASS（`Build complete in 19697ms`） |
| 包自包含 | `node --test src/client/bundle-selfcontained.test.ts` | PASS 1/1 |
| 真实 DSH Web 渲染 | Playwright（chromium-1255）+ `http://127.0.0.1:53013` | **NOT VERIFIED**：该 DSH 实例要求 Host 登录令牌/配对，未认证页面停在「连接到此 Host」；Playwright 访问时 401/无「账号菜单」入口，无法进入同步页截图。未触碰宿主登录态/凭据。 |
| 全量校验 | `npm run check:all` | PASS（exit 0，含 docs/lint、架构、布局、typecheck） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 确认后关闭重置、只发一次 batch、无弹窗内进度/结果 | PASS | `SyncRestoreDialog.tsx` 的 `run()` 顺序 `reset()` → `onClose()` → `api.restoreBatch`；`sync-restore-wiring.test.ts` W-03（无 runRestoreSerially/ProgressRing/running/result）；`sync-restore.test.ts` 4 项纯模型通过 |
| AC2 运行中心可见进度 + toast 汇总 | PASS（自动化） | 批量路由 `withMutationGate('sync-v2-restore')` + `updateCurrentOperation`；op 已登记；客户端完成 toast 三数；真机界面渲染未验证（见 AC6） |
| AC3 zh/en 文案如实且旧键无残留 | PASS | `sync-locales.ts` 改名并删除旧 running/result 键；wiring W-07 键齐全与占位符一致 |
| AC4 恢复副本入口/列表/退回/409/不展示字节 | PASS（自动化） | `SyncRestoreDialog` + `RestoreCopiesBody`；API 类型与方法在 `sync-api.test.ts`；无字节字段 |
| AC5 首开不 fetch、刷新才联网 | PASS | `loadSnapshots` 调 `api.v2Versions({ fetch: announce })`；wiring 断言 `api.v2Versions({ fetch: announce })`；原 v1 列表与合并逻辑未改 |
| AC6 typecheck/测试/build/bundle/check:all + 真实渲染 | PASS（自动化部分）/ NOT VERIFIED（真实渲染截图） | `npm run typecheck`、定向测试、`npm run build`、`bundle-selfcontained.test.ts` 通过；Playwright 因 Host 登录态被挡，见第 2 节 |

## 4 决策 / 偏差（Ruling）

- Ruling: 恢复副本入口放在「从某一版恢复对象」弹窗的选快照步骤，而非同步页 `⋯` 菜单 — 复用已挂载的 `SyncDialogsHost` 与 `api` 装配，避免为同一功能改动五个组件的回调签名 — 错了的代价：入口层级深一层；用户需先打开恢复弹窗，发现性略低。
- Ruling: 未使用独立 worktree（同后端计划理由）。
- Ruling: 未新增独立 `restore-copies-view.ts` 纯模型文件 — 列表渲染逻辑足够小且完全无状态（`RestoreCopiesBody` 是纯展示组件），放在 `SyncRestoreViews.tsx` 并为 wiring/字典测试覆盖 — 错了的代价：若后续副本列表要加筛选/分页，再抽纯模型。

## 5 未验证 / 遗留

- **真实渲染截图 NOT VERIFIED**：DSH Web `http://127.0.0.1:53013` 需要 Host 登录令牌，Playwright 打开只见「连接到此 Host」页面；无法读取宿主凭据/绕过认证。登录后可按以下路径人工或自动验收：设置 → 备份与迁移 → 同步 → 通道卡 `⋯` →「从某一版恢复对象」→ 选快照 → 点「恢复副本」查看列表；并截图三步弹窗与副本列表。构建产物已就绪（`lib/client.js`）。
- `npm test` 全量未跑（与后端计划同口径，只跑改动相关用例）。
- 恢复副本列表未做分页/搜索（保留上限 50 份；本轮够用）。
