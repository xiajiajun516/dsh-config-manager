# Walkthrough — 移除 v1 → v2 自动迁移

> 状态：done

## 1 改动

### 1.1 同步侧（T1）

- **删除自动迁移端点**：`src/routes/sync-v2.ts` 删除 `probeAutoMigration`/`resetAutoMigration`/`runAutoMigration`/`MigrationError` import、`/api/dsh-config-manager/sync/v2/migration` 的 `GET+POST` handler、`SYNC_V2_ROUTE_PATHS` 条目，以及仅该 handler 使用的 `MAX_PLAN_ID_CHARS` 与 `DEFAULT_INCLUDED_SECTION_IDS` import。`syncV2Routes()` 由 15 条变为 14 条。
- **删除自动迁移器**：`src/sync/v2/migrate/**` 中 11 个文件删除（6 个源文件 `auto-migrate.ts`/`bridge.ts`/`execute.ts`/`plan.ts`/`v1-state.ts`/`types.ts` + 5 个测试 `auto-migrate.test.ts`/`bridge.test.ts`/`execute.test.ts`/`plan.test.ts`/`v1-state.test.ts`）。
- **计划偏差（见 §4 Ruling）**：`migrate/` 中 `home-base.ts`、`manifest-build.ts`、`v1-snapshots.ts` 被 8 个生产文件引用（`engine/landed-baseline.ts`、`local-object-index.ts`、`local-readers.ts`、`object-path-resolver.ts`、`scan.ts`、`section-scan.ts`、`snapshot-objects.ts`、`state/conflict-store.ts`），不能连同目录删除。已迁至同层 `src/sync/v2/v1-compat/`（含 `home-base.test.ts`、`v1-snapshots.test.ts` 与精简后的 `types.ts`，只保留快照事实/清单生成类型），并把这 8 个生产文件的 import 更新为 `../v1-compat/*`；`scan.ts`/`snapshot-objects.test.ts` 注释中的旧路径同步更新。迁移文件字节与 HEAD 原 blob 一致（`git hash-object` 核对）。
- **路由测试与计数**：
  - `src/routes/sync-v2.test.ts`：`15 条` → `14 条`，`routes.length` 14，移除 `PATH_MIGRATION`。
  - `src/routes/sync-v2-wiring.test.ts`：`15 条` → `14 条`，并显式断言 `buildRoutes()` 产物不含 `/api/dsh-config-manager/sync/v2/migration`。
  - `src/sync/v2/engine/route-param-bounds.test.ts`：删除 `/migration` 的 sections/planId 用例与只读清单项，保留 `/run` 用例。
  - `tests/route/route-parity.test.ts`：快照删除 migration 行，计数 `100` → `99`、`builtCount` `93` → `92`。
  - `tests/route/route-fence.test.ts`：`93` → `92`、`100` → `99`。
  - `tests/conformance/sync-v2-api.test.ts`：宿主路径数 `15` → `14`（`SYNC_V2_API` 与宿主集合仍一致；客户端迁移 key 已由界面队移除）。
  - 计数注释同步：`src/index.ts`、`src/routes/index.ts`、`src/routes/kit.ts` 的 `100/93` → `99/92`。
