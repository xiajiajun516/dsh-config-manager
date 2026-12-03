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
import type { HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import { createLocalScanner } from './scan.ts'
import type { LocalScanResult, LocalScanSectionSurface } from './scan.ts'

export interface SectionScanHost {
  /** 原样透传给 `adapter.export`；适配器只用到它自己的那几个字段。 */
  readonly host: HostContext
  /** 缺省 `local-device`（diff 只用清单里的 objects，不比较设备身份）。 */
  readonly deviceId?: string
  readonly now?: () => number
}

export interface SectionScanOptions extends SectionScanHost {
  readonly adapters: readonly ConfigAdapter<unknown>[]
}

interface SectionFiles {
  readonly files: ReadonlyMap<string, Uint8Array>
}

/** 每个分区只 export 一次：一次 scan 里 listRelPaths + readBytes 会重复问同一分区。 */
async function collectSectionFiles(
  adapters: readonly ConfigAdapter<unknown>[],
  host: HostContext,
): Promise<Map<SectionId, SectionFiles>> {
  const out = new Map<SectionId, SectionFiles>()
  for (const adapter of adapters) {
    const section = await adapter.export(host, { includeSecrets: false })
    const entries = section.files ?? []
    if (entries.length === 0) continue
    const files = new Map<string, Uint8Array>()
    for (const entry of entries) files.set(entry.relativePath, entry.data)
    out.set(adapter.id, { files })
  }
  return out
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
    const collected = await collectSectionFiles(options.adapters, options.host)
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
