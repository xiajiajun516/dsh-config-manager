/**
 * RunStore 轮询结果收敛（settled / gone）纯 patch 构造器（零 `node:` 依赖）。
 */
import type { RestoreReport } from '../../core/restore.ts'
import type { RunKind, RunState } from '../../core/run-registry.ts'
import type { ImportResult } from '../../core/types.ts'
import type { Manifest } from '../../schema/types.ts'
import type { ExportRunResult } from '../../ui/export-flow.ts'
import { liveUiT } from '../../ui/i18n.ts'
import type { ImportWizard } from '../../ui/import-wizard.ts'
import { renderExportReport } from '../../ui/report.ts'
import type { ImportLiveState, ImportWizardStep, StorePatch } from './types.ts'
import { writeWizardSnapshot, type WizardInternals } from './wizard-sync.ts'

export function buildSettledPatch(
  kind: RunKind,
  state: RunState,
  currentImport: ImportLiveState,
  wizard: ImportWizard | null,
): StorePatch {
  if (kind === 'export') {
    const result = state.result as
      | { zipPath: string; manifest: Manifest; report: ExportRunResult['report'] }
      | undefined
    if (state.status === 'done' && result !== undefined && typeof result.zipPath === 'string') {
      return {
        export: {
          running: false,
          progress: { stage: 'done', step: 1, total: 1 },
          result: { ...result, text: renderExportReport(result.report, liveUiT) },
          downloaded: false,
        },
      }
    }
    return {
      export: {
        running: false,
        progress: null,
        result: null,
        downloaded: false,
        error: state.error ?? liveUiT('run.exportUnavailable'),
      },
    }
  }
  if (kind === 'restore') {
    const result = state.result as RestoreReport | undefined
    if (state.status === 'done' && result !== undefined && typeof result === 'object') {
      return { snapshots: { running: false, report: result, actionError: null } }
    }
    return { snapshots: { running: false, actionError: state.error ?? liveUiT('run.restoreUnavailable') } }
  }
  if (kind === 'recovery') {
    return { recovery: { running: false, actionError: state.error ?? null } }
  }
  const result = state.result as ImportResult | undefined
  if (state.status === 'done' && result !== undefined && typeof result === 'object') {
    if (wizard !== null) {
      const imp: ImportLiveState = {
        ...currentImport,
        step: 'result',
        result,
        secretInputs: {},
        decryptPassword: '',
        decryptRefs: [],
        conflictCollector: null,
      }
      writeWizardSnapshot(wizard, imp)
    }
    return {
      import: {
        step: 'result',
        result,
        running: false,
        progress: { stage: 'done', step: 1, total: 1 },
        error: null,
      },
    }
  }
  let stepAfterFailure: ImportWizardStep = 'preview'
  if (wizard !== null) {
    const restored = wizard.snapshot().step
    if (restored !== 'importing') stepAfterFailure = restored
    const internals = wizard as unknown as WizardInternals
    internals.errors = [...internals.errors, state.error ?? liveUiT('report.importFailed')]
  }
  return {
    import: {
      step: stepAfterFailure,
      running: false,
      progress: null,
      error: state.error ?? liveUiT('report.importFailed'),
      errors: [...currentImport.errors, state.error ?? liveUiT('report.importFailed')],
    },
  }
}

export function buildGonePatch(kind: RunKind, wizard: ImportWizard | null): StorePatch {
  if (kind === 'export') {
    return { export: { running: false, progress: null, runId: null, error: liveUiT('run.progressLost') } }
  }
  if (kind === 'restore') {
    return { snapshots: { running: false, actionError: liveUiT('run.restoreProgressLost') } }
  }
  if (kind === 'recovery') {
    return { recovery: { running: false, actionError: liveUiT('run.restoreProgressLost') } }
  }
  wizard?.reset()
  return {
    import: {
      running: false,
      progress: null,
      runId: null,
      step: 'select',
      phase: 'preview',
      conflictCollector: null,
      selectedFileName: null,
      selectedSize: null,
      errors: [],
      error: liveUiT('run.progressLost'),
    },
  }
}
