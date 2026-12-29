/**
 * Sync v2 命名空间视图与 Git 旧分支 → 默认分支合并迁移（阶段 1 T7）。
 *
 * 只做 Git；WebDAV/S3 在阶段 2 扩展，Gist/未配置返回 unsupported/400。
 * 迁移不自动删除旧分支、不改 sync-config.json，失败不破坏旧数据。
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultGitExec, type GitExecFn } from '../../git/git-transport.ts';
import { appendGitConfigEnv, credentialHeaderPairs, credentialUsernameForRepoUrl, NON_INTERACTIVE_GIT_ENV } from '../../git/credential-auth.ts';
import {
  listConfiguredChannels,
  readFullSyncConfig,
  readSyncConfigFor,
  type SyncConfig,
} from '../../sync-config.ts';
import { syncScopeFromDir } from '../../sync-scope.ts';
import { withWorkdirLock } from '../../../utils/workdir-lock.ts';
import { SYNC_CHANNELS } from '../../../utils/shared-constants.ts';
import { resolveGitV2Namespace, GIT_V2_LEGACY_BRANCH } from './git.ts';
import { cloudV2Locations } from './cloud.ts';
import { readWorkIdentity } from '../providers/git-remote-view.ts';
import {
  BASELINE_ARCHIVE_DIR,
  baselineOriginFor,
  baselineOriginOf,
  baselineStatusOf,
  createBaselineStore,
  legacyBaselinePath,
} from '../engine/baseline-store.ts';
import type { HostCredentialPort } from '../engine/host-diff.ts';
import type {
  SyncV2NamespaceChannel,
  SyncV2NamespaceLocation,
  SyncV2NamespaceMigrationPreview,
  SyncV2NamespaceMigrationResult,
  SyncV2NamespaceView,
  SyncV2NamespaceViews,
  SyncV2BaselineResetPreview,
  SyncV2BaselineResetResult,
} from './types.ts';
import { SyncV2NamespaceError } from './types.ts';
export { SyncV2NamespaceError } from './types.ts';
import {
  applyCloudNamespaceMigration,
  previewCloudNamespaceMigration,
  readCloudNamespaceView,
} from './migrate-cloud.ts';
import type { ProviderSpec } from '../providers/provider-factory.ts';
import type { SyncProvider } from '../contracts.ts';

export interface SyncV2NamespaceApiOptions {
  readonly syncDir: string;
  readonly config?: SyncConfig | null;
  readonly credentials?: HostCredentialPort;
  readonly exec?: GitExecFn;
  readonly workdir?: string;
  readonly timeoutMs?: number;
  readonly providerFactory?: (spec: ProviderSpec) => SyncProvider;
  /** POST migrate-preview/apply 的目标通道；缺省 = 活动 transport。 */
  readonly channel?: SyncV2NamespaceChannel;
}

function isNamespaceChannel(value: unknown): value is SyncV2NamespaceChannel {
  return typeof value === 'string' && (SYNC_CHANNELS as readonly string[]).includes(value);
}

type GitResult = { stdout: string; stderr: string; code: number };
type RunGit = (args: string[], cwd: string) => Promise<GitResult>;

