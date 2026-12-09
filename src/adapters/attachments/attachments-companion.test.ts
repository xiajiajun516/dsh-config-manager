/**
 * attachments 的「伴随会话 / 体积可见性 / 剔除粒度」测试（计划 2026-11-28-sync-attachments，A7）。
 *
 * 三条判据各自独立，且都只能靠真夹具证明：
 *  ① 白名单语义：`includeItems.sessions` 是**会话单元清单**（不是布尔）—— 空数组 ⇒ 0 对象 + 显式
 *     告警；显式清单 ⇒ 只带「本机存在 ∩ 被清单里会话引用」的对象（「并集带入对端对象」是 T6 合并层
 *     的语义，不该在这里实现）。
 *  ② 体积只做**可见性**（D4）：> 100 MiB 单对象、> 500 MiB 总量各一条告警，绝不因此剔除。
 *     体积一律由 `statInfo` 伪造、夹具只存 1 字节 —— 真造 120 MiB 会让单测吃满内存。
 *  ③ 剔除粒度（D4 / RT-53）：2 GiB 闸门整单元剔除时 `droppedUnits[].paths` 必须列出该单元的
 *     **全部** relativePath（同一 `sha256` 会折叠 `v1/file-objects/<sha>` 与
 *     `v1/files/<sha>/<name>` 两条路径，两条都要有）；会话这类「单元 id 即路径前缀」的分区只填
 *     unitId，`paths` 保持 undefined。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ATTACHMENT_WARN_UNIT_BYTES,
  AttachmentsAdapter,
  refsOfLogBytes,
  resetAttachmentsScanCache,
} from './attachments.ts';
import { SessionsAdapter } from '../sessions/sessions.ts';
import { MAX_FILE_SECTION_BYTES } from '../files/file-collection.ts';
import { BUNDLE_MAX_BYTES } from '../../utils/zip.ts';
import { SectionExporter } from '../../sync/section-export.ts';
import { defaultSecretScanner } from '../../core/exporter.ts';
import { makeContext, type MockHostContext } from '../test-helpers.ts';
import { zhMsg } from '../../core/messages.ts';
import { encodeZstdFrame, zstdAvailable } from '../../utils/zstd-frame.ts';
import type { ExportSection } from '../../core/types.ts';
import type { FilesSection } from '../../schema/types.ts';

const CAPABLE = zstdAvailable();
const MiB = 1024 * 1024;
const hex = (ch: string): string => ch.repeat(64);
const ID_A = 'sha256:' + hex('a');
const ID_B = 'sha256:' + hex('b');
const ID_MISSING = 'sha256:' + hex('d');

const REL_A = `v1/objects/aa/${hex('a')}`;
const REL_B = `v1/objects/bb/${hex('b')}`;

/**
 * 会话日志（真实 zstd 帧，形状 = DSH 事件里的附件引用）。
 *
 * 为什么必须是真帧：`scanZstdFrames` 对非 zstd 字节直接抛 `invalid frame magic`，
 * `refsOfLogBytes` 因此判「解不开」→ 整库降级。明文日志在这条链路上**不可用**（代码事实优先于
 * 「假日志只要含 attachmentId 就够」的想当然）。
 */
function logFrame(ids: readonly string[], filler = 0): Uint8Array {
  const events = ids.map((id, i) => JSON.stringify({
    seq: i,
    type: 'message',
    data: { type: 'image', attachment: { attachmentId: id, mediaType: 'image/png', bytes: 10 } },
  }));
  const tail = filler > 0 ? JSON.stringify({ seq: ids.length, type: 'note', data: { text: 'x'.repeat(filler) } }) : null;
  const lines = tail === null ? events : [...events, tail];
  return encodeZstdFrame(Buffer.from(lines.join('\n') + '\n', 'utf8'));
}

/** 伪造体积（只给点名的路径；其余返回 null ⇒ 调用方退回真实 stat）。 */
function withSizes(ctx: MockHostContext, sizes: Readonly<Record<string, number>>): void {
  Object.defineProperty(ctx.fs, 'statInfo', {
    configurable: true,
    value: async (rel: string): Promise<{ size: number; mtimeMs: number } | null> => {
      const size = sizes[rel];
      return size === undefined ? null : { size, mtimeMs: 1000 };
    },
  });
}

