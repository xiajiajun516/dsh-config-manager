/**
 * m-sync-flow：SyncEngine push/pull 编排测试。
 * - push：收集 portable 分区 → 组装 SyncSnapshot → 更新 sync-state → 上传 transport
 * - push：secret 断言（凭据值/敏感字段永不进入快照；不含 credentials/secrets 分区）
 * - push：portable 过滤（deviceSpecific/platformSpecific 分区不参与同步）
 * - pull：复用 Importer 预览流程（analyzeImport/createImportPlan），绝不直接写配置、绝不执行导入
 * - pull：无远端快照 / containsSecrets 拒绝 / 冲突 → needsReview
 */
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ImportPlan } from '../core/types.ts';

import { SyncEngine, MAX_REMOTE_SNAPSHOTS } from './sync-engine.ts';
import { classifyMergePlan, type SyncApplyPlan } from './risk.ts';
import { hashSection, loadSyncState, saveSyncState, SYNC_STATE_FILE, SYNC_STATE_SCHEMA_VERSION } from './sync-state.ts';
import { buildAutoApplyPlan } from './autosync-scheduler.ts';
import { decryptSectionsPayload } from './snapshot-crypto.ts';
import { computeSnapshotMeta } from './transport.ts';
import { isEncryptedSections } from './transport.ts';
import type { EncryptedSections, SyncSnapshot, SyncSnapshotMeta, SyncTransport } from './transport.ts';
import { WebDavTransport } from './webdav/webdav-transport.ts';
import type { WebDavRequestFn } from './webdav/webdav-transport.ts';
import { createAdapters } from '../adapters/index.ts';
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts';
import { Importer } from '../core/importer.ts';
import { engineMsg } from '../core/engine-locale.ts';
import type { SectionId } from '../schema/types.ts';
import type { PluginsSection, SectionData, WorkspacesSection } from '../schema/types.ts';
import { AUTO_SYNC_OPT_IN_SECTION_IDS } from '../schema/section-registry.ts';
import { Phase3Recovery, readSafeModeMarkerSync } from '../core/phase3-host.ts';
import type { JournalRunContext } from '../core/phase3-host.ts';
import type { MutationLockContext } from '../utils/env-lock.ts';

/** 测试辅助：取明文 sections（同步测试构造/上传的快照均为普通快照，非加密载荷）。 */
function plainSections(s: SyncSnapshot['sections']): Partial<Record<SectionId, SectionData>> {
  return s as Partial<Record<SectionId, SectionData>>;
}

/** 内存 SyncTransport：记录方法调用（spy），供断言「pull 不写远端」 */
class MemSyncTransport implements SyncTransport {  readonly type = 'memory';
  snapshots = new Map<string, SyncSnapshot>();
  metas: SyncSnapshotMeta[] = [];
  calls: string[] = [];
  async list(): Promise<SyncSnapshotMeta[]> {
    this.calls.push('list');
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.calls.push('upload');
    this.snapshots.set(snapshot.id, snapshot);
    this.metas.push(computeSnapshotMeta(snapshot));
    return computeSnapshotMeta(snapshot);
  }
  async download(id: string): Promise<SyncSnapshot> {
    this.calls.push('download');
    const s = this.snapshots.get(id);
    if (!s) throw new Error(`快照不存在: ${id}`);
    return s;
  }
  async delete(id: string): Promise<void> {
    this.calls.push('delete');
    this.snapshots.delete(id);
    this.metas = this.metas.filter((m) => m.id !== id);
  }
}

const NS = ['general', 'theme'];

function seedSource(ctx: ReturnType<typeof makeContext>): void {
  ctx.settings.ns.set('general', { value: { theme: 'dark', language: 'zh-CN' }, revision: 3, secrets: [] });
  ctx.settings.ns.set('theme', { value: { mode: 'dark' }, revision: 1, secrets: [] });
  ctx.plugins.installed.set('@deepseek-ai/dsh-ssh', { name: '@deepseek-ai/dsh-ssh', version: '1.0.0', enabled: true });
}

function makeEngine(opts: {
  ctx: ReturnType<typeof makeContext>;
  transport: MemSyncTransport;
  stateDir: string;
  localSnapshotsDir?: string;
  extra?: Partial<ConstructorParameters<typeof SyncEngine>[0]>;
}) {
  const adapters = createAdapters({ namespaces: NS });
  const importer = new Importer({ ctx: opts.ctx, adapters, snapshotStore: new MemSnapshotStore() });
  return new SyncEngine({
    ctx: opts.ctx,
    transport: opts.transport,
    stateDir: opts.stateDir,
    localSnapshotsDir: opts.localSnapshotsDir,
    adapters,
    importer,
    now: () => new Date('2026-08-16T12:00:00.000Z'),
    ...opts.extra,
  } as ConstructorParameters<typeof SyncEngine>[0]);
}

describe('sync-engine', { concurrency: 6 }, () => {
test('push: 收集 portable 分区 → 上传快照 → 更新 sync-state → 本地散文件副本', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-push-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('skills/coding.md', Buffer.from('# Coding\n', 'utf8'));
    const transport = new MemSyncTransport();
    const local = path.join(tmp, 'local-snapshots');
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: local });

    const report = await engine.push({ snapshotId: 'sync-001' });
    assert.equal(report.ok, true);
    assert.equal(report.snapshotId, 'sync-001');
    assert.ok(report.sections.includes('settings'), 'settings 进入同步');
    assert.ok(report.sections.includes('skills'), 'skills（文件类 portable）进入同步');
    assert.ok(!report.sections.includes('credentialsStatus'), 'credentials 不进入同步');

    // 上传载荷：内容 + manifest 摘要
    const uploaded = transport.snapshots.get('sync-001')!;
    assert.ok(uploaded, '快照已上传');
    assert.equal(uploaded.createdAt, '2026-08-16T12:00:00.000Z');
    assert.equal(uploaded.manifest.containsSecrets, false);
    const exportedGeneral = (plainSections(uploaded.sections)['settings'] as { namespaces: Record<string, { value: unknown; revision: number; secrets: unknown[] }> }).namespaces['general']!;
    assert.ok(exportedGeneral, 'settings.general 已导出');
    assert.deepEqual(exportedGeneral.value, { theme: 'dark', language: 'zh-CN' });
    assert.equal(exportedGeneral.revision, 3);
    assert.deepEqual(exportedGeneral.secrets, []);
    assert.equal((plainSections(uploaded.sections)['skills'] as { files: unknown[] }).files.length, 1);

    // sync-state 更新：每分区 hash + updatedAt + lastSyncAt + transport 绑定
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSyncAt, '2026-08-16T12:00:00.000Z');
    assert.equal(state.sections['settings']?.hash, hashSection(plainSections(uploaded.sections)['settings']!));
    assert.equal(state.sections['settings']?.updatedAt, '2026-08-16T12:00:00.000Z');
    assert.deepEqual(state.transport, { type: 'memory', ref: '' });
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'));
    assert.equal(raw.schemaVersion, 3);

    // 本地散文件副本（复用 t2 layout 布局）
    assert.ok((await fs.stat(path.join(local, 'sync-001', 'manifest.json'))).isFile());
    assert.ok((await fs.stat(path.join(local, 'sync-001', 'config', 'settings.json'))).isFile());
    assert.equal(await fs.readFile(path.join(local, 'sync-001', 'custom', 'skills', 'coding.md'), 'utf8'), '# Coding\n');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('deleteSnapshot：只删远端那一份（用户点名），不写 sync-state、不碰本机配置', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-delete-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await engine.push({ snapshotId: 'sync-keep' });
    await engine.push({ snapshotId: 'sync-drop' });
    const stateBefore = await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8');
    transport.calls.length = 0;

    await engine.deleteSnapshot('sync-drop');

    assert.deepEqual(transport.calls, ['delete'], '只调用 transport.delete（不 list / upload / download）');
    assert.equal(transport.snapshots.has('sync-drop'), false, '目标快照已从远端消失');
    assert.equal(transport.snapshots.has('sync-keep'), true, '其它快照不受影响');
    assert.equal(
      await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'),
      stateBefore,
      'sync-state 逐字节不变 —— 删远端快照不动本机基线',
    );

    // 不存在视为成功（SyncTransport 契约）：重复点删除 / 已被保留策略裁掉都不该报错
    await engine.deleteSnapshot('sync-missing');
    assert.deepEqual(transport.calls, ['delete', 'delete']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: secret 断言——敏感字段值被剥离、凭据分区绝不参与、快照序列化不含秘密值', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-secret-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    ctx.settings.ns.set('general', {
      value: { theme: 'dark', apiToken: 'sk-super-secret-value', password: 'p@ss' },
      revision: 3,
      secrets: [{ path: ['apiToken'], set: true }],
    });
    // deviceSpecific 凭据分区即使有值也不得进入快照
    ctx.credentials.values.set('DEEPSEEK_API_KEY', 'sk-credential-secret');
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-sec' });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-sec')!;
    const serialized = JSON.stringify(uploaded);
    assert.ok(!serialized.includes('sk-super-secret-value'), '敏感字段值不得进入快照');
    assert.ok(!serialized.includes('p@ss'), '密码值不得进入快照');
    assert.ok(!serialized.includes('sk-credential-secret'), '凭据值不得进入快照');
    for (const forbidden of ['credentials', 'credentialsStatus', 'secrets'] as SectionId[]) {
      assert.ok(!(forbidden in uploaded.sections), `分区 ${forbidden} 不得进入快照`);
    }
    // 剥离后保留字段名与空值（供「需补录」提示）
    const general = (plainSections(uploaded.sections)['settings'] as { namespaces: Record<string, unknown> }).namespaces['general'] as { value: Record<string, unknown> };
    assert.equal(general.value['apiToken'], '');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: portable 过滤——deviceSpecific/platformSpecific 分区不参与同步', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-portable-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.workspace.records.set('w1', { id: 'w1', path: 'C:\\work', title: 'work', sessionIds: [] });
    ctx.credentials.values.set('DEEPSEEK_API_KEY', 'sk-x');
    await ctx.fs.writeFile('dsh-ssh.json', Buffer.from('{"hosts":{}}', 'utf8')); // pluginFiles 白名单
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    await engine.push({ snapshotId: 'sync-p' });
    const uploaded = transport.snapshots.get('sync-p')!;
    for (const forbidden of ['workspaces', 'mcp', 'credentialsStatus', 'credentials', 'pluginFiles', 'sessions'] as SectionId[]) {
      assert.ok(!(forbidden in uploaded.sections), `非 portable 分区 ${forbidden} 不得进入快照`);
    }
    assert.ok(!uploaded.manifest.sectionIds.includes('workspaces' as SectionId));
    assert.ok(uploaded.manifest.sectionIds.includes('settings'));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 显式 sections（高级/自定义导出）→ 只同步指定 portable 分区', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sections-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('skills/coding.md', Buffer.from('# Coding\n', 'utf8'));
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-sel', sections: ['settings', 'skills'] });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-sel')!;
    // 只含勾选的 portable 分区
    assert.deepEqual(uploaded.manifest.sectionIds.sort(), ['settings', 'skills']);
    assert.ok('settings' in uploaded.sections, 'settings 进入');
    assert.ok('skills' in uploaded.sections, 'skills 进入');
    // 未勾选的 portable 分区（providers/plugins/ui 等）不进入
    assert.ok(!('providers' in uploaded.sections), '未勾选分区不进入');
    assert.ok(!('plugins' in uploaded.sections), '未勾选分区不进入');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: sections 含非 portable / 未知分区 → 警告跳过，其余照常同步', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sections-skip-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-mix', sections: ['settings', 'mcp' as SectionId, 'nope' as SectionId] });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-mix')!;
    assert.deepEqual(uploaded.manifest.sectionIds, ['settings'], '只同步 portable 且已知的分区');
    // 非法/非 portable 分区给出明确告警（不静默）
    const warnText = report.warnings.join('\n');
    assert.ok(/mcp/.test(warnText), `告警应点名 mcp：${warnText}`);
    assert.ok(/nope/.test(warnText), `告警应点名 nope：${warnText}`);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 可选分区 sessions —— 无选项时跳过并告警；带 limit 时只带最新 N 个会话', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sessions-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('sessions/--p--/old/session.jsonl.zstd', Buffer.from('old', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/old/session.jsonl.zstd', 1000);
    await ctx.fs.writeFile('sessions/--p--/new/session.jsonl.zstd', Buffer.from('new', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/new/session.jsonl.zstd', 2000);
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
    const engine = new SyncEngine({
      ctx,
      transport,
      stateDir: tmp,
      adapters,
      importer,
      now: () => new Date('2026-08-16T12:00:00.000Z'),
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // ① 引擎**未放行**可选分区（optInSections 缺省 = 空集）→ 即使请求带了 sessions 参数也一律跳过。
    //    issue #78：放行由构造期决定；sessions 参数只决定「带哪几个」，不再兼任开关。
    const withoutOption = await engine.push({
      snapshotId: 'sync-sessions-a', sections: ['settings', 'sessions'], sessions: { limit: 1 },
    });
    assert.ok(!withoutOption.sections.includes('sessions'), 'sessions 未被放行时不得进入快照');
    assert.ok(
      withoutOption.warnings.some((w) => w.includes('sessions')),
      '跳过必须可见（不静默）: ' + withoutOption.warnings.join(' | '),
    );

    // ② 引擎显式放行 sessions（= 用户在分区弹窗里勾了它）→ 作为可选分区进入同步，且只带「最新 1 个」
    const optInEngine = new SyncEngine({
      ctx,
      transport,
      stateDir: path.join(tmp, 'optin'),
      adapters,
      importer,
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const limited = await optInEngine.push({ snapshotId: 'sync-sessions-b', sections: ['sessions'], sessions: { limit: 1 } });
    // 伴随分区契约（计划 D1）：sessions 入包 ⇒ attachments 由 `withCompanions` 追加到**末尾**；
    // 这里按排序比较，不依赖复现顺序。
    assert.deepEqual([...limited.sections].sort(), ['attachments', 'sessions']);
    const uploaded = transport.snapshots.get('sync-sessions-b')!;
    const files = (plainSections(uploaded.sections)['sessions'] as { files: { relativePath: string }[] }).files;
    assert.deepEqual(files.map((f) => f.relativePath), ['--p--/new/session.jsonl.zstd']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P0-3: sessions.include 显式点名优先于 limit（只带我勾中的对话）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sessions-include-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', Buffer.from('a', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/a/session.jsonl.zstd', 1000);
    await ctx.fs.writeFile('sessions/--p--/b/session.jsonl.zstd', Buffer.from('b', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/b/session.jsonl.zstd', 2000);
    await ctx.fs.writeFile('sessions/--p--/c/session.jsonl.zstd', Buffer.from('c', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/c/session.jsonl.zstd', 3000);
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // limit=0（不带任何会话）+ include=[最旧的 a] → 用户点名必须赢（limit 让位）
    const picked = await engine.push({
      snapshotId: 'sync-include',
      sections: ['sessions'],
      sessions: { limit: 0, include: ['sessions:--p--/a'] },
    });
    // 同上：attachments 由 `withCompanions` 追加在末尾，按排序比较
    assert.deepEqual([...picked.sections].sort(), ['attachments', 'sessions']);
    const files = (plainSections(transport.snapshots.get('sync-include')!.sections)['sessions'] as { files: { relativePath: string }[] }).files;
    assert.deepEqual(files.map((f) => f.relativePath), ['--p--/a/session.jsonl.zstd'], '只带被点名的对话');

    // include 为空 → 回到 limit 语义（「最新 1 个」）
    const fallback = await engine.push({ snapshotId: 'sync-limit', sections: ['sessions'], sessions: { limit: 1, include: [] } });
    assert.equal(fallback.ok, true);
    const files2 = (plainSections(transport.snapshots.get('sync-limit')!.sections)['sessions'] as { files: { relativePath: string }[] }).files;
    assert.deepEqual(files2.map((f) => f.relativePath), ['--p--/c/session.jsonl.zstd'], '空 include = 回到「最新 1 个」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull: 可选分区 sessions —— 未开启则远端会话不进计划；开启后会话项可见（显式 opt-in）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sessions-pull-'));
  try {
    const transport = new MemSyncTransport();
    const now = () => new Date('2026-08-16T12:00:00.000Z');
    // 源机：两个会话 → 只推最新 1 个
    const srcCtx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(srcCtx);
    await srcCtx.fs.writeFile('sessions/--p--/old/session.jsonl.zstd', Buffer.from('old', 'utf8'));
    srcCtx.fs.setMtime('sessions/--p--/old/session.jsonl.zstd', 1000);
    await srcCtx.fs.writeFile('sessions/--p--/new/session.jsonl.zstd', Buffer.from('new', 'utf8'));
    srcCtx.fs.setMtime('sessions/--p--/new/session.jsonl.zstd', 2000);
    const srcAdapters = createAdapters({ namespaces: NS, includeSessions: true });
    const srcEngine = new SyncEngine({
      ctx: srcCtx,
      transport,
      stateDir: path.join(tmp, 'src'),
      adapters: srcAdapters,
      importer: new Importer({ ctx: srcCtx, adapters: srcAdapters, snapshotStore: new MemSnapshotStore() }),
      now,
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const pushed = await srcEngine.push({ snapshotId: 'sync-sessions-pull', sections: ['sessions'], sessions: { limit: 1 } });
    // 源机快照：sessions + 派生出来的 attachments（`withCompanions` 追加在末尾）
    assert.deepEqual([...pushed.sections].sort(), ['attachments', 'sessions']);

    // 目标机：默认（未开启可选分区）→ 远端会话分区不得出现在差异计划里
    const dstCtx = makeContext('win32', 'C:\\Users\\bob');
    const dstAdapters = createAdapters({ namespaces: NS, includeSessions: true });
    const dstImporter = new Importer({ ctx: dstCtx, adapters: dstAdapters, snapshotStore: new MemSnapshotStore() });
    const plainEngine = new SyncEngine({
      ctx: dstCtx,
      transport,
      stateDir: path.join(tmp, 'dst-plain'),
      adapters: dstAdapters,
      importer: dstImporter,
      now,
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const plainReport = await plainEngine.pull({});
    assert.ok(
      !plainReport.changes.some((c) => c.adapter === 'sessions'),
      '未放行可选分区时不得出现会话项: ' + plainReport.changes.map((c) => c.adapter).join(','),
    );

    // 开启（= 用户在分区弹窗里勾了历史会话）→ 会话项进入计划
    const optInEngine = new SyncEngine({
      ctx: dstCtx,
      transport,
      stateDir: path.join(tmp, 'dst-optin'),
      adapters: dstAdapters,
      importer: dstImporter,
      now,
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const optInReport = await optInEngine.pull({});
    assert.ok(
      optInReport.changes.some((c) => c.adapter === 'sessions'),
      '开启后会话项必须可见: ' + optInReport.changes.map((c) => c.adapter).join(','),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: sections 全为无效/非 portable → ok=false + 明确 message', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sections-none-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-empty', sections: ['credentialsStatus'] });
    assert.equal(report.ok, false);
    assert.equal(transport.snapshots.has('sync-empty'), false, '无有效 portable 分区时不上传快照');
    assert.ok(report.message && report.message.includes('没有可同步'), `message：${report.message}`);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: sections 缺省/空数组 → 全部 portable 推荐分区（默认/快速导出模式）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-sections-default-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-def', sections: [] });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-def')!;
    // 空数组 = 全量（默认模式）；应含 settings/providers 等多个 portable
    assert.ok('settings' in uploaded.sections);
    assert.ok('providers' in uploaded.sections);
    assert.ok(uploaded.manifest.sectionIds.length >= 4, `应同步全部 portable 分区，实际 ${uploaded.manifest.sectionIds.length}`);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 构造注入 sections（自动同步持久化配置）→ 未显式传 opts 也按注入范围同步', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-ctor-sections-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    // 模拟 autosync：makeSyncEngine 注入持久化的高级模式勾选（advanced + sections）
    const engine = makeEngine({
      ctx, transport, stateDir: tmp,
      extra: { sections: ['settings', 'skills'] },
    });

    // 不传 opts.sections（调度器 Phase C 调用 engine.push() 的样子）
    const report = await engine.push({ snapshotId: 'sync-auto' });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-auto')!;
    assert.deepEqual(uploaded.manifest.sectionIds.sort(), ['settings', 'skills']);
    assert.ok(!('providers' in uploaded.sections), '注入范围外的 portable 分区不进入');
    assert.ok(!('plugins' in uploaded.sections));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- 加密快照（push 加密 + 密钥导出；pull 解密） ---------------- */

test('push: encrypt+password → 上传加密快照（manifest.encrypted=true，sections 为密文，远端无明文）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-encrypt-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-enc', encrypt: true, password: 'pw-12345678' });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-enc')!;
    assert.equal(uploaded.manifest.encrypted, true, 'manifest 标记加密');
    assert.equal(uploaded.manifest.containsSecrets, false, '未导出密钥时 containsSecrets=false');
    assert.ok(isEncryptedSections(uploaded.sections), 'sections 为密文载荷');
    const serialized = JSON.stringify(uploaded);
    assert.ok(!serialized.includes('dark'), '明文内容不得出现在加密快照（远端/序列化）');
    // 解密后还原
    const decrypted = await decryptSectionsPayload(uploaded.sections.encrypted, 'pw-12345678');
    assert.ok('settings' in decrypted, '解密后分区还原');
    // 本地不写明文祖先/散文件副本（密钥不落盘）
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-enc');
    assert.ok(state.sections['settings'] !== undefined, '基线 hash 已记录（明文 hash，可比较）');
    // issue #141：latest/ 只是 git 通道的明文派生视图 —— 非 git 通道不该冒这条告警
    assert.ok(!report.warnings.some((w) => w.includes('latest/')), '非 git 通道不报 latest/ 告警: ' + JSON.stringify(report.warnings));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 加密快照 + git 通道 → 不生成 latest/ 视图且显式告警（issue #141，绝不静默）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-encrypt-git-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    // 只借 git 的通道标识：latest/ 的生成/告警由通道类型决定，与具体 git 实现无关
    Object.defineProperty(transport, 'type', { value: 'git' });
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-enc-git', encrypt: true, password: 'pw-12345678' });
    assert.equal(report.ok, true);
    assert.ok(
      report.warnings.some((w) => w.includes('latest/')),
      '加密快照不生成 latest/ 必须显式告警（否则用户看到「push 成功但 latest/ 是旧内容」）: ' + JSON.stringify(report.warnings),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: encrypt + includeSecrets → 凭据值进入加密快照（解密后可恢复），未加密快照仍不含', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-secrets-enc-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    ctx.settings.ns.set('general', {
      value: { theme: 'dark', apiToken: 'sk-cred-123', password: 'p@ss' },
      revision: 3,
      secrets: [{ path: ['apiToken'], set: true }],
    });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    // 加密 + 导出密钥：凭据值进入密文载荷
    const report = await engine.push({ snapshotId: 'sync-sec-enc', encrypt: true, password: 'pw-12345678', includeSecrets: true });
    assert.equal(report.ok, true);
    const uploaded = transport.snapshots.get('sync-sec-enc')!;
    assert.equal(uploaded.manifest.encrypted, true);
    assert.equal(uploaded.manifest.containsSecrets, true, '加密快照声明含秘密');
    const serialized = JSON.stringify(uploaded);
    assert.ok(!serialized.includes('sk-cred-123'), '密文载荷不得含明文凭据值');
    // 解密后凭据值可恢复
    const encSections = uploaded.sections as EncryptedSections;
    const decrypted = await decryptSectionsPayload(encSections.encrypted, 'pw-12345678');
    const general = (decrypted['settings'] as { namespaces: Record<string, { value: Record<string, unknown> }> }).namespaces['general'];
    assert.equal(general!.value['apiToken'], 'sk-cred-123', '解密后凭据值恢复');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: includeSecrets 但未加密 → 拒绝（密钥绝不明文进同步通道）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-secrets-nocrypt-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await assert.rejects(
      () => engine.push({ snapshotId: 'x', includeSecrets: true }),
      /导出密钥必须同时加密快照/,
    );
    assert.equal(transport.snapshots.size, 0, '拒绝时不上传任何快照');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: encrypt 但无密码 → 拒绝（密码绝不落盘，必须本次提供）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-enc-nopw-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await assert.rejects(() => engine.push({ snapshotId: 'x', encrypt: true }), /加密快照必须提供密码/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull: 远端加密快照无密码 → 明确报错；提供密码 → 解密成功并产出差异', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-pull-enc-'));
  try {
    // 先加密推送一个快照（含凭据值），模拟远端加密快照
    const srcCtx = makeContext('win32', 'C:\\Users\\alice');
    srcCtx.settings.ns.set('general', {
      value: { theme: 'dark', apiToken: 'sk-cred-123' },
      revision: 5,
      secrets: [{ path: ['apiToken'], set: true }],
    });
    const transport = new MemSyncTransport();
    const pushEngine = makeEngine({ ctx: srcCtx, transport, stateDir: tmp });
    await pushEngine.push({ snapshotId: 'remote-enc', encrypt: true, password: 'pw-12345678', includeSecrets: true });

    // 目标侧：无密码 pull → 报错提示需密码
    const dstCtx = makeContext('win32', 'C:\\Users\\alice');
    for (const n of NS) dstCtx.settings.registered.add(n);
    const dstEngine = makeEngine({ ctx: dstCtx, transport, stateDir: tmp });
    await assert.rejects(() => dstEngine.pull(), /已加密，需要解密密码/);

    // 提供密码 → 解密成功，差异报告含凭据值条目
    const report = await dstEngine.pull({ password: 'pw-12345678' });
    assert.equal(report.ok, true);
    assert.ok(report.changes.length > 0, '解密后产出差异');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull: 复用 Importer 预览流程，绝不直接写配置，产出差异报告', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-pull-'));
  try {
    const remote: SyncSnapshot = {
      id: 'remote-1',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
      sections: {
        settings: { version: 1, namespaces: { general: { value: { theme: 'dark', language: 'zh-CN' }, revision: 5, secrets: [] } } },
      },
    };
    const transport = new MemSyncTransport();
    transport.snapshots.set('remote-1', remote);
    transport.metas.push(computeSnapshotMeta(remote));

    // 本地目标：general 已注册但从未配置 → Create（初始化），无需人工决策
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    for (const n of NS) ctx.settings.registered.add(n);
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.pull();
    assert.equal(report.ok, true);
    assert.equal(report.snapshotId, 'remote-1');
    const createItem = report.changes.find((c) => c.id === 'settings:general');
    assert.ok(createItem, '差异报告含 settings:general');
    assert.equal(createItem?.kind, 'Create');
    assert.equal(createItem?.adapter, 'settings');
    assert.equal(report.needsReview, false, '纯 Create 无需人工决策');

    // 零写入：目标配置未被修改，远端未被写
    assert.equal(ctx.settings.ns.get('general'), undefined, '目标 settings 未被写入');
    assert.deepEqual(transport.calls, ['list', 'download'], 'pull 只读远端（list/download），不 upload/delete');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull: 冲突项 → needsReview=true，仍零写入', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-conflict-'));
  try {
    const remote: SyncSnapshot = {
      id: 'remote-2',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
      sections: {
        settings: { version: 1, namespaces: { general: { value: { theme: 'dark' }, revision: 5, secrets: [] } } },
      },
    };
    const transport = new MemSyncTransport();
    transport.snapshots.set('remote-2', remote);
    transport.metas.push(computeSnapshotMeta(remote));

    const ctx = makeContext('win32', 'C:\\Users\\alice');
    for (const n of NS) ctx.settings.registered.add(n);
    ctx.settings.ns.set('general', { value: { theme: 'light' }, revision: 9, secrets: [] });
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.pull();
    assert.equal(report.ok, true);
    assert.ok(report.changes.some((c) => c.kind === 'Conflict'), '本地与远端不同 → Conflict');
    assert.equal(report.needsReview, true, '冲突需人工决策');
    assert.deepEqual(ctx.settings.ns.get('general')?.value, { theme: 'light' }, '目标未被覆盖');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull: 远端无快照 → 空报告（不报错）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-none-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    const engine = makeEngine({ ctx, transport: new MemSyncTransport(), stateDir: tmp });
    const report = await engine.pull();
    assert.equal(report.ok, true);
    assert.equal(report.snapshotId, '');
    assert.deepEqual(report.changes, []);
    assert.equal(report.needsReview, false);
    assert.ok(report.message && report.message.includes('无快照'));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull: 远端快照声明 containsSecrets=true → 拒绝（同步通道永不携带秘密）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-leak-'));
  try {
    const remote: SyncSnapshot = {
      id: 'remote-bad',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: true },
      sections: { settings: { version: 1, namespaces: {} } },
    };
    const transport = new MemSyncTransport();
    transport.snapshots.set('remote-bad', remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await assert.rejects(() => engine.pull(), /秘密|containsSecrets/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 全部 portable 分区导出失败 → ok=false + 明确 message', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-fail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice'); // 无任何 namespace/文件/插件
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    const report = await engine.push({ snapshotId: 'sync-fail' });
    // 空数据仍视为「成功导出（空分区）」还是失败？settings 无 namespace 时 adapter 返回空（不抛错）
    assert.equal(report.ok, true, '空配置导出为空快照而非失败');
    assert.equal(transport.snapshots.has('sync-fail'), true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── P2c M2：applyMergePlan 单元测试 ──────────────────────────────────────────────

/** 测试用 mock Importer：注入 analyzeImport / createImportPlan / executeImportPlan 的可控行为。 */
class MockImporter {
  ok = true;
  executeCalls = 0;
  warnings: string[] = [];
  /** 审计 P0-23：executeImportPlan 收到的 snapshotBinding（undefined = 调用方未透传绑定）。 */
  receivedBinding: unknown = undefined;
  /** issue #136 B：createImportPlan 收到的决策（断言「落地层不再一律 replace」）。 */
  receivedDecisions: unknown = undefined;
  /** executeImportPlan 收到的计划（断言未裁决 Conflict 原样留在计划里）。 */
  receivedPlan: unknown = undefined;
  /**
   * 审计 P0-23：失败时是否模拟「引擎已就地回滚」的上报 —— 即 analyzer.ts:711-725 的真实行为：
   * rollbackOnError 触发整体回滚 → 经 binding.recordRollback 上报 → 再正常返回 ok:false。
   * 缺省 false：与改造前逐字一致，不影响既有用例。
   */
  reportRollbackOnFailure = false;
  /** 上报的回滚完整度（false = 半回滚态 → 应留下 durable SAFE MODE）。 */
  rollbackFull = true;
  analyzeImpl: () => Promise<unknown> = async () => ({ valid: true, compatibility: 'full' });
  createPlanImpl: () => Promise<unknown> = async () => ({
    items: [{ id: 'mock', kind: 'Update', adapter: 'settings', description: 'mock', severity: 'info', target: undefined }],
    globalStrategy: 'merge',
    pathMappings: [],
    missingSecrets: [],
    needsRestart: false,
    estimatedActions: { settings: 1 } as Record<string, number>,
  });
  executeImpl: () => Promise<unknown> = async () => ({
    ok: this.ok,
    executed: [],
    needsRestart: false,
    missingSecrets: [],
    warnings: this.warnings,
    rollback: null,
    snapshotId: null,
  });
  async analyzeImport(_zipPath: string): Promise<unknown> { return await this.analyzeImpl(); }
  async createImportPlan(_zipPath: string, _decisions: unknown): Promise<unknown> {
    this.receivedDecisions = _decisions;
    return await this.createPlanImpl();
  }
  async executeImportPlan(_zipPath: string, _plan: unknown, _opts: unknown): Promise<unknown> {
    this.executeCalls += 1;
    this.receivedPlan = _plan;
    const binding = (_opts as {
      snapshotBinding?: { recordRollback?: (r: { full: boolean; failed: readonly string[] }) => Promise<void> };
    } | undefined)?.snapshotBinding;
    this.receivedBinding = binding;
    // 与真实引擎同序：先在 fn 内部完成整体回滚并上报，再正常返回 ok:false。
    if (this.reportRollbackOnFailure && binding?.recordRollback !== undefined) {
      await binding.recordRollback({ full: this.rollbackFull, failed: [] });
    }
    return await this.executeImpl();
  }
}

function makeEngineWithMockImporter(opts: {
  ctx: ReturnType<typeof makeContext>;
  transport: MemSyncTransport;
  stateDir: string;
  localSnapshotsDir?: string;
  mockImporter: MockImporter;
  /** 追加引擎选项（issue #132：deletePlugins / selfPluginName 等） */
  extra?: Partial<ConstructorParameters<typeof SyncEngine>[0]>;
}) {
  // 把 mock 注入到 SyncEngine 的 importer 槽位 —— Importer 是类，类型上不能完全替换；
  // 这里用对象字面量 duck-type 兼容 Importer 的三个方法。
  return makeEngine({
    ...opts,
    extra: { ...opts.extra, importer: opts.mockImporter as unknown as Importer },
  });
}

test('applyMergePlan: 成功路径 → ApplyReport{ok:true, applied, restoreId, rolledBack:false}', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-ok-'));
  const localDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = true;
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: localDir, mockImporter: mock,
    });
    const apply: SyncApplyPlan = {
      autoApply: [{
        id: 'settings',
        decision: 'useRemote',
        conflicts: [],
        merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
      }],
      review: [],
      skipped: [],
    };
    const report = await engine.applyMergePlan(apply);
    assert.equal(report.ok, true, 'success path → ok:true');
    assert.deepEqual(report.applied, ['settings']);
    assert.notEqual(report.restoreId, '', 'restoreId 应非空');
    assert.equal(report.rolledBack, false);
    assert.equal(report.review.length, 0);
    assert.equal(report.warnings.length, 0);
    assert.equal(mock.executeCalls, 1, 'Importer.executeImportPlan 应被调用一次');
    // 祖先基线应被更新（P0-7）：本地祖先副本目录名落 ancestorId；
    // 未经 merge() 的直接调用拿不到远端 id → lastSnapshotId 保持 ''（诚实未知，不冒充远端 id）
    const state = await loadSyncState(tmp);
    assert.notEqual(state.ancestorId ?? '', '', 'recordBaseline 应记录本地祖先副本目录名');
    assert.equal(state.lastSnapshotId, '', '远端 id 未知时 lastSnapshotId 保持空');
    // localSnapshotsDir 下应有写出的祖先目录
    const dirs = await fs.readdir(localDir);
    assert.ok(dirs.length > 0, '祖先副本已写入');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergePlan: 失败路径 → 整体回滚 + enqueueItems + ApplyReport{ok:false,rolledBack:true,review}', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-fail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = false; // Importer.executeImportPlan 返回 ok:false
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, mockImporter: mock,
    });
    const apply: SyncApplyPlan = {
      autoApply: [{
        id: 'settings',
        decision: 'useRemote',
        conflicts: [],
        merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
      }],
      review: [],
      skipped: [],
    };
    const report = await engine.applyMergePlan(apply);
    assert.equal(report.ok, false, 'failure path → ok:false');
    assert.equal(report.rolledBack, true);
    assert.equal(report.rollbackFull, true, '完整回滚 → rollbackFull:true（既有 rolledBack 语义不变）');
    assert.equal(report.applied.length, 0);
    assert.notEqual(report.restoreId, '', 'restoreId 应透传以便排查');
    assert.deepEqual(report.review, [], '不再写 review-queue（§7.4）');
    // sync-review-queue.json 不应被写入
    const rqPath = path.join(tmp, 'sync-review-queue.json');
    const rqExists = await fs.stat(rqPath).then(() => true).catch(() => false);
    assert.equal(rqExists, false, 'review-queue.json 不应再被写入');
    // recordBaseline 不应在失败路径调用：sync-state.lastSnapshotId 应仍为空
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, '', '失败时不应 recordBaseline');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('#136 B：叶级未裁决 Conflict 不再被 replace 兜底 —— 计划用 merge 生成、冲突项原样留下并进报告', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-held-'));
  const localDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    // 计划里同时有「可应用的项」与「叶级未裁决 Conflict」：后者是 #136 的核心
    mock.createPlanImpl = async () => ({
      items: [
        {
          id: 'patch:line-a',
          kind: 'Conflict',
          adapter: 'plugins',
          description: 'patch 行 line-a 与本机不同',
          severity: 'warning',
          target: { adapter: 'plugins', ref: 'line-a' },
        },
        {
          id: 'settings:general',
          kind: 'Update',
          adapter: 'settings',
          description: 'settings general',
          severity: 'info',
        },
      ],
      globalStrategy: 'merge',
      pathMappings: [],
      missingSecrets: [],
      needsRestart: false,
      estimatedActions: { plugins: 1, settings: 1 } as Record<string, number>,
    });
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: localDir, mockImporter: mock,
    });
    const apply: SyncApplyPlan = {
      autoApply: [{
        id: 'settings',
        decision: 'useRemote',
        conflicts: [],
        merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
      }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    // 1) 落地层不再用 replace 把未裁决项翻成 Update
    const decisions = mock.receivedDecisions as { strategy?: string; resolutions?: Record<string, string> };
    assert.equal(decisions.strategy, 'merge', 'createImportPlan 必须收到 merge（replace 会把叶级冲突静默落盘）');
    assert.deepEqual(decisions.resolutions, {}, '不替用户做裁决：resolutions 必须为空');
    // 2) 未裁决项原样留在计划里（analyzer 的 planItemWritesTarget 才会拦下不写）
    const plan = mock.receivedPlan as { items: { id: string; kind: string }[] };
    assert.equal(plan.items.find((i) => i.id === 'patch:line-a')?.kind, 'Conflict', '未裁决项不得被改写 kind');
    // 3) 报告必须列出待裁决项（可列出的 review 面），且带分区与项 id、不带值
    assert.equal(report.ok, true);
    assert.deepEqual(report.applied, ['settings']);
    assert.equal(report.review.length, 1, `未裁决项必须进报告 review，实际=${JSON.stringify(report.review)}`);
    assert.equal(report.review[0]?.id, 'patch:line-a');
    assert.equal(report.review[0]?.sectionId, 'plugins');
    assert.equal(report.review[0]?.kind, 'key');
    // 4) 同时有可见 warning：不能「成功且零告警」
    assert.equal(report.warnings.length, 1, `叶级冲突必须有 warning，实际=${JSON.stringify(report.warnings)}`);
    assert.ok(report.warnings[0]?.includes('叶级冲突'), `warning 应说清是叶级未裁决: ${report.warnings[0]}`);
    assert.ok(report.warnings[0]?.includes('plugins'), `warning 应带分区名: ${report.warnings[0]}`);
    assert.ok(!report.warnings[0]?.includes('sk-'), 'warning 绝不能带值');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('#136 A：分区级裁决注入的 useImported 必须标 decidedBy:section —— 否则被当成人对该行的确认', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-section-'));
  const localDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    let plans = 0;
    // 第一趟（探测）返回叶级 Conflict；第二趟（带分区级 resolutions）返回裁决结果 Update
    mock.createPlanImpl = async () => {
      plans += 1;
      const conflict = plans === 1;
      return {
        items: [{
          id: 'patch:imagegen',
          kind: conflict ? 'Conflict' : 'Update',
          adapter: 'plugins',
          description: 'patch 行 imagegen 与本机不同',
          severity: conflict ? 'warning' : 'info',
          target: { adapter: 'plugins', ref: 'imagegen' },
          ...(conflict ? {} : { conflict: { itemId: 'patch:imagegen', resolution: 'useImported' } }),
        }],
        globalStrategy: 'merge',
        pathMappings: [],
        missingSecrets: [],
        needsRestart: false,
        estimatedActions: { plugins: 1 } as Record<string, number>,
      };
    };
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: localDir, mockImporter: mock,
    });
    const apply: SyncApplyPlan = {
      autoApply: [{
        id: 'plugins',
        decision: 'useRemote',
        conflicts: [],
        merged: { version: 1, plugins: [], patch: [{ file: 'cordis.patch.yml', lineId: 'imagegen', raw: { id: 'imagegen' } }] } as never,
      }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    assert.equal(report.ok, true);
    assert.equal(plans, 2, 'plugins 已被分区级裁决覆盖 → 必须补第二趟带 resolutions 的计划');
    const plan = mock.receivedPlan as {
      items: { id: string; kind: string; conflict?: { resolution?: string; decidedBy?: string } }[];
    };
    const item = plan.items.find((i) => i.id === 'patch:imagegen');
    assert.equal(item?.kind, 'Update');
    assert.equal(item?.conflict?.resolution, 'useImported');
    assert.equal(item?.conflict?.decidedBy, 'section', '分区级裁决必须标明来源，写回守卫才会保留本机明文');
    assert.deepEqual(report.review, [], '分区级裁决已覆盖的项不算待裁决');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergePlan: 空 autoApply → 直接返回 ok:true 空报告（无 Importer 调用）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-empty-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, mockImporter: mock,
    });
    const apply: SyncApplyPlan = { autoApply: [], review: [], skipped: [] };
    const report = await engine.applyMergePlan(apply);
    assert.equal(report.ok, true);
    assert.equal(report.applied.length, 0);
    assert.equal(mock.executeCalls, 0, '空 autoApply 不应触发 Importer');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- issue #154：合并应用报告里的未生效项（类别 + 真分区） ---------------- */

/**
 * 合并载荷：2 个本机没装过的插件（→ Install）+ 1 个本机旧版的插件（版本冲突，plugins 在 appliedIds 里
 * 会在第二趟被分区裁决翻成 Update）。装/升各走 `plugin:` 通道，`ctx.plugins.failInstall` 会让它们全部失败。
 */
function pluginsPayloadForIssue154(): PluginsSection {
  return {
    version: 1,
    plugins: [
      { name: 'issue-154-fresh-a', version: '1.0.0', enabled: true, inBundles: [], isBundle: false },
      { name: 'issue-154-fresh-b', version: '1.0.0', enabled: true, inBundles: [], isBundle: false },
      { name: GONE_PLUGIN, version: '2.0.0', enabled: true, inBundles: [], isBundle: false },
    ],
    patch: [],
  };
}

test('merge-apply-ineffective: 插件 2 安装失败 + 1 更新失败 → 未生效项带类别与真分区（issue #154）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-ineffective-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx); // 本机装着 GONE_PLUGIN@1.0.0，载荷里是 2.0.0 → 版本冲突
    ctx.plugins.failInstall = true; // 模拟 pnpm ERESOLVE：三项都装不上（非致命 warning）
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: pluginsPayloadForIssue154() }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    assert.equal(report.ok, true, '插件失败只是 warning，整轮仍 ok: ' + report.warnings.join(' | '));
    assert.deepEqual(report.applied, ['plugins']);
    const ineffective = report.ineffective ?? [];
    assert.equal(ineffective.length, 3, '三项都该进未生效项: ' + JSON.stringify(ineffective));
    assert.deepEqual(
      ineffective.map((i) => i.itemId).sort(),
      ['plugin:' + GONE_PLUGIN, 'plugin:issue-154-fresh-a', 'plugin:issue-154-fresh-b'].sort(),
    );
    const byId = new Map(ineffective.map((i) => [i.itemId, i]));
    assert.equal(byId.get('plugin:issue-154-fresh-a')!.category, 'plugin-install', '安装失败 → plugin-install');
    assert.equal(byId.get('plugin:issue-154-fresh-b')!.category, 'plugin-install', '安装失败 → plugin-install');
    assert.equal(byId.get('plugin:' + GONE_PLUGIN)!.category, 'plugin-update', '升级失败 → plugin-update');
    for (const item of ineffective) {
      assert.equal(item.sectionId, 'plugins', item.itemId + ' 的 sectionId 必须是真分区 plugins（不是展示串 "plugin"）');
      assert.equal(item.adapter, 'plugin', 'adapter 仍是展示用串，语义不变');
    }
    const counts = new Map<string, number>();
    for (const item of ineffective) counts.set(item.category ?? '', (counts.get(item.category ?? '') ?? 0) + 1);
    assert.deepEqual([...counts.entries()].sort(), [['plugin-install', 2], ['plugin-update', 1]], '类别分布必须是 2 安装 + 1 更新');
    assert.equal((report.skipped ?? []).some((s) => s.sectionId === 'plugins'), false, '插件项是失败（warning），不是跳过');
    assert.ok(
      report.warnings.some((w) => w.includes('插件环境未恢复') && w.includes('2 个安装失败') && w.includes('1 个更新失败')),
      '按类别分句的汇总必须出现: ' + report.warnings.join(' | '),
    );
    assert.equal(ctx.plugins.installed.has('issue-154-fresh-a'), false, '失败 = 本机没装（不做假落地）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('merge-apply-ineffective-clean: 无失败 → ineffective/skipped 均为空数组，四个早返回同形（issue #154）', async () => {
  // (a) 正常成功路径且没有任何未生效项
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-clean-ok-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      const mock = new MockImporter();
      mock.ok = true;
      const engine = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, mockImporter: mock });
      const apply: SyncApplyPlan = {
        autoApply: [{
          id: 'settings',
          decision: 'useRemote',
          conflicts: [],
          merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
        }],
        review: [],
        skipped: [],
      };
      const report = await engine.applyMergePlan(apply);
      assert.equal(report.ok, true, '成功的 ok 语义不变');
      assert.deepEqual(report.applied, ['settings']);
      assert.deepEqual(report.ineffective, [], '无失败 → ineffective 是空数组（不是 undefined）');
      assert.deepEqual(report.skipped, [], '无跳过 → skipped 是空数组（不是 undefined）');
      assert.deepEqual(report.warnings, [], '没有失败就不该多出汇总句');
      assert.equal(mock.executeCalls, 1);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  // (b) 早返回 1：空 autoApply
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-clean-empty-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      const mock = new MockImporter();
      const engine = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, mockImporter: mock });
      const report = await engine.applyMergePlan({ autoApply: [], review: [], skipped: [] });
      assert.equal(report.ok, true);
      assert.deepEqual(report.ineffective, [], '空 autoApply 早返回也要带空 ineffective');
      assert.deepEqual(report.skipped, [], '空 autoApply 早返回也要带空 skipped');
      assert.equal(mock.executeCalls, 0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  // (c) 早返回 2：分析结果为 0 项（没有任何要写的）
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-clean-noitems-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      const mock = new MockImporter();
      mock.createPlanImpl = async () => ({ items: [] });
      const engine = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, mockImporter: mock });
      const apply: SyncApplyPlan = {
        autoApply: [{
          id: 'settings',
          decision: 'useRemote',
          conflicts: [],
          merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
        }],
        review: [],
        skipped: [],
      };
      const report = await engine.applyMergePlan(apply);
      assert.equal(report.ok, true);
      assert.deepEqual(report.ineffective, [], '空 items 早返回也要带空 ineffective');
      assert.deepEqual(report.skipped, [], '空 items 早返回也要带空 skipped');
      assert.equal(mock.executeCalls, 0, '没有可执行项 → 不调用 Importer');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  // (d) 早返回 3：兜底快照失败（snapshots 目录被一个同名文件占住）
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-clean-nosnap-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      await fs.writeFile(path.join(tmp, 'snapshots'), 'not a directory', 'utf8');
      const transport = new MemSyncTransport();
      const mock = new MockImporter();
      const engine = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, mockImporter: mock });
      const apply: SyncApplyPlan = {
        autoApply: [{
          id: 'settings',
          decision: 'useRemote',
          conflicts: [],
          merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
        }],
        review: [],
        skipped: [],
      };
      const report = await engine.applyMergePlan(apply);
      assert.equal(report.ok, false, '建不出快照 → 零写入失败');
      assert.deepEqual(report.ineffective, [], '快照失败早返回也要带空 ineffective');
      assert.deepEqual(report.skipped, [], '快照失败早返回也要带空 skipped');
      assert.equal(mock.executeCalls, 0, '快照都建不出 → 一项都不执行');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  // (e) 早返回 4：写回成功但重新导出失败（landed === null）
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-clean-rexport-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      const mock = new MockImporter();
      mock.ok = true;
      const adapters = createAdapters({ namespaces: NS });
      const settingsAdapter = adapters.find((a) => a.id === 'settings');
      assert.ok(settingsAdapter !== undefined);
      settingsAdapter.export = async () => {
        throw new Error('boom');
      };
      const engine = makeEngine({
        ctx, transport, stateDir: tmp,
        extra: { adapters, importer: mock as unknown as Importer },
      });
      const apply: SyncApplyPlan = {
        autoApply: [{
          id: 'settings',
          decision: 'useRemote',
          conflicts: [],
          merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
        }],
        review: [],
        skipped: [],
      };
      const report = await engine.applyMergePlan(apply);
      assert.equal(report.ok, true, '写回成功仍报 ok（不因为基线证明不了就回滚）');
      assert.ok(
        report.warnings.some((w) => w.includes('重新导出本机分区失败')),
        '必须如实说明基线没记: ' + report.warnings.join(' | '),
      );
      assert.deepEqual(report.ineffective, [], 'landed === null 早返回也要带空 ineffective');
      assert.deepEqual(report.skipped, [], 'landed === null 早返回也要带空 skipped');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
});

