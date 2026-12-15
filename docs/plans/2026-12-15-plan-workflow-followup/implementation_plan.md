# 计划工作流后续完善：skill 发现、验收状态机检与 CI 接入

**Goal:** 在最小闭环基础上补齐三处缺口：agent 可自动发现项目级写计划 skill、walkthrough 状态可机检、`check-plans` 在 CI 的共享校验阶梯里真实运行。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | CI 走共享 composite action `.github/actions/verify/action.yml`，目前依次跑 typecheck、typecheck:tests、test、architecture、build、bundle guard、AGENTS budget、docs:lint、check-doc-paths、check-doc-versions、pack，**没有** check-plans |
| 2 | `scripts/audit-agent-context.mjs` 只硬编码纳入 `.dsh/skills/changelog-writing/SKILL.md`；新增项目 skill 不会进入盘点清单 |
| 3 | `scripts/check-plans.mjs` 当前只检查文件是否存在：新计划 task 勾完后要求 `walkthrough.md` 存在，但不检查状态行，也不校验状态值 |
| 4 | `.dsh/skills/changelog-writing/SKILL.md` 证明项目级 skill 可由 DSH 自动发现；frontmatter 只有 `name` 与 `description` |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增 `.dsh/skills/plan-writing/SKILL.md`，只放操作步骤与触发语，规则仍以 `docs/plans/README.md` 为唯一出处 | 让 agent 在写计划/收尾时自动加载可执行步骤，不复制规则正文 |
| 2 | `audit-agent-context.mjs` 改为自动发现 `.dsh/skills/*/SKILL.md`，不再逐个硬编码 | 以后加 skill 不会漏盘点 |
| 3 | 新计划一旦写了 `walkthrough.md`，必须有 `> 状态：（进行中\|done\|stalled\|abandoned）` 状态行；`task.md` 无未完成项时状态必须是 `done` / `stalled` / `abandoned` | 状态是生命周期口径，写死格式后可以机检；历史计划仍豁免 |
| 4 | 模板增加「文档面」字段，README 与 skill 同步说明 | 复用 OpsFlow「计划里带文档面清单」的做法，避免收尾漏改活文档 |
| 5 | CI 在 Doc path guard 之后加 Plan kit guard（`node scripts/check-plans.mjs`），共享 action 同时服务 PR 与发版 | 机制不只在本地 `check:all`，PR 与发版都被拦 |

## 2 改动面

- 新增 `.dsh/skills/plan-writing/SKILL.md`。
- 修改 `scripts/check-plans.mjs`、`tests/check-plans.test.ts`、`scripts/audit-agent-context.mjs`。
- 修改 `docs/plans/README.md`、`docs/plans/_template/implementation_plan.md`。
- 修改 `.github/actions/verify/action.yml` 与 `.github/workflows/ci.yml` 的步骤注释。
- 重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 文档面：`docs/plans/README.md`（规则）、`docs/contributing/doc-maintenance.md` 无需改结构；`AGENTS.md` 不改。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `.dsh/skills/plan-writing/SKILL.md` 存在且 frontmatter 合规；`audit-agent-context` 列出所有项目 skill；inventory 检查通过 |
| AC2 | `check-plans` 能拦截缺状态行、状态行非法、task 已全勾但状态仍为「进行中」；历史计划不受影响；单测覆盖 |
| AC3 | 三件套模板含「文档面」；`docs/plans/README.md` 写明 skill 与状态机检 |
| AC4 | CI 共享 action 含 `node scripts/check-plans.mjs` 步骤；PR 与发版都走同一阶梯 |
| AC5 | `typecheck`、`typecheck:tests`、相关单测与 `npm run check:all` 通过（失败如实写入 walkthrough） |

## 4 非目标

- 不引入 Git hooks、新 CI job 或归档迁移。
- 不改历史计划内容与既有 walkthrough 文本。
- 不改用户级 `~/.dsh` 配置。
