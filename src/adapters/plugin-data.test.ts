/**
 * PluginDataAdapter 单测（pluginData / pluginAssets 两个分区）。
 *
 * 覆盖四件必须成立的事：
 *  ① 收录口径：配置 / 大资产各进各的分区；**可再生成缓存永不出现**；
 *  ② 单元 = 区域（选择器按区域勾选；预览与导出体积同口径）；
 *  ③ 环境变量覆盖：报码跳过、不猜新位置；「设成同一个值」不算覆盖；
 *  ④ 导入白名单：只有本机内置来源 / 已安装插件自述声明之下的路径才允许写，
 *     其余（含 .credentials.yaml 这类敏感文件）判 Error 且 applyItem 也拒绝。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { PluginDataAdapter, judgeBundleAreas } from './plugin-data.ts';
import { makeContext, makeImportContext, sha256Hex } from './test-helpers.ts';
import type { FileSystemFacade } from '../core/types.ts';
import { BUILTIN_PLUGIN_DATA_SOURCES, buildIdentityTable, claimedDshHomeTopLevels } from '../core/plugin-data-registry.ts';
import { previewSectionIdentityMigration, remapSelection } from '../core/selection-model.ts';
import { buildImportGaps } from '../core/import-gaps.ts';
import type { PluginDataSource } from '../core/plugin-data-registry.ts';
import type { FilesSection } from '../schema/types.ts';
import type { ImportContext, PlanItem } from '../core/types.ts';

const HOME = 'C:\\Users\\alice';
const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8');

/**
 * 已移出内置来源的四个插件（mnemon / wallpaper-engine / any-background / opencode2dsh）的测试夹具。
 * 行为用例显式注入这份来源表，不依赖真实内置表里是否还保留它们。
 */
const FIXTURE_SOURCES: readonly PluginDataSource[] = [
  ...BUILTIN_PLUGIN_DATA_SOURCES,
  {
    id: 'fixture-mnemon',
    packages: ['dsh-mnemon'],
    evidence: 'fixture',
    areas: [
      { root: 'osHome', relPath: '.mnemon/runtime', role: 'config', envOverrides: ['MNEMON_DATA_DIR'] },
      { root: 'osHome', relPath: '.mnemon/data', role: 'config', envOverrides: ['MNEMON_DATA_DIR'] },
      { root: 'osHome', relPath: '.mnemon/documents', role: 'config', envOverrides: ['MNEMON_DATA_DIR'] },
      {
        root: 'osHome', relPath: '.mnemon/skills', role: 'assets',
        envOverrides: ['MNEMON_DATA_DIR'], excludeRel: ['market'],
      },
    ],
  },
  {
    id: 'fixture-wallpaper',
    packages: ['dsh-plugin-wallpaper-engine'],
    evidence: 'fixture',
    areas: [
      {
        root: 'osHome',
        relPath: '.dsh-wallpaper-engine',
        role: 'config',
        envOverrides: ['DSH_WE_DATA_DIR'],
        excludeRel: ['cache', 'uploads', 'bin'],
      },
      {
        root: 'osHome',
        relPath: '.dsh-wallpaper-engine/uploads',
        role: 'assets',
        envOverrides: ['DSH_WE_DATA_DIR', 'DSH_WE_UPLOAD_DIR'],
      },
      {
        root: 'osHome',
        relPath: '.dsh-wallpaper-engine/cache',
        role: 'cache',
        envOverrides: ['DSH_WE_DATA_DIR', 'DSH_WE_CACHE_DIR'],
      },
    ],
  },
  {
    id: 'fixture-any-background',
    packages: ['dsh-any-background'],
    evidence: 'fixture',
    areas: [{
      root: 'osHome', relPath: '.dsh/.dsh-any-background-data', role: 'assets',
      excludeRel: ['*.upload.tmp', '*.download.tmp'],
    }],
  },
  {
    id: 'fixture-opencode2dsh',
    packages: ['@opencode2dsh/dsh-plugin'],
    evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.opencode2dsh', role: 'config' }],
  },
];

function fixtureAdapter(
  section: 'pluginData' | 'pluginAssets',
  env: Record<string, string | undefined> = {},
): PluginDataAdapter {
  return new PluginDataAdapter(section, { sources: FIXTURE_SOURCES, env });
}

/**
 * 测试用的宿主上下文：**把系统 home 与 $DSH_HOME 指向同一个内存根**。
 *
 * 真机上两者不同（$DSH_HOME = ~/.dsh），而这两个分区的根是**系统 home** —— 单测里合并成一个根
 * 只是让夹具短；两者不同的真机形态由 tests/e2e/plugin-data-migration.test.ts 覆盖。
 */
function ctxFor(home: string, profile = 'web') {
  const ctx = makeContext('win32', home, profile);
  ctx.osHomeDir = home;
  ctx.homeFs = ctx.fs;
  return ctx;
}

/** 真机形态的假数据：wallpaper-engine 的配置 + 缓存 + 上传的壁纸；mnemon 的运行时与数据库 */
async function seedHome(ctx: ReturnType<typeof makeContext>): Promise<void> {
  await ctx.fs.writeFile('.dsh-wallpaper-engine/config.json', bytes('{"wallpaper":"a"}'));
  await ctx.fs.writeFile('.dsh-wallpaper-engine/cache/frame.bin', bytes('cache'));
  await ctx.fs.writeFile('.dsh-wallpaper-engine/uploads/wall.mp4', bytes('video'));
  await ctx.fs.writeFile('.mnemon/runtime/MEMORY.md', bytes('memory'));
  await ctx.fs.writeFile('.mnemon/data/body.db', bytes('db'));
}

/** 把 homeFs 的第一次 readFile 挂上闸门（造「清单已解析、内容还没读」的交错点） */
function gatedReadFile(inner: FileSystemFacade): {
  facade: FileSystemFacade;
  atGate: Promise<void>;
  release: () => void;
} {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reachedGate!: () => void;
  const atGate = new Promise<void>((resolve) => { reachedGate = resolve; });
  let armed = true;
  const facade = new Proxy(inner, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      if (typeof value !== 'function') return value;
      if (prop === 'readFile') {
        return async (rel: string): Promise<Uint8Array> => {
          if (armed) {
            armed = false;
            reachedGate();
            await gate;
          }
          return (value as (p: string) => Promise<Uint8Array>).call(target, rel);
        };
      }
      // Proxy 转发会丢 this：其余方法一律显式 bind 回原门面
      return (value as (...args: unknown[]) => unknown).bind(target);
    },
  });
  return { facade, atGate, release };
}

test('收录口径：配置分区只带配置与记忆，资产分区只带大资产，缓存永不出现', async () => {
  const ctx = ctxFor(HOME);
  await seedHome(ctx);

  const config = fixtureAdapter('pluginData');
  const configOut = await config.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    configOut.data.files.map((f) => f.relativePath).sort(),
    // issue #163：`.mnemon/data` 是记忆（memory），归 pluginData，不再是「大资产」
    ['.dsh-wallpaper-engine/config.json', '.mnemon/data/body.db', '.mnemon/runtime/MEMORY.md'],
  );
  assert.equal(
    configOut.data.files.find((f) => f.relativePath === '.dsh-wallpaper-engine/config.json')?.contentHash,
    sha256Hex(bytes('{"wallpaper":"a"}')),
  );

  const assets = fixtureAdapter('pluginAssets');
  const assetOut = await assets.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    assetOut.data.files.map((f) => f.relativePath).sort(),
    ['.dsh-wallpaper-engine/uploads/wall.mp4'],
    '记忆不得再落进大资产分区',
  );

  // 缓存绝不出现（两个分区都不许）
  for (const out of [configOut, assetOut]) {
    assert.ok(!out.data.files.some((f) => f.relativePath.includes('/cache/')), '缓存必须被排除');
  }
});

test('注入来源的上传中途文件与 mnemon 的市场缓存不进包，技能台账进包', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('.dsh/.dsh-any-background-data/theme-config.json', bytes('{"theme":"dark"}'));
  await ctx.fs.writeFile('.dsh/.dsh-any-background-data/wallpaper.jpg', bytes('img'));
  await ctx.fs.writeFile('.dsh/.dsh-any-background-data/wallpaper.upload.tmp', bytes('half'));
  await ctx.fs.writeFile('.mnemon/skills/ledger.json', bytes('{"installs":[]}'));
  await ctx.fs.writeFile('.mnemon/skills/market/cache/official.json', bytes('{}'));

  const assets = fixtureAdapter('pluginAssets');
  const out = await assets.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath).sort(), [
    '.dsh/.dsh-any-background-data/theme-config.json',
    '.dsh/.dsh-any-background-data/wallpaper.jpg',
    '.mnemon/skills/ledger.json',
  ]);

  // 令牌类文件名必须被敏感判据挡住（opencode2dsh 的 sidecar 令牌就叫 agent-token.txt）
  await ctx.fs.writeFile('.opencode2dsh/agent-config.json', bytes('{}'));
  await ctx.fs.writeFile('.opencode2dsh/agent-token.txt', bytes('secret'));
  await ctx.fs.writeFile('.opencode2dsh/adapter-status.json', bytes('{}'));
  const cfg = fixtureAdapter('pluginData');
  const cfgOut = await cfg.export(ctx, { includeSecrets: false });
  const cfgPaths = cfgOut.data.files.map((f) => f.relativePath);
  assert.ok(cfgPaths.includes('.opencode2dsh/agent-config.json'));
  assert.ok(!cfgPaths.some((p) => p.includes('agent-token.txt')), '令牌文件不得进包');
});

