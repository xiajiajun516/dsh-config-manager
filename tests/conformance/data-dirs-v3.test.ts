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
