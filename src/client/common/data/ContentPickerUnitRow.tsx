import { Fragment, type ReactNode } from 'react'
import type { SectionId } from '../../../schema/types.ts'
import type { TranslateNS } from '../../client-types.ts'
import {
  tailWeightedEllipsis,
  toggleUnit,
  unitChecked,
  type Selection,
  type SelectionSection,
  type SelectionUnit,
} from '../../../ui/selection-model.ts'
import { formatBytes } from '../../../ui/report.ts'
import { redact } from '../../../security/redaction.ts'
import { Badge, Checkbox } from '../primitives/ui.tsx'
import { Collapse } from '../primitives/Motion.tsx'
import { ExpandChevron } from '../primitives/Icon.tsx'
import { focusOfSection, type ContentPickerState } from './use-content-picker-state.ts'
import css from '../../config-manager.module.css'

/** 单元名显示长度上限（配合 .pickerUnitName 的 CSS 省略做兜底；UI-16） */
export const UNIT_NAME_MAX = 44

export interface ContentPickerUnitRowProps {
  node: SelectionSection
  unit: SelectionUnit
  depth: number
  nodes: SelectionSection[]
  value: Selection
  state: ContentPickerState
  t: TranslateNS<'config-manager'>
  unitBadge?: (section: SectionId, unitId: string) => ReactNode
}

interface ChildGroupProps {
  groupKey: string
  title: string
  children: readonly SelectionUnit[]
  depth: number
  nodes: SelectionSection[]
  value: Selection
  state: ContentPickerState
  t: TranslateNS<'config-manager'>
  unitBadge?: (section: SectionId, unitId: string) => ReactNode
}

function ChildGroup({
  groupKey,
  title,
  children,
  depth,
  nodes,
  value,
  state,
  t,
  unitBadge,
}: ChildGroupProps) {
  const { query, expandedChildGroups, setExpandedChildGroups, unitSection, commit } = state
  const open = query.trim() !== '' || expandedChildGroups[groupKey] === true
  const bodyId = 'picker-child-group-' + groupKey.replace(/[^A-Za-z0-9_-]/g, '_')
  const picked = children.filter((child) => {
    const owner = unitSection.get(child.id)
    return owner !== undefined && unitChecked(value, owner.section, child.id)
  }).length
  const allPicked = children.length > 0 && picked === children.length

  return (
    <div className={css.pickerGroup}>
      <div className={css.pickerChildGroupRow}>
        <button
          type="button"
          className={css.iconBtn}
          data-size="sm"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={open ? t('picker.collapse') : t('picker.expand')}
          title={open ? t('picker.collapse') : t('picker.expand')}
          onClick={() => { setExpandedChildGroups({ ...expandedChildGroups, [groupKey]: !open }) }}
        >
          <ExpandChevron open={open} />
        </button>
        <Checkbox
          checked={allPicked}
          indeterminate={picked > 0 && !allPicked}
          onChange={(checked) => {
            let next = value
            for (const child of children) next = toggleUnit(next, nodes, child.id, checked)
            commit(next, 'both', children.map((child) => ({ unitId: child.id, checked })))
          }}
          label={
            <span className={css.categoryItem}>
              <span className={css.pickerUnitName}>{title}</span>
              <span className={css.pickerCount}>
                {t('picker.selectedOf', { selected: String(picked), total: String(children.length) })}
              </span>
            </span>
          }
        />
      </div>
      <Collapse open={open} id={bodyId}>
        <div className={css.pickerChildren}>
          {children.map((child) => {
            const owner = unitSection.get(child.id)
            return owner === undefined ? null : (
              <ContentPickerUnitRow
                key={child.id}
                node={owner}
                unit={child}
                depth={depth}
                nodes={nodes}
                value={value}
                state={state}
                t={t}
                unitBadge={unitBadge}
              />
            )
          })}
        </div>
      </Collapse>
    </div>
  )
}

export function ContentPickerUnitRow({
  node,
  unit: u,
  depth,
  nodes,
  value,
  state,
  t,
  unitBadge,
}: ContentPickerUnitRowProps) {
  const { query, sessionIndex, childIndex, expandedUnits, setExpandedUnits, commit } = state
  const safeLabel = redact(u.label)
  const subagents = depth === 0 ? (sessionIndex.get(u.id) ?? []) : []
  const attachments = childIndex.get(u.id) ?? []
  const hasChildren = subagents.length > 0 || attachments.length > 0
  const open = hasChildren && (query.trim() !== '' || expandedUnits[u.id] === true)
  const bodyId = 'picker-unit-children-' + u.id.replace(/[^A-Za-z0-9_-]/g, '_')

  return (
    <Fragment>
      <div className={css.pickerUnit + ' ' + css.pickerUnitNested}>
        {hasChildren ? (
          <button
            type="button"
            className={css.iconBtn}
            data-size="sm"
            aria-expanded={open}
            aria-controls={bodyId}
            aria-label={open ? t('picker.collapse') : t('picker.expand')}
            title={open ? t('picker.collapse') : t('picker.expand')}
            onClick={() => { setExpandedUnits({ ...expandedUnits, [u.id]: !open }) }}
          >
            <ExpandChevron open={open} />
          </button>
        ) : (
          <span className={css.pickerChevronSpacer} aria-hidden="true" />
        )}
        <Checkbox
          checked={unitChecked(value, node.section, u.id)}
          onChange={(checked) => { commit(toggleUnit(value, nodes, u.id, checked), focusOfSection(node.section), { unitId: u.id, checked }) }}
          label={
            <span className={css.categoryItem}>
              {u.blank === true ? (
                <span className={css.pickerUnitName} title={safeLabel}>{t('picker.blankSession')}</span>
              ) : (
                <span className={css.pickerUnitName} title={safeLabel}>{tailWeightedEllipsis(safeLabel, UNIT_NAME_MAX)}</span>
              )}
              {u.lockedWith !== undefined && (
                <span title={t('picker.lockedHint')}><Badge kind="warn">{t('picker.locked')}</Badge></span>
              )}
              {u.fileCount !== undefined && u.fileCount > 1 && (
                <span className={css.pickerCount}>{t('picker.fileCount', { count: String(u.fileCount) })}</span>
              )}
              {unitBadge?.(node.section, u.id)}
              {u.detail !== undefined && <span className={css.pickerUnitDetail}>{redact(u.detail)}</span>}
              {u.sizeBytes > 0 && (
                <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(u.sizeBytes)}</span>
              )}
            </span>
          }
        />
      </div>
      {hasChildren && (
        <Collapse open={open} id={bodyId}>
          <div className={css.pickerChildren}>
            {subagents.length > 0 && (
              <ChildGroup
                groupKey={u.id + '::subagents'}
                title={t('picker.subagentsGroup')}
                children={subagents}
                depth={depth + 1}
                nodes={nodes}
                value={value}
                state={state}
                t={t}
                unitBadge={unitBadge}
              />
            )}
            {attachments.length > 0 && (
              <ChildGroup
                groupKey={u.id + '::attachments'}
                title={t('picker.attachmentsGroup')}
                children={attachments}
                depth={depth + 1}
                nodes={nodes}
                value={value}
                state={state}
                t={t}
                unitBadge={unitBadge}
              />
            )}
          </div>
        </Collapse>
      )}
    </Fragment>
  )
}
