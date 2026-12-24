import { useCallback, useEffect, useRef, useState } from 'react'
import type { RestoreReport } from '../../core/restore.ts'
import type { ConsultReport } from '../../core/migration-consult.ts'
import type { ArtifactCapability, ArtifactRow } from '../../ui/artifact-view.ts'
import { remoteSnapshotFileName } from '../../ui/artifact-view.ts'
import {
  buildSyncChannelBody, channelRemoteReady, cloudFormFromStatus,
  type SyncFormSnapshot, type SyncPushBody,
} from '../../ui/sync-settings-view.ts'
import { isClientChannel, SYNC_CHANNEL_ORDER, type SyncChannel } from '../sync/sync-view.ts'
import type { SyncApi, SyncStatusResponse } from '../sync/sync-api.ts'
import { runStore } from '../run-store.ts'
import type { ConfigManagerApi, BackupInspectResult } from '../api.ts'
import { formatDateTimeFull } from '../common/infra/date-format.ts'
import type { TranslateNS } from '../client-types.ts'
import { toast } from '../common/feedback/toast-store.ts'
import type { ArtifactPendingAction } from './ArtifactRow.tsx'
import { redact } from '../../security/redaction.ts'

/** 宿主/错误文本渲染前统一过 redact（AGENTS.md §UI 硬性规则 7；client-F4）。 */
const redactErrorText = (err: unknown): string => redact(err instanceof Error ? err.message : String(err))

const snapshotDeleteErrorText = (err: unknown, t: TranslateNS<'config-manager'>): string => {
  const raw = err instanceof Error ? err.message : String(err)
  if (raw.includes('snapshot-referenced-by-recovery')) return t('library.snapshotReferencedByRecovery')
  if (raw.includes('recovery-reference-unreadable')) return t('library.snapshotReferenceUnreadable')
  return redactErrorText(err)
}

export interface LibraryActionTarget {
  capability: ArtifactCapability
  row: ArtifactRow
}

export interface PlanState {
  snapshotId: string
  loading: boolean
  plan: Awaited<ReturnType<ConfigManagerApi['restoreSnapshot']>>['plan'] | null
  changeSummary: Awaited<ReturnType<ConfigManagerApi['restoreSnapshot']>>['changeSummary'] | undefined
  planFingerprint: string | undefined
  error: string | null
}

export interface PullState {
  row: ArtifactRow
  mode: 'pull' | 'download'
  phase: 'running' | 'failed'
  error: string | null
}

export interface UseLibraryActionsOptions {
  api: ConfigManagerApi
  syncApi: SyncApi
  t: TranslateNS<'config-manager'>
  target: LibraryActionTarget | null
  onDone: () => void
  onChanged: () => void
  onOpenTask: (kind: 'import' | 'market', marketId?: string) => void
  onPendingChange: (pending: ArtifactPendingAction | null) => void
}

function titleText(row: ArtifactRow): string {
  return row.title.kind === 'text' ? row.title.value : row.title.iso
}

export function fileNameOf(row: ArtifactRow): string {
  if (row.kind === 'remote-snapshot') return remoteSnapshotFileName(row.at ?? '', row.ref.remoteId ?? '')
  const text = titleText(row)
  return text.split(/[\\/]/).pop() ?? text
}

export function timeText(row: ArtifactRow): string {
  return row.title.kind === 'time' ? formatDateTimeFull(row.title.iso) : ''
}

export function pullTitle(pull: PullState | null, t: TranslateNS<'config-manager'>): string {
  return pull?.mode === 'download' ? t('library.downloadTitle') : t('library.pullTitle')
}

export function pullProgressLabel(mode: PullState['mode'], t: TranslateNS<'config-manager'>): string {
  return mode === 'download' ? t('library.downloading') : t('library.pulling')
}

export function resolveRemoteChannelPayload(
  status: SyncStatusResponse,
): { channel: SyncChannel; payload: SyncPushBody } | null {
  const preferred: SyncChannel = isClientChannel(status.lastSyncChannel)
    ? status.lastSyncChannel
    : isClientChannel(status.transport?.type)
      ? status.transport.type
      : 'git'
  const candidates: SyncChannel[] = [
    preferred,
    ...SYNC_CHANNEL_ORDER.filter((ch) => ch !== preferred),
  ]
  const cloud = cloudFormFromStatus(status)
  for (const ch of candidates) {
    const form: SyncFormSnapshot = {
      channel: ch,
      repoUrl: status.repoUrl ?? '',
      gitSubdir: status.subdir ?? '',
      gitBranch: status.branch ?? '',
      token: '',
      webdavUrl: status.webdav?.url ?? '',
      webdavUsername: status.webdav?.username ?? '',
      webdavPassword: '',
      ...cloud,
      s3Secret: '',
      gistToken: '',
    }
    if (channelRemoteReady(form)) {
      return { channel: ch, payload: buildSyncChannelBody(form) }
    }
  }
  return null
}

