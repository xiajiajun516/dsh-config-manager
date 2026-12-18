/**
 * 同步 tab 内的两个子视图宿主（冲突工作台 / 账本全量）。
 * 单独成文件是为了让 `SyncPanel.tsx` 只保留入口与子视图切换，不突破主文件行数棘轮。
 */
import type { TranslateNS } from '../../client-types.ts'
import type { SyncApi } from '../sync-api.ts'
import { SyncConflictWorkbench } from './SyncConflictWorkbench.tsx'
import { SyncUndoListPage } from './SyncUndoListPage.tsx'
import css from '../../config-manager.module.css'

export type SyncSubview = 'conflicts' | 'undo-all'

export interface SyncSubviewsProps {
  api: SyncApi
  t: TranslateNS<'config-manager-sync'>
  cmT: TranslateNS<'config-manager'>
  subview: SyncSubview
  refreshKey: string | number
  onBack: () => void
  /** 子视图完成裁决/撤销后刷新同步页状态（与主视图的 onAfterResolve / onAfterUndo 同一出口） */
  onAfterChange: () => void
}

export function SyncSubviews({
  api,
  t,
  cmT,
  subview,
  refreshKey,
  onBack,
  onAfterChange,
}: SyncSubviewsProps) {
  return (
    <div className={css.viewBody}>
      {subview === 'conflicts' ? (
        <SyncConflictWorkbench
          api={api}
          t={t}
          cmT={cmT}
          onBack={onBack}
          onAfterResolve={onAfterChange}
        />
      ) : (
        <SyncUndoListPage
          api={api}
          t={t}
          cmT={cmT}
          refreshKey={refreshKey}
          onBack={onBack}
          onAfterUndo={onAfterChange}
        />
      )}
    </div>
  )
}
