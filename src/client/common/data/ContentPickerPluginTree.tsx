import type { ReactNode } from 'react'
import type { SectionId } from '../../../schema/types.ts'
import type { TranslateNS } from '../../client-types.ts'
import {
  pluginEntryPickState,
  pluginEntryRoleGroups,
  pluginEntrySelectedCount,
  pluginEntryTotalCount,
  pluginEntryUnreadSections,
  pluginRoleGroupPickState,
  pluginRoleGroupSelectedCount,
  pluginRoleGroupTotalCount,
  pluginRoleGroupUnreadSections,
  pluginTreePickState,
  pluginTreeSelectedCount,
  pluginTreeTotalCount,
  pluginTreeUnreadSections,
  sectionPickState,
  selectedUnitCount,
  tailWeightedEllipsis,
  togglePluginEntry,
  togglePluginRoleGroup,
  togglePluginTree,
  toggleSection,
  toggleUnit,
  unitChecked,
  visibleUnits,
  type PluginTreeLeaf,
  type Selection,
  type SelectionSection,
} from '../../../ui/selection-model.ts'
import { formatBytes } from '../../../ui/report.ts'
import { redact } from '../../../security/redaction.ts'
import { Badge, Button, Checkbox, Empty, Spinner } from '../primitives/ui.tsx'
import { Collapse } from '../primitives/Motion.tsx'
import { ExpandChevron } from '../primitives/Icon.tsx'
import { focusOfSection, type ContentPickerState } from './use-content-picker-state.ts'
import { ContentPickerUnitRow, UNIT_NAME_MAX } from './ContentPickerUnitRow.tsx'
import css from '../../config-manager.module.css'

const PLUGIN_ROOT_KEY = 'plugin-root'

const leafTitle = (leaf: PluginTreeLeaf): string => (
  leaf.kind === 'plugin' || leaf.name === undefined
    ? redact(leaf.label)
    : redact(leaf.name) + ' · ' + redact(leaf.label)
)

const leafOrigin = (leaf: PluginTreeLeaf): string => (
  leaf.source === undefined ? '' : ' · ' + redact(leaf.source.profile)
)

export interface ContentPickerPluginTreeProps {
  nodes: SelectionSection[]
  value: Selection
  state: ContentPickerState
  t: TranslateNS<'config-manager'>
  label: (id: SectionId) => string
  busy: boolean
  loading: boolean
  pendingSections?: SectionId[]
  onRequestUnits?: (id: SectionId) => void
  unitBadge?: (section: SectionId, unitId: string) => ReactNode
}

