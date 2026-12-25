# AGENTS.md

> 只放跨模块红线与域路由表：单域细则进 `docs/architecture/*-rules.md`，实测证据进 `docs/evidence/<域>.md`，机制细则进 `DEVELOPERS.md`，UI 进 `DESIGN.md`。
> **机制优先**：能写成测试 / lint / 类型 / 编译选项的约束一律不写文字——文字只留机制抓不住的判断。把机制已钉住的结论写回本文件会被 `scripts/check-prose-duplication.mjs` 拦下。
> 加规则：先在 `docs/evidence/<域>.md` 写透证据；能机检的落成脚本或测试，剩下才进本文件或对应 `*-rules.md`；与代码冲突以代码为准，当轮修文档。
> 结构 lint：`node scripts/check-agents-budget.mjs`（硬上限 12 KiB、单行 ≤320 B、4 节白名单、每节 ≤14 条、单条分号 ≤2、全量 `*-rules.md` 必收录）。

## 全局红线与验证

- **一道门**：改动后 `npm run check:all` 须 0 违规（架构、文档、CSS/i18n、布局、typecheck 都在里面）；基线见 `docs/architecture/architecture-guardrails.md`。
- **先复述再写计划**：接到需求先复述范围、口径与改动点并等确认；非平凡改动先建 `docs/plans/<YYYY-MM-DD>-<slug>/` 三件套（规则见 `docs/plans/README.md`），确认后再改代码。
- **按任务加载项目 skill**：写计划用 `plan-writing`，改规则 / skill 用 `repo-self-update`，文档审计用 `technical-documentation`，修 bug 用 `systematic-debugging`，复杂 bug / 性能回归用 `diagnosing-bugs`，团队评审用 `team-review`（流程见 `docs/agents/workflow.md`）。
- **提 PR**：只在用户明确要求时 push / 建 PR，用 `pr-submit`；每个 issue 单开分支（基于最新 `origin/main`），不与其他 issue 混在同一分支（规则见 `docs/contributing/pr-workflow.md`）。
- **验证顺序**：`npm run typecheck` → `npm test` →（动 client/样式）`npm run build` →（大改）`npm run smoke`。
- **TEMP 口径**：`TEMP`/`TMP` 只给 build/install（→ `.tmp/buildtmp`），`npm test` 用系统 `TEMP`（`docs/evidence/git-and-release.md`）。
- **变更记录**：用户可见的功能、行为与修复须同轮写进 `CHANGELOG.md` 的 `## [Unreleased]`（落位见 skill `changelog-writing`）。
- **删除与回滚**：删源文件前先 `git status --porcelain <路径>`（见 `??` 须停）；撤销改动用针对性 edit 反向，不用 `git checkout -- <文件>`。
- **复用优先**：新建 Component/Hook/Utility/Style/Type/API 前按 ①Reuse ②Extend ③Refactor ④Create 查 `src/client/common/*` → `src/ui/*` → `src/core/*` → `src/utils/*` → `src/security/*` → `DESIGN.md`。
- **测试要证明规则**：`src/ui/` 纯函数与 `src/core/` 引擎须带单测，安全 / 加密 / 同步必测；断言写行为与边界，不写「跑通即通过」。
- **重验证收尾一次**：先跑 typecheck 和相关测试，`check:all` 和全量测试每轮最多各跑一次；依赖先确认好再开跑，避免返工。
- **长任务不阻塞**：预计超过 1 分钟的后台任务，启动后继续做别的；确实没别的，就留一句进度并结束本轮，完成通知会自动叫醒。
- **必须等时**：`job_output(wait:true)` 不传 `timeout_ms`（默认 30 秒）或 ≤30000；不要传 120000 以上；超时返回后先看输出和状态，禁止马上再长等。
- **独立检查并行**：互相独立的检查用 `run_in_background` 并行起，不要串行等。

## 安全不变量

- **凭据零泄露**：凭据值不回读、不落盘、不进日志、不回传浏览器；密码只从 DSH 凭据槽位读，工具入参只是兜底。值一旦上行就再也收不回来（`docs/evidence/security-and-credentials.md`）。
- **脱敏在出口**：日志走 `redactValue`；UI 渲染错误与报告前再过 `redact()`（`ErrorBanner.tsx`/`ReportView.tsx`）。
- **ZIP 与导入一律不可信**：条目数上限、checksum、Zip Slip 都要校验；导入前强制快照 + Dry Run 零写入 + 冲突不默认覆盖（`src/security/zip-security.ts`）。
- **SAFE MODE 的解除只有一个判据**：`resolveSafeMode`（失败 fail-closed），启动复位走 `resolveStartupSafeMode`；解除端点不过 gate，有未解决 incident 必拒。
- **写操作三段式**：预览出 `planId` → 执行必须带 `planId` → 锁内按当前盘面重算比对。缺任一段，模型就能把旧确认套到新盘面（GUI 的 409 与工具面的 `plan-changed` 是同一件事）。
- **凭据不可回滚**：DSH 不回读凭据值，删了就没了——任何「先备份凭据再恢复」的设计都不作数。

