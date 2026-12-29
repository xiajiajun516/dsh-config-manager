/**
 * m-market：市场只读读取通道（MarketReader / GitMarketReader）。
 *
 * 与 docs/archive/2026-08-19-market-publish-design.md §3.2「GitMarketReader：按条目选择仓库」对齐：
 * - 市场用「只读 git fetch」，不复用原 v1 快照级 git 通道的写路径（commit/push/snapshots/<id>/ 布局，v1 已移除）；
 * - 复用点：git 命令执行层（execFile promise 封装 / 脱敏 mask / SnapshotFs）+ validateRepoUrl；
 * - 每次读取：ensureRepo() 首次 git clone --depth 1，已存在副本则快进到远端（显式 refspec fetch +
 *   merge --ff-only，不读 FETCH_HEAD；参数见 src/utils/git-fast-forward.ts）；整段在工作副本锁内；
 * - 默认公开市场不注入凭据（repoUrl 拒绝 userinfo）；二期私有市场才走 token credential helper；
 * - itemId 必须过 assertSafeItemId（防 items/<id>/ 越界）；
 * - 条目级来源仓库（方案 B，docs/archive/2026-08-19-market-publish-design.md §3.2）：
 *   readItemManifest/readItemZip 接受可选 repo，读取目录 = repo ?? url；workDir 由调用方按
 *   来源仓库 url-hash 分目录，index.json 永远从市场仓库读。
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';

import { createSnapshotFs, joinFs } from '../sync/index.ts';
import type { SnapshotFs } from '../sync/index.ts';
import { validateMarketRepoUrl } from './url.ts';
import type { GitExecResult } from '../sync/git/index.ts';
import { zhMsg } from '../core/messages.ts';
import type { MsgFunc } from '../core/messages.ts';
import { assertSafeItemId } from './types.ts';
import { withWorkdirLock, WorkdirLockError } from '../utils/workdir-lock.ts';
import { fastForwardFetchArgs, fastForwardMergeArgs, isMissingRemoteRefError, parseCurrentBranch } from '../utils/git-fast-forward.ts';

const execFileAsync = promisify(execFile);

/** 可注入 git 执行器（与 git-transport GitExecFn 同构；测试 mock 用） */
export type MarketGitExecFn = (
  cmd: string,
  args: string[],
  opts: { cwd?: string; timeoutMs?: number },
) => Promise<GitExecResult>;

const defaultExec: MarketGitExecFn = async (cmd, args, opts) => {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      cwd: opts.cwd,
      timeout: opts.timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
      encoding: 'utf8',
    });
    return { stdout: String(stdout), stderr: String(stderr), code: 0 };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      stdout: String(e.stdout ?? ''),
      stderr: String(e.stderr ?? (err instanceof Error ? err.message : String(err))),
      code: typeof e.code === 'number' ? e.code : 1,
    };
  }
};

export class MarketReaderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketReaderError';
  }
}

/** 只读市场读取通道接口（§4.1） */
export interface MarketReader {
  /** 拉取市场目录（拉最新 index.json；返回原文 + 拉取时间） */
  readIndex(opts: { url: string; workDir: string }): Promise<{ text: string; fetchedAt: string }>;
  /** 拉取单条目 manifest.json（返回 raw 文本）；repo 可选：条目来源仓库，缺省 = url（市场仓库） */
  readItemManifest(opts: { url: string; workDir: string; itemId: string; repo?: string }): Promise<{ text: string }>;
  /** 拉取单条目 config.zip（返回 bytes）；repo 可选：条目来源仓库，缺省 = url（市场仓库） */
  readItemZip(opts: { url: string; workDir: string; itemId: string; repo?: string }): Promise<{ data: Uint8Array }>;
}

export interface GitMarketReaderOptions {
  /** git 可执行文件名/路径，默认 'git' */
  gitBin?: string;
  /** 单条 git 命令超时 ms，默认 60000 */
  timeoutMs?: number;
  /** 注入 exec（测试 mock 用）；缺省 = execFile 封装 */
  exec?: MarketGitExecFn;
  /** 注入 fs 门面（测试 mock 用） */
  fsx?: SnapshotFs;
  /** 消息翻译器（缺省 zh） */
  msg?: MsgFunc;
}

/** 只读 git 市场读取通道实现 */
export class GitMarketReader implements MarketReader {
  private readonly gitBin: string;
  private readonly timeoutMs: number;
  private readonly exec: MarketGitExecFn;
  private readonly fsx: SnapshotFs;
  private readonly msg: MsgFunc;

  constructor(options: GitMarketReaderOptions = {}) {
    this.gitBin = options.gitBin ?? 'git';
    this.timeoutMs = options.timeoutMs ?? 60_000;
    this.exec = options.exec ?? defaultExec;
    this.fsx = options.fsx ?? createSnapshotFs();
    this.msg = options.msg ?? zhMsg;
  }

  /**
   * 拉取市场目录。首次 clone --depth 1 到 workDir；已存在副本则快进到远端（不读 FETCH_HEAD）。
   * 返回 index.json 原文 + 拉取时间（ISO-8601）。
   */
  async readIndex(opts: { url: string; workDir: string }): Promise<{ text: string; fetchedAt: string }> {
    validateMarketUrl(opts.url);
    await this.ensureRepo(opts.url, opts.workDir);
    const abs = joinFs(opts.workDir, 'index.json');
    if (!(await this.fsx.exists(abs))) {
      throw new MarketReaderError(this.msg('market.missingIndex', { url: opts.url }));
    }
    const raw = Buffer.from(await this.fsx.readFile(abs)).toString('utf8');
    return { text: raw, fetchedAt: new Date().toISOString() };
  }

