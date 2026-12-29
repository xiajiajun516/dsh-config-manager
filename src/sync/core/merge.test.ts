/**
 * 合并引擎测试（WS-B，计划 §6.5 八类场景）。
 *
 * 场景顺序与任务书一致：仅本地改 / 仅远程改 / 双方改不同处 / 双方改同一处 /
 * 一删一改 / 双方删 / 重命名移动 / 多设备离线多次修改；另加 R-04（叶级裁决不得
 * 整区吞掉）与 R-07（祖先缺失显式暴露）的专门用例。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conflictReasonOf, createDefaultHandlerChain, mergeFileSet, mergeObject } from './merge.ts';
import type { MergeFileSetInput } from './merge.ts';
import type { MergeConflictBundle } from './handlers/conflict.ts';
import type { MergeOutcome } from '../contracts.ts';

type Files = Record<string, string>;

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

function toMap(files: Files): Map<string, Uint8Array> {
  return new Map(Object.entries(files).map(([path, text]) => [path, enc(text)]));
}

function fromMap(files: ReadonlyMap<string, Uint8Array>): Files {
  const out: Files = {};
  for (const [path, bytes] of files) out[path] = dec(bytes);
  return out;
}

async function runSet(base: Files, local: Files, remote: Files) {
  const input: MergeFileSetInput = { base: toMap(base), local: toMap(local), remote: toMap(remote) };
  return mergeFileSet(input);
}

function outcomeAt(outcomes: ReadonlyArray<{ path: string; outcome: MergeOutcome }>, path: string): MergeOutcome {
  const found = outcomes.find((item) => item.path === path);
  assert.ok(found !== undefined, `缺少 ${path} 的裁决`);
  return found.outcome;
}

function bundleOf(outcome: MergeOutcome): MergeConflictBundle {
  assert.equal(outcome.kind, 'conflict');
  if (outcome.kind !== 'conflict') throw new Error('unreachable');
  return outcome.detail as MergeConflictBundle;
}

// ── 场景 1：仅本地改 ──────────────────────────────────────

test('场景1 仅本地改：远程与祖先相同 ⇒ 采用本机字节', async () => {
  const result = await runSet({ 'a.json': '{"v":1}' }, { 'a.json': '{"v":2}' }, { 'a.json': '{"v":1}' });
  assert.deepEqual(fromMap(result.files), { 'a.json': '{"v":2}' });
  assert.deepEqual(result.conflicts, []);
  assert.equal(outcomeAt(result.outcomes, 'a.json').kind, 'merged');
});

// ── 场景 2：仅远程改 ──────────────────────────────────────

test('场景2 仅远程改：本机与祖先相同 ⇒ 采用远程字节', async () => {
  const result = await runSet({ 'a.json': '{"v":1}' }, { 'a.json': '{"v":1}' }, { 'a.json': '{"v":9}' });
  assert.deepEqual(fromMap(result.files), { 'a.json': '{"v":9}' });
  assert.deepEqual(result.conflicts, []);
});

// ── 场景 3：双方改不同处 ──────────────────────────────────

test('场景3 双方改不同处：JSON 不同字段与文本不同行都合并且互不覆盖', async () => {
  const result = await runSet(
    { 's/app.json': '{"a":1,"b":1}', 'notes.md': 'l1\nl2\nl3\n' },
    { 's/app.json': '{"a":2,"b":1}', 'notes.md': 'L1\nl2\nl3\n' },
    { 's/app.json': '{"a":1,"b":3}', 'notes.md': 'l1\nl2\nL3\n' },
  );
  assert.deepEqual(fromMap(result.files), {
    // 本机那份是紧凑 JSON 且无结尾换行 ⇒ 合并结果沿用本机的排版风格（不替用户重排）。
    's/app.json': JSON.stringify({ a: 2, b: 3 }, null, 2),
    'notes.md': 'L1\nl2\nL3\n',
  });
  assert.deepEqual(result.conflicts, []);
});

// ── 场景 4：双方改同一处 ──────────────────────────────────

test('场景4 双方改同一处：同一字段与同一行都产 conflict 且带坐标', async () => {
  const result = await runSet(
    { 's/app.json': '{"a":1}', 'notes.md': 'x\ny\n' },
    { 's/app.json': '{"a":2}', 'notes.md': 'x\nLOCAL\n' },
    { 's/app.json': '{"a":3}', 'notes.md': 'x\nREMOTE\n' },
  );
  assert.deepEqual(fromMap(result.files), {}, '冲突路径不得进入写回集合');
  assert.equal(result.conflicts.length, 2);

  const jsonBundle = bundleOf(outcomeAt(result.outcomes, 's/app.json'));
  assert.deepEqual(jsonBundle.conflicts[0]?.location, { kind: 'json-field', jsonPath: '$.a' });

  const textBundle = bundleOf(outcomeAt(result.outcomes, 'notes.md'));
  const location = textBundle.conflicts[0]?.location;
  assert.equal(location?.kind, 'text-lines');
  if (location?.kind === 'text-lines') {
    assert.equal(location.lineStart, 2);
    assert.equal(location.lineEnd, 2);
  }
});

// ── 场景 5：一删一改 ─────────────────────────────────────

test('场景5 一删一改：delete-vs-modify 一律冲突，两个方向都不自动选边', async () => {
  const result = await runSet(
    { 'a.md': 'base\n', 'b.md': 'base\n' },
    { 'b.md': 'changed-local\n' },
    { 'a.md': 'changed-remote\n' },
  );
  assert.deepEqual(fromMap(result.files), {});
  assert.equal(result.conflicts.length, 2);
  const deletedLocally = bundleOf(outcomeAt(result.outcomes, 'a.md'));
  assert.equal(deletedLocally.conflicts[0]?.code, 'delete-vs-modify:local');
  const deletedRemotely = bundleOf(outcomeAt(result.outcomes, 'b.md'));
  assert.equal(deletedRemotely.conflicts[0]?.code, 'delete-vs-modify:remote');
  assert.equal(result.deleted.length, 0, '一删一改不是删除，必须留在冲突里');
});

// ── 场景 6：双方删 ───────────────────────────────────────

test('场景6 双方删：两侧都缺即删除胜，且不受祖先缺不改动影响', async () => {
  const result = await runSet({ 'gone.md': 'x\n' }, {}, {});
  assert.deepEqual(fromMap(result.files), {});
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.deleted, ['gone.md']);
});

test('场景6b 一侧删除、另一侧未改 ⇒ 跟随删除（不是冲突）', async () => {
  const result = await runSet({ 'a.md': 'x\n' }, {}, { 'a.md': 'x\n' });
  assert.deepEqual(result.deleted, ['a.md']);
  assert.deepEqual(result.conflicts, []);
  assert.equal(outcomeAt(result.outcomes, 'a.md').kind, 'deleted');
});

// ── 场景 7：重命名移动 ────────────────────────────────────

test('场景7a 单侧重命名（内容未改）⇒ 采用重命名，不产冲突', async () => {
  const result = await runSet({ 'd/a.md': 'body\n' }, { 'd/b.md': 'body\n' }, { 'd/a.md': 'body\n' });
  assert.deepEqual(fromMap(result.files), { 'd/b.md': 'body\n' });
  assert.deepEqual(result.renames, [{ from: 'd/a.md', to: 'd/b.md', side: 'local' }]);
  assert.deepEqual(result.conflicts, []);
});

test('场景7b 两侧改名到不同路径 ⇒ both-renamed-differently 且三个路径都不写', async () => {
  const result = await runSet({ 'f.md': 'v\n' }, { 'l.md': 'v\n' }, { 'r.md': 'v\n' });
  assert.deepEqual(fromMap(result.files), {});
  assert.equal(result.conflicts.length, 1);
  const renameEntry = result.conflicts[0];
  assert.ok(renameEntry !== undefined);
  assert.equal(conflictReasonOf(renameEntry), 'both-renamed-differently');
  const bundle = renameEntry.outcome.kind === 'conflict'
    ? (renameEntry.outcome.detail as MergeConflictBundle)
    : undefined;
  assert.ok(bundle !== undefined);
  const paths = bundle.conflicts.map((item) => item.path).sort();
  assert.deepEqual(paths, ['f.md', 'l.md', 'r.md']);
});

test('场景7c 两侧改名到同一路径 ⇒ 视为同一移动，正常合并', async () => {
  const result = await runSet({ 'f.md': 'v\n' }, { 'm.md': 'v\n' }, { 'm.md': 'v\n' });
  assert.deepEqual(fromMap(result.files), { 'm.md': 'v\n' });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.renames, [{ from: 'f.md', to: 'm.md', side: 'both' }]);
});

// ── 场景 8：多设备离线多次修改 ────────────────────────────

test('场景8 多设备离线多轮：连续两轮各改不同字段，改动逐轮累积不丢', async () => {
  const m0 = '{"count":0,"owner":"a","note":""}';
  const round1 = await runSet(
    { 's.json': m0 },
    { 's.json': '{"count":1,"owner":"a","note":""}' },
    { 's.json': '{"count":0,"owner":"a","note":"r1"}' },
  );
  assert.deepEqual(round1.conflicts, []);
  const afterRound1 = fromMap(round1.files)['s.json'];
  assert.ok(afterRound1 !== undefined);
  assert.deepEqual(JSON.parse(afterRound1), { count: 1, owner: 'a', note: 'r1' });

  const round2 = await runSet(
    { 's.json': afterRound1 },
    { 's.json': JSON.stringify({ count: 1, owner: 'b', note: 'r1' }) },
    { 's.json': JSON.stringify({ count: 2, owner: 'a', note: 'r1' }) },
  );
  assert.deepEqual(round2.conflicts, []);
  const afterRound2 = fromMap(round2.files)['s.json'];
  assert.ok(afterRound2 !== undefined);
  assert.deepEqual(JSON.parse(afterRound2), { count: 2, owner: 'b', note: 'r1' });
});

test('场景8b 多设备离线：第二轮双方改回同一字段 ⇒ 只在这一轮冲突，前一轮成果仍保留在祖先里', async () => {
  const base = JSON.stringify({ count: 2, owner: 'b', note: 'r1' });
  const result = await runSet(
    { 's.json': base },
    { 's.json': JSON.stringify({ count: 3, owner: 'b', note: 'r1' }) },
    { 's.json': JSON.stringify({ count: 4, owner: 'b', note: 'r1' }) },
  );
  assert.deepEqual(fromMap(result.files), {});
  const bundle = bundleOf(outcomeAt(result.outcomes, 's.json'));
  assert.deepEqual(bundle.conflicts[0]?.location, { kind: 'json-field', jsonPath: '$.count' });
});

// ── R-04：叶级裁决不得整区吞掉 ────────────────────────────

test('R-04 叶级裁决不得整区吞掉：一个文件冲突不影响同批其他文件的合并结果', async () => {
  const result = await runSet(
    { 's/app.json': '{"a":1}', 's/keep.yml': 'k: 1\n', 'notes/ok.md': 'one\ntwo\n' },
    { 's/app.json': '{"a":2}', 's/keep.yml': 'k: 2\n', 'notes/ok.md': 'ONE\ntwo\n' },
    { 's/app.json': '{"a":3}', 's/keep.yml': 'k: 1\nx: 9\n', 'notes/ok.md': 'one\ntwo\n' },
  );
  // 只有 app.json 冲突；其余两个文件必须照常产出。
  const onlyConflict = result.conflicts[0];
  assert.ok(onlyConflict !== undefined);
  assert.equal(result.conflicts.length, 1);
  assert.equal(onlyConflict.path, 's/app.json');
  const files = fromMap(result.files);
  assert.deepEqual(Object.keys(files).sort(), ['notes/ok.md', 's/keep.yml']);
  assert.equal(files['notes/ok.md'], 'ONE\ntwo\n');
  assert.equal(files['s/keep.yml'], 'k: 2\nx: 9\n');
  // 冲突只有一条明细（$.a），不得把整个 app.json 或整批文件记成冲突。
  const bundle = onlyConflict.outcome.kind === 'conflict'
    ? (onlyConflict.outcome.detail as MergeConflictBundle)
    : undefined;
  assert.ok(bundle !== undefined);
  assert.equal(bundle.conflicts.length, 1);
  assert.deepEqual(bundle.conflicts[0]?.location, { kind: 'json-field', jsonPath: '$.a' });
});

test('R-04 追加：unmergeable 文件单独记录，不与冲突混在一起，也不阻塞其他文件', async () => {
  const result = await runSet(
    { 'broken.json': '{"a":1}', 'fine.md': 'a\n' },
    { 'broken.json': '{"a":', 'fine.md': 'A\n' },
    { 'broken.json': '{"a":2}', 'fine.md': 'a\n' },
  );
  assert.equal(result.unmergeable.length, 1);
  assert.equal(result.unmergeable[0]?.path, 'broken.json');
  assert.equal(result.unmergeable[0]?.outcome.kind, 'unmergeable');
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(fromMap(result.files), { 'fine.md': 'A\n' });
});

// ── R-07：祖先缺失 ───────────────────────────────────────

test('R-07 祖先缺失：两侧都在但无祖先 ⇒ 显式 conflict ancestor-missing，不静默降级两方合并', async () => {
  const chain = createDefaultHandlerChain();
  const outcome = await mergeObject(
    { path: 's/app.json', local: enc('{"a":1}'), remote: enc('{"a":2}') },
    chain,
  );
  assert.equal(outcome.handlerId, 'engine');
  const bundle = bundleOf(outcome.outcome);
  assert.equal(bundle.conflicts[0]?.code, 'ancestor-missing');
  assert.deepEqual(bundle.conflicts[0]?.location, { kind: 'whole-file' });
});

test('引擎守卫：两侧与祖先完全相同 ⇒ identical；单侧新增 ⇒ one-sided-add', async () => {
  const chain = createDefaultHandlerChain();
  const same = enc('x\n');
  const identical = await mergeObject({ path: 'a.md', base: same, local: same, remote: same }, chain);
  assert.equal(identical.outcome.kind, 'merged');
  assert.match(identical.outcome.kind === 'merged' ? identical.outcome.strategy : '', /identical/);

  const added = await mergeObject({ path: 'a.md', local: same, remote: undefined }, chain);
  assert.equal(added.outcome.kind, 'merged');
  assert.match(added.outcome.kind === 'merged' ? added.outcome.strategy : '', /one-sided-add/);
});

// ── BUG-19：applyRenames 对齐 + 多源同哈希 + 目标碰撞校验 ────────

test('BUG-19a 单侧重命名 + 对侧修改原文件内容 ⇒ 重命名对齐生效，新路径保留对侧改动、零冲突', async () => {
  // 正向：local 重命名 d/a.md → d/b.md，remote 修改 d/a.md
  const r1 = await runSet(
    { 'd/a.md': 'line1\n' },
    { 'd/b.md': 'line1\n' },
    { 'd/a.md': 'line1\nline2-remote\n' },
  );
  assert.deepEqual(r1.conflicts, [], '单侧重命名 + 对侧改内容不应误报 delete-vs-modify 冲突');
  assert.deepEqual(fromMap(r1.files), { 'd/b.md': 'line1\nline2-remote\n' });
  assert.deepEqual(r1.renames, [{ from: 'd/a.md', to: 'd/b.md', side: 'local' }]);
  assert.ok(r1.deleted.includes('d/a.md'), '旧路径应记入 deleted');

  // 反向：remote 重命名 d/a.md → d/b.md，local 修改 d/a.md
  const r2 = await runSet(
    { 'd/a.md': 'line1\n' },
    { 'd/a.md': 'line1\nline2-local\n' },
    { 'd/b.md': 'line1\n' },
  );
  assert.deepEqual(r2.conflicts, [], '远端重命名 + 本机改内容不应误报冲突');
  assert.deepEqual(fromMap(r2.files), { 'd/b.md': 'line1\nline2-local\n' });
  assert.deepEqual(r2.renames, [{ from: 'd/a.md', to: 'd/b.md', side: 'remote' }]);
  assert.ok(r2.deleted.includes('d/a.md'));
});

test('BUG-19b 多源同哈希：base 中两文件同内容均消失且仅新增一个同内容目标 ⇒ 不猜重命名', async () => {
  const result = await runSet(
    { 'a.md': 'dup\n', 'b.md': 'dup\n' },
    { 'c.md': 'dup\n' },
    { 'a.md': 'dup\n', 'b.md': 'dup\n' },
  );
  assert.deepEqual(result.renames, [], '多源同哈希无法确定谁改名成了 c.md，禁止猜测');
  assert.deepEqual(fromMap(result.files), { 'c.md': 'dup\n' });
  assert.deepEqual(result.deleted.sort(), ['a.md', 'b.md']);
});

test('BUG-19c 目标碰撞：两不同源文件分别被两侧重命名到同一目标 ⇒ 报冲突且相关路径全不落盘', async () => {
  const result = await runSet(
    { 'a.md': 'alpha\n', 'b.md': 'beta\n' },
    { 'target.md': 'alpha\n', 'b.md': 'beta\n' },
    { 'a.md': 'alpha\n', 'target.md': 'beta\n' },
  );
  assert.equal(result.conflicts.length, 1, '两源撞同一目标必须报冲突');
  assert.equal(result.conflicts[0]?.path, 'target.md');
  assert.equal(conflictReasonOf(result.conflicts[0]!), 'both-renamed-differently');
  assert.deepEqual(fromMap(result.files), {}, '冲突涉及的 a.md / b.md / target.md 都不许落盘');
});

test('BUG-19d 目标碰撞：一侧重命名到另一侧独立新建的目标路径 ⇒ 报冲突，绝不覆盖对侧新文件', async () => {
  const result = await runSet(
    { 'a.md': 'origin\n' },
    { 'target.md': 'origin\n' },
    { 'a.md': 'origin-edited\n', 'target.md': 'independent-remote-file\n' },
  );
  assert.equal(result.conflicts.length, 1, '重命名目标已被对侧占用必须报冲突');
  assert.equal(result.conflicts[0]?.path, 'target.md');
  assert.deepEqual(fromMap(result.files), {}, '碰撞路径与源路径都不许静默覆盖');
});
