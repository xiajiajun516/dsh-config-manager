/**
 * mimocode（mimocode.db，opencode fork 三表同构）：真实临时库夹具的单测（AGENTS.md：SQLite 源用真实临时库造夹具）。
 *
 * 覆盖：① probePaths 与 truth-table.ts 逐平台相等；② 真实库 → 读盘 → build（sessions + workspaces）；
 * ③ 「未安装不报码 / 存在但形状不符一条 source-unreadable」的统一口径。无 node:sqlite 时 skip。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mimocodeDbPath, readMimocode } from './read-mimocode.ts';
import { createMimocodeSource } from './mimocode.ts';
import type { ForeignSourceContext } from '../../registry.ts';
import { expandTruthList, FOREIGN_TRUTH_TABLES, TRUTH_PROBES } from '../../truth-table.ts';
import type { ForeignTruthTableEntry } from '../../truth-table.ts';

const SQLITE_SPEC = 'node:sqlite';

interface DbLike {
  exec(sql: string): void;
  prepare(sql: string): { run(...params: readonly unknown[]): unknown };
  close(): void;
}
type DbCtor = new (file: string, options?: { readOnly?: boolean }) => DbLike;

async function sqliteCtor(): Promise<DbCtor | null> {
  try {
    const mod = (await import(SQLITE_SPEC)) as { DatabaseSync?: DbCtor };
    return typeof mod.DatabaseSync === 'function' ? mod.DatabaseSync : null;
  } catch {
    return null;
  }
}

/** 在 file 建一个真实库并执行夹具语句（父目录自动创建）；返回 false = 宿主无 node:sqlite */
async function createDb(file: string, statements: readonly (readonly [string, readonly unknown[]])[]): Promise<boolean> {
  const Ctor = await sqliteCtor();
  if (Ctor === null) return false;
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const db = new Ctor(file);
  try {
    for (const [sql, params] of statements) {
      if (params.length === 0) db.exec(sql);
      else db.prepare(sql).run(...params);
    }
  } finally {
    db.close();
  }
  return true;
}

