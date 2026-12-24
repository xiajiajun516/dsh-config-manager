# 界面侧证据：移除 v1→v2 自动迁移（T2 / 界面 AC1）

> 任务：`docs/plans/2026-12-24-remove-v1-v2-auto-migration/` 的界面清理：删除同步页挂载时的 v1→v2 自动探测/自动迁移/阻塞 UI/重置入口，保留旧 v2 分支/云端命名空间迁移、baseline reset 与 T2/T3 真机修复。
> 约束：只改 `src/client/sync/**`、`src/client/common/infra/routes.ts`、`src/ui/sync-*/**`、测试和本证据；不改后端 `src/sync/**`/`src/routes/**`、计划三件套、`CHANGELOG.md`、`docs/contracts/**`；不 commit/push/暂存。

## 根因与清理方式

- 根因：`src/client/sync/use-sync-migration.ts` 在同步页挂载（非 Gist、已配置）时自动调用 `GET /sync/v2/migration` 探测，并在 `status==='needed'` 时**自动**执行 `POST /sync/v2/migration { action:'run' }`（自动迁移/首推/写配置）；`use-sync-panel-controller.ts` 把 `migrationBlocked/resetMigrationBlocked` 交给 `SyncPanel.tsx` 渲染迁移阻塞横幅与重置按钮；`sync-api.ts` 提供三个迁移方法与类型；`routes.ts` 有 `migration` 常量；`src/ui/sync-v2/migrate-view.ts` 为迁移向导视图模型（只被自身测试引用）。
- 清理方式：
  - 删除 `src/client/sync/use-sync-migration.ts`、`src/client/sync/sync-migration-blocked-wiring.test.ts`、`src/ui/sync-v2/migrate-view.ts`、`src/ui/sync-v2/migrate-view.test.ts`（均经 git status 确认无他人未提交改动；migrate-view 无其它消费者）。
  - `use-sync-panel-controller.ts`：移除 `useSyncMigration` import/调用、`migrationBlocked`/`resetMigrationBlocked` 返回项，以及只属于迁移 `onApplied` 的 `setNamespaceTick` 递增点；保留 `namespaceTick` 的 v2 推送/拉取、v1 推送成功递增。
  - `SyncPanel.tsx`：移除 `migrationBlocked`/`resetMigrationBlocked` 解构、迁移阻塞横幅与重置按钮；移除不再使用的 `Button` import。同步页挂载/刷新/成功同步不再有任何 `/sync/v2/migration` 请求或自动迁移调用。
  - `sync-api.ts`：删除 `SyncV2MigrationStatus`、`SyncV2MigrationRunResult`、`getSyncV2Migration`、`runSyncV2Migration`、`resetSyncV2Migration`；保留 `previewSyncV2NamespaceMigration`/`applySyncV2NamespaceMigration`、`previewSyncV2BaselineReset`/`applySyncV2BaselineReset`、`namespaceMigrationErrorKind`、`SyncV2Unavailable` 等。
  - `src/client/common/infra/routes.ts`：删除 `SYNC_V2_API.migration` 常量（确认无其它引用）。
  - `sync-locales.ts`：删除仅服务 v1→v2 迁移的 `migration.blockedTitle/blockedTargetConflict/blockedOther/reset/resetDone/resetFailed`（zh/en 成对）；保留全部 `syncV2.namespace.*` 与 baseline-reset 文案。
- 保留项核对：`/sync/v2/namespace` 的 `migrate-preview`/`migrate-apply`、`baseline-reset-preview`/`baseline-reset-apply` 仍在 `sync-api.ts`/`routes.ts`；`syncV2.namespace.migrate`/`resetBaseline` 文案仍在；T2 `isFreshCleanOverview` 与 T3 `namespaceTick`/`refreshNonce` 接线仍在；`SyncPanel` 的 `refreshNonce={namespaceTick}` 未动。

## 改动文件

