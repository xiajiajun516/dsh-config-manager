/**
 * m-sync-flow：写基线的唯一实现（本地祖先副本 + sync-state）。
 *
 * 为什么单独成模块：这段逻辑是「祖先副本布局 + 远端指针 + 每分区 hash + 裁剪」的完整落盘决策，
 * 不需要引擎的任何其他状态（只吃快照目录、通道身份与时间）；留在 SyncEngine 里会顶穿体量棘轮。
 *
 * **两个 id 语义严格分开（P0-7），不要再混用同一个字段**：
 * - `snapshotId`：本次基线的**本地**快照对象 id，同时是本地祖先副本的目录名（写入 `ancestorId`）；
 * - `opts.remoteSnapshotId`：该基线在**远端**对应的快照 id（写入 `lastSnapshotId`）。缺省 = snapshotId
 *   （push 路径两者天然相同）；合并/应用路径**必须显式传**，否则 lastSnapshotId 会退化成「一个远端
 *   并不存在的本地 id」→ hasNewRemoteSnapshot() 恒判「远端有新生」，每轮白跑 list + download + merge。
 *   传入 `''` 表示「远端 id 未知」——宁可留空，也不要把本地 id 冒充成远端 id。
 *
 * **issue #140 / G-44（C 组更新）**：`opts.remoteSections` 是**远端观测**（远端快照自己携带的分区哈希），
 * 与传入的 `sections`（本机观测，用来算 hasLocalChanges 的基线）是两个不同来源。
 * `push()` 传入刚上传的明文分区哈希；`merge() -> applyMergePlan()` 在非加密且指针前进时也必须传入
 * 本次合并所用远端快照的 `remoteSections`（而不是由 `landed` 本机观测推导，否则既违反 G-44，缺传又会
 * 触发下方指针变更分支清掉 `lastRemoteSections` 导致退化回 id 比较）。
 * 早先的事故正是「一参两用」：拿本机 hash 当远端现状，判定就永远自洽、永远看不出远端真的变了。
 */
import type { FileSectionSecretManifestEntry, Platform, SectionData, SectionId } from '../schema/types.ts';
import type { MsgFunc } from '../core/messages.ts';
import { CURRENT_SCHEMA_VERSION } from '../schema/versions.ts';
import { DEFAULT_ANCESTOR_KEEP, pruneAncestors, writeAncestor, writeEncryptedAncestor } from './ancestor.ts';
import type { SnapshotFs } from './fs.ts';
import { encryptSectionsPayload } from './snapshot-crypto.ts';
import { hashSection } from './sync-state.ts';
import { updateSyncStateKeys } from './state-writes.ts';
import type { MutableStateKeys } from './state-writes.ts';
import type { PendingMerge, SectionHashes, SyncSectionState } from './sync-state.ts';
import type { SyncSnapshot } from './transport.ts';

export interface RecordBaselineOptions {
  writeAncestor?: boolean;
  /** 提供即把祖先副本写成**密文**（密码仅本次内存使用；issue #107） */
  ancestorPassword?: string;
  remoteSnapshotId?: string;
  /** 保留当前祖先副本与 ancestorId（缺省 false = 既有行为逐字不变） */
  preserveAncestor?: boolean;
  /** 待裁决冲突记录：null = 清除；缺省 = 不动该字段 */
  pendingMerge?: PendingMerge | null;
  /** P1-5：本轮**实际带走**的会话单元（提供即覆盖；缺省 = 保留原记录） */
  sessionUnits?: string[];
  /** P1-5：本轮累积的删除墓碑（提供即覆盖；缺省 = 保留原记录） */
  deletedSessions?: string[];
  /**
   * issue #140：本次基线对应的**远端观测**（远端快照实际携带的分区哈希，G-44）。
   *
   * - 提供且非空 ⇒ 原样记录（只允许来自「真的看到了远端 sections」的调用点）；
   * - 提供但为空（加密快照）或未提供 ⇒ 指针若发生变化则**删除**既有观测（未知 ⇒ 判定回落 id）；
   * - 指针未变（preserveAncestor 的待裁决冲突）⇒ 保留既有观测（远端没动，观测仍成立）。
   * 绝不允许由传入的 `sections`（本机观测）推导。
   */
  remoteSections?: SectionHashes;
  /**
   * 写新祖先副本目录时使用的载荷（缺省 = `sections`）。
   * 冲突扣下只推送非冲突分区时，新远端快照带了远端版本，但本机新祖先副本仍需保留被扣/未应用
   * 分区的共同祖先内容，后续预览/三方合并才不会退化成「无祖先」。
   */
  ancestorSections?: Partial<Record<SectionId, SectionData>>;
  /**
   * issue #168：本地祖先副本 manifest 里的凭据处理清单（缺省 = **未知**，不写该字段）。
   *
   * 为什么必须由调用方传入而不是这里现算：这份清单描述的是**快照源机**在文件类分区里做了什么，
   * 本机算不出来（字节已经被剥过，痕迹只剩清单本身）。缺省不写 = 加密快照 / 旧快照 / 未知，
   * 绝不写空数组冒充「源机没脱敏过任何文件」。
   */
  fileSectionRedactions?: FileSectionSecretManifestEntry[];
}

