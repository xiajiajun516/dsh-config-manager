# 陌生工程师接手评估：命名、抽象与职责收口（implementation plan）

**Goal:** 以「陌生工程师接手」视角量化认知成本，并在不改对外契约的前提下，清理仅测试/脚本存活的 v1 快照级同步通道、解码内部代号与歧义命名、补上体量棘轮覆盖缺口与首站文档漂移。

**依据：** 用户 2026-12-29 指令（新 worktree/分支、模拟陌生工程师接手、优化命名/抽象/职责）与范围确认（三批全做）；`AGENTS.md`、`docs/architecture/core.md` §7（抽象准入与改动纪律）、`docs/plans/README.md`、`docs/contributing/doc-maintenance.md`。

- 文档面：`DEVELOPERS.md`、`docs/architecture/core.md`、`docs/architecture/sync.md`、`docs/agents/domain.md`、`scripts/repo-shape.mjs`、`scripts/check-doc-paths.mjs`（根词表在 T3 新建后登记）。

## 0 已核实事实

- **基线与规模**：worktree `.agents/worktrees/refactor-cognitive-cost`，分支 `refactor-cognitive-cost`，起点 `main`（`75336659`）。`src/` 非测试源码 906 个文件、235,102 行（ts/tsx/css/html，排除 `*.test.ts`）；按棘轮口径 ≥1400 行的文件 22 个。
- **v1 快照级 Transport 已不在生产路径**：
  - `createHostSyncTransport()`（`src/host/autosync-wiring.ts`）是 `new GitTransport/GistTransport/WebDavTransport/S3Transport` 的唯一生产侧构造点；它的唯一调用方是 `src/host/host.test.ts`（经 `src/host/index.ts` 导出，但 `src/index.ts` 不 import 该符号）。
  - `S3Transport` 另被 `scripts/oss-live-check.mjs` 使用（`oss:check` 可选脚本），因此本轮保留。
  - `GitTransportError`、`busyMessageParams`、`defaultGitExec`、`GitWorkDirFacts` 等共享符号仍被 `src/sync/workdir/v2-workdir.ts`、`src/sync/workdir/rebuild-guard.ts`、`src/sync/providers/git-provider.ts` 等生产模块使用，必须保留。
- **命名歧义**：`core/rollback.ts`（导入失败补偿，9 个 importer）与 `core/rollback-point.ts` + `core/rollback/*`（对话回退）同名不同域；`core/sec01.ts` 仅 2 个生产 importer（`src/adapters/self.ts`、`src/core/restore.ts`）；`core/messages.ts` 是基础目录（136 个 importer），`core/messages-core.ts` 反而是 core 域追加目录（28 个 importer）。
- **文档漂移**：`DEVELOPERS.md` 仍写「7 端点路由」「16 个真实配置适配器」「九步导入向导」「样式全在 src/client/config-manager.module.css」；实测 `tests/route/route-parity.test.ts` 的 `ROUTE_SNAPSHOT` 89 条、`src/schema/section-registry.ts` 的 `SECTION_IDS` 20 项、`src/ui/import-stepper.ts` 的 `IMPORT_STAGES` 6 段、`src/client/config-manager.module.css` 32 行（聚合器）。`docs/architecture/core.md` 写 `SECTION_IDS` 17 项、路由 84 条，均已过时。
- **棘轮覆盖缺口**：`tests/file-size-ratchet.test.ts` 的 `CEILINGS` 只登记 4 个文件；`src/` 下 ≥1400 行的非测试文件共 22 个，另 18 个未登记（如 `src/sync/providers/git-provider.ts` 2277、`src/client/sync/sync-locales.ts` 2250、`src/sync/git/git-transport.ts` 2185、`src/client/sync/sync-api.ts` 2087）。守卫只校验已登记项，不扫描全仓。
- **GLOSSARY**：`docs/agents/domain.md` 指向根 `GLOSSARY.md`，但文件尚不存在；`scripts/repo-shape.mjs` 的 `ROOT_ALLOWLIST` 与 `scripts/check-doc-paths.mjs` 的 `ROOT_FILES` 未包含它。

## 1 决策

| # | 决策 | 理由 |
| --- | --- | --- |
| 1 | 删除 `createHostSyncTransport` 与 `GistTransport`/`WebDavTransport`/`GitTransport` 类及专属测试；`S3Transport` 暂留（`oss:check` 脚本依赖）并注明用途 | 消除「两套通道并存」的误判；共享 helper 与 `GitTransportError` 等生产符号保留 |
| 2 | `git-transport.ts` 去掉类后只留共享 helper，文件名改为 `git-exec.ts` | 文件名与职责一致；避免继续用 transport 指代 helper 集合 |
| 3 | `core/sec01.ts` → `sync-config-guard.ts`；`core/rollback.ts` → `import-rollback.ts`；`core/messages-core.ts` → `messages-core-domain.ts` | 解码审计/阶段代号与歧义命名；三处均只有少量 importer，改动局部 |
| 4 | 新建根 `GLOSSARY.md` 并登记进 `ROOT_ALLOWLIST` 与 `ROOT_FILES` | 给陌生工程师一份规范词与禁用同义词，止住命名漂移 |
| 5 | 不重命名对外 URL `/api/dsh-config-manager/sync/v2/*`、持久化目录 `sync/v2` 与 `syncDir/v2/work` | 对外契约与既有用户数据，不能随内部命名改动 |
| 6 | 棘轮新增「全仓 ≥1400 行非测试源文件必须登记」扫描并补登记 18 个漏网文件（只冻结现状） | 让守卫与它声称的规则一致；拆巨型文件另立计划 |
| 7 | 首站文档的写死计数改为真源指针或实测值 | 计数会漂移，指针不会 |

