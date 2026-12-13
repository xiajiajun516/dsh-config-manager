/**
 * 「数据面说不出话」的统一样子（Sync 2.0 视图层）。
 *
 * 为什么三块视图共用这一个组件：`SyncV2Result` 的 unavailable 分支是**判别联合的另一半**，
 * 每块视图各写一遍就会出现三种措辞、三种颜色，甚至某一块忘了处理（把读不出来画成空列表）。
 * 这里只做一件事：原因码 → 字典键，诊断碎片（ASCII 机器码）单独用 `<code>` 露出，绝不与文案混排。
 */

import type { TranslateNS } from '../../client-types.ts'
import { Banner } from '../../common/primitives/ui.tsx'
import css from '../../config-manager.module.css'
import { unavailableReasonKey } from './v2-labels.ts'
import type { SyncV2Unavailable } from '../../../ui/sync-v2/availability.ts'

export interface SyncV2UnavailableNoteProps {
  /** 判别联合的 unavailable 分支（`data` 在这一支上根本不存在，所以不可能被误当数据渲染）。 */
  answer: SyncV2Unavailable
  t: TranslateNS<'config-manager-sync'>
}

/** 一条「读不到」的横幅：原因用字典，诊断用等宽原文。 */
export function SyncV2UnavailableNote({ answer, t }: SyncV2UnavailableNoteProps) {
  return (
    <Banner kind="warn">
      <span>{t(unavailableReasonKey(answer.reason))}</span>
      {answer.detail === undefined ? null : <code className={css.v2Detail}>{answer.detail}</code>}
    </Banner>
  )
}
