import { useEffect, useRef, useState } from 'react'
import type { RecoveryPort } from '../../ui/types.ts'
import type { TranslateNS } from '../client-types.ts'
import {
  rollbackChildSession,
  rollbackCodeKey,
  rollbackDefaultSelection,
  rollbackEntryVisible,
  rollbackGuidanceRows,
  rollbackModeSegments,
  rollbackOnlyPaths,
  rollbackOutcome,
  rollbackPointGroups,
  rollbackPreviewGuidance,
  rollbackPreviewScope,
  rollbackPreviewVerdict,
  rollbackPreviewWarnings,
  rollbackRetentionLimits,
  rollbackRewindCounts,
  rollbackRewindRows,
  rollbackSelectionBlocksSubmit,
  rollbackSelectionRows,
  rollbackSkippedSegments,
} from '../../ui/rollback-view.ts'
import type {
  RollbackListResult,
  RollbackMode,
  RollbackPointGroupView,
  RollbackPointPort,
  RollbackPointRowView,
  RollbackPreviewResult,
  RollbackRewindResult,
} from '../../ui/rollback-view.ts'
import { redact } from '../../security/redaction.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { readRollbackPreviewFiles, readRollbackPreviewRemovals } from '../rollback/rollback-entry-view.ts'
import { formatSessionBytes } from '../../ui/session-inventory-view.ts'
import {
  consumeRollbackLedgerOpen,
  notifyRollbackPointsInvalidated,
  setRollbackEntryEnabled,
  subscribeRollbackLedgerOpen,
} from '../rollback/rollback-enabled.ts'
import { WRITE_KEY, useRecoveryWriteKeys, withRecoveryWrite } from './use-recovery-write.ts'
import type { RollbackDiffState } from '../rollback/RollbackDiffPane.tsx'
import type { RollbackFileViewEntry } from '../rollback/RollbackFileChanges.tsx'

/** 宿主错误文本渲染前统一过 redact（AGENTS.md UI 硬性规则 7）。 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

/** `ConfigManagerApiError` 的机器码（宿主在 409/423/404 上回传；缺失即 null）。 */
function apiCodeOf(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' && code !== '' ? code : null
}

/** 分组键：会话 id；缺 id 的记录归入「未知会话」组（与 rollbackPointGroups 同一口径）。 */
export const groupKeyOf = (group: RollbackPointGroupView): string => group.sessionId ?? '__unknown__'

