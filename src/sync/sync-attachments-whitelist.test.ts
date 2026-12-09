/**
 * A10（计划 2026-11-28-sync-attachments §6）：**附件白名单 = sessions 实际入包单元**的端到端夹具。
 *
 * 场景（与计划原文逐项对齐）：
 *  - 25 条会话：3 条墓碑、1 条因 2 GiB 闸门整单元剔除、这 4 条各引 1 个独占对象，
 *    其余 21 条共引 2 个对象；
 *  - 断言 ①实际入包单元 = 21 ②attachments 条目 = 6 ③4 个独占对象不在包内
 *    ④不出现 `export.attachmentsLimitIgnored` / `export.attachmentsAllSessions` 告警。
 *
 * 「②6 个条目」与「21 条会话共引 2 个对象」要同时成立，只有一个自洽读法：两个共享对象**各折叠
 * 3 条真实布局的相对路径**（`v1/objects/<2>/<sha>`、`v1/file-objects/<2>/<sha>`、
 * `v1/files/<2>/<sha>/<name>`）⇒ 2 × 3 = 6 个文件条目、2 个附件单元。计划里「条目」指文件条目
 * （`data.files.length`），不是单元数 —— 两条路径的字节不同，所以它们必须都进包。
 *
 * 闸门用子类压低（真 2 GiB 无法在单测里造出来）：会话闸门 8 KiB，big 日志塞随机内容（真压缩字节
 * 远大于阈值），其余 24 条日志各约 100 B。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

import { AttachmentsAdapter, resetAttachmentsScanCache } from '../adapters/attachments/attachments.ts';
import { SessionsAdapter } from '../adapters/sessions/sessions.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { zhMsg } from '../core/messages.ts';
import { encodeZstdFrame, zstdAvailable } from '../utils/zstd-frame.ts';
import { attachmentWhitelist } from './companion-sections.ts';
import { stripTombstonedUnits } from './session-tombstones.ts';
import type { ExportSection } from '../core/types.ts';
import type { FilesSection } from '../schema/types.ts';

const CAPABLE = zstdAvailable();
const hex = (ch: string): string => ch.repeat(64);

const SHARED = [`sha256:${hex('1')}`, `sha256:${hex('2')}`] as const;
const TOMBS = ['proj/tomb-1', 'proj/tomb-2', 'proj/tomb-3'] as const;
const BIG = 'proj/big';
const LIVE = Array.from({ length: 21 }, (_, i) => `proj/s${String(i + 1).padStart(2, '0')}`);
/** 4 个独占对象：3 个墓碑会话 + 1 个被闸门剔除的会话各引 1 个。 */
const EXCLUSIVE = [
  `sha256:${hex('3')}`,
  `sha256:${hex('4')}`,
  `sha256:${hex('5')}`,
  `sha256:${hex('6')}`,
] as const;

/** 一段会话日志：真 zstd 帧（`scanZstdFrames` 对非 zstd 字节直接抛，明文日志在这条链路上不可用）。 */
function logFrame(ids: readonly string[], filler = 0): Uint8Array {
  const events = ids.map((id, i) => JSON.stringify({
    seq: i,
    type: 'message',
    data: { type: 'image', attachment: { attachmentId: id, mediaType: 'image/png', bytes: 10 } },
  }));
  const tail = filler > 0
    ? JSON.stringify({ seq: ids.length, type: 'note', data: { text: randomBytes(filler).toString('hex') } })
    : null;
  return encodeZstdFrame(Buffer.from([...events, ...(tail === null ? [] : [tail])].join('\n') + '\n', 'utf8'));
}

/** 一个附件对象的 3 条真实布局路径（同一 id，字节不同 ⇒ 三条都得进包）。 */
async function putShared(ctx: ReturnType<typeof makeContext>, idHex: string): Promise<void> {
  const first = idHex.slice(0, 2);
  await ctx.fs.writeFile(`attachments/v1/objects/${first}/${idHex}`, Buffer.from('{"kind":"object"}'));
  await ctx.fs.writeFile(`attachments/v1/file-objects/${first}/${idHex}`, Buffer.from('{"kind":"file-object"}'));
  await ctx.fs.writeFile(`attachments/v1/files/${first}/${idHex}/note.txt`, Buffer.from('note'));
}

/** 会话闸门压到 8 KiB：只够把 big 那条（随机内容 ≈ 数十 KB）整单元剔除。 */
class TinySessions extends SessionsAdapter {
  protected override sectionByteLimit(): number {
    return 8 * 1024;
  }
}

interface Pipeline {
  sessionsOut: ExportSection<FilesSection>;
  stripped: { section: unknown; removed: string[] };
  /** `attachmentWhitelist(stripped.section)` 的结果 = 实际入包且未墓碑的会话单元 */
  packaged: string[];
  attachmentsOut: ExportSection<FilesSection>;
}

