/**
 * git provider（WS-C / T1 committed-tree 远端真值）。
 *
 * ## 读面唯一真值（S-03/S-08/S-10，计划 §2.5）
 *
 * - 远端读面（`listDetailed`/`read`/`getVersion`/`checkIntegrity`）只读**固定 pin**
 *   （`ProviderReadPin = { kind:'git-commit', oid }`）指向的 committed tree：
 *   `git ls-tree -r -l -z <oid>` 与 `git cat-file blob <oid>`，绝不读共享工作树或本地 `HEAD`。
 * - `openRemotePin()` 在 workdir 锁内 fetch 并以远端分支提交为 pin；`connect()` 建立默认 pin。
 *   写操作（`write`/`remove`/`flushBatch`/`abortBatch`）**不移动 defaultPin**。
 * - 尚未建立 pin 的读面直接报 `remote-pin-unavailable`，绝不退化为工作树/HEAD 读取。
 *
 * ## 工作副本隔离/恢复
 *
 * - v2 专属 workdir 为 `<syncDir>/v2/work`，身份文件为同级 `work-identity.json`
 *   （`{ schemaVersion, repoUrlNormalized, branch, objectsRoot, createdAt }`）。
 *   身份不符/损坏只隔离改名该专属目录到 `work.stale-*` 后重建；绝不触碰用户任意仓库。
 * - 所有 git 操作（读面/connect/flush/abort/batch）持 `withWorkdirLock`；等锁超时保持
 *   `workdir-busy`（kind:'timeout', retryable:true）。
 * - 崩溃残留卫生：HEAD 与远端 pin 可证明祖先关系（或 objectsRoot 有未跟踪/修改）时
 *   `reset --hard <pin> + clean -fd -- <objectsRoot>`；无祖先关系（分叉）报非快进 conflict。
 * - `connect` 不再用 `tryGit` 吞 fetch/merge 失败：认证/网络/超时/非快进/仓库无效分别按既有
 *   分类抛出；只有 `ls-remote` 确证远端完全为空才初始化空仓（本地空根提交作为 pin）。
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { SYNC_V2_MAX_OBJECT_BYTES } from '../contracts.ts';
// 冻结契约类型（ADR-001）：用 inline type import 表达「仅类型依赖」，
// 避免 dependency-cruiser 把 repair-contracts 的传递 type-only import 误报成运行时环。
type ProviderReadPin = import('../repair-contracts.ts').ProviderReadPin;
import { hashBytes } from '../core/handlers/conflict.ts';
import { classifyNetworkErrorText, isSyncTransportError, SyncTransportError } from '../../transport.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitAuthor, GitExecFn } from '../../git/git-transport.ts';
import { credentialHeaderEnv } from '../../git/credential-auth.ts';
import { withWorkdirLock, WorkdirLockError } from '../../../utils/workdir-lock.ts';
import { listCorrupt, listOk } from './listing.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';
import { objectListCorrupt, objectListMissing, providerConflict } from './errors.ts';
import {
  GIT_WORKDIR_CORRUPT_CODE,
  isManagedV2Workdir,
  normalizeGitRepoUrl,
  parseLsTreeZ,
  quarantineV2Workdir,
  readWorkIdentity,
  runGitBytes,
  writeWorkIdentity,
} from './git-remote-view.ts';
import type {
  GitWorkdirNotice,
  ParsedTree,
  ParsedTreeEntry,
  RemoteCommitTreeView,
  WorkIdentity,
} from './git-remote-view.ts';

/**
 * git 网络子命令的低速上限参数。
 *
 * 与 v1 `src/sync/git/git-transport.ts` 里的同名常量**口径一致**。
 */
export const GIT_LOW_SPEED_ARGS: readonly string[] = [
  '-c',
  'http.lowSpeedLimit=1000',
  '-c',
  'http.lowSpeedTime=30',
];

/** 缺省提交作者（与 v1 保持一致的历史写法）。 */
export const GIT_DEFAULT_AUTHOR: GitAuthor = {
  name: 'DSH Config Sync',
  email: 'sync@dsh.local',
};

/** 缺省对象根目录（工作副本内相对路径）。 */
export const GIT_DEFAULT_OBJECTS_ROOT = 'objects';

/** v2 独立分支默认名：与 v1 默认分支物理隔离，避免老版本 `adopt` 白名单拒收 `objects/`。 */
export const GIT_V2_DEFAULT_BRANCH = 'dsh-sync-v2';

/** git 通道的只读凭据端口（HTTP(S) 远端按需取 token；值只进子进程 env，不落盘不进 argv）。 */
export interface GitProviderCredentials {
  readonly getToken: () => Promise<string | undefined>;
  /** HTTP Basic 认证用户名，缺省 oauth2（与 v1 GitTransport 同口径）。 */
  readonly username?: string;
}

/** 构造选项。 */
export interface GitProviderOptions {
  /** 工作副本根（v2 独立目录 `<syncDir>/v2/work` 或测试传入的已有仓库） */
  workdir: string;
  /** 远端仓库地址；传入时 `connect()` 自动初始化空工作副本并使 `origin`（含 `--push`）跟随它 */
  repoUrl?: string;
  /** HTTP(S) 远端凭据（按需解析 token，经 `GIT_CONFIG_COUNT` 注入认证头） */
  credentials?: GitProviderCredentials;
  /** 对象根目录（工作副本内相对路径），缺省 objects */
  objectsRoot?: string;
  /** 远端名，缺省 origin；显式传 '' 表示只本地提交不推送 */
  remote?: string;
  /** 分支名；缺省用工作副本当前分支 */
  branch?: string;
  /**
   * 是否在 `connect()` 时确保工作副本签出到 `branch`（不存在则建孤立分支 `--orphan`）。
   * 仅应在独立工作副本 / worktree 上开启，切勿在 v1 正在使用的共享工作副本上直接切走 HEAD。
   */
  isolatedBranch?: boolean;
  author?: GitAuthor;
  /** git 执行器（测试注入用），缺省 v1 `defaultGitExec` */
  exec?: GitExecFn;
  /** 单条 git 命令上限（毫秒），缺省 120_000 */
  timeoutMs?: number;
  signal?: AbortSignal;
  commitMessage?: string;
  id?: string;
  /** 工作副本隔离/恢复 notice 观察回调（缺省无操作；不影响主流程）。 */
  onNotice?: (notice: GitWorkdirNotice) => void;
}

/** 网络类 git 命令（带低速上限）。 */
const NETWORK_COMMANDS = new Set(['push', 'pull', 'fetch', 'ls-remote', 'clone']);

/** pin 中 commit oid 的合法形态（sha1 / sha256 git 对象名）。 */
const GIT_OID_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

/** 可选的批处理写入接口：一轮同步合并为单次 commit + 单次 push（Git 通道）。 */
export interface BatchWritableProvider {
  beginBatch(): Promise<void>;
  flushBatch(message?: string): Promise<void>;
  abortBatch(): Promise<void>;
}

/** 可选 provider 钩子：开启固定 pin 的逻辑树视图（duck-typed；无钩子 provider 不暴露该能力）。 */
export interface RemoteCommitTreeViewProvider {
  openRemoteCommitTreeView(pin?: ProviderReadPin): Promise<RemoteCommitTreeView>;
}

/** git provider。 */
export class GitProvider implements SyncProvider, DetailedListing, BatchWritableProvider {
  readonly id: string;
  readonly kind: ProviderKind = 'git';
  readonly capabilities: ReadonlySet<ProviderCapability>;

  private readonly workdir: string;
  private readonly repoUrl: string | undefined;
  private readonly credentials: GitProviderCredentials | undefined;
  private readonly objectsRoot: string;
  private readonly remote: string;
  private readonly configuredBranch: string | undefined;
  private readonly isolatedBranch: boolean;
  private readonly author: GitAuthor;
  private readonly exec: GitExecFn;
  private readonly timeoutMs: number;
  private readonly commitMessage: string;
  private readonly managedV2: boolean;
  private readonly onNotice: ((notice: GitWorkdirNotice) => void) | undefined;
  private branch: string | undefined;
  private signal: AbortSignal | undefined;
  private defaultPin: ProviderReadPin | undefined;
  /** 最近一次写/删成功后的本次远端提交（仅用于写后/删后复核；不改变 defaultPin）。 */
  private lastPostWritePin: { kind: 'git-commit'; oid: string } | undefined;
  private batchActive = false;
  private batchDirty = false;
  private batchHeadCaptured = false;
  private batchPrevHead: string | undefined;
  private batchPin: ProviderReadPin | undefined;
  /** 批内 write/remove 的复核期望；在 flushBatch push 成功后按新提交树核验。 */
  private batchExpectations = new Map<
    string,
    { readonly kind: 'write'; readonly hash: ContentHash } | { readonly kind: 'delete' }
  >();

  constructor(options: GitProviderOptions) {
    const workdir = options.workdir.trim();
    if (workdir === '') {
      throw new SyncTransportError('git provider is missing workdir', {
        kind: 'config',
        retryable: false,
        code: 'git-workdir-missing',
      });
    }
    this.id = options.id ?? `git:${workdir}`;
    this.capabilities = Object.freeze(
      new Set<ProviderCapability>(['list', 'read', 'write', 'delete', 'object-version']),
    );
    this.workdir = workdir;
    this.managedV2 = isManagedV2Workdir(workdir);
    this.repoUrl = options.repoUrl === undefined || options.repoUrl.trim() === ''
      ? undefined
      : options.repoUrl.trim();
    this.credentials = options.credentials;
    this.objectsRoot = normalizeRelDir(options.objectsRoot ?? GIT_DEFAULT_OBJECTS_ROOT);
    this.remote = options.remote ?? 'origin';
    this.configuredBranch = options.branch === undefined || options.branch.trim() === ''
      ? undefined
      : options.branch.trim();
    this.isolatedBranch = options.isolatedBranch === true;
    this.author = options.author ?? GIT_DEFAULT_AUTHOR;
    this.exec = options.exec ?? defaultGitExec;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.commitMessage = options.commitMessage ?? 'dsh-config-manager sync v2';
    this.onNotice = options.onNotice;
    this.signal = options.signal;
  }

