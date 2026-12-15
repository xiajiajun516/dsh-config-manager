# 任务清单 — 计划工作流最小闭环

- [x] T1 新增 `docs/plans/README.md`（触发门槛、目录命名、三件套、生命周期、迁移映射、校验说明）
- [x] T2 新增 `docs/plans/_template/implementation_plan.md`、`task.md`、`walkthrough.md`
- [x] T3 迁移历史计划：三个目录的 `plan.md`/`tasks.md`/`verify.md` → `implementation_plan.md`/`task.md`/`walkthrough.md`；`2026-12-11-overnight/report.md` → `walkthrough.md`；平铺同步计划 → 同名目录 `implementation_plan.md`
- [x] T4 更新仓内全部旧路径引用（计划正文、`audit/` 注释、`docs/evidence/`、`src/sync/v2/contracts.ts`）
- [x] T5 新增 `scripts/check-plans.mjs` 与 `tests/check-plans.test.ts`，接入 `package.json` 的 `check:docs`
- [x] T6 `AGENTS.md` 加「先复述再写计划」一条，并同步 `docs/index.md`、`docs/contributing/doc-maintenance.md`
- [x] T7 跑 `npm run typecheck`、`node --test tests/check-plans.test.ts`、`npm run check:all`，写 `walkthrough.md`
