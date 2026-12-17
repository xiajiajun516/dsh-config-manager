/**
 * 差异源实现（Sync 2.0 · Wave 8）：本机扫描 + 远端观测 + 基线 → 六类对象差异。
 *
 * 为什么需要新的一层：`sources.ts` 只会算「本地 hash 清单 vs 远端清单」，两份清单都得别人喂；
 * 一旦没有喂清单的人，`diff` 只能报 `capability-missing`。本文件把三份数据真正接起来：
 * `scan.ts` 扫本机、通道 observer 观测远端（`providers/observe.ts` 的三态）、`baseline-store.ts`
 * 读上次一致清单，然后把「怎么比」这件事钉死在一张表里。
 *
 * 分类表（功能队长定，逐行有测试；`unknown` 是六类里唯一表示「判不了」的桶，R-04）：
 *
 * | 远端现场 | 语义 |
 * |---|---|
 * | `status:'ok'` | 两侧都有且同 hash → `both`；仅本机 → `local-only`；仅远端 → `remote-only`；<br>两侧都有但不同 → 有基线且能定侧（本地未动）→ `both`（单侧改动可收敛），否则 `conflict` |
 * | `status:'corrupt'` + `objects` 有 | `objects` 照用：仅一侧有照常报；两侧都有且不同 → `conflict`（**不**降级 `unknown`、**不**判单侧变更） |
 * | `status:'missing'` + `objects` 空 | 真空远端：本机对象全部 `local-only`（合法的首次同步） |
 * | `status:'missing'` + `objects` 非空 | 清单丢了但对象在：全部 `unknown`，一条 `local-only` 都不产 |
 * | 本机 `unreadable` 非空 | 这些路径一律 `unknown`（即使远端也有：本机读不出就说不出它一致） |
 * | `status:'corrupt'` + `objects` 空 | 远端完全无法枚举 → 本机对象全部 `unknown`（「远端没有」在这里是猜） |
 *
 * 两条与本文件外的明确边界：
 * 1. **不做安全门**：骤降 / 加密清单的拒绝在端口侧 `evaluateRemoteSafety`（`observe` 之后、
 *    `preview` 之前）。这里只在被调用时按表算，重复实现会让两处判定漂移。
 * 2. **不自己读盘/发请求**：`scanLocal` / `observeRemote` / `baseline` 全部注入，
 *    因此本文件零 node 内置依赖，也不存在绕过写门的可能（R-12 的「单一写入者」）。
 */
import { randomUUID } from 'node:crypto'

import type { ContentHash, ManifestV2, ObjectEntry, ObjectPath, RemoteObjectRef } from '../contracts.ts'
import type { DomainHashRef } from '../security/integrity.ts'
import type { RemoteObservation } from '../providers/observe.ts'
import {
  BoundedObservationHandleTable,
  SyncV2ObservationError,
  assertDiffPreviewHandle,
} from './port.ts'
import type {
  ObservationProviderPin,
  ObservationHandleBounds,
  SyncV2DiffObservation,
  SyncV2DiffSource,
  SyncV2RemoteView,
} from './port.ts'
import type { SyncV2DiffEntry } from '../view-types.ts'
import type { BaselineStore } from './baseline-store.ts'
import { SyncV2SourceError } from './sources.ts'
import type { LocalScanResult } from './scan.ts'

const HASH_SHAPE = /^sha256:[0-9a-f]{64}$/

/** 差异源注入面：三份数据 + 加密位 + 骤降阈值覆盖。 */
export interface SyncV2DiffSourceDeps {
  /** 本机扫描（`createLocalScanner(...).scan()` 的产物；分区面由调用方按 group 决定）。 */
  readonly scanLocal: (groupId: string | null) => Promise<LocalScanResult>
  /** 远端观测（通道 observer；`ok` / `corrupt` / `missing` 三态）。 */
  readonly observeRemote: (groupId: string | null) => Promise<RemoteObservation>
  /** 该 group 是否加密通道（安全门据此判断 `sections` 能否为空）。 */
  readonly encrypted: (groupId: string | null) => boolean
  /** 上次一致的清单（只读这一面；写基线不属差异源）。 */
  readonly baseline: Pick<BaselineStore, 'read'>
  /** 骤降阈值覆盖；缺省留给安全门的 0.3。 */
  readonly maxDropRatio?: number
  /** 句柄表上界与时钟（测试注入）；缺省 64 条 / 60 s / `Date.now`。 */
  readonly observationBounds?: ObservationHandleBounds
  /** 句柄元数据：provider 标识与规范化身份（缺省为通用 diff 身份）。 */
  readonly providerId?: string
  readonly providerIdentity?: string
  /** 句柄元数据：本次观测固定的远端读 pin；缺省 `provider-version` 占位。 */
  readonly pin?: ObservationProviderPin
}

