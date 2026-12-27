/**
 * section-scan：同步面（v2 载荷装配）的五条口径。
 *
 *  ① **零变化**：没配 pluginData 白名单时，适配器收到的导出参数必须逐字等于
 *     `{ includeSecrets: false }` —— 多带一个 `includeItems: {}` 都会让基类走另一条分支，
 *     那是「默认改了别人的载荷」。
 *  ② **白名单收窄**：`includeItems.pluginData` 只把被勾选的区域交给载荷。
 *  ③ **64 MiB 硬上限报码**：分区整体超限必须抛 `plugin-data-too-large`，
 *     绝不静默截断、也绝不整块跳过（跳过 = 远端少一份 + 报告写着成功）。
 *  ④ **BUG-01（P0）**：`FileCollectionAdapter.export()` 的真实载荷在 `data.files`，不在顶层
 *     `ExportSection.files`。逐区文件计数与字节哈希必须与磁盘夹具精确一致 ——
 *     本文件旧版夹具把 `files` 摆在顶层，正是掩盖该 P0 的「虚假信心」来源，因此夹具改成
 *     **真实基类的导出形状**（`data: { version: 1, files: [...] }`），根分区用生产里同款的
 *     「baseDir '' + 覆写 listRelPaths」白名单收集。
 *  ⑤ **BUG-16（P1）**：JSON 分区的单机易变字段（`revision` / `secrets[*].set`）不得参与 v2
 *     身份字节，否则同内容跨设备永不相同、每轮都判「本地有改动」。
 *
 * 阈值在测试里压低（`pluginDataMaxBytes`）：真实 64 MiB 既吃内存又慢，与仓库既有
 * 「测试用受保护钩子压阈值」同一套路（见 `file-collection.ts` 的 `sectionByteLimit()`）。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { RecursiveListing } from '../../../utils/recursive-walk.ts'
import { FileCollectionAdapter } from '../../../adapters/file-collection.ts'
import { listFilesDetailed } from '../../../adapters/link-report.ts'
import { makeContext } from '../../../adapters/test-helpers.ts'
import { FILE_BASES } from '../../../core/backup.ts'
import { ProvidersAdapter } from '../../../adapters/providers.ts'
import { SettingsAdapter } from '../../../adapters/settings.ts'
import type { SettingsSection } from '../../../schema/types.ts'
import {
  canonicalJsonBytes,
  makeSectionScanLocal,
  makeSectionSurfaceOf,
  PLUGIN_DATA_SYNC_MAX_BYTES,
  PLUGIN_DATA_TOO_LARGE_CODE,
  PluginDataSectionTooLargeError,
} from './section-scan.ts'

const HOST = {} as HostContext
const UTF8 = new TextEncoder()

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

interface FakeAdapter extends ConfigAdapter<unknown> {
  readonly seen: ExportOptions[]
}

/**
 * 假适配器的**真实导出形状**：文件条目挂在 `data.files`（`FilesSection`），顶层没有 `files`。
 *
 * 旧版在顶层造假字段，于是 `extractSectionObjects` 读错位置也照样绿 —— 这就是 BUG-01 被
 * 掩盖的方式。改成真实形状后，任何「读顶层 files」的实现都会在这里红。
 */
function fakeSection(id: SectionId, files: Record<string, number>): ExportSection<unknown> {
  const entries = Object.entries(files).map(([relativePath, size]) => {
    const data = new Uint8Array(size)
    return { relativePath, data, contentHash: sha256Of(data) }
  })
  return {
    sectionId: id,
    data: { version: 1, files: entries },
    counts: { files: entries.length },
    warnings: [],
  }
}