test('单元 = 区域：单元 id 就是区域路径，且预览与导出的体积同口径', async () => {
  const ctx = ctxFor(HOME);
  await seedHome(ctx);
  const adapter = fixtureAdapter('pluginData');

  const out = await adapter.export(ctx, { includeSecrets: false });
  const units = adapter.listUnits(out);
  assert.deepEqual(units.map((u) => u.id).sort(), [
    'pluginData:.dsh-wallpaper-engine',
    'pluginData:.mnemon/data',
    'pluginData:.mnemon/runtime',
  ]);
  assert.equal(units.find((u) => u.id === 'pluginData:.mnemon/runtime')?.fileCount, 1);
  assert.equal(units.find((u) => u.id === 'pluginData:.mnemon/runtime')?.group, 'dsh-mnemon');
  assert.equal(units.find((u) => u.id === 'pluginData:.mnemon/data')?.group, 'dsh-mnemon');
  assert.equal(units.find((u) => u.id === 'pluginData:.dsh-wallpaper-engine')?.group, 'dsh-plugin-wallpaper-engine');

  const preview = await adapter.preview(ctx, { includeSecrets: false });
  assert.deepEqual(preview.items, units, '预览单元必须与导出单元逐项一致');
  assert.equal(
    preview.sizeBytes,
    out.data.files.reduce((n, f) => n + f.data.byteLength, 0),
  );

  // 条目级选择：只勾 mnemon 运行时
  const only = await adapter.export(ctx, { includeSecrets: false, includeItems: { pluginData: ['pluginData:.mnemon/runtime'] } });
  assert.deepEqual(only.data.files.map((f) => f.relativePath), ['.mnemon/runtime/MEMORY.md']);
});

test('customData 多规则：规则名进入单元 group，按单元 id 可只选其中一条规则的数据', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('plugin1-data/a.txt', bytes('a'));
  await ctx.fs.writeFile('plugin2-data/b.txt', bytes('bb'));
  const sources: readonly PluginDataSource[] = [
    {
      id: 'custom-data-plugin1',
      packages: ['custom-data-plugin1'],
      evidence: 'measured',
      groupLabel: '插件1数据',
      areas: [{ root: 'osHome', relPath: 'plugin1-data', role: 'config' }],
    },
    {
      id: 'custom-data-plugin2',
      packages: ['custom-data-plugin2'],
      evidence: 'measured',
      groupLabel: '插件2数据',
      areas: [{ root: 'osHome', relPath: 'plugin2-data', role: 'config' }],
    },
  ];
  const adapter = new PluginDataAdapter('customData', { sources: [], dynamicSources: async () => sources });

  const out = await adapter.export(ctx, { includeSecrets: false });
  const units = adapter.listUnits(out);
  assert.deepEqual(units.map((u) => u.group).sort(), ['插件1数据', '插件2数据']);
  assert.equal(new Set(units.map((u) => u.id)).size, 2);
  const plugin1Unit = units.find((u) => u.group === '插件1数据');
  assert.ok(plugin1Unit !== undefined);
  assert.match(plugin1Unit.id, /^customData:/);

  const preview = await adapter.preview(ctx, { includeSecrets: false });
  assert.deepEqual(preview.items, units);

  const only = await adapter.export(ctx, {
    includeSecrets: false,
    includeItems: { customData: [plugin1Unit.id] },
  });
  assert.deepEqual(only.data.files.map((file) => file.relativePath), ['plugin1-data/a.txt']);
});

test('环境变量覆盖：报码跳过、不猜位置；设成与默认相同不算覆盖', async () => {
  const ctx = ctxFor(HOME);
  await seedHome(ctx);

  const moved = fixtureAdapter('pluginData', { DSH_WE_DATA_DIR: 'D:\\wallpapers' });
  const movedOut = await moved.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    movedOut.data.files.map((f) => f.relativePath).sort(),
    ['.mnemon/data/body.db', '.mnemon/runtime/MEMORY.md'],
    '被覆盖的区域不得被读成「默认位置」，未被覆盖的来源照常收录',
  );
  assert.ok(movedOut.warnings.some((w) => w.includes('DSH_WE_DATA_DIR')), '必须如实报出是哪个变量覆盖了它');

  const assetsMoved = fixtureAdapter('pluginAssets', { DSH_WE_UPLOAD_DIR: '~/pics' });
  const assetsOut = await assetsMoved.export(ctx, { includeSecrets: false });
  assert.deepEqual(assetsOut.data.files, [], '只跳过被覆盖的那一个区域（记忆已归 pluginData，不在这里）');

  const same = fixtureAdapter('pluginData', { DSH_WE_DATA_DIR: '~/.dsh-wallpaper-engine' });
  const sameOut = await same.export(ctx, { includeSecrets: false });
  assert.equal(sameOut.data.files.length, 3, '值等于默认位置 → 不算覆盖');
});

test('导入白名单：包外路径一律 Error，applyItem 也拒绝；包内路径正常写回', async () => {
  const src = ctxFor(HOME);
  await seedHome(src);
  const adapter = fixtureAdapter('pluginData');
  const out = await adapter.export(src, { includeSecrets: false });

  const evil: FilesSection = {
    version: 1,
    files: [
      ...out.data.files,
      { relativePath: '.credentials.yaml', data: bytes('token: x'), contentHash: sha256Hex(bytes('token: x')) },
      { relativePath: '.dsh-wallpaper-engine/uploads/wall.mp4', data: bytes('video'), contentHash: sha256Hex(bytes('video')) },
    ],
  };

  const dst = ctxFor('/home/bob');
  const sections = new Map<string, unknown>([['pluginData', evil]]);
  const items = await adapter.analyzeImport(evil, makeImportContext(dst, sections));

  const denied = items.filter((i) => i.kind === 'Error');
  assert.equal(denied.length, 2, '包外路径 + 资产路径（走配置分区）都必须被拒');
  assert.ok(denied.every((i) => i.description.includes('拒绝')), '拒绝理由必须可见');

  const allowed = items.filter((i) => i.kind === 'Create');
  assert.equal(allowed.length, 3, '记忆区域（.mnemon/data）也归本分区，属正常可写路径');
  for (const item of allowed) {
    const r = await adapter.applyItem(item, makeImportContext(dst, sections));
    assert.equal(r.ok, true);
  }
  assert.equal(Buffer.from(await dst.fs.readFile('.mnemon/runtime/MEMORY.md')).toString(), 'memory');

  // 纵深防御：手工构造一个指向包外的计划项，applyItem 也必须拒绝
  const forged = await adapter.applyItem(
    { id: 'x', kind: 'Create', adapter: 'pluginData', description: '', severity: 'info', target: { adapter: 'pluginData', ref: 'AGENTS.md' } },
    makeImportContext(dst, sections),
  );
  assert.equal(forged.ok, false);
  assert.equal(await dst.fs.exists('AGENTS.md'), false);
});

