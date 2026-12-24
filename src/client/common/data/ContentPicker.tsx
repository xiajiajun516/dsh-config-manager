/**
 * 内容选择器（ContentPicker）—— 两级树：分区 → 最小可拆单元。
 *
 * 状态与派生索引集中在 `use-content-picker-state.ts`，单元行与子分组在
 * `ContentPickerUnitRow.tsx`，插件树在 `ContentPickerPluginTree.tsx`。
 */
import { Fragment } from 'react'
import type { ReactNode } from 'react'
import type { SectionId } from '../../../schema/types.ts'
import type { TranslateNS } from '../../client-types.ts'
import {
  groupPickState,
  groupSelectedCount,
  groupUnits,
  isPluginTreeSection,
  sectionCountState,
  sectionExpandable,
  sectionPickState,
  selectAll,
  selectedUnitCount,
  toggleSection,
  toggleUnitGroup,
  visibleUnits,
  type Selection,
  type SelectionSection,
} from '../../../ui/selection-model.ts'
import type { ExportGroup } from '../../../ui/types.ts'
import { formatBytes } from '../../../ui/report.ts'
import { redact } from '../../../security/redaction.ts'
import { Badge, Button, Checkbox, Empty, Spinner } from '../primitives/ui.tsx'
import { SearchInput } from '../controls/index.ts'
import { Skeleton } from '../feedback/Skeleton.tsx'
import { Collapse } from '../primitives/Motion.tsx'
import { ExpandChevron } from '../primitives/Icon.tsx'
import { focusOfSection, useContentPickerState } from './use-content-picker-state.ts'
import { ContentPickerUnitRow } from './ContentPickerUnitRow.tsx'
import { ContentPickerPluginTree } from './ContentPickerPluginTree.tsx'
import css from '../../config-manager.module.css'

const GROUP_TITLE_KEY = {
  general: 'group.general',
  ai: 'group.ai',
  extensions: 'group.extensions',
  mcp: 'group.mcp',
  customization: 'group.customization',
  automation: 'group.automation',
  workspace: 'group.workspace',
  ui: 'group.ui',
  optional: 'group.optional',
} as const satisfies Record<ExportGroup, string>

function unitsId(section: SectionId): string {
  return `picker-units-${section}`
}

export interface ContentPickerProps {
  nodes: SelectionSection[]
  value: Selection
  onChange: (next: Selection) => void
  t: TranslateNS<'config-manager'>
  sectionLabel?: (id: SectionId) => string
  loading?: boolean
  failedSections?: SectionId[]
  onRequestUnits?: (id: SectionId) => void
  busy?: boolean
  pendingSections?: SectionId[]
  highRisk?: (id: SectionId) => boolean
  unitBadge?: (section: SectionId, unitId: string) => ReactNode
  /** 分区行尾动作（issue #179：customData 的「管理自定义数据…」入口） */
  sectionAction?: (section: SectionId) => ReactNode
  mode?: 'export' | 'import'
  /** 隐藏组件内部底部合计行（当外层 Modal.Footer 承载合计时使用） */
  hideFooter?: boolean
}

