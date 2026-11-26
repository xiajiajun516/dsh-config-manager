/**
 * issue #146：**未裁决冲突的分区不得随本轮推送上行**（SyncPushOptions.skipSections）。
 *
 * 事故形态（真机）：A 机推了 19 个插件，B 机只有 18 个且基线为空 → B 的 pull 把 plugins 判成
 * 冲突（一个都不落地），但 B 的 Phase C 照样 push 全量导出 ⇒ 远端最新快照的 plugins 被压成 18 条。
 * 修法：调用方（自动同步）把「本轮仍未裁决的分区」作为 skipSections 下传，引擎在**计算推送目标
 * 的那一处**扣掉它们；push 与 previewPush 共用同一处过滤（预览 = 实际）。
 *
 * 契约（对应票面 Agent Brief）：
 *  - skipSections 缺省 = 不扣任何分区；force:true 时即使传了也不扣（强推 = 用户明确覆盖）；
 *  - 部分扣下：只推剩余分区，基线只记已推分区，待裁决只剔除已推分区（保留被扣下分区的 since）；
 *  - 全扣下：不上传、不新建快照、不改基线、不动待裁决 → ok:true + skipped:'all-conflicted'；
 *  - previewPush 空目标要区分「全被冲突扣下」与「没有可同步分区」。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SyncEngine } from './sync-engine.ts';
import { explainFullyHeld, HELD_REASON_KEYS, pendingMergeAfterPush, resolveHeldSections, unlandedDroppedByUpload } from './push-skip.ts';
import { engineMsg, setEngineLocale } from '../core/engine-locale.ts';
import { memoAsync } from '../utils/async-once.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import { loadSyncState, saveSyncState, SYNC_STATE_FILE } from './sync-state.ts';
import type { SectionId } from '../schema/types.ts';
import { computeSnapshotMeta } from './transport.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import { zhMsg } from '../core/messages.ts';

class MemTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  calls: string[] = [];

  async list(): Promise<SyncSnapshotMeta[]> {
    this.calls.push('list');
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }

  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.calls.push('upload');
    this.snapshots.set(snapshot.id, snapshot);
    this.metas = this.metas.filter((m) => m.id !== snapshot.id);
    this.metas.push(computeSnapshotMeta(snapshot));
    return computeSnapshotMeta(snapshot);
  }

  async download(id: string): Promise<SyncSnapshot> {
    this.calls.push('download');
    const snap = this.snapshots.get(id);
    if (snap === undefined) throw new Error('missing snapshot: ' + id);
    return snap;
  }

  async delete(id: string): Promise<void> {
    this.calls.push('delete');
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

type Ctx = ReturnType<typeof makeContext>;

function seed(ctx: Ctx): void {
  ctx.settings.ns.set('general', { value: { theme: 'dark', language: 'zh-CN' }, revision: 1, secrets: [] });
  for (const name of ['alpha', 'beta']) {
    ctx.plugins.installed.set(name, { name, version: '1.0.0', enabled: true });
  }
}

function makeEngine(ctx: Ctx, transport: SyncTransport, stateDir: string): SyncEngine {
  const adapters = createAdapters({ namespaces: ['general'] });
  const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
  return new SyncEngine({
    ctx,
    transport,
    stateDir,
    adapters,
    importer,
    now: () => new Date('2026-11-15T12:00:00.000Z'),
  } as ConstructorParameters<typeof SyncEngine>[0]);
}

/** 每个用例独立临时目录（stateDir 就是 tmp 本身，便于直接读写 sync-state.json）。 */
async function withTmp(fn: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-skip-'));
  try {
    await fn(tmp);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

function setup(tmp: string): { ctx: Ctx; transport: MemTransport; engine: SyncEngine } {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  seed(ctx);
  const transport = new MemTransport();
  return { ctx, transport, engine: makeEngine(ctx, transport, tmp) };
}

/** 直接改盘上的 pendingMerge（模拟「上一轮 merge 判了冲突、还没裁决」）。 */
async function seedPendingMerge(tmp: string, sections: SectionId[], since: string): Promise<void> {
  const state = await loadSyncState(tmp);
  await saveSyncState(tmp, {
    ...state,
    pendingMerge: { remoteSnapshotId: state.lastSnapshotId, sections, since },
  });
}

/** 直接改盘上的 unlandedSections（模拟「上一轮恢复只装上了一部分」）。 */
async function seedUnlanded(tmp: string, sections: SectionId[]): Promise<void> {
  const state = await loadSyncState(tmp);
  await saveSyncState(tmp, { ...state, unlandedSections: sections });
}

test('#146 缺省不扣分区：push 仍把 portable 分区全量上行', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const report = await engine.push({ snapshotId: 'snap-1' });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.equal(report.skipped, undefined, '没传 skipSections ⇒ 不是「全扣下」');
    const uploaded = transport.snapshots.get('snap-1');
    assert.ok(uploaded !== undefined);
    const keys = Object.keys(uploaded.sections);
    assert.ok(keys.includes('plugins') && keys.includes('settings'), '缺省必须带上 plugins 与 settings：' + keys.join(','));
  });
});

