/**
 * 自动同步廉价远端探测与调度门控（2026-12-18-autosync-cheap-poll T1/T2）。
 *
 * T1：Git 走 ls-remote 分支 tip；WebDAV/S3 走清单对象版本；失败/不支持返回 unknown。
 * T2：无变化轮不得注册活动 run / 调用 v2 执行轮；变化、本地改动、失败重试走完整轮。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { RunRegistry } from '../../../core/run-registry.ts';
import { AutoSyncScheduler } from '../../autosync-scheduler.ts';
import type { AutosyncConfig } from '../../autosync-config.ts';
import type { SyncConfig } from '../../sync-config.ts';
import type { SyncProvider } from '../contracts.ts';
import { SyncTransportError } from '../../transport.ts';
import { createHostRemoteChangeProbe } from '../engine/host-diff.ts';
import type { RemoteChangeProbeResult } from './types.ts';

async function git(cwd: string, args: string[]): Promise<string> {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

async function seedRemoteCommit(bare: string, text: string): Promise<string> {
  const seed = await mkdtemp(join(tmpdir(), 'dcm-probe-seed-'));
  try {
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: seed });
    execFileSync('git', ['config', 'user.name', 't'], { cwd: seed });
    execFileSync('git', ['config', 'user.email', 't@t'], { cwd: seed });
    await writeFile(join(seed, 'f.txt'), text, 'utf8');
    execFileSync('git', ['add', 'f.txt'], { cwd: seed });
    execFileSync('git', ['commit', '-q', '-m', 'seed'], { cwd: seed });
    execFileSync('git', ['push', '--force', '-q', bare, 'HEAD:refs/heads/dsh-sync-v2'], { cwd: seed });
  } finally {
    await rm(seed, { recursive: true, force: true });
  }
  return await git(bare, ['rev-parse', 'refs/heads/dsh-sync-v2']);
}

test('T1 Git 探测：远端 tip oid 变化才改变令牌；配置/分区范围变化也改变令牌', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-probe-git-'));
  try {
    const bare = join(root, 'remote.git');
    const workdir = join(root, 'v2', 'work');
    await mkdir(workdir, { recursive: true });
    execFileSync('git', ['init', '--bare', '-q', bare]);
    const config: SyncConfig = { schemaVersion: 2, transport: 'git', git: { repoUrl: bare } };
    const makeProbe = (sections: readonly string[]) => createHostRemoteChangeProbe({
      syncDir: root,
      credentials: { resolve: async () => undefined },
      gitWorkdir: workdir,
      readConfig: async () => config,
      selectedSections: () => sections,
    });
    const probe = makeProbe(['skills']);
    const absent = await probe('git');
    assert.equal(absent.kind, 'ok');

    const oid1 = await seedRemoteCommit(bare, 'v1');
    const first = await probe('git');
    assert.equal(first.kind, 'ok');
    if (first.kind === 'ok' && absent.kind === 'ok') assert.notEqual(first.token, absent.token);
    assert.equal((await probe('git')).kind, 'ok');
    const again = await probe('git');
    if (first.kind === 'ok' && again.kind === 'ok') assert.equal(again.token, first.token, 'tip 未变令牌必须稳定');

    await seedRemoteCommit(bare, 'v2');
    const oid2 = await git(bare, ['rev-parse', 'refs/heads/dsh-sync-v2']);
    assert.notEqual(oid2, oid1);
    const changed = await probe('git');
    assert.equal(changed.kind, 'ok');
    if (first.kind === 'ok' && changed.kind === 'ok') assert.notEqual(changed.token, first.token);

    const otherSections = await makeProbe(['settings'])('git');
    assert.equal(otherSections.kind, 'ok');
    if (changed.kind === 'ok' && otherSections.kind === 'ok') {
      assert.notEqual(otherSections.token, changed.token, '分区选择变化必须改变 scope 令牌');
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('T1 探测失败返回 unknown（不抛、不伪造不变）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-probe-git-fail-'));
  try {
    const workdir = join(root, 'v2', 'work');
    await mkdir(workdir, { recursive: true });
    const probe = createHostRemoteChangeProbe({
      syncDir: root,
      credentials: { resolve: async () => undefined },
      gitWorkdir: workdir,
      readConfig: async () => ({
        schemaVersion: 2,
        transport: 'git',
        git: { repoUrl: join(root, 'missing-remote.git') },
      }),
    });
    const result = await probe('git');
    assert.equal(result.kind, 'unknown');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('T1 WebDAV/S3 探测：清单对象版本变化才改令牌；缺失版本/不支持返回 unknown', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-probe-dav-'));
  try {
    let etag: string | undefined = 'etag-1';
    const provider = {
      id: 'webdav:fake',
      kind: 'webdav' as const,
      capabilities: new Set(['list', 'read', 'write', 'delete', 'object-version']),
      connect: async () => undefined,
      read: async () => { throw new SyncTransportError('missing', { kind: 'notfound', retryable: false }); },
      getVersion: async () => etag,
    } as unknown as SyncProvider;
    const makeProbe = () => createHostRemoteChangeProbe({
      syncDir: root,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({
        schemaVersion: 2,
        transport: 'webdav',
        webdav: { url: 'https://example.test/dav' },
      }),
      providerFactory: () => provider,
    });
    const probe = makeProbe();
    const first = await probe('webdav');
    assert.equal(first.kind, 'ok');
    const same = await probe('webdav');
    if (first.kind === 'ok' && same.kind === 'ok') assert.equal(same.token, first.token);
    etag = 'etag-2';
    const changed = await probe('webdav');
    if (first.kind === 'ok' && changed.kind === 'ok') assert.notEqual(changed.token, first.token);
    etag = undefined;
    assert.equal((await probe('webdav')).kind, 'unknown');
    etag = 'etag-3';
    const unsupported = createHostRemoteChangeProbe({
      syncDir: root,
      credentials: { resolve: async () => undefined },
      readConfig: async () => ({
        schemaVersion: 2,
        transport: 'webdav',
        webdav: { url: 'https://example.test/dav' },
      }),
      providerFactory: () => ({
        ...provider,
        capabilities: new Set(['list', 'read', 'write', 'delete']),
      } as unknown as SyncProvider),
    });
    assert.equal((await unsupported('webdav')).kind, 'unknown');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

function makeScheduler(probe: (() => Promise<RemoteChangeProbeResult>) | undefined, roundOutcome: () => Promise<{ status: 'success' | 'partial' | 'failed' | 'skipped'; skipReason?: string; error?: string }>) {
  const syncDir = join(tmpdir(), `dcm-probe-sched-${Math.random().toString(36).slice(2)}`);
  let cfg: AutosyncConfig = {
    enabled: true,
    interval: '30m',
    startupMinIntervalMs: 0,
    consecutiveFailures: 0,
    realtime: true,
    remoteCheckMs: 60_000,
    lastRunAt: '',
    lastCheckStatus: 'skipped',
    lastSyncAt: '',
    lastRunStatus: 'skipped',
  };
  let rounds = 0;
  let probeCalls = 0;
  let registered = 0;
  const runs = new RunRegistry();
  const originalRegister = runs.register.bind(runs);
  runs.register = ((...args: Parameters<RunRegistry['register']>) => {
    registered += 1;
    return originalRegister(...args);
  }) as RunRegistry['register'];
  const scheduler = new AutoSyncScheduler({
    syncDir,
    host: { log: { level: 'info', debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined } },
    makeSyncEngine: () => { throw new Error('v1 engine must not run'); },
    msg: (key) => key,
    runs,
    readConfig: async () => cfg,
    writeConfig: async (_channel, next) => { cfg = next; },
    appendHistoryFn: async () => undefined,
    readHistoryFn: async () => ({ schemaVersion: 2, autosyncEntries: [], updatedAt: new Date(0).toISOString() }) as never,
    setTimer: () => 0 as unknown as ReturnType<typeof setTimeout>,
    clearTimer: () => undefined,
    runV2Round: async () => {
      rounds += 1;
      return await roundOutcome() as never;
    },
    ...(probe === undefined
      ? {}
      : {
          probeRemoteChange: async () => {
            probeCalls += 1;
            return await probe();
          },
        }),
  });
  return {
    scheduler,
    counts: () => ({ rounds, probeCalls, registered }),
    config: () => cfg,
  };
}

test('T2 调度门控：remote-poll 令牌未变不调用 v2、不登记活动 run；令牌变化才执行一轮', async () => {
  let token = 'T1';
  const s = makeScheduler(async () => ({ kind: 'ok', token }), async () => ({ status: 'success' }));
  try {
    const first = await s.scheduler.runOnce('git', { reason: 'remote-poll' });
    assert.equal(first.status, 'success');
    assert.deepEqual(s.counts(), { rounds: 1, probeCalls: 1, registered: 1 });

    token = 'T1';
    const second = await s.scheduler.runOnce('git', { reason: 'remote-poll' });
    assert.equal(second.status, 'success');
    assert.equal(second.skipReason, 'upToDate');
    assert.deepEqual(s.counts(), { rounds: 1, probeCalls: 2, registered: 1 }, '未变轮不得登记 run/执行 v2');

    token = 'T2';
    await s.scheduler.runOnce('git', { reason: 'remote-poll' });
    assert.deepEqual(s.counts(), { rounds: 2, probeCalls: 3, registered: 2 }, '令牌变化必须执行一轮');
    await s.scheduler.runOnce('git', { reason: 'remote-poll' });
    assert.deepEqual(s.counts(), { rounds: 2, probeCalls: 4, registered: 2 }, '新令牌稳定后再次跳过');
  } finally {
    await rm(join((s.scheduler as unknown as { syncDir: string }).syncDir), { recursive: true, force: true }).catch(() => undefined);
  }
});

test('T2 调度门控：本地改动绕过令牌；失败/未知不推进令牌，恢复后仍会重试', async () => {
  let token = 'T1';
  let outcome: { status: 'success' | 'failed' | 'partial' | 'skipped'; skipReason?: string } = { status: 'failed' };
  let probeResult: RemoteChangeProbeResult = { kind: 'ok', token };
  const s = makeScheduler(async () => probeResult, async () => outcome);

  await s.scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(s.counts().rounds, 1, '首次无令牌执行');
  await s.scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(s.counts().rounds, 2, '失败轮不得推进令牌，必须重试');

  outcome = { status: 'success' };
  await s.scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(s.counts().rounds, 3);
  const beforeLocal = s.counts();
  await s.scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(s.counts().rounds, beforeLocal.rounds + 1, 'local-change 不受令牌门控');
  assert.equal(s.counts().probeCalls, beforeLocal.probeCalls, '本地改动触发不需要探测');

  probeResult = { kind: 'unknown', reason: 'probe-failed' };
  await s.scheduler.runOnce('git', { reason: 'remote-poll' });
  await s.scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(s.counts().rounds, beforeLocal.rounds + 3, 'unknown 必须每次回退完整轮，绝不跳过');
});
