# 任务清单 — 计划工作流后续完善

- [x] T1 新增 `.dsh/skills/plan-writing/SKILL.md`（触发语 + 可执行步骤，规则指向 `docs/plans/README.md`）
- [x] T2 改造 `scripts/audit-agent-context.mjs` 自动发现 `.dsh/skills/*/SKILL.md`，并重生成 inventory
- [x] T3 增强 `scripts/check-plans.mjs`：walkthrough 状态行必填、完结态校验；补 `tests/check-plans.test.ts` 用例
- [x] T4 `docs/plans/_template/implementation_plan.md` 加「文档面」；`docs/plans/README.md` 同步 skill、状态机检、文档面
- [x] T5 `.github/actions/verify/action.yml` 加 Plan kit guard 步骤，同步 `ci.yml` 注释
- [x] T6 跑 typecheck、typecheck:tests、相关单测、`npm run check:all`，写 `walkthrough.md` 并提交
