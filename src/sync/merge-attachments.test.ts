/**
 * A11（计划 2026-11-28-sync-attachments §6）：内容寻址分区（attachments）的合并规则。
 *
 * 判据（D6）：ⓠ 段在**形状闸门之后、①/② 之前**，按 relativePath 逐文件**并集**：
 *  - 双侧字节相同 ⇒ skip（不进 autoApply）；
 *  - 一侧缺 ⇒ 缺侧按空集，ancestor 不参与（keepLocal / useRemote，都带 merged）；
 *  - 双侧都在 ⇒ 形态校验后并集，同路径两份不同字节**直接冲突**（noThreeWay，reason='binary'）；
 *  - 不传播删除（祖先里有、一侧删了 ⇒ 并集仍保留）；
 *  - 非内容寻址分区与形态闸门的行为不变（:374-380 的形态互换冲突必须还在）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { merge } from './merge.ts';
import type { MergeSectionResult } from './merge.ts';
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { sha256Hex } from '../utils/hashing.ts';

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf8'));

/** 附件相对路径的真实形态（内容哈希内嵌在路径里）。 */
const objectPath = (body: string): string => `v1/file-objects/${sha256Hex(bytesOf(body))}`;

/** 构造 attachments 分区；`contentHash` 默认自证 sha256，可显式改写以测「hashSection 不看 contentHash」。 */
function att(bodies: string[], contentHash?: string): FilesSection {
  return {
    version: 1,
    files: bodies.map((body) => {
      const data = bytesOf(body);
      return { relativePath: objectPath(body), data, contentHash: contentHash ?? sha256Hex(data) };
    }),
  };
}

function section(result: { sections: MergeSectionResult[] }, id: SectionId = 'attachments'): MergeSectionResult {
  const found = result.sections.find((s) => s.id === id);
  assert.notEqual(found, undefined, `合并结果里必须有分区 ${id}`);
  return found!;
}

const pathsOf = (data: SectionData | undefined): string[] =>
  (data as FilesSection).files.map((f) => f.relativePath).sort();

/**
 * 照抄 `sync-engine.ts` 的 applyMergeResolutions split 口径（:1830-1836）：
 * 'skip' 先进 skipped（**早于** merged 判定）⇒ 没有 merged 也不会被当 pendingConflict。
 */
function split(results: MergeSectionResult[]): { autoApply: MergeSectionResult[]; skipped: MergeSectionResult[] } {
  const autoApply: MergeSectionResult[] = [];
  const skipped: MergeSectionResult[] = [];
  for (const s of results) {
    if (s.decision === 'skip') { skipped.push(s); continue; }
    if (s.decision === 'conflict' || s.merged === undefined) continue;
    autoApply.push(s);
  }
  return { autoApply, skipped };
}

const EMPTY: FilesSection = { version: 1, files: [] };

/* ---------- 并集语义 ---------- */

test('A11：同一分区两路径各缺一份（无祖先）⇒ 并集后两份都在，decision=merge 且 autoMerged 计数', () => {
  const local = att(['local-only-object']);
  const remote = att(['remote-only-object']);
  const res = section(merge({ attachments: local }, { attachments: remote }));
  assert.equal(res.decision, 'merge', '无祖先也必须并集，不得整分区冲突');
  assert.deepEqual(res.conflicts, []);
  assert.deepEqual(pathsOf(res.merged), pathsOf({ ...local, files: [...local.files, ...remote.files] } as FilesSection));
  assert.equal(res.autoMerged, 2, '两侧各 1 个纯新增对象 ⇒ 2 个合并点');
  assert.equal(typeof res.autoMerged, 'number', 'merge 决策必须显式给 autoMerged（0 也要给）');
});

test('A11：N+M 同源 —— 本机 1 个独有 + 对端 2 个独有 ⇒ autoMerged=3 且文件数=3', () => {
  const local = att(['mine-1']);
  const remote = att(['theirs-1', 'theirs-2']);
  const res = section(merge({ attachments: local }, { attachments: remote }));
  assert.equal(res.decision, 'merge');
  assert.equal(res.autoMerged, 3);
  assert.equal((res.merged as FilesSection).files.length, 3);
  assert.deepEqual(res.conflicts, []);
});

