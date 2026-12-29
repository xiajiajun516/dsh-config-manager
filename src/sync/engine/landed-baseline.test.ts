/**
 * `advanceLocalBaseline` 的回归测试（BUG-02 / BUG-05）。
 *
 * 中心命题一句话：**本机基线只能由「本轮逐对象落地记录」推进**。
 * 任何「按本机现状重扫一遍当基线」的做法都会把未推送的本机新建/编辑写成双端一致，
 * 下一轮 pull 就会据此删本机文件或回滚本机改动（PROBE-03）。
 *
 * 这里用纯函数级断言钉住：未落地对象不进基线、首次配对不抄远端、跳过不推进、
 * 单侧未收敛不推进、删除只走墓碑；再加 generation 链与 fail-closed 形状检查。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { MANIFEST_V2_SCHEMA, MANIFEST_V2_VERSION } from '../contracts.ts';
import type { ManifestV2, ObjectEntry } from '../contracts.ts';
import type { LandedObjectRecord } from '../coordinator/types.ts';
import { advanceLocalBaseline, hasLocalBaselineChange, projectSectionDigest } from './landed-baseline.ts';

/** 合法摘要：`sha256:<64 hex>`（种子必须是十六进制字符，否则 validateManifestV2 直接拒）。 */
const H = (seed: string): string => `sha256:${seed.repeat(64).slice(0, 64)}`;

function entry(path: string, hash: string, size = 10): ObjectEntry {
  return { path, hash, size, kind: 'file' };
}

function manifest(overrides: Partial<ManifestV2> = {}): ManifestV2 {
  const generation = overrides.generation ?? 1;
  return {
    schema: MANIFEST_V2_SCHEMA,
    schemaVersion: MANIFEST_V2_VERSION,
    groupId: 'default',
    generation,
    parentGeneration: generation === 1 ? null : generation - 1,
    createdAt: '2026-12-13T00:00:00.000Z',
    deviceId: 'device-a',
    providerId: 'git',
    objects: {},
    tombstones: {},
    sections: {} as ManifestV2['sections'],
    capabilitiesUsed: [],
    ...overrides,
  };
}

function landed(record: Partial<LandedObjectRecord> & { path: string }): LandedObjectRecord {
  return {
    action: 'in-sync',
    localHash: null,
    remoteHash: null,
    ...record,
  } as LandedObjectRecord;
}

test('BUG-06：落地记录带 sectionId ⇒ 基线条目带上它；不带 ⇒ 字段不出现', () => {
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous: null,
    landed: [
      landed({
        path: 'shared/a.json',
        action: 'in-sync',
        localHash: H('a'),
        remoteHash: H('a'),
        size: 10,
        kind: 'file',
        sectionId: 'pluginData',
      }),
      landed({
        path: 'shared/b.json',
        action: 'in-sync',
        localHash: H('b'),
        remoteHash: H('b'),
        size: 10,
        kind: 'file',
      }),
    ],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T00:00:00.000Z',
  });
  assert.equal(next.objects['shared/a.json']?.sectionId, 'pluginData', '归属必须随落地记录进基线');
  assert.equal(
    Object.prototype.hasOwnProperty.call(next.objects['shared/b.json'], 'sectionId'),
    false,
    '记录没带就不许凭空写该字段（读侧按未知回退前缀）',
  );
});

test('未推送的本机新建绝不进基线（PROBE-03 反向断言）', () => {
  // 旧基线只有 A；本轮落地记录也只报了 A（in-sync）。
  // 本机另有 B（新建、未推送）——它不在 landed 里，就绝不能出现在新基线里。
  const previous = manifest({ objects: { 'custom/a.json': entry('custom/a.json', H('a')) } });
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous,
    landed: [
      landed({
        path: 'custom/a.json',
        action: 'in-sync',
        localHash: H('a'),
        remoteHash: H('a'),
        size: 10,
        kind: 'file',
      }),
    ],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T01:00:00.000Z',
  });

  assert.deepEqual(Object.keys(next.objects), ['custom/a.json']);
  assert.equal(next.objects['custom/a.json']?.hash, H('a'));
  assert.equal(next.generation, 2);
  assert.equal(next.parentGeneration, 1);
});

test('首次配对：基线只含本轮落地对象，绝不抄远端其它分区（BUG-05）', () => {
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous: null,
    landed: [
      landed({
        path: 'custom/prompts.json',
        action: 'pulled',
        localHash: H('b'),
        remoteHash: H('b'),
        size: 42,
        kind: 'file',
      }),
    ],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T01:00:00.000Z',
  });

  assert.deepEqual(Object.keys(next.objects), ['custom/prompts.json']);
  assert.equal(next.objects['custom/prompts.json']?.size, 42);
  assert.equal(next.generation, 1);
  assert.equal(next.parentGeneration, null);
});

