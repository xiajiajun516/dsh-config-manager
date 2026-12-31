/**
 * Sync 2.0 引擎端口的**装配点**（唯一一处：宿主组合根只调 `makeSyncV2Engine(syncDir)`）。
 *
 * 为什么单独一个文件而不是塞进 `routes/route-support.ts`：`port.ts` 为了取路由侧的形状类型
 * import 了 `routes/sync-v2.ts`，而后者 import `route-support.ts`。把装配放进 route-support
 * 立刻成环（实测 `no-circular: route-support.ts → engine/port.ts → routes/sync-v2.ts → route-support.ts`）。
 * 放在本文件后依赖方向是单向的：`index.ts → engine/assemble.ts → engine/port.ts → routes/sync-v2.ts`。
 *
 * 队列落 `<syncDir>/v2`，与 v1 的同步状态同树（同一把写锁、同一份 SAFE MODE 覆盖它）。
 *
 * **接了哪些源、为什么只接这些**（R-04：取不到就别接线，绝不 `available:true` 配空数组）：
 * - `devices`：本机磁盘上真有的两份数据 —— 历史快照 `manifest.json` 的 `deviceId/deviceName/createdAt`
 *   与 `sync-state.json` 的本机身份（`local-readers.ts`）。给的是「这台机器见过的设备」。
 * - `versions`：`resolve` 面接上了（本机快照里逐文件 hash 可查）；`restore` 是写路径，需要
 *   宿主注入 `restoreVersion` + `withMutationGate`，缺省时按 F9 由 `sources.ts` 如实报
 *   `version-restore-unavailable`，整个 versions 源仍然是可用的（读侧不该被写门拦）。
 * - `conflicts`：只接「分区级 pendingMerge」这一层事实。v1 没有对象级三侧 hash，所以
 *   `readConflict` 对 pending 分区返回**读不出**（`conflict-undetermined`），不是假三方；
 *   非 pending 分区返回 `null`（确知没有）。
 * - `undo`：账本（`ChangeRecord` 流）在 v2 里还没有生产者，装配点拿不到 `readChangeRecords`，
 *   因此 undo 源不出现、端点如实 `capability-missing`。**不**用 v1 文件凑账本。
 * - `diff` 需要**注入**才能接：它要本机扫描器（`scan.ts`，依赖分区适配器）与远端观测器
 *   （通道 observer），两者都由调用方按 profile 组装好传进来（`options.diff`，或
 *   `createSyncV2LocalDiffDeps` 工厂）。装配点自己造不出 provider 与凭据，也不该造 ——
 *   缺注入时照旧报 `capability-missing`、端点回 `state-unreadable`。
 * - `readCurrentHashes` / `readObjectBytes`：本机读入器的口径是「最近一份可读快照」。
 *   快照之后的改动它看不到，因此**只可用于预览/计划**；写前条件必须由宿主注入实时扫描器
 *   覆盖（`options.readCurrentHashes`），装配点在注释与报告里都写明这条边界。
 *
 * 惰性单例按 `syncDir` 分桶：`makeRouteEnv()` 被调多次时不得对同一目录开第二个队列实例
 * （journal 会被两个进程内写者同时追加）；不同 profile 各自的 `<syncDir>/v2` 各持一个。
 */

import { join } from 'node:path'

import { createSyncV2LocalReaders, type SyncV2LocalReaders } from './local-readers.ts'
import { createSyncV2Engine, type SyncV2Engine } from './port.ts'
import { createSyncV2Sources, SyncV2SourceError } from './sources.ts'
import type { SyncV2DiffSource } from './port.ts'
import type { SyncV2ConflictFacts } from './sources.ts'
import type { ChangeRecord, ContentHash, ObjectPath } from '../contracts.ts'
import type { SyncProvider } from '../contracts.ts'
import type { ProviderSpec } from '../providers/provider-factory.ts'
import type { LocalObjectIndex as FrozenLocalObjectIndex, SyncV2LockScope } from '../repair-contracts.ts'
import { createSyncV2ConflictStore } from '../state/conflict-store.ts'
import { createSyncV2ConflictResolver } from '../state/conflict-resolution.ts'
import type { ConflictRemoteObservation, ConflictRemoteSnapshot } from '../state/conflict-resolution.ts'
import { createSyncV2Ledger } from '../state/ledger.ts'
import { createHostConflictRemoteObserver, createHostRemoteReader, createLazyHostDiffSource } from './host-diff.ts'
import type { HostCredentialPort } from './host-diff.ts'
import { readHostRemoteV2ObjectBytes } from '../timeline/remote-timeline.ts'
import { getSyncV2Queue } from './queue-registry.ts'
import { createSyncV2VersionCatalog, createUnavailableRemoteCommitTreeSource } from './version-catalog.ts'
import type { PinnedRemoteCommitTreeSource } from './version-catalog.ts'