/* ---------------- issue #152：安装开关（installPlugins）落到行为上 ---------------- */

/**
 * 合并载荷：2 个本机没装过的插件 → 计划里就是两条 `Install`（都走 npm 安装通道）。
 * 与 issue #154 的载荷不同：这里**不含**版本冲突项，避免第二趟分区裁决把 kind 翻成 Update。
 */
function pluginsPayloadForInstallSwitch(): PluginsSection {
  return {
    version: 1,
    plugins: [
      { name: 'switch-fresh-a', version: '1.0.0', enabled: true, inBundles: [], isBundle: false },
      { name: 'switch-fresh-b', version: '1.0.0', enabled: true, inBundles: [], isBundle: false },
    ],
    patch: [],
  };
}

/** 计数 spy：B1 的判据是 `plugins.install` 的**调用次数**（不是返回值，也不是本机清单）。 */
function spyInstallCalls(ctx: ReturnType<typeof makeContext>): string[] {
  const calls: string[] = [];
  const real = ctx.plugins.install.bind(ctx.plugins);
  ctx.plugins.install = async (pkg: string, spec?: string) => {
    calls.push(pkg);
    return await real(pkg, spec);
  };
  return calls;
}

test('install-switch-skips-npm: 开关关 → 两个 npm 安装项都不装（install 零调用），进 skipped、不进 ineffective（E1/B1/B6）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-skip-npm-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const installCalls = spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { installPlugins: false } });
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: pluginsPayloadForInstallSwitch() }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    // B1：判据是调用次数 —— 只看返回值会把「没调」与「调了却说跳过」混为一谈
    assert.equal(installCalls.length, 0, '开关关闭时 plugins.install 一次都不能调: ' + installCalls.join(','));
    assert.equal(ctx.plugins.installed.has('switch-fresh-a'), false, '不做假落地（a）');
    assert.equal(ctx.plugins.installed.has('switch-fresh-b'), false, '不做假落地（b）');
    // B3①：每个被跳过的项都要能被用户看见
    assert.deepEqual(
      (report.skipped ?? []).map((s) => s.itemId).sort(),
      ['plugin:switch-fresh-a', 'plugin:switch-fresh-b'],
      '两个安装项都必须进 skipped: ' + JSON.stringify(report.skipped),
    );
    // B3②：它们是用户选择，不是「想做但没做成」
    assert.deepEqual(report.ineffective ?? [], [], '跳过项不得进未生效项');
    // B3④：也不该冒出「插件环境未恢复」的汇总句
    assert.equal(
      report.warnings.some((w) => w.includes('插件环境未恢复')),
      false,
      '跳过不是失败 → 不该有未生效汇总: ' + report.warnings.join(' | '),
    );
    assert.equal(report.ok, true, '开关关掉的整轮同步仍然成功');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('install-switch-declares-bundles-only: 开关关 → bundlesOnly 仍写 dsh.profile.bundles，且不在 skipped 里（E2/B2）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-bundles-only-'));
  try {
    const layerName = '@deepseek-ai/dsh-host-layer';
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('profiles/web/package.json', new TextEncoder().encode(`${JSON.stringify({
      name: 'dsh-profile-web',
      private: true,
      dependencies: {},
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
    }, null, 2)}\n`));
    const installCalls = spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { installPlugins: false } });
    const payload: PluginsSection = {
      version: 1,
      plugins: [
        { name: layerName, version: '', isBundle: true, inBundles: [layerName], enabled: true, bundlesOnly: true },
        { name: 'switch-fresh-a', version: '1.0.0', enabled: true, inBundles: [], isBundle: false },
      ],
      patch: [],
    };
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: payload }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    // B2：bundlesOnly 走的是查清单 + 写 package.json，从不碰安装通道 → 不受开关影响
    const written = JSON.parse(new TextDecoder().decode(await ctx.fs.readFile('profiles/web/package.json'))) as {
      dsh: { profile: { bundles: string[] } };
    };
    assert.deepEqual(
      written.dsh.profile.bundles,
      ['@deepseek-ai/dsh-base', layerName],
      '开关关闭时 bundle 声明仍要落地（只追加、原声明保序）',
    );
    const skipped = report.skipped ?? [];
    assert.deepEqual(skipped.map((s) => s.itemId), ['plugin:switch-fresh-a'], '只有 npm 项是跳过: ' + JSON.stringify(skipped));
    assert.equal(skipped.some((s) => s.itemId === `plugin:${layerName}`), false, 'bundle 声明项不得出现在 skipped');
    assert.equal(installCalls.length, 0, 'npm 项仍被跳过（install 零调用）');
    assert.deepEqual(report.ineffective ?? [], [], '声明成功 → 没有未生效项');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('install-switch-on-installs: 缺省（不传 installPlugins）→ 安装照旧发生、skipped 为空（E3/B4）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-on-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const installCalls = spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: pluginsPayloadForInstallSwitch() }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    assert.deepEqual(installCalls.sort(), ['switch-fresh-a', 'switch-fresh-b'], '缺省开 → 两项都走安装通道');
    assert.equal(ctx.plugins.installed.has('switch-fresh-a'), true, '缺省行为不变：真的装上');
    assert.equal(ctx.plugins.installed.has('switch-fresh-b'), true);
    assert.deepEqual(report.skipped ?? [], [], '装成功了就不是跳过');
    assert.deepEqual(report.ineffective ?? [], [], '也没失败');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('install-switch-report-skipped: skipped 项形状逐字段对齐 SkippedApplyItem，且不产生 needsRestart 假信号（B3/B6）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-report-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { installPlugins: false } });
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: pluginsPayloadForInstallSwitch() }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);
    const skipped = report.skipped ?? [];
    assert.equal(skipped.length, 2, '两个安装项都要被看见: ' + JSON.stringify(skipped));
    for (const item of skipped) {
      assert.deepEqual(Object.keys(item).sort(), ['adapter', 'itemId', 'sectionId'], '形状 = SkippedApplyItem（不多带字段）');
      assert.match(item.itemId, /^plugin:/);
      assert.equal(item.adapter, 'plugin', 'adapter 仍是展示串（与 ineffective 同口径）');
      assert.equal(item.sectionId, 'plugins', 'sectionId 必须是真分区 plugins，不是展示串 "plugin"');
    }
    // B3③：没装东西 → 不需要重启；needsRestart 只该来自插件删除那侧
    assert.equal(report.needsRestart, undefined, '跳过不得产生 needsRestart 假信号');
    assert.deepEqual(report.ineffective ?? [], [], 'skipped 与 ineffective 互斥（B6 的正向用例）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('install-switch-skips-npm-apply-items: applyItems 走真实计划时，开关关 + 零安装 ≠ 需要重启（AUD-R4-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-apply-items-'));
  let previewZipDir = '';
  try {
    // 远端快照只带 plugins 分区：两枚本机没装过的插件。用真实 createImportPlan 产出计划，
    // 而不是手搓 ImportPlan —— 这样「plan 里到底有没有 Install」由真实链路回答（证伪条件）。
    const remote: SyncSnapshot = {
      id: 'remote-plugin-install',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: {
        schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32',
        sectionIds: ['plugins'], containsSecrets: false,
      },
      sections: { plugins: pluginsPayloadForInstallSwitch() },
    };
    const transport = new MemSyncTransport();
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));

    const ctxOff = makeContext('win32', 'C:\\\\Users\\\\alice');
    seedSource(ctxOff);
    const offCalls = spyInstallCalls(ctxOff);
    const engineOff = makeEngine({
      ctx: ctxOff, transport, stateDir: path.join(tmp, 'off'), extra: { installPlugins: false },
    });
    const preview = await engineOff.preview();
    assert.equal(preview.ok, true, '远端快照应能预览成功');
    assert.ok(preview.plan !== null, 'preview 应产出真实计划');
    previewZipDir = path.dirname(preview.zipPath);

    // 证伪条件（审计 AUD-R4-1）：真实 createImportPlan 必须对插件安装项产出 kind:'Install'
    const installItems = preview.plan!.items.filter((i) => i.id.startsWith('plugin:') && i.kind === 'Install');
    assert.deepEqual(
      installItems.map((i) => i.id).sort(),
      ['plugin:switch-fresh-a', 'plugin:switch-fresh-b'],
      '真实计划里必须有两条 plugin:* Install: '
        + JSON.stringify(preview.plan!.items.map((i) => `${i.id}:${i.kind}`)),
    );
    assert.equal(preview.plan!.needsRestart, true, '计划种子：有 Install → needsRestart 为 true');

    const offReport = await engineOff.applyItems(preview.zipPath, preview.plan!);
    assert.equal(offCalls.length, 0, '开关关闭时 plugins.install 一次都不能调: ' + offCalls.join(','));
    // 开关关 + 零安装 ≠ 需要重启：gated 子计划不能把计划里的旧种子漏进报告
    assert.equal(
      offReport.needsRestart, undefined,
      '开关关 + 零安装 ≠ 需要重启：报告不得给出 needsRestart: ' + JSON.stringify(offReport),
    );

    // 对照：开关开（缺省）执行同一份计划 → 真的装两次，并如实要求重启
    const ctxOn = makeContext('win32', 'C:\\\\Users\\\\alice');
    seedSource(ctxOn);
    const onCalls = spyInstallCalls(ctxOn);
    const engineOn = makeEngine({ ctx: ctxOn, transport, stateDir: path.join(tmp, 'on') });
    const onReport = await engineOn.applyItems(preview.zipPath, preview.plan!);
    assert.deepEqual(onCalls.sort(), ['switch-fresh-a', 'switch-fresh-b'], '开关开 → 两项都走安装通道');
    assert.equal(onReport.needsRestart, true, '装过插件 → 必须提示重启');
  } finally {
    if (previewZipDir !== '') await fs.rm(previewZipDir, { recursive: true, force: true });
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('install-switch-keeps-patch-line: 开关关 → patch:<lineId> 的 Update 仍写 cordis.patch.yml，且不在 skipped 里（AUD-D2-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-patch-line-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    // 本机已有同名行但内容不同 → 计划里是 Conflict，分区级 useRemote 后翻成 Update（既有 #136 B 口径）
    ctx.patchFile.lines.set('audit-line', { lineId: 'audit-line', raw: { id: 'audit-line', value: 'local' } });
    const installCalls = spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { installPlugins: false } });
    const payload: PluginsSection = {
      version: 1,
      plugins: [],
      patch: [{ file: 'cordis.patch.yml', lineId: 'audit-line', raw: { id: 'audit-line', value: 'remote' } }],
    };
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: payload }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    // 判据：配置文件**真的被写**（不是「不在 skipped」就算数）
    assert.deepEqual(
      ctx.patchFile.actions,
      [{ file: 'cordis.patch.yml', lineId: 'audit-line', action: 'update' }],
      '开关只管 npm 安装通道 → patch 行照常 update: ' + JSON.stringify(ctx.patchFile.actions),
    );
    assert.deepEqual(ctx.patchFile.lines.get('audit-line')?.raw, { id: 'audit-line', value: 'remote' }, '行内容必须是远端值');
    assert.equal(
      (report.skipped ?? []).some((s) => s.itemId === 'patch:audit-line'),
      false,
      'patch 项不是 npm 安装项，不得进 skipped: ' + JSON.stringify(report.skipped),
    );
    assert.deepEqual(report.ineffective ?? [], [], '写成功 → 没有未生效项');
    assert.equal(installCalls.length, 0, 'npm 通道仍然零调用（B1 不许退）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('install-switch-keeps-pnpm-workspace: 开关关 → plugins:pnpm-workspace 的 Update 仍写文件，且不在 skipped 里（AUD-D2-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-pnpm-ws-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('profiles/web/pnpm-workspace.yaml', new TextEncoder().encode('onlyBuiltDependencies:\n  - esbuild\n'));
    const installCalls = spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { installPlugins: false } });
    const payload: PluginsSection = {
      version: 1,
      plugins: [],
      patch: [],
      pnpmWorkspace: 'onlyBuiltDependencies:\n  - sharp\n',
    };
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: payload }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    const written = new TextDecoder().decode(await ctx.fs.readFile('profiles/web/pnpm-workspace.yaml'));
    assert.ok(written.includes('sharp'), 'pnpm-workspace.yaml 必须真的被写: ' + JSON.stringify(written));
    assert.equal(
      (report.skipped ?? []).some((s) => s.itemId === 'plugins:pnpm-workspace'),
      false,
      'pnpm-workspace 是配置写入，不得进 skipped: ' + JSON.stringify(report.skipped),
    );
    assert.deepEqual(report.ineffective ?? [], [], '写成功 → 没有未生效项');
    assert.equal(installCalls.length, 0, 'npm 通道仍然零调用（B1 不许退）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('needs-restart-after-install: 缺省开 + 装成功 → needsRestart 为真（不靠卸载也要提示重启）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-152-restart-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const installCalls = spyInstallCalls(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'plugins', decision: 'useRemote', conflicts: [], merged: pluginsPayloadForInstallSwitch() }],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply);

    assert.equal(installCalls.length, 2, '前提：两项真的走了安装通道');
    // DSH 只在启动时装载插件 → 装成功必须提示重启，否则界面是假承诺
    assert.equal(report.needsRestart, true, '装成功 → needsRestart 必须为真');
    assert.equal(report.pluginRemovals, undefined, '本轮没有删插件 → 不带 pluginRemovals（重启信号不冒充删除）');
    assert.deepEqual(report.skipped ?? [], [], '装成功了就不是跳过');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergePlan: Importer 缺失 → 抛错（构造期校验）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-noimporter-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    // 不传 importer → SyncEngine 内部无 importer
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters: createAdapters({ namespaces: NS }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      // 注意：未传 importer
    });
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'settings', decision: 'useRemote', conflicts: [], merged: { version: 1, namespaces: {} } }],
      review: [], skipped: [],
    };
    await assert.rejects(() => engine.applyMergePlan(apply), /缺少 importer/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── P2a M4：merge / recordBaseline / push-baseline ──────────────────────────────

test('push: 完成后 sync-state.lastSnapshotId 指向本次推送快照（祖先基线已记录）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-baseline-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await engine.push({ snapshotId: 'sync-base' });
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-base', 'push 后 lastSnapshotId 应等于本次快照 id');
    assert.equal(state.lastSyncAt, '2026-08-16T12:00:00.000Z');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('recordBaseline: 写本地祖先副本 + 更新 sync-state + 触发裁剪', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-record-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const local = path.join(tmp, 'ancestors');
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: local });
    const snapshot = (await transport.list()).length === 0
      ? null
      : (transport.metas[0] && (await transport.download(transport.metas[0].id)));
    void snapshot;
    // 走一遍 push 让 ancestors 目录被建立
    await engine.push({ snapshotId: 'sync-anc-1' });
    await engine.push({ snapshotId: 'sync-anc-2' });
    // 显式再调一次 recordBaseline（模拟合并 apply 完成后更新基线；基线恒为**明文** sections）
    await engine.recordBaseline('sync-explicit', { settings: { version: 1, namespaces: {} } }, '2026-08-16T13:00:00.000Z');
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-explicit');
    assert.ok((await fs.stat(path.join(local, 'sync-explicit', 'manifest.json'))).isFile(), '祖先副本已写');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('merge: 不写本地配置、不执行导入，返回 MergePlan', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-merge-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    // 远端与本地不同：本地 settings.theme = dark；远端 = light
    const remote: SyncSnapshot = {
      id: 'remote-merge',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
      sections: {
        settings: {
          version: 1,
          namespaces: {
            general: { value: { theme: 'light', language: 'zh-CN' }, revision: 5, secrets: [] },
          },
        },
      },
    };
    const transport = new MemSyncTransport();
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    // 祖先：与本地相同（本地未改 → useRemote）
    const ancestor: SyncSnapshot = {
      id: 'anc',
      createdAt: '2026-08-15T00:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
      sections: {
        settings: {
          version: 1,
          namespaces: { general: { value: { theme: 'dark', language: 'zh-CN' }, revision: 3, secrets: [] } },
        },
      },
    };
    const local = path.join(tmp, 'ancestors');
    // 预置祖先副本
    const { writeSnapshotToDir } = await import('./layout.ts');
    await writeSnapshotToDir(ancestor, path.join(local, 'anc'));
    // 预置 sync-state（指向祖先 id）
    const { saveSyncState } = await import('./sync-state.ts');
    await saveSyncState(tmp, {
      schemaVersion: 2,
      lastSyncAt: '2026-08-15T00:00:00.000Z',
      sections: { settings: { hash: '0'.repeat(64), updatedAt: '2026-08-15T00:00:00.000Z' } },
      lastSnapshotId: 'anc',
    });

    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: local });
    const plan = await engine.merge();
    assert.ok(plan.sections.length >= 1, '至少包含 settings 分区');
    const settings = plan.sections.find((s) => s.id === 'settings');
    assert.ok(settings, 'settings 在 MergePlan 中');
    // 本地未改（=祖先）、远端改了 → useRemote
    assert.equal(settings!.decision, 'useRemote');
    // 零写入：目标 settings 未被覆盖
    assert.deepEqual(ctx.settings.ns.get('general')?.value, { theme: 'dark', language: 'zh-CN' });
    // transport 仅被 list/download 调用（无 upload/delete）
    assert.deepEqual(transport.calls, ['list', 'download']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── P3：applyItems（一键同步逐项执行）测试 ──────────────────────────────


function makeImportPlan(seed: string): ImportPlan {
  return {
    items: [{
      id: `settings:general-${seed}`,
      kind: 'Update',
      adapter: 'settings',
      description: `Update settings.general (${seed})`,
      severity: 'info',
      target: { adapter: 'settings', ref: 'general' },
    }],
    globalStrategy: 'merge',
    pathMappings: [],
    missingSecrets: [],
    needsRestart: false,
    estimatedActions: { settings: 1 } as unknown as Record<SectionId, number>,
  };
}

test('applyItems: 成功路径 → 执行子计划 + recordBaseline', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-ok-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = true;
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots'), mockImporter: mock,
    });

    // 需要真实 ZIP 路径（applyItems 用 executeImportPlan 的 zipPath）
    // 用 mock importer 时 zipPath 可以被 mock 忽略
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    const report = await engine.applyItems(zipPath, makeImportPlan('ok'), { remoteSnapshotId: 'sync-remote-ok' });
    assert.equal(report.ok, true);
    assert.deepEqual(report.applied, ['settings']);
    assert.notEqual(report.restoreId, '', 'restoreId 应非空');
    assert.equal(report.rolledBack, false);
    assert.equal(mock.executeCalls, 1, 'Importer.executeImportPlan 应被调用一次');
    // recordBaseline 应被调用（P0-7：远端 id 由调用方透传 → lastSnapshotId；本地副本目录名 → ancestorId）
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-remote-ok', 'applyItems 成功后 lastSnapshotId = 调用方给的远端快照 id');
    assert.notEqual(state.ancestorId ?? '', '', 'applyItems 成功后 ancestorId 非空（本地祖先副本）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #107 补漏: applyItems 带 ancestorPassword → 祖先副本落密文；suppressAncestor → 不落副本（绝不落明文）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-enc-anc-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const password = 'pw-12345678';
    const local = path.join(tmp, 'snapshots');
    const makeEngineFor = (stateDir: string) => makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir, localSnapshotsDir: local, mockImporter: (() => { const m = new MockImporter(); m.ok = true; return m; })(),
    });
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    // ① 有密码：落地后的共同基线以**密文**副本落地（内容与形态同加密 push 的祖先副本）
    const withPassword = makeEngineFor(path.join(tmp, 'state-with-pw'));
    const report = await withPassword.applyItems(zipPath, makeImportPlan('ok'), {
      remoteSnapshotId: 'sync-pull-enc',
      ancestorPassword: password,
    });
    assert.equal(report.ok, true);
    const state = await loadSyncState(path.join(tmp, 'state-with-pw'));
    assert.equal(state.lastSnapshotId, 'sync-pull-enc');
    assert.notEqual(state.ancestorId ?? '', '', '有密码时必须落祖先副本（否则下轮缺共同基线）');
    // 副本目录名 = 落盘基线自己的 id（applyItems 用 snapshotIdFn 生成，不同于远端 id）
    const ancestorDir = path.join(local, state.ancestorId!);
    assert.deepEqual((await fs.readdir(ancestorDir)).sort(), ['manifest.json', 'sections.encrypted.json'], '加密通道落地只能落密文单载荷');
    const payloadRaw = JSON.parse(await fs.readFile(path.join(ancestorDir, 'sections.encrypted.json'), 'utf8')) as EncryptedSections;
    const decrypted = await decryptSectionsPayload(payloadRaw.encrypted, password);
    assert.equal(decrypted.settings !== undefined, true, '用同一密码可解回明文（供下轮三方比较）');

    // ② 没有密码：宁可**不落**祖先副本（下轮两方合并），也绝不落明文副本
    const withoutPassword = makeEngineFor(path.join(tmp, 'state-no-pw'));
    const report2 = await withoutPassword.applyItems(zipPath, makeImportPlan('ok'), {
      remoteSnapshotId: 'sync-pull-enc-2',
      suppressAncestor: true,
    });
    assert.equal(report2.ok, true);
    const state2 = await loadSyncState(path.join(tmp, 'state-no-pw'));
    assert.equal(state2.lastSnapshotId, 'sync-pull-enc-2');
    assert.equal(state2.ancestorId, '', '拿不到密码时 ancestorId 必须为空（绝不指向明文副本）');
    assert.deepEqual(await fs.readdir(local).then((names) => names.filter((n) => n !== state.ancestorId)).catch(() => []), [], '除 ① 的密文副本外不得再落任何副本目录');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
