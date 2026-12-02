/**
 * manifest v2 读写与校验的测试（WS-B）。
 *
 * 覆盖 R-03（损坏清单不得静默当不存在）与 R-13（墓碑结构化、可增量合并、有上限策略），
 * 以及 generation 链（R-11）的断链判定。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ManifestV2 } from '../contracts.ts';
import {
  ManifestValidationError,
  TOMBSTONE_SOFT_LIMIT,
  enforceTombstoneLimit,
  mergeTombstones2Way,
  mergeTombstonesThreeWay,
  readLegacyManifestV1,
  readManifestV2,
  serializeManifestV2,
  writeManifestV2,
} from './manifest.ts';
import type { TombstoneMap } from './manifest.ts';

const HASH_A = `sha256:${'a'.repeat(64)}`;
const HASH_B = `sha256:${'b'.repeat(64)}`;

/**
 * 夹具只关心 settings 一个分区；契约 §6.1 的 `sections` 是 `Record<SectionId,…>` 全量类型，
 * 这里显式放宽（不改契约，也不绕过校验：readManifestV2 仍会检查键必须登记在 SECTION_IDS 内）。
 */
const SECTIONS_FIXTURE = {
  settings: { hash: HASH_A, objectCount: 1, encrypted: false },
} as unknown as ManifestV2['sections'];

function makeManifest(overrides: Partial<ManifestV2> = {}): ManifestV2 {
  return {
    schema: 'dsh-sync-manifest',
    schemaVersion: 2,
    groupId: 'group-1',
    generation: 1,
    parentGeneration: null,
    createdAt: '2026-12-02T10:00:00.000Z',
    deviceId: 'device-1',
    providerId: 'git-main',
    objects: {
      'settings/cordis.patch.yml': { path: 'settings/cordis.patch.yml', hash: HASH_A, size: 12, kind: 'file', mode: 420 },
    },
    tombstones: {},
    sections: { ...SECTIONS_FIXTURE },
    capabilitiesUsed: ['list', 'read', 'write'],
    ...overrides,
  };
}

test('readManifestV2：合法清单往返（write → read）后逐字段相等', () => {
  const manifest = makeManifest();
  const bytes = writeManifestV2(manifest);
  const result = readManifestV2(bytes);
  assert.equal(result.kind, 'ok');
  if (result.kind !== 'ok') return;
  assert.deepEqual(result.manifest, manifest);
});

test('readManifestV2：序列化确定（键插入顺序不同也必须字节相同）', () => {
  const forward = makeManifest({
    objects: {
      'settings/cordis.patch.yml': { path: 'settings/cordis.patch.yml', hash: HASH_A, size: 12, kind: 'file', mode: 420 },
      'settings/cordis.yml': { path: 'settings/cordis.yml', hash: HASH_B, size: 3, kind: 'file' },
    },
    tombstones: {
      'settings/old-a.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
      'settings/old-b.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
    },
  });
  const backward = makeManifest({
    objects: {
      'settings/cordis.yml': { path: 'settings/cordis.yml', hash: HASH_B, size: 3, kind: 'file' },
      'settings/cordis.patch.yml': { path: 'settings/cordis.patch.yml', hash: HASH_A, size: 12, kind: 'file', mode: 420 },
    },
    tombstones: {
      'settings/old-b.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
      'settings/old-a.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
    },
  });
  assert.equal(serializeManifestV2(forward), serializeManifestV2(backward));
  // 键序不同但内容相同 ⇒ 写出的字节必须完全一致（内容寻址与"本地有无改动"都依赖这一点）。
  assert.equal(new TextDecoder().decode(writeManifestV2(backward)), serializeManifestV2(forward));
});

test('readManifestV2：null/undefined 才是 missing', () => {
  assert.deepEqual(readManifestV2(null), { kind: 'missing' });
  assert.deepEqual(readManifestV2(undefined), { kind: 'missing' });
});

test('readManifestV2：空内容/坏 JSON 一律 corrupt，绝不回落空清单（R-03）', () => {
  const empty = readManifestV2('');
  assert.equal(empty.kind, 'corrupt');
  if (empty.kind === 'corrupt') assert.equal(empty.reason, 'empty');

  const blank = readManifestV2('   \n\t ');
  assert.equal(blank.kind, 'corrupt');

  const broken = readManifestV2('{"schema": "dsh-sync-manifest", ');
  assert.equal(broken.kind, 'corrupt');
  if (broken.kind === 'corrupt') assert.equal(broken.reason, 'not-json');
});

