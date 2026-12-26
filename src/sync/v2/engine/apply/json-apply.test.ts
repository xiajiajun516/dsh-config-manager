import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspacesAdapter } from '../../../../adapters/workspaces.ts';
import { makeContext } from '../../../../adapters/test-helpers.ts';
import type { ConfigAdapter, HostContext, ImportContext, PlanItem } from '../../../../core/types.ts';
import { createLogger } from '../../../../utils/logger.ts';
import { applyJsonSectionPayload } from './json-apply.ts';
import { canonicalJsonBytes } from '../section-scan.ts';
import { hashBytes } from '../../core/handlers/conflict.ts';

const enc = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value));

test('applyJsonSectionPayload (#180): runs WorkspacesAdapter.finalizeImport to restore archived and pinned sessions', async () => {
  const archivedCalls: string[] = [];
  const pinnedCalls: string[] = [];
  const dst = makeContext('win32', 'C:\\Users\\bob');
  dst.workspace.archiveSession = async (id: string) => { archivedCalls.push(id); };
  dst.workspace.pinSession = async (id: string) => { pinnedCalls.push(id); };

  const adapter = new WorkspacesAdapter();
  const initialExported = await adapter.export(dst, { includeSecrets: false });
  const expectedHash = hashBytes(canonicalJsonBytes(initialExported.data));
  const payload = {
    version: 1,
    workspaces: [{ id: 'w1', path: 'C:\\Users\\bob\\proj', title: 'Proj', sessionIds: ['s1', 's2'] }],
    archivedSessionIds: ['s1'],
    pinnedSessionIds: ['s2'],
  };

  await applyJsonSectionPayload(adapter, dst, 'workspaces', enc(payload), expectedHash);
  assert.equal(dst.workspace.records.has('w1'), true);
  assert.deepEqual(archivedCalls, ['s1']);
  assert.deepEqual(pinnedCalls, ['s2']);
});

test('applyJsonSectionPayload (#180): non-fatal finalizeImport warning does not throw or rollback, while hard failure does', async () => {
  const host = makeContext('win32', 'C:\\Users\\bob');
  let appliedValue = 'initial';
  let rolledBack = false;

  const makeAdapter = (finalizeResult: { ok: boolean; warning?: boolean; message?: string }): ConfigAdapter<{ v: string }> => ({
    id: 'workspaces',
    displayName: 'Workspaces',
    defaultIncluded: true,
    portability: 'platformSpecific',
    async export() {
      return { sectionId: 'workspaces', data: { v: appliedValue }, counts: { items: 1 }, warnings: [] };
    },
    async validate() {
      return { valid: true, issues: [] };
    },
    async analyzeImport(data) {
      if (data.v === 'initial') {
        return [{ id: 'item-1', kind: 'Update', adapter: 'workspaces', description: 'rollback', severity: 'info' }];
      }
      return [{ id: 'item-1', kind: 'Update', adapter: 'workspaces', description: 'apply', severity: 'info' }];
    },
    async applyItem(_item: PlanItem, ctx: ImportContext) {
      const data = ctx.sections.get('workspaces') as { v: string };
      if (data.v === 'initial') rolledBack = true;
      appliedValue = data.v;
      return { ok: true };
    },
    async finalizeImport() {
      return [finalizeResult];
    },
  });

  // First check current hash is null? No, export returns { v: 'initial' }, so compute matching expectedHash by testing mismatch?
  // Let's make export return undefined initially by passing expectedHash from canonicalJsonBytes, or simpler: test with export returning undefined when initial!
  const makeInitialEmptyAdapter = (finalizeResult: { ok: boolean; warning?: boolean; message?: string }): ConfigAdapter<{ v: string }> => ({
    ...makeAdapter(finalizeResult),
    async export() {
      return {
        sectionId: 'workspaces',
        data: (appliedValue === 'initial' ? undefined : { v: appliedValue }) as unknown as { v: string },
        counts: { items: 1 },
        warnings: [],
      };
    },
  });

  await applyJsonSectionPayload(
    makeInitialEmptyAdapter({ ok: false, warning: true, message: 'reorder skipped' }),
    host,
    'workspaces',
    enc({ v: 'next' }),
    null,
  );
  assert.equal(appliedValue, 'next');
  assert.equal(rolledBack, false);

  appliedValue = 'initial';
  const initialHash = hashBytes(canonicalJsonBytes({ v: 'initial' }));
  await assert.rejects(
    () => applyJsonSectionPayload(
      makeAdapter({ ok: false, message: 'hard failure' }),
      host as HostContext,
      'workspaces',
      enc({ v: 'next' }),
      initialHash,
    ),
    /finalizeImport failed/,
  );
  assert.equal(rolledBack, true);
  assert.equal(appliedValue, 'initial');
});

test('applyJsonSectionPayload: installPlugins=false skips plugin:* Install/Update items while applying patch items', async () => {
  const host = makeContext('win32', 'C:\\Users\\bob');
  const applied: string[] = [];
  const adapter: ConfigAdapter<{ ok: boolean }> = {
    id: 'plugins',
    displayName: 'Plugins',
    defaultIncluded: true,
    portability: 'portable',
    async export() {
      return { sectionId: 'plugins', data: undefined as unknown as { ok: boolean }, counts: { plugins: 0 }, warnings: [] };
    },
    async validate() {
      return { valid: true, issues: [] };
    },
    async analyzeImport() {
      return [
        { id: 'plugin:foo', kind: 'Install', adapter: 'plugins', description: 'install foo', severity: 'info' },
        { id: 'plugin:bar', kind: 'Update', adapter: 'plugins', description: 'update bar', severity: 'info' },
        { id: 'patch:line-1', kind: 'Update', adapter: 'plugins', description: 'patch line', severity: 'info' },
      ];
    },
    async applyItem(item) {
      applied.push(item.id);
      return { ok: true };
    },
  };

  await applyJsonSectionPayload(adapter, host, 'plugins', enc({ ok: true }), null, { installPlugins: false });
  assert.deepEqual(applied, ['patch:line-1']);
});