/**
 * `ExportSection.droppedUnits` 的读取口。
 *
 * 类型由 T5 加进 `src/core/types.ts`；落地前这里只能断言（**T5 落地后删掉这个 helper，直接用
 * `section.droppedUnits`**）。单点收敛，避免把断言散在每个用例里。
 */
interface DroppedUnitShape {
  unitId: string;
  paths?: string[];
}
function droppedOf(section: ExportSection<FilesSection>): DroppedUnitShape[] {
  return (section as unknown as { droppedUnits?: DroppedUnitShape[] }).droppedUnits ?? [];
}

/** 告警里是否有某条键的文案（按键的固定前缀取，参数值另断）。 */
function hasKey(warnings: readonly string[], key: Parameters<typeof zhMsg>[0]): boolean {
  const prefix = zhMsg(key).split('{')[0] ?? zhMsg(key);
  return warnings.some((w) => w.startsWith(prefix));
}

/** 一台「库里有 A/B + 两个会话各引一条」的基本夹具。 */
async function baseFixture(): Promise<MockHostContext> {
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  await ctx.fs.writeFile(`attachments/${REL_A}`, Buffer.from('A'));
  await ctx.fs.writeFile(`attachments/${REL_B}`, Buffer.from('BB'));
  await ctx.fs.writeFile('sessions/proj/s1/session.jsonl', logFrame([ID_A, ID_MISSING]));
  await ctx.fs.writeFile('sessions/proj/s2/session.jsonl', logFrame([ID_B]));
  return ctx;
}

test('A7-①：includeItems.sessions 为空数组 ⇒ 0 个对象 + 显式告警（语义不变）', { skip: !CAPABLE }, async () => {
  const ctx = await baseFixture();
  const out = await new AttachmentsAdapter().export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: [] },
  });

  assert.equal(out.data.files.length, 0, '空数组 = 一条都不带（与基类 allow 语义一致）');
  assert.ok(
    out.warnings.includes(zhMsg('export.attachmentsNoSessions')),
    '必须显式说明「没选会话所以不带附件」，不能静默交一个空分区',
  );
});

test('A7-②：显式白名单只带「本机存在 ∩ 被清单会话引用」的对象', { skip: !CAPABLE }, async () => {
  const ctx = await baseFixture();
  const out = await new AttachmentsAdapter().export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:proj/s1'] },
  });

  assert.deepEqual(
    out.data.files.map((file) => file.relativePath),
    [REL_A],
    's2 引用的 B 不在白名单 ⇒ 不进包；被引用但本机已没有的 D 也进不了包',
  );
  assert.ok(
    out.warnings.includes(zhMsg('export.attachmentsReferenced', { count: '1', total: '2', missing: '1' })),
    '命中数 / 库内总数 / 已被删掉的引用数必须如实报',
  );
  assert.ok(
    !hasKey(out.warnings, 'export.attachmentsAllSessions'),
    '显式白名单下不得再说「按全部会话收集」',
  );
});

test('A7-③：单个对象 > 100 MiB ⇒ 一条体积告警，且照常进包', { skip: !CAPABLE }, async () => {
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  const big = `v1/files/aa/${hex('a')}/video.mp4`;
  const small = REL_B;
  await ctx.fs.writeFile(`attachments/${big}`, Buffer.from('x'));
  await ctx.fs.writeFile(`attachments/${small}`, Buffer.from('y'));
  await ctx.fs.writeFile('sessions/proj/s1/session.jsonl', logFrame([ID_A, ID_B]));
  withSizes(ctx, {
    [`attachments/${big}`]: ATTACHMENT_WARN_UNIT_BYTES + 20 * MiB,
    [`attachments/${small}`]: 1024,
  });

  const view = await new AttachmentsAdapter().preview(ctx, { includeSecrets: false });

  assert.deepEqual(
    view.section.warnings.filter((w) => hasKey([w], 'export.attachmentsLargeUnit')),
    [zhMsg('export.attachmentsLargeUnit', {
      count: '1',
      limit: '100.0 MiB',
      max: '120.0 MiB',
      detail: `${ID_A} (120.0 MiB)`,
    })],
    '单对象体积只报事实（阈值 / 实际最大 / 点名），不改收集结果',
  );
  assert.equal(
    hasKey(view.section.warnings, 'export.attachmentsLargeTotal'),
    false,
    '总量没超阈值就不该出总量告警',
  );
  assert.equal(
    view.items.find((unit) => unit.label === ID_A)?.sizeBytes,
    ATTACHMENT_WARN_UNIT_BYTES + 20 * MiB,
    '超过可见性阈值不等于剔除：该单元照样在预览清单里',
  );
});

