# 任务清单 — 提高 workflow 遵守率

- [x] T1 `AGENTS.md` 新增按任务加载项目 skill 的一条规则（点名 3 个 skill 并指向 workflow.md）
- [x] T2 `.github/actions/verify/action.yml` 补 `check:shape`、`check:prose`、`audit-agent-context --check`、`check:css`、`check:layout` 五步并同步注释/description
- [x] T3 `.github/workflows/ci.yml` 同步阶梯注释
- [x] T4 重生成 agent-context inventory，验证 `--check`
- [x] T5 跑 check-agents-budget / check-plans / check-skills / check-prose / check-doc-paths / check-doc-versions / `npm run check:all`，写 `walkthrough.md` 并提交
