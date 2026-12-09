/**
 * three-pages 空间夹具（7 屏：运行中 2 / 迁移历史 1 / 关于 3 / 首页最近活动 1）。
 *
 * 单独成文件（同 `home-page-screens.tsx` / `sync-page-screens.tsx`）：`entry.tsx` 是多人共享，
 * 只在它里面加一行转发，冲突面最小。
 *
 * 数据全部照 `.tmp/design/three-pages/*.html` 反推（文字、数字、行数），不来自真机。
 *
 * 时间基准：稿写「1 分钟前」「2 分钟前」，基准时刻取 **21:32**（与 home-page 同一档，两个空间
 * 稿上的相对时间口径一致，别混用 library-page 的 23:30）。
 *
 * 三处与 home-page 不同的地方（都踩过）：
 * 1. `RunsCenter` 的「终止导入」弹窗**不是点击驱动的**：`pendingDecision === 'cancel'` 的 run 存在时
 *    组件自己 `setDialogRun(...)` 自动弹（`pickWaitingRun`）。所以 activity-cancel 屏只改 fixture，不改交互。
 * 2. `AboutPanel` 的「关于」三屏是**底页 + 弹窗叠放**：稿的 about-update / about-release-notes 都画了完整底页。
 *    弹窗屏必须同时渲染底页，否则比出来的画幅是空的（README 里三个陷阱之一）。
 * 3. `HistoryPanel` 用自己的历史字典（`TranslateNS<'config-manager-history'>`），不是主字典。
 *    喂错会让所有文案回落成键名，把「文案差」记成全屏。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { RunsCenter } from '../../../../../src/client/common/data/RunsCenter.tsx'
import { HistoryPanel } from '../../../../../src/client/history/HistoryPanel.tsx'
import { AboutPanel } from '../../../../../src/client/about/AboutPanel.tsx'
import { HomePanel } from '../../../../../src/client/home/HomePanel.tsx'
import { zh as historyZh } from '../../../../../src/client/history/history-locales.ts'
import type { UiT } from '../../../../../src/ui/i18n/i18n.ts'

/* ---------- 时间冻结（覆盖 entry.tsx 那份 23:30，换成本空间稿的 21:32） ----------
   必须在渲染时再冻一次，不能在模块顶层：entry.tsx 的 `Date` 冻结在它自己的模块体里执行，
   而它 import 本文件 ⇒ 本文件先跑，顶层冻结会被它随后覆盖（home-page 那轮实测过）。 */
const TP_BASELINE = new Date('2026-12-07T21:32:00').getTime()
function freezeTpClock(): void {
  const ParentDate: any = (globalThis as any).Date
  class TpFrozenDate extends ParentDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(TP_BASELINE)
      else super(...(args as []))
    }
    static now() { return TP_BASELINE }
  }
  ;(globalThis as any).Date = TpFrozenDate
}

function makeT(dict: Record<string, unknown>) {
  return (key: string, params?: Record<string, string | number>): string => {
    const tpl = (dict as any)[key] ?? key
    if (params === undefined) return String(tpl)
    return String(tpl).replace(/\{(\w+)\}/g, (m: string, k: string) => (params[k] !== undefined ? String(params[k]) : m))
  }
}
const historyT: any = makeT(historyZh as unknown as Record<string, unknown>)

const MIN = 60 * 1000
const at = (iso: string) => new Date(iso).getTime()

/* =========================================================================
 * 运行中（TP-01 live 态 / TP-02 live + 终止决策）
 * 稿：头部「运行中 2 / 待决策 1 / 保留 30 分钟」；环境锁卡「需处理 · 持有者进程已不存在…」+ 回收残留锁；
 *     导入卡「执行中 · 1 分钟前」+ 分区进度（设置 3/3 · 插件清单 1/1 · 提示词 2/4 · 技能 0/1）
 *     + 执行日志「6 通过 / 1 跳过」。
 * ========================================================================= */

