# 从某一版恢复对象：设备名可读 + 移除 v1 版本来源（implementation plan）

**Goal:** 恢复对象列表显示人类可读设备名（而不是 UUID），且恢复弹窗/恢复入口只使用 Sync v2 版本时间线，不再加载或接受 Sync v1 快照。

**依据：** 用户 2026-12-18 截图与两条要求（设备名可读；彻底移除该页面关于 sync v1 的代码）；`docs/architecture/sync-rules.md`、`docs/architecture/client-ui-rules.md`。

## 0 已核实事实

- v2 `ManifestV2` 只有 `deviceId`（无 `deviceName`），`remote-timeline.ts` 的 `summarizeManifestVersion` 直接把 `manifest.deviceId` 放进 `deviceName`，所以列表显示 UUID。
- 本机设备名在 `sync-state.json` 的 `deviceId/deviceName`（`src/sync/sync-state.ts`，`resolveDeviceIdentity` 写入）；`local-readers.ts` 的 `identity()` 已读取两者。
- 恢复弹窗 `SyncRestoreDialog` 的 `snapshots` prop 来自 `chState.snapshots`（v1 列表 + v2 时间线的合并）；`onOpenRestore` 调 `loadSnapshots` 会请求 v1 `/sync/snapshots-list`。
- 只有 v2 版本 ID（`v2git:`/`v2hist:`）可由 v2 时间线产生；`version-selection.ts` 仍接受 v1 本地目录名并走 `listSnapshotObjects`。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `ManifestV2` 增可选 `deviceName`；写入期从本机 `sync-state.json` 带出；旧清单缺省时本机设备用本地 `deviceName` 映射，未知 UUID 记为 `''`（UI 显示「设备未知」） | 新版本跨设备也能看到名字；旧版本不再显示随机 UUID |
| 2 | 恢复弹窗改用独立的 `ChannelSyncState.v2Snapshots`，打开恢复入口只调用 `loadRestoreVersions`（只读 `api.v2Versions({fetch:false})`，不调 v1 列表） | 页面不再混入/请求 Sync v1 快照 |
| 3 | `/restore` 与 `/restore-batch` 的 `snapshotId` 只接受 `v2git:`/`v2hist:`；`version-selection.ts` 移除本地 v1 分支 | 恢复入口不再走 v1 证据/对象路径 |

## 2 改动面

- `src/sync/v2/contracts.ts`、`model/manifest.ts`、`engine/landed-baseline.ts`、`engine/runtime.ts`、`engine/local-readers.ts`：设备名进清单。
- `src/sync/v2/timeline/remote-timeline.ts`：时间线设备名带出与旧 UUID 映射。
- `src/client/sync/sync-view.ts`、`use-sync-panel-controller.ts`、`SyncPanel.tsx`、`SyncDialogsHost.tsx`：v2-only 恢复列表与专用加载函数。
- `src/sync/v2/engine/version-selection.ts`、`src/routes/sync-v2.ts`：恢复口径只接受 v2 版本 ID。
- 测试：`restore-batch.test.ts` 改真实 v2git 夹具并断言 v1 ID 被拒；`remote-timeline.test.ts` 断言 deviceName；`sync-restore-wiring.test.ts` 断言 v2Snapshots/loadRestoreVersions 且恢复入口不调 v1 加载。
- 文档面：`CHANGELOG.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/known-issues/known-limits.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 新推送清单带 `deviceName`；时间线/恢复列表显示设备名；旧清单本机设备显示 `sync-state.json` 的设备名；无法识别的旧 UUID 显示「设备未知」 |
| AC2 | 恢复弹窗只接收 v2 时间线版本；打开恢复入口不再请求 v1 快照列表；恢复 API 拒绝 v1 本地 snapshotId |
| AC3 | `npm run typecheck`、相关测试与 `npm run check:all` 通过 |

## 4 边界 / 风险

- 旧清单的 `deviceName` 缺失且设备不是本机时无法知道名字，只能显示「设备未知」。
- `/snapshot-objects` 只读端点仍保留通用 v1 目录查询以兼容旧 API，但恢复弹窗与恢复写入口都不再使用它。

## 5 非目标

- 不迁移/重写历史 v2 清单补名字。
- 不删除整个同步页的 v1 快照下拉（它服务其它同步动作）。
