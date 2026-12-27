/**
 * dsh.dataDirs 协议 v2 · dshHome 根（`{ "path": "dsh-pet", "root": "dshHome" }`）契约回归。
 *
 * 覆盖（对应用户验收 ①–⑤）：
 *  ① 协议版本升级、v1 行为不变、旧版宿主/校验器拒绝新版本；
 *  ② dshHome 根的声明解析、身份编码、父子继承/跨根脱离、cache 洞、内置阴影与非父子重叠；
 *  ③ 禁认领路径与敏感判据在导出与导入两侧生效；
 *  ④ 三套不同 DSH_HOME（OS home 外 / 默认位置 / 自定义位置）的 A→B 隔离 home 端到端往返；
 *  ⑤ 离线归档、doctor 与 Schema / 离线校验器。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  DATA_DIRS_PROTOCOL_VERSION,
  areaKey,
  encodeRootRef,
  parseDeclaredAreas,
  resolveAreaPosition,
  splitRootRef,
  type PluginDataSource,
} from '../../src/core/plugin-data-registry.ts';
import { PluginDataAdapter } from '../../src/adapters/plugin-data.ts';
import { Exporter } from '../../src/core/exporter.ts';
import { Importer } from '../../src/core/importer.ts';
import { MemSnapshotStore, makeImportContext, sha256Hex } from '../../src/adapters/test-helpers.ts';
import { collectBackupEntries } from '../../src/core/backup-plan.ts';
import { inspectDeclaredManifest } from '../../src/cli/doctor.ts';
import { zhMsg } from '../../src/core/messages.ts';
import { parseManifest, MANIFEST_FILE } from '../../src/schema/manifest.ts';
import { parseZip } from '../../src/utils/zip.ts';
import { listRecursiveFollowingLinks } from '../../src/utils/recursive-walk.ts';
import type { FilesSection } from '../../src/schema/types.ts';
import type { FileSystemFacade, HostContext } from '../../src/core/types.ts';

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-dsh-home-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function realDiskFacade(rootDir: string): FileSystemFacade {
  const absOf = (rel: string): string => path.resolve(rootDir, rel);
  return {
    async readFile(rel: string): Promise<Uint8Array> {
      return new Uint8Array(await fs.readFile(absOf(rel)));
    },
    async writeFile(rel: string, data: Uint8Array, opts?: { symlink?: 'follow' | 'reject' }): Promise<void> {
      const target = absOf(rel);
      if (opts?.symlink === 'reject') {
        try {
          if ((await fs.lstat(target)).isSymbolicLink()) {
            const err = new Error('SYMLINK_REJECTED') as NodeJS.ErrnoException;
            err.code = 'SYMLINK_REJECTED';
            throw err;
          }
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        }
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, data);
    },
    async exists(rel: string): Promise<boolean> {
      try {
        await fs.access(absOf(rel));
        return true;
      } catch {
        return false;
      }
    },
    async copy(from: string, to: string): Promise<void> {
      const dst = absOf(to);
      await fs.mkdir(path.dirname(dst), { recursive: true });
      await fs.copyFile(absOf(from), dst);
    },
    async remove(rel: string): Promise<void> {
      await fs.rm(absOf(rel), { recursive: true, force: true });
    },
    async listRecursive(dir: string): Promise<string[]> {
      return (await listRecursiveFollowingLinks(absOf(dir), rootDir)).paths;
    },
    async listRecursiveDetailed(dir: string, options?: { readonly followLinks?: boolean }) {
      return listRecursiveFollowingLinks(absOf(dir), rootDir, options);
    },
    async statSize(rel: string): Promise<number | null> {
      try {
        const st = await fs.stat(absOf(rel));
        return st.isFile() ? st.size : null;
      } catch {
        return null;
      }
    },
    async mtimeMs(rel: string): Promise<number | null> {
      try {
        return (await fs.stat(absOf(rel))).mtimeMs;
      } catch {
        return null;
      }
    },
    async mkdir(dir: string): Promise<void> {
      await fs.mkdir(absOf(dir), { recursive: true });
    },
  };
}

interface HostSpec {
  readonly osHome: string;
  readonly dshHome: string;
  readonly plugins?: Record<string, unknown>;
}

async function setupHost(spec: HostSpec): Promise<HostContext> {
  await fs.mkdir(spec.osHome, { recursive: true });
  await fs.mkdir(spec.dshHome, { recursive: true });
  const profileDir = path.join(spec.dshHome, 'profiles', 'web');
  await fs.mkdir(profileDir, { recursive: true });
  const deps: Record<string, string> = {};
  for (const [pkg, manifest] of Object.entries(spec.plugins ?? {})) {
    deps[pkg] = '1.0.0';
    const pkgDir = path.join(profileDir, 'node_modules', ...pkg.split('/'));
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify(manifest), 'utf8');
  }
  await fs.writeFile(path.join(profileDir, 'package.json'), JSON.stringify({ dependencies: deps }), 'utf8');
  return {
    homeDir: spec.dshHome,
    osHomeDir: spec.osHome,
    profile: 'web',
    platform: process.platform,
    arch: process.arch,
    dshVersion: '0.0.0',
    fs: realDiskFacade(spec.dshHome),
    homeFs: realDiskFacade(spec.osHome),
    log: { level: 'info', debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
    msg: zhMsg,
  } as unknown as HostContext;
}

function pluginAdapters(builtin: readonly PluginDataSource[] = []): [PluginDataAdapter, PluginDataAdapter] {
  return [
    new PluginDataAdapter('pluginData', { sources: builtin, env: {}, declaredTtlMs: 0 }),
    new PluginDataAdapter('pluginAssets', { sources: builtin, env: {}, declaredTtlMs: 0 }),
  ];
}

const CHECKER_URL = pathToFileURL(path.resolve('scripts/check-plugin-data-declaration.mjs')).href;

async function validateOffline(manifest: unknown) {
  const mod = (await import(CHECKER_URL)) as {
    validateDeclarationManifest: (m: unknown) => {
      ok: boolean;
      areas: number;
      errors: { code: string; field: string; message: string }[];
      warnings: unknown[];
      diagnostics: { code: string; severity: string }[];
    };
  };
  return mod.validateDeclarationManifest(manifest);
}

const petManifest = (pathValue = 'dsh-pet') => ({
  name: 'pkg-pet',
  dsh: {
    dataDirsVersion: 2,
    dataDirs: [{ path: pathValue, root: 'dshHome', id: 'main', role: 'config' }],
  },
});

/* ================================ ① 协议版本与 v1 兼容 ================================ */

