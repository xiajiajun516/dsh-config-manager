# 移除 v1 → v2 自动迁移（implementation plan）

**Goal:** 下线旧的「v1 本机状态自动迁移到 v2」过渡路径：删除自动探测/执行/重置、`/sync/v2/migration` 路由和对应界面入口，让老用户由 v2 正常的首次 diff/推送处理；保留 v1 状态/快照与旧 v2 分支/云端命名空间迁移。

**依据：** 用户 2026-12-24 决定；`docs/architecture/sync-rules.md`、`docs/contracts/sync-v2-api-v1.md`、`AGENTS.md`。

## 0 已核实事实

- `src/sync/v2/migrate/**` 是 v1→v2 过渡：把 v1 `sync-state.json`/本地快照写成 `v2/migrated-state.json`、`migrated-manifest.json`，并在远端 v2 为空时自动首推；这两个交接文档在 `src/` 内没有 v2 引擎读取方。
- `src/client/sync/use-sync-migration.ts` 在同步页挂载（非 Gist、已配置）时自动探测并可能自动执行推送/写配置；`use-sync-panel-controller.ts` 把 `migrationBlocked/resetMigrationBlocked` 交给 `SyncPanel.tsx` 显示迁移阻塞横幅与重置按钮；`sync-api.ts` 暴露 `getSyncV2Migration`/`runSyncV2Migration`/`resetSyncV2Migration`；路由 `/api/dsh-config-manager/sync/v2/migration` 在 `src/routes/sync-v2.ts`，并计入 `SYNC_V2_ROUTE_PATHS`、`tests/route/route-parity.test.ts` 快照。
- `src/sync/v2/migrate/auto-migrate.ts` 的 `hasV2Baseline` 仍检查旧 `v2/baseline/default.json`；baseline 已改为 origin 文件（`default.<hash>.json`），该判断已过时。
- v2 在没有 baseline 时本来就会按首次 diff/推送处理（统一命名空间阶段 1/2 已覆盖 v1-only 远端）；旧 v2 分支迁移（`/sync/v2/namespace` 的 `migrate-preview/apply`）是另一条仍在使用的路径，必须保留。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 删除 `src/sync/v2/migrate/**` 整个目录（含测试）与 `/api/dsh-config-manager/sync/v2/migration` 路由；从 `SYNC_V2_ROUTE_PATHS` 移除；同步更新 route-parity 快照（100→99）、route-fence 注释、`routes/sync-v2.test.ts`、`route-param-bounds.test.ts` 等计数/用例 | 过渡路径已无正确性必要，且其过时 baseline 判断会误触发 bootstrap |
| 2 | 删除客户端 `use-sync-migration.ts`、`sync-migration-blocked-wiring.test.ts`、`src/ui/sync-v2/migrate-view.ts` + test、`sync-api.ts` 的三个迁移方法与类型、`routes.ts` 的 migration 常量、`SyncPanel` 的迁移阻塞横幅/重置接线、相关 locale 键与测试 | 页面挂载时不再自动探测/自动推送/写配置；移除旧 UI 出口 |
| 3 | 保留 v1 的 `sync-state.json`、本地快照、v1 引擎、`/sync/v2/namespace` 的旧分支/云端迁移与 baseline reset；不删除用户磁盘上已有的 `v2/migrated-state.json`/`migrated-manifest.json`（仅不再读写，留作历史产物） | 避免破坏 v1 与正在使用的命名空间迁移；不擅自删用户数据 |
| 4 | 老用户升级行为：同步页打开不再自动迁移/自动首推；v2 无 baseline 时按正常首次 diff/推送（用户点推送或自动同步触发）。不新增兼容弹窗 | 统一命名空间下 v2 首次同步已能处理；减少隐式写操作 |
| 5 | 文档同步：`docs/contracts/sync-v2-api-v1.md` 路由参数上界删去 `/migration`；`docs/evidence/sync-v2-audit-engine.md` §9 标注为历史/已移除（或按实际删除）；`CHANGELOG.md` Unreleased 中英条目；审计盘点重生成；本计划三件套 | 不留失效契约/证据；历史变更记录保留在 CHANGELOG 旧版本 |

## 2 改动面

- 删除：`src/sync/v2/migrate/**`、`src/ui/sync-v2/migrate-view.ts`、`src/ui/sync-v2/migrate-view.test.ts`、`src/client/sync/use-sync-migration.ts`、`src/client/sync/sync-migration-blocked-wiring.test.ts`。
- 修改：`src/routes/sync-v2.ts`（删 import/端点/route path）、`src/routes/sync-v2.test.ts`、`src/sync/v2/engine/route-param-bounds.test.ts`、`tests/route/route-parity.test.ts`、`tests/route/route-fence.test.ts`（注释/快照）、`src/client/sync/{use-sync-panel-controller.ts,SyncPanel.tsx,sync-api.ts,sync-locales.ts,sync-api.test.ts,sync-locales.test.ts}`、`src/client/common/infra/routes.ts`、相关 wiring/视图测试；`docs/contracts/sync-v2-api-v1.md`、`docs/evidence/sync-v2-audit-engine.md`、`CHANGELOG.md`、`docs/audits/agent-context-inventory.generated.md`、本计划三件套。
- 文档面：上述契约/证据/CHANGELOG/审计盘点/计划。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 仓库内不再存在 v1→v2 自动迁移的代码/路由/客户端调用：`src/sync/v2/migrate/**` 删除；`/sync/v2/migration` 不在路由表与快照中；`useSyncMigration`/`SyncV2Migration`/迁移阻塞 UI 无引用；路由快照/围栏/参数测试通过（计数按实际更新） |
| AC2 | 同步页打开不会因 v1 状态自动执行迁移或自动推送；`/sync/v2/namespace` 的旧分支/云端迁移、baseline reset、v1 引擎与 v1 `sync-state.json`/本地快照均保留；v1-only 远端仍可正常首次 v2 diff/推送（真实本地 bare 仓库回归） |
| AC3 | 磁盘上已有 `v2/migrated-state.json`/`migrated-manifest.json` 不再被读写，也不被删除；无新增隐式配置写操作 |
| AC4 | `npm run typecheck`、`node scripts/check-plans.mjs`、`npm run check:all`、`npm run build`（仅 `.tmp/buildtmp`）+ `bundle-selfcontained.test.ts`、相关回归/全量 `npm test`（按风险/时间如实记录）通过；同步审查与界面审查独立复核 PASS；CHANGELOG/契约/证据/审计盘点更新；未 commit/push/暂存 |

## 4 边界 / 风险

- 删除路由会改变 `route-parity`/`route-fence` 的固定计数与快照，必须同步更新，不可只删实现让测试红。
- 删除 `sync-api.ts` 方法与 locale 键会牵动 `sync-locales.test.ts` 的成对/覆盖断言，按实际清理并补回归。
- 不能误删 `/sync/v2/namespace` 的 `migrate-preview/apply`（旧 v2 分支/云端迁移）或 baseline reset。
- 不自动删除旧迁移产物文件；它们可能被用户审计/备份引用。
- 旧用户若依赖「打开页面自动首推」，升级后需要手动推送或由自动同步触发；属于已接受的过渡行为变化，写进 CHANGELOG/说明。

## 5 非目标

- 不删除 v1 同步引擎、`sync-state.json`、本地快照、v1→v2 命名空间迁移。
- 不清理用户磁盘上已有的 `v2/migrated-*` 历史文件。
- 不重构同步页其他功能。
