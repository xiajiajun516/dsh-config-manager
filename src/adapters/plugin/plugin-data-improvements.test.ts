/**
 * 声明字段的实际效力（`include` / `backup` / `required` / 漂移台账 / 自查目录）。
 *
 * 这一套只验证「字段真正改变了行为」，字段解析的边界在 `src/core/plugin-data-registry.test.ts`，
 * 纯函数口径在 `src/core/plugin-data-drift.test.ts`。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { PluginDataAdapter } from './plugin-data.ts';
import { makeContext } from '../test-helpers.ts';
import type { PluginDataSource } from '../../core/plugin-data-registry.ts';

const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8');
const LEDGER_REL = 'plugin-data/dsh-config-manager/declarations.json';

function ctxFor(home: string) {
  const ctx = makeContext('win32', home);
  ctx.osHomeDir = home;
  ctx.homeFs = ctx.fs;
  return ctx;
}

const source = (areas: PluginDataSource['areas']): PluginDataSource => ({
  id: 'declared:dsh-fancy', packages: ['dsh-fancy'], evidence: 'documented', areas,
});

/** 声明来源 + 一条内置来源都没有的干净 home */
function adapterWith(areas: PluginDataSource['areas']): PluginDataAdapter {
  return new PluginDataAdapter('pluginData', { sources: [source(areas)], env: {} });
}

test('include：只带列出的子路径，同区域其它文件（含子目录）一律不收', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  const adapter = adapterWith([
    { root: 'osHome', relPath: '.inc', role: 'config', includeRel: ['sub', 'one.txt'] },
  ]);
  await ctx.fs.writeFile('.inc/sub/a.txt', bytes('a'));
  await ctx.fs.writeFile('.inc/one.txt', bytes('1'));
  await ctx.fs.writeFile('.inc/other.txt', bytes('o'));
  await ctx.fs.writeFile('.inc/sub2/b.txt', bytes('b'));
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath).sort(), ['.inc/one.txt', '.inc/sub/a.txt']);
});

test('backup:skip 与 role=cache 都不进包，但声明照旧存在（不报错、不落盘）', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  const areas: PluginDataSource['areas'] = [
    { root: 'osHome', relPath: '.skip', role: 'assets', backup: 'skip' },
    { root: 'osHome', relPath: '.cache', role: 'cache' },
    { root: 'osHome', relPath: '.take', role: 'assets' },
  ];
  await ctx.fs.writeFile('.skip/a.bin', bytes('s'));
  await ctx.fs.writeFile('.cache/b.bin', bytes('c'));
  await ctx.fs.writeFile('.take/c.bin', bytes('t'));
  const config = new PluginDataAdapter('pluginData', { sources: [source(areas)], env: {} });
  const assets = new PluginDataAdapter('pluginAssets', { sources: [source(areas)], env: {} });
  const out = await config.export(ctx, { includeSecrets: false });
  const assetsOut = await assets.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, [], 'pluginData 里不该有 skip/cache');
  assert.deepEqual(assetsOut.data.files.map((f) => f.relativePath), ['.take/c.bin']);
});

test('required：目录不在时如实告警（带上区域名），不静默略过', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  const adapter = adapterWith([
    { root: 'osHome', relPath: '.req', role: 'config', required: true },
    { root: 'osHome', relPath: '.opt', role: 'config' },
  ]);
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.files.length, 0);
  assert.ok(out.warnings.some((w) => w.includes('.req')), '必须点名缺失的区域：' + JSON.stringify(out.warnings));
  assert.ok(!out.warnings.some((w) => w.includes('.opt')), '没标 required 的缺目录不该吵');
});

test('漂移：第一次记台账，下次声明改名时按稳定 id 报「改名」而不是消失+新增', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  // 已安装插件：声明 .drift（id=main）
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-fancy":"1.0.0"}}'));
  const declare = async (path: string): Promise<void> => {
    await ctx.fs.writeFile(
      'profiles/web/node_modules/dsh-fancy/package.json',
      bytes(JSON.stringify({ name: 'dsh-fancy', dsh: { dataDirs: [{ path, id: 'main' }] } })),
    );
  };
  await declare('.drift');
  await ctx.fs.writeFile('.drift/x.txt', bytes('x'));

  const first = new PluginDataAdapter('pluginData', { env: {} });
  const out1 = await first.export(ctx, { includeSecrets: false });
  assert.deepEqual(out1.data.files.map((f) => f.relativePath), ['.drift/x.txt']);
  assert.ok(!out1.warnings.some((w) => w.includes('dsh-fancy')), '第一次看到不算漂移');
  const ledger = JSON.parse(new TextDecoder().decode(await ctx.fs.readFile(LEDGER_REL))) as {
    packages: Record<string, { areas: { relPath: string; areaId?: string }[] }>;
  };
  const key = Object.keys(ledger.packages).find((k) => k.endsWith('|dsh-fancy'));
  assert.ok(key !== undefined, '台账必须按 profile|包名 记账：' + JSON.stringify(Object.keys(ledger.packages)));
  assert.deepEqual(ledger.packages[key]?.areas.map((a) => [a.relPath, a.areaId]), [['.drift', 'main']]);

  // 改名：稳定 id 不变 ⇒ 只报「改名 1」
  await declare('.drift-renamed');
  await ctx.fs.writeFile('.drift-renamed/x.txt', bytes('x'));
  const second = new PluginDataAdapter('pluginData', { env: {} });
  const out2 = await second.export(ctx, { includeSecrets: false });
  const drift = out2.warnings.find((w) => w.includes('dsh-fancy'));
  assert.ok(drift !== undefined, '必须报漂移：' + JSON.stringify(out2.warnings));
  assert.match(drift, /\.drift → \.drift-renamed/);
});

