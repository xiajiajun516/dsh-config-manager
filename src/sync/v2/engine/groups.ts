/**
 * `groupId → SyncGroup` 的注册表（运行时与装配点共用）。
 *
 * 为什么单独一个模块：`assemble.ts` 要转出它、`runtime.ts` 要构造它，
 * 留在 `assemble.ts` 里会让 `runtime → assemble → runtime` 成环。
 *
 * 为什么按 groupId 缓存实例：`runSync` 靠 `runKey` 做在飞去重，组实例若每次新建，
 * 「同一组的两轮」会拿到两个互不知情的执行器，暂停/取消作用不到正在跑的那一轮。
 */
import type { HostContext } from '../../../core/types.ts'
import type { ContentHash, ManifestV2, ObjectPath, SyncProvider } from '../contracts.ts'
import { createSyncGroup, type SyncGroup } from '../coordinator/sync-group.ts'
import type { GroupMode } from '../coordinator/types.ts'
import type { StoredConflictRecord } from '../state/conflict-store.ts'
import type { SyncV2PluginPolicyProvider, SyncV2PluginSyncSummary } from './apply/plugin-policy.ts'
import {
  configuredObjectConcurrency,
  createSectionExecutor,
  type LocalObjectChangeEvent,
  type LocalSectionSource,
  type RemoteTombstoneFacts,
  type SectionProgressEvent,
} from './executor.ts'

export interface SyncV2GroupsOptions {
  readonly providers: readonly SyncProvider[]
  readonly local: LocalSectionSource
  /** 缺省 `independent`：本机 → 每个通道各推一份，互不等待。 */
  readonly mode?: GroupMode
  /** 对象键前缀（相对 provider 的对象根），缺省空串。 */
  readonly objectsPrefix?: string
  /** 读取当前同步组的基线清单（用于三方合并与删除传播）。 */
  readonly getBaseline?: (groupId: string) => Promise<ManifestV2 | null>
  /** 读取祖先字节（双方均改时供内容级三方合并）。 */
  readonly readBaseBytes?: (path: ObjectPath, hash: ContentHash) => Promise<Uint8Array | null>
  /** 写入祖先字节（BUG-15：双端收敛后持久化共同祖先）。 */
  readonly onBaseBlob?: (hash: ContentHash, bytes: Uint8Array) => Promise<void>
  /** 本机变更回调（写撤销账本）。 */
  readonly onLocalChange?: (event: LocalObjectChangeEvent) => Promise<void>
  /** 对象级冲突持久化回调。 */
  readonly onConflict?: (record: StoredConflictRecord) => Promise<void>
  /** 路径收敛回调（清除旧冲突）。 */
  readonly onPathConverged?: (path: ObjectPath) => Promise<void>
  /** 逐对象进度（由运行时把它接到「当前任务」上；见 `runtime.ts` 的 attachProgress）。 */
  readonly onProgress?: (event: SectionProgressEvent) => void
  /** BUG-21：降级/告警出口（如条件写降级为单写者复核时的 notice）。 */
  readonly onNotice?: (notice: string) => void
  /** #178 / #176：插件删除/安装策略与宿主上下文。 */
  readonly pluginPolicy?: SyncV2PluginPolicyProvider
  readonly host?: HostContext
  /** #176：插件保留项与卸载结果汇总回调。 */
  readonly onPluginSyncSummary?: (summary: SyncV2PluginSyncSummary) => void
  /**
   * BUG-04：**执行前**捕获的远端墓碑事实（删除判定的唯一事实来源）。
   *
   * 用 getter 而不是值：组与执行器在装配期只建一次，而事实是**每轮**才有的
   * （`runtime.ts` 在 `buildRequest` 里绑、轮末清）。没给 / getter 返回 undefined
   * ⇒ 执行器按「无法证明远端真的删了」保守拒绝。
   */
  readonly remoteTombstones?: () => RemoteTombstoneFacts | undefined
  /**
   * 同轮已观察远端清单（2026-12-18-autosync-cheap-poll）：
   * 供执行器补全 listing refs 的明文域哈希，避免 in-sync 逐对象回读。
   */
  readonly remoteManifest?: () => ManifestV2 | undefined
  /**
   * 对象级并发上限（缺省取 `DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY`，再缺省 8）。
   *
   * 生产在这里开并发、执行器本身缺省串行：执行器的串行缺省是给单测与契约断言用的
   * 确定性口径，而真实同步的墙钟由「对象数 × 每对象往返 × RTT」决定，串行等于白等。
   * 副作用落库已由执行器串行化（`serializeSectionCallbacks`），这里放开的是字节搬运。
   */
  readonly objectConcurrency?: number
}

export function makeSyncV2Groups(options: SyncV2GroupsOptions): (groupId: string) => SyncGroup | undefined {
  const executor = createSectionExecutor({
    providers: options.providers,
    local: options.local,
    concurrency: options.objectConcurrency ?? configuredObjectConcurrency(),
    ...(options.objectsPrefix === undefined ? {} : { objectsPrefix: options.objectsPrefix }),
    ...(options.getBaseline === undefined ? {} : { getBaseline: options.getBaseline }),
    ...(options.readBaseBytes === undefined ? {} : { readBaseBytes: options.readBaseBytes }),
    ...(options.onBaseBlob === undefined ? {} : { onBaseBlob: options.onBaseBlob }),
    ...(options.onLocalChange === undefined ? {} : { onLocalChange: options.onLocalChange }),
    ...(options.onConflict === undefined ? {} : { onConflict: options.onConflict }),
    ...(options.onPathConverged === undefined ? {} : { onPathConverged: options.onPathConverged }),
    ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
    ...(options.onNotice === undefined ? {} : { onNotice: options.onNotice }),
    ...(options.pluginPolicy === undefined ? {} : { pluginPolicy: options.pluginPolicy }),
    ...(options.host === undefined ? {} : { host: options.host }),
    ...(options.onPluginSyncSummary === undefined ? {} : { onPluginSyncSummary: options.onPluginSyncSummary }),
    // BUG-04：执行器只认一份静态形状，而事实是每轮的 ⇒ 用 getter 转发，
    // 每次读取都取当前那一轮的值（`facts === undefined` 时读取方按「无事实」保守拒绝）。
    ...(options.remoteTombstones === undefined
      ? {}
      : {
          remoteTombstones: {
            get tombstones() {
              return options.remoteTombstones?.()?.tombstones ?? {}
            },
            get minTombstoneGeneration() {
              return options.remoteTombstones?.()?.minTombstoneGeneration ?? null
            },
          } satisfies RemoteTombstoneFacts,
        }),
    ...(options.remoteManifest === undefined ? {} : { remoteManifest: options.remoteManifest }),
  })
  const groups = new Map<string, SyncGroup>()
  return (groupId: string): SyncGroup => {
    const existing = groups.get(groupId)
    if (existing !== undefined) return existing
    const group = createSyncGroup({
      groupId,
      mode: options.mode ?? 'independent',
      providers: options.providers,
      executor,
    })
    groups.set(groupId, group)
    return group
  }
}
