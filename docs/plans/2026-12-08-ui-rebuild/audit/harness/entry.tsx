/**
 * 还原用夹具入口 —— 把真实 React 组件渲染成可与设计稿逐像素比的静态页。
 * 不参与打包、不进 src/：只在本机 audit 用，产物是本目录的 `harness.js`。
 *
 * URL：?screen=library|restore &state=plan|diff|report
 *
 * **数据来自设计稿**（`.tmp/design/library-page/library.html`，逐条抄它的文字与数字），
 * 不是真机数据。真机数据会随时间变（自动备份顶掉列表、徽章消失），
 * 那部分差异进了分子，百分比就不再是还原度。
 *
 * 时间冻结到 `2026-12-07T23:30:00` —— 稿里「2 小时前」对应 21:30 那条快照，
 * 不冻结的话相对时间每天都变，差异跟着漂。
 */
import { createRoot } from 'react-dom/client'
import { LibraryPanel } from '../../../../../src/client/library/LibraryPanel.tsx'
import { LibraryActions } from '../../../../../src/client/library/LibraryActions.tsx'
import { RestorePlanView } from '../../../../../src/client/library/RestorePlanView.tsx'
import { toArtifactRows } from '../../../../../src/ui/library/artifact-view.ts'
import { Modal } from '../../../../../src/client/common/primitives/Modal.tsx'
import { zh } from '../../../../../src/client/locales.ts'
import { makeUiT } from '../../../../../src/ui/i18n/i18n.ts'
import css from '../../../../../src/client/config-manager.module.css'
import { EnvironmentPanel } from '../../../../../src/client/environment/EnvironmentPanel.tsx'
import { runStore } from '../../../../../src/client/run-store.ts'
import { zh as recoveryZh } from '../../../../../src/client/recovery/recovery-locales.ts'
/* home-page 空间夹具（home / picker / schedule）单独成文件：entry.tsx 是多人在改的共享文件，
   这里只多一道转发，减少冲突面。 */
import { renderHomePageScreen } from './home-page-screens.tsx'
/* sync-page 空间夹具（13 屏 / 6 个渲染单元）同样单独成文件，理由同上。 */
import { renderSyncPageScreen } from './sync-page-screens.tsx'
/* market-chat 空间夹具（12 屏 → 压缩后约 23 页）同样单独成文件。 */
import { renderMarketPageScreen } from './market-page-screens.tsx'
/* 市场复核页的**带冲突变体**（单屏，独立文件：原 market-page-screens.tsx 当时有他人 staged 改动，
   不在它里面加屏，避免提交时卷走别人的数据）。 */
import { renderMarketDetailConflictScreen, renderMarketDetailFidelityScreen } from './market-detail-conflict.tsx'
/* market-install 的**下载中**变体：稿 baked 是 download 档，原夹具却渲染复核态（阶段不匹配）。 */
import { renderMarketInstallDownloadScreen } from './market-install-download.tsx'
/* three-pages 空间夹具（7 屏：运行中 2 / 迁移历史 1 / 关于 3 / 首页最近活动 1）同样单独成文件。 */
import { renderThreePagesScreen } from './three-pages-screens.tsx'

const baseline = new Date('2026-12-07T23:30:00').getTime()
const RealDate = Date
class FrozenDate extends RealDate {
  constructor(...args: any[]) {
    if (args.length === 0) super(baseline)
    else super(...(args as []))
  }
  static now() { return baseline }
}
;(globalThis as any).Date = FrozenDate

const t: any = (key: string, params?: Record<string, string | number>) => {
  const tpl = (zh as any)[key] ?? key
  if (params === undefined) return tpl
  return String(tpl).replace(/\{(\w+)\}/g, (m, k: string) => (params[k] !== undefined ? String(params[k]) : m))
}
const uiT = makeUiT('zh')
/** recovery 命名空间的翻译器（EnvironmentPanel 的 recoveryT 形参；与主字典键集不通用） */
const recoveryT: any = (key: string, params?: Record<string, string | number>) => {
  const tpl = (recoveryZh as any)[key] ?? key
  if (params === undefined) return tpl
  return String(tpl).replace(/\{(\w+)\}/g, (m, k: string) => (params[k] !== undefined ? String(params[k]) : m))
}

const params = new URLSearchParams(location.search)
// 单屏页可以写 `?screen=restore`，也可以在自己的 HTML 里先设 `window.__SCREEN__`
// —— compare_design 直接指文件路径时带 query 不稳，用后者更省心。
const screen = (globalThis as any).__SCREEN__ ?? params.get('screen') ?? 'library'

const MB = 1024 * 1024

/* 稿：本机快照 2026-12-07 21:30（2 小时前 · 1 204 条目 · 42 插件）/
   2026-12-05 18:02（2 天前 · 1 190 条目 · 41 插件 · work）/
   2026-12-03 09:14（5 天前 · 1 176 条目 · 41 插件）。 */
