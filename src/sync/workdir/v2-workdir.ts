/**
 * Sync v2 Git 工作副本自检与自救重建（Phase 4，面向 `<syncDir>/v2/work`）。
 *
 * 为什么独立于 v1 `GitTransport`：
 *  - 日常同步已默认切到 Sync v2，真实承载同步的是 `<syncDir>/v2/work`（隔离分支 `dsh-sync-v2`，
 *    布局 `<subdir?>/objects/`），而不是 v1 的 `<syncDir>/work`（默认分支 + `snapshots/`）；
 *  - 继续用 v1 `GitTransport` 做自检/重建会导致状态卡反映的是旧目录、修完也修不到 v2 副本，
 *    还会在首屏无谓争抢 v1 工作副本锁；
 *  - 本模块复用既有 `GitWorkDirFacts` 返回形状、`withWorkdirLock` 互斥锁与 `rebuildWorkdirChecked`
 *    busy 守卫，实现零前端协议破坏与零 `src/index.ts` 行数膨胀。
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { zhMsg } from '../../core/messages.ts';
import type { MsgFunc } from '../../core/messages.ts';
import { withWorkdirLock, WorkdirLockError } from '../../utils/workdir-lock.ts';
import { appendGitConfigEnv, credentialHeaderPairs, credentialUsernameForRepoUrl, NON_INTERACTIVE_GIT_ENV } from '../git/credential-auth.ts';
import {
  defaultGitExec,
  GitTransportError,
  type GitExecFn,
  type GitExecResult,
  type GitWorkDirCommit,
  type GitWorkDirFacts,
} from '../git/git-transport.ts';
import { normalizeGitSubdir } from '../sync-config.ts';
import { resolveGitV2Namespace } from '../v2/namespace/git.ts';
import { readWorkIdentity } from '../v2/providers/git-remote-view.ts';
import { classifyNetworkErrorText, DEFAULT_SYNC_TIMEOUT_MS } from '../transport.ts';
import {
  GIT_DEFAULT_OBJECTS_ROOT,
  GIT_LOW_SPEED_ARGS,
  GIT_V2_DEFAULT_BRANCH,
  type GitProviderCredentials,
} from '../v2/providers/git-provider.ts';
import type { WorkdirRebuildMode, WorkdirRebuildTransport } from './rebuild-guard.ts';

/** 自检结果短 TTL 缓存（同 v1 口径：10 秒内避免首页/切页/轮询重复起多条 git 进程）。 */
const INSPECT_FACTS_TTL_MS = 10_000;
/** 只读自检等锁上限（1.5 秒：拿不到锁立刻以 `busy` 形态回传，绝不把 `/sync/status` 拖超时）。 */
const INSPECT_WORKDIR_LOCK_TIMEOUT_MS = 1_500;
/** 未上行提交清单上限（与 WorkDirCard 展示约定对齐）。 */
const WORKDIR_COMMIT_LIST_MAX = 5;
const COMMIT_FIELD_SEP = '\u001f';
const NETWORK_COMMANDS = new Set(['fetch', 'ls-remote']);
/** v2 孤立分支允许的顶层目录/占位文件白名单（防 adopt 误合无关仓库）。 */
const V2_ADOPT_ROOT_ALLOW = new Set([GIT_DEFAULT_OBJECTS_ROOT, '.gitkeep']);

interface InspectCacheEntry {
  readonly workDirKey: string;
  readonly at: number;
  readonly detail: boolean;
  readonly facts: GitWorkDirFacts;
}

const inspectFactsCache = new Map<string, InspectCacheEntry>();

function normalizeWorkDirKey(workDir: string): string {
  const abs = path.resolve(workDir);
  return process.platform === 'win32' ? abs.toLowerCase() : abs;
}

function inspectCacheKey(workDir: string, repoUrl: string, objectsRoot: string, branch: string): string {
  return `${normalizeWorkDirKey(workDir)}\u0000${repoUrl}\u0000${objectsRoot}\u0000${branch}`;
}

