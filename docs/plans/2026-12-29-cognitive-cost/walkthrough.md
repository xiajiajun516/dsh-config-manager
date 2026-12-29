# Walkthrough — 陌生工程师接手评估：命名、抽象与职责收口

> 状态：done

## 1 改动

- **评估与计划**：`docs/plans/2026-12-29-cognitive-cost/` 三件套；评估事实与量化数字在 `implementation_plan.md` §0。
- **批次 1（`35845650`）**：删除 `createHostSyncTransport` 与 `GistTransport` / `WebDavTransport` / `GitTransport` 类及专属测试（约 1 万行删除）；共享 helper 抽为 `src/sync/git/git-exec.ts`；`S3Transport` 仅保留给 `oss:check` 脚本；`src/sync/blob-store.test.ts` 去掉依赖 `WebDavTransport` 的 v1 端到端用例；同步 `docs/architecture/sync.md`、`sync-rules.md`、`docs/contracts/sync-channel-v1.md`、`docs/known-issues/{known-limits,tech-debt}.md`、`docs/overview.md`、`DEVELOPERS.md` 中的失效引用；删去 barrel 中不再被使用的 `isGistConfig` / `isS3Config` 导出。
- **批次 2（`2752647f`）**：`src/core/sec01.ts` → `src/core/sync-config-guard.ts`（导出 `SYNC_CONFIG_BLOCKED_*` / `isSyncConfig*`，保留冻结文案键 `restore.sec01Blocked`）；`src/core/rollback.ts` → `src/core/import-rollback.ts`；`src/core/messages-core.ts` → `src/core/messages-core-domain.ts`；新增根 `GLOSSARY.md`，登记进 `scripts/repo-shape.mjs` 的 `ROOT_ALLOWLIST` 与 `scripts/check-doc-paths.mjs` 的 `ROOT_FILES`，在 `docs/index.md` 与 `docs/agents/domain.md` 建入口；全仓引用同步。
- **批次 3（`172d4691`）**：`tests/file-size-ratchet.test.ts` 新增 F-04 全仓扫描并补登记 17 个 ≥1400 行文件（只冻结现状）；`DEVELOPERS.md` 架构块重写为当前目录结构 + 真源指针，去掉「7 端点 / 16 适配器 / 九步 / 样式单文件」等过时表述；`docs/architecture/core.md` 的 `SECTION_IDS`、路由组、通道表述改指针或实测值；刷新 `docs/audits/agent-context-inventory.generated.md`。
- **收尾（`9a9221bb`）**：`tests/sync/workdir-rebuild-busy.test.ts` 改走 workdir barrel；`scripts/run-tests.mjs` 移除已删除 `git-transport.test.ts` 的隔离/权重条目。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 基线 typecheck | `npm run typecheck` | PASS（exit 0） |
| 批次 1 受影响测试 | `node --test`（host / v2-workdir / git-exec-kill / blob-store / providers git 系列 / workdir-rebuild-busy 等 11 个文件） | PASS（107 pass / 0 fail） |
| 批次 2 命名相关测试 | `node --test`（rollback / backup / self / engine-locale / i18n 守卫 / collection-drift / patch-file-snapshot / custom-data-rule-import / data-dirs-mvp） | PASS（127 pass / 0 fail） |
| 体量棘轮 | `node --test tests/file-size-ratchet.test.ts` | PASS（F-01..F-04，4/4） |
| knip 棘轮 | `npm run arch:unused` | PASS（unused exports 114/114，unused types 103/103） |
| 仓库形状 | `npm run check:shape` | PASS（根条目 18 / 允许 18；GLOSSARY 入库后） |
| 文档门禁 | `npm run check:docs` | PASS（markdownlint 0；doc-paths 59 文件 / 2529 refs / missing 0；plans OK；agent-context 84 文件） |
| 全量门禁 | `npm run check:all` | PASS（exit 0；shape / architecture / docs / css / layout / typecheck） |
| 全量测试 | `node scripts/run-tests.mjs --child-timeout-ms=600000` | PASS（exit 0；8642 tests / 8638 pass / 0 fail / 4 skipped / 168.3s） |
| 全量测试（首次） | `npm test` | 分片超时：默认 180s 下 shard-1 exit 124；同次 8071 pass / 0 fail。加长分片超时后重跑全绿 |
| 构建 | `npm run build`（本地先 `npm install typescript@7.1.2 --no-save --package-lock=false`） | PASS（exit 0；`lib/client.js` 与 `lib/client.d.ts` 生成；tsdown 报 "Emit types with typescript@7.1.2"） |
| 构建（锁定 7.0.2） | `npm run build` | FAIL（环境，非代码）：worktree 按 lock 安装的 typescript 7.0.2 的 tsgo 在本机 Windows 对临时目录 `mkdir ... Access is denied`；同一提交在 main checkout（node_modules 为 7.1.2）可构建 |
| 客户端 bundle 自包含 | `node --test src/client/bundle-selfcontained.test.ts` | PASS（1 pass / 0 fail） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 非测试源码零 `createHostSyncTransport`、零 `GistTransport` / `WebDavTransport` / `GitTransport` 类实例化；`S3Transport` 仅剩 `src/sync/s3/` 与 `scripts/oss-live-check.mjs`；`GitTransportError` / `defaultGitExec` 等生产 import 已指向 `src/sync/git/git-exec.ts`；typecheck / 相关测试 / arch:check 通过 |
| AC2 | PASS | `sec01.ts`、导入补偿 `rollback.ts`、`messages-core.ts` 旧路径与旧导出名在 `src/`、`tests/`、`scripts/`、活文档零残留（仅保留冻结文案键 `restore.sec01Blocked` 与历史台账 `docs/known-issues/known-gaps.md`） |
| AC3 | PASS | 根 `GLOSSARY.md` 存在，`docs/index.md` 与 `docs/agents/domain.md` 可达；`check:shape` 与 `check:docs` 通过 |
| AC4 | PASS | F-04 全仓扫描通过；21 个 ≥1400 行非测试源文件全部登记进 `CEILINGS`（4 原有 + 17 新登记） |
| AC5 | PASS | `DEVELOPERS.md` 与 `docs/architecture/core.md` 不再含「7 端点 / 16 适配器 / 九步 / 17 项 / 84 条」等已证伪计数；`check:docs` 通过 |
| AC6 | PASS | `typecheck`、`typecheck:tests`、相关 `node --test`、`check:all`、`build`（TS 7.1.2，见 §4）、`npm test` 均通过 |

