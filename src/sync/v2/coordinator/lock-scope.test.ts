/**
 * T4A · SyncV2LockScope 测试矩阵：
 * - 同链嵌套复用（不二次 acquire / release）；
 * - 并发另一 async 链必须真取锁（用假端口计数，绝不借执行上下文复用）；
 * - stateGuard 在非持有链取锁失败/抛出，在持有链复用；
 * - bindSyncV2LockContext 让路由门内调用的深层锁复用同一 token。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { EnvironmentLockUnavailableError } from '../../../utils/env-lock.ts'
import type { MutationLockPort, MutationLockToken } from '../../../utils/env-lock.ts'
import { bindSyncV2LockContext, createSyncV2LockScope } from './lock-scope.ts'
import { makeHostRestoreVersion } from '../engine/host-restore.ts'

function fakePort(options: { readonly busy?: boolean } = {}) {
  let active: MutationLockToken | null = null
  let seq = 0
  let acquireCount = 0
  let releaseCount = 0
  const ops: string[] = []
  const tokens = new Set<MutationLockToken>()
  const port: MutationLockPort & { readonly isHolding: boolean } = {
    get isHolding() {
      return active !== null
    },
    async acquire(input) {
      acquireCount += 1
      if (options.busy === true || active !== null) return { state: 'LOCKED', token: null }
      seq += 1
      const token: MutationLockToken = {
        tokenId: `tok-${seq}`,
        managerId: 'fake-manager',
        instanceId: 'fake-instance',
        acquiredAt: Date.now(),
      }
      active = token
      tokens.add(token)
      ops.push(input.op)
      return { state: 'ACQUIRED', token }
    },
    async release(token) {
      releaseCount += 1
      tokens.delete(token)
      if (active === token) active = null
    },
    validate(value): value is MutationLockToken {
      return tokens.has(value as MutationLockToken) && active === value
    },
  }
  return {
    port,
    ops,
    acquires: () => acquireCount,
    releases: () => releaseCount,
  }
}

test('T4A lock-scope：同链嵌套 runExclusive / stateGuard 复用同一 token，不二次 acquire', async () => {
  const fake = fakePort()
  const scope = createSyncV2LockScope(fake.port)
  let innerToken: MutationLockToken | null = null
  let outerToken: MutationLockToken | null = null
  const result = await scope.runExclusive('outer', async (ctx) => {
    outerToken = ctx.token
    assert.equal(fake.port.isHolding, true)
    const fromNested = await scope.runExclusive('inner', async (nested) => {
      innerToken = nested.token
      return nested.token === ctx.token ? 'same-chain' : 'different-token'
    })
    const fromGuard = await scope.stateGuard('guard', async () => 'guarded')
    return { fromNested, fromGuard }
  })
  assert.deepEqual(result, { fromNested: 'same-chain', fromGuard: 'guarded' })
  assert.equal(innerToken, outerToken, '内层收到与外层同一个 token')
  assert.equal(fake.acquires(), 1, '同链嵌套只 acquire 一次')
  assert.equal(fake.releases(), 1, '只释放外层一次')
  assert.deepEqual(fake.ops, ['outer'])
  assert.equal(fake.port.isHolding, false)
})

test('T4A lock-scope：并发另一 async 链必须真取锁（isHolding=true 也不得绕过）', async () => {
  const fake = fakePort()
  const scope = createSyncV2LockScope(fake.port)
  let entered: (() => void) | undefined
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  let leave: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    leave = resolve
  })
  const holder = scope.runExclusive('holder', async () => {
    entered?.()
    await gate
  })
  await started
  assert.equal(fake.port.isHolding, true)

  await assert.rejects(
    () => scope.runExclusive('another-request', async () => 42),
    EnvironmentLockUnavailableError,
    '另一调用链不得复用当前链的持有事实，必须真取锁并按忙失败',
  )
  assert.equal(fake.acquires(), 2, '另一 async 链必须实际调用 acquire')
  await assert.rejects(
    () => scope.stateGuard('another-request-guard', async () => 42),
    EnvironmentLockUnavailableError,
    'stateGuard 在非持有链同样必须取锁失败',
  )
  assert.equal(fake.acquires(), 3)
  assert.deepEqual(fake.ops, ['holder'])

  leave?.()
  await holder
  assert.equal(fake.releases(), 1)
})

test('T4A lock-scope：stateGuard 在无持有链时真取 GLOBAL 并释放', async () => {
  const fake = fakePort()
  const scope = createSyncV2LockScope(fake.port)
  assert.equal(await scope.stateGuard('state-write', async () => 7), 7)
  assert.equal(fake.acquires(), 1)
  assert.equal(fake.releases(), 1)
  assert.deepEqual(fake.ops, ['state-write'])
})

test('T4A lock-scope：bindSyncV2LockContext 绑定路由门上下文后，深层锁复用同一 token', async () => {
  const fake = fakePort()
  const scope = createSyncV2LockScope(fake.port)
  const acquired = await fake.port.acquire({ op: 'route-with-mutation-gate' })
  assert.equal(acquired.state, 'ACQUIRED')
  const token = acquired.token
  assert.ok(token !== null)

  const value = await bindSyncV2LockContext(scope, { token }, async () =>
    await scope.runExclusive('inner-operation', async (ctx) => {
      assert.equal(ctx.token, token)
      return await scope.stateGuard('inner-state-write', async () => 'ok')
    }),
  )
  assert.equal(value, 'ok')
  assert.equal(fake.acquires(), 1, '绑定上下文后 runExclusive/stateGuard 不再 acquire')
  assert.deepEqual(fake.ops, ['route-with-mutation-gate'])
  await fake.port.release(token)
  assert.equal(fake.releases(), 1)
})

test('T4A host-restore.withMutationGate：无 lockScope 显式 fail-closed；注入 scope 真取 GLOBAL', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-host-restore-gate-'))
  try {
    const fsPort = {
      readFile: async () => new Uint8Array(),
      writeFile: async () => undefined,
      remove: async () => undefined,
      exists: async () => false,
    }
    const bare = makeHostRestoreVersion({ fs: fsPort, homeDir: dir, profile: 'web', syncDir: dir })
    await assert.rejects(
      () => bare.withMutationGate('sync-v2-restore-version', async () => 1),
      (error: unknown) => error instanceof EnvironmentLockUnavailableError,
      '无 scope 不得直通执行（必须显式 fail-closed）',
    )

    const fake = fakePort()
    const scope = createSyncV2LockScope(fake.port)
    const restore = makeHostRestoreVersion({ fs: fsPort, homeDir: dir, profile: 'web', syncDir: dir, lockScope: scope })
    assert.equal(await restore.withMutationGate('sync-v2-restore-version', async () => 42), 42)
    assert.equal(fake.acquires(), 1)
    assert.equal(fake.releases(), 1)
    assert.deepEqual(fake.ops, ['sync-v2-restore-version'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
