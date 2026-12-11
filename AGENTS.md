# AGENTS.md

> 只放跨模块全局红线与域路由表：单域细则进 `docs/architecture/*-rules.md`，实测证据进 `docs/evidence/<域>.md`，机制细则进 `DEVELOPERS.md`，UI 进 `DESIGN.md`。
> 加规则：先在 `docs/evidence/<域>.md` 写透证据；属跨模块红线才进本文件，属单域进对应 `*-rules.md`；与代码冲突以代码为准，当轮修文档。
> 结构与预算 lint：`node scripts/check-agents-budget.mjs`（硬上限 12 KiB、单行 ≤320 B、4 节白名单、每节 ≤14 条、单条分号 ≤2、全量 `*-rules.md` 必收录）。

## 全局红线与验证

- **全量护栏**：改动后 `npm run check:all` 须 0 违规（含架构、文档、CSS/i18n、布局与 typecheck）；基线见 `docs/architecture/architecture-guardrails.md`。
- **验证顺序**：`npm run typecheck` → `npm test` →（动 client/样式）`npm run build` →（大改）`npm run smoke`；`TEMP`/`TMP` 只给 build/install（→ `.tmp/buildtmp`），`npm test` 用系统 `TEMP`（`docs/evidence/git-and-release.md`）。
- **变更记录**：用户可见的功能、行为与修复须同轮写进 `CHANGELOG.md` 的 `## [Unreleased]`（落位见 skill `changelog-writing`）。
- **删除与回滚**：删源文件前先 `git status --porcelain <路径>`（见 `??` 须停）；禁 `git checkout -- <文件>` 回滚，撤销改动用针对性 edit 反向。
- **TypeScript 导入**：`import` 均带 `.ts`；强制 `import type`（`verbatimModuleSyntax`）；类型合并用 `declare module` + `import type {}`。
- **依赖红线**：运行时依赖仅 `js-yaml`（peer 为 DSH 官方包）；不加 UI/CSS/图标/动画/工具库，新增依赖同步更新 `package.json` 与 `package-lock.json`。
- **复用优先**：新建 Component/Hook/Utility/Style/Type/API 前按 ①Reuse ②Extend ③Refactor ④Create 查 `src/client/common/*` → `src/ui/*` → `src/core/*` → `src/utils/*` → `src/security/*` → `DESIGN.md`。
- **测试约定**：零依赖 `node:test` + `node:assert`，`*.test.ts` 与实现同目录；`src/ui/` 纯函数与 `src/core/` 引擎须带单测，安全/加密/同步必测。
- **根目录整洁**：根目录只放对外文档（`README*`/`CHANGELOG`/`SECURITY`/`LICENSE`）与协作规范，其余全部进 `docs/`。

## 安全不变量

- **agent 工具面**：仅 `src/core/model-tools.ts` 的 9 个工具；新增/改参先过 `docs/architecture/agent-tools.md` 准入清单；`includeSecrets` 恒 false、密码只读 DSH 槽位、写操作须预览 `planId` + 锁内重比指纹。
- **凭据与密码零泄露**：绝不回读、落盘、落日志或回传浏览器；`includeSecrets` 缺省 false；明文 ZIP 用完即清，超时后须等后台导出落地再删（≤2 s 兜底）。
- **同步凭据槽位**：走 DSH credentials 槽位（`SYNC_CREDENTIAL_REF` 等），`passwordConfigured` 仅布尔；加密密码存专用槽位，不勾选即删不留空。
- **全程脱敏**：日志用 `redactValue` 掩码；UI 渲染错误与报告前再过 `redact()`（`ErrorBanner.tsx`/`ReportView.tsx`）。
- **ZIP 视为不可信**：校验条目数上限、checksum 与 Zip Slip（`src/security/zip-security.ts`）；导入前强制快照、Dry Run 零写入、冲突不默认覆盖。
- **备份形态单一来源**：只走 `src/security/container-kind.ts`（读前 4 字节，读不到回落 `'zip'`）；未解锁均返回 400 `encrypted-container`。
- **SAFE MODE**：落盘即跨重启生效；解除判据只有 `resolveSafeMode`（失败 fail-closed），启动复位走 `resolveStartupSafeMode`；解除端点不过 gate，有未解决 incident 必拒。
- **敏感值模式单一来源**：`matchSecretValuePattern` 中 `bearer` 大小写不敏感，厂商前缀（`sk-`/`AKIA`/`ghp_`）**敏感**，禁加 `i`（G-36）。
- **sessionStorage 白名单**：`run-store.ts` 的 `toPersistedState()` 显式白名单、默认拒绝；新敏感字段不放行即不落盘。

