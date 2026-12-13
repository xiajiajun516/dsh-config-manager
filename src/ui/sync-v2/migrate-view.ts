/**
 * Sync v1 → v2 迁移向导纯视图模型（Phase 3，无 React/DOM 依赖）。
 *
 * 把 `MigrationPlan` 的 blockers / warnings / rescanRequired 映射为可执行的引导动作，
 * 让用户在 `blocked` 或存在 `pendingMerge` 时知道下一步该点什么，而不是面对冷冰冰的机器码。
 */
import type { MigrationBlockerReason, MigrationPlan, MigrationStatus, MigrationWarningCode } from '../../sync/v2/migrate/types.ts';

export type MigrationWizardAction =
  | 'execute-migration'
  | 'resolve-v1-pending-merge'
  | 'reset-corrupt-state'
  | 'upgrade-plugin-first'
  | 'provide-encryption-password'
  | 'none';

export interface MigrationBlockerItemView {
  readonly reason: MigrationBlockerReason;
  readonly path: string | null;
  readonly detail: string;
  readonly recommendedAction: MigrationWizardAction;
}

export interface MigrationWarningItemView {
  readonly code: MigrationWarningCode;
  readonly section: string | null;
  readonly detail: string;
  readonly recommendedAction: MigrationWizardAction;
}

export interface MigrationWizardView {
  readonly status: MigrationStatus;
  readonly planId: string;
  readonly canExecute: boolean;
  readonly canResetCorrupt: boolean;
  readonly hasPendingMergeWarning: boolean;
  readonly rescanCount: number;
  readonly blockers: readonly MigrationBlockerItemView[];
  readonly warnings: readonly MigrationWarningItemView[];
}

function actionForBlocker(reason: MigrationBlockerReason): MigrationWizardAction {
  switch (reason) {
    case 'state-corrupt':
    case 'state-unreadable':
    case 'target-conflict':
      return 'reset-corrupt-state';
    case 'snapshot-encrypted-locked':
      return 'provide-encryption-password';
    case 'unknown-section':
      return 'upgrade-plugin-first';
    case 'snapshot-corrupt':
    case 'snapshot-unreadable':
      return 'reset-corrupt-state';
  }
}

function actionForWarning(code: MigrationWarningCode): MigrationWizardAction {
  if (code === 'pending-merge-preserved') return 'resolve-v1-pending-merge';
  return 'none';
}

/** 把三段式迁移计划投影为向导视图模型。 */
export function projectMigrationWizardView(plan: MigrationPlan, planId: string): MigrationWizardView {
  const blockers: MigrationBlockerItemView[] = plan.blockers.map((b) => ({
    reason: b.reason,
    path: b.path,
    detail: b.detail,
    recommendedAction: actionForBlocker(b.reason),
  }));
  const warnings: MigrationWarningItemView[] = plan.warnings.map((w) => ({
    code: w.code,
    section: w.section,
    detail: w.detail,
    recommendedAction: actionForWarning(w.code),
  }));
  const canResetCorrupt = blockers.some((b) => b.recommendedAction === 'reset-corrupt-state');
  const hasPendingMergeWarning = warnings.some((w) => w.code === 'pending-merge-preserved');

  return {
    status: plan.status,
    planId,
    canExecute: plan.status === 'ready' && blockers.length === 0,
    canResetCorrupt,
    hasPendingMergeWarning,
    rescanCount: plan.rescanRequired.length,
    blockers,
    warnings,
  };
}