/** 假适配器：如实记录收到的导出参数，并按 `files` 造页（字节数由夹具给，不真分配 64 MiB）。 */
function fakeAdapter(id: SectionId, files: Record<string, number>, units?: (options: ExportOptions) => readonly string[] | undefined): FakeAdapter {
  const seen: ExportOptions[] = []
  return {
    id,
    displayName: id,
    defaultIncluded: false,
    portability: 'deviceSpecific',
    fileCollection: true,
    seen,
    export: async (_ctx: HostContext, options: ExportOptions) => {
      seen.push(options)
      const allow = units?.(options)
      const picked = allow === undefined
        ? files
        : Object.fromEntries(Object.entries(files).filter(([rel]) => allow.some((id2) => rel.startsWith(id2.slice('pluginData:'.length)))))
      return fakeSection(id, picked)
    },
  } as unknown as FakeAdapter
}

test('没配白名单 ⇒ 导出参数与改造前逐字一致（默认零变化）', async () => {
  const adapter = fakeAdapter('pluginData', { '.a/data/x': 4 })
  const scan = makeSectionScanLocal({ adapters: [adapter], host: HOST })
  await scan(null)
  assert.equal(adapter.seen.length, 1)
  assert.deepEqual(adapter.seen[0], { includeSecrets: false }, '多一个键就换了分支，载荷不再逐字节一致')
  assert.deepEqual(Object.keys(adapter.seen[0]!), ['includeSecrets'])
})

test('includeItems.pluginData ⇒ 只带被勾选的区域（白名单如实下传）', async () => {
  const adapter = fakeAdapter(
    'pluginData',
    { '.a/data/x': 4, '.b/runtime/y': 4 },
    (options) => options.includeItems?.['pluginData'],
  )
  const scan = makeSectionScanLocal({
    adapters: [adapter],
    host: HOST,
    includeItems: { pluginData: ['pluginData:.a/data'] },
  })
  const result = await scan(null)
  assert.deepEqual(adapter.seen[0], {
    includeSecrets: false,
    includeItems: { pluginData: ['pluginData:.a/data'] },
  })
  const paths = Object.keys(result.manifest.objects)
  assert.equal(paths.length, 1, JSON.stringify(paths))
  assert.ok(paths[0]!.includes('.a/data/x'), paths[0])
  assert.equal(paths.some((path) => path.includes('.b/runtime/y')), false)
})

test('pluginData 分区超上限 ⇒ 抛 plugin-data-too-large（绝不静默截断/跳过）', async () => {
  const adapter = fakeAdapter('pluginData', { '.a/data/x': 6, '.b/runtime/y': 6 })
  const scan = makeSectionScanLocal({ adapters: [adapter], host: HOST, pluginDataMaxBytes: 10 })
  await assert.rejects(
    () => scan(null),
    (error: unknown) => {
      assert.ok(error instanceof PluginDataSectionTooLargeError)
      assert.equal(error.code, PLUGIN_DATA_TOO_LARGE_CODE)
      assert.equal(error.section, 'pluginData')
      assert.equal(error.bytes, 12, '报的是真实总量（不是被截断后的保留量）')
      assert.equal(error.limit, 10)
      return true
    },
  )
})

test('闸门只对 pluginData 生效：其它分区超同一阈值照常进载荷', async () => {
  const adapter = fakeAdapter('skills', { 'big/skill.md': 1000 })
  const scan = makeSectionScanLocal({ adapters: [adapter], host: HOST, pluginDataMaxBytes: 10 })
  const result = await scan(null)
  assert.equal(Object.keys(result.manifest.objects).length, 1)
  assert.equal(result.stats.bytes, 1000)
})

test('执行器侧（makeSectionSurfaceOf）同样受闸门与白名单约束', async () => {
  const big = fakeAdapter('pluginData', { '.a/data/x': 6, '.b/runtime/y': 6 })
  const surface = makeSectionSurfaceOf({ adapters: [big], host: HOST, pluginDataMaxBytes: 10 })('pluginData')
  assert.ok(surface !== undefined)
  await assert.rejects(() => surface.listRelPaths(), (error: unknown) => {
    assert.ok(error instanceof PluginDataSectionTooLargeError)
    return true
  })

  const narrowed = fakeAdapter(
    'pluginData',
    { '.a/data/x': 4, '.b/runtime/y': 4 },
    (options) => options.includeItems?.['pluginData'],
  )
  const only = makeSectionSurfaceOf({
    adapters: [narrowed],
    host: HOST,
    includeItems: { pluginData: ['pluginData:.a/data'] },
  })('pluginData')
  assert.deepEqual(await only!.listRelPaths(), ['.a/data/x'])
})

