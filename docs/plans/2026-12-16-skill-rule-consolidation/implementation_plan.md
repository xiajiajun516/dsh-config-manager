# 收敛 skill 与规则落点（implementation plan）

**Goal:** 消除 workflow、计划规则、skill 之间的重复表述，让操作步骤只在 skill、规则只在规则文件、校验只在脚本与模板。

**依据：** 用户要求对「为什么不断给各文件加描述而不是加 skill」做一次收敛；适用规则见 `AGENTS.md`（机制优先、同一事实只写一处）与 `docs/plans/README.md`。

## 0 已核实事实

- `docs/agents/workflow.md` §1 的修 bug 四步与全局 skill `diagnosing-bugs` / `systematic-debugging` 重复；§6 的 Ruling 格式与停止条件、§8 的评审协议与 `.dsh/skills/plan-writing/SKILL.md` 第 7、9 步重复。
- `docs/plans/README.md` §5 将 `scripts/check-plans.mjs` 的团队字段校验逐条复述，与 §2、模板和单测三处并存。
- `.dsh/skills/repo-self-update/SKILL.md` 的落点表、skill 写法与自检命令与 `docs/agents/workflow.md` §2–§3 重复。
- 工作区在 `34542f0c` 干净；当前 5 个项目 skill；`check-skills` 要求每个 skill 登记在 workflow §4。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新建 `team-review` 项目 skill 承载两轴评审、反馈处理与整分支复审 | 这是多步骤判断流程，且独立于写计划；放在 skill 里符合按需加载 |
| 2 | workflow §6 只留 Ruling / 停止条件的「必须记录」规则并指向 `plan-writing` | 格式与四类停止条件只在 skill 写一次 |
| 3 | workflow §1 修 bug 只留本仓附加规则并指向全局 skill | 复现、假设、反馈回路属于全局 skill 的步骤，不再抄一遍 |
| 4 | README §5 只指向脚本与单测，不复述校验字段 | 机制已钉住的结论不写回文档 |
| 5 | `plan-writing` / `repo-self-update` 的重复段落改为指针，操作细节留在 skill | 避免规则文件与 skill 双份维护 |

## 2 改动面

- `docs/agents/workflow.md`：§1 修 bug 块、§3 description 口径、§4 登记新 skill、§6 与 §8 改为规则 + 指针。
- `docs/plans/README.md`：§3 生命周期改为指针 + 状态规则；§5 校验改为机制指针。
- `.dsh/skills/plan-writing/SKILL.md`：description 只写触发条件；字段规则与证据规则改为指针；补入隔离实施步骤；承接 Ruling / 停止条件的唯一出处。
- `.dsh/skills/repo-self-update/SKILL.md`：落点、写法、自检改为指向 workflow §2–§3。
- `.dsh/skills/team-review/SKILL.md`：新建，承载两轴评审与反馈处理步骤。
- `AGENTS.md`：skill 加载行补 `team-review`。
- 文档面：`AGENTS.md`、`docs/agents/workflow.md`、`docs/plans/README.md`、`.dsh/skills/plan-writing/SKILL.md`、`.dsh/skills/repo-self-update/SKILL.md`、`.dsh/skills/team-review/SKILL.md`、`docs/audits/agent-context-inventory.generated.md`

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | workflow 不再复述全局调试步骤、Ruling 格式、停止条件与评审细节，只保留规则和指针 |
| AC2 | 评审协议只在 `team-review` skill 完整出现；workflow §4 登记且 `check-skills` 通过 |
| AC3 | README §5 不再逐条复述 `check-plans` 字段；`check-plans` 通过 |
| AC4 | `npm run check:all` 0 违规，agent-context 清单一致，`check-agents-budget` 通过 |

## 4 边界 / 风险

- 收敛时不能丢失已有约束：worktree 检测与基线、Ruling 停止条件、证据规则、两轴异味基线必须仍在某一处有完整说明。
- 其他文件（模板、CI、计划历史）可能引用被删句子的关键词；收尾需要跑 `check-doc-paths` 与 grep 复核。
- 新 skill 需要登记到 `docs/agents/workflow.md` §4，否则 `check-skills` 与 inventory 会失败。

## 5 非目标

- 不新增全局 skill 副本，不改 `docs/architecture/*`、脚本守卫逻辑或模板结构。
- 不处理历史计划文档中的重复表述。
