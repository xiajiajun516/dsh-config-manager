# Walkthrough — 统一同步命名空间多通道增量

> 状态：done

## 1 改动

- **类型**：`src/sync/v2/namespace/types.ts` 的 `SyncV2NamespaceView.mode` 增加 `'error'`；新增 `SyncV2NamespaceViews`（`{ views: SyncV2NamespaceView[] }`）。
- **多通道 GET**：`src/sync/v2/namespace/api.ts` 的 `readSyncV2Namespace` 改为返回 `{ views }`；用 `listConfiguredChannels` + `readSyncConfigFor` 按固定顺序 `git → webdav → s3 → gist` 只构建已配置通道的视图（无已配置通道 `views: []`；`options.config` 显式传入时保留为单通道来源，`null` → `views: []`）。每个通道独立 try/catch：探测/构建失败时该行 `mode:'error'`、`reason:'probe-failed'`、`active/target/legacy: null`，不回显路径/stderr/凭据，其他行照常；Gist 已配置返回 `mode:'unsupported'`、`reason:'channel-unsupported'`。
- **按通道 POST**：`SyncV2NamespaceApiOptions` 增加可选 `channel`。`resolveMigrationChannel` 校验 `channel`：非法/空串 → `SyncV2NamespaceError('invalid-request')`；显式未配置 → `('unconfigured','channel-unconfigured')`；Gist 已配置/不支持 → `('unsupported','channel-unsupported')`；缺省 = `readFullSyncConfig` 的活动 transport。按解析出的通道配置分发既有 Git/WebDAV/S3 preview/apply 实现；planId 原有哈希已含 channel，因此跨通道 apply 在写门内重算后返回 `plan-changed` 零写入。
- **路由**：`src/routes/sync-v2.ts` 的 GET 返回 `{ views }`；POST 校验 `channel` 为 `git|webdav|s3|gist`（否则 400 `invalid-request`）并透传 preview/apply；既有错误映射（409 `plan-changed`/`migration-blocked`、400 `channel-unconfigured`/`channel-unsupported`）、写门 `sync-v2-namespace-migrate`、成功后 `invalidateRuntime('namespace-migrated')` 保持不变。
- **测试**：新增 `src/sync/v2/namespace/multi-channel.test.ts`（无配置/单通道/多通道固定顺序与 legacy 独立/Gist unsupported/单通道探测失败隔离且不泄密/非活动 S3 与 Git 按 channel 迁移/缺省活动通道/跨通道 planId/未配置、不支持、非法 channel/多通道 blocked 独立）；更新 `api.test.ts`、`cloud-auth.test.ts`、`branch-wiring.test.ts` 的 `{views}` 形状与单通道失败语义；更新 `src/routes/sync-v2.test.ts`（增加多通道 channel 路由用例，B2 用例改为 GET `mode:'error'` + preview failure 信封）与 `tests/conformance/sync-v2-api.test.ts`。
- **文档**：`docs/contracts/sync-v2-api-v1.md` 端点 11、`docs/architecture/sync.md` §18、`docs/architecture/sync-rules.md`、`docs/evidence/sync-channel.md`、`CHANGELOG.md` Unreleased 中英双语条目；`docs/audits/agent-context-inventory.generated.md` 按 `node scripts/audit-agent-context.mjs` 重生成。
- **未改**：`src/client/**`、`src/ui/**`（界面队并行改动，含其新文件，未触碰）、Gist/github-rest/rest、v1 WebDAV/S3、`.archify/`、其他队文件；未 commit/push/暂存。
- **审查 B1 返工**：`src/sync/v2/namespace/api.ts` 的 `configuredChannels` 不再对 `listConfiguredChannels` 认可但 `readSyncConfigFor` 返回 null 的通道静默跳过，而是产出 `mode:'error'`、`reason:'config-invalid'`、`active/target/legacy:null`、`configuredBranch:null` 的行；`multi-channel.test.ts` 新增 SEC-01 拒绝私网 `git.repoUrl` 与多 S3 provider 无活动指针两组用例；契约端点 11、`sync.md §18`、`sync-rules.md`、`docs/evidence/sync-channel.md` 与 CHANGELOG 同步更新。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红（T1/T2） | `node --test src/sync/v2/namespace/multi-channel.test.ts` | 实现前 exit 1：视图形状 `views` 缺失、`channel` 未生效（`'s3' !== 'git'`）、未配置 channel 未拒绝等断言失败；实现后转绿 |
| 新增/改动 API 与路由/conformance | `node --test src/sync/v2/namespace/multi-channel.test.ts src/sync/v2/namespace/api.test.ts src/sync/v2/namespace/cloud-auth.test.ts src/sync/v2/namespace/branch-wiring.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts` | tests 76 / pass 76 / fail 0 / skipped 0，duration_ms 55128.87，exit 0 |
| 相关回归合集 | `node --test src/sync/v2/namespace/git.test.ts src/sync/v2/namespace/cloud.test.ts src/sync/v2/namespace/cloud-auth.test.ts src/sync/v2/namespace/migrate-cloud.test.ts src/sync/v2/namespace/api.test.ts src/sync/v2/namespace/multi-channel.test.ts src/sync/v2/namespace/branch-wiring.test.ts src/sync/v2/providers/git-provider.test.ts src/sync/v2/providers/git-shared-branch.test.ts src/sync/v2/providers/git-shared-branch-recovery.test.ts src/sync/v2/engine/host-diff.test.ts src/sync/v2/timeline/remote-timeline.test.ts src/sync/v2/engine/host-restore.test.ts src/sync/v2/providers/webdav-provider.test.ts src/sync/v2/providers/s3-provider.test.ts src/routes/sync.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | tests 212 / pass 212 / fail 0 / skipped 0，duration_ms 75719.57，exit 0 |
| typecheck | `npm run typecheck` | PASS（exit 0） |
| build（仅 build 覆盖 TEMP/TMP） | `TEMP=TMP=.tmp/buildtmp npm run build` | PASS（exit 0，Build complete in 1832ms；`t32` 修复后最终复跑 Build complete in 14991ms） |
| bundle 自检（build 后） | `node --test src/client/bundle-selfcontained.test.ts` | tests 1 / pass 1 / fail 0，duration_ms 697.44，exit 0；最终 build 后复跑 exit 0，fail 0，duration_ms 1741.41 |
| check-plans | `node scripts/check-plans.mjs` | OK（55 个计划目录）；界面队修正其文档面后通过 |
| check:all | `npm run check:all` | 首跑 exit 1 因界面队计划文档面花括号路径；界面队修正且其 `model.test.ts` 类型修正后复跑 exit 0（含 shape/arch/docs/css/layout/typecheck） |
| check:docs / docs:lint / doc-paths | `npm run check:docs`、`npm run docs:lint`、`node scripts/check-doc-paths.mjs` | 均 exit 0（docs:lint 274 files 0 issues；doc-paths scanned=54 refs=2560 missing=0；prose-duplication OK；inventory OK） |
| 阶段 1+2 命名空间回归 | `node --test src/sync/v2/namespace/git.test.ts src/sync/v2/namespace/cloud.test.ts src/sync/v2/namespace/migrate-cloud.test.ts` | tests 17 / pass 17 / fail 0，duration_ms 24690.84，exit 0 |
| 全量测试（首轮） | `npm test`（系统 TEMP） | exit 1：tests 9623 / pass 9617 / fail 2 / skipped 4，duration_ms 443318.68（约 443.3s）。两项失败均涉及并行界面文件：① `t32 源码守卫` 命中同步侧 `src/sync/v2/namespace/api.ts` 的通道数组 + `src/ui/sync-namespace/model.ts` 两处通道数组；② `src/client/run-store.test.ts` P0-9 持久化字段白名单缺界面队新增的 `gitBranch` |
| t32 修复复验 | `node --test --test-name-pattern "t32 源码守卫" src/sync/sync-config.test.ts` | 同步侧数组已改为 `import { SYNC_CHANNELS }`，命中列表只剩 `src/ui/sync-namespace/model.ts`（界面队文件，未改）；相关复跑后见下 |
| 全量后相关复跑 | `node --test src/sync/v2/namespace/multi-channel.test.ts src/sync/v2/namespace/api.test.ts src/sync/v2/namespace/cloud-auth.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts`、`npm run typecheck` | tests 72 / pass 72 / fail 0 / skipped 0，duration_ms 54093.66，exit 0；typecheck exit 0 |
| 界面并行失败复验 | `node --test --test-name-pattern "t32 源码守卫" src/sync/sync-config.test.ts`、`node --test --test-name-pattern "P0-9: 持久化字段清单显式化" src/client/run-store.test.ts`、`node scripts/check-plans.mjs` | 界面队已修正 `src/ui/sync-namespace/model.ts`（改 import 共享清单）与 `src/client/run-store.test.ts`（白名单放行 `gitBranch`）；t32 exit 0、P0-9 exit 0、check-plans OK |
| 全量测试（最终） | `npm test`（系统 TEMP） | **exit 0，tests 9624 / pass 9620 / fail 0 / skipped 4，duration_ms 776234.36（约 776.2s）** |
| B1 先红/后绿 | `node --test --test-name-pattern "B1：" src/sync/v2/namespace/multi-channel.test.ts` | 修复前 exit 1：`views` 长度 0 而不是 1（git 行静默消失）；修复后 tests 1 / pass 1 / fail 0，duration_ms 307.09，exit 0 |
| B1 修复后相关回归 | `node --test src/sync/v2/namespace/{multi-channel,api,cloud-auth,branch-wiring,git,cloud,migrate-cloud}.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | tests 107 / pass 107 / fail 0 / skipped 0，duration_ms 61759.27，exit 0 |
| B1 修复后阶段 1+2 关键回归 | 阶段 1+2 namespace/providers/host-diff/timeline/host-restore/routes.sync/conformance/route-fence/parity 合集 | tests 213 / pass 213 / fail 0 / skipped 0，duration_ms 74425.46，exit 0 |
| B1 修复后 typecheck/check:all | `npm run typecheck`、`npm run check:all` | 均 exit 0 |
| B1 修复后 build/bundle | `TEMP=TMP=.tmp/buildtmp npm run build`、`node --test src/client/bundle-selfcontained.test.ts` | build exit 0（Build complete in 14440ms）；bundle exit 0、fail 0，duration_ms 2195.06 |
| B1 修复后全量测试（首轮） | `npm test`（系统 TEMP） | exit 1：tests 9634 / pass 9628 / fail 2 / skipped 4，duration_ms 452130.41。两项失败均在界面队并行文件 `src/client/sync/namespace/sync-namespace-wiring.test.ts`（NSW-03、NSW-06，界面审查返工期间源码/守卫不同步，全量运行撞上其写入中的瞬时态）；随后单独复跑该文件 9/9 通过 |
| B1 修复后全量测试（最终） | `npm test`（系统 TEMP） | **exit 0，tests 9634 / pass 9630 / fail 0 / skipped 4，duration_ms 460391.05（约 460.4s）** |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `multi-channel.test.ts`：无配置 `views:[]`（含显式 `config:null`）、单通道 `{views:[view]}`、Gist configured `unsupported`；多通道只列已配置、固定顺序且各自 legacy 独立 |
| AC2 | PASS（B1 返工后） | `multi-channel.test.ts`：WebDAV 探测抛错仅该行 `mode:'error'`/`reason:'probe-failed'`/`active,target,legacy:null`，Git/S3/Gist 行照常，响应不含绝对路径/凭据/`fatal:`；B1 新增：SEC-01 私网 `git.repoUrl` → git 行 `mode:'error'`/`reason:'config-invalid'`、`active/target/legacy/configuredBranch:null` 且不含地址/路径，Gist 行照常；多 S3 provider 无 active 指针 → s3 行 `config-invalid`、不泄露 endpoint/凭据；显式 POST 该通道仍 400 `channel-unconfigured`；`api.test.ts`/`cloud-auth.test.ts` 单通道 401 返回 error 视图且 preview/apply 仍 fail-closed；路由 B2 用例覆盖 GET error 视图 + preview failure 信封 |
| AC3 | PASS | `multi-channel.test.ts` 与路由多通道用例：缺省 = 活动通道；显式未配置 → `channel-unconfigured`；Gist 已配置 → `channel-unsupported`；非法/空串 → `invalid-request`；非活动 S3 与 Git 各自 preview/apply 成功且互不触碰；跨通道 planId → `plan-changed` 零写入；多通道 blocked 独立 |
| AC4 | PASS | 既有 Git/WebDAV/S3 迁移测试与 `api.test.ts`/`cloud-auth.test.ts` 通过（旧位置保留、幂等、planId、blocked、写门）；路由断言迁移后仅非活动通道被迁移、写门 op 与 `invalidateRuntime('namespace-migrated')` 触发；响应/错误无凭据或路径；Gist/github-rest/rest 与 v1 未改 |
| AC5 | PASS | 相关测试 107/107、阶段 1+2 关键回归 213/213；typecheck exit 0；check:all exit 0；check:docs exit 0；build exit 0（B1 返工后 14440ms）；bundle 1/1；B1 修复后全量 `npm test`（系统 TEMP）**exit 0，tests 9634 / pass 9630 / fail 0 / skipped 4，duration_ms 460391.05**；首轮全量/首轮 B1 全量的失败均为界面队并行文件（t32/P0-9、sync-namespace-wiring 瞬时态），界面队修正/稳定后复验通过；文档面与 CHANGELOG 已更新；`git remote -v` 仍 GitHub，staged 空 |

