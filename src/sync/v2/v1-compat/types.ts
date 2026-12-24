/**
 * v1 快照事实与 v2 清单生成共用的只读类型。
 *
 * 只保留生产读取方（`v1-snapshots.ts`、`manifest-build.ts` 及其调用方）实际使用的形状；
 * v1→v2 自动迁移的交接文档/计划/执行类型随迁移器一并移除。
 */
import type { ManifestV2, ObjectEntry } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';

/**
 * 快照读取结论。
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

/** 从快照事实生成清单的结论（`manifest: null` 必有 `skipped` 说明）。 */
export interface ManifestSourceResult {
  readonly manifest: ManifestV2 | null;
  readonly objects: readonly ObjectEntry[];
  readonly skipped: readonly RescanRequirement[];
  readonly sourceSnapshotId: string | null;
}
