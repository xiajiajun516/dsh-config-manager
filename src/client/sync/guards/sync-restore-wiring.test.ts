/**
 * SY-12 对象级恢复的**接线守卫**（源码级）。
 *
 * 这一屏的失败模式比视觉严重得多：把 `restore` 接成「一次批量」、失败就中断、结果只给一句话、
 * 或者把「已经成功的」说成「全部失败」—— 任何一条都会让人对**已经写进磁盘的东西**判断错误。
 * 所以这里钉的是链条与不变量：
 *
 * 1. 端点常量 + 类型化 api 方法（组件不许自己 fetch）；
 * 2. 装配层持有状态并走 `runRestoreSerially`（串行、失败不中断）；
 * 3. 展示层零状态（`view-01` 同口径）；
 * 4. 结果页必须同时有「已写入 / 已是最新 / 失败」三个数与失败逐条；
 * 5. 每个字典键 zh/en 都在，且**两侧占位符集合相同**（少一个 `{n}` 就是运行时露花括号）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'
import { SYNC_V2_API } from '../../common/infra/routes.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = join(DIR, '../../config-manager.module.css')

/**
 * 阶段 5.7 起 `client/sync` 按职责分目录，被读的部件不再与守卫同层。
 * 因此按**文件名**在整棵 `client/sync` 下递归定位 —— 以后再分目录也不会静默读空。
 */
const SYNC_ROOT = join(DIR, '..')
function findSyncSource(dir: string, name: string): string | null {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      const hit = findSyncSource(p, name)
      if (hit !== null) return hit
    } else if (e.name === name) return p
  }
  return null
}
const read = (file: string): string => {
  const direct = join(SYNC_ROOT, file)
  if (existsSync(direct)) return readFileSync(direct, 'utf8')
  const hit = findSyncSource(SYNC_ROOT, file.split('/').pop() ?? file)
  if (hit === null) throw new Error('client/sync 树下找不到源文件: ' + file)
  return readFileSync(hit, 'utf8')
}
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const DIALOG_RAW = read('SyncRestoreDialog.tsx')
const DIALOG = stripComments(DIALOG_RAW)
const VIEWS = stripComments(read('SyncRestoreViews.tsx'))
const API = read('sync-api.ts')
const PANEL_RAW = read('SyncPanel.tsx')
const PANEL = stripComments(PANEL_RAW)
const DIFF_VIEW = stripComments(read('SyncDiffView.tsx'))