const snapshots = [
  { id: '20261207-2130', createdAt: '2026-12-07T21:30:00', entryCount: 1204, beforePluginCount: 42, sourceZip: 'a.zip' },
  { id: '20261205-1802', createdAt: '2026-12-05T18:02:00', entryCount: 1190, beforePluginCount: 41, sourceZip: 'b.zip', originProfile: 'work' },
  { id: '20261203-0914', createdAt: '2026-12-03T09:14:00', entryCount: 1176, beforePluginCount: 41, sourceZip: 'c.zip' },
]
/* 稿：dsh-config-2026-12-07-2130.zip（2 小时前 · 手动 · 12.4 MB）/
   …-12-05-0945.zip（3 天前 · 自动 · 46.7 MB · 加密）/
   …-12-01-1200.zip（上周 · 自动 · 12.1 MB）。 */
const backupFiles = [
  { name: 'dsh-config-2026-12-07-2130.zip', path: 'x', sizeBytes: Math.round(12.4 * MB), mtimeMs: new Date('2026-12-07T21:30:00').getTime(), source: 'manual' },
  { name: 'dsh-config-2026-12-05-0945.zip', path: 'y', sizeBytes: Math.round(46.7 * MB), mtimeMs: new Date('2026-12-05T09:45:00').getTime(), source: 'auto', containerType: 'encrypted' },
  { name: 'dsh-config-2026-12-01-1200.zip', path: 'z', sizeBytes: Math.round(12.1 * MB), mtimeMs: new Date('2026-12-01T12:00:00').getTime(), source: 'auto' },
]
/* 稿：远端快照 2026-12-06 23:41（22 小时前 · Git · 15 分区 · DSH 0.14.2 · 由 MacBook Pro 推送，
   带「当前基线」徽章）/ 2026-12-04 08:20（4 天前 · Git · 15 分区 · DSH 0.14.1 · 同机推送）。 */
const remoteSnapshots = [
  { id: 'remote-a', createdAt: '2026-12-06T23:41:00', sectionCount: 15, platform: 'desktop', dshVersion: '0.14.2', deviceName: 'MacBook Pro', deviceId: 'd-mbp' },
  { id: 'remote-b', createdAt: '2026-12-04T08:20:00', sectionCount: 15, platform: 'desktop', dshVersion: '0.14.1', deviceName: 'MacBook Pro', deviceId: 'd-mbp' },
]
/* 稿：市场配置 我的极简配置（上周 · you · v2.1.0 · 2026-11-28）。 */
const marketItems = [{ id: 'm1', name: '我的极简配置', author: 'you', version: '2.1.0', updatedAt: '2026-11-28' }]

const api: any = {
  snapshotsDetailed: () => Promise.resolve({ snapshots, unreadable: null }),
  listBackupFiles: () => Promise.resolve(backupFiles),
  status: () => Promise.resolve({ profile: 'desktop' }),
  // 咨询 / 查看对比两屏由 LibraryActions 触发，它还会读 api.t 取标题
  t,
}
const syncApi: any = {
  status: () => Promise.resolve({ configured: true, lastSyncChannel: 'git', repoUrl: 'https://example.invalid/x.git', gitUrl: 'https://example.invalid/x.git' }),
  snapshotsList: () => Promise.resolve({ snapshots: remoteSnapshots, currentSnapshotId: 'remote-a' }),
  // 拉取进行中态：返回永不落地的 Promise —— 稿那一屏就是「正在拉取」的进度态
  download: () => new Promise(() => {}),
}
const marketApi: any = { browse: () => Promise.resolve({ items: marketItems }) }

/* ================= environment-page 夹具（12 屏 / 3 个渲染单元） =================
   12 屏 ≠ 12 个组件。实现侧只有 2 个面板 + 1 张卡：
     A 档案            → EnvironmentPanel（subView='list'）        → env-profiles / env-profile-drawer
     B 健康 + 空间      → EnvironmentPanel（subView='maintenance'）→ 8 屏（健康 seg）+ 空间 2 屏
     C 磁盘占用卡       → RecoveryPanel 内的 DiskUsageCard          → env-space / env-cleanup
   所以三个夹具是**同一棵组件树**，只改 store 的 subView 与 api 数据 —— 这正是本空间
   「改 2 处覆盖 12 屏」的度量方式（跨屏影响预测表的依据）。

   数据照 `.tmp/design/environment-page/*.html` 逐条抄。
   稿数据不一致（env-space 合计 1.42 GB 与 6 行相加 ≈ 3.32 GB 冲突）→ 照 6 行抄，
   合计由 `diskUsageViewModel` 现算，差异记「稿数据不一致」，不进还原度分子。 */
const MB_E = 1024 * 1024
const GB_E = 1024 * MB_E

/** 稿：DSH 1.2.3 · 会话格式 v2 · N 个层 · patch M 条 · 依赖 K */
const depE = (n: number): Record<string, string> =>
  Object.fromEntries(Array.from({ length: n }, (_, i) => [`dep-${String(i)}`, '^1.0.0']))

