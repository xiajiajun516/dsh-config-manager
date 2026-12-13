/**
 * issue #127：workspaces 分区的记录级合并（`workspace-merge.ts`）单测。
 *
 * 覆盖「为什么不能走通用 JSON 合并」这件事本身：sessionIds 必须取并集（两侧各自挂过会话不该冲突），
 * 其余字段按三方取舍、双侧都改才冲突，单侧删除只在「另一侧未改」时生效。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeWorkspacesSection } from './workspace-merge.ts';
import { merge as mergeSections } from './merge.ts';
import { SectionExporter, packageSectionData } from './section-export.ts';
import { hashSection } from './sync-state.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { WorkspacesAdapter } from '../adapters/workspaces.ts';
import { SessionsAdapter } from '../adapters/sessions.ts';
import { projectKeyOf } from '../core/session-meta.ts';
import { zhMsg } from '../core/messages.ts';
import { createSecretScanner } from '../security/secret-scanner.ts';
import type { SectionData, WorkspaceRecord, WorkspacesSection } from '../schema/types.ts';

function ws(records: WorkspaceRecord[]): WorkspacesSection {
  return { version: 1, workspaces: records };
}

function rec(id: string, path: string, sessionIds: string[], extra: Partial<WorkspaceRecord> = {}): WorkspaceRecord {
  return { id, path, sessionIds, ...extra };
}

function asWs(data: SectionData | undefined): WorkspacesSection {
  assert.ok(data !== undefined, '合并结果必须有载荷');
  return data as WorkspacesSection;
}

test('#127 记录级合并：两侧各自新增的 sessionIds 取并集 → decision=merge（不冲突、不丢归属）', () => {
  const local = ws([rec('w1', 'C:/proj', ['s-local'])]);
  const remote = ws([rec('w1', 'C:/proj', ['s-remote'])]);
  const plan = mergeSections({ workspaces: local }, { workspaces: remote });
  const section = plan.sections[0];
  assert.ok(section !== undefined);
  assert.equal(section.decision, 'merge', '并集必须能自动合并（通用 JSON 合并这里会判 array 冲突）');
  assert.deepEqual(asWs(section.merged).workspaces[0]?.sessionIds, ['s-local', 's-remote'], '本地在前、远端追加');
  assert.ok((section.autoMerged ?? 0) > 0, '自动并入的变更点必须被计数（UI 据此区分「整分区覆盖」）');
});

test('#127 记录级合并：sessionIds 按裸键去重（大小写不同算同一条会话）', () => {
  const out = mergeWorkspacesSection(
    ws([rec('w1', 'C:/proj', ['S1'])]),
    ws([rec('w1', 'C:/proj', ['s1', 's2'])]),
    undefined,
  );
  assert.ok(out !== undefined);
  assert.deepEqual(out.conflicts, []);
  assert.deepEqual(asWs(out.merged).workspaces[0]?.sessionIds, ['S1', 's2']);
});

test('#127 记录级合并：无祖先时只有 sessionIds 不同也能并集（首轮同步不该整分区冲突）', () => {
  const out = mergeWorkspacesSection(
    ws([rec('w1', 'C:/proj', ['s1'])]),
    ws([rec('w1', 'C:/proj', ['s1', 's2'])]),
    undefined,
  );
  assert.ok(out !== undefined);
  assert.deepEqual(out.conflicts, [], '并集不是冲突：两侧都没删没改别人的数据');
  assert.deepEqual(asWs(out.merged).workspaces[0]?.sessionIds, ['s1', 's2']);
});

test('#127 记录级合并：单侧改标题取变更侧；双侧改同一字段 → conflict（点号路径到记录字段）', () => {
  const onlyRemote = mergeWorkspacesSection(
    ws([rec('w1', 'C:/proj', [], { title: 'T' })]),
    ws([rec('w1', 'C:/proj', [], { title: 'T2' })]),
    ws([rec('w1', 'C:/proj', [], { title: 'T' })]),
  );
  assert.ok(onlyRemote !== undefined);
  assert.deepEqual(onlyRemote.conflicts, []);
  assert.equal(asWs(onlyRemote.merged).workspaces[0]?.title, 'T2', '仅远端改了 → 取远端');

  const both = mergeWorkspacesSection(
    ws([rec('w1', 'C:/proj', [], { title: 'mine' })]),
    ws([rec('w1', 'C:/proj', [], { title: 'theirs' })]),
    ws([rec('w1', 'C:/proj', [], { title: 'base' })]),
  );
  assert.ok(both !== undefined);
  assert.equal(both.conflicts.length, 1);
  assert.equal(both.conflicts[0]?.path, 'workspaces.w1.title');
  assert.equal(both.conflicts[0]?.reason, 'both-modified');
});

test('#127 记录级合并：删除语义 —— 一侧删了且另一侧未改才真删；另一侧改过 → modify-delete 冲突', () => {
  const base = rec('w1', 'C:/proj', ['s1'], { title: 'base' });
  const untouched = mergeWorkspacesSection(ws([base]), ws([]), ws([base]));
  assert.ok(untouched !== undefined);
  assert.deepEqual(untouched.conflicts, []);
  assert.deepEqual(asWs(untouched.merged).workspaces, [], '本地未改 → 跟随远端的删除');

  const modified = mergeWorkspacesSection(
    ws([{ ...base, title: 'renamed' }]),
    ws([]),
    ws([base]),
  );
  assert.ok(modified !== undefined);
  assert.equal(modified.conflicts.length, 1);
  assert.equal(modified.conflicts[0]?.path, 'workspaces.w1');
  assert.equal(modified.conflicts[0]?.reason, 'modify-delete');
  assert.equal(asWs(modified.merged).workspaces.length, 1, '有冲突时也不丢记录（交用户裁决）');
});

test('#127 记录级合并：无祖先且只在单侧存在 → 保留（不猜「对方删了」）', () => {
  const out = mergeWorkspacesSection(ws([rec('w1', 'C:/proj', ['s1'])]), ws([]), undefined);
  assert.ok(out !== undefined);
  assert.deepEqual(out.conflicts, []);
  assert.equal(asWs(out.merged).workspaces.length, 1);
});

test('#127 记录级合并：形状不认识 → 返回 undefined（交回通用路径，不另造一套判定）', () => {
  assert.equal(mergeWorkspacesSection({ version: 2 } as unknown as SectionData, ws([]), undefined), undefined);
  assert.equal(mergeWorkspacesSection(ws([]), null as unknown as SectionData, undefined), undefined);
});

/* ---------------- issue #180：分区顶层 archivedSessionIds / pinnedSessionIds ---------------- */

