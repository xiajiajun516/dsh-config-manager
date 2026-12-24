# WebDAV / S3 统一同步命名空间（阶段 2）

**Goal:** 让 WebDAV 与 S3 通道的 Sync v2 数据不再与 v1 物理分叉：新数据落在 v1 命名空间内的 `objects/` 子集合/子前缀（WebDAV `<base>/dsh-config-manager/objects/`，S3 `<prefix>/objects/`）。自动探测已有 v2 数据仍在旧 `<base>/v2/`、`<prefix>/v2/` 的升级用户并继续沿用旧位置（不静默切换、不产生第二份数据）；提供显式、幂等、可续跑、失败不破坏旧数据的迁移（复制旧 v2 全部原始对象到新位置，清单最后写入，旧位置保留）。Gist 与 github-rest/rest 不动。

**依据：** 用户确认采用「阶段 1 + 阶段 2」（规划队长 2026-12-22 派工）；只读可行性评估的逐通道结论；适用规则见 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-channel-v1.md`、`docs/plans/README.md`。本计划依赖阶段 1 计划（`docs/plans/2026-12-22-sync-git-shared-branch/`）建立的命名空间类型与 `/sync/v2/namespace` API 骨架，建议阶段 1 完成后再开工。

## 0 已核实事实

- **v1 位置**：WebDAV 在 `<webdav.url>` 下建 `dsh-config-manager/` 集合，含 `index.json`、`<snapshotId>.json`、`blobs-index.json`、`blobs/<hash>`（`src/sync/webdav/webdav-transport.ts:5-7,62-71`）；v1 list 只 GET `<base>/dsh-config-manager/index.json`（`:348-362`），**不列目录**。S3 在规范化 prefix（默认 `S3_DEFAULT_PREFIX='dsh-config-manager'`）下写 `index.json`、`<snapshotId>.json`、`blobs-index.json`、`blobs/<hash>`（`src/sync/s3/s3-providers.ts:27,245-261`）；v1 明确未用 ListObjects（`src/sync/s3/s3-transport.ts:684` 注释）。
- **v2 现行位置**：`host-diff.ts` 为 WebDAV 派生 `<base>/v2`（`deriveWebDavV2BaseUrl`，`src/sync/v2/engine/host-diff.ts:100-120`，对已以 `/v2` 结尾的地址幂等不追加）；为 S3 派生 `<prefix>/v2`（`deriveS3V2Prefix`，`:122-131`，对 base 恰为 `'v2'` 或以 `/v2` 结尾的情况原样返回）；Gist 派生 `<filePrefix>-v2`（`:184-190`）。`specOf` 在 `:134-224` 构造 spec；`resolveHostProviderSpec`（`:615-620`）是运行时创建、时间线、远端读源、remote-commit-tree-source 的统一入口。
- **v2 对象布局**：WebDAV/S3 provider 的 `baseUrl`/`prefix` 就是对象根；provider 键为 `manifest.json` 与对象路径（如 `config/settings.json`、`chunks/...`、`history/...`），生产代码未设置 `objectsPrefix`（`host-run.ts` 不传；`observe.ts:283,306` 的 manifestKey 也无前缀）。WebDAV `listDetailed('')` 会递归 PROPFIND 到最多 256 个集合/16 层（`src/sync/v2/providers/webdav-provider.ts:161-243`）；S3 `listDetailed` 只列 `target.prefix/` 下的对象并剥前缀（`src/sync/v2/providers/s3-provider.ts:176-221,337-349`）。因此 v2 若指向 v1 集合根，WebDAV 会把 v1 `blobs/` 当 v2 对象扫出；必须落在单独的 `objects/` 子集合/前缀。
- **探测**：WebDAV `read()` 对 404/410 与「GET 409 且父集合缺失」统一抛 notfound（`webdav-provider.ts:254-268`）；S3 `read()` 对 404/NoSuchKey 抛 notfound；其余状态/网络错误上抛。两 provider 均支持 `write(key, bytes, { ifNoneMatch:'*' })`（WebDAV `:276-303`；S3 etag 方言全支持、forbid-overwrite 方言仅支持 ifNoneMatch，`s3-provider.ts:252-282,355-372`）。
- **已有 v2 老用户**：旧数据在 `<webdav.url>/v2/` 或 `<prefix>/v2/`；`workDir` 仅 Git 有，云端无本地工作副本；远端对象/mount 只有旧路径。本地 v2 状态（`<syncDir>/v2/baseline|ledger|conflicts`）按对象路径/hash 存储，不含远端命名空间字符串。
- **Gist 现状**：v2 observer 恒返回 `{status:'corrupt', reason:'unsupported'}`（`src/sync/v2/providers/observe-gist.ts:23-32`），自动同步对 Gist 跳过（`src/sync/v2/coordinator/host-autosync.ts:76-78`），没有生产 v2 数据；`github-rest`/`rest` 不在 `SYNC_CHANNELS`（`src/utils/shared-constants.ts:58`），默认 `pathPrefix='dsh-sync-v2/objects'` 是 v2 专属 provider，无 v1 共存。
- **阶段 1 前置**：`SyncV2NamespaceView` / `MigrationPreview` / `MigrationResult` 类型、`GET/POST /api/dsh-config-manager/sync/v2/namespace`（`migrate-preview` / `migrate-apply`，写门 op `sync-v2-namespace-migrate`，409 `plan-changed` / `migration-blocked`）由阶段 1 计划引入；本计划扩展其 WebDAV/S3 分支。`SyncV2RunHost` 增可选运行时失效入口（阶段 1 一并加）用于迁移后使缓存 runtime 重新按解析结果构造。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | **精确统一布局**：WebDAV 统一 v2 baseUrl = `<trimmed webdav.url>/dsh-config-manager/objects`（等价于 v1 集合 `<base>/dsh-config-manager/` 下的 `objects` 子集合）；S3 统一 v2 prefix = `<normalized v1 prefix>/objects`（默认 `dsh-config-manager/objects`）。provider 键保持 `manifest.json` + 对象路径（含 `chunks/...`、`history/...`）不变，物理键变为 `<prefix>/objects/<key>`。 | 与 v1 同一命名空间但位于独立子集合/子前缀；v1 不列目录/前缀，完全看不到它；WebDAV 递归列举不会扫到 v1 `blobs/`；对象相对键与 manifest 语义不变。 |
| 2 | **旧位置推导原样保留**：把现行 `deriveWebDavV2BaseUrl` / `deriveS3V2Prefix` 的**逐字**逻辑保留为 legacy 推导（重命名 `deriveWebDavLegacyV2BaseUrl` / `deriveS3LegacyV2Prefix`，包括已以 `/v2` 结尾时不重复追加、S3 base 为 `'v2'` 的特殊情况）；统一推导独立实现，不把旧 `/v2` 后缀带入。 | 已有 v2 用户可能配了以 `/v2` 结尾的 URL/prefix 或 prefix 恰为 `v2`；旧数据物理位置必须精确可复现，否则探测/迁移找不到。 |
| 3 | **自动命名空间判定**（在 `specOf`/`resolveHostProviderSpec` 对所有云端点 provider 构造路径统一执行）：分别探测「统一 `objects` 位置的 `manifest.json`」与「legacy `/v2` 位置的 `manifest.json`」是否存在（以只读 GET 存在性为准，不解析/不解密字节）：① 统一存在 → 用统一（unified；若旧也存在且字节不同，runtime 仍用统一，`namespace` 视图标 `legacy.present=true`、`canMigrate=false`、reason `target-has-different-v2`）；② 统一不存在、旧存在 → 用旧（legacy continue）；③ 都不存在 → 用统一（新/空通道）。若探测遇到认证/网络/服务端错误（非 404/409 缺失语义）→ **fail-closed 抛错**，不猜命名空间、不写盘。 | 统一优先保证任一设备迁移后其余设备自动汇合；半途迁移（有对象、无 manifest）仍按旧位置使用，不提前切；探测错误绝不当作「旧数据不存在」。 |
| 4 | **旧 v2 继续用旧位置**：检测到 legacy 有清单且统一无清单时，维持旧 `/v2` 读写，不做自动复制/切换；`GET /sync/v2/namespace` 显示 `mode:'legacy'`、`legacy.present=true`，提示可迁移。 | 不静默切新命名空间，零风险保持现有用户可用。 |
| 5 | **显式迁移 = 原始字节复制**：`migrate-preview` / `migrate-apply` 复用阶段 1 的 `/sync/v2/namespace` 与 `withMutationGate('sync-v2-namespace-migrate')`；用**裸 provider**（不叠加密/分块栈）在旧位置与新位置之间复制全部原始键（含 `manifest.json`、对象、`chunks/...`、`history/...`）——密文/分块字节原样搬运，不解密不重加密；对象相对键不变。**所有非 manifest 键先复制，`manifest.json` 最后写**；旧位置一个字节都不删；新位置已有不同字节的对象或不同 manifest → 阻断/失败且不覆盖（`target-has-other-data` / `target-has-different-v2`）；目标已有相同字节的键跳过；目标清单已与旧清单字节相同 → `already-unified`（幂等无操作）。 | 原始字节复制保持加密/分块/历史归档/版本时间线可用；manifest 最后写保证「统一位置有清单 ⇒ 数据完整」；只写新键、不删旧键，可中断续跑、旧数据零风险。 |
| 6 | **planId 与可恢复性**：planId = `sha256:` + sha256(canonical JSON `{schema:'dcm-sync-namespace-cloud-v1', channel, from, to, legacyManifestHash, legacyKeys:[{key,size}], targetKeys:[{key,size}]}` 排序)；preview 列两边的原始键与清单/大小（只读，不读所有对象字节）；apply 在写门内重算 preview 并比对 planId，不符 → 409 `invalid-request` detail `plan-changed` 零写入；apply 时对已存在的目标键读取字节与旧键比较，不同则 409 migration-blocked 或失败并不写 manifest。部分失败后目标只有部分对象且无 manifest → 自动判定仍为 legacy；重新 preview（新的 planId 反映目标已有键）后再 apply 从断点继续。 | 三段式写门一致；中断不破坏旧位置且不提前切换；恢复幂等。 |
| 7 | **目标清单写入保护**：复制非清单键后，用 provider 的 `write('manifest.json', bytes, { ifNoneMatch:'*' })` 写目标清单（条件写可用时；条件冲突 412 → 失败且不覆盖），写后读回比对与旧清单字节一致才返回成功；任一失败原样上抛/映射，不返回假成功。 | 并发写入者不能覆盖目标清单；读回证明迁移完整。 |
| 8 | **迁移后使缓存运行时失效**：apply 成功后，路由调用 `SyncV2RunHost` 的运行时失效入口（阶段 1 新增，如 `invalidateRuntime('namespace-migrated')`），使缓存的 v2 runtime provider 按新解析结果（统一位置）重建；观测句柄按 providerIdentity（含解析后的位置/模式）自然失效；失败/未迁移时不失效。 | 否则同进程缓存的旧 provider 会继续读写旧 `/v2`，产生两套数据。 |
| 9 | **WebDAV 基集合创建**：统一 base 为更深的 `.../dsh-config-manager/objects`，可能尚不存在；沿用并测试现有 WebDAV provider 的父集合/基集合创建逻辑（含坚果云 404/409 语义，见 issue #213 的修复 `ensureBaseCollection`）；copy 首个写入 ensure 目标集合；旧位置只读不创建。 | 首次迁移/首次写入必须能在空远端创建新集合，且不因 409/404 误判失败。 |
| 10 | **位置与身份展示**：`namespace` 视图的 `active/target/legacy.location` 用 `kind`（WebDAV 为 `webdav-collection`、S3 为 `s3-prefix`）与不含凭据的 `label`（WebDAV 展示集合路径/去 userinfo URL；S3 展示对象前缀，如 `dsh-config-manager/objects`）及 `path`；`hostProviderIdentity` 纳入解析后的位置与模式（不再只按配置原始 URL 或 prefix 算）。 | UI 可展示清楚且无凭据泄露；观测/缓存按实际命名空间区分。 |
| 11 | **Gist / github-rest / rest 不动**：Gist 的 `-v2` 文件前缀与 provider 保持现状；`namespace` API 对 Gist 返回 `channel:'gist', mode:'unsupported', reason:'channel-unsupported'`；`github-rest`/`rest` 的 `pathPrefix='dsh-sync-v2/objects'` 不变（无 v1 对端）。 | 评估确认 v2 对 Gist 未启用；不为未启用通道引入迁移与风险。 |
| 12 | **v1 兼容**：本计划不改任何 v1 WebDAV/S3 代码；v1 仅读写自己的 index/快照/blobs，不列目录/前缀，`objects/` 子集合/子前缀对它透明；旧 v1 客户端无需升级、不受影响。 | 共存安全性由 v1 既有行为保证（见 §0 证据）。 |

## 2 改动面

- `src/sync/v2/namespace/cloud.ts`（新）：`deriveWebDavUnifiedV2BaseUrl` / `deriveWebDavLegacyV2BaseUrl` / `deriveS3UnifiedV2Prefix` / `deriveS3LegacyV2Prefix`、位置描述、manifest 存在性探测（只读）、自动命名空间判定（统一优先/旧位置回退/都无→统一/探测错误 fail-closed）；纯逻辑与 provider 探测分离便于测试。
- `src/sync/v2/namespace/migrate-cloud.ts`（新）：云端 preview/apply（原始键列举、planId、目标键比对、非 manifest 先复制、manifest 带 `ifNoneMatch:'*'` 最后写并读回校验、旧数据零删除、失败/续跑语义）与错误类型。
- `src/sync/v2/namespace/api.ts`（阶段 1 新建）：扩展 `readSyncV2Namespace` / `previewSyncV2NamespaceMigration` / `applySyncV2NamespaceMigration` 的 WebDAV/S3 分支；Gist 返回 unsupported。
- `src/sync/v2/engine/host-diff.ts`：`specOf` 的 webdav/s3 分支改用统一/legacy 推导 + 自动探测（经注入的 provider 工厂构造候选 provider；无统一/legacy manifest → 统一）；`hostProviderIdentity` 改用解析后的实际位置与模式；`createHostRemoteChangeProbe` 的 WebDAV/S3 分支经解析后的 spec 探测；`openHostProviderStack` / `createHostRemoteReader` / timeline / remote-commit-tree-source 经 `resolveHostProviderSpec` 自动获得同一判定。
- `src/routes/sync-v2.ts`：`/sync/v2/namespace` 的 GET/POST 支持 WebDAV/S3（分发到命名空间模块；apply 成功后调用运行时失效入口）；错误映射（409 plan-changed / migration-blocked、400、failure）与阶段 1 一致。
- `src/sync/v2/engine/host-run.ts` / `coordinator` / `view-types.ts`：若阶段 1 尚未落下运行时失效入口，由阶段 1 先落；本计划只调用。
- 测试：`src/sync/v2/namespace/cloud.test.ts`、`migrate-cloud.test.ts`、`api.test.ts`（新，可用假 provider/本地 HTTP 假服务或注入 provider 工厂）；`src/sync/v2/engine/host-diff.test.ts`、`src/sync/v2/providers/observe-webdav.test.ts`、`observe-s3.test.ts`、`webdav-provider.test.ts`、`s3-provider.test.ts`、`src/sync/v2/timeline/remote-timeline.test.ts`、`src/sync/v2/engine/host-restore.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。
- 文档面：`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/contracts/sync-channel-v1.md`、`docs/known-issues/known-limits.md`、`docs/evidence/sync-channel.md`、`CHANGELOG.md`；界面契约见 §6（`src/client/**`、`src/ui/**` 由界面队另派实施，本计划不改）。
- 界面队负责文件（仅契约，见 §6）：与阶段 1 相同的位置组件/迁移入口/client API 类型与字典（`src/client/sync/sync-api.ts`、`src/client/common/infra/routes.ts`、`src/client/sync/sync-locales.ts` 及相关组件/单测；本计划不强制新增专用组件）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 位置推导精确：WebDAV 统一 base = `<trimmed url>/dsh-config-manager/objects`、legacy = 现行 `<url>/v2`（含已以 `/v2` 结尾不重复追加）；S3 统一 prefix = `<normalized prefix>/objects`（缺省 `dsh-config-manager/objects`）、legacy = 现行 `<prefix>/v2`（含 base `'v2'`/已 `/v2` 的特殊情况原样）；纯函数单测覆盖含尾斜杠、自定义 prefix、`subdir` 无关、`/v2` 结尾等。 |
| AC2 | 自动探测：三种状态（统一有清单/仅旧有清单/都无）分别选中 统一/旧/统一；探测 404/409（父缺失）按缺失、认证/网络/5xx 抛错不猜；WebDAV 统一 base 是 `objects` 子集合，`listDetailed('')` 只列 v2 对象、不扫到 v1 `index.json`/`blobs/`（S3 同理只列 `<prefix>/objects/` 下键）；运行时创建、`observe`、remote probe、timeline、host remote reader、remote-commit-tree-source 全部使用同一判定结果。 |
| AC3 | 旧 v2 用户延续：仅 `/v2` 有清单的配置下，正常同步/观测/时间线/恢复全部读写旧 `/v2`，统一位置不被创建/写入，不产生第二份数据；`GET /sync/v2/namespace` 显示 `mode:'legacy'`、`legacy.present=true`、`canMigrate` 正确；全新/仅 v1 配置走统一位置，v1 的 `index.json`/`<id>.json`/`blobs/` 不被触碰。 |
| AC4 | 云端迁移：`migrate-preview` 只读（不写远端/本地；列旧/新键并产出 planId/objects/bytes/blocked 状态）；`migrate-apply` 过 `withMutationGate('sync-v2-namespace-migrate')` 且在门内重算 planId（不符 409 `plan-changed` 零写入）；复制后统一 `objects/` 下键与旧 `/v2` 原始字节逐键相同（含 manifest/chunks/history/密文），manifest 最后写并读回校验；旧 `/v2` 全部键仍存在；幂等（再次 preview/apply → `already-unified`、`migrated:false`）；目标已有不同 manifest/不同字节对象 → 409 `migration-blocked`（或失败）且不覆盖、不写 manifest；目标已有相同字节的键（中断续跑）跳过并成功；复制中途失败 → 目标无 manifest、旧数据完整、重新 preview/apply 可续跑；apply 成功后缓存运行时被失效并使下一次同步走统一位置。 |
| AC5 | 迁移后读取与版本：统一位置下 `observe`/diff/run、S3/WebDAV 历史时间线（`history/manifests/...`、`history/objects/...`）、恢复所选版本、恢复字节读取都正常；旧 `/v2` 被保留且直接读取旧位置（legacy 模式）仍可用；对象相对键/密文/分块未改变。 |
| AC6 | WebDAV 空集合/深路径：统一 base 尚不存在时首次写入/迁移能正确创建父集合与基集合（含 409/404 二义处理），不误报失败；`objects/` 创建不影响 v1 `dsh-config-manager/` 下既有对象。 |
| AC7 | 范围与不回归：Gist 返回 `unsupported` 且 provider/同步行为不变；github-rest/rest 未改；v1 WebDAV/S3 代码与测试未回归；`host-diff` 既有全部单测（更新期望后）通过；路由 `/sync/v2/namespace` 支持 WebDAV/S3 的状态码/错误码与契约一致；conformance 覆盖；既有同步/冲突/恢复/账本测试通过。 |
| AC8 | 门禁：相关 node 测试（cloud namespace/migrate、host-diff、observe-webdav/s3、webdav/s3 provider、remote-timeline、host-restore、routes/sync-v2、conformance）通过；`npm run typecheck`、`npm run check:all`（并行阻断如实记录）、`npm run build`（仅 build 用 `.tmp/buildtmp`）、集成阶段全量 `npm test`（系统 TEMP）；文档面与 CHANGELOG 更新；`git remote -v` 仍为 GitHub 地址；walkthrough 逐条判定。 |

