# 任务清单 — 关闭任务面板时底页淡入回场

- [x] T1 在 `src/client/css-token-guard.test.ts` 新增 `token-09`（先跑失败）：钉关闭态底页入场动画 + reduced-motion 禁用，并带负向自检
  - 接口：Consumes `loadBundledCss(...)` 展开后的样式；Produces `findTaskCloseReturnViolations` 与 `token-09`
  - 阻塞：无
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T2 在 `src/client/styles/base/shell.css` 增加关闭态底页回场规则并纳入 reduced-motion 块，跑绿 T1
  - 接口：Consumes `token-09` 判据；Produces `.shellContent:has(> .taskPanel[data-state='closed']) > .shellMain` 的 `pageEnterBackward` 动画与 reduced-motion 禁用
  - 阻塞：T1
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
- [x] T3 同步 `DESIGN.md`、`docs/ui/primitives-and-shell.md`、`CHANGELOG.md` 与审计清单，并用 Chromium 夹具复核关闭态截图
  - 接口：Consumes T2 的最终样式；Produces 文档口径、变更记录、视觉证据与 `walkthrough.md`
  - 阻塞：T2
  - 步骤：基线检查 → 修改 → 复验
- [x] T4 验证：`npm run typecheck`、守卫测试、`npm run build`、`node --test src/client/bundle-selfcontained.test.ts`、`npm run check:all`、`npm test`，写 walkthrough
  - 接口：Consumes T1–T3 的产物；Produces 验证证据与 AC 判定
  - 阻塞：T3
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过 → 提交