test('A7-④：附件总量 > 500 MiB ⇒ 一条总量告警，且没有单对象告警', { skip: !CAPABLE }, async () => {
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  const ids: string[] = [];
  const sizes: Record<string, number> = {};
  for (let i = 0; i < 6; i += 1) {
    const ch = 'abcdef'[i] ?? 'a';
    const id = `sha256:${ch.repeat(64)}`;
    const rel = `v1/objects/${ch}${ch}/${ch.repeat(64)}`;
    ids.push(id);
    sizes[`attachments/${rel}`] = 90 * MiB;
    await ctx.fs.writeFile(`attachments/${rel}`, Buffer.from('z'));
  }
  await ctx.fs.writeFile('sessions/proj/s1/session.jsonl', logFrame(ids));
  withSizes(ctx, sizes);

  const view = await new AttachmentsAdapter().preview(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:proj/s1'] },
  });

  assert.equal(view.items.length, 6, '可见性告警绝不剔除对象');
  assert.deepEqual(
    view.section.warnings.filter((w) => hasKey([w], 'export.attachmentsLargeTotal')),
    [zhMsg('export.attachmentsLargeTotal', { total: '540.0 MiB', limit: '500.0 MiB' })],
    // 走 preview 是因为这里必须用**真阈值**（100 MiB / 500 MiB）：导出侧读的是真实字节，
    // 造不出 540 MiB；预览侧体积来自 `statInfo`，可以只伪造数字。导出通道的告警接线由 A7-⑦ 覆盖。
  );
  assert.equal(
    hasKey(view.section.warnings, 'export.attachmentsLargeUnit'),
    false,
    '每个对象 90 MiB < 100 MiB ⇒ 不该出单对象告警',
  );
});

test('A7-⑤：超过字节闸门的单元 ⇒ droppedUnits 带该单元全部 relativePath', { skip: !CAPABLE }, async () => {
  /** 闸门压到 16 B（真实 2 GiB 无法在单测里造出来；同 `sectionByteLimit()` 的测试惯例）。 */
  class TinyGate extends AttachmentsAdapter {
    protected override sectionByteLimit(): number {
      return 16;
    }
  }
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  // 同一个 attachmentId 折叠两条路径（字节还不同）：8 + 10 = 18 B > 16 B ⇒ 整单元剔除
  const foldObject = `v1/file-objects/aa/${hex('a')}`;
  const foldNamed = `v1/files/aa/${hex('a')}/pic.png`;
  await ctx.fs.writeFile(`attachments/${foldObject}`, Buffer.from('file-obj'));
  await ctx.fs.writeFile(`attachments/${foldNamed}`, Buffer.from('0123456789'));
  await ctx.fs.writeFile(`attachments/${REL_B}`, Buffer.from('seven!!'));
  await ctx.fs.writeFile('sessions/proj/s1/session.jsonl', logFrame([ID_A, ID_B]));

  const out = await new TinyGate().export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:proj/s1'] },
  });

  assert.deepEqual(out.data.files.map((file) => file.relativePath), [REL_B], '被剔除单元的一个字节都不进包');
  const dropped = droppedOf(out);
  assert.deepEqual(
    dropped,
    [{ unitId: ID_A, paths: [foldObject, foldNamed] }],
    'paths 必须是该单元**全部** relativePath（读到 break 为止的前半截不算）',
  );
  assert.ok(
    out.warnings.includes(zhMsg('adapter.fileSectionByteLimit', {
      type: 'Attachments',
      limit: '16 B',
      kept: '7 B',
      count: '1',
      detail: ID_A,
    })),
    '剔除必须有告警；结构化清单只是补充，不替代文案',
  );
});

