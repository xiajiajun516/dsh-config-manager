/**
 * Sync 2.0 引擎端口**接线**守卫（WS-H 端口 × 宿主路由表）。
 *
 * 为什么需要它：`src/routes/sync-v2.ts` 的 7 条端点在 `RoutesEnv.syncV2Engine` 缺省时
 * 一律回 `{available:false, reason:'engine-not-implemented'}`（501）。WS-G 把路由、WS-H 把
 * 端口分别做完了，但**两者之间那一行接线**过去只写在 `src/index.ts` 的闭包里，没有任何
 * 测试能证明它真的连上 —— 端口写得再好，没接进 `makeRouteEnv()` 就是 7 条端点恒 501。
 *
 * 这里钉三件事：
 * 1. `createSyncV2Engine()` 的产物**通过**路由侧的形状检查（`PORT_METHODS` 十个方法全在）；
 * 2. 有真源的那部分（`queue` → `listTasks`）给的是真数据，不是异常、不是空壳；
 * 3. 没有真源的那部分（`diff`/`devices`/…）**如实报 `capability-missing`**，绝不返回
 *    空数组冒充「没有差异 / 没有设备」—— 后者会让界面把「不知道」显示成「确知为空」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createSyncV2Engine } from '../src/sync/v2/engine/port.ts'
import { PersistentTaskQueue } from '../src/sync/v2/state/task-queue.ts'
import { resolveSyncV2Engine } from '../src/routes/sync-v2.ts'
import type { SyncV2RouteEnv } from '../src/routes/sync-v2.ts'

/**
 * 最小 `SyncV2RouteEnv`：本文件只验证「端口能不能解出来」，锁与目录不参与解析。
 * `syncV2Engine` 不在 `SyncV2RouteEnv` 的声明成员里（本构建恒为未接线），
 * 所以用断言把测试用的临时引擎塞进去 —— 这正是 `resolveSyncV2Engine` 读取的形态。
 */
function routeEnvWith(engine: unknown): SyncV2RouteEnv {
  const base: SyncV2RouteEnv = {
    syncDir: '/tmp/sync-v2-fixture',
    withMutationGate: ((_op: string, handler: unknown) => handler) as unknown as SyncV2RouteEnv['withMutationGate'],
  }
  return { ...base, syncV2Engine: engine } as SyncV2RouteEnv
}


async function withEngine<T>(run: (engine: ReturnType<typeof createSyncV2Engine>) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-v2-wiring-'))
  try {
    const engine = createSyncV2Engine({ queue: new PersistentTaskQueue({ dir }) })
    return await run(engine)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('engine 实例通过路由侧形状检查（十个方法缺一个就整组端点 501）', async () => {
  await withEngine(async (engine) => {
    const resolved = resolveSyncV2Engine(routeEnvWith(engine))
    assert.notEqual(resolved, undefined, 'createSyncV2Engine 的产物必须满足 PORT_METHODS 全部方法')
    assert.equal(resolved, engine, '形状检查必须原样交出同一实例，不得包装成新对象')
  })
})

test('缺省（未接线）时 resolveSyncV2Engine 返回 undefined：端点回 engine-not-implemented', async () => {
  assert.equal(resolveSyncV2Engine(routeEnvWith(undefined)), undefined)
  assert.equal(resolveSyncV2Engine(routeEnvWith({})), undefined, '形状不符一律当未接线')
})

test('queue 有真源：空队列给真空列表，不是 capability-missing', async () => {
  await withEngine(async (engine) => {
    const tasks = await engine.listTasks()
    assert.deepEqual(tasks, [], '空队列的正确回答是空列表；端口不得把它当成「源缺失」')
  })
})

test('diff 无真源时 previewDiff 报 capability-missing，绝不返回空差异', async () => {
  await withEngine(async (engine) => {
    await assert.rejects(
      () => engine.previewDiff(null),
      (error: unknown) => {
        assert.equal((error as { code?: unknown }).code, 'capability-missing')
        return true
      },
      '缺 diff 源必须显式报缺；返回 [] 会把「不知道差异」渲染成「没有差异」',
    )
  })
})

test('devices 无真源时 listDevices 报 capability-missing，绝不返回空设备表', async () => {
  await withEngine(async (engine) => {
    await assert.rejects(
      () => engine.listDevices(),
      (error: unknown) => {
        assert.equal((error as { code?: unknown }).code, 'capability-missing')
        return true
      },
    )
  })
})

test('dashboardCounts 依赖 diff 源：缺源时整体报缺，不给半个计数', async () => {
  await withEngine(async (engine) => {
    await assert.rejects(
      () => engine.dashboardCounts(),
      (error: unknown) => {
        assert.equal((error as { code?: unknown }).code, 'capability-missing')
        return true
      },
      '五个计数要么一次给全、要么不可用（审计 §3.3 第 2 项）',
    )
  })
})