test('#146 部分扣下：被扣分区不上行，其余分区照推，基线只记已推分区', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const report = await engine.push({ snapshotId: 'snap-1', skipSections: ['plugins'] });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.equal(report.sections.includes('plugins'), false, '报告里的 sections 只能是真正推上去的分区');
    assert.ok(report.sections.includes('settings'), '其余分区照推');
    const uploaded = transport.snapshots.get('snap-1');
    assert.ok(uploaded !== undefined);
    assert.equal('plugins' in uploaded.sections, false, '快照里不得出现被扣下的 plugins');
    assert.ok('settings' in uploaded.sections, '其余分区必须进快照');

    const state = await loadSyncState(tmp);
    assert.equal(state.sections.plugins, undefined, '基线不得记录没推上去的分区');
    assert.ok(state.sections.settings !== undefined, '已推分区必须进基线');
  });
});

test('#146 全扣下：不上传、不新建快照、不改基线、不动待裁决', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    // 先推一次建立基线，再模拟「上一轮判了 plugins 冲突、未裁决」
    const first = await engine.push({ snapshotId: 'snap-1' });
    assert.equal(first.ok, true);
    await seedPendingMerge(tmp, ['plugins'], '2026-11-14T00:00:00.000Z');
    const before = await loadSyncState(tmp);
    transport.calls.length = 0;

    // 全部目标分区一起扣下（portable 全量由预览取，避免把「可同步面」写死在测试里）
    const all = (await engine.previewPush({})).sections.map((s) => s.section);
    assert.ok(all.includes('plugins') && all.length > 1);
    const report = await engine.push({ snapshotId: 'snap-2', skipSections: all });
    assert.equal(report.ok, true, '全扣下不是失败：' + JSON.stringify(report.warnings));
    assert.equal(report.skipped, 'all-conflicted', '必须显式区分「什么都没推」与「推成功」');
    assert.equal(report.snapshotId, '', '没有新快照就不能给一个 id');
    assert.deepEqual(report.sections, []);
    // 文案点名被扣分区：用裸分区 id（与其它引擎消息同口径，见 sync.skipNonPortable）——
    // 反过来把英文 displayName 塞进中文句子才是错的那一面。
    assert.ok((report.message ?? '').includes('plugins'), '文案要说明是哪些分区被冲突扣下');
    assert.equal((report.message ?? '').includes(sectionMeta('plugins').displayName), false, '中文文案不得夹英文 displayName');

    assert.equal(transport.calls.includes('upload'), false, '全扣下绝不能上传');
    assert.equal(transport.metas.length, 1, '远端快照数不变');

    const after = await loadSyncState(tmp);
    assert.equal(after.lastSnapshotId, before.lastSnapshotId, '基线不得前进');
    assert.deepEqual(after.pendingMerge, before.pendingMerge, '待裁决原样保留（含 since）');
    assert.deepEqual(after.sections, before.sections, '分区基线不得变动');
  });
});

test('#146 待裁决分区不因「本轮没点名」而放行，since 原样保留', async () => {
  await withTmp(async (tmp) => {
    const { engine } = setup(tmp);
    const first = await engine.push({ snapshotId: 'snap-1' });
    assert.equal(first.ok, true);
    await seedPendingMerge(tmp, ['plugins', 'settings'], '2026-11-14T00:00:00.000Z');

    const report = await engine.push({ snapshotId: 'snap-2', skipSections: ['plugins'] });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.equal(report.sections.includes('settings'), false, 'settings 仍在待裁决 ⇒ 本轮同样不能上行');

    const state = await loadSyncState(tmp);
    assert.deepEqual(state.pendingMerge?.sections, ['plugins', 'settings'], '待裁决只在真正推上去之后才消解');
    assert.equal(state.pendingMerge?.since, '2026-11-14T00:00:00.000Z', '同一批待裁决保留首次时间');
  });
});

