# 任务清单 — 拆解 `src/client/run-store.ts` 至 `src/client/run-store/` 并下调体量棘轮

- [x] T1 拆出 `src/client/run-store/types.ts`、`slices.ts`、`persistence.ts`、`wizard-sync.ts`（保持 `PanelId` 锚点留在 `src/client/run-store.ts`）
- [x] T2 拆出 `src/client/run-store/run-polling.ts` 与 `src/client/run-store/index.ts`，收敛 `src/client/run-store.ts` 至 `< 1400` 行并保留全量 re-export
- [x] T3 下调 `tests/file-size-ratchet.test.ts`（将 `src/client/run-store.ts` 移入 `DEMOTED` 1400），更新 `docs/architecture/core.md` 与 `node scripts/audit-agent-context.mjs`，运行 `npm run check:all`、`npm run typecheck:tests`、`npm run build`、`bundle-selfcontained.test.ts` 与 `src/client/run-store.test.ts` 等全量验收
