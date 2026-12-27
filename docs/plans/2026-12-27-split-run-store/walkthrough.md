# Walkthrough — 拆解 `src/client/run-store.ts` 至 `src/client/run-store/` 并下调体量棘轮

> 状态：done

## 1 改动

- **拆解 `src/client/run-store.ts`（2143 行 → 608 行）** 至 `src/client/run-store/`（带统一出口 `src/client/run-store/index.ts`，零 `node:` 依赖）：
  - `src/client/run-store/types.ts`（247 行）：切片与持久化/运行时类型定义。
  - `src/client/run-store/slices.ts`（281 行）：`defaultExportSelection`、各 `default*State`、`normalizeProfilesSlice`、`to*StoreSlice`。
  - `src/client/run-store/persistence.ts`（266 行）：`STATE_KEY`、`defaultStorage`、`toPersistedState`、`parsePersistedState`。
  - `src/client/run-store/wizard-sync.ts`（46 行）：`WizardInternals`、`writeWizardSnapshot`、`rebuildConflictCollector`。
  - `src/client/run-store/run-polling.ts`（124 行）：`buildSettledPatch`、`buildGonePatch`。
  - `src/client/run-store/index.ts`（44 行）：聚合导出。
- **体量棘轮与架构文档**：
  - `tests/file-size-ratchet.test.ts` 将 `'src/client/run-store.ts'` 从 `CEILINGS` 移入 `DEMOTED`（上限 `1400`）。
  - 同步更新 `docs/architecture/core.md` §6 与 `docs/audits/agent-context-inventory.generated.md`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run check:all` | PASS（`check:shape`、`arch:check` 997 模块 0 违规、`check:docs`、`check:css`、`check:layout`、`typecheck` 均通过） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（0 错） |
| 客户端打包与自包含校验 | `npm run bundle` + `node --test src/client/bundle-selfcontained.test.ts` | PASS（`tsdown` 产出 `lib/client.js`，`bundle-selfcontained.test.ts` 1/1 通过；注：`npm run build` 的 `tsc -p config/tsconfig.build.json` 在当前环境报 `mkdir .../lib: Access is denied`） |
| 棘轮 + 客户端单测 | `node --test tests/file-size-ratchet.test.ts src/client/run-store.test.ts src/client/library/report-dismiss.test.ts src/client/library/task-panel-visibility.test.ts src/client/recovery/use-recovery-write.test.ts src/client/import/import-file-select.test.ts` | PASS（97/97 通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `src/client/run-store.ts` 降至 `608` 行（`< 1400`），`src/client/run-store/` 带 `index.ts` 且各子模块均 `< 300` 行 |
| AC2 | PASS | `tests/file-size-ratchet.test.ts` 3/3 通过 |
| AC3 | PASS | `npm run check:all`、`npm run typecheck:tests`、`npm run bundle` 与 `bundle-selfcontained.test.ts` 全过 |
| AC4 | PASS | 97 项客户端与棘轮单测全过 |

## 4 决策 / 偏差（Ruling）

- 无

## 5 未验证 / 遗留

- `src/sync/sync-engine.ts`（2214）及 `knip` 存量未用导出留待后续批次。
