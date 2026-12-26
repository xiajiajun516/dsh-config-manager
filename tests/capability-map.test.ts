import { test } from 'node:test';
import assert from 'node:assert/strict';

const mod = (await import(new URL('../scripts/check-capability-map.mjs', import.meta.url).href)) as {
  checkCapabilityMap: () => { count: number; errors: string[] };
};

test('基础能力模块地图：所有路径与导出符号均真实存在', () => {
  const res = mod.checkCapabilityMap();
  assert.ok(res.count >= 6, `expected >= 6 capabilities, got ${res.count}`);
  assert.deepEqual(res.errors, [], res.errors.join('\n'));
});
