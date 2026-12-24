import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { SyncConfig } from '../../sync-config.ts';
import { resolveHostProviderSpec } from '../engine/host-diff.ts';
import { readSyncV2Namespace, previewSyncV2NamespaceMigration, applySyncV2NamespaceMigration } from './api.ts';
import { SyncTransportError } from '../../transport.ts';

const AUTH = `Basic ${Buffer.from('alice:secret').toString('base64')}`;

interface FakeDav {
  readonly url: string;
  readonly files: Map<string, Buffer>;
  readonly collections: Set<string>;
  readonly requests: string[];
  readonly writes: Array<{ path: string; ifNoneMatch: string | undefined }>;
  seed(rel: string, body: string): void;
  close(): Promise<void>;
}

function normalizePath(raw: string): string {
  const p = raw.replace(/\/+$/, '');
  return p === '' ? '/' : p;
}

function parentOf(p: string): string {
  const i = p.lastIndexOf('/');
  return i <= 0 ? '/' : p.slice(0, i);
}

async function startFakeDav(): Promise<FakeDav> {
  const files = new Map<string, Buffer>();
  const collections = new Set<string>(['/dav']);
  const requests: string[] = [];
  const writes: Array<{ path: string; ifNoneMatch: string | undefined }> = [];
  const ensureParents = (p: string): void => {
    let cur = parentOf(p);
    while (cur !== '/') { collections.add(cur); cur = parentOf(cur); }
  };
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const p = normalizePath(decodeURIComponent(url.pathname));
      const method = req.method ?? 'GET';
      const authorized = req.headers.authorization === AUTH;
      requests.push(`${method}:${authorized ? 'auth' : 'noauth'}`);
      if (!authorized) {
        res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="dav"' });
        res.end();
        return;
      }
      if (method === 'GET' || method === 'HEAD') {
        const body = files.get(p);
        if (body === undefined) { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Length': String(body.byteLength), ETag: '"e1"' });
        res.end(method === 'HEAD' ? undefined : body);
        return;
      }
      if (method === 'PROPFIND') {
        const isFile = files.has(p);
        const isCollection = collections.has(p);
        if (!isFile && !isCollection) { res.writeHead(404); res.end(); return; }
        const depth = String(req.headers.depth ?? '1');
        const entries: string[] = [];
        const addEntry = (entryPath: string, collection: boolean): void => {
          const href = collection ? `${entryPath}/` : entryPath;
          const prop = collection
            ? '<d:resourcetype><d:collection/></d:resourcetype>'
            : `<d:resourcetype/><d:getcontentlength>${files.get(entryPath)!.byteLength}</d:getcontentlength><d:getetag>"e1"</d:getetag>`;
          entries.push(`<d:response><d:href>${href}</d:href><d:propstat><d:prop>${prop}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`);
        };
        addEntry(p, isCollection);
        if (depth !== '0' && isCollection) {
          for (const c of collections) if (parentOf(c) === p) addEntry(c, true);
          for (const f of files.keys()) if (parentOf(f) === p) addEntry(f, false);
        }
        const xml = `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${entries.join('')}</d:multistatus>`;
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
        res.end(xml);
        return;
      }
      if (method === 'MKCOL') {
        if (collections.has(p) || files.has(p)) { res.writeHead(405); res.end(); return; }
        if (!collections.has(parentOf(p))) { res.writeHead(409); res.end(); return; }
        collections.add(p);
        res.writeHead(201);
        res.end();
        return;
      }
      if (method === 'PUT') {
        if (!collections.has(parentOf(p))) { res.writeHead(409); res.end(); return; }
        const ifNoneMatch = typeof req.headers['if-none-match'] === 'string' ? req.headers['if-none-match'] : undefined;
        writes.push({ path: p, ifNoneMatch });
        if (ifNoneMatch === '*' && files.has(p)) { res.writeHead(412); res.end(); return; }
        files.set(p, Buffer.concat(chunks));
        res.writeHead(201, { ETag: '"e1"' });
        res.end();
        return;
      }
      res.writeHead(405);
      res.end();
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', () => resolve()); });
  const addr = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(addr.port)}/dav`,
    files, collections, requests, writes,
    seed(rel, body) {
      const full = `/dav/${rel.replace(/^\/+/, '')}`;
      ensureParents(full);
      files.set(full, Buffer.from(body, 'utf8'));
    },
    async close() { await new Promise<void>((resolve) => { server.close(() => resolve()); }); },
  };
}

const credentials = {
  resolve: async (ref: string) => ref.includes('WEBDAV_PASSWORD') ? { value: 'secret' } : undefined,
};

test('B1 认证 WebDAV：真实 WebDavProvider + Basic Auth 假服务覆盖自动判定/GET/preview/apply/幂等', async () => {
  const dav = await startFakeDav();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cloud-auth-'));
  try {
    dav.seed('v2/manifest.json', '{"manifest":1}\n');
    dav.seed('v2/settings.json', '{"a":1}\n');
    const config: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: dav.url, username: 'alice' } };
    const base = { syncDir: root, credentials };
    const spec = await resolveHostProviderSpec({ ...base, readConfig: async () => config });
    assert.ok(spec !== null && spec.kind === 'webdav');
    assert.equal(spec.baseUrl, `${dav.url}/v2`, '认证 WebDAV 旧位置自动判定');
    assert.ok(dav.requests.every((r) => r.endsWith(':auth')), '所有探测请求必须带认证头');
    assert.equal(dav.writes.length, 0, '自动判定不得写入');

    const view = (await readSyncV2Namespace({ ...base, config })).views[0]!;
    assert.equal(view.mode, 'legacy');
    assert.equal(view.legacy?.canMigrate, true);
    const preview = await previewSyncV2NamespaceMigration({ ...base, config });
    assert.equal(preview.status, 'ready');
    assert.equal(preview.objects, 2);
    const applied = await applySyncV2NamespaceMigration({ ...base, config, planId: preview.planId });
    assert.equal(applied.migrated, true);
    assert.ok(dav.files.has('/dav/dsh-config-manager/objects/manifest.json'));
    assert.ok(dav.files.has('/dav/dsh-config-manager/objects/settings.json'));
    assert.ok(dav.files.has('/dav/v2/manifest.json'), '旧位置保留');
    assert.ok(dav.collections.has('/dav/dsh-config-manager'), '深路径父集合已创建');
    const lastWrite = dav.writes[dav.writes.length - 1];
    assert.equal(lastWrite?.path, '/dav/dsh-config-manager/objects/manifest.json');
    assert.equal(lastWrite?.ifNoneMatch, '*');
    assert.equal((await readSyncV2Namespace({ ...base, config })).views[0]!.mode, 'unified');
    const again = await previewSyncV2NamespaceMigration({ ...base, config });
    assert.equal(again.status, 'already-unified');
  } finally {
    await dav.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('B1 认证 WebDAV：统一已有/都无均选统一；401 缺凭据 fail-closed 不写盘', async () => {
  const dav = await startFakeDav();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cloud-auth2-'));
  try {
    const config: SyncConfig = { schemaVersion: 2, transport: 'webdav', webdav: { url: dav.url, username: 'alice' } };
    const base = { syncDir: root, credentials };
    const noneSpec = await resolveHostProviderSpec({ ...base, readConfig: async () => config });
    assert.ok(noneSpec !== null && noneSpec.kind === 'webdav');
    assert.equal(noneSpec.baseUrl, `${dav.url}/dsh-config-manager/objects`, '都无走统一');

    dav.seed('dsh-config-manager/objects/manifest.json', '{"manifest":2}\n');
    const unifiedSpec = await resolveHostProviderSpec({ ...base, readConfig: async () => config });
    assert.ok(unifiedSpec !== null && unifiedSpec.kind === 'webdav');
    assert.equal(unifiedSpec.baseUrl, `${dav.url}/dsh-config-manager/objects`, '统一存在优先');

    const badCredentials = { resolve: async (ref: string) => ref.includes('WEBDAV_PASSWORD') ? { value: 'wrong' } : undefined };
    await assert.rejects(
      () => resolveHostProviderSpec({ syncDir: root, credentials: badCredentials, readConfig: async () => config }),
      (err: unknown) => err instanceof SyncTransportError && err.kind === 'auth',
    );
    // 多通道 GET 契约：单通道探测失败隔离为该行 mode:'error'（稳定机器码），不拖垮/不抛整体失败。
    const failedView = await readSyncV2Namespace({ syncDir: root, config, credentials: badCredentials });
    assert.equal(failedView.views.length, 1);
    assert.equal(failedView.views[0]?.mode, 'error');
    assert.equal(failedView.views[0]?.reason, 'probe-failed');
    assert.equal(failedView.views[0]?.active, null);
    assert.equal(JSON.stringify(failedView).includes('wrong'), false, '不得回显凭据');
    await assert.rejects(
      () => previewSyncV2NamespaceMigration({ syncDir: root, config, credentials: badCredentials }),
      (err: unknown) => err instanceof SyncTransportError && err.kind === 'auth',
    );
    await assert.rejects(
      () => applySyncV2NamespaceMigration({ syncDir: root, config, credentials: badCredentials, planId: 'sha256:deadbeef' }),
      (err: unknown) => err instanceof SyncTransportError && err.kind === 'auth',
    );
    assert.equal(dav.writes.length, 0, '401 不得写盘');
    assert.ok(dav.requests.includes('GET:noauth'), '401 探针确认请求未带认证头');
  } finally {
    await dav.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
