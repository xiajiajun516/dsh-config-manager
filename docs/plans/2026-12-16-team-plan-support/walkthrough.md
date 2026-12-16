# Walkthrough — 计划工作流增加团队协作

> 状态：done

## 1 改动

- 新增 `docs/plans/_template/team.md`：团队协作计划模板，用 Markdown 表格声明每名员工的 `员工` / `worktree` / `工作范围`。
- `docs/plans/README.md` §2 新增「团队协作（`team.md`）」约定：仅团队计划需要 `team.md`；`task.md` 每条任务行须写 `@<员工名>`（在 `team.md` 中）与 `进度：…`（当前状态 / commit / 证据路径）；§5 补对应校验说明。
- `docs/agents/workflow.md` 步骤 3 与项目 skill `.dsh/skills/plan-writing/SKILL.md` 同步团队计划、`team.md` 与任务负责人/进度要求。
- `scripts/check-plans.mjs` 新增 `TEAM_FILE`、`parseTeamMembers`、`evaluateTeamPlan`：
  - 带 `team.md` 的计划（历史计划也校验，但无 `team.md` 的历史计划不受影响）必须有含「员工 / worktree / 工作范围」表头、至少一名成员、每格非空且不重名的成员表；
  - `task.md` 每条勾选任务行必须有 `@员工` 且该员工在 `team.md` 中，必须有非空的 `进度：…`；
  - `_template/` 必填清单加入 `team.md` 模板。
- `tests/check-plans.test.ts` 增加有效团队计划、坏 team 表（缺表头 / 缺成员 / 空 worktree / 重复员工）、task 缺负责人 / 缺进度 / 未知员工、以及 `checkPlans` 读取 `team.md` 的集成用例。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`（109 文件）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划守卫单测 | `node --test tests/check-plans.test.ts` | PASS：19 tests / 19 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 17 个计划目录（archive 0）；OK` |
| 文档路径 | `node scripts/check-doc-paths.mjs` | PASS：missing=0、partition-unlisted=0 |
| skill / prose | `node scripts/check-skills.mjs`、`node scripts/check-prose-duplication.mjs` | PASS：4 个 skill OK；prose OK |
| 改动文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs docs/plans/README.md docs/agents/workflow.md docs/plans/_template/team.md "docs/plans/2026-12-16-team-plan-support/*.md"` | PASS：5 files 0 issues |
| 全量门 | `npm run check:all` | PASS，exit 0（含 agent-context inventory `--check`） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `_template/team.md` 已建且模板检查要求含 `team.md`；README 写了 `team.md` 表格与 `task.md` 团队任务格式 |
| AC2 | PASS | `workflow.md` 与 `plan-writing` skill 已同步团队计划、`team.md`、负责人与进度要求 |
| AC3 | PASS | 单测覆盖缺表头/缺成员/空单元格/重复员工、缺 `@员工`/未知员工/缺 `进度：…`；非团队计划未受影响（原有用例仍通过） |
| AC4 | PASS | 19 条单测、`typecheck:tests`、`check-plans` 与 `check:all` 全部通过；真实仓库通过 |
| AC5 | PASS | inventory 109 文件一致（`check:all` 内 `--check` 通过）；walkthrough 已写并提交 |

## 4 未验证 / 遗留

- 只做 `team.md` 的文本声明与格式校验，不检查真实 git worktree / 分支是否存在。
- 未给历史计划补造 `team.md`；未跑全量 `npm test`；未 push 远端。
