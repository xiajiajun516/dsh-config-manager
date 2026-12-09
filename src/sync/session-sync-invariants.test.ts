/**
 * m-session-sync-invariants：会话墓碑簿记的**枚举故障守护**（P1-5 的反面）。
 *
 * 契约（源码唯一落点 `computeSessionBookkeeping`，src/sync/sync-engine.ts:1210-1239）：
 * 只有本机能**可信地**枚举会话单元时才 `tracked:true`。三种「读不到」一律 `tracked:false`：
 *  1) sessions 适配器没有 `listAllUnitIds`（老适配器 / 未实现）；
 *  2) `listAllUnitIds()` 抛错（权限、IO、句柄）；
 *  3) 本机枚举返回空数组（目录读不到时适配器本身就按空数组上报，见 src/adapters/sessions/sessions.ts:325）。
 *
 * 为什么这条守护必须钉死：墓碑算法是 `sessionUnits（上次带走）− listAllUnitIds（本机现存）`
 * （src/sync/session-tombstones.ts:50）。一次「读不到」若被当成「本机全没了」，上次带走的几百条
 * 会话会一次性全被打成墓碑；别的设备拉快照时 `stripTombstonedUnits` 会把它们从载荷里剔除
 * —— 一次读取故障直接变成跨机内容丢失。
 *
 * 本文件钉两层：盘上 `sync-state.json` 的 `sessionUnits` / `deletedSessions` 逐字节不变，
 * 以及本次快照 manifest 不携带 `deletedSessions`。同时断言 sessions **确实**进了本次载荷
 * （否则「簿记没动」可能只是因为压根没推 sessions，用例会假绿）。
 *
 * 已覆盖、不要在这里重造（报「已覆盖，引用即可」）：
 *  - 墓碑累积 / 撤销 / 无上次记录 / FIFO：src/sync/session-tombstones.test.ts:23-53；
 *  - blob 缺失 / 内容不符硬失败：src/sync/blob-store.test.ts:78、:85；
 *  - 「未推 sessions」「枚举为空」的浅层状态保持：src/sync/sync-engine.test.ts:2869-2900
 *    （本文件对同一守护补上「抛错」「无 lister」两种故障，并把断言下沉到盘上字节与 manifest）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SyncEngine } from './sync-engine.ts';
import { loadSyncState, saveSyncState, SYNC_STATE_FILE, SYNC_STATE_SCHEMA_VERSION } from './sync-state.ts';
import { computeSnapshotMeta } from './transport.ts';
import type { SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import type { ConfigAdapter } from '../core/types.ts';
import type { SectionData, SectionId } from '../schema/types.ts';

const NS = ['general', 'theme'];

/** 上次推送实际带走的单元（刻意与「本机现存」不同：守护失效时这两个值一定会被改写）。 */
const SEEDED_UNITS = ['sessions:a/b'] as const;

