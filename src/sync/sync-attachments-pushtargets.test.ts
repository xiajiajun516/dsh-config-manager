/**
 * A22（计划 `docs/plans/2026-11-28-sync-attachments.md` D1 第 3 处 / D8）：`resolvePushTargets` 的允许集合。
 *
 * 契约（D1 六处接入里唯一负责「减集」的那一处）：
 *  - 显式 `sections` 只裁剪**非伴随**分区；伴随 id（`attachments`）先从请求里剔除 —— 它不参与用户
 *    勾选，因此**绝不能**因为「用户没勾它」而走 `onSkipNonPortable`（否则每条 push 都多一条
 *    `sync.skipNonPortable: attachments` 假告警）；
 *  - 伴随分区是否出现完全由 `withCompanions` 从 `sessions` 派生（D1「伴随分区不可单独关闭」）；
 *  - 缺省档（`sections` 缺省 = portable 全量）不派生附件 —— D8：自动同步的 optIn 档只有 `mcp`，
 *    sessions 不在池里，派生结果天然不含 attachments。同理，池里没有 sessions 时缺省档也不带附件。
 *
 * 另有一条纪律：**来源被扣下时伴随分区一起扣**（否则「会话没推、附件照推」会让远端只剩一个空分区）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolvePushTargets } from './push-skip.ts';
import type { HeldSections } from './push-skip.ts';
import type { ConfigAdapter } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';

function stub(id: SectionId): ConfigAdapter {
  return { id, displayName: id, defaultIncluded: true, portability: 'deviceSpecific' } as unknown as ConfigAdapter;
}

const SETTINGS = stub('settings');
const SESSIONS = stub('sessions');
const ATTACHMENTS = stub('attachments');
const MCP = stub('mcp');

interface Run {
  ids: SectionId[];
  skipped: SectionId[];
  held: SectionId[];
}

function run(
  portable: readonly ConfigAdapter[],
  optIn: readonly ConfigAdapter[],
  sections: readonly SectionId[] | undefined,
  held?: HeldSections,
): Run {
  const skipped: SectionId[] = [];
  const result = resolvePushTargets(portable, optIn, sections, held, (id) => {
    skipped.push(id);
  }, [ATTACHMENTS]);
  return { ids: result.targets.map((a) => a.id), skipped, held: [...result.held] };
}

function heldOf(ids: readonly SectionId[]): HeldSections {
  const set = new Set<SectionId>(ids);
  return { held: set, conflicted: new Set(), unlanded: new Set(), unlandedOnly: new Set(), applying: new Set() } as unknown as HeldSections;
}

test('A22：显式 [sessions] ⇒ 派生 attachments，且不产生 skipNonPortable 告警', () => {
  const out = run([SETTINGS], [SESSIONS], ['sessions']);
  assert.deepEqual(out.ids, ['sessions', 'attachments']);
  assert.deepEqual(out.skipped, [], '伴随 id 不是「用户没勾的分区」，不许报 skipNonPortable');
});

test('A22：显式 [sessions, attachments] ⇒ 结果相同且不重复', () => {
  const out = run([SETTINGS], [SESSIONS], ['sessions', 'attachments']);
  assert.deepEqual(out.ids, ['sessions', 'attachments'], '伴随 id 从请求里剔除后由派生补回，不重复导出');
  assert.deepEqual(out.skipped, []);
});

test('A22：显式 [settings] ⇒ 不含 attachments（旧行为不变）', () => {
  const out = run([SETTINGS], [SESSIONS], ['settings']);
  assert.deepEqual(out.ids, ['settings']);
  assert.deepEqual(out.skipped, []);
});

test('A22：sections 缺省 + 池里只有 mcp（自动同步 D8 档）⇒ 不含 attachments', () => {
  const out = run([SETTINGS], [MCP], undefined);
  assert.deepEqual(out.ids, ['settings', 'mcp']);
  assert.equal(out.ids.includes('attachments'), false, 'D8：自动同步永不带附件');
});

test('A22：sections 缺省 + 池里有 sessions ⇒ 派生 attachments（伴随分区不可单独关闭）', () => {
  const out = run([SETTINGS], [SESSIONS], undefined);
  assert.deepEqual(out.ids, ['settings', 'sessions', 'attachments']);
});

test('A22：只点名 [attachments] ⇒ 结果为空，且不报 skipNonPortable', () => {
  const out = run([SETTINGS], [SESSIONS], ['attachments']);
  assert.deepEqual(out.ids, [], '伴随分区不能单独上行：派生不出 sessions 就没有附件');
  assert.deepEqual(out.skipped, [], '伴随 id 被静默剔除，不走 onSkipNonPortable');
});

test('A22：来源被扣下 ⇒ 伴随分区一起进 held（不硬编码来源 id）', () => {
  const out = run([SETTINGS], [SESSIONS], ['sessions'], heldOf(['sessions']));
  assert.deepEqual(out.ids, [], 'sessions 被扣 ⇒ attachments 不得单独上行');
  assert.deepEqual(out.held.sort(), ['attachments', 'sessions'], '两者都记进 held（远端那份不会被静默抹掉）');
});
