/**
 * Sync v2 远端多版本时间线与历史对象读取（Phase 5）。
 *
 * 解决什么问题：
 *  - Phase 1–4 将日常读写切到 Sync v2 后，新产生的同步版本不再写入 v1 快照目录；
 *  - 本模块为「回到某一版」提供真正的 v2 远端时间线与逐版本对象清单/恢复字节源：
 *    1. Git 通道（Phase 5A）：直接基于 `<syncDir>/v2/work` 的 `dsh-sync-v2` 提交历史
 *       （`git log` + `git show` + `git cat-file blob`），零额外远端写入开销，支持明文/加密/分块对象；
 *    2. S3 / WebDAV 通道（Phase 5B）：基于推送时追加的不可变历史清单 `history/manifests/*.json`。
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { withWorkdirLock } from '../../../utils/workdir-lock.ts'
import { appendGitConfigEnv, credentialHeaderPairs, credentialUsernameForRepoUrl, NON_INTERACTIVE_GIT_ENV } from '../../git/credential-auth.ts'
import { defaultGitExec, type GitExecFn } from '../../git/git-transport.ts'
import { normalizeGitSubdir, readSyncConfig, type SyncConfig } from '../../sync-config.ts'
import { syncScopeFromDir } from '../../sync-scope.ts'
import { loadSyncState } from '../../sync-state.ts'
import type { ContentHash, ManifestV2, ObjectPath, SealedBlob, SnapshotCipher, SyncProvider } from '../contracts.ts'
import { readManifestV2 } from '../model/manifest.ts'
import {
  assertValidChunkedPointer,
  detectChunkedPointer,
  SYNC_V2_CHUNKS_PREFIX,
  SYNC_V2_MAX_CHUNKED_OBJECT_BYTES,
} from '../providers/chunked-provider.ts'
import {
  GIT_DEFAULT_OBJECTS_ROOT,
  GIT_LOW_SPEED_ARGS,
  GIT_V2_DEFAULT_BRANCH,
  type GitProviderCredentials,
} from '../providers/git-provider.ts'
import { SYNC_V2_HISTORY_MANIFESTS_PREFIX, SYNC_V2_MANIFEST_KEY } from '../providers/observe.ts'
import { createProvider, type ProviderSpec } from '../providers/provider-factory.ts'
import type { SyncV2SnapshotObjects } from '../view-types.ts'
import { openHostProviderStack, resolveHostChannelCipher, resolveHostProviderSpec, type HostCredentialPort } from '../engine/host-diff.ts'
import { decodeHistoryArchive } from '../model/history-archive.ts'
import type { SnapshotObjectsRead } from '../engine/snapshot-objects.ts'
import { resolveGitV2Namespace } from '../namespace/git.ts'
import { readWorkIdentity } from '../providers/git-remote-view.ts'

/** Git v2 远端版本 ID 前缀：`v2git:<40-hex-sha>`。 */
export const SYNC_V2_GIT_VERSION_PREFIX = 'v2git:' as const
/** 对象存储（S3 / WebDAV）v2 历史清单版本 ID 前缀：`v2hist:<filename>`。 */
export const SYNC_V2_ARCHIVE_VERSION_PREFIX = 'v2hist:' as const
export { SYNC_V2_HISTORY_MANIFESTS_PREFIX }

const GIT_SHA_RE = /^[0-9a-f]{40}$/
const ARCHIVE_FILE_RE = /^v2-[0-9]{9}-[0-9TZ]+-[0-9a-f]{8}\.json$/
const COMMIT_SEP = '\u001f'
const TIMELINE_LOCK_TIMEOUT_MS = 5_000
const TIMELINE_GIT_TIMEOUT_MS = 30_000
const DEFAULT_TIMELINE_LIMIT = 50
/** 归档时间线读取并发上限（有界，避免一次打开打满 S3/WebDAV 连接）。 */
const ARCHIVE_READ_CONCURRENCY = 4

async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = next
      next += 1
      if (index >= items.length) return
      results[index] = await run(items[index]!, index)
    }
  })
  await Promise.all(workers)
  return results
}

export interface SyncV2TimelineVersion {
  readonly id: string
  readonly createdAt: string
  readonly deviceName: string
  readonly sectionCount: number
  readonly totalBytes: number
  readonly encrypted: boolean
  readonly generation: number | null
  readonly source: 'git-v2' | 'archive-v2'
}

export type RemoteTimelineListResult =
  | { readonly kind: 'ok'; readonly versions: readonly SyncV2TimelineVersion[] }
  | { readonly kind: 'unsupported'; readonly reason: string }

/** 判断一个 snapshotId 是否属于 v2 远端时间线版本。 */
export function isRemoteV2VersionId(snapshotId: string): boolean {
  return snapshotId.startsWith(SYNC_V2_GIT_VERSION_PREFIX)
    || snapshotId.startsWith(SYNC_V2_ARCHIVE_VERSION_PREFIX)
}

/** 校验并提取 `v2git:<40-hex>` 中的 commit SHA；非法返回 null。 */
export function parseGitVersionId(snapshotId: string): string | null {
  if (!snapshotId.startsWith(SYNC_V2_GIT_VERSION_PREFIX)) return null
  const sha = snapshotId.slice(SYNC_V2_GIT_VERSION_PREFIX.length)
  return GIT_SHA_RE.test(sha) ? sha : null
}

