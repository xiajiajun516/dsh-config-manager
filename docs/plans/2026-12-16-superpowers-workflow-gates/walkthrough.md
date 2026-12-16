# Walkthrough — 吸收 Superpowers 执行纪律

> 状态：done

## 1 改动

- `AGENTS.md`「按任务加载项目 skill」加入 `systematic-debugging`（4 个 skill 用逗号分隔，无分号，满足预算与分号上限）。
- `docs/agents/workflow.md`：
  - 步骤 4 增加 worktree 隔离要求（先用 DSH 原生 `enter_worktree`，回退 `git worktree` 前确认目录已被 git 忽略，开工前跑基线或记录已知失败）；
  - 步骤 5 增加本轮真实证据口径；
  - 新增修 bug 根因门（`systematic-debugging`：复现、读完整错误、查最近改动与调用链，根因确认后再改，未确认不提交修复）；
  - 新增 §6 Ruling 记录与四类停止条件、§7 完成前证据规则、§8 团队协作与评审协议（评审上下文只给目标/需求或计划/`BASE_SHA`/`HEAD_SHA`，反馈分 Critical/Important/Minor，收到反馈先核实、不表演式认同、整分支复审）。
- `docs/plans/_template/walkthrough.md` 增加「决策 / 偏差（Ruling）」小节；`docs/plans/_template/team.md` 与 `docs/plans/README.md` 要求 worktree 写清路径或分支并给出示例。
- `.dsh/skills/plan-writing/SKILL.md` 步骤 7/8/9 同步根因门、Ruling、四类停止条件、本轮证据、团队评审。
- `scripts/check-plans.mjs` 的 `parseTeamMembers` 增加 worktree 必须含路径或分支说明（`/`、`\`、`branch`、`分支`）；`tests/check-plans.test.ts` 补无路径/分支的失败用例。
- `docs/audits/agent-context-inventory.generated.md` 按 HEAD + 本轮改动的 AGENTS/workflow/skill 重生成（109 文件，未带入共享工作区里其他会话未提交文件的字节）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划守卫单测 | `node --test tests/check-plans.test.ts` | PASS：20 tests / 20 pass / 0 fail |
| 测试类型检查 | `npm run typecheck:tests` | PASS，exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：`plans: 20 个计划目录（archive 0）；OK` |
| AGENTS 预算 | `node scripts/check-agents-budget.mjs` | PASS：`7609 B / 12288 B；条数 26 / 36；指针 30 条；OK` |
| 文档路径 | `node scripts/check-doc-paths.mjs` | PASS：missing=0、partition-unlisted=0 |
| prose 防复述 | `node scripts/check-prose-duplication.mjs` | PASS：扫 11 份 / 10 条规则 OK |
| 改动文档体例 | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc --no-globs docs/agents/workflow.md docs/plans/README.md docs/plans/_template/walkthrough.md docs/plans/_template/team.md "docs/plans/2026-12-16-superpowers-workflow-gates/*.md"` | PASS：6 files 0 issues |
| skill 守卫 | `node scripts/check-skills.mjs` | PASS：5 个项目 skill OK（工作区含其他会话已登记的 skill） |
| 全量 check:all | `npm run check:all` | `docs:lint`（161 文件 0 issues）、`check-doc-paths`、`check-plans`、`check-skills`、`check-doc-versions`、`check-agents-budget`、`check:prose` 全部 PASS；最后卡在 `audit-agent-context --check`：共享工作区有其他会话未提交的 docs/skill 改动，与本轮提交范围生成的 inventory 不一致 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | AGENTS 点名 `systematic-debugging` 且预算校验通过；workflow 有修 bug 根因门 |
| AC2 | PASS | workflow §7 与步骤 5 有本轮证据规则；`walkthrough.md` 模板含 Ruling 小节（`Ruling: <决定> — <原因> — <错了的代价>`） |
| AC3 | PASS | team 模板与 README 要求 worktree 路径或分支；`check-plans` 拒绝无路径/分支说明的 worktree 单元格，单测覆盖 |
| AC4 | PASS | workflow §6/§8 有 Ruling、四类停止条件、评审协议；`plan-writing` skill 步骤 7/8/9 同步 |
| AC5 | NOT VERIFIED | 相关单测、`typecheck:tests`、check-plans、预算、路径、prose、scoped lint、check-skills 均 PASS；inventory 按本轮提交范围重生成；但共享工作区里其他会话的未提交改动使 `npm run check:all` 在 `audit-agent-context --check` 一步失败 |

## 4 未验证 / 遗留

- 全量 `npm run check:all` 待共享工作区中其他会话的未提交改动落库或清理后重跑；本轮的 `docs:lint` 与其余文档守卫均已通过。
- 未跑全量 `npm test`；未 push 远端。
- Superpowers 的强制 `subagent` 调度、`.superpowers/sdd/` 工作区与固定合并/PR 菜单未引入；团队协作继续使用本仓 `team.md` + DSH `delegate_work`。
