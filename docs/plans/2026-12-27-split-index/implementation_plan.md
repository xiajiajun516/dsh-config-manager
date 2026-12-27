# 拆解 `src/index.ts` 至 `src/host/` 并下调体量棘轮（implementation plan）

**Goal:** 将宿主入口巨型文件 `src/index.ts`（2668 行）中非 Cordis/DSH 强绑定逻辑按职责拆解至 `src/host/` 子目录（带 `index.ts`），保留 7 条行内路由与宿主门面，将 `src/index.ts` 压至 `< 1400` 行并纳入 `tests/file-size-ratchet.test.ts` 的 `DEMOTED`。

**依据：** 用户指令（Batch 3 拆解 `src/index.ts`）；`AGENTS.md`；`docs/architecture/core.md` §6；`config/dependency-cruiser.cjs`；`scripts/check-layout.mjs`；`tests/file-size-ratchet.test.ts`。

## 0 已核实事实

- **工作区与基线**：独立 worktree `d:\Projects\personal\dsh-config-manager-split-giant-files`，分支 `refactor/split-giant-files`，Batch 1（`a392bdeb`）与 Batch 2（`b95e5f4d`）已提交，`npm run check:all` 与 `node --test tests/file-size-ratchet.test.ts` 全绿。
- **目标文件实测行数**：`src/index.ts` 当前 2668 行（`CEILINGS` 上限 2668）。
- **架构与布局护栏**：
  - `config/dependency-cruiser.cjs`（`dsh-package-placement`）：`@deepseek-ai/*` 只允许出现在 `src/index.ts`、`src/client/`、`src/routes/route-support.ts`、`src/core/model-tools.ts`。因此新增 `src/host/*.ts` 不得直接 import `@deepseek-ai/*`（仅使用结构化端口或 `core`/`adapters`/`routes`/`utils` 已有类型）。
  - `scripts/check-layout.mjs`：新增目录 `src/host/` 必须带 `src/host/index.ts`，且不触及 `LEGACY_FLAT`。
  - `src/routes/kit.ts`：路由总数 99（`buildRoutes()` 92 + `src/index.ts` 保留 7）不可变动；`src/routes/` 保持对 `src/index.ts` 的单向被依赖关系。
- **State Owner 与锁/子进程核查**：
  - `src/index.ts` 的 `apply()` 持有 `host.mutationLock`（`createHostMutationLock`）、`Phase3Recovery`、`bootState` 串行生命周期与 `AutoSyncScheduler` / `BackupScheduler` 启停。拆出模块只接收注入的句柄/端口，不另起平行锁或状态文件。
- **不可破坏的源码级测试锚点**：
  1. `tests/packaging-contract.test.ts`：读取 `src/index.ts` 的 `export const PLUGIN_VERSION = '...'`。
  2. `src/index.ts` 行内保留的 7 条路由（`status`、`export`、`export/preview`、`import/analyze`、`import/plan`、`boot-state`、`rescue-mode`）：受 `tests/host/**`、`src/core/model-tools.test.ts`、`src/core/phase1-wiring.test.ts` 窗口/源码守卫钉住。
  3. `src/core/command-rollback.test.ts`：校验 `src/index.ts` 的 `inject` 不含 `'commands'` 且通过 `ctx.get('commands')` 读取命令服务。
  4. `src/sync/backup-scope.test.ts`：校验 `src/index.ts` 调用一次 `buildSyncSectionCatalog(adapters)`。
  5. `src/sync/file-section-redaction.test.ts`：校验 `src/index.ts` 包含 `new SyncEngine({` 构造点。
  6. `src/index.ts` 现有对外导出（`name`、`inject`、`PLUGIN_VERSION`、`STAR_PROMPT_REPO_URL`、`DEFAULT_GITHUB_CLIENT_ID`、`Config`、`API`、`dshPackageJsonCandidates`、`resolveDshVersion`、`slugOf`、`patchRowActivates`、`ensureActivationRow`、`DshPluginsFacade`、`ConfigManagerHostContext`、`PluginDiagnostics`、`DshFileSystemFacade` 等 re-export 与 `apply`）需全量保留兼容。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **新建 `src/host/` 子目录（带 `index.ts`）承接拆出模块** | `src/host/` 不在 `LEGACY_FLAT`，且通过 `index.ts` 统一出口满足 `check-layout` 规范 |
| 2 | **严格保持 `src/host/` 零 `@deepseek-ai/*` 依赖** | 遵守 `dsh-package-placement` 护栏，所有 Cordis `Context` / `webServer` / `commands` 访问留在 `src/index.ts` 或经结构化端口注入 |
| 3 | **保留 `src/index.ts` 的 7 条行内路由、`ConfigManagerHostContext` 与锚点代码** | 避免破坏 `tests/host/**`、`command-rollback.test.ts`、`backup-scope.test.ts`、`file-section-redaction.test.ts` 等源码级守卫 |
| 4 | **目标将 `src/index.ts` 压至 `< 1400` 行并移入 `DEMOTED`** | 彻底消除 `src/index.ts` 的巨型体量债务，同时以 `DEMOTED: 1400` 防止回涨 |

