import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';

import { PluginDataAdapter } from '../../src/adapters/plugin-data.ts';
import { DshFileSystemFacade } from '../../src/adapters/host/fs-facade.ts';
import { makeContext } from '../../src/adapters/test-helpers.ts';
import { isValidFromSettingKey, parseDeclaredAreas } from '../../src/core/plugin-data-registry.ts';
import type { HostContext } from '../../src/core/types.ts';

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-data-dirs-v3-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function makeHostCtx(
  dshHome: string,
  osHome: string,
  extra?: Partial<HostContext>,
): HostContext {
  const base: HostContext = makeContext(process.platform, dshHome, 'default');
  base.fs = new DshFileSystemFacade(dshHome);
  base.homeFs = new DshFileSystemFacade(osHome);
  base.osHomeDir = osHome;
  base.absoluteFsOf = (absDir: string) => new DshFileSystemFacade(absDir);
  return Object.assign(base, extra);
}

test('V3-01 resolve.fromSetting 严格限定在当前插件命名空间，越权与缺失均不泄漏且正确回退', async () => {
  assert.equal(isValidFromSettingKey('localStoragePath'), true);
  assert.equal(isValidFromSettingKey('storage.dbPath'), true);
  assert.equal(isValidFromSettingKey('__proto__.dir'), false);
  assert.equal(isValidFromSettingKey('a.constructor'), false);

  const parsedBad = parseDeclaredAreas('dsh-imagegen', {
    dsh: {
      dataDirsVersion: 3,
      dataDirs: [
        { path: 'imagegen', root: 'dshHome', id: 'images', resolve: { fromSetting: '__proto__' } },
      ],
    },
  });
  assert.equal(parsedBad.areas[0]?.resolve, undefined);
  assert.ok(parsedBad.warnings.some((w) => w.field === 'resolve'));

  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh');
    const osHome = path.join(tmp, 'home');
    const customDir = path.join(osHome, 'custom-images');
    const fallbackDir = path.join(dshHome, 'imagegen');
    await fs.mkdir(dshHome, { recursive: true });
    await fs.mkdir(osHome, { recursive: true });
    await fs.mkdir(customDir, { recursive: true });
    await fs.mkdir(fallbackDir, { recursive: true });
    await fs.writeFile(path.join(customDir, 'pic.png'), 'CUSTOM_PNG', 'utf8');
    await fs.writeFile(path.join(fallbackDir, 'default.png'), 'DEFAULT_PNG', 'utf8');

    const profileDir = path.join(dshHome, 'profiles', 'default');
    const pkgDir = path.join(profileDir, 'node_modules', 'dsh-imagegen');
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(
      path.join(profileDir, 'package.json'),
      JSON.stringify({ dependencies: { 'dsh-imagegen': '^1.0.0' } }),
      'utf8',
    );
    await fs.writeFile(
      path.join(pkgDir, 'package.json'),
      JSON.stringify({
        name: 'dsh-imagegen',
        dsh: {
          dataDirsVersion: 3,
          dataDirs: [
            {
              path: 'imagegen',
              root: 'dshHome',
              id: 'images',
              role: 'assets',
              resolve: { fromSetting: 'localStoragePath' },
              allowOutsideHome: true,
            },
          ],
        },
      }),
      'utf8',
    );

    const queriedNamespaces: string[] = [];
    const adapter = new PluginDataAdapter('pluginAssets', {
      sources: [],
      declaredTtlMs: 0,
    });

    const ctxCustom = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async (ns: string) => {
          queriedNamespaces.push(ns);
          if (ns === 'dsh-imagegen') {
            return { value: { localStoragePath: customDir }, secrets: [], revision: 1 };
          }
          return { value: { localStoragePath: path.join(tmp, 'forbidden-other-plugin') }, secrets: [], revision: 1 };
        },
        replace: async () => undefined,
      },
    });

    const outCustom = await adapter.export(ctxCustom, { includeSecrets: false });
    assert.ok(queriedNamespaces.length > 0 && queriedNamespaces.every((ns) => ns === 'dsh-imagegen'));
    assert.ok(outCustom.data.files.some((f) => f.relativePath.endsWith('pic.png')));
    assert.ok(!outCustom.data.files.some((f) => f.relativePath.endsWith('default.png')));

    const ctxFallback = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async () => ({ value: {}, secrets: [], revision: 1 }),
        replace: async () => undefined,
      },
    });
    const outFallback = await adapter.export(ctxFallback, { includeSecrets: false });
    assert.ok(outFallback.data.files.some((f) => f.relativePath.endsWith('default.png')));
    assert.ok(outFallback.diagnostics?.some((d) => d.code === 'resolve.key-absent'));

    // describeAll 单轮缓存：多区域仅触发一次 describeAll，不触发 O(N^2) describe()
    let describeAllCalls = 0;
    let describeCalls = 0;
    await fs.writeFile(
      path.join(pkgDir, 'package.json'),
      JSON.stringify({
        name: 'dsh-imagegen',
        dsh: {
          dataDirsVersion: 3,
          dataDirs: [
            { path: 'imagegen', root: 'dshHome', id: 'images', role: 'assets', resolve: { fromSetting: 'localStoragePath' } },
            { path: 'imagegen-b', root: 'dshHome', id: 'images-b', role: 'assets', resolve: { fromSetting: 'secondaryPath' } },
          ],
        },
      }),
      'utf8',
    );
    const customDirB = path.join(osHome, 'custom-images-b');
    await fs.mkdir(customDirB, { recursive: true });
    await fs.writeFile(path.join(customDirB, 'pic-b.png'), 'CUSTOM_PNG_B', 'utf8');
    const ctxDescribeAll = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async () => {
          describeCalls += 1;
          return { value: {}, secrets: [], revision: 1 };
        },
        describeAll: async () => {
          describeAllCalls += 1;
          return [{ ns: 'dsh-imagegen', info: { value: { localStoragePath: customDir, secondaryPath: customDirB }, secrets: [], revision: 1 } }];
        },
        replace: async () => undefined,
      },
    });
    const outAll = await adapter.export(ctxDescribeAll, { includeSecrets: false });
    assert.equal(describeAllCalls, 1);
    assert.equal(describeCalls, 0);
    assert.ok(outAll.data.files.some((f) => f.relativePath.endsWith('pic.png')));
    assert.ok(outAll.data.files.some((f) => f.relativePath.endsWith('pic-b.png')));
  });
});

