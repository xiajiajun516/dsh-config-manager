# issue #223：下线产物库远端快照 + v2 操作按通道显式寻址（implementation plan）

**Goal:** 收口 GitHub issue #223：(1) 从产物库彻底下线「远端快照」来源（不合并 v2 时间线）；(2) 把 v2 手动/自动同步从「依赖全局活动 transport」改为「每个操作显式带目标通道」，覆盖通道卡上的预览、推送、拉取/一键同步、版本列表与恢复，以及自动同步 runner；保留全局单轮锁与 v1/Gist 既有行为。现象 2/4 已在 PR #229（合并提交 `5c32900f`）处理。

**依据：** GitHub issue #223；用户 2026-12-24 决策：现象 1 下线产物库远端快照来源、不合并 v2 时间线；现象 3 选方案 C（操作显式寻址通道）；PR #229 已合并。适用规则 `AGENTS.md`、`docs/plans/README.md`、`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contributing/pr-workflow.md`。

## 0 已核实事实

- 产物库远端来源：`src/client/library/LibraryPanel.tsx:130-140` 只调 `syncApi.snapshotsList`（v1）；`src/client/library/use-library-actions.ts` 的 remote-snapshot 分支负责 pull/download/inspect/consult/delete；`src/ui/artifact-view.ts:276-303` 的 `remoteSnapshotRow` 给出 `['pull','consult','inspect','download','delete']`；筛选/文案在 `LibraryPanel.tsx:192`、`src/client/locales/sessions.ts`、README 多行；同步页已有 v1 历史快照下拉（`SyncChannelCard.tsx:164-250` + `loadSnapshots`）与 v2 版本恢复入口（`v2Versions` / `SyncRestoreDialog`）。
- v2 通道假设：`sync-config.json` 的单个 `transport` 是活动通道；`SyncV2RuntimeIntent` 无 channel；`/sync/v2/run` 请求体只有 action/sections/direction/maxTasks；`/sync/v2/diff` 只有 groupId/preferCache；`/sync/v2/versions` 用 `listHostRemoteV2Timeline` 读活动配置；restore 走 `env.syncV2Engine` 单例；`run-coordinator.ts` 以单一 `initialised` runtime + 活动配置指纹缓存；`makeHostV2AutosyncRunner` 在 `cfg.transport !== channel` 时 `skipped(unconfigured)`；UI `switchChannel` 只改 UI 状态与 `lastSyncChannel`。
- 通道配置已有按通道读取入口 `readSyncConfigFor(dir, channel)`（PR #229 引入），基线已按 `(groupId, origin)` 绑定（channel + 解析后远端位置指纹），namespace API 已按通道工作。
- 队列：`PersistentTaskQueue` 单队列在 `<syncDir>/v2`；`SyncTask.payload` 现为 `{ sectionId, trigger, direction? }`（`runner.ts:enqueueSyncTask`）；`claim()` 无过滤；`TaskQueue.claim()` 接口在 `contracts.ts`。
- 现有测试大量调用 v2 端点/API 并断言请求体与默认行为；本次变更需同步更新契约测试、路由计数（若新增路由则改 route-fence/parity/conformance）与客户端测试。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **彻底删除产物库「远端快照」来源**：来源筛选、行类型、`remoteSnapshotRow`、LibraryPanel 远端数据加载、use-library-actions 远端分支、相关文案/测试/README 引用全部移除；不做 v2 只读列表、不做旧版 v1 标签、不做按通道隐藏 | 第一性原理：产物库归本地产物；v1 远端快照是旧模型；v2 版本恢复归同步页；保留任何旧入口都会在 v1/Gist 退役时再清理一次 |
| 2 | 同步页是远端历史唯一入口：v1 历史快照下拉（`snapshotsList`）与 v2「从某一版恢复对象」（`v2Versions`/restore）保持；后端只被产物库远端动作使用的客户端调用与路由在核对无其他调用方后一并清理 | 避免能力误删与死代码；同步主流程仍可用 |
| 3 | **v2 操作显式通道**（方案 C）：通道卡上的动作（推送预览、推送、拉取/一键同步、版本列表、恢复）全部带该卡 `channel`；接口参数可选，缺省回落活动 `transport` 以兼容旧调用；`switchChannel` 不再承担操作目标，只改 UI 偏好；`transport` 保留为默认值/兼容字段 | 目标通道是操作身份；v1 请求本来就带通道，v2 补齐；不让切换卡片变成隐式全局状态变更 |
| 4 | 宿主用**显式频道上下文**贯穿读取：在 `sync-config` 上提供 `runWithSyncChannel(channel, fn)`（AsyncLocalStorage），`readSyncConfig(dir)` 在上下文内按 `readSyncConfigFor(dir, channel)` 解析；路由/客户端边界/自动同步 runner 每个请求或任务进入对应 context | 以最小侵入让现有 `readSyncConfig` 消费者（扫描作用域、host-diff、runtime、plugin policy、restore 远端读源等）都按请求通道解析，避免把 channel 手工穿透几十个签名；上下文按异步链隔离，未来并发多通道也不返工 |
| 5 | 运行时/引擎缓存按通道隔离：`run-coordinator` 的 runtime 缓存按 channel+fingerprint 分桶；`makeSyncV2Engine`/相关懒源不得跨通道复用通道绑定缓存；必须通过 `runWithSyncChannel` 执行并验证不同通道交叉调用不串数据 | 单例缓存 + 全局 transport 是同类根因；只改入参不改缓存会在两次调用间串通道/不失效 |
| 6 | 任务显式带通道：`SyncIntent`/`enqueueSyncTask` 写 `payload.channel`；`TaskQueue.claim` 支持过滤，runtime 只 claim 本通道任务；旧任务（无 channel）只允许活动通道 runtime claim（兼容升级） | 全局队列不能把 A 通道任务交给 B 通道 runtime 执行；仍保留全局单轮锁，不引入并行 |
| 7 | 自动同步 v2 runner 使用调用方传入的 channel（不再 `cfg.transport !== channel` 跳过）；单轮锁不变；v1/Gist 自动同步既有路径不变 | 让每通道自动同步配置真的按通道生效；Gist 仍是 v1 |
| 8 | 页面级聚合端点（dashboard/devices/tasks/conflict/undo/ledger）本轮保持活动通道/全局语义；从卡片发起的 v2 动作与恢复全部通道化；预览/确认弹窗显示目标通道 | 控制爆炸半径；这些端点不是通道卡动作，未来可独立加可选 channel 而不改本次契约 |
| 9 | 同轮更新 `docs/contracts/sync-v2-api-v1.md`（请求参数/语义）、`docs/architecture/sync.md`、`docs/architecture/sync-rules.md`（若口径落那里）、`CHANGELOG.md` Unreleased › Fixed/Changed、README（产物库描述）；计划三件套 | 对外契约与用户可见行为变化必须同轮落文档 |
| 10 | 分支与流程：从最新 main（含 PR #229）开独立 `fix/223-remote-library-channel-scope`；完成后提交、推送并开 PR（`Refs #223`，不写 Fixes/Closes）；不合并、不发版 | 符合用户独立分支偏好与仓库 PR 规则 |

