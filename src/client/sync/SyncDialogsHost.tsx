import type { TranslateNS } from '../client-types.ts'
import type { SyncApi } from './sync-api.ts'
import { prepareClear } from './config-clear-guard.ts'
import { ChannelConfigDialog } from './ChannelConfigDialog.tsx'
import { ChannelClearConfirmDialog } from './ChannelClearConfirmDialog.tsx'
import { SyncSettingsDialog } from './SyncSettingsDialog.tsx'
import { SyncPushDialogs } from './SyncPushDialogs.tsx'
import { SyncDiffDialog } from './SyncDiffDialog.tsx'
import { SyncRestoreDialog } from './SyncRestoreDialog.tsx'
import { formOfSyncUiState, type SyncPanelController } from './use-sync-panel-controller.ts'

export interface SyncDialogsHostProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  ctrl: SyncPanelController
}

export function SyncDialogsHost({ api, t, cmT, ctrl }: SyncDialogsHostProps) {
  const {
    state, uiT, sectionName, chState, patchChannelOf,
    channelOpen, saveTick, clearTarget, setClearTarget,
    forcePush, setForcePush, settingsOpen, setSettingsOpen, settingsTab,
    sessionPickerNode, sessionInvPending, sessionInvFailed,
    saveQueueRef, dropPendingSave, onChannelCleared,
    runGithubStart, runGithubCancel, closeChannelDialog, onFormChange,
    closePushPreview, closePushReport, runPush,
    toggleSyncSection, setSessionsLimit, setSessionsInclude, setPluginDataSelection,
    setEncrypt, setPluginSwitch, setIncludeSecrets,
    persistEncryptPassword, persistDecryptPassword, clearSavedDecryptPassword,
    toggleAutosync, updateAutosyncInterval, updateAutosyncOptions,
    cloudIssues, pushView, githubView,
    diffOpen, setDiffOpen, restoreOpen, setRestoreOpen,
  } = ctrl

  return (
    <>
      <ChannelConfigDialog
        open={channelOpen}
        api={api}
        t={t}
        uiT={uiT}
        form={formOfSyncUiState(state)}
        cloudIssues={cloudIssues}
        busy={state.busy !== null}
        savingConfig={state.savingConfig}
        statusInfo={state.statusInfo}
        githubSignedIn={state.githubSignedIn}
        saveTick={saveTick}
        githubView={githubView}
        onClose={closeChannelDialog}
        onFormChange={onFormChange}
        onGithubStart={() => { void runGithubStart() }}
        onGithubCancel={() => { void runGithubCancel() }}
      />

      {clearTarget !== null && (
        <ChannelClearConfirmDialog
          open
          channel={clearTarget}
          api={api}
          t={t}
          beforeClear={() => prepareClear({ cancelPendingSave: () => dropPendingSave(true), isBusy: () => saveQueueRef.current.inFlight, busyMessage: t('channel.clearBusy') })}
          onCancel={() => { setClearTarget(null) }}
          onCleared={() => { onChannelCleared(clearTarget) }}
        />
      )}

      <SyncSettingsDialog
        open={settingsOpen}
        channel={state.channel}
        initialTab={settingsTab}
        t={t}
        cmT={cmT}
        uiT={uiT}
        sectionName={sectionName}
        catalog={state.catalog}
        catalogLoading={state.loading}
        catalogError={state.loadError}
        sections={chState.syncSections}
        sessionsLimit={chState.sessionsLimit}
        sessionsInclude={chState.sessionsInclude}
        pluginDataInclude={chState.pluginDataInclude}
        pluginAssetsInclude={chState.pluginAssetsInclude}
        customDataInclude={chState.customDataInclude}
        deletePlugins={chState.deletePlugins}
        installPlugins={chState.installPlugins}
        sessionNode={sessionPickerNode}
        sessionPending={sessionInvPending}
        sessionFailed={sessionInvFailed}
        loadPluginDataPreview={() => api.exportPreview(['plugins', 'pluginData', 'pluginAssets', 'customData'])}
        onToggleSection={(id, checked) => { toggleSyncSection(state.channel, id, checked) }}
        onSessionsLimit={(value) => { setSessionsLimit(state.channel, value) }}
        onSessionsInclude={(ids) => { setSessionsInclude(state.channel, ids) }}
        onPluginDataSelection={(nextSections, nextDataInclude, nextAssetsInclude, nextCustomDataInclude) => {
          setPluginDataSelection(state.channel, nextSections, nextDataInclude, nextAssetsInclude, nextCustomDataInclude)
        }}
        onTogglePluginSwitch={(key, next) => { setPluginSwitch(state.channel, key, next) }}
        busy={state.busy !== null}
        onToggleAutosync={(enabled) => { void toggleAutosync(state.channel, enabled) }}
        onUpdateAutosyncInterval={(interval) => { void updateAutosyncInterval(state.channel, interval) }}
        onUpdateAutosyncOptions={(patchOptions) => updateAutosyncOptions(state.channel, patchOptions)}
        settings={chState}
        {...(state.statusInfo?.pendingMerge === undefined ? {} : { pendingMerge: state.statusInfo.pendingMerge })}
        onToggleEncrypt={(next) => { setEncrypt(state.channel, next) }}
        onToggleIncludeSecrets={(next) => { setIncludeSecrets(state.channel, next) }}
        onPatchSettings={(patchSettings) => { patchChannelOf(state.channel, patchSettings) }}
        onPersistEncryptPassword={() => { void persistEncryptPassword(state.channel) }}
        onPersistDecryptPassword={() => { void persistDecryptPassword(state.channel) }}
        onClearSavedPassword={() => { clearSavedDecryptPassword(state.channel) }}
        onClose={() => { setSettingsOpen(false) }}
      />

      <SyncPushDialogs
        t={t}
        uiT={uiT}
        sectionName={sectionName}
        channel={state.channel}
        preview={state.pushPreview.preview}
        previewOpen={state.pushPreview.open}
        forcePush={forcePush}
        busy={state.busy === 'push'}
        pushReport={state.pushReport}
        reportView={pushView}
        latestSnapshot={chState.snapshots[0] ?? null}
        onClosePreview={closePushPreview}
        onForceChange={setForcePush}
        onConfirmPush={() => { void runPush() }}
        onCloseReport={closePushReport}
      />

      <SyncDiffDialog open={diffOpen} api={api} t={t} channel={state.channel} onClose={() => { setDiffOpen(false) }} />

      <SyncRestoreDialog
        open={restoreOpen}
        api={api}
        t={t}
        channel={state.channel}
        snapshots={chState.v2Snapshots}
        onClose={() => { setRestoreOpen(false) }}
      />
    </>
  )
}