export function ContentPickerPluginTree({
  nodes,
  value,
  state,
  t,
  label,
  busy,
  loading,
  pendingSections = [],
  onRequestUnits,
  unitBadge,
}: ContentPickerPluginTreeProps) {
  const { query, tree, expandedPlugins, setExpandedPlugins, unitPages, setUnitPages, setPendingChecks, commit } = state

  const bucketLabel = (section: SectionId): string => (
    section === 'plugins' ? t('picker.bucketPlugins')
      : section === 'pluginFiles' ? t('picker.bucketLooseFiles') : label(section)
  )

  const renderLeafRow = (leaf: PluginTreeLeaf) => {
    const leafName = leaf.kind === 'plugin'
      ? t('picker.pluginLeafPlugin')
      : redact(leaf.name ?? leaf.label)
    if (leaf.state !== 'present') {
      return (
        <div key={leaf.unitId} className={css.pickerUnit + ' ' + css.pickerUnitNested}>
          <span className={css.pickerChevronSpacer} aria-hidden="true" />
          <span className={css.categoryItem}>
            <span className={css.pickerUnitName} title={leafTitle(leaf) + leafOrigin(leaf)}>{leafName}</span>
            <span className={css.pickerCount}>
              {leaf.state === 'unread' ? t('picker.pluginAreaUnread') : t('picker.pluginAreaAbsent')}
            </span>
          </span>
        </div>
      )
    }
    return (
      <div key={leaf.unitId} className={css.pickerUnit + ' ' + css.pickerUnitNested}>
        <span className={css.pickerChevronSpacer} aria-hidden="true" />
        <Checkbox
          checked={unitChecked(value, leaf.section, leaf.unitId)}
          onChange={(checked) => { commit(toggleUnit(value, nodes, leaf.unitId, checked)) }}
          label={
            <span className={css.categoryItem}>
              <span className={css.pickerUnitName} title={leafTitle(leaf) + leafOrigin(leaf)}>{leafName}</span>
              {leaf.detail !== undefined && <span className={css.pickerUnitDetail}>{redact(leaf.detail)}</span>}
              {leaf.sizeBytes > 0 && <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(leaf.sizeBytes)}</span>}
            </span>
          }
        />
      </div>
    )
  }

  const rootKey = PLUGIN_ROOT_KEY
  const rootOpen = expandedPlugins[rootKey] === true || query.trim() !== ''
  const rootState = pluginTreePickState(value, tree)
  const rootPicked = pluginTreeSelectedCount(value, tree)
  const rootTotal = pluginTreeTotalCount(tree)
  const rootSize = tree.entries.reduce((n, e) => n + e.leaves.reduce((m, l) => m + l.sizeBytes, 0), 0)
  const rootUnread = pluginTreeUnreadSections(tree)

  const body = (
    <>
      {!tree.pluginsLoaded && (pendingSections.includes('plugins') || busy || loading) && (
        <div className={css.pickerTreeRow}>
          <Spinner label={t('picker.loadingItems')} />
        </div>
      )}
      {!tree.pluginsLoaded && !busy && !loading && (
        <div className={css.pickerMore}>
          <Badge kind="info">{t('picker.pluginAreaUnread')}</Badge>
          <Button size="sm" onClick={() => { for (const s of rootUnread) onRequestUnits?.(s) }}>{t('common.retry')}</Button>
        </div>
      )}
      {tree.pluginsLoaded
        && tree.entries.length === 0
        && tree.buckets.every((b) => b.units.length === 0)
        && <Empty>{t('picker.empty')}</Empty>}
      {tree.entries.map((entry) => {
        const open = expandedPlugins[entry.name] === true || query.trim() !== ''
        const pickState = pluginEntryPickState(value, entry)
        const picked = pluginEntrySelectedCount(value, entry)
        const total = pluginEntryTotalCount(entry)
        const unread = pluginEntryUnreadSections(entry)
        const entrySize = entry.leaves.reduce((n, l) => n + l.sizeBytes, 0)
        const bodyId = 'picker-plugin-' + entry.name
        const mainLeaf = entry.leaves.find((l) => l.kind === 'plugin')
        const roleGroups = pluginEntryRoleGroups(entry)
        return (
          <div key={entry.name} className={css.pickerGroup}>
            <div className={css.pickerTreeRow}>
              <button
                type="button"
                className={css.iconBtn}
                data-size="sm"
                aria-expanded={open}
                aria-controls={bodyId}
                aria-label={open ? t('picker.collapse') : t('picker.expand')}
                title={open ? t('picker.collapse') : t('picker.expand')}
                onClick={() => {
                  if (!open) for (const s of unread) onRequestUnits?.(s)
                  setExpandedPlugins({ ...expandedPlugins, [entry.name]: !open })
                }}
              >
                <ExpandChevron open={open} />
              </button>
              <Checkbox
                checked={pickState === 'all'}
                indeterminate={pickState === 'partial'}
                onChange={(checked) => {
                  if (!checked) {
                    setPendingChecks((prev) => prev.filter((p) => p.key !== entry.name && !p.key.startsWith(`${entry.name}\u0000`)))
                    commit(togglePluginEntry(value, nodes, entry, false))
                    return
                  }
                  for (const s of unread) onRequestUnits?.(s)
                  if (unread.length > 0) {
                    setPendingChecks((prev) => (prev.some((p) => p.key === entry.name) ? prev : [...prev, { key: entry.name, kind: 'entry' }]))
                  }
                  commit(togglePluginEntry(value, nodes, entry, true))
                }}
                label={
                  <span className={css.categoryItem}>
                    <span className={css.pickerUnitName} title={redact(entry.name)}>
                      {tailWeightedEllipsis(redact(entry.name), UNIT_NAME_MAX)}
                    </span>
                    {pickState === 'partial' && <Badge kind="info">{t('picker.partial')}</Badge>}
                    <span className={css.pickerCount}>
                      {t('picker.selectedOf', { selected: String(picked), total: String(total) })}
                    </span>
                    {entrySize > 0 && <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(entrySize)}</span>}
                    {unread.length > 0 && <span className={css.pickerCount}>{t('picker.pluginAreaUnread')}</span>}
                  </span>
                }
              />
            </div>
            <Collapse open={open} id={bodyId}>
              <div className={css.pickerChildren}>
                {mainLeaf !== undefined && renderLeafRow(mainLeaf)}
                {roleGroups.map((group) => {
                  const roleKey = `${entry.name}:role:${group.role}`
                  const roleOpen = expandedPlugins[roleKey] === true || query.trim() !== ''
                  const roleState = pluginRoleGroupPickState(value, group.leaves)
                  const rolePicked = pluginRoleGroupSelectedCount(value, group.leaves)
                  const roleTotal = pluginRoleGroupTotalCount(group.leaves)
                  const roleUnread = pluginRoleGroupUnreadSections(group.leaves)
                  const roleSize = group.leaves.reduce((n, l) => n + l.sizeBytes, 0)
                  const roleBodyId = `picker-plugin-${entry.name}-role-${group.role}`
                  const roleLabel = group.role === 'config' ? label('pluginData') : label('pluginAssets')
                  const pendingKey = `${entry.name}\u0000${group.role}`
                  return (
                    <div key={roleKey}>
                      <div className={css.pickerTreeRow}>
                        <button
                          type="button"
                          className={css.iconBtn}
                          data-size="sm"
                          aria-expanded={roleOpen}
                          aria-controls={roleBodyId}
                          aria-label={roleOpen ? t('picker.collapse') : t('picker.expand')}
                          title={roleOpen ? t('picker.collapse') : t('picker.expand')}
                          onClick={() => {
                            if (!roleOpen) for (const s of roleUnread) onRequestUnits?.(s)
                            setExpandedPlugins({ ...expandedPlugins, [roleKey]: !roleOpen })
                          }}
                        >
                          <ExpandChevron open={roleOpen} />
                        </button>
                        <Checkbox
                          checked={roleState === 'all'}
                          indeterminate={roleState === 'partial'}
                          onChange={(checked) => {
                            if (!checked) {
                              setPendingChecks((prev) => prev.filter((p) => p.key !== pendingKey))
                              commit(togglePluginRoleGroup(value, nodes, group.leaves, false))
                              return
                            }
                            for (const s of roleUnread) onRequestUnits?.(s)
                            if (roleUnread.length > 0) {
                              setPendingChecks((prev) => (
                                prev.some((p) => p.key === pendingKey && p.kind === 'role')
                                  ? prev
                                  : [...prev, { key: pendingKey, kind: 'role', role: group.role }]
                              ))
                            }
                            commit(togglePluginRoleGroup(value, nodes, group.leaves, true))
                          }}
                          label={
                            <span className={css.categoryItem}>
                              <span className={css.pickerUnitName}>{roleLabel}</span>
                              {roleState === 'partial' && <Badge kind="info">{t('picker.partial')}</Badge>}
                              <span className={css.pickerCount}>
                                {t('picker.selectedOf', { selected: String(rolePicked), total: String(roleTotal) })}
                              </span>
                              {roleSize > 0 && <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(roleSize)}</span>}
                              {roleUnread.length > 0 && <span className={css.pickerCount}>{t('picker.pluginAreaUnread')}</span>}
                            </span>
                          }
                        />
                      </div>
                      <Collapse open={roleOpen} id={roleBodyId}>
                        <div className={css.pickerChildren}>
                          {roleUnread.some((s) => pendingSections.includes(s)) ? (
                            <div className={css.pickerTreeRow}>
                              <Spinner label={t('picker.loadingItems')} />
                            </div>
                          ) : (
                            group.leaves.map((leaf) => renderLeafRow(leaf))
                          )}
                        </div>
                      </Collapse>
                    </div>
                  )
                })}
              </div>
            </Collapse>
          </div>
        )
      })}
    </>
  )

  const bucketsBody = (
    <>
      {tree.buckets.map((bucket) => {
        const node = nodes.find((n) => n.section === bucket.section)
        if (node === undefined) return null
        const key = 'bucket:' + bucket.section
        const open = expandedPlugins[key] === true
        const units = visibleUnits(bucket.units, unitPages[key] ?? 1)
        const bodyId = 'picker-bucket-' + bucket.section
        const bucketState = sectionPickState(value, node)
        return (
          <div key={key} className={css.pickerGroup}>
            <div className={css.pickerTreeRow}>
              {bucket.units.length > 0 || !bucket.loaded ? (
                <button
                  type="button"
                  className={css.iconBtn}
                  data-size="sm"
                  aria-expanded={open}
                  aria-controls={bodyId}
                  aria-label={open ? t('picker.collapse') : t('picker.expand')}
                  title={open ? t('picker.collapse') : t('picker.expand')}
                  onClick={() => {
                    if (!open && !bucket.loaded) onRequestUnits?.(bucket.section)
                    setExpandedPlugins({ ...expandedPlugins, [key]: !open })
                  }}
                >
                  <ExpandChevron open={open} />
                </button>
              ) : (
                <span className={css.pickerChevronSpacer} aria-hidden="true" />
              )}
              <Checkbox
                checked={bucketState === 'all'}
                indeterminate={bucketState === 'partial'}
                onChange={(checked) => { commit(toggleSection(value, node, checked), focusOfSection(node.section)) }}
                label={
                  <span className={css.categoryItem}>
                    <span className={css.pickerUnitName}>{bucketLabel(bucket.section)}</span>
                    {bucketState === 'partial' && <Badge kind="info">{t('picker.partial')}</Badge>}
                    {node.portability === 'deviceSpecific' && <Badge kind="warn">{t('picker.deviceSpecific')}</Badge>}
                    {!bucket.loaded && pendingSections.includes(bucket.section) ? (
                      <span className={css.pickerCount}>{t('picker.loadingSection')}</span>
                    ) : bucket.loaded ? (
                      <span className={css.pickerCount}>
                        {t('picker.selectedOf', {
                          selected: String(selectedUnitCount(value, node)),
                          total: String(node.units.length === 0 ? node.count : node.units.length),
                        })}
                      </span>
                    ) : null}
                  </span>
                }
              />
            </div>
            <Collapse open={open} id={bodyId}>
              <div className={css.pickerChildren}>
                {!bucket.loaded && pendingSections.includes(bucket.section) ? (
                  <div className={css.pickerTreeRow}>
                    <Spinner label={t('picker.loadingItems')} />
                  </div>
                ) : (
                  <>
                    {units.shown.map((u) => (
                      <ContentPickerUnitRow
                        key={u.id}
                        node={node}
                        unit={u}
                        depth={0}
                        nodes={nodes}
                        value={value}
                        state={state}
                        t={t}
                        unitBadge={unitBadge}
                      />
                    ))}
                    {units.hidden > 0 && (
                      <div className={css.pickerMore}>
                        <button
                          type="button"
                          className={css.ghostButton}
                          data-size="sm"
                          onClick={() => { setUnitPages({ ...unitPages, [key]: (unitPages[key] ?? 1) + 1 }) }}
                        >
                          {t('picker.showAll', { count: String(bucket.units.length) })}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </Collapse>
          </div>
        )
      })}
    </>
  )

  return (
    <>
      <div className={css.pickerGroup}>
        <div className={css.pickerTreeRow}>
          <button
            type="button"
            className={css.iconBtn}
            data-size="sm"
            aria-expanded={rootOpen}
            aria-controls="picker-plugin-root"
            aria-label={rootOpen ? t('picker.collapse') : t('picker.expand')}
            title={rootOpen ? t('picker.collapse') : t('picker.expand')}
            onClick={() => {
              if (!rootOpen) for (const s of rootUnread) onRequestUnits?.(s)
              setExpandedPlugins({ ...expandedPlugins, [rootKey]: !rootOpen })
            }}
          >
            <ExpandChevron open={rootOpen} />
          </button>
          <Checkbox
            checked={rootState === 'all'}
            indeterminate={rootState === 'partial'}
            onChange={(checked) => {
              if (!checked) {
                setPendingChecks([])
                commit(togglePluginTree(value, nodes, tree, false))
                return
              }
              for (const s of rootUnread) onRequestUnits?.(s)
              if (!tree.pluginsLoaded || tree.entries.some((e) => pluginEntryUnreadSections(e).length > 0)) {
                setPendingChecks((prev) => (prev.some((p) => p.kind === 'root') ? prev : [...prev, { key: rootKey, kind: 'root' }]))
              }
              commit(togglePluginTree(value, nodes, tree, true))
            }}
            label={
              <span className={css.categoryItem}>
                <span className={css.categoryName}>{t('picker.pluginRoot')}</span>
                {rootState === 'partial' && <Badge kind="info">{t('picker.partial')}</Badge>}
                <span className={css.pickerCount}>
                  {t('picker.selectedOf', { selected: String(rootPicked), total: String(rootTotal) })}
                </span>
                {rootSize > 0 && <span className={css.sectionSize + ' ' + css.mono}>{formatBytes(rootSize)}</span>}
                {rootUnread.length > 0 && <span className={css.pickerCount}>{t('picker.pluginAreaUnread')}</span>}
              </span>
            }
          />
        </div>
        <Collapse open={rootOpen} id="picker-plugin-root">
          <div className={css.pickerChildren}>
            {body}
            {bucketsBody}
          </div>
        </Collapse>
      </div>
    </>
  )
}
