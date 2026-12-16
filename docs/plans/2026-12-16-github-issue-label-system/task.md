# 任务清单 — GitHub issue 类型与标签体系重建

- [x] T1 快照 GitHub 现状（标签、issue 的 labels/type）到本地证据文件，供迁移核对与回滚｜验证：快照文件存在且含全部 issue 与标签数（`.tmp/github-label-migration/`：29 标签、111 issue、2 open PR）
- [x] T2 更新 6 份模板 `labels:`：`.github/ISSUE_TEMPLATE/bug_report.yml`、`bug_report.en.yml` → `["needs-triage"]`；`feature_request.yml`、`feature_request.en.yml` → `["needs-triage"]`；`ui_bug.yml`、`ui_bug.en.yml` → `["ui", "needs-triage"]`｜验证：grep 无 bug/enhancement 分类标签残留 + YAML 解析通过
- [x] T3 改写 `.github/workflows/issue-labeler.yml`：按标题前缀设置原生 Issue Type（GraphQL `updateIssueIssueType`，运行时按名字查 type id），`[UI]` 只加 `ui` 标签，保留 opened/edited(标题)/reopened 与标题变化过滤｜验证：YAML 解析通过、`bash -n` 通过、GraphQL query 实测可用
- [x] T4 检查 `.github/workflows/issue-triage.yml` 文案是否需要同步（保留评论 + `needs-triage`）｜验证：无旧词汇，无需改动
- [x] T5 删除 GitHub 全部 29 个标签并创建 19 个新标签（状态 6 / 分区 7 / 优先级 3 / Dependabot 3），沿用旧标签颜色与描述，新标签定义颜色与描述｜验证：`gh label list` 恰好 19 个且与清单一致
- [x] T6 迁移历史 issue：`bug`→type Bug、`enhancement`→type Feature（都有取 Bug）；同名状态/分区标签挂回；丢弃 `confirmed`/`wayfinder:*`/默认标签｜验证：全量核对 111 条 0 异常（`verify.mjs`）
- [x] T7 同步文档与 skill：`docs/agents/triage-labels.md`、`docs/agents/issue-tracker.md`（移除 wayfinder 段与 map/map-ticket kind）、`docs/agents/README.md`、`docs/agents/workflow.md`（登记 issue-intake-response）、`README.md`、`README.zh-CN.md`、`.dsh/skills/issue-intake-response/SKILL.md`、`docs/out-of-scope/README.md`｜验证：grep 无旧词汇 + docs lint 0 + check-skills OK
- [x] T8 跑校验：`node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs`、`node scripts/check-agents-budget.mjs`、`npm run check:all`｜验证：全部 0 违规
- [x] T9 写 `walkthrough.md`，AC 逐条判定｜验证：状态行与全勾一致
