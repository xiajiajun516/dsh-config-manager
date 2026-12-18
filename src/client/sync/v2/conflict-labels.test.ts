import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CONFLICT_CHOICE_LABEL_KEYS,
  conflictChoiceHintKey,
} from './conflict-labels.ts'

test('冲突裁决按钮文案：三个 choice 各有独立字典键', () => {
  assert.equal(CONFLICT_CHOICE_LABEL_KEYS['keep-local'], 'v2Conflict.keepLocal')
  assert.equal(CONFLICT_CHOICE_LABEL_KEYS['use-remote'], 'v2Conflict.useRemote')
  assert.equal(CONFLICT_CHOICE_LABEL_KEYS.delete, 'v2Conflict.delete')
})

test('单侧缺席后果提示：本机已删/远端已删各自说明会删除哪一侧，双删始终提示删两边', () => {
  assert.equal(
    conflictChoiceHintKey('keep-local', { localHash: null, remoteHash: 'r' }),
    'v2Conflict.choiceHint.keepLocalAbsent',
  )
  assert.equal(
    conflictChoiceHintKey('use-remote', { localHash: 'l', remoteHash: null }),
    'v2Conflict.choiceHint.useRemoteAbsent',
  )
  assert.equal(
    conflictChoiceHintKey('keep-local', { localHash: 'l', remoteHash: 'r' }),
    null,
  )
  assert.equal(
    conflictChoiceHintKey('use-remote', { localHash: 'l', remoteHash: 'r' }),
    null,
  )
  assert.equal(
    conflictChoiceHintKey('delete', { localHash: 'l', remoteHash: 'r' }),
    'v2Conflict.choiceHint.deleteBoth',
  )
})
