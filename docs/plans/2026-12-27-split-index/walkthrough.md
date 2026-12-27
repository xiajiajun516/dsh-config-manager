# Walkthrough — 拆解 `src/index.ts` 至 `src/host/` 并下调体量棘轮

> 状态：done

## 1 改动

- **拆解 `src/index.ts`（2668 行 → 1385 行）** 至 `src/host/`（带统一出口 `src/host/index.ts`），保留 7 条行内路由、`ConfigManagerHostContext`、`PLUGIN_VERSION` 与全部源码级守卫锚点及兼容 re-export：
  - `src/host/config.ts`：`Config` 接口与 `API` 常量。
  - `src/host/dsh-plugins-facade.ts`：`dshPackageJsonCandidates`、`resolveDshVersion`、`slugOf`、`patchRowActivates`、`ensureActivationRow`、`DshPluginsFacade`、`toSkillSummaryView`。
  - `src/host/diagnostics.ts`：`dependencyAvailable`、`PluginDiagnostics`、`readPluginDiagnostics`、`sessionHealthWorkspaceKeys`、`sessionHealthKnownIds`。
  - `src/host/route-audit-helpers.ts`：`createRouteAuditHelpers`（历史记录与快照裁剪审计）。
  - `src/host/sync-selection-cache.ts`：`createSyncSelectionCache`。
  - `src/host/market-helpers.ts`：`createHostMarketHelpers`、`createHostMeService`。
  - `src/host/recovery-wiring.ts`：`createHostRecoveryWiring`。
  - `src/host/mutation-gate.ts`：`createWithMutationGate`。
  - `src/host/autosync-wiring.ts`：`createHostAutosyncWiring`、`createHostSyncTransport`。
  - `src/host/route-env-builder.ts`：`RoutesDeps`、`buildRouteEnv`。
  - `src/host/startup-recovery.ts`：`installStartupRecovery`。
  - `src/host/rollback-wiring.ts`：`createHostRollbackWiring`。
  - `src/host/runtime-assembly.ts`：`initHostBootDirs`、`resolveSelfBackupDir`、`createHostCacheCleanup`、`createHostBackupScheduler`。
  - `src/host/inline-route-handlers.ts`：`handleRescueModeRoute`。
  - `src/host/host.test.ts`：新增宿主子模块单测（4 项）。
- **体量棘轮与架构文档**：
  - `tests/file-size-ratchet.test.ts` 将 `'src/index.ts'` 从 `CEILINGS` 移入 `DEMOTED`（上限 `1400`）。
  - 同步更新 `docs/architecture/core.md` §6 与 `docs/audits/agent-context-inventory.generated.md`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run check:all` | PASS（`check:shape`、`arch:check` 991 模块 0 违规、`check:docs`、`check:css`、`check:layout`、`typecheck` 均通过） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（0 错） |
| 棘轮 + 宿主 + 守卫测试 | `node --test tests/file-size-ratchet.test.ts src/host/host.test.ts tests/host/*.test.ts tests/packaging-contract.test.ts tests/bundle-limits-wiring.test.ts tests/home-load-availability.test.ts src/core/command-rollback.test.ts src/core/incident-wiring.test.ts src/core/model-tools.test.ts src/core/client-route-parity.test.ts src/sync/backup-scope.test.ts src/sync/file-section-redaction.test.ts` | PASS（147/147 通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `src/index.ts` 降至 `1385` 行（`< 1400`），`src/host/` 带 `index.ts` 且各子模块均 `< 200` 行 |
| AC2 | PASS | `tests/file-size-ratchet.test.ts` 3/3 通过 |
| AC3 | PASS | `npm run check:all` 0 违规通过 |
| AC4 | PASS | `npm run typecheck:tests` 与 147 项宿主/守卫/契约测试全过 |

## 4 决策 / 偏差（Ruling）

- `Ruling`: `bootSafetyAudit`、`bundleResolvable`、`API.analyze` 与 `API.plan` 保留在 `src/index.ts` 内联 — `tests/host/run-cancel-api.test.ts`（H-07）与 `tests/host/session-credentials-api.test.ts` 对 `src/index.ts` 有源码级窗口断言；同步将 `Config`/`API`、`createHostSyncTransport`、`createHostMeService`、`createWithMutationGate`、`createHostAutosyncWiring`、`initHostBootDirs` 拆至 `src/host/`，使 `src/index.ts` 仍控制在 1385 行（`< 1400`）。

## 5 未验证 / 遗留

- `src/sync/sync-engine.ts`（2214）、`src/client/run-store.ts`（2143）及 `knip` 存量未用导出留待后续批次。