test('上限常量与 v2 对象级闸门同值（64 MiB）', () => {
  assert.equal(PLUGIN_DATA_SYNC_MAX_BYTES, 64 * 1024 * 1024)
})

test('JSON 分区（settings 等）产出规范对象路径与确定性字节，不再报 home-base-unknown', async () => {
  const jsonAdapter: ConfigAdapter<unknown> = {
    id: 'settings',
    displayName: 'Settings',
    defaultIncluded: true,
    portability: 'portable',
    export: async () => ({
      sectionId: 'settings',
      data: { b: 2, a: { z: true, y: 1 } },
      counts: { namespaces: 2 },
      warnings: [],
    }),
  } as unknown as ConfigAdapter<unknown>

  const scan = makeSectionScanLocal({ adapters: [jsonAdapter], host: HOST })
  const result = await scan(null)
  assert.deepEqual(Object.keys(result.manifest.objects), ['config/settings.json'])
  assert.equal(result.manifest.sections['settings']?.objectCount, 1)

  const surface = makeSectionSurfaceOf({ adapters: [jsonAdapter], host: HOST })('settings')
  assert.ok(surface !== undefined)
  assert.deepEqual(await surface.listRelPaths(), ['config/settings.json'])
  const bytes = await surface.readBytes('config/settings.json')
  assert.equal(
    new TextDecoder().decode(bytes),
    '{\n  "a": {\n    "y": 1,\n    "z": true\n  },\n  "b": 2\n}\n',
  )
})

/* ------------------------------------------------------------------ *
 * BUG-01：真实 FileCollectionAdapter 导出形状（data.files）
 * ------------------------------------------------------------------ */

/**
 * 真实收集面探针：**直接用生产基类** `FileCollectionAdapter`，只把「收哪些文件」换成夹具。
 *
 * 为什么根分区要覆写 `listRelPaths`：生产里 `agentInstructions` / `pluginFiles` / `pluginData` /
 * `pluginAssets` / `extras` 的 `baseDir` 就是 `''`，靠覆写 `listRelPaths` 做白名单收集
 * （见 `AgentInstructionsAdapter`），否则会把整棵 home 当成分区内容。这里复刻同一形状，
 * 目的是让被验证的是**真实基类的导出与 hash 路径**，而不是一段手写 fake。
 */
class ProbeSectionAdapter extends FileCollectionAdapter {
  readonly id: SectionId
  readonly displayName: string
  readonly defaultIncluded = true
  readonly portability = 'portable' as const
  readonly baseDir: string
  private readonly scope: string | undefined

  constructor(id: SectionId, scope?: string) {
    super()
    this.id = id
    this.displayName = id
    this.baseDir = FILE_BASES[id] ?? ''
    this.scope = scope
  }

  protected override async listRelPaths(ctx: HostContext): Promise<RecursiveListing> {
    return await listFilesDetailed(ctx.fs, this.scope ?? this.baseDir)
  }
}

interface SectionFixture {
  readonly section: SectionId
  /** 根分区（`baseDir === ''`）的白名单收集目录 */
  readonly scope?: string
  /** homeDir 相对路径 → 文本内容 */
  readonly files: readonly (readonly [string, string])[]
  /** 期望的 v2 对象路径（= home 相对路径，逐条写死，不从实现里推） */
  readonly objects: readonly string[]
}

