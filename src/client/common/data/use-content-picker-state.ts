import { useEffect, useMemo, useState } from 'react'
import type { SectionId } from '../../../schema/types.ts'
import {
  applyChildUnitParentCoupling,
  applyPluginPendingChecks,
  applySessionAttachmentCoupling,
  applySessionParentCoupling,
  applySessionWorkspaceCoupling,
  childUnitsOf,
  filterPluginTree,
  filterSections,
  isPluginTreeSection,
  nestedChildUnitIds,
  pickerSummary,
  pluginTree,
  samePendingChecks,
  sameSelection,
  sessionChildUnits,
  type PluginPendingCheck,
  type Selection,
  type SelectionSection,
  type SessionParentChange,
  type SessionWorkspaceCouplingFocus,
} from '../../../ui/selection-model.ts'

export interface UseContentPickerStateOptions {
  nodes: SelectionSection[]
  value: Selection
  onChange: (next: Selection) => void
  mode: 'export' | 'import'
  pendingSections: SectionId[]
  failedSections: SectionId[]
}

export function focusOfSection(section: SectionId): SessionWorkspaceCouplingFocus {
  return section === 'sessions' ? 'sessions' : section === 'workspaces' ? 'workspaces' : 'both'
}

export function useContentPickerState({
  nodes,
  value,
  onChange,
  mode,
  pendingSections,
  failedSections,
}: UseContentPickerStateOptions) {
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [unitPages, setUnitPages] = useState<Record<string, number>>({})
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({})
  const [expandedPlugins, setExpandedPlugins] = useState<Record<string, boolean>>({})
  const [expandedUnits, setExpandedUnits] = useState<Record<string, boolean>>({})
  const [expandedChildGroups, setExpandedChildGroups] = useState<Record<string, boolean>>({})
  const [pendingChecks, setPendingChecks] = useState<PluginPendingCheck[]>([])

  const shownNodes = useMemo(() => {
    const out: SelectionSection[] = []
    for (const node of nodes) {
      if (node.section !== 'attachments') {
        out.push(node)
        continue
      }
      if (mode !== 'import') continue
      const orphans = node.units.filter((unit) => (unit.parentUnitIds ?? []).length === 0)
      if (orphans.length === 0) continue
      out.push({
        ...node,
        count: orphans.length,
        sizeBytes: node.units.length === 0 ? 0 : Math.round((node.sizeBytes * orphans.length) / node.units.length),
        units: orphans,
      })
    }
    return out
  }, [nodes, mode])

  const visible = useMemo(() => filterSections(shownNodes, query), [shownNodes, query])
  const matchCount = useMemo(() => ({
    sections: visible.length,
    units: visible.reduce((sum, node) => sum + node.units.length, 0),
  }), [visible])

  const fullTree = useMemo(() => pluginTree(nodes), [nodes])
  const filteredTree = useMemo(() => filterPluginTree(fullTree, query), [fullTree, query])
  const tree = filteredTree.entries.length === 0 && filteredTree.buckets.every((b) => b.units.length === 0)
    ? fullTree
    : filteredTree

  const treeSectionIds = visible.filter((n) => isPluginTreeSection(n.section)).map((n) => n.section)
  const firstTreeSection = treeSectionIds[0]
  const summary = pickerSummary(value, shownNodes)

  const childIndex = useMemo(() => childUnitsOf(nodes), [nodes])
  const sessionIndex = useMemo(() => sessionChildUnits(nodes), [nodes])
  const nestedIds = useMemo(() => nestedChildUnitIds(nodes), [nodes])
  const unitSection = useMemo(() => {
    const map = new Map<string, SelectionSection>()
    for (const node of nodes) for (const unit of node.units) map.set(unit.id, node)
    return map
  }, [nodes])

  const unreadSections = new Set([...pendingSections, ...failedSections]).size

  const commit = (
    next: Selection,
    focus: SessionWorkspaceCouplingFocus = 'both',
    parentChange?: SessionParentChange | readonly SessionParentChange[],
  ): void => {
    const changes: readonly SessionParentChange[] = parentChange === undefined
      ? []
      : Array.isArray(parentChange)
        ? (parentChange as readonly SessionParentChange[])
        : [parentChange as SessionParentChange]
    let coupled = next
    if (changes.length === 0) {
      coupled = applySessionParentCoupling(coupled, nodes)
      coupled = applyChildUnitParentCoupling(coupled, nodes)
    } else {
      for (const change of changes) {
        coupled = applySessionParentCoupling(coupled, nodes, change)
        coupled = applyChildUnitParentCoupling(coupled, nodes, change)
      }
    }
    const settled = applySessionWorkspaceCoupling(coupled, nodes, focus)
    onChange(applySessionAttachmentCoupling(value, settled, nodes))
  }

  useEffect(() => {
    if (pendingChecks.length === 0) return
    const { selection, remaining } = applyPluginPendingChecks(value, nodes, tree, pendingChecks)
    if (!samePendingChecks(remaining, pendingChecks)) setPendingChecks(remaining)
    if (!sameSelection(selection, value)) commit(selection)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingChecks, tree, nodes, value])

  return {
    query,
    setQuery,
    expanded,
    setExpanded,
    unitPages,
    setUnitPages,
    expandedGroups,
    setExpandedGroups,
    expandedPlugins,
    setExpandedPlugins,
    expandedUnits,
    setExpandedUnits,
    expandedChildGroups,
    setExpandedChildGroups,
    setPendingChecks,
    shownNodes,
    visible,
    matchCount,
    tree,
    firstTreeSection,
    summary,
    childIndex,
    sessionIndex,
    nestedIds,
    unitSection,
    unreadSections,
    commit,
  }
}

export type ContentPickerState = ReturnType<typeof useContentPickerState>
