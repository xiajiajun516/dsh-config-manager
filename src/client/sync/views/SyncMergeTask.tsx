/**
 * 「从远端合并到本机」任务页（2026-11-30：从 Modal 搬到任务面板）。
 *
 * 为什么搬：用户要求「和导出页面一样」—— 原来它是深色 Modal 卡（`maxHeight: 85vh`），
 * 正文再套一层 72vh 的滚动盒，长列表要滚三层才看得到底部按钮；卡片深色底也盖住了页面。
 * 现在由 `TaskShell` 承载：标题 + ← 返回 + `.taskBody` 整页滚动，正文没有卡片底色、
 * 没有高度上限，分区组之间是 `.conflictList` 的 8px 间距（与导入决策页同一套）。
 *
 * 状态归属不变：会话、逐项决策、回滚开关都住在 run-store 的 sync 切片里，
 * 本组件只装配（不 `useState` 任何流程状态）—— 所以关页再回来决策还在，
 * `SyncPanel` 打开它只是一次 `task` patch，不搬运数据。
 */
import { useSyncExternalStore } from 'react'
import type { SectionId } from '../../../schema/types.ts'
import type { SyncApi } from '../api/sync-api.ts'
import type { TranslateNS } from '../../client-types.ts'
import { sectionLabeler } from '../../common/data/section-labels.ts'
import { runStore } from '../../run-store.ts'
import type { SyncStoreSlice } from '../../run-store.ts'
import { SyncConfirmView } from './SyncConfirmView.tsx'

export interface SyncMergeTaskProps {
  api: SyncApi
  /** sync 命名空间字典（向导文案） */
  t: TranslateNS<'config-manager-sync'>
  /** 页面级字典（分区显示名走它，与同步页其他列表一致） */
  cmT: TranslateNS<'config-manager'>
  /** 关页 = 取消这次确认（清会话；已写入的分区不受影响） */
  onClose: () => void
}

/**
 * 只写内存的提交入口（与 `SyncPanel` 的 `commit` 同口径）。
 *
 * 为什么要 `patchSyncPasswords`：持久化白名单把密码字段落成空串（安全不变量），
 * 任何一次 patch 都会把在途的 token/webdav 密码从切片里清掉 —— 这里改的是确认页的
 * 采纳状态，与密码无关，所以必须把在途值原样写回内存。
 */
function patchSync(p: Partial<SyncStoreSlice>): void {
  const current = runStore.getSnapshot().sync
  const next = { ...current, ...p }
  runStore.patch({ sync: next })
  runStore.patchSyncPasswords({ token: next.token, webdavPassword: next.webdavPassword })
}

export function SyncMergeTask({ api, t, cmT, onClose }: SyncMergeTaskProps) {
  const state = useSyncExternalStore(runStore.subscribe, runStore.getSnapshot)
  const session = state.sync.confirmSession
  const sectionName = sectionLabeler(cmT)

  // 会话已在别处清掉（取消 / 关页后的收尾）：本页没有内容可渲染，由调用方关面板
  if (session === null) return null

  return (
    <SyncConfirmView
      api={api}
      syncSessionId={session.syncSessionId}
      items={session.items}
      needsReview={session.needsReview}
      compatibility={session.compatibility}
      t={t}
      decisions={state.sync.confirmDecisions}
      onDecisionsChange={(d) => { patchSync({ confirmDecisions: d }) }}
      rollbackOnError={state.sync.rollbackOnError}
      onRollbackChange={(v) => { patchSync({ rollbackOnError: v }) }}
      onCancel={() => {
        // 取消 = 会话作废（SyncConfirmView 已调 api.cancel 释放宿主侧会话）+ 清本机这份快照 + 关面板。
        // 顺序必须「先清会话再关页」：面板关闭由 task 决定，会话残留会让下次进来直接看到上一次的清单。
        patchSync({ confirmSession: null, confirmDecisions: null })
        onClose()
      }}
      onRollbackDone={() => { patchSync({ lastRestoreId: null }) }}
      sectionName={(id) => sectionName(id as SectionId)}
    />
  )
}
