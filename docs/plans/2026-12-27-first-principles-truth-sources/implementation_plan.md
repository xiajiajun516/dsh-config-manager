# 第一性原理治理：事实只住一处（implementation plan）

**Goal:** 让「代码事实」只由代码 / 测试持有，活文档只留判断与指针；同时收紧已经失效的机械护栏，为后续拆巨型文件铺路。

**依据：** 用户需求（2026-12-27 会话：对比 dsh-wallpaper-engine / DS-Bot / dsh-Go 后按第一性原理改进）；`AGENTS.md`「文档路标」；`docs/architecture/architecture-guardrails.md` §8「能写成机制的约束不写成文字」；`docs/architecture/core.md` §7 裁决口径；`docs/plans/README.md`；`docs/contributing/doc-maintenance.md`。

## 0 已核实事实

第一性原理：本仓库的根本约束是**用户配置零损坏**（静态类型、分层守卫、kit 围栏、WAL/锁内重算是护城河，不动）；最大的可消除成本是**同一事实的第二份副本**——副本必然漂移，而且漂了不变红。以下事实均在 `main@8ad4e22e` 实测：

1. **入门必读文档里的代码事实已大面积漂移，且全部门禁为绿。** `docs/architecture/core.md`（`docs/index.md` 指定「改代码前先读」）：
   - 写 `PLUGIN_VERSION` 当前为 `'0.1.85'`、位于 `src/index.ts:183`；实际 `'0.19.3'`、第 197 行（`Select-String src/index.ts PLUGIN_VERSION`）。
   - 写 `export const name` 在 `:177`；实际第 191 行。
   - 写巨型文件 `rollback-point.ts` 5980 行、`src/index.ts` 3811 行；实际 4901 / 2255 行（`(Get-Content <f>).Count`）。
   - 写路由合计 84 条；`src/routes/*.ts` 内 `endpoint({` 出现 105 次（口径未必等同路由数，**待确认**，真值以 `tests/route/route-parity.test.ts` 快照为准）。
   - 同期 `node scripts/audit-agent-context.mjs --check` 输出 OK；说明现有 10+ 道文档门禁守的是**路径存在与格式**，守不住**语义真值**。
2. **`file:line` 引用是最大漂移面。** 活文档（`docs/**` 去掉 `plans/`、`archive/`、`audits/`，加根目录 `DEVELOPERS.md`、`DESIGN.md`、`AGENTS.md`）中含 `\.(ts|tsx|mjs|cjs):\d+` 的行共 1410 行；集中在 `docs/architecture/{recovery,backup-restore,sync}.md`（67 / 63 / 44 行）与 `docs/evidence/*-ui-wiring.md`。
3. **文件体量棘轮已失去约束力。** `tests/file-size-ratchet.test.ts` 上限 `'src/core/rollback-point.ts': 5980`，实际 4901，留有约 1080 行回涨空间；`src/index.ts` 同理。棘轮只在上限≈实际时才生效。
4. **新巨型文件没进入架构文档视野。** 实测非测试源码前列：`rollback-point.ts` 4901、`adapters/plugin-data.ts` 2435、`index.ts` 2255、`core/plugin-data-registry.ts` 2211、`client/run-store.ts` 1914、`sync/sync-engine.ts` 1831；`core.md` §6 未提 `plugin-data*`。
5. **docs 的体量主要是计划，不是活文档。** `docs/**/*.md` 426 份里 `plans/` 占 313 份，活文档约 100 份；`node scripts/check-plans.mjs --list` 报「活跃计划 73」，其中约 64 个状态已是 `done`，只是没归档。活文档里有 22 处引用 `docs/plans/2026…` 路径。`docs/plans/archive/` 已存在，归档规则见 `docs/plans/README.md` §3.4。
6. `knip` 对 exports/types 为 `warn`（`config/knip.json`），当前 compact 输出 99 行，存量未用导出主要在 `src/sync/v2/**`。

> 更正此前会话的两处判断：① 「426 份活文档」不准确，活文档约 100 份，真正的噪声是未归档计划与 `file:line` 副本；② 「生成 ROUTE-INDEX.md」不必做——`route-parity.test.ts` 快照已是路由清单的唯一真源，再生成一份 md 就是第二份副本。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 活文档里的版本号、行号、条数、行数一律删除，改为「真源指针」（`路径:符号` 或复算命令 / 测试名） | 副本必漂（事实 1）；符号名比行号稳定得多；与 dsh-wallpaper-engine ADR-0017 同一结论，但本仓**不**引入 ADR 目录（已于 2026-12-02 退役） |
| 2 | 新增 `file:line` 棘轮，只覆盖**活架构文档**（`docs/architecture/**`、`DEVELOPERS.md`、`DESIGN.md`、`AGENTS.md`）：记基线，只许下降 | 一次清 1410 行风险大且无评审价值；棘轮与仓库既有 `file-size-ratchet` 同口径；`docs/evidence/` 是时间点快照，带行号合理，不纳入 |
| 3 | 在 `core.md` 加「功能垂线」表：业务域 → client 入口 → route 组文件 → 引擎模块 → 最小验证命令，只写路径与命令 | 借 dsh-Go 的垂线矩阵：把「两跳读文档」变成「一跳到源码」；不写数量，不会漂 |
| 4 | `file-size-ratchet` 上限收紧到当前实际值 | 恢复棘轮的约束力（事实 3），为后续拆分计划提供「只降不升」的硬底 |
| 5 | 状态为 `done` 的计划按 `docs/plans/README.md` §3.4 移入 `docs/plans/archive/`，同步改活文档引用 | 让 `--list` 只显示真正在做的事；规则已存在，只是没执行 |
| 6 | 拆巨型文件、清 knip 导出各自另开计划目录，本计划不碰运行时代码 | `docs/plans/README.md` §2「多子系统拆成多个计划」；文档治理与重构混批会让评审无法单独拒绝 |

