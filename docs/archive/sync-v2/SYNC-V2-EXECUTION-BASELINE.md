# Sync V2 执行基线（Execution Baseline）

> 生成：2026-12-16（Europe/Rome）｜审计基线 commit：`6006b6b3ccf6169843279dac8ccbd8be4a0d0d99`｜唯一状态源：[EXECUTION-TRACKER.md](./EXECUTION-TRACKER.md)
> 本阶段范围：只做仓库调查并新增项目规划文档；未修改任何 Sync V2 生产代码、既有测试、配置或锁文件。

## 1. 结论摘要

- 当前 HEAD、`main`、`origin/main` 与设计文档审计基线四者完全相同：`6006b6b3ccf6169843279dac8ccbd8be4a0d0d99`（`chore(docs): refresh star history chart`）。工作区干净，当前分支 `fix/conflict-clear-error-precision` 相对 `main` 0 ahead / 0 behind。
- 任务开始前**不存在** `integration/sync-v2-repair` 分支；本次已从基线 commit 新建该分支，并创建独立工作树 `.agents/worktrees/sync-v2-integration`。
- 设计文档 `SYNC-V2-REPAIR-PLAN-ROUND2.md` 只存在于 `.agents/worktrees/dsh-7bbb691e-1c4c/.tmp/`（被 `.gitignore` 忽略）。本次已连同第一轮计划复制到 `docs/sync-v2/`，使实现/评审任务可在受管仓库内读取。
- 基线有两项**既有**失败，与 Sync V2 修复改动无关：`npm run check:all` 在 `check:docs` 末尾因 `docs/audits/agent-context-inventory.generated.md` 与磁盘不一致而失败；`npm test` 7 条失败全部是 Windows 环境 `symlinkSync` 的 `EPERM`。
- 当前有 2 个未合并的外部在途 PR（#209、#208），均以 `main` 为目标，修改了本工程会触及的文件（`index.ts`、`host-diff.ts`、`executor.ts`、`host-restore.ts`、`routes/sync-v2.ts` 等）。它们**不在**本次 `main` / 集成基线内，已登记为冲突风险 B-01。
- 32 项审计问题（S-01～S-32）与 4 个假设（H1～H4）的结论尚未被 QA 独立复核；本阶段只确认了代码基线与审计基线一致（行号未漂移），未逐项重新复现。

## 2. Git 状态

### 2.1 当前工作区

| 项 | 值 |
|---|---|
| 当前分支 | `fix/conflict-clear-error-precision` |
| HEAD | `6006b6b3ccf6169843279dac8ccbd8be4a0d0d99` |
| `main` | `6006b6b3ccf6169843279dac8ccbd8be4a0d0d99` |
| `origin/main` | `6006b6b3ccf6169843279dac8ccbd8be4a0d0d99` |
| 审计基线 | `6006b6b3ccf6169843279dac8ccbd8be4a0d0d99` |
| `main...HEAD` | 0 / 0（无领先、无落后） |
| 未提交更改 | 无（`git status --porcelain` 为空） |
| 集成前是否存在 `integration/*` 分支 | 否 |
| 本次新建集成分支 | `integration/sync-v2-repair`（自 `6006b6b3`） |

### 2.2 Worktree 状态

| Worktree | 分支 | HEAD | 状态 / 说明 |
|---|---|---|---|
| `C:/Repository/DSH Config Manager` | `fix/conflict-clear-error-precision` | `6006b6b3` | 干净；主工作区。本次基线调查与测试均在此执行，未切分支。 |
| `.agents/worktrees/dsh-7bbb691e-1c4c` | `dsh-7bbb691e-1c4c` | `6006b6b3` | 干净；`.tmp/` 内有两轮计划与 8 个未受版本管理的复现测试文件（`audit-*.test.ts`、`recheck-*.test.ts`）。 |
| `.agents/worktrees/dsh-972cf0c7-47f9` | `dsh-972cf0c7-47f9` | `206e8823` | 干净；领先 `main` 1 个提交（`fix(sync): 修复非默认档案首次启动未继承历史同步配置与凭据`）；非本工程工作树，不动。 |
| `.agents/worktrees/dsh-a2569207-17a6` | `dsh-a2569207-17a6` | `5ce1e4a3` | 干净；领先 `main` 3 个提交；承载 PR #209。 |
| `.agents/worktrees/fix-sync-v2-conflict` | `fix-sync-v2-conflict` | `35c8d83c` | 干净；领先 `main` 1 个提交；承载 PR #208。 |
| `.agents/worktrees/sync-v2-integration` | `integration/sync-v2-repair` | 自 `6006b6b3` 派生 | 本次新建；承载规划文档与后续集成合并。 |

### 2.3 未合并 PR（外部在途）

