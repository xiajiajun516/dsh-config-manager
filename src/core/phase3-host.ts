/**
 * Phase 3 Host Recovery 集成助手。
 *
 * 职责（最小、保守）：
 *  - 持有 JournalStore + 内存 SAFE MODE 标志（isBlocked 同步谓词，供 env-lock 注入）。
 *  - `startup(lockState)`：启动时**只读**扫描 + 锁状态判定 → 设 SAFE MODE / RECOVERY_REQUIRED（durable）。
 *    **不自动 recover stale lock**（Rev 3 P1-NEW-2）。
 *  - 保守 reconcile hooks：任何无法证明的 step → needs-attention → SAFE MODE（绝不自动恢复/回滚）。
 *
 * 引擎级 WAL / 指纹（import/restore 逐 step 插桩）为 Phase 3 v1 之外（§33 不要临时扩大）——
 * 本助手提供保守的「operation intent + crash 判定」基础，供宿主在各 destructive 入口包 Coordinator。
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  ABSENT_FINGERPRINT,
  JournalStore, environmentFingerprint as computeFingerprint, TRANSACTIONS_DIR,
  generateOperationId, createJournalEntry, transitionJournalState, isTerminalState, isValidTransition,
  readSafeModeMarkerSync, redactJournalText,
} from './journal.ts';
import type { JournalState, JournalStep, JournalStepRecord, OperationJournal, SafeModeMarkerState } from './journal.ts';
import { inspectStartup, type ReconcileProbeHooks, type ReconcileEnv } from './reconcile.ts';
import { OWNERSHIP_FILE, type LockState, type MutationLockContext } from '../utils/env-lock.ts';
import { sha256Hex } from '../utils/hashing.ts';
import { engineMsg } from './messages-core-domain.ts';
import { isNonBlockingExternalFailure } from './external-failure.ts';

/**
 * 恢复通道在逐动作 WAL 里给每一步打的 adapter 名（唯一写入点 `restore-wal.ts:129/:146`）。
 *
 * 用途只有一处：把「本通道的失败项」与共用尾操作的其它链路分开 —— 导入把非致命 `warning` 也记
 * `attention`（`analyzer.ts:951-956`），拿「任意 attention step」当失败判据会把成功导入记成半失败
 * （任务书 §5.6 / 计划 D9）。
 */
const RESTORE_WAL_ADAPTER = 'restore';

/**
 * 纯上传外部操作（不写本机配置盘面、无本机回滚快照）：
 * 遇到明确判定的非阻断外部失败（network / timeout / server / auth / config / circuit-open / localOnly）
 * 时，journal 照旧记录终态 NEEDS_ATTENTION + 脱敏错误原因以留审计，但直接移入 completed/，
 * 不留在 active/（否则每次网络抖动都会新造一条必须人工 dismiss 的 incident，且下次启动
 * reconcile 会把 active/ 里的 NEEDS_ATTENTION 升级成 durable SAFE MODE 锁死全站写操作；issue #169）。
 * 其余操作（含 autosync-apply、reinstall）以及任何未标记失败保持 fail-closed。
 */
export const PURE_UPLOAD_OPERATION_TYPES: ReadonlySet<string> = new Set([
  'autosync-push',
  'model-sync-push',
]);

/**
 * 只读导出（定时 / 手动备份）的 operationType 集合。
 *
 * 与 `PURE_UPLOAD_OPERATION_TYPES` 同属「**失败也不会把本机磁盘停在半写状态**」：备份只读本机
 * 配置、往 exports 目录新写一个 ZIP，失败时既没改用户配置，也没有半途改写的目标文件。
 *
 * 为什么要单独列（issue #174）：ZIP 条目超限这类错误不带 external-failure 的 Symbol 标记，
 * 旧判据只能 fail-closed —— 于是「导出包太大」会让整库写入升进 durable SAFE MODE 并留下
 * 一条必须人工 dismiss 的 active incident。分档之后，它只记审计、不阻断、不留 active。
 */
export const READ_ONLY_EXPORT_OPERATION_TYPES: ReadonlySet<string> = new Set([
  'backup-schedule',
  'backup-manual',
]);

/** 可自动结案（不需要人工看）的 operationType 并集：纯上传 ∪ 只读导出。 */
const SETTLEABLE_OPERATION_TYPES: ReadonlySet<string> = new Set([
  ...PURE_UPLOAD_OPERATION_TYPES,
  ...READ_ONLY_EXPORT_OPERATION_TYPES,
]);

/**
 * 「只读导出意图」判据：**只看 intent 的 adapter / kind 组合**，绝不猜错误文本。
 *
 * `{ adapter: 'backup', ref: 'exports', kind: 'Backup' }` 是 backup-scheduler 唯一的 intent 形状
 * （见 `src/sync/backup-scheduler.ts` 的 runExternalIntent 调用）。
 */
function isReadOnlyExportIntent(intent: { adapter: string; kind: string }): boolean {
  return intent.adapter === 'backup' && intent.kind === 'Backup';
}

/** 存在未收敛的 active transaction → 拒绝创建第二个（active≤1）。 */
export class TransactionRecoveryRequiredError extends Error {
  constructor(opId: string) {
    super(engineMsg('core.phase3.transactionNotConverged', { opId }))
    this.name = 'TransactionRecoveryRequiredError'
  }
}

/**
 * Phase 4 生产 journal↔snapshot 绑定 API（deferred 模式）：
 *  fn 收到此 ctx，在【首个 destructive side effect 前】：
 *   - 用 plan 创建 op-bound snapshot（operationId/operationType/environmentFingerprint/ownerInstanceId）
 *   - `bindSnapshot(id)`：journal 记录 snapshotId，CREATED→SNAPSHOT_CREATED
 *   - 首个 mutation 前 `markApplying()`：SNAPSHOT_CREATED→APPLYING
 *  保证「快照 durable+verified 且 journal 已知」先于任何写。显式 ctx，无 process-global reentrancy。
 */
/** 引擎上报的「已就地回滚」结论（见 JournalRunContext.recordRollback）。 */
export interface JournalRollbackOutcome {
  /** true = 全部补偿成功（盘面已回到导入前状态）；false = 仍有补偿失败项（半回滚态） */
  full: boolean;
  /** 补偿失败项（非敏感描述；进 journal.rollback 供事后审计） */
  failed: readonly string[];
}

