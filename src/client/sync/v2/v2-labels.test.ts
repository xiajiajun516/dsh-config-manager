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
  STATE_UNREADABLE_ENGINE_KEYS,
  STATE_UNREADABLE_TIER_KEYS,
  UNAVAILABLE_REASON_KEYS,
  conflictFailureKey,
  conflictResolveFailureKey,
  conflictResolveFailureText,
  phaseLabelKey,
  phaseTone,
  stateUnreadableTier,
  unavailableReasonKey,
  unavailableReasonText,
} from './v2-labels.ts'
import { en as syncEn, zh as syncZh } from '../sync-locales.ts'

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
  assert.equal(Object.keys(UNAVAILABLE_REASON_KEYS).length, 7, '六类原因 + unknown 兜底（含 baseline-unowned）')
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

/* ---------------------------------------------- state-unreadable 的 detail 分档（SYNC-DIAG-03） */

/**
 * 修前 `state-unreadable` 只有一句「本机同步状态读不出来（文件损坏或权限不足）」，
 * 而超时 / 权限 / 路径不存在 / 未识别是被同一个 reason 包住的四种处境 —— 说成「损坏」会把用户
 * 推去重装或重建。下面钉住：四档各有自己的键、互不相等、文案里不出现「损坏 / corrupt」。
 */
const STATE_UNREADABLE_TIER_CASES = [
  ['ETIMEDOUT', 'timeout'],
  ['TIMEOUT', 'timeout'],
  ['ABORT', 'timeout'],
  ['ERR_CANCELED', 'timeout'],
  ['EACCES', 'permission'],
  ['EPERM', 'permission'],
  ['ENOENT', 'path'],
  ['ENOTDIR', 'path'],
  ['EFBIG', 'unknown'],
  ['state file: EACCES', 'unknown'],
] as const

test('SYNC-DIAG-03：detail 的 errno 分成四档，四档各自映射到互不相同的键', () => {
  const stateKey = UNAVAILABLE_REASON_KEYS['state-unreadable']
  const seen = new Map<string, string>()
  for (const [detail, tier] of STATE_UNREADABLE_TIER_CASES) {
    assert.equal(stateUnreadableTier(detail), tier, 'detail 分档不符: ' + detail)
    const key = unavailableReasonKey('state-unreadable', detail)
    assert.equal(key, STATE_UNREADABLE_TIER_KEYS[tier], '键与档不一致: ' + detail)
    assert.notEqual(key, stateKey, '有 detail 时不得再落到不分档的兜底键: ' + detail)
    seen.set(tier, key)
  }
  // 四档必须四个键：合并成一句就等于又回到「一句话说四种病」的老问题
  const tierKeys = [...seen.values()]
  assert.equal(new Set(tierKeys).size, 4, '四档的键必须两两不同: ' + JSON.stringify([...seen]))
  assert.equal(new Set(Object.values(STATE_UNREADABLE_TIER_KEYS)).size, 4)
})

test('SYNC-DIAG-03：大小写不敏感，且 detail 允许是纯 code 或 "CODE:xxx" 前缀', () => {
  assert.equal(unavailableReasonKey('state-unreadable', 'eacces'), 'v2.unavailable.reason.stateUnreadablePermission')
  assert.equal(unavailableReasonKey('state-unreadable', 'EACCES: state.json'), 'v2.unavailable.reason.stateUnreadablePermission')
  assert.equal(unavailableReasonKey('state-unreadable', 'enoent /home/u/.dsh/sync-state.json'), 'v2.unavailable.reason.stateUnreadablePath')
  assert.equal(unavailableReasonKey('state-unreadable', '  ETIMEDOUT  '), 'v2.unavailable.reason.stateUnreadableTimeout')
  assert.equal(unavailableReasonKey('state-unreadable', 'ERR_CANCELED:aborted'), 'v2.unavailable.reason.stateUnreadableTimeout')
})

