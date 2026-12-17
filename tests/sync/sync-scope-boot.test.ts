/**
 * 同步作用域启动继承（src/sync/sync-scope-boot.ts）单测。
 *
 * 钉住的判据：
 *  1. 生产 apply() 先建出的空作用域目录不影响首次继承（配置 + 凭据都要搬）；
 *  2. 凭据迁移不依赖「有配置文件被复制」—— 历史根只有凭据时照样迁移；
 *  3. 已采纳目录不重复复制、不覆盖用户改过的文件；已配置的新凭据槽位绝不覆盖；
 *  4. 默认档案 web 不执行任何迁移（目录、凭据都不碰）；
 *  5. 继承失败只记 warn，不抛错、不阻断启动（best-effort）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CLOUD_SECRET_REFS, CLOUD_SYNC_PROVIDERS, SYNC_CHANNELS } from '../../src/utils/shared-constants.ts'
import {
  SYNC_CREDENTIAL_REF,
  SYNC_SCOPE_ADOPT_MARKER,
  SYNC_WEBDAV_CREDENTIAL_REF,
  syncPasswordRef,
  syncScopeFor,
  type SyncScope,
} from '../../src/sync/sync-scope.ts'
import { bootSyncScope, type SyncScopeCredentialPort } from '../../src/sync/sync-scope-boot.ts'

async function tempDataDir(): Promise<string> {
  return await mkdtemp(join(tmpdir(), 'dcm-sync-scope-boot-'))
}

interface CredentialRecorder {
  store: Map<string, string>
  described: string[]
  resolved: string[]
  written: string[]
  port: SyncScopeCredentialPort
}

function memoryCredentials(initial: Record<string, string>): CredentialRecorder {
  const store = new Map(Object.entries(initial))
  const described: string[] = []
  const resolved: string[] = []
  const written: string[] = []
  const port: SyncScopeCredentialPort = {
    describe: async (ref) => {
      described.push(ref)
      return { configured: store.has(ref) }
    },
    resolve: async (ref) => {
      resolved.push(ref)
      return store.has(ref) ? { value: store.get(ref) } : undefined
    },
    set: async (ref, value) => {
      written.push(ref)
      store.set(ref, value)
    },
  }
  return { store, described, resolved, written, port }
}

/** 历史根（默认档案作用域）里每个凭据槽位都放一份可区分的历史值。 */
function legacyCredentialValues(): Record<string, string> {
  const values: Record<string, string> = {
    [SYNC_CREDENTIAL_REF]: 'legacy-token',
    [SYNC_WEBDAV_CREDENTIAL_REF]: 'legacy-webdav-password',
  }
  for (const channel of SYNC_CHANNELS) {
    values[syncPasswordRef('ENCRYPT', channel)] = `legacy-encrypt-${channel}`
    values[syncPasswordRef('DECRYPT', channel)] = `legacy-decrypt-${channel}`
  }
  for (const provider of CLOUD_SYNC_PROVIDERS) {
    values[CLOUD_SECRET_REFS[provider]] = `legacy-secret-${provider}`
  }
  return values
}

function assertLegacyMigrated(recorder: CredentialRecorder, scope: SyncScope): void {
  assert.equal(recorder.store.get(scope.tokenRef), 'legacy-token')
  assert.equal(recorder.store.get(scope.webdavPasswordRef), 'legacy-webdav-password')
  for (const channel of SYNC_CHANNELS) {
    assert.equal(recorder.store.get(scope.passwordRef('ENCRYPT', channel)), `legacy-encrypt-${channel}`)
    assert.equal(recorder.store.get(scope.passwordRef('DECRYPT', channel)), `legacy-decrypt-${channel}`)
  }
  for (const provider of CLOUD_SYNC_PROVIDERS) {
    assert.equal(recorder.store.get(scope.scopeRef(CLOUD_SECRET_REFS[provider])), `legacy-secret-${provider}`)
  }
  // 历史槽位原值保留（只搬值，不删旧槽位）
  for (const [ref, value] of Object.entries(legacyCredentialValues())) {
    assert.equal(recorder.store.get(ref), value)
  }
}