export interface JournalRunContext {
  operationId: string;
  operationType: string;
  environmentFingerprint: string;
  ownerInstanceId: string;
  /** 记录 journal.snapshotId 并推进 CREATED→SNAPSHOT_CREATED（或幂等）。 */
  bindSnapshot: (snapshotId: string) => Promise<void>;
  /** 首个 destructive side effect 前调用：SNAPSHOT_CREATED/CREATED→APPLYING。 */
  markApplying: () => Promise<void>;
  /** 逐计划项 WAL step 记录（P2-B，Phase 8）：文件类带 fp，非文件类 external=true。 */
  recordStep: (step: JournalStepRecord) => Promise<void>;
  /**
   * 引擎在 fn 内部**已完成回滚**后上报（审计 P0-3）。没有这条上报，runJournaled 只能凭
   * 「fn 是否返回」推断成功 —— 而导入失败的整体回滚正是「回滚完成 + 正常返回 ok:false」，
   * 于是整笔 operation 被误记成 COMMITTED 终态（回滚点随之失去 prune 豁免，事后审计读到与
   * 盘面相反的结论；测试专用那套编排对同一事件写的正是 ROLLED_BACK）。
   *
   * 上报后终态为 ROLLED_BACK；full === false（半回滚态）额外置 durable SAFE MODE，使下次启动
   * 不判 NORMAL。实现**不得抛错**：引擎此时正走「已回滚、正常 return」路径，抛错会把诚实的
   * 回滚报告换成异常。
   */
  recordRollback: (report: JournalRollbackOutcome) => Promise<void>;
}

/** 把环境锁分类映射到 startup 判定：ACQUIRED 视同 LOCKED（有活跃 owner），IO/PERMISSION 保守 LOCKED。 */
export function mapLockStateForStartup(state: LockState): 'LOCKED' | 'STALE_LOCK_DETECTED' | 'UNKNOWN_STATE' | 'FREE' {
  if (state === 'STALE_LOCK_DETECTED') return 'STALE_LOCK_DETECTED';
  if (state === 'UNKNOWN_STATE') return 'UNKNOWN_STATE';
  // issue #79：FREE（ownership 确实不存在）如实透传。此前它落到下面的兜底被映射成 LOCKED ——
  // 与 inspectLockState 的 missing→LOCKED 一起，把「没有锁」的系统性误报成「有活跃锁」。
  if (state === 'FREE') return 'FREE';
  return 'LOCKED'; // ACQUIRED / LOCKED / LOCK_IO_ERROR / PERMISSION_ERROR → 保守 LOCKED
}

/* ------------------------------------------------------- SAFE MODE 标记 */

/**
 * 标记的**路径 / 内容判据 / 三态读取**唯一实现都在 `core/journal.ts`（标记的归属方）。
 * 本文件只 re-export，供宿主（src/index.ts）与 CLI 离线安全门沿用既有 import 路径。
 *
 * 审计 t26 收敛：此前这里自带一份 `/blocked|true/i` 判据 + 一份同步读取实现，与
 * `JournalStore.readSafeMode` 的第二份判据并存 —— 同一 marker 在「无法判定」场景下
 * 得出相反结论（一侧放行、一侧 fail-closed）。现在判定只有一处，谁改都不会漂移。
 */
export { isSafeModeMarkerBlocking, readSafeModeMarkerSync, safeModeMarkerPath } from './journal.ts';
export type { SafeModeMarkerState } from './journal.ts';

export interface Phase3RecoveryOptions {
  dataDir: string;
  packageVersion: string;
  /** 覆盖环境指纹（测试） */
  environmentFingerprint?: string;
  /** 环境指纹持久化 token 目录（缺省 dataDir） */
  fingerprintDataDir?: string;
  /**
   * Phase 4 F21/F11 生产正向校验：校验 journal 引用的 snapshot 是否「存在 + READY + verified +
   * op/env/owner binding 匹配」。缺省 = 保守 false（无法证明存在 → 不强推回滚）。
   * 宿主注入 FileSnapshotStore + verifySnapshot + manifest binding 校验实现。
   */
  snapshotExists?: (snapshotId: string | null, binding?: SnapshotBindingRef) => Promise<boolean>;
}

/** journal↔snapshot binding 引用（与 reconcile ReconcileProbeHooks.snapshotExists 的 binding 一致）。 */
export interface SnapshotBindingRef {
  operationId?: string;
  ownerInstanceId?: string;
  environmentFingerprint?: string;
}

export class Phase3Recovery {
  readonly store: JournalStore;
  readonly packageVersion: string;
  private readonly dataDir: string;
  private readonly fingerprintDataDir: string;
  private environmentFingerprint: string;
  private readonly snapshotExistsFn: Phase3RecoveryOptions['snapshotExists'];

  /** 内存 SAFE MODE 标志（isBlocked 同步谓词用） */
  safeModeActive = false;

  /**
   * 最近一次 durable 标记判定的**三态**（t37）：'blocked' | 'clear' | 'unknown'。
   * 'unknown'（标记存在但无法判定 / 布局不可信 / 读不出）在 refreshSafeMode 与 startup 里按 fail-closed
   * 计入阻断，绝不再被压成「没有标记」；本字段供诊断与测试区分 unknown / clear。
   */
  private safeModeState: SafeModeMarkerState = 'clear';

  constructor(opts: Phase3RecoveryOptions) {
    this.dataDir = opts.dataDir;
    this.fingerprintDataDir = opts.fingerprintDataDir ?? opts.dataDir;
    this.store = new JournalStore({ transactionsDir: path.join(opts.dataDir, TRANSACTIONS_DIR) });
    this.packageVersion = opts.packageVersion;
    this.environmentFingerprint = opts.environmentFingerprint ?? 'unknown';
    this.snapshotExistsFn = opts.snapshotExists;
  }

  /** 计算环境指纹（持久化 token；跨启动稳定）。在 startup 前调用一次。 */
  async initFingerprint(): Promise<string> {
    try {
      await fs.mkdir(this.fingerprintDataDir, { recursive: true });
      this.environmentFingerprint = await computeFingerprint(this.fingerprintDataDir);
    } catch {
      this.environmentFingerprint = 'unknown';
    }
    return this.environmentFingerprint;
  }

  /** isBlocked 同步谓词（供 withMutationLock / runWithMutationLock 注入；env-lock 只问 blocked?） */
  isBlocked(): boolean {
    return this.safeModeActive;
  }

