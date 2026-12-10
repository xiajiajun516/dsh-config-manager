/**
 * market-chat 空间夹具 · 变体屏：`market-install-download`。
 *
 * ## 为什么要有这一屏（**本轮最重要的发现**）
 * 稿 `market-install.html` 声明了三档：`download:下载中` / `downloadfail:下载失败` / `same:五步对映`，
 * 且 **baked（不设 state 时）是 `download`**：
 *   - `[data-for="download"]` → `display:flex`（可见）
 *   - `[data-for="downloadfail"]` / `[data-for="same"]` → `display:none`
 *
 * 而原夹具 `market-install` 走的是 `InstallBody`，它把 `install.detail` 传成**非 null**（`installDetail`），
 * 于是 `MyConfigsInstall` 渲染的是**复核预览态**（`MarketImportReview`，5 步 + 安装内容卡 + 徽章 + 下一步）。
 *
 * ⇒ 此前 `market-install` 的 12.95% 一直是「稿的下载中 ↔ 实现的复核态」，**两个阶段不可比**。
 * 实现侧其实**已经有下载中态**（`MyConfigsInstall.tsx:58-63`：`Skeleton count={3}` + 一句
 * `myconfigs.install.landing`），只是夹具没渲染过它。
 *
 * 本屏只做一件事：把 `detail` 传 `null`，让实现渲染真正的「下载中」态，与稿 baked 同档比较。
 */
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { MyConfigsInstall } from '../../../../../src/client/market/MyConfigsInstall.tsx'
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

const BASELINE = new Date('2026-12-07T21:32:00').getTime()
function freezeClock(): void {
  const ParentDate: any = (globalThis as any).Date
  class FrozenDate extends ParentDate {
    constructor(...args: any[]) {
      if (args.length === 0) super(BASELINE)
      else super(...(args as []))
    }
    static now() { return BASELINE }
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
const api = lazyApi({})

/** 下载中态：`detail === null` 且 `error === null`（`MyConfigsInstall.tsx:58` 的守卫条件）。 */
const install: any = {
  itemId: 'fe-standards',
  detail: null,
  selectionState: null,
  conflictResolutions: {},
  importing: false,
  importResult: null,
  error: null,
}

function DownloadBody({ t, uiT: ui }: { t: any, uiT: any }) {
  return (
    <MyConfigsInstall
      install={install}
      installRef={{ current: install }}
      pickerSelection={null}
      repoUrl="xiajiajun516/dsh-market"
      importApi={api}
      t={marketT}
      cmT={t}
      uiT={ui}
      patchInstall={() => {}}
      onBack={() => {}}
      onRetry={() => {}}
    />
  )
}

export const MARKET_INSTALL_DOWNLOAD_SCREENS = ['market-install-download']

export function renderMarketInstallDownloadScreen(screen: string, root: HTMLElement, t: any, uiTArg?: any): boolean {
  if (screen !== 'market-install-download') return false
  freezeClock()
  const r: Root = createRoot(root)
  r.render(<DownloadBody t={t} uiT={uiTArg ?? uiT} />)
  return true
}
