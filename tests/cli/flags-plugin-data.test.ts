import test from 'node:test';
import assert from 'node:assert/strict';

import { parseCli } from '../../src/cli/index.ts';

test('backup 接受 --sections pluginData 与 --include-items pluginData:<relPath>', () => {
  const r = parseCli(['backup', '--sections', 'pluginData', '--include-items', 'pluginData:.demo/data,.demo/secret']);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.options.sections, 'pluginData');
    assert.equal(r.options.includeItems, 'pluginData:.demo/data,.demo/secret');
  }
});

test('backup 现允许 --profile（pluginData 区域表按该档案读）', () => {
  const r = parseCli(['backup', '--sections', 'pluginData', '--profile', 'work']);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.options.profile, 'work');
});

test('--include-items 非 pluginData: 键形一律拒绝（不留到收集阶段）', () => {
  const r = parseCli(['backup', '--include-items', 'sessions:abc']);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /pluginData:/);
});
