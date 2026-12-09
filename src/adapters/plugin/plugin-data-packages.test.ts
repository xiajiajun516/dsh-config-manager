/**
 * C 预留根 `$DSH_HOME/plugin-data/<pkg>/` 的读取侧（计划 §3.4 / D4 / AC-7 / AC-17）。
 *
 * 钉住的四件事：
 *  ① 候选 = 本 profile `dependencies` ∩ 磁盘存在，**不遍历 node_modules**（作用域包按整名判）；
 *  ② `config` / `assets` / `cache` 三分流：cache 永不进包；
 *  ③ 「磁盘上有、白名单没有」必须报码（否则那块数据既不入包也不出现在任何清单里）；
 *  ④ extras 让位 `plugin-data/**` 之后，这部分数据确实有人收（审计 AU-3 的回归面）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { PluginDataAdapter } from './plugin-data.ts';
import { makeContext } from '../test-helpers.ts';

const HOME = 'C:\\Users\\alice';
const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8');

function ctxFor(home: string) {
  const ctx = makeContext('win32', home, 'web');
  ctx.osHomeDir = home;
  ctx.homeFs = ctx.fs;
  return ctx;
}

/** 本 profile 的依赖清单（C 的白名单来源） */
async function seedDeps(ctx: ReturnType<typeof makeContext>, deps: readonly string[]): Promise<void> {
  const manifest = { name: 'dsh-profile-web', dependencies: Object.fromEntries(deps.map((d) => [d, '^1.0.0'])) };
  await ctx.fs.writeFile('profiles/web/package.json', bytes(JSON.stringify(manifest)));
}

test('C：预留根按「白名单 ∩ 磁盘」，cache 分流到不收集的那一格', async () => {
  const ctx = ctxFor(HOME);
  await seedDeps(ctx, ['dsh-x', 'dsh-absent']);
  await ctx.fs.writeFile('plugin-data/dsh-x/config.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('plugin-data/dsh-x/cache/frame.bin', bytes('cache'));
  await ctx.fs.writeFile('plugin-data/dsh-x/assets/wall.mp4', bytes('video'));
  // 白名单里有、磁盘上没有 → 不产生区域（目录不存在即空）
  await ctx.fs.writeFile('plugin-data/dsh-ghost/config.json', bytes('{"ghost":true}'));

  const config = new PluginDataAdapter('pluginData', { env: {} });
  const configOut = await config.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    configOut.data.files.map((f) => f.relativePath),
    ['@$/plugin-data/dsh-x/config.json'],
    '只收白名单内的 config（assets 归资产分区、cache 永不收、白名单外的 ghost 不收）',
  );

  const assets = new PluginDataAdapter('pluginAssets', { env: {} });
  const assetOut = await assets.export(ctx, { includeSecrets: false });
  assert.deepEqual(assetOut.data.files.map((f) => f.relativePath), ['@$/plugin-data/dsh-x/assets/wall.mp4']);
});

test('C：作用域包按整名判定（@scope/pkg 不被切成 @scope）', async () => {
  const ctx = ctxFor(HOME);
  await seedDeps(ctx, ['@scope/pkg']);
  await ctx.fs.writeFile('plugin-data/@scope/pkg/config.json', bytes('{"s":1}'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/plugin-data/@scope/pkg/config.json']);
});

test('C：磁盘上有、白名单没有 → 报码且不入包（不猜它的数据目录）', async () => {
  const ctx = ctxFor(HOME);
  await seedDeps(ctx, ['dsh-x']);
  await ctx.fs.writeFile('plugin-data/dsh-x/config.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('plugin-data/dsh-unlisted/config.json', bytes('{"u":1}'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/plugin-data/dsh-x/config.json']);
  assert.ok(
    (out.warnings ?? []).some((w) => w.includes('dsh-unlisted')),
    '越权目录必须在告警里可见：' + JSON.stringify(out.warnings),
  );
});

test('C：预留根里的敏感文件名同样被剔除（token.json / id_rsa）', async () => {
  const ctx = ctxFor(HOME);
  await seedDeps(ctx, ['dsh-x']);
  await ctx.fs.writeFile('plugin-data/dsh-x/config.json', bytes('{"a":1}'));
  await ctx.fs.writeFile('plugin-data/dsh-x/token.json', bytes('{"t":"secret"}'));
  await ctx.fs.writeFile('plugin-data/dsh-x/sub/id_rsa', bytes('KEY'));

  const adapter = new PluginDataAdapter('pluginData', { env: {} });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['@$/plugin-data/dsh-x/config.json']);
});
