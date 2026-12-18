# Walkthrough — 活动页同步卡片按真实结果显示

> 状态：done

## 1 改动

- `src/core/run-registry.ts`：`fail(runId, error, result?)` 可同时写入结构化 `result`；`trackOperation` 在 handler 内已把 run 落成终态时不再用 `{ op }` 覆写为 done。
- `src/sync/v2/engine/runner.ts`：`RunPendingReport` 增加可选 `failedSections?: readonly SectionId[]`。
- `src/sync/v2/engine/runtime.ts`：`onTaskFailure` 与非 PASS / 非取消的 `onTaskResult` 收集本轮失败/重试任务分区，经 `reportExtras()` 仅在非空时附到返回 report。
- `src/sync/v2/coordinator/host-autosync.ts`：`AutosyncV2RoundOutcome` 增加可选 `failedSections`；`partial` / `failed` 分支从 report 透出。
- `src/sync/autosync-scheduler.ts`：`runV2AutosyncRound` 捕获失败 outcome；`finishRun` 有失败时调用 `runs.fail(runId, error, result)`，result 保留 `kind` / `trigger` / `worked` / `idle` 及 `syncOutcome.failedSections`；成功轮仍 `finish`。
- `src/routes/sync-v2.ts`：`SyncV2RouteEnv` 增加可选 `runs`；`SyncV2RunReportView` 镜像 `failedSections`；`/sync/v2/run` 在有失败/重试时通过 `currentOperationRunId()` 把当前 operation run 落 `fail` 并写 `{ syncOutcome: { failedSections, conflictCount? } }`（`conflictCount` 来自当前 open 冲突数，读不出则省略）。成功轮保持原 `finish` 路径。
- `src/ui/runs-view.ts`：同步类 run（`autosync` / `sync-apply` / `operation` 且 `op` 以 `sync-` 开头）不再用 `run.log` 推导 `counts`；新增 `RunCardModel.syncOutcome`，只接受结构合法的 `result.syncOutcome`。
- `src/client/shell/RunsCenter.tsx` + `src/client/locales/shell.ts`：卡片进度行下用既有 `.runsWarnNote` 渲染「失败分区：… · 未裁决冲突 N 条」（`runs.syncOutcomeSections` / `runs.syncOutcomeSectionsConflicts` / `runs.syncOutcomeConflicts`，zh/en）。
- 测试：`src/core/run-registry-runs.test.ts`、`src/sync/v2/coordinator/v2-autosync-round.test.ts`、`src/routes/sync-v2.test.ts`、`src/ui/runs-view.test.ts`。
- 文档面：`CHANGELOG.md`（Unreleased Fixed 中英一条）、`docs/ui/primitives-and-shell.md`（同步卡片结果口径）、`docs/evidence/sync-channel.md`（追加 2026-12-17 现场与修法证据）；重新生成 `docs/audits/agent-context-inventory.generated.md`。
- 未改 web profile 的冲突数据、`~/.dsh/skills`、`~/.dsh/skills-archive`；未改其他在途的任务面板文件。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck`、`npm run typecheck:tests` | PASS（exit 0） |
| 定向测试 | `node --test src/ui/runs-view.test.ts src/core/run-registry-runs.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts src/routes/sync-v2.test.ts` | 85 pass / 0 fail |
| 全量测试 | `npm test` | 9337 tests：9333 pass、0 fail、4 skipped（duration 373431 ms） |
| 构建 | `$env:TEMP/TMP = .tmp/buildtmp; npm run build` | exit 0；Build complete |
| 产物自检 | `node --test src/client/bundle-selfcontained.test.ts` | 1/1 PASS |
| 产物符号核对 | node 读取 `lib/` | `lib/routes/sync-v2.js` 含 `failedSections`/`syncOutcome`；`lib/ui/runs-view.js` 含 `syncOutcome`；`lib/client.js` 含 `syncOutcomeSections` 文案 |
| 全量门禁 | `npm run check:all` | exit 0（arch / docs / css / layout / typecheck 全过） |

**现场数字复核（web profile 数据目录 `sync/`）**：`run.log` 上限 500 行，活动页旧展示 `失败 289 · 跳过 211` = 289 条 `✗ … — content-conflict` + 211 条 `– …` 的尾部；`sync/v2/conflicts.json` 有 1604 条 open `delete-vs-modify`（均在 `skills`），技能任务 2075 个对象后失败。修复后该手动 `sync-v2-run` 卡片会显示 `失败` 徽章与「失败分区：skills · 未裁决冲突 1604 条」，不再显示已完成与截断日志 counts。

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `runCards` 对同步类 run 不生成 log counts；`runs-view.test.ts` 用 289/211 同形日志断言 `counts === null` |
| AC2 | PASS | `sync-v2.test.ts` 路由用例：`failed=1` + `failedSections=['skills']` + 2 条 open 冲突 ⇒ run `status='failed'`、`result.syncOutcome={failedSections:['skills'], conflictCount:2}`；`trackOperation` 不覆写 |
| AC3 | PASS | `v2-autosync-round.test.ts` 断言自动同步 failed 轮 `status='failed'` 且 `syncOutcome.failedSections=['skills']`、仍符合可见性口径；`isHiddenAutosyncRun` 用 `worked` 保留 |
| AC4 | PASS | 成功轮仍走 `trackOperation.finish`；非同步 run 的 `counts`/日志渲染保持原逻辑（既有测试全绿）；`syncOutcome` 字段形状校验用例拒绝坏字段 |
| AC5 | PASS | typecheck、定向测试、全量 `npm test`、build、bundle 自检、`check:all` 均通过 |

## 4 决策 / 偏差（ruling）

- 用户 2026-12-17 选择「修活动页展示口径」：同步卡片按真实结果展示（不把截断日志当全量计数；有冲突/失败时不显示「已完成」，直接显示失败分区与冲突数）。
- `Ruling: 不自动裁决 web profile 的 1604 条 delete-vs-modify 冲突、不移动 skills-archive — 数据取舍（保留本机删除 vs 恢复远端技能）需用户明确选择 — 若擅自恢复或删除技能可能造成不可逆的技能目录变化`。
- `Ruling: 冲突数只在手动 POST /sync/v2/run 失败时读取一次 conflicts.json；自动同步失败轮仅展示 failedSections — 自动轮读盘会引入额外 IO 与层依赖，本次不扩 — 自动同步卡片不显示冲突数，但状态仍为失败`。
- `Ruling: 复用现有 operationRunStorage 的 currentOperationRunId 在 handler 内落定 operation run，并给 trackOperation 增加“已终态不覆写”保护 — 不改变 HTTP 响应格式与其他 operation 的生命周期 — 若未来有别的 handler 在内部提前 finish，同样以内部结果为准`。

## 5 未验证 / 遗留

- 未重启用户当前运行的 web profile 进程（PID 12408，端口 3080）或桌面端；新 `lib/` 需重启对应 `dsh web` / 桌面端后加载，之后活动页同步卡片才会显示新的失败态与真实摘要。
- web profile 的 1604 条 `skills` `delete-vs-modify` 冲突仍在（这是真实数据状态，不是展示缺陷）；需要用户选择「恢复归档技能」或「保留本机删除并清理远端旧技能」后再裁决。
- 未在真实活动页截图复验新卡片文案（已通过纯函数/路由/类型/构建/全量测试与 bundle 自检）；重启 web 进程后可在活动页直接确认。
