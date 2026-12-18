/**
 * 冲突工作台行的证据面板内容：按需加载真实三方证据。
 *
 * 由行内的 `Collapse` 包裹：首次展开后才挂载并请求，收起时保留内容以便播放收尾动画。
 */
import { useEffect, useState } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Banner } from '../../common/primitives/ui.tsx'
import { redact } from '../../../security/redaction.ts'
import type { SyncV2ConflictSummary } from '../../../sync/v2/view-types.ts'
import type { SyncV2ConflictView } from '../../../ui/sync-v2/read-models.ts'
import { conflictViewToPreviewInput } from '../../../ui/sync-v2/conflict-view.ts'
import { SyncConflictDetail } from '../SyncConflictDetail.tsx'
import { unavailableReasonText } from './v2-labels.ts'
import type { SyncApi } from '../sync-api.ts'
import css from '../../config-manager.module.css'

type EvidenceState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly view: SyncV2ConflictView }
  | { readonly kind: 'error'; readonly text: string }

export interface SyncConflictEvidenceProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  item: SyncV2ConflictSummary
  expanded: boolean
}

export function SyncConflictEvidence({ api, t, item, expanded }: SyncConflictEvidenceProps) {
  const [state, setState] = useState<EvidenceState>({ kind: 'loading' })

  useEffect(() => {
    if (!expanded) return
    let alive = true
    setState({ kind: 'loading' })
    void (async () => {
      try {
        const answer = await api.getSyncV2Conflict(item.path)
        if (!alive) return
        if (answer.available) {
          setState({ kind: 'ready', view: answer.data })
          return
        }
        setState({ kind: 'error', text: unavailableReasonText(answer.reason, answer.detail, t) })
      } catch (error) {
        if (!alive) return
        setState({ kind: 'error', text: error instanceof Error ? error.message : String(error) })
      }
    })()
    return () => { alive = false }
  }, [api, expanded, item.path, t])

  return (
    <>
      {state.kind === 'loading' && (
        <div className={css.conflictWbEvidenceLoading}>{t('v2Conflict.evidenceLoading')}</div>
      )}
      {state.kind === 'error' && (
        <Banner kind="warn">
          {t('v2Conflict.evidenceFailed')}{t('common.labelSeparator')}{redact(state.text)}
        </Banner>
      )}
      {state.kind === 'ready' && (
        <SyncConflictDetail t={t} conflict={conflictViewToPreviewInput(state.view)} />
      )}
    </>
  )
}
