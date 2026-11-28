/**
 * A6（计划 §6）：会话单元 id 解析抽成可复用纯函数（T3），**对外行为一字不变**。
 *
 * 钉住四件事：
 *  ① 典型 POSIX 路径 → `<projectKey>/<sessionDir>`（前两段）；
 *  ② Windows 反斜杠路径与正斜杠同口径（单元 id 跨平台稳定，白名单在两台机器上算同一集合）；
 *  ③ 段数不足（单段 / 恰好两段 / 空串）的行为与 `SessionsAdapter.unitIdOf` 原实现逐字一致 ——
 *     这里不重写期望值，而是把 **真适配器**（protected 方法经子类直通）当对照，任何分叉立刻变红；
 *  ④ 同一路径的两种分隔符产出同一 unitId；
 *  ⑤ `sessions.ts` 既有导出不受影响（import 存在性 + 一次真实调用）。
 *
 * 关于 `reindexSessionHeader`：它不在本模块，宿主门面在 `src/index.ts`（`SessionStoreFacade`），
 * 调用点需要完整 `ImportContext.store` 才能跑通。T3 的写作用域只有三个文件，所以 ⑤ 用
 * 「import 本模块仍可用 + 一次真实导出侧调用（`listAllUnitIds`，它逐文件走 `unitIdOf`）」兜住
 * 「重构没把 sessions.ts 改坏」；门面层的 `reindexSessionHeader` 由既有用例覆盖
 * （`src/index.facade.test.ts` 的 F-1、`src/adapters/sessions.test.ts` 的 F5）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import * as sessionsModule from './sessions.ts';
import { SessionsAdapter } from './sessions.ts';
import {
  normalizeSessionRelPath, sessionUnitIdOf, sessionUnitIdsOf, sessionUnitIdsOfSection,
} from './session-units.ts';
import { makeContext } from './test-helpers.ts';

const HOME = 'C:\\Users\\alice';

/**
 * 直通适配器里的 protected override：所有「新模块 == 原实现」的断言都打在这里。
 * 注意这个子类**没有**覆写 `unitIdOf` —— 调到的就是 `src/adapters/sessions.ts` 里那一份。
 */
class UnitProbe extends SessionsAdapter {
  unitOf(relPath: string): string {
    return this.unitIdOf(relPath);
  }
}

const probe = new UnitProbe();

test('① 典型 POSIX 路径：单元 = 前两段 <projectKey>/<sessionDir>', () => {
  assert.equal(
    sessionUnitIdOf('--mnt-d--Projects--/session-3f2a/session.jsonl.zstd'),
    '--mnt-d--Projects--/session-3f2a',
  );
  assert.equal(sessionUnitIdOf('proj/sess-1/attachments/blob.bin'), 'proj/sess-1');
  assert.equal(sessionUnitIdOf('proj/sess-1/index/session.index.json'), 'proj/sess-1');
  // 多深的路径都只取前两段：同一会话的日志 / 附件 / 索引必须同进同出
  assert.equal(sessionUnitIdOf('proj/sess-1/a/b/c/d.bin'), 'proj/sess-1');
});

test('② Windows 反斜杠路径：与正斜杠同口径（跨平台单元 id 稳定）', () => {
  const posix = '--mnt-d--Projects--/session-3f2a/session.jsonl.zstd';
  const win = '--mnt-d--Projects--\\session-3f2a\\session.jsonl.zstd';
  assert.equal(normalizeSessionRelPath(win), posix);
  assert.equal(sessionUnitIdOf(win), '--mnt-d--Projects--/session-3f2a');
  assert.equal(sessionUnitIdOf(win), sessionUnitIdOf(posix));
  // 混用两种分隔符（映射过的路径 / 拼接结果）同样归一
  assert.equal(sessionUnitIdOf('proj\\sess-1/log.zstd'), 'proj/sess-1');
});

test('③ 段数不足：浅路径原样成单元（不抛错），恰好两段 = 整串就是单元 id', () => {
  // 单段（散落文件 / 只有目录名）：原样返回，不猜成某个会话
  assert.equal(sessionUnitIdOf('loose.jsonl'), 'loose.jsonl');
  // 恰好两段：本身就是 `<projectKey>/<sessionDir>`，原样返回
  assert.equal(sessionUnitIdOf('--p--/loose.jsonl'), '--p--/loose.jsonl');
  // 空串：不抛错，返回空串（调用方按单元聚合时它自成一个单元）
  assert.equal(sessionUnitIdOf(''), '');
});

