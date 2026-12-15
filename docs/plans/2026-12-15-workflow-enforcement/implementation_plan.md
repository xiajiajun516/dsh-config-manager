# 提高 workflow 遵守率：skill 加载约定与 CI 对齐 check:all

**Goal:** 让每个会话必读的 `AGENTS.md` 明确点名按任务加载项目 skill，并把 CI 共享校验阶梯补齐到与本地 `check:all` 一致。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `AGENTS.md` 每会话自动注入，现有「先复述再写计划」一条，但没有点名 `plan-writing` / `repo-self-update` / `technical-documentation` skill；skill 正文是按需加载的 |
| 2 | `.github/actions/verify/action.yml` 当前跑 typecheck、typecheck:tests、test、architecture、build、bundle guard、agents budget、docs:lint、check-doc-paths、check-plans、check-skills、check-doc-versions、pack；缺少 `check:shape`、`check:prose`、`audit-agent-context --check`、`check:css` 与 `check:layout`（`check:all` 里有） |
| 3 | 本地 `git config core.hooksPath` 未设置（pre-commit 仍未启用），本次不改本地 git 配置 |
| 4 | `AGENTS.md` 当前 7422 B / 硬上限 12288 B、25 / 36 条，新增一条在预算内 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `AGENTS.md`「全局红线与验证」新增一条「按任务加载项目 skill」，点名 `plan-writing`、`repo-self-update`、`technical-documentation`，并指向 `docs/agents/workflow.md` | 这是唯一每个会话都会注入的位置，能让 agent 在开工时看到该加载哪个 skill |
| 2 | CI 共享 action 增加 5 个步骤：`npm run check:shape`、`npm run check:prose`、`node scripts/audit-agent-context.mjs --check`、`npm run check:css`、`npm run check:layout`；同步注释与 description 与 `ci.yml` 注释 | 让 PR 与发版阶梯覆盖本地 `check:all` 的全部守卫，避免 PR 绿而本地红 |
| 3 | 保留 action 里已有步骤（不替换为 `check:all`），只追加缺失项 | 改动最小、说明清晰；已有重复的 typecheck/architecture 不重构 |
| 4 | 重新生成 agent-context inventory（账本会因 `AGENTS.md` 文本变化而变） | `audit-agent-context --check` 是 CI 新步骤，必须绿 |

## 2 改动面

- `AGENTS.md`：新增 skill 加载规则一条。
- `.github/actions/verify/action.yml`：新增 5 个守卫步骤 + 头注释/description 同步。
- `.github/workflows/ci.yml`：同步阶梯注释。
- `docs/audits/agent-context-inventory.generated.md`：重新生成。
- 文档面：`AGENTS.md`（另更新 CI 配置 2 处，非文档面）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `AGENTS.md` 含按任务加载 `plan-writing` / `repo-self-update` / `technical-documentation` 的规则，且 `node scripts/check-agents-budget.mjs` 通过 |
| AC2 | `.github/actions/verify/action.yml` 含全部 5 个新增步骤，description 与注释同步；`ci.yml` 注释同步；YAML 可解析 |
| AC3 | agent-context inventory 重生成且 `--check` 通过 |
| AC4 | 相关守卫（check-agents-budget、check-plans、check-skills、check-prose、check-doc-paths、check-doc-versions）与 `npm run check:all` 通过；`walkthrough.md` 写明证据并提交 |

## 4 非目标

- 不修改用户本地 git 配置、不启用 pre-commit。
- 不修 P0 的文档口径漂移（`doc-quality.md` / `core.md` / 分区数）。
- 不改通用 CI 架构、不拆 job、不新增依赖。