function withArchive(extra: Partial<WorkspacesSection>): WorkspacesSection {
  return { ...ws([rec('w1', 'C:/proj', ['s1', 's2'])]), ...extra };
}

test('#180 现行实现复现：两侧都有归档集时，合并前把顶层两个集合整段丢掉的形态', () => {
  // 这条锁「修复前后必须有差异」：修复前 merged 只有 version + workspaces。
  const out = mergeWorkspacesSection(
    withArchive({ archivedSessionIds: ['s1'] }),
    withArchive({ archivedSessionIds: ['s1', 's7', 's8'] }),
    withArchive({ archivedSessionIds: ['s1'] }),
  );
  assert.ok(out !== undefined);
  const merged = asWs(out.merged);
  assert.deepEqual(merged.archivedSessionIds, ['s1', 's7', 's8'], '远端多归档的 s7/s8 必须进入 merged');
});

test('#180 远端新增归档 → 并集；本地新增归档 → 也保留（两侧都算数）', () => {
  const remoteAdded = mergeWorkspacesSection(
    withArchive({ archivedSessionIds: ['s1'] }),
    withArchive({ archivedSessionIds: ['s1', 's7'] }),
    withArchive({ archivedSessionIds: ['s1'] }),
  );
  assert.ok(remoteAdded !== undefined);
  assert.deepEqual(asWs(remoteAdded.merged).archivedSessionIds, ['s1', 's7']);

  const localAdded = mergeWorkspacesSection(
    withArchive({ archivedSessionIds: ['s1', 's9'] }),
    withArchive({ archivedSessionIds: ['s1'] }),
    withArchive({ archivedSessionIds: ['s1'] }),
  );
  assert.ok(localAdded !== undefined);
  assert.deepEqual(asWs(localAdded.merged).archivedSessionIds, ['s1', 's9'], '本地在前、顺序稳定');
});

