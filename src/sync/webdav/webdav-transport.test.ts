/**
 * m-webdav-channel：WebDAV 同步通道测试（TDD：先红后绿）。
 *
 * 验证点（验收判据 m1-red-green + m1-interface）：
 * - 远端布局 <base>/dsh-config-manager/<id>.json + <base>/dsh-config-manager/index.json
 * - list：GET index.json，缺失视为空，按 createdAt 升序
 * - upload：幂等 MKCOL → 快照级跳过（同 id 且 sections hash 全等免上传）→ PUT <id>.json →
 *   合并写回 index.json（meta 最后落盘）；返回 computeSnapshotMeta
 * - download：GET <id>.json 解析成 SyncSnapshot；不存在抛错（契约）
 * - delete：DELETE <id>.json + 从 index.json 摘除；不存在视为成功
 * - 认证：HTTP Basic（username + credentials.getPassword()），可注入 request
 * - 安全：URL 拒绝 userinfo；错误脱敏（password 永不泄漏/不进日志）
 * - 超时：注入 request 抛超时 → 归一为带 timeout 的消息
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { Server } from 'node:http';

import { WebDavTransport, WebDavTransportError } from './webdav-transport.ts';
import type { WebDavRequestFn, WebDavResponse, WebDavTransportOptions } from './webdav-transport.ts';
import { computeSnapshotMeta, DEFAULT_SYNC_TIMEOUT_MS, sectionsEqual, SyncTransportError } from '../transport.ts';
import type { SyncSnapshot, SyncSnapshotMeta } from '../transport.ts';
import type { SectionData, SectionId } from '../../schema/types.ts';

const TEST_PASSWORD = 'super-secret-password-9876';

function sampleSnapshot(overrides: Partial<SyncSnapshot> = {}): SyncSnapshot {
  return {
    id: 'snap-001',
    createdAt: '2026-08-16T12:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '1.2.3',
      platform: 'win32',
      sectionIds: ['settings', 'providers'],
      containsSecrets: false,
    },
    sections: {
      settings: { version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 1, secrets: [] } } },
      providers: { version: 1, providers: { deepseek: { route: '/v1' } } },
    },
    ...overrides,
  };
}

interface MockRequest { method: string; url: string; headers?: Record<string, string>; body?: string; }

/** 记录请求并交给 handler 返回响应 */
function mockReq(
  calls: MockRequest[],
  handler: (m: MockRequest) => WebDavResponse | Promise<WebDavResponse>,
): WebDavRequestFn {
  return async (method, url, opts = {}) => {
    const rec: MockRequest = { method, url, headers: opts.headers, body: opts.body };
    calls.push(rec);
    return handler(rec);
  };
}

function makeCalls(): MockRequest[] {
  return [];
}

function makeOptions(overrides: Partial<WebDavTransportOptions> = {}): WebDavTransportOptions {
  return {
    baseUrl: 'https://dav.example.com/dav/config',
    username: 'alice',
    credentials: { getPassword: async () => TEST_PASSWORD },
    request: mockReq(makeCalls(), () => res(404, '')), // 默认 handler 需被覆盖
    ...overrides,
  };
}

function res(status: number, bodyText: string): WebDavResponse {
  return { status, ok: status >= 200 && status < 300, async text() { return bodyText; } };
}

/* ---------------- 构造校验 ---------------- */

test('构造：baseUrl/username/credentials 必填；非法 URL 拒绝', () => {
  assert.throws(() => new WebDavTransport({ baseUrl: '', username: 'a', credentials: { getPassword: async () => '' } } as never), /baseUrl/);
  assert.throws(() => new WebDavTransport({ baseUrl: 'not-a-url', username: 'a', credentials: { getPassword: async () => '' } } as never), /无法解析/);
  assert.throws(
    () => new WebDavTransport({ baseUrl: 'https://dav.example.com/dav', username: '', credentials: { getPassword: async () => '' } } as never),
    /username/,
  );
  assert.throws(
    () => new WebDavTransport({ baseUrl: 'https://dav.example.com/dav', username: 'a', credentials: null } as never),
    /credentials/,
  );
});

test('构造：baseUrl 带 userinfo（username:password@）→ 拒绝（安全性）', () => {
  assert.throws(
    () => new WebDavTransport({
      baseUrl: 'https://alice:sekrit@dav.example.com/dav',
      username: 'alice',
      credentials: { getPassword: async () => '' },
    } as never),
    (err: unknown) => {
      assert.ok(err instanceof WebDavTransportError);
      assert.ok(!String((err as Error).message).includes('sekrit'), '错误消息不得泄漏 URL 内嵌密码');
      assert.match(String((err as Error).message), /userinfo|用户名|密码/);
      return true;
    },
  );
});

/* ---------------- list ---------------- */

test('list：index.json 缺失（404）→ 空列表', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    assert.equal(m.method, 'GET');
    assert.equal(m.url, 'https://dav.example.com/dav/config/dsh-config-manager/index.json');
    return res(404, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  assert.deepEqual(await t.list(), []);
});

