# 任务清单 — 修复 RowList 行项越界

- [x] T1 在 `src/client/common/layout/layout-guard.test.ts` 新增 L-06（先跑失败：`.rowListItem` 必须显式 border-box）并带负向自检
  - 接口：Consumes `loadBundledCss(...)` 展开样式；Produces `findRowListBoxSizingViolations` 与 L-06
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 在 `src/client/styles/base/overlays.css` 给 `.rowListItem` 加 `box-sizing: border-box`，跑绿 L-06
  - 接口：Consumes L-06 判据；Produces `.rowListItem` 显式 border-box
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 用 Chromium 夹具量测修复前后的按钮右间距与分割线边界并截图；更新 CHANGELOG 与必要的审计清单
  - 接口：Consumes T2 后的 bundled CSS；Produces 视觉证据、变更记录、walkthrough
  - 阻塞：T2
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 验证：`npm run typecheck`、相关守卫测试、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all`；写 walkthrough
  - 接口：Consumes T1–T3 产物；Produces 验证证据与 AC 判定
  - 阻塞：T3
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
