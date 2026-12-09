/**
 * issue #39 Feature 1：sessions 分区的「最新 N 个」筛选（适配器层，走 HostContext.fs）。
 *
 * 覆盖：单位 = 会话目录（同一会话的多份日志 + 附件一起带走）、0/负数/正数三档、
 * 宿主不提供 mtime 时退回全量 + 告警、时间全读不到时同样退回全量、与 includeItems 白名单取交集。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { SessionsAdapter } from './sessions.ts';
import { makeContext, makeImportContext, MemSnapshotStore } from '../test-helpers.ts';
import { Importer } from '../../core/importer.ts';
import { projectKeyOf } from '../../core/session-meta.ts';
import { ZSTD_MAGIC, decodeZstdFrame, encodeZstdFrame, scanZstdFrames, zstdAvailable } from '../../utils/zstd-frame.ts';
import { SESSION_TITLE_WINDOW_BYTES, TITLE_WINDOW_LIMIT_BYTES, repackSessionLogZstd } from '../../utils/zstd-repack.ts';
import { sha256Hex } from '../../utils/hashing.ts';
import { clearSessionTitleCache, readSessionTitleFromLog } from '../../core/session-title.ts';
import { verifySessionLogBytes } from '../../utils/session/session-verify.ts';
import { readSessionLogShapeFromBytes } from '../../utils/session/session-log.ts';
import { parseZip } from '../../utils/zip.ts';
import { Exporter } from '../../core/exporter.ts';
import { createAdapters } from '../index.ts';
import { markSessionVerdicts } from '../../core/session-verdict-plan.ts';
import { scanLog } from '../../core/session-stream.ts';
import { zhMsg } from '../../core/messages.ts';
import type { PlanItem } from '../../core/types.ts';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { SessionMoveResult } from '../../core/types.ts';

const HOME = 'C:\\Users\\alice';
const adapter = new SessionsAdapter();

function bytes(s: string): Uint8Array {
  return Buffer.from(s, 'utf8');
}

/** 三个会话 + 一个只有 session.lock 的目录 + 一个散落文件 */
async function fixture() {
  const ctx = makeContext('win32', HOME);
  const write = async (rel: string, mtimeMs: number | null): Promise<void> => {
    await ctx.fs.writeFile(`sessions/${rel}`, bytes('x'));
    ctx.fs.setMtime(`sessions/${rel}`, mtimeMs);
  };
  await write('--p--/old/session.jsonl.zstd', 1000);
  await write('--p--/mid/session.jsonl.zstd', 2000);
  await write('--p--/new/session.jsonl.zstd', 4000);
  await write('--p--/new/session.v3.jsonl.zstd', 3000);
  await write('--p--/new/attachments/blob.bin', 3500);
  await write('--p--/lockonly/session.lock', 5000);
  await write('--p--/loose.jsonl', 6000);
  return ctx;
}

function relPaths(section: { data: { files: { relativePath: string }[] } }): string[] {
  return section.data.files.map((f) => f.relativePath).sort();
}

test('issue #39：limit=1 → 只带最新会话的整个目录（多份日志 + 附件一起走）', async () => {
  const ctx = await fixture();
  const section = await adapter.export(ctx, { includeSecrets: false, sessions: { limit: 1 } });
  assert.deepEqual(relPaths(section), [
    '--p--/new/attachments/blob.bin',
    '--p--/new/session.jsonl.zstd',
    '--p--/new/session.v3.jsonl.zstd',
  ]);
  assert.ok(
    section.warnings.some((w) => w.includes('只带最新 1 个')),
    `应说明筛选结果，实际: ${section.warnings.join(' | ')}`,
  );
});

test('issue #39：limit=0 → 一个都不带；limit<0 → 全带（含 session.lock 与散落文件）', async () => {
  const ctx = await fixture();
  const none = await adapter.export(ctx, { includeSecrets: false, sessions: { limit: 0 } });
  assert.deepEqual(relPaths(none), []);
  assert.ok(none.warnings.some((w) => w.includes('一个都不带')), none.warnings.join(' | '));

  const all = await adapter.export(ctx, { includeSecrets: false, sessions: { limit: -1 } });
  assert.deepEqual(relPaths(all), [
    '--p--/lockonly/session.lock',
    '--p--/loose.jsonl',
    '--p--/mid/session.jsonl.zstd',
    '--p--/new/attachments/blob.bin',
    '--p--/new/session.jsonl.zstd',
    '--p--/new/session.v3.jsonl.zstd',
    '--p--/old/session.jsonl.zstd',
  ]);
  assert.deepEqual(all.warnings, [], '负数 = 不施加筛选，不产生会话相关告警');
});

test('issue #39：宿主门面不提供 mtimeMs → 退回全量 + 告警（绝不把未知当最旧）', async () => {
  const ctx = await fixture();
  (ctx.fs as { mtimeMs?: unknown }).mtimeMs = undefined;
  const section = await adapter.export(ctx, { includeSecrets: false, sessions: { limit: 1 } });
  assert.equal(section.data.files.length, 7, '时间未知时宁可多带，不可静默少带');
  assert.ok(
    section.warnings.some((w) => w.includes('无法读取会话日志的修改时间')),
    section.warnings.join(' | '),
  );
});

test('issue #39：所有会话时间都读不到 → 同样退回全量 + 告警', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/b/session.jsonl.zstd', bytes('y'));
  const section = await adapter.export(ctx, { includeSecrets: false, sessions: { limit: 1 } });
  assert.equal(section.data.files.length, 2);
  assert.ok(section.warnings.some((w) => w.includes('无法读取会话日志的修改时间')));
});

test('issue #39：与 includeItems 白名单取交集（两个筛选都要满足）', async () => {
  const ctx = await fixture();
  const keepNew = await adapter.export(ctx, {
    includeSecrets: false,
    sessions: { limit: 1 },
    includeItems: { sessions: ['sessions:--p--/new'] },
  });
  assert.equal(keepNew.data.files.length, 3);
  const keepOld = await adapter.export(ctx, {
    includeSecrets: false,
    sessions: { limit: 1 },
    includeItems: { sessions: ['sessions:--p--/old'] },
  });
  assert.deepEqual(relPaths(keepOld), [], '最新 1 个之外的白名单单元不得被带进来');
});

/* ---------------- issue #45 ④：导入期位置护栏（finalizeApply） ---------------- */

/** 造一个「会话文件已写入目标机」的 section（bytes 里带首帧 cwd 的真实压缩帧）。 */
function layoutSection(cwd: string, projectKeyDir: string, id = 'session-a'): { version: number; files: { relativePath: string; data: Uint8Array; contentHash: string }[] } {
  const header = JSON.stringify({ type: 'session', version: 3, id, createdAt: 1, isSeeded: false, delegationDepth: 0, cwd }) + '\n';
  return {
    version: 1,
    files: [{
      relativePath: projectKeyDir + '/' + id + '/session.v3.jsonl.zstd',
      data: Buffer.from(encodeZstdFrame(Buffer.from(header, 'utf8'))),
      contentHash: 'h',
    }],
  };
}

interface LayoutCalls { cwd: number; moves: [string, string][]; rewrites: [string, string][] }

function ctxWithLayout(
  target: ReturnType<typeof makeContext>,
  opts: { cwd?: string | undefined; move?: () => SessionMoveResult; rewrite?: boolean },
): LayoutCalls {
  const calls: LayoutCalls = { cwd: 0, moves: [], rewrites: [] };
  target.sessions = {
    readLogCwd: () => { calls.cwd += 1; return opts.cwd; },
    relocateDir: async (rel: string, key: string): Promise<SessionMoveResult> => {
      calls.moves.push([rel, key]);
      return opts.move !== undefined ? opts.move() : { moved: true, to: '/root/' + key + '/' + rel.split('/')[1] };
    },
    ...(opts.rewrite === false
      ? {}
      : {
        rewriteLogDir: async (rel: string, next: string) => {
          calls.rewrites.push([rel, next]);
          return { ok: true as const, rewritten: [rel] };
        },
      }),
  };
  return calls;
}

test('issue #45 ④：位置与首帧 cwd 不一致 → 自动归位到推导目录（只移动，不改内容）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const calls = ctxWithLayout(dst, { cwd: 'C:\\Users\\bob\\proj' });
  const section = layoutSection('C:\\Users\\bob\\proj', '--D-Old-proj--');
  const ctx = makeImportContext(dst, new Map([['sessions', section]]));
  const results = await adapter.finalizeApply(ctx);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.ok, true);
  assert.match(results[0]?.message ?? '', /已自动归位/);
  assert.deepEqual(calls.moves, [['--D-Old-proj--/session-a', projectKeyOf('C:\\Users\\bob\\proj')]]);
});

test('issue #45 ④：位置已自洽（含跨机 cwd）→ 零动作；读不出 cwd → 跳过（不猜）', async () => {
  const okDst = makeContext('win32', 'C:\\Users\\bob');
  const okCalls = ctxWithLayout(okDst, { cwd: 'C:\\Users\\bob\\proj' });
  await adapter.finalizeApply(makeImportContext(okDst, new Map([['sessions', layoutSection('C:\\Users\\bob\\proj', projectKeyOf('C:\\Users\\bob\\proj'))]])));
  assert.deepEqual(okCalls.moves, [], '位置对了就不动');

  // 跨机：cwd 在本机不存在，但位置正是从该 cwd 推导出来的 → 自洽，零动作、也不会让 DSH 起不来
  const crossDst = makeContext('win32', 'C:\\Users\\bob');
  const crossCalls = ctxWithLayout(crossDst, { cwd: 'D:\\Ghost\\proj' });
  await adapter.finalizeApply(makeImportContext(crossDst, new Map([['sessions', layoutSection('D:\\Ghost\\proj', projectKeyOf('D:\\Ghost\\proj'))]])));
  assert.deepEqual(crossCalls.moves, [], '跨机会话位置自洽，不应被搬');

  const unknownDst = makeContext('win32', 'C:\\Users\\bob');
  const unknownCalls = ctxWithLayout(unknownDst, { cwd: undefined });
  const results = await adapter.finalizeApply(makeImportContext(unknownDst, new Map([['sessions', layoutSection('C:\\Users\\bob\\proj', '--X--')]])));
  assert.deepEqual(unknownCalls.moves, [], '解不出 cwd 就不动');
  assert.deepEqual(results, [], '也不谎报通过（不产出结果）');
});

test('issue #45 ④：归位失败（目标已存在等）→ 记失败并给出可执行指引', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const calls = ctxWithLayout(dst, { cwd: 'C:\\Users\\bob\\proj', move: () => ({ moved: false, reason: 'conflict' }) });
  const results = await adapter.finalizeApply(makeImportContext(dst, new Map([['sessions', layoutSection('C:\\Users\\bob\\proj', '--D-Old-proj--')]])));
  assert.equal(calls.moves.length, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.ok, false);
  assert.equal(results[0]?.warning, undefined, '位置坏掉是硬问题（默认不吞）');
  assert.match(results[0]?.message ?? '', /corrupt session log/);
});

test('issue #45 ④：宿主未提供归位能力 → 直接不做（不猜、不谎报）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  dst.sessions = undefined;
  const results = await adapter.finalizeApply(makeImportContext(dst, new Map([['sessions', layoutSection('C:\\Users\\bob\\proj', '--D-Old-proj--')]])));
  assert.deepEqual(results, []);
});


test('issue #45 + 映射：命中路径映射 → 先改写首帧、再按映射后的 cwd 归位（同一条映射两处生效）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const calls = ctxWithLayout(dst, { cwd: 'D:\\Ghost\\proj' });
  const ctx = makeImportContext(dst, new Map([['sessions', layoutSection('D:\\Ghost\\proj', projectKeyOf('D:\\Ghost\\proj'))]]));
  ctx.pathMappings = [{ oldPrefix: 'D:\\Ghost', newPrefix: 'C:\\Users\\bob\\work', appliesTo: [] }];
  const results = await adapter.finalizeApply(ctx);
  // 写进首帧的必须是**目标平台原生形态**：DSH 工作区记录里的 path 是 realpath 落库的原生形
  // （Windows 反斜杠），而映射函数输出统一是正斜杠 —— 不转换就会出现「首帧 cwd 与 workspace.path
  // 只差分隔符」，违反 issue #45 的逐字一致不变量（真机实测能靠 realpath 兜住，但不再依赖它）。
  assert.deepEqual(calls.rewrites, [['--D-Ghost-proj--/session-a', 'C:\\Users\\bob\\work\\proj']], '改写用的是映射后的路径（原生分隔符）');
  assert.deepEqual(calls.moves, [['--D-Ghost-proj--/session-a', projectKeyOf('C:\\Users\\bob\\work\\proj')]], '目录跟着 header 一起归位');
  assert.equal(results[0]?.ok, true);
  assert.match(results[0]?.message ?? '', /首帧 cwd 已按路径映射改写/);
});

test('issue #45 + 映射：改写成功但目录搬不动 → 回滚首帧（绝不留半套），如实记 warning', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const calls = ctxWithLayout(dst, { cwd: 'D:\\Ghost\\proj', move: () => ({ moved: false, reason: 'conflict' }) });
  const ctx = makeImportContext(dst, new Map([['sessions', layoutSection('D:\\Ghost\\proj', projectKeyOf('D:\\Ghost\\proj'))]]));
  ctx.pathMappings = [{ oldPrefix: 'D:\\Ghost', newPrefix: 'C:\\Users\\bob\\work', appliesTo: [] }];
  const results = await adapter.finalizeApply(ctx);
  assert.deepEqual(calls.rewrites, [
    ['--D-Ghost-proj--/session-a', 'C:\\Users\\bob\\work\\proj'],
    ['--D-Ghost-proj--/session-a', 'D:\\Ghost\\proj'],
  ], '第二次改写是回滚到原 cwd');
  assert.equal(results[0]?.ok, false);
  assert.equal(results[0]?.warning, true, '位置已恢复自洽 → 非致命');
  assert.match(results[0]?.message ?? '', /已把首帧改回原值/);
});