// 供宿主组合根（src/index.ts）一行内取用：index 行数有棘轮，这里 re-export 不新增 index 行。
export { makeHostRestoreVersion } from './host-restore.ts'
export { createHostRemoteChangeProbe } from './host-diff.ts'
export type { HostRestoreFs } from './host-restore.ts'
export { makeHostV2AutosyncRunner } from '../coordinator/host-autosync.ts'
export { makeHostPluginPolicy } from './apply/index.ts'
import {
  SYNC_V2_UNDO_LIST_DEFAULT_LIMIT,
  SYNC_V2_UNDO_LIST_MAX_LIMIT,
  decodeUndoTxCursor,
  encodeUndoTxCursor,
  selectRepresentativePaths,
  summarizeUndoRecords,
  undoSourceCounts,
} from '../view-types.ts'
import type { SyncV2RestoreResult, SyncV2UndoListPage, SyncV2UndoListRequest, SyncV2UndoTxSummary } from '../view-types.ts'

const engines = new Map<string, SyncV2Engine>()

// 队列实例在 `queue-registry.ts`：本文件要转出 runtime，而 runtime 也要拿同一个实例，
// 放在这里会成环（`runtime → assemble → runtime`）。队列写者必须唯一这一条不变。
export { getSyncV2Queue } from './queue-registry.ts'

/**
 * 装配注入点：默认只接「本机能读到」的源；需要宿主能力（通道观测、写路径、变更账本）的
 * 输入由调用方逐个传，**缺省即缺失**——没给就不构造该源，端口继续报 `capability-missing`，
 * 绝不造一个「可用但恒空」的假源。
 */
