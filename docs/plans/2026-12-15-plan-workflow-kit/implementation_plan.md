# 计划工作流最小闭环：三件套命名对齐与历史迁移

**Goal:** 把 `docs/plans/` 的写计划流程对齐 OpsFlow 的三件套命名（`implementation_plan.md` / `task.md` / `walkthrough.md`），迁移已有历史计划并更新引用，用规则、模板和脚本形成最小闭环。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | 现有计划：`2026-12-07-plugin-data-sync/`、`2026-12-08-closing-round/`、`2026-12-08-ui-rebuild/` 用旧三件套名 `plan.md` / `tasks.md` / `verify.md`；`2026-12-11-overnight/report.md` 只有报告；`2026-12-sync-2.0-rearchitecture.md` 是平铺计划（创建于 2026-12-02） |
| 2 | `docs/plans/` 不在两跳文档索引分区内，无 README、无模板、无机检；`docs/contributing/doc-maintenance.md` §8 仍写着不允许八分区外的新目录（已与现状不符） |
| 3 | `AGENTS.md` 当前 7056 B / 硬上限 12288 B，规则 24 / 36 条，有插入空间 |
| 4 | `npm run check:docs` 已串起 `docs:lint`、`check-doc-paths`、`check-doc-versions`、`check-agents-budget`、`check:prose`、`audit:context --check`，新守卫可同链挂入 |
| 5 | 旧计划名在 `docs/evidence/`、`src/sync/v2/contracts.ts`、`config/playwright.config.ts`、`docs/plans/2026-12-08-ui-rebuild/audit/` 与计划正文内有引用 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 沿用 OpsFlow 固定名：`implementation_plan.md` / `task.md` / `walkthrough.md` | 用户明确要求对齐名字；固定名可被脚本检查 |
| 2 | 历史目录只迁移已有文件，不补造缺失件；`report.md` → `walkthrough.md`；平铺计划 → `<同名目录>/implementation_plan.md` | 不伪造历史；保持路径可追踪 |
| 3 | 2026-12-15 起的新计划强制：`implementation_plan.md` + `task.md` 必在；`task.md` 无未完成项时必须有 `walkthrough.md` | 开工时不强迫写空 `walkthrough.md`，收尾可机检 |
| 4 | 计划规则单一来源是 `docs/plans/README.md`，`AGENTS.md` 只放一行硬边界 | 符合本仓「AGENTS 只放判据 + 指针」的分层 |
| 5 | 不做归档移动，不在本轮引入 pre-commit / CI 新步骤 | 最小闭环先覆盖规则、模板、迁移、机检 |

## 2 改动面

- 新增 `docs/plans/README.md` 与 `docs/plans/_template/` 三件套模板。
- 文档面：`docs/plans/README.md`、`docs/index.md`、`docs/contributing/doc-maintenance.md`（另同步 `AGENTS.md` 一条）。
- 新增 `scripts/check-plans.mjs`、`tests/check-plans.test.ts`，接入 `package.json` 的 `check:docs`。
- 迁移：三个目录的三件套文件名、`2026-12-11-overnight/report.md`、平铺同步计划；同步所有指向旧路径的引用。
- 规则同步：`AGENTS.md` 加一行；`docs/index.md`、`docs/contributing/doc-maintenance.md` 登记计划工作区与守卫。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `docs/plans/` 下存在 `README.md` 和 `_template/` 三件套，本次计划自身按新三件套命名 |
| AC2 | 旧三件套名与平铺计划文件均已迁移，仓内不再有指向旧文件名的有效引用；`check-doc-paths` 通过 |
| AC3 | `check-plans` 能拦截坏目录名、缺件、旧的平铺计划与不完整模板；单测覆盖这些边界；已挂进 `check:docs` |
| AC4 | `AGENTS.md` 新增「先复述再写计划」硬边界且预算校验通过；`docs/index.md` 与 `doc-maintenance.md` 不再与现状矛盾 |
| AC5 | `npm run typecheck`、相关测试与 `npm run check:all` 通过（失败则如实记入 walkthrough） |

## 4 非目标

- 不改变任何历史计划的技术结论与状态判定。
- 不补齐历史计划缺失的三件套文件，不迁移到 `archive/`。
- 不改用户级 `~/.dsh/AGENTS.md` 或全局技能配置。