/** 导入 run：稿的一个卡带四段分区进度，`RunState.log` 是唯一能承载逐段文本的字段。 */
const runImport: any = {
  runId: 'a'.repeat(32),
  kind: 'import',
  status: 'running',
  section: 'prompts',
  sectionTotal: 4,
  item: 6,
  itemTotal: 7,
  detail: 'prompts/system.md',
  log: [
    '设置 · 3/3 完成',
    '插件清单 · 1/1 完成',
    '提示词 · 2/4 进行中',
    '技能 · 0/1 待处理',
    'skill:ui-design 已跳过（版本相同）',
    '6 通过 / 1 跳过',
  ],
  createdAt: at('2026-12-07T21:31:00'),
  updatedAt: at('2026-12-07T21:31:40'),
  pendingDecision: null,
}

/** 导出 run：稿只画了「运行中 2」这个计数，第二张卡是同一屏的 ticker（不额外建卡）。 */
const runExport: any = {
  runId: 'b'.repeat(32),
  kind: 'export',
  status: 'running',
  section: 'skills',
  sectionTotal: 12,
  item: 5,
  itemTotal: 12,
  detail: 'skills',
  log: ['settings 完成', 'ui 完成', 'providers 完成', 'plugins 进行中'],
  createdAt: at('2026-12-07T21:30:10'),
  updatedAt: at('2026-12-07T21:31:50'),
  pendingDecision: null,
}

/** 待决策 run：稿「待决策 1」。只在 activity-cancel 屏存在（存在即自动弹窗）。 */
const runWaiting: any = {
  ...runImport,
  runId: 'c'.repeat(32),
  status: 'running',
  kind: 'import',
  /* 稿的取消弹窗文案是「已应用 12 项，还有 2 项待写入。选一个处置」——
     即 item=12 已应用、itemTotal-item=2 待写入；上一版沿用 runImport 的 6/7，
     弹窗写成「已应用 6 项、未执行 1 项」，那是**夹具数据**与稿不一致，不是实现差。 */
  item: 12,
  itemTotal: 14,
  pendingDecision: 'cancel',
  cancelRequestedAt: at('2026-12-07T21:31:50'),
  log: [...runImport.log, '终止请求已到达，等待当前计划项结束'],
}

/** 环境锁：稿「需处理 · 持有者进程已不存在，锁还留在盘上。」 */
const lockStatus: any = {
  lock: {
    held: true,
    stale: true,
    pid: 48213,
    acquiredAt: at('2026-12-07T20:44:00'),
    ownerKind: 'import',
  },
}

function makeApi(overrides: Record<string, unknown>): any {
  return new Proxy(overrides, {
    get: (target, prop: string) => {
      if (prop in target) return (target as any)[prop]
      if (prop === 't' || prop === 'ts' || prop === 'uiT') return undefined
      return () => Promise.resolve(null)
    },
  })
}

function runsApi(runs: any[], apiT: any): any {
  return makeApi({
    t: apiT,
    runsRecent: () => Promise.resolve(runs),
    runs: () => Promise.resolve(runs),
  })
}

function recoveryApi(apiT: any): any {
  return makeApi({
    t: apiT,
    status: () => Promise.resolve(lockStatus),
    recoverStaleLock: () => Promise.resolve({ ok: true }),
  })
}

/* =========================================================================
 * 迁移历史（TP-03 ready 态）
 * 稿：标题「迁移历史」+「128 次操作」+「共 2360 条 · 显示最近 500 条」；
 *     「成功 119 / 失败 4 / 跳过 5」；损坏条「有 2 个历史文件读不出来…」+「看是哪 2 个」；
 *     工具条（搜索摘要 / 分区 + 类型 + 结果 + 时间）；表格。
 * ========================================================================= */
/* 稿只画了 **7 行**列表（其余用统计数字表达：128 次操作 / 成功 119 失败 4 跳过 5）。
   之前喂 128 条 ⇒ 实现侧 112 个可见行 vs 稿 7 行，比出来全是「多」，那不是实现差而是夹具行数不对。
   现在按可见行建（7 行），统计仍按稿的数字走。 */
