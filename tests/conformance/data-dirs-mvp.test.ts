/**
 * dsh.dataDirs MVP 契约回归与真实文件系统安全测试。
 *
 * 覆盖：
 *  - P0-1：父子区域默认所有权扣除、多层父子、cache 子区域、子区域 resolve 逃逸/父不可用；
 *  - P0-2：effectiveBackup = explicitBackup ?? (role === 'cache' ? 'skip' : 'take') 全链路统一；
 *  - P0-3：真实磁盘符号链接与 Windows junction / 重解析点不跟随、越界拒绝、恢复防写穿；
 *  - P0-4：恢复前目标路径冲突拦截、无效路径拒绝、失败不报虚假完整成功；
 *  - P1-1..P1-5：ownerConvergence 确定性、dsh.dataDirsVersion 协议版本、路径边界语义、
 *    统一 DataDirDiagnostic 结构、Schema/离线校验器/doctor/运行时对齐。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  DATA_DIRS_PROTOCOL_VERSION,
  MAX_DECLARED_AREAS_PER_PACKAGE,
  MAX_RESOLVE_CONFIG_BYTES,
  MAX_TOTAL_DECLARED_AREAS,
  areaBackup,
  areaSection,
  cacheHolesOf,
  detectNonParentOverlaps,
  isForbiddenAbsolutePath,
  isUnderCacheHole,
  isWithinAnyPrefix,
  matchesAreaPatterns,
  normalizeEnvPath,
  normalizeHomeRel,
  normalizeResolveFrom,
  parseDeclaredAreas,
  resolveAreaPosition,
  type PluginDataSource,
} from '../../src/core/plugin-data-registry.ts';
import { scanDeclaredDataSources } from '../../src/core/plugin-data-declared.ts';
import { applyDuplicateTargetBlocks } from '../../src/core/target-fence.ts';
import { PluginDataAdapter } from '../../src/adapters/plugin-data.ts';
import { PluginsAdapter } from '../../src/adapters/plugins.ts';
import { Exporter } from '../../src/core/exporter.ts';
import { Importer } from '../../src/core/importer.ts';
import { FileSnapshotStore } from '../../src/core/backup.ts';
import { planRestore, restore } from '../../src/core/restore.ts';
import { inspectDeclaredManifest } from '../../src/cli/doctor.ts';
import { rollback } from '../../src/core/import-rollback.ts';
import { MemSnapshotStore } from '../../src/adapters/test-helpers.ts';
import { listRecursiveFollowingLinks } from '../../src/utils/recursive-walk.ts';
import { runDoctorCommand, type DoctorReport } from '../../src/cli/doctor.ts';
import { zhMsg } from '../../src/core/messages.ts';
import type { FileSystemFacade, HostContext } from '../../src/core/types.ts';

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-datadirs-mvp-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** 真实磁盘门面（行为与宿主 NodeFsFacade 同源，支持 followLinks 透传与 symlink reject） */
function realDiskFacade(rootDir: string): FileSystemFacade {
  const absOf = (rel: string): string => {
    const resolved = path.resolve(rootDir, rel);
    return resolved;
  };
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

async function setupRealHost(baseDir: string, plugins: Record<string, unknown>): Promise<HostContext> {
  const osHome = path.join(baseDir, 'os-home');
  const dshHome = path.join(osHome, '.dsh');
  const profileDir = path.join(dshHome, 'profiles', 'web');
  await fs.mkdir(profileDir, { recursive: true });
  const deps: Record<string, string> = {};
  for (const [pkg, manifest] of Object.entries(plugins)) {
    deps[pkg] = '1.0.0';
    const pkgDir = path.join(profileDir, 'node_modules', ...pkg.split('/'));
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify(manifest), 'utf8');
  }
  await fs.writeFile(path.join(profileDir, 'package.json'), JSON.stringify({ dependencies: deps }), 'utf8');
  // 只填被测代码真正用到的成员：settings / credentials / workspace / patchFile 由各用例
  // 在需要时就地替换（如 `ctx.plugins = …`），这里不为凑类型编造空实现。
  return {
    homeDir: dshHome,
    osHomeDir: osHome,
    profile: 'web',
    platform: process.platform,
    arch: process.arch,
    dshVersion: '0.0.0',
    fs: realDiskFacade(dshHome),
    homeFs: realDiskFacade(osHome),
    log: { level: 'info', debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined },
    msg: zhMsg,
  } as unknown as HostContext;
}

/**
 * 离线校验器是 `.mjs` 脚本（无 `.d.ts`）：经 `pathToFileURL` 走 URL 说明符导入，
 * 形状由调用处的断言类型约束。与 `data-dirs-probe-fixture.test.ts` 同一手法。
 */
const CHECKER_URL = pathToFileURL(path.resolve('scripts/check-plugin-data-declaration.mjs')).href;

async function validateOffline(manifest: unknown) {
  const mod = (await import(CHECKER_URL)) as {
    validateDeclarationManifest: (m: unknown) => {
      ok: boolean;
      areas: number;
      errors: { code: string; field: string; message: string }[];
      warnings: unknown[];
      diagnostics: { code: string; severity: string; packageName?: string; field?: string; message: string }[];
    };
  };
  return mod.validateDeclarationManifest(manifest);
}

/* ================================ 1. 声明解析与协议版本 ================================ */

test('MVP 协议版本（P1-2）与统一诊断（P1-4）：省略与 version=1 通过，未知版本在三端一律拒绝', async () => {
  const implicit = parseDeclaredAreas('pkg-v1', { dsh: { dataDirs: [{ path: '.v1' }] } });
  assert.equal(implicit.areas.length, 1);
  assert.equal(implicit.dropped.length, 0);

  const explicitV1 = parseDeclaredAreas('pkg-v1', {
    dsh: { dataDirsVersion: DATA_DIRS_PROTOCOL_VERSION, dataDirs: [{ path: '.v1' }] },
  });
  assert.equal(explicitV1.areas.length, 1);
  assert.equal(explicitV1.dropped.length, 0);

  const unknownV4 = { name: 'pkg-v4', dsh: { dataDirsVersion: 4, dataDirs: [{ path: '.v4' }] } };
  const runtimeV4 = parseDeclaredAreas('pkg-v4', unknownV4);
  assert.equal(runtimeV4.source, null);
  assert.equal(runtimeV4.dropped[0]?.reason, 'unsupported-protocol-version');

  const offlineV4 = await validateOffline(unknownV4);
  assert.equal(offlineV4.ok, false);
  assert.ok(offlineV4.errors.some((e) => e.code === 'unsupported-protocol-version'));
  assert.ok(offlineV4.diagnostics.some((d) => d.code === 'unsupported-protocol-version' && d.severity === 'error'));

  await withTmp(async (tmp) => {
    const pkgFile = path.join(tmp, 'package.json');
    await fs.writeFile(pkgFile, JSON.stringify(unknownV4), 'utf8');
    const out: string[] = [];
    const code = await runDoctorCommand(
      { positionals: [pkgFile], json: true },
      { log: (s) => out.push(s), error: () => undefined },
    );
    assert.equal(code, 1);
    const report = JSON.parse(out.join('\n')) as DoctorReport;
    assert.equal(report.ok, false);
    assert.ok(report.diagnostics.some((d) => d.code === 'unsupported-protocol-version' && d.severity === 'error'));
  });
});

test('MVP Schema/校验器/运行时对齐（P1-5）：resolve.from 同时接受带与不带 ~/ 的安全相对路径，拒绝穿越', async () => {
  const withoutTilde = await validateOffline({
    name: 'pkg-res',
    dsh: {
      dataDirs: [{
        path: 'AppData/Roaming/we/media',
        id: 'media',
        resolve: { from: 'AppData/Roaming/we/config.json', key: 'mediaPath' },
      }],
    },
  });
  assert.equal(withoutTilde.ok, true);

  const withTilde = await validateOffline({
    name: 'pkg-res',
    dsh: {
      dataDirs: [{
        path: 'AppData/Roaming/we/media',
        id: 'media',
        resolve: { from: '~/AppData/Roaming/we/config.json', key: 'mediaPath' },
      }],
    },
  });
  assert.equal(withTilde.ok, true);

  const traversal = await validateOffline({
    name: 'pkg-res',
    dsh: {
      dataDirs: [{
        path: 'AppData/Roaming/we/media',
        id: 'media',
        resolve: { from: '~/../etc/passwd', key: 'mediaPath' },
      }],
    },
  });
  assert.equal(traversal.ok, false);
  assert.ok(traversal.errors.some((e) => e.code === 'invalid-resolve-from'));
});

/* ================================ 2. 默认行为（P0-2） ================================ */

test('MVP backup 默认值（P0-2）：config/assets 默认 take、cache 默认 skip，显式 backup 覆盖默认', () => {
  const parsed = parseDeclaredAreas('pkg-backup', {
    dsh: {
      dataDirs: [
        { path: '.b/cfg', role: 'config' },
        { path: '.b/ast', role: 'assets' },
        { path: '.b/c-default', role: 'cache' },
        { path: '.b/c-take', role: 'cache', backup: 'take' },
        { path: '.b/cfg-skip', role: 'config', backup: 'skip' },
      ],
    },
  });
  assert.equal(parsed.dropped.length, 0);
  const byPath = new Map(parsed.areas.map((a) => [a.relPath, a]));

  assert.equal(areaBackup(byPath.get('.b/cfg')!), 'take');
  assert.equal(areaSection(byPath.get('.b/cfg')!), 'pluginData');

  assert.equal(areaBackup(byPath.get('.b/ast')!), 'take');
  assert.equal(areaSection(byPath.get('.b/ast')!), 'pluginAssets');

  assert.equal(areaBackup(byPath.get('.b/c-default')!), 'skip');
  assert.equal(areaSection(byPath.get('.b/c-default')!), null);

  assert.equal(areaBackup(byPath.get('.b/c-take')!), 'take');
  assert.equal(areaSection(byPath.get('.b/c-take')!), 'pluginAssets');

  assert.equal(areaBackup(byPath.get('.b/cfg-skip')!), 'skip');
  assert.equal(areaSection(byPath.get('.b/cfg-skip')!), null);
});

/* ================================ 3. 父子区域所有权（P0-1） ================================ */

test('MVP 父子区域（P0-1）：默认自动扣除（支持多层与 cache 子区域），且显式 backup:take 的 cache 进 pluginAssets', async () => {
  await withTmp(async (tmp) => {
    const ctx = await setupRealHost(tmp, {
      'dsh-tree': {
        name: 'dsh-tree',
        dsh: {
          dataDirsVersion: 1,
          dataDirs: [
            {
              path: '.tree',
              id: 'root',
              role: 'config',
              children: [
                {
                  path: 'media',
                  id: 'media',
                  role: 'assets',
                  children: [
                    { path: 'raw', role: 'assets' },
                  ],
                },
                { path: 'cache', role: 'cache' },
                { path: 'skip-sub', role: 'config', backup: 'skip' },
                { path: 'pinned-cache', role: 'cache', backup: 'take' },
              ],
            },
          ],
        },
      },
    });
    const osHome = ctx.osHomeDir!;
    await fs.mkdir(path.join(osHome, '.tree', 'media', 'raw'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.tree', 'cache'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.tree', 'skip-sub'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.tree', 'pinned-cache'), { recursive: true });
    await fs.writeFile(path.join(osHome, '.tree', 'settings.json'), '{"ok":1}', 'utf8');
    await fs.writeFile(path.join(osHome, '.tree', 'media', 'cover.png'), 'png', 'utf8');
    await fs.writeFile(path.join(osHome, '.tree', 'media', 'raw', 'clip.bin'), 'bin', 'utf8');
    await fs.writeFile(path.join(osHome, '.tree', 'cache', 'thumb.tmp'), 'tmp', 'utf8');
    await fs.writeFile(path.join(osHome, '.tree', 'skip-sub', 'local.log'), 'log', 'utf8');
    await fs.writeFile(path.join(osHome, '.tree', 'pinned-cache', 'index.db'), 'db', 'utf8');

    // 父子扣除为 v1 固定语义（不可关闭）
    const dataAdapter = new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 });
    const assetsAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });

    const cfgOut = await dataAdapter.export(ctx, { includeSecrets: false });
    const astOut = await assetsAdapter.export(ctx, { includeSecrets: false });

    assert.deepEqual(
      cfgOut.data.files.map((f) => f.relativePath).sort(),
      ['.tree/settings.json'],
      '父区域只收集不属于任何子区域的文件，且不收集 cache 与 backup:skip 子区域',
    );
    assert.deepEqual(
      astOut.data.files.map((f) => f.relativePath).sort(),
      ['.tree/media/cover.png', '.tree/media/raw/clip.bin', '.tree/pinned-cache/index.db'],
      '子区域各归其主且无重复，显式 backup:take 的 cache 进入 pluginAssets',
    );
  });
});

