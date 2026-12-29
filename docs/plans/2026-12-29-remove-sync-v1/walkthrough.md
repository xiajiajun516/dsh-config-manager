# Walkthrough — 彻底移除 `sync v1`（方案 B）

> 状态：进行中

## 1 当前检查点

- 已从 `main`（`db60b8de`）新建独立 worktree `D:\Projects\personal\dsh-config-manager-remove-sync-v1`（分支 `refactor/remove-sync-v1`）。
- **Batch 1 已完成**：
  - 删除 7 个冗余/未接线 v2 模块及对应测试（共 14 个文件）。
  - 将 `src/sync/v2/coordinator/sync-group.ts` 改为直接基于 `src/sync/v2/core/fsm.ts`（`canTransition` / `IllegalPhaseTransitionError` / `planTransition`），并删除临时薄壳 `coordinator/phase.ts` 与 `coordinator/phase.test.ts`。
  - 按选项 B 移除 `src/sync/v2/v1-compat/v1-snapshots.ts` 与 `v1-snapshots.test.ts`：`snapshot-objects.ts` 统一返回 `{ kind: 'error', code: 'snapshot-manifest-foreign', detail: 'v1-snapshots-removed' }`；`local-readers.ts` 的 `resolveVersionEvidence` 返回 `undetermined`，`readCurrentHashes` / `readObjectBytes` 显式抛对应 `*-undetermined` 错误；并同步更新 `snapshot-objects.test.ts` 与 `local-readers.test.ts`。
  - 从 `scripts/run-tests.mjs` 移除已删除的 `src/sync/v2/providers/observe-git.test.ts` 权重项。
- **Batch 2 已完成**：
  - 按用户确认下线 `src/routes/sync.ts` 中 11 个端点（B 类：`push`、`pull`、`sync`、`apply-items`、`cancel`、`merge-preview`、`apply-merge`；C 类：`probe`、`download`、`snapshot-delete`、`snapshots-list`），保留 15 个通用配置 / 凭据 / 选择集 / GitHub OAuth / 仓库选择器 / 历史 / 自动同步 / 回滚端点。
  - 下线 `src/routes/consult.ts` 的 `remote-snapshot` 分支（显式返回 400 `consult-remote-removed`），移除 `makeSyncEngine` / `prepareSync` / `redact` 依赖。
  - 移除 `src/index.ts`、`src/host/autosync-wiring.ts`、`src/host/route-env-builder.ts`、`src/routes/context.ts`、`src/routes/model-tools-deps.ts` 中的 `makeSyncEngine` / `new SyncEngine(...)` 注入，收口为单一 v2 运行时；`src/sync/autosync-scheduler.ts` 中 `makeSyncEngine` 暂改为可选并在缺省时安全返回 `skipped/disabled`（待 Batch 4 连同 v1 引擎整体删除）。
  - 清理 `src/core/model-tools.ts` 中 `makeSyncEngine` / `SyncEngine` 依赖（`syncPush` / `syncPull` / `syncPreview` / `syncApply` 显式返回 `sync-v1-removed` 结构化错误），并同步清理 `src/core/{model-tool-plans,cache-cleaner,import-defaults,mcp-connector-store}.ts` 与 `src/utils/workdir-lock.ts` 中对 `SyncEngine` / `sync-engine.ts` 的引用注释。
  - 审计确认：`src/sync/` 与 `src/client/` 之外已零代码引用 `SyncEngine` / `makeSyncEngine` / `sync-engine`。
