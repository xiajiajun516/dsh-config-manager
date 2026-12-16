# 任务清单 — PR 文档与提交 PR skill

- [x] T1 PR 流程文档、模板与索引
  - 接口：Consumes 现有四段模板与 `pr` skill 写法；Produces `docs/contributing/pr-workflow.md`、更新后的 `.github/PULL_REQUEST_TEMPLATE.md`、contributing README 与 docs/index 登记
  - 阻塞：无
  - 步骤：基线检查 → 修改 → 复验
- [x] T2 `pr-submit` skill 与入口登记
  - 接口：Consumes PR 文档规则与模板四段；Produces `.dsh/skills/pr-submit/SKILL.md`、workflow §1/§4 与 AGENTS 入口
  - 阻塞：T1
  - 步骤：基线检查 → 修改 → 复验
- [x] T3 守卫回归与收尾
  - 接口：Consumes T1/T2 改动；Produces 计划 walkthrough 与通过记录
  - 阻塞：T1, T2
  - 步骤：跑 check-plans / check-skills / check-agents-budget / check-doc-paths / check-prose / markdownlint → 重生成 agent-context 清单 → `npm run check:all` → 更新 walkthrough → 提交
