/**
 * 同步设置弹窗（2026-11-14 用户要求：同步分区 / 加密与密钥导出 / 解密密码三块从通道卡
 * 收进**一个**弹窗 —— 三块各自成卡会把一条通道撑成四张卡，整页读成清单）。
 *
 * 为什么是页签而不是单页竖排：12 个分区勾选已经占满 720 画布的首屏，安全设置与自动同步的
 * 四项策略会被挤到滚动区外 —— 用户点「设置」想改加密时必须先滚过所有分区。页签让每页
 * 首屏见底、高度稳定。
 *
 * 2026-11-14 二次收口（用户三条要求）：① 自动同步与「加密与密码」**合成一页**（三个页签
 * 减到两个 —— 它们都是「这条通道的策略」，原本分两页只是历史遗留）；② 原先挂在「插件」分区
 * 勾选框下的「跟随远端删除插件」搬进这一页（它是策略，不是分区内容）；③ 页面布局按 Stitch
 * 稿 D-39 重排成**行式设置行**（标签左 / 控件右 / 行高 34 / 0.5px 行线），三段的段头各带
 * 自己的开关或状态。
 *
 * 2026-11-14 三次收口（用户要求）：本弹窗**两页的 ⓘ 全部移除**，页签「自动同步与密码」改名「设置」——
 * 说明文案不再挂在图标里，界面只留设置本身（DESIGN.md §7 的「只留能改变用户决定的信息」）。
 *
 * 约定同其余渲染段（t42）：只接收「渲染所需的数据 + 回调」；React 状态、副作用与网络调用
 * 仍在 SyncPanel（单一状态源），可测纯逻辑在 src/ui/sync-settings-view.ts。
 *
 * P0-3：逐会话勾选与自动应用分区仍是**同一个 Modal 内的视图切换**（不嵌套第二个 Modal —— 双 overlay
 * 会与宿主遮罩互相打架，关闭语义也会变得含糊），会话清单复用 ContentPicker。
 * 2026-11-28 补充：这两个子视图的内容组件**不得自带 Modal** —— 视图切换时若根元素从 `<Modal>` 换成
 * 别的组件，Radix 会整棵重挂并重播遮罩/卡片入场动画，观感是「先关掉设置弹窗、再开一个」（用户反馈
 * 「打开自动应用分区时闪一下」）。子视图只产出 `Modal.Body` + `Modal.Footer`。
 */
