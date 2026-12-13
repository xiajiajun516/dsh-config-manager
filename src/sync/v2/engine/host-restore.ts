/**
 * A9 的 host 侧恢复执行器（WS-H）：把本机某个对象回退到指定 hash 的字节。
 *
 * ## 锁：本层**不** acquire，直通执行
 *
 * 锁由 `src/routes/sync-v2.ts:467` 的 `withMutationGate('sync-v2-restore', …)` 持有——整个
 * restore handler（含 `port.restoreVersion` 调用）都跑在 `runWithMutationLock` 的 fn 里。
 * `MutationLockContext` 无法跨层塞进冻结的端口签名 `restoreVersion(path, hash)`；若本层再
 * acquire 会 double-acquire，而死锁；`env-lock.ts:254-255` 的 parentContext 复用需要 token
 * 在手，本层拿不到。所以这里注入的是**直通**：
 * `withMutationGate: async (_operation, run) => run()` —— 它是「上层已锁，本层只执行」，
 * 不是假装上锁。路由之外若有人直接调 `restoreVersion`，必须自己在调用点持锁。
 *
 * ## 写路径
 *
 * `readObjectBytes`（本机快照）取字节 → 写临时 blob → 组**单动作** `RestorePlan`
 * （`fileRestore`）→ `executeRestorePlan`（复用 v1 的 `savePreRestore` + `writeHome` 原子写）
 * → 读回算 sha256 校验；失败回写旧字节。范围限制见 `docs/known-issues/known-limits.md`。
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import type { HostContext } from '../../../core/types.ts'
import { SECTION_JSON_PATHS } from '../../../schema/section-registry.ts'
import type { ContentHash, ObjectPath } from '../contracts.ts'
import type { SyncV2RestoreResult } from '../view-types.ts'
import { createSyncV2LocalReaders } from './local-readers.ts'
import { SyncV2SourceError } from './sources.ts'
import { executeRestorePlan, makeRestoreExecutor } from '../../../routes/route-support.ts'

/** 只依赖 `host.fs` 的这四个方法（home-relative）；其余字段不碰。 */
export interface HostRestoreFs {
  readFile(relPath: string): Promise<Uint8Array>
  writeFile(relPath: string, data: Uint8Array): Promise<void>
  remove(relPath: string): Promise<void>
  exists(relPath: string): Promise<boolean>
}

export interface HostRestoreOptions {
  readonly fs: HostRestoreFs
  /** `$DSH_HOME` 绝对路径（`makeRestoreExecutor` 的 `absPath` 与 profile 目录推导用）。 */
  readonly homeDir: string
  readonly profile: string
  /** 同步根：只从 `<syncDir>/snapshots/*` 取字节；事务目录落 `<syncDir>/v2/restore-tx/`。 */
  readonly syncDir: string
  readonly now?: () => number
}

export interface HostRestore {
  restoreVersion(path: ObjectPath, hash: ContentHash): Promise<SyncV2RestoreResult>
  /**
   * 直通门：锁已由路由层持有（见文件头）。保留这个成员是为了满足
   * `SyncV2SourcesInput.withMutationGate` 的注入要求，**不会**再 acquire。
   */
  withMutationGate: <T>(operation: string, run: () => Promise<T>) => Promise<T>
}

const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * 构造 host 恢复执行器。依赖收窄到 `fs` 四个方法 + 三个路径字段，不 import
 * `ConfigManagerHostContext`；`makeRestoreExecutor` 需要的其余宿主字段在 fileRestore 分支
 * 不会被执行到（只走 exists/savePreRestore/writeHome）。
 */
export function makeHostRestoreVersion(options: HostRestoreOptions): HostRestore {
  const now = options.now ?? Date.now
  const readers = createSyncV2LocalReaders({ syncDir: options.syncDir, ...(options.now === undefined ? {} : { now: options.now }) })
  // 只给 fileRestore 分支用得到的那一小块；其余字段缺失不会在该分支被读取。
  const restoreHost = {
    fs: options.fs,
    homeDir: options.homeDir,
    profile: options.profile,
    msg: () => '',
  } as unknown as HostContext

  async function rollback(path: ObjectPath, previous: Uint8Array | null): Promise<void> {
    if (previous === null) {
      await options.fs.remove(path)
      return
    }
    await options.fs.writeFile(path, previous)
  }

  async function restoreVersion(path: ObjectPath, hash: ContentHash): Promise<SyncV2RestoreResult> {
    if (
      path === ''
      || path.startsWith('/')
      || path.includes('\\')
      || /^[A-Za-z]:/.test(path)
      || path.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
    ) {
      throw new SyncV2SourceError('version-record-invalid', `unsafe object path: ${path}`)
    }
    if (Object.values(SECTION_JSON_PATHS).includes(path)) {
      throw new SyncV2SourceError('restore-write-failed', `json section object cannot be restored as raw file: ${path}`)
    }
    if (!HASH_SHAPE.test(hash)) {
      throw new SyncV2SourceError('version-record-invalid', `${hash} is not a content hash`)
    }
    const bytes = await readers.readObjectBytes(path, hash)
    if (bytes === null) {
      // resolveVersion 已经说过「有这一版」，这里取不到就是不一致：如实报读不出，绝不写空。
      throw new SyncV2SourceError('object-bytes-undetermined', `${path}@${hash}`)
    }

    const existed = await options.fs.exists(path)
    const previous = existed ? new Uint8Array(await options.fs.readFile(path)) : null
    if (previous !== null && sha256Hex(previous) === hash.slice('sha256:'.length)) {
      return { path, hash, action: 'noop', safetyCopy: null }
    }

    // 事务目录持久化在 syncDir 下：pre-restore 反悔副本必须比临时目录活得久（token 要能用）。
    const txDir = join(options.syncDir, 'v2', 'restore-tx', `${now()}-${randomUUID()}`)
    await mkdir(join(txDir, 'blobs'), { recursive: true })
    const blobRel = 'blobs/object'
    await writeFile(join(txDir, blobRel), bytes)

    try {
      const executor = makeRestoreExecutor(txDir, restoreHost, options.profile)
      const report = await executeRestorePlan({
        snapshotId: 'sync-v2-restore',
        createdAt: new Date(now()).toISOString(),
        sourceZip: '',
        actions: [{ kind: 'fileRestore', description: path, target: path, blobPath: blobRel }],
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

      if (report.failed.length > 0 || !report.restored.includes(path)) {
        await rollback(path, previous)
        throw new SyncV2SourceError(
          'restore-write-failed',
          `${path}: ${report.failed.map((entry) => entry.reason).join('; ') || 'not-restored'}`,
        )
      }

      const written = new Uint8Array(await options.fs.readFile(path))
      if (sha256Hex(written) !== hash.slice('sha256:'.length)) {
        await rollback(path, previous)
        throw new SyncV2SourceError('restore-verify-failed', `${path}: hash mismatch after write`)
      }

      const preDir = report.preRestoreDir
      return {
        path,
        hash,
        action: 'restored',
        safetyCopy: preDir === undefined || preDir === null
          ? null
          : { token: `pre-restore/${basename(preDir)}`, createdAt: new Date(now()).toISOString() },
      }
    } finally {
      // 只清临时 blob 目录；pre-restore 目录随 tx 保留（safetyCopy 的 token 指向它）。
      await rm(join(txDir, 'blobs'), { recursive: true, force: true }).catch(() => undefined)
    }
  }

  return {
    restoreVersion,
    // 见文件头：锁由路由层持有，本层只执行，不 acquire。
    withMutationGate: async <T>(_operation: string, run: () => Promise<T>): Promise<T> => await run(),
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
