import assert from 'node:assert/strict';
import test from 'node:test';
import type { MigrationPlan } from '../../sync/v2/migrate/types.ts';
import { projectMigrationWizardView } from './migrate-view.ts';

function stubPlan(overrides: Partial<MigrationPlan>): MigrationPlan {
  return {
    status: 'ready',
    takenAt: '2026-12-13T00:00:00.000Z',
    syncDir: '/tmp/sync',
    state: { kind: 'missing', path: '/tmp/sync/sync-state.json' },
    snapshots: [],
    doc: null,
    targets: [],
    manifestPath: null,
    blockers: [],
    warnings: [],
    rescanRequired: [],
    ...overrides,
  };
}

test('Phase 3：ready 计划允许执行，带 pendingMerge 告警时提示先去 v1 裁决', () => {
  const view = projectMigrationWizardView(
    stubPlan({
      status: 'ready',
      warnings: [{ code: 'pending-merge-preserved', section: null, detail: 'unresolved merge' }],
      rescanRequired: [{ section: 'settings', reason: 'no-object-level-hash', detail: 'rescan' }],
    }),
    'abcd1234abcd1234',
  );
  assert.equal(view.canExecute, true);
  assert.equal(view.canResetCorrupt, false);
  assert.equal(view.hasPendingMergeWarning, true);
  assert.equal(view.rescanCount, 1);
  assert.equal(view.warnings[0]?.recommendedAction, 'resolve-v1-pending-merge');
});

test('Phase 3：state-corrupt / target-conflict 阻塞时给出 reset-corrupt-state 出口', () => {
  const view = projectMigrationWizardView(
    stubPlan({
      status: 'blocked',
      blockers: [
        { reason: 'state-corrupt', path: '/tmp/sync/sync-state.json', detail: 'bad json' },
        { reason: 'unknown-section', path: '/tmp/sync/snapshots/s1', detail: 'foo' },
      ],
    }),
    '0000111122223333',
  );
  assert.equal(view.canExecute, false);
  assert.equal(view.canResetCorrupt, true);
  assert.equal(view.blockers[0]?.recommendedAction, 'reset-corrupt-state');
  assert.equal(view.blockers[1]?.recommendedAction, 'upgrade-plugin-first');
});