/** 校验并提取 `v2hist:<filename>` 中的历史清单文件名；非法返回 null。 */
export function parseArchiveVersionId(snapshotId: string): string | null {
  if (!snapshotId.startsWith(SYNC_V2_ARCHIVE_VERSION_PREFIX)) return null
  const file = snapshotId.slice(SYNC_V2_ARCHIVE_VERSION_PREFIX.length)
  return ARCHIVE_FILE_RE.test(file) ? file : null
}

function sha256Prefixed(bytes: Uint8Array): ContentHash {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function tryParseSealedBlob(bytes: Uint8Array): SealedBlob | null {
  if (bytes.byteLength === 0 || bytes[0] !== 0x7b) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    const rec = parsed as Record<string, unknown>
    if (
      rec['format'] === 'dcm-sync-sealed'
      && rec['formatVersion'] === 1
      && typeof rec['keyId'] === 'string'
      && typeof rec['keyVersion'] === 'number'
      && typeof rec['nonce'] === 'string'
      && typeof rec['ciphertext'] === 'string'
    ) {
      return parsed as SealedBlob
    }
    return null
  } catch {
    return null
  }
}

async function openMaybeSealedBytes(
  raw: Uint8Array,
  cipher: SnapshotCipher | null | undefined,
): Promise<{ readonly kind: 'ok'; readonly bytes: Uint8Array; readonly wasSealed: boolean } | { readonly kind: 'locked' }> {
  const sealed = tryParseSealedBlob(raw)
  if (sealed === null) return { kind: 'ok', bytes: raw, wasSealed: false }
  if (cipher === null || cipher === undefined) return { kind: 'locked' }
  try {
    const opened = await cipher.open(sealed)
    return { kind: 'ok', bytes: opened, wasSealed: true }
  } catch {
    return { kind: 'locked' }
  }
}