## 架构与代码基线

- **双面插件**：host `src/index.ts`（Cordis `name='config-manager'`，前缀 `/api/dsh-config-manager/*`）+ web `src/client/`；业务逻辑放 `src/ui/` 与 `src/core/`，React 壳只做装配。
- **路由源**：host 侧在 `src/index.ts` 与 `src/routes/*.ts`（按域分组，共享工具走 `route-support.ts`）；形状与围栏的判据是 `tests/route/route-fence.test.ts`，计数快照是 `tests/route/route-parity.test.ts`。新增路由照这两处改，不要在文档里另记数字。
- **宿主可选服务用 `ctx.get('svc')` 取**：Cordis 未声明 `inject` 时属性访问即便服务存在也会抛，别用「服务在不在」判断。
- **真实认证边界**：回环直接放行；回环外委托宿主 `connection.requestRejection`，无委托退回严格回环。文档里不要写成「插件 API 无认证」（`docs/known-issues/known-limits.md` §7）。
- **只读端点有界**：碰不可控依赖（凭据 / 子进程 / 工作副本 / HTTP）必带 `withTimeout` 与明确错误码；GET 禁直接 spawn 外部进程（改按需 detail + 短 TTL 缓存）。
- **改完 client 要跑产物自检**：client bundle 改后须在 `npm run build` 之后再跑 `src/client/bundle-selfcontained.test.ts`（它读 `lib/`，不是源码）。
- **对外契约与技术限制**：改对外格式先同步 `docs/contracts/` 并跑 `tests/conformance/`；装卸插件需重启、MCP 无管理 API、localStorage 不随迁移（`docs/known-issues/known-limits.md`）。
- **测试默认池化与内存 Git**：新增测试须兼容 `--test-isolation=none` 并用 `createInMemoryGitHub()` 注入 Git；静态守卫见 `tests/test-speed-guard.test.ts`，细则见 `docs/architecture/testing-rules.md`。

## 域规则与文档路由

改动涉及以下任一领域时，**动代码前必先读对应规则文档**：

| 改动领域 / 任务 | 必读硬规则 | 架构 / 契约 / 证据 |
|---|---|---|
| 备份 / 恢复 / 回滚点 / 救援台 | `docs/architecture/recovery-rules.md` | `docs/architecture/recovery.md`、`docs/evidence/recovery-console.md` |
| 同步通道 / 合并 / git 传输 | `docs/architecture/sync-rules.md` | `docs/architecture/sync.md`、`docs/contracts/sync-channel-v1.md`、`docs/evidence/sync-channel.md` |
| 会话 / 导入导出 / 外部来源 / `extras` | `docs/architecture/sessions-import-export-rules.md` | `docs/architecture/backup-restore.md`、`docs/architecture/foreign-import.md`、`docs/evidence/sessions-import-export.md` |
| Profile / 插件数据 / 打包 / 发版 | `docs/architecture/profiles-and-packaging-rules.md` | `docs/contributing/versioning.md`、`DEVELOPERS.md`、`docs/evidence/profiles-and-instances.md` |
| 客户端 / React / UI / 样式 / i18n | `docs/architecture/client-ui-rules.md` | `DESIGN.md`、`docs/architecture/client-ui.md` |
| 编写 / 修改测试、测试运行器与性能 | `docs/architecture/testing-rules.md` | `scripts/run-tests.mjs`、`tests/test-speed-guard.test.ts` |
| Agent 工具面（model tools） | `docs/architecture/agent-tools.md` | `src/core/model-tools.ts` |
| 分层 / 路由全景 / 架构护栏 | `docs/architecture/core.md` | `docs/architecture/architecture-guardrails.md` |
| 文档维护 / 索引 / 证据 / 限制 | `docs/contributing/doc-maintenance.md` | `docs/index.md`、`docs/evidence/README.md`、`docs/known-issues/known-limits.md`、`docs/archive/` |
| Agent 工作流 / 规则与 skill 自更新 | `docs/agents/workflow.md` | `docs/plans/README.md`、`docs/contributing/doc-maintenance.md` |
| Issue / Triage / Domain 词表 | `docs/agents/issue-tracker.md`、`docs/agents/triage-labels.md` | `docs/agents/domain.md` |
