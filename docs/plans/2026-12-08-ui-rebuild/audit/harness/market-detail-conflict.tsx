/**
 * market-chat 空间夹具 · 变体屏：`market-detail-conflict`。
 *
 * 为什么单独成文件（不去改 `market-page-screens.tsx`）：
 * 1. 那个文件在写这一轮时**有他人未提交的 staged 改动**（chat-rollback-preview 的 `rollbackPoint` /
 *    `rollbackPreview` 数据）。若在它里面加屏再 `git add` 该文件，会把别人的改动一起提交 —— 今晚已被
 *    卷走过三次，纪律要求「共享文件先取 HEAD blob 只施加自己的条目」；而本文件是新增，天然只含自己的内容。
 * 2. `entry.tsx` 只在分发链上多加**一行 import + 一行分支**（它当前干净，改完逐行 diff 核对）。
 *
 * 这屏要回答的问题：稿画的是 **5 格**步骤条（预览 / 选择内容 / 冲突 / 确认 / 结果），
 * 而 `market-detail` 夹具只显示 4 格 —— 因为 `marketReviewSteps(hasConflicts)` 是条件步，
 * `hasConflicts = marketConflictItems(plan).length > 0`，而原夹具的 `plan.items` 里没有 `kind: 'Conflict'`。
 * 所以本屏只做一件事：**给计划喂一条真冲突项**，让实现走到 5 步那一支，与稿同一版式。
 *
 * 数据仍从稿反推（`.tmp/design/market-chat/market-detail.html`）：条目名「前端工程规范」、
 * 作者 xiajiajun516、供应链警示「这个条目不是官方审核的配置」、分区 settings(30) + prompts(74)。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MarketImportReview } from '../../../../../src/client/market/MarketImportReview.tsx'
import { zh as marketZh } from '../../../../../src/client/market/market-locales.ts'
import { makeUiT } from '../../../../../src/ui/i18n/i18n.ts'

const uiT = makeUiT('zh')

function makeT(dict: Record<string, unknown>) {
  return (key: string, params?: Record<string, string | number>): string => {
    const tpl = (dict as any)[key] ?? key
    if (params === undefined) return String(tpl)
    return String(tpl).replace(/\{(\w+)\}/g, (m: string, k: string) => (params[k] !== undefined ? String(params[k]) : m))
  }
}
const marketT: any = makeT(marketZh as unknown as Record<string, unknown>)

/** 与 market-page-screens.tsx 同一个时间基准（稿的冻结时刻）。 */
const MARKET_BASELINE = new Date('2026-12-07T21:32:00').getTime()
function freezeClock(): void {
  const ParentDate: any = (globalThis as any).Date
  class FrozenDate extends ParentDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(MARKET_BASELINE)
      else super(...(args as []))
    }
    static now() { return MARKET_BASELINE }
  }
  ;(globalThis as any).Date = FrozenDate
}

function lazyApi(overrides: Record<string, unknown>): any {
  return new Proxy(overrides, {
    get: (target, prop: string) => {
      if (prop in target) return (target as any)[prop]
      if (prop === 't' || prop === 'ts' || prop === 'uiT') return uiT
      return () => Promise.resolve(null)
    },
  })
}

/**
 * 与原 `market-detail` 夹具**逐字相同**的计划，只多一条 `kind: 'Conflict'` 项。
 * 冲突项的字段形状取自 `src/ui/import/market-import.test.ts:40` 与 home-page 夹具的同名字段，
 * 文案取自稿的冲突组态（本机与备份都改过同一处）。
 */
const reviewPlan: any = {
  estimatedActions: { settings: 30, prompts: 74 },
  missingSecrets: [],
  needsRestart: true,
  pathMappings: [],
  items: [
    { id: 'i1', kind: 'Create', target: 'settings/model.json', adapter: 'settings', unitId: 'settings', label: 'settings/model.json', description: '新增键 model.default', severity: 'info', sections: ['settings'], paths: [] },
    { id: 'i2', kind: 'Update', target: 'prompts/system.md', adapter: 'prompts', unitId: 'prompts', label: 'prompts/system.md', description: '内容不同', severity: 'info', sections: ['prompts'], paths: [] },
    /* ← 唯一新增：这一条让 `marketReviewSteps(true)` 生效（5 步）。 */
    { id: 'c1', kind: 'Conflict', target: 'settings/mcp.json', adapter: 'settings', unitId: 'settings', label: 'settings/mcp.json', description: '本机与备份都改过同一处（本机 newer）', severity: 'error', sections: ['settings'], paths: [] },
  ],
}
const reviewSelection: any = { sections: ['settings', 'prompts'], excluded: [] }

function ConflictReviewBody({ t }: { t: any }) {
  return (
    <MarketImportReview
      importApi={lazyApi({})}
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
      itemName="前端工程规范"
      source={{ repoUrl: 'https://github.com/xiajiajun516/dsh-market', author: 'xiajiajun516', needsReview: true, warnings: [] }}
      onBack={() => {}}
    />
  )
}

export const MARKET_DETAIL_CONFLICT_SCREENS = ['market-detail-conflict', 'market-detail-fidelity']