test('skipped 不推进基线，也不产生墓碑', () => {
  const previous = manifest({ objects: { 'custom/a.json': entry('custom/a.json', H('a')) } });
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous,
    landed: [landed({ path: 'custom/a.json', action: 'skipped', localHash: H('a'), remoteHash: null })],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T01:00:00.000Z',
  });

  assert.equal(next.objects['custom/a.json']?.hash, H('a'));
  assert.deepEqual(next.tombstones, {});
});

test('双侧未收敛（localHash !== remoteHash）时基线保持旧值，不写新 hash', () => {
  const previous = manifest({ objects: { 'custom/a.json': entry('custom/a.json', H('a')) } });
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous,
    landed: [landed({ path: 'custom/a.json', action: 'merged', localHash: H('d'), remoteHash: H('e') })],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T01:00:00.000Z',
  });

  assert.equal(next.objects['custom/a.json']?.hash, H('a'));
});

test('删除落墓碑（generation = 新代次），objects 同步移除', () => {
  const previous = manifest({ objects: { 'custom/a.json': entry('custom/a.json', H('a')) } });
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous,
    landed: [landed({ path: 'custom/a.json', action: 'removed-local', localHash: null, remoteHash: null })],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T01:00:00.000Z',
  });

  assert.equal(next.objects['custom/a.json'], undefined);
  assert.equal(next.tombstones['custom/a.json']?.generation, 2);
  assert.equal(next.tombstones['custom/a.json']?.deviceId, 'device-a');
});

test('路径重新出现时撤销旧墓碑', () => {
  const previous = manifest({
    tombstones: { 'custom/a.json': { at: '2026-12-13T00:00:00.000Z', deviceId: 'device-a', generation: 1 } },
  });
  const next = advanceLocalBaseline({
    groupId: 'default',
    previous,
    landed: [
      landed({
        path: 'custom/a.json',
        action: 'pulled',
        localHash: H('c'),
        remoteHash: H('c'),
        size: 7,
        kind: 'file',
      }),
    ],
    deviceId: 'device-a',
    providerId: 'git',
    capabilitiesUsed: [],
    at: '2026-12-13T01:00:00.000Z',
  });

  assert.equal(next.objects['custom/a.json']?.hash, H('c'));
  assert.deepEqual(next.tombstones, {});
});

test('已收敛但缺清单形状（size/kind）时 fail-closed，不写半合法基线', () => {
  assert.throws(
    () =>
      advanceLocalBaseline({
        groupId: 'default',
        previous: null,
        landed: [landed({ path: 'custom/a.json', action: 'pulled', localHash: H('b'), remoteHash: H('b') })],
        deviceId: 'device-a',
        providerId: 'git',
        capabilitiesUsed: [],
        at: '2026-12-13T01:00:00.000Z',
      }),
    /carries no manifest shape/,
  );
});

test('T5：无变化轮 hasLocalBaselineChange=false；摘要/收敛变化才 true（无变化轮零写盘）', () => {
  const digest = projectSectionDigest(
    { 'settings/a.json': entry('settings/a.json', H('a'), 10) } as never,
    [],
    false,
  );
  const previous = manifest({
    objects: { 'settings/a.json': entry('settings/a.json', H('a'), 10) },
    sections: { settings: digest } as ManifestV2['sections'],
  });
  const unchanged = [landed({
    path: 'settings/a.json',
    action: 'in-sync',
    localHash: H('a'),
    remoteHash: H('a'),
    size: 10,
    kind: 'file',
  })];
  assert.equal(
    hasLocalBaselineChange({
      previous,
      sectionId: 'settings',
      digest,
      landed: unchanged,
    }),
    false,
    '对象与摘要都没变 ⇒ 不推进基线（不写盘）',
  );
  assert.equal(
    hasLocalBaselineChange({
      previous: null,
      sectionId: 'settings',
      digest: projectSectionDigest({} as never, [], false),
      landed: [landed({ path: 'settings/a.json', action: 'skipped', localHash: H('a'), remoteHash: null })],
    }),
    false,
    '首次配对全是 skipped ⇒ 不建假基线',
  );
  assert.equal(
    hasLocalBaselineChange({
      previous,
      sectionId: 'settings',
      digest,
      landed: [landed({
        path: 'settings/a.json',
        action: 'pulled',
        localHash: H('b'),
        remoteHash: H('b'),
        size: 10,
        kind: 'file',
      })],
    }),
    true,
    '收敛值变化 ⇒ 必须推进基线',
  );
});
