/**
 * B-12(b)：`PinnedRemoteCommitTreeSource` 行为测试。
 *
 * 源只认固定 pin 逻辑树视图：list 后逐 key 读取逻辑明文字节并 `hashBytes` 得 ContentHash；
 * missing/corrupt/读取失败映射 unavailable（不折成空树），且失败不缓存（下一次可恢复）；
 * 显式 pin 不调用 openRemotePin；未给 pin 时每次 readTree 取当前 pin 并在该视图内冻结。
 *
 * 除结构化替身外，以下测试用真实临时裸远端 + 真实 `GitProvider` + 真实 `composeProviderStack`
 * （明文 / chunking / 加密+分块）验证 B-12(b) 生产链路：逻辑明文域 hashBytes、pin 不变、
 * missing/corrupt/unavailable、宿主工厂与引擎缓存不固化 unavailable。
 */
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import type { ContentHash, ObjectPath, SyncProvider } from '../contracts.ts'
import type { ProviderReadPin } from '../repair-contracts.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { GitProvider, GIT_V2_DEFAULT_BRANCH } from '../providers/git-provider.ts'
import type { GitProviderOptions } from '../providers/git-provider.ts'
import { composeProviderStack } from '../security/provider-stack.ts'
import {
  CHANNEL_PASSWORD_KEY_ID,
  createPasswordSnapshotCipher,
} from '../security/encrypted-provider.ts'
import { resetWorkdirLockChainsForTest } from '../../../utils/workdir-lock.ts'
import { syncPasswordRef } from '../../sync-scope.ts'
import type { SyncConfig } from '../../sync-config.ts'
import { SyncTransportError } from '../../transport.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import { createSyncV2VersionCatalog } from './version-catalog.ts'
import {
  createHostPinnedRemoteCommitTreeSource,
  createPinnedRemoteCommitTreeSource,
} from './remote-commit-tree-source.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

interface ViewState {
  readonly objects: Record<string, Uint8Array>
  readonly listOverride?: ObjectListOutcome
  readonly readError?: unknown
  readonly openError?: unknown
}

function fakeViewSource(state: ViewState): {
  readonly provider: SyncProvider
  readonly raw: SyncProvider & {
    readonly defaultReadPin?: ProviderReadPin
    openRemotePin(): Promise<ProviderReadPin>
  }
  readonly calls: { opens: number; listCalls: number; reads: number; pinCalls: number; pins: Array<ProviderReadPin | undefined> }
  setState(next: ViewState): void
} {
  let current = state
  let currentPin: ProviderReadPin | undefined
  const calls = { opens: 0, listCalls: 0, reads: 0, pinCalls: 0, pins: [] as Array<ProviderReadPin | undefined> }
  const raw = {
    id: 'git-src',
    kind: 'git' as const,
    capabilities: new Set(['list', 'read'] as const),
    async connect() {},
    async test() {
      return { ok: true as const, message: 'ok', capabilities: new Set(['list', 'read'] as const) }
    },
    async list(_prefix: string) {
      return []
    },
    async read(_ref: { key: string }) {
      return new Uint8Array()
    },
    async write(key: string) {
      return { key }
    },
    async remove() {},
    async getVersion() {
      return undefined
    },
    async checkIntegrity() {
      return 'ok' as const
    },
    get defaultReadPin() {
      return currentPin
    },
    async openRemotePin(): Promise<ProviderReadPin> {
      calls.pinCalls += 1
      currentPin = { kind: 'git-commit', oid: 'b'.repeat(40) }
      return currentPin
    },
  }
  const provider = Object.assign(Object.create(raw) as SyncProvider, {
    async openRemoteCommitTreeView(pin?: ProviderReadPin) {
      calls.opens += 1
      calls.pins.push(pin)
      if (current.openError !== undefined) throw current.openError
      const frozenPin = pin ?? currentPin
      const objects = current.objects
      return {
        kind: 'pinned' as const,
        pin: frozenPin,
        async listDetailed(_prefix?: string): Promise<ObjectListOutcome> {
          calls.listCalls += 1
          if (current.listOverride !== undefined) return current.listOverride
          return { kind: 'ok', objects: Object.keys(objects).map((key) => ({ key })) }
        },
        async read(ref: { key: string } | string): Promise<Uint8Array> {
          calls.reads += 1
          if (current.readError !== undefined) throw current.readError
          const key = typeof ref === 'string' ? ref : ref.key
          const bytes = objects[key]
          if (bytes === undefined) {
            throw new SyncTransportError('missing', { kind: 'notfound', retryable: false })
          }
          return bytes
        },
      }
    },
  }) as SyncProvider
  return {
    provider,
    raw: raw as unknown as SyncProvider & {
      readonly defaultReadPin?: ProviderReadPin
      openRemotePin(): Promise<ProviderReadPin>
    },
    calls,
    setState(next: ViewState) {
      current = next
    },
  }
}