async function remotePayload(syncApi: SyncApi): Promise<SyncPushBody> {
  const status = await syncApi.status({ workDirDetail: false })
  const resolved = resolveRemoteChannelPayload(status)
  if (resolved === null) throw new Error('sync channel address is unavailable')
  return resolved.payload
}

async function consultInput(
  row: ArtifactRow,
  syncApi: SyncApi,
): Promise<SyncPushBody & { type: 'export-zip' | 'local-snapshot' | 'remote-snapshot'; id: string; snapshotId?: string }> {
  if (row.kind === 'snapshot') return { type: 'local-snapshot', id: row.ref.snapshotId ?? '', snapshotId: row.ref.snapshotId }
  if (row.kind === 'remote-snapshot') {
    const remote = await remotePayload(syncApi)
    return { ...remote, type: 'remote-snapshot', id: row.ref.remoteId ?? '', snapshotId: row.ref.remoteId }
  }
  return { type: 'export-zip', id: row.ref.path ?? '' }
}

async function runRemoteDownload(row: ArtifactRow, syncApi: SyncApi): Promise<{ ok: boolean; zipPath: string; snapshotId: string }> {
  const payload = await remotePayload(syncApi)
  return await syncApi.download({ ...payload, snapshotId: row.ref.remoteId ?? '', name: fileNameOf(row) })
}

function runStorePatchImport(row: ArtifactRow): void {
  const path = row.ref.path ?? ''
  const name = fileNameOf(row)
  runStore.patch({
    library: {
      pendingZip: {
        zipPath: path,
        name,
        ...(row.badges.includes('encrypted') ? { containerType: 'encrypted' as const } : {}),
      },
    },
  })
}

