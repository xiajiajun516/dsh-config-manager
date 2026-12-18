/**
 * 同步页「未裁决冲突」卡片。
 *
 * - 0 条不渲染（零噪音）；只统计 `open`，`resolved-pending` 不算未裁决。
 * - 1–5 条：保留逐行处理（人话类型 + 当前可用动作）+ 进入冲突工作台查看证据的入口。
 * - >5 条：只渲染摘要（类型汇总、涉及分区、示例路径）与「处理 N 项冲突」入口，
 *   不再把上千行冲突平铺在同步页上。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Badge, Button } from '../../common/primitives/ui.tsx'
import { ErrorBanner } from '../../common/feedback/ErrorBanner.tsx'
import { RowList, SectionCard } from '../../common/layout/index.ts'
import { sectionLabeler } from '../../common/data/section-labels.ts'
import { redact } from '../../../security/redaction.ts'
import { conflictResolveFailureKey, conflictResolveFailureText, unavailableReasonText } from './v2-labels.ts'
import { CONFLICT_CHOICE_LABEL_KEYS, CONFLICT_KIND_LABEL_KEYS, conflictChoiceHintKey } from './conflict-labels.ts'
import {
  availableConflictChoices,
  conflictKindKeyOf,
  openConflicts,
  summarizeConflictKinds,
} from '../../../ui/sync-v2/conflict-view.ts'
import type {
  SyncApi,
  SyncV2ConflictResolutionChoice,
  SyncV2ConflictSummary,
} from '../sync-api.ts'
import { SyncV2UnavailableError } from '../sync-api.ts'
import css from '../../config-manager.module.css'

export interface SyncConflictResolveCardProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  refreshKey: string | number
  busy: boolean
  onAfterResolve: () => void
  /** 打开「未裁决冲突」工作台子视图 */
  onOpenWorkbench: () => void
}

export function SyncConflictResolveCard({
  api,
  t,
  cmT,
  refreshKey,
  busy,
  onAfterResolve,
  onOpenWorkbench,
}: SyncConflictResolveCardProps) {
  const [conflicts, setConflicts] = useState<readonly SyncV2ConflictSummary[]>([])
  const [resolvingPath, setResolvingPath] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const answer = await api.listSyncV2Conflicts()
      if (answer.available) {
        setConflicts(answer.data.conflicts)
        return
      }
      // engine-not-implemented 是本构建的常态（未接线），保持零噪音；其它原因如实说明。
      if (answer.reason !== 'engine-not-implemented') {
        setErrorText(redact(unavailableReasonText(answer.reason, answer.detail, t)))
      }
    } catch (err) {
      // 读不到冲突列表本身也是失败，不能静默装作「没有冲突」。
      setErrorText(redact(err instanceof Error ? err.message : String(err)))
    }
  }, [api, t])

  useEffect(() => {
    void reload()
  }, [reload, refreshKey])

  const handleResolve = useCallback(
    async (item: SyncV2ConflictSummary, choice: SyncV2ConflictResolutionChoice) => {
      setResolvingPath(item.path)
      setErrorText(null)
      try {
        const answer = await api.resolveSyncV2Conflict(item.path, choice, item.planId)
        if (answer.available) {
          await reload()
          onAfterResolve()
          return
        }
        const key = conflictResolveFailureKey(answer)
        if (key === 'v2Conflict.planChanged') {
          setErrorText(t(key))
          await reload()
          return
        }
        if (key === 'v2Conflict.reason.notFound') {
          setErrorText(conflictResolveFailureText(answer, t))
          await reload()
          return
        }
        setErrorText(redact(conflictResolveFailureText(answer, t)))
      } catch (err) {
        const msg = err instanceof SyncV2UnavailableError
          ? unavailableReasonText(err.unavailableReason, err.detail, t)
          : err instanceof Error ? err.message : String(err)
        setErrorText(redact(msg))
      } finally {
        setResolvingPath(null)
      }
    },
    [api, onAfterResolve, reload, t],
  )

  const open = useMemo(() => openConflicts(conflicts), [conflicts])
  const sectionName = useMemo(() => sectionLabeler(cmT), [cmT])

  if (open.length === 0 && errorText === null) return null

  const summary = open.length > 5
  const kindCounts = summarizeConflictKinds(open)
  const sections = [...new Set(open.map((item) => item.sectionId).filter((id): id is NonNullable<typeof id> => id !== undefined))]
    .map((id) => sectionName(id))
  const sectionText = sections.length > 0 ? sections.join(t('common.listSeparator')) : t('v2Conflict.unknownSection')

  return (
    <SectionCard
      title={t('v2Conflict.title')}
      badge={open.length > 0 ? <Badge kind="warn">{t('v2Conflict.pendingBadge', { n: String(open.length) })}</Badge> : undefined}
      actions={open.length > 0 && !summary ? (
        <Button size="sm" onClick={onOpenWorkbench}>{t('v2Conflict.openWorkbench')}</Button>
      ) : undefined}
    >
      {errorText !== null && (
        <ErrorBanner
          error={errorText}
          onRetry={() => {
            setErrorText(null)
            void reload()
          }}
          t={api.t}
        />
      )}
      {summary && open.length > 0 && (
        <div className={css.conflictCardSummary}>
          <div className={css.categoryDesc}>
            {kindCounts.length === 1
              ? t(CONFLICT_KIND_LABEL_KEYS[kindCounts[0]!.kind])
              : t('v2Conflict.mixedKinds', { n: String(kindCounts.length) })}
          </div>
          <div className={css.hint}>
            {t('v2Conflict.summaryDetail', {
              sections: sectionText,
              path: open[0]!.path,
              n: String(open.length),
            })}
          </div>
          <div className={css.conflictCardActions}>
            <Button variant="primary" size="sm" onClick={onOpenWorkbench}>
              {t('v2Conflict.processAll', { n: String(open.length) })}
            </Button>
          </div>
        </div>
      )}
      {!summary && open.length > 0 && (
        <RowList
          items={open.map((item) => {
            const disabled = busy || resolvingPath !== null
            const choices = availableConflictChoices(item)
            return {
              id: item.path,
              content: (
                <div>
                  <div className={css.mono}>{item.path}</div>
                  <div className={css.hint}>{t(CONFLICT_KIND_LABEL_KEYS[conflictKindKeyOf(item)])}</div>
                </div>
              ),
              actions: (
                <>
                  {choices.map((choice) => {
                    const hintKey = conflictChoiceHintKey(choice, item)
                    return (
                      <Button
                        key={choice}
                        size="sm"
                        variant={choice === 'delete' ? 'danger' : 'ghost'}
                        disabled={disabled}
                        title={hintKey === null ? undefined : t(hintKey)}
                        onClick={() => { void handleResolve(item, choice) }}
                      >
                        {t(CONFLICT_CHOICE_LABEL_KEYS[choice])}
                      </Button>
                    )
                  })}
                </>
              ),
            }
          })}
        />
      )}
    </SectionCard>
  )
}
