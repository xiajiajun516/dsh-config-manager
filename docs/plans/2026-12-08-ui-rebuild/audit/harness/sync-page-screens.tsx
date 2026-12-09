/**
 * 同步页空间夹具（`sync-page`，13 屏）。
 *
 * 单独成文件：`entry.tsx` 是**三方共享**文件（首页 / 环境 / 同步夹具都在改），
 * 这里只暴露一个 `renderSyncPageScreen`，entry 里只多一行转发 —— 与 `home-page-screens.tsx` 同一做法。
 *
 * ## 13 屏 ≠ 13 个渲染单元（盘点结论见 `restore-class-map.md` 的 sync 段）
 *
 * | 单元 | 组件 | 覆盖屏 |
 * | --- | --- | --- |
 * | U1 主栈 | `SyncPanel`（页头 + 通道卡 + 日志 + 4 个弹窗宿主 + v2 段） | sync-main / sync-banners / sync-channel-menu / sync-workdir / sync-v2-tasks |
 * | U2 设置弹窗 | `SyncPanel` + `SyncSettingsDialog` | sync-settings / sync-autosync / sync-channel-config |
 * | U3 任务面板 | `SyncMergeTask`（含 SyncConfirmView / SyncConflictDetail） | sync-confirm / sync-conflict |
 * | U4 差异弹窗 | `SyncPanel` + `SyncDiffDialog` | sync-diff |
 * | U5 恢复弹窗 | `SyncPanel` + `SyncRestoreDialog` | sync-restore |
 * | U6 推送预览 | `SyncPanel` + `SyncPushDialogs` | sync-push-preview |
 *
 * 数据照 `.tmp/design/sync-page/*.html` 逐条抄（`data-for` 的 8 种状态见各屏注释）。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { SyncPanel } from '../../../../../src/client/sync/views/SyncPanel.tsx'
import { SyncMergeTask } from '../../../../../src/client/sync/views/SyncMergeTask.tsx'
import { zh as syncZh } from '../../../../../src/client/sync/i18n/sync-locales.ts'
import type { SyncStatusResponse } from '../../../../../src/client/sync/api/sync-api.ts'

/** sync 命名空间翻译器（与 `SyncPanel` 的 `t` 形参同形）。 */
function makeSyncT(dict: Record<string, unknown>) {
  return (key: string, params?: Record<string, string | number>): string => {
    const tpl = (dict as any)[key] ?? key
    if (params === undefined) return String(tpl)
    return String(tpl).replace(/\{(\w+)\}/g, (m, k: string) => (params[k] !== undefined ? String(params[k]) : m))
  }
}

const syncT = makeSyncT(syncZh) as any

/* ---------------- 数据：照稿 ---------------- */

/** 稿 sync-main「概览」卡：12 个待推 · 已是最新（另一态）· 正在同步 · 上次失败 · 1 项需要处理。 */
const SECTIONS = [
  'settings', 'ui', 'providers', 'plugins', 'prompts', 'skills', 'mcp', 'workspaces',
  'sessions', 'attachments', 'extras', 'pluginData',
]

const sectionInfos = SECTIONS.map((id) => ({ id, label: id, portable: true, sizeBytes: 4096, entryCount: 12 }))

/** 稿：Git 私有仓库 · 12 个文件等待推送 · config/cordis.patch.yml（修改）· sessions/2026-12-03-1532.jsonl（新增） */
const statusBase: SyncStatusResponse = {
  ok: true,
  configured: true,
  repoUrl: 'https://github.com/you/dsh-config.git',
  subdir: '',
  credentialConfigured: true,
  credentialWritable: true,
  lastSyncAt: '2026-12-03T21:30:00',
  sectionCount: 12,
  lastSyncChannel: 'git',
  transport: { type: 'git', ref: 'git' },
  lastTransport: { type: 'git', ref: 'git' },
  syncSections: sectionInfos as any,
  syncSelection: { sections: SECTIONS, sessionsLimit: 20 } as any,
  syncSelectionByChannel: {
    git: { sections: SECTIONS, sessionsLimit: 20 },
    webdav: { sections: SECTIONS, sessionsLimit: 20 },
  } as any,
  syncCredentialsByChannel: {
    git: { passwordConfigured: false },
    webdav: { passwordConfigured: false },
  } as any,
  /* 稿：自动同步「每 30 分钟 · 上次 2 小时前 · 成功」 */
  autosync: {
    enabled: true,
    intervalMinutes: 30,
    lastRunAt: '2026-12-03T19:30:00',
    lastResult: 'success',
    nextRunAt: '2026-12-03T22:00:00',
  } as any,
  autosyncByChannel: {
    git: { enabled: true, intervalMinutes: 30, lastRunAt: '2026-12-03T19:30:00', lastResult: 'success' },
    webdav: { enabled: false, intervalMinutes: 30 },
  } as any,
  /* 稿：工作副本 D:\DSH\sync\dsh-config · origin 已跟随 · 无未推提交。
     字段名照 `SyncWorkDirFacts`（`path / exists / origin / pushUrl / match / ahead / dirty`）——
     写成 `originUrl` 之类会让 `formatSyncUrlPreview(facts.origin)` 在 undefined 上崩（实测一次）。 */
  workDir: {
    facts: {
      path: 'D:\\DSH\\sync\\dsh-config',
      exists: true,
      origin: 'https://github.com/you/dsh-config.git',
      pushUrl: null,
      match: true,
      ahead: 0,
      dirty: false,
      branch: 'main',
      subdir: '',
    } as any,
  },
}

