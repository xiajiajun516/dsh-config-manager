# Walkthrough — 缩短运行中页/状态栏的任务结束残留

> 状态：done

## 1 改动

- `src/client/shell/runs-center-view.ts`：新增 `RUNS_ACTIVE_POLL_MS = 500`、`RUNS_IDLE_POLL_MS = 1500` 与纯函数
  `runsPollIntervalMs(runs)`（有 running → 500ms，其余 → 1500ms）。
- `src/client/shell/RunsCenter.tsx`：挂载立即 `refresh()` 独立成 effect；轮询定时器按 `runsPollIntervalMs(runs)` 设间隔（仅档位变化时重设）。
- `src/client/ConfigManagerSection.tsx`：底部状态栏宿主 `/runs` 轮询改用同一 `runsPollIntervalMs(hostRuns)`，移除固定 `ACTIVE_RUNS_POLL_MS`。
- 测试：`runs-center-view.test.ts` 新增 `T-10`；`runs-center-guard.test.ts` 新增 `S-07`。
- `CHANGELOG.md`：`## [Unreleased]` 修复分组新增条目；审计清单重生成。
- 未改宿主 `/runs` 过滤/收尾逻辑、序号守卫或其它页面轮询。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 回归测试（先红后绿） | `node --test src/client/shell/runs-center-view.test.ts src/client/shell/runs-center-guard.test.ts` | 先 FAIL（缺 `runsPollIntervalMs`、S-07 接线缺失）；修复后 23/23 PASS |
| 类型检查 / 构建 / 产物自检 | `npm run typecheck`、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts` | PASS（`lib/client.js` 620.77 kB） |
| Web 真机探针（修复前） | 独立 `dsh --profile web --port 0 --no-open` + Chromium + mock `/runs?scope=recent`：切回后首帧返回 running、约 120ms 后结束 | `return-to-hidden = 1540ms`、`finished-to-hidden = 1383ms` |
| Web 真机探针（修复后） | 同上（切回后首帧 running，约 120ms 后结束） | `return-to-hidden = 613ms`、`finished-to-hidden = 443ms`；running 期间 `/runs?scope=recent` 与 `/runs?scope=-` 均为约 500ms 一次 |
| Web 真机探针（纯状态栏活动） | 同探针首轮（只有 `scope=recent` 活动） | `return-to-hidden = 565ms`、`finished-to-hidden = 378ms` |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `T-10`：null / 空 / 终态 → 1500ms；含 running → 500ms |
| AC2 | PASS | `S-07`：`RunsCenter` 使用 `runsPollIntervalMs(runs)`、`ConfigManagerSection` 使用 `runsPollIntervalMs(hostRuns)`，旧固定 `POLL_MS`/`ACTIVE_RUNS_POLL_MS` 已移除 |
| AC3 | PASS | 真机探针 `finished-to-hidden` 1383ms → 378–444ms；空闲轮询仍 1500ms（探针请求时间线） |
| AC4 | PASS | `npm run typecheck`、相关测试、`npm run build`、`bundle-selfcontained`、`npm run check:all` 通过；`npm test` 9375 项：9371 pass、0 fail、4 skipped（约 351s） |

## 4 决策 / 偏差（ruling）

- `Ruling: 活动态轮询取 500ms（与 runStore.watchRunning 的 500ms 对齐）— 残留从约 1.4s 压到约 0.4–0.6s，且只在有 running 任务时增加请求 — 不引入推送通道，最坏残留仍受 500ms 档位限制`。

收尾验证：`npm run check:all` PASS（exit 0）；`npm test` 9375 tests / 9371 pass / 0 fail / 4 skipped。

## 5 未验证 / 遗留

- 未在 DS Bot 桌面进程内单独复测（使用独立 DSH web 实例 + Chromium，同一插件 bundle 与宿主 API）。
- 任务结束到界面移除的理论上界为活动态轮询间隔（500ms）；如需更低延迟需要宿主推送，不在本次范围。