  /** 冻结方法无 signal 参数：取消通道挂在实例上。 */
  setSignal(signal: AbortSignal | undefined): void {
    this.signal = signal;
  }

  /** 当前默认读 pin（尚未 connect/openRemotePin 时为 undefined）。 */
  get defaultReadPin(): ProviderReadPin | undefined {
    return this.defaultPin;
  }

  /** `beginBatch()` 记录的当轮 pin（写/flush/abort 不移动它）。 */
  get batchReadPin(): ProviderReadPin | undefined {
    return this.batchPin;
  }

  /* ════════════════════════════════════════════════════════════════
   * 写面（工作副本 staging/commit/push；不移动 defaultPin）
   * ════════════════════════════════════════════════════════════════ */

  /**
   * 开启批处理写入模式：批内 `write()` / `remove()` 仅落盘工作副本，
   * 由 `flushBatch()` 统一执行一次 `git add` + 一次 `commit` + 一次 `push`。
   */
  async beginBatch(): Promise<void> {
    await this.withWorkdir(async () => {
      this.batchActive = true;
      this.batchDirty = false;
      this.batchExpectations = new Map();
      this.batchPrevHead = await this.tryGitHeadLocked();
      this.batchHeadCaptured = true;
      this.batchPin = this.defaultPin;
    }, { op: 'v2-begin-batch' });
  }

  /** 提交并推送批内全部对象变更；推送失败自动回滚到批前 HEAD 并清理未追踪残留。 */
  async flushBatch(message = 'batch sync'): Promise<void> {
    if (!this.batchActive) return;
    if (!this.batchDirty) {
      if (this.batchExpectations.size > 0) {
        this.throwIfAborted();
        await this.withWorkdir(async () => {
          try {
            const head = await this.tryGitHeadLocked();
            if (head !== undefined) {
              await this.verifyBatchPushedLocked(head);
              this.lastPostWritePin = { kind: 'git-commit', oid: head };
            } else {
              for (const [key, expected] of this.batchExpectations) {
                if (expected.kind === 'write') {
                  throw providerConflict(
                    this.id,
                    key,
                    'post-batch verification: pushed batch has no commit for a written object',
                  );
                }
              }
            }
          } finally {
            this.resetBatchState();
          }
        }, { op: 'v2-flush-batch-verify' });
        return;
      }
      this.resetBatchState();
      return;
    }
    this.throwIfAborted();
    await this.withWorkdir(async () => {
      const prevHead = this.batchPrevHead;
      try {
        try {
          await this.stageAndCommitPath(this.objectsRoot, message);
          await this.push();
        } catch (err) {
          await this.rollbackBatch(prevHead);
          throw err;
        }
        // push 成功之后才做批写复核：基于「本次推送出去的提交」的 committed tree，
        // 不复用轮次旧 pin，也不读工作树；失败不回滚已推送的远端（下次 openRemotePin 看到它）。
        const pushedHead = await this.tryGitHeadLocked();
        if (pushedHead !== undefined) {
          await this.verifyBatchPushedLocked(pushedHead);
          this.lastPostWritePin = { kind: 'git-commit', oid: pushedHead };
        } else {
          for (const [key, expected] of this.batchExpectations) {
            if (expected.kind === 'write') {
              throw providerConflict(
                this.id,
                key,
                'post-batch verification: pushed batch has no commit for a written object',
              );
            }
          }
        }
      } finally {
        this.resetBatchState();
      }
    }, { op: 'v2-flush-batch' });
  }

  /** 中止批处理并回滚尚未推送的工作副本改动（幂等，未开批或无改动时为 no-op）。 */
  async abortBatch(): Promise<void> {
    if (!this.batchActive) return;
    const dirty = this.batchDirty;
    const prevHead = this.batchPrevHead;
    this.resetBatchState();
    if (!dirty) return;
    await this.withWorkdir(async () => {
      await this.rollbackBatch(prevHead);
    }, { op: 'v2-abort-batch' });
  }

  private resetBatchState(): void {
    this.batchActive = false;
    this.batchDirty = false;
    this.batchHeadCaptured = false;
    this.batchPrevHead = undefined;
    this.batchPin = undefined;
    this.batchExpectations = new Map();
  }

  /**
   * 批写/批删复核（flushBatch push 成功、workdir 锁内）：
   * 逐个期待对象在本次推送提交的树里核对字节 sha256 / 删除缺失；失败报 conflict。
   */
  private async verifyBatchPushedLocked(pushedHead: string): Promise<void> {
    if (this.batchExpectations.size === 0) return;
    const pin = { kind: 'git-commit', oid: pushedHead } as const;
    for (const [key, expected] of this.batchExpectations) {
      const lookup = await this.lookupBlobLocked(pushedHead, key);
      if (expected.kind === 'write') {
        if (!lookup.ok) {
          throw providerConflict(
            this.id,
            key,
            `post-batch verification found no object at pushed commit ${pushedHead.slice(0, 12)}`,
          );
        }
        const bytes = await this.readBlobAtLocked(pin, key);
        const actual = hashBytes(bytes);
        if (actual !== expected.hash) {
          throw providerConflict(
            this.id,
            key,
            `post-batch verification hash mismatch at pushed commit ${pushedHead.slice(0, 12)}: expected ${expected.hash} found ${actual}`,
          );
        }
        continue;
      }
      if (lookup.ok) {
        throw providerConflict(
          this.id,
          key,
          `post-batch verification found deleted object still present at pushed commit ${pushedHead.slice(0, 12)}`,
        );
      }
      if (lookup.reason !== 'notfound') {
        throw providerConflict(
          this.id,
          key,
          `post-batch verification could not prove deletion at pushed commit ${pushedHead.slice(0, 12)}`,
        );
      }
    }
  }

  private async captureBatchHeadLocked(): Promise<void> {
    if (this.batchHeadCaptured) return;
    this.batchPrevHead = await this.tryGitHeadLocked();
    this.batchHeadCaptured = true;
  }

  /* ════════════════════════════════════════════════════════════════
   * 锁（所有 git 操作含读面都经工作副本锁）
   * ════════════════════════════════════════════════════════════════ */

  /**
   * 所有工作副本操作都过这把锁（读面、connect/openRemotePin、write/remove/batch）。
   *
   * **等锁超时必须转成可重试形状**（SYNC-BUSY-02）：裸抛 `WorkdirLockError` 会让
   * `coordinator/errors.ts` 的 `classifyError` 把它归成 `permanent`。
   * 不做任何实例级重入：同一 provider 实例的并发调用也必须排队/超时失败，
   * 否则 openRemotePin 持锁 fetch 时并发 listDetailed 会绕过工作副本锁。
   */
  private async withWorkdir<T>(
    fn: () => Promise<T>,
    opts: { readOnly?: boolean; op?: string } = {},
  ): Promise<T> {
    try {
      return await withWorkdirLock(this.workdir, async () => {
        return await fn();
      }, {
        timeoutMs: this.timeoutMs,
        owner: {
          op: opts.op ?? (opts.readOnly === true ? 'v2-read' : 'v2-sync'),
          ...(opts.readOnly === true ? { readOnly: true } : {}),
        },
      });
    } catch (error) {
      if (error instanceof WorkdirLockError) {
        throw new SyncTransportError(
          'sync workdir is busy (code: workdir-busy): another sync task holds the lock',
          { kind: 'timeout', retryable: true, code: 'workdir-busy' },
        );
      }
      throw error;
    }
  }

  /* ════════════════════════════════════════════════════════════════
   * pin 建立 / connect / 工作副本身份与恢复
   * ════════════════════════════════════════════════════════════════ */

