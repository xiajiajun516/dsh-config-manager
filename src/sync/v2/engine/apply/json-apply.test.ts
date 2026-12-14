import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkspacesAdapter } from '../../../../adapters/workspaces.ts';
import { makeContext } from '../../../../adapters/test-helpers.ts';
import type { ConfigAdapter, HostContext, ImportContext, PlanItem } from '../../../../core/types.ts';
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
