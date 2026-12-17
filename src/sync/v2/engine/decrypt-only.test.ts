/**
 * T6 / S-06：{ENCRYPT, DECRYPT} 槽位与远端事实联合判定。
 *
 * 覆盖：
 * 1. 仅 DECRYPT 槽 + 加密远端 ⇒ pull 成功且本机最终字节正确、远端不变；
 * 2. 仅 DECRYPT 槽 ⇒ push / bidirectional 在进入执行前被拒，两端零写入；
 * 3. 无槽位 + 远端事实未知（undetermined）⇒ 写方向零写入；
 * 4. ENCRYPT 单槽 / 双槽位既有加密写入行为不回归；
 * 5. 仅 DECRYPT 槽 + 加密远端可做只读 diff 观测。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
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
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import type { LocalSectionSource } from './executor.ts'
import { makeSyncV2Runtime } from './runtime.ts'
import { makeHostDiffDeps } from './host-diff.ts'
import type { HostCredentialPort } from './host-diff.ts'

const ENC_REF = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_GIT'
const DEC_REF = 'DSH_CONFIG_MANAGER_SYNC_DECRYPT_PASSWORD_GIT'
const SCOPE_LABEL = 'git:web'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

function credentials(map: Record<string, string>): HostCredentialPort {
  return {
    async resolve(ref: string) {
      const value = map[ref]
      return value === undefined ? undefined : { value }
    },
  }
}

interface FakeProvider extends SyncProvider {
  readonly writes: () => number
  readonly resetWrites: () => void
  /** 远端存储的完整字节快照（key → base64），用于断言「远端零变化」。 */
  readonly snapshot: () => Record<string, string>
  readonly raw: (key: string) => Uint8Array | undefined
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

