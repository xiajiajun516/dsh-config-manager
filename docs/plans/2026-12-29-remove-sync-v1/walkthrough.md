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
- **Batch 3 已提交（`122deb9b`）**：
  - 删除 11 个纯 v1 前端源码文件与 10 个纯 v1 单元测试，`sync-entry.ts` 仅保留 v2 执行与归类逻辑；`routes.ts` 移除 9 个已下线常量；清理 `ConfigManagerSection.tsx` / `api.ts` / `market-api.ts` / `HomePanel.tsx` 与 `docs/ui/sync-and-merge.md`；`src/client/` 零 `sync-engine` import。
- **Batch 4 已完成**：
  - 解耦 `src/sync/autosync-scheduler.ts`（2,021 → 1,193 行，-828 行）：移除 `makeSyncEngine` / `detectRemoteNew` / `detectLocalChange` / `detectPhase` / `recordPendingMerge` / `executeSyncedPhases` / `RoundExportCache`；非 v2 通道显式返回 `skipped/disabled`，完整保留 v2 `runV2Round`、watcher、退避、锁与历史去重。
  - 移除死接线 `sync-session.ts`（`src/index.ts`、`src/host/route-env-builder.ts`、`src/routes/context.ts`）。
  - 经可达性审计后删除 30 个零生产引用纯 v1 源码文件（含 `sync-engine.ts`、`sync-session.ts`、`sync-report-types.ts`、`round-export-cache.ts`、`snapshot-crypto.ts`、`snapshot-zip.ts`、`unlanded.ts` 等）、17 个同名测试、23 个纯 v1 专项测试及 `tests/sync-merge/`。
  - 从 `tests/file-size-ratchet.test.ts` 清理已删文件登记项。
  - 保留仍被活跃模块/脚本依赖的文件：`baseline/staleness.ts`（前端控制器）、`git/repo-adapter.ts`（保留仓库选择器路由）、`sync-history.ts`（保留 `/sync/history`）、`gist/s3/webdav` transport（`autosync-wiring.ts` 与 `scripts/oss-live-check.mjs`）。
- **Batch 5 已完成（纯搬迁与 import 重写）**：
  - 使用 `git mv` 迁移 `src/sync/v2/v1-compat/{home-base,home-base.test,manifest-build,types}.ts` 至 `src/sync/model/`（合并后 9 文件），删除 `src/sync/v2/v1-compat/`。
  - 使用 `git mv` 将 `src/sync/v2/` 下其余 8 个子目录（`coordinator`、`core`、`engine`、`namespace`、`providers`、`security`、`state`、`timeline`）与 7 个根文件提升至 `src/sync/`，删除空 `src/sync/v2/`（共 224 个文件重命名，零重名冲突）。
  - 批量重写 243 个文件中 698 条相对 import、24 个文件中的路径字符串（0 条解析失败），补修被目录过滤漏掉的 `scripts/lib/eol-conflict-repair.ts` 与 6 个因目录上移一层需缩减 `../` 层级的测试文件（`REPO_ROOT` / `WORKER`）。
  - 更新 `scripts/check-layout.mjs` 棘轮表：`sync` 145 → 81、`sync/v2/engine` 82 → `sync/engine` 80、移除已达标的 `sync/v2/providers`（实测 40 ≤ 40）。
- **Batch 6 已完成（文档与架构护栏收尾）**：
  - 更新 `docs/architecture/capability-map.yaml` 中的 `src/sync/v2/{contracts,core/fsm}.ts` → `src/sync/{contracts,core/fsm}.ts`。
  - 清理 `docs/architecture/{core,sync}.md` 中残留的 `SyncEngine` / `makeSyncEngine` / 破损反引号描述，确认 `AGENTS.md`、`config/knip.json`、`docs/index.md` 与 `docs/architecture/architecture-guardrails.md` 无失效路径。
  - 从 `scripts/run-tests.mjs` 的 `DEFAULT_FILE_WEIGHTS` 移除已删除的 `src/sync/sync-engine.test.ts`。
  - 重新生成 `docs/audits/agent-context-inventory.generated.md`（84 文件）。