test('SYNC-DIAG-03：无 detail / 空 detail 仍是原键（旧的单参调用行为逐字不变）', () => {
  const stateKey = UNAVAILABLE_REASON_KEYS['state-unreadable']
  assert.equal(unavailableReasonKey('state-unreadable'), stateKey)
  assert.equal(unavailableReasonKey('state-unreadable', undefined), stateKey)
  assert.equal(unavailableReasonKey('state-unreadable', ''), stateKey)
  assert.equal(unavailableReasonKey('state-unreadable', '   '), stateKey)
  assert.equal(stateUnreadableTier(undefined), null)
  assert.equal(stateUnreadableTier(''), null)
})

test('SYNC-DIAG-03：非 state-unreadable 的原因码传了 detail 也不受影响', () => {
  assert.equal(unavailableReasonKey('timeout', 'EACCES'), 'v2.unavailable.reason.timeout')
  assert.equal(unavailableReasonKey('not-found', 'ENOENT'), 'v2.unavailable.reason.notFound')
  assert.equal(unavailableReasonKey('engine-not-implemented', 'ETIMEDOUT'), 'v2.unavailable.reason.engineNotImplemented')
  assert.equal(unavailableReasonKey('weird-code', 'EACCES'), 'v2.unavailable.reason.unknown')
})

test('SYNC-DIAG-03：四档键在 zh 与 en 字典里都存在且非空', () => {
  assertKeysExist(Object.values(STATE_UNREADABLE_TIER_KEYS), 'STATE_UNREADABLE_TIER_KEYS')
  assertKeysExist([UNAVAILABLE_REASON_KEYS['state-unreadable']], 'state-unreadable 兜底键')
})

test('SYNC-DIAG-03：四档文案里不出现「损坏 / corrupt」，且四句互不相同', () => {
  const forbidden = ['损坏', 'corrupt']
  const zhTexts: string[] = []
  for (const key of Object.values(STATE_UNREADABLE_TIER_KEYS)) {
    const zh = syncZh[key]
    const en = syncEn[key]
    for (const bad of forbidden) {
      assert.ok(!zh.includes(bad), key + ' 的 zh 文案不得出现「' + bad + '」：' + zh)
      assert.ok(!en.toLowerCase().includes(bad), key + ' 的 en 文案不得出现「' + bad + '」：' + en)
    }
    assert.ok(zh.trim() !== '' && en.trim() !== '')
    zhTexts.push(zh)
  }
  assert.equal(new Set(zhTexts).size, 4, '四档 zh 文案必须互不相同')
  // 兜底句同样不许断言「损坏」（它现在只说「原因未识别」）
  const baseZh = syncZh[UNAVAILABLE_REASON_KEYS['state-unreadable']]
  const baseEn = syncEn[UNAVAILABLE_REASON_KEYS['state-unreadable']]
  for (const bad of forbidden) {
    assert.ok(!baseZh.includes(bad), '兜底 zh 文案不得出现「' + bad + '」：' + baseZh)
    assert.ok(!baseEn.toLowerCase().includes(bad), '兜底 en 文案不得出现「' + bad + '」：' + baseEn)
  }
})

test('SYNC-DIAG-03：未识别档带 {code} 占位，其余三档不带（占位只能出现在真的需要 code 的那句）', () => {
  assert.ok(syncZh[STATE_UNREADABLE_TIER_KEYS.unknown].includes('{code}'), 'unknown 档必须带 {code} 占位')
  assert.ok(syncEn[STATE_UNREADABLE_TIER_KEYS.unknown].includes('{code}'))
  for (const tier of ['timeout', 'permission', 'path'] as const) {
    assert.ok(!syncZh[STATE_UNREADABLE_TIER_KEYS[tier]].includes('{code}'), tier + ' 档不该要 code')
    assert.ok(!syncEn[STATE_UNREADABLE_TIER_KEYS[tier]].includes('{code}'))
  }
})

