/**
 * A9 恢复写路径：成功命中 / noop 不写 / 写一半失败回滚 / 真锁下不死锁。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import type { ConfigAdapter, HostContext } from '../../../core/types.ts';
import type { MutationLockPort } from '../../../utils/env-lock.ts';
import { runWithMutationLock } from '../../../utils/env-lock.ts';
import { bindSyncV2LockContext, createSyncV2LockScope } from '../coordinator/lock-scope.ts';
import { canonicalJsonBytes } from './section-scan.ts';
import {
  makeHostRestoreVersion,
  makeTempDirForTest,
} from './host-restore.ts';
import type { HostRestoreFs } from './host-restore.ts';
import { createSyncV2Ledger } from '../state/ledger.ts';

const REL = 'skills/a.txt';
const DESIRED = Buffer.from('desired version\n', 'utf8');
const OLD = Buffer.from('previous version\n', 'utf8');
const DESIRED_HASH = `sha256:${createHash('sha256').update(DESIRED).digest('hex')}`;

async function makeDirs(): Promise<{ home: string; syncDir: string }> {
  const home = await makeTempDirForTest('dcm-restore-home-');
  const syncDir = await makeTempDirForTest('dcm-restore-sync-');
  // 本机快照：<syncDir>/snapshots/sync-1/custom/skills/a.txt + manifest.json
  const snap = join(syncDir, 'snapshots', 'sync-1');
  await mkdir(join(snap, 'custom', 'skills'), { recursive: true });
  await writeFile(join(snap, 'custom', 'skills', 'a.txt'), DESIRED);
  await writeFile(
    join(snap, 'manifest.json'),
    JSON.stringify({
      id: 'sync-1',
      createdAt: '2026-12-01T00:00:00.000Z',
      manifest: { deviceId: 'device-a', sectionIds: ['skills'] },
      sectionHashes: { skills: 'deadbeef' },
    }),
    'utf8',
  );
  return { home, syncDir };
}

function homeFs(home: string, override?: Partial<HostRestoreFs>): HostRestoreFs {
  return {
    readFile: async (rel) => new Uint8Array(await readFile(join(home, rel))),
    writeFile: async (rel, data) => {
      const abs = join(home, rel);
      await mkdir(join(abs, '..'), { recursive: true });
      await writeFile(abs, data);
    },
    remove: async (rel) => {
      await writeFile(join(home, rel), Buffer.alloc(0));
    },
    exists: async (rel) => {
      try {
        await stat(join(home, rel));
        return true;
      } catch {
        return false;
      }
    },
    ...override,
  };
}

async function seedHome(home: string, bytes: Buffer): Promise<void> {
  await mkdir(join(home, 'skills'), { recursive: true });
  await writeFile(join(home, REL), bytes);
}

test('A9 恢复：写后读回 sha256 == 请求 hash', async () => {
  const { home, syncDir } = await makeDirs();
  try {
    await seedHome(home, OLD);
    const restore = makeHostRestoreVersion({ fs: homeFs(home), homeDir: home, profile: 'web', syncDir });
    const result = await restore.restoreVersion(REL, DESIRED_HASH);
    assert.equal(result.action, 'restored');
    const written = await readFile(join(home, REL));
    assert.equal(createHash('sha256').update(written).digest('hex'), DESIRED_HASH.slice('sha256:'.length));
    assert.match(result.safetyCopy?.token ?? '', /^[0-9a-f]{32}$/);
    assert.equal(result.safetyCopy?.existed, true);
  } finally {
    /* temp dirs 保留由 OS 清理；用例各自隔离 */
  }
});

