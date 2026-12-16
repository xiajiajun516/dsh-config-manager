# Walkthrough — GitHub issue 类型与标签体系重建

> 状态：done

## 1 改动

- `.github/ISSUE_TEMPLATE/{bug_report,feature_request,ui_bug}{,.en}.yml`：删除分类标签；bug/feature 模板 `labels: ["needs-triage"]`，ui 模板 `labels: ["ui", "needs-triage"]`。
- `.github/workflows/issue-labeler.yml`：从「按前缀打标签」改为「按前缀设置原生 Issue Type」：`[Bug]`→Bug、`[Feature]`→Feature、`[UI]` 只加 `ui` 标签不设 type、多前缀 Bug 优先、无前缀不设且不动已有 type；保留 opened / edited(仅标题) / reopened 触发与标题变化过滤；type id 运行时按名字查，不硬编码。
- `.github/workflows/issue-triage.yml`：复核无需改动（仍保留欢迎评论 + `needs-triage`）。
- GitHub 远端：先快照 29 个标签、111 条 issue、2 个 open PR 到 `.tmp/github-label-migration/`；删除全部 29 个标签，重建 19 个（状态 6 + 分区 7 + 优先级 3 + Dependabot 3）；迁移历史 issue：旧 `bug` 标签或 `[Bug]` 前缀 → type Bug，旧 `enhancement` 标签或 `[Feature]` 前缀 → type Feature（Bug 优先），同名状态/分区标签挂回，`confirmed`/`wayfinder:*`/GitHub 默认标签丢弃。
- 文档与 skill：`docs/agents/triage-labels.md`（重写为 type + 状态/分区/优先级/Dependabot 词汇）、`docs/agents/issue-tracker.md`（移除 wayfinder 地图/工单段与 map/map-ticket kind，改 type 列）、`docs/agents/README.md`、`docs/agents/workflow.md`（补登记 `issue-intake-response` skill）、`README.md`、`README.zh-CN.md`、`docs/out-of-scope/README.md`（enhancement → Feature）、`.dsh/skills/issue-intake-response/SKILL.md`（分类改原生 type、去 confirmed、fixed 作为状态、自检命令加 issueType）。`.dsh/issue-ledger.md` 经检查无旧词汇，未改。`docs/audits/agent-context-inventory.generated.md` 由 `node scripts/audit-agent-context.mjs` 重新生成（新增 issue-intake-response 条目并更新体量统计）。
- 未提交：本轮改动留在工作区。工作区另有他人未提交的无关改动（`AGENTS.md`、`scripts/check-plans.mjs`、`docs/plans/*` 等），本轮未触碰。（注：另一同名无关目录 `docs/plans/2026-12-16-superpowers-workflow-gates/` 非本计划。）

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 标签清单 | `node .tmp/github-label-migration/verify.mjs` | PASS：19 个标签，名字与清单一致；无 bug/enhancement/confirmed/wayfinder/GitHub 默认标签 |
| 原生 Issue Type | 同上（GraphQL `issueTypes`） | PASS：仅 `Bug, Feature, Task` |
| 历史 issue 迁移 | 同上（全量 111 条逐条核对） | PASS：111 条中 106 条有 type（Bug 80 / Feature 26），5 条保持空；183 个同名标签挂回；problems=0 |
| 模板 YAML | `node -e "... YAML.parse ..."` 6 份模板 | PASS：全部解析成功，labels 符合预期 |
| 工作流 YAML/脚本 | `YAML.parse` + 抽取 `run` 到 `.tmp/github-label-migration/labeler-step.sh` 后 `bash -n` | PASS：解析成功，exit 0 |
| GraphQL 查询形状 | 用 workflow 同一 query 查 issue #207 | PASS：返回 issue id、`issueType.name=Bug` 与 3 个 issueTypes |
| 文档 lint | `npm run docs:lint --silent` | PASS：0 issues in 0 files |
| skill 守卫 | `node scripts/check-skills.mjs` | PASS：5 个项目 skill，OK |
| 文档路径 | `node scripts/check-doc-paths.mjs` | PASS：missing=0，partitions 8/8 |
| 全量门禁 | `npm run check:all` | PASS：`EXIT=0`（shape / architecture / docs / css / layout / typecheck 全过；此前两次失败分别因 walkthrough 状态行未填、表格单元格未收尾，修正后通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `gh label list` 19 个，verify.mjs `labelSetOk=true` |
| AC2 | PASS | issueTypes 仅 Task / Bug / Feature |
| AC3 | PASS | 6 份模板 YAML 解析通过；issue-labeler.yml YAML + bash -n 通过；GraphQL 查询实测通过（Actions 真实触发见「未验证」） |
| AC4 | PASS | verify.mjs 全量 111 条 errors=0，type 与恢复标签逐条吻合 |
| AC5 | PASS | grep 旧词汇（enhancement / confirmed / wayfinder）仅剩 triage-labels.md 的「已停用/说明」、skill 的「没有 confirmed」与 triage-labels 的 Feature 映射角色名；docs lint 0 |
| AC6 | PASS | 见 §2 全量门禁；首次失败原因是 walkthrough 状态行与表格未收尾，非违规 |

## 4 未验证 / 遗留

- **Actions 真实触发 NOT VERIFIED**：本机无法模拟 GitHub Actions `issues` 事件，未实发 issue 验证自动设 type / 加 ui 标签；已用同一 GraphQL query 实测接口可用，`updateIssueIssueType` 在历史迁移中批量实测成功，脚本通过 `bash -n`。合并后建议开一条测试 issue 核对。
- **外部 deck 工具**：`deck_issue_create` / `deck_issue_get` 等仓库外工具仍可能按旧 kind（map/map-ticket）或旧标签工作；`kind=bug` 若仍写 `bug` 标签会静默失效，需另行更新（不在本仓库范围）。
- **GitHub 限流**：迁移中途遇到 HTTP 502 与 secondary rate limit 403，重试后完成；最终全量校验 problems=0。
- **5 条无 type 的历史 issue**：原无 bug/enhancement 标签且无 `[Bug]/[Feature]` 标题前缀，按决策保持空。
- **open PR**：迁移前 2 个 open PR 均无标签，无需恢复；已关闭 PR 上的旧标签随删除清除（不影响未来 release notes）。
