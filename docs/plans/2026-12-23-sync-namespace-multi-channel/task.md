# 任务清单 — 统一同步命名空间多通道增量

- [x] T1 多通道 GET `{views}` 与单通道错误隔离：改 `src/sync/v2/namespace/types.ts`（`mode` 增 `'error'`、新增 `SyncV2NamespaceViews`）与 `src/sync/v2/namespace/api.ts`（`readSyncV2Namespace` 返回 `{views}`；`listConfiguredChannels` + `readSyncConfigFor` 按固定顺序 Git → WebDAV → S3 → Gist 读已配置通道；单通道探测失败回落 `mode:'error'`/`reason:'probe-failed'` 且 `active/target/legacy` 为 null，不泄露路径/stderr/凭据；无已配置通道 `views:[]`；`options.config` 保留为单通道）｜验证：先写失败测试 `src/sync/v2/namespace/multi-channel.test.ts`（单通道形状、无配置、多通道顺序/隔离、Gist unsupported、探测失败不影响其他行且不泄密），再跑通过；更新 `api.test.ts`/`cloud-auth.test.ts`/`branch-wiring.test.ts` 的返回形状断言
  - 接口：Consumes `listConfiguredChannels`/`readSyncConfigFor`/`readFullSyncConfig`、阶段 1+2 的单通道视图构建；Produces `readSyncV2Namespace(): Promise<{views: SyncV2NamespaceView[]}>`、`mode:'error'`/`probe-failed` 视图
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过
- [x] T2 POST `channel` 参数与按通道迁移：改 `src/sync/v2/namespace/api.ts`（options 增 `channel?`；解析通道：非法/空串 → `invalid-request`，显式未配置 → `unconfigured`/`channel-unconfigured`，Gist/不支持 → `unsupported`/`channel-unsupported`，缺省 = 活动 transport；按解析出的通道配置分发 preview/apply；跨通道 planId → `plan-changed`）与 `src/routes/sync-v2.ts`（GET 返回 `{views}`；POST 校验并传递 `channel`；400 映射与写门/`invalidateRuntime` 保持）｜验证：测试覆盖非活动 Git 与 S3/WebDAV 的 preview/apply、缺省取活动通道、未配置/不支持/非法 channel、planId 跨通道 plan-changed、多通道 blocked 独立；更新 `src/routes/sync-v2.test.ts` 与 `tests/conformance/sync-v2-api.test.ts`
  - 接口：Consumes T1 的配置解析与 `readSyncConfigFor`/`readFullSyncConfig`、`SyncV2NamespaceError` 既有错误码；Produces 带 `channel` 的 `previewSyncV2NamespaceMigration`/`applySyncV2NamespaceMigration` 与路由校验/映射
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过
- [x] T3 文档、CHANGELOG 与门禁收口：更新 `docs/contracts/sync-v2-api-v1.md`（端点 11：`{views}`、只含已配置通道与固定顺序、`mode:'error'`/`probe-failed`/`config-invalid`、`channel` 参数/错误码、单通道兼容）、`docs/architecture/sync.md`/`sync-rules.md` 多通道章节、`docs/evidence/sync-channel.md`、`CHANGELOG.md` Unreleased 中英双语条目（保留阶段 1/2 与界面队条目）、按脚本重生成 `docs/audits/agent-context-inventory.generated.md`；跑相关测试、`npm run typecheck`、`node scripts/check-plans.mjs`、`npm run check:docs`、`npm run check:all`、`npm run build`（仅 build 用 `.tmp/buildtmp`）、build 后 bundle 自检、全量 `npm test`（系统 TEMP）并把真实命令/数字写入 `walkthrough.md`，全部 AC PASS 后状态改 done
  - 接口：Consumes T1/T2 实现与测试证据；Produces 契约/架构/证据/CHANGELOG 更新与 walkthrough AC 判定
  - 阻塞：T1、T2
  - 步骤：基线检查 → 文档修订 → 跑门禁 → 记录证据 → 写 walkthrough（全部 AC PASS 后状态 done）
  - 返工：审查 B1（已配置但配置读取/校验失败的通道被静默跳过）→ `configuredChannels` 返回 `mode:'error'`/`reason:'config-invalid'`，撤回「视作未配置跳过」Ruling，补 SEC-01 私网 git 与多 S3 无活动指针用例并重跑门禁。
