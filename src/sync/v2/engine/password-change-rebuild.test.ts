/**
 * T6 / H3：运行 host runtime 的凭据指纹与失效重建。
 *
 * 覆盖：
 * 1. 同 ENCRYPT 槽位密码 A→B：host 经协调器重建 runtime（provider 工厂次数 + 代表实例变化），
 *    新密钥实际解密远端（pull 成功）并实际加密写入（远端字节可由 B 解出、A 解不开）；
 * 2. encrypted 配置（槽位）无→有/有→无 均触发重建（ENCRYPT / DECRYPT 两个槽位）；
 * 3. 凭据零泄露：密码与指纹不出现在控制台捕获、任务错误、落盘临时目录、远端存储；
 * 4. 生产 runtime 创建路径唯一：index/assemble 不再注入 makeLazySyncV2Groups，除协调器外无第二调用点。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test from 'node:test'

import type { HostContext } from '../../../core/types.ts'
import type {
  ManifestV2,
  ObjectEntry,
  ObjectPath,
  ProviderCapability,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { SyncTransportError } from '../../transport.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { readManifestV2, writeManifestV2 } from '../model/manifest.ts'
import { detectSealedBlob } from '../providers/observe.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { CHANNEL_PASSWORD_KEY_ID, createPasswordSnapshotCipher } from '../security/encrypted-provider.ts'
import { composeProviderStack } from '../security/provider-stack.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import { createSyncV2LockScope } from '../coordinator/lock-scope.ts'
import type { LocalSectionSource } from './executor.ts'
import { createSyncV2RunHost } from './host-run.ts'
import type { SyncV2RuntimeOptions } from './runtime.ts'
import { computeSyncChannelCredentialFingerprint } from './host-diff.ts'
import type { HostCredentialPort } from './host-diff.ts'

const ENC_REF = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_GIT'
const DEC_REF = 'DSH_CONFIG_MANAGER_SYNC_DECRYPT_PASSWORD_GIT'
const SCOPE_LABEL = 'git:web'
const READ_CONFIG: SyncV2RuntimeOptions['readConfig'] = async () => ({ transport: 'git' }) as never

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

function manifestOf(files: Record<string, string>, overrides: Partial<ManifestV2> = {}): ManifestV2 {
  const objects: Record<string, ObjectEntry> = {}
  for (const [path, text] of Object.entries(files)) {
    const bytes = enc(text)
    objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    providerId: 'provider-a',
    deviceId: 'device-remote',
    createdAt: '2026-12-16T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects,
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
    ...overrides,
  }
}

interface FakeProvider extends SyncProvider {
  readonly writes: () => number
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

/** 每个 runtime 构建拿到的都是新实例，但共享同一份远端存储（模拟真实远端）。 */
function fakeProvider(shared: Map<string, Uint8Array>): FakeProvider {
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  let writes = 0
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    writes: () => writes,
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...shared.keys()].map((key) => ({ key })) }
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...shared.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = shared.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      writes += 1
      shared.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
      shared.delete(key)
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