  /**
   * 建立并返回固定远端读 pin（`{kind:'git-commit', oid}`）：在 workdir 锁内显式 fetch
   * （已是远端最新也解析），只认远端分支提交；只有 `ls-remote` 确证远端为空时才初始化空仓。
   * 成功同时更新 `defaultReadPin` 并清理旧的 `lastPostWritePin`（避免旧验证 pin 比新默认 pin 更旧
   * 而被写后复核误用）；失败不改变既有 defaultPin / lastPostWritePin。
   */
  async openRemotePin(): Promise<ProviderReadPin> {
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      this.throwIfAborted();
      let pin: ProviderReadPin;
      try {
        pin = await this.establishPinLocked();
      } catch (err) {
        if (
          this.managedV2
          && err instanceof SyncTransportError
          && err.code === GIT_WORKDIR_CORRUPT_CODE
        ) {
          await this.quarantineAndNoticeLocked('workdir-corrupt');
          pin = await this.establishPinLocked();
        } else {
          throw err;
        }
      }
      this.defaultPin = pin;
      this.lastPostWritePin = undefined;
      return pin;
    }, { op: 'open-remote-pin' });
  }

  /** 建立会话：建立默认 pin（等价于 `openRemotePin()`，保留冻结 SyncProvider 签名）。 */
  async connect(): Promise<void> {
    await this.openRemotePin();
  }

  private async establishPinLocked(): Promise<ProviderReadPin> {
    await this.prepareManagedWorkdirLocked();
    try {
      await mkdir(this.workdir, { recursive: true });
    } catch (err) {
      throw this.fsFailure('mkdir workdir', err);
    }
    const inside = await this.tryGit(['rev-parse', '--is-inside-work-tree']);
    if (inside?.stdout.trim() !== 'true') {
      const init = await this.git(['init']);
      if (init.code !== 0) throw this.gitFailure('init', init.stderr);
    }
    if (this.repoUrl !== undefined && this.remote !== '') {
      await this.ensureRepositoryLocked(this.repoUrl);
    }

    const branch = await this.resolveBranchLocked();
    this.branch = branch;

    const remoteUrl = this.remote === '' ? undefined : await this.currentRemoteUrlLocked();
    if (this.remote !== '' && remoteUrl === undefined) {
      throw new SyncTransportError(`remote ${this.remote} is not configured on ${this.workdir}`, {
        kind: 'config',
        retryable: false,
        code: 'git-remote-missing',
      });
    }

    let pinOid: string;
    if (remoteUrl === undefined) {
      // 本地提交模式（remote === ''）：pin = 本地 HEAD；空仓时补一个空根提交承载 pin。
      if (this.isolatedBranch && this.configuredBranch !== undefined) {
        await this.ensureIsolatedBranchLocalLocked(this.configuredBranch);
      }
      pinOid = await this.resolveLocalHeadOrBootstrapLocked();
    } else {
      const remote = this.remote;
      const probe = await this.probeRemoteBranchLocked(remote, branch);
      if (probe.kind === 'exists') {
        await this.fetchRemoteBranchLocked(remote, branch);
        const resolved = await this.gitChecked(`rev-parse ${remote}/${branch}`, [
          'rev-parse', '--verify', `refs/remotes/${remote}/${branch}`,
        ]);
        const remoteOid = resolved.stdout.trim();
        if (!GIT_OID_RE.test(remoteOid)) {
          throw new SyncTransportError(`provider ${this.id}  remote branch oid is invalid: ${remoteOid}`, {
            kind: 'protocol',
            retryable: false,
            code: 'git-tree-unparsable',
          });
        }
        await this.checkoutTargetBranchLocked(branch, remoteOid);
        await this.reconcileToPinLocked(remoteOid);
        pinOid = remoteOid;
      } else if (probe.kind === 'empty') {
        // 远端确证为空：允许初始化空仓，但本地若残留旧分支/旧提交/工作树状态：
        //  - managed v2 workdir：整目录隔离改名重建（绝不把旧历史带进首次推送）；
        //  - 非 managed 目录：显式失败，不 reset/clean 用户工作区。
        if (await this.hasLocalStateLocked()) {
          if (!this.managedV2) {
            throw new SyncTransportError(
              `provider ${this.id}  remote is empty but non-managed workdir has local history/worktree state; refusing to reset/clean it`,
              { kind: 'config', retryable: false, code: 'git-empty-remote-local-history' },
            );
          }
          await this.quarantineAndNoticeLocked('empty-remote-stale-state');
          try {
            await mkdir(this.workdir, { recursive: true });
          } catch (err) {
            throw this.fsFailure('mkdir workdir', err);
          }
          const init = await this.git(['init']);
          if (init.code !== 0) throw this.gitFailure('init', init.stderr);
          if (this.repoUrl !== undefined && this.remote !== '') {
            await this.ensureRepositoryLocked(this.repoUrl);
          }
        }
        await this.checkoutEmptyRemoteBranchLocked(branch);
        pinOid = await this.createEmptyTreeCommitPinLocked();
      } else {
        throw new SyncTransportError(
          `remote ${remote} has branches but no refs/heads/${branch}; refusing to initialise a non-empty remote`,
          { kind: 'conflict', retryable: false, code: 'git-remote-branch-missing' },
        );
      }
    }

    await this.writeIdentityLocked(branch, remoteUrl);
    return { kind: 'git-commit', oid: pinOid };
  }

  /** 识别身份不符/损坏的专属 v2 workdir 并隔离重建（不触碰任意用户仓库）。 */
  private async prepareManagedWorkdirLocked(): Promise<void> {
    if (!this.managedV2) return;
    let exists = false;
    try {
      await stat(this.workdir);
      exists = true;
    } catch (err) {
      if (!isEnoent(err)) throw this.fsFailure('stat workdir', err);
    }
    if (!exists) return;
    let entries: string[];
    try {
      entries = await readdir(this.workdir);
    } catch (err) {
      if (isEnoent(err)) return;
      await this.quarantineAndNoticeLocked('workdir-unreadable');
      return;
    }
    if (entries.length === 0) return;

    const healthy = await this.managedGitHealthyLocked();
    if (!healthy) {
      await this.quarantineAndNoticeLocked('workdir-corrupt');
      return;
    }
    const identityRead = await readWorkIdentity(this.workdir);
    if (identityRead.kind === 'corrupt') {
      await this.quarantineAndNoticeLocked('identity-corrupt');
      return;
    }
    const originUrl = await this.currentRemoteUrlLocked();
    if (this.repoUrl !== undefined) {
      if (originUrl !== undefined && originUrl !== this.repoUrl) {
        await this.quarantineAndNoticeLocked('repo-url-mismatch');
        return;
      }
      const expected = normalizeGitRepoUrl(this.repoUrl);
      if (identityRead.kind === 'ok' && identityRead.identity.repoUrlNormalized !== expected) {
        await this.quarantineAndNoticeLocked('repo-url-mismatch');
        return;
      }
    } else if (identityRead.kind === 'ok' && originUrl !== undefined) {
      if (normalizeGitRepoUrl(originUrl) !== identityRead.identity.repoUrlNormalized) {
        await this.quarantineAndNoticeLocked('repo-url-mismatch');
        return;
      }
    }
    if (identityRead.kind === 'ok') {
      const identity = identityRead.identity;
      if (identity.objectsRoot !== this.objectsRoot) {
        await this.quarantineAndNoticeLocked('objects-root-mismatch');
        return;
      }
      if (this.configuredBranch !== undefined && identity.branch !== this.configuredBranch) {
        await this.quarantineAndNoticeLocked('branch-mismatch');
        return;
      }
    }
  }

  /** 专属 v2 workdir 的最小健康检查（.git 目录可读 + HEAD 形状合法）。 */
  private async managedGitHealthyLocked(): Promise<boolean> {
    const gitPath = join(this.workdir, '.git');
    const info = await stat(gitPath).catch(() => null);
    if (info === null || !info.isDirectory()) return false;
    const probe = await this.tryGit(['rev-parse', '--is-inside-work-tree']);
    if (probe?.stdout.trim() !== 'true') return false;
    try {
      const head = (await readFile(join(gitPath, 'HEAD'), 'utf8')).trim();
      return /^ref:\s*refs\/heads\/.+$/.test(head) || GIT_OID_RE.test(head);
    } catch {
      return false;
    }
  }

  private async quarantineAndNoticeLocked(reason: string): Promise<void> {
    let stalePath: string | undefined;
    try {
      stalePath = await quarantineV2Workdir(this.workdir);
    } catch {
      // 改名失败（并发/权限）：不吞成静默成功，交给后续 mkdir/init 报出真实错误。
      throw new SyncTransportError(`provider ${this.id}  failed to isolate stale v2 workdir (${reason})`, {
        kind: 'protocol',
        retryable: false,
        code: GIT_WORKDIR_CORRUPT_CODE,
      });
    }
    this.emitNotice({ kind: 'workdir-rebuilt', reason, stalePath });
  }

  private emitNotice(notice: GitWorkdirNotice): void {
    try {
      this.onNotice?.(notice);
    } catch {
      // 观测回调失败不影响主流程
    }
  }

  /** 解析/校验当前分支名（未配置时必须能确定一个本地分支，拒绝 detached HEAD）。 */
  private async resolveBranchLocked(): Promise<string> {
    if (this.configuredBranch !== undefined) return this.configuredBranch;
    const head = await this.tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    const name = head?.stdout.trim() ?? '';
    if (name !== '' && name !== 'HEAD') return name;
    const sym = await this.tryGit(['symbolic-ref', '--short', 'HEAD']);
    const symName = sym?.stdout.trim() ?? '';
    if (symName !== '') return symName;
    throw new SyncTransportError('working copy is on a detached HEAD; cannot determine the push branch', {
      kind: 'config',
      retryable: false,
      code: 'git-detached-head',
    });
  }

  private async currentRemoteUrlLocked(): Promise<string | undefined> {
    if (this.remote === '') return undefined;
    const res = await this.tryGit(['remote', 'get-url', this.remote]);
    const url = res?.stdout.trim();
    return url === undefined || url === '' ? undefined : url;
  }

  /** 让 `origin` 的 fetch/push URL 跟随 repoUrl（做法与 v1/runtime 同口径）。 */
  private async ensureRepositoryLocked(repoUrl: string): Promise<void> {
    const currentOrigin = await this.tryGit(['remote', 'get-url', this.remote]);
    if (currentOrigin === undefined) {
      const added = await this.git(['remote', 'add', this.remote, repoUrl]);
      if (added.code !== 0) throw this.gitFailure(`remote add ${this.remote}`, added.stderr);
    } else if (currentOrigin.stdout.trim() !== repoUrl) {
      const updated = await this.git(['remote', 'set-url', this.remote, repoUrl]);
      if (updated.code !== 0) throw this.gitFailure(`remote set-url ${this.remote}`, updated.stderr);
    }
    const currentPush = await this.tryGit(['remote', 'get-url', '--push', this.remote]);
    if (currentPush === undefined || currentPush.stdout.trim() !== repoUrl) {
      const updatedPush = await this.git(['remote', 'set-url', '--push', this.remote, repoUrl]);
      if (updatedPush.code !== 0) throw this.gitFailure(`remote set-url --push ${this.remote}`, updatedPush.stderr);
    }
  }

  /**
   * 探测远端目标分支：
   *  - `exists`：`ls-remote --exit-code` 明确给出该分支 oid；
   *  - `empty`：目标分支不存在且远端没有任何 head（确证为空，允许初始化）；
   *  - `branch-missing`：其他分支存在但目标分支缺失（不得静默初始化）。
   * 网络/认证错误由 `git()` 抛出，绝不当成「不存在」。
   */
  private async probeRemoteBranchLocked(
    remote: string,
    branch: string,
  ): Promise<{ kind: 'exists'; oid: string } | { kind: 'empty' } | { kind: 'branch-missing' }> {
    const ref = `refs/heads/${branch}`;
    const res = await this.git(['ls-remote', '--exit-code', remote, ref]);
    if (res.code === 0) {
      const line = res.stdout
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l.endsWith(`\t${ref}`));
      const oid = line?.split('\t')[0]?.trim() ?? '';
      if (GIT_OID_RE.test(oid)) return { kind: 'exists', oid };
    } else if (res.code !== 2) {
      throw this.gitFailure('ls-remote', res.stderr);
    }
    const heads = await this.gitChecked('ls-remote --heads', ['ls-remote', '--heads', remote]);
    const anyHead = heads.stdout.split('\n').some((l) => l.trim() !== '');
    return anyHead ? { kind: 'branch-missing' } : { kind: 'empty' };
  }

  /** 显式 fetch 远端目标分支到跟踪引用；任何失败向上抛出（不吞）。 */
  private async fetchRemoteBranchLocked(remote: string, branch: string): Promise<void> {
    const res = await this.git([
      'fetch', '--no-tags', remote,
      `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
    ]);
    if (res.code !== 0) throw this.gitFailure('fetch', res.stderr);
  }

  /** 确保工作副本签出到目标分支（isolated 分支不存在时建在 pin 上）。 */
  private async checkoutTargetBranchLocked(branch: string, remoteOid: string): Promise<void> {
    if (!this.isolatedBranch) return;
    const current = await this.tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (current?.stdout.trim() === branch) return;
    const localRef = await this.tryGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
    if (localRef !== undefined) {
      const checkout = await this.git([
        'checkout', ...(this.managedV2 ? ['-f'] : []), branch,
      ]);
      if (checkout.code !== 0) throw this.gitFailure(`checkout ${branch}`, checkout.stderr);
      return;
    }
    const checkout = await this.git(['checkout', '-B', branch, remoteOid]);
    if (checkout.code !== 0) throw this.gitFailure(`checkout -B ${branch}`, checkout.stderr);
  }

  /** 远端确证为空：切到孤立分支（保留本地仅有的分支语义），等待空根提交作为 pin。 */
  private async checkoutEmptyRemoteBranchLocked(branch: string): Promise<void> {
    if (!this.isolatedBranch) return;
    const current = await this.tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (current?.stdout.trim() === branch) return;
    const localRef = await this.tryGit(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
    if (localRef !== undefined) {
      const checkout = await this.git(['checkout', ...(this.managedV2 ? ['-f'] : []), branch]);
      if (checkout.code !== 0) throw this.gitFailure(`checkout ${branch}`, checkout.stderr);
      return;
    }
    const orphan = await this.git(['checkout', '--orphan', branch]);
    if (orphan.code !== 0) throw this.gitFailure(`checkout --orphan ${branch}`, orphan.stderr);
    await this.tryGit(['rm', '-rf', '--cached', '--ignore-unmatch', '.']);
  }

  private async ensureIsolatedBranchLocalLocked(targetBranch: string): Promise<void> {
    const current = await this.tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (current?.stdout.trim() === targetBranch) return;
    const localRef = await this.tryGit(['show-ref', '--verify', '--quiet', `refs/heads/${targetBranch}`]);
    if (localRef !== undefined) {
      const checkout = await this.git(['checkout', ...(this.managedV2 ? ['-f'] : []), targetBranch]);
      if (checkout.code !== 0) throw this.gitFailure(`checkout ${targetBranch}`, checkout.stderr);
      return;
    }
    const orphan = await this.git(['checkout', '--orphan', targetBranch]);
    if (orphan.code !== 0) throw this.gitFailure(`checkout --orphan ${targetBranch}`, orphan.stderr);
    await this.tryGit(['rm', '-rf', '--cached', '--ignore-unmatch', '.']);
  }

  /** 取本地 HEAD 提交；无提交（空仓/新孤立分支）时创建空根提交承载 git-commit pin。 */
  private async resolveLocalHeadOrBootstrapLocked(): Promise<string> {
    let head = await this.tryGitHeadLocked();
    if (head !== undefined) return head;
    const commit = await this.git([
      '-c', `user.name=${this.author.name}`,
      '-c', `user.email=${this.author.email}`,
      'commit', '--allow-empty', '-m', `${this.commitMessage}: initial empty`,
    ]);
    if (commit.code !== 0) throw this.gitFailure('initial empty commit', commit.stderr);
    head = await this.tryGitHeadLocked();
    if (head === undefined) {
      throw new SyncTransportError(`provider ${this.id}  unable to resolve HEAD after bootstrap`, {
        kind: 'protocol',
        retryable: false,
        code: 'git-head-unresolved',
      });
    }
    return head;
  }

  /**
   * 空远端初始化前的本地残留判据：有 HEAD/分支引用/工作树改动或非 .git 文件即视为有状态。
   * 只读探测（tryGit），不修改工作树。
   */
  private async hasLocalStateLocked(): Promise<boolean> {
    if ((await this.tryGitHeadLocked()) !== undefined) return true;
    const refs = await this.tryGit(['for-each-ref', '--format=%(refname)', 'refs/heads']);
    if ((refs?.stdout.trim() ?? '') !== '') return true;
    const status = await this.tryGit(['status', '--porcelain']);
    if ((status?.stdout.trim() ?? '') !== '') return true;
    const entries = await readdir(this.workdir).catch(() => null);
    if (entries !== null && entries.some((name) => name !== '.git')) return true;
    return false;
  }

  /**
   * 远端确证为空时的 pin：一个空 tree 的 commit 对象（不移动分支/工作树/远端）。
   *
   * 为什么不用本地 HEAD：反馈链里「远端空 + 本地残留提交」时本地 HEAD 不能冒充远端真值；
   * 合成空 tree commit 精确表达「远端已确认无任何对象」，首次真实写入仍是独立根提交。
   */
  private async createEmptyTreeCommitPinLocked(): Promise<string> {
    const tree = await this.git(['mktree']);
    if (tree.code !== 0) throw this.gitFailure('mktree empty', tree.stderr);
    const treeOid = tree.stdout.trim();
    if (!GIT_OID_RE.test(treeOid)) {
      throw new SyncTransportError(`provider ${this.id}  invalid empty tree oid: ${treeOid}`, {
        kind: 'protocol',
        retryable: false,
        code: 'git-tree-unparsable',
      });
    }
    const commit = await this.git([
      '-c', `user.name=${this.author.name}`,
      '-c', `user.email=${this.author.email}`,
      'commit-tree', treeOid,
      '-m', `${this.commitMessage}: empty remote`,
    ]);
    if (commit.code !== 0) throw this.gitFailure('commit-tree empty remote', commit.stderr);
    const oid = commit.stdout.trim();
    if (!GIT_OID_RE.test(oid)) {
      throw new SyncTransportError(`provider ${this.id}  invalid empty-remote pin oid: ${oid}`, {
        kind: 'protocol',
        retryable: false,
        code: 'git-pin-invalid',
      });
    }
    return oid;
  }

  /**
   * 把工作副本对齐到远端 pin：
   *  - 专属 v2 workdir：HEAD 与 pin 可证明祖先关系（或 objectsRoot 有未跟踪/修改）时
   *    `reset --hard <pin> + clean -fd -- <objectsRoot>`；无祖先关系报非快进 conflict。
   *  - 非专属目录：只 `merge --ff-only`，失败按既有分类抛出（绝不清用户目录）。
   */
  private async reconcileToPinLocked(pinOid: string): Promise<void> {
    const head = await this.tryGitHeadLocked();
    if (this.managedV2) {
      if (head === undefined) {
        await this.localChecked('reset --hard pin', ['reset', '--hard', pinOid]);
        await this.cleanObjectsLocked();
        return;
      }
      if (head === pinOid) {
        const dirty = await this.git(['status', '--porcelain', '--', this.objectsRoot]);
        if (dirty.code !== 0) throw this.gitFailure('status', dirty.stderr);
        if (dirty.stdout.trim() !== '') {
          await this.localChecked('reset --hard pin', ['reset', '--hard', pinOid]);
          await this.cleanObjectsLocked();
          this.emitNotice({ kind: 'workdir-recovered', reason: 'dirty-objects' });
        }
        return;
      }
      if (await this.isAncestorLocked(head, pinOid)) {
        await this.localChecked('reset --hard pin', ['reset', '--hard', pinOid]);
        await this.cleanObjectsLocked();
        return;
      }
      if (await this.isAncestorLocked(pinOid, head)) {
        // 本地领先 = 批/写提交后未推送的崩溃残留；远端 pin 是真值。
        await this.localChecked('reset --hard pin', ['reset', '--hard', pinOid]);
        await this.cleanObjectsLocked();
        this.emitNotice({ kind: 'workdir-recovered', reason: 'local-ahead' });
        return;
      }
      throw this.nonFastForwardError(head, pinOid);
    }

    if (head === undefined) {
      // 非专属目录：绝不 reset/clean 用户工作区；无 HEAD 时显式失败。
      throw new SyncTransportError(
        `provider ${this.id}  non-managed workdir has no HEAD; refusing to populate or reset it (use <syncDir>/v2/work)`,
        { kind: 'config', retryable: false, code: 'git-workdir-not-isolated' },
      );
    }
    if (head === pinOid) return;
    if (await this.isAncestorLocked(head, pinOid)) {
      const merge = await this.git(['merge', '--ff-only', pinOid]);
      if (merge.code !== 0) throw this.gitFailure('merge --ff-only', merge.stderr);
      return;
    }
    throw this.nonFastForwardError(head, pinOid);
  }

  private nonFastForwardError(head: string, pinOid: string): SyncTransportError {
    return new SyncTransportError(
      `provider ${this.id}  cannot fast-forward workdir ${head.slice(0, 12)} to remote pin ${pinOid.slice(0, 12)}`,
      { kind: 'conflict', retryable: false, code: 'git-non-fast-forward' },
    );
  }

  private async cleanObjectsLocked(): Promise<void> {
    const clean = await this.git(['clean', '-fd', '--', this.objectsRoot]);
    if (clean.code !== 0) throw this.gitFailure('clean objectsRoot', clean.stderr);
  }

  private async isAncestorLocked(ancestor: string, descendant: string): Promise<boolean> {
    if (ancestor === descendant) return true;
    const res = await this.git(['merge-base', '--is-ancestor', ancestor, descendant]);
    if (res.code === 0) return true;
    if (res.code === 1) return false;
    throw this.gitFailure('merge-base', res.stderr);
  }

  private async writeIdentityLocked(branch: string, remoteUrl: string | undefined): Promise<void> {
    if (!this.managedV2) return;
    const existing = await readWorkIdentity(this.workdir);
    const repoUrlNormalized = normalizeGitRepoUrl(this.repoUrl ?? remoteUrl ?? '');
    const createdAt =
      existing.kind === 'ok'
      && existing.identity.repoUrlNormalized === repoUrlNormalized
      && existing.identity.branch === branch
      && existing.identity.objectsRoot === this.objectsRoot
        ? existing.identity.createdAt
        : new Date().toISOString();
    const identity: WorkIdentity = {
      schemaVersion: 1,
      repoUrlNormalized,
      branch,
      objectsRoot: this.objectsRoot,
      createdAt,
    };
    try {
      await writeWorkIdentity(this.workdir, identity);
    } catch (err) {
      throw this.fsFailure('write workdir identity', err);
    }
  }

  /* ════════════════════════════════════════════════════════════════
   * 读面（只认 pin 的 committed tree；不读工作树/HEAD）
   * ════════════════════════════════════════════════════════════════ */

  /** 自检：仓库可读 + 远端是否配置/可 fetch。 */
  async test(): Promise<ProviderProbeResult> {
    try {
      await this.connect();
      const lines = [`git working copy usable: ${this.workdir}`, `branch: ${this.branch ?? '(unresolved)'}`];
      if (this.remote !== '') {
        const url = await this.tryGit(['remote', 'get-url', this.remote]);
        lines.push(url === undefined ? `remote ${this.remote} not configured (local commits only)` : `remote ${this.remote}: configured`);
      } else {
        lines.push('remote push is disabled');
      }
      return { ok: true, message: lines.join('; '), capabilities: this.capabilities };
    } catch (err) {
      return {
        ok: false,
        message: `git self-check failed: ${describeError(err)}`,
        hint: 'check that the working copy exists and was cloned by the v1 channel',
        capabilities: this.capabilities,
      };
    }
  }

  /**
   * 三态列表：只读 pin 指向的 committed tree 的对象根/前缀子树。
   *  - 树里对象根不存在 → `missing`；
   *  - 对象根存在、前缀子树不存在 → `ok([])`（确知为空，不是缺失）；
   *  - 对象根是文件/前缀是文件/出现 symlink(120000)/gitlink(160000) → `corrupt`（fail-closed）；
   *  - 树输出路径不是合法 UTF-8 → `corrupt` reason `git-path-encoding`；
   *  - 尚未建立 pin → 抛 `remote-pin-unavailable`（绝不回退工作树）。
   */
  async listDetailed(prefix: string, pin?: ProviderReadPin): Promise<ObjectListOutcome> {
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      const chosen = this.resolvePin(pin);
      const rootPath = this.objectsRoot;
      const root = await this.lsTree(chosen.oid, rootPath, false);
      if (!root.ok) return listCorrupt(root.reason, root.detail);
      if (root.entries.length === 0) return { kind: 'missing' };
      const rootEntry = root.entries.find((e) => e.path === rootPath) ?? root.entries[0];
      if (rootEntry === undefined) return { kind: 'missing' };
      const rootKind = this.classifyNonRegular(rootEntry);
      if (rootKind !== undefined) return listCorrupt(rootKind, `${rootEntry.mode} ${rootEntry.type}`);
      if (rootEntry.type !== 'tree') return listCorrupt('objects-root-not-directory', rootPath);

      const prefixNorm = normalizeListPrefix(prefix);
      if (prefixNorm === null) return listCorrupt('prefix-invalid', prefix);
      let listPath = rootPath;
      if (prefixNorm !== '') {
        listPath = `${rootPath}/${prefixNorm}`;
        const pre = await this.lsTree(chosen.oid, listPath, false);
        if (!pre.ok) return listCorrupt(pre.reason, pre.detail);
        if (pre.entries.length === 0) return listOk([]);
        const preEntry = pre.entries.find((e) => e.path === listPath) ?? pre.entries[0];
        if (preEntry === undefined) return listOk([]);
        const preKind = this.classifyNonRegular(preEntry);
        if (preKind !== undefined) return listCorrupt(preKind, `${preEntry.mode} ${preEntry.type}`);
        if (preEntry.type !== 'tree') return listCorrupt('prefix-not-directory', listPath);
      }

      const listed = await this.lsTree(chosen.oid, listPath, true);
      if (!listed.ok) return listCorrupt(listed.reason, listed.detail);
      const objects: RemoteObjectRef[] = [];
      for (const entry of listed.entries) {
        const kind = this.classifyNonRegular(entry);
        if (kind !== undefined) return listCorrupt(kind, `${entry.mode} ${entry.type} ${entry.path}`);
        if (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755')) {
          return listCorrupt('unsupported-entry-type', `${entry.mode} ${entry.type} ${entry.path}`);
        }
        if (!entry.path.startsWith(`${rootPath}/`)) {
          return listCorrupt('git-tree-unparsable', entry.path);
        }
        const key = entry.path.slice(rootPath.length + 1);
        const ref: RemoteObjectRef = { key };
        if (entry.size !== null) ref.size = entry.size;
        objects.push(ref);
      }
      objects.sort((a, b) => Buffer.compare(Buffer.from(a.key, 'utf8'), Buffer.from(b.key, 'utf8')));
      return listOk(objects);
    }, { readOnly: true, op: 'v2-list' });
  }

  /** 冻结契约入口：三态压成数组（missing/corrupt 抛既有稳定 code）。 */
  async list(prefix: string, pin?: ProviderReadPin): Promise<RemoteObjectRef[]> {
    const outcome = await this.listDetailed(prefix, pin);
    if (outcome.kind === 'ok') return outcome.objects;
    if (outcome.kind === 'missing') {
      throw new SyncTransportError(`provider ${this.id}  object root is not initialised: ${this.objectsRoot}`, {
        kind: 'notfound',
        retryable: false,
        code: 'object-list-missing',
      });
    }
    throw new SyncTransportError(`provider ${this.id}  object list unreadable: ${outcome.detail}`, {
      kind: 'protocol',
      retryable: false,
      code: 'object-list-corrupt',
    });
  }

  /** 读对象：`git cat-file blob` 取 pin 树中的 blob 字节（二进制安全，不读工作树）。 */
  async read(ref: RemoteObjectRef, pin?: ProviderReadPin): Promise<Uint8Array> {
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      const chosen = this.resolvePin(pin);
      return await this.readBlobAtLocked(chosen, ref.key);
    }, { readOnly: true, op: 'v2-read' });
  }

  /**
   * 写对象：落盘 → `git add` → `commit` → `push`。
   * 不移动 defaultPin；返回的 `version` 是该路径在新提交树中的 blob oid。
   */
  async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    void opts;
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      if (this.batchActive) {
        await this.captureBatchHeadLocked();
        const abs = this.absOf(key);
        try {
          await mkdir(dirname(abs), { recursive: true });
          await writeFile(abs, body);
        } catch (err) {
          throw this.fsFailure(`write ${key}`, err);
        }
        this.batchDirty = true;
        this.batchExpectations.set(this.objectKeyNormalized(key), {
          kind: 'write',
          hash: hashBytes(body),
        });
        return { key, size: body.byteLength };
      }
      const prevHead = await this.tryGitHeadLocked();
      const abs = this.absOf(key);
      try {
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, body);
      } catch (err) {
        throw this.fsFailure(`write ${key}`, err);
      }
      await this.stageAndCommit(key, `write ${key}`);
      try {
        await this.push();
      } catch (err) {
        // BUG-26：push 失败回滚本次未推送的本地提交，防止工作副本残留脏提交被后续读作「远端已存在」。
        await this.rollbackUnpushedCommit(prevHead, abs);
        throw err;
      }
      await this.capturePostWritePinLocked();
      const version = await this.versionOfHeadPathLocked(key);
      const ref: RemoteObjectRef = { key, size: body.byteLength };
      if (version !== undefined) ref.version = version;
      return ref;
    }, { op: 'v2-write' });
  }

  /** 删对象：删除 → 暂存删除 → 提交 → 推送（不移动 defaultPin）。 */
  async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
    if (opts?.ifMatch !== undefined) {
      // 没声明 conditional-write：拒绝「带条件的删除」而不是静默忽略（删除不可逆）。
      throw new SyncTransportError(
        `provider ${this.id}  conditional delete unsupported: ${key} (conditional-write not declared)`,
        { kind: 'protocol', retryable: false, code: 'provider-unsupported' },
      );
    }
    this.throwIfAborted();
    await this.withWorkdir(async () => {
      if (this.batchActive) {
        await this.captureBatchHeadLocked();
        const abs = this.absOf(key);
        try {
          await rm(abs, { force: false });
        } catch (err) {
          if (isEnoent(err)) {
            // 仍记录删除期待，flush 核验「该 key 在推送树里不存在」（不产生新提交）。
            this.batchExpectations.set(this.objectKeyNormalized(key), { kind: 'delete' });
            return; // 幂等
          }
          throw this.fsFailure(`delete ${key}`, err);
        }
        this.batchDirty = true;
        this.batchExpectations.set(this.objectKeyNormalized(key), { kind: 'delete' });
        return;
      }
      const prevHead = await this.tryGitHeadLocked();
      const abs = this.absOf(key);
      try {
        await rm(abs, { force: false });
      } catch (err) {
        if (isEnoent(err)) {
          // 没发生写入：保留已有的更新验证 pin；仅当从未写过时回落到当前 default pin
          // （若 key 在那里存在，复核会报仍在）。不能用旧 defaultPin 覆盖更新的验证 pin。
          if (this.lastPostWritePin === undefined && this.defaultPin?.kind === 'git-commit') {
            this.lastPostWritePin = { kind: 'git-commit', oid: this.defaultPin.oid };
          }
          return; // 幂等
        }
        throw this.fsFailure(`delete ${key}`, err);
      }
      await this.stageAndCommit(key, `delete ${key}`);
      try {
        await this.push();
      } catch (err) {
        await this.rollbackUnpushedCommit(prevHead, abs);
        throw err;
      }
      await this.capturePostWritePinLocked();
    }, { op: 'v2-remove' });
  }

  /**
   * 写前复核视图（write-guard 可选钩子）：仅当默认 pin 上的预检与期望不符时被调用，
   * 用于区分「默认 pin 陈旧」与「远端真的冲突」。
   * 显式 fetch 远端目标分支并以该提交为**本次预检专用的新鲜只读 pin**：
   * **不移动 defaultPin、不写 lastPostWritePin、不改变 batchPin 或其它会话读 pin，也不改工作树/HEAD**；
   * 失败路径同样保持旧 defaultPin。读取仍走 committed-tree plumbing。
   */
  async openWritePreVerify(): Promise<
    | { readonly kind: 'pinned'; readonly read: (ref: RemoteObjectRef) => Promise<Uint8Array> }
    | { readonly kind: 'deferred'; readonly detail: string }
  > {
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      this.throwIfAborted();
      let pin: { kind: 'git-commit'; oid: string } | undefined;
      if (this.remote !== '' && this.branch !== undefined) {
        const probe = await this.probeRemoteBranchLocked(this.remote, this.branch);
        if (probe.kind === 'exists') {
          await this.fetchRemoteBranchLocked(this.remote, this.branch);
          const resolved = await this.gitChecked(`rev-parse ${this.remote}/${this.branch}`, [
            'rev-parse', '--verify', `refs/remotes/${this.remote}/${this.branch}`,
          ]);
          const oid = resolved.stdout.trim();
          if (!GIT_OID_RE.test(oid)) {
            throw new SyncTransportError(`provider ${this.id}  remote branch oid is invalid: ${oid}`, {
              kind: 'protocol',
              retryable: false,
              code: 'git-tree-unparsable',
            });
          }
          pin = { kind: 'git-commit', oid };
          // 只把新鲜提交放进本次预检返回的 pinned 视图；绝不刷新 defaultPin / lastPostWritePin。
        }
      }
      if (pin === undefined) {
        if (this.defaultPin?.kind !== 'git-commit') {
          throw new SyncTransportError(
            `provider ${this.id}  pre-write verification pin unavailable (connect()/openRemotePin() not completed)`,
            { kind: 'config', retryable: false, code: 'remote-pin-unavailable' },
          );
        }
        pin = { kind: 'git-commit', oid: this.defaultPin.oid };
      }
      const resolvedPin = this.resolvePin(pin);
      return {
        kind: 'pinned' as const,
        read: async (ref: RemoteObjectRef): Promise<Uint8Array> => {
          this.throwIfAborted();
          return await this.withWorkdir(async () => {
            return await this.readBlobAtLocked(resolvedPin, ref.key);
          }, { readOnly: true, op: 'v2-pre-write-verify' });
        },
      };
    }, { op: 'v2-pre-write-verify-open' });
  }

  /**
   * 写后/删后复核视图（write-guard 可选钩子；不改冻结 SyncProvider 签名）：
   *  - 批写/批删进行中：`deferred` —— 复核延后到 `flushBatch()` push 成功后的新提交树；
   *  - 单写/单删成功：`pinned` —— 使用本次提交的 commit oid（不移动 defaultPin），
   *    读取仍走 committed-tree plumbing，不读工作树/HEAD 文件。
   */
  async openWritePostVerify(): Promise<
    | { readonly kind: 'pinned'; readonly read: (ref: RemoteObjectRef) => Promise<Uint8Array> }
    | { readonly kind: 'deferred'; readonly detail: string }
  > {
    if (this.batchActive) {
      return {
        kind: 'deferred',
        detail: 'batch write/remove is staged in the v2 workdir; commit/push and committed-tree verification happen in flushBatch',
      };
    }
    const pin = this.lastPostWritePin
      ?? (this.defaultPin?.kind === 'git-commit' ? { kind: 'git-commit' as const, oid: this.defaultPin.oid } : undefined);
    if (pin === undefined) {
      throw new SyncTransportError(
        `provider ${this.id}  post-write verification pin unavailable (no completed write and no default pin)`,
        { kind: 'config', retryable: false, code: 'remote-pin-unavailable' },
      );
    }
    const resolved = this.resolvePin(pin);
    return {
      kind: 'pinned',
      read: async (ref: RemoteObjectRef): Promise<Uint8Array> => {
        this.throwIfAborted();
        return await this.withWorkdir(async () => {
          return await this.readBlobAtLocked(resolved, ref.key);
        }, { readOnly: true, op: 'v2-post-write-verify' });
      },
    };
  }

  /**
   * 固定 pin 逻辑树视图（B-12(a)，可选 duck-typed 钩子；不改冻结 SyncProvider 签名）。
   *
   * - 在 pin 指向的 committed-tree 上递归列出 objectsRoot 下的对象键，并按 key/ref 读取；
   * - pin 可显式传入，缺省取 `connect()` / `openRemotePin()` 建立的固定 pin；视图创建后 pin 冻结，
   *   远端/工作区后续变化或 defaultPin 推进都不改变已有视图；
   * - 只读 committed-tree plumbing（`ls-tree` / `cat-file`），不读工作树/HEAD，不移动 defaultPin、
   *   不写 lastPostWritePin/batchPin、不启动写或推送；
   * - 缺 pin / pin 提交对象不在本地对象库 → `remote-pin-unavailable`；对象根缺失 →
   *   `object-list-missing`；对象根/前缀损坏 → `object-list-corrupt`；绝不伪造空树。
   */
  async openRemoteCommitTreeView(pin?: ProviderReadPin): Promise<RemoteCommitTreeView> {
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      this.throwIfAborted();
      const resolved = this.resolvePin(pin);
      // 校验 pin 指向的提交对象在本地对象库可用（显式传入但未 fetch 的 pin 必须显式 unavailable）。
      const probe = await this.git(['cat-file', '-e', `${resolved.oid}^{commit}`]);
      if (probe.code !== 0) {
        throw new SyncTransportError(
          `provider ${this.id}  pinned commit is unavailable in the workdir: ${resolved.oid}`,
          { kind: 'notfound', retryable: false, code: 'remote-pin-unavailable' },
        );
      }
      const viewPin = { kind: 'git-commit' as const, oid: resolved.oid };
      const view: RemoteCommitTreeView = {
        kind: 'pinned' as const,
        pin: viewPin,
        listDetailed: async (prefix = '') => {
          const outcome = await this.listDetailed(prefix, viewPin);
          // 根级空树（objectsRoot 存在但没有任何逻辑对象）按 missing 呈现，不返回 ok([]) 假阴性。
          if (
            outcome.kind === 'ok'
            && outcome.objects.length === 0
            && normalizeListPrefix(prefix) === ''
          ) {
            return { kind: 'missing' as const };
          }
          return outcome;
        },
        list: async (prefix = '') => {
          const outcome = await view.listDetailed(prefix);
          if (outcome.kind === 'ok') return outcome.objects;
          if (outcome.kind === 'missing') throw objectListMissing(this.id, prefix);
          throw objectListCorrupt(this.id, prefix, `${outcome.reason}: ${outcome.detail}`);
        },
        read: async (ref: RemoteObjectRef | string): Promise<Uint8Array> => {
          const target: RemoteObjectRef = typeof ref === 'string' ? { key: ref } : ref;
          return await this.read(target, viewPin);
        },
      };
      return view;
    }, { readOnly: true, op: 'v2-remote-commit-tree-view-open' });
  }

  /** 记录单写/单删成功后的验证 pin（本次生成的提交；不改变 defaultPin）。 */
  private async capturePostWritePinLocked(): Promise<void> {
    const head = await this.tryGitHeadLocked();
    this.lastPostWritePin = head === undefined ? undefined : { kind: 'git-commit', oid: head };
  }

  /**
   * 版本：该路径在 pin tree 中的 blob oid（不透明字符串）；缺路径返回 undefined。
   * 绝不使用本地 HEAD / `git log` 工作树。
   */
  async getVersion(key: string, pin?: ProviderReadPin): Promise<string | undefined> {
    this.throwIfAborted();
    return await this.withWorkdir(async () => {
      const chosen = this.resolvePin(pin);
      const lookup = await this.lookupBlobLocked(chosen.oid, key);
      if (!lookup.ok) return undefined;
      return lookup.oid;
    }, { readOnly: true, op: 'v2-object-version' });
  }

  /** 端到端复核（R-02）：从同一 pin 的 tree 读字节并比对 sha256，不另读工作树。 */
  async checkIntegrity(
    ref: RemoteObjectRef,
    expected: ContentHash,
    pin?: ProviderReadPin,
  ): Promise<IntegrityVerdict> {
    let bytes: Uint8Array;
    try {
      bytes = await this.read(ref, pin);
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') return 'missing';
      throw err;
    }
    return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
  }

  /* ════════════════════════════════════════════════════════════════
   * committed-tree 读取辅助
   * ════════════════════════════════════════════════════════════════ */

  /** 解析显式 pin 或 defaultPin；未建立/形态非法一律 fail-closed。 */
  private resolvePin(pin?: ProviderReadPin): { kind: 'git-commit'; oid: string } {
    const chosen = pin ?? this.defaultPin;
    if (chosen === undefined) {
      throw new SyncTransportError(
        `provider ${this.id}  remote read pin unavailable (connect()/openRemotePin() not completed)`,
        { kind: 'config', retryable: false, code: 'remote-pin-unavailable' },
      );
    }
    if (chosen.kind !== 'git-commit') {
      throw new SyncTransportError(`provider ${this.id}  unsupported read pin kind: ${chosen.kind}`, {
        kind: 'config',
        retryable: false,
        code: 'git-pin-kind-unsupported',
      });
    }
    const oid = chosen.oid.trim();
    if (!GIT_OID_RE.test(oid)) {
      throw new SyncTransportError(`provider ${this.id}  invalid git-commit read pin oid`, {
        kind: 'config',
        retryable: false,
        code: 'git-pin-invalid',
      });
    }
    return { kind: 'git-commit', oid };
  }

  private async lsTree(oid: string, pathArg: string, recursive: boolean): Promise<ParsedTree> {
    const args = [
      '-c', 'core.quotepath=false',
      'ls-tree', ...(recursive ? ['-r'] : []), '-l', '-z', oid, '--', pathArg,
    ];
    const res = await runGitBytes(this.workdir, args, {
      ...(this.timeoutMs === undefined ? {} : { timeoutMs: this.timeoutMs }),
      ...(this.signal === undefined ? {} : { signal: this.signal }),
    });
    if (res.code !== 0) throw this.gitFailure('ls-tree', res.stderr);
    return parseLsTreeZ(res.stdout);
  }

  private classifyNonRegular(entry: ParsedTreeEntry): string | undefined {
    if (entry.mode === '120000' || entry.mode === '160000' || entry.type === 'commit') {
      return 'unsupported-entry-type';
    }
    return undefined;
  }

  /**
   * 查 pin 树里的精确 blob 条目；symlink/gitlink/非常规类型直接抛 unsupported-entry-type。
   */
  private async lookupBlobLocked(
    treeish: string,
    key: string,
  ): Promise<
    | { ok: true; oid: string; size: number | null; path: string }
    | { ok: false; reason: 'notfound' | 'not-blob' }
  > {
    const treePath = this.treePathOf(key);
    const parsed = await this.lsTree(treeish, treePath, false);
    if (!parsed.ok) {
      const message = parsed.reason === 'git-path-encoding'
        ? 'corrupt: git-path-encoding'
        : `corrupt: ${parsed.reason}: ${parsed.detail}`;
      throw new SyncTransportError(`provider ${this.id}  ${message}`, {
        kind: 'protocol',
        retryable: false,
        code: parsed.reason,
      });
    }
    const entry = parsed.entries.find((e) => e.path === treePath);
    if (entry === undefined) return { ok: false, reason: 'notfound' };
    if (this.classifyNonRegular(entry) !== undefined) {
      throw new SyncTransportError(
        `provider ${this.id}  unsupported entry type (${entry.mode}) at ${key}`,
        { kind: 'protocol', retryable: false, code: 'unsupported-entry-type' },
      );
    }
    if (entry.type !== 'blob') return { ok: false, reason: 'not-blob' };
    if (entry.mode !== '100644' && entry.mode !== '100755') {
      throw new SyncTransportError(
        `provider ${this.id}  unsupported entry mode (${entry.mode}) at ${key}`,
        { kind: 'protocol', retryable: false, code: 'unsupported-entry-type' },
      );
    }
    return { ok: true, oid: entry.oid, size: entry.size, path: treePath };
  }

  private async readBlobAtLocked(
    pin: { kind: 'git-commit'; oid: string },
    key: string,
  ): Promise<Uint8Array> {
    const lookup = await this.lookupBlobLocked(pin.oid, key);
    if (!lookup.ok) {
      if (lookup.reason === 'notfound') {
        throw new SyncTransportError(`provider ${this.id}  object not found: ${key}`, {
          kind: 'notfound',
          retryable: false,
        });
      }
      throw new SyncTransportError(`provider ${this.id}  object path is not a blob: ${key}`, {
        kind: 'protocol',
        retryable: false,
        code: 'git-object-not-blob',
      });
    }
    if (lookup.size !== null && lookup.size > SYNC_V2_MAX_OBJECT_BYTES) {
      throw this.objectTooLarge(lookup.size);
    }
    const res = await runGitBytes(
      this.workdir,
      ['-c', 'protocol.ext.allow=never', 'cat-file', 'blob', lookup.oid],
      {
        ...(this.timeoutMs === undefined ? {} : { timeoutMs: this.timeoutMs }),
        ...(this.signal === undefined ? {} : { signal: this.signal }),
      },
    );
    if (res.code !== 0) throw this.gitFailure('cat-file', res.stderr);
    if (res.stdout.byteLength > SYNC_V2_MAX_OBJECT_BYTES) {
      throw this.objectTooLarge(res.stdout.byteLength);
    }
    return new Uint8Array(res.stdout);
  }

  private objectTooLarge(bytes: number): SyncTransportError {
    return new SyncTransportError(
      `provider ${this.id}  object-too-large: bytes=${String(bytes)} limit=${String(SYNC_V2_MAX_OBJECT_BYTES)}`,
      { kind: 'protocol', retryable: false, code: 'object-too-large' },
    );
  }

  private async versionOfHeadPathLocked(key: string): Promise<string | undefined> {
    try {
      const lookup = await this.lookupBlobLocked('HEAD', key);
      return lookup.ok ? lookup.oid : undefined;
    } catch {
      return undefined;
    }
  }

  /** 逻辑 key → pin 树内路径（拒绝越界/反斜杠/绝对路径/`.`/`..`）。 */
  private treePathOf(key: string): string {
    return `${this.objectsRoot}/${this.objectKeyNormalized(key)}`;
  }

  /** 逻辑 key → 工作副本绝对路径（只用于 staging/commit 写面）。 */
  private absOf(key: string): string {
    const normalized = this.objectKeyNormalized(key);
    return join(this.workdir, ...this.objectsRoot.split('/'), ...normalized.split('/'));
  }

  private objectKeyNormalized(key: string): string {
    const reject = (): never => {
      throw new SyncTransportError(`object key out of range: ${String(key)}`, {
        kind: 'config',
        retryable: false,
        code: 'git-key-escape',
      });
    };
    if (typeof key !== 'string' || key.trim() === '') reject();
    const raw = key as string;
    if (raw.includes('\\') || raw.includes('\u0000') || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) reject();
    const segments = raw.split('/').filter((s) => s !== '');
    if (segments.length === 0) reject();
    for (const seg of segments) {
      if (seg === '.' || seg === '..') reject();
      if (/[\u0000-\u001f]/.test(seg)) reject();
    }
    return segments.join('/');
  }

  /* ════════════════════════════════════════════════════════════════
   * 写面内部实现（staging/commit/push/rollback）
   * ════════════════════════════════════════════════════════════════ */

  /** 暂存 + 提交单个对象路径；「没有改动」按成功处理（内容相同＝已经是目标状态）。 */
  private async stageAndCommit(key: string, what: string): Promise<void> {
    await this.stageAndCommitPath(`${this.objectsRoot}/${this.objectKeyNormalized(key)}`, what);
  }

  /** 暂存 + 提交指定相对路径（单对象或整个 objectsRoot）。 */
  private async stageAndCommitPath(rel: string, what: string): Promise<void> {
    let added = await this.git(['add', '-A', '--', rel]);
    if (added.code !== 0 && /sparse-checkout/i.test(added.stderr)) {
      // v1 工作副本默认启用 sparse cone（只含 snapshots/blobs/latest），按需把 objectsRoot 纳入 cone 后重试
      await this.git(['sparse-checkout', 'add', this.objectsRoot]);
      added = await this.git(['add', '-A', '--', rel]);
    }
    if (added.code !== 0) {
      throw this.gitFailure(`stage ${rel}`, added.stderr);
    }
    const commit = await this.git([
      '-c',
      `user.name=${this.author.name}`,
      '-c',
      `user.email=${this.author.email}`,
      'commit',
      '-m',
      `${this.commitMessage}: ${what}`,
      '--',
      rel,
    ]);
    if (commit.code === 0) return;
    const text = `${commit.stdout}\n${commit.stderr}`;
    if (/nothing to commit|no changes added/i.test(text)) return;
    throw this.gitFailure(`commit ${rel}`, text);
  }

  private async push(): Promise<void> {
    if (this.remote === '') return;
    if (this.branch === undefined) {
      throw new SyncTransportError('branch unresolved (call connect() first); refusing to push', {
        kind: 'config',
        retryable: false,
        code: 'git-branch-unknown',
      });
    }
    const res = await this.git(['push', this.remote, `HEAD:${this.branch}`]);
    if (res.code !== 0) throw this.gitFailure('push', res.stderr);
  }

  /** BUG-26：push 失败后回滚未推送的本地提交，恢复工作副本到 push 前状态。 */
  private async rollbackUnpushedCommit(prevHead: string | undefined, abs: string): Promise<void> {
    if (prevHead !== undefined && prevHead !== '') {
      await this.tryGit(['reset', '--hard', prevHead]);
      return;
    }
    await this.tryGit(['update-ref', '-d', 'HEAD']);
    await rm(abs, { force: true }).catch(() => undefined);
  }

  /** 批处理失败/取消时整体回滚到批前 HEAD 并清理 objectsRoot 下的未追踪残留。 */
  private async rollbackBatch(prevHead: string | undefined): Promise<void> {
    if (prevHead !== undefined && prevHead !== '') {
      await this.tryGit(['reset', '--hard', prevHead]);
      await this.tryGit(['clean', '-fd', '--', this.objectsRoot]);
      return;
    }
    await this.tryGit(['update-ref', '-d', 'HEAD']);
    await this.tryGit(['rm', '-rf', '--cached', '--ignore-unmatch', '--', this.objectsRoot]);
    await rm(join(this.workdir, ...this.objectsRoot.split('/')), { recursive: true, force: true }).catch(() => undefined);
  }

  /* ════════════════════════════════════════════════════════════════
   * git 执行与错误分类
   * ════════════════════════════════════════════════════════════════ */

  private async tryGitHeadLocked(): Promise<string | undefined> {
    const res = await this.tryGit(['rev-parse', '--verify', '--quiet', 'HEAD']);
    const oid = res?.stdout.trim();
    return oid === undefined || oid === '' ? undefined : oid;
  }

  /** 执行 git 并强制非 0 退出抛错（不吞 fetch/merge/add/commit 失败）。 */
  private async gitChecked(
    what: string,
    args: string[],
  ): Promise<{ stdout: string; stderr: string; code: number }> {
    const res = await this.git(args);
    if (res.code !== 0) throw this.gitFailure(what, res.stderr);
    return res;
  }

  private async localChecked(
    what: string,
    args: string[],
  ): Promise<{ stdout: string; stderr: string; code: number }> {
    const res = await this.git(args);
    if (res.code !== 0) throw this.gitFailure(what, res.stderr);
    return res;
  }

  /** 执行 git（网络子命令自动加低速上限，按需注入 HTTP 认证头）。 */
  private async git(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
    this.throwIfAborted();
    const isNetwork = args.some((a) => NETWORK_COMMANDS.has(a));
    // 注意：`ls-remote` 不认识 `--no-progress`（会把它当成匹配 pattern ⇒ 过滤掉全部引用），
    // 因此只对会输出进度的网络子命令追加它。
    const subcommand = args[0] ?? '';
    const finalArgs = isNetwork
      ? [...GIT_LOW_SPEED_ARGS, ...args, ...(subcommand === 'ls-remote' ? [] : ['--no-progress'])]
      : args;
    let token = '';
    const env: Record<string, string> = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' };
    if (isNetwork && this.repoUrl !== undefined && /^https?:\/\//i.test(this.repoUrl) && this.credentials !== undefined) {
      const resolved = await this.credentials.getToken();
      if (typeof resolved === 'string' && resolved.trim() !== '') {
        token = resolved.trim();
        Object.assign(env, credentialHeaderEnv(this.repoUrl, this.credentials.username ?? 'oauth2', token));
      }
    }
    const result = await this.exec('git', finalArgs, {
      cwd: this.workdir,
      timeoutMs: this.timeoutMs,
      // 非交互：不让 git 在无终端环境下卡在凭据提示上（v1 同口径）
      env,
    });
    if (result.code !== 0 && isNetwork) {
      // 非快进/远端仓库无效先显式映射；其余按既有网络分类（认证/网络/超时/冲突）抛出。
      if (isNonFastForwardText(result.stderr) || isRemoteRepositoryInvalidText(result.stderr)) {
        throw this.transportFailure(args[0] ?? 'git', result.stderr, token);
      }
      const classified = classifyNetworkErrorText(result.stderr);
      if (classified.kind !== 'unknown') {
        throw this.transportFailure(args[0] ?? 'git', result.stderr, token);
      }
    }
    return result;
  }

  /** 执行 git 并容忍失败（仅用于只读探测/回滚清理；不会用于 fetch/merge 主路径）。 */
  private async tryGit(args: string[]): Promise<{ stdout: string; stderr: string; code: number } | undefined> {
    try {
      const res = await this.git(args);
      return res.code === 0 ? res : undefined;
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'timeout') throw err;
      return undefined;
    }
  }

  /** git 非 0 退出 → 分类错误（不吞可重试/鉴权/非快进语义）。 */
  private gitFailure(what: string, stderr: string): SyncTransportError {
    return this.transportFailure(what, stderr, '');
  }

  private transportFailure(what: string, stderr: string, token: string): SyncTransportError {
    const first = firstLine(stderr);
    const message = `provider ${this.id} ${what} failed: ${maskSecret(first, token)}`;
    if (isNonFastForwardText(stderr)) {
      return new SyncTransportError(message, { kind: 'conflict', retryable: false, code: 'git-non-fast-forward' });
    }
    if (isRemoteRepositoryInvalidText(stderr)) {
      return new SyncTransportError(message, { kind: 'config', retryable: false, code: 'git-repository-invalid' });
    }
    if (this.managedV2 && isWorkdirCorruptText(stderr)) {
      return new SyncTransportError(message, {
        kind: 'protocol',
        retryable: false,
        code: GIT_WORKDIR_CORRUPT_CODE,
      });
    }
    const classified = classifyNetworkErrorText(stderr);
    if (classified.kind !== 'unknown') {
      return new SyncTransportError(message, {
        kind: classified.kind,
        retryable: classified.retryable,
      });
    }
    return new SyncTransportError(message, { kind: 'protocol', retryable: false });
  }

  /** 文件系统失败 → 分类错误。 */
  private fsFailure(what: string, err: unknown): SyncTransportError {
    return new SyncTransportError(`provider ${this.id} ${what} failed: ${describeError(err)}`, {
      kind: 'protocol',
      retryable: false,
      cause: err,
    });
  }

  /** 取消检查。 */
  private throwIfAborted(): void {
    if (this.signal?.aborted === true) {
      throw new SyncTransportError('provider operation cancelled', {
        kind: 'timeout',
        retryable: false,
        code: 'provider-aborted',
      });
    }
  }
}

/* ══════════════════════════════════════════════════════════════════
 * 文本分类与路径辅助
 * ══════════════════════════════════════════════════════════════════ */

function isNonFastForwardText(text: string): boolean {
  return /non-fast-forward|not possible to fast-forward|refusing to merge unrelated histories|unrelated histories|non-fast forward|fetch first|\[rejected\]|diverged/i
    .test(text);
}

function isRemoteRepositoryInvalidText(text: string): boolean {
  return /does not appear to be a git repository|repository .* does not exist|is not a git repository/i.test(text)
    && !/fatal: not a git repository \(or any of the parent directories\)/i.test(text);
}

function isWorkdirCorruptText(text: string): boolean {
  return /fatal: not a git repository|index file corrupt|bad object|loose object|invalid object name|reference is not a tree|unable to read tree|object file .* is empty|needs a single revision|bad revision/i
    .test(text);
}

/** 归一列表前缀：过滤空段并拒绝 `..`/反斜杠/控制字符（非法前缀返回 null）。 */
function normalizeListPrefix(prefix: string): string | null {
  if (prefix.includes('\\') || prefix.includes('\u0000')) return null;
  const segments = prefix.split('/').filter((s) => s !== '');
  for (const seg of segments) {
    if (seg === '.' || seg === '..') return null;
    if (/[\u0000-\u001f]/.test(seg)) return null;
  }
  return segments.join('/');
}

/** 归一相对目录（去前后斜杠、统一分隔符）。 */
function normalizeRelDir(raw: string): string {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  return cleaned === '' ? GIT_DEFAULT_OBJECTS_ROOT : cleaned;
}

/** 是否 ENOENT。 */
function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

/** 只取首行，避免把多行 stderr 灌进错误文案。 */
function firstLine(text: string): string {
  const line = text.split('\n').find((l) => l.trim() !== '');
  return line === undefined ? '(no output)' : line.trim();
}

/** 脱敏错误文本中的 token（原文与 URL 编码形态），防止凭据进入异常消息。 */
function maskSecret(text: string, token: string): string {
  if (token.length < 4) return text;
  return text.split(token).join('[REDACTED]').split(encodeURIComponent(token)).join('[REDACTED]');
}

/** 错误文案归一。 */
function describeError(err: unknown): string {
  if (isSyncTransportError(err)) return `${err.message} (${err.kind})`;
  return err instanceof Error ? err.message : String(err);
}