const HIST_ROWS: Array<[string, string, string[]]> = [
  ['backup-manual', 'success', ['settings', 'plugins', 'prompts']],
  ['backup', 'success', ['settings', 'providers']],
  ['import', 'skipped', ['prompts', 'skills']],
  ['autosync', 'success', ['settings', 'ui']],
  ['restore', 'success', ['settings', 'plugins']],
  ['snapshot-delete', 'failed', []],
  ['export', 'success', ['skills']],
]
const histEntries: any[] = HIST_ROWS.map(([kind, result, sections], i) => ({
  schemaVersion: 1,
  contentHash: String(i).padStart(8, '0'),
  at: new Date(TP_BASELINE - i * 37 * MIN).toISOString(),
  kind,
  result,
  sections,
  source: 'user',
  summary: kind === 'backup-manual' ? `dsh-config-manager-2026-12-0${7 - i}-2130.zip`
    : kind === 'import' ? `save-2026-12-05.zip · ${148 + i} 项`
      : kind === 'autosync' ? `上传 ${2 + i} 个分区到 Git`
        : kind === 'restore' ? `snap-2026-12-03-1a2b · ${27 + i} 项`
          : kind === 'snapshot-delete' ? 'snap-2026-12-02-9f31'
            : `${kind} · ${12 + i} 个分区`,
}))
const histStats = {
  total: 128,
  byKind: Object.fromEntries([...new Set(histEntries.map((e) => e.kind))].map((k) => [k, histEntries.filter((e) => e.kind === k).length])),
  byResult: {
    success: 119,
    failed: 4,
    skipped: 5,
  },
}
const historyApi: any = {
  list: () => Promise.resolve({
    ok: true,
    entries: histEntries,
    stats: histStats,
    corrupted: ['2026-11-30-aaaa.json', '2026-12-02-bbbb.json'],
    total: 2360,
    scanned: 500,
    limit: 500,
  }),
  retention: () => Promise.resolve(null),
}

/* =========================================================================
 * 关于（TP-04 upToDate / TP-05 available + 更新弹窗 / TP-06 更新内容弹窗）
 * 稿：官方 badge + v0.14.0 + DSH 0.14.2 + win32 · x64；插件目录 / 档案 / 识别插件 7 个；
 *     插件版本卡「当前 v0.14.0」+「已是最新」或「有新版本 0.14.1 / 立即更新」；
 *     底页顶部还有一条「读取运行环境失败：宿主没有响应。重试」——稿把它当**错误态变体**画在默认页上，
 *     这里按正常态渲染（错误态是另一屏的事），差异会记进「文案差」。
 * ========================================================================= */
const aboutStatus: any = {
  pluginVersion: '0.14.0',
  dshVersion: '0.14.2',
  platform: 'win32',
  arch: 'x64',
  homeDir: 'C:/Users/you/.dsh',
  profile: 'desktop',
  installedPluginCount: 7,
  profileManifestReadable: true,
}

const updateUpToDate: any = {
  ok: true,
  checkedAt: at('2026-12-07T21:30:00'),
  cached: false,
  current: '0.14.0',
  latest: '0.14.0',
  command: null,
}
/* 判别字段是 `updateAvailable`（`about-view.ts:241` 的 aboutUpdateView 只读它）；
   `command` 是**派生值**（`aboutUpgradeCommand(latest, ctx)`），不是入参。
   上一版漏了 `updateAvailable: true`，于是被判成「已是最新」，弹窗永远不开 ——
   `about-update` 量出的 58.1% 就是这个造成的（夹具少一个布尔，不是实现差）。 */
const updateAvailable: any = {
  ok: true,
  updateAvailable: true,
  checkedAt: at('2026-12-07T21:30:00'),
  cached: false,
  current: '0.14.0',
  latest: '0.14.1',
}