import { useEffect, useId, useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { ExportUnit } from '../../core/types.ts'
import type { SectionId } from '../../schema/types.ts'
import { Badge, Banner, Button, Checkbox, Empty, Spinner, Switch } from '../common/primitives/ui.tsx'
import { SearchInput } from '../common/controls/index.ts'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import type { ConfigManagerKey } from '../locales.ts'
import {
  PLUGIN_TREE_CHILD_SECTIONS,
  buildBackupAreaTree,
  combineTreeCheckStates,
  type BackupAreaTreeLeaf,
  type ExportGroup,
} from '../../ui/backup-schedule.ts'
import { formatBytes } from '../../ui/report.ts'
import { redact } from '../../security/redaction.ts'
import { runStore } from '../run-store.ts'
import { Modal } from '../common/primitives/Modal.tsx'
import { ContentPicker } from '../common/data/ContentPicker.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import { tailWeightedEllipsis, type SelectionSection } from '../../ui/selection-model.ts'
import type { ExportPreviewResponse } from '../api.ts'
import {
  initialSessionPicks,
  isSyncPluginAreaSection,
  isSyncPluginAreaUnitChecked,
  pickedSessionIds,
  sessionPickerSelection,
  syncPluginAreaGroupState,
  syncPluginAreaSectionState,
  syncChannelCarriesSecrets,
  toggleSyncPluginAreaSection,
  toggleSyncPluginAreaUnits,
  type SyncPluginAreaSection,
} from '../../ui/sync-settings-view.ts'
import type { SyncChannelSettingsPatch } from '../../ui/sync-settings-view.ts'
import type { UiT } from '../../ui/i18n.ts'
import {
  DEFAULT_SYNC_SESSIONS_LIMIT,
  GIST_LARGE_SECTION_HINT_KEY,
  autosyncEffectiveOptions,
  isManualOnlySyncSection,
  isSectionUnsupportedOnChannel,
  manualSyncOnlySectionIds,
  syncSectionGroups,
} from './sync-view.ts'
import type { ChannelSyncState, SyncChannel, SyncSectionOption } from './sync-view.ts'
import { SyncSecuritySection } from './SyncSecuritySection.tsx'
import { AutosyncCard } from './AutosyncCard.tsx'
import { AutoApplyPickerDialog } from './AutoApplyPickerDialog.tsx'
import type { AutosyncAutoApplyTier, AutosyncConflictPolicy, AutosyncInterval } from './sync-api.ts'
import css from '../config-manager.module.css'

/** 弹窗内的两个页签：同步内容 / 设置（一条通道的策略全在这一页；2026-11-14 由「自动同步与密码」改名）。 */
type SyncSettingsTab = 'content' | 'settings'

/** 分组标题字典键（与 ContentPicker / BackupSectionsPicker 同一套键，确保三处弹窗分组名一致且中英双语对齐）。 */
const SYNC_GROUP_TITLE_KEY: Record<ExportGroup, ConfigManagerKey> = {
  general: 'group.general',
  ai: 'group.ai',
  extensions: 'group.extensions',
  mcp: 'group.mcp',
  customization: 'group.customization',
  automation: 'group.automation',
  workspace: 'group.workspace',
  ui: 'group.ui',
  optional: 'group.optional',
}

/** 与 ContentPicker / BackupSectionsPicker 同一叶子显示名长度上限 */
const UNIT_NAME_MAX = 44

/**
 * 同步设置弹窗（Radix Modal，与通道配置弹窗同一体系）。
 * 勾选与开关**即时生效并持久化**（与导出选择器一致的弹窗语义），因此底部只有「完成」——
 * 没有「取消」（取消会让用户以为改动被丢弃）。
 */
export function SyncSettingsDialog({ open, channel, initialTab, t, cmT, uiT, sectionName, catalog, catalogLoading = false, catalogError = null, sections, sessionsLimit, sessionsInclude, pluginDataInclude, pluginAssetsInclude, customDataInclude, deletePlugins, installPlugins, sessionNode, sessionPending, sessionFailed, busy, settings, pendingMerge, loadPluginDataPreview, onToggleSection, onSessionsLimit, onSessionsInclude, onPluginDataSelection, onTogglePluginSwitch, onToggleAutosync, onUpdateAutosyncInterval, onUpdateAutosyncOptions, onToggleEncrypt, onToggleIncludeSecrets, onPatchSettings, onPersistEncryptPassword, onPersistDecryptPassword, onClearSavedPassword, onClose }: {
  t: TranslateNS<'config-manager-sync'>
  /** ui 命名空间的翻译器（UiT）：分区描述与分组说明的**字典键**由它解析（英文界面零中文） */
  uiT: UiT
  /** config-manager 命名空间的翻译器：ContentPicker 的搜索/全选/合计文案来自它 */
  cmT: TranslateNS<'config-manager'>
  open: boolean
  /** 当前弹窗所属同步通道（用于通道级能力前置拦截，如 Gist 禁选 attachments） */
  channel?: SyncChannel
  /** 弹窗打开时定位到的初始页签（缺省回落 'content'；失败直达 'settings' 用） */
  initialTab?: SyncSettingsTab
  sectionName: (id: SectionId) => string
  catalog: SyncSectionOption[]
  /** 同步状态仍在拉取中：仅此时空目录才显示骨架，避免拉取失败或空目录时骨架无限循环 */
  catalogLoading?: boolean
  /** 同步状态拉取失败时的错误原文（渲染前过 redact） */
  catalogError?: string | null
  sections: readonly SectionId[]
  sessionsLimit: number
  /** 显式点名的会话单元 id（非空时优先于 sessionsLimit） */
  sessionsInclude: readonly string[]
  /** pluginData 区域白名单（`pluginData:<relPath>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  pluginDataInclude?: readonly string[]
  /** pluginAssets 区域白名单（`pluginAssets:<relPath>`；undefined = 尚未播种；[] = 明确不带任何区域） */
  pluginAssetsInclude?: readonly string[]
  /** customData 区域白名单（`customData:<区域身份>`；absolute 单元必须显式列出） */
  customDataInclude?: readonly string[]
  /** 跟随远端删除插件（issue 132；只在 plugins 分区被勾选时可操作） */
  deletePlugins: boolean
  /** 恢复时安装/升级插件（issue 152；缺省开，关掉 = 只写配置、不碰插件环境） */
  installPlugins: boolean
  /** 会话单元清单（未取到 / 读取失败 → undefined） */
  sessionNode: SelectionSection | undefined
  sessionPending: boolean
  sessionFailed: boolean
  /** 通道忙碌（同步/推送在途）：自动同步的开关与下拉此时不可改，与页面上的口径一致 */
  busy: boolean
  /** 加密与两个方向的密码（全部属于**这一条通道**；弹窗只读字段 + 回调） */
  settings: Pick<ChannelSyncState, 'encrypt' | 'includeSecrets' | 'encryptPassword' | 'encryptPasswordConfirm' | 'encryptPasswordSaved' | 'decryptPassword' | 'decryptPasswordSaved' | 'autosync' | 'autosyncEnabled' | 'autosyncInterval'>
  /** P2：宿主 sync-state.pendingMerge（有分区等人裁决）；透传给 AutosyncCard 显示状态 */
  pendingMerge?: { sections: string[]; since: string }
  /** 拉取 plugins + pluginData 预览，用于构造插件 → 目录树 */
  loadPluginDataPreview?: () => Promise<ExportPreviewResponse>
  onToggleSection: (id: SectionId, checked: boolean) => void
  onSessionsLimit: (value: number) => void
  /** 点名结果（空数组 = 回到「最新 N 个」模式） */
  onSessionsInclude: (ids: string[]) => void
  /** 同步更新 pluginData / pluginAssets 分区勾选与区域白名单 */
  onPluginDataSelection?: (
    nextSections: SectionId[],
    nextDataInclude: string[] | undefined,
    nextAssetsInclude?: string[] | undefined,
    nextCustomDataInclude?: string[] | undefined,
  ) => void
  onTogglePluginSwitch: (key: 'deletePlugins' | 'installPlugins', next: boolean) => void
  /** 自动同步（2026-11-14 从通道卡搬进本弹窗；文案与倒计时仍由 AutosyncCard 派生） */
  onToggleAutosync: (enabled: boolean) => void
  onUpdateAutosyncInterval: (interval: AutosyncInterval) => void
  /** 返回 `true` = 已写盘（picker 只在成功后退回上一层，失败留在本层内联报错） */
  onUpdateAutosyncOptions: (patch: { realtime?: boolean; autoApplyTier?: AutosyncAutoApplyTier; conflictPolicy?: AutosyncConflictPolicy; autoApplySections?: SectionId[]; rollbackOnError?: boolean }) => Promise<boolean>
  onToggleEncrypt: (next: boolean) => void
  onToggleIncludeSecrets: (next: boolean) => void
  onPatchSettings: (patch: SyncChannelSettingsPatch) => void
  onPersistEncryptPassword: () => void
  onPersistDecryptPassword: () => void
  onClearSavedPassword: () => void
  onClose: () => void
}) {
  /** 当前弹窗模式：'content' = 同步内容弹窗；'settings' = 同步设置弹窗（彼此独立，不再同窗切页签）。 */
  const tab: SyncSettingsTab = initialTab ?? 'content'
  /** 内容页/设置页的子视图：分区目录 / 会话逐项勾选 / 自动应用分区（同一 Modal，不嵌套第二个遮罩） */
  const [view, setView] = useState<'sections' | 'sessions' | 'autoApply'>('sections')
  /** 自动应用分区写盘在途（picker 上报）：外壳 Modal 据此 busy，Esc / 遮罩不再关闭 */
  const [autoApplyPending, setAutoApplyPending] = useState(false)
  const [contentQuery, setContentQuery] = useState('')
  const [sessionsExpanded, setSessionsExpanded] = useState(() => sections.includes('sessions'))
  const [pluginRootExpanded, setPluginRootExpanded] = useState(
    () => sections.includes('pluginData') || sections.includes('pluginAssets'),
  )
  const [pluginSectionsExpanded, setPluginSectionsExpanded] = useState<Record<SyncPluginAreaSection, boolean>>(() => ({
    pluginData: sections.includes('pluginData'),
    pluginAssets: sections.includes('pluginAssets'),
    customData: sections.includes('customData'),
  }))
  const [pluginDataGroupsExpanded, setPluginDataGroupsExpanded] = useState<Record<string, boolean>>({})
  const [pluginDataLoad, setPluginDataLoad] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error'
    pluginData: ExportUnit[]
    pluginAssets: ExportUnit[]
    customData: ExportUnit[]
    pluginUnits: ExportUnit[]
  }>({ status: 'idle', pluginData: [], pluginAssets: [], customData: [], pluginUnits: [] })
  const pendingSelectAllRef = useRef<Record<SyncPluginAreaSection, boolean>>({
    pluginData: false,
    pluginAssets: false,
    customData: false,
  })
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections
  const pluginDataIncludeRef = useRef(pluginDataInclude)
  pluginDataIncludeRef.current = pluginDataInclude
  const pluginAssetsIncludeRef = useRef(pluginAssetsInclude)
  pluginAssetsIncludeRef.current = pluginAssetsInclude
  const customDataIncludeRef = useRef(customDataInclude)
  customDataIncludeRef.current = customDataInclude
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])

  const applyPluginAreaSelection = (
    sec: SyncPluginAreaSection,
    nextSections: SectionId[],
    nextInclude: string[] | undefined,
  ): void => {
    if (onPluginDataSelection === undefined) {
      onToggleSection(sec, nextSections.includes(sec))
      return
    }
    if (sec === 'pluginData') {
      onPluginDataSelection(nextSections, nextInclude, pluginAssetsIncludeRef.current === undefined ? undefined : [...pluginAssetsIncludeRef.current], customDataIncludeRef.current === undefined ? undefined : [...customDataIncludeRef.current])
    } else if (sec === 'pluginAssets') {
      onPluginDataSelection(nextSections, pluginDataIncludeRef.current === undefined ? undefined : [...pluginDataIncludeRef.current], nextInclude, customDataIncludeRef.current === undefined ? undefined : [...customDataIncludeRef.current])
    } else {
      onPluginDataSelection(nextSections, pluginDataIncludeRef.current === undefined ? undefined : [...pluginDataIncludeRef.current], pluginAssetsIncludeRef.current === undefined ? undefined : [...pluginAssetsIncludeRef.current], nextInclude)
    }
  }

  const loadPluginDataAreas = (): void => {
    if (loadPluginDataPreview === undefined) return
    setPluginDataLoad((prev) => (prev.status === 'loading' ? prev : { ...prev, status: 'loading' }))
    loadPluginDataPreview().then(
      (res) => {
        if (!mountedRef.current) return
        const pluginUnits = res.sections.find((s) => s.section === 'plugins')?.items ?? []
        const dataUnits = res.sections.find((s) => s.section === 'pluginData')?.items ?? []
        const assetUnits = res.sections.find((s) => s.section === 'pluginAssets')?.items ?? []
        const customUnits = res.sections.find((s) => s.section === 'customData')?.items ?? []
        setPluginDataLoad({ status: 'ready', pluginData: dataUnits, pluginAssets: assetUnits, customData: customUnits, pluginUnits })
        const pendingData = pendingSelectAllRef.current.pluginData
        const pendingAssets = pendingSelectAllRef.current.pluginAssets
        const pendingCustom = pendingSelectAllRef.current.customData
        pendingSelectAllRef.current = { pluginData: false, pluginAssets: false, customData: false }
        if ((pendingData || pendingAssets || pendingCustom) && onPluginDataSelection !== undefined) {
          let nextSections = [...sectionsRef.current]
          let nextData = pluginDataIncludeRef.current === undefined ? undefined : [...pluginDataIncludeRef.current]
          let nextAssets = pluginAssetsIncludeRef.current === undefined ? undefined : [...pluginAssetsIncludeRef.current]
          let nextCustom = customDataIncludeRef.current === undefined ? undefined : [...customDataIncludeRef.current]
          if (pendingData) {
            const tData = buildBackupAreaTree('pluginData', dataUnits, pluginUnits)
            const ids = [
              ...tData.groups.flatMap((g) => g.presentIds),
              ...tData.ungrouped.filter((l) => l.state === 'present').map((l) => l.unitId),
            ]
            if (ids.length > 0) {
              const r = toggleSyncPluginAreaSection('pluginData', true, ids, nextSections, nextData)
              nextSections = r.sections
              nextData = r.include
            }
          }
          if (pendingAssets) {
            const tAssets = buildBackupAreaTree('pluginAssets', assetUnits, pluginUnits)
            const ids = [
              ...tAssets.groups.flatMap((g) => g.presentIds),
              ...tAssets.ungrouped.filter((l) => l.state === 'present').map((l) => l.unitId),
            ]
            if (ids.length > 0) {
              const r = toggleSyncPluginAreaSection('pluginAssets', true, ids, nextSections, nextAssets)
              nextSections = r.sections
              nextAssets = r.include
            }
          }
          if (pendingCustom) {
            const ids = customUnits.filter((u) => u.dataRoot !== 'absolute').map((u) => u.id)
            if (ids.length > 0) {
              const r = toggleSyncPluginAreaSection('customData', true, ids, nextSections, nextCustom)
              nextSections = r.sections
              nextCustom = r.include
            }
          }
          onPluginDataSelection(nextSections, nextData, nextAssets, nextCustom)
        }
      },
      () => {
        if (!mountedRef.current) return
        pendingSelectAllRef.current = { pluginData: false, pluginAssets: false, customData: false }
        setPluginDataLoad((prev) => ({ ...prev, status: 'error' }))
      },
    )
  }

  useEffect(() => {
    if (!open) {
      setView('sections')
      setAutoApplyPending(false)
      setContentQuery('')
      pendingSelectAllRef.current = { pluginData: false, pluginAssets: false, customData: false }
      return
    }
    if (tab === 'content' && (sections.includes('pluginData') || sections.includes('pluginAssets') || sections.includes('customData'))) {
      setPluginRootExpanded(true)
      setPluginSectionsExpanded((prev) => ({
        pluginData: prev.pluginData || sections.includes('pluginData'),
        pluginAssets: prev.pluginAssets || sections.includes('pluginAssets'),
        customData: prev.customData || sections.includes('customData'),
      }))
      if (pluginDataLoad.status === 'idle') loadPluginDataAreas()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab])

  const sessionIds = (sessionNode?.units ?? []).map((u) => u.id)
  const sessionNodes: SelectionSection[] = sessionNode === undefined ? [] : [sessionNode]
  const sessionValue = sessionPickerSelection(
    sessionIds,
    initialSessionPicks(sessionIds, sessionsInclude, sessionsLimit),
  )
  const manualOnlySections = manualSyncOnlySectionIds(sections)
  const manualOnlyNames = manualOnlySections.map((id) => sectionName(id)).join(t('common.listSeparator'))
  /** 「跟随远端删除插件」开关的 id：标签文字点一下就拨动（行式布局里两者不在一个 label 内） */
  const deletePluginsId = useId()
  /** 「恢复时安装/升级插件」（issue 152）：同一行式布局，同样需要 useId 让标签可点 */
  const installPluginsId = useId()

  // 自动应用分区（2026-11-28）：白名单取代了原来的「按风险等级两档」下拉。
  // `autoApplySections === undefined` = 还没设置过（宿主仍按 autoApplyTier 分流）；界面按「若现在
  // 保存当前候选面会生效的集合」显示摘要 —— 绝不把 undefined 当 `[]`
  // （前者=宿主按风险等级自动，后者=一个都不自动，两种语义不能合并）。
  const autoApplyView = autosyncEffectiveOptions(settings.autosync)

  /**
   * 回上一层（sections 之外的两级视图：Esc / 遮罩 / X / 「取消」一律回上一层，不直接关整个弹窗）。
   *
   * 三个视图共用**同一个** Modal（2026-11-28 用户反馈：点「自动应用分区」会先关掉设置弹窗再开一个，
   * 中间闪一下）。根因是视图各自渲染 Modal：切换时根元素类型变了 ⇒ Radix 的 Portal / 遮罩 / 卡片
   * 整棵 unmount → remount，遮罩淡入与卡片入场动画各重播一次。**每个分支的根元素必须仍是 `<Modal>`**
   * （同一个组件类型才会被 React 复用），内容组件只许产出 `Modal.Body` / `Modal.Footer`。
   */
  const back = (): void => { setView('sections') }

  if (view === 'autoApply') {
    return (
      <Modal open={open} onClose={back} title={t('autosync.autoApplyPickerTitle')} size="lg" busy={autoApplyPending}>
        <Modal.Header title={t('autosync.autoApplyPickerTitle')} closeLabel={t('common.close')} onClose={back} />
        <AutoApplyPickerDialog
          t={t}
          sectionName={sectionName}
          catalog={catalog}
          selectedSyncSections={sections}
          open={open}
          autoApplySections={autoApplyView.autoApplySections}
          autoApplyTier={autoApplyView.autoApplyTier}
          onPendingChange={setAutoApplyPending}
          onSave={async (next) => {
            const ok = await onUpdateAutosyncOptions({ autoApplySections: next })
            // 只有真的写盘成功才退回上一层：失败留在 picker 里内联报错（不静默吞掉）
            if (ok) back()
            return ok
          }}
          onCancel={back}
        />
      </Modal>
    )
  }

  if (view === 'sessions') {
    return (
      <Modal open={open} onClose={back} title={t('mode.sessionsPickTitle')} size="lg">
        <Modal.Header
          title={t('mode.sessionsPickTitle')}
          closeLabel={t('common.close')}
          onClose={back}
        />
        <Modal.Body scroll>
          {sessionFailed && <span className={css.hint}>{cmT('picker.unitsUnavailable')}</span>}
          {!sessionFailed && sessionNodes.length === 0 && sessionPending && (
            <Skeleton count={4} label={t('common.loading')} />
          )}
          {!sessionFailed && sessionNodes.length > 0 && (
            <ContentPicker
              nodes={sessionNodes}
              value={sessionValue}
              onChange={(next) => { onSessionsInclude(pickedSessionIds(next, sessionIds)) }}
              t={cmT}
              sectionLabel={sectionName}
              mode="export"
              busy={sessionPending}
            />
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button onClick={back}>{t('mode.pickerBack')}</Button>
          <Button variant="primary" onClick={onClose}>{t('mode.pickerDone')}</Button>
        </Modal.Footer>
      </Modal>
    )
  }

  const dialogTitle = tab === 'content' ? t('mode.tabContent') : t('mode.settingsTitle')
  const trimmedContentQuery = contentQuery.trim().toLowerCase()
  const visibleSyncGroups = syncSectionGroups(catalog, uiT)
    .map((g) => ({
      ...g,
      items: trimmedContentQuery === ''
        ? g.items
        : g.items.filter((s) => (
          sectionName(s.id).toLowerCase().includes(trimmedContentQuery)
          || s.description.toLowerCase().includes(trimmedContentQuery)
        )),
    }))
    .filter((g) => g.items.length > 0)

  const includeOfPluginSec = (sec: SyncPluginAreaSection): readonly string[] | undefined => (
    sec === 'pluginData' ? pluginDataInclude : sec === 'pluginAssets' ? pluginAssetsInclude : customDataInclude
  )

  const pluginAreaTrees: Record<SyncPluginAreaSection, ReturnType<typeof buildBackupAreaTree> | null> = {
    pluginData: pluginDataLoad.status === 'ready'
      ? buildBackupAreaTree('pluginData', pluginDataLoad.pluginData, pluginDataLoad.pluginUnits)
      : null,
    pluginAssets: pluginDataLoad.status === 'ready'
      ? buildBackupAreaTree('pluginAssets', pluginDataLoad.pluginAssets, pluginDataLoad.pluginUnits)
      : null,
    customData: pluginDataLoad.status === 'ready'
      ? buildBackupAreaTree('customData', pluginDataLoad.customData, pluginDataLoad.pluginUnits)
      : null,
  }

  const presentIdsOfPluginSec = (sec: SyncPluginAreaSection): string[] | undefined => {
    const tree = pluginAreaTrees[sec]
    if (tree === null) return undefined
    return [
      ...tree.groups.flatMap((g) => g.presentIds),
      ...tree.ungrouped.filter((l) => l.state === 'present').map((l) => l.unitId),
    ]
  }

  /** customData 的 absolute 单元必须逐个显式勾选：分区级「全选」不带入它们。 */
  const selectAllIdsOfPluginSec = (sec: SyncPluginAreaSection): string[] | undefined => {
    const ids = presentIdsOfPluginSec(sec)
    if (ids === undefined || sec !== 'customData') return ids
    const absolute = new Set(pluginDataLoad.customData.filter((u) => u.dataRoot === 'absolute').map((u) => u.id))
    return ids.filter((id) => !absolute.has(id))
  }

  const toggleExpandPluginSec = (sec: SyncPluginAreaSection): void => {
    const nextOpen = !pluginSectionsExpanded[sec]
    setPluginSectionsExpanded((prev) => ({ ...prev, [sec]: nextOpen }))
    if (nextOpen && pluginDataLoad.status === 'idle') loadPluginDataAreas()
  }

  const handleTogglePluginAreaSection = (sec: SyncPluginAreaSection, nextChecked: boolean): void => {
    if (nextChecked) {
      setPluginSectionsExpanded((prev) => ({ ...prev, [sec]: true }))
      if (pluginDataLoad.status !== 'ready') {
        pendingSelectAllRef.current[sec] = true
        loadPluginDataAreas()
      }
    } else {
      pendingSelectAllRef.current[sec] = false
    }
    const next = toggleSyncPluginAreaSection(
      sec,
      nextChecked,
      selectAllIdsOfPluginSec(sec),
      sections,
      includeOfPluginSec(sec),
    )
    applyPluginAreaSelection(sec, next.sections, next.include)
  }

  const handleTogglePluginAreaUnits = (
    sec: SyncPluginAreaSection,
    targetIds: readonly string[],
    nextChecked: boolean,
  ): void => {
    pendingSelectAllRef.current[sec] = false
    const next = toggleSyncPluginAreaUnits(sec, targetIds, nextChecked, sections, includeOfPluginSec(sec))
    applyPluginAreaSelection(sec, next.sections, next.include)
  }

  const pluginDataLeafTooltip = (leaf: BackupAreaTreeLeaf): string => {
    const base = leaf.displayName === leaf.relPath
      ? redact(leaf.relPath)
      : `${redact(leaf.displayName)} · ${redact(leaf.relPath)}`
    return leaf.profile !== undefined ? `${base} · ${redact(leaf.profile)}` : base
  }

  const renderPluginAreaLeaf = (sec: SyncPluginAreaSection, leaf: BackupAreaTreeLeaf) => {
    const safeName = tailWeightedEllipsis(redact(leaf.displayName), UNIT_NAME_MAX)
    const tooltip = pluginDataLeafTooltip(leaf)
    if (leaf.state !== 'present') {
      return (
        <div key={leaf.unitId} className={css.pickerTreeRow}>
          <span className={css.pickerChevronSpacer} aria-hidden="true" />
          <span className={css.categoryItem}>
            <span className={css.pickerUnitName} title={tooltip}>{safeName}</span>
            <span className={css.pickerCount}>{cmT('picker.pluginAreaAbsent')}</span>
          </span>
        </div>
      )
    }
    const leafChecked = isSyncPluginAreaUnitChecked(sec, leaf.unitId, sections, includeOfPluginSec(sec))
    return (
      <div key={leaf.unitId} className={css.pickerTreeRow}>
        <span className={css.pickerChevronSpacer} aria-hidden="true" />
        <Checkbox
          checked={leafChecked}
          onChange={(nextChecked) => { handleTogglePluginAreaUnits(sec, [leaf.unitId], nextChecked) }}
          label={(
            <span className={css.categoryItem}>
              <span className={css.pickerUnitName} title={tooltip}>{safeName}</span>
              {leaf.detail !== undefined && <span className={css.pickerUnitDetail}>{redact(leaf.detail)}</span>}
              {leaf.sizeBytes > 0 && <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(leaf.sizeBytes)}</span>}
            </span>
          )}
        />
      </div>
    )
  }

  const renderPluginAreaSubtree = (sec: SyncPluginAreaSection) => {
    if (pluginDataLoad.status === 'loading' || pluginDataLoad.status === 'idle') {
      return (
        <div className={css.pickerTreeRow}>
          <Spinner label={cmT('backupSchedule.sectionsAreasLoading')} />
        </div>
      )
    }
    if (pluginDataLoad.status === 'error') {
      return (
        <div className={css.pickerTreeRow}>
          <span className={css.hint}>{cmT('backupSchedule.sectionsAreasFailed')}</span>
          <Button size="sm" onClick={loadPluginDataAreas}>
            {cmT('backupSchedule.sectionsAreasRetry')}
          </Button>
        </div>
      )
    }
    const tree = pluginAreaTrees[sec]
    if (tree === null || (tree.groups.length === 0 && tree.ungrouped.length === 0)) {
      return (
        <div className={css.pickerTreeRow}>
          <span className={css.hint}>{cmT('backupSchedule.sectionsAreasEmpty')}</span>
        </div>
      )
    }
    return (
      <>
        {tree.groups.map((grp) => {
          const groupKey = `${sec}:${grp.key}`
          const groupOpen = pluginDataGroupsExpanded[groupKey] ?? false
          const groupState = syncPluginAreaGroupState(sec, grp.presentIds, sections, includeOfPluginSec(sec))
          const safeGroupLabel = tailWeightedEllipsis(redact(grp.label), UNIT_NAME_MAX)
          const groupSize = grp.leaves.reduce((acc, l) => acc + l.sizeBytes, 0)
          return (
            <div key={groupKey}>
              <div className={css.pickerTreeRow}>
                <button
                  type="button"
                  className={css.iconBtn}
                  data-size="sm"
                  aria-expanded={groupOpen}
                  aria-label={groupOpen ? cmT('picker.collapse') : cmT('picker.expand')}
                  title={groupOpen ? cmT('picker.collapse') : cmT('picker.expand')}
                  onClick={() => { setPluginDataGroupsExpanded((prev) => ({ ...prev, [groupKey]: !groupOpen })) }}
                >
                  <ExpandChevron open={groupOpen} />
                </button>
                <Checkbox
                  checked={groupState === 'checked'}
                  indeterminate={groupState === 'indeterminate'}
                  disabled={grp.presentIds.length === 0}
                  onChange={(nextChecked) => { handleTogglePluginAreaUnits(sec, grp.presentIds, nextChecked) }}
                  label={(
                    <span className={css.categoryItem}>
                      <span className={css.pickerUnitName} title={redact(grp.label)}>{safeGroupLabel}</span>
                      {groupSize > 0 && <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(groupSize)}</span>}
                    </span>
                  )}
                />
              </div>
              <Collapse open={groupOpen}>
                <div className={css.pickerChildren}>
                  {grp.leaves.map((leaf) => renderPluginAreaLeaf(sec, leaf))}
                </div>
              </Collapse>
            </div>
          )
        })}
        {tree.ungrouped.map((leaf) => renderPluginAreaLeaf(sec, leaf))}
      </>
    )
  }

  const handleSelectAllSyncSections = (): void => {
    for (const s of catalog) {
      if (isSectionUnsupportedOnChannel(channel, s.id)) continue
      if (isSyncPluginAreaSection(s.id)) {
        handleTogglePluginAreaSection(s.id, true)
        continue
      }
      if (!sections.includes(s.id)) onToggleSection(s.id, true)
    }
  }

  const handleResetDefaultSyncSections = (): void => {
    for (const s of catalog) {
      const want = s.defaultIncluded
      if (isSyncPluginAreaSection(s.id)) {
        if (sections.includes(s.id) !== want) handleTogglePluginAreaSection(s.id, want)
        continue
      }
      if (sections.includes(s.id) !== want) onToggleSection(s.id, want)
    }
  }

  const syncSectionTreeStateOf = (id: SectionId) => {
    const areaSec = isSyncPluginAreaSection(id) ? id : null
    return areaSec !== null
      ? syncPluginAreaSectionState(areaSec, sections, includeOfPluginSec(areaSec), presentIdsOfPluginSec(areaSec))
      : (sections.includes(id) ? 'checked' as const : 'unchecked' as const)
  }

  const handleToggleSyncPluginRoot = (childIds: readonly SectionId[], nextChecked: boolean): void => {
    for (const id of childIds) {
      if (isSectionUnsupportedOnChannel(channel, id) && nextChecked) continue
      if (isSyncPluginAreaSection(id)) {
        handleTogglePluginAreaSection(id, nextChecked)
        continue
      }
      if (sections.includes(id) !== nextChecked) onToggleSection(id, nextChecked)
    }
  }

  const renderSyncSectionRow = (s: SyncSectionOption) => {
    const checked = sections.includes(s.id)
    const areaSec = isSyncPluginAreaSection(s.id) ? s.id : null
    const unsupportedOnChannel = isSectionUnsupportedOnChannel(channel, s.id)
    const expandable = areaSec !== null || (s.id === 'sessions' && checked)
    const rowOpen = areaSec !== null ? pluginSectionsExpanded[areaSec] : sessionsExpanded
    const pluginAreaState = areaSec !== null
      ? syncPluginAreaSectionState(areaSec, sections, includeOfPluginSec(areaSec), presentIdsOfPluginSec(areaSec))
      : null
    return (
      <div key={s.id}>
        <div className={css.pickerTreeRow}>
          {expandable ? (
            <button
              type="button"
              className={css.iconBtn}
              data-size="sm"
              aria-expanded={rowOpen}
              aria-label={rowOpen ? cmT('picker.collapse') : cmT('picker.expand')}
              title={rowOpen ? cmT('picker.collapse') : cmT('picker.expand')}
              onClick={() => {
                if (areaSec !== null) toggleExpandPluginSec(areaSec)
                else setSessionsExpanded((prev) => !prev)
              }}
            >
              <ExpandChevron open={rowOpen} />
            </button>
          ) : (
            <span className={css.pickerChevronSpacer} />
          )}
          <Checkbox
            checked={pluginAreaState !== null ? pluginAreaState === 'checked' : checked}
            indeterminate={pluginAreaState === 'indeterminate'}
            disabled={unsupportedOnChannel && !checked}
            onChange={(next) => {
              if (unsupportedOnChannel && next) return
              if (areaSec !== null) {
                handleTogglePluginAreaSection(areaSec, next)
                return
              }
              if (s.id === 'sessions' && next) setSessionsExpanded(true)
              onToggleSection(s.id, next)
            }}
            label={(
              <span
                className={css.categoryItem}
                title={unsupportedOnChannel ? t(GIST_LARGE_SECTION_HINT_KEY) : s.description}
              >
                {/* 分区显示名只经 sectionLabeler（禁止在本文件另建一套名字） */}
                <span className={css.categoryName}>{sectionName(s.id)}</span>
                {s.portability === 'platformSpecific' && (
                  <Badge kind="warn">{t('mode.sectionPlatformSpecific')}</Badge>
                )}
                {isManualOnlySyncSection(s.id) ? (
                  <Badge kind="warn">{t('mode.sectionManualOnly')}</Badge>
                ) : s.portability === 'deviceSpecific' ? (
                  <Badge kind="warn">{t('mode.sectionDeviceSpecific')}</Badge>
                ) : null}
              </span>
            )}
          />
          {s.id === 'customData' && (
            <Button
              size="sm"
              variant="ghost"
              className={css.customDataManageButton}
              onClick={() => { runStore.patch({ task: { kind: 'custom-data', origin: runStore.getSnapshot().panel } }) }}
            >
              {cmT('customData.manage')}
            </Button>
          )}
        </div>
        {/* 插件数据 / 插件资产区域树：各自内联展开（与定时备份分区选择器同结构）。 */}
        {areaSec !== null && (
          <Collapse open={pluginSectionsExpanded[areaSec]}>
            <div className={css.pickerChildren}>
              {renderPluginAreaSubtree(areaSec)}
            </div>
          </Collapse>
        )}
        {/* 历史会话专属参数：折叠在会话行下（与定时备份分区选择器同结构）。 */}
        {s.id === 'sessions' && checked && (
          <Collapse open={sessionsExpanded}>
            <div className={css.pickerChildren}>
              <div className={css.settingsRow}>
                <span className={css.settingsRowMain}>
                  <span className={css.settingsRowLabel} title={t('mode.sessionsLimitHint')}>{t('mode.sessionsLimit')}</span>
                </span>
                <span className={css.settingsRowControl}>
                  <input
                    aria-label={t('mode.sessionsLimit')}
                    type="number"
                    min={0}
                    max={10000}
                    className={css.input + ' ' + css.settingsInput}
                    value={String(sessionsLimit)}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      onSessionsLimit(e.target.value === '' ? DEFAULT_SYNC_SESSIONS_LIMIT : Number(e.target.value))
                    }}
                  />
                </span>
              </div>
              <div className={css.settingsRow}>
                <span className={css.settingsRowMain}>
                  <span className={css.settingsRowLabel}>{t('mode.sessionsPick')}</span>
                  {sessionsInclude.length > 0 && (
                    <Badge kind="info">{t('mode.sessionsPickCount', { n: String(sessionsInclude.length) })}</Badge>
                  )}
                </span>
                <span className={css.settingsRowControl}>
                  {sessionsInclude.length > 0 && (
                    <Button size="sm" onClick={() => { onSessionsInclude([]) }}>
                      {t('mode.sessionsPickReset')}
                    </Button>
                  )}
                  <Button size="sm" onClick={() => { setView('sessions') }}>{t('mode.sessionsPick')}</Button>
                </span>
              </div>
            </div>
          </Collapse>
        )}
      </div>
    )
  }

  return (
    <Modal open={open} onClose={onClose} title={dialogTitle} size="lg">
      <Modal.Header
        title={dialogTitle}
        closeLabel={t('common.close')}
        onClose={onClose}
      />
      <Modal.Body scroll>
        {tab === 'settings' ? (
          /* 这条通道的全部策略一页装完（D-39）：自动同步（段头带总开关）→ 加密与密钥导出
             （段头带加密开关）→ 解密密码（段头带「已保存」）→ 插件（跟随远端删除）。
             三段各自成 .settingsGroup，段间距由 .settingsPage 给，段内是行式设置行。 */
          <div className={css.settingsPage}>
            <AutosyncCard
              t={t}
              uiT={uiT}
              settings={settings}
              busy={busy}
              {...(pendingMerge === undefined ? {} : { pendingMerge })}
              autoApplyOptions={catalog}
              selectedSyncSections={sections}
              onOpenAutoApply={() => { setView('autoApply') }}
              onToggleAutosync={onToggleAutosync}
              onUpdateInterval={onUpdateAutosyncInterval}
              onUpdateOptions={onUpdateAutosyncOptions}
            />
            {settings.autosyncEnabled && manualOnlySections.length > 0 && (
              <Banner kind="warn">{t('mode.manualOnlyAutosyncWarn', { sections: manualOnlyNames })}</Banner>
            )}
            <SyncSecuritySection
              t={t}
              settings={settings}
              supportsIncludeSecrets={syncChannelCarriesSecrets(channel)}
              onToggleEncrypt={onToggleEncrypt}
              onToggleIncludeSecrets={onToggleIncludeSecrets}
              onPatchSettings={onPatchSettings}
              onPersistEncryptPassword={onPersistEncryptPassword}
              onPersistDecryptPassword={onPersistDecryptPassword}
              onClearSavedPassword={onClearSavedPassword}
            />
          </div>
        ) : catalog.length === 0 ? (
          catalogLoading
            ? <Skeleton count={4} label={t('common.loading')} />
            : catalogError !== null
              ? <Banner kind="error">{redact(catalogError)}</Banner>
              : <Empty>{cmT('picker.empty')}</Empty>
        ) : (
          /* 分区选择树：与导出 ContentPicker、定时备份 BackupSectionsPicker 共用同一套
             .pickerModalBody + .pickerRoot + .pickerToolbar + .pickerList + .pickerTreeRow 布局。 */
          <div className={css.pickerModalBody}>
            <div className={css.pickerRoot}>
              <div className={css.pickerToolbar}>
                <SearchInput
                  value={contentQuery}
                  onChange={setContentQuery}
                  placeholder={cmT('picker.search')}
                  label={cmT('picker.search')}
                />
                <Button size="sm" onClick={handleSelectAllSyncSections}>{cmT('picker.selectAll')}</Button>
                <Button size="sm" onClick={handleResetDefaultSyncSections}>{cmT('backupSchedule.sectionsResetDefault')}</Button>
                <span className={css.pickerCount + ' ' + css.pickerToolbarCount}>
                  {cmT('picker.selectedOf', { selected: String(sections.length), total: String(catalog.length) })}
                </span>
              </div>

              {visibleSyncGroups.length === 0 ? (
                <Empty>{cmT('picker.empty')}</Empty>
              ) : (
                <div className={css.pickerList}>
                  {visibleSyncGroups.map((g) => {
                    const pluginChildren = g.group === 'extensions'
                      ? g.items.filter((s) => PLUGIN_TREE_CHILD_SECTIONS.has(s.id))
                      : []
                    const siblingItems = g.group === 'extensions'
                      ? g.items.filter((s) => !PLUGIN_TREE_CHILD_SECTIONS.has(s.id))
                      : g.items
                    const pluginRootOpen = trimmedContentQuery !== '' || pluginRootExpanded
                    const pluginChildStates = pluginChildren.map((s) => syncSectionTreeStateOf(s.id))
                    const pluginRootState = combineTreeCheckStates(pluginChildStates)
                    const pluginSelectedCount = pluginChildStates.filter((st) => st !== 'unchecked').length

                    return (
                      <div key={g.group} className={css.pickerGroup}>
                        <div className={css.pickerGroupTitle}>
                          <span className={css.pickerGroupTitleName}>{cmT(SYNC_GROUP_TITLE_KEY[g.group])}</span>
                        </div>
                        {pluginChildren.length > 0 && (
                          <div>
                            <div className={css.pickerTreeRow}>
                              <button
                                type="button"
                                className={css.iconBtn}
                                data-size="sm"
                                aria-expanded={pluginRootOpen}
                                aria-label={pluginRootOpen ? cmT('picker.collapse') : cmT('picker.expand')}
                                title={pluginRootOpen ? cmT('picker.collapse') : cmT('picker.expand')}
                                onClick={() => { setPluginRootExpanded((prev) => !prev) }}
                              >
                                <ExpandChevron open={pluginRootOpen} />
                              </button>
                              <Checkbox
                                checked={pluginRootState === 'checked'}
                                indeterminate={pluginRootState === 'indeterminate'}
                                onChange={(next) => {
                                  handleToggleSyncPluginRoot(pluginChildren.map((s) => s.id), next)
                                }}
                                label={(
                                  <span className={css.categoryItem}>
                                    <span className={css.categoryName}>{cmT('picker.pluginRoot')}</span>
                                    <span className={css.pickerCount}>
                                      {cmT('picker.selectedOf', { selected: String(pluginSelectedCount), total: String(pluginChildren.length) })}
                                    </span>
                                  </span>
                                )}
                              />
                            </div>
                            <Collapse open={pluginRootOpen}>
                              <div className={css.pickerChildren}>
                                {pluginChildren.map((s) => renderSyncSectionRow(s))}
                              </div>
                            </Collapse>
                          </div>
                        )}
                        {siblingItems.map((s) => renderSyncSectionRow(s))}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        )}
        {tab === 'content' && catalog.length > 0 && sections.includes('plugins') && (
          /* 插件同步策略分组：只在 plugins 分区被勾选时出现（恢复时安装/升级、跟随远端删除）。 */
          <div className={css.settingsGroup}>
            <div className={css.settingsGroupHead}>
              <span className={css.settingsGroupTitle} title={t('mode.pluginsGroupHint')}>{t('mode.pluginsGroup')}</span>
            </div>
            <div className={css.settingsRow}>
              <span className={css.settingsRowMain}>
                <label className={css.settingsRowLabel} htmlFor={installPluginsId} title={t('mode.installPluginsHint')}>{t('mode.installPlugins')}</label>
              </span>
              <span className={css.settingsRowControl}>
                <Switch
                  id={installPluginsId}
                  checked={installPlugins}
                  onChange={(next) => onTogglePluginSwitch('installPlugins', next)}
                  label={t('mode.installPlugins')}
                />
              </span>
            </div>
            <div className={css.settingsRow}>
              <span className={css.settingsRowMain}>
                <label className={css.settingsRowLabel} htmlFor={deletePluginsId} title={t('mode.deletePluginsHint')}>{t('mode.deletePlugins')}</label>
              </span>
              <span className={css.settingsRowControl}>
                <Switch
                  id={deletePluginsId}
                  checked={deletePlugins}
                  onChange={(next) => onTogglePluginSwitch('deletePlugins', next)}
                  label={t('mode.deletePlugins')}
                />
              </span>
            </div>
          </div>
        )}
        {tab === 'content' && manualOnlySections.length > 0 && (
          <Banner kind="warn">{t('mode.manualOnlyAutosyncWarn', { sections: manualOnlyNames })}</Banner>
        )}
        {tab === 'content' && sections.length === 0 && <Banner kind="warn">{t('mode.atLeastOne')}</Banner>}
      </Modal.Body>
      <Modal.Footer>
        {/* 改动即时生效（勾了就走，没有保存按钮）—— 底部只有「完成」，与导出选择器同语义。 */}
        <Button variant="primary" onClick={onClose}>{t('mode.pickerDone')}</Button>
      </Modal.Footer>
    </Modal>
  )
}
