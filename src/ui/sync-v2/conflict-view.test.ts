import assert from 'node:assert/strict'
import test from 'node:test'
import type { SyncV2ConflictSummary } from '../../sync/v2/view-types.ts'
import type { SyncV2ConflictView } from './read-models.ts'
import {
  availableConflictChoices,
  commonBatchConflictChoices,
  conflictKindKeyOf,
  conflictViewToPreviewInput,
  openConflicts,
  summarizeConflictKinds,
} from './conflict-view.ts'

function summary(partial: Partial<SyncV2ConflictSummary> = {}): SyncV2ConflictSummary {
  return {
    path: 'skills/a.md',
    reason: 'both-modified-same-region',
    detectedAt: '2026-12-18T00:00:00.000Z',
    planId: 'conflict-0000000000000000',
    ancestorHash: 'sha256:a',
    localHash: 'sha256:b',
    remoteHash: 'sha256:c',
    ...partial,
  }
}

test('冲突类型：delete-vs-modify 按三侧 hash 区分方向；缺祖先时不冒充已修改', () => {
  assert.equal(conflictKindKeyOf({ reason: 'delete-vs-modify', ancestorHash: 'a', localHash: null, remoteHash: 'r' }), 'local-deleted-remote-modified')
  assert.equal(conflictKindKeyOf({ reason: 'delete-vs-modify', ancestorHash: 'a', localHash: 'l', remoteHash: null }), 'remote-deleted-local-modified')
  assert.equal(conflictKindKeyOf({ reason: 'delete-vs-modify', ancestorHash: null, localHash: null, remoteHash: 'r' }), 'delete-vs-modify-other')
  assert.equal(conflictKindKeyOf({ reason: 'binary-conflict' }), 'binary-conflict')
  assert.equal(conflictKindKeyOf({ reason: 'future-reason' }), 'unknown')
})

test('可用动作由目标状态是否可区分决定；批量动作不含 delete', () => {
  assert.deepEqual(availableConflictChoices({ localHash: null, remoteHash: 'r' }), ['keep-local', 'use-remote'])
  assert.deepEqual(availableConflictChoices({ localHash: 'l', remoteHash: 'r' }), ['keep-local', 'use-remote', 'delete'])
  assert.deepEqual(availableConflictChoices({ localHash: 'l', remoteHash: null }), ['keep-local', 'use-remote'])
  assert.deepEqual(availableConflictChoices({ localHash: null, remoteHash: null }), [])
  assert.deepEqual(availableConflictChoices({ localHash: 'same', remoteHash: 'same' }), [])

  assert.deepEqual(commonBatchConflictChoices([
    { localHash: 'l', remoteHash: 'r' },
    { localHash: 'l', remoteHash: null },
  ]), ['keep-local', 'use-remote'])
  assert.deepEqual(commonBatchConflictChoices([
    { localHash: null, remoteHash: 'r' },
    { localHash: 'l', remoteHash: 'r' },
  ]), ['keep-local', 'use-remote'])
  assert.deepEqual(commonBatchConflictChoices([{ localHash: null, remoteHash: null }]), [])
  assert.deepEqual(commonBatchConflictChoices([]), [])
})

test('未裁决过滤：缺 state 按 open；resolved-pending 已不算未裁决', () => {
  const list = [summary({ path: 'a', state: undefined }), summary({ path: 'b', state: 'open' }), summary({ path: 'c', state: 'resolved-pending' })]
  assert.deepEqual(openConflicts(list).map((item) => item.path), ['a', 'b'])
})

test('类型摘要按固定顺序计数', () => {
  const kinds = summarizeConflictKinds([
    { reason: 'binary-conflict' },
    { reason: 'delete-vs-modify', ancestorHash: 'a', localHash: null, remoteHash: 'r' },
    { reason: 'delete-vs-modify', ancestorHash: 'a', localHash: null, remoteHash: 'r' },
  ])
  assert.deepEqual(kinds, [
    { kind: 'local-deleted-remote-modified', count: 2 },
    { kind: 'binary-conflict', count: 1 },
  ])
})

test('v2 三方视图适配现有 ConflictPreviewInput：原文空时只带哈希，不伪造文本', () => {
  const view: SyncV2ConflictView = {
    path: 'skills/a.md',
    reason: 'delete-vs-modify',
    planId: 'conflict-1',
    ancestor: { hash: 'sha256:a', text: null },
    local: { hash: null, text: null },
    remote: { hash: 'sha256:r', text: null },
    sidesWithText: [],
    lineDiffReady: false,
  }
  const input = conflictViewToPreviewInput(view)
  assert.equal(input.local, undefined)
  assert.equal(input.remote, undefined)
  assert.equal(input.ancestor, undefined)
  assert.deepEqual(input.hashes, { local: null, remote: 'sha256:r', ancestor: 'sha256:a' })
})
