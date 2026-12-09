/**
 * 冲突详情（SY-11）：一处分区的三方对比 + 对象级对比的**诚实占位**。
 *
 * 从 `SyncConfirmView` 的内联块抽出来（2026-12-09）：那段 `hasConflictPreview` 为假时
 * **整块不渲染**，用户看到的是「这一项没有内容」，而事实是「读不出」。抽出来之后两件事各有落点：
 *
 *  - **读得出**：三段全文（本地 / 远端 / 共同祖先）+ diff，全按 `conflictPreviewSections` 的固定顺序；
 *  - **读不出**：一句「三方内容读不出」，不留空白 —— 空白会被读成「没冲突内容」，
 *    而这一项恰恰是**有**冲突、只是文本拿不到。
 *
 * 对象级逐字段对比（Mockup 的 `sha256:7d10…` 三块）**数据源不存在**（F-3）：
 * 装配点 `src/sync/v2/engine/assemble.ts:17-19` 明写只接分区级 pendingMerge，pending 分区返回
 * `conflict-undetermined`。所以这一块按裁决显示「暂无数据源」并说明原因，
 * **不画三个假的哈希、也不画点了没用的复选框**。
 *
 * 零新 CSS：三段用 `conflictDetail` / `conflictPreviewRow` / `conflictPreviewLabel` /
 * `conflictPreviewText` / `diffScroll`，都是既有类。
 */
import type { TranslateNS } from '../../client-types.ts'
import { Banner } from '../../common/primitives/ui.tsx'
import { redact } from '../../../security/redaction.ts'
import { conflictPreviewSections, hasConflictPreview } from '../../../ui/sync/sync-conflict-preview.ts'
import type { ConflictPreviewInput } from '../../../ui/sync/sync-conflict-preview.ts'
import css from '../../config-manager.module.css'

export interface SyncConflictDetailProps {
  t: TranslateNS<'config-manager-sync'>
  /** 宿主给的三方内容；`undefined` = 这一项没有可比内容 */
  conflict: ConflictPreviewInput | undefined
}

/** 一处分区的三方对比。 */
export function SyncConflictDetail({ t, conflict }: SyncConflictDetailProps) {
  const readable = hasConflictPreview(conflict)
  return (
    <div className={css.conflictDetail}>
      {readable ? (
        <div className={css.diffScroll}>
          {conflictPreviewSections(conflict ?? {}).map((side) => (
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
        // 读不出就说读不出：不留空白框（那会被读成「这一项没有内容」）。
        <Banner kind="info">{t('syncflow.conflictUnreadable')}</Banner>
      )}
      {/*
        对象级逐字段对比：**恒为暂无数据源**（F-3 已裁）。
        为什么不隐藏这一块：Mockup 里它是这一屏的主要内容之一，隐藏会让人以为
        「产品压根没这个概念」；而显示「暂无数据源 + 为什么」能让人知道该等什么。
        也不放「看三方」按钮 —— 入口通向一个恒空的视图，比没有入口更糟。
      */}
      <div className={css.conflictPreviewRow}>
        <span className={css.conflictPreviewLabel}>{t('syncflow.conflictObjectLevel')}</span>
        <span className={css.hint}>{t('syncflow.conflictNoSource')}</span>
      </div>
    </div>
  )
}
