/**
 * G 项单测：冲突扣下按分区隔离允许推非冲突分区 + 同一待裁决远端快照不再每轮重复全量下载。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import { RunRegistry } from '../core/run-registry.ts';
import { nullLogger } from '../utils/logger.ts';
import { AutoSyncScheduler } from './autosync-scheduler.ts';
import type { AutosyncConfig } from './autosync-config.ts';
import type { AutosyncHistoryEntry } from './sync-history.ts';
import { hashSection, loadSyncState } from './sync-state.ts';
import { SyncEngine } from './sync-engine.ts';
import { computeSnapshotMeta, type SyncSnapshot, type SyncSnapshotMeta, type SyncTransport } from './transport.ts';
import { buildConflictIsolatedSnapshot } from './partial-conflict-push.ts';
import type { SyncState } from './sync-state.ts';
import type { FileEntry, FilesSection, PluginsSection, SectionData, SectionId, SettingsSection } from '../schema/types.ts';
import { CURRENT_SCHEMA_VERSION } from '../schema/versions.ts';

class CountingMemTransport implements SyncTransport {
  readonly type = 'git' as const;
  readonly snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  listCount = 0;
  downloadCount = 0;
  uploadCount = 0;

  async list(): Promise<SyncSnapshotMeta[]> {
    this.listCount += 1;
    return [...this.metas];
  }

  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.uploadCount += 1;
    const copy = structuredClone(snapshot);
    this.snapshots.set(copy.id, copy);
    const meta = computeSnapshotMeta(copy);
    this.metas.push(meta);
    return meta;
  }

  async download(id: string): Promise<SyncSnapshot> {
    this.downloadCount += 1;
    const hit = this.snapshots.get(id);
    if (!hit) throw new Error(`missing snapshot ${id}`);
    return structuredClone(hit);
  }

  async delete(id: string): Promise<void> {
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

function makeTestEngine(
  ctx: ReturnType<typeof makeContext>,
  transport: SyncTransport,
  stateDir: string,
  nextId: () => string,
): SyncEngine {
  const adapters = createAdapters({ namespaces: ['general'] }).filter(
    (a) => a.id === 'settings' || a.id === 'agentInstructions',
  );
  return new SyncEngine({
    ctx,
    adapters,
    importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
    transport,
    transportRef: 'mem://repo',
    stateDir,
    localSnapshotsDir: path.join(stateDir, 'local-snaps'),
    snapshotId: nextId,
  });
}

test('G 项(1)：冲突分区（settings）扣下时，非冲突本地改动（agentInstructions）必须成功上行，且远端/祖先均不丢失双侧信息', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-item-g1-'));
  t.after(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

  const ctxA = makeContext('win32', 'C:\\Users\\alice');
  const ctxB = makeContext('win32', 'C:\\Users\\bob');
  ctxA.settings.ns.set('general', { value: { theme: 'base' }, revision: 1, secrets: [] });
  await ctxA.fs.writeFile('AGENTS.md', Buffer.from('base rule\n'));
  ctxB.settings.ns.set('general', { value: { theme: 'base' }, revision: 1, secrets: [] });
  await ctxB.fs.writeFile('AGENTS.md', Buffer.from('base rule\n'));

  const transport = new CountingMemTransport();
  let seq = 0;
  const stateA = path.join(tmp, 'stateA');
  const stateB = path.join(tmp, 'stateB');
  const engA = makeTestEngine(ctxA, transport, stateA, () => `snap-a-${++seq}`);
  const engB = makeTestEngine(ctxB, transport, stateB, () => `snap-b-${++seq}`);

  // 基线：snap-a-1
  await engA.push({ snapshotId: 'snap-base' });
  // Device B 推进远端 snap-B（只改 settings）
  ctxB.settings.ns.set('general', { value: { theme: 'remote-v2' }, revision: 2, secrets: [] });
  await engB.push({ snapshotId: 'snap-B', force: true });

  // Device A 产生真冲突（settings=local-v2）+ 无冲突本地改动（AGENTS.md=local-clean）
  ctxA.settings.ns.set('general', { value: { theme: 'local-v2' }, revision: 2, secrets: [] });
  await ctxA.fs.writeFile('AGENTS.md', Buffer.from('local clean change\n'));

  transport.listCount = 0;
  transport.downloadCount = 0;
  transport.uploadCount = 0;

  let cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300_000,
    consecutiveFailures: 0, realtime: true, conflictPolicy: 'ask',
  };
  const history: AutosyncHistoryEntry[] = [];
  const scheduler = new AutoSyncScheduler({
    syncDir: stateA,
    host: { log: nullLogger() },
    makeSyncEngine: () => makeTestEngine(ctxA, transport, stateA, () => `snap-a-${++seq}`),
    msg: (k, p) => k + (p ? JSON.stringify(p) : ''),
    runs: new RunRegistry(),
    readConfig: async () => cfg,
    writeConfig: async (_c, next) => { cfg = next; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/a/b.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: history, updatedAt: '' }),
    appendHistoryFn: async (entry) => { history.push(entry as AutosyncHistoryEntry); },
  });

  // 1) Round 1：混合冲突轮必须推上去 agentInstructions，同时扣下 settings
  const r1 = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(r1.status, 'partial');
  assert.equal(r1.skipReason, 'conflict');
  assert.deepEqual(r1.conflictedSections, ['settings']);
  assert.ok(r1.pushedSnapshotId && r1.pushedSnapshotId !== '', '非冲突分区必须生成远端快照');
  assert.equal(transport.uploadCount, 1, '非冲突分区必须完成上行');
  assert.equal(transport.downloadCount, 1, 'merge 只下载 1 次，push 复用该快照零额外下载');

  // 远端最新快照同时包含：A 推的非冲突 agentInstructions + B 的 settings（未被 A 丢弃或覆盖）
  const uploaded = transport.snapshots.get(r1.pushedSnapshotId!)!;
  const upSections = uploaded.sections as Record<string, unknown>;
  assert.ok(upSections['agentInstructions'] !== undefined);
  assert.equal(
    (upSections['settings'] as { namespaces?: { general?: { value?: { theme?: string } } } })?.namespaces?.general?.value?.theme,
    'remote-v2',
    '被扣下的 settings 必须沿用远端 version（remote-v2），不得被本地 local-v2 覆盖或从快照抹掉',
  );
  // Device A 本机冲突值保留不动，且预览合并仍能精确看到 3-way 冲突（ancestor=base, local=local-v2, remote=remote-v2）
  assert.equal((ctxA.settings.ns.get('general')?.value as { theme?: string } | undefined)?.theme, 'local-v2');
  const preview = await engA.previewMerge();
  const previewSettings = preview.sections.find((s) => s.id === 'settings');
  assert.equal(previewSettings?.decision, 'conflict', '扣下分区在后续人工裁决视图中仍为 conflict');
  assert.equal(preview.sections.find((s) => s.id === 'agentInstructions')?.decision, 'skip', '已推送的非冲突分区已对齐');

  // 2) 后续多轮 remote-poll 与 interval：零重复下载、零空上传
  const dlAfterR1 = transport.downloadCount;
  const ulAfterR1 = transport.uploadCount;
  await scheduler.runOnce('git', { reason: 'remote-poll' });
  await scheduler.runOnce('git', { reason: 'remote-poll' });
  const rInterval = await scheduler.runOnce('git', { reason: 'interval' });
  assert.equal(transport.downloadCount, dlAfterR1, '后续轮次不得重复 download');
  assert.equal(transport.uploadCount, ulAfterR1, '仅被扣分区有本机改动时不得空推');
  assert.equal(rInterval.status, 'skipped');
  assert.equal(rInterval.skipReason, 'all-conflicted');
});

test('G 项(2)：仅冲突分区改动（无非冲突改动）→ 首轮落 pendingMerge；后续 5m remote-poll 零重复下载；远端推进后恢复拉取', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-item-g2-'));
  t.after(async () => { await fs.rm(tmp, { recursive: true, force: true }); });

  const ctxA = makeContext('win32', 'C:\\Users\\alice');
  const ctxB = makeContext('win32', 'C:\\Users\\bob');
  ctxA.settings.ns.set('general', { value: { theme: 'base' }, revision: 1, secrets: [] });
  await ctxA.fs.writeFile('AGENTS.md', Buffer.from('base rule\n'));
  ctxB.settings.ns.set('general', { value: { theme: 'base' }, revision: 1, secrets: [] });
  await ctxB.fs.writeFile('AGENTS.md', Buffer.from('base rule\n'));

  const transport = new CountingMemTransport();
  const stateA = path.join(tmp, 'stateA');
  const stateB = path.join(tmp, 'stateB');
  let seq = 0;
  const engA = makeTestEngine(ctxA, transport, stateA, () => `snap-a-${++seq}`);
  const engB = makeTestEngine(ctxB, transport, stateB, () => `snap-b-${++seq}`);

  await engA.push({ snapshotId: 'snap-base' });
  ctxB.settings.ns.set('general', { value: { theme: 'remote-v2' }, revision: 2, secrets: [] });
  await engB.push({ snapshotId: 'snap-B', force: true });
  // Device A 仅改了有冲突的 settings（无任何非冲突本地改动）
  ctxA.settings.ns.set('general', { value: { theme: 'local-v2' }, revision: 2, secrets: [] });

  transport.downloadCount = 0;
  transport.uploadCount = 0;
  let cfg: AutosyncConfig = {
    enabled: true, interval: '30m', startupMinIntervalMs: 300_000,
    consecutiveFailures: 0, realtime: true, conflictPolicy: 'ask',
  };
  const scheduler = new AutoSyncScheduler({
    syncDir: stateA,
    host: { log: nullLogger() },
    makeSyncEngine: () => makeTestEngine(ctxA, transport, stateA, () => `snap-a-${++seq}`),
    msg: (k, p) => k + (p ? JSON.stringify(p) : ''),
    runs: new RunRegistry(),
    readConfig: async () => cfg,
    writeConfig: async (_c, next) => { cfg = next; },
    readSyncConfigFn: async () => ({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/a/b.git' } }),
    readHistoryFn: async () => ({ schemaVersion: 1, autosyncEntries: [], updatedAt: '' }),
    appendHistoryFn: async () => {},
  });

  // Round 1：发现冲突并落盘 pendingMerge，无非冲突改动故跳过上传
  const r1 = await scheduler.runOnce('git', { reason: 'local-change' });
  assert.equal(r1.status, 'skipped');
  assert.equal(r1.skipReason, 'conflict');
  assert.equal(transport.downloadCount, 1);
  assert.equal(transport.uploadCount, 0);
  const st = await loadSyncState(stateA);
  assert.equal(st.pendingMerge?.remoteSnapshotId, 'snap-B');

  // Round 2 & Round 3（remote-poll）：同一份 snap-B 不再重复下载
  const p1 = await scheduler.runOnce('git', { reason: 'remote-poll' });
  const p2 = await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(p1.status, 'skipped');
  assert.equal(p1.skipReason, 'conflict');
  assert.equal(p2.skipReason, 'conflict');
  assert.equal(transport.downloadCount, 1, '同一待裁决快照 snap-B 在 remote-poll 下不得重复全量下载');

  // 负例控制：远端一旦出现新快照 snap-C，下次 remote-poll 必须立刻重新下载合并
  ctxB.settings.ns.set('general', { value: { theme: 'remote-v3' }, revision: 3, secrets: [] });
  await engB.push({ snapshotId: 'snap-C', force: true });
  await scheduler.runOnce('git', { reason: 'remote-poll' });
  assert.equal(transport.downloadCount, 2, '远端推进至 snap-C 后必须重新下载评估');

  // 正向安全控制：未经评估的新远端下，盲调 engine.push() 仍被 §7.4 precheck 拒绝
  const uploadsBeforeBlind = transport.uploadCount;
  const blind = await engA.push({ snapshotId: 'blind-push' });
  assert.equal(blind.ok, false);
  assert.equal(blind.conflict, true);
  assert.equal(transport.uploadCount, uploadsBeforeBlind);
});

/* —— AUD-R4-2：`held` ∩ keys(`plainSections`) = ∅ 这条「按构造互斥」的前提，此前只有注释断言 ——
 *
 * 这里只钉**纯函数产物**，不改行为：
 *  ① 键集互斥时：held 分区不进 pushedSections；在隔离快照里沿用**远端**版本
 *     （不是本地值，也不等于「被抹掉」——设计意图见 partial-conflict-push.ts:8-9）。
 *  ② 调用方违约（held 同时出现在 plainSections）时：代码仍以远端值为准 —— 守卫在
 *     `partial-conflict-push.ts:67-70`（`heldSet.has(sid) → snapshotSections[远端] + delete pushedSections[sid]`）。
 *     删掉那处 delete，② 立刻变红；① 不会红（它跑的是互斥输入，本来就踩不到那条分支）。
 * 未钉住、也不改的一面：held 分区若**既不在 remoteSnap.sections、又被塞进 plainSections**，
 * 代码不剔它（互斥只由调用方 `push-skip.ts` 的 `resolvePushTargets` 保证）。
 */