test('MVP 父子区域（P0-1）：子区域自带 resolve 搬出父目录时脱离父目录独立生效', async () => {
  await withTmp(async (tmp) => {
    const ctx = await setupRealHost(tmp, {
      'dsh-detach-child': {
        name: 'dsh-detach-child',
        dsh: {
          dataDirs: [
            {
              path: '.parent',
              id: 'p',
              role: 'config',
              children: [
                {
                  path: 'child',
                  id: 'c',
                  role: 'assets',
                  resolve: { from: '.parent/config.json', key: 'mediaDir' },
                },
              ],
            },
          ],
        },
      },
    });
    const osHome = ctx.osHomeDir!;
    await fs.mkdir(path.join(osHome, '.parent'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.elsewhere'), { recursive: true });
    await fs.writeFile(path.join(osHome, '.parent', 'config.json'), JSON.stringify({ mediaDir: '.elsewhere' }), 'utf8');
    await fs.writeFile(path.join(osHome, '.elsewhere', 'moved.bin'), 'x', 'utf8');

    const assetsAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });
    const out = await assetsAdapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(
      out.data.files.map((f) => f.relativePath),
      ['.elsewhere/moved.bin'],
      '自带 resolve 搬出父目录的子区域应脱离父目录独立生效',
    );
    assert.equal(
      out.diagnostics?.some((d) => d.code === 'position.parent-escaped') ?? false,
      false,
      '不应再按 position.parent-escaped 丢弃',
    );
  });
});

/* ================================ 4. 路径安全与真实符号链接/junction（P0-3 & P1-3） ================================ */

test('MVP 路径语义（P1-3）：拒绝 D:folder、D:/folder、UNC、..、空路径、重复分隔符', () => {
  for (const bad of ['', '   ', 'D:folder', 'D:/folder', '\\\\server\\share\\x', '//server/share/x', 'a/../b', 'a//b', '/etc/passwd', 'a/']) {
    assert.equal(normalizeHomeRel(bad), null, `normalizeHomeRel 必须拒绝 ${JSON.stringify(bad)}`);
  }
  const area = parseDeclaredAreas('pkg', {
    dsh: { dataDirs: [{ path: '.p', id: 'p', allowOutsideHome: true }] },
  }).areas[0]!;
  assert.equal(resolveAreaPosition(area, 'D:folder', 'C:/Users/me').disposition, 'fallback');
  assert.equal(resolveAreaPosition(area, '\\\\server\\share\\x', 'C:/Users/me').disposition, 'fallback');
  assert.equal(resolveAreaPosition(area, '//server/share/x', 'C:/Users/me').disposition, 'fallback');
  assert.equal(resolveAreaPosition(area, 'D:/Data//sub', 'C:/Users/me').disposition, 'fallback');
});

test('MVP 文件系统安全（P0-3）：真实磁盘上不跟随目录符号链接/Windows junction，跳过并留痕', async () => {
  await withTmp(async (tmp) => {
    const outsideDir = path.join(tmp, 'outside-secret');
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'TOP-SECRET', 'utf8');

    const ctx = await setupRealHost(tmp, {
      'dsh-link-test': {
        name: 'dsh-link-test',
        dsh: {
          dataDirs: [{ path: '.link-app', id: 'main', role: 'config' }],
        },
      },
    });
    const appDir = path.join(ctx.osHomeDir!, '.link-app');
    const insideSub = path.join(appDir, 'real-sub');
    await fs.mkdir(insideSub, { recursive: true });
    await fs.writeFile(path.join(appDir, 'ok.json'), '{"safe":true}', 'utf8');
    await fs.writeFile(path.join(insideSub, 'inside.txt'), 'inside', 'utf8');

    // 在 Windows 上用 junction（无需管理员权限），在 POSIX 上用目录 symlink
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(outsideDir, path.join(appDir, 'linked-outside'), linkType);
    await fs.symlink(insideSub, path.join(appDir, 'linked-inside'), linkType);

    const adapter = new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(
      out.data.files.map((f) => f.relativePath).sort(),
      ['.link-app/ok.json', '.link-app/real-sub/inside.txt'],
      '目录链接（无论指向 home 内还是 home 外）均不得被跟随',
    );
    assert.ok(
      out.warnings.some((w) => w.includes('linked-outside') || w.includes('linked-inside')),
      `跳过的链接必须出现在告警中，实际：${JSON.stringify(out.warnings)}`,
    );
  });
});

/* ================================ 5. P0-3 非父子重叠 + P1-1 env 规范化 + P0-2/P1-2 边界 ================================ */

test('MVP 非父子重叠（P0-3 / P1-2）：同路径、跨分区、未声明 parent 嵌套、符号链接真实路径重叠一律报 overlap.conflict 并安全跳过', async () => {
  await withTmp(async (tmp) => {
    // 1) 不同分区（config vs assets）指向同一路径 + 未声明 parent 的嵌套路径
    const ctx = await setupRealHost(tmp, {
      'pkg-a': {
        name: 'pkg-a',
        dsh: {
          dataDirs: [
            { path: '.shared', role: 'config' },
            { path: '.nest', role: 'config' },
            { path: '.nest/sub', role: 'assets' }, // 未声明 parent → 非父子重叠
          ],
        },
      },
      'pkg-b': {
        name: 'pkg-b',
        dsh: {
          dataDirs: [
            { path: '.shared', role: 'assets' },
          ],
        },
      },
    });
    await fs.mkdir(path.join(ctx.osHomeDir!, '.shared'), { recursive: true });
    await fs.mkdir(path.join(ctx.osHomeDir!, '.nest', 'sub'), { recursive: true });
    await fs.writeFile(path.join(ctx.osHomeDir!, '.shared', 'x.txt'), 'X', 'utf8');
    await fs.writeFile(path.join(ctx.osHomeDir!, '.nest', 'a.txt'), 'A', 'utf8');
    await fs.writeFile(path.join(ctx.osHomeDir!, '.nest', 'sub', 'b.txt'), 'B', 'utf8');

    const cfgAdapter = new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 });
    const astAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });
    const cfgOut = await cfgAdapter.export(ctx, { includeSecrets: false });
    const astOut = await astAdapter.export(ctx, { includeSecrets: false });

    assert.deepEqual(cfgOut.data.files, [], '冲突区域不得被 pluginData 收集');
    assert.deepEqual(astOut.data.files, [], '冲突区域不得通过切换分区标签绕过重叠检查');
    assert.ok(cfgOut.diagnostics?.some((d) => d.code === 'overlap.conflict' && d.detail?.['reason'] === 'same-path'));
    assert.ok(cfgOut.diagnostics?.some((d) => d.code === 'overlap.conflict' && d.detail?.['reason'] === 'unlinked-nesting'));

    // 2) 符号链接/junction 导致两个不同声明路径指向同一真实目录
    const linkCtx = await setupRealHost(path.join(tmp, 'link-overlap'), {
      'pkg-real': { name: 'pkg-real', dsh: { dataDirs: [{ path: '.real-dir', role: 'config' }] } },
      'pkg-alias': { name: 'pkg-alias', dsh: { dataDirs: [{ path: '.alias-dir', role: 'assets' }] } },
    });
    const realDir = path.join(linkCtx.osHomeDir!, '.real-dir');
    await fs.mkdir(realDir, { recursive: true });
    await fs.writeFile(path.join(realDir, 'data.json'), '{"v":1}', 'utf8');
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(realDir, path.join(linkCtx.osHomeDir!, '.alias-dir'), linkType);

    const linkCfg = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 }).export(linkCtx, { includeSecrets: false });
    const linkAst = await new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 }).export(linkCtx, { includeSecrets: false });
    assert.deepEqual(linkCfg.data.files, [], '真实路径重叠双方均安全跳过');
    assert.deepEqual(linkAst.data.files, [], '符号链接别名方同样安全跳过');
    assert.ok(linkCfg.diagnostics?.some((d) => d.code === 'overlap.conflict' && d.detail?.['reason'] === 'realpath-overlap'));
  });
});

test('MVP env 路径规范化与比较（P1-1）：平台大小写、分隔符、相对路径基准、非法路径安全跳过', async () => {
  // Windows 大小写不敏感 + 反斜杠归一：等价默认路径视为未覆盖
  const winSame = normalizeEnvPath('c:\\users\\me\\.App\\', 'C:/Users/me', '.app', 'win32');
  assert.equal(winSame.kind, 'ok');
  if (winSame.kind === 'ok') assert.equal(winSame.sameAsDefault, true);

  // POSIX 大小写敏感：不同大小写视为不同路径
  const posixDiff = normalizeEnvPath('/home/me/.App', '/home/me', '.app', 'linux');
  assert.equal(posixDiff.kind, 'ok');
  if (posixDiff.kind === 'ok') assert.equal(posixDiff.sameAsDefault, false);

  // 相对路径按 baseDir 展开
  const relSame = normalizeEnvPath('.app', '/home/me', '.app', 'linux');
  assert.equal(relSame.kind, 'ok');
  if (relSame.kind === 'ok') assert.equal(relSame.sameAsDefault, true);

  // 非法路径（逃逸 / UNC / 盘符相对 / 重复分隔符）必须规范化失败
  for (const bad of ['../escape', '\\\\server\\share\\x', 'D:folder', 'a//b', '~', '/']) {
    assert.equal(normalizeEnvPath(bad, 'C:/Users/me', '.app', 'win32').kind, 'invalid', `应拒绝 ${bad}`);
  }

  // 运行时：env 规范化失败产出 position.env-invalid 且安全跳过（不回退默认 path）
  await withTmp(async (tmp) => {
    const ctx = await setupRealHost(tmp, {
      'pkg-env': {
        name: 'pkg-env',
        dsh: { dataDirs: [{ path: '.env-app', env: ['BAD_ENV_DIR'], role: 'config' }] },
      },
    });
    await fs.mkdir(path.join(ctx.osHomeDir!, '.env-app'), { recursive: true });
    await fs.writeFile(path.join(ctx.osHomeDir!, '.env-app', 'a.json'), '{}', 'utf8');
    const adapter = new PluginDataAdapter('pluginData', {
      sources: [],
      env: { BAD_ENV_DIR: '../escape-attempt' },
      declaredTtlMs: 0,
    });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(out.data.files, [], 'env 规范化失败必须安全跳过，绝不回退默认 path');
    assert.ok(out.diagnostics?.some((d) => d.code === 'position.env-invalid' && d.severity === 'error'));
  });
});

