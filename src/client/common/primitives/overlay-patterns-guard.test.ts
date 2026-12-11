/**
 * 浮层语义与交互守卫（Popover / MoreMenu / Tooltip 三分法）：
 *   1. 点击触发的富内容浮层（Popover）必须使用原生 HTML `popover="auto"` + `popoverTarget`；
 *   2. 键盘可导航动作列表（MoreMenu）必须使用 `role="menu"` + `menuitem`/`menuitemradio`；
 *   3. 简短非交互悬停/聚焦提示（Tooltip）必须使用 `role="tooltip"` + `aria-describedby` + `pointer-events: none`；
 *   4. 三者均须锚定到触发器，并实现各自的 Escape / 点击外部 / 失焦关闭（focus-dismissal）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadBundledCss } from '../../../../scripts/css-bundle.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n')

const POPOVER = read('src/client/common/primitives/Popover.tsx')
const MORE_MENU = read('src/client/common/primitives/MoreMenu.tsx')
const TOOLTIP = read('src/client/common/primitives/Tooltip.tsx')
const SELECT = read('src/client/common/primitives/Select.tsx')
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'))

test('O-01 Popover 使用原生 HTML popover="auto" + popovertarget，锚定触发器并具备三类关闭行为', () => {
  assert.match(POPOVER, /popover="auto"/, 'Popover 必须声明原生 HTML popover="auto" 属性')
  assert.match(POPOVER, /popovertarget:\s*popoverId/, 'Popover 触发器必须透传全小写 popovertarget（React 18 兼容）')
  assert.match(POPOVER, /useAnchoredOverlay\(/, 'Popover 必须锚定到触发器')
  assert.match(POPOVER, /addEventListener\('keydown', onDocKeyDown, true\)/, 'Popover 必须在 capture 阶段拦截 Escape 防误关外层弹窗')
  assert.match(POPOVER, /addEventListener\('mousedown'/, 'Popover 必须具备点击外部关闭')
  assert.match(POPOVER, /shouldDismissOnFocusOut\('popover'/, 'Popover 必须具备 focus-dismissal')
})

test('O-02 MoreMenu 使用 role="menu" 键盘导航，锚定触发器并具备三类关闭行为', () => {
  assert.match(MORE_MENU, /role="menu"/, 'MoreMenu 必须声明 role="menu"')
  assert.match(MORE_MENU, /aria-haspopup="menu"/, 'MoreMenu 触发器必须声明 aria-haspopup="menu"')
  assert.match(MORE_MENU, /aria-activedescendant=\{activeItemId\}/, 'MoreMenu 触发器必须同步 aria-activedescendant')
  assert.match(MORE_MENU, /useAnchoredOverlay\(/, 'MoreMenu 必须锚定到触发器')
  assert.match(MORE_MENU, /case 'Escape':/, 'MoreMenu 必须处理 Escape 关闭')
  assert.match(MORE_MENU, /addEventListener\('mousedown'/, 'MoreMenu 必须具备点击外部关闭')
  assert.match(MORE_MENU, /shouldDismissOnFocusOut\('menu'/, 'MoreMenu 必须具备 focus-dismissal')
})

test('O-03 Tooltip 使用 role="tooltip" + aria-describedby、非交互且具备三类关闭行为', () => {
  assert.match(TOOLTIP, /role="tooltip"/, 'Tooltip 必须声明 role="tooltip"')
  assert.match(TOOLTIP, /'aria-describedby':\s*open && hasContent \? tooltipId : undefined/, 'Tooltip 必须通过 aria-describedby 关联触发器')
  assert.match(TOOLTIP, /useAnchoredOverlay\(/, 'Tooltip 必须锚定到触发器')
  assert.match(TOOLTIP, /event\.key !== 'Escape'/, 'Tooltip 必须处理 Escape 关闭')
  assert.match(TOOLTIP, /addEventListener\('mousedown'/, 'Tooltip 必须具备点击外部关闭')
  assert.match(TOOLTIP, /shouldDismissOnFocusOut\('tooltip'/, 'Tooltip 必须具备 focus-dismissal')
  assert.match(CSS, /\.tooltipSurface\s*\{[\s\S]*?pointer-events:\s*none;/, 'Tooltip 必须保持非交互（pointer-events: none）')
})

test('O-04 Select 同样具备 focus-dismissal，焦点离开触发器与列表时自动收起', () => {
  assert.match(SELECT, /shouldDismissOnFocusOut\('menu'/, 'Select 必须具备 focus-dismissal')
  assert.match(SELECT, /onBlur=\{onBlur\}/, 'Select 根节点必须挂载 onBlur 失焦收起')
})
