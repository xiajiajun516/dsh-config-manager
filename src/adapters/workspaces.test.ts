/**
 * workspaces adapter 测试：绝对路径导出、Create/Skip/Conflict + PathMapping 项、
 * applyItem 写 record（PathMapper 先行后的映射数据）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspacesAdapter, isCreatableWorkspacePath, isSystemReservedPath, SYSTEM_RESERVED_RULE } from './workspaces.ts';
import { SessionsAdapter } from './sessions.ts';
import { makeContext, makeImportContext } from './test-helpers.ts';
import { applyPrefixMappings } from '../utils/paths.ts';
import { projectKeyOf } from '../core/session-select.ts';
import type { WorkspaceRecord, WorkspacesSection } from '../schema/types.ts';
import type { PlanItem } from '../core/types.ts';

test('workspaces: 导出 records（含绝对路径）', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.workspace.records.set('ws-ops', {
    id: 'ws-ops', path: 'C:\\Users\\alice\\projects\\ops', title: 'OpsFlow', sessionIds: [],
  });
  const adapter = new WorkspacesAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal(out.data.workspaces.length, 1);
  assert.equal(out.data.workspaces[0]?.path, 'C:\\Users\\alice\\projects\\ops');
  assert.equal(out.counts.workspaces, 1);
  const v = await adapter.validate(out.data);
  assert.equal(v.valid, true);
});

test('workspaces: analyzeImport 生成 Create + PathMapping（绝对路径）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.workspace.records.set('ws-ops', {
    id: 'ws-ops', path: 'C:\\Users\\alice\\projects\\ops', title: 'OpsFlow', sessionIds: [],
  });
  const adapter = new WorkspacesAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['workspaces', exported.data]]);

  const dst = makeContext('linux', '/home/bob');
  const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
  assert.equal(items.length, 2);
  const create = items.find((i) => i.id === 'workspace:ws-ops');
  const pathItem = items.find((i) => i.id === 'workspace:ws-ops:path');
  assert.equal(create?.kind, 'Create');
  assert.equal(pathItem?.kind, 'PathMapping');
  assert.deepEqual(pathItem?.pathMapping?.appliesTo, ['workspaces']);
  assert.equal(pathItem?.pathMapping?.oldPrefix, 'C:\\Users\\alice\\projects\\ops');
});

test('workspaces: applyItem 写入映射后数据（PathMapper 先行）', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.workspace.records.set('ws-ops', {
    id: 'ws-ops', path: 'C:\\Users\\alice\\projects\\ops', title: 'OpsFlow', sessionIds: [],
  });
  const adapter = new WorkspacesAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });

  // 模拟 PathMapper：把映射应用到 sections
  const mappedData = applyPrefixMappings(exported.data, [
    { oldPrefix: 'C:\\Users\\alice', newPrefix: '/home/bob', appliesTo: ['workspaces'] },
  ]) as WorkspacesSection;
  assert.equal(mappedData.workspaces[0]?.path, '/home/bob/projects/ops');

  const sections = new Map([['workspaces', mappedData]]);
  const dst = makeContext('linux', '/home/bob');
  const items = await adapter.analyzeImport(mappedData, makeImportContext(dst, sections));
  const create = items.find((i) => i.id === 'workspace:ws-ops') as PlanItem;
  const r = await adapter.applyItem(create, makeImportContext(dst, sections));
  assert.equal(r.ok, true);
  const rec = dst.workspace.records.get('ws-ops');
  assert.ok(rec);
  assert.equal(rec.path, '/home/bob/projects/ops', '写入的是映射后路径');

  // PathMapping 项 applyItem 无副作用
  const pathItem = items.find((i) => i.id === 'workspace:ws-ops:path') as PlanItem;
  const r2 = await adapter.applyItem(pathItem, makeImportContext(dst, sections));
  assert.equal(r2.ok, true);

  // 幂等
  const items2 = await adapter.analyzeImport(mappedData, makeImportContext(dst, sections));
  assert.equal(items2.find((i) => i.id === 'workspace:ws-ops')?.kind, 'Skip');
});

test('workspaces: applyItem 写入失败（路径 realpath ENOENT）→ warning 非致命，不抛错', async () => {
  const src = makeContext('win32', 'C:\\Users\\alice');
  src.workspace.records.set('ws-ops', {
    id: 'ws-ops', path: 'C:\\Users\\alice\\projects\\ops', title: 'OpsFlow', sessionIds: [],
  });
  const adapter = new WorkspacesAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const sections = new Map([['workspaces', exported.data]]);
  const dst = makeContext('linux', '/home/bob');
  // 模拟目标端工作区服务对不存在路径 realpath 失败（dsh-workspace 真实行为）
  const original = dst.workspace.writeRecord.bind(dst.workspace);
  dst.workspace.writeRecord = async () => {
    throw new Error("ENOENT: no such file or directory, realpath '/home/bob/projects/ops'");
  };
  try {
    const items = await adapter.analyzeImport(exported.data, makeImportContext(dst, sections));
    const create = items.find((i) => i.id === 'workspace:ws-ops') as PlanItem;
    const r = await adapter.applyItem(create, makeImportContext(dst, sections));
    assert.equal(r.ok, false, '写入失败');
    assert.equal(r.warning, true, '应为非致命警告（§34.17：不拖垮整体导入）');
    assert.match(r.message ?? '', /未能写入|realpath/);
  } finally {
    dst.workspace.writeRecord = original;
  }
});

test('isCreatableWorkspacePath：完全限定 + 拒绝 .. （路径来自备份，按不可信输入处理）', () => {
  assert.equal(isCreatableWorkspacePath('C:\\Users\\alice\\ops', 'win32'), true);
  assert.equal(isCreatableWorkspacePath('C:/Users/alice/ops', 'win32'), true);
  assert.equal(isCreatableWorkspacePath('C:ops', 'win32'), false, '驱动器相对路径不是完全限定');
  assert.equal(isCreatableWorkspacePath('/home/bob/ops', 'win32'), false);
  assert.equal(isCreatableWorkspacePath('/home/bob/ops', 'linux'), true);
  assert.equal(isCreatableWorkspacePath('C:\\Users\\alice', 'linux'), false);
  assert.equal(isCreatableWorkspacePath('ops', 'linux'), false, '相对路径会跟随进程 cwd');
  assert.equal(isCreatableWorkspacePath('C:\\a\\..\\b', 'win32'), false);
  assert.equal(isCreatableWorkspacePath('/home/bob/../evil', 'linux'), false);
  assert.equal(isCreatableWorkspacePath('', 'linux'), false);
});

/** 用一条指定记录构造导入上下文（绕过导出，便于直接测 applyItem 的边界）。 */
function ctxWithRecord(dst: ReturnType<typeof makeContext>, rec: WorkspaceRecord, sessions?: unknown) {
  const sections = new Map<string, unknown>([['workspaces', { version: 1, workspaces: [rec] }]]);
  // issue #45 ③：可选注入 sessions 分区（测试「本包带了数据的会话」这条兜底）
  if (sessions !== undefined) sections.set('sessions', sessions);
  return { ctx: makeImportContext(dst, sections), sections };
}