function settingsSection(theme: string): SettingsSection {
  return { version: 1, namespaces: { general: { value: { theme }, revision: theme === 'base' ? 1 : 2, secrets: [] } } };
}

function fileEntry(relativePath: string, text: string): FileEntry {
  const data = Buffer.from(text, 'utf8');
  return { relativePath, data, contentHash: crypto.createHash('sha256').update(data).digest('hex') };
}

function filesSection(relativePath: string, text: string): FilesSection {
  return { version: 1, files: [fileEntry(relativePath, text)] };
}

function pluginsSection(names: readonly string[]): PluginsSection {
  const plugins: PluginsSection['plugins'] = names.map((name) => ({
    name, version: '1.0.0', isBundle: false, inBundles: [], enabled: true,
  }));
  return { version: 1, plugins, patch: [] };
}

function mutexState(baseline: Partial<Record<SectionId, SectionData>>): SyncState {
  const sections: SyncState['sections'] = {};
  for (const [rawId, data] of Object.entries(baseline)) {
    if (data === undefined) continue;
    sections[rawId as SectionId] = { hash: hashSection(data), updatedAt: '2026-11-26T00:00:00.000Z' };
  }
  return { schemaVersion: CURRENT_SCHEMA_VERSION, lastSyncAt: '2026-11-26T00:00:00.000Z', sections, lastSnapshotId: 'snap-base' };
}

