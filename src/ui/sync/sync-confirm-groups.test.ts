/**
 * 分区分组的单测（`src/ui/` 纯函数必须有 node 单测）。
 *
 * 钉住的是**界面读法的一致性**：组序必须与导入决策页 `groupConflictViews` 同一套判据
 * （`SECTION_IDS` = applyOrder → unknown → danger），否则两处同一件事又是两套读法；
 * 以及「不可批量项（severity='error'）绝不混进可批量组」—— 那会让「全部用远端」误伤
 * 需要逐项看的项。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SECTION_IDS } from '../../schema/section-registry.ts';
import {
  countBulkDecidable, groupSyncConfirmItems,
  type SyncGroupableItem,
} from './sync-confirm-groups.ts';

type Item = SyncGroupableItem & { itemId: string }
const item = (itemId: string, adapter: string, severity: Item['severity'] = 'info'): Item => ({ itemId, adapter, severity })

test('G-01 按分区聚合，组序 = SECTION_IDS（applyOrder）', () => {
  const first = SECTION_IDS[0]!
  const last = SECTION_IDS[SECTION_IDS.length - 1]!
  // 输入故意倒序：组序必须由 SECTION_IDS 决定，不是首次出现顺序
  const groups = groupSyncConfirmItems([item('b', last), item('a', first)])
  assert.deepEqual(groups.map((g) => g.key), [first, last])
  assert.deepEqual(groups[0]!.items.map((i) => i.itemId), ['a'])
});

test('G-02 未知分区归 unknown，且排在所有已知分区之后', () => {
  const groups = groupSyncConfirmItems([item('x', 'no-such-section'), item('a', SECTION_IDS[0]!)])
  assert.deepEqual(groups.map((g) => g.key), [SECTION_IDS[0], 'unknown'])
  assert.equal(groups[1]!.danger, false)
});

test('G-03 severity=error → danger 组，固定排最后（即使分区 id 未知）', () => {
  const groups = groupSyncConfirmItems([
    item('e', 'no-such-section', 'error'),
    item('a', SECTION_IDS[0]!),
    item('x', 'no-such-section'),
  ])
  assert.deepEqual(groups.map((g) => g.key), [SECTION_IDS[0], 'unknown', 'danger'])
  assert.equal(groups[2]!.danger, true)
  assert.deepEqual(groups[2]!.items.map((i) => i.itemId), ['e'])
});

test('G-04 组内保持输入顺序（不重排计划项）', () => {
  const adapter = SECTION_IDS[0]!
  const groups = groupSyncConfirmItems([item('c', adapter), item('a', adapter), item('b', adapter)])
  assert.deepEqual(groups[0]!.items.map((i) => i.itemId), ['c', 'a', 'b'])
});

test('G-05 空输入不产出空组', () => {
  assert.deepEqual(groupSyncConfirmItems([]), [])
});

test('G-06 countBulkDecidable：danger 组恒 0，其它组按判据计数', () => {
  const adapter = SECTION_IDS[0]!
  const groups = groupSyncConfirmItems([
    item('ok', adapter),
    item('err', adapter, 'error'),
    item('ok2', adapter),
  ])
  const [section, danger] = groups
  assert.equal(countBulkDecidable(section!, (i) => i.severity !== 'error'), 2)
  assert.equal(countBulkDecidable(danger!, () => true), 0)
});

test('G-07 countBulkDecidable 用调用方判据（不复制 isBulkDecidable 的实现）', () => {
  const adapter = SECTION_IDS[0]!
  const [group] = groupSyncConfirmItems([item('a', adapter), item('b', adapter)])
  assert.equal(countBulkDecidable(group!, () => false), 0)
  assert.equal(countBulkDecidable(group!, () => true), 2)
});
