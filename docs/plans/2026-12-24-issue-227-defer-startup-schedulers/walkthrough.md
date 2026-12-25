# Walkthrough — issue #227 启动触发延迟 2 分钟

> 状态：done

## 1 改动

- `src/sync/autosync-scheduler.ts`：导出 `STARTUP_TRIGGER_DELAY_MS = 2 * 60 * 1000`；新增 `startupTimer` 字段；`start()` 不再直接 `void this.startupRuns()`，改为排一个 2 分钟延迟定时器，回调中检查 `stopped` 后 `void this.startupRuns()`；`stop()` 清除尚未触发的启动定时器。
- `src/sync/backup-scheduler.ts`：复用 `STARTUP_TRIGGER_DELAY_MS`；新增 `startupTimer` 字段；`start()` 延迟 2 分钟后再 `void this.startupRun()`；`stop()` 同时清除 interval 与启动定时器；更新生命周期注释。定时/手动路径未改。
- `src/sync/backup-scheduler.test.ts`：`makeScheduler` 透传可选 `setTimer`/`clearTimer`；新增 3 条回归（延迟 2 分钟且激活期不导出、到点执行并写状态；`stop()` 取消且迟到回调不执行；触发时重读 `enabled` 为 false 则跳过）。
- `src/sync/autosync-scheduler.test.ts`：新增 3 条回归（延迟 2 分钟且激活期不跑启动轮、到点执行；`stop()` 取消且迟到回调不执行；触发时重读配置关闭通道则跳过）；适配 9 条原依赖立即启动轮的既有用例——显式按 `ms === STARTUP_DELAY_MS` 区分启动定时器并在需要时点火（Group B(a)、`start()` 重排、双通道排期、P5-2、t32、realtime harness 与 `waitForStartupRound`）。
- `src/sync/v2/coordinator/host-autosync.test.ts`、`src/sync/v2/coordinator/v2-autosync-round.test.ts`：捕获并显式触发启动定时器，保留原断言意图。
- `docs/architecture/sync.md`：启动触发改为延迟 2 分钟、触发时重读配置；`stop()` 清理口径补启动延迟定时器；注明 `BackupScheduler` 同样延迟。
- `CHANGELOG.md`：Unreleased › Fixed 追加 #227 中英双语条目；`docs/plans/2026-12-24-issue-227-defer-startup-schedulers/` 三件套。
- 未改：配置 schema、UI、接口契约、`startupMinIntervalMs` 默认值、进行中任务的取消语义、自动同步既有锁重试策略。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红证据 | `node --test --test-name-pattern="issue #227" src/sync/backup-scheduler.test.ts src/sync/autosync-scheduler.test.ts`（实现前） | FAIL：备份侧延迟期内已产出 `dsh-config-auto-*.zip.tmp-*`；同步/备份侧均找不到 2 分钟启动定时器；6 条新增用例全部未通过 |
| 新增回归通过 | 同上命令（实现后） | PASS：tests 6 / pass 6 / fail 0 / skipped 0，duration_ms 666.37，exit 0 |
| 相关测试集 | `node --test src/sync/backup-scheduler.test.ts src/sync/autosync-scheduler.test.ts src/sync/v2/coordinator/host-autosync.test.ts src/sync/v2/coordinator/v2-autosync-round.test.ts src/sync/v2/engine/host-run.test.ts src/core/host-schedulers/lifecycle-hooks.test.ts` | PASS：tests 156 / pass 156 / fail 0，exit 0 |
| 类型检查 | `npm run typecheck` | PASS：exit 0 |
| 计划守卫 | `node scripts/check-plans.mjs` | PASS：52 个计划目录（archive 0），OK，exit 0 |
| 文档盘点 | `node scripts/audit-agent-context.mjs` | PASS：写入 `docs/audits/agent-context-inventory.generated.md`（119 文件）；同步更新 |
| 全量门 | `npm run check:all` | PASS：exit 0（含 shape/architecture/docs/css/layout/typecheck） |
| 全量测试 | `npm test`（系统 TEMP，后台运行） | PASS：9540 tests / 9536 pass / 0 fail / 4 skipped / duration_ms 395913.3947 / exit 0 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 备份侧 3 条新增回归：延迟期内无 ZIP / 到点写 `lastRunAt` 并产出 ZIP / `stop()` 清定时器且迟到回调不执行 / 触发时 `enabled=false` 跳过 |
| AC2 | PASS | 同步侧 3 条新增回归：延迟期内无启动轮 / 到点调用网络检查 / `stop()` 清定时器且迟到回调不执行 / 触发时关闭通道跳过 |
| AC3 | PASS | 相关测试集 156/156 通过（含 host-run v2 基线自停、lifecycle-hooks）；check:all exit 0；全量 `npm test` exit 0（9540 / 9536 pass / 0 fail / 4 skipped / 395913.3947ms） |
| AC4 | PASS | 文档与 CHANGELOG 已更新；计划守卫 52 目录 OK、盘点与 check:all exit 0；全量 `npm test` exit 0 |

## 4 决策 / 偏差（Ruling）

- Ruling: 采用用户决策 1A/2B/3A/4A/5 —— 固定 2 分钟内部常量、同步与备份两个调度器都延迟、`stop()` 只取消未触发定时器、锁忙跳过不重试、触发时重读配置。代价：2 分钟内退出应用则本次不跑启动触发；不中断进行中的任务。
- Ruling: 延迟定时器复用既有注入 `setTimer`/`clearTimer`，不新增独立测试注入口 —— 测试按 `ms === STARTUP_DELAY_MS` 区分启动定时器，改动面小 —— 代价是既有桩需要适配并显式分类。
- Ruling: 测试文件内使用本地 `STARTUP_DELAY_MS = 2 * 60 * 1000` 断言固定延迟值，而不是只与生产常量自比 —— 防止常量被改成别的值却仍然通过 —— 代价是延迟值变化时测试需同步更新（这是有意的行为钉住）。
- Ruling: 自动同步既有锁退避/重试逻辑与备份锁忙跳过逻辑均未改，仅推迟首轮触发 —— 按决策 4A 与 issue #227 范围最小化 —— 代价是触发时若锁仍被占用，本次启动轮仍会跳过或按既有退避处理。

## 5 未验证 / 遗留

- 未在真实 DSH 宿主里做「大型 profile 启动时不再卡 `loading plugins…`」的端到端复验；以注入定时器的单测 + 相关回归覆盖。
- 2 分钟延迟为内部常量，不提供用户配置项与待执行 UI（按决策 1A）。
- 未中断进行中的备份/同步（按决策 3A）。