## 4 边界 / 风险

- **探测请求次数与失败**：每次 provider 构造（runtime 创建、observe、probe、timeline、restore）会多做存在性探测；若失败（认证失效/网络/5xx）fail-closed 抛错（不选默认）。探测只读 manifest（小文件）；迁移前的 runtime 可能因探测失败暂不可用但不会写错位置。
- **已有 v2 数据两份（双写过）**：统一与旧位置都有不同 manifest → 运行时用统一（新写入目标），namespace 视图标 `legacy.present=true` 且 `canMigrate:false`、`target-has-different-v2`；不自动合并/覆盖；需要用户决定（本计划只如实报告，不提供合并两套 v2 历史的工具）。
- **迁移耗时与中断**：对象数量可能大（几千）；apply 在写门内同步执行，逐键复制；中断/失败后无 manifest 的新位置不会被 runtime 选中（仍走旧），重新 preview/apply 从断点续跑。界面需展示「正在迁移…」；大批量迁移可能耗时较长（未来可改为后台 run，不在本轮范围）。
- **条件写差异**：S3 某些方言（OSS forbid-overwrite）只支持 ifNoneMatch；目标已有清单时写会 412 → 失败不覆盖；若目标无清单且写成功但读回不一致 → 失败且不写第二次；WebDAV 服务器 409/423 冲突语义按 provider 既有映射。
- **并发写入**：迁移期间其它设备仍可能写旧位置（legacy 模式）→ apply 门内重算 planId 若旧清单/键变化则 409 plan-changed；即使之后旧位置又被写，迁移只复制 preview 时的键快照之外的新增键不会被发现？→ planId 绑定旧键集合+键大小（非内容），若旧清单内容变了 planId 变；若仅在旧位置新增非 manifest 对象未改清单，迁移后旧位置残留新对象不会被复制——属「旧设备仍写旧位置」窗口；文档要求迁移前所有设备升级/停止同步旧位置，UI 提示。严格处理可选：apply 在复制后再次核对旧清单字节与 preview 一致。加入计划：apply 完成前重读旧 manifest 与 planId 中哈希比对，不一致则失败（不写目标 manifest）并不删已复制对象（可续跑）。
- **本地 baseline/ledger**：对象路径/hash 不变，迁移后 baseline 仍匹配；不清理旧位置。
- **未验证**：真实 WebDAV/S3 服务（坚果云、OSS/COS/MinIO 等）的探测/条件写/新建集合行为需在实现里用现有 provider 单测与本地假服务覆盖；真实大对象量迁移耗时未测。

