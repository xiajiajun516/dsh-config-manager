/**
 * 统一「占用与删除」页纯视图模型测试（node 可测，零 DOM）。
 *
 * 覆盖批准 mockup 的核心口径：15 行、合计/未统计/遗留/账本合并、勾选与快捷只选可重建、
 * 账本与 sync 叠加去重、普通/危险确认、preview/apply 计划、部分失败与同步失败连坐、
 * 错误码与请求错误映射。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DISK_DELETE_AREA_IDS,
  SPACE_LEDGER_ROW_ID,
  buildSpaceDeleteModel,
  planSpaceDelete,
  resolveSpaceDeleteOutcome,
  spaceDeleteConfirmModel,
  spaceDeleteDismissFailure,
  spaceDeleteDoneText,
  spaceDeleteFailureReason,
  spaceDeleteQuickToggle,
  spaceDeleteRequestError,
  spaceDeleteResultNotice,
  spaceDeleteSelection,
  spaceDeleteSyncWipeReason,
  type SpaceDeleteRow,
  type SpaceDeleteSyncText,
} from './space-delete-view.ts'
import { makeUiT, type UiT } from '../i18n.ts'
import { formatBytes } from '../report.ts'
import type { DiskUsageLegacyEntry, DiskUsageReport, DiskUsageScanArea } from '../../core/disk-usage.ts'
import type { SyncV2LedgerSpaceStats } from '../../sync/v2/view-types.ts'

const DAY = 24 * 60 * 60 * 1000
const KI = 1024
const MI = 1024 ** 2
const GI = 1024 ** 3

function syncText(english: boolean): SpaceDeleteSyncText {
  const zh: Record<string, string> = {
    'ledgerSpace.title': '同步账本与祖先缓存',
    'ledgerSpace.ledgerRow': '撤销账本',
    'ledgerSpace.ledgerMeta': '{tx} 条事务 · {blobs} 个对象',
    'ledgerSpace.baseRow': '祖先缓存',
    'ledgerSpace.baseMeta': '{count} 个对象',
    'ledgerSpace.loading': '正在读取同步账本占用…',
  }
  const en: Record<string, string> = {
    'ledgerSpace.title': 'Sync ledger & ancestor cache',
    'ledgerSpace.ledgerRow': 'Undo ledger',
    'ledgerSpace.ledgerMeta': '{tx} transactions · {blobs} objects',
    'ledgerSpace.baseRow': 'Ancestor cache',
    'ledgerSpace.baseMeta': '{count} objects',
    'ledgerSpace.loading': 'Reading ledger usage…',
  }
  const map = english ? en : zh
  return (key, params = {}) => {
    const raw = map[key] ?? key
    return raw.replace(/\{(\w+)\}/g, (_m, name: string) => params[name] ?? `{${name}}`)
  }
}

function deps(english = false) {
  return { t: makeUiT(english ? 'en' : 'zh') as UiT, syncT: syncText(english), formatBytes }
}

function makeReport(
  overrides: Partial<Record<DiskUsageScanArea, Partial<DiskUsageReport['areas'][DiskUsageScanArea]>>> = {},
  legacy: readonly DiskUsageLegacyEntry[] = [legacyEntry()],
): DiskUsageReport {
  const base: DiskUsageScanArea[] = [
    'exports', 'snapshots', 'sync', 'marketCache', 'marketWork', 'tmp',
    'logs', 'bootState', 'migrationHistory', 'transactions', 'locks', 'vault',
    'rollback-points',
  ]
  const areas = {} as DiskUsageReport['areas']
  for (const id of base) {
    areas[id] = {
      sizeBytes: 0,
      fileCount: 0,
      unreadable: false,
      policy: id === 'exports' ? 'retained' : id === 'tmp' || id === 'marketCache' || id === 'marketWork' ? 'regenerable' : 'protected',
      ...(id === 'exports' ? { retentionMs: 7 * DAY, expiredBytes: 0, expiredCount: 0 } : {}),
      ...(overrides[id] ?? {}),
    } as DiskUsageReport['areas'][DiskUsageScanArea]
  }
  return {
    dataDir: 'C:/home/.dsh/dsh-config-manager',
    totalBytes: 0,
    totalFiles: 0,
    reclaimableBytes: 0,
    expiredBytes: 0,
    areas,
    legacy,
    backupRetention: { keepLast: 10, latestBackupBytes: 0, latestBackupAt: null },
  }
}

function legacyEntry(over: Partial<DiskUsageLegacyEntry> = {}): DiskUsageLegacyEntry {
  return {
    id: 'legacy-checkpoints',
    relPath: 'checkpoints',
    path: 'C:/home/.dsh/dsh-config-manager/checkpoints',
    sizeBytes: 56.9 * MI,
    fileCount: 33,
    unreadable: false,
    policy: 'protected',
    ...over,
  }
}

function ledgerStats(over: { totalBytes?: number; blocked?: boolean; tx?: number; blobs?: number; base?: number } = {}): SyncV2LedgerSpaceStats {
  const totalBytes = over.totalBytes ?? 6.4 * MI
  return {
    limits: { maxTxCount: 100, maxBytes: 256 * MI, maxAgeMs: null, minBlobAgeMs: 600_000 },
    ledger: {
      committedTxCount: over.tx ?? 4,
      uncommittedTxCount: 0,
      orphanDoneCount: 0,
      emptyCommittedTxCount: 0,
      blobCount: over.blobs ?? 132,
      recordBytes: 0,
      blobBytes: totalBytes / 2,
      tempBytes: 0,
      uncommittedBytes: 0,
      totalBytes: totalBytes / 2,
      liveBlobBytes: totalBytes / 2,
      oldestCommittedAtMs: null,
      overLimit: false,
      evictedAny: false,
      evictedTxCount: 0,
      evictedBlobCount: 0,
      lastEvictedAt: null,
    },
    baseBlobs: { count: over.base ?? 144, bytes: totalBytes / 2, sealedCount: 0, baselineOk: true, unreadableGroups: [] },
    totalBytes,
    cleanup: {
      planId: 'cleanup-plan',
      blocked: over.blocked ?? false,
      blockedReasons: over.blocked === true ? ['ledger-unreadable'] : [],
      baseBlobBlocked: false,
      evictTxCount: 0,
      removeEmptyTxCount: 0,
      removeUncommittedCount: 0,
      removeOrphanDoneCount: 0,
      removeBlobCount: 0,
      removeTmpCount: 0,
      removeBaseBlobCount: 0,
      freedBytes: 0,
      retainedBytes: 0,
      overBudget: false,
    },
  }
}

/** 批准 mockup 的样例数据（真实规模）。 */
function sampleReport(): DiskUsageReport {
  return makeReport({
    'rollback-points': { sizeBytes: 3.2 * GI, fileCount: 107188 },
    sync: { sizeBytes: 563.0 * MI, fileCount: 890 },
    snapshots: { sizeBytes: 19.0 * MI, fileCount: 18 },
    exports: { sizeBytes: 11.1 * MI, fileCount: 6 },
    logs: { sizeBytes: 8.1 * MI, fileCount: 24 },
    vault: { sizeBytes: 2.4 * MI, fileCount: 2 },
    bootState: { sizeBytes: 1.2 * MI, fileCount: 3 },
    migrationHistory: { sizeBytes: 384 * KI, fileCount: 9 },
    tmp: { sizeBytes: 88.0 * KI, fileCount: 7 },
    marketCache: { sizeBytes: 45.4 * KI, fileCount: 12 },
  })
}

