import assert from 'node:assert/strict'
import test from 'node:test'
import { conflictTargetHashOf } from '../../src/sync/v2/view-types.ts'
import {
  availableConflictChoices,
  commonBatchConflictChoices,
} from '../../src/ui/sync-v2/conflict-view.ts'

test('裁决 choice 映射到目标状态：本机为准取本机侧、远端为准取远端侧、都删除取 absent', () => {
  assert.equal(conflictTargetHashOf('keep-local', 'sha256:l', 'sha256:r'), 'sha256:l')
  assert.equal(conflictTargetHashOf('keep-local', null, 'sha256:r'), null)
  assert.equal(conflictTargetHashOf('use-remote', 'sha256:l', 'sha256:r'), 'sha256:r')
  assert.equal(conflictTargetHashOf('use-remote', 'sha256:l', null), null)
  assert.equal(conflictTargetHashOf('delete', 'sha256:l', 'sha256:r'), null)
  assert.equal(conflictTargetHashOf('delete', null, 'sha256:r'), null)
})

test('可用动作：真实冲突始终有本机/远端为准；两边都有内容才多出两边都删除', () => {
  assert.deepEqual(availableConflictChoices({ localHash: 'l', remoteHash: 'r' }), ['keep-local', 'use-remote', 'delete'])
  assert.deepEqual(availableConflictChoices({ localHash: null, remoteHash: 'r' }), ['keep-local', 'use-remote'])
  assert.deepEqual(availableConflictChoices({ localHash: 'l', remoteHash: null }), ['keep-local', 'use-remote'])
  assert.deepEqual(availableConflictChoices({ localHash: null, remoteHash: null }), [])
  assert.deepEqual(availableConflictChoices({ localHash: 'same', remoteHash: 'same' }), [])
})

test('批量公共动作只含本机/远端为准；含过期两侧相同项时交集为空', () => {
  assert.deepEqual(commonBatchConflictChoices([
    { localHash: null, remoteHash: 'r' },
    { localHash: 'l', remoteHash: null },
    { localHash: 'l', remoteHash: 'r' },
  ]), ['keep-local', 'use-remote'])
  assert.deepEqual(commonBatchConflictChoices([
    { localHash: null, remoteHash: 'r' },
    { localHash: 'same', remoteHash: 'same' },
  ]), [])
  assert.deepEqual(commonBatchConflictChoices([]), [])
})
