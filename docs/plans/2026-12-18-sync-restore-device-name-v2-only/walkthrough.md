# Walkthrough — 设备名可读 + 移除 v1 版本来源

> 状态：done

## 1 改动

- `ManifestV2` 增可选 `deviceName`，校验/序列化保留；运行时建组时读 `sync-state.json` 的 `deviceName` 并写入新清单；`buildRemoteManifest` 透传。
- `remote-timeline.ts` 时间线版本优先用 `manifest.deviceName`；宿主入口把等于本机 `deviceId` 的旧记录映射为本地 `deviceName`，其余 UUID 形态的旧值映射为空（UI 显示「设备未知」）。
- 恢复弹窗改用 `ChannelSyncState.v2Snapshots`；新增 `loadRestoreVersions` 只调 `api.v2Versions({fetch:false})`，`onOpenRestore` 不再调 `loadSnapshots`（不请求 v1 列表）。
- `version-selection.ts` 与 `/restore`、`/restore-batch` 只接受 `v2git:`/`v2hist:`；本地 v1 snapshotId 返回 400/`version-record-invalid`。
- 文档与 CHANGELOG 同步。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | PASS |
| 相关测试 | `node --test src/sync/v2/timeline/remote-timeline.test.ts src/sync/v2/engine/restore-batch.test.ts src/client/sync/sync-restore-wiring.test.ts src/sync/v2/model/manifest.test.ts` | PASS 38/38 |
| 构建 | `npm run build` | PASS（`Build complete in 1685ms`） |
| 全量校验 | `npm run check:all` | PASS（exit 0；已重生成 agent-context 清单） |
| 路由/持久化回归 | `node --test src/routes/sync-v2.test.ts src/client/run-store.test.ts src/client/sync/sync-restore-wiring.test.ts` | PASS 113/113 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 设备名可读 | PASS（自动化） | 清单字段往返 + 时间线 deviceName 断言；本机映射逻辑；未见真机截图（登录态受限） |
| AC2 恢复页面只保留 v2 | PASS | wiring 断言 `v2Snapshots`、`loadRestoreVersions`、恢复入口不调 `loadSnapshots`；`restore-batch.test.ts` 断言 v1 id 被拒 |
| AC3 校验 | PASS | typecheck / 相关测试 / build / check:all 全通过 |

## 4 决策 / 偏差（Ruling）

- Ruling: 保留通用只读端点 `/snapshot-objects` 的 v1 目录分支以兼容旧 API，但恢复弹窗与恢复写入口完全不使用它 — 删除该分支会牵连该端点的既有安全/脱敏测试，用户要求聚焦「页面关于 sync v1 的代码」— 错了的代价：后端仍留一段未被页面使用的 v1 只读代码。

## 5 未验证 / 遗留

- 真实 DSH 截图仍受 Host 登录态限制未取；需用户登录后目检设备名显示。
- 已复跑 `npm run build` 与 `npm run check:all`，均通过。
- `/snapshot-objects` 旧 v1 只读分支保留（如要求连同后端端点一起删，可另开一刀）。