test('readManifestV2：非 UTF-8 字节判 encoding-invalid', () => {
  const result = readManifestV2(new Uint8Array([0xff, 0xfe, 0x00]));
  assert.equal(result.kind, 'corrupt');
  if (result.kind === 'corrupt') assert.equal(result.reason, 'encoding-invalid');
});

test('readManifestV2：schema / schemaVersion 不匹配各自报对应成因', () => {
  const wrongSchema = readManifestV2(JSON.stringify({ ...makeManifest(), schema: 'dsh-sync' }));
  assert.equal(wrongSchema.kind, 'corrupt');
  if (wrongSchema.kind === 'corrupt') assert.equal(wrongSchema.reason, 'schema-mismatch');

  const wrongVersion = readManifestV2(JSON.stringify({ ...makeManifest(), schemaVersion: 1 }));
  assert.equal(wrongVersion.kind, 'corrupt');
  if (wrongVersion.kind === 'corrupt') assert.equal(wrongVersion.reason, 'version-unsupported');
});

test('readManifestV2：generation 链断裂必须 corrupt（generation 3 不能挂 parent 1）', () => {
  const broken = readManifestV2(JSON.stringify(makeManifest({ generation: 3, parentGeneration: 1 })));
  assert.equal(broken.kind, 'corrupt');
  if (broken.kind === 'corrupt') assert.equal(broken.reason, 'generation-chain-broken');

  const nullParent = readManifestV2(JSON.stringify(makeManifest({ generation: 2, parentGeneration: null })));
  assert.equal(nullParent.kind, 'corrupt');
  if (nullParent.kind === 'corrupt') assert.equal(nullParent.reason, 'generation-chain-broken');

  const ok = readManifestV2(JSON.stringify(makeManifest({ generation: 2, parentGeneration: 1 })));
  assert.equal(ok.kind, 'ok');
});

test('readManifestV2：路径未规范化、hash 形状不符、未登记分区各自报对应成因', () => {
  const dotdot = readManifestV2(
    JSON.stringify(
      makeManifest({
        objects: { '../escape.yml': { path: '../escape.yml', hash: HASH_A, size: 1, kind: 'file' } },
      }),
    ),
  );
  assert.equal(dotdot.kind, 'corrupt');
  if (dotdot.kind === 'corrupt') assert.equal(dotdot.reason, 'path-invalid');

  const badHash = readManifestV2(
    JSON.stringify(
      makeManifest({
        objects: { 'a.yml': { path: 'a.yml', hash: 'sha256:XYZ', size: 1, kind: 'file' } },
      }),
    ),
  );
  assert.equal(badHash.kind, 'corrupt');
  if (badHash.kind === 'corrupt') assert.equal(badHash.reason, 'field-invalid');

  const badSection = readManifestV2(JSON.stringify(makeManifest({ sections: { nope: { hash: HASH_A, objectCount: 0, encrypted: false } } as never })));
  assert.equal(badSection.kind, 'corrupt');
  if (badSection.kind === 'corrupt') assert.equal(badSection.reason, 'unknown-section');
});

test('readManifestV2：同一路径不得同时是对象与墓碑', () => {
  const both = readManifestV2(
    JSON.stringify(
      makeManifest({
        tombstones: {
          'settings/cordis.patch.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
        },
      }),
    ),
  );
  assert.equal(both.kind, 'corrupt');
  if (both.kind === 'corrupt') assert.equal(both.reason, 'field-invalid');
});

test('writeManifestV2：不合法输入抛 ManifestValidationError，不写半合法清单', () => {
  assert.throws(() => writeManifestV2(makeManifest({ generation: 5, parentGeneration: 2 })), ManifestValidationError);
  try {
    writeManifestV2(makeManifest({ generation: 5, parentGeneration: 2 }));
  } catch (err) {
    assert.ok(err instanceof ManifestValidationError);
    assert.equal(err.code, 'generation-chain-broken');
  }
});

