# Agent 工作流与自更新协议（workflow）

给 agent 与接手者的仓库级操作流程。硬判据以 `AGENTS.md` 为准，文档维护规则以 `docs/contributing/doc-maintenance.md` 为准，计划规则以 `docs/plans/README.md` 为准；本文件只管「按什么步骤做、规则 / 文档 / skill 怎么自更新」。

## 1 开发流程

1. **复述并确认**：接到需求先复述范围 / 口径 / 改动点与不做什么，等用户确认后再动代码（`AGENTS.md`「全局红线与验证」）。
2. **查事实与影响面**：只读相关代码与文档，确认调用链、改动涉及面与验收标准；把证据写进计划，不确定的标「待确认」。
3. **先写计划**：非平凡改动在 `docs/plans/<YYYY-MM-DD>-<slug>/` 建三件套（`implementation_plan.md` / `task.md` / `walkthrough.md`），操作步骤见项目 skill `plan-writing`；计划经确认后再实施。团队协作的计划另建 `team.md` 声明每名员工的 worktree 与工作范围，并在 `task.md` 标注负责员工与可追踪进度（见 `docs/plans/README.md` §2）。
4. **隔离实施**：大改在独立分支或 worktree 进行（先用 DSH 原生 worktree 工具 `enter_worktree`；回退 `git worktree` 前确认目录已被 git 忽略）；开工前跑基线检查（或记录已知基线失败）；按 TDD 先补失败测试再实现；只改与任务直接相关的代码，完成一项勾一项。
5. **质量门**：按 `AGENTS.md`「验证顺序」跑检查；改动后 `npm run check:all` 须 0 违规；文档按 `docs/contributing/doc-maintenance.md` 同轮更新；宣称完成必须引用本轮真实命令输出、退出码与失败数，只跑子集只能报部分验证（详见 §7）。
6. **收尾与交接**：把真实命令与结果写进 `walkthrough.md`，AC 逐条判 PASS / FAIL / NOT VERIFIED；需要时归档到 `docs/plans/archive/`（见 `docs/plans/README.md`）；提交信息用 `type: 摘要`，不推送远端除非用户明确指定。

> **修 bug 专用**（先加载 `systematic-debugging`；hard bug / 性能回归再加载 `diagnosing-bugs`）：
>
> 1. **先建反馈回路**：找一个能对本 bug 变红（red-capable）的命令——失败测试 / HTTP / CLI / Playwright / 回放捕获 / 临时 harness；没有红色反馈命令不进入猜根因。回路要针对用户描述的症状、可复现、秒级、可无人值守运行。
> 2. **复现并最小化**：确认失败与用户症状一致，逐项删除输入直到每个剩余元素都是必需的。
> 3. **列 3–5 个可证伪假设**（按预测排序），一次只改一个变量插桩；调试日志统一带 `[DEBUG-xxxx]` 前缀，结束 grep 清理。
> 4. **在正确 seam 先写失败测试再修**，修完重跑原始反馈回路；输出命令 / 证据前脱敏凭据（`<REDACTED>`）；根因未确认不提交修复。

## 2 自更新协议（文档、规则与 skill）

agent 有权限也有责任在触发条件满足时维护下列内容，并在回复里说明改了哪些：

| 文件 / 目录 | 管什么 | 触发条件 |
|---|---|---|
| `docs/**` | 事实、流程、证据、契约 | 行为 / 配置 / 路由 / 流程变了（落点见 `docs/contributing/doc-maintenance.md` §2） |
| `docs/agents/**` | 协作流程与自更新协议 | 出现新的协作流程，或既有流程被真实案例证伪 |
| `.dsh/skills/**` | 可复用操作流程 | 出现 ≥3 步、会重复发生、有明确产出的流程；先查重再新建 |
| `AGENTS.md` | 跨模块硬判据与域路由 | 新增 / 改名 / 删除硬规则或入口；受预算守卫约束 |
| `DESIGN.md` | 设计系统 token 与组件规范 | UI / 视觉规范演进 |
| `docs/plans/**` | 实施计划三件套 | 非平凡改动开工与收尾（规则见 `docs/plans/README.md`） |

约束：

- 增补必须简洁、可执行、有代码 / 测试 / 真实复现作依据；不写没有实现支撑的「最佳实践」。
- 能写成测试 / 脚本 / 类型约束的判据一律落成机制，文字只留机制抓不住的判断（`AGENTS.md` 机制优先）。
- 同一事实只写一处，其他位置写指针；不复制规则正文。
- 保留既有锚点（标题、编号）；删除或大幅重写规则前必须说明被哪条真实案例证伪。
- 与代码冲突时以代码为准；代码本身是 bug 则先修代码再改文档。
- **权限边界**：可自主维护上表对象；未经用户明确授权不得改 `LICENSE`、`SECURITY.md` 等发布 / 法律文件，也不得改 `.github/workflows/**` 的既有语义。
- **约束等级词**：新增或重写的规则条文用 RFC 2119 的 `MUST` / `SHOULD` / `MAY`（或本仓既有「须 / 禁止」）；同一条规则不混用两套等级词，存量规则不强制回改。
- **读取边界**：2026-12-15 对已安装 DSH 的文档与 `@deepseek-ai` 源包检索未发现读取 `.aiexclude` / `.aiignore`，因此不维护这类文件；入口仍以 `AGENTS.md`、`docs/index.md` 与 `.dsh/skills` 为准。

## 3 项目 skill 的维护

DSH 自动发现 `.dsh/skills/<name>/SKILL.md`；skill 是「按需加载的操作手册」，不是第二份规则。