/** 失效指定工作副本的自检缓存（写操作/同步完成后调用，确保刷新立刻读到新盘面）。 */
export function invalidateV2WorkdirInspectCache(workDir: string): void {
  const target = normalizeWorkDirKey(workDir);
  for (const [key, entry] of inspectFactsCache.entries()) {
    if (entry.workDirKey === target) inspectFactsCache.delete(key);
  }
}

/** 清空全部 v2 自检缓存（测试隔离用）。 */
export function clearV2WorkdirInspectCache(): void {
  inspectFactsCache.clear();
}

function profileOfScopeDir(scopeDir: string | null): string | null {
  if (scopeDir === null) return null;
  const base = path.basename(scopeDir);
  if (base === 'v2') {
    const parentBase = path.basename(path.dirname(scopeDir));
    return parentBase === 'sync' ? 'web' : parentBase;
  }
  return base === 'sync' ? 'web' : base;
}

function busyWorkDirFacts(workDir: string, err: WorkdirLockError): GitWorkDirFacts {
  const holder = err.holder;
  const startedAtMs = holder?.startedAt == null ? Number.NaN : Date.parse(holder.startedAt);
  return {
    path: workDir,
    exists: false,
    origin: null,
    pushUrl: null,
    match: false,
    ahead: null,
    dirty: null,
    remoteSnapshots: null,
    commits: null,
    busy: {
      pid: holder?.pid ?? null,
      profile: profileOfScopeDir(holder?.scopeDir ?? null),
      op: holder?.op ?? null,
      startedAtMs: Number.isNaN(startedAtMs) ? null : startedAtMs,
      waitedMs: err.waitedMs,
      readOnly: holder?.readOnly === true,
    },
  };
}

/** 剥掉 URL 中可能携带的 userinfo 凭据（保留 ssh:// 无 password 的用户名）。 */
function bareUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    const keepSshUser = scheme === 'ssh' && parsed.password === '';
    const dirty = parsed.password !== '' || (parsed.username !== '' && !keepSshUser);
    if (!dirty) return url;
    parsed.username = '';
    parsed.password = '';
    return parsed.toString();
  } catch {
    return url;
  }
}

function maskSecret(text: string, token: string): string {
  if (token.length < 4) return text;
  return text.split(token).join('[REDACTED]').split(encodeURIComponent(token)).join('[REDACTED]');
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.stat(target);
    return true;
  } catch {
    return false;
  }
}

export interface V2GitWorkDirOptions {
  readonly workDir: string;
  readonly repoUrl: string;
  readonly subdir?: string;
  readonly branch?: string;
  readonly credentials?: GitProviderCredentials;
  readonly exec?: GitExecFn;
  readonly timeoutMs?: number;
  readonly msg?: MsgFunc;
}

/**
 * 面向 `<syncDir>/v2/work` 的工作副本自检与自救重建控制器。
 * 实现 `WorkdirRebuildTransport`，可直接传给 `rebuildWorkdirChecked`。
 */
export class V2GitWorkDir implements WorkdirRebuildTransport {
  private readonly workDir: string;
  private readonly repoUrl: string;
  private readonly subdir: string;
  private readonly objectsRoot: string;
  private readonly configuredBranch: string | undefined;
  private branch: string;
  private readonly credentials: GitProviderCredentials | undefined;
  private readonly exec: GitExecFn;
  private readonly timeoutMs: number;
  private readonly msg: MsgFunc;

  constructor(options: V2GitWorkDirOptions) {
    this.workDir = options.workDir;
    this.repoUrl = options.repoUrl.trim();
    const checkedSubdir = normalizeGitSubdir(options.subdir);
    this.subdir = checkedSubdir.ok ? checkedSubdir.value : '';
    this.objectsRoot = this.subdir === ''
      ? GIT_DEFAULT_OBJECTS_ROOT
      : `${this.subdir}/${GIT_DEFAULT_OBJECTS_ROOT}`;
    this.configuredBranch = options.branch?.trim() || undefined;
    this.branch = this.configuredBranch ?? GIT_V2_DEFAULT_BRANCH;
    this.credentials = options.credentials;
    this.exec = options.exec ?? defaultGitExec;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    this.msg = options.msg ?? zhMsg;
  }

