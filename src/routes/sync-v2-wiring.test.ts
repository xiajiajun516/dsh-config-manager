/**
 * WS-G 接线守卫：证明 7 条 v2 路由**真的出现在 `buildRoutes()` 的产物里**。
 *
 * 为什么需要它：WS-G 的端点写完并提交了（`c6810460`），但 `syncV2Routes(env)` 从未被调用、
 * `src/routes/index.ts` 的路由表里一条都没有 —— 「代码在仓库里」和「运行期可达」是两件事。
 * 已有的 `tests/route/route-fence.test.ts` 只数总数（期望值还停在接线前的 77），
 * 单独一条「这个组的路径在不在」的断言才能把这类「写完没接线」挡住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRoutes } from './index.ts'
import { SYNC_V2_ROUTE_PATHS, syncV2Routes } from './sync-v2.ts'

/**
 * 构造路由表用的桩 env：组文件在构建期只做「解构 + `endpoint(...)` 声明 + `withMutationGate` 包裹」，
 * 其余依赖只在 handler 执行时才被读到 → 用代理即可驱动 `buildRoutes`（不必拖入真宿主依赖树）。
 * 与 `tests/route/route-fence.test.ts` 的 `stubEnv()` 同一手法。
 */
function stubEnv(): never {
  return new Proxy({}, {
    get: (_target, prop) => (prop === 'withMutationGate' ? (_op: string, handler: unknown) => handler : {}),
    has: () => true,
  }) as never
}

test('buildRoutes 产物包含全部 14 条 sync/v2 路径', () => {
  const routes = buildRoutes(stubEnv())
  const paths = new Set(routes.map((route) => route.path))
  assert.equal(SYNC_V2_ROUTE_PATHS.length, 14, 'sync/v2 端点应为 14 条')
  assert.equal(paths.has('/api/dsh-config-manager/sync/v2/migration'), false, 'v1 → v2 自动迁移端点必须已移除')
  for (const expected of SYNC_V2_ROUTE_PATHS) {
    assert.ok(paths.has(expected), 'buildRoutes 产物里缺少 v2 路由: ' + expected)
  }
})

test('syncV2Routes(env) 的声明与 SYNC_V2_ROUTE_PATHS 同序同集（清单不漂移）', () => {
  const declared = syncV2Routes(stubEnv()).map((route) => route.path)
  assert.deepEqual(declared, [...SYNC_V2_ROUTE_PATHS])
})

test('v2 路径在整张表里各出现一次（webServer 对重复 (kind,path) 直接抛错）', () => {
  const routes = buildRoutes(stubEnv())
  const counts = new Map<string, number>()
  for (const route of routes) counts.set(route.path, (counts.get(route.path) ?? 0) + 1)
  for (const expected of SYNC_V2_ROUTE_PATHS) {
    assert.equal(counts.get(expected), 1, `路径 ${expected} 在路由表里应出现 1 次，实际 ${counts.get(expected) ?? 0}`)
  }
})
