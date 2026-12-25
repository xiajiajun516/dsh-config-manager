import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import { createInMemoryGitHub, memReadBlob } from '../../../../tests/helpers/in-memory-git.ts'
const memGit = createInMemoryGitHub()
const defaultGitExec = memGit.exec
const readBlob = memReadBlob(memGit)
import type { ContentHash, ManifestV2 } from '../contracts.ts'
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts'
import { writeManifestV2 } from '../model/manifest.ts'
import { GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts'
import {
  CHANNEL_PASSWORD_KEY_ID,
  createPasswordSnapshotCipher,
  encodeSealedBlobBytes,
} from '../security/encrypted-provider.ts'
import {
  isRemoteV2VersionId,
  listArchiveV2Timeline,
  listGitV2Timeline,
  parseArchiveVersionId,
  parseGitVersionId,
  readArchiveV2VersionObjects,
  readGitV2ObjectBytes,
  readGitV2VersionObjects,
  SYNC_V2_ARCHIVE_VERSION_PREFIX,
  SYNC_V2_GIT_VERSION_PREFIX,
  SYNC_V2_HISTORY_MANIFESTS_PREFIX,
} from './remote-timeline.ts'
import type { SyncProvider } from '../contracts.ts'
import { observeRemote } from '../providers/observe.ts'

async function runGit(cwd: string, args: string[]): Promise<string> {
  const res = await defaultGitExec('git', args, {
    cwd,
    timeoutMs: 30_000,
    env: { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' },
  })
  assert.equal(res.code, 0, `git ${args.join(' ')} failed: ${res.stderr}`)
  return res.stdout.trim()
}

function sha256(content: string | Uint8Array): ContentHash {
  const bytes = typeof content === 'string' ? Buffer.from(content, 'utf8') : content
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function makeManifest(input: {
  generation: number
  createdAt: string
  files: Record<string, string>
  encrypted?: boolean
  deviceName?: string
}): ManifestV2 {
  const objects: ManifestV2['objects'] = {}
  for (const [rel, body] of Object.entries(input.files)) {
    const bytes = Buffer.from(body, 'utf8')
    objects[rel] = {
      path: rel,
      hash: sha256(bytes),
      size: bytes.byteLength,
      kind: 'file',
    }
  }
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation: input.generation,
    parentGeneration: input.generation > 1 ? input.generation - 1 : null,
    createdAt: input.createdAt,
    deviceId: 'dev-alpha',
    ...(input.deviceName === undefined ? {} : { deviceName: input.deviceName }),
    providerId: 'git:test',
    objects,
    tombstones: {},
    sections: {
      settings: {
        hash: sha256(`sec-${String(input.generation)}`),
        objectCount: Object.keys(objects).length,
        encrypted: input.encrypted === true,
      },
    } as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read', 'write'],
  }
}

async function initV2Workdir(t: test.TestContext): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dshcm-v2-timeline-'))
  t.after(async () => { await fs.rm(root, { recursive: true, force: true }) })
  const workDir = path.join(root, 'v2', 'work')
  await fs.mkdir(workDir, { recursive: true })
  await runGit(workDir, ['init'])
  await runGit(workDir, ['checkout', '--orphan', GIT_V2_DEFAULT_BRANCH])
  return workDir
}

async function commitV2Objects(workDir: string, files: Record<string, Uint8Array | string>, msg: string): Promise<string> {
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(workDir, 'objects', ...rel.split('/'))
    await fs.mkdir(path.dirname(abs), { recursive: true })
    await fs.writeFile(abs, typeof body === 'string' ? Buffer.from(body, 'utf8') : body)
  }
  await runGit(workDir, ['add', '-A'])
  await runGit(workDir, ['-c', 'user.name=Test', '-c', 'user.email=test@dsh.local', 'commit', '-m', msg])
  return await runGit(workDir, ['rev-parse', 'HEAD'])
}

test('parseGitVersionId 严格校验 40 位 hex SHA 并拦截路径逃逸', () => {
  const validSha = 'a'.repeat(40)
  assert.equal(isRemoteV2VersionId(`${SYNC_V2_GIT_VERSION_PREFIX}${validSha}`), true)
  assert.equal(parseGitVersionId(`${SYNC_V2_GIT_VERSION_PREFIX}${validSha}`), validSha)
  assert.equal(parseGitVersionId(`${SYNC_V2_GIT_VERSION_PREFIX}../etc/passwd`), null)
  assert.equal(parseGitVersionId(`${SYNC_V2_GIT_VERSION_PREFIX}HEAD`), null)
  assert.equal(parseGitVersionId('sync-12345'), null)
})

