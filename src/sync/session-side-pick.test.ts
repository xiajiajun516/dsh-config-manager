/**
 * 「会话分区整侧落地」的损失量化（审计 F2 / M4）。
 *
 * 这些断言钉住的是**报告可见性**：整侧取之后必须能说出「另一侧有 N 条事件没落地」，
 * 而不是只写「已按远端落地」。条数口径与导入侧逐条比对一致（一行 = 一个事件，首帧也计入）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeSessionSidePick } from './session-side-pick.ts';
import { encodeZstdFrame, zstdAvailable } from '../utils/zstd-frame.ts';
import type { FilesSection } from '../schema/types.ts';

const REL = '--p--/sess-1/session.jsonl.zstd';

function line(type: string, seq: number): string {
  return JSON.stringify({ type, seq, data: { seq } });
}

/** 单帧 zstd 日志（明文体 = 每行一个事件，末尾换行）。 */
function log(lines: string[]): Uint8Array {
  return Buffer.from(encodeZstdFrame(Buffer.from(lines.join('\n') + '\n', 'utf8')));
}

function section(files: { rel: string; data: Uint8Array }[]): FilesSection {
  return { version: 1, files: files.map((file) => ({ relativePath: file.rel, data: file.data, contentHash: 'h' })) };
}

test('F2：整侧取远端 → 如实报出本机多出的条数（丢 2 条就写 2）', { skip: !zstdAvailable() }, () => {
  const shared = [line('header', 0), line('turn', 1), line('turn', 2)];
  const local = section([{ rel: REL, data: log([...shared, line('turn', 3), line('turn', 4)]) }]);
  const remote = section([{ rel: REL, data: log(shared) }]);

  const pick = summarizeSessionSidePick('remote', local, remote);
  assert.equal(pick.kept, 'remote');
  assert.equal(pick.units, 1, '有一个会话单元的内容没落地');
  assert.equal(pick.discardedEvents, 2, '本机多出的 2 条事件会被远端整侧覆盖掉，必须报 2');
  assert.equal(pick.sample, '--p--/sess-1');
});

test('F2：整侧取本机 → 对称地报出远端多出的条数（丢 3 条就写 3）', { skip: !zstdAvailable() }, () => {
  const shared = [line('header', 0), line('turn', 1)];
  const local = section([{ rel: REL, data: log(shared) }]);
  const remote = section([{ rel: REL, data: log([...shared, line('turn', 2), line('turn', 3), line('turn', 4)]) }]);

  const pick = summarizeSessionSidePick('local', local, remote);
  assert.equal(pick.kept, 'local');
  assert.equal(pick.discardedEvents, 3);
  assert.equal(pick.units, 1);
});

test('F2：两侧内容一致 → 零丢弃（不制造噪声告警）', { skip: !zstdAvailable() }, () => {
  const body = log([line('header', 0), line('turn', 1)]);
  const pick = summarizeSessionSidePick('remote', section([{ rel: REL, data: body }]), section([{ rel: REL, data: body }]));
  assert.equal(pick.units, 0);
  assert.equal(pick.discardedEvents, 0);
  assert.equal(pick.sample, '');
});

test('F2：只在被弃一侧存在的日志算删除传播，不计入「整侧取丢的条数」', { skip: !zstdAvailable() }, () => {
  const keep = section([{ rel: REL, data: log([line('header', 0)]) }]);
  const gone = '--p--/sess-2/session.jsonl.zstd';
  const local = section([
    { rel: REL, data: log([line('header', 0)]) },
    { rel: gone, data: log([line('header', 0), line('turn', 1), line('turn', 2)]) },
  ]);
  const pick = summarizeSessionSidePick('remote', local, keep);
  assert.equal(pick.units, 0, '远端没有这份日志 → 是跟着删除，不是覆盖');
  assert.equal(pick.discardedEvents, 0);
});

test('F2：解不出的日志只报「内容不同」的单元数，条数不编', () => {
  // 有 zstd 魔数却解不开：真正「读不出内容」的形状（明文会被当一行事件，不算解不出）
  const undecodable = Uint8Array.of(0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x00, 0x00, 0x00);
  const pick = summarizeSessionSidePick(
    'remote',
    section([{ rel: REL, data: undecodable }]),
    section([{ rel: REL, data: undecodable }]),
  );
  assert.equal(pick.units, 1);
  assert.equal(pick.discardedEvents, 0, '解不出就不许给出条数（宁可少说）');
});
