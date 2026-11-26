/**
 * ADV-4 回归（路由层）：`POST /sync/selection` 的两个插件开关**只接受 boolean**。
 *
 * 现场（`.tmp/adv1/install-switch-probe.mjs` 直连该路由）：`installPlugins` 传
 * `"false" / null / 0 / {} / "yes" / []` 六种非 boolean **全部 200 且落盘成 `true`**，响应体还不含这两个字段。
 * 缺省方向是「开」，于是任何类型错都被静默读成「开」—— 这是「静默变开」，不是「静默变关」。
 *
 * 三条硬要求：
 *  ① 非 boolean ⇒ 400 + 机器码，**盘面零写入**（把 400 分支去掉时本节必须变红）；
 *  ② 缺字段（旧客户端）仍按各自缺省：`installPlugins` 开、`deletePlugins` 关（破坏性开关不默认开）；
 *  ③ 响应回显两个开关、与落盘同值 —— 调用方不必再发一次 GET 自证。
 *
 * 与生产同一份产物：只经 kit 的 `endpoint()` 包装（围栏 / 方法判定 / 顶层异常出口都照旧）。
 * 同目录约定：测试与被测文件 `src/routes/sync.ts` 同目录（先例 `recovery.test.ts`）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';

import { syncRoutes } from './sync.ts';
import { routeSpecOf, type WebRoute } from './kit.ts';
import { readSyncSelection, SYNC_SELECTION_FILE } from '../sync/sync-selection.ts';

const BASE = '/api/dsh-config-manager/sync/selection';

/** 只取 `sync/selection` 一条路由（env 用结构替身：本组只碰 syncDir / credentials / selectionCache）。 */
function routeOf(env: unknown): WebRoute {
  const routes = syncRoutes(env as never);
  const found = routes.find((r) => routeSpecOf(r)?.path === BASE);
  assert.ok(found !== undefined, '必须能找到 sync/selection 路由');
  return found;
}

interface CredentialCalls {
  set: number;
  unset: number;
}

function envWith(syncDir: string, calls: CredentialCalls): unknown {
  return {
    syncDir,
    // 只写端口：值不进文件 / 日志 / 响应（这里只数调用次数，证明被拒的请求零副作用）
    credentials: {
      describe: async () => ({ configured: false }),
      set: async () => { calls.set += 1; },
      unset: async () => { calls.unset += 1; },
    },
    selectionCache: {},
    syncPasswordConfigured: async () => false,
    syncSectionCatalog: [],
    // 构造期就会被调用（workdir/reset 等写路由包一层）：本组只取选择路由，直接放行即可
    withMutationGate: (_op: string, handler: unknown) => handler,
  };
}

async function withServer(route: WebRoute, fn: (base: string) => Promise<void>): Promise<void> {
  const server: Server = http.createServer((req, res) => { void route.handler(req, res); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  try {
    await fn('http://127.0.0.1:' + String(port) + BASE);
  } finally {
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  }
}

interface Posted {
  status: number;
  body: Record<string, unknown>;
}

async function post(base: string, body: unknown): Promise<Posted> {
  const res = await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

/** 落盘的两开关（走引擎同一个解析器读回，避免「响应对了但文件没写」）。 */
async function landed(syncDir: string): Promise<{ installPlugins: boolean; deletePlugins: boolean }> {
  const sel = await readSyncSelection(syncDir, 'git');
  return { installPlugins: sel.installPlugins, deletePlugins: sel.deletePlugins };
}

/** 六种实测过的非 boolean（覆盖：字符串 / null / 数字 / 对象 / 另一个字符串 / 数组）。 */
const INVALID_VALUES: ReadonlyArray<readonly [string, unknown]> = [
  ['"false"', 'false'],
  ['null', null],
  ['0', 0],
  ['{}', {}],
  ['"yes"', 'yes'],
  ['[]', []],
];

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'dcm-adv4-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('selection-install-plugins-type-guard：六种非 boolean ⇒ 400 + invalid-install-plugins，且盘面零写入', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const route = routeOf(envWith(dir, calls));
    await withServer(route, async (base) => {
      // 先把开关种成 false：非法请求若静默落盘，盘面会从 false 翻成 true —— 一眼可见的「静默变开」
      const seed = await post(base, { installPlugins: false });
      assert.equal(seed.status, 200, '种子请求（合法 false）必须 200');
      assert.equal((await landed(dir)).installPlugins, false, '种子必须真的落盘成 false');
      for (const [label, value] of INVALID_VALUES) {
        const res = await post(base, { installPlugins: value });
        assert.equal(res.status, 400, `installPlugins=${label} 必须 400（不得 200 静默按开落盘）`);
        assert.equal(res.body['code'], 'invalid-install-plugins', `installPlugins=${label} 必须带机器码`);
        assert.equal(typeof res.body['error'], 'string', `installPlugins=${label} 必须带人类可读文案`);
        assert.ok((res.body['error'] as string).length > 0, `installPlugins=${label} 的文案不得为空`);
        assert.equal(
          (await landed(dir)).installPlugins,
          false,
          `installPlugins=${label} 被拒后盘面必须保持 false（零写入），拒不静默变开`,
        );
      }
      assert.equal(calls.set, 0, '被拒的请求不得写凭据');
      assert.equal(calls.unset, 0, '被拒的请求不得清凭据');
    });
  });
});