export interface SyncV2AssembleOptions {
  readonly readers?: SyncV2LocalReaders
  readonly now?: () => number
  /** T2/H1：canonical 本机事实源（不受 selection 收窄影响），用于写前条件与撤销计划。 */
  readonly localObjectIndex?: FrozenLocalObjectIndex
  /** T2 VersionCatalog 的远端固定 pin 树证据源（T1 接线时注入）。 */
  readonly remoteCommitTree?: PinnedRemoteCommitTreeSource
  /** T4B / B-16：GLOBAL 锁作用域；冲突 resolver 与 conflict-store 写路径统一经它互斥。 */
  readonly lockScope?: SyncV2LockScope
  /** 当前仅存在于技能服务、不在磁盘的旧虚拟技能对象路径（冲突工作台清理旧虚拟技能冲突）。 */
  readonly listIgnoredVirtualSkillPaths?: () => Promise<ReadonlySet<ObjectPath>>
  /**
   * T3：resolve 写门内的远端事实复核（缺省由 hostDiff 观测构造；显式给值可覆盖/测试）。
   * 返回 undetermined 时 resolve 以 conflict-resolve-unavailable fail-closed。
   */
  readonly observeConflictRemote?: (path: ObjectPath) => Promise<ConflictRemoteObservation>
  /** 差异源（本机扫描器 + 远端观测器 + 基线存储的成品）；缺省时用 host diff 懒源。 */
  readonly diff?: SyncV2DiffSource
  /** 凭据端口（host 传）：给 provider 用；缺省时不构造差异源。 */
  readonly credentials?: HostCredentialPort
  /** 本机扫描器（host 传，通常来自 `makeSectionScanLocal`）；缺省时不构造差异源。 */
  readonly scanLocal?: (groupId: string | null) => Promise<import('./scan.ts').LocalScanResult>
  /** git 通道工作副本；缺省 `join(syncDir, 'v2', 'work')`（BUG-13：与 v1 `work` 隔离）。 */
  readonly gitWorkdir?: string
  /** 测试注入：远端读源构造 provider 用（生产缺省 createProvider）。 */
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider
  /** 冲突源：按对象路径取未裁决冲突；缺省时 `conflicts` 报 `capability-missing`。 */
  readonly readConflict?: (path: ObjectPath) => Promise<SyncV2ConflictFacts | null>
  /** 版本写路径（恢复某一版）；缺省时 `versions.restore` 报 `version-restore-unavailable`。 */
  readonly restoreVersion?: (
    path: ObjectPath,
    hash: ContentHash,
    options?: { readonly preverified?: boolean; readonly snapshotId?: string },
  ) => Promise<SyncV2RestoreResult>
  /** 精确撤销删除写路径；缺省时撤销仅允许不含 deletions 的计划。 */
  readonly removeLocalObject?: (path: ObjectPath, expectedHash: ContentHash) => Promise<void>
  /** 与路由同一道写门；缺省时 `restore` 不可用（读侧不受影响）。 */
  readonly withMutationGate?: <T>(operation: string, run: () => Promise<T>) => Promise<T>
  /** 撤销账本：该 tx 的变更记录；缺省时 `undo` 报 `capability-missing`。 */
  readonly readChangeRecords?: (txId: string) => Promise<readonly ChangeRecord[]>
  /** 当前对象 hash（撤销前置条件）；缺省时用本机读入器的「最近快照」口径。 */
  readonly readCurrentHashes?: () => Promise<Readonly<Record<ObjectPath, ContentHash>>>
  /** 读某一版对象字节（撤销的可执行面）；缺省时用本机读入器的快照口径。 */
  readonly readObjectBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>
  /**
   * groupId → SyncGroup（`runSync` 的唯一入口）。缺省时端口报 `run-unknown-group`，
   * 即「同步动作还没有可执行的编排」——启动一个假组会让用户以为在同步。
   */
  readonly groups?: (groupId: string) => import('../coordinator/sync-group.ts').SyncGroup | undefined
}