function projectManifestToSnapshotObjects(snapshotId: string, manifest: ManifestV2): SyncV2SnapshotObjects {
  const objects = Object.entries(manifest.objects)
    .map(([objectPath, entry]) => ({
      path: objectPath,
      hash: entry.hash,
      size: typeof entry.size === 'number' ? entry.size : null,
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return {
    snapshotId,
    createdAt: manifest.createdAt || null,
    objects,
    nonObjectSections: [],
    skipped: { redacted: 0, excluded: 0, other: 0 },
  }
}

function summarizeManifestVersion(
  id: string,
  manifest: ManifestV2,
  source: 'git-v2' | 'archive-v2',
  wasSealed: boolean,
): SyncV2TimelineVersion {
  let totalBytes = 0
  for (const entry of Object.values(manifest.objects)) {
    if (typeof entry.size === 'number' && Number.isFinite(entry.size)) totalBytes += entry.size
  }
  const encrypted = wasSealed || Object.values(manifest.sections).some((s) => s.encrypted)
  return {
    id,
    createdAt: manifest.createdAt,
    deviceName: manifest.deviceName ?? manifest.deviceId,
    sectionCount: Object.keys(manifest.sections).length,
    totalBytes,
    encrypted,
    generation: manifest.generation,
    source,
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.stat(target)
    return true
  } catch {
    return false
  }
}

/** 原始二进制读取 `git cat-file blob <spec>`，不经过 UTF-8 解码，确保二进制对象字节无损。 */
export type GitBlobReader = (workDir: string, spec: string, timeoutMs: number) => Promise<Uint8Array | null>

const defaultGitBlobReader: GitBlobReader = (workDir, spec, timeoutMs) => new Promise((resolve) => {
  const child = spawn('git', ['cat-file', 'blob', spec], {
    cwd: workDir,
    env: appendGitConfigEnv(
      { ...process.env as Record<string, string>, ...NON_INTERACTIVE_GIT_ENV },
      [['credential.helper', '']],
    ),
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const chunks: Buffer[] = []
  let settled = false
  const finish = (value: Uint8Array | null): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    resolve(value)
  }
  const timer = setTimeout(() => {
    child.kill()
    finish(null)
  }, timeoutMs)
  child.stdout.on('data', (chunk: Buffer) => { chunks.push(chunk) })
  child.on('error', () => { finish(null) })
  child.on('close', (code) => {
    if (code !== 0) {
      finish(null)
      return
    }
    finish(new Uint8Array(Buffer.concat(chunks)))
  })
})

/** 单进程 `git cat-file --batch` 批量取 blob 原始字节（替代逐提交 spawn；缺失项为 null）。 */
function defaultGitBlobBatchReader(
  workDir: string,
  specs: readonly string[],
  timeoutMs: number,
): Promise<Array<Uint8Array | null>> {
  if (specs.length === 0) return Promise.resolve([])
  return new Promise((resolve) => {
    const child = spawn('git', ['cat-file', '--batch'], {
      cwd: workDir,
      env: appendGitConfigEnv(
        { ...process.env as Record<string, string>, ...NON_INTERACTIVE_GIT_ENV },
        [['credential.helper', '']],
      ),
      stdio: ['pipe', 'pipe', 'ignore'],
    })
    const chunks: Buffer[] = []
    let settled = false
    const finish = (value: Array<Uint8Array | null>): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish(specs.map(() => null))
    }, timeoutMs)
    child.stdout.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    child.on('error', () => { finish(specs.map(() => null)) })
    child.on('close', (code) => {
      if (code !== 0) {
        finish(specs.map(() => null))
        return
      }
      const buf = Buffer.concat(chunks)
      const out: Array<Uint8Array | null> = []
      let pos = 0
      for (let index = 0; index < specs.length; index += 1) {
        if (pos >= buf.length) {
          out.push(null)
          continue
        }
        const newline = buf.indexOf(0x0a, pos)
        if (newline < 0) {
          out.push(null)
          pos = buf.length
          continue
        }
        const header = buf.subarray(pos, newline).toString('utf8').trim()
        pos = newline + 1
        const match = /^[0-9a-f]{40} blob (\d+)$/.exec(header)
        if (match === null) {
          // `<spec> missing` 等单行响应：无内容体
          if (!header.includes(' ')) pos = buf.length
          out.push(null)
          continue
        }
        const size = Number(match[1])
        if (!Number.isSafeInteger(size) || pos + size > buf.length) {
          out.push(null)
          break
        }
        out.push(new Uint8Array(buf.subarray(pos, pos + size)))
        pos += size + 1
      }
      finish(out)
    })
    child.stdin.end(specs.join('\n') + '\n')
  })
}

function objectsRootOfSubdir(subdir?: string): string {
  const checked = normalizeGitSubdir(subdir)
  const clean = checked.ok ? checked.value : ''
  return clean === '' ? GIT_DEFAULT_OBJECTS_ROOT : `${clean}/${GIT_DEFAULT_OBJECTS_ROOT}`
}

async function resolveReadableGitRef(
  exec: GitExecFn,
  workDir: string,
  branch: string,
): Promise<string | null> {
  const env = appendGitConfigEnv({ ...NON_INTERACTIVE_GIT_ENV }, [['credential.helper', '']])
  const remoteRef = `refs/remotes/origin/${branch}`
  const hasRemote = await exec('git', ['rev-parse', '--verify', '--quiet', remoteRef], {
    cwd: workDir,
    timeoutMs: TIMELINE_GIT_TIMEOUT_MS,
    env,
  })
  if (hasRemote.code === 0) return `origin/${branch}`
  const localRef = `refs/heads/${branch}`
  const hasLocal = await exec('git', ['rev-parse', '--verify', '--quiet', localRef], {
    cwd: workDir,
    timeoutMs: TIMELINE_GIT_TIMEOUT_MS,
    env,
  })
  if (hasLocal.code === 0) return branch
  return null
}

async function tryFetchGitBranch(
  exec: GitExecFn,
  workDir: string,
  branch: string,
  repoUrl?: string,
  credentials?: GitProviderCredentials,
): Promise<void> {
  if (repoUrl === undefined || repoUrl.trim() === '') return
  const env = await gitAuthEnv(repoUrl, credentials)
  await exec('git', [...GIT_LOW_SPEED_ARGS, 'fetch', '--no-progress', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], {
    cwd: workDir,
    timeoutMs: TIMELINE_GIT_TIMEOUT_MS,
    env,
  }).catch(() => undefined)
}

async function gitAuthEnv(
  repoUrl: string | undefined,
  credentials: GitProviderCredentials | undefined,
): Promise<Record<string, string>> {
  const baseEnv: Record<string, string> = { ...NON_INTERACTIVE_GIT_ENV }
  const pairs: Array<[string, string]> = [['credential.helper', '']]
  if (repoUrl !== undefined && /^https?:\/\//i.test(repoUrl) && credentials !== undefined) {
    const token = await credentials.getToken().catch(() => undefined)
    if (typeof token === 'string' && token.trim() !== '') {
      pairs.push(...credentialHeaderPairs(
        repoUrl,
        credentials.username ?? credentialUsernameForRepoUrl(repoUrl),
        token.trim(),
      ))
    }
  }
  return appendGitConfigEnv(baseEnv, pairs)
}

/**
 * 自动模式下按远端默认分支/旧 v2 分支解析有效分支；探测失败时退回本机已知分支
 * （identity 或当前 HEAD），绝不凭猜测切换命名空间。
 */
async function resolveTimelineBranch(
  options: Pick<GitTimelineOptions, 'branch' | 'repoUrl' | 'subdir' | 'workDir' | 'credentials'>,
  exec: GitExecFn,
): Promise<string | undefined> {
  const configured = options.branch?.trim() ?? ''
  if (configured !== '') return configured
  if (options.repoUrl !== undefined && options.repoUrl.trim() !== '') {
    try {
      const env = await gitAuthEnv(options.repoUrl, options.credentials)
      const identityRead = await readWorkIdentity(options.workDir)
      const identityBranch = identityRead.kind === 'ok' ? identityRead.identity.branch : undefined
      const probeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-timeline-ns-'))
      try {
        await exec('git', ['init', '-q'], { cwd: probeDir, timeoutMs: TIMELINE_GIT_TIMEOUT_MS, env })
        const resolved = await resolveGitV2Namespace({
          run: (args) => exec('git', args, { cwd: probeDir, timeoutMs: TIMELINE_GIT_TIMEOUT_MS, env }),
          repoUrl: options.repoUrl,
          objectsRoot: objectsRootOfSubdir(options.subdir),
          ...(identityBranch === undefined ? {} : { identityBranch }),
        })
        return resolved.effectiveBranch
      } finally {
        await fs.rm(probeDir, { recursive: true, force: true }).catch(() => undefined)
      }
    } catch {
      // fall through to local knowledge below
    }
  }
  const identityRead = await readWorkIdentity(options.workDir)
  if (identityRead.kind === 'ok' && identityRead.identity.branch !== '') return identityRead.identity.branch
  const head = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: options.workDir,
    timeoutMs: TIMELINE_GIT_TIMEOUT_MS,
    env: appendGitConfigEnv({ ...NON_INTERACTIVE_GIT_ENV }, [['credential.helper', '']]),
  })
  const name = head.code === 0 ? head.stdout.trim() : ''
  return name !== '' && name !== 'HEAD' ? name : undefined
}

