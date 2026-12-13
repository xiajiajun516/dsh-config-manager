/**
 * `P1-3b`：包内 `areas[]` 的端到端证明（真导出 → 读回 ZIP 的 `manifest.json`）。
 *
 * 只有 adapter 单测证明不了「导出的包里真有这段」；这里走一遍真 `Exporter`，再把 ZIP 里的
 * `manifest.json` 读回来断言字段。同时钉住反向：没有任何分区报区域清单时，**不产出这个字段**
 * （旧包字节不变）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Exporter } from '../../src/core/exporter.ts';
import { createAdapters } from '../../src/adapters/index.ts';
import { makeContext } from '../../src/adapters/test-helpers.ts';
import { openZipFile } from '../../src/utils/zip.ts';
import { MANIFEST_FILE } from '../../src/schema/manifest.ts';
import type { Manifest } from '../../src/schema/types.ts';

const HOME = 'C:\\Users\\alice';
const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8');

test('P1-3b：带 pluginData 的导出包里 manifest.areas[] 存在且与声明一致', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-areas-'));
  try {
    const ctx = makeContext('win32', HOME);
    ctx.osHomeDir = HOME;
    ctx.homeFs = ctx.fs;
    // 一条自述声明：`dsh.dataDirs = [{ path: '.area/data' }]`
    await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-area': '^1.0.0' } })));
    await ctx.fs.writeFile(
      'profiles/web/node_modules/dsh-area/package.json',
      bytes(JSON.stringify({
        name: 'dsh-area',
        dsh: { dataDirs: [{ path: '.area/data', role: 'config', id: 'data' }] },
      })),
    );
    await ctx.fs.writeFile('.area/data/a.json', bytes('{"a":1}'));

    const exporter = new Exporter({
      ctx,
      adapters: createAdapters({ namespaces: [] }),
      exporterVersion: '0.0.0-test',
      now: () => new Date('2026-12-05T00:00:00.000Z'),
    });
    const zipPath = path.join(tmp, 'area.zip');
    await exporter.export({ includeSecrets: false, only: ['pluginData'], outPath: zipPath });

    const zip = openZipFile(zipPath);
    const manifest = zip.readEntryJson(MANIFEST_FILE) as Manifest;
    const areas = manifest.areas;
    assert.ok(Array.isArray(areas), `manifest.areas 必须存在，实际：${JSON.stringify(manifest)}`);
    const area = areas.find((a) => a.pkg === 'dsh-area');
    assert.ok(area, `必须列出 dsh-area 的区域，实际：${JSON.stringify(areas)}`);
    assert.equal(area.section, 'pluginData');
    assert.equal(area.areaId, 'data');
    assert.equal(area.root, 'osHome');
    assert.equal(area.relPath, '.area/data');
    assert.equal(area.identity, 'id:dsh-area/data', '身份必须随包走');
    // 只有身份与位置，不含内容
    assert.equal('data' in area, false);
    // 未导出任何文件的内置来源（wallpaper-engine / mnemon 等）不得混入 manifest.areas[]
    assert.deepEqual(
      areas.map((a) => `${a.section}:${a.pkg}/${a.areaId}`),
      ['pluginData:dsh-area/data'],
      'manifest.areas[] 只应包含本轮实际导出的区域，不得混入未导出/未勾选的内置来源',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P1-3b：按 selectedUnits 只导出单个插件时，manifest.areas[] 不含未勾选插件且不跨分区重复', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-areas-sel-'));
  try {
    const ctx = makeContext('win32', HOME);
    ctx.osHomeDir = HOME;
    ctx.homeFs = ctx.fs;
    await ctx.fs.writeFile(
      'profiles/web/package.json',
      bytes(JSON.stringify({ dependencies: { 'dsh-a': '^1.0.0', 'dsh-b': '^1.0.0' } })),
    );
    await ctx.fs.writeFile(
      'profiles/web/node_modules/dsh-a/package.json',
      bytes(JSON.stringify({
        name: 'dsh-a',
        dsh: {
          dataDirs: [
            { path: '.dsh-a/cfg', role: 'config', id: 'cfg' },
            { path: '.dsh-a/media', role: 'assets', id: 'media' },
          ],
        },
      })),
    );
    await ctx.fs.writeFile(
      'profiles/web/node_modules/dsh-b/package.json',
      bytes(JSON.stringify({
        name: 'dsh-b',
        dsh: { dataDirs: [{ path: '.dsh-b/cfg', role: 'config', id: 'cfg' }] },
      })),
    );
    await ctx.fs.writeFile('.dsh-a/cfg/a.json', bytes('{}'));
    await ctx.fs.writeFile('.dsh-a/media/a.bin', bytes('BIN'));
    await ctx.fs.writeFile('.dsh-b/cfg/b.json', bytes('{}'));
    // 同时给内置来源 wallpaper-engine 放文件，验证未勾选时绝不进 manifest.areas[]
    await ctx.fs.writeFile('.dsh-wallpaper-engine/config.json', bytes('{}'));

    const adapters = createAdapters({ namespaces: [] });
    const dataAdapter = adapters.find((a) => a.id === 'pluginData')!;
    const assetAdapter = adapters.find((a) => a.id === 'pluginAssets')!;
    // `preview` 在适配器接口上是可选方法（「能不能只读预览」是能力，不是义务）。
    // pluginData / pluginAssets 两个适配器在 `createAdapters()` 里都是完整实现，缺失只可能是
    // 注册表被改坏 —— 所以用运行时断言把它收窄成必选，而不是用 `!` 把这一层保护抹掉。
    // 必须 `bind(adapter)`：`preview` 内部用 `this.scope`（AsyncLocalStorage）登记本次收集的
    // 区域表，裸取出方法会让 `this` 变 undefined（实测 TypeError）。
    const dataPreviewFn = dataAdapter.preview?.bind(dataAdapter);
    const assetPreviewFn = assetAdapter.preview?.bind(assetAdapter);
    if (dataPreviewFn === undefined) assert.fail('pluginData 适配器未实现 preview');
    if (assetPreviewFn === undefined) assert.fail('pluginAssets 适配器未实现 preview');
    // 不再传 `defaultSelection`：那是 `selection-model.ts` 的函数名，不是 `ExportOptions` 的字段。
    // 旧写法多塞的未知键运行时被忽略（`ExportOptions` 只认 includeSecrets / only / includeItems /
    // sessions / compressSessions），删掉不改变任何行为。
    const dataPreview = await dataPreviewFn(ctx, { includeSecrets: false });
    const assetPreview = await assetPreviewFn(ctx, { includeSecrets: false });
    const dshADataIds = dataAdapter.listUnits!(dataPreview.section)
      .filter((u) => u.id.includes('dsh-a'))
      .map((u) => u.id);
    const dshAAssetIds = assetAdapter.listUnits!(assetPreview.section)
      .filter((u) => u.id.includes('dsh-a'))
      .map((u) => u.id);
    assert.equal(dshADataIds.length, 1);
    assert.equal(dshAAssetIds.length, 1);

    const exporter = new Exporter({
      ctx,
      adapters,
      exporterVersion: '0.0.0-test',
      now: () => new Date('2026-12-05T00:00:00.000Z'),
    });
    const zipPath = path.join(tmp, 'selected.zip');
    await exporter.export({
      includeSecrets: false,
      only: ['pluginData', 'pluginAssets'],
      includeItems: {
        pluginData: dshADataIds,
        pluginAssets: dshAAssetIds,
      },
      outPath: zipPath,
    });

    const manifest = openZipFile(zipPath).readEntryJson(MANIFEST_FILE) as Manifest;
    assert.deepEqual(
      (manifest.areas ?? []).map((a) => `${a.section}:${a.pkg}/${a.areaId}`),
      ['pluginData:dsh-a/cfg', 'pluginAssets:dsh-a/media'],
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P1-3b：没有任何分区报区域清单 ⇒ manifest 里不出现 areas 字段（旧包字节不变）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-areas-old-'));
  try {
    const ctx = makeContext('win32', HOME);
    ctx.osHomeDir = HOME;
    ctx.homeFs = ctx.fs;
    await ctx.fs.writeFile('skills/alpha/SKILL.md', bytes('# a'));
    const exporter = new Exporter({
      ctx,
      adapters: createAdapters({ namespaces: [] }),
      exporterVersion: '0.0.0-test',
      now: () => new Date('2026-12-05T00:00:00.000Z'),
    });
    const zipPath = path.join(tmp, 'old.zip');
    await exporter.export({ includeSecrets: false, only: ['skills'], outPath: zipPath });
    const manifest = openZipFile(zipPath).readEntryJson(MANIFEST_FILE) as Manifest;
    assert.equal('areas' in manifest, false, '空清单不得写字段（否则旧包字节会变）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
