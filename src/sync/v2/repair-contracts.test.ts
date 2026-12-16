/**
 * T0 契约基线测试：常量表无重复/全覆盖 + 判别联合形状（编译期 `satisfies` / `@ts-expect-error`）。
 *
 * 这些断言不触碰任何运行时代码路径：唯一导入的运行时值是 `repair-contracts.ts` 的三个常量数组。
 * 形状断言全部钉在类型层，`npm run typecheck` / `npm run typecheck:tests` 报错即回归；
 * `node --test` 负责常量表的运行时事实。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  CancelDecision,
  InvalidPathReason,
  LocalObjectObservation,
  ManifestReason,
  ObservationErrorClass,
  TaskSettlement,
  VersionResolution,
} from './repair-contracts.ts'
import {
  INVALID_PATH_REASONS,
  MANIFEST_REASONS,
  OBSERVATION_ERROR_CLASSES,
} from './repair-contracts.ts'

/** 仅用于把类型断言写成可读的编译期检查函数；运行时不产生任何效果。 */
function accepts<T>(_value: T): void {}

/** 缺失成员不为 never 时右侧字面量 `true` 会编译失败，从而在类型层强制全覆盖。 */
type Exhaustive<T extends string, Listed extends readonly T[]> = Exclude<T, Listed[number]> extends never
  ? true
  : false

const manifestReasonsExhaustive: Exhaustive<ManifestReason, typeof MANIFEST_REASONS> = true
const invalidPathReasonsExhaustive: Exhaustive<InvalidPathReason, typeof INVALID_PATH_REASONS> = true
const observationErrorClassesExhaustive: Exhaustive<
  ObservationErrorClass,
  typeof OBSERVATION_ERROR_CLASSES
> = true

function assertNoDuplicates(values: readonly string[], label: string): void {
  assert.equal(new Set(values).size, values.length, `${label} 存在重复成员`)
}

test('常量表无重复且覆盖全部成员', () => {
  assertNoDuplicates(MANIFEST_REASONS, 'MANIFEST_REASONS')
  assert.deepEqual([...MANIFEST_REASONS].sort(), [
    'manifest-bootstrap',
    'remote-object-changed',
    'section-metadata',
    'tombstone-advance',
  ])
  assert.equal(manifestReasonsExhaustive, true)

  assertNoDuplicates(INVALID_PATH_REASONS, 'INVALID_PATH_REASONS')
  assert.deepEqual([...INVALID_PATH_REASONS].sort(), [
    'absolute',
    'backslash',
    'control-char',
    'dot-segment',
    'drive',
    'empty',
    'not-canonical',
    'reserved',
    'too-long',
    'unknown-section',
  ])
  assert.equal(invalidPathReasonsExhaustive, true)

  assertNoDuplicates(OBSERVATION_ERROR_CLASSES, 'OBSERVATION_ERROR_CLASSES')
  assert.deepEqual([...OBSERVATION_ERROR_CLASSES].sort(), [
    'auth',
    'config',
    'corrupt',
    'network',
    'notfound',
    'permission',
    'protocol',
    'timeout',
    'unknown',
  ])
  assert.equal(observationErrorClassesExhaustive, true)
})

/* ------------------------------------------------- LocalObjectObservation 五分支 */

const observationFound = {
  kind: 'found',
  path: 'settings/a.json',
  sectionId: 'settings',
  storage: 'file',
  hash: 'sha256:00',
  size: 12,
} as const satisfies LocalObjectObservation

const observationFoundJson = {
  kind: 'found',
  path: 'providers/a.json',
  sectionId: 'providers',
  storage: 'json-section',
  hash: 'sha256:00',
  size: 12,
} as const satisfies LocalObjectObservation

const observationNotFound = {
  kind: 'not-found',
  path: 'settings/a.json',
  sectionId: 'settings',
} as const satisfies LocalObjectObservation

const observationInaccessible = {
  kind: 'inaccessible',
  path: 'settings/a.json',
  sectionId: 'settings',
  reason: 'permission',
  code: 'EACCES',
} as const satisfies LocalObjectObservation

const observationInaccessibleNoCode = {
  kind: 'inaccessible',
  path: 'settings/a.json',
  sectionId: 'settings',
  reason: 'symlink',
} as const satisfies LocalObjectObservation

const observationInvalidPath = {
  kind: 'invalid-path',
  path: '../escape',
  reason: 'dot-segment',
} as const satisfies LocalObjectObservation

const observationScanFailed = {
  kind: 'scan-failed',
  sectionId: 'settings',
  reason: 'adapter export failed',
} as const satisfies LocalObjectObservation

const observationBranches: readonly LocalObjectObservation[] = [
  observationFound,
  observationFoundJson,
  observationNotFound,
  observationInaccessible,
  observationInaccessibleNoCode,
  observationInvalidPath,
  observationScanFailed,
]