## 2 改动面

- `docs/architecture/core.md`：删漂移事实（§1 版本与行号、§3 路由条数、§6 行数快照）→ 真源指针；新增「功能垂线」小节；§6 巨型文件改为指向 `tests/file-size-ratchet.test.ts`，不再抄数。
- `docs/architecture/{recovery,backup-restore,sync,foreign-import}.md` 等：把 `file:line` 改为 `file` + 符号名，降到棘轮基线以下（只做替换，不改结论）。
- 现有文档守卫脚本之一（落点实施时读 `scripts/check-doc-paths.mjs` 与 `scripts/check-prose-duplication.mjs` 后二选一，**不新增脚本文件**）+ 对应 `tests/*.test.ts`：新增 `file:line` 棘轮规则。
- `tests/file-size-ratchet.test.ts`：上限收紧到实测值。
- `docs/plans/<done 计划>/` → `docs/plans/archive/<同名>/`，顶部加归档行；活文档中 22 处引用同步改路径。
- 文档面：`docs/architecture/core.md`、`docs/architecture/architecture-guardrails.md` §8（登记新守卫一行）、`docs/plans/README.md`（如归档流程有偏差才改）、`CHANGELOG.md`（按 `check-changelog` 要求）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `core.md` 中不再出现版本号字面量、`src/…:<数字>` 行号、路由 / 文件行数数字；`Select-String docs/architecture/core.md '0\.1\.85'` 与 `Select-String docs/architecture/core.md '\.ts:\d+'` 均无命中 |
| AC2 | `core.md` 有「功能垂线」表，覆盖备份导出、导入应用、恢复、同步、对话回退 5 条流，每行的路径都被 `check-doc-paths` 校验通过 |
| AC3 | 新棘轮生效：在活架构文档里人为加一处 `x.ts:12` 时 `npm run check:docs` 失败；删掉后通过；基线数 ≤ 改动前实测 |
| AC4 | `file-size-ratchet` 每项上限 = 当前实测行数；任一文件加一行即红 |
| AC5 | `node scripts/check-plans.mjs --list` 的活跃计划只剩非 `done` 项；`node scripts/check-doc-paths.mjs` 通过 |
| AC6 | `npm run check:all` 0 违规；`npm test` 全绿；`git diff --stat main` 不含 `src/**` 非测试文件 |

## 4 边界 / 风险

- **行号替换写错符号**：替换时每处都要能在目标文件中 grep 到该符号；T2 步骤里逐文件核对。
- **归档破坏外部链接**：`CHANGELOG.md` 不被守卫扫描且是历史账本，不改；README / issue 外链里的计划路径会失效——可接受（计划本就是过程记录），在 walkthrough 记录。
- **`check-plans` 是否扫描 `archive/`**：实施前读 `scripts/check-plans.mjs` 确认；若扫描且对归档格式有要求，按其要求加顶部行。
- **棘轮正则误伤**：`http://host:8080`、`v1.2:3` 之类不应命中——正则限定前缀为 `.ts|.tsx|.mjs|.cjs` 后缀，测试覆盖这两种反例。
- **收紧 file-size 上限后，并行分支 rebase 冲突**：上限是单行常量，冲突易解；在 PR 正文提示。

## 5 非目标

- 不改任何运行时代码（`src/**` 非测试文件）；巨型文件拆分另开计划：`rollback-point.ts`（4901）→ 先做；`adapters/plugin-data.ts` + `core/plugin-data-registry.ts` → 其次；均需先做 State Owner 与 `spawn` 入口排查。
- 不清 knip 存量导出、不把 exports 升为 `error`（另开计划，集中在 `src/sync/v2/**`）。
- 不改写 `docs/evidence/` 的行号（时间点快照）。
- 不新增 ADR 目录、不生成 ROUTE-INDEX、不引入多子包结构（与本仓「单包双面」定位不符，见 `core.md` §7.1 优先序）。
- 不做「统一写操作确认载体」：此前会话的建议未经代码核实，需先单独调研 `src/client/` 现状再决定是否立项。
