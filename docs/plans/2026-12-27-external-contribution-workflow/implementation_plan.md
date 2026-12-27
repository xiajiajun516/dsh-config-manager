# 外部 PR 贡献流程实施计划（implementation plan）

**Goal:** 为 `dsh-config-manager` 建立一套轻量、安全、低维护成本且与现有工程门禁一致的外部 PR 贡献流程。

**依据：** 用户任务需求（外部 PR 贡献流程规划与第二轮修订）；规则指针：[AGENTS.md](../../../AGENTS.md)、[docs/contributing/doc-maintenance.md](../../contributing/doc-maintenance.md)、[docs/contributing/pr-workflow.md](../../contributing/pr-workflow.md)、[docs/contributing/versioning.md](../../contributing/versioning.md)、[docs/architecture/core.md](../../architecture/core.md)。

## 0 已核实事实

- **贡献入口**：`.github/ISSUE_TEMPLATE/config.yml` 已设置 `blank_issues_enabled: false`，提供中英双语 `bug_report` / `feature_request` / `ui_bug` 模板；`docs/agents/triage-labels.md` 已停用 `good first issue` 等默认标签；`docs/agents/issue-tracker.md` 声明 `PRs as a request surface: no.`。
- **贡献指南与根目录约束**：`.github/CONTRIBUTING.md`（61 行）安装命令写为 `npm install`（缺 `--legacy-peer-deps`），未说明 Node 版本、分支命名、三层验证、准入边界与发版协作；`scripts/repo-shape.mjs` 的 `ROOT_ALLOWLIST` 不含 `CONTRIBUTING.md` 与 `CODE_OF_CONDUCT.md`。
- **PR 模板**：`.github/PULL_REQUEST_TEMPLATE.md` 为 4 段骨架（`Summary` / `Evidence` / `Spec / Plan` / `Merge Danger`），偏重内部术语（`docs/plans/`、`Door`、`Blast Radius`）。
- **分支与标题规则**：`scripts/check-branch-name.mjs` 强制 `<type>/<topic>`（`type ∈ feat|fix|chore|refactor|perf|docs|test`，`topic` 匹配 `/^[a-z0-9][a-z0-9._-]*$/`）。`publish.yml` 与 `.github/release.yml` 仅按标签（`dependencies` vs `*`）与 `CHANGELOG.md` 生成发布说明，不依赖 PR 标题或 Commit 格式。
- **测试与门禁脚本**：`package.json` 中 `check:all` 不包含 `npm test`、`typecheck:tests`、`build` 与 `bundle-selfcontained.test.ts`（构建后）；`check:css` 运行的 5 个 `*.test.ts` 文件与 `npm test`（`scripts/run-tests.mjs`）存在重叠。
- **CI 安全边界**：`.github/workflows/ci.yml` 仅监听 `pull_request` / `push` / `workflow_dispatch`，顶层 `permissions: contents: read`，Action 固定到 Commit SHA；GitHub 后台设置（Fork PR 审批策略、`main` 分支保护、Required Status Checks）仓内不可见，**待确认**。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 完善 `.github/CONTRIBUTING.md` 与 `.github/PULL_REQUEST_TEMPLATE.md`（必须实施） | 补齐 `--legacy-peer-deps`、Node 版本、分支规则、三层本地验证、直提 vs 先讨论边界，消除外部贡献者首次参与壁垒。 |
| 2 | 采用 Quick Check / Focused Test / Full Regression 三层验证（必须实施） | 复用 `package.json` 现有脚本，不新增测试框架或重复脚本，避免外部贡献者每次小改都等待全量测试。 |
| 3 | 微调 `.github/ISSUE_TEMPLATE/config.yml` 并新增维护者索引 `docs/contributing/external-review.md`（建议实施） | `external-review.md` 仅作风险分类与权威架构文档指针索引，不复制架构正文，降低维护者评审心智负担。 |
| 4 | 不新增 PR Title Guard 与 Commit 强制校验（不建议实施） | `publish.yml` 与 `.github/release.yml` 不解析 PR 标题或 Commit 前缀，新增强制检查属形式主义且增加外部摩擦。 |
| 5 | 暂缓 `ci.yml` 文档路径裁剪、`good first issue` 与 `CODE_OF_CONDUCT.md`（暂缓实施） | 避免影响 Required Status Checks 或触动 `repo-shape.mjs` 白名单，待外部 PR 规模增长后再评估。 |

## 2 改动面

- `.github/CONTRIBUTING.md`：更新为外部贡献者完整指南（环境、`--legacy-peer-deps`、分支规则、三层验证、直提 vs 先讨论、不接受类型、发版/CHANGELOG 约定）。
- `.github/PULL_REQUEST_TEMPLATE.md`：保留 4 段骨架，替换为通俗双语引导与轻量自检项。
- `.github/ISSUE_TEMPLATE/config.yml`：微调文案，明确架构讨论走 Discussions、文档贡献入口。
- `docs/contributing/external-review.md`（待 T3 新增）：维护者外部 PR 审核索引（风险分类、必查点、权威文档指针、额外测试、审批要求与不合理 PR 处置）。
- 文档面：[docs/contributing/README.md](../../contributing/README.md)（T3 同步登记新索引，满足 `check-doc-paths.mjs`）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `.github/CONTRIBUTING.md` 的安装、分支（对照 `scripts/check-branch-name.mjs`）与三层验证命令均与仓库真实实现一致。 |
| AC2 | `.github/PULL_REQUEST_TEMPLATE.md` 去除纯内部壁垒术语，能清晰收集改动背景、关联 Issue、验证证据与兼容性风险。 |
| AC3 | `docs/contributing/external-review.md` 仅包含风险索引与指针（无架构正文复述），且已收录进 `docs/contributing/README.md`。 |
| AC4 | 全仓门禁 `npm run check:all` 与 `npm run typecheck:tests` exit 0，`check-doc-paths.mjs`、`repo-shape.mjs`、`docs:lint` 均 0 违规。 |
| AC5 | 明确列出 GitHub Settings 人工核实清单（Fork PR 审批、分支保护、Required Checks），未修改 `ci.yml` 安全权限与 `publish.yml`。 |

## 4 边界 / 风险

- `docs/contributing/external-review.md` 若出现与 `AGENTS.md` / `*-rules.md` 重复的判据描述，可能触发 `check:prose`（`scripts/check-prose-duplication.mjs`）；撰写时必须仅保留索引与指针。
- `.github/CONTRIBUTING.md`、`PULL_REQUEST_TEMPLATE.md` 等修改须通过 `markdownlint-cli2`（`npm run docs:lint`）体例检查。
- GitHub 仓库级配置（Fork PR 审批与 Required Checks）无法在本地仓库自动验证，须维护者在 GitHub Settings 人工核实。

## 5 非目标

- 不修改 `ci.yml`、`publish.yml` 或新增 PR Title / Commit Message 强制校验脚本。
- 不修改 `scripts/repo-shape.mjs` 的 `ROOT_ALLOWLIST`，不新增根目录 `CODE_OF_CONDUCT.md`。
- 不恢复 `good first issue` 等已停用标签。
- 不在当前实施中修改任何 `src/` 业务代码或测试运行器。
