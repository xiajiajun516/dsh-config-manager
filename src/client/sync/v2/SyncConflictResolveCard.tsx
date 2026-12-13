/**
 * 同步页「未裁决冲突」三段式裁决卡片（BUG-11）。
 *
 * 克制表达：无未裁决冲突或后端未接线时不渲染（零噪音占位）。
 * 每次裁决必须携带 `list` 返回的 `planId`；盘面变化（HTTP 409 `plan-changed`）自动刷新列表。
 */
import { useCallback, useEffect, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Button } from '../../common/primitives/ui.tsx'
import { ErrorBanner } from '../../common/feedback/ErrorBanner.tsx'
import { RowList, SectionCard } from '../../common/layout/index.ts'
import { redact } from '../../../security/redaction.ts'
import type {
  SyncApi,
  SyncV2ConflictResolutionChoice,
  SyncV2ConflictSummary,
} from '../sync-api.ts'
import css from '../../config-manager.module.css'

export interface SyncConflictResolveCardProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  refreshKey: string | number
  busy: boolean
  onAfterResolve: () => void
}

export function SyncConflictResolveCard({
  api,
  t,
  refreshKey,
  busy,
  onAfterResolve,
}: SyncConflictResolveCardProps) {
  const [conflicts, setConflicts] = useState<readonly SyncV2ConflictSummary[]>([])
  const [resolvingPath, setResolvingPath] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const answer = await api.listSyncV2Conflicts()
      if (answer.available) {
        setConflicts(answer.data.conflicts)
      }
    } catch {
      // 读不到时静默保持空表，不阻断同步页主流程
    }
  }, [api])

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
        if (answer.detail === 'plan-changed') {
          setErrorText(t('v2Conflict.planChanged'))
          await reload()
          return
        }
        setErrorText(redact(answer.detail ?? t('v2Conflict.failed')))
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setErrorText(redact(msg))
      } finally {
        setResolvingPath(null)
      }
    },
    [api, onAfterResolve, reload, t],
  )

  if (conflicts.length === 0 && errorText === null) return null

  return (
    <SectionCard title={t('v2Conflict.title')}>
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
      {conflicts.length > 0 && (
        <RowList
          items={conflicts.map((item) => {
            const disabled = busy || resolvingPath !== null
            return {
              id: item.path,
              content: (
                <div>
                  <div className={css.mono}>{item.path}</div>
                  <div className={css.hint}>{item.reason}</div>
                </div>
              ),
              actions: (
                <>
                  {item.localHash !== null && (
                    <Button
                      size="sm"
                      disabled={disabled}
                      onClick={() => { void handleResolve(item, 'keep-local') }}
                    >
                      {t('v2Conflict.keepLocal')}
                    </Button>
                  )}
                  {item.remoteHash !== null && (
                    <Button
                      size="sm"
                      disabled={disabled}
                      onClick={() => { void handleResolve(item, 'use-remote') }}
                    >
                      {t('v2Conflict.useRemote')}
                    </Button>
                  )}
                  {item.localHash !== null && (
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={disabled}
                      onClick={() => { void handleResolve(item, 'delete') }}
                    >
                      {t('v2Conflict.delete')}
                    </Button>
                  )}
                </>
              ),
            }
          })}
        />
      )}
    </SectionCard>
  )
}
