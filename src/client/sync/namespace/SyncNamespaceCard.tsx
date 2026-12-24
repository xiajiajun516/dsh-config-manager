/**
 * 同步页「数据位置」卡：位于「同步概览」与通道卡之间。
 *
 * 单通道 = 一条紧凑行；多通道 = 同一张卡内按 Git → WebDAV → S3 → Gist 逐行列出所有已配置通道
 * （各自位置、状态徽标、blocked 精简原因与迁移入口；未配置通道不显示，不标「当前/活动」）。
 * 行展示模型与 blocked 文案映射在 `src/ui/sync-namespace/model.ts`，迁移弹窗流程状态机在
 * `src/ui/sync-namespace/flow.ts`；这里只渲染 + 装配迁移弹窗。
 */
import type { TranslateNS } from '../../client-types.ts'
import type { SyncApi } from '../sync-api.ts'
import { Banner, Badge, Button, Card, Chip } from '../../common/primitives/ui.tsx'
import { namespaceRowModel } from '../../../ui/sync-namespace/model.ts'
import { SyncNamespaceDialog } from './SyncNamespaceDialog.tsx'
import { SyncBaselineResetDialog } from './SyncBaselineResetDialog.tsx'
import { useSyncNamespace } from './use-sync-namespace.ts'
import { useSyncBaselineReset } from './use-sync-baseline-reset.ts'
import css from '../../config-manager.module.css'

export interface SyncNamespaceCardProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /** statusInfo.configured === true 时才展示/读取（未配置任何通道整卡不渲染） */
  enabled: boolean
  /** 变化时重读（配置保存成功 saveTick 等） */
  reloadKey: string
  /** 页面刷新信号（上升沿重读） */
  refreshSignal: boolean
  /** 成功推送/拉取后的显式刷新 token（变化即重读，不依赖上升沿） */
  refreshNonce?: number
  /** 迁移成功/已统一后刷新页面状态（loadStatus + 概览刷新） */
  onAfterMigrate: () => void
}

