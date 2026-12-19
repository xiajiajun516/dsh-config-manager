/**
 * 环境页 · 空间（2026-12 重构）：独立子视图承载磁盘占用与清理，吃满剩余画布高度。
 */
import { useState } from 'react'
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import type { SyncApi } from '../sync/sync-api.ts'
import { DiskUsageCard } from '../recovery/DiskUsageCard.tsx'
import { SyncLedgerSpaceCard } from './SyncLedgerSpaceCard.tsx'
import css from '../config-manager.module.css'

export interface EnvironmentSpaceViewProps {
  api: ConfigManagerApi
  /** 同步账本卡片的数据源；宿主未提供时该卡不出现（不编造数据）。 */
  syncApi?: SyncApi
  syncT?: TranslateNS<'config-manager-sync'>
}

export function EnvironmentSpaceView({ api, syncApi, syncT }: EnvironmentSpaceViewProps) {
  const [refreshToken, setRefreshToken] = useState(0)
  return (
    <div className={css.pageContent}>
      <DiskUsageCard api={api} fillViewport
        refreshToken={refreshToken}
        cleanupExtra={syncApi !== undefined && syncT !== undefined ? (
          <SyncLedgerSpaceCard
            syncApi={syncApi}
            syncT={syncT}
            onCleaned={() => { setRefreshToken((count) => count + 1) }}
          />
        ) : undefined}
      />
    </div>
  )
}
