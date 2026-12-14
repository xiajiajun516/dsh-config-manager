import assert from 'node:assert/strict'
import test from 'node:test'

import type { SyncV2TaskRow } from '../../ui/sync-v2/read-models.ts'
import { selectActiveSyncProgress } from './use-sync-progress.ts'

function taskRow(overrides: Partial<SyncV2TaskRow> & { id: string }): SyncV2TaskRow {
  return {
    kind: 'sync',
    groupId: 'default',
    providerId: 'git:work',
    priority: 1,
    state: 'running',
    phase: null,
    partial: false,
    terminal: false,
    progress: null,
    attempts: 1,
    nextAttemptAt: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:01.000Z',
    error: null,
    paused: false,
    canCancel: true,
    canPause: false,
    canResume: false,
    log: [],
    ...overrides,
  }
}

test('selectActiveSyncProgress: 多分区推迟完成时，优先选中仍在传输中的分区，不死锁在已跑完分区的 100%', () => {
  const finishedSessions = taskRow({
    id: 'task-sessions',
    phase: 'verifying',
    progress: { done: 2074, total: 2074, ratio: 1 },
    createdAt: '2026-12-14T00:00:02.000Z',
    updatedAt: '2026-12-14T00:00:10.000Z',
  })
  const activePlugins = taskRow({
    id: 'task-plugins',
    phase: null,
    progress: { done: 3, total: 20, ratio: 0.15 },
    createdAt: '2026-12-14T00:00:01.000Z',
    updatedAt: '2026-12-14T00:00:12.000Z',
  })
  const queuedSettings = taskRow({
    id: 'task-settings',
    state: 'queued',
    progress: { done: 0, total: 5, ratio: 0 },
  })

  const res = selectActiveSyncProgress([finishedSessions, activePlugins, queuedSettings])
  assert.deepEqual(res, {
    progress: { done: 3, total: 20 },
    taskId: 'task-plugins',
    phase: null,
  })
})

test('selectActiveSyncProgress: 全部分区对象循环完毕进入远端提交/推送时，切到 committing 且保留 taskId 供取消', () => {
  const rows = [
    taskRow({
      id: 'task-1',
      phase: 'committing',
      progress: { done: 2074, total: 2074, ratio: 1 },
      updatedAt: '2026-12-14T00:00:20.000Z',
    }),
    taskRow({
      id: 'task-2',
      phase: 'committing',
      progress: { done: 12, total: 12, ratio: 1 },
      updatedAt: '2026-12-14T00:00:21.000Z',
    }),
  ]

  const res = selectActiveSyncProgress(rows)
  assert.deepEqual(res, {
    progress: null,
    taskId: 'task-2',
    phase: 'committing',
  })
})

test('selectActiveSyncProgress: 拉取/推送单分区到 100% 后重扫校对时，切到 verifying 且保留 taskId 供取消', () => {
  const rows = [
    taskRow({
      id: 'task-pull',
      phase: 'verifying',
      progress: { done: 2074, total: 2074, ratio: 1 },
      updatedAt: '2026-12-14T00:00:15.000Z',
    }),
  ]

  const res = selectActiveSyncProgress(rows)
  assert.deepEqual(res, {
    progress: null,
    taskId: 'task-pull',
    phase: 'verifying',
  })
})

test('selectActiveSyncProgress: 无 running 或分母为零时不伪造百分比', () => {
  assert.deepEqual(selectActiveSyncProgress([taskRow({ id: 'q', state: 'queued', progress: { done: 0, total: 10, ratio: 0 } })]), {
    progress: null,
    taskId: null,
    phase: null,
  })
  assert.deepEqual(selectActiveSyncProgress([taskRow({ id: 'z', progress: { done: 0, total: 0, ratio: null } })]), {
    progress: null,
    taskId: 'z',
    phase: null,
  })
})