/** 10 个文件类分区各一份夹具：路径、字节都不同，任何「读错载荷位置」都会掉到 0 文件。 */
const FIXTURES: readonly SectionFixture[] = [
  {
    section: 'skills',
    files: [
      ['skills/alpha/SKILL.md', '# alpha\n'],
      ['skills/beta/SKILL.md', '# beta\n'],
    ],
    objects: ['skills/alpha/SKILL.md', 'skills/beta/SKILL.md'],
  },
  {
    section: 'agentPresets',
    files: [['.agent-presets/preset-a.json', '{"a":1}\n']],
    objects: ['.agent-presets/preset-a.json'],
  },
  {
    section: 'sessions',
    files: [['sessions/proj-a/sess-1/session.jsonl', '{"t":1}\n']],
    objects: ['sessions/proj-a/sess-1/session.jsonl'],
  },
  {
    section: 'attachments',
    files: [['attachments/aa/bb/obj-1.bin', 'BIN\u0000\u0001']],
    objects: ['attachments/aa/bb/obj-1.bin'],
  },
  {
    section: 'self',
    files: [['dsh-config-manager/sync/state.json', '{"v":1}\n']],
    objects: ['dsh-config-manager/sync/state.json'],
  },
  {
    section: 'agentInstructions',
    scope: 'home-agents',
    files: [['home-agents/AGENTS.md', '# rules\n']],
    objects: ['home-agents/AGENTS.md'],
  },
  {
    section: 'pluginFiles',
    scope: 'plugin-files-scope',
    files: [['plugin-files-scope/keep.md', 'keep\n']],
    objects: ['plugin-files-scope/keep.md'],
  },
  {
    section: 'pluginData',
    scope: '.probe-plugin/data',
    files: [['.probe-plugin/data/config.json', '{"x":1}\n']],
    objects: ['.probe-plugin/data/config.json'],
  },
  {
    section: 'pluginAssets',
    scope: '.probe-plugin/assets',
    files: [['.probe-plugin/assets/hero.bin', 'HERO']],
    objects: ['.probe-plugin/assets/hero.bin'],
  },
  {
    section: 'customData',
    scope: 'extras-notes',
    files: [['extras-notes/todo.md', '- todo\n']],
    objects: ['extras-notes/todo.md'],
  },
]

async function buildFixtureHost(): Promise<HostContext> {
  const ctx = makeContext('win32', 'C:/dsh-home')
  for (const fixture of FIXTURES) {
    for (const [rel, text] of fixture.files) await ctx.fs.writeFile(rel, UTF8.encode(text))
  }
  return ctx
}

test('BUG-01：真实 FileCollectionAdapter 导出的 10 个文件分区逐区计数与字节哈希精确一致', async () => {
  const host = await buildFixtureHost()
  const adapters = FIXTURES.map((fixture) => new ProbeSectionAdapter(fixture.section, fixture.scope))
  const scan = makeSectionScanLocal({ adapters, host })
  const result = await scan(null)

  let totalObjects = 0
  for (const fixture of FIXTURES) {
    const objects = result.manifest.objects
    const sectionSummary = result.manifest.sections[fixture.section]
    assert.ok(sectionSummary !== undefined, `${fixture.section}: 分区没有进清单（BUG-01 的现场就是这里缺项）`)
    assert.equal(
      sectionSummary.objectCount,
      fixture.objects.length,
      `${fixture.section}: 对象数必须等于磁盘夹具的文件数`,
    )

    for (const objectPath of fixture.objects) {
      const entry = objects[objectPath]
      assert.ok(entry !== undefined, `${fixture.section}: 缺对象 ${objectPath}`)
      const text = fixture.files.find(([rel]) => rel === objectPath)?.[1]
      assert.ok(text !== undefined, `${fixture.section}: 夹具里没有 ${objectPath}`)
      const bytes = UTF8.encode(text)
      assert.equal(entry.hash, `sha256:${sha256Of(bytes)}`, `${fixture.section}: ${objectPath} 字节哈希必须精确一致`)
      assert.equal(entry.size, bytes.byteLength, `${fixture.section}: ${objectPath} 字节数必须精确一致`)
      assert.equal(entry.kind, 'file')
    }
    totalObjects += fixture.objects.length
  }

  // 清单里不许出现夹具之外的路径：错读载荷位置的反面（把别的分区的文件也卷进来）同样要被抓住。
  const expectedPaths = new Set(FIXTURES.flatMap((fixture) => fixture.objects))
  assert.deepEqual(
    Object.keys(result.manifest.objects).filter((path) => !expectedPaths.has(path)),
    [],
  )
  assert.equal(result.stats.objects, totalObjects)
})

