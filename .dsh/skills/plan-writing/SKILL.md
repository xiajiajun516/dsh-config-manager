---
name: plan-writing
description: 在 dsh-config-manager 里要写实施计划、拆任务、实施收尾或写验收结论时使用。
---

# 写计划（plan-writing）

规则出处是 `docs/plans/README.md`，开发流程出处是 `docs/agents/workflow.md`；本 skill 只给操作步骤。非平凡改动（跨文件、行为变化、有取舍或不确定项）开工前走这套；单文件小修可跳过。

## 何时使用

- 用户要求实现一个功能或修复，涉及多文件、行为变化或方案取舍。
- 用户说「写计划」「先出方案」「开始做」。
- 计划做到一半要收尾、写验收结论或判定未验证项。

## 步骤

1. **复述并确认**：用 3–5 句复述范围、口径、改动点与不做什么，等用户确认后再动代码。
2. **先查事实与依据**：只读相关代码与文档，写清需求 / spec 来源与适用的 `AGENTS.md` / 域规则（用指针，不复述）；把已核实事实写进计划，带文件、符号或命令证据，不确定的标「待确认」。涉及重构、删文件或性能改动时：核实持久态/锁文件的单一写入者（State Owner）；排查字符串路径、动态加载与 `spawn` 子进程入口（零静态引用不直接等于可删）；改高入度模块前先查清下游影响面。
3. **建计划目录**：按 `docs/plans/README.md` §2 建 `docs/plans/<YYYY-MM-DD>-<slug>/`，从 `docs/plans/_template/` 复制三件套；团队协作的计划另复制 `team.md`。
4. **填 implementation_plan.md**：按 `docs/plans/_template/implementation_plan.md` 填全各节（含 `- 文档面：`）；跨独立子系统的大需求拆成多个计划目录。
5. **填 task.md**：任务字段（右尺寸、接口、步骤、阻塞、团队员工与进度）按 `docs/plans/README.md` §2 与模板填写；状态用 `[ ]` / `[/]` / `[x]`。
6. **完稿自审**（自己核对，不派子 agent）：AC 是否都有任务覆盖；依据 / 事实是否有证据；步骤是否无歧义（无 TBD / 模糊句）；接口、命名、类型前后是否一致；边界 / 风险是否都有测试或验证；篇幅是否克制（不写实现誊写）；团队任务是否都有负责人 / 进度 / 接口 / 阻塞。重构与优化：拆合模块看信息泄露与模块深度（非文件数，口径见 `docs/architecture/core.md` §7）；禁止把改名、公开 API 改版、业务规则改动与数据迁移混在同一批；以优化为名的复杂化改动须写明 before/after 基线判据（未击败基线即回滚）。测试质量：先约定公开 seam；避开实现耦合（测内部实现）、自证式断言（按实现重算期望值）、mock drift（mock 行为与真实依赖不符）、水平切片（一次写完全部测试）；预期值来自独立事实源。发现问题当轮改完。
7. **隔离实施**：大改先用 DSH 原生 `enter_worktree`；回退 `git worktree` 前确认目录已被 git 忽略；开工前跑基线检查（或记录已知基线失败）。按 task 推进，完成一项勾一项；修 bug 先加载 `systematic-debugging` 确认根因再改；计划偏差写成 `Ruling: <决定> — <原因> — <错了的代价>` 记入 `walkthrough.md`；只有不可逆 / 安全敏感 / 对外副作用（合并、推送、发布）/ 计划彻底不可行四类情况停下问用户；发现事实或范围变化回写计划。
8. **收尾**：按 `AGENTS.md`「验证顺序」跑验证，改动后 `npm run check:all` 须 0 违规；写 `walkthrough.md`：改动、验证证据、AC 逐条判 PASS / FAIL / NOT VERIFIED、未验证原因与遗留；完成前证据规则按 `docs/agents/workflow.md` §7；状态行写 `> 状态：done`（或 `stalled` / `abandoned`）。
9. **自检**：跑 `node scripts/check-plans.mjs` 与 `node scripts/check-doc-paths.mjs`；需要同步的活文档按 `docs/contributing/doc-maintenance.md` 同轮更新；团队任务收尾前按项目 skill `team-review` 完成评审。
10. **归档**（可选）：需要归档时把整个计划目录移入 `docs/plans/archive/<同名目录>/`，在文件顶部加 `> 归档于 <YYYY-MM-DD>；状态：<done|stalled|abandoned>`，不改正文。

## 输出格式

- **开工**：给出计划目录路径 + 一屏方案摘要（目标、依据、改动面、AC）+ 自审结论，等用户确认；团队计划附 `team.md` 分工。
- **收尾**：给出 `walkthrough.md` 路径 + PASS / FAIL / NOT VERIFIED 逐项结论，不只说「做完了」。
