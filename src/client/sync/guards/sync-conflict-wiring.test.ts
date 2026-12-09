/**
 * SY-11 冲突详情 + SY-08「看详情」滚动的**接线守卫**（源码级，无 jsdom）。
 *
 * 这一轮三件事各自钉一条：
 *  1. 读不出时**说出读不出**（此前整块不渲染，空白会被读成「这一项没有内容」）；
 *  2. 对象级逐字段对比**恒为「暂无数据源」**（F-3），且**不许出现假哈希**；
 *  3. 「看详情」用受控 `scrollTop`，**不许** `scrollIntoView`（会连带滚所有祖先，
 *     `MoreMenu.tsx` 头注释记的 2026-10-03 真机教训）。
 *
 * 每条源码断言都带反向自检。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'

const DIR = dirname(fileURLToPath(import.meta.url))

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

/** 去注释再看形状：文件头说明会引用被禁的 API 名与中文示例，那是解释不是代码。 */
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const DETAIL = read('SyncConflictDetail.tsx')
const DETAIL_CODE = stripComments(DETAIL)
const CONFIRM = read('SyncConfirmView.tsx')
const CONFIRM_CODE = stripComments(CONFIRM)
const LOG_LIST = read('SyncLogList.tsx')
const LOG_LIST_CODE = stripComments(LOG_LIST)
const PAGE_TOP = read('SyncPageTop.tsx')
const PAGE_TOP_CODE = stripComments(PAGE_TOP)
const PANEL = read('SyncPanel.tsx')

/** 自持状态 / 网络：展示层一律不许。 */
const SELF_DRIVEN = /\b(useState|useEffect|useReducer|useSyncExternalStore|setInterval|setTimeout|fetch\(|XMLHttpRequest)\b/

test('C-01 读不出时说出读不出，不留空白块', () => {
  // 两个分支都得在：有内容 → 三段；没内容 → 「读不出」条
  assert.match(DETAIL_CODE, /readable \? \(/)
  assert.match(DETAIL_CODE, /t\('syncflow\.conflictUnreadable'\)/)
  // 反向自检：把 else 分支删掉就会退回「空白」
  assert.doesNotMatch(DETAIL_CODE, /\{readable && \(/)
})

test('C-02 对象级三侧恒为「暂无数据源」，且不出现任何假哈希', () => {
  assert.match(DETAIL_CODE, /t\('syncflow\.conflictObjectLevel'\)/)
  assert.match(DETAIL_CODE, /t\('syncflow\.conflictNoSource'\)/)
  // 不许编 sha256、不许画点了没用的复选框
  assert.equal(/sha256/i.test(DETAIL_CODE), false, '这一块没有数据源，任何哈希都是编的')
  assert.doesNotMatch(DETAIL_CODE, /<Checkbox\b/)
  // 反向自检
  assert.match('sha256:7d10', /sha256/i)
})

test('C-03 冲突详情是视图：无状态、无定时器、不发请求', () => {
  assert.doesNotMatch(DETAIL_CODE, SELF_DRIVEN)
  assert.doesNotMatch(DETAIL_CODE, /\bfetch\(/)
  // 反向自检
  assert.match('const [a] = useState(0)', SELF_DRIVEN)
})

test('C-04 三段确实在渲染前脱敏，且三段标签沿用既有键', () => {
  assert.match(DETAIL_CODE, /redact\(side\.text\)/)
  assert.match(DETAIL_CODE, /redact\(conflict\.diff\)/)
  for (const key of ['syncflow.conflictLocal', 'syncflow.conflictRemote', 'syncflow.conflictAncestor', 'syncflow.conflictDiff']) {
    assert.ok(DETAIL_CODE.includes("'" + key + "'"), '缺三段标签键：' + key)
  }
})

test('C-05 SyncConfirmView 改用组件，不再自己内联三方块', () => {
  assert.match(CONFIRM_CODE, /<SyncConflictDetail t=\{t\} conflict=\{it\.conflict\} \/>/)
  assert.equal(CONFIRM_CODE.includes('conflictPreviewSections'), false, '内联块必须删掉，否则同一件事两处实现')
  assert.equal(CONFIRM_CODE.includes('hasConflictPreview'), false)
})

test('C-06 新键 zh/en 都在', () => {
  const KEYS = [
    'syncflow.conflictUnreadable',
    'syncflow.conflictObjectLevel',
    'syncflow.conflictNoSource',
    'syncflow.alertShowLog',
  ] as const
  const zhMissing = KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
})

/* ------------------------------------------------- 「看详情」的受控滚动 */

test('C-07 日志区用受控 scrollTop，绝不 scrollIntoView', () => {
  assert.equal(LOG_LIST_CODE.includes('scrollIntoView'), false, 'scrollIntoView 会连带滚所有祖先')
  assert.match(LOG_LIST_CODE, /scrollTop \+=/, '只改一个容器的 scrollTop')
  assert.match(LOG_LIST_CODE, /getBoundingClientRect/)
  // 只滚第一个真正能滚的祖先
  assert.match(LOG_LIST_CODE, /scrollHeight > node\.clientHeight/)
  // 反向自检
  assert.match('el.scrollIntoView()', /scrollIntoView/)
})

test('C-08 信号从页头一路接到日志区', () => {
  assert.match(LOG_LIST_CODE, /scrollSignal\?: number/)
  assert.match(LOG_LIST_CODE, /ref=\{rootRef\}/)
  assert.match(PAGE_TOP_CODE, /t\('syncflow\.alertShowLog'\)/)
  assert.match(PAGE_TOP_CODE, /onClick=\{onShowLog\}/)
  assert.match(PANEL, /onShowLog=\{logScroll\.request\}/)
  assert.match(PANEL, /scrollSignal=\{logScroll\.signal\}/)
  // 反向自检：把信号断在页面层就不会有人滚动
  assert.doesNotMatch(PANEL, /scrollSignal=\{0\}/)
})

test('C-09 日志区的滚动只在有行时生效（加载中 / 空列表不做动作）', () => {
  // ref 只挂在有行那个分支（tableWrap），加载骨架与空态不挂
  assert.equal((LOG_LIST_CODE.match(/ref=\{rootRef\}/g) ?? []).length, 1)
  assert.match(LOG_LIST_CODE, /if \(scrollSignal === undefined \|\| scrollSignal <= 0\) return/)
  assert.match(LOG_LIST_CODE, /if \(el === null\) return/)
})