function aboutApi(apiT: any, update: any): any {
  return makeApi({
    t: apiT,
    status: () => Promise.resolve(aboutStatus),
    checkUpdate: () => Promise.resolve(update),
    saveReleaseNotesPrompt: () => Promise.resolve({ ok: true }),
  })
}

/* =========================================================================
 * 首页 · 最近活动（TP-07 局部稿 X1）
 * 稿：区块标题「最近活动」+「来自迁移历史」标注 + 右上「查看全部」；
 *     表头 时间 / 动作 / 详情 / 结果；6 行。
 * ========================================================================= */
const recentActivity: any[] = [
  { schemaVersion: 1, contentHash: '', at: '2026-12-07T21:30:00', kind: 'backup-manual', result: 'success', sections: [], source: 'user', summary: 'dsh-config-manager-2026-12-07-2130.zip' },
  { schemaVersion: 1, contentHash: '', at: '2026-12-06T21:10:00', kind: 'backup', result: 'success', sections: [], source: 'user', summary: '自动生成 · 12 个分区' },
  { schemaVersion: 1, contentHash: '', at: '2026-12-05T18:02:00', kind: 'import', result: 'skipped', sections: [], source: 'user', summary: 'save-2026-12-05.zip · 148 项' },
  { schemaVersion: 1, contentHash: '', at: '2026-12-04T20:40:00', kind: 'autosync', result: 'success', sections: [], source: 'user', summary: '上传 3 个分区到 Git' },
  { schemaVersion: 1, contentHash: '', at: '2026-12-03T09:14:00', kind: 'restore', result: 'success', sections: [], source: 'user', summary: 'snap-2026-12-03-1a2b · 27 项' },
  { schemaVersion: 1, contentHash: '', at: '2026-12-02T16:25:00', kind: 'snapshot-delete', result: 'success', sections: [], source: 'user', summary: 'snap-2026-12-02-9f31' },
  { schemaVersion: 1, contentHash: '', at: '2026-12-01T11:05:00', kind: 'profile-switch', result: 'success', sections: [], source: 'user', summary: 'desktop → work' },
  { schemaVersion: 1, contentHash: '', at: '2026-11-30T14:20:00', kind: 'export', result: 'success', sections: [], source: 'user', summary: 'bundle-2026-12-01.zip' },
  { schemaVersion: 1, contentHash: '', at: '2026-11-22T10:40:00', kind: 'backup-manual', result: 'success', sections: [], source: 'user', summary: 'dsh-config-manager-2026-11-22-1040.zip' },
  { schemaVersion: 1, contentHash: '', at: '2026-11-16T15:30:00', kind: 'recovery', result: 'success', sections: [], source: 'user', summary: '外部写入失败后进入 SAFE MODE，已解除' },
]

/* ---------- 各屏组件 ---------- */

function ActivityBody({ t, waiting }: { t: any, waiting: boolean }) {
  const runs = waiting ? [runImport, runExport, runWaiting] : [runImport, runExport]
  return (
    <RunsCenter
      api={runsApi(runs, t)}
      recoveryApi={recoveryApi(t)}
      t={t}
      defaultRollbackOnError={true}
    />
  )
}

function HistoryBody({ t }: { t: any }) {
  return <HistoryPanel historyApi={historyApi} t={historyT === undefined ? t : historyT} />
}

function AboutBody({ t, update }: { t: any, update: any }) {
  return <AboutPanel api={aboutApi(t, update)} t={t} />
}

/* 首页「最近活动」块要落在**有数据**的首页上：数据为空时 HomePanel 渲染的是首用空态，
   整块活动表根本不出现（实测：只有「开始保护你的配置」三步向导）。所以这里喂一份最小但完整的
   首页数据（3 份备份 / 2 个快照 / 定时开启 / 同步已配置），让活动卡进入正常渲染分支。 */
