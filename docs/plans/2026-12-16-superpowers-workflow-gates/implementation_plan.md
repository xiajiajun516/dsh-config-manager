# 吸收 Superpowers 执行纪律：根因、证据、worktree、Ruling 与评审

**Goal:** 落地上一轮推荐的 5 项 Superpowers 方法：修 bug 根因门、完成前证据规则、团队 worktree 路径/分支与隔离基线、执行偏差 Ruling 与停止条件、团队评审协议。

**依据：** 用户选定吸收 `systematic-debugging`、`verification-before-completion`、`using-git-worktrees`、`executing-plans` 的 ruling/停止条件、`requesting-code-review` / `receiving-code-review` 的方法原则；适用规则指向 `AGENTS.md`、`docs/agents/workflow.md`、`docs/plans/README.md`，不复制 Superpowers 全文与工具假设。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `AGENTS.md`「按任务加载项目 skill」目前点名 `plan-writing`、`repo-self-update`、`technical-documentation`，没有修 bug 的 `systematic-debugging` |
| 2 | `docs/agents/workflow.md` 步骤 4/5 只笼统写 worktree/TDD 与验证，没有根因门、本轮鲜证据、Ruling、四类停止条件、评审协议 |
| 3 | `docs/plans/_template/team.md` 与 `docs/plans/README.md` 要求 worktree 但未强制「路径或分支」；`parseTeamMembers` 只检查非空 |
| 4 | `docs/plans/_template/walkthrough.md` 没有 Ruling / 偏差记录小节；`plan-writing` skill 未提 Ruling、停止条件与评审反馈规则 |
| 5 | Superpowers 的 `subagent` 调度、`.superpowers/sdd/` 目录和固定三选一收尾菜单与本仓 DSH 团队 Bot + `docs/plans/` 体系不兼容，本方案只吸收方法原则 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `AGENTS.md` skill 加载规则加入 `systematic-debugging`；`workflow.md` 加修 bug 根因门（复现 / 读完整错误 / 查最近改动 / 根因确认前不提交修复） | 修 bug 先加载调试 skill，硬边界在每会话必读文件 |
| 2 | `workflow.md` 新增「完成前的证据规则」：本轮运行命令、读完整输出 / 退出码 / 失败数；部分检查只报部分验证；团队任务以 diff 与输出为准 | 对齐 `verification-before-completion`，配合既有 PASS/FAIL/NOT VERIFIED |
| 3 | 团队 worktree 要求写清路径或分支：模板、README、`parseTeamMembers` 校验同步；`workflow.md` 补「先检测隔离 → 优先 DSH 原生 worktree 工具 → 回退 git worktree 前确认 ignored → 开工前基线（或记录已知失败）」 | 对齐 `using-git-worktrees`，并复用本仓已启用的 worktree/team.md 机制 |
| 4 | `workflow.md` 新增 Ruling 规则（偏差写进 `walkthrough.md`：`Ruling: <决定> — <原因> — <错了的代价>`）与四类停止条件；`walkthrough.md` 模板加「决策 / 偏差」小节；`plan-writing` skill 同步 | 对齐 `executing-plans` 的 Rulings, not stalls 与四个停止条件；不引入 `.superpowers/sdd/` 目录 |
| 5 | `workflow.md` 新增团队评审协议：评审者只拿目标 + 需求/计划 + `BASE_SHA`/`HEAD_SHA`，不传整段会话；发现分 Critical / Important / Minor；收到反馈先核实、不表演式认同、按阻塞→简单→复杂处理；完成后整分支复审 | 对齐 `requesting-code-review` / `receiving-code-review`，映射到 DSH 的 `delegate_work` 与 `team.md` |
| 6 | 不复制 Superpowers 的 `using-superpowers` 强制调用话术、`subagent-driven-development` 调度与 `.superpowers/sdd`、`finishing-a-development-branch` 固定菜单 | 与 AGENTS 先确认优先、DSH 团队 Bot 流程和本仓“不 push 除非明确指定”等规则冲突 |

## 2 改动面

- `AGENTS.md`：skill 加载规则加入 `systematic-debugging`（不超预算/分号上限）。
- `docs/agents/workflow.md`：步骤 4/5、修 bug 根因门、§6 执行决定与停止条件、§7 完成前证据规则、§8 团队协作与评审协议。
- `docs/plans/_template/walkthrough.md`：加「决策 / 偏差（Ruling）」小节。
- `docs/plans/_template/team.md` 与 `docs/plans/README.md`：worktree 写清路径 / 分支的要求与示例。
- `.dsh/skills/plan-writing/SKILL.md`：步骤同步 bug 调试、Ruling、停止条件、证据与评审。
- `scripts/check-plans.mjs` + `tests/check-plans.test.ts`：`parseTeamMembers` 校验 worktree 含路径或分支说明；补单测。
- 文档面：`AGENTS.md`、`docs/agents/workflow.md`、`docs/plans/README.md`、`docs/plans/_template/walkthrough.md`、`docs/plans/_template/team.md`、`.dsh/skills/plan-writing/SKILL.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `AGENTS.md` 点名 `systematic-debugging` 且预算/分号/行宽校验通过；`workflow.md` 有修 bug 根因门 |
| AC2 | `workflow.md` 有完成前证据规则（本轮命令、输出、退出码、失败数；部分验证口径）且 `walkthrough.md` 模板含 Ruling 小节 |
| AC3 | team.md 模板与 README 要求 worktree 写清路径或分支；`check-plans` 拒绝无路径/分支说明的 worktree 单元格，单测覆盖 |
| AC4 | `workflow.md` 有 Ruling 规则、四类停止条件、团队评审协议；`plan-writing` skill 同步这些步骤 |
| AC5 | 相关单测、`typecheck:tests`、`check-plans`、`check-agents-budget`、`check-prose`、`check-doc-paths` 通过；inventory 重生成且一致；全量检查结果如实写进 `walkthrough.md` |

## 4 边界 / 风险

- 共享工作区里有其他会话的未提交改动（`.github/`、`docs/agents/issue-tracker.md` 等）；本轮只暂存自己的文件；inventory 基于 HEAD + 本轮改动生成，避免带入他人未提交字节。
- `AGENTS.md` 每节 14 条上限与单行 320 B/分号上限：合并到现有 skill 规则行时若无分号且不超字节可保留一条，否则拆条；以 `check-agents-budget` 为准。
- Superpowers 的强制 `subagent`、`.superpowers/sdd/`、固定 PR 菜单不引入；团队评审按 DSH `delegate_work` + `team.md`。
- 不强制所有 bug 都必须新建计划目录；根因门与证据规则对单文件小修同样适用。

## 5 非目标

- 不修改 `docs/plans/README.md` 之外的项目 skill 清单；不新增项目 skill。
- 不改全局 `~/.dsh` 下的 Superpowers skill。
- 不实现自动 worktree 创建或自动派单脚本。
