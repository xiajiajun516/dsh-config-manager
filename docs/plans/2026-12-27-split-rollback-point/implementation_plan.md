# 拆解 `src/core/rollback-point.ts` 并下调体量棘轮（implementation plan）

**Goal:** 将仓库最大单体文件 `src/core/rollback-point.ts`（5707 行）按职责拆解为高内聚、无循环依赖的子模块，保持对外导出面与安全边界不变，并同步下调 `tests/file-size-ratchet.test.ts` 的体量上限。

**依据：** 用户指令（收紧后的体量棘轮拆解）；`AGENTS.md`；`docs/architecture/core.md` §2、§6、§7；`docs/architecture/recovery.md`；`tests/file-size-ratchet.test.ts`。

## 0 已核实事实

- **工作区与基线**：独立 worktree `../dsh-config-manager-split-giant-files`，分支 `refactor/split-giant-files`（已通过 `node scripts/check-branch-name.mjs`），基于最新 `main`（`7f6932db`，含 PR #253）。
- **目标文件实测行数**（`tests/file-size-ratchet.test.ts` 唯一真源）：
  - `src/core/rollback-point.ts`：5707 行（当前 `CEILINGS` 上限 5707）。
  - 其他大文件（留作后续批次）：`src/index.ts`（2668）、`src/adapters/plugin-data.ts`（2617，未入棘轮）、`src/core/plugin-data-registry.ts`（2499，未入棘轮）、`src/sync/sync-engine.ts`（2214）、`src/client/run-store.ts`（2143）。
- **State Owner 与锁/子进程核查**：
  - 回滚点台账（`rollback-points/index.json`）与 `objects/`、`path-cache.json`、`undo/` 的唯一写入者为 `RollbackPointEngine`（经 `withLedgerWriteLock` 持有 `${ledgerPath}.lock` 排他锁 + `RollbackLedger`）。
  - `src/core/rollback-point.ts` 不通过 `spawn` 拉起子进程，不在 `config/knip.json` `entry` 中。
- **下游调用方与源码级测试锚点**：
  - 代码导入方：`src/index.ts`、`src/routes/recovery.ts`、`src/core/command-rollback.ts` 及 `src/core/*rollback*.test.ts`、`tests/route/recovery-rollback.test.ts`。
  - **源码级文本读取测试**（不可破坏的锚点）：
    1. `src/client/recovery/recovery-locales.test.ts` 读取 `src/core/rollback-point.ts` 校验 `export const ROLLBACK_MAX_RECORDS` / `ROLLBACK_MAX_RECORDS_PER_SESSION` / `ROLLBACK_MAX_GUARDS_PER_SESSION` / `ROLLBACK_MAX_GUARDS`。
    2. `src/core/disk-usage.test.ts` 读取 `src/core/rollback-point.ts` 校验 `export const ROLLBACK_POINTS_DIR_NAME = 'rollback-points'`。
    3. `src/ui/rollback-view.test.ts` 读取 `src/core/rollback-point.ts` 校验 `export interface RollbackPreviewFile` 与 `RollbackPreviewFileStatus = 'overwrite' | 'create' | 'delete'`。
- **存量未用导出**：`npm run arch:unused`（`knip`）报告 174 项存量未用导出（本批次不顺手清理，避免混入无关 diff）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **本轮只拆 `src/core/rollback-point.ts`**，将 `plugin-data*` 与其他巨型文件留到下一批 | `rollback-point.ts`（5707 行）体量占绝对首位，单独拆批可在单轮上下文预算内完成全量回归与 `check:all` 门禁，可审可合 |
| 2 | **保持 `src/core/rollback-point.ts` 为对外门面与契约入口**（expand–contract） | 保留所有现有 `export` 常量、类型（含源码级测试锚定的 `ROLLBACK_*` 与 `RollbackPreviewFile*`）及 `RollbackPointEngine` / `RollbackAutoTracker` 再导出，下游与测试零破坏 |
| 3 | **按职责竖直切分为 6 个单向子模块**，由 `rollback-point.ts` 协调组合 | 子模块只依赖 `rollback-types.ts`、`rollback-ledger.ts` 及传入的上下文/端口，绝不反向 import `rollback-point.ts`，保证 `dependency-cruiser` 0 循环依赖 |
| 4 | **`knip` 174 项存量未用导出列为非目标** | 与体量拆解正交，单独开批处理更安全 |

### 拆解目标模块规划（均为 `src/core/` 下内部模块，单向依赖）

