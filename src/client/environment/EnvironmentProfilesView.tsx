/**
 * 环境页 · 档案（2026-12 重构）：对齐新视觉体系的紧凑实例状态条 + 新建栏 + 档案卡片列表。
 *
 * 状态与异步动作集中在 `use-environment-profiles.ts`，详情/复制/改名/停止/删除弹窗在
 * `ProfileActionDialogs.tsx`，本组件只负责视图装配。
 */
import type { ChangeEvent } from 'react'
import { redact } from '../../security/redaction.ts'
import { DSH_PROFILE_LAUNCH_TIMEOUT_MS } from '../../profiles/dsh-profile-shared.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Empty, IconButton, StatusDot } from '../common/primitives/ui.tsx'
import { SectionCard } from '../common/layout/index.ts'
import { RefreshIcon } from '../common/primitives/Icon.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { ProgressBar } from '../common/feedback/ProgressBar.tsx'
import { MoreMenu } from '../common/primitives/MoreMenu.tsx'
import { SkeletonList } from '../common/feedback/Skeleton.tsx'
import { Select } from '../common/primitives/Select.tsx'
import {
  profileRowMenuItems, profileRowMenuLabelKey, profileRowMenuPatch, type ProfileRowMenuAction,
} from './profile-row-menu.ts'
import {
  canLaunchProfile, copyWarningKey, formatProfileTime, incompleteCopyFacts, incompleteCopyStartedAtText,
  isIncompleteProfileCopy, issueLabelKey, launchBlockReason, launchState, launchWarningKey,
  profileInstallCommand, profileRowAction, profileRowCapabilities, profileRowFacts, profileShapeLabelKey,
  profileVersionFacts, restartCommand, runningRecordFor, runningStartedAtText, sessionFormatRisk, suggestCopyName,
} from '../../ui/dsh-profiles-view.ts'
import { copyText, nameIssueText, type EnvironmentProfilesController } from './use-environment-profiles.ts'
import { ProfileActionDialogs } from './ProfileActionDialogs.tsx'
import css from '../config-manager.module.css'

export interface EnvironmentProfilesViewProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
  ctrl: EnvironmentProfilesController
}

