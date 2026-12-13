/**
 * 同步页「最近同步操作」撤销卡片：列出已提交可撤销事务并提供三段式「撤销」入口。
 *
 * 克制表达：无已提交可撤销事务或后端未接线时不渲染（零噪音占位）。
 */
import { useCallback, useEffect, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Button } from '../../common/primitives/ui.tsx'
import { RowList, SectionCard } from '../../common/layout/index.ts'
import { summarizeUndoTxPaths } from '../../../ui/sync-v2/undo-view.ts'
import { formatDateTime } from '../history-model.ts'
import type { SyncApi, SyncV2UndoTxSummary } from '../sync-api.ts'
import { SyncUndoDialog } from './SyncUndoDialog.tsx'
import css from '../../config-manager.module.css'

export interface SyncRecentUndoCardProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /** 外部刷新锚点（如同步完成时间变化时自动刷新列表） */
  refreshKey: string | number
  busy: boolean
  onAfterUndo: () => void
}

export function SyncRecentUndoCard({ api, t, refreshKey, busy, onAfterUndo }: SyncRecentUndoCardProps) {
  const [txs, setTxs] = useState<readonly SyncV2UndoTxSummary[]>([])
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)

  const reload = useCallback(async () => {
    try {
      const answer = await api.listSyncV2UndoTxs(8)
      if (answer.available) {
        setTxs(answer.data.txs)
      }
    } catch {
      // 读不到时静默保持空表，不阻断同步页主流程
    }
  }, [api])

  useEffect(() => {
    void reload()
  }, [reload, refreshKey])

  if (txs.length === 0 && selectedTxId === null) return null

  return (
    <>
      {txs.length > 0 && (
        <SectionCard title={t('undo.recentTitle')}>
          <RowList
            items={txs.map((tx) => {
              const summary = summarizeUndoTxPaths(tx.paths, tx.objectCount)
              const subtitle = summary.moreCount > 0
                ? `${summary.preview} · ${t('undo.morePaths', { count: String(summary.moreCount) })}`
                : summary.preview
              return {
                id: tx.txId,
                content: (
                  <div>
                    <div>
                      {tx.at !== null ? formatDateTime(tx.at) : tx.txId}
                      {' · '}
                      {t('undo.txCount', { count: String(tx.objectCount) })}
                    </div>
                    {subtitle !== '' && <div className={`${css.hint} ${css.mono}`}>{subtitle}</div>}
                  </div>
                ),
                actions: (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() => { setSelectedTxId(tx.txId) }}
                  >
                    {t('undo.action')}
                  </Button>
                ),
              }
            })}
          />
        </SectionCard>
      )}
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
