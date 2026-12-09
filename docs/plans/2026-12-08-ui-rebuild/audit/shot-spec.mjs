/**
 * 视觉验收的**唯一尺寸/阈值来源**。
 *
 * 谁读它：
 *   - `playwright.config.ts`（根目录，统一视口与 diff 阈值）
 *   - `audit/capture-baseline.mjs`（截 Mockup 基准图）
 *   - 后续真机截图与 diff 脚本
 *
 * 为什么视口是 1280×800 而不是 564×720：
 *   Mockup 的 `<meta name="dsh-design" content="dshplugin 1280x800">` 声明画幅 1280×800，
 *   页面里 `[data-slot="main"]` 是插件槽位，实测 **610×688 @ (429, 87)**。
 *   视口改成 564×720 **槽位尺寸不变**（`dsh-shell.css` 是固定布局），只会把外壳裁掉一截。
 *   所以：**视口 1280×800 打开，截 `[data-slot="main"]` 元素** —— 得到的才是槽位真图。
 *
 * 610×688 ≠ 真机 564×690（skill `sync-page-design` 的口径）：
 *   差 46px 宽。Mockup 的外壳与真机外壳不是同一套尺寸，比对时必须先归一，
 *   否则「差异百分比」全被尺寸差吃掉。归一策略见 `docs/plans/2026-12-08-ui-rebuild/verify.md`。
 */

/** 打开 Mockup 用的视口（外壳按 1280 宽设计）。 */
export const VIEWPORT = { width: 1280, height: 800 }

/** 插件槽位选择器 —— 截图范围就是它，不是整页。 */
export const SLOT = '[data-slot="main"]'

/** 槽位实测尺寸（`baseline.mjs` 同轮量出，换 Mockup 外壳时重新量）。 */
export const SLOT_SIZE = { width: 610, height: 688 }

/** 真机槽位尺寸（`sync-page-design` skill 口径），归一时的目标尺寸。 */
export const DEVICE_SLOT_SIZE = { width: 564, height: 690 }

/** 重构验收：差异像素占比低于此值才算「与 Mockup 一致」（0.10 = 10%，用户 12-09 放宽；原 0.03）。 */
export const MAX_DIFF_PIXEL_RATIO = 0.1

/** 基准图目录（PNG 不进 git，清单进 git）。 */
export const OUT_DIR = 'docs/plans/2026-12-08-ui-rebuild/audit/baseline-shots'

/** 设计空间 → 真实宿主页（与 plan.md §3 的映射一致）。 */
export const SPACES = {
  'sync-page': 'sync',
  'home-page': 'home',
  'library-page': 'library',
  'three-pages': 'about / history / activity',
  'environment-page': 'environment',
}

/** 状态截图前的稳定等待（ms）：字体加载 + 两帧布局。 */
export const SETTLE_MS = 120
