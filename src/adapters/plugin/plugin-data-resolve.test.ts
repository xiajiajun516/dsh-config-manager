/**
 * P1-11（`resolve` 七因告警）：读插件配置解析目录失败时的七种原因都必须各出一条人话告警，
 * 并回退到声明的默认 `path` 继续收集，绝不把七种失败折叠成零告警。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { PluginDataAdapter } from './plugin-data.ts';
import { makeContext } from '../test-helpers.ts';
import { MAX_RESOLVE_CONFIG_BYTES } from '../../core/plugin-data-registry.ts';

const bytes = (s: string): Uint8Array => Buffer.from(s, 'utf8');

function setupCtx() {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.osHomeDir = 'C:\\Users\\alice';
  ctx.homeFs = ctx.fs;
  return ctx;
}

async function seedResolvePlugin(
  ctx: ReturnType<typeof setupCtx>,
  from: string = '.p11/config.json',
  key: string = 'dataDir',
): Promise<void> {
  await ctx.fs.writeFile('profiles/web/package.json', bytes('{"dependencies":{"dsh-p11":"1.0.0"}}'));
  await ctx.fs.writeFile(
    'profiles/web/node_modules/dsh-p11/package.json',
    bytes(JSON.stringify({
      name: 'dsh-p11',
      dsh: { dataDirs: [{ path: '.p11/default', id: 'main', resolve: { from, key } }] },
    })),
  );
  await ctx.fs.writeFile('.p11/default/data.txt', bytes('ok'));
}

const BARE_REASONS = ['missing', 'unreadable', 'too-large', 'not-regular', 'bad-json', 'key-absent', 'empty'] as const;

async function runCase(
  prepare: (ctx: ReturnType<typeof setupCtx>) => Promise<void>,
  expectedPhrase: string,
): Promise<string> {
  const ctx = setupCtx();
  await seedResolvePlugin(ctx);
  await prepare(ctx);
  const adapter = new PluginDataAdapter('pluginData', { env: {}, declaredTtlMs: 0 });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(
    out.data.files.map((f) => f.relativePath),
    ['.p11/default/data.txt'],
    'resolve 失败必须安全回退到默认声明路径并照常收集',
  );
  const hit = out.warnings.find((w) => w.includes('dsh-p11') && w.includes(expectedPhrase));
  assert.ok(hit !== undefined, `告警必须包含「${expectedPhrase}」，实际：${JSON.stringify(out.warnings)}`);
  for (const code of BARE_REASONS) {
    assert.equal(hit.includes(code), false, `不得暴露裸枚举 ${code}：${hit}`);
  }
  return hit;
}

test('P1-11 七因告警各自独立成句且回退默认路径', async () => {
  const seen: string[] = [];

  // 1) missing：配置文件不存在
  seen.push(await runCase(async () => {
    // 故意不创建 .p11/config.json
  }, '配置文件不存在'));

  // 2) unreadable：statSize / readFile 抛出权限错误
  seen.push(await runCase(async (ctx) => {
    await ctx.fs.writeFile('.p11/config.json', bytes('{"dataDir":".p11/custom"}'));
    const orig = ctx.homeFs!.statSize!.bind(ctx.homeFs);
    ctx.homeFs!.statSize = async (rel: string) => {
      if (rel === '.p11/config.json') throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      return orig(rel);
    };
  }, '配置文件无法读取'));

  // 3) too-large：超过 MAX_RESOLVE_CONFIG_BYTES
  seen.push(await runCase(async (ctx) => {
    await ctx.fs.writeFile('.p11/config.json', new Uint8Array(MAX_RESOLVE_CONFIG_BYTES + 1));
  }, '配置文件超过大小上限'));

  // 4) not-regular：目标存在但不是普通文件（例如目录）
  seen.push(await runCase(async (ctx) => {
    await ctx.fs.writeFile('.p11/config.json/sub.txt', bytes('dir'));
    const origExists = ctx.homeFs!.exists.bind(ctx.homeFs);
    const origStat = ctx.homeFs!.statSize!.bind(ctx.homeFs);
    ctx.homeFs!.exists = async (rel: string) => (rel === '.p11/config.json' ? true : origExists(rel));
    ctx.homeFs!.statSize = async (rel: string) => (rel === '.p11/config.json' ? null : origStat(rel));
  }, '目标不是普通文件'));

  // 5) bad-json：非法 JSON 或非对象
  seen.push(await runCase(async (ctx) => {
    await ctx.fs.writeFile('.p11/config.json', bytes('{not-json'));
  }, '配置文件不是合法 JSON 对象'));

  // 6) key-absent：JSON 合法但缺少目标键
  seen.push(await runCase(async (ctx) => {
    await ctx.fs.writeFile('.p11/config.json', bytes('{"otherKey":"x"}'));
  }, '配置里缺少该键'));

  // 7) empty：键值为空白或非字符串
  seen.push(await runCase(async (ctx) => {
    await ctx.fs.writeFile('.p11/config.json', bytes('{"dataDir":"   "}'));
  }, '配置键值为空或不是字符串'));

  assert.equal(new Set(seen).size, 7, '七种失败必须各自产生不同文案');
});

test('P1-11 resolve.from 支持 ~/ 首段且被环境变量覆盖时不误报 resolve 告警', async () => {
  const ctx = setupCtx();
  await seedResolvePlugin(ctx, '~/.p11/config.json', 'dataDir');
  await ctx.fs.writeFile('.p11/config.json', bytes('{"dataDir":".p11/custom"}'));
  await ctx.fs.writeFile('.p11/custom/c.txt', bytes('c'));

  const adapter = new PluginDataAdapter('pluginData', { env: {}, declaredTtlMs: 0 });
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['.p11/custom/c.txt']);
  assert.equal(out.warnings.some((w) => w.includes('动态配置读取失败')), false);
});