export function ContentPicker({
  nodes, value, onChange, t, sectionLabel, loading = false, failedSections = [], mode = 'export',
  busy = false, pendingSections = [], highRisk, unitBadge, sectionAction, onRequestUnits, hideFooter = false,
}: ContentPickerProps) {
  const pickerState = useContentPickerState({
    nodes,
    value,
    onChange,
    mode,
    pendingSections,
    failedSections,
  })
  const {
    query, setQuery, expanded, setExpanded, unitPages, setUnitPages,
    expandedGroups, setExpandedGroups, shownNodes, visible, matchCount,
    firstTreeSection, summary, nestedIds, unreadSections, commit,
  } = pickerState
  const label = (id: SectionId): string => sectionLabel?.(id) ?? id

  return (
    <div className={css.pickerRoot}>
      <div className={css.pickerToolbar}>
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder={t('picker.search')}
          label={t('picker.search')}
        />
        <Button size="sm" onClick={() => { commit(selectAll(shownNodes, true)) }}>{t('picker.selectAll')}</Button>
        <Button size="sm" onClick={() => { commit(selectAll(shownNodes, false)) }}>{t('picker.selectNone')}</Button>
        <span className={css.pickerCount + ' ' + css.pickerToolbarCount}>
          {t('picker.selectedOf', { selected: String(summary.units), total: String(summary.totalUnits) })}
        </span>
        {query.trim() !== '' && (
          <span className={css.pickerCount}>
            {t('picker.matchCount', { sections: String(matchCount.sections), units: String(matchCount.units) })}
          </span>
        )}
      </div>

      {loading && <Skeleton count={3} label={t('picker.loading')} />}
      {failedSections.length > 0 && <span className={css.hint}>{t('picker.unitsUnavailable')}</span>}

      {!loading && visible.length === 0 && <Empty>{t('picker.empty')}</Empty>}

      {visible.length > 0 && (
        <div className={css.pickerList}>
          {visible.map((node, nodeIndex) => {
            const groupTitle = node.group !== undefined
              && (nodeIndex === 0 || visible[nodeIndex - 1]?.group !== node.group)
              ? node.group
              : undefined
            if (isPluginTreeSection(node.section) && node.section !== firstTreeSection) return null
            const pickState = sectionPickState(value, node)
            const open = expanded[node.section] === true
            const picked = selectedUnitCount(value, node)
            const total = node.units.length === 0 ? node.count : node.units.length
            const expandable = sectionExpandable(node)
            const countState = sectionCountState(node, {
              pending: pendingSections.includes(node.section),
              failed: failedSections.includes(node.section),
            })
            const onToggleExpand = (): void => {
              if (!open && node.unitsUnread === true) onRequestUnits?.(node.section)
              setExpanded({ ...expanded, [node.section]: !open })
            }
            const ownUnits = node.units.filter((u) => !nestedIds.has(u.id))
            const units = visibleUnits(ownUnits, unitPages[node.section] ?? 1)
            return (
              <Fragment key={node.section}>
                {groupTitle !== undefined && (
                  <div className={css.pickerGroupTitle}>
                    <span
                      className={css.pickerGroupTitleName}
                      title={groupTitle === 'extensions' ? t('picker.groupHint.extensions') : undefined}
                    >{t(GROUP_TITLE_KEY[groupTitle])}</span>
                  </div>
                )}
                {node.section === firstTreeSection ? (
                  <ContentPickerPluginTree
                    nodes={nodes}
                    value={value}
                    state={pickerState}
                    t={t}
                    label={label}
                    busy={busy}
                    loading={loading}
                    pendingSections={pendingSections}
                    onRequestUnits={onRequestUnits}
                    unitBadge={unitBadge}
                  />
                ) : (
                  <div className={css.pickerGroup}>
                    <div className={css.pickerTreeRow}>
                      {expandable ? (
                        <button
                          type="button"
                          className={css.iconBtn}
                          data-size="sm"
                          aria-expanded={open}
                          aria-controls={unitsId(node.section)}
                          aria-label={open ? t('picker.collapse') : t('picker.expand')}
                          title={open ? t('picker.collapse') : t('picker.expand')}
                          onClick={onToggleExpand}
                        >
                          <ExpandChevron open={open} />
                        </button>
                      ) : (
                        <span className={css.pickerChevronSpacer} aria-hidden="true" />
                      )}
                      <Checkbox
                        checked={pickState === 'all'}
                        indeterminate={pickState === 'partial'}
                        onChange={(checked) => { commit(toggleSection(value, node, checked), focusOfSection(node.section)) }}
                        label={
                          <span className={css.categoryItem}>
                            <span className={css.categoryName}>{label(node.section)}</span>
                            {pickState === 'partial' && <Badge kind="info">{t('picker.partial')}</Badge>}
                            {highRisk?.(node.section) === true && (
                              <span title={t('picker.highRiskHint')}>
                                <Badge kind="warn">{t('picker.highRisk')}</Badge>
                              </span>
                            )}
                            {node.portability === 'deviceSpecific' && (
                              <Badge kind="warn">{t('picker.deviceSpecific')}</Badge>
                            )}
                            {node.sensitive === true && <Badge kind="warn">{t('picker.sensitive')}</Badge>}
                            {countState === 'pending' ? (
                              <span className={css.pickerCount}>{t('picker.loadingSection')}</span>
                            ) : countState === 'failed' ? (
                              <span className={`${css.pickerCount} ${css.warnText}`}>{t('picker.sectionLoadFailed')}</span>
                            ) : countState === 'count' ? (
                              <span className={css.pickerCount}>
                                {t('picker.selectedOf', { selected: String(picked), total: String(total) })}
                              </span>
                            ) : null}
                            {node.sizeBytes > 0 && (
                              <span className={`${css.sectionSize} ${css.mono}`}>{formatBytes(node.sizeBytes)}</span>
                            )}
                          </span>
                        }
                      />
                      {sectionAction?.(node.section)}
                    </div>
                    <Collapse open={open} id={unitsId(node.section)}>
                      <div className={css.pickerChildren}>
                        {countState === 'pending' && units.shown.length === 0 ? (
                          <div className={css.pickerTreeRow}>
                            <Spinner label={t('picker.loadingItems')} />
                          </div>
                        ) : (
                          <>
                            {groupUnits(units.shown).map((group, gi) => {
                              const groupState = groupPickState(value, group, node.section)
                              const groupPicked = groupSelectedCount(value, group, node.section)
                              const groupKey = node.section + ':' + (group.label ?? '__flat')
                              const groupOpen = group.label === null || expandedGroups[groupKey] === true
                              const groupBodyId = 'picker-units-' + node.section + '-g' + String(gi)
                              return (
                                <div key={groupKey}>
                                  {group.label !== null && (
                                    <div className={css.pickerTreeRow + ' ' + css.pickerSubgroup}>
                                      <button
                                        type="button"
                                        className={css.iconBtn}
                                        data-size="sm"
                                        aria-expanded={groupOpen}
                                        aria-controls={groupBodyId}
                                        aria-label={groupOpen ? t('picker.collapse') : t('picker.expand')}
                                        title={groupOpen ? t('picker.collapse') : t('picker.expand')}
                                        onClick={() => { setExpandedGroups({ ...expandedGroups, [groupKey]: !groupOpen }) }}
                                      >
                                        <ExpandChevron open={groupOpen} />
                                      </button>
                                      <Checkbox
                                        checked={groupState === 'all'}
                                        indeterminate={groupState === 'partial'}
                                        onChange={(checked) => { commit(toggleUnitGroup(value, node, group, checked), focusOfSection(node.section)) }}
                                        label={
                                          <span className={css.categoryItem}>
                                            <span className={css.pickerSubgroupName} title={redact(group.label)}>{redact(group.label)}</span>
                                            {groupState === 'partial' && <Badge kind="info">{t('picker.partial')}</Badge>}
                                            <span className={css.pickerCount}>
                                              {t('picker.selectedOf', { selected: String(groupPicked), total: String(group.units.length) })}
                                            </span>
                                          </span>
                                        }
                                      />
                                    </div>
                                  )}
                                  {group.label === null
                                    ? group.units.map((u) => (
                                      <ContentPickerUnitRow
                                        key={u.id}
                                        node={node}
                                        unit={u}
                                        depth={0}
                                        nodes={nodes}
                                        value={value}
                                        state={pickerState}
                                        t={t}
                                        unitBadge={unitBadge}
                                      />
                                    ))
                                    : (
                                      <Collapse open={groupOpen} id={groupBodyId}>
                                        <div className={css.pickerChildren}>
                                          {group.units.map((u) => (
                                            <ContentPickerUnitRow
                                              key={u.id}
                                              node={node}
                                              unit={u}
                                              depth={0}
                                              nodes={nodes}
                                              value={value}
                                              state={pickerState}
                                              t={t}
                                              unitBadge={unitBadge}
                                            />
                                          ))}
                                        </div>
                                      </Collapse>
                                    )}
                                </div>
                              )
                            })}
                            {units.hidden > 0 && (
                              <div className={css.pickerMore}>
                                <button
                                  type="button"
                                  className={css.ghostButton}
                                  data-size="sm"
                                  onClick={() => { setUnitPages({ ...unitPages, [node.section]: (unitPages[node.section] ?? 1) + 1 }) }}
                                >
                                  {t('picker.showAll', { count: String(node.units.length) })}
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </Collapse>
                  </div>
                )}
              </Fragment>
            )
          })}
        </div>
      )}

      {!hideFooter && (
        <div className={css.pickerFooter}>
          {t(
            mode === 'import'
              ? 'picker.summaryImport'
              : unreadSections > 0 ? 'export.compositionPartial' : 'picker.summary',
            {
              sections: String(summary.sections),
              units: String(summary.units),
              size: formatBytes(summary.sizeBytes),
            },
          )}
        </div>
      )}
    </div>
  )
}