/** 稿的快照选择三行：最新 12-03 21:30 · 12 个分区 / 12-03 14:20 · 这台 Mac mini / 12-02 09:05 · 11 个分区 · 工作台式机 */
const snapshotsList = {
  snapshots: [
    { id: 's1', createdAt: '2026-12-03T21:30:00', sectionCount: 12, deviceName: 'MacBook Pro', platform: 'desktop', dshVersion: '0.14.2' },
    { id: 's2', createdAt: '2026-12-03T14:20:00', sectionCount: 12, deviceName: 'Mac mini', platform: 'desktop', dshVersion: '0.14.2' },
    { id: 's3', createdAt: '2026-12-02T09:05:00', sectionCount: 11, deviceName: '工作台式机', platform: 'desktop', dshVersion: '0.14.1' },
  ],
  currentSnapshotId: 's1',
  unreadable: null,
}

/** 未在夹具里显式实现的方法：返回 null 而不是抛错 —— 夹具只比静态样式，不驱动交互。 */
function lazyApi(overrides: Record<string, unknown>): any {
  return new Proxy(overrides, {
    get: (target, prop: string) => {
      if (prop in target) return (target as any)[prop]
      /* `SyncApi.t` 是**翻译器**（不是方法）：Proxy 一律给 `() => Promise` 会让组件里
         `api.t(key)` 变成「调用返回的 Promise」→ `t is not a function`（实测一次）。 */
      if (prop === 't' || prop === 'ts' || prop === 'uiT') return syncT
      return () => Promise.resolve(null)
    },
  })
}

/** 稿主屏「概览」四格：本地待推 12 / 远端待拉 0 / 冲突 1 / 失败 1（共 14）。
    `SyncPageTop` 的四格**只在 diff 取到 `ready` 时**才出（`syncOverviewOf`，缺省是 loading）——
    不接这一条，主屏永远停在「加载中…」，四格全缺，style-diff 会把结构差算成样式差。 */
const diffView = {
  total: 14,
  byClass: { 'local-only': 12, 'remote-only': 0, conflict: 1, unknown: 1, 'both-changed': 0, deleted: 0 },
  entries: [
    { path: 'config/cordis.patch.yml', class: 'local-only', detail: '修改' },
    { path: 'sessions/2026-12-03-1532.jsonl', class: 'local-only', detail: '新增' },
  ],
}

const syncApi = lazyApi({
  status: () => Promise.resolve(statusBase),
  snapshotsList: () => Promise.resolve(snapshotsList),
  autosyncStatusAll: () => Promise.resolve(statusBase.autosyncByChannel),
  /* `useSyncDiff` 判的是 `result.stage === 'answer'`（不是 'ready'）+ `result.answer`（SyncV2Result）。
     给 `'ready'` 会落进 shape-mismatch，报「HTTP undefined」——实测一次，别再踩。 */
  previewDiff: () => {
    const r = { stage: 'answer', answer: { available: true, data: diffView } }
    ;(globalThis as any).__diffProbe = r
    return Promise.resolve(r)
  },
  syncHistory: () => Promise.resolve({ entries: [] }),
})

/* ---------------- 单元 ---------------- */

function MainBody() {
  return <SyncPanel api={syncApi} t={syncT} cmT={cmT} />
}

/** 主字典翻译器（分区显示名用）；由 entry 传入，避免本文件再引一份字典。 */
let cmT: any = (k: string) => k

/** U3：一键同步任务面板（稿 sync-confirm / sync-conflict 的宿主）。 */
function TaskBody() {
  return <SyncMergeTask api={syncApi} t={syncT} cmT={cmT} onClose={() => {}} />
}

/**
 * 同步空间入口。返回 true 表示本屏归本空间处理。
 * 只追加，不改 entry.tsx 里已有的分支。
 */
export function renderSyncPageScreen(screen: string, root: HTMLElement, t: any, _uiT?: any): boolean {
  cmT = t
  const KNOWN = new Set([
    'sync-main', 'sync-banners', 'sync-channel-menu', 'sync-workdir', 'sync-v2-tasks',
    'sync-settings', 'sync-autosync', 'sync-channel-config',
    'sync-confirm', 'sync-conflict',
    'sync-diff', 'sync-restore', 'sync-push-preview',
  ])
  if (!KNOWN.has(screen)) return false

  const r: Root = createRoot(root)
  if (screen === 'sync-confirm' || screen === 'sync-conflict') {
    r.render(<TaskBody />)
    return true
  }
  r.render(<MainBody />)
  return true
}
