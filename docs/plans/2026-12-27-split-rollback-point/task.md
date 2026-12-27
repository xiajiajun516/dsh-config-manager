# 任务清单 — 拆解 `src/core/rollback-point.ts` 并下调体量棘轮

- [x] T1 基线验证：在 worktree 运行 `node --test src/core/rollback-point.test.ts tests/route/recovery-rollback.test.ts tests/file-size-ratchet.test.ts` 确认基线全绿
- [x] T2 拆出 `src/core/rollback/rollback-undo-stager.ts`（`withLedgerWriteLock`、`UndoStager`、`ByteGate`、中断恢复）并跑通过回滚与中断恢复测试
- [x] T3 拆出 `src/core/rollback/rollback-auto-tracker.ts`（`RollbackAutoTracker`、`rollbackTrackedEventOf`、`rollbackSessionBindingOf`），在 `rollback-point.ts` 保留再导出并验证
- [x] T4 拆出 `src/core/rollback/rollback-lineage.ts` 与 `src/core/rollback/rollback-retention.ts`（fork 继承链视图、台账淘汰、字节预算与 GC）并验证
- [x] T5 拆出 `src/core/rollback/rollback-capture.ts`（工作区捕获、路径缓存、对象仓与会话捕获）并验证
- [x] T6 拆出 `src/core/rollback/rollback-preview.ts` 与 `src/core/rollback/rollback-rewind.ts`（只读预览/diff、回退执行与跨会话三方合并）并验证
- [x] T7 下调 `tests/file-size-ratchet.test.ts` 中 `src/core/rollback-point.ts` 上限至 `1909`，运行 `npm run check:all`、`npm run typecheck:tests` 及全量相关测试，更新 `walkthrough.md`
