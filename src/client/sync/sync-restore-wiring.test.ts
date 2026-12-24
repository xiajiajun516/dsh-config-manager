/**
 * SY-12 对象级恢复的**接线守卫**（源码级）。
 *
 * 这一屏的失败模式比视觉严重得多：把 `restore` 接成「一次批量」、失败就中断、结果只给一句话、
 * 或者把「已经成功的」说成「全部失败」—— 任何一条都会让人对**已经写进磁盘的东西**判断错误。
 * 所以这里钉的是链条与不变量：
 *
 * 1. 端点常量 + 类型化 api 方法（组件不许自己 fetch）；
 * 2. 装配层持有状态并在确认后立即关闭、只发一次 `restoreBatch`（进度在运行中心）；
 * 3. 展示层零状态（`view-01` 同口径）；
 * 4. 弹窗内不再有进度/结果态；恢复副本列表按 planId 退回；
 * 5. 每个字典键 zh/en 都在，且**两侧占位符集合相同**（少一个 `{n}` 就是运行时露花括号）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadBundledCss } from '../../../scripts/css-bundle.mjs'

import { en, zh } from './sync-locales.ts'
import { SYNC_V2_API } from '../common/infra/routes.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = join(DIR, '../config-manager.module.css')

const read = (file: string): string => readFileSync(join(DIR, file), 'utf8')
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
const PANEL_RAW = [read('SyncPanel.tsx'), read('SyncDialogsHost.tsx'), read('use-sync-panel-controller.ts')].join('\n')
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
  'syncflow.restoreDoneRestored',
  'syncflow.restoreDoneNoop',
  'syncflow.restoreDoneFailed',
  'syncflow.restoreBatchFailed',
  'syncflow.restoreCopiesEntry',
  'syncflow.restoreCopiesLoading',
  'syncflow.restoreCopiesUnreadable',
  'syncflow.restoreCopiesEmpty',
  'syncflow.restoreCopiesExisted',
  'syncflow.restoreCopiesNew',
  'syncflow.restoreCopiesRevert',
  'syncflow.restoreCopyReverted',
  'syncflow.restoreCopyApplyFailed',
] as const

test('W-01 路由常量：restore 与 snapshot-objects 都在 SYNC_V2_API 里', () => {
  assert.match(SYNC_V2_API.restore, /\/sync\/v2\/restore$/)
  assert.match(SYNC_V2_API.restoreBatch, /\/sync\/v2\/restore-batch$/)
  assert.match(SYNC_V2_API.restoreCopies, /\/sync\/v2\/restore-copies$/)
  assert.match(SYNC_V2_API.snapshotObjects, /\/sync\/v2\/snapshot-objects$/)
})

test('W-02 api 方法：读走 getJsonAnswer + snapshotId 查询，写走 postJsonAnswer + (path, hash)', () => {
  assert.match(API, /async snapshotObjects\(snapshotId: string, channel\?: HostSyncTransportType\)/)
  assert.match(API, /SYNC_V2_API\.snapshotObjects \+ '\?snapshotId=' \+ encodeURIComponent\(snapshotId\)/)
  assert.match(API, /getJsonAnswer<unknown>\(path, this\.t, SYNC_OPTS\)/)
  assert.match(API, /async restoreObject\(path: string, hash: string, channel\?: HostSyncTransportType\)/)
  assert.match(API, /postJsonAnswer<unknown>\(SYNC_V2_API\.restore, \{ path, hash,/)
  assert.match(API, /async restoreBatch\(/)
  assert.match(API, /postJsonAnswer<unknown>\(SYNC_V2_API\.restoreBatch, \{ snapshotId, items,/)
  assert.match(API, /async listRestoreCopies\(\)/)
  assert.match(API, /async applyRestoreCopy\(token: string, planId: string\)/)
  assert.match(API, /postJsonAnswer<unknown>\(SYNC_V2_API\.restoreCopies, \{ action: 'apply', token, planId \}/)
  // 反向自检：把 POST 换成 GET 必须能被抓到（restore 是写，过写门）
  const broken = API.replace('postJsonAnswer<unknown>(SYNC_V2_API.restore', 'getJsonAnswer<unknown>(SYNC_V2_API.restore')
  assert.doesNotMatch(broken, /postJsonAnswer<unknown>\(SYNC_V2_API\.restore, /)
})

test('W-03 装配层：持状态、只经 api 取数、确认后关闭且只发一次批量请求', () => {
  assert.match(DIALOG, /\buseState\b/)
  assert.doesNotMatch(DIALOG, /\bfetch\(/, '组件禁止直接 fetch')
  assert.match(DIALOG, /api\.snapshotObjects\(/)
  assert.match(DIALOG, /api\.restoreBatch\(/)
  assert.match(DIALOG, /api\.listRestoreCopies\(/)
  assert.match(DIALOG, /api\.applyRestoreCopy\(/)
  assert.doesNotMatch(DIALOG, /runRestoreSerially/)
  assert.doesNotMatch(DIALOG, /ProgressRing/)
  assert.doesNotMatch(DIALOG, /type Step = [^\n]*'running'/)
  assert.doesNotMatch(DIALOG, /type Step = [^\n]*'result'/)
  assert.match(DIALOG_RAW, /reset\(\)\s*\n\s*onClose\(\)\s*\n\s*toast\.info[\s\S]*?api\.restoreBatch\(/, '必须先重置并关闭，再发请求')
})

test('W-04 展示层零状态（与 view-01 同口径）', () => {
  assert.doesNotMatch(VIEWS, SELF_DRIVEN, 'SyncRestoreViews 出现了自持状态/定时器/网络调用')
  assert.doesNotMatch(VIEWS, /\bfetch\(/)
  assert.match('const [a] = useState(0)', SELF_DRIVEN, '自检：正则真的能抓到 useState')
})

test('W-05 弹窗不再有结果页；批量结果用 toast 汇总三个数', () => {
  assert.doesNotMatch(VIEWS, /RestoreResultBody/)
  assert.doesNotMatch(VIEWS, /syncflow\.restoreRunning/)
  for (const key of ["'syncflow.restoreDoneRestored'", "'syncflow.restoreDoneNoop'", "'syncflow.restoreDoneFailed'"]) {
    assert.ok(DIALOG.includes(key), '完成 toast 缺一块：' + key)
  }
  assert.match(DIALOG, /raw\.available[\s\S]*?toast\.(ok|warn)\(summaryText\)/)
  assert.match(VIEWS, /RestoreCopiesBody/)
})

test('W-06 页面挂一个恢复弹窗，入口在通道卡 ⋯ 菜单，打开前先拉该通道快照', () => {
  assert.equal((PANEL.match(/<SyncRestoreDialog\b/g) ?? []).length, 1)
  assert.match(PANEL, /snapshots=\{chState\.v2Snapshots\}/, '恢复弹窗只消费 v2 时间线版本')
  assert.doesNotMatch(PANEL, /snapshots=\{chState\.snapshots\}/, '不得再把含 v1 的合并列表交给恢复弹窗')
  assert.match(read('SyncChannelEntryCard.tsx'), /t\('syncflow\.restoreEntry'\)/)
  assert.match(PANEL, /void loadRestoreVersions\(channel\)/, '打开恢复弹窗不得触发 v1 快照列表加载')
  assert.doesNotMatch(PANEL, /onOpenRestore:[^\n]*loadSnapshots/, '恢复入口不得调用 loadSnapshots（会请求 v1 快照列表）')
  assert.match(PANEL, /const loadRestoreVersions = async[\s\S]*?api\.v2Versions\(\{ fetch: false, channel: ch \}\)/, '恢复入口只读 v2 时间线')
  assert.match(PANEL, /api\.v2Versions\(\{ fetch: announce, channel: ch \}\)/, '首开只读本地时间线，手动刷新才联网')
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
  const cssText = loadBundledCss(CSS_PATH)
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
