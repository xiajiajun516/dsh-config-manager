/**
 * `readV1StateFile` 的四态读取：missing / unreadable / corrupt / ok。
 *
 * 重点不是「能读出来」，而是**读不出必须能区分**：v1 自己的 `loadSyncState` 把「没有」当空状态、
 * 把损坏直接抛错，迁移器两者都不能沿用（空状态会让迁移写出伪基线，抛错则丢失原因）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readV1StateFile } from './v1-state.ts';

async function makeDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-migrate-state-'));
}

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

test('missing：v1 状态不存在时结论是 missing，不是「空状态」', async () => {
  const dir = await makeDir();
  try {
    const read = await readV1StateFile(join(dir, 'sync-state.json'));
    assert.equal(read.kind, 'missing');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unreadable：路径存在但读不出（EISDIR）必须与 missing 分开', async () => {
  const dir = await makeDir();
  try {
    const statePath = join(dir, 'sync-state.json');
    await mkdir(statePath);
    const read = await readV1StateFile(statePath);
    assert.equal(read.kind, 'unreadable');
    if (read.kind !== 'unreadable') return;
    assert.equal(read.errno, 'EISDIR');
    assert.ok(read.detail.length > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('corrupt/not-json：坏 JSON 带原因与原始字节 hash，不静默降级', async () => {
  const dir = await makeDir();
  try {
    const statePath = join(dir, 'sync-state.json');
    const raw = '{ "schemaVersion": 3, ';
    await writeFile(statePath, raw, 'utf8');
    const read = await readV1StateFile(statePath);
    assert.equal(read.kind, 'corrupt');
    if (read.kind !== 'corrupt') return;
    assert.equal(read.reason, 'not-json');
    assert.equal(read.byteLength, Buffer.byteLength(raw));
    assert.match(read.sha256, /^[0-9a-f]{64}$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('corrupt/schema-unsupported：不认识的 schemaVersion 拒绝迁移而不是猜', async () => {
  const dir = await makeDir();
  try {
    const statePath = join(dir, 'sync-state.json');
    await writeFile(statePath, JSON.stringify({ schemaVersion: 99, sections: {} }), 'utf8');
    const read = await readV1StateFile(statePath);
    assert.equal(read.kind, 'corrupt');
    if (read.kind !== 'corrupt') return;
    assert.equal(read.reason, 'schema-unsupported');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('corrupt/sections-invalid：sections 条目缺 hash 时显式失败', async () => {
  const dir = await makeDir();
  try {
    const statePath = join(dir, 'sync-state.json');
    await writeFile(
      statePath,
      JSON.stringify({ schemaVersion: 3, sections: { skills: { updatedAt: 'x' } } }),
      'utf8',
    );
    const read = await readV1StateFile(statePath);
    assert.equal(read.kind, 'corrupt');
    if (read.kind !== 'corrupt') return;
    assert.equal(read.reason, 'sections-invalid');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ok：v3 状态逐字段归一化，ancestorId 为空串时折成 null', async () => {
  const dir = await makeDir();
  try {
    const statePath = join(dir, 'sync-state.json');
    await writeFile(statePath, JSON.stringify({
      schemaVersion: 3,
      lastSyncAt: '2026-12-01T10:00:00.000Z',
      sections: {
        skills: { hash: HASH_A, updatedAt: '2026-12-01T09:00:00.000Z' },
        agentPresets: { hash: HASH_B },
      },
      transport: { type: 'git', ref: 'https://example.invalid/repo.git' },
      lastSnapshotId: 'snap-1',
      ancestorId: '',
      deviceId: 'dev-1',
      deviceName: 'machine',
      unlandedSections: ['sessions'],
      sessionUnits: { 'unit-1': [{ sessionId: 's1', startSeq: 0, endSeq: 10 }] },
    }), 'utf8');

    const read = await readV1StateFile(statePath);
    assert.equal(read.kind, 'ok');
    if (read.kind !== 'ok') return;
    assert.equal(read.state.schemaVersion, 3);
    assert.equal(read.state.ancestorId, null);
    assert.equal(read.state.lastSnapshotId, 'snap-1');
    assert.equal(read.state.sections['skills']?.hash, HASH_A);
    assert.equal(read.state.sections['agentPresets']?.updatedAt, null);
    assert.deepEqual(read.state.unlandedSections, ['sessions']);
    // F5：v1 自身结构原样搬运，迁移层不改写
    assert.deepEqual(read.state.sessionUnits, { 'unit-1': [{ sessionId: 's1', startSeq: 0, endSeq: 10 }] });
    assert.match(read.sha256, /^[0-9a-f]{64}$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('ok：schemaVersion<3 且无 ancestorId 时按 v1 自身规则 = lastSnapshotId', async () => {
  const dir = await makeDir();
  try {
    const statePath = join(dir, 'sync-state.json');
    await writeFile(statePath, JSON.stringify({
      schemaVersion: 2,
      lastSyncAt: '2026-12-01T10:00:00.000Z',
      sections: { skills: { hash: HASH_A } },
      lastSnapshotId: 'snap-legacy',
    }), 'utf8');
    const read = await readV1StateFile(statePath);
    assert.equal(read.kind, 'ok');
    if (read.kind !== 'ok') return;
    assert.equal(read.state.ancestorId, 'snap-legacy');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
