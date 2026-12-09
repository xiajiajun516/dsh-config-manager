/**
 * 枚举 → 字典键映射守卫（WS-F）。
 *
 * 这张表是「界面不露裸枚举」的唯一防线：每个契约成员都得有一条真存在于字典里的键。
 * 三条判据：① 契约成员全覆盖（Record 类型已在编译期钉住，这里补运行时抽样）；
 * ② 每条键在 zh 与 en 里都真实存在且非空；③ 四态映射不得把「部分完成」画成成功色。
 */

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  ACTION_CONFIRM_KEYS,
  ACTION_LABEL_KEYS,
  COUNTDOWN_LABEL_KEYS,
  ELAPSED_LABEL_KEYS,
  PHASE_LABEL_KEYS,
  STATE_LABEL_KEYS,
  UNAVAILABLE_REASON_KEYS,
  phaseLabelKey,
  phaseTone,
  unavailableReasonKey,
} from './v2-labels.ts'
import { en as syncEn, zh as syncZh } from '../i18n/sync-locales.ts'

/** 每条键都必须在两本字典里存在且非空（缺一个就会在界面上露出 `v2.phase.xxx`）。 */
function assertKeysExist(keys: readonly string[], label: string): void {
  const missing: string[] = []
  for (const key of keys) {
    const zh = (syncZh as Readonly<Record<string, string>>)[key]
    const en = (syncEn as Readonly<Record<string, string>>)[key]
    if (typeof zh !== 'string' || zh === '') missing.push('zh:' + key)
    if (typeof en !== 'string' || en === '') missing.push('en:' + key)
  }
  assert.deepEqual(missing, [], label + ' 有键在字典里不存在或为空')
}

test('20 个 FSM 阶段全部有字典键，且键在两本字典里都在', () => {
  const keys = Object.values(PHASE_LABEL_KEYS)
  assert.equal(keys.length, 20)
  assert.equal(new Set(keys).size, 20, '阶段键不得重复（重复意味着两个阶段在界面上同名）')
  assertKeysExist(keys, 'PHASE_LABEL_KEYS')
})

test('6 个队列状态 / 5 类不可用原因全部有字典键', () => {
  assertKeysExist(Object.values(STATE_LABEL_KEYS), 'STATE_LABEL_KEYS')
  assertKeysExist(Object.values(UNAVAILABLE_REASON_KEYS), 'UNAVAILABLE_REASON_KEYS')
  assert.equal(Object.keys(STATE_LABEL_KEYS).length, 6)
  assert.equal(Object.keys(UNAVAILABLE_REASON_KEYS).length, 6, '五类原因 + unknown 兜底')
})

test('时间差七档 / 倒计时四档都有字典键', () => {
  assertKeysExist(Object.values(ELAPSED_LABEL_KEYS), 'ELAPSED_LABEL_KEYS')
  assertKeysExist(Object.values(COUNTDOWN_LABEL_KEYS), 'COUNTDOWN_LABEL_KEYS')
})

test('phaseLabelKey：null 与未知值返回 null（界面退回队列状态，不显裸枚举）', () => {
  assert.equal(phaseLabelKey(null), null)
  assert.equal(phaseLabelKey('bogus-phase'), null)
  assert.equal(phaseLabelKey('completed'), 'v2.phase.completed')
  assert.equal(phaseLabelKey('partially_completed'), 'v2.phase.partiallyCompleted')
})

test('unavailableReasonKey：未知原因码落到 unknown，不把裸码丢给用户', () => {
  assert.equal(unavailableReasonKey('timeout'), 'v2.unavailable.reason.timeout')
  assert.equal(unavailableReasonKey('weird-code'), 'v2.unavailable.reason.unknown')
})

test('phaseTone：部分完成是 warn（R-08 一等终态，画成绿色等于把「有分区没落地」说成成功）', () => {
  assert.equal(phaseTone('completed'), 'ok')
  assert.equal(phaseTone('partially_completed'), 'warn')
  assert.equal(phaseTone('paused'), 'warn')
  assert.equal(phaseTone('retrying'), 'warn')
  assert.equal(phaseTone('conflict'), 'warn')
  assert.equal(phaseTone('failed'), 'error')
  assert.equal(phaseTone('cancelled'), 'error')
  assert.equal(phaseTone('merging'), 'info')
  assert.equal(phaseTone('idle'), 'info')
  assert.equal(phaseTone(null), 'info')
})

test('phaseTone 的取值只有四态（多出第五种颜色就意味着多出一套语义）', () => {
  const tones = new Set(Object.keys(PHASE_LABEL_KEYS).map((phase) => phaseTone(phase as keyof typeof PHASE_LABEL_KEYS)))
  assert.deepEqual([...tones].sort(), ['error', 'info', 'ok', 'warn'])
})

test('三个写动作各自都有按钮字与确认标题/后果说明，且两张表覆盖同一组动作', () => {
  const actions = Object.keys(ACTION_LABEL_KEYS).sort()
  assert.deepEqual(actions, ['cancel', 'pause', 'resume'])
  assert.deepEqual(Object.keys(ACTION_CONFIRM_KEYS).sort(), actions)
  assertKeysExist(Object.values(ACTION_LABEL_KEYS), 'ACTION_LABEL_KEYS')
  for (const action of actions) {
    assertKeysExist([ACTION_CONFIRM_KEYS[action as keyof typeof ACTION_CONFIRM_KEYS].title], `${action}.title`)
    assertKeysExist([ACTION_CONFIRM_KEYS[action as keyof typeof ACTION_CONFIRM_KEYS].body], `${action}.body`)
  }
  // 反向自检：确认文案不能与按钮字是同一句（否则确认框里只重复按钮，等于没问后果）。
  for (const action of actions) {
    const label = syncZh[ACTION_LABEL_KEYS[action as keyof typeof ACTION_LABEL_KEYS]]
    const body = syncZh[ACTION_CONFIRM_KEYS[action as keyof typeof ACTION_CONFIRM_KEYS].body]
    assert.notEqual(body.trim(), label.trim())
  }
  assertKeysExist(['v2.task.confirm', 'v2.task.failed'], '动作确认与失败提示')
  assert.ok(syncEn['v2.task.failed'].length > 0)
})