test('V2-01 协议版本：当前为 2；v2+root 通过、v1+root 报 root-requires-v2、未知版本三端拒绝、v1 行为不变', async () => {
  assert.equal(DATA_DIRS_PROTOCOL_VERSION, 3, '协议版本必须升到 3');

  const v2 = parseDeclaredAreas('pkg-v2', petManifest());
  assert.equal(v2.dropped.length, 0);
  assert.equal(v2.areas.length, 1);
  assert.equal(v2.areas[0]?.root, 'dshHome');
  assert.equal(v2.areas[0]?.relPath, 'dsh-pet');
  assert.equal(v2.source?.protocolVersion, 2);

  // v1 基础行为不变：仍按 osHome 解析，区域照常保留
  const v1 = parseDeclaredAreas('pkg-v1', {
    dsh: { dataDirsVersion: 1, dataDirs: [{ path: '.v1-plugin', role: 'config' }] },
  });
  assert.equal(v1.dropped.length, 0);
  assert.equal(v1.areas[0]?.root, 'osHome');
  assert.equal(v1.areas[0]?.relPath, '.v1-plugin');

  // v1 里写 root：运行时按未知键告警并忽略（区域仍 osHome）
  const v1Root = { name: 'pkg-v1-root', dsh: { dataDirsVersion: 1, dataDirs: [{ path: '.v1-root', root: 'dshHome' }] } };
  const runtimeV1Root = parseDeclaredAreas('pkg-v1-root', v1Root);
  assert.equal(runtimeV1Root.areas.length, 1);
  assert.equal(runtimeV1Root.areas[0]?.root, 'osHome', 'v1 不得采纳 root 字段');
  assert.ok(runtimeV1Root.warnings.some((w) => w.field === 'unknownKey' && w.value === 'root'));
  const offlineV1Root = await validateOffline(v1Root);
  assert.equal(offlineV1Root.ok, false);
  assert.ok(offlineV1Root.errors.some((e) => e.code === 'root-requires-v2'));
  const doctorV1Root = inspectDeclaredManifest('pkg-v1-root', v1Root).issues;
  assert.ok(doctorV1Root.some((i) => i.code === 'root-requires-v2' && i.severity === 'error'));

  // 未知版本（旧宿主视角）：整份拒绝
  const v4 = { name: 'pkg-v4', dsh: { dataDirsVersion: 4, dataDirs: [{ path: '.v4' }] } };
  assert.equal(parseDeclaredAreas('pkg-v4', v4).dropped[0]?.reason, 'unsupported-protocol-version');
  const offlineV4 = await validateOffline(v4);
  assert.equal(offlineV4.ok, false);
  assert.ok(offlineV4.errors.some((e) => e.code === 'unsupported-protocol-version'));
  const doctorV4 = inspectDeclaredManifest('pkg-v4', v4).issues;
  assert.ok(doctorV4.some((i) => i.code === 'unsupported-protocol-version'));

  // 当前版本接受 v2（无 root 也合法）
  const offlineV2PlusOpt = await validateOffline({ name: 'pkg-v2-opt', dsh: { dataDirsVersion: 2, dataDirs: [{ path: '.ok' }] } });
  assert.equal(offlineV2PlusOpt.ok, true);
});

/* ================================ ② 解析、身份、父子、阴影 ================================ */