test('selection-install-plugins-type-guard：缺字段 ⇒ 开（旧客户端）、true ⇒ 开、false ⇒ 关', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const route = routeOf(envWith(dir, calls));
    await withServer(route, async (base) => {
      // 缺字段 = 旧客户端不传：行为必须与改造前一模一样（照旧安装/升级插件）
      const absent = await post(base, {});
      assert.equal(absent.status, 200);
      assert.equal(absent.body['installPlugins'], true, '缺字段 ⇒ 响应回显 true');
      assert.equal((await landed(dir)).installPlugins, true, '缺字段 ⇒ 落盘 true（旧客户端兼容）');

      const on = await post(base, { installPlugins: true });
      assert.equal(on.status, 200);
      assert.equal(on.body['installPlugins'], true);
      assert.equal((await landed(dir)).installPlugins, true);

      const off = await post(base, { installPlugins: false });
      assert.equal(off.status, 200);
      assert.equal(off.body['installPlugins'], false);
      assert.equal((await landed(dir)).installPlugins, false);
    });
  });
});

test('selection-response-echo-switches：响应同时回显 installPlugins 与 deletePlugins，且与落盘一致', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const route = routeOf(envWith(dir, calls));
    await withServer(route, async (base) => {
      const combos: ReadonlyArray<readonly [boolean, boolean]> = [
        [true, true],
        [true, false],
        [false, true],
        [false, false],
      ];
      for (const [installPlugins, deletePlugins] of combos) {
        const res = await post(base, { installPlugins, deletePlugins });
        assert.equal(res.status, 200);
        assert.equal(res.body['installPlugins'], installPlugins, '响应必须回显 installPlugins');
        assert.equal(res.body['deletePlugins'], deletePlugins, '响应必须回显 deletePlugins');
        assert.deepEqual(
          await landed(dir),
          { installPlugins, deletePlugins },
          '回显值必须等于落盘值（响应对了但文件没写 = 假回显）',
        );
      }
      // 缺字段：回显各自缺省，且与落盘一致
      const absent = await post(base, {});
      assert.equal(absent.status, 200);
      assert.equal(absent.body['installPlugins'], true, '缺字段的 installPlugins 回显 true');
      assert.equal(absent.body['deletePlugins'], false, '缺字段的 deletePlugins 回显 false');
      assert.deepEqual(await landed(dir), { installPlugins: true, deletePlugins: false });
    });
  });
});