test('Git v2 明文多版本时间线：列出多代版本、读取旧版对象清单、精确恢复已被覆盖的旧对象字节', async (t) => {
  const workDir = await initV2Workdir(t)

  const v1Body = '{"theme":"light","v":1}'
  const m1 = makeManifest({
    generation: 1,
    createdAt: '2026-12-10T10:00:00.000Z',
    deviceName: 'Workstation-Alpha',
    files: { 'settings.json': v1Body },
  })
  const sha1 = await commitV2Objects(workDir, {
    'manifest.json': writeManifestV2(m1),
    'settings.json': v1Body,
  }, 'sync gen 1')

  const v2Body = '{"theme":"dark","v":2}'
  const m2 = makeManifest({
    generation: 2,
    createdAt: '2026-12-11T10:00:00.000Z',
    files: { 'settings.json': v2Body },
  })
  const sha2 = await commitV2Objects(workDir, {
    'manifest.json': writeManifestV2(m2),
    'settings.json': v2Body,
  }, 'sync gen 2')

  const versions = await listGitV2Timeline({ workDir, fetchRemote: false, exec: memGit.exec, readBlob })
  assert.equal(versions.length, 2)
  assert.equal(versions[0]?.id, `${SYNC_V2_GIT_VERSION_PREFIX}${sha2}`)
  assert.equal(versions[0]?.generation, 2)
  assert.equal(versions[1]?.id, `${SYNC_V2_GIT_VERSION_PREFIX}${sha1}`)
  assert.equal(versions[1]?.generation, 1)
  assert.equal(versions[1]?.source, 'git-v2')
  assert.equal(versions[1]?.deviceName, 'Workstation-Alpha')
  assert.equal(versions[0]?.deviceName, 'dev-alpha', '旧清单无 deviceName 时回退 deviceId（由宿主层再映射显示名）')

  // 读取旧版本对象清单
  const objRes = await readGitV2VersionObjects({
    workDir,
    snapshotId: `${SYNC_V2_GIT_VERSION_PREFIX}${sha1}`,
    fetchRemote: false,
    exec: memGit.exec,
    readBlob,
  })
  assert.equal(objRes.kind, 'ok')
  if (objRes.kind === 'ok') {
    assert.equal(objRes.data.objects.length, 1)
    assert.equal(objRes.data.objects[0]?.path, 'settings.json')
    assert.equal(objRes.data.objects[0]?.hash, sha256(v1Body))
  }

  // HEAD 已覆盖为 v2Body，但从历史仍能精确取回 v1Body
  const restored = await readGitV2ObjectBytes({
    workDir,
    objectPath: 'settings.json',
    expectedHash: sha256(v1Body),
    fetchRemote: false,
    exec: memGit.exec,
    readBlob,
  })
  assert.notEqual(restored, null)
  assert.equal(Buffer.from(restored!).toString('utf8'), v1Body)
})

test('Git v2 加密多版本时间线：无密码诚实报 locked，有密码正确解开清单与旧版对象', async (t) => {
  const workDir = await initV2Workdir(t)
  const cipher = createPasswordSnapshotCipher('secret-pass-42', 'channel:git')

  const plainBody = '# old skill\n'
  const manifest = makeManifest({
    generation: 3,
    createdAt: '2026-12-12T08:00:00.000Z',
    files: { 'skills/demo/SKILL.md': plainBody },
    encrypted: true,
  })
  const sealedManifest = encodeSealedBlobBytes(await cipher.seal(CHANNEL_PASSWORD_KEY_ID, writeManifestV2(manifest)))
  const sealedObj = encodeSealedBlobBytes(await cipher.seal(CHANNEL_PASSWORD_KEY_ID, Buffer.from(plainBody, 'utf8')))
  const sha = await commitV2Objects(workDir, {
    'manifest.json': sealedManifest,
    'skills/demo/SKILL.md': sealedObj,
  }, 'encrypted gen 3')

  // 无密码：列表仍保留条目并标记 encrypted:true；读对象返回 snapshot-encrypted-locked
  const lockedList = await listGitV2Timeline({ workDir, fetchRemote: false, cipher: null, exec: memGit.exec, readBlob })
  assert.equal(lockedList.length, 1)
  assert.equal(lockedList[0]?.encrypted, true)
  const lockedObjects = await readGitV2VersionObjects({
    workDir,
    snapshotId: `${SYNC_V2_GIT_VERSION_PREFIX}${sha}`,
    cipher: null,
    exec: memGit.exec,
    readBlob,
  })
  assert.equal(lockedObjects.kind, 'error')
  if (lockedObjects.kind === 'error') assert.equal(lockedObjects.code, 'snapshot-encrypted-locked')

  // 有密码：完整解出清单与历史对象明文
  const unlockedList = await listGitV2Timeline({ workDir, fetchRemote: false, cipher, exec: memGit.exec, readBlob })
  assert.equal(unlockedList.length, 1)
  assert.equal(unlockedList[0]?.generation, 3)
  assert.equal(unlockedList[0]?.encrypted, true)

  const unlockedBytes = await readGitV2ObjectBytes({
    workDir,
    objectPath: 'skills/demo/SKILL.md',
    expectedHash: sha256(plainBody),
    cipher,
    exec: memGit.exec,
    readBlob,
  })
  assert.notEqual(unlockedBytes, null)
  assert.equal(Buffer.from(unlockedBytes!).toString('utf8'), plainBody)
})