export interface GitTimelineOptions {
  readonly workDir: string
  readonly branch?: string
  readonly subdir?: string
  readonly repoUrl?: string
  readonly credentials?: GitProviderCredentials
  readonly cipher?: SnapshotCipher | null
  readonly limit?: number
  readonly fetchRemote?: boolean
  readonly exec?: GitExecFn
  readonly readBlob?: GitBlobReader
}

/** 列出 Git `dsh-sync-v2` 分支上的远端多版本时间线（最新在前）。 */
export async function listGitV2Timeline(options: GitTimelineOptions): Promise<readonly SyncV2TimelineVersion[]> {
  const exec = options.exec ?? defaultGitExec
  const readBlob = options.readBlob ?? defaultGitBlobReader
  const branch = (await resolveTimelineBranch(options, exec)) || GIT_V2_DEFAULT_BRANCH
  const objectsRoot = objectsRootOfSubdir(options.subdir)
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? DEFAULT_TIMELINE_LIMIT)))

  return await withWorkdirLock(
    options.workDir,
    async () => {
      if (!(await pathExists(path.join(options.workDir, '.git')))) return []
      if (options.fetchRemote !== false) {
        await tryFetchGitBranch(exec, options.workDir, branch, options.repoUrl, options.credentials)
      }
      const ref = await resolveReadableGitRef(exec, options.workDir, branch)
      if (ref === null) return []

      const manifestRel = `${objectsRoot}/${SYNC_V2_MANIFEST_KEY}`
      const logRes = await exec(
        'git',
        ['log', `-n${String(limit)}`, `--format=%H${COMMIT_SEP}%aI`, ref, '--', manifestRel],
        { cwd: options.workDir, timeoutMs: TIMELINE_GIT_TIMEOUT_MS, env: await gitAuthEnv(options.repoUrl, options.credentials) },
      )
      if (logRes.code !== 0) return []

      const commits: Array<{ sha: string; commitAt: string }> = []
      for (const line of logRes.stdout.split('\n')) {
        const trimmed = line.replace(/\r$/, '').trim()
        if (trimmed === '') continue
        const sepIdx = trimmed.indexOf(COMMIT_SEP)
        const sha = (sepIdx > 0 ? trimmed.slice(0, sepIdx) : trimmed).trim()
        const commitAt = sepIdx > 0 ? trimmed.slice(sepIdx + 1).trim() : ''
        if (!GIT_SHA_RE.test(sha)) continue
        commits.push({ sha, commitAt })
      }
      const specs = commits.map((commit) => `${commit.sha}:${manifestRel}`)
      const blobs = options.readBlob === undefined
        ? await defaultGitBlobBatchReader(options.workDir, specs, TIMELINE_GIT_TIMEOUT_MS)
        : await Promise.all(specs.map((spec) => readBlob(options.workDir, spec, TIMELINE_GIT_TIMEOUT_MS)))
      const versions: SyncV2TimelineVersion[] = []
      for (let index = 0; index < commits.length; index += 1) {
        const commit = commits[index]!
        const sha = commit.sha
        const commitAt = commit.commitAt
        const id = `${SYNC_V2_GIT_VERSION_PREFIX}${sha}`
        const raw = blobs[index] ?? null
        if (raw === null) continue
        const opened = await openMaybeSealedBytes(raw, options.cipher)
        if (opened.kind === 'locked') {
          versions.push({
            id,
            createdAt: commitAt,
            deviceName: '',
            sectionCount: 0,
            totalBytes: 0,
            encrypted: true,
            generation: null,
            source: 'git-v2',
          })
          continue
        }
        const parsed = readManifestV2(opened.bytes)
        if (parsed.kind !== 'ok') continue
        versions.push(summarizeManifestVersion(id, parsed.manifest, 'git-v2', opened.wasSealed))
      }
      return versions
    },
    { timeoutMs: TIMELINE_LOCK_TIMEOUT_MS, owner: { op: 'v2-timeline', readOnly: true } },
  )
}