/* ---------------- 字节闸门（审计 core-flow F-12 / sync#F-12）：单元 = 会话目录，整块剔除 ---------------- */

/** 探针：把闸门降到 limit 字节（真实阈值 256 MiB 无法在单测里构造） */
class TinySessions extends SessionsAdapter {
  private readonly limit: number;
  constructor(limit: number) {
    super();
    this.limit = limit;
  }
  protected override sectionByteLimit(): number {
    return this.limit;
  }
}

test('字节闸门（sessions）：超限时整个会话目录（日志 + 附件）一起剔除，并写进告警', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', new Uint8Array(200));
  await ctx.fs.writeFile('sessions/--p--/a/attachments/blob.bin', new Uint8Array(200)); // 单元 a 共 400
  await ctx.fs.writeFile('sessions/--p--/b/session.jsonl.zstd', new Uint8Array(300));   // 单元 b 共 300
  ctx.fs.setMtime('sessions/--p--/a/session.jsonl.zstd', 2000);
  ctx.fs.setMtime('sessions/--p--/b/session.jsonl.zstd', 1000);

  const section = await new TinySessions(500).export(ctx, { includeSecrets: false, sessions: { limit: 2 } });

  assert.deepEqual(relPaths(section), ['--p--/a/attachments/blob.bin', '--p--/a/session.jsonl.zstd'],
    '整个会话 b（含只有它的日志）一个文件都不留；会话 a 的日志与附件一起走');
  const gate = section.warnings.filter((w) => w.includes('单分区上限'));
  assert.equal(gate.length, 1, `应有一条闸门告警，实际: ${section.warnings.join(' | ')}`);
  assert.match(gate[0] ?? '', /—— --p--\/b$/, '告警点名被整块剔除的会话目录');
  assert.ok(section.warnings.some((w) => w.includes('只带最新')), '数量筛选告警与闸门告警并存（两条都可见）');
});

test('字节闸门（sessions）：未超限时（默认 256 MiB）行为与改造前一致，不产生闸门告警', async () => {
  const ctx = await fixture();
  const section = await new SessionsAdapter().export(ctx, { includeSecrets: false, sessions: { limit: -1 } });
  assert.equal(section.data.files.length, 7);
  assert.equal(section.warnings.some((w) => w.includes('单分区上限')), false);
});

test('issue #45 + 映射：宿主不支持按路径改写 → 只报告（warning），不动文件与目录', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const calls = ctxWithLayout(dst, { cwd: 'D:\\Ghost\\proj', rewrite: false });
  const ctx = makeImportContext(dst, new Map([['sessions', layoutSection('D:\\Ghost\\proj', projectKeyOf('D:\\Ghost\\proj'))]]));
  ctx.pathMappings = [{ oldPrefix: 'D:\\Ghost', newPrefix: 'C:\\Users\\bob\\work', appliesTo: [] }];
  const results = await adapter.finalizeApply(ctx);
  assert.deepEqual(calls.moves, [], '不搬目录');
  assert.equal(results[0]?.ok, false);
  assert.equal(results[0]?.warning, true);
  assert.match(results[0]?.message ?? '', /首帧 cwd 改写失败/);
});
/* ---------------- 子代理会话：导出连带父对话 / 导入如实告警（真机「导入成功却看不见」） ---------------- */

/** 造一份带 origin / parentSessionId 的真实压缩会话日志（首帧 = header 行）。 */
function sessionLogBytes(header: Record<string, unknown>): Uint8Array {
  return Buffer.from(encodeZstdFrame(Buffer.from(JSON.stringify({ type: 'session', version: 3, createdAt: 1, isSeeded: false, delegationDepth: 0, ...header }) + '\n', 'utf8')));
}

function sessionFile(projectKeyDir: string, dir: string, header: Record<string, unknown>) {
  return { relativePath: projectKeyDir + '/' + dir + '/session.jsonl.zstd', data: sessionLogBytes(header), contentHash: 'h' };
}

test('子代理会话：只勾子会话 → 导出自动连带父对话（DSH 工作区只显示在父对话之下）', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/child-a/session.jsonl.zstd', sessionLogBytes({ id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' }));
  await ctx.fs.writeFile('sessions/--p--/session-parent/session.jsonl.zstd', sessionLogBytes({ id: 'session-parent', cwd }));
  await ctx.fs.writeFile('sessions/--p--/other/session.jsonl.zstd', sessionLogBytes({ id: 'other', cwd }));

  const section = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: ['sessions:--p--/child-a'] } });

  assert.deepEqual(relPaths(section), [
    '--p--/child-a/session.jsonl.zstd',
    '--p--/session-parent/session.jsonl.zstd',
  ], '父对话必须一起走（否则导入后在工作区里看不到这条会话）');
  assert.ok(section.warnings.some((w) => w.includes('已连带导出 1 个父对话')), section.warnings.join(' | '));
  assert.equal(section.counts['files'], 2, '计数跟着更新');
});

test('子代理会话：父对话在本机找不到 → 如实告警（绝不静默）', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/child-a/session.jsonl.zstd', sessionLogBytes({ id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-gone' }));

  const section = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: ['sessions:--p--/child-a'] } });

  assert.deepEqual(relPaths(section), ['--p--/child-a/session.jsonl.zstd']);
  assert.ok(
    section.warnings.some((w) => w.includes('未能连带其父对话') && w.includes('session-gone')),
    section.warnings.join(' | '),
  );
});

test('子代理会话：顶层会话不触发连带；父对话已在包内 → 不重复带、不告警', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/plain/session.jsonl.zstd', sessionLogBytes({ id: 'plain', cwd }));
  await ctx.fs.writeFile('sessions/--p--/child-a/session.jsonl.zstd', sessionLogBytes({ id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' }));
  await ctx.fs.writeFile('sessions/--p--/session-parent/session.jsonl.zstd', sessionLogBytes({ id: 'session-parent', cwd }));

  const plain = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: ['sessions:--p--/plain'] } });
  assert.deepEqual(relPaths(plain), ['--p--/plain/session.jsonl.zstd'], '顶层会话不带别人');
  assert.deepEqual(plain.warnings, []);

  const both = await adapter.export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:--p--/child-a', 'sessions:--p--/session-parent'] },
  });
  assert.deepEqual(relPaths(both), ['--p--/child-a/session.jsonl.zstd', '--p--/session-parent/session.jsonl.zstd']);
  assert.deepEqual(both.warnings, [], '父对话已在包内 → 不产生连带告警');
});

test('子代理会话：导入时父对话缺席 → 如实告警（把「导入成功却看不见」变成可读的告警）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const cwd = 'D:\\Ghost\\proj';
  const key = projectKeyOf(cwd);
  ctxWithLayout(dst, { cwd });
  const ctx = makeImportContext(dst, new Map([['sessions', {
    version: 1,
    files: [sessionFile(key, 'child-a', { id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' })],
  }]]));

  const results = await adapter.finalizeApply(ctx);
  const orphan = results.find((r) => (r.message ?? '').includes('父对话不在包内'));
  assert.ok(orphan !== undefined, results.map((r) => r.message).join(' | '));
  assert.equal(orphan?.warning, true, '数据仍在导入 → 非致命（warning 而非硬失败）');
  assert.match(orphan?.message ?? '', /1 个子代理会话/);
});

test('子代理会话：父对话不在包内但本机已有 → 不告警（把旧包导回同机是正常情况）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const cwd = 'D:\\Ghost\\proj';
  const key = projectKeyOf(cwd);
  ctxWithLayout(dst, { cwd });
  await dst.fs.writeFile('sessions/' + key + '/session-parent/session.jsonl.zstd', sessionLogBytes({ id: 'session-parent', cwd }));
  const ctx = makeImportContext(dst, new Map([['sessions', {
    version: 1,
    files: [sessionFile(key, 'child-a', { id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' })],
  }]]));

  const results = await adapter.finalizeApply(ctx);
  assert.equal(
    results.some((r) => (r.message ?? '').includes('父对话不在包内')),
    false,
    '本机已有父对话 → 子会话会正常挂在它之下，不该告警: ' + results.map((r) => r.message).join(' | '),
  );
});

/* ---------------- T2：导入会话后必须提示「重启 DSH 才会刷新会话列表」 ---------------- */

test('T2：真正写入会话文件 → finalizeApply 给出「需重启 DSH」提示；没写就不给', async () => {
  const cwd = 'C:\\Users\\bob\\proj';
  const key = projectKeyOf(cwd);

  // ① 没走 applyItem（用户取消了全部会话）→ 不得提示重启
  const idle = makeContext('win32', HOME);
  ctxWithLayout(idle, { cwd });
  const idleResults = await adapter.finalizeApply(makeImportContext(idle, new Map([['sessions', layoutSection(cwd, key)]])));
  assert.equal(
    idleResults.some((r) => r.needsRestart === true),
    false,
    '一个会话都没写 → 不能要求用户重启：' + idleResults.map((r) => r.message).join(' | '),
  );

  // ② 走真实 applyItem 写入 → 收尾结果里必须有一条 needsRestart
  const dst = makeContext('win32', HOME);
  ctxWithLayout(dst, { cwd });
  const section = layoutSection(cwd, key);
  const ctx = makeImportContext(dst, new Map([['sessions', section]]));
  const applied = await adapter.applyItem({
    id: 'sessions:' + section.files[0]!.relativePath,
    unitId: 'sessions:' + key + '/session-a',
    kind: 'Create',
    adapter: 'sessions',
    description: '',
    severity: 'info',
    target: { adapter: 'sessions', ref: section.files[0]!.relativePath },
  }, ctx);
  assert.equal(applied.ok, true);

  const results = await adapter.finalizeApply(ctx);
  const notice = results.find((r) => r.needsRestart === true);
  assert.ok(notice !== undefined, '必须给出重启提示：' + results.map((r) => r.message).join(' | '));
  assert.equal(notice.ok, true, '提示本身不是失败项');
  assert.match(notice.message ?? '', /重启 DSH/);
  assert.match(notice.message ?? '', /1 个会话文件/);
});

test('T2：计数按「本次导入」隔离 —— 上一次导入写过，不会让这一次误报重启', async () => {
  const cwd = 'C:\\Users\\bob\\proj';
  const key = projectKeyOf(cwd);
  const write = async (): Promise<void> => {
    const dst = makeContext('win32', HOME);
    ctxWithLayout(dst, { cwd });
    const section = layoutSection(cwd, key);
    const ctx = makeImportContext(dst, new Map([['sessions', section]]));
    await adapter.applyItem({
      id: 'sessions:' + section.files[0]!.relativePath,
      unitId: 'sessions:' + key + '/session-a',
      kind: 'Create',
      adapter: 'sessions',
      description: '',
      severity: 'info',
      target: { adapter: 'sessions', ref: section.files[0]!.relativePath },
    }, ctx);
    const results = await adapter.finalizeApply(ctx);
    assert.ok(results.some((r) => r.needsRestart === true), '本次写入必须提示');
  };
  await write();

  // 宿主每个进程只建一次 adapters（实例复用）—— 第二次导入一个会话都没写，不得因为上次而提示
  const next = makeContext('win32', HOME);
  ctxWithLayout(next, { cwd });
  const results = await adapter.finalizeApply(makeImportContext(next, new Map([['sessions', layoutSection(cwd, key)]])));
  assert.equal(
    results.some((r) => r.needsRestart === true),
    false,
    '写入标记必须按 ImportContext 隔离（否则第二次导入会假报「需重启」）',
  );
});

test('子代理会话：父对话在包内 → 导入侧不告警', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const cwd = 'D:\\Ghost\\proj';
  const key = projectKeyOf(cwd);
  ctxWithLayout(dst, { cwd });
  const ctx = makeImportContext(dst, new Map([['sessions', {
    version: 1,
    files: [
      sessionFile(key, 'child-a', { id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' }),
      sessionFile(key, 'session-parent', { id: 'session-parent', cwd }),
    ],
  }]]));

  const results = await adapter.finalizeApply(ctx);
  assert.equal(
    results.some((r) => (r.message ?? '').includes('父对话不在包内')),
    false,
    results.map((r) => r.message).join(' | '),
  );
});

test('子代理会话：只勾父对话 → 引擎只带父对话（「勾父带子」由界面联动完成：白名单即用户意图）', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/session-parent/session.jsonl.zstd', sessionLogBytes({ id: 'session-parent', cwd }));
  await ctx.fs.writeFile('sessions/--p--/child-a/session.jsonl.zstd', sessionLogBytes({ id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' }));
  await ctx.fs.writeFile('sessions/--p--/child-b/session.jsonl.zstd', sessionLogBytes({ id: 'child-b', cwd, origin: 'subagent', parentSession: 'session-parent' }));
  ctx.sessions = { parentRelations: async () => new Map([['child-a', { parent: 'session-parent', subagent: true }], ['child-b', { parent: 'session-parent', subagent: true }]]) };

  const section = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: ['sessions:--p--/session-parent'] } });

  assert.deepEqual(relPaths(section), ['--p--/session-parent/session.jsonl.zstd'],
    '引擎不再向下展开：用户没勾的子代理会话不得被打包（界面勾父时会用 applySessionParentCoupling 先把子会话勾上）');
  assert.deepEqual(section.warnings, []);
});

test('子代理会话：被选中的会话既是别人的子会话、又有自己的子代理 → 向上追父链（向下交给界面联动）', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/session-top/session.jsonl.zstd', sessionLogBytes({ id: 'session-top', cwd }));
  await ctx.fs.writeFile('sessions/--p--/session-mid/session.jsonl.zstd', sessionLogBytes({ id: 'session-mid', cwd, origin: 'subagent', parentSession: 'session-top' }));
  await ctx.fs.writeFile('sessions/--p--/child-deep/session.jsonl.zstd', sessionLogBytes({ id: 'child-deep', cwd, origin: 'subagent', parentSession: 'session-mid' }));
  ctx.sessions = { parentRelations: async () => new Map([
    ['session-mid', { parent: 'session-top', subagent: true }],
    ['child-deep', { parent: 'session-mid', subagent: true }],
  ]) };

  // 只勾 session-mid（它自己也是子代理会话）→ 必须连带 session-top；child-deep 由界面联动负责（引擎不猜）
  const section = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: ['sessions:--p--/session-mid'] } });

  assert.deepEqual(relPaths(section), [
    '--p--/session-mid/session.jsonl.zstd',
    '--p--/session-top/session.jsonl.zstd',
  ]);
  assert.ok(section.warnings.some((w) => w.includes('已连带导出 1 个父对话')), section.warnings.join(' | '));
  assert.equal(section.warnings.some((w) => w.includes('个子代理会话')), false, '引擎不再向下连带');
});

