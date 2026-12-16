/**
 * LocalObjectIndex（T2）：真实临时目录 + 真实 adapter 夹具，钉住五分支判别事实与路径围栏。
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { ConfigAdapter, HostContext } from '../../../core/types.ts'
import { canonicalJsonBytes } from './section-scan.ts'
import { createLocalObjectIndex, type LocalObjectIndexFs } from './local-object-index.ts'

const sha = (bytes: Uint8Array): string => `sha256:${createHash('sha256').update(bytes).digest('hex')}`

async function makeRoots(t: { after(fn: () => Promise<void>): void }): Promise<{ home: string; osHome: string; host: HostContext }> {
  const base = await mkdtemp(join(tmpdir(), 'dcm-local-index-'))
  t.after(async () => { await rm(base, { recursive: true, force: true }) })
  const home = join(base, 'dsh-home')
  const osHome = join(base, 'os-home')
  await mkdir(home, { recursive: true })
  await mkdir(osHome, { recursive: true })
  return { home, osHome, host: { homeDir: home, osHomeDir: osHome, profile: 'web' } as HostContext }
}

test('真实文件：found/not-found 与字节 hash/size 精确；ENOTDIR、目录与保留/非法路径不得折成 not-found', async (t) => {
  const { home, osHome, host } = await makeRoots(t)
  const skillBytes = new TextEncoder().encode('# skill\n')
  await mkdir(join(home, 'skills', 'foo'), { recursive: true })
  await writeFile(join(home, 'skills', 'foo', 'SKILL.md'), skillBytes)
  const pluginBytes = new TextEncoder().encode('{"plugin":true}\n')
  await mkdir(join(osHome, '.a', 'data'), { recursive: true })
  await writeFile(join(osHome, '.a', 'data', 'x'), pluginBytes)

  const index = createLocalObjectIndex({ host, adapters: [] })
  const skill = await index.query('skills/foo/SKILL.md')
  assert.deepEqual(skill, {
    kind: 'found',
    path: 'skills/foo/SKILL.md',
    sectionId: 'skills',
    storage: 'file',
    hash: sha(skillBytes),
    size: skillBytes.byteLength,
  })
  const plugin = await index.query('.a/data/x')
  assert.equal(plugin.kind, 'found')
  if (plugin.kind === 'found') {
    assert.equal(plugin.sectionId, 'pluginData')
    assert.equal(plugin.hash, sha(pluginBytes), 'osHome 分区必须按系统 home 根读取')
  }

  const missing = await index.query('skills/foo/MISSING.md')
  assert.equal(missing.kind, 'not-found')

  const enotdir = await index.query('skills/foo/SKILL.md/child')
  assert.equal(enotdir.kind, 'inaccessible')
  if (enotdir.kind === 'inaccessible') assert.equal(enotdir.code, 'ENOTDIR')

  const dir = await index.query('skills/foo')
  assert.equal(dir.kind, 'inaccessible')

  for (const [raw, reason] of [
    ['dsh-config-manager/sync-config.json', 'reserved'],
    ['sync/snapshots/a.json', 'reserved'],
    ['/tmp/x', 'absolute'],
    ['C:/tmp/x', 'drive'],
    ['skills\\foo', 'backslash'],
    ['skills/../x', 'dot-segment'],
    ['skills//x', 'not-canonical'],
  ] as const) {
    const observation = await index.query(raw)
    assert.equal(observation.kind, 'invalid-path', raw)
    if (observation.kind === 'invalid-path') assert.equal(observation.reason, reason)
  }
})

test('errno 分类：EACCES/EPERM→permission、EIO→io、ENAMETOOLONG→invalid-path(too-long)、symlink→inaccessible(symlink)', async (t) => {
  const { host } = await makeRoots(t)
  const skillBytes = new TextEncoder().encode('# skill\n')
  const baseStat = { isSymbolicLink: () => false, isDirectory: () => false, isFile: () => true }

  const makeFs = (lstatError?: unknown, statOverride?: typeof baseStat): LocalObjectIndexFs => ({
    lstat: async () => {
      if (lstatError !== undefined) throw lstatError
      return statOverride ?? baseStat
    },
    readFile: async () => skillBytes,
  })

  const permission = createLocalObjectIndex({
    host,
    adapters: [],
    fs: makeFs(Object.assign(new Error('denied'), { code: 'EACCES' })),
  })
  const denied = await permission.query('skills/a/SKILL.md')
  assert.equal(denied.kind, 'inaccessible')
  if (denied.kind === 'inaccessible') {
    assert.equal(denied.reason, 'permission')
    assert.equal(denied.code, 'EACCES')
  }

  const eperm = createLocalObjectIndex({
    host,
    adapters: [],
    fs: makeFs(Object.assign(new Error('eperm'), { code: 'EPERM' })),
  })
  const denied2 = await eperm.query('skills/a/SKILL.md')
  assert.equal(denied2.kind, 'inaccessible')
  if (denied2.kind === 'inaccessible') assert.equal(denied2.reason, 'permission')

  const io = createLocalObjectIndex({
    host,
    adapters: [],
    fs: makeFs(Object.assign(new Error('io'), { code: 'EIO' })),
  })
  const ioResult = await io.query('skills/a/SKILL.md')
  assert.equal(ioResult.kind, 'inaccessible')
  if (ioResult.kind === 'inaccessible') {
    assert.equal(ioResult.reason, 'io')
    assert.equal(ioResult.code, 'EIO')
  }

  const tooLong = createLocalObjectIndex({
    host,
    adapters: [],
    fs: makeFs(Object.assign(new Error('long'), { code: 'ENAMETOOLONG' })),
  })
  const tooLongResult = await tooLong.query('skills/a/SKILL.md')
  assert.equal(tooLongResult.kind, 'invalid-path')
  if (tooLongResult.kind === 'invalid-path') assert.equal(tooLongResult.reason, 'too-long')

  const symlinkTarget = createLocalObjectIndex({
    host,
    adapters: [],
    fs: makeFs(undefined, { isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false }),
  })
  const symlinkResult = await symlinkTarget.query('skills/a/SKILL.md')
  assert.equal(symlinkResult.kind, 'inaccessible')
  if (symlinkResult.kind === 'inaccessible') assert.equal(symlinkResult.reason, 'symlink')

  // 祖先段是链接（中间段）：同样拒绝，不跟随。
  let calls = 0
  const ancestorFs: LocalObjectIndexFs = {
    lstat: async () => {
      calls += 1
      return calls === 1
        ? { isSymbolicLink: () => true, isDirectory: () => true, isFile: () => false }
        : baseStat
    },
    readFile: async () => skillBytes,
  }
  const ancestor = createLocalObjectIndex({ host, adapters: [], fs: ancestorFs })
  const ancestorResult = await ancestor.query('skills/a/SKILL.md')
  assert.equal(ancestorResult.kind, 'inaccessible')
  if (ancestorResult.kind === 'inaccessible') assert.equal(ancestorResult.reason, 'symlink')
  assert.equal(calls, 1, '遇到链接祖先立即停止，不跟随读取')
})

test('JSON 分区：adapter export 规范字节 → found；导出失败/缺 adapter → scan-failed，绝不报 not-found', async (t) => {
  const { host } = await makeRoots(t)
  const data = { theme: 'dark', namespaces: { general: { value: { a: 1 }, revision: 3 } } }
  const expectedBytes = canonicalJsonBytes(data)
  const okAdapter = {
    id: 'settings',
    displayName: 'Settings',
    defaultIncluded: true,
    portability: 'portable',
    export: async () => ({ sectionId: 'settings', data, counts: {}, warnings: [] }),
  } as unknown as ConfigAdapter<unknown>
  const index = createLocalObjectIndex({ host, adapters: [okAdapter] })
  const observation = await index.query('config/settings.json')
  assert.deepEqual(observation, {
    kind: 'found',
    path: 'config/settings.json',
    sectionId: 'settings',
    storage: 'json-section',
    hash: sha(expectedBytes),
    size: expectedBytes.byteLength,
  })

  const failing = createLocalObjectIndex({
    host,
    adapters: [{
      ...okAdapter,
      export: async () => {
        throw Object.assign(new Error('decrypt failed'), { code: 'EACCES' })
      },
    } as unknown as ConfigAdapter<unknown>],
  })
  const failed = await failing.query('config/settings.json')
  assert.equal(failed.kind, 'scan-failed')

  const missingAdapter = createLocalObjectIndex({ host, adapters: [] })
  const noAdapter = await missingAdapter.query('config/settings.json')
  assert.equal(noAdapter.kind, 'scan-failed')
})

test('inspectSection：真实分区枚举不受 selection 影响，返回各对象 hash/size/storage', async (t) => {
  const { home, host } = await makeRoots(t)
  const bytesA = new TextEncoder().encode('# a\n')
  const bytesB = new TextEncoder().encode('# b\n')
  await mkdir(join(home, 'skills', 'alpha'), { recursive: true })
  await mkdir(join(home, 'skills', 'beta'), { recursive: true })
  await writeFile(join(home, 'skills', 'alpha', 'SKILL.md'), bytesA)
  await writeFile(join(home, 'skills', 'beta', 'SKILL.md'), bytesB)
  const data = { theme: 'light' }
  const adapter = {
    id: 'settings',
    displayName: 'Settings',
    defaultIncluded: true,
    portability: 'portable',
    export: async () => ({ sectionId: 'settings', data, counts: {}, warnings: [] }),
  } as unknown as ConfigAdapter<unknown>
  const index = createLocalObjectIndex({ host, adapters: [adapter] })
  const inspected = await index.inspectSection('settings')
  assert.equal(inspected.kind, 'ok')
  if (inspected.kind === 'ok') {
    const expected = sha(canonicalJsonBytes(data))
    assert.deepEqual(inspected.entries['config/settings.json'], {
      hash: expected,
      size: canonicalJsonBytes(data).byteLength,
      storage: 'json-section',
    })
  }
})
