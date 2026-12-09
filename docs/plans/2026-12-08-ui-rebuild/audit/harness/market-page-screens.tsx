/**
 * market-chat 空间夹具。
 *
 * 单独成文件（同 `home-page-screens.tsx` / `sync-page-screens.tsx` / `three-pages-screens.tsx`）：
 * `entry.tsx` 是多人共享，只在它里面加一行转发，冲突面最小。
 *
 * ## 本批覆盖（4 屏）
 * | 屏 | 稿 | 组件 |
 * |---|---|---|
 * | `market-browse` | 配置市场 · 浏览（default 态） | `MarketPanel`（initialSubView='browse'） |
 * | `market-detail` | 条目详情 · 导入复核（preview 态） | `MarketImportReview` |
 * | `chat-entry` | 用户消息 · 回退入口（enabled 态） | `ChatEntryView` |
 * | `market-myconfigs` | 我的配置（list 态） | `MarketPanel`（initialSubView='myconfigs'） |
 *
 * ## 上一版这里错在哪（已修）
 * 上一版 `market-browse` 的条目用了 `badges: ['official', ...]` + `stars`，
 * 而真实类型 `MarketListItem` 是 **`cacheState: 'cached'|'fresh'|'none'` + `categories` + `sections`**。
 * 缺 `cacheState` ⇒ 列表被过滤成 0 条，页面上是「共 0 个条目 / 该市场暂无条目」——
 * 看起来像「实现没渲染」，其实是我喂错了形状。这一版按 `.tmp/design/market-chat/market-browse.html`
 * 的 5 个条目逐条反推。
 *
 * 时间基准：稿写「刚刚拉取」，用 **21:32**（与 home-page / three-pages 同一档）。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MarketPanel } from '../../../../../src/client/market/MarketPanel.tsx'
import { MarketImportReview } from '../../../../../src/client/market/MarketImportReview.tsx'
import { ChatEntryNodeView } from '../../../../../src/client/chat/ChatEntryView.tsx'
import { ConfirmDialog } from '../../../../../src/client/common/primitives/ConfirmDialog.tsx'
import { MyConfigsInstall } from '../../../../../src/client/market/MyConfigsInstall.tsx'
import { RollbackReviewDialog } from '../../../../../src/client/chat/RollbackReviewDialog.tsx'
import { zh as recoveryZh } from '../../../../../src/client/recovery/recovery-locales.ts'
import { zh as marketZh } from '../../../../../src/client/market/market-locales.ts'
import { zh as chatZh } from '../../../../../src/client/chat/chat-locales.ts'
import { makeUiT, type UiT } from '../../../../../src/ui/i18n/i18n.ts'
import { runStore } from '../../../../../src/client/run-store.ts'

const uiT = makeUiT('zh')

function makeT(dict: Record<string, unknown>) {
  return (key: string, params?: Record<string, string | number>): string => {
    const tpl = (dict as any)[key] ?? key
    if (params === undefined) return String(tpl)
    return String(tpl).replace(/\{(\w+)\}/g, (m: string, k: string) => (params[k] !== undefined ? String(params[k]) : m))
  }
}
const marketT: any = makeT(marketZh as unknown as Record<string, unknown>)
const chatT: any = makeT(chatZh as unknown as Record<string, unknown>)

const TP_BASELINE = new Date('2026-12-07T21:32:00').getTime()
function freezeClock(): void {
  const ParentDate: any = (globalThis as any).Date
  class FrozenDate extends ParentDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(TP_BASELINE)
      else super(...(args as []))
    }
    static now() { return TP_BASELINE }
  }
  ;(globalThis as any).Date = FrozenDate
}

/**
 * 未显式实现的方法一律返回 Promise.resolve(null)。
 * `t` / `ts` / `uiT` 必须给翻译器（`api.t` 的类型是 UiT，喂方法或喂字典都会让文案回落成键名）。
 */
function lazyApi(overrides: Record<string, unknown>): any {
  return new Proxy(overrides, {
    get: (target, prop: string) => {
      if (prop in target) return (target as any)[prop]
      if (prop === 't' || prop === 'ts' || prop === 'uiT') return uiT
      return () => Promise.resolve(null)
    },
  })
}