test('子代理会话：宿主不提供父子关系 → 只带勾选的会话（不崩、不谎报）', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/session-parent/session.jsonl.zstd', sessionLogBytes({ id: 'session-parent', cwd }));
  await ctx.fs.writeFile('sessions/--p--/child-a/session.jsonl.zstd', sessionLogBytes({ id: 'child-a', cwd, origin: 'subagent', parentSession: 'session-parent' }));

  const section = await adapter.export(ctx, { includeSecrets: false, includeItems: { sessions: ['sessions:--p--/session-parent'] } });

  assert.deepEqual(relPaths(section), ['--p--/session-parent/session.jsonl.zstd']);
  assert.deepEqual(section.warnings, []);
});

test('子代理会话：只勾子会话 → 连带父对话，但**不**把用户没勾的兄弟会话一起打包（真机事故：勾 4 条 → 包里 41 个会话目录）', async () => {
  const ctx = makeContext('win32', HOME);
  const cwd = 'D:\\Ghost\\proj';
  await ctx.fs.writeFile('sessions/--p--/session-parent/session.jsonl.zstd', sessionLogBytes({ id: 'session-parent', cwd }));
  await ctx.fs.writeFile('sessions/--p--/sibling/session.jsonl.zstd', sessionLogBytes({ id: 'sibling', cwd, origin: 'subagent', parentSession: 'session-parent' }));
  for (const id of ['child-a', 'child-b']) {
    await ctx.fs.writeFile('sessions/--p--/' + id + '/session.jsonl.zstd', sessionLogBytes({ id, cwd, origin: 'subagent', parentSession: 'session-parent' }));
  }
  ctx.sessions = {
    parentRelations: async () => new Map([
      ['child-a', { parent: 'session-parent', subagent: true }],
      ['child-b', { parent: 'session-parent', subagent: true }],
      ['sibling', { parent: 'session-parent', subagent: true }],
    ]),
  };

  const section = await adapter.export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:--p--/child-a', 'sessions:--p--/child-b'] },
  });

  assert.deepEqual(relPaths(section), [
    '--p--/child-a/session.jsonl.zstd',
    '--p--/child-b/session.jsonl.zstd',
    '--p--/session-parent/session.jsonl.zstd',
  ], '只补父对话；父对话的其它子代理会话（sibling）绝不能被顺带带走');
  assert.ok(section.warnings.some((w) => w.includes('已连带导出 1 个父对话')), section.warnings.join(' | '));
  assert.equal(section.warnings.some((w) => w.includes('个子代理会话')), false, '这不是向下连带，不该报「连带子代理会话」');
});

/* ---------------- 历史对话排序：单元级活跃时间（会话日志 mtime） ---------------- */

test('历史对话排序：unitActivityTimes 取每个会话**最新一份**日志的 mtime（两种目录名形态归一成一个会话）', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/a/session.v3.jsonl.zstd', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/a/attachments/blob.bin', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/session-b/session.jsonl.zstd', bytes('x'));
  ctx.fs.setMtime('sessions/--p--/a/session.jsonl.zstd', 1000);
  ctx.fs.setMtime('sessions/--p--/a/session.v3.jsonl.zstd', 3000);
  ctx.fs.setMtime('sessions/--p--/a/attachments/blob.bin', 9999);
  ctx.fs.setMtime('sessions/--p--/session-b/session.jsonl.zstd', 2000);

  const section = await adapter.export(ctx, { includeSecrets: false });
  const at = await adapter.unitActivityTimes(ctx, section);

  assert.deepEqual([...at.entries()].sort(), [['a', 3000], ['b', 2000]],
    '多份 generation 取最新；附件不算会话日志；session- 前缀归一成裸键');
});


test('历史对话排序：给定预览顺带的时间（statTimes）时不再逐文件 stat', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/a/session.v3.jsonl.zstd', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/a/attachments/blob.bin', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/session-b/session.jsonl.zstd', bytes('x'));
  const section = await adapter.export(ctx, { includeSecrets: false });

  // 逐文件门面装成哨兵：只要还走老路（第二趟 stat）本用例立刻失败
  Object.defineProperty(ctx.fs, 'mtimeMs', {
    configurable: true,
    value: async (): Promise<never> => { throw new Error('__NO_SECOND_STAT__') },
  });
  const at = await adapter.unitActivityTimes(ctx, section, new Map([
    ['sessions/--p--/a/session.jsonl.zstd', 1000],
    ['sessions/--p--/a/session.v3.jsonl.zstd', 3000],
    ['sessions/--p--/a/attachments/blob.bin', 9999], // 附件不是会话日志 → 必须被忽略
    ['sessions/--p--/session-b/session.jsonl.zstd', 2000],
  ]));

  assert.deepEqual([...at.entries()].sort(), [['a', 3000], ['b', 2000]],
    '合并路径与逐文件路径必须给出同一结果（多份 generation 取最新；附件不算）');
});

test('历史对话排序：预览时间缺项 → 该会话不进 Map（不猜 0），与逐文件路径同语义', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', bytes('x'));
  await ctx.fs.writeFile('sessions/--p--/session-b/session.jsonl.zstd', bytes('x'));
  const section = await adapter.export(ctx, { includeSecrets: false });
  Object.defineProperty(ctx.fs, 'mtimeMs', { configurable: true, value: undefined });

  const at = await adapter.unitActivityTimes(ctx, section, new Map([
    ['sessions/--p--/a/session.jsonl.zstd', 1000],
  ]));

  assert.deepEqual([...at.entries()], [['a', 1000]], '只有真的拿到时间的会话进 Map');
});

test('历史对话排序：宿主不提供 mtimeMs 门面 → 空 Map（调用方退回元数据缓存时间，不猜 0）', async () => {
  const ctx = makeContext('win32', HOME);
  await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', bytes('x'));
  (ctx.fs as { mtimeMs?: unknown }).mtimeMs = undefined;
  const section = await adapter.export(ctx, { includeSecrets: false });
  const at = await adapter.unitActivityTimes(ctx, section);
  assert.equal(at.size, 0);
});

/* ---------------- ui-F1（t23 回归）：未写盘的会话不得被判硬失败 ---------------- */

/** 按真实宿主 DshSessionsFacade.relocateDir 的语义造门面：目录不在盘上 → rename 抛错 → unavailable。 */
function ctxWithDiskAwareRelocate(
  target: ReturnType<typeof makeContext>,
  onDisk: ReadonlySet<string>,
  cwd: string,
): { moves: string[] } {
  const calls = { moves: [] as string[] };
  target.sessions = {
    readLogCwd: () => cwd,
    relocateDir: async (rel: string, key: string): Promise<SessionMoveResult> => {
      calls.moves.push(rel);
      if (!onDisk.has(rel)) return { moved: false, reason: 'unavailable' };
      return { moved: true, to: '/root/' + key + '/' + (rel.split('/')[1] ?? '') };
    },
    rewriteLogDir: async (rel: string) => ({ ok: true as const, rewritten: [rel] }),
  };
  return calls;
}

/** 两个会话单元的载荷：session-a（已写盘）+ session-b（用户取消勾选 → 盘上不存在）。 */
function twoUnitSection(
  cwd: string,
  key: string,
): { version: number; files: { relativePath: string; data: Uint8Array; contentHash: string }[] } {
  const section = layoutSection(cwd, key, 'session-a');
  section.files.push({
    relativePath: key + '/session-b/session.v3.jsonl.zstd',
    data: bytes('B'),
    contentHash: 'h2',
  });
  return section;
}

test('ui-F1：载荷里「用户取消勾选、盘上不存在」的会话不得被判硬失败（否则 anyFailed → 整笔回滚）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  // session-a 已写盘；session-b 取消勾选 → 盘上没有任何文件
  await dst.fs.writeFile('sessions/--D-Old-proj--/session-a/session.v3.jsonl.zstd', bytes('A'));
  const calls = ctxWithDiskAwareRelocate(dst, new Set(['--D-Old-proj--/session-a']), 'D:\\Other\\proj');
  const results = await adapter.finalizeApply(
    makeImportContext(dst, new Map([['sessions', twoUnitSection('D:\\Other\\proj', '--D-Old-proj--')]])),
  );
  const hardFailures = results.filter((r) => !r.ok && r.warning !== true);
  // fallback 路径（本次导入一个会话都没走 applyItem）无法预知目录是否存在：两次都会**尝试**归位，
  // 但「目录不存在」必须被跳过而不是记硬失败（attempt ≠ 失败）。
  assert.equal(calls.moves.length, 2, '两次都尝试过归位（attempt ≠ 失败）');
  assert.deepEqual(hardFailures, [], '未写入的会话不得记硬失败（analyzer 据此 anyFailed → 整体回滚）');
  assert.equal(results.filter((r) => r.ok === true).length, 1, '写盘过的会话照常归位');
});

test('ui-F1：真实导入路径 —— 只 applyItem 过的会话参与收尾（用户保留的本机会话不被搬动）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  // 两个会话在盘上都在：session-b 是本机已有、用户在确认页选择保留的对话
  await dst.fs.writeFile('sessions/--D-Old-proj--/session-a/session.v3.jsonl.zstd', bytes('A'));
  await dst.fs.writeFile('sessions/--D-Old-proj--/session-b/session.v3.jsonl.zstd', bytes('B'));
  const section = twoUnitSection('D:\\Other\\proj', '--D-Old-proj--');
  const calls = ctxWithDiskAwareRelocate(
    dst,
    new Set(['--D-Old-proj--/session-a', '--D-Old-proj--/session-b']),
    'D:\\Other\\proj',
  );
  const ctx = makeImportContext(dst, new Map([['sessions', section]]));
  const applied = await adapter.applyItem({
    id: 'sessions:--D-Old-proj--/session-a',
    unitId: 'sessions:--D-Old-proj--/session-a',
    kind: 'Create',
    adapter: 'sessions',
    description: '',
    severity: 'info',
    target: { adapter: 'sessions', ref: section.files[0]!.relativePath },
  }, ctx);
  assert.equal(applied.ok, true);
  await adapter.finalizeApply(ctx);
  assert.deepEqual(calls.moves, ['--D-Old-proj--/session-a'], 'finalize 不得搬动用户没勾选的会话');
});

/* ---------------- P3：导入前逐条比对（compareSessions，只读、零写入） ---------------- */

function events(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => JSON.stringify({ type: prefix + '/step', seq: i, data: { i } }));
}

function packLogs(
  entries: { rel: string; lines: string[] }[],
): { version: 1; files: { relativePath: string; data: Uint8Array; contentHash: string }[] } {
  return {
    version: 1,
    files: entries.map((entry) => ({
      relativePath: entry.rel,
      data: Buffer.from(encodeZstdFrame(Buffer.from(entry.lines.join('\n') + '\n', 'utf8'))),
      contentHash: 'h',
    })),
  };
}

/**
 * 测试用内存文件系统只认文件（exists = files.has），真实宿主的 exists 对目录返回 true。
 * compareSessions 用 exists 探「本机有没有同名会话目录」，所以这里补上目录语义，
 * 否则所有本机会话都会被误判成 new（测试会假绿/假红）。
 */
function dirAware(ctx: ReturnType<typeof makeContext>): void {
  const dirs = new Set<string>();
  const fs = ctx.fs as {
    writeFile: (rel: string, data: Uint8Array) => Promise<void>;
    exists: (rel: string) => Promise<boolean>;
  };
  const writeFile = fs.writeFile.bind(ctx.fs);
  const exists = fs.exists.bind(ctx.fs);
  fs.writeFile = async (rel, data) => {
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
    await writeFile(rel, data);
  };
  fs.exists = async (rel) => dirs.has(rel) || (await exists(rel));
}

async function writeLocal(ctx: ReturnType<typeof makeContext>, key: string, dir: string, name: string, body: string[] | Uint8Array): Promise<void> {
  const payload = body instanceof Uint8Array ? body : Buffer.from(body.join('\n') + '\n', 'utf8');
  await ctx.fs.writeFile('sessions/' + key + '/' + dir + '/' + name, payload);
}

test('P3：本机是包的前缀 → localAhead（导入会覆盖掉本机多出的消息，必须报数）', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.jsonl.zstd', events('turn', 3));
  const section = packLogs([{ rel: '--p--/sess-1/session.jsonl.zstd', lines: events('turn', 2) }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows.length, 1);
  const row = summary!.rows[0]!;
  assert.equal(row.verdict, 'localAhead');
  assert.equal(row.packEvents, 2);
  assert.equal(row.localEvents, 3);
  assert.equal(row.localAheadBy, 1);
});

test('P3：本机没有同名会话 → new（不是 identical，也不能算 unreadable）', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  const section = packLogs([{ rel: '--p--/sess-9/session.jsonl.zstd', lines: events('turn', 2) }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows[0]?.verdict, 'new');
  assert.equal(summary?.rows[0]?.localEvents, 0);
});

test('P3：包内引用了附件 → 计入 attachmentsReferenced 与缺失清单（由 analyzer 与包内条目对账）', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  const id = 'sha256:' + 'a'.repeat(64);
  const line = JSON.stringify({ type: 'message', seq: 1, data: { image: { attachmentId: id, mediaType: 'image/png' } } });
  const section = packLogs([{ rel: '--p--/sess-1/session.jsonl.zstd', lines: [line] }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.attachmentsReferenced, 1);
  assert.deepEqual(summary?.attachmentsMissing, [id]);
});

