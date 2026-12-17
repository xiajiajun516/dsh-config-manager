/**
 * T11 / S-32：加密通道提交前完整性门（`evaluateIntegrityGate` + `provider.checkIntegrity`）。
 *
 * 全部用例走 `makeSyncV2Runtime` 的真实生产装配（真实加密/分块 provider 栈、真实执行器与
 * 清单 CAS 收尾）；只有远端通道与凭据来源是内存替身/真实密码槽位。断言的是最终磁盘/远端
 * 字节与任务失败语义，而不是单测直调 `evaluateIntegrityGate`。
 *
 * 覆盖：
 * 1. `ok` → 正常提交：门在 manifest 写入之前读取并校验了关心的远端对象，新清单/对象字节正确；
 * 2. `mismatch` / `missing` / `unsupported` 每种 → 拒绝提交：零 manifest 写入、远端清单字节
 *    不变、baseline 不推进、任务失败为不可重试的 `integrity` 错误；
 * 3. 加密通道首次推送（远端无清单/无存量对象）不误伤；
 * 4. 明文通道不触发门（`provider.checkIntegrity` 零调用）。
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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
import type { CapabilityAwareObserver } from '../providers/observe.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import {
  CHANNEL_PASSWORD_KEY_ID,
  createPasswordSnapshotCipher,
  encodeSealedBlobBytes,
} from '../security/encrypted-provider.ts'
import type { LocalSectionSource } from './executor.ts'
import { makeSyncV2Runtime, SyncV2IntegrityGateError } from './runtime.ts'
import { GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts'
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts'

const ENC_REF = 'DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_GIT'
const SCOPE_LABEL = 'git:web'
const PASSWORD = 'integrity-secret-pass'
const SECTION: SectionId = 'settings'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

interface FakeProvider extends SyncProvider {
  readonly store: Map<string, Uint8Array>
  readonly events: string[]
  readonly reads: string[]
  readonly integrityCalls: () => number
  readonly writesOf: (key: string) => number
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

function fakeProvider(
  capabilityList: readonly ProviderCapability[] = ['list', 'read', 'write'],
): FakeProvider {
  const store = new Map<string, Uint8Array>()
  const events: string[] = []
  const reads: string[] = []
  const capabilities: ReadonlySet<ProviderCapability> = new Set(capabilityList)
  let integrityCalls = 0
  return {
    id: 'provider-a',
    kind: 'git',
    capabilities,
    store,
    events,
    reads,
    integrityCalls: () => integrityCalls,
    writesOf: (key) => events.filter((event) => event === `write:${key}`).length,
    async connect() {
      return
    },
    async test(): Promise<ProviderProbeResult> {
      return { ok: true, message: 'ok', capabilities }
    },
    async listDetailed(prefix: string): Promise<ObjectListOutcome> {
      return {
        kind: 'ok',
        objects: [...store.keys()]
          .filter((key) => prefix === '' || key.startsWith(prefix))
          .map((key) => ({ key })),
      }
    },
    async list(prefix: string): Promise<RemoteObjectRef[]> {
      return [...store.keys()]
        .filter((key) => prefix === '' || key.startsWith(prefix))
        .map((key) => ({ key }))
    },
    async read(ref: RemoteObjectRef): Promise<Uint8Array> {
      reads.push(ref.key)
      events.push(`read:${ref.key}`)
      const bytes = store.get(ref.key)
      if (bytes === undefined) {
        throw new SyncTransportError(`not found: ${ref.key}`, { kind: 'notfound', retryable: false })
      }
      return bytes
    },
    async write(key: string, body: Uint8Array): Promise<RemoteObjectRef> {
      events.push(`write:${key}`)
      store.set(key, body)
      return { key }
    },
    async remove(key: string): Promise<void> {
      events.push(`remove:${key}`)
      store.delete(key)
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      integrityCalls += 1
      return 'ok'
    },
  }
}

function cipherFor(password = PASSWORD) {
  return createPasswordSnapshotCipher(password, SCOPE_LABEL, CHANNEL_PASSWORD_KEY_ID)
}

function manifestWith(
  files: ReadonlyArray<{ readonly path: string; readonly text: string }>,
  generation = 1,
  section: SectionId = SECTION,
): ManifestV2 {
  const objects: Record<ObjectPath, ObjectEntry> = {}
  for (const file of files) {
    const bytes = enc(file.text)
    objects[file.path] = {
      path: file.path,
      hash: hashBytes(bytes),
      size: bytes.byteLength,
      kind: 'file',
      sectionId: section,
    }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    providerId: 'provider-a',
    deviceId: 'device-remote',
    createdAt: '2026-12-17T00:00:00.000Z',
    generation,
    parentGeneration: generation > 1 ? generation - 1 : null,
    objects,
    tombstones: {},
    sections: {
      [section]: {
        hash: hashBytes(enc(`${section}-section`)),
        objectCount: files.length,
        encrypted: true,
      },
    } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  }
}

/** 直接把密文写进内存远端（不经过栈、不计入测试事件），用于构造「远端既有密文」场景。 */
async function seedEncryptedRemote(
  provider: FakeProvider,
  manifest: ManifestV2,
  files: Record<string, string>,
): Promise<Uint8Array> {
  const cipher = cipherFor()
  for (const [path, text] of Object.entries(files)) {
    const blob = await cipher.seal(CHANNEL_PASSWORD_KEY_ID, enc(text), path)
    provider.store.set(path, encodeSealedBlobBytes(blob))
  }
  const manifestBytes = writeManifestV2(manifest)
  const manifestBlob = await cipher.seal(CHANNEL_PASSWORD_KEY_ID, manifestBytes, 'manifest.json')
  const sealedManifest = encodeSealedBlobBytes(manifestBlob)
  provider.store.set('manifest.json', sealedManifest)
  provider.events.length = 0
  provider.reads.length = 0
  return sealedManifest
}