function makeLocal(encrypted: boolean): {
  readonly store: Map<string, Uint8Array>
  readonly source: LocalSectionSource
  readonly set: (path: string, text: string) => void
  readonly clear: () => void
  readonly snapshot: () => Record<string, string>
} {
  const store = new Map<string, Uint8Array>()
  const localChanged = (path: string): never => {
    throw new SyncTransportError(`local object changed during sync: ${path}`, {
      kind: 'protocol',
      retryable: false,
      code: 'local-changed-during-sync',
    })
  }
  const source: LocalSectionSource = {
    async scan(section) {
      const objects: Record<string, ObjectEntry> = {}
      for (const [path, bytes] of store) {
        objects[path] = { path, hash: hashBytes(bytes), size: bytes.byteLength, kind: 'file' }
      }
      const manifest = manifestOf({}, {
        groupId: 'local',
        providerId: 'local',
        deviceId: 'device-a',
        objects,
        sections: {
          [section]: {
            hash: hashBytes(enc('local-section')),
            objectCount: Object.keys(objects).length,
            encrypted,
          },
        } as ManifestV2['sections'],
      })
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          const bytes = store.get(path)
          if (bytes === undefined) throw new Error(`missing local object: ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section, path, body, expectedHash): Promise<void> {
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) localChanged(path)
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash): Promise<void> {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) localChanged(path)
      store.delete(path)
    },
    async readCurrentHash(_section, path) {
      const current = store.get(path)
      return current === undefined ? null : hashBytes(current)
    },
  }
  return {
    store,
    source,
    set: (path, text) => {
      store.set(path, enc(text))
    },
    clear: () => {
      store.clear()
    },
    snapshot: () => Object.fromEntries([...store.entries()].map(([k, v]) => [k, dec(v)])),
  }
}

function testLock(): { readonly scope: ReturnType<typeof createSyncV2LockScope> } {
  let active: MutationLockToken | null = null
  let seq = 0
  const tokens = new Set<MutationLockToken>()
  const port: MutationLockPort & { readonly isHolding: boolean } = {
    get isHolding() {
      return active !== null
    },
    async acquire() {
      if (active !== null) return { state: 'LOCKED', token: null }
      seq += 1
      const token: MutationLockToken = {
        tokenId: `tok-${seq}`,
        managerId: 'test-manager',
        instanceId: 'test-instance',
        acquiredAt: Date.now(),
      }
      active = token
      tokens.add(token)
      return { state: 'ACQUIRED', token }
    },
    async release(token) {
      tokens.delete(token)
      if (active === token) active = null
    },
    validate(value): value is MutationLockToken {
      return tokens.has(value as MutationLockToken) && active === value
    },
  }
  return { scope: createSyncV2LockScope(port) }
}

function credentialPort(map: Map<string, string>): HostCredentialPort {
  return {
    async resolve(ref: string) {
      const value = map.get(ref)
      return value === undefined ? undefined : { value }
    },
  }
}

async function seedEncryptedRemote(
  shared: Map<string, Uint8Array>,
  password: string,
  files: Record<string, string>,
): Promise<void> {
  const seedProvider = fakeProvider(shared)
  const cipher = createPasswordSnapshotCipher(password, SCOPE_LABEL, CHANNEL_PASSWORD_KEY_ID)
  const stack = composeProviderStack(seedProvider, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: true,
  })
  await stack.provider.connect()
  for (const [path, text] of Object.entries(files)) {
    await stack.provider.write(path, enc(text))
  }
  const manifest = manifestOf(files, {
    sections: {
      skills: { hash: hashBytes(enc('skills-section')), objectCount: Object.keys(files).length, encrypted: true },
    } as ManifestV2['sections'],
  })
  await stack.provider.write('manifest.json', writeManifestV2(manifest))
}

async function openSealedWithPassword(raw: Uint8Array, password: string): Promise<Uint8Array> {
  const blob = detectSealedBlob(raw)
  assert.ok(blob !== undefined, '必须是 SealedBlob 密文')
  const cipher = createPasswordSnapshotCipher(password, SCOPE_LABEL, CHANNEL_PASSWORD_KEY_ID)
  return await cipher.open(blob)
}

function remoteSnapshot(shared: Map<string, Uint8Array>): Record<string, string> {
  return Object.fromEntries([...shared.entries()].map(([k, v]) => [k, Buffer.from(v).toString('base64')]))
}

function makeHost(options: {
  readonly dir: string
  readonly shared: Map<string, Uint8Array>
  readonly local: LocalSectionSource
  readonly credentials: HostCredentialPort
  readonly counts: { builds: number; providers: FakeProvider[] }
}) {
  return createSyncV2RunHost({
    syncDir: options.dir,
    adapters: [],
    host: {} as HostContext,
    credentials: options.credentials,
    readConfig: READ_CONFIG,
    gitWorkdir: options.dir,
    lockScope: testLock().scope,
    local: options.local,
    providerFactory: () => {
      options.counts.builds += 1
      const provider = fakeProvider(options.shared)
      options.counts.providers.push(provider)
      return provider
    },
  })
}

test('H3：同 ENCRYPT 槽位 A→B 经协调器重建 runtime，新密钥可解密远端并可加密写入', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-password-rebuild-'))
  const shared = new Map<string, Uint8Array>()
  const local = makeLocal(true)
  const passwordMap = new Map<string, string>([[ENC_REF, 'rebuild-secret-A']])
  const counts = { builds: 0, providers: [] as FakeProvider[] }
  try {
    const host = makeHost({
      dir,
      shared,
      local: local.source,
      credentials: credentialPort(passwordMap),
      counts,
    })

    // Round 1：密码 A 加密推送 v1。
    local.set('skills/a.md', 'content-v1-A')
    await host.enqueue({ sections: ['skills'], direction: 'push', trigger: 'manual' })
    assert.equal(counts.builds, 1, '首次入队经协调器创建 runtime 一次')
    const round1 = await host.runOnce()
    assert.equal(round1.kind, 'ran')
    assert.equal(round1.report.succeeded, 1)
    const rawManifestA = shared.get('manifest.json')
    assert.ok(rawManifestA !== undefined)
    assert.equal(dec(rawManifestA).includes('content-v1-A'), false, '远端清单必须是密文')
    const manifestA = readManifestV2(await openSealedWithPassword(rawManifestA, 'rebuild-secret-A'))
    assert.equal(manifestA.kind, 'ok')
    if (manifestA.kind === 'ok') {
      assert.equal(manifestA.manifest.objects['skills/a.md']?.hash, hashBytes(enc('content-v1-A')))
    }

    // Round 2：同槽位改成 B；远端摆成 B 加密的 v2，本机清空后 pull。
    // 若 runtime 仍复用旧 cipher(A)，B 密文清单会解不开、pull 不可能成功。
    passwordMap.set(ENC_REF, 'rebuild-secret-B')
    shared.clear()
    await seedEncryptedRemote(shared, 'rebuild-secret-B', { 'skills/a.md': 'content-v2-B' })
    const remoteBeforePull = remoteSnapshot(shared)
    local.clear()
    await rm(join(dir, 'v2', 'baseline'), { recursive: true, force: true })

    await host.enqueue({ sections: ['skills'], direction: 'pull', trigger: 'manual' })
    assert.equal(counts.builds, 2, 'A→B 必须让协调器重建 runtime（provider 工厂第二次）')
    assert.notEqual(counts.providers[0], counts.providers[1], '重建必须得到新的 provider 实例')
    const round2 = await host.runOnce()
    assert.equal(round2.kind, 'ran')
    assert.equal(round2.report.succeeded, 1, `新密钥必须能解密 B 密文远端 :: ${JSON.stringify(round2.report)}`)
    assert.deepEqual(local.snapshot(), { 'skills/a.md': 'content-v2-B' }, 'pull 后本机最终字节必须正确')
    assert.deepEqual(remoteSnapshot(shared), remoteBeforePull, 'pull 不得改变远端')

    // Round 3：密码未变（不重建），推送 v3；远端结果必须由 B 解出、A 解不开。
    local.set('skills/a.md', 'content-v3-B')
    await host.enqueue({ sections: ['skills'], direction: 'push', trigger: 'manual' })
    assert.equal(counts.builds, 2, '密码未变不得重复重建 runtime')
    const round3 = await host.runOnce()
    assert.equal(round3.kind, 'ran')
    assert.equal(round3.report.succeeded, 1, `新密钥必须能加密写入 :: ${JSON.stringify(round3.report)}`)
    const rawManifestB = shared.get('manifest.json')
    assert.ok(rawManifestB !== undefined)
    assert.equal(dec(rawManifestB).includes('content-v3-B'), false)
    const manifestB = readManifestV2(await openSealedWithPassword(rawManifestB, 'rebuild-secret-B'))
    assert.equal(manifestB.kind, 'ok', '新密码 B 必须能解出清单')
    if (manifestB.kind === 'ok') {
      assert.equal(manifestB.manifest.objects['skills/a.md']?.hash, hashBytes(enc('content-v3-B')))
    }
    const rawObjectB = shared.get('skills/a.md')
    assert.ok(rawObjectB !== undefined)
    assert.equal(dec(await openSealedWithPassword(rawObjectB, 'rebuild-secret-B')), 'content-v3-B')
    await assert.rejects(
      async () => await openSealedWithPassword(rawObjectB, 'rebuild-secret-A'),
      '旧密码 A 不得再能解开新写入的对象',
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('H3：encrypted 配置槽位 无→有 / 有→无 均触发 runtime 重建（ENCRYPT 与 DECRYPT）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-password-rebuild-presence-'))
  const shared = new Map<string, Uint8Array>()
  const local = makeLocal(false)
  const passwordMap = new Map<string, string>()
  const counts = { builds: 0, providers: [] as FakeProvider[] }
  try {
    const host = makeHost({
      dir,
      shared,
      local: local.source,
      credentials: credentialPort(passwordMap),
      counts,
    })

    await host.runOnce()
    assert.equal(counts.builds, 1, '空队列首轮也会经协调器创建 runtime')

    passwordMap.set(ENC_REF, 'presence-secret-1')
    await host.runOnce()
    assert.equal(counts.builds, 2, 'ENCRYPT 无→有必须重建')
    assert.notEqual(counts.providers[0], counts.providers[1])

    passwordMap.delete(ENC_REF)
    await host.runOnce()
    assert.equal(counts.builds, 3, 'ENCRYPT 有→无必须重建')
    assert.notEqual(counts.providers[1], counts.providers[2])

    passwordMap.set(DEC_REF, 'presence-secret-2')
    await host.runOnce()
    assert.equal(counts.builds, 4, 'DECRYPT 无→有必须重建')
    assert.notEqual(counts.providers[2], counts.providers[3])

    passwordMap.delete(DEC_REF)
    await host.runOnce()
    assert.equal(counts.builds, 5, 'DECRYPT 有→无必须重建')
    assert.notEqual(counts.providers[3], counts.providers[4])

    await host.runOnce()
    assert.equal(counts.builds, 5, '凭据未变必须复用协调器唯一 runtime')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

async function collectFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const entries = await readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    const full = join(root, entry.name)
    if (entry.isDirectory()) out.push(...(await collectFiles(full)))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

test('H3：密码与凭据指纹零泄露（日志捕获、错误、临时目录、远端存储）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-password-leak-'))
  const shared = new Map<string, Uint8Array>()
  const local = makeLocal(true)
  const secretA = 'LEAK-SECRET-A-9f3c1'
  const secretB = 'LEAK-SECRET-B-7d2e4'
  const passwordMap = new Map<string, string>([[ENC_REF, secretA]])
  const counts = { builds: 0, providers: [] as FakeProvider[] }
  const logs: string[] = []
  const original = {
    log: console.log,
    info: console.info,
    warn: console.warn,
    error: console.error,
  }
  const capture = (...args: unknown[]): void => {
    logs.push(args.map((arg) => (arg instanceof Error ? `${arg.message}\n${arg.stack ?? ''}` : String(arg))).join(' '))
  }
  console.log = capture
  console.info = capture
  console.warn = capture
  console.error = capture
  try {
    const creds = credentialPort(passwordMap)
    const host = makeHost({ dir, shared, local: local.source, credentials: creds, counts })
    local.set('skills/a.md', 'leak-content-v1')
    await host.enqueue({ sections: ['skills'], direction: 'push', trigger: 'manual' })
    await host.runOnce()
    const fingerprintA = await computeSyncChannelCredentialFingerprint({
      syncDir: dir,
      credentials: creds,
      readConfig: READ_CONFIG,
    })

    // 改密后拉取旧密钥加密的远端：解密失败必须如实失败，错误不得夹带任何密码/指纹。
    passwordMap.set(ENC_REF, secretB)
    await host.enqueue({ sections: ['skills'], direction: 'pull', trigger: 'manual' })
    const failedRound = await host.runOnce()
    assert.equal(failedRound.kind, 'ran')
    assert.equal(failedRound.report.succeeded, 0, '错密钥 pull 不得假成功')
    const fingerprintB = await computeSyncChannelCredentialFingerprint({
      syncDir: dir,
      credentials: creds,
      readConfig: READ_CONFIG,
    })
    assert.notEqual(fingerprintA, fingerprintB)
    assert.match(fingerprintA, /^[0-9a-f]{64}$/)
    assert.match(fingerprintB, /^[0-9a-f]{64}$/)

    const queueText = await readFile(join(dir, 'v2', 'tasks.json'), 'utf8').catch(() => '')
    const remoteText = [...shared.values()].map((bytes) => Buffer.from(bytes).toString('latin1')).join('\n')
    const directoryFiles: string[] = []
    for (const file of await collectFiles(dir)) {
      directoryFiles.push(await readFile(file, 'latin1'))
    }
    const haystacks: Array<[string, string]> = [
      ['console', logs.join('\n')],
      ['queue', queueText],
      ['remote', remoteText],
      ['temp-dir', directoryFiles.join('\n')],
    ]
    for (const [label, haystack] of haystacks) {
      for (const secret of [secretA, secretB, fingerprintA, fingerprintB]) {
        assert.equal(
          haystack.includes(secret),
          false,
          `${label} 不得包含密码或凭据指纹（${secret === fingerprintA || secret === fingerprintB ? 'fingerprint' : 'password'}）`,
        )
      }
    }
  } finally {
    console.log = original.log
    console.info = original.info
    console.warn = original.warn
    console.error = original.error
    await rm(dir, { recursive: true, force: true })
  }
})

test('T6：生产 runtime 创建路径唯一，index/assemble 不再注入 makeLazySyncV2Groups', async () => {
  const root = process.cwd()
  const indexSrc = await readFile(join(root, 'src', 'index.ts'), 'utf8')
  const hostAutosyncSrc = await readFile(join(root, 'src', 'host', 'autosync-wiring.ts'), 'utf8')
  const hostSrc = `${indexSrc}\n${hostAutosyncSrc}`
  const assembleSrc = await readFile(join(root, 'src', 'sync', 'v2', 'engine', 'assemble.ts'), 'utf8')
  assert.equal(hostSrc.includes('makeLazySyncV2Groups'), false, 'index.ts / host 不得再引用第二套 runtime 缓存')
  assert.equal(assembleSrc.includes('makeLazySyncV2Groups'), false, 'assemble.ts 不得再转出第二套 runtime 缓存')
  assert.equal(hostAutosyncSrc.includes('createSyncV2RunHost('), true, '生产 host 入口必须走协调器封装')
  assert.equal(hostSrc.includes('makeSyncV2Runtime('), false, 'index.ts / host 不得直接创建 runtime')

  // 除 runtime.ts 定义与测试专用 makeLazy 外，生产代码里只有协调器调用 makeSyncV2Runtime。
  const callers: string[] = []
  const walk = async (dirPath: string): Promise<void> => {
    const entries = await readdir(dirPath, { withFileTypes: true })
    for (const entry of entries) {
      const full = join(dirPath, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue
      const text = await readFile(full, 'utf8')
      const callsRuntime = text
        .split(/\r?\n/)
        .some((line) => line.includes('makeSyncV2Runtime(') && !/^\s*(?:\*|\/\/)/.test(line))
      if (!callsRuntime) continue
      const rel = relative(root, full).replace(/\\/g, '/')
      if (rel === 'src/sync/v2/engine/runtime.ts') continue
      callers.push(rel)
    }
  }
  await walk(join(root, 'src'))
  assert.deepEqual(callers, ['src/sync/v2/coordinator/run-coordinator.ts'], '生产 runtime 只允许协调器创建')
})