  /**
   * 刷新 SAFE MODE 标志（读 durable 标记）。
   *
   * t37：消费**三态**而不是 boolean 兼容面 —— 'blocked' 与 **'unknown'（标记存在但无法判定 / 布局
   * 不可信 / 读不出）** 一律置为阻断（fail-closed），只有 'clear'（确实没有标记）才解除。旧实现
   * `readSafeMode().catch(() => false)` 把「无法判定」读成「没有标记」，是 fail-open 外观。
   * 清理通道不变：用户显式 recovery → clearSafeMode() 写标记后本方法才回到 'clear'。
   */
  async refreshSafeMode(): Promise<void> {
    this.safeModeState = await this.store.readSafeModeState();
    this.safeModeActive = this.safeModeState !== 'clear';
  }

  /** 最近一次 durable 标记判定的三态（诊断/测试用；阻断判定只用 'blocked' 与 'unknown' 的 fail-closed 语义）。 */
  get lastSafeModeState(): SafeModeMarkerState {
    return this.safeModeState;
  }

  /** 同步探测 durable SAFE MODE 标记（宿主 apply() 同步阶段、scheduler.start() 前调用，保证先阻断）。 */
  probeSafeModeSync(): boolean {
    // 'unknown'（IO 失败 / 布局不可信）沿用既有宿主语义：不在此处提升为阻断（破坏性调度器另由 startup 分类
    // fail-closed）；CLI 离线门对 'unknown' 走 fail-closed，见 src/cli/index.ts checkSafeModeBlocked。
    // 与本文件 refreshSafeMode 的差异是**刻意的**：本方法是 apply() 同步阶段的 best-effort 早门，
    // 其后紧随 startup 分类（FAIL_CLOSED_STARTUP）兜住 unknown；refreshSafeMode 没有这道后续门，故 fail-closed。
    // 三态如实记入 lastSafeModeState，绝不在这里把 unknown 说成 clear。
    this.safeModeState = readSafeModeMarkerSync(this.dataDir);
    this.safeModeActive = this.safeModeState === 'blocked';
    return this.safeModeActive;
  }

  /** 保守 hooks：无法证明默认 needs-attention（绝不自动恢复/回滚）。snapshotExists 用宿主注入的正向校验（若提供）。 */
  private conservativeHooks(): ReconcileProbeHooks {
    const snapshotExists = this.snapshotExistsFn;
    return {
      // P2-B（Phase 8）：对带 afterFp/beforeFp 的本地文件 step 做真实磁盘指纹判定。
      // 这使「可安全判定已应用」的整文件项在 crash 后判 recovered；无指纹项（external /
      // before/after 均 null）→ unable（保守）。**不放松**「不可信/不可指纹 → needs-attention」边界。
      verifyStepFingerprint: async (step) => {
        if (step.external === true) return 'unable';
        if (step.beforeFp === null && step.afterFp === null) return 'unable';
        if (step.ref === '') return 'unable';
        let data: Buffer;
        try {
          data = await fs.readFile(step.ref);
        } catch {
          // 目标不存在：先看「应不存在」哨兵（journal.ts 的 ABSENT_FINGERPRINT）——
          // 删除类动作（restore 的 hostFileRemove/fileRemove）只有这样才自证得出来。
          if (step.afterFp === ABSENT_FINGERPRINT) return 'after-match';
          if (step.beforeFp === ABSENT_FINGERPRINT) return 'before-match';
          // 否则：若已记录 afterFp（期望存在）→ 未应用；否则无法判定。
          return step.afterFp !== null && step.beforeFp === null ? 'before-match' : 'none';
        }
        const fp = sha256Hex(data);
        if (step.afterFp !== null && fp === step.afterFp) return 'after-match';
        if (step.beforeFp !== null && fp === step.beforeFp) return 'before-match';
        return 'none';
      },
      // issue #87：external step 的**真实只读探测**（仅在 journal 里确实记录了指纹时才可能得出结论）。
      // 语义仍是「证不出来就说 unknown」：ref 为空 / 无指纹 / 读失败 / 与两个指纹都不符 → unknown。
      // 注意：runExternalIntent 目前写入的 external step 恒无指纹（beforeFp/afterFp 皆 null），
      // 对它们本探测必然返回 unknown —— 那是刻意的，放行判断在 reconcile 的「可自证残留」门（独立判据）。
      probeExternal: async (step) => {
        if (step.ref === '' || step.beforeFp === null || step.afterFp === null) return 'unknown'
        let data: Buffer
        try { data = await fs.readFile(step.ref) } catch { return 'unknown' }
        const fp = sha256Hex(data)
        if (fp === step.afterFp) return 'installed'
        if (fp === step.beforeFp) return 'not-installed'
        return 'unknown'
      },
      snapshotExists: async (snapshotId, binding) => {
        if (snapshotExists === undefined) return false; // 未注入 → 保守 false
        return snapshotExists(snapshotId, binding);
      },
    };
  }

  /**
   * 启动只读 reconcile：返回是否需 SAFE MODE / RECOVERY_REQUIRED，并写 durable 标记。
   * @param lockState 宿主 EnvironmentLockManager 的 inspectLockState 结果（只分类，不自动 recover）
   * @param expectedOwnershipInstanceId 若在显式 recovery 前已捕获 stale ownership 的 owner.instanceId，传入以做 P1-A binding 校验
   *
   * 审计 P0-10：本方法是 `classifyStartup`（core/startup-barrier.ts）的**等价薄包装**，当前**无任何**
   * 生产/测试调用点 —— 宿主 apply() 直接消费 `classifyStartup` 并按 `FAIL_CLOSED_STARTUP` 处置异常。
   * 保留仅为历史 API 兼容；新增启动路径必须走 core/startup-barrier.ts，不要在宿主/本类里再写第三份分类
   * 或第四份「只关调度器」的半套 fail-open。
   */
  async startup(lockState: LockState, expectedOwnershipInstanceId?: string | null): Promise<{ safeModeRequired: boolean; recoveryRequired: boolean }> {
    const env: ReconcileEnv = {
      environmentFingerprint: this.environmentFingerprint || 'unknown',
      isLiveOwner: async () => false,
      ...(expectedOwnershipInstanceId ? { expectedOwnershipInstanceId } : {}),
    };
    const insp = await inspectStartup(this.store, this.conservativeHooks(), env, {}, mapLockStateForStartup(lockState));
    // durable 标记三态如实记录（diagnostics）；阻断结论仍取聚合后的 safeModeRequired（含 unknown 的 fail-closed）
    this.safeModeState = insp.durableSafeState;
    if (insp.safeModeRequired) this.safeModeActive = true;
    return { safeModeRequired: insp.safeModeRequired, recoveryRequired: insp.recoveryRequired };
  }

