# 任务清单 — 治理项 P1 + P2 落地

- [x] T1 `scripts/check-skills.mjs` 加 workflow.md 索引校验；更新 `tests/check-skills.test.ts`
- [x] T2 新增 `.dsh/skills/technical-documentation/SKILL.md`，登记到 `docs/agents/workflow.md` §4
- [x] T3 `docs/agents/workflow.md`：权限边界、`.aiexclude` 不适用记录、RFC 2119 约定、pre-commit 启用说明
- [x] T4 `docs/contributing/doc-maintenance.md`：§7.4 删除/退场四问 + 改动方即 owner 口径
- [x] T5 `scripts/check-plans.mjs` 加 `--list`（活跃计划状态与 task 计数）+ 单测 + README 说明
- [x] T6 新增 `.githooks/pre-commit` 并设可执行位；用 `git hook run` 或等价方式验证
- [x] T7 `docs/index.md` 加状态口径；评估不做逐文档 owner 列
- [x] T8 跑相关单测、`typecheck:tests`、docs 守卫、`npm run check:all`；写 `walkthrough.md` 并提交