test('P3：本机日志损坏（有 zstd 魔数却解不开）→ unreadable，绝不当作一致或新增', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  const broken = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3, 4, 5]);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.jsonl.zstd', broken);
  const section = packLogs([{ rel: '--p--/sess-1/session.jsonl.zstd', lines: events('turn', 2) }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows[0]?.verdict, 'unreadable');
});

test('P3：本机目录在但没有会话日志（只剩 session.lock）→ unreadable', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.lock', new Uint8Array([1]));
  const section = packLogs([{ rel: '--p--/sess-1/session.jsonl.zstd', lines: events('turn', 2) }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows[0]?.verdict, 'unreadable');
});

test('P3：前缀之后两边各有新消息 → diverged 并给出分叉点', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  const shared = events('turn', 2);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.jsonl.zstd', [...shared, JSON.stringify({ type: 'turn/local', seq: 2 })]);
  const section = packLogs([{
    rel: '--p--/sess-1/session.jsonl.zstd',
    lines: [...shared, JSON.stringify({ type: 'turn/pack', seq: 2 })],
  }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows[0]?.verdict, 'diverged');
  assert.equal(summary?.rows[0]?.divergedAt, 2);
});

test('P3：包内会话解不开（非 zstd 的乱码）→ 该单元不比，绝不猜成 new', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.jsonl.zstd', events('turn', 2));
  const section: { version: 1; files: { relativePath: string; data: Uint8Array; contentHash: string }[] } = {
    version: 1,
    files: [{
      relativePath: '--p--/sess-1/session.jsonl.zstd',
      data: new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 9, 9, 9]),
      contentHash: 'h',
    }],
  };
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows.length, 0, '解不出就不产出结论');
  assert.equal(summary?.skipped, 1, '但要计入未比对，报告里必须写明');
});

test('P3：本机多出一份代际日志、份数对不上 → unreadable（不许只比同名那份）', async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  const shared = events('turn', 2);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.jsonl.zstd', shared);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.v3.jsonl.zstd', [...shared, ...events('extra', 2)]);
  const section = packLogs([{ rel: '--p--/sess-1/session.jsonl.zstd', lines: shared }]);
  const summary = await adapter.compareSessions(ctx, section);
  assert.equal(summary?.rows[0]?.verdict, 'unreadable', '有日志没进比对就不能判 identical');
});
/* ---------------- 会话日志导出重打包（S2：导出侧开关 + 字节口径 + 标题窗口） ---------------- */

/** 可控熵的事件行：每行带伪随机 token，保证「多帧合并后确实能压得更小」不是靠运气。 */
function noisyTokens(count: number, seed: number): string[] {
  let state = (seed * 2654435761) >>> 0 || 1;
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    const a = ('00000000' + state.toString(16)).slice(-8);
    const b = ('00000000' + ((state * 2654435761) >>> 0).toString(16)).slice(-8);
    out.push(a + b);
  }
  return out;
}

/** 造一份「多帧」会话日志：首帧 = header 行，其后每帧一批带熵的 turn/step 事件。 */
function multiFrameLog(options: { frames: number; linesPerFrame: number; seed: number; title?: string }): Uint8Array {
  const header = JSON.stringify({ type: 'session', version: 4, id: 'session-' + options.seed, createdAt: 1, cwd: 'C:\\Users\\alice\\proj' }) + '\n';
  const parts: Buffer[] = [encodeZstdFrame(Buffer.from(header, 'utf8'))];
  const tokens = noisyTokens(options.frames * options.linesPerFrame + 1, options.seed);
  let cursor = 0;
  for (let frame = 0; frame < options.frames; frame += 1) {
    const lines: string[] = [];
    if (frame === 0 && options.title !== undefined) {
      lines.push(JSON.stringify({ type: 'session/title', seq: 0, data: { title: options.title, messageSeqs: [], source: 'user' } }));
    }
    for (let i = 0; i < options.linesPerFrame; i += 1) {
      const token = tokens[cursor] ?? '';
      cursor += 1;
      lines.push(JSON.stringify({ type: 'turn/step', seq: cursor, data: { token } }));
    }
    parts.push(encodeZstdFrame(Buffer.from(lines.join('\n') + '\n', 'utf8')));
  }
  return Buffer.concat(parts);
}

/** 容器 → 明文（scan + 逐帧解码拼接），用来验「一条事件都没丢」。 */
function plaintextOf(bytes: Uint8Array): Buffer {
  const frames = scanZstdFrames(bytes).frames;
  return Buffer.concat(frames.map((frame) => decodeZstdFrame(Buffer.from(bytes).subarray(frame.start, frame.end))));
}

/** 首帧字节（DSH 的 assertZstdHeaderFrame 只认这一段逐字节相同）。 */
function firstFrameOf(bytes: Uint8Array): Buffer {
  const buffer = Buffer.from(bytes);
  const head = scanZstdFrames(buffer).frames[0];
  assert.ok(head !== undefined);
  return buffer.subarray(head.start, head.end);
}

function findLog(section: { data: { files: { relativePath: string; data: Uint8Array; contentHash: string }[] } }, rel: string) {
  const file = section.data.files.find((entry) => entry.relativePath === rel);
  assert.ok(file !== undefined, `导出载荷里应带着 ${rel}`);
  return file;
}

/** 逐帧声明行数与 token 长度的日志：token 越短、帧越小，跨帧合并越有压榨空间（实测 8/45 行最优）。 */
function tokenLog(options: { frames: readonly { lines: number; tokenChars: number }[]; seed: number; title?: string }): Uint8Array {
  let state = (options.seed * 2654435761) >>> 0 || 1;
  const next = (): number => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state;
  };
  const hexOf = (length: number): string => {
    let text = '';
    while (text.length < length) text += ('00000000' + next().toString(16)).slice(-8);
    return text.slice(0, length);
  };
  const header = JSON.stringify({ type: 'session', version: 4, id: 'session-' + options.seed, cwd: 'C:\\Users\\alice\\proj' }) + '\n';
  const parts: Buffer[] = [encodeZstdFrame(Buffer.from(header, 'utf8'))];
  let seq = 0;
  for (const [index, frame] of options.frames.entries()) {
    const lines: string[] = [];
    if (index === 0 && options.title !== undefined) {
      lines.push(JSON.stringify({ type: 'session/title', seq: 0, data: { title: options.title, messageSeqs: [], source: 'user' } }));
    }
    for (let i = 0; i < frame.lines; i += 1) {
      lines.push(JSON.stringify({ type: 'turn/step', seq, time: seq * 3, data: { token: hexOf(frame.tokenChars) } }));
      seq += 1;
    }
    parts.push(encodeZstdFrame(Buffer.from(lines.join('\n') + '\n', 'utf8')));
  }
  return Buffer.concat(parts);
}

/** 窗口明文 = 逐帧累加**完整落在 1 MiB 窗口内**的解码长度（与 D9⑤d 的覆盖量口径一致）。 */
function windowPlaintext(bytes: Uint8Array): number {
  const buffer = Buffer.from(bytes);
  let total = 0;
  for (const frame of scanZstdFrames(buffer).frames) {
    if (frame.end > SESSION_TITLE_WINDOW_BYTES) break;
    total += decodeZstdFrame(buffer.subarray(frame.start, frame.end)).length;
  }
  return total;
}

// 同步快照、定时备份、agent 工具、离线 CLI 四条路径零变化由 A8 的四条 grep 判据证（那些调用点都不传开关）；
// 本用例只钉同一份 `export()` 在「缺省 / 显式 false」下的字节口径（AUD-6）。
test('重打包（S2）：开关缺省 / 显式 false ⇒ 导出字节与源盘逐字节相同', async () => {
  const ctx = makeContext('win32', HOME);
  const rel = '--p--/sess-1/session.v4.jsonl.zstd';
  const source = multiFrameLog({ frames: 6, linesPerFrame: 120, seed: 7 });
  await ctx.fs.writeFile('sessions/' + rel, source);

  for (const options of [{ includeSecrets: false }, { includeSecrets: false, compressSessions: false }]) {
    const section = await adapter.export(ctx, options);
    const file = findLog(section, rel);
    assert.equal(Buffer.compare(Buffer.from(file.data), Buffer.from(source)), 0, '不传开关时必须逐字节原样（A8 的四条调用点共用同一条 export）');
    assert.equal(file.contentHash, sha256Hex(source), '原样搬运时 contentHash 不得变');
    assert.equal(section.warnings.some((warning) => warning.includes('重打包')), false, '没开开关就不该出现重打包告警');
    assert.deepEqual(Object.keys(section.counts), ['files'], 'counts 只许有 files（D7）');
  }
});

test('重打包（S2）：compressSessions=true ⇒ 首帧逐字节相同、包体变小、contentHash 跟随包内字节重算', async () => {
  const ctx = makeContext('win32', HOME);
  const rel = '--p--/sess-1/session.v4.jsonl.zstd';
  const source = multiFrameLog({ frames: 24, linesPerFrame: 160, seed: 13 });
  await ctx.fs.writeFile('sessions/' + rel, source);

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const file = findLog(section, rel);
  const out = Buffer.from(file.data);

  assert.equal(out.readUInt32LE(0), ZSTD_MAGIC, '包内日志必须仍是 zstd 容器');
  assert.ok(out.length < source.length, `重打包后应变小（源 ${source.length} 字节，实际 ${out.length} 字节）`);
  assert.ok(firstFrameOf(out).equals(firstFrameOf(source)), '首帧必须逐字节原样（DSH assertZstdHeaderFrame）');
  assert.equal(file.contentHash, sha256Hex(out), 'contentHash 必须是包内字节的 sha256（导入侧靠它判一致）');
  assert.notEqual(Buffer.compare(out, Buffer.from(source)), 0, '字节确实变了 —— 这正是不改判就会误判 Conflict 的原因（D6）');
  assert.deepEqual(Object.keys(section.counts), ['files']);
  assert.ok(
    section.warnings.some((warning) => /已重打包 1 个会话日志：\d+ 字节 → \d+ 字节/.test(warning)),
    `应有一条带真实整数的收益告警，实际: ${section.warnings.join(' | ')}`,
  );
});

test('重打包（S2）：导出后标题事件仍在 DSH 只读的前 1 MiB 窗口内（D9）', async (t) => {
  const title = '导出重打包后仍能读到标题';
  const ctx = makeContext('win32', HOME);
  const rel = '--p--/sess-title/session.v4.jsonl.zstd';
  const source = multiFrameLog({ frames: 40, linesPerFrame: 200, seed: 17, title });
  await ctx.fs.writeFile('sessions/' + rel, source);

  const stats = await repackSessionLogZstd(source);
  if (stats.reason === 'no-zstd') {
    t.skip('本机 node 没有 zstd 能力，标题窗口无从验证');
    return;
  }
  assert.equal(stats.reason, undefined, `这份日志应当能重打包，实际降级: ${stats.reason ?? '-'}`);
  assert.ok(
    stats.headerFrameBytes + stats.firstBlockEncodedBytes <= TITLE_WINDOW_LIMIT_BYTES,
    `首帧 + 首块必须装进窗口（${stats.headerFrameBytes} + ${stats.firstBlockEncodedBytes} > ${TITLE_WINDOW_LIMIT_BYTES}）`,
  );

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const file = findLog(section, rel);

  // 真 fs 上验 DSH 读标题那条链路（readSessionTitleFromLog 只读前缀 1 MiB，不认 ctx.fs）
  const root = await mkdtemp(join(tmpdir(), 'dcm-session-title-'));
  try {
    const dir = join(root, '--p--', 'sess-title');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), Buffer.from(file.data));
    clearSessionTitleCache();
    assert.equal(await readSessionTitleFromLog(root, '--p--/sess-title'), title);
  } finally {
    clearSessionTitleCache();
    await rm(root, { recursive: true, force: true });
  }
});

test('重打包（S2）：窗口装不下（单帧 4 MiB）⇒ 原样搬运并如实告警，不截断不丢事件', async (t) => {
  const ctx = makeContext('win32', HOME);
  const rel = '--p--/sess-big/session.v4.jsonl.zstd';
  const header = JSON.stringify({ type: 'session', version: 4, id: 'sess-big', cwd: 'C:\\Users\\alice\\proj' }) + '\n';
  // 单帧 4 MiB 高熵明文：首块只能是这一帧，编码后必然超出标题窗口
  const oneFrame = Buffer.from(noisyTokens((4 * 1024 * 1024) / 16, 23).join('') + '\n', 'utf8');
  const source = Buffer.concat([encodeZstdFrame(Buffer.from(header, 'utf8')), encodeZstdFrame(oneFrame)]);
  await ctx.fs.writeFile('sessions/' + rel, source);

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const file = findLog(section, rel);
  assert.equal(Buffer.compare(Buffer.from(file.data), Buffer.from(source)), 0, '降级必须原样搬运（不截断、不改造）');
  assert.equal(plaintextOf(file.data).equals(plaintextOf(source)), true, '事件一条不丢');
  assert.ok(
    section.warnings.some((warning) => warning.includes('未能重打包')),
    `降级要有可读告警，实际: ${section.warnings.join(' | ')}`,
  );
});