/** 分类的输入（纯数据，便于逐行钉测试）。 */
export interface SyncV2DiffInputs {
  readonly local: readonly ObjectEntry[]
  readonly unreadable: readonly ObjectPath[]
  readonly remote: RemoteObservation
  readonly baseline: ManifestV2 | null
}

function assertHash(hash: ContentHash, where: string): ContentHash {
  if (!HASH_SHAPE.test(hash)) {
    throw new SyncV2SourceError('diff-undetermined', `${where} has an unusable hash`)
  }
  return hash
}

function indexEntries(entries: readonly ObjectEntry[], side: string): Map<ObjectPath, ContentHash> {
  const out = new Map<ObjectPath, ContentHash>()
  for (const entry of entries) {
    if (typeof entry.path !== 'string' || entry.path === '') {
      throw new SyncV2SourceError('diff-undetermined', `${side} has an object without a path`)
    }
    assertHash(entry.hash, `${side}:${entry.path}`)
    const seen = out.get(entry.path)
    if (seen !== undefined && seen !== entry.hash) {
      throw new SyncV2SourceError('diff-duplicate-path', `${entry.path} appears twice in ${side}`)
    }
    out.set(entry.path, entry.hash)
  }
  return out
}

/**
 * 远端对象清单 → path → hash。
 *
 * `RemoteObjectRef.key` 就是对象路径（观测前缀缺省是根，`observe.ts` 的 `objectsPrefix` 决定）。
 * **没有 `hash` 的对象不进这张表**，而是登记成「判不了」：拿 `undefined` 参与比较会被
 * 静默算成「不同」或「相同」，两种都会产出一条可执行差异（R-04 的同类缺陷）。
 */
function indexRemoteRefs(
  refs: readonly RemoteObjectRef[],
  manifest: ManifestV2 | undefined,
): {
  readonly hashes: Map<ObjectPath, ContentHash>
  readonly undecidable: Set<ObjectPath>
} {
  const hashes = new Map<ObjectPath, ContentHash>()
  const undecidable = new Set<ObjectPath>()
  for (const ref of refs) {
    const path = ref.key
    if (typeof path !== 'string' || path === '') {
      throw new SyncV2SourceError('diff-undetermined', 'remote has an object without a key')
    }
    // BUG-18：双域哈希隔离——物理域（ciphertext / chunked）摘要绝不与本机明文摘要直接比对。
    // 优先取 logicalHash；物理域 ref 在 manifest.objects 有明文摘要时取之，否则判 unknown。
    const domainRef: RemoteObjectRef & DomainHashRef = ref
    let resolvedHash: ContentHash | undefined
    if (domainRef.logicalHash !== undefined) {
      resolvedHash = domainRef.logicalHash
    } else if (domainRef.hashDomain === 'ciphertext' || domainRef.hashDomain === 'chunked') {
      resolvedHash = manifest?.objects[path]?.hash
    } else {
      resolvedHash = ref.hash
    }
    if (resolvedHash === undefined) {
      undecidable.add(path)
      continue
    }
    assertHash(resolvedHash, `remote:${path}`)
    const seen = hashes.get(path)
    if (seen !== undefined && seen !== resolvedHash) {
      throw new SyncV2SourceError('diff-duplicate-path', `${path} appears twice in remote`)
    }
    hashes.set(path, resolvedHash)
  }
  return { hashes, undecidable }
}

function remoteRefsOf(observation: RemoteObservation): readonly RemoteObjectRef[] {
  const refs = observation.objects
  if (refs === undefined) return []
  if (!Array.isArray(refs)) {
    throw new SyncV2SourceError('diff-undetermined', 'remote objects is not an array')
  }
  return refs
}

/**
 * 六类差异的**唯一实现**（表见文件头）。
 *
 * 与 `sources.ts` 的 `classifyObjectFacts` 的分工：那一份回答「五类可执行差异」（合并/同步
 * 计划用，`new` 表示首次出现），本函数回答「六类视图差异」（界面要看 `local-only` /
 * `remote-only` / `unknown` 这些桶），所以不复用 —— 同一路径在两份口径下会得到不同的类名，
 * 复用一个函数就等于某一侧说谎。
 */
