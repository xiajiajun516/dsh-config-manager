/**
 * 离线 CLI 收集 pluginData（2026-12-07 用户裁定：取消「CLI 不收集 pluginData」）。
 *
 * 这三条只钉三件事：
 *  1. 区域表来自「已装插件自述 dsh.dataDirs」，复用 GUI 同一份扫描器（不手抄）；
 *  2. 归档名走 `encodeRootRef` 契约（`plugin-data/@$/<relPath>/<file>` vs `plugin-data/<relPath>/<file>`），两个根下同名 relPath 不会撞名；
 *  3. 白名单键形与备份一致（`pluginData:<relPath>`）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildSectionFlags, collectBackupEntries, finalizeBackupEntries, parseSectionsArg } from './backup-plan.ts';
import { extractSectionsMerged, readChecksumsTable } from './analyzer-integrity.ts';
import { zhMsg } from './messages.ts';
import { parseZip, zipToBuffer } from '../utils/zip.ts';
import { PluginDataAdapter } from '../adapters/plugin-data.ts';
import { makeContext, makeImportContext } from '../adapters/test-helpers.ts';
import { DshFileSystemFacade } from '../index.ts';
import type { FilesSection } from '../schema/types.ts';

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
      'plugin-data/.demo/data/a.json',
      'plugin-data/.demo/secret/b.json',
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
    assert.deepEqual(out.entries.map((e) => e.name), ['plugin-data/.demo/data/a.json']);
  } finally {
    await rm(home, { recursive: true, force: true });
    await rm(osHome, { recursive: true, force: true });
  }
});

test('跨端闭环：离线 CLI 导出含 dsh-tavern 声明的 ZIP 可直接经宿主端 analyze + applyItem 恢复', async () => {
  const srcHome = await mkdtemp(join(tmpdir(), 'dcm-pd-e2e-src-'));
  const srcOsHome = await mkdtemp(join(tmpdir(), 'dcm-pd-e2e-src-os-'));
  const dstHome = await mkdtemp(join(tmpdir(), 'dcm-pd-e2e-dst-'));
  const dstOsHome = await mkdtemp(join(tmpdir(), 'dcm-pd-e2e-dst-os-'));
  const installPlugin = async (homeDir: string): Promise<void> => {
    const profileDir = join(homeDir, 'profiles', 'web');
    const tavernPkgDir = join(profileDir, 'node_modules', 'dsh-tavern');
    const demoPkgDir = join(profileDir, 'node_modules', 'demo-plugin');
    await mkdir(tavernPkgDir, { recursive: true });
    await mkdir(demoPkgDir, { recursive: true });
    await writeFile(join(profileDir, 'package.json'), JSON.stringify({
      dependencies: { 'dsh-tavern': '1.0.0', 'demo-plugin': '1.0.0' },
    }));
    await writeFile(join(tavernPkgDir, 'package.json'), JSON.stringify({
      name: 'dsh-tavern',
      version: '1.0.0',
      dsh: {
        dataDirsVersion: 2,
        dataDirs: [{
          id: 'tavern-profile-data',
          root: 'dshHome',
          path: 'profile-data/tavern',
          role: 'config',
          exclude: ['*.tmp*'],
          children: [{ id: 'tavern-cache', path: 'cache', role: 'cache' }],
        }],
      },
    }));
    await writeFile(join(demoPkgDir, 'package.json'), JSON.stringify({
      name: 'demo-plugin',
      version: '1.0.0',
      dsh: {
        dataDirs: [{ path: '.demo/data', role: 'config' }],
      },
    }));
  };

  try {
    await installPlugin(srcHome);
    await installPlugin(dstHome);
    await mkdir(join(srcHome, 'profile-data', 'tavern', 'data'), { recursive: true });
    await mkdir(join(srcHome, 'profile-data', 'tavern', 'cache'), { recursive: true });
    await mkdir(join(srcOsHome, '.demo', 'data'), { recursive: true });
    await writeFile(join(srcHome, 'profile-data', 'tavern', 'data', 'card.json'), '{"name":"Alice"}');
    await writeFile(join(srcHome, 'profile-data', 'tavern', 'cache', 'thumb.bin'), 'cache-bytes');
    await writeFile(join(srcHome, 'profile-data', 'tavern', 'state.tmp-1'), 'tmp-bytes');
    await writeFile(join(srcOsHome, '.demo', 'data', 'a.json'), '{"a":1}');

    const col = await collectBackupEntries(srcHome, ['pluginData'], { profile: 'web', osHomeDir: srcOsHome });
    assert.ok(col.areas.length >= 2, '离线收集必须产出 manifest.areas[]');
    const finalized = finalizeBackupEntries({
      entries: col.entries,
      sourceHome: srcHome,
      exporterVersion: '0.19.1',
      dshVersion: 'cli-offline',
      platform: process.platform as 'win32' | 'darwin' | 'linux',
      arch: process.arch,
      sections: buildSectionFlags(col.included),
      containsSecrets: col.secretsHandled,
      encrypted: false,
      encryption: null,
      areas: col.areas,
    });
    const zipBuf = zipToBuffer(finalized.entries);
    const archive = parseZip(zipBuf);
    const checksums = readChecksumsTable(archive);
    const extracted = await extractSectionsMerged({
      archive,
      manifest: finalized.manifest,
      checksums,
      externalDir: null,
      externalizable: new Set(),
      msg: zhMsg,
    });

    const pluginDataSection = extracted.sections.get('pluginData') as FilesSection;
    assert.ok(pluginDataSection !== undefined, '宿主提取必须读出 pluginData 分区');
    assert.deepEqual(
      pluginDataSection.files.map((f) => f.relativePath).sort(),
      ['.demo/data/a.json', '@$/profile-data/tavern/data/card.json'],
    );

    const dstFs = new DshFileSystemFacade(dstHome);
    const dstHost = {
      ...makeContext(process.platform, dstHome, 'web'),
      homeDir: dstHome,
      osHomeDir: dstOsHome,
      profile: 'web',
      fs: dstFs,
      homeFs: new DshFileSystemFacade(dstOsHome),
    };
    const importCtx = makeImportContext(dstHost, extracted.sections, {
      manifest: finalized.manifest,
    });
    const adapter = new PluginDataAdapter('pluginData');
    const planItems = await adapter.analyzeImport(pluginDataSection, importCtx);
    assert.equal(planItems.filter((i) => i.kind === 'Error').length, 0, `不得有拒绝项：${JSON.stringify(planItems)}`);
    assert.deepEqual(planItems.map((i) => i.kind), ['Create', 'Create']);

    for (const item of planItems) {
      const res = await adapter.applyItem(item, importCtx);
      assert.equal(res.ok, true, `applyItem 必须成功：${JSON.stringify(res)}`);
    }

    assert.equal(await readFile(join(dstHome, 'profile-data', 'tavern', 'data', 'card.json'), 'utf8'), '{"name":"Alice"}');
    assert.equal(await readFile(join(dstOsHome, '.demo', 'data', 'a.json'), 'utf8'), '{"a":1}');
    await assert.rejects(() => stat(join(dstHome, 'profile-data', 'tavern', 'cache', 'thumb.bin')));
    await assert.rejects(() => stat(join(dstHome, 'profile-data', 'tavern', 'state.tmp-1')));
  } finally {
    await rm(srcHome, { recursive: true, force: true });
    await rm(srcOsHome, { recursive: true, force: true });
    await rm(dstHome, { recursive: true, force: true });
    await rm(dstOsHome, { recursive: true, force: true });
  }
});

test('离线 CLI 与宿主端对 pluginData 符号链接 / Junction 统一跳过并告警，且单文件区域一致收录', async () => {
  const srcHome = await mkdtemp(join(tmpdir(), 'dcm-pd-link-src-'));
  const extTarget = await mkdtemp(join(tmpdir(), 'dcm-pd-link-ext-'));
  const linkType: 'junction' | 'dir' = process.platform === 'win32' ? 'junction' : 'dir';
  try {
    const profileDir = join(srcHome, 'profiles', 'web');
    const pkgDir = join(profileDir, 'node_modules', 'dsh-tavern');
    await mkdir(pkgDir, { recursive: true });
    await writeFile(join(profileDir, 'package.json'), JSON.stringify({ dependencies: { 'dsh-tavern': '1.0.0' } }));
    await writeFile(join(pkgDir, 'package.json'), JSON.stringify({
      name: 'dsh-tavern',
      dsh: {
        dataDirsVersion: 3,
        dataDirs: [
          { id: 'ancestor-linked', root: 'dshHome', path: 'profile-data/tavern-anc/data', role: 'config' },
          { id: 'root-linked', root: 'dshHome', path: 'profile-data/tavern-root', role: 'config' },
          { id: 'inner-linked', root: 'dshHome', path: 'profile-data/tavern-normal/data', role: 'config' },
          { id: 'single-file', root: 'dshHome', path: 'profile-data/tavern-single/board.json', role: 'config' },
        ],
      },
    }));

    // 外部真实目录（被 junction/symlink 指向）
    await mkdir(join(extTarget, 'data'), { recursive: true });
    await writeFile(join(extTarget, 'data', 'escaped.json'), '{"escaped":true}');
    await writeFile(join(extTarget, 'root-escaped.json'), '{"escaped":true}');

    // 1) 祖先目录是 junction/symlink
    await mkdir(join(srcHome, 'profile-data'), { recursive: true });
    await symlink(extTarget, join(srcHome, 'profile-data', 'tavern-anc'), linkType);

    // 2) 区域根自身是 junction/symlink
    await symlink(extTarget, join(srcHome, 'profile-data', 'tavern-root'), linkType);

    // 3) 正常区域内的子目录是 junction/symlink + 正常文件 + 单文件区域
    await mkdir(join(srcHome, 'profile-data', 'tavern-normal', 'data'), { recursive: true });
    await writeFile(join(srcHome, 'profile-data', 'tavern-normal', 'data', 'local.json'), '{"ok":true}');
    await symlink(extTarget, join(srcHome, 'profile-data', 'tavern-normal', 'data', 'linked-sub'), linkType);

    await mkdir(join(srcHome, 'profile-data', 'tavern-single'), { recursive: true });
    await writeFile(join(srcHome, 'profile-data', 'tavern-single', 'board.json'), '{"board":1}');

    // 离线 CLI 收集
    const col = await collectBackupEntries(srcHome, ['pluginData'], { profile: 'web', osHomeDir: srcHome });
    const offlineNames = col.entries.map((e) => e.name).sort();
    assert.deepEqual(offlineNames, [
      'plugin-data/@$/profile-data/tavern-normal/data/local.json',
      'plugin-data/@$/profile-data/tavern-single/board.json',
    ]);
    assert.ok(
      col.warnings.some((w) => w.includes('tavern-anc/data')),
      `离线 warnings 应提示祖先链接被跳过：${JSON.stringify(col.warnings)}`,
    );
    assert.ok(
      col.warnings.some((w) => w.includes('tavern-root')),
      `离线 warnings 应提示区域根链接被跳过：${JSON.stringify(col.warnings)}`,
    );
    assert.ok(
      col.warnings.some((w) => w.includes('linked-sub')),
      `离线 warnings 应提示内部链接被跳过：${JSON.stringify(col.warnings)}`,
    );

    // 宿主端导出对比
    const hostCtx = {
      ...makeContext(process.platform, srcHome, 'web'),
      homeDir: srcHome,
      osHomeDir: srcHome,
      profile: 'web',
      fs: new DshFileSystemFacade(srcHome),
      homeFs: new DshFileSystemFacade(srcHome),
    };
    const adapter = new PluginDataAdapter('pluginData');
    const hostExported = await adapter.export(hostCtx, { includeSecrets: false });
    const hostFiles = (hostExported.data as FilesSection).files.map((f) => f.relativePath).sort();
    assert.deepEqual(hostFiles, [
      '@$/profile-data/tavern-normal/data/local.json',
      '@$/profile-data/tavern-single/board.json',
    ]);
    const hostWarnings = hostExported.warnings ?? [];
    assert.ok(
      hostWarnings.length >= 3,
      `宿主端导出 warnings 应提示跳过的链接：${JSON.stringify(hostWarnings)}`,
    );
  } finally {
    await rm(srcHome, { recursive: true, force: true });
    await rm(extTarget, { recursive: true, force: true });
  }
});