## 架构与代码基线

- **双面插件与分层**：host `src/index.ts`（Cordis `name='config-manager'`，前缀 `/api/dsh-config-manager/*`）+ web `src/client/`；业务逻辑放 `src/ui/` 与 `src/core/`，React 壳只做装配。
- **跨端边界**：`src/client/**` 禁 import Node 模块，`src/profiles/dsh-profile-io.ts` 绝不能被浏览器 import；client bundle 改后须在 build 后跑 `src/client/bundle-selfcontained.test.ts`。
- **Cordis DI 与宿主服务**：client 经 `ctx.slots.inject('settings.section')`；host 可选服务一律 `ctx.get()`（禁 `ctx.<svc>`），抽出方法须 bind 回服务对象。
- **路由统一经 kit**：宿主路由只经 `endpoint()` + `registerRoutes()`；同一 path 只许一条 exact 路由（同 path 多方法在 handler 内按 `req.method` 分发）。
- **路由源与围栏**：`src/index.ts`（窗口守卫**钉住的 7 条**）+ `src/routes/*.ts` 其余 86 条（**合计 93 条**）；组文件禁 import `../index.ts`，共享工具进 `src/routes/route-support.ts`。
- **真实认证边界**：回环直接放行；回环外委托宿主 `connection.requestRejection`，无委托退回严格回环；勿写成「插件 API 无认证」（`docs/known-issues/known-limits.md` §7）。
- **只读端点有界**：碰不可控依赖（凭据/子进程/工作副本/HTTP）必带 `withTimeout` 与明确错误码；GET 禁直接 spawn 外部进程（改按需 detail + 短 TTL 缓存）；锁自检上限 1.5 s。
- **UI 与 i18n 基线**：`DESIGN.md` 是样式唯一权威（只写 `--cm-*`，样式分片进 `src/client/styles/**` 并经 `config-manager.module.css` 清单汇入）；所有文案进字典禁硬编码，细节见 `docs/architecture/client-ui-rules.md`。
- **对外契约与技术限制**：改对外格式先同步 `docs/contracts/` 并跑 `tests/conformance/`；凭据不可回滚、装卸插件需重启、MCP 无管理 API、localStorage 不随迁移（见 `docs/known-issues/known-limits.md`）。

## 域规则与文档路由

改动涉及以下任一领域时，**动代码前必先读对应规则文档**：

| 改动领域 / 任务 | 必读硬规则 | 架构 / 契约 / 证据 |
|---|---|---|
| 备份 / 恢复 / 回滚点 / 救援台 | `docs/architecture/recovery-rules.md` | `docs/architecture/recovery.md`、`docs/evidence/recovery-console.md` |
| 同步通道 / 合并 / git 传输 | `docs/architecture/sync-rules.md` | `docs/architecture/sync.md`、`docs/contracts/sync-channel-v1.md`、`docs/evidence/sync-channel.md` |
| 会话 / 导入导出 / 外部来源 / `extras` | `docs/architecture/sessions-import-export-rules.md` | `docs/architecture/backup-restore.md`、`docs/architecture/foreign-import.md`、`docs/evidence/sessions-import-export.md` |
| Profile / 插件数据 / 打包 / 发版 | `docs/architecture/profiles-and-packaging-rules.md` | `docs/contributing/versioning.md`、`DEVELOPERS.md`、`docs/evidence/profiles-and-instances.md` |
| 客户端 / React / UI / 样式 / i18n | `docs/architecture/client-ui-rules.md` | `DESIGN.md`、`docs/architecture/client-ui.md`、`docs/architecture/client-dependencies.md` |
| Agent 工具面（model tools） | `docs/architecture/agent-tools.md` | `src/core/model-tools.ts` |
| 分层 / 路由全景 / 架构护栏 | `docs/architecture/core.md` | `docs/architecture/architecture-guardrails.md` |
| 文档维护 / 索引 / 证据 / 限制 | `docs/contributing/doc-maintenance.md` | `docs/index.md`、`docs/evidence/README.md`、`docs/known-issues/known-limits.md`、`docs/archive/` |
| Issue / Triage / Domain 词表 | `docs/agents/issue-tracker.md`、`docs/agents/triage-labels.md` | `docs/agents/domain.md`、`GLOSSARY.md` |
