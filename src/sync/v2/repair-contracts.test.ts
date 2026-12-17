/**
 * T0 契约基线测试：常量表无重复/全覆盖 + 判别联合形状（编译期 `satisfies` / `@ts-expect-error`）。
 *
 * 这些断言不触碰任何运行时代码路径：唯一导入的运行时值是 `repair-contracts.ts` 的三个常量数组。
 * 形状断言全部钉在类型层，`npm run typecheck` / `npm run typecheck:tests` 报错即回归；
 * `node --test` 负责常量表的运行时事实。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import type { SectionId } from '../../schema/types.ts'
import type { MutationLockContext, MutationLockPort } from '../../utils/env-lock.ts'
import type {
  ContentHash,
  DeviceId,
  ManifestV2,
  MergeConflictReason,
  ObjectPath,
  SyncTask,
} from './contracts.ts'
import type { LandedObjectRecord } from './coordinator/types.ts'
import type { SyncV2RuntimeIntent } from './engine/runtime.ts'
import * as contracts from './repair-contracts.ts'
import type {
  CancelDecision,
  ConflictResolutionChoice,
  ConflictResolutionIntent,
  ConflictResolverV2,
  ConflictSideRef,
  ConflictTripleRef,
  DeriveRemoteMutationSet,
  InvalidPathReason,
  LocalObjectIndex,
  LocalObjectObservation,
  ManifestReason,
  ObservationError,
  ObservationErrorClass,
  ObservationHandle,
  PendingConflictAction,
  ProviderReadPin,
  QueueLockGuard,
  RemoteMutationSet,
  RemoteObjectMutation,
  RemoteReadView,
  RunCoordinator,
  RunOutcome,
  StoredConflictRecordV2,
  SyncV2LockScope,
  SyncV2QueueControlPort,
  SyncV2TaskQueueExt,
  TaskControlResult,
  TaskOutcome,
  TaskSettlement,
  VersionCatalog,
  VersionEvidence,
  VersionEvidenceKind,
  VersionResolution,
} from './repair-contracts.ts'
import {
  INVALID_PATH_REASONS,
  MANIFEST_REASONS,
  OBSERVATION_ERROR_CLASSES,
} from './repair-contracts.ts'
import type { PersistentTaskQueue } from './state/task-queue.ts'
import type { SyncV2ConflictResolveResult, SyncV2ConflictSummary } from './view-types.ts'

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

/* ============================================ 全量导出形状 / 判别联合会话恰好性 */

/** 编译期精确相等；成员增删、可选性变化或类型漂移都会让右侧 `true` 编译失败。 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/** 判别联合的 kind 集合恰好等于 K（双向 `Exclude` 均为 `never`）。 */
type ExactKinds<U extends { readonly kind: string }, K extends string> = [
  Exclude<U['kind'], K>,
  Exclude<K, U['kind']>,
] extends [never, never]
  ? true
  : false

/**
 * 上述 36 个导出中 33 个类型/类型别名与 3 个常量数组的覆盖清单（常量数组见第一组测试）：
 * LocalObjectIndex 组、VersionCatalog 组、冲突裁决组、锁组、RunCoordinator 组、
 * TaskQueue 组、RemoteMutationSet/DeriveRemoteMutationSet 组、Observation 组、错误通道组。
 * 每条都是 `true satisfies <断言>`：断言失败即编译失败，运行时只断言数组全为 true。
 */
