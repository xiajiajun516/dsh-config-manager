# 吸收 mattpocock/skills 五项工程纪律

**Goal:** 把 mattpocock/skills 中与本仓最契合的五项方法补进现有规则、模板、skill 与守卫：修 bug 反馈回路、两轴评审、agent 文档写作自检、TDD 测试反模式、任务阻塞与竖直切片，并补 PR 模板。

**依据：** 用户确认按上一轮评估实施前 5 项；来源方法为 `diagnosing-bugs`、`code-review`、`writing-for-agents`、`tdd`、`to-tickets` 与 `pr` 模板；适用规则指向 `AGENTS.md`、`docs/agents/workflow.md`、`docs/plans/README.md`。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `docs/agents/workflow.md` 的修 bug 小节目前只有「复现→读错误→查最近改动→根因确认再改」，没有 feedback loop、最小化、3–5 个可证伪假设、插桩清理与脱敏要求 |
| 2 | `docs/agents/workflow.md` §8 有评审上下文/分级/反馈/整分支复审，但没有 Standards/Spec 两轴与 Fowler 异味基线 |
| 3 | `.dsh/skills/repo-self-update/SKILL.md` 没有 agent 文档写作自检（pointer、信息层级、no-op、单源/不复述环境） |
| 4 | `.dsh/skills/plan-writing/SKILL.md` 步骤 6 完稿自审没有测试反模式（实现耦合 / 自证断言 / mock drift / 水平切片） |
| 5 | `docs/plans/_template/task.md` 尚无 `阻塞：` 字段与竖直切片说明；`check-plans` 团队任务只校验 `@员工`/`进度`/接口，不校验阻塞声明 |
| 6 | `.github/` 目前没有 PR 模板（只有 ISSUE_TEMPLATE 与 release 模板） |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 修 bug 小节写清「先建 tight red-capable 反馈回路 → 复现并最小化 → 3–5 个可证伪假设 → 一次改一个变量插桩（标签 `[DEBUG-...]`）→ 正确 seam 先写失败测试再修 → 重跑原回路 → 清理与脱敏」；hard bug/性能回归加载 `diagnosing-bugs`，普通 bug 用 `systematic-debugging` | 吸收 Matt 版诊断循环的可执行部分，补全现有根因门 |
| 2 | workflow §8 增加两轴评审：固定基准点（`git diff --merge-base` + commit 列表 + untracked），Standards（本仓规范 + 12 条 Fowler 异味 judgement call 基线）与 Spec（缺漏/部分/scope creep/实现错）分开报告不合并排名；并行评审用 DSH 的 `delegate_work` 映射 | 吸收 `code-review` 的独立性；不引入其 issue tracker setup 与 subagent 假设 |
| 3 | `repo-self-update` skill 增加「写作自检（writing-for-agents）」小节：context pointer 写触发条件/分支、context load vs cognitive load、信息层级/渐进披露、步骤有完成判据、leading words 与正面表述、删 no-op/重复/sediment、环境是事实源不复述；description 改成只写触发条件 | 让自更新时先按 agent 文档的写作规律收紧，减少 AGENTS/规则膨胀 |
| 4 | `plan-writing` 步骤 6 完稿自审补测试质量：先约定 seam、一次竖直切片；反模式四条（实现耦合 / 自证式断言 / mock drift / 水平切片）；宽重构用 expand–contract | 吸收 Matt `tdd` 的测试质量与切片规则，不改本仓 node:test 与零测试框架 |
| 5 | `_template/task.md` 与 `docs/plans/README.md` 增加 `阻塞：` 字段（`无` 或任务编号）和竖直切片/expand-contract 说明；`check-plans` 对带 `team.md` 的计划要求每个任务块有阻塞声明；新增 `.github/PULL_REQUEST_TEMPLATE.md`（Summary / Evidence / Spec-Plan / Merge Danger） | 吸收 `to-tickets` 的依赖边与 `pr` 模板；只对团队计划强制阻塞字段，普通计划可选 |
| 6 | 批处理不引入 Matt 的 issue tracker 初始化、`.scratch/`、subagent 调度、`wayfinder` 与 `GLOSSARY`/ADR 目录；`AGENTS.md` 仅在预算允许时把 `diagnosing-bugs` 加入 skill 行 | 保留本仓既有 `docs/plans`、issue 文件与团队 Bot 体系，避免第二套流程 |

## 2 改动面

- `docs/agents/workflow.md`：修 bug 小节、§8 两轴评审与异味基线。
- `.dsh/skills/repo-self-update/SKILL.md`：写作自检小节 + description 收紧。
- `.dsh/skills/plan-writing/SKILL.md`：步骤 6 自审补测试反模式与竖直切片。
- `docs/plans/_template/task.md`、`docs/plans/README.md`：`阻塞：` 字段与竖直切片说明。
- `scripts/check-plans.mjs`、`tests/check-plans.test.ts`：团队任务阻塞声明校验与单测。
- `.github/PULL_REQUEST_TEMPLATE.md`：PR 模板。
- `AGENTS.md`：如预算/行宽允许，在 skill 行补 `diagnosing-bugs`。
- 文档面：`docs/agents/workflow.md`、`docs/plans/README.md`、`docs/plans/_template/task.md`、`.dsh/skills/plan-writing/SKILL.md`、`.dsh/skills/repo-self-update/SKILL.md`、`AGENTS.md`（如改）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | workflow 修 bug 小节包含 tight red-capable 反馈回路、最小化复现、3–5 可证伪假设、一次一变量插桩/清理、脱敏，并点名 `diagnosing-bugs`；AGENTS 在预算允许时同步点名 |
| AC2 | workflow §8 包含 Standards/Spec 两轴、基准点与 diff/untracked/commit、12 条异味 judgement call 基线、仓库规则优先、两轴分开报告 |
| AC3 | `repo-self-update` skill 含 writing-for-agents 写作自检与触发式 description；`check-skills`/`check-prose` 通过 |
| AC4 | `plan-writing` 步骤 6 含测试反模式四条、seam/竖直切片与 expand–contract；`task.md` 模板与 README 含 `阻塞：` 与竖直切片说明 |
| AC5 | `check-plans` 对团队任务缺 `阻塞：` 报错；单测覆盖；`.github/PULL_REQUEST_TEMPLATE.md` 存在且含 Evidence/Merge Danger |
| AC6 | 相关单测、typecheck:tests、各文档守卫与 `npm run check:all` 通过（或如实记录外部阻塞）；inventory 重生成且一致；walkthrough 已写并提交 |

## 4 边界 / 风险

- 新增的文档段落较长时注意 `docs:lint` 与 `check-doc-paths`：英文异味名用行内代码或列表，不引入坏路径；`AGENTS.md` 行宽 ≤320 B、分号 ≤2、每节 ≤14 条。
- `check-plans` 团队任务新增 `阻塞：` 后需更新 `TEAM_TASKS_OK` 夹具和现有团队集成用例，避免破坏非团队计划。
- PR 模板不进 docs 校验面，但格式保持 kebab/标准 Markdown；不改变默认不 push/不自动开 PR 的规则。
- 不修改他人已提交的 issue 流程、`docs/agents/issue-tracker.md` 与 `triage-labels.md`。

## 5 非目标

- 不引入 Matt 的 `setup-matt-pocock-skills`、`wayfinder`、`implement-spec`、`subagent` 调度或 `.scratch/` 目录。
- 不新建 `GLOSSARY.md` 或 `docs/adr/`。
- 不改全量 `tdd` 流程为“重构只在评审阶段”。
