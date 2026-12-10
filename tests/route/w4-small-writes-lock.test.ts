/**
 * W4：S6 两条小写入（`PUT /backup-schedule` 与 `POST /sync/pull` 末尾 `writeSyncConfig`）
 * 接入 GLOBAL 环境互斥锁与 SAFE MODE 门：
 *  1. `GET /backup-schedule` 保持只读无锁，持锁仍回 200；
 *  2. `PUT /backup-schedule` 持 GLOBAL 锁时必须回 423 且不覆写 `backup-schedule.json`，放锁后写成功；
 *  3. `POST /sync/pull` 持 GLOBAL 锁时不得越锁改写 `sync-config.json`（只读拉取预览仍正常返回 200）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

import { backupRoutes } from '../../src/routes/backup.ts';
import { syncRoutes } from '../../src/routes/sync.ts';
import { routeSpecOf, writeMutationError, type WebRoute } from '../../src/routes/kit.ts';
import { writeBackupSchedule, readBackupSchedule } from '../../src/sync/backup-schedule-config.ts';
import { writeSyncConfig, readFullSyncConfig } from '../../src/sync/sync-config.ts';
import { EnvironmentLockManager, runWithMutationLock } from '../../src/utils/env-lock.ts';
import { EventEmitter } from 'node:events';

function routeByPath(routes: WebRoute[], p: string): WebRoute {
  const found = routes.find((r) => routeSpecOf(r)?.path === p);
  assert.ok(found !== undefined, '路由缺失: ' + p);
  return found;
}

function fakeReq(method: 'GET' | 'PUT' | 'POST', body?: unknown): IncomingMessage {
  const req = {
    method,
    url: '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator](): AsyncGenerator<Buffer> {
      if (body !== undefined) yield Buffer.from(JSON.stringify(body), 'utf8');
    },
  };
  return req as unknown as IncomingMessage;
}

function fakeRes(): { res: ServerResponse; status: () => number; json: () => Record<string, unknown> } {
  let statusCode = 0;
  let rawBody = '';
  const res = {
    headersSent: false,
    writeHead(status: number) {
      statusCode = status;
      this.headersSent = true;
      return this;
    },
    end(payload?: string) {
      rawBody = payload ?? '';
      return this;
    },
  } as unknown as ServerResponse;
  return {
    res,
    status: () => statusCode,
    json: () => (rawBody ? JSON.parse(rawBody) as Record<string, unknown> : {}),
  };
}

test('W4-1：PUT /backup-schedule 经 GLOBAL 锁（持锁回 423 且零写盘），GET 保持无锁 200', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-w4-backup-'));
  const locksDir = path.join(tmp, 'locks');
  const syncDir = path.join(tmp, 'sync');
  const lockMgr = new EnvironmentLockManager({ locksDir, op: 'host', target: 'env', lockVersion: '0.14.0' });
  const holder = new EnvironmentLockManager({ locksDir, heartbeatIntervalMs: 60_000 });
  try {
    await fs.mkdir(syncDir, { recursive: true });
    await writeBackupSchedule(syncDir, {
      schemaVersion: 1, enabled: false, interval: '24h', startupMinIntervalMs: 3600000, consecutiveFailures: 0,
    });
    const host = { mutationLock: lockMgr, safeModeIsBlocked: () => false, log: { warn: () => {} } };
    const withMutationGate = (op: string, handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>) =>
      async (req: IncomingMessage, res: ServerResponse) => {
        try {
          await runWithMutationLock(host.mutationLock, { op, isBlocked: () => host.safeModeIsBlocked() }, async () => {
            await handler(req, res);
          });
        } catch (err) {
          if (writeMutationError(res, host, err)) return;
          throw err;
        }
      };
    const routes = backupRoutes({
      backupScheduler: { reload: async () => {}, runOnce: async () => ({}) },
      exportsDir: path.join(tmp, 'exports'),
      syncDir,
      dataDir: tmp,
      marketDir: path.join(tmp, 'market'),
      tmpDir: path.join(tmp, 'tmp'),
      snapshotsDir: path.join(tmp, 'snapshots'),
      withMutationGate,
    } as never);
    const route = routeByPath(routes, '/api/dsh-config-manager/backup-schedule');

    const acq = await holder.acquire({ op: 'restore', target: 'snap-1' });
    assert.equal(acq.state, 'ACQUIRED');
    try {
      const getOut = fakeRes();
      await route.handler(fakeReq('GET'), getOut.res);
      assert.equal(getOut.status(), 200, 'GET 保持只读无锁，持锁仍回 200');

      const putOut = fakeRes();
      await route.handler(fakeReq('PUT', { enabled: true, interval: '6h' }), putOut.res);
      assert.equal(putOut.status(), 423, 'PUT 必须经 GLOBAL 锁并在持锁时回 423');
      const disk = await readBackupSchedule(syncDir);
      assert.equal(disk.enabled, false, '被 423 拒绝时不得改写 backup-schedule.json');
      assert.equal(disk.interval, '24h');
    } finally {
      if (acq.token !== null) await holder.release(acq.token);
      await holder.stopHeartbeatAndDrain();
    }

    const okOut = fakeRes();
    await route.handler(fakeReq('PUT', { enabled: true, interval: '6h' }), okOut.res);
    assert.equal(okOut.status(), 200, '放锁后 PUT 正常落盘');
    assert.equal((await readBackupSchedule(syncDir)).interval, '6h');
  } finally {
    await lockMgr.stopHeartbeatAndDrain();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('W4-2：POST /sync/pull 持 GLOBAL 锁时不越锁覆写 sync-config.json（预览结果仍返回）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-w4-sync-'));
  const locksDir = path.join(tmp, 'locks');
  const syncDir = path.join(tmp, 'sync');
  const lockMgr = new EnvironmentLockManager({ locksDir, op: 'host', target: 'env', lockVersion: '0.14.0' });
  const holder = new EnvironmentLockManager({ locksDir, heartbeatIntervalMs: 60_000 });
  const warns: string[] = [];
  try {
    await fs.mkdir(syncDir, { recursive: true });
    await writeSyncConfig(syncDir, {
      schemaVersion: 2,
      transport: 'git',
      git: { repoUrl: 'https://example.com/original.git' },
    });
    const host = {
      mutationLock: lockMgr,
      safeModeIsBlocked: () => false,
      log: { warn: (m: string) => { warns.push(m); } },
    };
    const routes = syncRoutes({
      syncDir,
      host,
      credentials: {
        describe: async () => ({ configured: false }),
        set: async () => {},
        unset: async () => {},
      },
      prepareSync: async () => ({
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl: 'https://example.com/new-from-pull.git' },
      }),
      selectionOptInSections: () => [],
      makeSyncEngine: () => ({
        pull: async () => ({ snapshotId: 's1', applied: false, summary: {} }),
      }),
      resolveSyncPassword: async () => undefined,
      msg: (k: string) => k,
      withMutationGate: (_op: string, h: unknown) => h,
    } as never);
    const pullRoute = routeByPath(routes, '/api/dsh-config-manager/sync/pull');

    const acq = await holder.acquire({ op: 'restore', target: 'snap-1' });
    assert.equal(acq.state, 'ACQUIRED');
    try {
      const out = fakeRes();
      await pullRoute.handler(fakeReq('POST', {}), out.res);
      assert.equal(out.status(), 200, '只读 pull 预览不被锁整路由卡死');
      const full = await readFullSyncConfig(syncDir);
      assert.equal(
        full?.git?.repoUrl,
        'https://example.com/original.git',
        '持 GLOBAL 锁时 sync/pull 不得越锁改写 sync-config.json',
      );
      assert.ok(warns.length >= 1, '被锁跳过写配置应留 warn 日志');
    } finally {
      if (acq.token !== null) await holder.release(acq.token);
      await holder.stopHeartbeatAndDrain();
    }
  } finally {
    await lockMgr.stopHeartbeatAndDrain();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