/* =========================================================================
 * market-browse（M-1 default 态）
 * 稿：工具条（浏览市场 / 我的配置）+ 市场仓库（拉取最新 / 浏览）
 *     + 筛选（搜索 + 全部类别 / 全部分区 / 全部来源 / 默认排序）+ 「共 42 个条目」+ 5 张条目卡。
 * ========================================================================= */
const marketItems: any[] = [
  {
    id: 'fe-standards',
    name: '前端工程规范',
    version: '1.4.0',
    author: 'xiajiajun516',
    description: '统一 ESLint + Prettier + TS 严格档',
    categories: ['frontend'],
    cacheState: 'cached',
    sections: ['settings', 'skills'],
    stars: 128,
    updatedAt: '2026-11-28',
  },
  {
    id: 'terminal-workflow',
    name: '终端工作流',
    version: '0.9.2',
    author: 'devtools-lab',
    description: 'zsh 别名、fzf 与 starship 预设',
    categories: ['terminal'],
    cacheState: 'fresh',
    sections: ['settings', 'prompts'],
    stars: 46,
    updatedAt: '2026-12-07',
  },
  {
    id: 'code-review-skill',
    name: '代码评审技能包',
    version: '2.1.0',
    author: 'xiajiajun516',
    description: 'code-review 技能的 personas 与检查清单',
    categories: ['skills'],
    cacheState: 'cached',
    sections: ['skills', 'prompts'],
    stars: 96,
    updatedAt: '2026-11-20',
  },
  {
    id: 'mcp-collection',
    name: 'MCP 服务器合集',
    version: '0.3.1',
    author: 'mcp-collective',
    description: '常用 MCP server 一键导入',
    categories: ['mcp'],
    cacheState: 'none',
    sections: ['mcp'],
    stars: 21,
    updatedAt: '2026-10-30',
  },
  {
    id: 'cn-writing',
    name: '中文写作指令集',
    version: '1.0.0',
    author: 'xiajiajun516',
    description: '写作分区的中文提示词模板',
    categories: ['writing'],
    cacheState: 'cached',
    sections: ['prompts'],
    stars: 8,
    updatedAt: '2026-11-02',
  },
]

const browseResponse: any = {
  ok: true,
  items: marketItems,
  total: 42,
  categories: ['frontend', 'terminal', 'skills', 'mcp', 'writing'],
  sections: ['settings', 'prompts', 'skills', 'mcp'],
  sources: [],
}

/* 启动序列（MarketPanel.tsx:286）：`api.status()` → 若 `bootAutoRefreshed !== true` 则
   `api.refresh()` + `api.browse()` 才把 items 灌进 state。
   所以 status / refresh 两个方法**必须给**，而且 status 要回 `bootAutoRefreshed: false`
   —— 上一版漏了它们，`status()` 落到 Proxy 兜底的 `null` → 整个拉取分支被跳过 → 列表恒空
   （页面显示「共 0 个条目 / 该市场暂无条目」，看着像实现没渲染）。 */
const marketApi = lazyApi({
  status: () => Promise.resolve({
    ok: true,
    bootAutoRefreshed: false,
    repoUrl: 'https://github.com/xiajiajun516/dsh-market',
    cached: true,
    itemCount: marketItems.length,
  }),
  refresh: () => Promise.resolve({ ok: true, items: marketItems, total: 42 }),
  browse: () => Promise.resolve(browseResponse),
  list: () => Promise.resolve(browseResponse),
})

function syncApiStub(): any {
  return lazyApi({})
}

function BrowseBody({ t }: { t: any }) {
  return (
    <MarketPanel
      api={marketApi}
      myConfigsApi={marketApi}
      importApi={marketApi}
      syncApi={syncApiStub()}
      t={marketT}
      cmT={t}
      initialSubView="browse"
    />
  )
}

/* =========================================================================
 * market-myconfigs（M-3 list 态）
 * 稿：登录态已登录 + 列表（我的条目：名称 / 版本 / 分区 / 操作）。
 * ========================================================================= */