test('BUG-01：执行器侧（makeSectionSurfaceOf）读到同一批真实文件并能按路径取回原字节', async () => {
  const host = await buildFixtureHost()
  const skills = new ProbeSectionAdapter('skills')
  const surfaceOf = makeSectionSurfaceOf({ adapters: [skills], host })
  const surface = surfaceOf('skills')
  assert.ok(surface !== undefined)
  assert.deepEqual([...(await surface.listRelPaths())].sort(), ['alpha/SKILL.md', 'beta/SKILL.md'])
  const bytes = await surface.readBytes('alpha/SKILL.md')
  assert.equal(new TextDecoder().decode(bytes), '# alpha\n')
})

test('空分区：扫描照常返回 0 对象，不报错也不伪造文件', async () => {
  const host = makeContext('win32', 'C:/dsh-home')
  const empty = new ProbeSectionAdapter('skills')
  const scan = makeSectionScanLocal({ adapters: [empty], host })
  const result = await scan(null)
  assert.equal(result.stats.objects, 0)
  assert.deepEqual(Object.keys(result.manifest.objects), [])
  assert.equal(result.manifest.sections['skills'], undefined, '零对象分区不进清单：不编造 0 字节对象')
})

/* ------------------------------------------------------------------ *
 * BUG-16：JSON 分区的单机易变字段不得参与身份哈希
 * ------------------------------------------------------------------ */

/** settings 导出的真实形状：`namespaces[ns] = { value, revision, secrets[] }`。 */
function settingsExport(revision: number, secretSet: boolean, value: unknown = { theme: 'dark' }): ExportSection<unknown> {
  return {
    sectionId: 'settings',
    data: {
      version: 1,
      namespaces: {
        general: {
          value,
          revision,
          secrets: [{ path: ['apiKey'], set: secretSet }],
        },
      },
    },
    counts: { namespaces: 1 },
    warnings: [],
  }
}

function fixedExportAdapter(id: SectionId, exported: ExportSection<unknown>): ConfigAdapter<unknown> {
  return {
    id,
    displayName: id,
    defaultIncluded: true,
    portability: 'portable',
    export: async () => exported,
  } as unknown as ConfigAdapter<unknown>
}

async function hashOfSettings(exported: ExportSection<unknown>): Promise<string> {
  const scan = makeSectionScanLocal({ adapters: [fixedExportAdapter('settings', exported)], host: HOST })
  const result = await scan(null)
  const entry = result.manifest.objects['config/settings.json']
  assert.ok(entry !== undefined, 'JSON 分区必须产出 config/settings.json')
  return entry.hash
}

test('BUG-16：同内容、不同 revision / secrets.set ⇒ 同一对象哈希（跨设备不漂移）', async () => {
  const a = await hashOfSettings(settingsExport(3, true))
  const b = await hashOfSettings(settingsExport(97, false))
  assert.equal(a, b, 'revision 与 secrets.set 是本机观测，不得进入身份字节')
})

test('BUG-16：真实内容变化仍必须改变哈希（剥离只针对易变字段）', async () => {
  const base = await hashOfSettings(settingsExport(3, true))
  const changed = await hashOfSettings(settingsExport(3, true, { theme: 'light' }))
  assert.notEqual(base, changed)
})

