# Walkthrough — WebDAV / S3 统一同步命名空间（阶段 2）

> 状态：done

## 1 改动

- **T1 云端位置推导与探测**：新增 `src/sync/v2/namespace/cloud.ts`：`deriveWebDavLegacyV2BaseUrl` / `deriveWebDavUnifiedV2BaseUrl`、`deriveS3LegacyV2Prefix` / `deriveS3UnifiedV2Prefix`、`cloudV2Locations(config)`（`webdav-collection` / `s3-prefix` 位置描述，`label`/`path` 不含凭据）、`probeCloudNamespace`（只读 `read({key:'manifest.json'})`，仅 `kind:'notfound'` 视为不存在，其余抛错）、`detectCloudNamespace`（统一存在优先，仅旧存在走旧，都不存在走统一）。旧 `/v2` 推导逐字保留原逻辑（WebDAV `/v2` 幂等、S3 base `v2` 特例）。
- **T2 宿主接线**：`src/sync/v2/engine/host-diff.ts` 的 `resolveSpecDetailed`/`specOf` 对 WebDAV/S3 构造统一/旧候选 spec，经注入 provider 工厂只读探测 `manifest.json` 后选择 spec；`resolveHostProviderSpec`、`makeHostDiffDeps`、`openHostProviderStack`、remote probe、timeline 等消费点自动使用同一结果；`hostProviderIdentity` 纳入解析后的实际 baseUrl/prefix 与模式（`unified`/`legacy`）；Gist 保持 `-v2` 与既有行为。`host-diff.test.ts` 更新 WebDAV 期望并补统一/旧/都无/探测错误/identity 用例。
- **T3 云端迁移与 API**：新增 `src/sync/v2/namespace/migrate-cloud.ts`：`readCloudNamespaceView`、`previewCloudNamespaceMigration`、`applyCloudNamespaceMigration`。planId = `sha256:` + sha256(canonical JSON `{schema:'dcm-sync-namespace-cloud-v1', channel, from, to, legacyManifestHash, legacyKeys:[{key,size}], targetKeys:[{key,size}]}` 排序)；preview 只读列两边键与 blocked 状态；apply 门内重算比对 planId，非 manifest 键先复制（目标已有相同字节跳过，不同字节/额外键 `target-has-other-data` 不覆盖），`manifest.json` 最后以 `ifNoneMatch:'*'` 写入并读回校验；写前重读旧 manifest 比对哈希（变化 `plan-changed`）；旧 `/v2` 零删除；`already-unified` 幂等；目标已有不同 manifest 阻断 `target-has-different-v2`。`api.ts` 的 `readSyncV2Namespace`/preview/apply 增加 WebDAV/S3 分发（Gist 仍 `unsupported`）；`routes/sync-v2.ts` 为测试注入 `providerFactory`，apply 成功后已复用 `invalidateRuntime('namespace-migrated')`。新增 `cloud.test.ts`、`migrate-cloud.test.ts`，扩充 `api.test.ts`、`routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。
- **WebDAV 深路径**：`WebDavProvider` 新增可选 `rootUrl`；`ensureBaseCollection` 在配置根下逐级 MKCOL（统一 base 为 `.../dsh-config-manager/objects` 时先建 `dsh-config-manager` 再建 `objects`），409 以 PROPFIND 确证，失败 `webdav-collection-create-failed` 且零 PUT；不越过配置根。`host-diff`/`migrate-cloud` 的 WebDAV spec 传 `rootUrl`。`webdav-provider.test.ts` 补深路径创建用例。
- **T4 文档**：更新 `docs/architecture/sync-rules.md`、`docs/architecture/sync.md`（§17）、`docs/contracts/sync-v2-api-v1.md`（端点 11 与云端迁移不变量）、`docs/contracts/sync-channel-v1.md`（§1.3）、`docs/known-issues/known-limits.md`（§41）、`docs/evidence/sync-channel.md`、`CHANGELOG.md`（Unreleased › Changed 中英双语，保留阶段 1 条目）。
- **首轮全量回归修复**：`makeSyncV2Runtime`、`remote-timeline` 的 `listHostRemoteV2Timeline`/`readHostRemoteV2VersionObjects`、`remote-commit-tree-source` 把测试注入的 `providerFactory` 透传给 `resolveHostProviderSpec`（自动探测使用注入 provider，不再访问真实网络）；相关旧断言更新为统一位置/模式；`sync-v2-profile-credential-scope`、`sync-v2-redteam-fixes`、`diff-handle-isolation` 等 19 个失败测试修复后通过。
- **审查 FAIL 返工（B1 认证 WebDAV）**：`WebDavProvider` 的 Basic 认证头来自 `connect()` 预取的密码；`host-diff.resolveSpecDetailed` 的 WebDAV/S3 统一/旧候选 provider 与 `migrate-cloud.buildProviders` 的 unified/legacy provider 均先 `await connect()` 再探测/读写（`connect()` 幂等、不触网；缺密码/认证失败 fail-closed）。新增 `cloud-auth.test.ts`：真实 `WebDavProvider` + 本地 Basic Auth HTTP 假服务覆盖自动判定（统一/旧/都无）、GET 视图、preview、apply、迁移后 unified、401 fail-closed 且零写入；`migrate-cloud.test.ts` 增加中途写失败后续跑用例。非阻断项：`assemble.ts`/`host-restore.ts` 透传 `providerFactory`；`host-diff` 缓存解析结果避免 identity+observe 双探测，失败回退统一默认位置；契约注明云端 `objects`/`bytes` 含 manifest。
- **未改**：`src/client/**`、`src/ui/**`、v1 WebDAV/S3 代码与布局、Gist/github-rest/rest、对象/manifest/加密/分块格式、阶段 1 行为；未 commit/push/暂存；`.archify/` 未触碰。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| T1 位置/探测 | `node --test src/sync/v2/namespace/cloud.test.ts` | tests 4 / pass 4 / fail 0，duration_ms 246.17 |
| T3 迁移 | `node --test src/sync/v2/namespace/migrate-cloud.test.ts` | tests 3 / pass 3 / fail 0，duration_ms 340.50（含 WebDAV/S3 原始键复制、manifest 最后写、旧位置保留、幂等、目标冲突不覆盖、续跑、plan-changed） |
| API（Git+云端） | `node --test src/sync/v2/namespace/api.test.ts src/sync/v2/namespace/migrate-cloud.test.ts` | tests 9 / pass 9 / fail 0，duration_ms 64520.18 |
| 路由/conformance | `node --test tests/conformance/sync-v2-api.test.ts src/routes/sync-v2.test.ts` | tests 57 / pass 57 / fail 0，duration_ms 24676.27（含 WebDAV namespace 迁移写门、plan-changed、runtime 失效） |
| 相关回归合集 | `node --test src/sync/v2/namespace/cloud.test.ts src/sync/v2/namespace/migrate-cloud.test.ts src/sync/v2/namespace/api.test.ts src/sync/v2/engine/host-diff.test.ts src/sync/v2/providers/observe-webdav.test.ts src/sync/v2/providers/observe-s3.test.ts src/sync/v2/providers/webdav-provider.test.ts src/sync/v2/providers/s3-provider.test.ts src/sync/v2/timeline/remote-timeline.test.ts src/sync/v2/engine/host-restore.test.ts src/sync/v2/coordinator/remote-probe.test.ts src/routes/sync-v2.test.ts tests/conformance/sync-v2-api.test.ts tests/route/route-fence.test.ts tests/route/route-parity.test.ts` | tests 170 / pass 170 / fail 0，duration_ms 66317.81 |
| WebDAV 深路径 | `node --test src/sync/v2/providers/webdav-provider.test.ts` | tests 17 / pass 17 / fail 0（含统一深路径逐级 MKCOL、不越过配置根） |
| host-diff | `node --test src/sync/v2/engine/host-diff.test.ts` | tests 17 / pass 17 / fail 0（含统一/旧/都无/探测错误/identity 模式） |
| typecheck | `npm run typecheck` | PASS（exit 0） |
| check:all | `npm run check:all` | PASS（exit 0；inventory 按脚本重生成后） |
| build | `TEMP=TMP=.tmp/buildtmp npm run build`（仅 build 覆盖 TEMP/TMP） | PASS（exit 0，2143ms） |
| bundle 自检 | `node --test src/client/bundle-selfcontained.test.ts`（build 后） | tests 1 / pass 1 / fail 0，duration_ms 759.80 |
| 全量测试（首轮） | `npm test`（系统 TEMP） | FAIL：19 项失败（均因测试未注入 providerFactory 导致自动探测访问真实 WebDAV/S3 地址，及两处旧身份/路径断言）；修复后重跑 |
| 全量测试（最终） | `npm test`（系统 TEMP） | PASS：tests 9588 / pass 9584 / fail 0 / skipped 4，duration_ms 458682.90（约 458.7s），exit 0 |
| B1 认证 WebDAV | `node --test src/sync/v2/namespace/cloud-auth.test.ts` | tests 2 / pass 2 / fail 0，duration_ms 485.96（真实 WebDavProvider + 本地 Basic Auth 假服务） |
| 迁移续跑 | `node --test src/sync/v2/namespace/migrate-cloud.test.ts` | tests 4 / pass 4 / fail 0（含中途写失败无 manifest、旧位置完整、重新 preview/apply 续跑） |
| B1 修复后相关回归 | 阶段 2 + 阶段 1 关键文件（namespace/cloud*/migrate-cloud/api/git/branch-wiring、host-diff、observe-webdav/s3、webdav/s3-provider、remote-timeline、host-restore、remote-probe、routes/sync-v2、conformance、route-fence/parity、git-shared-branch*、git-provider、git-connect-errors、sync-config、index.sync、routes/sync、v2-workdir） | tests 319 / pass 319 / fail 0，duration_ms 98981.20 |
| 此前失败文件回归 | `node --test src/sync/v2/engine/diff-handle-isolation.test.ts tests/sync-v2-audit-probes-regression.test.ts tests/sync-v2-crash-cuts.test.ts tests/sync-v2-large-chunked-e2e.test.ts tests/sync-v2-profile-credential-scope.test.ts tests/sync-v2-redteam-fixes.test.ts` | tests 50 / pass 50 / fail 0，duration_ms 9117.93 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `cloud.test.ts`：WebDAV 统一 `<url>/dsh-config-manager/objects`、legacy `/v2` 幂等；S3 统一 `<prefix>/objects`、legacy `<prefix>/v2`（含 base `'v2'` 特例）；位置 kind/label/path 不含凭据 |
| AC2 | PASS | `cloud.test.ts` 探测矩阵；`host-diff.test.ts` 统一有优先/仅旧走旧/都无走统一/探测错误 fail-closed；`cloud-auth.test.ts` 认证 WebDAV 自动判定（旧 `/v2`、统一、都无）且所有探测请求带 Authorization、零写入；401 缺凭据 fail-closed；WebDAV/S3 provider 现有测试通过 |
| AC3 | PASS | `migrate-cloud.test.ts` 仅旧有 → 视图 legacy/canMigrate true，迁移前统一位置不被写入；`cloud-auth.test.ts` 认证 WebDAV legacy 视图与旧位置继续可用；`api.test.ts` WebDAV/S3 视图；新/空位置走统一；v1 provider/observe 测试未回归 |
| AC4 | PASS | `migrate-cloud.test.ts` 原始键复制逐字节一致（含 chunks/history/密文）、manifest 最后 `ifNoneMatch:'*'` 并读回、旧位置零删除、幂等、目标不同 manifest/不同对象/额外键 blocked 不覆盖、部分目标续跑、中途写失败无 manifest 可续跑、旧 manifest 变化 plan-changed；`cloud-auth.test.ts` 认证 WebDAV preview/apply 成功；`routes/sync-v2.test.ts`/conformance 写门与 runtime 失效 |
| AC5 | PASS | `cloud-auth.test.ts` 认证 WebDAV 迁移后统一位置可读、视图转 unified、幂等 already-unified；现有 timeline/host-restore 测试通过；旧位置仍保留可读；对象相对键/密文/分块未改变 |
| AC6 | PASS | `webdav-provider.test.ts` 深路径 MKCOL 链 `dsh-config-manager` → `objects`，不越过配置根；既有 409/404 基集合语义测试通过 |
| AC7 | PASS | Gist 仍 `unsupported`（`api.test.ts`）；github-rest/rest 未改；v1 WebDAV/S3 测试通过；`host-diff`/observe/webdav/s3/timeline/host-restore 回归通过；路由与 conformance 覆盖 WebDAV |
| AC8 | PASS | 全量 `npm test`（系统 TEMP）exit 0，tests 9588 / pass 9584 / fail 0 / skipped 4，duration_ms 458682.90；typecheck exit 0；check:all exit 0；check-plans OK；build exit 0（2143ms）；bundle 自检 1/1；B1 认证 WebDAV 2/2；相关回归 319/319；此前失败文件 50/50；`git remote -v` 为 GitHub，staged 空，未 commit/push |