/** 走一遍「sessions 导出 → 剥墓碑 → 白名单 → attachments 导出」，与生产链路的顺序一致。 */
async function runPipeline(): Promise<Pipeline> {
  resetAttachmentsScanCache();
  const ctx = makeContext('linux', '/home/alice');
  // 两个共享对象各 3 条路径 = 6 个文件条目
  for (const id of SHARED) await putShared(ctx, id.slice('sha256:'.length));
  // 4 个独占对象：各 1 条路径
  for (const id of EXCLUSIVE) {
    const h = id.slice('sha256:'.length);
    await ctx.fs.writeFile(`attachments/v1/objects/${h.slice(0, 2)}/${h}`, Buffer.from('orphan'));
  }
  // 21 条活会话：都引这两个共享对象
  for (const unit of LIVE) {
    await ctx.fs.writeFile(`sessions/${unit}/session.jsonl`, logFrame(SHARED));
  }
  // 3 条墓碑会话：各引 1 个独占对象
  for (const [i, unit] of TOMBS.entries()) {
    const id = EXCLUSIVE[i];
    await ctx.fs.writeFile(`sessions/${unit}/session.jsonl`, logFrame(id === undefined ? [] : [id]));
  }
  // 1 条超闸门会话：引最后一个独占对象，正文塞 12 KiB 随机字节（压缩后 ≈ 数十 KB）
  const bigId = EXCLUSIVE[EXCLUSIVE.length - 1] ?? '';
  await ctx.fs.writeFile(`sessions/${BIG}/session.jsonl`, logFrame([bigId], 12 * 1024));

  const sessionsOut = await new TinySessions().export(ctx, { includeSecrets: false });
  const stripped = stripTombstonedUnits(sessionsOut.data, TOMBS.map((unit) => `sessions:${unit}`));
  const packaged = attachmentWhitelist(stripped.section as FilesSection);
  const attachmentsOut = await new AttachmentsAdapter().export(ctx, {
    includeSecrets: false,
    includeItems: { sessions: packaged.map((unit) => `sessions:${unit}`) },
  });
  return { sessionsOut, stripped, packaged, attachmentsOut };
}

test('A10-①：白名单 = sessions 实际入包单元（24 进包 → 剥 3 墓碑 = 21）', { skip: !CAPABLE }, async () => {
  const { sessionsOut, stripped, packaged } = await runPipeline();

  const dropped = (sessionsOut as unknown as { droppedUnits?: { unitId: string; paths?: string[] }[] })
    .droppedUnits ?? [];
  assert.deepEqual(dropped.map((unit) => unit.unitId), [BIG], '被闸门剔除的只能是 big 那条');
  assert.equal(dropped[0]?.paths, undefined, '会话单元 id 即路径前缀 ⇒ paths 保持 undefined');

  assert.deepEqual(
    [...new Set(sessionsOut.data.files.map((file) => file.relativePath.split('/').slice(0, 2).join('/')))].sort(),
    [...LIVE, ...TOMBS].sort(),
    '进包的是 21 条活会话 + 3 条墓碑（墓碑在快照路径上由调用方剥）',
  );

  assert.deepEqual([...stripped.removed].sort(), TOMBS.map((unit) => `sessions:${unit}`).sort());
  assert.deepEqual(packaged, LIVE, '剥掉墓碑后白名单只剩 21 条活会话，且保序');
});

test('A10-②③④：attachments 条目 6、4 个独占对象不进包、无「范围被忽略」类告警', { skip: !CAPABLE }, async () => {
  const { attachmentsOut } = await runPipeline();

  // ② 6 个文件条目 = 2 个共享对象 × 3 条布局路径
  assert.equal(attachmentsOut.data.files.length, 6);
  const paths = attachmentsOut.data.files.map((file) => file.relativePath);
  for (const id of SHARED) {
    const h = id.slice('sha256:'.length);
    assert.deepEqual(
      paths.filter((rel) => rel.includes(h)).sort(),
      [
        `v1/file-objects/${h.slice(0, 2)}/${h}`,
        `v1/files/${h.slice(0, 2)}/${h}/note.txt`,
        `v1/objects/${h.slice(0, 2)}/${h}`,
      ],
      '同一 id 折叠的三条路径必须都进包（字节不同，少一条就是丢数据）',
    );
  }
  assert.deepEqual(
    new AttachmentsAdapter().listUnits(attachmentsOut).map((unit) => unit.label).sort(),
    [...SHARED].sort(),
    '单元只有 2 个（6 个条目归并成 2 个附件对象）',
  );

  // ③ 4 个独占对象（墓碑会话与被剔除会话引用的）一条都不进包
  for (const id of EXCLUSIVE) {
    const h = id.slice('sha256:'.length);
    assert.equal(
      paths.some((rel) => rel.includes(h)),
      false,
      `独占对象 ${id} 的引用会话都没进包，它自己也不许进包（孤儿对象永不入包）`,
    );
  }

  // ④ 白名单生效 ⇒ 不该再有「范围被忽略 / 按全部会话收集」这两条降级告警
  assert.equal(
    attachmentsOut.warnings.includes(zhMsg('export.attachmentsLimitIgnored')),
    false,
    '显式白名单下不该说「未按最新 N 个收窄」',
  );
  assert.equal(
    attachmentsOut.warnings.some((w) => w.startsWith(zhMsg('export.attachmentsAllSessions').split('{')[0] ?? '')),
    false,
    '显式白名单下不该说「按全部会话收集」',
  );
  // 反向证据：这条告警只在真的算过引用面之后才出现（证明上面两条不是「压根没跑」）
  assert.ok(
    attachmentsOut.warnings.includes(zhMsg('export.attachmentsReferenced', {
      count: '2',
      total: '6',
      missing: '0',
    })),
    '命中 2 个、库内 6 个、无缺失 —— 引用面确实按 21 条会话重算过',
  );
});
