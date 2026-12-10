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
import { MarketPageHead } from '../../../../../src/client/market/MarketPageHead.tsx'
import { Button, SectionTitle } from '../../../../../src/client/common/primitives/ui.tsx'
import { zh as marketZh } from '../../../../../src/client/market/market-locales.ts'
import { makeUiT } from '../../../../../src/ui/i18n/i18n.ts'
import css from '../../../../../src/client/config-manager.module.css'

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

export const MARKET_INSTALL_DOWNLOAD_SCREENS = ['market-install-download', 'market-install-real', 'market-install-head']

/* =========================================================================
 * 真实路径复现（2026-12-10 夜，Chief 要求）
 *
 * 为什么：`market-install-download` 直接渲染 `MyConfigsInstall`，**绕过了**
 * `MyConfigsView.tsx:778-789` 的 installOpen 分支 —— 那条分支其实有一条 `headRow`
 * （`SectionTitle('条目详情', itemId)` + 返回按钮「返回我的配置」）。所以旧夹具的 8.38% 里
 * 「页头带 52.81%」含**夹具偏差**，不能全算成「补页头的收益」。
 *
 * 本文件因此给两个新变体，结构**照实现抄、不照稿**：
 *   `market-install-real` —— 完全按 `:778-789` 复现：`viewBody > headRow > MyConfigsInstall`
 *   `market-install-head` —— 同上，但把 `headRow` 换成 `MarketPageHead`（返回「返回我的配置」+ 「配置市场」）
 *
 * 两个变体只差 `headRow` ↔ `MarketPageHead` 这一处 ⇒ 它们的差就是**页头批次的真实收益**
 * （并顺带含「返回按钮 28 → 26 高」那 2px）。
 * ========================================================================= */
function installNode(t: any, ui: any) {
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

/** 真实路径：照 `MyConfigsView.tsx:778-789` 逐行复现（title/subtitle/按钮文案都用实现里的键）。 */
function RealBody({ t, uiT: ui }: { t: any, uiT: any }) {
  return (
    <div className={css.viewBody}>
      <div className={css.headRow}>
        <SectionTitle title={marketT('detail.title')} subtitle={install.itemId} />
        <span className={css.statusSpacer} />
        <Button disabled={false} onClick={() => {}}>{marketT('myconfigs.wizard.back')}</Button>
      </div>
      {installNode(t, ui)}
    </div>
  )
}

/** 真实路径 + 换成 `MarketPageHead`（页头批次落地后的样子）。 */
function HeadBody({ t, uiT: ui }: { t: any, uiT: any }) {
  return (
    <div className={css.viewBody}>
      <MarketPageHead
        backLabel={marketT('myconfigs.wizard.back')}
        onBack={() => {}}
        title={marketT('section.label')}
      />
      {installNode(t, ui)}
    </div>
  )
}

export function renderMarketInstallDownloadScreen(screen: string, root: HTMLElement, t: any, uiTArg?: any): boolean {
  const ui = uiTArg ?? uiT
  if (screen === 'market-install-download') {
    freezeClock()
    createRoot(root).render(<DownloadBody t={t} uiT={ui} />)
    return true
  }
  if (screen === 'market-install-real') {
    freezeClock()
    createRoot(root).render(<RealBody t={t} uiT={ui} />)
    return true
  }
  if (screen === 'market-install-head') {
    freezeClock()
    createRoot(root).render(<HeadBody t={t} uiT={ui} />)
    return true
  }
  return false
}