## 4 决策 / 偏差（Ruling）

- Ruling: `WebDavProvider` 增加可选 `rootUrl` 以在配置根下创建统一深路径父集合 — 统一 base 比旧 `/v2` 更深，仅靠 base MKCOL 无法在真实服务创建 `dsh-config-manager` 父集合；保持未传 `rootUrl` 时原行为不变，不越过配置根。
- Ruling: `migrate-cloud` 对目标已有键用 `ifNoneMatch:'*'` 写入，条件冲突映射 `plan-changed`；目标已有不同字节对象/额外键直接 `migration-blocked`/`target-has-other-data` — 不覆盖目标已有数据，失败不写 manifest，旧位置保持完整。
- Ruling: 云端位置 `label`/`path` 使用相对集合/前缀（`dsh-config-manager/objects`、`v2` 或 S3 prefix），不包含 WebDAV 完整 URL 中的主机/凭据；WebDAV 完整 baseUrl 仍由 provider 内部使用。
- Ruling: Gist 保持 `unsupported` 与现有 `-v2` provider 行为；不新增路由/字段，复用阶段 1 的 `SyncV2NamespaceView`/`Preview`/`Result`。

## 5 未验证 / 遗留

- 真实 WebDAV/S3 服务（坚果云、OSS/COS/MinIO 等）的探测、条件写、深路径 MKCOL 行为未在真机验证；由 provider 单测与内存假 provider 覆盖。
- 大对象量迁移耗时未测；apply 在写门内同步执行。
- 统一与旧位置同时存在不同 v2 数据时不自动合并，只如实报告 `target-has-different-v2`。
- 客户端/界面迁移入口由界面队按计划 §6 另行实现；本轮只交付宿主契约。
