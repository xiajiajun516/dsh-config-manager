/**
 * B-12(b)：`PinnedRemoteCommitTreeSource` 行为测试。
 *
 * 源只认固定 pin 逻辑树视图：list 后逐 key 读取逻辑明文字节并 `hashBytes` 得 ContentHash；
 * missing/corrupt/读取失败映射 unavailable（不折成空树），且失败不缓存（下一次可恢复）；
 * 显式 pin 不调用 openRemotePin；未给 pin 时每次 readTree 取当前 pin 并在该视图内冻结。
 *
 * 说明：B-12(a) 的真实 `composeProviderStack` 钩子转发尚未合入本工作树基线；这里用结构等价
 * 的带钩子 provider 验证源逻辑，真实 stack（明文/chunking/加密+分块）联调随 B-12(a) 合入补跑。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { ContentHash, ObjectPath, SyncProvider } from '../contracts.ts'
import type { ProviderReadPin } from '../repair-contracts.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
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
