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
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../../../core/types.ts'
import { SkillsAdapter } from '../../../adapters/skills.ts'
import type { FilesSection, SectionId } from '../../../schema/types.ts'
import { isFileSection, jsonPathOf } from '../../../schema/section-registry.ts'
import { assertPluginDataSectionBytes, PLUGIN_DATA_SYNC_MAX_BYTES } from '../../plugin-data-limit.ts'
import { resolveHomeBase } from '../v1-compat/home-base.ts'
import { createAbsoluteAreaAuthority } from './absolute-area-authority.ts'
import { createLocalScanner } from './scan.ts'
import type { LocalScanResult, LocalScanSectionSurface } from './scan.ts'

/**
 * pluginData 分区字节上限与超限错误（实现与取值理由见 `../plugin-data-limit.ts`）。
 * 这里只转出：v2 扫描与 v1 `section-export.ts` 必须用**同一条**判据。
 */
export {
  PLUGIN_DATA_SYNC_MAX_BYTES,
  PLUGIN_DATA_TOO_LARGE_CODE,
  PluginDataSectionTooLargeError,
} from '../../plugin-data-limit.ts'

/**
 * Sync v2 的适配器归一（issue #220）：`skills` 分区在 v2 只管理 `$DSH_HOME/skills` 物理文件，
 * 不把 `ctx.skills` 仅服务侧可见的虚拟技能并入扫描/执行面（默认 `SkillsAdapter` 与 v1/导出/导入口径不变）。
 */
export function adaptersForSyncV2(
  adapters: readonly ConfigAdapter<unknown>[],
): readonly ConfigAdapter<unknown>[] {
  return adapters.map((adapter) => (adapter instanceof SkillsAdapter ? adapter.forSyncV2() : adapter))
}

/** 取物理收窄的 skills 适配器登记的「仅服务侧虚拟技能」对象路径（旧 baseline 防误删/物化用）。 */
export function ignoredServicePathsOf(
  adapter: ConfigAdapter<unknown> | undefined,
): ReadonlySet<string> | undefined {
  return adapter instanceof SkillsAdapter ? adapter.ignoredVirtualPaths() : undefined
}

/** 分区级字节闸门：只对 pluginData 生效，其余分区零行为变化。 */
function assertSectionBytes(
  section: SectionId,
  files: ReadonlyMap<string, Uint8Array>,
  limit: number,
): void {
  assertPluginDataSectionBytes(section, [...files.values()].map((bytes) => bytes.byteLength), limit)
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

/**
 * 本次扫描允许的分区面（活取）。
 *
 * 为什么是 provider 而不是值：组合根只构造一次，而用户会改勾选 —— 传值等于把用户改动冻结在
 * 启动那一刻（C6 同款竞态）。provider 在每次 scan 开头求值。
 */
export interface ScanScope {
  /** 允许进载荷的分区；缺省 = 传进来的全部适配器（改造前行为）。 */
  readonly sections?: readonly SectionId[]
  /** 分区级白名单（`pluginData:<relPath>` 区域清单）。 */
  readonly includeItems?: Partial<Record<SectionId, string[]>>
  /** 被挡下的分区与原因码（只作报告用，扫描器不据此改行为）。 */
  readonly excluded?: readonly { readonly section: SectionId; readonly reason: string }[]
}

export type ScanScopeProvider = () => ScanScope | Promise<ScanScope>

export interface SectionScanOptions extends SectionScanHost {
  readonly adapters: readonly ConfigAdapter<unknown>[]
  /** 作用域 provider（缺省 = 全部适配器全量，逐字等于改造前）。 */
  readonly scope?: ScanScopeProvider
  /**
   * 分区级白名单（当前只有 pluginData 会用到：`pluginData:<relPath>` 区域清单）。
   * 缺省 = 不传 `includeItems`（= 改造前的收集面逐字节不变）。
   */
  readonly includeItems?: Partial<Record<SectionId, string[]>>
  /** pluginData 分区字节上限；缺省 {@link PLUGIN_DATA_SYNC_MAX_BYTES}（测试用来压低阈值）。 */
  readonly pluginDataMaxBytes?: number
  /**
   * 本次同步通道是否加密（`SyncRunInput.encrypted` 原样透传，BUG-12）。
   *
   * 为什么必须透传：分区面交出的字节就是**落盘字节**，加密通道下它是密文；面上一律写死
   * `encrypted: false` 会让 `manifest.sections[id].encrypted` 说假话，撤销账本就按「这是明文」
   * 把解密后的明文字节写进 `v2/ledger/blobs/`（R-02 安全门因此恒不触发）。
   *
   * 缺省 `false` = 改造前行为（未加密通道）。
   */
  readonly encrypted?: boolean
}

interface SectionFiles {
  readonly files: ReadonlyMap<string, Uint8Array>
}

/**
 * v2 对象级同步的分区基准目录：
 * - 文件类分区：沿用 `FILE_BASES`（`resolveHomeBase`）；
 * - JSON 分区：返回 `''`，对象路径由 `SECTION_JSON_PATHS`（如 `config/settings.json`）给出；
 * - 无载体分区（`secrets`）：返回 `undefined`，扫描器照旧拒绝。
 */
export function resolveSyncV2ObjectBase(section: SectionId): string | null | undefined {
  const fileBase = resolveHomeBase(section)
  if (fileBase !== undefined) return fileBase
  return jsonPathOf(section) !== null ? '' : undefined
}

/** 确定性 JSON 规范化：对象键按字典序递归排列，避免键序抖动触发假差异。 */
function canonicalizeJsonValue(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => canonicalizeJsonValue(item))
  const record = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    const entry = record[key]
    if (entry !== undefined) out[key] = canonicalizeJsonValue(entry)
  }
  return out
}

