# 计划工作流增加团队协作：team.md 与任务负责人/进度

**Goal:** 支持团队协作的计划：在计划目录新增 `team.md` 声明每名员工的 worktree 与工作范围；团队计划的 `task.md` 每条任务必须写明负责员工和可追踪进度，并纳入 `check-plans` 机检与模板/规则。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `docs/plans/_template/` 目前只有 `implementation_plan.md`、`task.md`、`walkthrough.md` 三件套，没有 `team.md`；现有计划目录没有任何 `team*.md` |
| 2 | `scripts/check-plans.mjs` 目前只校验目录命名、新计划必填件、文档面、task/walkthrough 状态与归档；不读取 `team.md`，也不解析 task 行的负责人/进度 |
| 3 | `docs/plans/README.md` 与 `.dsh/skills/plan-writing/SKILL.md` 目前只描述三件套，没有团队协作约定 |
| 4 | 计划规则是文档工作流的唯一出处；`plan-writing` skill 已被 AGENTS.md 点名按任务加载；`check-plans` 已挂在 `check:docs` → `check:all` 与 CI 共享阶梯 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增 `docs/plans/_template/team.md`，并在 `docs/plans/README.md` §2 增加「团队协作（`team.md`）」约定：仅在团队协作时存在；用 Markdown 表格声明 `员工` / `worktree` / `工作范围` 三列，至少一名成员且单元格非空 | 固定格式可机检，同时保留每个团队成员完整信息 |
| 2 | 团队计划的 `task.md` 每条任务行必须写明 `@<员工名>`（须在 `team.md` 中声明）与 `进度：…`（可写当前状态、commit 或证据路径）；非团队计划仍保持原普通清单格式 | 负责人与进度可追踪；不破坏现有非团队计划 |
| 3 | `scripts/check-plans.mjs` 新增 `parseTeamMembers` / `evaluateTeamPlan`：存在 `team.md` 时校验 team 表与 task 行（含历史计划同样校验）；`_template` 必填清单补 `team.md` | 机制兜底；历史计划没有 team.md 不受影响 |
| 4 | 同步 `.dsh/skills/plan-writing/SKILL.md` 与 `docs/agents/workflow.md` 的步骤，补单测（有效团队计划、坏 team 表、缺负责人、缺进度、未知负责人、checkPlans 集成） | 操作入口与规则同源，防漂移 |
| 5 | 重新生成 agent-context inventory（改了项目 skill 与 workflow 文档） | 守卫要求清单与磁盘一致 |

## 2 改动面

- 新增 `docs/plans/_template/team.md`。
- 修改 `docs/plans/README.md`、`docs/agents/workflow.md`、`.dsh/skills/plan-writing/SKILL.md`。
- 修改 `scripts/check-plans.mjs` 与 `tests/check-plans.test.ts`。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 文档面：`docs/plans/README.md`、`docs/agents/workflow.md`、`.dsh/skills/plan-writing/SKILL.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `_template/team.md` 存在且被 `check-plans` 模板检查纳入；README 写明 team.md 表格格式与 task.md 团队任务格式 |
| AC2 | `plan-writing` skill 与 workflow.md 步骤同步提到团队计划、team.md、负责人与进度 |
| AC3 | `check-plans` 对存在 team.md 的计划校验：缺表头/缺成员/空单元格/重复员工报错；task 缺 `@员工`、`@` 不在 team.md、缺 `进度：…` 报错；非团队计划不受影响 |
| AC4 | 单测覆盖上述有效/无效用例与 `checkPlans` 集成；`npm run check:all` 通过；真实仓库通过 |
| AC5 | inventory 重生成且 `--check` 通过；`walkthrough.md` 写清证据并提交 |

## 4 非目标

- 不要求所有计划都带 `team.md`，也不给历史计划补造 team 文件。
- 不解析/校验真实 git worktree 是否存在（只做文本声明与格式校验）。
- 不改现有任务勾选格式、状态汇总与归档规则。