/** 读取指定 Git v2 远端版本 (`v2git:<sha>`) 中的可恢复对象清单。 */
export async function readGitV2VersionObjects(
  options: GitTimelineOptions & { readonly snapshotId: string },
): Promise<SnapshotObjectsRead> {
  const sha = parseGitVersionId(options.snapshotId)
  if (sha === null) return { kind: 'error', code: 'snapshot-id-invalid', detail: options.snapshotId }
  const readBlob = options.readBlob ?? defaultGitBlobReader
  const objectsRoot = objectsRootOfSubdir(options.subdir)
  const manifestRel = `${objectsRoot}/${SYNC_V2_MANIFEST_KEY}`

  return await withWorkdirLock(
    options.workDir,
    async () => {
      if (!(await pathExists(path.join(options.workDir, '.git')))) {
        return { kind: 'error', code: 'snapshot-not-found', detail: options.snapshotId }
      }
      const raw = await readBlob(options.workDir, `${sha}:${manifestRel}`, TIMELINE_GIT_TIMEOUT_MS)
      if (raw === null) {
        return { kind: 'error', code: 'snapshot-not-found', detail: options.snapshotId }
      }
      const opened = await openMaybeSealedBytes(raw, options.cipher)
      if (opened.kind === 'locked') {
        return { kind: 'error', code: 'snapshot-encrypted-locked', detail: options.snapshotId }
      }
      const parsed = readManifestV2(opened.bytes)
      if (parsed.kind !== 'ok') {
        return {
          kind: 'error',
          code: 'snapshot-manifest-corrupt',
          detail: parsed.kind === 'corrupt' ? parsed.reason : 'manifest-missing',
        }
      }
      return {
        kind: 'ok',
        data: projectManifestToSnapshotObjects(options.snapshotId, parsed.manifest),
      }
    },
    { timeoutMs: TIMELINE_LOCK_TIMEOUT_MS, owner: { op: 'v2-version-objects', readOnly: true } },
  )
}

/**
 * 沿 Git `dsh-sync-v2` 提交历史查找匹配 `(objectPath, expectedHash)` 的原始明文字节。
 * 支持明文、加密 `SealedBlob` 与分块对象（按同 commit 读回分块并校验总哈希）。
 */
export async function readGitV2ObjectBytes(
  options: GitTimelineOptions & { readonly objectPath: ObjectPath; readonly expectedHash: ContentHash },
): Promise<Uint8Array | null> {
  const exec = options.exec ?? defaultGitExec
  const readBlob = options.readBlob ?? defaultGitBlobReader
  const branch = (await resolveTimelineBranch(options, exec)) || GIT_V2_DEFAULT_BRANCH
  const objectsRoot = objectsRootOfSubdir(options.subdir)
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? DEFAULT_TIMELINE_LIMIT)))

  return await withWorkdirLock(
    options.workDir,
    async () => {
      if (!(await pathExists(path.join(options.workDir, '.git')))) return null
      const ref = await resolveReadableGitRef(exec, options.workDir, branch)
      if (ref === null) return null

      const objRel = `${objectsRoot}/${options.objectPath}`
      const logRes = await exec(
        'git',
        ['log', `-n${String(limit)}`, '--format=%H', ref, '--', objRel],
        { cwd: options.workDir, timeoutMs: TIMELINE_GIT_TIMEOUT_MS, env: await gitAuthEnv(options.repoUrl, options.credentials) },
      )
      if (logRes.code !== 0) return null

      for (const line of logRes.stdout.split('\n')) {
        const sha = line.trim()
        if (!GIT_SHA_RE.test(sha)) continue
        const raw = await readBlob(options.workDir, `${sha}:${objRel}`, TIMELINE_GIT_TIMEOUT_MS)
        if (raw === null) continue
        const opened = await openMaybeSealedBytes(raw, options.cipher)
        if (opened.kind === 'locked') continue

        const pointer = detectChunkedPointer(opened.bytes)
        if (pointer === null) {
          if (sha256Prefixed(opened.bytes) === options.expectedHash) return opened.bytes
          continue
        }
        // 分块对象：校验指针安全边界后从同 commit 读回各分块并重组
        try {
          assertValidChunkedPointer(pointer, {
            chunkKeyPrefix: SYNC_V2_CHUNKS_PREFIX,
            maxObjectBytes: SYNC_V2_MAX_CHUNKED_OBJECT_BYTES,
          })
        } catch {
          continue
        }
        if (pointer.totalHash !== options.expectedHash) continue
        const parts: Uint8Array[] = []
        let ok = true
        for (const chunk of pointer.chunks) {
          const chunkRaw = await readBlob(options.workDir, `${sha}:${objectsRoot}/${chunk.key}`, TIMELINE_GIT_TIMEOUT_MS)
          if (chunkRaw === null) {
            ok = false
            break
          }
          const chunkOpened = await openMaybeSealedBytes(chunkRaw, options.cipher)
          if (chunkOpened.kind === 'locked' || sha256Prefixed(chunkOpened.bytes) !== chunk.hash) {
            ok = false
            break
          }
          parts.push(chunkOpened.bytes)
        }
        if (!ok) continue
        const assembled = new Uint8Array(Buffer.concat(parts))
        if (sha256Prefixed(assembled) === options.expectedHash) return assembled
      }
      return null
    },
    { timeoutMs: TIMELINE_LOCK_TIMEOUT_MS, owner: { op: 'v2-object-history', readOnly: true } },
  )
}

/**
 * 按**指定提交**（`v2git:<sha>`）读取一个对象的明文原始字节。
 *
 * 与 `readGitV2ObjectBytes` 的区别：不沿历史搜索匹配 hash，只读所选版本这一刻的
 * `<objectsRoot>/<path>`（D5-B：版本归属由所选清单证明后，字节也从同一版本取）。
 * 支持明文、`SealedBlob` 与分块指针（分块按同一提交读回并核对总哈希）。
 */
