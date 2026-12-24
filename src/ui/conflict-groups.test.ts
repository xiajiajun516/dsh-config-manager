/**
 * conflict-groups 测试（决策页分组，2026-11-28 计划 §4-A4）。
 *
 * 钉住三件事：分区块顺序 = `SECTION_IDS`（applyOrder）；`unknown` 居中；`danger` 恒最后；
 * 组内保持输入顺序（稳定），空组不产出。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTION_IDS } from '../schema/section-registry.ts';
import type { SectionId } from '../schema/types.ts';
import type { ConflictViewItem } from './types.ts';
import { makePlanItem } from './test-helpers.ts';
import { groupConflictViews, pendingConflictCount } from './conflict-groups.ts';

function view(id: string, adapter: SectionId, requiresPerItem = false): ConflictViewItem {
  return {
    item: makePlanItem({ id, adapter, kind: 'Conflict', description: id }),
    resolution: null,
    requiresPerItem,
  };
}

test('conflict-groups: 按 applyOrder 分区排序（不看输入顺序）', () => {
  const groups = groupConflictViews([
    view('extras:.env', 'customData'),
    view('prompt:p', 'prompts'),
    view('mcp:m', 'mcp'),
    view('settings:a', 'settings'),
  ]);
  assert.deepEqual(groups.map((g) => g.key), ['settings', 'mcp', 'prompts', 'customData']);
  assert.deepEqual(groups.every((g) => g.danger === false), true);
});

test('conflict-groups: 顺序与 SECTION_IDS 一致（不含 unknown/danger 段）', () => {
  const adapters: SectionId[] = ['attachments', 'mcp', 'settings', 'ui', 'customData', 'sessions'];
  const groups = groupConflictViews(adapters.map((a) => view(a + ':x', a)));
  const expected = SECTION_IDS.filter((id) => adapters.includes(id));
  assert.deepEqual(groups.map((g) => g.key), expected);
});

test('conflict-groups: unknown 居中（分区之后、danger 之前）', () => {
  const groups = groupConflictViews([
    view('extras:cordis.patch.yml', 'customData', true),
    view('future:x', 'future-section' as SectionId),
    view('settings:a', 'settings'),
  ]);
  assert.deepEqual(groups.map((g) => g.key), ['settings', 'unknown', 'danger']);
  assert.equal(groups[1]!.danger, false);
  assert.equal(groups[2]!.danger, true);
});

test('conflict-groups: danger 恒最后（即使输入里排第一）', () => {
  const groups = groupConflictViews([
    view('extras:run.sh', 'customData', true),
    view('settings:a', 'settings'),
    view('prompt:p', 'prompts'),
  ]);
  assert.equal(groups.at(-1)?.key, 'danger');
  assert.deepEqual(groups.map((g) => g.key), ['settings', 'prompts', 'danger']);
});

test('conflict-groups: 空输入不产组', () => {
  assert.deepEqual(groupConflictViews([]), []);
});

test('conflict-groups: 单组时只产一个组', () => {
  const groups = groupConflictViews([view('settings:a', 'settings'), view('settings:b', 'settings')]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.key, 'settings');
  assert.equal(groups[0]!.items.length, 2);
});

test('conflict-groups: 组内保持输入顺序（稳定，不重排计划项）', () => {
  const groups = groupConflictViews([
    view('settings:z', 'settings'),
    view('settings:a', 'settings'),
    view('settings:m', 'settings'),
  ]);
  assert.deepEqual(groups[0]!.items.map((v) => v.item.id), ['settings:z', 'settings:a', 'settings:m']);
});

test('conflict-groups: requiresPerItem 优先于 adapter（同分区也可进 danger）', () => {
  const groups = groupConflictViews([
    view('extras:run.sh', 'customData', true),
    view('extras:.npmrc', 'customData'),
  ]);
  assert.deepEqual(groups.map((g) => g.key), ['customData', 'danger']);
  assert.deepEqual(groups[0]!.items.map((v) => v.item.id), ['extras:.npmrc']);
  assert.deepEqual(groups[1]!.items.map((v) => v.item.id), ['extras:run.sh']);
});

test('conflict-groups: 未决数口径与 collector.unresolved 一致（null 与 review 都算）', () => {
  const base = view('settings:a', 'settings');
  assert.equal(pendingConflictCount([]), 0);
  assert.equal(pendingConflictCount([base]), 1);
  assert.equal(pendingConflictCount([{ ...base, resolution: 'keepCurrent' }]), 0);
  assert.equal(pendingConflictCount([{ ...base, resolution: 'useImported' }]), 0);
  assert.equal(pendingConflictCount([{ ...base, resolution: 'review' }]), 1);
  assert.equal(
    pendingConflictCount([
      { ...base, resolution: 'keepCurrent' },
      { ...base, resolution: null },
      { ...base, resolution: 'review' },
    ]),
    2,
  );
});
