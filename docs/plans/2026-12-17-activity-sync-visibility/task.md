# 任务清单 — 活动页显示运行中的同步与有意义的同步记录

- [x] T1 在 `src/core/run-registry-runs.test.ts` 先写失败用例并实现 `isHiddenAutosyncRun` 与 `withOperationRunContext`，移除旧 `isIdleAutosyncRun` / `isLocalChangeAutosyncRun`
  - 接口：Consumes 现有 `RunRegistry` / `updateCurrentOperation` / `operationRunStorage`；Produces `isHiddenAutosyncRun(state)`、`withOperationRunContext(runId, fn)`
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过
- [x] T2 在 `src/sync/autosync-scheduler.ts` 的 v2 自动轮外层绑定 runId 上下文并在收尾写入 `result.worked`，在 `src/sync/v2/coordinator/v2-autosync-round.test.ts` 覆盖运行中可见 / 进度落入 run / worked 正负例与 manual 空转保留
  - 接口：Consumes `withOperationRunContext`、`updateCurrentOperation`、`appendCurrentOperationLog`；Produces `AutosyncV2RoundOutcome` 驱动的 `worked` 落库与运行中进度
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过
- [x] T3 更新 `src/routes/import.ts` 两条 `/runs` scope 过滤为 `isHiddenAutosyncRun`，并同步 `tests/host/run-cancel-api.test.ts` H-05 源码守卫与 `src/sync/autosync-scheduler.test.ts` 旧函数引用
  - 接口：Consumes `isHiddenAutosyncRun`；Produces `/runs?scope=recent` 与默认 active 的统一过滤
  - 阻塞：T2
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过
- [x] T4 更新文档面（`CHANGELOG.md`、`docs/ui/primitives-and-shell.md`、`docs/evidence/sync-channel.md`），执行 typecheck、相关测试、全量 `npm test`、build（TEMP→`.tmp/buildtmp`）、`bundle-selfcontained.test.ts`、`check:all`，并在临时 DSH Web 实例复核活动页可见性与底页隐藏，回填 `walkthrough.md`
  - 接口：Consumes T1–T3 产物与当前工作区任务面板改动；Produces 验证证据与 AC 判定
  - 阻塞：T3
  - 步骤：基线检查 → 修改 → 复验
