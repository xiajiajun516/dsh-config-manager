/**
 * Sync v2 插件策略与跟随远端删除执行器单测（#178 / #176）。
 *
 * 钉住：开关关闭不删但如实给保留原因；开启时只删「祖先有、远端无、本机未改版」的插件；
 * 自身永不删；版本改过进 conflicts；读不到本机已装清单/载荷损坏时保守零动作。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { makeContext } from '../../../../adapters/test-helpers.ts';
import { defaultSyncSelection } from '../../../sync-selection.ts';
import { applySyncV2PluginRemovals, makeHostPluginPolicy } from './plugin-policy.ts';

const enc = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

function pluginsPayload(plugins: Array<{ name: string; version: string }>): Uint8Array {
  return enc({ version: 1, plugins: plugins.map((p) => ({ ...p, enabled: true })), patch: [] });
}

function hostWithPlugins(installed: Array<{ name: string; version: string }>) {
  const host = makeContext('win32', 'C:\\Users\\bob');
  for (const p of installed) host.plugins.installed.set(p.name, { ...p, enabled: true });
  return host;
}

test('makeHostPluginPolicy: reads selection per active channel and falls back to safe defaults', async () => {
  const seen: string[] = [];
  const provider = makeHostPluginPolicy({
    syncDir: 'C:\\sync',
    selfPluginName: 'dsh-config-manager',
    readConfig: async () => null,
    selection: (channel) => {
      seen.push(channel);
      return channel === 'git'
        ? { ...defaultSyncSelection(), deletePlugins: true, installPlugins: false }
        : undefined;
    },
  });
  const policy = await provider();
  assert.equal(seen[0], 'git');
  assert.deepEqual(policy, { deletePlugins: true, installPlugins: false, selfPluginName: 'dsh-config-manager' });

  const fallback = makeHostPluginPolicy({
    syncDir: 'C:\\sync',
    selfPluginName: 'dsh-config-manager',
    readConfig: async () => { throw new Error('disk down'); },
    selection: () => undefined,
  });
  const defaults = await fallback();
  assert.equal(defaults.deletePlugins, false, '读不到选择时跟随删除默认关闭');
  assert.equal(defaults.installPlugins, true);
  assert.equal(defaults.selfPluginName, 'dsh-config-manager');
});

test('applySyncV2PluginRemovals: deletePlugins=false keeps everything and reports kept reasons without uninstalling', async () => {
  const host = hostWithPlugins([
    { name: 'alpha', version: '1.0.0' },
    { name: 'gone', version: '2.0.0' },
    { name: 'self', version: '0.15.0' },
  ]);
  const summary = await applySyncV2PluginRemovals({
    ancestorBytes: pluginsPayload([{ name: 'alpha', version: '1.0.0' }, { name: 'gone', version: '2.0.0' }, { name: 'self', version: '0.15.0' }]),
    remoteBytes: pluginsPayload([{ name: 'alpha', version: '1.0.0' }]),
    host,
    policy: { deletePlugins: false, installPlugins: true, selfPluginName: 'self' },
  });
  assert.equal(summary.removals.length, 0);
  assert.equal(host.plugins.installed.has('gone'), true);
  assert.deepEqual(
    summary.skipped.map((s) => [s.name, s.reason]),
    [['alpha', 'still-in-remote'], ['gone', 'switch-off'], ['self', 'self']],
  );
  assert.equal(summary.warnings.length, 1);
  assert.match(summary.warnings[0]!, /gone/);
});

test('applySyncV2PluginRemovals: deletePlugins=true uninstalls only remote-deleted unchanged plugins and keeps self', async () => {
  const host = hostWithPlugins([
    { name: 'alpha', version: '1.0.0' },
    { name: 'gone', version: '2.0.0' },
    { name: 'self', version: '0.15.0' },
    { name: 'local-only', version: '3.0.0' },
  ]);
  const summary = await applySyncV2PluginRemovals({
    ancestorBytes: pluginsPayload([{ name: 'alpha', version: '1.0.0' }, { name: 'gone', version: '2.0.0' }, { name: 'self', version: '0.15.0' }]),
    remoteBytes: pluginsPayload([{ name: 'alpha', version: '1.0.0' }]),
    host,
    policy: { deletePlugins: true, installPlugins: true, selfPluginName: 'self' },
  });
  assert.deepEqual(summary.removals.map((r) => [r.name, r.ok, r.reinstallTarget]), [['gone', true, 'gone@2.0.0']]);
  assert.equal(host.plugins.installed.has('gone'), false);
  assert.equal(host.plugins.installed.has('self'), true, '自身永不被跟随删除');
  assert.equal(host.plugins.installed.has('local-only'), true, '本机独有（祖先没有）不进删除计划');
  assert.deepEqual(summary.conflicts, []);
  assert.deepEqual(
    summary.skipped.map((s) => [s.name, s.reason]),
    [['alpha', 'still-in-remote'], ['self', 'self']],
  );
});

test('applySyncV2PluginRemovals: version-changed goes to conflicts and is never uninstalled', async () => {
  const host = hostWithPlugins([{ name: 'gone', version: '2.1.0' }]);
  const summary = await applySyncV2PluginRemovals({
    ancestorBytes: pluginsPayload([{ name: 'gone', version: '2.0.0' }]),
    remoteBytes: pluginsPayload([]),
    host,
    policy: { deletePlugins: true, installPlugins: true, selfPluginName: 'self' },
  });
  assert.equal(summary.removals.length, 0);
  assert.equal(host.plugins.installed.has('gone'), true);
  assert.deepEqual(summary.conflicts, [{ name: 'gone', ancestorVersion: '2.0.0', localVersion: '2.1.0' }]);
  assert.equal(summary.skipped.length, 0, 'version-changed 单独进 conflicts，不重复列 kept');
});

test('applySyncV2PluginRemovals: uninstall failure is reported per item and does not throw', async () => {
  const host = hostWithPlugins([{ name: 'gone', version: '2.0.0' }]);
  host.plugins.failUninstall = true;
  const summary = await applySyncV2PluginRemovals({
    ancestorBytes: pluginsPayload([{ name: 'gone', version: '2.0.0' }]),
    remoteBytes: pluginsPayload([]),
    host,
    policy: { deletePlugins: true, installPlugins: true, selfPluginName: 'self' },
  });
  assert.equal(summary.removals.length, 1);
  assert.equal(summary.removals[0]!.ok, false);
  assert.match(summary.removals[0]!.message ?? '', /desktop/);
  assert.ok(summary.warnings.some((w) => w.includes('gone')));
});

test('applySyncV2PluginRemovals: unreadable payload or installed list yields zero actions (never blind delete)', async () => {
  const host = hostWithPlugins([{ name: 'gone', version: '2.0.0' }]);
  const badBytes = await applySyncV2PluginRemovals({
    ancestorBytes: enc('{ not json'),
    remoteBytes: pluginsPayload([]),
    host,
    policy: { deletePlugins: true, installPlugins: true, selfPluginName: 'self' },
  });
  assert.deepEqual(badBytes, { removals: [], skipped: [], conflicts: [], warnings: [] });

  host.plugins.listInstalled = async () => { throw new Error('profile unreadable'); };
  const noList = await applySyncV2PluginRemovals({
    ancestorBytes: pluginsPayload([{ name: 'gone', version: '2.0.0' }]),
    remoteBytes: pluginsPayload([]),
    host,
    policy: { deletePlugins: true, installPlugins: true, selfPluginName: 'self' },
  });
  assert.deepEqual(noList, { removals: [], skipped: [], conflicts: [], warnings: [] });
  assert.equal(host.plugins.installed.has('gone'), true);
});
