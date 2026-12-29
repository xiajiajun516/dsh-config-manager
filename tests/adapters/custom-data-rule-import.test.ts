/**
 * T5：导入侧按 manifest.customDataRules 归组、为缺失规则生成创建项并安全合并。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { PluginDataAdapter } from '../../src/adapters/plugin-data.ts'
import { SelfAdapter } from '../../src/adapters/self.ts'
import { MemSnapshotStore, makeContext, makeImportContext, makeManifest, sha256Hex } from '../../src/adapters/test-helpers.ts'
import { readCustomDataRules, writeCustomDataRules } from '../../src/core/custom-data-rules.ts'
import { applyDuplicateTargetBlocks } from '../../src/core/target-fence.ts'
import { createSnapshot } from '../../src/core/backup.ts'
import { rollback } from '../../src/core/import-rollback.ts'
import type { FilesSection, ManifestCustomDataRule } from '../../src/schema/types.ts'
import type { HostContext, ImportContext, ImportPlan, PlanItem } from '../../src/core/types.ts'

const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8')

const PLUGIN1_RULE: ManifestCustomDataRule = {
  id: 'plugin1',
  name: '插件1数据',
  dataDirsVersion: 2,
  dataDirs: [{ root: 'osHome', path: 'plugin1-data', id: 'data1' }],
}

async function importFixture(): Promise<{
  home: string
  ctx: HostContext
  incoming: FilesSection
  sections: Map<string, unknown>
  importCtx: ImportContext
  cleanup: () => Promise<void>
}> {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-custom-rule-import-'))
  const ctx = makeContext('win32', home)
  ctx.osHomeDir = home
  ctx.homeFs = ctx.fs
  await writeCustomDataRules(home, {
    rules: [
      {
        id: 'plugin0',
        name: '已有规则',
        dataDirsVersion: 2,
        dataDirs: [{ root: 'osHome', path: 'plugin0-data', id: 'data0' }],
      },
    ],
  })
  const content = bytes('imported-from-rule1')
  const incoming: FilesSection = {
    version: 1,
    files: [{ relativePath: 'plugin1-data/a.txt', data: content, contentHash: sha256Hex(content) }],
  }
  const sections = new Map<string, unknown>([['customData', incoming]])
  const manifest = {
    ...makeManifest('win32'),
    sections: { ...makeManifest('win32').sections, customData: true },
    customDataRules: [PLUGIN1_RULE],
  }
  const importCtx = makeImportContext(ctx as HostContext, sections, { manifest })
  return {
    home,
    ctx: ctx as HostContext,
    incoming,
    sections,
    importCtx,
    cleanup: () => fs.rm(home, { recursive: true, force: true }),
  }
}

function customAdapter(): PluginDataAdapter {
  return new PluginDataAdapter('customData', {
    sources: [],
    dynamicSources: async (ctx) => (await readCustomDataRules(ctx.homeDir)).sources,
  })
}

test('导入分析：缺失规则生成创建项并归组，本地已有规则不生成', async () => {
  const h = await importFixture()
  try {
    const adapter = customAdapter()
    const items = await adapter.analyzeImport(h.incoming, h.importCtx)
    const create = items.find((item) => item.customDataRule !== undefined)
    assert.ok(create !== undefined, '缺失规则应生成创建项')
    assert.equal(create.kind, 'Create')
    assert.equal(create.adapter, 'customData')
    assert.equal(create.group, '插件1数据')
    assert.equal(create.customDataRule?.id, 'plugin1')
    assert.equal(create.mergeTarget, true)
    assert.deepEqual(create.target, { adapter: 'customData', ref: '@$/dsh-config-manager/custom-data.json' })
    assert.equal(items.indexOf(create) < items.findIndex((item) => item.target?.ref === 'plugin1-data/a.txt'), true)

    const dataItem = items.find((item) => item.target?.ref === 'plugin1-data/a.txt')
    assert.ok(dataItem !== undefined)
    assert.equal(dataItem.kind, 'Create')
    assert.equal(dataItem.group, '插件1数据')
  } finally {
    await h.cleanup()
  }
})

test('导入分析：本地已有同 id 规则时不生成创建项，并仍按本地规则归组', async () => {
  const h = await importFixture()
  try {
    await writeCustomDataRules(h.home, {
      rules: [
        {
          id: 'plugin1',
          name: '本地插件1',
          dataDirsVersion: 2,
          dataDirs: [{ root: 'osHome', path: 'plugin1-data', id: 'data1' }],
        },
      ],
    })
    const adapter = customAdapter()
    const items = await adapter.analyzeImport(h.incoming, h.importCtx)
    assert.equal(items.some((item) => item.customDataRule !== undefined), false)
    assert.equal(items.find((item) => item.target?.ref === 'plugin1-data/a.txt')?.group, '本地插件1')
  } finally {
    await h.cleanup()
  }
})

test('导入执行：先创建规则再写文件；规则文件与数据都落地', async () => {
  const h = await importFixture()
  try {
    const adapter = customAdapter()
    const items = await adapter.analyzeImport(h.incoming, h.importCtx)
    const create = items.find((item) => item.customDataRule !== undefined)!
    const data = items.find((item) => item.target?.ref === 'plugin1-data/a.txt')!
    const created = await adapter.applyItem(create, h.importCtx)
    assert.equal(created.ok, true)
    const afterCreate = await readCustomDataRules(h.home)
    assert.deepEqual(afterCreate.rules.map((rule) => rule.id), ['plugin0', 'plugin1'])
    assert.equal(afterCreate.rules.find((rule) => rule.id === 'plugin1')?.name, '插件1数据')

    const applied = await adapter.applyItem(data, h.importCtx)
    assert.equal(applied.ok, true)
    const written = Buffer.from(await h.ctx.homeFs!.readFile('plugin1-data/a.txt')).toString('utf8')
    assert.equal(written, 'imported-from-rule1')
  } finally {
    await h.cleanup()
  }
})

test('导入执行：与本地规则重叠的缺失规则拒绝创建，规则文件保持不变', async () => {
  const h = await importFixture()
  try {
    await writeCustomDataRules(h.home, {
      rules: [
        {
          id: 'local',
          name: '本地规则',
          dataDirsVersion: 2,
          dataDirs: [{ root: 'osHome', path: 'plugin1-data', id: 'local-data' }],
        },
      ],
    })
    const adapter = customAdapter()
    const items = await adapter.analyzeImport(h.incoming, h.importCtx)
    const create = items.find((item) => item.customDataRule !== undefined)
    // 本地规则已认领同一路径：解析阶段就把它当作重叠，缺失规则不再生成创建项
    assert.equal(create, undefined)
  } finally {
    await h.cleanup()
  }
})

test('self 分区的 custom-data.json 在包内带规则声明时不再整文件导入', async () => {
  const h = await importFixture()
  try {
    const self = new SelfAdapter('dsh-config-manager')
    const selfFiles: FilesSection = {
      version: 1,
      files: [
        {
          relativePath: 'custom-data.json',
          data: bytes('{"rules":[]}'),
          contentHash: sha256Hex(bytes('{"rules":[]}')),
        },
        { relativePath: 'ui-prefs.json', data: bytes('{}'), contentHash: sha256Hex(bytes('{}')) },
      ],
    }
    const manifest = {
      ...makeManifest('win32'),
      sections: { ...makeManifest('win32').sections, customData: true, self: true },
      customDataRules: [PLUGIN1_RULE],
    }
    const sections = new Map<string, unknown>([['self', selfFiles], ['customData', h.incoming]])
    const ctxWithRules = makeImportContext(h.ctx, sections, { manifest })
    const items = await self.analyzeImport(selfFiles, ctxWithRules)
    assert.equal(items.some((item) => item.target?.ref === 'custom-data.json'), false)
    assert.equal(items.some((item) => item.target?.ref === 'ui-prefs.json'), true)

    const ctxWithoutRules = makeImportContext(h.ctx, sections, {
      manifest: { ...manifest, customDataRules: undefined },
    })
    const oldItems = await self.analyzeImport(selfFiles, ctxWithoutRules)
    assert.equal(oldItems.some((item) => item.target?.ref === 'custom-data.json'), true)
  } finally {
    await h.cleanup()
  }
})

test('同目标的多个合并写项被放行，混入普通写项仍判冲突', async () => {
  const h = await importFixture()
  try {
    const target = { adapter: 'customData' as const, ref: '@$/dsh-config-manager/custom-data.json' }
    const merged: PlanItem[] = [
      { id: 'r1', adapter: 'customData', kind: 'Create', severity: 'info', description: 'r1', target, mergeTarget: true },
      { id: 'r2', adapter: 'customData', kind: 'Create', severity: 'info', description: 'r2', target, mergeTarget: true },
    ]
    const blockedMerged = applyDuplicateTargetBlocks(h.ctx, merged, () => 'dup')
    assert.deepEqual(blockedMerged, [])
    assert.ok(merged.every((item) => item.kind === 'Create'))

    const mixed: PlanItem[] = [
      { id: 'r1', adapter: 'customData', kind: 'Create', severity: 'info', description: 'r1', target, mergeTarget: true },
      { id: 'r2', adapter: 'customData', kind: 'Create', severity: 'info', description: 'r2', target },
    ]
    const blockedMixed = applyDuplicateTargetBlocks(h.ctx, mixed, () => 'dup')
    assert.equal(blockedMixed.length, 1)
    assert.ok(mixed.every((item) => item.kind === 'Error'))
  } finally {
    await h.cleanup()
  }
})

test('规则创建项目标进入快照，回滚恢复规则文件', async () => {
  const h = await importFixture()
  try {
    const original = '{"rules":[]}\n'
    await h.ctx.fs.writeFile('dsh-config-manager/custom-data.json', bytes(original))
    const create: PlanItem = {
      id: 'customData:rule:plugin1',
      adapter: 'customData',
      kind: 'Create',
      severity: 'info',
      description: 'create rule',
      target: { adapter: 'customData', ref: '@$/dsh-config-manager/custom-data.json' },
      mergeTarget: true,
      customDataRule: PLUGIN1_RULE,
    }
    const plan: ImportPlan = {
      items: [create],
      globalStrategy: 'merge',
      pathMappings: [],
      missingSecrets: [],
      needsRestart: false,
      estimatedActions: {} as ImportPlan['estimatedActions'],
    }
    const store = new MemSnapshotStore()
    const snapshot = await createSnapshot({
      ctx: h.ctx,
      plan,
      sourceZip: 'test.zip',
      store,
      adapters: [],
    })
    assert.ok(
      snapshot.entries.some((entry) => entry.kind === 'file' && entry.adapter === 'customData'),
      '规则文件必须进入快照：' + JSON.stringify(snapshot.entries.map((entry) => [entry.kind, entry.adapter])),
    )
    await h.ctx.fs.writeFile('dsh-config-manager/custom-data.json', bytes('{"rules":[{"id":"plugin1"}]}\n'))
    const report = await rollback({ ctx: h.ctx, snapshot, store, adapters: [] })
    assert.equal(report.full, true)
    const restored = Buffer.from(await h.ctx.fs.readFile('dsh-config-manager/custom-data.json')).toString('utf8')
    assert.equal(restored, original)
  } finally {
    await h.cleanup()
  }
})