test('list：带已存在 index → 返回按 createdAt 升序的 meta 列表', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    const metaB = computeSnapshotMeta(sampleSnapshot({ id: 'snap-b', createdAt: '2026-08-16T11:00:00.000Z' }));
    const metaA = computeSnapshotMeta(sampleSnapshot({ id: 'snap-a', createdAt: '2026-08-16T09:00:00.000Z' }));
    const metaC = computeSnapshotMeta(sampleSnapshot({ id: 'snap-c', createdAt: '2026-08-16T12:00:00.000Z' }));
    return res(200, JSON.stringify([metaB, metaA, metaC]));
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  const listed = await t.list();
  assert.deepEqual(listed.map((x) => x.id), ['snap-a', 'snap-b', 'snap-c'], '应按 createdAt 升序');
  assert.equal(listed[0]!.createdAt, '2026-08-16T09:00:00.000Z');
});

test('list：index.json 结构非法 → 抛错（清晰消息）', async () => {
  const handler = (): WebDavResponse => res(200, '{"not":"an array"}');
  const t = new WebDavTransport(makeOptions({ request: mockReq(makeCalls(), handler) }));
  await assert.rejects(t.list(), /index/i);
});

/* ---------------- upload ---------------- */

test('upload：幂等 MKCOL → PUT <id>.json → 合并写回 index.json，返回 computeSnapshotMeta', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(201, '');
    if (m.method === 'GET') return res(404, ''); // index 不存在
    if (m.method === 'PUT' && m.url.endsWith('/snap-001.json')) {
      assert.ok(m.body, '快照体应存在');
      assert.deepEqual(JSON.parse(m.body!), sampleSnapshot(), 'PUT 体应为完整快照');
      return res(201, '');
    }
    if (m.method === 'PUT' && m.url.endsWith('/index.json')) {
      const idx = JSON.parse(m.body!);
      assert.ok(Array.isArray(idx), 'index 应为数组');
      assert.equal(idx.length, 1);
      assert.equal(idx[0]!.id, 'snap-001');
      return res(201, '');
    }
    return res(405, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  const meta = await t.upload(sampleSnapshot());
  assert.deepEqual(meta, computeSnapshotMeta(sampleSnapshot()));

  // 请求顺序：MKCOL snapshots → GET index（跳过判定）→ **GET blobs-index（三态探针：index 404 时必须先
  // 自证远端没有历史内容，t66）** → PUT <id>.json → PUT index（meta 最后落盘）。
  // 注意：探针那一跳是 t66 新增的**请求顺序契约**，不是放宽断言 —— 写路径的 body/顺序断言逐字保留。
  assert.equal(calls[0]!.method, 'MKCOL', '应先创建 snapshots 集合');
  assert.equal(calls[0]!.url, 'https://dav.example.com/dav/config/dsh-config-manager/');
  assert.equal(calls[1]!.method, 'GET', '应先读 index 做快照级跳过判定');
  assert.match(calls[1]!.url, /index\.json$/);
  assert.equal(calls[2]!.method, 'GET', 'index 404 → 必须先做三态探针（t66）');
  assert.match(calls[2]!.url, /blobs-index\.json$/);
  assert.equal(calls[3]!.method, 'PUT', '再写快照文件');
  assert.match(calls[3]!.url, /snap-001\.json$/);
  assert.equal(calls[4]!.method, 'PUT', '最后写 index（meta 最后落盘）');
  assert.match(calls[4]!.url, /index\.json$/);
});

test('upload：MKCOL 405（已存在集合）→ 幂等成功', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(405, '');
    if (m.method === 'GET') return res(404, '');
    return res(201, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  const meta = await t.upload(sampleSnapshot());
  assert.equal(meta.id, 'snap-001');
});

