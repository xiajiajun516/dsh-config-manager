/**
 * 环境 › 空间：统一「占用与删除」页的纯视图模型（零 React / 零 DOM，node 可测）。
 *
 * 口径来自已批准的 `.tmp/unified-space-mockups/`（2026-12-21）：
 *  - 15 行 = 13 个 disk-usage area + 遗留 checkpoints + 合并的「同步账本与祖先缓存」行；
 *  - 顶部合计不计遗留与账本；未统计/0 B 行禁用；未统计不计合计；
 *  - 勾选现算底栏释放量，同时勾 `sync` 与账本行时只计 `sync` 一次；
 *  - 确认弹窗按「仅可重建 / 含不可恢复或运行态」分普通 / 危险，危险确认必勾知晓；
 *  - preview/apply 计划与结果汇总（部分失败保留失败项；sync 失败时账本行不得成功）。
 *
 * 这里只做判定与文案键选择；网络、Toast、Dialog 状态由 React 壳装配。
 */
import type { UiTextKey, UiT } from '../i18n.ts'
import type { DiskUsageLegacyEntry, DiskUsageReport, DiskUsageScanArea } from '../../core/disk-usage.ts'
import type { SyncV2LedgerSpaceStats } from '../../sync/v2/view-types.ts'
import { ledgerSpaceViewOf } from '../sync-v2/ledger-space-view.ts'

/** 宿主磁盘删除契约的 area 集合（与后端 `/disk-usage/delete` 白名单逐字一致）。 */
export const DISK_DELETE_AREA_IDS = [
  'exports',
  'snapshots',
  'sync',
  'marketCache',
  'marketWork',
  'tmp',
  'logs',
  'bootState',
  'migrationHistory',
  'transactions',
  'locks',
  'vault',
  'rollback-points',
  'legacy-checkpoints',
] as const

export type DiskDeleteAreaId = (typeof DISK_DELETE_AREA_IDS)[number]

/* ------------------------------------------------------------ 宿主接口契约 */

export interface DiskDeletePreviewItem {
  id: DiskDeleteAreaId
  bytes: number
  fileCount: number
}

/** `POST /disk-usage/delete { action: 'preview', areas }`（只读，零写入）。 */
export interface DiskDeletePreviewResponse {
  ok: true
  planId: string
  totalBytes: number
  items: DiskDeletePreviewItem[]
}

export interface DiskDeleteApplyItem {
  id: DiskDeleteAreaId
  status: 'deleted' | 'failed'
  freedBytes: number
  errorCode?: string
}

/** `POST /disk-usage/delete { action: 'apply', planId }`。 */
export interface DiskDeleteApplyResponse {
  ok: true
  freedBytes: number
  items: DiskDeleteApplyItem[]
  /** 删除后的 fresh 扫描（逐项成功项为 0 B；失败项保持原值） */
  report: DiskUsageReport
}

/** `POST /sync/v2/ledger { action: 'wipe-preview' }` 的 `data`。 */
export interface SyncLedgerWipePreview {
  planId: string
  totalBytes: number
}

/** `POST /sync/v2/ledger { action: 'wipe-apply', planId }` 的 `data`。 */
export interface SyncLedgerWipeApplyResult {
  freedBytes: number
}

export const SPACE_LEDGER_ROW_ID = 'ledger-space' as const
export type SpaceDeleteRowId = DiskDeleteAreaId | typeof SPACE_LEDGER_ROW_ID
export type SpaceDeleteRisk = 'irreversible' | 'runtime' | 'rebuild' | 'legacy'
export type SpaceDeleteTagKind = 'error' | 'neutral' | 'ok' | 'warn'

/** 账本行复用的同步命名空间文案键（注入，避免 UI 层依赖 client 字典）。 */
export type SpaceDeleteSyncText = (
  key: 'ledgerSpace.title' | 'ledgerSpace.ledgerRow' | 'ledgerSpace.ledgerMeta' | 'ledgerSpace.baseRow' | 'ledgerSpace.baseMeta' | 'ledgerSpace.loading',
  params?: Record<string, string>,
) => string