| PR | 标题 | 分支 → 目标 | Head | GitHub 状态 | 与 Sync V2 修复的重叠文件 |
|---|---|---|---|---|---|
| #209 | `fix(sync): 修复非默认 Profile 下 v2 凭据作用域丢失与首次启动继承 (#207)` | `dsh-a2569207-17a6` → `main` | `5ce1e4a3` | OPEN，MERGEABLE | `src/index.ts`、`src/sync/v2/engine/host-diff.ts`、`src/sync/v2/timeline/remote-timeline.ts`、`src/sync/sync-scope*.ts` |
| #208 | `fix(sync): 修复对象级冲突裁决与远端合并中断` | `fix-sync-v2-conflict` → `main` | `35c8d83c` | OPEN，MERGEABLE | `src/sync/v2/engine/executor.ts`、`src/sync/v2/engine/host-restore.ts`、`src/routes/sync-v2.ts`、`src/sync/v2/providers/errors.ts`、客户端冲突卡片/文案 |

两者都未合入 `main`，本次集成分支也不包含它们。本工程**不修改**这两个 PR 的分支，也不替用户决定其去留。

## 3. 架构现状（基线 commit 时）

- `src/sync/v2/` 存在并与计划一致，包含 `coordinator/`、`core/`、`engine/`、`migrate/`、`model/`、`providers/`、`security/`、`state/`、`timeline/` 以及 `contracts.ts`、`view-types.ts`。本次不在此展开实现细节；实现事实由各专项 Agent 按计划 §4 的允许清单回源码核对。
- 路由与宿主接线点在 `src/routes/sync-v2.ts`、`src/index.ts`；锁工具在 `src/utils/env-lock.ts`（计划所指 `env-lock.ts:1-30` 等证据行号有效，原因是 HEAD 与审计基线一致）。
- 设计文档（已复制进受管仓库，供各任务读取）：
  - [SYNC-V2-REPAIR-PLAN-ROUND2.md](./SYNC-V2-REPAIR-PLAN-ROUND2.md)（主设计依据；自源文件复制后仅做 markdownlint 排版规范化：补齐空行、代码围栏语言、表格内管道转义，语义内容未改动）
  - [SYNC-V2-REPAIR-PLAN-ROUND1.md](./SYNC-V2-REPAIR-PLAN-ROUND1.md)（第一轮审计问题清单 S-01～S-32 与假设调查；同样仅做排版规范化后复制）
- 本次调查开始前 `docs/sync-v2/` 不存在；无任何既有 Sync V2 执行追踪或 Agent 注册文件。

## 4. 测试基线

运行环境：Windows，Node `v24.18.0`，npm `12.0.2`。以下命令均从 `package.json` 实际确认存在；结果来自基线 commit 干净工作区。

| 命令 | 存在 | 结果 | 墙钟耗时 | 说明 |
|---|---:|---:|---:|---|
| `npm run typecheck` | 是 | exit 0 | 4.0 s | 0 个类型错误 |
| `npm run typecheck:tests` | 是 | exit 0 | 3.7 s | 0 个测试类型错误 |
| `npm run arch:check` | 是 | exit 0 | 3.3 s | `no dependency violations found (872 modules, 5445 dependencies cruised)` |
| `npm run check:all` | 是 | **exit 1** | 71.3 s | 失败于 `check:docs` 的 `node scripts/audit-agent-context.mjs --check`：`docs/audits/agent-context-inventory.generated.md` 与磁盘不一致。此前 `check:shape`、`check:architecture`、`docs:lint`（118 files, 0 issues）、`check-doc-paths`（missing=0）、doc-index、doc-versions、agents-budget、prose-duplication 均通过；因链式中断，`check:css`/`check:layout` 未在该次调用中执行 |
| `npm test` | 是 | **exit 1** | 140.5 s（runner 报告 140549 ms） | `tests 8925 / pass 8897 / fail 7 / skipped 21 / cancelled 0 / todo 0`；7 条失败全为当前 Windows 环境缺符号链接权限的 `EPERM`（见下） |
| `npm run smoke` | 是 | exit 0 | 4.0 s（runner 3056.8 ms） | `pass 12 / fail 0` |

`npm test` 的 7 条失败分布在 6 个文件：

- `src/profiles/dsh-profile-manager.test.ts`（副本自包含/重指向用例）
- `src/utils/recursive-walk.test.ts`（跟随目录链接用例）
- `tests/core/restore-trust.test.ts`（symlink 化 snapshot.json → UNSAFE_PATH）
- `tests/core/snapshot-trust.test.ts`（V-06 symlink 化 snapshot.json）
- `tests/core/verify-recovery.test.ts`（W-04 symlink 化 blob）
- `tests/host/import-write-fence.test.ts`（2 条：T2 目标文件本身是 symlink、W1-1 D14 writeFile symlink:reject）

全部错误为 `Error: EPERM: operation not permitted, symlink`（本环境不具备创建符号链接的权限），未见断言逻辑失败或与 Sync V2 相关的失败。本阶段未修改测试或环境来“修复”它们。