export function useRollbackLedger(
  recoveryApi: RecoveryPort & Partial<RollbackPointPort>,
  t: TranslateNS<'config-manager-recovery'>,
) {
  const dyn = (key: string): Parameters<typeof t>[0] => key as Parameters<typeof t>[0]

  const hasApi = recoveryApi.rollbackPoints !== undefined
    && recoveryApi.rollbackPointStorage !== undefined
    && recoveryApi.rollbackPointPreview !== undefined
    && recoveryApi.restoreRollbackPoint !== undefined
    && recoveryApi.removeRollbackPoint !== undefined
  const hasPrefsApi = typeof recoveryApi.rollbackPrefs === 'function' && typeof recoveryApi.setRollbackEnabled === 'function'
  const hasPurgeApi = typeof recoveryApi.purgeRollbackPoints === 'function'

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [list, setList] = useState<RollbackListResult | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const writeKeys = useRecoveryWriteKeys()
  const busy = writeKeys.length > 0
  const [target, setTarget] = useState<RollbackPointRowView | null>(null)
  const [preview, setPreview] = useState<RollbackPreviewResult | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [mode, setMode] = useState<RollbackMode>('files+session')
  const [allowPartial, setAllowPartial] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [result, setResult] = useState<RollbackRewindResult | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<RollbackPointRowView | null>(null)
  const [inlineDiff, setInlineDiff] = useState<{ path: string; state: RollbackDiffState } | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const [open, setOpen] = useState(() => consumeRollbackLedgerOpen())
  useEffect(() => subscribeRollbackLedgerOpen(() => {
    if (consumeRollbackLedgerOpen()) setOpen(true)
  }), [])
  const [selectedSession, setSelectedSession] = useState<string | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<string[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const prefsBusy = writeKeys.includes(WRITE_KEY.rollbackPrefs)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [cleanupGuards, setCleanupGuards] = useState(false)
  const cleanupBusy = writeKeys.includes(WRITE_KEY.rollbackPurge)
  const [cleanupNote, setCleanupNote] = useState<string | null>(null)

  const fail = (err: unknown): void => {
    if (!mounted.current) return
    const code = apiCodeOf(err)
    const message = redactErrorText(err)
    setActionError(code === null ? message : t(dyn(rollbackCodeKey(code))) + ' — ' + message)
  }

  const load = (options?: { keep?: boolean }): void => {
    if (recoveryApi.rollbackPoints === undefined) { setStatus('error'); setError(null); return }
    const keep = options?.keep === true && list !== null
    if (keep) setRefreshing(true)
    else setStatus('loading')
    setError(null)
    recoveryApi.rollbackPoints().then(
      (res) => {
        if (!mounted.current) return
        setList(res)
        setStatus('ready')
        setRefreshing(false)
        setRollbackEntryEnabled(rollbackEntryVisible(res.storage))
      },
      (err: unknown) => {
        if (!mounted.current) return
        setRefreshing(false)
        if (keep) { setActionError(redactErrorText(err)); return }
        setStatus('error'); setError(redactErrorText(err))
      },
    )
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const previewSeq = useRef(0)

  const openPreview = (row: RollbackPointRowView): void => {
    if (recoveryApi.rollbackPointPreview === undefined) return
    const seq = previewSeq.current + 1
    previewSeq.current = seq
    setTarget(row); setPreview(null); setResult(null); setAllowPartial(false); setActionError(null)
    setInlineDiff(null)
    setPreviewLoading(true)
    recoveryApi.rollbackPointPreview(row.id).then(
      (res) => {
        if (!mounted.current || previewSeq.current !== seq) return
        setPreviewLoading(false)
        setPreview(res)
        setSelectedPaths(rollbackDefaultSelection(rollbackSelectionRows(res)))
        setMode(rollbackPreviewVerdict(res).mode)
        if (!res.ok) setActionError(t(dyn(rollbackCodeKey(res.code))))
      },
      (err: unknown) => {
        if (!mounted.current || previewSeq.current !== seq) return
        setPreviewLoading(false)
        fail(err)
      },
    )
  }

  const closePreview = (): void => {
    previewSeq.current += 1
    setPreviewLoading(false)
    setTarget(null); setPreview(null); setResult(null); setActionError(null); setInlineDiff(null)
  }

  const viewDiff = (filePath: string): void => {
    const read = recoveryApi.rollbackPointFileDiff
    const id = target?.id
    if (typeof read !== 'function' || id === undefined) return
    setInlineDiff({ path: filePath, state: { status: 'loading' } })
    read.call(recoveryApi, id, filePath).then(
      (diff) => { if (mounted.current) setInlineDiff({ path: filePath, state: { status: 'ready', diff } }) },
      (err: unknown) => { if (mounted.current) setInlineDiff({ path: filePath, state: { status: 'error', message: redactErrorText(err) } }) },
    )
  }

  const selectionRows = rollbackSelectionRows(preview)
  const selectionBlocked = rollbackSelectionBlocksSubmit(selectionRows, selectedPaths)
  const selectionForeign = selectionRows.filter((row) => row.foreign).map((row) => row.path)
  const onlyPaths = rollbackOnlyPaths(selectionRows, selectedPaths)

  const rewind = (): void => {
    const restoreFn = recoveryApi.restoreRollbackPoint
    if (restoreFn === undefined || target === null || busy) return
    const pointId = target.id
    const currentMode = mode
    const currentAllowPartial = allowPartial
    const currentOnlyPaths = onlyPaths
    setConfirmOpen(false)
    closePreview()
    toast.info(t('common.startedInBackground'))
    void withRecoveryWrite(WRITE_KEY.rollbackRewind, () => restoreFn.call(recoveryApi, pointId, {
      userConfirmed: true,
      mode: currentMode,
      segments: rollbackModeSegments(currentMode),
      allowPartial: currentAllowPartial,
      ...(currentOnlyPaths === null ? {} : { onlyPaths: currentOnlyPaths }),
    })).then(
      (run) => {
        if (!run.ran) return
        const res = run.value
        const outcome = rollbackOutcome(res.outcome)
        if (outcome.badgeKind === 'ok') toast.ok(t(dyn(outcome.key)))
        else toast.warn(t(dyn(outcome.key)))
        if (!mounted.current) return
        setResult(res)
        load()
      },
      (err: unknown) => {
        if (mounted.current) fail(err)
        else toast.error(redactErrorText(err))
      },
    )
  }

  const remove = (): void => {
    const removeFn = recoveryApi.removeRollbackPoint
    if (removeFn === undefined || deleteTarget === null || busy) return
    const id = deleteTarget.id
    setDeleteTarget(null)
    setActionError(null)
    toast.info(t('common.startedInBackground'))
    void withRecoveryWrite(WRITE_KEY.rollbackDelete, () => removeFn.call(recoveryApi, id, true)).then(
      (outcome) => {
        if (!outcome.ran) return
        const res = outcome.value
        if (res.ok) {
          toast.ok(t('rollback.delete.done'))
          notifyRollbackPointsInvalidated()
          if (mounted.current) load()
          return
        }
        const msg = t(dyn(rollbackCodeKey(res.code)))
        if (mounted.current) setActionError(msg)
        else toast.error(msg)
      },
      (err: unknown) => {
        if (mounted.current) fail(err)
        else toast.error(redactErrorText(err))
      },
    )
  }

  const togglePrefs = (next: boolean): void => {
    const setEnabledFn = recoveryApi.setRollbackEnabled
    if (typeof setEnabledFn !== 'function' || busy) return
    setActionError(null)
    void withRecoveryWrite(WRITE_KEY.rollbackPrefs, () => setEnabledFn.call(recoveryApi, next)).then(
      (outcome) => {
        if (!outcome.ran) return
        if (!mounted.current) return
        const res = outcome.value
        setList((prev) => (prev === null ? prev : {
          ...prev,
          storage: { ...prev.storage, rollbackEnabled: res.rollbackEnabled, rollbackActive: res.rollbackActive },
        }))
        setRollbackEntryEnabled(res.rollbackEnabled === true)
      },
      (err: unknown) => { if (mounted.current) fail(err) },
    )
  }

  const purge = (): void => {
    const purgeFn = recoveryApi.purgeRollbackPoints
    if (typeof purgeFn !== 'function' || busy) return
    const includeGuards = cleanupGuards
    setCleanupOpen(false)
    setActionError(null)
    toast.info(t('common.startedInBackground'))
    void withRecoveryWrite(WRITE_KEY.rollbackPurge, () => purgeFn.call(recoveryApi, { includeGuards })).then(
      (outcome) => {
        if (!outcome.ran) return
        const res = outcome.value
        const removed = res.removedRecords ?? 0
        const note = removed === 0
          ? t('rollback.cleanup.none')
          : t('rollback.cleanup.done', { records: removed, size: formatSessionBytes(res.bytes ?? 0) })
        toast.ok(note)
        if (removed > 0) notifyRollbackPointsInvalidated()
        if (!mounted.current) return
        setCleanupNote(note)
        load({ keep: true })
      },
      (err: unknown) => {
        if (mounted.current) fail(err)
        else toast.error(redactErrorText(err))
      },
    )
  }

  const groups = rollbackPointGroups(list)
  const storage = list?.storage ?? null
  const retention = rollbackRetentionLimits(list)
  const prefsEnabled: boolean | null = storage === null ? null : rollbackEntryVisible(storage)
  const prefsDiverged = storage !== null && storage.rollbackActive === false && rollbackEntryVisible(storage)
  const ledger = storage?.ledger
  const storageGuidance = rollbackGuidanceRows(storage?.guidance)
  const verdict = rollbackPreviewVerdict(preview)
  const previewWarnings = rollbackPreviewWarnings(preview)
  const previewGuidance = rollbackPreviewGuidance(preview)
  const previewFiles = readRollbackPreviewFiles(preview?.workspace)
  const previewRemovals = readRollbackPreviewRemovals(preview?.workspace)
  const previewScope = rollbackPreviewScope(previewFiles, previewRemovals)
  const fileView: RollbackFileViewEntry | undefined =
    typeof recoveryApi.rollbackPointFileDiff === 'function' && preview !== null
      ? { hint: (path: string) => t('rollback.diff.viewHint', { path }), disabled: busy, onView: viewDiff }
      : undefined
  const rewindRows = rollbackRewindRows(result)
  const rewindCounts = rollbackRewindCounts(result)
  const outcome = result === null ? null : rollbackOutcome(result.outcome)
  const childSession = rollbackChildSession(result)
  const skipped = rollbackSkippedSegments(result)
  const canRewind = verdict.canRestore && (verdict.incomplete !== true || allowPartial)
  const total = list?.points.length ?? 0
  const activeGroup = groups.find((group) => groupKeyOf(group) === selectedSession) ?? groups[0] ?? null

  const toggleSelectedPath = (path: string): void => {
    setSelectedPaths((prev) => (prev.includes(path) ? prev.filter((item) => item !== path) : [...prev, path]))
  }

  return {
    dyn,
    hasApi,
    hasPrefsApi,
    hasPurgeApi,
    status,
    error,
    actionError,
    busy,
    target,
    preview,
    previewLoading,
    mode,
    setMode,
    allowPartial,
    setAllowPartial,
    confirmOpen,
    setConfirmOpen,
    result,
    deleteTarget,
    setDeleteTarget,
    inlineDiff,
    open,
    setOpen,
    setSelectedSession,
    selectedPaths,
    toggleSelectedPath,
    refreshing,
    prefsBusy,
    cleanupOpen,
    setCleanupOpen,
    cleanupGuards,
    setCleanupGuards,
    cleanupBusy,
    cleanupNote,
    load,
    openPreview,
    closePreview,
    rewind,
    remove,
    togglePrefs,
    purge,
    groups,
    storage,
    retention,
    prefsEnabled,
    prefsDiverged,
    ledger,
    storageGuidance,
    verdict,
    previewWarnings,
    previewGuidance,
    previewFiles,
    previewRemovals,
    previewScope,
    selectionForeign,
    selectionBlocked,
    fileView,
    rewindRows,
    rewindCounts,
    outcome,
    childSession,
    skipped,
    canRewind,
    total,
    activeGroup,
  }
}

export type RollbackLedgerController = ReturnType<typeof useRollbackLedger>
