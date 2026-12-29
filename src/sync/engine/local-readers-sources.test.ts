/**
 * 本机读入器（B1/B2/B3）的三分支夹具：有数据 → 出数据 / 确知没有 → null / 读不出 → 带码错误。
 *
 * 夹具是**真快照目录**（`snapshots/sync-<id>/manifest.json` + 文件区），不是内存桩：
 * 这里要证明的是读入器能从 v1 落盘形态里取到真字节，而不是「函数能被调用」。
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import type { ContentHash } from '../contracts.ts';
import { createSyncV2LocalReaders } from './local-readers.ts';

const SKILL_REL = 'foo/SKILL.md';
const SKILL_OBJECT = 'skills/foo/SKILL.md';
const SKILL_BYTES = Buffer.from('---\nname: demo\n---\nbody\n', 'utf8');

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const SKILL_HASH: ContentHash = `sha256:${sha256Hex(SKILL_BYTES)}`;

async function makeSyncDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-local-readers-'));
}

/**
 * 造一份 v1 快照：`manifest.json` 顶层 `{id,createdAt,manifest:{deviceId,sectionIds},sectionHashes}`，
 * 文件类分区内容落在 `<snap>/<filePrefix><rel>`。
 */
async function writeSnapshot(
  syncDir: string,
  options: {
    readonly id?: string;
    readonly createdAt?: string;
    readonly skills?: Readonly<Record<string, Uint8Array>>;
    readonly encrypted?: boolean;
  } = {},
): Promise<string> {
  const id = options.id ?? 'sync-1';
  const createdAt = options.createdAt ?? '2026-12-01T00:00:00.000Z';
  const dir = join(syncDir, 'snapshots', id);
  await mkdir(dir, { recursive: true });
  const files = options.skills ?? {};
  for (const [rel, bytes] of Object.entries(files)) {
    const abs = join(dir, 'custom', 'skills', ...rel.split('/'));
    await mkdir(join(abs, '..'), { recursive: true });
    await writeFile(abs, bytes);
  }
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id,
      createdAt,
      manifest: { deviceId: 'device-a', sectionIds: ['skills'] },
      sectionHashes: { skills: sha256Hex(Buffer.from('section')) },
    }),
    'utf8',
  );
  if (options.encrypted === true) {
    await writeFile(join(dir, 'sections.encrypted.json'), JSON.stringify({ encrypted: {} }), 'utf8');
  }
  return dir;
}

test('B1 readCurrentHashes: 从最近一份可读快照取到对象路径与 hash', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeSnapshot(syncDir, { skills: { [SKILL_REL]: SKILL_BYTES } });
    const readers = createSyncV2LocalReaders({ syncDir });
    const hashes = await readers.readCurrentHashes();
    assert.deepEqual(hashes, { [SKILL_OBJECT]: SKILL_HASH });
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B1 readCurrentHashes: 可读快照确实为空时给空表（确知没有），不是抛错', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeSnapshot(syncDir, { skills: {} });
    const readers = createSyncV2LocalReaders({ syncDir });
    assert.deepEqual(await readers.readCurrentHashes(), {});
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B1 readCurrentHashes: 没有快照或只有加密快照 ⇒ 带码错误，绝不返回空表', async () => {
  const emptyDir = await makeSyncDir();
  try {
    const readers = createSyncV2LocalReaders({ syncDir: emptyDir });
    await assert.rejects(
      () => readers.readCurrentHashes(),
      (error: unknown) => (error as { code?: unknown }).code === 'current-hashes-undetermined',
    );
  } finally {
    await rm(emptyDir, { recursive: true, force: true });
  }

  const encryptedDir = await makeSyncDir();
  try {
    await writeSnapshot(encryptedDir, { skills: { [SKILL_REL]: SKILL_BYTES }, encrypted: true });
    const readers = createSyncV2LocalReaders({ syncDir: encryptedDir });
    await assert.rejects(
      () => readers.readCurrentHashes(),
      (error: unknown) => (error as { code?: unknown }).code === 'current-hashes-undetermined',
    );
  } finally {
    await rm(encryptedDir, { recursive: true, force: true });
  }
});

test('B3 readObjectBytes: 命中 (path, hash) 时交回原文并复核 sha256', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeSnapshot(syncDir, { skills: { [SKILL_REL]: SKILL_BYTES } });
    const readers = createSyncV2LocalReaders({ syncDir });
    const bytes = await readers.readObjectBytes(SKILL_OBJECT, SKILL_HASH);
    assert.ok(bytes !== null);
    assert.equal(Buffer.compare(Buffer.from(bytes), SKILL_BYTES), 0);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B3 readObjectBytes: 各可读快照都没有这一版 ⇒ null（确知没有）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeSnapshot(syncDir, { skills: { [SKILL_REL]: SKILL_BYTES } });
    const readers = createSyncV2LocalReaders({ syncDir });
    const otherHash = `sha256:${'0'.repeat(64)}`;
    assert.equal(await readers.readObjectBytes(SKILL_OBJECT, otherHash), null);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B3 readObjectBytes: 只有加密快照或 hash 形状非法 ⇒ 带码错误', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeSnapshot(syncDir, { skills: { [SKILL_REL]: SKILL_BYTES }, encrypted: true });
    const readers = createSyncV2LocalReaders({ syncDir });
    await assert.rejects(
      () => readers.readObjectBytes(SKILL_OBJECT, SKILL_HASH),
      (error: unknown) => (error as { code?: unknown }).code === 'object-bytes-undetermined',
    );
    await assert.rejects(
      () => readers.readObjectBytes(SKILL_OBJECT, 'not-a-hash'),
      (error: unknown) => (error as { code?: unknown }).code === 'object-bytes-undetermined',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B2 readConflict: 分区没有 pendingMerge ⇒ null（确知没有冲突）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeSnapshot(syncDir, { skills: { [SKILL_REL]: SKILL_BYTES } });
    const readers = createSyncV2LocalReaders({ syncDir });
    assert.equal(await readers.readConflict(SKILL_OBJECT), null);
    // 非文件类分区的路径（JSON 分区没有对象级形态）：确知没有对象级冲突。
    assert.equal(await readers.readConflict('settings.json'), null);
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B2 readConflict: 分区有 pendingMerge 但 v1 无对象级三方 ⇒ 带码错误，不编空三方', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(
      join(syncDir, 'sync-state.json'),
      JSON.stringify({
        schemaVersion: 3,
        lastSyncAt: '',
        sections: {},
        lastSnapshotId: '',
        ancestorId: '',
        pendingMerge: {
          remoteSnapshotId: 'sync-remote-1',
          sections: ['skills'],
          since: '2026-12-01T00:00:00.000Z',
        },
      }),
      'utf8',
    );
    const readers = createSyncV2LocalReaders({ syncDir });
    await assert.rejects(
      () => readers.readConflict(SKILL_OBJECT),
      (error: unknown) => (error as { code?: unknown }).code === 'conflict-undetermined',
    );
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});

test('B2 readConflict: 状态文件损坏 ⇒ 读取错误上抛（不是 null）', async () => {
  const syncDir = await makeSyncDir();
  try {
    await writeFile(join(syncDir, 'sync-state.json'), '{ not json', 'utf8');
    const readers = createSyncV2LocalReaders({ syncDir });
    await assert.rejects(() => readers.readConflict(SKILL_OBJECT));
  } finally {
    await rm(syncDir, { recursive: true, force: true });
  }
});
