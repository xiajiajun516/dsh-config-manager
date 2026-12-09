/**
 * Playwright 统一配置 —— 视觉验收的唯一入口。
 *
 * 三件事被钉在这里，避免每人自己写一套：
 *   1. 视口 1280×800（Mockup 外壳的画幅；槽位是里面的 610×688 元素）
 *   2. 截图输出目录
 *   3. diff 阈值 maxDiffPixelRatio = 0.10（重构验收线，用户 12-09 由 0.03 放宽）
 *
 * 尺寸与阈值的**唯一来源是 `docs/plans/2026-12-08-ui-rebuild/audit/shot-spec.mjs`**，
 * 这里只做转手，不重新定义。改尺寸改那份。
 *
 * 注意：本文件不在 `tsconfig.json` 的 include（只含 `src/**`），
 * 所以不受 `npm run typecheck` 约束，也不进构建产物。
 */
import { defineConfig, devices } from '@playwright/test'
import {
  VIEWPORT,
  MAX_DIFF_PIXEL_RATIO,
  OUT_DIR,
} from './docs/plans/2026-12-08-ui-rebuild/audit/shot-spec.mjs'

export default defineConfig({
  // 视觉用例放这里；截图脚本（capture-baseline.mjs）是独立 CLI，不走 test runner
  testDir: './tests/visual',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  reporter: [['list']],

  use: {
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    // 动画一律禁用：入场动画（pageEnter 180ms / 列表递进 24ms）会让同一屏每次截图都不同
    screenshot: { mode: 'only-on-failure', fullPage: false, animations: 'disabled' },
    trace: 'off',
    video: 'off',
    launchOptions: {
      args: [
        // 固定字体渲染，避免不同机器 fallback 出不同字宽
        '--font-render-hinting=none',
        '--disable-lcd-text',
      ],
    },
  },

  expect: {
    timeout: 5_000,
    toHaveScreenshot: {
      maxDiffPixelRatio: MAX_DIFF_PIXEL_RATIO,
      threshold: 0.2,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: VIEWPORT, deviceScaleFactor: 1 },
    },
  ],

  // 基准图与真机图都落在这个目录下，按子目录区分
  snapshotPathTemplate: `${OUT_DIR}/{arg}{ext}`,

  timeout: 30_000,
})