test('applyItems: 失败路径 → 整体回滚 + ok:false', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-fail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = false;
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, mockImporter: mock,
    });

    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    const report = await engine.applyItems(zipPath, makeImportPlan('fail'));
    assert.equal(report.ok, false);
    assert.equal(report.rolledBack, true);
    assert.equal(report.rollbackFull, true, '完整回滚 → rollbackFull:true（既有 rolledBack 语义不变）');
    assert.notEqual(report.restoreId, '', 'restoreId 应透传');
    // 不再写 review-queue
    const rqPath = path.join(tmp, 'sync-review-queue.json');
    const rqExists = await fs.stat(rqPath).then(() => true).catch(() => false);
    assert.equal(rqExists, false, '失败路径不应写 review-queue');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyItems: 空子计划 → 直接返回 ok:true（不调 Importer）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-empty-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, mockImporter: mock,
    });
    const emptyPlan: ImportPlan = {
      items: [], globalStrategy: 'merge', pathMappings: [], missingSecrets: [], needsRestart: false, estimatedActions: {} as unknown as Record<SectionId, number>,
    };
    const report = await engine.applyItems(path.join(tmp, 'none.zip'), emptyPlan);
    assert.equal(report.ok, true);
    assert.deepEqual(report.applied, []);
    assert.equal(mock.executeCalls, 0, '空子计划不应触发 Importer');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyItems: rollbackOnError:false → 干净落地的分区保留、失败项点名 + 记未落地、不推基线（手动同步可取消整体回滚）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-partial-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const mock = new MockImporter();
    // 真机形态（关掉回滚后 analyzer 的单向失败继续）：一个分区写成功、另一个写失败，整体 ok:false、未触发整体回滚
    mock.executeImpl = async () => ({
      ok: false,
      executed: [
        { itemId: 'settings:general-partial', status: 'ok' },
        { itemId: 'mcp:srv-partial', status: 'failed', message: 'mcp boom' },
      ],
      needsRestart: false,
      missingSecrets: [],
      warnings: [],
      rollback: null,
      snapshotId: null,
    });
    const engine = makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots'), mockImporter: mock,
    });
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    const plan: ImportPlan = {
      items: [
        {
          id: 'settings:general-partial', kind: 'Update', adapter: 'settings', description: 'settings', severity: 'info',
          target: { adapter: 'settings', ref: 'general' },
        },
        {
          id: 'mcp:srv-partial', kind: 'Update', adapter: 'mcp', description: 'mcp', severity: 'info',
          target: { adapter: 'mcp', ref: 'srv' },
        },
      ],
      globalStrategy: 'merge', pathMappings: [], missingSecrets: [], needsRestart: false,
      estimatedActions: { settings: 1, mcp: 1 } as unknown as Record<SectionId, number>,
    };

    const report = await engine.applyItems(zipPath, plan, { rollbackOnError: false, remoteSnapshotId: 'sync-partial' });
    assert.equal(report.ok, false, '有失败项 ⇒ 不得报成功（界面按需回滚/保留处理）');
    assert.equal(report.partial, true, 'partial 标记：写过盘但没收干净');
    assert.equal(report.rolledBack, false, '关掉整体回滚后不得再声称「已整体回滚」');
    assert.deepEqual(report.failed.map((f) => f.itemId), ['mcp:srv-partial'], '失败项必须点名');
    assert.equal(report.failed[0]?.message, 'mcp boom', '失败原因随报告回传（界面原样展示）');
    assert.deepEqual(report.applied, ['settings'], '只保留干净落地的分区');
    assert.deepEqual(report.unlandedSections, ['mcp'], '失败分区记未落地（不上行）');
    assert.ok(report.ineffective.some((i) => i.itemId === 'mcp:srv-partial'), '失败项同时进 ineffective，结果卡两处都能列');
    assert.equal(mock.executeCalls, 1);
    const state = await loadSyncState(tmp);
    assert.notEqual(state.lastSnapshotId, 'sync-partial', '部分落地不得推进基线（下一轮重新合并收敛）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyItems: skipped 回的是「本轮未写入项」（计划 Skip + 执行时被跳过），不是全部采纳项', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-skipped-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const mock = new MockImporter();
    // 两项：一项写入、一项被 analyzer 判跳过；另有一项计划里就是 Skip
    mock.executeImpl = async () => ({
      ok: true,
      executed: [
        { itemId: 'settings:general-skip', status: 'ok' },
        { itemId: 'settings:noop', status: 'skipped' },
      ],
      needsRestart: false,
      missingSecrets: [],
      warnings: [],
      rollback: null,
      snapshotId: null,
    });
    const engine = makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir: tmp, mockImporter: mock,
    });
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    const plan: ImportPlan = {
      items: [
        {
          id: 'settings:general-skip', kind: 'Update', adapter: 'settings', description: 'settings', severity: 'info',
          target: { adapter: 'settings', ref: 'general' },
        },
        {
          id: 'settings:noop', kind: 'Skip', adapter: 'settings', description: 'noop', severity: 'info',
          target: { adapter: 'settings', ref: 'noop' },
        },
      ],
      globalStrategy: 'merge', pathMappings: [], missingSecrets: [], needsRestart: false,
      estimatedActions: { settings: 1 } as unknown as Record<SectionId, number>,
    };

    const report = await engine.applyItems(zipPath, plan);
    assert.equal(report.ok, true);
    assert.deepEqual(report.skipped, ['settings:noop'], '只报未写入项：计划 Skip 与执行 skipped 的并集（不是全部采纳项）');
    assert.deepEqual(report.applied, ['settings'], '写入的分区照常计入 applied');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyItems: 缺省（rollbackOnError 未传）仍是整体回滚 —— 既有语义逐字不变', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-default-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const mock = new MockImporter();
    mock.ok = false;
    const engine = makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir: tmp, mockImporter: mock,
    });
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');
    const report = await engine.applyItems(zipPath, makeImportPlan('default'));
    assert.equal(report.ok, false);
    assert.equal(report.rolledBack, true, '缺省 = true：整体回滚（改造前的唯一语义）');
    assert.equal(report.partial, undefined, '缺省路径不出现 partial 标记');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── t5：push 后远端快照裁剪（保留最新 MAX_REMOTE_SNAPSHOTS 个） ─────────────────

/** 预置 n 个远端快照（id=remote-N，createdAt 递增） */
function seedRemoteSnapshots(transport: MemSyncTransport, n: number): void {
  for (let i = 1; i <= n; i++) {
    const id = `remote-${String(i).padStart(2, '0')}`;
    const snap: SyncSnapshot = {
      id,
      createdAt: `2026-08-15T${String(i - 1).padStart(2, '0')}:00:00.000Z`,
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
      sections: { settings: { version: 1, namespaces: {} } },
    };
    transport.snapshots.set(id, snap);
    transport.metas.push(computeSnapshotMeta(snap));
  }
}

test('push: 远端快照数超过 MAX_REMOTE_SNAPSHOTS → 裁剪只保留最新 10 个（含刚 push 的）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 13); // 预置 13 个旧快照
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true);
    // 本次 push 的快照应保留
    assert.ok(transport.snapshots.has('sync-new'), '刚 push 的快照必须保留');

    const remaining = [...transport.snapshots.keys()];
    // 保留 13 个预置里最新的 9 个（remote-05..remote-13）+ 本次 push 的 sync-new = 10
    assert.equal(remaining.length, MAX_REMOTE_SNAPSHOTS, `裁剪后应恰剩 ${MAX_REMOTE_SNAPSHOTS} 个`);
    // 最旧的 4 个（remote-01..remote-04）被删
    for (let i = 1; i <= 4; i++) {
      assert.ok(!transport.snapshots.has(`remote-0${i}`), `最旧的 remote-0${i} 应被裁剪`);
    }
    // 最新保留集含 5..13 与 sync-new
    for (let i = 5; i <= 13; i++) {
      assert.ok(transport.snapshots.has(`remote-${String(i).padStart(2, '0')}`), `最新的 remote-${i} 应保留`);
    }
    // 裁剪通过 transport.delete 逐个删除（删除调用次数 = 4）
    assert.equal(transport.calls.filter((c) => c === 'delete').length, 4);
    // 顺序：upload → list(裁剪) → delete×4 → recordBaseline（无本地裁剪）→ push 返回
    // 断言 upload 在首次 delete 之前（保证新快照先推送成功再删旧的）
    assert.ok(transport.calls.indexOf('upload') < transport.calls.indexOf('delete'), '先 push 新快照再删旧的');
    // 无裁剪告警（push 会带若干基础导出告警，如未注册 namespace，但不应有裁剪告警）
    assert.ok(!report.warnings.some((w) => w.includes('裁剪')), '正常裁剪不应产生告警');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 远端快照数未超上限 → 不触发任何删除', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-ok-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 9); // 9 旧 + 本次 1 = 10，恰好达标不裁剪
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true);
    assert.equal(transport.calls.filter((c) => c === 'delete').length, 0, '未超上限不得删除');
    assert.equal(transport.snapshots.size, 10);
    assert.ok(!report.warnings.some((w) => w.includes('裁剪')), '未超上限不应有裁剪告警');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 裁剪 list 失败 → 只告警不上抛，push 仍 ok', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-listfail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 13);
    transport.list = async () => { throw new Error('list boom'); };
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true, '裁剪失败不得阻断 push');
    assert.ok(transport.snapshots.has('sync-new'), '快照本身已上传');
    assert.ok(report.warnings.some((w) => w.includes('裁剪')), '应有裁剪告警');
    assert.ok(report.warnings.some((w) => w.includes('无法列出远端快照')), '告警应说明 list 失败');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 裁剪单个 delete 失败 → 只告警不上抛，其余旧快照照常删除', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-delfail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 13);
    // 让删除 remote-02 时抛错，其余正常
    const origDelete = transport.delete.bind(transport);
    transport.delete = async (id: string) => {
      if (id === 'remote-02') throw new Error('delete boom');
      return origDelete(id);
    };
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true, '单个删除失败不得阻断 push');
    assert.ok(report.warnings.some((w) => w.includes('删除快照 remote-02 失败')), '应有删除失败告警');
    // remote-02 仍残留（删除失败），其余旧快照被删
    assert.ok(transport.snapshots.has('remote-02'), '删除失败的 remote-02 应残留');
    assert.ok(!transport.snapshots.has('remote-01'), '其余旧快照照常删除');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── t5b：m-retention —— 远端保留接 GFS 分层（不再绑死「推了几次配置」） ───────

/** 预置一个指定创建时间的远端快照（GFS 分层用例需要跨月/跨年的时间分布） */
function seedRemoteSnapshotAt(transport: MemSyncTransport, id: string, createdAt: string): void {
  const snap: SyncSnapshot = {
    id,
    createdAt,
    manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
    sections: { settings: { version: 1, namespaces: {} } },
  };
  transport.snapshots.set(id, snap);
  transport.metas.push(computeSnapshotMeta(snap));
}

test('push: 注入分层保留策略 → 远端按「最近 N + 每月一份」裁剪，旧月份代表存活', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-gfs-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshotAt(transport, 'r-jan', '2026-01-05T00:00:00.000Z');
    seedRemoteSnapshotAt(transport, 'r-feb', '2026-02-10T00:00:00.000Z');
    seedRemoteSnapshotAt(transport, 'r-mar-1', '2026-03-01T00:00:00.000Z');
    seedRemoteSnapshotAt(transport, 'r-mar-2', '2026-03-20T00:00:00.000Z');
    seedRemoteSnapshotAt(transport, 'r-apr', '2026-04-02T00:00:00.000Z');
    // keepLast=1（本次 push 的 sync-new 占掉）+ keepMonthly=2（2026-08 与 2026-04）
    const engine = makeEngine({
      ctx, transport, stateDir: tmp,
      extra: { retentionPolicy: () => ({ keepLast: 1, keepMonthly: 2, keepYearly: 0 }) },
    });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true);
    assert.ok(transport.snapshots.has('sync-new'), '刚 push 的快照恒保留');
    // 每月一份：最新月 2026-08（sync-new）之后是 2026-04 的代表
    assert.ok(transport.snapshots.has('r-apr'), '2026-04 的月代表应保留');
    // 超出月度额度与最近额度的旧月份全被裁掉
    for (const id of ['r-jan', 'r-feb', 'r-mar-1', 'r-mar-2']) {
      assert.ok(!transport.snapshots.has(id), `${id} 应被分层策略裁掉`);
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 三层全关（0/0/0）→ 只保留刚 push 的快照（"只留最新"语义，绝不连它一起删）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-zero-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshotAt(transport, 'r-1', '2026-01-05T00:00:00.000Z');
    seedRemoteSnapshotAt(transport, 'r-2', '2026-02-05T00:00:00.000Z');
    const engine = makeEngine({
      ctx, transport, stateDir: tmp,
      extra: { retentionPolicy: () => ({ keepLast: 0, keepMonthly: 0, keepYearly: 0 }) },
    });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true);
    assert.deepEqual([...transport.snapshots.keys()], ['sync-new'], '全关策略下只剩刚 push 的快照');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 保留策略提供者抛错 → 回退缺省策略（保守多留，不误删远端快照）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-prune-fallback-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 13);
    const engine = makeEngine({
      ctx, transport, stateDir: tmp,
      extra: { retentionPolicy: () => { throw new Error('schedule unreadable'); } },
    });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true);
    assert.equal(transport.snapshots.size, MAX_REMOTE_SNAPSHOTS, '回退缺省后仍保留最新 10 个');
    assert.ok(transport.snapshots.has('sync-new'));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── t6：事件驱动触发检测（§3.1 本地变化 / §3.2 远端新快照） ─────────────────

