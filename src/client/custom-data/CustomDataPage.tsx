/**
 * 自定义数据规则页（issue #179 多规则版）：每条规则独立命名、独立声明 `dsh.dataDirs`。
 *
 * 只用现有组件与真实样式类（SectionCard / Card / RowList / Button / Badge / Chip / Banner /
 * Empty / Segmented / Select / IconButton）；动作只映射现有 API：
 * GET/PUT `/custom-data`（`{ rules, diagnostics }`）、POST 扫描、`pickNativePath`。
 * 改动自动保存（600ms 防抖 + 关页前 flush）；错误（JSON 语法 / 服务端 400）在页面顶部 Banner 显示。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  CustomDataCandidate,
  CustomDataDiagnostics,
  CustomDataRule,
  CustomDataRulesResponse,
  ConfigManagerApi,
} from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import {
  Badge,
  Banner,
  Button,
  Card,
  Chip,
  Empty,
  IconButton,
  Segmented,
} from '../common/primitives/ui.tsx'
import { RowList, SectionCard } from '../common/layout/index.ts'
import { Select } from '../common/primitives/Select.tsx'
import { DeleteIcon } from '../common/primitives/Icon.tsx'
import { ConfigManagerApiError } from '../common/infra/http.ts'
import { formatBytes } from '../../ui/report.ts'
import css from '../config-manager.module.css'

export interface CustomDataPageProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
}

type RootChoice = 'osHome' | 'dshHome'
type ViewMode = 'list' | 'json'

interface Area {
  root?: RootChoice
  id?: string
  label?: string
  path?: string
  role?: 'config' | 'assets' | 'cache'
  allowOutsideHome?: boolean
  include?: unknown
  exclude?: unknown
  children?: unknown
  env?: unknown
  resolve?: unknown
  required?: unknown
  backup?: string
  [key: string]: unknown
}

const EMPTY_DIAGNOSTICS: CustomDataDiagnostics = { ruleErrors: [], dropped: [], warnings: [], areasTruncated: 0 }

const ABSOLUTE_RE = /^(\/|[A-Za-z]:)/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isArea = (value: unknown): value is Area => isRecord(value)

const areaPathOf = (value: unknown): string => (isArea(value) && typeof value.path === 'string' ? value.path : '')

const jsonTextsOf = (rules: readonly CustomDataRule[]): Record<string, string> =>
  Object.fromEntries(rules.map((rule) => [rule.id, JSON.stringify(rule.dataDirs, null, 2)]))

const monoEllipsis = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minWidth: 0,
} as const

const rowInline = { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 } as const
const headerRow = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 } as const
const addRow = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 } as const
const ruleStack = { display: 'flex', flexDirection: 'column', gap: 4 } as const
/** `.segGroup` 自带 10px 下外边距（给独立一行用）；放进工具行时抵消掉，避免整段往上偏 5px。 */
const segAligned = { display: 'flex', alignItems: 'center', marginBottom: 'calc(var(--cm-sp-5) * -1)' } as const

