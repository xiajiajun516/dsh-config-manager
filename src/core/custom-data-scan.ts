/**
 * 自定义数据发现清单（issue #179，3A）：只读扫描 `osHome` / `dshHome` 的**顶层目录**，
 * 列出没有被已知分区/规则认领的候选。顶层单文件不自动列入（用户可手写规则表达）。
 *
 * 只 lstat/readdir 结构与 size，不读文件内容、不跟随链接；带总时间/条目预算。
 */
import { lstat, readdir } from 'node:fs/promises'
import path from 'node:path'

export type CustomDataScanRoot = 'osHome' | 'dshHome'

export interface CustomDataCandidate {
  readonly root: CustomDataScanRoot
  /** 顶层目录名（无路径分隔） */
  readonly name: string
  readonly bytes: number
  readonly fileCount: number
  readonly truncated: boolean
}

export interface CustomDataScanLimits {
  readonly maxCandidates?: number
  readonly maxEntries?: number
  readonly maxMs?: number
  readonly maxDepth?: number
}

export interface ScanCustomDataOptions {
  readonly osHomeDir: string
  readonly dshHomeDir: string
  /** 已被已知分区/规则/pluginData 认领的顶层名（每个根一份） */
  readonly claimedTopLevel?: {
    readonly osHome?: Iterable<string>
    readonly dshHome?: Iterable<string>
  }
  readonly limits?: CustomDataScanLimits
}

const DEFAULT_LIMITS = {
  maxCandidates: 40,
  maxEntries: 20_000,
  maxMs: 5_000,
  maxDepth: 8,
} as const

const OS_HOME_IGNORED = new Set([
  '.dsh', '.agents', '.git', '.cache', '.config', '.local', '.npm', '.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker',
  'node_modules', 'AppData', 'Application Data', 'Desktop', 'Documents', 'Downloads', 'Music', 'Pictures', 'Videos',
  '3D Objects', 'Contacts', 'Favorites', 'Links', 'Saved Games', 'Searches', 'OneDrive', 'Library', 'Movies', 'Public', '.Trash',
])

const DSH_HOME_IGNORED = new Set([
  'dsh-config-manager', 'sync', 'sessions', 'attachments', 'skills', 'storages', 'profiles', 'plugins', 'cache', 'logs', 'tmp',
  'node_modules', '.git',
])

type Budget = { entriesLeft: number; deadline: number };

async function measureDirectory(
  dirAbs: string,
  depth: number,
  budget: Budget,
  maxDepth: number,
): Promise<{ bytes: number; fileCount: number; truncated: boolean }> {
  let bytes = 0
  let fileCount = 0
  let truncated = false
  let entries
  try {
    entries = await readdir(dirAbs, { withFileTypes: true })
  } catch {
    return { bytes, fileCount, truncated: true }
  }
  for (const entry of entries) {
    if (budget.entriesLeft <= 0 || Date.now() > budget.deadline) {
      truncated = true
      break
    }
    budget.entriesLeft -= 1
    if (entry.isSymbolicLink()) continue
    const child = path.join(dirAbs, entry.name)
    if (entry.isDirectory()) {
      if (depth >= maxDepth) {
        truncated = true
        continue
      }
      const sub = await measureDirectory(child, depth + 1, budget, maxDepth)
      bytes += sub.bytes
      fileCount += sub.fileCount
      if (sub.truncated) truncated = true
      continue
    }
    if (!entry.isFile()) continue
    try {
      const st = await lstat(child)
      if (st.isSymbolicLink()) continue
      bytes += st.size
      fileCount += 1
    } catch {
      truncated = true
    }
  }
  return { bytes, fileCount, truncated }
}

function ignoredName(root: CustomDataScanRoot, name: string): boolean {
  if (name === '' || name.startsWith('.')) return true
  if (root === 'osHome') return OS_HOME_IGNORED.has(name) || DSH_HOME_IGNORED.has(name)
  return DSH_HOME_IGNORED.has(name)
}

/** 扫描两个 home 的顶层目录候选；按估算体量降序。只读、无写入。 */
export async function scanCustomDataCandidates(options: ScanCustomDataOptions): Promise<CustomDataCandidate[]> {
  const limits = { ...DEFAULT_LIMITS, ...(options.limits ?? {}) }
  const budget: Budget = { entriesLeft: limits.maxEntries, deadline: Date.now() + limits.maxMs }
  const claimed = {
    osHome: new Set(options.claimedTopLevel?.osHome ?? []),
    dshHome: new Set(options.claimedTopLevel?.dshHome ?? []),
  }
  const roots: readonly [CustomDataScanRoot, string][] = [
    ['osHome', options.osHomeDir],
    ['dshHome', options.dshHomeDir],
  ]
  const out: CustomDataCandidate[] = []
  for (const [root, dirAbs] of roots) {
    if (typeof dirAbs !== 'string' || dirAbs === '') continue
    let entries
    try {
      entries = await readdir(dirAbs, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (out.length >= limits.maxCandidates) break
      if (budget.entriesLeft <= 0 || Date.now() > budget.deadline) break
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      const name = entry.name
      if (ignoredName(root, name)) continue
      if (claimed[root].has(name)) continue
      budget.entriesLeft -= 1
      const measured = await measureDirectory(path.join(dirAbs, name), 0, budget, limits.maxDepth)
      out.push({
        root,
        name,
        bytes: measured.bytes,
        fileCount: measured.fileCount,
        truncated: measured.truncated,
      })
    }
  }
  return out.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name))
}
