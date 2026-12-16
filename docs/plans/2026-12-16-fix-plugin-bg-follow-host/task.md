# 任务清单 — 插件背景跟随 DSH 设置面板底色

- [x] T1 写回归测试（`src/client/css-token-guard.test.ts`）：断言 bundled CSS 中 `.section` 无背景声明、所有 `--cm-surface-2` 定义指向 `--dsw-alias-bg-layer-2`；先跑失败。
  - 步骤：写失败测试 → 跑失败 → 最小实现 → 跑通过
- [x] T2 修改样式与文档：`src/client/styles/base/tokens.css` 移除 `.section` 背景并恢复 `--cm-surface-2`；`src/client/styles/widgets/chat-entry.css` 同步镜像 token；更新 `src/client/styles/base/shell.css`、`src/client/styles/pages/export-import.css` 注释、`DESIGN.md`、`docs/ui/primitives-and-shell.md`、`CHANGELOG.md`。
  - 步骤：基线检查 → 修改 → 复验
- [x] T3 验证：`npm run typecheck`、相关 CSS 测试、`npm run build`、`npm run check:all`；用真实浏览器渲染宿主 token + bundled CSS 截图核对计算背景色与截图取色；补 `walkthrough.md` 并置状态 `done`。
  - 步骤：基线检查 → 修改 → 复验
