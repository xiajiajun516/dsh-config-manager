# 任务清单 — 计划工作流增加团队协作

- [x] T1 新增 `docs/plans/_template/team.md`（员工 / worktree / 工作范围 表格模板）
- [x] T2 `scripts/check-plans.mjs`：解析并校验 `team.md`，校验团队计划 task 行的 `@员工` 与 `进度：…`；`_template` 必填加 `team.md`
- [x] T3 `tests/check-plans.test.ts`：补团队计划有效/无效用例与 `checkPlans` 集成测试
- [x] T4 同步 `docs/plans/README.md`、`docs/agents/workflow.md`、`.dsh/skills/plan-writing/SKILL.md`
- [x] T5 重生成 inventory；跑相关单测、`check-plans`、`npm run check:all`；写 `walkthrough.md` 并提交
