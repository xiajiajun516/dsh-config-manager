/**
 * 环境页 · 空间（2026-12-21 重构）：统一「占用与删除」单卡页面，吃满剩余画布高度。
 */
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import type { SyncApi } from '../sync/sync-api.ts'
import { DiskUsageCard } from '../recovery/DiskUsageCard.tsx'
import css from '../config-manager.module.css'

export interface EnvironmentSpaceViewProps {
  api: ConfigManagerApi
  /** 同步账本卡片的数据源；宿主未提供时该卡不出现（不编造数据）。 */
  syncApi?: SyncApi
  syncT?: TranslateNS<'config-manager-sync'>
}

export function EnvironmentSpaceView({ api, syncApi, syncT }: EnvironmentSpaceViewProps) {
  return (
    <div className={css.pageContent}>
      <DiskUsageCard api={api} fillViewport syncApi={syncApi} syncT={syncT} />
    </div>
  )
}
