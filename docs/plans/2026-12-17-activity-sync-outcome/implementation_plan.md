# 活动页同步卡片按真实结果显示（implementation plan）

**Goal:** 活动页的同步卡片不再把截断日志当作全量结果计数；同步有失败/冲突时显示「失败」而不是「已完成」，并直接列出失败分区与未裁决冲突数。

**依据：** 用户 2026-12-17 选择「修活动页展示口径」；现场为 web profile 的 `sync-v2-run` 卡片：`失败 289 · 跳过 211 · 成功 0` 实为 500 行截断日志尾部（289 条 `✗ … content-conflict` + 211 条 `– …`），实际 `skills` 任务失败（1604 条 open `delete-vs-modify` 冲突），卡片却显示「已完成」。适用规则：`docs/architecture/client-ui-rules.md`、`docs/architecture/sync-rules.md`、根 `AGENTS.md`、`docs/plans/README.md`。

## 0 已核实事实

- `RunRegistry` 日志封顶 `MAX_RUN_LOG_LINES = 500`（`src/core/run-registry.ts:89`、`:251-265`）；`runCards` 对任何 `run.log` 做 `buildImportLogModel` 并直接用 `counts`（`src/ui/runs-view.ts:247-282`）。本次手动同步的 `run.log` 尾部正好 289 条 `✗ … — content-conflict` + 211 条 `– …` = 500 行，被卡片显示成「失败 289 / 跳过 211」。
- web profile（PID 12408，`sync/` 目录）的 `sync/v2/conflicts.json` 有 1604 条 open `delete-vs-modify` 冲突，全部在 `skills`；`sync/v2/unlanded.json` 为 `skills` 18 轮。本地 `~/.dsh/skills` 122 个文件，`~/.dsh/skills-archive` 1954 个文件（12/14 23:31），基线 `skills` 有 2074 个对象；这 1604 个冲突是本机删除/归档旧技能、而远端相对祖先有改动导致的真实未裁决冲突（本计划不自动裁决数据）。
- `POST /sync/v2/run` 经 `withMutationGate('sync-v2-run')` → `runTrackedMutation` → `trackOperation` 登记 `operation` run；请求返回 200 时 `trackOperation` 固定 `runs.finish(runId, { op })`，因此即使 `report.failed > 0` / `report.retried > 0`，卡片仍是 `status:'done'`（「已完成」）。
- `RunPendingReport` 目前只有数量，没有失败分区列表；`runtime.runOnce` 已接收 `onTaskFailure` 与 `onTaskResult` 回调，可按 `sectionOfTask(task)` 收集本轮失败/重试分区。
- 自动同步的 `runV2AutosyncRound` 也把 `finishRun` 固定映射为 `runs.finish`（`src/sync/autosync-scheduler.ts:937-946`），`partial`/`failed` 的背景轮同样会显示「已完成」。
- `RunState.result` 是随 `/runs` 返回的既有字段；`RunsCenter` 只展示 `runCards` 产出的模型，不需要新增轮询或接口。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 同步类 run（`autosync`、`sync-apply`、`operation` 且 `op` 以 `sync-` 开头）不再用 `run.log` 推导 `counts` | 日志有 500 行上限，不是全量结果；避免把截断尾部当统计 |
| 2 | 宿主在同步 run 的 `result.syncOutcome` 写结构化结果 `{ failedSections?: string[]; conflictCount?: number }`；客户端 `runCards` 只读这个字段生成同步结果摘要 | 真实结果由执行侧给出；UI 不做日志猜测 |
| 3 | 手动 `POST /sync/v2/run` 的 `operation` run：在 handler 内用 `currentOperationRunId()` 取本轮 runId；有失败/重试时调用 `runs.fail(runId, 摘要码, { syncOutcome })`（并读 `conflicts.json` 的 open 数），成功则 `runs.finish`；`trackOperation` 发现 run 已落终态时不再覆盖 | 不改变 HTTP 200 与既有响应契约；卡片状态与真实结果一致 |
| 4 | v2 自动同步轮把 `outcome.failedSections`（来自 `report.failedSections`）写进 `finishRun`；`outcome.status` 为 `failed`/`partial` 时用 `runs.fail`，保留 `worked`/`trigger` 在 result 中 | 活动页同步可见性的同时不让失败轮显示「已完成」 |
| 5 | `RunsCenter` 在卡片进度行下新增一行失败摘要（复用 `.runsWarnNote`，不引新 CSS）：显示「失败分区：… · 未裁决冲突 N 条」；无失败分区但有冲突数时显示「未裁决冲突 N 条」；文案进字典 zh/en | 最小 UI 改动，满足用户「直接显示失败分区与冲突数」 |
| 6 | 不自动裁决 web profile 的 1604 条 `delete-vs-modify` 冲突、不移动 `skills-archive` | 数据取舍（保留本机删除 vs 恢复远端技能）必须由用户决定；本计划只修展示口径 |

