#!/usr/bin/env node
/**
 * README 贡献者头像墙生成器
 *
 * 为什么存在：README 里的贡献者表格需要手动维护且容易过期；改成类似 contrib.rocks 的
 * 圆形头像墙后，由本脚本从 GitHub API 拉取贡献者并内嵌头像数据生成纯静态 SVG，
 * 避免依赖第三方外链，同时由 GitHub Actions 每晚自动刷新。
 *
 * 数据来源：GitHub REST `GET /repos/{owner}/{repo}/contributors`
 *   过滤 `[bot]` / `type === 'Bot'` 账号，按贡献数降序排列。
 *   头像抓取 `?s=128` 并转为 base64 data URI 内嵌到 SVG（GitHub 渲染 README 中的 SVG
 *   时禁止加载外部图片 URL，必须内嵌）。
 *   token 解析顺序：GITHUB_TOKEN → GH_TOKEN → `gh auth token`。
 *
 * 输出：assets/contributors-dark.svg、assets/contributors-light.svg
 *   纯静态 SVG（零外部资源、零脚本），README 用 <picture> 按 prefers-color-scheme 二选一。
 *   输出完全由贡献者列表与头像字节决定，不含运行时间戳——无变化时输出逐字节不变。
 *
 * 用法：node scripts/contributors.mjs [--repo owner/name] [--out assets] [--dry-run]
 * 退出码：0 = 已写入（或无需改动）；1 = 取数/写入失败（已有文件保持原样）。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const API = 'https://api.github.com'
const PER_PAGE = 100
const TIMEOUT_MS = 20000
const THEMES = ['dark', 'light']

const COLS = 12
const AVATAR_SIZE = 60
const GAP = 8
const PADDING = 4
const AVATAR_FETCH_PX = 128

const argv = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = argv.indexOf(name)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}
const DRY_RUN = argv.includes('--dry-run')
const OUT_DIR = resolve(ROOT, argOf('--out', 'assets'))

/** package.json 的 repository.url 里取 owner/repo（允许 --repo 覆盖） */
function resolveRepo() {
  const fromArg = argOf('--repo', '')
  if (fromArg) return fromArg
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const url = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || ''
  const m = /github\.com[/:]([^/]+)\/([^/#?]+?)(?:\.git)?$/.exec(url)
  if (!m) throw new Error(`package.json 里没有可解析的 GitHub 仓库地址（读到 "${url}"）`)
  return `${m[1]}/${m[2]}`
}

/** 有 token 就用 token；没有 `gh` 也能跑，只是匿名限速更低 */
function resolveToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN
  try {
    return execFileSync('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || ''
  } catch {
    return ''
  }
}

/** 翻页取全部人类贡献者（排除 Bot） */
async function fetchContributors(repo, token) {
  const headers = {
    accept: 'application/vnd.github+json',
    'user-agent': 'dsh-config-manager-contributors',
  }
  if (token) headers.authorization = `Bearer ${token}`

  const contributors = []
  for (let page = 1, guard = 0; page && guard < 50; guard += 1) {
    const url = `${API}/repos/${repo}/contributors?per_page=${PER_PAGE}&page=${page}`
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) {
      const hint = res.status === 403 || res.status === 429 ? '（多半是限速：设置 GITHUB_TOKEN 或先 gh auth login）' : ''
      throw new Error(`${res.status} ${res.statusText} ${url}${hint}`)
    }
    const rows = await res.json()
    if (!Array.isArray(rows) || rows.length === 0) break
    for (const row of rows) {
      if (!row || typeof row.login !== 'string') continue
      if (row.type === 'Bot' || row.login.endsWith('[bot]')) continue
      if (!row.avatar_url) continue
      contributors.push({
        login: row.login,
        avatarUrl: row.avatar_url,
        contributions: Number(row.contributions) || 0,
      })
    }
    const link = res.headers.get('link') || ''
    const next = /<([^>]+)>;\s*rel="next"/.exec(link)
    page = next ? page + 1 : 0
  }

  if (contributors.length === 0) throw new Error('接口返回 0 位人类贡献者，拒绝生成空图')
  return contributors
}

/** 下载头像并转为 base64 data URI（受并发限制，避免瞬时连接过多） */
async function fetchAvatarDataUri(avatarUrl) {
  const sep = avatarUrl.includes('?') ? '&' : '?'
  const url = `${avatarUrl}${sep}s=${AVATAR_FETCH_PX}`
  const res = await fetch(url, {
    headers: { 'user-agent': 'dsh-config-manager-contributors' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`拉取头像失败 ${res.status} ${url}`)
  const contentType = (res.headers.get('content-type') || 'image/png').split(';')[0].trim()
  const buf = Buffer.from(await res.arrayBuffer())
  return `data:${contentType};base64,${buf.toString('base64')}`
}

async function attachAvatars(contributors, concurrency = 6) {
  const results = new Array(contributors.length)
  let index = 0
  async function worker() {
    while (index < contributors.length) {
      const i = index++
      const item = contributors[i]
      const dataUri = await fetchAvatarDataUri(item.avatarUrl)
      results[i] = { ...item, dataUri }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, contributors.length) }, worker))
  return results
}

function escapeXml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** 渲染圆形头像网格 SVG */
function renderSvg(items, theme) {
  const rows = Math.ceil(items.length / COLS)
  const width = PADDING * 2 + COLS * AVATAR_SIZE + (COLS - 1) * GAP
  const height = PADDING * 2 + rows * AVATAR_SIZE + (rows - 1) * GAP
  const radius = AVATAR_SIZE / 2
  const ringStroke = theme === 'dark' ? 'rgba(255,255,255,0.22)' : 'rgba(27,31,36,0.15)'
  const bgFallback = theme === 'dark' ? '#21262d' : '#eaeef2'

  const defs = []
  const nodes = []
  items.forEach((item, idx) => {
    const col = idx % COLS
    const row = Math.floor(idx / COLS)
    const x = PADDING + col * (AVATAR_SIZE + GAP)
    const y = PADDING + row * (AVATAR_SIZE + GAP)
    const cx = x + radius
    const cy = y + radius
    const clipId = `c-${idx}`
    const label = escapeXml(`${item.login} (${item.contributions})`)

    defs.push(`<clipPath id="${clipId}"><circle cx="${cx}" cy="${cy}" r="${radius}"/></clipPath>`)
    nodes.push(
      `  <g><title>${label}</title>` +
        `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="${bgFallback}"/>` +
        `<image href="${item.dataUri}" x="${x}" y="${y}" width="${AVATAR_SIZE}" height="${AVATAR_SIZE}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMid slice"/>` +
        `<circle cx="${cx}" cy="${cy}" r="${radius - 0.75}" fill="none" stroke="${ringStroke}" stroke-width="1.5"/>` +
        `</g>`,
    )
  })

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Contributors (${items.length})">\n` +
    `  <defs>\n    ${defs.join('\n    ')}\n  </defs>\n` +
    `${nodes.join('\n')}\n` +
    `</svg>\n`
  )
}

async function main() {
  const repo = resolveRepo()
  const token = resolveToken()
  const contributors = await fetchContributors(repo, token)
  const items = await attachAvatars(contributors)

  if (!DRY_RUN && !existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true })
  let changed = 0
  for (const theme of THEMES) {
    const svg = renderSvg(items, theme)
    const file = join(OUT_DIR, `contributors-${theme}.svg`)
    const prev = existsSync(file) ? readFileSync(file, 'utf8') : null
    if (prev === svg) continue
    changed += 1
    if (!DRY_RUN) writeFileSync(file, svg, 'utf8')
  }

  console.log(
    `[contributors] ${repo}: ${items.length} contributors, ${changed} file(s) ${DRY_RUN ? 'would change' : 'updated'}`,
  )
}

main().catch((err) => {
  console.error(`[contributors] failed: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