function modelOf(
  report: DiskUsageReport,
  ledger: SyncV2LedgerSpaceStats | null = ledgerStats(),
  selected: readonly string[] = [],
  extra: Partial<Parameters<typeof buildSpaceDeleteModel>[0]> = {},
) {
  return buildSpaceDeleteModel({
    report,
    ledger,
    ledgerStatus: ledger === null ? 'error' : 'ready',
    selected: new Set(selected),
    deletedIds: new Set(),
    failedReasons: {},
    ...extra,
  }, deps())
}

test('SD-01 契约 area 集合恰为 13 个 disk-usage area + legacy-checkpoints', () => {
  assert.equal(DISK_DELETE_AREA_IDS.length, 14)
  assert.deepEqual([...DISK_DELETE_AREA_IDS].sort(), [
    'bootState', 'exports', 'legacy-checkpoints', 'locks', 'logs', 'marketCache',
    'marketWork', 'migrationHistory', 'rollback-points', 'snapshots', 'sync', 'tmp',
    'transactions', 'vault',
  ])
  assert.equal(SPACE_LEDGER_ROW_ID, 'ledger-space')
})

test('SD-02 15 行：按体积降序、标签 4 档、遗留与账本不计合计、合计由可读行现算', () => {
  const model = modelOf(sampleReport())
  assert.equal(model.rows.length, 15)
  assert.deepEqual(model.rows.map((r) => r.id), [
    'rollback-points', 'sync', 'legacy-checkpoints', 'snapshots', 'exports', 'logs',
    'ledger-space', 'vault', 'bootState', 'migrationHistory', 'tmp', 'marketCache',
    'transactions', 'locks', 'marketWork',
  ])

  const byId = new Map(model.rows.map((r) => [r.id, r]))
  assert.equal(byId.get('rollback-points')?.tagLabel, '不可恢复')
  assert.equal(byId.get('rollback-points')?.tagKind, 'error')
  assert.equal(byId.get('logs')?.tagLabel, '运行态')
  assert.equal(byId.get('logs')?.tagKind, 'neutral')
  assert.equal(byId.get('tmp')?.tagLabel, '可重建')
  assert.equal(byId.get('tmp')?.tagKind, 'ok')
  assert.equal(byId.get('legacy-checkpoints')?.tagLabel, '遗留 · 不计入合计')
  assert.equal(byId.get('legacy-checkpoints')?.tagKind, 'warn')
  assert.equal(byId.get('legacy-checkpoints')?.notInHeaderTotal, true)
  assert.equal(byId.get('legacy-checkpoints')?.label, '遗留数据 · checkpoints')
  assert.match(byId.get('legacy-checkpoints')?.meta ?? '', /旧检查点库目录/)
  assert.equal(byId.get('ledger-space')?.tagLabel, '不可恢复')
  assert.equal(byId.get('ledger-space')?.notInHeaderTotal, true)
  assert.equal(byId.get('ledger-space')?.subsetOf, 'sync')
  assert.equal(byId.get('ledger-space')?.label, '同步账本与祖先缓存')
  assert.equal(
    byId.get('ledger-space')?.meta,
    '撤销账本 4 条事务 · 132 个对象；祖先缓存 144 个对象（已含在同步数据内）',
  )

  // 合计 = 13 个 disk area 的可读体积（不含 legacy/ledger）。
  const expectedBytes = (3.2 * GI) + (563.0 * MI) + (19.0 * MI) + (11.1 * MI) + (8.1 * MI)
    + (2.4 * MI) + (1.2 * MI) + (384 * KI) + (88.0 * KI) + (45.4 * KI)
  const expectedFiles = 107188 + 890 + 18 + 6 + 24 + 2 + 3 + 9 + 7 + 12
  assert.equal(model.summary.totalBytes, expectedBytes)
  assert.equal(model.summary.totalFiles, expectedFiles)
  assert.equal(model.summary.totalText, formatBytes(expectedBytes))
  assert.equal(model.summary.filesText, `${expectedFiles} 个文件`)

  // 0 B 行禁用并说明「0 个文件 · 无可删除数据」。
  const transactions = byId.get('transactions')
  assert.equal(transactions?.disabled, true)
  assert.equal(transactions?.sizeText, '0 B')
  assert.match(transactions?.meta ?? '', /0 个文件 · 无可删除数据/)
})

