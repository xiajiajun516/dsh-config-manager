# Issue #281：sync-v2 冲突裁决远端 hash 口径统一（implementation plan）

**Goal:** 修复 sync-v2 冲突裁决在远端 `manifest.json` 声明 hash 与真实对象字节漂移时恒报 `409 plan-changed` 死循环的问题，同时补齐分块缺块错误归类与 `use-remote` 双向收敛当轮清单自愈。

**依据：** GitHub Issue #281；`docs/architecture/sync-rules.md`；`docs/contracts/sync-v2-api-v1.md` §3 / §4；`docs/contracts/sync-v2-error-map.md`。

## 0 已核实事实

- 冲突检测与登记（`src/sync/engine/executor.ts` 的 `resolveRemoteInfo`）、pending 消费（`applyPendingConflict`）以及条件写守卫（`src/sync/providers/write-guard.ts`）均基于包装栈读回的真实对象字节 sha256（`R`）。
- 生产装配点（`src/sync/engine/assemble.ts`）的 `observeConflictRemote` / `observeConflictRemoteSnapshot` 调 `hostDiff.observe(null)` 取 `remote.manifest.objects[path]?.hash`（`M`），当 `M ≠ R`、孤儿对象（`M = null, R ≠ null`）或幽灵条目（`M ≠ null, R = null`）出现时，`src/sync/state/conflict-resolution.ts` 中 `currentRemoteHash !== stored.remote.hash` 恒成立，三种裁决全部 409 `plan-changed`。
- `hostDiff.observe(null)` 会触发全量 `scanLocal(null)`、全树 `listDetailed('')` 且不消费一次性 `ObservationHandle`；此外 `observeConflictRemoteSnapshot` 忽略显式注入的 `options.observeConflictRemote`。
- `src/sync/providers/chunked-provider.ts` 的 `readLogical` 读取缺失分块时直接透出 `kind: 'notfound'`，直接用 `provider.read` 探测存在性会被误判为远端对象 `absent`。
- `src/sync/engine/remote-mutation.ts` 对 `case 'pulled'` 直接 `break`，双向同步下 `use-remote` 收敛后不会在当轮修复漂移的 `manifest.json`。

## 1 决策

| # | 决策 | 理由 |
| --- | --- | --- |
| 1 | 裁决前置远端校验直读包装栈真实对象字节并算明文域 sha256，复用 `openHostProviderStack` | 与冲突登记、pending 消费、条件写守卫统一同一事实源；避免全量 `scanLocal` 与全树 `listDetailed` |
| 2 | `chunked-provider.ts` 将缺块 `notfound` 转为 `protocol / chunk-corrupt` | 保证 `stack.provider.read` 抛 `notfound` 严格等价于对象本身不存在，缺块 fail-closed |
| 3 | `remote-mutation.ts` 对 `pulled` 且 `observed.objects[path]?.hash !== remoteHash` 时发出 `putMutation`；`runtime.ts` 增加 `canWriteRemote` 守卫 | 双向轮当轮自愈漂移清单，同时保证纯 `pull` 轮与 `decrypt-only` 通道零远端写 |
| 4 | `assemble.ts` 接线优先级：`options.observeConflictRemote` > `options.credentials` 直读 > `options.diff` 回退 | 不破坏显式注入的测试替身，生产路径走直读真实字节 |

## 2 改动面

- `src/sync/providers/chunked-provider.ts`：缺块 `notfound` 转 `protocol / chunk-corrupt`。
- `src/sync/providers/chunked-provider.test.ts`：补缺块返回 `chunk-corrupt` 单测。
- `src/sync/engine/host-diff.ts`：拆出 `openHostProviderStackDetailed`，新增内部 `createHostConflictRemoteObserver`（不导出到 `src/sync/engine/index.ts`）。
- `src/sync/engine/assemble.ts`：按 3 级优先级接线冲突远端观测器（显式注入优先且不绕过批量路径）。
- `src/sync/engine/remote-mutation.ts`：`pulled` 分支在漂移时发出 `putMutation` / 撤销墓碑。
- `src/sync/engine/runtime.ts`：`RoundGroupState.canWriteRemote` 与 `shouldCommitRemoteManifest` 守卫。
- `src/sync/engine/remote-mutation-set.test.ts`：补 `pulled` 漂移清单测试。
- `tests/sync/v2-issue-281-conflict-remote-hash.test.ts`：新增 Issue #281 端到端回归测试（避开 `src/sync/engine` 81 文件平铺上限，并遵守 barrel 出口边界）。
- 文档面：`CHANGELOG.md` 的 `[Unreleased]` 补充 `#281` 修复条目；本计划三件套。

## 3 验收标准

| AC | 判据 |
| --- | --- |
| AC1 | `M ≠ R`、孤儿对象、幽灵条目三种漂移下，`resolve` / `resolve-batch` 按真实对象字节校验通过；远端真实字节改为 `R2` 后仍拒报 `conflict-plan-changed` |
| AC2 | 漂移场景下 `keep-local`、`use-remote`、`delete` 均落 `resolved-pending`，并在下一轮 `bidirectional` 同步单轮收敛（清空冲突、推进基线、自愈远端 `manifest.json`） |
| AC3 | 纯 `pull` 轮次与 `decrypt-only` 通道在漂移场景下保持零远端写入 |
| AC4 | 加密通道正常解密校验明文域 hash；无密码遇密文、密文损坏、分块缺块均 fail-closed 返回 `undetermined`（503 `state-unreadable`） |
| AC5 | `resolve` / `resolve-batch` 零调用 `scanLocal` / 全树 `listDetailed`；批量仅开/连一次栈；显式注入 `options.observeConflictRemote` 时批量不绕过 |
| AC6 | `npm run build`、`npm test`、`npm run typecheck`、`npm run typecheck:tests`、`npm run check:all`、`node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs` 全部通过（0 违规） |

## 4 边界 / 风险

- 分块对象指针存在但分块缺失时若返回 `notfound` 会被误判为远端已删除 → T1 强制转 `chunk-corrupt`。
- 加密对象无密码或密文损坏时绝不能把密文字节当明文 hash 或当 `absent` → T2 在未加密分支做 `detectSealedBlob` 检查，密文异常统一 `sealed-unreadable`。
- `pulled` 产生 `putMutation` 若无写方向守卫会让纯 `pull` 或 `decrypt-only` 误写 `manifest.json` → T3 在 `runtime.ts` 加 `canWriteRemote`。

## 5 非目标

- 不修改 `resolve` HTTP API 契约或 UI 文案/按钮。
- 不新增手动重建远端 manifest 的界面动作。
- 不调整 `conflict-resolution.ts` 的三段式 `planId` 语义或 `DeriveRemoteMutationSet` 冻结签名。