test('审计 P2-1（P0 回归）：凭据形状文件永不进入 pluginData/pluginAssets 出包，导入侧同样拒绝', async () => {
  const src = ctxFor(HOME);
  await seedHome(src);
  // 真机形态：插件把 token / 凭据放在自己的区域里（region 在来源表内，路径不越界）
  await src.fs.writeFile('.mnemon/credentials.yaml', bytes('token: SECRET-VALUE'));
  await src.fs.writeFile('.mnemon/vault/oauth.json', bytes('{"access_token":"SECRET-VALUE"}'));
  await src.fs.writeFile('.dsh-wallpaper-engine/secrets.json', bytes('{"key":"SECRET-VALUE"}'));
  await src.fs.writeFile('.dsh-wallpaper-engine/.env.local', bytes('API_KEY=SECRET-VALUE'));

  const config = fixtureAdapter('pluginData');
  const out = await config.export(src, { includeSecrets: false });
  const shipped = out.data.files.map((f) => f.relativePath)
  for (const rel of ['.mnemon/credentials.yaml', '.mnemon/vault/oauth.json', '.dsh-wallpaper-engine/secrets.json', '.dsh-wallpaper-engine/.env.local']) {
    assert.ok(!shipped.includes(rel), `凭据形状文件不得出包：${rel}`)
  }
  assert.deepEqual(
    shipped.sort(),
    ['.dsh-wallpaper-engine/config.json', '.mnemon/data/body.db', '.mnemon/runtime/MEMORY.md'],
    '正常配置文件（含记忆区域）照常出包',
  )
  // 剔除必须可见（不是静默少带）
  assert.ok(
    out.warnings.some((w) => w.includes('凭据文件')),
    `剔除凭据文件必须进 warnings，实际：${JSON.stringify(out.warnings)}`,
  )

  // 导入侧：即使包里被塞进凭据形状路径（伪造的包），也必须判 Error 且 applyItem 拒绝
  const forged: FilesSection = {
    version: 1,
    files: [
      { relativePath: '.mnemon/credentials.yaml', data: bytes('token: x'), contentHash: sha256Hex(bytes('token: x')) },
      { relativePath: '.mnemon/vault/oauth.json', data: bytes('{}'), contentHash: sha256Hex(bytes('{}')) },
    ],
  }
  const dst = ctxFor('/home/bob')
  const sections = new Map<string, unknown>([['pluginData', forged]])
  const items = await config.analyzeImport(forged, makeImportContext(dst, sections))
  assert.equal(items.filter((i) => i.kind === 'Error').length, 2, '凭据形状路径必须在计划期判 Error')
  const first = items[0]!
  const r = await config.applyItem(first, makeImportContext(dst, sections))
  assert.equal(r.ok, false, 'applyItem 必须拒绝（纵深防御）')
  assert.equal(await dst.fs.exists('.mnemon/credentials.yaml'), false)
});

test('自述声明（dsh.dataDirs）：已安装插件的区域可导出、可导入；未声明的插件目录仍被拒', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-fake': '^1.0.0' } })));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-fake/package.json',
    bytes(JSON.stringify({ name: 'dsh-fake', dsh: { dataDirs: [{ path: '.fake-plugin', role: 'config', env: ['FAKE_DIR'] }] } })),
  );
  await ctx.fs.writeFile('.fake-plugin/state.json', bytes('{"a":1}'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.fake-plugin/state.json']);
  assert.deepEqual(adapter.listUnits(out).map((u) => u.id), ['pluginData:.fake-plugin']);

  // 目标机也装了同一个插件 → 声明可解析 → 允许写
  const dst = ctxFor('/home/bob');
  await dst.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-fake': '^1.0.0' } })));
  await dst.fs.writeFile(
    'profiles/web/node_modules/dsh-fake/package.json',
    bytes(JSON.stringify({ name: 'dsh-fake', dsh: { dataDirs: [{ path: '.fake-plugin', role: 'config' }] } })),
  );
  const sections = new Map<string, unknown>([['pluginData', out.data]]);
  const items = await adapter.analyzeImport(out.data, makeImportContext(dst, sections));
  assert.deepEqual(items.map((i) => i.kind), ['Create']);

  // 换一台机器（没装该插件、也没声明）→ 同一份包必须被拒，绝不静默写到未知位置
  const fresh = ctxFor('/home/carol');
  const freshItems = await adapter.analyzeImport(out.data, makeImportContext(fresh, sections));
  assert.deepEqual(freshItems.map((i) => i.kind), ['Error']);
});

test('空形态：一个区域都不存在时不报错、不加噪音文件（只有 dirEmpty 告警）', async () => {
  const ctx = ctxFor(HOME);
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, []);
  assert.equal(out.counts.files, 0);
});

test('旧宿主（没有系统 home 门面）：不收集也不导入，并如实报码 —— 绝不退回 $DSH_HOME 读错位置', async () => {
  // 注意：这里**故意**用未接线的上下文（homeFs 缺省 undefined）
  const ctx = makeContext('win32', HOME, 'web');
  await ctx.fs.writeFile('.mnemon/runtime/MEMORY.md', bytes('memory'));
  const adapter = fixtureAdapter('pluginData');

  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, [], '缺门面时不得在 $DSH_HOME 下按同名相对路径去读');
  assert.ok(out.warnings.some((w) => w.includes('系统主目录')), '必须如实说明为什么什么都没收集');

  const sections = new Map<string, unknown>([['pluginData', {
    version: 1,
    files: [{ relativePath: '.mnemon/runtime/MEMORY.md', data: bytes('memory'), contentHash: sha256Hex(bytes('memory')) }],
  }]]);
  const target = makeContext('linux', '/home/bob', 'web');
  const items = await adapter.analyzeImport(
    { version: 1, files: [{ relativePath: '.mnemon/runtime/MEMORY.md', data: bytes('memory'), contentHash: sha256Hex(bytes('memory')) }] },
    makeImportContext(target, sections),
  );
  assert.deepEqual(items.map((i) => i.kind), ['Error']);
  assert.equal(await target.fs.exists('.mnemon/runtime/MEMORY.md'), false);
});

test('注入假来源：来源表可替换（测试与未来扩展都走同一条路）', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('.my-plugin/a.json', bytes('{}'));
  const fake: PluginDataSource[] = [{
    id: 'fake', packages: ['x'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.my-plugin', role: 'config' }],
  }];
  const adapter = new PluginDataAdapter('pluginData', { sources: fake, env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.my-plugin/a.json']);
});

/**
 * 审计 P2-7（并发回归）：同一 adapter 上并发两路导出，区域归属与告警必须各归各。
 *
 * 触发点：把 A 的 homeFs.readFile 挂上闸门 —— A 的清单先解析完（区域表与告警已就位），
 * 卡在「读内容」处；这期间 B 完整跑完一路导出。旧实现把区域表/告警放在实例字段上，
 * B 会覆盖 A 的那份 ⇒ A 的单元 id 退化成「区域内的裸路径」、A 的告警被 B 的空数组冲掉。
 */
test('审计 P2-7（并发回归）：同一 adapter 并发两路导出，区域归属与告警互不串台', async () => {
  const declare = async (ctx: ReturnType<typeof ctxFor>, pkg: string, area: string): Promise<void> => {
    await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { [pkg]: '^1.0.0' } })));
    await ctx.fs.writeFile(
      `profiles/web/node_modules/${pkg}/package.json`,
      bytes(JSON.stringify({ name: pkg, dsh: { dataDirs: [{ path: area, role: 'config' }] } })),
    );
  };

  const ctxA = ctxFor(HOME);
  await declare(ctxA, 'dsh-a', '.alpha-plugin');
  await ctxA.fs.writeFile('.alpha-plugin/state.json', bytes('{"a":1}'));
  // 凭据形状文件：A 这一路必须带「剔除凭据文件」告警（用来分辨告警有没有被 B 冲掉）
  await ctxA.fs.writeFile('.alpha-plugin/credentials.yaml', bytes('token: SECRET-VALUE'));

  const ctxB = ctxFor('/home/bob');
  await declare(ctxB, 'dsh-b', '.beta-plugin');
  await ctxB.fs.writeFile('.beta-plugin/state.json', bytes('{"b":2}'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const gated = gatedReadFile(ctxA.homeFs!);
  ctxA.homeFs = gated.facade;

  const pendingA = adapter.export(ctxA, { includeSecrets: false });
  await gated.atGate; // A 的清单已解析，正卡在「读内容」
  const outB = await adapter.export(ctxB, { includeSecrets: false });
  gated.release();
  const outA = await pendingA;

  assert.deepEqual(outA.data.files.map((f) => f.relativePath), ['.alpha-plugin/state.json']);
  assert.deepEqual(
    adapter.listUnits(outA).map((u) => u.id),
    ['pluginData:.alpha-plugin'],
    'A 的单元必须按 A 自己的区域表归组（旧实现会被 B 的区域表覆盖成裸路径）',
  );
  assert.ok(
    outA.warnings.some((w) => w.includes('凭据文件')),
    `A 的告警不得被并发的 B 冲掉，实际：${JSON.stringify(outA.warnings)}`,
  );

  assert.deepEqual(outB.data.files.map((f) => f.relativePath), ['.beta-plugin/state.json']);
  assert.deepEqual(adapter.listUnits(outB).map((u) => u.id), ['pluginData:.beta-plugin']);
  assert.ok(!outB.warnings.some((w) => w.includes('凭据文件')), 'B 不得继承 A 的告警');
});

// ── A 方案 · dshHome 根（$DSH_HOME）与双 root 身份 ─────────────────────────────

const dshSrc = (areas: PluginDataSource['areas']): PluginDataSource[] => [
  { id: 'fixture-dsh', packages: ['fixture-dsh'], evidence: 'fixture', areas },
];