- **环境显性阻塞（不影响源码改动）**：
  - `npm ci` 失败，原因系 `main` 基线中 `package-lock.json` 与 `package.json` 不同步（缺少 `@deepseek-ai/dsh-session-data@0.4.0-alpha.1` 与 `@deepseek-ai/dsh-session-projection@0.4.0-alpha.1`），因此未修改 `package-lock.json`，全仓 `npm run typecheck` 待 lock 文件对齐后补跑。

## 2 验证证据

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 计划格式校验 | `node scripts/check-plans.mjs` | PASS（16 个计划目录，OK） |
| Batch 2 单测回归 | `node --test src/core/model-tool-plans.test.ts src/core/cache-cleaner.test.ts src/core/import-defaults.test.ts src/sync/v2/core/fsm.test.ts src/sync/v2/coordinator/sync-group.test.ts` | PASS（47/47） |
| 目录布局校验 | `node scripts/check-layout.mjs --fail` | PASS（无问题） |
| Batch 3 客户端单测与守卫 | `node --test src/client/sync/sync-entry.test.ts src/client/sync/sync-view.test.ts src/client/sync/sync-view-v2.test.ts src/client/common/infra/compat-label.test.ts src/client/common/plan-text-redaction.test.ts src/client/css-layout-only-guard.test.ts src/client/sync/SyncSettingsView.test.ts src/client/sync/sync-sy01-sy06-sy07-sy09.test.ts` | PASS |
| Batch 4 校验与回归 | `node scripts/check-layout.mjs --fail`、`node scripts/check-plans.mjs`、`node --test tests/file-size-ratchet.test.ts`、`node --test src/sync/v2/coordinator/{host-autosync,v2-autosync-round,remote-probe,sync-group}.test.ts src/sync/v2/core/fsm.test.ts src/sync/v2/engine/{snapshot-objects,local-readers}.test.ts` | PASS（52/52 + 3/3） |
| Batch 5 校验与回归 | `node scripts/check-layout.mjs --fail`、`node scripts/check-plans.mjs`、`node --test tests/file-size-ratchet.test.ts`、核心 `src/sync/` 17 个测试文件回归 | PASS（layout 0 问题、plans OK、ratchet 3/3、回归 202/203，唯一失败 `autosync-v2-lock.test.ts` 为缺 `node_modules/js-yaml`） |
| Batch 6 文档与护栏门禁 | `audit-agent-context --check`、`check-doc-paths`、`check-plans`、`check-skills`、`check-changelog`、`check-doc-versions`、`check-agents-budget`、`check-layout --fail`、`run-tests-runner.test.ts` | PASS（2,477 引用 0 缺失、84 文件库存一致、9/9 单测通过；`check-capability-map.mjs` 与 `check-design-format.mjs` 因缺 `js-yaml` 阻塞） |
| `npm ci` / `npm run typecheck` / `npm run build` | `npm ci` | BLOCKED（`main` 基线 `package-lock.json` 缺 2 个 `@deepseek-ai/dsh-session-*` 条目） |

## 3 变更记录

- 初始化工作区与计划跟踪文档（无代码变更）。

## 4 遗留 / 下一步

- 全部 6 个 Batch 的代码、搬迁、测试清理、文档与护栏更新均已提交。
- 待 `main` 基线对齐 `package-lock.json` 后，补跑依赖 `node_modules` 的最终验收：`npm ci`、`npm run check:all`、`npm run typecheck:tests`、`npm run build` + `node --test src/client/bundle-selfcontained.test.ts`、`npm test`。
- Batch 4 遗留测试清理已完成：全仓 `src/`、`tests/`、`scripts/` 对 30 个已删 v1 `src/sync/*.ts` 文件的 import 已归零（仅 `src/core/model-tools.test.ts` 与 `src/adapters/plugins.test.ts` 因 worktree 缺 `node_modules/js-yaml` 待依赖安装后补跑；`src/core/engine-locale.test.ts` 中 1 条依赖 `js-yaml` 的用例同理）。
- Batch 2 遗留说明：`src/core/messages.ts` 中的 `sync.missing*` 旧文案键与 `src/core/analyzer.ts` / `src/core/import-planning.ts` 中的 3 条历史注释暂未改动，待 Batch 4 删除 `sync-engine.ts` 时一并清理。
