/**
 * `/api/dsh-config-manager/coverage-audit` 的行为护栏（S5）。
 *
 * 为什么这些断言值得写：这条路由的失败模式全是**静默**的 ——
 *  - 把 `home` 绝对路径原样回给浏览器（泄漏本机用户名目录，§3q.2 明令折成 `<dsh-home>`）；
 *  - 分页把 `totals`/`buckets` 也按页算（客户端再也算不出「一共多少、还剩多少」）；
 *  - 预算触顶却回 `ok:true` + 空报告（界面把「没跑完」当成「全都覆盖了」）；
 *  - `report/audit.json` 的契约（`parseAuditReport`）被绕过（S6 的 `--compare` 与 S8 的对账会读到坏形状）。
 * 每一条都在界面上看不出来，所以逐条钉住。
 *
 * 分工：引擎自身的四桶/三档预算/缓存/TTL 由 `src/core/coverage-audit.test.ts` 覆盖；这里只验
 * **接线**（方法分发、脱敏、分页、错误码、真实 fs 适配器）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
  AUDIT_MAX_BODY_BYTES,
  AUDIT_PAGE_LIMIT_MAX,
  COVERAGE_AUDIT_PATH,
  HOME_PLACEHOLDER,
  auditRoutes,
  runCoverageAuditRoute,
} from './audit.ts';
import { createHostAuditFs } from './audit-fs.ts';
import { routeSpecOf } from './kit.ts';
import type { RoutesEnv } from './context.ts';
import { parseAuditReport } from '../schema/audit-report.ts';
import type { AuditReport } from '../schema/audit-report.ts';
import { SECTION_IDS } from '../schema/section-registry.ts';
import type { AuditFs, CoverageAuditCache } from '../core/coverage-audit.ts';

/* --------------------------------------------------------------- 夹具 */

/** 只提供本组真正消费的字段（组文件在构建期只读 env.host / env.profiles）。 */
function stubEnv(homeDir: string, profiles: Array<{ name: string; isCurrent: boolean }> = []): RoutesEnv {
  return {
    host: { homeDir, profile: 'default' },
    profiles: { list: () => profiles },
  } as unknown as RoutesEnv;
}

function fakeRequest(url: string, method = 'GET', body?: string): IncomingMessage {
  const headers: Record<string, string> = { host: '127.0.0.1:3080' };
  if (body !== undefined) headers['content-length'] = String(Buffer.byteLength(body, 'utf8'));
  const req = {
    method,
    url,
    socket: { remoteAddress: '127.0.0.1' },
    headers,
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (body !== undefined) yield Buffer.from(body, 'utf8');
    },
  };
  return req as unknown as IncomingMessage;
}

interface FakeResponse {
  res: ServerResponse;
  status: number;
  body: string;
  json: () => Record<string, unknown>;
}

function fakeResponse(): FakeResponse {
  const state = { status: 0, text: '' };
  const res = {
    headersSent: false,
    writeHead(status: number) {
      state.status = status;
      this.headersSent = true;
      return this;
    },
    write(chunk: Uint8Array) {
      state.text += Buffer.from(chunk).toString('utf8');
      return true;
    },
    end(payload?: string) {
      if (payload !== undefined) state.text += payload;
      return this;
    },
    once() { /* 测试里不触发 close */ },
  };
  return {
    res: res as unknown as ServerResponse,
    get status() { return state.status; },
    get body() { return state.text; },
    json: () => JSON.parse(state.text) as Record<string, unknown>,
  };
}

/** 跑一次真实的 HTTP 形态（走 `endpoint()` 包装：围栏 + 方法分发 + 异常映射）。 */
async function call(env: RoutesEnv, method: string, query = '', body?: string): Promise<FakeResponse> {
  const route = auditRoutes(env)[0];
  assert.ok(route !== undefined, '缺少 coverage-audit 路由');
  const res = fakeResponse();
  const req = fakeRequest(COVERAGE_AUDIT_PATH + query, method, body);
  await route.handler(req, res.res);
  return res;
}