test('MVP 公共字段边界与未知字段策略（P0-2 / P1-4）：ownerDeduction/ownerConvergence/stableIdentity 不属公共声明字段', async () => {
  for (const internalKey of ['ownerDeduction', 'ownerConvergence', 'stableIdentity']) {
    const manifest = {
      name: 'pkg-internal-key',
      dsh: { dataDirs: [{ path: '.ok', [internalKey]: true }] },
    };
    // 离线严格校验必须报 unknown-key error
    const offline = await validateOffline(manifest);
    assert.equal(offline.ok, false, `离线校验必须拒绝内部字段 ${internalKey}`);
    assert.ok(offline.errors.some((e) => e.code === 'unknown-key' && e.field === internalKey));

    // 运行时有限宽容：忽略未知字段并强制产出警告，区域保留
    const runtime = parseDeclaredAreas('pkg-internal-key', manifest);
    assert.equal(runtime.areas.length, 1);
    assert.ok(runtime.warnings.some((w) => w.field === 'unknownKey' && w.value === internalKey));
  }
});

/* ================================ 6. 备份与恢复安全（P0-4） ================================ */

test('MVP 备份与恢复（P0-4）：正常跨机恢复、拦截跨分区目标路径冲突、拒绝目标符号链接/junction 写穿', async () => {
  await withTmp(async (tmp) => {
    const manifest = {
      name: 'dsh-demo',
      dsh: {
        dataDirsVersion: 1,
        dataDirs: [
          { path: '.demo', id: 'main', role: 'config' },
          { path: 'assets', parent: 'main', role: 'assets' },
        ],
      },
    };
    const srcCtx = await setupRealHost(path.join(tmp, 'src'), { 'dsh-demo': manifest });
    await fs.mkdir(path.join(srcCtx.osHomeDir!, '.demo', 'assets'), { recursive: true });
    await fs.writeFile(path.join(srcCtx.osHomeDir!, '.demo', 'cfg.json'), '{"v":1}', 'utf8');
    await fs.writeFile(path.join(srcCtx.osHomeDir!, '.demo', 'assets', 'img.bin'), 'IMG', 'utf8');

    const srcAdapters = [
      new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 }),
      new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 }),
    ];
    const zipPath = path.join(tmp, 'backup.zip');
    const exporter = new Exporter({ ctx: srcCtx, adapters: srcAdapters });
    const exp = await exporter.export({ includeSecrets: false, only: ['pluginData', 'pluginAssets'], outPath: zipPath });
    assert.ok(exp.manifest.sections.pluginData !== undefined);
    assert.ok(exp.manifest.sections.pluginAssets !== undefined);

    // 1) 正常恢复到全新目标机
    const dstCtx = await setupRealHost(path.join(tmp, 'dst'), { 'dsh-demo': manifest });
    const dstAdapters = [
      new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 }),
      new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 }),
    ];
    const importer = new Importer({ ctx: dstCtx, adapters: dstAdapters, snapshotStore: new MemSnapshotStore() });
    const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    assert.equal(plan.items.filter((i) => i.kind === 'Error').length, 0);
    const res = await importer.executeImportPlan(zipPath, plan, { confirm: true });
    assert.equal(res.ok, true);
    assert.equal(await fs.readFile(path.join(dstCtx.osHomeDir!, '.demo', 'cfg.json'), 'utf8'), '{"v":1}');
    assert.equal(await fs.readFile(path.join(dstCtx.osHomeDir!, '.demo', 'assets', 'img.bin'), 'utf8'), 'IMG');

    // 2) 目标目录被换成指向 home 外的 junction/symlink：恢复计划期即阻断，绝不写穿
    const outsideTarget = path.join(tmp, 'outside-target');
    await fs.mkdir(outsideTarget, { recursive: true });
    const evilCtx = await setupRealHost(path.join(tmp, 'evil'), { 'dsh-demo': manifest });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(outsideTarget, path.join(evilCtx.osHomeDir!, '.demo'), linkType);
    const evilImporter = new Importer({ ctx: evilCtx, adapters: dstAdapters, snapshotStore: new MemSnapshotStore() });
    const evilPlan = await evilImporter.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    assert.ok(evilPlan.items.every((i) => i.kind === 'Error'), '目标目录为链接时所有写入项必须在计划期标 Error');
    await evilImporter.executeImportPlan(zipPath, evilPlan, { confirm: true });
    assert.deepEqual(await fs.readdir(outsideTarget), [], '外部目录绝不能被写入任何字节');

    // 3) 恢复前跨分区目标路径冲突检测（直接验证 applyDuplicateTargetBlocks 在计划期阻断重复写入同一目标）
    const dupItems = [
      { adapter: 'pluginData', kind: 'Create', severity: 'info', target: { ref: '.demo/cfg.json' } },
      { adapter: 'pluginAssets', kind: 'Create', severity: 'info', target: { ref: '.demo/cfg.json' } },
    ];
    const blocked = applyDuplicateTargetBlocks(dstCtx, dupItems, zhMsg);
    assert.equal(blocked.length, 1);
    assert.ok(
      dupItems.every((i) => i.kind === 'Error' && (i as { detail?: string }).detail?.startsWith('target-conflict:')),
      `跨分区重复目标必须全部标 Error，实际：${JSON.stringify(dupItems)}`,
    );

    // 4) 恢复过程中写入失败：绝不报告虚假完整成功（ok=false 且触发回滚）
    const failCtx = await setupRealHost(path.join(tmp, 'fail-exec'), { 'dsh-demo': manifest });
    const origWrite = failCtx.homeFs!.writeFile.bind(failCtx.homeFs!);
    let writeCount = 0;
    failCtx.homeFs!.writeFile = async (rel, data, opts) => {
      writeCount += 1;
      if (writeCount === 2) throw Object.assign(new Error('simulated disk error'), { code: 'EIO' });
      return origWrite(rel, data, opts);
    };
    const failImporter = new Importer({
      ctx: failCtx,
      adapters: dstAdapters,
      snapshotStore: new MemSnapshotStore(),
    });
    const failPlan = await failImporter.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    const failRes = await failImporter.executeImportPlan(zipPath, failPlan, { confirm: true, rollbackOnError: true });
    assert.equal(failRes.ok, false, '恢复中途失败绝不可报告 ok=true');
    assert.ok(failRes.executed.some((e) => e.status === 'failed'), '失败项必须在 executed 中可见');
  });
});

/* ================================ 7. Final Hardening 六项专题测试 ================================ */

test('Hardening-1（P0 include/exclude）：精确普通名、无斜杠通配、diag/** vs diag/*、exclude 压倒 include、跨平台分隔符', async () => {
  // 1) 普通名称按区域根精确匹配：diag 不匹配 nested/diag
  assert.equal(matchesAreaPatterns(['diag'], 'diag'), true);
  assert.equal(matchesAreaPatterns(['diag'], 'diag/a.txt'), true);
  assert.equal(matchesAreaPatterns(['diag'], 'nested/diag'), false);
  assert.equal(matchesAreaPatterns(['diag'], 'nested/diag/a.txt'), false);

  // 2) 无斜杠通配按文件名任意层级匹配
  assert.equal(matchesAreaPatterns(['*.log'], 'app.log'), true);
  assert.equal(matchesAreaPatterns(['*.log'], 'a/b/c/app.log'), true);
  assert.equal(matchesAreaPatterns(['*.log'], 'a/b/app.txt'), false);

  // 3) diag/** 匹配整棵子树，diag/* 只匹配一层不跨深层
  assert.equal(matchesAreaPatterns(['diag/**'], 'diag'), true);
  assert.equal(matchesAreaPatterns(['diag/**'], 'diag/a.txt'), true);
  assert.equal(matchesAreaPatterns(['diag/**'], 'diag/sub/deep.txt'), true);
  assert.equal(matchesAreaPatterns(['diag/*'], 'diag/a.txt'), true);
  assert.equal(matchesAreaPatterns(['diag/*'], 'diag/sub/deep.txt'), false);

  // 4) Windows 与 POSIX 分隔符一致
  assert.equal(matchesAreaPatterns(['diag/**'], 'diag\\sub\\deep.txt'), true);
  assert.equal(isWithinAnyPrefix('themes\\dark\\a.css', ['themes/**']), true);

  // 5) 真实磁盘：include 支持通配符且 exclude 永远胜出
  await withTmp(async (tmp) => {
    const ctx = await setupRealHost(tmp, {
      'dsh-glob': {
        name: 'dsh-glob',
        dsh: {
          dataDirs: [{
            path: '.glob',
            role: 'config',
            include: ['themes/**', '*.json', 'nested/diag/**'],
            exclude: ['diag', '*.log', 'themes/secret.json'],
          }],
        },
      },
    });
    const root = path.join(ctx.osHomeDir!, '.glob');
    await fs.mkdir(path.join(root, 'themes', 'dark'), { recursive: true });
    await fs.mkdir(path.join(root, 'diag'), { recursive: true });
    await fs.mkdir(path.join(root, 'nested', 'diag'), { recursive: true });
    await fs.writeFile(path.join(root, 'settings.json'), '{}', 'utf8');
    await fs.writeFile(path.join(root, 'themes', 'dark', 'style.css'), 'css', 'utf8');
    await fs.writeFile(path.join(root, 'themes', 'secret.json'), 'NO', 'utf8');
    await fs.writeFile(path.join(root, 'themes', 'debug.log'), 'NO', 'utf8');
    await fs.writeFile(path.join(root, 'diag', 'dump.json'), 'NO', 'utf8');
    await fs.writeFile(path.join(root, 'nested', 'diag', 'keep.txt'), 'OK', 'utf8');

    const out = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(ctx, { includeSecrets: false });
    assert.deepEqual(
      out.data.files.map((f) => f.relativePath).sort(),
      ['.glob/nested/diag/keep.txt', '.glob/settings.json', '.glob/themes/dark/style.css'],
    );
  });
});

test('Hardening-2 & 4（P0 env 路径基准 + P1 env 数组失败策略 6 场景）', async () => {
  await withTmp(async (tmp) => {
    const manifest = {
      name: 'dsh-env-arr',
      dsh: {
        dataDirs: [
          {
            path: '.base',
            id: 'main',
            role: 'config',
            env: ['E1', 'E2'],
            children: [
              { path: 'sub', id: 'sub', role: 'assets', env: ['SUB_ENV'] },
            ],
          },
        ],
      },
    };
    const ctx = await setupRealHost(tmp, { 'dsh-env-arr': manifest });
    const osHome = ctx.osHomeDir!;
    await fs.mkdir(path.join(osHome, '.base', 'sub'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.alt1', 'custom-sub'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.alt2'), { recursive: true });
    await fs.writeFile(path.join(osHome, '.base', 'default.txt'), 'd', 'utf8');
    await fs.writeFile(path.join(osHome, '.alt1', 'one.txt'), '1', 'utf8');
    await fs.writeFile(path.join(osHome, '.alt1', 'custom-sub', 'asset.bin'), 'a', 'utf8');
    await fs.writeFile(path.join(osHome, '.alt2', 'two.txt'), '2', 'utf8');

    const run = async (env: Record<string, string | undefined>) => {
      const cfg = await new PluginDataAdapter('pluginData', { sources: [], env, declaredTtlMs: 0 })
        .export(ctx, { includeSecrets: false });
      const ast = await new PluginDataAdapter('pluginAssets', { sources: [], env, declaredTtlMs: 0 })
        .export(ctx, { includeSecrets: false });
      return { cfg, ast };
    };

    // 1) 第 1 个未设置，第 2 个合法（相对用户主目录）
    const r1 = await run({ E2: '.alt2' });
    assert.deepEqual(r1.cfg.data.files.map((f) => f.relativePath), ['.alt2/two.txt']);

    // 2) 第 1 个为空白，第 2 个合法
    const r2 = await run({ E1: '   ', E2: '.alt2' });
    assert.deepEqual(r2.cfg.data.files.map((f) => f.relativePath), ['.alt2/two.txt']);

    // 3) 两个都合法 → 取第 1 个；且有 parent 的子区域 env 相对用户主目录（.alt1/custom-sub）
    const r3 = await run({ E1: '.alt1', E2: '.alt2', SUB_ENV: '.alt1/custom-sub' });
    assert.deepEqual(r3.cfg.data.files.map((f) => f.relativePath), ['.alt1/one.txt']);
    assert.deepEqual(r3.ast.data.files.map((f) => f.relativePath), ['.alt1/custom-sub/asset.bin']);

    // 4) 第 1 个非法，第 2 个合法 → 直接跳过整个区域，绝不尝试 E2，诊断点名 E1
    const r4 = await run({ E1: '../escape', E2: '.alt2' });
    assert.deepEqual(r4.cfg.data.files, []);
    assert.ok(r4.cfg.diagnostics?.some((d) => d.code === 'position.env-invalid' && d.detail?.['env'] === 'E1'));

    // 5) 第 1 个越权（home 外未授权），第 2 个合法 → 直接跳过整个区域，诊断点名 E1
    const outsidePath = process.platform === 'win32' ? 'Z:/OutsideDir/data' : '/opt/outside-data';
    const r5 = await run({ E1: outsidePath, E2: '.alt2' });
    assert.deepEqual(r5.cfg.data.files, []);
    assert.ok(r5.cfg.diagnostics?.some((d) => d.code === 'position.not-allowed' && d.detail?.['env'] === 'E1'));

    // 6) 全部未设置 → 回退默认 path
    const r6 = await run({});
    assert.deepEqual(r6.cfg.data.files.map((f) => f.relativePath), ['.base/default.txt']);
  });
});

