/**
 * Sync 2.0 API 可执行契约测试（对应 `docs/contracts/sync-v2-api-v1.md`）。
 *
 * 验证 14 条 `/sync/v2/*` 端点的核心对外契约：
 * 1. 客户端 `SYNC_V2_API` 与宿主 `SYNC_V2_ROUTE_PATHS` 一一对应（14/14）；
 * 2. `POST /sync/v2/run` 校验 `direction` 白名单（合法三值通过，非法 400 `invalid-request`）；
 * 3. `POST /sync/v2/undo` 对未提交（缺 `.done`）事务返回 404 `not-found`，对已提交事务返回真实 `UndoPlan`；
 * 4. `POST /sync/v2/conflict` 返回真实对象级三侧摘要，收敛后返回 404 `not-found`。
 */
import assert from 'node:assert/strict';
import { createInMemoryGitHub, memProviderFactory } from '../helpers/in-memory-git.ts';
const memGit = createInMemoryGitHub();
const memFactory = memProviderFactory(memGit);
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import test from 'node:test';

import { SYNC_V2_API } from '../../src/client/common/infra/routes.ts';
import { SYNC_V2_ROUTE_PATHS, syncV2Routes } from '../../src/routes/sync-v2.ts';
import type { SyncV2MutationGate, SyncV2RunHostPort } from '../../src/routes/sync-v2.ts';
import { makeSyncV2Engine } from '../../src/sync/v2/engine/assemble.ts';
import { createSyncV2ConflictStore } from '../../src/sync/v2/state/conflict-store.ts';
import { createSyncV2Ledger } from '../../src/sync/v2/state/ledger.ts';
import { SYNC_STATE_SCHEMA_VERSION } from '../../src/sync/sync-state.ts';
import type { ContentHash, ObjectPath } from '../../src/sync/v2/contracts.ts';
import type { RemoteObjectRef, SyncProvider } from '../../src/sync/v2/contracts.ts';
import type { ProviderSpec } from '../../src/sync/v2/providers/provider-factory.ts';
import { SyncTransportError } from '../../src/sync/transport.ts';

function fakeReq(method: string, url: string, body?: unknown): IncomingMessage {
  const raw = body === undefined ? '' : JSON.stringify(body);
  async function* chunks() {
    if (raw !== '') yield Buffer.from(raw, 'utf8');
  }
  return Object.assign(chunks(), {
    method,
    url,
    headers: { host: '127.0.0.1:64518', 'content-type': 'application/json' },
    socket: { remoteAddress: '127.0.0.1' },
  }) as unknown as IncomingMessage;
}

function fakeRes(): { res: ServerResponse; status: () => number; json: () => unknown } {
  let code = 200;
  let body = '';
  const res = {
    writeHead(s: number) {
      code = s;
      return res;
    },
    setHeader() {
      return res;
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) body += String(chunk);
    },
  } as unknown as ServerResponse;
  return {
    res,
    status: () => code,
    json: () => JSON.parse(body),
  };
}

test('conformance: SYNC_V2_API 与 SYNC_V2_ROUTE_PATHS 路径一致（宿主新增 namespace，客户端子集）', () => {
  const clientSet = new Set(Object.values(SYNC_V2_API));
  const hostSet = new Set(SYNC_V2_ROUTE_PATHS);
  assert.ok(clientSet.size >= 14);
  assert.equal(hostSet.size, 14);
  for (const p of clientSet) assert.ok(hostSet.has(p), `host missing client path: ${p}`);
  assert.ok(hostSet.has('/api/dsh-config-manager/sync/v2/namespace'));
});

