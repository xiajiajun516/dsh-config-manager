import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import {
  parseCustomDataDeclaration,
  readCustomDataRules,
  writeCustomDataRules,
} from './custom-data-rules.ts'
import { areasForSection } from './plugin-data-registry.ts'

test('customData 规则复用 dsh.dataDirs 协议：config/assets 都进 customData，cache 与 backup:skip 不采集', () => {
  const parsed = parseCustomDataDeclaration({
    dataDirsVersion: 2,
    dataDirs: [
      { root: 'dshHome', path: 'notes', id: 'notes', role: 'config' },
      { path: 'media', id: 'media', role: 'assets' },
      { path: 'cache', id: 'cache', role: 'cache' },
      { path: 'skip', id: 'skip', backup: 'skip' },
      { path: '../escape', id: 'bad' },
    ],
  })
  assert.ok(parsed.source !== null)
  const areas = areasForSection([parsed.source], 'customData')
  assert.deepEqual(areas.map((entry) => entry.area.areaId).sort(), ['media', 'notes'])
  assert.ok(parsed.dropped.some((item) => String(item.reason) === 'invalid-path'))
})

test('customData 规则文件：坏/缺/合法三种状态与保存回读', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'dcm-custom-rules-'))
  try {
    const missing = await readCustomDataRules(home)
    assert.equal(missing.exists, false)
    assert.equal(missing.source, null)
    assert.deepEqual(missing.dropped, [])

    const dir = path.join(home, 'dsh-config-manager')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'custom-data.json'), '{bad json', 'utf8')
    const broken = await readCustomDataRules(home)
    assert.equal(broken.exists, true)
    assert.equal(broken.source, null)
    assert.ok(broken.fileError !== undefined)

    await writeCustomDataRules(home, { dataDirsVersion: 2, dataDirs: [{ root: 'dshHome', path: 'notes', id: 'notes' }] })
    const ok = await readCustomDataRules(home)
    assert.equal(ok.exists, true)
    assert.equal(ok.fileError, undefined)
    assert.equal(areasForSection([ok.source!], 'customData').length, 1)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