test('V3-02 consistency: "sqlite-wal" 对活跃 WAL 数据库做在线一致快照且跳过 -wal/-shm 碎片', async () => {
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh');
    const osHome = path.join(tmp, 'home');
    const memDir = path.join(dshHome, 'memory');
    await fs.mkdir(memDir, { recursive: true });
    await fs.mkdir(osHome, { recursive: true });

    const dbPath = path.join(memDir, 'memory.sqlite');
    const liveDb = new DatabaseSync(dbPath);
    liveDb.exec('PRAGMA journal_mode=WAL; CREATE TABLE items(id INTEGER PRIMARY KEY, body TEXT);');
    liveDb.exec("INSERT INTO items(body) VALUES ('tx-1'), ('tx-2');");

    try {
      const adapter = new PluginDataAdapter('pluginAssets', {
        sources: [
          {
            id: 'declared:dsh-memory-evolve',
            packages: ['dsh-memory-evolve'],
            evidence: 'documented',
            protocolVersion: 3,
            areas: [
              {
                root: 'dshHome',
                relPath: 'memory',
                role: 'assets',
                areaId: 'memory',
                declaredId: 'memory',
                consistency: 'sqlite-wal',
              },
            ],
          },
        ],
        declaredTtlMs: 0,
      });

      const ctx = makeHostCtx(dshHome, osHome);
      const walSize = (await fs.stat(`${dbPath}-wal`)).size;
      assert.ok(walSize > 0, '必须存在未 checkpoint 的 -wal 事务帧');
      const previewOut = await adapter.preview(ctx, { includeSecrets: false });
      const dbMainSize = (await fs.stat(dbPath)).size;
      assert.ok(previewOut.sizeBytes >= dbMainSize + walSize, 'preview 估算体积应计入 -wal 上界');

      const out = await adapter.export(ctx, { includeSecrets: false });

      assert.ok(!out.data.files.some((f) => f.relativePath.endsWith('-wal') || f.relativePath.endsWith('-shm')));
      const dbEntry = out.data.files.find((f) => f.relativePath === '@$/memory/memory.sqlite');
      assert.ok(dbEntry !== undefined, '必须收集主库 memory.sqlite');

      const restoredPath = path.join(tmp, 'restored.sqlite');
      await fs.writeFile(restoredPath, dbEntry.data);
      const checkDb = new DatabaseSync(restoredPath, { readOnly: true });
      try {
        const integrity = checkDb.prepare('PRAGMA integrity_check').all() as Array<{ integrity_check: string }>;
        assert.equal(integrity[0]?.integrity_check, 'ok');
        const rows = checkDb.prepare('SELECT body FROM items ORDER BY id').all() as Array<{ body: string }>;
        assert.deepEqual(rows.map((r) => r.body), ['tx-1', 'tx-2']);
      } finally {
        checkDb.close();
      }
    } finally {
      liveDb.close();
    }
  });
});