test('③/④ 行为冻结：任意形状下新模块逐字等于 SessionsAdapter.unitIdOf，且两种分隔符同 id', () => {
  const shapes = [
    '--mnt-d--Projects--/session-3f2a/session.jsonl.zstd',
    '--mnt-d--Projects--\\session-3f2a\\session.jsonl.zstd',
    '--mnt-d--Projects--/session-3f2a/index/session.index.json',
    'proj/sess-1',
    'proj\\sess-1',
    'proj/sess-1/',
    'loose.jsonl',
    '',
    '/',
    '/abs/path/file',
    'a//b/c',
    'mixed\\sep/here',
    'trailing/',
    'C:\\Users\\alice\\sessions\\--p--\\sess\\log.jsonl.zstd',
  ];
  for (const relPath of shapes) {
    const viaModule = sessionUnitIdOf(relPath);
    const viaAdapter = probe.unitOf(relPath);
    assert.equal(viaModule, viaAdapter, `形状 ${JSON.stringify(relPath)} 必须与原实现一致`);
    assert.equal(typeof viaModule, 'string');
  }

  // ④ 同一路径两种分隔符 → 同一 unitId（逐对钉死，不靠上面那条间接结论）
  const pairs: [string, string][] = [
    ['proj/sess-1/log.zstd', 'proj\\sess-1\\log.zstd'],
    ['--p--/s/a/b', '--p--\\s\\a\\b'],
    ['loose.jsonl', 'loose.jsonl'],
  ];
  for (const [posix, win] of pairs) {
    assert.equal(sessionUnitIdOf(win), sessionUnitIdOf(posix), `${win} 与 ${posix} 必须同 id`);
  }
});

test('从分区数据反推单元（FilesSection 形状）：去重、保序、同一规则、坏形状不抛错', () => {
  const section = {
    version: 1 as const,
    files: [
      { relativePath: '--p--/sess-1/session.jsonl.zstd' },
      { relativePath: '--p--\\sess-1\\attachments/blob.bin' }, // 同单元、另一分隔符 → 不得重复
      { relativePath: '--p--/sess-2/session.jsonl.zstd' },
      { relativePath: 'loose.jsonl' },
    ],
  };
  assert.deepEqual(sessionUnitIdsOfSection(section), ['--p--/sess-1', '--p--/sess-2', 'loose.jsonl']);

  // 与单文件解析同源：逐个对账，禁止两套规则
  for (const entry of section.files) {
    assert.equal(probe.unitOf(entry.relativePath), sessionUnitIdOf(entry.relativePath));
  }

  // 不可信形状 → 空数组（不猜、不抛错；降级由调用方决定）
  assert.deepEqual(sessionUnitIdsOfSection(undefined), []);
  assert.deepEqual(sessionUnitIdsOfSection(null), []);
  assert.deepEqual(sessionUnitIdsOfSection({}), []);
  assert.deepEqual(sessionUnitIdsOfSection({ files: [] }), []);
  assert.deepEqual(sessionUnitIdsOf([]), []);
});

test('⑤ sessions.ts 既有导出不受影响：import 仍在，真实调用仍按同一单元口径', async () => {
  assert.equal(typeof sessionsModule.SessionsAdapter, 'function');
  assert.equal(sessionsModule.SessionsAdapter, SessionsAdapter);

  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/sess-1/session.jsonl.zstd', Buffer.from('log-1'));
  await ctx.fs.writeFile('sessions/--p--/sess-1/session.lock', Buffer.from(''));
  await ctx.fs.writeFile('sessions/--p--/sess-2/session.v3.jsonl.zstd', Buffer.from('log-2'));

  const adapter = new SessionsAdapter();
  // 实例面（导出语义）原样保留
  assert.equal(adapter.id, 'sessions');
  assert.equal(adapter.baseDir, 'sessions');
  assert.equal(adapter.defaultIncluded, false);
  assert.equal(adapter.portability, 'deviceSpecific');
  // 一次真实调用：逐文件走 unitIdOf → groupSessionUnits，结果必须还是 `<projectKey>/<sessionDir>`
  assert.deepEqual(await adapter.listAllUnitIds(ctx), ['sessions:--p--/sess-1', 'sessions:--p--/sess-2']);
});