test('upload：同 id 再上传 → index 合并（保留其他 id，替换同 id 条目）', async () => {
  const calls = makeCalls();
  const existing = [computeSnapshotMeta(sampleSnapshot({ id: 'snap-old', createdAt: '2026-08-16T01:00:00.000Z' }))];
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(405, '');
    if (m.method === 'GET') return res(200, JSON.stringify(existing));
    if (m.method === 'PUT' && m.url.endsWith('/index.json')) {
      const idx = JSON.parse(m.body!) as Array<{ id: string }>;
      const ids = idx.map((x) => x.id);
      assert.ok(ids.includes('snap-old'), '应保留旧条目');
      assert.ok(ids.includes('snap-001'), '应加入/覆盖新条目');
      assert.equal(idx.filter((x) => x.id === 'snap-001').length, 1, '同 id 不得重复');
      return res(201, '');
    }
    return res(201, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.upload(sampleSnapshot());
  await t.upload(sampleSnapshot({ createdAt: '2026-08-16T13:00:00.000Z' }));
});

test('upload 快照级跳过：同 id 且 sections hash 全等 → 跳过 PUT 快照文件与 index 写回，直接返回远端 meta', async () => {
  const calls = makeCalls();
  const remoteMeta = computeSnapshotMeta(sampleSnapshot());
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(405, '');
    if (m.method === 'GET') return res(200, JSON.stringify([remoteMeta]));
    return res(201, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  const meta = await t.upload(sampleSnapshot());
  assert.deepEqual(meta, remoteMeta, '内容全等 → 应直接返回远端 meta（含其 createdAt）');
  assert.deepEqual(calls.map((c) => c.method), ['MKCOL', 'GET'], '只应发生 MKCOL + GET index');
  assert.ok(!calls.some((c) => c.method === 'PUT'), '内容全等不得发生任何 PUT');
});

test('upload 快照级跳过：加密快照（sections 为空对象，无法明文比较）→ 必须照常上传，绝不跳过', async () => {
  const base = sampleSnapshot();
  const plain: Partial<Record<SectionId, SectionData>> = {};
  for (const [id, data] of Object.entries(base.sections)) {
    plain[id as SectionId] = data as SectionData;
  }
  const enc = { encrypted: { info: { algorithm: 'aes-256-gcm' as const, kdf: 'scrypt' as const, kdfParams: { N: 16384, r: 8, p: 1, keyLength: 32 }, salt: 'AA==', iv: 'AA==', authTag: 'AA==', version: 1 }, data: 'AA==' } };
  const encSnap = sampleSnapshot({ sections: enc });
  const remoteMeta = computeSnapshotMeta(encSnap);
  assert.deepEqual(remoteMeta.sections, {}, '加密快照 meta.sections 应为空对象（密文无法明文比较）');
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(405, '');
    if (m.method === 'GET') return res(200, JSON.stringify([remoteMeta]));
    if (m.method === 'PUT' && m.url.endsWith('/snap-001.json')) return res(201, '');
    if (m.method === 'PUT' && m.url.endsWith('/index.json')) return res(201, '');
    return res(405, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  const meta = await t.upload(encSnap);
  assert.equal(meta.id, 'snap-001');
  assert.ok(
    calls.some((c) => c.method === 'PUT' && /snap-001\.json$/.test(c.url)),
    '加密快照无法比较 → 应照常 PUT 快照文件',
  );
  assert.ok(calls.some((c) => c.method === 'PUT' && /index\.json$/.test(c.url)), '应照常写回 index');
});

test('upload 快照级跳过：同 id 但 sections hash 不同 → 照常上传并覆盖 index 条目（唯一）', async () => {
  const calls = makeCalls();
  // 远端同 id 条目内容不同（theme: light vs 本地 dark）
  const remoteMeta = computeSnapshotMeta(sampleSnapshot({
    sections: {
      settings: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 1, secrets: [] } } },
      providers: { version: 1, providers: { deepseek: { route: '/v1' } } },
    },
  }));
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(405, '');
    if (m.method === 'GET') return res(200, JSON.stringify([remoteMeta]));
    if (m.method === 'PUT' && m.url.endsWith('/snap-001.json')) return res(201, '');
    if (m.method === 'PUT' && m.url.endsWith('/index.json')) {
      const idx = JSON.parse(m.body!) as Array<{ id: string }>;
      assert.equal(idx.filter((x) => x.id === 'snap-001').length, 1, '同 id 条目应唯一（覆盖）');
      return res(201, '');
    }
    return res(405, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  const meta = await t.upload(sampleSnapshot());
  assert.equal(meta.id, 'snap-001');
  assert.ok(
    calls.some((c) => c.method === 'PUT' && /snap-001\.json$/.test(c.url)),
    '内容不同 → 应 PUT 快照文件',
  );
});

test('upload meta 最后落盘：快照文件 PUT 失败 → 绝不写 index（meta 不得先于快照落盘）', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(405, '');
    if (m.method === 'GET') return res(404, '');
    if (m.method === 'PUT' && m.url.endsWith('/snap-001.json')) return res(500, 'disk full');
    return res(201, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await assert.rejects(t.upload(sampleSnapshot()), /失败|500/);
  assert.ok(
    !calls.some((c) => c.method === 'PUT' && /index\.json$/.test(c.url)),
    '快照文件未成功 → 不得写 index（meta 最后落盘不变量）',
  );
});

/* ---------------- sectionsEqual 纯函数 ---------------- */

test('sectionsEqual：全等 → true；键/值任一不同 → false；本地为空（加密）→ false', () => {
  const a = computeSnapshotMeta(sampleSnapshot());
  const same = computeSnapshotMeta(sampleSnapshot());
  const diff = computeSnapshotMeta(sampleSnapshot({
    sections: {
      settings: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 1, secrets: [] } } },
      providers: { version: 1, providers: { deepseek: { route: '/v1' } } },
    },
  }));
  const fewer = computeSnapshotMeta(sampleSnapshot({
    sections: {
      settings: { version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 1, secrets: [] } } },
    },
  }));
  assert.equal(sectionsEqual(a, same), true, '内容全等 → true');
  assert.equal(sectionsEqual(a, diff), false, '值不同 → false');
  assert.equal(sectionsEqual(a, fewer), false, '键集合不同 → false');
  // 本地为空对象（加密快照 meta）→ 无法比较 → false
  const empty: SyncSnapshotMeta = { ...a, sections: {} };
  assert.equal(sectionsEqual(a, empty), false, '本地为空 → false（加密快照必须上传）');
  assert.equal(sectionsEqual(empty, empty), false, '双方为空 → 仍 false（无法比较）');
});

/* ---------------- download ---------------- */