/** 安装一个带 dataDirs 声明的夹具包，并写好 profile 清单（只需依赖键供声明扫描读取）。 */
async function installDeclaredFixture(
  profileDir: string,
  pkgName: string,
  dataDirs: readonly unknown[],
  dependencies: Record<string, string> = { [pkgName]: '^1.0.0' },
): Promise<void> {
  const pkgDir = path.join(profileDir, 'node_modules', pkgName);
  await fs.mkdir(pkgDir, { recursive: true });
  await fs.writeFile(path.join(profileDir, 'package.json'), JSON.stringify({ dependencies }), 'utf8');
  await fs.writeFile(
    path.join(pkgDir, 'package.json'),
    JSON.stringify({ name: pkgName, dsh: { dataDirsVersion: 3, dataDirs } }),
    'utf8',
  );
}

/** 给内存 patch 门面注入生效链（bundle → profile → home 的已解析文档）。 */
function setPatchChain(ctx: HostContext, sources: readonly { file: string; doc: unknown }[]): void {
  (ctx.patchFile as unknown as { chain: unknown }).chain = { sources, failures: [] };
}

test('V3-04 resolve.fromSetting 按生效 patch 链的条目 id 读取设置（包名 ≠ 命名空间）', async () => {
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh');
    const osHome = path.join(tmp, 'home');
    const customDir = path.join(osHome, 'custom-memory');
    const defaultDir = path.join(dshHome, 'memory-fallback');
    await fs.mkdir(customDir, { recursive: true });
    await fs.mkdir(defaultDir, { recursive: true });
    await fs.writeFile(path.join(customDir, 'custom.md'), 'CUSTOM', 'utf8');
    await fs.writeFile(path.join(defaultDir, 'default.md'), 'DEFAULT', 'utf8');

    const profileDir = path.join(dshHome, 'profiles', 'default');
    const pkgName = 'dsh-memory-palace';
    await installDeclaredFixture(profileDir, pkgName, [{
      path: 'memory-fallback',
      root: 'dshHome',
      id: 'user-memory',
      role: 'config',
      resolve: { fromSetting: 'userMemoryPath' },
    }]);

    const queried: string[] = [];
    const ctx = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async (ns: string) => {
          queried.push(ns);
          if (ns === 'memory-palace') {
            return { value: { userMemoryPath: customDir }, secrets: [], revision: 1 };
          }
          throw new Error(`settings namespace "${ns}" is not registered`);
        },
        replace: async () => undefined,
      },
    });
    setPatchChain(ctx, [{
      file: 'bundles:dsh-memory-palace/cordis.patch.yml',
      doc: [{ insert: [{ id: 'memory-palace', name: 'dsh-memory-palace' }] }],
    }]);

    const adapter = new PluginDataAdapter('pluginData', { sources: [], declaredTtlMs: 0 });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.ok(out.data.files.some((f) => f.relativePath === 'custom-memory/custom.md'), '应读取命名空间 memory-palace 下的设置并跟随自定义路径');
    assert.ok(!out.data.files.some((f) => f.relativePath === '@$/memory-fallback/default.md'), '不应回退到声明默认位置');
    assert.ok(queried.length > 0 && queried.every((ns) => ns === 'memory-palace'), '只查链上归属本包的条目 id，不查 npm 包名');
    assert.ok(!out.diagnostics?.some((d) => d.code === 'resolve.key-absent'));
  });
});

