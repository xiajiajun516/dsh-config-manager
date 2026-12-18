/**
 * 环境页（2026-12 重构）—— 三子视图分段壳：**健康**（主视图）/ **档案** / **空间**。
 *
 * - 健康（`maintenance`）：`RecoveryPanel`（2×2 诊断概览 + 页内下钻 + 异常置顶处置）；
 * - 档案（`list`）：`EnvironmentProfilesView`（运行实例 + 新建 + 档案列表）；
 * - 空间（`space`）：`EnvironmentSpaceView`（磁盘占用与清理，全画布视口）。
 */
import type { ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import type { RecoveryPort } from '../../ui/types.ts'
import type { IncidentApi } from '../recovery/incident-api.ts'
import type { SyncApi } from '../sync/sync-api.ts'
import { Segmented } from '../common/primitives/ui.tsx'
import { Toolbar } from '../common/layout/index.ts'
import { RecoveryPanel } from '../recovery/RecoveryPanel.tsx'
import { useEnvironmentProfiles } from './use-environment-profiles.ts'
import { EnvironmentProfilesView } from './EnvironmentProfilesView.tsx'
import { EnvironmentSpaceView } from './EnvironmentSpaceView.tsx'
import css from '../config-manager.module.css'

export interface ProfilesPanelProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
}

export interface EnvironmentPanelProps extends ProfilesPanelProps {
  recoveryApi: RecoveryPort
  recoveryT: TranslateNS<'config-manager-recovery'>
  incidentApi: IncidentApi
  /** 环境 › 空间里的同步账本卡片需要同步命名空间的数据源与文案。 */
  syncApi?: SyncApi
  syncT?: TranslateNS<'config-manager-sync'>
}

export function EnvironmentPanel({ api, t, recoveryApi, recoveryT, incidentApi, syncApi, syncT }: EnvironmentPanelProps) {
  const ctrl = useEnvironmentProfiles(api, t)
  const { subView, patch } = ctrl

  return (
    <div className={css.viewBody}>
      <Toolbar
        filters={(
          <Segmented
            items={[
              { id: 'maintenance', label: t('environment.tab.health') },
              { id: 'list', label: t('environment.tab.profiles') },
              { id: 'space', label: t('environment.tab.space') },
            ]}
            active={subView}
            onChange={(id) => {
              patch({
                subView: id === 'list' ? 'list' : id === 'space' ? 'space' : 'maintenance',
              })
            }}
            ariaLabel={t('environment.title')}
          />
        )}
      />

      {subView === 'maintenance' && (
        <RecoveryPanel
          recoveryApi={recoveryApi}
          t={recoveryT}
          incidentApi={incidentApi}
          copyT={t}
          diskApi={api}
        />
      )}

      {subView === 'list' && (
        <EnvironmentProfilesView api={api} t={t} ctrl={ctrl} />
      )}

      {subView === 'space' && (
        <EnvironmentSpaceView api={api} syncApi={syncApi} syncT={syncT} />
      )}
    </div>
  )
}
