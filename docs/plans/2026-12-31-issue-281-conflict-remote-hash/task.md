# 任务清单 — Issue #281：sync-v2 冲突裁决远端 hash 口径统一

- [x] T1 `src/sync/providers/chunked-provider.ts` 缺块 `notfound` 归类为 `protocol / chunk-corrupt`
  - 接口：Consumes `SyncProvider.read` 异常；Produces `SyncTransportError(kind:'protocol', code:'chunk-corrupt')`
  - 阻塞：无
  - 步骤：在 `src/sync/providers/chunked-provider.test.ts` 写失败测试 → 跑失败 → 最小实现 → 复跑通过
- [x] T2 `src/sync/engine/host-diff.ts` 与 `src/sync/engine/assemble.ts` 直读包装栈真实对象的冲突远端观测器
  - 接口：Consumes `openHostProviderStackDetailed`、`detectSealedBlob`、`ConflictRemoteObservation`；Produces 内部 `createHostConflictRemoteObserver` 与三级接线优先级
  - 阻塞：T1
  - 步骤：新建 `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 覆盖 AC1/AC4/AC5 并确认失败 → 最小实现 → 复跑通过
- [x] T3 `src/sync/engine/remote-mutation.ts` 与 `src/sync/engine/runtime.ts` `use-remote` 漂移清单单轮自愈与纯 `pull` / `decrypt-only` 写守卫
  - 接口：Consumes `LandedObjectRecord`、`RoundGroupState.canWriteRemote`；Produces `shouldCommitRemoteManifest` 守卫与 `pulled` 漂移修复
  - 阻塞：T2
  - 步骤：在 `remote-mutation-set.test.ts` 与 `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 写 AC2/AC3 失败测试 → 跑失败 → 最小实现 → 复跑通过
- [x] T4 更新 `CHANGELOG.md`、完善 `walkthrough.md` 并通过全量验证门禁
  - 接口：Consumes T1–T3 改动；Produces `walkthrough.md` 验收表与全量绿灯报告
  - 阻塞：T3
  - 步骤：更新文档 → 跑目标测试 / `build` / `typecheck` / `typecheck:tests` / `npm test` / `check:all` / `check-plans` / `check-doc-paths`
