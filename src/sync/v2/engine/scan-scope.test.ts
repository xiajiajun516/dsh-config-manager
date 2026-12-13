/**
 * 扫描作用域（勾选面 → 扫描面）：v2 载荷装配的「带什么、不带什么、为什么不带」。
 *
 * 这里钉五条：
 *  ① 默认模式（`mode='default'`）只带 portable —— 可选分区（含 pluginData）不进载荷，且原因写得出来；
 *  ② pluginData 的粒度是**区域**：白名单为空 = 一个区域都不带，绝不退化成全量导出；
 *  ③ 首启播种：从备份 `includeItems.pluginData` 复制一次并落盘，之后用户清空就不再生效；
 *  ④ **自动同步档把 pluginData 剥掉**，且 `excluded` 里能读出原因码，载荷里也真的没有它；
 *  ⑤ pluginData 不在作用域时，载荷与「适配器里根本没有它」**逐字节一致**（时间戳源固定）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import { defaultSyncSelection, readSyncSelection, SYNC_SELECTION_SCHEMA_VERSION } from '../../sync-selection.ts'
import type { SyncSelection } from '../../sync-selection.ts'
import { makeSectionScanLocal } from './section-scan.ts'
import { makeScanScope, readScanScope } from './scan-scope.ts'

const HOST = {} as HostContext
const NOW = () => 1_764_000_000_000

function section(id: SectionId, files: Record<string, number>): ExportSection<unknown> {
  const entries = Object.entries(files).map(([relativePath, size]) => ({ relativePath, data: new Uint8Array(size) }))
  return {
    sectionId: id,
    data: { version: 1, files: [] },
    files: entries,
    counts: { files: entries.length },
    warnings: [],
  }
}

function adapter(
  id: SectionId,
  files: Record<string, number>,
  units?: (o: ExportOptions) => readonly string[] | undefined,
): ConfigAdapter<unknown> {
  return {
    id,
    displayName: id,
    defaultIncluded: false,
    portability: 'deviceSpecific',
    fileCollection: true,
    export: async (_ctx: HostContext, options: ExportOptions) => {
      const allow = units?.(options)
      const picked = allow === undefined
        ? files
        : Object.fromEntries(Object.entries(files).filter(([rel]) => allow.some((u) => rel.startsWith(u.slice('pluginData:'.length)))))
      return section(id, picked)
    },
  } as unknown as ConfigAdapter<unknown>
}

function advanced(extra: Partial<SyncSelection>): SyncSelection {
  return {
    ...defaultSyncSelection(),
    schemaVersion: SYNC_SELECTION_SCHEMA_VERSION,
    mode: 'advanced',
    sections: ['skills', 'pluginData'],
    ...extra,
  }
}

async function tmpPair(): Promise<{ syncDir: string; syncRootDir: string; cleanup: () => Promise<void> }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-scan-scope-'))
  const syncDir = path.join(base, 'profile', 'sync')
  const syncRootDir = path.join(base, 'root-sync')
  await fs.mkdir(syncDir, { recursive: true })
  await fs.mkdir(syncRootDir, { recursive: true })
  return { syncDir, syncRootDir, cleanup: async () => { await fs.rm(base, { recursive: true, force: true }) } }
}

test('默认模式：可选分区不进载荷，且原因是 not-selected（勾选面没勾它）', async () => {
  const dirs = await tmpPair()
  try {
    const scope = await readScanScope({
      syncDir: dirs.syncDir,
      syncRootDir: dirs.syncRootDir,
      selection: () => defaultSyncSelection(),
    })
    assert.equal(scope.sections.includes('pluginData'), false)
    assert.ok(scope.sections.includes('skills'), 'portable 分区必须照旧带着')
    assert.deepEqual(scope.excluded.find((e) => e.section === 'pluginData'), { section: 'pluginData', reason: 'not-selected' })
  } finally { await dirs.cleanup() }
})

test('pluginData 勾中 + 白名单为空 ⇒ 一个区域都不带（绝不退化成全量）', async () => {
  const dirs = await tmpPair()
  try {
    const scope = await readScanScope({
      syncDir: dirs.syncDir,
      syncRootDir: dirs.syncRootDir,
      selection: () => advanced({ pluginDataInclude: [] }),
      readBackup: async () => ({ includeItems: { pluginData: ['pluginData:.should/not-leak'] } }),
    })
    assert.ok(scope.sections.includes('pluginData'), '勾中了就该进扫描面')
    assert.deepEqual(scope.includeItems['pluginData'], [], '已播种成空 = 用户清空，绝不回填备份')
  } finally { await dirs.cleanup() }
})

test('首启播种：从备份复制一次并落盘；之后备份再加区域也不复活', async () => {
  const dirs = await tmpPair()
  try {
    const sel = advanced({})
    assert.equal(sel.pluginDataInclude, undefined, '前置：夹具必须是「未播种」')
    const first = await readScanScope({
      syncDir: dirs.syncDir,
      syncRootDir: dirs.syncRootDir,
      selection: () => sel,
      readBackup: async () => ({ includeItems: { pluginData: ['pluginData:.a/data', '.bad-entry'] } }),
    })
    assert.deepEqual(first.includeItems['pluginData'], ['pluginData:.a/data'], '只复制合法键形')
    const persisted = await readSyncSelection(dirs.syncDir, 'git')
    assert.deepEqual(persisted.pluginDataInclude, ['pluginData:.a/data'], '播种必须落盘（重启后仍然成立）')

    const second = await readScanScope({
      syncDir: dirs.syncDir,
      syncRootDir: dirs.syncRootDir,
      selection: () => persisted,
      readBackup: async () => ({ includeItems: { pluginData: ['pluginData:.b/other'] } }),
    })
    assert.deepEqual(second.includeItems['pluginData'], ['pluginData:.a/data'], '已播种过就不再复制')
  } finally { await dirs.cleanup() }
})

test('自动同步档：pluginData 被剥掉，excluded 读出 auto-tier-excluded，载荷里没有它', async () => {
  const dirs = await tmpPair()
  try {
    const scope = makeScanScope({
      syncDir: dirs.syncDir,
      syncRootDir: dirs.syncRootDir,
      selection: () => advanced({ pluginDataInclude: ['pluginData:.a/data'] }),
      trigger: 'auto',
      readBackup: async () => ({ includeItems: {} }),
    })
    const scan = makeSectionScanLocal({
      adapters: [
        adapter('skills', { 'alpha/SKILL.md': 3 }),
        adapter('pluginData', { '.a/data/x': 4 }, (o) => o.includeItems?.['pluginData']),
      ],
      host: HOST,
      now: NOW,
      scope,
    })
    const result = await scan(null)
    const paths = Object.keys(result.manifest.objects)
    assert.equal(paths.some((p) => p.includes('.a/data')), false, JSON.stringify(paths))
    assert.equal(paths.length, 1, '只有 skills 进载荷')

    const facts = await scope()
    assert.equal(facts.sections.includes('pluginData'), false)
    assert.deepEqual(facts.excluded.find((e) => e.section === 'pluginData'), { section: 'pluginData', reason: 'auto-tier-excluded' })
    assert.ok(facts.sections.includes('skills'), 'portable 分区在自动档照旧参与')
  } finally { await dirs.cleanup() }
})

test('pluginData 未进作用域时，载荷与「适配器里根本没有它」逐字节一致（时间戳源固定）', async () => {
  const dirs = await tmpPair()
  try {
    const skills = adapter('skills', { 'alpha/SKILL.md': 3 })
    const pd = adapter('pluginData', { '.a/data/x': 4 })
    const scoped = await makeSectionScanLocal({
      adapters: [pd, skills],
      host: HOST,
      now: NOW,
      scope: async () => ({ sections: ['skills'] }),
    })(null)
    const baseline = await makeSectionScanLocal({ adapters: [skills], host: HOST, now: NOW })(null)
    // now 固定 ⇒ createdAt / deviceId 两侧一致，故不需要额外剔字段。
    assert.equal(
      JSON.stringify(scoped.manifest),
      JSON.stringify(baseline.manifest),
      '作用域挡下 pluginData 时，载荷必须与「本来就没有这个分区」完全一致',
    )
  } finally { await dirs.cleanup() }
})