function objectsRootOf(subdir?: string): string {
  const clean = (subdir ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return clean === '' ? 'objects' : `${clean}/objects`;
}

function gitLocation(branch: string, objectsRoot: string): SyncV2NamespaceLocation {
  return { kind: 'git-branch', label: branch, branch, path: objectsRoot };
}

async function makeRunGit(options: SyncV2NamespaceApiOptions, repoUrl: string): Promise<RunGit> {
  const exec = options.exec ?? defaultGitExec;
  const scope = syncScopeFromDir(options.syncDir);
  let token: string | undefined;
  if (/^https?:\/\//i.test(repoUrl) && options.credentials !== undefined) {
    const resolved = await options.credentials.resolve(scope.tokenRef).catch(() => undefined);
    if (typeof resolved?.value === 'string' && resolved.value.trim() !== '') token = resolved.value.trim();
  }
  const baseEnv: Record<string, string> = { ...NON_INTERACTIVE_GIT_ENV };
  const pairs: Array<[string, string]> = [['credential.helper', '']];
  if (token !== undefined) {
    pairs.push(...credentialHeaderPairs(repoUrl, credentialUsernameForRepoUrl(repoUrl), token));
  }
  const env = appendGitConfigEnv(baseEnv, pairs);
  return async (args, cwd) => await exec('git', args, {
    cwd,
    timeoutMs: options.timeoutMs ?? 120_000,
    env,
  });
}

interface ConfiguredChannel {
  readonly channel: SyncV2NamespaceChannel;
  readonly config: SyncConfig | null;
}

async function configuredChannels(options: SyncV2NamespaceApiOptions): Promise<ConfiguredChannel[]> {
  if (options.config !== undefined) {
    if (options.config === null) return [];
    return [{ channel: options.config.transport, config: options.config }];
  }
  const channels = await listConfiguredChannels(options.syncDir);
  const out: ConfiguredChannel[] = [];
  for (const channel of SYNC_CHANNELS) {
    if (!channels.includes(channel)) continue;
    const config = await readSyncConfigFor(options.syncDir, channel);
    out.push({ channel, config });
  }
  return out;
}

interface ResolvedChannel {
  readonly channel: SyncV2NamespaceChannel;
  readonly config: SyncConfig;
}

async function resolveMigrationChannel(options: SyncV2NamespaceApiOptions): Promise<ResolvedChannel> {
  const requested = options.channel;
  if (requested !== undefined && !isNamespaceChannel(requested)) {
    throw new SyncV2NamespaceError('invalid-request', 'invalid-channel');
  }
  if (options.config !== undefined) {
    const config = options.config;
    if (config === null) throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
    const configured = config.transport;
    const channel = requested ?? configured;
    if (channel !== configured) throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
    if (channel === 'gist') throw new SyncV2NamespaceError('unsupported', 'channel-unsupported');
    return { channel, config };
  }
  const configured = await listConfiguredChannels(options.syncDir);
  if (requested !== undefined) {
    if (!configured.includes(requested)) throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
    const config = await readSyncConfigFor(options.syncDir, requested);
    if (config === null) throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
    if (requested === 'gist') throw new SyncV2NamespaceError('unsupported', 'channel-unsupported');
    return { channel: requested, config };
  }
  const full = await readFullSyncConfig(options.syncDir);
  if (full === null) throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
  const channel = full.transport;
  const config = await readSyncConfigFor(options.syncDir, channel);
  if (config === null) throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
  if (channel === 'gist') throw new SyncV2NamespaceError('unsupported', 'channel-unsupported');
  return { channel, config };
}

async function hasGitDir(dir: string): Promise<boolean> {
  try {
    const st = await fs.stat(path.join(dir, '.git'));
    return st.isDirectory() || st.isFile();
  } catch {
    return false;
  }
}

async function withProbeDir<T>(
  options: SyncV2NamespaceApiOptions,
  repoUrl: string,
  fn: (cwd: string, run: RunGit) => Promise<T>,
): Promise<T> {
  const run = await makeRunGit(options, repoUrl);
  // 命名空间探测一律在独立临时仓库进行：绝不在共享/非 managed workdir 里执行
  // 带 --depth=1 的探测 fetch，否则会把用户仓库变成 shallow 并截断历史。
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-ns-probe-'));
  try {
    await run(['init', '-q'], temp);
    await run(['remote', 'add', 'origin', repoUrl], temp);
    return await fn(temp, run);
  } finally {
    await fs.rm(temp, { recursive: true, force: true }).catch(() => undefined);
  }
}

function isDefaultBranchUnknown(error: unknown): boolean {
  return typeof error === 'object' && error !== null
    && (error as { code?: unknown }).code === 'git-default-branch-unknown';
}

async function identityBranchOf(workdir: string): Promise<string | undefined> {
  const read = await readWorkIdentity(workdir).catch(() => ({ kind: 'absent' as const }));
  return read.kind === 'ok' && read.identity.branch !== '' ? read.identity.branch : undefined;
}

function unsupportedView(channel: SyncV2NamespaceChannel, reason: string): SyncV2NamespaceView {
  return {
    channel,
    mode: 'unsupported',
    reason,
    active: null,
    target: null,
    configuredBranch: null,
    legacy: null,
    initialized: false,
    baseline: 'none',
  };
}

/**
 * GET：只读返回所有已配置通道的命名空间视图（固定顺序 Git → WebDAV → S3 → Gist）。
 *
 * 单通道探测失败只把该通道标为 mode:'error'（稳定机器码 probe-failed，不回显路径/stderr/凭据），
 * 不拖垮其他通道；整体配置读取失败仍上抛走既有 failure 信封。
 */
export async function readSyncV2Namespace(options: SyncV2NamespaceApiOptions): Promise<SyncV2NamespaceViews> {
  const channels = await configuredChannels(options);
  const views: SyncV2NamespaceView[] = [];
  for (const { channel, config } of channels) {
    if (config === null) {
      // 已配置（listConfiguredChannels 认可）但读不出/被校验丢弃：必须如实呈现为错误行，
      // 不能静默跳过整行；不回显路径/stderr/凭据。
      views.push({
        channel,
        mode: 'error',
        reason: 'config-invalid',
        active: null,
        target: null,
        configuredBranch: null,
        legacy: null,
        initialized: false,
        baseline: await baselineStatusOf(options.syncDir, 'unknown'),
      });
      continue;
    }
    const configuredBranch = channel === 'git' && config.transport === 'git'
      ? (config.git.branch?.trim() || null)
      : null;
    try {
      views.push(await readChannelView(options, channel, config));
    } catch {
      views.push({
        channel,
        mode: 'error',
        reason: 'probe-failed',
        active: null,
        target: null,
        configuredBranch,
        legacy: null,
        initialized: false,
        baseline: await baselineStatusOf(options.syncDir, 'unknown').catch(() => 'none'),
      });
    }
  }
  return { views };
}

async function readChannelView(
  options: SyncV2NamespaceApiOptions,
  channel: SyncV2NamespaceChannel,
  config: SyncConfig,
): Promise<SyncV2NamespaceView> {
  if (channel === 'gist') return unsupportedView('gist', 'channel-unsupported');
  if (channel === 'webdav' || channel === 's3') {
    return await readCloudNamespaceView({
      syncDir: options.syncDir,
      config,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
    });
  }
  if (channel !== 'git') return unsupportedView(channel, 'channel-unsupported');
  return await readGitNamespaceView(options, config);
}

async function readGitNamespaceView(
  options: SyncV2NamespaceApiOptions,
  config: SyncConfig,
): Promise<SyncV2NamespaceView> {
  if (config.transport !== 'git') return unsupportedView('git', 'channel-unsupported');
  const repoUrl = config.git?.repoUrl?.trim() ?? '';
  if (repoUrl === '') return unsupportedView('git', 'channel-unconfigured');
  const baselineRepo = repoUrl.replace(/\/+$/, '').replace(/\/\/[^/@]+@/, '//');
  const objectsRoot = objectsRootOf(config.git?.subdir);
  const configured = config.git?.branch?.trim() || null;
  const workdir = options.workdir ?? path.join(options.syncDir, 'v2', 'work');
  const identityBranch = await identityBranchOf(workdir);

  const auto = await withProbeDir(options, repoUrl, async (cwd, run) => {
    try {
      return await resolveGitV2Namespace({
        run: (args) => run(args, cwd),
        repoUrl,
        objectsRoot,
        ...(identityBranch === undefined ? {} : { identityBranch }),
      });
    } catch (error) {
      if (isDefaultBranchUnknown(error)) return null;
      throw error;
    }
  });

  if (auto === null) {
    if (configured === null) return unsupportedView('git', 'default-branch-unknown');
    const legacy = configured === GIT_V2_LEGACY_BRANCH
      ? {
          present: true,
          location: gitLocation(configured, objectsRoot),
          canMigrate: false,
          reason: 'branch-explicit',
        }
      : null;
    return {
      channel: 'git',
      mode: legacy === null ? 'unified' : 'legacy',
      active: gitLocation(configured, objectsRoot),
      target: null,
      configuredBranch: configured,
      legacy,
      initialized: configured === GIT_V2_LEGACY_BRANCH,
      baseline: await baselineStatusOf(
        options.syncDir,
      baselineOriginFor({ channel: 'git', repoUrl: baselineRepo, branch: configured ?? 'auto', objectsRoot }),
      ),
    };
  }

  const defaultBranch = auto.defaultBranch;
  const effectiveBranch = configured ?? auto.effectiveBranch;
  const legacyBranch = auto.mode === 'legacy'
    ? auto.effectiveBranch
    : auto.legacyHasV2 && auto.legacyBranchPresent
      ? GIT_V2_LEGACY_BRANCH
      : null;
  const mode: 'unified' | 'legacy' = auto.mode === 'legacy'
    || (legacyBranch !== null && (defaultBranch === null || effectiveBranch !== defaultBranch))
    || (configured !== null && configured === GIT_V2_LEGACY_BRANCH)
    ? 'legacy'
    : 'unified';
  const active = gitLocation(effectiveBranch, objectsRoot);
  const target = defaultBranch === null ? null : gitLocation(defaultBranch, objectsRoot);
  let legacy: SyncV2NamespaceView['legacy'] = null;
  if (legacyBranch !== null || mode === 'legacy') {
    const legacyLoc = gitLocation(legacyBranch ?? effectiveBranch, objectsRoot);
    let canMigrate = configured === null && mode === 'legacy' && !auto.defaultHasV2 && defaultBranch !== null;
    let reason: string | undefined;
    if (configured !== null) {
      canMigrate = false;
      reason = 'branch-explicit';
    } else if (defaultBranch === null) {
      canMigrate = false;
      reason = 'default-branch-unknown';
    } else if (auto.defaultHasV2) {
      canMigrate = false;
      reason = 'target-has-different-v2';
    }
    legacy = {
      present: true,
      location: legacyLoc,
      canMigrate,
      ...(reason === undefined ? {} : { reason }),
    };
  }
  return {
    channel: 'git',
    mode,
    active,
    target,
    configuredBranch: configured,
    legacy,
    initialized: auto.mode === 'legacy' ? true : auto.defaultHasV2 === true,
    baseline: await baselineStatusOf(
      options.syncDir,
      baselineOriginFor({ channel: 'git', repoUrl: baselineRepo, branch: configured ?? 'auto', objectsRoot }),
    ),
  };
}

async function ensureWorkdirRepo(options: SyncV2NamespaceApiOptions, repoUrl: string, run: RunGit): Promise<string> {
  const workdir = options.workdir ?? path.join(options.syncDir, 'v2', 'work');
  await fs.mkdir(workdir, { recursive: true });
  if (!(await hasGitDir(workdir))) {
    const init = await run(['init', '-q'], workdir);
    if (init.code !== 0) throw new Error(`git init failed: ${init.stderr.trim()}`);
  }
  const getUrl = await run(['remote', 'get-url', 'origin'], workdir);
  if (getUrl.code !== 0) {
    const add = await run(['remote', 'add', 'origin', repoUrl], workdir);
    if (add.code !== 0) throw new Error(`git remote add failed: ${add.stderr.trim()}`);
  } else if (getUrl.stdout.trim() !== repoUrl) {
    const set = await run(['remote', 'set-url', 'origin', repoUrl], workdir);
    if (set.code !== 0) throw new Error(`git remote set-url failed: ${set.stderr.trim()}`);
  }
  const getPush = await run(['remote', 'get-url', '--push', 'origin'], workdir);
  if (getPush.code !== 0 || getPush.stdout.trim() !== repoUrl) {
    await run(['remote', 'set-url', '--push', 'origin', repoUrl], workdir);
  }
  return workdir;
}

async function fetchBranch(run: RunGit, cwd: string, branch: string): Promise<void> {
  const refspec = `+refs/heads/${branch}:refs/remotes/origin/${branch}`;
  const filtered = await run(['fetch', '--no-tags', '--filter=blob:none', 'origin', refspec], cwd);
  if (filtered.code === 0) return;
  const res = await run(['fetch', '--no-tags', 'origin', refspec], cwd);
  if (res.code !== 0) throw new Error(`git fetch ${branch} failed: ${res.stderr.trim()}`);
}

async function revParse(run: RunGit, cwd: string, ref: string): Promise<string | undefined> {
  const res = await run(['rev-parse', '--verify', '--quiet', ref], cwd);
  const oid = res.stdout.trim();
  return res.code === 0 && /^[0-9a-f]{40,64}$/i.test(oid) ? oid : undefined;
}

async function treeStats(run: RunGit, cwd: string, ref: string, objectsRoot: string): Promise<{ objects: number; bytes: number }> {
  const res = await run(['ls-tree', '-r', '-l', '-z', ref, '--', objectsRoot], cwd);
  if (res.code !== 0) return { objects: 0, bytes: 0 };
  let objects = 0;
  let bytes = 0;
  for (const line of res.stdout.split('\0')) {
    if (line === '') continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const parts = line.slice(0, tab).trim().split(/\s+/);
    const size = Number.parseInt(parts[3] ?? '', 10);
    objects += 1;
    if (Number.isFinite(size)) bytes += size;
  }
  return { objects, bytes };
}

async function targetHasOtherData(run: RunGit, cwd: string, ref: string, subdir?: string): Promise<boolean> {
  const res = await run(['ls-tree', '--name-only', '-z', ref], cwd);
  if (res.code !== 0) return false;
  const allowed = new Set(['snapshots', 'snapshots-encrypted', 'blobs', 'latest', 'objects']);
  const firstSub = (subdir ?? '').trim().replace(/\\/g, '/').split('/')[0];
  if (firstSub !== undefined && firstSub !== '') allowed.add(firstSub);
  return res.stdout.split('\0').filter((name) => name !== '').some((name) => !allowed.has(name));
}

interface MigrationComputation {
  readonly preview: SyncV2NamespaceMigrationPreview;
  readonly defaultBranch: string;
  readonly defaultTip: string;
  readonly legacyBranch: string;
  readonly legacyTip: string;
}

async function computeMigration(
  options: SyncV2NamespaceApiOptions,
  config: SyncConfig,
): Promise<MigrationComputation> {
  if (config.transport !== 'git') throw new SyncV2NamespaceError('unsupported', 'channel-unsupported');
  const repoUrl = config.git?.repoUrl?.trim() ?? '';
  if (repoUrl === '') throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
  const objectsRoot = objectsRootOf(config.git?.subdir);
  const configured = config.git?.branch?.trim() || null;
  const baseWorkdir = options.workdir ?? path.join(options.syncDir, 'v2', 'work');
  const identityBranch = await identityBranchOf(baseWorkdir);

  if (configured !== null) {
    const from = gitLocation(configured, objectsRoot);
    const planId = `sha256:${createHash('sha256').update(JSON.stringify({
      schema: 'dcm-sync-namespace-migration-v1',
      channel: 'git',
      blockedReason: 'branch-explicit',
      branch: configured,
      path: objectsRoot,
    })).digest('hex')}`;
    return {
      preview: {
        planId, channel: 'git', from, to: from, status: 'blocked',
        blockedReason: 'branch-explicit', objects: null, bytes: null,
      },
      defaultBranch: configured,
      defaultTip: '',
      legacyBranch: configured,
      legacyTip: '',
    };
  }

  try {
    return await withProbeDir(options, repoUrl, async (cwd, r): Promise<MigrationComputation> => {
      const auto = await resolveGitV2Namespace({
        run: (args) => r(args, cwd),
        repoUrl,
        objectsRoot,
        ...(identityBranch === undefined ? {} : { identityBranch }),
      });
      const defaultBranch = auto.defaultBranch;
      const legacyBranch = auto.mode === 'legacy'
        ? auto.effectiveBranch
        : auto.legacyHasV2 && auto.legacyBranchPresent
          ? GIT_V2_LEGACY_BRANCH
          : null;
      const fromBranch = legacyBranch ?? auto.effectiveBranch;
      const toBranch = defaultBranch ?? auto.effectiveBranch;
      const from = gitLocation(fromBranch, objectsRoot);
      const to = gitLocation(toBranch, objectsRoot);
      const baseBlocked = defaultBranch === null ? 'default-branch-unknown' : undefined;

      let defaultTip = '';
      let legacyTip = '';
      let legacyManifestOid = '';
      let defaultManifestOid = '';
      let stats = { objects: 0, bytes: 0 };
      if (defaultBranch !== null) {
        await fetchBranch(r, cwd, defaultBranch);
        defaultTip = (await revParse(r, cwd, `refs/remotes/origin/${defaultBranch}`)) ?? '';
        defaultManifestOid = (await revParse(r, cwd, `${defaultTip}:${objectsRoot}/manifest.json`)) ?? '';
      }
      if (legacyBranch !== null) {
        await fetchBranch(r, cwd, legacyBranch);
        legacyTip = (await revParse(r, cwd, `refs/remotes/origin/${legacyBranch}`)) ?? '';
        legacyManifestOid = legacyTip === '' ? '' : (await revParse(r, cwd, `${legacyTip}:${objectsRoot}/manifest.json`)) ?? '';
        stats = await treeStats(r, cwd, legacyTip, objectsRoot);
      }
      const targetOther = defaultBranch !== null && defaultTip !== ''
        ? await targetHasOtherData(r, cwd, defaultTip, config.git?.subdir)
        : false;

      let status: SyncV2NamespaceMigrationPreview['status'];
      let blockedReason: string | undefined;
      if (baseBlocked !== undefined) {
        status = 'blocked';
        blockedReason = baseBlocked;
      } else if (defaultManifestOid !== '' && legacyManifestOid !== '' && defaultManifestOid === legacyManifestOid) {
        status = 'already-unified';
      } else if (defaultManifestOid !== '') {
        status = 'blocked';
        blockedReason = 'target-has-different-v2';
      } else if (legacyManifestOid === '') {
        status = 'blocked';
        blockedReason = 'legacy-missing';
      } else if (targetOther) {
        status = 'blocked';
        blockedReason = 'target-has-other-data';
      } else {
        status = 'ready';
      }
      const planId = `sha256:${createHash('sha256').update(JSON.stringify({
        schema: 'dcm-sync-namespace-migration-v1',
        channel: 'git',
        from: { branch: fromBranch, path: objectsRoot },
        to: { branch: toBranch, path: objectsRoot },
        defaultTip,
        legacyTip,
        legacyManifestOid,
      })).digest('hex')}`;
      const preview: SyncV2NamespaceMigrationPreview = {
        planId,
        channel: 'git',
        from,
        to,
        status,
        ...(blockedReason === undefined ? {} : { blockedReason }),
        objects: stats.objects,
        bytes: stats.bytes,
      };
      return {
        preview,
        defaultBranch: defaultBranch ?? toBranch,
        defaultTip,
        legacyBranch: legacyBranch ?? fromBranch,
        legacyTip,
      };
    });
  } catch (error) {
    if (!isDefaultBranchUnknown(error)) throw error;
    const unknown: SyncV2NamespaceLocation = { kind: 'git-branch', label: 'unknown', path: objectsRoot };
    const planId = `sha256:${createHash('sha256').update(JSON.stringify({
      schema: 'dcm-sync-namespace-migration-v1',
      channel: 'git',
      blockedReason: 'default-branch-unknown',
      path: objectsRoot,
    })).digest('hex')}`;
    return {
      preview: {
        planId, channel: 'git', from: unknown, to: unknown, status: 'blocked',
        blockedReason: 'default-branch-unknown', objects: null, bytes: null,
      },
      defaultBranch: '',
      defaultTip: '',
      legacyBranch: '',
      legacyTip: '',
    };
  }
}

/** POST migrate-preview：只读计算 planId/可行性（可 fetch 到 workdir/临时目录）。 */
export async function previewSyncV2NamespaceMigration(
  options: SyncV2NamespaceApiOptions,
): Promise<SyncV2NamespaceMigrationPreview> {
  const { config } = await resolveMigrationChannel(options);
  if (config.transport === 'webdav' || config.transport === 's3') {
    return await previewCloudNamespaceMigration({
      syncDir: options.syncDir,
      config,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
    });
  }
  const computed = await computeMigration(options, config);
  return computed.preview;
}

/** POST migrate-apply：在写门内重算 planId、合并旧分支到默认分支并推送（非 force，旧分支保留）。 */
export async function applySyncV2NamespaceMigration(
  options: SyncV2NamespaceApiOptions & { readonly planId: string },
): Promise<SyncV2NamespaceMigrationResult> {
  const { config } = await resolveMigrationChannel(options);
  if (config.transport === 'webdav' || config.transport === 's3') {
    return await applyCloudNamespaceMigration({
      syncDir: options.syncDir,
      config,
      planId: options.planId,
      ...(options.credentials === undefined ? {} : { credentials: options.credentials }),
      ...(options.providerFactory === undefined ? {} : { providerFactory: options.providerFactory }),
    });
  }
  if (config.transport !== 'git') throw new SyncV2NamespaceError('unsupported', 'channel-unsupported');
  const repoUrl = config.git?.repoUrl?.trim() ?? '';
  if (repoUrl === '') throw new SyncV2NamespaceError('unconfigured', 'channel-unconfigured');
  const workdir = options.workdir ?? path.join(options.syncDir, 'v2', 'work');
  return await withWorkdirLock(workdir, async () => {
    // 先在独立临时仓库重算 planId（不创建/不触碰共享 workdir）；陈旧 planId 零副作用。
    const computed = await computeMigration(options, config);
    if (computed.preview.planId !== options.planId) {
      throw new SyncV2NamespaceError('plan-changed');
    }
    if (computed.preview.status === 'blocked') {
      throw new SyncV2NamespaceError('migration-blocked', computed.preview.blockedReason);
    }
    if (computed.preview.status === 'already-unified') {
      return {
        channel: 'git',
        from: computed.preview.from,
        to: computed.preview.to,
        migrated: false,
        status: 'already-unified',
        objects: computed.preview.objects,
        bytes: computed.preview.bytes,
        legacyKept: true,
      };
    }
    const run = await makeRunGit(options, repoUrl);
    const actualWorkdir = await ensureWorkdirRepo(options, repoUrl, run);
    await fetchBranch(run, actualWorkdir, computed.defaultBranch);
    await fetchBranch(run, actualWorkdir, computed.legacyBranch);
    const actualDefaultTip = (await revParse(run, actualWorkdir, `refs/remotes/origin/${computed.defaultBranch}`)) ?? '';
    const actualLegacyTip = (await revParse(run, actualWorkdir, `refs/remotes/origin/${computed.legacyBranch}`)) ?? '';
    if (actualDefaultTip !== computed.defaultTip || actualLegacyTip !== computed.legacyTip) {
      throw new SyncV2NamespaceError('plan-changed');
    }
    const checkout = await run(['checkout', '-f', '-B', computed.defaultBranch, computed.defaultTip], actualWorkdir);
    if (checkout.code !== 0) throw new Error(`git checkout failed: ${checkout.stderr.trim()}`);
    const merge = await run([
      '-c', 'user.name=DSH Config Sync',
      '-c', 'user.email=sync@dsh.local',
      'merge', '--no-edit', '--allow-unrelated-histories', `refs/remotes/origin/${computed.legacyBranch}`,
    ], actualWorkdir);
    if (merge.code !== 0) {
      await run(['merge', '--abort'], actualWorkdir).catch(() => undefined);
      throw new SyncV2NamespaceError('migration-blocked', 'merge-conflict');
    }
    const manifestCheck = await run(['cat-file', '-e', `HEAD:${computed.preview.to.path}/manifest.json`], actualWorkdir);
    if (manifestCheck.code !== 0) {
      throw new SyncV2NamespaceError('migration-blocked', 'legacy-missing');
    }
    const push = await run(['push', 'origin', `HEAD:refs/heads/${computed.defaultBranch}`], actualWorkdir);
    if (push.code !== 0) throw new Error(`git push failed: ${push.stderr.trim()}`);
    const head = await revParse(run, actualWorkdir, 'HEAD');
    const lsRemote = await run(['ls-remote', 'origin', `refs/heads/${computed.defaultBranch}`], actualWorkdir);
    const remoteOid = lsRemote.stdout.split('\n').map((l) => l.trim()).find((l) => l.endsWith(`\trefs/heads/${computed.defaultBranch}`))?.split('\t')[0] ?? '';
    if (head === undefined || remoteOid !== head) {
      throw new SyncV2NamespaceError('migration-blocked', 'push-verification-failed');
    }
    return {
      channel: 'git',
      from: computed.preview.from,
      to: computed.preview.to,
      migrated: true,
      status: 'migrated',
      objects: computed.preview.objects,
      bytes: computed.preview.bytes,
      legacyKept: true,
    };
  }, { timeoutMs: 120_000, owner: { op: 'v2-namespace-migrate' } });
}

interface BaselineResetComputation {
  readonly preview: SyncV2BaselineResetPreview;
  readonly unownedFileHash: string | null;
}

function baselineOriginForView(
  channel: SyncV2NamespaceChannel,
  config: SyncConfig,
  view: SyncV2NamespaceView,
): string {
  if (channel === 'git' && config.transport === 'git') {
    return baselineOriginFor({
      channel: 'git',
      repoUrl: config.git.repoUrl,
      branch: view.configuredBranch ?? 'auto',
      objectsRoot: objectsRootOf(config.git.subdir),
    })
  }
  const locations = cloudV2Locations(config)
  if (locations === null) return baselineOriginOf(channel, channel)
  const mode = view.mode === 'legacy' ? 'legacy' : 'unified'
  if (locations.channel === 'webdav') {
    const baseUrl = mode === 'legacy' ? locations.legacy.baseUrl : locations.unified.baseUrl
    return baselineOriginFor({ channel: 'webdav', baseUrl: baseUrl ?? '' })
  }
  const prefix = mode === 'legacy' ? locations.legacy.prefix : locations.unified.prefix
  return baselineOriginFor({
    channel: 's3',
    endpoint: config.transport === 's3' ? config.s3.endpoint : '',
    bucket: config.transport === 's3' ? config.s3.bucket : '',
    prefix: prefix ?? '',
  })
}

async function computeBaselineReset(options: SyncV2NamespaceApiOptions): Promise<BaselineResetComputation> {
  const { channel, config } = await resolveMigrationChannel(options);
  const store = createBaselineStore({ syncDir: options.syncDir });
  let unowned: { manifest: unknown; fileHash: string } | null = null;
  try {
    unowned = await store.readUnowned('default');
  } catch {
    return {
      preview: { channel, status: 'blocked', blockedReason: 'baseline-corrupt' },
      unownedFileHash: null,
    };
  }
  if (unowned === null) {
    return {
      preview: { channel, status: 'blocked', blockedReason: 'no-legacy-baseline' },
      unownedFileHash: null,
    };
  }
  const view = await readChannelView(options, channel, config);
  if (view.initialized) {
    return {
      preview: { channel, status: 'blocked', blockedReason: 'remote-has-v2' },
      unownedFileHash: unowned.fileHash,
    };
  }
  const planId = `sha256:${createHash('sha256').update(JSON.stringify({
    schema: 'dcm-sync-baseline-reset-v1',
    channel,
    origin: baselineOriginForView(channel, config, view),
    baselineFileHash: unowned.fileHash,
    remoteHasV2: false,
  })).digest('hex')}`;
  return {
    preview: { channel, status: 'ready', planId },
    unownedFileHash: unowned.fileHash,
  };
}

/** POST baseline-reset-preview：只读判断旧无主基线能否安全归档重置。 */
export async function previewSyncV2BaselineReset(
  options: SyncV2NamespaceApiOptions,
): Promise<SyncV2BaselineResetPreview> {
  return (await computeBaselineReset(options)).preview;
}

/** POST baseline-reset-apply：重算比对后把旧 v1 baseline 改名归档（不删除、远端零写入）。 */
export async function applySyncV2BaselineReset(
  options: SyncV2NamespaceApiOptions & { readonly planId: string },
): Promise<SyncV2BaselineResetResult> {
  const computed = await computeBaselineReset(options);
  if (computed.preview.planId === undefined || computed.preview.planId !== options.planId) {
    throw new SyncV2NamespaceError('plan-changed');
  }
  const { channel } = computed.preview;
  const source = legacyBaselinePath(options.syncDir, 'default');
  const archiveDir = path.join(options.syncDir, 'v2', 'baseline', BASELINE_ARCHIVE_DIR);
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const target = path.join(archiveDir, `default.${stamp}.json`);
  await fs.mkdir(archiveDir, { recursive: true });
  // 用 rename 归档：旧文件内容原样保留（不删除、不解析改写），远端零写入。
  await fs.rename(source, target);
  return { channel, status: 'reset', reset: true };
}
