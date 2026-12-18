# 缩短运行中页/状态栏的任务结束残留

**Goal:** 活动页（运行中）和底部状态栏在存在运行中任务时改用更短的轮询间隔（500ms），任务结束后寄生卡片与「N 个运行中」尽快消失，空闲时仍保持 1500ms。

**依据：** 用户 2026-12-18 反馈（「活动页面的自动同步活动在切换页面回活动后还能看到残留1s左右才会被移除」）；适用规则 `docs/architecture/client-ui-rules.md`、`AGENTS.md`。

## 0 已核实事实

- 真机探针（Web 实例 + Chromium，mock `/runs?scope=recent`）：切回同步页后首帧立即请求且返回 running；若任务在切回后约 120ms 结束，卡片要到下一次 1.5s 轮询才消失——实测 `finished-to-hidden = 1383ms`、`return-to-hidden = 1540ms`。
- `RunsCenter` 轮询间隔固定 `POLL_MS = 1500`（`src/client/shell/RunsCenter.tsx:45`）；`ConfigManagerSection` 底部状态栏宿主 run 轮询固定 `ACTIVE_RUNS_POLL_MS = 1500`（`src/client/ConfigManagerSection.tsx:58`）。
- 页面切换时 `TaskShell`/`RunsCenter` 会卸载并在回来时重新挂载并立即请求（lifecycle 探针 + 真实 Web 探针已证）；残留根因是「回来后首帧仍为 running，随后任务结束，等下一次 1.5s 轮询」。
- 仓内进行中操作流（`runStore.watchRunning`）已用 500ms 轮询，活动态 500ms 与该口径一致。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 在 `runs-center-view.ts` 新增纯函数 `runsPollIntervalMs(runs)`：有 running → 500ms，否则 1500ms | 时段判定可单测；两处轮询共用同一口径 |
| 2 | `RunsCenter` 拆成「挂载立即 refresh」与「按 `runsPollIntervalMs(runs)` 设间隔」两个 effect | 避免每轮响应变化重置定时器；只在间隔档位切换时重设定时器 |
| 3 | `ConfigManagerSection` 的宿主 run 轮询同样按 `hostRuns` 是否有 running 选间隔 | 底部状态栏与活动页卡片同一拍消失，避免卡片没了底栏还挂着 |
| 4 | 不改空闲间隔与宿主接口 | 空闲时网络开销不变；不引入推送通道 |

## 2 改动面

- `src/client/shell/runs-center-view.ts`：新增 `RUNS_ACTIVE_POLL_MS = 500`、`RUNS_IDLE_POLL_MS = 1500`、`runsPollIntervalMs`。
- `src/client/shell/RunsCenter.tsx`：用纯函数决定 `setInterval` 间隔。
- `src/client/ConfigManagerSection.tsx`：底部状态栏宿主 run 轮询改用同一纯函数。
- 测试：`src/client/shell/runs-center-view.test.ts` 新增纯函数用例；`src/client/shell/runs-center-guard.test.ts` 新增接线守卫。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]` 修复条目；重生成 `docs/audits/agent-context-inventory.generated.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 单测：null / `[]` / 仅终态 → 1500ms；任一 running → 500ms |
| AC2 | 源码守卫：`RunsCenter` 与 `ConfigManagerSection` 都接入 `runsPollIntervalMs` |
| AC3 | Web 真机探针：同样的「切回后任务才结束」场景，`finished-to-hidden` 从 1383ms 降到 ≤700ms（空闲轮询仍 1500ms） |
| AC4 | `npm run typecheck`、守卫与相关单测、`npm run build`、`bundle-selfcontained`、`npm run check:all`、`npm test` 通过 |

## 4 边界 / 风险

- 有运行中任务时请求频率从约 0.67 次/秒升到 2 次/秒（仅活动页/状态栏对应接口，本地回环）；任务结束即回到 1500ms。
- 间隔档位切换时 `ConfigManagerSection` effect 会重跑一次立即轮询（多一次请求，可接受，且加速收敛）；`RunsCenter` 拆开 effect 避免重复。
- 序号守卫（`isStaleResponse`）不动，重叠响应仍按通道旧丢新。

## 5 非目标

- 不改宿主 `RunRegistry` / `/runs` 过滤逻辑或 finalize 时序。
- 不引入 WebSocket/SSE 推送。
- 不改其它页面的轮询（同步页 1.5s 等）。
