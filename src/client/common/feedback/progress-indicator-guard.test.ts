/**
 * 进度指示器三分口径与无障碍契约守卫（源码级、零依赖）：
 *  1. 有可读水平轨道空间 → 原生 HTML `<progress>`（ProgressBar / SyncActivityBar / LibraryActions）；
 *  2. 剩余工作已知且空间紧凑 → 确定态 `ProgressRing`（`role="progressbar"` + `aria-valuenow` 与可见百分比同值）；
 *  3. 剩余工作未知且无可读轨道空间 → 不定态 `Spinner`（状态栏、接口拉取、恢复总量为 0 回落）；
 *  4. 自定义线性填充（ProgressFill）也必须显式挂 `role="progressbar"` 与 `aria-valuenow`。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n')
const stripComments = (src: string): string =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')

const PROGRESS_BAR = stripComments(read('src/client/common/feedback/ProgressBar.tsx'))
const UI_PRIMITIVES = stripComments(read('src/client/common/primitives/ui.tsx'))
const SYNC_ACTIVITY = stripComments(read('src/client/sync/SyncActivityBar.tsx'))
const LIBRARY_ACTIONS = stripComments(read('src/client/library/LibraryActions.tsx'))
const RESTORE_DIALOG = stripComments(read('src/client/sync/SyncRestoreDialog.tsx'))
const SECTION = stripComments(read('src/client/shell/ShellStatusBar.tsx'))

test('P-01 ProgressBar 使用原生 HTML <progress>，且自定义 ProgressFill 挂 role="progressbar" + aria-valuenow', () => {
  assert.match(PROGRESS_BAR, /<progress\b[\s\S]*?className=\{css\.progressNative\}[\s\S]*?value=\{value\}[\s\S]*?max=\{100\}/)
  assert.doesNotMatch(PROGRESS_BAR, /className=\{css\.progressTrack\}/, 'ProgressBar 不得再退回假 div 轨道')
  assert.match(PROGRESS_BAR, /role="progressbar"/)
  assert.match(PROGRESS_BAR, /aria-valuenow=\{clamped\}/)
  assert.match(PROGRESS_BAR, /aria-valuemin=\{0\}/)
  assert.match(PROGRESS_BAR, /aria-valuemax=\{100\}/)
})

test('P-02 ProgressRing 暴露 role="progressbar" + aria-valuenow，且可见百分比取同一个 percent', () => {
  const ringBlock = UI_PRIMITIVES.slice(UI_PRIMITIVES.indexOf('export function ProgressRing'))
  assert.ok(ringBlock.length > 0, '必须导出 ProgressRing 原语')
  assert.match(ringBlock, /const percent = clampProgressPercent\(value\)/)
  assert.match(ringBlock, /role="progressbar"/)
  assert.match(ringBlock, /aria-valuenow=\{percent\}/)
  assert.match(ringBlock, /aria-valuemin=\{0\}/)
  assert.match(ringBlock, /aria-valuemax=\{100\}/)
  assert.match(ringBlock, /\{percent\}%/, '可见百分比必须与 aria-valuenow 同源')
})

test('P-03 SyncActivityBar 与 LibraryActions 使用原生 HTML <progress>（且 SyncActivityBar 暴露同值百分比）', () => {
  assert.match(SYNC_ACTIVITY, /<progress\b[\s\S]*?value=\{percent \?\? undefined\}[\s\S]*?max=\{100\}/)
  assert.match(SYNC_ACTIVITY, /\{percent\}%/, '有确定进度时可见百分比与 <progress value> 同源')
  assert.doesNotMatch(SYNC_ACTIVITY, /css\.progressTrack/, 'SyncActivityBar 不得退回假 span 轨道')

  assert.match(LIBRARY_ACTIONS, /<progress\b[\s\S]*?css\.progressNative[\s\S]*?css\.pullTrack/)
  assert.doesNotMatch(LIBRARY_ACTIONS, /css\.progressTrack/, 'LibraryActions 不得退回假 span 轨道')
})

test('P-04 SyncRestoreDialog 在总量已知时使用确定态 ProgressRing，未知时回落 Spinner', () => {
  assert.match(RESTORE_DIALOG, /progressPercentFromRatio\(progress\.done, progress\.total\)/)
  assert.match(RESTORE_DIALOG, /<ProgressRing value=\{percent\} label=\{runningLabel\} showPercent \/>/)
  assert.match(RESTORE_DIALOG, /<Spinner label=\{runningLabel\} \/>/)
})

test('P-05 底部 28px 紧凑状态栏（未知剩余工作）使用不定态 Spinner 而非迷你假轨道', () => {
  assert.match(SECTION, /<Spinner decorative \/>/)
  assert.doesNotMatch(SECTION, /css\.statusProgress/)
})

test('P-06 导入向导的执行/分析步骤不得硬编码 active=true（失败或结束后必须停动画并切失败态）', () => {
  const wizard = stripComments(read('src/client/import/import-wizard-outcome-steps.tsx'))
  const steps = stripComments(read('src/client/import/import-wizard-steps.tsx'))
  assert.match(wizard, /<ProgressBar event=\{progress\} active=\{running\} failed=\{!running && error !== null\} t=\{apiT\} \/>/)
  assert.match(steps, /<ProgressBar event=\{progress\} active=\{error === null\} failed=\{error !== null\} t=\{apiT\} \/>/)
})
