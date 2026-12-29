/**
 * Git committed-tree 远端读视图的 plumbing 与工作副本身份辅助（T1）。
 *
 * 为什么单独一个文件：
 *  - `GitProvider` 的读面必须只认 pin 指向的 committed tree（`ls-tree -r -z` / `cat-file blob`），
 *    这些命令需要**原始字节**输出与 NUL 分隔解析；现有 `GitExecFn` 是 string 形态（二进制不安全，
 *    且非法 UTF-8 路径会被有损解码），因此这里用 `spawn` 收 Buffer；
 *  - 工作副本身份（`<syncDir>/v2/work-identity.json`）与隔离改名只对 `<syncDir>/v2/work` 生效，
 *    辅助函数集中在此，避免在 provider 里散落路径判断。
 *
 * 本模块不 import 任何 engine/state/coordinator 模块，也不读共享工作树文件作为远端真值。
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RemoteObjectRef } from '../contracts.ts';
import type { ObjectListOutcome } from './listing.ts';
import { appendGitConfigEnv, NON_INTERACTIVE_GIT_ENV } from '../../git/credential-auth.ts';

/** 工作副本身份文件名（与 `work` 同在 `<syncDir>/v2/` 下）。 */
export const WORK_IDENTITY_FILE = 'work-identity.json';

/** 工作副本身份（ADR/计划 §2.5）。 */
export interface WorkIdentity {
  readonly schemaVersion: 1;
  readonly repoUrlNormalized: string;
  readonly branch: string;
  readonly objectsRoot: string;
  readonly createdAt: string;
}

/** 身份读取三态：读不出 ≠ 没有（损坏必须可与缺失区分）。 */
export type WorkIdentityRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'ok'; readonly identity: WorkIdentity }
  | { readonly kind: 'corrupt'; readonly detail: string };

/** 工作副本生命周期 notice（可经 options.onNotice 观察）。 */
export type GitWorkdirNotice =
  | { readonly kind: 'workdir-rebuilt'; readonly reason: string; readonly stalePath?: string }
  | {
      readonly kind: 'workdir-recovered';
      readonly reason: 'dirty-objects' | 'local-ahead' | 'fast-forward' | 'diverged' | 'non-fast-forward';
    };

