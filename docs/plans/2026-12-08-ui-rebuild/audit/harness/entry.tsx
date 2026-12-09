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
