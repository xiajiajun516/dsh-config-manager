/**
 * 定时备份分区树形选择器（同层视图，复用外层 HomePanel Modal，不叠第二层 Radix 遮罩）。
 *
 * 结构与导出页 ContentPicker 同源：分组标题 → 分区行（单行对齐 + 三态 Checkbox + 展开箭头）
 * → 插件包名分组（复用 selection-model.pluginTree，拉取 plugins.relatedAreas 拿到声明的 label、
 * relPath 与 profile 来源）→ 区域叶子；sessions 展开后展示附件子开关与会话数量上限。
 */
import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import type { ExportUnit } from '../../core/types.ts'
import type { SectionId } from '../../schema/types.ts'
import {
  BACKUP_SESSIONS_LIMIT_MAX,
  BACKUP_SESSIONS_LIMIT_MIN,
  PLUGIN_TREE_CHILD_SECTIONS,
  allBackupPrimarySectionIds,
  backupScheduleSectionsCatalog,
  backupTreeGroupState,
  backupTreeSectionState,
  buildBackupAreaTree,
  combineTreeCheckStates,
  defaultBackupSelectableSections,
  isBackupTreeItemSection,
  isBackupTreeUnitChecked,
  toggleBackupSection,
  toggleBackupTreeUnits,
  type BackupAreaTreeLeaf,
  type BackupIncludeItemsSection,
  type BackupScheduleIncludeItems,
  type ExportGroup,
} from '../../ui/backup-schedule.ts'
import { tailWeightedEllipsis } from '../../ui/selection-model.ts'
import { liveUiT } from '../../ui/i18n.ts'
import { formatBytes } from '../../ui/report.ts'
import { redact } from '../../security/redaction.ts'
import type { ConfigManagerApi } from '../api.ts'
import type { ConfigManagerKey } from '../locales.ts'
import type { TranslateNS } from '../client-types.ts'
import { SearchInput } from '../common/controls/index.ts'
import { sectionLabeler } from '../common/data/section-labels.ts'
import { ExpandChevron } from '../common/primitives/Icon.tsx'
import { Collapse } from '../common/primitives/Motion.tsx'
import { Badge, Banner, Button, Checkbox, Empty, Spinner } from '../common/primitives/ui.tsx'
import { runStore } from '../run-store.ts'
import { Modal } from '../common/primitives/Modal.tsx'
import css from '../config-manager.module.css'

/** 与 ContentPicker 同一长度上限 */
const UNIT_NAME_MAX = 44

/** 分组标题字典键（与 ContentPicker 同一套键，保证中英双语一致） */
const GROUP_TITLE_KEY: Record<ExportGroup, ConfigManagerKey> = {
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

export interface BackupSectionsPickerProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
  /** 当前卡片草稿中的自定义分区；undefined = 默认推荐模式 */
  sections: SectionId[] | undefined
  /** 当前卡片草稿中的会话数量上限；undefined = 全部会话 */
  sessionsLimit: number | undefined
  /** 当前卡片草稿中的插件数据区域白名单；undefined = 全量区域 */
  includeItems: BackupScheduleIncludeItems | undefined
  /** 确定：回填到卡片草稿（sections === undefined 表示恢复默认推荐） */
  onApply: (next: {
    sections: SectionId[] | undefined
    sessionsLimit: number | undefined
    includeItems: BackupScheduleIncludeItems | undefined
  }) => void
  /** 取消：丢弃本次弹窗内的未确认勾选，返回主设置视图 */
  onCancel: () => void
}

type AreaLoadState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  units: ExportUnit[]
}

