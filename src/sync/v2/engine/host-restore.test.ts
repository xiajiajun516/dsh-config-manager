/**
 * A9 恢复写路径：成功命中 / noop 不写 / 写一半失败回滚 / 真锁下不死锁。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import type { MutationLockPort } from '../../../utils/env-lock.ts';
import { runWithMutationLock } from '../../../utils/env-lock.ts';
import {
  makeHostRestoreVersion,
  makeTempDirForTest,
} from './host-restore.ts';
import type { HostRestoreFs } from './host-restore.ts';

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
    assert.ok(result.safetyCopy?.token.startsWith('pre-restore/'));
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
    const restore = makeHostRestoreVersion({ fs: homeFs(home), homeDir: home, profile: 'web', syncDir });
    const started = performance.now();
    const result = await runWithMutationLock(lockPort, { op: 'sync-v2-restore-test' }, async () =>
      await restore.withMutationGate('sync-v2-restore-version', async () => await restore.restoreVersion(REL, DESIRED_HASH)),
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