test('SD-03 未统计行：禁用、显示「未统计」、不计合计与文件数、不阻塞其它行；账本不可用独立降级', () => {
  const report = sampleReport()
  report.areas.logs = { ...report.areas.logs, unreadable: true }
  const model = modelOf(report)
  const logs = model.rows.find((r) => r.id === 'logs')
  assert.equal(logs?.unreadable, true)
  assert.equal(logs?.disabled, true)
  assert.equal(logs?.sizeText, '未统计')
  assert.equal(logs?.bytes, 0)
  assert.match(logs?.meta ?? '', /目录读不到，暂未统计，无法勾选/)
  assert.equal(model.unreadableRows.length, 1)
  assert.equal(model.summary.totalFiles, 107188 + 890 + 18 + 6 + 2 + 3 + 9 + 7 + 12)
  assert.equal(model.rows.find((r) => r.id === 'exports')?.disabled, false)

  const ledgerDown = modelOf(sampleReport(), null)
  const ledgerRow = ledgerDown.rows.find((r) => r.id === 'ledger-space')
  assert.equal(ledgerRow?.unavailable, true)
  assert.equal(ledgerRow?.unreadable, false)
  assert.equal(ledgerRow?.disabled, true)
  assert.equal(ledgerRow?.sizeText, '未统计')
  assert.equal(ledgerDown.unreadableRows.length, 0)
  assert.equal(ledgerDown.rows.find((r) => r.id === 'tmp')?.disabled, false)
  assert.equal(ledgerDown.summary.totalBytes, modelOf(sampleReport()).summary.totalBytes)

  const blocked = modelOf(sampleReport(), ledgerStats({ blocked: true }))
  const blockedRow = blocked.rows.find((r) => r.id === 'ledger-space')
  assert.equal(blockedRow?.unavailable, true)
  assert.equal(blockedRow?.disabled, true)
  assert.equal(blockedRow?.sizeText, '未统计')
  assert.match(blockedRow?.meta ?? '', /读不出账本或基线/)

  const loading = buildSpaceDeleteModel({
    report: sampleReport(),
    ledger: null,
    ledgerStatus: 'loading',
    selected: new Set(),
    deletedIds: new Set(),
    failedReasons: {},
  }, deps())
  const loadingRow = loading.rows.find((r) => r.id === 'ledger-space')
  assert.equal(loadingRow?.loading, true)
  assert.equal(loadingRow?.disabled, true)
  assert.match(loadingRow?.meta ?? '', /正在读取同步账本占用/)
})