- **Batch 3 已完成（环境阻塞项待 lockfile 对齐后补跑）**：
  - 经用户确认盘点清单后，删除 12 个纯 v1 前端源码文件：`SyncPushDialogs.tsx`、`PushPreviewCard.tsx`、`PushReportSections.tsx`、`remote-count.ts`、`SyncProbeRow.tsx`、`probe-view.ts`、`SyncMergeTask.tsx`、`SyncConfirmView.tsx`、`apply-skipped.ts`、`sync-entry.ts`（保留 v2 `runV2SyncAndClassify` / `summarizeSyncV2Run` / `describeSyncV2Run`）、`merge-view.ts`、`preview-failure.ts`，并删除 10 个纯 v1 单元测试文件。
  - 从 `src/client/common/infra/routes.ts` 移除 9 个已下线 `SYNC_API` 常量（`push`、`snapshotsList`、`download`、`snapshotDelete`、`sync`、`applyItems`、`cancel`、`mergePreview`、`probe`）。
  - 清理跨模块引用：`ConfigManagerSection.tsx` 移除 `SyncMergeTask` 挂载，`api.ts` 移除 `'remote-snapshot'` 联合项，`market-api.ts` 与 `HomePanel.tsx` 清理旧注释。
  - 从 `sync-api.ts` 移除 9 个已下线 v1 方法并改为纯客户端结构类型，彻底清除 `src/client/` 对 `src/sync/sync-engine.ts` 的全部 type-only 引用（`sync-api.ts`、`sync-view.ts`、`sync-view.test.ts`、`use-sync-panel-controller.ts` 零引用）。
  - 更新 `SyncPanel.tsx`、`SyncDialogsHost.tsx`、`SyncChannelCard.tsx`、`use-sync-panel-controller.ts` 全面直走 v2；同步更新 `css-layout-only-guard.test.ts`、`compat-label.test.ts`、`plan-text-redaction.test.ts`、`SyncSettingsView.test.ts`、`sync-sy01-sy06-sy07-sy09.test.ts`、`sync-entry.test.ts`。
- **环境显性阻塞（不影响源码改动）**：
  - `npm ci` 失败，原因系 `main` 基线中 `package-lock.json` 与 `package.json` 不同步（缺少 `@deepseek-ai/dsh-session-data@0.4.0-alpha.1` 与 `@deepseek-ai/dsh-session-projection@0.4.0-alpha.1`），因此未修改 `package-lock.json`，全仓 `npm run typecheck` 待 lock 文件对齐后补跑。

## 2 验证证据

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 计划格式校验 | `node scripts/check-plans.mjs` | PASS（16 个计划目录，OK） |
| Batch 2 单测回归 | `node --test src/core/model-tool-plans.test.ts src/core/cache-cleaner.test.ts src/core/import-defaults.test.ts src/sync/v2/core/fsm.test.ts src/sync/v2/coordinator/sync-group.test.ts` | PASS（47/47） |
| 目录布局校验 | `node scripts/check-layout.mjs --fail` | PASS（无问题） |
| Batch 3 客户端单测与守卫 | `node --test src/client/sync/sync-entry.test.ts src/client/sync/sync-view.test.ts src/client/sync/sync-view-v2.test.ts src/client/common/infra/compat-label.test.ts src/client/common/plan-text-redaction.test.ts src/client/css-layout-only-guard.test.ts src/client/sync/SyncSettingsView.test.ts src/client/sync/sync-sy01-sy06-sy07-sy09.test.ts` | PASS |
| `npm ci` / `npm run typecheck` / `npm run build` | `npm ci` | BLOCKED（`main` 基线 `package-lock.json` 缺 2 个 `@deepseek-ai/dsh-session-*` 条目） |

## 3 变更记录

- 初始化工作区与计划跟踪文档（无代码变更）。

## 4 遗留 / 下一步

- 按 `task.md` 从 **Batch 4**（删除纯 v1 引擎源码与测试）继续执行。
- Batch 3 遗留说明：`src/client/sync/sync-api.test.ts` 中仍有用例调用已下线的 `api.push` / `api.snapshotsList` / `api.sync` / `api.applyItems` / `api.cancel`（`node --test` 依赖环境，待环境可用或 Batch 4 一并清理）；`src/client/sync/use-sync-progress.test.ts` 因 worktree 无 `node_modules/react` 暂无法执行。
- Batch 2 遗留说明：`src/core/messages.ts` 中的 `sync.missing*` 旧文案键与 `src/core/analyzer.ts` / `src/core/import-planning.ts` 中的 3 条历史注释暂未改动，待 Batch 4 删除 `sync-engine.ts` 时一并清理。
