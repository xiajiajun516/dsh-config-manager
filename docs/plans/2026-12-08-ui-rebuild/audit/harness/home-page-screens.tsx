/**
 * home-page 空间夹具（第一批 3 屏：home / picker / schedule）。
 *
 * 与 `entry.tsx` 的关系：那边只加一个 `if (screen === …)` 分支转到这里，
 * 这样 `环境夹具` 也在改的 `entry.tsx` 只多两行（冲突面最小）。
 *
 * 数据全部照 `.tmp/design/home-page/*.html` 逐条反推（文字、数字、行数），不来自真机：
 * 真机数据每天变（自动备份顶掉列表、徽章消失），那部分差异进了分子，百分比就不再是还原度。
 *
 * 时间基准：home 稿写「手动备份 · 2 分钟前」，对应 12-07 21:30 那份 → 稿的基准时刻是
 * **21:32**（library-page 用的是 23:30，两个空间不同，别混用）。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { HomePanel } from '../../../../../src/client/home/HomePanel.tsx'
import { BackupSectionsPicker } from '../../../../../src/client/home/BackupSectionsPicker.tsx'
import { ContentPicker } from '../../../../../src/client/common/data/ContentPicker.tsx'
import { Modal } from '../../../../../src/client/common/primitives/Modal.tsx'
import type { UiT } from '../../../../../src/ui/i18n/i18n.ts'
import { sectionLabeler } from '../../../../../src/client/common/data/section-labels.ts'

/* ---------- 时间冻结（覆盖 entry.tsx 那份 23:30，换成本空间稿的 21:32） ----------
   **必须在渲染时再冻一次**，不能在模块顶层：entry.tsx 的 `Date = FrozenDate(23:30)`
   在它自己的模块体里执行，而它 import 本文件 ⇒ 本文件先跑，顶层冻结会被它随后覆盖
   （实测：状态条写成「2 小时前」而不是稿的「2 分钟前」）。 */
const HOME_BASELINE = new Date('2026-12-07T21:32:00').getTime()
function freezeHomeClock(): void {
  const ParentDate: any = (globalThis as any).Date
  class HomeFrozenDate extends ParentDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(HOME_BASELINE)
      else super(...(args as []))
    }
    static now() { return HOME_BASELINE }
  }
  ;(globalThis as any).Date = HomeFrozenDate
}

const KB = 1024
const MB = 1024 * 1024
const at = (iso: string) => new Date(iso).getTime()

/* =========================================================================
 * home（HP-01 默认态）
 * 稿：状态条 备份 3 · 2 分钟前 / 快照 2 · 昨天 / 定时 开启 · 今天 03:00 / 同步 已配置 · 5 分钟前；
 *     活动表 12 行（时间 / 动作 / 详情 / 结果）。
 * ========================================================================= */

/* 备份文件 3 份（状态条「3」+ 最近一份 12-07 21:30 → 2 分钟前） */
const homeBackupFiles: any[] = [
  { name: 'dsh-config-manager-2026-12-07-2130.zip', path: 'x', sizeBytes: Math.round(12.4 * MB), mtimeMs: at('2026-12-07T21:30:00'), source: 'manual' },
  { name: 'dsh-config-manager-2026-12-05-0945.zip', path: 'y', sizeBytes: Math.round(46.7 * MB), mtimeMs: at('2026-12-05T09:45:00'), source: 'auto', containerType: 'encrypted' },
  { name: 'dsh-config-manager-2026-12-01-1200.zip', path: 'z', sizeBytes: Math.round(12.1 * MB), mtimeMs: at('2026-12-01T12:00:00'), source: 'auto' },
]

/* 安全快照 2 份（状态条「2 · 昨天」） */
const homeSnapshots: any[] = [
  { id: 'snap-2026-12-06-1a2b', createdAt: '2026-12-06T22:10:00', entryCount: 1204, beforePluginCount: 42, sourceZip: 'a.zip' },
  { id: 'snap-2026-12-03-1a2b', createdAt: '2026-12-03T09:14:00', entryCount: 1176, beforePluginCount: 41, sourceZip: 'c.zip' },
]

/* 定时备份：开启 + 今天 03:00 跑过一次（稿状态条第三段） */
const homeSchedule: any = {
  enabled: true,
  interval: 'daily',
  customSchedule: undefined,
  retention: 10,
  consecutiveFailures: 0,
  lastRunAt: '2026-12-07T03:00:00',
  nextRunAt: '2026-12-08T03:00:00',
  sections: ['settings', 'ui', 'providers', 'plugins', 'self', 'prompts', 'skills', 'agentPresets', 'agentInstructions'],
}

/* 远程同步：已配置 + 5 分钟前（稿状态条第四段） */
const homeSyncStatus: any = {
  configured: true,
  lastSyncChannel: 'git',
  repoUrl: 'https://example.invalid/dsh-config.git',
  gitUrl: 'https://example.invalid/dsh-config.git',
  lastSyncAt: '2026-12-07T21:27:00',
}