test('readTree：列出全部对象并按逻辑明文字节 hashBytes 得 ContentHash（排序稳定）', async () => {
  const a = enc('alpha')
  const b = enc('beta')
  const fake = fakeViewSource({ objects: { 'skills/z.md': b, 'skills/a.md': a } })
  const fixed: ProviderReadPin = { kind: 'git-commit', oid: 'c'.repeat(40) }
  const source = createPinnedRemoteCommitTreeSource({
    provider: fake.provider,
    rawProvider: fake.raw,
    pin: fixed,
  })
  const tree = await source.readTree()
  assert.equal(tree.kind, 'ok')
  if (tree.kind !== 'ok') return
  assert.deepEqual(tree.entries, [
    { path: 'skills/a.md' as ObjectPath, hash: hashBytes(a) as ContentHash },
    { path: 'skills/z.md' as ObjectPath, hash: hashBytes(b) as ContentHash },
  ])
  assert.equal(fake.calls.opens, 1)
  assert.equal(fake.calls.reads, 2)
  assert.equal(fake.calls.listCalls, 1)
  assert.equal(fake.calls.pinCalls, 0, '显式固定 pin 不调用 openRemotePin')
  assert.deepEqual(fake.calls.pins, [fixed], '视图使用给定固定 pin')
})

test('readTree：未给 pin 时取当前远端 pin；同一视图 list/read 共用该 pin，再次 readTree 才重新取', async () => {
  const fake = fakeViewSource({ objects: { 'settings/a.json': enc('A') } })
  const source = createPinnedRemoteCommitTreeSource({ provider: fake.provider, rawProvider: fake.raw })
  assert.equal((await source.readTree()).kind, 'ok')
  assert.equal((await source.readTree()).kind, 'ok')
  assert.equal(fake.calls.pinCalls, 2, '每次 readTree 取一次当前 pin')
  assert.equal(fake.calls.opens, 2, '每次 readTree 为一个冻结 pin 视图')
  assert.equal(fake.calls.pins.every((pin) => pin?.kind === 'git-commit'), true)
  assert.equal(fake.raw.defaultReadPin?.kind, 'git-commit')
})

test('missing / corrupt / read 失败：不得折成空树或 absent，一律 unavailable', async () => {
  const missing = fakeViewSource({
    objects: {},
    listOverride: { kind: 'missing' },
  })
  const missingSource = createPinnedRemoteCommitTreeSource({
    provider: missing.provider,
    rawProvider: missing.raw,
    pin: { kind: 'git-commit', oid: 'd'.repeat(40) },
  })
  assert.deepEqual(await missingSource.readTree(), { kind: 'missing' })

  const corrupt = fakeViewSource({
    objects: {},
    listOverride: { kind: 'corrupt', reason: 'truncated', detail: 'bad tree' },
  })
  const corruptTree = await createPinnedRemoteCommitTreeSource({
    provider: corrupt.provider,
    rawProvider: corrupt.raw,
    pin: { kind: 'git-commit', oid: 'd'.repeat(40) },
  }).readTree()
  assert.equal(corruptTree.kind, 'unavailable')
  if (corruptTree.kind === 'unavailable') assert.match(corruptTree.reason, /object-list-corrupt/)

  const readFail = fakeViewSource({ objects: { 'settings/a.json': enc('x') }, readError: new Error('read blew up') })
  const readTree = await createPinnedRemoteCommitTreeSource({
    provider: readFail.provider,
    rawProvider: readFail.raw,
    pin: { kind: 'git-commit', oid: 'd'.repeat(40) },
  }).readTree()
  assert.equal(readTree.kind, 'unavailable')

  // 没有固定 pin 视图钩子的 provider 明确 unavailable，不伪造 ok([])。
  const bare = fakeViewSource({ objects: {} })
  const plain = Object.assign(Object.create(bare.raw) as Record<string, unknown>, {})
  const noHook = await createPinnedRemoteCommitTreeSource({
    provider: plain as unknown as SyncProvider,
    rawProvider: bare.raw,
  }).readTree()
  assert.deepEqual(noHook, { kind: 'unavailable', reason: 'remote-commit-tree-view-unavailable' })
})

