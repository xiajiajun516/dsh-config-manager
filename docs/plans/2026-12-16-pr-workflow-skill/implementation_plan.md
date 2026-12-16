# PR 文档与提交 PR skill（implementation plan）

**Goal:** 新增本仓 PR 流程文档与 `pr-submit` 项目 skill，吸收 mattpocock/skills `pr` 的正文写法（Summary 最小视图、Evidence 真实 Before / After、Merge Danger 的 Door / Blast Radius），补齐本仓的验证门禁、issue 关联与 push / `gh pr create` 步骤。

**依据：** 用户 2026-12-16 要求 PR 文档与提交 PR 的 skill，并确认使用 mattpocock/skills 的 `pr` 作为正文写法参考；适用规则见 `AGENTS.md`（先复述再写计划、按任务加载 skill、机制优先）与 `docs/plans/README.md`。

## 0 已核实事实

- 现有 `.github/PULL_REQUEST_TEMPLATE.md` 已含四段：Summary / Evidence / Spec / Plan / Merge Danger；`pr` skill 只有三段（Summary / Evidence / Merge Danger），且自述「不 push、不创建 PR、不决定放什么」。
- `pr` skill 引用 `GLOSSARY.md` 取领域词，本仓无 `GLOSSARY.md`（`docs/agents/domain.md` 约定需要时再创建）；其示例与说明为英文，本仓 PR 标题与正文以中文为主。
- 本仓 `gh` 2.96.0 已登录账号 `xiajiajun516`，`origin` 指向 `xiajiajun516/dsh-config-manager`；现有 PR 分支名如 `fix/sync-push-race`，标题如 `fix(sync): ...`。
- 最近一次提交 `f86e482e`，工作区干净；项目 skill 6 个，`check-skills` 要求每个 skill 登记在 `docs/agents/workflow.md` §4。
- 现有 PR #209 的正文未使用模板四段，且标题带 issue 号；本流程约束新 PR，不改历史 PR。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 保留 `.github/PULL_REQUEST_TEMPLATE.md` 为唯一正文骨架，并补写提示；不安装原 `pr` skill | 原 skill 只写正文且没有本仓门禁；两套模板会冲突 |
| 2 | 新建 `docs/contributing/pr-workflow.md` 存规则与正文写法（含 `pr` 的三项写作要点） | 规则放规则文件，human 与 agent 都能查 |
| 3 | 新建项目 skill `pr-submit` 只给操作步骤与命令（检查 → 写正文 → push → create / edit → 回读 → 汇报） | 多步骤、可重复、有明确产出；与文档分工避免重复 |
| 4 | 默认不 merge、不 force push、不自动关闭 issue；`Refs #N` 关联，issue 按发版流程收尾 | 对齐 `AGENTS.md` 与 `issue-intake-response` |
| 5 | 在 `AGENTS.md` 单独加一行提 PR 入口，在 workflow §1 收尾与 §4 登记指针 | 触发时能被加载；不挤爆现有 312 B 的 skill 行 |

## 2 改动面

- 新增 `docs/contributing/pr-workflow.md`：授权与边界、提 PR 前门禁、标题约定、正文四段写法、issue / CHANGELOG 关联、push / create / edit / CI 规则、提交前自检。
- 修改 `.github/PULL_REQUEST_TEMPLATE.md`：保留四段，补 Summary / Evidence / Spec-Plan / Merge Danger 的写作提示与文档指针。
- 新增 `.dsh/skills/pr-submit/SKILL.md`：完整提交步骤与命令、输出格式。
- 修改 `docs/agents/workflow.md`：§1 收尾加 PR 指针；§4 登记 `pr-submit`。
- 修改 `AGENTS.md`：加「提 PR」入口（预算内）。
- 修改 `docs/contributing/README.md`、`docs/index.md`：两跳索引登记。
- 重生成 `docs/audits/agent-context-inventory.generated.md`。
- 文档面：`docs/contributing/pr-workflow.md`、`.github/PULL_REQUEST_TEMPLATE.md`、`docs/contributing/README.md`、`docs/index.md`、`docs/agents/workflow.md`、`AGENTS.md`、`.dsh/skills/pr-submit/SKILL.md`、`docs/audits/agent-context-inventory.generated.md`

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `pr-workflow.md` 写明授权边界、门禁、标题约定、四段正文写法（含 Summary 最小视图、Evidence 真实 Before/After、Merge Danger 的 Door / Blast Radius）、`Refs #N` 与 CHANGELOG、不 merge / 不 force push |
| AC2 | `.dsh/skills/pr-submit/SKILL.md` 覆盖确认仓库与授权、分支 / 工作区检查、验证门禁、写正文、已有 PR 更新、push、`gh pr create` / `gh pr edit`、回读与 checks 汇报；已登记 workflow §4 与 AGENTS |
| AC3 | PR 模板仍是四段、无占位符残留说明缺失；文档与模板、skill 指向一致 |
| AC4 | `docs/contributing/README.md` 与 `docs/index.md` 已登记；`check:all` 0 违规；inventory 一致；计划 walkthrough 状态 done |

## 4 边界 / 风险

- 三处容易重复：模板给骨架，文档给规则与写法，skill 给步骤与命令；同一句只在应归属处写，其他只放指针。
- 本轮不 push、不创建 PR、不 merge；skill 中的 `gh` 命令只能做语法核对，真实创建留待用户明确触发。
- 模板新增的 HTML 注释不得触发 markdownlint；模板提示不能要求 PR 作者保留占位符。
- `AGENTS.md` 单行 ≤320 B、总预算 12 KiB，`check-agents-budget` 与 `audit-agent-context` 要复跑。
- 不改历史 PR 与历史计划文档。

## 5 非目标

- 不把 mattpocock/skills 的 `pr` skill 原样复制进 `.dsh/skills`，也不改名安装。
- 不自动 merge、关闭 issue、发版或 force push。
- 不回改现有 open PR 的标题与正文。