/** 原始字节 git 执行结果。 */
export interface GitBytesResult {
  readonly code: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

/** `runGitBytes` 选项（与 `GitBytesExecFn` 共享）。 */
export interface GitBytesOptions {
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly env?: Record<string, string>;
}

/** 可注入的原始字节 git 执行器（测试注入用，缺省真实 `runGitBytes`）。 */
export type GitBytesExecFn = (
  workdir: string,
  args: readonly string[],
  opts?: GitBytesOptions,
) => Promise<GitBytesResult>;

/**
 * 固定 pin 的远端提交树逻辑视图（B-12(a)；可选 duck-typed 钩子，不改冻结 SyncProvider 签名）。
 *
 * 视图在创建时冻结一个 git-commit pin：之后远端推进、工作区变脏或 provider.defaultPin 变化
 * 都不影响该视图。它只读 pin 指向的 committed tree，不读工作树/HEAD，不移动任何 provider pin。
 */
export interface RemoteCommitTreeView {
  readonly kind: 'pinned';
  /** 视图固定到的 commit pin。 */
  readonly pin: { readonly kind: 'git-commit'; readonly oid: string };
  /** 三态列表（objectsRoot 下逻辑对象，递归；missing/corrupt 不折成 ok([])）。 */
  listDetailed(prefix?: string): Promise<ObjectListOutcome>;
  /** 冻结契约形状的列表：ok → 对象数组；missing/corrupt → 抛结构化错误。 */
  list(prefix?: string): Promise<RemoteObjectRef[]>;
  /** 按 key 或 ref 读取逻辑明文域字节（底层栈负责解密/去分块）。 */
  read(ref: RemoteObjectRef | string): Promise<Uint8Array>;
}

/**
 * 机器可判定的工作副本身份不符 / 损坏错误码（供 provider 决定是否隔离重建）。
 */
export const GIT_WORKDIR_CORRUPT_CODE = 'git-workdir-corrupt';

/** 是否为 `<...>/v2/work` 专属工作副本（只有这种目录允许隔离改名/清理）。 */
export function isManagedV2Workdir(workdir: string): boolean {
  const resolved = path.resolve(workdir);
  const base = path.basename(resolved);
  const parent = path.basename(path.dirname(resolved));
  if (process.platform === 'win32') {
    return base.toLowerCase() === 'work' && parent.toLowerCase() === 'v2';
  }
  return base === 'work' && parent === 'v2';
}

/** 身份文件路径：`<syncDir>/v2/work` 的兄弟 `work-identity.json`。 */
export function workIdentityPath(workdir: string): string {
  return path.join(path.dirname(path.resolve(workdir)), WORK_IDENTITY_FILE);
}

/**
 * 仓库地址规范化（用于身份比较；不是安全边界）。
 *
 * - 去掉首尾空白与尾部多余斜杠；
 * - 本地目录路径统一成绝对 POSIX 形式（Windows 盘符小写）；
 * - http(s)/ssh/scp 形态保持原样（只去尾部斜杠），避免把不同远端误判成同一个。
 */
export function normalizeGitRepoUrl(repoUrl: string): string {
  const raw = repoUrl.trim();
  if (raw === '') return '';
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  const scpLike = !hasScheme && /^[^/\\\s]+@[^/\\\s]+:/.test(raw);
  if (hasScheme || scpLike) {
    return raw.replace(/\/+$/, '');
  }
  const resolved = path.resolve(raw).replace(/\\/g, '/');
  const noTrailing = resolved.replace(/\/+$/, '');
  return process.platform === 'win32'
    ? noTrailing.replace(/^([A-Za-z]):/, (_m, drive: string) => `${drive.toLowerCase()}:`)
    : noTrailing;
}

/** 读取身份文件；缺失/读不出/形状不符三态分开。 */
export async function readWorkIdentity(workdir: string): Promise<WorkIdentityRead> {
  const file = workIdentityPath(workdir);
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    if (isEnoent(err)) return { kind: 'absent' };
    return { kind: 'corrupt', detail: `identity-unreadable: ${errorCodeOrName(err)}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { kind: 'corrupt', detail: 'identity-not-json' };
  }
  if (parsed === null || typeof parsed !== 'object') {
    return { kind: 'corrupt', detail: 'identity-not-object' };
  }
  const rec = parsed as Record<string, unknown>;
  const schemaVersion = rec['schemaVersion'];
  const repoUrlNormalized = rec['repoUrlNormalized'];
  const branch = rec['branch'];
  const objectsRoot = rec['objectsRoot'];
  const createdAt = rec['createdAt'];
  if (
    schemaVersion !== 1
    || typeof repoUrlNormalized !== 'string'
    || typeof branch !== 'string'
    || typeof objectsRoot !== 'string'
    || typeof createdAt !== 'string'
  ) {
    return { kind: 'corrupt', detail: 'identity-shape-invalid' };
  }
  return {
    kind: 'ok',
    identity: { schemaVersion: 1, repoUrlNormalized, branch, objectsRoot, createdAt },
  };
}

/** 原子写身份文件（临时文件 + rename；不写进工作树，避免 `git status` 脏）。 */
export async function writeWorkIdentity(workdir: string, identity: WorkIdentity): Promise<void> {
  const file = workIdentityPath(workdir);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(identity, null, 2)}\n`, 'utf8');
  try {
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.unlink(tmp).catch(() => undefined);
    throw err;
  }
}

/**
 * 隔离改名专属 v2 工作副本：`<syncDir>/v2/work` → `<syncDir>/v2/work.stale-<ts>[-n]`。
 *
 * **只允许 managed v2 workdir**；绝不删除、绝不作用于用户任意仓库。返回隔离后的路径。
 */
export async function quarantineV2Workdir(workdir: string, nowMs: number = Date.now()): Promise<string> {
  const resolved = path.resolve(workdir);
  if (!isManagedV2Workdir(resolved)) {
    throw new Error(`refusing to quarantine non-v2 workdir: ${resolved}`);
  }
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-');
  const base = `${resolved}.stale-${stamp}`;
  let target = base;
  for (let i = 1; i <= 100; i += 1) {
    try {
      await fs.stat(target);
      target = `${base}-${String(i)}`;
    } catch (err) {
      if (isEnoent(err)) break;
      throw err;
    }
  }
  await fs.rename(resolved, target);
  return target;
}

/** 解析后的 ls-tree 条目（`-z` 原始路径字节，fatal UTF-8 解码）。 */
export interface ParsedTreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  /** `-l` 给出的 blob 字节数；tree/gitlink 为 null。 */
  readonly size: number | null;
  readonly pathBytes: Buffer;
  readonly path: string;
}

/** ls-tree 解析结果；非法路径编码/格式损坏分别给出稳定原因。 */
export type ParsedTree =
  | { readonly ok: true; readonly entries: readonly ParsedTreeEntry[] }
  | { readonly ok: false; readonly reason: 'git-path-encoding' | 'git-tree-unparsable'; readonly detail: string };

const UTF8_FATAL = new TextDecoder('utf-8', { fatal: true });