- **行为回归**：新增 `tests/sync-v2-first-push.test.ts`（真实本地 bare 仓库）。本机只有 v1 `sync-state.json`/`snapshots/`、远端只有 v1 `snapshots/s1.json` 时，不经过任何自动迁移步骤，`runtime.enqueue(push)` + `runOnce()` 成功 1 条；远端 main 出现 `objects/manifest.json` 与 `objects/settings/a.json`，v1 `snapshots/s1.json` 保留；本机 v1 `sync-state.json` 与预置的 `v2/migrated-state.json`、`v2/migrated-manifest.json` 字节均不变（历史迁移产物不读不写不删）。
- **保留项**：`/sync/v2/namespace` 的 `migrate-preview`/`migrate-apply`（旧 v2 分支/云端命名空间迁移）与 `baseline-reset-preview`/`baseline-reset-apply` 未改；v1 同步引擎、`sync-state.json`、本地快照未改。相关 namespace 回归通过。
- **文档**：`docs/contracts/sync-v2-api-v1.md` §8 路由参数上界删除 `POST /migration` 约束并注明该自动迁移端点已移除、namespace 迁移与 baseline reset 保留；`docs/evidence/sync-v2-audit-engine.md` §9 顶部标注为历史/已移除并说明共享 helper 已迁至 `v1-compat/`；`CHANGELOG.md` Unreleased 新增 `### 🗑️ 移除 · Removed` 中英条目（保留已有条目）；`docs/audits/agent-context-inventory.generated.md` 按脚本重生成（119 文件）。
- **界面侧并行（界面队范围，非本回传改动）**：`src/client/**` 与 `src/ui/**` 的 `use-sync-migration.ts`、`migrate-view.ts`、`sync-api.ts` 迁移方法与类型、`routes.ts` migration 常量、迁移 locale 键已由界面队在并线移除；当前树 `src/client/sync/namespace/sync-namespace-wiring.test.ts` 的 absence 断言与 conformance `14/14` 通过。

### 1.2 未改动 / 非目标

- 未删除用户磁盘上的 `v2/migrated-state.json`/`migrated-manifest.json`；代码库已无读取方（`grep migrated-state|migrated-manifest` 仅命中新增回归测试的哨兵文件名）。
- 未改 `src/client/**`、`src/ui/**`、`.archify/`、旧画布；未暂存/提交/推送。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 相关回归（首轮） | `node --test tests/route/route-parity.test.ts tests/route/route-fence.test.ts src/routes/sync-v2-wiring.test.ts src/sync/v2/engine/route-param-bounds.test.ts tests/sync-v2-first-push.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts tests/sync-v2-namespace-path.test.ts src/sync/v2/v1-compat/home-base.test.ts src/sync/v2/v1-compat/v1-snapshots.test.ts src/sync/v2/engine/snapshot-objects.test.ts` | tests 112 / pass 111 / fail 1，42463.71ms；唯一失败是新回归测试夹具的 `sync-state.json` 形状无效（`lastSyncAt` 缺失），实现/路由/其他 111 项全绿 |
| 首推回归（修夹具后） | `node --test tests/sync-v2-first-push.test.ts` | tests 1 / pass 1 / fail 0，9974.10ms，exit 0 |
| 相关回归（干净复跑） | 同首轮命令 | tests 112 / pass 112 / fail 0 / skipped 0，43545.38ms，exit 0 |
| 类型检查 | `npm run typecheck` | exit 0 |
| 计划门禁 | `node scripts/check-plans.mjs` | OK（58 个计划目录） |
| 全量门禁 | `npm run check:all` | exit 0（含 shape/arch/docs/css/layout/typecheck） |
| 构建 | `TEMP=TMP=.tmp/buildtmp npm run build` | exit 0，Build complete in 2378ms |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | tests 1 / pass 1 / fail 0，787.87ms，exit 0 |
| 审计盘点 | `node scripts/audit-agent-context.mjs` | 写入 119 文件 |
| diff 卫生 | `git diff --check` | exit 0 |
| 全量测试 | `npm test` | 本轮未由同步实现重跑（按队长安排交同步审查对最终 diff 独立重跑；系统 TEMP） |
| 全量测试（同步审查最终 diff） | `npm test`（系统 TEMP） | **exit 0：tests 9621 / pass 9617 / fail 0 / skipped 4，duration_ms 526012.81（约 526.0s）** |
| 同步审查相关回归 | 同步审查复核 | **123/123 pass / 0 fail / 0 skipped**，210887.33ms，exit 0；真实本地 bare 仓库 v1-only 首推成功，v1 文件与预置 migrated 文件字节/mtime 不变 |
| 界面审查 | 见 `ui-evidence.md` | 相关 49 文件 **688/688 pass**；真实页面探针 **15/15 PASS**（挂载无 `/sync/v2/migration`、无自动 run/config POST） |
| 最终门禁（同步审查复跑） | `typecheck`/`check:all`/`check-plans`/`build`/bundle | 全部 exit 0；check-plans 58 OK；inventory OK 119 文件 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS（同步侧） | `src/sync/v2/migrate/**` 已删除（3 个共享 helper 迁至 `v1-compat/`，其余删除）；`/api/dsh-config-manager/sync/v2/migration` 不在 `SYNC_V2_ROUTE_PATHS` 与 `buildRoutes()` 产物中；`SYNC_V2_ROUTE_PATHS.length===14`；route-parity 99 条 / route-fence 92 条 / conformance 14 条全部通过；`src/`、`tests/`、`scripts/` 内无 `useSyncMigration`/`SyncV2Migration`/`/sync/v2/migration` 生产引用（仅剩 absence 断言与新增回归哨兵文件名） |
| AC2 | PASS（同步侧） | 新回归 `tests/sync-v2-first-push.test.ts` 证明 v1-only 远端无自动迁移也能首次 v2 推送成功；`/sync/v2/namespace` migrate-preview/apply 与 baseline-reset 保留，namespace 回归（`tests/sync-v2-namespace-path.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`）全绿；v1 引擎/state 未改。页面挂载不再自动迁移/写配置由界面队实现与界面审查复核（UI 证据见 `ui-evidence.md`） |
| AC3 | PASS | v1 回归预置 `v2/migrated-state.json`/`migrated-manifest.json` 后执行首推：两文件字节未变、仍存在；`grep` 确认 `src/` 无任何读写这两个文件的代码 |
| AC4 | PASS | 同步审查 T1 PASS（相关 123/123、最终全量 9621/9617/0/4、真实 bare 仓库首推）；界面审查 PASS（688/688、真实页面 15/15）；typecheck/check:all/check-plans/build/bundle 全部通过；CHANGELOG/契约/证据/审计盘点/计划已更新；未 commit/push/暂存 |

