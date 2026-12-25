/**
 * `groupExecutableEntries` 的单测（T2）：切段顺序、单条目组、unknown 组位置、不重排。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExecutableEntry } from '../core/executable-entries.ts';
import { groupExecutableEntries } from './import-executables.ts';

/** 造条目：调用方自己给 section，避免测试继承 core 的排序口径。 */
function entry(section: ExecutableEntry['section'], path: string): ExecutableEntry {
  return { section, path };
}

test('空输入 → 空分组（界面据此整块不渲染）', () => {
  assert.deepEqual(groupExecutableEntries([]), []);
});

test('同一分区的连续条目合成一组，组内保持输入顺序', () => {
  const groups = groupExecutableEntries([
    entry('pluginFiles', 'plugin-files/a.exe'),
    entry('pluginFiles', 'plugin-files/b.exe'),
    entry('customData', 'extras/x/node.exe'),
  ]);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.section, 'pluginFiles');
  assert.deepEqual(groups[0]?.items.map((i) => i.path), ['plugin-files/a.exe', 'plugin-files/b.exe']);
  assert.equal(groups[1]?.section, 'customData');
  assert.equal(groups[1]?.items.length, 1);
});

test('每个分区一个条目 → 一组一条，不合并相邻之外的任何东西', () => {
  const groups = groupExecutableEntries([
    entry('skills', 'custom/skills/a/run.sh'),
    entry('sessions', 'sessions/1/tool.exe'),
    entry('customData', 'extras/2/a.dll'),
    entry('unknown', 'weird/a.jar'),
  ]);
  assert.deepEqual(groups.map((g) => [g.section, g.items.length]), [
    ['skills', 1],
    ['sessions', 1],
    ['customData', 1],
    ['unknown', 1],
  ]);
});

test('unknown 组严格跟随输入位置（core 已把它排在最后；本函数不搬动它）', () => {
  const groups = groupExecutableEntries([
    entry('unknown', 'weird/a.jar'),
    entry('customData', 'extras/a.exe'),
  ]);
  assert.deepEqual(groups.map((g) => g.section), ['unknown', 'customData']);
});

test('乱序输入：同一分区只出现一个组头，组内保持输入相对顺序（H4）', () => {
  const groups = groupExecutableEntries([
    entry('sessions', 'sessions/x.sh'),
    entry('customData', 'extras/a.exe'),
    entry('sessions', 'sessions/y.sh'),
  ]);
  assert.deepEqual(groups.map((g) => g.section), ['sessions', 'customData'], '不许切出两个「会话」组头');
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0]?.items.map((i) => i.path), ['sessions/x.sh', 'sessions/y.sh']);
  assert.deepEqual(groups[1]?.items.map((i) => i.path), ['extras/a.exe']);
  assert.equal(new Set(groups.map((g) => g.section)).size, groups.length, '每组唯一');
});

test('聚合不改变首次出现顺序：先出现的内层分区仍排在最前', () => {
  const groups = groupExecutableEntries([
    entry('customData', 'extras/a.exe'),
    entry('pluginFiles', 'plugin-files/b.exe'),
    entry('customData', 'extras/c.exe'),
    entry('pluginFiles', 'plugin-files/d.exe'),
  ]);
  assert.deepEqual(groups.map((g) => g.section), ['customData', 'pluginFiles']);
  assert.deepEqual(groups[0]?.items.map((i) => i.path), ['extras/a.exe', 'extras/c.exe']);
  assert.deepEqual(groups[1]?.items.map((i) => i.path), ['plugin-files/b.exe', 'plugin-files/d.exe']);
});