test('A11：远端缺分区 + 本机有 ⇒ keepLocal，merged 含全部本地对象', () => {
  const local = att(['keep-1', 'keep-2']);
  const res = section(merge({ attachments: local }, {}));
  assert.equal(res.decision, 'keepLocal', '缺分区 = 空集，不是「远端删了」');
  assert.deepEqual(res.conflicts, []);
  assert.deepEqual(pathsOf(res.merged), pathsOf(local), 'merged 必须是完整的本地分区');
});

test('A11：本机缺分区 + 远端有 ⇒ useRemote，merged 是完整远端分区', () => {
  const remote = att(['take-1', 'take-2']);
  const res = section(merge({}, { attachments: remote }));
  assert.equal(res.decision, 'useRemote');
  assert.deepEqual(res.conflicts, []);
  assert.deepEqual(pathsOf(res.merged), pathsOf(remote));
});

test('A11（补充 1 / RT-33）：本机缺、远端与祖先**都有** ⇒ useRemote，共享对象一个不丢', () => {
  const remote = att(['kept-1', 'kept-2']);
  const ancestor = att(['kept-1', 'kept-2']);
  const res = section(merge({}, { attachments: remote }, { attachments: ancestor }));
  assert.equal(res.decision, 'useRemote', '本机缺 ≠ 删除：远端与祖先都有时必须原样取远端');
  assert.deepEqual(res.conflicts, []);
  assert.deepEqual(pathsOf(res.merged), pathsOf(remote), 'merged 必须是完整远端分区（不是空集）');
  assert.equal(
    pathsOf(res.merged).includes(objectPath('kept-1')),
    true,
    'RT-33：祖先与远端都有的对象不得因为本机缺分区而丢',
  );
});

test('A11：稳态 —— 祖先有分区、本机新增 1 个对象、远端缺 ⇒ 仍 keepLocal（不是 skip）', () => {
  const ancestor = att(['old']);
  const local = att(['old', 'new-one']);
  const res = section(merge({ attachments: local }, {}, { attachments: ancestor }));
  assert.equal(res.decision, 'keepLocal');
  assert.deepEqual(pathsOf(res.merged), pathsOf(local));
  assert.deepEqual(res.conflicts, []);
});

test('A11：本机与祖先一致、远端缺 ⇒ 仍 keepLocal（ⓠ 在 ① 之前：不得退化成 skip）', () => {
  const ancestor = att(['unchanged']);
  const local = att(['unchanged']);
  const res = section(merge({ attachments: local }, {}, { attachments: ancestor }));
  assert.equal(res.decision, 'keepLocal', '远端缺分区不是删除语义 ⇒ 本地内容必须留在包里');
  assert.deepEqual(pathsOf(res.merged), pathsOf(local));
});

test('A11：混版本回归 —— 老设备（无 attachments 快照）覆盖远端后，新设备 merge 无冲突', () => {
  // 老设备的快照里根本没有 attachments 分区（也没有祖先）；远端 = 这份老快照
  const localNew = att(['brand-new-object']);
  const first = section(merge({ attachments: localNew }, {}));
  assert.equal(first.decision, 'keepLocal');
  assert.deepEqual(first.conflicts, [], '混版本首轮不得报冲突');
  // 反向：本机是老的（无该分区），远端已有 attachments ⇒ 采用远端，不丢附件
  const remoteNew = att(['from-newer-device']);
  const second = section(merge({}, { attachments: remoteNew }));
  assert.equal(second.decision, 'useRemote');
  assert.deepEqual(second.conflicts, []);
  assert.deepEqual(pathsOf(second.merged), pathsOf(remoteNew));
});

/* ---------- 不传播删除 ---------- */