  /** P1-A：读取 crashed stale ownership 的 owner.instanceId（environment.lock 的 owner 证据；不可用返回 null）。 */
  async captureStaleOwnershipInstanceId(): Promise<string | null> {
    try {
      const p = path.join(this.dataDir, 'locks', OWNERSHIP_FILE);
      const text = await fs.readFile(p, 'utf8');
      const rec = JSON.parse(text) as { owner?: { instanceId?: unknown } };
      return typeof rec?.owner?.instanceId === 'string' && rec.owner.instanceId !== ''
        ? rec.owner.instanceId
        : null;
    } catch {
      return null;
    }
  }

  /** 用户确认恢复后清除 SAFE MODE（清空 durable 标记 + 内存标志）。清理通道语义不变（t37）。 */
  async clearSafeMode(): Promise<void> {
    this.safeModeActive = false;
    this.safeModeState = 'clear';
    await this.store.writeSafeMode(false);
  }

  /** 保守 reconcile hooks（供启动 barrier / inspect 用） */
  get recoveryHooks(): ReconcileProbeHooks { return this.conservativeHooks(); }
  /** 环境指纹（供启动 barrier 用） */
  get recoveryEnvFingerprint(): string { return this.environmentFingerprint || 'unknown'; }

  /**
   * 生产 journal 包装（关闭 P0-A）：在【已持 GLOBAL 锁】下，为该 destructive operation
   * 创建 durable journal（CREATED → snapshot → APPLYING → 执行真实引擎 → COMMITTED → 规整）。
   *
   *  - active≤1（§14）：创建前扫描 active/；存在非 terminal 残留（非当前 live owner）→ 抛错阻断，不建第二个 journal。
   *  - Journal→Lock 绑定（§15/P1-A）：ownerInstanceId = lockCtx.token.instanceId（= Phase 2 activeInstanceId，
   *      acquisition-specific）；lockId = 同一 ownership epoch identity（ownerInstanceId）。recovery 时强制校验。
   *  - 不 double-acquire（§6）：调用方（host gate）已持锁，本方法只负责 journal 生命周期，不 re-acquire、不 release（release 由 gate 负责）。
   *  - 异常 → NEEDS_ATTENTION + durable SAFE MODE + rethrow（不破坏既有错误/响应流）。
   *  - 返回 { operationId, result }。
   *
   *  Phase 4 snapshot 两种模式：
   *   - `snapshotProvider`（pre-fn）：journal CREATED → 调用 provider 创建并 verify snapshot → 绑定 snapshotId
   *     → SNAPSHOT_CREATED → APPLYING → fn（适合 provider 不依赖请求体 plan 的场景）。
   *   - `deferredSnapshot`（推荐，F20 生产接线）：plan 只在 handler 解析请求体后可用，因此 journal 停留在 CREATED，
   *     fn 收到 `ctx`（含 `bindSnapshot` / `markApplying`）。引擎在【首个 destructive side effect 前】用 plan 创建
   *     op-bound snapshot → ctx.bindSnapshot(id)（CREATED→SNAPSHOT_CREATED，记录 snapshotId）→ 首个 mutation 前
   *     ctx.markApplying()（SNAPSHOT_CREATED→APPLYING）。保证「快照 durable+verified 且 journal 已知」先于任何写。
   */
  async runJournaled<T>(opts: {
    operationType: string;
    lockCtx: MutationLockContext;
    /** 可选：真实 pre-operation snapshot（回滚点），返回 snapshotId（pre-fn 模式）。 */
    snapshotProvider?(): Promise<string | null>;
    /** 可选：deferred 绑定模式——journal 停留 CREATED，fn 收到 ctx 自行 bindSnapshot/markApplying。 */
    deferredSnapshot?: boolean;
    fn: (ctx?: JournalRunContext) => Promise<T>;
  }): Promise<{ operationId: string; result: T }> {
    const { operationType, lockCtx, snapshotProvider, deferredSnapshot, fn } = opts;
    const ownerInstanceId = (lockCtx?.token?.instanceId ?? 'unknown').toString();
    // P1-A：ownership epoch identity = 真实 acquisition-specific ownerInstanceId（来自 lockCtx，
    // 即 Phase 2 activeInstanceId；跨进程/跨持有不同）。不再用环境稳定合成串。
    const ownershipIdentity = ownerInstanceId;

    // active≤1：存在非 terminal 残留 → 阻断（不创建第二个 journal）
    const activeIds = await this.store.scanActive();
    for (const opId of activeIds) {
      const j = await this.store.loadActive(opId);
      if (j === null) continue;
      const ts = ['COMMITTED', 'ROLLED_BACK', 'RECOVERED', 'NEEDS_ATTENTION'] as const;
      if (!(ts as readonly string[]).includes(j.state)) {
        throw new TransactionRecoveryRequiredError(opId);
      }
    }

    const opId = generateOperationId();
    const base = {
      operationId: opId, ownerInstanceId, lockId: ownershipIdentity,
      packageVersion: this.packageVersion, environmentFingerprint: this.environmentFingerprint || 'unknown',
    };
    await this.store.create(createJournalEntry(operationType, base, new Date().toISOString()));
    // 引擎上报的「已就地回滚」结论（见 buildJournalCtx 的 rollbackOutcome）：非 null 时终态是
    // ROLLED_BACK，绝不写 COMMITTED。绑定面（bindSnapshot / markApplying / recordStep /
    // recordRollback）统一由 buildJournalCtx 提供 —— runExternalIntent / resumeJournaled 共用同一份实现，
    // 三条通道的上报语义必须逐字一致（审计 P0-23）。
    const { ctx: journalCtx, rollbackOutcome } = this.buildJournalCtx(opId, operationType, ownerInstanceId);

    return this.runJournalTail(opId, rollbackOutcome, async () => {
      if (deferredSnapshot !== true && snapshotProvider !== undefined) {
        const snapId = await snapshotProvider();
        // P1-2 修复：snapshotProvider 返回 null 表示快照创建失败 → 显式 abort（不得在无快照下继续 mutation）
        if (snapId === null) {
          throw new Error(engineMsg('core.phase3.snapshotProviderNull', { operationType }));
        }
        await journalCtx.bindSnapshot(snapId);
      } else if (deferredSnapshot !== true) {
        await this.store.update(opId, (j) => transitionJournalState(j, 'APPLYING'));
      }
      // deferred 模式：保持 CREATED，fn 自行 bindSnapshot + markApplying（首个 destructive side effect 前）
      return fn(journalCtx);
    });
  }