test('unavailable 不缓存：首次打开失败，后续重试可恢复；版本目录清缓存后可重新取证', async () => {
  const bytes = enc('recovered')
  const fake = fakeViewSource({
    objects: { 'skills/r.md': bytes },
    openError: new SyncTransportError('pin missing', {
      kind: 'config',
      retryable: false,
      code: 'remote-pin-unavailable',
    }),
  })
  const source = createPinnedRemoteCommitTreeSource({
    provider: fake.provider,
    rawProvider: fake.raw,
    pin: { kind: 'git-commit', oid: 'e'.repeat(40) },
  })
  const first = await source.readTree()
  assert.deepEqual(first, { kind: 'unavailable', reason: 'remote-pin-unavailable' })

  fake.setState({ objects: { 'skills/r.md': bytes } })
  const second = await source.readTree()
  assert.equal(second.kind, 'ok', '失败结果不得被源缓存')

  const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-remote-source-'))
  try {
    const catalog = createSyncV2VersionCatalog({ syncDir: dir, remoteCommitTree: source })
    const hash = hashBytes(bytes)
    const proven = await catalog.resolve('skills/r.md' as ObjectPath, hash)
    assert.equal(proven.kind, 'proven')
    if (proven.kind === 'proven') {
      assert.deepEqual(proven.evidence, [
        { kind: 'remote-commit-tree', sourceId: 'remote-commit-tree', sectionId: 'skills' },
      ])
    }
    // 让源再次不可用：目录缓存被 engine 清掉后应重新得到 undetermined（不固化旧结论）。
    fake.setState({
      objects: {},
      openError: new SyncTransportError('pin missing', {
        kind: 'config',
        retryable: false,
        code: 'remote-pin-unavailable',
      }),
    })
    catalog.clearCache()
    const nowUnavailable = await catalog.resolve('skills/r.md' as ObjectPath, hash)
    assert.equal(nowUnavailable.kind, 'undetermined', '清缓存后重新取证：远端源不可用不得沿用旧 proven')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('host 工厂：未配置通道 → unavailable（不猜通道、不伪造空树）', async () => {
  const source = createHostPinnedRemoteCommitTreeSource({
    syncDir: '/tmp/dsh-v2-unconfigured',
    credentials: { resolve: async () => undefined },
    readConfig: async () => null,
  })
  assert.deepEqual(await source.readTree(), { kind: 'unavailable', reason: 'channel-unconfigured' })
})

/* ------------------------------------------------------------------ */
/* B-12(b) 真实 stack（临时裸远端 + 真实 GitProvider + composeProviderStack） */
/* ------------------------------------------------------------------ */

// CI 运行器无全局 git 身份：所有 plumbing 子进程显式带测试身份（含 commit-tree）。
const GIT_TEST_ENV = {
  ...process.env,
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
}

function gitAsync(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024,
        env: GIT_TEST_ENV,
      },
      (err, stdout, stderr) => {
        if (err !== null) {
          reject(new Error(`git ${args.join(' ')} failed: ${String(stderr)}`))
          return
        }
        resolve(String(stdout))
      },
    )
  })
}

function gitStdout(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }).trim()
}

function gitBuffer(args: string[], cwd: string): Buffer {
  return execFileSync('git', args, {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }) as Buffer
}

function gitInput(args: string[], cwd: string, input: Buffer): string {
  return execFileSync('git', args, {
    cwd,
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    env: GIT_TEST_ENV,
  }).trim()
}

async function makeRealEnv(prefix: string): Promise<{ root: string; bare: string; workdir: string }> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  const bare = join(root, 'remote.git')
  const workdir = join(root, 'sync', 'v2', 'work')
  await gitAsync(['init', '--bare', '-q', bare], root)
  return { root, bare, workdir }
}

async function seedRemote(
  bare: string,
  branch: string,
  files: Record<string, string | Buffer>,
): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dsh-v2-b12b-seed-'))
  try {
    await gitAsync(['init', '-q', '-b', branch], seed)
    await gitAsync(['config', 'user.email', 't@t'], seed)
    await gitAsync(['config', 'user.name', 't'], seed)
    for (const [rel, body] of Object.entries(files)) {
      const abs = join(seed, ...rel.split('/'))
      await mkdir(dirname(abs), { recursive: true })
      await writeFile(abs, body)
    }
    await gitAsync(['add', '-A'], seed)
    await gitAsync(['commit', '-q', '-m', 'seed'], seed)
    await gitAsync(['push', '-q', bare, `HEAD:refs/heads/${branch}`], seed)
    return gitStdout(['rev-parse', 'HEAD'], seed)
  } finally {
    await rm(seed, { recursive: true, force: true })
  }
}