test('conformance: POST /sync/v2/run 校验 direction 白名单并透传合法方向', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conf-v2-run-'));
  try {
    const seen: unknown[] = [];
    const routes = syncV2Routes({
      syncDir: dir,
      // 显式标注形参类型：整个 env 外层是 `as never`（测试只喂最小面），
      // 不给参数类型就丢掉上下文类型推断（TS7006）。这里取真实签名，不写 any。
      withMutationGate: (_op: string, handler: Parameters<SyncV2MutationGate>[1]) => handler,
      syncV2Run: {
        // 同上：enqueue 的形参取端口契约的真实入参类型（`sections` / `trigger` / `direction`）。
        enqueue: async (intent: Parameters<SyncV2RunHostPort['enqueue']>[0]) => {
          seen.push(intent);
          return [{ id: 'task-1' }];
        },
        runOnce: async () => ({
          kind: 'ran',
          report: { claimed: 1, succeeded: 1, failed: 0, retried: 0, stopped: 'idle' },
        }),
      },
    } as never);
    const runRoute = routes.find((r) => r.path === '/api/dsh-config-manager/sync/v2/run');
    assert.ok(runRoute !== undefined);

    const bad = fakeRes();
    await runRoute.handler(fakeReq('POST', runRoute.path, { action: 'run', sections: ['settings'], direction: 'sideways' }), bad.res);
    assert.equal(bad.status(), 400);
    assert.equal((bad.json() as { reason?: string }).reason, 'invalid-request');

    const ok = fakeRes();
    await runRoute.handler(fakeReq('POST', runRoute.path, { action: 'run', sections: ['settings'], direction: 'pull' }), ok.res);
    assert.equal(ok.status(), 200);
    assert.equal((ok.json() as { available?: boolean }).available, true);
    assert.deepEqual(seen[0], { sections: ['settings'], trigger: 'manual', direction: 'pull' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conformance: POST /sync/v2/ledger wipe-preview/wipe-apply 契约（独立 planId、整块清空、盘面变更 409）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conf-v2-ledger-wipe-'));
  try {
    await mkdir(join(dir, 'v2', 'ledger', 'blobs'), { recursive: true });
    await mkdir(join(dir, 'v2', 'base-blobs'), { recursive: true });
    await writeFile(join(dir, 'v2', 'ledger', 'tx-1.jsonl'), '{}\n', 'utf8');
    await writeFile(join(dir, 'v2', 'ledger', 'blobs', 'a'.repeat(64)), 'blob', 'utf8');
    await writeFile(join(dir, 'v2', 'base-blobs', 'b'.repeat(64)), 'base', 'utf8');
    await writeFile(join(dir, 'v2', 'tasks.json'), '{"tasks":[]}', 'utf8');

    const routes = syncV2Routes({
      syncDir: dir,
      withMutationGate: (_op: string, handler: Parameters<SyncV2MutationGate>[1]) => handler,
    } as never);
    const route = routes.find((r) => r.path === '/api/dsh-config-manager/sync/v2/ledger')!;

    const previewRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'wipe-preview' }), previewRes.res);
    assert.equal(previewRes.status(), 200);
    const previewBody = previewRes.json() as { available: boolean; data: { planId: string; totalBytes: number } };
    assert.equal(previewBody.available, true);
    assert.match(previewBody.data.planId, /^sha256:[0-9a-f]{64}$/);
    assert.equal(previewBody.data.totalBytes, Buffer.byteLength('{}\n') + 4 + 4);

    const missingPlan = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'wipe-apply' }), missingPlan.res);
    assert.equal(missingPlan.status(), 400);
    assert.equal((missingPlan.json() as { reason?: string }).reason, 'invalid-request');

    const badAction = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'wipe' }), badAction.res);
    assert.equal(badAction.status(), 400);
    assert.equal((badAction.json() as { reason?: string }).reason, 'invalid-request');

    const applyRes = fakeRes();
    await route.handler(
      fakeReq('POST', route.path, { action: 'wipe-apply', planId: previewBody.data.planId }),
      applyRes.res,
    );
    assert.equal(applyRes.status(), 200);
    const applyBody = applyRes.json() as { available: boolean; data: { freedBytes: number } };
    assert.equal(applyBody.available, true);
    assert.deepEqual(applyBody.data, { freedBytes: previewBody.data.totalBytes });

    const staleRes = fakeRes();
    await route.handler(
      fakeReq('POST', route.path, { action: 'wipe-apply', planId: previewBody.data.planId }),
      staleRes.res,
    );
    assert.equal(staleRes.status(), 409);
    assert.equal((staleRes.json() as { reason?: string }).reason, 'invalid-request');
    assert.equal((staleRes.json() as { detail?: string }).detail, 'plan-changed');

    const getRes = fakeRes();
    await route.handler(fakeReq('GET', route.path), getRes.res);
    assert.equal(getRes.status(), 200);
    const getBody = getRes.json() as { available: boolean; data: { totalBytes: number } };
    assert.equal(getBody.available, true);
    assert.equal(getBody.data.totalBytes, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conformance: GET/POST /sync/v2/namespace 契约（legacy 视图、planId、写门、plan-changed 与 blocked）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conf-v2-namespace-'));
  const root = await mkdtemp(join(tmpdir(), 'dcm-conf-v2-ns-git-'));
  try {
    const git = (cwd: string, args: string[]): string => memGit.gitSync(cwd, args);
    const bare = join(root, 'remote.git');
    const seed = join(root, 'seed');
    const legacy = join(root, 'legacy');
    git(root, ['init', '--bare', bare]);
    git(bare, ['symbolic-ref', 'HEAD', 'refs/heads/main']);
    git(root, ['init', '-b', 'main', seed]);
    git(seed, ['config', 'user.name', 'T']);
    git(seed, ['config', 'user.email', 't@e']);
    git(seed, ['remote', 'add', 'origin', bare]);
    await mkdir(join(seed, 'snapshots'), { recursive: true });
    await writeFile(join(seed, 'snapshots', 's1.json'), '{"v1":1}\n');
    git(seed, ['add', '.']);
    git(seed, ['commit', '-m', 'main']);
    git(seed, ['push', 'origin', 'main']);
    git(root, ['init', '-b', 'dsh-sync-v2', legacy]);
    git(legacy, ['config', 'user.name', 'T']);
    git(legacy, ['config', 'user.email', 't@e']);
    git(legacy, ['remote', 'add', 'origin', bare]);
    await mkdir(join(legacy, 'objects'), { recursive: true });
    await writeFile(join(legacy, 'objects', 'manifest.json'), '{"legacy":1}\n');
    git(legacy, ['add', '.']);
    git(legacy, ['commit', '-m', 'legacy']);
    git(legacy, ['push', 'origin', 'dsh-sync-v2']);
    await writeFile(join(dir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'git', git: { repoUrl: bare },
    }), 'utf8');
    const gates: string[] = [];
    const routes = syncV2Routes({
      syncDir: dir,
      gitExec: memGit.exec,
      providerFactory: memFactory,
      withMutationGate: (op: string, handler: Parameters<SyncV2MutationGate>[1]) => {
        gates.push(op);
        return handler;
      },
    } as never);
    const route = routes.find((r) => r.path === '/api/dsh-config-manager/sync/v2/namespace')!;

    const getRes = fakeRes();
    await route.handler(fakeReq('GET', route.path), getRes.res);
    assert.equal(getRes.status(), 200);
    const getBody = getRes.json() as { available: boolean; data: { views: Array<{ channel: string; mode: string; legacy: { canMigrate: boolean } }> } };
    assert.equal(getBody.available, true);
    assert.equal(getBody.data.views.length, 1);
    assert.equal(getBody.data.views[0]?.channel, 'git');
    assert.equal(getBody.data.views[0]?.mode, 'legacy');
    assert.equal(getBody.data.views[0]?.legacy.canMigrate, true);

    const previewRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-preview' }), previewRes.res);
    assert.equal(previewRes.status(), 200);
    const previewBody = previewRes.json() as { available: boolean; data: { planId: string; status: string } };
    assert.equal(previewBody.data.status, 'ready');
    assert.match(previewBody.data.planId, /^sha256:[0-9a-f]{64}$/);
    assert.equal(gates.length, 0);

    const staleRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-apply', planId: 'sha256:deadbeef' }), staleRes.res);
    assert.equal(staleRes.status(), 409);
    assert.equal((staleRes.json() as { reason?: string }).reason, 'invalid-request');
    assert.equal((staleRes.json() as { detail?: string }).detail, 'plan-changed');
    assert.deepEqual(gates, ['sync-v2-namespace-migrate']);

    const applyRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-apply', planId: previewBody.data.planId }), applyRes.res);
    assert.equal(applyRes.status(), 200);
    const applyBody = applyRes.json() as { available: boolean; data: { migrated: boolean; legacyKept: boolean } };
    assert.equal(applyBody.available, true);
    assert.equal(applyBody.data.migrated, true);
    assert.equal(applyBody.data.legacyKept, true);

    const againRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-preview' }), againRes.res);
    assert.equal(againRes.status(), 200);
    assert.equal((againRes.json() as { data: { status: string } }).data.status, 'already-unified');

    const unconfiguredRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-preview', channel: 's3' }), unconfiguredRes.res);
    assert.equal(unconfiguredRes.status(), 400);
    assert.equal((unconfiguredRes.json() as { reason?: string }).reason, 'invalid-request');
    assert.equal((unconfiguredRes.json() as { detail?: string }).detail, 'channel-unconfigured');

    const invalidChannelRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-preview', channel: '' }), invalidChannelRes.res);
    assert.equal(invalidChannelRes.status(), 400);
    assert.equal((invalidChannelRes.json() as { reason?: string }).reason, 'invalid-request');
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});

