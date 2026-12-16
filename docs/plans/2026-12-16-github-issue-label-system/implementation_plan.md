# GitHub issue 类型与标签体系重建（implementation plan）

**Goal:** 把 issue 分类迁到原生 Issue Type（只保留 Task / Bug / Feature），删光仓库现有标签并按「状态 + 分区 + 优先级 + Dependabot」重建，改造自动打标工作流、迁移历史 issue，并同步仓库文档与 skill。

## 0 已核实事实

- 仓库：`xiajiajun516/dsh-config-manager`（`git remote -v`）；`gh` 当前登录账号 `xiajiajun516`。
- 原生 issue types 已存在三个：`Task`（`IT_kwDOBu7Fns4U0JtY`）、`Bug`（`IT_kwDOBu7Fns4U0JtZ`）、`Feature`（`IT_kwDOBu7Fns4U0Jta`）。
- 远端现有 29 个标签：`accessibility`、`bug`、`documentation`、`duplicate`、`enhancement`、`good first issue`、`help wanted`、`invalid`、`question`、`wontfix`、`dependencies`、`github_actions`、`javascript`、`sync`、`backup`、`market`、`security`、`ui`、`needs-triage`、`needs-info`、`confirmed`、`fixed`、`ready-for-agent`、`ready-for-human`、`wayfinder:map`、`wayfinder:research`、`wayfinder:prototype`、`wayfinder:grilling`、`wayfinder:task`。
- 模板（中英各 3 份）标题前缀分别为 `[Bug]` / `[Feature]` / `[UI]`，`labels:` 分别带 `bug` / `enhancement` / `bug`+`ui`，均带 `needs-triage`（`.github/ISSUE_TEMPLATE/*.yml`）。
- `.github/workflows/issue-labeler.yml` 监听 `issues` 的 `opened` / `edited`（仅标题变化）/ `reopened`，把标题前缀映射为标签（`[Bug]`→`bug`、`[Feature]`→`enhancement`、`[UI]`→`ui`+`bug`）。
- `.github/workflows/issue-triage.yml` 在 `opened` 时发欢迎评论并加 `needs-triage`。
- `.github/release.yml` 的 release notes 分类依赖 `dependencies` 标签；`.github/dependabot.yml` 依赖 Dependabot 自动打 `dependencies` / `github_actions` / `javascript`。
- 旧词汇的引用点：`docs/agents/triage-labels.md`、`docs/agents/issue-tracker.md`、`docs/agents/README.md`、`README.md`（约 783 行）、`README.zh-CN.md`（约 755 行）、`.dsh/skills/issue-intake-response/SKILL.md`、`.dsh/issue-ledger.md`。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | type 只用原生 `Task` / `Bug` / `Feature` 三个，不新增自定义 type | 用户定案：type 只留三个 |
| 2 | 删除当前仓库全部 29 个标签，再从零重建 19 个：状态 6（`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`、`fixed`）、分区 7（`sync`、`backup`、`market`、`security`、`ui`、`accessibility`、`documentation`）、优先级 3（`p0`、`p1`、`p2`）、Dependabot 3（`dependencies`、`github_actions`、`javascript`） | 用户定案：删光已有标签、细分放 label；`dependencies` 等三个保留以免破坏 release notes 与 Dependabot 分类；`confirmed` 去掉、`fixed` 保留为状态 |
| 3 | 标题前缀映射：`[Bug]`→Bug、`[Feature]`→Feature、`[UI]`→只加 `ui` 标签不设 type；同时出现 `[Bug]` 与 `[Feature]` 时取 Bug；无前缀不设 type；`opened` / `edited`（标题）/ `reopened` 均重算（无前缀时不动已有 type） | 用户定案：`[UI]` 不强制 Bug、多前缀 Bug 优先、无前缀留空、继续监听三种事件 |
| 4 | 新 issue 自动行为只保留：前缀→type、`[UI]`→`ui` 标签、`issue-triage` 的欢迎评论 + `needs-triage`；分区与优先级不自动打，triage 时人工加 | 用户定案 |
| 5 | 历史 issue 迁移：迁移前快照；旧 `bug`→type Bug、旧 `enhancement`→type Feature（两者都有取 Bug）；同名新区状态/分区标签挂回；`confirmed`、`wayfinder:*` 与 GitHub 默认标签丢弃 | 用户定案：旧分类迁成 type，其余保留同名新标签 |
| 6 | `wayfinder:*` 停用并删除；`docs/agents/issue-tracker.md` 里 wayfinder 地图/工单段与 kind 表中的 map/map-ticket 一并移除 | 用户定案：整个 wayfinder 机制停用 |
| 7 | 模板 `labels:` 改为：bug/feature 模板 `["needs-triage"]`，ui 模板 `["ui", "needs-triage"]`（中英 6 份同步） | 旧分类标签已删除；模板仍保留状态/分区标签 |
| 8 | 去 `confirmed` 后：修完到发版只靠台账 + 评论；发版后加 `fixed`（作为 6 个状态之一）并回版本号 | 用户定案保留 `fixed` 作为状态；同步改写 `issue-intake-response` skill |
| 9 | 文档与 skill 同轮同步：`triage-labels.md`、`issue-tracker.md`、`docs/agents/README.md`、两版 README、`.dsh/skills/issue-intake-response/SKILL.md`、`.dsh/issue-ledger.md` | 用户定案全部同步改 |