## 4 决策 / 偏差（Ruling）

- Ruling: 保留 `/api/dsh-config-manager/sync/v2/*` URL、`sync/v2` 数据目录与 `sync/v2/work` 不改名 — 对外契约与既有用户数据 — 若错：只影响命名美观，无数据风险。
- Ruling: 保留 `restore.sec01Blocked` 文案键 — 基础目录 372 键指纹冻结在 `src/core/engine-locale.test.ts` — 若改：会破坏既有测试与已存文案契约。
- Ruling: 保留 `S3Transport` 与 `src/sync/gist/messages.ts` — 前者被 `oss:check` 脚本使用；后者被 i18n 守卫与目录测试引用（`KNOWN_CATALOG_FILES` 需 captain 审批） — 若删：脚本/守卫需同步改造，超出本轮。
- Ruling: 删除 `blob-store.test.ts` 的 WebDAV 端到端用例 — 它只验证已移除的 v1 `WebDavTransport` 上传语义；对象级 blob 行为由 providers 测试覆盖 — 若错：v1 快照级零重传路径无直接用例（该路径已移除）。
- Ruling: 内部 v2 目录/路由文件名不改 — 与仍存续的对外 API 版本 `/sync/v2` 对照 — 若错：新工程师仍需知道 v2 是 API 版本而非旧引擎。
- Ruling: 不写 `CHANGELOG` — 内部重构，无用户可见行为变化；`[Unreleased]` 已有 v1 移除条目 — 若错：发布亮点少一条内部说明（非用户价值）。
- Ruling: 构建验证临时用 typescript 7.1.2（`--no-save`，未改 `package.json` / `package-lock.json`）— 锁定的 7.0.2 tsgo 在本机 Windows 对临时目录 `mkdir` 报 EACCES（与代码无关，main checkout 可构建） — 若错：7.0.2 下客户端 dts 构建仍可能在 Windows 失败，需 CI 或升级依赖后确认。

## 5 未验证 / 遗留

- `package-lock.json` 锁定的 typescript 7.0.2 在本机 Windows 的 `npm run build`（tsdown dts 临时目录）仍失败；未修改依赖锁，建议在 CI 或升级 typescript 后复验。
- `src/sync/gist/messages.ts` 现仅被目录测试与 i18n 守卫引用（v1 gist 通道已删）；删除需同步 `tests/helpers/i18n-scan.ts` 的 `KNOWN_CATALOG_FILES` 与 `DEVELOPERS.md` 字典表，留待后续。
- `docs/architecture/sync.md` §3–§6 / §9 仍是 v1 快照级架构的历史叙述（已加「历史」标注并修正失效路径）；彻底重写为 v2-only 另立计划。
- 对话回退簇（`rollback-point.ts` + `rollback/*` + `ui/rollback-view.ts`）与 `phase3-*` 文件名未重命名（blast radius 大，记入后续）。
- 内部 `src/ui/sync-v2/`、`src/client/sync/v2/`、`src/routes/sync-v2.ts` 名称未改（与对外 API `/sync/v2` 对齐）。
- `npm test` 首次运行在默认 180s 分片超时下 shard-1 超时（同次 8071 pass / 0 fail）；加长到 600s 后 8642 / 8638 pass / 0 fail。