/* 最近活动 12 行（逐行照稿）。
 * 注意：稿上的「导出」在 `MIGRATION_KINDS` 里没有（见 home-lib-plan.md T-1），
 * 这里照稿写，让差异被工具如实记成「动作名不认识」，而不是偷偷换成别的 kind。 */
const h = (iso: string, kind: string, summary: string, result = 'success', sections: string[] = []): any => ({
  schemaVersion: 1,
  contentHash: '',
  at: iso,
  kind,
  result,
  sections,
  source: 'user',
  summary,
})

const homeHistory: any[] = [
  h('2026-12-07T21:30:00', 'backup-manual', 'dsh-config-manager-2026-12-07-2130.zip'),
  h('2026-12-06T21:10:00', 'backup', '自动生成 · 12 个分区'),
  h('2026-12-05T18:02:00', 'import', 'save-2026-12-05.zip · 148 项', 'skipped'),
  h('2026-12-04T20:40:00', 'autosync', '上传 3 个分区到 Git'),
  h('2026-12-03T09:14:00', 'restore', 'snap-2026-12-03-1a2b · 27 项'),
  h('2026-12-02T16:25:00', 'snapshot-delete', 'snap-2026-12-02-9f31'),
  h('2026-12-01T11:05:00', 'profile-switch', 'desktop → work'),
  h('2026-11-30T14:20:00', 'export', 'bundle-2026-12-01.zip'),
  h('2026-11-30T09:00:00', 'snapshot-prune', '按保留策略删除 4 份'),
  h('2026-11-23T10:15:00', 'profile-import', 'work · 从另一台机器导入'),
  h('2026-11-22T10:40:00', 'backup-manual', 'dsh-config-manager-2026-11-22-1040.zip'),
  h('2026-11-16T15:30:00', 'recovery', '外部写入失败后进入 SAFE MODE，已解除'),
]

const homeApi: any = {
  status: () => Promise.resolve({ profile: 'desktop' }),
  snapshots: () => Promise.resolve(homeSnapshots),
  listBackupFiles: () => Promise.resolve(homeBackupFiles),
  backupSchedule: () => Promise.resolve(homeSchedule),
  runBackupNow: () => Promise.resolve({ run: { ok: true }, schedule: homeSchedule }),
  exportPreview: () => Promise.resolve({ ok: true, sections: [], totalSections: 0, totalSizeBytes: 0, sectionsFailed: 0 }),
}
const homeSyncApi: any = {
  status: () => Promise.resolve(homeSyncStatus),
}
const homeHistoryApi: any = {
  list: () => Promise.resolve({
    ok: true,
    entries: homeHistory,
    stats: { total: homeHistory.length, byKind: {}, byResult: {} },
    corrupted: [],
  }),
}

/* =========================================================================
 * picker（HP-04 tree 态）
 * 稿：工具条 搜索 + 全选 + 全不选 + 「已选 308/314」；
 *     树 8 组 14 行（分组 → 分区 名 + 已选 x/y + 体积），插件行下 6 个插件；
 *     页脚「将导出 11 个分区 · 308 个条目 · 约 46.7 MB」+ 完成。
 * 稿自身数字不自洽：逐行合计 284/290，工具条写 308/314（差 24）。夹具按**可见行**建，
 * 工具条/页脚由组件现算 → 会显示 284/290，这一处是「稿内部矛盾」不是实现差（见报告）。
 * ========================================================================= */
const unit = (id: string, label: string, sizeBytes: number, detail?: string): any => ({
  id, label, sizeBytes, ...(detail === undefined ? {} : { detail }),
})
const filler = (prefix: string, n: number, each: number): any[] => (
  Array.from({ length: n }, (_, i) => unit(`${prefix}:u${String(i + 1).padStart(2, '0')}`, `${prefix} ${String(i + 1)}`, each))
)
const section = (id: string, count: number, sizeBytes: number, group: string, units: any[], extra: any = {}): any => ({
  section: id, count, sizeBytes, units, unitsUnread: false, group, ...extra,
})

/* 6 个插件（稿列了 6 行，每行「已选 1/1」） */
const pickerPlugins = [
  '@changfenhuang/dsh-genui',
  '@deepseek-ai/dsh-experimental-cua-driver',
  '@linx666/dsh-client-ui-skill-explorer',
  '@t-ai1/archy-dsh',
  'ds-bot',
  'dsh-better-sidebar',
].map((name) => unit(`plugin:${name}`, name, 0))

