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
import { TaskShell } from '../../../../../src/client/task/TaskShell.tsx'
import { zh as syncZh } from '../../../../../src/client/sync/i18n/sync-locales.ts'
import { makeUiT } from '../../../../../src/ui/i18n/i18n.ts'
import { runStore } from '../../../../../src/client/run-store.ts'
import type { SyncStatusResponse } from '../../../../../src/client/sync/api/sync-api.ts'

/** UiT 字典（`sync.pushLabel` / `sync.pulling` 这些键在**它**里面，不在 sync 命名空间）。 */
const uiT = makeUiT('zh')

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

/**
 * 稿「概览」卡的分区清单：12 个可移植分区，全部默认勾选。
 *
 * 字段名照 `SyncSectionInfo`（`id / displayName / portability / defaultIncluded`）——
 * 写成 `portable: true` 会让 `recommendedSyncSections()`（筛 `portability === 'portable' && defaultIncluded`）
 * 返回空数组，卡上就显示「已勾选 0 / 12」（实测一次，**不是实现缺陷，是夹具字段错**）。
 */
const sectionInfos = SECTIONS.map((id) => ({
  id,
  displayName: id,
  portability: 'portable' as const,
  defaultIncluded: true,
  riskTier: 'low' as const,
  sizeBytes: 4096,
  entryCount: 12,
}))

