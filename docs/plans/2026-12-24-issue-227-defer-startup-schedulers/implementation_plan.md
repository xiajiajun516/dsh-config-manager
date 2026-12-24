# issue #227：启动触发延迟 2 分钟（备份 + 自动同步）（implementation plan）

**Goal:** 修复 GitHub issue #227：`BackupScheduler` 与 `AutoSyncScheduler` 的启动触发不再在插件激活阶段立即执行，改为 `start()` 后延迟 2 分钟（内部常量）再跑；`stop()` 清掉尚未触发的启动定时器；定时/手动路径与进行中的任务语义不变。

**依据：** GitHub issue #227；用户 2026-12-24 决策：1A（固定延时 2 分钟、内部常量）、2B（同步 + 备份两个调度器都改）、3A（`stop()` 只取消未触发的定时器，进行中任务自然结束）、4A（延迟触发时锁忙沿用跳过、不重试）、5（触发时重读配置）。适用规则 `AGENTS.md`、`docs/plans/README.md`、`docs/architecture/sync.md`、`docs/architecture/sync-rules.md`。

## 0 已核实事实

- `src/core/host-schedulers/lifecycle-hooks.ts:65-71`：启动分类为 NORMAL 时顺序调用 `scheduler.start()` 与 `backupScheduler.start()`，时机在插件 apply 阶段。
- `src/sync/backup-scheduler.ts:167-181`：`start()` 立即 `void this.startupRun()`；`stop()` 只清 interval `this.timer`，并注释「正在执行的任务允许自然结束」。`startupRun()` 在触发时 `await this.readConfig()` 并做 `enabled` / `shouldTriggerStartupRun(lastRunAt, startupMinIntervalMs, now)` 判断后 `await this.runOnce()`；`runOnce()` 通过 `runWithMutationLock` 取 GLOBAL 锁并导出全量 ZIP，锁忙时记 skipped 历史、不重试。
- `src/sync/autosync-scheduler.ts:526-549`：`start()` 立即 `void this.startupRuns()`；`stop()` 清各 Map 定时器并停 watcher；`startupRuns()` 逐通道 `readConfig` → `enabled` 与 `shouldTriggerStartupRun(lastSuccessAt, startupMinIntervalMs, now)` 判定 → `runOnce(channel, { startup: true, reason: 'startup' })`。
- 两个调度器都已有可注入 `setTimer` / `clearTimer`（默认 `setTimeout` / `clearTimeout`）；`backup-scheduler.ts` 已从 `./autosync-scheduler.ts` 导入 `shouldTriggerStartupRun`。
- 现有测试大量依赖「`start()` 立即跑启动轮」：`src/sync/autosync-scheduler.test.ts`（Group B(a)、`start()` 重排、双通道排期、P5-2、t32、realtime harness 与 `waitForStartupRound`）、`src/sync/v2/coordinator/host-autosync.test.ts`、`src/sync/v2/coordinator/v2-autosync-round.test.ts`；`src/sync/v2/engine/host-run.test.ts` 的「v2 基线存在时 v1 调度器自停、不排任何定时器」在 `start()` 开头 `stop()` 后提前 return，延后计时器也不应排。
- `src/sync/backup-scheduler.test.ts` 目前不调用 `start()`（注释「测试不用真实定时器：不调 start()」），需新增延迟启动回归。
- 文档 `docs/architecture/sync.md:27-29` 仍写「`start()` 排完定时器就立刻…跑一轮 `startupRuns()`」。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 新增导出常量 `STARTUP_TRIGGER_DELAY_MS = 2 * 60 * 1000`（放在 `autosync-scheduler.ts`，`backup-scheduler.ts` 复用），两调度器 `start()` 各排**一个**延迟定时器 | 用户选 1A：固定 2 分钟、内部常量；不做配置 schema/UI，避免额外契约；复用同一常量保证两边一致 |
| 2 | 两个调度器都改（2B）：`start()` 不再直接调用 `startupRuns()` / `startupRun()`，改为延迟定时器回调里调用 | 两处同属启动抢锁模式；只修备份仍会被自动同步抢锁 |
| 3 | 延迟回调触发时执行原有判定逻辑（重读 `enabled`、阈值与最新配置），不缓存 `start()` 时刻的配置 | 用户选 5；延迟期间用户关闭调度或已手动备份会自然跳过 |
| 4 | `stop()` 清掉未触发的启动定时器并置空；回调内也检查 `this.stopped`；已经开始的 `runOnce` 允许自然结束，不接 `AbortSignal` | 用户选 3A；与现有「进行中的任务自然结束」契约一致，避免半成品 ZIP/状态语义扩张 |
| 5 | 延迟触发时锁忙沿用既有行为：备份 `runOnce()` 跳过并记历史、不重试；自动同步保留其既有锁退避逻辑（本次只推迟首轮触发，不改锁重试） | 用户选 4A；不引入重试状态机 |
| 6 | 定时与手动路径不变；`reload()` 不重排启动定时器（已排的到点后按最新配置判定） | issue #227 明确「interval timer and manual backup can stay」；不扩大行为面 |
| 7 | 同步更新受影响测试：新增「延迟 2 分钟 / stop 取消 / 触发时重读配置」回归，并把依赖立即启动轮的老测试改为显式触发启动定时器；`docs/architecture/sync.md`、`CHANGELOG.md`、计划三件套同轮更新 | 行为变化需要测试与文档一致；保持既有测试意图（排期/通道独立/退避等）不丢 |

