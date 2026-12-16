# docs/agents/ — 协作与技能配置

给 agent（和接手的人）的仓库级流程，和 `AGENTS.md` 互补：`AGENTS.md` 放硬判据，这里放**怎么操作**。

| 文档 | 内容 |
|---|---|
| `issue-tracker.md` | issue tracker 选型（GitHub Issues）、四个位置（kind）与各自标签/正文形状、`## 进度`、评论免责声明与关闭三类、`gh` 子 issue/依赖操作、本仓附加约定（回复队列与 CHANGELOG） |
| `triage-labels.md` | 原生 Issue Type 分类（`Task`/`Bug`/`Feature`）与状态（`needs-triage`/`needs-info`/`ready-for-*`/`wontfix`/`awaiting-release`/`fixed`）、分区与优先级标签、Dependabot 标签、已停用词汇（`wayfinder:*`、`confirmed`、GitHub 默认标签） |
| `domain.md` | 领域文档布局（single-context：根 `GLOSSARY.md` + `docs/architecture/`）、什么时候写词条、决策往哪落 |
| `workflow.md` | 开发流程与自更新协议：复述确认 → 查事实 → 写计划 → 隔离 TDD 实施 → 质量门 → 收尾归档；文档 / 规则 / skill 的可维护范围、触发条件、自检与当前项目 skill 表 |

## 加一条

新增协作流程 → 本区一份独立 md + 本表一行；只有「必须 / 绝不 + 判据」才回 `AGENTS.md`。

## 不变量

- 本区文档不复制 `AGENTS.md` 规则正文，只写流程与命令。
- 新增本区文档：本表加一行；`docs/index.md` 通过本区 README 两跳可达。