/**
 * JSON 分区里「同一份内容、不同机器必然不同」的**观测字段**（BUG-16）：
 * - `revision`：本机乐观锁计数，每次本机写入自增，跨设备毫无可比性；
 * - `secrets`：本机密钥槽观测（`[{ path, set }]`，`set` 是本机是否已配置）。
 *
 * 不剥离的后果是**哈希漂移**：两台机器值一模一样，v2 对象 hash 却不同 ⇒ 每轮都判「本地有改动」，
 * push/pull 无限循环、并把同一份配置算成假冲突。
 *
 * 剥离方式是**删字段**而不是填默认值：`revision: 0` 是伪造一个本机从未观测到的值，
 * 读侧无法区分「没见过」与「真的是 0」（缺失 = 未知，绝不猜）。为此 `settings.validate`
 * 已放宽为「`revision` 缺省合法、存在则必须是数字」（同队改动，见该文件注释）。
 *
 * 为什么按**形状**判而不是按名字全删：providers 的记录是 `{ route, namespace, revision,
 * secrets, ...provider 配置, raw }` 展开而来，用户配置里同名的键是**真实内容**，
 * 只有在它长得像观测字段（数字 / `{path,set}` 数组）时才剥离。
 *
 * 覆盖两个分区组：`namespaces[*]`（settings / ui）与 `providers[*]`（providers）。两边的
 * `validate()` 都按同一口径放宽为「`revision` 缺省合法、存在则必须是数字」。
 */
function compareDeterministicStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function stringField(record: unknown, key: string): string {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return ''
  const val = (record as Record<string, unknown>)[key]
  return typeof val === 'string' ? val : ''
}

function sortRecordsBy(list: readonly unknown[], keyOf: (item: unknown) => string): unknown[] {
  return [...list].sort((a, b) => compareDeterministicStrings(keyOf(a), keyOf(b)))
}

function sortStringArrayField(record: Record<string, unknown>, key: string): Record<string, unknown> {
  const arr = record[key]
  if (!Array.isArray(arr) || !arr.every((entry) => typeof entry === 'string')) return record
  return { ...record, [key]: [...arr].sort(compareDeterministicStrings) }
}

function stripVolatileRecordField(record: unknown, groupKey: 'namespaces' | 'providers'): unknown {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return record
  const source = record as Record<string, unknown>
  let out: Record<string, unknown> | null = null
  const secrets = source.secrets
  const looksLikeObservation = secrets === undefined
    || (Array.isArray(secrets) && secrets.every((entry) => entry === null || typeof entry === 'object'))
  if (typeof source.revision === 'number') {
    out = { ...(out ?? source) }
    delete out.revision
  }
  if (secrets !== undefined && looksLikeObservation) {
    out = { ...(out ?? source) }
    delete out.secrets
  }
  // issue #247：`applies`（宿主运行时作用域观测数组）随插件加载状态变化，不进身份字节。
  if (Array.isArray(source.applies) && source.applies.every((entry) => typeof entry === 'string')) {
    out = { ...(out ?? source) }
    delete out.applies
  }
  // issue #247：`namespaces[*].base` 是 schema 默认值（代码版本元数据，导出侧已把 undefined value
  // 归一为 base ?? {}，导入侧只写 value），不进身份字节，避免跨版本/插件升级触发假差异。
  if (groupKey === 'namespaces' && 'base' in source) {
    out = { ...(out ?? source) }
    delete out.base
  }
  return out ?? record
}