test('SD-04 已删除/失败行：成功项变 0 B 已删除并禁用；失败项保留原字节并带行内原因', () => {
  const model = buildSpaceDeleteModel({
    report: sampleReport(),
    ledger: ledgerStats(),
    ledgerStatus: 'ready',
    selected: new Set(['tmp', 'exports', 'sync']),
    deletedIds: new Set(['tmp', 'exports']),
    failedReasons: { sync: '有同步任务正在运行，稍后重试' },
  }, deps())
  const tmp = model.rows.find((r) => r.id === 'tmp')
  assert.equal(tmp?.deleted, true)
  assert.equal(tmp?.disabled, true)
  assert.equal(tmp?.sizeText, '0 B')
  assert.match(tmp?.meta ?? '', /已删除（可重新生成）/)
  const exports = model.rows.find((r) => r.id === 'exports')
  assert.equal(exports?.deleted, true)
  assert.match(exports?.meta ?? '', /已删除$/)
  assert.equal(exports?.meta.includes('可重新生成'), false)
  const sync = model.rows.find((r) => r.id === 'sync')
  assert.equal(sync?.disabled, false)
  assert.equal(sync?.selected, true)
  assert.equal(sync?.error, '未删除：有同步任务正在运行，稍后重试')
  assert.equal(sync?.sizeText, formatBytes(563.0 * MI))
})

test('SD-05 空态：全部 0 B 且无不可读时 empty=true、所有行禁用', () => {
  const empty = modelOf(makeReport({}, []), ledgerStats({ totalBytes: 0, tx: 0, blobs: 0, base: 0 }))
  assert.equal(empty.empty, true)
  assert.equal(empty.rows.length, 15)
  assert.ok(empty.rows.every((r) => r.disabled))
  assert.equal(empty.summary.totalBytes, 0)
  assert.equal(empty.summary.totalFiles, 0)
  assert.equal(empty.summary.totalText, '0 B')
  assert.equal(empty.summary.filesText, '0 个文件')
  const emptyLedger = empty.rows.find((r) => r.id === 'ledger-space')
  assert.equal(emptyLedger?.disabled, true)
  assert.equal(emptyLedger?.bytes, 0)
  assert.equal(
    emptyLedger?.meta,
    '撤销账本 0 条事务 · 0 个对象；祖先缓存 0 个对象（已含在同步数据内） · 无可删除数据',
  )
})

test('SD-06 勾选合计：sync 与账本同选只计一次；风险项标危险；快捷只选可重建', () => {
  const baseRows = modelOf(sampleReport()).rows
  assert.deepEqual(spaceDeleteSelection(baseRows), { count: 0, bytes: 0, dangerous: false, selectedIds: [] })

  const cacheOnly = modelOf(sampleReport(), ledgerStats(), ['tmp', 'marketCache'])
  const selCache = spaceDeleteSelection(cacheOnly.rows)
  assert.equal(selCache.count, 2)
  assert.equal(selCache.bytes, 88.0 * KI + 45.4 * KI)
  assert.equal(selCache.dangerous, false)

  const overlap = modelOf(sampleReport(), ledgerStats(), ['sync', 'ledger-space', 'tmp'])
  const selOverlap = spaceDeleteSelection(overlap.rows)
  assert.equal(selOverlap.count, 3)
  assert.equal(selOverlap.bytes, 563.0 * MI + 88.0 * KI)
  assert.equal(selOverlap.dangerous, true)

  // 零字节/未统计不可选：即使传入 selected 也不算选中。
  const blocked = modelOf(sampleReport(), ledgerStats(), ['transactions'])
  assert.equal(spaceDeleteSelection(blocked.rows).count, 0)

  const quick = spaceDeleteQuickToggle(baseRows)
  assert.deepEqual(quick.selectableIds, ['tmp', 'marketCache']) // marketWork 0 B 不可勾
  assert.equal(quick.allSelected, false)
  assert.equal(quick.disabled, false)

  const allRebuild = modelOf(sampleReport(), ledgerStats(), ['tmp', 'marketCache'])
  assert.equal(spaceDeleteQuickToggle(allRebuild.rows).allSelected, true)

  const emptyRows = modelOf(makeReport({}, []), ledgerStats({ totalBytes: 0 })).rows
  assert.equal(spaceDeleteQuickToggle(emptyRows).disabled, true)
})