test('#146 force:true 时不扣分区（强推 = 用户明确覆盖远端）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const report = await engine.push({ snapshotId: 'snap-1', force: true, skipSections: ['plugins'] });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    const uploaded = transport.snapshots.get('snap-1');
    assert.ok(uploaded !== undefined);
    assert.ok('plugins' in uploaded.sections && 'settings' in uploaded.sections, 'force 必须带上全部目标分区');
  });
});

test('#146 预览与 push 同口径：扣下分区不出现在预览里；全扣下与「没有可同步分区」文案不同', async () => {
  await withTmp(async (tmp) => {
    const { engine } = setup(tmp);

    const partial = await engine.previewPush({ skipSections: ['plugins'] });
    assert.equal(partial.ok, true);
    const previewIds = partial.sections.map((s) => s.section);
    assert.equal(previewIds.includes('plugins'), false, '预览 = 实际：扣下的分区不出现');
    assert.ok(previewIds.includes('settings'), '其余分区照常在预览里');

    const all = (await engine.previewPush({})).sections.map((s) => s.section);
    const allHeld = await engine.previewPush({ skipSections: all });
    // issue #146：预览与 push 同口径 —— 全扣下不是错误（push 回 ok:true + skipped），预览同样不报错
    assert.equal(allHeld.ok, true, '全扣下不是错误：与 push 同口径回 ok:true');
    assert.equal(allHeld.skipped, 'all-conflicted', '预览也要能区分「全扣下」与「没有可同步分区」');
    assert.deepEqual(allHeld.sections, []);
    assert.equal(
      allHeld.message,
      zhMsg('sync.pushAllNamed', { sections: all.join(', ') }),
      '纯点名跳过必须有「被点名跳过」的独立文案（审计 AUD-S3R2-5：零冲突的一轮不许冒用「仍待裁决」）',
    );

    // 对照组：不是冲突扣下，而是「没有任何可同步分区」
    const nothing = await engine.previewPush({ sections: ['secrets'] });
    assert.equal(nothing.ok, false);
    assert.equal(nothing.message, zhMsg('sync.noPortableSections'), '两种空目标必须能区分');
  });
});

test('#146 磁盘上仍待裁决的分区也一并扣下（调用方只点名一部分）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const first = await engine.push({ snapshotId: 'snap-1' });
    assert.equal(first.ok, true, '先建基线：' + JSON.stringify(first.warnings));
    await seedPendingMerge(tmp, ['plugins'], '2026-11-14T00:00:00.000Z');

    const report = await engine.push({ snapshotId: 'snap-2', skipSections: ['settings'] });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.equal(report.sections.includes('plugins'), false, '待裁决分区绝不上行（即使调用方没点名）');
    assert.equal(report.sections.includes('settings'), false, '点名分区照扣');
    const uploaded = transport.snapshots.get('snap-2');
    assert.ok(uploaded !== undefined);
    assert.equal('plugins' in uploaded.sections, false, '快照里不得出现待裁决的 plugins');

    const state = await loadSyncState(tmp);
    assert.deepEqual(state.pendingMerge?.sections, ['plugins'], '被扣分区的待裁决必须原样保留');
    assert.equal(state.pendingMerge?.since, '2026-11-14T00:00:00.000Z', 'since 不得被本轮刷新');
  });
});

test('#146 读不到状态时只扣点名分区，且绝不抹掉待裁决', async () => {
  const boom = async (): Promise<{ pendingMerge?: { remoteSnapshotId: string; sections: SectionId[]; since: string } }> => {
    throw new Error('state unreadable');
  };
  const held = await resolveHeldSections({ skipSections: ['plugins'] }, boom);
  assert.deepEqual([...held.held], ['plugins'], '读失败只扣点名分区（不猜）');
  assert.equal((await resolveHeldSections({}, boom)).held.size, 0, '没点名分区 ⇒ 不扣（手动推送照旧）');
  assert.equal((await resolveHeldSections({ force: true, skipSections: ['plugins'] }, boom)).held.size, 0, 'force 不扣');
  assert.equal(
    await pendingMergeAfterPush(boom, ['plugins']),
    undefined,
    '读失败必须返回 undefined：recordBaseline 只在 null 时删字段，返回 null 等于抹掉待裁决',
  );
});


