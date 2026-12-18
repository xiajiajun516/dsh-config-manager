/**
 * 账本行列表（卡片与全量页共用）：代表路径 + 时间/分区/文件数/来源计数。
 *
 * 交互与产物库行一致：
 * - 整行（行头 + 卡片空白）点击即可展开/收起；行内动作区与详情面板阻止冒泡；
 * - 右侧箭头按钮是键盘/读屏入口（aria-expanded + aria-controls）；
 * - 展开详情走 `Collapse` 的 grid-template-rows 过渡（与产物库同节奏），
 *   始终挂在行头下方、横跨整行，因此动画期间撤销按钮也不移动。
 */
import { useId } from 'react'
import type { TranslateNS } from '../../client-types.ts'
import { Badge, Button } from '../../common/primitives/ui.tsx'
import { ExpandChevron } from '../../common/primitives/Icon.tsx'
import { Collapse } from '../../common/primitives/Motion.tsx'
import { sectionLabel } from '../../common/data/section-labels.ts'
import type { SyncV2UndoTxSummary } from '../../../sync/v2/view-types.ts'
import type { SyncApi } from '../sync-api.ts'
import { formatDateTime } from '../history-model.ts'
import { SyncUndoDetail } from './SyncUndoDetail.tsx'
import { UNDO_SOURCE_BADGE_KIND, UNDO_SOURCE_LABEL_KEYS, UNDO_SOURCE_ORDER } from './undo-labels.ts'
import css from '../../config-manager.module.css'

export interface UndoListProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  txs: readonly SyncV2UndoTxSummary[]
  expandedId: string | null
  onToggle: (txId: string) => void
  onUndo: (txId: string) => void
  ariaLabel?: string
}

export function UndoList({
  api,
  t,
  cmT,
  txs,
  expandedId,
  onToggle,
  onUndo,
  ariaLabel,
}: UndoListProps) {
  if (txs.length === 0) return null
  return (
    <div
      className={css.rowList}
      role={ariaLabel !== undefined ? 'list' : undefined}
      aria-label={ariaLabel}
    >
      {txs.map((tx) => (
        <UndoRow
          key={tx.txId}
          api={api}
          t={t}
          cmT={cmT}
          tx={tx}
          expanded={expandedId === tx.txId}
          onToggle={onToggle}
          onUndo={onUndo}
        />
      ))}
    </div>
  )
}

interface UndoRowProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  tx: SyncV2UndoTxSummary
  expanded: boolean
  onToggle: (txId: string) => void
  onUndo: (txId: string) => void
}

function UndoRow({ api, t, cmT, tx, expanded, onToggle, onUndo }: UndoRowProps) {
  const detailId = useId()
  const when = tx.at === null ? tx.txId : formatDateTime(tx.at)
  const section = tx.sectionId === null ? t('undo.unknownSection') : sectionLabel(tx.sectionId, cmT)
  const toggleLabel = expanded ? t('undo.collapse') : t('undo.expand')
  const toggle = (): void => { onToggle(tx.txId) }
  return (
    <div
      className={`${css.rowListItem} ${css.undoRow}`}
      role="listitem"
      data-expanded={expanded ? '' : undefined}
      onClick={toggle}
    >
      <div className={css.undoRowHead}>
        <div className={css.undoRowMain}>
          <span className={css.undoPaths}>
            {tx.paths.map((path) => (
              <span key={path} className={`${css.mono} ${css.undoPath}`} title={path}>{path}</span>
            ))}
          </span>
          <span className={css.undoMetaRow}>
            <span className={css.undoMetaWhen}>{when}</span>
            <span>·</span>
            <span className={css.undoMetaSection}>{section}</span>
            <span>·</span>
            <span>{t('undo.fileCount', { n: String(tx.objectCount) })}</span>
            {UNDO_SOURCE_ORDER.filter((source) => tx.sourceCounts[source] > 0).map((source) => (
              <Badge key={source} kind={UNDO_SOURCE_BADGE_KIND[source]}>
                {t(UNDO_SOURCE_LABEL_KEYS[source])} {tx.sourceCounts[source]}
              </Badge>
            ))}
          </span>
        </div>
        <div className={css.undoRowActions} onClick={(event) => { event.stopPropagation() }}>
          <Button size="sm" onClick={() => { onUndo(tx.txId) }}>
            {t('undo.action')}
          </Button>
          <button
            type="button"
            className={css.undoExpandButton}
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={toggleLabel}
            title={toggleLabel}
            onClick={toggle}
          >
            <ExpandChevron open={expanded} size={14} />
          </button>
        </div>
      </div>
      <Collapse open={expanded} id={detailId} className={css.undoRowDetail}>
        <div
          className={css.undoRowDetailInner}
          onClick={(event) => { event.stopPropagation() }}
        >
          <SyncUndoDetail api={api} t={t} txId={tx.txId} />
        </div>
      </Collapse>
    </div>
  )
}