const myItems: any[] = [
  { id: 'fe-standards', name: '前端工程规范', version: '1.4.0', author: 'xiajiajun516', description: '统一 ESLint + Prettier + TS 严格档', categories: ['frontend'], sections: ['settings', 'skills'], status: 'merged', repoUrl: 'xiajiajun516/dsh-market', prUrl: null, updatedAt: '2026-11-28' },
  { id: 'code-review-skill', name: '代码评审技能包', version: '2.1.0', author: 'xiajiajun516', description: 'code-review 技能的 personas 与检查清单', categories: ['skills'], sections: ['skills', 'prompts'], status: 'open', repoUrl: 'xiajiajun516/dsh-market', prUrl: 'https://github.com/xiajiajun516/dsh-market/pull/12', updatedAt: '2026-11-20' },
  { id: 'cn-writing', name: '中文写作指令集', version: '1.0.0', author: 'xiajiajun516', description: '写作分区的中文提示词模板', categories: ['writing'], sections: ['prompts'], status: 'merged', repoUrl: 'xiajiajun516/dsh-market', prUrl: null, updatedAt: '2026-11-02' },
  { id: 'mcp-bundle', name: 'MCP 服务器合集', version: '0.3.1', author: 'xiajiajun516', description: '常用 MCP server 一键导入', categories: ['mcp'], sections: ['mcp'], status: 'open', repoUrl: 'xiajiajun516/dsh-market', prUrl: 'https://github.com/xiajiajun516/dsh-market/pull/18', updatedAt: '2026-10-30' },
]
/* 「我的配置」的数据入口是 `meStatus` / `meItems`（MyConfigsApi），不是 browse/list。 */
const myConfigsApi = lazyApi({
  status: () => Promise.resolve({ ok: true, bootAutoRefreshed: false }),
  refresh: () => Promise.resolve({ ok: true }),
  browse: () => Promise.resolve(browseResponse),
  list: () => Promise.resolve(browseResponse),
  meStatus: () => Promise.resolve({
    ok: true,
    loggedIn: true,
    login: 'xiajiajun516',
    repoUrl: 'xiajiajun516/dsh-market',
    repoExists: true,
    authFailed: false,
  }),
  meItems: () => Promise.resolve({ items: myItems }),
})

function MyConfigsBody({ t }: { t: any }) {
  return (
    <MarketPanel
      api={marketApi}
      myConfigsApi={myConfigsApi}
      importApi={marketApi}
      syncApi={syncApiStub()}
      t={marketT}
      cmT={t}
      initialSubView="myconfigs"
    />
  )
}

/* =========================================================================
 * market-detail（M-2 preview 态：条目详情 · 导入复核）
 * 稿：条目头（名称 / 版本 / 作者）+ 供应链警示 + 预览（将导入 N 个分区）+ 内容选择 + 确认。
 * 组件 `MarketImportReview` 要 15 个 props，plan/selection/resolutions 都得给真形状。
 * ========================================================================= */
const reviewPlan: any = {
  estimatedActions: { settings: 30, prompts: 74 },
  missingSecrets: [],
  needsRestart: true,
  /* `pathMappings` 必须给：组件在概览里读 `plan.pathMappings.length`（MarketImportReview.tsx:261），
     缺字段整棵组件直接抛 TypeError（实测「Cannot read properties of undefined (reading 'length')」）。 */
  pathMappings: [],
  items: [
    { id: 'i1', kind: 'Create', target: 'settings/model.json', adapter: 'settings', unitId: 'settings', label: 'settings/model.json', description: '新增键 model.default', severity: 'info', sections: ['settings'], paths: [] },
    { id: 'i2', kind: 'Update', target: 'prompts/system.md', adapter: 'prompts', unitId: 'prompts', label: 'prompts/system.md', description: '内容不同', severity: 'info', sections: ['prompts'], paths: [] },
  ],
}
const reviewSelection: any = { sections: ['settings', 'prompts'], excluded: [] }