export interface SpaceDeleteViewDeps {
  t: UiT
  /** 同步命名空间翻译器（可选：老宿主未注入时账本行按不可用降级） */
  syncT?: SpaceDeleteSyncText
  formatBytes: (bytes: number) => string
  /** 未知错误码/错误文本出口脱敏（缺省原样，仅供纯函数单测注入） */
  redact?: (text: string) => string
}

export interface SpaceDeleteRow {
  id: SpaceDeleteRowId
  label: string
  meta: string
  sizeText: string
  /** 生效字节数（已删除 / 未统计 / 不可用一律为 0） */
  bytes: number
  fileCount: number
  tagLabel: string
  tagKind: SpaceDeleteTagKind
  risk: SpaceDeleteRisk
  notInHeaderTotal: boolean
  subsetOf?: 'sync'
  /** 数据层禁用（0 B / 未统计 / 不可用 / 已删除 / 读取中） */
  disabled: boolean
  unreadable: boolean
  unavailable: boolean
  loading: boolean
  deleted: boolean
  /** 唯一的不可删例外（当前仅环境锁 `locks`）：显示、计入占用，但永远不可勾选/删除。 */
  undeletable: boolean
  /** 行内可见的不可删原因（`undeletable` 为真时非空） */
  disabledReason: string | null
  error: string | null
  consequence: string
  selected: boolean
}

export interface SpaceDeleteModel {
  rows: SpaceDeleteRow[]
  summary: {
    totalBytes: number
    totalFiles: number
    totalText: string
    filesText: string
    anyUnreadable: boolean
  }
  unreadableRows: SpaceDeleteRow[]
  empty: boolean
}

export interface SpaceDeleteModelInput {
  report: DiskUsageReport | null
  ledger: SyncV2LedgerSpaceStats | null
  ledgerStatus: 'loading' | 'ready' | 'error'
  selected: ReadonlySet<string>
  deletedIds: ReadonlySet<string>
  failedReasons: Readonly<Record<string, string>>
}

interface RowDef {
  id: SpaceDeleteRowId
  labelKey?: UiTextKey
  descKey: UiTextKey
  consequenceKey: UiTextKey
  risk: SpaceDeleteRisk
  notInHeaderTotal: boolean
  subsetOf?: 'sync'
  undeletable?: boolean
  undeletableReasonKey?: UiTextKey
  tagLabelKey: UiTextKey
  tagKind: SpaceDeleteTagKind
}

const TAG_KEYS: Record<SpaceDeleteRisk, { label: UiTextKey; kind: SpaceDeleteTagKind }> = {
  irreversible: { label: 'spaceDelete.tag.irreversible', kind: 'error' },
  runtime: { label: 'spaceDelete.tag.runtime', kind: 'neutral' },
  rebuild: { label: 'spaceDelete.tag.rebuild', kind: 'ok' },
  legacy: { label: 'spaceDelete.tag.legacy', kind: 'warn' },
}

function def(
  id: SpaceDeleteRowId,
  descKey: UiTextKey,
  consequenceKey: UiTextKey,
  risk: SpaceDeleteRisk,
  extra: {
    labelKey?: UiTextKey
    notInHeaderTotal?: boolean
    subsetOf?: 'sync'
    undeletable?: boolean
    undeletableReasonKey?: UiTextKey
  } = {},
): RowDef {
  const tag = TAG_KEYS[risk]
  return {
    id,
    descKey,
    consequenceKey,
    risk,
    notInHeaderTotal: extra.notInHeaderTotal ?? false,
    ...(extra.labelKey !== undefined ? { labelKey: extra.labelKey } : {}),
    ...(extra.subsetOf !== undefined ? { subsetOf: extra.subsetOf } : {}),
    ...(extra.undeletable === true ? { undeletable: true } : {}),
    ...(extra.undeletableReasonKey !== undefined ? { undeletableReasonKey: extra.undeletableReasonKey } : {}),
    tagLabelKey: tag.label,
    tagKind: tag.kind,
  }
}

