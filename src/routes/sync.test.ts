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
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';

import { syncRoutes, profileSourceOf } from './sync.ts';
import { routeSpecOf, type WebRoute } from './kit.ts';
import { readSyncSelection, SYNC_SELECTION_FILE } from '../sync/sync-selection.ts';
import { zhMsg } from '../core/messages.ts';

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

/* ------------------------------------------------------------------ 自动同步「立即跑一轮」 */

/**
 * `POST /sync/autosync/run` = unlanded（未落地）分区 / 失败分区的**唯一正确重试入口**。
 *
 * 为什么要专门钉这几条：这条路由是**无人值守**的重试入口 —— 手动一键同步（runSyncSmart →
 * applyItems）要人工逐项确认、只对那一份子计划生效（整体回滚由确认屏开关决定，缺省仍开），
 * 而 unlanded（未落地）分区与关掉回滚后的部分落地结果，需要它按通道配置自动补齐。所以这条
 * 路由必须真的走 `scheduler.runOnce`（同一把 running 门 / 同一份配置），而不是另起一条近似
 * 路径；通道也必须按 body 透传，不能被硬编码成 git。
 *
 * 另两条不可让的语义：
 *  ① 没有调度器 ⇒ 503 + 机器码，**绝不静默 200**（前端会把 200 当「跑过一轮」，而未落地
 *     分区一条都没动 —— 最难查的假成功）；
 *  ② `skipped`（disabled / running）是**合法结论**，照 200 原样回传，由界面说清原因。
 */
const RUN_BASE = '/api/dsh-config-manager/sync/autosync/run';

type RunCall = { channel: string; reason: string | undefined };

/** 取 `sync/autosync/run` 一条路由；`scheduler` 可注入替身（缺省 = 不装配调度器）。 */
function runRouteOf(syncDir: string, calls: RunCall[], result?: Record<string, unknown>): WebRoute {
  const env: Record<string, unknown> = {
    syncDir,
    credentials: {
      describe: async () => ({ configured: false }),
      set: async () => { /* 本组不碰凭据 */ },
      unset: async () => { /* 本组不碰凭据 */ },
    },
    selectionCache: {},
    syncPasswordConfigured: async () => false,
    syncSectionCatalog: [],
    withMutationGate: (_op: string, handler: unknown) => handler,
  };
  if (result !== undefined) {
    env['scheduler'] = {
      // 与宿主同形：runOnce(channel, opts) → AutosyncRunResult
      runOnce: async (channel: string, opts: { reason?: string }) => {
        calls.push({ channel, reason: opts.reason });
        return result;
      },
      reload: async () => { /* 本路由不 reload */ },
    };
  }
  const found = syncRoutes(env as never).find((r) => routeSpecOf(r)?.path === RUN_BASE);
  assert.ok(found !== undefined, '必须能找到 sync/autosync/run 路由');
  return found;
}