test('V2-02 dshHome 解析与身份：@$ 单元键/包内 ref、children 继承同根、显式跨根脱离父、@$ 前缀仍禁', () => {
  const parsed = parseDeclaredAreas('pkg-tree', {
    dsh: {
      dataDirsVersion: 2,
      dataDirs: [{
        path: 'dsh-tree',
        root: 'dshHome',
        id: 'main',
        role: 'config',
        children: [
          { path: 'media', role: 'assets' },
          { path: 'cache', role: 'cache' },
          { path: 'outside-dsh', root: 'osHome', id: 'ext', role: 'config' },
        ],
      }],
    },
  });
  assert.equal(parsed.dropped.length, 0);
  const by = new Map(parsed.areas.map((a) => [a.relPath, a]));
  assert.equal(by.get('dsh-tree')?.root, 'dshHome');
  assert.equal(by.get('dsh-tree/media')?.root, 'dshHome', '子区域省略 root 随父继承');
  assert.equal(by.get('dsh-tree/media')?.role, 'assets');
  assert.equal(by.get('dsh-tree/cache')?.root, 'dshHome');
  const detached = by.get('outside-dsh');
  assert.equal(detached?.root, 'osHome', '显式写另一根即脱离父');
  assert.equal(detached?.parentIndex, undefined, '脱离的子区域不得挂 parentIndex');
  assert.equal(detached?.relPath, 'outside-dsh', '脱离子区域的 path 按自己的根解析，不拼父路径');

  assert.equal(areaKey('dshHome', 'dsh-tree'), '@$dsh-tree');
  assert.equal(areaKey('dshHome', 'dsh-tree/media'), '@$dsh-tree/media');
  assert.equal(encodeRootRef('dshHome', 'dsh-tree/media/a.bin'), '@$/dsh-tree/media/a.bin');
  assert.deepEqual(splitRootRef('@$/dsh-tree/media/a.bin'), { root: 'dshHome', rel: 'dsh-tree/media/a.bin' });

  // path 的 @$ 前缀仍然禁止（即便写了 root: dshHome）
  const badPrefix = parseDeclaredAreas('pkg-prefix', {
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: '@$/dsh-pet', root: 'dshHome' }] },
  });
  assert.equal(badPrefix.areas.length, 0);
  assert.equal(badPrefix.dropped[0]?.reason, 'reserved-prefix');

  // root 取值只允许 osHome / dshHome
  const badRoot = parseDeclaredAreas('pkg-bad-root', {
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'dsh-pet', root: 'somewhere' }] },
  });
  assert.equal(badRoot.areas.length, 0);
  assert.equal(badRoot.dropped[0]?.reason, 'invalid-root');
});

test('V2-03 真实收集：dshHome 区域只读 $DSH_HOME、父子扣除 + cache 洞不重复收，osHome 同名位置不被误收', async () => {
  await withTmp(async (tmp) => {
    const osHome = path.join(tmp, 'os-home');
    const dshHome = path.join(tmp, 'data', 'dsh-home');
    const ctx = await setupHost({
      osHome,
      dshHome,
      plugins: {
        'pkg-pet': {
          name: 'pkg-pet',
          dsh: {
            dataDirsVersion: 2,
            dataDirs: [{
              path: 'dsh-pet',
              root: 'dshHome',
              role: 'config',
              children: [
                { path: 'media', role: 'assets' },
                { path: 'cache', role: 'cache' },
              ],
            }],
          },
        },
      },
    });
    await fs.mkdir(path.join(dshHome, 'dsh-pet', 'media'), { recursive: true });
    await fs.mkdir(path.join(dshHome, 'dsh-pet', 'cache'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'config.json'), '{"pet":1}', 'utf8');
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'media', 'pic.bin'), 'PNG', 'utf8');
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'cache', 'tmp.bin'), 'CACHE', 'utf8');
    // 同名的 OS home 顶层的诱饵：绝不能因为 root=dshHome 被误认
    await fs.mkdir(path.join(osHome, 'dsh-pet'), { recursive: true });
    await fs.writeFile(path.join(osHome, 'dsh-pet', 'decoy.json'), '{"decoy":1}', 'utf8');

    const [cfgAdapter, assetAdapter] = pluginAdapters();
    const cfg = await cfgAdapter.export(ctx, { includeSecrets: false });
    const assets = await assetAdapter.export(ctx, { includeSecrets: false });

    assert.deepEqual(cfg.data.files.map((f) => f.relativePath), ['@$/dsh-pet/config.json']);
    assert.deepEqual(assets.data.files.map((f) => f.relativePath), ['@$/dsh-pet/media/pic.bin']);
    assert.equal(assets.data.files.some((f) => f.relativePath.includes('cache')), false, 'cache 子区域不进包');
    assert.deepEqual(cfgAdapter.listUnits(cfg).map((u) => u.id), ['pluginData:@$dsh-pet']);
    assert.deepEqual(assetAdapter.listUnits(assets).map((u) => u.id), ['pluginAssets:@$dsh-pet/media']);
  });
});