test('issue #213：已知引擎码（remote-manifest-corrupt / diff-source-failed）有专用文案，不落未识别档', () => {
  assert.equal(
    unavailableReasonKey('state-unreadable', 'remote-manifest-corrupt'),
    STATE_UNREADABLE_ENGINE_KEYS['remote-manifest-corrupt'],
  )
  assert.equal(
    unavailableReasonKey('state-unreadable', 'diff-source-failed'),
    STATE_UNREADABLE_ENGINE_KEYS['diff-source-failed'],
  )
  assert.equal(
    unavailableReasonKey('state-unreadable', 'diff-source-failed: observe: EACCES'),
    STATE_UNREADABLE_ENGINE_KEYS['diff-source-failed'],
    '带后续 detail 的引擎码仍按首个 token 命中',
  )
  for (const key of Object.values(STATE_UNREADABLE_ENGINE_KEYS)) {
    assert.notEqual(key, STATE_UNREADABLE_TIER_KEYS.unknown, '已知引擎码不得落未识别档')
    assert.ok(!syncZh[key].includes('{code}'), key + ' 的 zh 文案不该要 code')
    assert.ok(!syncEn[key].includes('{code}'), key + ' 的 en 文案不该要 code')
    assert.ok(!/未识别/.test(syncZh[key]))
    assert.ok(!/unrecognized/i.test(syncEn[key]))
  }
  assertKeysExist(Object.values(STATE_UNREADABLE_ENGINE_KEYS), 'STATE_UNREADABLE_ENGINE_KEYS')
  assert.equal(unavailableReasonKey('state-unreadable', 'weird-code'), STATE_UNREADABLE_TIER_KEYS.unknown)
})

test('unavailableReasonText：detail 必须参与分档并把 code 传入占位，不能统一落「原因未识别」', () => {
  const fakeT = (key: string, params?: Record<string, string>): string =>
    params?.['code'] === undefined ? key : key + '#' + params['code']
  assert.equal(
    unavailableReasonText('state-unreadable', 'EACCES', fakeT),
    STATE_UNREADABLE_TIER_KEYS.permission + '#EACCES',
    '权限失败要落权限档而不是通用兜底',
  )
  assert.equal(
    unavailableReasonText('state-unreadable', 'conflict-source-failed', fakeT),
    STATE_UNREADABLE_TIER_KEYS.unknown + '#conflict-source-failed',
    '未识别档必须带上真实 detail 供排查',
  )
  assert.equal(unavailableReasonText('timeout', undefined, fakeT), UNAVAILABLE_REASON_KEYS.timeout)
})

test('conflictFailureKey：复合 detail 命中最具体的内层失败码', () => {
  assert.equal(conflictFailureKey('conflict-source-failed: resolve: restore-write-failed'), 'v2Conflict.reason.writeFailed')
  assert.equal(conflictFailureKey('conflict-source-failed: resolve: object-bytes-undetermined'), 'v2Conflict.reason.versionUnreadable')
  assert.equal(conflictFailureKey('conflict-source-failed: resolve'), 'v2Conflict.reason.sourceFailed')
  assert.equal(conflictFailureKey('plan-changed'), 'v2Conflict.planChanged')
  assert.equal(conflictFailureKey('conflict-plan-changed'), 'v2Conflict.planChanged')
  assert.equal(conflictFailureKey('conflict-choice-invalid'), 'v2Conflict.reason.choiceInvalid')
  assert.equal(conflictFailureKey('capability-missing'), 'v2Conflict.reason.capabilityMissing')
  assert.equal(conflictFailureKey('weird-code'), 'v2Conflict.reason.unknown')
  assert.equal(conflictFailureKey(undefined), 'v2Conflict.failed')
  assertKeysExist(
    [
      'v2Conflict.reason.notFound',
      'v2Conflict.reason.writeFailed',
      'v2Conflict.reason.versionUnreadable',
      'v2Conflict.reason.sourceFailed',
      'v2Conflict.reason.choiceInvalid',
      'v2Conflict.reason.capabilityMissing',
      'v2Conflict.reason.unknown',
    ],
    '冲突裁决失败原因键',
  )
})