## 5 非目标

- 不做阶段 1 的 Git 改动（见 `docs/plans/2026-12-22-sync-git-shared-branch/`）；不改 Gist（v2 未启用）与 github-rest/rest（无 v1 共存）。
- 不改 v1 WebDAV/S3 读写/布局/GC；不删除旧 `/v2` 数据；不自动解决「统一与旧都有不同 v2 数据」的合并。
- 不改同步对象格式、manifest/加密/分块/历史归档格式与相对键；不新增路由路径（复用阶段 1 的 `/sync/v2/namespace`）。
- 不改 `src/client/**`、`src/ui/**`（界面队按 §6 契约另派实施）。
- 不改其他队文件、`.archify/`、全局配置。

## 6 UI 契约（给界面队，另派实施；同步实现不改这些文件）

- 复用阶段 1 的 `GET/POST /api/dsh-config-manager/sync/v2/namespace` 与 `SyncV2NamespaceView`/`Preview`/`Result` 类型，无需新增字段；WebDAV/S3 返回：
  - `channel: 'webdav' | 's3'`；
  - `active.location`：`kind:'webdav-collection' | 's3-prefix'`，`label`（展示用位置，如 WebDAV 的集合 URL/路径或 S3 前缀 `dsh-config-manager/objects`，不含凭据），`path`（如 `dsh-config-manager/objects` 或 `<prefix>/objects`）；
  - `target`：统一位置（新用户）；`legacy.location`：旧 `/v2` 对应位置（`.../v2` 或 `<prefix>/v2`）；
  - `mode: 'legacy'`（仅旧位置有 manifest 时）→ 同步页显示警告条/卡片「v2 数据仍在旧位置（...），当前会继续使用它；可迁移到统一位置」+ 按钮「迁移到新位置」；`legacy.canMigrate` 为 false 时展示 `legacy.reason` 对应文案并禁用按钮；`mode:'unified'` 正常显示数据位置；`mode:'unsupported'/reason:'channel-unsupported'` 时显示「当前通道无需迁移/不支持」；
  - 迁移点击流程与阶段 1 相同：`migrate-preview` → ConfirmDialog 展示 `from → to`、对象数/字节（可为 null 显示未知）、提示「旧位置数据会保留，不会自动删除；失败不影响旧数据；迁移期间请勿在其他设备同步」→ `migrate-apply(planId)` → loading「正在迁移…」→ 成功 toast/刷新；409 `plan-changed` 提示重新预览；409 `migration-blocked` 按 `blockedReason` 显示（`target-has-different-v2` / `target-has-other-data` / `legacy-missing` 等）；失败保留页面状态可重试。
  - 分支输入框只与 git tab 相关，WebDAV/S3 tab 不显示。