  /**
   * 续跑一条已存在的 active journal（崩溃后重做被中断的恢复，见 core/restore-resume.ts 的判定）。
   *
   * 与 runJournaled 的差别：**不 create、不做 active ≤ 1 门禁** —— 要续的正是那条 active 记录；
   * 只有在「上次崩溃前已经写过至少一个动作」这一点被逐项证明后，调用方才允许走到这里。
   * 所有 reject 分支都抛错（调用方负责转成用户可见的「不续跑」原因），绝不静默重跑。
   */
  async resumeJournaled<T>(opts: {
    operationId: string;
    operationType: string;
    lockCtx: MutationLockContext;
    fn: (ctx?: JournalRunContext) => Promise<T>;
  }): Promise<{ operationId: string; result: T }> {
    const { operationId, operationType, lockCtx, fn } = opts;
    const journal = await this.store.loadActive(operationId);
    if (journal === null) {
      throw new Error(engineMsg('core.phase3.resumeMissing', { opId: operationId }));
    }
    if (isTerminalState(journal.state)) {
      throw new Error(engineMsg('core.phase3.resumeTerminal', { opId: operationId, state: journal.state }));
    }
    if (journal.operationType !== operationType) {
      throw new Error(engineMsg('core.phase3.resumeWrongType', {
        opId: operationId, expected: operationType, actual: journal.operationType,
      }));
    }
    const ownerInstanceId = (lockCtx.token.instanceId ?? 'unknown').toString();
    // 接管所有权：这条 journal 现在归本次执行的实例。否则再次崩溃时「锁里的实例」与「journal 的 owner」
    // 对不上，下一个人既不能确认它属于自己、也不能按 owner 判定该不该接管。
    await this.store.update(operationId, (cur) => ({
      ...cur, ownerInstanceId, lockId: ownerInstanceId, updatedAt: new Date().toISOString(),
    }));
    const { ctx: journalCtx, rollbackOutcome } = this.buildJournalCtx(operationId, operationType, ownerInstanceId);
    return this.runJournalTail(operationId, rollbackOutcome, () => fn(journalCtx));
  }

  /**
   * runJournaled / resumeJournaled 共用的收尾：成功推进终态、失败置 SAFE MODE 并分类 durable 状态。
   * body 抛错即表示「副作用阶段失败」，由本方法决定 NEEDS_ATTENTION / 保持非终态 / ROLLED_BACK。
   */
  private async runJournalTail<T>(
    opId: string,
    rollbackOutcome: { value: JournalRollbackOutcome | null },
    body: () => Promise<T>,
  ): Promise<{ operationId: string; result: T }> {
    let fnCompleted = false;
    let terminalPersistAttempted = false;
    try {
      const result = await body();
      fnCompleted = true;
      const rolledBack = rollbackOutcome.value;
      if (rolledBack !== null) {
        // 审计 P0-3：引擎在 fn 内部已就地回滚（导入失败整体回滚，返回 ok:false）——
        // 终态必须是 ROLLED_BACK，绝不是「fn 正常返回 ⇒ COMMITTED」。
        await this.recordRolledBackOutcome(opId, rolledBack);
        terminalPersistAttempted = true;
        if (!rolledBack.full) {
          // 半回滚态（有补偿失败项：凭据值不可回读、导入新建的 namespace 无删除语义…）→
          // 必须留下 durable 的可判定痕迹，使下次启动不判 NORMAL（审计 P0-3 验收②）。
          this.safeModeActive = true;
          await this.store.writeSafeMode(true).catch(() => undefined);
        }
        await this.store.moveToCompleted(opId).catch(() => undefined);
        return { operationId: opId, result };
      }
      // 尾操作：从任意 pre-commit 状态推进到终态。
      // INV-RESTORE-007：**有失败项时终态是 NEEDS_ATTENTION，不是 COMMITTED**。此前这里无条件写
      // COMMITTED —— 恢复是「多动作、单步失败不中断」的引擎，三件里坏了一件也照常返回，于是
      // 「有一项失败了」被记成整笔成功。后果不是文案问题：台账 §13.2 里 COMMITTED = 已消费，
      // 那张快照（用户唯一的反悔底本）会失去 pin 保护、被自动 prune 淘汰，而盘面还是半失败的。
      // 终态名只用 §13.2 已有的 NEEDS_ATTENTION（不新造状态、不加定时器/TTL）。
      await this.store.update(opId, (j) => {
        let next = j;
        if (next.state === 'CREATED') next = transitionJournalState(next, 'APPLYING');
        if (next.state === 'SNAPSHOT_CREATED') next = transitionJournalState(next, 'APPLYING');
        if (next.state === 'APPLYING') next = transitionJournalState(next, 'VALIDATING');
        if (this.hasFailedRestoreSteps(next.steps)) {
          // 已是 NEEDS_ATTENTION（fn 内自行写过）或该态不可达时原样收敛：绝不落回 COMMITTED。
          return isValidTransition(next.state, 'NEEDS_ATTENTION')
            ? transitionJournalState(next, 'NEEDS_ATTENTION')
            : next;
        }
        next = transitionJournalState(next, 'COMMITTED');
        return { ...next, commit: { at: new Date().toISOString(), validated: true, validationWarnings: [] } };
      });
      terminalPersistAttempted = true;
      await this.store.moveToCompleted(opId).catch(() => undefined);
      return { operationId: opId, result };
    } catch (err) {
      this.safeModeActive = true;
      await this.store.writeSafeMode(true).catch(() => undefined);
      const rolledBack = rollbackOutcome.value;
      if (rolledBack !== null) {
        // 引擎已就地回滚但随后抛错：终态仍是 ROLLED_BACK（既不伪造 COMMITTED，也不再叠加
        // NEEDS_ATTENTION —— 那会把「已知结论：已回滚」误报成「不可证明」）。
        await this.recordRolledBackOutcome(opId, rolledBack).catch(() => undefined);
        await this.store.moveToCompleted(opId).catch(() => undefined);
      } else if (!fnCompleted) {
        // fn / side effect 阶段失败：op 已开始但 outcome 不确定 → NEEDS_ATTENTION（durable 分类）
        const j = await this.store.loadActive(opId);
        if (j !== null && !isTerminalState(j.state)) {
          await this.store.update(opId, (cur) => transitionJournalState(cur, 'NEEDS_ATTENTION')).catch(() => undefined);
        }
      } else if (!terminalPersistAttempted) {
        // fn 已完成但终态没写成 → 保持非终态，交给下一轮显式 recovery 判定（SAFE MODE 已设）。
      }
      // 其余分支（fnCompleted 已完成但 terminal 持久化失败）保持非终态：
      // 不伪造 COMMITTED，也不误报 NEEDS_ATTENTION —— SAFE MODE 已设，交给下一轮显式 recovery 判定。
      throw err;
    }
  }

