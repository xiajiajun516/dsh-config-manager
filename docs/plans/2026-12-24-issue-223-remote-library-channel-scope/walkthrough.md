# Walkthrough — issue #223 产物库下线远端快照 + v2 通道显式寻址

> 状态：done

## 1 改动

- 产物库下线「远端快照」来源：`src/ui/artifact-view.ts`（移除 remote-snapshot kind / RemoteSnapshotInput / remoteSnapshotRow / remoteSnapshotFileName / current 徽章与 pull 能力）、`src/client/library/LibraryPanel.tsx`（移除远端源加载、计数、设备名、筛选与 syncApi 依赖）、`src/client/library/use-library-actions.ts`、`src/client/library/LibraryActions.tsx`、`src/client/library/ArtifactRow.tsx`（移除 deviceLabel）、`src/client/ConfigManagerSection.tsx`、`src/ui/commands.ts`（移除 library.source.remote 命令）、`src/client/run-store.ts`、`src/client/locales/sessions.ts` / `export.ts`、`src/ui/i18n.ts`、CSS 的 remote-snapshot 轴点色；同步页的 v1 历史快照下拉与 v2 版本恢复入口保持不变。
- 通道上下文：`src/sync/sync-config.ts` 新增 `runWithSyncChannel` / `currentSyncChannel`（AsyncLocalStorage），`readSyncConfig` 在上下文内按 `readSyncConfigFor` 解析；`src/sync/v2/engine/runtime.ts` 的 `SyncV2RuntimeIntent` 带 `channel`、任务 payload 写 `channel`、`runOnce` 按本通道（+ 活动通道兼容旧任务）claim 过滤；`src/sync/v2/engine/runner.ts` / `contracts.ts` / `state/task-queue.ts` 支持 `claim(filter)`；`src/sync/v2/coordinator/run-coordinator.ts` runtime 缓存按 `(channel, fingerprint)` 分桶并在通道上下文内建/跑；`src/sync/v2/engine/host-run.ts` 凭据指纹按通道记录并在通道上下文内计算；`src/sync/v2/coordinator/host-autosync.ts` 按自身 channel 读配置/入队/执行。
- 路由：`src/routes/sync-v2.ts` 的 `/diff`、`/run`、`/versions`、`/restore`、`/restore-batch`、`/snapshot-objects` 接受可选 `channel`（非法值 400 `invalid-request`），显式通道执行在 `runWithSyncChannel` 中；`/diff` 的缓存指纹包含 channel（`src/sync/v2/state/diff-cache.ts`）；`RunHostPort` 类型补 channel。页面级 tasks/dashboard/devices/conflict/undo/ledger 保持活动通道/全局语义。
- 客户端：`src/client/sync/sync-api.ts` 的 previewDiff/previewDiffCached/runSyncV2/v2Versions/snapshotObjects/restoreObject/restoreBatch 传 channel；`use-sync-panel-controller.ts` 各卡动作传卡通道；`SyncDiffDialog` / `SyncRestoreDialog` 接收 channel；`SyncPushDialogs` 与恢复弹窗显示目标通道；`sync-entry.ts` options 支持 channel。
- 文档：`docs/contracts/sync-v2-api-v1.md`、`docs/architecture/sync.md`（§2.2b）、`README.md` / `README.zh-CN.md` 产物库描述、`CHANGELOG.md` Unreleased Fixed/Removed、审计盘点重生成。
- 测试：新增 `sync-config.test.ts` 通道上下文、`task-queue.test.ts` claim 过滤、`host-run.test.ts` 通道上下文/缓存隔离、`sync-v2.test.ts` `/diff` 与 `/run` 通道透传/非法 400、`sync-api.test.ts` 客户端 channel 透传；更新产物库视图/时间线/命令测试并删除远端拉取失败文案守卫；更新客户端源码守卫 regex。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 目标测试 | `node --test src/routes/sync-v2.test.ts src/client/sync/sync-api.test.ts src/sync/sync-config.test.ts src/sync/v2/state/task-queue.test.ts src/sync/v2/engine/host-run.test.ts src/client/sync/sync-diff-wiring.test.ts src/client/sync/sync-restore-wiring.test.ts src/client/sync/SyncSettingsView.test.ts src/sync/v2/coordinator/host-autosync.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts tests/conformance/sync-v2-api.test.ts "src/client/library/*.test.ts" "src/ui/*.test.ts"` | PASS：1136 tests / 1136 pass / 0 fail，exit 0 |
| 客户端/产物库相关 | `node --test "src/client/sync/**/*.test.ts" "src/client/sync/*.test.ts" "src/client/library/*.test.ts" "src/ui/*.test.ts"` | PASS：1285 tests / 1285 pass / 0 fail（通道弹窗标注与后续微调由目标测试/全量测试覆盖） |
| 类型检查 | `npm run typecheck` | PASS：exit 0 |
| 全量门 | `npm run check:all` | PASS：exit 0（首轮仅 i18n 白名单计数 commands.ts 53→51 / 总计 134→132 失败，已修后复跑通过） |
| 全量测试 | `npm test`（系统 TEMP，后台运行） | PASS：9621 tests / 9617 pass / 0 fail / 4 skipped / duration_ms 534393.0057 / exit 0 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 产物库不再有 remote-snapshot 行/来源/动作/文案（搜索残留 0）；同步页 v1 历史快照下拉与 v2 恢复入口保留；目标测试 1136/1136、全量 9621/9617 通过；README/架构/契约已更新 |
| AC2 | PASS | `/diff`、`/run`、`/versions`、`/restore`、`/restore-batch`、`/snapshot-objects` 支持可选 channel；路由测试证明 `/diff` 在通道上下文执行、`/run` 透传 channel 且非法 400；客户端 `SyncApi` 测试证明 body/query 携带 channel；弹窗显示目标通道 |
| AC3 | PASS | 队列 claim(filter)、sync-config 上下文、host-run 通道上下文/缓存隔离测试通过；自动同步 runner 按自身 channel 入队/执行；`Runtime/Credential` 指纹按通道记录；全局单轮锁未改 |
| AC4 | PASS | `npm run typecheck` exit 0；`npm run check:all` exit 0；`node scripts/check-plans.mjs` 59 目录 OK；全量 `npm test` exit 0（9621 / 9617 pass / 0 fail / 4 skipped / 534393.0057ms）；文档/CHANGELOG/README/contracts 已更新 |
| AC5 | PASS | 分支 `fix/223-remote-library-channel-scope` 基于最新 main（含 PR #229）；提交、推送与 PR（`Refs #223`）由收尾步骤执行并回读（见交付汇报） |