// 负例：每个 @ts-expect-error 都必须真实命中，否则 typecheck 报未使用指令。
// @ts-expect-error found 分支必须带 size
accepts<LocalObjectObservation>({ kind: 'found', path: 'settings/a.json', sectionId: 'settings', storage: 'file', hash: 'sha256:00' })
// @ts-expect-error not-found 分支不接受 hash 字段
accepts<LocalObjectObservation>({ kind: 'not-found', path: 'settings/a.json', sectionId: 'settings', hash: 'sha256:00' })
// @ts-expect-error inaccessible 的 reason 只允许 permission / io / symlink / unknown
accepts<LocalObjectObservation>({ kind: 'inaccessible', path: 'settings/a.json', sectionId: 'settings', reason: 'timeout' })
// @ts-expect-error invalid-path 的 reason 必须是 InvalidPathReason 成员
accepts<LocalObjectObservation>({ kind: 'invalid-path', path: '/tmp/x', reason: 'symlink' })
// @ts-expect-error scan-failed 分支不接受 path 字段
accepts<LocalObjectObservation>({ kind: 'scan-failed', sectionId: 'settings', reason: 'boom', path: 'settings/a.json' })

test('LocalObjectObservation 五个判别分支齐全', () => {
  assert.deepEqual([...new Set(observationBranches.map((observation) => observation.kind))].sort(), [
    'found',
    'inaccessible',
    'invalid-path',
    'not-found',
    'scan-failed',
  ])
  assert.deepEqual(
    observationBranches
      .filter((observation) => observation.kind === 'found')
      .map((observation) => observation.storage)
      .sort(),
    ['file', 'json-section'],
  )
})

/* -------------------------------------------------- VersionResolution 三分支 */

const versionProven = {
  kind: 'proven',
  path: 'settings/a.json',
  hash: 'sha256:00',
  sectionId: 'settings',
  evidence: [{ kind: 'local-snapshot', sourceId: 'snap-1', sectionId: 'settings' }],
} as const satisfies VersionResolution

const versionAbsent = { kind: 'absent' } as const satisfies VersionResolution

const versionUndetermined = {
  kind: 'undetermined',
  reason: 'snapshot unreadable',
  undeterminedSources: ['local-snapshot'],
} as const satisfies VersionResolution

const versionResolutions: readonly VersionResolution[] = [versionProven, versionAbsent, versionUndetermined]

// @ts-expect-error proven 分支必须带 evidence
accepts<VersionResolution>({ kind: 'proven', path: 'settings/a.json', hash: 'sha256:00', sectionId: 'settings' })
// @ts-expect-error absent 分支不接受多余字段
accepts<VersionResolution>({ kind: 'absent', reason: 'x' })
// @ts-expect-error undetermined 分支必须带 undeterminedSources
accepts<VersionResolution>({ kind: 'undetermined', reason: 'unreadable' })
// @ts-expect-error 不存在的联合成员
accepts<VersionResolution>({ kind: 'unknown' })

test('VersionResolution 三个判别分支齐全', () => {
  assert.deepEqual([...new Set(versionResolutions.map((resolution) => resolution.kind))].sort(), [
    'absent',
    'proven',
    'undetermined',
  ])
})

/* ------------------------------------------------------ CancelDecision 六分支 */

const cancelDecisions = [
  { kind: 'not-found', taskId: 'task-1' },
  { kind: 'cancel-recorded', taskId: 'task-1', state: 'queued' },
  { kind: 'cancel-recorded', taskId: 'task-1', state: 'cancelled' },
  { kind: 'abort-signalled', taskId: 'task-1' },
  { kind: 'cancel-requested', taskId: 'task-1' },
  { kind: 'too-late', taskId: 'task-1', phase: 'committing' },
  { kind: 'terminal', taskId: 'task-1', state: 'succeeded' },
] as const satisfies readonly CancelDecision[]

// @ts-expect-error cancel-recorded 的 state 只允许 queued | cancelled
accepts<CancelDecision>({ kind: 'cancel-recorded', taskId: 'task-1', state: 'running' })
// @ts-expect-error too-late 必须带 phase: 'committing'
accepts<CancelDecision>({ kind: 'too-late', taskId: 'task-1' })
// @ts-expect-error terminal 的 state 必须是 SyncTask.state 六值之一（不含 missing）
accepts<CancelDecision>({ kind: 'terminal', taskId: 'task-1', state: 'missing' })
// @ts-expect-error not-found 必须带 taskId
accepts<CancelDecision>({ kind: 'not-found' })

test('CancelDecision 六种 kind 齐全', () => {
  assert.deepEqual([...new Set(cancelDecisions.map((decision) => decision.kind))].sort(), [
    'abort-signalled',
    'cancel-recorded',
    'cancel-requested',
    'not-found',
    'terminal',
    'too-late',
  ])
})

/* ------------------------------------------------------ TaskSettlement 形状 */

const taskSettlements = [
  { taskId: 'task-1', changed: true, state: 'succeeded' },
  { taskId: 'task-1', changed: false, state: 'missing' },
] as const satisfies readonly TaskSettlement[]

// @ts-expect-error state 必须是 SyncTask.state 或 missing
accepts<TaskSettlement>({ taskId: 'task-1', changed: true, state: 'unknown' })
// @ts-expect-error changed 必须是 boolean
accepts<TaskSettlement>({ taskId: 'task-1', changed: 'yes', state: 'succeeded' })
// @ts-expect-error taskId 必填
accepts<TaskSettlement>({ changed: true, state: 'succeeded' })

test('TaskSettlement 既有终态与 missing 均被接受', () => {
  assert.deepEqual(
    taskSettlements.map((settlement) => settlement.state),
    ['succeeded', 'missing'],
  )
})