test('SD-07 确认弹窗：仅可重建走普通确认；含不可恢复/运行态/遗留走危险确认并必勾知晓；合计取 preview totalBytes', () => {
  const normalRows = modelOf(sampleReport(), ledgerStats(), ['tmp', 'marketCache']).rows
  const normal = spaceDeleteConfirmModel(normalRows, 88.0 * KI + 45.4 * KI, deps())
  assert.ok(normal !== null)
  assert.equal(normal.kind, 'normal')
  assert.equal(normal.title, '清理可重建缓存？')
  assert.match(normal.intro, /随时重新生成/)
  assert.equal(normal.items.length, 2)
  assert.deepEqual(normal.items.map((i) => i.name), ['临时暂存', '市场缓存'])
  assert.equal(normal.items.every((i) => i.noteKind === 'ok'), true)
  assert.equal(normal.summary, '共 2 项 · 预计释放 133.4 KB')
  assert.equal(normal.ackRequired, false)
  assert.equal(normal.ackLabel, null)
  assert.equal(normal.confirmLabel, '确认清理')
  assert.equal(normal.cancelLabel, '取消')

  const dangerRows = modelOf(sampleReport(), ledgerStats(), ['rollback-points', 'sync', 'snapshots', 'exports']).rows
  const previewTotal = (3.2 * GI) + (563.0 * MI) + (19.0 * MI) + (11.1 * MI)
  const danger = spaceDeleteConfirmModel(dangerRows, previewTotal, deps())
  assert.ok(danger !== null)
  assert.equal(danger.kind, 'danger')
  assert.equal(danger.title, '确认删除所选数据？')
  assert.equal(danger.intro, `将永久删除以下 4 项，共约 ${formatBytes(previewTotal)}。请确认每一项的后果：`)
  assert.equal(danger.items.length, 4)
  assert.equal(danger.summary, null)
  assert.equal(danger.ackRequired, true)
  assert.equal(danger.ackLabel, '我已知晓，删除后不可恢复')
  assert.equal(danger.confirmLabel, '永久删除所选')
  assert.equal(danger.cancelLabel, '取消')
  assert.ok(danger.items.some((i) => /checkpoints|回滚点/.test(i.note)))

  // 运行态同样危险
  const runtime = spaceDeleteConfirmModel(modelOf(sampleReport(), ledgerStats(), ['logs']).rows, 8.1 * MI, deps())
  assert.equal(runtime?.kind, 'danger')

  // 同选 sync + 账本：逐项列出但合计取 preview（只计一次）
  const overlapRows = modelOf(sampleReport(), ledgerStats(), ['sync', 'ledger-space']).rows
  const overlap = spaceDeleteConfirmModel(overlapRows, 563.0 * MI, deps())
  assert.equal(overlap?.items.length, 2)
  assert.equal(overlap?.intro, `将永久删除以下 2 项，共约 ${formatBytes(563.0 * MI)}。请确认每一项的后果：`)
  assert.equal(overlap?.totalBytes, 563.0 * MI)

  assert.equal(spaceDeleteConfirmModel(modelOf(sampleReport()).rows, 0, deps()), null)
})

test('SD-08 执行计划：仅勾账本走 wipe-preview；勾 sync 时只走磁盘 preview（跳过账本 wipe）', () => {
  assert.deepEqual(planSpaceDelete(['tmp', 'sync', 'ledger-space']), {
    diskAreas: ['sync', 'tmp'],
    ledgerSelected: true,
    runLedgerWipe: false,
    previewDisk: true,
    previewLedger: false,
  })
  assert.deepEqual(planSpaceDelete(['ledger-space']), {
    diskAreas: [],
    ledgerSelected: true,
    runLedgerWipe: true,
    previewDisk: false,
    previewLedger: true,
  })
  assert.deepEqual(planSpaceDelete(['exports', 'legacy-checkpoints', 'ledger-space']), {
    diskAreas: ['exports', 'legacy-checkpoints'],
    ledgerSelected: true,
    runLedgerWipe: true,
    previewDisk: true,
    previewLedger: true,
  })
  assert.deepEqual(planSpaceDelete([]), {
    diskAreas: [],
    ledgerSelected: false,
    runLedgerWipe: false,
    previewDisk: false,
    previewLedger: false,
  })
})