/* =========================================================================
 * 保真变体：`market-detail-fidelity`
 *
 * 起因：`market-detail-conflict` 的「安装内容」卡只有 2 分区 / 3 条目，而稿写的是
 * **24 个分区 / 308 个条目 / 46.7 MB / 1 个插件待安装 / 1 处路径需映射 / 1 处冲突 / 2 个密钥待补录**。
 * 那是**夹具数据量级**的差，不是实现差 —— 混在像素里会误判成「实现内容差」。
 * 本变体按稿的数字把数据喂满，用来把「夹具假差」与「实现差」分开。
 *
 * 两条限制如实写在下面（不粉饰）：
 * 1. `SectionId` 只有 19 个（`src/schema/types.ts:18`），**问不出 24 个分区** ⇒ 稿的「24 个」超出产品真实
 *    上限，本夹具只能给全部 19 个（分段汇总按唯一分区计）。
 * 2. 「体积 46.7 MB」在实现里**没有这一行**（`market-locales.ts` 的 `review.content.*` 无体积键），
 *    所以它仍是真实现差，夹具无从补。
 * ========================================================================= */
const ALL_SECTIONS: string[] = [
  'settings', 'ui', 'providers', 'plugins', 'mcp', 'prompts', 'skills', 'agentPresets', 'agentInstructions',
  'workspaces', 'pluginFiles', 'credentialsStatus', 'secrets', 'sessions', 'self', 'pluginData', 'pluginAssets',
  'attachments', 'extras',
]

function buildFidelityPlan(): any {
  const items: any[] = []
  /* 308 条目（稿的数字），按 19 个分区轮转，每 7 条一个 Update 其余 Create —— 与导入引擎的真实分布同型。 */
  for (let i = 0; i < 308; i += 1) {
    const sec = ALL_SECTIONS[i % ALL_SECTIONS.length]
    const update = i % 7 === 0
    items.push({
      id: `i${i}`,
      kind: update ? 'Update' : 'Create',
      target: `${sec}/unit-${i}.json`,
      adapter: sec,
      unitId: `${sec}:unit-${i}`,
      label: `${sec}/unit-${i}.json`,
      description: update ? '内容不同' : '新增',
      severity: 'info',
      sections: [sec],
      paths: [],
    })
  }
  /* 稿的「插件待安装 1 个」「冲突 1 处」「密钥待补录 2 个」各一条真项。 */
  items.push({ id: 'plugin:p1', kind: 'Install', target: 'plugins/@old/legacy-bridge', adapter: 'plugins', unitId: 'plugins:legacy-bridge', label: '@old/legacy-bridge', description: '重启后生效', severity: 'warn', sections: ['plugins'], paths: [] })
  items.push({ id: 'c1', kind: 'Conflict', target: 'settings/mcp.json', adapter: 'settings', unitId: 'settings:unit-0', label: 'settings/mcp.json', description: '本机与备份都改过同一处（本机 newer）', severity: 'error', sections: ['settings'], paths: [] })
  return {
    estimatedActions: { settings: 30, prompts: 74 },
    /* `MarketItemDetail` 没有体积字段（实现在预览步也不渲染这一行） */
    pathMappings: [{ oldPrefix: '~/.claude', newPrefix: 'D:/claude', appliesTo: ['workspaces', 'mcp', 'pluginConfig', 'skills'] }],
    missingSecrets: [{ ref: 'ANTHROPIC_API_KEY', required: true }, { ref: 'OPENAI_API_KEY', required: true }],
    needsRestart: true,
    items,
  }
}
const fidelityPlan: any = buildFidelityPlan()
const fidelitySelection: any = { sections: ALL_SECTIONS, excluded: [] }
/* 按稿的「来源与审核」卡逐字（`.tmp/design/market-chat/market-detail.html`）：
   审核 / 来源 github.com/devtools-lab/dsh-configs / 下载时间 2026-12-09 00:41 / 作者自述 … */
const fidelitySource: any = {
  repoUrl: 'github.com/devtools-lab/dsh-configs',
  downloadedAt: '2026-12-09 00:41',
  authorNote: 'devtools-lab · zsh 别名、fzf 与 starship 预设',
  version: 'v0.9.2',
  needsReview: true,
  warnings: [],
}

function FidelityReviewBody({ t }: { t: any }) {
  return (
    <MarketImportReview
      importApi={lazyApi({})}
      t={marketT}
      cmT={t}
      zipPath="fixture/market-item.zip"
      plan={fidelityPlan}
      selection={fidelitySelection}
      onSelectionChange={() => {}}
      resolutions={{}}
      onResolutionsChange={() => {}}
      onPlanChange={() => {}}
      importing={false}
      onImportingChange={() => {}}
      result={null}
      onResultChange={() => {}}
      onErrorChange={() => {}}
      itemName="前端工程规范"
      source={fidelitySource}
      onBack={() => {}}
    />
  )
}

export function renderMarketDetailFidelityScreen(screen: string, root: HTMLElement, t: any): boolean {
  if (screen !== 'market-detail-fidelity') return false
  freezeClock()
  const r: Root = createRoot(root)
  r.render(<FidelityReviewBody t={t} />)
  return true
}

export function renderMarketDetailConflictScreen(screen: string, root: HTMLElement, t: any, uiTArg?: unknown): boolean {
  if (screen !== 'market-detail-conflict') return false
  freezeClock()
  const r: Root = createRoot(root)
  r.render(<ConflictReviewBody t={t} />)
  void uiTArg
  return true
}
