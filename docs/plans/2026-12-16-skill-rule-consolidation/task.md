# 任务清单 — 收敛 skill 与规则落点

- [x] T1 收敛 workflow 与计划规则文档
  - 接口：Consumes 现有规则文本；Produces 只留规则与指针的 workflow §1/§3/§4/§6/§8 与 README §3/§5
  - 阻塞：无
  - 步骤：基线检查 → 修改 → 复验
- [x] T2 新建 team-review skill 并收敛项目 skill
  - 接口：Consumes workflow §8 与 plan-writing 现有步骤；Produces `.dsh/skills/team-review/SKILL.md`、去重后的 plan-writing 与 repo-self-update
  - 阻塞：无
  - 步骤：基线检查 → 修改 → 复验
- [x] T3 回归守卫并收尾
  - 接口：Consumes T1/T2 改动；Produces 计划 walkthrough 与通过记录
  - 阻塞：T1, T2
  - 步骤：跑 check-plans / check-skills / check-agents-budget / check-doc-paths / check-prose / markdownlint → 重生成 agent-context 清单 → `npm run check:all` → 更新 walkthrough → 提交
