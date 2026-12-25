/**
 * 差异预览的**装配层**（持有状态、发请求）。
 *
 * 分工（与 `SyncV2Section` 同款）：本文件管「什么时候取数、当前筛哪一类、失败在哪一步」，
 * 展示交给无状态的 `SyncDiffView`。`view-01` 那条守卫（v2 视图不许自持状态）因此不会被破。
 *
 * 取数只经类型化 api 类（`SyncApi.previewDiff`），本文件不出现 `fetch`。
 *
 * 失败分三段说，因为下一步处置完全不同：
 *  - 请求阶段：网络 / 超时 / 应答不是 JSON → 重试；
 *  - 应答阶段：宿主回的不是数据面信封（反代页 / 老宿主 / 路径被占）→ 别当成「引擎未实现」；
 *  - 数据面阶段：`available:false` + 原因码 → 交给 `SyncV2UnavailableNote` 说人话。
 */
import { useCallback, useEffect, useState } from 'react'
import type { TranslateNS } from '../client-types.ts'
import { Banner, Button, Spinner } from '../common/primitives/ui.tsx'
import { Modal } from '../common/primitives/Modal.tsx'
import { redact } from '../../security/redaction.ts'
import css from '../config-manager.module.css'
import type { SyncApi, SyncDiffFetch } from './sync-api.ts'
import type { SyncV2Result } from '../../ui/sync-v2/availability.ts'
import type { SyncV2ConflictView, SyncV2DiffView } from '../../ui/sync-v2/read-models.ts'
import type { SyncDiffFilter } from '../../ui/sync-diff.ts'
import type { SyncChannel } from './sync-view.ts'
import { SyncDiffView } from './SyncDiffView.tsx'
import { SyncV2UnavailableNote } from './v2/SyncV2UnavailableNote.tsx'

export interface SyncDiffDialogProps {
  open: boolean
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  /** issue #223：目标通道（缺省走活动通道兼容旧调用） */
  channel?: SyncChannel
  onClose: () => void
}

/** 三态：读着 / 读到了（信封可能是 available 或 unavailable）/ 读不到。 */
type DiffPanelState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly answer: SyncV2Result<SyncV2DiffView> }
  | { readonly kind: 'failed'; readonly stage: 'request-failed'; readonly detail: string }
  | { readonly kind: 'failed'; readonly stage: 'shape-mismatch'; readonly status: number }

type ConflictInspectState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly path: string }
  | { readonly kind: 'ready'; readonly path: string; readonly answer: SyncV2Result<SyncV2ConflictView> }
  | { readonly kind: 'error'; readonly path: string; readonly message: string }