test('readLegacyManifestV1：快照目录清单与裸 summary 都只读成事实，且标记需要重扫', () => {
  const snapshotDir = {
    id: 'snap-1',
    createdAt: '2026-11-01T00:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '0.13.0',
      platform: 'win32',
      sectionIds: ['settings', 'ui'],
      containsSecrets: false,
      deviceId: 'device-legacy',
      deviceName: 'legacy-box',
    },
    sectionHashes: { settings: 'old-hash' },
  };
  const result = readLegacyManifestV1(JSON.stringify(snapshotDir));
  assert.equal(result.kind, 'ok');
  if (result.kind !== 'ok') return;
  assert.equal(result.facts.shape, 'snapshot-dir-manifest');
  assert.equal(result.facts.schemaVersion, 1);
  assert.equal(result.facts.deviceId, 'device-legacy');
  assert.deepEqual(result.facts.sectionIds, ['settings', 'ui']);
  assert.equal(result.facts.createdAt, '2026-11-01T00:00:00.000Z');
  assert.equal(result.facts.requiresRescan, true);

  const bare = readLegacyManifestV1(
    JSON.stringify({ schemaVersion: 1, dshVersion: '0.13.0', platform: 'linux', sectionIds: ['settings'], containsSecrets: true }),
  );
  assert.equal(bare.kind, 'ok');
  if (bare.kind !== 'ok') return;
  assert.equal(bare.facts.shape, 'manifest-summary');
  assert.equal(bare.facts.createdAt, null);
  assert.equal(bare.facts.containsSecrets, true);
});

test('readLegacyManifestV1：缺 sectionIds 或含未登记分区判 corrupt', () => {
  const missing = readLegacyManifestV1(JSON.stringify({ schemaVersion: 1 }));
  assert.equal(missing.kind, 'corrupt');

  const unknown = readLegacyManifestV1(JSON.stringify({ schemaVersion: 1, sectionIds: ['nope'] }));
  assert.equal(unknown.kind, 'corrupt');
  if (unknown.kind === 'corrupt') assert.equal(unknown.reason, 'unknown-section');
});

test('mergeTombstones2Way（R-13）：并集 + generation 更大者胜 + 同代用 deviceId 稳定收敛', () => {
  const left: TombstoneMap = {
    'a.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 3 },
    'c.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
  };
  const right: TombstoneMap = {
    'a.yml': { at: '2026-12-02T00:00:00.000Z', deviceId: 'device-2', generation: 9 },
    'b.yml': { at: '2026-12-02T00:00:00.000Z', deviceId: 'device-2', generation: 2 },
  };
  const merged = mergeTombstones2Way(left, right);
  assert.deepEqual(Object.keys(merged).sort(), ['a.yml', 'b.yml', 'c.yml']);
  assert.equal(merged['a.yml']?.deviceId, 'device-2');
  assert.equal(merged['a.yml']?.generation, 9);

  const tieA: TombstoneMap = { 'x': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-b', generation: 4 } };
  const tieB: TombstoneMap = { 'x': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-a', generation: 4 } };
  const tieMerged = mergeTombstones2Way(tieA, tieB);
  assert.equal(tieMerged['x']?.deviceId, 'device-a');
  assert.deepEqual(mergeTombstones2Way(tieB, tieA), tieMerged);
});

test('mergeTombstonesThreeWay（R-13）：一侧撤墓碑 = 复活尝试 → resurrected 冲突且墓碑保留', () => {
  const base: TombstoneMap = {
    'gone.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 2 },
  };
  const local: TombstoneMap = {};
  const remote: TombstoneMap = {
    'gone.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 2 },
  };
  const result = mergeTombstonesThreeWay(base, local, remote);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0]?.path, 'gone.yml');
  assert.equal(result.conflicts[0]?.reason, 'resurrected');
  assert.ok(result.merged['gone.yml'] !== undefined);

  const bothRemoved = mergeTombstonesThreeWay(base, {}, {});
  assert.equal(bothRemoved.conflicts.length, 0);
  assert.equal(bothRemoved.merged['gone.yml'], undefined);
});

test('enforceTombstoneLimit（R-13）：按 at 淘汰最旧并报告 overflow；上限内不动', () => {
  const tombstones: TombstoneMap = {
    'old.yml': { at: '2026-01-01T00:00:00.000Z', deviceId: 'device-1', generation: 900 },
    'mid.yml': { at: '2026-06-01T00:00:00.000Z', deviceId: 'device-1', generation: 1 },
    'new.yml': { at: '2026-12-01T00:00:00.000Z', deviceId: 'device-1', generation: 2 },
  };
  const trimmed = enforceTombstoneLimit(tombstones, 2);
  assert.equal(trimmed.overflow, true);
  assert.deepEqual(trimmed.dropped, ['old.yml']);
  assert.deepEqual(Object.keys(trimmed.kept).sort(), ['mid.yml', 'new.yml']);

  const untouched = enforceTombstoneLimit(tombstones, TOMBSTONE_SOFT_LIMIT);
  assert.equal(untouched.overflow, false);
  assert.deepEqual(untouched.dropped, []);
  assert.equal(Object.keys(untouched.kept).length, 3);

  assert.throws(() => enforceTombstoneLimit(tombstones, -1), RangeError);
});
