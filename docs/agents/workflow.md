# Agent 工作流与自更新协议（workflow）

给 agent 与接手者的仓库级操作流程。硬判据以 `AGENTS.md` 为准，文档维护规则以 `docs/contributing/doc-maintenance.md` 为准，计划规则以 `docs/plans/README.md` 为准；本文件只管「按什么步骤做、规则 / 文档 / skill 怎么自更新」。

## 1 开发流程

1. **复述并确认**：接到需求先复述范围 / 口径 / 改动点与不做什么，等用户确认后再动代码（`AGENTS.md`「全局红线与验证」）。
2. **查事实与影响面**：只读相关代码与文档，确认调用链、改动涉及面与验收标准；把证据写进计划，不确定的标「待确认」。
3. **先写计划**：非平凡改动先建计划三件套，按项目 skill `plan-writing` 执行；计划经确认后再实施。团队协作的计划必须有 `team.md`（规则见 `docs/plans/README.md` §2）。
4. **隔离实施**：大改在独立分支或 worktree 进行，按 `plan-writing` 的隔离步骤开工；按 TDD 先补失败测试再实现；只改与任务直接相关的代码，完成一项勾一项。
5. **质量门**：按 `AGENTS.md`「验证顺序」跑检查；改动后 `npm run check:all` 须 0 违规；文档按 `docs/contributing/doc-maintenance.md` 同轮更新；完成前证据规则见 §7。
6. **收尾与交接**：把真实命令与结果写进 `walkthrough.md`，AC 逐条判 PASS / FAIL / NOT VERIFIED；需要时归档到 `docs/plans/archive/`（见 `docs/plans/README.md`）；提交信息用 `type: 摘要`，不推送远端除非用户明确指定；用户明确要求提 PR 时按 `docs/contributing/pr-workflow.md` 与 skill `pr-submit` 执行。

> **修 bug**：先加载 `systematic-debugging` 确认根因；hard bug / 性能回归用 `diagnosing-bugs`。本仓附加规则：根因未确认不提交修复；调试插桩统一带 `[DEBUG-xxxx]` 前缀并在结束前清除；输出命令 / 证据前脱敏凭据（`<REDACTED>`）。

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
- **frontmatter**：`name` 必须与目录名逐字一致；`description` 只写触发条件（何时用），不概括流程，触发语不放进正文标题。
- **正文结构**：何时使用 → 可执行步骤（带命令 / 路径）→ 输出格式；规则、背景与证据链接到唯一出处，不复制。
- **登记**：新增 / 改名 / 删除 skill 时同步 §4 表；`check-skills` 会校验每个 skill 的 `.dsh/skills/<name>/SKILL.md` 出现在本文件。
- **维护后自检**：`node scripts/check-skills.mjs`（frontmatter 与目录名校验）；改 `AGENTS.md` 跑 `node scripts/check-agents-budget.mjs`；文档路径跑 `node scripts/check-doc-paths.mjs`；指令层正文改动跑 `node scripts/check-prose-duplication.mjs`；改了 skill 或 `AGENTS.md` 后运行 `node scripts/audit-agent-context.mjs` 重生成清单。
- 删除 skill 前先确认无引用：`rg "skill 名" .`。

## 4 当前项目 skill

| skill | 用在哪一步 |
|---|---|
| `plan-writing`（`.dsh/skills/plan-writing/SKILL.md`） | 写计划、拆任务、收尾验收 |
| `team-review`（`.dsh/skills/team-review/SKILL.md`） | 团队任务的两轴评审、反馈处理与整分支复审 |
| `pr-review`（`.dsh/skills/pr-review/SKILL.md`） | 外部 / 他人 PR 的第一性原理只读审查与固定报告 |
| `pr-submit`（`.dsh/skills/pr-submit/SKILL.md`） | 提交 / 更新 PR（push、`gh pr create` / `edit`、回读与 checks） |
| `changelog-writing`（`.dsh/skills/changelog-writing/SKILL.md`） | 写 CHANGELOG / 发版亮点段 |
| `repo-self-update`（`.dsh/skills/repo-self-update/SKILL.md`） | 增删改规则、工作流文档或项目 skill |
| `technical-documentation`（`.dsh/skills/technical-documentation/SKILL.md`） | 文档审计 / 重构 / 创建 / 维护 / 一致性 |
| `issue-intake-response`（`.dsh/skills/issue-intake-response/SKILL.md`） | issue 收到确认 → 标签推进 → 发版回版本号 |

规则冲突时以 `AGENTS.md` 与 `docs/` 的规则文件为准，skill 只作步骤指引。

## 5 本地提交前钩子（可选）

仓库提供 `.githooks/pre-commit`，跑 `check-doc-paths`、`check-plans`、`check-skills`、`check-agents-budget` 四个快检。启用：`git config core.hooksPath .githooks`（本地配置，不随仓库提交）；不启用时 CI 仍跑共享校验阶梯。

## 6 执行中的决定记录与停止条件

- 实施中遇到计划冲突、歧义或缺陷，按 `plan-writing` 的 Ruling 格式记入 `walkthrough.md` 的「决策 / 偏差」小节，不悄悄偏离计划。
- 只在 `plan-writing` 列出的四类停止条件下停下问用户；其余按已确认计划连续执行，不必每个任务反复问「继续吗」。
- 用户的新指令优先于本流程。

## 7 完成前的证据规则

- 声称「完成 / 通过 / 已修复」前，必须在**本轮**运行相应验证命令，读完整输出、退出码与失败数；不得用上一轮结果、推断或「应该会通过」代替。
- 只跑了子集就只报「部分验证」；未跑的写 NOT VERIFIED 并说明原因。`walkthrough.md` 的验证表逐行写命令与结果，AC 逐条判 PASS / FAIL / NOT VERIFIED。
- 团队任务以仓库实际 diff 与验证输出为准，不以成员的口头「完成」为准。

## 8 团队协作与评审协议

- **分工**：团队协作计划用 `team.md` 声明每名员工的 worktree 路径或分支与工作范围（规则见 `docs/plans/README.md` §2）；执行前确认已在隔离 worktree、不重复创建，开工前跑基线检查并记录已知失败（步骤见 `plan-writing`）。
- **评审**：团队任务收尾或合并前须按项目 skill `team-review` 完成两轴评审与整分支复审；Critical 未清不得宣称完成。