function fakeProvider(): FakeProvider {
  const store = new Map<string, Uint8Array>()
  const capabilities: ReadonlySet<ProviderCapability> = new Set(['list', 'read', 'write'])
  let writes = 0
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    writes: () => writes,
    resetWrites: () => {
      writes = 0
    },
    snapshot: () => Object.fromEntries([...store.entries()].map(([k, v]) => [k, Buffer.from(v).toString('base64')])),
    raw: (key) => store.get(key),
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(_prefix: string): Promise<ObjectListOutcome> {
      return { kind: 'ok', objects: [...store.keys()].map((key) => ({ key })) }
    },
    async list(_prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()].map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      const bytes = store.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      writes += 1
      store.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
      store.delete(key)
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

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

function encryptedManifest(files: Record<string, string>): ManifestV2 {
  return manifestOf(files, {
    sections: {
      skills: { hash: hashBytes(enc('skills-section')), objectCount: Object.keys(files).length, encrypted: true },
    } as ManifestV2['sections'],
  })
}

async function seedEncryptedRemote(
  provider: FakeProvider,
  password: string,
  files: Record<string, string>,
): Promise<void> {
  const cipher = createPasswordSnapshotCipher(password, SCOPE_LABEL, CHANNEL_PASSWORD_KEY_ID)
  const stack = composeProviderStack(provider, {
    encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
    chunking: true,
  })
  await stack.provider.connect()
  for (const [path, text] of Object.entries(files)) {
    await stack.provider.write(path, enc(text))
  }
  await stack.provider.write('manifest.json', writeManifestV2(encryptedManifest(files)))
}

async function openSealedWithPassword(raw: Uint8Array, password: string): Promise<Uint8Array> {
  const blob = detectSealedBlob(raw)
  assert.ok(blob !== undefined, '远端对象必须是 SealedBlob 密文')
  const cipher = createPasswordSnapshotCipher(password, SCOPE_LABEL, CHANNEL_PASSWORD_KEY_ID)
  return await cipher.open(blob)
}

function mutableLocal(
  initial: Record<string, string>,
  sectionEncrypted: boolean,
): { readonly source: LocalSectionSource; readonly store: Map<string, Uint8Array> } {
  const store = new Map<string, Uint8Array>()
  for (const [path, text] of Object.entries(initial)) store.set(path, enc(text))
  const localChanged = (path: string): never => {
    throw new SyncTransportError(`local object changed during sync: ${path}`, {
      kind: 'protocol',
      retryable: false,
      code: 'local-changed-during-sync',
    })
  }
  const source: LocalSectionSource = {
    async scan(section: SectionId) {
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
            encrypted: sectionEncrypted,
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
  return { source, store }
}

const READ_CONFIG = async () => ({ transport: 'git' }) as never

async function makeRuntime(options: {
  readonly dir: string
  readonly provider: FakeProvider
  readonly credentials: HostCredentialPort
  readonly local: LocalSectionSource
  readonly observerFactory?: () => CapabilityAwareObserver
}) {
  return await makeSyncV2Runtime({
    syncDir: options.dir,
    adapters: [],
    host: {} as HostContext,
    credentials: options.credentials,
    readConfig: READ_CONFIG,
    gitWorkdir: options.dir,
    providerFactory: () => options.provider,
    local: options.local,
    ...(options.observerFactory === undefined ? {} : { observerFactory: options.observerFactory }),
  })
}

test('S-06 decrypt-only：加密远端 pull 成功、本机最终字节正确、远端不变', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-decrypt-only-'))
  const provider = fakeProvider()
  const local = mutableLocal({}, false)
  try {
    await seedEncryptedRemote(provider, 'decrypt-password-A', { 'skills/a.md': 'remote-plain-A' })
    const remoteBefore = provider.snapshot()
    provider.resetWrites()
    const runtime = await makeRuntime({
      dir,
      provider,
      credentials: credentials({ [DEC_REF]: 'decrypt-password-A' }),
      local: local.source,
    })

    await runtime.enqueue({ sections: ['skills'], direction: 'pull' })
    const report = await runtime.runOnce()
    assert.equal(report.succeeded, 1, `decrypt-only pull 必须成功 :: ${JSON.stringify(report)}`)
    assert.equal(
      dec(local.store.get('skills/a.md') ?? new Uint8Array()),
      'remote-plain-A',
      '本机最终字节必须是解密后的明文',
    )
    assert.deepEqual(provider.snapshot(), remoteBefore, 'pull 不得改变远端任何字节')
    assert.equal(provider.writes(), 0, 'pull 不得写远端')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('S-06 decrypt-only：push / bidirectional 在进入执行前被拒且两端零写入', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-decrypt-only-reject-'))
  const provider = fakeProvider()
  const local = mutableLocal({ 'skills/a.md': 'local-keep' }, false)
  try {
    await seedEncryptedRemote(provider, 'decrypt-password-A', { 'skills/a.md': 'remote-plain-A' })
    const remoteBefore = provider.snapshot()
    const localBefore = new Map(local.store)
    provider.resetWrites()
    const runtime = await makeRuntime({
      dir,
      provider,
      credentials: credentials({ [DEC_REF]: 'decrypt-password-A' }),
      local: local.source,
    })

    for (const direction of ['push', 'bidirectional'] as const) {
      await runtime.enqueue({ sections: ['skills'], direction })
      const tasks = await runtime.queue.list()
      const queued = tasks.filter((task) => task.state === 'queued')
      assert.equal(queued.length, 1)
      await assert.rejects(
        () => runtime.buildRequestFor(queued[0]!),
        (error: unknown) => {
          assert.ok(error instanceof SyncTransportError)
          assert.equal(error.code, 'decrypt-only-write-forbidden')
          assert.equal(error.retryable, false)
          assert.equal(error.message.includes('decrypt-password-A'), false, '错误不得包含密码')
          return true
        },
      )
      const report = await runtime.runOnce()
      assert.equal(report.succeeded, 0, `${direction} 绝不允许成功`)
      assert.equal(report.failed, 1)
      assert.equal(provider.writes(), 0, `${direction} 拒绝必须发生在任何远端写入之前`)
      assert.deepEqual(provider.snapshot(), remoteBefore, '远端字节必须零变化')
      assert.deepEqual([...local.store.keys()], [...localBefore.keys()], '本机文件集合必须零变化')
      for (const [path, bytes] of localBefore) {
        assert.deepEqual(local.store.get(path), bytes, '本机文件内容必须零变化')
      }
      const failed = (await runtime.queue.list()).find((task) => task.id === queued[0]!.id)
      assert.equal(failed?.state, 'failed')
      assert.match(failed?.error?.message ?? '', /decrypt-only-write-forbidden/)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('S-06 undetermined：远端密文事实未知时写方向 fail-closed、零写入', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-undetermined-'))
  const provider = fakeProvider()
  const local = mutableLocal({ 'skills/a.md': 'local-keep' }, false)
  try {
    const remoteBefore = provider.snapshot()
    const localBefore = new Map(local.store)
    const observer: CapabilityAwareObserver = {
      capabilities: () => ['list', 'read'],
      observe: async () => ({ status: 'corrupt', reason: 'unparsable' }),
    }
    const runtime = await makeRuntime({
      dir,
      provider,
      credentials: credentials({}),
      local: local.source,
      observerFactory: () => observer,
    })

    await runtime.enqueue({ sections: ['skills'], direction: 'push' })
    const pushTask = (await runtime.queue.list()).find((task) => task.state === 'queued')
    assert.ok(pushTask !== undefined)
    await assert.rejects(
      () => runtime.buildRequestFor(pushTask),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError)
        assert.equal(error.code, 'encryption-mode-undetermined')
        assert.equal(error.retryable, false)
        return true
      },
    )
    const pushReport = await runtime.runOnce()
    assert.equal(pushReport.succeeded, 0)
    assert.equal(pushReport.failed, 1)
    assert.equal(provider.writes(), 0, 'undetermined 写方向必须零远端写入')
    assert.deepEqual(provider.snapshot(), remoteBefore)
    assert.deepEqual([...local.store.keys()], [...localBefore.keys()])

    // pull 方向允许进入安全门，但 corrupt 观测会被 R-03 拒绝 —— 同样零写入。
    await runtime.enqueue({ sections: ['skills'], direction: 'pull' })
    const pullReport = await runtime.runOnce()
    assert.equal(pullReport.succeeded, 0, 'corrupt 远端观测不得以 pull 假成功')
    assert.equal(provider.writes(), 0)
    assert.deepEqual(provider.snapshot(), remoteBefore)
    assert.deepEqual([...local.store.keys()], [...localBefore.keys()])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('S-06 回归：ENCRYPT 单槽与双槽位仍按加密通道写入，且双槽位沿用 ENCRYPT 密钥', async () => {
  const variants: ReadonlyArray<{
    readonly name: string
    readonly map: Record<string, string>
    readonly expectDecryptFailWith?: string
  }> = [
    { name: 'ENCRYPT 单槽', map: { [ENC_REF]: 'encrypt-key-A' } },
    {
      name: '双槽位（值不同）',
      map: { [ENC_REF]: 'encrypt-key-A', [DEC_REF]: 'decrypt-key-B' },
      expectDecryptFailWith: 'decrypt-key-B',
    },
  ]
  for (const variant of variants) {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-encrypt-regression-'))
    const provider = fakeProvider()
    const local = mutableLocal({ 'skills/a.md': 'pushed-plaintext-A' }, true)
    try {
      const runtime = await makeRuntime({
        dir,
        provider,
        credentials: credentials(variant.map),
        local: local.source,
      })
      await runtime.enqueue({ sections: ['skills'], direction: 'push' })
      const task = (await runtime.queue.list()).find((item) => item.state === 'queued')
      assert.ok(task !== undefined)
      const request = await runtime.buildRequestFor(task)
      assert.equal(request.encrypted, true, `${variant.name}：SyncRunInput.encrypted 必须为 true`)
      const report = await runtime.runOnce()
      assert.equal(report.succeeded, 1, `${variant.name} 加密写入必须成功 :: ${JSON.stringify(report)}`)

      const rawManifest = provider.raw('manifest.json')
      assert.ok(rawManifest !== undefined)
      assert.equal(dec(rawManifest).includes('pushed-plaintext-A'), false, '远端清单必须是密文，不得含明文')
      const manifestBytes = await openSealedWithPassword(rawManifest, 'encrypt-key-A')
      const parsed = readManifestV2(manifestBytes)
      assert.equal(parsed.kind, 'ok', `${variant.name}：新密钥必须能解出远端清单`)
      if (parsed.kind === 'ok') {
        assert.equal(
          parsed.manifest.objects['skills/a.md']?.hash,
          hashBytes(enc('pushed-plaintext-A')),
          '清单内对象 hash 必须是明文域摘要',
        )
      }
      const rawObject = provider.raw('skills/a.md')
      assert.ok(rawObject !== undefined)
      assert.equal(
        dec(await openSealedWithPassword(rawObject, 'encrypt-key-A')),
        'pushed-plaintext-A',
        `${variant.name}：远端对象必须能由 ENCRYPT 密钥解出`,
      )
      if (variant.expectDecryptFailWith !== undefined) {
        await assert.rejects(
          async () => await openSealedWithPassword(rawObject, variant.expectDecryptFailWith!),
          '双槽位值不同时，既有行为是 ENCRYPT 密钥用于写入（DECRYPT 值解不开）',
        )
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

test('S-06 decrypt-only：仅 DECRYPT + 加密远端可做只读 diff 观测', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-decrypt-only-diff-'))
  const provider = fakeProvider()
  try {
    await seedEncryptedRemote(provider, 'decrypt-password-A', { 'skills/a.md': 'remote-plain-A' })
    const source = await makeHostDiffDeps({
      syncDir: dir,
      credentials: credentials({ [DEC_REF]: 'decrypt-password-A' }),
      scanLocal: async () => ({
        manifest: manifestOf({}, { groupId: 'local', providerId: 'local' }),
        unreadable: [],
        stats: { objects: 0, bytes: 0 },
      }),
      gitWorkdir: dir,
      readConfig: READ_CONFIG,
      providerFactory: () => provider,
    })
    assert.ok(source !== undefined)
    const view = await source.observe(null)
    assert.equal(view.remote.status, 'ok', 'decrypt-only 必须能解密观测远端清单')
    assert.equal(view.encrypted, true, 'diff 视图的加密态必须反映解密能力')
    if (view.remote.status === 'ok') {
      assert.equal(view.remote.manifest.objects['skills/a.md']?.hash, hashBytes(enc('remote-plain-A')))
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