test('#146 本轮没判出新冲突也要扣下磁盘上的待裁决（skipSections 传空数组）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const first = await engine.push({ snapshotId: 'snap-1' });
    assert.equal(first.ok, true, '先建基线：' + JSON.stringify(first.warnings));
    await seedPendingMerge(tmp, ['plugins'], '2026-11-14T00:00:00.000Z');

    const report = await engine.push({ snapshotId: 'snap-2', skipSections: [] });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.equal(report.sections.includes('plugins'), false, '上一轮留下的待裁决分区绝不上行');
    assert.ok(report.sections.includes('settings'), '其余分区照推');
    const uploaded = transport.snapshots.get('snap-2');
    assert.ok(uploaded !== undefined);
    assert.equal('plugins' in uploaded.sections, false);

    const state = await loadSyncState(tmp);
    assert.deepEqual(state.pendingMerge?.sections, ['plugins'], '待裁决仍挂着');
    assert.equal(state.pendingMerge?.since, '2026-11-14T00:00:00.000Z', 'since 原样保留');
  });
});

test('#146 待裁决按「推上去的分区」剔除：不在候选里的分区记录必须留下', async () => {
  const state = { pendingMerge: { remoteSnapshotId: 'r1', sections: ['plugins', 'sessions'] as SectionId[], since: '2026-11-14T00:00:00.000Z' } };
  const kept = await pendingMergeAfterPush(async () => state, ['plugins']);
  assert.deepEqual(kept?.sections, ['sessions'], 'sessions 本轮没推上去（不在候选）⇒ 记录不得被剔除');
  assert.equal(kept?.since, '2026-11-14T00:00:00.000Z');
  assert.equal(await pendingMergeAfterPush(async () => state, ['plugins', 'sessions']), null, '全推上去才清空');
  const set = await resolveHeldSections({ skipSections: [] }, async () => state);
  assert.deepEqual([...set.held], ['plugins', 'sessions'], '空数组 = 仍按磁盘待裁决扣');
});

test('memoAsync：同一轮只读一次 sync-state（扣下集合与推送后待裁决必须看同一份）', async () => {
  let reads = 0;
  const load = memoAsync(async () => {
    reads += 1;
    return { pendingMerge: { sections: ['plugins'] as SectionId[], since: '2026-11-14T00:00:00.000Z' } };
  });
  const first = await load();
  const second = await load();
  assert.equal(reads, 1, '两次取用只触发一次磁盘读');
  assert.equal(first, second, '两处看到的必须是同一份状态对象');
});

test('memoAsync：失败也被记忆化（同一轮不重试 ⇒ 两处看到同一份「读不到」）', async () => {
  let reads = 0;
  const load = memoAsync(async () => {
    reads += 1;
    throw new Error('state unreadable');
  });
  await assert.rejects(load);
  await assert.rejects(load);
  assert.equal(reads, 1, 'reject 必须被记住：重试就会看到另一份状态（两条路径各读一次）');
});

// ============================================================================
// issue #155「部分应用不得回推」：**上一轮没完整落地**的分区是独立扣下来源
// ============================================================================

test('unlanded-held: 上一轮没落地的分区绝不上行（与冲突无关，推送也不清它）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    await seedUnlanded(tmp, ['plugins']);

    const report = await engine.push({ snapshotId: 'snap-1', skipSections: [] });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.equal(report.sections.includes('plugins'), false, '未落地分区绝不上行（#155 的伤害本身）');
    assert.ok(report.sections.includes('settings'), '其余分区照推');
    const uploaded = transport.snapshots.get('snap-1');
    assert.ok(uploaded !== undefined);
    assert.equal('plugins' in uploaded.sections, false, '上传载荷里绝不能出现未落地的 plugins');

    // 推送不清 unlanded：清除只发生在「干净落地」（应用了且本轮无未生效项）
    assert.deepEqual((await loadSyncState(tmp)).unlandedSections, ['plugins'], '推送不得清 unlanded');

    // 扣下来源必须能分辨（否则「整轮扣下」只能猜成冲突）
    const held = await resolveHeldSections({ skipSections: [] }, async () => ({ unlandedSections: ['plugins'] as SectionId[] }));
    assert.deepEqual([...held.held], ['plugins']);
    assert.deepEqual([...held.unlandedOnly], ['plugins'], '只因为 unlanded 扣下的分区要能单独报出来');
    // 审计 AUD-S3-1：隔离分支只许吃 heldConflicted —— unlanded 绝不能出现在这一格。
    assert.deepEqual([...held.conflicted], [], '零待裁决冲突 ⇒ conflicted 必须为空（unlanded 不算冲突）');
  });
});

