/**
 * git provider（WS-C）。
 *
 * ## 为什么「组合 v1」而不是重写协议栈
 *
 * v1 的 git 通道（`src/sync/git/git-transport.ts`）已经解决了两件最容易写错的事：
 * 1. 工作副本生命周期（partial+sparse clone、origin 跟随、锁）；
 * 2. 网络子命令的**有界执行**（超时杀整棵进程树、低速上限、credential helper 回落）。
 *
 * 所以本文件只做薄适配：**复用 v1 的工作副本与执行器**（`defaultGitExec`，`GitExecFn` 可注入），
 * 在同一个副本上给出「对象级」语义：一个 key = 副本内一个文件，版本 = 该路径最后一次提交的 sha。
 * 协议栈（clone/push 的认证、限速、树形操作）一行没重写。
 *
 * ## 能力口径（诚实优先）
 *
 * - `list / read / write / delete / object-version`：声明。版本来自 `git log -1 --format=%H -- <path>`，
 *   是真正的「对象级版本」，不是拿分支指针冒充。
 * - `conditional-write`：**不声明**。git 的 CAS 只在**分支 ref** 级别（`--force-with-lease` /
 *   非快进拒绝），无法表达「对象 X 必须等于版本 Y 才允许写」。声称支持就是给 R-06 造假成功窗口，
 *   因此这里交给 write-guard 走「单写者 + 版本复核」降级路径。
 * - `encryption`：不声明（同 WS-C 其它通道，语义未定，上报队长裁决）。
 *
 * ## 代价（报告里如实写）
 *
 * 每次 `write` 一个对象 = 一次 commit + 一次 push。对象多时延迟与远端历史条目都会变多；
 * 批量提交需要「多 key 一次 commit」的接口，而冻结的 9 方法里没有，故不在本文件自作主张扩展。
 */
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type {
  ContentHash,
  IntegrityVerdict,
  ProviderCapability,
  ProviderKind,
  ProviderProbeResult,
  RemoteObjectRef,
  SyncProvider,
} from '../contracts.ts';
import { hashBytes } from '../core/handlers/conflict.ts';
import { classifyNetworkErrorText, isSyncTransportError, SyncTransportError } from '../../transport.ts';
import { defaultGitExec } from '../../git/git-transport.ts';
import type { GitAuthor, GitExecFn } from '../../git/git-transport.ts';
import { credentialHeaderEnv } from '../../git/credential-auth.ts';
import { withWorkdirLock, WorkdirLockError } from '../../../utils/workdir-lock.ts';
import { listCorrupt, listOk } from './listing.ts';
import type { DetailedListing, ObjectListOutcome } from './listing.ts';

/**
 * git 网络子命令的低速上限参数。
 *
 * 与 v1 `src/sync/git/git-transport.ts` 里的同名常量**口径一致**（那边是模块私有、未导出，
 * 这里按同值重声明：模块私有不构成「v1 提供了该能力」，只能照抄口径，不能猜）。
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
}

/** 网络类 git 命令（带低速上限）。 */
const NETWORK_COMMANDS = new Set(['push', 'pull', 'fetch', 'ls-remote', 'clone']);