test('首次启动：apply 已建空目录时仍继承历史配置与全部历史凭据', async () => {
  const dataDir = await tempDataDir()
  try {
    const scope = syncScopeFor(dataDir, 'desktop')
    await mkdir(scope.rootDir, { recursive: true })
    await writeFile(join(scope.rootDir, 'sync-config.json'), '{"transport":"git"}', 'utf8')
    await writeFile(join(scope.rootDir, 'sync-selection.json'), '{"git":["settings"]}', 'utf8')
    // 生产 apply()：调用 bootSyncScope 之前已经 mkdirSync(syncDir)
    await mkdir(scope.dir, { recursive: true })

    const recorder = memoryCredentials(legacyCredentialValues())
    const warnings: string[] = []
    await bootSyncScope(scope, recorder.port, (line) => warnings.push(line))

    // 唯一一条 = 采纳成功日志（同一个回调也承接 warn）
    assert.equal(warnings.length, 1)
    assert.equal(await readFile(join(scope.dir, 'sync-config.json'), 'utf8'), '{"transport":"git"}')
    assert.equal(await readFile(join(scope.dir, 'sync-selection.json'), 'utf8'), '{"git":["settings"]}')
    assert.equal(existsSync(join(scope.dir, SYNC_SCOPE_ADOPT_MARKER)), true)
    assertLegacyMigrated(recorder, scope)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('历史根没有配置文件、只有凭据：凭据仍迁移（不因 adopted 为空提前返回）', async () => {
  const dataDir = await tempDataDir()
  try {
    const scope = syncScopeFor(dataDir, 'desktop')
    await mkdir(scope.rootDir, { recursive: true })
    await mkdir(scope.dir, { recursive: true })

    const recorder = memoryCredentials({ [SYNC_CREDENTIAL_REF]: 'only-token' })
    const warnings: string[] = []
    await bootSyncScope(scope, recorder.port, (line) => warnings.push(line))

    assert.deepEqual(warnings, [])
    assert.equal(existsSync(join(scope.dir, 'sync-config.json')), false)
    assert.equal(recorder.store.get(scope.tokenRef), 'only-token')
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('再次启动：已采纳目录不重复复制、不覆盖；已配置的新凭据槽位不覆盖', async () => {
  const dataDir = await tempDataDir()
  try {
    const scope = syncScopeFor(dataDir, 'desktop')
    await mkdir(scope.rootDir, { recursive: true })
    await writeFile(join(scope.rootDir, 'sync-config.json'), '{"transport":"git"}', 'utf8')
    await writeFile(join(scope.rootDir, 'sync-selection.json'), '{"git":["settings"]}', 'utf8')
    await mkdir(scope.dir, { recursive: true })

    const recorder = memoryCredentials(legacyCredentialValues())
    await bootSyncScope(scope, recorder.port, () => undefined)
    // 用户后来改了本档案配置，并把新 token 槽位填成自己的值
    await writeFile(join(scope.dir, 'sync-config.json'), '{"transport":"webdav"}', 'utf8')
    await writeFile(join(scope.rootDir, 'sync-selection.json'), '{"webdav":["mcp"]}', 'utf8')
    recorder.store.set(scope.tokenRef, 'user-desktop-token')
    recorder.written.length = 0

    const warnings: string[] = []
    await bootSyncScope(scope, recorder.port, (line) => warnings.push(line))

    assert.deepEqual(warnings, [])
    assert.equal(await readFile(join(scope.dir, 'sync-config.json'), 'utf8'), '{"transport":"webdav"}')
    assert.equal(await readFile(join(scope.dir, 'sync-selection.json'), 'utf8'), '{"git":["settings"]}')
    assert.equal(recorder.store.get(scope.tokenRef), 'user-desktop-token')
    assert.equal(recorder.written.includes(scope.tokenRef), false)
    // 其它仍未配置的槽位按「只要历史有值且新槽位未配置」的规则补齐
    assert.equal(recorder.store.get(scope.webdavPasswordRef), 'legacy-webdav-password')
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('默认档案 web：不建目录、不读写任何凭据', async () => {
  const dataDir = await tempDataDir()
  try {
    const scope = syncScopeFor(dataDir, 'web')
    const recorder = memoryCredentials({
      [SYNC_CREDENTIAL_REF]: 'legacy-token',
      [SYNC_WEBDAV_CREDENTIAL_REF]: 'legacy-webdav-password',
    })
    const warnings: string[] = []
    await bootSyncScope(scope, recorder.port, (line) => warnings.push(line))

    assert.deepEqual(warnings, [])
    assert.equal(existsSync(join(dataDir, 'sync')), false)
    assert.equal(existsSync(join(dataDir, 'sync-profiles')), false)
    assert.deepEqual(recorder.described, [])
    assert.deepEqual(recorder.resolved, [])
    assert.deepEqual(recorder.written, [])
    assert.equal(recorder.store.get(SYNC_CREDENTIAL_REF), 'legacy-token')
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('继承失败只记 warn，不抛错（凭据端口异常也不阻断启动）', async () => {
  const dataDir = await tempDataDir()
  try {
    const scope = syncScopeFor(dataDir, 'desktop')
    await mkdir(scope.rootDir, { recursive: true })
    await writeFile(join(scope.rootDir, 'sync-config.json'), '{"transport":"git"}', 'utf8')
    await mkdir(scope.dir, { recursive: true })

    const failingPort: SyncScopeCredentialPort = {
      describe: async () => { throw new Error('credential store unavailable') },
      resolve: async () => undefined,
      set: async () => undefined,
    }
    const warnings: string[] = []
    await bootSyncScope(scope, failingPort, (line) => warnings.push(line))

    // 一条采纳成功日志 + 一条凭据失败 warn，均不抛出
    assert.equal(warnings.length, 2)
    assert.ok(warnings.some((line) => line.includes('credential store unavailable')))
    // 文件继承发生在凭据迁移之前：凭据端口失败不影响已完成的配置继承
    assert.equal(await readFile(join(scope.dir, 'sync-config.json'), 'utf8'), '{"transport":"git"}')
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})