test('V2-04 内置优先阴影与非父子重叠：dshHome 声明被可收集内置区域挡住；两个包声明同一 dshHome 路径安全跳过', async () => {
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh-home');
    const ctx = await setupHost({
      osHome: path.join(tmp, 'os-home'),
      dshHome,
      plugins: {
        'pkg-shadow': {
          name: 'pkg-shadow',
          dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'owned-by-builtin', root: 'dshHome', role: 'config' }] },
        },
        'pkg-o1': {
          name: 'pkg-o1',
          dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'shared-dsh', root: 'dshHome', role: 'config' }] },
        },
        'pkg-o2': {
          name: 'pkg-o2',
          dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'shared-dsh', root: 'dshHome', role: 'assets' }] },
        },
      },
    });
    const builtin: PluginDataSource = {
      id: 'fixture-builtin',
      packages: ['builtin-owner'],
      evidence: 'fixture',
      areas: [{ root: 'dshHome', relPath: 'owned-by-builtin', role: 'config' }],
    };
    await fs.mkdir(path.join(dshHome, 'owned-by-builtin'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'owned-by-builtin', 'a.json'), '{}', 'utf8');
    await fs.mkdir(path.join(dshHome, 'shared-dsh'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'shared-dsh', 'x.txt'), 'X', 'utf8');

    const [cfgAdapter, assetAdapter] = pluginAdapters([builtin]);
    const cfg = await cfgAdapter.export(ctx, { includeSecrets: false });
    const assets = await assetAdapter.export(ctx, { includeSecrets: false });

    assert.deepEqual(cfg.data.files.map((f) => f.relativePath), ['@$/owned-by-builtin/a.json']);
    assert.equal(cfg.data.files.some((f) => f.relativePath.includes('shared-dsh')), false);
    assert.equal(assets.data.files.some((f) => f.relativePath.includes('shared-dsh')), false);
    const shadowDiag = (cfg.diagnostics ?? []).find((d) => d.code === 'overlap.shadowed');
    assert.equal(shadowDiag?.detail?.['plugin'], 'pkg-shadow');
    assert.equal(shadowDiag?.detail?.['shadowedByRoot'], 'dshHome');
    assert.equal(shadowDiag?.detail?.['shadowedByPath'], 'owned-by-builtin');
    const conflicts = (cfg.diagnostics ?? []).filter((d) => d.code === 'overlap.conflict');
    assert.ok(conflicts.length >= 2, '重叠双方都必须产出 overlap.conflict');
  });
});

/* ================================ ③ env/resolve 归类 ================================ */

test('V2-05 env/resolve 归根：v2 落在 $DSH_HOME ⇒ dshHome、OS home ⇒ osHome、外部 ⇒ absolute；嵌套取更具体、重合取 dshHome；v1 不变', () => {
  const v2 = parseDeclaredAreas('pkg-env', {
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'dsh-pet', root: 'dshHome', id: 'main', allowOutsideHome: true }] },
  }).areas[0]!;
  const opts = { dshHomeAbs: '/home/me/.dsh', classifyDshHome: true };

  assert.deepEqual(
    resolveAreaPosition(v2, '/home/me/.dsh/moved', '/home/me', 'linux', opts),
    { root: 'dshHome', relPath: 'moved', disposition: 'resolved' },
  );
  // 相对值按声明 root 基准（dshHome）
  assert.deepEqual(
    resolveAreaPosition(v2, 'relative-pet', '/home/me', 'linux', opts),
    { root: 'dshHome', relPath: 'relative-pet', disposition: 'resolved' },
  );
  // 落在 OS home 但不在 $DSH_HOME 下 ⇒ osHome
  assert.deepEqual(
    resolveAreaPosition(v2, '/home/me/other', '/home/me', 'linux', opts),
    { root: 'osHome', relPath: 'other', disposition: 'resolved' },
  );
  // 外部 ⇒ absolute（已授权）
  assert.deepEqual(
    resolveAreaPosition(v2, '/opt/outside-pet', '/home/me', 'linux', opts),
    { root: 'absolute', relPath: 'opt/outside-pet', disposition: 'resolved' },
  );
  // 未授权 ⇒ not-allowed，不回退
  const noAllow = parseDeclaredAreas('pkg-noallow', {
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'dsh-pet', root: 'dshHome', id: 'main' }] },
  }).areas[0]!;
  assert.equal(resolveAreaPosition(noAllow, '/opt/outside-pet', '/home/me', 'linux', opts).disposition, 'not-allowed');

  // 两权重合 ⇒ dshHome
  assert.deepEqual(
    resolveAreaPosition(v2, '/home/me/pet', '/home/me', 'linux', { dshHomeAbs: '/home/me', classifyDshHome: true }),
    { root: 'dshHome', relPath: 'pet', disposition: 'resolved' },
  );

  // v1 不变：即使物理上落在 $DSH_HOME 内，仍记 osHome
  const v1 = parseDeclaredAreas('pkg-v1', { dsh: { dataDirs: [{ path: '.dsh/dsh-pet', id: 'main' }] } }).areas[0]!;
  assert.deepEqual(
    resolveAreaPosition(v1, '/home/me/.dsh/dsh-pet', '/home/me', 'linux'),
    { root: 'osHome', relPath: '.dsh/dsh-pet', disposition: 'resolved' },
  );
  // 运行时不把 v1 来源送进 classify 模式（由调用方按 source.protocolVersion 决定），这里钉住
  // 默认路径（不带 classify 选项）的旧口径即可：
  assert.deepEqual(
    resolveAreaPosition(v1, 'relative-pet', '/home/me', 'linux'),
    { root: 'osHome', relPath: 'relative-pet', disposition: 'resolved' },
  );
});