test('A9 noop：目标已是该 hash ⇒ 不写盘（mtime 与字节都不变）', async () => {
  const { home, syncDir } = await makeDirs();
  try {
    await seedHome(home, DESIRED);
    const before = await stat(join(home, REL));
    const restore = makeHostRestoreVersion({ fs: homeFs(home), homeDir: home, profile: 'web', syncDir });
    const result = await restore.restoreVersion(REL, DESIRED_HASH);
    assert.equal(result.action, 'noop');
    const after = await stat(join(home, REL));
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.equal((await readFile(join(home, REL))).toString('utf8'), DESIRED.toString('utf8'));
  } finally {
    /* noop */
  }
});

test('A9 写一半失败：第一次 writeFile 抛错 ⇒ 旧字节回写 + 带码错误', async () => {
  const { home, syncDir } = await makeDirs();
  try {
    await seedHome(home, OLD);
    let calls = 0;
    const base = homeFs(home);
    const poisoned: HostRestoreFs = {
      ...base,
      writeFile: async (rel, data) => {
        calls += 1;
        if (calls === 1) {
          // 模拟半写：先把坏字节落盘，再抛（执行器会把它记成 failed）。
          await base.writeFile(rel, Buffer.from('half-written\n', 'utf8'));
          throw new Error('simulated disk failure');
        }
        await base.writeFile(rel, data);
      },
    };
    const restore = makeHostRestoreVersion({ fs: poisoned, homeDir: home, profile: 'web', syncDir });
    await assert.rejects(
      () => restore.restoreVersion(REL, DESIRED_HASH),
      (error: unknown) => (error as { code?: string }).code === 'restore-write-failed',
    );
    assert.equal((await readFile(join(home, REL))).toString('utf8'), OLD.toString('utf8'));
    assert.equal(calls >= 2, true);
  } finally {
    /* noop */
  }
});

test('A9 真锁下不死锁：外层 runWithMutationLock 持锁后调用 restoreVersion 能完成，acquire 只一次', async () => {
  const { home, syncDir } = await makeDirs();
  try {
    await seedHome(home, OLD);
    let acquireCalls = 0;
    const lockPort = {
      acquire: async () => {
        acquireCalls += 1;
        return { state: 'ACQUIRED' as const, token: 'token-1' as never };
      },
      validate: (_token: unknown): _token is never => true,
      release: async () => undefined,
    } as unknown as MutationLockPort;
    const lockScope = createSyncV2LockScope(lockPort);
    const restore = makeHostRestoreVersion({ fs: homeFs(home), homeDir: home, profile: 'web', syncDir, lockScope });
    const started = performance.now();
    const result = await runWithMutationLock(lockPort, { op: 'sync-v2-restore-test' }, async (lockCtx) =>
      await bindSyncV2LockContext(lockScope, lockCtx, async () =>
        await restore.withMutationGate('sync-v2-restore-version', async () => await restore.restoreVersion(REL, DESIRED_HASH)),
      ),
    );
    const elapsed = performance.now() - started;
    assert.equal(result.action, 'restored');
    assert.equal(acquireCalls, 1);
    assert.ok(elapsed < 5_000, `restore under lock took ${elapsed.toFixed(1)}ms`);
    console.log(`[A9] restore under real lock = ${elapsed.toFixed(1)}ms, acquire calls = ${acquireCalls}`);
  } finally {
    /* noop */
  }
});