/** sessions 分区的会话文件条目（relativePath 是包内相对路径，末两段 = 项目键/会话目录）。 */
function sessionFile(projectKey: string, dirName: string): { relativePath: string } {
  return { relativePath: projectKey + '/' + dirName + '/session.jsonl.zstd' };
}

const REC: WorkspaceRecord = {
  id: 'ws-ops', path: '/home/bob/projects/ops', title: 'OpsFlow', sessionIds: [], createdAt: 'c', updatedAt: 'c',
};

test('issue #45 ①：写记录前建缺失目录（报告实际创建的目录）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const asked: string[] = [];
  dst.fs.ensureDir = async (p: string) => { asked.push(p); return ['/home/bob', '/home/bob/projects', '/home/bob/projects/ops']; };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(dst, REC);
  const create: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };
  const r = await adapter.applyItem(create, ctx);
  assert.equal(r.ok, true);
  assert.deepEqual(asked, ['/home/bob/projects/ops'], '按记录路径请求建目录');
  assert.match(r.message ?? '', /已创建备份里声明/);
  assert.match(r.message ?? '', /\/home\/bob\/projects\/ops/);
  assert.equal(dst.workspace.records.get('ws-ops')?.path, '/home/bob/projects/ops');
});

test('issue #45 ①：建目录失败不致命（写入仍成功，说明如实进报告）', async () => {
  const dst = makeContext('linux', '/home/bob');
  dst.fs.ensureDir = async () => { throw new Error('EACCES: permission denied'); };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(dst, REC);
  const create: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };
  const r = await adapter.applyItem(create, ctx);
  assert.equal(r.ok, true, '建目录失败不拖垮写入');
  assert.match(r.message ?? '', /创建目录失败/);
  assert.match(r.message ?? '', /EACCES/);
  assert.equal(dst.workspace.records.get('ws-ops')?.id, 'ws-ops');
});

test('issue #45 ①：建目录后写入仍失败 → 非致命警告 + 保留建目录说明', async () => {
  const dst = makeContext('linux', '/home/bob');
  dst.fs.ensureDir = async () => ['/home/bob/projects/ops'];
  dst.workspace.writeRecord = async () => { throw new Error("ENOENT: realpath '/home/bob/projects/ops'"); };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(dst, REC);
  const create: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };
  const r = await adapter.applyItem(create, ctx);
  assert.equal(r.ok, false);
  assert.equal(r.warning, true);
  assert.match(r.message ?? '', /realpath/);
  assert.match(r.message ?? '', /已创建备份里声明/);
});

test('issue #45 ①：不可安全创建的路径不建目录（含说明，不静默）', async () => {
  const dst = makeContext('linux', '/home/bob');
  let called = false;
  dst.fs.ensureDir = async () => { called = true; return []; };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(dst, { ...REC, path: 'projects/ops' });
  const create: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };
  const r = await adapter.applyItem(create, ctx);
  assert.equal(called, false, '相对路径不得触发建目录');
  assert.match(r.message ?? '', /不是可安全创建的绝对路径/);
});

const CREATE_WS: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };
/** 包内会话 uuid（目录名形态）与注册表口径（session-<uuid>） */
const IN_BUNDLE_DIR = '11111111-2222-3333-4444-555555555555';
const IN_BUNDLE_ID = 'session-' + IN_BUNDLE_DIR;
const OUT_BUNDLE_ID = 'session-99999999-8888-7777-6666-555555555555';
const OUT_BUNDLE_BARE = '99999999-8888-7777-6666-555555555555';

test('issue #45 ②：导入收尾时把备份记录声明的会话登记进目标工作区（失败如实计数）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const calls: [string, string][] = [];
  dst.workspace.attachSession = async (workspaceId: string, sessionId: string) => {
    calls.push([workspaceId, sessionId]);
    // 两种命名形态都失败（目标机根本没有这条会话）
    if (sessionId.includes(OUT_BUNDLE_BARE)) throw new Error('cwd does not resolve');
  };
  const adapter = new WorkspacesAdapter();
  // 本包带了 IN_BUNDLE_ID 的数据；OUT_BUNDLE_ID 只是备份记录里声明的包外会话
  const { ctx } = ctxWithRecord(
    dst,
    { ...REC, sessionIds: [IN_BUNDLE_ID, OUT_BUNDLE_ID] },
    { version: 1, files: [sessionFile(projectKeyOf(REC.path), IN_BUNDLE_DIR)] },
  );
  await adapter.applyItem(CREATE_WS, ctx);
  const results = await adapter.finalizeImport(ctx);
  // 包内那条：声明的 id 就成功 → 只试一次；包外那条：两种命名形态都失败（真机里那些会话在目标机根本不存在）
  assert.deepEqual(calls, [['ws-ops', IN_BUNDLE_ID], ['ws-ops', OUT_BUNDLE_ID], ['ws-ops', OUT_BUNDLE_BARE]], '登记发生在收尾阶段（会话写完 + 首帧改写之后），包内 id 不重复登记');
  assert.equal(results.length, 1);
  assert.equal(results[0]?.ok, true, '带数据的会话全部登记成功 → 成功（包外会话失败不算导入失败）');
  assert.match(results[0]?.message ?? '', /已把 1 个会话登记进该工作区/);
  assert.match(results[0]?.message ?? '', /不在此备份包内/, '包外会话单独说明，不再误导用户去改路径映射');
});

