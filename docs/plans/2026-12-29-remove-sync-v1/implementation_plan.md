# 彻底移除 `sync v1` 并收口扁平化为单一 `sync` 架构（implementation plan）

**Goal:** 基于第一性原理与实测依赖拓扑，按方案 B 彻底移除 `sync v1` 引擎、旧同步路由与旧前端流程（不保留历史 v1 快照读取兼容），清理 `src/sync/v2/` 中 7 个冗余/未接线模块并接线 `core/fsm.ts`，最后完成目录扁平化与去 `v2` / `v1-compat` 命名收口。

**依据：** 用户指令与偏好对齐（方案 B；不保留历史 v1 快照读取；直接下线旧 v1 路由与 UI；清理 7 个冗余 v2 模块并接线 `fsm.ts`）；`AGENTS.md`；`scripts/check-plans.mjs`；`scripts/check-layout.mjs`。

- 文档面：`docs/index.md`、`docs/architecture/architecture-guardrails.md`、`AGENTS.md`

## 0 已核实事实

- **基线状态**：worktree `D:\Projects\personal\dsh-config-manager-remove-sync-v1`，分支 `refactor/remove-sync-v1`，起点 `main`（`db60b8de`）。
- **`src/sync/v2/` 未接线模块审计（106 个非测试文件中 10 个零生产调用）**：
  - 7 个冗余/未接线待删：`providers/observe-{git,s3,webdav}.ts`、`engine/local-diff-deps.ts`、`security/{redaction,keyring}.ts`、`model/device-compat.ts`。
  - 1 个待接线：`core/fsm.ts`（替换临时薄壳 `coordinator/phase.ts`）。
  - 2 个必须保留：`engine/eol-conflict-repair.ts`（`scripts/repair-sync-v2-eol.mjs` 在用）、`coordinator/test-fixtures.ts`（17 个测试文件在用）。
- **`src/sync/` 非 `v2` 源码文件拓扑（共 83 个）**：
  - **29 个 `v2` 传递依赖共享底座（必须保留）**：`baseline/unlanded-shape.ts`、`blob-store.ts`、`companion-sections.ts`、`fs.ts`、`gc-skip.ts`、`git/{credential-auth,git-transport}.ts`、`layout.ts`、`merge-keyed.ts`、`merge-types.ts`、`messages.ts`、`patch-line-identity.ts`、`plugin-data-limit.ts`、`plugin-removal-apply.ts`、`plugin-removals.ts`、`s3/{messages,s3-providers,sigv4}.ts`、`snapshot-crypto.ts`、`snapshot-json.ts`、`sync-config.ts`、`sync-scope.ts`、`sync-selection.ts`、`sync-state.ts`、`text-merge.ts`、`transport.ts`、`workdir/{rebuild-guard,v2-workdir}.ts`、`workspace-merge.ts`。
  - **13 个寄居 `src/sync/` 的通用宿主/备份/调度能力（必须保留，剥离 v1 引擎依赖）**：`auto-apply-sections.ts`、`autosync-config.ts`、`autosync-scheduler.ts`、`backup-files.ts`、`backup-schedule-config.ts`、`backup-scheduler.ts`、`config-issue-reporting.ts`、`github-auth.ts`、`retention-policy.ts`、`risk.ts`、`sync-scope-boot.ts`、`sync-scope-status.ts`、`ui-prefs.ts`。
  - **8 个仅服务 v1 引擎的外部引用文件（解绑后删除）**：`sync-engine.ts`、`sync-session.ts`、`sync-history.ts`、`baseline/staleness.ts`、`git/repo-adapter.ts`、`gist/gist-transport.ts`、`s3/s3-transport.ts`、`webdav/webdav-transport.ts`。
  - **33 个纯 v1 内部文件**（先核实 `autosync-scheduler.ts` 依赖的少量辅助如 `autosync-backoff.ts` / `autosync-repeat.ts` / `sync-watcher.ts` / `watch-scope.ts`，其余全部删除）。
- **`src/sync/v2/v1-compat/` 误命名注意**：
  - `home-base.ts` 与 `manifest-build.ts` 被 `v2` 核心模块重度依赖，**不可删除**，应在扁平化阶段迁出至 `src/sync/model/`；
  - `v1-snapshots.ts` 仅用于读取历史 v1 快照，按 A2 决策解绑后移除。
- **外部引用面**：
  - `src/sync/` 外 19 个文件引用 `SyncEngine` / `makeSyncEngine` / `sync-engine.ts`（含 `src/index.ts`、`src/host/{autosync-wiring,route-env-builder}.ts`、`src/routes/{sync,consult,context,model-tools-deps}.ts`、`src/core/{model-tools,model-tool-plans,cache-cleaner,import-defaults,mcp-connector-store,messages}.ts`、`src/utils/workdir-lock.ts`、`src/client/market/market-api.ts`、`src/client/sync/{sync-api,sync-view,use-sync-panel-controller,apply-skipped}.ts`）。
  - `src/client/sync/` 共 65 个非测试文件（其中 `v2/` 目录 13 个）。

## 1 决策

| # | 决策 | 理由 |
| --- | --- | --- |
| 1 | 采用 **方案 B**：先彻底移除 v1 引擎/路由/UI，再单独执行目录扁平化 | 避免把行为删改与大规模路径搬迁混在同一个提交里，每批均可独立验证和回退 |
| 2 | **不保留**历史 v1 快照读取兼容（移除 `v1-compat/v1-snapshots.ts`） | 用户明确确认放弃读取历史 v1 快照/回滚点 |
| 3 | **直接下线**旧 v1 同步路由与前端流程，只保留 v2 路由与 UI | 消除双套 API/UI 的长期维护成本 |
| 4 | **一并清理** 7 个冗余/未接线 v2 模块并接线 `core/fsm.ts` | 避免带着死代码进入扁平化；补齐新任务重置、恢复期禁取消与锚点续跑三个不变式 |
| 5 | **保留** `eol-conflict-repair.ts` 与 `test-fixtures.ts` | 前者被 `scripts/repair-sync-v2-eol.mjs` 调用，后者被 17 个测试引用 |