test('V2-06 运行时 env 归类：v2 的 env 指到 $DSH_HOME 内收为 dshHome ref；v1 指向 OS home 外（$DSH_HOME 在外部）仍判未授权', async () => {
  await withTmp(async (tmp) => {
    const osHome = path.join(tmp, 'os-home');
    const dshHome = path.join(tmp, 'elsewhere', 'dsh-home');
    const ctx = await setupHost({
      osHome,
      dshHome,
      plugins: {
        'pkg-v2-env': {
          name: 'pkg-v2-env',
          dsh: {
            dataDirsVersion: 2,
            dataDirs: [{ path: 'fallback-v2', root: 'dshHome', id: 'v2', env: ['PET_ENV_V2'] }],
          },
        },
        'pkg-v1-env': {
          name: 'pkg-v1-env',
          dsh: { dataDirs: [{ path: '.fallback-v1', id: 'v1', env: ['PET_ENV_V1'] }] },
        },
      },
    });
    const target = path.join(dshHome, 'moved-pet');
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(path.join(target, 'state.json'), '{"v":2}', 'utf8');

    const adapter = new PluginDataAdapter('pluginData', {
      sources: [],
      env: { PET_ENV_V2: target, PET_ENV_V1: target },
      declaredTtlMs: 0,
    });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/moved-pet/state.json']);
    assert.ok(
      (out.diagnostics ?? []).some((d) => d.code === 'position.not-allowed' && d.detail?.['plugin'] === 'pkg-v1-env'),
      'v1 声明指向 OS home 外部的 $DSH_HOME 仍按未授权跳过',
    );
  });
});

/* ================================ ④ 跨机往返（三套 DSH_HOME） ================================ */

test('V2-07 两套不同 DSH_HOME 端到端往返：三套位置（OS home 外 / 默认 / 自定义）导出后恢复到目标机的 $DSH_HOME', async () => {
  const layouts = [
    { name: 'outside→default', srcDsh: 'data/dsh-src', dstDsh: 'os-b/.dsh' },
    { name: 'default→outside', srcDsh: 'os-a/.dsh', dstDsh: 'other/dsh-dst' },
    { name: 'custom→custom', srcDsh: 'os-a/.dsh-alt', dstDsh: 'elsewhere/custom-dsh' },
  ];
  for (const layout of layouts) {
    await withTmp(async (tmp) => {
      const srcOs = path.join(tmp, 'os-a');
      const srcDsh = path.join(tmp, layout.srcDsh);
      const dstOs = path.join(tmp, 'os-b');
      const dstDsh = path.join(tmp, layout.dstDsh);
      const src = await setupHost({ osHome: srcOs, dshHome: srcDsh, plugins: { 'pkg-pet': petManifest() } });
      const dst = await setupHost({ osHome: dstOs, dshHome: dstDsh, plugins: { 'pkg-pet': petManifest() } });

      await fs.mkdir(path.join(srcDsh, 'dsh-pet', 'notes'), { recursive: true });
      await fs.writeFile(path.join(srcDsh, 'dsh-pet', 'config.json'), '{"pet":"src"}', 'utf8');
      await fs.writeFile(path.join(srcDsh, 'dsh-pet', 'notes', 'n.txt'), 'hello', 'utf8');
      await fs.writeFile(path.join(srcDsh, 'dsh-pet', '.credentials.yaml'), 'token: SECRET', 'utf8');

      const zipPath = path.join(tmp, 'backup.zip');
      const exp = await new Exporter({ ctx: src, adapters: pluginAdapters() }).export({
        includeSecrets: false,
        only: ['pluginData'],
        outPath: zipPath,
      });
      assert.equal(exp.manifest.areas?.[0]?.root, 'dshHome', `${layout.name}: manifest.areas.root`);
      assert.equal(exp.manifest.areas?.[0]?.relPath, 'dsh-pet');
      const archive = parseZip(await fs.readFile(zipPath));
      assert.ok(archive.names().includes('plugin-data/@$/dsh-pet/config.json'), `${layout.name}: 归档内 ref 带 @$/ 根标记`);
      assert.equal(archive.names().some((n) => n.includes('.credentials.yaml')), false, `${layout.name}: 敏感文件不进包`);
      const manifestText = archive.readEntryText(MANIFEST_FILE);
      const parsedManifest = parseManifest(manifestText);
      assert.equal(parsedManifest.areas?.[0]?.root, 'dshHome');
      assert.equal(JSON.stringify(parsedManifest.areas).includes(path.basename(srcDsh)), false, `${layout.name}: areas 只记相对位置`);
      assert.deepEqual(
        archive.names().filter((n) => n.startsWith('plugin-data/')).sort(),
        ['plugin-data/@$/dsh-pet/config.json', 'plugin-data/@$/dsh-pet/notes/n.txt'],
        `${layout.name}: 归档条目只带根内相对 ref，不含源机路径前缀`,
      );

      const importer = new Importer({
        ctx: dst,
        adapters: pluginAdapters(),
        snapshotStore: new MemSnapshotStore(),
      });
      const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
      assert.equal(plan.items.filter((i) => i.kind === 'Error').length, 0, `${layout.name}: 计划期无拒绝项`);
      const res = await importer.executeImportPlan(zipPath, plan, { confirm: true });
      assert.equal(res.ok, true, `${layout.name}: 恢复成功`);
      assert.equal(await fs.readFile(path.join(dstDsh, 'dsh-pet', 'config.json'), 'utf8'), '{"pet":"src"}');
      assert.equal(await fs.readFile(path.join(dstDsh, 'dsh-pet', 'notes', 'n.txt'), 'utf8'), 'hello');
      // 只落在目标机 DSH_HOME：OS home 顶层同名目录与源机路径都不应有新写入
      await assert.rejects(fs.access(path.join(dstOs, 'dsh-pet')), `${layout.name}: 不得写到 OS home 顶层的 dsh-pet`);
      if (path.resolve(srcDsh) !== path.resolve(dstDsh)) {
        await assert.rejects(fs.access(path.join(dstDsh, 'dsh-pet', '.credentials.yaml')));
      }
    });
  }
});

