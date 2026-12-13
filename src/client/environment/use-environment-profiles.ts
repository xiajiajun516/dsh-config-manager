import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { redact } from '../../security/redaction.ts'
import { DSH_PROFILE_LAUNCH_TIMEOUT_MS } from '../../profiles/dsh-profile-shared.ts'
import type { DshProfileDetail, DshProfileMeta, DshProfileRunningView } from '../../profiles/dsh-profile-shared.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import { runStore, toProfilesStoreSlice, type ProfilesStoreSlice } from '../run-store.ts'
import { toast } from '../common/feedback/toast-store.ts'
import { copyTextToClipboard } from '../common/infra/clipboard.ts'
import {
  canLaunchProfile, copyDurationText, countIncompleteProfileCopies, launchBlockReason, launchState,
  profilesPanelPhase, sortProfilesForDisplay, stopResultKey, summarizeProfiles, validateProfileNameInput,
} from '../../ui/dsh-profiles-view.ts'

let envScansWarmed = false

function warmEnvironmentScans(api: ConfigManagerApi): void {
  if (envScansWarmed) return
  envScansWarmed = true
  void api.getDiskUsage().catch(() => undefined)
  void api.runCoverageAudit({}).catch(() => undefined)
}

type PanelState = ProfilesStoreSlice

function selectProfilesSlice(): PanelState {
  return runStore.getSnapshot().profiles
}

const ERROR_CODES = ['notLaunchable', 'launcherUnavailable', 'launchFailed', 'alreadyRunning', 'notRunning', 'stopFailed', 'instanceRunning', 'exists', 'notFound', 'currentProfile', 'invalidName', 'invalidNameInput', 'reservedName', 'unknownTemplate', 'managedProfile', 'copyFailed', 'deleteFailed'] as const

type ProfileErrorCode = (typeof ERROR_CODES)[number]

function profileErrorText(t: TranslateNS<'config-manager'>, error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const rawCode = (error as { code?: unknown } | null)?.code
  const code: ProfileErrorCode | undefined =
    typeof rawCode === 'string' && (ERROR_CODES as readonly string[]).includes(rawCode)
      ? (rawCode as ProfileErrorCode)
      : ERROR_CODES.find((c) => message === c || message.includes(c))
  if (code !== undefined) {
    const withTail: readonly ProfileErrorCode[] = ['launchFailed', 'stopFailed', 'deleteFailed', 'copyFailed']
    if (withTail.includes(code) && message.includes(': ')) {
      const tail = message.slice(message.indexOf(': ') + 2).trim()
      return tail === '' ? t(`profiles.error.${code}`) : `${t(`profiles.error.${code}`)} — ${redact(tail)}`
    }
    return t(`profiles.error.${code}`)
  }
  return t('profiles.error.generic', { message: redact(message) })
}

export function copyText(
  text: string,
  t: TranslateNS<'config-manager'>,
  okKey: 'profiles.copied' | 'profiles.launch.copiedUrl' | 'profiles.duplicate.copiedInstall' = 'profiles.copied',
): void {
  void copyTextToClipboard(text).then((ok) => {
    if (ok) toast.ok(t(okKey))
    else toast.warn(t('toast.copyFailed'))
  })
}

export function nameIssueText(t: TranslateNS<'config-manager'>, name: string, issue: 'required' | 'tooLong' | 'illegal' | 'reserved'): string {
  if (issue === 'required') return t('profiles.nameRequired')
  if (issue === 'tooLong') return t('profiles.nameTooLong')
  if (issue === 'reserved') return t('profiles.nameReserved', { name })
  return t('profiles.nameInvalid')
}

