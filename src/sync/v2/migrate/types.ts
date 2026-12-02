/**
 * v1 → v2 迁移器的类型面（计划 §5：`migrate/` 归 WS-I）。
 *
 * 三条设计前提都有仓库内证据，不是偏好：
 * 1. **v1 只有分区级 hash**（`hashSection`），没有逐对象 hash ⇒ 无法凭 v1 清单推出 v2 `objects`。
 *    `../model/manifest.ts` 的实现头已经写明「迁移必须重新扫描本机内容，本文件不编造对象条目」，
 *    本模块沿用同一裁决。
 * 2. **v1 快照里的文件类分区字节可能已脱敏**（issue #164/#165，`fileSectionRedactions`）⇒ 从快照
 *    字节算出的对象 hash 描述的是「脱敏后的内容」，把它当本机真实内容写进 v2 基线会让脱敏值反流。
 *    因此这类分区一律拒绝生成对象条目，转 `rescanRequired`。
 * 3. **v1 的基线不是共同祖先**（审计 §3 R-05）：它是「本机最后推的那批分区」。迁移必须把这个
 *    出身写进产物（`MigratedBaseline.provenance`）并把 `generation` 置 null 要求 v2 重算，
 *    绝不把它包装成一个看着合法的祖先。
 *
 * 迁移产物 `MigratedStateDoc` 是**一次性交接文档**（schema `dcm-sync-migrated-state`），不是 v2
 * 运行时状态存储 —— WS-A 的 `state/` 层尚未落地，本模块不冒充它。
 */
import type { ManifestV2, ObjectEntry } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';

/** 迁移计划结论：ready = 可执行；up-to-date = 目标已是期望字节（幂等重跑）；其余见 blockers。 */
export type MigrationStatus = 'ready' | 'up-to-date' | 'nothing-to-migrate' | 'blocked';

/** 迁移器自身抛出的错误码（读不出 / 写失败 / 校验失败 / 回滚失败一律带码，不吞）。 */
export type MigrationErrorCode =
  | 'source-unreadable'
  | 'snapshot-unreadable'
  | 'targets-unreadable'
  | 'plan-not-ready'
  | 'write-failed'
  | 'verify-failed'
  | 'rollback-failed';

export class MigrationError extends Error {
  readonly code: MigrationErrorCode;
  readonly detail: string;

  constructor(code: MigrationErrorCode, message: string, detail = '') {
    super(message);
    this.name = 'MigrationError';
    this.code = code;
    this.detail = detail;
  }
}

/* ── v1 本机状态（sync-state.json）──────────────────────────────────────── */

/** 读不出/形状不合法时的原因码；`not-json` 与字段非法必须能分开看。 */
export type V1StateCorruptReason =
  | 'not-json'
  | 'not-object'
  | 'schema-unsupported'
  | 'sections-invalid'
  | 'field-invalid';

/**
 * v1 状态的**四态**读取结果。
 *
 * 为什么不用 v1 `loadSyncState` 的语义（缺失→空、损坏→抛）：迁移器必须把「没有状态」与
 * 「有状态但读不出」分开 —— 前者可以 nothing-to-migrate，后者是 blocker（审计 §3 R-03 同宗）。
 */
export type V1StateRead =
  | { readonly kind: 'missing'; readonly path: string }
  | {
      readonly kind: 'unreadable';
      readonly path: string;
      readonly errno: string;
      readonly detail: string;
    }
  | {
      readonly kind: 'corrupt';
      readonly path: string;
      readonly reason: V1StateCorruptReason;
      readonly detail: string;
      /** 原始字节 hash（诊断/取证用；不含任何内容明文） */
      readonly sha256: string;
      readonly byteLength: number;
    }
  | {
      readonly kind: 'ok';
      readonly path: string;
      readonly sha256: string;
      readonly byteLength: number;
      readonly state: V1NormalizedState;
    };

/** v1 分区级记录（保真 F1：hash + updatedAt）。 */
export interface V1SectionRecord {
  readonly hash: string;
  readonly updatedAt: string | null;
}