/** 行定义顺序：与批准 mockup 的 15 行一致（数值相同/为零时的稳定次序）。 */
const ROW_DEFS: readonly RowDef[] = [
  def('rollback-points', 'spaceDelete.desc.rollbackPoints', 'spaceDelete.consequence.rollbackPoints', 'irreversible', { labelKey: 'diskUsage.area.rollbackPoints' }),
  def('sync', 'diskUsage.area.syncDesc', 'spaceDelete.consequence.sync', 'irreversible', { labelKey: 'diskUsage.area.sync' }),
  def('legacy-checkpoints', 'spaceDelete.desc.legacy', 'spaceDelete.consequence.legacy', 'legacy', { labelKey: 'spaceDelete.row.legacy', notInHeaderTotal: true }),
  def('snapshots', 'diskUsage.area.snapshotsDesc', 'spaceDelete.consequence.snapshots', 'irreversible', { labelKey: 'diskUsage.area.snapshots' }),
  def('exports', 'spaceDelete.desc.exports', 'spaceDelete.consequence.exports', 'irreversible', { labelKey: 'diskUsage.area.exports' }),
  def('logs', 'diskUsage.area.logsDesc', 'spaceDelete.consequence.logs', 'runtime', { labelKey: 'diskUsage.area.logs' }),
  def('ledger-space', 'spaceDelete.ledgerTitle', 'spaceDelete.consequence.ledger', 'irreversible', { notInHeaderTotal: true, subsetOf: 'sync' }),
  def('vault', 'spaceDelete.desc.vault', 'spaceDelete.consequence.vault', 'irreversible', { labelKey: 'diskUsage.area.vault' }),
  def('bootState', 'diskUsage.area.bootStateDesc', 'spaceDelete.consequence.bootState', 'runtime', { labelKey: 'diskUsage.area.bootState' }),
  def('migrationHistory', 'diskUsage.area.migrationHistoryDesc', 'spaceDelete.consequence.migrationHistory', 'runtime', { labelKey: 'diskUsage.area.migrationHistory' }),
  def('tmp', 'diskUsage.area.tmpDesc', 'spaceDelete.consequence.tmp', 'rebuild', { labelKey: 'diskUsage.area.tmp' }),
  def('marketCache', 'diskUsage.area.marketCacheDesc', 'spaceDelete.consequence.marketCache', 'rebuild', { labelKey: 'diskUsage.area.marketCache' }),
  def('transactions', 'diskUsage.area.transactionsDesc', 'spaceDelete.consequence.transactions', 'runtime', { labelKey: 'diskUsage.area.transactions' }),
  def('locks', 'diskUsage.area.locksDesc', 'spaceDelete.consequence.locks', 'runtime', {
    labelKey: 'diskUsage.area.locks',
    undeletable: true,
    undeletableReasonKey: 'spaceDelete.meta.locksUndeletable',
  }),
  def('marketWork', 'diskUsage.area.marketWorkDesc', 'spaceDelete.consequence.marketWork', 'rebuild', { labelKey: 'diskUsage.area.marketWork' }),
]

function legacyOf(report: DiskUsageReport): DiskUsageLegacyEntry | undefined {
  return (report.legacy ?? []).find((entry) => entry.id === 'legacy-checkpoints') ?? (report.legacy ?? [])[0]
}

function diskAreaOf(report: DiskUsageReport, id: DiskUsageScanArea): { sizeBytes: number; fileCount: number; unreadable: boolean } {
  const entry = report.areas[id]
  if (entry === undefined) return { sizeBytes: 0, fileCount: 0, unreadable: true }
  return { sizeBytes: entry.sizeBytes, fileCount: entry.fileCount, unreadable: entry.unreadable }
}

