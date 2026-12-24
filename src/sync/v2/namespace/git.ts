/**
 * Git 通道 Sync v2 命名空间/有效分支解析（阶段 1 T2）。
 *
 * 解析顺序：显式 `git.branch` → 默认分支已有 `<objectsRoot>/manifest.json` → 本机
 * identity 旧分支 / `dsh-sync-v2` 旧分支含 v2 对象 → 默认分支（v1-only/空库）。
 * 无 HEAD symref 且多 head、又无旧 v2 分支时明确报 `git-default-branch-unknown`，不猜。
 */
import { SyncTransportError } from '../../transport.ts';

export interface GitNamespaceRunResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}

export type GitNamespaceRun = (args: string[]) => Promise<GitNamespaceRunResult>;

export interface ResolveGitV2NamespaceOptions {
  readonly run: GitNamespaceRun;
  readonly repoUrl: string;
  /** `<subdir>/objects` 或 `objects`（无首尾斜杠） */
  readonly objectsRoot: string;
  readonly configuredBranch?: string;
  /** 本机 work-identity.json 记录的旧分支（自动模式下优先于泛化 dsh-sync-v2） */
  readonly identityBranch?: string;
  readonly legacyBranch?: string;
}

export interface GitV2NamespaceResolution {
  readonly effectiveBranch: string;
  readonly defaultBranch: string | null;
  readonly mode: 'unified' | 'legacy';
  readonly legacyBranchPresent: boolean;
  readonly legacyHasV2: boolean;
  readonly defaultHasV2: boolean;
  readonly reason?: 'default-branch-unknown';
}

export const GIT_V2_LEGACY_BRANCH = 'dsh-sync-v2';

function probeFailure(what: string, stderr: string): SyncTransportError {
  return new SyncTransportError(`git namespace probe ${what} failed: ${stderr.trim().split('\n')[0] ?? ''}`, {
    kind: 'protocol',
    retryable: false,
    code: 'git-namespace-probe-failed',
  });
}

function parseSymrefDefault(stdout: string): string | undefined {
  for (const line of stdout.split('\n')) {
    const m = /^ref:\s+refs\/heads\/([^\t]+)\tHEAD\s*$/.exec(line.trim());
    if (m !== null) return m[1]!.trim();
  }
  return undefined;
}

function parseHeads(stdout: string): string[] {
  const out: string[] = [];
  for (const line of stdout.split('\n')) {
    const m = /^[0-9a-f]{40,64}\trefs\/heads\/(.+)$/i.exec(line.trim());
    if (m !== null) out.push(m[1]!);
  }
  return out;
}

/**
 * 读取远端某个分支是否含 `<objectsRoot>/manifest.json`。
 * 用临时 fetch ref + partial/depth 降低大仓库探测成本；不支持 filter 时回落全量 fetch。
 */
async function branchHasV2Manifest(
  run: GitNamespaceRun,
  repoUrl: string,
  branch: string,
  objectsRoot: string,
): Promise<boolean> {
  const tempRef = `refs/dsh-config-manager-probe/${branch}`;
  const spec = `+refs/heads/${branch}:${tempRef}`;
  let fetched = await run(['fetch', '--no-tags', '--filter=blob:none', '--depth=1', repoUrl, spec]);
  if (fetched.code !== 0) {
    fetched = await run(['fetch', '--no-tags', '--depth=1', repoUrl, spec]);
  }
  if (fetched.code !== 0) throw probeFailure(`fetch ${branch}`, fetched.stderr);
  try {
    const path = `${objectsRoot.replace(/^\/+|\/+$/g, '')}/manifest.json`;
    const tree = await run(['ls-tree', '-r', '--name-only', '-z', tempRef, '--', path]);
    if (tree.code !== 0) throw probeFailure(`ls-tree ${branch}`, tree.stderr);
    return tree.stdout.split('\0').filter((line) => line !== '').some((line) => line === path);
  } finally {
    await run(['update-ref', '-d', tempRef]).catch(() => undefined);
  }
}