async function tempHome(prefix: string): Promise<string> {
  return await fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

/** 反斜杠字符（真值表用正斜杠书写：read-vault §10.1 明示「表中路径一律用正斜杠」） */
const BS = String.fromCharCode(92);

/**
 * 分隔符归一后再比对：win32 上真值表模板的尾段是 POSIX 书写（`<home>/.local/share/...`），
 * 逐字比较会把 joinFor 的正确实现判红 —— 本仓库既有会话来源（vibe/reasonix/grokbuild 的单测）
 * 用同一条归一化口径做真值表交叉核对。
 */
function normalize(p: string): string {
  return p.split(BS).join('/');
}

function truth(): ForeignTruthTableEntry {
  const entry = FOREIGN_TRUTH_TABLES.find((e) => e.id === 'mimocode');
  assert.ok(entry !== undefined, '真值表必须有 mimocode 条目');
  return entry;
}

const SCHEMA: readonly (readonly [string, readonly unknown[]])[] = [
  ['CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_created INTEGER)', []],
  ['CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT)', []],
  ['CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)', []],
  ['INSERT INTO session VALUES (?, ?, ?, ?)', ['s-1', '/work/mimocode', 'mimocode session', 1791201600000]],
  ['INSERT INTO message VALUES (?, ?, ?, ?)', ['m-1', 's-1', 1791201601000, JSON.stringify({ role: 'user' })]],
  ['INSERT INTO part VALUES (?, ?, ?, ?, ?)', ['p-1', 'm-1', 's-1', 1791201601000, JSON.stringify({ type: 'text', text: 'hello mimocode' })]],
  ['INSERT INTO message VALUES (?, ?, ?, ?)', ['m-2', 's-1', 1791201602000, JSON.stringify({ role: 'assistant' })]],
  ['INSERT INTO part VALUES (?, ?, ?, ?, ?)', ['p-2', 'm-2', 's-1', 1791201602000, JSON.stringify({ type: 'text', text: 'reply mimocode' })]],
];

test('mimocode：probePaths 与真值表逐平台相等 + evidence 一致', () => {
  const entry = truth();
  const source = createMimocodeSource();
  assert.equal(source.id, 'mimocode');
  assert.equal(source.evidence, entry.evidence);
  for (const platform of ['win32', 'darwin', 'linux'] as const) {
    assert.deepEqual(
      [...source.probePaths({ homeDir: TRUTH_PROBES[platform].homeDir, env: {}, platform })].map(normalize),
      expandTruthList(platform, entry.defaults[platform]).map(normalize),
      platform + ' 的静态探测位置必须与真值表一致',
    );
  }
});

test('mimocode：真实临时库 → build 产出 sessions + workspaces；未安装不报码', async (t) => {
  const home = await tempHome('dcm-mimocode-');
  const source = createMimocodeSource();
  const ctx: ForeignSourceContext = { homeDir: home, env: {}, platform: 'linux', targetSessionFormatVersion: 3 };

  const missing = await source.build(ctx);
  assert.deepEqual(missing.sections, [], '未安装 → 不产出分区');
  assert.deepEqual(missing.skipped, [], '未安装是正常状态，绝不报码');

  const dbFile = mimocodeDbPath({ homeDir: home, platform: 'linux' });
  if (!(await createDb(dbFile, SCHEMA))) {
    t.skip('宿主无 node:sqlite');
    return;
  }
  const det = await source.detect(ctx);
  assert.equal(det.found, true);
  assert.deepEqual(det.paths, ['.local/share/mimocode/mimocode.db']);

  const read = await readMimocode({ homeDir: home, platform: 'linux' });
  assert.equal(read.files.length, 1);
  assert.equal(read.files[0]?.parsed.cwd, '/work/mimocode');
  assert.deepEqual(read.files[0]?.parsed.records.map((r) => r.role), ['user', 'assistant']);

  const built = await source.build(ctx);
  const sessions = built.sections.find((s) => s.sectionId === 'sessions');
  assert.equal(sessions?.files?.length, 1);
  const ws = built.sections.find((s) => s.sectionId === 'workspaces')?.data as { workspaces: { path: string }[] } | undefined;
  assert.equal(ws?.workspaces[0]?.path, '/work/mimocode');
  assert.equal(built.counts['sessions.transcoded'], 1);
});

test('mimocode：存在但不是本来源的库 → 一条 source-unreadable(shape-mismatch)', async (t) => {
  const home = await tempHome('dcm-mimocode-shape-');
  const dbFile = mimocodeDbPath({ homeDir: home, platform: 'linux' });
  if (!(await createDb(dbFile, [['CREATE TABLE unrelated (id TEXT)', []]]))) {
    t.skip('宿主无 node:sqlite');
    return;
  }
  const read = await readMimocode({ homeDir: home, platform: 'linux' });
  assert.deepEqual(read.files, []);
  assert.equal(read.readFindings?.[0]?.detail, 'shape-mismatch');
});
/* ---------------- 后台任务会话剔除（标题前缀 + message.agent 双信号） ---------------- */

const BG_SCHEMA: readonly (readonly [string, readonly unknown[]])[] = [
  ['CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, title TEXT, time_created INTEGER)', []],
  ['CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT)', []],
  ['CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, session_id TEXT, time_created INTEGER, data TEXT)', []],
  ['INSERT INTO session VALUES (?, ?, ?, ?)', ['s-main', '/work/main', 'normal chat', 1791201600000]],
  ['INSERT INTO session VALUES (?, ?, ?, ?)', ['s-writer', '/work/bg', 'checkpoint-writer: memory', 1791201601000]],
  // 标题不带前缀，只有消息级 agent 命中（双信号里的弱信号 → 也必须剔除）
  ['INSERT INTO session VALUES (?, ?, ?, ?)', ['s-dream', '/work/bg', 'Assistant helper', 1791201602000]],
  ['INSERT INTO session VALUES (?, ?, ?, ?)', ['s-distill', '/work/bg', 'Auto Distill', 1791201603000]],
  ['INSERT INTO message VALUES (?, ?, ?, ?)', ['m-main', 's-main', 1791201600000, JSON.stringify({ role: 'user' })]],
  ['INSERT INTO part VALUES (?, ?, ?, ?, ?)', ['p-main', 'm-main', 's-main', 1791201600000, JSON.stringify({ type: 'text', text: 'hi' })]],
  ['INSERT INTO message VALUES (?, ?, ?, ?)', ['m-writer', 's-writer', 1791201601000, JSON.stringify({ role: 'user', agent: 'checkpoint-writer' })]],
  ['INSERT INTO part VALUES (?, ?, ?, ?, ?)', ['p-writer', 'm-writer', 's-writer', 1791201601000, JSON.stringify({ type: 'text', text: 'bg' })]],
  ['INSERT INTO message VALUES (?, ?, ?, ?)', ['m-dream', 's-dream', 1791201602000, JSON.stringify({ role: 'user', agent: 'dream' })]],
  ['INSERT INTO part VALUES (?, ?, ?, ?, ?)', ['p-dream', 'm-dream', 's-dream', 1791201602000, JSON.stringify({ type: 'text', text: 'dream' })]],
  ['INSERT INTO message VALUES (?, ?, ?, ?)', ['m-distill', 's-distill', 1791201603000, JSON.stringify({ role: 'user' })]],
  ['INSERT INTO part VALUES (?, ?, ?, ?, ?)', ['p-distill', 'm-distill', 's-distill', 1791201603000, JSON.stringify({ type: 'text', text: 'distill' })]],
];

test('mimocode：后台任务会话按标题前缀 + message.agent 双信号剔除（剔除数可见）', async (t) => {
  const home = await tempHome('dcm-mimocode-bg-');
  const dbFile = mimocodeDbPath({ homeDir: home, platform: 'linux' });
  if (!(await createDb(dbFile, BG_SCHEMA))) {
    t.skip('宿主无 node:sqlite');
    return;
  }
  const read = await readMimocode({ homeDir: home, platform: 'linux' });
  assert.deepEqual(
    read.files.map((f) => f.id),
    ['s-main'],
    'checkpoint-writer（标题）/ Auto Distill（标题）/ agent=dream（消息级）都必须剔除',
  );
  assert.equal(read.extraCounts?.['mimocode.sessions.dropped'], 3, '剔除绝不静默：计数如实回传');
});