test('held-source-split: 隔离判据只认 conflicted，unlanded 只进减集（审计 AUD-S3-1）', async () => {
  // 零冲突 + 只有 unlanded：held 非空（要扣），但 conflicted 必须空（不许进隔离分支）。
  const unlandedOnly = await resolveHeldSections({ skipSections: [] }, async () => ({ unlandedSections: ['plugins'] as SectionId[] }));
  assert.deepEqual([...unlandedOnly.held], ['plugins']);
  assert.deepEqual([...unlandedOnly.conflicted], [], 'unlanded 不得被当成「待裁决冲突」');
  // 有磁盘待裁决时它才是 conflicted；点名的分区不算冲突（调用方自己的决定）。
  const withConflict = await resolveHeldSections(
    { skipSections: ['settings'] },
    async () => ({ pendingMerge: { remoteSnapshotId: 'snap-r', sections: ['plugins'], since: '2026-11-14T00:00:00.000Z' }, unlandedSections: ['sessions'] as SectionId[] }),
  );
  assert.deepEqual([...withConflict.conflicted], ['plugins'], 'conflicted 只装磁盘待裁决');
  assert.deepEqual([...withConflict.held].sort(), ['plugins', 'sessions', 'settings'], '减集仍然是并集');
  // 远端带着未落地分区、本机基线里没有它 ⇒ 上传会抹掉远端那份 ⇒ 必须拦住（返回被抹掉的分区）。
  assert.deepEqual(unlandedDroppedByUpload(['plugins'], { plugins: 'R1' }, {}), ['plugins']);
  assert.deepEqual(unlandedDroppedByUpload(['plugins'], { plugins: 'R1' }, { plugins: { hash: 'R1' } }), [], '远端与基线同值 ⇒ 没得抹');
  assert.deepEqual(unlandedDroppedByUpload(['plugins'], {}, {}), [], '远端根本没有这个分区 ⇒ 不拦');
});

test('unlanded-force: force 清空冲突类 held，但 unlanded 分区仍被扣下', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    await seedPendingMerge(tmp, ['settings'], '2026-11-14T00:00:00.000Z');
    await seedUnlanded(tmp, ['plugins']);

    const report = await engine.push({ snapshotId: 'snap-1', skipSections: [], force: true });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.ok(report.sections.includes('settings'), 'force 照旧清空冲突类 held（用户明确覆盖）');
    assert.equal(report.sections.includes('plugins'), false, 'unlanded 不被 force 清空：用已知不完整的本机状态覆盖远端正是本票的伤害');
    const uploaded = transport.snapshots.get('snap-1');
    assert.ok(uploaded !== undefined);
    assert.equal('plugins' in uploaded.sections, false);

    // 来源分离也直接钉住：pendingMerge 被 force 忽略、unlanded 不被忽略
    const held = await resolveHeldSections({ force: true, skipSections: [] }, async () => ({
      unlandedSections: ['plugins'] as SectionId[],
      pendingMerge: { remoteSnapshotId: 'r1', sections: ['settings'] as SectionId[], since: '2026-11-14T00:00:00.000Z' },
    }));
    assert.deepEqual([...held.held], ['plugins'], 'force 后只剩 unlanded');
    assert.deepEqual([...held.unlandedOnly], ['plugins']);
    assert.deepEqual((await loadSyncState(tmp)).unlandedSections, ['plugins'], 'force 也不清磁盘上的 unlanded');
  });
});