/** 落盘所需的环境（引擎逐字段透传；此处不持有引擎实例）。 */
export interface RecordBaselineEnv {
  fsx: SnapshotFs;
  stateDir: string;
  localSnapshotsDir?: string;
  dshVersion: string;
  platform: Platform;
  transport: { type: string; ref: string };
  now: () => Date;
  msg: MsgFunc;
}

export interface RecordBaselineInput {
  snapshotId: string;
  /** 基线**恒为明文**（加密快照的基线 hash 也用明文算，供 hasLocalChanges 比较）。 */
  sections: Partial<Record<SectionId, SectionData>>;
  nowIso?: string;
  opts?: RecordBaselineOptions;
  env: RecordBaselineEnv;
}

/**
 * 从分区表里剥掉一个分区（返回新对象，绝不改入参）。
 *
 * attachments 是内容寻址伴随分区：它的「基线」是 `sync-state.sections.attachments.hash`
 * （本函数末尾按**未剥离**的 `sections` 逐分区 upsert 写），但**祖先副本里绝不能留它** ——
 * 三方合并对 attachments 没有祖先语义（merge.ts 的 ⓠ 段固定传 `ancestor=undefined`），
 * 留着只会让下一次 merge 读到一份「看起来有祖先」的目录，并把最大的分区在本地复制一份。
 */
function omitSection(
  sections: Partial<Record<SectionId, SectionData>>,
  drop: SectionId,
): Partial<Record<SectionId, SectionData>> {
  const out: Partial<Record<SectionId, SectionData>> = {};
  for (const [sid, data] of Object.entries(sections)) {
    if (sid === drop) continue;
    out[sid as SectionId] = data as SectionData;
  }
  return out;
}

