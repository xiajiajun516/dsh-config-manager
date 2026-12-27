# 任务清单 — 外部 PR 贡献流程实施计划

- [x] T1 更新 `.github/CONTRIBUTING.md` 为外部贡献者完整指南（含 `--legacy-peer-deps`、Node 版本、`check-branch-name.mjs` 精确分支规则、三层验证、准入边界与发版/CHANGELOG 约定）
  - 接口：Consumes `package.json`、`scripts/check-branch-name.mjs`、`docs/contributing/versioning.md`；Produces `.github/CONTRIBUTING.md`
  - 阻塞：无
  - 步骤：基线检查 → 修改 → 复验（`npm run docs:lint` + `node scripts/check-doc-paths.mjs`）
- [x] T2 优化 `.github/PULL_REQUEST_TEMPLATE.md` 与 `.github/ISSUE_TEMPLATE/config.yml`（去除内部术语壁垒，补充轻量自检与文档/架构讨论入口）
  - 接口：Consumes `.github/CONTRIBUTING.md`；Produces `.github/PULL_REQUEST_TEMPLATE.md`、`.github/ISSUE_TEMPLATE/config.yml`
  - 阻塞：T1
  - 步骤：基线检查 → 修改 → 复验（`npm run docs:lint`）
- [x] T3 新增维护者审核索引 `docs/contributing/external-review.md` 并更新 `docs/contributing/README.md`
  - 接口：Consumes `docs/architecture/core.md`、`docs/architecture/README.md`、`SECURITY.md`；Produces `docs/contributing/external-review.md`、`docs/contributing/README.md`
  - 阻塞：T1
  - 步骤：基线检查 → 修改 → 复验（`npm run check:all` 与 `npm run typecheck:tests`）
- [x] T4 输出 GitHub Settings 人工核实清单并完成 `walkthrough.md` 验收收尾
  - 接口：Consumes T1-T3 产物与全量门禁输出；Produces `walkthrough.md`（状态 `done`）
  - 阻塞：T1, T2, T3
  - 步骤：基线检查 → 全量复验（`npm run check:all` + `node scripts/check-plans.mjs`） → 收尾