function mutexSnapshot(id: string, sections: Partial<Record<SectionId, SectionData>>): SyncSnapshot {
  return {
    id,
    createdAt: '2026-11-26T00:00:00.000Z',
    manifest: {
      schemaVersion: CURRENT_SCHEMA_VERSION, dshVersion: 'test', platform: 'win32',
      sectionIds: Object.keys(sections) as SectionId[], containsSecrets: false,
    },
    sections,
  };
}

test('AUD-R4-2 conflict-isolated-mutex：held 与 plainSections 键集互斥时，隔离快照的 held 分区只取远端值、pushedSections 不含该键', () => {
  const baseSettings = settingsSection('base');
  const remoteSettings = settingsSection('remote-v2');
  const baseAgent = filesSection('AGENTS.md', 'base rule\n');
  const localAgent = filesSection('AGENTS.md', 'local clean change\n');

  // 构造前提（唯一过滤点 = push-skip.ts 的 resolvePushTargets）：held ∩ keys(plainSections) = ∅
  const held: SectionId[] = ['settings', 'mcp'];
  const plainSections: Partial<Record<SectionId, SectionData>> = { agentInstructions: localAgent };
  const plan = buildConflictIsolatedSnapshot({
    held,
    plainSections,
    stateBefore: mutexState({ settings: baseSettings, agentInstructions: baseAgent }),
    remoteSnap: mutexSnapshot('snap-remote', { settings: remoteSettings, agentInstructions: baseAgent }),
    prevAncestor: mutexSnapshot('snap-base', { settings: baseSettings, agentInstructions: baseAgent }),
  });
  if (!plan.ok) assert.fail('互斥输入下必须可隔离推送（返回 ok:false 说明用例前置已失效）');

  // ① held 分区绝不进本轮推送目标；在隔离快照里它取**远端**版本（不是本地值，也不能凭空造）
  assert.equal('settings' in plan.pushedSections, false, 'held=settings 必须是 pushedSections 的删除态');
  assert.deepEqual(plan.snapshotSections.settings, remoteSettings, 'held=settings 的隔离快照值必须沿用远端版本');
  assert.equal('mcp' in plan.snapshotSections, false, '两侧都没有的 held 分区不得被凭空造进快照');
  assert.equal('mcp' in plan.pushedSections, false);

  // ② 互斥的另一半：plainSections 的键必须在 pushedSections，且快照里取本地值
  assert.deepEqual(plan.pushedSections.agentInstructions, localAgent);
  assert.deepEqual(plan.snapshotSections.agentInstructions, localAgent);

  // ③ held 分区的共同祖先内容不被本地值替换（祖先副本只来自 prevAncestor）
  assert.deepEqual(plan.ancestorSections.settings, baseSettings);

  // ④ 全局不变式：pushedSections 的每个键都来自 plainSections，且没有一个是 held
  for (const sid of Object.keys(plan.pushedSections) as SectionId[]) {
    assert.equal(held.includes(sid), false, `pushedSections 不得含 held 分区 ${sid}`);
    assert.ok(sid in plainSections, `pushedSections 的键 ${sid} 必须来自 plainSections`);
  }
});

