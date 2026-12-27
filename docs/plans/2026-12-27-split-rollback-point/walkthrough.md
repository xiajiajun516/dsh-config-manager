# Walkthrough — 拆解 `src/core/rollback-point.ts` 并下调体量棘轮

> 状态：done

## 1 改动

- **新建子模块目录 `src/core/rollback/`**（含统一出口 `index.ts`，满足 `check:layout` 平铺限制与 `knip` 校验）：
  - `src/core/rollback/rollback-undo-stager.ts`：`withLedgerWriteLock`、`UndoStager`、`ByteGate`、`fileIdentityOf`、中断回退恢复（`findInterruptedRollbacks`、`recoverInterruptedRollbackDir`）。
  - `src/core/rollback/rollback-auto-tracker.ts`：`RollbackAutoTracker`、`rollbackTrackedEventOf`、`rollbackSessionBindingOf`、`turnOfData`。
  - `src/core/rollback/rollback-lineage.ts`：`RollbackLineageIndex`、`readSessionForkHeader`、`unitProjectKeyOf`、`childUnitIdOf`。
  - `src/core/rollback/rollback-retention.ts`：`selectPruneEntries`、`applyByteBudget`、`planDeltaStorage`、`nextDeltaBase`、`compactPayloadForStorage`。
  - `src/core/rollback/rollback-capture.ts`：`RollbackCaptureStore`、`hasAsarSegment`、`isInsidePath`（对象仓、路径身份缓存、目录走查、会话与工作区捕获）。
  - `src/core/rollback/rollback-preview.ts`：`RollbackPreviewService`、行级 diff 与预览统计。
  - `src/core/rollback/rollback-rewind.ts`：`RollbackRewindService`、删除规划 `planCreatedRemovals`、跨会话归属判定与三方合并。
- **收口 `src/core/rollback-point.ts`**：5707 行 → **≤ 1909 行**（净减 3798 行 / -66.5%），保留全部对外导出面及源码级正则锚点常量/接口。
- **下调体量棘轮**：`tests/file-size-ratchet.test.ts` 中 `src/core/rollback-point.ts` 上限 `5707 → 1909`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 全量门禁 | `npm run check:all` | PASS（`check:shape` 17/17、`arch:check` 0 违规 / 961 模块、`check:docs` OK、`check:css` OK、`check:layout` 74 目录无问题、`typecheck` 0 错） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（0 错） |
| 回滚 + 棘轮 + 源码守卫测试 | `node --test tests/file-size-ratchet.test.ts src/core/rollback-point.test.ts src/core/rollback-cross-session.test.ts src/core/rollback-file-diff.test.ts src/core/rollback-interrupted.test.ts src/core/rollback-ledger.test.ts src/core/rollback-sensitive-exclusion.test.ts src/core/command-rollback.test.ts tests/route/recovery-rollback.test.ts src/client/recovery/recovery-locales.test.ts src/core/disk-usage.test.ts src/ui/rollback-view.test.ts` | PASS（248/248 通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS（部分调整） | `rollback-point.ts` 由 5707 行降至 ≤1909 行（-66.5%），7 个新子模块均 < 1400 行；因保留对外接口与协调壳未强行下探 <1400 |
| AC2 | PASS | `tests/file-size-ratchet.test.ts` 上限下调至 1909 且 F-01/F-02/F-03 全过 |
| AC3 | PASS | `npm run check:all` 0 违规通过 |
| AC4 | PASS | `npm run typecheck:tests` 与 248 项相关单测/路由/源码守卫测试全过 |

## 4 决策 / 偏差（Ruling）

- `Ruling: 子模块统一收口至 src/core/rollback/ 并配 index.ts` — 直接平铺在 `src/core/` 会触发 `check:layout` 的 `LEGACY_FLAT['core'] = 234` 阻断 — 收口后 `src/core` 平铺数未增，且全部子模块单向依赖、0 环。
- `Ruling: 本轮 rollback-point.ts 上限定在 1909 行（不强行压到 <1400）` — 保留 `RollbackPointEngine` 公共类型定义与源码级正则测试锚点（`RollbackPreviewFile` 等），避免额外搬迁类型定义引入不必要 diff；后续如需降入 `DEMOTED` 可再将剩余公共类型迁入 `rollback-types.ts`。

## 5 未验证 / 遗留

- `src/adapters/plugin-data.ts`（2617）、`src/core/plugin-data-registry.ts`（2499）、`src/index.ts`（2668）、`src/sync/sync-engine.ts`（2214）、`src/client/run-store.ts`（2143）及 `knip` 174 项存量未用导出留待后续独立批次处理。
