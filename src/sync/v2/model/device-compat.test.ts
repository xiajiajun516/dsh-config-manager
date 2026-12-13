import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareSemver,
  detectLegacyPeers,
  filterSectionsForCompatMode,
} from './device-compat.ts';

test('Phase 5：compareSemver 正确比较三段版本号并忽略非法值', () => {
  assert.equal(compareSemver('0.13.9', '0.14.0'), -1);
  assert.equal(compareSemver('v0.14.0', '0.14.0'), 0);
  assert.equal(compareSemver('0.15.0', '0.14.0'), 1);
  assert.equal(compareSemver('invalid', '0.14.0'), null);
});

test('Phase 5：detectLegacyPeers 识别 30 天内活跃旧设备，排除本机与过期设备', () => {
  const nowMs = Date.parse('2026-12-13T00:00:00.000Z');
  const warnings = detectLegacyPeers(
    [
      // 本机：排除
      { deviceId: 'self', deviceName: 'MyPC', pluginVersion: '0.13.0', engine: 'v1', lastSeenAt: '2026-12-12T00:00:00.000Z' },
      // 超过 30 天不活跃：排除
      { deviceId: 'stale', deviceName: 'OldLaptop', pluginVersion: '0.8.0', engine: 'v1', lastSeenAt: '2026-10-01T00:00:00.000Z' },
      // 活跃旧版 0.13.2 + v1：命中
      { deviceId: 'peer-1', deviceName: 'WorkMac', pluginVersion: '0.13.2', engine: 'v1', lastSeenAt: '2026-12-10T00:00:00.000Z' },
      // 活跃新版 0.15.0 + v2：无告警
      { deviceId: 'peer-2', deviceName: 'HomeWin', pluginVersion: '0.15.0', engine: 'v2', lastSeenAt: '2026-12-12T12:00:00.000Z' },
    ],
    { currentDeviceId: 'self', nowMs },
  );
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0]?.deviceName, 'WorkMac');
  assert.deepEqual(warnings[0]?.issues, ['legacy-engine-v1', 'unsupported-plugin-data-v2']);
});

test('Phase 5：filterSectionsForCompatMode 显式跳过旧版不兼容分区并标明受影响设备', () => {
  const legacy = detectLegacyPeers(
    [{ deviceId: 'peer-1', deviceName: 'WorkMac', pluginVersion: '0.13.2', engine: 'v1', lastSeenAt: '2026-12-12T00:00:00.000Z' }],
    { nowMs: Date.parse('2026-12-13T00:00:00.000Z') },
  );
  const res = filterSectionsForCompatMode(['settings', 'skills', 'pluginData', 'pluginAssets'], legacy);
  assert.deepEqual(res.allowed, ['settings', 'skills']);
  assert.equal(res.skipped.length, 2);
  assert.equal(res.skipped[0]?.section, 'pluginData');
  assert.deepEqual(res.skipped[0]?.affectedDevices, ['WorkMac']);
});