## 4 决策 / 偏差（Ruling）

- Ruling: 采用 `AsyncLocalStorage` 通道上下文而非把 channel 手工穿透几十个 readSyncConfig 调用点 — 边界仍显式（路由/协调器/自动同步 runner/客户端都显式传 channel），上下文只负责让既有配置消费者按通道解析，且异步链天然隔离、未来并行多通道不返工 — 代价是上下文漏包会回落活动通道，需靠跨通道交替调用测试钉住。
- Ruling: 保留单队列但按 `payload.channel` 做 claim 过滤；升级前无 channel 的任务只允许活动通道 runtime 领取 — 不新建平行队列/不改状态文件布局，同时避免 A 通道任务被 B 通道消费 — 代价是全局单轮锁仍在（本轮不承诺多通道并行）。
- Ruling: 页面级聚合端点（tasks/dashboard/devices/conflict/undo/ledger）本轮不通道化 — 它们不是通道卡动作，控制爆炸半径；未来可独立加可选 channel 而不改本次契约 — 代价是这些页面仍只反映活动通道/全局状态。
- Ruling: 产物库远端来源彻底删除，保留同步页 v1 历史快照下拉与 v2 恢复 — 按第一性原理收口，不保留旧版 v1 标签/条件隐藏/新建 v2 列表 — 代价是产物库不再提供 v1 远端快照的下载/删除/咨询入口（如 v1 仍有需求另开通道作用域票）。
- Ruling: 更新 i18n 白名单计数（commands.ts 删除 2 个中文关键词）与纯为下线来源存在的 pull-failure-copy 守卫测试随功能删除 — 与实现一致，无新增豁免条目。

## 5 未验证 / 遗留

- 未做真实浏览器端到端点击验证（本环境无浏览器？若有 UI 探针可补）；以源码守卫 + 控制器/API 单测 + 路由单测覆盖。
- 页面级 conflict/undo/dashboard/tasks/ledger 的通道化不在本轮范围。
- v1/Gist 远端快照的下载/删除/咨询入口随产物库来源下线而移除；核心历史快照拉取仍在同步页下拉中可用。