  /** 自检 `<syncDir>/v2/work`：有界等锁、撞锁返回 `busy` 形态（不抛错）、10s 短缓存。 */
  async inspectWorkDir(opts: { detail?: boolean } = {}): Promise<GitWorkDirFacts> {
    const detail = opts.detail === true;
    const key = inspectCacheKey(this.workDir, this.repoUrl, this.objectsRoot, this.configuredBranch ?? 'auto');
    const hit = inspectFactsCache.get(key);
    if (hit !== undefined && Date.now() - hit.at < INSPECT_FACTS_TTL_MS && (hit.detail || !detail)) {
      return { ...hit.facts };
    }
    let facts: GitWorkDirFacts;
    try {
      facts = await withWorkdirLock(
        this.workDir,
        () => this.inspectWorkDirLocked(detail),
        { timeoutMs: INSPECT_WORKDIR_LOCK_TIMEOUT_MS, owner: { op: 'inspect', readOnly: true } },
      );
    } catch (err) {
      if (err instanceof WorkdirLockError) return busyWorkDirFacts(this.workDir, err);
      throw err;
    }
    const prev = inspectFactsCache.get(key);
    if (detail || prev === undefined || !prev.detail) {
      inspectFactsCache.set(key, {
        workDirKey: normalizeWorkDirKey(this.workDir),
        at: Date.now(),
        detail,
        facts,
      });
    }
    return { ...facts };
  }

  private async inspectWorkDirLocked(detail: boolean): Promise<GitWorkDirFacts> {
    if (!(await pathExists(path.join(this.workDir, '.git')))) {
      return {
        path: this.workDir,
        exists: false,
        origin: null,
        pushUrl: null,
        match: false,
        ahead: null,
        dirty: null,
        remoteSnapshots: null,
        commits: null,
      };
    }
    const originRes = await this.runGit(['remote', 'get-url', 'origin'], { allowNonZero: true });
    const originRaw = originRes.code === 0 ? originRes.stdout.trim() : '';
    const pushRes = await this.runGit(['remote', 'get-url', '--push', 'origin'], { allowNonZero: true });
    const pushRaw = pushRes.code === 0 ? pushRes.stdout.trim() : '';
    const effectiveBranch = await this.resolveEffectiveBranchLocked();

    let ahead: number | null = null;
    let dirty: boolean | null = null;
    let remoteSnapshots: number | null = null;
    let commits: GitWorkDirCommit[] | null = null;

    if (detail) {
      const hasHead = (await this.runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowNonZero: true })).code === 0;
      if (!hasHead) {
        // 刚 init + checkout --orphan dsh-sync-v2 尚无提交：确知领先 0 个提交
        ahead = 0;
        commits = [];
      } else {
        const aheadRes = await this.runGit(['rev-list', '--count', 'HEAD', '--not', '--remotes'], { allowNonZero: true });
        const parsed = aheadRes.code === 0 ? Number.parseInt(aheadRes.stdout.trim(), 10) : Number.NaN;
        ahead = Number.isFinite(parsed) ? parsed : null;
        if (ahead === 0) commits = [];
        else if (ahead !== null) commits = await this.readAheadCommits();
      }

      const statusRes = await this.runGit(['status', '--porcelain'], { allowNonZero: true });
      dirty = statusRes.code === 0 ? statusRes.stdout.trim() !== '' : null;