  /**
   * 恢复通道的逐动作 WAL 里是否存在**未收敛的失败项**（INV-RESTORE-007「假成功」的判据）。
   *
   * **只看本通道的步骤**（`adapter === RESTORE_WAL_ADAPTER`）。这条作用域是任务书 §5.6 的硬要求：
   * `attention` 只是 StepStatus 的通用值，导入链路把非致命 warning 也记 attention
   * （`analyzer.ts:951-956`）—— 不按通道收窄就会把「写入成功但有 warning」的导入记成
   * NEEDS_ATTENTION（假失败，见 `restore-wal.test.ts` R-09）。恢复侧相反：settle 成 attention 的
   * 三处（`restore.ts:997` 卸载失败 / `:1011` 安装失败 / `:1028` 动作抛错）都同时
   * `report.failed.push`，所以「恢复步骤 attention」恒等于真失败。
   *
   * 只认两种状态：`attention` 与 `failed`（恢复侧目前不产出 failed，保留是因为它同属
   * 「未收敛失败」语义）。刻意不算失败的两种：
   *  - `planned`：这一步还没开始。整体回滚场景由 `recordRollback` 那条分支接走（终态 ROLLED_BACK），
   *    「计划做、没做过」不是失败项；
   *  - `skipped`：用户主动跳过（journal 的既有语义），不该把用户的决定降级成失败。
   *
   * 判据只有这一处：runJournaled / resumeJournaled 共用同一条尾操作，散写两份会让续跑通道与
   * 新建通道对同一份 steps 得出不同终态。
   */
  private hasFailedRestoreSteps(steps: Readonly<Record<string, JournalStep>>): boolean {
    for (const step of Object.values(steps)) {
      if (step.adapter !== RESTORE_WAL_ADAPTER) continue;
      if (step.status === 'attention' || step.status === 'failed') return true;
    }
    return false;
  }

  /**
   * 把「引擎已就地回滚」写成 durable 终态 ROLLED_BACK（审计 P0-3）。
   *
   * 允许从任何 pre-terminal 状态收敛：CREATED/SNAPSHOT_CREATED → APPLYING → ROLLING_BACK →
   * ROLLED_BACK；已在 ROLLING_BACK / RECOVERING / NEEDS_ATTENTION 时直接收敛。每一步只在
   * **合法迁移**时执行，因此读到意外的中间态也不会抛错（抛错会把已知的回滚结论丢掉，并把
   * journal 留在非终态）。COMMITTED 在此不可达：它只由 fn 返回后的尾操作写入，而本方法
   * 只在该尾操作之前被调用。
   */
  private async recordRolledBackOutcome(opId: string, outcome: JournalRollbackOutcome): Promise<void> {
    await this.store.update(opId, (j) => {
      let next = j;
      const step = (to: JournalState): void => {
        if (isValidTransition(next.state, to)) next = transitionJournalState(next, to);
      };
      step('APPLYING');
      step('ROLLING_BACK');
      step('ROLLED_BACK');
      return {
        ...next,
        rollback: {
          ...next.rollback,
          attemptedAt: next.rollback.attemptedAt ?? new Date().toISOString(),
          full: outcome.full,
          failed: [...outcome.failed],
        },
      };
    });
  }

  /**
   * 构造一次 operation 的 journal 绑定面（runJournaled / runExternalIntent 共用）。
   *
   * 为什么必须共用：两条通道的上报语义要**逐字一致** —— 尤其是 `recordRollback`（审计 P0-3）：
   * 引擎在 fn 内部完成整体回滚后必须能被 journal 感知，否则「fn 正常返回 ⇒ COMMITTED」的尾操作
   * 会把一笔**已回滚**的 operation 记成成功。此前 runExternalIntent 只投递 `{ operationId }`，
   * 自动同步路径因此拿不到上报面，它的内部整体回滚被误记 COMMITTED（审计 P0-23）。
   *
   * 返回的 rollbackOutcome 用对象持有而非裸 let：赋值发生在 fn 内部的闭包里，TS 的控制流分析
   * 看不到那次写入，裸 let 会被窄化成 null → 读取处得到 never（编译报错）。
   */
  private buildJournalCtx(
    opId: string,
    operationType: string,
    ownerInstanceId: string,
  ): { ctx: JournalRunContext; rollbackOutcome: { value: JournalRollbackOutcome | null } } {
    const rollbackOutcome: { value: JournalRollbackOutcome | null } = { value: null };
    // Phase 4 deferred 模式：把 journal 绑定 API 暴露给 fn（引擎在第一个 destructive side effect 前调用）。
    // bindSnapshot：记录 snapshotId 并 CREATED→SNAPSHOT_CREATED；markApplying：SNAPSHOT_CREATED→APPLYING。
    // 这些只在该 op 的同一 journal 上生效，杜绝 process-global reentrancy。
    const ctx: JournalRunContext = {
      operationId: opId,
      operationType,
      environmentFingerprint: this.environmentFingerprint || 'unknown',
      ownerInstanceId,
      bindSnapshot: async (snapshotId: string) => {
        if (snapshotId === null || snapshotId === '') throw new Error(engineMsg('core.phase3.bindSnapshotEmptyId'));
        // Reviewer A P2①：持久化失败必须传播（fail-closed）——若 journal 无法 durable 绑定 SNAPSHOT_CREATED，
        // 引擎的 await bindSnapshot 抛错 → fn 抛错 → runJournaled catch（NEEDS_ATTENTION），mutation 绝不在无绑定下继续。
        await this.store.update(opId, (j) => {
          let next = { ...j, snapshotId } as OperationJournal;
          if (next.state === 'CREATED') next = transitionJournalState(next, 'SNAPSHOT_CREATED');
          else if (next.state === 'SNAPSHOT_CREATED') { /* 幂等：已绑定 */ }
          else if (next.state === 'APPLYING') { /* 允许：绑定已晚但幂等记录 */ }
          else throw new Error(engineMsg('core.phase3.bindSnapshotIllegalState', { state: next.state }));
          return next;
        });
      },
      markApplying: async () => {
        // Reviewer A P2①：同 fail-closed——SNAPSHOT_CREATED→APPLYING 持久化失败须传播，不得在未 APPLYING durable 下 mutation。
        await this.store.update(opId, (j) => {
          let next = j;
          if (next.state === 'SNAPSHOT_CREATED') next = transitionJournalState(next, 'APPLYING');
          else if (next.state === 'CREATED') next = transitionJournalState(next, 'APPLYING');
          return next;
        });
      },
      // P2-B（Phase 8）：逐计划项 WAL step 记录（文件类带 fp；非文件类 external=true）。
      // 与 bindSnapshot/markApplying 同一 fail-closed：持久化失败传播 → fn 抛错 → NEEDS_ATTENTION。
      recordStep: async (rec) => {
        const step: import('./journal.ts').JournalStep = {
          adapter: rec.adapter,
          ref: rec.ref,
          kind: rec.kind,
          external: rec.external === true,
          beforeFp: rec.beforeFp ?? null,
          afterFp: rec.afterFp ?? null,
          status: rec.status ?? (rec.external === true ? 'attention' : 'planned'),
          appliedAt: new Date().toISOString(),
          message: rec.message ?? null,
        };
        await this.store.update(opId, (j) => {
          const plannedSteps = j.plannedSteps.includes(rec.id)
            ? j.plannedSteps
            : [...j.plannedSteps, rec.id];
          return { ...j, plannedSteps, steps: { ...j.steps, [rec.id]: step } };
        });
      },
      recordRollback: async (report) => {
        const outcome: JournalRollbackOutcome = { full: report.full === true, failed: [...report.failed] };
        // 先记内存结论（终态判定只依赖它），再尽力把回滚报告 durable 落到 journal.rollback。
        // **不抛错**：调用方（导入引擎）此刻正走「已回滚、正常 return」路径，抛错会把诚实的
        // 回滚报告换成异常（HTTP 层从 200+报告 变成 500），而终态正确性已由内存结论保证。
        rollbackOutcome.value = outcome;
        await this.store.update(opId, (j) => ({
          ...j,
          rollback: {
            ...j.rollback,
            attemptedAt: j.rollback.attemptedAt ?? new Date().toISOString(),
            full: outcome.full,
            failed: [...outcome.failed],
          },
        })).catch(() => undefined);
      },
    };
    return { ctx, rollbackOutcome };
  }