test('Hardening-3（P0 resolve.from 安全边界）：拒绝穿越/绝对/UNC/NUL/符号链接/junction/目录/超限/坏JSON/缺键/非法值', async () => {
  // 静态格式边界
  for (const bad of ['', '../x.json', '/etc/passwd', 'C:/x.json', 'D:x.json', '\\\\s\\sh\\x.json', '//s/sh/x.json', 'a\u0000b.json', 'a//b.json']) {
    assert.equal(normalizeResolveFrom(bad), null, `normalizeResolveFrom 必须拒绝 ${JSON.stringify(bad)}`);
  }

  await withTmp(async (tmp) => {
    const outsideDir = path.join(tmp, 'outside-cfg');
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, 'cfg.json'), JSON.stringify({ dir: '.target' }), 'utf8');

    const ctx = await setupRealHost(tmp, {
      'dsh-res-sec': {
        name: 'dsh-res-sec',
        dsh: {
          dataDirs: [
            { path: '.a1', id: 'a1', resolve: { from: '.link-dir/cfg.json', key: 'dir' } },
            { path: '.a2', id: 'a2', resolve: { from: '.dir-as-file', key: 'dir' } },
            { path: '.a3', id: 'a3', resolve: { from: '.huge.json', key: 'dir' } },
            { path: '.a4', id: 'a4', resolve: { from: '.bad.json', key: 'dir' } },
            { path: '.a5', id: 'a5', resolve: { from: '.nokey.json', key: 'missingKey' } },
            { path: '.a6', id: 'a6', resolve: { from: '.badval.json', key: 'dir' } },
            { path: '.a7', id: 'a7', resolve: { from: '.good.json', key: 'dir' } },
          ],
        },
      },
    });
    const osHome = ctx.osHomeDir!;
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(outsideDir, path.join(osHome, '.link-dir'), linkType);
    await fs.mkdir(path.join(osHome, '.dir-as-file'), { recursive: true });
    await fs.writeFile(path.join(osHome, '.huge.json'), 'x'.repeat(MAX_RESOLVE_CONFIG_BYTES + 10), 'utf8');
    await fs.writeFile(path.join(osHome, '.bad.json'), '{not-json', 'utf8');
    await fs.writeFile(path.join(osHome, '.nokey.json'), JSON.stringify({ other: 'x' }), 'utf8');
    await fs.writeFile(path.join(osHome, '.badval.json'), JSON.stringify({ dir: '../escape' }), 'utf8');
    await fs.writeFile(path.join(osHome, '.good.json'), JSON.stringify({ dir: '.resolved-ok' }), 'utf8');
    await fs.mkdir(path.join(osHome, '.resolved-ok'), { recursive: true });
    await fs.writeFile(path.join(osHome, '.resolved-ok', 'ok.txt'), 'OK', 'utf8');

    const out = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(ctx, { includeSecrets: false });
    const codes = new Set((out.diagnostics ?? []).map((d) => d.code));
    assert.ok(codes.has('resolve.unsafe-path'), 'junction 祖先目录必须被 resolve.unsafe-path 拒绝');
    assert.ok(codes.has('resolve.not-regular'), '目录充当配置文件必须报 resolve.not-regular');
    assert.ok(codes.has('resolve.too-large'), '超过 64 KiB 必须报 resolve.too-large');
    assert.ok(codes.has('resolve.bad-json'), '坏 JSON 必须报 resolve.bad-json');
    assert.ok(codes.has('resolve.key-absent'), '缺 key 必须报 resolve.key-absent');
    assert.ok(codes.has('resolve.invalid-value'), '非法 key 值必须报 resolve.invalid-value');
    assert.ok(out.data.files.some((f) => f.relativePath === '.resolved-ok/ok.txt'), '合法配置文件正常解析');
  });
});

test('Hardening-5（P1 非父子重叠边界）：不存在同路径、A-B-C 冲突链顺序无关、ENOENT vs 非 ENOENT 不可验证错误', () => {
  const mk = (id: string, relPath: string, role: 'config' | 'assets' | 'cache' = 'config'): PluginDataSource => ({
    id: `declared:${id}`,
    packages: [id],
    evidence: 'documented',
    areas: [{ root: 'osHome', relPath, role }],
  });

  // 1) A-B、B-C 冲突链：无论声明顺序如何，结果完全一致
  const sA = mk('pkg-a', '.chain');
  const sB = mk('pkg-b', '.chain/mid', 'assets');
  const sC = mk('pkg-c', '.chain/mid/leaf', 'cache');
  const rForward = detectNonParentOverlaps([sA, sB, sC]);
  const rReverse = detectNonParentOverlaps([sC, sB, sA]);
  assert.deepEqual(
    rForward.conflicts.map((c) => `${c.sourceId}:${c.reason}`).sort(),
    rReverse.conflicts.map((c) => `${c.sourceId}:${c.reason}`).sort(),
    '冲突链结果不得依赖声明数组顺序',
  );
  assert.equal(rForward.conflictAreas.size, 3, 'A-B-C 整条冲突链全部跳过');

  // 2) ENOENT（real=null）对不重叠路径不产生误报；非 ENOENT 错误判 realpath-unverifiable 安全跳过
  const sOk = mk('pkg-ok', '.nonexistent-a');
  const sErr = mk('pkg-err', '.unreadable-b');
  const resErr = detectNonParentOverlaps([sOk, sErr], (area) => (
    area.relPath === '.unreadable-b' ? { ok: false, reason: 'EACCES' } : { ok: true, real: null }
  ));
  assert.equal(resErr.conflictAreas.has(sOk.areas[0]!), false, 'ENOENT 且词法不重叠不报错');
  assert.equal(resErr.conflictAreas.has(sErr.areas[0]!), true, 'EACCES 不可验证必须安全跳过');
  assert.equal(resErr.conflicts[0]?.reason, 'realpath-unverifiable');
});

test('Hardening-6（P1 区域数量超限确定性截断）：按 packageName 字典序 + 包内原序截断并逐包产出诊断', async () => {
  await withTmp(async (tmp) => {
    const mkAreas = (prefix: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ path: `${prefix}/a-${String(i).padStart(3, '0')}`, role: 'config' }));

    // 故意按倒序（z → a）写入 dependencies，验证截断顺序只认 packageName 字典序
    const plugins: Record<string, unknown> = {
      'pkg-z': { name: 'pkg-z', dsh: { dataDirs: mkAreas('.z', 110) } },
      'pkg-f': { name: 'pkg-f', dsh: { dataDirs: mkAreas('.f', 100) } },
      'pkg-e': { name: 'pkg-e', dsh: { dataDirs: mkAreas('.e', 100) } },
      'pkg-d': { name: 'pkg-d', dsh: { dataDirs: mkAreas('.d', 100) } },
      'pkg-c': { name: 'pkg-c', dsh: { dataDirs: mkAreas('.c', 100) } },
      'pkg-b': { name: 'pkg-b', dsh: { dataDirs: mkAreas('.b', 100) } },
      'pkg-a': { name: 'pkg-a', dsh: { dataDirs: mkAreas('.a', 105) } }, // 单包超 100 → 截 5
    };
    const ctx = await setupRealHost(tmp, plugins);
    const scanned = await scanDeclaredDataSources(ctx);

    // a, b, c, d, e 各取 100 = 500 满额；f 全截 100；z 单包截 10 + 全局截 100 = 110
    assert.deepEqual(
      scanned.sources.map((s) => s.packages[0]),
      ['pkg-a', 'pkg-b', 'pkg-c', 'pkg-d', 'pkg-e'],
      '必须严格按 packageName 码点字典序保留前 500 个区域',
    );
    assert.equal(scanned.sources[0]!.areas.length, MAX_DECLARED_AREAS_PER_PACKAGE);
    assert.equal(scanned.sources[0]!.areas[0]!.relPath, '.a/a-000', '包内严格保留原始数组顺序');
    assert.equal(
      scanned.sources.reduce((sum, s) => sum + s.areas.length, 0),
      MAX_TOTAL_DECLARED_AREAS,
    );
    assert.deepEqual(scanned.truncatedPackages, [
      { packageName: 'pkg-a', truncated: 5 },
      { packageName: 'pkg-f', truncated: 100 },
      { packageName: 'pkg-z', truncated: 110 },
    ]);

    const out = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(ctx, { includeSecrets: false });
    const capDiags = (out.diagnostics ?? []).filter((d) => d.code === 'declaration.area-cap-exceeded');
    assert.deepEqual(
      capDiags.map((d) => [d.packageName, d.detail?.['truncated']]),
      [['pkg-a', 5], ['pkg-f', 100], ['pkg-z', 110]],
      '每个被截断的插件都必须产出结构化诊断并带精确截断条数',
    );
  });
});

/* ================================ 8. 最终语义修复三项专题测试 ================================ */