test('selection-delete-plugins-type-guard：六种非 boolean ⇒ 400 + invalid-delete-plugins，且盘面零写入', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const route = routeOf(envWith(dir, calls));
    await withServer(route, async (base) => {
      // 种成 true：非法值若被旧逻辑（`=== true`）吞掉，盘面会从 true 掉回 false —— 对称的「静默变关」
      const seed = await post(base, { deletePlugins: true });
      assert.equal(seed.status, 200);
      assert.equal((await landed(dir)).deletePlugins, true, '种子必须真的落盘成 true');
      for (const [label, value] of INVALID_VALUES) {
        const res = await post(base, { deletePlugins: value });
        assert.equal(res.status, 400, `deletePlugins=${label} 必须 400（不得静默按关落盘）`);
        assert.equal(res.body['code'], 'invalid-delete-plugins', `deletePlugins=${label} 必须带机器码`);
        assert.ok(
          typeof res.body['error'] === 'string' && (res.body['error'] as string).length > 0,
          `deletePlugins=${label} 必须带非空的人类可读文案`,
        );
        assert.equal(
          (await landed(dir)).deletePlugins,
          true,
          `deletePlugins=${label} 被拒后盘面必须保持 true（零写入）`,
        );
      }
      assert.equal(calls.set, 0, '被拒的请求不得写凭据');
      assert.equal(calls.unset, 0, '被拒的请求不得清凭据');
    });
  });
});

test('selection-delete-plugins-type-guard：缺字段 ⇒ 关（破坏性开关不默认开）、true ⇒ 开、false ⇒ 关', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const route = routeOf(envWith(dir, calls));
    await withServer(route, async (base) => {
      const absent = await post(base, {});
      assert.equal(absent.status, 200);
      assert.equal(absent.body['deletePlugins'], false, '缺字段 ⇒ 响应回显 false');
      assert.equal((await landed(dir)).deletePlugins, false, '缺字段 ⇒ 落盘 false');

      const on = await post(base, { deletePlugins: true });
      assert.equal(on.status, 200);
      assert.equal(on.body['deletePlugins'], true);
      assert.equal((await landed(dir)).deletePlugins, true);

      const off = await post(base, { deletePlugins: false });
      assert.equal(off.status, 200);
      assert.equal(off.body['deletePlugins'], false);
      assert.equal((await landed(dir)).deletePlugins, false);
    });
  });
});

// ------------------------------------------------- ADV2-C-1 回归：顶层 body 必须是 JSON 普通对象

/** 四种**顶层**非普通对象形态（不是字段值）：数组 / JSON 字符串 / null / 数字。用原始文本发送，与线上字节一一对应。 */
const NON_OBJECT_TOP_LEVEL: ReadonlyArray<readonly [string, string]> = [
  ['[]', '[]'],
  ['"[]"', '"[]"'],
  ['null', 'null'],
  ['123', '123'],
];

/** 原样发送 JSON 文本（`post()` 走 JSON.stringify，无法表达测试所需的精确顶层字节）。 */
async function postRaw(base: string, rawBody: string): Promise<Posted> {
  const res = await fetch(base, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: rawBody,
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

test('selection-array-body-rejected：顶层 [] / "[]" / null / 123 ⇒ 400、盘面零写入、installPlugins 不翻 true', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const route = routeOf(envWith(dir, calls));
    await withServer(route, async (base) => {
      // 先种成 installPlugins=false：数组体若被当成空对象，按缺省会静默翻成 true（ADV2-C-1 现场）
      const seed = await post(base, { installPlugins: false });
      assert.equal(seed.status, 200, '种子请求（合法 false）必须 200');
      assert.equal((await landed(dir)).installPlugins, false, '种子必须真的落盘成 false');

      const selectionFile = join(dir, SYNC_SELECTION_FILE);
      const before = readFileSync(selectionFile);
      for (const [label, raw] of NON_OBJECT_TOP_LEVEL) {
        const res = await postRaw(base, raw);
        assert.equal(res.status, 400, `顶层 ${label} 必须 400（不得被当成空对象按缺省落盘）`);
        assert.deepEqual(
          res.body,
          { error: 'invalid JSON body' },
          `顶层 ${label} 的错误形状必须与既有非对象路径逐字一致`,
        );
        assert.deepEqual(
          readFileSync(selectionFile),
          before,
          `顶层 ${label} 被拒后 sync-selection.json 字节不得变化（盘面零写入）`,
        );
        assert.equal(
          (await landed(dir)).installPlugins,
          false,
          `顶层 ${label} 被拒后 installPlugins 必须保持 false（拒不静默变开）`,
        );
      }
      assert.equal(calls.set, 0, '被拒的请求不得写凭据');
      assert.equal(calls.unset, 0, '被拒的请求不得清凭据');
    });
  });
});
