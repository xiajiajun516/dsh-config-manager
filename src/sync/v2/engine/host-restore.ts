/**
 * A9 的 host 侧恢复执行器（WS-H）：把本机某个对象回退到指定 hash 的字节。
 *
 * ## 锁：由注入的 `SyncV2LockScope` 执行（T4A）
 *
 * 路由写门持有的 GLOBAL 上下文经 ALS 绑定后，`withMutationGate` 走 `lockScope.runExclusive`
 * 复用同一 token；若从路由外直接调用则由它真取 GLOBAL，拿不到即按锁忙失败；缺省无 scope
 * 时显式 fail-closed（不再有直通空壳）。
 *
 * ## 写路径
 *
 * `readObjectBytes`（本机快照）取字节 → 写临时 blob → 组**单动作** `RestorePlan`
 * （`fileRestore`）→ `executeRestorePlan`（复用 v1 的 `savePreRestore` + `writeHome` 原子写）
 * → 读回算 sha256 校验；失败回写旧字节。范围限制见 `docs/known-issues/known-limits.md`。
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import { SECTION_JSON_PATHS } from '../../../schema/section-registry.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { ContentHash, ObjectPath } from '../contracts.ts'
import type { SyncProvider } from '../contracts.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import { SyncV2NotFoundError } from '../view-types.ts'
import type {
  SyncV2RestoreBatchItem,
  SyncV2RestoreBatchRequest,
  SyncV2RestoreBatchResult,
  SyncV2RestoreCopy,
  SyncV2RestoreResult,
  SyncV2RestoreSafetyCopy,
} from '../view-types.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import { applyJsonSectionPayload } from './executor.ts'
import { createHostRemoteReader } from './host-diff.ts'
import type { HostCredentialPort } from './host-diff.ts'
import { readHostRemoteV2ObjectBytes } from '../timeline/remote-timeline.ts'
import { createSyncV2LocalReaders } from './local-readers.ts'
import { SyncV2SourceError } from './sources.ts'
import { executeRestorePlan, makeRestoreExecutor } from '../../../core/restore/exec.ts'
import { canonicalJsonBytes } from './section-scan.ts'
import { createLocalObjectIndex } from './local-object-index.ts'
import type { LocalObjectIndex } from './local-object-index.ts'
import { createSyncV2VersionCatalog, createUnavailableRemoteCommitTreeSource } from './version-catalog.ts'
import type { PinnedRemoteCommitTreeSource } from './version-catalog.ts'
import { resolveObjectPath } from './object-path-resolver.ts'
import { ABSOLUTE_OBJECT_PREFIX, createAbsoluteAreaAuthority } from './absolute-area-authority.ts'
import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { SyncV2LockScope } from '../repair-contracts.ts'
import {
  computeRestoreCopyPlanId,
  createRestoreCopy,
  listRestoreCopyMetas,
  pruneRestoreCopies,
  readRestoreCopy,
} from '../state/restore-copy-store.ts'
import { firstUnmatchedSelectionItem, readVersionSelection } from './version-selection.ts'
import { readHostSelectedVersionObjectBytes } from '../timeline/remote-timeline.ts'

/** 只依赖 `host.fs` 的这四个方法（home-relative）；其余字段不碰。 */
export interface HostRestoreFs {
  readFile(relPath: string): Promise<Uint8Array>
  writeFile(relPath: string, data: Uint8Array): Promise<void>
  remove(relPath: string): Promise<void>
  exists(relPath: string): Promise<boolean>
}