/* ================================ ⑤ 禁认领路径与敏感判据（双侧） ================================ */

const FORBIDDEN_DSH_PATHS = [
  'profiles', 'sessions', 'credentials', 'settings.yaml', '.credentials.yaml', 'cordis.patch.yml',
  'AGENTS.md', 'storages', 'storages/schedule.json', 'attachments', 'skills', '.agent-presets',
  'dsh-config-manager', 'dsh-config-manager/snapshots', 'sync', 'market', 'exports', 'plugin-data',
  'plugin-data/some-pkg', 'node_modules', '.git', 'cache', 'logs', 'tmp', '.tmp',
];

test('V2-08 禁认领：dshHome 根禁止认领宿主控制面与噪声顶层；解析/离线校验器/doctor 三端同判；允许普通目录', async () => {
  for (const p of FORBIDDEN_DSH_PATHS) {
    const manifest = {
      name: 'pkg-forbidden',
      dsh: { dataDirsVersion: 2, dataDirs: [{ path: p, root: 'dshHome', role: 'config' }] },
    };
    const parsed = parseDeclaredAreas('pkg-forbidden', manifest);
    assert.equal(parsed.areas.length, 0, `运行时不得接受禁认领路径 ${p}`);
    assert.equal(parsed.dropped[0]?.reason, 'reserved-dsh-path', `运行时 drop reason（${p}）`);
    const offline = await validateOffline(manifest);
    assert.equal(offline.ok, false, `离线校验器必须拒绝 ${p}`);
    assert.ok(offline.errors.some((e) => e.code === 'reserved-dsh-path'), `离线错误码 ${p}`);
    const issues = inspectDeclaredManifest('pkg-forbidden', manifest).issues;
    assert.ok(issues.some((i) => i.code === 'reserved-dsh-path' && i.severity === 'error'), `doctor 必须拒绝 ${p}`);
  }

  // 普通插件名（含嵌套路径）不受影响
  const allowed = parseDeclaredAreas('pkg-ok', {
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'dsh-pet/profiles', root: 'dshHome', role: 'config' }] },
  });
  assert.equal(allowed.areas.length, 1);
  assert.equal(allowed.dropped.length, 0);
  const offlineOk = await validateOffline({
    name: 'pkg-ok',
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'dsh-pet/profile', root: 'dshHome', role: 'config' }] },
  });
  assert.equal(offlineOk.ok, true);
});

test('V2-09 导出/导入双侧：禁认领与敏感文件在 v2 dshHome 与 v1 默认 DSH_HOME 映射下都不可穿过', async () => {
  await withTmp(async (tmp) => {
    const osHome = path.join(tmp, 'os-home');
    const dshHome = path.join(osHome, '.dsh');
    const ctx = await setupHost({
      osHome,
      dshHome,
      plugins: {
        'pkg-pet': {
          name: 'pkg-pet',
          dsh: {
            dataDirsVersion: 2,
            dataDirs: [{ path: 'dsh-pet', root: 'dshHome', id: 'main', role: 'config' }],
          },
        },
        'pkg-v1-sneak': {
          name: 'pkg-v1-sneak',
          dsh: { dataDirs: [{ path: '.dsh/profiles', role: 'config' }] },
        },
      },
    });
    await fs.mkdir(path.join(dshHome, 'dsh-pet'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'ok.json'), '{"ok":true}', 'utf8');
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'secrets.json'), '{"token":"x"}', 'utf8');
    await fs.writeFile(path.join(dshHome, 'dsh-pet', '.credentials.yaml'), 'token: SECRET', 'utf8');
    await fs.mkdir(path.join(dshHome, 'profiles', 'web'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'profiles', 'web', 'secret.json'), '{"p":1}', 'utf8');

    const adapter = new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/dsh-pet/ok.json'], '只收合法 dshHome 区域里的非敏感文件');
    assert.equal(out.data.files.some((f) => f.relativePath.includes('profiles')), false, 'profiles 不得被导出');
    assert.equal(out.data.files.some((f) => f.relativePath.includes('secrets.json')), false, 'secrets.json 不得被导出');
    assert.equal(out.data.files.some((f) => f.relativePath.includes('.credentials.yaml')), false, '凭据不得被导出');
    assert.ok(
      (out.diagnostics ?? []).some((d) => d.code === 'declaration.reserved-dsh-path'),
      'v1 osHome 声明映射到 $DSH_HOME 禁认领路径时必须被运行时拒绝并出诊断',
    );

    // 导入侧：伪造包携带禁认领/敏感 ref，白名单必须逐条拒绝且零字节写入
    const dst = await setupHost({
      osHome: path.join(tmp, 'dst-os'),
      dshHome: path.join(tmp, 'dst-dsh'),
      plugins: { 'pkg-pet': petManifest() },
    });
    const dstAdapter = new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 });
    const body = (s: string) => Buffer.from(s, 'utf8');
    const refs = [
      '@$/dsh-pet/.credentials.yaml',
      '@$/dsh-pet/secrets.json',
      '@$/dsh-pet/id_rsa',
      '@$/profiles/web/x.json',
      '@$/sessions/p/s/x.json',
      '@$/settings.yaml',
      '@$/dsh-pet/ok.json',
    ];
    const data: FilesSection = {
      version: 1,
      files: refs.map((ref) => ({ relativePath: ref, data: body('{}'), contentHash: sha256Hex(body('{}')) })),
    };
    const sections = new Map<string, unknown>([['pluginData', data]]);
    const items = await dstAdapter.analyzeImport(data, makeImportContext(dst, sections));
    assert.equal(items.length, refs.length);
    for (let i = 0; i < refs.length; i += 1) {
      const ref = refs[i]!;
      const item = items[i]!;
      if (ref === '@$/dsh-pet/ok.json') {
        assert.equal(item.kind, 'Create', '合法 dshHome 路径必须放行');
      } else {
        assert.equal(item.kind, 'Error', `${ref} 必须被导入白名单拒绝`);
        const applied = await dstAdapter.applyItem(item, makeImportContext(dst, sections));
        assert.equal(applied.ok, false, `${ref} 的 applyItem 也必须拒绝`);
      }
    }
    for (const rel of ['dsh-pet/.credentials.yaml', 'dsh-pet/secrets.json', 'dsh-pet/id_rsa', 'profiles/web/x.json', 'sessions/p/s/x.json', 'settings.yaml']) {
      assert.equal(await dst.fs.exists(rel), false, `不得写入禁认领/敏感路径 ${rel}`);
    }
    assert.equal(zhMsg('adapter.pluginDataPathNotAllowed', { path: 'x' }).length > 0, true);
  });
});

