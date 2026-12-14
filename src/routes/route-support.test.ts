/**
 * 路由辅助状态映射单测（P0-2：buildAutosyncStatus / buildAutosyncStatusByChannel）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { buildAutosyncStatus, buildAutosyncStatusByChannel, legacyPendingMergeVisible, planToConfirmItems } from './route-support.ts'
import type { ImportPlan } from '../core/types.ts'
import { writeAutosyncConfig, type AutosyncConfig } from '../sync/autosync-config.ts'

test('buildAutosyncStatus：回传最近检查组（lastRunAt/lastCheckStatus）与最近结论组（lastSyncAt/lastRunStatus/consecutiveFailures）', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-route-support-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })

  const cfg: AutosyncConfig = {
    enabled: true,
    interval: '30m',
    startupMinIntervalMs: 300_000,
    consecutiveFailures: 2,
    lastRunAt: '2026-11-18T10:05:00.000Z',
    lastCheckStatus: 'upToDate',
    lastSyncAt: '2026-11-18T10:00:00.000Z',
    lastSuccessAt: '2026-11-18T09:00:00.000Z',
    lastRunStatus: 'failed',
    lastRunMessage: '502 Bad Gateway',
    lastRunHistoryId: 'autosync-h1',
    lastRunNextRetryAt: '2026-11-18T10:20:00.000Z',
  }
  await writeAutosyncConfig(dir, 'git', cfg)

  const single = await buildAutosyncStatus(dir, 'git')
  assert.equal(single.lastRunAt, '2026-11-18T10:05:00.000Z')
  assert.equal(single.lastCheckStatus, 'upToDate')
  assert.equal(single.lastSyncAt, '2026-11-18T10:00:00.000Z')
  assert.equal(single.lastRunStatus, 'failed')
  assert.equal(single.lastRunMessage, '502 Bad Gateway')
  assert.equal(single.consecutiveFailures, 2)
  assert.equal(single.lastRunHistoryId, 'autosync-h1')
  assert.equal(single.lastRunNextRetryAt, '2026-11-18T10:20:00.000Z')

  const byChannel = await buildAutosyncStatusByChannel(dir)
  assert.equal(byChannel.git.lastRunStatus, 'failed')
  assert.equal(byChannel.git.lastCheckStatus, 'upToDate')
  assert.equal(byChannel.git.lastSyncAt, '2026-11-18T10:00:00.000Z')
  assert.equal(byChannel.webdav.lastRunStatus, undefined)
  assert.equal(byChannel.webdav.lastCheckStatus, undefined)
})

test('buildAutosyncStatus 与 buildAutosyncStatusByChannel：autoApplySections / rollbackOnError / unlandedSections 三字段逐字一致', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-route-support-wl-'))
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }) })

  const cfg: AutosyncConfig = {
    enabled: true,
    interval: '30m',
    startupMinIntervalMs: 300_000,
    consecutiveFailures: 0,
    autoApplySections: ['plugins', 'settings'],
    rollbackOnError: false,
  }
  await writeAutosyncConfig(dir, 'git', cfg)
  // unlandedSections 来自 sync-state.json（与通道无关：同一份状态文件喂给两份 builder）
  await fs.writeFile(
    path.join(dir, 'sync-state.json'),
    JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, unlandedSections: ['sessions', 'settings'] }),
    'utf8',
  )

  const byChannel = await buildAutosyncStatusByChannel(dir)

  // 逐通道比：单通道 builder 与聚合 builder 必须给出同一个值（同一份 cfg 的两条代码路径）
  for (const channel of ['git', 'webdav'] as const) {
    const fromSingle = await buildAutosyncStatus(dir, channel)
    const fromBatch = byChannel[channel]
    assert.deepEqual(fromBatch.autoApplySections, fromSingle.autoApplySections, `${channel}：白名单两处取值必须一致`)
    assert.equal(fromBatch.rollbackOnError, fromSingle.rollbackOnError, `${channel}：回滚开关两处取值必须一致`)
    assert.deepEqual(fromBatch.unlandedSections, fromSingle.unlandedSections, `${channel}：未落地分区两处取值必须一致`)
  }

  // 具体值也钉住：逐条点名原样回传、false 不被 ?? true 抹掉、未落地清单非空（否则上面的相等是「两边都空」）
  const single = await buildAutosyncStatus(dir, 'git')
  assert.deepEqual(single.autoApplySections, ['plugins', 'settings'])
  assert.equal(single.rollbackOnError, false)
  assert.deepEqual(single.unlandedSections, ['sessions', 'settings'])
  assert.deepEqual(byChannel.git.unlandedSections, ['sessions', 'settings'])
  assert.deepEqual(byChannel.webdav.unlandedSections, ['sessions', 'settings'], '未落地清单与通道无关')
  assert.deepEqual(byChannel.webdav.autoApplySections, undefined, '未配置的通道不得凭空长出白名单')
  assert.equal(byChannel.webdav.rollbackOnError, true, '未配置的通道回滚开关取缺省 true')
})

test('planToConfirmItems：透传两方 conflictPreview 并出口脱敏；缺 preview 时回落 detail；Warning 不带 conflict', () => {
  const plan = {
    items: [
      {
        id: 'mcp:rea',
        kind: 'Conflict',
        adapter: 'mcp',
        description: 'MCP server rea diff',
        detail: 'current={} imported={}',
        conflictPreview: {
          local: { command: 'node', apiKey: 'sk-1234567890abcdef1234567890abcdef' },
          remote: { command: 'python', token: 'ghp_1234567890abcdef1234567890abcdef1234' },
        },
        severity: 'warning',
      },
      {
        id: 'settings:theme',
        kind: 'Conflict',
        adapter: 'settings',
        description: 'settings theme diff',
        detail: 'current="dark" imported="light"',
        severity: 'warning',
      },
      {
        id: 'mcp-connector:pencil',
        kind: 'Warning',
        adapter: 'mcp',
        description: 'MCP connector requires credentials',
        severity: 'warning',
      },
    ],
  } as unknown as ImportPlan

  const out = planToConfirmItems(plan)
  assert.equal(out.length, 3)

  // 1) 结构化两方 preview 透传且脱敏，无 ancestor
  const mcp = out[0]!
  assert.deepEqual(mcp.conflict?.local, { command: 'node', apiKey: '***REDACTED***' })
  assert.deepEqual(mcp.conflict?.remote, { command: 'python', token: '***REDACTED***' })
  assert.equal(mcp.conflict?.ancestor, undefined)
  assert.equal(mcp.conflict?.diff, undefined)

  // 2) 无 conflictPreview 时回落 detail 到 diff
  const settings = out[1]!
  assert.equal(settings.conflict?.local, undefined)
  assert.equal(settings.conflict?.remote, undefined)
  assert.equal(settings.conflict?.diff, 'current="dark" imported="light"')

  // 3) Warning 项不生成 conflict
  const warn = out[2]!
  assert.equal(warn.conflict, undefined)
})

test('legacyPendingMergeVisible：只有仍走 v1 引擎的 Gist 通道展示 sync-state.pendingMerge', () => {
  assert.equal(legacyPendingMergeVisible('gist'), true, 'Gist 仍由 v1 同步，待裁决记录是活的')
  assert.equal(legacyPendingMergeVisible('git'), false, '非 Gist 已默认走 Sync v2，v1 残留不得再变成待裁决横幅')
  assert.equal(legacyPendingMergeVisible('webdav'), false)
  assert.equal(legacyPendingMergeVisible('s3'), false)
})
