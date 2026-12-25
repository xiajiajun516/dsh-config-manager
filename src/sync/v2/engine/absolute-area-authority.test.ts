import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { resolveObjectPath } from './object-path-resolver.ts'
import { absoluteRootKey } from './absolute-area-authority.ts'
import { mapSectionObjectPaths } from './section-scan.ts'
import type { HostContext } from '../../../core/types.ts'

test('对象路径解析器默认拒绝 @abs/（授权命名空间不能绕过本地规则）', () => {
  for (const path of ['@abs', '@abs/abc', '@abs/0123456789abcdef0123456789abcdef/notes']) {
    const resolved = resolveObjectPath(path)
    assert.equal(resolved.ok, false)
    if (!resolved.ok) assert.equal(resolved.reason, 'reserved')
  }
})

test('absoluteRootKey 对同一绝对根稳定、不同根不同，且不包含原始路径', () => {
  const a = absoluteRootKey('D:/GameData/media')
  const b = absoluteRootKey('D:/GameData/media')
  const c = absoluteRootKey('D:/GameData/other')
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.match(a, /^[0-9a-f]{32}$/)
  assert.equal(a.includes('GameData'), false)
})

test('sync 扫描遍历全部 customData 规则的 absolute 路径映射为 @abs（不含原始路径），home 路径保持不变', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'dcm-abs-map-'))
  try {
    await mkdir(path.join(home, 'dsh-config-manager'), { recursive: true })
    await writeFile(
      path.join(home, 'dsh-config-manager', 'custom-data.json'),
      JSON.stringify({
        rules: [
          {
            id: 'rule1',
            name: '媒体数据',
            dataDirsVersion: 2,
            dataDirs: [{ path: 'D:/GameData/media', id: 'media', role: 'assets', allowOutsideHome: true }],
          },
          {
            id: 'rule2',
            name: '其它数据',
            dataDirsVersion: 2,
            dataDirs: [{ path: 'D:/GameData/other', id: 'other', role: 'assets', allowOutsideHome: true }],
          },
        ],
      }),
      'utf8',
    )
    const host = { homeDir: home, osHomeDir: '/nonexistent-os-home' } as HostContext
    const files = new Map<string, Uint8Array>([
      ['//D:/GameData/media/a.bin', new Uint8Array([1])],
      ['//D:/GameData/other/b.bin', new Uint8Array([3])],
      ['notes/x.txt', new Uint8Array([2])],
    ])
    const mapped = mapSectionObjectPaths('customData', files, host)
    const absoluteKeys = [...mapped.keys()].filter((key) => key.startsWith('@abs/'))
    assert.equal(absoluteKeys.length, 2, '两条规则里的 absolute 区域都应映射')
    assert.ok(absoluteKeys.some((key) => /^@abs\/[0-9a-f]{32}\/a\.bin$/.test(key)))
    assert.ok(absoluteKeys.some((key) => /^@abs\/[0-9a-f]{32}\/b\.bin$/.test(key)))
    assert.equal(absoluteKeys.some((key) => key.includes('GameData')), false)
    assert.ok(mapped.has('notes/x.txt'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
