/**
 * `rebuildWorkdirChecked` 的纯函数用例（SYNC-BUSY-03 下沉后的守卫）。
 *
 * 这里**不**起 git 进程：transport 是注入的假对象，锁文件用一个不存在的路径
 * （`readWorkdirLockHolder` 读不到 → null，文案退化成「未知」而不是抛错）。
 * 真持锁那一段仍在 `tests/sync/workdir-rebuild-busy.test.ts`，两处分工明确：
 * 那边证明「busy 的 facts 长什么样」，这里证明「拿到 busy facts 之后必须抛」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'

import {
  rebuildWorkdirChecked,
  type WorkdirRebuildMode,
  type WorkdirRebuildTransport,
} from '../../src/sync/workdir/rebuild-guard.ts'
import { GitTransportError, type GitWorkDirFacts } from '../../src/sync/git/git-transport.ts'

/** 一份「什么都没读到」的 facts 底座（busy 时 all-null 是刻意的，见 GitWorkDirFacts 注释）。 */
function factsOf(over: Partial<GitWorkDirFacts> = {}): GitWorkDirFacts {
  return {
    path: path.join(os.tmpdir(), 'no-such-workdir-for-guard-test'),
    exists: false,
    origin: null,
    pushUrl: null,
    match: false,
    ahead: null,
    dirty: null,
    remoteSnapshots: null,
    commits: null,
    ...over,
  }
}

const BUSY = {
  pid: 4242,
  profile: 'web',
  op: 'push',
  startedAtMs: Date.now() - 3_000,
  waitedMs: 1_500,
} as const

/** 假 translator：只记录被请求的 key 与参数，不拼真实文案。 */
function fakeT(): { t: (key: string, params?: Record<string, string>) => string; calls: Array<[string, unknown]> } {
  const calls: Array<[string, unknown]> = []
  return {
    calls,
    t: (key, params) => {
      calls.push([key, params])
      return `${key}:${JSON.stringify(params ?? {})}`
    },
  }
}

function fakeTransport(shown: GitWorkDirFacts | Error): { transport: WorkdirRebuildTransport; modes: WorkdirRebuildMode[] } {
  const modes: WorkdirRebuildMode[] = []
  return {
    modes,
    transport: {
      rebuildWorkDir: async (mode) => {
        modes.push(mode)
        if (shown instanceof Error) throw shown
      },
      inspectWorkDir: async () => {
        if (shown instanceof Error) throw new Error('unreachable')
        return shown
      },
    },
  }
}

test('SYNC-BUSY-03-01 自检撞锁 → 抛可判别的 workdir-busy，而不是回一份假成功的 facts', async () => {
  const { transport, modes } = fakeTransport(factsOf({ busy: { ...BUSY } }))
  const { t, calls } = fakeT()

  await assert.rejects(
    () => rebuildWorkdirChecked(transport, 'relink', t as never),
    (err: unknown) => {
      assert.ok(err instanceof GitTransportError, '必须是 GitTransportError（路由与客户端已按它处理）')
      assert.equal(err.code, 'workdir-busy')
      assert.equal(err.kind, 'conflict')
      assert.equal(err.retryable, true)
      return true
    },
  )

  assert.deepEqual(modes, ['relink'], '重建本身必须先执行过（失败的是收尾自检，不是重建）')
  assert.equal(calls.length, 1, '文案只拼一次')
  assert.equal(calls[0]?.[0], 'sync.git.workdirBusy')
})

test('SYNC-BUSY-03-02 非 busy → 原样返回 facts，不抛、不改写', async () => {
  const real = factsOf({ exists: true, match: true, ahead: 0, dirty: false, commits: [] })
  const { transport } = fakeTransport(real)
  const { t } = fakeT()

  const got = await rebuildWorkdirChecked(transport, 'reclone', t as never)
  assert.equal(got, real, '必须是同一个对象引用（不做无谓拷贝）')
  assert.equal(got.busy, undefined)
})

test('SYNC-BUSY-03-03 重建本身失败 → 原错误原样上抛，不许被包装成 busy', async () => {
  const boom = new Error('rebuild failed: disk full')
  const { transport } = fakeTransport(boom)
  const { t } = fakeT()

  await assert.rejects(
    () => rebuildWorkdirChecked(transport, 'adopt', t as never),
    (err: unknown) => {
      assert.equal(err, boom, '重建失败是另一回事，不能被说成「被占用」')
      return true
    },
  )
})
