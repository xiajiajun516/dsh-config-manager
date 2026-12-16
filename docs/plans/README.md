# 计划工作区（docs/plans）

有明确起止的改动在 `docs/plans/` 下先写计划再动手。本文件是计划规则的唯一出处；`docs/plans/` 不在两跳文档索引分区内，规则由 `scripts/check-plans.mjs` 机检。

整体开发流程与自更新协议见 `docs/agents/workflow.md`；操作步骤见项目 skill `.dsh/skills/plan-writing/SKILL.md`；与本文件冲突时以本文件为准。

## 1. 何时写计划

- **触发**：非平凡改动（跨文件、行为变化、有方案取舍或不确定项）开工前写计划；单文件小修可免。
- **先确认**：接到需求先复述范围 / 口径 / 改动点并等用户确认；计划经确认后再改代码。
- **不补造**：历史计划保留原样，不为过去的工作补造未写过的计划。

## 2. 目录与三件套

一个计划一个目录：`docs/plans/<YYYY-MM-DD>-<slug>/`（日期为开工日，slug 为小写短横线）。

三件套文件名固定：

- `implementation_plan.md` — 目标、依据（需求 / spec 与适用规则的指针，不复述）、非目标、已核实事实 / 根因、决策与理由、改动面（含文档面）、验收标准（AC）、边界 / 风险。
- `task.md` — 可勾选任务清单，用 `[ ]` / `[/]` / `[x]`，每条带精确路径与验证条件；多任务 / 团队计划在任务下缩进写接口与步骤（见下）。
- `walkthrough.md` — 改了什么、验证证据（真实命令与输出）、未验证 / 遗留；必须有状态行 `> 状态：进行中|done|stalled|abandoned`，task 全部勾完后不能仍是「进行中」。

补充产物（审计、截图、草稿）放同目录，不改三件套命名。模板在 `docs/plans/_template/`：复制该目录为 `<YYYY-MM-DD>-<slug>/` 后填写；`_template/` 本身不是计划。

### 团队协作（`team.md`）

仅团队协作（多人 / 多 worktree）的计划需要本文件（模板 `docs/plans/_template/team.md`），与三件套同目录：

- `team.md`：用 Markdown 表格为每名员工声明 `员工`、`worktree`、`工作范围` 三列（至少一行成员，每格非空，员工不重名）；worktree 写清路径或分支（如 `.agents/worktrees/foo`（分支 `feat/foo`）；只写一个孤立的 `foo` 会被校验拒绝），工作范围写清负责的目录、文件或阶段与边界。
- `task.md`：每条任务行（`- [ ]` / `[/]` / `[x]`）还必须写明负责员工 `@<员工名>`（须出现在 `team.md`）与可追踪进度 `进度：…`（当前状态、commit 或证据路径），例如：
  `- [ ] T1 @<员工>：<任务描述与验证条件>｜进度：<可追踪证据>`
- 非团队计划不需要 `team.md`，`task.md` 保持普通清单格式。

### 任务粒度与接口

- **右尺寸**：一个任务 = 最小可独立测试、值得单独评审的交付单元；配置 / 脚手架 / 文档并入对应交付任务，不单独拆任务。只有评审可能只拒一个而放过邻项时才拆。
- **多子系统**：需求覆盖多个独立子系统时拆成多个计划目录，每个计划独立可交付，不把一个计划目录混成多条无关主线。
- **接口**：多任务 / 团队计划在每个任务行下缩进写 `- 接口：Consumes <上游签名 / 类型>；Produces <本任务产出>`；团队计划接口必填，且必须同时含 Consumes 与 Produces（`check-plans` 校验）。不需要接口的任务写 `Consumes 无；Produces 无`。
- **TDD 步骤**：代码任务在任务行下缩进写 `- 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交`；纯文档 / 配置任务用 `基线检查 → 修改 → 复验` 代替。步骤是说明文本，**不要**另起 `- [ ]` 勾选项，否则会被任务计数与团队校验当成独立任务。
- **阻塞与竖直切片**：大型 / 团队计划的每个任务块缩进写 `- 阻塞：无` 或 `- 阻塞：T1, T2`（团队计划必填，`check-plans` 校验）；任务切成可独立验证的竖直切片，不按层横切；跨处机械重构用 expand–contract（先并存新旧两形 → 分批迁移调用点保持绿 → 删除旧形）。

