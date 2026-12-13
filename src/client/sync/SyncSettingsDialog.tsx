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
import { useEffect, useId, useState } from 'react'
import type { ChangeEvent } from 'react'
import type { TranslateNS } from '../client-types.ts'
import type { SectionId } from '../../schema/types.ts'
import { Badge, Banner, Button, Checkbox, Empty, Switch } from '../common/primitives/ui.tsx'
import { SearchInput } from '../common/controls/index.ts'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import type { ConfigManagerKey } from '../locales.ts'
import type { ExportGroup } from '../../ui/backup-schedule.ts'
import { redact } from '../../security/redaction.ts'
import { Modal } from '../common/primitives/Modal.tsx'
import { ContentPicker } from '../common/data/ContentPicker.tsx'
import { Skeleton } from '../common/feedback/Skeleton.tsx'
import type { SelectionSection } from '../../ui/selection-model.ts'
import {
  initialSessionPicks, pickedSessionIds, sessionPickerSelection,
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

/**
 * 同步设置弹窗（Radix Modal，与通道配置弹窗同一体系）。
 * 勾选与开关**即时生效并持久化**（与导出选择器一致的弹窗语义），因此底部只有「完成」——
 * 没有「取消」（取消会让用户以为改动被丢弃）。
 */
export function SyncSettingsDialog({ open, channel, initialTab, t, cmT, uiT, sectionName, catalog, catalogLoading = false, catalogError = null, sections, sessionsLimit, sessionsInclude, deletePlugins, installPlugins, sessionNode, sessionPending, sessionFailed, busy, settings, pendingMerge, onToggleSection, onSessionsLimit, onSessionsInclude, onTogglePluginSwitch, onToggleAutosync, onUpdateAutosyncInterval, onUpdateAutosyncOptions, onToggleEncrypt, onToggleIncludeSecrets, onPatchSettings, onPersistEncryptPassword, onPersistDecryptPassword, onClearSavedPassword, onClose }: {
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
  onToggleSection: (id: SectionId, checked: boolean) => void
  onSessionsLimit: (value: number) => void
  /** 点名结果（空数组 = 回到「最新 N 个」模式） */
  onSessionsInclude: (ids: string[]) => void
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
  /** 内容页/设置页的子视图：分区目录 / 会话逐项勾选 / 自动应用分区 / 插件数据（同一 Modal，不嵌套第二个遮罩） */
  const [view, setView] = useState<'sections' | 'sessions' | 'autoApply' | 'pluginData'>('sections')
  /** 自动应用分区写盘在途（picker 上报）：外壳 Modal 据此 busy，Esc / 遮罩不再关闭 */
  const [autoApplyPending, setAutoApplyPending] = useState(false)
  const [contentQuery, setContentQuery] = useState('')
  const [sessionsExpanded, setSessionsExpanded] = useState(() => sections.includes('sessions'))
  useEffect(() => {
    if (!open) {
      setView('sections')
      setAutoApplyPending(false)
      setContentQuery('')
    }
  }, [open])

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

  /**
   * 插件数据（SY-05 的 p4）：Mockup 画的是「逐插件列目录 + 体积 + 勾选」。
   *
   * **不做**：同步侧选择面只有分区级（`SyncSelectionPayload` = `sections` + `sessionsInclude`），
   * 没有 `includeItems` 维度。按目录勾选要扩契约，而它会牵动「分区级未裁决冲突」的粒度
   * —— 那是同步引擎核心语义，不是本轮的 UI 面上能改的（已裁：诚实占位，不扩契约）。
   *
   * 所以这一页只做两件事：说清「本版只能按整个分区放行」，以及为什么。
   * **不画点了没用的复选框**，也不列一个读不出的目录树。
   */
  if (view === 'pluginData') {
    return (
      <Modal open={open} onClose={back} title={t('mode.pluginDataTitle')} size="lg">
        <Modal.Header
          title={t('mode.pluginDataTitle')}
          closeLabel={t('common.close')}
          onClose={back}
        />
        <Modal.Body scroll>
          <Banner kind="info">{t('mode.pluginDataNoSource')}</Banner>
          <div className={css.hint}>{t('mode.pluginDataReason')}</div>
          {/* 勾选状态如实说：勾了就是「整个插件分区」，没勾就是「不同步插件数据」。 */}
          <div className={css.settingsRow}>
            <span className={css.settingsRowMain}>
              <span className={css.settingsRowLabel}>{t('mode.pluginDataScope')}</span>
            </span>
            <span className={css.settingsRowControl}>
              <Badge kind={sections.includes('plugins') ? 'ok' : 'info'}>
                {sections.includes('plugins') ? t('mode.pluginDataOn') : t('mode.pluginDataOff')}
              </Badge>
            </span>
          </div>
        </Modal.Body>
        <Modal.Footer>
          <Button onClick={back}>{t('mode.pickerBack')}</Button>
          <Button variant="primary" onClick={onClose}>{t('mode.pickerDone')}</Button>
        </Modal.Footer>
      </Modal>
    )
  }

  if (view === 'sessions') {    return (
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

  const handleSelectAllSyncSections = (): void => {
    for (const s of catalog) {
      if (isSectionUnsupportedOnChannel(channel, s.id)) continue
      if (!sections.includes(s.id)) onToggleSection(s.id, true)
    }
  }

  const handleResetDefaultSyncSections = (): void => {
    for (const s of catalog) {
      const want = s.defaultIncluded
      if (sections.includes(s.id) !== want) onToggleSection(s.id, want)
    }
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
                  {visibleSyncGroups.map((g) => (
                    <div key={g.group} className={css.pickerGroup}>
                      <div className={css.pickerGroupTitle}>
                        <span className={css.pickerGroupTitleName}>{cmT(SYNC_GROUP_TITLE_KEY[g.group])}</span>
                      </div>
                      {g.items.map((s) => {
                        const checked = sections.includes(s.id)
                        const unsupportedOnChannel = isSectionUnsupportedOnChannel(channel, s.id)
                        const expandable = s.id === 'sessions' && checked
                        return (
                          <div key={s.id}>
                            <div className={css.pickerTreeRow}>
                              {expandable ? (
                                <button
                                  type="button"
                                  className={css.iconBtn}
                                  data-size="sm"
                                  aria-expanded={sessionsExpanded}
                                  aria-label={sessionsExpanded ? cmT('picker.collapse') : cmT('picker.expand')}
                                  title={sessionsExpanded ? cmT('picker.collapse') : cmT('picker.expand')}
                                  onClick={() => { setSessionsExpanded((prev) => !prev) }}
                                >
                                  <ExpandChevron open={sessionsExpanded} />
                                </button>
                              ) : (
                                <span className={css.pickerChevronSpacer} />
                              )}
                              <Checkbox
                                checked={checked}
                                disabled={unsupportedOnChannel && !checked}
                                onChange={(next) => {
                                  if (unsupportedOnChannel && next) return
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
                                    {s.defaultIncluded && <Badge kind="ok">{t('mode.sectionRecommended')}</Badge>}
                                    {s.portability === 'portable' && <Badge kind="info">{t('mode.sectionPortable')}</Badge>}
                                    {s.portability === 'platformSpecific' && (
                                      <Badge kind="warn">{t('mode.sectionPlatformSpecific')}</Badge>
                                    )}
                                    {s.portability === 'deviceSpecific' && (
                                      <Badge kind="warn">{t('mode.sectionDeviceSpecific')}</Badge>
                                    )}
                                    {isManualOnlySyncSection(s.id) && (
                                      <Badge kind="warn">{t('mode.sectionManualOnly')}</Badge>
                                    )}
                                  </span>
                                )}
                              />
                            </div>
                            {/* 历史会话专属参数：折叠在会话行下（与定时备份分区选择器同结构）。 */}
                            {expandable && (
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
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
        {tab === 'content' && catalog.length > 0 && (
          /* 插件数据分组（Mockup 内容页 p1 的一段）：
             「插件数据」入口行（→ p4）+ 两个条件随策略开关（issue 132）。 */
          <div className={css.settingsGroup}>
            <div className={css.settingsGroupHead}>
              <span className={css.settingsGroupTitle} title={t('mode.pluginsGroupHint')}>{t('mode.pluginsGroup')}</span>
            </div>
            {/* 摘要只说勾没勾：Mockup 的「已选 2 个插件 · 5 个目录」需要目录级数据，本版没有 —— 不编。 */}
            <div className={css.settingsRow}>
              <span className={css.settingsRowMain}>
                <span className={css.settingsRowLabel}>{t('mode.pluginData')}</span>
              </span>
              <span className={css.settingsRowControl}>
                <Badge kind={sections.includes('plugins') ? 'ok' : 'info'}>
                  {sections.includes('plugins') ? t('mode.pluginDataOn') : t('mode.pluginDataOff')}
                </Badge>
                <Button size="sm" onClick={() => { setView('pluginData') }}>{t('mode.pluginDataOpen')}</Button>
              </span>
            </div>
            {/* 只在 plugins 已被勾选时出现：没勾这个分区，这两条开关没有作用对象。 */}
            {sections.includes('plugins') && (
              <>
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
              </>
            )}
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