function ReviewBody({ t }: { t: any }) {
  return (
    <MarketImportReview
      importApi={marketApi}
      t={marketT}
      cmT={t}
      zipPath="fixture/market-item.zip"
      plan={reviewPlan}
      selection={reviewSelection}
      onSelectionChange={() => {}}
      resolutions={{}}
      onResolutionsChange={() => {}}
      onPlanChange={() => {}}
      importing={false}
      onImportingChange={() => {}}
      result={null}
      onResultChange={() => {}}
      onErrorChange={() => {}}
      /* 以下三个是**必填** prop（`itemName: string` / `source` / `onBack`）：
         少了 `itemName` 会让 `redact(undefined)` 在 `replaceSensitiveField` 里抛
         `Cannot read properties of undefined (reading 'replace')`，整页白屏 —— 这曾被我误判成实现 bug。
         真实调用点都传：`MarketPanel.tsx:591 itemName={state.detail.name}`、`:600 onBack={closeDownload}`；
         `MyConfigsInstall.tsx` 同样传 `itemName={detail.name}` + `onBack`。 */
      itemName="前端工程规范"
      source={{ repoUrl: 'https://github.com/xiajiajun516/dsh-market', author: 'xiajiajun516', needsReview: true, warnings: [] }}
      onBack={() => {}}
    />
  )
}

/* =========================================================================
 * chat-entry（C-1 enabled 态：用户消息 · 回退入口）
 * 稿：一条用户气泡（文本 + 时间 + 复制）+ 右侧「回退」按钮。
 * `ChatEntryView` 是宿主节点渲染器：`node` 是会话日志里的一条 user 事件，形状见 `ChatNodeShape`。
 * ========================================================================= */
const chatNode: any = {
  id: 'evt-user-1',
  role: 'user',
  content: [{ type: 'text', text: '把同步页的渠道状态改成稿上的纯文本样式，先不动全站徽章。' }],
  time: TP_BASELINE - 2 * 60 * 1000,
  /* 回退按钮的状态机读 `node.location.turn`（chat-entry-view.ts 的 chatEntryTurnPhase）：
     kind='turn' + status='closed' 才是稿上的「可点」态。 */
  location: { kind: 'turn', turn: { index: 3, status: 'closed' } },
}

function ChatBody() {
  return (
    <ChatEntryNodeView
      node={chatNode}
      sessionId={'a'.repeat(32)}
      t={chatT}
    />
  )
}

/* =========================================================================
 * market-dialogs（M-6 disclaimer-download 态）
 * 稿：底页是「我的配置」+ 免责声明弹窗（标题 / 两段正文 / 不再提示 / 取消 / 继续）。
 * 弹窗走 Radix portal 挂在 #dsh-config-manager-root 外 —— 所以底页必须一起渲染（README 陷阱三）。
 * ========================================================================= */
function DialogsBody({ t }: { t: any }) {
  return (
    <>
      <div data-harness-marker="" style={{ width: 0, height: 0 }} />
      <MyConfigsBody t={t} />
      <ConfirmDialog
        open
        title="免责声明"
        message="市场里的条目由作者自行发布，不是官方审核的配置。装回本地前请逐项看清楚「这次会动你什么」。"
        description="导入前会自动创建可回滚快照；导入后也能一键回滚。"
        confirmLabel="继续"
        cancelLabel="取消"
        closeLabel="关闭"
        onConfirm={() => {}}
        onCancel={() => {}}
      >
        <label>
          <input type="checkbox" /> 不再提示
        </label>
      </ConfirmDialog>
    </>
  )
}

/* =========================================================================
 * market-install（M-5 五步对映态）
 * `install.detail` 的真实类型是 **`MarketDownloadResult`**（带 zipPath + plan），不是 `MarketItemDetail`；
 * 这两点我在 detail 那屏踩过（缺 plan 字段直接崩），这次按类型逐字段给：
 * MarketDownloadResult = { …MarketItemDetail 的字段, zipPath, plan, status, warnings }。
 * ========================================================================= */
const installDetail: any = {
  id: 'fe-standards',
  name: '前端工程规范',
  version: '1.4.0',
  author: 'xiajiajun516',
  description: '统一 ESLint + Prettier + TS 严格档',
  sections: ['settings', 'prompts'],
  repo: 'xiajiajun516/dsh-market',
  downloadedAt: '2026-12-07T21:30:00',
  status: 'valid',
  warnings: [],
  zipPath: 'fixture/market-item.zip',
  plan: reviewPlan,
}

