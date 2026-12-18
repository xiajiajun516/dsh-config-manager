# 任务清单 — 回到某一版：后端闭环与生命周期

- [x] T1 版本证据单一闸口与短路：
  - 接口：Consumes `VersionCatalog.resolve`、`HostRestore.restoreVersion`；Produces 单闸口错误映射（absent → `SyncV2NotFoundError`）与按操作记忆的远端树
  - 阻塞：无
  - 步骤：先写计数源测试证明当前会读两次远端树 → 跑失败 → 合并解析、命中即停、移除死分支与无效缓存 → 跑通 → 提交
  - 竖直切片：`src/sync/v2/engine/version-catalog.ts`、`host-restore.ts`、`sources.ts`、`port.ts`、`assemble.ts`、`version-selection.ts` 与对应测试
  - 验证：`node --test src/sync/v2/engine/version-catalog.test.ts src/sync/v2/engine/host-restore.test.ts src/sync/v2/engine/port.test.ts src/sync/v2/engine/sources.test.ts`

- [x] T2 所选版本证据与按版本取字节：
  - 接口：Consumes 本地 v1 快照 `listSnapshotObjects`、`v2git:` 提交、`v2hist:` 归档包装；Produces `readVersionSelection` / `firstUnmatchedSelectionItem` 与按版本取字节入口
  - 阻塞：T1
  - 步骤：先写三种 snapshotId 的拒绝/接受测试 → 跑失败 → 实现清单读取、归属校验与直读字节 → 跑通 → 提交
  - 竖直切片：`version-selection.ts`、`remote-timeline.ts` 的 `readGitV2VersionObjectBytes` / `readHostSelectedVersionObjectBytes`、`host-restore.ts` 的 `resolveBytes` 直读、测试
  - 验证：`node --test src/sync/v2/engine/restore-batch.test.ts src/sync/v2/timeline/remote-timeline.test.ts`

- [x] T3 批量恢复端口与单锁路由：
  - 接口：Consumes T2 归属校验、`HostRestore` 单项写入；Produces `SyncV2EnginePort.restoreVersions`、`POST /sync/v2/restore-batch`、`/restore` 可选 `snapshotId`
  - 阻塞：T1, T2
  - 步骤：先写失败继续/前置条件/路由参数测试 → 跑失败 → 实现端口、源、host 批量循环、路由写门与 `updateCurrentOperation` 进度 → 跑通 → 提交
  - 竖直切片：`port.ts`、`sources.ts`、`assemble.ts`、`host-restore.ts`、`view-types.ts`、`routes/sync-v2.ts`、`sync-api.ts`、conformance 与路由计数快照
  - 验证：`node --test src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts`

- [x] T4 S3/WebDAV 历史归档可恢复：
  - 接口：Consumes 现有 `composeProviderStack`、`archiveAndTrimHistoryManifest`；Produces `history-archive.ts` / `history-archive-store.ts`、归档对象写入/复用/回收、`readHostSelectedVersionObjectBytes` 的 `v2hist:` 读取
  - 阻塞：T2
  - 步骤：先写「旧版本对象被覆盖后仍可取回」「裁剪回收无主对象」的失败测试 → 跑失败 → 实现包装读写、对象归档与裁剪、栈读取 → 跑通 → 提交
  - 竖直切片：`runtime.ts`、`model/history-archive.ts`、`model/history-archive-store.ts`、`remote-timeline.ts`、`host-diff.ts` 栈导出、测试
  - 验证：`node --test src/sync/v2/model/history-archive-store.test.ts src/sync/v2/timeline/remote-timeline.test.ts src/sync/v2/engine/runtime.test.ts`

- [x] T5 安全副本统一生命周期与副本接口：
  - 接口：Consumes `host-restore.ts` 写前副本、`withMutationGate`；Produces `restore-copy-store.ts`、`GET/POST /sync/v2/restore-copies`
  - 阻塞：T1
  - 步骤：先写 token 形状、existed、保留上限、planId 变化 409 的失败测试 → 跑失败 → 实现存储/清理/退回与路由 → 跑通 → 提交
  - 竖直切片：`restore-copy-store.ts`、`host-restore.ts`、`view-types.ts`、`routes/sync-v2.ts`、`sync-api.ts`、测试与 conformance
  - 验证：`node --test src/sync/v2/engine/restore-batch.test.ts src/sync/v2/engine/host-restore.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts`

- [x] T6 时间线批量读取与归档并发：
  - 接口：Consumes `GitExecFn` / `GitBlobReader`；Produces Git 批量 `cat-file --batch` 与归档清单有界并发读取
  - 阻塞：T4
  - 步骤：先写执行器调用/顺序测试（现状由远程真实 Git 仓库用例覆盖）→ 跑失败 → 实现单进程批量读取与并发上限 4 → 跑通 → 提交
  - 竖直切片：`remote-timeline.ts` 与 `remote-timeline.test.ts`
  - 验证：`node --test src/sync/v2/timeline/remote-timeline.test.ts`

- [x] T7 清理与文档收尾：
  - 接口：Consumes 无；Produces 文档与变更记录
  - 阻塞：T1, T3, T4, T5, T6
  - 步骤：基线检查 → 删除死代码与重复实现 → 更新文档与 `CHANGELOG.md` `## [Unreleased]` → 复验
  - 竖直切片：`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-v2-error-map.md`、`docs/architecture/sync.md`、`docs/evidence/sync-channel.md`、`docs/known-issues/known-limits.md`、`CHANGELOG.md`
  - 验证：`node scripts/check-plans.mjs`、`npm run typecheck`、`npm test`、`npm run check:all`