/**
 * 身份投影：
 * 1. 对 settings/ui 的 `namespaces[*]` 与 providers 的 `providers[*]` 剥离宿主易变观测字段
 *    （绝不递归进 `value` / `raw`：用户配置里的同名键是真实内容）；
 * 2. 对 plugins / workspaces / mcp / prompts / credentialsStatus 等语义无序数组按主键确定性排序，
 *    消除宿主枚举顺序抖动造成的哈希漂移。
 */
function projectJsonIdentity(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value
  const source = value as Record<string, unknown>
  let out: Record<string, unknown> | null = null
  for (const groupKey of ['namespaces', 'providers'] as const) {
    const group = source[groupKey]
    if (group === null || typeof group !== 'object' || Array.isArray(group)) continue
    out ??= { ...source }
    out[groupKey] = Object.fromEntries(
      Object.entries(group as Record<string, unknown>)
        .map(([name, record]) => [name, stripVolatileRecordField(record, groupKey)]),
    )
  }

  // plugins 分区：按包名 / 补丁行主键排序，消除 listInstalled() 等枚举顺序抖动
  if (Array.isArray(source.plugins) && Array.isArray(source.patch)) {
    out ??= { ...source }
    out.plugins = sortRecordsBy(
      source.plugins.map((entry) =>
        entry !== null && typeof entry === 'object' && !Array.isArray(entry)
          ? sortStringArrayField(entry as Record<string, unknown>, 'inBundles')
          : entry),
      (entry) => stringField(entry, 'name'),
    )
    out.patch = sortRecordsBy(
      source.patch.map((entry) =>
        entry !== null && typeof entry === 'object' && !Array.isArray(entry)
          ? sortStringArrayField(entry as Record<string, unknown>, 'redactedPaths')
          : entry),
      (entry) => `${stringField(entry, 'file')}\0${stringField(entry, 'lineId')}`,
    )
    if (Array.isArray(source.patchFiles)) {
      out.patchFiles = sortRecordsBy(source.patchFiles, (entry) => stringField(entry, 'relativePath'))
    }
    if (Array.isArray(source.localTarballs)) {
      out.localTarballs = sortRecordsBy(
        source.localTarballs,
        (entry) => `${stringField(entry, 'packageName')}\0${stringField(entry, 'relativePath')}`,
      )
    }
  }

  // workspaces 分区：按工作区 id 及会话 id 集合排序
  if (Array.isArray(source.workspaces)) {
    out ??= { ...source }
    out.workspaces = sortRecordsBy(
      source.workspaces.map((entry) =>
        entry !== null && typeof entry === 'object' && !Array.isArray(entry)
          ? sortStringArrayField(entry as Record<string, unknown>, 'sessionIds')
          : entry),
      (entry) => stringField(entry, 'id'),
    )
    if (Array.isArray(source.archivedSessionIds) && source.archivedSessionIds.every((x) => typeof x === 'string')) {
      out.archivedSessionIds = [...(source.archivedSessionIds as string[])].sort(compareDeterministicStrings)
    }
    if (Array.isArray(source.pinnedSessionIds) && source.pinnedSessionIds.every((x) => typeof x === 'string')) {
      out.pinnedSessionIds = [...(source.pinnedSessionIds as string[])].sort(compareDeterministicStrings)
    }
  }

  // mcp / prompts / credentialsStatus 分区：按主键排序
  if (Array.isArray(source.servers)) {
    out ??= { ...source }
    out.servers = sortRecordsBy(source.servers, (entry) => stringField(entry, 'serverName'))
  }
  if (Array.isArray(source.prompts)) {
    out ??= { ...source }
    out.prompts = sortRecordsBy(source.prompts, (entry) => stringField(entry, 'id'))
  }
  if (Array.isArray(source.credentials)) {
    out ??= { ...source }
    out.credentials = sortRecordsBy(source.credentials, (entry) => stringField(entry, 'ref'))
  }

  return out ?? value
}

const UTF8_ENCODER = new TextEncoder()

/**
 * 把 JSON 分区数据编成确定性 UTF-8 字节（2 空格缩进 + 尾换行，便于字段级与行级合并）。
 *
 * 这里同时是 **v2 身份字节**的唯一出口：导出载荷、执行器写前复核（`applyJsonSectionPayload`）、
 * 恢复 side 的 noop 判定（`host-restore`）都走它。三处必须同域，否则「本机当前 hash」与
 * 「远端对象 hash」永远不相等，落地判定就失效 —— 因此易变字段剥离必须落在这一层（BUG-16）。
 */