test('Final-1（P0 glob 真实目录树）：diag/* 与 diag/** 收集结果不同，include 与 exclude 行为完全一致', async () => {
  await withTmp(async (tmp) => {
    const seedTree = async (base: string) => {
      await fs.mkdir(path.join(base, 'diag', 'nested', 'deep'), { recursive: true });
      await fs.mkdir(path.join(base, 'sub', 'tmp'), { recursive: true });
      await fs.writeFile(path.join(base, 'keep.txt'), 'k', 'utf8');
      await fs.writeFile(path.join(base, 'diag', 'root.txt'), 'r', 'utf8');
      await fs.writeFile(path.join(base, 'diag', 'nested', 'child.txt'), 'c', 'utf8');
      await fs.writeFile(path.join(base, 'diag', 'nested', 'deep', 'secret.txt'), 's', 'utf8');
      await fs.writeFile(path.join(base, 'sub', 'tmp', 'junk.bin'), 'j', 'utf8');
    };

    const runCase = async (name: string, area: Record<string, unknown>) => {
      const ctx = await setupRealHost(path.join(tmp, name), {
        [name]: { name, dsh: { dataDirs: [area] } },
      });
      await seedTree(path.join(ctx.osHomeDir!, '.g'));
      const out = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
        .export(ctx, { includeSecrets: false });
      return out.data.files.map((f) => f.relativePath).sort();
    };

    // exclude: ['diag/*'] 只排除直接子级 root.txt，不递归排除 nested/child.txt 与 nested/deep/secret.txt
    assert.deepEqual(await runCase('ex-star', { path: '.g', exclude: ['diag/*'] }), [
      '.g/diag/nested/child.txt',
      '.g/diag/nested/deep/secret.txt',
      '.g/keep.txt',
      '.g/sub/tmp/junk.bin',
    ]);

    // exclude: ['diag/**'] 排除 diag 目录及整个子树
    assert.deepEqual(await runCase('ex-globstar', { path: '.g', exclude: ['diag/**'] }), [
      '.g/keep.txt',
      '.g/sub/tmp/junk.bin',
    ]);

    // exclude: ['**/tmp/**'] 排除任意层级 tmp 目录及子树
    assert.deepEqual(await runCase('ex-tmp', { path: '.g', exclude: ['**/tmp/**'] }), [
      '.g/diag/nested/child.txt',
      '.g/diag/nested/deep/secret.txt',
      '.g/diag/root.txt',
      '.g/keep.txt',
    ]);

    // include: ['diag/*'] 与 include: ['diag/**'] 同样严格区分直接子级与整棵子树
    assert.deepEqual(await runCase('in-star', { path: '.g', include: ['diag/*'] }), [
      '.g/diag/root.txt',
    ]);
    assert.deepEqual(await runCase('in-globstar', { path: '.g', include: ['diag/**'] }), [
      '.g/diag/nested/child.txt',
      '.g/diag/nested/deep/secret.txt',
      '.g/diag/root.txt',
    ]);

    // 普通目录名 diag（无通配符）：include 与 exclude 均只命中区域根下 diag 及其整棵子树，不命中 sub/diag
    const plainCtx = await setupRealHost(path.join(tmp, 'plain-dir'), {
      'plain-in': { name: 'plain-in', dsh: { dataDirs: [{ path: '.p', include: ['diag'] }] } },
    });
    const pBase = path.join(plainCtx.osHomeDir!, '.p');
    await seedTree(pBase);
    await fs.mkdir(path.join(pBase, 'sub', 'diag'), { recursive: true });
    await fs.writeFile(path.join(pBase, 'sub', 'diag', 'other.txt'), 'o', 'utf8');
    await fs.writeFile(path.join(pBase, 'top.log'), 'l1', 'utf8');
    await fs.writeFile(path.join(pBase, 'diag', 'nested', 'deep.log'), 'l2', 'utf8');

    const plainInOut = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(plainCtx, { includeSecrets: false });
    assert.deepEqual(
      plainInOut.data.files.map((f) => f.relativePath).sort(),
      ['.p/diag/nested/child.txt', '.p/diag/nested/deep.log', '.p/diag/nested/deep/secret.txt', '.p/diag/root.txt'],
      'include: ["diag"] 递归包含根下 diag 全部后代，不包含 sub/diag 或顶层文件',
    );

    // *.log 在最终收集结果中覆盖任意层级文件
    const logCtx = await setupRealHost(path.join(tmp, 'log-glob'), {
      'log-in': { name: 'log-in', dsh: { dataDirs: [{ path: '.p', include: ['*.log'] }] } },
    });
    const lBase = path.join(logCtx.osHomeDir!, '.p');
    await seedTree(lBase);
    await fs.writeFile(path.join(lBase, 'top.log'), 'l1', 'utf8');
    await fs.writeFile(path.join(lBase, 'diag', 'nested', 'deep.log'), 'l2', 'utf8');
    const logOut = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(logCtx, { includeSecrets: false });
    assert.deepEqual(
      logOut.data.files.map((f) => f.relativePath).sort(),
      ['.p/diag/nested/deep.log', '.p/top.log'],
      '*.log 按文件名在任意层级命中',
    );
  });
});

test('Final-2（P0 resolve 安全失败不回退 + ~/ / 裸 ~ / ~user 三端一致）', async () => {
  // 1) ~/ 允许，裸 ~ 与 ~user 在 Schema / 离线校验器 / 运行时三端统一拒绝
  const schemaRaw = JSON.parse(
    await fs.readFile(path.resolve('docs/contracts/plugin-data-declaration.schema.json'), 'utf8'),
  ) as { $defs: { ResolveConfig: { oneOf: Array<{ properties?: { from?: { pattern: string } } }> } } };
  const fromRe = new RegExp(schemaRaw.$defs.ResolveConfig.oneOf[0]!.properties!.from!.pattern);

  assert.equal(fromRe.test('~/app/config.json'), true);
  assert.equal(normalizeResolveFrom('~/app/config.json'), '~/app/config.json');
  assert.equal((await validateOffline({ name: 'p', dsh: { dataDirs: [{ path: '.p', resolve: { from: '~/app/config.json', key: 'k' } }] } })).ok, true);

  for (const bad of ['~', '~/', '~user/config.json', '~alice/cfg.json']) {
    assert.equal(fromRe.test(bad), false, `Schema 必须拒绝 ${bad}`);
    assert.equal(normalizeResolveFrom(bad), null, `Runtime 必须拒绝 ${bad}`);
    const off = await validateOffline({ name: 'p', dsh: { dataDirs: [{ path: '.p', resolve: { from: bad, key: 'k' } }] } });
    assert.equal(off.ok, false, `Offline validator 必须拒绝 ${bad}`);
  }

  // 2) 安全边界失败（junction 祖先目录）绝不静默回退到 path，普通失败（missing）正常回退 path
  await withTmp(async (tmp) => {
    const outsideDir = path.join(tmp, 'outside-res');
    await fs.mkdir(outsideDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, 'cfg.json'), JSON.stringify({ dir: '.should-not-read' }), 'utf8');

    const ctx = await setupRealHost(tmp, {
      'dsh-res-policy': {
        name: 'dsh-res-policy',
        dsh: {
          dataDirs: [
            { path: '.unsafe-default', id: 'u', resolve: { from: '.junc/cfg.json', key: 'dir' } },
            { path: '.normal-default', id: 'n', resolve: { from: '.missing.json', key: 'dir' } },
          ],
        },
      },
    });
    const osHome = ctx.osHomeDir!;
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(outsideDir, path.join(osHome, '.junc'), linkType);
    // 两个默认 path 下都放真实文件，验证安全失败不会回退收集 .unsafe-default
    await fs.mkdir(path.join(osHome, '.unsafe-default'), { recursive: true });
    await fs.mkdir(path.join(osHome, '.normal-default'), { recursive: true });
    await fs.writeFile(path.join(osHome, '.unsafe-default', 'nope.txt'), 'NO', 'utf8');
    await fs.writeFile(path.join(osHome, '.normal-default', 'ok.txt'), 'OK', 'utf8');

    const out = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(ctx, { includeSecrets: false });
    assert.deepEqual(
      out.data.files.map((f) => f.relativePath),
      ['.normal-default/ok.txt'],
      '安全失败绝不回退默认 path，普通 missing 失败正常回退默认 path',
    );
    assert.ok(out.diagnostics?.some((d) => d.code === 'resolve.unsafe-path' && d.severity === 'error'));
    assert.ok(out.diagnostics?.some((d) => d.code === 'resolve.missing' && d.severity === 'warning'));
  });
});

test('Final-3（P1 env 空数组 / 非字符串元素 / 全未设置 / 全空白 / 无 env 均继续执行 resolve）', async () => {
  await withTmp(async (tmp) => {
    const runEnvCase = async (name: string, envDecl: unknown, runtimeEnv: Record<string, string | undefined>) => {
      const area: Record<string, unknown> = {
        path: '.fallback',
        role: 'config',
        resolve: { from: '.cfg.json', key: 'dir' },
      };
      if (envDecl !== undefined) area.env = envDecl;
      const ctx = await setupRealHost(path.join(tmp, name), {
        [name]: { name, dsh: { dataDirs: [area] } },
      });
      const osHome = ctx.osHomeDir!;
      await fs.writeFile(path.join(osHome, '.cfg.json'), JSON.stringify({ dir: '.from-resolve' }), 'utf8');
      await fs.mkdir(path.join(osHome, '.from-resolve'), { recursive: true });
      await fs.writeFile(path.join(osHome, '.from-resolve', 'r.txt'), 'R', 'utf8');
      const out = await new PluginDataAdapter('pluginData', { sources: [], env: runtimeEnv, declaredTtlMs: 0 })
        .export(ctx, { includeSecrets: false });
      return out;
    };

    // 空数组 -> 继续 resolve
    const emptyArr = await runEnvCase('env-empty-arr', [], {});
    assert.deepEqual(emptyArr.data.files.map((f) => f.relativePath), ['.from-resolve/r.txt']);

    // 非字符串元素 -> 跳过非字符串并产出诊断，继续 resolve
    const nonStr = await runEnvCase('env-non-str', [123, null], {});
    assert.deepEqual(nonStr.data.files.map((f) => f.relativePath), ['.from-resolve/r.txt']);
    assert.ok(nonStr.diagnostics?.some((d) => d.code === 'declaration.pattern-ignored' && d.field === 'env'));

    // 全未设置 / 全空白 -> 继续 resolve
    const allBlank = await runEnvCase('env-all-blank', ['UNSET_A', 'BLANK_B'], { BLANK_B: '   ' });
    assert.deepEqual(allBlank.data.files.map((f) => f.relativePath), ['.from-resolve/r.txt']);

    // 未声明 env -> 正常执行 resolve
    const noEnv = await runEnvCase('env-none', undefined, {});
    assert.deepEqual(noEnv.data.files.map((f) => f.relativePath), ['.from-resolve/r.txt']);
  });
});

test('P0-2 & P0-7 结构化扫描诊断：required 缺失、区域根符号链接与目录不可读均产出机器可读诊断', async () => {
  await withTmp(async (tmp) => {
    const outsideDir = path.join(tmp, 'outside-root');
    await fs.mkdir(outsideDir, { recursive: true });
    const ctx = await setupRealHost(tmp, {
      'dsh-scan-diag': {
        name: 'dsh-scan-diag',
        dsh: {
          dataDirs: [
            { path: '.missing-req', id: 'req', required: true },
            { path: '.link-root', id: 'lnk' },
            { path: '.unreadable-dir', id: 'unr' },
          ],
        },
      },
    });
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    await fs.symlink(outsideDir, path.join(ctx.osHomeDir!, '.link-root'), linkType);
    await fs.mkdir(path.join(ctx.osHomeDir!, '.unreadable-dir'), { recursive: true });

    const origList = ctx.homeFs!.listRecursiveDetailed!.bind(ctx.homeFs!);
    ctx.homeFs!.listRecursiveDetailed = async (dir, opts) => {
      if (dir === '.unreadable-dir') throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
      return origList(dir, opts);
    };

    const out = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(ctx, { includeSecrets: false });
    const byCode = new Map((out.diagnostics ?? []).map((d) => [d.code, d]));
    assert.equal(byCode.get('area.required-missing')?.severity, 'warning');
    assert.equal(byCode.get('area.required-missing')?.packageName, 'dsh-scan-diag');
    assert.equal(byCode.get('area.required-missing')?.areaId, 'req');
    assert.equal(byCode.get('scan.unsafe-path')?.severity, 'error');
    assert.equal(byCode.get('scan.unsafe-path')?.areaId, 'lnk');
    assert.equal(byCode.get('scan.unreadable')?.severity, 'error');
    assert.equal(byCode.get('scan.unreadable')?.areaId, 'unr');
  });
});

/** 为 allowOutsideHome 端到端测试挑选一个非禁区、可写、位于模拟 osHome 之外的真实临时目录 */
async function withNonForbiddenOutsideDir(
  osHome: string,
  fn: (outsideBase: string) => Promise<void>,
): Promise<void> {
  const candidates = [
    os.tmpdir(),
    ...(process.platform !== 'win32' ? ['/tmp'] : []),
    path.join(process.cwd(), '.tmp'),
  ];
  let chosenParent: string | null = null;
  for (const cand of candidates) {
    try {
      await fs.mkdir(cand, { recursive: true });
      const real = await fs.realpath(cand);
      const probe = path.join(real, 'dcm-outside-probe');
      if (!isForbiddenAbsolutePath(probe, osHome)) {
        chosenParent = real;
        break;
      }
    } catch {
      // 尝试下一个候选
    }
  }
  assert.ok(chosenParent !== null, '应能找到非系统禁区的临时目录用于 allowOutsideHome 实盘测试');
  const outsideBase = await fs.mkdtemp(path.join(chosenParent, 'dcm-outside-'));
  try {
    await fn(outsideBase);
  } finally {
    await fs.rm(outsideBase, { recursive: true, force: true });
  }
}

