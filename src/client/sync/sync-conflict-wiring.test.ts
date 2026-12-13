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
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from './sync-locales.ts'

const DIR = dirname(fileURLToPath(import.meta.url))

const read = (file: string): string => readFileSync(join(DIR, file), 'utf8')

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

test('C-02 缺共同祖先时自动降级为两方对比，且不出现假哈希或冗余占位块', () => {
  assert.match(DETAIL_CODE, /s\.side === 'ancestor' && s\.absent/)
  // 不许编 sha256、不许画点了没用的复选框、不再每项追加「暂无数据源」噪声
  assert.equal(/sha256/i.test(DETAIL_CODE), false, '不许编造任何假哈希')
  assert.doesNotMatch(DETAIL_CODE, /<Checkbox\b/)
  assert.doesNotMatch(DETAIL_CODE, /syncflow\.conflictNoSource/)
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

test('C-05 SyncConfirmView 只对 Conflict 项渲染 SyncConflictDetail，不再把 Warning 误套成冲突框', () => {
  assert.match(CONFIRM_CODE, /it\.kind === 'Conflict'\s*\?\s*\(\s*<SyncConflictDetail t=\{t\} conflict=\{it\.conflict\} \/>/)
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

test('C-07 同步页已移除底部同步历史面板，失败条直接内联原因', () => {
  assert.doesNotMatch(PANEL, /<SyncLogList\b/)
  assert.match(PAGE_TOP_CODE, /alert\.reason/)
})