export function BackupSectionsPicker({
  api,
  t,
  sections,
  sessionsLimit,
  includeItems,
  onApply,
  onCancel,
}: BackupSectionsPickerProps) {
  const [picked, setPicked] = useState<SectionId[]>(() => (
    sections !== undefined ? [...sections] : defaultBackupSelectableSections()
  ))
  const [pickedItems, setPickedItems] = useState<BackupScheduleIncludeItems | undefined>(() => (
    includeItems === undefined ? undefined : {
      ...(includeItems.pluginData !== undefined ? { pluginData: [...includeItems.pluginData] } : {}),
      ...(includeItems.pluginAssets !== undefined ? { pluginAssets: [...includeItems.pluginAssets] } : {}),
      ...(includeItems.customData !== undefined ? { customData: [...includeItems.customData] } : {}),
    }
  ))
  const [isDefault, setIsDefault] = useState<boolean>(sections === undefined)
  const [limitText, setLimitText] = useState<string>(
    sessionsLimit !== undefined ? String(sessionsLimit) : '',
  )
  // 展开态：已配置区域白名单的插件数据分区默认展开，方便用户一眼看到已细选的内容
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(() => ({
    pluginRoot: (includeItems?.pluginData !== undefined) || (includeItems?.pluginAssets !== undefined) || (includeItems?.customData !== undefined),
    pluginData: includeItems?.pluginData !== undefined,
    pluginAssets: includeItems?.pluginAssets !== undefined,
    customData: includeItems?.customData !== undefined,
    sessions: sections?.includes('sessions') ?? false,
  }))
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [pluginUnits, setPluginUnits] = useState<ExportUnit[]>([])
  const pluginsLoadedRef = useRef(false)
  const [areaLoads, setAreaLoads] = useState<Record<BackupIncludeItemsSection, AreaLoadState>>({
    pluginData: { status: 'idle', units: [] },
    pluginAssets: { status: 'idle', units: [] },
    customData: { status: 'idle', units: [] },
  })
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])

  const loadAreas = (sec: BackupIncludeItemsSection): void => {
    setAreaLoads((prev) => {
      if (prev[sec].status === 'loading') return prev
      return { ...prev, [sec]: { ...prev[sec], status: 'loading' } }
    })
    // 与导出页同源：同时拉取 plugins 预览以获取 relatedAreas（含声明的 label、relPath、profile 来源）
    const reqSections: SectionId[] = pluginsLoadedRef.current ? [sec] : ['plugins', sec]
    api.exportPreview(reqSections).then(
      (res) => {
        if (!mountedRef.current) return
        const pluginsSec = res.sections.find((s) => s.section === 'plugins')
        if (pluginsSec !== undefined) {
          pluginsLoadedRef.current = true
          setPluginUnits(pluginsSec.items)
        }
        const found = res.sections.find((s) => s.section === sec)
        setAreaLoads((prev) => ({
          ...prev,
          [sec]: { status: 'ready', units: found?.items ?? [] },
        }))
      },
      () => {
        if (!mountedRef.current) return
        setAreaLoads((prev) => ({
          ...prev,
          [sec]: { status: 'error', units: [] },
        }))
      },
    )
  }

  // 若初始草稿里已带 includeItems，首次挂载自动拉取对应分区的区域清单
  useEffect(() => {
    if (includeItems?.pluginData !== undefined) loadAreas('pluginData')
    if (includeItems?.pluginAssets !== undefined) loadAreas('pluginAssets')
    if (includeItems?.customData !== undefined) loadAreas('customData')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const sectionName = sectionLabeler(t)
  const groups = backupScheduleSectionsCatalog()
  const sessionsChecked = picked.includes('sessions')
  const attachmentsChecked = picked.includes('attachments')

  const parsedLimit = (): number | undefined => {
    const trimmed = limitText.trim()
    if (trimmed === '') return undefined
    const n = Number(trimmed)
    if (!Number.isInteger(n) || n < BACKUP_SESSIONS_LIMIT_MIN || n > BACKUP_SESSIONS_LIMIT_MAX) {
      return undefined
    }
    return n
  }

  const limitRaw = limitText.trim()
  const limitInvalid = sessionsChecked && limitRaw !== '' && parsedLimit() === undefined
  const canConfirm = picked.length > 0 && !limitInvalid

  const toggleExpandSection = (id: SectionId): void => {
    const nextOpen = !(expandedSections[id] ?? false)
    setExpandedSections((prev) => ({ ...prev, [id]: nextOpen }))
    if (nextOpen && isBackupTreeItemSection(id) && areaLoads[id].status === 'idle') {
      loadAreas(id)
    }
  }

  const handleToggleSection = (id: SectionId, checked: boolean): void => {
    setIsDefault(false)
    setPicked((prev) => toggleBackupSection(prev, id, checked))
    if (isBackupTreeItemSection(id)) {
      // 勾/取消整分区时，清除该分区的细选白名单（勾 = 全量，取消 = 无）
      setPickedItems((prev) => {
        if (prev === undefined || prev[id] === undefined) return prev
        const next = { ...prev }
        delete next[id]
        return Object.keys(next).length > 0 ? next : undefined
      })
    }
    if (id === 'sessions' && checked) {
      setExpandedSections((prev) => ({ ...prev, sessions: true }))
    }
  }

  const handleToggleTreeUnits = (
    sec: BackupIncludeItemsSection,
    targetIds: readonly string[],
    checked: boolean,
  ): void => {
    setIsDefault(false)
    const allIds = areaLoads[sec].units.map((u) => u.id)
    const next = toggleBackupTreeUnits(sec, targetIds, checked, allIds, picked, pickedItems)
    setPicked(next.sections)
    setPickedItems(next.includeItems)
  }

  const handleSelectAll = (): void => {
    setIsDefault(false)
    setPickedItems(undefined)
    setPicked((prev) => {
      const all = allBackupPrimarySectionIds()
      return prev.includes('attachments') ? toggleBackupSection(all, 'attachments', true) : all
    })
  }

  const handleResetDefault = (): void => {
    setIsDefault(true)
    setPicked(defaultBackupSelectableSections())
    setPickedItems(undefined)
    setLimitText('')
  }

  const handleConfirm = (): void => {
    if (!canConfirm) return
    if (isDefault) {
      onApply({ sections: undefined, sessionsLimit: undefined, includeItems: undefined })
      return
    }
    const nextLimit = sessionsChecked ? parsedLimit() : undefined
    onApply({ sections: picked, sessionsLimit: nextLimit, includeItems: pickedItems })
  }

  /** 叶子的悬停说明（与 ContentPicker.leafTitle + leafOrigin 同口径） */
  const leafTooltip = (leaf: BackupAreaTreeLeaf): string => {
    const base = leaf.displayName === leaf.relPath
      ? redact(leaf.relPath)
      : `${redact(leaf.displayName)} · ${redact(leaf.relPath)}`
    return leaf.profile !== undefined ? `${base} · ${redact(leaf.profile)}` : base
  }

  const renderAreaLeaf = (sec: BackupIncludeItemsSection, leaf: BackupAreaTreeLeaf) => {
    const safeName = tailWeightedEllipsis(redact(leaf.displayName), UNIT_NAME_MAX)
    const tooltip = leafTooltip(leaf)
    if (leaf.state !== 'present') {
      return (
        <div key={leaf.unitId} className={css.pickerTreeRow}>
          <span className={css.pickerChevronSpacer} aria-hidden="true" />
          <span className={css.categoryItem}>
            <span className={css.pickerUnitName} title={tooltip}>{safeName}</span>
            <span className={css.pickerCount}>{t('picker.pluginAreaAbsent')}</span>
          </span>
        </div>
      )
    }
    const checked = isBackupTreeUnitChecked(sec, leaf.unitId, picked, pickedItems)
    return (
      <div key={leaf.unitId} className={css.pickerTreeRow}>
        <span className={css.pickerChevronSpacer} aria-hidden="true" />
        <Checkbox
          checked={checked}
          onChange={(nextChecked) => { handleToggleTreeUnits(sec, [leaf.unitId], nextChecked) }}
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

  const renderPluginAreaSubtree = (sec: BackupIncludeItemsSection) => {
    const load = areaLoads[sec]
    if (load.status === 'loading' || load.status === 'idle') {
      return (
        <div className={css.pickerTreeRow}>
          <Spinner label={t('backupSchedule.sectionsAreasLoading')} />
        </div>
      )
    }
    if (load.status === 'error') {
      return (
        <div className={css.pickerTreeRow}>
          <span className={css.hint}>{t('backupSchedule.sectionsAreasFailed')}</span>
          <Button size="sm" onClick={() => { loadAreas(sec) }}>
            {t('backupSchedule.sectionsAreasRetry')}
          </Button>
        </div>
      )
    }
    const tree = buildBackupAreaTree(sec, load.units, pluginUnits)
    if (tree.groups.length === 0 && tree.ungrouped.length === 0) {
      return (
        <div className={css.pickerTreeRow}>
          <span className={css.hint}>{t('backupSchedule.sectionsAreasEmpty')}</span>
        </div>
      )
    }
    return (
      <>
        {tree.groups.map((grp) => {
          const groupKey = `${sec}:${grp.key}`
          const groupOpen = expandedGroups[groupKey] ?? false
          const state = backupTreeGroupState(sec, grp.presentIds, picked, pickedItems)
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
                  aria-label={groupOpen ? t('picker.collapse') : t('picker.expand')}
                  title={groupOpen ? t('picker.collapse') : t('picker.expand')}
                  onClick={() => { setExpandedGroups((prev) => ({ ...prev, [groupKey]: !groupOpen })) }}
                >
                  <ExpandChevron open={groupOpen} />
                </button>
                <Checkbox
                  checked={state === 'checked'}
                  indeterminate={state === 'indeterminate'}
                  disabled={grp.presentIds.length === 0}
                  onChange={(nextChecked) => {
                    handleToggleTreeUnits(sec, grp.presentIds, nextChecked)
                  }}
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
                  {grp.leaves.map((leaf) => renderAreaLeaf(sec, leaf))}
                </div>
              </Collapse>
            </div>
          )
        })}
        {tree.ungrouped.map((leaf) => renderAreaLeaf(sec, leaf))}
      </>
    )
  }

  const trimmedQuery = query.trim().toLowerCase()
  const visibleGroups = trimmedQuery === ''
    ? groups
    : groups
      .map((g) => ({
        ...g,
        categories: g.categories.filter((c) => {
          const name = sectionName(c.id).toLowerCase()
          const desc = liveUiT(c.descriptionKey).toLowerCase()
          return name.includes(trimmedQuery) || desc.includes(trimmedQuery)
        }),
      }))
      .filter((g) => g.categories.length > 0)
  const totalPrimary = allBackupPrimarySectionIds().length
  const pickedPrimary = picked.filter((id) => id !== 'attachments').length

  const handleTogglePluginRoot = (childIds: readonly SectionId[], checked: boolean): void => {
    setIsDefault(false)
    setPicked((prev) => {
      let next = prev
      for (const id of childIds) next = toggleBackupSection(next, id, checked)
      return next
    })
    setPickedItems((prev) => {
      if (prev === undefined) return prev
      const next = { ...prev }
      for (const id of childIds) {
        if (isBackupTreeItemSection(id)) delete next[id]
      }
      return Object.keys(next).length > 0 ? next : undefined
    })
  }

  const sectionTreeStateOf = (id: SectionId) => {
    const areaSec = isBackupTreeItemSection(id) ? id : null
    return areaSec !== null
      ? backupTreeSectionState(
        areaSec,
        picked,
        pickedItems,
        areaLoads[areaSec].status === 'ready' ? areaLoads[areaSec].units : undefined,
      )
      : (picked.includes(id) ? 'checked' as const : 'unchecked' as const)
  }

  const renderCategoryRow = (c: (typeof visibleGroups)[number]['categories'][number]) => {
    const areaSec = isBackupTreeItemSection(c.id) ? c.id : null
    const expandable = areaSec !== null || (c.id === 'sessions' && sessionsChecked)
    const open = expandedSections[c.id] ?? false
    const treeState = sectionTreeStateOf(c.id)
    const pickedAreaCount = areaSec !== null ? pickedItems?.[areaSec]?.length : undefined

    return (
      <div key={c.id}>
        <div className={css.pickerTreeRow}>
          {expandable ? (
            <button
              type="button"
              className={css.iconBtn}
              data-size="sm"
              aria-expanded={open}
              aria-label={open ? t('picker.collapse') : t('picker.expand')}
              title={open ? t('picker.collapse') : t('picker.expand')}
              onClick={() => { toggleExpandSection(c.id) }}
            >
              <ExpandChevron open={open} />
            </button>
          ) : (
            <span className={css.pickerChevronSpacer} />
          )}
          <Checkbox
            checked={treeState === 'checked'}
            indeterminate={treeState === 'indeterminate'}
            onChange={(nextChecked) => { handleToggleSection(c.id, nextChecked) }}
            label={(
              <span className={css.categoryItem} title={liveUiT(c.descriptionKey)}>
                <span className={css.categoryName}>{sectionName(c.id)}</span>
                {pickedAreaCount !== undefined && (
                  <Badge kind="info">
                    {t('backupSchedule.sectionsAreaPickedCount', { count: String(pickedAreaCount) })}
                  </Badge>
                )}
                {c.portability === 'platformSpecific' && (
                  <Badge kind="warn">{t('backupSchedule.sectionsPlatformSpecific')}</Badge>
                )}
                {c.portability === 'deviceSpecific' && (
                  <Badge kind="warn">{t('backupSchedule.sectionsDeviceSpecific')}</Badge>
                )}
              </span>
            )}
          />
          {c.id === 'customData' && (
            <Button
              size="sm"
              variant="ghost"
              className={css.customDataManageButton}
              onClick={() => { runStore.patch({ task: { kind: 'custom-data', origin: runStore.getSnapshot().panel } }) }}
            >
              {t('customData.manage')}
            </Button>
          )}
        </div>

        {areaSec !== null && (
          <Collapse open={open}>
            <div className={css.pickerChildren}>
              {renderPluginAreaSubtree(areaSec)}
            </div>
          </Collapse>
        )}

        {c.id === 'sessions' && sessionsChecked && (
          <Collapse open={open}>
            <div className={css.pickerChildren}>
              <div className={css.field}>
                <Checkbox
                  checked={attachmentsChecked}
                  onChange={(nextChecked) => { handleToggleSection('attachments', nextChecked) }}
                  label={t('backupSchedule.sectionsIncludeAttachments')}
                />
                <div className={css.field}>
                  <span className={css.fieldLabel}>{t('backupSchedule.sectionsSessionsLimit')}</span>
                  <input
                    aria-label={t('backupSchedule.sectionsSessionsLimit')}
                    type="number"
                    min={BACKUP_SESSIONS_LIMIT_MIN}
                    max={BACKUP_SESSIONS_LIMIT_MAX}
                    step={1}
                    className={css.input}
                    value={limitText}
                    onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      setIsDefault(false)
                      setLimitText(e.target.value)
                    }}
                  />
                </div>
                <span className={css.hint}>{t('backupSchedule.sectionsSessionsWorkspacesNote')}</span>
                {attachmentsChecked && limitRaw !== '' && (
                  <span className={css.hint}>{t('backupSchedule.sectionsAttachmentsLimitNote')}</span>
                )}
              </div>
            </div>
          </Collapse>
        )}
      </div>
    )
  }

  return (
    <>
      <Modal.Body scroll>
        <div className={css.pickerModalBody}>
          <div className={css.pickerRoot}>
            <div className={css.pickerToolbar}>
              <SearchInput
                value={query}
                onChange={setQuery}
                placeholder={t('picker.search')}
                label={t('picker.search')}
              />
              <Button size="sm" onClick={handleSelectAll}>
                {t('backupSchedule.sectionsSelectAll')}
              </Button>
              <Button size="sm" onClick={handleResetDefault}>
                {t('backupSchedule.sectionsResetDefault')}
              </Button>
              <span className={css.pickerCount + ' ' + css.pickerToolbarCount}>
                {t('picker.selectedOf', { selected: String(pickedPrimary), total: String(totalPrimary) })}
              </span>
            </div>

            {visibleGroups.length === 0 ? (
              <Empty>{t('picker.empty')}</Empty>
            ) : (
              <div className={css.pickerList}>
                {visibleGroups.map((g) => {
                  const pluginChildren = g.group === 'extensions'
                    ? g.categories.filter((c) => PLUGIN_TREE_CHILD_SECTIONS.has(c.id))
                    : []
                  const siblingItems = g.group === 'extensions'
                    ? g.categories.filter((c) => !PLUGIN_TREE_CHILD_SECTIONS.has(c.id))
                    : g.categories
                  const pluginRootOpen = trimmedQuery !== '' || (expandedSections['pluginRoot'] ?? false)
                  const pluginChildStates = pluginChildren.map((c) => sectionTreeStateOf(c.id))
                  const pluginRootState = combineTreeCheckStates(pluginChildStates)
                  const pluginSelectedCount = pluginChildStates.filter((st) => st !== 'unchecked').length

                  return (
                    <div key={g.group} className={css.pickerGroup}>
                      <div className={css.pickerGroupTitle}>
                        <span className={css.pickerGroupTitleName}>{t(GROUP_TITLE_KEY[g.group])}</span>
                      </div>
                      {pluginChildren.length > 0 && (
                        <div>
                          <div className={css.pickerTreeRow}>
                            <button
                              type="button"
                              className={css.iconBtn}
                              data-size="sm"
                              aria-expanded={pluginRootOpen}
                              aria-label={pluginRootOpen ? t('picker.collapse') : t('picker.expand')}
                              title={pluginRootOpen ? t('picker.collapse') : t('picker.expand')}
                              onClick={() => {
                                setExpandedSections((prev) => ({ ...prev, pluginRoot: !(prev['pluginRoot'] ?? false) }))
                              }}
                            >
                              <ExpandChevron open={pluginRootOpen} />
                            </button>
                            <Checkbox
                              checked={pluginRootState === 'checked'}
                              indeterminate={pluginRootState === 'indeterminate'}
                              onChange={(nextChecked) => {
                                handleTogglePluginRoot(pluginChildren.map((c) => c.id), nextChecked)
                              }}
                              label={(
                                <span className={css.categoryItem}>
                                  <span className={css.categoryName}>{t('picker.pluginRoot')}</span>
                                  <span className={css.pickerCount}>
                                    {t('picker.selectedOf', { selected: String(pluginSelectedCount), total: String(pluginChildren.length) })}
                                  </span>
                                </span>
                              )}
                            />
                          </div>
                          <Collapse open={pluginRootOpen}>
                            <div className={css.pickerChildren}>
                              {pluginChildren.map((c) => renderCategoryRow(c))}
                            </div>
                          </Collapse>
                        </div>
                      )}
                      {siblingItems.map((c) => renderCategoryRow(c))}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {picked.length === 0 && (
            <Banner kind="warn">{t('backupSchedule.sectionsAtLeastOne')}</Banner>
          )}
        </div>
      </Modal.Body>
      <Modal.Footer>
        <Button onClick={onCancel}>
          {t('backupSchedule.sectionsCancel')}
        </Button>
        <Button variant="primary" disabled={!canConfirm} onClick={handleConfirm}>
          {t('backupSchedule.sectionsConfirm')}
        </Button>
      </Modal.Footer>
    </>
  )
}