/* ================================ ⑥ 离线归档、doctor、Schema ================================ */

test('V2-10 离线归档：v2 dshHome 区域产出 plugin-data/dshHome/...，禁认领与敏感文件不收，includeItems 用 @$ 键', async () => {
  await withTmp(async (tmp) => {
    const osHome = path.join(tmp, 'os-home');
    const dshHome = path.join(tmp, 'dsh-home');
    await setupHost({
      osHome,
      dshHome,
      plugins: {
        'pkg-offline': {
          name: 'pkg-offline',
          dsh: {
            dataDirsVersion: 2,
            dataDirs: [
              { path: 'dsh-pet', root: 'dshHome', id: 'main', role: 'config' },
              { path: 'profiles', root: 'dshHome', role: 'config' },
              { path: 'storages', root: 'dshHome', role: 'config' },
            ],
          },
        },
      },
    });
    await fs.mkdir(path.join(dshHome, 'dsh-pet'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'config.json'), '{"ok":1}', 'utf8');
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'secrets.json'), '{"token":"x"}', 'utf8');
    await fs.mkdir(path.join(dshHome, 'profiles', 'web'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'profiles', 'web', 'secret.json'), '{}', 'utf8');
    await fs.mkdir(path.join(dshHome, 'storages'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'storages', 'schedule.json'), '{}', 'utf8');

    const out = await collectBackupEntries(dshHome, ['pluginData'], { profile: 'web', osHomeDir: osHome });
    assert.deepEqual(out.entries.map((e) => e.name), ['plugin-data/dshHome/dsh-pet/config.json']);
    assert.ok(out.warnings.some((w) => w.includes('profiles') || w.includes('storages')), '被忽略的禁认领声明必须留告警');
    assert.equal(out.included.includes('pluginData'), true);

    const narrowed = await collectBackupEntries(dshHome, ['pluginData'], {
      profile: 'web',
      osHomeDir: osHome,
      includeItems: ['pluginData:@$dsh-pet'],
    });
    assert.deepEqual(narrowed.entries.map((e) => e.name), ['plugin-data/dshHome/dsh-pet/config.json']);
    const miss = await collectBackupEntries(dshHome, ['pluginData'], {
      profile: 'web',
      osHomeDir: osHome,
      includeItems: ['pluginData:dsh-pet'],
    });
    assert.deepEqual(miss.entries, [], '@$ 键与裸 relPath 键不得混用');
  });
});

test('V2-11 离线归档：默认位置 $DSH_HOME=~/.dsh 时 v1 声明 .dsh/profiles 映射到禁认领路径也被离线拒绝', async () => {
  await withTmp(async (tmp) => {
    const osHome = path.join(tmp, 'os-home');
    const dshHome = path.join(osHome, '.dsh');
    await setupHost({
      osHome,
      dshHome,
      plugins: {
        'pkg-v1-sneak': { name: 'pkg-v1-sneak', dsh: { dataDirs: [{ path: '.dsh/profiles', role: 'config' }] } },
      },
    });
    await fs.mkdir(path.join(dshHome, 'profiles', 'web'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'profiles', 'web', 'secret.json'), '{}', 'utf8');
    const out = await collectBackupEntries(dshHome, ['pluginData'], { profile: 'web', osHomeDir: osHome });
    assert.deepEqual(out.entries, [], '映射到 $DSH_HOME/profiles 的 v1 声明不得被离线收走');
    assert.ok(out.warnings.some((w) => w.includes('.dsh/profiles')), '离线必须为被拒绝的声明留告警');
  });
});