/** 稿：Git 私有仓库 · 12 个文件等待推送 · config/cordis.patch.yml（修改）· sessions/2026-12-03-1532.jsonl（新增） */
const statusBase: SyncStatusResponse = {
  ok: true,
  configured: true,
  repoUrl: 'https://github.com/you/dsh-config.git',
  subdir: '',
  credentialConfigured: true,
  credentialWritable: true,
  lastSyncAt: '2026-12-03T21:30:00',
  // 稿 sync-main 主态：「1 个文件有冲突，需要你选保留哪一边」——提示条依赖这条事实，
  // 缺了整块就少 44px，下面所有区块跟着上移（实测这是像素差的主要来源之一）。
  pendingMerge: { sections: ['settings'], since: '2026-12-03T21:30:00' },
  sectionCount: 12,
  lastSyncChannel: 'git',
  transport: { type: 'git', ref: 'git' },
  lastTransport: { type: 'git', ref: 'git' },
  syncSections: sectionInfos as any,
  syncSelection: { mode: 'advanced', sections: SECTIONS, sessionsLimit: 20 } as any,
  syncSelectionByChannel: {
    git: { mode: 'advanced', sections: SECTIONS, sessionsLimit: 20 },
    webdav: { mode: 'advanced', sections: SECTIONS, sessionsLimit: 20 },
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

/**
 * `sync-restore-objects` 用：稿 `files` 档的对象清单（3 组 9 个对象，对应稿的「恢复 9 个对象」）。
 *
 * 为什么需要这一屏：稿的 `pick` 档是**页内区块**（快照列表），`files` 档才是**弹窗 + 对象清单**。
 * 而 `SyncRestoreDialog` 的真实流程是 pick ▸ **objects** ▸ confirm ▸ running ▸ result——
 * 原来夹具只停在 pick（快照列表），拿去和稿的 `files` 比，内容与容器各对一半，永远不可比。
 * 这一屏把流程推进到 `objects`，才和稿的 `files` 档同容器同内容。
 */
const snapshotObjectsData = {
  snapshotId: 's1',
  createdAt: '2026-12-03T21:30:00',
  objects: [
    { path: 'config/settings.yaml', hash: 'sha256:a1', size: 1_204 },
    { path: 'config/secrets.json', hash: 'sha256:a2', size: 812 },
    { path: 'config/cordis.patch.yml', hash: 'sha256:a3', size: 640 },
    { path: 'skills/changelog-writing/SKILL.md', hash: 'sha256:b1', size: 3_120 },
    { path: 'skills/ponytail/SKILL.md', hash: 'sha256:b2', size: 2_880 },
    { path: 'skills/ui-design/SKILL.md', hash: 'sha256:b3', size: 4_016 },
    { path: 'skills/office/SKILL.md', hash: 'sha256:b4', size: 3_744 },
    { path: 'sessions/2026-12-03-1532.jsonl', hash: 'sha256:c1', size: 64_512 },
    { path: 'sessions/2026-12-02-0901.jsonl', hash: 'sha256:c2', size: 32_768 },
  ],
  nonObjectSections: [],
  skipped: { redacted: 0, excluded: 0, other: 0 },
}

/** 未在夹具里显式实现的方法：返回 null 而不是抛错 —— 夹具只比静态样式，不驱动交互。 */function lazyApi(overrides: Record<string, unknown>): any {
  return new Proxy(overrides, {
    get: (target, prop: string) => {
      if (prop in target) return (target as any)[prop]
      /* `SyncApi.t` 是**翻译器**（不是方法），且类型是 **UiT**（`ui/i18n` 的字典）——
         喂 sync 命名空间的字典会让 `computeSyncButtons` 的 `t('sync.pushLabel')` 渲染成键名
         （实测一次：界面上直接显示 "sync.pushLabel"）。 */
      if (prop === 't' || prop === 'ts' || prop === 'uiT') return uiT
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
  snapshotObjects: () => Promise.resolve({ available: true, data: snapshotObjectsData }),
  autosyncStatusAll: () => Promise.resolve(statusBase.autosyncByChannel),
  /* `useSyncDiff` 判的是 `result.stage === 'answer'`（不是 'ready'）+ `result.answer`（SyncV2Result）。
     给 `'ready'` 会落进 shape-mismatch，报「HTTP undefined」——实测一次，别再踩。 */
  previewDiff: () => {
    const r = { stage: 'answer', answer: { available: true, data: diffView } }
    ;(globalThis as any).__diffProbe = r
    return Promise.resolve(r)
  },
  syncHistory: () => Promise.resolve({ entries: [] }),
  /* `SyncLogList` 调的是 **`api.history()`**（见 `sync/views/SyncLogList.tsx:82`），
     而夹具这里写的是 `syncHistory` —— 名字对不上 ⇒ `lazyApi` 对未实现方法返回 **null** ⇒
     `data.entries` 抛 `Cannot read properties of null (reading 'entries')` ⇒
     U1 组（main / banners / channel-menu / workdir / v2-tasks）全部渲染出一条
     「操作失败 Cannot read properties…」的**假错误条**，那 56px 是「画错的墨」。
     ⇒ 补齐端口名，假错误条消失（2026-12-10，`console-probe.mjs` 定位）。 */
  history: () => Promise.resolve({ entries: [] }),
  /* `SyncRepositoryPicker` 打开时会调 `api.githubListRepositories()` 拉「我的仓库」。
     夹具此前没实现这一条 ⇒ `lazyApi` 对未实现方法返回 **null** ⇒ `res.repos` 抛
     「Cannot read properties of null (reading 'repos')」，弹窗正文直接渲染成红字错误态
     （`sync-channel-config` 稳定帧 16.51pp 的弹窗内残差里就含这块）。
     形状照 `GithubRepositoriesResponse`（`GithubRepositorySummary` 八个字段，见 api/sync-api.ts:962）；
     两条私有 + 一条公开（公开的会被 `repoPickerRepos` 过滤掉，顺带验过滤逻辑）。 */
  githubListRepositories: () => Promise.resolve({
    ok: true,
    repos: [
      {
        fullName: 'you/dsh-config',
        htmlUrl: 'https://github.com/you/dsh-config',
        cloneUrl: 'https://github.com/you/dsh-config.git',
        defaultBranch: 'main',
        private: true,
        fork: false,
        pushedAt: '2026-12-07T21:30:00',
        updatedAt: '2026-12-07T21:30:00',
      },
      {
        fullName: 'you/dsh-backup',
        htmlUrl: 'https://github.com/you/dsh-backup',
        cloneUrl: 'https://github.com/you/dsh-backup.git',
        defaultBranch: 'main',
        private: true,
        fork: false,
        pushedAt: '2026-12-05T10:12:00',
        updatedAt: '2026-12-05T10:12:00',
      },
      {
        fullName: 'you/public-notes',
        htmlUrl: 'https://github.com/you/public-notes',
        cloneUrl: 'https://github.com/you/public-notes.git',
        defaultBranch: 'main',
        private: false,
        fork: false,
        pushedAt: '2026-12-06T08:00:00',
        updatedAt: '2026-12-06T08:00:00',
      },
    ],
  }),
})

/* ---------------- 单元 ---------------- */

function MainBody() {
  return <SyncPanel api={syncApi} t={syncT} cmT={cmT} />
}

/** 主字典翻译器（分区显示名用）；由 entry 传入，避免本文件再引一份字典。 */
let cmT: any = (k: string) => k

/** U3：一键同步任务面板（稿 sync-confirm / sync-conflict 的宿主）。 */
/**
 * 任务面板 = `TaskShell` 外壳 + `SyncMergeTask`，**照 `ConfigManagerSection.tsx:622-638` 的真实装配抄**：
 * 那边是 `activeTask.kind === 'sync-merge'` 时把 `SyncMergeTask` 塞进 `TaskShell`（标题 + ← 返回 + `.taskBody`）。
 *
 * 为什么必须带外壳：稿的 `sync-confirm` / `sync-conflict` 画的是**带页头的一整屏**（`.sy-head` /
 * `.sy-title` / `.sy-meta`），对应物就是 `TaskShell` 的 `.taskHead` / `.taskTitle`。
 * 早前只渲染 `SyncMergeTask` 本体 ⇒ 页头三件套恒为 0 命中，被记成「实现缺 3 个元素」，那是夹具少装配，不是实现差。
 */
function TaskBody() {
  return (
    <TaskShell
      title={cmT('task.title.sync-merge')}
      backLabel={cmT('task.back', { page: cmT('nav.sync') })}
      onBack={() => {}}
      resetKey="sync-merge"
    >
      <SyncMergeTask api={syncApi} t={syncT} cmT={cmT} onClose={() => {}} />
    </TaskShell>
  )
}

/**
 * 任务面板的会话（`SyncMergeTask` 只从 `runStore.sync.confirmSession` 读，props 里没有）。
 *
 * 照稿 `sync-confirm` 反推：9 项 = 配置 4（含 1 条冲突）+ 插件 3 + 会话 2，主按钮「执行导入 9 项」。
 * `SyncConfirmItem` 的字段名照 `api/sync-api.ts`（`itemId / adapter / kind / description / severity /
 * defaultAdopt / adopt`）—— 少了 `adopt` 会让勾选态全空。
 */
const confirmItems = [
  /* 冲突项必须带 `conflict` 字段：`SyncConflictDetail` 是**内联**渲染的（`SyncConfirmView:406`），
     不折叠、不需要点击 —— 稿的「看三方」按钮实现**故意没有**（入口通向恒空视图，见该文件头注释），
     所以 sync-conflict 屏不能靠点按钮，只能靠这条数据。 */
  {
    itemId: 'c1', adapter: 'settings', kind: 'Conflict', description: 'config/settings.json',
    severity: 'warning', defaultAdopt: false, adopt: false, detail: '本机与远端都改过同一处',
    conflict: {
      path: 'config/settings.json',
      kind: 'key',
      /* 稿的 `.sy-code` 是**四行 JSON**（`{ / "theme" / "fontSize" / "codeFontSize" / }`，实测 116px 高），
         而这里原来喂单行字符串 ⇒ 实现侧 pre 只有 19px，卡片/行怎么对齐都差 97px/侧。
         这种「夹具喂的文本形状与稿不同」会伪装成结构差，先修数据再谈结构。 */
      local: JSON.stringify({ theme: 'dark', fontSize: 14, codeFontSize: 11 }, null, 2),
      remote: JSON.stringify({ theme: 'light', fontSize: 15, codeFontSize: 11 }, null, 2),
      ancestor: JSON.stringify({ theme: 'dark', fontSize: 13, codeFontSize: 11 }, null, 2),
      diff: '- "theme": "light"\n+ "theme": "dark"',
    },
  },
  { itemId: 'c2', adapter: 'ui', kind: 'Update', description: 'config/ui.json', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c3', adapter: 'settings', kind: 'Update', description: 'config/cordis.patch.yml', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c4', adapter: 'plugins', kind: 'Update', description: 'plugins/plugins.json', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c5', adapter: 'plugins', kind: 'Create', description: 'plugins/wallpaper-engine/theme.json', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c6', adapter: 'plugins', kind: 'Update', description: 'plugins/better-sidebar/config.json', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c7', adapter: 'plugins', kind: 'Create', description: 'plugins/plugins.json.bak', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c8', adapter: 'sessions', kind: 'Create', description: 'sessions/2026-12-03-1532.jsonl', severity: 'info', defaultAdopt: true, adopt: true },
  { itemId: 'c9', adapter: 'sessions', kind: 'Create', description: 'sessions/2026-12-02-0905.jsonl', severity: 'info', defaultAdopt: true, adopt: true },
] as any[]

/** 把手写形状放宽成组件要的类型：夹具不做类型校验，字段名对即可（rolldown 不跑 tsc）。 */
const confirmSession: any = {
  ok: true,
  syncSessionId: 'fixture-session-1',
  items: confirmItems,
  needsReview: 1,
  compatibility: { level: 'ok', reasons: [] },
  report: null,
}

/**
 * `sync-push-preview` 的预览载荷：稿说「将推送 12 个分区、34 个文件」+ 三行分区（配置/插件/会话）。
 *
 * 为什么必须注入：`pushPreview.open` 是 `runStore` 的切片（`SyncPanel` 从 store 读，props 里没有），
 * 而弹窗要等 `api.pushPreview()` 回来的那一刻才置 true —— 夹具不注入就只剩主面板，
 * 实测 `[data-cm-dialog]` 计数为 0、整屏 0 条「改」（假通过）。
 *
 * 数字口径：`count` 是分区内条目数，稿的 3/5/4 照抄；`remoteSnapshotCount: 1` 让
 * 「远端已有一份更新的快照」那条 warn 带出现（`latestSnapshot` 来自 `snapshotsList` mock 的第一条）。
 */
const pushPreview: any = {
  ok: true,
  sections: [
    { section: 'settings', count: 3, changed: true, sizeBytes: 1_536 },
    { section: 'plugins', count: 5, changed: true, sizeBytes: 20_480 },
    { section: 'sessions', count: 4, changed: true, sizeBytes: 81_920 },
  ],
  remoteSnapshotCount: 1,
  /* 喂 `encrypted: true`：稿这屏画的是**一条 warn 提示带**，而实现只有 `encrypted` / `credentialsIncluded`
     才会渲染 `[data-kind="warn"]` 的 Banner。不喂就只剩 info 带 ⇒ 稿的 warn 带去比 info 带，
     比出来的 34 条全是 kind 错配（工兵 2026-12-09 判定）。
     注意：这只是让**同一种带子**能对上；稿那条的文字（远端有更新的快照）在实现里其实是 `.hint` 一行，
     属信息块划分差异，不是靠喂数据能消的（见 night-state-pairs.md 与本轮报告）。 */
  encrypted: true,
  credentialsIncluded: false,
}

/**
 * 按**按钮文案**替用户点一下（与 `env-cleanup` 同一先例：只重放交互，不碰生产 CSS）。
 *
 * 为什么必须点：`settingsOpen` / `channelOpen` / `diffOpen` / `restoreOpen` 都是 `SyncPanel` 的
 * `useState` 局部状态（不从 store 读），`runStore.patch` 打不开 —— 只有 `pushPreview.open` 在 store 里。
 * 点完之后底页仍在（README 陷阱 3：整屏比不能把底页算成缺失）。
 */
function clickByText(text: string, attempt = 0, onDone?: () => void): void {
  /* 菜单项不是 `<button>` —— `MoreMenu` 用 `role="menuitem"` 的 div（实测一次：
     只查 button 时菜单打开了却点不到项）。 */
  const nodes = [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')]
  const hit = nodes.find((b) => (b.textContent ?? '').trim().includes(text))
  if (hit !== undefined) { hit.click(); onDone?.(); return }
  if (attempt < 24) setTimeout(() => { clickByText(text, attempt + 1, onDone) }, 120)
}

/** 弹窗屏：按顺序点开的**文案链**（每步等上一步的 DOM 出现）。 */
const DIALOG_TRIGGER: Record<string, string[]> = {
  'sync-diff': ['先看差异'],
  'sync-restore': ['回到某一版'],
  'sync-settings': ['设置'],
  /* `sync-autosync` 不在这里：它的第二级是**分段控件的页签**，文案与主区按钮同名（都是「设置」），
     `clickByText` 会先命中弹窗外那个主区按钮 ⇒ 必须按 `[class*="segItem"]` 定位。见 `openAutosyncTab`。 */
}

/**
 * `sync-autosync`：主区「设置」打开弹窗 → 点第二个分段页签（文案 `mode.tabAutosyncSecurity` =「设置」）。
 *
 * 为什么不走 `clickChain`：两级要点的是同一个词，`clickByText` 按文档序取第一个 `button`，
 * 弹窗打开后第一个含「设置」的仍是**遮罩后面**的主区按钮，点它等于没点（实测停在「同步内容」页签）。
 */
function openAutosyncTab(): void {
  clickByText('设置', 0, () => {
    setTimeout(() => {
      const segs = [...document.querySelectorAll<HTMLElement>('[class*="segItem"]')]
      const target = segs.find((s) => (s.textContent ?? '').trim() === '设置')
      target?.click()
    }, 120)
  })
}

/**
 * `sync-channel-config` 的入口在卡头 `⋯` 菜单里：**图标按钮无文本**，只能按 svg 类名定位，
 * 再点菜单第一项「配置」（`channel.open`）。两步之间要等菜单挂进 DOM。
 */
function clickChannelConfig(): void {
  const trigger = document.querySelector('svg.lucide-ellipsis')?.closest('button')
  if (trigger === null || trigger === undefined) { setTimeout(clickChannelConfig, 120); return }
  trigger.click()
  setTimeout(() => { clickByText('配置') }, 350)
}

function clickChain(steps: string[], index = 0): void {
  if (index >= steps.length) return
  /* 每级之间留 300ms：点完第一级后 React 要下一帧才把第二级的按钮挂进 DOM，
     立刻找会 24 次全部落空（实测一次）。 */
  clickByText(steps[index]!, 0, () => { setTimeout(() => { clickChain(steps, index + 1) }, 300) })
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
    /* 回滚推进到 objects 步：稿 `files` 档（弹窗 + 对象清单）的可比对像 */
    'sync-restore-objects',
  ])
  if (!KNOWN.has(screen)) return false

  const r: Root = createRoot(root)
  if (screen === 'sync-confirm' || screen === 'sync-conflict') {
    /* 任务面板只认 runStore 里的会话（props 里没有），必须渲染前注入。
       `patch` 的键与 `runStore` 的切片同名 —— env 夹具的 `profiles: { subView }` 是同一手法。 */
    runStore.patch({ sync: { confirmSession, confirmDecisions: null } })
    r.render(<TaskBody />)
    /* 稿的冲突屏默认态是「冲突详情」：点开冲突项上的「看三方」。 */
    if (screen === 'sync-conflict') setTimeout(() => { clickByText('看三方') }, 300)
    return true
  }
  /* `sync-restore-objects`：把回滚弹窗从「快照列表」推进到「对象清单」那一步。
     两级点击：页上「回到某一版」开弹窗（`restoreOpen`），弹窗每行「回到这一版」触发 pickSnapshot。
     两者文案不同（某 / 某），`clickByText` 用 includes 匹配不会串。
     **必须在首帧就点**：`compare_design` 抓图早于任何 1s 级的 setTimeout（实测 1100ms 那版抓到的还是快照列表）。 */
  if (screen === 'sync-restore-objects') {
    r.render(<MainBody />)
    setTimeout(() => { clickByText('回到某一版') }, 30)
    setTimeout(() => { clickByText('回到这一版') }, 180)
    return true
  }
  /* 预览弹窗只在 `pushPreview.open` 为真时渲染。**它在 `sync` 切片内部**（`initFromStore` 读的是
     `getSnapshot().sync.pushPreview`），写成顶层键 patch 等于没写 —— 实测过一版，弹窗仍不出现。 */
  if (screen === 'sync-push-preview') runStore.patch({ sync: { pushPreview: { preview: pushPreview, open: true } } })
  r.render(<MainBody />)
  const chain = DIALOG_TRIGGER[screen]
  if (chain !== undefined) setTimeout(() => { clickChain(chain) }, 260)
  if (screen === 'sync-channel-config') setTimeout(clickChannelConfig, 260)
  if (screen === 'sync-autosync') setTimeout(openAutosyncTab, 40)
  return true
}