const contractShapeChecks: readonly true[] = [
  // 判别联合恰好性：LocalObjectObservation / VersionResolution / CancelDecision 及其它判别联合。
  true satisfies ExactKinds<
    LocalObjectObservation,
    'found' | 'not-found' | 'inaccessible' | 'invalid-path' | 'scan-failed'
  >,
  true satisfies ExactKinds<VersionResolution, 'proven' | 'absent' | 'undetermined'>,
  true satisfies ExactKinds<
    CancelDecision,
    'not-found' | 'cancel-recorded' | 'abort-signalled' | 'cancel-requested' | 'too-late' | 'terminal'
  >,
  true satisfies ExactKinds<PendingConflictAction, 'apply' | 'reopen' | 'noop'>,
  true satisfies ExactKinds<RunOutcome, 'ran' | 'busy' | 'locked' | 'skipped'>,
  true satisfies ExactKinds<TaskOutcome, 'succeeded' | 'failed'>,
  true satisfies ExactKinds<TaskControlResult, 'ok' | 'not-found' | 'invalid-state'>,
  true satisfies ExactKinds<RemoteObjectMutation, 'put' | 'delete'>,
  true satisfies ExactKinds<ProviderReadPin, 'git-commit' | 'provider-version' | 'version-set'>,

  // 字符串联合与常量表同源。
  true satisfies Equal<InvalidPathReason, (typeof INVALID_PATH_REASONS)[number]>,
  true satisfies Equal<ManifestReason, (typeof MANIFEST_REASONS)[number]>,
  true satisfies Equal<ObservationErrorClass, (typeof OBSERVATION_ERROR_CLASSES)[number]>,
  true satisfies Equal<
    VersionEvidenceKind,
    'local-snapshot' | 'committed-ledger' | 'baseline-manifest' | 'remote-commit-tree'
  >,
  true satisfies Equal<ConflictResolutionChoice, 'keep-local' | 'use-remote' | 'delete'>,
  true satisfies Equal<StoredConflictRecordV2['state'], 'open' | 'resolved-pending'>,
  true satisfies Equal<ObservationHandle['kind'], 'sync-round' | 'diff-preview'>,

  // §1 LocalObjectIndex / VersionCatalog。
  true satisfies Equal<LocalObjectIndex['query'], (path: string) => Promise<LocalObjectObservation>>,
  true satisfies Equal<
    VersionEvidence,
    { readonly kind: VersionEvidenceKind; readonly sourceId: string; readonly sectionId: SectionId }
  >,
  true satisfies Equal<
    VersionCatalog['resolve'],
    (path: ObjectPath, hash: ContentHash) => Promise<VersionResolution>
  >,

  // §2 Conflict resolution。
  true satisfies Equal<
    ConflictSideRef,
    { readonly hash: ContentHash | null; readonly modifiedAt: string | null }
  >,
  true satisfies Equal<
    ConflictTripleRef,
    {
      readonly reason: MergeConflictReason
      readonly ancestor: ConflictSideRef | undefined
      readonly local: ConflictSideRef | undefined
      readonly remote: ConflictSideRef | undefined
    }
  >,
  true satisfies Equal<
    ConflictResolutionIntent,
    {
      readonly choice: ConflictResolutionChoice
      readonly planId: string
      readonly conflictId: string
      readonly recordedTriple: ConflictTripleRef
      readonly requestedAt: string
      readonly requestedBy?: DeviceId
    }
  >,
  true satisfies Equal<StoredConflictRecordV2['schemaVersion'], 2>,
  // ADR-014：可选属主分区（旧记录无该字段；类型级向后兼容）。
  true satisfies Equal<StoredConflictRecordV2['sectionId'], SectionId | undefined>,
  true satisfies Equal<
    NonNullable<StoredConflictRecordV2['superseded']>,
    {
      readonly choice: ConflictResolutionChoice
      readonly planId: string
      readonly at: string
      readonly cause: 'state-changed' | 'new-conflict'
    }
  >,
  true satisfies Equal<keyof ConflictResolverV2, 'list' | 'resolve'>,
  true satisfies Equal<
    ReturnType<ConflictResolverV2['list']>,
    Promise<readonly SyncV2ConflictSummary[]>
  >,
  true satisfies Equal<
    Parameters<ConflictResolverV2['resolve']>[0],
    { readonly path: ObjectPath; readonly choice: ConflictResolutionChoice; readonly planId: string }
  >,
  true satisfies Equal<
    ReturnType<ConflictResolverV2['resolve']>,
    Promise<
      SyncV2ConflictResolveResult & { readonly state: 'pending' | 'converged'; readonly conflictId: string }
    >
  >,

  // §3 Locks。
  true satisfies Equal<keyof SyncV2LockScope, 'runExclusive' | 'stateGuard' | 'port'>,
  true satisfies Equal<SyncV2LockScope['port'], MutationLockPort>,
  true satisfies Equal<
    SyncV2LockScope['runExclusive'],
    <T>(op: string, fn: (ctx: MutationLockContext) => Promise<T>) => Promise<T>
  >,
  true satisfies Equal<
    SyncV2LockScope['stateGuard'],
    <T>(op: string, fn: () => Promise<T>) => Promise<T>
  >,
  true satisfies Equal<QueueLockGuard, <T>(fn: () => Promise<T>) => Promise<T>>,
  true satisfies Equal<keyof SyncV2QueueControlPort, 'requestCancel' | 'setPaused'>,
  true satisfies Equal<
    ReturnType<SyncV2QueueControlPort['requestCancel']>,
    Promise<CancelDecision>
  >,
  true satisfies Equal<
    Parameters<SyncV2QueueControlPort['setPaused']>,
    [taskId: string, paused: boolean]
  >,
  true satisfies Equal<
    ReturnType<SyncV2QueueControlPort['setPaused']>,
    Promise<TaskControlResult>
  >,

  // §4 RunCoordinator。
  true satisfies Equal<
    keyof RunCoordinator,
    'queue' | 'enqueue' | 'runOnce' | 'requestCancel' | 'setPaused' | 'invalidateRuntime' | 'reloadQueue'
  >,
  true satisfies Equal<RunCoordinator['queue'], PersistentTaskQueue>,
  true satisfies Equal<Parameters<RunCoordinator['enqueue']>[0], SyncV2RuntimeIntent>,
  true satisfies Equal<ReturnType<RunCoordinator['enqueue']>, Promise<SyncTask[]>>,
  true satisfies Equal<
    Parameters<RunCoordinator['runOnce']>[0],
    {
      readonly maxTasks?: number
      readonly signal?: AbortSignal
      readonly trigger?: 'manual' | 'auto'
    }
  >,
  true satisfies Equal<ReturnType<RunCoordinator['runOnce']>, Promise<RunOutcome>>,
  true satisfies Equal<
    ReturnType<RunCoordinator['requestCancel']>,
    Promise<CancelDecision>
  >,
  true satisfies Equal<
    ReturnType<RunCoordinator['setPaused']>,
    Promise<TaskControlResult>
  >,
  true satisfies Equal<
    Parameters<RunCoordinator['invalidateRuntime']>[0],
    'credentials-changed' | 'config-changed'
  >,
  true satisfies Equal<ReturnType<RunCoordinator['invalidateRuntime']>, void>,
  true satisfies Equal<ReturnType<RunCoordinator['reloadQueue']>, Promise<void>>,

  // §5 TaskQueue settle / cancel。
  true satisfies Equal<
    Extract<TaskOutcome, { readonly kind: 'failed' }>['error'],
    SyncTask['error']
  >,
  true satisfies Equal<
    TaskSettlement,
    {
      readonly taskId: string
      readonly changed: boolean
      readonly state: SyncTask['state'] | 'missing'
    }
  >,
  true satisfies Equal<keyof SyncV2TaskQueueExt, 'settle' | 'requestCancel' | 'pauseTask'>,
  true satisfies Equal<
    Parameters<SyncV2TaskQueueExt['settle']>,
    [taskId: string, outcome: TaskOutcome | { readonly kind: 'cancelled' }]
  >,
  true satisfies Equal<ReturnType<SyncV2TaskQueueExt['settle']>, Promise<TaskSettlement>>,
  true satisfies Equal<
    ReturnType<SyncV2TaskQueueExt['pauseTask']>,
    Promise<TaskControlResult>
  >,
  true satisfies Equal<
    Extract<TaskControlResult, { readonly kind: 'ok' }>,
    { readonly kind: 'ok'; readonly taskId: string; readonly state: 'queued'; readonly paused: boolean }
  >,
  true satisfies Equal<
    Extract<TaskControlResult, { readonly kind: 'invalid-state' }>['state'],
    SyncTask['state']
  >,

  // §6 RemoteMutationSet + DeriveRemoteMutationSet 精确签名。
  true satisfies Equal<
    keyof RemoteMutationSet,
    | 'groupId'
    | 'sectionId'
    | 'objectMutations'
    | 'tombstonesChanged'
    | 'metadataRequired'
    | 'manifestRequired'
    | 'reasons'
    | 'landed'
  >,
  true satisfies Equal<RemoteMutationSet['objectMutations'], readonly RemoteObjectMutation[]>,
  true satisfies Equal<RemoteMutationSet['reasons'], readonly ManifestReason[]>,
  true satisfies Equal<RemoteMutationSet['landed'], readonly LandedObjectRecord[]>,
  true satisfies Equal<Parameters<DeriveRemoteMutationSet>['length'], 1>,
  true satisfies Equal<
    Parameters<DeriveRemoteMutationSet>[0],
    {
      readonly groupId: string
      readonly sectionId: SectionId
      readonly landed: readonly LandedObjectRecord[]
      readonly observed: ManifestV2 | null
      readonly baseline: ManifestV2 | null
    }
  >,
  true satisfies Equal<ReturnType<DeriveRemoteMutationSet>, RemoteMutationSet>,

  // §7 Observation。
  true satisfies Equal<
    Extract<ProviderReadPin, { readonly kind: 'version-set' }>['versions'],
    Readonly<Record<string, string>>
  >,
  true satisfies Equal<
    keyof ObservationHandle,
    | 'id'
    | 'kind'
    | 'groupId'
    | 'providerId'
    | 'providerIdentity'
    | 'observedAt'
    | 'pin'
    | 'remote'
    | 'tombstones'
    | 'singleUse'
  >,
  true satisfies Equal<ObservationHandle['groupId'], string | null>,
  true satisfies Equal<ObservationHandle['pin'], ProviderReadPin>,
  true satisfies Equal<ObservationHandle['singleUse'], boolean>,

  // §8 错误通道。
  true satisfies Equal<keyof RemoteReadView, 'pin' | 'manifestHash'>,
  true satisfies Equal<RemoteReadView['pin'], ProviderReadPin>,
  true satisfies Equal<RemoteReadView['manifestHash'], string | null>,
  true satisfies Equal<
    ObservationError,
    {
      readonly kind: ObservationErrorClass
      readonly code: string
      readonly retryable: boolean
      readonly detail?: string
    }
  >,
]

