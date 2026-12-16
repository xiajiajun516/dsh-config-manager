---
name: plan-writing
description: 在 dsh-config-manager 里开工写计划、拆任务、实施收尾或写验收结论时使用。覆盖先复述确认、docs/plans/<日期>-<slug>/ 三件套 implementation_plan.md / task.md / walkthrough.md、团队协作 team.md（worktree / 工作范围）、任务接口与 TDD 步骤、完稿自审、状态行与 check-plans 自检。
---

# 写计划（plan-writing）

规则的唯一出处是 `docs/plans/README.md`，本 skill 只给操作步骤。非平凡改动（跨文件、行为变化、有取舍或不确定项）开工前走这套；单文件小修可跳过。

## 何时使用

- 用户要求实现一个功能或修复，涉及多文件、行为变化或方案取舍。
- 用户说「写计划」「先出方案」「开始做」。
- 计划做到一半要收尾、写验收结论或判定未验证项。

## 步骤

1. **复述并确认**：用 3–5 句复述范围、口径、改动点与不做什么，等用户确认后再动代码。
2. **先查事实与依据**：只读相关代码与文档，写清需求 / spec 来源与适用的 `AGENTS.md` / 域规则（用指针，不复述）；把已核实事实写进计划，带文件、符号或命令证据，不确定的标「待确认」。
3. **建计划目录**：`docs/plans/<YYYY-MM-DD>-<slug>/`（日期取开工日，slug 小写短横线），从 `docs/plans/_template/` 复制三件套；团队协作的计划另复制 `team.md`，为每名员工声明 worktree 与工作范围。
4. **填 implementation_plan.md**：目标、依据、非目标、已核实事实、决策与理由、改动面、文档面（点名的活文档用反引号写 `.md` 路径，没有就写「无」）、AC 验收表、边界 / 风险（规格隐含但未明说的输入 / 失败模式，挂到 task 的测试或验证）。跨独立子系统的大需求拆成多个计划目录。
5. **填 task.md**：一个任务 = 最小可独立测试、值得单独评审的交付单元（配置 / 脚手架 / 文档并入对应交付任务）；每条带精确路径与验证条件，用 `[ ]` / `[/]` / `[x]`。多任务 / 团队计划在任务行下缩进写 `接口：Consumes …；Produces …` 与 `步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交`（纯文档 / 配置任务用 `基线检查 → 修改 → 复验`）；步骤是文本行，不另起勾选项。团队计划任务行还须写 `@员工`（在 `team.md` 中）与 `进度：…`，接口必填。
6. **完稿自审**（自己核对，不派子 agent）：AC 是否都有任务覆盖；依据 / 事实是否有证据；步骤是否无歧义（无 TBD / 模糊句）；接口、命名、类型前后是否一致；边界 / 风险是否都有测试或验证；篇幅是否克制（不写实现誊写）；团队任务是否都有负责人 / 进度 / 接口。发现问题当轮改完。
7. **实施**：计划确认后按 task 推进，完成一项勾一项；修 bug 先加载 `systematic-debugging` 确认根因再改；计划偏差写成 `Ruling: <决定> — <原因> — <错了的代价>` 记入 `walkthrough.md`；只有不可逆 / 安全敏感 / 对外副作用（合并、推送、发布）/ 计划彻底不可行四类情况停下问用户；发现事实或范围变化回写计划。
8. **收尾**：按 `AGENTS.md`「验证顺序」跑验证，改动后 `npm run check:all` 须 0 违规；写 `walkthrough.md`：改动、真实命令输出、AC 逐条判 PASS / FAIL / NOT VERIFIED、未验证原因与遗留；宣称完成前必须引用本轮真实命令输出、退出码与失败数，只跑子集只能报部分验证，不得用上一轮结果替代；状态行写 `> 状态：done`（或 `stalled` / `abandoned`）。
9. **自检**：跑 `node scripts/check-plans.mjs` 与 `node scripts/check-doc-paths.mjs`；需要同步的活文档按 `docs/contributing/doc-maintenance.md` 同轮更新；团队评审按 `docs/agents/workflow.md` §8（评审者只拿目标、需求或计划路径与 `BASE_SHA` / `HEAD_SHA`，反馈分 Critical / Important / Minor；收到反馈先核实再实现，不表演式认同）。
10. **归档**（可选）：需要归档时把整个计划目录移入 `docs/plans/archive/<同名目录>/`，在文件顶部加 `> 归档于 <YYYY-MM-DD>；状态：<done|stalled|abandoned>`，不改正文。

## 输出格式

- **开工**：给出计划目录路径 + 一屏方案摘要（目标、依据、改动面、AC）+ 自审结论，等用户确认；团队计划附 `team.md` 分工。
- **收尾**：给出 `walkthrough.md` 路径 + PASS / FAIL / NOT VERIFIED 逐项结论，不只说「做完了」。