export function EnvironmentProfilesView({ api, t, ctrl }: EnvironmentProfilesViewProps) {
  const {
    state, currentFormatVersion, patch, load, openDetail, doCreate, doLaunch,
    phase, profileList, rows, summary, incompleteCount, createIssue,
    renameTarget, deleteTarget, copyTarget, launch, launchBlocked, launchBlockedReason,
    copyResult, copyDuration,
  } = ctrl

  return (
    <div className={css.pageContent}>
      {/* ① 运行状态卡：紧凑的实例状态行 */}
      <SectionCard
        title={t('profiles.running.title')}
        badge={state.running.length === 0 ? <Badge kind="info">{t('profiles.running.none')}</Badge> : undefined}
        className={css.envProfileCard}
      >
        {state.running.length === 0 && (
          <div className={css.envRunningRow}>
            <StatusDot kind="idle" />
            <span className={css.kvKey}>{t('profiles.current')}</span>
            <span className={css.mono}>{state.current ?? '—'}</span>
          </div>
        )}
        {state.running.map((record) => {
          const startedAtText = runningStartedAtText(record.startedAt)
          return (
            <div key={record.name} className={css.envRunningRow}>
              <StatusDot kind="ok" />
              <span className={css.profileRowName + ' ' + css.mono} title={record.name}>{record.name}</span>
              <span className={css.cellMeta}>
                {record.port !== null && <>{t('profiles.running.port', { port: record.port })}{' · '}</>}
                {t(record.current ? 'profiles.running.originCurrent' : record.owned ? 'profiles.running.originOwned' : 'profiles.running.originExternal')}
                {startedAtText !== null && <>{' · '}{t('profiles.running.startedAt', { time: startedAtText })}</>}
              </span>
              <span className={css.statusSpacer} />
              {record.url !== null && <Button size="sm" href={record.url}>{t('profiles.running.open')}</Button>}
              {record.url === null && record.port !== null && (
                <Button size="sm" variant="ghost" onClick={() => { copyText(String(record.port), t) }}>
                  {t('profiles.running.copyPort')}
                </Button>
              )}
              {!record.current && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={state.stopping !== null}
                  title={record.owned ? t('profiles.stop.hint') : t('profiles.stop.hintExternal')}
                  loading={state.stopping === record.name}
                  onClick={() => { patch({ stopTargetName: record.name, error: null }) }}
                >
                  {t('profiles.stop')}
                </Button>
              )}
            </div>
          )
        })}
      </SectionCard>

      {launchBlocked !== null && (
        <Banner kind="warn">
          {launchBlockedReason === 'managed' ? (
            <div>{t('profiles.launch.managed', { name: launchBlocked })}</div>
          ) : (
            <>
              <div>{t('profiles.launch.notWeb', { name: launchBlocked })}</div>
              <div className={css.actionRow}>
                <code className={css.mono}>{restartCommand(launchBlocked)}</code>
                <Button size="sm" onClick={() => { copyText(restartCommand(launchBlocked), t) }}>
                  {t('profiles.copy')}
                </Button>
              </div>
            </>
          )}
        </Banner>
      )}
      {state.launching !== null && (
        <Banner kind="info">
          <ProgressBar event={{ stage: 'switching-profile', detail: state.launching }} active t={api.t} />
        </Banner>
      )}
      {launch !== null && launchState(launch) !== 'ready' && (
        <Banner kind="warn">
          <div>
            {t('profiles.launch.pending', { name: launch.name, port: launch.port, seconds: Math.round(DSH_PROFILE_LAUNCH_TIMEOUT_MS / 1000) })}
          </div>
          <div className={css.kvRow}>
            <span className={css.kvKey}>{t('profiles.launch.log')}</span>
            <span className={css.kvValue}><span className={css.mono}>{launch.logFile}</span></span>
          </div>
          {launch.warnings.map((warning) => (
            <div key={warning} className={css.hint}>{t(launchWarningKey(warning))}</div>
          ))}
          <div className={css.actionRow}>
            <Button size="sm" variant="ghost" onClick={() => { patch({ launchResult: null }) }}>{t('common.close')}</Button>
          </div>
        </Banner>
      )}

      {copyResult !== null && (
        <Banner kind={copyResult.warnings.length > 0 ? 'warn' : 'ok'}>
          <div>{t('profiles.duplicate.done', { name: copyResult.name })}</div>
          {copyDuration !== '' && <div className={css.hint}>{t('profiles.duplicate.duration', { duration: copyDuration })}</div>}
          {copyResult.warnings.map((warning) => (
            <div key={warning}>
              <div>{t(copyWarningKey(warning))}</div>
              <div className={css.actionRow}>
                <code className={css.mono}>{profileInstallCommand(copyResult.name)}</code>
                <Button size="sm" onClick={() => { copyText(profileInstallCommand(copyResult.name), t, 'profiles.duplicate.copiedInstall') }}>
                  {t('profiles.copy')}
                </Button>
              </div>
            </div>
          ))}
          <div className={css.actionRow}>
            <Button size="sm" variant="ghost" onClick={() => { patch({ copyResult: null }) }}>{t('common.close')}</Button>
          </div>
        </Banner>
      )}

      {/* ② 新建档案栏：单行紧凑排布 */}
      <SectionCard
        title={t('profiles.create.title')}
        tooltip={t('profiles.create.hint')}
        className={css.envProfileCard}
      >
        <div className={css.envCreateRow}>
          <input
            type="text"
            className={css.input + ' ' + css.envCreateInput}
            placeholder={t('profiles.create.placeholder')}
            aria-label={t('profiles.create.nameLabel')}
            value={state.createName}
            onChange={(e: ChangeEvent<HTMLInputElement>) => { patch({ createName: e.target.value }) }}
          />
          <Select
            ariaLabel={t('profiles.create.templateLabel')}
            value={state.createTemplate}
            onChange={(next) => { patch({ createTemplate: next }) }}
            options={state.templates.map((template) => ({
              value: template.id,
              label: `${template.id} — ${template.bundles.join(' + ')}`,
            }))}
          />
          <Button variant="primary" loading={state.creating} disabled={state.createName.trim() === '' || createIssue !== null} onClick={doCreate}>
            {t('profiles.create.action')}
          </Button>
        </div>
        {createIssue !== null && <span className={css.formError}>{nameIssueText(t, state.createName.trim(), createIssue)}</span>}
      </SectionCard>

      {/* ③ 档案列表 */}
      {phase === 'loading' && <SkeletonList label={t('profiles.loading')} />}
      {phase === 'error' && (
        <ErrorBanner error={redact(state.loadError ?? t('common.unknownError'))} onRetry={load} t={api.t} />
      )}
      {phase === 'ready' && profileList.length === 0 && <Empty>{t('profiles.empty')}</Empty>}
      {phase === 'ready' && profileList.length > 0 && (
        <>
          <div className={css.listHeaderRow}>
            <span className={css.groupLabel} title={t('profiles.subtitle')}>{t('profiles.list.title')}</span>
            <span className={css.cellMeta}>
              {t('profiles.list.count', { count: summary.total })}
              {incompleteCount > 0 && <> · {t('profiles.list.incompleteCount', { count: incompleteCount })}</>}
            </span>
            <IconButton icon={<RefreshIcon size={13} />} label={t('profiles.refresh')} onClick={load} />
          </div>
          <div className={css.snapshotList} role="list" aria-label={t('profiles.list.title')}>
            {rows.map((profile) => {
              const facts = profileRowFacts(profile)
              const incomplete = isIncompleteProfileCopy(profile)
              const caps = profileRowCapabilities(profile)
              const copyFacts = incomplete ? incompleteCopyFacts(profile) : null
              const copyStartedText = copyFacts === null ? null : incompleteCopyStartedAtText(copyFacts.startedAt)
              const runningRecord = runningRecordFor(state.running, profile.name)
              const rowAction = profileRowAction(profile.name, state.running)
              const version = profileVersionFacts(profile)
              const formatRisk = sessionFormatRisk(profile, currentFormatVersion)
              return (
                <div key={profile.name} className={css.profileRow} role="listitem" data-selected={profile.name === state.selectedName ? '' : undefined}>
                  <div className={css.profileRowHeader}>
                    <button type="button" className={css.profileRowMain} title={incomplete ? t('profiles.incomplete.hint') : undefined} onClick={() => { openDetail(profile) }}>
                      <span className={css.profileRowTitle}>
                        <span className={`${css.mono} ${css.profileRowName}`}>{profile.name}</span>
                        <span className={css.badgeRow}>
                          {profile.isCurrent
                            ? <Badge kind="ok">{t('profiles.current')}</Badge>
                            : runningRecord !== undefined && runningRecord.port === null
                              ? <Badge kind="info">{t('profiles.running.badgePlain')}</Badge>
                              : null}
                          {runningRecord !== undefined && runningRecord.port !== null && (
                            <Badge kind="info">{t('profiles.running.portBadge', { port: runningRecord.port })}</Badge>
                          )}
                          <Badge kind={incomplete ? 'warn' : 'info'}>{t(profileShapeLabelKey(profile))}</Badge>
                          {formatRisk !== 'none' && (
                            <Badge kind={formatRisk === 'newer' ? 'warn' : 'error'}>
                              {t(formatRisk === 'newer' ? 'profiles.format.newer' : 'profiles.format.older')}
                            </Badge>
                          )}
                          {profile.issues.map((issue) => (
                            <Badge key={issue} kind="error">{t(issueLabelKey(issue))}</Badge>
                          ))}
                        </span>
                      </span>
                      <span className={css.profileRowMeta}>
                        {incomplete && copyFacts !== null
                          ? (
                            <>
                              {copyFacts.copiedFrom !== null && <>{t('profiles.incomplete.from', { name: copyFacts.copiedFrom })}{' · '}</>}
                              {copyStartedText !== null && <>{t('profiles.incomplete.startedAt', { time: copyStartedText })}{' · '}</>}
                              {copyFacts.dir !== null && t('profiles.incomplete.dir', { path: redact(copyFacts.dir) })}
                            </>
                          )
                          : (
                            <>
                              {version.dshVersion !== null && <>{t('profiles.version.dsh', { version: version.dshVersion })}{' · '}</>}
                              {version.sessionFormatVersion !== null && <>{t('profiles.version.format', { version: String(version.sessionFormatVersion) })}{' · '}</>}
                              {t('profiles.row.summary', { bundles: facts.bundles, patch: facts.patchEntries, deps: facts.deps })}
                              {profile.updatedAtMs !== null && ` · ${t('profiles.updatedAt', { time: formatProfileTime(profile.updatedAtMs) })}`}
                            </>
                          )}
                      </span>
                    </button>
                    <span className={css.actionRow} data-inline>
                      {caps.launchOrStop && rowAction === 'stop' && runningRecord !== undefined && (
                        <Button
                          size="sm"
                          title={runningRecord.owned ? t('profiles.stop.hint') : t('profiles.stop.hintExternal')}
                          loading={state.stopping === profile.name}
                          disabled={state.stopping !== null}
                          onClick={() => { patch({ stopTargetName: runningRecord.name, error: null }) }}
                        >
                          {t('profiles.stop')}
                        </Button>
                      )}
                      {caps.launchOrStop && rowAction === 'launch' && (
                        <Button
                          size="sm"
                          variant="primary"
                          title={canLaunchProfile(profile) ? t('profiles.launch.hint') : launchBlockReason(profile) === 'managed' ? t('profiles.launch.managed', { name: profile.name }) : t('profiles.launch.notWeb', { name: profile.name })}
                          loading={state.launching === profile.name}
                          disabled={state.launching !== null || state.stopping !== null}
                          onClick={() => { doLaunch(profile) }}
                        >
                          {t('profiles.launch')}
                        </Button>
                      )}
                      <MoreMenu
                        mode="command"
                        label={t('profiles.rowMenu.label')}
                        items={profileRowMenuItems(caps).map((item) => ({
                          id: item.id,
                          label: t(profileRowMenuLabelKey(item.id)),
                          danger: item.danger,
                        }))}
                        disabled={state.copying || state.stopping !== null || state.launching !== null}
                        onSelect={(id) => {
                          patch(profileRowMenuPatch(id as ProfileRowMenuAction, {
                            name: profile.name,
                            copyName: suggestCopyName(profile.name, profileList.map((p) => p.name)),
                            hasNodeModules: profile.hasNodeModules,
                          }))
                        }}
                      />
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      <ProfileActionDialogs api={api} ctrl={ctrl} t={t} />

      {state.error !== null && renameTarget === null && deleteTarget === null && copyTarget === null && (
        <Banner kind="error">{redact(state.error)}</Banner>
      )}
    </div>
  )
}