test('重打包（S2）：首帧明文 > 4 MiB ⇒ 首帧编码后自身就超窗口，整文件降级（§7 第 3 条）', async (t) => {
  const ctx = makeContext('win32', HOME);
  const rel = '--p--/sess-header/session.v4.jsonl.zstd';
  const bigTail = Buffer.from(noisyTokens((5 * 1024 * 1024) / 16, 29).join(''), 'utf8');
  const headerPlain = Buffer.concat([Buffer.from('{"type":"session","version":4,"id":"sess-header","cwd":"C:\\\\w","blob":"', 'utf8'), bigTail, Buffer.from('"}\n', 'utf8')]);
  const source = Buffer.concat([
    encodeZstdFrame(headerPlain),
    encodeZstdFrame(Buffer.from(events('turn', 40).join('\n') + '\n', 'utf8')),
  ]);
  await ctx.fs.writeFile('sessions/' + rel, source);

  const stats = await repackSessionLogZstd(source);
  if (stats.reason === 'no-zstd') {
    t.skip('本机 node 没有 zstd 能力');
    return;
  }
  assert.equal(stats.reason, 'title-window', `首帧自身超窗口只能降级，实际: ${stats.reason ?? '（成功重打包）'}`);

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const file = findLog(section, rel);
  assert.ok(firstFrameOf(file.data).equals(firstFrameOf(source)), '降级时首帧仍逐字节原样（绝不切开首帧）');
  assert.equal(Buffer.compare(Buffer.from(file.data), source), 0, '降级必须原样搬运');
  assert.equal(plaintextOf(file.data).equals(plaintextOf(source)), true, '明文逐字节相同（含大首帧与事件行）');
});

test('重打包（S2）：覆盖量不缩水 —— 解出的明文与源盘逐字节一致（多帧 → 少帧）', async () => {
  const ctx = makeContext('win32', HOME);
  const rel = '--p--/sess-cover/session.v4.jsonl.zstd';
  const source = multiFrameLog({ frames: 12, linesPerFrame: 90, seed: 31 });
  await ctx.fs.writeFile('sessions/' + rel, source);

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const file = findLog(section, rel);
  assert.equal(plaintextOf(file.data).equals(plaintextOf(source)), true);
  assert.ok(scanZstdFrames(Buffer.from(file.data)).frames.length < scanZstdFrames(Buffer.from(source)).frames.length, '帧数应变少');
});

test('重打包（S2 真样本）：真实会话日志重打包后首帧相同、明文一致（无样本则跳过）', async (t) => {
  const sample = process.env['DCM_SESSION_SAMPLE']
    ?? 'C:/Users/yzbtdmz1/.dsh/sessions/--D-Projects-personal-dsh-config-manager--/session-c87e336f-32bc-4a2e-b589-52fc9a965ffe/session.v4.jsonl.zstd';
  if (!existsSync(sample)) {
    t.skip(`未找到真实会话样本（可设 DCM_SESSION_SAMPLE=${sample}）`);
    return;
  }
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(sample);
  const stats = await repackSessionLogZstd(source);
  if (stats.reason === 'no-zstd') {
    t.skip('本机 node 没有 zstd 能力');
    return;
  }
  assert.equal(stats.reason, undefined, `真样本应当能重打包，实际降级: ${stats.reason ?? '-'}`);
  assert.ok(Buffer.from(stats.data).readUInt32LE(0) === ZSTD_MAGIC);
  assert.ok(firstFrameOf(stats.data).equals(firstFrameOf(source)));
  assert.equal(plaintextOf(stats.data).equals(plaintextOf(source)), true);
  assert.ok(stats.bytesAfter < stats.bytesBefore, `真样本应变小（${stats.bytesBefore} → ${stats.bytesAfter}）`);

  // D9：前 1 MiB 窗口里必须还有完整数据帧，且标题（DSH 只读前缀）读得回来
  const windowFrames = scanZstdFrames(Buffer.from(stats.data)).frames.slice(1).filter((frame) => frame.end <= SESSION_TITLE_WINDOW_BYTES);
  assert.ok(windowFrames.length >= 1, '前 1 MiB 窗口内至少要有一条完整数据帧，否则 DSH 读不到任何事件');
  const parts = sample.replace(/\\/g, '/').split('/');
  const unit = parts.slice(-3, -1).join('/');
  const root = parts.slice(0, -3).join('/');
  const sourceTitle = await readSessionTitleFromLog(root, unit);
  assert.notEqual(sourceTitle, null, `真样本应当带标题（${unit}），否则这条链路无从比较`);
  const titleRoot = await mkdtemp(join(tmpdir(), 'dcm-sample-title-'));
  try {
    const dir = join(titleRoot, '--p--', 'unit');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), Buffer.from(stats.data));
    clearSessionTitleCache();
    assert.equal(await readSessionTitleFromLog(titleRoot, '--p--/unit'), sourceTitle, '重打包后标题必须仍读得回来');
  } finally {
    clearSessionTitleCache();
    await rm(titleRoot, { recursive: true, force: true });
  }
});

test('重打包（S2 D9②）：首块装不下就把尾部帧退回重编 —— 标题仍可读、覆盖量不缩水、体积仍变小', async (t) => {
  const title = '减半后仍可读';
  const source = tokenLog({
    frames: [
      { lines: 22000, tokenChars: 64 },
      { lines: 12000, tokenChars: 64 },
      ...Array.from({ length: 5000 }, () => ({ lines: 45, tokenChars: 8 })),
    ],
    seed: 2026,
    title,
  });

  const stats = await repackSessionLogZstd(source);
  if (stats.reason === 'no-zstd') {
    t.skip('本机 node 没有 zstd 能力');
    return;
  }
  assert.equal(stats.reason, undefined, `这份日志应当能重打包（D9② 会丢帧重编），实际降级: ${stats.reason ?? '-'}`);
  assert.ok(
    stats.headerFrameBytes + stats.firstBlockEncodedBytes <= TITLE_WINDOW_LIMIT_BYTES,
    `首帧 + 首块必须装进窗口（${stats.headerFrameBytes} + ${stats.firstBlockEncodedBytes} > ${TITLE_WINDOW_LIMIT_BYTES}）`,
  );

  // 减半发生的结构性证据：首块只剩原始的第一条数据帧（不减半时它还会多装第 2 帧）
  const sourceFrames = scanZstdFrames(Buffer.from(source)).frames;
  const headerRange = sourceFrames[0];
  const firstDataRange = sourceFrames[1];
  assert.ok(headerRange !== undefined && firstDataRange !== undefined);
  const sourceBuffer = Buffer.from(source);
  const headerPlain = decodeZstdFrame(sourceBuffer.subarray(headerRange.start, headerRange.end)).length;
  const firstDataPlain = decodeZstdFrame(sourceBuffer.subarray(firstDataRange.start, firstDataRange.end)).length;
  assert.equal(
    windowPlaintext(stats.data),
    headerPlain + firstDataPlain,
    '首块只应留下第一条数据帧（D9② 把其余帧按原序退回重编）',
  );
  assert.ok(windowPlaintext(stats.data) >= windowPlaintext(source), '覆盖量不得缩水（D9⑤d）');
  assert.equal(plaintextOf(stats.data).equals(plaintextOf(source)), true, '事件一条不丢');
  assert.ok(stats.bytesAfter < stats.bytesBefore, `重打包后仍应变小（${stats.bytesBefore} → ${stats.bytesAfter}）`);

  const root = await mkdtemp(join(tmpdir(), 'dcm-halve-title-'));
  try {
    const dir = join(root, '--p--', 'unit');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'session.v4.jsonl.zstd'), Buffer.from(stats.data));
    clearSessionTitleCache();
    assert.equal(await readSessionTitleFromLog(root, '--p--/unit'), title, '丢帧重编后标题必须仍读得回来');
  } finally {
    clearSessionTitleCache();
    await rm(root, { recursive: true, force: true });
  }
});

test('重打包（S2 D9⑤d）：丢帧重编后覆盖量会缩水 ⇒ 整文件降级 title-window，绝不牺牲标题可读', async (t) => {
  const frames = Array.from({ length: 24 }, () => ({ lines: 4500, tokenChars: 64 }));
  const source = tokenLog({ frames, seed: 404 });
  const stats = await repackSessionLogZstd(source);
  if (stats.reason === 'no-zstd') {
    t.skip('本机 node 没有 zstd 能力');
    return;
  }

  // 结构性前提：前 4 帧编码后装得进窗口（③④ 两路都不会降级），而源前缀覆盖量又大于这 4 帧明文 ⇒ 降级只能来自 ⑤d
  const sourceBuffer = Buffer.from(source);
  const ranges = scanZstdFrames(sourceBuffer).frames.slice(1, 5);
  const firstFourEncoded = ranges.reduce((sum, range) => sum + (range.end - range.start), 0);
  const firstFourPlain = ranges.reduce((sum, range) => sum + decodeZstdFrame(sourceBuffer.subarray(range.start, range.end)).length, 0);
  assert.ok(firstFourEncoded <= TITLE_WINDOW_LIMIT_BYTES, `前提：前 4 帧编码后应装得进窗口（${firstFourEncoded} > ${TITLE_WINDOW_LIMIT_BYTES}）`);
  assert.ok(windowPlaintext(source) > firstFourPlain, `前提：源前缀覆盖量（${windowPlaintext(source)}）应大于前 4 帧明文（${firstFourPlain}）`);

  assert.equal(stats.reason, 'title-window', `覆盖量缩水只能整文件降级，实际: ${stats.reason ?? '（成功重打包）'}`);
  assert.equal(Buffer.compare(Buffer.from(stats.data), sourceBuffer), 0, '降级必须原样搬运（不截断、不丢事件）');
  assert.equal(plaintextOf(stats.data).equals(plaintextOf(source)), true);
});

test('重打包（S2）：比对预算外的单元保持 Conflict 且不带 sessionVerdict（不抬预算、不猜一致）', async () => {
  const ctx = makeContext('win32', HOME);
  const units = Array.from({ length: 201 }, (_, index) => '--p--/sess-' + String(index).padStart(3, '0'));
  for (const [index, unit] of units.entries()) {
    await ctx.fs.writeFile(`sessions/${unit}/session.v4.jsonl.zstd`, multiFrameLog({ frames: 1, linesPerFrame: 1, seed: index + 1 }));
  }

  const section = await adapter.export(ctx, { includeSecrets: false });
  // 比对读的是「本机」：用一份**空** home 才能保证这些单元在本机不存在（verdict=new）。
  // 拿同一个 ctx 当本机会让每个单元都命中自己 ⇒ 全判 identical，测不到「未比对」这条边界。
  const localHome = makeContext('win32', `${HOME}-target`);
  const compare = await adapter.compareSessions(localHome, section.data);
  assert.ok(compare !== null);
  assert.equal(compare.rows.length, 200, '比对预算 = 200 个单元');
  assert.equal(compare.skipped, 1);
  const excluded = units[units.length - 1] ?? '';
  const included = units[0] ?? '';
  assert.equal(compare.rows.some((row) => row.unitId === excluded), false, `${excluded} 超预算，不该有比对行`);

  const itemOf = (unit: string): PlanItem => ({
    id: 'sessions:' + unit,
    unitId: unit,
    kind: 'Conflict',
    adapter: 'sessions',
    description: 'conflict',
    severity: 'warning',
    conflict: { itemId: 'sessions:' + unit, resolution: 'review' },
    target: { adapter: 'sessions', ref: unit + '/session.v4.jsonl.zstd' },
  });
  const items = [itemOf(excluded), itemOf(included)];
  const flips = markSessionVerdicts(items, compare.rows, zhMsg);
  assert.equal(flips, 0, 'verdict=new 不是 identical，一处都不该改判');
  assert.equal(items[0]?.kind, 'Conflict');
  assert.equal(items[0]?.sessionVerdict, undefined, '未比对的单元绝不能带结论');
  assert.deepEqual(items[0]?.target, { adapter: 'sessions', ref: excluded + '/session.v4.jsonl.zstd' }, '未比对 ⇒ 目标保持原样（仍会被写入）');
  assert.equal(items[1]?.kind, 'Conflict');
  assert.equal(items[1]?.sessionVerdict?.verdict, 'new');
});

test('重打包（S2 复核门）：缺少可信 catalog ⇒ 如实记 unavailable，绝不宣称通过', async (t) => {
  const source = multiFrameLog({ frames: 8, linesPerFrame: 120, seed: 71 });
  const stats = await repackSessionLogZstd(source);
  if (stats.reason === 'no-zstd') {
    t.skip('本机 node 没有 zstd 能力');
    return;
  }
  assert.equal(stats.reason, undefined);

  const verdict = await verifySessionLogBytes(stats.data, { catalog: null });
  assert.equal(verdict.verified, false);
  assert.equal(verdict.reason, 'unavailable');
  t.diagnostic('session-verify: unavailable（本机无可信 catalog，报告记 NOT VERIFIED）');
});

test('重打包（S2 D7）：预览仍是原始字节上界，且不带重打包收益告警', async () => {
  const ctx = makeContext('win32', HOME);
  const rels = ['--p--/sess-a', '--p--/sess-b', '--p--/sess-c'];
  for (const [index, rel] of rels.entries()) {
    await ctx.fs.writeFile(`sessions/${rel}/session.v4.jsonl.zstd`, multiFrameLog({ frames: 10, linesPerFrame: 100, seed: 90 + index }));
  }
  const total = (section: { data: { files: { data: Uint8Array }[] } }): number => section.data.files.reduce((sum, file) => sum + file.data.length, 0);

  const preview = await adapter.preview(ctx, { includeSecrets: false });
  const raw = await adapter.export(ctx, { includeSecrets: false });
  const packed = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });

  assert.equal(preview.sizeBytes, total(raw), '预览 sizeBytes = 源盘字节合计（原始字节就是上界）');
  assert.ok(preview.sizeBytes >= total(packed), '重打包只会更小');
  assert.equal(
    preview.section.warnings.some((warning) => warning.includes('重打包')),
    false,
    `预览不得出现重打包收益/降级告警，实际: ${preview.section.warnings.join(' | ')}`,
  );
});