test('issue #45 ③：包内带数据的会话**即使备份记录没声明**也要登记进工作区（旧包/第三方导出器兜底）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const calls: string[] = [];
  dst.workspace.attachSession = async (_workspaceId: string, sessionId: string) => { calls.push(sessionId); };
  const adapter = new WorkspacesAdapter();
  // 真机事故现场：用户勾了对话导出，但这些 id **不在**工作区记录的 sessionIds 里（DSH 覆盖率极低）
  const { ctx } = ctxWithRecord(
    dst,
    { ...REC, sessionIds: [] },
    { version: 1, files: [sessionFile(projectKeyOf(REC.path), IN_BUNDLE_DIR)] },
  );
  await adapter.applyItem(CREATE_WS, ctx);
  const results = await adapter.finalizeImport(ctx);
  assert.deepEqual(calls, [IN_BUNDLE_DIR], '按「包内实际带数据的会话」登记，写日志侧原名（= header id，注册表认的那个）');
  assert.equal(results[0]?.ok, true);
  assert.match(results[0]?.message ?? '', /已把 1 个会话登记进该工作区/);
});

test('issue #45 ③：声明 id 与日志 header 形态不同（session-x ↔ x）→ 自动兜底登记成功', async () => {
  const dst = makeContext('linux', '/home/bob');
  const calls: string[] = [];
  dst.workspace.attachSession = async (_workspaceId: string, sessionId: string) => {
    calls.push(sessionId);
    // 真机复现：DSH 只认会话日志首帧 header 里的 id（这里是裸 uuid），注册表写 session-<uuid>
    if (sessionId !== IN_BUNDLE_DIR) {
      throw new Error(`cannot validate session '${sessionId}': session persistence holds no such session`);
    }
  };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(
    dst,
    { ...REC, sessionIds: [IN_BUNDLE_ID] },
    { version: 1, files: [sessionFile(projectKeyOf(REC.path), IN_BUNDLE_DIR)] },
  );
  await adapter.applyItem(CREATE_WS, ctx);
  const results = await adapter.finalizeImport(ctx);
  assert.deepEqual(calls, [IN_BUNDLE_ID, IN_BUNDLE_DIR], '先试声明形态，被拒后自动试另一种命名形态');
  assert.equal(results[0]?.ok, true, '兜底成功不得报成失败');
  assert.match(results[0]?.message ?? '', /已把 1 个会话登记进该工作区/);
});

test('issue #45 ③：带数据的会话登记失败 → 报真实原因（不再吞掉错误、不再猜路径）', async () => {
  const dst = makeContext('linux', '/home/bob');
  dst.workspace.attachSession = async () => {
    throw new Error("cannot attach session 'x': its cwd '/opt/old' does not resolve, so it cannot be validated");
  };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(
    dst,
    { ...REC, sessionIds: [] },
    { version: 1, files: [sessionFile(projectKeyOf(REC.path), IN_BUNDLE_DIR)] },
  );
  await adapter.applyItem(CREATE_WS, ctx);
  const results = await adapter.finalizeImport(ctx);
  assert.equal(results[0]?.ok, false, '带数据的会话没登记上 → 不能报成功');
  assert.equal(results[0]?.warning, true, '非致命：不动整体导入的回滚');
  assert.match(results[0]?.message ?? '', /1 个本次导入的会话未能登记/);
  assert.match(results[0]?.message ?? '', /does not resolve/, '必须把真实失败原因带出来');
  assert.match(results[0]?.message ?? '', /路径映射|sessions repair/);
});

test('issue #45 ③：sessions 分区缺席（纯工作区包）→ 行为与改造前一致（只按记录声明登记）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const calls: string[] = [];
  dst.workspace.attachSession = async (_workspaceId: string, sessionId: string) => { calls.push(sessionId); };
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(dst, { ...REC, sessionIds: [IN_BUNDLE_ID] });
  await adapter.applyItem(CREATE_WS, ctx);
  const results = await adapter.finalizeImport(ctx);
  assert.deepEqual(calls, [IN_BUNDLE_ID]);
  assert.equal(results[0]?.ok, true);
});

test('issue #45 ②：全部登记成功 → 说明如实回报；无 sessionIds → 不产生多余文案', async () => {
  const dst = makeContext('linux', '/home/bob');
  let count = 0;
  dst.workspace.attachSession = async () => { count += 1; };
  const adapter = new WorkspacesAdapter();
  const create: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };

  const withSessions = ctxWithRecord(dst, { ...REC, sessionIds: ['s1', 's2'] });
  await adapter.applyItem(create, withSessions.ctx);
  const r1 = await adapter.finalizeImport(withSessions.ctx);
  assert.equal(count, 2);
  assert.equal(r1[0]?.ok, true);
  assert.match(r1[0]?.message ?? '', /已把 2 个会话登记进该工作区/);

  const dst2 = makeContext('linux', '/home/bob');
  const plain = ctxWithRecord(dst2, REC);
  await adapter.applyItem(create, plain.ctx);
  const r2 = await adapter.finalizeImport(plain.ctx);
  assert.deepEqual(r2, [], '无 sessionIds → 不产生多余结果（保持既有行为）');
});

test('issue #45 ②：宿主不支持会话登记 → 明确提示并可执行，不静默', async () => {
  const dst = makeContext('linux', '/home/bob');
  const adapter = new WorkspacesAdapter();
  const { ctx } = ctxWithRecord(dst, { ...REC, sessionIds: ['s1'] });
  const create: PlanItem = { id: 'workspace:ws-ops', kind: 'Create', adapter: 'workspaces', description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: 'ws-ops' } };
  await adapter.applyItem(create, ctx);
  const results = await adapter.finalizeImport(ctx);
  assert.equal(results[0]?.ok, false, '没登记成功就不能报成功');
  assert.equal(results[0]?.warning, true);
  assert.match(results[0]?.message ?? '', /不支持会话登记/);
  assert.match(results[0]?.message ?? '', /sessions repair/);
});


