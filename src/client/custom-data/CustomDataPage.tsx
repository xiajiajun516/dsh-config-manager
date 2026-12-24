/**
 * 自定义数据规则页（issue #179）：手选目录、按 dsh.dataDirs 协议编辑规则、发现清单加入。
 * 独立 task view；不放主导航、不占环境页。界面保持克制（只保留必要控件与字段）。
 */
import { useCallback, useEffect, useState } from 'react'
import type { CustomDataCandidate, CustomDataRulesResponse, ConfigManagerApi } from '../api.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Button } from '../common/primitives/ui.tsx'
import { SectionCard } from '../common/layout/index.ts'
import css from '../config-manager.module.css'

export interface CustomDataPageProps {
  api: ConfigManagerApi
  t: TranslateNS<'config-manager'>
}

type RootChoice = 'osHome' | 'dshHome'

export function CustomDataPage({ api, t }: CustomDataPageProps) {
  const [dataDirsVersion, setDataDirsVersion] = useState<1 | 2>(2)
  const [rulesText, setRulesText] = useState('[]')
  const [diagnostics, setDiagnostics] = useState<CustomDataRulesResponse['diagnostics'] | null>(null)
  const [candidates, setCandidates] = useState<CustomDataCandidate[]>([])
  const [newPath, setNewPath] = useState('')
  const [newRoot, setNewRoot] = useState<RootChoice>('dshHome')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const applyRules = useCallback((res: CustomDataRulesResponse) => {
    setDataDirsVersion(res.dataDirsVersion === 1 ? 1 : 2)
    setRulesText(JSON.stringify(res.dataDirs, null, 2))
    setDiagnostics(res.diagnostics)
  }, [])

  const load = useCallback(() => {
    setError(null)
    api.getCustomDataRules().then(applyRules, (err: unknown) => {
      setError(err instanceof Error ? err.message : String(err))
    })
  }, [api, applyRules])

  useEffect(() => { load() }, [load])

  const appendRule = (rule: Record<string, unknown>): void => {
    setError(null)
    let parsed: unknown
    try {
      parsed = JSON.parse(rulesText)
    } catch {
      setError(t('customData.invalidJson'))
      return
    }
    if (!Array.isArray(parsed)) {
      setError(t('customData.invalidJson'))
      return
    }
    setRulesText(JSON.stringify([...parsed, rule], null, 2))
  }

  const addManual = (): void => {
    const value = newPath.trim()
    if (value === '') return
    const isAbsolute = /^(\/|[A-Za-z]:)/.test(value)
    const id = `custom-${Date.now().toString(36)}`
    if (isAbsolute) {
      appendRule({ path: value, id, allowOutsideHome: true, role: 'config' })
    } else if (newRoot === 'dshHome') {
      appendRule({ root: 'dshHome', path: value, role: 'config' })
    } else {
      appendRule({ path: value, role: 'config' })
    }
    setNewPath('')
  }

  const addCandidate = (candidate: CustomDataCandidate): void => {
    appendRule({ ...(candidate.root === 'dshHome' ? { root: 'dshHome' } : {}), path: candidate.name, role: 'config' })
  }

  const save = (): void => {
    setError(null)
    let parsed: unknown
    try {
      parsed = JSON.parse(rulesText)
    } catch {
      setError(t('customData.invalidJson'))
      return
    }
    if (!Array.isArray(parsed)) {
      setError(t('customData.invalidJson'))
      return
    }
    setBusy(true)
    api.saveCustomDataRules({ dataDirsVersion, dataDirs: parsed }).then(
      (res) => {
        applyRules(res)
        setBusy(false)
      },
      (err: unknown) => {
        setBusy(false)
        setError(`${t('customData.saveFailed')}: ${err instanceof Error ? err.message : String(err)}`)
      },
    )
  }

  const scan = (): void => {
    setError(null)
    setBusy(true)
    api.scanCustomData().then(
      (res) => {
        setCandidates(res.candidates)
        setBusy(false)
      },
      (err: unknown) => {
        setBusy(false)
        setError(err instanceof Error ? err.message : String(err))
      },
    )
  }

  return (
    <div className={css.pageContent}>
      {error !== null && <div className={`${css.hint} ${css.warnText}`}>{error}</div>}

      <SectionCard title={t('customData.rules')}>
        <textarea
          className={css.mono}
          rows={14}
          value={rulesText}
          onChange={(event) => { setRulesText(event.target.value) }}
          aria-label={t('customData.rules')}
        />
        <div className={css.actionRow}>
          <Button variant="primary" loading={busy} onClick={save}>{t('customData.save')}</Button>
        </div>
        {diagnostics !== null && (
          <div>
            {diagnostics.fileError !== undefined && <div className={`${css.hint} ${css.warnText}`}>{diagnostics.fileError}</div>}
            {diagnostics.dropped.length > 0 && (
              <div>
                <div className={css.hint}>{t('customData.diagnostics')}</div>
                <ul className={`${css.reportList} ${css.reportScroll}`}>
                  {diagnostics.dropped.map((item, index) => (
                    <li key={`${item.path}-${index}`} className={css.reportProblemRow}>
                      <Badge kind="warn">{item.reason}</Badge>
                      <span className={css.mono}>{item.path}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {diagnostics.warnings.length > 0 && (
              <ul className={`${css.reportList} ${css.reportScroll}`}>
                {diagnostics.warnings.map((item, index) => (
                  <li key={`${item.path}-${item.field}-${index}`} className={css.reportProblemRow}>
                    <Badge kind="warn">{item.field}</Badge>
                    <span className={css.mono}>{item.path}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </SectionCard>

      <SectionCard title={t('customData.addDir')}>
        <div className={css.actionRow}>
          <select value={newRoot} onChange={(event) => { setNewRoot(event.target.value as RootChoice) }} aria-label={t('customData.root')}>
            <option value="dshHome">{t('customData.root.dshHome')}</option>
            <option value="osHome">{t('customData.root.osHome')}</option>
          </select>
          <input
            value={newPath}
            onChange={(event) => { setNewPath(event.target.value) }}
            placeholder={t('customData.path')}
            aria-label={t('customData.path')}
          />
          <Button onClick={() => {
            api.pickNativePath().then((res) => { if (res.ok) setNewPath(res.path) }, () => undefined)
          }}>{t('customData.browse')}</Button>
          <Button onClick={addManual}>{t('customData.add')}</Button>
        </div>
      </SectionCard>

      <SectionCard title={t('customData.candidates')}>
        <div className={css.actionRow}>
          <Button variant="primary" loading={busy} onClick={scan}>{t('customData.scan')}</Button>
        </div>
        {candidates.length === 0 ? (
          <div className={css.hint}>{t('customData.empty')}</div>
        ) : (
          <ul className={`${css.reportList} ${css.reportScroll}`}>
            {candidates.map((candidate) => (
              <li key={`${candidate.root}:${candidate.name}`} className={css.reportProblemRow}>
                <span className={css.mono}>
                  {candidate.root === 'dshHome' ? 'DSH' : 'Home'}/{candidate.name}
                </span>
                <span className={css.hint}>
                  {String(candidate.fileCount)} · {String(candidate.bytes)} B
                  {candidate.truncated ? ` · ${t('customData.truncated')}` : ''}
                </span>
                <Button size="sm" variant="ghost" onClick={() => { addCandidate(candidate) }}>{t('customData.add')}</Button>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  )
}
