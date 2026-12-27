# Contributing to DSH Config Manager

Thank you for your interest in contributing to **DSH Config Manager**!

[中文导览](#贡献指南中文) · [Developer Guide](https://github.com/xiajiajun516/dsh-config-manager/blob/main/DEVELOPERS.md) · [Docs Index](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/index.md)

## Quick Start

```bash
git clone https://github.com/xiajiajun516/dsh-config-manager.git
cd dsh-config-manager
npm install
npm run build
npm test
```

Before opening a Pull Request, please make sure all repository gates pass with zero violations:

```bash
npm run check:all
npm run typecheck:tests
```

## Ways to Contribute

- **Report a bug**: [Bug report](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=bug_report.en.yml) · [UI issue](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=ui_bug.en.yml)
- **Request a feature**: [Feature request](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=feature_request.en.yml)
- **Ask questions**: [Discussions](https://github.com/xiajiajun516/dsh-config-manager/discussions)
- **Report a security vulnerability**: Please use [Private security advisory](https://github.com/xiajiajun516/dsh-config-manager/security/advisories/new) instead of public issues (see [SECURITY.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/SECURITY.md))

## Pull Request Guidelines

- Keep PRs focused and follow existing code style and architecture boundaries (`docs/architecture/`).
- Add or update unit tests (`node:test`) for bug fixes and new behavior.
- Never include real secrets, tokens, or personal paths in code, tests, or screenshots.
- See [docs/contributing/pr-workflow.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contributing/pr-workflow.md) for the full PR checklist and format.

---

## 贡献指南（中文）

感谢你参与 **DSH Config Manager** 的共建！

### 本地开发与验证

```bash
npm install
npm run build
npm test
npm run check:all
npm run typecheck:tests
```

### 规范与文档路标

- **文档总索引**：[docs/index.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/index.md)
- **开发与实现细则**：[DEVELOPERS.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/DEVELOPERS.md)
- **PR 流程与正文规范**：[docs/contributing/pr-workflow.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contributing/pr-workflow.md)
- **文档维护规则**：[docs/contributing/doc-maintenance.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contributing/doc-maintenance.md)
- **版本管理规范**：[docs/contributing/versioning.md](https://github.com/xiajiajun516/dsh-config-manager/blob/main/docs/contributing/versioning.md)
- **问题反馈**：[Bug 报告](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=bug_report.yml) · [UI 问题](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=ui_bug.yml) · [功能建议](https://github.com/xiajiajun516/dsh-config-manager/issues/new?template=feature_request.yml)