test('SD-09 结果汇总：部分失败保留失败项、成功项不回滚；sync 失败时账本行不得成功', () => {
  const d = deps()
  const partial = resolveSpaceDeleteOutcome({
    selectedIds: ['tmp', 'exports', 'sync'],
    diskItems: [
      { id: 'tmp', status: 'deleted', freedBytes: 88.0 * KI },
      { id: 'exports', status: 'deleted', freedBytes: 11.1 * MI },
      { id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'operation-running' },
    ],
    diskFreedBytes: 88.0 * KI + 11.1 * MI,
    ledgerWipe: null,
  }, d)
  assert.deepEqual(partial.deletedIds, ['tmp', 'exports'])
  assert.deepEqual(partial.failedIds, ['sync'])
  assert.equal(partial.deletedCount, 2)
  assert.equal(partial.failedCount, 1)
  assert.equal(partial.freedBytes, 88.0 * KI + 11.1 * MI)
  assert.equal(partial.failureReasons.sync, '有同步任务正在运行，稍后重试')
  const notice = spaceDeleteResultNotice(partial, d)
  assert.equal(
    notice?.text,
    `已删除 2 项（释放 ${formatBytes(88.0 * KI + 11.1 * MI)}）；1 项未删除：有同步任务正在运行，稍后重试。未删除项已保留勾选。`,
  )
  assert.equal(spaceDeleteDoneText(partial, d), `已删除 2 项，释放 ${formatBytes(88.0 * KI + 11.1 * MI)}`)

  // 同时勾 sync + 账本：sync 失败 → 两行都失败，账本不得显示成功。
  const overlapFail = resolveSpaceDeleteOutcome({
    selectedIds: ['sync', 'ledger-space'],
    diskItems: [{ id: 'sync', status: 'failed', freedBytes: 0, errorCode: 'operation-running' }],
    diskFreedBytes: 0,
    ledgerWipe: null,
  }, d)
  assert.deepEqual(overlapFail.deletedIds, [])
  assert.deepEqual(overlapFail.failedIds, ['sync', 'ledger-space'])
  assert.equal(overlapFail.failureReasons['ledger-space'], '同步数据未删除，账本与祖先缓存未动')
  assert.match(spaceDeleteResultNotice(overlapFail, d)?.text ?? '', /^未能删除以下 2 项：/)

  // 同选 sync + 账本且 sync 成功 → 两行都算成功，但释放只算磁盘那次（不重复）。
  const overlapOk = resolveSpaceDeleteOutcome({
    selectedIds: ['sync', 'ledger-space'],
    diskItems: [{ id: 'sync', status: 'deleted', freedBytes: 563.0 * MI }],
    diskFreedBytes: 563.0 * MI,
    ledgerWipe: null,
  }, d)
  assert.deepEqual(overlapOk.deletedIds, ['sync', 'ledger-space'])
  assert.equal(overlapOk.freedBytes, 563.0 * MI)
  assert.equal(spaceDeleteResultNotice(overlapOk, d), null)

  // 仅删账本：freedBytes 取 wipe 回执。
  const ledgerOnly = resolveSpaceDeleteOutcome({
    selectedIds: ['ledger-space'],
    diskItems: null,
    ledgerWipe: { status: 'deleted', freedBytes: 6.4 * MI },
  }, d)
  assert.deepEqual(ledgerOnly.deletedIds, ['ledger-space'])
  assert.equal(ledgerOnly.freedBytes, 6.4 * MI)

  const ledgerFail = resolveSpaceDeleteOutcome({
    selectedIds: ['ledger-space'],
    diskItems: null,
    ledgerWipe: { status: 'failed', reason: '当前状态不允许清理，请稍后重试' },
  }, d)
  assert.deepEqual(ledgerFail.failedIds, ['ledger-space'])
  assert.equal(ledgerFail.failureReasons['ledger-space'], '当前状态不允许清理，请稍后重试')

  // 缺失的逐项结果按失败处理，不伪造成功。
  const missing = resolveSpaceDeleteOutcome({
    selectedIds: ['tmp'],
    diskItems: [],
    diskFreedBytes: 0,
    ledgerWipe: null,
  }, d)
  assert.deepEqual(missing.failedIds, ['tmp'])
  assert.equal(missing.failureReasons.tmp, '删除失败，请稍后重试')
})