export async function readGitV2VersionObjectBytes(
  options: GitTimelineOptions & {
    readonly snapshotId: string
    readonly objectPath: ObjectPath
    readonly expectedHash: ContentHash
  },
): Promise<Uint8Array | null> {
  const sha = parseGitVersionId(options.snapshotId)
  if (sha === null) return null
  const readBlob = options.readBlob ?? defaultGitBlobReader
  const objectsRoot = objectsRootOfSubdir(options.subdir)
  const objRel = `${objectsRoot}/${options.objectPath}`

  return await withWorkdirLock(
    options.workDir,
    async () => {
      if (!(await pathExists(path.join(options.workDir, '.git')))) return null
      const raw = await readBlob(options.workDir, `${sha}:${objRel}`, TIMELINE_GIT_TIMEOUT_MS)
      if (raw === null) return null
      const opened = await openMaybeSealedBytes(raw, options.cipher)
      if (opened.kind === 'locked') return null
      const pointer = detectChunkedPointer(opened.bytes)
      if (pointer === null) {
        return sha256Prefixed(opened.bytes) === options.expectedHash ? opened.bytes : null
      }
      try {
        assertValidChunkedPointer(pointer, {
          chunkKeyPrefix: SYNC_V2_CHUNKS_PREFIX,
          maxObjectBytes: SYNC_V2_MAX_CHUNKED_OBJECT_BYTES,
        })
      } catch {
        return null
      }
      if (pointer.totalHash !== options.expectedHash) return null
      const parts: Uint8Array[] = []
      for (const chunk of pointer.chunks) {
        const chunkRaw = await readBlob(options.workDir, `${sha}:${objectsRoot}/${chunk.key}`, TIMELINE_GIT_TIMEOUT_MS)
        if (chunkRaw === null) return null
        const chunkOpened = await openMaybeSealedBytes(chunkRaw, options.cipher)
        if (chunkOpened.kind === 'locked' || sha256Prefixed(chunkOpened.bytes) !== chunk.hash) return null
        parts.push(chunkOpened.bytes)
      }
      const assembled = new Uint8Array(Buffer.concat(parts))
      return sha256Prefixed(assembled) === options.expectedHash ? assembled : null
    },
    { timeoutMs: TIMELINE_LOCK_TIMEOUT_MS, owner: { op: 'v2-object-version', readOnly: true } },
  )
}

export interface ArchiveTimelineOptions {
  readonly provider: SyncProvider
  readonly cipher?: SnapshotCipher | null
  readonly limit?: number
}

/** 列出 S3 / WebDAV 远端 `history/manifests/` 归档的多版本时间线（最新在前）。 */
export async function listArchiveV2Timeline(options: ArchiveTimelineOptions): Promise<readonly SyncV2TimelineVersion[]> {
  const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? DEFAULT_TIMELINE_LIMIT)))
  const refs = await options.provider.list(SYNC_V2_HISTORY_MANIFESTS_PREFIX)
  const candidates = refs
    .filter((ref) => {
      if (!ref.key.startsWith(SYNC_V2_HISTORY_MANIFESTS_PREFIX)) return false
      const file = ref.key.slice(SYNC_V2_HISTORY_MANIFESTS_PREFIX.length)
      return ARCHIVE_FILE_RE.test(file)
    })
    .sort((a, b) => (a.key > b.key ? -1 : a.key < b.key ? 1 : 0))
    .slice(0, limit)

  const readOne = async (ref: typeof candidates[number]): Promise<SyncV2TimelineVersion | null> => {
    const file = ref.key.slice(SYNC_V2_HISTORY_MANIFESTS_PREFIX.length)
    const id = `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file}`
    let raw: Uint8Array
    try {
      raw = await options.provider.read(ref)
    } catch {
      return null
    }
    const opened = await openMaybeSealedBytes(raw, options.cipher)
    if (opened.kind === 'locked') {
      const genPart = file.slice(3, 12)
      const parsedGen = Number.parseInt(genPart, 10)
      return {
        id,
        createdAt: '',
        deviceName: '',
        sectionCount: 0,
        totalBytes: 0,
        encrypted: true,
        generation: Number.isFinite(parsedGen) ? parsedGen : null,
        source: 'archive-v2',
      }
    }
    const parsed = decodeHistoryArchive(opened.bytes)
    if (parsed.kind !== 'ok') return null
    return summarizeManifestVersion(id, parsed.archive.manifest, 'archive-v2', opened.wasSealed)
  }
  const versions = await mapBounded(candidates, ARCHIVE_READ_CONCURRENCY, readOne)
  return versions.filter((version): version is SyncV2TimelineVersion => version !== null)
}

/** 读取指定 S3 / WebDAV 历史归档版本 (`v2hist:<filename>`) 的可恢复对象清单。 */
export async function readArchiveV2VersionObjects(
  options: ArchiveTimelineOptions & { readonly snapshotId: string },
): Promise<SnapshotObjectsRead> {
  const file = parseArchiveVersionId(options.snapshotId)
  if (file === null) return { kind: 'error', code: 'snapshot-id-invalid', detail: options.snapshotId }
  const key = `${SYNC_V2_HISTORY_MANIFESTS_PREFIX}${file}`
  let raw: Uint8Array
  try {
    raw = await options.provider.read({ key })
  } catch {
    return { kind: 'error', code: 'snapshot-not-found', detail: options.snapshotId }
  }
  const opened = await openMaybeSealedBytes(raw, options.cipher)
  if (opened.kind === 'locked') {
    return { kind: 'error', code: 'snapshot-encrypted-locked', detail: options.snapshotId }
  }
  const parsed = decodeHistoryArchive(opened.bytes)
  if (parsed.kind !== 'ok') {
    return { kind: 'error', code: 'snapshot-manifest-corrupt', detail: parsed.reason }
  }
  return {
    kind: 'ok',
    data: projectManifestToSnapshotObjects(options.snapshotId, parsed.archive.manifest),
  }
}

