/**
 * 账本事务的行内详情：逐路径当时动作/来源/当前撤销判定 + 按需加载的 before→after 差异。
 * 只读；撤销仍走 `SyncUndoDialog` 的三段式确认。
 */
import { useCallback, useEffect, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Badge, Banner, Button } from '../../common/primitives/ui.tsx'
import { ExpandChevron } from '../../common/primitives/Icon.tsx'
import { redact } from '../../../security/redaction.ts'
import type { SyncV2UndoDetail, SyncV2UndoDiff, SyncV2UndoDetailEntry } from '../../../sync/v2/view-types.ts'
import type { SyncApi } from '../sync-api.ts'
import { unavailableReasonText } from './v2-labels.ts'
import {
  UNDO_ACTION_LABEL_KEYS,
  UNDO_SOURCE_BADGE_KIND,
  UNDO_SOURCE_LABEL_KEYS,
  undoDecisionIsWarning,
  undoDecisionLabelKey,
  undoDiffReasonKey,
} from './undo-labels.ts'
import css from '../../config-manager.module.css'

export interface SyncUndoDetailProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  txId: string
}

type DetailState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly detail: SyncV2UndoDetail }
  | { readonly kind: 'error'; readonly text: string }

type DiffState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly path: string }
  | { readonly kind: 'ready'; readonly path: string; readonly diff: SyncV2UndoDiff }
  | { readonly kind: 'error'; readonly path: string; readonly text: string }

function diffLineClass(kind: 'hunk' | 'context' | 'add' | 'del'): string {
  switch (kind) {
    case 'add':
      return css.undoDiffAdd ?? ''
    case 'del':
      return css.undoDiffDel ?? ''
    case 'hunk':
      return css.undoDiffHunk ?? ''
    default:
      return css.undoDiffContext ?? ''
  }
}

export function SyncUndoDetail({ api, t, txId }: SyncUndoDetailProps) {
  const [state, setState] = useState<DetailState>({ kind: 'loading' })
  const [expandedPath, setExpandedPath] = useState<string | null>(null)
  const [diffState, setDiffState] = useState<DiffState>({ kind: 'idle' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let alive = true
    setState({ kind: 'loading' })
    setExpandedPath(null)
    setDiffState({ kind: 'idle' })
    void (async () => {
      try {
        const answer = await api.getSyncV2UndoDetail(txId)
        if (!alive) return
        if (answer.available) {
          setState({ kind: 'ready', detail: answer.data })
          return
        }
        setState({ kind: 'error', text: unavailableReasonText(answer.reason, answer.detail, t) })
      } catch (error) {
        if (!alive) return
        setState({ kind: 'error', text: redact(error instanceof Error ? error.message : String(error)) })
      }
    })()
    return () => { alive = false }
  }, [api, t, txId, reloadKey])

  const loadDiff = useCallback(async (path: string): Promise<void> => {
    setDiffState({ kind: 'loading', path })
    try {
      const answer = await api.getSyncV2UndoDiff(txId, path)
      if (answer.available) {
        setDiffState({ kind: 'ready', path, diff: answer.data })
        return
      }
      setDiffState({ kind: 'error', path, text: unavailableReasonText(answer.reason, answer.detail, t) })
    } catch (error) {
      setDiffState({ kind: 'error', path, text: redact(error instanceof Error ? error.message : String(error)) })
    }
  }, [api, t, txId])

  const toggleEntry = (entry: SyncV2UndoDetailEntry): void => {
    if (expandedPath === entry.path) {
      setExpandedPath(null)
      return
    }
    setExpandedPath(entry.path)
    void loadDiff(entry.path)
  }

  if (state.kind === 'loading') {
    return <div className={css.undoDetailNote}>{t('undo.detail.loading')}</div>
  }
  if (state.kind === 'error') {
    return (
      <div className={css.undoDetail}>
        <Banner kind="error">
          {t('undo.detailFailed')}{t('common.labelSeparator')}{redact(state.text)}
          {' '}
          <Button variant="ghost" size="sm" onClick={() => { setReloadKey((n) => n + 1) }}>
            {t('undo.retry')}
          </Button>
        </Banner>
      </div>
    )
  }
  const detail = state.detail
  if (detail.entries.length === 0) {
    return <div className={css.undoDetailNote}>{t('undo.detail.empty')}</div>
  }
  return (
    <div className={css.undoDetail}>
      <div className={css.undoDetailHead}>
        <span>{t('undo.detailTitle')}</span>
        <span>{t('undo.fileCount', { n: String(detail.objectCount) })}</span>
      </div>
      <div className={css.undoDetailScroll}>
        {detail.entries.map((entry) => {
          const open = expandedPath === entry.path
          const showDiff = open && diffState.kind !== 'idle' && diffState.path === entry.path ? diffState : null
          return (
            <div key={entry.path} className={css.undoDetailRow}>
              <button
                type="button"
                className={css.undoDetailToggle}
                aria-expanded={open}
                onClick={() => { toggleEntry(entry) }}
              >
                {UNDO_SOURCE_LABEL_KEYS[entry.source] !== UNDO_ACTION_LABEL_KEYS[entry.action] && (
                  <Badge kind={UNDO_SOURCE_BADGE_KIND[entry.source]}>{t(UNDO_SOURCE_LABEL_KEYS[entry.source])}</Badge>
                )}
                <Badge kind="info">{t(UNDO_ACTION_LABEL_KEYS[entry.action])}</Badge>
                <span className={`${css.mono} ${css.undoDetailPath}`} title={redact(entry.path)}>{redact(entry.path)}</span>
                <span className={undoDecisionIsWarning(entry.undo) ? `${css.undoDetailStatus} ${css.undoDetailStatusWarn}` : css.undoDetailStatus}>
                  {t(undoDecisionLabelKey(entry.undo))}
                </span>
                <ExpandChevron open={open} size={14} />
              </button>
              {showDiff !== null && (
                <div className={css.undoDiff}>
                  {showDiff.kind === 'loading' && (
                    <div className={css.undoDetailNote}>{t('undo.diff.loading')}</div>
                  )}
                  {showDiff.kind === 'error' && (
                    <div className={css.undoDetailNote}>
                      {t('undo.diffFailed')}{t('common.labelSeparator')}{redact(showDiff.text)}
                    </div>
                  )}
                  {showDiff.kind === 'ready' && (
                    showDiff.diff.available ? (
                      <>
                        {showDiff.diff.before === 'absent' && (
                          <div className={css.undoDetailNote}>{t('undo.diff.created')}</div>
                        )}
                        {showDiff.diff.after === 'absent' && (
                          <div className={css.undoDetailNote}>{t('undo.diff.deleted')}</div>
                        )}
                        {showDiff.diff.lines.length === 0 && (
                          <div className={css.undoDetailNote}>{t('undo.diff.empty')}</div>
                        )}
                        {showDiff.diff.lines.map((line, index) => (
                          <div key={`${entry.path}:${index}`} className={`${css.undoDiffLine} ${diffLineClass(line.kind)}`}>
                            {line.kind === 'hunk' ? redact(line.text) : `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${redact(line.text)}`}
                          </div>
                        ))}
                        {showDiff.diff.truncated && (
                          <div className={css.undoDetailNote}>{t('undo.diff.truncated')}</div>
                        )}
                      </>
                    ) : (
                      <div className={css.undoDetailNote}>{t(undoDiffReasonKey(showDiff.diff.reason))}</div>
                    )
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