/** v1 `pendingMerge`（F6：原样搬运，语义不改写）。 */
export interface V1PendingMerge {
  readonly remoteSnapshotId: string;
  readonly sections: readonly string[];
  readonly since: string | null;
}

/**
 * 归一化后的 v1 本机状态。
 *
 * 归一化只做两件事：① 字段缺失统一成 `null`（不猜值）；② `ancestorId` 按 v1 自身的
 * v2→v3 迁移规则折算（`ancestorId ?? (schemaVersion<3 ? lastSnapshotId : '')` → 空串即 null）。
 * 其余字段**不重新解释**（`sessionUnits`/`deletedSessions` 这类结构原样搬运，见 F5）。
 */
export interface V1NormalizedState {
  readonly schemaVersion: 1 | 2 | 3;
  readonly lastSyncAt: string | null;
  readonly sections: Readonly<Record<string, V1SectionRecord>>;
  readonly transport: { readonly type: string; readonly ref: string } | null;
  readonly lastSnapshotId: string | null;
  readonly ancestorId: string | null;
  readonly deviceId: string | null;
  readonly deviceName: string | null;
  readonly pendingMerge: V1PendingMerge | null;
  readonly unlandedSections: readonly string[] | null;
  readonly applyingSections: readonly string[] | null;
  readonly lastRemoteSections: Readonly<Record<string, string>> | null;
  readonly sessionUnits: unknown;
  readonly deletedSessions: unknown;
}

/* ── v1 快照（本地散文件目录）────────────────────────────────────────────── */

/**
 * 快照目录读取结论；`locked` = 加密且没给密码（不可迁移，绝不猜）。
 *
 * `foreign` = 能读出、但根本不是 v1 同步快照形状的另一代/外来目录（真实机器上
 * `sync/snapshots/` 里混着 `src/core/backup.ts` 的备份快照）。它不是损坏：不迁、不删、
 * 不进目标清单，只记一条 warning，绝不让整次迁移永久 blocked。
 */
export type SnapshotReadStatus = 'ok' | 'missing' | 'unreadable' | 'corrupt' | 'foreign' | 'locked';

/** 一个分区在快照里的可观察事实（不含 home 路径、不含内容明文）。 */
export interface SnapshotSectionFact {
  readonly section: SectionId;
  /** 快照 manifest 声明的分区级 hash（加密快照恒 null：`sections:{}`） */
  readonly declaredHash: string | null;
  /** 条目数：文件类=文件数，外置引用=引用数，JSON 分区=1 */
  readonly entryCount: number;
  /** 是否走内容寻址外置引用（`<section>.blobs.json`） */
  readonly contentAddressed: boolean;
  /** 该分区的声明 hash 是否已核对（JSON 分区=解析后重算；文件类=false：EOL 差异由 git 引入，见 layout 注释 AL-1） */
  readonly hashVerified: boolean;
  /** 被脱敏的路径（`action:'redacted'`；只有路径，没有值） */
  readonly redactedPaths: readonly string[];
  /** 被整文件排除的路径（`action:'excluded'`） */
  readonly excludedPaths: readonly string[];
}

/** 逐文件事实（仅文件类分区；路径是**快照内**相对路径，不是 home 路径）。 */
export interface SnapshotFileFact {
  readonly section: SectionId;
  readonly relativePath: string;
  /** 内容 hash：来源于 `<section>.blobs.json` 的 `blobHash`，或（可选）就地计算的 sha256 hex */
  readonly contentHash: string | null;
  readonly sizeBytes: number | null;
}

export interface MigratedSnapshotFacts {
  readonly dir: string;
  readonly status: SnapshotReadStatus;
  readonly id: string | null;
  readonly createdAt: string | null;
  /** 加密快照（`sections.encrypted.json` 存在；未解密时 sectionFacts 恒空） */
  readonly encrypted: boolean;
  /**
   * F10：密文载荷的 `info`（格式/KDF/盐等**非秘密**参数），原样搬运，绝不丢 ——
   * 下一轮要知道「这份快照是用哪套参数封的」。`data`（密文本体）永不搬进交接文档。
   */
  readonly encryptionInfo: Readonly<Record<string, unknown>> | null;
  /** 快照 manifest 摘要（原样搬运；迁移不改写它） */
  readonly manifest: Readonly<Record<string, unknown>> | null;
  /** 快照声明包含的分区（manifest.sectionIds + 声明 hash 里出现的已知分区） */
  readonly sectionIds: readonly SectionId[];
  /** 快照声明了、但当前分区注册表不认识的分区名（迁移无法接手的未知面） */
  readonly unknownSections: readonly string[];
  readonly sectionFacts: readonly SnapshotSectionFact[];
  readonly files: readonly SnapshotFileFact[];
  readonly detail: string | null;
}