export function canonicalJsonBytes(value: unknown): Uint8Array {
  return UTF8_ENCODER.encode(`${JSON.stringify(canonicalizeJsonValue(projectJsonIdentity(value)), null, 2)}\n`)
}

/**
 * 一次 `ExportSection` 里真正的文件条目（BUG-01）。
 *
 * 事实源是 `data.files`：`FileCollectionAdapter.export()` 返回
 * `{ sectionId, data: { version: 1, files: [...] }, counts, warnings }`，ZIP 打包侧
 * （`core/exporter.ts`）也是从 `section.data.files` 取的。顶层可选字段 `ExportSection.files`
 * 在生产里**没有任何生产者**：只读它等于把所有文件类分区扫成 0 文件 —— 有基线时还会被 diff
 * 判成「本机把这些文件都删了」，进而批量删除远端对象。因此以 `data.files` 为准，
 * 顶层字段只作旧调用方 / 手工构造载荷的兼容回退（两者都缺 = 真的没有文件）。
 */
function fileEntriesOf(exported: ExportSection<unknown>): readonly { relativePath: string; data: Uint8Array }[] {
  const data = exported.data as Partial<FilesSection> | null | undefined
  const fromPayload = data !== null && typeof data === 'object' && Array.isArray(data.files) ? data.files : undefined
  const legacy = exported.files
  if (fromPayload === undefined) return legacy ?? []
  if (legacy === undefined || legacy.length === 0) return fromPayload
  // 两个位置都有条目（手工构造的载荷）：载荷是事实源，顶层只补载荷里没有的路径。
  const seen = new Set(fromPayload.map((entry) => entry.relativePath))
  return [...fromPayload, ...legacy.filter((entry) => !seen.has(entry.relativePath))]
}

/** 从一次 `adapter.export()` 提取该分区的全部 v2 对象（文件类 + JSON 类统一口径）。 */
export function extractSectionObjects(
  sectionId: SectionId,
  exported: ExportSection<unknown>,
): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  if (isFileSection(sectionId)) {
    for (const entry of fileEntriesOf(exported)) files.set(entry.relativePath, entry.data)
    return files
  }
  const jsonPath = jsonPathOf(sectionId)
  if (jsonPath !== null && exported.data !== undefined) {
    files.set(jsonPath, canonicalJsonBytes(exported.data))
  }
  for (const entry of fileEntriesOf(exported)) {
    if (!files.has(entry.relativePath)) files.set(entry.relativePath, entry.data)
  }
  return files
}

/**
 * 同步对象路径映射（issue #179）：customData 的 absolute 区域导出相对路径是 `//abs`
 * （ZIP 同形编码），同步对象面必须换成 `@abs/<rootKey>[/<rel>]`，不把原始绝对路径写进远端。
 * 其余分区/路径原样返回（零行为变化）。
 */
export function mapSectionObjectPaths(
  sectionId: SectionId,
  files: Map<string, Uint8Array>,
  host: HostContext,
): Map<string, Uint8Array> {
  if (sectionId !== 'customData') return files
  if (![...files.keys()].some((key) => key.startsWith('//'))) return files
  const authority = createAbsoluteAreaAuthority(host)
  const mapped = new Map<string, Uint8Array>()
  for (const [relativePath, bytes] of files) {
    if (!relativePath.startsWith('//')) {
      mapped.set(relativePath, bytes)
      continue
    }
    const encoded = authority.encode(relativePath)
    if (encoded !== null) mapped.set(encoded, bytes)
  }
  return mapped
}

/** 每个分区只 export 一次：一次 scan 里 listRelPaths + readBytes 会重复问同一分区。 */
async function collectSectionFiles(
  adapters: readonly ConfigAdapter<unknown>[],
  host: HostContext,
  scope: ScanScope | undefined,
  fallbackIncludeItems: Partial<Record<SectionId, string[]>> | undefined,
  pluginDataMaxBytes: number,
): Promise<Map<SectionId, SectionFiles>> {
  const allowed = scope?.sections
  const includeItems = scope?.includeItems ?? fallbackIncludeItems
  const out = new Map<SectionId, SectionFiles>()
  for (const adapter of adaptersForSyncV2(adapters)) {
    // 作用域收窄发生在 **export 之前**：不在作用域里的分区连目录都不扫（省 I/O，也不给
    // 「扫了又丢」留静默路径）。
    if (allowed !== undefined && !allowed.includes(adapter.id)) continue
    const section = await adapter.export(host, exportOptionsFor(adapter.id, includeItems))
    const files = mapSectionObjectPaths(adapter.id, extractSectionObjects(adapter.id, section), host)
    if (files.size === 0) continue
    assertSectionBytes(adapter.id, files, pluginDataMaxBytes)
    out.set(adapter.id, { files })
  }
  return out
}