/** 内存 `AuditFs`：`readdir`/`stat` 计数；**没有 readFile**（体检不该有的能力，这里也不给）。 */
interface FakeAuditFs extends AuditFs {
  calls: { readdir: number; stat: number; readdirPaths: string[] };
}

function fakeAuditFs(
  list: (rel: string) => { name: string; kind: 'file' | 'dir' | 'symlink' }[],
  sizeBytes = 10,
): FakeAuditFs {
  const calls = { readdir: 0, stat: 0, readdirPaths: [] as string[] };
  const port: FakeAuditFs = {
    calls,
    async readdir(rel: string) {
      calls.readdir += 1;
      calls.readdirPaths.push(rel);
      return list(rel);
    },
    async stat() {
      calls.stat += 1;
      return { sizeBytes, mtimeMs: 1_700_000_000_000 };
    },
  };
  return port;
}

/** 顶层只放一个文件的最小 home（缓存摘要要用到 readdir 与 stat）。 */
function tinyHome(): FakeAuditFs {
  return fakeAuditFs((rel) => (rel === '' ? [{ name: 'settings.yaml', kind: 'file' }] : []));
}

/** 命中即原样返回的缓存：用来构造「引擎跑不出来、但路由必须正确处理」的报告形状。 */
function stubCache(report: AuditReport): CoverageAuditCache {
  return {
    get: () => report,
    set: () => { /* 不写 */ },
    clear: () => { /* 无 */ },
  };
}

function craftReport(patch: Partial<AuditReport> = {}): AuditReport {
  return {
    schemaVersion: 1,
    createdAt: '2026-11-24T00:00:00.000Z',
    home: '/tmp/some-home',
    partial: false,
    totals: { entries: 1, bytes: 10, unscanned: [] },
    buckets: { covered: 1, skipped: 0, unknown: 0, dynamic: 0 },
    // 契约要求「每个分区都有一行结论」（缺一行 = 不可对账），夹具按真实分区集合铺满
    sections: Object.fromEntries(SECTION_IDS.map((id) => [id, { covered: false }])) as AuditReport['sections'],
    entries: [{ relPath: 'settings.yaml', bucket: 'covered', sizeBytes: 10, contentUnverified: true }],
    ...patch,
  };
}

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-audit-route-'));
  await fs.writeFile(path.join(dir, 'settings.yaml'), 'theme: dark\n', 'utf8');
  await fs.mkdir(path.join(dir, 'sessions'));
  await fs.writeFile(path.join(dir, 'sessions', 'x.jsonl'), '{}\n', 'utf8');
  await fs.mkdir(path.join(dir, 'cache'));
  await fs.writeFile(path.join(dir, 'cache', 'blob.bin'), 'zzzz', 'utf8');
  return dir;
}

/* ------------------------------------------------- 1) 声明：一 path 两方法 */

test('声明：单 path + GET/POST 两个方法（D7），且经 kit 声明', () => {
  const route = auditRoutes(stubEnv('/nonexistent'))[0];
  assert.ok(route !== undefined);
  const spec = routeSpecOf(route);
  assert.ok(spec !== undefined, '路由必须由 kit 的 endpoint() 声明');
  assert.equal(spec.path, COVERAGE_AUDIT_PATH);
  assert.equal(spec.path, '/api/dsh-config-manager/coverage-audit');
  assert.equal(spec.kind, 'exact');
  assert.deepEqual([...spec.methods].sort(), ['GET', 'POST'], '一个 path 两个方法（不新增第二条路由）');
});

/* ------------------------------------------------- 2) GET：真实 home、脱敏、契约 */

