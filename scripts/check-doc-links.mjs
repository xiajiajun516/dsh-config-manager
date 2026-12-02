#!/usr/bin/env node
/**
 * 外链可达性检查（`markdown-link-check`）。
 *
 * 管什么：`docs/**`、根 `README*.md` 里的 **http(s) 外链**是否还能打开。
 * 不管什么：
 *  - 本地相对链接与 `#锚点`：交给 `scripts/check-doc-paths.mjs`（它有仓库内解析能力，比这里准）。
 *  - `docs/archive/`：只读冻结，历史链接坏了也不用修。
 *
 * 为什么不在 CI 默认步骤里：外链会把第三方站点的 429 / 502 / 网络抖动变成 PR 红。
 * 发版前或改文档后手动跑。
 *
 * 用法：
 *   node scripts/check-doc-links.mjs            # 全量
 *   node scripts/check-doc-links.mjs docs/architecture  # 只查某个目录
 */
import { globSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const markdownLinkCheck = require('markdown-link-check')

const CONCURRENCY = 6
const TIMEOUT = '10s'
const RETRY = 1

/** 只查外链；内链与锚点不归这道门。 */
const IGNORE_PATTERNS = [
  { pattern: '^#' }, // 锚点
  { pattern: '^(?!https?://)' }, // mailto: / 相对路径 / 绝对文件路径
  // 需要一个真实登录态或会稳定 403 的地址：按站点豁免，不整体跳过
  { pattern: '^https://github\\.com/[^/]+/[^/]+/(settings|security/advisories)' },
  // npm 包页对非浏览器 UA 一律 403（实测 HEAD 与 GET 同）。包是否存在由发版流程与 registry 保证。
  { pattern: '^https://www\\.npmjs\\.com/package/' },
  // 0 star 时 GitHub 的 stargazers 页返回 404（有 star 后自然可达）；徽章与 Star History 需要它。
  { pattern: '^https://github\\.com/[^/]+/[^/]+/stargazers$' },
]

const scope = process.argv[2]
const files = (
  scope
    ? globSync(`${scope.replace(/\/$/, '')}/**/*.md`)
    : [...globSync('docs/**/*.md'), 'README.md', 'README.zh-CN.md']
)
  // Windows 的 glob 分隔符是 `\`，先归一化再判前缀，否则 archive 过滤会静默失效
  .map((f) => f.replaceAll('\\', '/'))
  .filter((f) => !f.startsWith('docs/archive/'))

if (files.length === 0) {
  console.error('[doc-links] 没有匹配到 markdown 文件')
  process.exit(2)
}

function checkOne(file) {
  const content = readFileSync(file, 'utf8')
  return new Promise((resolve) => {
    markdownLinkCheck(
      content,
      { timeout: TIMEOUT, retryOn429: RETRY, ignorePatterns: IGNORE_PATTERNS, aliveStatusCodes: [200, 206, 301, 302, 307, 308] },
      (err, results) => resolve({ file, results: results ?? [], err }),
    )
  })
}

/** 固定并发跑完所有文件，避免一次打出去几百个请求。 */
async function runPool(items, worker, limit) {
  const out = []
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++
      out[index] = await worker(items[index])
    }
  })
  await Promise.all(workers)
  return out
}

const reports = await runPool(files, checkOne, CONCURRENCY)

const dead = []
let checked = 0
for (const { file, results, err } of reports) {
  if (err) dead.push({ file, link: '(文件读取失败)', detail: String(err) })
  for (const r of results) {
    if (r.link.startsWith('#') || !/^https?:\/\//.test(r.link)) continue
    checked += 1
    if (!r.status) continue
    if (r.status === 'dead') dead.push({ file, link: r.link, detail: r.statusCode ?? 'no-status' })
  }
}

if (dead.length > 0) {
  console.error(`[doc-links] ${dead.length} 条死链（共检查 ${checked} 条外链，${files.length} 个文件）：`)
  for (const d of dead) console.error(`  ${d.file}: ${d.link}  → ${d.detail}`)
  process.exit(1)
}

console.log(`[doc-links] checked=${checked} files=${files.length} dead=0`)