test('SD-10 errorCode 与整请求错误映射：已知码/未知码/409 plan-changed/423/同步不可用', () => {
  const d = { ...deps(), redact: (s: string) => s.replace(/sk-\w+/g, '***REDACTED***') }
  assert.equal(spaceDeleteFailureReason('operation-running', d), '有同步任务正在运行，稍后重试')
  assert.equal(spaceDeleteFailureReason('locked', d), '环境锁正被占用，稍后重试')
  assert.equal(spaceDeleteFailureReason('unsafe-target', d), '目标路径不安全，未删除')
  assert.equal(spaceDeleteFailureReason('write-failed', d), '写入失败，请稍后重试')
  assert.equal(spaceDeleteFailureReason(undefined, d), '删除失败，请稍后重试')
  assert.equal(spaceDeleteFailureReason('weird-code', d), '删除失败（weird-code）')
  assert.equal(spaceDeleteFailureReason('sk-secret', d), '删除失败（***REDACTED***）')

  assert.equal(spaceDeleteRequestError({ status: 409, message: 'plan-changed' }, d), '磁盘内容已变化，请重新核对')
  assert.equal(spaceDeleteRequestError({ status: 423, message: 'mutation-locked' }, d), '有写入操作正在运行，请稍后重试')
  assert.equal(
    spaceDeleteRequestError(new Error('boom sk-abc'), d),
    '操作失败：boom ***REDACTED***',
  )
  assert.equal(spaceDeleteRequestError({}, d), '操作失败：未知错误')

  assert.equal(
    spaceDeleteSyncWipeReason({ available: false, reason: 'invalid-request', detail: 'plan-changed' }, d),
    '磁盘内容已变化，请重新核对',
  )
  assert.equal(
    spaceDeleteSyncWipeReason({ available: false, reason: 'state-unreadable', detail: 'cleanup-blocked' }, d),
    '当前状态不允许清理，请稍后重试',
  )
  assert.equal(
    spaceDeleteSyncWipeReason({ available: false, reason: 'state-unreadable', detail: 'boom' }, d),
    '同步账本清理失败：boom',
  )
})

test('SD-12 环境锁 locks 是唯一不可删例外：有字节也禁用并标明原因，选择/确认/计划/结果都排除', () => {
  const report = sampleReport()
  report.areas.locks = { ...report.areas.locks, sizeBytes: 182, fileCount: 3 }
  const base = modelOf(sampleReport())
  const model = modelOf(report, ledgerStats(), ['locks', 'tmp'])
  const locks = model.rows.find((row) => row.id === 'locks')
  assert.equal(locks?.disabled, true, 'locks 即使有占用也必须禁用')
  assert.equal(locks?.undeletable, true, 'locks 必须标记为不可删例外')
  assert.equal(locks?.disabledReason, '运行中保护锁，不能删除')
  assert.match(locks?.meta ?? '', /^运行中保护锁，不能删除 · 跨进程写保护锁 · 3 个文件/, '可见原因必须出现在行内且不易被截断')
  assert.equal(locks?.selected, false, 'selection 里即使带 locks 也不能显示选中')
  assert.equal(locks?.sizeText, '182 B', '禁用仍显示真实占用')
  assert.equal(model.summary.totalBytes, base.summary.totalBytes + 182, 'locks 仍计入占用合计（只是不可删）')

  const selected = spaceDeleteSelection(model.rows)
  assert.equal(selected.count, 1, '勾选合计不得包含 locks')
  assert.deepEqual(selected.selectedIds, ['tmp'])
  assert.equal(selected.bytes, 88 * KI)
  assert.equal(selected.dangerous, false)

  const onlyLock = modelOf(report, ledgerStats(), ['locks'])
  assert.equal(spaceDeleteSelection(onlyLock.rows).count, 0, '只传 locks 时不产生选择')
  assert.equal(spaceDeleteQuickToggle(model.rows).selectableIds.includes('locks'), false, '快捷选择不含 locks')

  assert.deepEqual(planSpaceDelete(['locks']), {
    diskAreas: [],
    ledgerSelected: false,
    runLedgerWipe: false,
    previewDisk: false,
    previewLedger: false,
  }, '只勾 locks 不得产生任何 preview/apply 计划')
  assert.deepEqual(planSpaceDelete(['locks', 'tmp', 'sync', 'ledger-space']), {
    diskAreas: ['sync', 'tmp'],
    ledgerSelected: true,
    runLedgerWipe: false,
    previewDisk: true,
    previewLedger: false,
  }, 'locks 不得混入磁盘 areas（其余行照常）')
  assert.deepEqual(planSpaceDelete(['locks', 'ledger-space']), {
    diskAreas: [],
    ledgerSelected: true,
    runLedgerWipe: true,
    previewDisk: false,
    previewLedger: true,
  }, 'locks 与账本同传时只产生账本 wipe（不含 locks）')

  const confirm = spaceDeleteConfirmModel(model.rows, 88 * KI, deps())
  assert.ok(confirm !== null)
  assert.equal(confirm.kind, 'normal')
  assert.equal(confirm.count, 1, '确认框不得把 locks 算作一项')
  assert.deepEqual(confirm.items.map((item) => item.id), ['tmp'])
  assert.equal(spaceDeleteConfirmModel(onlyLock.rows, 182, deps()), null, '只选 locks 时不得弹确认框')

  const outcome = resolveSpaceDeleteOutcome({
    selectedIds: ['locks'],
    diskItems: null,
    diskFreedBytes: 0,
    ledgerWipe: null,
  }, deps())
  assert.deepEqual(outcome.deletedIds, [], 'locks 绝不能被报告成已删除')
  assert.deepEqual(outcome.failedIds, [], 'locks 不得进入请求结果映射')
  assert.equal(outcome.failedCount, 0)

  const zeroModel = modelOf(sampleReport())
  const zeroLocks = zeroModel.rows.find((row) => row.id === 'locks')
  assert.equal(zeroLocks?.disabled, true)
  assert.equal(zeroLocks?.undeletable, true)
  assert.match(zeroLocks?.meta ?? '', /^运行中保护锁，不能删除/, '0 B 时同样标明不可删原因')
})

