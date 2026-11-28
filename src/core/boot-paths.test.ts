/**
 * 启动关键文件清单单测。
 *
 * 用例迁自 config-lifecycle.test.ts（灾备线已下线删除），但清单本身仍被
 * boot-safety.ts 的导入安全审计使用 —— 断言逐字锁定，防止清理功能时被误删。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BOOT_CRITICAL_RELS,
  isBootCriticalRel,
  isRawRestartRel,
  profileCriticalRels,
} from './boot-paths.ts';

test('BOOT_CRITICAL_RELS：覆盖 DSH 启动关键文件', () => {
  assert.deepEqual([...BOOT_CRITICAL_RELS], [
    'settings.yaml',
    'settings.json',
    'cordis.patch.yml',
    '.env',
    'AGENTS.md',
  ]);
});

test('profileCriticalRels：按 profile 名生成 profile 内关键文件路径', () => {
  const rels = profileCriticalRels('mine');
  assert.deepEqual(rels, [
    'profiles/mine/cordis.patch.yml',
    'profiles/mine/package.json',
    'profiles/mine/cordis.yml',
    'profiles/mine/pnpm-workspace.yaml',
  ]);
});

test('profileCriticalRels：不同 profile 互不串味', () => {
  assert.ok(profileCriticalRels('a').every((r) => r.startsWith('profiles/a/')));
  assert.ok(!profileCriticalRels('a').some((r) => r.includes('profiles/b/')));
});

/* ------------------------------------------------ 折叠判定（H1，2026-11-28） */

test('isBootCriticalRel：大小写变体一律判 true（Windows/macOS 落盘是同一个文件）', () => {
  for (const rel of ['Settings.JSON', 'SETTINGS.YAML', 'AGENTS.MD', 'CORDIS.PATCH.YML', '.ENV']) {
    assert.equal(isBootCriticalRel(rel), true, rel);
  }
});

test('isBootCriticalRel：`./`、反斜杠、`..` 折叠后仍指向同一个目标', () => {
  assert.equal(isBootCriticalRel('./settings.json'), true);
  assert.equal(isBootCriticalRel('nested/../settings.json'), true);
  assert.equal(isBootCriticalRel('notes\\..\\Settings.JSON'), true);
});

test('isBootCriticalRel：普通文件、备份后缀、越根路径一律判 false', () => {
  for (const rel of ['notes/a.md', 'settings.json.bak', 'settings.json/../notes/a.md', '../settings.json', '']) {
    assert.equal(isBootCriticalRel(rel), false, rel);
  }
});

test('isRawRestartRel：只有裸写三件套算 raw-restart，且同样折叠大小写', () => {
  for (const rel of ['settings.yaml', 'settings.json', 'cordis.patch.yml', 'Settings.JSON', 'CORDIS.PATCH.YML']) {
    assert.equal(isRawRestartRel(rel), true, rel);
  }
  for (const rel of ['AGENTS.md', 'AGENTS.MD', '.env', 'profiles/mine/settings.json', 'notes/settings.json']) {
    assert.equal(isRawRestartRel(rel), false, rel);
  }
});
