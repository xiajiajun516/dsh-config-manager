/**
 * Issue #260 回归测试：DSH v3（0.4.0+）workspace 对象移除了 `path` 字段，
 * 改由 `defaultEnvironmentId` + `workspaceRegistry.environments` 解析主目录；
 * 导出 → JSON 往返 → `WorkspacesAdapter.validate()` 必须闭环通过，同时保留 v2 兼容，
 * 且仍拒绝既无 v2 `path` 也无有效 v3 结构的非法记录。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { DshSessionStoreFacade } from '../src/adapters/host/session-store-facade.ts';
import { DshWorkspaceFacade } from '../src/core/host-workspace-facade.ts';
import { makeMsg } from '../src/core/messages.ts';
import { WorkspacesAdapter } from '../src/adapters/workspaces.ts';
import { makeContext, makeImportContext } from '../src/adapters/test-helpers.ts';
import type { HostContext, WorkspaceFacade } from '../src/core/types.ts';
import type { WorkspaceRecord, WorkspacesSection } from '../src/schema/types.ts';

const NOW = '2026-12-28T00:00:00.000Z';

function hostWithFacade(registry: unknown): { ctx: HostContext; facade: DshWorkspaceFacade } {
  const facade = new DshWorkspaceFacade({
    get: (name: string) => (name === 'workspaceRegistry' ? registry : undefined),
  });
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  (ctx as unknown as { workspace: WorkspaceFacade }).workspace = facade;
  return { ctx, facade };
}

function roundTripJson<T>(value: T): T {
  // 模拟真实导出写盘（JSON.stringify 会丢弃值为 undefined 的键）
  return JSON.parse(JSON.stringify(value)) as T;
}

test('issue #260: DSH v3 workspace（defaultEnvironmentId + environments.mainDirectory）导出 → JSON → validate 闭环通过', async () => {
  const mainDirs = new Map<string, string>([
    ['env-1', 'C:\\Users\\alice\\projects\\alpha'],
    ['env-2', 'D:\\work\\beta'],
  ]);
  const registry = {
    environments: {
      // 使用 this 校验方法调用未丢失接收者绑定
      prefix: '',
      mainDirectory(this: { prefix: string }, id: string): string {
        const dir = mainDirs.get(id);
        if (dir === undefined) throw new Error(`no environment has the id '${id}'`);
        return this.prefix + dir;
      },
    },
    list: () => [
      {
        id: 'ws-alpha',
        defaultEnvironmentId: 'env-1',
        title: 'Alpha',
        sessionIds: ['session-1'],
        createdAt: NOW,
        updatedAt: NOW,
      },
      {
        id: 'ws-beta',
        defaultEnvironmentId: 'env-2',
        title: 'Beta',
        sessionIds: [],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
  };

  const { ctx } = hostWithFacade(registry);
  const adapter = new WorkspacesAdapter();
  const exported = await adapter.export(ctx, { includeSecrets: false });
  const persisted = roundTripJson(exported.data);

  assert.equal(persisted.workspaces.length, 2);
  assert.equal(persisted.workspaces[0]?.path, 'C:\\Users\\alice\\projects\\alpha');
  assert.equal(persisted.workspaces[1]?.path, 'D:\\work\\beta');

  const validation = await adapter.validate(persisted);
  assert.equal(validation.valid, true, JSON.stringify(validation.issues));
  assert.equal(validation.issues.length, 0);
});

test('issue #260: DSH v3 仅提供 environments.get(id).resources[] 时仍能解析主目录并通过 validate', async () => {
  const envs = new Map<string, { resources: { kind: string; path: string }[] }>([
    ['env-1', { resources: [{ kind: 'dir', path: 'C:\\Users\\alice\\projects\\gamma' }, { kind: 'dir', path: 'C:\\extra' }] }],
  ]);
  const registry = {
    environments: {
      marker: true,
      get(this: { marker: boolean }, id: string) {
        return this.marker ? envs.get(id) : undefined;
      },
    },
    list: () => [
      {
        id: 'ws-gamma',
        defaultEnvironmentId: 'env-1',
        title: 'Gamma',
        sessionIds: ['s-1'],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
  };

  const { ctx } = hostWithFacade(registry);
  const adapter = new WorkspacesAdapter();
  const exported = await adapter.export(ctx, { includeSecrets: false });
  const persisted = roundTripJson(exported.data);

  assert.equal(persisted.workspaces[0]?.path, 'C:\\Users\\alice\\projects\\gamma');
  const validation = await adapter.validate(persisted);
  assert.equal(validation.valid, true, JSON.stringify(validation.issues));
});

test('issue #260: 旧版 v2 workspace（直接带 path）导出、validate 与导入恢复均保持兼容', async () => {
  const created: Array<{ path: string; title?: string }> = [];
  const srcRegistry = {
    list: () => [
      {
        id: 'ws-v2',
        path: 'C:\\Users\\alice\\projects\\legacy',
        title: 'Legacy',
        sessionIds: ['s-legacy'],
        createdAt: NOW,
        updatedAt: NOW,
      },
    ],
  };

  const { ctx: src } = hostWithFacade(srcRegistry);
  const adapter = new WorkspacesAdapter();
  const exported = await adapter.export(src, { includeSecrets: false });
  const persisted = roundTripJson(exported.data);

  assert.equal(persisted.workspaces[0]?.path, 'C:\\Users\\alice\\projects\\legacy');
  const validation = await adapter.validate(persisted);
  assert.equal(validation.valid, true, JSON.stringify(validation.issues));

  const dstRegistry = {
    list: () => [],
    get: () => undefined,
    create: async (path: string, title?: string) => {
      created.push({ path, title });
      return 'ws-new';
    },
    delete: async () => false,
  };
  const { ctx: dst } = hostWithFacade(dstRegistry);
  const importCtx = makeImportContext(dst, new Map([['workspaces', persisted]]));
  const items = await adapter.analyzeImport(persisted, importCtx);
  const createItem = items.find((i) => i.id === 'workspace:ws-v2');
  assert.ok(createItem !== undefined);
  assert.equal(createItem.kind, 'Create');

  const applied = await adapter.applyItem(createItem, importCtx);
  assert.equal(applied.ok, true);
  assert.deepEqual(created, [{ path: 'C:\\Users\\alice\\projects\\legacy', title: 'Legacy' }]);
});

test('issue #260: 非法记录（既无 v2 path 也无有效 v3 环境解析）在 listRecords 严格抛错、在 export 显式告警跳过、在 validate 给出可行动提示', async () => {
  const adapter = new WorkspacesAdapter();

  // 1) 宿主侧：既无 path 也无 defaultEnvironmentId → listRecords() 仍 fail-fast 抛错
  const missingBoth = hostWithFacade({
    list: () => [
      { id: 'ws-broken', title: 'Broken', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => missingBoth.facade.listRecords(), /ws-broken/);

  // 2) 宿主侧：v3 defaultEnvironmentId 指向不存在的环境 → listRecords() 拒绝并保留原始 cause
  const unknownEnvCause = new Error('ENVIRONMENT_UNKNOWN');
  const unknownEnv = hostWithFacade({
    environments: {
      mainDirectory: () => { throw unknownEnvCause; },
      get: () => undefined,
    },
    list: () => [
      { id: 'ws-orphan', defaultEnvironmentId: 'env-missing', title: 'Orphan', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(
    () => unknownEnv.facade.listRecords(),
    (err: unknown) => err instanceof Error && /ws-orphan/.test(err.message) && err.cause === unknownEnvCause,
  );

  // 3) 宿主侧：v3 defaultEnvironmentId 存在但缺少 environments 存储（undefined / null）→ 拒绝
  const noEnvStore = hostWithFacade({
    list: () => [
      { id: 'ws-no-env', defaultEnvironmentId: 'env-1', title: 'NoEnv', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => noEnvStore.facade.listRecords(), /ws-no-env/);

  const nullEnvStore = hostWithFacade({
    environments: null,
    list: () => [
      { id: 'ws-null-env', defaultEnvironmentId: 'env-1', title: 'NullEnv', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => nullEnvStore.facade.listRecords(), /ws-null-env/);

  // 4) 宿主侧：path 为空串但同时带损坏的 v3 defaultEnvironmentId → 抛错并保留 cause（不吞成 ''）
  const emptyPathCause = new Error('ENVIRONMENT_UNKNOWN_EMPTY_PATH');
  const emptyPathBrokenV3 = hostWithFacade({
    environments: {
      mainDirectory: () => { throw emptyPathCause; },
      get: () => undefined,
    },
    list: () => [
      { id: 'ws-empty-v3', path: '', defaultEnvironmentId: 'env-missing', title: 'EmptyV3', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(
    () => emptyPathBrokenV3.facade.listRecords(),
    (err: unknown) => err instanceof Error && /ws-empty-v3/.test(err.message) && err.cause === emptyPathCause,
  );

  // 5) 宿主侧：仅含空白字符的 path / defaultEnvironmentId / mainDirectory / first.path → 拒绝
  const whitespacePath = hostWithFacade({
    list: () => [
      { id: 'ws-ws-path', path: '   ', title: 'WsPath', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => whitespacePath.facade.listRecords(), /ws-ws-path/);

  const whitespaceV3 = hostWithFacade({
    environments: {
      mainDirectory: () => '   ',
      get: () => ({ resources: [{ kind: 'dir', path: ' \t ' }] }),
    },
    list: () => [
      { id: 'ws-ws-v3', defaultEnvironmentId: 'env-1', title: 'WsV3', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => whitespaceV3.facade.listRecords(), /ws-ws-v3/);

  // 6) 宿主侧：v3 环境 resources[0] 缺 kind、为非 dir 资源（即使后续含 dir）、或 resources 非数组 → 拒绝
  const missingKind = hostWithFacade({
    environments: {
      get: () => ({ resources: [{ path: '/no-kind' }] }),
    },
    list: () => [
      { id: 'ws-no-kind', defaultEnvironmentId: 'env-1', title: 'NoKind', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => missingKind.facade.listRecords(), /ws-no-kind/);

  const nonDirFirst = hostWithFacade({
    environments: {
      get: () => ({ resources: [{ kind: 'remote', path: '/remote/only' }, { kind: 'dir', path: '/local/second' }] }),
    },
    list: () => [
      { id: 'ws-remote', defaultEnvironmentId: 'env-1', title: 'Remote', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => nonDirFirst.facade.listRecords(), /ws-remote/);

  const nonArrayResources = hostWithFacade({
    environments: {
      get: () => ({ resources: { 0: { kind: 'dir', path: '/not-array' } } }),
    },
    list: () => [
      { id: 'ws-non-array', defaultEnvironmentId: 'env-1', title: 'NonArray', sessionIds: [], createdAt: NOW, updatedAt: NOW },
    ],
  });
  await assert.rejects(() => nonArrayResources.facade.listRecords(), /ws-non-array/);

  // 7) 导出侧 export()：混合健康与孤立工作区时跳过损坏项并发出明确 warning，其余健康记录仍能导出并通过 validate()
  const mixed = hostWithFacade({
    environments: {
      mainDirectory: (id: string) => {
        if (id === 'env-ok') return 'C:\\Users\\alice\\projects\\healthy';
        throw new Error('ENVIRONMENT_MISSING');
      },
    },
    list: () => [
      { id: 'ws-ok', defaultEnvironmentId: 'env-ok', title: 'Healthy', sessionIds: ['s-ok'], createdAt: NOW, updatedAt: NOW },
      { id: 'ws-orphan', defaultEnvironmentId: 'env-gone', title: 'Orphan', sessionIds: ['s-orphan'], createdAt: NOW, updatedAt: NOW },
    ],
  });
  const exportedMixed = await adapter.export(mixed.ctx, { includeSecrets: false });
  const persistedMixed = roundTripJson(exportedMixed.data);
  assert.equal(persistedMixed.workspaces.length, 1);
  assert.equal(persistedMixed.workspaces[0]?.id, 'ws-ok');
  assert.equal(persistedMixed.workspaces[0]?.path, 'C:\\Users\\alice\\projects\\healthy');
  assert.equal(exportedMixed.counts.workspaces, 1);
  assert.ok(exportedMixed.warnings.some((w) => w.includes('ws-orphan') && w.includes('ENVIRONMENT_MISSING')));
  const mixedValidation = await adapter.validate(persistedMixed);
  assert.equal(mixedValidation.valid, true, JSON.stringify(mixedValidation.issues));

  // 8) 导入侧 validate()：缺少 path 的备份条目（含 0.19.3 损坏产物及无 path 的 v3 原始形状）仍被拒绝并给出可行动提示
  const brokenLegacyExport = {
    version: 1,
    workspaces: [
      { id: 'ws-broken', title: 'Broken', sessionIds: ['s-1'], createdAt: NOW, updatedAt: NOW },
    ],
  } as unknown as WorkspacesSection;
  const v1Zh = await adapter.validate(brokenLegacyExport);
  assert.equal(v1Zh.valid, false);
  assert.ok(v1Zh.issues.some((issue) =>
    issue.path === 'workspaces[]'
    && issue.severity === 'error'
    && issue.message.includes('ws-broken')
    && issue.message.includes('DSH 0.4.0+'),
  ));
  const v1En = await adapter.validate(brokenLegacyExport, makeMsg('en'));
  assert.equal(v1En.valid, false);
  assert.ok(v1En.issues.some((issue) =>
    issue.path === 'workspaces[]'
    && issue.severity === 'error'
    && issue.message.includes('ws-broken')
    && issue.message.includes('re-export'),
  ));

  const rawV3WithoutPath = {
    version: 1,
    workspaces: [
      { id: 'ws-v3-raw', defaultEnvironmentId: 'env-1', title: 'RawV3', sessionIds: [] } as unknown as WorkspaceRecord,
    ],
  } satisfies WorkspacesSection;
  const v2 = await adapter.validate(rawV3WithoutPath);
  assert.equal(v2.valid, false);
  assert.ok(v2.issues.some((issue) =>
    issue.path === 'workspaces[]'
    && issue.severity === 'error'
    && issue.message.includes('ws-v3-raw'),
  ));

  // 9) 其他畸形记录（非对象 / path 类型错误）仍沿用 workspaceIdentity 校验
  const badShape = {
    version: 1,
    workspaces: [
      { id: 'ws-bad-path', path: 123, sessionIds: [] },
    ],
  } as unknown as WorkspacesSection;
  const v3 = await adapter.validate(badShape);
  assert.equal(v3.valid, false);
  assert.ok(v3.issues.some((issue) =>
    issue.path === 'workspaces[]'
    && issue.severity === 'error'
    && issue.message.includes('workspace 记录必须含字符串 id 与 path'),
  ));
});

test('issue #260: session-store-facade 同目录 fallback 兼容 DSH v3 workspace（无 resolveByPath）', async () => {
  const attached: string[] = [];
  const cwd = process.cwd();
  const ws = {
    id: 'ws-v3-fallback',
    defaultEnvironmentId: 'env-1',
    sessionIds: [] as string[],
    async attachSession(sessionId: string): Promise<void> {
      attached.push(sessionId);
      this.sessionIds.push(sessionId);
    },
  };
  const registry = {
    environments: {
      mainDirectory: (id: string) => (id === 'env-1' ? cwd : ''),
    },
    list: () => [ws],
  };
  const sessions = {
    get: (id: string) => ({ header: { id, cwd } }),
  };
  const facade = new DshSessionStoreFacade(
    {
      get: (name: string) => {
        if (name === 'workspaceRegistry') return registry;
        if (name === 'sessions') return sessions;
        return undefined;
      },
    },
    cwd,
  );
  const res = await (facade as unknown as {
    attachChildToParentWorkspace(parentId: string, childId: string): Promise<{ ok: boolean; reason: string; workspaceId?: string }>;
  }).attachChildToParentWorkspace('parent-1', 'child-1');
  assert.equal(res.ok, true);
  assert.equal(res.reason, 'attached');
  assert.equal(res.workspaceId, 'ws-v3-fallback');
  assert.deepEqual(attached, ['child-1']);
});