export function CustomDataPage({ api, t }: CustomDataPageProps) {
  const [rules, setRules] = useState<CustomDataRule[]>([])
  const [views, setViews] = useState<Record<string, ViewMode>>({})
  const [jsonTexts, setJsonTexts] = useState<Record<string, string>>({})
  const [diagnostics, setDiagnostics] = useState<CustomDataDiagnostics>(EMPTY_DIAGNOSTICS)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [candidates, setCandidates] = useState<CustomDataCandidate[]>([])
  const [scanned, setScanned] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [targetRuleId, setTargetRuleId] = useState('')
  const [addRoots, setAddRoots] = useState<Record<string, RootChoice>>({})
  const [addPaths, setAddPaths] = useState<Record<string, string>>({})
  const [addOpen, setAddOpen] = useState<Record<string, boolean>>({})
  const seqRef = useRef(0)
  /** 自动保存：dirty 触发防抖保存；rev 判断请求期间是否又有新改动；saving 防并发。 */
  const dirtyRef = useRef(false)
  const revRef = useRef(0)
  const savingRef = useRef(false)

  const markDirty = (): void => {
    revRef.current += 1
    dirtyRef.current = true
    setDirty(true)
    setError(null)
  }

  const applyResponse = useCallback((res: CustomDataRulesResponse): void => {
    const next = res.rules
    setRules(next)
    setJsonTexts(jsonTextsOf(next))
    setDiagnostics(res.diagnostics)
    dirtyRef.current = false
    setDirty(false)
    setError(null)
    setTargetRuleId((prev) => (next.some((rule) => rule.id === prev) ? prev : (next[0]?.id ?? '')))
    setViews((prev) => {
      const kept: Record<string, ViewMode> = {}
      for (const rule of next) {
        if (prev[rule.id] === 'json') kept[rule.id] = 'json'
      }
      return kept
    })
  }, [])

  const load = useCallback((): void => {
    setError(null)
    api.getCustomDataRules().then(applyResponse, (err: unknown) => {
      setError(`${t('customData.loadFailed')}: ${err instanceof Error ? err.message : String(err)}`)
    })
  }, [api, applyResponse, t])

  useEffect(() => { load() }, [load])

  const targetRule = rules.find((rule) => rule.id === targetRuleId) ?? rules[0]
  const rootOptions = [
    { value: 'dshHome', label: t('customData.root.dshHome') },
    { value: 'osHome', label: t('customData.root.osHome') },
  ]

  const readJsonDraft = (rule: CustomDataRule): unknown[] | null => {
    let parsed: unknown
    try {
      parsed = JSON.parse(jsonTexts[rule.id] ?? '[]')
    } catch {
      setError(t('customData.invalidJson'))
      return null
    }
    if (!Array.isArray(parsed)) {
      setError(t('customData.invalidJson'))
      return null
    }
    return parsed
  }

  /** 列表与 JSON 视图共用同一份草稿；该规则正在 JSON 视图时先解析文本。 */
  const mutateRule = (ruleId: string, mutate: (draft: unknown[]) => unknown[]): void => {
    const rule = rules.find((item) => item.id === ruleId)
    if (rule === undefined) return
    const draft = views[ruleId] === 'json' ? readJsonDraft(rule) : rule.dataDirs
    if (draft === null) return
    const next = mutate(draft)
    setRules(rules.map((item) => (item.id === ruleId ? { ...item, dataDirs: next } : item)))
    setJsonTexts({ ...jsonTexts, [ruleId]: JSON.stringify(next, null, 2) })
    markDirty()
  }

  const changeView = (ruleId: string, next: ViewMode): void => {
    if ((views[ruleId] ?? 'list') === next) return
    const rule = rules.find((item) => item.id === ruleId)
    if (rule === undefined) return
    if (next === 'json') {
      setJsonTexts({ ...jsonTexts, [ruleId]: JSON.stringify(rule.dataDirs, null, 2) })
      setViews({ ...views, [ruleId]: 'json' })
      setError(null)
      return
    }
    const draft = readJsonDraft(rule)
    if (draft === null) return
    setRules(rules.map((item) => (item.id === ruleId ? { ...item, dataDirs: draft } : item)))
    setJsonTexts({ ...jsonTexts, [ruleId]: JSON.stringify(draft, null, 2) })
    setViews({ ...views, [ruleId]: 'list' })
    setError(null)
  }

  const uniqueRuleName = (base: string): string => {
    const taken = new Set(rules.map((rule) => rule.name.trim()))
    if (!taken.has(base)) return base
    let n = 2
    while (taken.has(`${base} ${String(n)}`)) n += 1
    return `${base} ${String(n)}`
  }

  const addRule = (): void => {
    const id = `rule-${Date.now().toString(36)}${(seqRef.current++).toString(36)}`
    const name = uniqueRuleName(t('customData.newRuleName'))
    setRules([...rules, { id, name, dataDirsVersion: 2, dataDirs: [] }])
    setJsonTexts({ ...jsonTexts, [id]: '[]' })
    markDirty()
  }

  const renameRule = (ruleId: string, name: string): void => {
    setRules(rules.map((rule) => (rule.id === ruleId ? { ...rule, name } : rule)))
    markDirty()
  }

  const removeRule = (ruleId: string): void => {
    setRules(rules.filter((rule) => rule.id !== ruleId))
    const nextViews = { ...views }
    delete nextViews[ruleId]
    setViews(nextViews)
    const nextTexts = { ...jsonTexts }
    delete nextTexts[ruleId]
    setJsonTexts(nextTexts)
    const nextRoots = { ...addRoots }
    delete nextRoots[ruleId]
    setAddRoots(nextRoots)
    const nextPaths = { ...addPaths }
    delete nextPaths[ruleId]
    setAddPaths(nextPaths)
    const nextOpen = { ...addOpen }
    delete nextOpen[ruleId]
    setAddOpen(nextOpen)
    markDirty()
  }

  const removeArea = (ruleId: string, index: number): void => {
    mutateRule(ruleId, (draft) => draft.filter((_, i) => i !== index))
  }

  const setAddPath = (ruleId: string, value: string): void => {
    setAddPaths({ ...addPaths, [ruleId]: value })
    setError(null)
  }

  const toggleAdd = (ruleId: string): void => {
    const rule = rules.find((item) => item.id === ruleId)
    if (rule === undefined) return
    if (views[ruleId] === 'json') {
      // JSON 视图里点「添加目录」：先按 JSON 草稿校验，再切回列表并展开添加行。
      const draft = readJsonDraft(rule)
      if (draft === null) return
      setRules(rules.map((item) => (item.id === ruleId ? { ...item, dataDirs: draft } : item)))
      setJsonTexts({ ...jsonTexts, [ruleId]: JSON.stringify(draft, null, 2) })
      setViews({ ...views, [ruleId]: 'list' })
      setAddOpen({ ...addOpen, [ruleId]: true })
      setError(null)
      return
    }
    setAddOpen({ ...addOpen, [ruleId]: addOpen[ruleId] !== true })
    setError(null)
  }

  const addArea = (ruleId: string): void => {
    const value = (addPaths[ruleId] ?? '').trim()
    if (value === '') return
    const root = addRoots[ruleId] ?? 'dshHome'
    const area: Area = ABSOLUTE_RE.test(value)
      ? { path: value, id: `custom-${Date.now().toString(36)}${(seqRef.current++).toString(36)}`, allowOutsideHome: true, role: 'config' }
      : root === 'dshHome'
        ? { root: 'dshHome', path: value, role: 'config' }
        : { path: value, role: 'config' }
    mutateRule(ruleId, (draft) => [...draft, area])
    setAddPath(ruleId, '')
  }

  const addCandidate = (candidate: CustomDataCandidate): void => {
    if (targetRule === undefined) return
    mutateRule(targetRule.id, (draft) => [
      ...draft,
      {
        ...(candidate.root === 'dshHome' ? { root: 'dshHome' as const } : {}),
        path: candidate.name,
        role: 'config' as const,
      },
    ])
    setCandidates(candidates.filter((item) => !(item.root === candidate.root && item.name === candidate.name)))
  }

  const browse = (ruleId: string): void => {
    const root = addRoots[ruleId] ?? 'dshHome'
    api.pickNativePath(undefined, t('customData.browseTitle'), root).then((res) => {
      if (res.ok) {
        setAddPaths((prev) => ({ ...prev, [ruleId]: res.path }))
        setError(null)
      }
    }, (err: unknown) => {
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  const scan = (): void => {
    setScanning(true)
    setError(null)
    api.scanCustomData().then((res) => {
      setCandidates(res.candidates)
      setScanned(true)
      setScanning(false)
    }, (err: unknown) => {
      setScanning(false)
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  const save = (): void => {
    if (savingRef.current) return
    const rev = revRef.current
    const draft: CustomDataRule[] = []
    for (const rule of rules) {
      if (views[rule.id] === 'json') {
        let parsed: unknown
        try {
          parsed = JSON.parse(jsonTexts[rule.id] ?? '[]')
        } catch {
          dirtyRef.current = false
          setDirty(false)
          setError(t('customData.invalidJson'))
          return
        }
        if (!Array.isArray(parsed)) {
          dirtyRef.current = false
          setDirty(false)
          setError(t('customData.invalidJson'))
          return
        }
        draft.push({ ...rule, dataDirs: parsed })
      } else {
        draft.push(rule)
      }
    }
    savingRef.current = true
    setSaving(true)
    setError(null)
    api.saveCustomDataRules({ rules: draft }).then((res) => {
      savingRef.current = false
      setSaving(false)
      setDiagnostics(res.diagnostics)
      // 保存期间又有新改动 → 保持 dirty，防抖效果会再发一次；否则视为已保存。
      if (revRef.current === rev) {
        dirtyRef.current = false
        setDirty(false)
      }
    }, (err: unknown) => {
      savingRef.current = false
      setSaving(false)
      // 保存被拒后不自动重试：等用户下一次改动再触发。
      dirtyRef.current = false
      setDirty(false)
      const payload = err instanceof ConfigManagerApiError && isRecord(err.payload) ? err.payload : undefined
      const returned = payload !== undefined && isRecord(payload['diagnostics'])
        ? payload['diagnostics'] as unknown as CustomDataDiagnostics
        : undefined
      if (returned !== undefined) setDiagnostics(returned)
      const hasOverlap = returned?.dropped?.some((item) => item.reason === 'duplicate-rule-path') ?? false
      const hasRuleErrors = (returned?.ruleErrors?.length ?? 0) > 0
      if (hasOverlap) setError(t('customData.saveFailedOverlap'))
      else if (hasRuleErrors) setError(t('customData.saveFailedRules'))
      else setError(`${t('customData.saveFailed')}: ${err instanceof Error ? err.message : String(err)}`)
    })
  }

  // 自动保存：改动后 600ms 防抖 PUT；关页时把尚未发出的改动立即 flush。
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => {
    if (!dirty || saving) return
    const timer = window.setTimeout(() => { saveRef.current() }, 600)
    return () => { window.clearTimeout(timer) }
  }, [rules, jsonTexts, views, dirty, saving])
  useEffect(() => () => {
    if (dirtyRef.current && !savingRef.current) saveRef.current()
  }, [])

  const ruleNameOf = (ruleId: string): string => {
    const rule = rules.find((item) => item.id === ruleId)
    return rule === undefined || rule.name.trim() === '' ? ruleId : rule.name
  }

  const roleLabel = (role: Area['role']): string => {
    if (role === 'assets') return t('customData.role.assets')
    if (role === 'cache') return t('customData.role.cache')
    return t('customData.role.config')
  }

  /* ---- 规则卡 ---- */
  const ruleCards = rules.map((rule) => {
    const view = views[rule.id] ?? 'list'
    const areas = rule.dataDirs
    const path = addPaths[rule.id] ?? ''
    const absoluteInput = ABSOLUTE_RE.test(path.trim())
    const areaItems = areas.map((item, index) => {
      const area: Area = isArea(item) ? item : {}
      const p = areaPathOf(item)
      const external = ABSOLUTE_RE.test(p) || area.allowOutsideHome === true
      const location = p === ''
        ? `(dataDirs[${String(index)}])`
        : ABSOLUTE_RE.test(p)
          ? p
          : `${area.root === 'dshHome' ? 'DSH' : 'Home'}/${p}`
      const meta = isArea(item)
        ? [
            typeof area.label === 'string' && area.label !== '' ? area.label : null,
            roleLabel(area.role),
            external ? t('customData.external') : null,
          ].filter((part): part is string => part !== null).join(' · ')
        : t('customData.unparsable')
      const dropped = diagnostics.dropped.find((entry) => (
        entry.ruleId === rule.id && entry.path === p && (p !== '' || entry.path === '(dataDirs)')
      ))
      return {
        id: `${rule.id}:${String(index)}:${location}`,
        content: (
          <div style={rowInline}>
            <span className={css.mono} style={monoEllipsis} title={location}>{location}</span>
            <span className={css.hint} style={{ flex: 'none' }}>{meta}</span>
          </div>
        ),
        actions: (
          <>
            {dropped !== undefined && (
              <Badge kind="warn" title={dropped.reason}>{t('customData.skippedBadge')}</Badge>
            )}
            <IconButton
              icon={<DeleteIcon size={14} />}
              label={t('customData.removeArea')}
              title={t('customData.removeAreaTitle')}
              danger
              onClick={() => { removeArea(rule.id, index) }}
            />
          </>
        ),
      }
    })
    return (
      <Card key={rule.id} ariaLabel={`${t('customData.rule')}${t('common.labelSeparator')}${rule.name}`} style={{ marginBottom: 0 }}>
        <div style={headerRow}>
          <input
            className={css.input}
            style={{ flex: '1 1 120px', minWidth: 0, fontWeight: 600 }}
            value={rule.name}
            placeholder={t('customData.ruleName')}
            aria-label={t('customData.ruleName')}
            onChange={(event) => { renameRule(rule.id, event.target.value) }}
          />
          <Chip title={t('customData.areas', { count: String(areas.length) })}>
            {t('customData.areas', { count: String(areas.length) })}
          </Chip>
          <span style={segAligned}>
            <Segmented
              items={[
                { id: 'list', label: t('customData.view.list') },
                { id: 'json', label: t('customData.view.json') },
              ]}
              active={view}
              onChange={(id) => { changeView(rule.id, id === 'json' ? 'json' : 'list') }}
              ariaLabel={t('customData.ruleView')}
            />
          </span>
          <Button onClick={() => { toggleAdd(rule.id) }}>{t('customData.addDir')}</Button>
          <IconButton
            icon={<DeleteIcon size={14} />}
            label={t('customData.deleteRule')}
            title={t('customData.deleteRuleTitle')}
            danger
            onClick={() => { removeRule(rule.id) }}
          />
        </div>
        {view === 'json' ? (
          <textarea
            className={`${css.input} ${css.mono}`}
            style={{ width: '100%', height: 160, padding: 'var(--cm-sp-2) var(--cm-sp-4)', resize: 'vertical', lineHeight: 1.6, boxSizing: 'border-box' }}
            value={jsonTexts[rule.id] ?? '[]'}
            spellCheck={false}
            aria-label={t('customData.ruleJson')}
            onChange={(event) => {
              setJsonTexts({ ...jsonTexts, [rule.id]: event.target.value })
              markDirty()
            }}
          />
        ) : areas.length === 0 ? (
          <Empty>{t('customData.noAreas')}</Empty>
        ) : (
          <RowList items={areaItems} density="compact" ariaLabel={`${rule.name} ${t('customData.rule')}`} />
        )}
        {view === 'list' && addOpen[rule.id] === true && (
          <div style={addRow}>
            <Select
              value={addRoots[rule.id] ?? 'dshHome'}
              options={rootOptions}
              disabled={absoluteInput}
              ariaLabel={t('customData.root')}
              onChange={(value) => { setAddRoots({ ...addRoots, [rule.id]: value === 'dshHome' ? 'dshHome' : 'osHome' }) }}
            />
            <input
              className={css.input}
              style={{ flex: '1 1 120px', minWidth: 0 }}
              value={path}
              placeholder={t('customData.pathPlaceholder')}
              aria-label={t('customData.path')}
              onChange={(event) => { setAddPath(rule.id, event.target.value) }}
            />
            <Button onClick={() => { browse(rule.id) }}>{t('customData.browse')}</Button>
            <Button variant="primary" disabled={path.trim() === ''} onClick={() => { addArea(rule.id) }}>
              {t('customData.add')}
            </Button>
          </div>
        )}
      </Card>
    )
  })

  /* ---- 未声明目录 ---- */
  const candidateItems = candidates.map((candidate) => {
    const location = `${candidate.root === 'dshHome' ? 'DSH' : 'Home'}/${candidate.name}`
    const meta = [
      t('customData.fileCount', { count: candidate.fileCount.toLocaleString('en-US') }),
      formatBytes(candidate.bytes),
      candidate.truncated ? t('customData.truncated') : null,
    ].filter((part): part is string => part !== null && part !== '').join(' · ')
    return {
      id: `${candidate.root}:${candidate.name}`,
      content: (
        <div style={rowInline}>
          <span className={css.mono} style={monoEllipsis} title={location}>{location}</span>
          <span className={css.hint} style={{ flex: 'none' }}>{meta}</span>
        </div>
      ),
      actions: (
        <Button size="sm" disabled={targetRule === undefined} onClick={() => { addCandidate(candidate) }}>
          {t('customData.add')}
        </Button>
      ),
    }
  })

  /* ---- 诊断 ---- */
  const diagnosticItems = [
    ...diagnostics.ruleErrors.map((item, index) => ({
      id: `rule-error-${String(index)}`,
      content: (
        <div style={rowInline}>
          <span className={css.mono} style={monoEllipsis} title={item.ruleId ?? `#${String(item.index + 1)}`}>
            {item.ruleId ?? `#${String(item.index + 1)}`}
          </span>
          <span className={css.hint} style={{ flex: 'none' }}>
            {t('customData.ruleSkipped', { index: String(item.index + 1) })}
          </span>
        </div>
      ),
      actions: <Badge kind="warn">{item.reason}</Badge>,
    })),
    ...diagnostics.dropped.map((item, index) => ({
      id: `dropped-${String(index)}`,
      content: (
        <div style={rowInline}>
          <span className={css.mono} style={monoEllipsis} title={item.path}>{item.path}</span>
          <span className={css.hint} style={{ flex: 'none' }}>
            {ruleNameOf(item.ruleId)} · {item.reason === 'duplicate-rule-path' ? t('customData.areaDroppedOverlap') : t('customData.areaDropped')}
          </span>
        </div>
      ),
      actions: <Badge kind="warn">{item.reason}</Badge>,
    })),
    ...diagnostics.warnings.map((item, index) => ({
      id: `warning-${String(index)}`,
      content: (
        <div style={rowInline}>
          <span className={css.mono} style={monoEllipsis} title={item.path}>{item.path}</span>
          <span className={css.hint} style={{ flex: 'none' }}>{ruleNameOf(item.ruleId)} · {item.field} = {item.value}</span>
        </div>
      ),
    })),
  ]
  const hasDiagnostics = diagnostics.fileError !== undefined
    || diagnostics.ruleErrors.length > 0
    || diagnostics.dropped.length > 0
    || diagnostics.warnings.length > 0
    || diagnostics.areasTruncated > 0
  const diagnosticSubtitle = [
    diagnostics.ruleErrors.length > 0 ? t('customData.ruleErrorCount', { count: String(diagnostics.ruleErrors.length) }) : null,
    diagnostics.dropped.length > 0 ? t('customData.droppedCount', { count: String(diagnostics.dropped.length) }) : null,
    diagnostics.warnings.length > 0 ? t('customData.warningCount', { count: String(diagnostics.warnings.length) }) : null,
    diagnostics.areasTruncated > 0 ? t('customData.truncatedCount', { count: String(diagnostics.areasTruncated) }) : null,
  ].filter((part): part is string => part !== null).join(' · ')

  const candidateActions = (
    <>
      {targetRule !== undefined && (
        <>
          <span className={css.hint}>{t('customData.addTo')}</span>
          <Select
            value={targetRule.id}
            options={rules.map((rule) => ({ value: rule.id, label: rule.name.trim() === '' ? rule.id : rule.name }))}
            ariaLabel={t('customData.targetRule')}
            style={{ maxWidth: 150 }}
            onChange={setTargetRuleId}
          />
        </>
      )}
      <Button size="sm" loading={scanning} onClick={scan}>{t('customData.scan')}</Button>
    </>
  )

  return (
    <div className={css.pageContent} style={{ gap: 6 }}>
      {error !== null && <Banner kind="error">{error}</Banner>}

      <SectionCard
        title={t('customData.rules')}
        badge={rules.length > 0 ? <Chip>{t('customData.ruleCount', { count: String(rules.length) })}</Chip> : undefined}
        actions={rules.length > 0
          ? <Button size="sm" onClick={addRule}>{t('customData.newRule')}</Button>
          : undefined}
      >
        {rules.length === 0 ? (
          <Empty>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
              <span>{t('customData.emptyTitle')}</span>
              <Button variant="primary" onClick={addRule}>{t('customData.newRule')}</Button>
            </div>
          </Empty>
        ) : (
          <div style={ruleStack}>{ruleCards}</div>
        )}
      </SectionCard>

      {hasDiagnostics && (
        <SectionCard title={t('customData.diagnostics')} subtitle={diagnosticSubtitle}>
          {diagnostics.fileError !== undefined && <Banner kind="error">{diagnostics.fileError}</Banner>}
          {diagnosticItems.length > 0 && (
            <RowList items={diagnosticItems} density="compact" ariaLabel={t('customData.diagnostics')} />
          )}
          {diagnostics.areasTruncated > 0 && (
            <div className={css.hint}>{t('customData.truncatedHint')}</div>
          )}
        </SectionCard>
      )}

      <SectionCard
        title={t('customData.candidates')}
        badge={scanned ? <Chip>{t('customData.candidateCount', { count: String(candidates.length) })}</Chip> : undefined}
        actions={candidateActions}
      >
        {scanned && candidates.length === 0
          ? <div className={css.hint}>{t('customData.noCandidates')}</div>
          : scanned
            ? <RowList items={candidateItems} density="compact" ariaLabel={t('customData.candidates')} />
            : null}
      </SectionCard>
    </div>
  )
}