test('unlanded-manual: 手动推送（skipSections: []）扣 unlanded；undefined 的旧语义不变', async () => {
  const load = async () => ({
    unlandedSections: ['plugins'] as SectionId[],
    pendingMerge: { remoteSnapshotId: 'r1', sections: ['settings'] as SectionId[], since: '2026-11-14T00:00:00.000Z' },
  });

  // 主断言：生产三个手动推送入口传的都是 []（空数组 = 连磁盘待裁决一起扣）
  const heldEmpty = await resolveHeldSections({ skipSections: [] }, load);
  assert.deepEqual([...heldEmpty.held].sort(), ['plugins', 'settings'], '[] ⇒ 磁盘待裁决 + unlanded 都扣');
  assert.deepEqual([...heldEmpty.unlandedOnly], ['plugins'], 'unlanded 与冲突两类来源互不吞并');

  // 旧语义：undefined = 手动推送不扣磁盘待裁决 —— 但 unlanded 是独立来源，照样扣
  const heldUndefined = await resolveHeldSections({ skipSections: undefined }, load);
  assert.deepEqual([...heldUndefined.held], ['plugins'], 'undefined 仍不扣 pendingMerge（历史语义），但 unlanded 照扣');

  // 端到端：undefined 推送把 settings 推上去，plugins 仍被扣
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    await seedUnlanded(tmp, ['plugins']);
    const report = await engine.push({ snapshotId: 'snap-1' });
    assert.equal(report.ok, true, 'push 必须成功：' + JSON.stringify(report.warnings));
    assert.ok(report.sections.includes('settings'), 'undefined 照旧不受历史待裁决影响');
    assert.equal(report.sections.includes('plugins'), false, 'unlanded 与 skipSections 传没传无关');
    const uploaded = transport.snapshots.get('snap-1');
    assert.ok(uploaded !== undefined);
    assert.equal('plugins' in uploaded.sections, false);
  });
});

test('unlanded-all: 整轮只因 unlanded 被扣下 ⇒ skipped:all-unlanded（不是 all-conflicted）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    // 只放 plugins 一个分区，且它未落地 ⇒ 目标为空、held 全由 unlanded 组成
    await seedUnlanded(tmp, ['plugins']);
    const report = await engine.push({ snapshotId: 'snap-1', sections: ['plugins'], skipSections: [] });
    assert.equal(report.ok, true);
    assert.equal(report.skipped, 'all-unlanded', '跳因必须能与「仍在等裁决」区分');
    assert.notEqual(report.skipped, 'all-conflicted', '不得复用 all-conflicted（用户会去找不存在的待裁决分区）');
    assert.equal(report.snapshotId, '', '什么都没推时不得写快照 id');
    assert.equal(transport.snapshots.size, 0, '零远端写入');
    assert.ok(report.warnings.some((w) => w.includes('未完整落地')), '文案要说明原因是「上一轮没落地」：' + JSON.stringify(report.warnings));
    assert.equal(report.warnings.some((w) => w.includes('待冲突裁决')), false, '不得复用冲突文案');
    // 零基线变化
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, '');
    assert.deepEqual(state.unlandedSections, ['plugins'], '整轮扣下也不清 unlanded');

    const preview = await engine.previewPush({ sections: ['plugins'], skipSections: [] });
    assert.equal(preview.skipped, 'all-unlanded', '预览与实际同口径');
    const previewMessage = preview.message ?? '';
    assert.equal(previewMessage.includes('未完整落地'), true, '预览文案同样说清原因：' + previewMessage);
  });
});