async function openRemoteManifest(provider: FakeProvider): Promise<{ manifest: ManifestV2; bytes: Uint8Array }> {
  const raw = provider.store.get('manifest.json')
  assert.ok(raw !== undefined, '远端必须存在 manifest.json')
  const blob = detectSealedBlob(raw)
  assert.ok(blob !== undefined, '加密通道远端 manifest 必须是 SealedBlob')
  const plain = await cipherFor().open(blob)
  const parsed = readManifestV2(plain)
  assert.equal(parsed.kind, 'ok')
  if (parsed.kind !== 'ok') throw new Error('unreachable')
  return { manifest: parsed.manifest, bytes: plain }
}

function mutableLocal(
  initial: Record<string, string>,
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
    async scan() {
      const objects: Record<string, ObjectEntry> = {}
      for (const [path, bytes] of store) {
        objects[path] = {
          path,
          hash: hashBytes(bytes),
          size: bytes.byteLength,
          kind: 'file',
          sectionId: SECTION,
        }
      }
      const manifest: ManifestV2 = {
        schema: MANIFEST_V2_SCHEMA,
        schemaVersion: MANIFEST_V2_VERSION,
        groupId: 'local',
        providerId: 'local',
        deviceId: 'device-a',
        createdAt: '2026-12-17T00:00:00.000Z',
        generation: 1,
        parentGeneration: null,
        objects,
        tombstones: {},
        sections: {
          [SECTION]: {
            hash: hashBytes(enc(`${SECTION}-section`)),
            objectCount: Object.keys(objects).length,
            encrypted: true,
          },
        } as ManifestV2['sections'],
        capabilitiesUsed: ['list', 'read'],
      }
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          const bytes = store.get(path)
          if (bytes === undefined) throw new Error(`missing local object: ${path}`)
          return bytes
        },
      }
    },
    async writeObject(_section, path, body, expectedHash) {
      const current = store.get(path)
      const actual = current === undefined ? null : hashBytes(current)
      if (actual !== expectedHash) localChanged(path)
      store.set(path, body)
    },
    async removeObject(_section, path, expectedHash) {
      const current = store.get(path)
      if (current === undefined) return
      if (hashBytes(current) !== expectedHash) localChanged(path)
      store.delete(path)
    },
  }
  return { source, store }
}

function observerOf(manifest: ManifestV2): CapabilityAwareObserver {
  return {
    capabilities: () => ['list', 'read'],
    observe: async () => ({ status: 'ok', manifest, objects: [] }),
  }
}

async function makeEncryptedRuntime(
  dir: string,
  provider: FakeProvider,
  local: LocalSectionSource,
  observer?: CapabilityAwareObserver,
) {
  return await makeSyncV2Runtime({
    syncDir: dir,
    adapters: [],
    host: {} as HostContext,
    credentials: {
      resolve: async (ref) => (ref === ENC_REF ? { value: PASSWORD } : undefined),
    },
    readConfig: async () => ({ transport: 'git' }) as never,
    gitWorkdir: dir,
    providerFactory: () => provider,
    local,
    ...(observer === undefined ? {} : { observerFactory: () => observer }),
  })
}

