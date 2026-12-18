# Walkthrough — 自动同步远端轮询根治：检查与执行分离

> 状态：done

## 1 改动

- `src/sync/v2/coordinator/types.ts`：新增 `RemoteChangeProbeResult` / `RemoteChangeProbe`。
- `src/sync/v2/engine/host-diff.ts`：新增 `createHostRemoteChangeProbe`（scope=通道配置+凭据指纹+分区选择，Git 走远端分支 tip、WebDAV/S3 走清单对象版本/ETag；失败/不支持返回 unknown，不泄漏底层错误文案）。
- `src/sync/v2/providers/git-provider.ts`：新增 `probeRemoteTip()`，一次 `ls-remote` 取分支 tip oid（不 fetch、不 list、不改工作树/HEAD）。
- `src/sync/autosync-scheduler.ts`：新增 `probeRemoteChange` 选项与按通道内存令牌；无本地 dirty 的 `remote-poll`/`interval` 轮先探测，令牌未变只 `finalizeV2AutosyncRound(upToDate)`（不登记 run、不入队、不取锁、不暂停 watcher）；变化/unknown/首次/本地 dirty 走完整轮；成功才记录 pre-round 令牌，失败/部分失败/锁跳过清令牌；本地改动触发在成功后才清 pendingDirty。
- `src/sync/v2/coordinator/host-autosync.ts`：把 `reason` 映射进 v2 任务 trigger（remote-poll→remote-change、local-change→local-change，其余 timer）。
- `src/sync/v2/engine/executor.ts` + `groups.ts` + `runtime.ts`：执行器新增 `remoteManifest` getter，用同轮远端清单明文域哈希补全 `listRemote` 缺省的 `RemoteObjectRef.hash`（已有 `logicalHash`/非 plaintext `hashDomain` 不覆盖，缺 key 回退读取），in-sync 对象不再逐对象 `provider.read`；`runtime.ts` 在每轮 `buildRequest` 绑定执行前观察到的清单并在轮末清掉。
- `src/sync/v2/engine/assemble.ts` + `src/index.ts`：导出并接线 `createHostRemoteChangeProbe` 到 `AutoSyncScheduler`（真实生产路径）。
- 测试：新增 `src/sync/v2/coordinator/remote-probe.test.ts`（5 项：Git 探测令牌稳定/变化/scope 变化、探测失败 unknown、WebDAV 版本与 unsupported、T2 调度门控与失败/未知不推进令牌）；`src/sync/v2/engine/executor.test.ts` 新增 `h)` 哈希复用与缺哈希回退/旧行为对照；`executor.test.ts` 的 `StubProvider` 暴露 `readCalls` 计数。
- 文档：`CHANGELOG.md`、`docs/architecture/sync-rules.md`（15 条新增自动同步检查与执行分离）、`docs/evidence/sync-channel.md`、`docs/audits/agent-context-inventory.generated.md`。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` / `npm run typecheck:tests` | PASS（exit 0） |
| 新探测 + 门控测试 | `node --test src/sync/v2/coordinator/remote-probe.test.ts` | PASS：5 tests / 5 pass |
| 执行轮哈希复用 | `node --test --test-name-pattern "执行轮复用同轮清单哈希" src/sync/v2/engine/executor.test.ts` | PASS：1 test / 1 pass（in-sync 0 次 read；缺哈希 1 次；无清单对照 3 次） |
| 受影响既有套件 | `node --test src/sync/autosync-scheduler.test.ts src/sync/v2/coordinator/host-autosync.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts src/sync/v2/coordinator/remote-probe.test.ts src/sync/v2/engine/executor.test.ts src/sync/v2/engine/host-diff.test.ts src/sync/v2/engine/runtime.test.ts` | PASS：188 tests / 188 pass |
| 真实远端探测 | 临时脚本对 web profile workdir 调 `GitProvider.probeRemoteTip()` 两次 | PASS：两次均 `present:9cabdd4d000f9d65dc4ace7f7b2bc75bcb3469d0`，约 4.4s / 3.6s（网络等待），token 不含 URL/凭据 |
| 构建 | `TEMP/TMP=.tmp/buildtmp npm run build` | PASS：exit 0，Build complete |
| 全量测试 | `npm test` | PASS：9381 tests，9377 pass、0 fail、4 skipped，exit 0 |
| 总门禁 | `npm run check:all` | PASS：exit 0（shape/architecture/docs/css/layout/typecheck 全过；audit-agent-context 已重新生成） |
| 现场稳态 | 重启承载 web profile 的新构建后观察 ≥3 分钟 | NOT VERIFIED：当前仍有 14:19 启动的旧进程（PID 18276）及 15:06 启动的旧进程（PID 27340）在跑旧 `lib/`，尚未手动重启加载本轮构建；需重启后确认 `tasks.json` 无新增、无「正在同步配置」 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | remote-probe 门控测试：令牌未变轮不调用 `runV2Round`、`runs.register` 计数不变；只更新检查状态并返回 success/upToDate |
| AC2 | PASS | remote-probe 测试：令牌变化执行一轮；本地改动绕过令牌；失败轮不推进令牌会重试；unknown 每次回退完整轮；Git/WebDAV 探测失败返回 unknown |
| AC3 | PASS | executor `h)`：3 个 in-sync 对象在有同轮清单时 `provider.read` 0 次；缺哈希 1 次；无清单旧路径 3 次；188 项受影响套件（含 runtime/host-diff/executor）通过 |
| AC4 | PASS | 门控跳过发生在 `runs.register`/watcher/取锁之前；全量 9381 项（含 run-registry/活动页、scheduler、host-diff、executor、runtime）0 失败 |
| AC5 | NOT VERIFIED（自动化部分 PASS） | 类型检查、定向测试、全量 `npm test`、`npm run build`、`npm run check:all` 全部通过；现场 ≥3 分钟稳态需用户重启旧 `dsh web` 进程加载新 `lib/` 后验证 |

## 4 决策 / 偏差（Ruling）

- Ruling: 不把探测做成 v2 任务或活动 run，而是在 `runOnceInternal` 的 run 注册前短路 —— 保持「检查不属于同步」的边界；代价是 scheduler 多一个可选注入端口，旧调用不传时行为不变。
- Ruling: 令牌为不透明 scope+远端版本摘要，scope 包含完整通道配置/凭据指纹/分区选择 —— 配置或选择变化自动触发一轮；令牌只存内存，重启后最多多跑一次完整轮（且完整轮已因 T3 不再逐对象回读）。

## 5 未验证 / 遗留

- 现场稳态验收：需重启当前运行中的旧 `dsh web` 进程（14:19 启动，以及 15:06 启动的 `--profile web --port 0 --no-open` 临时进程）后，观察 ≥3 分钟无任务新增、活动页不再出现「正在同步配置」；本次 `lib/` 已重建，重启后按新进程日志/数据确认。
- 真实远端探测已对 web profile workdir 验证：`probeRemoteTip()` 两次均返回稳定 tip token（约 4s/次网络等待，token 无地址/凭据）；完整现场调度轮次仍待重启后确认。
