/**
 * 自定义数据多规则路由：GET/PUT 整份规则文档、规则级 400 零写入、按全部规则认领扫描。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { customDataRoutes } from '../../src/routes/custom-data.ts'
import { routeSpecOf, type WebRoute } from '../../src/routes/kit.ts'

interface Harness {
  root: string
  osHome: string
  dshHome: string
  rulesFile: string
  cleanup: () => Promise<void>
}

async function makeHarness(): Promise<Harness> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-custom-data-route-'))
  const osHome = path.join(root, 'home')
  const dshHome = path.join(osHome, '.dsh')
  const rulesFile = path.join(dshHome, 'dsh-config-manager', 'custom-data.json')
  await fs.mkdir(path.dirname(rulesFile), { recursive: true })
  return { root, osHome, dshHome, rulesFile, cleanup: () => fs.rm(root, { recursive: true, force: true }) }
}

function envFor(h: Harness): never {
  return {
    host: {
      homeDir: h.dshHome,
      osHomeDir: h.osHome,
      profile: 'default',
      // 走「无锁端口且未阻断」的既有分支
      mutationLock: undefined,
      safeModeIsBlocked: () => false,
      // 声明扫描读不出 → 路由内部 catch，测试只看本机规则的认领
      fs: { readFile: async () => { throw new Error('no declared scan in this test') } },
    },
  } as never
}

function routeByPath(routes: WebRoute[], p: string): WebRoute {
  const found = routes.find((r) => routeSpecOf(r)?.path === p)
  assert.ok(found !== undefined, '路由缺失: ' + p)
  return found
}

function fakeRequest(opts: { method?: string; body?: string } = {}): IncomingMessage {
  const req = {
    method: opts.method ?? 'GET',
    url: '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (opts.body !== undefined) yield Buffer.from(opts.body, 'utf8')
    },
  }
  return req as unknown as IncomingMessage
}

function fakeResponse(): { res: ServerResponse; status: () => number; json: () => unknown } {
  const state = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) { state.status = status; this.headersSent = true; return this },
    end(payload?: string) { state.body = payload ?? ''; return this },
  }
  return {
    res: res as unknown as ServerResponse,
    status: () => state.status,
    json: () => JSON.parse(state.body) as unknown,
  }
}

async function put(route: WebRoute, body: unknown): Promise<{ status: () => number; json: () => unknown }> {
  const res = fakeResponse()
  await route.handler(fakeRequest({ method: 'PUT', body: JSON.stringify(body) }), res.res)
  return { status: res.status, json: res.json }
}

test('GET /custom-data：无文件时返回空规则与空诊断', async () => {
  const h = await makeHarness()
  try {
    const route = routeByPath(customDataRoutes(envFor(h)), '/api/dsh-config-manager/custom-data')
    const res = fakeResponse()
    await route.handler(fakeRequest({ method: 'GET' }), res.res)
    assert.equal(res.status(), 200)
    assert.deepEqual(res.json(), {
      ok: true,
      rules: [],
      diagnostics: { ruleErrors: [], dropped: [], warnings: [], areasTruncated: 0 },
    })
  } finally {
    await h.cleanup()
  }
})

test('PUT /custom-data：保存多规则写为新格式，无效 dataDirs 条目保留并带规则 id 诊断', async () => {
  const h = await makeHarness()
  try {
    const route = routeByPath(customDataRoutes(envFor(h)), '/api/dsh-config-manager/custom-data')
    const rules = [
      {
        id: 'plugin1',
        name: '插件1数据',
        dataDirsVersion: 2,
        dataDirs: [{ root: 'dshHome', path: 'notes', id: 'notes' }, { path: '../bad' }],
      },
      { id: 'plugin2', name: '插件2数据', dataDirsVersion: 2, dataDirs: [{ path: '.aider', role: 'config' }] },
    ]
    const saved = await put(route, { rules })
    assert.equal(saved.status(), 200)
    const savedBody = saved.json() as {
      rules: { id: string; name: string; dataDirsVersion: number; dataDirs: unknown[] }[]
      diagnostics: { dropped: { ruleId: string; reason: string }[] }
    }
    assert.deepEqual(savedBody.rules.map((r) => [r.id, r.name, r.dataDirsVersion, r.dataDirs.length]), [
      ['plugin1', '插件1数据', 2, 2],
      ['plugin2', '插件2数据', 2, 1],
    ])
    assert.ok(savedBody.diagnostics.dropped.some((d) => d.ruleId === 'plugin1' && d.reason === 'invalid-path'))

    const onDisk = JSON.parse(await fs.readFile(h.rulesFile, 'utf8')) as Record<string, unknown>
    assert.equal(Array.isArray(onDisk['rules']), true)
    assert.equal('dataDirs' in onDisk, false, '不得写回旧单列表格式')

    const readRes = fakeResponse()
    await route.handler(fakeRequest({ method: 'GET' }), readRes.res)
    assert.equal(readRes.status(), 200)
    const readBody = readRes.json() as { rules: { id: string }[] }
    assert.deepEqual(readBody.rules.map((r) => r.id), ['plugin1', 'plugin2'])
  } finally {
    await h.cleanup()
  }
})

test('PUT /custom-data：规则元数据错误/跨规则同路径 → 400 且文件不变', async () => {
  const h = await makeHarness()
  try {
    const route = routeByPath(customDataRoutes(envFor(h)), '/api/dsh-config-manager/custom-data')
    const valid = await put(route, {
      rules: [{ id: 'plugin1', name: '插件1数据', dataDirsVersion: 2, dataDirs: [{ path: '.aider', id: 'aider' }] }],
    })
    assert.equal(valid.status(), 200)
    const before = await fs.readFile(h.rulesFile, 'utf8')

    const badMeta = await put(route, {
      rules: [
        { id: 'Bad Id', name: '坏 id', dataDirsVersion: 2, dataDirs: [] },
        { id: 'dup', name: '同名', dataDirsVersion: 2, dataDirs: [] },
        { id: 'dup2', name: '同名', dataDirsVersion: 2, dataDirs: [] },
      ],
    })
    assert.equal(badMeta.status(), 400)
    assert.match(String((badMeta.json() as { error: string }).error), /invalid entries/)

    const conflict = await put(route, {
      rules: [
        { id: 'a', name: '规则 a', dataDirsVersion: 2, dataDirs: [{ root: 'dshHome', path: 'notes', id: 'n' }] },
        { id: 'b', name: '规则 b', dataDirsVersion: 2, dataDirs: [{ root: 'dshHome', path: 'notes', id: 'n2' }] },
      ],
    })
    assert.equal(conflict.status(), 400)
    assert.match(String((conflict.json() as { error: string }).error), /overlapping/)
    assert.equal(await fs.readFile(h.rulesFile, 'utf8'), before)

    const notArray = await put(route, { rules: 'nope' })
    assert.equal(notArray.status(), 400)
    assert.equal(await fs.readFile(h.rulesFile, 'utf8'), before)
  } finally {
    await h.cleanup()
  }
})

test('POST /custom-data：按全部规则认领顶层目录，已认领的不出现在候选里', async () => {
  const h = await makeHarness()
  try {
    const route = routeByPath(customDataRoutes(envFor(h)), '/api/dsh-config-manager/custom-data')
    const saved = await put(route, {
      rules: [
        { id: 'plugin1', name: '插件1数据', dataDirsVersion: 2, dataDirs: [{ root: 'dshHome', path: 'notes', id: 'notes' }] },
        { id: 'plugin2', name: '插件2数据', dataDirsVersion: 2, dataDirs: [{ root: 'osHome', path: 'Projects', id: 'projects' }] },
      ],
    })
    assert.equal(saved.status(), 200)
    await fs.mkdir(path.join(h.dshHome, 'notes'), { recursive: true })
    await fs.writeFile(path.join(h.dshHome, 'notes', 'a.txt'), 'a')
    await fs.mkdir(path.join(h.dshHome, 'otherdata'), { recursive: true })
    await fs.writeFile(path.join(h.dshHome, 'otherdata', 'b.txt'), 'bb')
    await fs.mkdir(path.join(h.osHome, 'Projects'), { recursive: true })
    await fs.writeFile(path.join(h.osHome, 'Projects', 'c.txt'), 'ccc')
    await fs.mkdir(path.join(h.osHome, 'mydata'), { recursive: true })
    await fs.writeFile(path.join(h.osHome, 'mydata', 'd.txt'), 'dddd')

    const res = fakeResponse()
    await route.handler(fakeRequest({ method: 'POST', body: '{}' }), res.res)
    assert.equal(res.status(), 200)
    const body = res.json() as { candidates: { root: string; name: string }[] }
    const names = body.candidates.map((c) => `${c.root}:${c.name}`)
    assert.ok(names.includes('dshHome:otherdata'), '未认领的 DSH 顶层目录应出现: ' + names.join(','))
    assert.ok(names.includes('osHome:mydata'), '未认领的主目录应出现: ' + names.join(','))
    assert.equal(names.includes('dshHome:notes'), false, '规则认领的 dshHome 顶层目录不得再列为候选')
    assert.equal(names.includes('osHome:Projects'), false, '规则认领的 osHome 顶层目录不得再列为候选')
  } finally {
    await h.cleanup()
  }
})
