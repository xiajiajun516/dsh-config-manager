/**
 * T4：导出包按「实际有文件落包的规则」写 manifest.customDataRules。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { Exporter } from '../../src/core/exporter.ts'
import { PluginDataAdapter } from '../../src/adapters/plugin-data.ts'
import { makeContext } from '../../src/adapters/test-helpers.ts'
import { readCustomDataRules, writeCustomDataRules } from '../../src/core/custom-data-rules.ts'
import { openZipFile } from '../../src/utils/zip.ts'
import { MANIFEST_FILE, validateManifest } from '../../src/schema/manifest.ts'
import type { Manifest } from '../../src/schema/types.ts'
import type { ConfigAdapter, HostContext } from '../../src/core/types.ts'

const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8')

async function setup(): Promise<{
  tmp: string
  ctx: ReturnType<typeof makeContext>
  cleanup: () => Promise<void>
}> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-custom-rules-export-'))
  const ctx = makeContext('win32', tmp)
  ctx.osHomeDir = tmp
  ctx.homeFs = ctx.fs
  await writeCustomDataRules(tmp, {
    rules: [
      {
        id: 'plugin1',
        name: '插件1数据',
        dataDirsVersion: 2,
        dataDirs: [{ root: 'osHome', path: 'plugin1-data', id: 'data1' }],
      },
      {
        id: 'plugin2',
        name: '插件2数据',
        dataDirsVersion: 2,
        dataDirs: [{ root: 'osHome', path: 'plugin2-data', id: 'data2' }],
      },
    ],
  })
  await ctx.fs.writeFile('plugin1-data/a.txt', bytes('a'))
  await ctx.fs.writeFile('plugin2-data/b.txt', bytes('bb'))
  return { tmp, ctx, cleanup: () => fs.rm(tmp, { recursive: true, force: true }) }
}

function customAdapter(): PluginDataAdapter {
  return new PluginDataAdapter('customData', {
    sources: [],
    dynamicSources: async (ctx) => (await readCustomDataRules(ctx.homeDir)).sources,
  })
}

test('manifest.customDataRules 只含本次有文件落包的规则', async () => {
  const h = await setup()
  try {
    const adapter = customAdapter()
    const preview = await adapter.preview!(h.ctx as HostContext, { includeSecrets: false })
    const plugin1 = preview.items.find((unit) => unit.group === '插件1数据')
    assert.ok(plugin1 !== undefined)
    const zipPath = path.join(h.tmp, 'one-rule.zip')
    await new Exporter({
      ctx: h.ctx as HostContext,
      adapters: [adapter],
      exporterVersion: '0.0.0-test',
      now: () => new Date('2026-12-25T00:00:00.000Z'),
    }).export({
      includeSecrets: false,
      only: ['customData'],
      includeItems: { customData: [plugin1.id] },
      outPath: zipPath,
    })
    const manifest = openZipFile(zipPath).readEntryJson(MANIFEST_FILE) as Manifest
    assert.deepEqual(manifest.customDataRules, [
      {
        id: 'plugin1',
        name: '插件1数据',
        dataDirsVersion: 2,
        dataDirs: [{ root: 'osHome', path: 'plugin1-data', id: 'data1' }],
      },
    ])
    assert.deepEqual(manifest.areas?.map((area) => area.pkg), ['custom-data-plugin1'])
  } finally {
    await h.cleanup()
  }
})

test('导出全部 customData 时 manifest.customDataRules 含两条规则', async () => {
  const h = await setup()
  try {
    const zipPath = path.join(h.tmp, 'all-rules.zip')
    await new Exporter({
      ctx: h.ctx as HostContext,
      adapters: [customAdapter()],
      exporterVersion: '0.0.0-test',
      now: () => new Date('2026-12-25T00:00:00.000Z'),
    }).export({
      includeSecrets: false,
      only: ['customData'],
      outPath: zipPath,
    })
    const manifest = openZipFile(zipPath).readEntryJson(MANIFEST_FILE) as Manifest
    assert.deepEqual(manifest.customDataRules?.map((rule) => rule.id), ['plugin1', 'plugin2'])
  } finally {
    await h.cleanup()
  }
})

test('没有 customData 的导出不产出 customDataRules 字段；畸形字段只告警', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-custom-rules-export-none-'))
  try {
    const ctx = makeContext('win32', tmp) as HostContext
    const cleanAdapter: ConfigAdapter = {
      id: 'settings',
      displayName: 'Settings',
      defaultIncluded: true,
      portability: 'portable',
      async export() {
        return { sectionId: 'settings', data: { ok: true }, counts: { items: 1 }, warnings: [] }
      },
      async validate() { return { valid: true, issues: [] } },
      async analyzeImport() { return [] },
      async applyItem() { return { ok: true } },
    }
    const zipPath = path.join(tmp, 'clean.zip')
    await new Exporter({ ctx, adapters: [cleanAdapter], exporterVersion: '0.0.0-test' }).export({
      includeSecrets: false,
      only: ['settings'],
      outPath: zipPath,
    })
    const manifest = openZipFile(zipPath).readEntryJson(MANIFEST_FILE) as Manifest
    assert.equal('customDataRules' in manifest, false)

    const issues = validateManifest({
      ...manifest,
      customDataRules: [{ id: 'x', name: '规则', dataDirsVersion: 2, dataDirs: [] }, { id: 3 }],
    })
    const ruleIssues = issues.filter((issue) => issue.path === 'customDataRules')
    assert.equal(ruleIssues.length, 1)
    assert.equal(ruleIssues[0]!.severity, 'warning')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})