/* ── 迁移产物（v2 交接文档）────────────────────────────────────────────── */

export const MIGRATED_STATE_SCHEMA = 'dcm-sync-migrated-state';
export const MIGRATED_STATE_VERSION = 1;

/**
 * 基线出身（R-05）。
 *
 * - `v1-local-push`：v1 没有祖先副本（`ancestorId` 为空或指向缺失目录）⇒ 这份 baseline 只是
 *   本机最后推的分区集合，**不是**双方共同祖先；v2 首轮必须重新扫描建祖先。
 * - `v1-ancestor-copy`：v1 有祖先副本且目录可读 ⇒ 内容可用作 v2 的祖先输入，但仍需 v2 重算
 *   generation（v1 无该概念）。
 */
export type BaselineProvenance = 'v1-local-push' | 'v1-ancestor-copy';

export interface MigratedBaseline {
  /** v1 `lastSnapshotId`（F2） */
  readonly snapshotId: string | null;
  /** v1 `ancestorId`（F3 折算后） */
  readonly ancestorSnapshotId: string | null;
  /** 分区 hash 表（F1） */
  readonly sections: Readonly<Record<string, V1SectionRecord>>;
  readonly provenance: BaselineProvenance;
  /** R-11：v1 无 generation ⇒ 恒 null，v2 首轮重算，禁止默认填 1 */
  readonly generation: null;
  readonly ancestorGeneration: null;
}

/** 迁移产物里的快照条目（远端/本地快照的身份与分区声明，不含内容明文）。 */
export interface MigratedSnapshotRef {
  readonly dir: string;
  readonly id: string;
  readonly createdAt: string;
  readonly encrypted: boolean;
  /** F10：加密快照的非秘密参数（`encrypted:false` 时为 null）；密文本体永不进交接文档 */
  readonly encryptionInfo: Readonly<Record<string, unknown>> | null;
  readonly sectionHashes: Readonly<Record<string, string>>;
}

export interface MigratedStateDoc {
  readonly schema: typeof MIGRATED_STATE_SCHEMA;
  readonly schemaVersion: typeof MIGRATED_STATE_VERSION;
  readonly generatedAt: string;
  readonly source: {
    readonly statePath: string;
    readonly stateSha256: string;
    readonly v1SchemaVersion: 1 | 2 | 3;
    readonly syncDir: string;
  };
  readonly device: {
    readonly deviceId: string | null;
    readonly deviceName: string | null;
  };
  readonly baseline: MigratedBaseline | null;
  readonly lastRemoteSections: Readonly<Record<string, string>> | null;
  readonly pendingMerge: V1PendingMerge | null;
  readonly unlandedSections: readonly string[];
  readonly applyingSections: readonly string[] | null;
  readonly lastSyncAt: string | null;
  /** F5：原文搬运，不归一化（v1 自身结构，迁移层无权改写） */
  readonly sessionUnits: unknown;
  readonly deletedSessions: unknown;
  /** v1 `transport{type,ref}` 原样（通道身份，供 v2 对账；不参与 sync 语义） */
  readonly legacyTransport: { readonly type: string; readonly ref: string } | null;
  /** R-13：v1 无文件墓碑 ⇒ 显式空数组（省略字段会被读成「未知」，不是「确知为空」） */
  readonly tombstones: readonly never[];
  readonly snapshots: readonly MigratedSnapshotRef[];
  readonly requiresRescan: readonly RescanRequirement[];
  readonly warnings: readonly MigrationWarning[];
}