test('A11：不传播删除 ① 本机删了某对象、远端仍在（祖先也有）⇒ 该对象保留在合并结果里', () => {
  const ancestor = att(['will-be-deleted', 'shared']);
  const local = att(['shared']);
  const remote = att(['will-be-deleted', 'shared']);
  const res = section(merge({ attachments: local }, { attachments: remote }, { attachments: ancestor }));
  const kept = pathsOf(res.merged);
  assert.ok(kept.includes(objectPath('will-be-deleted')), 'attachments 不传播删除：一侧删了、另一侧还在 ⇒ 保留');
  assert.deepEqual(res.conflicts, []);
});

test('A11：不传播删除 ② 远端删了某对象、本机仍在 ⇒ 该对象保留（keepLocal/merge 不得丢）', () => {
  const ancestor = att(['remote-deleted', 'shared']);
  const local = att(['remote-deleted', 'shared']);
  const remote = att(['shared']);
  const res = section(merge({ attachments: local }, { attachments: remote }, { attachments: ancestor }));
  const kept = pathsOf(res.merged);
  assert.ok(kept.includes(objectPath('remote-deleted')), 'attachments 不传播删除：远端删了、本机还在 ⇒ 保留');
  assert.deepEqual(res.conflicts, []);
});

/* ---------- 禁三方合并 ---------- */

test('A11：禁三方合并 —— 同路径两份不同文本（文本三方本来能合并）⇒ conflict/binary/未尝试', () => {
  const base = 'line-1\nline-2\n';
  const mine = 'line-1\nline-2\nline-mine\n';
  const theirs = 'line-1\nline-2\nline-theirs\n';
  const path = objectPath(base);
  const mk = (text: string): FilesSection => ({
    version: 1,
    files: [{ relativePath: path, data: bytesOf(text), contentHash: sha256Hex(bytesOf(text)) }],
  });
  const res = section(merge({ attachments: mk(mine) }, { attachments: mk(theirs) }, { attachments: mk(base) }));
  assert.equal(res.decision, 'conflict', '同路径两份不同字节必须直接冲突');
  assert.equal(res.merged, undefined, 'conflict 不得伪造 merged（否则引擎会当自动落地）');
  assert.equal(res.conflicts.length, 1);
  const c = res.conflicts[0]!;
  assert.equal(c.kind, 'file');
  assert.equal(c.reason, 'binary', 'reason 必须是 binary（不是 both-modified：根本没尝试合并）');
  assert.equal(c.autoMergeAttempted, false, 'autoMergeAttempted 必须如实报 false');
  assert.equal(c.path, path);
  assert.deepEqual(Buffer.from(c.local as Uint8Array), Buffer.from(bytesOf(mine)));
  assert.deepEqual(Buffer.from(c.remote as Uint8Array), Buffer.from(bytesOf(theirs)));
});

/* ---------- 相同字节 ---------- */

test('A11：两侧字节相同 ⇒ skip，且（照引擎口径）进 skipped 不进 autoApply', () => {
  const same = att(['identical-1', 'identical-2']);
  const plan = merge({ attachments: same }, { attachments: att(['identical-1', 'identical-2']) });
  const res = section(plan);
  assert.equal(res.decision, 'skip');
  assert.equal(res.merged, undefined, 'skip 不需要 merged（引擎在 merged 判定之前就分流 skip）');
  assert.deepEqual(res.conflicts, []);
  const { autoApply, skipped } = split(plan.sections);
  assert.equal(autoApply.length, 0, '无变化的附件不得进 autoApply（否则每轮都真应用一次）');
  assert.equal(skipped.length, 1);
});

test('A11：字节相同但 contentHash 被改写 ⇒ merge 仍 skip（hashSection 不含 contentHash；坏 hash 在读回阶段才炸）', () => {
  const local = att(['same-bytes'], 'deadbeef'.repeat(8));
  const remote = att(['same-bytes']);
  const plan = merge({ attachments: local }, { attachments: remote });
  const res = section(plan);
  assert.equal(res.decision, 'skip', 'contentHash 不在 hashSection 里 ⇒ 字节相同即无变化');
  assert.equal(split(plan.sections).autoApply.length, 0);
});

/* ---------- 形态闸门与既有回归 ---------- */

