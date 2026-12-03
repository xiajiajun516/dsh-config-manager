/**
 * 差异源的「本机半边」工厂（WS-H）。
 *
 * 为什么需要它：`createSyncV2DiffSource` 要三样本机事实（扫描结果、加密位、基线）与一样
 * 远端事实（`observeRemote`）。基线落在 `<syncDir>/v2/baseline/`，装配点自己就能造；
 * 另外两样必须由宿主给 —— 扫描依赖分区适配器（`LocalScanSectionSurface`），加密位来自
 * 通道配置，两者都不该由引擎层去 `sync-*.json` 里猜（R-04：猜出来的「不知道」会变成
 * 可执行差异）。所以本工厂只把**能确定来源**的基线接上，其余三项显式列为注入参数。
 *
 * 宿主必须传什么形状：
 * - `scanLocal(groupId)`：`createLocalScanner({ groupId, providerId, deviceId, surfaceOf }).scan({ sections, deviceId })`
 *   的产物（`LocalScanResult`），分区面走 v1 适配器的 `listRelPaths()`；
 * - `encrypted(groupId)`：该组是否加密通道（来自通道配置，布尔，不读盘猜）；
 * - `observeRemote(groupId)`：通道观测三态（`{ status:'ok', manifest, objects? }` /
 *   `{ status:'missing' }` / `{ status:'corrupt', reason }`）。
 *
 * 缺任何一项都不构造差异源：宁可端点报 `capability-missing`，也不给一份「看不见远端」的
 * 差异 —— 那会把「远端读不出」算成「远端没有对象」，正是 R-01 要堵的形态。
 */
import type { RemoteObservation } from '../coordinator/safety-gate.ts'
import { createBaselineStore } from './baseline-store.ts'
import type { BaselineStore } from './baseline-store.ts'
import { createSyncV2DiffSource } from './diff-source.ts'
import type { SyncV2DiffSource } from './port.ts'
import type { LocalScanResult } from './scan.ts'

export interface SyncV2LocalDiffDepsOptions {
  /** 同步根；基线文件落在 `<syncDir>/v2/baseline/`。 */
  readonly syncDir: string
  /** 本机扫描（必须用 v1 适配器那条面，见文件头）。 */
  readonly scanLocal: (groupId: string | null) => Promise<LocalScanResult>
  /** 该 group 是否加密通道（来自通道配置，不由引擎层猜）。 */
  readonly encrypted: (groupId: string | null) => boolean
  /** 远端观测三态（通道 observer）。 */
  readonly observeRemote: (groupId: string | null) => Promise<RemoteObservation>
  /** 基线存储覆盖（测试注入；缺省 `<syncDir>/v2/baseline/`）。 */
  readonly baseline?: Pick<BaselineStore, 'read'>
  /** 骤降阈值覆盖；缺省留给安全门的 0.3。 */
  readonly maxDropRatio?: number
  /** 基线存储时钟（测试注入）。 */
  readonly now?: () => number
}

/** 组装差异源：基线自建，扫描/加密/远端观测由宿主注入。 */
export function createLocalDiffDeps(options: SyncV2LocalDiffDepsOptions): SyncV2DiffSource {
  const baseline = options.baseline ?? createBaselineStore({
    syncDir: options.syncDir,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  return createSyncV2DiffSource({
    scanLocal: options.scanLocal,
    observeRemote: options.observeRemote,
    encrypted: options.encrypted,
    baseline,
    ...(options.maxDropRatio === undefined ? {} : { maxDropRatio: options.maxDropRatio }),
  })
}