## 4 决策 / 偏差（Ruling）

- **计划说「删除 `src/sync/v2/migrate/**` 整个目录」，但 3 个模块是生产共享 helper**：`home-base.ts`（分区→home 基准）、`manifest-build.ts`（v1 快照事实→v2 清单）、`v1-snapshots.ts`（读取 v1 快照事实）被 engine 的扫描/快照对象/冲突存储等 8 个生产文件引用，整删会编译失败并破坏恢复/本地扫描。最小正确做法是把这 3 个文件及其 2 个单测移到同层新目录 `src/sync/v2/v1-compat/`，并抽出精简 `types.ts`（只保留 `SnapshotReadStatus`/`SnapshotSectionFact`/`SnapshotFileFact`/`MigratedSnapshotFacts`/`RescanReason`/`RescanRequirement`/`ManifestSourceResult`）；迁移器剩余 11 个文件全部删除。移动文件与 HEAD 原 blob 字节一致，生产行为不变；`src/sync/v2/migrate/` 目录不再存在。
- **全量 `npm test` 未由同步实现重跑**：按队长安排交由同步审查对最终 diff 独立重跑；相关回归、类型、全量门禁、构建与产物自检已在本轮真实执行。

## 5 未验证 / 遗留

- 界面侧证据由界面队写入 `ui-evidence.md`，本文件不重复。
- 真实远程 Git 服务未额外验证；本地真实 bare 仓库已覆盖 v1-only 首次推送场景。
- `v1-compat` 共享 helper 内保留原迁移/交接语境注释（字节未变，后续可顺手清理）；界面侧遗留注释（`routes.ts:198`、`sync-locales.ts:528/1618`、NSW-12 注释）为非阻断项。