test('S3/WebDAV 归档时间线：校验 v2hist ID、列出明文/加密多代版本、且 observeRemote 排除 history/manifests/', async () => {
  const file1 = 'v2-000000001-20261210T100000Z-1111aaaa.json'
  const file2 = 'v2-000000002-20261211T100000Z-2222bbbb.json'
  assert.equal(parseArchiveVersionId(`${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file1}`), file1)
  assert.equal(parseArchiveVersionId(`${SYNC_V2_ARCHIVE_VERSION_PREFIX}../escape.json`), null)
  assert.equal(isRemoteV2VersionId(`${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file1}`), true)

  const cipher = createPasswordSnapshotCipher('archive-pass-99', 'channel:s3')
  const m1 = makeManifest({
    generation: 1,
    createdAt: '2026-12-10T10:00:00.000Z',
    files: { 'settings.json': '{"v":1}' },
  })
  const m2 = makeManifest({
    generation: 2,
    createdAt: '2026-12-11T10:00:00.000Z',
    files: { 'settings.json': '{"v":2}' },
    encrypted: true,
  })
  const store = new Map<string, Uint8Array>([
    ['manifest.json', writeManifestV2(m1)],
    ['settings.json', Buffer.from('{"v":1}', 'utf8')],
    [`${SYNC_V2_HISTORY_MANIFESTS_PREFIX}${file1}`, writeManifestV2(m1)],
    [`${SYNC_V2_HISTORY_MANIFESTS_PREFIX}${file2}`, encodeSealedBlobBytes(await cipher.seal(CHANNEL_PASSWORD_KEY_ID, writeManifestV2(m2)))],
  ])
  const fakeProvider: SyncProvider = {
    id: 's3:test',
    kind: 's3',
    capabilities: new Set(['list', 'read', 'write', 'delete']),
    connect: async () => undefined,
    test: async () => ({ ok: true, message: 'ok', capabilities: new Set(['list', 'read']) }),
    list: async (prefix) => [...store.keys()]
      .filter((k) => k.startsWith(prefix))
      .map((key) => ({ key, size: store.get(key)?.byteLength ?? 0 })),
    read: async (ref) => {
      const hit = store.get(ref.key)
      if (hit === undefined) throw new Error('notfound')
      return hit
    },
    write: async (key, body) => {
      store.set(key, body)
      return { key, size: body.byteLength }
    },
    remove: async (key) => { store.delete(key) },
    getVersion: async () => undefined,
    checkIntegrity: async () => 'unsupported',
  }

  // ① observeRemote 必须忽略 history/manifests/*，只剩 settings.json
  const obs = await observeRemote({
    source: {
      id: 's3:test',
      listDetailed: async (prefix) => ({ kind: 'ok', objects: await fakeProvider.list(prefix) }),
      read: (ref) => fakeProvider.read(ref),
    },
    capabilities: ['list', 'read'],
  })
  assert.equal(obs.status, 'ok')
  if (obs.status === 'ok') {
    assert.deepEqual((obs.objects ?? []).map((o) => o.key), ['settings.json'])
  }

  // ② 无密码列归档时间线：gen 2 标记 encrypted:true，读其对象报 locked
  const locked = await listArchiveV2Timeline({ provider: fakeProvider, cipher: null })
  assert.equal(locked.length, 2)
  assert.equal(locked[0]?.id, `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file2}`)
  assert.equal(locked[0]?.encrypted, true)
  assert.equal(locked[0]?.generation, 2)
  const lockedObj = await readArchiveV2VersionObjects({
    provider: fakeProvider,
    snapshotId: `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file2}`,
    cipher: null,
  })
  assert.equal(lockedObj.kind, 'error')
  if (lockedObj.kind === 'error') assert.equal(lockedObj.code, 'snapshot-encrypted-locked')

  // ③ 有密码列归档时间线并读取 gen 2 对象清单
  const unlocked = await listArchiveV2Timeline({ provider: fakeProvider, cipher })
  assert.equal(unlocked.length, 2)
  assert.equal(unlocked[0]?.sectionCount, 1)
  assert.equal(unlocked[0]?.source, 'archive-v2')
  const unlockedObj = await readArchiveV2VersionObjects({
    provider: fakeProvider,
    snapshotId: `${SYNC_V2_ARCHIVE_VERSION_PREFIX}${file2}`,
    cipher,
  })
  assert.equal(unlockedObj.kind, 'ok')
  if (unlockedObj.kind === 'ok') {
    assert.equal(unlockedObj.data.objects[0]?.path, 'settings.json')
    assert.equal(unlockedObj.data.objects[0]?.hash, sha256('{"v":2}'))
  }
})