export async function resolveGitV2Namespace(options: ResolveGitV2NamespaceOptions): Promise<GitV2NamespaceResolution> {
  const configured = options.configuredBranch?.trim() ?? '';
  if (configured !== '') {
    return {
      effectiveBranch: configured,
      defaultBranch: null,
      mode: 'unified',
      legacyBranchPresent: false,
      legacyHasV2: false,
      defaultHasV2: false,
    };
  }

  const sym = await options.run(['ls-remote', '--symref', options.repoUrl, 'HEAD']);
  if (sym.code !== 0) throw probeFailure('ls-remote --symref', sym.stderr);
  const headsRes = await options.run(['ls-remote', '--heads', options.repoUrl]);
  if (headsRes.code !== 0) throw probeFailure('ls-remote --heads', headsRes.stderr);
  const heads = parseHeads(headsRes.stdout);

  if (heads.length === 0) {
    const local = await options.run(['symbolic-ref', '--short', 'HEAD']);
    const localDefault = local.code === 0 && local.stdout.trim() !== '' ? local.stdout.trim() : 'main';
    return {
      effectiveBranch: localDefault,
      defaultBranch: localDefault,
      mode: 'unified',
      legacyBranchPresent: false,
      legacyHasV2: false,
      defaultHasV2: false,
    };
  }

  const symDefault = parseSymrefDefault(sym.stdout);
  let defaultBranch = symDefault !== undefined && heads.includes(symDefault)
    ? symDefault
    : heads.length === 1
      ? heads[0]!
      : null;

  const legacyName = options.legacyBranch ?? GIT_V2_LEGACY_BRANCH;
  // 远端只剩旧 v2 分支（常见于老 v2 用户的裸仓默认分支指向不存在的 main）时，
  // 不能把 dsh-sync-v2 误当成默认分支：先按旧分支识别，默认分支留空等用户显式配置。
  if (defaultBranch === legacyName && legacyName !== '') {
    if (await branchHasV2Manifest(options.run, options.repoUrl, defaultBranch, options.objectsRoot)) {
      defaultBranch = null;
    }
  }

  const candidates: string[] = [];
  const identity = options.identityBranch?.trim() ?? '';
  if (identity !== '' && identity !== defaultBranch && heads.includes(identity)) candidates.push(identity);
  if (legacyName !== '' && legacyName !== defaultBranch && !candidates.includes(legacyName) && heads.includes(legacyName)) {
    candidates.push(legacyName);
  }
  const defaultHasV2 = defaultBranch !== null
    ? await branchHasV2Manifest(options.run, options.repoUrl, defaultBranch, options.objectsRoot)
    : false;
  let legacyEffective: string | undefined;
  for (const candidate of candidates) {
    if (await branchHasV2Manifest(options.run, options.repoUrl, candidate, options.objectsRoot)) {
      legacyEffective = candidate;
      break;
    }
  }
  const legacyBranchPresent = heads.includes(legacyName);
  const legacyHasV2 = legacyEffective !== undefined;

  if (defaultBranch !== null && defaultHasV2) {
    return {
      effectiveBranch: defaultBranch,
      defaultBranch,
      mode: 'unified',
      legacyBranchPresent,
      legacyHasV2,
      defaultHasV2: true,
    };
  }

  if (legacyEffective !== undefined) {
    return {
      effectiveBranch: legacyEffective,
      defaultBranch,
      mode: 'legacy',
      legacyBranchPresent,
      legacyHasV2,
      defaultHasV2,
    };
  }
  if (defaultBranch !== null) {
    return {
      effectiveBranch: defaultBranch,
      defaultBranch,
      mode: 'unified',
      legacyBranchPresent,
      legacyHasV2,
      defaultHasV2,
    };
  }
  throw new SyncTransportError(
    `cannot determine the remote default branch for ${options.repoUrl} (multiple heads without HEAD symref); set git.branch explicitly`,
    { kind: 'config', retryable: false, code: 'git-default-branch-unknown' },
  );
}