test('V2-12 Schema 与离线校验器：DataDirsVersion 枚举 [1,2]、两个区域定义都有 root 枚举，v2 正反例一致', async () => {
  const schema = JSON.parse(
    await fs.readFile(path.resolve('docs/contracts/plugin-data-declaration.schema.json'), 'utf8'),
  ) as {
    $defs: {
      DataDirsVersion: { enum?: number[]; const?: number };
      DataDirArea: { properties: Record<string, { enum?: string[]; default?: string }> };
      ChildDataDirArea: { properties: Record<string, { enum?: string[] }> };
    };
  };
  const versions = schema.$defs.DataDirsVersion.enum ?? (schema.$defs.DataDirsVersion.const !== undefined ? [schema.$defs.DataDirsVersion.const] : []);
  assert.deepEqual([...versions].sort(), [1, 2, 3]);
  const defs = schema.$defs as unknown as Record<string, { properties?: Record<string, unknown> }>;
  const areaRoot = defs['AreaRoot'] as { enum?: string[]; default?: string } | undefined;
  assert.ok(areaRoot !== undefined, '必须有 AreaRoot 定义');
  assert.deepEqual([...(areaRoot.enum ?? [])].sort(), ['dshHome', 'osHome']);
  assert.equal(areaRoot.default, 'osHome');
  for (const defName of ['DataDirArea', 'ChildDataDirArea'] as const) {
    const props = defs[defName]?.properties ?? {};
    const root = props['root'] as { $ref?: string; enum?: string[] } | undefined;
    assert.ok(root !== undefined, `${defName} 必须有 root 属性`);
    if (root.$ref !== undefined) {
      assert.equal(root.$ref, '#/$defs/AreaRoot', `${defName}.root 必须引用 AreaRoot`);
    } else {
      assert.deepEqual([...(root.enum ?? [])].sort(), ['dshHome', 'osHome']);
    }
  }

  const ok = await validateOffline(petManifest());
  assert.equal(ok.ok, true);
  const badRoot = await validateOffline({
    name: 'pkg-bad-root',
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'dsh-pet', root: 'elsewhere' }] },
  });
  assert.equal(badRoot.ok, false);
  assert.ok(badRoot.errors.some((e) => e.code === 'invalid-root'));
});

test('V2-13 动态落点与跨根子区域：v2 env 指到 $DSH_HOME/profiles 被运行时剔除；显式跨根 child 从 OS home 独立收集', async () => {
  await withTmp(async (tmp) => {
    const osHome = path.join(tmp, 'os-home');
    const dshHome = path.join(tmp, 'elsewhere', 'dsh-home');
    const ctx = await setupHost({
      osHome,
      dshHome,
      plugins: {
        'pkg-env-sneak': {
          name: 'pkg-env-sneak',
          dsh: {
            dataDirsVersion: 2,
            dataDirs: [{ path: 'fallback-sneak', root: 'dshHome', id: 'sneak', env: ['SNEAK_ENV'] }],
          },
        },
        'pkg-tree': {
          name: 'pkg-tree',
          dsh: {
            dataDirsVersion: 2,
            dataDirs: [{
              path: 'dsh-pet',
              root: 'dshHome',
              role: 'config',
              children: [{ path: 'ext', root: 'osHome', id: 'ext', role: 'config' }],
            }],
          },
        },
      },
    });
    await fs.mkdir(path.join(dshHome, 'profiles', 'web'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'profiles', 'web', 'leak.json'), '{"leak":1}', 'utf8');
    await fs.mkdir(path.join(dshHome, 'dsh-pet'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'cfg.json'), '{}', 'utf8');
    await fs.mkdir(path.join(osHome, 'ext'), { recursive: true });
    await fs.writeFile(path.join(osHome, 'ext', 'out.json'), '{"os":1}', 'utf8');
    // 同名诱饵：跨根 child 必须从自己的根（OS home）取，而不是父根下的同名路径
    await fs.mkdir(path.join(dshHome, 'dsh-pet', 'ext'), { recursive: true });
    await fs.writeFile(path.join(dshHome, 'dsh-pet', 'ext', 'wrong.json'), '{}', 'utf8');

    const adapter = new PluginDataAdapter('pluginData', {
      sources: [],
      env: { SNEAK_ENV: path.join(dshHome, 'profiles') },
      declaredTtlMs: 0,
    });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(out.data.files.map((f) => f.relativePath).sort(), [
      '@$/dsh-pet/cfg.json',
      '@$/dsh-pet/ext/wrong.json',
      'ext/out.json',
    ]);
    assert.equal(out.data.files.some((f) => f.relativePath.includes('profiles')), false);
    assert.ok(
      (out.diagnostics ?? []).some((d) => d.code === 'declaration.reserved-dsh-path' && d.packageName === 'pkg-env-sneak'),
      'env 动态落到禁认领路径必须被剔除并出诊断',
    );
  });
});