test('download：GET <id>.json 解析成 SyncSnapshot（roundtrip 一致）', async () => {
  const calls = makeCalls();
  const snap = sampleSnapshot();
  const handler = (m: MockRequest): WebDavResponse => {
    assert.equal(m.method, 'GET');
    assert.equal(m.url, 'https://dav.example.com/dav/config/dsh-config-manager/snap-001.json');
    return res(200, JSON.stringify(snap));
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  assert.deepEqual(await t.download('snap-001'), snap);
});

test('download：不存在的 id（404）→ 抛错（契约），消息含 id', async () => {
  const handler = (): WebDavResponse => res(404, '');
  const t = new WebDavTransport(makeOptions({ request: mockReq(makeCalls(), handler) }));
  await assert.rejects(
    t.download('missing-001'),
    (err: unknown) => {
      assert.ok(err instanceof WebDavTransportError);
      assert.match(err.message, /missing-001/);
      assert.match(err.message, /不存在/);
      return true;
    },
  );
});

test('回归：含文件分区（Uint8Array）的快照经 JSON 往返字节无损——PUT 存 base64、GET 还原 Uint8Array', async () => {
  const snap: SyncSnapshot = {
    ...sampleSnapshot(),
    sections: {
      ...sampleSnapshot().sections,
      skills: {
        version: 1,
        files: [
          { relativePath: 'coding.md', data: new Uint8Array(Buffer.from('# Coding\n', 'utf8')), contentHash: 'h1' },
          { relativePath: 'sub/notes.txt', data: new Uint8Array(Buffer.from('hello world', 'utf8')), contentHash: 'h2' },
        ],
      },
    },
  };
  let uploadedBody = '';
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'MKCOL') return res(201, '');
    if (m.method === 'PUT' && m.url.endsWith('/snap-001.json')) {
      uploadedBody = m.body ?? '';
      return res(201, '');
    }
    if (m.method === 'PUT' && m.url.endsWith('/index.json')) return res(201, '');
    if (m.method === 'GET') return res(404, '');
    return res(405, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.upload(snap);
  // PUT 体必须是二进制安全形态：data 为 base64 标记对象而非数字索引对象
  const parsed = JSON.parse(uploadedBody) as { sections: { skills: { files: Array<{ data: unknown }> } } };
  const f0 = parsed.sections.skills.files[0]!.data as { $bin?: string };
  assert.equal(typeof f0.$bin, 'string', '文件 data 应为 { $bin: base64 }');
  assert.ok(!/\"0\"\s*:/.test(uploadedBody), '不得出现数字索引对象（Uint8Array 直序列化）');

  // download：远端返回该 body → 还原为 Uint8Array，字节无损
  const calls2 = makeCalls();
  const handler2 = (m: MockRequest): WebDavResponse => {
    if (m.method === 'GET') return res(200, uploadedBody);
    return res(405, '');
  };
  const t2 = new WebDavTransport(makeOptions({ request: mockReq(calls2, handler2) }));
  const roundtrip = await t2.download('snap-001');
  const files = (roundtrip.sections as { skills: { files: Array<{ data: Uint8Array; relativePath: string; contentHash?: string }> } }).skills.files;
  assert.ok(files[0]!.data instanceof Uint8Array, '还原后 data 必须是 Uint8Array（此前是普通对象 → Buffer.from 报错）');
  assert.equal(Buffer.from(files[0]!.data).toString('utf8'), '# Coding\n');
  assert.equal(Buffer.from(files[1]!.data).toString('utf8'), 'hello world');
  assert.equal(files[1]!.relativePath, 'sub/notes.txt');
  assert.equal(roundtrip.id, 'snap-001');
});

/* ---------------- delete ---------------- */

test('delete：DELETE <id>.json + 摘除 index 条目并写回', async () => {
  const calls = makeCalls();
  const existing = [
    computeSnapshotMeta(sampleSnapshot({ id: 'snap-keep', createdAt: '2026-08-16T01:00:00.000Z' })),
    computeSnapshotMeta(sampleSnapshot({ id: 'snap-del', createdAt: '2026-08-16T02:00:00.000Z' })),
  ];
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'DELETE') {
      assert.equal(m.url, 'https://dav.example.com/dav/config/dsh-config-manager/snap-del.json');
      return res(204, '');
    }
    if (m.method === 'GET') return res(200, JSON.stringify(existing));
    if (m.method === 'PUT' && m.url.endsWith('/index.json')) {
      const idx = JSON.parse(m.body!) as Array<{ id: string }>;
      assert.deepEqual(idx.map((x) => x.id), ['snap-keep'], '应从 index 摘除被删条目');
      return res(201, '');
    }
    return res(204, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.delete('snap-del');
});

test('delete：文件不存在（404）→ 视为成功，仍写回聚合 index', async () => {
  const calls = makeCalls();
  const existing = [computeSnapshotMeta(sampleSnapshot({ id: 'snap-del', createdAt: '2026-08-16T02:00:00.000Z' }))];
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'DELETE') return res(404, '');
    if (m.method === 'GET') return res(200, JSON.stringify(existing));
    if (m.method === 'PUT') return res(201, '');
    return res(404, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.delete('snap-del'); // 不抛错
  assert.ok(calls.some((c) => c.method === 'PUT' && /index\.json$/.test(c.url)), '应写回 index');
});

test('delete：快照与 index 都不存在 → 静默成功（无 PUT 写回）', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'GET') return res(404, '');
    if (m.method === 'DELETE') return res(404, '');
    return res(404, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.delete('never-existed');
  assert.ok(!calls.some((c) => c.method === 'PUT'), '无 index 变更时不应写回');
});

/* ---------------- 认证 ---------------- */

test('认证：请求带 Authorization: Basic base64(username:password)', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'GET') return res(404, '');
    return res(201, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.list();
  const req = calls[0]!;
  const expected = 'Basic ' + Buffer.from(`alice:${TEST_PASSWORD}`).toString('base64');
  assert.equal(req.headers?.['Authorization'], expected);
  // Authorization 值本身不含明文 password
  assert.ok(!String(req.headers?.['Authorization']).includes(TEST_PASSWORD));
});