export function classifyRemoteDiff(input: SyncV2DiffInputs): SyncV2DiffEntry[] {
  const local = indexEntries(input.local, 'local')
  const baseline = input.baseline === null ? new Map<ObjectPath, ContentHash>() : indexEntries(
    Object.entries(input.baseline.objects ?? {}).map(([path, entry]): ObjectEntry => ({
      path: path as ObjectPath,
      hash: entry.hash,
      size: entry.size,
      kind: entry.kind,
    })),
    'baseline',
  )
  const unreadable = new Set<ObjectPath>(input.unreadable)

  const remoteRefs = remoteRefsOf(input.remote)
  const remoteMissing = input.remote.status === 'missing'
  const remoteEmpty = remoteRefs.length === 0
  const status = input.remote.status
  if (status === 'ok' && input.remote.manifest === undefined) {
    // `ok` 却给不出清单 = 观测层自相矛盾；按 `manifest` 算会得到「远端零对象」的空差异。
    throw new SyncV2SourceError('diff-undetermined', 'remote status is ok but manifest is missing')
  }
  const { hashes: remote, undecidable } = indexRemoteRefs(
    remoteRefs,
    status === 'ok' ? input.remote.manifest : undefined,
  )

  // 本机 `unreadable` 里的路径必须出行：它们确实在本机存在（只是读不出），
  // 不出现就等于「本机没有这个对象」—— 那正是 R-03 要禁止的结论。
  const paths = new Set<ObjectPath>([...local.keys(), ...remote.keys(), ...undecidable, ...unreadable])

  const entries: SyncV2DiffEntry[] = []
  for (const path of paths) {
    // 本机读不出的路径：无论远端有没有，都判不了（`unreadable` 优先于一切表内规则）。
    if (unreadable.has(path)) {
      entries.push({ path, class: 'unknown' })
      continue
    }
    if (undecidable.has(path)) {
      entries.push({ path, class: 'unknown' })
      continue
    }

    if (remoteMissing) {
      // 清单丢了但对象在：任何「本机有、远端没有」的结论都可能是错的，一条 local-only 都不许产。
      entries.push({ path, class: remoteEmpty ? 'local-only' : 'unknown' })
      continue
    }

    if (status === 'corrupt' && remoteEmpty) {
      // 远端完全无法枚举：本机对象可能有远端副本，说成 `local-only` 就是猜。
      if (local.has(path)) entries.push({ path, class: 'unknown' })
      continue
    }

    const localHash = local.get(path)
    const remoteHash = remote.get(path)

    if (localHash !== undefined && remoteHash !== undefined) {
      if (localHash === remoteHash) {
        entries.push({ path, class: 'both' })
        continue
      }
      if (status === 'corrupt') {
        // 清单解不开时基线不可信（它可能就是被这轮坏清单顶掉的）：两侧都改就报冲突。
        entries.push({ path, class: 'conflict' })
        continue
      }
      const baselineHash = baseline.get(path)
      // BUG-18：「能定侧」= 任一侧未动（本机等于基线 OR 远端等于基线）⇒ 单侧改动、无冲突可收敛。
      if (baselineHash !== undefined && (localHash === baselineHash || remoteHash === baselineHash)) {
        entries.push({ path, class: 'both' })
        continue
      }
      entries.push({ path, class: 'conflict' })
      continue
    }

    const baselineHash = status === 'ok' ? baseline.get(path) : undefined
    if (localHash !== undefined) {
      // BUG-18：基线存在且本机已改、远端消失 ⇒ delete-vs-modify 冲突，而非普通 local-only。
      entries.push({
        path,
        class: baselineHash !== undefined && localHash !== baselineHash ? 'conflict' : 'local-only',
      })
      continue
    }
    if (remoteHash !== undefined) {
      // BUG-18：基线存在且远端已改、本机消失 ⇒ delete-vs-modify 冲突，而非普通 remote-only。
      entries.push({
        path,
        class: baselineHash !== undefined && remoteHash !== baselineHash ? 'conflict' : 'remote-only',
      })
    }
    // 两侧都没有：基线里有也意味着双方都删了，没有可执行差异 ⇒ 不产条目。
  }

  entries.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
  return entries
}

