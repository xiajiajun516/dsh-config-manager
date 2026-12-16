# Walkthrough — PR 文档与提交 PR skill

> 状态：done

## 1 改动

- 新增 `docs/contributing/pr-workflow.md`：授权边界、提 PR 前门禁、标题与四段正文写法、issue / CHANGELOG 关联、推送 / 创建 / 更新规则、提交前自检与来源说明。
- 正文写法吸收 mattpocock/skills `pr`：Summary 用最小视图（伪代码 / 调用树 / 组件树 / 文件树 / Mermaid / 改形 diff），Evidence 要真实 Before / After，Merge Danger 给出 Door（one-way / two-way）与 Blast Radius 的定义与例子。
- `.github/PULL_REQUEST_TEMPLATE.md`：保留 Summary / Evidence / Spec / Plan / Merge Danger 四段，补最小视图、真实 Before / After、`Refs #N`、Door 理由与 Blast Radius 的提示。
- 新增 `.dsh/skills/pr-submit/SKILL.md`：确认仓库与授权 → 分支与工作区检查 → 门禁核对 → 写正文 → 查已有 PR → push → `gh pr create` / `gh pr edit` → 回读与 checks → 汇报；不 merge、不 force push。
- `docs/agents/workflow.md`：§1 收尾加 PR 指针；§4 登记 `pr-submit`。
- `AGENTS.md`：新增「提 PR」入口行（只在用户明确要求时 push / 建 PR）。
- `docs/contributing/README.md`、`docs/index.md`：PR 文档两跳索引登记。
- `docs/audits/agent-context-inventory.generated.md`：重生成，113 个文件。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 计划 / skill / 预算 / 路径 / 复述守卫 | `node scripts/check-plans.mjs; node scripts/check-skills.mjs; node scripts/check-agents-budget.mjs; node scripts/check-doc-paths.mjs; node scripts/check-prose-duplication.mjs` | PASS：plans 23 OK；skills 7 OK；AGENTS 7818 B / 12288 B、27/36 条、指针 31；doc-paths missing=0；prose 13 份 OK |
| 改动文档 markdownlint | `npx markdownlint-cli2 --config config/markdownlint-cli2.jsonc docs/contributing/pr-workflow.md .github/PULL_REQUEST_TEMPLATE.md docs/contributing/README.md docs/index.md docs/agents/workflow.md AGENTS.md .dsh/skills/pr-submit/SKILL.md "docs/plans/2026-12-16-pr-workflow-skill/*.md"` | PASS：174 files，0 issues |
| agent-context 清单 | `node scripts/audit-agent-context.mjs; node scripts/audit-agent-context.mjs --check` | PASS：113 文件，一致 |
| 全量质量门 | `npm run check:all` | exit 0：docs:lint 172 files 0 issues、check-plans 23、check-skills 7、audit 113、typecheck 均通过 |
| `gh` 命令语法核对 | `gh pr create --help` / `gh pr edit --help` / `gh pr checks --help` | PASS：`--body-file`、`--draft`、`--base`、`--head`、`--title`、`--watch` 均存在 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `docs/contributing/pr-workflow.md` 含授权边界、门禁、标题约定、四段写法、`Refs #N` / CHANGELOG、不 merge / 不 force push；§3.1–§3.4 含最小视图、真实 Before / After、Door 与 Blast Radius |
| AC2 | PASS | `.dsh/skills/pr-submit/SKILL.md` 覆盖第 1–9 步；workflow §4 与 `AGENTS.md` 已登记；`check-skills` 7 个 OK |
| AC3 | PASS | `.github/PULL_REQUEST_TEMPLATE.md` 仍是四段并补齐提示；模板、文档、skill 的指针一致；markdownlint 0 issues |
| AC4 | PASS | `docs/contributing/README.md` 与 `docs/index.md` 登记；`npm run check:all` exit 0；inventory 113 文件一致；本文件状态 done |

## 4 决策 / 偏差（Ruling）

- 无

## 5 未验证 / 遗留

- 未实际 push、创建 PR 或合并：本轮只新增文档与 skill，用户未要求提交本仓 PR；skill 中的命令只做了 `--help` 语法核对。
- 未跑全量 `npm test`：本轮无源码改动，`check:all` 含 typecheck 但不含单测。
- 未回改现有 open PR 的标题与正文（非目标）。