## 2 改动面

- **批次 1（死通道）**：`src/host/autosync-wiring.ts`、`src/host/index.ts`、`src/host/host.test.ts`；删除 `src/sync/gist/gist-transport.ts`、`src/sync/gist/index.ts`、`src/sync/webdav/webdav-transport.ts`、`src/sync/webdav/index.ts` 及各自专属测试；`src/sync/git/git-transport.ts` 拆出共享 helper 为 `src/sync/git/git-exec.ts`，删除 `GitTransport` 类与 `src/sync/git/git-transport.test.ts`、`git-clone-auth.test.ts`、`git-probe.test.ts`；更新 `src/sync/git/index.ts`、`src/sync/workdir/v2-workdir.ts`、`src/sync/workdir/rebuild-guard.ts`、`src/sync/providers/*`、`src/market/*`、`src/sync/engine/host-diff.ts`、`src/sync/namespace/api.ts`、`src/sync/timeline/remote-timeline.ts`、`src/sync/layout.ts`、`src/utils/workdir-lock.ts` 等 import；`src/sync/blob-store.test.ts` 的 WebDAV 端到端用例改写或移除（不再依赖已删除的 transport）。
- **批次 2（命名）**：`src/core/sec01.ts` 改名与导出符号重命名；`src/core/rollback.ts` → `import-rollback.ts`；`src/core/messages-core.ts` → `messages-core-domain.ts`；同步 `src/`、`tests/`、`scripts/`、`docs/` 中的引用；新建 `GLOSSARY.md` 并改 `scripts/repo-shape.mjs`、`scripts/check-doc-paths.mjs`、`docs/index.md`/`docs/agents/domain.md` 的入口。
- **批次 3（守卫与文档）**：`tests/file-size-ratchet.test.ts` 增加全仓扫描断言并补登记 18 个文件；`DEVELOPERS.md` 架构块与页面落位改为指针/实测值；`docs/architecture/core.md` 的 `SECTION_IDS` 与路由计数改为指针或实测值。
- 文档面：见上；`CHANGELOG.md` 的 Unreleased 是否需要条目在收尾时按 `check-changelog` 判定。

## 3 验收标准

| AC | 判据 |
| --- | --- |
| AC1 | 全仓非测试源码零 `createHostSyncTransport`、零 `GistTransport`/`WebDavTransport`/`GitTransport` 类实例化；`S3Transport` 仅剩 `scripts/oss-live-check.mjs` 与测试引用；`GitTransportError` 等共享符号仍可用且生产 import 已指向新模块 |
| AC2 | `sec01.ts`、`rollback.ts`（导入补偿）、`messages-core.ts` 旧路径与旧导出名全仓零残留（文档面同步）；新文件名与职责一致 |
| AC3 | 根 `GLOSSARY.md` 存在、被 `docs/index.md` 与 `docs/agents/domain.md` 可达、`npm run check:shape` 与 `npm run check:docs` 通过 |
| AC4 | `tests/file-size-ratchet.test.ts` 新增的全仓扫描断言通过，22 个 ≥1400 行文件全部登记；`node --test tests/file-size-ratchet.test.ts` 通过 |
| AC5 | `DEVELOPERS.md` 与 `docs/architecture/core.md` 不再含已证伪的写死计数（7 端点 / 16 适配器 / 九步 / 17 项 / 84 条） |
| AC6 | `npm run typecheck`、`npm run typecheck:tests`、相关 `node --test`、`npm run check:all`、`npm run build` 通过（输出记入 walkthrough） |

## 4 边界 / 风险

- **测试删除的覆盖风险**：`git-transport.test.ts` 等主要覆盖已删除的 v1 类；共享 helper 仍有 `git-exec-kill.test.ts` 与 `providers/git-*.test.ts` 覆盖，收尾需跑全量 `npm test` 并记录失败项。
- **`blob-store.test.ts` 的 WebDAV 端到端用例**：依赖 `WebDavTransport`，改写需保持「同内容零重传」断言不丢；若无法用现有 live provider 表达，则删除该单测并在 walkthrough 说明残余覆盖。
- **`gist/messages.ts`、`s3/messages.ts` 与 `tests/helpers/i18n-scan.ts`**：目录注册与 i18n 守卫白名单耦合；本轮不删目录文件，避免动到 captain 审批项，记入遗留。
- **改名后的文档路径**：`scripts/check-doc-paths.mjs` 会扫活文档中的反引号路径，需同步所有活文档引用；计划目录（`docs/plans/`）不在其扫描范围。
- **工作树依赖**：`npm ci --legacy-peer-deps` 的 `prepare` 构建在本地失败，但 `node_modules` 已就绪且 `npm run typecheck` 通过；构建失败原因在收尾时复核。

## 5 非目标

- 不拆巨型文件（仅登记进棘轮冻结现状）。
- 不整簇重命名 `core/rollback-*`（对话回退）与 `src/ui/rollback-view.ts`。
- 不改 `/api/dsh-config-manager/sync/v2/*`、`sync/v2` 数据目录与任何持久化格式。
- 不删除 `S3Transport` / `oss:check` 脚本，不动 UI 与样式。
- 不修改 `CHANGELOG` 版本号与发布流程。