/** 构建 15 行模型 + 顶部合计。 */
export function buildSpaceDeleteModel(input: SpaceDeleteModelInput, deps: SpaceDeleteViewDeps): SpaceDeleteModel {
  const { t, formatBytes } = deps
  const report = input.report
  const ledger = input.ledger
  const ledgerView = ledger === null ? null : ledgerSpaceViewOf(ledger)
  const syncAvailable = deps.syncT !== undefined && ledger !== null && ledgerView !== null && !ledgerView.blocked
  const ledgerLoading = input.ledgerStatus === 'loading'
  const ledgerUnavailable = !ledgerLoading && (input.ledgerStatus === 'error' || !syncAvailable)

  const rawRows = ROW_DEFS.map((rowDef, order): SpaceDeleteRow & { order: number } => {
    const deleted = input.deletedIds.has(rowDef.id)
    const failedReason = input.failedReasons[rowDef.id]
    const error = failedReason === undefined ? null : t('spaceDelete.rowFailed', { reason: failedReason })
    const consequence = t(rowDef.consequenceKey)
    const undeletable = rowDef.undeletable === true
    const lockReason = rowDef.undeletableReasonKey === undefined ? null : t(rowDef.undeletableReasonKey)
  const base = {
      id: rowDef.id,
      tagLabel: t(rowDef.tagLabelKey),
      tagKind: rowDef.tagKind,
      risk: rowDef.risk,
      notInHeaderTotal: rowDef.notInHeaderTotal,
      ...(rowDef.subsetOf !== undefined ? { subsetOf: rowDef.subsetOf } : {}),
      undeletable,
      disabledReason: lockReason,
      error,
      consequence,
      loading: false,
      unreadable: false,
      unavailable: false,
      deleted: false,
      disabled: false,
      bytes: 0,
      fileCount: 0,
      sizeText: '',
      label: '',
      meta: '',
      selected: false,
    }

    if (rowDef.id === SPACE_LEDGER_ROW_ID) {
      const label = deps.syncT !== undefined ? deps.syncT('ledgerSpace.title') : t('spaceDelete.ledgerTitle')
      if (ledgerLoading) {
        return {
          ...base,
          label,
          meta: deps.syncT !== undefined ? deps.syncT('ledgerSpace.loading') : t('spaceDelete.ledgerReading'),
          sizeText: t('spaceDelete.valueLoading'),
          disabled: true,
          loading: true,
          order,
        }
      }
      if (ledgerUnavailable || ledgerView === null || ledger === null) {
        return {
          ...base,
          label,
          meta: ledgerView?.blocked === true ? t('spaceDelete.ledgerBlocked') : t('spaceDelete.ledgerUnavailable'),
          sizeText: t('diskUsage.unreadable'),
          disabled: true,
          unavailable: true,
          order,
        }
      }
      const ledgerText = deps.syncT?.('ledgerSpace.ledgerRow') ?? ''
      const ledgerMetaText = deps.syncT !== undefined
        ? deps.syncT('ledgerSpace.ledgerMeta', { tx: String(ledgerView.ledgerTxs), blobs: String(ledgerView.ledgerObjects) })
        : ''
      const baseText = deps.syncT?.('ledgerSpace.baseRow') ?? ''
      const baseMetaText = deps.syncT !== undefined
        ? deps.syncT('ledgerSpace.baseMeta', { count: String(ledgerView.baseObjects) })
        : ''
      const fullMeta = t('spaceDelete.ledgerMeta', {
        ledger: ledgerText,
        ledgerMeta: ledgerMetaText,
        base: baseText,
        baseMeta: baseMetaText,
        included: t('spaceDelete.includedInSync'),
      })
      const bytes = deleted ? 0 : ledgerView.totalBytes
      if (deleted) {
        return {
          ...base,
          label,
          meta: `${fullMeta} · ${t('spaceDelete.meta.deleted')}`,
          sizeText: formatBytes(0),
          bytes: 0,
          fileCount: 0,
          disabled: true,
          deleted: true,
          order,
        }
      }
      const zero = bytes <= 0
      return {
        ...base,
        label,
        meta: zero ? `${fullMeta} · ${t('spaceDelete.meta.noData')}` : fullMeta,
        sizeText: formatBytes(bytes),
        bytes,
        fileCount: ledgerView.baseObjects + ledgerView.ledgerObjects,
        disabled: zero,
        order,
      }
    }

    const reportRow = report === null ? null : rowDef.id === 'legacy-checkpoints'
      ? (() => {
          const entry = legacyOf(report)
          return entry === undefined
            ? { sizeBytes: 0, fileCount: 0, unreadable: false }
            : { sizeBytes: entry.sizeBytes, fileCount: entry.fileCount, unreadable: entry.unreadable }
        })()
      : diskAreaOf(report, rowDef.id as DiskUsageScanArea)
    const label = t(rowDef.labelKey as UiTextKey)
    const desc = t(rowDef.descKey)
    const withReason = (text: string): string => (lockReason === null ? text : `${lockReason} · ${text}`)
    if (reportRow === null) {
      return {
        ...base,
        label,
        meta: withReason(`${desc} · ${t('spaceDelete.meta.unreadable')}`),
        sizeText: t('diskUsage.unreadable'),
        disabled: true,
        unreadable: true,
        order,
      }
    }
    if (reportRow.unreadable) {
      return {
        ...base,
        label,
        meta: withReason(`${desc} · ${t('spaceDelete.meta.unreadable')}`),
        sizeText: t('diskUsage.unreadable'),
        bytes: 0,
        fileCount: 0,
        disabled: true,
        unreadable: true,
        order,
      }
    }
    if (deleted) {
      return {
        ...base,
        label,
        meta: withReason(`${desc} · ${t(rowDef.risk === 'rebuild' ? 'spaceDelete.meta.deletedRebuild' : 'spaceDelete.meta.deleted')}`),
        sizeText: formatBytes(0),
        bytes: 0,
        fileCount: 0,
        disabled: true,
        deleted: true,
        order,
      }
    }
    const bytes = Math.max(0, reportRow.sizeBytes)
    const fileCount = Math.max(0, reportRow.fileCount)
    const zero = bytes <= 0
    return {
      ...base,
      label,
      meta: withReason(zero
        ? `${desc} · ${t('diskUsage.files', { count: String(fileCount) })} · ${t('spaceDelete.meta.noData')}`
        : `${desc} · ${t('diskUsage.files', { count: String(fileCount) })}`),
      sizeText: formatBytes(bytes),
      bytes,
      fileCount,
      disabled: zero || undeletable,
      order,
    }
  })

  const sorted = rawRows
    .slice()
    .sort((a, b) => {
      const bucket = (row: SpaceDeleteRow): number => (row.unreadable || row.unavailable || row.loading ? 1 : 0)
      const diff = bucket(a) - bucket(b)
      if (diff !== 0) return diff
      if (a.bytes !== b.bytes) return b.bytes - a.bytes
      return a.order - b.order
    })
    .map(({ order: _order, ...row }): SpaceDeleteRow => ({
      ...row,
      selected: input.selected.has(row.id) && !row.disabled,
    }))

  let totalBytes = 0
  let totalFiles = 0
  for (const row of sorted) {
    if (row.notInHeaderTotal || row.unreadable || row.unavailable || row.loading) continue
    totalBytes += row.bytes
    totalFiles += row.fileCount
  }
  const unreadableRows = sorted.filter((row) => row.unreadable)
  const allZero = sorted.every((row) => !row.unreadable && !row.unavailable && !row.loading && row.bytes === 0)
  return {
    rows: sorted,
    summary: {
      totalBytes,
      totalFiles,
      totalText: formatBytes(totalBytes),
      filesText: t('diskUsage.files', { count: String(totalFiles) }),
      anyUnreadable: unreadableRows.length > 0,
    },
    unreadableRows,
    empty: allZero,
  }
}