export function SyncNamespaceCard({ api, t, enabled, reloadKey, refreshSignal, refreshNonce, onAfterMigrate }: SyncNamespaceCardProps) {
  const namespace = useSyncNamespace(api, t, { enabled, reloadKey, refreshSignal, ...(refreshNonce === undefined ? {} : { refreshNonce }), onAfterMigrate })
  const reset = useSyncBaselineReset(api, t, () => { namespace.refresh(); onAfterMigrate() })
  const { status, views, errorDetail, checkingChannel, applyingChannel, dialog, dialogFocus } = namespace
  if (!enabled) return null

  const resetDialogNode = (
    <SyncBaselineResetDialog
      dialog={reset.dialog}
      t={t}
      focusTo={reset.dialogFocus.to}
      focusFallback={reset.dialogFocus.fallback}
      onConfirm={reset.confirmReset}
      onClose={reset.closeDialog}
    />
  )
  const dialogNode = (
    <>
      <SyncNamespaceDialog
        dialog={dialog}
        t={t}
        focusTo={dialogFocus.to}
        focusFallback={dialogFocus.fallback}
        onConfirm={namespace.confirmMigrate}
        onClose={namespace.closeDialog}
      />
      {resetDialogNode}
    </>
  )

  if (status === 'idle' || status === 'loading') {
    return (
      <div className={css.nsCardWrap} data-ns-card="" tabIndex={-1}>
        <Card className={css.nsCard} busy ariaLabel={t('syncV2.namespace.title')}>
          <div className={css.nsHead} aria-hidden="true">
            <span className={css.nsTitle}>{t('syncV2.namespace.title')}</span>
            <span className={`${css.skeletonBar} ${css.nsSkeleton}`} />
          </div>
        </Card>
        {dialogNode}
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className={css.nsCardWrap} data-ns-card="" tabIndex={-1}>
        <Card className={css.nsCard} role="region" ariaLabel={t('syncV2.namespace.title')}>
          <div className={css.nsHead}>
            <span className={css.nsTitle}>{t('syncV2.namespace.title')}</span>
            <span className={css.statusSpacer} />
            <Button size="sm" variant="ghost" onClick={namespace.refresh}>{t('common.retry')}</Button>
          </div>
          <div className={css.nsErrBody}>
            <Banner kind="error">
              <span>{t('syncV2.namespace.loadFailed')}</span>
              {errorDetail !== null && errorDetail !== '' && (
                <span className={css.cellMetaNoteText} title={errorDetail}>{errorDetail}</span>
              )}
            </Banner>
          </div>
        </Card>
        {dialogNode}
      </div>
    )
  }

  if (views.length === 0) return <>{dialogNode}</>

  return (
    <div className={css.nsCardWrap} data-ns-card="" tabIndex={-1}>
      <Card
        className={css.nsCard}
        role="region"
        ariaLabel={t('syncV2.namespace.title')}
        busy={checkingChannel !== null || applyingChannel !== null || reset.checkingChannel !== null || reset.applyingChannel !== null}
      >
        {views.map((view) => {
          const row = namespaceRowModel(view, t)
          const checkingThis = checkingChannel === row.channel
          const applyingThis = applyingChannel === row.channel
          const resetCheckingThis = reset.checkingChannel === row.channel
          const resetApplyingThis = reset.applyingChannel === row.channel
          const busy = checkingChannel !== null || applyingChannel !== null
            || reset.checkingChannel !== null || reset.applyingChannel !== null
          return (
            <div
              key={row.channel}
              className={css.nsRow}
              data-ns-channel={row.channel}
              data-mode={row.mode}
              data-tone={row.tone}
              title={row.hintTitle ?? row.locationTitle}
            >
              <span className={css.nsChannel}>{row.channelShort}</span>
              <div className={css.nsMain}>
                <div className={css.nsLine}>
                  <span className={css.nsLoc} title={row.locationTitle}>{row.location}</span>
                  {row.branchChip !== null && row.branchChipKey !== null && (
                    <span
                      className={css.nsChip}
                      title={row.branchChipTitleKey === null ? undefined : t(row.branchChipTitleKey)}
                    >
                      {t(row.branchChipKey)}
                    </span>
                  )}
                  {row.badgeKind === 'neutral'
                    ? <Chip>{t(row.badgeKey)}</Chip>
                    : <Badge kind={row.badgeKind}>{t(row.badgeKey)}</Badge>}
                </div>
                {row.hint !== null && (
                  <div className={css.nsHint} title={row.hintTitle ?? undefined}>{row.hint}</div>
                )}
              </div>
              <div className={css.nsAction}>
                {row.action.kind === 'migrate' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={checkingThis || applyingThis}
                    disabled={busy}
                    title={row.action.title}
                    onClick={() => { if (!busy) namespace.startMigrate(row.channel) }}
                  >
                    {checkingThis
                      ? t('syncV2.namespace.checking')
                      : applyingThis
                        ? t('syncV2.namespace.migrating')
                        : t(row.action.labelKey)}
                  </Button>
                )}
                {row.action.kind === 'blocked' && (
                  <Button size="sm" variant="ghost" disabled title={row.action.title}>
                    {t(row.action.labelKey)}
                  </Button>
                )}
                {row.action.kind === 'reset-baseline' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={resetCheckingThis || resetApplyingThis}
                    disabled={busy}
                    title={row.action.title}
                    data-ns-reset={row.channel}
                    onClick={() => { if (!busy) reset.startReset(row.channel) }}
                  >
                    {resetCheckingThis
                      ? t('syncV2.namespace.checking')
                      : resetApplyingThis
                        ? t('syncV2.namespace.resetApplying')
                        : t(row.action.labelKey)}
                  </Button>
                )}
              </div>
            </div>
          )
        })}
      </Card>
      {dialogNode}
    </div>
  )
}