const envProfileList: any[] = [
  /* web：当前运行 / :3277 / Web；4 个层 · patch 6 条 · 依赖 14 */
  { name: 'web', dir: 'D:\\DSH\\profiles\\web', bundles: ['base', 'chat', 'web', 'tools'], dependencies: depE(14), shape: 'web', patchReload: 'live', hasNodeModules: true, patchEntryCount: 6, patchBytes: 2412, isCurrent: true, issues: [], updatedAtMs: null, dshVersion: '1.2.3' },
  /* desktop：桌面版独占（启动按钮禁用）；5 个层 · patch 9 条 · 依赖 21 */
  { name: 'desktop', dir: 'D:\\DSH\\profiles\\desktop', bundles: ['base', 'chat', 'web', 'tools', 'extra'], dependencies: depE(21), shape: 'web', patchReload: 'live', hasNodeModules: true, patchEntryCount: 9, patchBytes: 3601, isCurrent: false, issues: [], updatedAtMs: null, dshVersion: '1.2.3' },
  /* lab：自定义 / package.json 损坏 / 对话在此实例不可见；1.3.0 · v3 · 1 个层 · patch 1 · 依赖 4 */
  { name: 'lab', dir: 'D:\\DSH\\profiles\\lab', bundles: ['base'], dependencies: depE(4), shape: 'generic', patchReload: 'startup', hasNodeModules: false, patchEntryCount: 1, patchBytes: 208, isCurrent: false, issues: ['manifestInvalid'], updatedAtMs: null, dshVersion: '1.3.0' },
  /* research：Web；2 个层 · patch 3 条 · 依赖 8 */
  { name: 'research', dir: 'D:\\DSH\\profiles\\research', bundles: ['base', 'chat'], dependencies: depE(8), shape: 'web', patchReload: 'live', hasNodeModules: true, patchEntryCount: 3, patchBytes: 902, isCurrent: false, issues: [], updatedAtMs: null, dshVersion: '1.2.3' },
  /* rescue-copy：未完成的副本（从 lab 复制 · 开始于 2026-12-07 23:41 · 只能删除） */
  { name: 'rescue-copy', dir: 'D:\\DSH\\profiles\\rescue-copy', bundles: [], dependencies: {}, shape: 'generic', patchReload: 'startup', hasNodeModules: false, patchEntryCount: 0, patchBytes: 0, isCurrent: false, issues: [], updatedAtMs: null, dshVersion: null, incomplete: true, copiedFrom: 'lab', copyStartedAt: '2026-12-07T23:41:00' },
]

/* 稿运行带两行：web :3277「当前实例」启动于 09:12 / writing :3278「本插件启动」启动于 09:15 */
const envRunningList: any[] = [
  { name: 'web', pid: 4021, port: 3277, url: 'http://127.0.0.1:3277', startedAt: '2026-12-08T09:12:00', owned: false, current: true },
  { name: 'writing', pid: 4088, port: 3278, url: 'http://127.0.0.1:3278', startedAt: '2026-12-08T09:15:00', owned: true, current: false },
]

const envTemplates: any[] = [{ id: 'base', bundles: ['base'] }]

/* 稿「空间」卡六行：备份文件 682 MB（248 MB 已到回收）/ 导入前快照 1.9 GB /
   同步配置与工作副本 412 MB / 市场工作副本 264 MB / 临时暂存 96.4 MB / 敏感文件镜像「未统计」。
   合计与文件数（1.42 GB / 2,913）不写进来 —— 由实现现算，稿的那个数自身矛盾。 */
const envDiskReport: any = {
  dataDir: 'D:\\DSH\\data\\dsh-config-manager',
  totalBytes: 0,
  totalFiles: 0,
  reclaimableBytes: 0,
  expiredBytes: Math.round(248 * MB_E),
  areas: {
    exports: { sizeBytes: Math.round(682 * MB_E), fileCount: 128, unreadable: false, policy: 'retained', retentionMs: 30 * 24 * 3600 * 1000, expiredBytes: Math.round(248 * MB_E), expiredCount: 12 },
    snapshots: { sizeBytes: Math.round(1.9 * GB_E), fileCount: 412, unreadable: false, policy: 'protected' },
    /* 各子区的 fileCount 之和刻意凑成稿的 2,913（稿只给合计文件数，不给逐区），
       这样「文件数」一栏两边一致，剩下的 1.42 GB vs 3.32 GiB 才是稿自己的算术矛盾。 */
    sync: { sizeBytes: Math.round(412 * MB_E), fileCount: 1312, unreadable: false, policy: 'protected' },
    marketCache: { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'regenerable' },
    marketWork: { sizeBytes: Math.round(264 * MB_E), fileCount: 741, unreadable: false, policy: 'regenerable' },
    tmp: { sizeBytes: Math.round(96.4 * MB_E), fileCount: 320, unreadable: false, policy: 'regenerable' },
    logs: { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'regenerable' },
    bootState: { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'regenerable' },
    migrationHistory: { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'regenerable' },
    transactions: { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'protected' },
    locks: { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'protected' },
    /* 敏感文件镜像：稿显示「未统计 · 读不到」 */
    vault: { sizeBytes: 0, fileCount: 0, unreadable: true, policy: 'protected' },
    'rollback-points': { sizeBytes: 0, fileCount: 0, unreadable: false, policy: 'protected' },
  },
  /* 稿「遗留数据」两条：dataDir\checkpoints 312 MB / cache\v1 88 MB。
     实现 LEGACY_DATA_DIRS 只有 checkpoints 一条 —— 第二条是结构差，不是数据差。 */
  legacy: [
    { id: 'legacy-checkpoints', relPath: 'checkpoints', path: 'D:\\DSH\\data\\dsh-config-manager\\checkpoints', sizeBytes: Math.round(312 * MB_E), fileCount: 64, unreadable: false, policy: 'protected' },
  ],
  backupRetention: { keepLast: 10, latestBackupBytes: Math.round(128 * MB_E), latestBackupAt: '2026-12-08T03:00:00' },
}

