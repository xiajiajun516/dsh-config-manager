# 计划工作区（docs/plans）

有明确起止的改动在 `docs/plans/` 下先写计划再动手。本文件是计划规则的唯一出处；`docs/plans/` 不在两跳文档索引分区内，规则由 `scripts/check-plans.mjs` 机检。

操作步骤见项目 skill `.dsh/skills/plan-writing/SKILL.md`；与本文件冲突时以本文件为准。

## 1. 何时写计划

- **触发**：非平凡改动（跨文件、行为变化、有方案取舍或不确定项）开工前写计划；单文件小修可免。
- **先确认**：接到需求先复述范围 / 口径 / 改动点并等用户确认；计划经确认后再改代码。
- **不补造**：历史计划保留原样，不为过去的工作补造未写过的计划。

## 2. 目录与三件套

一个计划一个目录：`docs/plans/<YYYY-MM-DD>-<slug>/`（日期为开工日，slug 为小写短横线）。

三件套文件名固定：

- `implementation_plan.md` — 目标、非目标、已核实事实 / 根因、决策与理由、改动面（含文档面）、验收标准（AC）。
- `task.md` — 可勾选任务清单，用 `[ ]` / `[/]` / `[x]`，每条带精确路径与验证条件。
- `walkthrough.md` — 改了什么、验证证据（真实命令与输出）、未验证 / 遗留；必须有状态行 `> 状态：进行中|done|stalled|abandoned`，task 全部勾完后不能仍是「进行中」。

补充产物（审计、截图、草稿）放同目录，不改三件套命名。模板在 `docs/plans/_template/`：复制该目录为 `<YYYY-MM-DD>-<slug>/` 后填写；`_template/` 本身不是计划。

## 3. 生命周期

1. **开工**：写 `implementation_plan.md` 与 `task.md`。
2. **实施**：完成一项勾一项；未完成用 `[ ]`，进行中用 `[/]`。
3. **收尾**：写 `walkthrough.md`，AC 逐条判定 PASS / FAIL / NOT VERIFIED；没跑过的不写 PASS，要写清未验证原因。
4. **完结**：目录原地保留，本轮不移动归档；被活文档继续引用的结论要抽到 `docs/architecture/` 或对应活文档，计划只作过程记录。

## 4. 历史迁移（2026-12-15）

旧名 → 新名（只改名与路径引用，未改内容）：

| 旧文件 | 新文件 |
|---|---|
| `<计划>/plan.md` | `<计划>/implementation_plan.md` |
| `<计划>/tasks.md` | `<计划>/task.md` |
| `<计划>/verify.md` | `<计划>/walkthrough.md` |
| `2026-12-11-overnight/report.md` | `2026-12-11-overnight/walkthrough.md` |
| 平铺 `2026-12-sync-2.0-rearchitecture.md` | `2026-12-02-sync-2-rearchitecture/implementation_plan.md`（目录日期取原创建日 2026-12-02） |

历史计划不强制补齐缺失的文件；2026-12-15 起新建计划按 §2 与 §5 校验。

## 5. 校验

`node scripts/check-plans.mjs`（挂在 `check:docs` → `check:all`，也进 CI 共享校验阶梯）：

- 根目录只允许 `README.md`、`_template/` 与 `<YYYY-MM-DD>-<slug>/` 计划目录，旧的平铺 `.md` 视为违规。
- 2026-12-15 起的新计划必须有 `implementation_plan.md` 与 `task.md`；`task.md` 没有未完成项（`[ ]` / `[/]`）时必须已有 `walkthrough.md`。
- 新计划一旦写了 `walkthrough.md`，必须有合法状态行；`task.md` 全勾后状态必须是 `done` / `stalled` / `abandoned`。
- `_template/` 必须三件套齐全。
