/**
 * 宿主同步分区选择缓存与密码槽位辅助（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import type { SelectionView } from '../routes/context.ts'
import { credentialRef } from '../routes/route-support.ts'
import type { SectionId } from '../schema/types.ts'
import { SYNC_CHANNELS, type SyncTransportType } from '../sync/sync-config.ts'
import { makeSyncCredentialViews, type SyncPasswordViews, type SyncScopeCredentialPort } from '../sync/sync-scope-boot.ts'
import type { SyncScope } from '../sync/sync-scope.ts'
import {
  AUTO_SYNC_OPT_IN_SECTIONS,
  defaultSyncSelection,
  effectiveSections,
  OPT_IN_SYNC_SECTIONS,
  readAllSyncSelections,
  readAllSyncSelectionsSync,
  readSyncSelection,
  type SyncSelection,
} from '../sync/sync-selection.ts'

export interface SyncSelectionCache {
  selectionCache: Partial<Record<SyncTransportType, SyncSelection>>
  ensureSelectionLoaded: (channel: SyncTransportType) => Promise<SyncSelection>
  resolveSyncPassword: (ref: string) => Promise<string | undefined>
  syncPasswordConfigured: SyncPasswordViews['syncPasswordConfigured']
  syncCredentialsByChannelView: SyncPasswordViews['syncCredentialsByChannelView']
  selectionView: (channel: SyncTransportType) => Promise<SelectionView>
  selectionViewByChannel: () => Promise<Record<SyncTransportType, SelectionView>>
  selectionOptInSections: (channel: SyncTransportType, onlyAuto?: boolean) => SectionId[]
}

export function createSyncSelectionCache(
  syncDir: string,
  credentials: SyncScopeCredentialPort,
  syncScope: SyncScope,
): SyncSelectionCache {
  const selectionCache: Partial<Record<SyncTransportType, SyncSelection>> = {}
  const seededSelections = readAllSyncSelectionsSync(syncDir)
  for (const channel of SYNC_CHANNELS) selectionCache[channel] = seededSelections[channel]

  const ensureSelectionLoaded = async (channel: SyncTransportType): Promise<SyncSelection> => {
    const cached = selectionCache[channel]
    if (cached !== undefined) return cached
    try {
      const sel = await readSyncSelection(syncDir, channel)
      selectionCache[channel] = sel
      return sel
    } catch {
      const fallback = defaultSyncSelection()
      selectionCache[channel] = fallback
      return fallback
    }
  }

  const resolveSyncPassword = async (ref: string): Promise<string | undefined> => {
    try {
      const resolved = await credentials.resolve(credentialRef(ref))
      const value = resolved?.value
      return typeof value === 'string' && value !== '' ? value : undefined
    } catch {
      return undefined
    }
  }

  const { syncPasswordConfigured, syncCredentialsByChannelView } = makeSyncCredentialViews(credentials, syncScope.profile)

  const toSelectionView = (sel: SyncSelection): SelectionView => ({
    mode: sel.mode,
    sections: sel.sections,
    sessionsLimit: sel.sessionsLimit,
    sessionsInclude: sel.sessionsInclude,
    ...(sel.pluginDataInclude === undefined ? {} : { pluginDataInclude: sel.pluginDataInclude }),
    ...(sel.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: sel.pluginAssetsInclude }),
    ...(sel.customDataInclude === undefined ? {} : { customDataInclude: sel.customDataInclude }),
    encrypt: sel.encrypt,
    includeSecrets: sel.includeSecrets,
    deletePlugins: sel.deletePlugins,
    installPlugins: sel.installPlugins,
  })

  const selectionView = async (channel: SyncTransportType): Promise<SelectionView> =>
    toSelectionView(await ensureSelectionLoaded(channel))

  const selectionViewByChannel = async (): Promise<Record<SyncTransportType, SelectionView>> => {
    const all = await readAllSyncSelections(syncDir)
    const out = {} as Record<SyncTransportType, SelectionView>
    for (const channel of SYNC_CHANNELS) {
      selectionCache[channel] = all[channel]
      out[channel] = toSelectionView(all[channel])
    }
    return out
  }

  const selectionOptInSections = (channel: SyncTransportType, onlyAuto = false): SectionId[] => {
    const sel = selectionCache[channel]
    if (sel === undefined) return []
    const sections = effectiveSections(sel)
    if (sections === undefined) return []
    const allowed = onlyAuto ? AUTO_SYNC_OPT_IN_SECTIONS : OPT_IN_SYNC_SECTIONS
    return sections.filter((id) => allowed.includes(id) && !(channel === 'gist' && id === 'customData'))
  }

  return {
    selectionCache,
    ensureSelectionLoaded,
    resolveSyncPassword,
    syncPasswordConfigured,
    syncCredentialsByChannelView,
    selectionView,
    selectionViewByChannel,
    selectionOptInSections,
  }
}