test('A9 JSON 分区恢复：通过适配器结构化写回 + 安全副本 + 同内容 noop', async () => {
  const { home, syncDir } = await makeDirs();
  const desiredObj = { theme: 'dark', fontSize: 14 };
  const desiredBytes = canonicalJsonBytes(desiredObj);
  const desiredHash = `sha256:${createHash('sha256').update(desiredBytes).digest('hex')}` as const;

  let currentObj: Record<string, unknown> = { theme: 'light', fontSize: 12 };
  const snap = join(syncDir, 'snapshots', 'sync-1');
  await mkdir(join(snap, 'config'), { recursive: true });
  await writeFile(join(snap, 'config', 'settings.json'), desiredBytes);

  const settingsAdapter = {
    id: 'settings',
    export: async () => ({ sectionId: 'settings', data: currentObj, count: 1 }),
    validate: async () => ({ valid: true, issues: [] }),
    analyzeImport: async (data: Record<string, unknown>) => [
      { id: 'settings:root', sectionId: 'settings', kind: 'Update', description: 'update settings', payload: data },
    ],
    applyItem: async (item: { payload?: Record<string, unknown> }) => {
      if (item.payload !== undefined) currentObj = { ...item.payload };
      return { ok: true };
    },
  } as unknown as ConfigAdapter<unknown>;

  const fakeHost = {
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    platform: 'win32',
    log: { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined },
  } as unknown as HostContext;

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    adapters: [settingsAdapter],
    host: fakeHost,
  });

  const first = await restore.restoreVersion('config/settings.json', desiredHash);
  assert.equal(first.action, 'restored');
  assert.deepEqual(currentObj, desiredObj);
  assert.match(first.safetyCopy?.token ?? '', /^[0-9a-f]{32}$/);

  const second = await restore.restoreVersion('config/settings.json', desiredHash);
  assert.equal(second.action, 'noop');
  assert.equal(second.safetyCopy, null);
});

test('A9 远端 provider.read 第二字节源：本机无快照时从远端拉取并校验 sha256；篡改字节硬拒', async () => {
  const home = await makeTempDirForTest('dcm-restore-remote-home-');
  const syncDir = await makeTempDirForTest('dcm-restore-remote-sync-');
  await seedHome(home, OLD);
  const ledger = createSyncV2Ledger({ syncDir });
  await ledger.appendRecord('tx-remote-1', {
    seq: 1,
    txId: 'tx-remote-1',
    at: '2026-12-16T00:00:00.000Z',
    path: REL,
    afterHash: DESIRED_HASH,
    source: 'remote',
  });
  await ledger.commitTx('tx-remote-1');

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    readRemoteObjectBytes: async (path, hash) => (path === REL && hash === DESIRED_HASH ? DESIRED : null),
  });
  const ok = await restore.restoreVersion(REL, DESIRED_HASH);
  assert.equal(ok.action, 'restored');
  assert.equal((await readFile(join(home, REL))).toString('utf8'), DESIRED.toString('utf8'));

  // 远端返回被篡改的字节 → 必须硬拒且不覆写本机
  const tamperedRestore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    readRemoteObjectBytes: async () => Buffer.from('tampered!\n', 'utf8'),
  });
  await assert.rejects(
    () => tamperedRestore.restoreVersion(REL, DESIRED_HASH),
    (error: unknown) => (error as { code?: string }).code === 'object-bytes-unusable',
  );
  assert.equal((await readFile(join(home, REL))).toString('utf8'), DESIRED.toString('utf8'));
});

test('A9 损坏的本机快照不阻断远端字节：远端已有可用版本时照常恢复', async () => {
  const home = await makeTempDirForTest('dcm-restore-corrupt-home-');
  const syncDir = await makeTempDirForTest('dcm-restore-corrupt-sync-');
  await seedHome(home, OLD);
  const broken = join(syncDir, 'snapshots', 'broken');
  await mkdir(broken, { recursive: true });
  await writeFile(
    join(broken, 'manifest.json'),
    JSON.stringify({
      id: 'broken',
      createdAt: '2026-12-01T00:00:00.000Z',
      manifest: {},
      sectionHashes: 'not-an-object',
    }),
    'utf8',
  );

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    remoteCommitTree: {
      sourceId: 'remote-pin-test',
      readTree: async () => ({ kind: 'ok', entries: [{ path: REL, hash: DESIRED_HASH }] }),
    },
    readRemoteObjectBytes: async (path, hash) => (path === REL && hash === DESIRED_HASH ? DESIRED : null),
  });
  const result = await restore.restoreVersion(REL, DESIRED_HASH);
  assert.equal(result.action, 'restored');
  assert.equal((await readFile(join(home, REL))).toString('utf8'), DESIRED.toString('utf8'));
});