/** 最小但形状完整的恢复状态：稿「健康」屏写的是「本机状态正常：没有待处理的恢复事项」。 */
const envRecoveryStatus: any = {
  incidents: [],
  running: [],
  live: [],
  lock: { state: 'FREE', attention: false },
  safeMode: { blocked: false, clearable: false },
  incompleteCopies: [],
  incompleteCopiesUnreadable: false,
}

const envSessions: any = {
  ok: true,
  readOnly: true,
  sessionsDir: 'D:\\DSH\\data\\sessions',
  sessionsDirExists: true,
  targetFormatVersion: 2,
  summary: {
    total: 128,
    /* 严重级的真实形状是 `blocksStartup|unloadable|nextRequestFails|invisible|ok`
       （`src/core/session-health.ts:22`），不是 warn/error —— 照真实形状写，
       否则「需处理数」只能靠 `total - ok` 倒推。 */
    bySeverity: { ok: 128, blocksStartup: 0, unloadable: 0, nextRequestFails: 0, invisible: 0 },
    structurallyChecked: 128,
    deepVerified: 96,
    deepUnverified: 32,
    untested: 0,
    unreadableEntries: 0,
  },
  rows: [],
  truncated: 0,
  nextSteps: { commands: [], notes: [] },
  repairs: [],
}

const envRollback: any = {
  sessions: [],
  points: [],
  summary: { pointCount: 24, sessionCount: 6, pointsBytes: Math.round(38.2 * MB_E) },
  storage: { rollbackEnabled: false, pointsBytes: Math.round(38.2 * MB_E), pointCount: 24 },
  warnings: [],
}

const envApi: any = {
  /* ConfigManagerApi.t 是 **UiT**（`src/client/api.ts:369` `readonly t: UiT`），不是主字典：
     DiskUsageCard / CoverageAuditCard / RollbackCard 都拿它取 `diskUsage.*` / `coverageAudit.*` 键。
     传主字典会让这些键回落成键名本身（实测一次 20+ 行假文案差）。 */
  t: uiT,
  ts: uiT,
  profilesList: () => Promise.resolve({
    profiles: envProfileList,
    running: envRunningList,
    current: 'web',
    templates: envTemplates,
    currentSessionFormatVersion: 2,
  }),
  /* 稿「档案 · 抽屉」要 web 的正文；其余档案按实现口径返回 null（详情只读一次） */
  profileDetail: (name: string) => Promise.resolve(name === 'web' ? envProfileDetail : null),
  getDiskUsage: () => Promise.resolve(envDiskReport),
  cleanupDiskUsage: () => Promise.resolve({ cleaned: [], errors: [] }),
  runCoverageAudit: () => Promise.resolve({
    ok: true,
    report: {
      partial: true,
      partialReason: 'budget',
      /* 稿：已覆盖 1,284 / 已跳过 96 / 运行时归属 42 / 字节 2.8 GB，并标「受扫描预算限制，这次体检没跑完」 */
      totals: { entries: 1380, bytes: Math.round(2.8 * GB_E), unscanned: [] },
      buckets: { covered: 1284, skipped: 96, unknown: 0, dynamic: 42 },
      sections: {},
      entries: [],
    },
  }),
  sessionExportProbe: () => Promise.resolve({ ok: true, status: 200 }),
}

const envRecoveryApi: any = {
  status: () => Promise.resolve(envRecoveryStatus),
  sessions: () => Promise.resolve(envSessions),
  preview: () => Promise.resolve(null),
  confirm: () => Promise.resolve({ ok: true }),
  execute: () => Promise.resolve({ ok: true }),
  verify: () => Promise.resolve({ ok: true, verdict: 'RECOVERED', terminal: 'RECOVERED', details: [], manualHints: [] }),
  retry: () => Promise.resolve({ ok: true }),
  dismiss: () => Promise.resolve({ ok: true }),
  recoverStaleLock: () => Promise.resolve({ ok: true, removed: false, state: 'FREE' }),
  clearSafeMode: () => Promise.resolve({ ok: true, cleared: false }),
  repairSession: () => Promise.resolve({ ok: true }),
  rollbackSessionRepair: () => Promise.resolve({ ok: true }),
  rollbackPoints: () => Promise.resolve(envRollbackList),
  rollbackPrefs: () => Promise.resolve({ ok: true, rollbackEnabled: true, rollbackActive: false, maxRecordsPerSession: 20, maxRecords: 50 }),
  rollbackPointStorage: () => Promise.resolve(envRollbackList.storage),
  setRollbackEnabled: () => Promise.resolve({ ok: true }),
  rollbackPointPreview: () => Promise.resolve(envRollbackPreview),
  rollbackPointFileDiff: () => Promise.resolve({ changes: [] }),
  restoreRollbackPoint: () => Promise.resolve({ ok: true }),
  removeRollbackPoint: () => Promise.resolve({ ok: true }),
  purgeRollbackPoints: () => Promise.resolve({ removed: 0 }),
  layoutRepairSessions: () => Promise.resolve(envLayoutPlan),
}