/**
 * 通道观测（`providers/observe.ts` 的富形状：带 `objects`）→ 端口视图里的窄形状。
 *
 * 端口 `SyncV2RemoteView.remote` 用的是 `coordinator/safety-gate.ts` 的联合类型
 * （安全门只关心 `status` / `manifest` / `reason`）。这里只做**投影**，不补默认值：
 * `ok` 缺清单属于观测自相矛盾，见 `projectRemoteView` 的前置校验。
 */
function toSafetyObservation(remote: RemoteObservation): SyncV2RemoteView['remote'] {
  if (remote.status === 'ok') {
    if (remote.manifest === undefined) {
      throw new SyncV2SourceError('diff-undetermined', 'remote status is ok but manifest is missing')
    }
    return { status: 'ok', manifest: remote.manifest }
  }
  if (remote.status === 'missing') return { status: 'missing' }
  return { status: 'corrupt', reason: remote.reason ?? 'unparsable' }
}

/** 句柄表里保存的一份观测快照：校验用的句柄 + 分类输入（按 handleId 查找，不按 groupId）。 */
interface SyncV2DiffObservationEntry {
  readonly observation: SyncV2DiffObservation
  readonly inputs: SyncV2DiffInputs
}

export function createSyncV2DiffSource(deps: SyncV2DiffSourceDeps): SyncV2DiffSource {
  // T7/S-29/H2：不再按 groupId 缓存观测（并发同 groupId 的 A/B 会串台，且条数按 groupId 无上限）。
  // 每次 `observe` mint 一个随机一次性句柄；`preview` 按 handleId 取回**这一份**观测并消费。
  // 句柄表有界（条数 + TTL + LRU 淘汰），常驻进程不会随 groupId 数量线性累积观测清单。
  const bounds: ObservationHandleBounds = {
    ...(deps.observationBounds ?? {}),
  }
  const now = bounds.now ?? Date.now
  const handles = new BoundedObservationHandleTable<SyncV2DiffObservationEntry>({ ...bounds, now })
  const providerId = deps.providerId ?? 'diff'
  const providerIdentity = deps.providerIdentity ?? `diff:${providerId}`
  const pin: ObservationProviderPin = deps.pin ?? { kind: 'provider-version', version: 'diff-preview' }

  return {
    async observe(groupId): Promise<SyncV2DiffObservation> {
      // 三份来源**互不依赖**：本机扫描（读盘 + 哈希）、远端观测（网络往返）、基线（读盘）。
      // 串行时「进同步页看四格计数」= 三者耗时之和；并发后 = 三者里最慢的那个
      // （实测口径：本机扫描与远端 manifest 观测各占数百毫秒，扣掉较小那份即净收益）。
      // 三份仍然**各自只取一次**：`preview` 复用这里快照的那一份，不会读到两个瞬间的混排。
      const [local, remote, baseline] = await Promise.all([
        deps.scanLocal(groupId),
        deps.observeRemote(groupId),
        deps.baseline.read(groupId),
      ])
      const inputs: SyncV2DiffInputs = {
        local: Object.values(local.manifest.objects),
        unreadable: local.unreadable,
        remote,
        baseline,
      }
      const observation: SyncV2DiffObservation = {
        id: randomUUID(),
        kind: 'diff-preview',
        groupId,
        providerId,
        providerIdentity,
        observedAt: new Date(now()).toISOString(),
        pin,
        remote: toSafetyObservation(remote),
        singleUse: true,
        baseline,
        encrypted: deps.encrypted(groupId),
        ...(deps.maxDropRatio === undefined ? {} : { maxDropRatio: deps.maxDropRatio }),
      }
      handles.put(observation.id, { observation, inputs })
      return observation
    },

    async preview(handle) {
      // 句柄形状非法（伪造/缺失/非一次性）先拒，绝不拿它查表或自读远端。
      assertDiffPreviewHandle(handle)
      const entry = handles.get(handle.id)
      if (entry === undefined) {
        // 未知 / 已过期 / 已被使用 / 已被淘汰：都没有可用的观测快照，绝不回退到按 groupId 查找。
        throw new SyncV2ObservationError('observation-expired', 'diff observation handle is unknown, expired, or already used')
      }
      if (entry.observation.groupId !== handle.groupId) {
        throw new SyncV2ObservationError('observation-invalid', 'diff observation handle does not match the stored observation')
      }
      // 一次性消费：在分类之前就删除，并发重放/重复调用都不可能拿到第二份结果。
      handles.delete(handle.id)
      return classifyRemoteDiff(entry.inputs)
    },
  }
}