/** 可选的批处理写入接口：一轮同步合并为单次 commit + 单次 push（Git 通道）。 */
export interface BatchWritableProvider {
  beginBatch(): Promise<void>;
  flushBatch(message?: string): Promise<void>;
  abortBatch(): Promise<void>;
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
  private branch: string | undefined;
  private lastFetchAtMs = 0;
  private signal: AbortSignal | undefined;
  private batchActive = false;
  private batchDirty = false;
  private batchHeadCaptured = false;
  private batchPrevHead: string | undefined;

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
    this.signal = options.signal;
  }

  /** 冻结方法无 signal 参数：取消通道挂在实例上。 */
  setSignal(signal: AbortSignal | undefined): void {
    this.signal = signal;
  }

  /**
   * 开启批处理写入模式：批内 `write()` / `remove()` 仅落盘工作副本，
   * 由 `flushBatch()` 统一执行一次 `git add` + 一次 `commit` + 一次 `push`。
   */
  async beginBatch(): Promise<void> {
    this.batchActive = true;
    this.batchDirty = false;
    this.batchHeadCaptured = false;
    this.batchPrevHead = undefined;
  }

  /** 提交并推送批内全部对象变更；推送失败自动回滚到批前 HEAD 并清理未追踪残留。 */
  async flushBatch(message = 'batch sync'): Promise<void> {
    if (!this.batchActive) return;
    if (!this.batchDirty) {
      this.resetBatchState();
      return;
    }
    this.throwIfAborted();
    await this.withLock(async () => {
      const prevHead = this.batchPrevHead;
      try {
        await this.stageAndCommitPath(this.objectsRoot, message);
        await this.push();
      } catch (err) {
        await this.rollbackBatch(prevHead);
        throw err;
      } finally {
        this.resetBatchState();
      }
    });
  }

  /** 中止批处理并回滚尚未推送的工作副本改动（幂等，未开批或无改动时为 no-op）。 */
  async abortBatch(): Promise<void> {
    if (!this.batchActive) return;
    const dirty = this.batchDirty;
    const prevHead = this.batchPrevHead;
    this.resetBatchState();
    if (!dirty) return;
    await this.withLock(async () => {
      await this.rollbackBatch(prevHead);
    });
  }

  private resetBatchState(): void {
    this.batchActive = false;
    this.batchDirty = false;
    this.batchHeadCaptured = false;
    this.batchPrevHead = undefined;
  }

  private async captureBatchHeadLocked(): Promise<void> {
    if (this.batchHeadCaptured) return;
    this.batchPrevHead = (await this.tryGit(['rev-parse', '--verify', 'HEAD']))?.stdout.trim();
    this.batchHeadCaptured = true;
  }

  /**
   * 所有工作副本操作都过这把锁（`connect` / `observe` / `preview` / 上传读取全走这里）。
   *
   * **等锁超时必须转成可重试形状**（SYNC-BUSY-02）：裸抛 `WorkdirLockError` 会让
   * `coordinator/errors.ts` 的 `classifyError` 把它归成 `permanent` —— `/run` 连一次重试机会
   * 都没有，`/diff` 也会折成 `state-unreadable`（「读不出」而不是「等一会儿」）。
   *
   * 映射到既有档位而不新造 kind：
   *  - `kind: 'timeout'` —— `classifyError` 对 `timeout` 直接判 `transient`（可重试）：
   *    等锁超时本来就是「过一会儿再试就好」的时间问题，不是配置错误；
   *  - `code: 'workdir-busy'` 原样保留 —— 客户端 `isWorkdirBusyError` 与 `/diff` 的 detail 靠它识别；
   *  - message 里也写明 `workdir-busy`，因为 `/diff` 折错误时可能只保留 message。
   *
   * 不改 `WorkdirLockError` 本身、不改 provider 的其它错误分类：非锁错误原样抛。
   */
  private async withLock<T>(fn: () => Promise<T>, opts: { readOnly?: boolean } = {}): Promise<T> {
    try {
      return await withWorkdirLock(this.workdir, fn, {
        timeoutMs: this.timeoutMs,
        ...(opts.readOnly === true ? { owner: { op: 'v2-connect', readOnly: true } } : {}),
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

  /** 建立会话：确认工作副本是 git 仓库并解析分支；若存在远端则按需补齐 sparse cone 并快进同步。 */
  async connect(): Promise<void> {
    await this.withLock(async () => {
      if (this.repoUrl !== undefined) {
        await this.ensureRepository(this.repoUrl);
      }
      const inside = await this.git(['rev-parse', '--is-inside-work-tree']);
      if (inside.stdout.trim() !== 'true') {
        throw new SyncTransportError(`working copy is not a git repository: ${this.workdir}`, {
          kind: 'config',
          retryable: false,
          code: 'git-not-a-repository',
        });
      }
      if (this.configuredBranch !== undefined) {
        this.branch = this.configuredBranch;
        if (this.isolatedBranch) {
          await this.ensureIsolatedBranch(this.configuredBranch);
        }
      } else {
        const head = await this.git(['rev-parse', '--abbrev-ref', 'HEAD']);
        const name = head.stdout.trim();
        if (name === '' || name === 'HEAD') {
          throw new SyncTransportError('working copy is on a detached HEAD; cannot determine the push branch', {
            kind: 'config',
            retryable: false,
            code: 'git-detached-head',
          });
        }
        this.branch = name;
      }
      // 同一轮多分区连续 connect() 时避免重复跑 sparse-checkout / git fetch（10 s TTL 复用本轮已拉取状态）
      const nowMs = Date.now();
      if (nowMs - this.lastFetchAtMs < 10_000) return;

      // P1-05：若工作副本启用了 sparse-checkout（v1 克隆），确保 objectsRoot 已纳入 cone，
      // 避免首次 pull/diff 时因目录未检出而误判远端 missing。
      const sparseFlag = await this.tryGit(['config', '--get', 'core.sparseCheckout']);
      if (sparseFlag?.stdout.trim() === 'true') {
        await this.tryGit(['sparse-checkout', 'add', this.objectsRoot]);
      }
      // P1-05：存在远端时尝试 fetch + merge --ff-only（严格遵守 sync-rules 禁 git pull）；
      // 仅在远端已有该分支且本地工作树干净时快进，不阻断首次空仓推送。
      if (this.remote !== '' && this.branch !== undefined) {
        const remoteUrl = await this.tryGit(['remote', 'get-url', this.remote]);
        if (remoteUrl !== undefined && remoteUrl.stdout.trim() !== '') {
          const fetched = await this.tryGit(['fetch', this.remote, this.branch]);
          if (fetched !== undefined) {
            await this.tryGit(['merge', '--ff-only', `${this.remote}/${this.branch}`]);
          }
        }
      }
      this.lastFetchAtMs = Date.now();
    }, { readOnly: true });
  }

  /** 自检：仓库可读 + 远端是否配置。 */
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
   * 三态列表。
   *
   * - 对象根目录不存在 → `missing`（该工作副本从未同步过对象）；
   * - 对象根存在、前缀子目录不存在 → `ok([])`（这是**确知为空**，不是缺失）；
   * - 读目录报 ENOENT 以外的错 → `corrupt`（读不出 ≠ 空）。
   */
  async listDetailed(prefix: string): Promise<ObjectListOutcome> {
    this.throwIfAborted();
    const rootAbs = join(this.workdir, this.objectsRoot);
    const rootExists = await pathKind(rootAbs);
    if (rootExists === 'absent') return { kind: 'missing' };
    if (rootExists === 'file') return listCorrupt('objects-root-not-directory', rootAbs);
    if (rootExists === 'error') return listCorrupt('objects-root-unreadable', rootAbs);

    const prefixDir = prefix === '' ? rootAbs : join(rootAbs, ...prefix.split('/').filter((s) => s !== ''));
    const kind = await pathKind(prefixDir);
    if (kind === 'absent') return listOk([]);
    if (kind !== 'present') return listCorrupt('prefix-not-directory', prefixDir);

    const objects: RemoteObjectRef[] = [];
    const walk = async (dir: string): Promise<string | undefined> => {
      let entries: import('node:fs').Dirent[];
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
      for (const entry of entries) {
        if (entry.name === '.git') continue;
        const abs = join(dir, entry.name);
        if (entry.isDirectory()) {
          const problem = await walk(abs);
          if (problem !== undefined) return problem;
          continue;
        }
        if (!entry.isFile()) continue; // 链接/设备不跟随（review：避免把外部路径当对象）
        const key = relative(rootAbs, abs).split(sep).join('/');
        const ref: RemoteObjectRef = { key };
        try {
          ref.size = (await stat(abs)).size;
        } catch {
          // 取 size 失败不影响对象存在性，留给 read 去报错
        }
        objects.push(ref);
      }
      return undefined;
    };
    const problem = await walk(prefixDir);
    if (problem !== undefined) return listCorrupt('walk-failed', problem);
    objects.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return listOk(objects);
  }

  /** 冻结契约入口。 */
  async list(prefix: string): Promise<RemoteObjectRef[]> {
    const outcome = await this.listDetailed(prefix);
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

  /** 读对象（走工作副本文件，不走 `cat-file`：v1 GitExecFn 的 stdout 是 string，二进制不安全）。 */
  async read(ref: RemoteObjectRef): Promise<Uint8Array> {
    this.throwIfAborted();
    const abs = this.absOf(ref.key);
    try {
      const buf = await readFile(abs);
      return new Uint8Array(buf);
    } catch (err) {
      if (isEnoent(err)) {
        throw new SyncTransportError(`provider ${this.id}  object not found: ${ref.key}`, {
          kind: 'notfound',
          retryable: false,
        });
      }
      throw this.fsFailure(`read ${ref.key}`, err);
    }
  }

  /**
   * 写对象：落盘 → `git add` → `commit` → `push`。
   *
   * `opts` 按 §6.2 处理：本通道没声明 `conditional-write`，条件语义**不由 provider 承诺**，
   * 由 write-guard 的降级路径（写前核对 + 写后版本复核）承担，故这里不读 `opts`。
   */
  async write(
    key: string,
    body: Uint8Array,
    opts?: { ifMatch?: string; ifNoneMatch?: string },
  ): Promise<RemoteObjectRef> {
    void opts;
    this.throwIfAborted();
    return await this.withLock(async () => {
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
        return { key, size: body.byteLength };
      }
      const prevHead = (await this.tryGit(['rev-parse', '--verify', 'HEAD']))?.stdout.trim();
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
        // BUG-26：git push 失败时回滚本次未推送的本地提交，防止工作副本残留脏提交并被后续读作「远端已存在」。
        await this.rollbackUnpushedCommit(prevHead, abs);
        throw err;
      }

      const ref: RemoteObjectRef = { key, size: body.byteLength };
      const version = await this.getVersion(key);
      if (version !== undefined) ref.version = version;
      return ref;
    });
  }

  /** 删对象：删除 → 暂存删除 → 提交 → 推送。 */
  async remove(key: string, opts?: { ifMatch?: string }): Promise<void> {
    if (opts?.ifMatch !== undefined) {
      // 没声明 conditional-write：拒绝「带条件的删除」而不是静默忽略（删除不可逆）。
      throw new SyncTransportError(
        `provider ${this.id}  conditional delete unsupported: ${key} (conditional-write not declared)`,
        { kind: 'protocol', retryable: false, code: 'provider-unsupported' },
      );
    }
    this.throwIfAborted();
    await this.withLock(async () => {
      if (this.batchActive) {
        await this.captureBatchHeadLocked();
        const abs = this.absOf(key);
        try {
          await rm(abs, { force: false });
        } catch (err) {
          if (isEnoent(err)) return; // 幂等
          throw this.fsFailure(`delete ${key}`, err);
        }
        this.batchDirty = true;
        return;
      }
      const prevHead = (await this.tryGit(['rev-parse', '--verify', 'HEAD']))?.stdout.trim();
      const abs = this.absOf(key);
      try {
        await rm(abs, { force: false });
      } catch (err) {
        if (isEnoent(err)) return; // 幂等
        throw this.fsFailure(`delete ${key}`, err);
      }
      await this.stageAndCommit(key, `delete ${key}`);
      try {
        await this.push();
      } catch (err) {
        await this.rollbackUnpushedCommit(prevHead, abs);
        throw err;
      }
    });
  }

  /** 版本：该路径最后一次提交的 sha（真正的对象级版本）；HEAD 里没有该路径则无版本。 */
  async getVersion(key: string): Promise<string | undefined> {
    this.throwIfAborted();
    const rel = `${this.objectsRoot}/${key}`;
    // 先确认该路径**在 HEAD 里存在**：`git log -1 -- <path>` 对已删除的路径也会返回
    // 「删除它的那次提交」，直接拿那个 sha 当版本等于给已不存在的对象编一个版本号。
    const tree = await this.tryGit(['ls-tree', 'HEAD', '--', rel]);
    if (tree === undefined || tree.stdout.trim() === '') return undefined;
    const out = await this.tryGit(['log', '-1', '--format=%H', '--', rel]);
    if (out === undefined) return undefined;
    const sha = out.stdout.trim();
    return sha === '' ? undefined : sha;
  }

  /** 端到端复核（R-02）。 */
  async checkIntegrity(ref: RemoteObjectRef, expected: ContentHash): Promise<IntegrityVerdict> {
    let bytes: Uint8Array;
    try {
      bytes = await this.read(ref);
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'notfound') return 'missing';
      throw err;
    }
    return hashBytes(bytes) === expected ? 'ok' : 'mismatch';
  }

  /** 逻辑 key → 绝对路径（并防越界）。 */
  private absOf(key: string): string {
    const rootAbs = join(this.workdir, this.objectsRoot);
    const abs = join(rootAbs, ...key.split('/').filter((s) => s !== ''));
    const rel = relative(rootAbs, abs);
    if (rel === '' || rel.startsWith('..') || rel.includes(`..${sep}`)) {
      throw new SyncTransportError(`object key out of range: ${key}`, {
        kind: 'config',
        retryable: false,
        code: 'git-key-escape',
      });
    }
    return abs;
  }

  /** 暂存 + 提交单个对象路径；「没有改动」按成功处理（内容相同＝已经是目标状态）。 */
  private async stageAndCommit(key: string, what: string): Promise<void> {
    await this.stageAndCommitPath(`${this.objectsRoot}/${key}`, what);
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

  /**
   * 确保独立工作副本已初始化为 git 仓库，并让 `origin`（含 `--push`）跟随当前 `repoUrl`。
   *
   * 背景：BUG-13 将 v2 工作副本隔离到 `<syncDir>/v2/work`，但未初始化该目录，导致首次打开同步页
   * 调 `POST /sync/v2/diff` 时 `rev-parse` 因目录不存在/非 git 仓直接失败（`diff-source-failed`）。
   */
  private async ensureRepository(repoUrl: string): Promise<void> {
    try {
      await mkdir(this.workdir, { recursive: true });
    } catch (err) {
      throw this.fsFailure('mkdir workdir', err);
    }
    const inside = await this.tryGit(['rev-parse', '--is-inside-work-tree']);
    if (inside?.stdout.trim() !== 'true') {
      const initRes = await this.git(['init']);
      if (initRes.code !== 0) {
        throw this.gitFailure('init', initRes.stderr);
      }
    }
    if (this.remote === '') return;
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

  /** 确保工作副本签出到目标隔离分支（不存在则跟踪远端或创建孤立分支，不携带 v1 分支根目录）。 */
  private async ensureIsolatedBranch(targetBranch: string): Promise<void> {
    const current = await this.tryGit(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (current?.stdout.trim() === targetBranch) return;

    const localRef = await this.tryGit(['show-ref', '--verify', '--quiet', `refs/heads/${targetBranch}`]);
    if (localRef !== undefined) {
      const checkedOut = await this.git(['checkout', targetBranch]);
      if (checkedOut.code !== 0) throw this.gitFailure(`checkout ${targetBranch}`, checkedOut.stderr);
      return;
    }

    if (this.remote !== '') {
      const remoteUrl = await this.tryGit(['remote', 'get-url', this.remote]);
      if (remoteUrl !== undefined && remoteUrl.stdout.trim() !== '') {
        const fetched = await this.tryGit(['fetch', this.remote, targetBranch]);
        if (fetched !== undefined) {
          const remoteRef = await this.tryGit(['show-ref', '--verify', '--quiet', `refs/remotes/${this.remote}/${targetBranch}`]);
          if (remoteRef !== undefined) {
            const tracked = await this.git(['checkout', '-B', targetBranch, `${this.remote}/${targetBranch}`]);
            if (tracked.code !== 0) throw this.gitFailure(`checkout ${targetBranch}`, tracked.stderr);
            return;
          }
        }
      }
    }

    const orphan = await this.git(['checkout', '--orphan', targetBranch]);
    if (orphan.code !== 0) throw this.gitFailure(`checkout --orphan ${targetBranch}`, orphan.stderr);
    // 清理从原分支继承的暂存区，确保孤立分支不含 v1 文件（空仓可能返回非 0，忽略）
    await this.tryGit(['rm', '-rf', '--cached', '--ignore-unmatch', '.']);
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
    await rm(join(this.workdir, this.objectsRoot), { recursive: true, force: true }).catch(() => undefined);
  }

  /** 执行 git（网络子命令自动加低速上限，按需注入 HTTP 认证头）；非 0 退出抛出分类后的错误。 */
  private async git(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
    this.throwIfAborted();
    const isNetwork = args.some((a) => NETWORK_COMMANDS.has(a));
    // 网络子命令恒带低速上限（v1 同口径）并关闭进度输出（非终端环境下进度条会污染 stderr）
    const finalArgs = isNetwork ? [...GIT_LOW_SPEED_ARGS, ...args, '--no-progress'] : args;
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
      const classified = classifyNetworkErrorText(result.stderr);
      if (classified.kind !== 'unknown') {
        throw new SyncTransportError(`git ${args[0] ?? ''} failed: ${maskSecret(firstLine(result.stderr), token)}`, {
          kind: classified.kind,
          retryable: classified.retryable,
        });
      }
    }
    return result;
  }

  /** 执行 git 并容忍失败（用于探测类命令）。 */
  private async tryGit(args: string[]): Promise<{ stdout: string; stderr: string; code: number } | undefined> {
    try {
      const res = await this.git(args);
      return res.code === 0 ? res : undefined;
    } catch (err) {
      if (isSyncTransportError(err) && err.kind === 'timeout') throw err;
      return undefined;
    }
  }

  /** git 非 0 退出 → 分类错误。 */
  private gitFailure(what: string, stderr: string): SyncTransportError {
    const classified = classifyNetworkErrorText(stderr);
    const kind = classified.kind === 'unknown' ? 'protocol' : classified.kind;
    return new SyncTransportError(`provider ${this.id} ${what} failed: ${firstLine(stderr)}`, {
      kind,
      retryable: classified.retryable,
    });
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

/** 路径形态：存在 / 不存在 / 读不出。 */
/**
 * 路径形态。
 *
 * `file` 与 `absent` 必须分开：那里本该是目录，却是个文件 ⇒ 不是「从未同步过」，
 * 而是布局损坏，按 `corrupt` 报（R-03：读不出 ≠ 空，更不等于没同步过）。
 */
async function pathKind(abs: string): Promise<'present' | 'absent' | 'file' | 'error'> {
  try {
    const info = await stat(abs);
    return info.isDirectory() ? 'present' : 'file';
  } catch (err) {
    return isEnoent(err) ? 'absent' : 'error';
  }
}

/** 是否 ENOENT。 */
function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

/** 归一相对目录（去前后斜杠、统一分隔符）。 */
function normalizeRelDir(raw: string): string {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  return cleaned === '' ? GIT_DEFAULT_OBJECTS_ROOT : cleaned;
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
