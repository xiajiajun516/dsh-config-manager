/**
 * DSH 兼容闸回归（issue #228）：直接调用 DSH 官方的 `evaluatePluginCompatibility`
 * 对本插件的 manifest 做判定。
 *
 * 0.4 的闸门（dsh-app-boot）在存在 `engines.dsh` 时只看它，且用
 * `{ includePrerelease: true }`；上界放到 `<0.5.0-0` 后，0.4 全线的预发布版必须放行，
 * 0.5.0-0 / 1.0.0 仍必须被拦截。0.3 线不能因为放宽上界而回退。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot';

const repoRoot = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
  name: string;
  version: string;
  engines: Record<string, string>;
  peerDependencies: Record<string, string>;
};

const manifest = {
  name: pkg.name,
  version: pkg.version,
  engines: pkg.engines,
  peerDependencies: pkg.peerDependencies,
};

test('compat gate：0.3 线、0.4 线（含预发布）放行；0.5.0-0 与 1.0.0 仍被拦截', () => {
  for (const runtime of ['0.3.0-rc.4', '0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0', '0.4.9']) {
    assert.equal(
      evaluatePluginCompatibility(manifest, {}, runtime),
      undefined,
      `${runtime} 应被兼容闸放行`,
    );
  }
  for (const runtime of ['0.5.0-0', '0.5.0', '1.0.0']) {
    assert.notEqual(
      evaluatePluginCompatibility(manifest, {}, runtime),
      undefined,
      `${runtime} 应仍被兼容闸拦下`,
    );
  }
});