export interface SpaceDeleteSelection {
  count: number
  bytes: number
  dangerous: boolean
  selectedIds: SpaceDeleteRowId[]
}

/** 已选合计：count 含所有勾选行；sync 与账本同选时释放量只计 sync 一次。 */
export function spaceDeleteSelection(rows: readonly SpaceDeleteRow[]): SpaceDeleteSelection {
  const selected = rows.filter((row) => row.selected && row.id !== 'locks' && !row.undeletable)
  const selectedIds = new Set(selected.map((row) => row.id))
  let bytes = 0
  let dangerous = false
  for (const row of selected) {
    if (row.risk !== 'rebuild') dangerous = true
    if (row.subsetOf !== undefined && selectedIds.has(row.subsetOf)) continue
    bytes += row.bytes
  }
  return {
    count: selected.length,
    bytes,
    dangerous,
    selectedIds: selected.map((row) => row.id),
  }
}

export interface SpaceDeleteQuickToggle {
  selectableIds: (typeof DISK_DELETE_AREA_IDS)[number][]
  allSelected: boolean
  disabled: boolean
}

/** 卡头快捷「勾选/取消勾选可重建缓存」：只动三个可重建区中当前可勾的行。 */
export function spaceDeleteQuickToggle(rows: readonly SpaceDeleteRow[]): SpaceDeleteQuickToggle {
  const selectable = rows.filter((row) => row.risk === 'rebuild' && row.id !== SPACE_LEDGER_ROW_ID && !row.disabled)
  const selectableIds = selectable.map((row) => row.id as (typeof DISK_DELETE_AREA_IDS)[number])
  return {
    selectableIds,
    allSelected: selectableIds.length > 0 && selectable.every((row) => row.selected),
    disabled: selectableIds.length === 0,
  }
}

