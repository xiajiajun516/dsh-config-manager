/**
 * pluginData 的 64 MiB 分区闸门（v1 与 v2 共用的那一条判据）。
 *
 * 为什么必须有它：基类的分区字节闸门在超限时把**整个单元剔除并继续**（对 sessions 是合理的：
 * 一个巨型会话不该带走它之后的所有内容），但对 pluginData 那就是「静默少收」—— 远端那份被
 * 少带，报告却写着成功。用户裁定的是「超限报码，不静默缩」，故这里改成显式失败：
 * `failed` 带上分区、告警文本里带错误码 `plugin-data-too-large`、载荷一个字节都不写。
 *
 * 上限取 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB，单一来源）。测试不真造 64 MiB 数据：
 * 多条文件条目**共享同一块** 2 MiB 缓冲，累计计数照样超过阈值（闸门只看 byteLength 之和）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import { SectionExporter } from './section-export.ts'
import { createSecretScanner } from '../security/secret-scanner.ts'
import {
  assertPluginDataSectionBytes,
  PLUGIN_DATA_SYNC_MAX_BYTES,
  PLUGIN_DATA_TOO_LARGE_CODE,
  PluginDataSectionTooLargeError,
} from './plugin-data-limit.ts'
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts'
import type { FileEntry, FilesSection, SectionData, SectionId } from '../schema/types.ts'
import { sha256Hex } from '../utils/hashing.ts'

const CTX = {} as HostContext
const MSG = (key: string, params?: Record<string, string | number>): string =>
  params === undefined ? key : `${key}${JSON.stringify(params)}`

function entries(count: number, bytes: Uint8Array): FileEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    relativePath: `dir/f${String(index)}.bin`,
    data: bytes,
    contentHash: sha256Hex(bytes),
  }))
}

function fileAdapter(id: SectionId, files: FileEntry[]): ConfigAdapter {
  return {
    id,
    displayName: id,
    defaultIncluded: false,
    portability: 'deviceSpecific',
    export: async (_ctx: HostContext, _opts: ExportOptions): Promise<ExportSection> => ({
      sectionId: id,
      data: { version: 1, files } as FilesSection as SectionData,
      // `files` 与 `data.files` 必须同形：v2 闸门读前者、打包读后者，只给一边会让闸门空转。
      files,
      counts: { files: files.length },
      warnings: [],
    }),
  } as unknown as ConfigAdapter
}

function exporter(adapters: readonly ConfigAdapter[]): SectionExporter {
  return new SectionExporter({ ctx: CTX, adapters, scanner: createSecretScanner(), cache: null, msg: MSG })
}

test('判据：只对 pluginData 生效，其余分区永不因这条抛错', () => {
  assert.equal(PLUGIN_DATA_SYNC_MAX_BYTES, 64 * 1024 * 1024, '必须与 v2 对象级闸门同源（64 MiB）')
  assert.doesNotThrow(() => assertPluginDataSectionBytes('pluginData', [1, 2, 3], 10))
  assert.doesNotThrow(() => assertPluginDataSectionBytes('skills', [100, 100], 10), '别的分区不看这条')
  assert.throws(
    () => assertPluginDataSectionBytes('pluginData', [6, 6], 10),
    (error: unknown) => {
      assert.ok(error instanceof PluginDataSectionTooLargeError)
      assert.equal(error.code, PLUGIN_DATA_TOO_LARGE_CODE)
      assert.equal(error.bytes, 12, '报真实总量，不是被截断后的保留量')
      assert.equal(error.limit, 10)
      assert.ok(error.message.includes(PLUGIN_DATA_TOO_LARGE_CODE))
      return true
    },
  )
})

test('pushSections：pluginData 超 64 MiB ⇒ 分区失败 + 报码，载荷里一个字节都没有', async () => {
  const shared = new Uint8Array(2 * 1024 * 1024) // 2 MiB（33 条共享它 = 计数 66 MiB > 64 MiB）
  const adapter = fileAdapter('pluginData' as SectionId, entries(33, shared))
  const result = await exporter([adapter]).pushSections([adapter], { includeSecrets: false })
  assert.deepEqual(result.failed, ['pluginData'], '失败分区必须点名（调用方据此不覆盖远端）')
  assert.equal('pluginData' in result.sections, false, '绝不写半截载荷')
  assert.ok(
    result.warnings.some((warning) => warning.includes(PLUGIN_DATA_TOO_LARGE_CODE)),
    `告警里必须带错误码：${result.warnings.join(' | ')}`,
  )
})

test('pushSections：未超限的 pluginData 照常入包（闸门不误伤）', async () => {
  const shared = new Uint8Array(1024)
  const adapter = fileAdapter('pluginData' as SectionId, entries(3, shared))
  const result = await exporter([adapter]).pushSections([adapter], { includeSecrets: false })
  assert.deepEqual(result.failed, [])
  const packaged = result.sections['pluginData'] as FilesSection | undefined
  assert.equal(packaged?.files.length, 3)
})

test('SectionExporter.pluginDataOptions：缺省/空数组传空 includeItems，非空按白名单收窄', async () => {
  assert.deepEqual(SectionExporter.pluginDataOptions('settings', ['pluginData:.a']), {})
  assert.deepEqual(SectionExporter.pluginDataOptions('pluginData', undefined), { includeItems: { pluginData: [] } })
  assert.deepEqual(SectionExporter.pluginDataOptions('pluginData', []), { includeItems: { pluginData: [] } })
  assert.deepEqual(
    SectionExporter.pluginDataOptions('pluginData', ['pluginData:.a', 'pluginData:@$/b']),
    { includeItems: { pluginData: ['pluginData:.a', 'pluginData:@$/b'] } },
  )

  const seen: (string[] | undefined)[] = []
  const base = fileAdapter('pluginData' as SectionId, [])
  const spyAdapter: ConfigAdapter = {
    ...base,
    export: async (ctx: HostContext, opts?: ExportOptions): Promise<ExportSection> => {
      seen.push(opts?.includeItems?.pluginData)
      return base.export(ctx, opts ?? { includeSecrets: false })
    },
  }
  const exp = new SectionExporter({
    ctx: CTX,
    adapters: [spyAdapter],
    scanner: createSecretScanner(),
    cache: null,
    msg: MSG,
    pluginDataInclude: ['pluginData:.a/data'],
  })
  await exp.pushSections([spyAdapter], { includeSecrets: false })
  await exp.pushSections([spyAdapter], { includeSecrets: false, pluginDataInclude: ['pluginData:.b/data'] })
  await exporter([spyAdapter]).pushSections([spyAdapter], { includeSecrets: false })
  assert.deepEqual(seen, [
    ['pluginData:.a/data'],
    ['pluginData:.b/data'],
    [],
  ])
})