/* ------------------- 目标为空的 Warning 计划项：信息项，不写目标也不拖垮整分区 ------------------- */

/**
 * v1 的判据是单点的：`core/backup.ts` 的 `planItemWritesTarget()` 明确把
 * `Skip | Warning | MissingDependency | Error` 判成「不写目标」，`core/analyzer.ts` 的
 * `applyOne` 据此**不调用** `applyItem`。Sync v2 的写回执行器（`json-apply.ts`）当初只跳过了
 * `Skip | MissingDependency`，漏掉 `Warning` —— 而 adapters 里好几处 `Warning` 计划项
 * **没有 target**（如 plugins 的 `patch-chain:partial`、mcp 的 `mcp-connector:*`），
 * 于是它们落到 `applyItem` 的 patch 行分支，报「缺少 target.ref」→ 整分区失败并回滚。
 */
test('applyJsonSectionPayload：目标为空的 Warning 计划项不写目标、不报 local-apply-failed，其余项照常写入', async () => {
  const warns: string[] = [];
  const host = makeContext('win32', 'C:\\Users\\bob');
  host.log = createLogger({
    level: 'warn',
    sink: (level, message) => { if (level === 'warn') warns.push(message); },
  });
  const applied: string[] = [];
  const adapter: ConfigAdapter<{ ok: boolean }> = {
    id: 'plugins',
    displayName: 'Plugins',
    defaultIncluded: true,
    portability: 'portable',
    async export() {
      return { sectionId: 'plugins', data: undefined as unknown as { ok: boolean }, counts: { plugins: 0 }, warnings: [] };
    },
    async validate() {
      return { valid: true, issues: [] };
    },
    async analyzeImport() {
      return [
        { id: 'plugin:foo', kind: 'Install', adapter: 'plugins', description: 'install foo', severity: 'info' },
        // 真机形态：plugins 的 `patch-chain:partial` —— 目标为空的 Warning（没有 target.ref）
        { id: 'patch-chain:partial', kind: 'Warning', adapter: 'plugins', description: '生效 patch 链有 1 层读不出来', severity: 'warning' },
        { id: 'patch:line-1', kind: 'Update', adapter: 'plugins', description: 'patch line', severity: 'info' },
      ];
    },
    async applyItem(item) {
      applied.push(item.id);
      // 真机形态：plugins.applyItem 对没有 target.ref 的 **Warning** 项报「缺少 target.ref」
      // （插件安装项走的是另一条分支，不受影响）
      if (item.kind === 'Warning' && item.target?.ref === undefined) return { ok: false, message: '缺少 target.ref' };
      return { ok: true };
    },
  };

  await applyJsonSectionPayload(adapter, host, 'plugins', enc({ ok: true }), null);

  assert.deepEqual(applied, ['plugin:foo', 'patch:line-1'], 'Warning 项绝不进 applyItem；同批次的其余项照常写入');
  assert.ok(
    warns.some((line) => line.includes('patch-chain:partial')),
    `被跳过的 Warning 必须仍然可见（走宿主日志，不许被导入日志的 error 级别吞掉）: ${JSON.stringify(warns)}`,
  );
});

test('applyJsonSectionPayload：回滚批次里的 Warning 计划项同样不写目标', async () => {
  const calls: { id: string; kind: string }[] = [];
  const host = makeContext('win32', 'C:\\Users\\bob');
  const adapter: ConfigAdapter<{ v: string }> = {
    id: 'workspaces',
    displayName: 'Workspaces',
    defaultIncluded: true,
    portability: 'platformSpecific',
    async export() {
      return { sectionId: 'workspaces', data: { v: 'initial' }, counts: { items: 1 }, warnings: [] };
    },
    async validate() {
      return { valid: true, issues: [] };
    },
    async analyzeImport(data) {
      // 回滚批次读的是「写前导出的那份」：它的计划里 item-1 变成了一条 Warning，item-err 变成了 Error
      if (data.v === 'initial') {
        return [
          { id: 'item-1', kind: 'Warning', adapter: 'workspaces', description: 'rollback: 不写', severity: 'warning' },
          { id: 'item-err', kind: 'Error', adapter: 'workspaces', description: 'rollback: 阻断项不写', severity: 'error' },
        ];
      }
      return [
        { id: 'item-1', kind: 'Update', adapter: 'workspaces', description: 'apply', severity: 'info' },
        { id: 'item-err', kind: 'Update', adapter: 'workspaces', description: 'apply err', severity: 'info' },
        { id: 'item-2', kind: 'Update', adapter: 'workspaces', description: 'boom', severity: 'info' },
      ];
    },
    async applyItem(item) {
      calls.push({ id: item.id, kind: item.kind });
      if (item.id === 'item-2') return { ok: false, message: 'boom' };
      if (item.kind === 'Warning' || item.kind === 'Error') return { ok: false, message: 'should not be called' };
      return { ok: true };
    },
  };

  await assert.rejects(
    () => applyJsonSectionPayload(
      adapter,
      host,
      'workspaces',
      enc({ v: 'next' }),
      hashBytes(canonicalJsonBytes({ v: 'initial' })),
    ),
    /applyItem failed/,
  );
  assert.equal(
    calls.some((call) => call.kind === 'Warning' || call.kind === 'Error'),
    false,
    `Warning / Error 计划项在任何批次（正向 / 回滚）都不得进 applyItem: ${JSON.stringify(calls)}`,
  );
});