test('重打包（A11）：导出报告 —— 收益行走已本地化成品文案、counts 形状不变、包内日志 ≤ 源盘 0.60×', async () => {
  const ctx = makeContext('win32', HOME);
  // 2000 个小帧（每帧 5 行、8 位随机 token）= 真实日志的形状：逐帧压缩时帧头开销占大头，
  // 合并成 4 MiB 块才有收益（实测 0.316×）。200×45 行那种「大帧」实测只有 0.84×，测不到收益路径。
  const frames = Array.from({ length: 2000 }, () => ({ lines: 5, tokenChars: 8 }));
  const source = tokenLog({ frames, seed: 77 });
  const REL = 'proj-1/session-0001/session.v4.jsonl.zstd';
  await ctx.fs.writeFile(`sessions/${REL}`, source);

  const dir = await mkdtemp(join(tmpdir(), 'dcm-a11-'));
  const outPath = join(dir, 'out.zip');
  try {
    const exporter = new Exporter({
      ctx,
      adapters: createAdapters({ namespaces: [], includeSessions: true }),
      exporterVersion: 'test-a11',
      msg: zhMsg,
    });
    const { report, zipPath } = await exporter.export({
      includeSecrets: false,
      only: ['sessions'],
      compressSessions: true,
      outPath,
    });

    // 下面所有整数都从实测取值：源盘字节 + 包内真实载荷字节，不写死
    const zip = parseZip(new Uint8Array(await readFile(zipPath)));
    const entryName = `sessions/${REL}`;
    assert.equal(zip.has(entryName), true, `包内没有会话日志条目，实际: ${zip.names().join(', ')}`);
    const after = zip.readEntry(entryName).byteLength;
    const before = source.byteLength;
    const expected = zhMsg('export.sessionsRepacked', {
      files: '1',
      before: String(before),
      after: String(after),
      saved: String(before - after),
      keptNoGain: '0',
      keptDegraded: '0',
    });

    // ② 字典条目真的加进去了（未知键会回退成键名本身）
    assert.notEqual(expected, 'export.sessionsRepacked');
    // ③ 占位符全部插值（缺参会原样保留 `{name}`）
    assert.equal(/\{\w+\}/.test(expected), false, `文案残留占位符: ${expected}`);
    // ① 文案带的是同一组实测整数（不是格式化后的 MB，也不是写死值）
    assert.ok(
      expected.includes(String(before)) && expected.includes(String(after)),
      `文案没带实测字节数: ${expected}`,
    );
    // ④ 报告里逐字出现这条成品文案（warnings 是已本地化 string[]，没有 key 通道）
    assert.ok(
      report.warnings.some((warning) => warning === expected),
      `报告缺少重打包收益行，实际: ${report.warnings.join(' | ')}`,
    );
    // ⑤ 收益只走 warnings：counts 形状仍是 { files }
    const session = report.included.find((entry) => entry.section === 'sessions');
    assert.ok(session !== undefined, '报告里没有 sessions 分区');
    assert.deepEqual(Object.keys(session.counts), ['files']);
    // 体积：包内该会话条目 ≤ 源文件 0.60×，sizeBytes 取自实际 ZIP
    assert.ok(after <= Math.floor(before * 0.6), `包内 ${after} B 超过源 ${before} B 的 0.60×`);
    assert.equal(report.file.sizeBytes, (await stat(outPath)).size, 'sizeBytes 必须取自实际 ZIP');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('重打包（AUD-4）：收益行的两个保留计数同时非零时逐字正确（keptNoGain=2 / keptDegraded=1）', async () => {
  const ctx = makeContext('win32', HOME);
  // ① 可压缩日志 → 真的重打包（repacked = 1）
  const relGood = '--p--/sess-good/session.v4.jsonl.zstd';
  const good = multiFrameLog({ frames: 24, linesPerFrame: 160, seed: 21 });
  await ctx.fs.writeFile('sessions/' + relGood, good);
  // ② 单帧约 2.6 MB 高熵明文 → 首块自身就装不进标题窗口、又无帧可回退
  //    ⇒ title-window（D9③「首块只剩 1 帧仍超」，不是减半路径；keptDegraded = 1）
  const relDegraded = '--p--/sess-degraded/session.v4.jsonl.zstd';
  const degraded = tokenLog({ frames: [{ lines: 45_000, tokenChars: 64 }], seed: 31 });
  await ctx.fs.writeFile('sessions/' + relDegraded, degraded);
  // ③④ 两份只有首帧的日志 → header-only（keptNoGain = **2**：与 keptDegraded 取值不同，
  //    两个计数互换时整条文案必然不等，这正是要钉的「分类归属」）
  const headerLine = (id: string) =>
    Buffer.from(JSON.stringify({ type: 'session', version: 4, id, cwd: 'C:\\Users\\alice\\proj' }) + '\n', 'utf8');
  const relHeaderOnly = '--p--/sess-header-only/session.v4.jsonl.zstd';
  const headerOnly = encodeZstdFrame(headerLine('session-41'));
  await ctx.fs.writeFile('sessions/' + relHeaderOnly, headerOnly);
  const relHeaderOnly2 = '--p--/sess-header-only-2/session.v4.jsonl.zstd';
  const headerOnly2 = encodeZstdFrame(headerLine('session-42'));
  await ctx.fs.writeFile('sessions/' + relHeaderOnly2, headerOnly2);

  const repackedGood = await repackSessionLogZstd(good);
  assert.equal(repackedGood.reason, undefined, '第一份必须真的被重打包，否则这条用例失去意义');
  assert.equal((await repackSessionLogZstd(degraded)).reason, 'title-window', '第二份应判 title-window');
  assert.equal((await repackSessionLogZstd(headerOnly)).reason, 'header-only', '第三份应判 header-only');
  assert.equal((await repackSessionLogZstd(headerOnly2)).reason, 'header-only', '第四份应判 header-only');

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const before = repackedGood.bytesBefore;
  const after = repackedGood.bytesAfter;
  const expected = zhMsg('export.sessionsRepacked', {
    files: 1,
    before,
    after,
    saved: before - after,
    keptNoGain: 2,
    keptDegraded: 1,
  });
  // 逐字比整条成品文案（不比对半截子串）：占位符名拼错、单位词丢失都会红；
  // 两个计数取值不同（2 / 1），互换后整句必然不等 —— 分类写反同样会红
  assert.ok(
    section.warnings.some((warning) => warning === expected),
    `收益行必须逐字相等，期望: ${expected}；实际: ${section.warnings.join(' | ')}`,
  );
  assert.ok(expected.includes('2 份压不动'), `压不动计数应为 2: ${expected}`);
  assert.ok(expected.includes('1 份降级原样保留'), `降级计数应为 1: ${expected}`);
});

test('重打包（ADV-6）：降级原因与文件名进导出报告 —— 每 reason 一条、收益行在前', async () => {
  const ctx = makeContext('win32', HOME);
  // ① 能压的 → 真的重打包（收益行必须有数）
  const relGood = '--p--/sess-adv6-good/session.v4.jsonl.zstd';
  const good = multiFrameLog({ frames: 24, linesPerFrame: 160, seed: 51 });
  await ctx.fs.writeFile('sessions/' + relGood, good);
  // ②③ 两份单帧高熵日志 → 同一 reason（title-window）×2，用来钉「按 count 降序」
  const relTw1 = '--p--/sess-adv6-tw1/session.v4.jsonl.zstd';
  const relTw2 = '--p--/sess-adv6-tw2/session.v4.jsonl.zstd';
  const tw1 = tokenLog({ frames: [{ lines: 45_000, tokenChars: 64 }], seed: 52 });
  const tw2 = tokenLog({ frames: [{ lines: 45_000, tokenChars: 64 }], seed: 53 });
  await ctx.fs.writeFile('sessions/' + relTw1, tw1);
  await ctx.fs.writeFile('sessions/' + relTw2, tw2);
  // ④ 非 zstd → not-zstd（第二种 reason，count 只有 1，必须排在 title-window 之后）
  const relNotZstd = '--p--/sess-adv6-plain/session.v4.jsonl.zstd';
  const notZstd = bytes('{"type":"session","version":4,"id":"session-adv6-plain"}\n');
  await ctx.fs.writeFile('sessions/' + relNotZstd, notZstd);
  // ⑤ 只有首帧 → header-only，属「压不动」而非降级：不得产生降级明细（否则报告会把压不动说成降级）
  const relHeaderOnly = '--p--/sess-adv6-header-only/session.v4.jsonl.zstd';
  const headerOnly = encodeZstdFrame(Buffer.from(
    JSON.stringify({ type: 'session', version: 4, id: 'session-adv6', cwd: 'C:\\Users\\alice\\proj' }) + '\n',
    'utf8',
  ));
  await ctx.fs.writeFile('sessions/' + relHeaderOnly, headerOnly);

  // 先钉住每份的 reason（否则后面的报告断言失去意义）
  assert.equal((await repackSessionLogZstd(good)).reason, undefined, '第一份必须真的被重打包');
  assert.equal((await repackSessionLogZstd(tw1)).reason, 'title-window');
  assert.equal((await repackSessionLogZstd(tw2)).reason, 'title-window');
  assert.equal((await repackSessionLogZstd(notZstd)).reason, 'not-zstd');
  assert.equal((await repackSessionLogZstd(headerOnly)).reason, 'header-only');

  const section = await adapter.export(ctx, { includeSecrets: false, compressSessions: true });
  const warnings = section.warnings;
  // ① 收益行仍是首条，且带真实数字（结论先给）
  assert.match(warnings[0] ?? '', /^已重打包 1 个会话日志：\d+ 字节 → \d+ 字节/, `首条应为收益行，实际: ${warnings[0]}`);
  // ② 每个 reason 一条，且点名到该 reason 的第一份文件（相对路径 posix 形式）
  assert.ok(
    warnings.some((warning) => warning.includes('title-window') && warning.includes(relTw1)),
    `title-window 明细必须同时含 reason 与相对路径，实际: ${warnings.join(' | ')}`,
  );
  assert.ok(
    warnings.some((warning) => warning.includes('not-zstd') && warning.includes(relNotZstd)),
    `not-zstd 明细必须同时含 reason 与相对路径，实际: ${warnings.join(' | ')}`,
  );
  // ③ 两个不同 reason 按 count 降序：title-window(2) 在 not-zstd(1) 之前
  const titleWindowAt = warnings.findIndex((warning) => warning.includes('title-window'));
  const notZstdAt = warnings.findIndex((warning) => warning.includes('not-zstd'));
  assert.ok(titleWindowAt >= 0 && notZstdAt >= 0, '两个降级 reason 都必须出现');
  assert.ok(titleWindowAt < notZstdAt, `条数多的必须在前：title-window@${titleWindowAt} vs not-zstd@${notZstdAt}`);
  // ④「压不动」不产生降级明细（no-gain / header-only 都不该出现在明细里）
  assert.ok(!warnings.some((warning) => warning.includes('header-only')), 'header-only 属压不动，不该有降级明细');
  assert.ok(!warnings.some((warning) => warning.includes('no-gain')), 'no-gain 属压不动，不该有降级明细');
  // 逐字比成品文案（参数一律原始值：count 是 number）
  const expectedTitleWindow = zhMsg('export.sessionsRepackDegraded', {
    count: 2,
    reason: 'title-window',
    path: relTw1,
  });
  assert.ok(
    warnings.some((warning) => warning === expectedTitleWindow),
    `降级明细必须逐字相等，期望: ${expectedTitleWindow}；实际: ${warnings.join(' | ')}`,
  );
});

test('读失败（ADV-1 A-5）：会话日志读不出（EACCES）⇒ 计划项 Error，执行期零写入', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dcm-adv1-import-'));
  try {
    const rel = '--proj--/session-adv1/session.v4.jsonl.zstd';
    const packedLog = tokenLog({ frames: [{ lines: 200, tokenChars: 8 }, { lines: 200, tokenChars: 8 }], seed: 77 });
    const source = makeContext('win32', 'C:\\Users\\fixture-adv1-src');
    await source.fs.writeFile(`sessions/${rel}`, packedLog);
    const zipPath = join(dir, 'pkg.zip');
    await new Exporter({
      ctx: source,
      adapters: createAdapters({ namespaces: [], includeSessions: true }),
      exporterVersion: 'test-adv1',
    }).export({ includeSecrets: false, only: ['sessions'], outPath: zipPath });

    const target = makeContext('win32', 'C:\\Users\\fixture-adv1-dst');
    const localLog = tokenLog({ frames: [{ lines: 50, tokenChars: 8 }], seed: 78 });
    await target.fs.writeFile(`sessions/${rel}`, localLog);
    const realRead = target.fs.readFile.bind(target.fs);
    target.fs.readFile = async (p: string) => {
      // win32 下 path.join 给的是反斜杠，比较前统一成 posix（只让这一份日志读不出）。
      if (p.replace(/[\\]/gu, '/').endsWith(rel)) throw Object.assign(new Error('EACCES: simulated'), { code: 'EACCES' });
      return await realRead(p);
    };

    const importer = new Importer({
      ctx: target,
      adapters: createAdapters({ namespaces: [], includeSessions: true }),
      snapshotStore: new MemSnapshotStore(),
    });
    const plan = await importer.createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] });
    const item = plan.items.find((i) => i.adapter === 'sessions');
    assert.ok(item !== undefined, '包里应有会话项');
    assert.equal(item.kind, 'Error');
    assert.equal(item.target, undefined);

    const result = await importer.executeImportPlan(zipPath, plan, { confirm: true });
    const attempted = result.executed.find((e) => e.itemId === item.id);
    // 读不出的项在结果里必须**可见**（failed），绝不静默当 Create 写进去
    assert.equal(attempted?.status, 'failed', 'Error 项不得被当作可执行项');
    assert.deepEqual(await realRead(`sessions/${rel}`), localLog, '本机日志必须逐字节不变');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/* ---------------- T4：比对输出冻结 fixture（改前录制、改后逐字比对） ---------------- */

/**
 * T4 的硬约束是**比对输出零漂移**（计划 §T4 细则 3 / R-3），所以先把改前实现的输出录成
 * fixture，改完再逐字 `deepEqual` 回来。
 *
 * 录法（只在改实现**之前**跑一次）：
 *   `DCM_RECORD_FIXTURE=1 node --test src/adapters/sessions/sessions.test.ts`
 *   ⇒ 每个场景写一份 `tests/fixtures/session-compare/<场景>.json`（相对仓库根，`node --test` 的 cwd）。
 * 之后不设这个变量，同一个入口就变成断言：观测值与 fixture 深度相等，任何字段漂移都会失败。
 *
 * 为什么 fixture 里没有绝对路径：`compareSessions` 的输出只有分区内相对键（`unitId` / 附件
 * id 列表 / 计数），本机目录与旁路文件路径都只影响判定、不进结果 —— 这正是它可以跨机冻结的前提。
 */
const COMPARE_FIXTURE_DIR = 'tests/fixtures/session-compare';

interface CompareScenario {
  name: string;
  /** 包内日志（`relativePath` 相对 sessions 分区根） */
  pack: { rel: string; data: Uint8Array }[];
  /** 本机日志（相对 `sessions/` 的完整路径） */
  local?: { rel: string; data: Uint8Array }[];
  /** true ⇒ 包内日志另落一份真实临时文件并作为旁路条目传入（走「两侧都是文件流」分支） */
  sidecar?: boolean;
}

function cmpLine(type: string, seq: number, data: Record<string, unknown> = {}): string {
  return JSON.stringify({ type, seq, data });
}

const TURN = (seq: number, text = 'same'): string => cmpLine('turn/step', seq, { text });
const BOOKKEEPING = (seq: number): string => JSON.stringify({ type: 'session-log-frame', seq });

/** 多帧 zstd 日志：解码侧在帧间补 `\n`，所以除末帧外不再补（与真实 DSH 日志同形）。 */
function framedLog(lines: string[], frames = 1): Uint8Array {
  const per = Math.max(1, Math.ceil(lines.length / Math.max(1, frames)));
  const parts: Buffer[] = [];
  for (let index = 0; index < lines.length; index += per) {
    const chunk = lines.slice(index, index + per);
    const isLast = index + per >= lines.length;
    const text = isLast ? chunk.join('\n') + '\n' : chunk.join('\n');
    parts.push(Buffer.from(encodeZstdFrame(Buffer.from(text, 'utf8'))));
  }
  return Buffer.concat(parts);
}

/** 有 zstd 魔数却解不开的字节（本机/包内「读不出」的真实形状）。 */
const BROKEN_ZSTD = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3, 4, 5]);