function attachAbsoluteFsOf(ctx: HostContext): HostContext {
  const osHome = ctx.osHomeDir ?? os.homedir();
  const cache = new Map<string, FileSystemFacade>();
  ctx.absoluteFsOf = (absRootDir: string): FileSystemFacade | undefined => {
    if (isForbiddenAbsolutePath(absRootDir, osHome)) return undefined;
    const root = path.resolve(absRootDir);
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    let facade = cache.get(key);
    if (facade === undefined) {
      facade = realDiskFacade(root);
      cache.set(key, facade);
    }
    return facade;
  };
  return ctx;
}

test('allowOutsideHome 端到端：主目录外真实目录的导出、ZIP 打包、恢复、快照与回滚全链路', async () => {
  await withTmp(async (tmp) => {
    const manifest = {
      'dsh-outside-demo': {
        name: 'dsh-outside-demo',
        dsh: {
          dataDirsVersion: 1,
          dataDirs: [
            {
              path: '.outside-default',
              id: 'external-media',
              role: 'assets',
              allowOutsideHome: true,
              resolve: { from: '~/.outside-demo/config.json', key: 'mediaDir' },
              exclude: ['*.tmp'],
            },
          ],
        },
      },
    };
    const srcCtx = attachAbsoluteFsOf(await setupRealHost(path.join(tmp, 'src'), manifest));
    await withNonForbiddenOutsideDir(srcCtx.osHomeDir!, async (outsideBase) => {
      const extDir = path.join(outsideBase, 'media');
      const linkTarget = path.join(outsideBase, 'secret-outside');
      await fs.mkdir(path.join(extDir, 'sub'), { recursive: true });
      await fs.mkdir(linkTarget, { recursive: true });
      await fs.writeFile(path.join(extDir, 'hero.png'), 'IMG-V1', 'utf8');
      await fs.writeFile(path.join(extDir, 'sub', 'clip.mp4'), 'CLIP-V1', 'utf8');
      await fs.writeFile(path.join(extDir, 'scratch.tmp'), 'TEMP', 'utf8');
      await fs.writeFile(path.join(extDir, 'token.json'), 'SECRET', 'utf8');
      await fs.writeFile(path.join(linkTarget, 'leak.txt'), 'LEAK', 'utf8');
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      await fs.symlink(linkTarget, path.join(extDir, 'linked'), linkType);

      // 写入 resolve 指向的配置文件
      await fs.mkdir(path.join(srcCtx.osHomeDir!, '.outside-demo'), { recursive: true });
      await fs.writeFile(
        path.join(srcCtx.osHomeDir!, '.outside-demo', 'config.json'),
        JSON.stringify({ mediaDir: extDir }),
        'utf8',
      );

      // 1) 真实 Exporter 导出并打包成 ZIP
      const zipPath = path.join(tmp, 'outside-backup.zip');
      const srcAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });
      const exported = await new Exporter({ ctx: srcCtx, adapters: [srcAdapter] }).export({
        only: ['pluginAssets'],
        includeSecrets: false,
        outPath: zipPath,
      });
      assert.ok(exported.manifest.sections.pluginAssets !== undefined, 'pluginAssets 分区应产出');
      const exportedPreview = await srcAdapter.export(srcCtx, { includeSecrets: false });
      const exportedPaths = exportedPreview.data.files.map((f) => f.relativePath).sort();
      assert.equal(exportedPaths.length, 2, '只应导出 2 个合法文件（排除 *.tmp、token.json、junction）');
      assert.ok(exportedPaths.every((p) => p.startsWith('//')), '外部路径 ref 必须带 // 前缀');
      assert.ok(exportedPaths.some((p) => p.endsWith('/hero.png')));
      assert.ok(exportedPaths.some((p) => p.endsWith('/sub/clip.mp4')));

      // 2) 修改外部目录内容（模拟已有旧文件 + 缺失新文件），用 Importer 恢复并验证快照 + 回滚
      await fs.writeFile(path.join(extDir, 'hero.png'), 'IMG-LOCAL-OLD', 'utf8');
      await fs.rm(path.join(extDir, 'sub', 'clip.mp4'));

      const dstAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });
      const snapshotStore = new MemSnapshotStore();
      const importer = new Importer({ ctx: srcCtx, adapters: [dstAdapter], snapshotStore });
      const initialPlan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
      assert.equal(initialPlan.items.filter((i) => i.kind === 'Error').length, 0, '同路径恢复不应有 Error');
      assert.equal(initialPlan.items.filter((i) => i.kind === 'Conflict').length, 1, '已修改文件应判 Conflict');
      assert.equal(initialPlan.items.filter((i) => i.kind === 'Create').length, 1, '缺失文件应判 Create');

      const resolutions = Object.fromEntries(
        initialPlan.items.filter((i) => i.kind === 'Conflict').map((i) => [i.id, 'useImported' as const]),
      );
      const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions, pathMappings: [] });
      const result = await importer.executeImportPlan(zipPath, plan, {
        confirm: true,
        rollbackOnError: true,
      });
      assert.equal(result.ok, true, '恢复执行应成功');
      assert.equal(await fs.readFile(path.join(extDir, 'hero.png'), 'utf8'), 'IMG-V1', '冲突文件应已覆盖为包内值');
      assert.equal(await fs.readFile(path.join(extDir, 'sub', 'clip.mp4'), 'utf8'), 'CLIP-V1', '缺失文件应已创建');
      assert.ok(result.snapshotId, '应生成导入前快照');

      // 3) 对外部目录执行回滚：已有文件恢复原字节，新建文件被清理
      const snap = await snapshotStore.load(result.snapshotId);
      assert.ok(snap !== null);
      const rb = await rollback({ ctx: srcCtx, snapshot: snap, store: snapshotStore });
      assert.equal(rb.full, true, '外部目录回滚应全部成功');
      assert.deepEqual(rb.failed, [], '外部目录回滚不应有失败项');
      assert.equal(await fs.readFile(path.join(extDir, 'hero.png'), 'utf8'), 'IMG-LOCAL-OLD', '回滚应还原覆盖前原值');
      await assert.rejects(fs.access(path.join(extDir, 'sub', 'clip.mp4')), '回滚应删除导入新建的文件');

      // 4) 跨机路径不同：目标机 resolve 指向另一外部目录 → 计划期 Error，零写入
      const otherExtDir = path.join(outsideBase, 'other-media');
      await fs.mkdir(otherExtDir, { recursive: true });
      const otherCtx = attachAbsoluteFsOf(await setupRealHost(path.join(tmp, 'other'), manifest));
      await fs.mkdir(path.join(otherCtx.osHomeDir!, '.outside-demo'), { recursive: true });
      await fs.writeFile(
        path.join(otherCtx.osHomeDir!, '.outside-demo', 'config.json'),
        JSON.stringify({ mediaDir: otherExtDir }),
        'utf8',
      );
      const otherAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });
      const otherImporter = new Importer({ ctx: otherCtx, adapters: [otherAdapter], snapshotStore: new MemSnapshotStore() });
      const otherPlan = await otherImporter.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
      assert.equal(otherPlan.items.length, 2);
      assert.ok(
        otherPlan.items.every((i) => i.kind === 'Error'),
        '目标机外部路径与包内路径不一致时必须全部判 Error 拒绝写入',
      );
      await otherImporter.executeImportPlan(zipPath, otherPlan, { confirm: true });
      assert.deepEqual(await fs.readdir(otherExtDir), [], '不同路径的目标目录不得写入任何字节');

      // 5) 旧宿主（未提供 absoluteFsOf）：安全降级跳过并告警，不崩溃也不落回 homeFs
      const legacyCtx = await setupRealHost(path.join(tmp, 'legacy'), manifest);
      await fs.mkdir(path.join(legacyCtx.osHomeDir!, '.outside-demo'), { recursive: true });
      await fs.writeFile(
        path.join(legacyCtx.osHomeDir!, '.outside-demo', 'config.json'),
        JSON.stringify({ mediaDir: extDir }),
        'utf8',
      );
      const legacyOut = await new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 })
        .export(legacyCtx, { includeSecrets: false });
      assert.deepEqual(legacyOut.data.files, [], '旧宿主无 absoluteFsOf 时必须零收集');
      assert.ok(legacyOut.warnings.length > 0, '旧宿主必须明确输出通道不支持告警');
    });
  });
});

test('allowOutsideHome 安全边界：外部区域根为符号链接/junction 或命中系统禁区一律拒绝', async () => {
  await withTmp(async (tmp) => {
    const manifest = {
      'dsh-outside-sec': {
        name: 'dsh-outside-sec',
        dsh: {
          dataDirsVersion: 1,
          dataDirs: [
            {
              path: '.fallback-a',
              id: 'linked-ext',
              role: 'config',
              allowOutsideHome: true,
              env: ['EXT_LINK_DIR'],
            },
            {
              path: '.fallback-b',
              id: 'forbidden-ext',
              role: 'config',
              allowOutsideHome: true,
              env: ['EXT_FORBIDDEN_DIR'],
            },
          ],
        },
      },
    };
    const ctx = attachAbsoluteFsOf(await setupRealHost(tmp, manifest));
    await withNonForbiddenOutsideDir(ctx.osHomeDir!, async (outsideBase) => {
      const realDir = path.join(outsideBase, 'real-target');
      const linkRoot = path.join(outsideBase, 'link-root');
      await fs.mkdir(realDir, { recursive: true });
      await fs.writeFile(path.join(realDir, 'a.txt'), 'NO', 'utf8');
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      await fs.symlink(realDir, linkRoot, linkType);

      const forbiddenDir = process.platform === 'win32' ? 'C:/Windows/Temp' : '/etc/dsh-test';
      const out = await new PluginDataAdapter('pluginData', {
        sources: [],
        env: { EXT_LINK_DIR: linkRoot, EXT_FORBIDDEN_DIR: forbiddenDir },
        declaredTtlMs: 0,
      }).export(ctx, { includeSecrets: false });

      assert.deepEqual(out.data.files, [], '符号链接区域根与系统禁区均必须零收集');
      const codes = new Set((out.diagnostics ?? []).map((d) => d.code));
      assert.ok(codes.has('scan.unsafe-path'), '符号链接/junction 外部区域根必须产出 scan.unsafe-path');
      assert.ok(codes.has('position.forbidden'), '系统禁区必须产出 position.forbidden');
    });
  });
});

/* ================================ 10. 审计整改回归（AUD-01 ~ AUD-15） ================================ */

