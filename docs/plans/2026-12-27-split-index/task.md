# 任务清单 — 拆解 `src/index.ts` 至 `src/host/` 并下调体量棘轮

- [x] T1 核对 `src/index.ts` 全部源码级测试守卫（`tests/host/**`、`src/core/command-rollback.test.ts`、`src/sync/backup-scope.test.ts`、`src/sync/file-section-redaction.test.ts`、`tests/bundle-limits-wiring.test.ts`、`tests/home-load-availability.test.ts`、`tests/export-item-selection.test.ts`），确认不可移动的代码锚点
- [x] T2 拆出 `src/host/dsh-plugins-facade.ts` 与 `src/host/diagnostics.ts`，并在 `src/index.ts` 保留兼容 re-export
- [x] T3 拆出 `makeRoutes` 内部装配（`route-audit-helpers.ts`、`sync-selection-cache.ts`、`market-helpers.ts`、`recovery-wiring.ts`、`route-env-builder.ts`、`mutation-gate.ts`、`autosync-wiring.ts`）至 `src/host/`
- [x] T4 拆出 `apply()` 启动恢复与生命周期编排（`src/host/startup-recovery.ts`、`src/host/rollback-wiring.ts`、`src/host/runtime-assembly.ts`、`src/host/inline-route-handlers.ts`、`src/host/config.ts`）并补齐 `src/host/index.ts`
- [x] T5 下调 `tests/file-size-ratchet.test.ts`（将 `src/index.ts` 移入 `DEMOTED` 1400），补充 `src/host/host.test.ts` 单元测试，更新 `docs/architecture/core.md` 与 `node scripts/audit-agent-context.mjs`，运行 `npm run check:all`、`npm run typecheck:tests` 与受影响测试全量验收