test('explainFullyHeld：按来源分派，每句只列自己那一侧（审计 AUD-S3R2-4/-5）', () => {
  // 混合局面：冲突类 plugins + 未落地 settings ⇒ 两句分开说，冲突那句绝不许把 settings 写成「仍待裁决」
  const mixed = explainFullyHeld(['plugins', 'settings'], ['plugins'], ['settings'], HELD_REASON_KEYS.push, zhMsg);
  assert.deepEqual(mixed.warnings, [
    zhMsg('sync.pushSkipConflicted', { sections: 'plugins' }),
    zhMsg('sync.pushSkipUnlanded', { sections: 'settings' }),
  ], '每一侧只说自己的分区（unlanded 不许混进「仍待裁决」，点名/冲突也不许混进「未完整落地」）');
  assert.equal(mixed.skipped, 'all-conflicted', '混合局面沿用 all-conflicted（客户端只有两档）');
  assert.equal(mixed.message, mixed.warnings.join('; '), 'message 与 warnings 同源，不许另写一套');

  // 纯点名：零冲突零 unlanded ⇒ 必须说「被点名跳过」，绝不许冒用「仍待裁决」
  const named = explainFullyHeld(['plugins', 'settings'], [], [], HELD_REASON_KEYS.preview, zhMsg);
  assert.deepEqual(named.warnings, [zhMsg('sync.pushAllNamed', { sections: 'plugins, settings' })]);
  assert.equal(named.skipped, 'all-conflicted', '跳过码沿用 all-conflicted：新增码会打破客户端穷尽 switch');
  assert.equal(named.message.includes('裁决'), false, '零冲突的一轮不许说「仍待裁决」');

  // 只有 unlanded：单句 + all-unlanded
  const unlandedOnly = explainFullyHeld(['plugins'], [], ['plugins'], HELD_REASON_KEYS.push, zhMsg);
  assert.deepEqual(unlandedOnly.warnings, [zhMsg('sync.pushSkipUnlanded', { sections: 'plugins' })]);
  assert.equal(unlandedOnly.skipped, 'all-unlanded');

  // 文案冻结（核心字典指纹只遍历 src/core/messages.ts，新键在 push-skip.ts 自己的目录里 ⇒ 逐字钉在这里）
  assert.equal(
    zhMsg('sync.pushSkipNamed', { sections: 'plugins' }),
    '已跳过本轮推送：plugins 由本轮调用方点名跳过（未上传、未改动基线）',
    'zh 逐字冻结',
  );
  try {
    setEngineLocale('en');
    for (const key of ['sync.pushSkipNamed', 'sync.pushAllNamed']) {
      const text = engineMsg(key, { sections: 'plugins' });
      assert.notEqual(text, key, '英文目录必须补齐（缺键会原样回显 key）: ' + key);
      assert.equal(/[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/.test(text), false, 'en 段零 CJK: ' + key);
    }
  } finally {
    setEngineLocale('zh');
  }
});

// ============================================================================
// ADV-5：状态读不出（sync-state.json 被截断/损坏）时，预览与实推必须**同码同文案**且零远端写入。
//
// 原缺陷：push-skip.ts 的 catch 承诺「读不到状态 ⇒ 只扣点名」，但 push 主链又 await loadState()，
// 吃到同一个被 memo 化的 reject ⇒ push 抛裸 SyntaxError，而 preview 报 ok:true（一边 ok 一边抛）。
// ============================================================================

test('state-read-failure-preview-parity: 状态读不出 ⇒ preview 与 push 同 ok/同错误码/同文案，两路都零远端写入（ADV-5）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const first = await engine.push({ snapshotId: 'adv5-base' });
    assert.equal(first.ok, true, '先建一份正常状态：' + JSON.stringify(first.warnings));
    // 截断状态文件（真机形态：写到一半断电 / 磁盘满）
    await fs.writeFile(path.join(tmp, SYNC_STATE_FILE), '{"lastSnapshotId":"trunc', 'utf8');
    const before = transport.snapshots.size;
    const callsBefore = transport.calls.length;

    const preview = await engine.previewPush({ snapshotId: 'adv5-preview' });
    const pushed = await engine.push({ snapshotId: 'adv5-push' });

    assert.equal(preview.ok, false, 'preview 不得再报 ok:true：' + JSON.stringify(preview));
    assert.equal(pushed.ok, false, 'push 不得抛裸异常，也不得报 ok:true：' + JSON.stringify(pushed));
    assert.equal(preview.errorCode, 'state-read-failed', 'preview 必须给出结构化错误码');
    assert.equal(pushed.errorCode, preview.errorCode, 'push 与 preview 必须同码');
    assert.equal(preview.message, pushed.message, 'push 与 preview 必须同文案');
    assert.equal(preview.message, engineMsg('sync.stateReadFailedRemedy'), '文案必须来自同一目录键');
    assert.equal(preview.sections.length, 0, '失败路径不列分区');
    assert.equal(pushed.sections.length, 0, '失败路径不列分区');
    assert.equal((pushed.warnings ?? []).includes(pushed.message ?? ''), true, 'push 的 warnings 也要带上同一句');

    assert.equal(transport.snapshots.size, before, '零远端写入');
    assert.deepEqual(transport.calls.slice(callsBefore), [], '两路都不该碰远端（连 list 都不发）');
  });
});