/* ---------------- 安全性：错误脱敏 / 密码不泄漏 ---------------- */

test('安全：错误消息脱敏——服务器错误文本含 password → 抛出消息替换为 [REDACTED]', async () => {
  const calls = makeCalls();
  const handler = (): WebDavResponse => res(401, `auth failed with ${TEST_PASSWORD} in body`);
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await assert.rejects(
    t.list(),
    (err: unknown) => {
      const msg = String((err as Error).message);
      assert.ok(!msg.includes(TEST_PASSWORD), `错误消息泄漏 password: ${msg}`);
      assert.match(msg, /\[REDACTED\]/);
      return true;
    },
  );
});

test('安全：password 永不进入 URL/错误——要求头为 base64 Basic，明文 password 不出现于任何请求 URL 或抛错消息', async () => {
  const calls = makeCalls();
  const handler = (m: MockRequest): WebDavResponse => {
    if (m.method === 'GET') return res(404, '');
    return res(201, '');
  };
  const t = new WebDavTransport(makeOptions({ request: mockReq(calls, handler) }));
  await t.list();
  const header = String(calls[0]!.headers?.['Authorization']);
  // 要求头为标准 Basic base64（user:password），且 header 值本身不含明文 password
  assert.match(header, /^Basic [A-Za-z0-9+/=]+$/);
  assert.ok(!header.includes(TEST_PASSWORD), 'header 不应含明文 password');
  // 任何请求 URL 都不含明文 password
  for (const c of calls) assert.ok(!c.url.includes(TEST_PASSWORD), `URL 泄漏 password: ${c.url}`);
});

/* ---------------- 超时 ---------------- */

test('超时：注入 request 抛超时 → 归一为带 method/url/timeout 的消息', async () => {
  const t = new WebDavTransport(makeOptions({
    baseUrl: 'https://dav.example.com/dav/config',
    username: 'alice',
    credentials: { getPassword: async () => TEST_PASSWORD },
    request: async (method, url) => {
      const e = new Error(`fetch timed out after 5000ms`);
      (e as Error & { name: string }).name = 'TimeoutError';
      throw e;
    },
  }));
  await assert.rejects(
    t.list(),
    (err: unknown) => {
      assert.ok(err instanceof WebDavTransportError);
      assert.match(err.message, /超时|timeout/i);
      assert.ok(err.message.includes('GET'));
      return true;
    },
  );
});

/* ---------------- 快照 id 安全 ---------------- */

test('快照 id 安全：非法 id（路径穿越/特殊字符）→ upload/download/delete 均拒绝', async () => {
  const t = new WebDavTransport(makeOptions({ request: mockReq(makeCalls(), () => res(404, '')) }));
  for (const bad of ['../evil', 'a/b', 'a\\b', '.', '..', 'snap\ninject', 'index']) {
    await assert.rejects(t.upload(sampleSnapshot({ id: bad })), /非法快照 id/);
    await assert.rejects(t.download(bad), /非法快照 id/);
    await assert.rejects(t.delete(bad), /非法快照 id/);
  }
});

/* ---------------- 重定向跟随（端到端：真实 HTTP 服务器 + 默认 request） ---------------- */
/**
 * 背景（issue #25）：123pan 等网盘 WebDAV 把文件下载 GET 一律 302 到带时效签名的 CDN 直链
 * （跨源）；旧实现不跟随 3xx，所有同步（list/push/pull 都先读 index.json）直接失败。
 * 下面用本地回环服务器模拟，走默认 request（不注入 mock），验证：
 * - 302 GET → 200：list 正常解析索引（123pan 场景）
 * - 301/302/307/308 保持方法；303 → GET 并丢弃请求体
 * - 相对 Location 解析；同源保留 Authorization；跨源剥离 Authorization
 * - 跳数上限：302 循环 → 抛 WebDavTransportError（归一消息）
 * - 非跟随 3xx（如 300）按失败处理
 */

interface ServerRec { method: string; url: string; headers: http.IncomingHttpHeaders; body: string; }