  /**
   * 轻量 operation 包装（意图 journal，供外部/不可证明操作如 sync-push / autosync-apply / reinstall 用）：
   *   创建 CREATED → APPLYING（含 external intent step）→ 执行 → COMMITTED；异常 → NEEDS_ATTENTION + SAFE MODE。
   *
   * 审计 P0-23：fn 收到的上下文与 runJournaled **共用同一份绑定面**（含 `recordRollback`）。
   * 此前这里只投递 `{ operationId }`，自动同步的 applyMergePlan 因此拿不到上报面 —— 它在 fn
   * 内部完成整体回滚后正常返回，尾操作照样写 COMMITTED，把**已回滚**的 operation 记成成功。
   */
  async runExternalIntent<T>(opts: {
    operationType: string;
    lockCtx: MutationLockContext;
    intent: { adapter: string; ref: string; kind: string };
    fn: (ctx?: JournalRunContext) => Promise<T>;
  }): Promise<{ operationId: string; result: T }> {
    const { operationType, lockCtx, intent, fn } = opts;
    const ownerInstanceId = (lockCtx?.token?.instanceId ?? 'unknown').toString();
    // P1-A：ownership epoch identity = 真实 acquisition-specific ownerInstanceId（非环境稳定串）
    const ownershipIdentity = ownerInstanceId;
    const opId = generateOperationId();
    const base = {
      operationId: opId, ownerInstanceId, lockId: ownershipIdentity,
      packageVersion: this.packageVersion, environmentFingerprint: this.environmentFingerprint || 'unknown',
    };
    await this.store.create(createJournalEntry(operationType, base, new Date().toISOString()));
    // 与 runJournaled 共用同一份绑定面（审计 P0-23）：fn 内部若已完成整体回滚，必须能经
    // recordRollback 上报，否则下面的尾操作会把已回滚的 operation 写成 COMMITTED。
    const { ctx: journalCtx, rollbackOutcome } = this.buildJournalCtx(opId, operationType, ownerInstanceId);
    try {
      await this.store.update(opId, (j) => {
        const extStep: import('./journal.ts').JournalStep = { adapter: intent.adapter, ref: intent.ref, kind: intent.kind, external: true, beforeFp: null, afterFp: null, status: 'planned', appliedAt: null };
        const withStep = {
          ...j, plannedSteps: ['ext'], steps: { ext: extStep },
        };
        return transitionJournalState(withStep, 'APPLYING');
      });
      // Phase 4 F29/F30：把绑定面暴露给 fn，使调用方（如 CLI reinstall / autosync-apply）能在首个
      // destructive side effect 前写 durably-bound recovery point，并在就地回滚后上报结论。
      const result = await fn(journalCtx);
      const rolledBack = rollbackOutcome.value;
      if (rolledBack !== null) {
        // 审计 P0-23：fn 内部已完成整体回滚 —— 终态必须是 ROLLED_BACK，绝不是
        // 「fn 正常返回 ⇒ COMMITTED」。本分支与 runJournaled 的同名分支语义逐字一致。
        await this.recordRolledBackOutcome(opId, rolledBack);
        if (!rolledBack.full) {
          // 半回滚态（存在补偿失败项）→ durable SAFE MODE，使下次启动不判 NORMAL（与导入路径一致）。
          this.safeModeActive = true;
          await this.store.writeSafeMode(true).catch(() => undefined);
        }
        await this.store.moveToCompleted(opId).catch(() => undefined);
        return { operationId: opId, result };
      }
      await this.store.update(opId, (j) => {
        let next = j;
        // ext step 必须随 op 成功一起结算：此前 :556 写入的 `status:'planned'` 永远不会被更新，
        // ⇒ 一条 COMMITTED 的 journal 里躺着「计划做、没做过」的步骤。后果有两个：
        //  ① 审计不可信（recovery 面板把 external step 的 planned 当「未执行的意图」转发给用户）；
        //  ② issue #87 的 `selfProvableResidual` 用「所有 step 都是 planned 且 appliedAt 为空」来
        //     证明「副作用从未开始」—— 成功 op 落在 completed/ 不参与判定，但同一形状一旦被别的
        //     路径读到就会被误读成「残留」。结算成 done + appliedAt 后形状语义唯一。
        if (next.steps.ext !== undefined) {
          next = { ...next, steps: { ...next.steps, ext: { ...next.steps.ext, status: 'done', appliedAt: new Date().toISOString() } } };
        }
        if (next.state === 'SNAPSHOT_CREATED') next = transitionJournalState(next, 'APPLYING');
        if (next.state === 'APPLYING') next = transitionJournalState(next, 'VALIDATING');
        next = transitionJournalState(next, 'COMMITTED');
        return { ...next, commit: { at: new Date().toISOString(), validated: true, validationWarnings: [] } };
      });
      await this.store.moveToCompleted(opId).catch(() => undefined);
      // issue #174 收尾：这一轮成功说明外部通道本身是通的 —— 顺手结案同家族的旧 incident，
      // 否则一条早期的 NEEDS_ATTENTION 会一直躺在 active/ 里，被启动 reconcile 反复升级成阻断。
      await this.settleRecoverableIncidents(operationType).catch(() => undefined);
      return { operationId: opId, result };
    } catch (err) {
      // 本地可修的配置类失败（如本机没设 git 身份）不升全局阻断：它由本机配置直接修好，
      // 也不会让磁盘停在半写状态。无条件升 durable SAFE MODE 会把「本机缺一个 git 用户名」
      // 放大成「全部写入 423，直到手动解除阻断」，而界面还说是「环境锁被占用」——
      // 真机 issue 的链路就是这样（locks 目录为空却报锁，见 core/external-failure.ts）。
      // 除该判据之外的一切失败保持 fail-closed（照旧 durable SAFE MODE，跨重启生效）。
      const nonBlocking = isNonBlockingExternalFailure(err);
      // issue #174：只读导出（备份）失败同样不升全局阻断 —— 它只读本机配置、只往 exports 新写
      // 一个 ZIP，失败时没有半写盘面。判据只看 intent（adapter/kind），不看错误文本。
      const readOnlyExport = isReadOnlyExportIntent(intent);
      const blocking = !nonBlocking && !readOnlyExport;
      if (blocking) {
        this.safeModeActive = true;
        await this.store.writeSafeMode(true).catch(() => undefined);
      }
      const rolledBack = rollbackOutcome.value;
      if (rolledBack !== null) {
        // 引擎已就地回滚但随后抛错：终态仍是 ROLLED_BACK —— 不把「已知结论：已回滚」误报成
        // 「不可证明」的 NEEDS_ATTENTION（与 runJournaled 的同一分支同姿态）。
        await this.recordRolledBackOutcome(opId, rolledBack).catch(() => undefined);
        await this.store.moveToCompleted(opId).catch(() => undefined);
      } else {
        const j = await this.store.loadActive(opId);
        if (j !== null && !isTerminalState(j.state)) {
          // 失败原因必须落进 journal：恢复面板的 reason 是 `j.error || j.recovery.reason`，
          // 此前这里从不写 error —— 真机 incident 的 panel 因此只显示一行「需要人工处理」，
          // 用户无从知道到底是哪一步失败了（2026-10-23 autosync-push 的 error 是空串）。
          const failure = redactJournalText(err instanceof Error ? err.message : String(err));
          await this.store.update(opId, (cur) => {
            // 失败时 ext step 不能停在 planned：planned 的含义是「还没开始」，而外部操作已经
            // 尝试过了（可能半途炸掉）。落成 attention 让 journal 自己说明「外部步骤结论未知」，
            // 而不是留给读取方去猜。appliedAt 保持 null（没有可证明的完成时刻）。
            const withStep = cur.steps.ext !== undefined && cur.steps.ext.status === 'planned'
              ? { ...cur, steps: { ...cur.steps, ext: { ...cur.steps.ext, status: 'attention' as const } } }
              : cur;
            return transitionJournalState({ ...withStep, error: failure }, 'NEEDS_ATTENTION');
          }).catch(() => undefined);
        }
        // issue #169 + #174：非阻断失败（纯上传 / 只读导出）→ 保留 NEEDS_ATTENTION 审计终态，
        // 直接移出 active/，避免网络抖动或「导出包太大」不断新造需人工处理的 incident，
        // 并在重启后升级成 durable SAFE MODE。判定用 blocking（= 既非 external-failure 标记、
        // 也不是只读导出意图），与上面置 SAFE MODE 的那一处同源。
        if (!blocking && (PURE_UPLOAD_OPERATION_TYPES.has(operationType) || READ_ONLY_EXPORT_OPERATION_TYPES.has(operationType))) {
          await this.store.moveToCompleted(opId).catch(() => undefined);
        }
      }
      throw err;
    }
  }