test('A 方案 · dshHome 根：包内 ref 带 @$/ 前缀，单元 id 不撞 osHome 同名区域', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('storages/schedule.json', bytes('{"v":2}'));
  await ctx.fs.writeFile('dup/a.json', bytes('{"root":"os"}'));
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([
      { root: 'dshHome', relPath: 'storages', role: 'config' },
      { root: 'dshHome', relPath: 'dup', role: 'config' },
      { root: 'osHome', relPath: 'dup', role: 'config' },
    ]),
  });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath).sort(), ['@$/dup/a.json', '@$/storages/schedule.json', 'dup/a.json']);
  assert.deepEqual(adapter.listUnits(out).map((u) => u.id).sort(), ['pluginData:@$dup', 'pluginData:@$storages', 'pluginData:dup']);
});

test('unit id 加包名：两个插件都写 dsh.dataDirs[].id "runtime" 时不再共用一个单元', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('.a/state.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('.b/state.json', bytes('{"b":2}'));
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: [
      { id: 'declared:dsh-a', packages: ['dsh-a'], evidence: 'documented', areas: [{ root: 'osHome', relPath: '.a', role: 'config', areaId: 'runtime' }] },
      { id: 'declared:dsh-b', packages: ['dsh-b'], evidence: 'documented', areas: [{ root: 'osHome', relPath: '.b', role: 'config', areaId: 'runtime' }] },
    ],
  });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    adapter.listUnits(out).map((u) => u.id).sort(),
    ['pluginData:id:dsh-a/runtime', 'pluginData:id:dsh-b/runtime'],
    '同 areaId 不同包名必须落成两个单元，否则勾选会串到另一处数据上',
  );
});

test('A 方案 · dshHome 根：敏感文件名（id_rsa / token.json / *.pem）不下行', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('plugin-data/p/ok.json', bytes('{}'));
  await ctx.fs.writeFile('plugin-data/p/id_rsa', bytes('PRIVATE'));
  await ctx.fs.writeFile('plugin-data/p/token.json', bytes('{"token":"x"}'));
  await ctx.fs.writeFile('plugin-data/p/cert/server.pem', bytes('PEM'));
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([{ root: 'dshHome', relPath: 'plugin-data/p', role: 'config' }]),
  });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/plugin-data/p/ok.json']);
  assert.ok(out.warnings.some((w) => w.includes('凭据文件')), '剔除必须留告警');
});

test('A 方案 · cache 挖洞：更浅的 config 区域不收子级 cache 目录', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('bot/state.json', bytes('{"bots":[]}'));
  await ctx.fs.writeFile('bot/chat-index.sqlite', bytes('SQLITE'));
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([
      { root: 'dshHome', relPath: 'bot', role: 'config' },
      { root: 'dshHome', relPath: 'bot/chat-index.sqlite', role: 'cache' },
    ]),
  });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/bot/state.json']);
});

test('A 方案 · 跨机导入：@$/ ref 在没有导出期状态的机器上照样放行', async () => {
  const dst = ctxFor(HOME);
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([{ root: 'dshHome', relPath: 'storages', role: 'config' }]),
  });
  const data: FilesSection = {
    version: 1,
    files: [{ relativePath: '@$/storages/schedule.json', data: bytes('{"v":2}'), contentHash: sha256Hex(bytes('{"v":2}')) }],
  };
  const sections = new Map<string, unknown>([['pluginData', data]]);
  const items = await adapter.analyzeImport(data, makeImportContext(dst, sections));
  assert.equal(items.length, 1);
  assert.equal(items[0]!.kind, 'Create', `跨机必须放行，实际：${JSON.stringify(items)}`);
  const r = await adapter.applyItem(items[0]!, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  assert.equal(Buffer.from(await dst.fs.readFile('storages/schedule.json')).toString(), '{"v":2}');
});

test('A 方案 · 目标存在但读不出：判 Skip 并说明，绝不静默', async () => {
  const dst = ctxFor(HOME);
  await dst.fs.writeFile('storages/schedule.json', bytes('{}'));
  const inner = dst.fs;
  dst.fs = new Proxy(inner, {
    get(target, prop) {
      const value = Reflect.get(target, prop) as unknown;
      // 先按方法名接手：内存 fs 没实现 listRecursiveDetailed 时 Reflect.get 是 undefined，
      // 若先判 typeof 就会漏掉这次注入（这条用例就是为了钉住「读不出必须报 Skip」）。
      if (prop === 'listRecursiveDetailed' || prop === 'listRecursive') {
        return async (rel: string) => {
          if (rel === 'storages') throw Object.assign(new Error('denied'), { code: 'EACCES' });
          return (value as (p: string) => Promise<unknown>).call(target, rel);
        };
      }
      if (typeof value !== 'function') return value;
      return (value as (...a: unknown[]) => unknown).bind(target);
    },
  });
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([{ root: 'dshHome', relPath: 'storages', role: 'config' }]),
  });
  const data: FilesSection = { version: 1, files: [{ relativePath: '@$/storages/schedule.json', data: bytes('{}'), contentHash: sha256Hex(bytes('{}')) }] };
  const items = await adapter.analyzeImport(data, makeImportContext(dst, new Map([['pluginData', data]])));
  assert.equal(items[0]!.kind, 'Skip');
  assert.deepEqual(items[0]!.target, { adapter: 'pluginData', ref: '@$/storages/schedule.json' });
  assert.ok(items[0]!.description.length > 0);
  // Skip 永不写目标，但缺口清单要靠 target.ref 把它翻成一条可定位的 target-unreadable：
  // 少了 target 这条告警就静默消失，用户只会觉得「目录没导出也没提示」。
  const gaps = buildImportGaps({ items, msg: (key) => key });
  assert.deepEqual(gaps.skipped.map((gap) => gap.code), ['target-unreadable']);
  assert.equal(gaps.skipped[0]!.path, '@$/storages/schedule.json');
  assert.equal(gaps.skipped[0]!.itemId, items[0]!.id);
});

test('A 方案 · analyzeImport 面对垃圾 ref 永不抛', async () => {
  const dst = ctxFor(HOME);
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([{ root: 'dshHome', relPath: 'storages', role: 'config' }]),
  });
  const bad = ['../../etc/passwd', '@$', '@$/', 'C:/x', '\\\\server\\share\\x', '@$/storages/../../x'];
  const data: FilesSection = {
    version: 1,
    files: bad.map((p) => ({ relativePath: p, data: bytes('{}'), contentHash: sha256Hex(bytes('{}')) })),
  };
  const items = await adapter.analyzeImport(data, makeImportContext(dst, new Map([['pluginData', data]])));
  assert.equal(items.length, bad.length);
  assert.ok(items.every((i) => i.kind !== 'Create'), '垃圾 ref 一个都不许放行');
});

test('A 方案 · applyItem 拒绝伪造 ref（纵深防御）', async () => {
  const dst = ctxFor(HOME);
  const adapter = new PluginDataAdapter('pluginData', {
    env: {},
    sources: dshSrc([{ root: 'dshHome', relPath: 'storages', role: 'config' }]),
  });
  const sections = new Map<string, unknown>();
  const r = await adapter.applyItem(
    { id: 'x', kind: 'Create', adapter: 'pluginData', description: '', severity: 'info', target: { adapter: 'pluginData', ref: '@$/etc/passwd' } },
    makeImportContext(dst, sections),
  );
  assert.equal(r.ok, false);
  assert.equal(await dst.fs.exists('etc/passwd'), false);
});

test('A 方案 · 认领集：内置 dshHome 区域的首段目录可被 extras 让位', () => {
  const tops = claimedDshHomeTopLevels();
  assert.ok(tops.includes('storages'), `实际：${tops.join(',')}`);
  assert.ok(tops.includes('bot'));
  assert.ok(tops.every((t) => !t.includes('/')), '只返顶层段');
});

test('A 方案 · ds-bot 区域：DSH_HOME 不算覆盖，只有 DS_BOT_HOME 才跳过', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('bot/state.json', bytes('{"pid":1}'));
  await ctx.fs.writeFile('bot/logs/run.log', bytes('noise'));

  // 真机几乎都设了 DSH_HOME；该区域的根本来就是 $DSH_HOME ⇒ 不得因此整区域跳过（exec-s5 真机复现的缺陷）
  const normal = new PluginDataAdapter('pluginData', { env: { DSH_HOME: 'D:\\elsewhere\\.dsh' } });
  const kept = await normal.export(ctx, { includeSecrets: false });
  const refs = kept.data.files.map((f) => f.relativePath);
  assert.ok(refs.includes('@$/bot/state.json'), 'DSH_HOME 被设置不该挡住 $DSH_HOME 下的内置区域');
  assert.ok(!refs.some((r) => r.includes('/logs/')), 'logs 必须被 excludeRel 剔掉');

  // 真正会把工作区搬走的是 DS_BOT_HOME ⇒ 跳过并如实报出变量名
  const moved = new PluginDataAdapter('pluginData', { env: { DS_BOT_HOME: 'D:\\bot-data' } });
  const skipped = await moved.export(ctx, { includeSecrets: false });
  assert.deepEqual(skipped.data.files.map((f) => f.relativePath).filter((r) => r.includes('bot/')), []);
  assert.ok(skipped.warnings.some((w) => w.includes('DS_BOT_HOME')), '必须说明是哪个变量搬走了它');
});