const envIncidentApi: any = {
  crash: () => Promise.resolve({ crashed: false, crashReason: null, advice: null, lastGoodAt: null }),
  rescueStatus: () => Promise.resolve({ active: false }),
  rescueOn: () => Promise.resolve({ ok: true }),
  rescueOff: () => Promise.resolve({ ok: true }),
}

/* ================= 第二批（夜间）：另外 8 屏的数据 =================
   12 屏 → 6 个渲染单元（照 `.tmp/design/environment-page/` 逐条抄）：
     A 健康：静态 / 有事态（band alert + 4 条待办 + 4 张卡换数） → env-health / env-health-attention
     B 事故处置：健康页 + 选中一条 incident                     → env-incident-drawer
     C 档案：列表 / 列表 + 详情                                 → env-profiles / env-profile-drawer
     D 修复首页（3 张进入卡 + 子页头）                          → env-repair
     E 修复子页：布局归位 / 会话体检                            → env-repair-layout / env-repair-sessions
     F 回滚：台账 / 回退预览                                    → env-rollback / env-rollback-preview
   实现侧现状：A 有（缺 band 与待办），B 有卡无抽屉，C 是弹窗不是侧抽屉，
   D/E/F **没有子页** —— 它们渲染的是「维护与诊断」整页。这三类差异里的「缺」是 W154 的范围，
   不是 CSS 能补的，报告里单独归类。 */

/** 稿「布局归位」计划：归位 2（隔离 1 · 待选定 1）· 只报告 1。
    注意：实现把「待选定」这条算成不可执行（applies=false），`sessionLayoutPlanActionableRows`
    只数 applies 的条 → 卡上会写「待归位 1 条」而稿写 2 条。这是口径差，照实报，不调数据凑。 */
const envLayoutPlan: any = {
  ok: true,
  readOnly: true,
  summary: { scanned: 6, ok: 0, move: 0, rewriteMove: 0, skip: 1, keep: 1, quarantine: 1, duplicates: 1 },
  actions: [
    { unitId: 'ghost/sess-g7h8', sessionId: 'sess-g7h8', kind: 'quarantine', fromProjectKey: 'ghost', reason: 'duplicate-id', applies: true },
    { unitId: 'old-lab/sess-c3d4', sessionId: 'sess-c3d4', kind: 'quarantine', fromProjectKey: 'old-lab', reason: 'duplicate-id', applies: false },
    { unitId: 'lab/sess-i9j0', sessionId: 'sess-i9j0', kind: 'skip', fromProjectKey: 'lab', reason: 'no-cwd', applies: false },
  ],
  needsAttention: true,
  needsKeep: ['sess-c3d4'],
}

/** 稿台账：整理会议记录 12 点 / 实验分支对比 6 / 迁移前咨询 4 / 新会话 2 = 24 点。
    稿页头写「6 个会话」，与它自己 4 行台账矛盾 → 照 4 行抄（矛盾记进报告，不算还原度）。 */
const envRollbackPoints: any[] = (() => {
  const base = new Date('2026-12-08T09:12:00').getTime()
  const groups = [
    { sessionId: 'sess-a1b2', title: '整理会议记录', count: 12, firstTurn: 1, unit: 'dsh/projects' },
    { sessionId: 'sess-c3d4', title: '实验分支对比', count: 6, firstTurn: 7, unit: 'dsh/projects' },
    { sessionId: 'sess-e5f6', title: '迁移前咨询', count: 4, firstTurn: 13, unit: 'dsh/projects' },
    { sessionId: 'sess-g7h8', title: '新会话', count: 2, firstTurn: 17, unit: 'dsh/home' },
  ]
  const rows: any[] = []
  let step = 0
  for (const g of groups) {
    for (let i = 0; i < g.count; i += 1) {
      step += 1
      const turn = g.firstTurn + g.count - 1 - i
      rows.push({
        id: `rp-${g.sessionId}-${String(i + 1)}`,
        createdAt: base - step * 3 * 3600 * 1000,
        sessionId: g.sessionId,
        unitId: `${g.unit}/${g.sessionId}`,
        title: g.title,
        turn,
        boundarySeq: turn * 10,
        kind: i === 1 ? 'guard' : 'auto',
        protected: false,
        incomplete: i === 2,
        note: null,
        spreadMs: 1200,
        segments: [
          { state: 'ok', label: 'workspace', restorable: true, badgeKind: 'ok', entries: 18 - i, cursorBytes: 4096, reason: null, skippedCount: 0, truncated: false },
        ],
      })
    }
  }
  return rows
})()

/** 稿：「磁盘已开启，本进程未生效」+ 台账 38.2 MB · 上限 每会话 20 / 全局 50。 */
const envRollbackList: any = {
  ok: true,
  points: envRollbackPoints,
  storage: {
    available: true,
    root: 'D:\\DSH\\data\\dsh-config-manager\\rollback',
    rollbackEnabled: true,
    rollbackActive: false,
    ledger: { records: 24, bytes: Math.round(38.2 * MB_E), budgetBytes: 512 * MB_E, evicted: 0 },
  },
  maxRecords: 50,
  maxRecordsPerSession: 20,
}

