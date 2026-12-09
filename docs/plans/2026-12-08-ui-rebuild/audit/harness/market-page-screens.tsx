/**
 * 市场/聊天空间夹具（`market-chat`，12 屏 → 压缩后约 23 页）。
 *
 * 单独成文件（同 `home-page-screens.tsx` / `sync-page-screens.tsx`）：`entry.tsx` 是三方共享，只加一行转发。
 *
 * ## 与 sync 的差别（本轮实测到的成本差）
 * `SyncPanel` 只要 3 个 props（`api/t/cmT`）；这里 `MarketPanel` 要 7 个，且
 * `MarketImportReview` 要 15 个 + `ImportPlan/Selection` 等四个重形状 ⇒ 单页成本高 3–5 倍。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MarketPanel } from '../../../../../src/client/market/MarketPanel.tsx'
import { zh as marketZh } from '../../../../../src/client/market/market-locales.ts'
import { makeUiT } from '../../../../../src/ui/i18n/i18n.ts'
import { runStore } from '../../../../../src/client/run-store.ts'

const uiT = makeUiT('zh')

function makeT(dict: Record<string, unknown>) {
  return (key: string, params?: Record<string, string | number>): string => {
    const tpl = (dict as any)[key] ?? key
    if (params === undefined) return String(tpl)
    return String(tpl).replace(/\{(\w+)\}/g, (m, k: string) => (params[k] !== undefined ? String(params[k]) : m))
  }
}
const marketT = makeT(marketZh) as any

/** 稿 market-browse 的条目：前端工程规范 · 1.4.0 · 官方配置 · 前端 · 已缓存 · ⭐128 */
const marketItems = [
  {
    id: 'fe-standards',
    name: '前端工程规范',
    version: '1.4.0',
    author: 'xiajiajun516',
    description: '统一 ESLint + Prettier + TS 严格档',
    badges: ['official', 'frontend', 'cached'],
    stars: 128,
    updatedAt: '2026-11-28',
  },
]

/**
 * 未显式实现的方法一律返回 Promise.resolve(null) —— 夹具只比静态样式，不驱动交互。
 * **`t` / `ts` / `uiT` 必须给翻译器**：`MarketPanel` 里 `api.t` 的类型是 `UiT`，
 * 喂成方法或喂成 market 命名空间字典都会让文案回落成键名（sync 那轮踩过两次）。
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

const marketApi = lazyApi({
  t: uiT,
  ts: uiT,
  browse: () => Promise.resolve({ items: marketItems, total: 1, categories: [], sections: [], sources: [] }),
  list: () => Promise.resolve({ items: marketItems, total: 1 }),
})

function BrowseBody() {
  return (
    <MarketPanel
      api={marketApi}
      myConfigsApi={marketApi}
      importApi={marketApi}
      syncApi={syncApiStub()}
      t={marketT}
      cmT={cmT}
      initialSubView="browse"
    />
  )
}

/** `syncApi` 在 MarketPanel 里只用于「发布后同步」的少数分支，Proxy 兜底即可。 */
function syncApiStub(): any {
  return lazyApi({})
}

let cmT: any = (k: string) => k

export function renderMarketPageScreen(screen: string, root: HTMLElement, t: any, _uiT?: any): boolean {
  cmT = t
  if (!screen.startsWith('market-') && !screen.startsWith('chat-')) return false

  const r: Root = createRoot(root)
  if (screen === 'market-browse') {
    r.render(<BrowseBody />)
    return true
  }
  /* 其余屏本轮未造（见 state-inventory.md §9 / restore-workload.md 未量清单）。 */
  return false
}