test('#180 无祖先（首轮建基线）→ 仍取并集，且不产生冲突', () => {
  const out = mergeWorkspacesSection(
    withArchive({ archivedSessionIds: ['s1'] }),
    withArchive({ archivedSessionIds: ['s1', 's7', 's8'] }),
    undefined,
  );
  assert.ok(out !== undefined);
  assert.deepEqual(out.conflicts, [], '并集不是冲突：没有谁删了谁的数据');
  assert.deepEqual(asWs(out.merged).archivedSessionIds, ['s1', 's7', 's8']);
});

test('#180 两侧都读不到 → 不出字段（读不到 ≠ 空集，绝不替用户「对齐成空」）', () => {
  const out = mergeWorkspacesSection(ws([rec('w1', 'C:/proj', ['s1'])]), ws([rec('w1', 'C:/proj', ['s1'])]), undefined);
  assert.ok(out !== undefined);
  const merged = asWs(out.merged);
  assert.equal(Object.hasOwn(merged, 'archivedSessionIds'), false);
  assert.equal(Object.hasOwn(merged, 'pinnedSessionIds'), false);
});

test('#180 只有一侧读得到 → 如实取那一侧（另一侧是旧包，不是「空归档」）', () => {
  const out = mergeWorkspacesSection(
    withArchive({}),
    withArchive({ archivedSessionIds: ['s1', 's7'] }),
    undefined,
  );
  assert.ok(out !== undefined);
  assert.deepEqual(asWs(out.merged).archivedSessionIds, ['s1', 's7'], '本地读不到时不得把远端归档抹成空');
});

test('#180 置顶集同款并集；按裸 id 去重（大小写不同算同一条会话）', () => {
  const out = mergeWorkspacesSection(
    withArchive({ pinnedSessionIds: ['S1'] }),
    withArchive({ pinnedSessionIds: ['s1', 's7'] }),
    withArchive({ pinnedSessionIds: ['s1'] }),
  );
  assert.ok(out !== undefined);
  assert.deepEqual(asWs(out.merged).pinnedSessionIds, ['S1', 's7']);
});

test('#180 顶层集合的并入计入 mergePoints（UI 据此不把「整分区覆盖」算成零改动）', () => {
  const out = mergeWorkspacesSection(
    withArchive({ archivedSessionIds: ['s1'] }),
    withArchive({ archivedSessionIds: ['s1', 's7'] }),
    withArchive({ archivedSessionIds: ['s1'] }),
  );
  assert.ok(out !== undefined);
  assert.ok(out.mergePoints > 0, '远端多出来的归档属于自动并入，必须计数');
});

test('#180 走通用合并入口：并集不判冲突，落地后目标机能读到归档集', () => {
  const plan = mergeSections(
    { workspaces: withArchive({ archivedSessionIds: ['s1'] }) },
    { workspaces: withArchive({ archivedSessionIds: ['s1', 's7', 's8'] }) },
  );
  const section = plan.sections[0];
  assert.ok(section !== undefined);
  // 并集结果恰好等于远端载荷时，merge.ts 会把它表达成 useRemote（等价结论，见 merge.ts:394）；
  // 关键是绝不能被通用 JSON 合并判成 array 冲突。
  assert.notEqual(section.decision, 'conflict', '并集不是冲突');
  assert.deepEqual(asWs(section.merged).archivedSessionIds, ['s1', 's7', 's8']);
});