const recentBackupFiles: any[] = [
  { name: 'dsh-config-manager-2026-12-07-2130.zip', path: 'x', sizeBytes: 12 * 1024 * 1024, mtimeMs: at('2026-12-07T21:30:00'), source: 'manual' },
  { name: 'dsh-config-manager-2026-12-05-0945.zip', path: 'y', sizeBytes: 46 * 1024 * 1024, mtimeMs: at('2026-12-05T09:45:00'), source: 'auto' },
  { name: 'dsh-config-manager-2026-12-01-1200.zip', path: 'z', sizeBytes: 12 * 1024 * 1024, mtimeMs: at('2026-12-01T12:00:00'), source: 'auto' },
]
const recentSnapshots: any[] = [
  { id: 'snap-2026-12-06-1a2b', createdAt: '2026-12-06T22:10:00', entryCount: 1204, beforePluginCount: 42, sourceZip: 'a.zip' },
  { id: 'snap-2026-12-03-1a2b', createdAt: '2026-12-03T09:14:00', entryCount: 1176, beforePluginCount: 41, sourceZip: 'c.zip' },
]

function HomeRecentBody({ t, uiT }: { t: any, uiT: UiT }) {
  const api = makeApi({
    t: uiT,
    status: () => Promise.resolve({ profile: 'desktop' }),
    snapshots: () => Promise.resolve(recentSnapshots),
    listBackupFiles: () => Promise.resolve(recentBackupFiles),
    backupSchedule: () => Promise.resolve({
      enabled: true, interval: 'daily', retention: 10, consecutiveFailures: 0,
      lastRunAt: '2026-12-07T03:00:00', nextRunAt: '2026-12-08T03:00:00',
      sections: ['settings', 'ui', 'providers'],
    }),
    exportPreview: () => Promise.resolve({ ok: true, sections: [], totalSections: 0, totalSizeBytes: 0, sectionsFailed: 0 }),
  })
  const histApi = makeApi({
    list: () => Promise.resolve({ ok: true, entries: recentActivity, stats: { total: 6, byKind: {}, byResult: {} }, corrupted: [] }),
  })
  return (
    <HomePanel
      api={api}
      syncApi={makeApi({ t: uiT, status: () => Promise.resolve({ configured: true, lastSyncChannel: 'git', lastSyncAt: '2026-12-07T21:27:00' }) })}
      historyApi={histApi}
      t={t}
      syncT={t}
      uiT={uiT}
      openForeignImport={() => {}}
    />
  )
}

/** 关于三屏共用：**只渲染底页**，弹窗交给组件自己开（见 CLICKS）。
 *  为什么不再显式挂弹窗：`AboutPanel` 自己就挂 `ReleaseNotesDialog`（`releaseNotesOpen`）与
 *  `PluginUpdateDialog`（检测到新版本时自动开）。两边都挂 ⇒ 实测出现 **2 个**同名弹窗，
 *  比出来的画幅是叠影。所以弹窗屏 = 底页 + 一次点击重放。 */
function AboutScreen({ t, mode }: { t: any, mode: 'plain' | 'update' | 'notes' }) {
  const update = mode === 'update' ? updateAvailable : updateUpToDate
  return (
    <>
      <div data-harness-marker="" style={{ width: 0, height: 0 }} />
      <AboutBody t={t} update={update} />
    </>
  )
}

/* ---------------------------------------------------------------------------
 * 让「更新内容」弹窗不再渲染成空骨架：
 * `ReleaseNotesDialog` 自己拉数据 —— `fetchReleases(repoUrl, page, size, globalThis.fetch, t)`
 * （ReleaseNotesDialog.tsx:125），**不接受 props 注入**。所以在夹具里接管 `globalThis.fetch`，
 * 按 GitHub Releases 的真实形状返回两条（稿上就是「最新 v0.14.0 · 2026-12-01」+「预发布 v0.13.2 · 2026-11-22」）。
 * 只拦 releases 请求，其它一律走原 fetch（不假装有网络）。
 * --------------------------------------------------------------------------- */