test('BUG-16：剥离后的载荷不再携带单机易变字段（缺失 = 未知，绝不填 0）', async () => {
  const surface = makeSectionSurfaceOf({
    adapters: [fixedExportAdapter('settings', settingsExport(42, true))],
    host: HOST,
  })('settings')
  assert.ok(surface !== undefined)
  const payload = JSON.parse(new TextDecoder().decode(await surface.readBytes('config/settings.json'))) as {
    namespaces: Record<string, Record<string, unknown>>
  }
  const record = payload.namespaces['general']
  assert.ok(record !== undefined)
  assert.equal('revision' in record, false, 'revision 是本机乐观锁计数：不进身份字节，也不编造 0')
  assert.equal('secrets' in record, false, 'secrets 是本机密钥槽观测：同样不进身份字节')
  assert.deepEqual(record.value, { theme: 'dark' }, '真实内容必须原样保留')
})

test('BUG-16：剥离后的载荷仍能过 settings.validate（缺失按未知，不判 error）', async () => {
  const adapter = new SettingsAdapter(['general'])
  const exported = settingsExport(42, true)
  const parsed = JSON.parse(new TextDecoder().decode(canonicalJsonBytes(exported.data))) as SettingsSection
  const validation = await adapter.validate(parsed)
  assert.deepEqual(validation.issues, [], 'validate 不得因为「本机 token 缺失」而拒绝落地')
  assert.equal('revision' in (parsed.namespaces['general'] ?? {}), false, '前置：载荷确实已剥离')
})

test('BUG-16：providers 记录同样剥离 revision / secrets，真实 provider 配置原样保留', () => {
  const bytes = canonicalJsonBytes({
    version: 1,
    providers: {
      routeA: {
        namespace: 'llm-x',
        revision: 5,
        secrets: [{ path: ['apiKey'], set: true }],
        baseUrl: 'https://example.invalid',
      },
    },
  })
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
    providers: Record<string, Record<string, unknown>>
  }
  const record = parsed.providers['routeA']
  assert.ok(record !== undefined)
  assert.equal('revision' in record, false, 'providers 的 revision 同样是本机乐观锁计数，不进身份字节')
  assert.equal('secrets' in record, false, '本机密钥槽观测同样不进身份字节')
  assert.equal(record['baseUrl'], 'https://example.invalid', '真实 provider 配置必须原样保留')
  assert.equal(record['namespace'], 'llm-x', '定位字段保留')
})

test('BUG-16：providers 剥离后仍能过 providers.validate（revision 缺失 = 未知）', async () => {
  const adapter = new ProvidersAdapter([])
  const bytes = canonicalJsonBytes({
    version: 1,
    providers: { routeA: { namespace: 'llm-x', revision: 42, baseUrl: 'https://example.invalid' } },
  })
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Parameters<ProvidersAdapter['validate']>[0]
  const validation = await adapter.validate(parsed)
  assert.deepEqual(validation.issues, [], 'validate 不得因为「本机 token 缺失」而拒绝落地')
  assert.equal('revision' in (parsed.providers['routeA'] ?? {}), false, '前置：载荷确实已剥离')
})

/* ------------------------------------------------------------------ *
 * BUG-12（section-scan 侧）：通道加密态必须透传，不许硬编码 false
 * ------------------------------------------------------------------ */

test('BUG-12：encrypted 透传到 manifest.sections[id].encrypted 与执行器侧分区面', async () => {
  const adapter = fakeAdapter('skills', { 'alpha/SKILL.md': 3 })

  // 缺省必须逐字等于改造前（未加密通道）：不能因为新增字段就把所有分区标成密文。
  const plain = await makeSectionScanLocal({ adapters: [adapter], host: HOST })(null)
  assert.equal(plain.manifest.sections['skills']?.encrypted, false, '缺省 = 未加密')

  const secure = await makeSectionScanLocal({ adapters: [adapter], host: HOST, encrypted: true })(null)
  assert.equal(
    secure.manifest.sections['skills']?.encrypted,
    true,
    '加密通道必须如实标记：标成 false 就等于告诉撤销账本「这些字节是明文」',
  )

  // 执行器侧必须与扫描侧同域，否则同一分区两边说法不一致（R-02 安全门按哪边都错）。
  const secureSurface = makeSectionSurfaceOf({ adapters: [adapter], host: HOST, encrypted: true })('skills')
  assert.ok(secureSurface !== undefined)
  assert.equal(secureSurface.encrypted, true)
  const plainSurface = makeSectionSurfaceOf({ adapters: [adapter], host: HOST })('skills')
  assert.equal(plainSurface?.encrypted, false)
})

