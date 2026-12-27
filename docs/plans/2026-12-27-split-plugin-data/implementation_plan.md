# 拆解 `plugin-data-registry.ts` 与 `plugin-data.ts` 并纳入体量棘轮（implementation plan）

**Goal:** 将 `src/core/plugin-data-registry.ts`（2499 行）与 `src/adapters/plugin-data.ts`（2617 行）按职责拆解为高内聚、无循环依赖的子模块（分别收口至 `src/core/plugin-data/` 与 `src/adapters/plugin-data/`），保持全部对外导出与契约测试不变，并将两份主入口纳入 `tests/file-size-ratchet.test.ts` 退场守卫（`< 1400` 行）。

**依据：** 用户指令（开始下一批）；`AGENTS.md`；`docs/architecture/core.md` §2、§6、§7；`tests/file-size-ratchet.test.ts`；`scripts/check-layout.mjs`。

## 0 已核实事实

- **目标文件实测行数**：
  - `src/core/plugin-data-registry.ts`：2499 行（尚未纳入 `CEILINGS` / `DEMOTED`）。
  - `src/adapters/plugin-data.ts`：2617 行（尚未纳入 `CEILINGS` / `DEMOTED`）。
- **目录布局约束（`scripts/check-layout.mjs`）**：
  - `LEGACY_FLAT['core'] = 234`、`LEGACY_FLAT['adapters'] = 58`（均只许减不许增）。
  - 因此新建子模块必须收口到子目录 `src/core/plugin-data/` 与 `src/adapters/plugin-data/`（各配 `index.ts`），不能平铺在 `src/core/` 或 `src/adapters/` 根目录。
- **下游调用方与源码守卫**：
  - `plugin-data-registry.ts` 被 `src/adapters/`、`src/core/`、`src/cli/doctor.ts`、`src/routes/custom-data.ts`、`src/ui/selection-model.ts`、`src/sync/v2/engine/absolute-area-authority.ts`、`src/index.ts` 及 `tests/conformance/` 等广泛导入。
  - `plugin-data.ts` 被 `src/adapters/index.ts`、`src/adapters/plugins.ts` 及 `src/adapters/plugin-data*.test.ts`、`tests/conformance/`、`tests/e2e/plugin-data-migration.test.ts` 导入。
  - 经检索，无源码级正则读取测试锁定这两个文件的文本结构。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **先拆 `plugin-data-registry.ts`（core 纯逻辑），再拆 `plugin-data.ts`（adapter I/O）** | `plugin-data.ts` 单向依赖 `plugin-data-registry.ts`，自底向上拆解可避免中间态类型反复调整 |
| 2 | **保持 `plugin-data-registry.ts` 与 `plugin-data.ts` 原路径的完整对外导出面**（expand–contract） | 25+ 下游调用方与 conformance/e2e 测试零改 import，降低评审面与回归风险 |
| 3 | **子模块收口在 `src/core/plugin-data/` 与 `src/adapters/plugin-data/`（带 `index.ts`）** | 严格满足 `check:layout` 平铺上限与 `knip` 无孤儿文件要求 |
| 4 | **拆解后将两文件均压到 `< 1400` 行并登记进 `DEMOTED`** | 防止后续回涨，同时新拆子模块单文件均 `< 800` 行 |

### 拆解目标模块规划