1. `src/core/rollback-undo-stager.ts`（~160 行）：`withLedgerWriteLock`、`UndoStager`、`ByteGate`、`fileIdentityOf` 等写锁与回滚暂存器。
2. `src/core/rollback-capture.ts`（~800 行）：工作区捕获（`captureWorkspace` / `captureChunkCandidates` / `listChunkFiles`）、路径缓存（`path-cache.json`）、对象仓读写与会话捕获（`captureSession`）。
3. `src/core/rollback-retention.ts`（~480 行）：台账淘汰策略（`selectPruneEntries`）、字节预算（`applyByteBudget`）、对象 GC（`gcObjects`）、增量基线（`compactPayloadForStorage` / `buildPayloadDelta`）及 `appendRecord` / `remove` / `purgeLedger`。
4. `src/core/rollback-lineage.ts`（~260 行）：fork 继承链缓存与解析（`readForkHeaderCached` / `refreshForkLinks` / `inheritedViews` / `ancestorPointForTurn`）。
5. `src/core/rollback-preview.ts`（~750 行）：只读预览与文件 diff（`preview` / `fileDiff` / `planCreatedRemovals` / `previewFileCounts` / `previewMergeCounts` / 行级 diff 估算）。
6. `src/core/rollback-rewind.ts`（~1050 行）：工作区与会话回退执行（`rewind` / `restoreWorkspace` / `restoreSession`）及跨会话归属/三方合并（`mergeForeignRecord` / `provenanceOf` / `baseVersionFor`）。
7. `src/core/rollback-auto-tracker.ts`（~480 行）：`RollbackAutoTracker`、`rollbackTrackedEventOf`、`rollbackSessionBindingOf`、`readSessionForkHeader` 及相关类型（由 `rollback-point.ts` 再导出）。

## 2 改动面

- `src/core/rollback-point.ts`：拆出上述 7 个子模块，自身收敛为常量/契约导出 + `RollbackPointEngine` 协调壳（目标 < 1,400 行，从 `CEILINGS` 降入 `DEMOTED` 或下调至实测行数）。
- `src/core/rollback-{undo-stager,capture,retention,lineage,preview,rewind,auto-tracker}.ts`：新增内聚子模块。
- `tests/file-size-ratchet.test.ts`：下调 `src/core/rollback-point.ts` 上限至拆解后实测行数（若 < 1,400 行则移入 `DEMOTED`）。
- 回归测试：确保拆出的关键纯函数/子模块具备直接单测覆盖，现有 `src/core/*rollback*.test.ts` 与 `tests/route/recovery-rollback.test.ts` 全绿。
- 文档面：`docs/architecture/core.md`（若模块边界或巨型文件列表描述需同步，交付前核对）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `src/core/rollback-point.ts` 行数显著下降（目标 < 1,400 行），且所有新拆子模块单文件均 < 1,400 行 |
| AC2 | `tests/file-size-ratchet.test.ts` 中 `src/core/rollback-point.ts` 上限已同步下调（或移入 `DEMOTED`）且测试通过 |
| AC3 | `npm run check:all` 0 违规（含 `check:shape`、`check:architecture`、`check:docs`、`check:css`、`check:layout`、`typecheck`） |
| AC4 | `npm run typecheck:tests` 通过，全部 `rollback` 相关单测与路由测试（`src/core/*rollback*.test.ts`、`tests/route/recovery-rollback.test.ts`、`src/client/recovery/recovery-locales.test.ts`、`src/core/disk-usage.test.ts`、`src/ui/rollback-view.test.ts`）全部通过 |

## 4 边界 / 风险

- **循环依赖风险**：新子模块若直接 import `rollback-point.ts` 会触发 `dependency-cruiser` 循环依赖或导致 `RollbackPointEngine` 耦合回流。规避：将共享上下文类型/接口抽在子模块自身或 `rollback-types.ts` 中，仅允许 `rollback-point.ts` 单向 import 子模块（`rollback-auto-tracker.ts` 若需 engine 接口，定义为最小结构端口 `RollbackCaptureEnginePort`，不 import `rollback-point.ts`）。
- **源码级正则测试**：`recovery-locales.test.ts`、`disk-usage.test.ts`、`rollback-view.test.ts` 直接用正则读 `src/core/rollback-point.ts` 文本；必须在 `rollback-point.ts` 保留对应 `export const` 与 `export interface` 声明。
- **Undo / 锁语义**：`withLedgerWriteLock` 与 `UndoStager` 迁出时须逐行保持锁文件命名（`${ledgerPath}.lock`）、超时清理与原子写语义不变。

## 5 非目标

- 本轮不拆解 `src/adapters/plugin-data.ts`、`src/core/plugin-data-registry.ts`、`src/index.ts`、`src/sync/sync-engine.ts`、`src/client/run-store.ts`。
- 本轮不清理 `npm run arch:unused`（`knip`）报告的 174 项存量未用导出。
- 本轮不修改回滚点业务语义、HTTP 路由契约或前端 UI。
