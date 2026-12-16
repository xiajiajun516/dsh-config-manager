---
name: plan-writing
description: 在 dsh-config-manager 里开工写计划、拆任务、实施收尾或写验收结论时使用。覆盖先复述确认、docs/plans/<日期>-<slug>/ 三件套 implementation_plan.md / task.md / walkthrough.md、团队协作 team.md（worktree / 工作范围）与 task 的 @员工及进度、状态行与 check-plans 自检。
---

# 写计划（plan-writing）

规则的唯一出处是 `docs/plans/README.md`，本 skill 只给操作步骤。非平凡改动（跨文件、行为变化、有取舍或不确定项）开工前走这套；单文件小修可跳过。

## 何时使用

- 用户要求实现一个功能或修复，涉及多文件、行为变化或方案取舍。
- 用户说「写计划」「先出方案」「开始做」。
- 计划做到一半要收尾、写验收结论或判定未验证项。

## 步骤

1. **复述并确认**：用 3–5 句复述范围、口径、改动点与不做什么，等用户确认后再动代码。
2. **先查事实**：只读相关代码与文档，把「已核实事实」写进计划，带文件、符号或命令证据；不确定的标「待确认」。
3. **建计划目录**：`docs/plans/<YYYY-MM-DD>-<slug>/`（日期取开工日，slug 小写短横线），从 `docs/plans/_template/` 复制三件套；团队协作的计划另复制 `team.md`，为每名员工声明 worktree 与工作范围。
4. **填 implementation_plan.md**：目标、非目标、已核实事实、决策与理由、改动面、文档面（点名的活文档用反引号写 `.md` 路径，没有就写「无」）、AC 验收表。
5. **填 task.md**：拆成可验证的任务，每条带精确路径与验证条件，用 `[ ]` / `[/]` / `[x]`；团队计划每条任务行还必须写 `@员工`（须在 `team.md` 中）与 `进度：…`。
6. **实施**：计划确认后按 task 推进，完成一项勾一项；发现事实或范围变化回写计划，不闷头改。
7. **收尾**：按 `AGENTS.md`「验证顺序」跑验证，改动后 `npm run check:all` 须 0 违规；写 `walkthrough.md`：改动、真实命令输出、AC 逐条判 PASS / FAIL / NOT VERIFIED、未验证原因与遗留；状态行写 `> 状态：done`（或 `stalled` / `abandoned`）。
8. **自检**：跑 `node scripts/check-plans.mjs` 与 `node scripts/check-doc-paths.mjs`；需要同步的活文档按 `docs/contributing/doc-maintenance.md` 同轮更新。
9. **归档**（可选）：需要归档时把整个计划目录移入 `docs/plans/archive/<同名目录>/`，在文件顶部加 `> 归档于 <YYYY-MM-DD>；状态：<done|stalled|abandoned>`，不改正文。

## 输出格式

- **开工**：给出计划目录路径 + 一屏方案摘要（目标、改动面、AC），等用户确认。
- **收尾**：给出 `walkthrough.md` 路径 + PASS / FAIL / NOT VERIFIED 逐项结论，不只说「做完了」。
