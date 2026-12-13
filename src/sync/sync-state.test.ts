/**
 * m-sync-transport：sync-state.json 模型测试。
 * - hashSection：JSON 分区与文件类分区的内容 hash（确定性、键序无关、文件序无关）
 * - saveSyncState / loadSyncState：往返、缺省、schemaVersion 校验、损坏 JSON 拒绝
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { hashSection, loadSyncState, saveSyncState, SYNC_STATE_FILE, SYNC_STATE_SCHEMA_VERSION } from './sync-state.ts';
import type { SyncState } from './sync-state.ts';
import type { FileEntry, SectionData } from '../schema/types.ts';

test('hashSection: JSON 分区确定性 + 键序无关（同一内容不同插入序 → 相同 hash）', () => {
  const a: SectionData = { version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 1, secrets: [] } } };
  const b: SectionData = {
    namespaces: { general: { secrets: [], revision: 1, value: { theme: 'dark' } } },
    version: 1,
  } as unknown as SectionData;
  assert.equal(hashSection(a), hashSection(b), '键序无关');
  const c: SectionData = { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 1, secrets: [] } } };
  assert.notEqual(hashSection(a), hashSection(c), '内容变化 hash 必须变化');
  // 确定性：同对象多次调用
  assert.equal(hashSection(a), hashSection(a));
});

test('hashSection: 文件类分区确定性 + 文件序无关，内容变化 → hash 变化', () => {
  const mk = (files: { relativePath: string; data: Uint8Array; contentHash?: string }[]): SectionData => ({
    version: 1,
    files: files.map((f): FileEntry => ({ relativePath: f.relativePath, data: f.data, contentHash: f.contentHash ?? '' })),
  });
  const f1 = { relativePath: 'a.md', data: new TextEncoder().encode('# A\n') };
  const f2 = { relativePath: 'b/skill.md', data: new TextEncoder().encode('# B\n') };
  const x = hashSection(mk([f1, f2]));
  const y = hashSection(mk([f2, f1]));
  assert.equal(x, y, '文件数组顺序无关');
  const z = hashSection(mk([{ ...f1, data: new TextEncoder().encode('# A changed\n') }, f2]));
  assert.notEqual(x, z, '文件内容变化 hash 必须变化');
  // contentHash 字段不参与（以字节为准）
  const w = hashSection(mk([{ relativePath: f1.relativePath, data: f1.data, contentHash: 'trusted' }, f2]));
  assert.equal(x, w, 'contentHash 字段值不影响分区 hash');
});

test('hashSection: JSON 分区与文件类分区 hash 空间不冲突', () => {
  const jsonHash = hashSection({ version: 1, namespaces: {} } as SectionData);
  const fileHash = hashSection({ version: 1, files: [] } as SectionData);
  assert.notEqual(jsonHash, fileHash);
  assert.equal(jsonHash.length, 64);
  assert.equal(fileHash.length, 64);
});

test('saveSyncState / loadSyncState: 完整往返（含 transport 字段）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-'));
  try {
    const state: SyncState = {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-16T12:00:00.000Z',
      sections: {
        settings: { hash: 'a'.repeat(64), updatedAt: '2026-08-16T12:00:00.000Z' },
        skills: { hash: 'b'.repeat(64), updatedAt: '2026-08-16T12:00:00.000Z' },
      },
      transport: { type: 'git', ref: 'main' },
      lastSnapshotId: 'sync-abc',
      ancestorId: '',
    };
    await saveSyncState(tmp, state);
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'));
    assert.equal(raw.schemaVersion, SYNC_STATE_SCHEMA_VERSION);
    assert.equal(raw.ancestorId, '', 'ancestorId 与 lastSnapshotId 一并落盘（v3）');
    assert.deepEqual(await loadSyncState(tmp), state);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: 文件不存在 → 返回缺省空状态（lastSyncAt 为空串，lastSnapshotId 为空串）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-missing-'));
  try {
    const state = await loadSyncState(tmp);
    assert.equal(state.schemaVersion, SYNC_STATE_SCHEMA_VERSION);
    assert.equal(state.lastSyncAt, '');
    assert.equal(state.lastSnapshotId, '');
    assert.deepEqual(state.sections, {});
    assert.equal(state.transport, undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: 不支持的 schemaVersion → 拒绝', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-ver-'));
  try {
    await fs.writeFile(path.join(tmp, SYNC_STATE_FILE), JSON.stringify({ schemaVersion: 99, lastSyncAt: '', sections: {} }), 'utf8');
    await assert.rejects(() => loadSyncState(tmp), /schemaVersion/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: 损坏 JSON → 拒绝（不静默降级）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-bad-'));
  try {
    await fs.writeFile(path.join(tmp, SYNC_STATE_FILE), '{not-json', 'utf8');
    await assert.rejects(() => loadSyncState(tmp));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('saveSyncState: 自动创建目录', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-mkdir-'));
  try {
    const dir = path.join(tmp, 'nested', 'sync');
    await saveSyncState(dir, { schemaVersion: SYNC_STATE_SCHEMA_VERSION, lastSyncAt: '', sections: {}, lastSnapshotId: '' });
    const state = await loadSyncState(dir);
    assert.equal(state.schemaVersion, SYNC_STATE_SCHEMA_VERSION);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: v1 文件 → 内存迁移到 v2 形态（lastSnapshotId=""），不动磁盘', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-v1-'));
  try {
    // 写入一个 schemaVersion=1 的旧文件（缺 lastSnapshotId）
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({
        schemaVersion: 1,
        lastSyncAt: '2026-08-15T00:00:00.000Z',
        sections: { settings: { hash: 'c'.repeat(64), updatedAt: '2026-08-15T00:00:00.000Z' } },
      }),
      'utf8',
    );
    const state = await loadSyncState(tmp);
    assert.equal(state.schemaVersion, SYNC_STATE_SCHEMA_VERSION, '内存中应已升级为 v2');
    assert.equal(state.lastSnapshotId, '', 'v1 文件缺祖先指针时迁移为 ""');
    assert.equal(state.lastSyncAt, '2026-08-15T00:00:00.000Z');
    assert.equal(state.sections.settings?.hash, 'c'.repeat(64));
    // 磁盘上仍是 v1（不就地升级）
    const onDisk = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'));
    assert.equal(onDisk.schemaVersion, 1);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('saveSyncState / loadSyncState: lastSnapshotId 非空往返', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-ancestor-'));
  try {
    const state: SyncState = {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-16T12:00:00.000Z',
      sections: {},
      lastSnapshotId: 'sync-deadbeef-1234',
      ancestorId: 'sync-ancestor-beef',
    };
    await saveSyncState(tmp, state);
    const loaded = await loadSyncState(tmp);
    assert.equal(loaded.lastSnapshotId, 'sync-deadbeef-1234');
    assert.equal(loaded.ancestorId, 'sync-ancestor-beef', '两个 id 各自独立往返');
    assert.deepEqual(loaded, state);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- P0-7：lastSnapshotId（远端 id）与 ancestorId（本地祖先目录名）分离 ---------------- */