function InstallBody({ t, uiT }: { t: any, uiT: UiT }) {
  const install: any = {
    itemId: 'fe-standards',
    detail: installDetail,
    selectionState: null,
    conflictResolutions: {},
    importing: false,
    importResult: null,
    error: null,
  }
  return (
    <MyConfigsInstall
      install={install}
      installRef={{ current: install }}
      pickerSelection={reviewSelection}
      repoUrl="xiajiajun516/dsh-market"
      importApi={marketApi}
      t={marketT}
      cmT={t}
      uiT={uiT}
      patchInstall={() => {}}
      onBack={() => {}}
      onRetry={() => {}}
    />
  )
}

/* =========================================================================
 * chat-rollback-preview（C-2 **nopoint 档**）
 * 为什么只做这一档：`preview` 档要 `RollbackPreviewResult` 的 storage/workspace/session 三层嵌套
 * （rollback-view.ts:549 起），逐字段反推成本高于本轮预算；而稿自己声明了 `nopoint`（无点可回）这一档，
 * 实现也有一条真实分支对应（`port.rollbackPoints()` 返回空列表 ⇒ LoadState='nopoint'）。
 * 按测量口径：**夹具显示什么档，就用稿的哪一档**（--design-state nopoint），不用最低百分比挑。
 * ========================================================================= */
const recoveryT: any = makeT(recoveryZh as unknown as Record<string, unknown>)
const rollbackPort: any = {
  rollbackPoints: () => Promise.resolve({ ok: true, points: [] }),
  rollbackPointPreview: () => Promise.resolve({ ok: false, code: 'not-implemented' }),
  rollbackPointFileDiff: () => Promise.reject(new Error('not-implemented')),
}

function RollbackPreviewBody() {
  return (
    <>
      <div data-harness-marker="" style={{ width: 0, height: 0 }} />
      <RollbackReviewDialog
        sessionId={'b'.repeat(32)}
        turn={3}
        port={rollbackPort}
        rt={recoveryT}
        t={chatT}
        openChildSession={() => Promise.resolve({ ok: true, childId: 'c'.repeat(32) } as any)}
        archiveParentSession={() => Promise.resolve({ ok: true } as any)}
        startFreshSession={() => Promise.resolve({ ok: true } as any)}
        openDiff={() => ({ kind: 'no-sidebar' } as any)}
        onClose={() => {}}
      />
    </>
  )
}

const SCREENS: Record<string, (props: { t: any, uiT: UiT }) => JSX.Element> = {
  'market-browse': ({ t }) => <BrowseBody t={t} />,
  'market-myconfigs': ({ t }) => <MyConfigsBody t={t} />,
  'market-detail': ({ t }) => <ReviewBody t={t} />,
  'market-dialogs': ({ t }) => <DialogsBody t={t} />,
  /* 深色两屏：夹具与亮色**同一套数据**（稿的暗色是同结构换配色），差别只在稿那边 data-theme="dark"。
     实现侧深色靠宿主注入的 --dsw-* token 换值，harness 没有暗色快照 ⇒ 颜色类属性不可比，
     所以出数后按「尺寸/结构」与「颜色」两类切开报（见 night-mc3.md）。 */
  'market-browse-dark': ({ t }) => <BrowseBody t={t} />,
  'market-detail-dark': ({ t }) => <ReviewBody t={t} />,
  'market-install': ({ t, uiT }) => <InstallBody t={t} uiT={uiT} />,
  'chat-entry': () => <ChatBody />,
  'chat-rollback-preview': () => <RollbackPreviewBody />,
}

export const MARKET_CHAT_SCREENS = Object.keys(SCREENS)

export function renderMarketPageScreen(screen: string, root: HTMLElement, t: any, uiT?: any): boolean {
  const Screen = SCREENS[screen]
  if (Screen === undefined) return false
  freezeClock()
  const r: Root = createRoot(root)
  r.render(<Screen t={t} uiT={uiT ?? makeUiT('zh')} />)
  return true
}