test('conformance: /sync/v2/undo（.done 门槛）与 /sync/v2/conflict（对象级三侧）契约', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conf-v2-cu-'));
  try {
    const content = '# skill v2\n';
    const path = 'skills/demo/SKILL.md' as ObjectPath;
    const afterHash = `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}` as ContentHash;

    // 建最小可读快照供 currentHashes 读取
    await writeFile(join(dir, 'sync-state.json'), JSON.stringify({
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-12-12T10:00:00.000Z',
      sections: {},
      lastSnapshotId: 'sync-1',
      ancestorId: 'sync-1',
      deviceId: 'dev-1',
      deviceName: 'local',
    }));
    const snapDir = join(dir, 'snapshots', 'sync-1');
    await mkdir(dirname(join(snapDir, 'custom', 'skills', 'demo', 'SKILL.md')), { recursive: true });
    await writeFile(join(snapDir, 'manifest.json'), JSON.stringify({
      id: 'sync-1',
      createdAt: '2026-12-12T10:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '0.15.0', platform: 'win32', sectionIds: ['skills'], containsSecrets: false, deviceId: 'dev-1' },
      sectionHashes: {},
    }));
    await writeFile(join(snapDir, 'custom', 'skills', 'demo', 'SKILL.md'), content, 'utf8');

    const ledger = createSyncV2Ledger({ syncDir: dir });
    const beforeHash = await ledger.putBlob(new TextEncoder().encode('# skill v1\n'));
    await ledger.appendRecord('tx-conf', {
      seq: 1,
      txId: 'tx-conf',
      at: '2026-12-12T10:00:00.000Z',
      path,
      beforeHash,
      afterHash,
      source: 'remote',
    });

    const conflicts = createSyncV2ConflictStore({ syncDir: dir });
    await conflicts.record({
      path,
      reason: 'both-modified-same-region',
      detectedAt: '2026-12-12T10:01:00.000Z',
      ancestor: { hash: beforeHash, modifiedAt: null },
      local: { hash: afterHash, modifiedAt: null },
      remote: { hash: beforeHash, modifiedAt: null },
    });

    const engine = makeSyncV2Engine(dir);
    const routes = syncV2Routes({
      syncDir: dir,
      // 显式标注形参类型：整个 env 外层是 `as never`（测试只喂最小面），
      // 不给参数类型就丢掉上下文类型推断（TS7006）。这里取真实签名，不写 any。
      withMutationGate: (_op: string, handler: Parameters<SyncV2MutationGate>[1]) => handler,
      syncV2Engine: engine,
    } as never);
    const undoRoute = routes.find((r) => r.path === '/api/dsh-config-manager/sync/v2/undo')!;
    const conflictRoute = routes.find((r) => r.path === '/api/dsh-config-manager/sync/v2/conflict')!;

    // 缺 .done → 404 not-found
    const uncommitted = fakeRes();
    await undoRoute.handler(fakeReq('POST', undoRoute.path, { txId: 'tx-conf' }), uncommitted.res);
    assert.equal(uncommitted.status(), 404);
    assert.equal((uncommitted.json() as { reason?: string }).reason, 'not-found');

    // 写 .done → 200 + 真实 restores + planId
    await ledger.commitTx('tx-conf');
    const listed = fakeRes();
    await undoRoute.handler(fakeReq('POST', undoRoute.path, { action: 'list', limit: 10 }), listed.res);
    assert.equal(listed.status(), 200);
    const listBody = listed.json() as {
      available: boolean;
      data: {
        txs: Array<{
          txId: string;
          objectCount: number;
          paths: string[];
          sectionId: string | null;
          sourceCounts: Record<string, number>;
        }>;
        nextCursor: string | null;
      };
    };
    assert.equal(listBody.available, true);
    assert.equal(listBody.data.txs[0]?.txId, 'tx-conf');
    assert.equal(listBody.data.txs[0]?.objectCount, 1);
    assert.deepEqual(listBody.data.txs[0]?.paths, [path]);
    assert.equal(listBody.data.txs[0]?.sectionId, null);
    assert.deepEqual(listBody.data.txs[0]?.sourceCounts, { local: 0, remote: 1, merge: 0, delete: 0 });
    assert.equal(listBody.data.nextCursor, null);

    const detailRes = fakeRes();
    await undoRoute.handler(fakeReq('POST', undoRoute.path, { action: 'detail', txId: 'tx-conf' }), detailRes.res);
    assert.equal(detailRes.status(), 200);
    const detailBody = detailRes.json() as {
      available: boolean;
      data: { entries: Array<{ path: string; source: string; action: string; undo: { kind: string } }> };
    };
    assert.equal(detailBody.available, true);
    assert.equal(detailBody.data.entries[0]?.path, path);
    assert.equal(detailBody.data.entries[0]?.source, 'remote');
    assert.equal(detailBody.data.entries[0]?.action, 'overwrite');
    assert.equal(detailBody.data.entries[0]?.undo.kind, 'restore');

    const committed = fakeRes();
    await undoRoute.handler(fakeReq('POST', undoRoute.path, { txId: 'tx-conf' }), committed.res);
    assert.equal(committed.status(), 200);
    const undoBody = committed.json() as { available: boolean; data: { planId?: string; restores: { path: string }[] } };
    assert.equal(undoBody.available, true);
    assert.equal(undoBody.data.restores[0]?.path, path);
    assert.match(undoBody.data.planId ?? '', /^undo-[0-9a-f]{16}$/);

    // 拿过期 planId 执行 apply → 409 plan-changed（三段式防过期确认）
    const staleApply = fakeRes();
    await undoRoute.handler(
      fakeReq('POST', undoRoute.path, { txId: 'tx-conf', action: 'apply', planId: 'undo-0000000000000000' }),
      staleApply.res,
    );
    assert.equal(staleApply.status(), 409);
    assert.equal((staleApply.json() as { detail?: string }).detail, 'plan-changed');

    // 对象级冲突三侧返回 200
    const conflictRes = fakeRes();
    await conflictRoute.handler(fakeReq('POST', conflictRoute.path, { path }), conflictRes.res);
    assert.equal(conflictRes.status(), 200);
    const conflictBody = conflictRes.json() as { available: boolean; data: { local?: { hash: string | null } } };
    assert.equal(conflictBody.available, true);
    assert.equal(conflictBody.data.local?.hash, afterHash);

    // 收敛后清除 → 404
    await conflicts.resolve(path);
    const cleared = fakeRes();
    await conflictRoute.handler(fakeReq('POST', conflictRoute.path, { path }), cleared.res);
    assert.equal(cleared.status(), 404);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('conformance: WebDAV /sync/v2/namespace 视图、迁移写门与 plan-changed 契约', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-conf-v2-cloud-ns-'));
  try {
    const store = new Map<string, Map<string, Uint8Array>>();
    const factory = (spec: ProviderSpec): SyncProvider => {
      const loc = spec.kind === 'webdav' ? (spec.baseUrl ?? '') : 'other';
      const bucket = () => {
        let b = store.get(loc);
        if (b === undefined) { b = new Map(); store.set(loc, b); }
        return b;
      };
      return {
        id: `fake:${loc}`,
        kind: spec.kind,
        capabilities: new Set(['list', 'read', 'write', 'delete']),
        async connect() {},
        async list() { return [...(store.get(loc) ?? new Map()).entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })); },
        async listDetailed() {
          if (!store.has(loc)) return { kind: 'missing' };
          return { kind: 'ok', objects: [...bucket().entries()].map(([key, bytes]) => ({ key, size: bytes.byteLength })) };
        },
        async read(ref: RemoteObjectRef) {
          const bytes = store.get(loc)?.get(ref.key);
          if (bytes === undefined) throw new SyncTransportError('missing', { kind: 'notfound', retryable: false });
          return bytes;
        },
        async write(key: string, bytes: Uint8Array, opts?: { ifNoneMatch?: string }) {
          const b = bucket();
          if (opts?.ifNoneMatch === '*' && b.has(key)) throw new SyncTransportError('conflict', { kind: 'conflict', retryable: false });
          b.set(key, bytes);
          return { key, size: bytes.byteLength };
        },
        async remove() {},
        async getVersion() { return undefined; },
        async checkIntegrity() { return 'ok'; },
      } as unknown as SyncProvider;
    };
    const legacyBase = 'https://dav.example.com/dav/v2';
    store.set(legacyBase, new Map([
      ['manifest.json', new TextEncoder().encode('{"m":1}\n')],
      ['settings.json', new TextEncoder().encode('{"s":1}\n')],
    ]));
    await writeFile(join(dir, 'sync-config.json'), JSON.stringify({
      schemaVersion: 5, transport: 'webdav', webdav: { url: 'https://dav.example.com/dav' },
    }), 'utf8');
    const gates: string[] = [];
    const routes = syncV2Routes({
      syncDir: dir,
      gitExec: memGit.exec,
      withMutationGate: (op: string, handler: Parameters<SyncV2MutationGate>[1]) => {
        gates.push(op);
        return handler;
      },
      providerFactory: factory,
    } as never);
    const route = routes.find((r) => r.path === '/api/dsh-config-manager/sync/v2/namespace')!;

    const getRes = fakeRes();
    await route.handler(fakeReq('GET', route.path), getRes.res);
    assert.equal(getRes.status(), 200);
    const getBody = getRes.json() as { available: boolean; data: { views: Array<{ channel: string; mode: string }> } };
    assert.equal(getBody.available, true);
    assert.equal(getBody.data.views.length, 1);
    assert.equal(getBody.data.views[0]?.channel, 'webdav');
    assert.equal(getBody.data.views[0]?.mode, 'legacy');

    const previewRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-preview' }), previewRes.res);
    assert.equal(previewRes.status(), 200);
    const previewBody = previewRes.json() as { data: { planId: string; status: string } };
    assert.equal(previewBody.data.status, 'ready');
    assert.equal(gates.length, 0);

    const staleRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-apply', planId: 'sha256:deadbeef' }), staleRes.res);
    assert.equal(staleRes.status(), 409);
    assert.equal((staleRes.json() as { detail?: string }).detail, 'plan-changed');
    assert.deepEqual(gates, ['sync-v2-namespace-migrate']);

    const applyRes = fakeRes();
    await route.handler(fakeReq('POST', route.path, { action: 'migrate-apply', planId: previewBody.data.planId }), applyRes.res);
    assert.equal(applyRes.status(), 200);
    assert.equal((applyRes.json() as { data: { migrated: boolean } }).data.migrated, true);
    assert.ok(store.get('https://dav.example.com/dav/dsh-config-manager/objects')?.has('manifest.json'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