## 2 分批改动面

### Batch 1：清理 v2 冗余模块 + 接线 `fsm.ts` + 移除 `v1-snapshots.ts`

- 删除（含对应 `*.test.ts`）：`providers/observe-{git,s3,webdav}.ts`、`engine/local-diff-deps.ts`、`security/{redaction,keyring}.ts`、`model/device-compat.ts`。
- 接线 `src/sync/v2/core/fsm.ts` 替换 `src/sync/v2/coordinator/phase.ts`。
- 解绑 `local-readers.ts`、`snapshot-objects.ts` 对 `v1-compat/v1-snapshots.ts` 的引用并删除 `v1-snapshots.ts` 及测试。
- 同步更新 `scripts/check-layout.mjs` 与 `scripts/run-tests.mjs`。

### Batch 2：下线 v1 同步路由与外部 `SyncEngine` 调用方

- 移除 `src/index.ts`、`src/host/{autosync-wiring,route-env-builder}.ts` 中 `makeSyncEngine` / `new SyncEngine(...)` 注入，收口为单一 v2 运行时与 v2 自动同步调度。
- 清理 `src/core/{model-tools,model-tool-plans,cache-cleaner,import-defaults,mcp-connector-store,messages}.ts`、`src/routes/{consult,context,model-tools-deps}.ts`、`src/utils/workdir-lock.ts` 中对 `SyncEngine` 的引用。
- 逐端点核查 `src/routes/sync.ts`：下线纯 v1 同步执行路由，保留/拆分通用配置、凭据、选择集、GitHub OAuth 与备份路由。

### Batch 3：下线旧 v1 前端同步流程（保留 v2 UI 与通用配置 UI）

- 逐组件核查 `src/client/sync/`（52 个非 `v2/` 文件），区分“通用配置 UI”与“v1 同步执行 UI”。
- 移除仅服务已下线 v1 路由的组件与弹窗，清理 `sync-api.ts`、`sync-view.ts`、`use-sync-panel-controller.ts`、`apply-skipped.ts`、`src/client/market/market-api.ts` 中的 v1 接口引用。

### Batch 4：删除纯 v1 引擎源码与测试

- 核实 `autosync-scheduler.ts` 的实际内部依赖（如 `autosync-backoff.ts`、`autosync-repeat.ts`、`sync-watcher.ts`、`watch-scope.ts`）后，批量删除分类 3（8 个）与其余分类 4 纯 v1 内部文件及测试。
- 从 `tests/file-size-ratchet.test.ts` 的 `CEILINGS` 移除已删除文件条目；同步更新 `scripts/run-tests.mjs`、`scripts/check-layout.mjs`。

### Batch 5：目录扁平化与去 `v2` / `v1-compat` 命名（纯搬迁提交）

- 将 `src/sync/v2/v1-compat/{home-base,manifest-build,types}.ts` 迁入 `src/sync/model/`，删除 `v1-compat/` 目录。
- 将 `src/sync/v2/*` 提升为 `src/sync/*`，与 29 个共享底座及 13 个宿主通用模块按职责整合。
- 批量更新 `src/`、`tests/`、`scripts/` 的 import 路径，不混入任何行为改动。

### Batch 6：文档与架构护栏收尾

- 更新 `docs/index.md`、`docs/architecture/architecture-guardrails.md`、`AGENTS.md`、`config/knip.json`、`scripts/check-layout.mjs` 中的失效路径与双引擎描述。
- 运行 `npm run audit:context` 与 `npm run check:docs`。

## 3 验收标准

| AC | 判据 |
| --- | --- |
| AC1 | 全仓零 `SyncEngine` / `makeSyncEngine` / `src/sync/sync-engine.ts` 引用，零纯 v1 同步执行路由与前端流程 |
| AC2 | `src/sync/v2/` 中的 7 个冗余模块与 `v1-snapshots.ts` 已删除，`core/fsm.ts` 已接线替换 `coordinator/phase.ts` |
| AC3 | `src/sync/v2/` 与 `v1-compat/` 历史目录已消除，仅保留单一扁平化 `src/sync/` 架构 |
| AC4 | 每批结束后相关门禁绿灯；最终 `npm run check:all`（0 违规）、`npm run typecheck:tests`、`npm run build` + `node --test src/client/bundle-selfcontained.test.ts`、`npm test` 全绿 |

## 4 边界 / 风险

- **最大风险点（Batch 2 & Batch 3）**：`src/routes/sync.ts` 与 `src/client/sync/` 中混杂了“通用配置/凭据/选择集/备份”与“v1 同步执行”，动手前必须先按端点/组件列清单再删，严禁误删 v2 仍依赖的配置保存、OAuth、选择集与备份调度。
- **独立提交原则（Batch 5）**：目录扁平化必须作为纯搬迁与 import 重写独立提交，避免混入业务逻辑修改。
- **守卫同步**：`scripts/check-layout.mjs`、`scripts/run-tests.mjs`、`tests/file-size-ratchet.test.ts` 会校验文件清单/计数/行数上限，删移时须同步更新。

## 5 非目标

- 不引入新的同步协议或新功能。
- 不删除 `src/sync/v2/engine/eol-conflict-repair.ts`（运维脚本专用）与 `src/sync/v2/coordinator/test-fixtures.ts`（测试共享夹具）。