/** 起一个 127.0.0.1:<随机端口> 的本地 HTTP 服务器，handler(req,res,rec) 记录请求 */
function startTestServer(
  handler: (rec: ServerRec, res: http.ServerResponse) => void,
): Promise<{ server: Server; port: number }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const rec: ServerRec = {
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        };
        try {
          handler(rec, res);
        } catch (err) {
          res.statusCode = 500;
          res.end(String((err as Error).message));
        }
      });
    });
    server.on('error', rejectPromise);
    // 随机端口（0 = 系统分配）
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        rejectPromise(new Error('无法获取测试服务器端口'));
        return;
      }
      resolvePromise({ server, port: addr.port });
    });
  });
}

/** 记录 Rec 的服务器变体：返回 recs（测试断言语） */
function startRecordingServer(
  handler: (rec: ServerRec, res: http.ServerResponse) => void,
): Promise<{ server: Server; port: number; recs: ServerRec[] }> {
  const recs: ServerRec[] = [];
  return new Promise((resolvePromise, rejectPromise) => {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.from(c)));
      req.on('end', () => {
        const rec: ServerRec = {
          method: req.method ?? '',
          url: req.url ?? '',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        };
        recs.push(rec);
        try {
          handler(rec, res);
        } catch (err) {
          res.statusCode = 500;
          res.end(String((err as Error).message));
        }
      });
    });
    server.on('error', rejectPromise);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        rejectPromise(new Error('无法获取测试服务器端口'));
        return;
      }
      resolvePromise({ server, port: addr.port, recs });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolvePromise) => {
    server.close(() => resolvePromise());
  });
}

/** WebDAVTransport 走默认 request：真实网络 + 默认重定向跟随 */
function makeRealTransport(baseUrl: string): WebDavTransport {
  return new WebDavTransport({
    baseUrl,
    username: 'alice',
    credentials: { getPassword: async () => TEST_PASSWORD },
    timeoutMs: 10_000,
  });
}