export interface HostRestoreOptions {
  readonly fs: HostRestoreFs
  /**
   * BUG-17：按对象路径取「该对象所属分区自己的门面」。
   *
   * `pluginData` / `pluginAssets` 的根是**系统 home**（`sectionFileRoot() === 'osHome'`），
   * 其余分区是 `$DSH_HOME`。只拿一个 `fs` 去恢复，会把 osHome 分区的对象写进 `$DSH_HOME`
   * ——看起来成功、实际写错位置（审计 BUG-17 的形态）。根选择只走 `core/backup.ts` 的
   * `sectionFileRoot` / `fsForSection`：调用方知道分区，就按分区注入这里。
   *
   * 缺省 = 旧行为（一律用 `fs`），保持既有调用方不变；**新增调用方必须注入**。
   */
  readonly fsForPath?: (path: ObjectPath) => HostRestoreFs
  /**
   * 系统 home 根（osHome 分区）的门面覆盖；缺省优先用 `options.host.homeFs`，
   * 再回退 `options.fsForPath`。两者都没有时对 osHome 路径显式报 `restore-write-failed`，
   * 绝不退回 `fs`（$DSH_HOME 根）写错位置。
   */
  readonly homeFs?: HostRestoreFs
  /** `$DSH_HOME` 绝对路径（`makeRestoreExecutor` 的 `absPath` 与 profile 目录推导用）。 */
  readonly homeDir: string
  readonly profile: string
  /** 同步根：优先从 `<syncDir>/snapshots/*` 与 ledger 对象库取字节；事务目录落 `<syncDir>/v2/restore-tx/`。 */
  readonly syncDir: string
  readonly now?: () => number
  /** 可选：注入后支持 JSON 分区对象（如 `settings.json`）结构化恢复。 */
  readonly adapters?: readonly ConfigAdapter<unknown>[]
  /** 可选：配合 `adapters` 执行 JSON 分区导出与写回。 */
  readonly host?: HostContext
  /** 可选：注入后支持远端 `provider.read` 作为本机快照与 ledger 之后的第二字节来源。 */
  readonly credentials?: HostCredentialPort
  readonly gitWorkdir?: string
  /** 测试注入：远端读源构造 provider 用（生产缺省 createProvider）。 */
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  /** T2：canonical 本机事实源（生产由宿主注入；缺省按 host/adapter 构造）。 */
  readonly localObjectIndex?: LocalObjectIndex
  /** 系统 home 覆盖（测试用；缺省取 `host.osHomeDir ?? homedir()`）。 */
  readonly osHomeDir?: string
  /** T2 VersionCatalog 远端固定 pin 树证据源（T1 接线时注入）。 */
  readonly remoteCommitTree?: PinnedRemoteCommitTreeSource
  /** 测试/自定义注入：远端对象字节读取器（优先级高于基于 credentials 的默认远端读源）。 */
  readonly readRemoteObjectBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>
  /** T4A：GLOBAL 锁作用域；`withMutationGate` 由它执行（同链已持则复用，缺省 fail-closed）。 */
  readonly lockScope?: SyncV2LockScope
}

export interface HostRestore {
  /**
   * 恢复单个对象。`preverified` 表示调用方（engine 的版本源）已在同一写门内完成归属校验，
   * 本层不再重复读一遍 VersionCatalog；`snapshotId` 表示按该版本清单校验并优先从该版本取字节。
   */
  restoreVersion(
    path: ObjectPath,
    hash: ContentHash,
    options?: { readonly preverified?: boolean; readonly snapshotId?: string },
  ): Promise<SyncV2RestoreResult>
  /** D6-B：单写门内批量恢复；整批证据校验失败时零写入，逐项失败不中断。 */
  restoreVersions(
    request: SyncV2RestoreBatchRequest,
    onItem?: (item: SyncV2RestoreBatchItem, done: number, total: number) => void,
  ): Promise<SyncV2RestoreBatchResult>
  /** D3-A：列出保留中的安全副本（含当前盘面算出的退回 planId）。 */
  listRestoreCopies(): Promise<readonly SyncV2RestoreCopy[]>
  /** D3-A：按 planId 退回一份安全副本（存在则写回，原本不存在则删除）。 */
  applyRestoreCopy(token: string, planId: string): Promise<{
    readonly token: string
    readonly path: ObjectPath
    readonly action: 'reverted' | 'removed' | 'noop'
    readonly safetyCopy: SyncV2RestoreSafetyCopy | null
  }>
  /** 精确撤销删除：校验本机当前字节精确匹配 `expectedHash`，留存安全副本后删除。 */
  removeLocalObject(path: ObjectPath, expectedHash: ContentHash): Promise<void>
  /** T4A：由注入的 `SyncV2LockScope` 执行（同链复用/否则真取 GLOBAL；无 scope fail-closed）。 */
  withMutationGate: <T>(operation: string, run: () => Promise<T>) => Promise<T>
}

const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function jsonSectionOf(path: ObjectPath): SectionId | null {
  for (const [sectionId, rel] of Object.entries(SECTION_JSON_PATHS)) {
    if (rel === path) return sectionId as SectionId
  }
  return null
}

/**
 * 构造 host 恢复执行器。依赖收窄到 `fs` 四个方法 + 三个路径字段，不 import
 * `ConfigManagerHostContext`；`makeRestoreExecutor` 需要的其余宿主字段在 fileRestore 分支
 * 不会被执行到（只走 exists/savePreRestore/writeHome）。
 */