## 3. 生命周期

1. **开工**：写 `implementation_plan.md`（含 `- 文档面：…`、依据、边界 / 风险）与 `task.md`，并按项目 skill `plan-writing` 的完稿自审清单过一遍。
2. **实施**：大改在独立分支或 worktree 进行，先补失败测试再实现；完成一项勾一项；未完成用 `[ ]`，进行中用 `[/]`；事实或范围变了回写计划。
3. **收尾**：写 `walkthrough.md`，AC 逐条判定 PASS / FAIL / NOT VERIFIED；没跑过的不写 PASS，要写清未验证原因。
4. **归档**：计划结束后可整体移入 `docs/plans/archive/<同名目录>/`（不强制）；正文不改写，只在文件顶部加一行 `> 归档于 <YYYY-MM-DD>；状态：<done|stalled|abandoned>`；续做停摆计划时新建目录并引用旧档，不复活归档文件。被活文档继续引用的结论要抽到 `docs/architecture/` 等活文档，计划只作过程记录。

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

**2026-12-16 迁移（架构区一次性计划类文档）**：`docs/architecture/p0-remediation-{plan,plan-review,ledger,phase1b-dispatch}.md` → `docs/plans/2026-12-05-p0-remediation/` 同名文件；`docs/architecture/data-dirs-v3-migration-plan.md` → `docs/plans/2026-12-05-data-dirs-v3-migration/data-dirs-v3-migration-plan.md`；`docs/architecture/client-dependencies.md` → `docs/plans/2026-11-08-client-dependencies/client-dependencies.md`。只换位置并同步引用，未改正文结论。

## 5. 校验

`node scripts/check-plans.mjs`（挂在 `check:docs` → `check:all`，也进 CI 共享校验阶梯）：

- `node scripts/check-plans.mjs --list` 列出活跃计划（不含 archive）及其 `walkthrough.md` 状态与 `task.md` 完成数。
- 根目录只允许 `README.md`、`_template/`、`archive/` 与 `<YYYY-MM-DD>-<slug>/` 计划目录，旧的平铺 `.md` 视为违规。
- 2026-12-15 起的新计划必须有 `implementation_plan.md` 与 `task.md`；`implementation_plan.md` 必须有 `- 文档面：…` 行，行内反引号点名的 `.md` 必须存在（可写「无」）。
- `task.md` 没有未完成项（`[ ]` / `[/]`）时必须已有 `walkthrough.md`。
- 新计划一旦写了 `walkthrough.md`，必须有合法状态行；`task.md` 全勾后状态必须是 `done` / `stalled` / `abandoned`。
- `archive/` 只允许 `README.md` 与归档计划目录；历史归档只校验命名；2026-12-15 起的归档计划必须三件套齐全且状态为 `done` / `stalled` / `abandoned`。
- 带 `team.md` 的计划：`team.md` 必须有「员工 / worktree / 工作范围」表且至少一名成员，worktree 单元格必须含路径或分支说明（`/`、`\`、`branch` 或 `分支`）；`task.md` 每条任务必须有 `team.md` 内的 `@员工` 与非空的 `进度：…`。
- 带 `team.md` 的计划：`task.md` 每个任务块还必须含缩进的 `接口：` 行且同时含 `Consumes` 与 `Produces`。
- 带 `team.md` 的计划：`task.md` 每个任务块还必须含缩进的 `阻塞：` 行（`无` 或任务编号）。
- `_template/` 必须三件套齐全且含 `team.md` 模板。
