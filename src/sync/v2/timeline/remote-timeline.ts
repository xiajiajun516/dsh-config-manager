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
import path from 'node:path'

import { withWorkdirLock } from '../../../utils/workdir-lock.ts'
import { credentialHeaderEnv } from '../../git/credential-auth.ts'
import { defaultGitExec, type GitExecFn } from '../../git/git-transport.ts'
import { normalizeGitSubdir, readSyncConfig, type SyncConfig } from '../../sync-config.ts'
import { syncScopeFor, SYNC_DEFAULT_PROFILE, SYNC_SCOPES_DIR_NAME } from '../../sync-scope.ts'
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
import { resolveHostChannelCipher, resolveHostProviderSpec, type HostCredentialPort } from '../engine/host-diff.ts'
import type { SnapshotObjectsRead } from '../engine/snapshot-objects.ts'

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
    deviceName: manifest.deviceId,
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
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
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
  const env = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' }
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
  const env: Record<string, string> = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' }
  if (/^https?:\/\//i.test(repoUrl) && credentials !== undefined) {
    const token = await credentials.getToken().catch(() => undefined)
    if (typeof token === 'string' && token.trim() !== '') {
      Object.assign(env, credentialHeaderEnv(repoUrl, credentials.username ?? 'oauth2', token.trim()))
    }
  }
  await exec('git', [...GIT_LOW_SPEED_ARGS, 'fetch', 'origin', branch, '--no-progress'], {
    cwd: workDir,
    timeoutMs: TIMELINE_GIT_TIMEOUT_MS,
    env,
  }).catch(() => undefined)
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
  const branch = options.branch?.trim() || GIT_V2_DEFAULT_BRANCH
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
        { cwd: options.workDir, timeoutMs: TIMELINE_GIT_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' } },
      )
      if (logRes.code !== 0) return []

      const versions: SyncV2TimelineVersion[] = []
      for (const line of logRes.stdout.split('\n')) {
        const trimmed = line.replace(/\r$/, '').trim()
        if (trimmed === '') continue
        const sepIdx = trimmed.indexOf(COMMIT_SEP)
        const sha = (sepIdx > 0 ? trimmed.slice(0, sepIdx) : trimmed).trim()
        const commitAt = sepIdx > 0 ? trimmed.slice(sepIdx + 1).trim() : ''
        if (!GIT_SHA_RE.test(sha)) continue
        const id = `${SYNC_V2_GIT_VERSION_PREFIX}${sha}`
        const raw = await readBlob(options.workDir, `${sha}:${manifestRel}`, TIMELINE_GIT_TIMEOUT_MS)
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
  const branch = options.branch?.trim() || GIT_V2_DEFAULT_BRANCH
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
        { cwd: options.workDir, timeoutMs: TIMELINE_GIT_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' } },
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

  const versions: SyncV2TimelineVersion[] = []
  for (const ref of candidates) {
    const file = ref.key.slice(SYNC_V2_HISTORY_MANIFESTS_PREFIX.length)
    const id = `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file}`
    let raw: Uint8Array
    try {
      raw = await options.provider.read(ref)
    } catch {
      continue
    }
    const opened = await openMaybeSealedBytes(raw, options.cipher)
    if (opened.kind === 'locked') {
      const genPart = file.slice(3, 12)
      const parsedGen = Number.parseInt(genPart, 10)
      versions.push({
        id,
        createdAt: '',
        deviceName: '',
        sectionCount: 0,
        totalBytes: 0,
        encrypted: true,
        generation: Number.isFinite(parsedGen) ? parsedGen : null,
        source: 'archive-v2',
      })
      continue
    }
    const parsed = readManifestV2(opened.bytes)
    if (parsed.kind !== 'ok') continue
    versions.push(summarizeManifestVersion(id, parsed.manifest, 'archive-v2', opened.wasSealed))
  }
  return versions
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
}

export interface HostRemoteTimelineOptions {
  readonly syncDir: string
  readonly credentials: HostCredentialPort
  readonly gitWorkdir?: string
  readonly readConfig?: (syncDir: string) => Promise<SyncConfig | null>
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  readonly limit?: number
  readonly fetchRemote?: boolean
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

  if (config.transport === 'git') {
    const workDir = options.gitWorkdir ?? path.join(options.syncDir, 'v2', 'work')
    const profile = path.basename(path.dirname(options.syncDir)) === SYNC_SCOPES_DIR_NAME
      ? path.basename(options.syncDir)
      : SYNC_DEFAULT_PROFILE
    const scope = syncScopeFor(path.dirname(options.syncDir), profile)
    const versions = await listGitV2Timeline({
      workDir,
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
    })
    return { kind: 'ok', versions }
  }

  if (config.transport === 's3' || config.transport === 'webdav') {
    const spec = await resolveHostProviderSpec({
      syncDir: options.syncDir,
      credentials: options.credentials,
      readConfig,
    })
    if (spec === null) return { kind: 'unsupported', reason: 'channel-unconfigured' }
    const provider = (options.providerFactory ?? createProvider)(spec)
    if (typeof provider.connect === 'function') await provider.connect()
    const versions = await listArchiveV2Timeline({
      provider,
      cipher,
      ...(options.limit === undefined ? {} : { limit: options.limit }),
    })
    return { kind: 'ok', versions }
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
    ...(config.git?.subdir === undefined ? {} : { subdir: config.git.subdir }),
    cipher,
  })
}
