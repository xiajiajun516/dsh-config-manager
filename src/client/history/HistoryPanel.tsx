/**
 * 迁移历史面板（Phase 6，Step 7）：展示统一审计史——过滤（kind/结果/时间范围/文本）+ 统计
 * + 分组列表 + 导出（JSON/Markdown）。
 *
 * 数据流：`HistoryApi.list()` 读取（经 Host 侧 sanitizeEntry 已脱敏）；纯函数渲染模型
 * `src/ui/history-model.ts`（node 可测）分组/统计/过滤；`HistoryPanel` 只做装配（渲染 + 交互）。
 * 状态组件内自持（useState）：低频面板不持久化列表（历史可随时重载）。
 *
 * 安全：所有 summary/error 文本渲染前过 redact() 兜底（存储已清洗，双保险）；
 * kind/result/sections 均为枚举常量，无 secret 承载面。
 */
import { useEffect, useRef, useState } from 'react'
import { redact } from '../../security/redaction.ts'
import { HistoryApi, downloadText, type HistoryExportFormat, type HistoryListResult, type HistoryRetentionState } from './history-api.ts'
import type { TranslateNS } from '../client-types.ts'
import { Badge, Banner, Button, Card, Empty } from '../common/primitives/ui.tsx'
import { Icon } from '../common/primitives/Icon.tsx'
import { RowList, Toolbar } from '../common/layout/index.ts'
import { Select } from '../common/primitives/Select.tsx'
import { ErrorBanner } from '../common/feedback/ErrorBanner.tsx'
import { toast } from '../common/feedback/toast-store.ts'
import {
  resultBadgeKind, kindLabelKey, groupByKind, summarize,
  filterByText, applyRecent, filterByKindResult,
  collectHistoryKinds, collectHistoryResults, formatHistorySections, retentionPresetValues,
  type HistoryFilter,
} from '../../ui/history-model.ts'
// 复用同步历史的时间格式化（本地紧凑时间 + 完整时间悬停）：两个历史视图的时间观感必须一致
import { formatDateTime, formatDateTimeFull } from '../common/infra/date-format.ts'
import { historyExportFileName } from './export-filename.ts'
import type { StoredMigrationHistoryEntry } from '../../core/migration-history.ts'
import css from '../config-manager.module.css'

/**
 * 列表窗口（history-A2）：零参数 `list()` = 全量读，真机 2360 条时冷启动含回传 9.7 s。
 * 取 1000 与宿主缺省保留上限（`DEFAULT_MIGRATION_RETENTION`）对齐：正常安装下窗口就是全量，
 * 超过时由「窗口 ≠ 全量」提示告知（A3），并可导出全量。
 */
const HISTORY_PANEL_LIST_LIMIT = 1000

export interface HistoryPanelProps {
  historyApi: HistoryApi
  t: TranslateNS<'config-manager-history'>
}

interface PanelState {
  status: 'loading' | 'ready' | 'error'
  error: string | null
  result: HistoryListResult | null
  filter: HistoryFilter
  /** 导出中的格式（瞬态；成功反馈走全局 Toast，失败在卡内留 ErrorBanner） */
  exporting: 'json' | 'markdown' | null
  /**
   * 导出失败（格式 + 原文）。失败必须**留在面板上**：Toast 一闪而过，
   * 用户会以为「没反应」，而导出恰恰是「以为成功了、其实没落盘」最伤人的动作（A1）。
   */
  exportFailure: { format: HistoryExportFormat; message: string } | null
  /**
   * 「刷新」专用进行中态：**列表已经在了**，此时不该把它打回骨架
   * （DESIGN UI-25 ②：页面必须不掉 —— 内容闪一下骨架会被读成「我刚筛好的东西没了」）。
   * 首次加载仍走 status='loading' 的骨架分支。
   */
  refreshing: boolean
  /** 自动清理策略（上限 + 目录现状）；读取失败为 null → 该行整行不渲染（不假装有策略）。 */
  retention: HistoryRetentionState | null
  /** 保存策略 / 立即清理进行中（同一颗按钮的 loading）。 */
  retentionBusy: boolean
}