test('自查目录：本插件自己的声明台账永不被当成第三方数据收走', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-config-manager":"0.13.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-config-manager/package.json',
    bytes('{"name":"dsh-config-manager","dsh":{"dataDirs":[{"path":"plugin-data/dsh-config-manager"}]}}'),
  );
  await ctx.fs.writeFile(LEDGER_REL, bytes('{"version":1,"packages":{}}'));
  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files, [], '台账不能进包：' + JSON.stringify(out.data.files.map((f) => f.relativePath)));
});

test('坏声明逐条点名：一条区域 id 非法时，同一声明的其它区域照旧收集，并点名那一条', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-fancy":"1.0.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-fancy/package.json',
    bytes(JSON.stringify({
      name: 'dsh-fancy',
      dsh: {
        dataDirs: [
          { path: '.fancy/data', id: 'data' },
          { path: '.fancy/bad', id: 'Bad Id' },
        ],
      },
    })),
  );
  await ctx.fs.writeFile('.fancy/data/a.txt', bytes('a'));
  await ctx.fs.writeFile('.fancy/bad/b.txt', bytes('b'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.fancy/data/a.txt'],
    '合法的那条必须照收：' + JSON.stringify(out.data.files.map((f) => f.relativePath)));
  const hit = out.warnings.find((w) => w.includes('dsh-fancy') && w.includes('.fancy/bad'));
  assert.ok(hit !== undefined, '被忽略的声明必须点名：' + JSON.stringify(out.warnings));
  assert.ok(!hit.includes('invalid-id'), '原因是人话，不渲染裸枚举：' + hit);
});

test('P1-9 卸载可见：已卸载插件原声明的目录仍会在导出报告中提示「仍在磁盘上」', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-fancy":"1.0.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-fancy/package.json',
    bytes(JSON.stringify({ name: 'dsh-fancy', dsh: { dataDirs: [{ path: '.drift', id: 'main' }] } })),
  );
  await ctx.fs.writeFile('.drift/x.txt', bytes('x'));

  const first = new PluginDataAdapter('pluginData', { env: {} });
  await first.export(ctx, { includeSecrets: false });

  // 卸载插件（从 dependencies 与 node_modules 移除，但磁盘上的 .drift/x.txt 还在）
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{}}'));
  await ctx.fs.remove('profiles/web/node_modules/dsh-fancy/package.json');

  const second = new PluginDataAdapter('pluginData', { env: {} });
  const out2 = await second.export(ctx, { includeSecrets: false });
  assert.deepEqual(out2.data.files, [], '已卸载插件的目录不应在不知道声明的情况下悄悄收进包');
  const unclaimed = out2.warnings.find((w) => w.includes('dsh-fancy') && w.includes('.drift') && w.includes('仍在'));
  assert.ok(unclaimed !== undefined, '必须提示数据仍在磁盘上：' + JSON.stringify(out2.warnings));
});

test('P1-10 声明读法统一：未知键拼写错误与无效枚举在导出告警与 hints 里清晰点名（不露内部枚举）', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-fancy":"1.0.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-fancy/package.json',
    bytes(JSON.stringify({
      name: 'dsh-fancy',
      dsh: {
        dataDirs: [{
          path: '.fancy/p10',
          role: 'bogus',
          exculde: ['tmp'],
        }],
      },
    })),
  );
  await ctx.fs.writeFile('.fancy/p10/a.txt', bytes('a'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.fancy/p10/a.txt']);
  assert.ok(out.warnings.some((w) => w.includes('exculde') && w.includes('无法识别')), '未知键必须点名：' + JSON.stringify(out.warnings));
  assert.ok(out.warnings.some((w) => w.includes('role') && w.includes('bogus')), '无效枚举必须点名：' + JSON.stringify(out.warnings));
  assert.ok((out.hints ?? []).every((h) => h.field !== 'unknownKey'), 'hints 不得暴露内部枚举 unknownKey');
  assert.ok((out.hints ?? []).some((h) => h.field === 'exculde'), 'hints 应给出用户可修改的原字段名');
});