test('V3-05 非 bundle 激活行与链读取失败都按正确命名空间/包名回退', async () => {
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh');
    const osHome = path.join(tmp, 'home');
    const customDir = path.join(osHome, 'plain-data');
    const defaultDir = path.join(dshHome, 'plain-fallback');
    await fs.mkdir(customDir, { recursive: true });
    await fs.mkdir(defaultDir, { recursive: true });
    await fs.writeFile(path.join(customDir, 'custom.txt'), 'CUSTOM', 'utf8');
    await fs.writeFile(path.join(defaultDir, 'default.txt'), 'DEFAULT', 'utf8');

    const profileDir = path.join(dshHome, 'profiles', 'default');
    const pkgName = 'dsh-plain-plugin';
    await installDeclaredFixture(profileDir, pkgName, [{
      path: 'plain-fallback',
      root: 'dshHome',
      id: 'plain',
      role: 'config',
      resolve: { fromSetting: 'dataDir' },
    }]);
    const adapter = new PluginDataAdapter('pluginData', { sources: [], declaredTtlMs: 0 });

    // 非 bundle 插件由 profile 层激活行 { id: pm-<slug>, name: <pkg> } 激活
    const activatedCtx = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async (ns: string) => {
          if (ns === 'pm-dsh-plain-plugin') return { value: { dataDir: customDir }, secrets: [], revision: 1 };
          throw new Error(`settings namespace "${ns}" is not registered`);
        },
        replace: async () => undefined,
      },
    });
    setPatchChain(activatedCtx, [{
      file: 'profiles/default/cordis.patch.yml',
      doc: [{ insert: [{ id: 'pm-dsh-plain-plugin', name: pkgName }] }],
    }]);
    const outActivated = await adapter.export(activatedCtx, { includeSecrets: false });
    assert.ok(outActivated.data.files.some((f) => f.relativePath === 'plain-data/custom.txt'), 'profile 层激活行的条目 id 也应被识别');
    assert.ok(!outActivated.data.files.some((f) => f.relativePath === '@$/plain-fallback/default.txt'));

    // 链读取抛错 → fail-open 回退到包名（旧行为），不阻断收集
    const brokenCtx = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async (ns: string) => {
          if (ns === pkgName) return { value: { dataDir: customDir }, secrets: [], revision: 1 };
          throw new Error(`settings namespace "${ns}" is not registered`);
        },
        replace: async () => undefined,
      },
    });
    brokenCtx.patchFile.readPatchChain = async () => { throw new Error('chain unavailable'); };
    const outBroken = await adapter.export(brokenCtx, { includeSecrets: false });
    assert.ok(outBroken.data.files.some((f) => f.relativePath === 'plain-data/custom.txt'), '链不可用时回退包名，旧宿主行为不变');
    assert.ok(!outBroken.diagnostics?.some((d) => d.code === 'resolve.unreadable'));
  });
});