test('AUD-R4-2 conflict-isolated-mutex：调用方违约把 held 塞进 plainSections 时，代码仍以远端值为准（delete 守卫）', () => {
  const basePlugins = pluginsSection(['base-plugin']);
  const remotePlugins = pluginsSection(['only-remote']);
  const localPlugins = pluginsSection(['only-local']);
  const baseAgent = filesSection('AGENTS.md', 'base rule\n');
  const localAgent = filesSection('AGENTS.md', 'local clean change\n');

  const plan = buildConflictIsolatedSnapshot({
    // 违约输入：held='plugins' 同时出现在 plainSections（真实调用方不会这样传）
    held: ['plugins'],
    plainSections: { plugins: localPlugins, agentInstructions: localAgent },
    stateBefore: mutexState({ plugins: basePlugins, agentInstructions: baseAgent }),
    remoteSnap: mutexSnapshot('snap-remote', { plugins: remotePlugins, agentInstructions: baseAgent }),
  });
  if (!plan.ok) assert.fail('held 分区在远端存在时，本地重叠输入仍必须可隔离推送');

  // ① 远端存在的 held 分区：仍从 pushedSections 删掉（删掉 partial-conflict-push.ts:69 即红）
  assert.equal('plugins' in plan.pushedSections, false, 'held=plugins 必须从 pushedSections 删除');
  // ② 快照里该键取远端版本；本地冲突值绝不上行（第二轮回填 ln.85-88 会把它覆盖成本地值）
  assert.deepEqual(plan.snapshotSections.plugins, remotePlugins, 'held=plugins 的隔离快照值必须沿用远端版本');
  assert.notDeepEqual(plan.snapshotSections.plugins, localPlugins, 'held 分区的本地值绝不能进隔离快照');
  // ③ 非 held 分区照常推进
  assert.deepEqual(plan.pushedSections.agentInstructions, localAgent);
  assert.deepEqual(plan.snapshotSections.agentInstructions, localAgent);
});
