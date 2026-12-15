# 任务清单 — 补齐工作流文档与自更新 skill 机制

- [x] T1 新增 `docs/agents/workflow.md`（六步流程、自更新协议、skill 维护规则、当前 skill 表）
- [x] T2 新增 `.dsh/skills/repo-self-update/SKILL.md`
- [x] T3 新增 `scripts/check-skills.mjs` 与 `tests/check-skills.test.ts`，接入 `package.json` 与 CI 共享 action
- [x] T4 同步 `AGENTS.md` 路由表、`docs/agents/README.md`、`docs/index.md`、`docs/contributing/doc-maintenance.md`、`docs/plans/README.md`
- [x] T5 重生成 agent-context 清单；跑相关单测、`typecheck:tests`、`check-plans`、`check-skills`、`npm run check:all`；写 `walkthrough.md` 并提交