test('A11：远端 attachments 形态畸形（{version:2,files:"x"}）⇒ conflict(reason=section)，不抛', () => {
  const local = att(['valid-object']);
  const remote = { version: 2, files: 'x' } as unknown as SectionData;
  const res = section(merge({ attachments: local }, { attachments: remote }));
  assert.equal(res.decision, 'conflict');
  assert.equal(res.merged, undefined);
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0]!.reason, 'section');
  assert.equal(res.conflicts[0]!.path, '$');
  assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
  assert.equal(res.conflicts[0]!.ancestor, undefined, 'ⓠ 的形态冲突不带祖先（attachments 无祖先语义）');
});

test('A11（AUD-S1）：本机缺 + 远端畸形 + 祖先在 ⇒ conflict(reason=section)，不得原样 useRemote', () => {
  const remote = { version: 2, files: 'x' } as unknown as SectionData;
  const res = section(merge({}, { attachments: remote }, { attachments: att(['anc-object']) }));
  assert.equal(res.decision, 'conflict', '单侧在场也必须过形态闸门');
  assert.equal(res.merged, undefined, '不得把畸形数据当 merged 带进合并计划（否则下游才失败）');
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0]!.reason, 'section');
  assert.equal(res.conflicts[0]!.path, '$');
  assert.equal(res.conflicts[0]!.kind, 'key');
  assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
  assert.equal(res.conflicts[0]!.local, undefined);
  assert.equal(res.conflicts[0]!.remote, remote, '冲突必须留下畸形载荷原件，供 UI 展示/排查');
  assert.equal(res.conflicts[0]!.ancestor, undefined);
});

test('A11（AUD-S1）：本机畸形 + 远端缺 ⇒ conflict(reason=section)，不得原样 keepLocal', () => {
  const local = { version: 1, files: {} } as unknown as SectionData;
  const res = section(merge({ attachments: local }, {}));
  assert.equal(res.decision, 'conflict', '单侧在场也必须过形态闸门');
  assert.equal(res.merged, undefined, '不得把畸形数据当 merged 带进合并计划（否则下游才失败）');
  assert.equal(res.conflicts[0]!.reason, 'section');
  assert.equal(res.conflicts[0]!.path, '$');
  assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
  assert.equal(res.conflicts[0]!.local, local);
  assert.equal(res.conflicts[0]!.remote, undefined);
});

test('A11：非内容寻址分区回归 —— workspaces 形态互换仍报 conflict(reason=section)（:374-380 未被删除）', () => {
  const localWorkspaces = { version: 1, sessionIds: {} } as unknown as SectionData;
  const remoteWorkspaces = { version: 1, files: [] } as unknown as SectionData;
  const res = section(merge({ workspaces: localWorkspaces }, { workspaces: remoteWorkspaces }), 'workspaces');
  assert.equal(res.decision, 'conflict');
  assert.equal(res.conflicts[0]!.reason, 'section');
});

test('A11：attachments 无祖先也不得整分区冲突（ⓠ 必须早于 ③ 的 no-ancestor 闸门）', () => {
  const local = att(['a-1']);
  const remote = att(['b-1', 'b-2']);
  const res = section(merge({ attachments: local }, { attachments: remote }));
  assert.equal(res.decision, 'merge', '有祖先闸门时这里会是 no-ancestor 冲突');
  assert.equal(res.conflicts.length, 0);
});

test('A11：双侧都是空分区但被显式声明 ⇒ skip（空集不是删除指令）', () => {
  const res = section(merge({ attachments: EMPTY }, { attachments: EMPTY }));
  assert.equal(res.decision, 'skip');
  assert.deepEqual(res.conflicts, []);
});

/**
 * AUD-E6：双缺（本机与远端都没有该分区）必须是 skip，**绝不能**掉进形态闸门变成 reason:'section'
 * 的整分区冲突。
 *
 * 形态闸门 `isFilesSectionData(lData ?? rData)` 对「两侧都缺」判 false，所以 ⓠ 里专门有一行
 * `if (lData === undefined && rData === undefined) return skip`。当前实现下那一行与「双侧字节相同 ⇒
 * skip」等价（两侧都缺 ⇒ computeHashes 两侧都是 undefined ⇒ h.local === h.remote），因此行为级测试
 * 无法分辨是哪一行生效 —— 它钉住的是**契约**（双缺 ⇒ skip、无冲突、不进 autoApply），而不是行号。
 * 这也是它存在的意义：让「双缺不是冲突」由显式分支承担，不依赖上一行的巧合。
 */