/** 稿「回退预览」：覆盖 3 项 · 其中 1 项内容不同；4 行文件表在稿里是 4 条改动记录。 */
const envRollbackPreview: any = {
  ok: true,
  id: 'rp-sess-a1b2-1',
  storage: envRollbackList.storage,
  workspace: {
    overwrite: { count: 3, known: true },
    different: { count: 1, known: true },
    missing: { count: 0, known: true },
    removals: [],
    removalsCount: { count: 0, known: true },
  },
  session: null,
  canRestore: true,
  canRemove: true,
}

/** 稿「健康 · 有事态」：3 条事故 + 1 个残留锁 + 安全模式 + 1 个中断复制残留 = 4 件事。 */
const envRecoveryAttention: any = {
  incidents: [
    { operationId: 'op-rollback-1', operationType: 'rollback', state: 'NEEDS_ATTENTION', decision: 'rollback-recommended', snapshotId: 'snap-2026-12-08', reason: '回退中断：目标目录被占用', createdAt: '2026-12-08T09:02:00' },
    { operationId: 'op-import-2', operationType: 'import', state: 'NEEDS_ATTENTION', decision: 'rollback-continue', snapshotId: 'snap-2026-12-07', reason: '导入中断，可续跑回滚', createdAt: '2026-12-07T21:40:00' },
    { operationId: 'op-sync-3', operationType: 'sync', state: 'NEEDS_ATTENTION', decision: 'needs-attention', snapshotId: null, reason: '快照不可信，需人工确认', createdAt: '2026-12-06T18:05:00' },
  ],
  running: [],
  live: [],
  lock: { state: 'STALE_LOCK_DETECTED', attention: true },
  safeMode: { blocked: true, clearable: false },
  incompleteCopies: [{ name: 'lab-copy', dir: 'D:\\DSH\\profiles\\lab-copy', sourceName: 'lab', startedAt: '2026-12-07T23:41:00' }],
  incompleteCopiesUnreadable: false,
}

/** 稿「有事态」的会话体检：128 条里 3 条需处理（健康态 0 条）。 */
const envSessionsAttention: any = {
  ...envSessions,
  summary: { ...envSessions.summary, bySeverity: { ok: 125, blocksStartup: 0, unloadable: 0, nextRequestFails: 3, invisible: 0 } },
}

/** 稿「档案 · 抽屉」：web 的详情正文（package.json 与 cordis.patch.yml 原文照抄）。 */
const envProfileDetail: any = {
  ...envProfileList[0],
  manifest: '{\n  "name": "web",\n  "dsh": { "bundles": ["dsh-base"] }\n}',
  patch: 'plugins:\n  config-manager:\n    enabled: true',
}

/** 12 屏 → subView + 数据模式。表驱动，免得一个屏一个 if。 */
const ENV_SCREENS: Record<string, { view: 'list' | 'health' | 'space' | 'maintenance'; mode?: 'attention'; incident?: string; profile?: string; click?: string[] }> = {
  'env-profiles': { view: 'list' },
  'env-profile-drawer': { view: 'list', profile: 'web' },
  'env-health': { view: 'health' },
  'env-health-attention': { view: 'health', mode: 'attention' },
  /* 稿是「健康页 + 事故处置抽屉」；实现的处置 UI 长在维护与诊断页里（无抽屉） → 落 maintenance */
  'env-incident-drawer': { view: 'maintenance', mode: 'attention', incident: 'op-rollback-1' },
  'env-space': { view: 'space' },
  'env-cleanup': { view: 'space', click: ['立即清理'] },
  /* 修复首页 / 三个子页 / 回滚两屏：实现没有子页，都落到「维护与诊断」整页。 */
  'env-repair': { view: 'maintenance' },
  'env-repair-layout': { view: 'maintenance' },
  'env-repair-sessions': { view: 'maintenance' },
  'env-rollback': { view: 'maintenance', click: ['查看回滚点'] },
  /* 回退预览在台账弹窗里再点一次「预览回退」才出 */
  'env-rollback-preview': { view: 'maintenance', click: ['查看回滚点', '预览回退'] },
}

/** 全部 12 屏共用这一棵树；差别只在 store 的 subView 与 api 数据。 */
function EnvBody({ mode = 'normal' }: { mode?: 'normal' | 'attention' }) {
  const recoveryApi: any = mode === 'attention'
    ? { ...envRecoveryApi, status: () => Promise.resolve(envRecoveryAttention), sessions: () => Promise.resolve(envSessionsAttention) }
    : envRecoveryApi
  return (
    <EnvironmentPanel
      api={envApi}
      t={t}
      recoveryApi={recoveryApi}
      recoveryT={recoveryT}
      incidentApi={envIncidentApi}
    />
  )
}

/* ---------- 弹窗屏（consult / inspect / delete / pull）----------
   四屏都是 `LibraryBody` + `LibraryActions` 同一个组合，区别只在 target 的 capability。
   行由同一份 fixture 经**真实** toArtifactRows 生成（不是手搓对象），保证弹窗标题/文件名与列表一致。 */
const artifactRows = toArtifactRows(
  { snapshots, backupFiles, remoteSnapshots, remoteCurrentId: 'remote-a', remoteChannel: 'git', marketItems },
  uiT,
)
const fileRow = artifactRows.find((r) => r.kind === 'backup-file')
const remoteRow = artifactRows.find((r) => r.kind === 'remote-snapshot')