  /**
   * 拉取单条目 L2 manifest.json 原文。
   * repo 存在时从条目来源仓库读取（读取目录 = repo ?? url；workDir 由调用方按来源仓库
   * url-hash 分目录，天然隔离），index.json 永远从市场仓库读（不变）。
   */
  async readItemManifest(opts: { url: string; workDir: string; itemId: string; repo?: string }): Promise<{ text: string }> {
    assertSafeItemId(opts.itemId);
    validateMarketUrl(opts.url);
    const sourceUrl = opts.repo ?? opts.url;
    if (opts.repo !== undefined) validateMarketUrl(opts.repo);
    await this.ensureRepo(sourceUrl, opts.workDir);
    const abs = joinFs(opts.workDir, `items/${opts.itemId}/manifest.json`);
    if (!(await this.fsx.exists(abs))) {
      throw new MarketReaderError(this.msg('market.missingManifest', { id: opts.itemId }));
    }
    const raw = Buffer.from(await this.fsx.readFile(abs)).toString('utf8');
    return { text: raw };
  }

  /** 拉取单条目 L3 config.zip 字节（repo 语义同 readItemManifest）。 */
  async readItemZip(opts: { url: string; workDir: string; itemId: string; repo?: string }): Promise<{ data: Uint8Array }> {
    assertSafeItemId(opts.itemId);
    validateMarketUrl(opts.url);
    const sourceUrl = opts.repo ?? opts.url;
    if (opts.repo !== undefined) validateMarketUrl(opts.repo);
    await this.ensureRepo(sourceUrl, opts.workDir);
    const abs = joinFs(opts.workDir, `items/${opts.itemId}/config.zip`);
    if (!(await this.fsx.exists(abs))) {
      throw new MarketReaderError(this.msg('market.missingZip', { id: opts.itemId }));
    }
    return { data: await this.fsx.readFile(abs) };
  }

  /* ---------------- 内部实现 ---------------- */

  /**
   * 确保本地工作副本就绪：首次 clone --depth 1；已有 .git 则快进到远端。
   *
   * 整段（判 .git → clone / 拉取）都在**工作副本锁**内：并发驱动同一个 market 工作副本时，
   * 两个 `git pull` 会把 FETCH_HEAD 写成多行 for-merge 记录、随后自己 fatal
   * （`fatal: Cannot fast-forward to multiple branches.`，真机 incident 2026-10-23 同款），
   * 并发 clone 也会互相踩；锁也覆盖「先判 .git 再 clone」这段竞态。
   */
  private async ensureRepo(url: string, workDir: string): Promise<void> {
    const fsx = this.fsx;
    try {
      await withWorkdirLock(workDir, async () => {
        if (await fsx.exists(path.join(workDir, '.git'))) {
          await this.fastForward(url, workDir);
          return;
        }
        await fsx.mkdir(workDir);
        const entries = await fsx.readdir(workDir);
        if (entries.length > 0) {
          throw new MarketReaderError(this.msg('market.workDirNotRepo', { dir: workDir }));
        }
        // 只读方针：--depth 1 兜底体积；公开市场无凭据（repoUrl 已拒绝 userinfo）
        const res = await this.runGit(['clone', '--depth', '1', url, '.'], { cwd: workDir });
        if (res.code !== 0) {
          throw new MarketReaderError(this.msg('market.cloneFailed', { err: this.mask(res.stderr, url) }));
        }
      });
    } catch (err) {
      // 等锁超时不是「同步失败」而是「别人正在同步」→ 换成可操作的提示
      if (err instanceof WorkdirLockError) {
        throw new MarketReaderError(this.msg('market.workdirBusy', { dir: workDir }));
      }
      throw err;
    }
  }

  /**
   * 快进本地副本到远端（不读 FETCH_HEAD）。
   * 无本地提交、detached HEAD、远端还没有同名分支 → 一律静默跳过（内容可能已是最新）。
   */
  private async fastForward(url: string, workDir: string): Promise<void> {
    const head = await this.runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: workDir });
    if (head.code !== 0) return;
    const branchRes = await this.runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: workDir });
    const branch = branchRes.code === 0 ? parseCurrentBranch(branchRes.stdout) : '';
    if (branch === '') return;
    const fetched = await this.runGit(fastForwardFetchArgs(branch), { cwd: workDir });
    if (fetched.code !== 0) {
      const combined = fetched.stderr + ' ' + fetched.stdout;
      if (isMissingRemoteRefError(combined) || /no tracking information/i.test(combined)) return;
      throw new MarketReaderError(this.msg('market.pullFailed', { err: this.mask(fetched.stderr, url) }));
    }
    const merged = await this.runGit(fastForwardMergeArgs(branch), { cwd: workDir });
    if (merged.code !== 0) {
      throw new MarketReaderError(this.msg('market.pullFailed', { err: this.mask(merged.stderr, url) }));
    }
  }

  private async runGit(args: string[], opts: { cwd?: string }): Promise<GitExecResult> {
    return this.exec(this.gitBin, args, { cwd: opts.cwd, timeoutMs: this.timeoutMs });
  }

  /** 错误脱敏：公开 URL 无可泄 token，但保留通用脱敏（防御 url 意外含凭据）。 */
  private mask(text: string, url: string): string {
    return text.split(url).join('[REPO_URL]');
  }
}

/** 校验市场仓库地址（validateRepoUrl + 强制 http(s)，拒绝 git@/ssh）；非法抛错。 */
export function validateMarketUrl(url: string): void {
  const err = validateMarketRepoUrl(url);
  if (err !== null) throw new MarketReaderError(err);
}