test('SD-11 英文界面全走 en 字典，不回落中文', () => {
  const report = sampleReport()
  const model = buildSpaceDeleteModel({
    report,
    ledger: ledgerStats(),
    ledgerStatus: 'ready',
    selected: new Set(['tmp']),
    deletedIds: new Set(),
    failedReasons: { tmp: 'boom' },
  }, deps(true))
  for (const row of model.rows) {
    for (const text of [row.label, row.meta, row.tagLabel, row.consequence, row.error ?? '']) {
      assert.equal(/[\u4e00-\u9fff]/.test(text), false, `英文界面出现中文：${row.id} → ${text}`)
    }
  }
  const confirm = spaceDeleteConfirmModel(model.rows, 88 * KI, deps(true))
  assert.ok(confirm !== null)
  for (const text of [confirm.title, confirm.intro, confirm.confirmLabel, confirm.cancelLabel, ...confirm.items.map((i) => i.note)]) {
    assert.equal(/[\u4e00-\u9fff]/.test(text), false, `英文确认弹窗出现中文：${text}`)
  }
  assert.equal(/[\u4e00-\u9fff]/.test(model.summary.filesText), false)
  const emptyEn = buildSpaceDeleteModel({
    report: makeReport({}, []),
    ledger: ledgerStats({ totalBytes: 0, tx: 0, blobs: 0, base: 0 }),
    ledgerStatus: 'ready',
    selected: new Set(),
    deletedIds: new Set(),
    failedReasons: {},
  }, deps(true))
  const emptyLedgerEn = emptyEn.rows.find((row) => row.id === 'ledger-space')
  assert.match(emptyLedgerEn?.meta ?? '', /Nothing to delete$/)
  assert.equal(/[\u4e00-\u9fff]/.test(emptyLedgerEn?.meta ?? ''), false, '英文 0 B 账本行不得回落中文')
  const rows = modelOf(report).rows as SpaceDeleteRow[]
  assert.ok(rows.length > 0)
})

test('SD-13 取消勾选失败行：移除该行原因并按剩余失败项重算 warn 横幅，不产生残留文案', () => {
  const d = deps()
  const reasons = { exports: '有同步任务正在运行，稍后重试', sync: '环境锁正被占用，稍后重试' }
  const one = spaceDeleteDismissFailure(reasons, 'exports', { deletedCount: 2, freedBytes: 11.1 * MI }, d)
  assert.deepEqual(Object.keys(one.failureReasons), ['sync'])
  assert.equal(one.failureReasons.sync, '环境锁正被占用，稍后重试')
  assert.equal(one.notice?.kind, 'warn')
  assert.equal(
    one.notice?.text,
    `已删除 2 项（释放 ${formatBytes(11.1 * MI)}）；1 项未删除：环境锁正被占用，稍后重试。未删除项已保留勾选。`,
  )
  assert.equal(Object.keys(reasons).length, 2, '输入对象不得被修改')

  const last = spaceDeleteDismissFailure(one.failureReasons, 'sync', { deletedCount: 2, freedBytes: 11.1 * MI }, d)
  assert.deepEqual(last.failureReasons, {})
  assert.equal(last.notice, null, '没有剩余失败项时必须清掉 warn 横幅')

  const noSummary = spaceDeleteDismissFailure(
    { tmp: '删除失败，请稍后重试', exports: '删除失败，请稍后重试' },
    'tmp',
    null,
    d,
  )
  assert.equal(noSummary.notice?.text, '未能删除以下 1 项：删除失败，请稍后重试。未删除项已保留勾选。')

  const untouched = spaceDeleteDismissFailure(one.failureReasons, 'exports', null, d)
  assert.deepEqual(untouched.failureReasons, one.failureReasons)
  assert.equal(untouched.notice?.text, '未能删除以下 1 项：环境锁正被占用，稍后重试。未删除项已保留勾选。')
})