1. **`src/core/plugin-data/`**（均由 `src/core/plugin-data-registry.ts` 统一再导出）：
   - `types.ts`（~250 行）：协议版本常量与全部对外类型（`PluginDataArea`、`PluginDataSource`、`PluginDataResolve` 等）。
   - `builtin-sources.ts`（~120 行）：`BUILTIN_PLUGIN_DATA_SOURCES`、`sectionOfRole`、`areaBackup`、`areaSection`、`areasForSection`。
   - `paths.ts`（~550 行）：路径归一化、`encodeRootRef` / `splitRootRef` / `storedAbsoluteToOsPath` / `isForbiddenAbsolutePath`、`normalizeEnvPath`、`cacheHolesOf`、`relInArea`、`areaOfPath` 等。
   - `identity.ts`（~130 行）：`identityOf`、`identityAliasesOf`、`IdentityTable`、`buildIdentityTable`、`areaKey`。
   - `convergence.ts`（~480 行）：`detectNonParentOverlaps`、`ownerCoverage`、`convergeOwners`、`resolveDeclaredOverlaps`、`reservedRootSources`、`FORBIDDEN_DSH_HOME_PATHS` 等。
   - `declared-parser.ts`（~660 行）：`KNOWN_DECLARED_AREA_KEYS`、`parseDeclaredAreas`、`parseDeclaredDataDirs` 及校验/标签归一化。
   - `index.ts`：统一出口。
2. **`src/adapters/plugin-data/`**（由 `src/adapters/plugin-data.ts` 组合协调与再导出）：
   - `bundle-review.ts`（~220 行）：`judgeBundleAreas`、`BundleArea*`、SQLite 辅助与诊断工具函数。
   - `resolve-reader.ts`（~280 行）：`readPluginSettingValue`、`readResolveValue`、`applyPosition`、`envPositionOf`、绝对路径门面构造。
   - `declared-scan.ts`（~320 行）：`declaredSnapshot`、`refreshDrift`、`recordLedger`、`reservedSources`、`storagesWarnings`。
   - `sqlite-wal.ts`（~140 行）：`addSqliteWalSizeEstimate`、`tryReadSqliteSnapshot`、`isRegularFile`。
   - `collect-export.ts`（~500 行）：导出采集、清单与身份表生成、unit 分组挂载。
   - `import-restore.ts`（~500 行）：导入恢复决策、`applyCustomDataRule`、目标可读性校验。
   - `index.ts`：统一出口。

## 2 改动面

- `src/core/plugin-data-registry.ts`：拆出 `src/core/plugin-data/*.ts`，自身收敛为聚合入口（< 200 行）。
- `src/adapters/plugin-data.ts`：拆出 `src/adapters/plugin-data/*.ts`，自身收敛为 `PluginDataAdapter` 协调壳（< 500 行）。
- `tests/file-size-ratchet.test.ts`：将 `src/core/plugin-data-registry.ts` 与 `src/adapters/plugin-data.ts` 纳入 `DEMOTED`（上限 1400）。
- 文档面：交付前核对 `docs/architecture/core.md` §6 中对这两文件的待拆描述。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `src/core/plugin-data-registry.ts` 与 `src/adapters/plugin-data.ts` 均降至 `< 1400` 行，且所有新拆子模块单文件均 `< 1400` 行 |
| AC2 | `tests/file-size-ratchet.test.ts` 已纳入上述两文件并测试通过 |
| AC3 | `npm run check:all` 0 违规通过（含 `check:layout`、`arch:check`、`typecheck`、`check:docs`） |
| AC4 | `npm run typecheck:tests` 通过，全部 `plugin-data`、`custom-data`、`selection-model`、`conformance` 与 `e2e/plugin-data-migration` 测试全部通过 |

## 4 边界 / 风险

- **循环依赖风险**：`src/core/plugin-data/` 内部须保持严格单向依赖（`types.ts` → `builtin-sources.ts` / `paths.ts` → `identity.ts` / `convergence.ts` / `declared-parser.ts`）；`src/adapters/plugin-data/` 内部同样单向，不反向 import `src/adapters/plugin-data.ts`。
- **绝对路径与 SQLite WAL 安全边界**：`facadeForAbsoluteArea`、`isForbiddenAbsolutePath`、`tryReadSqliteSnapshot`、`applyCustomDataRule` 搬迁时不得改动任何安全判据。

## 5 非目标

- 本轮不拆解 `src/index.ts`（2668）、`src/sync/sync-engine.ts`（2214）、`src/client/run-store.ts`（2143）。
- 本轮不清理 `knip` 存量未用导出。