/* ── 诊断：blockers / warnings / rescan ─────────────────────────────────── */

export type MigrationBlockerReason =
  | 'state-unreadable'
  | 'state-corrupt'
  | 'snapshot-unreadable'
  | 'snapshot-corrupt'
  | 'snapshot-encrypted-locked'
  | 'target-conflict'
  | 'unknown-section';

export interface MigrationBlocker {
  readonly reason: MigrationBlockerReason;
  readonly path: string | null;
  readonly detail: string;
}

export type MigrationWarningCode =
  | 'baseline-is-local-push'
  | 'ancestor-copy-missing'
  | 'generation-unknown'
  | 'tombstones-empty'
  | 'pending-merge-preserved'
  | 'unlanded-preserved'
  | 'channel-settings-left-in-place'
  | 'snapshot-redacted'
  | 'snapshot-foreign-generation';

export interface MigrationWarning {
  readonly code: MigrationWarningCode;
  readonly section: SectionId | null;
  readonly detail: string;
}

/**
 * 为什么某个分区不能进 v2 清单，需要 v2 首轮重扫。
 *
 * 这不是「以后再说」，而是本轮就如实记账：迁移产物里写清哪些面没被覆盖。
 */
export type RescanReason =
  | 'no-object-level-hash'
  | 'encrypted-without-password'
  | 'redaction-may-alter-bytes'
  | 'home-base-unknown'
  | 'snapshot-missing'
  | 'manifest-identity-missing';

export interface RescanRequirement {
  readonly section: SectionId | null;
  readonly reason: RescanReason;
  readonly detail: string;
}

/* ── 计划与执行 ─────────────────────────────────────────────────────────── */

/** 从快照事实生成清单的结论（`manifest: null` 必有 `skipped` 说明）。 */
export interface ManifestSourceResult {
  readonly manifest: ManifestV2 | null;
  readonly objects: readonly ObjectEntry[];
  readonly skipped: readonly RescanRequirement[];
  readonly sourceSnapshotId: string | null;
}

/** 一个待写目标：path + 期望字节（plan 阶段就在内存里算好，执行只是落盘）。 */
export interface MigrationTarget {
  readonly path: string;
  readonly bytes: Uint8Array;
  /** plan 阶段探测：执行前该路径是否已存在 */
  readonly existedBefore: boolean;
  /** plan 阶段探测：已存在且字节与期望完全相同 ⇒ 幂等重跑 */
  readonly identicalBefore: boolean;
}

export interface MigrationPlan {
  readonly status: MigrationStatus;
  readonly takenAt: string;
  readonly syncDir: string;
  /** v1 状态的四态读取结果（原样带出，不折算） */
  readonly state: V1StateRead;
  readonly snapshots: readonly MigratedSnapshotFacts[];
  /** 迁移产物；`status !== 'ready'` 时可能为 null（读不出就别写半成品） */
  readonly doc: MigratedStateDoc | null;
  readonly targets: readonly MigrationTarget[];
  /** v2 清单落点；null = 本计划不产出清单（原因见 rescanRequired） */
  readonly manifestPath: string | null;
  readonly blockers: readonly MigrationBlocker[];
  readonly warnings: readonly MigrationWarning[];
  readonly rescanRequired: readonly RescanRequirement[];
}

export interface MigrationCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

export type MigrationRunStatus = 'applied' | 'rolled-back' | 'failed';

export interface MigrationRunResult {
  readonly status: MigrationRunStatus;
  readonly txId: string;
  readonly written: readonly string[];
  readonly restored: readonly string[];
  readonly checks: readonly MigrationCheck[];
  readonly error: string | null;
}

export interface MigrationRollbackResult {
  readonly txId: string;
  readonly ok: boolean;
  readonly restored: readonly string[];
  readonly checks: readonly MigrationCheck[];
  readonly error: string | null;
}

/** 执行结果的自检报告（`verifyMigration`）：逐项 PASS/FAIL，不给一个笼统的 ok。 */
export interface MigrationVerifyReport {
  readonly ok: boolean;
  readonly checks: readonly MigrationCheck[];
}