/* ---------------- ui-F3（t23 回归）：workspaces.validate 的必需字段校验 ---------------- */

test('ui-F3：workspaces 记录缺 sessionIds 必须在 validate 阶段报错（而不是 analyzeImport 内部 TypeError）', async () => {
  const adapter = new WorkspacesAdapter();
  // 合法控制组：id/path/sessionIds 齐备
  assert.equal((await adapter.validate({ version: 1, workspaces: [{ id: 'ws-1', path: '/p', sessionIds: [] }] })).valid, true);
  assert.equal((await adapter.validate({ version: 1, workspaces: [{ id: 'ws-1', path: '/p' }] } as never)).valid, false);
  assert.equal((await adapter.validate({ version: 1, workspaces: [null] } as never)).valid, false);
  // P2-pin：两个注册表级集合来自不可信 ZIP，非数组 / 非字符串元素必须在 validate 阶段拦下
  assert.equal((await adapter.validate({ version: 1, workspaces: [], pinnedSessionIds: 's-1' } as never)).valid, false);
  assert.equal((await adapter.validate({ version: 1, workspaces: [], archivedSessionIds: [1] } as never)).valid, false);
  assert.equal((await adapter.validate({ version: 1, workspaces: [], pinnedSessionIds: ['s-1'], archivedSessionIds: [] })).valid, true);
});

// ── P2：会话归档集 + 工作区显示顺序 ────────────────────────────────────────

/** 构造带 archivedSessionIds 的导入上下文（P2 专用）。 */
function p2ctx(
  dst: ReturnType<typeof makeContext>,
  records: WorkspaceRecord[],
  archived?: string[],
  pinned?: string[],
) {
  const data: WorkspacesSection = {
    version: 1,
    workspaces: records,
    ...(archived === undefined ? {} : { archivedSessionIds: archived }),
    ...(pinned === undefined ? {} : { pinnedSessionIds: pinned }),
  };
  const sections = new Map<string, unknown>([['workspaces', data]]);
  return { ctx: makeImportContext(dst, sections), data };
}

test('P2-1 导出归档集，并收窄到本次带走的工作区所声明的会话', async () => {
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-a', { id: 'ws-a', path: '/home/alice/a', title: 'A', sessionIds: ['session-x', 'session-y'] });
  ctx.workspace.records.set('ws-b', { id: 'ws-b', path: '/home/alice/b', title: 'B', sessionIds: ['session-z'] });
  // 归档集是注册表级全局集：既含未选工作区的会话，也含已经不挂工作区的会话
  ctx.workspace.listArchivedSessionIds = async () => ['session-x', 'session-z', 'session-orphan'];
  const adapter = new WorkspacesAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false, includeItems: { workspaces: ['workspace:ws-a'] } });
  assert.deepEqual(out.data.archivedSessionIds, ['session-x'], '未选工作区的归档会话（会话 z / 孤儿会话）不得写进包里去归档别人机器上的会话');
  assert.deepEqual(out.warnings, []);
});

test('P2-2 宿主没有归档能力 ⇒ 不写该字段（「读不到」≠「确实为空」）', async () => {
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-a', { id: 'ws-a', path: '/home/alice/a', title: 'A', sessionIds: ['session-x'] });
  const adapter = new WorkspacesAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal('archivedSessionIds' in out.data, false, '能力缺失时字段必须缺席（老包语义），不能写成空数组');

  // 有能力且确实为空 → 写空数组（与缺席可辨）
  ctx.workspace.listArchivedSessionIds = async () => [];
  const out2 = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out2.data.archivedSessionIds, []);
});

test('P2-3 读归档集失败 ⇒ 不写字段 + 如实告警（导出不因此失败）', async () => {
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-a', { id: 'ws-a', path: '/home/alice/a', title: 'A', sessionIds: ['session-x'] });
  ctx.workspace.listArchivedSessionIds = async () => { throw new Error('EBUSY: storage locked'); };
  const adapter = new WorkspacesAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal('archivedSessionIds' in out.data, false);
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0] ?? '', /未能读取会话归档集/);
  assert.match(out.warnings[0] ?? '', /EBUSY/);
});

test('P2-4 导入收尾恢复归档集（逐个 archiveSession，成功如实计数）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const archivedCalls: string[] = [];
  dst.workspace.archiveSession = async (sessionId: string) => { archivedCalls.push(sessionId); };
  // sessionIds 留空：本用例只测归档恢复，避免掺进「会话登记」那条结果
  const { ctx } = p2ctx(dst, [{ ...REC, sessionIds: [] }], ['session-x', 'session-y']);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.deepEqual(archivedCalls, ['session-x', 'session-y']);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.ok, true);
  assert.match(results[0]?.message ?? '', /已恢复 2 个归档会话/);
});

test('P2-5 宿主没有归档能力 ⇒ 一条警告（不静默跳过）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const { ctx } = p2ctx(dst, [{ ...REC }], ['session-x']);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.ok, false);
  assert.equal(results[0]?.warning, true, '非致命：不拖垮整轮导入');
  assert.match(results[0]?.message ?? '', /宿主未暴露会话归档能力/);
});

test('P2-6 部分归档失败 ⇒ 成功计数 + 失败计数（带前几个 id 与真实原因）', async () => {
  const dst = makeContext('linux', '/home/bob');
  dst.workspace.archiveSession = async (sessionId: string) => {
    if (sessionId === 'session-y') throw new Error('session not found');
  };
  const { ctx } = p2ctx(dst, [{ ...REC, sessionIds: [] }], ['session-x', 'session-y', 'session-z']);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(results.length, 2);
  assert.equal(results[0]?.ok, true);
  assert.match(results[0]?.message ?? '', /已恢复 2 个归档会话/);
  assert.equal(results[1]?.ok, false);
  assert.equal(results[1]?.warning, true);
  assert.match(results[1]?.message ?? '', /1 个归档会话未恢复/);
  assert.match(results[1]?.message ?? '', /session-y/);
  assert.match(results[1]?.message ?? '', /session not found/);
});