async function withServerAt(route: WebRoute, path: string, fn: (base: string) => Promise<void>): Promise<void> {
  const server: Server = http.createServer((req, res) => { void route.handler(req, res); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  try {
    await fn('http://127.0.0.1:' + String(port) + path);
  } finally {
    await new Promise<void>((resolve) => { server.close(() => resolve()); });
  }
}

test('autosync-run-route：body.transport 透传给 runOnce（webdav 不许被硬编码成 git），200 + 结果原样回传', async () => {
  await withTempDir(async (dir) => {
    const calls: RunCall[] = [];
    const result = {
      status: 'success', direction: 'both', historyId: 'h-1', consecutiveFailures: 0,
      pushedSnapshotId: 'snap-push', pulledSnapshotId: 'snap-pull',
    };
    await withServerAt(runRouteOf(dir, calls, result), RUN_BASE, async (base) => {
      const res = await post(base, { transport: 'webdav' });
      assert.equal(res.status, 200, '跑成功必须 200');
      assert.deepEqual(calls, [{ channel: 'webdav', reason: 'unlanded-retry' }],
        '必须按 body.transport 通道调 runOnce，且 reason 是 unlanded-retry（日志可区分触发来源）');
      assert.deepEqual(res.body, result, '本轮结论必须原样回传（前端据此判断「已落地 / 仍未落地」）');
    });
  });
});

test('autosync-run-route：没有 scheduler ⇒ 503 + autosync-unavailable（绝不静默 200 假成功）', async () => {
  await withTempDir(async (dir) => {
    const calls: RunCall[] = [];
    await withServerAt(runRouteOf(dir, calls), RUN_BASE, async (base) => {
      const res = await post(base, { transport: 'git' });
      assert.equal(res.status, 503, '调度器缺失必须 503（200 会被前端读成「跑过一轮」）');
      assert.equal(res.body['code'], 'autosync-unavailable');
      assert.equal(calls.length, 0, '没有调度器时不得有任何运行记录');
    });
  });
});

test('autosync-run-route：缺 transport ⇒ git；skipped(disabled) 原样 200（合法结论，不是错误）', async () => {
  await withTempDir(async (dir) => {
    const calls: RunCall[] = [];
    const result = { status: 'skipped', direction: 'none', skipReason: 'disabled', historyId: '', consecutiveFailures: 0 };
    await withServerAt(runRouteOf(dir, calls, result), RUN_BASE, async (base) => {
      const res = await post(base, {});
      assert.equal(res.status, 200, '通道未开启是合法结论，不得回 4xx/5xx');
      assert.deepEqual(calls, [{ channel: 'git', reason: 'unlanded-retry' }], '缺 transport 时缺省 git');
      assert.deepEqual(res.body, result, 'skipReason 必须回传给界面（用户要能看懂「为什么没跑」）');
    });
  });
});

test('autosync-run-route：非法 transport 静默落 git（与 POST /sync/autosync 逐字同口径，不回 400）', async () => {
  await withTempDir(async (dir) => {
    const calls: RunCall[] = [];
    const result = { status: 'success', direction: 'both', historyId: 'h-2', consecutiveFailures: 0 };
    await withServerAt(runRouteOf(dir, calls, result), RUN_BASE, async (base) => {
      const res = await post(base, { transport: 'bogus' });
      assert.equal(res.status, 200, '未识别通道按 git 处理（相邻路由同口径）；改 400 会制造两套语义');
      assert.deepEqual(calls, [{ channel: 'git', reason: 'unlanded-retry' }], '非法值必须落 git，不是别的通道');
    });
  });
});

/* ------------------------------------------------ SYNC-SCOPE-01：作用域来源 */

/** 读 `GET /sync/status` 的返回体构造段（只做形状守卫：该端点需要完整 env，运行期取值另测）。 */
function statusSource(): string {
  return readFileSync(new URL('./sync.ts', import.meta.url), 'utf8');
}

test('SYNC-SCOPE-01 profileSourceOf：四种来源各认各的，非法/缺失一律 null（宁可不说也不猜）', () => {
  for (const source of ['config', 'profileContext', 'env', 'default'] as const) {
    assert.equal(profileSourceOf({ profileSource: source }), source, `${source} 必须被认出来`);
  }
  // 缺失 / 非法 / 非对象：一律 null —— 猜错会让界面误报「宿主没提供档案名」。
  for (const bad of [{}, { profileSource: 'unknown' }, { profileSource: '' }, null, undefined, 'config', 42]) {
    assert.equal(profileSourceOf(bad), null, `${JSON.stringify(bad)} 不该被放行`);
  }
});

test('SYNC-SCOPE-01 status.scope 形状：profile / syncDir / source 三件齐全且取值有据', () => {
  const src = statusSource();
  // 三件必须同处一个 scope 对象里（缺任何一个，客户端就无法区分「真 web」与「兜底 web」）。
  assert.match(src, /scope:\s*\{[\s\S]{0,300}?profile:\s*syncScope\.profile/);
  assert.match(src, /scope:\s*\{[\s\S]{0,300}?syncDir,/);
  assert.match(src, /scope:\s*\{[\s\S]{0,300}?source:\s*profileSourceOf\(syncScope\)/);
  // 来源只能来自附加字段的读取，不许从路径/名字反推。
  assert.doesNotMatch(src, /scope:\s*\{[\s\S]{0,300}?source:\s*['"]/, 'source 不许写死成字面量');
});

test('SYNC-SCOPE-01 兜底告警文案：含档案名 / 来源 / 作用域目录（不阻断启动，只留痕）', () => {
  const text = zhMsg('sync.scope.profileFallback', {
    profile: 'web',
    source: 'default',
    syncDir: '/home/u/.dsh/dsh-config-manager/sync',
  });
  assert.match(text, /未提供/, '要说清「宿主没提供档案名」');
  assert.match(text, /web/, '要报兜底成了哪个档案');
  assert.match(text, /default/, '要报来源，便于对照四级判定');
  assert.match(text, /\/home\/u\/\.dsh\/dsh-config-manager\/sync/, '要报当前作用域目录');
  assert.doesNotMatch(text, /\{profile\}|\{source\}|\{syncDir\}/, '占位不许漏填');
});

const STATUS_BASE = '/api/dsh-config-manager/sync/status';

function statusRouteOf(env: unknown): WebRoute {
  const routes = syncRoutes(env as never);
  const found = routes.find((r) => routeSpecOf(r)?.path === STATUS_BASE);
  assert.ok(found !== undefined, '必须能找到 sync/status 路由');
  return found;
}

/** status 路由的最小 env 替身：只提供 GET /sync/status 读取的端口。 */
function statusEnv(syncDir: string, busy?: Record<string, unknown>): unknown {
  const base = envWith(syncDir, { set: 0, unset: 0 }) as Record<string, unknown>;
  return {
    ...base,
    msg: zhMsg,
    host: { log: { level: 'info', debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined } },
    selectionView: async () => ({}),
    selectionViewByChannel: async () => ({}),
    syncCredentialsByChannelView: async () => ({}),
    syncWorkDir: {
      inspect: async () => ({
        facts: {
          path: join(syncDir, 'v2', 'work'),
          exists: true,
          origin: null,
          pushUrl: null,
          match: true,
          ahead: null,
          dirty: null,
          remoteSnapshots: null,
          commits: null,
          ...(busy === undefined ? {} : {
            busy: {
              pid: process.pid,
              profile: 'web',
              op: 'v2-timeline',
              startedAtMs: Date.now(),
              waitedMs: 1500,
              ...busy,
            },
          }),
        },
      }),
    },
  };
}

function seedSyncFiles(dir: string, transport: 'git' | 'gist'): void {
  writeFileSync(join(dir, 'sync-state.json'), JSON.stringify({
    schemaVersion: 3,
    deviceId: 'dev-a',
    lastSyncAt: '2026-12-04T18:28:40.679Z',
    lastSnapshotId: '',
    ancestorId: '',
    transport: { type: transport, ref: '' },
    sections: {},
    pendingMerge: {
      remoteSnapshotId: 'snap-old',
      sections: ['settings', 'providers', 'plugins', 'skills'],
      since: '2026-12-04T18:28:40.679Z',
    },
  }), 'utf8');
  // 只测 status 对「活动通道」的分流：git 命名空间存在 + transport 指针即够（云端点通道的
  // 配置本体落在 sync-cloud-config.json，与这条 pendingMerge 可见性判据无关）。
  writeFileSync(join(dir, 'sync-config.json'), JSON.stringify({
    schemaVersion: 3,
    transport,
    git: { repoUrl: 'https://github.com/acme/sync.git' },
  }), 'utf8');
}

test('sync/status：v2 生效的非 Gist 通道不下发 v1 遗留 pendingMerge；Gist 仍下发', async () => {
  await withTempDir(async (dir) => {
    seedSyncFiles(dir, 'git');
    const gitServer = http.createServer((req, res) => { void statusRouteOf(statusEnv(dir)).handler(req, res); });
    await new Promise<void>((resolve) => { gitServer.listen(0, '127.0.0.1', () => resolve()); });
    try {
      const addr = gitServer.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${String(port)}${STATUS_BASE}?detail=0`);
      assert.equal(res.status, 200);
      const body = await res.json() as Record<string, unknown>;
      assert.equal(body['transport'], 'git');
      assert.equal(body['pendingMerge'], undefined, 'v1 旧待裁决记录在 v2 通道上不得再变成待裁决横幅');
    } finally {
      await new Promise<void>((resolve) => { gitServer.close(() => resolve()); });
    }

    seedSyncFiles(dir, 'gist');
    const gistServer = http.createServer((req, res) => { void statusRouteOf(statusEnv(dir)).handler(req, res); });
    await new Promise<void>((resolve) => { gistServer.listen(0, '127.0.0.1', () => resolve()); });
    try {
      const addr = gistServer.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${String(port)}${STATUS_BASE}?detail=0`);
      assert.equal(res.status, 200);
      const body = await res.json() as Record<string, unknown>;
      assert.equal(body['transport'], 'gist');
      assert.deepEqual(
        (body['pendingMerge'] as { sections?: string[] } | undefined)?.sections,
        ['settings', 'providers', 'plugins', 'skills'],
        'Gist 仍由 v1 同步，待裁决记录必须照旧下发',
      );
    } finally {
      await new Promise<void>((resolve) => { gistServer.close(() => resolve()); });
    }
  });
});

test('sync/status：只读锁（readOnly:true）不作为 workdirLock 等待态下发，写锁照旧', async () => {
  await withTempDir(async (dir) => {
    seedSyncFiles(dir, 'git');
    const fetchStatus = async (env: unknown): Promise<Record<string, unknown>> => {
      const server = http.createServer((req, res) => { void statusRouteOf(env).handler(req, res); });
      await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
      try {
        const addr = server.address();
        const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
        const res = await fetch(`http://127.0.0.1:${String(port)}${STATUS_BASE}?detail=0`);
        assert.equal(res.status, 200);
        return await res.json() as Record<string, unknown>;
      } finally {
        await new Promise<void>((resolve) => { server.close(() => resolve()); });
      }
    };

    const readOnly = await fetchStatus(statusEnv(dir, { op: 'v2-timeline', readOnly: true }));
    assert.equal(readOnly['workdirLock'], null, '只读时间线占锁不是同步中，不得把按钮打成等待态');

    const writing = await fetchStatus(statusEnv(dir, { op: 'v2-sync', readOnly: false }));
    assert.equal((writing['workdirLock'] as { op?: string } | null)?.op, 'v2-sync', '真正的同步写锁仍要如实报告');
  });
});

test('sync/status：回显已配置的 git branch（未配置不返回该字段）', async () => {
  await withTempDir(async (dir) => {
    seedSyncFiles(dir, 'git');
    writeFileSync(join(dir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'git', git: { repoUrl: 'https://github.com/acme/sync.git', branch: 'release/v2' },
    }), 'utf8');
    const server = http.createServer((req, res) => { void statusRouteOf(statusEnv(dir)).handler(req, res); });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${String(port)}${STATUS_BASE}?detail=0`);
      assert.equal(res.status, 200);
      const body = await res.json() as Record<string, unknown>;
      assert.equal(body['branch'], 'release/v2');
    } finally {
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
    }

    seedSyncFiles(dir, 'git');
    const server2 = http.createServer((req, res) => { void statusRouteOf(statusEnv(dir)).handler(req, res); });
    await new Promise<void>((resolve) => { server2.listen(0, '127.0.0.1', () => resolve()); });
    try {
      const addr = server2.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${String(port)}${STATUS_BASE}?detail=0`);
      const body = await res.json() as Record<string, unknown>;
      assert.equal(body['branch'], undefined);
    } finally {
      await new Promise<void>((resolve) => { server2.close(() => resolve()); });
    }
  });
});

test('sync/selection：pluginDataInclude 归一化、回显、省略保留与非法类型 400', async () => {
  await withTempDir(async (dir) => {
    const calls: CredentialCalls = { set: 0, unset: 0 };
    const env = {
      ...(envWith(dir, calls) as Record<string, unknown>),
      syncRootDir: dir,
      syncSectionCatalog: [{ id: 'settings' }, { id: 'pluginData' }],
    };
    await withServer(routeOf(env), async (base) => {
      // 1. 合法数组：归一化并回显，同时持久化到 sync-selection.json
      const r1 = await post(base, {
        transport: 'git',
        mode: 'advanced',
        sections: ['settings', 'pluginData'],
        pluginDataInclude: ['pluginData:.a/data', 'bare-invalid', 'pluginData:.a/data', 'pluginData:@$/x'],
      });
      assert.equal(r1.status, 200);
      assert.deepEqual((r1.body as Record<string, unknown>)['pluginDataInclude'], ['pluginData:.a/data', 'pluginData:@$/x']);
      assert.deepEqual((await readSyncSelection(dir, 'git')).pluginDataInclude, ['pluginData:.a/data', 'pluginData:@$/x']);

      // 2. 省略 pluginDataInclude 时保留缓存里的既有白名单（局部保存不抹掉）
      const r2 = await post(base, {
        transport: 'git',
        mode: 'advanced',
        sections: ['settings', 'pluginData'],
      });
      assert.equal(r2.status, 200);
      assert.deepEqual((r2.body as Record<string, unknown>)['pluginDataInclude'], ['pluginData:.a/data', 'pluginData:@$/x']);

      // 3. 显式空数组：清空并落盘 []
      const r3 = await post(base, {
        transport: 'git',
        mode: 'advanced',
        sections: ['settings'],
        pluginDataInclude: [],
      });
      assert.equal(r3.status, 200);
      assert.deepEqual((r3.body as Record<string, unknown>)['pluginDataInclude'], []);
      assert.deepEqual((await readSyncSelection(dir, 'git')).pluginDataInclude, []);

      // 4. 非数组类型 → 400 invalid-plugin-data-include
      const r4 = await post(base, {
        transport: 'git',
        mode: 'advanced',
        sections: ['settings'],
        pluginDataInclude: 'pluginData:.a/data',
      });
      assert.equal(r4.status, 400);
      assert.equal((r4.body as Record<string, unknown>)['code'], 'invalid-plugin-data-include');
    });
  });
});