test('conflictResolveFailureKey/Text：旧宿主 404 无 detail 也给出明确原因，不落回笼统「裁决失败」', () => {
  const fakeT = (key: string, params?: Record<string, string>): string =>
    params?.['code'] === undefined ? key : key + '#' + params['code']
  assert.equal(conflictResolveFailureKey({ reason: 'not-found' }), 'v2Conflict.reason.notFound')
  assert.equal(
    conflictResolveFailureKey({ reason: 'not-found', detail: 'conflict-not-found' }),
    'v2Conflict.reason.notFound',
  )
  assert.equal(
    conflictResolveFailureKey({ reason: 'state-unreadable', detail: 'conflict-source-failed: resolve: restore-write-failed' }),
    'v2Conflict.reason.writeFailed',
  )
  assert.equal(conflictResolveFailureText({ reason: 'not-found' }, fakeT), 'v2Conflict.reason.notFound')
  assert.equal(
    conflictResolveFailureText({ reason: 'state-unreadable' }, fakeT),
    'v2.unavailable.reason.stateUnreadable',
    '没有 detail 时按 reason 说明，不留笼统失败文案',
  )
  assert.equal(
    conflictResolveFailureText({ reason: 'state-unreadable', detail: 'conflict-not-found' }, fakeT),
    'v2Conflict.reason.notFound',
  )
  assert.equal(
    conflictResolveFailureText({ reason: 'state-unreadable', detail: 'conflict-source-failed' }, fakeT),
    'v2Conflict.reason.sourceFailed#conflict-source-failed',
  )
})

test('baseline-unowned 与 state-unreadable/remote-vanished 的独立文案键（不落未知、不落本机状态读不出）', () => {
  assert.equal(UNAVAILABLE_REASON_KEYS['state-unreadable'], 'v2.unavailable.reason.stateUnreadable')
  assert.equal(unavailableReasonKey('baseline-unowned'), 'v2.unavailable.reason.baselineUnowned')
  assert.equal(unavailableReasonKey('baseline-unowned', 'origin-unknown'), 'v2.unavailable.reason.baselineUnowned')
  assert.notEqual(unavailableReasonKey('baseline-unowned'), UNAVAILABLE_REASON_KEYS.unknown)
  assert.equal(unavailableReasonKey('state-unreadable', 'remote-vanished'), 'v2.unavailable.reason.remoteVanished')
  assert.notEqual(
    unavailableReasonKey('state-unreadable', 'remote-vanished'),
    STATE_UNREADABLE_TIER_KEYS.unknown,
    'remote-vanished 不再落入「未识别的读取失败」',
  )
  assert.equal(unavailableReasonKey('state-unreadable', 'remote-vanished'), STATE_UNREADABLE_ENGINE_KEYS['remote-vanished'])
  const keys = ['v2.unavailable.reason.baselineUnowned', 'v2.unavailable.reason.remoteVanished'] as const
  for (const key of keys) {
    assert.ok((syncZh[key] ?? '').length > 0, `zh 缺 ${key}`)
    assert.ok((syncEn[key] ?? '').length > 0, `en 缺 ${key}`)
    assert.notEqual(syncZh[key], syncZh['v2.unavailable.reason.stateUnreadableUnknown'])
    assert.notEqual(syncZh[key], syncZh['v2.unavailable.reason.unknown'])
  }
  const t = (key: string, params?: Record<string, string>) => key + (params?.['code'] === undefined ? '' : '#' + params['code'])
  assert.equal(unavailableReasonText('baseline-unowned', 'origin-unknown', t), 'v2.unavailable.reason.baselineUnowned#origin-unknown')
})