# Walkthrough — 拆解 `plugin-data-registry.ts` 与 `plugin-data.ts` 并纳入体量棘轮

> 状态：done

## 1 改动

- **拆解 `src/core/plugin-data-registry.ts`（2499 行 → 5 行聚合入口）** 至 `src/core/plugin-data/`：
  - `types.ts`（235 行）、`builtin-sources.ts`（166 行）、`paths.ts`（789 行）、`identity.ts`（98 行）、`convergence.ts`（603 行）、`declared-parser.ts`（634 行）、`index.ts`（6 行）。
- **拆解 `src/adapters/plugin-data.ts`（2617 行 → 767 行协调壳）** 至 `src/adapters/plugin-data/`：
  - `types.ts`（171 行）、`bundle-review.ts`（90 行）、`facade-helpers.ts`（74 行）、`resolve-reader.ts`（486 行）、`declared-scan.ts`（560 行）、`sqlite-wal.ts`（84 行）、`import-restore.ts`（483 行）、`index.ts`（7 行）。
- **体量棘轮与架构文档**：
  - `tests/file-size-ratchet.test.ts` 的 `DEMOTED` 新增 `'src/core/plugin-data-registry.ts': 1400` 与 `'src/adapters/plugin-data.ts': 1400`。
  - 同步更新 `docs/architecture/core.md` §6 与 `docs/audits/agent-context-inventory.generated.md`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run check:all` | PASS（`check:shape`、`arch:check` 976 模块 0 违规、`check:docs`、`check:css`、`check:layout`、`typecheck` 均通过） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（0 错） |
| 全量 plugin-data + 棘轮测试 | `node --test tests/file-size-ratchet.test.ts src/core/plugin-data*.test.ts src/core/custom-data-rules.test.ts src/core/selection-model.test.ts src/adapters/plugin-data*.test.ts tests/adapters/custom-data-rule-import.test.ts tests/conformance/*.test.ts tests/core/custom-data-rules-export.test.ts tests/core/plugin-data-root-resolution.test.ts tests/e2e/plugin-data-migration.test.ts` | PASS（226/226 通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 两主入口均降至 `< 1400` 行（5 / 767 行），15 个新子模块均 `< 800` 行 |
| AC2 | PASS | `tests/file-size-ratchet.test.ts` 3/3 通过 |
| AC3 | PASS | `npm run check:all` 0 违规通过 |
| AC4 | PASS | `npm run typecheck:tests` 与 226 项相关单测/conformance/e2e 测试全过 |

## 4 决策 / 偏差（Ruling）

- 无（按计划执行，仅将 `facade-helpers.ts` 从 `resolve-reader.ts` 单独拆出以保持单向依赖）。

## 5 未验证 / 遗留

- `src/index.ts`（2668）、`src/sync/sync-engine.ts`（2214）、`src/client/run-store.ts`（2143）及 `knip` 存量未用导出留待后续批次。