  /**
   * 自动结案「可恢复的旧 incident」（issue #174 / #169 的收尾）。
   *
   * 只处理**同时满足**三条的 active 记录：
   *  1. `state === 'NEEDS_ATTENTION'`
   *  2. `steps.ext?.status === 'attention'`（外部步骤结论未知 —— 这类记录的唯一形状）
   *  3. `operationType` 属于「纯上传 ∪ 只读导出」
   *
   * 为什么可以自动结案：这些 operation 失败时**不会改本机盘面**，没有半写状态需要人工确认；
   * 留着只会让启动 reconcile 一直看到 NEEDS_ATTENTION（要求人工 dismiss，甚至升级 durable
   * SAFE MODE）。**不新增 journal 字段**：判据全部取自既有字段；`import` / `restore` /
   * `reinstall` / `autosync-apply` 的记录一律不碰 —— 它们可能真的半写，必须人工看。
   *
   * 只在 `operationType` 本身可结案时才扫描：一次 import 成功不该顺手清掉别家的备份 incident。
   * 单条失败不放大（清理是尽力而为，不能挡住本次操作的返回）。
   */
  async settleRecoverableIncidents(operationType: string): Promise<number> {
    if (!SETTLEABLE_OPERATION_TYPES.has(operationType)) return 0;
    let activeIds: readonly string[];
    try {
      activeIds = await this.store.scanActive();
    } catch {
      return 0;
    }
    let settled = 0;
    for (const operationId of activeIds) {
      try {
        const j = await this.store.loadActive(operationId);
        if (j === null || j.state !== 'NEEDS_ATTENTION') continue;
        if (!SETTLEABLE_OPERATION_TYPES.has(j.operationType)) continue;
        if (j.steps.ext?.status !== 'attention') continue;
        await this.store.moveToCompleted(operationId);
        settled += 1;
      } catch {
        // 单条坏记录不放大：继续看下一条。
      }
    }
    return settled;
  }
}