test('A11（AUD-E6）：三方都没有 attachments ⇒ 结果里不凭空造出该分区，更没有冲突', () => {
  const res = merge({}, {});
  assert.deepEqual(res.sections, [], '三个快照都空 ⇒ 无分区行（无行 = 无决策，不是冲突）');
  const { autoApply, skipped } = split(res.sections);
  assert.deepEqual([...autoApply, ...skipped], []);
});

test('A11（AUD-E6）：祖先带着 attachments（id 因此进并集）、两侧都缺 ⇒ skip，不是 conflict', () => {
  // 这是「双缺形态真正走进 ⓠ」的唯一可达路径：id 由祖先带入 unionSectionIds，而 lData/rData 都缺。
  const ancestor = att(['a-1']);
  const res = section(merge({}, {}, { attachments: ancestor }));
  assert.equal(res.decision, 'skip', '双缺 ⇒ skip；形态闸门只该看在场侧，不该判 section 冲突');
  // 冲突列表为空是这条判据的核心（形态闸门误判时这里会是 reason:'section' 的那一条）。
  assert.equal(res.conflicts.length, 0);
  assert.deepEqual(res.conflicts, []);
  assert.equal(res.merged, undefined, 'skip 不带 merged（引擎在 merged 判定之前就分流 skip）');
  const { autoApply } = split([res]);
  assert.deepEqual(autoApply, [], 'skip 不进 autoApply');
});

/**
 * AUD-S5：**条目级**畸形的 5 种实测形态（审计探针只 import 本仓 merge.ts）。
 *
 * 这些值在分区层面看着合法（`version===1 && Array.isArray(files)`），所以 ⓪ 形状闸门与 ⓠ 的
 * `isFilesSectionData` 都放行；真正炸的是 `merge()` 入口的 `computeHashes → hashSection`，
 * 它逐项解引用 `f.relativePath` / `f.data`（sync-state.ts:181-185）⇒ TypeError ⇒ **整轮合并异常**，
 * 与 D6「远端载荷不可信，畸形值必须变冲突」相反。修法是在算哈希之前做条目级校验（merge.ts
 * 的 `hasMalformedFiles`），这里逐条钉住。
 */
const MALFORMED_ENTRY_CASES: Array<{ label: string; files: unknown[] }> = [
  { label: 'files:[null]', files: [null] },
  { label: 'files:[{}]', files: [{}] },
  { label: 'files:[1]', files: [1] },
  { label: "files:[{relativePath:'a'}]（缺 data）", files: [{ relativePath: 'a' }] },
  { label: "files:[{relativePath:'a',data:null}]", files: [{ relativePath: 'a', data: null }] },
];

for (const malformed of MALFORMED_ENTRY_CASES) {
  test(`A11（AUD-S5）：远端条目级畸形 ${malformed.label} ⇒ conflict(reason=section)，绝不抛`, () => {
    const bad = { version: 1, files: malformed.files } as unknown as SectionData;
    // 本机侧合法：若没有条目级闸门，这里会先抛 TypeError（不抛本身就是断言）
    const res = section(merge({ attachments: att(['ok-1']) }, { attachments: bad }));
    assert.equal(res.decision, 'conflict');
    assert.equal(res.merged, undefined, '不得把畸形侧原样带进合并计划');
    assert.equal(res.conflicts.length, 1);
    assert.equal(res.conflicts[0]!.reason, 'section');
    assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
    assert.equal(res.conflicts[0]!.path, '$');
    assert.deepEqual((res.conflicts[0]!.remote as { files: unknown[] }).files, malformed.files, '冲突里带原始远端值供裁决');
  });
}

