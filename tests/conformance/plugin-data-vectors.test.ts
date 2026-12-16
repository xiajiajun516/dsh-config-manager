/**
 * dataDirs v3 黄金测试向量与往返一致性（`docs/plans/2026-12-05-data-dirs-v3-migration/data-dirs-v3-migration-plan.md` §8.9）。
 *
 * 与 `tests/conformance/roundtrip.test.ts` 同口径：
 *  - 全部基线包由本仓库真实 `Exporter` + `PluginDataAdapter` / `SkillsAdapter` 生成；
 *  - 跨平台只比确定性条目集合、`checksums` 摘要、`manifest.areas[]`、`report.diagnostics` 与导入计划，不比 `mtime`。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Exporter } from '../../src/core/exporter.ts';
import { Importer } from '../../src/core/importer.ts';
import { createAdapters } from '../../src/adapters/index.ts';
import { PluginDataAdapter, judgeBundleAreas } from '../../src/adapters/plugin-data.ts';
import { buildIdentityTable, type PluginDataSource } from '../../src/core/plugin-data-registry.ts';
import { makeContext, MemSnapshotStore, sha256Hex, type MockHostContext } from '../../src/adapters/test-helpers.ts';
import { CHECKSUMS_FILE, MANIFEST_FILE, parseManifest } from '../../src/schema/manifest.ts';
import { parseZip } from '../../src/utils/zip.ts';
import { rebuildBundle, listEntries, readEntryText } from './corpus.ts';

const FIXED_NOW = () => new Date('2026-12-05T00:00:00.000Z');

async function withTmpDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dcm-vec-'));
  try {
    return await fn(dir);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

function makeHomeCtx(platform: string, osHome: string): MockHostContext {
  const ctx = makeContext(platform, osHome, 'web');
  ctx.osHomeDir = osHome;
  ctx.homeFs = ctx.fs;
  return ctx;
}

async function seedDeclaredPkg(
  ctx: MockHostContext,
  pkgName: string,
  dataDirs: readonly Record<string, unknown>[],
  deps: Record<string, string> = { [pkgName]: '1.0.0' },
): Promise<void> {
  await ctx.fs.writeFile('profiles/web/package.json', Buffer.from(JSON.stringify({ dependencies: deps })));
  await ctx.fs.writeFile(
    `profiles/web/node_modules/${pkgName}/package.json`,
    Buffer.from(JSON.stringify({ name: pkgName, dsh: { dataDirs } })),
  );
}

test('VEC-01：固定声明与文件树连续两次导出产出完全一致的条目集、checksums 摘要与 manifest.areas[]', async () => {
  await withTmpDir(async (tmp) => {
    const buildAndExport = async (homeDir: string, outZip: string) => {
      const ctx = makeHomeCtx('linux', homeDir);
      await seedDeclaredPkg(ctx, 'vec-alpha', [{ path: '.vec-alpha', id: 'main', role: 'config' }]);
      await ctx.fs.writeFile('.vec-alpha/settings.json', Buffer.from('{"theme":"dark"}\n', 'utf8'));
      await ctx.fs.writeFile('.vec-alpha/notes/info.txt', Buffer.from('hello-vector\n', 'utf8'));
      const exporter = new Exporter({
        ctx,
        adapters: [
          new PluginDataAdapter('pluginData', { sources: [], env: {} }),
          new PluginDataAdapter('pluginAssets', { sources: [], env: {} }),
        ],
        now: FIXED_NOW,
        exporterVersion: '0.14.0-vec',
      });
      return exporter.export({ includeSecrets: false, only: ['pluginData'], outPath: outZip });
    };

    const z1 = path.join(tmp, 'vec1.zip');
    const z2 = path.join(tmp, 'vec2.zip');
    await buildAndExport('/home/alice', z1);
    await buildAndExport('/home/bob', z2);

    assert.deepEqual(await listEntries(z1), await listEntries(z2), '条目列表必须跨 home 逐项一致');
    const m1 = parseManifest(await readEntryText(z1, MANIFEST_FILE));
    const m2 = parseManifest(await readEntryText(z2, MANIFEST_FILE));
    assert.deepEqual(m1.areas, m2.areas, 'manifest.areas[] 必须逐字段稳定');
    assert.equal(m1.areas?.length, 1);
    assert.deepEqual(m1.areas?.[0], {
      section: 'pluginData',
      pkg: 'vec-alpha',
      areaId: 'main',
      root: 'osHome',
      relPath: '.vec-alpha',
      identity: m1.areas?.[0]?.identity,
    });
    assert.ok(typeof m1.areas?.[0]?.identity === 'string' && m1.areas[0].identity.length > 0);

    const c1 = JSON.parse(await readEntryText(z1, CHECKSUMS_FILE)) as Record<string, string>;
    const c2 = JSON.parse(await readEntryText(z2, CHECKSUMS_FILE)) as Record<string, string>;
    assert.deepEqual(c1, c2, 'checksums 必须逐条一致');
    assert.equal(c1['plugin-data/.vec-alpha/settings.json'], sha256Hex(Buffer.from('{"theme":"dark"}\n', 'utf8')));
    assert.equal(c1['plugin-data/.vec-alpha/notes/info.txt'], sha256Hex(Buffer.from('hello-vector\n', 'utf8')));
  });
});

test('VEC-02（AC-D1 / AC-O1）：跨分区父子扣除黄金向量 —— 子区文件只在 plugin-assets/ 出现一次，cache 不进包', async () => {
  await withTmpDir(async (tmp) => {
    const ctx = makeHomeCtx('win32', 'C:\\Users\\alice');
    await seedDeclaredPkg(ctx, 'pkg-a', [
      {
        path: '.pkg-a',
        id: 'main',
        role: 'config',
        children: [
          { path: 'media/assets', role: 'assets' },
          { path: 'cache', role: 'cache' },
        ],
      },
    ]);
    await ctx.fs.writeFile('.pkg-a/config.json', Buffer.from('{"ok":true}', 'utf8'));
    await ctx.fs.writeFile('.pkg-a/media/assets/x.txt', Buffer.from('asset-payload', 'utf8'));
    await ctx.fs.writeFile('.pkg-a/cache/thumb.bin', Buffer.from('drop-me', 'utf8'));

    const zip = path.join(tmp, 'dedup.zip');
    await new Exporter({
      ctx,
      adapters: [
        new PluginDataAdapter('pluginData', { sources: [], env: {} }),
        new PluginDataAdapter('pluginAssets', { sources: [], env: {} }),
      ],
      now: FIXED_NOW,
    }).export({ includeSecrets: false, only: ['pluginData', 'pluginAssets'], outPath: zip });

    const names = await listEntries(zip);
    const dataFiles = names.filter((n) => n.startsWith('plugin-data/'));
    const assetFiles = names.filter((n) => n.startsWith('plugin-assets/'));
    assert.deepEqual(dataFiles, ['plugin-data/.pkg-a/config.json']);
    assert.deepEqual(assetFiles, ['plugin-assets/.pkg-a/media/assets/x.txt']);
    assert.equal(names.some((n) => n.includes('cache')), false, 'cache 子树绝不进包');
  });
});

test('VEC-03（AC-O2 / AC-OB3 / P0-3）：内置覆盖声明产出完整 shadowedBy 诊断，非父子重叠产出 overlap.conflict 并安全跳过', async () => {
  await withTmpDir(async (tmp) => {
    const ctx = makeHomeCtx('linux', '/home/alice');
    await seedDeclaredPkg(ctx, 'dsh-shadow', [{ path: '.mnemon/data', role: 'config' }]);
    await ctx.fs.writeFile('.mnemon/data/db.txt', Buffer.from('data', 'utf8'));
    await ctx.fs.writeFile('.shared/item.json', Buffer.from('1', 'utf8'));

    const builtinMnemon: PluginDataSource = {
      id: 'builtin-mnemon',
      packages: ['mnemon'],
      evidence: 'documented',
      areas: [{ root: 'osHome', relPath: '.mnemon', role: 'config' }],
    };
    const sharedA: PluginDataSource = {
      id: 'shared-primary',
      packages: ['shared-a'],
      evidence: 'documented',
      areas: [{ root: 'osHome', relPath: '.shared', role: 'config' }],
    };
    const sharedB: PluginDataSource = {
      id: 'shared-secondary',
      packages: ['shared-b'],
      evidence: 'fixture',
      areas: [{ root: 'osHome', relPath: '.shared', role: 'config' }],
    };

    const zip = path.join(tmp, 'converge.zip');
    const out = await new Exporter({
      ctx,
      adapters: [new PluginDataAdapter('pluginData', { sources: [builtinMnemon, sharedA, sharedB], env: {} })],
      now: FIXED_NOW,
    }).export({ includeSecrets: false, only: ['pluginData'], outPath: zip });

    const shadowDiag = (out.report.diagnostics ?? []).find((d) => d.code === 'overlap.shadowed');
    assert.equal(shadowDiag?.detail?.['plugin'], 'dsh-shadow');
    assert.equal(shadowDiag?.detail?.['shadowedBySource'], 'builtin-mnemon');
    assert.equal(shadowDiag?.detail?.['shadowedByRoot'], 'osHome');
    assert.equal(shadowDiag?.detail?.['shadowedByPath'], '.mnemon');

    const conflictDiags = (out.report.diagnostics ?? []).filter((d) => d.code === 'overlap.conflict');
    assert.equal(conflictDiags.length, 2, '非父子重叠双方均须产出 overlap.conflict 诊断');
    assert.deepEqual(
      (await listEntries(zip)).filter((n) => n.endsWith('.shared/item.json')),
      [],
      '冲突区域安全跳过，不静默选边收集',
    );
  });
});

test('VEC-04（AC-I1）：stableIdentity 开启下 resolve 改路径后 manifest.areas[].identity 保持不变', async () => {
  await withTmpDir(async (tmp) => {
    const run = async (resolvedDir: string, zipName: string) => {
      const ctx = makeHomeCtx('linux', '/home/alice');
      await seedDeclaredPkg(ctx, 'vec-reloc', [{
        path: '.vec-default',
        id: 'store',
        resolve: { from: '~/.vec-cfg.json', key: 'dataDir' },
      }]);
      await ctx.fs.writeFile('.vec-cfg.json', Buffer.from(JSON.stringify({ dataDir: `/home/alice/${resolvedDir}` })));
      await ctx.fs.writeFile(`${resolvedDir}/state.json`, Buffer.from('{"v":1}', 'utf8'));
      const zip = path.join(tmp, zipName);
      await new Exporter({
        ctx,
        adapters: [new PluginDataAdapter('pluginData', { sources: [], env: {}, stableIdentity: true })],
        now: FIXED_NOW,
      }).export({ includeSecrets: false, only: ['pluginData'], outPath: zip });
      return parseManifest(await readEntryText(zip, MANIFEST_FILE));
    };

    const mA = await run('.vec-a', 'reloc-a.zip');
    const mB = await run('.vec-b', 'reloc-b.zip');
    assert.equal(mA.areas?.[0]?.relPath, '.vec-a');
    assert.equal(mB.areas?.[0]?.relPath, '.vec-b');
    assert.equal(mA.areas?.[0]?.identity, mB.areas?.[0]?.identity, '路径搬家后稳定身份不得变化');
  });
});

test('VEC-05（AC-X1 / P1-3）：无 areas[] 老包兼容导入，新包按本机声明精确产出 unknown-package 与 declaration-changed', async () => {
  await withTmpDir(async (tmp) => {
    const src = makeHomeCtx('linux', '/home/src');
    await seedDeclaredPkg(src, 'vec-compat', [{ path: '.vec-compat', id: 'main', role: 'config' }]);
    await src.fs.writeFile('.vec-compat/a.json', Buffer.from('{"a":1}', 'utf8'));

    const modernZip = path.join(tmp, 'modern.zip');
    await new Exporter({
      ctx: src,
      adapters: [new PluginDataAdapter('pluginData', { sources: [], env: {} })],
      now: FIXED_NOW,
    }).export({ includeSecrets: false, only: ['pluginData'], outPath: modernZip });
    const modernManifest = parseManifest(await readEntryText(modernZip, MANIFEST_FILE));
    assert.equal(modernManifest.areas?.length, 1);

    // ① 剥掉 areas 模拟老包：parseManifest 通过、judgeBundleAreas 记 legacy、同插件目标机照常导入
    const legacyZip = path.join(tmp, 'legacy.zip');
    await rebuildBundle(modernZip, legacyZip, {
      manifest: (m) => { delete (m as { areas?: unknown }).areas; },
    });
    const legacyManifest = parseManifest(await readEntryText(legacyZip, MANIFEST_FILE));
    assert.equal(judgeBundleAreas(legacyManifest.areas, buildIdentityTable([]), 'pluginData').legacy, true);

    const dstInstalled = makeHomeCtx('linux', '/home/dst');
    await seedDeclaredPkg(dstInstalled, 'vec-compat', [{ path: '.vec-compat', id: 'main', role: 'config' }]);
    const importer = new Importer({
      ctx: dstInstalled,
      adapters: [new PluginDataAdapter('pluginData', { sources: [], env: {} })],
      snapshotStore: new MemSnapshotStore(),
    });
    const plan = await importer.createImportPlan(legacyZip, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    const exec = await importer.executeImportPlan(legacyZip, plan, { confirm: true });
    assert.equal(exec.ok, true);
    assert.equal((await dstInstalled.fs.readFile('.vec-compat/a.json')).toString(), '{"a":1}');

    // ② 本机未装 ⇒ unknown-package；无稳定 id 的同包不同身份 ⇒ declaration-changed；带稳定 id 改路径 ⇒ matched
    const unknownCheck = judgeBundleAreas(modernManifest.areas, buildIdentityTable([]), 'pluginData');
    assert.equal(unknownCheck.anomalies[0]?.verdict, 'unknown-package');

    const changedNoIdSrc: PluginDataSource = {
      id: 'declared:vec-compat',
      packages: ['vec-compat'],
      evidence: 'documented',
      areas: [{ root: 'osHome', relPath: '.vec-compat-v2', role: 'config' }],
    };
    const changedCheck = judgeBundleAreas(modernManifest.areas, buildIdentityTable([changedNoIdSrc]), 'pluginData');
    assert.equal(changedCheck.anomalies[0]?.verdict, 'declaration-changed');

    const movedWithSameId: PluginDataSource = {
      id: 'declared:vec-compat',
      packages: ['vec-compat'],
      evidence: 'documented',
      areas: [{ root: 'osHome', relPath: '.vec-compat-v2', areaId: 'main', role: 'config' }],
    };
    const matchedMoved = judgeBundleAreas(modernManifest.areas, buildIdentityTable([movedWithSameId]), 'pluginData');
    assert.equal(matchedMoved.matched.length, 1);
    assert.equal(matchedMoved.anomalies.length, 0);
  });
});

test('VEC-06（AC-PF3 / F3-09）：NFD 归档保留原 checksums 键，对 NFC 本机同内容文件导入判 Skip 零重复落盘', async () => {
  await withTmpDir(async (tmp) => {
    const nfd = 'cafe\u0301/SKILL.md';
    const nfc = 'caf\u00e9/SKILL.md';
    const content = Buffer.from('# same skill\n', 'utf8');

    const mac = makeHomeCtx('darwin', '/Users/alice');
    await mac.fs.writeFile(`skills/${nfd}`, content);
    const skillsAdapter = createAdapters().find((a) => a.id === 'skills')!;
    const zip = path.join(tmp, 'mac-nfd.zip');
    await new Exporter({ ctx: mac, adapters: [skillsAdapter], now: FIXED_NOW }).export({
      includeSecrets: false,
      only: ['skills'],
      outPath: zip,
    });

    const checksums = JSON.parse(await readEntryText(zip, CHECKSUMS_FILE)) as Record<string, string>;
    assert.equal(checksums[`custom/skills/${nfd}`], sha256Hex(content), 'ZIP checksums 必须保留原 NFD 字节名');
    assert.ok(parseZip(await fsp.readFile(zip)).has(`custom/skills/${nfd}`));

    const linux = makeHomeCtx('linux', '/home/bob');
    await linux.fs.writeFile(`skills/${nfc}`, content);
    const importer = new Importer({ ctx: linux, adapters: [skillsAdapter], snapshotStore: new MemSnapshotStore() });
    const plan = await importer.createImportPlan(zip, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0]?.kind, 'Skip', 'NFC 与 NFD 同内容不得被判成 Create 或冲突');
    const result = await importer.executeImportPlan(zip, plan, { confirm: true });
    assert.equal(result.ok, true);
    assert.equal(await linux.fs.exists(`skills/${nfd}`), false, '幂等跳过后不得在磁盘生成第二份 NFD 文件');
  });
});
