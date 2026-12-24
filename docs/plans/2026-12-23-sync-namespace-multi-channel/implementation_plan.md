# 统一同步命名空间 — 多通道视图与按通道迁移（增量）

**Goal:** 按用户拍板的方案 1 扩展 `/api/dsh-config-manager/sync/v2/namespace`：GET 返回所有已配置通道的视图（`{ views: [...] }`，固定顺序 Git → WebDAV → S3 → Gist，单通道也为 `{views:[view]}`），单通道探测失败只把该通道标成 `mode:'error'` 而不影响其他行；POST `migrate-preview`/`migrate-apply` 接受 `channel` 参数，缺省仍取活动 transport，可对非活动通道按自己的配置预览/迁移，并保持 planId 绑定通道与既有 409/400 语义。

**依据：** 用户拍板多通道数据位置方案 1；同步队长 2026-12-23 派工；界面队已对齐的宿主契约。适用规则见 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/contracts/sync-v2-api-v1.md`、`docs/evidence/sync-channel.md`、`docs/plans/README.md`。前置计划：`docs/plans/2026-12-22-sync-git-shared-branch/`（阶段 1）、`docs/plans/2026-12-22-sync-cloud-unified-namespace/`（阶段 2）。

## 0 已核实事实

- 现状 `readSyncV2Namespace` 读 `readSyncConfig(syncDir)`（只返回活动通道）或调用方传入的单个 `config`，返回单个 `SyncV2NamespaceView`；路由 GET 直接返回该 view。`migrate-preview`/`migrate-apply` 没有 `channel` 参数，只能对活动通道执行。
- 多通道配置读取已有安全入口：`listConfiguredChannels(syncDir)`（顺序 git → webdav → s3 → gist）与 `readSyncConfigFor(syncDir, channel)`；`readFullSyncConfig` 给出活动 transport。它们复用 schema v5 读写、repoUrl 白名单校验与云端点只写端口层，不泄凭据。
- 单通道探测：Git 走临时仓库 `resolveGitV2Namespace`（阶段 1 B1 修复）；WebDAV/S3 走 `readCloudNamespaceView`（`migrate-cloud.ts`，候选 provider 先 `connect()`，只读 `manifest.json`，非 notfound 抛错 fail-closed）；Gist 返回 `mode:'unsupported'`。
- 错误类型 `SyncV2NamespaceError.code` 已含 `plan-changed`/`migration-blocked`/`unsupported`/`unconfigured`/`invalid-request`；路由 `mapError` 已映射 409/400/failure 信封；写门 op 为 `sync-v2-namespace-migrate`，成功后调用 `invalidateRuntime('namespace-migrated')`。
- planId 已包含 channel（Git `dcm-sync-namespace-migration-v1`、云端 `dcm-sync-namespace-cloud-v1`），因此跨通道套用旧 planId 自然产生不同哈希 → `plan-changed`。
- 界面队并行实现 `src/client/**`、`src/ui/**` 与 `docs/plans/2026-12-23-sync-namespace-ui/`；本计划不改这些文件，客户端按契约对旧单 view 响应做过渡兼容。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | GET 返回 `{ views: SyncV2NamespaceView[] }`；只列 `listConfiguredChannels` 认定的已配置通道，按固定顺序 `git → webdav → s3 → gist`；无已配置通道返回 `{views: []}`（不再伪造 git unsupported 行）。`options.config` 显式传入时只视为该单通道配置（`null` → `views: []`），保留现有单测/调用方能力。 | 与界面契约一致；未配置通道不显示；单通道也走同一形状，避免客户端双路径。 |
| 2 | 单通道探测失败（Git fetch/解析错误、云端读取/认证/网络错误等）→ 该通道视图 `mode:'error'`、`reason:'probe-failed'`、`active/target/legacy:null`，不回显 message/stderr/路径/凭据；其他通道继续探测。整体配置读取失败（`listConfiguredChannels`/`readSyncConfigFor` 抛出不可恢复错误）仍走既有 failure 信封。 | 一个坏通道不能拖垮整张数据位置卡；不泄露内部错误。 |
| 3 | `mode` 类型扩展为 `'unified' \| 'legacy' \| 'unsupported' \| 'error'`；Gist 已配置时返回 `mode:'unsupported', reason:'channel-unsupported'`；既有 Git `default-branch-unknown` 仍为 `unsupported`，显式分支 blocked 仍为既有视图语义。 | 最小扩展类型，保持阶段 1/2 既有行为。 |
| 4 | POST 接受可选 `channel: 'git' \| 'webdav' \| 's3' \| 'gist'`；缺省 = 活动 transport（保持旧行为）。显式 channel 必须是已知枚举字符串（空串/非字符串/未知值 → 400 `invalid-request`）；先判是否已配置（未配置 → 400 `invalid-request` detail `channel-unconfigured`），再判不支持（Gist → 400 detail `channel-unsupported`）。 | 与界面契约/错误码一致；未配置与不支持不混淆；Gist 配置与否都不会进入迁移实现。 |
| 5 | 非活动通道按该通道自己的 `SyncConfig` 执行 preview/apply；`options.config` 显式传入时仅该通道已配置，请求其他通道 → `channel-unconfigured`。apply 时请求 channel 与 planId 所属通道不一致（planId 重算不匹配）→ 409 `invalid-request` detail `plan-changed`，零写入。 | planId 已绑定 channel，复用既有写门/重算比对即可，不新增状态。 |
| 6 | 不新增端点/字段；迁移成功后沿用 `invalidateRuntime('namespace-migrated')`（全量失效可覆盖按通道解析的 runtime）。 | 现有语义已足够；界面/审查已对齐。 |
| 7 | 保持旧位置保留、幂等、并发 plan-changed、写门、错误信封、敏感信息不回显、Gist unsupported、github-rest/rest 不改、v1 WebDAV/S3 不改。 | 阶段 1/2 已定行为，本轮只扩展多通道分发。 |

## 2 改动面

- `src/sync/v2/namespace/types.ts`：`mode` 增加 `'error'`；新增 `SyncV2NamespaceViews`（`{ views: SyncV2NamespaceView[] }`）。
- `src/sync/v2/namespace/api.ts`：`readSyncV2Namespace` 返回 `{ views }`，按 `listConfiguredChannels` + `readSyncConfigFor` 逐通道构建视图并隔离单通道探测失败（`mode:'error'`/`probe-failed`）；POST 解析 `options.channel`（校验/未配置/不支持/缺省活动），按解析出的通道配置分发 Git/WebDAV/S3 迁移；保持 planId/写门/错误语义。
- `src/routes/sync-v2.ts`：GET 写 `{views}`；POST 校验并传递 `channel`（非法/空串 400 `invalid-request`），其余错误映射与 `invalidateRuntime` 不变。
- 测试：新增 `src/sync/v2/namespace/multi-channel.test.ts`（多通道 GET 顺序/隔离/错误/无配置/Gist、按 channel preview/apply 非活动通道、未配置/不支持/非法 channel、planId 跨通道 plan-changed、多通道各自 blocked）；更新 `api.test.ts`、`cloud-auth.test.ts`、`branch-wiring.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts` 的 GET 形状与单通道失败语义。
- 文档面：`docs/contracts/sync-v2-api-v1.md`（端点 11 的 `{views}`、`mode:'error'`、`channel` 参数与错误码）、`docs/architecture/sync.md`（多通道视图/按通道迁移）、`docs/architecture/sync-rules.md`（多通道规则）、`docs/evidence/sync-channel.md`（证据）、`CHANGELOG.md`（Unreleased 中英双语多通道条目，保留阶段 1/2 与界面队条目）、`docs/audits/agent-context-inventory.generated.md`（按脚本重生成）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | GET 形状：单通道 `{views:[view]}` 且字段/语义与阶段 1+2 一致；无已配置通道 `{views:[]}`；多通道只含已配置通道、顺序固定 `git → webdav → s3 → gist`，各自字段独立不串；Gist 配置后出现 `mode:'unsupported'` 行。 |
| AC2 | 单通道探测失败隔离：某通道抛错时该行 `mode:'error'`、`reason:'probe-failed'`、`active/target/legacy` 为 null，其他行正常；响应不含绝对路径/stderr/凭据；整体配置读取失败仍 failure 信封。 |
| AC3 | POST 按 `channel`：缺省 = 活动 transport；显式未配置 → 400 `channel-unconfigured`；Gist/不支持 → 400 `channel-unsupported`；非法/空串 channel → 400 `invalid-request`；非活动 Git 与 WebDAV/S3 各自 preview/apply 成功，只作用于该通道；planId 绑定通道、跨通道 apply → 409 `plan-changed` 且零写入；多通道下各自 blocked 原因独立。 |
| AC4 | 既有不变量不回归：旧位置保留、幂等 `already-unified`、条件写/并发 plan-changed、写门 `sync-v2-namespace-migrate`、迁移后 `invalidateRuntime('namespace-migrated')`、错误信封与脱敏、Gist unsupported、github-rest/rest 与 v1 WebDAV/S3 未改。 |
| AC5 | 门禁：新增/相关测试（namespace 全部、git 阶段 1 回归、host-diff/timeline/host-restore、webdav/s3 provider、routes/sync-v2、conformance、route-fence/parity 等）通过；`npm run typecheck`、`node scripts/check-plans.mjs`、`npm run check:docs`、`npm run check:all`、`npm run build`（仅 build 用 `.tmp/buildtmp`）、build 后 `bundle-selfcontained.test.ts`、全量 `npm test`（系统 TEMP，记录真实数字/耗时/exit code）；文档面与 CHANGELOG 更新；walkthrough 逐条判定；`git remote -v` 仍 GitHub、staged 空、未 commit/push。 |

## 4 边界 / 风险

- 多通道 GET 现在会逐个探测所有已配置通道，最坏耗时随通道数线性增长（当前最多 4 条，Gist 不触网）；单通道探测仍沿用各自 120s 超时预算。探测只读 manifest/临时目录 fetch，不写配置/远端。
- 单通道 `mode:'error'` 不暴露具体原因（仅稳定机器码 `probe-failed`），更细的诊断仍可通过对应通道的详情/现状获取。
- `options.config` 显式传入的旧调用语义被保留为单通道；路由始终走 `listConfiguredChannels` 多通道读取。
- 多通道迁移成功后 `invalidateRuntime('namespace-migrated')` 是全局失效（不按通道记状态）；界面/同步运行时会重新解析所有已配置通道。
- 未验证：真实 WebDAV/S3/远程 Git 服务上的多通道并发探测与迁移耗时；大批量迁移仍在写门内同步执行。

## 5 非目标

- 不改 `src/client/**`、`src/ui/**`（界面队并行）；不改 Gist/github-rest/rest/v1 WebDAV/S3；不新增路由或响应字段；不改阶段 1+2 已定的位置/迁移/旧数据保留语义；不删除旧位置数据。