test('P2-7 老包没有该字段 ⇒ 一条归档动作都不做（绝不「对齐成空集」反归档）', async () => {
  const dst = makeContext('linux', '/home/bob');
  let called = 0;
  dst.workspace.archiveSession = async () => { called += 1; };
  const { ctx } = p2ctx(dst, [{ ...REC }]);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(called, 0);
  assert.deepEqual(results, []);
});

test('P2-8 导入收尾按包内顺序重排工作区：包内 id 在新机不存在，按 path 对齐真实记录', async () => {
  const dst = makeContext('linux', '/home/bob');
  const orderCalls: string[][] = [];
  dst.workspace.reorderWorkspaces = async (ids: readonly string[]) => { orderCalls.push([...ids]); };
  // 宿主的 workspaceRegistry.create(path, title) 不接受 id：新机真实记录必然是新 id，
  // 包内 id 一条都对不上。所以对齐只能靠 path（applyItem 已按映射落盘）。
  await dst.workspace.writeRecord({ ...REC, id: 'new-1' });
  await dst.workspace.writeRecord({ ...REC, id: 'new-2', title: 'B', path: '/home/bob/b' });
  await dst.workspace.writeRecord({ ...REC, id: 'new-3', title: 'C', path: '/home/bob/c' });
  const records = [REC, { ...REC, id: 'ws-2', title: 'B', path: '/home/bob/b' }, { ...REC, id: 'ws-3', title: 'C', path: '/home/bob/c' }];
  const { ctx } = p2ctx(dst, records);
  await new WorkspacesAdapter().finalizeImport(ctx);
  assert.deepEqual(orderCalls, [['new-1', 'new-2', 'new-3']], '按包内记录顺序，换成新机的真实 id');
});

test('P2-10 包内工作区一条都对不上新机记录 ⇒ 如实告警且一次排序都不调', async () => {
  const dst = makeContext('linux', '/home/bob');
  let called = 0;
  dst.workspace.reorderWorkspaces = async () => { called += 1; };
  const { ctx } = p2ctx(dst, [REC, { ...REC, id: 'ws-2', title: 'B', path: '/home/bob/b' }]);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(called, 0, '一条都没对齐就不该动宿主顺序');
  assert.equal(results.length, 1);
  assert.equal(results[0]?.warning, true);
  assert.match(results[0]?.message ?? '', /没能与新机记录对应上/);
});

test('P2-9 顺序恢复失败只告警；单条记录不触发排序调用', async () => {
  const dst = makeContext('linux', '/home/bob');
  await dst.workspace.writeRecord({ ...REC, id: 'new-1' });
  await dst.workspace.writeRecord({ ...REC, id: 'new-2', title: 'B', path: '/home/bob/b' });
  dst.workspace.reorderWorkspaces = async () => { throw new Error('registry busy'); };
  const { ctx } = p2ctx(dst, [REC, { ...REC, id: 'ws-2', title: 'B', path: '/home/bob/b' }]);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.warning, true);
  assert.match(results[0]?.message ?? '', /工作区显示顺序未恢复/);
  assert.match(results[0]?.message ?? '', /registry busy/);

  let called = 0;
  dst.workspace.reorderWorkspaces = async () => { called += 1; };
  const single = p2ctx(dst, [REC]);
  assert.deepEqual(await new WorkspacesAdapter().finalizeImport(single.ctx), []);
  assert.equal(called, 0, '只有一条工作区时没有「顺序」可恢复');
});


// ── P2-pin：会话置顶（DSH 0.2.2-rc.5 的 pinnedSessionIds / pinSession）────────────────

test('P2-11 导出置顶集，并收窄到本次带走的工作区所声明的会话（顺序原样保留）', async () => {
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-a', { id: 'ws-a', path: '/home/alice/a', title: 'A', sessionIds: ['session-x', 'session-y'] });
  ctx.workspace.records.set('ws-b', { id: 'ws-b', path: '/home/alice/b', title: 'B', sessionIds: ['session-z'] });
  // 宿主口径：最近置顶在前
  ctx.workspace.listPinnedSessionIds = async () => ['session-y', 'session-z', 'session-x', 'session-orphan'];
  const out = await new WorkspacesAdapter().export(ctx, {
    includeSecrets: false,
    includeItems: { workspaces: ['workspace:ws-a'] },
  });
  assert.deepEqual(out.data.pinnedSessionIds, ['session-y', 'session-x'], '未选工作区的会话与孤儿会话不得写进包；顺序必须保持宿主口径');
  assert.deepEqual(out.warnings, []);
});

test('P2-12 宿主没有置顶能力 ⇒ 不写该字段；有能力且为空 ⇒ 写空数组（可辨）', async () => {
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-a', { id: 'ws-a', path: '/home/alice/a', title: 'A', sessionIds: ['session-x'] });
  const adapter = new WorkspacesAdapter();
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.equal('pinnedSessionIds' in out.data, false, '能力缺失必须让字段缺席，不能写成 []');

  ctx.workspace.listPinnedSessionIds = async () => [];
  const out2 = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out2.data.pinnedSessionIds, []);
});

test('P2-13 读置顶集失败 ⇒ 不写字段 + 如实告警（导出本身不失败）', async () => {
  const ctx = makeContext('linux', '/home/alice');
  ctx.workspace.records.set('ws-a', { id: 'ws-a', path: '/home/alice/a', title: 'A', sessionIds: ['session-x'] });
  ctx.workspace.listPinnedSessionIds = async () => { throw new Error('registry gone'); };
  const out = await new WorkspacesAdapter().export(ctx, { includeSecrets: false });
  assert.equal('pinnedSessionIds' in out.data, false);
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0] ?? '', /未能读取会话置顶集/);
  assert.match(out.warnings[0] ?? '', /registry gone/);
});