## 2 改动面

- 产物库下线：`src/client/library/LibraryPanel.tsx`、`src/client/library/use-library-actions.ts`、`src/ui/artifact-view.ts`、`src/client/library/*test*`、`src/client/locales/sessions.ts`（及对应英文）、`src/ui/*test*`、`README.md`、`README.zh-CN.md`、可能只为该来源存在的 `syncApi` 方法和后端 `/sync/download`、`/sync/snapshot-delete`、`/sync/consult` 的 remote 分支（逐项核对调用方后处理）。
- 通道上下文：`src/sync/sync-config.ts`（`runWithSyncChannel`/`currentSyncChannel`，`readSyncConfig` 识别上下文）、`src/sync/v2/coordinator/run-coordinator.ts`（channel 维度缓存/fingerprint/runAutoRound）、`src/sync/v2/engine/runtime.ts` / `runner.ts` / `contracts.ts` / `state/task-queue.ts`（intent/task channel、claim 过滤）、`src/sync/v2/engine/assemble.ts`（引擎缓存按通道/上下文安全）、`src/sync/v2/engine/host-diff.ts`、`src/sync/v2/engine/host-restore.ts`、`src/sync/v2/timeline/remote-timeline.ts`（按上下文读配置；必要时显式 readConfig 穿透）。
- 路由：`src/routes/sync-v2.ts`（`/diff`、`/run`、`/versions`、`/restore`、`/restore-batch`、`/snapshot-objects` 增加可选 channel 并包裹上下文；校验非法 channel 400；diff 缓存指纹含 channel）、`src/sync/v2/coordinator/host-autosync.ts`（按 channel 读配置/入队/执行）。
- 客户端：`src/client/sync/sync-api.ts`（previewDiff/runSyncV2/v2Versions/restore*/snapshotObjects 带 channel）、`use-sync-panel-controller.ts`（各动作传卡通道）、`SyncRestoreDialog.tsx`/`SyncPanel.tsx`/`SyncSettingsView.tsx`（目标通道展示与透传）、`src/common/infra/routes.ts` 如需。
- 测试：新增/更新
  - `src/client/library/` 相关测试（远端来源移除）；
  - `src/sync/sync-config.test.ts`、`src/sync/v2/coordinator/*`、`src/sync/v2/engine/*`、`src/sync/v2/state/*`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`、`tests/route/route-fence.test.ts`/`route-parity.test.ts`（若删除/新增路由）；
  - `src/client/sync/*` 控制器/API/恢复弹窗测试；自动同步桥测试。
- 文档面：`docs/plans/2026-12-24-issue-223-remote-library-channel-scope/` 三件套、`docs/contracts/sync-v2-api-v1.md`、`docs/architecture/sync.md`、`docs/architecture/sync-rules.md`、`docs/audits/agent-context-inventory.generated.md`（重生成）、`CHANGELOG.md`、`README.md`/`README.zh-CN.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 产物库不再出现「远端快照」来源/计数/行/动作/文案；远端 v1/v2 历史仍可在同步页使用（v1 快照下拉、v2 版本恢复）；`snapshotsList` 仍被同步页使用且测试通过；无指向已删来源的死代码/死文案/README 残留（导航描述同步更新） |
| AC2 | 在活动 transport=git、S3/WebDAV 已配置的情况下，从 S3 卡发起预览、推送、拉取/一键同步、版本列表、恢复，全部命中 S3 且不改变 `sync-config.json` 活动 transport；反向同理；缺省 channel 的旧调用仍走活动 transport；非法 channel 返回 400 `invalid-request` |
| AC3 | 宿主 runtime 按 (channel, 配置/凭据指纹) 缓存/失效，不同通道连续调用不叠加/不串配置；任务记录携带 channel 且 runtime 只 claim 本通道任务（旧无 channel 任务仅活动通道可 claim）；自动同步 v2 runner 按自身通道运行，`cfg.transport !== channel` 不再静默跳过；全局单轮锁保持 |
| AC4 | `npm run typecheck`、`npm run check:all` 退出 0；相关测试与全量 `npm test`（系统 TEMP）全绿并记录数字；`docs/contracts`、`docs/architecture`、`CHANGELOG.md`、README、计划 walkthrough 全部更新且 AC 逐条 PASS |
| AC5 | 独立分支 `fix/223-remote-library-channel-scope` 基于最新 main，提交后推送并开 PR（正文 `Refs #223`，四段齐全），回读确认；不合并、不发版 |

## 4 边界 / 风险

- AsyncLocalStorage 上下文必须包住完整异步操作（路由 handler、coordinator runtime 工厂/执行、autosync runner、engine 调用）；漏包会回落到活动 transport，需用「跨通道交替调用」回归钉住。
- 共享单例缓存（engine、hostRestore、versionCatalog、diff handles、ledger/冲突）必须逐项确认是否通道绑定；必要处按 channel 分桶或在上下文内重建/清缓存，禁止跨通道串数据。
- 历史队列里无 channel 的任务兼容策略要明确并有测试；多进程/并发只保留既有全局单轮锁，不承诺并行。
- 页面级聚合端点本轮不通道化，文档中明确其仍按活动通道/全局语义，不暗示已支持多通道并行。
- 产物库远端动作删除后，若 v1/Gist 仍有删除/下载/咨询需求，属另一项通道作用域需求；本轮不迁移，只在文档/issue 说明。
- 路由数/契约/快照测试、README 行、计划守卫、审计盘点都要同轮更新；改动大时分阶段跑定向测试再跑全量，避免最后一次性返工。

## 5 非目标

- 不做「定时备份上传到远端」新功能（已明确不做）。
- 不在产物库增加 v2 只读时间线或任何远端快照入口。
- 不实现多通道并行同步/每通道独立锁；不改造页面级 conflict/undo/dashboard/tasks/ledger 的通道语义。
- 不改 v1 快照同步/Gist 的语义；不迁移 v1 远端快照的下载/删除/咨询到同步页（如需要另开票）。
- 不改 PR #229 已交付的 namespace/origin-baseline 行为；不合并、不发版。
