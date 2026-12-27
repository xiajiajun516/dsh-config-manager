# 拆解 `src/client/run-store.ts` 至 `src/client/run-store/` 并下调体量棘轮（implementation plan）

**Goal:** 将浏览器端状态仓巨型文件 `src/client/run-store.ts`（2143 行）按职责拆解至 `src/client/run-store/` 子目录（带 `index.ts`），保持对外导出面与跨端隔离（零 `node:` 依赖）不变，将 `src/client/run-store.ts` 压至 `< 1400` 行并移入 `tests/file-size-ratchet.test.ts` 的 `DEMOTED`。

**依据：** 用户指令（Batch 4 拆解 `src/client/run-store.ts`）；`AGENTS.md`；`docs/architecture/core.md` §6；`config/dependency-cruiser.cjs`（`client-no-node`）；`scripts/check-layout.mjs`；`tests/file-size-ratchet.test.ts`。

## 0 已核实事实

- **工作区与基线**：独立 worktree `d:\Projects\personal\dsh-config-manager-split-giant-files`，分支 `refactor/split-giant-files`，Batch 3（`1d8b61b2`）已提交。
- **目标文件实测行数**：`src/client/run-store.ts` 当前 2143 行（`CEILINGS` 上限 2143）。
- **架构与布局护栏**：
  - `config/dependency-cruiser.cjs`（`client-no-node`）：`src/client/**` 禁止任何 `node:*` 或 node 专属包。
  - `scripts/check-layout.mjs`：新增目录 `src/client/run-store/` 必须带 `src/client/run-store/index.ts`，且不增加 `src/client` 平铺文件数。
  - 客户端打包自检：改动 `src/client/` 后须先 `npm run build`，再跑 `node --test src/client/bundle-selfcontained.test.ts`。
- **State Owner 与源码级测试锚点**：
  - `RunStore` 是浏览器端状态切片（`export`、`import`、`sync`、`market`、`profiles`、`snapshots`、`library`、`recovery`）与 `localStorage`/`sessionStorage` 落盘的唯一归属者；落盘前走 `src/client/run-store-redact.ts`。
  - `src/client/library/task-panel-visibility.test.ts`：读取 `src/client/run-store.ts` 校验 `export type PanelId = ...`。
  - `src/client/library/report-dismiss.test.ts`：读取 `src/client/run-store.ts` 校验不含 `report: state.snapshots.report`。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **新建 `src/client/run-store/` 子目录（带 `index.ts`）承接拆出模块** | 满足 `check-layout` 与单向依赖，不增加 `src/client/` 平铺文件数 |
| 2 | **保持 `src/client/run-store.ts` 为对外门面与 `RunStore` 入口** | 全仓 30+ 处 `from '../run-store.ts'` 与 `PanelId` 源码守卫零破坏 |
| 3 | **目标将 `src/client/run-store.ts` 压至 `< 1400` 行并移入 `DEMOTED`** | 彻底消除巨型体量债务，以 `DEMOTED: 1400` 防止回涨 |

### 拆解目标模块规划（均在 `src/client/run-store/` 下，零 `node:*`、单向依赖）

1. `src/client/run-store/types.ts`（~490 行）：状态切片接口、`Persisted*State`、`StoreState`、`StorePatch`、`TaskKind`、`TaskState`、`StoreStorage`、`RunStoreOptions`。
2. `src/client/run-store/slices.ts`（~365 行）：`defaultExportSelection`、各 `default*State()`、`normalizeProfilesSlice`、`to*StoreSlice` 归一化函数与 `defaultState()`。
3. `src/client/run-store/persistence.ts`（~305 行）：`STATE_KEY`、`toPersistedState`、`parsePersistedState`、`defaultStorage`。
4. `src/client/run-store/wizard-sync.ts`（~90 行）：`WizardInternals`、`writeWizardSnapshot`、`rebuildConflictCollector`。
5. `src/client/run-store/run-polling.ts`（~220 行）：`RunStore` 的后台轮询与收敛辅助（`pollRun` / `applySettled` / `applyGone` 逻辑抽离）。
6. `src/client/run-store/index.ts`：统一聚合导出。

## 2 改动面

- `src/client/run-store/index.ts` 及上述 5 个子模块：新增客户端拆分子模块。
- `src/client/run-store.ts`：保留 `export type PanelId = 'home' | 'library' | 'sync' | 'environment'`、`RunStore` 类、`runStore` 单例与全量兼容 re-export；预计降至 `~680` 行（`< 1400`）。
- `tests/file-size-ratchet.test.ts`：将 `'src/client/run-store.ts'` 从 `CEILINGS` 移入 `DEMOTED`（上限 `1400`）。
- 回归测试：跑通 `src/client/run-store.test.ts`、`src/client/**/*.test.ts` 相关测试、`npm run build` 与 `node --test src/client/bundle-selfcontained.test.ts`。
- 文档面：`docs/architecture/core.md` §6 与 `docs/audits/agent-context-inventory.generated.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `src/client/run-store.ts` 降至 `< 1400` 行，新增 `src/client/run-store/*.ts` 均 `< 600` 行且带 `index.ts` |
| AC2 | `tests/file-size-ratchet.test.ts` 将 `src/client/run-store.ts` 移入 `DEMOTED`（1400）并 3/3 通过 |
| AC3 | `npm run check:all`（0 违规）、`npm run typecheck:tests`、`npm run build` 与 `node --test src/client/bundle-selfcontained.test.ts` 通过 |
| AC4 | `src/client/run-store.test.ts` 与相关客户端守卫/测试全数通过 |

## 4 边界 / 风险

- **跨端隔离风险**：`src/client/run-store/` 任何文件绝不可引入 `node:*`（`arch:check` 的 `client-no-node` 守卫）。
- **向后兼容风险**：`src/client/run-store.ts` 须完整保留所有现有 `export` 符号与 `PanelId` 字面量定义。

## 5 非目标

- 本批次不拆解 `src/sync/sync-engine.ts`（2214 行）。
- 本批次不清理 `knip` 存量未用导出。
