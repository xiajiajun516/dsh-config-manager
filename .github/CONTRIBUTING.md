# Contributing to DSH Config Manager

Thank you for your interest in contributing to **DSH Config Manager**!

[中文指南](#贡献指南中文) · [Developer Guide](https://github.com/xiajiajun516/dsh-config-manager/blob/main/DEVELOPERS.md) · [Docs Index](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/index.md) · [Security Policy](https://github.com/xiajiajun516/dsh-config-manager/blob/main/SECURITY.md)

## Before You Start: Direct PR vs. Discuss First

- **Direct PR welcome** (no prior discussion needed):
  - Documentation fixes, typos, translations, or broken link repairs
  - Confirmed bug fixes with a clear reproduction (`Refs #N` if an issue exists)
  - Adding or improving unit tests (`node:test`) within existing behavior
- **Discuss first** (open an [Issue](https://github.com/xiajiajun516/dsh-config-manager/issues/new/choose) or [Discussion](https://github.com/xiajiajun516/dsh-config-manager/discussions) before coding):
  - New features, new config sections (`SECTION_IDS`), new sync transports, or new foreign import sources
  - Changes to export bundle formats, sync protocols, HTTP routes, or CLI arguments/outputs
  - Changes to encryption, credential handling, path safety, or access-control boundaries
  - Cross-module refactors or splitting core files

### What We Do Not Accept

- Adding new runtime `dependencies` or third-party test/assertion frameworks (`scripts/repo-shape.mjs` restricts runtime deps to `js-yaml` and requires `node:test` + `node:assert`)
- Silent config overwrites, bypassing dry-run/snapshot safety invariants, or committing real API keys, tokens, or personal paths
- Unsolicited large-scale rewrites or drive-by formatting changes across unrelated files

## Prerequisites & Setup

- **Node.js**: `^22.19.0 || >=24.0.0` (CI runs Node 24)
- **Install**: `--legacy-peer-deps` is required because some `@deepseek-ai/*` packages live only in `peerDependencies` and are not published to the public registry:

```bash
git clone https://github.com/<your-username>/dsh-config-manager.git
cd dsh-config-manager
npm install --legacy-peer-deps
```

## Fork & Branch Naming

Fork the repository and create a branch from `main`. CI enforces branch naming via `scripts/check-branch-name.mjs`:

- **Format**: `<type>/<topic>`
- **`type`**: one of `feat`, `fix`, `chore`, `refactor`, `perf`, `docs`, `test` (no scope in branch name)
- **`topic`**: must start with a lowercase letter or digit (`a-z0-9`) and contain only `a-z`, `0-9`, `.`, `_`, `-` (e.g. `fix/sync-empty-prefix`, `docs/contributing-update`)

Verify locally anytime:

```bash
node scripts/check-branch-name.mjs <your-branch-name>
```

## Local Development & Verification

Use three tiers so small edits stay fast:

1. **Quick Check** (after small edits):

   ```bash
   npm run typecheck && npm run typecheck:tests && npm run check:shape && npm run check:architecture
   ```

   When editing documentation, also run:

   ```bash
   npm run check:docs
   ```

2. **Focused Test** (for the module you changed):

   ```bash
   npm test -- <path/to/file.test.ts>
   npm run smoke
   ```

   If you changed `src/client/`, rebuild and check the self-contained client bundle and CSS guards:

   ```bash
   npm run build && node --test src/client/bundle-selfcontained.test.ts && npm run check:css
   ```

3. **Full Regression** (before opening a PR):

   ```bash
   npm run check:all
   npm run typecheck:tests
   npm test
   npm run build
   node --test src/client/bundle-selfcontained.test.ts
   ```

## Coding & Commit Conventions

- Follow existing layer boundaries (`docs/architecture/core.md`): `src/client/` must not import `node:` built-ins or call raw `fetch`; business logic belongs in `src/core/` or `src/ui/`.
- Add `node:test` + `node:assert` tests alongside source files (`src/**/*.test.ts`) or in `tests/`.
- Recommended commit style (not CI-enforced): `type(scope): summary` or `type: summary` (e.g. `fix(sync): handle empty prefix`).

## Pull Request, Versioning & Changelog

- Fill out `.github/PULL_REQUEST_TEMPLATE.md` concisely and honestly; link related issues with `Refs #N` (avoid `Closes` / `Fixes`, as maintainers close issues after release).
- **Do not bump version numbers** (`package.json`, `src/index.ts`, `package-lock.json`) in PRs; maintainers handle releases separately.
- For user-visible changes, you may add an entry under `## [Unreleased]` in `CHANGELOG.md` (maintainers will help finalize formatting before release if needed).
- First-time external contributors' CI workflows require a maintainer to click **Approve and run** before executing.

## Ways to Contribute

- **Report a bug**: [Bug report](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=bug_report.en.yml) · [UI issue](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=ui_bug.en.yml)
- **Request a feature**: [Feature request](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=feature_request.en.yml)
- **Ask questions / discuss design**: [Discussions](https://github.com/xiajiajun516/dsh-config-manager/discussions)
- **Report a security vulnerability**: Use [Private security advisory](https://github.com/xiajiajun516/dsh-config-manager/security/advisories/new) instead of public issues (see [SECURITY.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/SECURITY.md)).

---

## 贡献指南（中文）

感谢你参与 **DSH Config Manager** 的共建！

### 开始前：直提 PR vs 先讨论

- **可直接提交 PR**（无需预先讨论）：
  - 文档错别字、翻译修正、补充说明或失效链接修复
  - 已有明确复现路径的 Bug 修复（有关联 Issue 请写 `Refs #N`）
  - 在既有行为范围内补充或增强 `node:test` 单元测试
- **必须先开 Issue 或 Discussion 讨论对齐后再写代码**：
  - 新功能、新增配置分区（`SECTION_IDS`）、新同步传输通道或新外部 Agent 导入源
  - 导出包格式、同步协议、HTTP 路由或 CLI 参数/输出契约变更
  - 加密、凭据槽位、路径安全或访问控制边界修改
  - 跨模块重构或拆分核心大文件

#### 不接受的贡献类型

- 未经事先认可新增运行时 `dependencies` 或引入第三方测试/断言框架（`scripts/repo-shape.mjs` 限定运行时依赖仅 `js-yaml`，测试仅允许 `node:test` + `node:assert`）
- 静默覆盖用户配置、绕过 dry-run/快照安全不变量，或在代码、测试、截图中包含真实密钥、Token 或个人路径
- 无关文件的大面积格式化或未经讨论的大规模重写

### 环境准备与安装

- **Node.js**：`^22.19.0 || >=24.0.0`（CI 使用 Node 24）
- **安装依赖**：部分 `@deepseek-ai/*` 包仅声明在 `peerDependencies` 且未发布到公共 registry，必须带 `--legacy-peer-deps`：

```bash
git clone https://github.com/<your-username>/dsh-config-manager.git
cd dsh-config-manager
npm install --legacy-peer-deps
```

### Fork 与分支命名

请从 `main` 创建新分支。CI 会通过 `scripts/check-branch-name.mjs` 强制校验源分支名：

- **格式**：`<type>/<topic>`
- **`type`**：仅限 `feat`、`fix`、`chore`、`refactor`、`perf`、`docs`、`test`（分支名不含 scope）
- **`topic`**：必须以小写字母或数字开头（`a-z0-9`），且仅含 `a-z`、`0-9`、`.`、`_`、`-`（示例：`fix/sync-empty-prefix`、`docs/contributing-update`）

本地检查命令：`node scripts/check-branch-name.mjs <分支名>`

### 本地开发与三层验证

1. **Quick Check（小步快检）**：

   ```bash
   npm run typecheck && npm run typecheck:tests && npm run check:shape && npm run check:architecture
   ```

   若改动文档，加跑：`npm run check:docs`

2. **Focused Test（定向验证）**：

   ```bash
   npm test -- <测试文件路径>
   npm run smoke
   ```

   若改动 `src/client/`，须重建并跑客户端守卫：

   ```bash
   npm run build && node --test src/client/bundle-selfcontained.test.ts && npm run check:css
   ```

3. **Full Regression（提交 PR 前完整回归）**：

   ```bash
   npm run check:all
   npm run typecheck:tests
   npm test
   npm run build
   node --test src/client/bundle-selfcontained.test.ts
   ```

### 编码、提交与发版协作

- 遵守分层约束（[docs/architecture/core.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/architecture/core.md)）：`src/client/` 禁止引入 `node:` 模块或裸调 `fetch`，业务逻辑沉淀在 `src/core/` 或 `src/ui/`。
- 提交信息推荐风格（非 CI 强制）：`type(scope): 摘要` 或 `type: 摘要`。
- **不要在 PR 中修改版本号**：`package.json`、`src/index.ts` 等版本号由维护者在发版时统一更新；PR 正文请用 `Refs #N` 关联 Issue（不用 `Closes`/`Fixes`）。
- 用户可见改动欢迎写入 `CHANGELOG.md` 的 `## [Unreleased]`（如不确定格式，维护者会在合入或发版前协助补充）。
- 首次外部贡献者的 PR 需等待维护者点击 **Approve and run** 后运行 CI。

### 规范与问题反馈

- **文档总索引**：[docs/index.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/index.md)
- **开发与实现细则**：[DEVELOPERS.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/DEVELOPERS.md)
- **PR 流程与正文规范**：[docs/contributing/pr-workflow.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contributing/pr-workflow.md)
- **问题反馈**：[Bug 报告](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=bug_report.yml) · [UI 问题](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=ui_bug.yml) · [功能建议](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=feature_request.yml) · [安全漏洞私密报告](https://github.com/xiajiajun516/dsh-config-manager/security/advisories/new)
