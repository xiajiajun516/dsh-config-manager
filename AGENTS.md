# AGENTS.md

## 项目定位

- **系统定位**：`dsh-config-manager` 是 DeepSeek Harness（DSH）的配置管理插件与 CLI（`dsh-config-manager` / `dcm`），负责本地配置、插件、MCP、Skills、会话与工作区的一键备份、恢复、导出/导入、跨机迁移和双向同步。
- **双面架构**：由服务端宿主插件（`src/index.ts`、`src/routes/`）与 Web 设置界面（`src/client/`）组成，核心业务逻辑与不变量收口在 `src/core/`、`src/ui/`、`src/sync/`、`src/adapters/` 和 `src/security/`。
- **核心机制**：围绕凭据零泄露与出口脱敏、ZIP 安全校验、写操作三段式确认（预览 `planId` → 锁内重算比对执行）、SAFE MODE 救援恢复以及 Git/WebDAV 同步合并展开。

## 本地验证

- **构建与启动**：`npm run build`（编译服务端与客户端产物）、`npm run bundle`（仅 `tsdown`）、`npm run watch`（监听增量构建）、`npm run clean`（清理 `lib/`），插件由 DSH 宿主加载，CLI 入口为 `lib/cli/index.js`。
- **单测与冒烟**：`npm test`（全量测试，须使用系统 `TEMP`）、`npm run smoke`（核心冒烟测试 `src/core/smoke.test.ts`）、`npm run oss:check`（OSS 实时检查）。
- **类型检查**：`npm run typecheck`（源码 `tsc --noEmit`）、`npm run typecheck:tests`（测试集 `config/tsconfig.tests.json`）。
- **全量门禁**：`npm run check:all`（串联 `check:shape`、`check:architecture`、`check:docs`、`check:css`、`check:layout`、`typecheck`），改动交付前须 0 违规。
- **单项检查**：`npm run check:shape`、`npm run check:architecture`（含 `arch:check` 与 `arch:unused`）、`npm run check:css`、`npm run check:layout`、`npm run docs:links`。
- **文档与上下文检查**：`npm run check:docs`（含 `docs:lint`、`check-doc-paths`、`check-plans`、`check-skills`、`check-changelog`、`check-doc-versions`、`check-agents-budget`、`check:prose`、`audit-agent-context --check`）及 `npm run audit:context`。
- **客户端产物自检**：改动 `src/client/` 后须先跑 `npm run build`（构建期可用 `.tmp/buildtmp` 作为 `TEMP`），再跑 `node --test src/client/bundle-selfcontained.test.ts`。

## 文档路标

- `docs/index.md`：全库文档总索引，找不到位置时优先查这里。
- `docs/architecture/capability-map.yaml`：基础能力模块地图（鉴权/定时/存储/锁/状态机），写新功能前先查并优先复用。
- `docs/architecture/`：系统分层、架构护栏与各业务域硬规则（`*-rules.md`、`core.md`、`agent-tools.md`）。
- `docs/contracts/`：对外数据格式与同步通道协议契约。
- `docs/evidence/`：实测证据、压测基线与故障复现记录。
- `docs/agents/`：Agent 开发工作流、Issue/Triage 规范与领域词表。
- `docs/plans/`：非平凡改动的实施计划模板与归档记录。
- `docs/contributing/`：文档维护、版本号与 PR 提交流程。
- `docs/known-issues/`：已知技术限制与平台边界说明。
- `.dsh/skills/`：按需加载的项目操作手册（计划、PR、Changelog、Issue、文档审计等）。
- 根目录文档：`DEVELOPERS.md`（机制与实现细则）、`DESIGN.md`（UI 设计系统与组件规范）。
