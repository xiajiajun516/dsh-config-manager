/**
 * T6 / S-11 / §3.8 / ADR-007：观测错误保留结构化分类。
 *
 * 覆盖：
 * 1. 401 → auth、403 → permission，且不被折成 corrupt/unparsable，retryable 恒 false；
 * 2. 可重试 network/timeout/server 的 retryable 属性不变；
 * 3. 协议类（T9 内部码）保持 protocol + 不可重试，绝不误归可重试 network / auth；
 * 4. missing / corrupt / 不可判定三态区分；
 * 5. 端到端：观测 401/403 时任务失败保留 auth/permission 分类、下游状态与远端零变化。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
import {
  OBSERVATION_PROTOCOL_CODES,
  SyncObservationError,
  SyncTransportError,
  toObservationError,
} from '../../transport.ts'
import { observeRemote } from '../providers/observe.ts'
import type { ObserveSource } from '../providers/observe.ts'
import type { ObjectListOutcome } from '../providers/listing.ts'
import { classifyError } from '../coordinator/errors.ts'
import { hashBytes } from '../core/handlers/conflict.ts'
import type { LocalSectionSource } from './executor.ts'
import { makeSyncV2Runtime } from './runtime.ts'

const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

function listErrorSource(error: unknown): ObserveSource {
  return {
    id: 'fake:list-error',
    async listDetailed(): Promise<ObjectListOutcome> {
      throw error
    },
    async read(): Promise<Uint8Array> {
      return new Uint8Array()
    },
  }
}

function manifestErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  assert.equal(/corrupt|unparsable/i.test(message), false, `错误文案不得显示 corrupt/unparsable：${message}`)
  return message
}

test('S-11：401/403 分类为 auth/permission，而非 corrupt/unparsable', async () => {
  const unauthorized = new SyncTransportError('upstream 401 token=sk-secret-401', {
    kind: 'auth',
    retryable: false,
    status: 401,
    code: 'auth-token-rejected',
  })
  await assert.rejects(
    () => observeRemote({ source: listErrorSource(unauthorized), capabilities: ['list', 'read'] }),
    (error: unknown) => {
      assert.ok(error instanceof SyncObservationError)
      assert.equal(error.observation.kind, 'auth')
      assert.equal(error.observation.code, 'auth-token-rejected')
      assert.equal(error.observation.retryable, false)
      assert.equal(error.kind, 'auth')
      assert.equal(error.status, 401)
      const message = manifestErrorMessage(error)
      assert.equal(message.includes('sk-secret-401'), false, '错误不得携带底层 message/token')
      return true
    },
  )

  const forbidden = new SyncTransportError('upstream 403 policy', {
    kind: 'auth',
    retryable: false,
    status: 403,
  })
  await assert.rejects(
    () => observeRemote({ source: listErrorSource(forbidden), capabilities: ['list', 'read'] }),
    (error: unknown) => {
      assert.ok(error instanceof SyncObservationError)
      assert.equal(error.observation.kind, 'permission')
      assert.equal(error.observation.code, 'http-403')
      assert.equal(error.observation.retryable, false)
      assert.equal(error.kind, 'permission')
      assert.equal(error.status, 403)
      manifestErrorMessage(error)
      // 最终经编排层错误分类：403 仍落 auth 类（不可重试），不是 permanent/unknown。
      assert.equal(classifyError(error).class, 'auth')
      assert.equal(classifyError(error).retryable, false)
      return true
    },
  )

  // 没有 HTTP status 时也能从 kind/message 区分 permission 与 auth。
  const textForbidden = new SyncTransportError('forbidden: permission denied', {
    kind: 'auth',
    retryable: false,
  })
  assert.equal(toObservationError(textForbidden).kind, 'permission')
  const textAuth = new SyncTransportError('invalid credentials', { kind: 'auth', retryable: false })
  assert.equal(toObservationError(textAuth).kind, 'auth')
})

test('S-11：可重试 network/timeout/server 错误保持 retryable=true 原样上抛', async () => {
  for (const kind of ['network', 'timeout', 'server'] as const) {
    const retryable = new SyncTransportError(`upstream ${kind}`, {
      kind,
      retryable: true,
      ...(kind === 'server' ? { status: 503 } : {}),
    })
    await assert.rejects(
      () => observeRemote({ source: listErrorSource(retryable), capabilities: ['list', 'read'] }),
      (error: unknown) => {
        assert.ok(error instanceof SyncTransportError)
        assert.equal(error.kind, kind)
        assert.equal(error.retryable, true, `${kind} 的重试属性必须保持`)
        return true
      },
    )
    const observation = toObservationError(retryable)
    assert.equal(observation.retryable, true)
  }
})

test('ADR-007：协议类错误码保持 protocol + 不可重试，绝不误归 network/auth/corrupt', async () => {
  assert.deepEqual(OBSERVATION_PROTOCOL_CODES, [
    'xml-entity-invalid',
    'base64-invalid',
    'webdav-path-rejected',
    'chunk-pointer-invalid',
  ])
  for (const code of OBSERVATION_PROTOCOL_CODES) {
    const protocolError = new SyncTransportError(`bad payload ${code}`, {
      kind: 'protocol',
      retryable: false,
      code,
    })
    assert.deepEqual(toObservationError(protocolError), { kind: 'protocol', code, retryable: false })
    await assert.rejects(
      () => observeRemote({ source: listErrorSource(protocolError), capabilities: ['list', 'read'] }),
      (error: unknown) => {
        assert.ok(error instanceof SyncObservationError)
        assert.equal(error.observation.kind, 'protocol')
        assert.equal(error.observation.code, code)
        assert.equal(error.observation.retryable, false)
        assert.equal(error.kind, 'protocol')
        assert.equal(error.retryable, false)
        assert.equal(error.message.includes('corrupt'), false)
        assert.equal(error.message.includes('unparsable'), false)
        return true
      },
    )
    // 即使底层误标成可重试 network，协议码也必须压回 protocol + 不可重试。
    const mislabeled = new SyncTransportError(`bad payload ${code}`, {
      kind: 'network',
      retryable: true,
      code,
    })
    await assert.rejects(
      () => observeRemote({ source: listErrorSource(mislabeled), capabilities: ['list', 'read'] }),
      (error: unknown) => {
        assert.ok(error instanceof SyncObservationError)
        assert.equal(error.observation.kind, 'protocol')
        assert.equal(error.observation.retryable, false)
        return true
      },
    )
  }
  // config / notfound 分类不丢。
  const configError = new SyncTransportError('channel misconfigured', { kind: 'config', retryable: false })
  await assert.rejects(
    () => observeRemote({ source: listErrorSource(configError), capabilities: ['list', 'read'] }),
    (error: unknown) => {
      assert.ok(error instanceof SyncObservationError)
      assert.equal(error.observation.kind, 'config')
      assert.equal(error.retryable, false)
      return true
    },
  )
})

test('§3.8：missing / corrupt / 不可判定三类事实彼此区分', async () => {
  // 清单 read 抛 notfound → missing（不是 corrupt）。
  const missing = await observeRemote({
    source: {
      id: 'fake:missing',
      async listDetailed(): Promise<ObjectListOutcome> {
        return { kind: 'missing' }
      },
      async read(): Promise<Uint8Array> {
        throw new SyncTransportError('manifest not found', { kind: 'notfound', retryable: false })
      },
    },
    capabilities: ['list', 'read'],
  })
  assert.equal(missing.status, 'missing')
  assert.equal(missing.reason, 'not-found')

  // 索引损坏 → corrupt/unparsable（不是 missing）。
  const corrupt = await observeRemote({
    source: {
      id: 'fake:list-corrupt',
      async listDetailed(): Promise<ObjectListOutcome> {
        return { kind: 'corrupt', reason: 'bad-xml', detail: 'truncated' }
      },
      async read(): Promise<Uint8Array> {
        return enc('{}')
      },
    },
    capabilities: ['list', 'read'],
  })
  assert.equal(corrupt.status, 'corrupt')
  assert.equal(corrupt.reason, 'unparsable')

  // 清单在读但解析不出 → corrupt/unparsable；auth 错误仍抛而非三态。
  const unparsable = await observeRemote({
    source: {
      id: 'fake:bad-manifest',
      async listDetailed(): Promise<ObjectListOutcome> {
        return { kind: 'ok', objects: [] }
      },
      async read(): Promise<Uint8Array> {
        return enc('{not-json')
      },
    },
    capabilities: ['list', 'read'],
  })
  assert.equal(unparsable.status, 'corrupt')
  assert.equal(unparsable.reason, 'unparsable')
})

interface FakeProvider extends SyncProvider {
  readonly writes: () => number
  listDetailed(prefix: string): Promise<ObjectListOutcome>
}

function failingProvider(error: unknown): FakeProvider {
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
      throw error
    },
    async list(): Promise<RemoteObjectRef[]> {
      throw error
    },
    async read(): Promise<Uint8Array> {
      throw error
    },
    async write(key: string): Promise<RemoteObjectRef> {
      writes += 1
      return { key }
    },
    async remove(): Promise<void> {
      return
    },
    async getVersion(): Promise<string | undefined> {
      return undefined
    },
    async checkIntegrity(): Promise<'ok'> {
      return 'ok'
    },
  }
}

function localSource(): LocalSectionSource {
  const body = enc('{"a":1}')
  const entry: ObjectEntry = { path: 'settings/a.json', hash: hashBytes(body), size: body.byteLength, kind: 'file' }
  const manifest: ManifestV2 = {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'local',
    providerId: 'local',
    deviceId: 'device-a',
    createdAt: '2026-12-16T00:00:00.000Z',
    generation: 1,
    parentGeneration: null,
    objects: { [entry.path]: entry },
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: ['list', 'read'],
  }
  return {
    async scan() {
      return {
        manifest,
        async read(path: ObjectPath): Promise<Uint8Array> {
          if (path !== entry.path) throw new Error(`unexpected path ${path}`)
          return body
        },
      }
    },
  }
}

test('S-11 端到端：观测 401/403 时任务保留 auth/permission 分类，下游状态与远端零变化', async () => {
  for (const variant of [
    { status: 401, expectedKind: 'auth', secret: 'sk-live-401-secret' },
    { status: 403, expectedKind: 'permission', secret: 'sk-live-403-secret' },
  ] as const) {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-v2-obs-error-'))
    const provider = failingProvider(
      new SyncTransportError(`upstream rejected ${variant.secret}`, {
        kind: 'auth',
        retryable: false,
        status: variant.status,
      }),
    )
    try {
      const runtime = await makeSyncV2Runtime({
        syncDir: dir,
        adapters: [],
        host: {} as HostContext,
        credentials: { resolve: async () => undefined },
        readConfig: async () => ({ transport: 'git' }) as never,
        gitWorkdir: dir,
        providerFactory: () => provider,
        local: localSource(),
      })
      await runtime.enqueue({ sections: ['settings'], direction: 'push' })
      const report = await runtime.runOnce()
      assert.equal(report.succeeded, 0)
      assert.equal(report.failed, 1)
      assert.equal(provider.writes(), 0, '观测鉴权失败不得触发任何远端写入')
      const tasks = await runtime.queue.list()
      assert.equal(tasks[0]?.state, 'failed')
      const taskError = tasks[0]?.error
      assert.ok(taskError !== undefined)
      assert.equal(taskError.kind, variant.expectedKind, '任务错误必须保留 auth/permission 分类')
      assert.equal(taskError.retryable, false, '鉴权/权限失败不可重试')
      assert.equal(/corrupt|unparsable/i.test(taskError.message), false, '错误不得显示为 corrupt/unparsable')
      assert.equal(taskError.message.includes(variant.secret), false, '任务错误不得泄露底层 message/token')
      // 下游状态：没有任务被错误地标成功，队列 JSON 里只有失败态。
      assert.ok(tasks.every((task) => task.state === 'failed' || task.state === 'queued'))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
})
