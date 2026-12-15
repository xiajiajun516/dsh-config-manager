# 计划工作流加固：归档流转与文档面机检

**Goal:** 把 OpsFlow 计划流程里还没落地的两块补齐：已结束计划的归档流转规则与守卫；新计划 `implementation_plan.md` 的文档面声明机检（文档面里点名的 `.md` 必须存在）。

## 0 已核实事实

| # | 事实 |
|---|---|
| 1 | `docs/plans/README.md` 当前写「完结目录原地保留，本轮不移动归档」，没有 `archive/` 概念；`scripts/check-plans.mjs` 的根目录白名单只允许 `README.md`、`_template/` 与计划目录 |
| 2 | `docs/plans/_template/implementation_plan.md` 已有「文档面」字段，但 `scripts/check-plans.mjs` 不检查它是否存在，也不校验其中引用的文档是否真实存在 |
| 3 | 已提交的两个新计划（`2026-12-15-plan-workflow-kit`、`2026-12-15-plan-workflow-followup`）中，前者还没有文档面行，后者有 |
| 4 | 现有 `tests/check-plans.test.ts` 覆盖 11 条用例，`node scripts/check-plans.mjs` 与 `npm run check:all` 当前均为绿 |

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增 `docs/plans/archive/`，归档只允许 `<YYYY-MM-DD>-<slug>/` 计划目录与 `archive/README.md`；归档目录不改名，正文不改写，只在文件顶部加一行归档注记 | 对齐 OpsFlow 的归档形态，不引入额外索引 |
| 2 | 归档是可选动作；新计划（2026-12-15 起）归档时必须三件套齐全、`walkthrough.md` 状态为 `done` / `stalled` / `abandoned`；历史归档只校验目录名 | 不伪造历史；归档不代表可缺验收记录 |
| 3 | 新计划 `implementation_plan.md` 必须有一行 `- 文档面：…`；行内反引号中的 `.md` 路径必须存在（可写「无」） | 文档面不能只停留在模板；机检存在性，不强迫写死具体格式 |
| 4 | 同步更新模板说明、README、项目 skill 与单测；不改既有历史计划内容 | 最小改动，规则与机制同源 |

## 2 改动面

- `scripts/check-plans.mjs`：归档目录扫描与校验、文档面声明与引用存在性校验。
- `tests/check-plans.test.ts`：补归档、文档面缺失/路径不存在的用例，更新现有夹具。
- `docs/plans/README.md`、`docs/plans/archive/README.md`、`docs/plans/_template/implementation_plan.md`、`.dsh/skills/plan-writing/SKILL.md`。
- `docs/plans/2026-12-15-plan-workflow-kit/implementation_plan.md`：补文档面行使其符合新机检。
- 文档面：`docs/plans/README.md`；不改 `AGENTS.md` 与 `docs/index.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 新计划缺 `- 文档面：` 行或文档面引用了不存在的 `.md` 时，`check-plans` 报错；写「无」通过；历史计划豁免 |
| AC2 | `docs/plans/archive/README.md` 存在；归档目录只允许 `README.md` 与 `<YYYY-MM-DD>-<slug>/`；新计划归档缺件或状态仍为「进行中」报错；历史归档只校验目录名 |
| AC3 | README、模板与 skill 同步归档与文档面规则；`2026-12-15-plan-workflow-kit` 计划补齐文档面行 |
| AC4 | 单测覆盖上述边界；`npm run typecheck:tests`、`node scripts/check-plans.mjs` 与 `npm run check:all` 通过 |

## 4 非目标

- 不实际移动任何现有计划到 `archive/`（归档是可选动作，由计划 owner 决定）。
- 不引入新依赖、新 CI job 或 Git hook。
- 不改历史计划的技术结论与既有验收状态。