const RELEASES_FIXTURE = [
  {
    tag_name: 'v0.14.0',
    name: 'v0.14.0',
    prerelease: false,
    draft: false,
    published_at: '2026-12-01T10:00:00Z',
    html_url: 'https://github.com/xiajiajun516/dsh-config-manager/releases/tag/v0.14.0',
    body: [
      '### 概览',
      '- 中 / 迁移历史 / 关于三页统一成侧滑面板，三页共用一套卡与状态表达',
      '- 云带里能看到环境锁，并可回收残留锁',
      '- 页新增命令行救援工具引导',
    ].join('\n'),
  },
  {
    tag_name: 'v0.13.2',
    name: 'v0.13.2',
    prerelease: true,
    draft: false,
    published_at: '2026-11-22T09:00:00Z',
    html_url: 'https://github.com/xiajiajun516/dsh-config-manager/releases/tag/v0.13.2',
    body: [
      '### 修复',
      '- 远端被清空时同步会静默覆盖本机',
      '- 导入比对的「读不出」被当成「不存在」',
    ].join('\n'),
  },
]

function installReleasesFetchStub(): void {
  const g: any = globalThis
  if (g.__RELEASES_STUB__ === true) return
  const orig = g.fetch.bind(g)
  g.fetch = (input: any, init?: any): Promise<Response> => {
    const url = typeof input === 'string' ? input : String(input?.url ?? '')
    if (url.includes('/releases')) {
      return Promise.resolve(new Response(JSON.stringify(RELEASES_FIXTURE), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }))
    }
    return orig(input, init)
  }
  g.__RELEASES_STUB__ = true
}
installReleasesFetchStub()

const SCREENS: Record<string, (props: { t: any, uiT: UiT }) => JSX.Element> = {
  'activity': ({ t }) => <ActivityBody t={t} waiting={false} />,
  'activity-cancel': ({ t }) => <ActivityBody t={t} waiting={true} />,
  'history': ({ t }) => <HistoryBody t={t} />,
  'about': ({ t }) => <AboutScreen t={t} mode="plain" />,
  'about-update': ({ t }) => <AboutScreen t={t} mode="update" />,
  'about-release-notes': ({ t }) => <AboutScreen t={t} mode="notes" />,
  'home-recent-runs': ({ t, uiT }) => <HomeRecentBody t={t} uiT={uiT} />,
}

export const THREE_PAGES_SCREENS = Object.keys(SCREENS)

/**
 * 「点一下才出现」的态（与 entry.tsx 里 ENV_SCREENS.click 同一套顺序重放，不另起机制）：
 * - about-update：版本徽章要跑一次 `checkUpdate`；点「检查更新」→ available → 更新弹窗自动打开。
 * - about-release-notes：底部「更新内容」卡点开才是稿上那个弹窗。
 * 只重放交互，不改生产代码。
 */
const CLICKS: Record<string, string[]> = {
  'about-update': ['检查更新'],
  'about-release-notes': ['更新内容'],
}

function replayClicks(triggers: string[]): void {
  if (triggers.length === 0) return
  const step = (index: number): void => {
    if (index >= triggers.length) return
    const wanted = triggers[index]
    const tryClick = (attempt: number): void => {
      const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes(wanted))
      if (btn !== undefined) { btn.click(); setTimeout(() => { step(index + 1) }, 250); return }
      if (attempt < 20) setTimeout(() => { tryClick(attempt + 1) }, 150)
    }
    setTimeout(() => { tryClick(0) }, 200)
  }
  step(0)
}

/** 渲染一屏 three-pages 夹具；返回 false 表示不归本模块管。 */
export function renderThreePagesScreen(screen: string, root: HTMLElement, t: any, uiT: UiT): boolean {
  const Screen = SCREENS[screen]
  if (Screen === undefined) return false
  freezeTpClock()
  const r: Root = createRoot(root)
  r.render(<Screen t={t} uiT={uiT} />)
  replayClicks(CLICKS[screen] ?? [])
  return true
}