const pickerNodes: any[] = [
  section('settings', 30, Math.round(13.5 * KB), 'general', filler('settings', 30, 460)),
  section('providers', 2, Math.round(3.2 * KB), 'ai', filler('providers', 2, 1638)),
  section('plugins', pickerPlugins.length, Math.round(2.2 * MB), 'extensions', pickerPlugins),
  section('mcp', 6, Math.round(9 * KB), 'mcp', filler('mcp', 6, 1536)),
  section('prompts', 74, Math.round(320 * KB), 'customization', filler('prompts', 74, 4428)),
  section('skills', 118, Math.round(3.4 * MB), 'customization', filler('skills', 118, 30213)),
  section('agentPresets', 9, Math.round(22 * KB), 'customization', filler('agentPresets', 9, 2503)),
  section('agentInstructions', 3, Math.round(6 * KB), 'customization', filler('agentInstructions', 3, 2048)),
  section('workspaces', 3, Math.round(24 * KB), 'workspace', filler('workspaces', 3, 8192)),
  section('ui', 12, Math.round(8 * KB), 'ui', filler('ui', 12, 682)),
  section('credentialsStatus', 4, Math.round(2 * KB), 'optional', filler('credentialsStatus', 4, 512)),
  section('secrets', 1, 0, 'optional', filler('secrets', 1, 0)),
  section('pluginData', 2, 0, 'optional', filler('pluginData', 2, 0)),
  section('attachments', 3, 0, 'optional', filler('attachments', 3, 0)),
]
const pickerValue: any = {
  sections: ['settings', 'providers', 'plugins', 'mcp', 'prompts', 'skills', 'agentPresets', 'agentInstructions', 'workspaces', 'ui', 'credentialsStatus'],
  excluded: [],
}

/* =========================================================================
 * schedule（HP-02 sections 态）
 * 稿：弹窗「选择定时备份分区」520×740；三组（默认推荐 9/9 · 跨平台注意 0/2 · 仅本机 0/6）
 *     17 行；插件数据·按区域一行 + 会话附件开关 + 最近会话上限 + 恢复默认/全选/取消/确定。
 * ========================================================================= */
const schedulePreview: any = () => Promise.resolve({
  ok: true,
  sections: [{
    section: 'pluginData',
    count: 12,
    sizeBytes: 12 * KB,
    items: Array.from({ length: 12 }, (_, i) => unit(`pluginData:region-${String(i + 1)}`, `区域 ${String(i + 1)}`, KB)),
  }],
  totalSections: 1,
  totalSizeBytes: 12 * KB,
  sectionsFailed: 0,
})

/* ---------- 三屏组件 ---------- */

function HomeScreen({ t, uiT }: { t: any, uiT: UiT }) {
  return (
    <HomePanel
      api={homeApi}
      syncApi={homeSyncApi}
      historyApi={homeHistoryApi}
      t={t}
      syncT={t}
      uiT={uiT}
      /* 稿工具条有 3 颗次按钮（导出 ZIP / 导入 / 从其它 agent 导入）；
         最后那颗只在传了 openForeignImport 时渲染 —— 不传夹具就少一颗（会被误记成结构差）。 */
      openForeignImport={() => {}}
    />
  )
}

function PickerScreen({ t, uiT }: { t: any, uiT: UiT }) {
  /* Modal 走 Radix Portal 挂到 #dsh-config-manager-root（不是 #root），
     而 style-diff 用「#root 有子节点」判断渲染完成 —— 这里留一个 0 高的标记节点。 */
  return (
    <>
      <div data-harness-marker="" style={{ width: 0, height: 0 }} />
      <Modal open onClose={() => {}} title={t('picker.title')} wide>
        <Modal.Header title={t('picker.title')} onClose={() => {}} closeLabel={t('common.close')} />
        <Modal.Body scroll>
          <ContentPicker
            nodes={pickerNodes}
            value={pickerValue}
            onChange={() => {}}
            t={t}
            sectionLabel={sectionLabeler(t)}
            mode="export"
            onRequestUnits={() => {}}
          />
        </Modal.Body>
        <Modal.Footer>
          <button type="button" className="sy-btn" onClick={() => {}}>{t('common.close')}</button>
        </Modal.Footer>
      </Modal>
    </>
  )
}

function ScheduleScreen({ t }: { t: any }) {
  const scheduleApi: any = { exportPreview: schedulePreview }
  return (
    <BackupSectionsPicker
      api={scheduleApi}
      t={t}
      sections={undefined}
      sessionsLimit={undefined}
      includeItems={undefined}
      onApply={() => {}}
      onCancel={() => {}}
    />
  )
}

const SCREENS: Record<string, (props: { t: any, uiT: UiT }) => JSX.Element> = {
  home: HomeScreen,
  picker: PickerScreen,
  schedule: ScheduleScreen,
}

export const HOME_PAGE_SCREENS = Object.keys(SCREENS)

/** 渲染一屏 home-page 夹具；返回 false 表示不归本模块管。 */
export function renderHomePageScreen(screen: string, root: HTMLElement, t: any, uiT: UiT): boolean {
  const Screen = SCREENS[screen]
  if (Screen === undefined) return false
  freezeHomeClock()
  const r: Root = createRoot(root)
  r.render(<Screen t={t} uiT={uiT} />)
  return true
}
