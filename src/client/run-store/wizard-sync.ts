/**
 * ImportWizard 受控 rehydrate 与 ConflictCollector 重建（零 `node:` 依赖）。
 */
import type { ImportAnalysis, ImportDecisions, ImportPlan, ImportResult, ItemResolution } from '../../core/types.ts'
import { ConflictCollector } from '../../ui/conflict-view.ts'
import type { ImportWizard } from '../../ui/import-wizard.ts'
import type { ImportLiveState, ImportWizardStep } from './types.ts'

export interface WizardInternals {
  step: ImportWizardStep
  zipPath: string | null
  analysis: ImportAnalysis | null
  plan: ImportPlan | null
  result: ImportResult | null
  rollbackOnError: boolean
  errors: string[]
  decisions: ImportDecisions
  secretInputs: Record<string, string>
  decryptPassword: string
  archiveUnlocked: boolean
  unlockedZipPath: string | null
}

export function writeWizardSnapshot(wizard: ImportWizard, imp: ImportLiveState): void {
  const internals = wizard as unknown as WizardInternals
  internals.step = imp.step
  internals.zipPath = imp.zipPath
  internals.analysis = imp.analysis
  internals.plan = imp.plan
  internals.result = imp.result
  internals.rollbackOnError = imp.rollbackOnError
  internals.errors = [...imp.errors]
  internals.decisions = {
    strategy: imp.conflictStrategy,
    resolutions: { ...imp.conflictResolutions },
    pathMappings: imp.pathMappings.map((m) => ({ ...m, appliesTo: [...m.appliesTo] })),
  }
  internals.secretInputs = {}
  internals.decryptPassword = ''
  internals.archiveUnlocked = false
  internals.unlockedZipPath = null
}

export function rebuildConflictCollector(
  plan: ImportPlan,
  resolutions: Record<string, ItemResolution>,
): ConflictCollector {
  const collector = new ConflictCollector(plan)
  for (const [id, resolution] of Object.entries(resolutions)) {
    collector.resolve(id, resolution)
  }
  return collector
}