export function makeHostRestoreVersion(options: HostRestoreOptions): HostRestore {
  const now = options.now ?? Date.now
  const readers = createSyncV2LocalReaders({ syncDir: options.syncDir, ...(options.now === undefined ? {} : { now: options.now }) })
  const ledger = createSyncV2Ledger({ syncDir: options.syncDir })
  const indexHost: HostContext = options.host ?? ({
    homeDir: options.homeDir,
    osHomeDir: options.osHomeDir ?? homedir(),
    profile: options.profile,
  } as HostContext)
  const localIndex = options.localObjectIndex ?? createLocalObjectIndex({
    host: indexHost,
    adapters: options.adapters ?? [],
  })
  const absoluteAreas = createAbsoluteAreaAuthority(options.host ?? indexHost)
  const assertSafePath = (path: ObjectPath): void => {
    if (path === '@abs' || path.startsWith(ABSOLUTE_OBJECT_PREFIX)) {
      if (absoluteAreas.resolve(path) === null) {
        throw new SyncV2SourceError('version-record-invalid', 'unsafe object path (reserved)')
      }
      return
    }
    const resolved = resolveObjectPath(path)
    if (!resolved.ok) {
      throw new SyncV2SourceError('version-record-invalid', `unsafe object path (${resolved.reason})`)
    }
  }
  const versionCatalog = createSyncV2VersionCatalog({
    syncDir: options.syncDir,
    readers,
    ledger,
    remoteCommitTree: options.remoteCommitTree ?? createUnavailableRemoteCommitTreeSource(),
  })
  const adapterById = new Map<SectionId, ConfigAdapter<unknown>>()
  for (const adapter of options.adapters ?? []) adapterById.set(adapter.id, adapter)

  const remoteRead: ((path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>) | null =
    options.readRemoteObjectBytes
    ?? (options.credentials !== undefined
      ? createHostRemoteReader({
          syncDir: options.syncDir,
          credentials: options.credentials,
          ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
          ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
        }).readObjectBytes
      : null)

  interface ResolvedTarget {
    readonly fs: HostRestoreFs
    readonly rel: string
  }

  /**
   * 从同一个 `ObjectPathResolution` 得到「目标门面 + 解码后的磁盘相对路径」：
   * - `@$/rel` / 其余 dshHome 分区 → `options.fs`（`$DSH_HOME` 根），rel 为解码后的路径；
   * - 裸 pluginData / pluginAssets / sharedAgents → 系统 home 门面（`homeFs`/`host.homeFs`），
   *   绝不把 `@$/...` 或 `pluginData/...` 字面量拼进 osHome 根。
   */
  const targetOf = (path: ObjectPath): ResolvedTarget => {
    if (path === '@abs' || path.startsWith(ABSOLUTE_OBJECT_PREFIX)) {
      const target = absoluteAreas.resolve(path)
      if (target === null) {
        throw new SyncV2SourceError('version-record-invalid', 'unsafe object path (reserved)')
      }
      return { fs: target.fs as HostRestoreFs, rel: target.rel }
    }
    const resolved = resolveObjectPath(path)
    if (!resolved.ok) {
      throw new SyncV2SourceError('version-record-invalid', `unsafe object path (${resolved.reason})`)
    }
    if (resolved.root === 'dshHome') {
      return { fs: options.fs, rel: resolved.diskRelativePath }
    }
    const osFs = options.homeFs ?? options.host?.homeFs ?? options.fsForPath?.(path)
    if (osFs === undefined) {
      throw new SyncV2SourceError('restore-write-failed', `osHome filesystem unavailable for ${path}`)
    }
    return { fs: osFs, rel: resolved.diskRelativePath }
  }

  // 只给 fileRestore 分支用得到的那一小块；其余字段缺失不会在该分支被读取。
  const restoreHost = {
    fs: options.fs,
    homeDir: options.homeDir,
    profile: options.profile,
    msg: () => '',
  } as unknown as HostContext

  async function resolveBytes(
    path: ObjectPath,
    hash: ContentHash,
    snapshotId?: string,
  ): Promise<Uint8Array | null> {
    // D5-B：带所选版本时优先从该版本直读取字节（v2git 按提交、v2hist 按归档对象索引）。
    if (snapshotId !== undefined && (snapshotId.startsWith('v2git:') || snapshotId.startsWith('v2hist:'))) {
      const selected = await readHostSelectedVersionObjectBytes({
        syncDir: options.syncDir,
        credentials: options.credentials ?? { resolve: async () => undefined },
        ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
        snapshotId,
        objectPath: path,
        expectedHash: hash,
      }).catch(() => null)
      if (selected !== null) {
        if (sha256Hex(selected) !== hash.slice('sha256:'.length)) {
          throw new SyncV2SourceError('object-bytes-unusable', `${path}@${hash}: selected version bytes checksum mismatch`)
        }
        return selected
      }
    }
    // 本机快照读不出（损坏 / 旧代际 / 加密锁定）不得阻断「改用远端已有那份已校验字节」：
    // 本地读入器在「有任何一份不可读快照且没找到匹配」时会抛 object-bytes-undetermined；
    // 先记下该失败，继续按 ledger → 远端 provider → 远端历史 的既有顺序找；全都没有时才如实抛。
    let localError: unknown = null
    try {
      const local = await readers.readObjectBytes(path, hash)
      if (local !== null) return local
    } catch (error) {
      localError = error
    }
    const fromLedger = await ledger.readBlob(hash)
    if (fromLedger !== null) return fromLedger
    let remoteError: unknown = null
    if (remoteRead !== null) {
      let fromRemote: Uint8Array | null = null
      try {
        fromRemote = await remoteRead(path, hash)
      } catch (error) {
        remoteError = error
      }
      if (fromRemote !== null) {
        if (sha256Hex(fromRemote) !== hash.slice('sha256:'.length)) {
          throw new SyncV2SourceError('object-bytes-unusable', `${path}@${hash}: remote bytes checksum mismatch`)
        }
        return fromRemote
      }
    }
    if (options.credentials !== undefined) {
      const fromHistory = await readHostRemoteV2ObjectBytes({
        syncDir: options.syncDir,
        credentials: options.credentials,
        ...(options.gitWorkdir === undefined ? {} : { gitWorkdir: options.gitWorkdir }),
        objectPath: path,
        expectedHash: hash,
      }).catch(() => null)
      if (fromHistory !== null) {
        if (sha256Hex(fromHistory) !== hash.slice('sha256:'.length)) {
          throw new SyncV2SourceError('object-bytes-unusable', `${path}@${hash}: remote history bytes checksum mismatch`)
        }
        return fromHistory
      }
    }
    if (localError !== null) throw localError
    if (remoteError !== null) throw remoteError
    return null
  }

  async function rollback(target: ResolvedTarget, previous: Uint8Array | null): Promise<void> {
    if (previous === null) {
      await target.fs.remove(target.rel)
      return
    }
    await target.fs.writeFile(target.rel, previous)
  }

  async function restoreJsonSection(
    section: SectionId,
    path: ObjectPath,
    hash: ContentHash,
    bytes: Uint8Array,
  ): Promise<SyncV2RestoreResult> {
    const adapter = adapterById.get(section)
    if (adapter === undefined || options.host === undefined) {
      throw new SyncV2SourceError('restore-write-failed', `json section object cannot be restored without adapter/host: ${path}`)
    }
    const currentExported = await adapter.export(options.host, { includeSecrets: false })
    const currentBytes = currentExported.data === undefined ? null : canonicalJsonBytes(currentExported.data)
    const currentHash = currentBytes === null ? null : hashBytes(currentBytes)

    // 同时按原始字节与规范化 JSON 判定 noop（快照 JSON 与导出规范 JSON 可能仅空白不同）。
    let targetCanonicalHash: ContentHash | null = null
    try {
      targetCanonicalHash = hashBytes(canonicalJsonBytes(JSON.parse(new TextDecoder().decode(bytes))))
    } catch {
      targetCanonicalHash = null
    }
    if (currentHash !== null && (currentHash === hash || (targetCanonicalHash !== null && currentHash === targetCanonicalHash))) {
      return { path, hash, action: 'noop', safetyCopy: null }
    }

    // D3-A：统一副本布局（existed=false 也留凭证 —— 退回语义是「删除本次新建的对象」）。
    const safetyCopy = await createRestoreCopy({
      syncDir: options.syncDir,
      path,
      existed: currentBytes !== null,
      beforeBytes: currentBytes,
      targetHash: hash,
      nowMs: now(),
    })

    try {
      await applyJsonSectionPayload(adapter, options.host, section, bytes, currentHash)
    } catch (error) {
      throw new SyncV2SourceError(
        'restore-write-failed',
        `${path}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    let afterBytes: Uint8Array | null = null
    try {
      const afterExported = await adapter.export(options.host, { includeSecrets: false })
      afterBytes = afterExported.data === undefined ? null : canonicalJsonBytes(afterExported.data)
    } catch {
      afterBytes = null
    }
    const afterHash = afterBytes === null ? null : hashBytes(afterBytes)
    if (afterHash !== hash && (targetCanonicalHash === null || afterHash !== targetCanonicalHash)) {
      if (currentBytes !== null) {
        try {
          await applyJsonSectionPayload(adapter, options.host, section, currentBytes, afterHash)
        } catch (rollbackError) {
          throw new SyncV2SourceError(
            'restore-write-failed',
            `${path}: rollback after verify failure failed: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`,
          )
        }
      }
      throw new SyncV2SourceError('restore-verify-failed', `${path}: hash mismatch after write`)
    }
    return { path, hash, action: 'restored', safetyCopy }
  }

  function throwSelectionError(code: string, detail?: string): never {
    if (code === 'snapshot-not-found' || code === 'sync-root-missing') {
      throw new SyncV2NotFoundError(`selected snapshot not found: ${detail ?? code}`)
    }
    if (code === 'snapshot-id-invalid' || code === 'snapshot-manifest-corrupt' || code === 'snapshot-manifest-foreign') {
      throw new SyncV2SourceError('version-record-invalid', detail ?? code)
    }
    throw new SyncV2SourceError('version-undetermined', detail ?? code)
  }

  async function assertSelectedVersionItem(snapshotId: string, path: ObjectPath, hash: ContentHash): Promise<void> {
    const selection = await readVersionSelection({
      syncDir: options.syncDir,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      snapshotId,
    })
    if (selection.kind !== 'ok') throwSelectionError(selection.code, selection.detail)
    if (selection.objects.get(path) !== hash) {
      throw new SyncV2NotFoundError(`${path}: not in selected version ${snapshotId}`)
    }
  }

  /** 把已知字节写到目标路径：JSON 分区走适配器，文件类走 v1 执行器；返回统一结果。 */
  async function writeObjectBytes(path: ObjectPath, hash: ContentHash, bytes: Uint8Array): Promise<SyncV2RestoreResult> {
    const jsonSection = jsonSectionOf(path)
    if (jsonSection !== null) {
      if (adapterById.get(jsonSection) === undefined || options.host === undefined) {
        throw new SyncV2SourceError('restore-write-failed', `json section object cannot be restored without adapter/host: ${path}`)
      }
      return await restoreJsonSection(jsonSection, path, hash, bytes)
    }

    // BUG-17 / T2：noop 判定、写入与写后校验都必须读**该分区自己的根**与解码后的磁盘路径；
    // 读错根会在 osHome / @$/ 分区上恒判「不存在」或写错位置，看似成功却静默丢数据。
    const target = targetOf(path)
    const existed = await target.fs.exists(target.rel)
    const previous = existed ? new Uint8Array(await target.fs.readFile(target.rel)) : null
    if (previous !== null && sha256Hex(previous) === hash.slice('sha256:'.length)) {
      return { path, hash, action: 'noop', safetyCopy: null }
    }

    // D3-A：安全副本先落盘（统一布局），token 即目录名；新对象也返回凭证（退回 = 删除）。
    const safetyCopy = await createRestoreCopy({
      syncDir: options.syncDir,
      path,
      existed,
      beforeBytes: previous,
      targetHash: hash,
      nowMs: now(),
    })
    const txDir = join(options.syncDir, 'v2', 'restore-tmp', `${now()}-${randomUUID()}`)
    await mkdir(join(txDir, 'blobs'), { recursive: true })
    const blobRel = 'blobs/object'
    await writeFile(join(txDir, blobRel), bytes)

    try {
      const executor = makeRestoreExecutor(
        txDir,
        { ...restoreHost, fs: target.fs } as unknown as HostContext,
        options.profile,
      )
      const report = await executeRestorePlan({
        snapshotId: 'sync-v2-restore',
        createdAt: new Date(now()).toISOString(),
        sourceZip: '',
        actions: [{ kind: 'fileRestore', description: path, target: target.rel, blobPath: blobRel }],
        summary: {
          hostFileRestores: 0,
          hostFileRemoves: 0,
          pluginRemoves: 0,
          pluginInstalls: 0,
          fileRestores: 1,
          fileRemoves: 0,
          credentialHints: 0,
          skips: 0,
        },
        pluginBaselineConfirmed: false,
      }, executor)

      if (report.failed.length > 0 || !report.restored.includes(target.rel)) {
        await rollback(target, previous)
        throw new SyncV2SourceError(
          'restore-write-failed',
          `${path}: ${report.failed.map((entry) => entry.reason).join('; ') || 'not-restored'}`,
        )
      }

      const written = new Uint8Array(await target.fs.readFile(target.rel))
      if (sha256Hex(written) !== hash.slice('sha256:'.length)) {
        await rollback(target, previous)
        throw new SyncV2SourceError('restore-verify-failed', `${path}: hash mismatch after write`)
      }
      return { path, hash, action: 'restored', safetyCopy }
    } finally {
      // 执行器自己的 pre-restore 副本与临时 blob 随事务目录清理；可见副本在上面的统一目录里。
      await rm(txDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  async function restoreVersion(
    path: ObjectPath,
    hash: ContentHash,
    restoreOptions?: { readonly preverified?: boolean; readonly snapshotId?: string },
  ): Promise<SyncV2RestoreResult> {
    assertSafePath(path)
    if (!HASH_SHAPE.test(hash)) {
      throw new SyncV2SourceError('version-record-invalid', `${hash} is not a content hash`)
    }
    if (restoreOptions?.snapshotId !== undefined) {
      await assertSelectedVersionItem(restoreOptions.snapshotId, path, hash)
    } else if (restoreOptions?.preverified !== true) {
      versionCatalog.clearCache()
      const ownership = await versionCatalog.resolve(path, hash)
      if (ownership.kind === 'absent') {
        if (ownership.retentionExpired === true) {
          throw new SyncV2SourceError(
            'version-not-retained',
            `${path}@${hash}: not in retained version catalog (outside retention or never existed)`,
          )
        }
        throw new SyncV2SourceError('version-record-invalid', `${path}@${hash}: no version ownership evidence`)
      }
      if (ownership.kind === 'undetermined') {
        throw new SyncV2SourceError('version-undetermined', ownership.reason)
      }
    }
    const preflight = await localIndex.query(path)
    if (preflight.kind === 'invalid-path') {
      throw new SyncV2SourceError('version-record-invalid', `unsafe object path (${preflight.reason})`)
    }
    if (preflight.kind === 'inaccessible') {
      throw new SyncV2SourceError(
        'version-record-invalid',
        `${path}: local path inaccessible (${preflight.reason})`,
      )
    }
    if (preflight.kind === 'scan-failed') {
      throw new SyncV2SourceError('object-bytes-undetermined', `${path}: ${preflight.reason}`)
    }

    await pruneRestoreCopies({ syncDir: options.syncDir, nowMs: now() }).catch(() => undefined)
    const bytes = await resolveBytes(path, hash, restoreOptions?.snapshotId)
    if (bytes === null) {
      // 归属已经说过「有这一版」，这里取不到就是不一致：如实报读不出，绝不写空。
      throw new SyncV2SourceError('object-bytes-undetermined', `${path}@${hash}`)
    }
    return await writeObjectBytes(path, hash, bytes)
  }

  function errorCodeOf(error: unknown): string {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    return typeof code === 'string' && code !== '' ? code : 'restore-failed'
  }

  async function expectedCurrentMatches(path: ObjectPath, expected: ContentHash | null): Promise<boolean> {
    const observation = await localIndex.query(path)
    if (observation.kind === 'found') return expected === observation.hash
    if (observation.kind === 'not-found') return expected === null
    throw new SyncV2SourceError('version-precondition-failed', `${path}: local state unreadable (${observation.kind})`)
  }

  async function restoreVersions(
    request: SyncV2RestoreBatchRequest,
    onItem?: (item: SyncV2RestoreBatchItem, done: number, total: number) => void,
  ): Promise<SyncV2RestoreBatchResult> {
    const selection = await readVersionSelection({
      syncDir: options.syncDir,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      snapshotId: request.snapshotId,
    })
    if (selection.kind !== 'ok') throwSelectionError(selection.code, selection.detail)
    const unmatched = firstUnmatchedSelectionItem(selection, request.items)
    if (unmatched !== null) {
      throw new SyncV2NotFoundError(`${unmatched}: not in selected version ${request.snapshotId}`)
    }
    for (const item of request.items) {
      assertSafePath(item.path)
      if (!HASH_SHAPE.test(item.hash)) {
        throw new SyncV2SourceError('version-record-invalid', `${item.hash} is not a content hash`)
      }
      if (item.expectedCurrentHash !== undefined && item.expectedCurrentHash !== null && !HASH_SHAPE.test(item.expectedCurrentHash)) {
        throw new SyncV2SourceError('version-record-invalid', `${item.expectedCurrentHash} is not a content hash`)
      }
    }
    await pruneRestoreCopies({ syncDir: options.syncDir, nowMs: now() }).catch(() => undefined)

    const results: SyncV2RestoreBatchItem[] = []
    let restored = 0
    let noop = 0
    let failed = 0
    for (const item of request.items) {
      let entry: SyncV2RestoreBatchItem
      try {
        if (item.expectedCurrentHash !== undefined) {
          if (!(await expectedCurrentMatches(item.path, item.expectedCurrentHash))) {
            throw new SyncV2SourceError('version-precondition-failed', `${item.path}: current hash changed`)
          }
        }
        const bytes = await resolveBytes(item.path, item.hash, request.snapshotId)
        if (bytes === null) throw new SyncV2SourceError('object-bytes-undetermined', `${item.path}@${item.hash}`)
        const written = await writeObjectBytes(item.path, item.hash, bytes)
        entry = { path: item.path, hash: item.hash, action: written.action, safetyCopy: written.safetyCopy }
        if (written.action === 'restored') restored += 1
        else noop += 1
      } catch (error) {
        const failure: SyncV2RestoreBatchItem = {
          path: item.path,
          hash: item.hash,
          action: 'failed',
          safetyCopy: null,
          reason: errorCodeOf(error),
        }
        entry = failure
        failed += 1
      }
      results.push(entry)
      onItem?.(entry, results.length, request.items.length)
    }
    return { snapshotId: request.snapshotId, items: results, restored, noop, failed }
  }

  async function currentObjectState(path: ObjectPath): Promise<{ state: string; hash: ContentHash | null; readable: boolean }> {
    const observation = await localIndex.query(path)
    if (observation.kind === 'found') return { state: `hash:${observation.hash}`, hash: observation.hash, readable: true }
    if (observation.kind === 'not-found') return { state: 'absent', hash: null, readable: true }
    return { state: `unreadable:${observation.kind}`, hash: null, readable: false }
  }

  async function listRestoreCopies(): Promise<readonly SyncV2RestoreCopy[]> {
    const metas = await listRestoreCopyMetas(options.syncDir)
    const copies: SyncV2RestoreCopy[] = []
    for (const meta of metas) {
      const current = await currentObjectState(meta.path)
      copies.push({
        token: meta.token,
        createdAt: meta.createdAt,
        path: meta.path,
        existed: meta.existed,
        beforeHash: meta.beforeHash,
        targetHash: meta.targetHash,
        planId: computeRestoreCopyPlanId(meta, current.state),
      })
    }
    return copies
  }

  async function applyRestoreCopy(
    token: string,
    planId: string,
  ): Promise<{ token: string; path: ObjectPath; action: 'reverted' | 'removed' | 'noop'; safetyCopy: SyncV2RestoreSafetyCopy | null }> {
    const copy = await readRestoreCopy(options.syncDir, token)
    const current = await currentObjectState(copy.path)
    if (!current.readable) {
      throw new SyncV2SourceError('object-bytes-undetermined', `${copy.path}: local state unreadable`)
    }
    const expectedPlanId = computeRestoreCopyPlanId(copy, current.state)
    if (planId !== expectedPlanId) {
      throw Object.assign(new Error('restore-copy-plan-changed'), { code: 'restore-copy-plan-changed' })
    }
    if (!copy.existed) {
      // 原对象不存在：退回 = 删除本次新建的对象；仅当盘面仍是恢复后的那份内容才删。
      if (current.hash !== copy.targetHash) {
        throw Object.assign(new Error('restore-copy-plan-changed'), { code: 'restore-copy-plan-changed' })
      }
      await removeLocalObject(copy.path, copy.targetHash)
      return { token: copy.token, path: copy.path, action: 'removed', safetyCopy: null }
    }
    if (copy.beforeHash === null || copy.beforeBytes === null) {
      throw Object.assign(new Error('restore-copy-corrupt'), { code: 'restore-copy-corrupt' })
    }
    const written = await writeObjectBytes(copy.path, copy.beforeHash, copy.beforeBytes)
    return {
      token: copy.token,
      path: copy.path,
      action: written.action === 'noop' ? 'noop' : 'reverted',
      safetyCopy: written.safetyCopy,
    }
  }

  async function removeLocalObject(path: ObjectPath, expectedHash: ContentHash): Promise<void> {
    assertSafePath(path)
    if (!HASH_SHAPE.test(expectedHash)) {
      throw new SyncV2SourceError('version-record-invalid', `${expectedHash} is not a content hash`)
    }
    const jsonSection = jsonSectionOf(path);
    if (jsonSection !== null) {
      // JSON 分区没有原始文件可删：经该分区适配器的结构化清空路径（settings 回默认值 /
      // patch 行移除 / workspace 记录删除 / 插件卸载等）。先按导出的规范字节复核当前版本，
      // 再留 pre-restore 安全副本，最后调 clearLocal；绝不退回裸文件删除。
      const adapter = adapterById.get(jsonSection);
      if (adapter === undefined || options.host === undefined) {
        throw new SyncV2SourceError('restore-write-failed', `json section object cannot be deleted without adapter/host: ${path}`);
      }
      if (typeof adapter.clearLocal !== 'function') {
        throw new SyncV2SourceError(
          'restore-write-failed',
          `json section object cannot be deleted: adapter ${jsonSection} does not support structured local clear: ${path}`,
        );
      }
      const currentExported = await adapter.export(options.host, { includeSecrets: false });
      const currentBytes = currentExported.data === undefined ? null : canonicalJsonBytes(currentExported.data);
      const currentHash = currentBytes === null ? null : hashBytes(currentBytes);
      if (currentHash !== expectedHash) {
        throw new SyncV2SourceError(
          'version-precondition-failed',
          `${path} expected ${expectedHash}, found ${currentHash ?? 'absent'}`,
        );
      }
      if (currentBytes !== null) {
        await createRestoreCopy({
          syncDir: options.syncDir,
          path,
          existed: true,
          beforeBytes: currentBytes,
          targetHash: expectedHash,
          nowMs: now(),
        })
      }
      try {
        await adapter.clearLocal(options.host);
      } catch (error) {
        throw new SyncV2SourceError(
          'restore-write-failed',
          `${path}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return;
    }
    // BUG-17 / T2：删除前的存在/内容复核与移除同样必须读该分区自己的根与解码后的磁盘路径。
    const observation = await localIndex.query(path)
    if (observation.kind === 'invalid-path') {
      throw new SyncV2SourceError('version-record-invalid', `unsafe object path (${observation.reason})`)
    }
    if (observation.kind === 'not-found') {
      throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expectedHash}, found absent`)
    }
    if (observation.kind === 'inaccessible') {
      throw new SyncV2SourceError(
        'version-precondition-failed',
        `${path} expected ${expectedHash}, local state unreadable (${observation.reason})`,
      )
    }
    if (observation.kind === 'scan-failed') {
      throw new SyncV2SourceError(
        'version-precondition-failed',
        `${path} expected ${expectedHash}, local scan failed (${observation.reason})`,
      )
    }
    if (observation.hash !== expectedHash) {
      throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expectedHash}, found ${observation.hash}`)
    }
    const target = targetOf(path)
    const exists = await target.fs.exists(target.rel)
    if (!exists) {
      throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expectedHash}, found absent`)
    }
    const current = new Uint8Array(await target.fs.readFile(target.rel))
    const currentHash: ContentHash = `sha256:${sha256Hex(current)}`
    if (currentHash !== expectedHash) {
      throw new SyncV2SourceError('version-precondition-failed', `${path} expected ${expectedHash}, found ${currentHash}`)
    }
    // 删除前留安全副本，避免不可逆丢失（统一副本布局，随保留策略清理）。
    await createRestoreCopy({
      syncDir: options.syncDir,
      path,
      existed: true,
      beforeBytes: current,
      targetHash: expectedHash,
      nowMs: now(),
    })
    await target.fs.remove(target.rel)
  }

  return {
    restoreVersion,
    restoreVersions,
    listRestoreCopies,
    applyRestoreCopy,
    removeLocalObject,
    // T4A：不再是直通空壳；同一调用链已持 GLOBAL 则复用，否则真取锁；无 scope 显式 fail-closed。
    withMutationGate: async <T>(operation: string, run: () => Promise<T>): Promise<T> => {
      if (options.lockScope === undefined) {
        throw new EnvironmentLockUnavailableError(operation, 'unavailable', 'sync v2 lock scope not configured')
      }
      return await options.lockScope.runExclusive(operation, async () => await run())
    },
  }
}

/** 测试用：把一段字节写成某个 home-relative 路径（仅便利函数，不参与生产）。 */
export async function writeHomeFileForTest(homeDir: string, relPath: string, bytes: Uint8Array): Promise<void> {
  const abs = join(homeDir, relPath)
  await mkdir(join(abs, '..'), { recursive: true })
  await writeFile(abs, bytes)
}

/** 测试用：读回 home-relative 文件（不存在返回 null）。 */
export async function readHomeFileForTest(homeDir: string, relPath: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(join(homeDir, relPath)))
  } catch {
    return null
  }
}

/** 测试用：mkdtemp 包装（保持 node:os 依赖只在本文件）。 */
export async function makeTempDirForTest(prefix: string): Promise<string> {
  return await mkdtemp(join(tmpdir(), prefix))
}
