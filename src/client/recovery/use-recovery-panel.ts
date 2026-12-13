import { useEffect, useRef, useState } from 'react'
import type {
  RecoveryLockRecoverResult, RecoveryPreview, RecoveryStatus, RecoveryVerifyResult,
} from '../../ui/types.ts'
import type { TranslateNS } from '../client-types.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { runStore, type RecoveryStoreSlice } from '../run-store.ts'
import type { CrashReport, IncidentApi, RescueStatus } from './incident-api.ts'
import type { LayoutRecoveryApi } from './recovery-api.ts'
import { WRITE_KEY, useRecoveryWriteKeys, withRecoveryWrite } from './use-recovery-write.ts'
import {
  recoveryBlockReason,
  toRecoveryPreviewView,
  toRecoveryView,
} from './recovery-view.ts'
import { redact } from '../../security/redaction.ts'

/** 宿主/错误文本渲染前统一过 redact（AGENTS.md §UI 硬性规则 7；client-F4）。 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

const lockRefusalReason = (res: RecoveryLockRecoverResult): string => {
  return typeof res.reason === 'string' ? redact(res.reason) : ''
}

export interface PanelState {
  status: 'loading' | 'ready' | 'error'
  error: string | null
  recovery: RecoveryStatus | null
  selectedOperationId: string | null
  preview: RecoveryPreview | null
  previewLoading: boolean
  verifyResult: RecoveryVerifyResult | null
  running: boolean
  actionError: string | null
}

const initial: PanelState = {
  status: 'loading',
  error: null,
  recovery: null,
  selectedOperationId: null,
  preview: null,
  previewLoading: false,
  verifyResult: null,
  running: false,
  actionError: null,
}

function initFromStore(): PanelState {
  const s: RecoveryStoreSlice = runStore.getSnapshot().recovery
  return {
    ...initial,
    recovery: s.status,
    selectedOperationId: s.selectedOperationId,
    preview: s.preview,
    verifyResult: s.verifyResult,
    running: s.running,
    error: s.error,
    actionError: s.actionError,
  }
}

function toSlice(s: PanelState): RecoveryStoreSlice {
  return {
    status: s.recovery,
    selectedOperationId: s.selectedOperationId,
    preview: s.preview,
    verifyResult: s.verifyResult,
    running: s.running,
    error: s.error,
    actionError: s.actionError,
    writes: runStore.getSnapshot().recovery.writes,
    write: runStore.getSnapshot().recovery.write,
  }
}

export function useRecoveryPanel(
  recoveryApi: LayoutRecoveryApi,
  incidentApi: IncidentApi,
  t: TranslateNS<'config-manager-recovery'>,
) {
  const [state, setState] = useState<PanelState>(initFromStore)
  const stateRef = useRef<PanelState>(state)
  const mountedRef = useRef(true)
  const previewGeneration = useRef(0)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [dismissOpen, setDismissOpen] = useState(false)
  const [retryOpen, setRetryOpen] = useState(false)
  const [lockConfirmOpen, setLockConfirmOpen] = useState(false)
  const [safeModeConfirmOpen, setSafeModeConfirmOpen] = useState(false)
  const [crash, setCrash] = useState<CrashReport | null>(null)
  const [rescue, setRescue] = useState<RescueStatus | null>(null)
  const [incidentError, setIncidentError] = useState<unknown>(null)
  const incidentGeneration = useRef(0)

  const writeKeys = useRecoveryWriteKeys()
  const anyWrite = writeKeys.length > 0
  const lockBusy = writeKeys.includes(WRITE_KEY.lockRecover)
  const safeModeBusy = writeKeys.includes(WRITE_KEY.safeModeClear)
  const rescueOn = writeKeys.includes(WRITE_KEY.rescueOn)
  const rescueOff = writeKeys.includes(WRITE_KEY.rescueOff)
  const rescueBusy = rescueOn || rescueOff
  const [rescueOpen, setRescueOpen] = useState(false)
  const [rescueConfirmOpen, setRescueConfirmOpen] = useState(false)

  const commit = (next: PanelState): void => {
    stateRef.current = next
    if (mountedRef.current) setState(next)
    runStore.patch({ recovery: toSlice(next) })
  }
  const patch = (p: Partial<PanelState>): void => commit({ ...stateRef.current, ...p })

  useEffect(() => () => {
    mountedRef.current = false
    runStore.patch({ recovery: toSlice(stateRef.current) })
  }, [])

  const load = (): void => {
    patch({ status: 'loading', error: null })
    recoveryApi.status().then(
      (recovery) => { patch({ status: 'ready', recovery }) },
      (err) => {
        patch({
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        })
      },
    )
  }

  useEffect(load, [recoveryApi])

  const loadIncident = (): void => {
    const generation = incidentGeneration.current + 1
    incidentGeneration.current = generation
    setIncidentError(null)
    incidentApi.crash().then(
      (next) => { if (generation === incidentGeneration.current) setCrash(next) },
      (err) => {
        if (generation !== incidentGeneration.current) return
        setCrash(null)
        setIncidentError(err)
      },
    )
    incidentApi.rescueStatus().then(
      (next) => { if (generation === incidentGeneration.current) setRescue(next) },
      (err) => {
        if (generation !== incidentGeneration.current) return
        setRescue(null)
        setIncidentError(err)
      },
    )
  }

  useEffect(loadIncident, [incidentApi])

  const enterRescue = (): void => {
    if (anyWrite) return
    setRescueConfirmOpen(false)
    void withRecoveryWrite(WRITE_KEY.rescueOn, async () => {
      try {
        const res = await incidentApi.rescueOn()
        if (!res.ok) { toast.error(redact(res.message ?? t('common.unknownError'))); return }
        toast.ok(t('recovery.rescue.on'))
        loadIncident()
      } catch (err) {
        toast.error(redactErrorText(err))
      }
    })
  }

  const exitRescue = (): void => {
    if (anyWrite) return
    void withRecoveryWrite(WRITE_KEY.rescueOff, async () => {
      try {
        const res = await incidentApi.rescueOff()
        if (!res.ok) { toast.error(redact(res.message ?? t('common.unknownError'))); return }
        toast.ok(t('recovery.rescue.off'))
        loadIncident()
      } catch (err) {
        toast.error(redactErrorText(err))
      }
    })
  }

  const select = (operationId: string): void => {
    const generation = previewGeneration.current + 1
    previewGeneration.current = generation
    patch({ selectedOperationId: operationId, preview: null, previewLoading: true, verifyResult: null, actionError: null })
    recoveryApi.preview(operationId).then(
      (preview) => {
        if (generation !== previewGeneration.current) return
        patch({ previewLoading: false, preview })
      },
      (err) => {
        if (generation !== previewGeneration.current) return
        patch({
          previewLoading: false,
          actionError: err instanceof Error ? err.message : String(err),
        })
      },
    )
  }

  const execute = (): void => {
    const operationId = state.selectedOperationId
    if (operationId === null || state.running) return
    patch({ running: true, actionError: null, verifyResult: null })
    setConfirmOpen(false)
    toast.info(t('common.startedInBackground'))
    runStore.watchRunning('recovery', 500)
    recoveryApi.execute(operationId, true).then(
      () => recoveryApi.verify(operationId),
      (err) => {
        patch({ running: false })
        runStore.stopRunWatch('recovery')
        toast.error(redactErrorText(err))
        return null
      },
    ).then((verifyResult) => {
      if (verifyResult === null) return
      patch({ running: false, verifyResult })
      runStore.stopRunWatch('recovery')
      void recoveryApi.status().then(
        (recovery) => { patch({ status: 'ready', recovery }) },
        () => { /* 状态刷新失败静默 */ },
      )
    }).catch((err) => {
      patch({ running: false })
      runStore.stopRunWatch('recovery')
      toast.error(redactErrorText(err))
    })
  }

  const retry = (): void => {
    const operationId = state.selectedOperationId
    if (operationId === null || state.running) return
    patch({ running: true, actionError: null, verifyResult: null })
    setRetryOpen(false)
    toast.info(t('common.startedInBackground'))
    runStore.watchRunning('recovery', 500)
    recoveryApi.retry(operationId, true).then(
      () => recoveryApi.verify(operationId),
      (err) => {
        patch({ running: false })
        runStore.stopRunWatch('recovery')
        toast.error(redactErrorText(err))
        return null
      },
    ).then((verifyResult) => {
      if (verifyResult === null) return
      patch({ running: false, verifyResult })
      runStore.stopRunWatch('recovery')
      void recoveryApi.status().then(
        (recovery) => { patch({ status: 'ready', recovery }) },
        () => { /* 静默 */ },
      )
    }).catch((err) => {
      patch({ running: false })
      runStore.stopRunWatch('recovery')
      toast.error(redactErrorText(err))
    })
  }

  const dismiss = (): void => {
    const operationId = state.selectedOperationId
    if (operationId === null || state.running) return
    patch({ running: true, actionError: null })
    setDismissOpen(false)
    toast.info(t('common.startedInBackground'))
    recoveryApi.dismiss(operationId, true).then(
      () => {
        patch({ running: false, selectedOperationId: null, preview: null, verifyResult: null })
        load()
      },
      (err) => {
        patch({ running: false })
        toast.error(redactErrorText(err))
      },
    )
  }

  const recoverLock = (): void => {
    if (anyWrite) return
    setLockConfirmOpen(false)
    void withRecoveryWrite(WRITE_KEY.lockRecover, async () => {
      try {
        const res = await recoveryApi.recoverStaleLock(true)
        if (res.ok && res.removed === true) {
          toast.ok(t('recovery.lock.done'))
        } else {
          const reason = lockRefusalReason(res)
          toast.error(reason === '' ? t('recovery.lock.refused') : t('recovery.lock.refused') + ' — ' + reason)
        }
        load()
      } catch (err) {
        toast.error(redactErrorText(err))
      }
    })
  }

  const clearSafeMode = (): void => {
    if (anyWrite) return
    setSafeModeConfirmOpen(false)
    void withRecoveryWrite(WRITE_KEY.safeModeClear, async () => {
      try {
        const res = await recoveryApi.clearSafeMode(true)
        if (res.cleared) toast.ok(t('recovery.safeMode.done'))
        else toast.error(t('recovery.safeMode.refused'))
        load()
      } catch (err) {
        toast.error(redactErrorText(err))
      }
    })
  }

  const view = state.recovery !== null ? toRecoveryView(state.recovery) : null
  const selected = state.selectedOperationId !== null && state.recovery !== null
    ? state.recovery.incidents.find((i) => i.operationId === state.selectedOperationId)
    : undefined
  const previewView = state.preview !== null ? toRecoveryPreviewView(state.preview) : null
  const needsAttention = view?.recoveryRequired === true
  const selectedLive = selected !== undefined
    && (view?.activeOperations.some((op) => op.operationId === selected.operationId) ?? false)
  const selectedBlockReason = selected !== undefined ? recoveryBlockReason(selected) : null

  return {
    state,
    confirmOpen,
    setConfirmOpen,
    dismissOpen,
    setDismissOpen,
    retryOpen,
    setRetryOpen,
    lockConfirmOpen,
    setLockConfirmOpen,
    safeModeConfirmOpen,
    setSafeModeConfirmOpen,
    crash,
    rescue,
    incidentError,
    anyWrite,
    lockBusy,
    safeModeBusy,
    rescueOn,
    rescueOff,
    rescueBusy,
    rescueOpen,
    setRescueOpen,
    rescueConfirmOpen,
    setRescueConfirmOpen,
    load,
    loadIncident,
    enterRescue,
    exitRescue,
    select,
    execute,
    retry,
    dismiss,
    recoverLock,
    clearSafeMode,
    view,
    selected,
    previewView,
    needsAttention,
    selectedLive,
    selectedBlockReason,
  }
}

export type RecoveryPanelController = ReturnType<typeof useRecoveryPanel>
