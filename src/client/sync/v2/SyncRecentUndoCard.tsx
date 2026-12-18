/**
 * 同步页「可撤销的同步操作」卡片：最近 5 条已提交账本事务。
 *
 * 每行给时间/分区/文件数/来源计数与代表路径；行内展开逐路径动作与按需 diff；
 * 撤销仍由 `SyncUndoDialog` 走预览→planId→确认。
 */
import { useCallback, useEffect, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Button } from '../../common/primitives/ui.tsx'
import { ErrorBanner } from '../../common/feedback/ErrorBanner.tsx'
import { SectionCard } from '../../common/layout/index.ts'
import { redact } from '../../../security/redaction.ts'
import type { SyncApi, SyncV2UndoTxSummary } from '../sync-api.ts'
import { SyncUndoDialog } from './SyncUndoDialog.tsx'
import { UndoList } from './SyncUndoRow.tsx'
import { unavailableReasonText } from './v2-labels.ts'

export interface SyncRecentUndoCardProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  /** 外部刷新锚点（如同步完成时间变化时自动刷新列表） */
  refreshKey: string | number
  busy: boolean
  onAfterUndo: () => void
  /** 打开账本全量子视图（只在还有下一页时显示入口） */
  onOpenAll: () => void
}

export function SyncRecentUndoCard({
  api,
  t,
  cmT,
  refreshKey,
  busy,
  onAfterUndo,
  onOpenAll,
}: SyncRecentUndoCardProps) {
  const [txs, setTxs] = useState<readonly SyncV2UndoTxSummary[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const answer = await api.listSyncV2UndoTxs({ limit: 5 })
      if (answer.available) {
        setTxs(answer.data.txs)
        setNextCursor(answer.data.nextCursor)
        setErrorText(null)
        return
      }
      // 未接线的宿主保持零噪音；其它读失败如实说明，绝不把「读不出」装成「没有可撤销项」。
      if (
        answer.reason === 'engine-not-implemented'
        || (answer.reason === 'state-unreadable' && (answer.detail ?? '').includes('capability-missing'))
      ) {
        setTxs([])
        setNextCursor(null)
        setErrorText(null)
        return
      }
      setErrorText(redact(unavailableReasonText(answer.reason, answer.detail, t)))
    } catch (err) {
      setErrorText(redact(err instanceof Error ? err.message : String(err)))
    }
  }, [api, t])

  useEffect(() => {
    void reload()
  }, [reload, refreshKey])

  if (txs.length === 0 && errorText === null) return null

  return (
    <>
      <SectionCard
        title={t('undo.recentTitle')}
        actions={nextCursor === null ? undefined : (
          <Button size="sm" onClick={onOpenAll}>{t('undo.viewAll')}</Button>
        )}
      >
        {errorText !== null && (
          <ErrorBanner
            error={errorText}
            onRetry={() => { void reload() }}
            t={api.t}
          />
        )}
        {txs.length > 0 && (
          <UndoList
            api={api}
            t={t}
            cmT={cmT}
            txs={txs}
            expandedId={expandedId}
            onToggle={(txId) => { setExpandedId((current) => (current === txId ? null : txId)) }}
            onUndo={(txId) => { setSelectedTxId(txId) }}
          />
        )}
      </SectionCard>
      <SyncUndoDialog
        open={selectedTxId !== null}
        txId={selectedTxId}
        api={api}
        t={t}
        onClose={() => { setSelectedTxId(null) }}
        onApplied={() => {
          void reload()
          onAfterUndo()
        }}
      />
    </>
  )
}