/**
 * AUD-S5 收口：`hasMalformedFiles` 对**全部** files 分区生效（不只 content-addressed）。这两条钉住
 * `sessions`（真实形态 `--p--/<unit>/<file>`，且 `data:null`）：若将来有人把入口闸门收窄成只查
 * `CONTENT_ADDRESSED_SECTIONS`，它们会先红 —— 而那种收窄会让 sessions 的畸形条目重新在
 * `computeHashes → hashSection` 里抛成整轮异常。
 */
test('A11（AUD-S5）：sessions 条目级畸形（data:null）⇒ conflict(section)，不抛', () => {
  const good = { version: 1, files: [{ relativePath: '--p--/s/f', data: bytesOf('one'), contentHash: sha256Hex(bytesOf('one')) }] };
  const bad = { version: 1, files: [{ relativePath: '--p--/s/f', data: null }] } as unknown as SectionData;
  const res = section(merge({ sessions: good } as Record<string, SectionData>, { sessions: bad }), 'sessions');
  assert.equal(res.decision, 'conflict');
  assert.equal(res.conflicts[0]!.reason, 'section');
  assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
});

test('A11（AUD-S5）：sessions 条目级畸形（files:[null]）⇒ conflict(section)，不抛', () => {
  const good = { version: 1, files: [{ relativePath: '--p--/s/f', data: bytesOf('two'), contentHash: sha256Hex(bytesOf('two')) }] };
  const bad = { version: 1, files: [null] } as unknown as SectionData;
  const res = section(merge({ sessions: good } as Record<string, SectionData>, { sessions: bad }), 'sessions');
  assert.equal(res.decision, 'conflict');
  assert.equal(res.conflicts[0]!.reason, 'section');
});

test('A11（AUD-S5）：本机条目级畸形、远端正常 ⇒ 也是 conflict，不是 useRemote', () => {
  const bad = { version: 1, files: [{ relativePath: 'a', data: null }] } as unknown as SectionData;
  const res = section(merge({ attachments: bad }, { attachments: att(['remote-1']) }));
  assert.equal(res.decision, 'conflict', '本机畸形同样不能静默采用（含 useRemote/keepLocal）');
  assert.equal(res.conflicts[0]!.reason, 'section');
  assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
});

test('A11（ADV-6）：双侧同畸形 ⇒ skip（同一份坏数据不该永久占住待裁决面）', () => {
  const bad = { version: 1, files: [null] } as unknown as SectionData;
  const res = section(merge({ attachments: bad }, { attachments: bad }));
  assert.equal(res.decision, 'skip', '两侧字节相同 ⇒ 无事可做（conflict 只会给用户一个无解选项）');
  assert.equal(res.conflicts.length, 0);
  assert.equal(res.merged, undefined, 'skip 不带 merged（引擎 split 先分流 skip，见 sync-engine.ts:1830-1836）');
});

test('A11（ADV-6）：双侧畸形但内容不同 ⇒ 仍 conflict(section)', () => {
  const one = { version: 1, files: [null] } as unknown as SectionData;
  const two = { version: 1, files: [{ relativePath: 'a' }] } as unknown as SectionData;
  const res = section(merge({ attachments: one }, { attachments: two }));
  assert.equal(res.decision, 'conflict', '两侧不同 ⇒ 必须由人裁决，不能猜');
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0]!.reason, 'section');
  assert.equal(res.conflicts[0]!.autoMergeAttempted, false);
});

test('A11（AUD-S5）：祖先侧条目级畸形 ⇒ 当「无祖先」降级，不抛也不整分区冲突', () => {
  const badAncestor = { version: 1, files: [{ relativePath: 'a' }] } as unknown as SectionData;
  const res = section(
    merge({ attachments: att(['l-1']) }, { attachments: att(['r-1']) }, { attachments: badAncestor }),
  );
  // 两侧都合法 ⇒ 走并集语义；祖先被降级成 undefined，但不影响并集
  assert.equal(res.decision, 'merge');
  assert.deepEqual(pathsOf(res.merged), [objectPath('l-1'), objectPath('r-1')].sort());
});