test('A9 JSON 分区恢复不被损坏快照阻断：远端字节可用时照常结构化写回', async () => {
  const home = await makeTempDirForTest('dcm-restore-corrupt-json-home-');
  const syncDir = await makeTempDirForTest('dcm-restore-corrupt-json-sync-');
  const broken = join(syncDir, 'snapshots', 'broken');
  await mkdir(broken, { recursive: true });
  await writeFile(
    join(broken, 'manifest.json'),
    JSON.stringify({
      id: 'broken',
      createdAt: '2026-12-01T00:00:00.000Z',
      manifest: {},
      sectionHashes: 'not-an-object',
    }),
    'utf8',
  );

  const desiredObj = { theme: 'dark', fontSize: 14 };
  const desiredBytes = canonicalJsonBytes(desiredObj);
  const desiredHash = `sha256:${createHash('sha256').update(desiredBytes).digest('hex')}` as const;
  let currentObj: Record<string, unknown> = { theme: 'light', fontSize: 12 };
  const settingsAdapter = {
    id: 'settings',
    export: async () => ({ sectionId: 'settings', data: currentObj, count: 1 }),
    validate: async () => ({ valid: true, issues: [] }),
    analyzeImport: async (data: Record<string, unknown>) => [
      { id: 'settings:root', sectionId: 'settings', kind: 'Update', description: 'update settings', payload: data },
    ],
    applyItem: async (item: { payload?: Record<string, unknown> }) => {
      if (item.payload !== undefined) currentObj = { ...item.payload };
      return { ok: true };
    },
  } as unknown as ConfigAdapter<unknown>;
  const fakeHost = {
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    platform: 'win32',
    log: { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined },
  } as unknown as HostContext;

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    adapters: [settingsAdapter],
    host: fakeHost,
    remoteCommitTree: {
      sourceId: 'remote-pin-test',
      readTree: async () => ({ kind: 'ok', entries: [{ path: 'config/settings.json', hash: desiredHash }] }),
    },
    readRemoteObjectBytes: async (path, hash) =>
      (path === 'config/settings.json' && hash === desiredHash ? desiredBytes : null),
  });
  const result = await restore.restoreVersion('config/settings.json', desiredHash);
  assert.equal(result.action, 'restored');
  assert.deepEqual(currentObj, desiredObj);
});

test('A10 removeLocalObject：hash 匹配时留安全副本并删文件；hash 变更（moved-on）直接拒删', async () => {
  const home = await makeTempDirForTest('dcm-restore-del-home-');
  const syncDir = await makeTempDirForTest('dcm-restore-del-sync-');
  await seedHome(home, OLD);
  let removedPath: string | null = null;
  const fs = homeFs(home, {
    remove: async (rel) => {
      removedPath = rel;
    },
  });
  const restore = makeHostRestoreVersion({ fs, homeDir: home, profile: 'web', syncDir });

  // hash 不匹配 → 拒删
  await assert.rejects(
    () => restore.removeLocalObject(REL, DESIRED_HASH),
    (error: unknown) => (error as { code?: string }).code === 'version-precondition-failed',
  );
  assert.equal(removedPath, null);

  // hash 匹配 → 删除
  const oldHash = `sha256:${createHash('sha256').update(OLD).digest('hex')}` as const;
  await restore.removeLocalObject(REL, oldHash);
  assert.equal(removedPath, REL);
});

