/**
 * 环境页 · 空间（2026-12 重构）：独立子视图承载磁盘占用与清理，吃满剩余画布高度。
 */
import type { ConfigManagerApi } from '../api.ts'
import { DiskUsageCard } from '../recovery/DiskUsageCard.tsx'
import css from '../config-manager.module.css'

export interface EnvironmentSpaceViewProps {
  api: ConfigManagerApi
}

export function EnvironmentSpaceView({ api }: EnvironmentSpaceViewProps) {
  return (
    <div className={css.pageContent}>
      <DiskUsageCard api={api} fillViewport />
    </div>
  )
}