export interface SectionSurfaceOptions {
  readonly adapters: readonly ConfigAdapter<unknown>[]
  readonly host: HostContext
  /** 活取作用域（提供 `includeItems` 白名单，与 `makeSectionScanLocal` 同口径）。 */
  readonly scope?: ScanScopeProvider
  /** 同 {@link SectionScanOptions.includeItems}。 */
  readonly includeItems?: Partial<Record<SectionId, string[]>>
  /** 同 {@link SectionScanOptions.pluginDataMaxBytes}。 */
  readonly pluginDataMaxBytes?: number
  /** 同 {@link SectionScanOptions.encrypted}（执行器侧必须与扫描侧同域，否则两边对同一分区说法不一致）。 */
  readonly encrypted?: boolean
}

/**
 * 分区 → 面（每次调用按需新建一次 export，绝不跨轮永久缓存）。
 *
 * 与 `makeSectionScanLocal` 的区别：那个是「一次拿全部分区的清单」，本函数是
 * 「按分区取面」，给执行器（`executor.ts`）用 —— 它一次只处理一个分区，
 * 没必要为写一个分区把整棵 home export 一遍。两者共用同一条适配器口径（`adapter.export`），
 * 不复制收窄规则：复制就会漂移，漂移的后果是「hash 按另一条路径算」。
 *
 * 为什么不能跨调用缓存：同一轮 `pull` 写盘后 `computeNextBaseline` 会立刻再调 `scan()`，
 * 且常驻进程里用户会改配置 —— 永久缓存会让基线写回旧字节、后续同步失明（P0-03）。
 * 单次 `scan()` 内部的 `listRelPaths` 与 `readBytes` 共用同一份 `files` Promise，保证同次扫描字节一致。
 */
export function makeSectionSurfaceOf(
  options: SectionSurfaceOptions,
): (section: SectionId) => LocalScanSectionSurface | undefined {
  const adapterById = new Map<SectionId, ConfigAdapter<unknown>>()
  for (const adapter of adaptersForSyncV2(options.adapters)) adapterById.set(adapter.id, adapter)
  const pluginDataMaxBytes = options.pluginDataMaxBytes ?? PLUGIN_DATA_SYNC_MAX_BYTES
  const encrypted = options.encrypted === true

  const filesOf = async (adapter: ConfigAdapter<unknown>): Promise<Map<string, Uint8Array>> => {
    const scope = options.scope === undefined ? undefined : await options.scope()
    const includeItems = scope?.includeItems ?? options.includeItems
    const section = await adapter.export(options.host, exportOptionsFor(adapter.id, includeItems))
    const files = mapSectionObjectPaths(adapter.id, extractSectionObjects(adapter.id, section), options.host)
    assertSectionBytes(adapter.id, files, pluginDataMaxBytes)
    return files
  }

  return (section) => {
    const adapter = adapterById.get(section)
    if (adapter === undefined) return undefined
    let filesPromise: Promise<Map<string, Uint8Array>> | undefined
    const getFiles = (): Promise<Map<string, Uint8Array>> => {
      filesPromise ??= filesOf(adapter)
      return filesPromise
    }
    return {
      section,
      encrypted,
      listRelPaths: async () => [...(await getFiles()).keys()],
      readBytes: async (relativePath: string) => {
        const bytes = (await getFiles()).get(relativePath)
        if (bytes === undefined) {
          const error = new Error(`sync-v2-scan: relative path not found: ${relativePath}`)
          ;(error as { code?: string }).code = 'ENOENT'
          throw error
        }
        return bytes
      },
    }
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
  // 通道加密态（BUG-12）：manifest.sections[id].encrypted 必须由它决定，不是默认 false。
  const encrypted = options.encrypted === true

  return async (_groupId: string | null): Promise<LocalScanResult> => {
    const scope = options.scope === undefined ? undefined : await options.scope()
    const collected = await collectSectionFiles(
      options.adapters,
      options.host,
      scope,
      options.includeItems,
      options.pluginDataMaxBytes ?? PLUGIN_DATA_SYNC_MAX_BYTES,
    )
    const sections = [...collected.keys()]
    const surfaces = new Map<SectionId, LocalScanSectionSurface>()
    for (const [section, sectionFiles] of collected) {
      surfaces.set(section, {
        section,
        encrypted,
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
      homeBaseOf: resolveSyncV2ObjectBase,
      ...(options.now === undefined ? {} : { now: () => new Date(options.now!()).toISOString() }),
    })
    return await scanner.scan({ sections, deviceId })
  }
}