test('BUG-17：osHome 分区的对象按 fsForPath 走系统 home 门面，不读 $DSH_HOME', async () => {
  const home = await makeTempDirForTest('dcm-restore-dsh-');
  const osHome = await makeTempDirForTest('dcm-restore-oshome-');
  const syncDir = await makeTempDirForTest('dcm-restore-sync-');
  const rel = 'pluginData/.mnemon/data/x.db';
  const bytes = Buffer.from('db', 'utf8');
  const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}` as const;
  await mkdir(join(osHome, 'pluginData', '.mnemon', 'data'), { recursive: true });
  await writeFile(join(osHome, rel), bytes);

  const base = { homeDir: home, profile: 'web', syncDir };
  // 旧行为：只有一个门面 ⇒ 在 osHome 分区上恒判「不存在」，如实报 precondition-failed（绝不静默当删除成功）。
  const withoutRouting = makeHostRestoreVersion({ ...base, fs: homeFs(home) });
  await assert.rejects(
    () => withoutRouting.removeLocalObject(rel, hash),
    (error: unknown) => (error as { code?: string }).code === 'version-precondition-failed',
  );

  // 注入按分区的门面 ⇒ 读到系统 home，删除落在系统 home 的那份文件上。
  const deletedFromOsHome: string[] = [];
  const withRouting = makeHostRestoreVersion({
    ...base,
    fs: homeFs(home),
    osHomeDir: osHome,
    fsForPath: (path) =>
      path.startsWith('pluginData/')
        ? homeFs(osHome, {
          remove: async (rel) => {
            deletedFromOsHome.push(rel);
            await rm(join(osHome, rel), { force: true });
          },
        })
        : homeFs(home),
  });
  await withRouting.removeLocalObject(rel, hash);
  assert.deepEqual(deletedFromOsHome, [rel], '删除必须走系统 home 门面');
  const stillThere = await stat(join(osHome, rel)).then(() => true, () => false);
  assert.equal(stillThere, false, '系统 home 的那份文件已被删除');
});

test('JSON 分区删除本机：前置校验 + 安全副本 + 适配器结构化清空；不支持清空的适配器如实失败', async () => {
  const { home, syncDir } = await makeDirs();
  let currentObj: Record<string, unknown> = { theme: 'dark' };
  const currentBytes = canonicalJsonBytes(currentObj);
  const currentHash = `sha256:${createHash('sha256').update(currentBytes).digest('hex')}` as const;
  let clearCalls = 0;
  const adapter = {
    id: 'settings',
    export: async () => ({ sectionId: 'settings', data: currentObj, counts: { namespaces: 1 }, warnings: [] }),
    clearLocal: async () => {
      clearCalls += 1;
      currentObj = {};
      return { cleared: 1 };
    },
  } as unknown as ConfigAdapter<unknown>;
  const fakeHost = {
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    platform: 'win32',
    log: { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined },
  } as unknown as HostContext;

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    adapters: [adapter],
    host: fakeHost,
  });

  // 前置条件不符（本机已不是冲突记录里的那一版）→ 拒删、不调用清空
  await assert.rejects(
    () => restore.removeLocalObject('config/settings.json', `sha256:${'0'.repeat(64)}`),
    (error: unknown) => (error as { code?: string }).code === 'version-precondition-failed',
  );
  assert.equal(clearCalls, 0);

  await restore.removeLocalObject('config/settings.json', currentHash);
  assert.equal(clearCalls, 1);
  assert.deepEqual(currentObj, {});

  // 统一安全副本布局：restore-tx/<token>/{meta.json,before.bin}，before.bin 是清空前的规范字节
  const txRoot = join(syncDir, 'v2', 'restore-tx');
  const txDirs = await readdir(txRoot);
  const safetyCopies = await Promise.all(
    txDirs.map(async (dir) => {
      try {
        return new Uint8Array(await readFile(join(txRoot, dir, 'before.bin')));
      } catch {
        return null;
      }
    }),
  );
  const copy = safetyCopies.find((bytes) => bytes !== null);
  assert.ok(copy !== undefined, '必须留下 restore-tx/<token>/before.bin 安全副本');
  assert.deepEqual([...(copy as Uint8Array)], [...currentBytes]);

  // 适配器没有 clearLocal → 明确报不支持，绝不退回裸文件删除或假装成功
  const noClearAdapter = {
    id: 'settings',
    export: async () => ({ sectionId: 'settings', data: currentObj, counts: {}, warnings: [] }),
  } as unknown as ConfigAdapter<unknown>;
  const unsupported = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    adapters: [noClearAdapter],
    host: fakeHost,
  });
  const emptyHash = `sha256:${createHash('sha256').update(canonicalJsonBytes({})).digest('hex')}` as const;
  await assert.rejects(
    () => unsupported.removeLocalObject('config/settings.json', emptyHash),
    (error: unknown) => {
      const err = error as { code?: string; message?: string };
      assert.equal(err.code, 'restore-write-failed');
      assert.match(err.message ?? '', /does not support structured local clear/);
      return true;
    },
  );
});

test('恢复写后复核：JSON 写回结果 hash 不符时回滚到旧值并报 restore-verify-failed', async () => {
  const { home, syncDir } = await makeDirs();
  const desiredObj = { theme: 'dark' };
  const desiredBytes = canonicalJsonBytes(desiredObj);
  const desiredHash = `sha256:${createHash('sha256').update(desiredBytes).digest('hex')}` as const;
  const snap = join(syncDir, 'snapshots', 'sync-1');
  await mkdir(join(snap, 'config'), { recursive: true });
  await writeFile(join(snap, 'config', 'settings.json'), desiredBytes);

  let currentObj: Record<string, unknown> = { theme: 'light' };
  let applyCalls = 0;
  const wrongOnceAdapter = {
    id: 'settings',
    export: async () => ({ sectionId: 'settings', data: currentObj, counts: {}, warnings: [] }),
    validate: async () => ({ valid: true, issues: [] }),
    analyzeImport: async (data: Record<string, unknown>) => [
      { id: 'settings:root', sectionId: 'settings', kind: 'Update', description: 'update', payload: data },
    ],
    applyItem: async (item: { payload?: Record<string, unknown> }) => {
      applyCalls += 1;
      if (applyCalls === 1) {
        currentObj = { theme: 'wrong-write' };
      } else if (item.payload !== undefined) {
        currentObj = { ...item.payload };
      }
      return { ok: true };
    },
  } as unknown as ConfigAdapter<unknown>;
  const fakeHost = {
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    platform: 'win32',
    log: { warn: () => undefined, info: () => undefined, error: () => undefined, debug: () => undefined },
  } as unknown as HostContext;

  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    adapters: [wrongOnceAdapter],
    host: fakeHost,
  });
  await assert.rejects(
    () => restore.restoreVersion('config/settings.json', desiredHash),
    (error: unknown) => (error as { code?: string }).code === 'restore-verify-failed',
  );
  assert.deepEqual(currentObj, { theme: 'light' }, '校验失败必须回滚到写入前的旧值');
  assert.ok(applyCalls >= 2, '至少一次回滚 apply');
});

test('BUG-17/T2 双根（生产面 host.homeFs）：@$/storages/x 走 $DSH_HOME，裸 .a/data/x 走 osHome；错根不落盘', async () => {
  const home = await makeTempDirForTest('dcm-dual-dsh-');
  const osHome = await makeTempDirForTest('dcm-dual-oshome-');
  const syncDir = await makeTempDirForTest('dcm-dual-sync-');
  const dshBytes = Buffer.from('dsh bytes\n', 'utf8');
  const osBytes = Buffer.from('os bytes\n', 'utf8');
  const dshHash = `sha256:${createHash('sha256').update(dshBytes).digest('hex')}` as const;
  const osHash = `sha256:${createHash('sha256').update(osBytes).digest('hex')}` as const;

  const ledger = createSyncV2Ledger({ syncDir });
  await ledger.putBlob(dshBytes);
  await ledger.putBlob(osBytes);
  for (const [txId, targetPath, hash] of [
    ['tx-dsh', '@$/storages/x', dshHash],
    ['tx-os', '.a/data/x', osHash],
  ] as const) {
    await ledger.appendRecord(txId, {
      seq: 1,
      txId,
      at: '2026-12-16T00:00:00.000Z',
      path: targetPath,
      beforeHash: `sha256:${createHash('sha256').update('old').digest('hex')}` as const,
      afterHash: hash,
      source: 'remote',
    });
    await ledger.commitTx(txId);
  }

  const realFs = (root: string): HostRestoreFs => ({
    readFile: async (rel) => new Uint8Array(await readFile(join(root, rel))),
    writeFile: async (rel, data) => {
      const abs = join(root, rel);
      await mkdir(join(abs, '..'), { recursive: true });
      await writeFile(abs, data);
    },
    remove: async (rel) => { await rm(join(root, rel), { force: true }); },
    exists: async (rel) => await stat(join(root, rel)).then(() => true, () => false),
  });
  const homeRootFs = realFs(home);
  const osRootFs = realFs(osHome);
  const host = {
    homeDir: home,
    osHomeDir: osHome,
    profile: 'web',
    fs: homeRootFs,
    homeFs: osRootFs,
  } as unknown as HostContext;
  const restore = makeHostRestoreVersion({
    fs: homeRootFs,
    homeDir: home,
    osHomeDir: osHome,
    profile: 'web',
    syncDir,
    host,
  });

  const dshResult = await restore.restoreVersion('@$/storages/x', dshHash);
  assert.equal(dshResult.path, '@$/storages/x');
  assert.equal(dshResult.action, 'restored');
  assert.deepEqual([...(await readFile(join(home, 'storages', 'x')))], [...dshBytes]);
  assert.equal(await stat(join(home, '@$', 'storages', 'x')).then(() => true, () => false), false);
  assert.equal(await stat(join(osHome, 'storages', 'x')).then(() => true, () => false), false);

  const osResult = await restore.restoreVersion('.a/data/x', osHash);
  assert.equal(osResult.action, 'restored');
  assert.deepEqual([...(await readFile(join(osHome, '.a', 'data', 'x')))], [...osBytes]);
  assert.equal(await stat(join(osHome, '@$')).then(() => true, () => false), false);
  assert.equal(await stat(join(home, '.a', 'data', 'x')).then(() => true, () => false), false);

  await restore.removeLocalObject('.a/data/x', osHash);
  assert.equal(await stat(join(osHome, '.a', 'data', 'x')).then(() => true, () => false), false);
  assert.deepEqual([...(await readFile(join(home, 'storages', 'x')))], [...dshBytes]);
  await restore.removeLocalObject('@$/storages/x', dshHash);
  assert.equal(await stat(join(home, 'storages', 'x')).then(() => true, () => false), false);
});

test('版本保留窗口：无证据且发生过淘汰时返回 version-not-retained，未淘汰仍是 version-record-invalid', async () => {
  const { home, syncDir } = await makeDirs();
  const noneHash = `sha256:${createHash('sha256').update('never-existed').digest('hex')}`;
  const restore = makeHostRestoreVersion({
    fs: homeFs(home),
    homeDir: home,
    profile: 'web',
    syncDir,
    remoteCommitTree: { sourceId: 'test-pin-missing', readTree: async () => ({ kind: 'missing' }) },
  });
  await assert.rejects(
    () => restore.restoreVersion('skills/none.txt', noneHash),
    (error: unknown) => (error as { code?: string }).code === 'version-record-invalid',
  );
  await mkdir(join(syncDir, 'v2', 'ledger'), { recursive: true });
  await writeFile(
    join(syncDir, 'v2', 'ledger', 'retention.json'),
    JSON.stringify({
      schema: 'dcm-sync-ledger-retention-v1',
      evictedTxCount: 1,
      evictedBlobCount: 1,
      lastEvictedAt: '2026-12-18T00:00:00.000Z',
    }),
    'utf8',
  );
  await assert.rejects(
    () => restore.restoreVersion('skills/none.txt', noneHash),
    (error: unknown) => (error as { code?: string }).code === 'version-not-retained',
  );
});