/** 内存 transport：只实现 push 用到的四件事；断言直接读 `snapshots`。 */
class MemSyncTransport implements SyncTransport {
  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.snapshots.set(snapshot.id, snapshot);
    const meta = computeSnapshotMeta(snapshot);
    this.metas.push(meta);
    return meta;
  }
  async download(id: string): Promise<SyncSnapshot> {
    const found = this.snapshots.get(id);
    if (found === undefined) throw new Error(`快照不存在: ${id}`);
    return found;
  }
  async delete(id: string): Promise<void> {
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

async function seedStateWithSessionUnits(stateDir: string): Promise<void> {
  await saveSyncState(stateDir, {
    schemaVersion: SYNC_STATE_SCHEMA_VERSION,
    lastSyncAt: '2026-08-15T00:00:00.000Z',
    sections: {},
    lastSnapshotId: '',
    ancestorId: '',
    sessionUnits: [...SEEDED_UNITS],
    deletedSessions: [],
  });
}

/**
 * 盘上这两份记录的**字节表示**（直接从 `sync-state.json` 原文取，不经 `loadSyncState` 归一）。
 *
 * 两个键都在顶层且值是字符串数组，因此 `JSON.stringify(value)` 就是它们在文件里的唯一形态
 * （`saveSyncState` 用固定键序 + 2 空格缩进；值本身没有嵌套 = 没有键序噪音）。
 */
async function stateFieldBytes(stateDir: string): Promise<Record<'sessionUnits' | 'deletedSessions', string>> {
  const raw = await fs.readFile(path.join(stateDir, SYNC_STATE_FILE), 'utf8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  return {
    sessionUnits: JSON.stringify(parsed['sessionUnits'] ?? null),
    deletedSessions: JSON.stringify(parsed['deletedSessions'] ?? null),
  };
}

function sessionsAdapterOf(adapters: readonly ConfigAdapter[]): ConfigAdapter {
  const found = adapters.find((adapter) => adapter.id === 'sessions');
  assert.ok(found !== undefined, 'createAdapters({ includeSessions: true }) 必须给出 sessions 适配器');
  return found;
}

/**
 * 派生一个只改 `listAllUnitIds` 的 sessions 适配器：其余字段与方法经原型链照常工作
 * （`Object.create(base)` ⇒ `this.baseDir` 等读取仍命中真实实例，`export()` 行为逐字不变）。
 */
function sessionsWithFault(base: ConfigAdapter, fault: 'no-lister' | 'lister-throws'): ConfigAdapter {
  const derived = Object.create(base) as ConfigAdapter;
  Object.defineProperty(derived, 'listAllUnitIds', {
    enumerable: true,
    configurable: true,
    value: fault === 'no-lister'
      ? undefined
      : async (): Promise<string[]> => {
        throw new Error('模拟本机会话枚举失败（EACCES: sessions 目录不可读）');
      },
  });
  return derived;
}

type Fault = 'no-lister' | 'lister-throws' | 'empty-enumeration';

async function runFaultScenario(fault: Fault): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), `dsh-session-invariant-${fault}-`));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    // 除「枚举为空」外，本机真的有一个会话 —— 载荷与「本机集合」都是非空的可信事实。
    if (fault !== 'empty-enumeration') {
      await ctx.fs.writeFile('sessions/--p--/b/session.jsonl.zstd', Buffer.from('b', 'utf8'));
      ctx.fs.setMtime('sessions/--p--/b/session.jsonl.zstd', 2000);
    }
    await seedStateWithSessionUnits(tmp);
    const before = await stateFieldBytes(tmp);

    const transport = new MemSyncTransport();
    const realAdapters = createAdapters({ namespaces: NS, includeSessions: true }) as ConfigAdapter[];
    const base = sessionsAdapterOf(realAdapters);
    const adapters = fault === 'empty-enumeration'
      ? realAdapters
      : realAdapters.map((adapter) => (adapter.id === 'sessions' ? sessionsWithFault(base, fault) : adapter));

    const engine = new SyncEngine({
      ctx,
      transport,
      stateDir: tmp,
      adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const snapshotId = `sync-invariant-${fault}`;
    const report = await engine.push({ snapshotId, sections: ['sessions'], sessions: {} });
    assert.equal(report.ok, true, `push 本体应当成功（守护只跳过簿记）: ${report.message ?? ''}`);

    // 前提断言：sessions **确实**进了这份快照 —— 否则后面两条断言可能只是因为没推而假绿。
    const uploaded = transport.snapshots.get(snapshotId);
    assert.ok(uploaded !== undefined, '快照必须已上传');
    assert.ok(
      uploaded.manifest.sectionIds.includes('sessions'),
      'sessions 必须在本次载荷里：' + uploaded.manifest.sectionIds.join(', '),
    );
    const shipped = (uploaded.sections as Partial<Record<SectionId, SectionData>>)['sessions'] as { files: readonly unknown[] };
    assert.equal(
      shipped.files.length,
      fault === 'empty-enumeration' ? 0 : 1,
      '载荷内容必须与场景一致（非空场景带 1 个会话文件；空场景带 0 个）',
    );

    // 不变量 A：本次快照 manifest 不得携带任何墓碑（tracked:false ⇒ tombstones 为空 ⇒ 键缺席）。
    assert.equal(
      Object.hasOwn(uploaded.manifest, 'deletedSessions'),
      false,
      '枚举不可信时绝不上行墓碑：' + JSON.stringify(uploaded.manifest.deletedSessions),
    );

    // 不变量 B：盘上两份记录逐字节不变（守护失效时这里会变成 ['sessions:--p--/b'] 之类）。
    const after = await stateFieldBytes(tmp);
    assert.equal(after.sessionUnits, before.sessionUnits, 'sessionUnits 不得被枚举故障改写');
    assert.equal(after.deletedSessions, before.deletedSessions, 'deletedSessions 不得被枚举故障改写');

    // 不变量 C：解析后的字段值与种子逐项相等（防止「都变成空/nil」这种伪相等）。
    const state = await loadSyncState(tmp);
    assert.deepEqual(state.sessionUnits, [...SEEDED_UNITS]);
    assert.deepEqual(state.deletedSessions, []);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

test('P1-5 守护: sessions 适配器没有 listAllUnitIds → 不跟踪、簿记与墓碑都不动', async () => {
  await runFaultScenario('no-lister');
});

test('P1-5 守护: listAllUnitIds() 抛错 → 不跟踪、簿记与墓碑都不动', async () => {
  await runFaultScenario('lister-throws');
});

test('P1-5 守护: 本机枚举返回空数组 → 不跟踪、簿记与墓碑都不动', async () => {
  await runFaultScenario('empty-enumeration');
});