test('loadSyncState: v2 文件的 lastSnapshotId 同时迁移为 ancestorId（两语义混用的旧状态不丢基线）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-v2-anc-'));
  try {
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({
        schemaVersion: 2,
        lastSyncAt: '2026-08-15T00:00:00.000Z',
        sections: { settings: { hash: 'd'.repeat(64), updatedAt: '2026-08-15T00:00:00.000Z' } },
        lastSnapshotId: 'sync-v2-mixed',
      }),
      'utf8',
    );
    const state = await loadSyncState(tmp);
    assert.equal(state.schemaVersion, SYNC_STATE_SCHEMA_VERSION, '内存中升级到当前版本');
    assert.equal(state.lastSnapshotId, 'sync-v2-mixed', '远端指针原样保留（push 路径下该值本就是远端 id）');
    assert.equal(state.ancestorId, 'sync-v2-mixed', 'v2 混用的值同时作为本地祖先副本目录名（旧基线不丢）');
    assert.equal(state.sections.settings?.hash, 'd'.repeat(64), '分区基线哈希不丢');
    // 磁盘上仍是 v2（不就地升级，首次 saveSyncState 时才写新版本）
    const onDisk = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'));
    assert.equal(onDisk.schemaVersion, 2);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: v1 文件（无祖先指针）→ lastSnapshotId 与 ancestorId 均为空', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-v1-anc-'));
  try {
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({ schemaVersion: 1, lastSyncAt: '2026-08-15T00:00:00.000Z', sections: {} }),
      'utf8',
    );
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, '');
    assert.equal(state.ancestorId, '');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('saveSyncState / loadSyncState: ancestorId 与 lastSnapshotId 相互独立地往返', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-v3-split-'));
  try {
    const state: SyncState = {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-16T12:00:00.000Z',
      sections: {},
      lastSnapshotId: 'remote-snap-7',
      ancestorId: 'local-anc-9',
    };
    await saveSyncState(tmp, state);
    const loaded = await loadSyncState(tmp);
    assert.equal(loaded.lastSnapshotId, 'remote-snap-7');
    assert.equal(loaded.ancestorId, 'local-anc-9');
    assert.deepEqual(loaded, state);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- 基线纪律：pendingMerge（纯可选字段，不提升 schemaVersion） ---------------- */

test('saveSyncState / loadSyncState: pendingMerge 往返（旧调用方缺省不写该字段）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-pending-'));
  try {
    const state: SyncState = {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-16T12:00:00.000Z',
      sections: {},
      lastSnapshotId: 'sync-base',
      ancestorId: '',
      pendingMerge: { remoteSnapshotId: 'sync-remote', sections: ['settings', 'skills'], since: '2026-08-16T12:00:00.000Z' },
    };
    await saveSyncState(tmp, state);
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'));
    assert.equal(raw.schemaVersion, SYNC_STATE_SCHEMA_VERSION, '纯可选字段不提升 schemaVersion');
    assert.deepEqual(raw.pendingMerge, state.pendingMerge, '逐字落盘');
    const loaded = await loadSyncState(tmp);
    assert.deepEqual(loaded.pendingMerge, state.pendingMerge, '读回形状一致');
    assert.deepEqual(loaded, state);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: 缺 pendingMerge 的旧文件 → 读回形状逐键不变（字段缺席，不是 undefined 键）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-nopending-'));
  try {
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '' }),
      'utf8',
    );
    const state = await loadSyncState(tmp);
    assert.equal('pendingMerge' in state, false, '缺席 = 无待裁决冲突（不凭空造一个空记录）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: 形状损坏/分区清单为空的 pendingMerge → 按「无待裁决冲突」处理，不抛错', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-pending-bad-'));
  try {
    const cases: unknown[] = [
      'not-an-object',
      { remoteSnapshotId: 'x', since: 'y', sections: 'nope' },
      { remoteSnapshotId: 42, since: 'y', sections: ['settings'] },
      { remoteSnapshotId: 'x', sections: ['settings'] }, // 缺 since
      { remoteSnapshotId: 'x', since: 'y', sections: [] }, // 空清单 = 没有内容可记录
    ];
    for (const bad of cases) {
      await fs.writeFile(
        path.join(tmp, SYNC_STATE_FILE),
        JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '', pendingMerge: bad }),
        'utf8',
      );
      const state = await loadSyncState(tmp);
      assert.equal('pendingMerge' in state, false, '损坏形态不得让 loadSyncState 失败: ' + JSON.stringify(bad));
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('loadSyncState: 非字符串 ancestorId（损坏/被篡改）→ 按「无本地祖先副本」处理，不抛错', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-anc-bad-'));
  try {
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: 42 }),
      'utf8',
    );
    const state = await loadSyncState(tmp);
    assert.equal(state.ancestorId, '', '未知形态的目录名不采用（merge 会退化为两方合并）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-state-roundtrip: unlandedSections 落盘 → 读回 → 缺席即空集（不提升 schemaVersion）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-unlanded-'));
  try {
    // 1) 写过 → 读回（重启后必须仍然生效：漏掉白名单就是「静默失效」）
    const base: SyncState = {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-11-15T00:00:00.000Z',
      sections: {},
      ancestorId: '',
      lastSnapshotId: 'snap-1',
      unlandedSections: ['plugins', 'settings'] as SyncState['unlandedSections'],
    };
    await saveSyncState(tmp, base);
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8')) as Record<string, unknown>;
    assert.equal(raw['schemaVersion'], 3, '可选字段不得提升 schemaVersion');
    assert.deepEqual(raw['unlandedSections'], ['plugins', 'settings'], '写盘必须显式带上该字段');
    const back = await loadSyncState(tmp);
    assert.deepEqual(back.unlandedSections, ['plugins', 'settings'], '读盘必须回填（否则重启后静默失效）');

    // 2) 没写过（老文件）→ undefined，视同空集
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '' }),
      'utf8',
    );
    const legacy = await loadSyncState(tmp);
    assert.equal(legacy.unlandedSections, undefined, '老文件读回 undefined（不是 []，也不是报错）');
    assert.deepEqual(legacy.unlandedSections ?? [], [], '调用方视同空集');

    // 3) 空数组落盘 → 读回时字段缺席（与「从未写过」同形，老读侧零感知）
    await saveSyncState(tmp, { ...legacy, unlandedSections: [] });
    const rawEmpty = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8')) as Record<string, unknown>;
    assert.equal('unlandedSections' in rawEmpty, false, '空集不写键');
    assert.equal((await loadSyncState(tmp)).unlandedSections, undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * issue #178：连续未落地轮数的持久化。
 *
 * 这层的判据只有一条：**「没记过」必须读成 `undefined`，不能读成 `{}` 或 0**。面板拿它判
 * 「基线是否过期」，把未知读成空表就等于报「本轮跟随删除可信」——#178 要消灭的正是这句谎话。
 */
test('sync-state: unlandedRounds 往返 —— 缺席=未知（不是空表）、坏值只丢自己、干净落地删键', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-state-rounds-'));
  try {
    // 1) 老文件（没有该字段）⇒ undefined：调用方必须当「说不准」，不许自行补 0
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '' }),
      'utf8',
    );
    const legacy = await loadSyncState(tmp);
    assert.equal(legacy.unlandedRounds, undefined, '老文件读回 undefined（绝不当成「0 轮」）');

    // 2) 正常往返：键序稳定（写入侧恒排序，人工编辑过的乱序文件也读回稳定序）
    const base: SyncState = {
      ...legacy,
      unlandedSections: ['plugins', 'settings'] as SyncState['unlandedSections'],
      unlandedRounds: { settings: 2, plugins: 1 } as SyncState['unlandedRounds'],
    };
    await saveSyncState(tmp, base);
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(raw['unlandedRounds'], { plugins: 1, settings: 2 }, '盘上必须是按键名排序的形态');
    assert.equal(raw['schemaVersion'], 3, '可选字段不得提升 schemaVersion');
    const back = await loadSyncState(tmp);
    assert.deepEqual(back.unlandedRounds, { plugins: 1, settings: 2 });
    assert.deepEqual(Object.keys(back.unlandedRounds ?? {}), ['plugins', 'settings'], '读回键序稳定');

    // 3) 坏值：非对象 / 数组 ⇒ undefined；单条坏值只丢自己（0 / 负数 / 小数 / 字符串 / 空键名）
    for (const bad of [null, 42, 'plugins', ['plugins'], []]) {
      await fs.writeFile(
        path.join(tmp, SYNC_STATE_FILE),
        JSON.stringify({ schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '', unlandedRounds: bad }),
        'utf8',
      );
      assert.equal((await loadSyncState(tmp)).unlandedRounds, undefined, `坏形态 ${JSON.stringify(bad)} 必须落未知`);
    }
    await fs.writeFile(
      path.join(tmp, SYNC_STATE_FILE),
      JSON.stringify({
        schemaVersion: 3, lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '',
        unlandedRounds: { plugins: 3, settings: 0, mcp: -1, prompts: 1.5, skills: '2', '': 4 },
      }),
      'utf8',
    );
    assert.deepEqual(
      (await loadSyncState(tmp)).unlandedRounds,
      { plugins: 3 },
      '只有正整数被接受，其余单条丢弃（不是整份作废、也不虚增轮数）',
    );

    // 4) 干净落地 = 删键：空对象不写进盘面，读回 undefined（判定层因此不会把「已清空」读成「未知」以外的东西）
    await saveSyncState(tmp, { ...back, unlandedRounds: {} as SyncState['unlandedRounds'] });
    const rawEmpty = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8')) as Record<string, unknown>;
    assert.equal('unlandedRounds' in rawEmpty, false, '空轮数表不写键');
    assert.equal((await loadSyncState(tmp)).unlandedRounds, undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
