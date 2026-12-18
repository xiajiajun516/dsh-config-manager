# 任务清单 — 修复任务面板下底页穿透

- [x] T1 扩展 `token-08`（`src/client/css-token-guard.test.ts`）：要求隐藏规则同时覆盖 `.shellMain *`，带负向自检；先跑失败
  - 接口：Consumes `findTaskPanelSurfaceViolations` 与 bundled CSS；Produces 后代规则断言
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 在 `src/client/styles/base/shell.css` 追加 `.shellContent:has(> .taskPanel[data-state='open']) > .shellMain * { visibility: hidden; }`，跑绿 T1
  - 接口：Consumes T1 判据；Produces 后代 visibility 压制规则
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 扩展 `.tmp/visual-task-panel-check.mjs`：底页含展开态 Collapse，验证打开态后代 hidden、关闭态 visible 并截图；同步文档/CHANGELOG/审计
  - 接口：Consumes T2 后的 CSS；Produces 视觉证据、文档口径
  - 阻塞：T2
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 验证：`npm run typecheck`、守卫测试、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all`、`npm test`；写 walkthrough
  - 接口：Consumes T1–T3 产物；Produces 验证证据与 AC 判定
  - 阻塞：T3
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
