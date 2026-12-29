# Task Checklist — 彻底移除 `sync v1`（方案 B）

> Worktree：`D:\Projects\personal\dsh-config-manager-remove-sync-v1`
> Branch：`refactor/remove-sync-v1`（基于 `main` @ `db60b8de`）

## Batch 1：清理 v2 冗余模块 + 接线 `fsm.ts` + 移除 `v1-snapshots.ts`

- [x] 删除 7 个冗余/未接线 v2 模块及对应测试（`observe-{git,s3,webdav}.ts`、`local-diff-deps.ts`、`security/{redaction,keyring}.ts`、`model/device-compat.ts`）
- [x] 用 `src/sync/v2/core/fsm.ts` 替换 `src/sync/v2/coordinator/phase.ts` 并接入三项不变式
- [x] 解绑 `local-readers.ts`、`snapshot-objects.ts` 并移除 `v1-compat/v1-snapshots.ts` 及测试
- [x] 更新 `scripts/run-tests.mjs` 并通过 `fsm.test.ts` / `sync-group.test.ts` / `snapshot-objects.test.ts` / `local-readers.test.ts` / `check-layout.mjs --fail`

## Batch 2：下线 v1 同步路由与外部 `SyncEngine` 调用方

- [x] 盘点 `src/routes/sync.ts` 全部 26 个端点并经用户确认（保留 15 个，下线 B 类 7 个 + C 类 4 个）
- [x] 移除 `src/index.ts`、`src/host/{autosync-wiring,route-env-builder}.ts` 中 `makeSyncEngine` / `SyncEngine` 注入，收口至 v2 运行时
- [x] 清理 `src/core/*`、`src/routes/{consult,context,model-tools-deps}.ts`、`src/utils/workdir-lock.ts` 的 `SyncEngine` 引用
- [x] 下线纯 v1 同步执行路由及远端快照/探测路由（共 11 个）并通过 Batch 2 验证

## Batch 3：下线旧 v1 前端同步流程

- [x] 盘点 `src/client/sync/`（52 个非 `v2/` 文件），区分通用配置 UI 与 v1 执行 UI（并经用户确认）
- [x] 移除仅服务 v1 路由的前端组件与接口引用，确保同步页完全走 v2 路由（已提交 `122deb9b`）
- [ ] 通过 `npm run build`、`bundle-selfcontained.test.ts`、`check:css`（BLOCKED：`main` 基线 `package-lock.json` 不同步导致 `npm ci` 失败；已跑通 `check-layout.mjs --fail`、`check-plans.mjs` 与 167/167 相关单测）

## Batch 4：删除纯 v1 引擎源码与测试

- [x] 核查 `autosync-scheduler.ts` 的内部辅助依赖并剥离 `makeSyncEngine` / `detectPhase` / `recordPendingMerge` / `executeSyncedPhases`（保留 v2 `runV2Round`、watcher、退避、锁与历史去重）
- [x] 确认零生产引用后删除 30 个纯 v1 引擎源码文件、17 个同名测试、23 个纯 v1 专项测试及 `tests/sync-merge/`，并清理 `sync-session.ts` 宿主接线
- [x] 清理 `tests/file-size-ratchet.test.ts` 已删登记项并通过 `check-layout.mjs --fail`、`check-plans.mjs`、`file-size-ratchet.test.ts`（3/3）及 `sync-v2` 回归（52/52）

## Batch 5：目录扁平化与去 `v2` / `v1-compat` 命名

- [x] 迁移 `v1-compat/{home-base,manifest-build,types}.ts`（含 `home-base.test.ts`）至 `src/sync/model/` 并删除 `v1-compat/`
- [x] 将 `src/sync/v2/*` 提升至 `src/sync/*`（`git mv` 224 文件），重写 243 文件中 698 条相对 import 与 24 文件路径字符串，同步 `scripts/lib/eol-conflict-repair.ts` 与 6 个测试的 `REPO_ROOT`/`WORKER` 层级及 `scripts/check-layout.mjs` 棘轮表
- [ ] 通过 `npm run build`、`bundle-selfcontained.test.ts`、`check:all`、`npm test`（BLOCKED：`main` 基线 `package-lock.json` 不同步导致 `npm ci` 失败；已跑通 `check-layout.mjs --fail`、`check-plans.mjs`、`file-size-ratchet.test.ts`（3/3）及核心 `src/sync/` 回归（202/203，唯一失败为缺 `js-yaml`））

## Batch 6：文档与架构护栏收尾

- [x] 核查并更新 `docs/architecture/capability-map.yaml`（`src/sync/v2/*` → `src/sync/*`）、`docs/architecture/{core,sync}.md` 残留反引号与 v1 描述、移除 `scripts/run-tests.mjs` 失效权重项 `src/sync/sync-engine.test.ts`（`AGENTS.md`、`config/knip.json`、`docs/index.md`、`architecture-guardrails.md` 均无失效引用）
- [x] 重生 `docs/audits/agent-context-inventory.generated.md` 并跑通全部无外部依赖门禁（`audit-agent-context --check`、`check-doc-paths`、`check-plans`、`check-skills`、`check-changelog`、`check-doc-versions`、`check-agents-budget`、`check-layout --fail`、`run-tests-runner.test.ts` 9/9）
- [ ] 运行依赖 `node_modules` 的门禁（`check-capability-map.mjs`、`check-design-format.mjs`、`npm run docs:lint`、`check:prose`、`check:all`、`typecheck:tests`、`build`、`npm test`）（BLOCKED：`main` 基线 `package-lock.json` 不同步导致 `npm ci` 失败）
