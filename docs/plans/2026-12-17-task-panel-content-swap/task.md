# 任务清单 — 任务面板改为内容互换

- [x] T1 先写守卫测试（`src/client/css-token-guard.test.ts`、`src/client/css-motion-guard.test.ts`）并跑出失败：钉住任务面板不铺背景、打开态隐藏底页、关闭态立即隐藏与 `taskPanelOut` 不再必查
  - 接口：Consumes `loadBundledCss(...)` 读到的展开样式；Produces `findTaskPanelSurfaceViolations` / 新增 `token-08` 与调整后的 t13-5
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 改 `src/client/styles/base/shell.css` 实现透明面板、底页隐藏与关闭即还原，跑绿 T1
  - 接口：Consumes `token-08` 与 t13-5 的判据；Produces `.taskPanel` 无背景、`.shellContent:has(> .taskPanel[data-state='open']) > .shellMain` 隐藏、`[data-state='closed']` 立即隐藏
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 同步 `DESIGN.md`、`docs/ui/primitives-and-shell.md` 与 `CHANGELOG.md` 的 Unreleased 修复条目
  - 接口：Consumes 无；Produces 文档口径与变更记录
  - 阻塞：T2
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 验证与视觉验收：`npm run typecheck`、相关守卫测试、`npm run build`、`bundle-selfcontained`、`npm run check:all`，Playwright 真实渲染截图核对打开/关闭像素；写 `walkthrough.md` 并跑 `node scripts/check-plans.mjs`
  - 接口：Consumes T1–T3 的产物；Produces 验证证据与 walkthrough 判定
  - 阻塞：T3
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