/** 从历史归档包装里按 `(path, hash)` 取对象归档字节（provider 必须是逻辑栈：读回明文）。 */
export async function readArchiveV2ObjectBytes(options: {
  readonly provider: Pick<SyncProvider, 'read'>
  readonly snapshotId: string
  readonly objectPath: ObjectPath
  readonly expectedHash: ContentHash
}): Promise<Uint8Array | null> {
  const file = parseArchiveVersionId(options.snapshotId)
  if (file === null) return null
  let raw: Uint8Array
  try {
    raw = await options.provider.read({ key: `${SYNC_V2_HISTORY_MANIFESTS_PREFIX}${file}` })
  } catch {
    return null
  }
  const decoded = decodeHistoryArchive(raw)
  if (decoded.kind !== 'ok' || decoded.archive.legacy) return null
  const entry = decoded.archive.manifest.objects[options.objectPath]
  if (entry === undefined || entry.hash !== options.expectedHash) return null
  const archiveKey = decoded.archive.archiveKeys.get(options.objectPath)
  if (archiveKey === undefined) return null
  try {
    const bytes = await options.provider.read({ key: archiveKey })
    return sha256Prefixed(bytes) === options.expectedHash ? bytes : null
  } catch {
    return null
  }
}

export interface HostRemoteTimelineOptions {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly gitWorkdir?: string
  readonly readConfig?: (syncDir: string) => Promise<SyncConfig | null>
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  readonly limit?: number
  readonly fetchRemote?: boolean
  readonly exec?: GitExecFn
  readonly readBlob?: GitBlobReader
}

/** 宿主入口：按当前激活通道列出 Sync v2 远端多版本时间线。 */
export async function listHostRemoteV2Timeline(
  options: HostRemoteTimelineOptions,
): Promise<RemoteTimelineListResult> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return { kind: 'unsupported', reason: 'channel-unconfigured' }

  const resolvedCipher = await resolveHostChannelCipher({
    syncDir: options.syncDir,
    credentials: options.credentials,
    readConfig,
  })
  const cipher = resolvedCipher?.cipher ?? null
  // 旧清单只记 deviceId：本机设备用 sync-state.json 的人类可读名映射；未知 UUID 不冒充名字。
  const self = await loadSyncState(options.syncDir).catch(() => null)
  const resolveDeviceNames = (versions: readonly SyncV2TimelineVersion[]): SyncV2TimelineVersion[] =>
    versions.map((version) => {
      if (version.deviceName === '') return version
      if (self !== null && self.deviceId !== undefined && version.deviceName === self.deviceId) {
        return { ...version, deviceName: self.deviceName ?? '' }
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(version.deviceName)) {
        return { ...version, deviceName: '' }
      }
      return version
    })

  if (config.transport === 'git') {
    const workDir = options.gitWorkdir ?? path.join(options.syncDir, 'v2', 'work')
    const scope = syncScopeFromDir(options.syncDir)
    const versions = await listGitV2Timeline({
      workDir,
      ...(config.git?.branch === undefined ? {} : { branch: config.git.branch }),
      ...(config.git?.subdir === undefined ? {} : { subdir: config.git.subdir }),
      ...(config.git?.repoUrl === undefined ? {} : { repoUrl: config.git.repoUrl }),
      credentials: {
        getToken: async () => {
          const resolved = await options.credentials.resolve(scope.tokenRef)
          return typeof resolved?.value === 'string' && resolved.value.trim() !== '' ? resolved.value.trim() : undefined
        },
      },
      cipher,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
      ...(options.fetchRemote === undefined ? {} : { fetchRemote: options.fetchRemote }),
      ...(options.exec === undefined ? {} : { exec: options.exec }),
      ...(options.readBlob === undefined ? {} : { readBlob: options.readBlob }),
    })
    return { kind: 'ok', versions: resolveDeviceNames(versions) }
  }

  if (config.transport === 's3' || config.transport === 'webdav') {
    const spec = await resolveHostProviderSpec({
      syncDir: options.syncDir,
      credentials: options.credentials,
      readConfig,
      ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
    })
    if (spec === null) return { kind: 'unsupported', reason: 'channel-unconfigured' }
    const provider = (options.providerFactory ?? createProvider)(spec)
    if (typeof provider.connect === 'function') await provider.connect()
    const versions = await listArchiveV2Timeline({
      provider,
      cipher,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    })
    return { kind: 'ok', versions: resolveDeviceNames(versions) }
  }

  return { kind: 'unsupported', reason: `channel-timeline-unsupported:${config.transport}` }
}