/* 咨询报告：照稿 consult 屏的 89 分 / 建议可导入 / 需处理 2 / 4 个维度反推。 */
const consultReport: any = {
  source: { kind: 'backup', name: 'dsh-config-2026-12-07-2130.zip' },
  healthScore: 89,
  verdict: 'warn',
  recommendation: 'review',
  blockerCount: 0,
  attentionCount: 2,
  recommendationReasons: [
    '2 条 MCP 连接的凭据不在备份里，导入后要补填',
    '2 条 MCP 连接的凭据不在备份里，导入后要补填',
    '插件 @old/legacy-bridge 本机未安装，导入会排入安装队列',
  ],
  dimensions: [
    { id: 'integrity', score: 96, verdict: 'ok', issues: [{ severity: 'info', message: 'settings / ui / providers 三个分区都在，且版本可识别' }] },
    { id: 'compatibility', score: 78, verdict: 'warn', issues: [
      { severity: 'warning', message: '1 个插件本机未安装（导入会排入安装队列）' },
      { severity: 'warning', message: '1 个插件版本更低，导入后需重启生效' },
    ] },
    { id: 'sensitive', score: 84, verdict: 'warn', issues: [{ severity: 'warning', message: '2 条 MCP 连接的凭据不在备份里' }] },
    { id: 'migratability', score: 100, verdict: 'ok', issues: [] },
  ],
  willApply: { sections: ['settings', 'ui', 'providers', 'plugins', 'prompts', 'skills', 'mcp', 'workspaces'], itemCount: 1482, conflicts: 1, risks: 2, overwritten: 0, dryRun: true },
  bound: {},
  generatedAt: '2026-12-07T23:30:00.000Z',
}
api.consult = () => Promise.resolve(consultReport)

/* 查看与对比：照稿 inspect 屏的分区徽章 / 摘要 / 三个分组（冲突 1、变更 3、路径映射 1）反推。 */
const planItem = (kind: string, adapter: string, description: string, id: string) => ({ id, kind, target: id, adapter, description })
const inspectResult: any = {
  analysis: {
    sectionsInZip: ['settings', 'ui', 'providers', 'plugins', 'prompts', 'skills', 'mcp', 'workspaces'],
    pathIssues: [{ from: '~/claude', to: 'D:/claude' }],
  },
  plan: {
    estimatedActions: { settings: 30, ui: 12, providers: 6, plugins: 96, prompts: 74, skills: 128, mcp: 6, workspaces: 3 },
    missingSecrets: ['mcp.servers#0.token', 'mcp.servers#1.token'],
    needsRestart: true,
    items: [
      planItem('Conflict', 'settings', '本机与备份都改过同一键（本机较新），导入时逐个决定留哪边', 'c1'),
      planItem('Update', 'ui', 'theme.json：light → dark', 'u1'),
      planItem('Create', 'prompts', '新增 review.md（38 行）', 'u2'),
      planItem('Create', 'skills', '新增 audit/index.md（64 行）', 'u3'),
      planItem('PathMapping', 'mcp', '~/claude → D:/claude（可自动重定基）', 'p1'),
      ...Array.from({ length: 290 }, (_, i) => planItem('Skip', 'settings', `已一致 ${String(i)}`, `s${String(i)}`)),
    ],
  },
}
api.inspectBackup = () => Promise.resolve(inspectResult)

/** 四个动作屏的 target（模块级 = 引用稳定，LibraryActions 按引用去重派发）。 */
const dialogTargets: Record<string, any> = {
  consult: { capability: 'consult', row: fileRow },
  inspect: { capability: 'inspect', row: fileRow },
  delete: { capability: 'delete', row: fileRow },
  pull: { capability: 'pull', row: remoteRow },
}


/* 恢复计划：照稿的统计（将还原 12 / 新增 3 / 删除 1 / 卸载插件 1 / 需人工 1 / 无动作 284）
   与逐行 +/-（合计 +128 −24）构造。 */
function buildPlan(): any {
  const actions: any[] = []
  const push = (kind: string, description: string, target: string, extra: any = {}) => actions.push({ kind, description, target, ...extra })
  for (let i = 0; i < 12; i += 1) {
    const target = i === 0 ? 'settings/app.json' : i === 1 ? 'prompts/review.md' : i === 2 ? 'ui/theme.json' : i === 3 ? 'skills/audit/index.md' : `misc/file-${String(i)}.json`
    push('fileRestore', `还原 ${String(i)}`, target)
  }
  for (let i = 0; i < 3; i += 1) push('fileRestore', `新增 ${String(i)}`, `new/file-${String(i)}.md`)
  push('fileRemove', '删除', 'plugins/legacy-bridge/manifest.json')
  push('pluginRemove', '卸载', 'bridge', { pluginName: 'bridge' })
  push('credentialHint', '人工', 'mcp/servers.json', { manualHint: '这两条 MCP 连接的凭据不在快照里，恢复后要在 DSH 凭据页重新填。' })
  for (let i = 0; i < 284; i += 1) push('skip', `无动作 ${String(i)}`, `skip/file-${String(i)}.json`)
  return {
    snapshotId: '20261207-2130',
    createdAt: '2026-12-07T21:30:00',
    sourceZip: 'a.zip',
    actions,
    summary: { hostFileRestores: 0, hostFileRemoves: 0, pluginRemoves: 1, pluginInstalls: 0, fileRestores: 15, fileRemoves: 1, credentialHints: 1, skips: 284 },
    pluginBaselineConfirmed: true,
    snapshotDshVersion: '0.14.2',
  }
}