export interface SpaceDeletePlan {
  diskAreas: (typeof DISK_DELETE_AREA_IDS)[number][]
  ledgerSelected: boolean
  runLedgerWipe: boolean
  previewDisk: boolean
  previewLedger: boolean
}

/** 选中行 → preview/apply 编排：勾 sync 时只走磁盘删除（跳过账本 wipe）。 */
export function planSpaceDelete(selectedIds: readonly SpaceDeleteRowId[]): SpaceDeletePlan {
  const selected = new Set<string>(selectedIds)
  const diskAreas = DISK_DELETE_AREA_IDS.filter((id) => id !== 'locks' && selected.has(id))
  const ledgerSelected = selected.has(SPACE_LEDGER_ROW_ID)
  const runLedgerWipe = ledgerSelected && !selected.has('sync')
  return {
    diskAreas,
    ledgerSelected,
    runLedgerWipe,
    previewDisk: diskAreas.length > 0,
    previewLedger: runLedgerWipe,
  }
}

export interface SpaceDeleteConfirmItem {
  id: SpaceDeleteRowId
  name: string
  sizeText: string
  note: string
  noteKind: 'ok' | 'default'
}

export interface SpaceDeleteConfirmModel {
  kind: 'normal' | 'danger'
  title: string
  intro: string
  items: SpaceDeleteConfirmItem[]
  summary: string | null
  totalBytes: number
  totalText: string
  count: number
  ackRequired: boolean
  ackLabel: string | null
  confirmLabel: string
  cancelLabel: string
}

/** preview 成功后按所选行生成确认弹窗模型；totalBytes 取 preview 回执（已去重）。 */
export function spaceDeleteConfirmModel(
  rows: readonly SpaceDeleteRow[],
  previewTotalBytes: number,
  deps: SpaceDeleteViewDeps,
): SpaceDeleteConfirmModel | null {
  const { t, formatBytes } = deps
  const selected = rows.filter((row) => row.selected && row.id !== 'locks' && !row.undeletable)
  if (selected.length === 0) return null
  const count = selected.length
  const totalBytes = Math.max(0, previewTotalBytes)
  const totalText = formatBytes(totalBytes)
  const danger = selected.some((row) => row.risk !== 'rebuild')
  const items: SpaceDeleteConfirmItem[] = selected.map((row) => ({
    id: row.id,
    name: row.label,
    sizeText: row.sizeText,
    note: row.consequence,
    noteKind: row.risk === 'rebuild' ? 'ok' : 'default',
  }))
  if (!danger) {
    return {
      kind: 'normal',
      title: t('spaceDelete.confirm.normalTitle'),
      intro: t('spaceDelete.confirm.normalIntro'),
      items,
      summary: t('spaceDelete.confirm.summary', { count: String(count), size: totalText }),
      totalBytes,
      totalText,
      count,
      ackRequired: false,
      ackLabel: null,
      confirmLabel: t('spaceDelete.confirm.normalConfirm'),
      cancelLabel: t('commonCancel'),
    }
  }
  return {
    kind: 'danger',
    title: t('spaceDelete.confirm.dangerTitle'),
    intro: t('spaceDelete.confirm.dangerIntro', { count: String(count), size: totalText }),
    items,
    summary: null,
    totalBytes,
    totalText,
    count,
    ackRequired: true,
    ackLabel: t('spaceDelete.confirm.ack'),
    confirmLabel: t('spaceDelete.confirm.dangerConfirm'),
    cancelLabel: t('commonCancel'),
  }
}

