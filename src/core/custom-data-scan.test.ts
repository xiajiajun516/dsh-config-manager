import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { scanCustomDataCandidates } from './custom-data-scan.ts'

test('发现清单只列顶层目录：排除已认领/隐藏/敏感项，不进入子目录单列，并给出体积', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'dcm-custom-scan-'))
  const osHome = path.join(base, 'home')
  const dshHome = path.join(base, 'dsh')
  try {
    await mkdir(path.join(osHome, 'notes', 'sub'), { recursive: true })
    await writeFile(path.join(osHome, 'notes', 'a.txt'), 'hello')
    await writeFile(path.join(osHome, 'notes', 'sub', 'b.txt'), 'world!')
    await mkdir(path.join(osHome, '.hidden'), { recursive: true })
    await mkdir(path.join(osHome, 'Documents'), { recursive: true })
    await mkdir(path.join(dshHome, 'media'), { recursive: true })
    await writeFile(path.join(dshHome, 'media', 'x.bin'), '1234')
    await mkdir(path.join(dshHome, 'claimed'), { recursive: true })
    await mkdir(path.join(dshHome, 'dsh-config-manager'), { recursive: true })

    const candidates = await scanCustomDataCandidates({
      osHomeDir: osHome,
      dshHomeDir: dshHome,
      claimedTopLevel: { osHome: ['notes-claimed'], dshHome: ['claimed'] },
    })
    const keys = candidates.map((c) => `${c.root}/${c.name}`)
    assert.ok(keys.includes('osHome/notes'))
    assert.ok(keys.includes('dshHome/media'))
    assert.ok(!keys.includes('osHome/.hidden'))
    assert.ok(!keys.includes('osHome/Documents'))
    assert.ok(!keys.includes('dshHome/claimed'))
    assert.ok(!keys.includes('dshHome/dsh-config-manager'))
    assert.ok(!keys.includes('osHome/notes/sub'))
    const notes = candidates.find((c) => c.root === 'osHome' && c.name === 'notes')
    assert.equal(notes?.bytes, 11)
    assert.equal(notes?.fileCount, 2)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})

test('发现清单受条目预算限制（预算为 1 时不会返回全部候选）', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'dcm-custom-scan-budget-'))
  const osHome = path.join(base, 'home')
  const dshHome = path.join(base, 'dsh')
  try {
    for (const name of ['one', 'two', 'three']) await mkdir(path.join(osHome, name), { recursive: true })
    await mkdir(dshHome, { recursive: true })
    const candidates = await scanCustomDataCandidates({
      osHomeDir: osHome,
      dshHomeDir: dshHome,
      limits: { maxEntries: 2 },
    })
    assert.ok(candidates.length < 3)
  } finally {
    await rm(base, { recursive: true, force: true })
  }
})