/* 稿的双栏 diff 行：settings/app.json +4 −2 / prompts/review.md +38 /
   ui/theme.json +1 −1 / skills/audit/index.md +64（新增），其余补到合计 +128 −24。 */
function buildChangeSummary(): any {
  const changes: any[] = []
  const row = (index: number, status: string, added: number, removed: number) => changes.push({ index, status, added, removed })
  row(0, 'modified', 4, 2)
  row(1, 'modified', 38, 0)
  row(2, 'modified', 1, 1)
  row(3, 'added', 64, 0)
  const rest = [10, 9, 4, 3, 2, 1, 1, 1]
  let left = 128 - 4 - 38 - 1 - 64
  let leftR = 24 - 2 - 0 - 1 - 0
  for (let i = 4; i < 12; i += 1) {
    const add = i === 11 ? left : Math.min(left, rest[i - 4] ?? 1)
    const rem = i === 11 ? leftR : Math.min(leftR, 2)
    left -= add; leftR -= rem
    row(i, 'modified', add, rem)
  }
  return { changes, added: 128, removed: 24 }
}

function LibraryBody() {
  return (
    <LibraryPanel
      api={api}
      syncApi={syncApi}
      marketApi={marketApi}
      t={t}
      uiT={uiT}
      onAction={() => {}}
      onOpenTask={() => {}}
      onOpenExport={() => {}}
      onOpenPublish={() => {}}
      refreshTick={0}
      pending={null}
    />
  )
}

function render() {
  const root = document.getElementById('root')
  if (!root) return

  /* 夹具必须**屏内自洽**：runStore 会把 profiles.selectedName 等写进 sessionStorage，
     而自检/style-diff 复用同一个浏览器上下文 → 上一屏的「详情已打开」会漏到下一屏
     （实测 env-profile-drawer 把详情带进了 env-profiles）。每屏开渲前清一次。 */
  try { sessionStorage.clear() } catch { /* file:// 下个别引擎禁 sessionStorage：忽略 */ }

  /* 环境页 12 屏：表驱动（见 ENV_SCREENS）。subView 由表决定，数据模式见 mode。
     交互重放（只重放点击，不碰生产 CSS）：
       - env-cleanup：稿默认态就是清理确认弹层，点「立即清理」；
       - env-rollback / env-rollback-preview：台账与预览在实现里是弹窗，点「查看回滚点」。 */
  const envScreen = ENV_SCREENS[screen]
  if (envScreen !== undefined) {
    runStore.patch({
      /* selectedName 显式写 null：只有 drawer 那一屏给值，其余屏必须关掉详情弹窗 */
      profiles: { subView: envScreen.view, selectedName: envScreen.profile ?? null },
      ...(envScreen.incident !== undefined ? { recovery: { selectedOperationId: envScreen.incident } } : { recovery: { selectedOperationId: null } }),
    })
    createRoot(root).render(<EnvBody mode={envScreen.mode ?? 'normal'} />)
    const triggers = envScreen.click ?? []
    if (triggers.length > 0) {
      /* 顺序重放：每个触发器轮询找按钮（数据要先落地），点完再等下一个。
         只重放交互，不碰生产 CSS —— 与 README 记的「弹窗按相对坐标重放」同一类做法。 */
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
    return
  }

  if (renderHomePageScreen(screen, root, t, uiT)) return

  if (renderThreePagesScreen(screen, root, t, uiT)) return

  if (renderSyncPageScreen(screen, root, t, uiT)) return

  if (renderMarketInstallDownloadScreen(screen, root, t, uiT)) return

  if (renderMarketDetailConflictScreen(screen, root, t, uiT)) return

  if (renderMarketDetailFidelityScreen(screen, root, t)) return

  if (renderMarketPageScreen(screen, root, t, uiT)) return

  if (dialogTargets[screen] !== undefined) {
    createRoot(root).render(
      <>
        <LibraryBody />
        <LibraryActions
          api={api}
          syncApi={syncApi}
          t={t}
          target={dialogTargets[screen]}
          onDone={() => {}}
          onChanged={() => {}}
          onOpenTask={() => {}}
          onPendingChange={() => {}}
        />
      </>,
    )
    return
  }

  if (screen === 'restore') {
    const plan = buildPlan()
    createRoot(root).render(
      <>
        <LibraryBody />
        <Modal open onClose={() => {}} title={t('snapshots.planTitle')} wide className={css.dialogLibrary}>
          <Modal.Header title={t('snapshots.planTitle')} onClose={() => {}} closeLabel={t('common.close')} />
          <Modal.Body scroll>
            <RestorePlanView api={api} t={t} snapshotId={plan.snapshotId} plan={plan} changeSummary={buildChangeSummary()} />
          </Modal.Body>
        </Modal>
      </>,
    )
    return
  }

  createRoot(root).render(<LibraryBody />)
}

render()