## 4 决策 / 偏差（Ruling）

- Ruling: `options.config` 显式传入保留单通道语义；路由层始终用 `listConfiguredChannels` + `readSyncConfigFor` 读取全部已配置通道（含 schema v5 与云端点配置，不读凭据值）。
- Ruling: 单通道探测失败从「GET 抛整体 failure 信封」改为该行 `mode:'error'`/`probe-failed`（契约要求不拖垮其他行）；preview/apply 失败仍保持既有 failure 信封与脱敏；因此更新了 B2 路由用例与 cloud-auth 401 GET 断言。
- Ruling: `channel` 解析先校验枚举/未配置（`channel-unconfigured`），已配置 Gist 或活跃不支持通道才返回 `channel-unsupported`；显式未配置 gist 同样视为未配置。
- Ruling（B1 返工）：`listConfiguredChannels` 认可但 `readSyncConfigFor` 读不出（如 repoUrl 被 SEC-01 校验丢弃、多 S3 provider 无活动指针）的通道不得静默跳过；返回 `mode:'error'`、`reason:'config-invalid'`、`active/target/legacy:null`、`configuredBranch:null` 的行，不泄露路径/凭据；显式 POST 该通道仍返回 400 `channel-unconfigured`（既有显式错误语义），并写入契约。

## 5 未验证 / 遗留

- 真实 WebDAV/S3/Git 远程服务上的多通道同时探测与迁移耗时未真机验证；仍由内存假 provider、本地 Basic Auth HTTP 假服务与真实本地 bare 仓库覆盖。
- 多通道 GET 会顺序探测所有已配置通道（最多 4 条），最坏耗时线性增长；单通道探测沿用各自 120s 预算。
- 多通道迁移成功后 `invalidateRuntime('namespace-migrated')` 为全局失效（按既有语义）。
- 首轮全量两处失败归属界面队并行文件，未改：`src/ui/sync-namespace/model.ts` 的通道数组字面量（`t32`）与 `src/client/run-store.test.ts` 的 P0-9 白名单缺 `gitBranch`。同步侧 `src/sync/v2/namespace/api.ts` 的通道数组已改为运行时 `import { SYNC_CHANNELS }`；界面队随后修正了这两处，复验 t32/P0-9 通过，全量复跑 exit 0。
- `npm run check:all` 在界面队修正其计划文档面与 `src/ui/sync-namespace/model.test.ts` 类型后已通过（exit 0）。