export interface SpaceDeleteOutcomeInput {
  selectedIds: readonly SpaceDeleteRowId[]
  diskItems?: readonly DiskDeleteApplyItem[] | null
  diskFreedBytes?: number
  ledgerWipe?: { status: 'deleted' | 'failed'; freedBytes?: number; reason?: string } | null
}

export interface SpaceDeleteOutcome {
  deletedIds: SpaceDeleteRowId[]
  failedIds: SpaceDeleteRowId[]
  failureReasons: Record<string, string>
  deletedCount: number
  failedCount: number
  freedBytes: number
}

function isSpaceDeleteRowId(value: string): value is SpaceDeleteRowId {
  return value === SPACE_LEDGER_ROW_ID || (DISK_DELETE_AREA_IDS as readonly string[]).includes(value)
}

/** 逐项回执 → 成功/失败行映射；同步失败时同选的账本行不得成功。 */
export function resolveSpaceDeleteOutcome(
  input: SpaceDeleteOutcomeInput,
  deps: Pick<SpaceDeleteViewDeps, 't' | 'redact'>,
): SpaceDeleteOutcome {
  const { t } = deps
  const selectedIds = input.selectedIds.filter(isSpaceDeleteRowId).filter((id) => id !== 'locks')
  const diskItems = input.diskItems ?? null
  const itemOf = (id: (typeof DISK_DELETE_AREA_IDS)[number]) =>
    diskItems?.find((item) => item.id === id)
  const deletedIds: SpaceDeleteRowId[] = []
  const failedIds: SpaceDeleteRowId[] = []
  const failureReasons: Record<string, string> = {}
  const syncSelected = selectedIds.includes('sync')
  const syncItem = syncSelected ? itemOf('sync') : undefined

  for (const id of selectedIds) {
    if (id === SPACE_LEDGER_ROW_ID) {
      if (syncSelected) {
        if (syncItem?.status === 'deleted') {
          deletedIds.push(id)
        } else {
          failedIds.push(id)
          failureReasons[id] = t('spaceDelete.reason.syncNotDeleted')
        }
        continue
      }
      const wipe = input.ledgerWipe ?? null
      if (wipe?.status === 'deleted') {
        deletedIds.push(id)
      } else {
        failedIds.push(id)
        failureReasons[id] = wipe?.reason ?? t('spaceDelete.reason.generic')
      }
      continue
    }
    const item = itemOf(id)
    if (item === undefined) {
      failedIds.push(id)
      failureReasons[id] = t('spaceDelete.reason.generic')
      continue
    }
    if (item.status === 'deleted') {
      deletedIds.push(id)
    } else {
      failedIds.push(id)
      failureReasons[id] = spaceDeleteFailureReason(item.errorCode, deps)
    }
  }

  let freedBytes = Math.max(0, input.diskFreedBytes ?? 0)
  if (!syncSelected && input.ledgerWipe?.status === 'deleted') {
    freedBytes += Math.max(0, input.ledgerWipe.freedBytes ?? 0)
  }
  return {
    deletedIds,
    failedIds,
    failureReasons,
    deletedCount: deletedIds.length,
    failedCount: failedIds.length,
    freedBytes,
  }
}

export interface SpaceDeleteNotice {
  kind: 'warn' | 'info' | 'error'
  text: string
}

/** 应用回执后的顶部提示（部分失败/全失败）；全部成功返回 null（由 Toast 呈现）。 */
export function spaceDeleteResultNotice(outcome: SpaceDeleteOutcome, deps: SpaceDeleteViewDeps): SpaceDeleteNotice | null {
  if (outcome.failedCount === 0) return null
  const { t, formatBytes } = deps
  const reasons = [...new Set(Object.values(outcome.failureReasons))].join(t('spaceDelete.listSeparator'))
  if (outcome.deletedCount === 0) {
    return {
      kind: 'warn',
      text: t('spaceDelete.banner.allFailed', {
        failed: String(outcome.failedCount),
        reason: reasons,
      }),
    }
  }
  return {
    kind: 'warn',
    text: t('spaceDelete.banner.partial', {
      deleted: String(outcome.deletedCount),
      size: formatBytes(outcome.freedBytes),
      failed: String(outcome.failedCount),
      reason: reasons,
    }),
  }
}