test('AUD-01 & AUD-02：osHome 保留名目录、单文件 absolute 区域导入成功，且离线 restore 真正还原 osHome 与 absolute 快照', async () => {
  await withTmp(async (tmp) => {
    const srcManifest = {
      'dsh-aud01': {
        name: 'dsh-aud01',
        dsh: {
          dataDirsVersion: 1,
          dataDirs: [
            { path: 'sessions', id: 'user-sessions', role: 'config' },
            {
              path: '.single-fallback',
              id: 'single-ext',
              role: 'config',
              allowOutsideHome: true,
              env: ['AUD01_SINGLE_FILE'],
            },
          ],
        },
      },
    };
    const srcCtx = attachAbsoluteFsOf(await setupRealHost(path.join(tmp, 'src'), srcManifest));
    const dstCtx = attachAbsoluteFsOf(await setupRealHost(path.join(tmp, 'dst'), srcManifest));

    await withNonForbiddenOutsideDir(srcCtx.osHomeDir!, async (outsideBase) => {
      const extFile = path.join(outsideBase, 'single-state.json');
      await fs.writeFile(extFile, '{"v":"exported"}', 'utf8');
      await fs.mkdir(path.join(srcCtx.osHomeDir!, 'sessions'), { recursive: true });
      await fs.writeFile(path.join(srcCtx.osHomeDir!, 'sessions', 'keep.json'), '{"s":"exported"}', 'utf8');

      // 目标机先放旧文件，验证冲突覆盖 + 离线 restore 还原
      await fs.mkdir(path.join(dstCtx.osHomeDir!, 'sessions'), { recursive: true });
      await fs.writeFile(path.join(dstCtx.osHomeDir!, 'sessions', 'keep.json'), '{"s":"before"}', 'utf8');
      // 1) 导出
      const zipPath = path.join(tmp, 'aud01.zip');
      const srcAdapter = new PluginDataAdapter('pluginData', {
        sources: [],
        env: { AUD01_SINGLE_FILE: extFile },
        declaredTtlMs: 0,
      });
      await new Exporter({ ctx: srcCtx, adapters: [srcAdapter] }).export({
        only: ['pluginData'],
        includeSecrets: false,
        outPath: zipPath,
      });

      // 修改外部文件为目标机旧值，模拟目标机原状态
      await fs.writeFile(extFile, '{"v":"before"}', 'utf8');

      // 2) 导入（使用 FileSnapshotStore 落盘真实快照，供离线 restore 验证）
      const snapshotsDir = path.join(tmp, 'snapshots');
      const snapStore = new FileSnapshotStore({ dir: snapshotsDir });
      const dstAdapter = new PluginDataAdapter('pluginData', {
        sources: [],
        env: { AUD01_SINGLE_FILE: extFile },
        declaredTtlMs: 0,
      });
      const importer = new Importer({ ctx: dstCtx, adapters: [dstAdapter], snapshotStore: snapStore });
      const initialPlan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
      assert.equal(initialPlan.items.filter((i) => i.kind === 'Error').length, 0, 'osHome sessions 与单文件 absolute 均应通过计划期校验');
      const resolutions = Object.fromEntries(
        initialPlan.items.filter((i) => i.kind === 'Conflict').map((i) => [i.id, 'useImported' as const]),
      );
      const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions, pathMappings: [] });
      const exec = await importer.executeImportPlan(zipPath, plan, { confirm: true });
      assert.equal(exec.ok, true, 'AUD-01：osHome 保留名目录与单文件 absolute 区域必须成功写入');
      assert.equal(await fs.readFile(path.join(dstCtx.osHomeDir!, 'sessions', 'keep.json'), 'utf8'), '{"s":"exported"}');
      assert.equal(await fs.readFile(extFile, 'utf8'), '{"v":"exported"}');

      // 3) AUD-02：离线 planRestore + restore 必须真正还原 osHome 与 absolute，而不是 fileSkipEscape
      const snapId = exec.snapshotId!;
      const snapDir = path.join(snapshotsDir, snapId);
      const rPlan = await planRestore({
        snapshotDir: snapDir,
        homeDir: dstCtx.homeDir,
        osHomeDir: dstCtx.osHomeDir,
        profile: 'web',
      });
      assert.equal(rPlan.summary.fileRestores, 2, 'AUD-02：osHome 与 absolute 两条文件快照均应生成 fileRestore');
      const rReport = await restore({
        snapshotDir: snapDir,
        homeDir: dstCtx.homeDir,
        osHomeDir: dstCtx.osHomeDir,
        profile: 'web',
        pluginUninstaller: async () => ({ ok: true }),
      });
      assert.deepEqual(rReport.failed, [], '离线 restore 不应有失败项');
      assert.equal(await fs.readFile(path.join(dstCtx.osHomeDir!, 'sessions', 'keep.json'), 'utf8'), '{"s":"before"}');
      assert.equal(await fs.readFile(extFile, 'utf8'), '{"v":"before"}');
    });
  });
});

test('AUD-03：env 指向用户主目录本身不得静默回退默认 path，且拒绝 ~user 模糊写法', async () => {
  const tildeUser = normalizeEnvPath('~alice/data', 'C:/Users/me', '.p', 'win32');
  assert.equal(tildeUser.kind, 'invalid', '~user 必须判非法');

  await withTmp(async (tmp) => {
    const ctx = await setupRealHost(tmp, {
      'dsh-aud03': {
        name: 'dsh-aud03',
        dsh: {
          dataDirs: [{ path: '.fallback', env: ['AUD03_HOME_SELF'] }],
        },
      },
    });
    await fs.mkdir(path.join(ctx.osHomeDir!, '.fallback'), { recursive: true });
    await fs.writeFile(path.join(ctx.osHomeDir!, '.fallback', 'a.json'), '{}', 'utf8');

    const adapter = new PluginDataAdapter('pluginData', {
      sources: [],
      env: { AUD03_HOME_SELF: ctx.osHomeDir! },
      declaredTtlMs: 0,
    });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.deepEqual(out.data.files, [], 'env 指向 osHome 本身时绝不可静默回退默认 path');
    assert.ok(
      (out.diagnostics ?? []).some((d) => d.code === 'position.env-invalid'),
      '必须产出 position.env-invalid 诊断',
    );
  });
});

test('AUD-04 / AUD-07 / AUD-10 / AUD-11 / AUD-12：结构丢弃、三端门禁顺序与严格校验、glob 拒绝、resolve 与 absolute cache 洞', async () => {
  // AUD-04：invalid-children 必须丢弃父区域（不得留在 areas 中）
  const badChildren = parseDeclaredAreas('pkg-aud04', {
    dsh: { dataDirs: [{ path: '.p', children: [] }] },
  });
  assert.equal(badChildren.areas.length, 0, 'AUD-04：children 为空数组时父区域必须被丢弃');
  assert.equal(badChildren.dropped[0]?.reason, 'invalid-children');

  // AUD-07：dataDirsVersion 必须在空 dataDirs 之前作为第一门禁判定
  const verFirst = { name: 'pkg-v4-empty', dsh: { dataDirsVersion: 4, dataDirs: [] } };
  assert.equal(parseDeclaredAreas('pkg-v4-empty', verFirst).dropped[0]?.reason, 'unsupported-protocol-version');
  const offlineVerFirst = await validateOffline(verFirst);
  assert.equal(offlineVerFirst.ok, false);
  assert.equal(offlineVerFirst.errors[0]?.code, 'unsupported-protocol-version');

  // AUD-07 & AUD-11：离线校验器对 include/exclude/env 非法项与不支持 glob 元字符（?/[...]/{a,b}/!）严格报 error
  const badGlob = {
    name: 'pkg-glob',
    dsh: { dataDirs: [{ path: '.g', exclude: ['*.{log,tmp}', '!keep.json', 'a?.txt'], env: [123] }] },
  };
  const offlineGlob = await validateOffline(badGlob);
  assert.equal(offlineGlob.ok, false, 'AUD-07/11：非法 exclude glob 与非法 env 项在离线校验器必须失败');
  assert.ok(offlineGlob.errors.some((e) => e.field === 'exclude'));
  assert.ok(offlineGlob.errors.some((e) => e.field === 'env'));
  const rtGlob = parseDeclaredAreas('pkg-glob', badGlob);
  assert.equal(rtGlob.areas[0]?.excludeRel, undefined, '运行时不得保留含 ?/{}/! 的不支持 glob');
  assert.ok(rtGlob.warnings.filter((w) => w.field === 'exclude').length === 3);

  // AUD-10：运行时拒绝 resolve.key 含 '.'，且 resolveAreaPosition 展开 ~/ 首段
  const dotKey = parseDeclaredAreas('pkg-dot', {
    dsh: { dataDirs: [{ path: '.d', resolve: { from: '.d/cfg.json', key: 'a.b' } }] },
  });
  assert.equal(dotKey.areas[0]?.resolve, undefined, 'AUD-10：运行时必须拒绝 resolve.key 含点号');
  assert.ok(dotKey.warnings.some((w) => w.field === 'resolve'));
  const tildePos = resolveAreaPosition(
    { root: 'osHome', relPath: '.d', role: 'config' },
    '~/MyMedia',
    'C:/Users/me',
  );
  assert.deepEqual(tildePos, { root: 'osHome', relPath: 'MyMedia', disposition: 'resolved' });

  // AUD-12：cacheHolesOf / isUnderCacheHole 支持 root: 'absolute'
  const absHoles = cacheHolesOf([{
    id: 'declared:abs',
    packages: ['abs'],
    evidence: 'documented',
    areas: [{ root: 'absolute', relPath: 'D:/GameData/cache', role: 'cache' }],
  }]);
  assert.equal(absHoles.length, 1);
  assert.equal(isUnderCacheHole('absolute', 'D:/GameData/cache/a.bin', absHoles), true);
  assert.equal(isUnderCacheHole('absolute', 'D:/GameData/data/a.bin', absHoles), false);
});

test('AUD-05 / AUD-06 / AUD-09：GUI 树角色对齐、5s TTL 下不丢 notAuthorized hints、卸载清理目录后不再误报残留', async () => {
  await withTmp(async (tmp) => {
    const manifest = {
      'dsh-aud-combo': {
        name: 'dsh-aud-combo',
        dsh: {
          dataDirs: [
            { path: '.aud-cache-take', role: 'cache', backup: 'take' },
            { path: '.aud-unauth', role: 'config', env: ['AUD06_OUTSIDE'] },
          ],
        },
      },
    };
    const ctx = await setupRealHost(tmp, manifest);
    await fs.mkdir(path.join(ctx.osHomeDir!, '.aud-cache-take'), { recursive: true });
    await fs.writeFile(path.join(ctx.osHomeDir!, '.aud-cache-take', 'x.bin'), '1', 'utf8');

    // AUD-06：默认 5s TTL 连续两次导出均保留 notAuthorized hint
    const outsideTarget = process.platform === 'win32' ? 'D:/UnauthData/sub' : '/mnt/unauth-data/sub';
    const ttlAdapter = new PluginDataAdapter('pluginData', {
      sources: [],
      env: { AUD06_OUTSIDE: outsideTarget },
      declaredTtlMs: 5_000,
    });
    const first = await ttlAdapter.export(ctx, { includeSecrets: false });
    const second = await ttlAdapter.export(ctx, { includeSecrets: false });
    assert.ok((first.hints ?? []).some((h) => h.kind === 'notAuthorized'), '首次导出应有 notAuthorized hint');
    assert.ok((second.hints ?? []).some((h) => h.kind === 'notAuthorized'), 'AUD-06：TTL 缓存命中后仍必须保留 notAuthorized hint');

    // AUD-05：PluginsAdapter 为 cache+take 生成的 relatedAreas 角色应为 assets（而非 config）
    const pluginsAdapter = new PluginsAdapter();
    ctx.plugins = {
      listInstalled: async () => [{ name: 'dsh-aud-combo', version: '1.0.0', source: 'registry', enabled: true }],
      install: async () => ({ needsRestart: false }),
      uninstall: async () => ({ needsRestart: false }),
    };
    const pOut = await pluginsAdapter.export(ctx, { includeSecrets: false });
    const units = pluginsAdapter.listUnits(pOut);
    const cacheTakeRef = units.flatMap((u) => u.relatedAreas ?? []).find((r) => r.relPath === '.aud-cache-take');
    assert.equal(cacheTakeRef?.section, 'pluginAssets');
    assert.equal(cacheTakeRef?.role, 'assets', 'AUD-05：cache + backup:take 在插件树中必须标为 assets');

    // AUD-09：卸载插件且目录仍在盘上 → 报残留；删除磁盘目录后再次导出 → 不再误报
    const driftAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {}, declaredTtlMs: 0 });
    await driftAdapter.export(ctx, { includeSecrets: false });
    // 卸载 dsh-aud-combo
    await fs.writeFile(path.join(ctx.homeDir, 'profiles', 'web', 'package.json'), JSON.stringify({ dependencies: {} }), 'utf8');
    const stillOnDisk = await driftAdapter.export(ctx, { includeSecrets: false });
    assert.ok(stillOnDisk.warnings.some((w) => w.includes('dsh-aud-combo')), '目录仍在磁盘上时应保留卸载可见提示');
    // 删除残留目录
    await fs.rm(path.join(ctx.osHomeDir!, '.aud-cache-take'), { recursive: true, force: true });
    const afterCleanup = await driftAdapter.export(ctx, { includeSecrets: false });
    assert.equal(
      afterCleanup.warnings.some((w) => w.includes('dsh-aud-combo')),
      false,
      'AUD-09：残留目录从磁盘删除后不得继续误报',
    );
  });
});