/** 差异预览弹窗（只读；打开即取一次，重试再取一次，无轮询）。 */
export function SyncDiffDialog({ open, api, t, channel, onClose }: SyncDiffDialogProps) {
  const [state, setState] = useState<DiffPanelState>({ kind: 'loading' })
  const [filter, setFilter] = useState<SyncDiffFilter>('all')
  const [conflictState, setConflictState] = useState<ConflictInspectState>({ kind: 'idle' })

  const load = useCallback(async (): Promise<void> => {
    setState({ kind: 'loading' })
    setConflictState({ kind: 'idle' })
    const result: SyncDiffFetch = await api.previewDiff(channel)
    if (result.stage === 'answer') {
      setState({ kind: 'ready', answer: result.answer })
      return
    }
    if (result.stage === 'request-failed') {
      setState({ kind: 'failed', stage: 'request-failed', detail: result.detail })
      return
    }
    setState({ kind: 'failed', stage: 'shape-mismatch', status: result.status })
  }, [api, channel])

  const inspectConflict = useCallback(async (path: string): Promise<void> => {
    setConflictState({ kind: 'loading', path })
    try {
      const answer = await api.getSyncV2Conflict(path)
      setConflictState({ kind: 'ready', path, answer })
    } catch (err) {
      setConflictState({
        kind: 'error',
        path,
        message: redact(err instanceof Error ? err.message : String(err)),
      })
    }
  }, [api])

  // 每次打开都重新取：差异是「此刻的事实」，缓存下来就会让人对着上一轮的结果决策。
  useEffect(() => {
    if (!open) return
    setFilter('all')
    void load()
  }, [open, load])

  const retry = (): void => { void load() }

  return (
    <Modal open={open} onClose={onClose} title={t('syncflow.diffTitle')} size="lg">
      <Modal.Header
        title={t('syncflow.diffTitle')}
        closeLabel={t('common.close')}
        onClose={onClose}
      />
      <Modal.Body scroll>
        <div className={css.diffModalBody}>
          {state.kind === 'loading' && (
            <div className={css.diffLoading}>
              <Spinner label={t('syncflow.diffLoading')} />
            </div>
          )}
          {state.kind === 'failed' && state.stage === 'request-failed' && (
            <>
              <Banner kind="error">{t('syncflow.diffStageRequest')}</Banner>
              {/* 诊断碎片是宿主/网络给的原文，渲染前过 redact（与全仓错误口径一致） */}
              <div className={css.categoryDesc}>{redact(state.detail)}</div>
            </>
          )}
          {state.kind === 'failed' && state.stage === 'shape-mismatch' && (
            <Banner kind="error">{t('syncflow.diffStageShape', { status: String(state.status) })}</Banner>
          )}
          {state.kind === 'ready' && (
            state.answer.available ? (
              <>
                <SyncDiffView
                  view={state.answer.data}
                  filter={filter}
                  onFilter={setFilter}
                  onInspectConflict={(path) => { void inspectConflict(path) }}
                  t={t}
                />
                {conflictState.kind === 'loading' && (
                  <div className={css.diffLoading}>
                    <Spinner label={conflictState.path} />
                  </div>
                )}
                {conflictState.kind === 'error' && (
                  <Banner kind="error">{redact(conflictState.message)}</Banner>
                )}
                {conflictState.kind === 'ready' && (
                  conflictState.answer.available ? (
                    <div className={css.diffConflictCard}>
                      <div className={css.diffConflictRow}>
                        <span className={css.diffConflictLabel}>{t('syncflow.conflictObjectLevel')}</span>
                        <span className={`${css.mono} ${css.diffConflictValue}`} title={redact(conflictState.answer.data.path)}>
                          {redact(conflictState.answer.data.path)}
                        </span>
                      </div>
                      <div className={css.diffConflictRow}>
                        <span className={css.diffConflictLabel}>{t('syncflow.conflictLocal')}</span>
                        <span className={`${css.mono} ${css.diffConflictValue}`} title={conflictState.answer.data.local?.hash ?? '—'}>
                          {conflictState.answer.data.local?.hash ?? '—'}
                        </span>
                      </div>
                      <div className={css.diffConflictRow}>
                        <span className={css.diffConflictLabel}>{t('syncflow.conflictRemote')}</span>
                        <span className={`${css.mono} ${css.diffConflictValue}`} title={conflictState.answer.data.remote?.hash ?? '—'}>
                          {conflictState.answer.data.remote?.hash ?? '—'}
                        </span>
                      </div>
                      <div className={css.diffConflictRow}>
                        <span className={css.diffConflictLabel}>{t('syncflow.conflictAncestor')}</span>
                        <span className={`${css.mono} ${css.diffConflictValue}`} title={conflictState.answer.data.ancestor?.hash ?? '—'}>
                          {conflictState.answer.data.ancestor?.hash ?? '—'}
                        </span>
                      </div>
                    </div>
                  ) : (
                    <SyncV2UnavailableNote answer={conflictState.answer} t={t} />
                  )
                )}
              </>
            ) : (
              <>
                <Banner kind="warn">{t('syncflow.diffStageData')}</Banner>
                <SyncV2UnavailableNote answer={state.answer} t={t} />
              </>
            )
          )}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="ghost" onClick={retry}>{t('syncflow.diffRetry')}</Button>
        <Button variant="primary" onClick={onClose}>{t('common.close')}</Button>
      </Modal.Footer>
    </Modal>
  )
}
