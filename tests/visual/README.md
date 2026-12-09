# 视觉验收用例（Playwright）

跑法：`npx playwright test`

## 命名约定

**文件必须是 `*.spec.ts`，不能用 `*.test.ts`。**

原因：`npm test` 跑的是 `node --test "src/**/*.test.ts" "tests/**/*.test.ts"`，`.test.ts` 会被 node:test 抓去跑，
而这里的用例需要 Playwright 的浏览器上下文。用 `.spec.ts` 两套 runner 互不干扰。

## 三件事必须先读

1. **尺寸与阈值的唯一来源**：`docs/plans/2026-12-08-ui-rebuild/audit/shot-spec.mjs`
   （视口 1280×800 / 槽位 `[data-slot="main"]` / 610×688 / diff 0.10）
2. **基准图怎么来的**：`audit/capture-baseline.mjs`（45 屏 / 131 张，PNG 不进 git，`manifest.json` 进 git）
3. **Mockup 截图 ≠ 真机截图**：Playwright 截的是浏览器渲染。DSH 插件真机还有外壳（`dsh-shell.css`）、
   宿主字体、滚动条、DPI 缩放 —— 真机验证要起 DSH。拿 Mockup 截图当「真机验证」是造假。

## 尺寸差必须归一

Mockup 槽位实测 **610×688**，真机槽位 **564×690**（`sync-page-design` skill 口径），差 46px 宽。

直接像素对比会把尺寸差当成设计差，所以：**先缩放到同一尺寸再比**，否则「差异 3%」没有意义。