test('T11 ok：加密通道的生产 runtime 路径在 manifest 写入前执行完整性门并正常提交', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-integrity-gate-ok-'))
  const provider = fakeProvider()
  try {
    const remoteManifest = manifestWith([{ path: 'settings/old.json', text: 'remote-old' }])
    await seedEncryptedRemote(provider, remoteManifest, { 'settings/old.json': 'remote-old' })

    const local = mutableLocal({ 'settings/old.json': 'remote-old', 'settings/new.json': 'local-new' })
    const runtime = await makeEncryptedRuntime(dir, provider, local.source)
    await runtime.enqueue({ sections: [SECTION], direction: 'push', trigger: 'manual' })
    const report = await runtime.runOnce()

    assert.equal(report.failed, 0, JSON.stringify({ report, tasks: await runtime.queue.list() }))
    assert.equal(report.succeeded, 1)

    // 门确实读取并校验了「本轮分区沿用」的远端对象（old.json 本轮未改动，除门之外没有理由读它）。
    assert.ok(provider.reads.includes('settings/old.json'), `门必须读取存量远端对象 :: events=${provider.events.join(',')}`)
    const gateReadAt = provider.events.indexOf('read:settings/old.json')
    const manifestWriteAt = provider.events.indexOf('write:manifest.json')
    assert.ok(gateReadAt >= 0 && manifestWriteAt > gateReadAt, '完整性校验必须发生在 manifest CAS 写入之前')

    const opened = await openRemoteManifest(provider)
    assert.ok(opened.manifest.objects['settings/old.json'] !== undefined)
    assert.ok(opened.manifest.objects['settings/new.json'] !== undefined)
    assert.equal(opened.manifest.generation, 2)
    const newRaw = provider.store.get('settings/new.json')
    assert.ok(newRaw !== undefined)
    const newBlob = detectSealedBlob(newRaw)
    assert.ok(newBlob !== undefined)
    assert.equal(dec(await cipherFor().open(newBlob)), 'local-new', '新对象密文必须可解回本机明文')

    const baseline = await runtime.baseline()
    assert.ok(baseline !== null, '提交成功后 baseline 必须推进')
    assert.ok(baseline.objects['settings/old.json'] !== undefined)
    assert.ok(baseline.objects['settings/new.json'] !== undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T11 拒绝：mismatch / missing / unsupported 均零 manifest 写入、远端清单不变、baseline 不推进', async () => {
  const cases: ReadonlyArray<{
    readonly verdict: 'mismatch' | 'missing' | 'unsupported'
    readonly expectedCode: string
  }> = [
    { verdict: 'mismatch', expectedCode: 'integrity-mismatch' },
    { verdict: 'missing', expectedCode: 'integrity-missing' },
    { verdict: 'unsupported', expectedCode: 'integrity-unverified' },
  ]

  for (const testCase of cases) {
    const dir = await mkdtemp(join(tmpdir(), `dsh-v2-integrity-gate-${testCase.verdict}-`))
    const provider = testCase.verdict === 'unsupported'
      ? fakeProvider(['list', 'write'])
      : fakeProvider()
    try {
      const remoteManifest = manifestWith([{ path: 'settings/old.json', text: 'remote-old' }])
      const seedFiles: Record<string, string> = testCase.verdict === 'missing'
        ? {}
        : { 'settings/old.json': 'remote-old' }
      const seededManifestBytes = await seedEncryptedRemote(provider, remoteManifest, seedFiles)
      if (testCase.verdict === 'mismatch') {
        // 远端对象换成「另一个合法密文」（同密钥、同路径 AAD、不同明文）⇒ 解密成功但摘要不符。
        const tampered = await cipherFor().seal(
          CHANNEL_PASSWORD_KEY_ID,
          enc('tampered-content'),
          'settings/old.json',
        )
        provider.store.set('settings/old.json', encodeSealedBlobBytes(tampered))
      }

      // 只放本地新对象：远端存量 old.json 本轮不被执行器改写/删除，门读到的就是夹具里的
      // 篡改/缺失现状（避免 push 的远端修复动作把被篡改对象先行覆盖掉）。
      const local = mutableLocal({ 'settings/new.json': 'local-new' })
      const runtime = await makeEncryptedRuntime(
        dir,
        provider,
        local.source,
        testCase.verdict === 'unsupported' ? observerOf(remoteManifest) : undefined,
      )
      await runtime.enqueue({ sections: [SECTION], direction: 'push', trigger: 'manual' })

      await assert.rejects(
        () => runtime.runOnce(),
        (error: unknown) => {
          assert.ok(
            error instanceof SyncV2IntegrityGateError,
            `${testCase.verdict} 必须由完整性门拒绝，实际 ${String(error)}`,
          )
          assert.equal(error.kind, 'integrity')
          assert.equal(error.retryable, false, '完整性失败不可重试（不重放同一输入）')
          assert.equal(error.code, testCase.expectedCode)
          assert.equal(error.message.includes(PASSWORD), false, '错误不得泄漏密码')
          assert.equal(error.message.includes('local-new'), false, '错误不得泄漏明文内容')
          return true
        },
        `${testCase.verdict}: 必须被完整性门拒绝`,
      )

      assert.equal(provider.writesOf('manifest.json'), 0, `${testCase.verdict} 拒绝时不得写远端 manifest`)
      assert.deepEqual(
        provider.store.get('manifest.json'),
        seededManifestBytes,
        `${testCase.verdict} 拒绝后远端 manifest 字节必须与执行前一致`,
      )
      assert.equal(await runtime.baseline(), null, `${testCase.verdict} 拒绝时 baseline 不得推进`)
      assert.deepEqual(
        provider.events.filter((event) => event.startsWith('write:')),
        ['write:settings/new.json'],
        '失败路径除本轮执行器已写的新对象外不得有任何额外写入（尤其无 manifest 写）',
      )
      if (testCase.verdict !== 'unsupported') {
        assert.ok(
          provider.reads.includes('settings/old.json'),
          `${testCase.verdict}：门必须实际读取过被校验的远端对象`,
        )
      }

      const tasks = await runtime.queue.list()
      assert.equal(tasks.length, 1)
      assert.equal(tasks[0]?.state, 'failed', `${testCase.verdict} 后任务必须落 failed 而非 succeeded`)
      assert.equal(tasks[0]?.error?.kind, 'integrity')
      assert.equal(tasks[0]?.error?.retryable, false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

test('T11 无密文对象：加密通道首次推送（远端无 manifest/存量对象）不误伤，正常提交', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-integrity-gate-bootstrap-'))
  const provider = fakeProvider()
  try {
    const local = mutableLocal({ 'settings/new.json': 'local-new' })
    const runtime = await makeEncryptedRuntime(dir, provider, local.source)
    await runtime.enqueue({ sections: [SECTION], direction: 'push', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 0, JSON.stringify({ report, tasks: await runtime.queue.list() }))
    assert.equal(report.succeeded, 1)

    const opened = await openRemoteManifest(provider)
    assert.ok(opened.manifest.objects['settings/new.json'] !== undefined)
    const baseline = await runtime.baseline()
    assert.ok(baseline !== null)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T11 明文通道：不触发完整性门（provider.checkIntegrity 零调用）且正常提交', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-integrity-gate-plaintext-'))
  const provider = fakeProvider()
  try {
    const local = mutableLocal({ 'settings/new.json': 'local-new' })
    const runtime = await makeSyncV2Runtime({
      syncDir: dir,
      adapters: [],
      host: {} as HostContext,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({ transport: 'git' }) as never,
      gitWorkdir: dir,
      providerFactory: () => provider,
      local: local.source,
    })
    await runtime.enqueue({ sections: [SECTION], direction: 'push', trigger: 'manual' })
    const report = await runtime.runOnce()
    assert.equal(report.failed, 0, JSON.stringify(report))
    assert.equal(report.succeeded, 1)
    assert.equal(provider.integrityCalls(), 0, '明文通道不得调用 provider.checkIntegrity')
    assert.ok(provider.store.get('manifest.json') !== undefined, '明文 push 正常写出远端 manifest')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

/* -------------------------------------------------- 真实裸 Git + 真实 GitProvider/加密栈 */

async function listRelFiles(root: string, prefix = ''): Promise<string[]> {
  const out: string[] = []
  const entries = await readdir(join(root, ...prefix.split('/').filter(Boolean)), { withFileTypes: true })
  for (const entry of entries) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) out.push(...(await listRelFiles(root, rel)))
    else if (entry.isFile()) out.push(rel)
  }
  return out.sort()
}

/** 真实文件系统本机分区源（与 decrypt-only.test.ts 的同口径最小实现）。 */
function createFsLocalSource(rootDir: string): { readonly source: LocalSectionSource } {
  const absOf = (rel: string): string => join(rootDir, ...rel.split('/'))
  const localChanged = (path: string): never => {
    throw new SyncTransportError(`local object changed during sync: ${path}`, {
      kind: 'protocol',
      retryable: false,
      code: 'local-changed-during-sync',
    })
  }
  const source: LocalSectionSource = {
    async scan(section: SectionId) {
      const files: Array<{ path: string; text: string }> = []
      for (const rel of await listRelFiles(rootDir)) {
        files.push({ path: rel, text: await readFile(absOf(rel), 'utf8') })
      }
      const manifest = manifestWith(files, 1, section)
      return {
        manifest: { ...manifest, groupId: 'local', providerId: 'local', deviceId: 'device-a' },
        async read(path: ObjectPath): Promise<Uint8Array> {
          return await readFile(absOf(path))
        },
      }
    },
    async writeObject(_section, path, body, expectedHash): Promise<void> {
      const current = await readFile(absOf(path)).catch(() => null)
      const actual = current === null ? null : hashBytes(current)
      if (actual !== expectedHash) localChanged(path)
      await mkdir(dirname(absOf(path)), { recursive: true })
      await writeFile(absOf(path), body)
    },
    async removeObject(_section, path, expectedHash): Promise<void> {
      const current = await readFile(absOf(path)).catch(() => null)
      if (current === null) return
      if (hashBytes(current) !== expectedHash) localChanged(path)
      await rm(absOf(path), { force: true })
    },
  }
  return { source }
}

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' }

test('T11 生产链路：真实裸 Git + 真实 GitProvider/加密栈连续两轮加密 push 均过门并提交成功', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-v2-integrity-gate-real-git-'))
  const bare = join(root, 'remote.git')
  execFileSync('git', ['init', '--bare', '-q', bare], { cwd: root, env: GIT_ENV })
  const localDir = join(root, 'local')
  await mkdir(join(localDir, 'settings'), { recursive: true })
  await writeFile(join(localDir, 'settings', 'a.json'), 'git-v1')
  const syncDir = join(root, 'sync')
  try {
    const runtime = await makeSyncV2Runtime({
      syncDir,
      adapters: [],
      host: {} as HostContext,
      credentials: {
        resolve: async (ref) => (ref === ENC_REF ? { value: PASSWORD } : undefined),
      },
      readConfig: async () =>
        ({ schemaVersion: 2, transport: 'git', git: { repoUrl: bare } }) as never,
      gitWorkdir: join(syncDir, 'v2', 'work'),
      local: createFsLocalSource(localDir).source,
      // 不注入 providerFactory / observerFactory：完整生产装配（GitProvider + 观测器 + 加密栈）。
    })

    await runtime.enqueue({ sections: [SECTION], direction: 'push', trigger: 'manual' })
    const first = await runtime.runOnce()
    assert.equal(first.failed, 0, JSON.stringify({ first, tasks: await runtime.queue.list() }))
    assert.equal(first.succeeded, 1)

    // 第二轮：远端已有密文清单与存量对象（上一轮提交），门在 Git batch CAS 前经固定 pin
    // 校验该存量对象；通过后才允许写入新清单。
    await writeFile(join(localDir, 'settings', 'a.json'), 'git-v2')
    await runtime.enqueue({ sections: [SECTION], direction: 'push', trigger: 'manual' })
    const second = await runtime.runOnce()
    assert.equal(
      second.failed,
      0,
      `第二轮必须校验存量远端对象并提交成功 :: ${JSON.stringify({ second, tasks: await runtime.queue.list() })}`,
    )
    assert.equal(second.succeeded, 1)

    const raw = execFileSync(
      'git',
      ['--git-dir', bare, 'show', `${GIT_V2_DEFAULT_BRANCH}:objects/manifest.json`],
      { cwd: root, env: GIT_ENV },
    ) as Buffer
    const blob = detectSealedBlob(raw)
    assert.ok(blob !== undefined, '真实 Git 远端清单必须是密文')
    const parsed = readManifestV2(await cipherFor().open(blob))
    assert.equal(parsed.kind, 'ok')
    if (parsed.kind === 'ok') {
      assert.equal(
        parsed.manifest.objects['settings/a.json']?.hash,
        hashBytes(enc('git-v2')),
        '第二轮提交的远端清单必须引用新内容摘要',
      )
    }
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})