- 客户端：沿用阶段 1 的 `getSyncV2Namespace`/`previewSyncV2NamespaceMigration`/`applySyncV2NamespaceMigration` 及 `SYNC_V2_API.namespace`，无需新函数；WebDAV/S3 的 `label`/`path` 通用渲染。
- 验收（界面队）：`webdav`/`s3` 的 unified/legacy/迁移预览/成功/失败/409 态在 901×784 与 900×620 可用；位置文案不含凭据；zh/en 文案键齐全；与阶段 1 共用组件/字典时不破坏 git 字段；按团队流程先 mockup 用户点头再实现。

## 7 迁移/兼容可测场景清单（至少覆盖）

| 场景 | 预期 | 归属任务 |
|---|---|---|
| 全新 WebDAV/S3（无任何对象） | 选统一位置；首次写入创建 `objects` 基集合/前缀；v1 无数据 | T1/T2 |
| 仅 v1 数据（`index.json`、快照、`blobs/`） | 选统一位置；v1 读写不受影响；v2 只落 `objects/`；v2 list 不含 v1 内容 | T1/T2/AC2 |
| 仅旧 `/v2` 有 v2 清单 | 选旧位置（legacy），同步/时间线/恢复继续读写 `/v2`；统一位置不创建 | T2/AC3 |
| 统一与旧都有清单且字节相同 | 运行时选统一（unified）；`namespace` 显示 unified、legacy.present、canMigrate=false/already-unified | T1/T2 |
| 统一与旧都有清单但字节不同 | 运行时选统一；namespace 显示 legacy.present、canMigrate=false target-has-different-v2；不自动合并/覆盖 | T1/T2 |
| 目标有部分对象、无 manifest（上次中断） | 自动判定仍 legacy；重新 preview 显示可续跑；apply 跳过相同字节对象、补缺、最后写 manifest | T2/T3 |
| 目标已有不同字节对象 | apply 阻断 `target-has-other-data`（或失败）不覆盖、不写 manifest、旧数据完整 | T3/AC4 |
| 正常迁移（含 chunks/history/密文） | 原始字节逐键一致；旧位置全保留；manifest 最后写并读回；成功返回计数；旧设备自动读统一 | T3/AC4/AC5 |
| 迁移后幂等重放 | `already-unified` / `migrated:false`；无新写入 | T3/AC4 |
| 迁移期间旧/新 pointer 变化 | 409 plan-changed 零写入（门内重算） | T3/AC4 |
| 复制中途失败（模拟写失败/网络错误） | 目标无 manifest；旧数据完整；下次 preview/apply 续跑成功 | T3/AC4 |
| 条件写冲突（目标 manifest 被并发写入） | 失败不覆盖；旧数据完整 | T3 |
| 探测错误（401/403/500/网络） | fail-closed 报错，不切命名空间、不写盘 | T1/T2 |
| WebDAV 空集合/坚果云 409 语义 | 首次写入/迁移正确 MKCOL 父/基集合 | T2/T4 |
| 统一位置下 timeline 历史归档/恢复字节 | 时间线与恢复可用；旧 `/v2` 模式也可用 | T4/AC5 |
| Gist / github-rest / rest | 不变；Gist namespace=`unsupported` | T2/AC7 |
| 路由/写门/错误码 | GET/preview/apply 状态码、op 名、409 detail、400、并发失效 | T3/AC7 |

**验证命令（实现交付时）**：新增/相关 node 测试（`namespace/cloud*.test.ts`、`migrate-cloud*.test.ts`、`host-diff.test.ts`、`observe-webdav/s3.test.ts`、`webdav-provider.test.ts`、`s3-provider.test.ts`、`remote-timeline.test.ts`、`host-restore.test.ts`、`routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`）→ `npm run typecheck` → `npm run check:all`（并行阻断如实记录）→ `npm run build`（仅 build 用 `.tmp/buildtmp`）→ 集成阶段全量 `npm test`（系统 TEMP）→ `node scripts/check-plans.mjs` → 收尾 `git remote -v` 仍 GitHub、staged 空；先红后绿证据写入 walkthrough。