/** DeriveRemoteMutationSet 可被一个具体纯函数先实现（签名由类型别名约束）。 */
const deriveContract: DeriveRemoteMutationSet = (input) => ({
  groupId: input.groupId,
  sectionId: input.sectionId,
  objectMutations: [],
  tombstonesChanged: false,
  metadataRequired: false,
  manifestRequired: false,
  reasons: [],
  landed: input.landed,
})

// DeriveRemoteMutationSet 的负例：参数/返回类型不符必须编译失败。
// @ts-expect-error 返回类型不能是 void
accepts<DeriveRemoteMutationSet>(() => {})
// @ts-expect-error 入参 baseline 必须是 ManifestV2 | null（不接受 string）
accepts<DeriveRemoteMutationSet>((_input: { readonly baseline: string }) => deriveContract({ groupId: 'g', sectionId: 'settings', landed: [], observed: null, baseline: null }))

test('全部 33 个类型导出与 3 个常量数组的形状断言均成立', () => {
  assert.equal(contractShapeChecks.length, 73)
  assert.equal(
    contractShapeChecks.every((check) => check === true),
    true,
  )
  assert.equal(typeof deriveContract, 'function')
})

test('运行时导出守卫：模块只导出三个常量数组，不含任何函数值', () => {
  assert.deepEqual(Object.keys(contracts).sort(), [
    'INVALID_PATH_REASONS',
    'MANIFEST_REASONS',
    'OBSERVATION_ERROR_CLASSES',
  ])
  assert.equal('deriveRemoteMutationSet' in contracts, false)
  assert.equal('DeriveRemoteMutationSet' in contracts, false)
  assert.equal(
    Object.values(contracts).every((value) => Array.isArray(value)),
    true,
  )
})
