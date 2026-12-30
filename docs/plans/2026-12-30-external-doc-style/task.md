# 任务清单 — 对外文档样式统一

- [x] T1 修改 `README.md` 与 `README.zh-CN.md` 的样式与双语一致性（验证：markdownlint 0 issues、diff 复核）
  - 步骤：基线检查 → 修改 → 复验
- [x] T2 修改 `SECURITY.md` 的重复措辞、过期版本限定、表格分隔线与链接（验证：markdownlint 0 issues、diff 复核）
  - 步骤：基线检查 → 修改 → 复验
- [x] T3 修正 `docs/contracts/bundle-format-v1.md` 与 `docs/contracts/plugin-data-declaration.en.md` 的当前适用版本，并扩展 `scripts/check-doc-versions.mjs`（验证：版本守卫 0 不一致且覆盖新增声明）
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 运行验证并记录 `walkthrough.md`（验证：AC1–AC5 逐条有证据）
  - 步骤：基线检查 → 修改 → 复验