/** 宿主入口：读取指定 v2 远端版本 (`v2git:<sha>` / `v2hist:...`) 的可恢复对象清单。 */
export async function readHostRemoteV2VersionObjects(
  options: HostRemoteTimelineOptions & { readonly snapshotId: string },
): Promise<SnapshotObjectsRead> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return { kind: 'error', code: 'sync-root-missing', detail: 'channel-unconfigured' }

  const resolvedCipher = await resolveHostChannelCipher({
    syncDir: options.syncDir,
    credentials: options.credentials,
    readConfig,
  })
  const cipher = resolvedCipher?.cipher ?? null

  if (options.snapshotId.startsWith(SYNC_V2_GIT_VERSION_PREFIX)) {
    const workDir = options.gitWorkdir ?? path.join(options.syncDir, 'v2', 'work')
    const subdir = config.transport === 'git' ? config.git.subdir : undefined
    return await readGitV2VersionObjects({
      workDir,
      snapshotId: options.snapshotId,
      ...(config.transport === 'git' && config.git?.branch !== undefined ? { branch: config.git.branch } : {}),
      ...(config.transport === 'git' && config.git?.repoUrl !== undefined ? { repoUrl: config.git.repoUrl } : {}),
      ...(subdir === undefined ? {} : { subdir }),
      cipher,
    })
  }

  if (options.snapshotId.startsWith(SYNC_V2_ARCHIVE_VERSION_PREFIX)) {
    if (config.transport !== 's3' && config.transport !== 'webdav') {
      return { kind: 'error', code: 'snapshot-not-found', detail: options.snapshotId }
    }
    const spec = await resolveHostProviderSpec({
      syncDir: options.syncDir,
      credentials: options.credentials,
      readConfig,
      ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
    })
    if (spec === null) return { kind: 'error', code: 'sync-root-missing', detail: 'channel-unconfigured' }
    const provider = (options.providerFactory ?? createProvider)(spec)
    if (typeof provider.connect === 'function') await provider.connect()
    return await readArchiveV2VersionObjects({
      provider,
      snapshotId: options.snapshotId,
      cipher,
    })
  }

  return { kind: 'error', code: 'snapshot-not-found', detail: options.snapshotId }
}

/** 宿主入口：从远端 v2 历史（Git 提交历史）回退读取匹配 `(objectPath, expectedHash)` 的原始明文字节。 */
export async function readHostRemoteV2ObjectBytes(
  options: HostRemoteTimelineOptions & { readonly objectPath: ObjectPath; readonly expectedHash: ContentHash },
): Promise<Uint8Array | null> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null || config.transport !== 'git') return null

  const resolvedCipher = await resolveHostChannelCipher({
    syncDir: options.syncDir,
    credentials: options.credentials,
    readConfig,
  })
  const cipher = resolvedCipher?.cipher ?? null
  const workDir = options.gitWorkdir ?? path.join(options.syncDir, 'v2', 'work')
  return await readGitV2ObjectBytes({
    workDir,
    objectPath: options.objectPath,
    expectedHash: options.expectedHash,
    ...(config.git?.branch === undefined ? {} : { branch: config.git.branch }),
    ...(config.git?.repoUrl === undefined ? {} : { repoUrl: config.git.repoUrl }),
    ...(config.git?.subdir === undefined ? {} : { subdir: config.git.subdir }),
    cipher,
  })
}

/**
 * 宿主入口：所选版本（`v2git:<sha>` / `v2hist:<file>`）的单个对象原始明文字节。
 * 取不到返回 null；调用方仍须核对 sha256（本函数内部也已核对）。
 */
export async function readHostSelectedVersionObjectBytes(
  options: HostRemoteTimelineOptions & {
    readonly snapshotId: string
    readonly objectPath: ObjectPath
    readonly expectedHash: ContentHash
  },
): Promise<Uint8Array | null> {
  const readConfig = options.readConfig ?? ((dir: string) => readSyncConfig(dir))
  const config = await readConfig(options.syncDir)
  if (config === null) return null
  const resolvedCipher = await resolveHostChannelCipher({
    syncDir: options.syncDir,
    credentials: options.credentials,
    readConfig,
  })
  const cipher = resolvedCipher?.cipher ?? null

  if (options.snapshotId.startsWith(SYNC_V2_GIT_VERSION_PREFIX)) {
    const workDir = options.gitWorkdir ?? path.join(options.syncDir, 'v2', 'work')
    const subdir = config.transport === 'git' ? config.git?.subdir : undefined
    return await readGitV2VersionObjectBytes({
      workDir,
      snapshotId: options.snapshotId,
      ...(config.transport === 'git' && config.git?.branch !== undefined ? { branch: config.git.branch } : {}),
      ...(config.transport === 'git' && config.git?.repoUrl !== undefined ? { repoUrl: config.git.repoUrl } : {}),
      objectPath: options.objectPath,
      expectedHash: options.expectedHash,
      ...(subdir === undefined ? {} : { subdir }),
      cipher,
    })
  }

  if (options.snapshotId.startsWith(SYNC_V2_ARCHIVE_VERSION_PREFIX)) {
    if (config.transport !== 's3' && config.transport !== 'webdav') return null
    const provider = await openHostProviderStack(
      options.readConfig === undefined
        ? { syncDir: options.syncDir, credentials: options.credentials, ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }) }
        : { syncDir: options.syncDir, credentials: options.credentials, readConfig: options.readConfig, ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }) },
    ).catch(() => null)
    if (provider === null) return null
    return await readArchiveV2ObjectBytes({
      provider,
      snapshotId: options.snapshotId,
      objectPath: options.objectPath,
      expectedHash: options.expectedHash,
    })
  }

  return null
}