- **何时新建**：≥3 步、会重复发生、有明确产出；先查重（`ls .dsh/skills` 加 grep 关键词），能扩写现有 skill 就不新建。
- **frontmatter**：`name` 必须与目录名逐字一致；`description` 写「做什么 + 什么时候用」的触发语，触发语不放进正文标题。
- **正文结构**：何时使用 → 可执行步骤（带命令 / 路径）→ 输出格式；规则、背景与证据链接到唯一出处，不复制。
- **登记**：新增 / 改名 / 删除 skill 时同步 §4 表；`check-skills` 会校验每个 skill 的 `.dsh/skills/<name>/SKILL.md` 出现在本文件。
- **维护后自检**：`node scripts/check-skills.mjs`（frontmatter 与目录名校验）；改 `AGENTS.md` 跑 `node scripts/check-agents-budget.mjs`；文档路径跑 `node scripts/check-doc-paths.mjs`；指令层正文改动跑 `node scripts/check-prose-duplication.mjs`；改了 skill 或 `AGENTS.md` 后运行 `node scripts/audit-agent-context.mjs` 重生成清单。
- 删除 skill 前先确认无引用：`rg "skill 名" .`。

## 4 当前项目 skill

| skill | 用在哪一步 |
|---|---|
| `plan-writing`（`.dsh/skills/plan-writing/SKILL.md`） | 写计划、拆任务、收尾验收 |
| `changelog-writing`（`.dsh/skills/changelog-writing/SKILL.md`） | 写 CHANGELOG / 发版亮点段 |
| `repo-self-update`（`.dsh/skills/repo-self-update/SKILL.md`） | 增删改规则、工作流文档或项目 skill |
| `technical-documentation`（`.dsh/skills/technical-documentation/SKILL.md`） | 文档审计 / 重构 / 创建 / 维护 / 一致性 |
| `issue-intake-response`（`.dsh/skills/issue-intake-response/SKILL.md`） | issue 收到确认 → 标签推进 → 发版回版本号 |

规则冲突时以 `AGENTS.md` 与 `docs/` 的规则文件为准，skill 只作步骤指引。

## 5 本地提交前钩子（可选）

仓库提供 `.githooks/pre-commit`，跑 `check-doc-paths`、`check-plans`、`check-skills`、`check-agents-budget` 四个快检。启用：`git config core.hooksPath .githooks`（本地配置，不随仓库提交）；不启用时 CI 仍跑共享校验阶梯。

## 6 执行中的决定记录与停止条件

- **Ruling 记录**：实施中遇到计划冲突、歧义或缺陷，由执行者裁定并写进 `walkthrough.md` 的「决策 / 偏差」小节：`Ruling: <决定> — <原因> — <错了的代价>`；不悄悄偏离计划。
- **只在四类情况停下问用户**：不可逆或破坏性操作；安全敏感动作；对外副作用（合并 / 推送 / publish 等）；计划彻底不可行、每条路都是猜测。其余按已确认计划连续执行，不必每个任务反复问「继续吗」。
- 用户的新指令优先于本流程。

## 7 完成前的证据规则

- 声称「完成 / 通过 / 已修复」前，必须在**本轮**运行相应验证命令，读完整输出、退出码与失败数；不得用上一轮结果、推断或「应该会通过」代替。
- 只跑了子集就只报「部分验证」；未跑的写 NOT VERIFIED 并说明原因。`walkthrough.md` 的验证表逐行写命令与结果，AC 逐条判 PASS / FAIL / NOT VERIFIED。
- 团队任务以仓库实际 diff 与验证输出为准，不以成员的口头「完成」为准。

## 8 团队协作与评审协议

- **分工与 worktree**：团队协作计划用 `team.md` 声明每名员工的 worktree 路径或分支与工作范围（见 `docs/plans/README.md` §2）；执行前先检测是否已在隔离 worktree，不重复创建；开工前跑基线检查（或记录已知基线失败）。
- **评审上下文**：评审者只拿任务目标、需求 / 计划路径与 `BASE_SHA` / `HEAD_SHA`，不传整段会话历史；用 DSH 的 `delegate_work` 派给评审 Bot / 成员。
- **两轴评审（不合并排名）**：固定基准点（`git diff --merge-base <base>`、commit 列表、untracked 文件），分别评审 **Standards**（本仓规范：`AGENTS.md`、`docs/architecture/*-rules.md`、`docs/contributing/doc-quality.md` 等）与 **Spec**（对照计划 / 需求 / issue：缺漏、部分实现、scope creep、实现错）；两轴各自报告，不合并或重排。
- **Standards 的异味基线（judgement call）**：Mysterious Name、Duplicated Code、Feature Envy、Data Clumps、Primitive Obsession、Repeated Switches、Shotgun Surgery、Divergent Change、Speculative Generality、Message Chains、Middle Man、Refused Bequest；仓库已写规范优先于基线，工具已强制的不重复，只标「可能」。
- **并行执行**：两轴用两个独立评审 Bot / `delegate_work` 并行，或同一评审者按两轴分节输出；Spec 轴缺来源时明确写「无 spec」，不编造。
- **反馈分级**：发现按 Critical / Important / Minor 分级并附证据位置；Critical 立即修，Important 进入下一步前修，Minor 记入遗留。
- **收到反馈**：先核实是否适用于本代码库再实现；不表演式认同（「你说得对」）；不清楚先问；按阻塞 → 简单 → 复杂顺序逐条处理并验证；不成立的反馈给出技术理由反驳。
- **整分支复审**：团队任务完成后做一次独立的全分支复审；Critical / Important 修复后复验，Minor 记录遗留。