test('P2-14 导入按「倒序逐条置顶」还原顺序（宿主 pinSession 是前插）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const calls: string[] = [];
  dst.workspace.pinSession = async (id: string) => { calls.push(id); };
  const { ctx } = p2ctx(dst, [REC], undefined, ['s-3', 's-2', 's-1']);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.deepEqual(calls, ['s-1', 's-2', 's-3'], '包内是「最近置顶在前」，必须从末尾往前置顶，落库后顺序才一致');
  const ok = results.find((r) => (r.message ?? '').includes('已恢复 3 个置顶会话'));
  assert.ok(ok !== undefined, '成功计数必须如实');
  assert.equal(ok?.ok, true);
});

test('P2-15 同一会话既归档又置顶（只可能来自旧包/手改）⇒ 跳过置顶，归档优先', async () => {
  const dst = makeContext('linux', '/home/bob');
  const pinCalls: string[] = [];
  const archiveCalls: string[] = [];
  dst.workspace.pinSession = async (id: string) => { pinCalls.push(id); };
  dst.workspace.archiveSession = async (id: string) => { archiveCalls.push(id); };
  const { ctx } = p2ctx(dst, [REC], ['s-2'], ['s-2', 's-1']);
  await new WorkspacesAdapter().finalizeImport(ctx);
  assert.deepEqual(pinCalls, ['s-1'], '归档优先：s-2 不置顶（宿主归档会掉置顶）');
  assert.deepEqual(archiveCalls, ['s-2']);
});

test('P2-16 宿主没有置顶能力 ⇒ 一条 warning（不静默跳过）', async () => {
  const dst = makeContext('linux', '/home/bob');
  const { ctx } = p2ctx(dst, [REC], undefined, ['s-1']);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(results.length, 1);
  assert.equal(results[0]?.warning, true);
  assert.match(results[0]?.message ?? '', /未暴露会话置顶能力/);
});

test('P2-17 部分置顶失败 ⇒ 成功计数 + 失败计数（带真实原因）', async () => {
  const dst = makeContext('linux', '/home/bob');
  dst.workspace.pinSession = async (id: string) => {
    if (id === 's-bad') throw new Error('unknown session');
  };
  const { ctx } = p2ctx(dst, [REC], undefined, ['s-1', 's-bad']);
  const results = await new WorkspacesAdapter().finalizeImport(ctx);
  assert.equal(results.length, 2);
  assert.match(results[0]?.message ?? '', /已恢复 1 个置顶会话/);
  assert.equal(results[1]?.warning, true);
  assert.match(results[1]?.message ?? '', /1 个置顶会话未恢复/);
  assert.match(results[1]?.message ?? '', /s-bad/);
  assert.match(results[1]?.message ?? '', /unknown session/);
});

test('P2-18 老包没有该字段 ⇒ 一条置顶动作都不做', async () => {
  const dst = makeContext('linux', '/home/bob');
  let called = 0;
  dst.workspace.pinSession = async () => { called += 1; };
  const { ctx } = p2ctx(dst, [REC], undefined, undefined);
  assert.deepEqual(await new WorkspacesAdapter().finalizeImport(ctx), []);
  assert.equal(called, 0, '缺字段 = 没有置顶信息，绝不「对齐成空集」去反置顶');
});

/* ---------------- 系统保留前缀（用户裁定 A，2026-12-05） ----------------
 *
 * 导入包里的 workspace.path 是**不可信输入**，而这个功能的本意就是「换机后把项目目录在它原来的
 * 绝对路径上重建」—— 合法场景本来就在 home 外（`C:\Users\alice\projects`、`/home/bob/ops`）。
 * 所以不能套 `isSameOrChild(home)`（会把功能废掉），只拒**系统关键前缀**。
 *
 * 探针桩只记录调用，**绝不真建** `C:\Windows` 这类目录。
 */

function probeEnsureDir(dst: ReturnType<typeof makeContext>): string[] {
  const calls: string[] = [];
  dst.fs.ensureDir = async (absPath: string): Promise<string[]> => {
    calls.push(absPath);
    return [absPath];
  };
  return calls;
}

function createItemFor(id: string): PlanItem {
  return {
    id: `workspace:${id}`, kind: 'Create', adapter: 'workspaces',
    description: 'x', severity: 'info', target: { adapter: 'workspaces', ref: id },
  };
}