test('V3-06 跨插件隔离：链上 name 不属于本包的命名空间永不查询', async () => {
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh');
    const osHome = path.join(tmp, 'home');
    const defaultDir = path.join(dshHome, 'isolated-fallback');
    const otherDir = path.join(osHome, 'other-plugin-data');
    await fs.mkdir(defaultDir, { recursive: true });
    await fs.mkdir(otherDir, { recursive: true });
    await fs.writeFile(path.join(defaultDir, 'default.md'), 'DEFAULT', 'utf8');
    await fs.writeFile(path.join(otherDir, 'secret.md'), 'OTHER', 'utf8');

    const profileDir = path.join(dshHome, 'profiles', 'default');
    await installDeclaredFixture(profileDir, 'dsh-memory-palace', [{
      path: 'isolated-fallback',
      root: 'dshHome',
      id: 'user-memory',
      role: 'config',
      resolve: { fromSetting: 'userMemoryPath' },
    }]);

    const queried: string[] = [];
    const ctx = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async (ns: string) => {
          queried.push(ns);
          // memory-palace 这个命名空间实际属于另一个插件（链上 name 是 other-plugin）
          if (ns === 'memory-palace') return { value: { userMemoryPath: otherDir }, secrets: [], revision: 1 };
          throw new Error(`settings namespace "${ns}" is not registered`);
        },
        replace: async () => undefined,
      },
    });
    setPatchChain(ctx, [{
      file: 'bundles:other-plugin/cordis.patch.yml',
      doc: [{ insert: [{ id: 'memory-palace', name: 'other-plugin' }] }],
    }]);
    const adapter = new PluginDataAdapter('pluginData', { sources: [], declaredTtlMs: 0 });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.ok(!queried.includes('memory-palace'), '别的插件的命名空间不得被本包查询');
    assert.ok(out.data.files.some((f) => f.relativePath === '@$/isolated-fallback/default.md'), '回退到本包声明的默认位置');
    assert.ok(!out.data.files.some((f) => f.relativePath.endsWith('secret.md')));
  });
});

test('V3-07 同包多命名空间：值一致或仅一个有效时采用，冲突时报 ambiguous-namespace 并回退', async () => {
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'dsh');
    const osHome = path.join(tmp, 'home');
    const dirA = path.join(osHome, 'palace-a');
    const dirB = path.join(osHome, 'palace-b');
    const defaultDir = path.join(dshHome, 'palace-fallback');
    await fs.mkdir(dirA, { recursive: true });
    await fs.mkdir(dirB, { recursive: true });
    await fs.mkdir(defaultDir, { recursive: true });
    await fs.writeFile(path.join(dirA, 'a.md'), 'A', 'utf8');
    await fs.writeFile(path.join(dirB, 'b.md'), 'B', 'utf8');
    await fs.writeFile(path.join(defaultDir, 'default.md'), 'DEFAULT', 'utf8');

    const profileDir = path.join(dshHome, 'profiles', 'default');
    const pkgName = 'dsh-memory-palace';
    await installDeclaredFixture(profileDir, pkgName, [{
      path: 'palace-fallback',
      root: 'dshHome',
      id: 'user-memory',
      role: 'config',
      resolve: { fromSetting: 'userMemoryPath' },
    }]);
    const adapter = new PluginDataAdapter('pluginData', { sources: [], declaredTtlMs: 0 });
    const chain = (): { sources: { file: string; doc: unknown }[]; failures: never[] } => ({
      sources: [{
        file: 'bundles:dsh-memory-palace/cordis.patch.yml',
        doc: [{ insert: [
          { id: 'palace-a', name: pkgName },
          { id: 'palace-b', name: pkgName },
        ] }],
      }],
      failures: [],
    });

    // 冲突：两个条目都有效但值不同 → 显式歧义诊断 + 回退声明 path
    const conflictCtx = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async (ns: string) => {
          if (ns === 'palace-a') return { value: { userMemoryPath: dirA }, secrets: [], revision: 1 };
          if (ns === 'palace-b') return { value: { userMemoryPath: dirB }, secrets: [], revision: 1 };
          throw new Error('not registered');
        },
        replace: async () => undefined,
      },
    });
    setPatchChain(conflictCtx, chain().sources);
    const outConflict = await adapter.export(conflictCtx, { includeSecrets: false });
    assert.ok(outConflict.diagnostics?.some((d) => d.code === 'resolve.ambiguous-namespace'), '冲突必须产出 resolve.ambiguous-namespace 诊断');
    assert.ok(outConflict.data.files.some((f) => f.relativePath === '@$/palace-fallback/default.md'), '冲突时回退声明默认位置');
    assert.ok(!outConflict.data.files.some((f) => f.relativePath.endsWith('a.md') || f.relativePath.endsWith('b.md')));

    // 一致 / 仅一个有效：都指向 dirA → 采用；palace-b 缺键时也采用 palace-a 的值
    for (const label of ['same-value', 'one-valid'] as const) {
      const okCtx = makeHostCtx(dshHome, osHome, {
        profile: 'default',
        settings: {
          describe: async (ns: string) => {
            if (ns === 'palace-a') return { value: { userMemoryPath: dirA }, secrets: [], revision: 1 };
            if (ns === 'palace-b') return { value: label === 'same-value' ? { userMemoryPath: dirA } : {}, secrets: [], revision: 1 };
            throw new Error('not registered');
          },
          replace: async () => undefined,
        },
      });
      setPatchChain(okCtx, chain().sources);
      const out = await adapter.export(okCtx, { includeSecrets: false });
      assert.ok(out.data.files.some((f) => f.relativePath === 'palace-a/a.md'), `${label}：采用唯一一致的有效值`);
      assert.ok(!out.diagnostics?.some((d) => d.code === 'resolve.ambiguous-namespace'), `${label}：不应报歧义`);
    }
  });
});