export function useLibraryActions({
  api,
  syncApi,
  t,
  target,
  onDone,
  onChanged,
  onOpenTask,
  onPendingChange,
}: UseLibraryActionsOptions) {
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  const [plan, setPlan] = useState<PlanState | null>(null)
  const [consult, setConsult] = useState<{ row: ArtifactRow; loading: boolean; error: string | null; report: ConsultReport | null } | null>(null)
  const [pull, setPull] = useState<PullState | null>(null)
  const [running, setRunning] = useState(false)
  const [report, setReport] = useState<RestoreReport | null>(null)
  const [confirmRestore, setConfirmRestore] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<ArtifactRow | null>(null)
  const [inspect, setInspect] = useState<{ name: string; loading: boolean; error: string | null; result: BackupInspectResult | null } | null>(null)

  const reportPending = useCallback((key: string, capability: ArtifactCapability | null): void => {
    onPendingChange(capability === null ? null : { key, capability })
  }, [onPendingChange])

  const generation = useRef(0)

  const dispatch = useCallback(async (capability: ArtifactCapability, row: ArtifactRow): Promise<void> => {
    const gen = generation.current + 1
    generation.current = gen
    switch (capability) {
      case 'restore': {
        setPlan({ snapshotId: row.ref.snapshotId ?? '', loading: true, plan: null, changeSummary: undefined, planFingerprint: undefined, error: null })
        reportPending(row.key, 'restore')
        api.restoreSnapshot(row.ref.snapshotId ?? '', true).then(
          (res) => {
            if (!mounted.current || gen !== generation.current) return
            setPlan({ snapshotId: row.ref.snapshotId ?? '', loading: false, plan: res.plan ?? null, changeSummary: res.changeSummary, planFingerprint: res.planFingerprint, error: null })
            reportPending(row.key, null)
          },
          (err) => {
            if (!mounted.current || gen !== generation.current) return
            setPlan({ snapshotId: row.ref.snapshotId ?? '', loading: false, plan: null, changeSummary: undefined, planFingerprint: undefined, error: redactErrorText(err) })
            reportPending(row.key, null)
          },
        )
        return
      }
      case 'import': {
        runStorePatchImport(row)
        onOpenTask('import')
        onDone()
        return
      }
      case 'pull': {
        setPull({ row, mode: 'pull', phase: 'running', error: null })
        void runRemoteDownload(row, syncApi).then(
          (result) => {
            if (!mounted.current) return
            runStorePatchImport({ ...row, ref: { ...row.ref, path: result.zipPath } } as ArtifactRow)
            setPull(null)
            onChanged()
            onOpenTask('import')
            onDone()
          },
          (err) => {
            const message = redactErrorText(err)
            if (mounted.current) setPull({ row, mode: 'pull', phase: 'failed', error: message })
            toast.error(message)
          },
        )
        return
      }
      case 'install': {
        onOpenTask('market', row.ref.marketId)
        onDone()
        return
      }
      case 'inspect': {
        if (row.badges.includes('encrypted')) {
          setInspect({ name: fileNameOf(row), loading: false, error: t('backupFiles.inspectEncrypted'), result: null })
          return
        }
        const name = fileNameOf(row)
        setInspect({ name, loading: true, error: null, result: null })
        void (async () => {
          try {
            const zipPath = row.kind === 'remote-snapshot'
              ? (await runRemoteDownload(row, syncApi)).zipPath
              : (row.ref.path ?? '')
            const result = await api.inspectBackup(zipPath)
            if (mounted.current && gen === generation.current) setInspect({ name, loading: false, error: null, result })
          } catch (err) {
            if (mounted.current && gen === generation.current) {
              setInspect({ name, loading: false, error: redactErrorText(err), result: null })
            }
          }
        })()
        return
      }
      case 'download': {
        if (row.kind === 'remote-snapshot') {
          setPull({ row, mode: 'download', phase: 'running', error: null })
          void runRemoteDownload(row, syncApi).then(
            (staged) => {
              if (!mounted.current) return
              setPull(null)
              void api.download(staged.zipPath)
                .catch((err) => { toast.error(redactErrorText(err)) })
                .finally(() => { if (mounted.current) onDone() })
            },
            (err) => {
              const message = redactErrorText(err)
              if (mounted.current) setPull({ row, mode: 'download', phase: 'failed', error: message })
              toast.error(message)
            },
          )
          return
        }
        reportPending(row.key, 'download')
        void api.download(row.ref.path ?? '')
          .catch((err) => { toast.error(redactErrorText(err)) })
          .finally(() => { if (mounted.current) { reportPending(row.key, null); onDone() } })
        return
      }
      case 'delete': {
        setConfirmDelete(row)
        return
      }
      case 'consult': {
        setConsult({ row, loading: true, error: null, report: null })
        reportPending(row.key, 'consult')
        void (async () => {
          try {
            const input = await consultInput(row, syncApi)
            if (!mounted.current) return
            const rep = await api.consult(input)
            if (mounted.current) setConsult({ row, loading: false, error: null, report: rep })
          } catch (err) {
            const message = redactErrorText(err)
            if (mounted.current) setConsult({ row, loading: false, error: message, report: null })
            toast.error(message)
          } finally {
            if (mounted.current) { reportPending(row.key, null); onDone() }
          }
        })()
        return
      }
      default:
        onDone()
    }
  }, [api, syncApi, t, onDone, onChanged, onOpenTask, reportPending])

  const consumed = useRef<LibraryActionTarget | null>(null)
  useEffect(() => {
    if (target === null) { consumed.current = null; return }
    if (consumed.current === target) return
    consumed.current = target
    void dispatch(target.capability, target.row)
  }, [target, dispatch])

  const execute = (): void => {
    const snapshotId = plan?.snapshotId
    const planFingerprint = plan?.planFingerprint
    if (snapshotId === undefined || running) return
    setRunning(true)
    setConfirmRestore(false)
    setPlan(null)
    toast.info(t('common.startedInBackground'))
    runStore.watchRunning('restore', 500)
    api.restoreSnapshot(snapshotId, false, planFingerprint).then(
      (res) => {
        if (mounted.current) { setRunning(false); setReport(res.report ?? null); onChanged() }
        else toast.ok(t('snapshots.reportTitle'))
      },
      (err) => {
        if (mounted.current) setRunning(false)
        const raw = err instanceof Error ? err.message : String(err)
        if (raw.includes('plan-changed')) {
          toast.error(t('snapshots.planChanged'))
          return
        }
        toast.error(redactErrorText(err))
      },
    ).finally(() => { runStore.stopRunWatch('restore') })
  }

  const doDelete = async (): Promise<void> => {
    const row = confirmDelete
    if (row === null) return
    setConfirmDelete(null)
    toast.info(t('common.startedInBackground'))
    const done = (): void => { if (mounted.current) { onChanged(); onDone() } }
    try {
      if (row.kind === 'snapshot') {
        await api.deleteSnapshot(row.ref.snapshotId ?? '')
        toast.ok(t('snapshots.deleted'))
        done()
        return
      }
      if (row.kind === 'backup-file') {
        await api.deleteBackupFile(fileNameOf(row))
        toast.ok(t('backupFiles.deleted', { name: fileNameOf(row) }))
        done()
        return
      }
      if (row.kind === 'remote-snapshot') {
        const payload = await remotePayload(syncApi)
        await syncApi.deleteSnapshot({ ...payload, snapshotId: row.ref.remoteId ?? '' })
        toast.ok(t('library.remoteDeleted'))
        done()
      }
    } catch (err) {
      toast.error(row.kind === 'snapshot' ? snapshotDeleteErrorText(err, t) : redactErrorText(err))
    }
  }

  return {
    plan,
    setPlan,
    consult,
    setConsult,
    pull,
    setPull,
    running,
    report,
    setReport,
    confirmRestore,
    setConfirmRestore,
    confirmDelete,
    setConfirmDelete,
    inspect,
    setInspect,
    execute,
    doDelete,
  }
}