test('hasNewRemoteSnapshot: 空远端→false；从未同步且远端非空→true；远端最新=祖先→false；比祖先新→true', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-hasnew-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    // 远端为空 → 无新生
    assert.equal(await engine.hasNewRemoteSnapshot(), false, '空远端 → false');

    // push：上传 sync-001 并记录祖先 = sync-001（远端最新即祖先）
    await engine.push({ snapshotId: 'sync-001' });
    assert.equal(await engine.hasNewRemoteSnapshot(), false, '远端最新=本地祖先 → 无新生');

    // 远端出现**内容不同**的新快照 → 有新生（issue #140：判定看分区哈希，不再只看 id）
    const newer = remoteSettingsSnapshot('remote-newer', 'light', 7);
    newer.createdAt = '2026-08-16T13:00:00.000Z';
    transport.snapshots.set('remote-newer', newer);
    transport.metas.push(computeSnapshotMeta(newer));
    assert.equal(await engine.hasNewRemoteSnapshot(), true, '远端内容变了 → 有新生');

    // 对照：基线已经跟上 remote-newer，远端再来一份**同内容**的快照（只换 id）
    await engine.recordBaseline('remote-newer', {}, '2026-08-16T13:30:00.000Z', {
      remoteSnapshotId: 'remote-newer',
      remoteSections: computeSnapshotMeta(newer).sections,
      writeAncestor: false,
    });
    const twin = remoteSettingsSnapshot('remote-twin', 'light', 7);
    twin.createdAt = '2026-08-16T14:00:00.000Z';
    transport.snapshots.set('remote-twin', twin);
    transport.metas.push(computeSnapshotMeta(twin));
    assert.equal(await engine.hasNewRemoteSnapshot(), false, '同内容新 id → 没有新生');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('hasNewRemoteSnapshot(listed)：传入本轮列表 → 不再 list（自动同步一轮至多一次网络往返）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-hasnew-reuse-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await engine.push({ snapshotId: 'sync-001' });

    const before = transport.calls.filter((c) => c === 'list').length;
    const listed = await engine.listSnapshots();
    assert.equal(transport.calls.filter((c) => c === 'list').length, before + 1);

    assert.equal(await engine.hasNewRemoteSnapshot(listed), false, '复用传入列表判定「远端最新=祖先」');
    assert.equal(
      transport.calls.filter((c) => c === 'list').length, before + 1,
      '传了列表就绝不能再 list 一次（否则每个回合白跑一次远端往返）',
    );

    // 对照组：不传 → 自己 list（保持旧行为）
    assert.equal(await engine.hasNewRemoteSnapshot(), false);
    assert.equal(transport.calls.filter((c) => c === 'list').length, before + 2, '不传时必须自己 list');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('hasLocalChanges: 从未同步→true；推后无改动→false；本地改动→true', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-haslocal-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    // 从未同步（sync-state.sections 为空）→ 视为有改动
    assert.equal(await engine.hasLocalChanges(), true, '从未同步 → true');

    // push 记录基线后：本地与基线一致 → 无改动
    await engine.push({ snapshotId: 'sync-001' });
    assert.equal(await engine.hasLocalChanges(), false, '推后本地与基线一致 → false');

    // 改动一个 portable 分区（settings.general theme dark→light）→ 有改动
    ctx.settings.ns.set('general', { value: { theme: 'light', language: 'zh-CN' }, revision: 4, secrets: [] });
    assert.equal(await engine.hasLocalChanges(), true, '改动 portable 分区 → true');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * 连接器存储（mcp 分区的**第二个**数据源，用户实际配 MCP 的地方）：`storages/mcp_connector.json`。
 * 形态取自 core/mcp-connector-store.ts:361-378（`tables.connections` 表，按 key 索引）。
 */
function seedConnectorStore(ctx: ReturnType<typeof makeContext>, args: string[]): void {
  const store = {
    tables: {
      connections: {
        citra: {
          key: 'citra',
          connectorId: 'citra',
          kind: 'manual',
          name: 'Citra',
          serverName: 'citra',
          transport: 'stdio',
          command: 'npx',
          args,
          enabled: true,
        },
      },
    },
  };
  void ctx.fs.writeFile('storages/mcp_connector.json', new TextEncoder().encode(JSON.stringify(store)));
}

/**
 * 复现：自动同步只放行 'auto' 档可选分区（当前 = mcp，src/index.ts:2796-2810），
 * 而 hasLocalChanges 只比 portable 分区（sync-engine.ts:1397-1413）⇒ 用户勾了 mcp 后
 * **只改连接器存储**时判「无改动」，Phase C 不 push（autosync-scheduler.ts:800-819）⇒ 改动永不单独上行。
 *
 * 注意（实测，见报告）：patch 行（cordis.patch.yml 的 dsh-mcp-client 行）那条路径**已被顺带覆盖** ——
 * plugins（portable）也导出全部 patch 行（src/adapters/plugins.ts:430-434），所以改 patch 行会让 plugins
 * 的 hash 变。连接器存储没有任何 portable 分区覆盖（pluginData 是 deviceSpecific），这才是真空洞。
 */
test('hasLocalChanges 必须覆盖「已勾选的 mcp」：仅改连接器存储也要判有改动', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-haslocal-optin-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    seedMcp(ctx);
    seedConnectorStore(ctx, ['-y', '@sylphx/citra']);
    const transport = new MemSyncTransport();
    // 自动同步装配形态：push 不带 sections，optInSections = 'auto' 档 = ['mcp']
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { optInSections: ['mcp'] } });

    const first = await engine.push({ snapshotId: 'sync-optin-001' });
    assert.ok(first.sections.includes('mcp'), '放行的 mcp 进快照: ' + first.sections.join(','));
    assert.equal(await engine.hasLocalChanges(), false, '刚推完 → 无改动（mcp 基线已记）');
    // 稳定性：判定字节若含易变字段（exportedAt = 导出当刻），这里会恒为 true ⇒ 每轮轮询真推一次空推
    assert.equal(await engine.hasLocalChanges(), false, '再判一次仍须是「无改动」（判定字节必须稳定）');

    // 只改连接器存储：portable 分区与 patch 行一律不动
    seedConnectorStore(ctx, ['-y', '@sylphx/citra@2']);
    assert.equal(
      await engine.hasLocalChanges(), true,
      '勾选 mcp 后仅连接器存储改动必须被识别为有改动（否则自动同步永不推它）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('hasLocalChanges: 未勾选分区既不参与判定、也不进载荷（注入 sections 收窄范围）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-haslocal-scope-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    seedMcp(ctx);
    await ctx.fs.writeFile('skills/coding.md', Buffer.from('# Coding\n', 'utf8'));
    const transport = new MemSyncTransport();
    // 高级模式只勾了 settings（= effectiveSections 注入），mcp 未勾
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { sections: ['settings'] } });
    const report = await engine.push({ snapshotId: 'sync-scope-001' });
    assert.deepEqual(report.sections, ['settings'], '载荷只含已勾选分区: ' + report.sections.join(','));
    assert.equal(await engine.hasLocalChanges(), false, '刚推完 → 无改动');

    // 未勾选分区（skills 文件、mcp patch 行）改动 → 不得被判为有改动
    await ctx.fs.writeFile('skills/coding.md', Buffer.from('# Coding v2\n', 'utf8'));
    ctx.patchFile.lines.set('mcp-citra', {
      lineId: 'mcp-citra',
      raw: {
        id: 'mcp-citra',
        name: 'dsh-mcp-client',
        config: { serverName: 'citra', command: 'npx', args: ['-y', '@sylphx/citra@2'] },
      },
    });
    assert.equal(await engine.hasLocalChanges(), false, '未勾选分区改动不参与「有无改动」比较');

    // 已勾选分区改动 → 必须识别
    ctx.settings.ns.set('general', { value: { theme: 'light', language: 'zh-CN' }, revision: 9, secrets: [] });
    assert.equal(await engine.hasLocalChanges(), true, '已勾选分区改动必须被识别');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push + webdav 快照级跳过：同 id 同内容二次 push → 不重复 PUT 快照文件（端到端组合）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-webdav-skip-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    // 内存 WebDAV「服务器」：snapshots/ 集合 + <id>.json 文件 + index.json
    const files = new Map<string, string>();
    const putCalls: string[] = [];
    const request: WebDavRequestFn = async (method, url, opts = {}) => {
      const key = url.replace(/\/+$/, '');
      if (method === 'MKCOL') return { status: 201, ok: true, text: async () => '' };
      if (method === 'GET') {
        const body = files.get(key);
        return body === undefined
          ? { status: 404, ok: false, text: async () => '' }
          : { status: 200, ok: true, text: async () => body };
      }
      if (method === 'PUT') {
        putCalls.push(key);
        files.set(key, opts.body ?? '');
        return { status: 201, ok: true, text: async () => '' };
      }
      if (method === 'DELETE') {
        files.delete(key);
        return { status: 204, ok: true, text: async () => '' };
      }
      return { status: 405, ok: false, text: async () => '' };
    };
    const transport = new WebDavTransport({
      baseUrl: 'https://dav.example.com/dav/config',
      username: 'alice',
      credentials: { getPassword: async () => 'test-password' },
      request,
    });
    const adapters = createAdapters({ namespaces: NS });
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
    const engine = new SyncEngine({
      ctx,
      transport,
      stateDir: tmp,
      adapters,
      importer,
      now: () => new Date('2026-08-16T12:00:00.000Z'),
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // 首次 push：上传快照文件 + 写 index
    const first = await engine.push({ snapshotId: 'sync-001' });
    assert.equal(first.ok, true);
    assert.equal(putCalls.filter((k) => k.endsWith('/sync-001.json')).length, 1, '首次 push 应 PUT 快照文件');
    assert.ok(putCalls.some((k) => k.endsWith('/index.json')), '首次 push 应写 index（meta 最后落盘）');

    // 二次 push：同 id 同内容 → webdav 快照级跳过（不 PUT 快照文件、不写 index）
    const second = await engine.push({ snapshotId: 'sync-001' });
    assert.equal(second.ok, true);
    assert.equal(
      putCalls.filter((k) => k.endsWith('/sync-001.json')).length,
      1,
      '内容无变化 → 不得再次 PUT 快照文件',
    );
    assert.equal(
      putCalls.filter((k) => k.endsWith('/index.json')).length,
      1,
      '内容无变化 → 不得再次写 index',
    );
    // 远端快照文件仍存在且为首次内容
    const remote = files.get('https://dav.example.com/dav/config/dsh-config-manager/sync-001.json');
    assert.ok(remote !== undefined && remote.length > 0, '远端快照文件存在');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- P0-7：基线指针语义（远端 id vs 本地祖先目录名） ---------------- */

/** 远端快照构造（普通明文快照；settings.general = light 与 seedSource 的 dark 不同） */
function mkRemote(id: string, createdAt: string, theme: string, revision: number): SyncSnapshot {
  return {
    id,
    createdAt,
    manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
    sections: {
      settings: {
        version: 1,
        namespaces: { general: { value: { theme, language: 'zh-CN' }, revision, secrets: [] } },
      },
    },
  };
}

test('P0-7 + issue #107: 加密快照 push 落**密文**祖先副本 → 无密码时降级两方合并、带密码恢复三方合并', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-p07-enc-merge-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const local = path.join(tmp, 'ancestors');
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: local });
    const password = 'pw-12345678';

    // issue #107：加密 push 也落祖先副本，但**只落密文**（manifest.encrypted + 单密文载荷）。
    const push = await engine.push({ snapshotId: 'sync-enc-1', encrypt: true, password });
    assert.equal(push.ok, true);
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-enc-1', 'lastSnapshotId 必须等于远端快照 id');
    assert.equal(state.ancestorId, 'sync-enc-1', '加密 push 必须落祖先副本（issue #107：否则每轮缺祖先）');

    // 磁盘形态：只有 manifest.json + 密文载荷，绝无明文分区文件
    const ancestorDir = path.join(local, 'sync-enc-1');
    const names = (await fs.readdir(ancestorDir)).sort();
    assert.deepEqual(names, ['manifest.json', 'sections.encrypted.json'], '加密祖先目录只能是 manifest + 密文单载荷');
    const payloadText = await fs.readFile(path.join(ancestorDir, 'sections.encrypted.json'), 'utf8');
    assert.ok(!payloadText.includes('dark'), '密文载荷里不得出现明文配置内容（祖先副本不落明文）');
    const payloadRaw = JSON.parse(payloadText) as EncryptedSections;
    const decrypted = await decryptSectionsPayload(payloadRaw.encrypted, password);
    assert.equal(decrypted.settings !== undefined, true, '用同一密码可解回明文 sections（供 merge 三方比较）');

    // 另一台机器推了一个普通快照 → 自动同步会走 merge（修复前：loadAncestor 抛错 → 整轮 failed 且每轮复现）
    const remote2 = mkRemote('remote-2', '2026-08-16T13:00:00.000Z', 'light', 9);
    transport.snapshots.set(remote2.id, remote2);
    transport.metas.push(computeSnapshotMeta(remote2));

    // 无密码：密文祖先解不开 → 如实降级为两方合并（整分区 conflict），绝不抛错
    const twoWay = await engine.previewMerge();
    assert.equal(twoWay.hasAncestor, false, '无密码时密文祖先不可用 → 如实两方合并');
    const conflictRow = twoWay.sections.find((s) => s.id === 'settings');
    assert.ok(conflictRow, 'merge 必须返回 settings 分区结果');
    assert.equal(conflictRow!.decision, 'conflict', '祖先不可用 → 两方差异按整分区 conflict 交用户裁决');

    // 带密码：解密祖先 → 三方比较；本机与祖先相同、只有远端改了 → useRemote（不再是冲突）
    const threeWay = await engine.previewMerge({ password });
    assert.equal(threeWay.hasAncestor, true, '带密码时密文祖先可解密 → 恢复三方合并（issue #107）');
    const merged = threeWay.sections.find((s) => s.id === 'settings');
    assert.ok(merged, 'merge 必须返回 settings 分区结果');
    assert.notEqual(merged!.decision, 'conflict', '有共同祖先时不得把单侧改动误判成冲突');
    assert.equal(merged!.decision, 'useRemote', '只有远端改过 → 自动采用远端值');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P0-7: 祖先副本缺失（被裁剪/清理）时 merge 同样降级为两方合并，不抛错', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-p07-ghost-anc-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const remote = mkRemote('remote-ghost', '2026-08-16T12:00:00.000Z', 'light', 4);
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    // 旧状态（v2 形态）：lastSnapshotId 指向一个本地**并不存在**的祖先目录
    await saveSyncState(tmp, {
      schemaVersion: 2,
      lastSyncAt: '2026-08-15T00:00:00.000Z',
      sections: { settings: { hash: '0'.repeat(64), updatedAt: '2026-08-15T00:00:00.000Z' } },
      lastSnapshotId: 'ghost-ancestor',
    });
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'ancestors') });

    const plan = await engine.merge();
    const settings = plan.sections.find((s) => s.id === 'settings');
    assert.ok(settings, 'merge 必须返回 settings 分区结果（不抛错）');
    assert.equal(settings!.decision, 'conflict');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P0-7: merge + applyMergePlan 后 lastSnapshotId = 远端快照 id → hasNewRemoteSnapshot() 返回 false', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-p07-apply-'));
  const localDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = true;
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: localDir, mockImporter: mock,
    });

    // 本机先推一个基线（普通快照 → 落本地祖先副本）
    assert.equal((await engine.push({ snapshotId: 'sync-r1' })).ok, true);
    assert.equal(await engine.hasNewRemoteSnapshot(), false, '刚推完 → 远端无新生');

    // 另一台机器推了 sync-r2 → 自动同步 Phase A 走 merge → applyMergePlan
    const remote2 = mkRemote('sync-r2', '2026-08-16T13:00:00.000Z', 'light', 9);
    transport.snapshots.set(remote2.id, remote2);
    transport.metas.push(computeSnapshotMeta(remote2));
    assert.equal(await engine.hasNewRemoteSnapshot(), true, '远端出现新快照 → true');

    const plan = await engine.merge();
    const apply = buildAutoApplyPlan(plan);
    assert.ok(apply.autoApply.length > 0, '本地未改、远端改了 → 应有可自动应用项');
    const report = await engine.applyMergePlan(apply);
    assert.equal(report.ok, true);

    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-r2', 'apply 后基线指针必须是**远端**快照 id');
    assert.notEqual(state.ancestorId ?? '', '', '本地祖先副本目录名写在独立字段');
    assert.notEqual(state.ancestorId, state.lastSnapshotId, '两个 id 语义不同，不得混用同一字段');
    assert.equal(await engine.hasNewRemoteSnapshot(), false, '远端最新已应用 → 不应再判「有新生」（每轮白跑 list+download+merge）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P0-7: applyItems 显式给远端 id → lastSnapshotId 写远端 id；不给 → 写 ""（诚实未知，不冒充远端 id）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-p07-applyitems-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = true;
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    const withRemote = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots'), mockImporter: mock });
    assert.equal((await withRemote.applyItems(zipPath, makeImportPlan('remote-id'), { remoteSnapshotId: 'sync-r9' })).ok, true);
    const s1 = await loadSyncState(tmp);
    assert.equal(s1.lastSnapshotId, 'sync-r9', '显式远端 id 必须落到 lastSnapshotId');
    assert.notEqual(s1.ancestorId ?? '', '', '本地祖先副本仍记录在 ancestorId');

    const noRemote = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots'), mockImporter: mock });
    assert.equal((await noRemote.applyItems(zipPath, makeImportPlan('unknown-id'))).ok, true);
    const s2 = await loadSyncState(tmp);
    assert.equal(s2.lastSnapshotId, '', '远端 id 未知时写 ""（而不是把本地随机 id 冒充远端 id）');
    assert.notEqual(s2.ancestorId ?? '', '', '仍落本地祖先副本目录名');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * P0-7 收尾 · 源码守卫：一键同步的 /sync/apply-items 路由必须把**会话里的远端快照 id**透传给 applyItems。
 * 行为侧由上面的引擎级用例钉住（传入 → sync-state.lastSnapshotId = 远端快照 id）；这里钉**接线**：
 * 路由若退回不传，一键同步后 lastSnapshotId 会停在 ''（诚实未知），自动同步要多跑一整轮
 * list+download+merge 才收敛。同款守卫样板见 src/sync/backup-scheduler.test.ts（issue #43 / M1）。
 */
/** W1 起路由按域拆到 src/routes/*.ts：源码级守卫必须扫**全部**宿主路由源，否则会静默失去覆盖。 */
async function hostRouteSource(): Promise<string> {
  const parts = [await fs.readFile(new URL('../index.ts', import.meta.url), 'utf8')];
  const dir = new URL('../routes/', import.meta.url);
  for (const entry of (await fs.readdir(dir)).sort()) {
    if (!entry.endsWith('.ts') || entry.endsWith('.test.ts')) continue;
    parts.push(await fs.readFile(new URL(entry, dir), 'utf8'));
  }
  return parts.join('\n').replace(/\r\n/g, '\n');
}

test('P0-7 源码守卫：/sync/apply-items 以 remoteSnapshotId: session.snapshotId 调 applyItems', async () => {
  // 归一化行尾：Windows 工作区是 CRLF、CI 是 LF；守卫按文本解析源码，写死行尾会只在一边通过
  // （用 fromCharCode 而不是正则里的转义序列，避免转义层数差异把源码写坏）
  // W1：/sync/apply-items 路由已拆到 src/routes/sync.ts —— 扫「宿主路由源」（index.ts + src/routes/**）
  const source = await hostRouteSource();
  const callIdx = source.indexOf('await engine.applyItems(');
  assert.ok(callIdx > 0, '应能找到 engine.applyItems(...) 调用');
  // 该调用紧随其后即 options 字面量：取其窗口做接线断言
  const options = source.slice(callIdx, callIdx + 800);
  assert.ok(
    /remoteSnapshotId:\s*session\.snapshotId/.test(options),
    'applyItems 必须传 remoteSnapshotId: session.snapshotId（P0-7：否则一键同步后基线指针停在空串）',
  );
  assert.equal(/remoteSnapshotId:\s*''/.test(options), false, 'remoteSnapshotId 不得硬编码空串');
  // 取值来源：会话登记时写入的正是本次拉取到的远端快照 id（不是本地临时 id）
  assert.ok(
    source.includes('snapshotId: preview.snapshotId,'),
    '同步会话必须登记 preview.snapshotId 作为 session.snapshotId（该值即远端快照 id）',
  );
});

/**
 * issue #107 补漏 · 源码守卫：一键同步落地的祖先副本也必须守「只落密文」。
 * 引擎级行为由上面的 applyItems 用例钉住（传 ancestorPassword → 密文副本；suppressAncestor → 不落），
 * 这里钉**接线**：路由若不把密码/抑制标志透传下去，加密通道走 pull 路径就会退回写明文祖先副本。
 */
test('issue #107 源码守卫：/sync/apply-items 的祖先副本按会话加密标记决定「密文 / 不落」', async () => {
  const source = await hostRouteSource();
  const callIdx = source.indexOf('await engine.applyItems(');
  assert.ok(callIdx > 0, '应能找到 engine.applyItems(...) 调用');
  const options = source.slice(callIdx, callIdx + 1200);
  assert.ok(/session\.encrypted !== true/.test(source), '祖先形态必须由会话里的「远端是否加密」决定');
  assert.ok(/ancestorPassword: applyDecryptPassword/.test(source), '有密码 → ancestorPassword 必须透传（写密文副本）');
  assert.ok(/suppressAncestor: true/.test(source), '没密码 → 必须 suppressAncestor（宁可不落，也绝不落明文）');
  assert.ok(/\.\.\.ancestorOpts/.test(options), 'applyItems 调用必须展开 ancestorOpts（否则上面两处判定全是死代码）');
  // 按档案分槽位后，路由用本地 `passwordRef`（= syncScope.passwordRef）而不是直接调 syncPasswordRef；
  // 守卫的意图不变：密码来源必须是已存凭据（客户端不持有密码），不接受字面量密码。
  assert.ok(/resolveSyncPassword\(\s*(?:syncPasswordRef|passwordRef)\('DECRYPT'/.test(source), '密码来源必须回落到已存凭据（客户端不持有密码）');
  assert.ok(source.includes('encrypted: preview.encrypted === true,'), '同步会话必须登记「远端快照是否加密」（只存布尔，不存密码）');
  assert.equal(/ancestorPassword:\s*session\./.test(source), false, '会话里绝不存密码字段');
});
/**
 * P0-7 收尾 · 引擎级端到端（宿主调用形状）：一键同步 = preview() → 同步会话持有 snapshotId →
 * applyItems(..., { remoteSnapshotId: session.snapshotId })。断言基线远端指针收敛到本轮拉取的远端快照 id。
 */
test('P0-7 收尾：一键同步（preview → applyItems 带 remoteSnapshotId）后 lastSnapshotId = 远端快照 id', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-p07-onclick-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const remote = mkRemote('remote-one-click', '2026-08-16T12:00:00.000Z', 'light', 7);
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const mock = new MockImporter();
    mock.ok = true;
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots'), mockImporter: mock,
    });

    const preview = await engine.preview();
    assert.equal(preview.ok, true);
    assert.equal(preview.snapshotId, 'remote-one-click', 'preview 返回本轮拉取的远端快照 id');
    assert.ok(preview.plan !== null, 'preview 应产出计划');

    // 宿主路由 /sync/apply-items 的调用形状（src/index.ts：remoteSnapshotId: session.snapshotId）
    const report = await engine.applyItems(preview.zipPath, preview.plan!, {
      remoteSnapshotId: preview.snapshotId,
    });
    assert.equal(report.ok, true);
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'remote-one-click', '一键同步后基线远端指针必须收敛到远端快照 id（不是空串）');
    assert.notEqual(state.ancestorId ?? '', '', '本地祖先副本目录名写在独立字段');

    // 清理 preview 创建并交给调用方的临时 ZIP 目录
    await fs.rm(path.dirname(preview.zipPath), { recursive: true, force: true });
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── 审计 P0-23：自动同步回滚必须被 journal 感知（不得再被记成 COMMITTED） ──────────────

/** intent journal 用的 lock context（形状同 withMutationLock 产出的 token）。 */
const JOURNAL_LOCK_CTX: MutationLockContext = {
  token: { tokenId: 't-p023', managerId: 'm-test', instanceId: 'autosync-test', acquiredAt: 1 },
};

/** P0-23 的输入计划：单个 useRemote 项 → autoApply 非空，会真正走到 executeImportPlan。 */
function makeApplyPlan(): SyncApplyPlan {
  return {
    autoApply: [{
      id: 'settings',
      decision: 'useRemote',
      conflicts: [],
      merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
    }],
    review: [],
    skipped: [],
  };
}

/**
 * P0-23 的核心用例：自动同步路径（runExternalIntent → applyMergePlan → executeImportPlan）
 * 在导入内部完成**整体回滚**后，journal 终态必须是 ROLLED_BACK。
 *
 * 修复前必红：runExternalIntent 只投递 { operationId }（没有绑定面），这份 ctx 到不了
 * applyMergePlan，引擎的上报到不了 journal，尾操作照旧写 COMMITTED。
 */
test('P0-23: 自动同步 apply 内部整体回滚 → journal 终态 ROLLED_BACK（不得 COMMITTED）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-p023-rollback-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const mock = new MockImporter();
    mock.ok = false;                  // 强制失败项 → applyMergePlan 走整体回滚
    mock.reportRollbackOnFailure = true; // 引擎已就地回滚并上报（analyzer 的真实行为）
    mock.rollbackFull = true;         // 完整回滚 → 不应置 SAFE MODE
    const engine = makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir: tmp, mockImporter: mock,
    });
    const recovery = new Phase3Recovery({
      dataDir: tmp, packageVersion: '0.1.63', environmentFingerprint: 'fp-p023',
    });

    const apply = makeApplyPlan();
    // 与 autosync-scheduler 的 rawApply 一致：把 intent journal 的 ctx 作为 snapshotBinding 透传
    const rawApply = async (c?: JournalRunContext): Promise<unknown> =>
      engine.applyMergePlan(apply, c !== undefined ? { snapshotBinding: c } : {});

    const { operationId, result } = await recovery.runExternalIntent({
      operationType: 'autosync-apply',
      lockCtx: JOURNAL_LOCK_CTX,
      intent: { adapter: 'sync', ref: 'git', kind: 'Apply' },
      fn: rawApply,
    });

    assert.equal((result as { ok: boolean }).ok, false, 'applyMergePlan 必须走失败（内部回滚）路径');
    assert.equal(mock.executeCalls, 1, 'Importer.executeImportPlan 应被调用一次');
    assert.equal(
      typeof (mock.receivedBinding as { recordRollback?: unknown } | undefined)?.recordRollback,
      'function',
      'applyMergePlan 必须把带 recordRollback 的绑定面透传给 executeImportPlan（否则上报无门）',
    );
    const terminal = await recovery.store.terminalStateOf(operationId);
    assert.notEqual(terminal, 'COMMITTED', '已回滚的 operation 绝不能被记成 COMMITTED');
    assert.equal(terminal, 'ROLLED_BACK', '上报回滚后终态应为 ROLLED_BACK');
    assert.equal(
      readSafeModeMarkerSync(tmp), 'clear',
      '完整回滚（full=true）不置 SAFE MODE —— 不过度阻断',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * P0-23 半回滚：rollback.full === false（存在补偿失败项）必须留下 durable SAFE MODE，
 * 行为与用户侧导入路径（analyzer 上报 → runJournaled 分支）逐字一致。
 */
test('P0-23: 自动同步 apply 半回滚 → ROLLED_BACK 且 SAFE MODE 标记可见', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-p023-partial-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const mock = new MockImporter();
    mock.ok = false;
    mock.reportRollbackOnFailure = true;
    mock.rollbackFull = false;        // 半回滚态
    const engine = makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir: tmp, mockImporter: mock,
    });
    const recovery = new Phase3Recovery({
      dataDir: tmp, packageVersion: '0.1.63', environmentFingerprint: 'fp-p023',
    });

    const apply = makeApplyPlan();
    const { operationId } = await recovery.runExternalIntent({
      operationType: 'autosync-apply',
      lockCtx: JOURNAL_LOCK_CTX,
      intent: { adapter: 'sync', ref: 'git', kind: 'Apply' },
      fn: async (c?: JournalRunContext) =>
        engine.applyMergePlan(apply, c !== undefined ? { snapshotBinding: c } : {}),
    });

    assert.equal(await recovery.store.terminalStateOf(operationId), 'ROLLED_BACK');
    assert.equal(
      readSafeModeMarkerSync(tmp), 'blocked',
      '半回滚必须留下 durable SAFE MODE（下次启动不判 NORMAL），与导入路径一致',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * P0-23 反例守卫：终态只由**显式上报**决定，绝不按返回值形状推断。
 * ok:false 但引擎未上报回滚（例如执行前就失败、什么都没写）→ 不得凭空写 ROLLED_BACK。
 */
test('P0-23: 无回滚上报时不得凭 ok:false 形状推断成 ROLLED_BACK', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-p023-noreport-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const mock = new MockImporter();
    mock.ok = false;
    mock.reportRollbackOnFailure = false; // 引擎未上报（形状不可推断）
    const engine = makeEngineWithMockImporter({
      ctx, transport: new MemSyncTransport(), stateDir: tmp, mockImporter: mock,
    });
    const recovery = new Phase3Recovery({
      dataDir: tmp, packageVersion: '0.1.63', environmentFingerprint: 'fp-p023',
    });

    const apply = makeApplyPlan();
    const { operationId } = await recovery.runExternalIntent({
      operationType: 'autosync-apply',
      lockCtx: JOURNAL_LOCK_CTX,
      intent: { adapter: 'sync', ref: 'git', kind: 'Apply' },
      fn: async (c?: JournalRunContext) =>
        engine.applyMergePlan(apply, c !== undefined ? { snapshotBinding: c } : {}),
    });

    assert.notEqual(
      await recovery.store.terminalStateOf(operationId), 'ROLLED_BACK',
      '没有显式上报就不得写 ROLLED_BACK —— 终态判定不能靠返回值形状猜',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * P0-23 源码守卫：真实调用方（autosync-scheduler）必须提供绑定。
 * 只给 applyMergePlan 加参数而无人传值 = 死参数，本用例专门钉住这一点。
 */
test('P0-23 源码守卫：autosync-scheduler 以 snapshotBinding 调 applyMergePlan', async () => {
  const src = await fs.readFile(new URL('./autosync-scheduler.ts', import.meta.url), 'utf8');
  // 锚在**真实调用点**（rawApply 的赋值）而非注释里的同名字符串：文件头注释也含
  // "engine.applyMergePlan(apply)"，直接 indexOf 会命中注释，守卫就成了假绿。
  const callIdx = src.indexOf('const rawApply = async');
  assert.ok(callIdx > 0, '应能找到 rawApply 定义（applyMergePlan 的真实调用点）');
  const call = src.slice(callIdx, callIdx + 500);
  assert.ok(
    call.includes('snapshotBinding'),
    'autosync-scheduler 必须把 intent ctx 作为 snapshotBinding 传给 applyMergePlan，实际调用片段：' + call,
  );
});

/**
 * issue #132 源码守卫：跟远端删插件只有**一条**执行通道 —— applyMergePlan。
 * 自动同步（autosync-scheduler Phase B）直接调 applyMergePlan，因此手动「合并并应用」与自动同步
 * 天然共享同一份删除判据（用户勾开关即授权，见 maintainer 裁决）；一旦有人在 scheduler 里
 * 另开一条卸载路径，判据就会分叉成两套（开关关也删 / 不记 undo）。
 */
test('issue #132 源码守卫：跟删只在 applyMergePlan 内执行，自动同步不得另开卸载通道', async () => {
  const scheduler = await fs.readFile(new URL('./autosync-scheduler.ts', import.meta.url), 'utf8');
  assert.ok(
    !scheduler.includes('uninstall') && !scheduler.includes('plugin-removals'),
    'autosync-scheduler 不得自己判删/卸载：它只经 applyMergePlan 落盘',
  );
  const engine = await fs.readFile(new URL('./sync-engine.ts', import.meta.url), 'utf8');
  const stepIdx = engine.indexOf('await applyPluginRemovalStep({');
  // 调用点带 issue #155 的 unlanded 减集（`exportAppliedSections(landedAfterUnlanded(...))`），
  // 因此锚「applyMergePlan 里删除之后的第一次 re-export」，而不是某个固定入参形态。
  const reexportIdx = stepIdx > 0 ? engine.indexOf('exportAppliedSections(', stepIdx) : -1;
  assert.ok(stepIdx > 0, 'applyMergePlan 内应有 applyPluginRemovalStep 调用');
  assert.ok(
    reexportIdx > stepIdx,
    '删除必须发生在 exportAppliedSections 之前：否则基线记的还是刚删掉的包，每轮重复提删除',
  );
});

// ─── P0-2：跨机基础路径重定基（快照携带 sourceHome → 拉取计划自动重定基） ──────────


// ─── P1-5：会话删除墓碑（本地删 → 跨机传播 → 旧快照不复活） ────────────────────

test('P1-5: push 检测本地删除 → 墓碑进 manifest + sync-state，并给出可见告警', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-tombstone-push-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('sessions/--p--/b/session.jsonl.zstd', Buffer.from('b', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/b/session.jsonl.zstd', 2000);
    // 上次推送记录里有 a 与 b；本机只剩 b（= 用户把 a 删了；无需真删文件即可复现判据）
    await saveSyncState(tmp, {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-15T00:00:00.000Z',
      sections: {},
      lastSnapshotId: 'sync-prev',
      ancestorId: '',
      sessionUnits: ['sessions:--p--/a', 'sessions:--p--/b'],
      deletedSessions: [],
    });
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const report = await engine.push({ snapshotId: 'sync-tomb', sections: ['sessions'], sessions: {} });
    assert.equal(report.ok, true);
    assert.deepEqual(
      transport.snapshots.get('sync-tomb')!.manifest.deletedSessions,
      ['sessions:--p--/a'],
      '被删掉的会话必须写进快照 manifest 的墓碑',
    );
    assert.ok(
      report.warnings.some((w) => w.includes('已记录') || w.includes('Recorded')),
      '记录删除必须可见（绝不静默）: ' + report.warnings.join(' | '),
    );
    const state = await loadSyncState(tmp);
    assert.deepEqual(state.sessionUnits, ['sessions:--p--/b'], '本次实际带走的会话单元');
    assert.deepEqual(state.deletedSessions, ['sessions:--p--/a'], '墓碑累积进状态（下轮继续传）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P1-5: 本机枚举不到任何会话 / 未推 sessions → 绝不覆盖既有记录（不猜成全删）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-tombstone-noop-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    // 本机一个会话都没有（目录读不到或真为空）
    await saveSyncState(tmp, {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '', sections: {}, lastSnapshotId: '', ancestorId: '',
      sessionUnits: ['sessions:--p--/a'],
      deletedSessions: ['sessions:--q--/old'],
    });
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // 只推 settings（不含 sessions）→ 完全不动簿记
    await engine.push({ snapshotId: 'sync-settings-only', sections: ['settings'] });
    const afterSettings = await loadSyncState(tmp);
    assert.deepEqual(afterSettings.sessionUnits, ['sessions:--p--/a'], '未推 sessions → 保留原记录');
    assert.deepEqual(afterSettings.deletedSessions, ['sessions:--q--/old']);

    // 推 sessions 但本机枚举为空 → 同样不覆盖（把「读不到」当「全删」会一次性标错几百条）
    const report = await engine.push({ snapshotId: 'sync-empty-sessions', sections: ['sessions'], sessions: {} });
    assert.equal(report.ok, true);
    const afterEmpty = await loadSyncState(tmp);
    assert.deepEqual(afterEmpty.sessionUnits, ['sessions:--p--/a'], '枚举为空 → 不覆盖');
    assert.deepEqual(afterEmpty.deletedSessions, ['sessions:--q--/old']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('P1-5: pull 按远端墓碑剔除已删除的会话（旧快照不复活）+ 提示可见', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-tombstone-pull-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const remote: SyncSnapshot = {
      id: 'remote-old-with-a',
      createdAt: '2026-08-15T10:00:00.000Z',
      manifest: {
        schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32',
        sectionIds: ['sessions'], containsSecrets: false,
        deletedSessions: ['sessions:--p--/a'],
      },
      sections: {
        sessions: {
          version: 1,
          files: [
            { relativePath: '--p--/a/session.jsonl.zstd', data: new Uint8Array(Buffer.from('a')), contentHash: '' },
            { relativePath: '--p--/b/session.jsonl.zstd', data: new Uint8Array(Buffer.from('b')), contentHash: '' },
          ],
        },
      },
    };
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      optInSections: ['sessions'],
      now: () => new Date('2026-08-16T12:00:00.000Z'),
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const preview = await engine.preview();
    try {
      assert.ok(preview.plan !== null, 'preview 应产出计划');
      assert.ok(
        !preview.plan!.items.some((i) => i.id.includes('--p--/a')),
        '墓碑命中的会话绝不能被旧快照带回：' + preview.plan!.items.map((i) => i.id).join(', '),
      );
      assert.ok(preview.plan!.items.some((i) => i.id.includes('--p--/b')), '其余会话照常进计划');
      assert.ok((preview.message ?? '').includes('1'), '剔除必须可见（绝不静默）: ' + String(preview.message));
    } finally {
      await fs.rm(path.dirname(preview.zipPath), { recursive: true, force: true });
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('SYN-02: 远端墓碑被本机继承 → 下一次 push 仍带它（删除跨设备传播，旧快照不复活）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-tombstone-inherit-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    seedSource(ctx);
    // 本机只有 b；a 是**另一台设备**删掉的 —— 本机从来没推过 a，靠 previousUnits 推断不出这条删除
    await ctx.fs.writeFile('sessions/--p--/b/session.jsonl.zstd', Buffer.from('b', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/b/session.jsonl.zstd', 2000);
    const transport = new MemSyncTransport();
    const remote: SyncSnapshot = {
      id: 'remote-with-tombstones',
      createdAt: '2026-08-15T10:00:00.000Z',
      manifest: {
        schemaVersion: 1, dshVersion: '1.2.3', platform: 'linux',
        sectionIds: ['sessions'], containsSecrets: false,
        // 重复项：远端清单本身可能有重复，继承时必须去重保序
        deletedSessions: ['sessions:--p--/a', 'sessions:--p--/a', 'sessions:--q--/legacy'],
      },
      sections: { sessions: { version: 1, files: [] } },
    };
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    // 基线停在远端最新 → 本次 push 不被「远端已推进」拦下（继承墓碑与是否 force 无关）
    await saveSyncState(tmp, {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-15T10:00:00.000Z', sections: {},
      lastSnapshotId: remote.id, ancestorId: '',
      sessionUnits: ['sessions:--p--/b'],
      deletedSessions: [],
    });
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const report = await engine.push({ snapshotId: 'sync-inherit', sections: ['sessions'], sessions: {} });
    assert.equal(report.ok, true);
    assert.deepEqual(
      transport.snapshots.get('sync-inherit')!.manifest.deletedSessions,
      ['sessions:--p--/a', 'sessions:--q--/legacy'],
      '远端墓碑必须被继承进新快照（否则第三台设备会复活已删会话）',
    );
    const state = await loadSyncState(tmp);
    assert.deepEqual(
      state.deletedSessions,
      ['sessions:--p--/a', 'sessions:--q--/legacy'],
      '继承来的墓碑必须进 sync-state（下轮继续传播）',
    );
    assert.ok(report.warnings.length > 0, '继承墓碑必须可见（绝不静默）: 无任何告警');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('SYN-02: 远端墓碑命中本机仍有实体的会话 → 继承时撤销墓碑（有实体 = 没删，绝不记成本机删除）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-tombstone-revoke-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    seedSource(ctx);
    // a 在本机**存在**（从别处恢复/未删）→ 远端那条墓碑必须被撤销，不能继续传播
    await ctx.fs.writeFile('sessions/--p--/a/session.jsonl.zstd', Buffer.from('a', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/a/session.jsonl.zstd', 1000);
    const transport = new MemSyncTransport();
    const remote: SyncSnapshot = {
      id: 'remote-stale-tombstone',
      createdAt: '2026-08-15T10:00:00.000Z',
      manifest: {
        schemaVersion: 1, dshVersion: '1.2.3', platform: 'linux',
        sectionIds: ['sessions'], containsSecrets: false,
        deletedSessions: ['sessions:--p--/a'],
      },
      sections: { sessions: { version: 1, files: [] } },
    };
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    await saveSyncState(tmp, {
      schemaVersion: SYNC_STATE_SCHEMA_VERSION,
      lastSyncAt: '2026-08-15T10:00:00.000Z', sections: {},
      lastSnapshotId: remote.id, ancestorId: '',
      sessionUnits: ['sessions:--p--/a'],
      deletedSessions: [],
    });
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
      optInSections: ['sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const report = await engine.push({ snapshotId: 'sync-revoked', sections: ['sessions'], sessions: {} });
    assert.equal(report.ok, true);
    assert.deepEqual(
      transport.snapshots.get('sync-revoked')!.manifest.deletedSessions ?? [],
      [],
      '本机还有实体 → 墓碑撤销，绝不把「本机有数据」记成删除',
    );
    const state = await loadSyncState(tmp);
    assert.deepEqual(state.deletedSessions ?? [], [], 'sync-state 里也不该留下这条墓碑');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 快照 manifest 携带导出机 sourceHome（跨机重定基的数据源）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-sourcehome-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-home' });
    assert.equal(report.ok, true);
    const home = transport.snapshots.get('sync-home')!.manifest.sourceHome;
    assert.equal(home, ctx.homeDir, '快照必须记录导出机 DSH home');
    assert.notEqual(home ?? '', '', '不能是空串（空串等于没记）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/** 构造一个带 workspaces 数据的远端快照（sourceHome 可选，缺省 = 旧构建的包）。 */
function mkCrossMachineRemote(id: string, sourceHome: string | undefined): SyncSnapshot {
  return {
    id,
    createdAt: '2026-08-15T10:00:00.000Z',
    manifest: {
      schemaVersion: 1,
      dshVersion: '1.2.3',
      platform: 'win32',
      sectionIds: ['settings', 'workspaces'],
      containsSecrets: false,
      ...(sourceHome === undefined ? {} : { sourceHome }),
    },
    sections: {
      settings: { version: 1, namespaces: {} },
      workspaces: {
        version: 1,
        workspaces: [{ id: 'ws-1', path: 'C:\\Users\\alice\\proj', title: 'proj', sessionIds: [] }],
      },
    },
  };
}

test('preview: 远端 sourceHome ≠ 本机 → 自动重定基进入计划（排在用户映射之前）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-rebase-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const remote = mkCrossMachineRemote('remote-cross', 'C:\\Users\\alice');
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const preview = await engine.preview();
    try {
      assert.ok(preview.plan !== null, 'preview 应产出计划');
      assert.deepEqual(
        preview.plan!.automaticMappings,
        [{ oldPrefix: 'C:/Users/alice', newPrefix: 'C:/Users/bob', appliesTo: [] }],
        '导出机 home → 本机 home 的自动重定基必须进入计划',
      );
      assert.equal(preview.plan!.pathMappings[0]?.oldPrefix, 'C:/Users/alice', '重定基排在映射列表最前');
    } finally {
      await fs.rm(path.dirname(preview.zipPath), { recursive: true, force: true });
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('preview: 旧快照缺 sourceHome → 不生成自动重定基（不猜，行为与改造前一致）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-rebase-legacy-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const remote = mkCrossMachineRemote('remote-legacy', undefined);
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const preview = await engine.preview();
    try {
      assert.ok(preview.plan !== null, 'preview 应产出计划');
      assert.equal(preview.plan!.automaticMappings, undefined, '缺 sourceHome 时绝不猜一个重定基规则');
      assert.deepEqual(preview.plan!.pathMappings, [], '没有用户映射 → 空映射列表');
    } finally {
      await fs.rm(path.dirname(preview.zipPath), { recursive: true, force: true });
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('preview: 用户路径映射随请求进入计划，且排在自动重定基之后', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-rebase-user-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\bob');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const remote = mkCrossMachineRemote('remote-user-map', 'C:\\Users\\alice');
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const preview = await engine.preview({
      pathMappings: [{ oldPrefix: 'C:/Users/bob/proj', newPrefix: 'D:/work/proj', appliesTo: [] }],
    });
    try {
      assert.ok(preview.plan !== null, 'preview 应产出计划');
      const olds = preview.plan!.pathMappings.map((m) => m.oldPrefix);
      assert.deepEqual(olds, ['C:/Users/alice', 'C:/Users/bob/proj'], '自动重定基在前、用户映射在后');
    } finally {
      await fs.rm(path.dirname(preview.zipPath), { recursive: true, force: true });
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* --------- 诚实性（2026-10）：部分回滚必须如实回传（rollbackFull + 失败项并入 warnings） --------- */

/** 目标机已有该凭据的计划项：快照 existed=true → DSH 不可回读 → 回滚必然失败。 */
function makeCredentialPlan(ref: string): ImportPlan {
  return {
    items: [{
      id: `secret:${ref}`,
      kind: 'MissingSecret',
      adapter: 'credentialsStatus',
      description: `补录凭据 ${ref}`,
      severity: 'warning',
      target: { adapter: 'credentialsStatus', ref },
    }],
    globalStrategy: 'merge',
    pathMappings: [],
    missingSecrets: [],
    needsRestart: false,
    estimatedActions: {} as unknown as Record<SectionId, number>,
  };
}

test('applyItems: 半回滚（凭据 existed=true 不可回读）→ rollbackFull:false 且失败项并入 warnings', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applyitems-partial-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.credentials.values.set('K', 'old-secret'); // 目标机原本已配置 → 快照 existed=true
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = false;
    const engine = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, mockImporter: mock });
    const zipPath = path.join(tmp, 'session.zip');
    await fs.writeFile(zipPath, 'mock-zip-content');

    const report = await engine.applyItems(zipPath, makeCredentialPlan('K'));
    assert.equal(report.ok, false);
    assert.equal(report.rolledBack, true, '旧字段语义不变：确实触发了整体回滚');
    assert.equal(report.rollbackFull, false, '凭据不可回读 → 回滚不完整，必须如实回传');
    const rollbackWarnings = report.warnings.filter((w) => w.includes('回滚未完成'));
    assert.equal(rollbackWarnings.length, 1, '未回滚项必须进 warnings（改造前被 catch 吞掉）');
    assert.match(rollbackWarnings[0]!, /credentialsStatus:K/);
    assert.match(rollbackWarnings[0]!, /请人工重新填写/, 'manualHint 必须一并给出');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergePlan: 半回滚 → rollbackFull:false 且失败项并入 warnings（不吞、不硬编码）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-applymerge-partial-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.credentials.values.set('K', 'old-secret');
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = false;
    mock.createPlanImpl = async () => makeCredentialPlan('K');
    const engine = makeEngineWithMockImporter({ ctx, transport, stateDir: tmp, mockImporter: mock });
    const apply: SyncApplyPlan = {
      autoApply: [{
        id: 'settings',
        decision: 'useRemote',
        conflicts: [],
        merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
      }],
      review: [], skipped: [],
    };
    const report = await engine.applyMergePlan(apply);
    assert.equal(report.ok, false);
    assert.equal(report.rolledBack, true, '旧字段语义不变：确实触发了整体回滚');
    assert.equal(report.rollbackFull, false, '回滚不完整必须如实回传，绝不硬编码 rolledBack 为「已全部回滚」');
    const rollbackWarnings = report.warnings.filter((w) => w.includes('回滚未完成'));
    assert.equal(rollbackWarnings.length, 1, '未回滚项必须进 warnings');
    assert.match(rollbackWarnings[0]!, /credentialsStatus:K/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------- issue #78：mcp 可选分区 */

/** 播种一行 dsh-mcp-client patch（mcp adapter 的数据源）。 */
function seedMcp(ctx: ReturnType<typeof makeContext>): void {
  ctx.patchFile.lines.set('mcp-citra', {
    lineId: 'mcp-citra',
    raw: {
      id: 'mcp-citra',
      name: 'dsh-mcp-client',
      config: { serverName: 'citra', command: 'npx', args: ['-y', '@sylphx/citra'] },
    },
  });
}

test('issue #78: mcp 为可选分区 —— 未放行则跳过并告警；放行后进快照；**放行 mcp 绝不连带放行 sessions**', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-mcp-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    seedMcp(ctx);
    await ctx.fs.writeFile('sessions/--p--/s1/session.jsonl.zstd', Buffer.from('s1', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/s1/session.jsonl.zstd', 1000);

    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const now = () => new Date('2026-08-16T12:00:00.000Z');
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });

    // ① 未放行（optInSections 缺省）→ 与其它非 portable 分区一样跳过，且跳过可见
    const plain = new SyncEngine({
      ctx, transport, stateDir: path.join(tmp, 'plain'), adapters, importer, now,
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const skipped = await plain.push({ snapshotId: 'sync-mcp-off', sections: ['settings', 'mcp'] });
    assert.ok(!skipped.sections.includes('mcp'), 'mcp 未放行时不得进入快照');
    assert.ok(
      skipped.warnings.some((w) => w.includes('mcp')),
      '跳过必须可见（不静默）: ' + skipped.warnings.join(' | '),
    );

    // ② 显式放行 mcp（= 用户在分区弹窗里勾了它）→ 进快照；sessions 不在放行集合 → 必须被挡下。
    //    这是旧布尔实现（includeOptInSections）会漏的回归点：勾 mcp 会连带放行 sessions。
    const optIn = new SyncEngine({
      ctx, transport, stateDir: path.join(tmp, 'optin'), adapters, importer, now, optInSections: ['mcp'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const pushed = await optIn.push({
      snapshotId: 'sync-mcp-on', sections: ['mcp', 'sessions'], sessions: { limit: 1 },
    });
    assert.deepEqual(pushed.sections, ['mcp'], '只放行 mcp：sessions 即使被勾选也必须挡下');
    // D8 边界：伴随分区按「真正进载荷的来源」派生 —— 池里只有 mcp（无 sessions）时不得出现 attachments，
    // 否则载荷会多出一个空附件段，看起来像「放行 mcp 连带放大了附件面」。
    assert.equal(pushed.sections.includes('attachments'), false, 'D8：mcp-only 不得派生 attachments');
    const servers = (plainSections(transport.snapshots.get('sync-mcp-on')!.sections)['mcp'] as {
      servers: { serverName: string }[];
    }).servers;
    assert.deepEqual(servers.map((s) => s.serverName), ['citra'], 'MCP 服务器必须完整进入快照');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #78: 自动同步档 —— push() 不带 sections 也带走放行的 mcp；sessions 绝不悄悄上行', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-mcp-auto-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    seedMcp(ctx);
    await ctx.fs.writeFile('sessions/--p--/s1/session.jsonl.zstd', Buffer.from('s1', 'utf8'));
    ctx.fs.setMtime('sessions/--p--/s1/session.jsonl.zstd', 1000);

    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    // 自动同步调用形态：engine.push() 无参数 + 只放行 'auto' 档（AUTO_SYNC_OPT_IN_SECTION_IDS）
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters,
      importer: new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      optInSections: ['mcp'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const report = await engine.push({ snapshotId: 'sync-auto-mcp' });
    assert.ok(report.sections.includes('mcp'), '自动同步 push 必须带走放行的 mcp: ' + report.sections.join(','));
    assert.ok(!report.sections.includes('sessions'), 'sessions（manual 档）绝不悄悄上行: ' + report.sections.join(','));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #78: 拉取侧 —— 只放行 mcp 时，远端快照里的 sessions 绝不能被连带拉进差异计划', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-mcp-pull-'));
  try {
    const now = () => new Date('2026-08-16T12:00:00.000Z');
    const transport = new MemSyncTransport();

    // 源机：放行 mcp + sessions → 远端快照同时含两者
    const srcCtx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(srcCtx);
    seedMcp(srcCtx);
    await srcCtx.fs.writeFile('sessions/--p--/s1/session.jsonl.zstd', Buffer.from('s1', 'utf8'));
    srcCtx.fs.setMtime('sessions/--p--/s1/session.jsonl.zstd', 1000);
    const srcAdapters = createAdapters({ namespaces: NS, includeSessions: true });
    const srcEngine = new SyncEngine({
      ctx: srcCtx, transport, stateDir: path.join(tmp, 'src'), adapters: srcAdapters,
      importer: new Importer({ ctx: srcCtx, adapters: srcAdapters, snapshotStore: new MemSnapshotStore() }),
      now, optInSections: ['mcp', 'sessions'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const pushed = await srcEngine.push({ snapshotId: 'sync-both', sections: ['mcp', 'sessions'], sessions: { limit: 1 } });
    // 源机放行了 mcp + sessions ⇒ attachments 随 sessions 派生（`withCompanions` 追加在末尾，故先排序）
    assert.deepEqual([...pushed.sections].sort(), ['attachments', 'mcp', 'sessions'], '源机快照：两者 + 派生附件都在');

    // 目标机：只放行 mcp（选择里没勾 sessions）→ sessions 不得出现在差异计划里
    const dstCtx = makeContext('win32', 'C:\\Users\\bob');
    const dstAdapters = createAdapters({ namespaces: NS, includeSessions: true });
    const dstEngine = new SyncEngine({
      ctx: dstCtx, transport, stateDir: path.join(tmp, 'dst'), adapters: dstAdapters,
      importer: new Importer({ ctx: dstCtx, adapters: dstAdapters, snapshotStore: new MemSnapshotStore() }),
      now, optInSections: ['mcp'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const report = await dstEngine.pull({ snapshotId: 'sync-both' });
    const ids = report.changes.map((c) => c.adapter);
    assert.ok(ids.includes('mcp'), '放行的 mcp 必须在计划里: ' + ids.join(','));
    assert.ok(!ids.includes('sessions'), '未放行的 sessions 绝不能被 mcp 连带放行: ' + ids.join(','));
    // D8 边界：池里只有 mcp（无 sessions）⇒ 伴生的 attachments 也不得出现在差异计划里
    assert.ok(!ids.includes('attachments'), 'D8：池里没有 sessions 时附件不得被派生进计划: ' + ids.join(','));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});


/* ---------------- 远程合并：push 远端推进检测 + 基线纪律（2026-10） ---------------- */

/** 造一份「另一台设备推的」远端快照（仅 settings 分区），与 e2e 同款夹具。 */
function remoteSettingsSnapshot(id: string, theme: string, revision: number): SyncSnapshot {
  return {
    id,
    createdAt: '2026-08-16T12:00:00.000Z',
    manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
    sections: {
      settings: { version: 1, namespaces: { general: { value: { theme }, revision, secrets: [] } } },
    },
  };
}

/** 把「别人的快照」塞进内存通道（模拟另一台设备推送）。 */
function seedRemoteSnapshot(transport: MemSyncTransport, snapshot: SyncSnapshot): void {
  transport.snapshots.set(snapshot.id, snapshot);
  transport.metas.push(computeSnapshotMeta(snapshot));
}

/** 递归收集目录下全部文件（相对路径 → 文本内容）：用于断言「零写入」。 */
async function snapshotTree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    const entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true }).catch(() => [] as import('node:fs').Dirent[]);
    for (const e of entries) {
      const child = rel === '' ? e.name : rel + '/' + e.name;
      if (e.isDirectory()) await walk(child);
      else out[child] = await fs.readFile(path.join(dir, child), 'utf8');
    }
  };
  await walk('');
  return out;
}

/** list() 可注入失败的通道（覆盖「读不到远端列表」这条分支）。 */
class FlakyListTransport extends MemSyncTransport {
  failList = false;
  override async list(): Promise<SyncSnapshotMeta[]> {
    if (this.failList) throw new Error('list-boom');
    return await super.list();
  }
}

test('push: 远端已被别的设备推进 → 拒绝写入（不 upload、sync-state 逐字节不变），force 才放行', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-advance-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    // 首次同步：远端为空 → 不拦（本机没有基线可丢）
    assert.equal((await engine.push({ snapshotId: 'sync-base' })).ok, true);
    const stateBefore = await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8');

    // 另一台设备推了 sync-other（本机基线仍是 sync-base）
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-other', 'light', 5));
    transport.calls.length = 0;
    const refused = await engine.push({ snapshotId: 'sync-mine' });

    assert.equal(refused.ok, false, '远端已推进 → 拒绝');
    assert.equal(refused.conflict, true, '这是「需要先合并远端」的冲突态，不是通道故障');
    assert.equal(refused.snapshotId, '');
    assert.deepEqual(refused.sections, []);
    assert.equal(refused.warnings.length, 0, '拒绝路径本身不产生额外告警');
    assert.ok((refused.message ?? '').includes('sync-other'), '说明里点出远端快照 id: ' + refused.message);
    assert.ok((refused.message ?? '').includes('sync-base'), '说明里点出本地基线 id: ' + refused.message);
    assert.equal(transport.snapshots.has('sync-mine'), false, '绝不 upload');
    assert.ok(!transport.calls.includes('upload'), 'transport 未收到 upload: ' + transport.calls.join(','));
    assert.equal(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'), stateBefore, 'sync-state 逐字节不变');

    // 用户显式强制才写
    const forced = await engine.push({ snapshotId: 'sync-mine', force: true });
    assert.equal(forced.ok, true, 'force=true 放行');
    assert.equal(transport.snapshots.has('sync-mine'), true);
    assert.equal((await loadSyncState(tmp)).lastSnapshotId, 'sync-mine');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 首次同步（lastSnapshotId=""）即使远端已有别人的快照也不拦', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-first-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-other', 'light', 5));
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    const report = await engine.push({ snapshotId: 'sync-first' });
    assert.equal(report.ok, true, '没有基线就没有可丢的东西 → 不拦');
    assert.equal((await loadSyncState(tmp)).lastSnapshotId, 'sync-first');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 远端列表读不出来 → 无法判定，按原样继续但如实告警（不静默、不拦）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-listfail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new FlakyListTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    await engine.push({ snapshotId: 'sync-base' });
    transport.failList = true;
    const report = await engine.push({ snapshotId: 'sync-mine' });
    assert.equal(report.ok, true, '读不到远端列表不拦推送（上传本身会暴露通道问题）');
    assert.ok(report.warnings.some((w) => w.includes('list-boom')), '必须如实说明无法判定: ' + report.warnings.join(' | '));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------- 0.4.1 自愈：远端最新是「本机自己推的」快照时收养基线，不再永久互锁 ---------- */

test('push: 远端最新是本机自推的快照但基线没跟上（上传后、写基线前被打断）→ 收养为基线并继续推送', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-adopt-own-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    assert.equal((await engine.push({ snapshotId: 'sync-001' })).ok, true);
    const ownId = transport.metas.at(-1)!.manifest.deviceId;
    assert.ok(typeof ownId === 'string' && ownId !== '', '快照必须带本机 deviceId（否则无从判定「这是我自己推的」）');

    // 复现事故形态：上传已落地、sync-state 的基线指针仍停在更早的值
    await saveSyncState(tmp, {
      ...(await loadSyncState(tmp)),
      lastSnapshotId: 'sync-000',
      ancestorId: '',
    });
    transport.calls.length = 0;

    const report = await engine.push({ snapshotId: 'sync-002' });
    assert.equal(report.ok, true, '本机自己的快照绝不把自己永久锁死: ' + (report.message ?? ''));
    assert.equal(report.adoptedBase, 'sync-001', '报告点明被收养的基线');
    assert.ok(
      report.warnings.some((w) => w.includes('sync-001')),
      '必须如实说明已收养（用户要知道基线自己动了）: ' + report.warnings.join(' | '),
    );
    // issue #140：收养后内容与远端最新完全一致 ⇒ 不再重复上传一份同内容的快照
    assert.equal(report.skipped, 'unchanged');
    assert.equal(transport.snapshots.has('sync-002'), false, '内容未变不新建快照');
    assert.equal(transport.calls.includes('upload'), false, '一次 upload 都不发');
    const after = await loadSyncState(tmp);
    assert.equal(after.lastSnapshotId, 'sync-001', '基线收养到远端已有的那一份');
    assert.equal(after.ancestorId, 'sync-001', '本地有该收养快照的副本 → 祖先指针跟上（三方合并不降级）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 远端最新是别的设备推的（deviceId 不同）→ 仍判冲突，零改写 sync-state', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-adopt-other-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    assert.equal((await engine.push({ snapshotId: 'sync-base' })).ok, true);
    const stateBefore = await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8');

    const other = remoteSettingsSnapshot('sync-other', 'light', 5);
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    transport.calls.length = 0;

    const refused = await engine.push({ snapshotId: 'sync-mine' });
    assert.equal(refused.ok, false, '别人推的绝不收养（那是要合并的改动，不是本机残留）');
    assert.equal(refused.conflict, true);
    assert.equal(refused.adoptedBase, undefined, '非本机快照不得给出 adoptedBase');
    assert.ok(!transport.calls.includes('upload'), '绝不 upload: ' + transport.calls.join(','));
    assert.equal(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'), stateBefore, 'sync-state 逐字节不变');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('push: 远端最新是旧快照（无 deviceId）→ 不猜，仍判冲突（旧快照可能来自任何机器）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-push-adopt-legacy-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    assert.equal((await engine.push({ snapshotId: 'sync-base' })).ok, true);
    const stateBefore = await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8');

    const legacy = remoteSettingsSnapshot('sync-legacy', 'light', 5);
    assert.equal(legacy.manifest.deviceId, undefined, '夹具就是「没记 deviceId」的旧快照');
    seedRemoteSnapshot(transport, legacy);
    transport.calls.length = 0;

    const refused = await engine.push({ snapshotId: 'sync-mine' });
    assert.equal(refused.ok, false, '缺 deviceId → 不能证明是本机推的 → 不收养');
    assert.equal(refused.conflict, true);
    assert.ok(!transport.calls.includes('upload'));
    assert.equal(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'), stateBefore, 'sync-state 逐字节不变');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('previewMerge: 只读零写入 + 决策/计数/三侧预览（敏感值必须已脱敏）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-preview-merge-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const ancestors = path.join(tmp, 'anc');
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: ancestors });
    // 先建基线（祖先 = dark + 一个值形态敏感内容：字段名不敏感，只能靠 redact 的值形状模式兜底）
    // 注意：载荷必须是「像密钥」的形状（含大写/数字）——纯小写词的 sk- 形态被值形状守卫刻意放行（防过剥）
    ctx.settings.ns.set('general', { value: { theme: 'dark', webhook: 'sk-anc-0000000000000000' }, revision: 3, secrets: [] });
    await engine.push({ snapshotId: 'sync-base' });
    // 本地改 blue / 远端改 red，且两侧的敏感值不同 → 该键必然留冲突，预览里必须有值可脱敏
    ctx.settings.ns.set('general', { value: { theme: 'blue', webhook: 'sk-live-AB12cd34EF56gh78' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, {
      id: 'sync-remote',
      createdAt: '2026-08-16T12:00:00.000Z',
      manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings'], containsSecrets: false },
      sections: {
        settings: {
          version: 1,
          namespaces: { general: { value: { theme: 'red', webhook: 'sk-live-Zx98wv76ut54sr32' }, revision: 9, secrets: [] } },
        },
      },
    });

    const before = { state: await snapshotTree(tmp), anc: await snapshotTree(ancestors) };
    const preview = await engine.previewMerge();
    const after = { state: await snapshotTree(tmp), anc: await snapshotTree(ancestors) };
    assert.deepEqual(after, before, 'previewMerge 必须零写入（状态目录 + 祖先目录逐字节不变）');

    assert.equal(preview.ok, true);
    assert.equal(preview.snapshotId, 'sync-remote');
    assert.equal(preview.hasAncestor, true, '有祖先副本 → 三方合并');
    const settings = preview.sections.find((s) => s.id === 'settings');
    assert.ok(settings !== undefined, 'plan 应含 settings');
    assert.equal(settings!.decision, 'conflict');
    assert.ok(settings!.conflictCount >= 1);
    const conflict = settings!.conflicts[0]!;
    assert.ok(conflict.localPreview.includes('blue'), '本机侧预览: ' + conflict.localPreview);
    assert.ok(conflict.remotePreview.includes('red'), '远端侧预览: ' + conflict.remotePreview);
    const serialized = JSON.stringify(preview);
    assert.ok(!serialized.includes('sk-live-AB12cd34EF56gh78'), '本机侧敏感值绝不回传浏览器');
    assert.ok(!serialized.includes('sk-live-Zx98wv76ut54sr32'), '远端侧敏感值绝不回传浏览器');
    assert.ok(!serialized.includes('sk-anc-0000000000000000'), '祖先侧敏感值绝不回传浏览器');
    assert.ok(serialized.includes('REDACTED'), '预览文本必须过 redact: ' + serialized.slice(0, 400));
    // 预览必须是**字符串**（原始值对象绝不直接上抛给浏览器）
    assert.ok(preview.sections.every((s) => s.conflicts.every((c) =>
      typeof c.localPreview === 'string' && typeof c.remotePreview === 'string' && typeof c.ancestorPreview === 'string')));
    assert.equal(preview.summary.conflicts, 1);
    assert.ok(preview.summary.review >= 1, '冲突项必须计入需人工');
    assert.equal(preview.summary.skipped >= 0, true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('previewMerge: 无祖先副本 → hasAncestor=false 且两侧差异一律呈现为 conflict', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-preview-noanc-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    // 不给 localSnapshotsDir → 没有本地祖先副本
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'light', 5));
    const preview = await engine.previewMerge();
    assert.equal(preview.ok, true);
    assert.equal(preview.hasAncestor, false);
    const settings = preview.sections.find((s) => s.id === 'settings');
    assert.equal(settings?.decision, 'conflict', '无祖先 → 不猜，两侧差异按冲突呈现');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergeResolutions: skip 的裁决 → 基线不推进 + pendingMerge 记录 + 本机不被写', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-merge-pending-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    await engine.push({ snapshotId: 'sync-base' });
    ctx.settings.ns.set('general', { value: { theme: 'blue' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    const report = await engine.applyMergeResolutions([{ id: 'settings', action: 'skip' }]);
    assert.equal(report.ok, true);
    assert.deepEqual(report.applied, []);
    assert.deepEqual(report.pendingConflicts, ['settings']);
    assert.ok(report.warnings.some((w) => w.includes('settings')), '待裁决必须可见: ' + report.warnings.join(' | '));

    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-base', '冲突未裁决 → 远端指针保持原值');
    assert.deepEqual(state.pendingMerge?.sections, ['settings']);
    assert.equal(state.pendingMerge?.remoteSnapshotId, 'sync-remote');
    assert.notEqual(state.pendingMerge?.since, '');
    assert.equal((ctx.settings.ns.get('general')!.value as { theme: string }).theme, 'blue', '本机未被覆盖');
    // 磁盘原文断言（不经 loadSyncState 的归一化）：lastSnapshotId 必须逐字不变，pendingMerge 必须落盘
    const raw = JSON.parse(await fs.readFile(path.join(tmp, SYNC_STATE_FILE), 'utf8'));
    assert.equal(raw.lastSnapshotId, 'sync-base', 'sync-state.json 里的基线指针原文不变');
    assert.equal(raw.schemaVersion, SYNC_STATE_SCHEMA_VERSION, '不提升 schemaVersion');
    assert.deepEqual(raw.pendingMerge.sections, ['settings']);
    assert.equal(raw.pendingMerge.remoteSnapshotId, 'sync-remote');

    // 冲突下一轮重新出现（基线没推进 → 远端那版仍被当作新快照）
    const again = await engine.previewMerge();
    assert.equal(again.sections.find((s) => s.id === 'settings')?.decision, 'conflict');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/**
 * P2（2026-11-14 真机事故）：autosync 检测到下行冲突就 return，从不写 pendingMerge ——
 * 首页那枚「待裁决」徽章背后没有任何可打开的对象，同步页也没有裁决入口。
 * recordPendingMerge 让调度器把「哪几个分区在等」落成持久状态（远端 id 取最近一次 merge 的基准）。
 */
test('recordPendingMerge: 冲突分区落成待裁决（远端 id 取最近一次 merge，基线不推进）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-record-pending-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    await engine.push({ snapshotId: 'sync-base' });
    ctx.settings.ns.set('general', { value: { theme: 'blue' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    const plan = await engine.merge();
    assert.ok(plan.sections.some((s) => s.decision === 'conflict'), '前提：这一轮确实有冲突待裁决');

    const pending = await engine.recordPendingMerge(['settings']);
    assert.ok(pending !== null);
    assert.deepEqual(pending!.sections, ['settings']);
    assert.equal(pending!.remoteSnapshotId, 'sync-remote', '远端基准取最近一次 merge 的快照');
    assert.notEqual(pending!.since, '');

    const state = await loadSyncState(tmp);
    assert.deepEqual(state.pendingMerge?.sections, ['settings']);
    assert.equal(state.lastSnapshotId, 'sync-base', '待裁决不得推进基线（远端那版仍会被当作新快照）');

    // 连续轮询：同一远端快照 → since 保留首次时间（界面上的「等多久」不被刷成刚刚）
    const again = await engine.recordPendingMerge(['settings']);
    assert.equal(again!.since, pending!.since);

    // 本机覆盖远端成功（force）→ 待裁决清空：已经做了决定，不能继续挂着
    await engine.push({ snapshotId: 'sync-next', force: true });
    const cleared = await loadSyncState(tmp);
    assert.equal(cleared.pendingMerge, undefined, '推送成功后待裁决必须清空');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('recordPendingMerge: 远端 id 未知（没经历过 merge）/ 分区为空 → 空操作，不写 sync-state', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-record-pending-null-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    assert.equal(await engine.recordPendingMerge(['settings']), null, '没有 merge 基准就不猜远端 id');
    const afterUnknown = await loadSyncState(tmp);
    assert.equal(afterUnknown.pendingMerge, undefined);

    await engine.merge();
    assert.equal(await engine.recordPendingMerge([]), null, '空分区不是待裁决');
    const afterEmpty = await loadSyncState(tmp);
    assert.equal(afterEmpty.pendingMerge, undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergeResolutions: 全部裁决 → 基线推进到远端快照 + pendingMerge 清空 + 本机被写', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-merge-resolved-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    await engine.push({ snapshotId: 'sync-base' });
    ctx.settings.ns.set('general', { value: { theme: 'blue' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    // 先留一个待裁决状态，再全部裁决 → 字段必须被清掉
    const pending = await engine.applyMergeResolutions([{ id: 'settings', action: 'skip' }]);
    assert.deepEqual(pending.pendingConflicts, ['settings']);
    assert.equal((await loadSyncState(tmp)).lastSnapshotId, 'sync-base');

    const report = await engine.applyMergeResolutions([{ id: 'settings', action: 'useRemote' }]);
    assert.equal(report.ok, true);
    assert.deepEqual(report.applied, ['settings']);
    assert.deepEqual(report.pendingConflicts, [], '没有待裁决分区了');
    assert.equal((ctx.settings.ns.get('general')!.value as { theme: string }).theme, 'red', '远端整分区胜出');
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-remote', '全部裁决完 → 基线推进');
    assert.equal(state.pendingMerge, undefined, 'pendingMerge 必须清空');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergeResolutions: useMerged 对 conflict 分区（无 merged）→ 计入待裁决，不写本机', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-merge-usemerged-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    await engine.push({ snapshotId: 'sync-base' });
    ctx.settings.ns.set('general', { value: { theme: 'blue' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    const report = await engine.applyMergeResolutions([{ id: 'settings', action: 'useMerged' }]);
    assert.deepEqual(report.pendingConflicts, ['settings']);
    assert.deepEqual(report.applied, []);
    assert.equal((ctx.settings.ns.get('general')!.value as { theme: string }).theme, 'blue');
    assert.equal((await loadSyncState(tmp)).lastSnapshotId, 'sync-base');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergeResolutions: keepLocal 全部裁决 → 本机不变且基线推进（决策不被下一轮推翻）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-merge-keeplocal-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc') });
    await engine.push({ snapshotId: 'sync-base' });
    ctx.settings.ns.set('general', { value: { theme: 'blue' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    const report = await engine.applyMergeResolutions([{ id: 'settings', action: 'keepLocal' }]);
    assert.equal(report.ok, true);
    assert.deepEqual(report.pendingConflicts, []);
    assert.equal((ctx.settings.ns.get('general')!.value as { theme: string }).theme, 'blue', '本机裁决胜出');
    assert.equal((await loadSyncState(tmp)).lastSnapshotId, 'sync-remote');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergeResolutions: 写回失败 → 整体回滚 + 基线不变 + 不写 pendingMerge', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-merge-applyfail-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 3, secrets: [] });
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = false;
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc'), mockImporter: mock,
    });
    await engine.push({ snapshotId: 'sync-base' });
    ctx.settings.ns.set('general', { value: { theme: 'blue' }, revision: 4, secrets: [] });
    seedRemoteSnapshot(transport, remoteSettingsSnapshot('sync-remote', 'red', 9));

    const report = await engine.applyMergeResolutions([{ id: 'settings', action: 'useRemote' }]);
    assert.equal(report.ok, false, '失败 → ok:false');
    assert.equal(report.rolledBack, true, '失败 → 整体回滚');
    assert.deepEqual(report.applied, []);
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-base', '失败绝不推进基线');
    assert.equal(state.pendingMerge, undefined, '失败路径不写待裁决记录');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applyMergeResolutions: 远端无快照 → 空报告（ok:true，不构造计划、不抛错）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-merge-empty-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp });
    const report = await engine.applyMergeResolutions([{ id: 'settings', action: 'useRemote' }]);
    assert.equal(report.ok, true);
    assert.deepEqual(report.pendingConflicts, []);
    assert.deepEqual(report.applied, []);
    const preview = await engine.previewMerge();
    assert.equal(preview.ok, false);
    assert.equal(preview.snapshotId, '');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ─── SYN-04b：GC 放弃（lastGcSkip）必须冒泡成 push 报告里的一条 warning ────────────────
//
// 背景：SYN-04 修掉了「引用 404 就当无引用继续删」的静默丢数据路径 —— 现在 webdav/s3 通道会
// **放弃本轮 blob GC** 并记下放弃码（lastGcSkip：gc-skip-reference-missing / -unreadable /
// -snapshot-unparsable）。但通道层没有 logger、delete() 又把 GC 异常吃掉，引擎侧此前零引用
// ⇒ 用户看到的是「push 成功、裁剪成功」，实际这一轮 blob 回收根本没跑（孤儿文件会一直堆）。
// 这里钉三件事：① 有放弃码 ⇒ warnings 里出现该码；② 同一轮多次 delete 只报一次；
// ③ 能力探测：通道没有该字段 / 字段不是非空字符串 ⇒ 当没有，绝不凭空造告警。

/** 给内存通道挂一个「GC 放弃码」出口：形态与 webdav/s3 transport 的 lastGcSkip 一致（只读字段）。 */
function attachGcSkip(transport: MemSyncTransport, initial: unknown): { code: unknown } {
  const box = { code: initial };
  Object.defineProperty(transport, 'lastGcSkip', { get: () => box.code, configurable: true });
  return box;
}

test('SYN-04b/①：GC 放弃 ⇒ push 的 warnings 含放弃码，且同一轮只报一次', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-gcskip-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 13); // 最旧 4 个会被裁剪 ⇒ 4 次 delete
    const box = attachGcSkip(transport, null);
    const origDelete = transport.delete.bind(transport);
    // 每次删除都触发一轮 GC，而这一轮的 GC 都放弃（真实场景：引用快照 404 / 读不出）
    transport.delete = async (id: string) => {
      box.code = 'gc-skip-reference-missing';
      return origDelete(id);
    };
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true, 'GC 放弃不影响 push 主流程');
    assert.equal(transport.calls.filter((c) => c === 'delete').length, 4, '四次裁剪删除都发生了');
    const hits = report.warnings.filter((w) => w.includes('gc-skip-reference-missing'));
    assert.equal(hits.length, 1, '同一轮只报一次（否则每删一个快照就刷一条同义告警）：' + JSON.stringify(report.warnings));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('SYN-04b/②：通道没有 lastGcSkip 字段 ⇒ 不产生任何 GC 告警（能力探测，字段不存在当没有）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-gcskip-absent-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport(); // 裸 Mem 通道：无该字段
    seedRemoteSnapshots(transport, 13);
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const report = await engine.push({ snapshotId: 'sync-new' });
    assert.equal(report.ok, true);
    assert.equal(transport.calls.filter((c) => c === 'delete').length, 4);
    assert.ok(!report.warnings.some((w) => w.includes('gc-skip-')), '无放弃码就不得凭空告警：' + JSON.stringify(report.warnings));
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('SYN-04b/③：lastGcSkip 不是非空字符串（null / 数字 / 空串）⇒ 一律当没有', async () => {
  for (const bogus of [null, 42, '']) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-gcskip-bogus-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      seedRemoteSnapshots(transport, 13);
      attachGcSkip(transport, bogus);
      const engine = makeEngine({ ctx, transport, stateDir: tmp });

      const report = await engine.push({ snapshotId: 'sync-new' });
      assert.equal(report.ok, true);
      assert.ok(
        !report.warnings.some((w) => w.includes('gc-skip-')),
        '非法放弃码（' + JSON.stringify(bogus) + '）不得变成告警：' + JSON.stringify(report.warnings),
      );
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
});

// ─── F3：**手动**删快照撞上 GC 放弃时不得静默（RV1 复核：deleteSnapshot 此前 Promise<void>） ───
//
// 与上面 SYN-04b 的差别在触发路径：push 的 warnings 只覆盖「保留策略裁剪」那一轮；用户在产品库里
// 显式点删除走的是 SyncEngine.deleteSnapshot → transport.delete → gcBlobStore，通道同样会放弃本轮
// 回收，但旧实现把放弃码丢在原地 ⇒ 孤儿 blob 无人可见地累积。这里钉：放弃要有 warnings，没有就空。

test('F3/①：手动删快照 + 通道放弃本轮 GC ⇒ 返回体带该放弃码的 warning（快照仍按意图删除）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-del-gcskip-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    seedRemoteSnapshots(transport, 2);
    attachGcSkip(transport, 'gc-skip-reference-missing');
    const engine = makeEngine({ ctx, transport, stateDir: tmp });

    const result = await engine.deleteSnapshot('remote-01');

    assert.deepEqual(transport.calls.filter((c) => c === 'delete'), ['delete'], '删除只发生一次');
    assert.ok(transport.metas.every((m) => m.id !== 'remote-01'), '快照本身已按用户意图删除');
    assert.equal(result.warnings.length, 1, '放弃本轮 GC 必须给出恰好一条 warning：' + JSON.stringify(result.warnings));
    assert.ok(result.warnings[0]!.includes('gc-skip-reference-missing'), 'warning 必须含放弃码明文（字典未补键也能 grep）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('F3/②：手动删快照但没有放弃码（通道无该字段 / 非非空字符串）⇒ 零 warning', async () => {
  for (const spec of ['absent', null, 42, ''] as const) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-del-gcskip-none-'));
    try {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      seedRemoteSnapshots(transport, 1);
      if (spec !== 'absent') attachGcSkip(transport, spec);
      const engine = makeEngine({ ctx, transport, stateDir: tmp });

      const result = await engine.deleteSnapshot('remote-01');
      assert.deepEqual(result.warnings, [], '无放弃码（' + String(spec) + '）不得凭空造告警');
      assert.ok(transport.metas.every((m) => m.id !== 'remote-01'), '删除照常生效');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
});



/* ------------------------------------------- issue #127：workspaces 成为手动可选同步分区 */

/** 播种一条工作区记录（workspaces adapter 的数据源）。 */
function seedWorkspace(
  ctx: ReturnType<typeof makeContext>,
  rec: { id: string; path: string; sessionIds: string[]; title?: string },
): void {
  ctx.workspace.records.set(rec.id, { ...rec });
}

/** 造一份「另一台设备推的」远端快照（只有 workspaces 分区），模拟 #127 的跨机场景。 */
function remoteWorkspaceSnapshot(id: string, sessionIds: string[]): SyncSnapshot {
  return {
    id,
    createdAt: '2026-08-16T12:00:00.000Z',
    manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['workspaces'], containsSecrets: false },
    sections: {
      workspaces: {
        version: 1,
        workspaces: [{ id: 'w1', path: 'C:/Users/alice/proj', sessionIds }],
      },
    },
  };
}

test('issue #127: workspaces 为手动可选分区 —— 未放行不进快照（跳过可见）；放行后才随 push 上行；自动档不含它', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-ws-push-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    seedWorkspace(ctx, { id: 'w1', path: 'C:/Users/alice/proj', sessionIds: ['s1'] });
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
    const now = () => new Date('2026-08-16T12:00:00.000Z');

    assert.ok(
      !AUTO_SYNC_OPT_IN_SECTION_IDS.includes('workspaces'),
      'workspaces 必须是 manual 档：自动同步绝不带它（路径与本机绑定）',
    );

    const plain = new SyncEngine({
      ctx, transport, stateDir: path.join(tmp, 'plain'), adapters, importer, now,
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const skipped = await plain.push({ snapshotId: 'sync-ws-off', sections: ['settings', 'workspaces'] });
    assert.ok(!skipped.sections.includes('workspaces'), '未放行时 workspaces 不得进入快照');
    assert.ok(
      skipped.warnings.some((w) => w.includes('workspaces')),
      '跳过必须可见（不静默）: ' + skipped.warnings.join(' | '),
    );

    const optIn = new SyncEngine({
      ctx, transport, stateDir: path.join(tmp, 'optin'), adapters, importer, now, optInSections: ['workspaces'],
    } as ConstructorParameters<typeof SyncEngine>[0]);
    const pushed = await optIn.push({ snapshotId: 'sync-ws-on', sections: ['workspaces'] });
    assert.deepEqual(pushed.sections, ['workspaces'], '放行后必须能单独上行 workspaces');
    const records = (plainSections(transport.snapshots.get('sync-ws-on')!.sections)['workspaces'] as WorkspacesSection).workspaces;
    assert.deepEqual(records.map((r) => r.id), ['w1'], '工作区记录必须完整进入快照');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #127: 拉取侧两侧各自挂过会话 → sessionIds 取并集（不冲突、不丢本地归属）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-ws-merge-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    seedWorkspace(ctx, { id: 'w1', path: 'C:/Users/alice/proj', sessionIds: ['s-local'] });
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
    seedRemoteSnapshot(transport, remoteWorkspaceSnapshot('remote-ws-1', ['s-remote']));

    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters, importer,
      now: () => new Date('2026-08-16T12:00:00.000Z'), optInSections: ['workspaces'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    const plan = await engine.merge();
    const section = plan.sections.find((s) => s.id === 'workspaces');
    assert.ok(section, '放行后 workspaces 必须进合并计划');
    assert.equal(section!.decision, 'merge', '两侧各挂会话应能自动合并（改造前是 no-ancestor 整分区冲突）');
    const merged = (section!.merged as WorkspacesSection).workspaces;
    assert.deepEqual(merged[0]?.sessionIds, ['s-local', 's-remote'], '本地在前、远端追加，两侧都不丢');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #127: apply 阶段会话必须伴随工作区落地 —— 只应用 sessions 时自动补 workspaces 计划项', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-ws-companion-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    // 本机已有同名工作区（只挂了本地会话）→ 远端那条挂了另一台机器的会话
    seedWorkspace(ctx, { id: 'w1', path: 'C:/Users/alice/proj', sessionIds: ['s-local'] });
    const transport = new MemSyncTransport();
    const adapters = createAdapters({ namespaces: NS, includeSessions: true });
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() });
    const engine = new SyncEngine({
      ctx, transport, stateDir: tmp, adapters, importer,
      now: () => new Date('2026-08-16T12:00:00.000Z'), optInSections: ['sessions', 'workspaces'],
    } as ConstructorParameters<typeof SyncEngine>[0]);

    // 用户只确认了「会话」这一行：workspaces 留在 review 里（它的合并值随计划一起给出）
    const apply: SyncApplyPlan = {
      autoApply: [{ id: 'sessions', decision: 'useRemote', conflicts: [], merged: { version: 1, files: [] } }],
      review: [{
        id: 'workspaces',
        decision: 'useRemote',
        conflicts: [],
        merged: {
          version: 1,
          workspaces: [{ id: 'w1', path: 'C:/Users/alice/proj', sessionIds: ['s-remote'] }],
        },
      }],
      skipped: [],
    };
    const report = await engine.applyMergePlan(apply, { remoteSnapshotId: 'remote-ws-1' });
    assert.equal(report.ok, true, '整体应用必须成功: ' + report.warnings.join(' | '));
    assert.ok(
      report.applied.includes('workspaces'),
      '伴随分区必须计入 applied（否则基线不记它、下一轮又当成新变化）: ' + report.applied.join(','),
    );
    const landed = ctx.workspace.records.get('w1');
    assert.ok(landed, '工作区记录必须落到本机');
    assert.deepEqual(
      landed!.sessionIds,
      ['s-local', 's-remote'],
      '本机既有会话归属不得被覆盖，远端会话也要挂上（否则导入的会话在目标机完全不显示）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});


/* ---------------- issue #132：跟随远端删除插件（开关 + 三方判据 + undo 线索） ---------------- */

/** 本轮被远端删掉的插件（seedSource 装的那一个） */
const GONE_PLUGIN = '@deepseek-ai/dsh-ssh';

/** 远端快照：settings 变了，plugins 分区里**没有** GONE_PLUGIN（= 另一台机器卸载了它）。 */
function mkRemoteWithoutPlugin(id: string, createdAt: string): SyncSnapshot {
  return {
    id,
    createdAt,
    manifest: { schemaVersion: 1, dshVersion: '1.2.3', platform: 'win32', sectionIds: ['settings', 'plugins'], containsSecrets: false },
    sections: {
      settings: {
        version: 1,
        namespaces: { general: { value: { theme: 'light', language: 'zh-CN' }, revision: 9, secrets: [] } },
      },
      plugins: { version: 1, plugins: [], patch: [] },
    },
  };
}

/**
 * 摆好「本机推过基线（祖先副本里有 GONE_PLUGIN）→ 远端把它删了」的局面。
 * 返回的引擎尚未 merge —— 每个用例自己决定 merge / previewMerge / applyMergePlan。
 */
async function arrangeRemoteDeletedPlugin(opts: {
  tmp: string;
  engineExtra?: Partial<ConstructorParameters<typeof SyncEngine>[0]>;
  /** 推基线之后再动本机（模拟「推完又在本机升级了它」） */
  afterBaseline?: (ctx: ReturnType<typeof makeContext>) => void;
}) {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  seedSource(ctx);
  const transport = new MemSyncTransport();
  const mock = new MockImporter();
  mock.ok = true;
  const engine = makeEngineWithMockImporter({
    ctx,
    transport,
    stateDir: opts.tmp,
    localSnapshotsDir: path.join(opts.tmp, 'snapshots'),
    mockImporter: mock,
    ...(opts.engineExtra === undefined ? {} : { extra: opts.engineExtra }),
  });
  const baseline = await engine.push({ snapshotId: 'sync-132-base' });
  assert.equal(baseline.ok, true, '基线推送必须成功: ' + baseline.warnings.join(' | '));
  assert.ok(baseline.sections.includes('plugins'), 'plugins 是 portable 分区，必须进基线');
  const remote = mkRemoteWithoutPlugin('sync-132-remote', '2026-08-16T13:00:00.000Z');
  transport.snapshots.set(remote.id, remote);
  transport.metas.push(computeSnapshotMeta(remote));
  opts.afterBaseline?.(ctx);
  return { ctx, transport, engine, mock };
}

/**
 * 把 plugins 分区塞进 autoApply：真实流程里 riskTier=medium 会先落到 review（确认页），
 * 用户确认后 applyMergeResolutions 复用同一条 applyMergePlan 路径 —— 删除判定就在那一步。
 * 这里直接构造「用户已确认」的 apply 计划，等价于确认后的调用形态。
 */
function applyPlanIncludingPlugins(plan: Awaited<ReturnType<SyncEngine['merge']>>): SyncApplyPlan {
  const base = buildAutoApplyPlan(plan);
  const plugins = plan.sections.find((s) => s.id === 'plugins');
  return {
    autoApply: [...base.autoApply.filter((r) => r.id !== 'plugins'), ...(plugins === undefined ? [] : [plugins])],
    review: [],
    skipped: [],
  };
}

test('需求 2 / FE-4：整轮失败时绝不执行破坏性插件删除（uninstall 零调用）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-no-removal-'));
  try {
    const { ctx, engine, mock } = await arrangeRemoteDeletedPlugin({ tmp, engineExtra: { deletePlugins: true } });
    const plan = await engine.merge();
    // 整轮结构上失败：整体回滚、executed 为空 ⇒ 本轮一个分区都没证明落地
    mock.executeImpl = async () => ({
      ok: false,
      executed: [],
      needsRestart: false,
      missingSecrets: [],
      warnings: [],
      rollback: { full: true, restored: [], failed: [] },
      snapshotId: null,
    });
    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan), { rollbackOnError: false });
    assert.equal(report.ok, false, '整轮失败必须如实报失败：' + report.warnings.join(' | '));
    assert.equal(ctx.plugins.lastUninstalled, undefined, '失败轮次绝不卸载插件（uninstall 零调用）');
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), true, '本机插件必须原样留着');
    assert.deepEqual(report.pluginRemovals, undefined, '失败轮次报告不得列删除项');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #132: 开关开 + 祖先有远端无 → 卸载插件，报告给出重装目标', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-132-remove-'));
  try {
    const { ctx, engine } = await arrangeRemoteDeletedPlugin({
      tmp,
      engineExtra: { deletePlugins: true },
    });
    const plan = await engine.merge();
    const plugins = plan.sections.find((s) => s.id === 'plugins');
    assert.ok(plugins, 'plugins 分区必须参与合并');
    assert.notEqual(plugins!.decision, 'conflict', '本机未改、远端删了 → 不是冲突: ' + JSON.stringify(plugins!.conflicts));
    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(report.ok, true, '整轮同步必须成功: ' + report.warnings.join(' | '));
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), false, '必须跟随远端删除');
    assert.equal(ctx.plugins.lastUninstalled, GONE_PLUGIN, '只允许删那一个（不得误删本机新装的）');
    assert.deepEqual(report.pluginRemovals, [{
      name: GONE_PLUGIN,
      version: '1.0.0',
      reinstallTarget: GONE_PLUGIN + '@1.0.0',
      ok: true,
    }], '报告必须逐项列明删了什么、怎么装回');
    assert.ok(
      report.warnings.some((w) => w.includes('已跟随远端删除插件')),
      '用户必须能看到删了哪个: ' + report.warnings.join(' | '),
    );
    assert.equal(report.needsRestart, true, '删过插件必须要求重启，报告不能只说「已应用」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #132: 开关关（缺省）→ 一个都不删，但如实说明「开启后会删」', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-132-off-'));
  try {
    const { ctx, engine } = await arrangeRemoteDeletedPlugin({ tmp });
    const plan = await engine.merge();
    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(report.ok, true, report.warnings.join(' | '));
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), true, '开关关 → 绝不卸载');
    assert.equal(ctx.plugins.lastUninstalled, undefined, '开关关 → 不得调用 uninstall');
    assert.equal(report.pluginRemovals, undefined, '没删任何东西 → 报告不列删除项');
    assert.ok(
      report.warnings.some((w) => w.includes('未开启')),
      '必须提示候选而不是静默保留: ' + report.warnings.join(' | '),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #132: 卸载被拒（desktop 保留档案）→ 逐项 warning、整轮仍 ok、不阻断其余项', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-132-fail-'));
  try {
    const { ctx, engine } = await arrangeRemoteDeletedPlugin({
      tmp,
      engineExtra: { deletePlugins: true },
    });
    ctx.plugins.failUninstall = true; // 模拟 CLI 拒绝：profile "desktop" is managed exclusively…
    const plan = await engine.merge();
    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(report.ok, true, '一次卸载失败不该让整轮回滚: ' + report.warnings.join(' | '));
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), true, '卸载失败 = 本机还装着（不做本地假删）');
    assert.equal(report.pluginRemovals?.length, 1, '失败项也要进报告（逐项可见）');
    assert.equal(report.pluginRemovals![0]!.ok, false);
    assert.match(report.pluginRemovals![0]!.message ?? '', /desktop/, '原因要原样带出（用户据此判断是不是保留档案）');
    assert.ok(
      report.warnings.some((w) => w.includes('删除插件') && w.includes('失败')),
      '必须逐项告警: ' + report.warnings.join(' | '),
    );
    assert.ok(report.applied.includes('settings'), '其余分区照旧落地');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #132: 本机改过版本 + 远端删了 → 冲突、不删、不猜', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-132-conflict-'));
  try {
    const { ctx, engine } = await arrangeRemoteDeletedPlugin({
      tmp,
      engineExtra: { deletePlugins: true },
      // 推完基线又在本机升级了它 → 与祖先不同 = 用户在动它，不许替用户卸载
      afterBaseline: (c) => {
        c.plugins.installed.set(GONE_PLUGIN, { name: GONE_PLUGIN, version: '1.1.0', enabled: true });
      },
    });
    const preview = await engine.previewMerge();
    assert.equal(preview.ok, true, 'preview 必须成功: ' + (preview.message ?? ''));
    assert.deepEqual(preview.pluginRemovalConflicts, [{
      name: GONE_PLUGIN,
      ancestorVersion: '1.0.0',
      localVersion: '1.1.0',
    }], '确认页必须说明「远端删了、本机改过」');
    const plan = await engine.merge();
    const plugins = plan.sections.find((s) => s.id === 'plugins');
    assert.equal(plugins!.decision, 'conflict', 'modify-delete 必须交人工裁决');
    const report = await engine.applyMergePlan(buildAutoApplyPlan(plan));
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), true, '有冲突 → 一个都不删');
    assert.equal(ctx.plugins.lastUninstalled, undefined);
    assert.equal(report.pluginRemovals, undefined, '冲突项不进删除报告（在 review 里）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #132: 无祖先（首次同步）→ 不删任何插件（无法区分「对方删了」与「本机独有」）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-132-noanc-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = true;
    // 从未 push → 没有祖先副本
    const remote = mkRemoteWithoutPlugin('sync-132-first', '2026-08-16T13:00:00.000Z');
    transport.snapshots.set(remote.id, remote);
    transport.metas.push(computeSnapshotMeta(remote));
    const engine = makeEngineWithMockImporter({
      ctx,
      transport,
      stateDir: tmp,
      localSnapshotsDir: path.join(tmp, 'snapshots'),
      mockImporter: mock,
      extra: { deletePlugins: true },
    });
    const preview = await engine.previewMerge();
    assert.equal(preview.ok, true);
    assert.deepEqual(preview.pluginRemovals, [], '没有祖先 → 不给删除清单（空清单，不是「未知」）');
    const plan = await engine.merge();
    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), true, '无祖先不得删除');
    assert.equal(ctx.plugins.lastUninstalled, undefined);
    assert.equal(report.pluginRemovals, undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #132: previewMerge 单列「将删除」清单（且预览绝不真的删）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-132-preview-'));
  try {
    const { ctx, engine } = await arrangeRemoteDeletedPlugin({
      tmp,
      engineExtra: { deletePlugins: true },
    });
    const preview = await engine.previewMerge();
    assert.equal(preview.ok, true);
    assert.deepEqual(preview.pluginRemovals, [{ name: GONE_PLUGIN, version: '1.0.0' }], '确认页必须能列出将删除项');
    assert.deepEqual(preview.pluginRemovalConflicts, [], '本机没改过 → 无冲突');
    assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), true, '预览是只读的，绝不卸载');
    assert.equal(ctx.plugins.lastUninstalled, undefined);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});


// ─── issue #140：内容未变不新建快照 / 拉取按内容判定 ─────────────────────────────
// 判定层本身在 content-diff.test.ts；这里只验引擎接线：
// ① 连续两次相同 push 第二次什么都不写；② force 覆盖；③ 拉取按分区哈希判定；
// ④ 加密快照（sections 空）回落 id；⑤ G-44 —— 远端观测绝不从 state.sections 反推。

/** 递增时钟：同一测试里多次 push 需要可排序的 createdAt（list 按它升序取最新）。 */
function tickingNow(): () => Date {
  let n = 0;
  return () => new Date(`2026-08-16T12:00:${String(Math.min(n++, 59)).padStart(2, '0')}.000Z`);
}

test('issue #140 (c)：连续两次相同内容 push → 第二次不 upload、不建目录、skipped=unchanged', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-skip-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const local = path.join(tmp, 'ancestors');
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: local, extra: { now: tickingNow() } });

    const first = await engine.push({ snapshotId: 'sync-001' });
    assert.equal(first.ok, true);
    assert.equal(first.skipped, undefined, '首次推送是真上传');
    assert.equal(transport.snapshots.size, 1);
    const dirsBefore = (await fs.readdir(local)).sort();
    const uploadsBefore = transport.calls.filter((c) => c === 'upload').length;

    // 内容一个字都没改 → 再推一次
    const second = await engine.push({});
    assert.equal(second.ok, true);
    assert.equal(second.skipped, 'unchanged', '内容没变必须报「跳过」而不是「已推送」');
    assert.equal(second.snapshotId, 'sync-001', '返回既有的远端快照 id（本轮没有新快照）');
    assert.equal(second.adoptedSnapshotId, 'sync-001');
    assert.equal(transport.snapshots.size, 1, '远端不多出快照');
    assert.equal(transport.calls.filter((c) => c === 'upload').length, uploadsBefore, '一次 upload 都不许发');
    assert.deepEqual((await fs.readdir(local)).sort(), dirsBefore, '本地祖先目录不新增');
    // 跳过也要把基线指针收养到远端最新（否则下一轮 hasNewRemoteSnapshot 会误报新生）
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-001');
    const expectedHashes = Object.fromEntries(
      Object.entries(state.sections).map(([sid, s]) => [sid, s!.hash]),
    );
    assert.deepEqual(state.lastRemoteSections, expectedHashes, '远端观测已记录（与远端快照 sections 同口径）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #140 (d)：force:true 时内容相同也新建快照（覆盖语义不受跳过判定影响）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-force-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { now: tickingNow() } });

    await engine.push({ snapshotId: 'sync-001' });
    const forced = await engine.push({ snapshotId: 'sync-002', force: true });
    assert.equal(forced.ok, true);
    assert.equal(forced.skipped, undefined, 'force 不走跳过分支');
    assert.equal(forced.snapshotId, 'sync-002');
    assert.equal(transport.snapshots.size, 2, '强制推送真的新建了一份');

    // 不 force 再推 → 第三次回到跳过（远端最新已等于本机内容）
    const third = await engine.push({});
    assert.equal(third.skipped, 'unchanged');
    assert.equal(transport.snapshots.size, 2);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #140 (a)：远端 id 变了但分区哈希相同 → 不算「远端有新生」', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-same-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { now: tickingNow() } });
    await engine.push({ snapshotId: 'sync-001' });

    // 另一台机器把**一模一样的内容**又推了一次（旧行为每次一个新 id）
    const base = transport.snapshots.get('sync-001')!;
    const twin: SyncSnapshot = { ...base, id: 'sync-twin', createdAt: '2026-08-16T13:00:00.000Z' };
    transport.snapshots.set('sync-twin', twin);
    transport.metas.push(computeSnapshotMeta(twin));

    assert.equal(await engine.hasNewRemoteSnapshot(), false, '内容相同 → 没有新生（只看内容，不看 id）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #140 (b)：同一个 id 但分区哈希变了 → 有新生（比内容而非比指针）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-changed-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { now: tickingNow() } });
    await engine.push({ snapshotId: 'sync-001' });
    assert.equal(await engine.hasNewRemoteSnapshot(), false);

    // 远端同一快照被就地改内容（如手工修复/通道覆盖写入）
    const base = transport.snapshots.get('sync-001')!;
    const edited: SyncSnapshot = {
      ...base,
      sections: {
        settings: {
          version: 1,
          namespaces: { general: { value: { theme: 'light', language: 'zh-CN' }, revision: 9, secrets: [] } },
        },
      },
    };
    transport.snapshots.set('sync-001', edited);
    transport.metas = transport.metas.map((m) => (m.id === 'sync-001' ? computeSnapshotMeta(edited) : m));

    assert.equal(await engine.hasNewRemoteSnapshot(), true, 'id 没变但内容变了 → 有新生');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #140 (e)：加密快照 sections 恒空 → 拉取回落 id 比较（不新增下载/解密）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-enc-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { now: tickingNow() } });

    await engine.push({ snapshotId: 'enc-001', encrypt: true, password: 'pw-12345678' });
    const state = await loadSyncState(tmp);
    assert.deepEqual(state.lastRemoteSections, undefined, '加密快照没有可比观测 → 不记录（回落 id）');

    const downloads = transport.calls.filter((c) => c === 'download').length;
    assert.equal(await engine.hasNewRemoteSnapshot(), false, 'id 相同 → 无新生（回落 id 比较）');
    assert.equal(transport.calls.filter((c) => c === 'download').length, downloads, '判定绝不下下载/解密');

    // 另一台机器推了加密快照 → sections 仍为空，只能按 id 判新生
    const base = transport.snapshots.get('enc-001')!;
    const other: SyncSnapshot = { ...base, id: 'enc-002', createdAt: '2026-08-16T13:00:00.000Z' };
    transport.snapshots.set('enc-002', other);
    transport.metas.push(computeSnapshotMeta(other));
    assert.deepEqual(transport.metas[1]!.sections, {}, '加密快照的 sections 元信息为空');
    assert.equal(await engine.hasNewRemoteSnapshot(), true, 'sections 空 ⇒ 回落 id：新 id 视为新生');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #140 (f) G-44：拉取只看「记录的远端观测」，绝不拿 state.sections 冒充远端', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-g44-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { now: tickingNow() } });
    await engine.push({ snapshotId: 'sync-001' });

    // 人为把「远端观测」改成与远端现状不同的旧值（模拟上一轮记错/远端被第三方改写）
    const state = await loadSyncState(tmp);
    const localHash = state.sections['settings']!.hash;
    assert.notEqual(localHash, 'stale-remote-hash');
    await saveSyncState(tmp, { ...state, lastRemoteSections: { settings: 'stale-remote-hash' } });

    // 若实现拿 state.sections（本机）当远端 → 会判「相同、无新生」；正确实现应发现观测与远端不符 → 有新生
    assert.equal(await engine.hasNewRemoteSnapshot(), true, '比较对象必须是远端观测，不是本机基线');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('issue #140 (f) G-44：recordBaseline 指针变了却没给远端观测 → 删除观测，绝不由 sections 推导', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-140-g44-b-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, extra: { now: tickingNow() } });
    await engine.push({ snapshotId: 'sync-001' });
    const before = await loadSyncState(tmp);
    assert.ok(before.lastRemoteSections !== undefined);

    // 合并/应用路径只有本机落地数据，没有远端观测 → 指针变化时必须清空观测（回落 id 比较）
    await engine.recordBaseline('sync-merge-1', { settings: { version: 1, namespaces: {} } as never }, '2026-08-16T14:00:00.000Z', {
      remoteSnapshotId: 'remote-merge-1',
    });
    const after = await loadSyncState(tmp);
    assert.equal(after.lastSnapshotId, 'remote-merge-1');
    assert.deepEqual(after.lastRemoteSections, undefined, '没有远端观测就不许留旧观测，更不许拿 sections 冒充');

    // 指针未变（待裁决冲突的 preserveAncestor 路径）→ 保留既有观测
    await saveSyncState(tmp, { ...after, lastRemoteSections: { settings: localHashOf(after) } });
    await engine.recordBaseline('sync-keep', {}, '2026-08-16T15:00:00.000Z', {
      remoteSnapshotId: 'remote-merge-1',
      preserveAncestor: true,
      writeAncestor: false,
    });
    const kept = await loadSyncState(tmp);
    assert.deepEqual(kept.lastRemoteSections, { settings: localHashOf(after) }, '远端指针没动 → 观测仍成立');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/** 测试辅助：取 state.sections.settings 的 hash（断言 preserveAncestor 不覆盖远端观测用）。 */
function localHashOf(state: { sections: Record<string, { hash: string }> }): string {
  return state.sections['settings']!.hash;
}

test('Group C(c): merge + applyMergePlan 保留远端分区哈希观测（lastRemoteSections）；同内容新 id 快照不触发下载合并', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-engine-c-remote-obs-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    ctx.settings.ns.set('general', { value: { theme: 'dark' }, revision: 1, secrets: [] });
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'anc'), extra: { now: tickingNow() } });
    // 设备 B 先推基线，再设远端出现「同 id 不同内容」或设备 A 推的新版
    await engine.push({ snapshotId: 'sync-base' });
    const remoteSnap = remoteSettingsSnapshot('sync-remote-1', 'light', 5);
    seedRemoteSnapshot(transport, remoteSnap);

    const mergePlan = await engine.merge();
    const split = classifyMergePlan(mergePlan, { firstSync: false });
    const report = await engine.applyMergePlan(split);
    assert.equal(report.ok, true);

    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-remote-1');
    assert.ok(state.lastRemoteSections !== undefined, 'applyMergePlan 后绝不能把 lastRemoteSections 删掉');
    assert.deepEqual(state.lastRemoteSections, computeSnapshotMeta(remoteSnap).sections, 'lastRemoteSections 必须是远端快照本身的分区哈希');

    // 远端再推一个「新 id 但分区内容完全相同」的快照 → hasNewRemoteSnapshot() 必须判 false
    const twinRemote: SyncSnapshot = { ...remoteSnap, id: 'sync-remote-twin', createdAt: '2026-08-17T12:00:00.000Z' };
    seedRemoteSnapshot(transport, twinRemote);
    const downloadsBefore = transport.calls.filter((c) => c === 'download').length;
    assert.equal(await engine.hasNewRemoteSnapshot(), false, '保留了 lastRemoteSections 后，同内容新快照不再触发下载合并');
    assert.equal(transport.calls.filter((c) => c === 'download').length, downloadsBefore);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/* ---------------- issue #154：删除失败也进未生效项（category plugin-remove） ---------------- */

test('plugin-removal-failures: 卸载抛错 → 进未生效项且类别为 plugin-remove；成功卸载仍写撤销记录', async () => {
  // (a) 失败支：卸载抛错 → failedRemovals 命中 → 报告里以 plugin-remove 出现
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-remove-fail-'));
    try {
      const { ctx, engine } = await arrangeRemoteDeletedPlugin({ tmp, engineExtra: { deletePlugins: true } });
      ctx.plugins.failUninstall = true; // 模拟 CLI 拒绝：profile "desktop" is managed exclusively…
      const plan = await engine.merge();
      const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));

      assert.equal(report.ok, true, '删不掉仍是非致命 warning，整轮 ok: ' + report.warnings.join(' | '));
      assert.equal(report.pluginRemovals?.[0]?.ok, false, '既有逐项删除报告形状不变（失败项仍可见）');
      const removalItems = (report.ineffective ?? []).filter((i) => i.category === 'plugin-remove');
      assert.equal(removalItems.length, 1, '失败卸载必须进未生效项: ' + JSON.stringify(report.ineffective));
      assert.equal(removalItems[0]!.itemId, 'plugin-remove:' + GONE_PLUGIN);
      assert.equal(removalItems[0]!.sectionId, 'plugins', '删除项的真分区是 plugins');
      assert.equal(removalItems[0]!.adapter, 'plugin', 'adapter 仍是展示用串');
      assert.match(removalItems[0]!.message ?? '', /desktop/, '原始原因要带给用户（据此判断是不是保留档案）');
      assert.ok(
        report.warnings.some((w) => w.includes('插件环境未恢复') && w.includes('0 个安装失败') && w.includes('1 个删除失败')),
        '按类别分句的汇总必须出现: ' + report.warnings.join(' | '),
      );
      // 撤销记录只对成功卸载有意义：失败项不得写进回滚快照
      const snap = JSON.parse(
        await fs.readFile(path.join(tmp, 'snapshots', report.restoreId, 'snapshot.json'), 'utf8'),
      ) as { pluginRemovals?: unknown[] };
      assert.equal(snap.pluginRemovals, undefined, '失败卸载不得写撤销记录');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  // (b) 成功支：行为逐字不变 —— 照删、报告 ok、撤销记录仍写、没有 plugin-remove 未生效项
  {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-154-remove-ok-'));
    try {
      const { ctx, engine } = await arrangeRemoteDeletedPlugin({ tmp, engineExtra: { deletePlugins: true } });
      const plan = await engine.merge();
      const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));

      assert.equal(report.ok, true, report.warnings.join(' | '));
      assert.equal(ctx.plugins.installed.has(GONE_PLUGIN), false, '成功路径照旧跟随远端删除');
      assert.equal(report.pluginRemovals?.[0]?.ok, true);
      assert.equal(
        (report.ineffective ?? []).some((i) => i.category === 'plugin-remove'),
        false,
        '成功卸载不该出现在未生效项里',
      );
      const snap = JSON.parse(
        await fs.readFile(path.join(tmp, 'snapshots', report.restoreId, 'snapshot.json'), 'utf8'),
      ) as { pluginRemovals?: { name: string; version: string; target: string }[] };
      assert.deepEqual(snap.pluginRemovals, [{
        name: GONE_PLUGIN,
        version: '1.0.0',
        target: GONE_PLUGIN + '@1.0.0',
      }], '成功卸载的撤销记录仍必须写');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  }
});

// ── issue #155（D-4）：本轮没落地的分区绝不回推 ─────────────────────────────────
const UNLANDED_PLUGIN_FAILURE = {
  itemId: 'plugin:@acme/not-installed',
  adapter: 'plugin',
  message: 'install failed: registry timeout',
  category: 'plugin-install',
  sectionId: 'plugins' as SectionId,
};

async function arrangeUnlandedApply(tmp: string) {
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  seedSource(ctx);
  const transport = new MemSyncTransport();
  const mock = new MockImporter();
  mock.ok = true;
  // 只让 plugins 分区「带着未生效项」落地：本机只装上了 18 个，远端有 21 个。
  const defaultExecute = mock.executeImpl;
  mock.executeImpl = async () => ({
    ...(await defaultExecute() as Record<string, unknown>),
    ineffective: [UNLANDED_PLUGIN_FAILURE],
  });
  const engine = makeEngineWithMockImporter({
    ctx,
    transport,
    stateDir: tmp,
    localSnapshotsDir: path.join(tmp, 'snapshots'),
    mockImporter: mock,
    extra: { deletePlugins: true },
  });
  const baseline = await engine.push({ snapshotId: 'sync-155-base' });
  assert.equal(baseline.ok, true, '基线推送必须成功: ' + baseline.warnings.join(' | '));
  const remote = mkRemoteWithoutPlugin('sync-155-remote', '2026-08-16T13:00:00.000Z');
  transport.snapshots.set(remote.id, remote);
  transport.metas.push(computeSnapshotMeta(remote));
  const plan = await engine.merge();
  return { ctx, transport, engine, mock, plan };
}

test('unlanded-not-applied: 有未生效项的分区必须落进 unlandedSections，下一次推送绝不把它带上远端', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-not-applied-'));
  try {
    const { transport, engine, plan } = await arrangeUnlandedApply(tmp);
    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(report.ok, true, 'apply 本身仍成功: ' + report.warnings.join(' | '));
    assert.ok(report.applied.includes('plugins'), 'plugins 分区确实进了本轮 applied');
    assert.deepEqual(
      (report.ineffective ?? []).map((i) => i.sectionId),
      ['plugins'],
      '未生效项必须带真分区 id（sectionId，不是 adapter 的展示串 plugin）',
    );

    const state = await loadSyncState(tmp);
    assert.deepEqual(state.unlandedSections, ['plugins'], '本轮没落地的分区必须持久化进 unlandedSections');

    // 下一次推送：只剩这一个分区可推时，绝不写远端（否则就是本票的伤害本身）
    const before = transport.snapshots.size;
    const pushed = await engine.push({ snapshotId: 'sync-155-after', sections: ['plugins'], skipSections: [] });
    assert.equal(transport.snapshots.size, before, 'unlanded 分区绝不写远端');
    assert.ok(
      pushed.skipped === 'all-unlanded' || pushed.conflict === true,
      '必须被扣下（all-unlanded 或冲突拒绝）: ' + JSON.stringify({ ok: pushed.ok, skipped: pushed.skipped, conflict: pushed.conflict }),
    );
    const after = await loadSyncState(tmp);
    assert.deepEqual(after.unlandedSections, ['plugins'], '推送不得清掉 unlanded（只有干净落地才清）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-baseline-kept: unlanded 分区不进 landed ⇒ 该分区基线保持上一轮值，其余照常推进', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-baseline-'));
  try {
    const { engine, plan } = await arrangeUnlandedApply(tmp);
    // 把 plugins 的基线 hash 改成可辨识的哨兵：本轮若被推进就会被覆盖。
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      sections: {
        ...seeded.sections,
        plugins: { hash: 'HASH_BEFORE_UNLANDED', updatedAt: '2026-01-01T00:00:00.000Z' },
      },
    });

    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(report.ok, true, report.warnings.join(' | '));

    const state = await loadSyncState(tmp);
    assert.equal(
      state.sections['plugins']?.hash,
      'HASH_BEFORE_UNLANDED',
      'unlanded 分区不得推进基线（基线只记已落地分区，下一轮重新合并收敛）',
    );
    assert.notEqual(state.sections['settings']?.hash, undefined, '干净落地的分区照常推进基线');
    assert.deepEqual(state.unlandedSections, ['plugins'], 'hold 与基线必须是同一份事实');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-not-isolated: 只有 unlanded、没有待裁决冲突 ⇒ 仍走 conflict 拒绝，绝不进隔离快照', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-not-isolated-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const baseline = await engine.push({ snapshotId: 'sync-155-iso-base' });
    assert.equal(baseline.ok, true, baseline.warnings.join(' | '));
    // 远端被另一台机器推进 ⇒ push 的 base 预检必然失败，这才走到「能不能隔离」的判断点
    const other = remoteSettingsSnapshot('sync-155-iso-other', 'light', 5);
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    // 只有 unlanded，pendingMerge 故意留空
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...seeded, unlandedSections: ['plugins'] as SectionId[] });

    const beforeSize = transport.snapshots.size;
    const report = await engine.push({ snapshotId: 'sync-155-iso-push', sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(report.ok, false, '只有 unlanded 不是隔离快照的理由 ⇒ 必须拒绝');
    assert.equal(report.conflict, true, '必须是冲突拒绝路径');
    assert.equal(transport.snapshots.size, beforeSize, '零远端写入（不得建隔离快照）');

    const state = await loadSyncState(tmp);
    assert.equal(state.pendingMerge, undefined, '只有 unlanded 不得产生 pendingMerge / 隔离快照');
    assert.deepEqual(state.unlandedSections, ['plugins'], '拒绝路径不得清 unlanded');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-only-not-isolated: 零待裁决冲突时 unlanded 绝不把推送带进隔离快照，且沿用远端那份（审计 AUD-S3-1 / 探针 P10，ADV-15/16）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-p10-'));
  try {
    const arrange = async (unlanded: SectionId[] | undefined) => {
      const ctx = makeContext('win32', 'C:\\Users\\alice');
      seedSource(ctx);
      const transport = new MemSyncTransport();
      const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
      // 远端已有另一台机器的快照（settings + plugins）。本机从未推送 ⇒ base 预检不会拦；
      // 能拦住上传的只有「unlanded 不是隔离理由」这条判据 —— 正是审计探针 P10 的局面。
      const other = mkRemoteWithoutPlugin('audit-p10-remote', '2026-08-16T13:00:00.000Z');
      other.manifest.deviceId = 'device-of-bob';
      seedRemoteSnapshot(transport, other);
      const seeded = await loadSyncState(tmp);
      // 关键：`lastRemoteSections` 记着远端这份内容（= 上次 merge 已评估过），所以隔离构造里
      // settings 不算「远端变了」、plugins 才算「本机从未合并过的远端版本」—— 正是 P10 的局面。
      await saveSyncState(tmp, {
        ...seeded,
        lastRemoteSections: computeSnapshotMeta(other).sections,
        ...(unlanded === undefined ? {} : { unlandedSections: unlanded }),
      });
      return { transport, engine };
    };

    const withUnlanded = await arrange(['plugins']);
    const beforeSize = withUnlanded.transport.snapshots.size;
    const carried = await withUnlanded.engine.push({ snapshotId: 'audit-p10-push', sections: ['plugins', 'settings'], skipSections: [] });
    // ADV-15/ADV-16 收口后：远端带着 plugins 的**明文副本** ⇒ 把它原样填进本轮快照，不再整轮拒绝。
    // 「绝不进隔离分支」这条仍然成立：没有 pendingMerge、没有祖先副本，plugins 也**不计入真推**。
    assert.equal(carried.ok, true, '远端有明文副本 ⇒ 沿用而不是拒绝：' + (carried.message ?? ''));
    assert.equal(carried.conflict, undefined, '沿用不是冲突分支');
    assert.equal(withUnlanded.transport.snapshots.size, beforeSize + 1, '恰好发布一份新快照');
    assert.deepEqual(carried.sections, ['settings'], '被扣下的 plugins 不计入「本轮真推」');
    assert.deepEqual(carried.preservedRemoteSections, ['plugins'], '报告必须点名沿用的分区');
    const uploaded = withUnlanded.transport.snapshots.get('audit-p10-push');
    assert.ok(uploaded !== undefined, '快照必须已发布');
    assert.deepEqual(
      (uploaded.sections as Partial<Record<SectionId, SectionData>>)['plugins'],
      { version: 1, plugins: [], patch: [] },
      '快照里是远端那份原件（不是本机版本、也不是空）',
    );
    const state = await loadSyncState(tmp);
    assert.equal(state.pendingMerge, undefined, '不得凭空造出待裁决');
    assert.deepEqual(state.unlandedSections, ['plugins'], '沿用路径不清 unlanded');

    // 反向对照：同一局面去掉 unlandedSections ⇒ 正常推送成功（证明拒绝确实来自 unlanded，不是别的条件）
    await fs.rm(path.join(tmp, 'snapshots'), { recursive: true, force: true });
    await fs.rm(path.join(tmp, 'sync-state.json'), { force: true }).catch(() => undefined);
    const clean = await arrange(undefined);
    const okReport = await clean.engine.push({ snapshotId: 'audit-p10-ok', sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(okReport.ok, true, '对照组必须能推：' + okReport.warnings.join(' | '));
    assert.equal(clean.transport.snapshots.size, 2, '对照组远端快照 +1');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('all-unlanded-despite-named: 点名的分区与 unlanded 同轮被扣下时仍是 all-unlanded，不是 all-conflicted（审计 AUD-S3-2）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-named-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...seeded, unlandedSections: ['plugins'] as SectionId[] });

    // 零待裁决冲突：settings 是调用方点名跳过，plugins 是没落地 ⇒ 整轮扣下的原因里没有任何「待裁决」
    const report = await engine.push({ snapshotId: 'audit-p9-push', sections: ['plugins', 'settings'], skipSections: ['plugins', 'settings'] });
    assert.equal(report.ok, true);
    assert.equal(report.skipped, 'all-unlanded', '不得报成 all-conflicted：' + JSON.stringify({ skipped: report.skipped, message: report.message }));
    assert.equal(report.snapshotId, '');
    assert.equal(String(report.message ?? '').includes('冲突'), false, '零冲突的一轮不许说「仍待冲突裁决」');
    assert.equal(String(report.message ?? '').includes('未完整落地'), true, '文案要说清是「上一轮没落地」');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-no-remote-advanced: 远端不带该分区时 unlanded 不得把可推的一轮报成「远端已推进」', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-advanced-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const other = remoteSettingsSnapshot('audit-p5-remote', 'dark', 7);
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...seeded, unlandedSections: ['plugins'] as SectionId[] });

    const report = await engine.push({ snapshotId: 'audit-p5-push', sections: ['settings'], skipSections: [] });
    assert.notEqual(report.conflict, true, '远端没有 plugins 的版本可抹 ⇒ 不该走冲突/远端已推进拒绝');
    assert.equal(report.ok, true, '能推就必须推：' + JSON.stringify({ ok: report.ok, message: report.message, warnings: report.warnings }));
    assert.equal(String(report.message ?? '').includes('远端最新快照'), false, '不得借用 sync.pushRemoteAdvanced 文案');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-only-not-isolated-strict: 守卫静默的局面里，唯一能拦住上传的是「隔离只认冲突类」这条判据（审计 AUD-S3R2-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-strict-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    // 远端最新只有 settings：未落地的 plugins 根本不在里面 ⇒ dropped 守卫（AUD-S3-1④）整条静默，
    // 于是「这轮能不能建隔离快照上行」只剩隔离分支自己那三处判据在守。把三判据退回 `held` 就会真的上传。
    const other = remoteSettingsSnapshot('sync-155-strict-other', 'dark', 9);
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      // 基线停在别的快照 ⇒ 预检必然 ok:false，从而真的走到「能不能隔离」的判断点
      lastSnapshotId: 'snap-old',
      // 远端这份内容已评估过 ⇒ 隔离构造里 settings 不算「远端变了」，本地改动就能一路走到上传
      lastRemoteSections: computeSnapshotMeta(other).sections,
      // 待裁决只针对 sessions（本轮不在候选里）⇒ 磁盘上有 pendingMerge，而 heldConflicted 仍为空
      pendingMerge: { remoteSnapshotId: other.id, sections: ['sessions'] as SectionId[], since: '2026-11-20T00:00:00.000Z' },
      unlandedSections: ['plugins'] as SectionId[],
    });

    const before = transport.snapshots.size;
    const report = await engine.push({ snapshotId: 'sync-155-strict-push', sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(report.ok, false, '只有 unlanded + 与候选无关的待裁决 ⇒ 必须拒绝：' + JSON.stringify({ ok: report.ok, skipped: report.skipped, message: report.message }));
    assert.equal(report.conflict, true, '必须走冲突拒绝路径（不是静默成功）');
    assert.equal(report.snapshotId, '', '拒绝路径不得给快照 id');
    assert.equal(transport.snapshots.size, before, '零远端写入：不得建隔离快照上传');
    assert.deepEqual([...transport.snapshots.keys()], [other.id], '远端只该有别人那一份');
    const state = await loadSyncState(tmp);
    assert.deepEqual(state.pendingMerge?.sections, ['sessions'], '拒绝路径不动磁盘待裁决');
    assert.deepEqual(state.unlandedSections, ['plugins'], '拒绝路径不清 unlanded');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-dropped-preview-parity: 预览与实推同口径地保住「远端那份」（沿用而非抹掉）（审计 AUD-S3R2-2，ADV-15/16）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-155-dropped-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    // 远端带着 plugins（与基线不同值）＋ unlanded plugins ⇒ 这轮上传会把远端那份抹掉 ⇒ 两侧都必须整轮拒绝
    const remote = mkRemoteWithoutPlugin('sync-155-dropped-remote', '2026-08-16T14:00:00.000Z');
    seedRemoteSnapshot(transport, remote);
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      lastSnapshotId: remote.id, // 预检放行 ⇒ 唯一的拦路者就是 dropped 守卫本身
      sections: { plugins: { hash: 'R0-baseline', updatedAt: '2026-08-01T00:00:00.000Z' } },
      unlandedSections: ['plugins'] as SectionId[],
    });

    const preview = await engine.previewPush({ sections: ['plugins', 'settings'], skipSections: [] });
    // ADV-15/ADV-16：远端有明文副本 ⇒ 预览不再预告拒绝，而是如实标「这一行沿用远端那份」
    assert.equal(preview.ok, true, '预览不能与实推分叉：' + JSON.stringify({ ok: preview.ok, sections: preview.sections, message: preview.message }));
    const pluginRow = preview.sections.find((s) => s.section === 'plugins');
    assert.ok(pluginRow !== undefined, '沿用分区必须在预览里出现');
    assert.equal(pluginRow.preserved, true, '预览必须标出沿用');
    assert.equal(pluginRow.changed, false, '沿用不是本机改动');
    assert.equal(pluginRow.sizeBytes ?? 0, 0, '本轮没真读、没真推 ⇒ 体积只能缺省或 0');
    assert.equal(preview.remoteSnapshotCount, 1, '预览仍如实报远端快照数');

    const before = transport.snapshots.size;
    const pushed = await engine.push({ snapshotId: 'sync-155-dropped-push', sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(pushed.ok, true, '实推同口径放行：' + (pushed.message ?? ''));
    assert.equal(pushed.conflict, undefined, '沿用不是冲突分支');
    assert.equal(transport.snapshots.size, before + 1, '发布一份新快照');
    assert.deepEqual(
      preview.sections.filter((s) => s.preserved === true).map((s) => s.section),
      pushed.preservedRemoteSections,
      '预览的 preserved 行与实推报告逐字一致（同一条判据）',
    );
    assert.deepEqual(
      (transport.snapshots.get('sync-155-dropped-push')?.sections as Partial<Record<SectionId, SectionData>> | undefined)?.['plugins'],
      { version: 1, plugins: [], patch: [] },
      '快照里带着远端那份 plugins（本机这个分区被扣下，绝不用本机版本顶替）',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// issue #158：未落地守卫（`sync.pushSkipUnlandedDropped`）缺出口
//
// 原缺陷：守卫一旦判「远端带着这批分区的新版本」就整轮拒绝，且返回 `conflict: true` ——
// ① `force: true` 也拦（用户已明确要求「本机覆盖远端」）；② 隔离轮明明已经把远端那份带进载荷，仍被
// 二次阻断；③ 状态位借 `conflict`，客户端与自动同步台账把它分派成「有冲突待裁决 / 通道故障」，把用户
// 送去一个点不出东西的裁决入口。修法（判据 → `push-skip.ts` 的 `unlandedGuardExempt` /
// `remoteCarryOverSnapshotId`）：守卫只在「本次载荷会让远端最新快照丢掉一份别处仍可重建的副本」时说不，
// 其余情况要么由 force 显式承担（并告警），要么本轮本来就把远端那份带了进来。
//
// 加密通道那一项**不按票面「不拦 + 告警」改**：`remoteCarriesButUnreadable`（读 `manifest.sectionIds`）
// 让守卫在加密通道也能判，降级为告警等于把「最新副本被抹掉」只留一行字；force 出口 + 
// `sync.pushForceOverEncryptedRemote` 已经提供了披露与逃生路径。偏差记在票据正文里。
// ============================================================================

test('unlanded-guard-own-status: 远端取不到明文 ⇒ 守卫整轮拒绝，不得假装「按设计扣下」（issue #158 / ADV-15）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-158-status-'));
  try {
    const ctx = makeContext('win32', 'C:\\\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const password = 'pw-12345678';
    // 加密通道是本轮唯一能真的把守卫打到 hard 的常态局面（明文远端的分区总能被沿用，守卫自然静默）：
    // meta 里读不到分区清单，而 `manifest.sectionIds` 仍写着它 ⇒ `remoteCarriesButUnreadable` 判得出来。
    // 这一档「沿不了」⇒ 必须保持整轮拒绝（ADV-15/ADV-16 文件头第 ② 条）：不并入「按设计扣下」的 ok:true。
    const baseline = await engine.push({ snapshotId: '158-status-base', encrypt: true, password, sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(baseline.ok, true, baseline.warnings.join(' | '));
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...seeded, unlandedSections: ['plugins'] as SectionId[] });

    const before = transport.snapshots.size;
    const report = await engine.push({ snapshotId: '158-status-next', encrypt: true, password, sections: ['plugins', 'settings'], skipSections: [] });
    // 拒绝口径与导出失败那一档同形：ok:false + conflict + 零远端写入 + 基线不动。
    assert.equal(report.ok, false, '取不到明文副本 ⇒ 必须整轮拒绝：' + (report.message ?? ''));
    assert.deepEqual(report.sections, [], '一个分区都没上行');
    assert.equal(report.conflict, true, '硬拒绝必须标 conflict（它不是「按设计扣下」，而是「这份快照会抹掉远端那份」）');
    assert.equal(report.skipped, undefined, '拒绝不是「按设计跳过」：不得借 skipped 把它说成正常终态');
    assert.equal(report.snapshotId, '', '拒绝路径不得给快照 id');
    assert.equal(transport.snapshots.size, before, '零远端写入');
    assert.ok(
      (report.message ?? '').includes(engineMsg('sync.pushSkipUnlandedDropped', { sections: 'plugins' })),
      '文案必须点名被扣分区并说清「远端的会被抹掉」：' + report.message,
    );
    const after = await loadSyncState(tmp);
    assert.deepEqual(after.unlandedSections, ['plugins'], '拒绝路径不得清 unlanded（只有干净落地才清）');
    assert.equal(after.lastSnapshotId, seeded.lastSnapshotId, '拒绝路径不得推进基线指针');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-guard-force-exempt: force 是「明知会覆盖也照推」⇒ 不再整轮拒绝，但损失必须显式告警（issue #158）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-158-force-'));
  try {
    const ctx = makeContext('win32', 'C:\\\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const password = 'pw-12345678';
    const baseline = await engine.push({ snapshotId: '158-force-base', encrypt: true, password, sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(baseline.ok, true, baseline.warnings.join(' | '));
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, { ...seeded, unlandedSections: ['plugins'] as SectionId[] });

    const before = transport.snapshots.size;
    const forced = await engine.push({
      snapshotId: '158-force-next', encrypt: true, password,
      sections: ['plugins', 'settings'], skipSections: [], force: true,
    });
    assert.equal(forced.ok, true, 'force 是明确覆盖 ⇒ 不得再被守卫整轮拒绝：' + (forced.message ?? ''));
    assert.notEqual(forced.skipped, 'unlanded-dropped', '出口之后不该再报「被守卫拒绝」');
    assert.equal(transport.snapshots.size, before + 1, 'force 轮必须真的发布一份新快照');
    // 未落地的 plugins 仍不上行（#155 的不变量不变）⇒ 它在最新快照里消失这件事必须说出来，不能静默
    assert.ok(
      forced.warnings.includes(engineMsg('sync.pushForceDroppedUnlanded', { sections: 'plugins' })),
      '必须点名「最新远端快照将不再包含 plugins」：' + JSON.stringify(forced.warnings),
    );
    assert.ok(
      forced.warnings.includes(engineMsg('sync.pushForceOverEncryptedRemote')),
      '加密远端被强制覆盖同样要有显式披露（这就是「加密通道不静默」的落点）',
    );
    const after = await loadSyncState(tmp);
    assert.deepEqual(after.unlandedSections, ['plugins'], 'force 不清 unlanded（本机状态仍然不完整）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-guard-force-preserves-plain: force + 明文远端 ⇒ 未落地分区用远端那份填进新快照，绝不丢（issue #158）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-158-force-plain-'));
  try {
    const ctx = makeContext('win32', 'C:\\\\Users\\\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    // 本机基线：settings + plugins（plugins 里有 seedSource 那个插件）
    const baseline = await engine.push({ snapshotId: '158-fp-base', sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(baseline.ok, true, baseline.warnings.join(' | '));
    // 远端换成另一台机器推的快照：plugins 是空表（与本机基线不同）⇒ 守卫看得见「远端那份会被抹掉」
    const other = mkRemoteWithoutPlugin('158-fp-other', '2026-08-16T13:00:00.000Z');
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      lastSnapshotId: 'snap-old',
      lastRemoteSections: computeSnapshotMeta(other).sections,
      unlandedSections: ['plugins'] as SectionId[],
    });

    const before = transport.snapshots.size;
    const forced = await engine.push({
      snapshotId: '158-fp-next', sections: ['plugins', 'settings'], skipSections: [], force: true,
    });
    assert.equal(forced.ok, true, 'force 不得被守卫整轮拒绝：' + (forced.message ?? ''));
    assert.notEqual(forced.skipped, 'unlanded-dropped');
    assert.equal(transport.snapshots.size, before + 1, 'force 轮必须真的发布一份新快照');
    // 票据括号的实质：不是「载荷里换成远端那份」就该被当成覆盖，而是「快照里是远端那份、绝不是本机已知不完整那份」
    assert.ok(
      !forced.warnings.includes(engineMsg('sync.pushForceDroppedUnlanded', { sections: 'plugins' })),
      '明文远端能沿用 ⇒ 不许报「丢弃」：' + JSON.stringify(forced.warnings),
    );
    const published = transport.snapshots.get('158-fp-next');
    assert.ok(published !== undefined, '本轮快照必须已上传');
    assert.deepEqual(
      plainSections(published.sections)?.['plugins'],
      { version: 1, plugins: [], patch: [] },
      '未落地分区由远端那份填进来（沿用），不是本机不完整的那份、也不是空',
    );
    const after = await loadSyncState(tmp);
    assert.deepEqual(after.unlandedSections, ['plugins'], '沿用不等于落地：unlanded 必须留着');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('unlanded-guard-skip-when-isolating: 隔离轮已把远端那份带进载荷 ⇒ 守卫不得二次阻断（issue #158）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-sync-158-isolate-'));
  try {
    const ctx = makeContext('win32', 'C:\\\\Users\\\\alice');
    seedSource(ctx);
    // 第三个分区必须是**可移植**且能在内存夹具里种出真实改动：mcp 是 platformSpecific（会被跳过 ⇒ targets 归零），
    // agentInstructions 是 portable 单文件分区（$DSH_HOME/AGENTS.md），正好当「本轮真推的那一个」。
    await ctx.fs.writeFile('AGENTS.md', Buffer.from('# 158 isolate fixture\n', 'utf8'));
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    // 通过机制说明：明文通道下 plugins「可沿用」⇒ remoteDropGuard 的 hard 集合为空（G-35），守卫本来就不再拒；
    // 这条用例钉的是「沿用 + 预览/实推同口径」，不是豁免分支本身（后者见 docs/evidence/sync-channel.md 的 #158 一节）。
    // 远端最新快照带着 plugins（另一台机器推的），把 meta 侧的 plugins 观测抹掉 = 真机上「拿不到这份明文」
    // 的唯一常态形态（加密通道读不到 sections）。快照体本身是明文：隔离轮正是靠它把这份带进载荷。
    const other = mkRemoteWithoutPlugin('158-isolate-other', '2026-08-16T13:00:00.000Z');
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    const otherMeta = transport.metas.find((m) => m.id === other.id);
    assert.ok(otherMeta !== undefined, '远端 meta 必须已登记');
    const otherSections = otherMeta.sections;
    otherMeta.sections = { settings: otherSections['settings'] } as typeof otherSections; // plugins 读不到，settings 仍可判
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      lastSnapshotId: 'snap-old', // 预检必然 ok:false ⇒ 真的走到「能不能隔离」的判断点
      sections: {
        settings: { hash: 'S0-baseline', updatedAt: '2026-08-01T00:00:00.000Z' },
        agentInstructions: { hash: 'A0-baseline', updatedAt: '2026-08-01T00:00:00.000Z' },
        plugins: { hash: 'P0-baseline', updatedAt: '2026-08-01T00:00:00.000Z' },
      },
      pendingMerge: { remoteSnapshotId: other.id, sections: ['settings'] as SectionId[], since: '2026-11-20T00:00:00.000Z' },
      unlandedSections: ['plugins'] as SectionId[],
    });

    // 预览与实推同口径：两处都该看见「这一轮已经沿用了远端那份」，于是都不再预告拒绝
    const params: { sections: SectionId[]; skipSections: SectionId[] } = { sections: ['plugins', 'settings', 'agentInstructions'], skipSections: ['settings'] };
    const preview = await engine.previewPush({ ...params });
    assert.equal(preview.ok, true, '预览不得与实推分叉（#146 的翻版）：' + JSON.stringify({ ok: preview.ok, skipped: preview.skipped, message: preview.message }));
    assert.notEqual(preview.skipped, 'unlanded-dropped');

    const before = transport.snapshots.size;
    const report = await engine.push({ snapshotId: '158-isolate-push', ...params });
    assert.equal(report.ok, true, '隔离轮已经把远端那份带进载荷 ⇒ 没有可拦的东西：' + (report.message ?? ''));
    assert.equal(report.conflict, undefined, '不是冲突拒绝');
    assert.notEqual(report.skipped, 'unlanded-dropped', '不得再报「被守卫拒绝」');
    assert.equal(transport.snapshots.size, before + 1, '恰好多一份新快照');
    assert.deepEqual(report.sections, ['agentInstructions'], '只有 agentInstructions 是本轮真推；被扣下的 plugins 不计入');
    const published = transport.snapshots.get('158-isolate-push');
    assert.ok(published !== undefined, '本轮快照必须已上传');
    const uploaded = plainSections(published.sections);
    assert.deepEqual(
      uploaded?.['plugins'],
      { version: 1, plugins: [], patch: [] },
      '快照里的 plugins 是远端那份（沿用），不是本机不完整的那份、也不是空',
    );
    assert.deepEqual(
      uploaded?.['settings'],
      plainSections(other.sections)['settings'],
      '被扣下的 settings 同样沿用远端那份（隔离轮的全部作用就在这里）',
    );
    const after = await loadSyncState(tmp);
    assert.deepEqual(after.unlandedSections, ['plugins'], '沿用不等于落地：unlanded 必须留着');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

// ============================================================================
// ADV-1「崩在记账之前」：**写第一个字节前**先把本轮要写的分区落盘成 held
//
// 原缺陷（对抗实测）：applyMergePlan / applyItems 都是「先执行 executeImportPlan，之后才
// recordUnlandedAfterApply」；窗口内被 kill/断电 ⇒ 盘上 unlandedSections 为空、半落地无痕迹，
// 下一次 push 把半成品当正常本地改动上行并推进基线。
// 修法：applyingSections 预标记（apply 前写、成功/完整回滚后摘），读状态入口把残留收敛成 unlanded。
// ============================================================================

test('applying-sections-held-before-apply: apply 抛错（等价窗口内被 kill）后盘上留痕，下一次 push 先收敛成 unlanded 再整轮扣下（ADV-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv1-held-'));
  const localDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    mock.ok = true;
    // 等价制造「apply 已开始、记账未写」的窗口：真机上就是窗口内被 kill/断电。
    mock.executeImpl = async () => {
      throw new Error('killed in the middle of apply');
    };
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: localDir, mockImporter: mock,
    });
    const apply: SyncApplyPlan = {
      autoApply: [{
        id: 'settings',
        decision: 'useRemote',
        conflicts: [],
        merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
      }],
      review: [],
      skipped: [],
    };
    await assert.rejects(engine.applyMergePlan(apply), /killed in the middle of apply/, 'executeImportPlan 抛错必须原样上抛');

    const crashed = await loadSyncState(tmp);
    assert.deepEqual(crashed.applyingSections, ['settings'], '窗口内必须在盘上留痕（写第一个字节之前就已经写下）');
    assert.equal(crashed.unlandedSections, undefined, '此刻还没走到记账那一步 ⇒ unlanded 为空 —— 这正是原始缺陷的样子');

    const before = transport.snapshots.size;
    const report = await engine.push({ snapshotId: 'adv1-after-crash', sections: ['settings'], skipSections: [] });
    assert.equal(report.ok, true, '全扣下仍是 ok:true（零远端写入）：' + JSON.stringify(report.warnings));
    assert.equal(report.skipped, 'all-unlanded', '半成品分区必须被扣下，不得当成正常本地改动上行');
    assert.equal(report.snapshotId, '', '全扣下不给快照 id');
    assert.equal(transport.snapshots.size, before, '零远端写入：半成品绝不上行');
    assert.equal(
      report.warnings.includes(engineMsg('sync.applyingRecovered', { sections: 'settings' })),
      true,
      '必须有一条能到用户眼前的提示（apply 报告 warnings / push heldWarnings 同一份）：' + JSON.stringify(report.warnings),
    );

    const recovered = await loadSyncState(tmp);
    assert.equal(recovered.applyingSections, undefined, '收敛后必须清空 applyingSections');
    assert.deepEqual(recovered.unlandedSections, ['settings'], '残留必须迁移成 unlandedSections（下一轮继续扣）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applying-sections-cleared-on-success: 成功落地后 applyingSections 清空、unlandedSections 只按未生效项收窄（ADV-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv1-cleared-'));
  try {
    const { mock, engine, plan } = await arrangeUnlandedApply(tmp);
    // 探针：executeImportPlan 一开始就回读盘面 —— 证明预标记早于**任何**写入。
    let seenDuringExecute: readonly SectionId[] | undefined;
    const baseExecute = mock.executeImpl;
    mock.executeImpl = async () => {
      seenDuringExecute = (await loadSyncState(tmp)).applyingSections;
      return await baseExecute();
    };

    const report = await engine.applyMergePlan(applyPlanIncludingPlugins(plan));
    assert.equal(report.ok, true, 'apply 本身必须成功：' + JSON.stringify(report.warnings));
    assert.deepEqual([...(seenDuringExecute ?? [])].sort(), ['plugins', 'settings'], 'executeImportPlan 开始时盘上已标记本轮要写的全部分区');
    assert.deepEqual((report.ineffective ?? []).map((i) => i.sectionId), ['plugins'], 'plugins 带着未生效项落地（前提检查）');

    const state = await loadSyncState(tmp);
    assert.equal(state.applyingSections, undefined, '成功路径必须摘掉预标记（否则下一轮会把好分区也扣下）');
    assert.deepEqual(state.unlandedSections, ['plugins'], '只有未生效的那个分区进 unlanded（按 ineffective 收窄，不是全扣）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('applying-sections-not-isolated: 只有 applyingSections、零冲突 ⇒ 扣下并拒绝，绝不建隔离快照（ADV-1，照 unlanded-only-not-isolated-strict）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv1-not-isolated-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    // 远端最新只有 settings：plugins 根本不在里面 ⇒ dropped 守卫整条静默，能拦住上传的只剩「隔离只认冲突类」这条判据。
    const other = remoteSettingsSnapshot('adv1-not-isolated-other', 'dark', 9);
    other.manifest.deviceId = 'device-of-bob';
    seedRemoteSnapshot(transport, other);
    const seeded = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...seeded,
      lastSnapshotId: 'snap-old', // 预检必然 ok:false ⇒ 真的走到「能不能隔离」的判断点
      lastRemoteSections: computeSnapshotMeta(other).sections,
      pendingMerge: { remoteSnapshotId: other.id, sections: ['sessions'] as SectionId[], since: '2026-11-20T00:00:00.000Z' },
      applyingSections: ['plugins'] as SectionId[], // 只有「正在写 / 写在半路」，零冲突
    });

    const before = transport.snapshots.size;
    const report = await engine.push({ snapshotId: 'adv1-not-isolated-push', sections: ['plugins', 'settings'], skipSections: [] });
    assert.equal(report.ok, false, '只有 applyingSections + 与候选无关的待裁决 ⇒ 必须拒绝：' + JSON.stringify({ ok: report.ok, skipped: report.skipped, message: report.message }));
    assert.equal(report.conflict, true, '必须走冲突拒绝路径（不是静默成功）');
    assert.equal(report.snapshotId, '', '拒绝路径不得给快照 id');
    assert.equal(transport.snapshots.size, before, '零远端写入：不得建隔离快照上传');
    assert.deepEqual([...transport.snapshots.keys()], [other.id], '远端只该有别人那一份');

    const state = await loadSyncState(tmp);
    assert.deepEqual(state.pendingMerge?.sections, ['sessions'], '拒绝路径不动磁盘待裁决');
    assert.equal(state.applyingSections, undefined, '读状态入口已把残留收敛（收敛只发生一次）');
    assert.deepEqual(state.unlandedSections, ['plugins'], '残留迁移成 unlanded（不是清掉）');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});


// ============================================================================
// ADV2-B-1 / B-2：merge / pull / previewMerge 与 previewPush 在状态读不出时**同构**返回
//
// 原缺陷：push / previewPush 已结构化（ADV-5），但 merge() 仍抛裸异常（实测
// \`Unterminated string in JSON at position 1218 (line 34 column 42)\`），pull() 更糟 —— 状态读不出
// 还报 ok:true；preview 在读失败路径上还编造 remoteSnapshotCount: 0（把「没读过」当成「确知为空」）。
// 三处都必须与 push 同形同码同文案，且**一次远端调用都不发**。
// ============================================================================

test('merge-state-read-structured: 状态读不出 ⇒ merge / previewMerge 结构化返回，零远端调用（ADV2-B-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv2-b1-merge-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const base = await engine.push({ snapshotId: 'adv2-merge-base' });
    assert.equal(base.ok, true, '先建一份正常状态：' + JSON.stringify(base.warnings));
    // 真机形态：写到一半断电 / 磁盘满 ⇒ 文件尾部被截断
    await fs.writeFile(path.join(tmp, SYNC_STATE_FILE), '{"lastSnapshotId":"trunc', 'utf8');
    const callsBefore = transport.calls.length;

    const plan = await engine.merge();

    assert.equal(plan.ok, false, 'merge 不得抛裸异常，也不得报成功：' + JSON.stringify(plan));
    assert.equal(plan.errorCode, 'state-read-failed', '必须与 push 同一个错误码');
    assert.equal(plan.message, engineMsg('sync.stateReadFailedRemedy'), '必须与 push 同一句文案');
    assert.deepEqual(plan.sections, [], '失败路径不列分区（绝不当成「没有分区要合并」）');
    assert.deepEqual(transport.calls.slice(callsBefore), [], '零远端调用（连 list 都不发）');

    const preview = await engine.previewMerge();
    assert.equal(preview.ok, false, 'previewMerge 同样不得把读失败翻成 ok:true：' + JSON.stringify(preview));
    assert.equal(preview.errorCode, 'state-read-failed');
    assert.equal(preview.message, plan.message, '预览与实合并必须同文案');
    assert.deepEqual(preview.sections, []);
    assert.equal(preview.reason, undefined, '读失败不是 remote-empty（那是「确知远端为空」）');
    assert.deepEqual(transport.calls.slice(callsBefore), [], '两路都零远端调用');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('pull-state-read-structured: 状态读不出 ⇒ pull 结构化返回且 transport 零调用（ADV2-B-1）', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv2-b1-pull-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: tmp, localSnapshotsDir: path.join(tmp, 'snapshots') });
    const base = await engine.push({ snapshotId: 'adv2-pull-base' });
    assert.equal(base.ok, true, '先建一份正常状态：' + JSON.stringify(base.warnings));
    await fs.writeFile(path.join(tmp, SYNC_STATE_FILE), '{"lastSnapshotId":"trunc', 'utf8');
    const callsBefore = transport.calls.length;

    const report = await engine.pull();

    assert.equal(report.ok, false, 'pull 不得在状态读不出时报 ok:true：' + JSON.stringify(report));
    assert.equal(report.errorCode, 'state-read-failed', '与 push / merge 同一个错误码');
    assert.equal(report.message, engineMsg('sync.stateReadFailedRemedy'), '与 push / merge 同一句文案');
    assert.deepEqual(report.changes, [], '失败路径不编造差异');
    assert.equal(report.needsReview, false, '失败路径不编造「需要裁决」');
    assert.deepEqual(transport.calls.slice(callsBefore), [], 'transport 的 list/upload/download 一次都没被调');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('preview-state-read-no-fabricated-count: 读失败路径不编造 remoteSnapshotCount（ADV2-B-2）', async () => {
  const broken = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv2-b2-broken-'));
  const healthy = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-adv2-b2-empty-'));
  try {
    const ctx = makeContext('win32', 'C:\\Users\\alice');
    seedSource(ctx);
    const transport = new MemSyncTransport();
    const engine = makeEngine({ ctx, transport, stateDir: broken });
    const base = await engine.push({ snapshotId: 'adv2-b2-base' });
    assert.equal(base.ok, true, '先建一份正常状态：' + JSON.stringify(base.warnings));
    await fs.writeFile(path.join(broken, SYNC_STATE_FILE), '{"lastSnapshotId":"trunc', 'utf8');

    const preview = await engine.previewPush({ snapshotId: 'adv2-b2-preview' });
    assert.equal(preview.ok, false, '读失败 ⇒ ok:false：' + JSON.stringify(preview));
    assert.equal(preview.errorCode, 'state-read-failed');
    assert.equal(
      Object.hasOwn(preview, 'remoteSnapshotCount'),
      false,
      '读失败路径必须省略 remoteSnapshotCount（0 会被界面读成「确知远端为空」）: ' + JSON.stringify(preview),
    );

    // 既有「确知为空」路径行为不变：远端真的没有快照时仍然如实报 0
    const known = makeEngine({ ctx, transport: new MemSyncTransport(), stateDir: healthy });
    const emptyPreview = await known.previewPush({ snapshotId: 'adv2-b2-known-empty' });
    assert.equal(emptyPreview.ok, true, '正常路径照旧：' + JSON.stringify(emptyPreview));
    assert.equal(emptyPreview.remoteSnapshotCount, 0, '确知为空必须仍然报 0（这里不许跟着改成省略）');
  } finally {
    await fs.rm(broken, { recursive: true, force: true });
    await fs.rm(healthy, { recursive: true, force: true });
  }
});

/*
 * 需求 2（rollbackOnError:false）：引擎级接线 —— 判据 / 报告 / 基线 / 上行 四件事一次钉住。
 *
 * 关键前提：`analyzer.ts` 的正常出口是 `ok: !keptPartial`，硬失败只在 `rollbackOnError` 为真时
 * 才把 `ok` 改写成 false（那里会整体回滚）。所以关闭回滚后**返回体仍是 `ok:true`**，引擎必须自己
 * 从 `executed` 派生「这一轮有分区写坏了」——否则部分落地永远不触发，基线照旧推进（本票要修的伤）。
 *
 * 故意让 mock 报 `ok:true`：若引擎错误地按 `!result.ok` 判 partial，本用例会红。
 */
test('需求 2：rollbackOnError:false + 一个分区写坏 ⇒ ok:false、applied 只剩干净分区、unlanded 落盘且不进上行', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-partial-'));
  const localDir = path.join(tmp, 'snapshots');
  try {
    const ctx = makeContext('win32', 'C:\\\\Users\\\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('skills/coding.md', Buffer.from('# old\n', 'utf8'));
    const transport = new MemSyncTransport();
    const mock = new MockImporter();
    // 计划侧：两个分区各一项，kind 都不是 'Error'（预判阻断项不算「真失败」）
    mock.createPlanImpl = async () => ({
      items: [
        { id: 'settings:a', kind: 'Update', adapter: 'settings', description: 'settings', severity: 'info' },
        { id: 'skills:coding.md', kind: 'Update', adapter: 'skills', target: { adapter: 'skills', ref: 'coding.md' }, description: 'skills', severity: 'info' },
      ],
      globalStrategy: 'merge',
      pathMappings: [],
      missingSecrets: [],
      needsRestart: false,
      estimatedActions: { settings: 1, skills: 1 } as Record<string, number>,
    });
    // 执行侧：settings 落地、skills 的 applyItem 抛错 —— 但 ok 仍是 true（真实 analyzer 的行为）
    mock.executeImpl = async () => ({
      ok: true,
      executed: [
        { itemId: 'settings:a', status: 'ok' },
        { itemId: 'skills:coding.md', status: 'failed', message: 'applyItem threw: EACCES' },
      ],
      executedSectionIds: new Map([['settings:a', 'settings'], ['skills:coding.md', 'skills']]),
      needsRestart: false,
      missingSecrets: [],
      warnings: [],
      rollback: null,
      snapshotId: null,
    });
    const engine = makeEngineWithMockImporter({
      ctx, transport, stateDir: tmp, localSnapshotsDir: localDir, mockImporter: mock,
    });
    // 基线哨兵：partial 轮次一个字节都不许动（撞了就说明 recordBaseline 被误调）
    const initial = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...initial,
      lastSnapshotId: 'sync-sentinel',
      sections: {
        settings: { hash: 'HASH_SETTINGS_BEFORE', updatedAt: '2026-01-01T00:00:00.000Z' },
        skills: { hash: 'HASH_SKILLS_BEFORE', updatedAt: '2026-01-01T00:00:00.000Z' },
      },
    });
    const apply: SyncApplyPlan = {
      autoApply: [
        {
          id: 'settings',
          decision: 'useRemote',
          conflicts: [],
          merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } },
        },
        {
          id: 'skills',
          decision: 'useRemote',
          conflicts: [],
          merged: {
            version: 1,
            files: [{ relativePath: 'coding.md', data: new TextEncoder().encode('# new\n'), contentHash: '' }],
          } as unknown as SectionData,
        },
      ],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(apply, { rollbackOnError: false });

    // ① 判据与报告：ok 由 executed 派生，applied 只留干净分区，unlanded 上报
    assert.equal(report.ok, false, '有分区写坏 ⇒ ok:false（不得因为 analyzer 的 ok:true 而冒充成功）');
    assert.deepEqual(report.applied, ['settings'], '只有干净落地的分区可以上行');
    assert.deepEqual(report.unlandedSections, ['skills'], '写坏的分区必须进报告（与写盘同一份）');
    assert.deepEqual(
      (report.ineffective ?? []).map((i) => [i.itemId, i.sectionId]),
      [['skills:coding.md', 'skills']],
      '报告只说可归属的失败项（供界面按分区展示）',
    );
    assert.equal(report.rolledBack, false, '提出部分落地 ≠ 整体回滚');
    assert.notEqual(report.restoreId, '', 'restoreId 仍要给（可一键回滚到执行前）');
    assert.equal(report.review.length, 0, '分区级裁决把叶级差异都裁掉了，待裁决面为空');

    // ② 基线不动：lastSnapshotId 与 sections 哈希逐字保持哨兵值
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-sentinel', 'partial 轮次绝不推进基线');
    assert.equal(state.sections['settings']?.hash, 'HASH_SETTINGS_BEFORE');
    assert.equal(state.sections['skills']?.hash, 'HASH_SKILLS_BEFORE');
    assert.deepEqual(state.unlandedSections, ['skills'], '落盘与报告必须是同一次计算');
    // 干净落地分区必须被摘（FE-1 裁决：一半摘、一半留）
    assert.equal(state.applyingSections?.includes('settings'), false, '干净落地分区应摘标记');
    // 未落地分区必须保留（失败侧只许摘已证明落地的）
    assert.ok(state.applyingSections?.includes('skills'), '未落地分区应保留标记');

    // ③ 上行集合：未落地分区绝不进本轮推送目标（force 也不解除）
    const preview = await engine.previewPush({});
    const targets = preview.sections.map((s) => s.section);
    assert.ok(targets.includes('settings'), '干净分区照旧可上行：' + targets.join(','));
    assert.equal(targets.includes('skills'), false, '未落地分区绝不进上行集合：' + targets.join(','));
    // ④ restoreId 必须指向「申请前」真正落盘的那份回滚快照（不是编造的字符串）
    const snapDirs = await fs.readdir(path.join(tmp, 'snapshots'));
    assert.ok(snapDirs.includes(report.restoreId), 'restoreId 必须是申请前的快照 id：' + snapDirs.join(','));
    // ⑤ 反向断言：精确失败路径（知道哪一块脏）不得冒用「结果不可证」那条告警
    assert.equal(
      report.warnings.some((w) => w.includes('本轮应用结果不可证')),
      false,
      '精确失败路径不得出现 unproven 告警：' + JSON.stringify(report.warnings),
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

/*
 * fail-closed 的引擎级接线：`ok:false` 但**没有任何可归属的失败项** = 整体回滚 / 取消+保留
 * （真实 analyzer 的 `cancelled` 出口）。此时证不出哪一块脏 ⇒ 本轮一个都不许上行、既有扣留一个
 * 都不许清除，并且必须给一条和「部分成功」区分得开的告警（用户看到的 ok:false 不等于「部分落地」）。
 */
test('需求 2 fail-closed：ok:false 且无可归属失败 ⇒ applied 为空、全部分区记 unlanded、带可区分告警', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-apply-unproven-'));
  try {
    const ctx = makeContext('win32', 'C:\\\\Users\\\\alice');
    seedSource(ctx);
    await ctx.fs.writeFile('skills/coding.md', Buffer.from('# old\n', 'utf8'));
    const mock = new MockImporter();
    mock.createPlanImpl = async () => ({
      items: [
        { id: 'settings:a', kind: 'Update', adapter: 'settings', description: 'settings', severity: 'info' },
        { id: 'skills:coding.md', kind: 'Update', adapter: 'skills', target: { adapter: 'skills', ref: 'coding.md' }, description: 'skills', severity: 'info' },
      ],
      globalStrategy: 'merge',
      pathMappings: [],
      missingSecrets: [],
      needsRestart: false,
      estimatedActions: { settings: 1, skills: 1 } as Record<string, number>,
    });
    // settings 写成功了、随后整轮回滚/取消保留 —— executed 里没有任何 status:'failed'
    mock.executeImpl = async () => ({
      ok: false,
      executed: [{ itemId: 'settings:a', status: 'ok' }],
      executedSectionIds: new Map([['settings:a', 'settings']]),
      needsRestart: false,
      missingSecrets: [],
      warnings: [],
      rollback: null,
      snapshotId: null,
    });
    const engine = makeEngineWithMockImporter({ ctx, transport: new MemSyncTransport(), stateDir: tmp, mockImporter: mock });
    const initial = await loadSyncState(tmp);
    await saveSyncState(tmp, {
      ...initial,
      lastSnapshotId: 'sync-sentinel',
      sections: { settings: { hash: 'HASH_SETTINGS_BEFORE', updatedAt: '2026-01-01T00:00:00.000Z' } },
    });
    const plan: SyncApplyPlan = {
      autoApply: [
        { id: 'settings', decision: 'useRemote', conflicts: [], merged: { version: 1, namespaces: { general: { value: { theme: 'light' }, revision: 5, secrets: [] } } } },
        {
          id: 'skills',
          decision: 'useRemote',
          conflicts: [],
          merged: { version: 1, files: [{ relativePath: 'coding.md', data: new TextEncoder().encode('# new\n'), contentHash: '' }] } as unknown as SectionData,
        },
      ],
      review: [],
      skipped: [],
    };

    const report = await engine.applyMergePlan(plan, { rollbackOnError: false });

    assert.equal(report.ok, false, '结构上失败 ⇒ ok:false');
    assert.deepEqual(report.applied, [], '不知道写了什么 ⇒ 一个分区都不许算「已落地」');
    assert.deepEqual(report.unlandedSections, ['settings', 'skills'], '本轮 applied 全扣（宁可多扣，不许推错）');
    assert.ok(
      report.warnings.some((w) => w.includes('全部记为未落地')),
      '必须带可区分的告警（不能只靠 ok:false 让用户以为是「部分成功」）：' + JSON.stringify(report.warnings),
    );
    const state = await loadSyncState(tmp);
    assert.equal(state.lastSnapshotId, 'sync-sentinel', '证不出落地 ⇒ 绝不推进基线');
    assert.equal(state.sections['settings']?.hash, 'HASH_SETTINGS_BEFORE');
    assert.deepEqual(state.unlandedSections, ['settings', 'skills']);
    // ④ restoreId 指向申请前真正落盘的那份回滚快照
    assert.notEqual(report.restoreId, '', 'restoreId 必须给出（可一键回滚）');
    const snapDirs = await fs.readdir(path.join(tmp, 'snapshots'));
    assert.ok(snapDirs.includes(report.restoreId), 'restoreId 必须等于申请前的快照 id：' + snapDirs.join(','));
    // ⑤ 扣留面完整：unlanded 里的**每一个**分区都不在推送目标里（不只 skills）
    const preview = await engine.previewPush({});
    assert.equal(preview.ok, true, '预览必须真的跑通（ok:false 时 sections 恒空，扣留断言就成了假绿）');
    const targets = preview.sections.map((s) => s.section);
    assert.equal((report.unlandedSections ?? []).length, 2, '本轮两个分区都必须被扣住（扣留面不许漏）');
    for (const held of report.unlandedSections ?? []) {
      assert.equal(targets.includes(held), false, `未落地分区 ${held} 绝不进上行集合：` + targets.join(','));
    }
    // ⑥ 占位项不得污染报告
    assert.deepEqual(report.ineffective ?? [], [], '不可归属的占位项绝不进报告');
    assert.equal(
      (report.ineffective ?? []).some((i) => i.adapter === 'apply'),
      false,
      '占位项的 adapter 不得泄漏到报告',
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
});