export function makeSyncV2Engine(syncDir: string, options: SyncV2AssembleOptions = {}): SyncV2Engine {
  const existing = engines.get(syncDir)
  if (existing !== undefined) return existing
  const readers = options.readers ?? createSyncV2LocalReaders({
    syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const ledger = createSyncV2Ledger({ syncDir })
  const conflictStore = createSyncV2ConflictStore({
    syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.lockScope === undefined
      ? {}
      : {
          writeLock: <T>(run: () => Promise<T>): Promise<T> =>
            options.lockScope!.stateGuard('sync-v2-conflict-write', run),
        }),
  })
  const hostDiff: SyncV2DiffSource | undefined = options.diff ?? (
    options.credentials !== undefined && options.scanLocal !== undefined
      ? createLazyHostDiffSource({
          syncDir,
          credentials: options.credentials,
          scanLocal: options.scanLocal,
          gitWorkdir: options.gitWorkdir ?? join(syncDir, 'v2', 'work'),
        })
      : undefined
  )
  const liveCurrentHashes: (() => Promise<Readonly<Record<ObjectPath, ContentHash>>>) | undefined =
    options.scanLocal === undefined
      ? undefined
      : async () => {
          const scanned = await options.scanLocal!(null)
          const out: Record<ObjectPath, ContentHash> = {}
          for (const [path, entry] of Object.entries(scanned.manifest.objects)) {
            out[path] = entry.hash
          }
          return out
        }
  const defaultReadConflict = async (path: ObjectPath): Promise<SyncV2ConflictFacts | null> => {
    const stored = await conflictStore.get(path)
    if (stored !== null) {
      return {
        path: stored.path,
        reason: stored.reason,
        ancestor: { hash: stored.ancestor?.hash ?? null, text: null },
        local: { hash: stored.local?.hash ?? null, text: null },
        remote: { hash: stored.remote?.hash ?? null, text: null },
      }
    }
    return readers.readConflict(path)
  }
  const remoteReader = options.credentials !== undefined
      ? createHostRemoteReader({
          syncDir,
          credentials: options.credentials,
          gitWorkdir: options.gitWorkdir ?? join(syncDir, 'v2', 'work'),
          ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
        })
    : null
  const versionCatalog = createSyncV2VersionCatalog({
    syncDir,
    readers,
    ledger,
    // 真实固定 pin 源由 T1 接入前显式注入 unavailable 源：无其它证据时返回
    // undetermined，不得把「未接入」静默当作 absent。
    remoteCommitTree: options.remoteCommitTree ?? createUnavailableRemoteCommitTreeSource(),
  })
  const defaultResolveVersion = async (path: ObjectPath, hash: ContentHash): Promise<boolean> => {
    versionCatalog.clearCache()
    const resolution = await versionCatalog.resolve(path, hash)
    if (resolution.kind === 'proven') return true
    if (resolution.kind === 'absent') return false
    throw new SyncV2SourceError('version-undetermined', resolution.reason)
  }
  const defaultReadObjectBytes = async (path: ObjectPath, hash: ContentHash): Promise<Uint8Array | null> => {
    const fromLedger = await ledger.readBlob(hash)
    if (fromLedger !== null) return fromLedger
    const fromLocal = await readers.readObjectBytes(path, hash)
    if (fromLocal !== null) return fromLocal
    if (remoteReader !== null) {
      try {
        const current = await remoteReader.readObjectBytes(path, hash)
        if (current !== null) return current
      } catch {
        // 继续尝试 Git 远端历史提交
      }
    }
    if (options.credentials !== undefined) {
      try {
        return await readHostRemoteV2ObjectBytes({
          syncDir,
          credentials: options.credentials,
          gitWorkdir: options.gitWorkdir ?? join(syncDir, 'v2', 'work'),
          objectPath: path,
          expectedHash: hash,
        })
      } catch {
        return null
      }
    }
    return null
  }
  const defaultReadChangeRecords = async (txId: string): Promise<readonly ChangeRecord[]> => {
    const records = await ledger.readRecords(txId)
    return records ?? []
  }
  const defaultListUndoTxs = async (request: SyncV2UndoListRequest = {}): Promise<SyncV2UndoListPage> => {
    const rawLimit = request.limit ?? SYNC_V2_UNDO_LIST_DEFAULT_LIMIT
    const limit = Math.max(1, Math.min(SYNC_V2_UNDO_LIST_MAX_LIMIT, Math.floor(rawLimit)))
    const entries = await ledger.listCommittedTxEntries()
    const cursor = request.cursor === undefined ? null : decodeUndoTxCursor(request.cursor)
    if (request.cursor !== undefined && cursor === null) {
      throw new SyncV2SourceError('undo-ledger-invalid', 'invalid undo list cursor')
    }
    const query = typeof request.query === 'string' ? request.query.trim().toLowerCase() : ''
    const sinceMs = request.since === undefined ? null : Date.parse(request.since)
    if (request.since !== undefined && (sinceMs === null || Number.isNaN(sinceMs))) {
      throw new SyncV2SourceError('undo-ledger-invalid', 'invalid undo list since')
    }
    const txs: SyncV2UndoTxSummary[] = []
    let nextCursor: string | null = null
    let lastReturned: { txId: string; doneMtimeMs: number } | null = null
    for (const entry of entries) {
      if (cursor !== null) {
        if (entry.doneMtimeMs > cursor.doneMtimeMs) continue
        if (entry.doneMtimeMs === cursor.doneMtimeMs && entry.txId <= cursor.txId) continue
      }
      let records: readonly ChangeRecord[] | null
      try {
        records = await ledger.readRecords(entry.txId)
      } catch {
        // 单条损坏账本不拖垮其余可撤销事务列表（R-14）
        continue
      }
      if (records === null || records.length === 0) continue
      const summary = summarizeUndoRecords(records)
      const sourceCounts = undoSourceCounts(summary.paths)
      if (request.sectionId !== undefined && summary.sectionId !== request.sectionId) continue
      if (request.source !== undefined && sourceCounts[request.source] === 0) continue
      if (sinceMs !== null && (summary.at === null || Date.parse(summary.at) < sinceMs)) continue
      if (query !== '' && !summary.paths.some((fact) => fact.path.toLowerCase().includes(query))) continue
      if (txs.length >= limit) {
        nextCursor = lastReturned === null ? null : encodeUndoTxCursor(lastReturned)
        break
      }
      txs.push({
        txId: entry.txId,
        at: summary.at,
        sectionId: summary.sectionId,
        objectCount: summary.paths.length,
        sourceCounts,
        paths: selectRepresentativePaths(summary.paths.map((fact) => fact.path)),
      })
      lastReturned = entry
    }
    return { txs, nextCursor }
  }
  const sources = createSyncV2Sources({
    readDeviceRecords: readers.readDeviceRecords,
    countActiveDevices: readers.countActiveDevices,
    // 惰性：`sync-state.json` 要异步读，装配期同步函数拿不到值（见 `sources.ts` 该字段注释）。
    localDeviceId: readers.currentDeviceId,
    resolveVersion: defaultResolveVersion,
    // 对象级冲突优先读 v2 conflict-store，回退 v1 分区级 pendingMerge；
    // 当前 hash 有 scanLocal 时走实时扫描，否则回退最近可读快照；
    // 字节优先读 ledger 对象库，回退快照副本与远端 provider.read。
    readConflict: options.readConflict ?? defaultReadConflict,
    readCurrentHashes: options.readCurrentHashes ?? liveCurrentHashes ?? readers.readCurrentHashes,
    ...(options.localObjectIndex === undefined ? {} : { localObjectIndex: options.localObjectIndex }),
    readObjectBytes: options.readObjectBytes ?? defaultReadObjectBytes,
    readChangeRecords: options.readChangeRecords ?? defaultReadChangeRecords,
    ...(hostDiff === undefined ? {} : { diffSource: hostDiff }),
    ...(options.restoreVersion === undefined ? {} : { restoreVersion: options.restoreVersion }),
    ...(options.withMutationGate === undefined ? {} : { withMutationGate: options.withMutationGate }),
  })
  // Issue #281：冲突裁决前置校验直读包装栈真实对象字节（与 executor.resolveRemoteInfo 同口径）。
  // 接线优先级：显式注入 options.observeConflictRemote > credentials 直读 > hostDiff 旧回退。
  const conflictRemoteObserver = options.credentials !== undefined
    ? createHostConflictRemoteObserver({
        syncDir,
        credentials: options.credentials,
        gitWorkdir: options.gitWorkdir ?? join(syncDir, 'v2', 'work'),
        ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
      })
    : undefined
  const observeConflictRemote: ((path: ObjectPath) => Promise<ConflictRemoteObservation>) | undefined =
    options.observeConflictRemote
    ?? conflictRemoteObserver?.observeRemote
    ?? (hostDiff === undefined
      ? undefined
      : async (path: ObjectPath): Promise<ConflictRemoteObservation> => {
          // T7/B-16：`observe` 现在返回一次性 ObservationHandle（diff-preview）—— 句柄自身带
          // 本轮固定的远端观测快照（`remote`），不再按 groupId 查旧形状缓存。
          const observation = await hostDiff.observe(null)
          const remote = observation.remote
          if (remote.status === 'missing') return { kind: 'absent' }
          if (remote.status !== 'ok') {
            return { kind: 'undetermined', reason: remote.reason ?? 'remote-observe-failed' }
          }
          const entry = remote.manifest.objects[path]
          return entry === undefined
            ? { kind: 'absent' }
            : { kind: 'found', hash: entry.hash }
        })
  const observeConflictRemoteSnapshot: ((paths: readonly ObjectPath[]) => Promise<ConflictRemoteSnapshot>) | undefined =
    options.observeConflictRemote !== undefined
      ? undefined
      : (conflictRemoteObserver?.observeRemoteSnapshot
        ?? (hostDiff === undefined
          ? undefined
          : async (paths) => {
              const observation = await hostDiff.observe(null)
              const remote = observation.remote
              if (remote.status === 'missing') {
                return { kind: 'ok' as const, hashes: new Map(paths.map((path) => [path, null] as const)) }
              }
              if (remote.status !== 'ok') {
                return { kind: 'undetermined' as const, reason: remote.reason ?? 'remote-observe-failed' }
              }
              const hashes = new Map<ObjectPath, string | null>()
              for (const path of paths) {
                hashes.set(path, remote.manifest.objects[path]?.hash ?? null)
              }
              return { kind: 'ok' as const, hashes }
            }))
  const conflictResolver = createSyncV2ConflictResolver({
    conflictStore,
    ...(options.localObjectIndex === undefined ? {} : { localObjectIndex: options.localObjectIndex }),
    ...(observeConflictRemote === undefined ? {} : { observeRemote: observeConflictRemote }),
    ...(observeConflictRemoteSnapshot === undefined ? {} : { observeRemoteSnapshot: observeConflictRemoteSnapshot }),
    ...(options.listIgnoredVirtualSkillPaths === undefined
      ? {}
      : { listIgnoredVirtualSkillPaths: options.listIgnoredVirtualSkillPaths }),
    ...(options.lockScope === undefined
      ? {}
      : {
          withLock: <T>(operation: string, run: () => Promise<T>): Promise<T> =>
            options.lockScope!.runExclusive(operation, async () => await run()),
        }),
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  const engine = createSyncV2Engine({
    queue: getSyncV2Queue(syncDir),
    listUndoTxs: defaultListUndoTxs,
    listConflicts: () => conflictResolver.list(),
    resolveConflict: (input) => conflictResolver.resolve(input),
    resolveConflicts: (input) => conflictResolver.resolveMany(input),
    ...(options.removeLocalObject === undefined ? {} : { removeLocalObject: options.removeLocalObject }),
    ...(options.groups === undefined ? {} : { groups: options.groups }),
    ...sources,
  })
  engines.set(syncDir, engine)
  return engine
}

/**
 * 转出扫描器工厂，让宿主接线只 import 一个模块。
 *
 * 为什么在这里转一道：`src/index.ts` 受文件体量棘轮约束（上限写死在
 * `tests/file-size-ratchet.test.ts`），每多一行 import 都要挤掉别的预算。
 * 集合点本来就是装配层，转出与 `makeSyncV2Engine` 同源的工厂不算多一层抽象。
 */
export { makeSectionScanLocal } from './section-scan.ts'
export { createLocalObjectIndex as makeLocalObjectIndex } from './local-object-index.ts'
export type { LocalObjectIndex } from './local-object-index.ts'
// 扫描作用域（勾选面 → 扫描面）与扫描器同源转出：组合根那一行里两个参数必须一起出现，
// 分开 import 会多占 index.ts 的一行棘轮预算。
export { makeScanScope } from './scan-scope.ts'
export type { SyncScanScope } from './scan-scope.ts'

// group 注册表在 `groups.ts`（runtime 与这里共用；放在这里会与 runtime 成环）。

// 供宿主组合根一行取用（index 行数有棘轮，这里转出不新增 index 行）。
export { createSectionExecutor, makeAdapterSectionSource } from './executor.ts'
export type { LocalSectionSnapshot, LocalSectionSource, SectionExecutorOptions } from './executor.ts'
export { enqueueSyncTask, runPending, sectionOfTask } from './runner.ts'
export type { RunPendingReport, SyncRunnerEngine } from './runner.ts'
// 宿主运行时（D3）：index 侧一行 `await makeSyncV2Runtime({...})` 即可拿到 engine/queue/enqueue/runOnce。
export { makeSyncV2Runtime } from './runtime.ts'
export type { SyncV2Runtime, SyncV2RuntimeIntent, SyncV2RuntimeOptions } from './runtime.ts'
// 宿主运行入口（D3 接线）：enqueue / runOnce 两个动作 + 惰性单例 + 并发防重。
export { createSyncV2RunHost } from './host-run.ts'
export type { SyncV2RunRuntime } from './host-run.ts'