      const treeRes = await this.runGit(
        ['ls-tree', '--name-only', `origin/${effectiveBranch}:${this.objectsRoot}`],
        { allowNonZero: true },
      );
      if (treeRes.code === 0) {
        remoteSnapshots = treeRes.stdout
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line !== '' && !line.endsWith('.gitkeep')).length;
      } else {
        // 远端分支或 objects 目录尚未建立 = 0（未曾推过 v2 数据）
        remoteSnapshots = 0;
      }
    }

    return {
      path: this.workDir,
      exists: true,
      origin: originRaw === '' ? null : bareUrl(originRaw),
      pushUrl: pushRaw === '' ? null : bareUrl(pushRaw),
      match: originRaw === this.repoUrl && (pushRaw === '' || pushRaw === this.repoUrl),
      ahead,
      dirty,
      remoteSnapshots,
      commits,
    };
  }

  private async readAheadCommits(): Promise<GitWorkDirCommit[] | null> {
    const res = await this.runGit(
      ['log', `-n${String(WORKDIR_COMMIT_LIST_MAX)}`, `--format=%h${COMMIT_FIELD_SEP}%s`, 'HEAD', '--not', '--remotes'],
      { allowNonZero: true },
    );
    if (res.code !== 0) return null;
    const rows: GitWorkDirCommit[] = [];
    for (const line of res.stdout.split('\n')) {
      const trimmed = line.replace(/\r$/, '');
      if (trimmed === '') continue;
      const at = trimmed.indexOf(COMMIT_FIELD_SEP);
      if (at <= 0) continue;
      const sha = trimmed.slice(0, at).trim();
      const subject = trimmed.slice(at + 1).trim();
      if (sha === '') continue;
      rows.push({ sha, subject });
    }
    return rows;
  }

  /**
   * 重建 `<syncDir>/v2/work`：
   *  - `relink`：非破坏性更新 `origin` 与 `origin --push`；若尚无仓库则初始化并切到 `dsh-sync-v2`。
   *  - `adopt`：工作树干净时将远端 `dsh-sync-v2` 合并进当前副本（保留本地提交，冲突 abort）。
   *  - `reclone`：校验安全边界后删除 `<syncDir>/v2/work` 并重新初始化 + 拉取/建立 `dsh-sync-v2`。
   */
  async rebuildWorkDir(mode: WorkdirRebuildMode): Promise<void> {
    try {
      await withWorkdirLock(
        this.workDir,
        () => this.rebuildWorkDirLocked(mode),
        { timeoutMs: this.timeoutMs, owner: { op: `workdir-${mode}` } },
      );
    } finally {
      invalidateV2WorkdirInspectCache(this.workDir);
    }
  }

  private async rebuildWorkDirLocked(mode: WorkdirRebuildMode): Promise<void> {
    const hasGit = await pathExists(path.join(this.workDir, '.git'));
    if (mode === 'relink') {
      if (hasGit) {
        await this.reconcileOrigin();
        return;
      }
      await this.assertSafeToInitialize();
      await this.initAndAttachV2Branch();
      return;
    }

    if (!hasGit) {
      await this.assertSafeToInitialize();
      await this.initAndAttachV2Branch();
      return;
    }

    if (mode === 'adopt') {
      await this.adoptRemoteV2History();
      return;
    }

    // reclone：已确认 `.git` 存在，安全删除后重建并恢复 `dsh-sync-v2` 分支与 `origin`
    await fs.rm(this.workDir, { recursive: true, force: true });
    await this.initAndAttachV2Branch();
  }

  /** 目录不存在或为空才允许初始化；非空且无 `.git` 一律拒绝（绝不碰来路不明目录）。 */
  private async assertSafeToInitialize(): Promise<void> {
    if (!(await pathExists(this.workDir))) return;
    const entries = await fs.readdir(this.workDir);
    if (entries.length > 0) {
      throw new GitTransportError(
        this.msg('sync.git.workDirNotRepo', { dir: this.workDir }),
        { kind: 'protocol', retryable: false },
      );
    }
  }

  private async reconcileOrigin(): Promise<void> {
    const currentOrigin = await this.runGit(['remote', 'get-url', 'origin'], { allowNonZero: true });
    if (currentOrigin.code !== 0) {
      await this.runGit(['remote', 'add', 'origin', this.repoUrl]);
    } else if (currentOrigin.stdout.trim() !== this.repoUrl) {
      await this.runGit(['remote', 'set-url', 'origin', this.repoUrl]);
    }
    const currentPush = await this.runGit(['remote', 'get-url', '--push', 'origin'], { allowNonZero: true });
    if (currentPush.code !== 0 || currentPush.stdout.trim() !== this.repoUrl) {
      await this.runGit(['remote', 'set-url', '--push', 'origin', this.repoUrl]);
    }
  }

  /** 初始化独立 v2 仓库、绑定 `origin` 并恢复远端 `dsh-sync-v2` 分支（远端尚无该分支则建孤立分支）。 */
  private async initAndAttachV2Branch(): Promise<void> {
    await fs.mkdir(this.workDir, { recursive: true });
    await this.runGit(['init']);
    await this.reconcileOrigin();
    const branch = await this.resolveEffectiveBranchLocked();

    const remoteHasBranch = await this.remoteHasV2Branch(branch);
    if (remoteHasBranch) {
      await this.runGit(['fetch', 'origin', branch], { withCredential: true });
      await this.runGit(['checkout', '-B', branch, `origin/${branch}`]);
      return;
    }

    await this.runGit(['checkout', '--orphan', branch]);
    await this.runGit(['rm', '-rf', '--cached', '--ignore-unmatch', '.'], { allowNonZero: true });
  }

  /** 探测远端是否存在 `refs/heads/<branch>`；网络或认证错误显式抛出，不静默当空分支。 */
  private async remoteHasV2Branch(branch: string): Promise<boolean> {
    const res = await this.runGit(['ls-remote', '--heads', 'origin', branch], { withCredential: true });
    return res.stdout
      .split('\n')
      .map((line) => line.trim())
      .some((line) => line.endsWith(`\trefs/heads/${branch}`));
  }

  private async adoptRemoteV2History(): Promise<void> {
    const statusRes = await this.runGit(['status', '--porcelain']);
    if (statusRes.stdout.trim() !== '') {
      throw new GitTransportError(
        this.msg('sync.git.adoptDirty', { dir: this.workDir }),
        { kind: 'protocol', retryable: false },
      );
    }
    await this.reconcileOrigin();
    const branch = await this.resolveEffectiveBranchLocked();

    const branchRes = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { allowNonZero: true });
    const currentBranch = branchRes.code === 0 ? branchRes.stdout.trim() : '';
    if (currentBranch === 'HEAD') {
      throw new GitTransportError(
        this.msg('sync.git.adoptDetached', { dir: this.workDir }),
        { kind: 'protocol', retryable: false },
      );
    }

    const remoteHasBranch = await this.remoteHasV2Branch(branch);
    if (!remoteHasBranch) return;

    await this.runGit(['fetch', 'origin', branch], { withCredential: true });

    const treeish = this.subdir === '' ? `origin/${branch}` : `origin/${branch}:${this.subdir}`;
    const treeRes = await this.runGit(['ls-tree', '--name-only', treeish], { allowNonZero: true });
    if (treeRes.code !== 0 && this.subdir === '') {
      throw new GitTransportError(
        this.msg('sync.git.cmdFailed', {
          args: `ls-tree --name-only origin/${branch}`,
          code: String(treeRes.code),
          err: treeRes.stderr.trim(),
        }),
        { kind: 'unknown', retryable: true },
      );
    }
    const unknownEntries = (treeRes.code === 0 ? treeRes.stdout : '')
      .split('\n')
      .map((name) => name.trim().replace(/\/$/, ''))
      .filter((name) => name !== '' && !V2_ADOPT_ROOT_ALLOW.has(name));
    if (unknownEntries.length > 0) {
      throw new GitTransportError(
        this.msg('sync.git.adoptNotSyncRepo', { entries: unknownEntries.slice(0, 3).join(', ') }),
        { kind: 'protocol', retryable: false },
      );
    }

    const hasHead = (await this.runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], { allowNonZero: true })).code === 0;
    if (!hasHead) {
      await this.runGit(['checkout', '-B', branch, `origin/${branch}`]);
      return;
    }

    const mergeRes = await this.runGit(
      ['merge', '--allow-unrelated-histories', '--no-edit', `origin/${branch}`],
      { allowNonZero: true },
    );
    if (mergeRes.code !== 0) {
      await this.runGit(['merge', '--abort'], { allowNonZero: true });
      throw new GitTransportError(
        this.msg('sync.git.adoptMergeConflict', { branch }),
        { kind: 'conflict', retryable: false },
      );
    }
    const targetBranch = currentBranch === '' ? branch : currentBranch;
    await this.runGit(['branch', '--set-upstream-to', `origin/${branch}`, targetBranch], { allowNonZero: true });
  }

  /** 自动模式解析有效分支；探测失败时退回 identity/当前 HEAD，不猜新命名空间。 */
  private async resolveEffectiveBranchLocked(): Promise<string> {
    if (this.configuredBranch !== undefined) return this.configuredBranch;
    try {
      const identityRead = await readWorkIdentity(this.workDir);
      const identityBranch = identityRead.kind === 'ok' ? identityRead.identity.branch : undefined;
      const probeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-workdir-ns-'));
      try {
        await this.runGit(['init', '-q'], { cwd: probeDir });
        const resolved = await resolveGitV2Namespace({
          run: (args) => this.runGit(args, { allowNonZero: true, withCredential: true, cwd: probeDir }),
          repoUrl: this.repoUrl,
          objectsRoot: this.objectsRoot,
          ...(identityBranch === undefined ? {} : { identityBranch }),
        });
        this.branch = resolved.effectiveBranch;
        return resolved.effectiveBranch;
      } finally {
        await fs.rm(probeDir, { recursive: true, force: true }).catch(() => undefined);
      }
    } catch {
      const identityRead = await readWorkIdentity(this.workDir).catch(() => null);
      if (identityRead?.kind === 'ok' && identityRead.identity.branch !== '') {
        this.branch = identityRead.identity.branch;
        return this.branch;
      }
      const head = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { allowNonZero: true }).catch(() => null);
      const name = head?.code === 0 ? head.stdout.trim() : '';
      if (name !== '' && name !== 'HEAD') {
        this.branch = name;
        return name;
      }
      return this.branch;
    }
  }

  private async runGit(
    args: string[],
    opts: { allowNonZero?: boolean; withCredential?: boolean; cwd?: string } = {},
  ): Promise<GitExecResult> {
    const isNetwork = args.some((a) => NETWORK_COMMANDS.has(a));
    const finalArgs = isNetwork
      ? [...GIT_LOW_SPEED_ARGS, ...args, ...(args[0] === 'ls-remote' ? [] : ['--no-progress'])]
      : args;
    let token = '';
    const baseEnv: Record<string, string> = { ...NON_INTERACTIVE_GIT_ENV };
    const pairs: Array<[string, string]> = [['credential.helper', '']];
    if (/^https?:\/\//i.test(this.repoUrl) && this.credentials !== undefined) {
      const resolved = await this.credentials.getToken();
      if (typeof resolved === 'string' && resolved.trim() !== '') {
        token = resolved.trim();
        pairs.push(...credentialHeaderPairs(
          this.repoUrl,
          this.credentials.username ?? credentialUsernameForRepoUrl(this.repoUrl),
          token,
        ));
      }
    }
    const env = appendGitConfigEnv(baseEnv, pairs);
    const result = await this.exec('git', finalArgs, {
      cwd: opts.cwd ?? this.workDir,
      timeoutMs: this.timeoutMs,
      env,
    });
    if (result.code !== 0 && opts.allowNonZero !== true) {
      const maskedErr = maskSecret(result.stderr.trim(), token);
      const classified = isNetwork ? classifyNetworkErrorText(result.stderr) : { kind: 'unknown' as const, retryable: false };
      throw new GitTransportError(
        this.msg('sync.git.cmdFailed', {
          args: args.join(' '),
          code: String(result.code),
          err: maskedErr,
        }),
        {
          kind: classified.kind,
          retryable: classified.retryable,
        },
      );
    }
    return result;
  }
}
