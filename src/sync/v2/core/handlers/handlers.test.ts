/**
 * 五个 MergeHandler 的测试（WS-B）。
 *
 * 每个用例都验证两件事：**裁决**（merged / conflict / unmergeable / deleted）与
 * **可解释性**（strategy 串、冲突坐标、三方内容）。冲突坐标是计划 §6.5 的硬要求，
 * 所以 JSON 断言字段路径、文本断言行号区间、二进制断言只有摘要。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSON_SCHEMA, load } from 'js-yaml';
import type { MergeHandler, MergeOutcome } from '../../contracts.ts';
import type { MergeConflictBundle } from './conflict.ts';
import { createJsonFieldsHandler } from './json-fields.ts';
import { createYamlHandler } from './structured-text.ts';
import { createTextHandler } from './text.ts';
import { createBinaryHandler } from './binary.ts';
import { createUnknownHandler } from './unknown.ts';
import { createDefaultHandlerChain } from '../merge.ts';

const enc = (text: string): Uint8Array => new TextEncoder().encode(text);
const dec = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

async function run(
  handler: MergeHandler,
  path: string,
  base: string | Uint8Array | undefined,
  local: string | Uint8Array | undefined,
  remote: string | Uint8Array | undefined,
): Promise<MergeOutcome> {
  const toBytes = (value: string | Uint8Array | undefined): Uint8Array | undefined =>
    typeof value === 'string' ? enc(value) : value;
  return handler.merge({ path, base: toBytes(base), local: toBytes(local), remote: toBytes(remote) });
}

function asBundle(outcome: MergeOutcome): MergeConflictBundle {
  assert.equal(outcome.kind, 'conflict');
  if (outcome.kind !== 'conflict') throw new Error('unreachable');
  const detail = outcome.detail;
  assert.ok(detail !== undefined, '冲突必须带 detail');
  return detail as MergeConflictBundle;
}

// ─────────────────────────────────────────────────────────────
// 路由
// ─────────────────────────────────────────────────────────────

test('handler 链按类型路由：json → json-deep / yaml → yaml-structured / toml → text-3way / png → binary / 未知 → unknown-safe', () => {
  const chain = createDefaultHandlerChain();
  const pick = (path: string): string => {
    for (const handler of chain) {
      if (handler.canHandle(path)) return handler.id;
    }
    return 'none';
  };
  assert.equal(pick('settings/cordis.yml'), 'yaml-structured');
  assert.equal(pick('settings/app.json'), 'json-deep');
  assert.equal(pick('settings/cordis.patch.toml'), 'text-3way');
  assert.equal(pick('assets/logo.png'), 'binary');
  assert.equal(pick('settings/mystery.weird'), 'unknown-safe');
  assert.deepEqual(
    chain.map((handler) => handler.priority),
    [...chain.map((handler) => handler.priority)].sort((a, b) => b - a),
    '链必须按 priority 降序',
  );
});

// ─────────────────────────────────────────────────────────────
// JSON
// ─────────────────────────────────────────────────────────────

test('json-deep：双方改不同字段 → 合并两侧改动，并保留本机 4 空格缩进', async () => {
  const handler = createJsonFieldsHandler();
  const base = '{\n    "a": 1,\n    "b": 1\n}\n';
  const local = '{\n    "a": 2,\n    "b": 1\n}\n';
  const remote = '{\n    "a": 1,\n    "b": 3\n}\n';
  const outcome = await run(handler, 'settings/app.json', base, local, remote);
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  assert.deepEqual(JSON.parse(dec(outcome.bytes)), { a: 2, b: 3 });
  assert.ok(dec(outcome.bytes).includes('    "a": 2'), '缩进必须沿用本机的 4 空格');
  assert.match(outcome.strategy, /json-deep/);
});

test('json-deep：双方改同一字段 → conflict 带 $.a 叶级坐标与三方内容', async () => {
  const handler = createJsonFieldsHandler();
  const outcome = await run(handler, 'app.json', '{"a":1}', '{"a":2}', '{"a":3}');
  const bundle = asBundle(outcome);
  assert.equal(outcome.kind === 'conflict' ? outcome.reason : '', 'both-modified-same-region');
  assert.equal(bundle.conflicts.length, 1);
  const detail = bundle.conflicts[0];
  assert.ok(detail !== undefined);
  assert.deepEqual(detail.location, { kind: 'json-field', jsonPath: '$.a' });
  assert.equal(detail.content.kind, 'bytes');
  if (detail.content.kind === 'bytes') {
    assert.equal(dec(detail.content.base ?? new Uint8Array()), '1');
    assert.equal(dec(detail.content.local ?? new Uint8Array()), '2');
    assert.equal(dec(detail.content.remote ?? new Uint8Array()), '3');
  }
});

test('json-deep：数组双改 → conflict（绝不按索引合并）', async () => {
  const handler = createJsonFieldsHandler();
  const outcome = await run(handler, 'app.json', '{"list":[1,2]}', '{"list":[1,2,3]}', '{"list":[0,1,2]}');
  const bundle = asBundle(outcome);
  assert.equal(bundle.conflicts[0]?.code, 'json-array');
});

test('json-deep：任一侧解析失败 → unmergeable(unparseable)，不退化成覆盖', async () => {
  const handler = createJsonFieldsHandler();
  const outcome = await run(handler, 'app.json', '{"a":1}', '{"a":', '{"a":2}');
  assert.deepEqual(outcome, { kind: 'unmergeable', reason: 'unparseable' });
});

test('json-deep：无共同祖先 → conflict ancestor-missing（R-07）', async () => {
  const handler = createJsonFieldsHandler();
  const outcome = await run(handler, 'app.json', undefined, '{"a":1}', '{"a":2}');
  const bundle = asBundle(outcome);
  assert.equal(bundle.conflicts[0]?.code, 'ancestor-missing');
});

// ─────────────────────────────────────────────────────────────
// YAML
// ─────────────────────────────────────────────────────────────

test('yaml-structured：改不同顶层键 → 结构合并，未改块的行内注释与前言注释原样保留', async () => {
  const handler = createYamlHandler();
  const base = '# 顶部说明\na: 1 # 保留我\nb: 1\n';
  const local = '# 顶部说明\na: 1 # 保留我\nb: 2\n';
  const remote = '# 顶部说明\na: 1 # 保留我\nb: 1\nc: 3\n';
  const outcome = await run(handler, 'cordis.yml', base, local, remote);
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  const text = dec(outcome.bytes);
  assert.deepEqual(load(text, { schema: JSON_SCHEMA }), { a: 1, b: 2, c: 3 });
  assert.ok(text.includes('# 顶部说明'), '前言注释必须保留');
  assert.ok(text.includes('# 保留我'), '未改动块的行内注释必须保留');
  assert.match(outcome.strategy, /yaml-structured/);
});

test('yaml-structured：改同一键 → conflict 带 $.key 坐标', async () => {
  const handler = createYamlHandler();
  const outcome = await run(handler, 'cordis.yml', 'a: 1\nb: 1\n', 'a: 2\nb: 1\n', 'a: 3\nb: 1\n');
  const bundle = asBundle(outcome);
  const detail = bundle.conflicts[0];
  assert.ok(detail !== undefined);
  assert.deepEqual(detail.location, { kind: 'json-field', jsonPath: '$.a' });
});

test('yaml-structured：CRLF 输入保持 CRLF', async () => {
  const handler = createYamlHandler();
  const outcome = await run(handler, 'cordis.yml', 'a: 1\r\nb: 1\r\n', 'a: 1\r\nb: 2\r\n', 'a: 1\r\nb: 1\r\nc: 3\r\n');
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  const text = dec(outcome.bytes);
  assert.ok(text.includes('\r\n'), 'CRLF 必须保持');
  assert.ok(!/[^\r]\n/.test(text), '不得混入裸 LF');
});

test('yaml-structured：无法解析的 YAML → unmergeable', async () => {
  const handler = createYamlHandler();
  const outcome = await run(handler, 'cordis.yml', 'a: 1\n', 'a: [1\n', 'a: 2\n');
  assert.deepEqual(outcome, { kind: 'unmergeable', reason: 'unparseable' });
});

test('yaml-structured：合并结果与本机等价时原样沿用本机字节（不重排）', async () => {
  const handler = createYamlHandler();
  const localText = '# keep\na: 2\nb: 1\n';
  const outcome = await run(handler, 'cordis.yml', '# keep\na: 1\nb: 1\n', localText, '# keep\na: 1\nb: 1\n');
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  assert.equal(dec(outcome.bytes), localText);
});

// ─────────────────────────────────────────────────────────────
// TOML 降级
// ─────────────────────────────────────────────────────────────

test('toml：没有结构化 handler，由 text-3way 接管并在 strategy 里如实写明降级', async () => {
  const chain = createDefaultHandlerChain();
  const handler = chain.find((item) => item.canHandle('settings/x.toml'));
  assert.ok(handler !== undefined);
  assert.equal(handler?.id, 'text-3way');
  const outcome = await run(handler as MergeHandler, 'settings/x.toml', 'a = 1\nb = 1\n', 'a = 2\nb = 1\n', 'a = 1\nb = 3\n');
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  assert.match(outcome.strategy, /toml/);
  assert.match(outcome.strategy, /degraded/i);
});

// ─────────────────────────────────────────────────────────────
// 文本 / 二进制 / 未知
// ─────────────────────────────────────────────────────────────

test('text-3way：双方改同一行 → conflict 带 base 行号区间', async () => {
  const handler = createTextHandler();
  const outcome = await run(handler, 'notes.md', 'a\nb\nc\n', 'a\nB-local\nc\n', 'a\nB-remote\nc\n');
  const bundle = asBundle(outcome);
  const detail = bundle.conflicts[0];
  assert.ok(detail !== undefined);
  assert.equal(detail.location.kind, 'text-lines');
  if (detail.location.kind === 'text-lines') {
    assert.equal(detail.location.lineStart, 2);
    assert.equal(detail.location.lineEnd, 2);
  }
});

test('text-3way：改不同行 → 合并两侧', async () => {
  const handler = createTextHandler();
  const outcome = await run(handler, 'notes.md', 'a\nb\nc\n', 'A\nb\nc\n', 'a\nb\nC\n');
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  assert.equal(dec(outcome.bytes), 'A\nb\nC\n');
});

test('binary：字节相同直接采用；不同则只报摘要冲突', async () => {
  const handler = createBinaryHandler();
  const same = new Uint8Array([1, 2, 3]);
  const merged = await handler.merge({ path: 'logo.png', base: same, local: same, remote: same });
  assert.equal(merged.kind, 'merged');

  const outcome = await handler.merge({ path: 'logo.png', base: same, local: same, remote: new Uint8Array([9, 9]) });
  const bundle = asBundle(outcome);
  const detail = bundle.conflicts[0];
  assert.ok(detail !== undefined);
  assert.deepEqual(detail.location, { kind: 'binary' });
  assert.equal(detail.content.kind, 'descriptor');
  if (detail.content.kind === 'descriptor') {
    assert.equal(detail.content.local?.size, 3);
    assert.equal(detail.content.remote?.size, 2);
    assert.match(detail.content.local?.hash ?? '', /^sha256:[0-9a-f]{64}$/);
    assert.equal(detail.content.base?.hash, detail.content.local?.hash, 'base 与 local 相同 ⇒ hash 相同');
  }
});

test('unknown-safe：未知类型不自动合并，双改一律 conflict', async () => {
  const handler = createUnknownHandler();
  const outcome = await run(handler, 'mystery.weird', 'x', 'y', 'z');
  const bundle = asBundle(outcome);
  assert.equal(bundle.conflicts[0]?.code, 'unknown-type');
  assert.deepEqual(bundle.conflicts[0]?.location, { kind: 'whole-file' });

  const identical = await run(handler, 'mystery.weird', 'x', 'y', 'y');
  assert.equal(identical.kind, 'merged');
});
