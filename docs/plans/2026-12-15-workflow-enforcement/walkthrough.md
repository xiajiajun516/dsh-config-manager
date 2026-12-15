# Walkthrough — 提高 workflow 遵守率

> 状态：done

## 1 改动

- `AGENTS.md`「全局红线与验证」新增一条：按任务加载项目 skill——写计划用 `plan-writing`、改规则 / skill 用 `repo-self-update`、文档审计用 `technical-documentation`，流程指向 `docs/agents/workflow.md`。这是每个会话自动注入的位置。
- `.github/actions/verify/action.yml` 补齐与本地 `check:all` 的差距，新增 5 步：
  - `Repo shape guard`：`npm run check:shape`
  - `Prose duplication guard`：`npm run check:prose`
  - `Agent context inventory guard`：`node scripts/audit-agent-context.mjs --check`
  - `CSS guard`：`npm run check:css`
  - `Layout guard`：`npm run check:layout`
  同步更新 action 头注释与 description。
- `.github/workflows/ci.yml` 的阶梯注释同步。
- 因 `AGENTS.md` 文本变化，重新生成 `docs/audits/agent-context-inventory.generated.md`（115 文件）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| AGENTS 预算 | `node scripts/check-agents-budget.mjs` | PASS：`7617 B / 12288 B；条数 26 / 36；指针 31 条；OK` |
| YAML 可解析 | `node --input-type=module -e "…yaml.load…"` 解析 action.yml 与 ci.yml | PASS：两个文件 YAML OK |
| 上下文盘点 | `node scripts/audit-agent-context.mjs --check` | PASS：115 文件一致 |
| 相关守卫 | `check-prose-duplication`、`check-plans`、`check-skills`、`check-doc-paths` | 全部 PASS（plans 11 个、skills 4 个、paths missing=0） |
| 全量门 | `npm run check:all` | PASS，exit 0（含 shape / architecture / docs 全链 / css / layout / typecheck） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `AGENTS.md` 新增规则点名 3 个 skill 并指向 workflow；预算校验通过（7617 B，26/36 条） |
| AC2 | PASS | action.yml 含 5 个新增步骤，description 与头注释同步；YAML 解析通过；`ci.yml` 注释同步 |
| AC3 | PASS | agent-context inventory 重生成（115 文件）且 `--check` 通过 |
| AC4 | PASS | 各相关守卫与 `npm run check:all` 全部通过；walkthrough 已写并提交 |

## 4 未验证 / 遗留

- 远端 GitHub Actions 未实际触发（未 push、未开 PR）；新增步骤只在本地按同一命令验证并确认 YAML 可解析。
- 本地 `core.hooksPath` 仍未启用（本次不改用户本地 git 配置）。
- 未跑全量 `npm test`（本轮只改 AGENTS、CI 配置、清单与计划文档）。