test('A7-⑥：sessions 这类「单元 id 即路径前缀」的分区只填 unitId，paths 保持 undefined', async () => {
  /** 会话闸门压到 64 B：big 日志（> 64 B）整单元剔除，small 留。 */
  class TinySessions extends SessionsAdapter {
    protected override sectionByteLimit(): number {
      return 64;
    }
  }
  const ctx = makeContext('linux', '/home/alice');
  await ctx.fs.writeFile('sessions/proj/small/session.jsonl', Buffer.from('{"seq":0}\n'));
  await ctx.fs.writeFile('sessions/proj/big/session.jsonl', Buffer.from('{"seq":0}\n' + 'x'.repeat(200)));

  const out = await new TinySessions().export(ctx, { includeSecrets: false });

  const dropped = droppedOf(out);
  assert.deepEqual(
    dropped.map((unit) => unit.unitId),
    ['proj/big'],
    '剔除的是整单元（会话目录），不是单个日志文件',
  );
  assert.equal(dropped[0]?.paths, undefined, '单元 id 即路径前缀 ⇒ 不重复抄成员清单');
  assert.deepEqual(out.data.files.map((file) => file.relativePath), ['proj/small/session.jsonl']);
});

test('A7-⑦：导出通道（不只预览）同样产出体积告警（阈值可注入）', { skip: !CAPABLE }, async () => {
  /** 阈值压到 8 B / 12 B：真实 100 MiB / 500 MiB 同样无法在单测里造出来。 */
  class TinyWarn extends AttachmentsAdapter {
    protected override attachmentWarnUnitBytes(): number {
      return 8;
    }

    protected override attachmentWarnTotalBytes(): number {
      return 12;
    }
  }
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  await ctx.fs.writeFile(`attachments/${REL_A}`, Buffer.from('0123456789'));
  await ctx.fs.writeFile(`attachments/${REL_B}`, Buffer.from('0123456789'));
  await ctx.fs.writeFile('sessions/proj/s1/session.jsonl', logFrame([ID_A, ID_B]));

  const out = await new TinyWarn().export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: ['sessions:proj/s1'] },
  });

  assert.equal(out.data.files.length, 2, '体积告警只报告，不剔除');
  assert.ok(
    out.warnings.includes(zhMsg('export.attachmentsLargeUnit', {
      count: '2',
      limit: '8 B',
      max: '10 B',
      detail: `${ID_A} (10 B), ${ID_B} (10 B)`,
    })),
  );
  assert.ok(
    out.warnings.includes(zhMsg('export.attachmentsLargeTotal', { total: '20 B', limit: '12 B' })),
  );
});

/**
 * 生产闸门值 = 2 GiB，且与 `BUNDLE_MAX_BYTES` 同一来源（`file-collection.ts:60`）。
 *
 * 为什么要单钉一条：A7-⑤ 用子类把闸门压到 16 B，证明的是「剔除时怎么记 paths」；它证不了
 * 「生产阈值本身还是 2 GiB」。少了这条，谁把 `sectionByteLimit()` 顺手改小都不会有人发现。
 */
class LimitProbe extends AttachmentsAdapter {
  realLimit(): number {
    return this.sectionByteLimit();
  }
}

test('AUD-U2：生产闸门值 = BUNDLE_MAX_BYTES = 2 GiB（机制层用例压低的那档只是测试替身）', () => {
  const limit = new LimitProbe().realLimit();
  assert.equal(limit, BUNDLE_MAX_BYTES, '必须与 bundling 侧的整包上限同源');
  assert.equal(limit, MAX_FILE_SECTION_BYTES, '必须就是基类暴露给子类的那个数');
  assert.equal(limit, 2 * 1024 * 1024 * 1024, '真值 2 GiB（2147483648），不是 2×10^9');
});

/**
 * 引用面缓存（`scanCache`）是**进程级单例**，键必须含 home 维度。
 *
 * 反例场景（档案复制后极易出现）：两套 home 下同名会话日志的 relativePath / mtime / size 完全
 * 相同 ⇒ 键若只由相对路径拼成，第二套 home 会直接复用第一套的索引，把「谁引用哪个附件」答成
 * 别人的（落盘缓存不受影响：它在 home 内的 `dsh-config-manager/cache/` 下，天然隔离）。
 */