## 2 改动面

- `.github/ISSUE_TEMPLATE/{bug_report,feature_request,ui_bug}{,.en}.yml`：更新 `labels:` 行
- `.github/workflows/issue-labeler.yml`：改为按标题前缀设置原生 Issue Type（GraphQL `updateIssueIssueType`），`[UI]` 加 `ui` 标签，保留三种事件与标题变化过滤
- `.github/workflows/issue-triage.yml`：保留评论 + `needs-triage`（文案如提到标签则同步）
- GitHub 远端：先快照全部 issue 的 labels/type，再删除全部标签、创建 19 个新标签、迁移历史 issue 的 type 与同名标签
- 文档面：`docs/agents/triage-labels.md`、`docs/agents/issue-tracker.md`、`docs/agents/README.md`、`docs/agents/workflow.md`、`README.md`、`README.zh-CN.md`、`docs/out-of-scope/README.md`、`.dsh/skills/issue-intake-response/SKILL.md`、`docs/audits/agent-context-inventory.generated.md`（重新生成）、`.dsh/issue-ledger.md`（核对无旧词汇，未改）
- 本计划三件套：`docs/plans/2026-12-16-github-issue-label-system/`

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `gh label list` 恰好只剩 19 个重建标签，名字与清单一致，无 `bug` / `enhancement` / `confirmed` / `wayfinder:*` / GitHub 默认标签 |
| AC2 | `gh api graphql` 查 `issueTypes` 仍只有 Task / Bug / Feature 三个，未新增自定义 type |
| AC3 | 中英 6 份模板的 `labels:` 与新体系一致；`issue-labeler.yml` 语法合法（`gh workflow view`/解析）且能按前缀设置 type |
| AC4 | 历史 issue：原带 `bug` 的 type 为 Bug、原带 `enhancement` 的 type 为 Feature；原同名状态/分区标签已挂回；`confirmed`/`wayfinder:*` 已无残留 |
| AC5 | 文档与 skill 全文无旧词汇残留（`bug`/`enhancement` 分类标签、`confirmed`、`wayfinder:`），`docs/agents/README.md` 与新词汇一致 |
| AC6 | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs`、`node scripts/check-agents-budget.mjs` 及 `npm run check:all` 0 违规 |

## 4 非目标

- 不新增自定义 Issue Type，不改原生 type 的名字/颜色。
- 不自动打分区/优先级标签，不做 issue 表单字段与标签的自动映射。
- 不改 `.github/release.yml` 与 `.github/dependabot.yml` 的既有逻辑。
- 不恢复 `confirmed` 标签，不迁移 `confirmed` / `wayfinder:*` 信息。
- 不改产品代码与 CHANGELOG（维护者工作流变化，非产品用户可见行为）。