export interface SpaceDeleteFailureSummary {
  deletedCount: number
  freedBytes: number
}

/**
 * 取消勾选某个失败行后的状态：移除该行失败原因，并按剩余失败项重算顶部 warn 横幅。
 * 没有剩余失败项时 notice 为 null（调用方据此清掉横幅）；输入对象不被修改。
 */
export function spaceDeleteDismissFailure(
  failedReasons: Readonly<Record<string, string>>,
  rowId: string,
  summary: SpaceDeleteFailureSummary | null,
  deps: Pick<SpaceDeleteViewDeps, 't' | 'formatBytes'>,
): { failureReasons: Record<string, string>; notice: SpaceDeleteNotice | null } {
  const failureReasons: Record<string, string> = { ...failedReasons }
  delete failureReasons[rowId]
  const failedIds = Object.keys(failureReasons) as SpaceDeleteRowId[]
  if (failedIds.length === 0) return { failureReasons, notice: null }
  return {
    failureReasons,
    notice: spaceDeleteResultNotice({
      deletedIds: [],
      failedIds,
      failureReasons,
      deletedCount: summary?.deletedCount ?? 0,
      failedCount: failedIds.length,
      freedBytes: summary?.freedBytes ?? 0,
    }, deps),
  }
}

/** 全部成功后的 Toast 文案。 */
export function spaceDeleteDoneText(outcome: SpaceDeleteOutcome, deps: SpaceDeleteViewDeps): string {
  return deps.t('spaceDelete.done', {
    count: String(outcome.deletedCount),
    size: deps.formatBytes(outcome.freedBytes),
  })
}

/** 宿主逐项 errorCode → 行内原因文案；未知码带脱敏后的码。 */
export function spaceDeleteFailureReason(
  errorCode: string | undefined,
  deps: Pick<SpaceDeleteViewDeps, 't' | 'redact'>,
): string {
  const { t } = deps
  if (errorCode === undefined || errorCode === '') return t('spaceDelete.reason.generic')
  switch (errorCode) {
    case 'operation-running': return t('spaceDelete.reason.operationRunning')
    case 'locked': return t('spaceDelete.reason.locked')
    case 'unsafe-target': return t('spaceDelete.reason.unsafeTarget')
    case 'write-failed': return t('spaceDelete.reason.writeFailed')
    default: {
      const code = deps.redact !== undefined ? deps.redact(errorCode) : errorCode
      return t('spaceDelete.reason.unknown', { code })
    }
  }
}

/** 请求级错误（fetch/postJson 抛出）→ 用户文案；409 plan-changed / 423 写门忙走专属提示。 */
export function spaceDeleteRequestError(
  error: unknown,
  deps: Pick<SpaceDeleteViewDeps, 't' | 'redact'>,
): string {
  const { t } = deps
  const record = typeof error === 'object' && error !== null
    ? error as { status?: unknown; message?: unknown; code?: unknown }
    : null
  const status = typeof record?.status === 'number' ? record.status : undefined
  const message = typeof record?.message === 'string'
    ? record.message
    : typeof error === 'string'
      ? error
      : ''
  if (status === 409 || /plan-changed/i.test(message)) return t('spaceDelete.planChanged')
  if (status === 423 || /mutation-locked|locked/i.test(message)) return t('spaceDelete.busy')
  const redact = deps.redact ?? ((text: string) => text)
  const raw = message.trim()
  const detail = raw === '' ? t('commonUnknownError') : redact(raw)
  return t('spaceDelete.requestFailed', { detail })
}

/** 同步 wipe 的 `SyncV2Result` 不可用分支 → 用户文案。 */
export function spaceDeleteSyncWipeReason(
  answer: { available: false; reason: string; detail?: string },
  deps: Pick<SpaceDeleteViewDeps, 't' | 'redact'>,
): string {
  const { t } = deps
  if (answer.detail === 'plan-changed') return t('spaceDelete.planChanged')
  if (answer.detail === 'cleanup-blocked') return t('spaceDelete.blocked')
  const redact = deps.redact ?? ((text: string) => text)
  return t('spaceDelete.syncFailed', { detail: redact(answer.detail ?? answer.reason) })
}