const SELF_DRIVEN = /\b(useState|useEffect|useReducer|useSyncExternalStore|setInterval|setTimeout|fetch\(|XMLHttpRequest)\b/

const NEW_KEYS = [
  'syncflow.restoreEntry',
  'syncflow.restoreTitle',
  'syncflow.restoreNoSnapshot',
  'syncflow.restoreDeviceUnknown',
  'syncflow.restorePick',
  'syncflow.restoreLoading',
  'syncflow.restoreObjectsUnreadable',
  'syncflow.restoreObjectCount',
  'syncflow.restoreSelectAll',
  'syncflow.restoreSelectNone',
  'syncflow.restoreNoObject',
  'syncflow.restoreSizeUnknown',
  'syncflow.restorePartialCoverage',
  'syncflow.restoreConfirmWarn',
  'syncflow.restoreConfirmTitle',
  'syncflow.restoreBytesTotal',
  'syncflow.restoreBytesAtLeast',
  'syncflow.restorePerObjectWrite',
  'syncflow.restoreNoRollbackOnFail',
  'syncflow.restoreRun',
  'syncflow.restoreRunning',
  'syncflow.restoreDoneRestored',
  'syncflow.restoreDoneNoop',
  'syncflow.restoreDoneFailed',
  'syncflow.restoreFailedKeptLanded',
  'syncflow.restoreFailedItems',
  'syncflow.restoreSafetyCopies',
  'syncflow.restoreSafetyMissing',
] as const

test('W-01 路由常量：restore 与 snapshot-objects 都在 SYNC_V2_API 里', () => {
  assert.match(SYNC_V2_API.restore, /\/sync\/v2\/restore$/)
  assert.match(SYNC_V2_API.snapshotObjects, /\/sync\/v2\/snapshot-objects$/)
})

test('W-02 api 方法：读走 getJsonAnswer + snapshotId 查询，写走 postJsonAnswer + (path, hash)', () => {
  assert.match(API, /async snapshotObjects\(snapshotId: string\)/)
  assert.match(API, /SYNC_V2_API\.snapshotObjects \+ '\?snapshotId=' \+ encodeURIComponent\(snapshotId\)/)
  assert.match(API, /getJsonAnswer<unknown>\(path, this\.t, SYNC_OPTS\)/)
  assert.match(API, /async restoreObject\(path: string, hash: string\)/)
  assert.match(API, /postJsonAnswer<unknown>\(SYNC_V2_API\.restore, \{ path, hash \}/)
  // 反向自检：把 POST 换成 GET 必须能被抓到（restore 是写，过写门）
  const broken = API.replace('postJsonAnswer<unknown>(SYNC_V2_API.restore', 'getJsonAnswer<unknown>(SYNC_V2_API.restore')
  assert.doesNotMatch(broken, /postJsonAnswer<unknown>\(SYNC_V2_API\.restore/)
})

test('W-03 装配层：持状态、只经 api 取数、走串行执行器', () => {
  assert.match(DIALOG, /\buseState\b/)
  assert.doesNotMatch(DIALOG, /\bfetch\(/, '组件禁止直接 fetch')
  assert.match(DIALOG, /api\.snapshotObjects\(/)
  assert.match(DIALOG, /api\.restoreObject\(/)
  assert.match(DIALOG, /runRestoreSerially\(/, '批量必须走串行执行器，不许自己写 for + 并发')
  assert.doesNotMatch(DIALOG, /Promise\.all/, '并发恢复会让失败原因互相污染')
  // 执行中不许关（串行写盘已经开始，关掉只会在中途丢反馈）：两个出口都要挂这条守卫
  assert.equal((DIALOG_RAW.match(/step === 'running' \?/g) ?? []).length, 2, 'onClose 与 Header.onClose 都要挡住执行中的关闭')
  assert.match(DIALOG, /closeDisabled=\{step === 'running'\}/)
})

test('W-04 展示层零状态（与 view-01 同口径）', () => {
  assert.doesNotMatch(VIEWS, SELF_DRIVEN, 'SyncRestoreViews 出现了自持状态/定时器/网络调用')
  assert.doesNotMatch(VIEWS, /\bfetch\(/)
  assert.match('const [a] = useState(0)', SELF_DRIVEN, '自检：正则真的能抓到 useState')
})

test('W-05 结果页：三个数 + 失败逐条 + 安全副本，缺一条就红', () => {
  for (const key of [
    "'syncflow.restoreDoneRestored'",
    "'syncflow.restoreDoneNoop'",
    "'syncflow.restoreDoneFailed'",
    "'syncflow.restoreFailedItems'",
    "'syncflow.restoreSafetyCopies'",
    "'syncflow.restoreSafetyMissing'",
  ]) {
    assert.ok(VIEWS.includes(key), '结果页缺一块：' + key)
  }
  // 不许只给一句总结：失败项必须映射出**原因**（reason + detail）
  assert.match(VIEWS, /item\.detail === null \? item\.reason : item\.reason \+ ' · ' \+ item\.detail/)
})

test('W-06 页面挂一个恢复弹窗，用该通道已加载的快照，不硬编码文案', () => {
  assert.equal((PANEL.match(/<SyncRestoreDialog\b/g) ?? []).length, 1)
  assert.match(PANEL, /snapshots=\{chState\.snapshots\}/)
  // 2026-12-09（SY-01 主屏）：入口按钮随页头搬进 `SyncPageTop`，键不许因此丢掉；
  // 打开入口仍必须先拉该通道的快照列表（这一跳留在壳层，不搬）。
  assert.match(read('SyncPageTop.tsx'), /t\('syncflow\.restoreEntry'\)/)
  assert.match(PANEL, /void loadSnapshots\(undefined, state\.channel\)/)
  assert.equal(PANEL.includes('回到某一版'), false, '禁止硬编码文案')
})

test('W-07 新增字典键 zh/en 都在，且**两侧占位符集合相同**', () => {
  const tokens = (value: string): string[] => [...value.matchAll(/\{([A-Za-z]+)\}/g)].map((m) => m[1]!).sort()
  const zhMissing = NEW_KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = NEW_KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
  for (const key of NEW_KEYS) {
    assert.deepEqual(tokens(en[key]), tokens(zh[key]), key + ' 两侧占位符不一致')
  }
})

test('W-08 两个新文件用到的每个 css.X 都在样式表里有定义', () => {
  const cssText = readFileSync(CSS_PATH, 'utf8')
  const used = new Set<string>()
  for (const src of [DIALOG, VIEWS]) {
    for (const match of src.matchAll(/\bcss\.([A-Za-z0-9_]+)/g)) used.add(match[1]!)
  }
  assert.ok(used.size >= 4, '收集到的类名太少，正则可能失效：' + String(used.size))
  const missing = [...used].filter((name) => !new RegExp('\\.' + name + '\\s*[,{]').test(cssText))
  assert.deepEqual(missing, [], '样式表里缺这些类：' + JSON.stringify(missing))
})

test('W-09 零计数的类别不渲染筛选 chip（AGENTS §2）', () => {
  assert.match(DIFF_VIEW, /visibleDiffFilterItems\(view\)/, '差异预览必须用「计数非 0 才出」的那一支')
  assert.doesNotMatch(DIFF_VIEW, /diffFilterItems\(view\)/, '不许直接用全量清单渲染 chip')
})
