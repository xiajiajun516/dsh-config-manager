/**
 * 用 v1 适配器面构造 `scanLocal`（WS-H）：把「本机有哪些文件、每个文件多少字节」交给 `scan.ts`，
 * 不另写 walker。
 *
 * 为什么必须走 `adapter.export(host, …)`：文件类分区的收集面（收窄规则、跳过项、sessions 布局）
 * 只有适配器知道；在引擎层复制一份 `readdir` 就等于第二套口径，hash 一旦与适配器不同，diff 会
 * 把「本机没变」算成变更。
 *
 * 依赖面（有意收窄，便于测试造桩）：只依赖 `host` 原样透传给 `adapter.export`（适配器自己决定
 * 用其中哪些字段）与 `adapters` 的 `id`/`export`。本函数不读凭据、不读 `sync-*.json`、不写盘。
 * `groupId` 在 v2 尚无注册表，按「单通道」语义忽略（`null` = 当前通道）；group→分区的映射等
 * 同步组落地后再补。
 */
import type { ConfigAdapter } from '../../../core/types.ts'
import type { ExportOptions, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import { SYNC_V2_MAX_OBJECT_BYTES } from '../contracts.ts'
import { createLocalScanner } from './scan.ts'
import type { LocalScanResult, LocalScanSectionSurface } from './scan.ts'

/**
 * pluginData 单个分区的字节硬上限（= 一次同步包里插件数据这一块的上限）。
 *
 * **取值同源**：直接取 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB），不另写一个字面量 ——
 * 两个上限必须一起变，写死两份就是下一次「改了一处、另一处还在旧档」的隐患。
 *
 * 为什么必须在这里再判一次（v2 已有 `SYNC_V2_MAX_OBJECT_BYTES` 的对象级闸门）：
 * 对象级闸门只能拒绝「单个文件太大」，一个分区由 N 个小文件凑到 300 MiB 时它一声不响；
 * 而 v2 没有流式入口 —— 整块进内存是结构性的（见 `contracts.ts` 的 64 MiB 论证），
 * 分区整体超限同样能把 DSH 宿主拖进 OOM。
 *
 * 超限**报码** `plugin-data-too-large`：绝不静默截断、绝不整块跳过（跳过等于远端那份被少带，
 * 而报告还写着成功）。
 */
export const PLUGIN_DATA_SYNC_MAX_BYTES = SYNC_V2_MAX_OBJECT_BYTES

/** 超限错误码（与 `SYNC_V2_MAX_OBJECT_BYTES` 的 `object-too-large` 并列，绝不混用）。 */
export const PLUGIN_DATA_TOO_LARGE_CODE = 'plugin-data-too-large' as const

/** pluginData 分区超过 {@link PLUGIN_DATA_SYNC_MAX_BYTES}（**不带截断的半截载荷**）。 */
export class PluginDataSectionTooLargeError extends Error {
  readonly code = PLUGIN_DATA_TOO_LARGE_CODE
  readonly section: SectionId
  readonly bytes: number
  readonly limit: number
  constructor(section: SectionId, bytes: number, limit: number) {
    super(`sync-v2-scan: ${section} is ${bytes} bytes, over the ${limit}-byte section limit; nothing was shipped`)
    this.name = 'PluginDataSectionTooLargeError'
    this.section = section
    this.bytes = bytes
    this.limit = limit
  }
}

/** 分区级字节闸门：只对 pluginData 生效，其余分区零行为变化。 */
function assertSectionBytes(
  section: SectionId,
  files: ReadonlyMap<string, Uint8Array>,
  limit: number,
): void {
  if (section !== 'pluginData') return
  let total = 0
  for (const bytes of files.values()) total += bytes.byteLength
  if (total > limit) throw new PluginDataSectionTooLargeError(section, total, limit)
}

/**
 * 适配器导出参数。
 *
 * `slice === undefined` 时必须**逐字**返回 `{ includeSecrets: false }` —— 这是「用户没勾插件数据
 * 时，载荷与改造前逐字节一致」的实现口径：多带一个 `includeItems: {}` 也会让基类走另一条分支。
 */
function exportOptionsFor(
  section: SectionId,
  includeItems: Partial<Record<SectionId, string[]>> | undefined,
): ExportOptions {
  const slice = includeItems?.[section]
  if (slice === undefined) return { includeSecrets: false }
  return { includeSecrets: false, includeItems: { [section]: [...slice] } }
}

export interface SectionScanHost {
  /** 原样透传给 `adapter.export`；适配器只用到它自己的那几个字段。 */
  readonly host: HostContext
  /** 缺省 `local-device`（diff 只用清单里的 objects，不比较设备身份）。 */
  readonly deviceId?: string
  readonly now?: () => number
}

export interface SectionScanOptions extends SectionScanHost {
  readonly adapters: readonly ConfigAdapter<unknown>[]
  /**
   * 分区级白名单（当前只有 pluginData 会用到：`pluginData:<relPath>` 区域清单）。
   * 缺省 = 不传 `includeItems`（= 改造前的收集面逐字节不变）。
   */
  readonly includeItems?: Partial<Record<SectionId, string[]>>
  /** pluginData 分区字节上限；缺省 {@link PLUGIN_DATA_SYNC_MAX_BYTES}（测试用来压低阈值）。 */
  readonly pluginDataMaxBytes?: number
}

interface SectionFiles {
  readonly files: ReadonlyMap<string, Uint8Array>
}

/** 每个分区只 export 一次：一次 scan 里 listRelPaths + readBytes 会重复问同一分区。 */
async function collectSectionFiles(
  adapters: readonly ConfigAdapter<unknown>[],
  host: HostContext,
  includeItems: Partial<Record<SectionId, string[]>> | undefined,
  pluginDataMaxBytes: number,
): Promise<Map<SectionId, SectionFiles>> {
  const out = new Map<SectionId, SectionFiles>()
  for (const adapter of adapters) {
    const section = await adapter.export(host, exportOptionsFor(adapter.id, includeItems))
    const entries = section.files ?? []
    if (entries.length === 0) continue
    const files = new Map<string, Uint8Array>()
    for (const entry of entries) files.set(entry.relativePath, entry.data)
    assertSectionBytes(adapter.id, files, pluginDataMaxBytes)
    out.set(adapter.id, { files })
  }
  return out
}

export interface SectionSurfaceOptions {
  readonly adapters: readonly ConfigAdapter<unknown>[]
  readonly host: HostContext
  /** 同 {@link SectionScanOptions.includeItems}。 */
  readonly includeItems?: Partial<Record<SectionId, string[]>>
  /** 同 {@link SectionScanOptions.pluginDataMaxBytes}。 */
  readonly pluginDataMaxBytes?: number
}

/**
 * 分区 → 面（按需 export，同一个分区只 export 一次并缓存）。
 *
 * 与 `makeSectionScanLocal` 的区别：那个是「一次拿全部分区的清单」，本函数是
 * 「按分区取面」，给执行器（`executor.ts`）用 —— 它一次只处理一个分区，
 * 没必要为写一个分区把整棵 home export 一遍。两者共用同一条适配器口径（`adapter.export`），
 * 不复制收窄规则：复制就会漂移，漂移的后果是「hash 按另一条路径算」。
 */
export function makeSectionSurfaceOf(
  options: SectionSurfaceOptions,
): (section: SectionId) => LocalScanSectionSurface | undefined {
  const adapterById = new Map<SectionId, ConfigAdapter<unknown>>()
  for (const adapter of options.adapters) adapterById.set(adapter.id, adapter)
  const pluginDataMaxBytes = options.pluginDataMaxBytes ?? PLUGIN_DATA_SYNC_MAX_BYTES
  const cache = new Map<SectionId, { surface: LocalScanSectionSurface; files: Promise<Map<string, Uint8Array>> }>()

  const filesOf = (adapter: ConfigAdapter<unknown>): Promise<Map<string, Uint8Array>> => {
    return adapter.export(options.host, exportOptionsFor(adapter.id, options.includeItems)).then((section) => {
      const files = new Map<string, Uint8Array>()
      for (const entry of section.files ?? []) files.set(entry.relativePath, entry.data)
      assertSectionBytes(adapter.id, files, pluginDataMaxBytes)
      return files
    })
  }

  return (section) => {
    const cached = cache.get(section)
    if (cached !== undefined) return cached.surface
    const adapter = adapterById.get(section)
    if (adapter === undefined) return undefined
    const files = filesOf(adapter)
    const surface: LocalScanSectionSurface = {
      section,
      encrypted: false,
      listRelPaths: async () => [...(await files).keys()],
      readBytes: async (relativePath: string) => {
        const bytes = (await files).get(relativePath)
        if (bytes === undefined) {
          const error = new Error(`sync-v2-scan: relative path not found: ${relativePath}`)
          ;(error as { code?: string }).code = 'ENOENT'
          throw error
        }
        return bytes
      },
    }
    cache.set(section, { surface, files })
    return surface
  }
}

/**
 * 构造 `ScanLocal`：返回 `(groupId) => Promise<LocalScanResult>`。
 *
 * 每次调用都重新 export（同步前必须看到最新字节；缓存只能在单次 scan 内）。
 */
export function makeSectionScanLocal(
  options: SectionScanOptions,
): (groupId: string | null) => Promise<LocalScanResult> {
  const deviceId = options.deviceId ?? 'local-device'

  return async (_groupId: string | null): Promise<LocalScanResult> => {
    const collected = await collectSectionFiles(
      options.adapters,
      options.host,
      options.includeItems,
      options.pluginDataMaxBytes ?? PLUGIN_DATA_SYNC_MAX_BYTES,
    )
    const sections = [...collected.keys()]
    const surfaces = new Map<SectionId, LocalScanSectionSurface>()
    for (const [section, sectionFiles] of collected) {
      surfaces.set(section, {
        section,
        encrypted: false,
        listRelPaths: async () => [...sectionFiles.files.keys()],
        readBytes: async (relativePath: string) => {
          const bytes = sectionFiles.files.get(relativePath)
          if (bytes === undefined) {
            const error = new Error(`sync-v2-scan: relative path not found: ${relativePath}`)
            ;(error as { code?: string }).code = 'ENOENT'
            throw error
          }
          return bytes
        },
      })
    }
    const scanner = createLocalScanner({
      groupId: 'local',
      providerId: 'local',
      surfaceOf: (section) => surfaces.get(section),
      ...(options.now === undefined ? {} : { now: () => new Date(options.now!()).toISOString() }),
    })
    return await scanner.scan({ sections, deviceId })
  }
}
