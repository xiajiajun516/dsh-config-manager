# 任务清单 — 设备名可读 + 移除 v1 版本来源

- [x] T1 设备名进 v2 清单并显示：
  - 接口：Consumes `sync-state.json` 的 `deviceId/deviceName`；Produces `ManifestV2.deviceName?`、时间线设备名解析
  - 阻塞：无
  - 步骤：写清单往返/时间线 deviceName 断言 → 跑失败 → 实现清单字段、运行时带出、宿主映射 → 跑通过
  - 竖直切片：`contracts.ts`、`model/manifest.ts`、`landed-baseline.ts`、`runtime.ts`、`local-readers.ts`、`remote-timeline.ts`、测试
  - 验证：`node --test src/sync/v2/model/manifest.test.ts src/sync/v2/timeline/remote-timeline.test.ts`

- [x] T2 恢复页面只保留 v2：
  - 接口：Consumes `api.v2Versions`；Produces `v2Snapshots` 状态与 `loadRestoreVersions`、v2-only 恢复入口
  - 阻塞：无
  - 步骤：先改接线测试断言 → 跑失败 → 改 controller/dialog host/panel 与 version-selection/route → 跑通
  - 竖直切片：`sync-view.ts`、`use-sync-panel-controller.ts`、`SyncPanel.tsx`、`SyncDialogsHost.tsx`、`version-selection.ts`、`routes/sync-v2.ts`、测试
  - 验证：`node --test src/client/sync/sync-restore-wiring.test.ts src/sync/v2/engine/restore-batch.test.ts src/routes/sync-v2.test.ts`

- [x] T3 构建与文档收尾：
  - 接口：Consumes 无；Produces `CHANGELOG.md` 与契约/限制文档更新
  - 阻塞：T1, T2
  - 步骤：`npm run typecheck` → 相关测试 → `npm run build` → `npm run check:all`
  - 竖直切片：`CHANGELOG.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/known-issues/known-limits.md`
  - 验证：`npm run typecheck`、`npm run check:all`