test('V3-03 v3 声明保留 protocolVersion，resolve 相对值按 dshHome 归类（#277）', async () => {
  // 版本映射：v1 省略（旧语义），v2 = 2，v3 = 3
  const v3Manifest = {
    name: 'dsh-test-v3',
    dsh: {
      dataDirsVersion: 3,
      dataDirs: [
        {
          path: 'soul-md/memory',
          root: 'dshHome',
          id: 'memory',
          role: 'assets',
          resolve: { fromSetting: 'memoryDir' },
        },
      ],
    },
  };
  const v3 = parseDeclaredAreas('dsh-test-v3', v3Manifest);
  assert.equal(v3.source?.protocolVersion, 3);
  const v2 = parseDeclaredAreas('dsh-test-v2', {
    dsh: { dataDirsVersion: 2, dataDirs: [{ path: 'x', root: 'dshHome' }] },
  });
  assert.equal(v2.source?.protocolVersion, 2);
  const v1 = parseDeclaredAreas('dsh-test-v1', { dsh: { dataDirs: [{ path: 'x' }] } });
  assert.equal(v1.source?.protocolVersion, undefined);

  // 端到端：v3 + root dshHome + 设置里的相对路径，必须解析到 $DSH_HOME 下并归到 dshHome 身份
  await withTmp(async (tmp) => {
    const dshHome = path.join(tmp, 'elsewhere', 'dsh-home');
    const osHome = path.join(tmp, 'home');
    const memoryDir = path.join(dshHome, 'memory');
    await fs.mkdir(memoryDir, { recursive: true });
    await fs.mkdir(osHome, { recursive: true });
    await fs.writeFile(path.join(memoryDir, 'mem.json'), 'MEM', 'utf8');

    const profileDir = path.join(dshHome, 'profiles', 'default');
    const pkgDir = path.join(profileDir, 'node_modules', 'dsh-test-v3');
    await fs.mkdir(pkgDir, { recursive: true });
    await fs.writeFile(
      path.join(profileDir, 'package.json'),
      JSON.stringify({ dependencies: { 'dsh-test-v3': '^1.0.0' } }),
      'utf8',
    );
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify(v3Manifest), 'utf8');

    const adapter = new PluginDataAdapter('pluginAssets', { sources: [], declaredTtlMs: 0 });
    const ctx = makeHostCtx(dshHome, osHome, {
      profile: 'default',
      settings: {
        describe: async () => ({ value: { memoryDir: 'memory' }, secrets: [], revision: 1 }),
        replace: async () => undefined,
      },
    });
    const out = await adapter.export(ctx, { includeSecrets: false });
    assert.ok(
      out.data.files.some((f) => f.relativePath === '@$/memory/mem.json'),
      'resolve 相对值应归到 dshHome（@$/memory），不能落到 osHome',
    );
    assert.ok(!out.data.files.some((f) => f.relativePath === 'memory/mem.json'));
  });
});