test('#180 形状不对的字段（非数组）按「读不到」处理，不抛错也不伪造空集', () => {
  const out = mergeWorkspacesSection(
    { version: 1, workspaces: [rec('w1', 'C:/proj', ['s1'])], archivedSessionIds: 'oops' } as unknown as SectionData,
    { version: 1, workspaces: [rec('w1', 'C:/proj', ['s1'])], archivedSessionIds: ['s1', 's7'] } as unknown as SectionData,
    undefined,
  );
  assert.ok(out !== undefined);
  assert.deepEqual(asWs(out.merged).archivedSessionIds, ['s1', 's7'], '坏值当读不到，取读得到的那侧');
});

/* ---------------- 同步导出侧 workspaces ↔ sessions 归属自洽 ---------------- */

async function setupSectionExportEnv() {
  const wsPath = '/home/alice/proj';
  const key = projectKeyOf(wsPath);
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-1', {
    id: 'ws-1',
    path: wsPath,
    title: 'Proj',
    sessionIds: [],
  });
  await ctx.fs.writeFile(
    `sessions/${key}/session-aaa/session.v3.jsonl.zstd`,
    new TextEncoder().encode('fake-zstd-payload'),
  );
  const workspaces = new WorkspacesAdapter();
  const sessions = new SessionsAdapter();
  const scanner = createSecretScanner();
  const env = {
    ctx,
    adapters: [workspaces, sessions],
    scanner,
    cache: null,
    msg: zhMsg,
  };
  return { env, workspaces, sessions, scanner };
}

test('SectionExporter: pushSections 同时带 sessions + workspaces 时自动补声明 workspaces.sessionIds', async () => {
  const { env, workspaces, sessions } = await setupSectionExportEnv();
  const exporter = new SectionExporter(env);
  const res = await exporter.pushSections([workspaces, sessions], { includeSecrets: false });
  const section = res.sections.workspaces as WorkspacesSection | undefined;
  assert.ok(section);
  assert.deepEqual(section.workspaces[0]?.sessionIds, ['session-aaa']);
});

test('SectionExporter: 仅导出 workspaces（不含 sessions）时不修改 sessionIds', async () => {
  const { env, workspaces } = await setupSectionExportEnv();
  const exporter = new SectionExporter(env);
  const res = await exporter.pushSections([workspaces], { includeSecrets: false });
  const section = res.sections.workspaces as WorkspacesSection | undefined;
  assert.ok(section);
  assert.deepEqual(section.workspaces[0]?.sessionIds, []);
});

test('SectionExporter: pushSections / localSections / appliedSections / forBaseline 四出口 workspaces hash 完全同源', async () => {
  const { env, workspaces, sessions, scanner } = await setupSectionExportEnv();
  const pushed = await new SectionExporter(env).pushSections([workspaces, sessions], { includeSecrets: false });
  const local = await new SectionExporter(env).localSections(new Set(['workspaces', 'sessions']));
  const applied = await new SectionExporter(env).appliedSections(['workspaces', 'sessions']);
  const baselineSection = await new SectionExporter(env).forBaseline(workspaces, undefined, true);
  const baselineData = packageSectionData({
    adapter: workspaces,
    data: baselineSection.data as SectionData,
    includeSecrets: false,
    scanner,
  }).data;

  assert.ok(pushed.sections.workspaces);
  assert.ok(local.sections.workspaces);
  assert.ok(applied?.workspaces);
  assert.deepEqual((pushed.sections.workspaces as WorkspacesSection).workspaces[0]?.sessionIds, ['session-aaa']);
  assert.deepEqual((baselineData as WorkspacesSection).workspaces[0]?.sessionIds, ['session-aaa']);

  const pushedHash = hashSection(pushed.sections.workspaces);
  assert.equal(hashSection(local.sections.workspaces), pushedHash, 'localSections 必须与 pushSections 同 hash');
  assert.equal(hashSection(applied.workspaces), pushedHash, 'appliedSections 必须与 pushSections 同 hash');
  assert.equal(hashSection(baselineData), pushedHash, 'forBaseline（hasLocalChanges 口径）必须与 pushSections 同 hash');
});