- 删除：`src/client/sync/use-sync-migration.ts`、`src/client/sync/sync-migration-blocked-wiring.test.ts`、`src/ui/sync-v2/migrate-view.ts`、`src/ui/sync-v2/migrate-view.test.ts`。
- 修改：`src/client/sync/use-sync-panel-controller.ts`、`src/client/sync/SyncPanel.tsx`、`src/client/sync/sync-api.ts`、`src/client/common/infra/routes.ts`、`src/client/sync/sync-locales.ts`、`src/client/sync/namespace/sync-namespace-wiring.test.ts`（新增 NSW-13、更新 NSW-12 去掉迁移 onApplied 断言）。

## 无迁移残留与无迁移请求的证据

- 全仓 `src/**` grep：`useSyncMigration|use-sync-migration|SyncV2Migration|SYNC_V2_API.migration|migrate-view|migrationBlocked|resetMigrationBlocked|migration.blocked|migration.reset|/sync/v2/migration` 仅剩同步队负责的后端文件（`src/routes/sync-v2.ts`、`src/routes/sync-v2.test.ts`、`src/sync/v2/engine/route-param-bounds.test.ts`）；`src/client/**` 与 `src/ui/**` 零命中。
- 新增接线守卫 **NSW-13**（`src/client/sync/namespace/sync-namespace-wiring.test.ts`）：断言 4 个迁移文件已不存在；`routes.ts` 无 migration 常量/端点；`sync-api.ts` 无迁移类型/方法/路由引用；controller 无 `useSyncMigration`/`migrationBlocked`/`resetMigrationBlocked` 及三迁移方法；`SyncPanel` 无迁移横幅/文案；locales 无 `migration.blocked*`/`migration.reset*`；同时断言 namespace 迁移/重置方法、action 与文案、T2/T3 修复仍在。

## 验证（真实执行）

- 相关测试（`src/client/sync/**/*.test.ts` + `src/ui/sync-*/**/*.test.ts` + `run-store.test.ts`，共 48 个文件）：**634 tests / 634 pass / 0 fail / 0 skipped**，duration_ms 2583.91。
- `sync-namespace-wiring.test.ts`：13/13 PASS（含 NSW-12、NSW-13）。
- `sync-overview.test.ts`：18/18（T2 未回退）。
- `npm run check:docs` exit 0；`npm run check:css` exit 0；`npm run check:layout` exit 0（「无问题」）。
- `npm run typecheck`：**在同步队删除 `src/sync/v2/migrate/**` 前 exit 0**；同步队开始删除后，当前 `tsc` exit 1 的报错**全部集中在 `src/sync/v2/{engine,state}/**`**（`../migrate/*` 模块找不到等，共 16 个错误分布在 `snapshot-objects.ts`、`local-readers.ts`、`scan.ts`、`conflict-store.ts` 等同步文件），`src/client/**`、`src/ui/**` 0 error。
- `npm run check:all`：exit 1，失败在 `arch:unused`（knip 列出 `src/sync/v2/engine/*` 对 `../migrate/*` 的 13 个未解析 import），同属同步队并行删除中间态。
- `npm run build`：exit 2，同样因 `src/sync/v2/engine/*` 引用已删除的 `../migrate/*` 而失败；因此本轮未能在新构建上跑 `bundle-selfcontained.test.ts`（待同步队修复其残留引用后重跑）。

## AC1（界面侧）判定

- **通过（代码/测试层）**：界面侧自动迁移入口、阻塞横幅、重置按钮、迁移 API/类型/路由常量/locale 与迁移向导视图均已删除；`src/client/**` 与 `src/ui/**` 无迁移残留引用；同步页不再有 `useSyncMigration` 调用点，挂载/刷新不会请求 `/sync/v2/migration`。namespace 迁移、baseline reset、T2/T3 保留。
- 未做：真实页面/隔离实例观察（无法在本轮完成；以源码删除 + NSW-13 守卫作为证据）。

## 遗留 / 未覆盖（如实）

- 当前工作树 `typecheck`/`check:all`/`build` 因同步队并行删除 `src/sync/v2/migrate/**` 的残留 import 而失败（`src/sync/**` 不属界面范围，未触碰）；待同步队修复后由界面审查/队长复跑确认全绿。
- 未跑全量 `npm test`（本轮不要求）。
- 未做真实页面/隔离实例验证。
- 未改后端、计划三件套、`CHANGELOG.md`、`.archify/`、旧画布；未 commit/push/暂存。