test('issue #247：settings/ui 剥离 applies 与 base 等观测/schema 元数据，且不误伤 value 内部同名键', async () => {
  const bytesA = canonicalJsonBytes({
    version: 1,
    namespaces: {
      general: {
        value: { theme: 'dark', applies: { custom: true }, base: 'user-value' },
        base: { theme: 'light' },
        revision: 1,
        applies: ['plugin-a', 'plugin-b'],
        secrets: [{ path: ['token'], set: false }],
      },
    },
  })
  const bytesB = canonicalJsonBytes({
    version: 1,
    namespaces: {
      general: {
        value: { theme: 'dark', applies: { custom: true }, base: 'user-value' },
        base: { theme: 'system', extraDefault: 1 },
        revision: 99,
        applies: ['plugin-c'],
        secrets: [{ path: ['token'], set: true }],
      },
    },
  })
  assert.deepEqual(bytesA, bytesB, 'applies/base 变化不得引起身份字节漂移')
  const parsed = JSON.parse(new TextDecoder().decode(bytesA)) as {
    namespaces: Record<string, Record<string, unknown>>
  }
  const ns = parsed.namespaces['general']!
  assert.equal('applies' in ns, false)
  assert.equal('base' in ns, false)
  assert.deepEqual((ns['value'] as Record<string, unknown>)['applies'], { custom: true })
  assert.equal((ns['value'] as Record<string, unknown>)['base'], 'user-value')

  const validation = await new SettingsAdapter(['general']).validate(parsed as unknown as SettingsSection)
  assert.deepEqual(validation.issues, [], '剥离 applies/base 后仍须通过 settings.validate')
})

test('issue #247：plugins / workspaces 等无序数组在身份投影层按主键排序，消除枚举顺序漂移', () => {
  const pluginsA = canonicalJsonBytes({
    version: 1,
    plugins: [
      { name: 'b-plugin', version: '1.0.0', isBundle: false, inBundles: ['z', 'a'], enabled: true },
      { name: 'a-plugin', version: '2.0.0', isBundle: false, inBundles: [], enabled: true },
    ],
    patch: [
      { file: 'cordis.patch.yml', lineId: 'l2', raw: { b: 2 } },
      { file: 'cordis.patch.yml', lineId: 'l1', raw: { a: 1 } },
    ],
  })
  const pluginsB = canonicalJsonBytes({
    version: 1,
    plugins: [
      { name: 'a-plugin', version: '2.0.0', isBundle: false, inBundles: [], enabled: true },
      { name: 'b-plugin', version: '1.0.0', isBundle: false, inBundles: ['a', 'z'], enabled: true },
    ],
    patch: [
      { file: 'cordis.patch.yml', lineId: 'l1', raw: { a: 1 } },
      { file: 'cordis.patch.yml', lineId: 'l2', raw: { b: 2 } },
    ],
  })
  assert.deepEqual(pluginsA, pluginsB, 'plugins / patch / inBundles 顺序抖动不得改变身份字节')

  const wsA = canonicalJsonBytes({
    version: 1,
    workspaces: [
      { id: 'ws-2', path: '/b', sessionIds: ['s2', 's1'] },
      { id: 'ws-1', path: '/a', sessionIds: ['s3'] },
    ],
    archivedSessionIds: ['s2', 's1'],
  })
  const wsB = canonicalJsonBytes({
    version: 1,
    workspaces: [
      { id: 'ws-1', path: '/a', sessionIds: ['s3'] },
      { id: 'ws-2', path: '/b', sessionIds: ['s1', 's2'] },
    ],
    archivedSessionIds: ['s1', 's2'],
  })
  assert.deepEqual(wsA, wsB, 'workspaces / sessionIds / archivedSessionIds 顺序抖动不得改变身份字节')
})