test('引用面缓存按 home 隔离：两套 home 的同名同 mtime 日志不得串用索引', { skip: !CAPABLE }, async () => {
  resetAttachmentsScanCache();
  const ctxA = makeContext('linux', '/home/alice');
  const ctxB = makeContext('linux', '/home/bob');
  const logRel = 'sessions/proj/s1/session.jsonl';
  const REL_B_ALT = `v1/objects/bb/${hex('b')}`;
  const MTIME = 1_700_000_000_000;

  // 两套 home 的同名日志：只有「引用了哪个附件对象」不同 —— 字节数相同（两个 id 都是 71 字符）
  await ctxA.fs.writeFile(`attachments/${REL_A}`, Buffer.from('A'));
  await ctxA.fs.writeFile(logRel, logFrame([ID_A]));
  ctxA.fs.setMtime(logRel, MTIME);
  await ctxB.fs.writeFile(`attachments/${REL_B_ALT}`, Buffer.from('B'));
  await ctxB.fs.writeFile(logRel, logFrame([ID_B]));
  ctxB.fs.setMtime(logRel, MTIME);

  // 先证夹具本身「键的全部原料」逐项相同，否则下面的断言没有区分力
  assert.equal(
    (await ctxA.fs.readFile(logRel)).byteLength,
    (await ctxB.fs.readFile(logRel)).byteLength,
    '两条日志体积必须相同',
  );
  assert.equal(await ctxA.fs.mtimeMs(logRel), await ctxB.fs.mtimeMs(logRel), '两条日志 mtime 必须相同');

  const options = { includeSecrets: false, includeItems: { sessions: ['sessions:proj/s1'] } };
  const outA = await new AttachmentsAdapter().export(ctxA, options);
  const outB = await new AttachmentsAdapter().export(ctxB, options);

  assert.deepEqual(outA.data.files.map((file) => file.relativePath), [REL_A], '第一套 home 只带自己的对象');
  assert.deepEqual(
    outB.data.files.map((file) => file.relativePath),
    [REL_B_ALT],
    '第二套 home 必须自己解日志；复用第一套的索引会让它一条都留不下（引用的 id 对不上）',
  );
  assert.ok(
    outB.warnings.includes(zhMsg('export.attachmentsReferenced', { count: '1', total: '1', missing: '0' })),
    '命中数必须是第二套 home 自己的 1 个，不是第一套的',
  );
});

/* ---------------- ADV-2：目录「读不出」不等于「空库」 ---------------- */

/** 让 `listRecursive(dir)` 抛带 errno 码的错误（只影响点名目录） */
function breakListing(ctx: MockHostContext, dir: string, code: string): void {
  const real = ctx.fs.listRecursive.bind(ctx.fs);
  Object.defineProperty(ctx.fs, 'listRecursive', {
    configurable: true,
    value: async (target: string): Promise<string[]> => {
      if (target.replace(/\\/g, '/').replace(/\/+$/, '') === dir) {
        throw Object.assign(new Error(`${code}: simulated`), { code });
      }
      return real(target);
    },
  });
}

/**
 * 审计 ADV-2（medium）：附件根 `listRecursive('attachments')` 抛 EACCES 时曾被当成空目录 ⇒
 * 导出产出 `files: []`，推送侧把这当成「本机附件全删了」并用空分区覆盖远端；文案还谎报
 * 「本机库共 0 个 / 目录为空或不存在」。
 *
 * 修法（基类 `file-collection.ts` 的列举 catch）：ENOENT = 真空；其余 errno = 抛错，走既有的
 * `sync.sectionFailed` 通道 —— 那条路保证失败分区**不进载荷**，远端一个字节都不会被写。
 * 这里用真编排器 `SectionExporter.pushSections` 断言，不是桩。
 */