test('P2-2 shadowedBy：声明被内置来源覆盖时点名命中的来源 id、root 与路径', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-shadow":"1.0.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-shadow/package.json',
    bytes(JSON.stringify({ name: 'dsh-shadow', dsh: { dataDirs: [{ path: '.mnemon/data' }] } })),
  );
  const builtin: PluginDataSource[] = [{
    id: 'builtin-mnemon',
    packages: ['mnemon'],
    evidence: 'documented',
    areas: [{ root: 'osHome', relPath: '.mnemon', role: 'config' }],
  }];
  const adapter = new PluginDataAdapter('pluginData', { sources: builtin, env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const shadowWarn = out.warnings.find((w) => w.includes('dsh-shadow') && w.includes('builtin-mnemon'));
  assert.ok(shadowWarn !== undefined, 'shadow 告警应包含胜出的内置来源 id：' + JSON.stringify(out.warnings));
  assert.match(shadowWarn, /osHome:\.mnemon/, 'shadow 告警应包含命中的 root 与 relPath');
});

test('P2-2 告警溢出可见：30 条声明告警展示 20 条并附带 +10 汇总，无静默截断', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-noisy":"1.0.0"}}'));
  // 一条声明里给 30 个非法 exclude 项（每项触发 1 条 patternWarning；前 20 条逐条输出，后 10 条进溢出）
  const badExcludes = Array.from({ length: 30 }, (_, i) => `/abs-${i}/`);
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-noisy/package.json',
    bytes(JSON.stringify({ name: 'dsh-noisy', dsh: { dataDirs: [{ path: '.noisy', exclude: badExcludes }] } })),
  );
  const adapter = new PluginDataAdapter('pluginData', { sources: [], env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const itemWarnings = out.warnings.filter((w) => w.includes('exclude 项不生效'));
  assert.equal(itemWarnings.length, 20, '逐条告警应展示 20 条');
  const trunc = out.warnings.find((w) => w.includes('+10'));
  assert.ok(trunc !== undefined, '30 条时应展示 +10 溢出汇总：' + JSON.stringify(out.warnings));
  assert.match(trunc, /30/);
  const truncDiag = (out.diagnostics ?? []).find((d) => d.code === 'declaration.warnings-truncated');
  assert.equal(truncDiag?.detail?.['omitted'], 10);
  assert.equal(truncDiag?.detail?.['total'], 30);
});

test('P2-1 机器码进报告：drop / unknownKey / resolve / shadow 均可按稳定 code 检索', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-diag":"1.0.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-diag/package.json',
    bytes(JSON.stringify({
      name: 'dsh-diag',
      dsh: {
        dataDirs: [
          { path: '@$/bad' },
          { path: '.mnemon/sub' },
          { path: '.diag-resolve', mispelledKey: 1, resolve: { from: '~/missing.json', key: 'dir' } },
        ],
      },
    })),
  );
  const builtin: PluginDataSource[] = [{
    id: 'builtin-mnemon',
    packages: ['mnemon'],
    evidence: 'documented',
    areas: [{ root: 'osHome', relPath: '.mnemon', role: 'config' }],
  }];
  const adapter = new PluginDataAdapter('pluginData', { sources: builtin, env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  const codes = new Set((out.diagnostics ?? []).map((d) => d.code));
  assert.ok(codes.has('declaration.reserved-prefix'), '10 类 drop 原因应以 declaration.<reason> 进诊断');
  assert.ok(codes.has('declaration.unknown-key'), '未知键应进 declaration.unknown-key');
  assert.ok(codes.has('resolve.missing'), 'resolve 缺失应进 resolve.missing');
  const shadowDiag = (out.diagnostics ?? []).find((d) => d.code === 'overlap.shadowed');
  assert.equal(shadowDiag?.detail?.['shadowedBySource'], 'builtin-mnemon');
  assert.equal(shadowDiag?.detail?.['shadowedByRoot'], 'osHome');
});

test('P2-11/F4-16 跨包区域总数上限：超过 MAX_TOTAL_DECLARED_AREAS 截断并出告警与机器码诊断', async () => {
  const ctx = ctxFor('C:\\Users\\alice');
  // 6 个包 × 95 个区域 = 570 个区域 ⇒ 超出全局 500 上限 70 个
  const deps: Record<string, string> = {};
  for (let p = 0; p < 6; p += 1) {
    const pkg = `dsh-big-${p}`;
    deps[pkg] = '1.0.0';
    const dataDirs = Array.from({ length: 95 }, (_, i) => ({ path: `.${pkg}/a-${i}` }));
    await ctx.fs.writeFile(
      `profiles/web/node_modules/${pkg}/package.json`,
      bytes(JSON.stringify({ name: pkg, dsh: { dataDirs } })),
    );
  }
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify({ dependencies: deps })));

  const adapter = new PluginDataAdapter('pluginData', { sources: [], env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.ok(out.warnings.some((w) => w.includes('超过性能上限') && w.includes('70')), '应报告截断总数：' + JSON.stringify(out.warnings));
  const diag = (out.diagnostics ?? []).find((d) => d.code === 'declaration.area-cap-exceeded');
  assert.equal(diag?.detail?.['truncated'], 70);
  assert.equal(diag?.detail?.['totalCap'], 500);
});