CI 配置（`.github/workflows/ci.yml`）：`pull_request` → `main` 与 `push` → `main` 触发；Node 24；平台矩阵 `ubuntu-latest`、`windows-latest` 为硬门禁，`macos-latest` 为 `experimental: true` 观察项；验证阶梯经共享 composite action `./.github/actions/verify`；job 超时 45 分钟。此次基线未触发远端 CI。

原始输出保存在主工作区忽略目录 `.tmp/baseline-*.log`（不提交）；本表即基线结论摘要。

## 5. 审计基线差异与重新验证范围

- **代码差异：无。** 当前 HEAD、`main`、`origin/main` 均等于审计基线 `6006b6b3ccf6169843279dac8ccbd8be4a0d0d99`，因此计划引用的源码行号与结构在基线时点成立；未因代码漂移导致既有审计结论失效。
- **证据缺口（沿用第二轮计划第 8 行记录）：** 仓库内没有独立的 32 项审计报告文件；S-01～S-32 的清单来自第一轮计划 §1 表格与第二轮计划 §1/§2，复现用例仅存在于 `.agents/worktrees/dsh-7bbb691e-1c4c/.tmp/`（受 `.gitignore` 忽略，不能作为发布门禁），包括 `audit-conflict-resolve.test.ts`、`audit-noop-manifest.test.ts`、`audit-orchestration.test.ts`、`audit-providers.test.ts`、`audit-restore-path.test.ts`、`recheck-assumption3.test.ts`、`recheck-hypotheses.test.ts`、`recheck-orchestration.test.ts`。按 R-11，这些复现必须由对应任务转成受版本管理的测试并保留 S-ID/H-ID 注释。
- **需要独立重新验证的项目：** 全部 S-01～S-32 与 H1～H4 均需 QA/验收按计划 §6 的「问题 ID ↔ 测试 ↔ 最终事实断言」复核，专项 Agent 报告测试通过不能替代独立验收。尤其第二轮计划中自述的「待验证」点（证据缺口条及 R-5/R-6/R-7 中不能定位的源码断言）必须在实现前由对应任务回源码确认；任何与计划冲突的发现先登记架构评审，不得擅自改冻结契约。
- **不在本次基线内的变化：** PR #209 与 PR #208 的提交只在各自分支上，未合入 `main`，故不改变上述基线结论，但构成合并冲突风险（B-01）。

## 6. 现有问题与阻塞

| 编号 | 问题 | 影响 | 处置 |
|---|---|---|---|
| B-01 | 外部在途 PR #209（`index.ts`、`host-diff.ts` 等）与 #208（`executor.ts`、`host-restore.ts`、`routes/sync-v2.ts` 等）未合入且修改文件与本工程重叠 | 若日后它们先/后合并，T2/T3/T4A/T6/T7 会出现语义与文本冲突；不能假设这些提交已存在或已消失 | 已登记；集成基线保持 `main` 当前状态，不触碰其分支；合并到 `main` 或决定二者去留属重大架构/协作决策，届时提交用户决定 |
| B-02 | `check:all` 基线失败于 `audit-agent-context --check`（生成物与磁盘不一致） | 集成分支在更新文档后需重新生成 `docs/audits/agent-context-inventory.generated.md`；合并执行者每次改 docs 都要跑 `node scripts/audit-agent-context.mjs` | 本阶段不作为修复目标；集成分支因新增 `docs/sync-v2/` 必须同轮重新生成并提交该生成物；不夹带无关文档改动 |
| B-03 | `npm test` 基线 7 条 `EPERM symlink` 失败 | 全量测试在当前 Windows 环境不能得到全绿结论；这些失败与 Sync V2 无关 | 记录为环境限制；涉及 symlink 的专项测试需在具备符号链接权限的环境或具备跳过的条件时如实标注，不得伪造通过 |
| B-04 | 32 项独立审计报告/受管复现测试缺失（R-11） | S-ID 追溯断链；`.tmp` 测试可被随手改写 | 每个任务把对应复现转正为受管测试；QA 逐条独立验收；发布前补齐 32 项问题台账 |
| B-05 | 当前主工作区分支为 `fix/conflict-clear-error-precision`，虽与 `main` 同 commit | 若在主工作区切分支会干扰用户当前分支 | 集成与专项任务全部使用独立工作树；主工作区只做调查/只读操作 |

## 7. 本次已产出与下一步

- 已创建：分支 `integration/sync-v2-repair`；工作树 `.agents/worktrees/sync-v2-integration`；规划文档 `docs/sync-v2/`（基线、追踪、注册表及复制进受管仓库的两轮设计文档）。
- 下一步（严格按用户任务与计划顺序）：创建 T0 工作树 `sync-v2-t0-contracts` / 分支 `sync-v2/t0-contracts`，将 T0 契约冻结任务委派给专项 Agent；T0 交付后由 Architecture Reviewer 与 QA/验收 Agent 独立审核；**T0 审核通过前不启动 W1（T1/T2/T8/T9）任何生产代码任务**。