test('ADV-2-①：attachments 根读不出（EACCES）⇒ 分区导出失败，空分区绝不上传', async () => {
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  await ctx.fs.writeFile(`attachments/${REL_A}`, Buffer.from('A'));
  breakListing(ctx, 'attachments', 'EACCES');

  // ① 适配器层：导出必须失败，且文案说「读不出（EACCES）」而不是「共 0 个」
  await assert.rejects(
    () => new AttachmentsAdapter().export(ctx, { includeSecrets: false }),
    (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      assert.match(message, /读不出/, '文案必须说「读不出」，不得把读不出说成空');
      assert.match(message, /EACCES/, '必须给出 errno 码');
      assert.match(message, /Attachments/, '必须点名分区');
      return true;
    },
  );

  // ② 编排器层：失败分区不在 sections 里（≠「files 为空的分区」）⇒ 远端不会被空分区覆盖
  const exporter = new SectionExporter({
    ctx,
    adapters: [new AttachmentsAdapter()],
    scanner: defaultSecretScanner(),
    cache: null,
    msg: zhMsg,
  });
  const pushed = await exporter.pushSections([new AttachmentsAdapter()], { includeSecrets: false });
  assert.equal(pushed.sections.attachments, undefined, '失败分区必须整块缺席，不能以空 files 顶替');
  assert.ok(
    hasKey(pushed.warnings, 'sync.sectionFailed'),
    '必须走既有分区失败通道（sync.sectionFailed）',
  );
  assert.ok(
    pushed.warnings.every((w) => !w.includes('目录为空')),
    '不允许再谎报「目录为空或不存在」',
  );
});

test('ADV-2-②：ENOENT 仍是「空库」——正常导出、零错误', async () => {
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  breakListing(ctx, 'attachments', 'ENOENT');
  const out = await new AttachmentsAdapter().export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: [] },
  });
  assert.deepEqual(out.data.files, [], 'ENOENT = 本机没有附件库');
  assert.ok(out.warnings.includes(zhMsg('adapter.dirEmpty', { type: 'Attachments' })), '空目录告警照旧');
  assert.ok(!out.warnings.some((w) => w.includes('读不出')), 'ENOENT 不该触发「读不出」');
});

/* ---------------- ADV-3：refsOfLogBytes 的「历史明文层级」必须真的可达 ---------------- */

/**
 * 缺陷（impl-t2 修 ADV-1 时实测）：`scanZstdFrames` 对**非空、非 zstd** 的输入直接抛
 * `invalid frame magic`，`refsOfLogBytes` 第一层 `catch` 就 `return null` —— 于是「没有魔数 ⇒
 * 按文本抽」的分支只有**空字节**走得到。任何历史明文会话日志都被判「读不出」⇒ 引用面降级整库
 * （对象不丢，但载荷虚高，还会多一条 `sync.attachmentsRefUnreadable` 告警）。
 *
 * 修法：魔数判定挪到帧扫描**之前**（`hasZstdMagic` 判 `28 B5 2F FD`），不改 `scanZstdFrames`
 * 自身的抛错契约。三条判据：明文有引用 ⇒ 1 条；明文无引用 ⇒ 空 Map（都不是 null）；
 * 真帧仍走帧扫描（不被明文判定误伤）。
 */
const PLAIN_LINE = (attachmentId: string): Uint8Array =>
  Buffer.from(JSON.stringify({
    seq: 0,
    type: 'message',
    data: { type: 'image', attachment: { attachmentId, mediaType: 'image/png', bytes: 10 } },
  }) + '\n', 'utf8');

test('ADV-3-①：明文日志含 1 条引用 ⇒ 抽出 1 条（不是 null）', () => {
  const refs = refsOfLogBytes(PLAIN_LINE(ID_A));
  assert.notEqual(refs, null, '明文日志不是「读不出」');
  assert.deepEqual([...refs!.keys()], [ID_A], '必须按文本抽出那条引用');
  assert.equal(refs!.get(ID_A)?.mediaType, 'image/png', 'meta 也要跟着抽出来');
  assert.equal(refs!.get(ID_A)?.bytes, 10);
});

test('ADV-3-②：明文日志不含引用 ⇒ 空 Map（不是 null）', () => {
  const bytes = Buffer.from(JSON.stringify({ seq: 0, type: 'note', data: { text: 'hello' } }), 'utf8');
  const refs = refsOfLogBytes(bytes);
  assert.notEqual(refs, null, '「没有引用」不等于「读不出」');
  assert.equal(refs!.size, 0);
});

test('ADV-3-③：真 zstd 帧仍走帧扫描（没被明文判定误伤）', () => {
  const refs = refsOfLogBytes(logFrame([ID_A, ID_B]));
  assert.notEqual(refs, null);
  assert.deepEqual([...refs!.keys()].sort(), [ID_A, ID_B].sort(), '两帧里的引用都要抽到');
});