function realProvider(
  workdir: string,
  bare: string,
  extra: Partial<GitProviderOptions> = {},
): GitProvider {
  return new GitProvider({
    workdir,
    repoUrl: bare,
    branch: GIT_V2_DEFAULT_BRANCH,
    isolatedBranch: true,
    ...extra,
  })
}

function pathHash(path: string, bytes: Uint8Array): { path: ObjectPath; hash: ContentHash } {
  return { path: path as ObjectPath, hash: hashBytes(bytes) }
}

function physicalTree(bare: string, branch: string): string[] {
  return gitStdout(['--git-dir', bare, 'ls-tree', '-r', '--name-only', branch], tmpdir())
    .split('\n')
    .filter(Boolean)
    .sort()
}

function commitCount(bare: string, branch: string): string {
  return gitStdout(['--git-dir', bare, 'rev-list', '--count', branch], tmpdir())
}

function markerPayload(length: number, marker: string): Uint8Array {
  const head = enc(`{"note":"${marker}","pad":`)
  const out = new Uint8Array(length)
  out.set(head.subarray(0, Math.min(head.length, length)), 0)
  for (let i = head.length; i < length; i += 1) out[i] = (i * 13 + 7) & 0xff
  return out
}

function makeCorruptObjectsCommit(bare: string, branch: string): string {
  // objects/evil 是 symlink(120000)：固定 pin 视图必须判 corrupt，源映射 unavailable。
  const evilBlob = gitInput(['--git-dir', bare, 'hash-object', '-w', '--stdin'], tmpdir(), Buffer.from('target'))
  const inner = gitInput(
    ['--git-dir', bare, 'mktree', '-z'],
    tmpdir(),
    Buffer.concat([Buffer.from(`120000 blob ${evilBlob}\t`, 'ascii'), Buffer.from('evil\0')]),
  )
  const outer = gitInput(
    ['--git-dir', bare, 'mktree', '-z'],
    tmpdir(),
    Buffer.concat([Buffer.from(`040000 tree ${inner}\tobjects\0`, 'ascii')]),
  )
  const commit = gitInput(
    ['--git-dir', bare, 'commit-tree', outer, '-m', 'corrupt objects root'],
    tmpdir(),
    Buffer.alloc(0),
  )
  gitStdout(['--git-dir', bare, 'update-ref', `refs/heads/${branch}`, commit], tmpdir())
  return commit
}