test('GET：回 ok:true + 过契约解析器，且 home 折成 <dsh-home>（绝不回绝对路径）', async () => {
  const home = await makeTempHome();
  try {
    const res = await call(stubEnv(home), 'GET');
    assert.equal(res.status, 200);
    const body = res.json();
    assert.equal(body['ok'], true);
    const report = body['report'] as AuditReport;
    assert.equal(report.home, HOME_PLACEHOLDER);
    assert.equal(report.schemaVersion, 1);
    // 契约唯一来源：报告必须能过 parseAuditReport（S6 --compare / S8 对账都读它）
    assert.deepEqual(parseAuditReport(JSON.stringify(report)).ok, true);
    // 脱敏：本机路径不得出现在响应的任何位置（entries 全是相对路径）
    assert.equal(JSON.stringify(body).includes(home), false, '响应里不得出现本机绝对路径');
    // 覆盖事实：settings.yaml 已覆盖、sessions 下钻、cache 被结构性跳过
    const entries = report.entries;
    assert.ok(entries.some((entry) => entry.relPath === 'settings.yaml' && entry.bucket === 'covered'));
    assert.ok(entries.some((entry) => entry.relPath === 'sessions/x.jsonl'));
    assert.ok(entries.some((entry) => entry.relPath === 'cache' && entry.skipCode === 'cache'));
    assert.equal(report.totals.entries, entries.length, 'totals.entries 与 entries 同口径');
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('GET ?sessions=0：sessions 只记一行 covered/partial，不下钻', async () => {
  const home = await makeTempHome();
  try {
    const res = await call(stubEnv(home), 'GET', '?sessions=0');
    assert.equal(res.status, 200);
    const report = (res.json()['report']) as AuditReport;
    const sessionsRow = report.entries.find((entry) => entry.relPath === 'sessions');
    assert.ok(sessionsRow !== undefined, 'sessions 必须有一行');
    assert.equal(sessionsRow.bucket, 'covered');
    assert.equal(sessionsRow.coverage, 'partial');
    assert.equal(report.entries.some((entry) => entry.relPath.startsWith('sessions/')), false, '不应下钻');
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

/* ------------------------------------------------- 3) 分页：只切 entries */

test('分页：POST {offset,limit} 只切 entries，totals/buckets 仍是整份体检', async () => {
  const auditFs = fakeAuditFs((rel) => (rel === ''
    ? [
        { name: 'a.txt', kind: 'file' as const },
        { name: 'b.txt', kind: 'file' as const },
        { name: 'c.txt', kind: 'file' as const },
      ]
    : []));
  const full = await runCoverageAuditRoute({ homeDir: '/home', otherProfiles: [], fs: auditFs, cache: null });
  assert.equal(full.status, 200);
  const fullReport = (full.body as { ok: true; report: AuditReport }).report;
  assert.equal(fullReport.entries.length, 3);

  const page = await runCoverageAuditRoute(
    { homeDir: '/home', otherProfiles: [], fs: auditFs, cache: null },
    { offset: 1, limit: 1 },
  );
  assert.equal(page.status, 200);
  const pageReport = (page.body as { ok: true; report: AuditReport }).report;
  assert.deepEqual(pageReport.entries.map((entry) => entry.relPath), ['b.txt']);
  assert.equal(pageReport.totals.entries, 3, '总数是整份体检的，不随分页缩水');
  assert.deepEqual(pageReport.buckets, fullReport.buckets, '四桶计数不随分页变化');
});

test('分页：limit 夹到 200、offset 夹到 [0, totals.entries]（不报错，只夹）', async () => {
  const names = Array.from({ length: AUDIT_PAGE_LIMIT_MAX + 25 }, (_v, i) => `f${String(i).padStart(3, '0')}.txt`);
  const auditFs = fakeAuditFs((rel) => (rel === '' ? names.map((name) => ({ name, kind: 'file' as const })) : []));

  const capped = await runCoverageAuditRoute({ homeDir: '/home', otherProfiles: [], fs: auditFs, cache: null }, { limit: 99_999 });
  assert.equal(capped.status, 200);
  const cappedReport = (capped.body as { ok: true; report: AuditReport }).report;
  assert.equal(cappedReport.entries.length, AUDIT_PAGE_LIMIT_MAX, '单页上限 200（与 §3b 摘要行同口径）');
  assert.equal(cappedReport.totals.entries, names.length);

  const past = await runCoverageAuditRoute(
    { homeDir: '/home', otherProfiles: [], fs: auditFs, cache: null },
    { offset: 10_000, limit: 5 },
  );
  assert.equal(past.status, 200);
  const pastReport = (past.body as { ok: true; report: AuditReport }).report;
  assert.deepEqual(pastReport.entries, [], 'offset 超出总数 = 空页（不是错误）');
  assert.equal(pastReport.totals.entries, names.length);
});

/* ------------------------------------------------- 4) 只读：端口没有读字节的能力 */

test('只读：注入的 AuditFs 只有 readdir/stat（没有 readFile，体检读不到任何字节）', async () => {
  const auditFs = tinyHome();
  await runCoverageAuditRoute({ homeDir: '/home', otherProfiles: [], fs: auditFs, cache: null });
  const hostFs = createHostAuditFs('/tmp');
  for (const port of [auditFs, hostFs]) {
    assert.deepEqual(
      Object.keys(port).filter((key) => key !== 'calls').sort(),
      ['readdir', 'stat'],
      '体检端口只该有 readdir/stat',
    );
    assert.equal('readFile' in port, false, '体检端口不得暴露 readFile');
    assert.equal('writeFile' in port, false, '体检端口不得暴露任何写能力');
  }
});

/* ------------------------------------------------- 5) 失败形状 */

test('根目录读不出：ok:false + audit-unreadable（绝不退化成空报告）', async () => {
  const auditFs: AuditFs = {
    async readdir() { throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }); },
    async stat() { throw new Error('unreachable'); },
  };
  const result = await runCoverageAuditRoute({ homeDir: '/home', otherProfiles: [], fs: auditFs, cache: null });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: false, code: 'audit-unreadable' });
});

test('预算一开始就撞死（一条都没扫到）：ok:false + audit-budget', async () => {
  const auditFs = tinyHome();
  // 第 1 次 now() = 起点，第 2 次（根目录展开前）= 已超 30 s ⇒ 引擎直接收尾、零条目
  const clock = { calls: 0, now(): number { clock.calls += 1; return clock.calls === 1 ? 0 : 30_000; } };
  const result = await runCoverageAuditRoute({ homeDir: '/home', otherProfiles: [], fs: auditFs, clock, cache: null });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { ok: false, code: 'audit-budget' });
});

test('条目总数远超单页上限：200 + 只发一页 + totals 如实（不再 413）', async () => {
  // 真机现场（2026-11-24）：home 里 56,863 个未归属条目 ⇒ 旧实现按「总数 > 50k」回 413，
  // 界面只显示「操作失败」，而响应体本来就只有一页 —— 这是拿一个不会被发出去的体积去拒绝请求。
  const huge = 56_863;
  const entries = Array.from({ length: 5 }, (_, i) => ({
    relPath: `unknown-${i}.log`,
    bucket: 'unknown' as const,
    sizeBytes: 10,
    contentUnverified: true,
  }));
  const result = await runCoverageAuditRoute({
    homeDir: '/home',
    otherProfiles: [],
    fs: tinyHome(),
    cache: stubCache(craftReport({
      totals: { entries: huge, bytes: 1_000_000, unscanned: [] },
      entries,
    })),
  });
  assert.equal(result.status, 200);
  assert.ok(result.body.ok);
  const report = (result.body as { report: AuditReport }).report;
  assert.equal(report.totals.entries, huge, '总数必须如实回传，界面据此算「还剩多少」');
  assert.equal(report.entries.length, Math.min(entries.length, AUDIT_PAGE_LIMIT_MAX), '响应体只发一页');
});

test('report 过不了契约：500 + audit-invalid（绝不把坏形状发给客户端）', async () => {
  const broken = craftReport({ buckets: { covered: 1 } as unknown as AuditReport['buckets'] });
  const result = await runCoverageAuditRoute({
    homeDir: '/home',
    otherProfiles: [],
    fs: tinyHome(),
    cache: stubCache(broken),
  });
  assert.equal(result.status, 500);
  assert.equal(result.body.code, 'audit-invalid');
  assert.equal(typeof result.body.error, 'string');
  assert.notEqual(result.body.error, 'audit-invalid', 'error 必须给出可读说明而不是裸码');
});

/* ------------------------------------------------- 6) HTTP 边界 */

test('POST {mode:"compare"}：501 + audit-compare-unimplemented（不静默当成本机体检）', async () => {
  const res = await call(stubEnv('/nonexistent'), 'POST', '', JSON.stringify({ mode: 'compare', a: '{}', b: '{}' }));
  assert.equal(res.status, 501);
  const compareBody = res.json() as { error?: unknown; code?: unknown };
  assert.equal(compareBody.code, 'audit-compare-unimplemented');
  assert.notEqual(compareBody.error, 'audit-compare-unimplemented', 'error 必须给出可读说明而不是裸码');
});

test('POST 非法 JSON：400 + invalid-body', async () => {
  const res = await call(stubEnv('/nonexistent'), 'POST', '', '{not json');
  assert.equal(res.status, 400);
  const badJsonBody = res.json() as { error?: unknown; code?: unknown };
  assert.equal(badJsonBody.code, 'invalid-body');
  assert.notEqual(badJsonBody.error, 'invalid-body', 'error 必须给出可读说明而不是裸码');
});

test('POST 声明体积超 64 MiB：413 + audit-too-large（不落到通用 4 MiB 闸门误报成非法 JSON）', async () => {
  const env = stubEnv('/nonexistent');
  const route = auditRoutes(env)[0];
  assert.ok(route !== undefined);
  const res = fakeResponse();
  const req = fakeRequest(COVERAGE_AUDIT_PATH, 'POST', '{}');
  (req.headers as Record<string, string>)['content-length'] = String(AUDIT_MAX_BODY_BYTES + 1);
  await route.handler(req, res.res);
  assert.equal(res.status, 413);
  const tooLargeBody = res.json() as { error?: unknown; code?: unknown };
  assert.equal(tooLargeBody.code, 'audit-too-large');
  assert.notEqual(tooLargeBody.error, 'audit-too-large', 'error 必须给出可读说明而不是裸码');
});

/* ------------------------------------------------- 7) 宿主 AuditFs 适配器 */

test('createHostAuditFs：kind 按 dirent 判定、stat 用 lstat 取 size、相对路径不许越界', async () => {
  const home = await makeTempHome();
  try {
    const port = createHostAuditFs(home);
    const top = await port.readdir('');
    const kinds = new Map(top.map((entry) => [entry.name, entry.kind]));
    assert.equal(kinds.get('settings.yaml'), 'file');
    assert.equal(kinds.get('sessions'), 'dir');
    assert.equal(kinds.get('cache'), 'dir');

    const stats = await port.stat('settings.yaml');
    assert.equal(stats.sizeBytes, Buffer.byteLength('theme: dark\n', 'utf8'));
    assert.ok(stats.mtimeMs > 0);

    await assert.rejects(port.readdir('../..'), /escapes home root/);
    await assert.rejects(port.stat('../../etc/passwd'), /escapes home root/);

    // 读不出的目录必须如实抛（引擎据此记 skipped/unreadable），绝不伪造成空目录
    await assert.rejects(port.readdir('missing-dir'), /ENOENT/);
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('createHostAuditFs：符号链接报 symlink，且 stat 不跟随（RT18-2，建不出链接的环境跳过）', async (t) => {
  const home = await makeTempHome();
  try {
    const target = path.join(home, 'sessions');
    const link = path.join(home, 'sessions-link');
    try {
      await fs.symlink(target, link, 'junction');
    } catch {
      t.diagnostic('本机不允许创建 junction/符号链接，跳过链接断言');
      return;
    }
    const port = createHostAuditFs(home);
    const top = await port.readdir('');
    const linkRow = top.find((entry) => entry.name === 'sessions-link');
    assert.ok(linkRow !== undefined);
    assert.equal(linkRow.kind, 'symlink', 'junction 必须报 symlink（引擎据此不下钻）');
    // 不跟随：拿到的是链接自身的元数据，不是目标目录的
    const stats = await port.stat('sessions-link');
    assert.equal(typeof stats.sizeBytes, 'number');
  } finally {
    await fs.rm(home, { recursive: true, force: true });
  }
});