test('ds-bot 内置来源按 STORAGE_MANIFEST 适配：只带团队持久数据，不带凭据/锁/缓存/临时项', async () => {
  const ctx = ctxFor(HOME);
  const keptFiles = [
    'bot/state.json',
    'bot/memory/journal.jsonl',
    'bot/ledger/group.jsonl',
    'bot/coordination.sqlite',
    'bot/im/channel.json',
    'bot/learning/state.json',
    'bot/plugin-data/pkg/data.json',
    'bot/browser-profiles/b1/prefs.json',
    'bot/avatars/a.png',
  ];
  const droppedFiles = [
    'bot/.env',
    'bot/api-tokens.json',
    'bot/api-uploads/file.bin',
    'bot/browser-profiles/b1/cookies.json',
    'bot/chat-index.sqlite',
    'bot/chat-index.sqlite-wal',
    'bot/usage.sqlite',
    'bot/usage.sqlite-shm',
    'bot/chat-tails/b1.json',
    'bot/chat-map/x',
    'bot/connectors/x/grok/auth.json',
    'bot/inflight.json',
    'bot/logs/run.log',
    'bot/mcp.json',
    'bot/memory/reviewed.json',
    'bot/ocr.json',
    'bot/phone.json',
    'bot/plugin-catalog-cache.json',
    'bot/plugin-kill-list.json',
    'bot/secret-files/x',
    'bot/secret-refs/x',
    'bot/secrets.json',
    'bot/secrets.lock',
    'bot/state.lock',
    'bot/state.json.123.abc.tmp',
    'bot/telemetry.json',
    'bot/transfer-wal/x',
    'bot/ui-plugin-consent.json',
    'bot/update.json',
    'bot/workspace/notes.md',
    'bot/xai-plan.json',
  ];
  for (const rel of [...keptFiles, ...droppedFiles]) {
    await ctx.fs.writeFile(rel, bytes('x'));
  }

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    out.data.files.map((f) => f.relativePath).sort(),
    keptFiles.map((rel) => `@$/${rel}`).sort(),
  );
  const unitIds = adapter.listUnits(out).map((u) => u.id).sort();
  assert.ok(unitIds.includes('pluginData:@$bot/state.json'), '团队状态可单独勾选');
  assert.ok(unitIds.includes('pluginData:@$bot/memory'), '记忆可单独勾选');
  assert.ok(unitIds.includes('pluginData:@$bot/coordination.sqlite'), '协调数据库可单独勾选');
  assert.ok(unitIds.includes('pluginData:@$bot/plugin-data'), '插件存储可单独勾选');
  assert.ok(unitIds.includes('pluginData:@$bot/browser-profiles'), '浏览器配置可单独勾选');
  assert.ok(unitIds.every((id) => !id.includes('connectors') && !id.includes('logs')), '敏感/可重建路径不产生单元');
});

test('AU-1：外部大条目按根内相对路径重映射后写入真实字节（不是空的 file.data）', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('bot/state.json', bytes('old'));
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const content = bytes('x'.repeat(64 * 1024));
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'dcm-au1-'));
  const src = path.join(tmp, 'big.bin');
  await fsp.writeFile(src, content);
  try {
    const ref = '@$/bot/state.json';
    const sections = new Map([[adapter.id, {
      files: [{ relativePath: ref, data: new Uint8Array(0), contentHash: sha256Hex(content) }],
    }]]);
    const importCtx = makeImportContext(ctx, sections, {
      externalEntries: new Map([[ref, { path: src, size: content.length }]]),
    });
    const item = {
      id: adapter.id + ':' + ref, adapter: adapter.id, kind: 'Conflict',
      target: { adapter: adapter.id, ref },
    } as unknown as PlanItem;
    const r = await adapter.applyItem(item, importCtx);
    assert.equal(r.ok, true, r.ok ? '' : ((r as { message?: string }).message ?? ''));
    assert.deepEqual(await ctx.fs.readFile('bot/state.json'), content, '旁路临时文件的字节必须落到目标，不能是 0 字节');
  } finally {
    await fsp.rm(tmp, { recursive: true, force: true });
  }
});

test('AU-6：storages 下未认领的条目、锁文件与读不出的目录都必须留痕', async () => {
  const ctx = ctxFor(HOME);
  // 只影响 storages 顶层枚举（本分区的 listRelPaths 按区域走，不递归）
  ctx.fs.listRecursiveDetailed = async () => ({
    paths: ['storages/schedule.json', 'storages/mcp_connector.json.bak-20261024', 'storages/live.lock'],
    skippedLinks: [], skippedDepDirs: [], followedLinks: 0,
    unreadableDirs: ['storages/locked-dir'],
  });
  // 已声明的那几条必须先落盘：区域按声明枚举，缺文件会在读的时候 ENOENT
  await ctx.fs.writeFile('storages/schedule.json', bytes('{}'));
  await ctx.fs.writeFile('storages/dsh_prompt.json', bytes('{}'));
  await ctx.fs.writeFile('storages/deep-ptc-project-cards.json', bytes('{}'));
  // 枚举命中的路径也必须真实存在（readMember 会读）：这两条正是「未认领」与「锁文件」的样本
  await ctx.fs.writeFile('storages/mcp_connector.json.bak-20261024', bytes('{}'));
  await ctx.fs.writeFile('storages/live.lock', bytes(''));
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const joined = out.warnings.join('\n');
  assert.match(joined, /mcp_connector\.json\.bak-20261024/, '未认领条目必须被点名（否则谁也导不出、用户也看不见）');
  assert.match(joined, /1 个瞬时锁文件/, '锁文件走「跳过」而不是「未认领」');
  assert.match(joined, /locked-dir/, '读不出的目录必须留痕，且不计入未认领');
  assert.ok(!joined.includes('schedule.json'), '已认领的文件不得进未认领清单');
});

// ── 插件数据分区默认不自动包含：均需显式勾选，支持按区域白名单（includeItems）细选 ──

test('pluginData / pluginAssets 默认不自动包含；显式导出或按 includeItems 细选均正常收集', async () => {
  assert.equal(new PluginDataAdapter('pluginData', { env: {} }).defaultIncluded, false);
  assert.equal(new PluginDataAdapter('pluginAssets', { env: {} }).defaultIncluded, false);

  const ctx = ctxFor(HOME);
  await seedHome(ctx);
  await ctx.fs.writeFile('.mnemon/documents/notes.md', bytes('docs'));
  const adapter = fixtureAdapter('pluginData');

  // 按区域白名单只收 mnemon/data 与 mnemon/documents（不带 runtime 与 wallpaper）
  const narrowed = await adapter.export(ctx, {
    includeSecrets: false,
    includeItems: { pluginData: ['pluginData:.mnemon/data', 'pluginData:.mnemon/documents'] },
  });
  assert.deepEqual(
    narrowed.data.files.map((f) => f.relativePath).sort(),
    ['.mnemon/data/body.db', '.mnemon/documents/notes.md'],
  );

  // 未传 includeItems 时全量收集该分区全部区域
  const explicit = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    explicit.data.files.map((f) => f.relativePath).sort(),
    [
      '.dsh-wallpaper-engine/config.json',
      '.mnemon/data/body.db',
      '.mnemon/documents/notes.md',
      '.mnemon/runtime/MEMORY.md',
    ],
  );
});

test('#163 · 位置被环境变量覆盖：出告警并跳过该区域（既有语义钉住，不静默）', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('.dsh-wallpaper-engine/config.json', bytes('{"a":1}'));
  const adapter = fixtureAdapter('pluginData', { DSH_WE_DATA_DIR: '/srv/we-data' });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, [], '覆盖后的位置一律不猜，本次不收');
  assert.ok(
    out.warnings.some((w) => w.includes('环境变量')),
    `必须点名被覆盖的区域，实际告警：${JSON.stringify(out.warnings)}`,
  );
});

