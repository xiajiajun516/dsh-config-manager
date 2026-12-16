# Walkthrough — 收敛 skill 与规则落点

> 状态：done

## 1 改动

- `docs/agents/workflow.md`：§1 计划与隔离步骤改为指向 `plan-writing`；修 bug 块只保留本仓附加规则与全局 skill 指针；§3 description 改为只写触发条件；§4 登记 `team-review`；§6 的 Ruling 格式与四类停止条件、§8 的评审协议细节改为规则 + 指针。
- `docs/plans/README.md`：§3 实施与收尾改为指针 + 状态规则；§5 由 11 条字段校验复述收敛为 2 条机制指针（脚本与单测）。
- `.dsh/skills/plan-writing/SKILL.md`：description 只写触发条件；任务字段与证据规则改为指针；补入 worktree 隔离与基线步骤；成为 Ruling 格式、四类停止条件的唯一出处；保留完稿自审与测试反模式。
- `.dsh/skills/repo-self-update/SKILL.md`：落点、写法与自检命令改为指向 workflow §2–§3。
- `.dsh/skills/team-review/SKILL.md`：新建，承载评审上下文、Standards/Spec 两轴与异味基线、反馈分级处理与整分支复审；已在 workflow §4 与 `AGENTS.md` 登记指针。
- `docs/audits/agent-context-inventory.generated.md`：重生成，111 个文件。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划 / skill / 预算 / 路径 / 复述守卫 | `node scripts/check-plans.mjs; node scripts/check-skills.mjs; node scripts/check-agents-budget.mjs; node scripts/check-doc-paths.mjs; node scripts/check-prose-duplication.mjs` | PASS：plans 22 OK；skills 6 OK；AGENTS 7690 B / 12288 B、26/36 条；doc-paths missing=0；prose 12 份 OK |
| 改动文档 markdownlint | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc AGENTS.md docs/agents/workflow.md docs/plans/README.md .dsh/skills/plan-writing/SKILL.md .dsh/skills/repo-self-update/SKILL.md .dsh/skills/team-review/SKILL.md "docs/plans/2026-12-16-skill-rule-consolidation/*.md"` | PASS：171 files，0 issues |
| agent-context 清单 | `node scripts/audit-agent-context.mjs; node scripts/audit-agent-context.mjs --check` | PASS：111 文件，一致 |
| 全量质量门 | `npm run check:all` | exit 0：docs:lint 168 files 0 issues、check-plans 22、check-skills 6、audit 111、typecheck 均通过 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `git diff`：workflow §1 修 bug 由四步缩为 1 条附加规则；§6 两行指向 `plan-writing`；§8 只留分工与评审门规则 |
| AC2 | PASS | `.dsh/skills/team-review/SKILL.md` 含完整评审步骤；workflow §4 与 `AGENTS.md` 已登记；`check-skills` 6 个 skill OK |
| AC3 | PASS | README §5 不再逐条复述校验字段，只指向 `check-plans` 与 `tests/check-plans.test.ts`；plans 22 OK |
| AC4 | PASS | `npm run check:all` exit 0；inventory 111 文件一致；`check-agents-budget` 7690 B OK |

## 4 决策 / 偏差（Ruling）

- 无

## 5 未验证 / 遗留

- 未跑全量 `npm test`：本轮只改规则、skill 与计划文档，不涉及源码；`check:all` 含 typecheck 但不含单测。
- 未 push，未触发远端 CI。
- 历史计划 `docs/plans/2026-12-16-mattpocock-absorption/` 仍按当时的 workflow §8 描述，属于历史记录，按非目标不改写。