export async function recordBaseline(input: RecordBaselineInput): Promise<void> {
  const { snapshotId, sections, env } = input;
  const opts = input.opts ?? {};
  const ts = input.nowIso ?? env.now().toISOString();
  const preserveAncestor = opts.preserveAncestor === true;
  const ancestorPassword = opts.ancestorPassword;
  const encryptedAncestor = ancestorPassword !== undefined && ancestorPassword !== '';
  const writesAncestorCopy = !preserveAncestor && env.localSnapshotsDir !== undefined && opts.writeAncestor !== false;
  // 祖先副本的分区表**唯一取值点**（计划 D6）：attachments 恒被剥离。
  // manifest.sectionIds / 密文载荷 / 明文散文件三处都只读这一个变量 —— 分开算必然出现
  // 「manifest 说没这个分区、目录里却留了字节」的半剥离形态。
  const ancestorSections = omitSection(opts.ancestorSections ?? sections, 'attachments');

  // 1) 写本地祖先副本（如有 localSnapshotsDir）。
  //    ancestorPassword 提供 → 落**密文**祖先副本（issue #107：加密通道也能做三方合并）；
  //    否则落明文散文件布局（既有行为逐字不变）。
  if (writesAncestorCopy && env.localSnapshotsDir !== undefined) {
    const manifest: SyncSnapshot['manifest'] = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      dshVersion: env.dshVersion,
      platform: env.platform,
      sectionIds: Object.keys(ancestorSections) as SectionId[],
      containsSecrets: false,
      // 记录触发通道（git/webdav），供同步历史展示「由哪个通道触发」
      transport: env.transport.type,
      ...(encryptedAncestor ? { encrypted: true } : {}),
      // issue #168：源机清单原样跟着祖先副本走（缺省不写 = 未知）。这里此前整份重建 manifest，
      // 于是「为什么这个文件是空的」这条唯一线索在本机副本上被抹掉。
      // 密文祖先副本**不写**（与 `docs/contracts/bundle-format-v1.md` 同一口径：manifest 是明文，
      // 列出文件名本身就等于泄露「哪些文件带凭据」）—— 宁可未知，也不做一个会泄密的注释。
      ...(!encryptedAncestor && opts.fileSectionRedactions !== undefined
        ? { fileSectionRedactions: opts.fileSectionRedactions }
        : {}),
    };
    if (encryptedAncestor) {
      const encryptedSections = await encryptSectionsPayload(ancestorSections, ancestorPassword);
      await writeEncryptedAncestor(env.localSnapshotsDir, { id: snapshotId, createdAt: ts, manifest, sections: encryptedSections }, env.fsx);
    } else {
      await writeAncestor(env.localSnapshotsDir, { id: snapshotId, createdAt: ts, manifest, sections: ancestorSections }, env.fsx);
    }
  }

  // 2) 更新 sync-state：远端指针 + 本地祖先目录名 + 每分区 hash/updatedAt + lastSyncAt + transport
  //
  //    写入走 `state-writes.ts` 的定向写（A-3 同族）：**链内重读**盘面后只覆盖本函数负责的键，
  //    `sections` 只做**条目级 upsert** —— 本轮只观测到 `input.sections` 里那几个分区，
  //    调用方（以及本函数开头）手里的快照都不是「整份基线现状」，拿它整份替换就会把另一股写者
  //    这期间记下的分区基线抹掉（抹掉 = 那个分区下一轮退化成「无基线 → 整分区重算/冲突」）。
  const entries: Partial<Record<SectionId, SyncSectionState>> = {};
  for (const [sid, data] of Object.entries(sections)) {
    entries[sid as SectionId] = { hash: hashSection(data as SectionData), updatedAt: ts };
  }
  await updateSyncStateKeys({ stateDir: env.stateDir, fsx: env.fsx, msg: env.msg }, (latest) => {
    const previousPointer = latest.lastSnapshotId;
    const nextPointer = opts.remoteSnapshotId ?? snapshotId;
    const patch: MutableStateKeys = {
      lastSnapshotId: nextPointer,
      lastSyncAt: ts,
      transport: { type: env.transport.type, ref: env.transport.ref },
      sections: entries,
    };
    // issue #140（G-44）：远端观测只认调用方显式给出的「远端快照 sections」。
    // 指针变了却拿不到观测 ⇒ 删除（下一轮判定回落 id 比较），绝不沿用上一份观测冒充现状。
    if (opts.remoteSections !== undefined) {
      patch.lastRemoteSections = Object.keys(opts.remoteSections).length > 0 ? { ...opts.remoteSections } : undefined;
    } else if (nextPointer !== previousPointer) {
      patch.lastRemoteSections = undefined;
    }
    // preserveAncestor：祖先目录名一并保持不动（既不是 snapshotId，也不是 ''）
    if (!preserveAncestor) patch.ancestorId = writesAncestorCopy ? snapshotId : '';
    // 基线纪律：null = 清除（全部裁决完）；undefined = 不动该字段（既有调用方零感知）
    if (opts.pendingMerge === null) patch.pendingMerge = undefined;
    else if (opts.pendingMerge !== undefined) patch.pendingMerge = opts.pendingMerge;
    // P1-5：只在调用方明确提供时覆盖（否则保留既有记录，绝不因某条路径不跟踪而清空）
    if (opts.sessionUnits !== undefined) patch.sessionUnits = [...opts.sessionUnits];
    if (opts.deletedSessions !== undefined) patch.deletedSessions = [...opts.deletedSessions];
    return patch;
  });

  // 3) 裁剪祖先副本（最近 N 个）；preserveAncestor 时本轮没有新副本，不参与裁剪
  if (!preserveAncestor && env.localSnapshotsDir !== undefined) {
    await pruneAncestors(env.localSnapshotsDir, DEFAULT_ANCESTOR_KEEP, env.fsx);
  }
}
