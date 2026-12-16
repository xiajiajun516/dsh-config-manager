# 计划写作增强：依据、边界、接口与自审

**Goal:** 吸收 `writing-plans` 的可执行性优点到本仓计划工作流：给计划模板补依据与边界/风险，给任务补接口（Consumes / Produces）与 TDD 步骤指引，给 `plan-writing` 加写完自审清单，并由 `check-plans` 对团队计划强制接口声明。

**依据：** 用户确认吸收全局 `writing-plans` skill 的四项做法（计划自审、依据与边界/风险、任务接口、TDD 步骤与任务粒度）；适用规则指向 `docs/plans/README.md`、`docs/agents/workflow.md` 与 `AGENTS.md`，不复述约束正文。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | 全局 `writing-plans` 的优点是：每个任务有 Consumes/Produces 接口、步骤级 TDD 循环、写完自审（spec 覆盖 / 步骤歧义 / 类型一致 / 边界测试 / 篇幅比例）、任务右尺寸与多子系统拆分；默认路径与单文件形态不适用于本仓 |
| 2 | 本仓 `_template/implementation_plan.md` 目前只有 Goal / 事实 / 决策 / 改动面 / AC / 非目标；`_template/task.md` 只有最小勾选清单；`plan-writing` 没有「写完计划自审」步骤 |
| 3 | `scripts/check-plans.mjs` 当前对团队计划已校验 `team.md` 成员表与 task 的 `@员工` / `进度：…`，但不检查任务接口声明 |
| 4 | 计划规则唯一出处为 `docs/plans/README.md`，`plan-writing` skill 与 `check-plans` 都挂在 AGENTS 路由和 `check:all` 上 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `_template/implementation_plan.md` 加 `**依据：**` 头部行与 `## 4 边界 / 风险` 小节，原非目标顺延为 `## 5` | 依据链接需求/spec 与适用规则（不复制约束）；边界/风险要求把隐含输入补成 task 里的测试或验证 |
| 2 | `docs/plans/README.md` 增加「任务粒度与接口」约定：一个任务 = 最小可独立测试、值得单独评审的交付单元；多任务/团队计划每个任务下缩进写 `接口：Consumes …；Produces …`，TDD 小步写成 `步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交` 文本行（不另起勾选项）；团队计划接口必填 | 让实现者不需猜接口与顺序，同时不破坏现有 `task.md` 平铺勾选计数与团队负责人/进度校验 |
| 3 | `scripts/check-plans.mjs` 的团队计划校验增加接口检查：每个团队任务块必须有缩进的 `接口：` 行且同时含 Consumes 与 Produces | 机制兜底；非团队计划不强制 |
| 4 | `plan-writing` skill 增加「写完计划先自审」步骤（AC 覆盖、事实/依据、步骤无歧义、接口/命名一致、边界风险有验证、篇幅比例、团队任务三要素），并更新模板/任务步骤说明 | 把可执行性检查放到写计划的人手里，不派子 agent，避免后续返工 |
| 5 | 单/多子系统：大需求跨独立子系统时拆成多个计划目录，每个计划独立可交付 | 对齐全局 skill 的 Scope Check，避免一个计划目录混多个独立交付 |
| 6 | 不引入全局 skill 的默认路径、单文件形态、宣告话术与强制子技能；约束用链接不复述 | 保持本仓既有守卫与单一来源 |

## 2 改动面

- `docs/plans/_template/implementation_plan.md`：加依据行、边界 / 风险小节。
- `docs/plans/_template/task.md`：补任务粒度、接口、TDD 步骤的格式说明。
- `docs/plans/README.md`：补任务粒度与接口约定、模型小步与自审口径、团队计划接口必填的校验说明。
- `.dsh/skills/plan-writing/SKILL.md`：更新步骤（依据/边界、接口/步骤、自审）与输出格式。
- `scripts/check-plans.mjs`、`tests/check-plans.test.ts`：团队任务块接口强制校验与单测。
- 文档面：`docs/plans/README.md`、`.dsh/skills/plan-writing/SKILL.md`、`docs/plans/_template/implementation_plan.md`、`docs/plans/_template/task.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `_template/implementation_plan.md` 含 `依据` 行与 `边界 / 风险` 小节；`_template/task.md` 含任务粒度、接口与 TDD 步骤的格式说明 |
| AC2 | `docs/plans/README.md` 写明任务右尺寸、多子系统拆分、接口（Consumes / Produces）与 TDD 步骤写法（步骤为文本行，不另起勾选项） |
| AC3 | `plan-writing` skill 含「写完计划先自审」步骤与清单，步骤覆盖依据、接口、边界风险、篇幅比例与团队任务 |
| AC4 | `check-plans` 对带 `team.md` 的计划校验每个任务块有 `接口：` 行且同时写 Consumes 与 Produces；缺接口或只写一半报错；非团队计划不受影响；单测覆盖 |
| AC5 | `check-plans`、`check-all`、相关单测与 `typecheck:tests` 通过；inventory 重生成且一致；`walkthrough.md` 记录证据并提交 |

## 4 边界 / 风险

- 团队任务行与续行之间不能有空行：接口校验按「任务行 + 紧随的缩进行」收集块；空行会截断块并报缺接口（README 写明）。
- 步骤行不用 `- [ ]` 勾选（否则会被任务计数和团队负责人/进度校验当成独立任务）；只在任务行保留勾选框。
- 对纯文档/配置任务，TDD 的「失败测试→通过」改为「先确认缺口/基线检查→修改→复验」，README 说明，不强制所有任务写测试代码。
- 不实现全局 skill 的 `Subagent-driven / Native` 执行方式选择与强制子技能；本仓由用户确认计划和团队分工执行。

## 5 非目标

- 不改写现有计划（含历史计划）的 task.md 结构。
- 不引入 `writing-plans` 的路径、head 宣告句、spec 约束逐字复制或强制子技能流程。
- 不校验真实 git worktree/分支存在性，不改 `team.md` 已有的成员表与 `@员工` / `进度：…` 规则。
