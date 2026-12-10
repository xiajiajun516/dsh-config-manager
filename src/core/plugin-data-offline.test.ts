/**
 * 离线 CLI 收集 pluginData（2026-12-07 用户裁定：取消「CLI 不收集 pluginData」）。
 *
 * 这三条只钉三件事：
 *  1. 区域表来自「已装插件自述 dsh.dataDirs」，复用 GUI 同一份扫描器（不手抄）；
 *  2. 归档名带 root 段（`plugin-data/<root>/<relPath>/<file>`），两个根下同名 relPath 不会撞名；
 *  3. 白名单键形与备份一致（`pluginData:<relPath>`）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { collectBackupEntries, parseSectionsArg } from './backup-plan.ts';

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'dcm-pd-home-'));
  await mkdir(join(home, 'profiles', 'web', 'node_modules', 'demo-plugin'), { recursive: true });
  await writeFile(
    join(home, 'profiles', 'web', 'package.json'),
    JSON.stringify({ dependencies: { 'demo-plugin': '1.0.0' } }),
  );
  await writeFile(
    join(home, 'profiles', 'web', 'node_modules', 'demo-plugin', 'package.json'),
    JSON.stringify({
      name: 'demo-plugin',
      dsh: {
        dataDirs: [
          { path: '.demo/data', role: 'config' },
          { path: '.demo/secret', role: 'config' },
        ],
      },
    }),
  );
  return home;
}

async function makeOsHome(): Promise<string> {
  const osHome = await mkdtemp(join(tmpdir(), 'dcm-pd-os-'));
  await mkdir(join(osHome, '.demo', 'data'), { recursive: true });
  await mkdir(join(osHome, '.demo', 'secret'), { recursive: true });
  await writeFile(join(osHome, '.demo', 'data', 'a.json'), '{"a":1}');
  await writeFile(join(osHome, '.demo', 'secret', 'b.json'), '{"b":2}');
  return osHome;
}

test('pluginData：--sections pluginData 现在被接受（不再归「离线不支持」）', () => {
  const parsed = parseSectionsArg('pluginData');
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.deepEqual(parsed.sections, ['pluginData']);
});

test('pluginData：按已装插件自述声明收录，归档名带 root 段', async () => {
  const home = await makeHome();
  const osHome = await makeOsHome();
  try {
    const out = await collectBackupEntries(home, ['pluginData'], { profile: 'web', osHomeDir: osHome });
    assert.deepEqual(out.entries.map((e) => e.name).sort(), [
      'plugin-data/osHome/.demo/data/a.json',
      'plugin-data/osHome/.demo/secret/b.json',
    ]);
    assert.ok(out.included.includes('pluginData'), 'pluginData 必须进 manifest.sections');
  } finally {
    await rm(home, { recursive: true, force: true });
    await rm(osHome, { recursive: true, force: true });
  }
});

test('pluginData：includeItems 按 pluginData:<relPath> 收窄，键形与备份一致', async () => {
  const home = await makeHome();
  const osHome = await makeOsHome();
  try {
    const out = await collectBackupEntries(home, ['pluginData'], {
      profile: 'web',
      osHomeDir: osHome,
      includeItems: ['pluginData:.demo/data'],
    });
    assert.deepEqual(out.entries.map((e) => e.name), ['plugin-data/osHome/.demo/data/a.json']);
  } finally {
    await rm(home, { recursive: true, force: true });
    await rm(osHome, { recursive: true, force: true });
  }
});