test('AUDIT-FIX P0-01：祖先段 symlink/junction 扫描拒绝与离线 restore absolute 祖先链接拒绝', async () => {
  await withTmp(async (tmp) => {
    const linkType = process.platform === 'win32' ? 'junction' : 'dir';
    // 1) osHome 内部祖先目录 symlink/junction（目标仍在 osHome 内）→ 扫描必须跳过并产 scan.unsafe-path
    const ctx = await setupRealHost(path.join(tmp, 'scan'), {
      'dsh-anc-link': {
        name: 'dsh-anc-link',
        dsh: { dataDirs: [{ path: 'alias/sub', id: 'anc' }] },
      },
    });
    const realTarget = path.join(ctx.osHomeDir!, 'real-dir');
    await fs.mkdir(path.join(realTarget, 'sub'), { recursive: true });
    await fs.writeFile(path.join(realTarget, 'sub', 'secret.txt'), 'NO', 'utf8');
    await fs.symlink(realTarget, path.join(ctx.osHomeDir!, 'alias'), linkType);

    const scanOut = await new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 })
      .export(ctx, { includeSecrets: false });
    assert.deepEqual(scanOut.data.files, [], '祖先段为 symlink/junction 时必须跳过，不得跟随收集');
    assert.ok(scanOut.diagnostics?.some((d) => d.code === 'scan.unsafe-path' && d.areaId === 'anc'));

    // 2) 离线 restore 对 absolute 目标，祖先目录为 symlink/junction → planRestore 必须抛错拒绝
    await withNonForbiddenOutsideDir(ctx.osHomeDir!, async (outsideBase) => {
      const targetReal = path.join(outsideBase, 'real-target');
      await fs.mkdir(targetReal, { recursive: true });
      const linkParent = path.join(outsideBase, 'link-parent');
      await fs.symlink(targetReal, linkParent, linkType);
      const absTargetPath = path.join(linkParent, 'sub', 'a.txt').replace(/\\/g, '/');
      const storedRef = '//' + (/^[A-Za-z]:\//.test(absTargetPath) ? absTargetPath : absTargetPath.slice(1));

      const snapDir = path.join(tmp, 'snap-p0-01');
      await fs.mkdir(path.join(snapDir, 'blobs'), { recursive: true });
      await fs.writeFile(path.join(snapDir, 'blobs', 'b1'), 'hello', 'utf8');
      await fs.writeFile(
        path.join(snapDir, 'snapshot.json'),
        JSON.stringify({
          id: 'snap-p0-01',
          createdAt: new Date().toISOString(),
          profile: 'web',
          source: 'import',
          entries: [
            { kind: 'file', adapter: 'pluginData', ref: storedRef, before: { contentHash: 'h' }, existed: true, copiedTo: 'blobs/b1' },
          ],
        }),
        'utf8',
      );
      await assert.rejects(
        () => planRestore({ snapshotDir: snapDir, homeDir: ctx.homeDir, osHomeDir: ctx.osHomeDir!, profile: 'web' }),
        /越界|escape/i,
        'P0-01：absolute 目标的祖先目录为符号链接/junction 时，planRestore 必须拒绝',
      );
    });
  });
});

test('AUDIT-FIX P1-01 / P1-03 / P1-04 / P1-05 / P2-02 / P3-01：反斜杠拒收、POSIX 大小写敏感、resolve 未知键、离线超限与诊断码统一', async () => {
  const { validateDeclarationManifest } = await import(CHECKER_URL) as {
    validateDeclarationManifest: (manifest: unknown) => {
      ok: boolean;
      errors: { code: string; field: string }[];
      diagnostics: { code: string; field?: string; severity: string }[];
    };
  };
  // P1-01：三端统一拒绝 path / include / exclude 中的反斜杠
  const bsManifest = {
    name: 'dsh-backslash',
    dsh: { dataDirs: [{ path: 'a\\b' }, { path: 'ok', exclude: ['sub\\file.log'] }] },
  };
  const bsParsed = parseDeclaredAreas('dsh-backslash', bsManifest);
  assert.ok(bsParsed.dropped.some((d) => d.reason === 'invalid-path' && d.path === 'a\\b'));
  assert.ok(bsParsed.warnings.some((w) => w.field === 'exclude' && w.value === 'sub\\file.log'));
  const bsOffline = validateDeclarationManifest(bsManifest);
  assert.equal(bsOffline.ok, false);
  const bsDoc = inspectDeclaredManifest('dsh-backslash', bsManifest);
  assert.ok(bsDoc.issues.some((i) => i.code === 'invalid-path'));
  assert.ok(bsDoc.issues.some((i) => i.code === 'declaration.pattern-ignored' && i.field === 'exclude'));

  // P1-03：POSIX 下大小写敏感，/home/Alice/data 不得误判为 /home/alice 内
  const linuxPos = resolveAreaPosition(
    { root: 'osHome', relPath: '.demo', role: 'config' },
    '/home/Alice/data',
    '/home/alice',
    'linux',
  );
  assert.equal(linuxPos.disposition, 'not-allowed', 'POSIX 大小写不同不得误判为主目录内');

  // P1-05：resolve 对象内未知键在 parseDeclaredAreas 与 doctor 中均被检出
  const resolveTypo = {
    name: 'dsh-resolve-typo',
    dsh: { dataDirs: [{ path: '.r', resolve: { from: 'cfg.json', key: 'dir', extraKey: true } }] },
  };
  const rParsed = parseDeclaredAreas('dsh-resolve-typo', resolveTypo);
  assert.ok(rParsed.warnings.some((w) => w.field === 'unknownKey' && w.value === 'resolve.extraKey'));
  const rDoc = inspectDeclaredManifest('dsh-resolve-typo', resolveTypo);
  assert.ok(rDoc.issues.some((i) => i.code === 'declaration.unknown-key' && i.field === 'resolve.extraKey'));

  // P1-05：离线校验器检出超过 100 区域上限
  const overCapManifest = {
    name: 'dsh-over-cap',
    dsh: { dataDirs: Array.from({ length: 105 }, (_, i) => ({ path: `.a-${i}` })) },
  };
  const capOffline = validateDeclarationManifest(overCapManifest);
  assert.equal(capOffline.ok, false);
  assert.ok(capOffline.diagnostics.some((d) => d.code === 'declaration.area-cap-exceeded'));
  const capDoc = inspectDeclaredManifest('dsh-over-cap', overCapManifest);
  assert.ok(capDoc.issues.some((i) => i.code === 'declaration.area-cap-exceeded'));

  // P1-04：离线脚本对同一未知键不产出重复 diagnostics，且使用统一 declaration.unknown-key
  const typoOffline = validateDeclarationManifest({
    name: 'dsh-typo',
    dsh: { dataDirs: [{ path: '.ok', exculde: ['tmp'] }] },
  });
  const typoDiags = typoOffline.diagnostics.filter((d) => d.field === 'exculde');
  assert.equal(typoDiags.length, 1, '同一未知键不得在 diagnostics 中重复产出');
  assert.equal(typoDiags[0]?.code, 'declaration.unknown-key');

  // P2-02 & P3-01：env 空白告警、嵌套 child index 归因、allowOutsideHome 无 env/resolve 警告、libx32 禁区
  const nestedManifest = {
    name: 'dsh-nested',
    dsh: {
      dataDirs: [
        { path: '.first' },
        {
          path: '.parent',
          id: 'p',
          allowOutsideHome: true,
          children: [{ path: 'sub', id: 'BAD_ID' }],
        },
      ],
    },
  };
  const nestedDoc = inspectDeclaredManifest('dsh-nested', nestedManifest);
  assert.equal(nestedDoc.issues.find((i) => i.code === 'invalid-id')?.index, 2, '嵌套子项错误应归因到顶层父项序号');
  assert.ok(nestedDoc.issues.some((i) => i.code === 'declaration.unused-field' && i.severity === 'warning'));
  assert.equal(isForbiddenAbsolutePath('/libx32/foo', '/home/alice', 'linux'), true);
});

test('AUDIT-FIX P1-02 / P2-04 / P2-05：GUI 树同步 resolve 位置、required 空目录不误报、多根预览不串读 $DSH_HOME', async () => {
  await withTmp(async (tmp) => {
    const manifest = {
      'dsh-gui-sync': {
        name: 'dsh-gui-sync',
        dsh: {
          dataDirs: [
            { path: '.orig', id: 'cfg', resolve: { from: '.gui-cfg.json', key: 'target' } },
            { path: '.empty-req', id: 'req', required: true },
            { path: 'shared', id: 'sh' },
          ],
        },
      },
    };
    const ctx = await setupRealHost(tmp, manifest);
    await fs.writeFile(path.join(ctx.osHomeDir!, '.gui-cfg.json'), JSON.stringify({ target: '.moved-by-resolve' }), 'utf8');
    await fs.mkdir(path.join(ctx.osHomeDir!, '.empty-req'), { recursive: true });
    // P2-05：在 $DSH_HOME 和 osHome 同名路径写入不同体积文件
    await fs.mkdir(path.join(ctx.homeDir, 'shared'), { recursive: true });
    await fs.writeFile(path.join(ctx.homeDir, 'shared', 'a.txt'), 'X', 'utf8');
    await fs.writeFile(path.join(ctx.homeDir, 'shared', 'b.txt'), 'Y', 'utf8');
    await fs.mkdir(path.join(ctx.osHomeDir!, 'shared'), { recursive: true });
    await fs.writeFile(path.join(ctx.osHomeDir!, 'shared', 'a.txt'), 'A'.repeat(200), 'utf8');
    await fs.writeFile(path.join(ctx.osHomeDir!, 'shared', 'b.txt'), 'B'.repeat(300), 'utf8');

    // P1-02：PluginsAdapter 的 relatedAreas 必须反映 resolve 后的 .moved-by-resolve
    const pluginsAdapter = new PluginsAdapter();
    ctx.plugins = {
      listInstalled: async () => [{ name: 'dsh-gui-sync', version: '1.0.0', source: 'registry', enabled: true }],
      install: async () => ({ needsRestart: false }),
      uninstall: async () => ({ needsRestart: false }),
    };
    const pOut = await pluginsAdapter.export(ctx, { includeSecrets: false });
    const refs = pluginsAdapter.listUnits(pOut).flatMap((u) => u.relatedAreas ?? []);
    assert.ok(refs.some((r) => r.relPath === '.moved-by-resolve'), 'P1-02：GUI 插件树应展示 resolve 后的真实路径');
    assert.equal(refs.some((r) => r.relPath === '.orig'), false, 'P1-02：GUI 插件树不得保留未解析的旧路径');

    // P2-04 & P2-05：空目录不误报 required-missing；预览体积等于 osHome 真实体积 500B 而非 $DSH_HOME 2B
    const pd = new PluginDataAdapter('pluginData', { sources: [], env: {}, declaredTtlMs: 0 });
    const prev = await pd.preview(ctx, { includeSecrets: false });
    assert.equal(prev.section.diagnostics?.some((d) => d.code === 'area.required-missing') ?? false, false, 'P2-04：目录存在但为空不误报缺失');
    assert.equal(prev.sizeBytes, 500, 'P2-05：preview 不得误读 $DSH_HOME 同名路径的体积');
  });
});