test('#163 · 绝对路径声明：收集期只出告警、不静默吞（normalizeHomeRel 继续拒绝）', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile(
    'profiles/web/package.json',
    bytes(JSON.stringify({ dependencies: { 'dsh-abs': '^1.0.0' } })),
  );
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-abs/package.json',
    bytes(JSON.stringify({
      name: 'dsh-abs',
      dsh: { dataDirs: [{ path: '/abs/plugin', role: 'config' }, { path: 'C:/x', role: 'config' }] },
    })),
  );
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, []);
  const joined = out.warnings.join('\n');
  assert.match(joined, /\/abs\/plugin/, `绝对路径声明必须被点名，实际：${joined}`);
  assert.match(joined, /C:\/x/, `Windows 绝对路径声明也必须被点名，实际：${joined}`);
  assert.match(joined, /被忽略/, '告警要说明「这条声明被忽略」，而不是静默丢弃');
});

/**
 * 声明一个装在 `profiles/web` 里的假插件，并把它 `resolve` 指向的位置写进它的配置文件。
 *
 * `dataDirs[0].path` 是本机默认位置（也是回落位置）：`F1-01` 要证明的正是「未授权的外部位置
 * 不再按这个默认位置被静默收集」。
 */
async function seedDeclaredResolve(
  ctx: ReturnType<typeof makeContext>,
  pkg: string,
  area: Record<string, unknown>,
  configValue: string,
  configPath = '.outside-plugin/config.json',
): Promise<void> {
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { [pkg]: '^1.0.0' } })));
  await ctx.fs.writeFile(
    `profiles/web/node_modules/${pkg}/package.json`,
    bytes(JSON.stringify({ name: pkg, dsh: { dataDirs: [area] } })),
  );
  await ctx.fs.writeFile(configPath, bytes(JSON.stringify({ dataPath: configValue })));
}

test('F1-01 未授权的外部位置：不回落收集，零文件 + 一条告警', async () => {
  const ctx = ctxFor(HOME);
  await seedDeclaredResolve(
    ctx,
    'dsh-outside',
    {
      path: '.outside-plugin',
      role: 'config',
      resolve: { from: '.outside-plugin/config.json', key: 'dataPath' },
    },
    'D:/GameData/pluginData',
  );
  // 默认位置上真有文件：旧实现会把它们当「没解析成功 ⇒ 按声明路径收」静默带走
  await ctx.fs.writeFile('.outside-plugin/state.json', bytes('{"a":1}'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    out.data.files.map((f) => f.relativePath),
    [],
    '未授权的外部位置不得回落到声明路径收集（未授权，已跳过）',
  );
  assert.equal(
    out.warnings.filter((w) => w.includes('.outside-plugin')).length,
    1,
    `告警必须保留一条，实际：${JSON.stringify(out.warnings)}`,
  );
});

test('F1-01 环境变量为空：正常回落到声明路径，且不告警', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-env': '^1.0.0' } })));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-env/package.json',
    bytes(JSON.stringify({ name: 'dsh-env', dsh: { dataDirs: [{ path: '.env-plugin', role: 'config', env: ['ENV_PLUGIN_DIR'] }] } })),
  );
  await ctx.fs.writeFile('.env-plugin/state.json', bytes('{"a":1}'));

  const adapter = new PluginDataAdapter('pluginData', { env: { ENV_PLUGIN_DIR: '   ' } });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.env-plugin/state.json']);
  assert.equal(
    out.warnings.filter((w) => w.includes('.env-plugin')).length,
    0,
    `值空等于「没设」，不该告警，实际：${JSON.stringify(out.warnings)}`,
  );
});

test('F1-01 注入来源被环境变量覆盖：仍按既有语义跳过（不因本次收窄而放开）', async () => {
  const ctx = ctxFor(HOME);
  await seedHome(ctx);
  const adapter = fixtureAdapter('pluginData', { DSH_WE_DATA_DIR: 'D:/Elsewhere' });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath).sort(), ['.mnemon/data/body.db', '.mnemon/runtime/MEMORY.md']);
  assert.ok(out.warnings.some((w) => w.includes('.dsh-wallpaper-engine')), '覆盖必须点名该区域');
});

/** 父区域 + 子区域同住一棵树：`hero.png` 归子区（assets），`settings.json` 归父区（config） */
const overlapSources: PluginDataSource[] = [{
  id: 'pkg-o',
  packages: ['pkg-o'],
  evidence: 'fixture',
  areas: [
    { root: 'osHome', relPath: '.pkg-o', role: 'config' },
    { root: 'osHome', relPath: '.pkg-o/assets', role: 'assets' },
  ],
}];