export function HistoryPanel({ historyApi, t }: HistoryPanelProps) {
  const [state, setState] = useState<PanelState>({
    status: 'loading',
    error: null,
    result: null,
    filter: { query: '' },
    exporting: null,
    exportFailure: null,
    refreshing: false,
    retention: null,
    retentionBusy: false,
  })
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  /**
   * 读列表。`quiet` = 页面上已有列表时的「刷新」：
   * 不复位 status（否则整页回骨架、已筛好的清单在眼前消失），只点亮按钮自己的 loading；
   * 失败也不清列表，改为 toast —— 旧数据仍在屏上，比空白页有用。
   */
  const load = async (quiet = false): Promise<void> => {
    if (quiet) setState((s) => ({ ...s, refreshing: true, error: null }))
    else setState((s) => ({ ...s, status: 'loading', error: null }))
    try {
      const result = await historyApi.list({ limit: HISTORY_PANEL_LIST_LIMIT })
      if (mounted.current) setState((s) => ({ ...s, status: 'ready', refreshing: false, result }))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (mounted.current) {
        if (quiet) {
          setState((s) => ({ ...s, refreshing: false }))
          toast.error(`${t('history.refreshError')}: ${redact(message)}`)
        } else {
          setState((s) => ({ ...s, status: 'error', refreshing: false, error: message }))
        }
      }
    }
  }
  /**
   * 读自动清理策略。失败**不阻塞**历史列表：策略只是附加操作面，
   * 读不到就整行不显示（渲染一个「上限未知」的下拉比没有更糟）。
   */
  const loadRetention = async (): Promise<void> => {
    try {
      const next = await historyApi.getRetention()
      if (mounted.current) setState((s) => ({ ...s, retention: next }))
    } catch { /* 策略读取失败 → 该行隐藏；历史列表照常可用 */ }
  }

  /**
   * 保存保留上限并立即清理一次（把上限调小时用户期望「现在就收敛」，不是等下一次写入）。
   * 清理只删旧文件、不写历史条目（宿主口径），所以结果反馈走 Toast，不改统计徽章语义。
   */
  const applyRetention = async (maxEntries: number): Promise<void> => {
    setState((s) => ({ ...s, retentionBusy: true }))
    try {
      const saved = await historyApi.setRetention(maxEntries)
      if (mounted.current) {
        setState((s) => ({
          ...s,
          retentionBusy: false,
          retention: s.retention === null ? s.retention : { ...s.retention, maxEntries: saved.maxEntries, total: saved.total },
        }))
        toast.ok(saved.removed > 0
          ? t('history.retention.cleaned', { count: String(saved.removed) })
          : t('history.retention.noop'))
      }
      // 真的删了旧条目才重载列表（quiet：不闪骨架；没删就什么都不用做）
      if (saved.removed > 0) await load(true)
    } catch (error) {
      if (mounted.current) setState((s) => ({ ...s, retentionBusy: false }))
      toast.error(t('history.retention.saveError') + ': ' + redact(error instanceof Error ? error.message : String(error)))
    }
  }

  useEffect(() => {
    void load()
    void loadRetention()
  }, [historyApi]) // eslint-disable-line react-hooks/exhaustive-deps

  const setFilter = (patch: Partial<HistoryFilter>): void => {
    setState((s) => ({ ...s, filter: { ...s.filter, ...patch } }))
  }

  /**
   * 当前是否有任何筛选条件在生效（含「时间范围」与搜索词）。
   * 空态要据此分流：真有记录但被筛空 → 给条数与复位钮；一条都没有 → 只说「暂无记录」。
   * 不区分这两个，用户会把「我筛没了」读成「历史被清空了」。
   */
  const hasFilter = state.filter.kind !== undefined
    || state.filter.result !== undefined
    || (state.filter.recent !== undefined && state.filter.recent > 0)
    || state.filter.query !== ''

  /** 清空全部筛选条件（复位到「全部 / 全部 / 全部 / 空搜索词」）。 */
  const clearFilters = (): void => { setState((s) => ({ ...s, filter: { query: '' } })) }

  const handleExport = async (format: HistoryExportFormat): Promise<void> => {
    setState((s) => ({ ...s, exporting: format, exportFailure: null }))
    try {
      const result = await historyApi.exportReport(format, {
        kind: state.filter.kind,
        result: state.filter.result,
        // 与屏幕一致（A6）：屏幕是「最近 N 条 + 搜索命中」，导出也必须带同样的窗口与搜索词。
        recent: state.filter.recent,
        query: state.filter.query,
      })
      // 宿主对 JSON 只回 { text }，落盘必须在浏览器侧完成（A1）；markdown 由 api 内部下载。
      if ('text' in result) downloadText(result.text, historyExportFileName('json'), 'application/json')
      toast.ok(t('history.exported'))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (mounted.current) setState((s) => ({ ...s, exportFailure: { format, message } }))
    } finally {
      if (mounted.current) setState((s) => ({ ...s, exporting: null }))
    }
  }

  // 加载态：**整页骨架照抄真实页的壳**（徽章行 → 清理卡 → 过滤卡 → 列表卡）。
  // 容器类全部复用真实类，只有文字与控件换成占位条 ⇒ 数据到货时位置与高度都不跳。
  // 2026-11-14 用户反馈：旧骨架是一张 3 列表格（SkeletonTable），真实页却是「徽章行 +
  // 两张单行控件卡 + 分组两行式行卡」，两套几何 ⇒ 数据一到整页重排、高矮差一多半。
  if (state.status === 'loading') {
    return (
      <div className={css.viewBody} role="status" aria-busy="true" aria-label={t('history.loading')}>
        <div className={css.statRow} aria-hidden="true">
          <span className={css.skeletonBar + ' ' + css.historySkeletonBadge} />
          <span className={css.skeletonBar + ' ' + css.historySkeletonBadge} />
          <span className={css.skeletonBar + ' ' + css.historySkeletonBadge} />
          <span className={css.skeletonBar + ' ' + css.historySkeletonBadge} />
        </div>
        {/* 自动清理卡：标签 + 上限下拉 + 当前条数徽章 + 行尾「立即清理」 */}
        <Card className={css.historyTightCard}>
          <div className={css.historyControlRow} aria-hidden="true">
            <span className={css.skeletonBar + ' ' + css.historySkeletonLabel} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonControl} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonBadge} />
            <span className={css.statusSpacer} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonButton} />
          </div>
        </Card>
        {/* 过滤 + 导出卡：三个维度下拉 + 搜索框；第二行两颗按钮 */}
        <Card className={css.historyTightCard}>
          <div className={css.historyControlRow} aria-hidden="true">
            <span className={css.skeletonBar + ' ' + css.historySkeletonControl} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonControl} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonControl} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonSearch} />
          </div>
          <div className={css.historyControlRowEnd} aria-hidden="true">
            <span className={css.skeletonBar + ' ' + css.historySkeletonButton} />
            <span className={css.skeletonBar + ' ' + css.historySkeletonButton} />
          </div>
        </Card>
        {/* 列表卡：组头（类型 + 条数徽章）+ 两行式行卡 */}
        <Card>
          <div className={css.historyGroup} aria-hidden="true">
            <div className={css.statRow}>
              <span className={css.skeletonBar + ' ' + css.historySkeletonBadge} />
              <span className={css.skeletonBar + ' ' + css.historySkeletonBadgeSm} />
            </div>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className={css.historyRow}>
                <div className={css.historyRowMain}>
                  <div className={css.historyMeta}>
                    <span className={css.skeletonBar + ' ' + css.historySkeletonTime} />
                    <span className={css.skeletonBar + ' ' + css.historySkeletonBadgeSm} />
                    <span className={css.skeletonBar + ' ' + css.historySkeletonSections} />
                  </div>
                  <span className={css.skeletonBar + ' ' + css.historySkeletonSummary} />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <div className={css.viewBody}>
        {/* F-02：t 必传 —— 否则英文界面下错误标题/建议动作恒中文 */}
        <ErrorBanner error={new Error(redact(state.error ?? ''))} onRetry={() => void load()} t={historyApi.t} />
      </div>
    )
  }

  const entries = state.result?.entries ?? []
  // 过滤链（顺序刻意如此：kind/result → recent → 文本）
  // ① kind/result：前端收敛（后端 list 一次性全量返回；filterToQuery 描述的 query 契约保留可用）
  // ② recent：按时间倒序截断，必须发生在文本过滤之前，否则「最近 N 条」语义会被文本命中数影响
  // ③ 文本：summary/error/kind/sections 子串
  let filtered = filterByKindResult(entries, state.filter.kind, state.filter.result)
  if (state.filter.recent !== undefined && state.filter.recent > 0) filtered = applyRecent(filtered, state.filter.recent)
  filtered = filterByText(filtered, state.filter.query)
  const summary = summarize(filtered)
  const groups = groupByKind(filtered)
  const corrupted = state.result?.corrupted ?? []
  // A3：窗口 ≠ 全量。列表带了上限（A2），用户必须被告知「屏上不是全部」，
  // 否则会以为旧条目被删了；导出不受窗口限制（路由侧 `?limit=` 从不影响导出）。
  const scanned = state.result?.scanned
  const total = state.result?.total
  const windowHint = total !== undefined && scanned !== undefined && total > scanned
    ? t('history.window.hint', { shown: String(scanned), total: String(total) })
    : null
  const exportFailure = state.exportFailure
  // 下拉选项：只列当前数据里真实存在的 kind/result（全量 14 类里多数永远不会出现），
  // 并强制并入当前选中值 —— 否则会出现「选中了却在下拉里找不到该项」的怪状态。
  const kindOptions = collectHistoryKinds(entries, state.filter.kind)
  const resultOptions = collectHistoryResults(entries, state.filter.result)
  // 自动清理上限下拉（A7）：档位由服务端 allowedMin/allowedMax 收窄 —— 摆出来的每一档都必须
  // 能被 POST /history/retention 接受（否则选中就被 400 拒）；当前值越界也保留并按序显示，
  // 控件显示的上限必须等于宿主**实际执行**的策略（有人在 ui-prefs.json 里手写过非预设值时正是这种情形）。
  const retention = state.retention
  const retentionValues = retentionPresetValues(
    retention?.maxEntries,
    { allowedMin: retention?.allowedMin, allowedMax: retention?.allowedMax },
  )
  const retentionOptions = retentionValues.map((v) => ({
    value: String(v),
    label: v === 0 ? t('history.retention.unlimited') : t('history.retention.units', { count: String(v) }),
  }))

  return (
    <div className={css.viewBody}>
      {/* 统计徽章行（页名在 TaskShell 头部已给一次；这里只放数据） */}
      <div className={css.statRow} title={t('history.subtitle')}>
        <Badge kind="info">{t('history.stats.total')}: {summary.total}</Badge>
        <Badge kind="ok">{t('history.stats.success')}: {summary.success}</Badge>
        <Badge kind="error">{t('history.stats.failed')}: {summary.failed}</Badge>
        <Badge kind="warn">{t('history.stats.skipped')}: {summary.skipped}</Badge>
      </div>

      {/* 窗口提示（A3）：只在 total > scanned 时出现 —— 正常安装下窗口就是全量，不该多一行常驻说明。 */}
      {windowHint !== null && (
        <Banner kind="info">
          <Icon name="info" size={14} />
          <span>{windowHint}</span>
        </Banner>
      )}

      {/* 损坏条目：结论句 + 计数徽章同一行（计数属于「状态」，用徽章而不是第二句灰字）。 */}
      {corrupted.length > 0 && (
        <>
          <Banner kind="warn">
            <Icon name="warn" size={14} />
            <span>{t('history.corruptedBanner')}</span>
            <span className={css.statusSpacer} />
            <Badge kind="warn">{t('history.corruptedCount', { count: String(corrupted.length) })}</Badge>
          </Banner>
          {/*
           * history-A8：只给计数用户无从处理 —— 宿主回传的 `corrupted` 本来就是**文件名清单**，
           * 逐条列出来才能定位（这是客户端唯一拿得到的信息：绝对路径要 core/route 加字段，
           * 本批不动那边，所以**不编路径**）。
           * 后端没有「清理损坏历史」端点 ⇒ 这里不给按钮，只用一句话说明插件不读也不删，
           * 免得用户到处找一颗不存在的删除键。文件名渲染前过 redact，与页内其它自由文本同口径。
           */}
          <div className={css.historyGroup} role="list" aria-label={t('history.corruptedList')}>
            {corrupted.map((name, index) => (
              <div key={`${index}-${name}`} className={css.historyRow} role="listitem">
                <div className={css.historyRowMain}>
                  <span className={css.historySummary + ' ' + css.mono}>{redact(name)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className={css.hint}>{t('history.corruptedHint')}</div>
        </>
      )}

      {/* 自动清理：上限是**持久策略**（宿主在每次写历史后节流执行），与下面「过滤 / 导出」这类一次性操作
          分隔成独立卡。磁盘现状用徽章（状态），不写成第二句灰字；超限徽章转 warn —— 停在超限说明
          清理还没跑到（节流 60s 或本轮刚写过），不是「已收敛」。 */}
      {retention !== null && (
        <Card className={css.historyTightCard}>
          <div className={css.historyControlRow}>
            <span className={css.fieldLabel} title={t('history.retention.hint')}>
              {t('history.retention.label')}
            </span>
            <Select
              value={String(retention.maxEntries)}
              onChange={(next) => void applyRetention(Number(next))}
              options={retentionOptions}
            />
            <Badge kind={retention.maxEntries > 0 && retention.total > retention.maxEntries ? 'warn' : 'info'}>
              {t('history.retention.current', { count: String(retention.total) })}
            </Badge>
            <span className={css.statusSpacer} />
            <Button
              onClick={() => void applyRetention(retention.maxEntries)}
              loading={state.retentionBusy}
              disabled={state.retentionBusy}
            >
              {state.retentionBusy ? t('history.retention.running') : t('history.retention.runNow')}
            </Button>
          </div>
        </Card>
      )}

      {/* 过滤 + 导出：控件各自带维度标签（「操作类型: 全部」…），不再另起一行区块标题。 */}
      <Card className={css.historyTightCard}>
        {/* 两行结构：第一行是「筛什么」（三个维度下拉 + 搜索），第二行是「拿到之后做什么」
            （刷新 / 导出）。挤成一行的直接后果是 564px 里 7 个控件换行成两行半，读不出分组。 */}
        <Toolbar
          filters={(
            <>
              <Select
            value={state.filter.kind ?? ''}
            onChange={(next) => setFilter({ kind: next === '' ? undefined : next as never })}
            /* 「全部」复用已有字典键（此前是硬编码中文，英文界面下也显示中文） */
            options={[
              { value: '', label: `${t('history.filter.kind')}: ${t('history.filter.recent.all')}` },
              ...kindOptions.map((k) => ({ value: k, label: t(kindLabelKey(k)) })),
            ]}
          />
          <Select
            value={state.filter.result ?? ''}
            onChange={(next) => setFilter({ result: next === '' ? undefined : next as never })}
            options={[
              { value: '', label: `${t('history.filter.result')}: ${t('history.filter.recent.all')}` },
              ...resultOptions.map((r) => ({ value: r, label: t(`history.result.${r}`) })),
            ]}
          />
          <Select
            value={String(state.filter.recent ?? 0)}
            onChange={(next) => setFilter({ recent: Number(next) })}
            /* 与前两个下拉同构（「<维度>: 全部」），否则窄面板里三个「全部」含义不明 */
            options={[
              { value: '0', label: `${t('history.filter.recent')}: ${t('history.filter.recent.all')}` },
              { value: '50', label: t('history.filter.recent.50') },
              { value: '200', label: t('history.filter.recent.200') },
            ]}
          />
            </>
          )}
          search={(
          <label className={css.historySearch}>
            <Icon name="inspect" size={12} />
            <input
              className={css.historySearchInput}
              type="search"
              aria-label={t('history.search.placeholder')}
              placeholder={t('history.search.placeholder')}
              value={state.filter.query}
              onChange={(e) => setFilter({ query: e.target.value })}
            />
          </label>
          )}
        />
        <div className={css.historyControlRowEnd}>
          <Button
            onClick={() => void load(true)}
            loading={state.refreshing}
            disabled={state.refreshing}
          >
            {t('history.refresh')}
          </Button>
          <Button
            onClick={() => void handleExport('json')}
            disabled={state.exporting !== null || summary.total === 0}
            loading={state.exporting === 'json'}
          >
            {state.exporting === 'json' ? t('history.exporting') : t('history.export.json')}
          </Button>
          <Button
            onClick={() => void handleExport('markdown')}
            disabled={state.exporting !== null || summary.total === 0}
            loading={state.exporting === 'markdown'}
          >
            {state.exporting === 'markdown' ? t('history.exporting') : t('history.export.markdown')}
          </Button>
        </div>
        {/* 导出失败留在屏幕上（A1）：Toast 一闪而过，用户会以为「点了没反应」。 */}
        {exportFailure !== null && (
          <ErrorBanner
            error={new Error(redact(exportFailure.message))}
            onRetry={() => void handleExport(exportFailure.format)}
            t={historyApi.t}
          />
        )}
      </Card>

      {/* 空态：分两种。被筛空 → 第二句给**未过滤**的条数 + 一颗复位钮（稿 empty 态）；
          真没记录 → 只说「暂无迁移记录」。混成一句会让用户以为历史被清空了。 */}
      {filtered.length === 0 ? (
        <Empty>
          <span>{t('history.empty')}</span>
          {hasFilter && (
            <span className={css.hint}>{t('history.emptyFiltered', { count: String(entries.length) })}</span>
          )}
          {hasFilter && <Button size="sm" onClick={clearFilters}>{t('history.clearFilters')}</Button>}
        </Empty>
      ) : (
        <HistoryList groups={groups} t={t} />
      )}
    </div>
  )
}

function HistoryList({ groups, t }: { groups: ReturnType<typeof groupByKind>; t: TranslateNS<'config-manager-history'> }) {
  return (
    <Card>
      {groups.map((g) => (
        <div key={g.kind} className={css.historyGroup}>
          {/* 组头 = 小标题 + 细线 + 计数（§3-8 / 稿 hiGroup）：此前是两枚 Badge 并排，
              蓝底药丸把「分组名」画成了一个状态，读起来像筛选器。细线负责把组间切开，
              计数退成灰字跟在线上（不是状态，不该抢四态色）。 */}
          <div className={css.historyGroupHead}>
            <span className={css.historyGroupTitle}>{t(g.kindLabelKey)}</span>
            <span className={css.historyGroupRule} aria-hidden="true" />
            <span className={css.historyGroupCount}>{g.count}</span>
          </div>
          {/* 行直接留在卡片里：每组分一个 380px 描边滚动盒，会让 564px 的面板出现
              「框里还有框、滚动条两套」；长列表的滚动交给面板正文，卡片只负责分隔。 */}
          {/* 行交给通用行原语（RowList）：行高 / 悬停 / 密度 / role=listitem 由它统一，
              我们只提供「元信息 + 摘要」两行内容 —— 此前每条行自己拼 historyRow/historyRowMain。 */}
          <RowList
            ariaLabel={t(g.kindLabelKey)}
            items={g.entries.map((e) => ({ id: `${e.at}-${e.kind}`, content: <HistoryRow entry={e} t={t} /> }))}
          />
        </div>
      ))}
    </Card>
  )
}

function HistoryRow({ entry, t }: { entry: StoredMigrationHistoryEntry; t: TranslateNS<'config-manager-history'> }) {
  const result = <Badge kind={resultBadgeKind(entry.result)}>{t(`history.result.${entry.result}`)}</Badge>
  // 时间：本地紧凑时间（悬停给完整本地时间）。原样渲染 ISO（含 T/Z/毫秒）在 409px 宽的旧抽屉里既占宽又难扫读。
  const time = formatDateTime(entry.at)
  const timeTitle = formatDateTimeFull(entry.at)
  const sections = formatHistorySections(entry.sections)
  const summary = redact(entry.summary + (entry.error !== undefined ? ` — ${entry.error}` : ''))
  // 两行结构：元信息（时间 · 结果 · 分区）+ 摘要独占一行 —— 摘要与元信息抢同一行时会被挤成碎片。
  // 元素用 span：内容会落进 RowList 的 `.rowListItemMain`（span）里，嵌 div 会破坏 HTML 嵌套。
  return (
    <span className={css.historyRowMain}>
      <span className={css.historyMeta}>
        <span className={css.historyTime} title={timeTitle !== '' ? timeTitle : undefined}>{time}</span>
        {result}
        {sections !== null && <span className={css.historySections}>{redact(sections)}</span>}
      </span>
      <span className={css.historySummary}>{summary}</span>
    </span>
  )
}