test('B-12(b) 真实明文 stack：逐对象逻辑明文字节 hashBytes → {path,ContentHash}；显式 pin 视图不随远端推进变化', async () => {
  const { root, bare, workdir } = await makeRealEnv('dsh-v2-b12b-plain-')
  try {
    await seedRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' })
    const raw = realProvider(workdir, bare, { id: 'git:b12b-plain' })
    await raw.connect()
    const stack = composeProviderStack(raw, { chunking: true })
    const a = enc('alpha-bytes')
    const b = enc('beta-bytes')
    await stack.provider.write('skills/a.md', a)
    await stack.provider.write('skills/b.md', b)
    const pin = await raw.openRemotePin()
    const pinBefore = raw.defaultReadPin
    const commitsBefore = commitCount(bare, GIT_V2_DEFAULT_BRANCH)
    const source = createPinnedRemoteCommitTreeSource({
      provider: stack.provider,
      rawProvider: raw,
      pin,
    })

    const tree = await source.readTree()
    assert.equal(tree.kind, 'ok')
    if (tree.kind !== 'ok') return
    assert.deepEqual(tree.entries, [
      pathHash('manifest.json', enc('{"v":1}')),
      pathHash('skills/a.md', a),
      pathHash('skills/b.md', b),
    ])
    assert.equal(commitCount(bare, GIT_V2_DEFAULT_BRANCH), commitsBefore, '读树不得写远端')
    assert.deepEqual(raw.defaultReadPin, pinBefore, '显式 pin 视图读取不得移动 defaultPin')

    // 远端继续推进并移动 defaultPin：固定 pin 的源仍读旧快照。
    await stack.provider.write('skills/later.md', enc('later-bytes'))
    const newerPin = await raw.openRemotePin()
    assert.notDeepEqual(newerPin, pin)
    const again = await source.readTree()
    assert.equal(again.kind, 'ok')
    if (again.kind !== 'ok') return
    assert.deepEqual(again.entries, tree.entries, '固定 pin 的树不随后续提交变化')
    assert.equal(physicalTree(bare, GIT_V2_DEFAULT_BRANCH).includes('objects/skills/later.md'), true)
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})

test('B-12(b) 真实分块 stack：逻辑清单不含 chunks/*，大对象 hash 等于明文原字节 hash，defaultPin/远端不变', async () => {
  const { root, bare, workdir } = await makeRealEnv('dsh-v2-b12b-chunk-')
  try {
    await seedRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' })
    const raw = realProvider(workdir, bare, { id: 'git:b12b-chunk' })
    await raw.connect()
    const stack = composeProviderStack(raw, { chunking: { chunkSizeBytes: 64 } })
    const big = markerPayload(300, 'chunk-plaintext')
    const small = enc('{"small":true}')
    await stack.provider.write('skills/big.md', big)
    await stack.provider.write('skills/small.md', small)
    assert.equal(
      physicalTree(bare, GIT_V2_DEFAULT_BRANCH).some((p) => p.startsWith('objects/chunks/')),
      true,
      '夹具必须真的产生物理 chunks/*',
    )
    const pin = await raw.openRemotePin()
    const pinBefore = raw.defaultReadPin
    const commitsBefore = commitCount(bare, GIT_V2_DEFAULT_BRANCH)
    const source = createPinnedRemoteCommitTreeSource({
      provider: stack.provider,
      rawProvider: raw,
      pin,
    })
    const tree = await source.readTree()
    assert.equal(tree.kind, 'ok')
    if (tree.kind !== 'ok') return
    assert.deepEqual(tree.entries, [
      pathHash('manifest.json', enc('{"v":1}')),
      pathHash('skills/big.md', big),
      pathHash('skills/small.md', small),
    ])
    assert.equal(tree.entries.some((e) => e.path.includes('chunks/')), false)
    assert.deepEqual(raw.defaultReadPin, pinBefore)
    assert.equal(commitCount(bare, GIT_V2_DEFAULT_BRANCH), commitsBefore)
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})

test('B-12(b) 真实加密+分块 stack：远端无明文泄露，源按逻辑明文 hashBytes 得 ContentHash', async () => {
  const { root, bare, workdir } = await makeRealEnv('dsh-v2-b12b-enc-')
  try {
    const raw = realProvider(workdir, bare, { id: 'git:b12b-enc' })
    await raw.connect()
    const cipher = createPasswordSnapshotCipher('b12b-enc-pass', 'git:b12b-enc')
    const stack = composeProviderStack(raw, {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    })
    const manifest = enc('{"v":1}')
    const marker = 'b12b-plaintext-marker'
    const big = markerPayload(320, marker)
    const small = enc(JSON.stringify({ marker }))
    await stack.provider.write('manifest.json', manifest)
    await stack.provider.write('skills/big.md', big)
    await stack.provider.write('skills/small.md', small)

    const treePaths = physicalTree(bare, GIT_V2_DEFAULT_BRANCH)
    assert.equal(treePaths.some((p) => p.startsWith('objects/chunks/')), true)
    for (const p of treePaths) {
      const blob = gitBuffer(
        ['--git-dir', bare, 'cat-file', 'blob', `${GIT_V2_DEFAULT_BRANCH}:${p}`],
        tmpdir(),
      )
      assert.equal(blob.includes(Buffer.from(marker)), false, `远端物理对象不得泄露明文：${p}`)
    }

    const pin = await raw.openRemotePin()
    const pinBefore = raw.defaultReadPin
    const commitsBefore = commitCount(bare, GIT_V2_DEFAULT_BRANCH)
    const source = createPinnedRemoteCommitTreeSource({
      provider: stack.provider,
      rawProvider: raw,
      pin,
    })
    const tree = await source.readTree()
    assert.equal(tree.kind, 'ok')
    if (tree.kind !== 'ok') return
    assert.deepEqual(tree.entries, [
      pathHash('manifest.json', manifest),
      pathHash('skills/big.md', big),
      pathHash('skills/small.md', small),
    ])
    assert.deepEqual(raw.defaultReadPin, pinBefore)
    assert.equal(commitCount(bare, GIT_V2_DEFAULT_BRANCH), commitsBefore)
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})

test('B-12(b) 真实 stack：missing / corrupt / 不可用 pin 分别映射 missing / unavailable，不折成空树', async () => {
  const missingEnv = await makeRealEnv('dsh-v2-b12b-missing-')
  try {
    await seedRemote(missingEnv.bare, GIT_V2_DEFAULT_BRANCH, { 'README.md': 'no objects root' })
    const raw = realProvider(missingEnv.workdir, missingEnv.bare, { id: 'git:b12b-missing' })
    await raw.connect()
    const stack = composeProviderStack(raw, { chunking: true })
    const pin = raw.defaultReadPin
    assert.ok(pin !== undefined)
    const source = createPinnedRemoteCommitTreeSource({ provider: stack.provider, rawProvider: raw, pin })
    assert.deepEqual(await source.readTree(), { kind: 'missing' })
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(missingEnv.root, { recursive: true, force: true })
  }

  const corruptEnv = await makeRealEnv('dsh-v2-b12b-corrupt-')
  try {
    makeCorruptObjectsCommit(corruptEnv.bare, GIT_V2_DEFAULT_BRANCH)
    const raw = realProvider(corruptEnv.workdir, corruptEnv.bare, { id: 'git:b12b-corrupt' })
    await raw.connect()
    const cipher = createPasswordSnapshotCipher('b12b-corrupt-pass', 'git:b12b-corrupt')
    const stack = composeProviderStack(raw, {
      encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
      chunking: { chunkSizeBytes: 64 },
    })
    const pin = raw.defaultReadPin
    assert.ok(pin !== undefined)
    const tree = await createPinnedRemoteCommitTreeSource({
      provider: stack.provider,
      rawProvider: raw,
      pin,
    }).readTree()
    assert.equal(tree.kind, 'unavailable')
    if (tree.kind === 'unavailable') assert.match(tree.reason, /object-list-corrupt/)
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(corruptEnv.root, { recursive: true, force: true })
  }

  const unavailableEnv = await makeRealEnv('dsh-v2-b12b-unavail-')
  try {
    await seedRemote(unavailableEnv.bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' })
    const raw = realProvider(unavailableEnv.workdir, unavailableEnv.bare, { id: 'git:b12b-unavail' })
    await raw.connect()
    const stack = composeProviderStack(raw, { chunking: true })
    // 句柄格式合法但本地对象库没有该提交：明确 unavailable，不伪造空树。
    const bogusPin: ProviderReadPin = { kind: 'git-commit', oid: 'f'.repeat(40) }
    const tree = await createPinnedRemoteCommitTreeSource({
      provider: stack.provider,
      rawProvider: raw,
      pin: bogusPin,
    }).readTree()
    assert.equal(tree.kind, 'unavailable')
    if (tree.kind === 'unavailable') assert.equal(tree.reason, 'remote-pin-unavailable')
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(unavailableEnv.root, { recursive: true, force: true })
  }
})

test('B-12(b) 真实 stack：unavailable 不被源或引擎目录缓存固化，恢复后重新取证为 proven', async () => {
  const { root, bare, workdir } = await makeRealEnv('dsh-v2-b12b-cache-')
  const syncDir = await mkdtemp(join(tmpdir(), 'dsh-v2-b12b-catalog-'))
  try {
    await seedRemote(bare, GIT_V2_DEFAULT_BRANCH, { 'objects/manifest.json': '{"v":1}' })
    const raw = realProvider(workdir, bare, { id: 'git:b12b-cache' })
    await raw.connect()
    const stack = composeProviderStack(raw, { chunking: true })
    const bytes = enc('recover-me')
    await stack.provider.write('skills/recover.md', bytes)

    let failNextPin = true
    const rawProxy = new Proxy(raw as unknown as Record<PropertyKey, unknown>, {
      get(target, prop) {
        if (prop === 'openRemotePin') {
          return async (): Promise<ProviderReadPin> => {
            if (failNextPin) {
              failNextPin = false
              throw new SyncTransportError('pin unavailable', {
                kind: 'config',
                retryable: false,
                code: 'remote-pin-unavailable',
              })
            }
            return await raw.openRemotePin()
          }
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(raw) : value
      },
    }) as unknown as SyncProvider

    const source = createPinnedRemoteCommitTreeSource({
      provider: stack.provider,
      rawProvider: rawProxy,
    })
    const first = await source.readTree()
    assert.deepEqual(first, { kind: 'unavailable', reason: 'remote-pin-unavailable' })
    const second = await source.readTree()
    assert.equal(second.kind, 'ok', '源不缓存 unavailable，下一次读取可恢复')
    if (second.kind === 'ok') {
      assert.deepEqual(second.entries, [
        pathHash('manifest.json', enc('{"v":1}')),
        pathHash('skills/recover.md', bytes),
      ])
    }

    // 引擎每次解析前会 clearCache（assemble/host-restore）：目录不得把一次 unavailable 固化成永久结论。
    failNextPin = true
    const catalog = createSyncV2VersionCatalog({ syncDir, remoteCommitTree: source })
    const hash = hashBytes(bytes)
    const unavailable = await catalog.resolve('skills/recover.md' as ObjectPath, hash)
    assert.equal(unavailable.kind, 'undetermined')
    catalog.clearCache()
    const proven = await catalog.resolve('skills/recover.md' as ObjectPath, hash)
    assert.equal(proven.kind, 'proven')
    if (proven.kind === 'proven') {
      assert.deepEqual(proven.evidence, [
        { kind: 'remote-commit-tree', sourceId: 'remote-commit-tree', sectionId: 'skills' },
      ])
    }
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(syncDir, { recursive: true, force: true })
    await rm(root, { recursive: true, force: true })
  }
})

test('B-12(b) 宿主工厂真实栈：未配置→unavailable 不固化；明文与加密+分块通道均按逻辑明文 hashBytes 列出远端对象', async () => {
  // 1) 明文 git 通道：配置补齐后同一宿主源恢复可用（不缓存 channel-unconfigured）。
  const plainEnv = await makeRealEnv('dsh-v2-b12b-host-plain-')
  try {
    await seedRemote(plainEnv.bare, GIT_V2_DEFAULT_BRANCH, {
      'objects/manifest.json': '{"v":1}',
      'objects/skills/host.md': 'host-plain',
    })
    const hostRoot = await mkdtemp(join(tmpdir(), 'dsh-v2-b12b-hostroot-'))
    try {
      const hostWorkdir = join(hostRoot, 'sync', 'v2', 'work')
      let config: SyncConfig | null = null
      const source = createHostPinnedRemoteCommitTreeSource({
        syncDir: join(hostRoot, 'sync'),
        credentials: { resolve: async () => undefined },
        gitWorkdir: hostWorkdir,
        readConfig: async () => config,
      })
      assert.deepEqual(await source.readTree(), { kind: 'unavailable', reason: 'channel-unconfigured' })
      config = { schemaVersion: 2, transport: 'git', git: { repoUrl: plainEnv.bare } }
      const tree = await source.readTree()
      assert.equal(tree.kind, 'ok')
      if (tree.kind !== 'ok') return
      assert.deepEqual(tree.entries, [
        pathHash('manifest.json', enc('{"v":1}')),
        pathHash('skills/host.md', enc('host-plain')),
      ])
    } finally {
      await rm(hostRoot, { recursive: true, force: true })
    }
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(plainEnv.root, { recursive: true, force: true })
  }

  // 2) 加密+分块 git 通道：宿主工厂用凭据槽位密码装配与运行时同层序栈并逐对象 hashBytes。
  const encEnv = await makeRealEnv('dsh-v2-b12b-host-enc-')
  try {
    const hostRoot = await mkdtemp(join(tmpdir(), 'dsh-v2-b12b-hostenc-'))
    try {
      const hostWorkdir = join(hostRoot, 'sync', 'v2', 'work')
      const password = 'b12b-host-enc-pass'
      const writerWorkdir = join(encEnv.root, 'writer', 'sync', 'v2', 'work')
      // 分块密钥域按 provider id 派生：writer 用宿主 provider 的 id 写出同域块。
      const writer = realProvider(writerWorkdir, encEnv.bare, { id: `git:${hostWorkdir}` })
      await writer.connect()
      const cipher = createPasswordSnapshotCipher(password, 'git:web', CHANNEL_PASSWORD_KEY_ID)
      const writerStack = composeProviderStack(writer, {
        encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
        chunking: { chunkSizeBytes: 64 },
      })
      const manifest = enc('{"v":1}')
      const big = markerPayload(300, 'host-enc-marker')
      const small = enc('{"small":true}')
      await writerStack.provider.write('manifest.json', manifest)
      await writerStack.provider.write('skills/big.md', big)
      await writerStack.provider.write('skills/small.md', small)
      assert.equal(
        physicalTree(encEnv.bare, GIT_V2_DEFAULT_BRANCH).some((p) => p.startsWith('objects/chunks/')),
        true,
      )
      const config: SyncConfig = {
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl: encEnv.bare },
      }
      const encRef = syncPasswordRef('ENCRYPT', 'git')
      const source = createHostPinnedRemoteCommitTreeSource({
        syncDir: join(hostRoot, 'sync'),
        credentials: {
          resolve: async (ref: string) => (ref === encRef ? { value: password } : undefined),
        },
        gitWorkdir: hostWorkdir,
        readConfig: async () => config,
      })
      const tree = await source.readTree()
      assert.equal(tree.kind, 'ok')
      if (tree.kind !== 'ok') return
      assert.deepEqual(tree.entries, [
        pathHash('manifest.json', manifest),
        pathHash('skills/big.md', big),
        pathHash('skills/small.md', small),
      ])
    } finally {
      await rm(hostRoot, { recursive: true, force: true })
    }
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(encEnv.root, { recursive: true, force: true })
  }
})

test('M2：宿主工厂对加密远端联合远端密文事实与本地凭据：无凭据 unavailable（不按明文栈读密文）、decrypt-only/补齐凭据后正常解密出明文 hash', async () => {
  const { root, bare } = await makeRealEnv('dsh-v2-b12b-m2-')
  try {
    const hostRoot = await mkdtemp(join(tmpdir(), 'dsh-v2-b12b-m2host-'))
    try {
      const hostWorkdir = join(hostRoot, 'sync', 'v2', 'work')
      const password = 'm2-host-enc-pass'
      const writerWorkdir = join(root, 'writer', 'sync', 'v2', 'work')
      const writer = realProvider(writerWorkdir, bare, { id: `git:${hostWorkdir}` })
      await writer.connect()
      const cipher = createPasswordSnapshotCipher(password, 'git:web', CHANNEL_PASSWORD_KEY_ID)
      const writerStack = composeProviderStack(writer, {
        encryption: { cipher, keyId: CHANNEL_PASSWORD_KEY_ID },
        chunking: { chunkSizeBytes: 64 },
      })
      const manifest = enc('{"v":1}')
      const big = markerPayload(300, 'm2-host-marker')
      const small = enc('{"small":true}')
      await writerStack.provider.write('manifest.json', manifest)
      await writerStack.provider.write('skills/big.md', big)
      await writerStack.provider.write('skills/small.md', small)
      assert.equal(
        physicalTree(bare, GIT_V2_DEFAULT_BRANCH).some((p) => p.startsWith('objects/chunks/')),
        true,
      )

      const config: SyncConfig = {
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl: bare },
      }
      const encryptRef = syncPasswordRef('ENCRYPT', 'git')
      const decryptRef = syncPasswordRef('DECRYPT', 'git')

      let storedPassword: string | undefined
      let decryptOnly = false
      const credentials = {
        resolve: async (ref: string) => {
          if (storedPassword === undefined) return undefined
          if (ref === decryptRef) return { value: storedPassword }
          if (ref === encryptRef && !decryptOnly) return { value: storedPassword }
          return undefined
        },
      }
      const source = createHostPinnedRemoteCommitTreeSource({
        syncDir: join(hostRoot, 'sync'),
        credentials,
        gitWorkdir: hostWorkdir,
        readConfig: async () => config,
      })

      // 1) 远端为密文且本地无凭据：绝不能按明文栈返回 ok（把密文字节 hashBytes 当逻辑对象）。
      const blocked = await source.readTree()
      assert.equal(blocked.kind, 'unavailable', '远端密文 + 无凭据必须 unavailable，不得返回 ok')
      if (blocked.kind === 'unavailable') {
        assert.match(blocked.reason, /credential-missing|remote-ciphertext-without-password/)
      }

      // 2) 凭据补齐后同一源恢复（失败不缓存）：正常解密并按逻辑明文 hashBytes。
      storedPassword = password
      const recovered = await source.readTree()
      assert.equal(recovered.kind, 'ok')
      if (recovered.kind === 'ok') {
        assert.deepEqual(recovered.entries, [
          pathHash('manifest.json', manifest),
          pathHash('skills/big.md', big),
          pathHash('skills/small.md', small),
        ])
      }

      // 3) decrypt-only（仅 DECRYPT 槽位有密码）：只读证据源只需解密能力，必须正常返回逻辑明文 hash。
      decryptOnly = true
      const decryptOnlyTree = await source.readTree()
      assert.equal(decryptOnlyTree.kind, 'ok', 'decrypt-only 凭据应能解密远端密文并返回逻辑对象')
      if (decryptOnlyTree.kind === 'ok') {
        assert.deepEqual(decryptOnlyTree.entries, [
          pathHash('manifest.json', manifest),
          pathHash('skills/big.md', big),
          pathHash('skills/small.md', small),
        ])
      }
    } finally {
      await rm(hostRoot, { recursive: true, force: true })
    }
  } finally {
    resetWorkdirLockChainsForTest()
    await rm(root, { recursive: true, force: true })
  }
})