// ============================================================================
// ADV2-B-3：补救文案不许叫人「移走该文件」（实测 PROBE-B-3-REMEDY）
//
// 原缺陷：旧文案让人「移走该文件」；照做之后 unlanded 的 plugins 立刻被上传（整份状态一起丢，
// unlandedSections 与 pendingMerge 全没了 ⇒ 未落地分区被当成正常本地改动上行）。
// 新文案只动 applyingSections 这一个键：照做之后 unlanded 继续扣、pendingMerge 继续等裁决。
// ============================================================================

test('state-remedy-keeps-unlanded: 补救只动 applyingSections，照做后 unlanded 与 pendingMerge 都还在（ADV2-B-3）', async () => {
  await withTmp(async (tmp) => {
    const { transport, engine } = setup(tmp);
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      applyingSections: ['plugins'] as SectionId[],
      unlandedSections: ['plugins'] as SectionId[],
      pendingMerge: { remoteSnapshotId: seeded.lastSnapshotId, sections: ['sessions'] as SectionId[], since: '2026-11-20T00:00:00.000Z' },
    });

    const banned = ['移走该文件', '移走', 'move the file', 'move that file away'];
    const cjk = /[\u2E80-\u2EFF\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\uFFE0-\uFFE6]/u;

    setEngineLocale('zh');
    const zhText = engineMsg('sync.stateReadFailedRemedy');
    assert.equal(
      zhText,
      '读不到同步状态（sync-state.json 损坏或被截断）：本轮既不推送也不改动基线，也未发起任何远端调用。修复只动 applyingSections 这一个键：文件还能解析成 JSON 就只删掉该键，不要整份删除文件 —— unlandedSections 与 pendingMerge 会跟着一起丢；状态文件恢复可读后，下次成功同步会自动收敛残留标记',
      'zh 必须逐字保留（新补救文案）',
    );
    for (const phrase of banned) {
      assert.equal(zhText.includes(phrase), false, 'zh 文案不得再出现旧补救: ' + phrase);
    }
    for (const keyName of ['applyingSections', 'unlandedSections', 'pendingMerge']) {
      assert.equal(zhText.includes(keyName), true, 'zh 文案必须点名「只动哪个键」: ' + keyName);
    }

    setEngineLocale('en');
    const enText = engineMsg('sync.stateReadFailedRemedy');
    assert.equal(
      enText,
      'The sync state could not be read (sync-state.json is corrupt or truncated): nothing is pushed, the baseline is left untouched, and no remote call was made. Repair only the applyingSections key: if the file still parses as JSON, delete just that key and do not delete the whole file, which would also drop unlandedSections and pendingMerge. Once the state file is readable again, the next successful sync converges the residue marker automatically',
      'en 必须同键同改',
    );
    assert.equal(cjk.test(enText), false, 'en 文案零 CJK');
    for (const phrase of banned) {
      assert.equal(enText.includes(phrase), false, 'en 文案不得再出现旧补救: ' + phrase);
    }
    setEngineLocale('zh');

    // 行为侧：照新文案只删 applyingSections 这一个键（等价于用户用编辑器删掉该键）
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8')) as Record<string, unknown>;
    delete raw['applyingSections'];
    await fs.writeFile(path.join(tmp, SYNC_STATE_FILE), JSON.stringify(raw), 'utf8');

    const after = await loadSyncState(tmp);
    assert.equal(after.applyingSections, undefined, '照做后残留标记消失');
    assert.deepEqual(after.unlandedSections, ['plugins'], 'unlanded 必须还在（旧文案会把它一起丢掉）');
    assert.deepEqual(after.pendingMerge?.sections, ['sessions'], 'pendingMerge 必须还在（旧文案会把它一起丢掉）');

    const report = await engine.push({ snapshotId: 'adv2-b3-after-remedy' });
    assert.equal(report.ok, true, '照做之后这一轮仍能正常推其余分区：' + JSON.stringify(report.warnings));
    assert.equal(report.sections.includes('plugins'), false, '未落地的 plugins 必须继续被扣下（旧文案在这里会把它推上去）');
    const uploaded = transport.snapshots.get('adv2-b3-after-remedy');
    assert.ok(uploaded !== undefined, '其余分区照推');
    assert.equal(Object.hasOwn(uploaded.sections, 'plugins'), false, '上传载荷里绝不许出现 plugins');
  });
});
