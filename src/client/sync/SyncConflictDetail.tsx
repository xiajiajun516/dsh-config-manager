/**
 * 冲突详情：冲突项的两方/三方对比。
 *
 *  - **有三方（含共同祖先）**：展示 本地 / 远端 / 共同祖先；
 *  - **只有两方（缺共同祖先，如 v1 导入快照比对）**：省略「共同祖先」行，只展示 本地 / 远端；
 *  - **仅有 diff 摘要**：直接展示 diff；
 *  - **全部读不出（如二进制文件无文本预览）**：给一条诚实提示，不留空白块。
 *
 * 零新 CSS：复用 `conflictDetail` / `conflictPreviewRow` / `conflictPreviewLabel` /
 * `conflictPreviewText` / `diffScroll`。
 */
import type { TranslateNS } from '../client-types.ts'
import { Banner } from '../common/primitives/ui.tsx'
import { redact } from '../../security/redaction.ts'
import { conflictHashRows, conflictPreviewSections, hasConflictPreview } from '../../ui/sync-conflict-preview.ts'
import type { ConflictPreviewInput } from '../../ui/sync-conflict-preview.ts'
import css from '../config-manager.module.css'

export interface SyncConflictDetailProps {
  t: TranslateNS<'config-manager-sync'>
  /** 宿主给的对比内容；`undefined` = 这一项没有可比内容 */
  conflict: ConflictPreviewInput | undefined
}

/** 单条冲突项的两方 / 三方对比。 */
export function SyncConflictDetail({ t, conflict }: SyncConflictDetailProps) {
  const readable = hasConflictPreview(conflict)
  // 只有当至少一侧（local/remote/ancestor）有值时才渲染分栏；
  // 缺共同祖先时自动降级为两方对比（省略 ancestor 栏），避免无意义的「共同祖先: —」。
  const allSections = conflictPreviewSections(conflict ?? {})
  const hasAnySide = allSections.some((s) => !s.absent)
  const visibleSections = hasAnySide
    ? allSections.filter((s) => !(s.side === 'ancestor' && s.absent))
    : []
  const hashRows = conflictHashRows(conflict)
  return (
    <div className={css.conflictDetail}>
      {readable ? (
        <div className={css.diffScroll}>
          {visibleSections.map((side) => (
            <div key={side.side} className={css.conflictPreviewRow}>
              <span className={css.conflictPreviewLabel}>
                {side.side === 'local' ? t('syncflow.conflictLocal')
                  : side.side === 'remote' ? t('syncflow.conflictRemote')
                    : t('syncflow.conflictAncestor')}
              </span>
              <pre className={css.conflictPreviewText}>{side.text === '' ? '—' : redact(side.text)}</pre>
            </div>
          ))}
          {conflict?.diff !== undefined && conflict.diff.trim() !== '' ? (
            <div className={css.conflictPreviewRow}>
              <span className={css.conflictPreviewLabel}>{t('syncflow.conflictDiff')}</span>
              <pre className={css.conflictPreviewText}>{redact(conflict.diff)}</pre>
            </div>
          ) : null}
        </div>
      ) : (
        // 连两方内容都拿不到时（例如二进制文件），诚实说明并展示可用三侧只读哈希。
        <>
          <Banner kind="info">{t('syncflow.conflictUnreadable')}</Banner>
          {hashRows.length > 0 ? (
            <div className={css.diffScroll}>
              {hashRows.map((row) => (
                <div key={row.side} className={css.conflictPreviewRow}>
                  <span className={css.conflictPreviewLabel}>
                    {row.side === 'local' ? t('syncflow.conflictLocal')
                      : row.side === 'remote' ? t('syncflow.conflictRemote')
                        : t('syncflow.conflictAncestor')}
                  </span>
                  <pre className={css.conflictPreviewText}>{row.shortHash}</pre>
                </div>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