test('applyItem：系统保留前缀 ⇒ 不调用 ensureDir、出非致命警告（只建目录的能力也不许乱建）', async () => {
  const cases: ReadonlyArray<{ platform: string; home: string; path: string; prefix: RegExp }> = [
    { platform: 'win32', home: 'C:\\Users\\alice', path: 'C:\\Windows\\Temp\\dcm-probe', prefix: /Windows/i },
    { platform: 'win32', home: 'C:\\Users\\alice', path: 'C:\\Program Files\\dcm-probe', prefix: /Program Files/i },
    { platform: 'win32', home: 'C:\\Users\\alice', path: 'D:\\', prefix: /D:/ },
    { platform: 'linux', home: '/home/bob', path: '/etc/dcm-probe', prefix: /etc/ },
    { platform: 'linux', home: '/home/bob', path: '/usr/local/dcm-probe', prefix: /usr/ },
    { platform: 'linux', home: '/home/bob', path: '/', prefix: /\// },
  ];
  for (const c of cases) {
    const dst = makeContext(c.platform, c.home);
    const calls = probeEnsureDir(dst);
    const rec: WorkspaceRecord = { id: 'ws-probe', path: c.path, title: 'Probe', sessionIds: [] };
    const { ctx } = ctxWithRecord(dst, rec);
    const r = await new WorkspacesAdapter().applyItem(createItemFor('ws-probe'), ctx);
    assert.deepEqual(calls, [], `${c.path} 落在系统保留前缀下，ensureDir 不得被调用`);
    assert.match(r.message ?? '', /system-reserved-prefix/, `${c.path} 的警告要点明是哪条规则拒的`);
    assert.match(r.message ?? '', c.prefix, `${c.path} 的警告要回显命中的前缀`);
    assert.equal(r.ok, true, '仍走原有非致命警告路径（§34.17），不新增失败路径');
  }
});

test('applyItem：用户目录仍在允许面（防一刀切）—— C:\\Users\\alice\\ops 与 /home/bob/ops 照建', async () => {
  const cases: ReadonlyArray<{ platform: string; home: string; path: string }> = [
    { platform: 'win32', home: 'C:\\Users\\alice', path: 'C:\\Users\\alice\\ops' },
    { platform: 'win32', home: 'C:\\Users\\alice', path: 'C:\\WindowsApps\\not-system' },
    { platform: 'linux', home: '/home/bob', path: '/home/bob/ops' },
    { platform: 'linux', home: '/home/bob', path: '/etcetera/not-system' },
    { platform: 'linux', home: '/home/bob', path: '/srv/ops' },
    { platform: 'linux', home: '/home/bob', path: '/var/lib/ops' },
  ];
  for (const c of cases) {
    const dst = makeContext(c.platform, c.home);
    const calls = probeEnsureDir(dst);
    const rec: WorkspaceRecord = { id: 'ws-ok', path: c.path, title: 'Ok', sessionIds: [] };
    const { ctx } = ctxWithRecord(dst, rec);
    const r = await new WorkspacesAdapter().applyItem(createItemFor('ws-ok'), ctx);
    assert.deepEqual(calls, [c.path], `${c.path} 不在系统保留面内，必须照旧去建`);
    assert.doesNotMatch(r.message ?? '', /system-reserved-prefix/, `${c.path} 不该被规则拒`);
  }
});

test('isSystemReservedPath：按段匹配（WindowsApps ≠ Windows、/etcetera ≠ /etc），并钉住收/不收两张表', () => {
  // 收：系统关键前缀
  assert.equal(isSystemReservedPath('C:\\Windows\\Temp\\x', 'win32')?.rule, SYSTEM_RESERVED_RULE);
  assert.equal(isSystemReservedPath('c:/windows', 'win32')?.prefix, 'c:\\windows', 'win32 大小写折叠，回显原段');
  assert.equal(isSystemReservedPath('C:\\Program Files (x86)\\x', 'win32')?.prefix, 'C:\\Program Files (x86)');
  assert.equal(isSystemReservedPath('D:\\', 'win32')?.prefix, 'D:\\', '驱动器根');
  assert.equal(isSystemReservedPath('/etc', 'linux')?.prefix, '/etc');
  assert.equal(isSystemReservedPath('/usr/share/x', 'linux')?.prefix, '/usr');
  assert.equal(isSystemReservedPath('/root/.ssh', 'linux')?.prefix, '/root');
  assert.equal(isSystemReservedPath('/', 'linux')?.prefix, '/', '文件系统根');
  // 不收：换机重建的主战场与用户/应用可写目录（否则功能废掉）
  assert.equal(isSystemReservedPath('C:\\Users\\alice\\ops', 'win32'), null);
  assert.equal(isSystemReservedPath('C:\\WindowsApps\\x', 'win32'), null, '按段匹配，不是字符串前缀');
  assert.equal(isSystemReservedPath('D:\\projects\\ops', 'win32'), null, '其它盘符的普通目录');
  assert.equal(isSystemReservedPath('/home/bob/ops', 'linux'), null);
  assert.equal(isSystemReservedPath('/etcetera/x', 'linux'), null, '按段匹配，不是字符串前缀');
  assert.equal(isSystemReservedPath('/var/lib/x', 'linux'), null);
  assert.equal(isSystemReservedPath('/srv/x', 'linux'), null);
  assert.equal(isSystemReservedPath('/opt/x', 'linux'), null);
  assert.equal(isSystemReservedPath('/ETC/x', 'linux'), null, 'POSIX 大小写敏感');
  // 非绝对路径交给上一层的 isCreatableWorkspacePath，这一层不重复判
  assert.equal(isSystemReservedPath('ops', 'linux'), null);
  assert.equal(isSystemReservedPath('C:ops', 'win32'), null);
});

/* ---------------- 跨路径映射后会话归属对齐（SessionsAdapter.finalizeApply → WorkspacesAdapter.finalizeImport） ---------------- */

test('跨路径映射：SessionsAdapter.finalizeApply 归位后，WorkspacesAdapter.finalizeImport 能按目标 projectKey 登记包内会话', async () => {
  const srcPath = 'D:\\work\\proj';
  const dstPath = '/home/bob/proj';
  const srcKey = projectKeyOf(srcPath);
  const dstKey = projectKeyOf(dstPath);
  assert.notEqual(srcKey, dstKey);

  const dst = makeContext('linux', '/home/bob');
  const relocated: Array<{ from: string; to: string }> = [];
  const attached: Array<[string, string]> = [];
  dst.sessions = {
    readLogCwd: () => srcPath,
    rewriteLogDir: async () => ({ ok: true, rewritten: ['session.v3.jsonl.zstd'] }),
    relocateDir: async (dirRel: string, targetKey: string) => {
      relocated.push({ from: dirRel, to: targetKey });
      return { moved: true, from: dirRel, to: `${targetKey}/${IN_BUNDLE_DIR}` };
    },
  };
  dst.workspace.attachSession = async (workspaceId: string, sessionId: string) => {
    attached.push([workspaceId, sessionId]);
  };

  const sessionRel = `${srcKey}/${IN_BUNDLE_DIR}/session.v3.jsonl.zstd`;
  const rec: WorkspaceRecord = { id: 'ws-mapped', path: dstPath, title: 'Proj', sessionIds: [] };
  const sections = new Map<string, unknown>([
    ['workspaces', { version: 1, workspaces: [rec] }],
    ['sessions', { version: 1, files: [sessionFile(srcKey, IN_BUNDLE_DIR)] }],
  ]);
  const ctx = makeImportContext(dst, sections);
  ctx.pathMappings = [{ oldPrefix: srcPath, newPrefix: dstPath, appliesTo: ['workspaces'] }];

  const wsAdapter = new WorkspacesAdapter();
  const sessAdapter = new SessionsAdapter();
  await wsAdapter.applyItem(createItemFor('ws-mapped'), ctx);
  await sessAdapter.applyItem({
    id: `sessions:${sessionRel}`, kind: 'Create', adapter: 'sessions',
    description: 'x', severity: 'info', target: { adapter: 'sessions', ref: sessionRel },
  }, ctx);
  await sessAdapter.finalizeApply(ctx);
  const results = await wsAdapter.finalizeImport(ctx);

  assert.deepEqual(relocated, [{ from: `${srcKey}/${IN_BUNDLE_DIR}`, to: dstKey }]);
  assert.deepEqual(attached, [['ws-mapped', IN_BUNDLE_DIR]], '即使源工作区 sessionIds 为空，跨路径映射后也必须能登记进目标工作区');
  assert.equal(results[0]?.ok, true);
  assert.match(results[0]?.message ?? '', /已把 1 个会话登记进该工作区/);
});

test('跨路径映射：包内会话登记失败时仍按 inBundle 报错，不误归类成包外会话', async () => {
  const srcPath = 'D:\\work\\proj';
  const dstPath = '/home/bob/proj';
  const srcKey = projectKeyOf(srcPath);

  const dst = makeContext('linux', '/home/bob');
  dst.sessions = {
    readLogCwd: () => srcPath,
    rewriteLogDir: async () => ({ ok: true, rewritten: ['session.v3.jsonl.zstd'] }),
    relocateDir: async (dirRel: string, targetKey: string) => ({ moved: true, from: dirRel, to: `${targetKey}/${IN_BUNDLE_DIR}` }),
  };
  dst.workspace.attachSession = async () => {
    throw new Error('session persistence holds no such session');
  };

  const sessionRel = `${srcKey}/${IN_BUNDLE_DIR}/session.v3.jsonl.zstd`;
  const rec: WorkspaceRecord = { id: 'ws-mapped', path: dstPath, title: 'Proj', sessionIds: [IN_BUNDLE_ID] };
  const sections = new Map<string, unknown>([
    ['workspaces', { version: 1, workspaces: [rec] }],
    ['sessions', { version: 1, files: [sessionFile(srcKey, IN_BUNDLE_DIR)] }],
  ]);
  const ctx = makeImportContext(dst, sections);
  ctx.pathMappings = [{ oldPrefix: srcPath, newPrefix: dstPath, appliesTo: ['workspaces'] }];

  const wsAdapter = new WorkspacesAdapter();
  const sessAdapter = new SessionsAdapter();
  await wsAdapter.applyItem(createItemFor('ws-mapped'), ctx);
  await sessAdapter.applyItem({
    id: `sessions:${sessionRel}`, kind: 'Create', adapter: 'sessions',
    description: 'x', severity: 'info', target: { adapter: 'sessions', ref: sessionRel },
  }, ctx);
  await sessAdapter.finalizeApply(ctx);
  const results = await wsAdapter.finalizeImport(ctx);

  assert.equal(results[0]?.ok, false, '包内会话登记失败不得吞成成功');
  assert.equal(results[0]?.warning, true);
  assert.match(results[0]?.message ?? '', /1 个本次导入的会话未能登记/);
  assert.doesNotMatch(results[0]?.message ?? '', /不在此备份包内/);
});

test('跨路径映射：relocateDir 失败回滚时，不把未归位会话误归到目标工作区', async () => {
  const srcPath = 'D:\\work\\proj';
  const dstPath = '/home/bob/proj';
  const srcKey = projectKeyOf(srcPath);

  const dst = makeContext('linux', '/home/bob');
  const attached: string[] = [];
  dst.sessions = {
    readLogCwd: () => srcPath,
    rewriteLogDir: async () => ({ ok: true, rewritten: ['session.v3.jsonl.zstd'] }),
    relocateDir: async () => ({ moved: false, reason: 'locked' }),
  };
  dst.workspace.attachSession = async (_wsId: string, sessionId: string) => {
    attached.push(sessionId);
  };

  const sessionRel = `${srcKey}/${IN_BUNDLE_DIR}/session.v3.jsonl.zstd`;
  const rec: WorkspaceRecord = { id: 'ws-mapped', path: dstPath, title: 'Proj', sessionIds: [] };
  const sections = new Map<string, unknown>([
    ['workspaces', { version: 1, workspaces: [rec] }],
    ['sessions', { version: 1, files: [sessionFile(srcKey, IN_BUNDLE_DIR)] }],
  ]);
  const ctx = makeImportContext(dst, sections);
  ctx.pathMappings = [{ oldPrefix: srcPath, newPrefix: dstPath, appliesTo: ['workspaces'] }];

  const wsAdapter = new WorkspacesAdapter();
  const sessAdapter = new SessionsAdapter();
  await wsAdapter.applyItem(createItemFor('ws-mapped'), ctx);
  await sessAdapter.applyItem({
    id: `sessions:${sessionRel}`, kind: 'Create', adapter: 'sessions',
    description: 'x', severity: 'info', target: { adapter: 'sessions', ref: sessionRel },
  }, ctx);
  await sessAdapter.finalizeApply(ctx);
  await wsAdapter.finalizeImport(ctx);

  assert.deepEqual(attached, [], '归位失败并回滚后，不应把会话误当作已归位到目标 projectKey');
});

test('clearLocal：workspaces 删除全部本机记录；存在归档/置顶状态时拒绝且零写入', async () => {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  ctx.workspace.records.set('ws-1', { id: 'ws-1', path: 'C:\\projects\\p1', title: 'P1', sessionIds: [] });
  const adapter = new WorkspacesAdapter();
  const res = await adapter.clearLocal!(ctx);
  assert.equal(res.cleared, 1);
  assert.equal(ctx.workspace.records.size, 0);

  ctx.workspace.records.set('ws-2', {
    id: 'ws-2',
    path: 'C:\\projects\\p2',
    title: 'P2',
    sessionIds: ['s1'],
  });
  ctx.workspace.listArchivedSessionIds = async () => ['s1'];
  await assert.rejects(() => adapter.clearLocal!(ctx), /archived\/pinned/);
  assert.equal(ctx.workspace.records.size, 1, '拒绝时不得先删掉记录');
});



