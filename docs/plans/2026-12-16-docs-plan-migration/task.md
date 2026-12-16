# 任务清单 — 架构区计划类文档迁入 docs/plans

- [x] T1 迁移 P0 四件套：`p0-remediation-{plan,plan-review,ledger,phase1b-dispatch}.md` → `docs/plans/2026-12-05-p0-remediation/`
- [x] T2 迁移 `data-dirs-v3-migration-plan.md` → `docs/plans/2026-12-05-data-dirs-v3-migration/`
- [x] T3 迁移 `client-dependencies.md` → `docs/plans/2026-11-08-client-dependencies/`
- [x] T4 更新活跃文档与索引引用（architecture/README、client-ui-rules、docs/index、doc-quality、plans/README、迁移文档内部引用）
- [x] T5 更新脚本与测试引用：`scripts/repo-shape.mjs` 基线清空与提示、`tests/repo-shape-guards.test.ts`、`src/` / `tests/` 注释
- [x] T6 重生成 inventory；跑相关单测、`check-doc-paths`、`check-plans`、`npm run check:all`；写 `walkthrough.md` 并提交
