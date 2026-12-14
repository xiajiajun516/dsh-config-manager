import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeObject, createDefaultHandlerChain } from '../merge.ts';
import {
  PLUGINS_JSON_HANDLER_ID,
  WORKSPACES_JSON_HANDLER_ID,
  createPluginsJsonHandler,
  createWorkspacesJsonHandler,
} from './section-json.ts';
import type { MergeConflictBundle } from './conflict.ts';

const enc = (obj: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(obj, null, 2) + '\n');
const dec = (bytes: Uint8Array): Record<string, unknown> => JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;

test('handler chain routes workspaces.json and plugins.json to dedicated semantic handlers', () => {
  const chain = createDefaultHandlerChain();
  const pick = (path: string): string | undefined => chain.find((h) => h.canHandle(path))?.id;
  assert.equal(pick('workspaces/workspaces.json'), WORKSPACES_JSON_HANDLER_ID);
  assert.equal(pick('plugins/plugins.json'), PLUGINS_JSON_HANDLER_ID);
  assert.equal(pick('config/settings.json'), 'json-deep');
});

test('workspaces-json (#180): concurrent edits to archivedSessionIds, pinnedSessionIds, and sessionIds merge by union', async () => {
  const handler = createWorkspacesJsonHandler();
  const base = enc({
    version: 1,
    workspaces: [{ id: 'w1', path: 'D:/a', title: 'A', sessionIds: ['s1'] }],
    archivedSessionIds: ['s1'],
    pinnedSessionIds: ['s2'],
  });
  const local = enc({
    version: 1,
    workspaces: [{ id: 'w1', path: 'D:/a', title: 'A', sessionIds: ['s1', 's9'] }],
    archivedSessionIds: ['s1', 's9'],
    pinnedSessionIds: ['s2', 's3'],
  });
  const remote = enc({
    version: 1,
    workspaces: [{ id: 'w1', path: 'D:/a', title: 'A', sessionIds: ['s1', 's7', 's8'] }],
    archivedSessionIds: ['s1', 's7', 's8'],
    pinnedSessionIds: ['s2', 's4'],
  });

  const outcome = await handler.merge({ path: 'workspaces/workspaces.json', base, local, remote });
  assert.equal(outcome.kind, 'merged');
  if (outcome.kind !== 'merged') return;
  const merged = dec(outcome.bytes);
  assert.deepEqual(merged['archivedSessionIds'], ['s1', 's9', 's7', 's8']);
  assert.deepEqual(merged['pinnedSessionIds'], ['s2', 's3', 's4']);
  const ws = merged['workspaces'] as Array<{ sessionIds: string[] }>;
  assert.deepEqual(ws[0]?.sessionIds, ['s1', 's9', 's7', 's8']);
});

test('workspaces-json (#180): absent archive/pin fields stay absent and title conflict reports json-field', async () => {
  const handler = createWorkspacesJsonHandler();
  const base = enc({ version: 1, workspaces: [{ id: 'w1', path: 'D:/a', title: 'Base', sessionIds: [] }] });
  const local = enc({ version: 1, workspaces: [{ id: 'w1', path: 'D:/a', title: 'Local', sessionIds: [] }] });
  const remote = enc({ version: 1, workspaces: [{ id: 'w1', path: 'D:/a', title: 'Remote', sessionIds: [] }] });

  const conflict = await handler.merge({ path: 'workspaces/workspaces.json', base, local, remote });
  assert.equal(conflict.kind, 'conflict');
  if (conflict.kind !== 'conflict') return;
  const bundle = conflict.detail as MergeConflictBundle;
  assert.deepEqual(bundle.conflicts[0]?.location, { kind: 'json-field', jsonPath: '$.workspaces.w1.title' });

  const clean = await handler.merge({
    path: 'workspaces/workspaces.json',
    base,
    local: enc({ version: 1, workspaces: [{ id: 'w1', path: 'D:/a', title: 'Base', sessionIds: ['s1'] }] }),
    remote: enc({ version: 1, workspaces: [{ id: 'w1', path: 'D:/a', title: 'Base', sessionIds: ['s2'] }] }),
  });
  assert.equal(clean.kind, 'merged');
  if (clean.kind !== 'merged') return;
  const merged = dec(clean.bytes);
  assert.equal('archivedSessionIds' in merged, false);
  assert.equal('pinnedSessionIds' in merged, false);
});

test('plugins-json (#178): remote deletion + local add merges according to deletePlugins and protects selfPluginName', async () => {
  const base = enc({
    version: 1,
    plugins: [
      { name: 'plugin-x', version: '1.0.0', enabled: true },
      { name: 'dsh-config-manager', version: '0.13.0', enabled: true },
    ],
    patch: [],
  });
  const local = enc({
    version: 1,
    plugins: [
      { name: 'plugin-x', version: '1.0.0', enabled: true },
      { name: 'plugin-y', version: '2.0.0', enabled: true },
      { name: 'dsh-config-manager', version: '0.13.0', enabled: true },
    ],
    patch: [],
  });
  // remote deleted plugin-x and self
  const remote = enc({
    version: 1,
    plugins: [],
    patch: [],
  });

  const keepOutcome = await mergeObject(
    { path: 'plugins/plugins.json', base, local, remote },
    createDefaultHandlerChain({ pluginsMergeHooks: { deletePlugins: false, selfPluginName: 'dsh-config-manager' } }),
  );
  assert.equal(keepOutcome.outcome.kind, 'merged');
  if (keepOutcome.outcome.kind === 'merged') {
    const names = (dec(keepOutcome.outcome.bytes)['plugins'] as Array<{ name: string }>).map((p) => p.name);
    assert.deepEqual(names, ['plugin-x', 'plugin-y', 'dsh-config-manager']);
  }

  const deleteOutcome = await createPluginsJsonHandler({
    deletePlugins: true,
    selfPluginName: 'dsh-config-manager',
  }).merge({ path: 'plugins/plugins.json', base, local, remote });
  assert.equal(deleteOutcome.kind, 'merged');
  if (deleteOutcome.kind === 'merged') {
    const names = (dec(deleteOutcome.bytes)['plugins'] as Array<{ name: string }>).map((p) => p.name);
    assert.deepEqual(names, ['plugin-y', 'dsh-config-manager']);
  }
});