async function seedOverlap(ctx: ReturnType<typeof makeContext>): Promise<void> {
  await ctx.fs.writeFile('.pkg-o/settings.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('.pkg-o/assets/hero.png', bytes('img'));
}

test('P0-1 父子扣除固定生效：父区不带走子区文件，报告如实统计收敛文件数', async () => {
  const ctx = ctxFor(HOME);
  await seedOverlap(ctx);
  const adapter = new PluginDataAdapter('pluginData', { sources: overlapSources, env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    out.data.files.map((f) => f.relativePath),
    ['.pkg-o/settings.json'],
    '父子扣除为 v1 固定语义，父区不得重复带走子区文件',
  );
  const line = out.warnings.find((w) => w.includes('归属收敛'));
  assert.ok(line, `必须报出归属收敛数，实际：${JSON.stringify(out.warnings)}`);
  assert.match(line, /因归属收敛不再重复/, `实际：${line}`);
  assert.match(line, /^1 个文件/, `计数必须等于被扣的 1 个文件，实际：${line}`);
});

/**
 * §6.3 场景二：`resolve` 让路径搬家。
 *
 * 红证据（`stableIdentity` 关闭 = 实现前的行为）：同一块数据在 T1/T2 拿到两个不同的单元 id，
 * 用户勾选随之丢失。身份稳定后两次都必须是同一个 `DataIdentity`。
 */
test('P1-1 场景二：resolve 搬家后身份不变；关着开关仍按旧路径派生（勾选会丢）', async () => {
  const unitIdsOf = async (configValue: string, stableIdentity: boolean): Promise<string[]> => {
    const ctx = ctxFor(HOME);
    await seedDeclaredResolve(
      ctx,
      'dsh-move',
      { path: '.p/data', role: 'config', resolve: { from: '.p/config.json', key: 'dataPath' } },
      configValue,
      '.p/config.json',
    );
    await ctx.fs.writeFile(configValue + '/state.json', bytes('{"a":1}'));
    const adapter = new PluginDataAdapter('pluginData', { env: {}, stableIdentity });
    const out = await adapter.export(ctx, { includeSecrets: false });
    return adapter.listUnits(out).map((u) => u.id);
  };
  // 旧形态：路径变 ⇒ 身份变（这正是 V3-A-01 的后果）
  assert.deepEqual(await unitIdsOf('.p/data', false), ['pluginData:.p/data']);
  assert.deepEqual(await unitIdsOf('.p/data-moved', false), ['pluginData:.p/data-moved'], '旧行为：同一块数据换了身份');
  // 身份稳定：锚在声明路径上，两次同一个身份
  assert.deepEqual(await unitIdsOf('.p/data', true), ['pluginData:id:dsh-move/data']);
  assert.deepEqual(await unitIdsOf('.p/data-moved', true), ['pluginData:id:dsh-move/data'], '路径变了身份不变');
});

/**
 * §6.3 场景一：声明没有 `id` → 自动补派生身份（阶段一），旧路径键进别名表。
 */
test('P1-1 场景一：无 id 区域获得派生身份，旧路径键经别名表接回', async () => {
  const ctx = ctxFor(HOME);
  const sources: PluginDataSource[] = [{
    id: 'declared:dsh-noid', packages: ['dsh-noid'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.noid/data', role: 'config' }],
  }];
  await ctx.fs.writeFile('.noid/data/store.json', bytes('{"a":1}'));
  const adapter = new PluginDataAdapter('pluginData', { sources, env: {}, stableIdentity: true });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(adapter.listUnits(out).map((u) => u.id), ['pluginData:id:dsh-noid/data']);
  const table = buildIdentityTable(sources);
  const remap = remapSelection(['pluginData:.noid/data'], table, 'pluginData');
  assert.deepEqual([...remap.effective], ['pluginData:id:dsh-noid/data'], '旧勾选接回新身份');
  assert.deepEqual(remap.unmapped, []);
});

/**
 * §6.3 场景三：父子 + 跨分区（父 config、子 assets）—— 扣掉之后同一份字节只进一个分区。
 */
test('P1-1 场景三：父子跨分区只进子区，父区不再带同一份文件', async () => {  const ctx = ctxFor(HOME);
  const sources: PluginDataSource[] = [{
    id: 'declared:dsh-pkg-a', packages: ['dsh-pkg-a'], evidence: 'fixture',
    areas: [
      { root: 'osHome', relPath: '.pkg-a', role: 'config', declaredId: 'main' },
      { root: 'osHome', relPath: '.pkg-a/media/assets', role: 'assets', declaredId: 'assets', parentIndex: 0, parentRelPath: 'media/assets' },
    ],
  }];
  await ctx.fs.writeFile('.pkg-a/settings.json', bytes('{}'));
  await ctx.fs.writeFile('.pkg-a/media/assets/hero.png', bytes('img'));

  const config = new PluginDataAdapter('pluginData', { sources, env: {} });
  const assets = new PluginDataAdapter('pluginAssets', { sources, env: {} });
  const configOut = await config.export(ctx, { includeSecrets: false });
  const assetOut = await assets.export(ctx, { includeSecrets: false });
  assert.deepEqual(configOut.data.files.map((f) => f.relativePath), ['.pkg-a/settings.json']);
  assert.deepEqual(assetOut.data.files.map((f) => f.relativePath), ['.pkg-a/media/assets/hero.png']);
});

/* ------------------------------------------------ P1-3 包内 areas[] */

test('P1-3 写入侧：导出后能报出包内区域清单（只有身份与位置，不含内容）', async () => {
  const ctx = ctxFor(HOME);
  const sources: PluginDataSource[] = [{
    id: 'declared:dsh-area', packages: ['dsh-area'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.area/data', role: 'config' }],
  }];
  await ctx.fs.writeFile('.area/data/a.json', bytes('{}'));
  const adapter = new PluginDataAdapter('pluginData', { sources, env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(adapter.areaManifestOf(out), [{
    section: 'pluginData',
    pkg: 'dsh-area',
    areaId: 'data',
    root: 'osHome',
    relPath: '.area/data',
    identity: 'id:dsh-area/data',
  }]);
});

test('P1-3 导入校验①：包里没有 areas[] ⇒ 记 legacy，不拒', () => {
  const review = judgeBundleAreas(undefined, buildIdentityTable([]), 'pluginData');
  assert.equal(review.legacy, true);
  assert.deepEqual(review.anomalies, []);
});

test('P1-3 导入校验②：本机没装该插件 ⇒ unknown-package（不拒整包）', () => {
  const local = buildIdentityTable([{
    id: 'declared:dsh-mine', packages: ['dsh-mine'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.mine', role: 'config' }],
  }]);
  const review = judgeBundleAreas([{
    section: 'pluginData', pkg: 'dsh-absent', areaId: 'data', root: 'osHome',
    relPath: '.absent/data', identity: 'id:dsh-absent/data',
  }], local, 'pluginData');
  assert.equal(review.legacy, false);
  assert.deepEqual(review.anomalies.map((a) => a.verdict), ['unknown-package']);
});

test('P1-3 导入校验③：声明已改（同 pkg 同 areaId、位置不同）⇒ declaration-changed 且身份仍匹配', () => {
  const local = buildIdentityTable([{
    id: 'declared:dsh-x', packages: ['dsh-x'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.x/new', role: 'config', declaredId: 'data' }],
  }]);
  const moved = judgeBundleAreas([{
    section: 'pluginData', pkg: 'dsh-x', areaId: 'data', root: 'osHome',
    relPath: '.x/old', identity: 'id:dsh-x/data',
  }], local, 'pluginData');
  // 身份一致 ⇒ 位置变了也照样匹配（这正是身份稳定的目的）
  assert.deepEqual(moved.anomalies, []);
  assert.equal(moved.matched.length, 1);
  // 身份对不上但同 pkg 存在 ⇒ 声明已变
  const renamed = judgeBundleAreas([{
    section: 'pluginData', pkg: 'dsh-x', areaId: 'other', root: 'osHome',
    relPath: '.x/other', identity: 'id:dsh-x/other',
  }], local, 'pluginData');
  assert.deepEqual(renamed.anomalies.map((a) => a.verdict), ['declaration-changed']);
});

/* ------------------------------------------------ P1-2 全来源 owner 收敛接线 */

/** 内置 `mnemon` 与一条自述声明抢同一个物理目录 `.mnemon/data` */
const convergenceSources: PluginDataSource[] = [
  {
    id: 'mnemon',
    packages: ['dsh-mnemon'],
    evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.mnemon/data', role: 'config' }],
  },
  {
    id: 'declared:dsh-dup',
    packages: ['dsh-dup'],
    evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.mnemon/data', role: 'config' }],
  },
];

test('P0-3 / P1-2 非父子同路径重叠：不再自动选边收敛，冲突双方安全跳过并产出 overlap.conflict 诊断', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('.mnemon/data/body.db', bytes('db'));
  const adapter = new PluginDataAdapter('pluginData', { sources: convergenceSources, env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, [], '冲突区域双方均安全跳过，不静默选边');
  assert.ok(
    out.diagnostics?.some((d) => d.code === 'overlap.conflict' && d.severity === 'error'),
    `应产出 overlap.conflict 错误诊断，实际：${JSON.stringify(out.diagnostics)}`,
  );
});

/* ------------------------------------------------ P1-12b 结构化提示的生产端 */

test('P1-12b ①：未授权位置产出一条 notAuthorized 提示，warnings 不新增机器码', async () => {
  const ctx = ctxFor(HOME);
  await seedDeclaredResolve(
    ctx,
    'dsh-hint-out',
    { path: '.hint-out', role: 'config', resolve: { from: '.hint-out/config.json', key: 'dataPath' } },
    'D:/GameData/hint',
    '.hint-out/config.json',
  );
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const hint = out.hints?.find((h) => h.kind === 'notAuthorized');
  assert.ok(hint, `必须产出 notAuthorized 提示，实际：${JSON.stringify(out.hints)}`);
  assert.equal(hint.plugin, 'dsh-hint-out');
  assert.equal(hint.field, 'allowOutsideHome: true', 'field 必须是用户能照抄的那一行');
  assert.match(hint.target ?? '', /GameData/, '要带上当前指向的位置');
  assert.doesNotMatch(out.warnings.join('\n'), /notAuthorized|not-allowed|forbidden/, 'warnings 里不许拼机器码');
});

test('P1-12b ②：环境变量覆盖产出一条 envOverride（带变量名与当前指向）', async () => {
  const ctx = ctxFor(HOME);
  await seedHome(ctx);
  const adapter = fixtureAdapter('pluginData', { DSH_WE_DATA_DIR: 'D:/Elsewhere/we' });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const hint = out.hints?.find((h) => h.kind === 'envOverride');
  assert.ok(hint, `必须产出 envOverride 提示，实际：${JSON.stringify(out.hints)}`);
  assert.equal(hint.envVar, 'DSH_WE_DATA_DIR');
  assert.match(hint.target ?? '', /Elsewhere/);
  assert.equal(
    out.warnings.some((w) => w.includes('envOverride') || w.includes('resolved')),
    false,
    'warnings 里不许拼机器码',
  );
});

test('P1-12b ③：被丢弃的子规则产出一条 droppedRule（带字段名与原值）', async () => {
  const ctx = ctxFor(HOME);
  // 走真实声明扫描：非法 exclude 项（以 / 结尾）会被丢成一条 pattern warning
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-hint-rule': '^1.0.0' } })));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-hint-rule/package.json',
    bytes(JSON.stringify({
      name: 'dsh-hint-rule',
      dsh: { dataDirs: [{ path: '.hint-rule', role: 'config', exclude: ['cache/'] }] },
    })),
  );
  await ctx.fs.writeFile('.hint-rule/state.json', bytes('{"a":1}'));
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.hint-rule/state.json'], '区域本身照常收集');
  const hint = out.hints?.find((h) => h.kind === 'droppedRule');
  assert.ok(hint, `必须产出 droppedRule 提示，实际：${JSON.stringify(out.hints)}`);
  assert.equal(hint.field, 'exclude', 'field 必须是用户能照抄进 package.json 的键名');
  assert.equal(hint.value, 'cache/');
  assert.equal(hint.plugin, 'dsh-hint-rule');
});

test('P1-1b 宿主接线契约：默认关闭（isStableIdentityEnabled=false）；开启时 preview 产出可用身份表算迁移预览', async () => {
  const ctx = ctxFor(HOME);
  const sources: PluginDataSource[] = [{
    id: 'declared:dsh-wire', packages: ['dsh-wire'], evidence: 'fixture',
    areas: [{ root: 'osHome', relPath: '.wire/data', role: 'config' }],
  }];
  await ctx.fs.writeFile('.wire/data/a.json', bytes('{}'));

  const offAdapter = new PluginDataAdapter('pluginData', { sources, env: {} });
  assert.equal(offAdapter.isStableIdentityEnabled(), false, 'stableIdentity 缺省必须为关');

  const onAdapter = new PluginDataAdapter('pluginData', { sources, env: {}, stableIdentity: true });
  assert.equal(onAdapter.isStableIdentityEnabled(), true);
  const preview = await onAdapter.preview(ctx, { includeSecrets: false });
  const table = onAdapter.identityTableOf(preview.section);
  assert.ok(table !== undefined, 'preview 后必须能拿到本轮身份表');
  const mig = previewSectionIdentityMigration(table, ['pluginData:.wire/data', 'pluginData:.gone/old'], 'pluginData');
  assert.deepEqual(mig, { reidentified: 1, mappedSelections: 1, unmappedSelections: 1 });
});

test('children 语义：父级 include 白名单默认排除未声明缓存，子区域独立生效且触发 pruneDirs 扫描剪枝', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-wl': '1.0.0' } })));
  await ctx.fs.writeFile('profiles/web/node_modules/dsh-wl/package.json', bytes(JSON.stringify({
    name: 'dsh-wl',
    dsh: {
      dataDirsVersion: 1,
      dataDirs: [
        {
          path: '.wl-app',
          role: 'config',
          include: ['config.json'],
          children: [
            { path: 'uploads', role: 'assets' },
            { path: 'cache', role: 'cache' },
          ],
        },
      ],
    },
  })));
  await ctx.fs.writeFile('.wl-app/config.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('.wl-app/gpu_cache/junk.bin', bytes('junk'));
  await ctx.fs.writeFile('.wl-app/logs/app.log', bytes('log'));
  await ctx.fs.writeFile('.wl-app/uploads/photo.png', bytes('png'));
  await ctx.fs.writeFile('.wl-app/cache/thumb.bin', bytes('thumb'));

  const seenPruneDirs = new Map<string, readonly string[] | undefined>();
  const origList = ctx.fs.listRecursive.bind(ctx.fs);
  ctx.fs.listRecursiveDetailed = async (dir, opts) => {
    seenPruneDirs.set(dir, opts?.pruneDirs);
    const all = await origList(dir);
    const pruned = new Set(opts?.pruneDirs ?? []);
    const paths = all.filter((p) => ![...pruned].some((d) => p === d || p.startsWith(d + '/')));
    return { paths, skippedLinks: [], skippedDepDirs: [], followedLinks: 0, unreadableDirs: [] };
  };

  const dataAdapter = new PluginDataAdapter('pluginData', { sources: [], env: {} });
  const assetsAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env: {} });
  const dataOut = await dataAdapter.export(ctx, { includeSecrets: false });
  const assetsOut = await assetsAdapter.export(ctx, { includeSecrets: false });

  assert.deepEqual(dataOut.data.files.map((f) => f.relativePath), ['.wl-app/config.json'], '父只收 include 白名单内文件，其余缓存/日志默认排除');
  assert.deepEqual(assetsOut.data.files.map((f) => f.relativePath), ['.wl-app/uploads/photo.png'], '子区域不受父 include 限制，独立收集');
  assert.deepEqual(seenPruneDirs.get('.wl-app')?.slice().sort(), ['.wl-app/cache', '.wl-app/uploads'], '扫描父目录时必须传入已扣除子目录作扫描剪枝');
});

test('children 定位：子区域自带 env/resolve 搬到父目录之外时脱离父目录独立生效，不被 parent-escaped 丢弃', async () => {
  const ctx = ctxFor(HOME);
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: { 'dsh-detach': '1.0.0' } })));
  await ctx.fs.writeFile('profiles/web/node_modules/dsh-detach/package.json', bytes(JSON.stringify({
    name: 'dsh-detach',
    dsh: {
      dataDirs: [
        {
          path: '.detach-app',
          role: 'config',
          children: [
            { path: 'media', id: 'media', role: 'assets', env: ['DETACH_MEDIA_DIR'] },
          ],
        },
      ],
    },
  })));
  await ctx.fs.writeFile('.detach-app/settings.json', bytes('{}'));
  await ctx.fs.writeFile('.external-media/pic.jpg', bytes('jpg'));

  const env = { DETACH_MEDIA_DIR: '.external-media' };
  const dataAdapter = new PluginDataAdapter('pluginData', { sources: [], env });
  const assetsAdapter = new PluginDataAdapter('pluginAssets', { sources: [], env });
  const dataOut = await dataAdapter.export(ctx, { includeSecrets: false });
  const assetsOut = await assetsAdapter.export(ctx, { includeSecrets: false });

  assert.deepEqual(dataOut.data.files.map((f) => f.relativePath), ['.detach-app/settings.json']);
  assert.deepEqual(assetsOut.data.files.map((f) => f.relativePath), ['.external-media/pic.jpg'], '搬出父目录的子区域应独立生效');
  assert.equal((assetsOut.diagnostics ?? []).some((d) => d.code === 'position.parent-escaped'), false);
});

test('issue #264: 未安装声明插件的 pluginData/pluginAssets 文件规划为 MissingDependency（非 Error），declaration-changed 与安全拦截保持 Error', async () => {
  const ctx = ctxFor(HOME);
  const localSources: PluginDataSource[] = [
    {
      id: 'declared:dsh-x',
      packages: ['dsh-x'],
      evidence: 'fixture',
      areas: [{ root: 'osHome', relPath: '.x/new', role: 'config', declaredId: 'data' }],
    },
  ];
  const adapter = new PluginDataAdapter('pluginAssets', { sources: localSources, env: {} });
  const section: FilesSection = {
    version: 1,
    files: [
      { relativePath: '.mnemon/assets/a.png', contentHash: 'h1', data: bytes('a') },
      { relativePath: '.x/old/b.png', contentHash: 'h2', data: bytes('b') },
      { relativePath: '.mnemon/.credentials.yaml', contentHash: 'h3', data: bytes('c') },
      { relativePath: '@$/dsh-config-manager/snapshots/s1.json', contentHash: 'h4', data: bytes('d') },
      { relativePath: '.unlisted/x.png', contentHash: 'h5', data: bytes('e') },
    ],
  };
  const manifest = {
    areas: [
      { section: 'pluginAssets', pkg: 'dsh-mnemon', areaId: 'assets', root: 'osHome', relPath: '.mnemon', identity: 'id:dsh-mnemon/assets' },
      { section: 'pluginAssets', pkg: 'dsh-x', areaId: 'other', root: 'osHome', relPath: '.x/old', identity: 'id:dsh-x/other' },
      { section: 'pluginAssets', pkg: 'evil-pkg', areaId: 'snapshots', root: 'dshHome', relPath: 'dsh-config-manager/snapshots', identity: 'id:evil-pkg/snapshots' },
    ],
  } as unknown as ImportContext['manifest'];

  const importCtx = { ...makeImportContext(ctx, new Map()), manifest };
  const items = await adapter.analyzeImport(section, importCtx);

  const byRef = new Map(items.map((it) => [it.id, it]));

  // 1) 未安装插件 → MissingDependency + warning + 包名提示
  const missingItem = byRef.get('pluginAssets:.mnemon/assets/a.png');
  assert.ok(missingItem !== undefined);
  assert.equal(missingItem.kind, 'MissingDependency');
  assert.equal(missingItem.severity, 'warning');
  assert.equal(missingItem.missingDependency, 'dsh-mnemon');
  assert.ok(missingItem.description.includes('dsh-mnemon'));

  // 2) 插件已安装但声明已变更 → Error + 专属声明变更提示
  const changedItem = byRef.get('pluginAssets:.x/old/b.png');
  assert.ok(changedItem !== undefined);
  assert.equal(changedItem.kind, 'Error');
  assert.equal(changedItem.severity, 'error');
  assert.ok(changedItem.description.includes('dsh-x'));
  assert.ok(changedItem.description.includes('声明'));

  // 3) 敏感文件即使被 unknown-package 覆盖，仍必须保持 Error + 白名单拒绝
  const sensitiveItem = byRef.get('pluginAssets:.mnemon/.credentials.yaml');
  assert.ok(sensitiveItem !== undefined);
  assert.equal(sensitiveItem.kind, 'Error');
  assert.ok(sensitiveItem.description.includes('允许范围'));

  // 4) dshHome 保留内部路径即使被 manifest.areas 冒充为 unknown-package，仍必须保持 Error + 白名单拒绝
  const reservedItem = byRef.get('pluginAssets:@$/dsh-config-manager/snapshots/s1.json');
  assert.ok(reservedItem !== undefined);
  assert.equal(reservedItem.kind, 'Error');
  assert.ok(reservedItem.description.includes('允许范围'));

  // 5) 未出现在 manifest.areas 的未知路径，仍保持 Error + 白名单拒绝
  const unlistedItem = byRef.get('pluginAssets:.unlisted/x.png');
  assert.ok(unlistedItem !== undefined);
  assert.equal(unlistedItem.kind, 'Error');
  assert.ok(unlistedItem.description.includes('允许范围'));
});