## 2 改动面

- `src/sync/autosync-scheduler.ts`：导出 `STARTUP_TRIGGER_DELAY_MS`；新增 `startupTimer` 字段；`start()` 排延迟启动定时器；`stop()` 清理。
- `src/sync/backup-scheduler.ts`：导入常量；新增 `startupTimer` 字段；`start()` 排延迟启动定时器；`stop()` 清理并更新注释。
- `src/sync/backup-scheduler.test.ts`：`makeScheduler` 透传可选 `setTimer`/`clearTimer`；新增三条回归（启动后不立刻导出、到点执行；stop 清定时器且迟到回调不执行；延迟期间关闭 enabled 则跳过）。
- `src/sync/autosync-scheduler.test.ts`：新增三条回归（同样三面）；更新依赖立即启动轮的既有用例与 `makeRealtimeScheduler` / `waitForStartupRound` 夹具（启动定时器与其它定时器区分，测试显式点火）。
- `src/sync/v2/coordinator/host-autosync.test.ts`、`src/sync/v2/coordinator/v2-autosync-round.test.ts`：捕获并触发启动定时器，保持原断言意图。
- `docs/architecture/sync.md`：启动触发描述改为延迟 2 分钟后执行；`CHANGELOG.md` Unreleased › Fixed 追加 #227 双语条目；`docs/plans/2026-12-24-issue-227-defer-startup-schedulers/` 三件套。
- 文档面：`docs/architecture/sync.md`（启动触发与 `stop()` 清理口径）、`CHANGELOG.md`（Unreleased › Fixed，issue #227）、本计划三件套；不改 `docs/contracts/`（无接口/配置变更）。
- 不改：配置 schema / UI / 接口契约、手动与定时路径、进行中任务的取消语义、锁重试策略、其它 issue 与 PR 分支。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `BackupScheduler.start()` 只排一个 2 分钟启动定时器，延迟期内不导出；触发后按当前配置执行启动备份并写成功状态；`stop()` 清除未触发定时器且迟到回调不执行；延迟期间 `enabled=false` 时跳过 |
| AC2 | `AutoSyncScheduler.start()` 只排一个 2 分钟启动定时器，延迟期内不跑启动轮；触发后按各通道当前配置与 `lastSuccessAt` 阈值跑启动轮；`stop()` 清除且迟到回调不执行；延迟期间关闭通道则跳过 |
| AC3 | interval 定时器、手动/触发路径与既有通道独立/退避/重排语义不回归；相关测试（backup-scheduler、autosync-scheduler、host-autosync、v2-autosync-round、host-run、lifecycle-hooks）全绿 |
| AC4 | `npm run typecheck`、`npm run check:all`、`node scripts/check-plans.mjs` exit 0；全量 `npm test`（系统 TEMP）exit 0 并记录数字；`docs/architecture/sync.md` 与 `CHANGELOG.md` 已更新；walkthrough 状态 done、AC 逐条判定 |

## 4 边界 / 风险

- 应用在 2 分钟内退出则本次不跑启动触发；下次启动仍按阈值重试（用户选 1A 时已明确接受）。
- 延迟期间用户手动备份/同步会刷新 `lastRunAt` / `lastSuccessAt`，到点后原有阈值判定会跳过，不会紧接着重复跑。
- 延迟定时器与 interval/远端轮询/重试定时器共用注入 `setTimer`；测试必须用 `ms === STARTUP_TRIGGER_DELAY_MS` 区分，避免把启动定时器误当 interval 或反之；`clearTimer` 行为要覆盖。
- 不改自动同步的锁重试与备份的锁跳过语义；仅改变启动首轮触发时机。
- 不涉及真实宿主激活时序的端到端验证（本机测试用注入定时器控制）；`check:all` 与全量测试覆盖静态/单元面。

## 5 非目标

- 不把 2 分钟做成用户配置项/UI 状态，不新增接口字段。
- 不中断进行中的导出/同步，不清理半成品，不改 `AbortSignal` 语义。
- 不改 `startupMinIntervalMs` 默认值与判定函数、不改同步协议与调度配置 schema。
- 不碰 PR #229 / PR #230 分支，不推送、不 merge、不发布。
