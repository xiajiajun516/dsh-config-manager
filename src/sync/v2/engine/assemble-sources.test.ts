/**
 * A：装配点扩展。判据只有一条 —— 注入什么就用什么，没注入的源继续缺失。
 *
 * 用假读入器覆盖 7 个方法，避免对真磁盘形态的依赖；本机读入器的三分支在
 * `local-readers-sources.test.ts` 里单独钉。
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ContentHash, ObjectPath } from '../contracts.ts';
import type { SyncV2LocalReaders } from './local-readers.ts';
import { makeSyncV2Engine } from './assemble.ts';
import { SyncV2EngineError } from './port.ts';

function fakeReaders(overrides: Partial<SyncV2LocalReaders> = {}): SyncV2LocalReaders {
  return {
    readDeviceRecords: async () => [{ deviceId: 'device-a', deviceName: 'A', lastSeenAt: null }],
    countActiveDevices: async () => 1,
    currentDeviceId: () => 'device-a',
    resolveVersion: async () => true,
    resolveVersionEvidence: async () => ({ kind: 'proven', sourceId: 'fake' }),
    readCurrentHashes: async () => ({}),
    readConflict: async () => null,
    readObjectBytes: async () => null,
    ...overrides,
  };
}

async function makeSyncDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-assemble-'));
}

test('A assemble: 假读入器接到设备源（有数据出数据）', async () => {
  const syncDir = await makeSyncDir();
  try {
    const engine = makeSyncV2Engine(syncDir, { readers: fakeReaders() });
    const view = await engine.listDevices();
    assert.equal(view.length, 1);
    assert.equal(view[0]?.deviceId, 'device-a');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A assemble: readConflict 的 null 走 404 not-found，不被当成「读不出」', async () => {
  const syncDir = await makeSyncDir();
  try {
    const engine = makeSyncV2Engine(syncDir, { readers: fakeReaders() });
    await assert.rejects(
      () => engine.conflictTriple('skills/foo/SKILL.md' as ObjectPath),
      (error: unknown) => error instanceof Error && error.name === 'SyncV2NotFoundError',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A assemble: 注入的 readConflict 优先于读入器', async () => {
  const syncDir = await makeSyncDir();
  try {
    const engine = makeSyncV2Engine(syncDir, {
      readers: fakeReaders(),
      readConflict: async (path) => ({
        path,
        reason: 'both-modified-same-region',
        ancestor: { hash: null, text: 'a' },
        local: { hash: null, text: 'b' },
        remote: { hash: null, text: 'c' },
      }),
    });
    const triple = await engine.conflictTriple('skills/foo/SKILL.md' as ObjectPath);
    assert.equal(triple.reason, 'both-modified-same-region');
    assert.equal(triple.local.text, 'b');
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A assemble: 没有 restoreVersion 时恢复报结构化错误（读侧仍可用）', async () => {
  const syncDir = await makeSyncDir();
  try {
    const engine = makeSyncV2Engine(syncDir, { readers: fakeReaders() });
    await assert.rejects(
      () => engine.restoreVersion('skills/foo/SKILL.md' as ObjectPath, `sha256:${'a'.repeat(64)}` as ContentHash),
      (error: unknown) => error instanceof SyncV2EngineError && error.code === 'restore-aborted',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('A assemble: undo 已接账本三件套，无该 tx 走 not-found（不再是 capability-missing）', async () => {
  const syncDir = await makeSyncDir();
  try {
    const engine = makeSyncV2Engine(syncDir, { readers: fakeReaders() });
    await assert.rejects(
      () => engine.planUndo('tx-1'),
      (error: unknown) => error instanceof Error && error.name === 'SyncV2NotFoundError',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