## 2 改动面

- `src/core/run-registry.ts`：`fail(runId, error, result?)` 可选写入 `result`；`trackOperation` 在 run 已被内部落终态时不覆盖。
- `src/sync/v2/engine/runner.ts`：`RunPendingReport` 增加可选 `failedSections?: readonly SectionId[]`。
- `src/sync/v2/engine/runtime.ts`：按任务失败/非 PASS 结果收集本轮失败分区，并附到返回的 report（仅非空时出现，保持旧 deepEqual 断言）。
- `src/sync/v2/coordinator/host-autosync.ts`：`AutosyncV2RoundOutcome` 增加可选 `failedSections`，partial/failed 时从 report 透出。
- `src/sync/autosync-scheduler.ts`：`finishRun` 区分失败状态与 `result.syncOutcome`；保留 `worked`/`idle` 写入。
- `src/routes/sync-v2.ts` + `src/index.ts`：给 `SyncV2RouteEnv` 增加可选 `runs` 接线；`/sync/v2/run` 在 handler 内按 `outcome.report` 落定 operation run；失败时读冲突库 open 条数（读不出则省略，不阻断响应）。
- `src/ui/runs-view.ts` + `src/client/shell/RunsCenter.tsx` + `src/client/locales/shell.ts`：同步 run 抑制截断日志 counts；新增 `RunCardModel.syncOutcome`；渲染失败摘要与 zh/en 文案。
- 测试：`src/core/run-registry-runs.test.ts`（`fail` 带 result、`trackOperation` 不覆盖已落定 run）、`src/sync/v2/coordinator/v2-autosync-round.test.ts`（失败状态 + failedSections 透出）、`src/ui/runs-view.test.ts`（同步 counts 不再来自日志、syncOutcome 读取、失败卡片状态）、`src/routes/sync-v2.test.ts`（`/sync/v2/run` 失败落 failed + failedSections/conflictCount；成功保持 done）。
- 文档面：`CHANGELOG.md` `## [Unreleased]` 修复组追加中英一条；`docs/ui/primitives-and-shell.md` 运行中心同步卡片口径；`docs/evidence/activity-ui-wiring.md` 或 `docs/evidence/sync-channel.md` 追加本次证据；`docs/audits/agent-context-inventory.generated.md` 重新生成。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 同步类 run 的卡片不再显示由 `run.log` 解析的 `counts`；500 行截断尾部不会产生「失败 289 / 跳过 211」 |
| AC2 | `POST /sync/v2/run` 有失败/重试时 host run 落 `status:'failed'`，`result.syncOutcome.failedSections` 含失败分区、`conflictCount` 为当前 open 冲突数；卡片显示「失败」徽章与失败分区/冲突数，不显示「已完成」 |
| AC3 | 自动同步 `partial`/`failed` 轮同样落 `failed` 且保留 `worked`（仍符合活动页可见性口径），`failedSections` 透出；成功轮不变 |
| AC4 | 无失败/无冲突的手动同步仍为 `done`；成功轮卡片不再出现日志 counts；非同步 run 的既有 counts/日志渲染不回归 |
| AC5 | `npm run typecheck`、相关测试、全量 `npm test`、`npm run build`（TEMP/TMP→`.tmp/buildtmp`）、`bundle-selfcontained.test.ts`、`npm run check:all` 全过 |

## 4 边界 / 风险

- 冲突数读取失败（文件损坏/不可读）不得让 `/sync/v2/run` 失败：`conflictCount` 省略，问题显性留在响应和既有冲突读取路径中；不伪造 0。
- `trackOperation` 的“已落定不覆盖”只影响内部主动落定的 run；现有抛错/failureOf 路径不变。
- 自动同步冲突数不读盘（只在手动 `/run` 读一次）；自动同步失败卡片显示失败分区，不强行填冲突数。
- `runtime.ts` 只在新出现失败分区时才加 `failedSections` 字段，避免破坏既有返回值的 deepEqual 断言。
- 不修改既有冲突数据与 `skills` 文件；不自动选择 keep-local/use-remote。

## 5 非目标

- 不裁决 web profile 的 1604 条冲突，不恢复/删除 `~/.dsh/skills-archive`。
- 不重新设计活动页卡片布局、日志折叠或取消能力。
- 不改 `/sync/v2/run` HTTP 状态码/响应格式；`syncOutcome` 仅附加在 RunRegistry 的 run result 上。
- 不改自动同步的可见性筛选规则（2026-12-17 前序计划已定）。
