/**
 * section-scan：同步面（v2 载荷装配）的三条口径。
 *
 *  ① **零变化**：没配 pluginData 白名单时，适配器收到的导出参数必须逐字等于
 *     `{ includeSecrets: false }` —— 多带一个 `includeItems: {}` 都会让基类走另一条分支，
 *     那是「默认改了别人的载荷」。
 *  ② **白名单收窄**：`includeItems.pluginData` 只把被勾选的区域交给载荷。
 *  ③ **64 MiB 硬上限报码**：分区整体超限必须抛 `plugin-data-too-large`，
 *     绝不静默截断、也绝不整块跳过（跳过 = 远端少一份 + 报告写着成功）。
 *
 * 阈值在测试里压低（`pluginDataMaxBytes`）：真实 64 MiB 既吃内存又慢，与仓库既有
 * 「测试用受保护钩子压阈值」同一套路（见 `file-collection.ts` 的 `sectionByteLimit()`）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import {
  makeSectionScanLocal,
  makeSectionSurfaceOf,
  PLUGIN_DATA_SYNC_MAX_BYTES,
  PLUGIN_DATA_TOO_LARGE_CODE,
  PluginDataSectionTooLargeError,
} from './section-scan.ts'

const HOST = {} as HostContext

interface FakeAdapter extends ConfigAdapter<unknown> {
  readonly seen: ExportOptions[]
}

function fakeSection(id: SectionId, files: Record<string, number>): ExportSection<unknown> {
  const entries = Object.entries(files).map(([relativePath, size]) => ({
    relativePath,
    data: new Uint8Array(size),
  }))
  return {
    sectionId: id,
    data: { version: 1, files: [] },
    files: entries,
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
