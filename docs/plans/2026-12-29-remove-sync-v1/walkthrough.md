# Walkthrough — 彻底移除 `sync v1`（方案 B）

> 状态：进行中

## 1 当前检查点

- 已从 `main`（`db60b8de`）新建独立 worktree `D:\Projects\personal\dsh-config-manager-remove-sync-v1`（分支 `refactor/remove-sync-v1`）。
- **Batch 1 已完成**：
  - 删除 7 个冗余/未接线 v2 模块及对应测试（共 14 个文件）。
  - 将 `src/sync/v2/coordinator/sync-group.ts` 改为直接基于 `src/sync/v2/core/fsm.ts`（`canTransition` / `IllegalPhaseTransitionError` / `planTransition`），并删除临时薄壳 `coordinator/phase.ts` 与 `coordinator/phase.test.ts`。
  - 按选项 B 移除 `src/sync/v2/v1-compat/v1-snapshots.ts` 与 `v1-snapshots.test.ts`：`snapshot-objects.ts` 统一返回 `{ kind: 'error', code: 'snapshot-manifest-foreign', detail: 'v1-snapshots-removed' }`；`local-readers.ts` 的 `resolveVersionEvidence` 返回 `undetermined`，`readCurrentHashes` / `readObjectBytes` 显式抛对应 `*-undetermined` 错误；并同步更新 `snapshot-objects.test.ts` 与 `local-readers.test.ts`。
  - 从 `scripts/run-tests.mjs` 移除已删除的 `src/sync/v2/providers/observe-git.test.ts` 权重项。
- **环境显性阻塞（不影响源码改动）**：
  - `npm ci` 失败，原因系 `main` 基线中 `package-lock.json` 与 `package.json` 不同步（缺少 `@deepseek-ai/dsh-session-data@0.4.0-alpha.1` 与 `@deepseek-ai/dsh-session-projection@0.4.0-alpha.1`），因此未修改 `package-lock.json`，全仓 `npm run typecheck` 待 lock 文件对齐后补跑。

## 2 验证证据

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 计划格式校验 | `node scripts/check-plans.mjs` | PASS（16 个计划目录，OK） |
| Batch 1 四套核心单测 | `node --test src/sync/v2/core/fsm.test.ts src/sync/v2/coordinator/sync-group.test.ts src/sync/v2/engine/snapshot-objects.test.ts src/sync/v2/engine/local-readers.test.ts` | PASS（39/39） |
| 目录布局校验 | `node scripts/check-layout.mjs --fail` | PASS（无问题） |
| `npm ci` / `npm run typecheck` | `npm ci` | BLOCKED（`main` 基线 `package-lock.json` 缺 2 个 `@deepseek-ai/dsh-session-*` 条目） |

## 3 变更记录

- 初始化工作区与计划跟踪文档（无代码变更）。

## 4 遗留 / 下一步

- 按 `task.md` 从 **Batch 1** 开始执行。