test('重定向：GET index.json 302 → 200（同源，123pan 场景）→ list 正常解析', async () => {
  const meta = computeSnapshotMeta(sampleSnapshot());
  const { server, port } = await startTestServer((rec, res) => {
    assert.equal(rec.method, 'GET');
    if (rec.url === '/dav/dsh-config-manager/index.json') {
      res.writeHead(302, { Location: '/dl/index.json?sig=abc' }); // 相对 Location
      res.end();
      return;
    }
    if (rec.url === '/dl/index.json?sig=abc') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([meta]));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  try {
    const t = makeRealTransport(`http://127.0.0.1:${port}/dav`);
    const listed = await t.list();
    assert.deepEqual(listed.map((x) => x.id), ['snap-001'], '302 跟随后应解析出索引');
  } finally {
    await closeServer(server);
  }
});

test('重定向：GET 跨源 302 → 目标请求不带 Authorization（CDN 直链泄露隔离）', async () => {
  // 源服务器：index.json → 302 到目标服务器（不同端口 = 跨源）
  const target = await startRecordingServer((rec, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
  try {
    const { server: sourceServer, port: sourcePort } = await startTestServer((rec, res) => {
      assert.equal(rec.method, 'GET');
      res.writeHead(302, { Location: `http://127.0.0.1:${target.port}/cdn/index.json?sig=xyz` });
      res.end();
    });
    try {
      const t = makeRealTransport(`http://127.0.0.1:${sourcePort}/dav`);
      await t.list();
      assert.equal(target.recs.length, 1, '目标服务器应收到一次请求');
      const rec = target.recs[0]!;
      assert.equal(rec.headers.authorization, undefined, '跨源重定向必须剥离 Authorization');
      assert.ok(!rec.url.includes(TEST_PASSWORD), 'URL 不得含凭据');
    } finally {
      await closeServer(sourceServer);
    }
  } finally {
    await closeServer(target.server);
  }
});

test('重定向：同源 302 → 保留 Authorization（服务器可能按 Basic 认证续用）', async () => {
  const { server, port, recs } = await startRecordingServer((rec, res) => {
    assert.equal(rec.method, 'GET');
    if (rec.url === '/dav/dsh-config-manager/index.json') {
      res.writeHead(302, { Location: '/dav/dsh-config-manager/index2.json' });
      res.end();
      return;
    }
    if (rec.url === '/dav/dsh-config-manager/index2.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('[]');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  try {
    const t = makeRealTransport(`http://127.0.0.1:${port}/dav`);
    await t.list();
    const redirectTarget = recs.find((r) => r.url.includes('index2.json'));
    assert.ok(redirectTarget, '应发生第二次 GET（重定向目标）');
    assert.ok(
      redirectTarget!.headers.authorization,
      '同源重定向应保留 Authorization（Basic 认证续用）',
    );
  } finally {
    await closeServer(server);
  }
});

test('重定向：PUT 302（同源）→ 保持方法与请求体（WebDAV upload 全流程）', async () => {
  const { server, port, recs } = await startRecordingServer((rec, res) => {
    if (rec.method === 'MKCOL') {
      res.writeHead(201);
      res.end();
      return;
    }
    if (rec.method === 'GET') {
      res.writeHead(404);
      res.end();
      return;
    }
    if (rec.method === 'PUT' && rec.url.startsWith('/dav/dsh-config-manager/snap-001.json')) {
      if (!rec.url.includes('hop=2')) {
        // 302 到同源（含 query 的绝对路径）→ 必须保持 PUT + 完整 body
        res.writeHead(302, { Location: rec.url + '?hop=2' });
        res.end();
        return;
      }
      res.writeHead(201);
      res.end();
      return;
    }
    if (rec.method === 'PUT' && rec.url.endsWith('/index.json')) {
      res.writeHead(201);
      res.end();
      return;
    }
    res.writeHead(405);
    res.end();
  });
  try {
    const t = makeRealTransport(`http://127.0.0.1:${port}/dav`);
    await t.upload(sampleSnapshot());
    const snapPuts = recs.filter(
      (r) => r.method === 'PUT' && r.url.startsWith('/dav/dsh-config-manager/snap-001.json'),
    );
    assert.ok(snapPuts.length >= 2, '302 后应重发 PUT');
    for (const p of snapPuts) {
      assert.equal(p.method, 'PUT', '302 必须保持 PUT 方法');
      assert.ok(p.body.length > 0, '302 必须保持请求体');
      assert.deepEqual(JSON.parse(p.body), sampleSnapshot(), '重发体应为完整快照');
    }
  } finally {
    await closeServer(server);
  }
});

test('重定向：303（非 GET）→ 降级为 GET 并丢弃请求体', async () => {
  const { server, port, recs } = await startRecordingServer((rec, res) => {
    if (rec.method === 'MKCOL') {
      res.writeHead(201);
      res.end();
      return;
    }
    if (rec.method === 'GET' && rec.url.endsWith('/index.json')) {
      res.writeHead(404);
      res.end();
      return;
    }
    if (rec.method === 'PUT' && rec.url.startsWith('/dav/dsh-config-manager/snap-001.json')) {
      if (!rec.url.includes('see-other')) {
        // 303 See Other：非 GET 方法必须降级为 GET（语义：结果已在别处）
        res.writeHead(303, { Location: '/dav/dsh-config-manager/snap-001.json?see-other=1' });
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
      return;
    }
    if (rec.method === 'PUT' && rec.url.endsWith('/index.json')) {
      res.writeHead(201);
      res.end();
      return;
    }
    if (rec.method === 'GET' && rec.url.includes('see-other=1')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('"ok"');
      return;
    }
    res.writeHead(405);
    res.end();
  });
  try {
    const t = makeRealTransport(`http://127.0.0.1:${port}/dav`);
    await t.upload(sampleSnapshot());
    const firstPut = recs.find(
      (r) => r.method === 'PUT' && r.url.startsWith('/dav/dsh-config-manager/snap-001.json') && !r.url.includes('see-other'),
    );
    assert.ok(firstPut, '首次请求应为 PUT（带完整 body）');
    assert.ok(firstPut!.body.length > 0, '303 前 PUT 应携带请求体');
    // 303 目标请求：方法降级为 GET、无请求体、无 Content-Length
    const degraded = recs.find((r) => r.url.includes('see-other=1'));
    assert.ok(degraded, '应发生 303 目标请求');
    assert.equal(degraded!.method, 'GET', '303（原 PUT）后必须降级为 GET');
    assert.equal(degraded!.body, '', '降级请求不得携带原始 body');
    assert.equal(degraded!.headers['content-length'], undefined, '降级 GET 不得带 Content-Length');
  } finally {
    await closeServer(server);
  }
});

test('重定向：302 循环（同源）→ 超 5 跳上限抛 WebDavTransportError（归一消息）', async () => {
  const { server, port } = await startTestServer((rec, res) => {
    res.writeHead(302, { Location: '/loop' });
    res.end();
  });
  try {
    const t = makeRealTransport(`http://127.0.0.1:${port}/dav`);
    await assert.rejects(
      t.list(),
      (err: unknown) => {
        assert.ok(err instanceof WebDavTransportError);
        assert.match(err.message, /重定向|redirect/i);
        assert.match(err.message, /5/);
        return true;
      },
    );
  } finally {
    await closeServer(server);
  }
});

test('重定向：300（非跟随 3xx）→ 按失败处理（明确报 HTTP 状态）', async () => {
  const { server, port } = await startTestServer((rec, res) => {
    res.writeHead(300, { Location: '/nowhere' });
    res.end('multiple choices');
  });
  try {
    const t = makeRealTransport(`http://127.0.0.1:${port}/dav`);
    await assert.rejects(
      t.list(),
      (err: unknown) => {
        assert.ok(err instanceof WebDavTransportError);
        assert.match(err.message, /300/);
        return true;
      },
    );
  } finally {
    await closeServer(server);
  }
});
/* ---------------- t24：统一错误面 / 超时口径 / 幂等读重试 ---------------- */

test('t24：超时口径统一——默认取共用 DEFAULT_SYNC_TIMEOUT_MS（不收紧），可注入覆盖', async () => {
  const seen: number[] = [];
  const t1 = new WebDavTransport(makeOptions({
    request: async (_m, _u, opts) => { seen.push(opts?.timeoutMs ?? -1); return res(404, ''); },
  }));
  await t1.list();
  assert.equal(seen[0], DEFAULT_SYNC_TIMEOUT_MS, 'webdav 通道默认超时 = 两条通道共用常量');
  assert.ok(DEFAULT_SYNC_TIMEOUT_MS >= 120_000, '统一不得收紧（原值 120s）');
  const seen2: number[] = [];
  const t2 = new WebDavTransport(makeOptions({
    timeoutMs: 5000,
    request: async (_m, _u, opts) => { seen2.push(opts?.timeoutMs ?? -1); return res(404, ''); },
  }));
  await t2.list();
  assert.equal(seen2[0], 5000, '宿主注入的 timeoutMs 必须生效');
});

test('t24：幂等读（list）遇 503 → 指数退避重试后成功', async () => {
  const calls = makeCalls();
  let gets = 0;
  const meta = computeSnapshotMeta(sampleSnapshot());
  const t = new WebDavTransport(makeOptions({
    retry: { attempts: 3, baseDelayMs: 1, sleep: async () => {} },
    request: mockReq(calls, () => {
      gets += 1;
      return gets === 1 ? res(503, 'busy') : res(200, JSON.stringify([meta]));
    }),
  }));
  const listed = await t.list();
  assert.deepEqual(listed.map((m) => m.id), ['snap-001'], '重试后应解析出索引');
  assert.equal(calls.length, 2, '第一次 503 → 重试一次即成功');
});

test('t24：幂等读（download）遇 429（限流）→ 重试后成功', async () => {
  const snap = sampleSnapshot();
  let gets = 0;
  const t = new WebDavTransport(makeOptions({
    retry: { attempts: 3, baseDelayMs: 1, sleep: async () => {} },
    request: mockReq(makeCalls(), (m) => {
      if (m.method === 'GET') {
        gets += 1;
        return gets === 1 ? res(429, 'slow down') : res(200, JSON.stringify(snap));
      }
      return res(404, '');
    }),
  }));
  const got = await t.download('snap-001');
  assert.equal(got.id, 'snap-001');
  assert.equal(gets, 2, '429 与 5xx 同级可重试');
});

test('t24：重试耗尽后上抛带分类的错误（server / retryable / status），尝试次数 = attempts', async () => {
  let gets = 0;
  const t = new WebDavTransport(makeOptions({
    retry: { attempts: 3, baseDelayMs: 1, sleep: async () => {} },
    request: mockReq(makeCalls(), () => { gets += 1; return res(500, 'boom'); }),
  }));
  await assert.rejects(t.list(), (err: unknown) => {
    assert.ok(err instanceof WebDavTransportError, '仍必须是 WebDavTransportError');
    assert.ok(err instanceof SyncTransportError, 'WebDavTransportError 必须继承统一基类');
    assert.equal(err.kind, 'server');
    assert.equal(err.retryable, true);
    assert.equal(err.status, 500);
    return true;
  });
  assert.equal(gets, 3, 'attempts=3 → 恰好 3 次尝试');
});

test('t24：不可重试（401 鉴权失败）→ 只尝试一次且分类 auth', async () => {
  let gets = 0;
  const t = new WebDavTransport(makeOptions({
    retry: { attempts: 5, baseDelayMs: 1, sleep: async () => {} },
    request: mockReq(makeCalls(), () => { gets += 1; return res(401, 'denied'); }),
  }));
  await assert.rejects(t.list(), (err: unknown) => {
    assert.ok(err instanceof SyncTransportError);
    assert.equal(err.kind, 'auth');
    assert.equal(err.retryable, false);
    assert.equal(err.status, 401);
    return true;
  });
  assert.equal(gets, 1, '鉴权失败重试无意义 → 不重试');
});

test('t24：请求层网络异常（ECONNRESET）→ 归一为 network 分类并重试', async () => {
  let n = 0;
  const t = new WebDavTransport(makeOptions({
    retry: { attempts: 3, baseDelayMs: 1, sleep: async () => {} },
    request: async () => {
      n += 1;
      if (n === 1) throw new Error('read ECONNRESET');
      return res(404, '');
    },
  }));
  assert.deepEqual(await t.list(), [], '重试后应成功返回空索引');
  assert.equal(n, 2, '连接重置 → 重试一次');
});

test('t24：写操作（upload）绝不重试——PUT 快照 503 只尝试一次（避免留孤儿文件）', async () => {
  const calls = makeCalls();
  let putSnap = 0;
  const t = new WebDavTransport(makeOptions({
    retry: { attempts: 5, baseDelayMs: 1, sleep: async () => {} },
    request: mockReq(calls, (m) => {
      if (m.method === 'MKCOL') return res(201, '');
      if (m.method === 'GET') return res(404, '');
      if (m.method === 'PUT') { putSnap += 1; return res(503, 'busy'); }
      return res(404, '');
    }),
  }));
  await assert.rejects(t.upload(sampleSnapshot()), (err: unknown) => {
    assert.ok(err instanceof SyncTransportError);
    assert.equal(err.kind, 'server', '503 → 分类为可重试的 server（分类可见）');
    assert.equal(err.retryable, true);
    return true;
  });
  assert.equal(putSnap, 1, '写操作绝不重试（即使 attempts=5；PUT 快照与 PUT index 之间失败会留孤儿）');
});