/**
 * 解析 `git ls-tree [-r] -l -z <tree-ish> -- <path>` 的原始输出。
 *
 * 路径必须逐字节解码为合法 UTF-8；非法编码整份列表报 `git-path-encoding`（不得有损替换后
 * 当成另一条合法 key）。格式记录：`<mode> <type> <oid> <size>\t<path>\0`。
 */
export function parseLsTreeZ(buf: Buffer): ParsedTree {
  const entries: ParsedTreeEntry[] = [];
  let start = 0;
  while (start < buf.length) {
    let end = buf.indexOf(0, start);
    if (end === -1) end = buf.length;
    const record = buf.subarray(start, end);
    start = end + 1;
    if (record.length === 0) continue;
    const tab = record.indexOf(0x09);
    if (tab <= 0) {
      return { ok: false, reason: 'git-tree-unparsable', detail: 'ls-tree record without tab' };
    }
    const header = record.subarray(0, tab).toString('ascii').trim();
    const parts = header.split(/\s+/).filter((p) => p !== '');
    if (parts.length < 3) {
      return { ok: false, reason: 'git-tree-unparsable', detail: 'ls-tree header fields missing' };
    }
    const mode = parts[0] ?? '';
    const type = parts[1] ?? '';
    const oid = parts[2] ?? '';
    if (!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(oid)) {
      return { ok: false, reason: 'git-tree-unparsable', detail: 'ls-tree oid invalid' };
    }
    let size: number | null = null;
    const sizeText = parts[3];
    if (sizeText !== undefined && sizeText !== '-') {
      if (!/^\d+$/.test(sizeText)) {
        return { ok: false, reason: 'git-tree-unparsable', detail: 'ls-tree size invalid' };
      }
      const parsed = Number(sizeText);
      if (!Number.isSafeInteger(parsed)) {
        return { ok: false, reason: 'git-tree-unparsable', detail: 'ls-tree size overflow' };
      }
      size = parsed;
    }
    const pathBytes = record.subarray(tab + 1);
    let pathText: string;
    try {
      pathText = UTF8_FATAL.decode(pathBytes);
    } catch {
      return { ok: false, reason: 'git-path-encoding', detail: 'corrupt: git-path-encoding' };
    }
    entries.push({ mode, type, oid, size, pathBytes, path: pathText });
  }
  return { ok: true, entries };
}

/**
 * 以原始字节执行 git plumbing（不在任何网络命令/凭据路径上使用）。
 *
 * 超时只杀该子进程（本地读取命令不会像 fetch 那样带孙进程树）；`signal` 置位立即杀。
 */
export async function runGitBytes(
  workdir: string,
  args: readonly string[],
  opts: { readonly timeoutMs?: number; readonly signal?: AbortSignal; readonly env?: Record<string, string> } = {},
): Promise<GitBytesResult> {
  return await new Promise<GitBytesResult>((resolve) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    let child: ReturnType<typeof spawn> | undefined;
    const chunks: Buffer[] = [];
    let stderr = '';

    const settle = (code: number): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(chunks), stderr });
    };
    const killChild = (): void => {
      try {
        child?.kill('SIGKILL');
      } catch {
        // 已退出/不可杀：靠 close/error 收尾
      }
    };
    const onAbort = (): void => killChild();

    try {
      const mergedEnv = appendGitConfigEnv(
        { ...process.env as Record<string, string>, ...NON_INTERACTIVE_GIT_ENV, ...opts.env },
        opts.env?.['GIT_CONFIG_COUNT'] !== undefined ? [] : [['credential.helper', '']],
      );
      child = spawn('git', [...args], {
        cwd: workdir,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: mergedEnv,
      });
    } catch (err) {
      resolve({ code: 1, stdout: Buffer.alloc(0), stderr: err instanceof Error ? err.message : String(err) });
      return;
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      chunks.push(Buffer.from(chunk));
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 64 * 1024) stderr += chunk.toString('utf8');
    });
    child.on('error', (err) => {
      stderr = stderr === '' ? err.message : stderr;
      settle(1);
    });
    child.on('close', (code) => {
      settle(typeof code === 'number' ? code : 1);
    });

    if (opts.timeoutMs !== undefined) {
      timer = setTimeout(() => {
        timer = undefined;
        killChild();
        settle(124);
      }, Math.max(1, opts.timeoutMs));
      if (typeof (timer as { unref?: () => void }).unref === 'function') {
        (timer as { unref?: () => void }).unref?.();
      }
    }
    if (opts.signal !== undefined) {
      if (opts.signal.aborted) {
        killChild();
        settle(130);
      } else {
        opts.signal.addEventListener('abort', onAbort, { once: true });
      }
    }
  });
}

/** 是否 ENOENT。 */
function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

function errorCodeOrName(err: unknown): string {
  if (typeof err === 'object' && err !== null) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return err instanceof Error ? err.name : 'unknown';
}
