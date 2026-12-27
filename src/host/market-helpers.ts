/**
 * 宿主市场缓存与摘要辅助（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import fs from 'node:fs/promises'

import {
  createMarketCacheLayout,
  marketItemCached,
  pruneStagedMarketZips as pruneMarketStagedZips,
  readMarketCacheIndexText,
  writeMarketItemCache,
} from '../core/host-schedulers/market-cache.ts'
import type { MsgFunc } from '../core/messages.ts'
import { GitHubAuthRest } from '../market/github-repos.ts'
import { createGitFileWriter } from '../market/git-file-writer.ts'
import { parseMarketIndex } from '../market/index-parser.ts'
import { MyRepoService } from '../market/my-repo.ts'
import { prepareMarketItem } from '../market/prepare.ts'
import { GitMarketReader } from '../market/reader.ts'
import { parseGitHubRepoUrl } from '../market/repo-url.ts'
import { StarCache } from '../market/star-cache.ts'
import type { MarketIndex, MarketSummary } from '../market/types.ts'
import { credentialRef } from '../routes/route-support.ts'
import type { SyncScope } from '../sync/sync-scope.ts'
import type { SyncScopeCredentialPort } from '../sync/sync-scope-boot.ts'

export interface HostMarketHelpers {
  marketCacheIndex: (url: string) => string
  marketCacheItemDir: (url: string) => string
  marketWorkDir: (url: string) => string
  marketBootAutoRefreshed: { value: boolean }
  makeMarketReader: () => GitMarketReader
  marketStarCache: StarCache
  readCachedIndexObj: (url: string) => Promise<MarketIndex | null>
  buildMarketSummary: (e: { url: string; addedAt: string }) => Promise<MarketSummary>
  itemCached: (url: string, itemId: string) => Promise<boolean>
  writeItemCache: (url: string, itemId: string, manifestRaw: string, zipBytes: Uint8Array) => Promise<void>
  pruneStagedMarketZips: () => Promise<void>
}

export function createHostMarketHelpers(marketDir: string, tmpDir: string, msg: MsgFunc): HostMarketHelpers {
  const marketCache = createMarketCacheLayout(marketDir)
  const marketCacheIndex = marketCache.cacheIndex
  const marketCacheItemDir = marketCache.itemDir
  const marketWorkDir = marketCache.workDir

  const marketBootAutoRefreshed = { value: false }
  const makeMarketReader = (): GitMarketReader => new GitMarketReader({ msg, timeoutMs: 60_000 })

  const marketStarCache = new StarCache({
    query: async (url: string): Promise<number | null> => {
      const ref = parseGitHubRepoUrl(url)
      if (ref === null) return null
      return new GitHubAuthRest({ tokenProvider: async () => '' }).getRepoStarsPublic(ref.owner, ref.repo)
    },
  })

  async function readCachedIndexObj(url: string): Promise<MarketIndex | null> {
    const raw = await readMarketCacheIndexText(marketCache, url)
    if (raw === null) return null
    const res = parseMarketIndex(raw)
    return res.ok ? res.index : null
  }

  async function buildMarketSummary(e: { url: string; addedAt: string }): Promise<MarketSummary> {
    const s: MarketSummary = { url: e.url, addedAt: e.addedAt }
    const idx = await readCachedIndexObj(e.url)
    if (idx) {
      if (idx.name) s.name = idx.name
      s.itemCount = idx.items.length
      try {
        const st = await fs.stat(marketCacheIndex(e.url))
        s.lastFetchedAt = st.mtime.toISOString()
      } catch {
        /* 无缓存/读取失败 → 省略 lastFetchedAt */
      }
    }
    return s
  }

  const itemCached = (url: string, itemId: string): Promise<boolean> => marketItemCached(marketCache, url, itemId)
  const writeItemCache = (url: string, itemId: string, manifestRaw: string, zipBytes: Uint8Array): Promise<void> =>
    writeMarketItemCache(marketCache, url, itemId, manifestRaw, zipBytes)
  const pruneStagedMarketZips = async (): Promise<void> => {
    await pruneMarketStagedZips(tmpDir)
  }

  return {
    marketCacheIndex,
    marketCacheItemDir,
    marketWorkDir,
    marketBootAutoRefreshed,
    makeMarketReader,
    marketStarCache,
    readCachedIndexObj,
    buildMarketSummary,
    itemCached,
    writeItemCache,
    pruneStagedMarketZips,
  }
}

export function createHostMeService(credentials: SyncScopeCredentialPort, syncScope: SyncScope): {
  meTokenProvider: () => Promise<string>
  meGitHubRest: GitHubAuthRest
  meService: MyRepoService
} {
  const meTokenProvider = async (): Promise<string> => {
    const resolved = await credentials.resolve(credentialRef(syncScope.tokenRef))
    return typeof resolved?.value === 'string' ? resolved.value : ''
  }
  const meGitHubRest = new GitHubAuthRest({ tokenProvider: meTokenProvider })
  const meService = new MyRepoService({
    prepare: prepareMarketItem,
    rest: meGitHubRest,
    gitWriter: createGitFileWriter({ credentials: { getToken: meTokenProvider } }),
    tokenProvider: meTokenProvider,
    now: () => new Date(),
  })
  return { meTokenProvider, meGitHubRest, meService }
}