const ATTACHMENT_ID = 'sha256:' + 'a'.repeat(64);

function attachmentLine(seq: number, id: string, name?: string): string {
  return JSON.stringify({
    type: 'message',
    seq,
    data: { image: { attachmentId: id, mediaType: 'image/png', bytes: 10, ...(name === undefined ? {} : { name }) } },
  });
}

const COMPARE_SCENARIOS: CompareScenario[] = [
  {
    // 逐条一致（两份日志帧数不同：帧切法不得影响结论）
    name: 'identical-multiframe',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4)], 2) }],
    local: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4)], 3) }],
  },
  {
    // 本机是包的前缀 ⇒ packAhead（导入后多 2 条）
    name: 'pack-ahead',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4), TURN(5)]) }],
    local: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3)]) }],
  },
  {
    // 包是本机的前缀 ⇒ localAhead（导入会覆盖掉本机多出的 2 条，必须报数）
    name: 'local-ahead',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) }],
    local: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4)]) }],
  },
  {
    // 前缀之后两边都有内容 ⇒ diverged + 分叉点
    name: 'diverged',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), cmpLine('turn/pack', 4)]) }],
    local: [{
      rel: '--p--/s1/session.jsonl.zstd',
      data: framedLog([TURN(1), TURN(2), TURN(3), cmpLine('turn/local', 4)]),
    }],
  },
  {
    // 只差 bookkeeping 事件 ⇒ 仍判 identical（且两侧都要 drain 到底）
    name: 'bookkeeping-tail-identical',
    pack: [{
      rel: '--p--/s1/session.jsonl.zstd',
      data: framedLog([TURN(1), TURN(2), TURN(3), BOOKKEEPING(7), BOOKKEEPING(8)]),
    }],
    local: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3)]) }],
  },
  {
    // 本机没有同名会话目录 ⇒ new（不是 identical，也不是 unreadable）
    name: 'new-no-local',
    pack: [{ rel: '--p--/s2/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) }],
  },
  {
    // 本机日志有 zstd 魔数却解不开 ⇒ unreadable
    name: 'unreadable-local-corrupt',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) }],
    local: [{ rel: '--p--/s1/session.jsonl.zstd', data: BROKEN_ZSTD }],
  },
  {
    // 本机目录在、只有 session.lock ⇒ unreadable（不是 new）
    name: 'unreadable-empty-dir',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) }],
    local: [{ rel: '--p--/s1/session.lock', data: new Uint8Array([1]) }],
  },
  {
    // 包内日志解不开 ⇒ 该单元不比对（skipped=1），绝不猜成 new
    name: 'pack-undecodable-skipped',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: BROKEN_ZSTD }],
    local: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1)]) }],
  },
  {
    // 份数相同、名字不同（代际命名差异）⇒ 排序后一一对应，内容照比
    name: 'zip-name-mismatch',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3)]) }],
    local: [{ rel: '--p--/s1/session.v3.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3)]) }],
  },
  {
    // 份数对不上（本机多一份代际日志）⇒ unreadable，不许只比同名那份
    name: 'count-mismatch-unreadable',
    pack: [{ rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) }],
    local: [
      { rel: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) },
      { rel: '--p--/s1/session.v3.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3)]) },
    ],
  },
  {
    // 附件引用：identity 相同、包内引用的对象在本机缺失 ⇒ 计入 referenced 与 missing
    name: 'attachments-referenced',
    pack: [{
      rel: '--p--/s3/session.jsonl.zstd',
      data: framedLog([TURN(1), attachmentLine(2, ATTACHMENT_ID, 'P-01-after.png')]),
    }],
    local: [{ rel: '--p--/s3/session.jsonl.zstd', data: framedLog([TURN(1), attachmentLine(2, ATTACHMENT_ID, 'P-01-after.png')]) }],
  },
  {
    // 多单元 + 一个单元两份日志：行序按 unit 排序、每单元内按文件名排序
    name: 'multi-unit-multi-log',
    pack: [
      { rel: '--z--/b1/session.jsonl.zstd', data: framedLog([TURN(1)]) },
      { rel: '--a--/a1/session.v3.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) },
      { rel: '--a--/a1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3)]) },
    ],
    local: [
      { rel: '--a--/a1/session.v3.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) },
      { rel: '--a--/a1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4)]) },
      { rel: '--z--/b1/session.jsonl.zstd', data: framedLog([TURN(1)]) },
    ],
  },
  {
    // 分区里没有会话日志（只有别的东西）⇒ 不产出比对结论（null）
    name: 'empty-section',
    pack: [{ rel: '--p--/s1/notes.txt', data: Buffer.from('x') }],
  },
  {
    // 旁路条目：包内日志落真实临时文件、本机日志也落真实盘 ⇒ 两侧都走文件流
    name: 'sidecar-file-streams',
    sidecar: true,
    pack: [{ rel: '--p--/s4/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4)], 2) }],
    local: [{ rel: '--p--/s4/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), TURN(3), TURN(4)]) }],
  },
  {
    // 包内**部分**日志解不开：配对基数必须按可解码子集重算（好日志先比完才发现坏日志，
    // 那条已算出的 diff 也不能带进结论）。这条钉的是「整单元退化到改前实现」那条兜底。
    name: 'pack-partially-undecodable',
    pack: [
      { rel: '--p--/s5/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) },
      { rel: '--p--/s5/session.v3.jsonl.zstd', data: BROKEN_ZSTD },
    ],
    local: [
      { rel: '--p--/s5/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) },
      { rel: '--p--/s5/session.v3.jsonl.zstd', data: framedLog([TURN(1), TURN(2)]) },
    ],
  },
  {
    // 预算：>200 个单元时后面的单元不比对，但附件引用统计**仍要覆盖全部可解码单元**
    // （缺口数不能因预算被截断而少报）。s200 / s201 各带一个独占 id，一旦漏扫就会少报。
    name: 'budget-units-skipped',
    pack: Array.from({ length: 202 }, (_, index) => ({
      rel: `--p--/s${String(index).padStart(3, '0')}/session.jsonl.zstd`,
      data: framedLog([TURN(1), attachmentLine(2, index < 200 ? ATTACHMENT_ID : 'sha256:' + (index === 200 ? 'b' : 'c').repeat(64))]),
    })),
  },
];

async function runCompareScenario(scenario: CompareScenario): Promise<unknown> {
  const home = scenario.sidecar === true ? await mkdtemp(join(tmpdir(), 'dcm-compare-')) : HOME;
  const ctx = makeContext('win32', home);
  try {
    for (const entry of scenario.local ?? []) {
      await ctx.fs.writeFile('sessions/' + entry.rel, entry.data);
      if (scenario.sidecar === true) {
        const abs = join(home, 'sessions', ...entry.rel.split('/'));
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, entry.data);
      }
    }
    const section = {
      version: 1 as const,
      files: scenario.pack.map((entry) => ({ relativePath: entry.rel, data: entry.data, contentHash: 'h' })),
    };
    let external: Map<string, { path: string; size: number }> | undefined;
    if (scenario.sidecar === true) {
      external = new Map();
      for (const [index, entry] of scenario.pack.entries()) {
        const abs = join(home, 'sidecar-' + String(index) + '.zstd');
        await writeFile(abs, entry.data);
        external.set(entry.rel, { path: abs, size: entry.data.byteLength });
      }
    }
    const summary = await adapter.compareSessions(ctx, section, external);
    // JSON 往返 = 断言口径（输出全是普通对象/数组/字符串/数字；Set 不在这条链上）
    return JSON.parse(JSON.stringify(summary)) as unknown;
  } finally {
    if (scenario.sidecar === true) await rm(home, { recursive: true, force: true });
  }
}

test('T4 fixture：compareSessions 输出与改前录制逐字一致', { skip: !zstdAvailable() }, async (t) => {
  for (const scenario of COMPARE_SCENARIOS) {
    await t.test(scenario.name, async () => {
      const observed = await runCompareScenario(scenario);
      const filePath = join(COMPARE_FIXTURE_DIR, scenario.name + '.json');
      if (process.env['DCM_RECORD_FIXTURE'] === '1') {
        await mkdir(COMPARE_FIXTURE_DIR, { recursive: true });
        await writeFile(filePath, JSON.stringify(observed, null, 2) + '\n', 'utf8');
        return;
      }
      let expected: unknown;
      try {
        expected = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
      } catch {
        assert.fail(`缺少 fixture ${filePath}：先用 DCM_RECORD_FIXTURE=1 在改前录制`);
      }
      assert.deepEqual(observed, expected, `${scenario.name} 的比对输出与改前不一致（T4 零漂移约束）`);
    });
  }
});

/* ---------------- T4：共享扫描摘要（生产者一侧） ---------------- */

test('T4：比对阶段把规范行摘要写进 ImportContext.sharedLogScan', { skip: !zstdAvailable() }, async () => {
  const ctx = makeContext('win32', HOME);
  const section = {
    version: 1 as const,
    files: [{
      relativePath: '--p--/s1/session.jsonl.zstd',
      data: framedLog([TURN(1), attachmentLine(2, ATTACHMENT_ID)]),
      contentHash: 'h',
    }],
  };
  const importCtx = makeImportContext(ctx, new Map([['sessions', section]]));
  // 生产者只在比对阶段写摘要：analyzeImport 只登记空表（零 I/O，不扫任何日志）
  await adapter.analyzeImport(section, importCtx);
  assert.equal(importCtx.sharedLogScan?.size, 0, 'analyzeImport 不得顺手扫日志（它只负责登记共享表）');
  await adapter.compareSessions(ctx, section);
  const entry = importCtx.sharedLogScan?.get('--p--/s1/session.jsonl.zstd');
  assert.ok(entry !== undefined, '比对那一趟必须把摘要写进共享表（键 = 分区内相对路径）');
  assert.equal(entry.events, 2, '摘要里的事件条数 = 规范行条数（与 packEvents 同一个数）');
  assert.deepEqual([...entry.attachmentIds], [ATTACHMENT_ID], '摘要里只放附件 id，不放行文本');
});

test('T4：共享摘要与 packEvents / attachmentsMissing 同源（一趟解码两个消费者）', { skip: !zstdAvailable() }, async () => {
  const ctx = makeContext('win32', HOME);
  const section = {
    version: 1 as const,
    files: [
      { relativePath: '--p--/s1/session.jsonl.zstd', data: framedLog([TURN(1), TURN(2), attachmentLine(3, ATTACHMENT_ID)]), contentHash: 'h' },
      { relativePath: '--p--/s2/session.jsonl.zstd', data: framedLog([TURN(1)]), contentHash: 'h' },
    ],
  };
  const importCtx = makeImportContext(ctx, new Map([['sessions', section]]));
  await adapter.analyzeImport(section, importCtx);
  const summary = await adapter.compareSessions(ctx, section);
  const s1 = importCtx.sharedLogScan?.get('--p--/s1/session.jsonl.zstd');
  const s2 = importCtx.sharedLogScan?.get('--p--/s2/session.jsonl.zstd');
  assert.equal(s1?.events, 3);
  assert.equal(s2?.events, 1);
  const row = summary?.rows.find((entry) => entry.unitId === '--p--/s1');
  assert.equal(row?.packEvents, s1?.events, 'row 的事件数必须来自同一次扫描（不许各算一遍）');
  assert.deepEqual(summary?.attachmentsMissing, [ATTACHMENT_ID]);
});

/* ---------------- 阶段 B（审计 F1）：末帧撕裂不得静默搬进快照 ----------------
 *
 * 真机形态：导出瞬间会话仍在追加，最后一份日志的末帧只写了一半。读取侧对「末帧未完结」的
 * 语义是**静默截到最后一个完整帧**（src/core/session-stream.ts:237-239），于是残字节被原样
 * 打进快照并判成功；接收侧宿主的「自愈」再把残帧整帧丢掉 —— 那一帧里的事件两台机器都没了，
 * 而两侧报告都是成功。下面两条分别钉住导出侧（剔除/替换）与比对侧（判 unreadable）。
 */

/** 完整日志的一半末帧（模拟「正在追加」）：末帧只留下 zstd 头 + 若干字节。 */
function tornTail(full: Uint8Array, dropBytes = 40): Uint8Array {
  return full.subarray(0, full.length - dropBytes);
}

test('F1：导出时末帧撕裂且重读仍撕裂 → 该会话整单元剔除 + 告警给出重试次数与单元', { skip: !zstdAvailable() }, async () => {
  const ctx = makeContext('win32', HOME);
  const complete = framedLog([...events('turn', 3)], 2);
  const torn = tornTail(complete);
  // 先确认夹具真的是「撕裂尾」，否则后面的断言测不到东西
  const shape = readSessionLogShapeFromBytes(torn);
  assert.equal(shape.ok, false);
  assert.equal((shape as { reason?: string }).reason, 'torn-tail', '夹具必须真的是撕裂尾');

  await ctx.fs.writeFile('sessions/--p--/s1/session.jsonl.zstd', torn);
  await ctx.fs.writeFile('sessions/--p--/s2/session.jsonl.zstd', complete);

  const section = await adapter.export(ctx, { includeSecrets: false, sessions: {} });
  assert.deepEqual(relPaths(section), ['--p--/s2/session.jsonl.zstd'], '撕裂单元不得进入快照（宁缺不残）');
  assert.equal(section.counts.files, 1, 'counts.files 必须跟着实际带走的文件数走');
  const dropped = section.warnings.find((line) => line.includes('--p--/s1'));
  assert.ok(dropped !== undefined, '必须点名被剔除的会话，不许静默少一条');
  assert.ok(dropped!.includes('3'), '告警必须写出重试次数');
});

test('F1：导出瞬间撕裂但重读拿到完整字节 → 用新字节替换、按新字节重算 contentHash、并如实告警', { skip: !zstdAvailable() }, async () => {
  const ctx = makeContext('win32', HOME);
  const complete = framedLog([...events('turn', 3)], 2);
  const torn = tornTail(complete);
  await ctx.fs.writeFile('sessions/--p--/s1/session.jsonl.zstd', torn);

  // 第一次读（collect 里）给残字节，之后（重试）给完整字节：正是在飞写入收尾的真实形状
  const readFile = ctx.fs.readFile.bind(ctx.fs);
  let firstRead = true;
  (ctx.fs as { readFile: (rel: string) => Promise<Uint8Array> }).readFile = async (rel: string) => {
    if (rel.endsWith('s1/session.jsonl.zstd') && firstRead) {
      firstRead = false;
      return torn;
    }
    return await readFile(rel);
  };
  await ctx.fs.writeFile('sessions/--p--/s1/session.jsonl.zstd', complete);

  const section = await adapter.export(ctx, { includeSecrets: false, sessions: {} });
  const file = section.data.files.find((entry) => entry.relativePath === '--p--/s1/session.jsonl.zstd');
  assert.ok(file !== undefined, '重读收到完整字节 → 会话必须留在快照里');
  assert.deepEqual(Buffer.from(file!.data), Buffer.from(complete), '搬走的必须是完整字节，不许留残帧');
  assert.equal(file!.contentHash, sha256Hex(complete), 'contentHash 必须按新字节重算（它是导入侧幂等判据）');
  assert.ok(section.warnings.some((line) => line.includes('内容无损')), '替换过就必须说一句，不许悄悄改字节');
});

test('F1：包内日志末帧撕裂 → 比对判 unreadable，绝不报 identical / packAhead 这种假一致', { skip: !zstdAvailable() }, async () => {
  const ctx = makeContext('win32', HOME);
  dirAware(ctx);
  const lines = events('turn', 3);
  await writeLocal(ctx, '--p--', 'sess-1', 'session.jsonl.zstd', lines);
  const complete = framedLog(lines, 2);
  const tornSection = {
    version: 1 as const,
    files: [{ relativePath: '--p--/sess-1/session.jsonl.zstd', data: tornTail(complete), contentHash: 'h' }],
  };
  const tornSummary = await adapter.compareSessions(ctx, tornSection);
  const tornRow = tornSummary?.rows.find((row) => row.unitId === '--p--/sess-1');
  assert.equal(tornRow?.verdict, 'unreadable', '撕裂包不能给出可比对结论');

  // 对照：同样的本机字节、包内换成完整字节 → 正常判 identical（证明上一条不是恒 unreadable）
  const okSection = {
    version: 1 as const,
    files: [{ relativePath: '--p--/sess-1/session.jsonl.zstd', data: complete, contentHash: 'h' }],
  };
  const okSummary = await adapter.compareSessions(ctx, okSection);
  assert.equal(okSummary?.rows.find((row) => row.unitId === '--p--/sess-1')?.verdict, 'identical');
});

/* ---------------- 阶段 B（审计 F5）：索引刷新失败不再静默 ---------------- */

test('F5：归位 + 改写都成功但索引刷新失败 → 必须出一条 warning（字节已正确落盘，不许假装全好，也不许整笔回滚）', async () => {
  const dst = makeContext('win32', 'C:\\Users\\bob');
  const calls = ctxWithLayout(dst, { cwd: 'D:\\Ghost\\proj' });
  let reindexed = 0;
  (dst.sessions as Record<string, unknown>).reindexSessionHeader = async (): Promise<void> => {
    reindexed += 1;
    throw new Error('index is locked');
  };
  const ctx = makeImportContext(dst, new Map([['sessions', layoutSection('D:\\Ghost\\proj', projectKeyOf('D:\\Ghost\\proj'))]]));
  ctx.pathMappings = [{ oldPrefix: 'D:\\Ghost', newPrefix: 'C:\\Users\\bob\\work', appliesTo: [] }];
  const results = await adapter.finalizeApply(ctx);

  assert.equal(reindexed, 1, '索引刷新必须真的被调用过');
  assert.deepEqual(calls.rewrites, [['--D-Ghost-proj--/session-a', 'C:\\Users\\bob\\work\\proj']], '首帧照常改写');
  const failed = results.filter((r) => r.ok === false);
  assert.equal(failed.length, 1, '恰好一条失败结果，不许吞掉');
  assert.equal(failed[0]?.warning, true, '是 warning 不是硬失败（硬失败会触发整笔导入回滚）');
  assert.match(failed[0]?.message ?? '', /索引刷新失败/u);
  assert.match(failed[0]?.message ?? '', /index is locked/u, '把真实原因带给用户');
  assert.equal(results.some((r) => r.ok === true && /首帧 cwd 已按路径映射改写/u.test(r.message ?? '')), true, '字节层面的成功仍照报');
});

/* ---------------- T5-B：摘要扫描（只数行）必须与规范行扫描逐项等价 ----------------
 *
 * `scanSummaryOnly` 是 compareSessions 里「不需要行内容」那条链（超预算 / `new` / 读不出的
 * 日志）的替代实现：解码、切行、喂给附件扫描的原始片段都相同，唯一差别是不产规范行。
 * 于是它必须与改前的 `scanLog(bytes)`（规范化后数行）在**事件条数**与**附件 id 集合**上
 * 逐项相同 —— 口径一旦漂移，比对结论与「附件缺口」都会跟着错。下面用固定边界 + 随机对照钉住。
 */

/** 固定种子 PRNG（mulberry32）：随机对照必须可复现，失败能原样重放。 */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 把明文打成单帧 zstd（测试里所有「日志字节」都由它或 framedLog 生成）。 */
function zstdText(text: string, frames = 1): Uint8Array {
  const bytes = Buffer.from(text, 'utf8');
  const count = Math.max(1, Math.min(frames, Math.max(1, bytes.length)));
  const parts: Buffer[] = [];
  let cursor = 0;
  for (let index = 1; index < count; index += 1) {
    const cut = cursor + Math.floor((bytes.length - cursor) / (count - index + 1));
    parts.push(bytes.subarray(cursor, cut));
    cursor = cut;
  }
  parts.push(bytes.subarray(cursor));
  return Buffer.concat(parts.map((part) => Buffer.from(encodeZstdFrame(part))));
}

const OTHER_ATTACHMENT_ID = 'sha256:' + 'b'.repeat(64);

const SUMMARY_EQUIVALENCE_FIXED: { name: string; data: Uint8Array }[] = [
  { name: '普通多行 + 末行有换行', data: zstdText(events('turn', 4).join('\n') + '\n') },
  { name: '末行无换行', data: zstdText(events('turn', 3).join('\n')) },
  { name: '多帧：帧切在行内', data: zstdText(events('turn', 9).join('\n') + '\n', 3) },
  { name: 'CRLF 行尾（含空行）', data: zstdText('a\r\nb\r\n\r\nc\r\n') },
  { name: '只有空白的行（ASCII）', data: zstdText(' \n\t\n\r\n   \n\u000b\u000c\n') },
  { name: '只有空白的行（NBSP / 全角空格）', data: zstdText('\u00a0\n\u3000\n\u00a0 x\n') },
  { name: '空文本单帧', data: zstdText('') },
  { name: '跨帧切断多字节字符', data: (() => {
    const bytes = Buffer.from('前🧪后\n二🧪行\n', 'utf8');
    const emojiAt = bytes.indexOf(0xf0);
    return Buffer.concat([
      Buffer.from(encodeZstdFrame(bytes.subarray(0, emojiAt + 2))),
      Buffer.from(encodeZstdFrame(bytes.subarray(emojiAt + 2))),
    ]);
  })() },
  { name: '带附件引用（含重复 id）', data: zstdText([
    attachmentLine(1, ATTACHMENT_ID),
    attachmentLine(2, OTHER_ATTACHMENT_ID),
    attachmentLine(3, ATTACHMENT_ID),
    `前后都有 ${OTHER_ATTACHMENT_ID} 的行`,
  ].join('\n') + '\n') },
];

const RANDOM_LINE_POOL: readonly string[] = [
  JSON.stringify({ type: 'turn/start', seq: 1, data: { cwd: 'D:\\proj' } }),
  JSON.stringify({ type: 'turn/end', seq: 2 }),
  '中文事件行：继续往下',
  '带 emoji 的一行 🧪🔬',
  `{"type":"tool/call","data":{"attachmentId":"${ATTACHMENT_ID}"}}`,
  `{"type":"tool/result","data":{"attachmentId":"${OTHER_ATTACHMENT_ID}"}}`,
  `before ${ATTACHMENT_ID} after`,
  '',
  ' ',
  '\t',
  '\r',
  '\u00a0',
  '\u3000',
  '   \t  ',
];

/** 随机日志：行内容、行数、行尾（LF/CRLF）、末行有无换行、帧数与切点（含切在多字节字符中间）都随机。 */
function randomLog(rand: () => number): Uint8Array {
  const lineCount = Math.floor(rand() * 12);
  const eol = rand() < 0.3 ? '\r\n' : '\n';
  const lines: string[] = [];
  for (let index = 0; index < lineCount; index += 1) {
    lines.push(RANDOM_LINE_POOL[Math.floor(rand() * RANDOM_LINE_POOL.length)] as string);
  }
  let text = lines.join(eol);
  if (lineCount > 0 && rand() < 0.5) text += eol;
  const bytes = Buffer.from(text, 'utf8');
  const frameCount = 1 + Math.floor(rand() * 3);
  const cuts: number[] = [];
  for (let index = 1; index < frameCount; index += 1) cuts.push(Math.floor(rand() * (bytes.length + 1)));
  cuts.sort((a, b) => a - b);
  const parts: Buffer[] = [];
  let cursor = 0;
  for (const cut of cuts) {
    parts.push(bytes.subarray(cursor, cut));
    cursor = cut;
  }
  parts.push(bytes.subarray(cursor));
  return Buffer.concat(parts.map((part) => Buffer.from(encodeZstdFrame(part))));
}

test('T5-B：摘要扫描（只数行）与规范行扫描逐项等价 —— 固定边界 + 随机对照', { skip: !zstdAvailable() }, async () => {
  const rand = seeded(0x5eed);
  const cases = [...SUMMARY_EQUIVALENCE_FIXED];
  for (let index = 0; index < 40; index += 1) cases.push({ name: `随机 #${index}`, data: randomLog(rand) });

  const section = {
    version: 1 as const,
    files: cases.map((one, index) => ({
      relativePath: `--p--/s${index}/session.jsonl.zstd`,
      data: one.data,
      contentHash: 'h',
    })),
  };
  // 本机没有任何同名会话目录 ⇒ 每个单元都走 `new` 分支（= scanPack = scanSummaryOnly）。
  const ctx = makeContext('win32', HOME);
  const importCtx = makeImportContext(ctx, new Map([['sessions', section]]));
  await adapter.analyzeImport(section, importCtx);
  const summary = await adapter.compareSessions(ctx, section);

  for (let index = 0; index < cases.length; index += 1) {
    const one = cases[index] as { name: string; data: Uint8Array };
    const rel = `--p--/s${index}/session.jsonl.zstd`;
    const oracle = scanLog(one.data); // 改前的串行口径：规范化后数行 + 扫附件 id
    const entry = importCtx.sharedLogScan?.get(rel);
    assert.ok(entry !== undefined, `${one.name}：比对那一趟必须写下摘要`);
    assert.equal(entry.events, oracle.events, `${one.name}：事件条数必须与规范行扫描一致`);
    assert.deepEqual(
      [...entry.attachmentIds].sort(),
      [...oracle.attachmentIds].sort(),
      `${one.name}：附件 id 集合必须与规范行扫描一致`,
    );
    const row = summary?.rows.find((candidate) => candidate.unitId === `--p--/s${index}`);
    assert.equal(row?.verdict, 'new', `${one.name}：本机无同名目录 ⇒ new`);
    assert.equal(row?.packEvents, oracle.events, `${one.name}：行内 packEvents 必须来自同一次扫描`);
  }
});