export function useEnvironmentProfiles(api: ConfigManagerApi, t: TranslateNS<'config-manager'>) {
  const state = useSyncExternalStore(runStore.subscribe, selectProfilesSlice)
  const mountedRef = useRef(true)
  const [detail, setDetail] = useState<DshProfileDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [currentFormatVersion, setCurrentFormatVersion] = useState<number | null>(null)

  const patch = (p: Partial<PanelState>): void => {
    runStore.patch({ profiles: toProfilesStoreSlice({ ...runStore.getSnapshot().profiles, ...p }) })
  }

  useEffect(() => () => { mountedRef.current = false }, [])
  useEffect(() => { warmEnvironmentScans(api) }, [api])

  const load = (): void => {
    patch({ loadError: null })
    api.profilesList().then(
      (snapshot) => {
        const profiles = snapshot.profiles ?? []
        const running = snapshot.running ?? []
        const templates = snapshot.templates ?? []
        setCurrentFormatVersion(
          typeof snapshot.currentSessionFormatVersion === 'number' ? snapshot.currentSessionFormatVersion : null,
        )
        const cur = runStore.getSnapshot().profiles
        const stillExists = (name: string | null): boolean => name !== null && profiles.some((p) => p.name === name)
        const stillRunning = (name: string | null): boolean => name !== null && running.some((rr) => rr.name === name)
        patch({
          profiles,
          current: snapshot.current ?? null,
          running,
          templates,
          createTemplate: templates.some((tp) => tp.id === cur.createTemplate) ? cur.createTemplate : 'base',
          selectedName: stillExists(cur.selectedName) ? cur.selectedName : null,
          renameTargetName: stillExists(cur.renameTargetName) ? cur.renameTargetName : null,
          copyTargetName: stillExists(cur.copyTargetName) ? cur.copyTargetName : null,
          deleteTargetName: stillExists(cur.deleteTargetName) ? cur.deleteTargetName : null,
          stopTargetName: stillRunning(cur.stopTargetName) ? cur.stopTargetName : null,
        })
      },
      (err) => {
        patch({ loadError: err instanceof Error ? err.message : String(err) })
      },
    )
  }

  useEffect(load, [api])

  const fetchDetail = (name: string): void => {
    setDetail(null)
    setDetailError(null)
    setDetailLoading(true)
    api.profileDetail(name).then(
      (value) => {
        if (!mountedRef.current) return
        setDetail(value)
        setDetailLoading(false)
      },
      (err) => {
        if (!mountedRef.current) return
        setDetailError(profileErrorText(t, err))
        setDetailLoading(false)
      },
    )
  }

  const openDetail = (profile: DshProfileMeta): void => {
    patch({ selectedName: profile.name, error: null })
    fetchDetail(profile.name)
  }

  const closeDetail = (): void => {
    patch({ selectedName: null })
    setDetail(null)
    setDetailError(null)
    setDetailLoading(false)
  }

  useEffect(() => {
    const restored = state.selectedName
    if (restored !== null) fetchDetail(restored)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const doCreate = (): void => {
    const name = state.createName.trim()
    const issue = validateProfileNameInput(name)
    if (issue !== null) {
      patch({ error: nameIssueText(t, name, issue) })
      return
    }
    if (state.creating) return
    patch({ creating: true, error: null })
    api.profileCreate(name, state.createTemplate).then(
      (meta) => {
        patch({ creating: false, createName: '', error: null })
        toast.ok(t('profiles.create.done', { name: meta.name }))
        load()
      },
      (err) => {
        const text = profileErrorText(t, err)
        patch({ creating: false, error: text })
        toast.error(text)
      },
    )
  }

  const doRename = (target: DshProfileMeta): void => {
    if (state.renaming) return
    const newName = state.renameValue.trim()
    const issue = validateProfileNameInput(newName)
    if (issue !== null) {
      patch({ error: nameIssueText(t, newName, issue) })
      return
    }
    patch({ renaming: true, renameTargetName: null, renameValue: '', error: null })
    toast.info(t('common.startedInBackground'))
    api.profileRename(target.name, newName).then(
      (meta) => {
        patch({ renaming: false, error: null })
        toast.ok(t('profiles.rename.done', { name: meta.name }))
        load()
      },
      (err) => {
        const text = profileErrorText(t, err)
        patch({ renaming: false, error: text })
        toast.error(text)
      },
    )
  }

  const doDelete = (target: DshProfileMeta): void => {
    if (state.deleting) return
    if (target.isCurrent && !state.deleteCurrentConfirmed) {
      patch({ error: t('profiles.deleteCurrentWarning') })
      return
    }
    patch({ deleting: true, deleteTargetName: null, deleteCurrentConfirmed: false, error: null })
    toast.info(t('common.startedInBackground'))
    api.profileDelete(target.name, { allowCurrent: target.isCurrent }).then(
      () => {
        patch({ deleting: false, error: null })
        toast.ok(t('profiles.delete.done', { name: target.name }))
        load()
      },
      (err) => {
        const text = profileErrorText(t, err)
        patch({ deleting: false, error: text })
        toast.error(text)
      },
    )
  }

  const doStop = (record: DshProfileRunningView): void => {
    if (state.stopping !== null) return
    patch({ stopping: record.name, error: null })
    api.profileStop(record.name).then(
      ({ result, running }) => {
        patch({ stopping: null, stopTargetName: null, running, error: null })
        toast.ok(t(stopResultKey(result), { name: record.name }))
      },
      (err) => {
        const text = profileErrorText(t, err)
        patch({ stopping: null, stopTargetName: null, error: text })
        toast.error(text)
      },
    )
  }

  const doLaunch = (profile: DshProfileMeta): void => {
    if (state.launching !== null) return
    if (!canLaunchProfile(profile)) {
      patch({ launchResult: null, launchBlocked: profile.name, error: null })
      return
    }
    patch({ launchBlocked: null, launching: profile.name, error: null })
    api.profileLaunch(profile.name).then(
      ({ launch: result, running }) => {
        patch({ launching: null, error: null, running, launchResult: result })
        if (launchState(result) === 'ready') {
          toast.ok(t('profiles.launch.started', { name: result.name, port: result.port }))
        } else {
          toast.warn(t('profiles.launch.pending', { name: result.name, port: result.port, seconds: Math.round(DSH_PROFILE_LAUNCH_TIMEOUT_MS / 1000) }))
        }
      },
      (err) => {
        const text = profileErrorText(t, err)
        patch({ launching: null, error: text })
        toast.error(text)
      },
    )
  }

  const doDuplicate = (target: DshProfileMeta): void => {
    if (state.copying) return
    const name = state.copyValue.trim()
    const issue = validateProfileNameInput(name)
    if (issue !== null) {
      patch({ error: nameIssueText(t, name, issue) })
      return
    }
    const includeModules = state.copyIncludeModules
    patch({ copying: true, copyTargetName: null, copyValue: '', error: null })
    toast.info(t('common.startedInBackground'))
    api.profileCopy(target.name, name, { includeNodeModules: includeModules }).then(
      ({ copy }) => {
        patch({ copying: false, copyResult: copy, error: null })
        toast.ok(t('profiles.duplicate.done', { name: copy.name }))
        load()
      },
      (err) => {
        const text = profileErrorText(t, err)
        patch({ copying: false, error: text })
        toast.error(text)
      },
    )
  }

  const phase = profilesPanelPhase(state.profiles, state.loadError)
  const profileList = state.profiles ?? []
  const rows = sortProfilesForDisplay(profileList, {
    currentName: state.current,
    runningNames: state.running.map((r) => r.name),
  })
  const summary = summarizeProfiles(profileList)
  const incompleteCount = countIncompleteProfileCopies(profileList)
  const createIssue = state.createName.trim() === '' ? null : validateProfileNameInput(state.createName)
  const renameTarget = state.renameTargetName === null ? null : profileList.find((p) => p.name === state.renameTargetName) ?? null
  const deleteTarget = state.deleteTargetName === null ? null : profileList.find((p) => p.name === state.deleteTargetName) ?? null
  const stopTarget = state.stopTargetName === null ? null : state.running.find((r) => r.name === state.stopTargetName) ?? null
  const copyTarget = state.copyTargetName === null ? null : profileList.find((p) => p.name === state.copyTargetName) ?? null
  const launch = state.launchResult
  const launchBlocked = state.launchBlocked
  const launchBlockedReason = launchBlocked === null
    ? 'notWeb' as const
    : launchBlockReason({ name: launchBlocked, shape: profileList.find((p) => p.name === launchBlocked)?.shape ?? 'generic' })
  const copyResult = state.copyResult
  const copyDuration = copyResult === null ? '' : copyDurationText(copyResult.durationMs)

  return {
    state,
    subView: state.subView,
    detail,
    detailLoading,
    detailError,
    currentFormatVersion,
    patch,
    load,
    openDetail,
    closeDetail,
    doCreate,
    doRename,
    doDelete,
    doStop,
    doLaunch,
    doDuplicate,
    phase,
    profileList,
    rows,
    summary,
    incompleteCount,
    createIssue,
    renameTarget,
    deleteTarget,
    stopTarget,
    copyTarget,
    launch,
    launchBlocked,
    launchBlockedReason,
    copyResult,
    copyDuration,
  }
}

export type EnvironmentProfilesController = ReturnType<typeof useEnvironmentProfiles>
