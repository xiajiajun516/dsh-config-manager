# Walkthrough — 外部 PR 贡献流程实施计划

> 状态：done

## 1 改动

在 worktree `.tmp/worktrees/external-contribution-workflow`（分支 `docs/external-contribution-workflow`）完成以下改动（未修改 `ci.yml`、`publish.yml`、`scripts/repo-shape.mjs` 及任何 `src/` 代码）：

- 更新 `.github/CONTRIBUTING.md`：补齐 Node 版本、`npm install --legacy-peer-deps`、`scripts/check-branch-name.mjs` 分支规则、Quick/Focused/Full 三层验证、直提 PR vs. 先讨论准入边界、不接受的贡献类型、推荐 Commit 风格（注明非 CI 强制）、不改版本号及 `CHANGELOG.md` `[Unreleased]` 协作规则。
- 优化 `.github/PULL_REQUEST_TEMPLATE.md`：保留 4 段骨架（`Summary`、`Evidence`、`Spec / Plan`、`Merge Danger`），替换为中英双语通俗提示，并补充轻量 `Checklist`。
- 优化 `.github/ISSUE_TEMPLATE/config.yml`：明确 Discussions 用于提问与大改动前架构讨论，新增 `.github/CONTRIBUTING.md` 入口链接。
- 新增 `docs/contributing/external-review.md` 并更新 `docs/contributing/README.md`：建立维护者内部审核索引（风险分类、权威文档指针、额外测试/审批要求、设计冲突 PR 处置与合入收口口径）。
- 运行 `node scripts/audit-agent-context.mjs` 同步更新 `docs/audits/agent-context-inventory.generated.md`（123 文件）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 分支名守卫 | `node scripts/check-branch-name.mjs docs/external-contribution-workflow` | PASS（`OK: docs/external-contribution-workflow`，exit 0） |
| 贡献指南与 PR 模板体例 | `npx markdownlint-cli2 .github/CONTRIBUTING.md .github/PULL_REQUEST_TEMPLATE.md --config config/markdownlint-cli2.jsonc` | PASS（0 issues，exit 0） |
| Issue 配置 YAML 校验 | `node -e "const fs=require('fs'), yaml=require('js-yaml'); yaml.load(fs.readFileSync('.github/ISSUE_TEMPLATE/config.yml','utf8'))"` | PASS（`yaml OK`，exit 0） |
| 全量静态门禁 | `npm run check:all` | PASS（`check:shape` / `check:architecture` / `check:docs` / `check:css` / `check:layout` / `typecheck` 全部 0 违规，exit 0） |
| 测试类型检查 | `npm run typecheck:tests` | PASS（exit 0） |
| 计划三件套守卫 | `node scripts/check-plans.mjs` | PASS（`plans: 73 个计划目录（archive 0）；OK`，exit 0） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `.github/CONTRIBUTING.md` 已核对 `package.json`（Node 版本与脚本）、`scripts/check-branch-name.mjs`（`<type>/<topic>`）与三层验证命令。 |
| AC2 | PASS | `.github/PULL_REQUEST_TEMPLATE.md` 保留 4 段骨架并去除纯内部术语壁垒，通过 `markdownlint-cli2`。 |
| AC3 | PASS | `docs/contributing/external-review.md` 仅保留索引与指针，已收录于 `docs/contributing/README.md`，通过 `check:prose` 与 `check-doc-paths.mjs`。 |
| AC4 | PASS | `npm run check:all` 与 `npm run typecheck:tests` 均 exit 0。 |
| AC5 | PASS | 未修改 `ci.yml`（保持 `pull_request` + `contents: read`）与 `publish.yml`；GitHub 后台人工核实清单见 §5。 |

## 4 决策 / 偏差（Ruling）

- 无

## 5 未验证 / 遗留（GitHub Settings 人工核实清单）

以下设置位于 GitHub 仓库后台，仓内不可见，需维护者在合并前人工核实：

1. **Fork PR 工作流审批**：Settings → Actions → General → *Fork pull request workflows from outside collaborators* → 确认设为 *Require approval for first-time contributors*（或 *all outside collaborators*）。
2. **`main` 分支保护**：Settings → Branches / Rulesets → 确认禁止直接 push、禁止 force push、要求 PR + 至少 1 名维护者 Approve。
3. **Required Status Checks**：确认仅绑定 `Typecheck / Test / Build (ubuntu-latest)` 与 `Typecheck / Test / Build (windows-latest)`（`macos-latest` 仍为 `experimental: true`，不设为 Required）。
4. **默认 `GITHUB_TOKEN` 权限**：Settings → Actions → General → *Workflow permissions* → 确认设为 *Read repository contents and packages permissions*。
