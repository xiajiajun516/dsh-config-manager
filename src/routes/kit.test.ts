/**
 * kit 共享请求体守卫（`requireJsonObject`）单测 —— ADV2-C-1 回归。
 *
 * 现场：`POST /sync/selection` 传**顶层数组** `[]` 时被接受（200、`installPlugins` 静默变开、
 * `diskChanged:true`），而字段值非 boolean 已经 400。根因：`readJsonBody` 只排「非 object / null」，
 * 数组的 `typeof` 也是 `'object'` 能过那一层；`requireJsonObject` 又只判 `undefined`。
 * 于是数组体在 `body['field']` 处等价于空对象，整份配置按缺省落盘。
 *
 * 规范：顶层不是**普通对象**（`undefined` / `null` / 数组 / 字符串 / 数字 / 布尔）⇒ 与既有
 * 非对象路径**同一形状**的 400：`RouteError('invalid JSON body', 400)`（HTTP 层 `{error:"invalid JSON body"}`）。
 *
 * 路由层的端到端断言（真 http server + selection 路由 + 盘面零写入）在 `sync.test.ts` 的
 * `selection-array-body-rejected`；本文件只钉守卫本身，避免两处重复起服务。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { requireJsonObject, RouteError, writeJson } from './kit.ts'

/** 最小 IncomingMessage 替身：requireJsonObject 只对 req 做异步迭代（readJsonBody）。 */
function requestWithBody(raw: string): IncomingMessage {
  return Readable.from([Buffer.from(raw, 'utf8')]) as unknown as IncomingMessage
}

/** 顶层非普通对象的四种实测形态（ADV2-C-1 现场 + JSON 里所有非对象顶层类型）。 */
const NON_OBJECT_TOP_LEVEL: ReadonlyArray<readonly [string, string]> = [
  ['array []', '[]'],
  ['string "[]"', '"[]"'],
  ['null', 'null'],
  ['number 123', '123'],
]

test('require-json-object-rejects-array：顶层 [] / "[]" / null / 123 ⇒ 400 invalid JSON body', async () => {
  for (const [label, raw] of NON_OBJECT_TOP_LEVEL) {
    await assert.rejects(
      requireJsonObject(requestWithBody(raw)),
      (error: unknown) => {
        assert.ok(error instanceof RouteError, `顶层 ${label} 必须抛 RouteError（400 invalid JSON body）`)
        assert.equal(error.status, 400, `顶层 ${label} 必须 400（沿用既有状态码，不另造）`)
        assert.equal(error.message, 'invalid JSON body', `顶层 ${label} 必须沿用既有文案`)
        return true
      },
    )
  }
})

test('require-json-object-rejects-array：普通对象原样放行（守卫不得过度收紧）', async () => {
  assert.deepEqual(await requireJsonObject(requestWithBody('{}')), {})
  assert.deepEqual(
    await requireJsonObject(requestWithBody('{"installPlugins":false}')),
    { installPlugins: false },
  )
})

test('writeJson：headersSent 或 writableEnded 时跳过写出，防止二次写头抛 ERR_HTTP_HEADERS_SENT', () => {
  let calls = 0
  const fakeRes = {
    headersSent: true,
    writableEnded: false,
    writeHead: () => { calls += 1 },
    end: () => { calls += 1 },
  } as unknown as ServerResponse
  writeJson(fakeRes, 423, { error: 'locked', code: 'mutation-locked' })
  assert.equal(calls, 0)
})