### 拆解目标模块规划（均在 `src/host/` 下，单向依赖）

1. `src/host/dsh-plugins-facade.ts`（~175 行）：`dshPackageJsonCandidates`、`resolveDshVersion`、`readPackageVersion`、`slugOf`、`patchRowActivates`、`ensureActivationRow`、`DshPluginsFacade`（`src/index.ts` 原样 re-export）。
2. `src/host/diagnostics.ts`（~170 行）：`dependencyAvailable`、`PluginDiagnostics`、`readPluginDiagnostics`、`sessionHealthWorkspaceKeys`、`sessionHealthKnownIds`。
3. `src/host/route-audit-helpers.ts`（~145 行）：`createRouteAuditHelpers`（封装 `tryAppendHistory`、`tryAppendSnapshotPrune`、`snapshotEntrySections`、`bundleResolvable`、`bootSafetyAudit`）。
4. `src/host/sync-selection-cache.ts`（~105 行）：`createSyncSelectionCache`（封装 `selectionCache`、`ensureSelectionLoaded`、`resolveSyncPassword`、`selectionView`、`selectionViewByChannel`、`selectionOptInSections`）。
5. `src/host/market-helpers.ts`（~75 行）：`createHostMarketHelpers`（封装 `marketCache`、`makeMarketReader`、`marketStarCache`、`buildMarketSummary`、`itemCached`、`writeItemCache`、`pruneStagedMarketZips`）。
6. `src/host/recovery-wiring.ts`（~80 行）：`createHostRecoveryWiring`（封装 `recoveryOrchestrator` 与 `makeRecoveryExecutors`）。
7. `src/host/route-env-builder.ts`（~130 行）：`buildRouteEnv`（封装 `makeRouteEnv()` 装配逻辑，返回 `RouteEnvInferred`）。
8. `src/host/startup-recovery.ts`（~260 行）：`installStartupRecoveryAndLifecycle`（封装 `apply()` 中 `Phase3Recovery` 初始化、`classifyStartup` barrier、`armHostLifecycle` 装配与 `bootState` 完结；只收注入的结构化端口，不碰 `@deepseek-ai/*`）。
9. `src/host/index.ts`：统一聚合导出。

## 2 改动面

- `src/host/index.ts` 及上述 8 个子模块：新增宿主拆分子模块。
- `src/index.ts`：改为调用 `src/host/` 装配函数并保留所有现有导出（含 re-export）、7 条行内路由、`ConfigManagerHostContext`、`apply()` 主入口与源码守卫锚点；预计降至 `< 1400` 行。
- `tests/file-size-ratchet.test.ts`：将 `'src/index.ts'` 从 `CEILINGS` 移入 `DEMOTED`（上限 `1400`）。
- 回归测试：补充 `src/host/` 关键纯函数/装配单测，并跑通 `tests/host/**`、`tests/route/**`、`src/core/command-rollback.test.ts`、`src/core/model-tools.test.ts`、`src/core/phase1-wiring.test.ts`、`src/sync/backup-scope.test.ts`、`src/sync/file-section-redaction.test.ts` 等。
- 文档面：`docs/architecture/core.md` §6 与 `docs/audits/agent-context-inventory.generated.md`（若路径/门禁清单变动，执行 `node scripts/audit-agent-context.mjs` 同步）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `src/index.ts` 降至 `< 1400` 行，新增 `src/host/*.ts` 子模块均 `< 500` 行且带 `src/host/index.ts` |
| AC2 | `tests/file-size-ratchet.test.ts` 将 `src/index.ts` 移入 `DEMOTED`（1400）并 3/3 通过 |
| AC3 | `npm run check:all`（含 `arch:check`、`check:docs`、`check:css`、`check:layout`、`typecheck`）0 违规通过 |
| AC4 | `npm run typecheck:tests` 与受影响宿主/路由/守卫/契约测试全数通过 |

## 4 边界 / 风险

- **源码级文本守卫风险**：`tests/host/**`、`src/core/command-rollback.test.ts`、`src/sync/backup-scope.test.ts`、`src/sync/file-section-redaction.test.ts`、`tests/packaging-contract.test.ts` 等会直接读取 `src/index.ts` 文本；拆解前须逐一核对断言内容，确保锚点留在 `src/index.ts`。
- **循环依赖风险**：`src/host/` 只能向下依赖 `core`/`adapters`/`routes`/`sync`/`market`/`security`/`utils`/`schema`，绝不可反向 import `src/index.ts`。

## 5 非目标

- 本批次不拆解 `src/client/run-store.ts`（2143 行）与 `src/sync/sync-engine.ts`（2214 行）。
- 本批次不清理 `knip` 存量 174 项未用导出。
