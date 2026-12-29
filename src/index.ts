/**
 * dsh-config-manager — host half.
 *
 * Mounts the backup / export / import engine (src/core Exporter + Importer
 * three-stage flow) behind the `/api/dsh-config-manager/*` route family that
 * the browser half (`./client`) calls, and wraps the real DSH host services
 * into the engine's `HostContext` facade (src/core/types.ts):
 *
 *   ctx.settings           -> SettingsFacade      (@deepseek-ai/dsh-settings)
 *   ctx.credentials        -> CredentialsFacade   (@deepseek-ai/dsh-credentials)
 *   ctx.plugins            -> PluginsFacade       (官方 dsh plugin CLI 通道 + profile 文件，
 *                                                  见 src/core/plugin-cli.ts)
 *   ctx.workspaceRegistry  -> WorkspaceFacade     (@deepseek-ai/dsh-workspace)
 *   ~/.dsh/cordis.patch.yml-> PatchFileFacade     (js-yaml; home 层 + profiles/<p>/ 层)
 *   ctx.skills             -> SkillStoreFacade    (@deepseek-ai/dsh-skill 注册表，技能备份用)
 *   $DSH_HOME files        -> FileSystemFacade    (node:fs, home-relative)
 *   resolveDshHome()       -> homeDir             (@deepseek-ai/dsh-home-paths)
 *
 * Security posture (mirrors the verified @linxin666/dsh-ssh@0.1.12 routes):
 *  - the trust fence is installed once in the kit (loopback/same-origin → 403, method
 *    allowlist → 405); it — not the DSH cookie — is the auth boundary: DEVELOPERS.md §认证边界;
 *  - uploads/exported ZIPs are staged under $DSH_HOME/dsh-config-manager/{tmp,exports}
 *    and every `path`/`zipPath` reference is confined to those roots;
 *  - the encryption password is in-memory only: used to derive the AES-256-GCM
 *    key for secrets.enc, never written to any file, manifest, or log;
 *  - the import execute endpoint refuses to run without `confirm: true`
 *    (core ImportNotConfirmedError safety valve).
 *
 * Optional services are read with ctx.get() at call time (never injected), so
 * the engine keeps working in profiles without the web-only workspace
 * service; hard dependencies are the core `settings`/`credentials` services
 * present in every profile. Plugin install/list no longer depend on the
 * web-only pluginMarketplace/pluginInventory services: both go through the
 * official `dsh plugin --profile <name>` CLI (pnpm forwarder) and read the
 * profile's package.json / node_modules directly.
 */

import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { homedir } from 'node:os'

import type { Context } from '@deepseek-ai/cordis'
import * as dshSettings from '@deepseek-ai/dsh-settings'
import type { SettingsDescriptor, SettingsForms } from '@deepseek-ai/dsh-settings'
import type { CredentialProvider } from '@deepseek-ai/dsh-credentials'
import { dshHomePath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
// Type-only: pull the Cordis Context augmentations (webServer / workspaceRegistry) and the WebRoute contract without any runtime import.
import type { WebRoute, WebServer } from '@deepseek-ai/dsh-host-webserver'

import { endpoint, errorMessage, readJsonBody, registerRoutes, requireJsonObject, writeJson } from './routes/kit.ts'
import {
  API,
  buildRouteEnv,
  createHostAutosyncWiring,
  createHostBackupScheduler,
  createHostCacheCleanup,
  createHostMarketHelpers,
  createHostMeService,
  createHostRecoveryWiring,
  createHostRollbackWiring,
  createHostSyncTransport,
  createRouteAuditHelpers,
  createSyncSelectionCache,
  createWithMutationGate,
  dependencyAvailable,
  DshPluginsFacade,
  dshPackageJsonCandidates,
  ensureActivationRow,
  handleRescueModeRoute,
  initHostBootDirs,
  installStartupRecovery,
  patchRowActivates,
  readPluginDiagnostics,
  resolveDshVersion,
  resolveSelfBackupDir,
  slugOf,
  toSkillSummaryView,
  type Config,
  type PluginDiagnostics,
  type RoutesDeps,
} from './host/index.ts'
export { API, DshPluginsFacade, dshPackageJsonCandidates, ensureActivationRow, patchRowActivates, resolveDshVersion, slugOf, type Config, type PluginDiagnostics }
// 备份包专用 ZIP 限额（2 GiB）：只有本插件自己的备份包走它，外部来源 ZIP 仍守 DEFAULT（utils/zip.ts）
import { BUNDLE_ZIP_LIMITS, type ZipSafetyLimits } from './utils/zip.ts'
import { installHostRequestTrust } from './routes/request-trust.ts'
import { installWebPortWhenReady } from './core/web-port-ready.ts'
import type { RouteEnvInferred } from './routes/context.ts'
export type { RouteEnvInferred }
import { buildRoutes } from './routes/index.ts'
import { configureSyncV2QueueLocks } from './sync/v2/engine/queue-registry.ts'
import type { DshProfileRuntimeRegistry } from './profiles/index.ts'
import { createAgentToolDeps } from './routes/model-tools-deps.ts'
import { Exporter, FileSnapshotStore, Importer } from './core/index.ts'
import { createHostLifecycle, type HostLifecycle, type StartupVerdict } from './core/host-schedulers/lifecycle-hooks.ts'
import { beginExportRead, openExportRun } from './routes/export-gate.ts'
import { auditBootSafety, type BootSafetyReport } from './core/boot-safety.ts'
import { loadPatchDocument } from './utils/patch-yaml.ts'
import { BOOT_STATE_DIR_NAME, LEGACY_BOOT_STATE_DIR_NAME, adoptLegacyBootState, adviceFor, computeBootAlert, readBootState } from './core/crash-report.ts'
import { RunRegistry } from './core/run-registry.ts'
import { registerModelTools } from './core/model-tools.ts'
import { msgOf, type MsgFunc } from './core/messages.ts'
import { readService } from './core/host-service.ts'
import { enrichExportUnits, enrichPreviewSessions, previewActivityTimes, previewAdapterIdentityMigration } from './core/unit-enrichment.ts'
import { DshWorkspaceFacade } from './core/host-workspace-facade.ts'
import { isForbiddenAbsolutePath } from './core/plugin-data-registry.ts'
import { createExitLockReleaser, createHostMutationLock, failureOfOkResult, runTrackedMutation } from './core/env-lock-lifecycle.ts'
import { engineMsg, getEngineLocale, setEngineLanguageSource, setEngineLocale } from './core/engine-locale.ts'
import { type RollbackRewindResult } from './core/rollback-point.ts'
import { setRollbackEnabled } from './core/rollback-gate.ts'
import { agentSessionFactsOf, registerRollbackCommand, type CommandServiceLike, type RollbackCommandHost } from './core/command-rollback.ts'
import { installAnchorFromProfileContext, resolveProfileDir } from './core/plugin-cli.ts'
import { type CredentialsFacade, type DataDirHint, type ExportUnit, type FileSystemFacade, type HostContext, type ImportDecisions, type ImportPlan, type NamedNamespaceInfo, type NamespaceInfo, type PatchFileFacade, type PluginsFacade, type SessionFormatDisposition, type SessionStoreFacade, type SettingsFacade, type SkillDefinitionView, type SkillStoreFacade, type SkillSummaryView, type WorkspaceFacade } from './core/types.ts'
import { mergeIdentityMigrationPreviews, type IdentityMigrationPreview } from './core/selection-model.ts'
import { PLUGIN_NPM_PACKAGE } from './core/update-check.ts'
import { createAdapters } from './adapters/index.ts'
import { DshFileSystemFacade } from './adapters/host/fs-facade.ts'
import { DshSessionStoreFacade } from './adapters/host/session-store-facade.ts'
import { DshPatchFileFacade } from './adapters/host/patch-file-facade.ts'
import { createLocalPluginPackHook } from './core/local-plugin-host.ts'
import { ENCRYPTED_CONTAINER_CODE, createEncryptionProvider, encryptArchive, readContainerKind } from './security/index.ts'
import { annotateSessionsPlanItems } from './core/session-meta.ts'
import { createHardenedZipParser } from './security/zip-security.ts'
import { probeSessionFormats, resolveSessionFormatVersion } from './utils/session-format.ts'
import { atomicWriteFile } from './utils/atomic-write.ts'
import { EnvironmentLockManager, type MutationLockPort } from './utils/env-lock.ts'
import { activeProxySummary } from './utils/proxy.ts'
import type { GitWorkDirFacts } from './sync/git/git-transport.ts'
import { rebuildWorkdirChecked } from './sync/workdir/rebuild-guard.ts'
import { V2GitWorkDir } from './sync/workdir/v2-workdir.ts'
import { DeviceFlowStore, GitHubAuthClient } from './sync/github-auth.ts'
import { SyncEngine } from './sync/sync-engine.ts'
import { SyncSessionStore } from './sync/sync-session.ts'
import type { AutoSyncScheduler } from './sync/autosync-scheduler.ts'
import { readBackupSchedule } from './sync/backup-schedule-config.ts'
import { readRollbackEnabledSync } from './sync/ui-prefs.ts'
import { isValidExportFileName, resolveNonCollidingExportName, writeBackupNote } from './sync/backup-files.ts'
import { DEFAULT_RETENTION_POLICY, selectPruneCandidatesByPolicy } from './sync/retention-policy.ts'
import type { PruneSelector } from './core/backup.ts'
import { selectPruneCandidates } from './core/backup.ts'
import { MigrationStore } from './core/migration-history.ts'
import { channelOf, readFullSyncConfig } from './sync/sync-config.ts'
import {
  resolveSessionFormatDisposition,
  sessionFormatAbortResponse,
  type SessionFormatAbortBody,
} from './routes/session-format.ts'
import type { SyncConfig, SyncTransportType } from './sync/sync-config.ts'
import { createPrepareSync } from './sync/config-issue-reporting.ts'
import { defaultSyncSelection, effectiveSections } from './sync/sync-selection.ts'
import { createConfiguredSecretScanner } from './security/secret-scanner.ts'
import { isFileSection, SECTION_IDS } from './schema/config.ts'; import { buildSyncSectionCatalog } from './schema/section-catalog.ts'
import { stringifyJsonSafe } from './utils/json.ts'
import type { SectionId } from './schema/types.ts'
import { formatDateOnly } from './utils/time.ts'
import { createLogger, parseLogLevel, type Logger } from './utils/logger.ts'
import { sessionActiveDenied, sessionActiveGateApplies } from './routes/recovery.ts'
import { ROUTE_TIMEOUT_MS, credentialRef, decryptErrorText, isControlledPath, mergePersistedWebDavUsername, parseSyncBody, safeCredentialRef, settleThenRemove, syncPasswordRef, tryDecryptCredentials, withImportReadTimeout, withTimeout } from './routes/route-support.ts'
import { profileFallbackWarning, resolveProfileNameWithSource, syncScopeWithSourceFor } from './sync/sync-scope-status.ts'
import { bootSyncScope } from './sync/sync-scope-boot.ts'
export { ROUTE_TIMEOUT_MS, REVIEW_KINDS, SYNC_CREDENTIAL_REF, SYNC_ENCRYPT_PASSWORD_REF_PREFIX, SYNC_DECRYPT_PASSWORD_REF_PREFIX, SYNC_WEBDAV_CREDENTIAL_REF, SyncRouteError, buildAutosyncStatus, buildAutosyncStatusByChannel, buildFileDiffBody, buildRestoreBody, credentialRef, decryptErrorText, executeRestorePlan, extractSyncSections, extractSyncSessions, isAutosyncInterval, isControlledPath, isGitHubAuthMissing, isToolchainChangeItem, makeRestoreExecutor, parseMeForm, planToConfirmItems, safeCredentialRef, sessionHealthNextSteps, syncPasswordRef, tryDecryptCredentials, withTimeout, writeProfileError, writeRequestBodyToFile, writeSyncRouteError } from './routes/route-support.ts'
export type { AutosyncStatusResponse, BuildFileDiffBodyResult, BuildRestoreBodyResult, RestoreExecutor, SyncConfirmItem } from './routes/route-support.ts'

/* ---------------------------------------------------------------- identity */

/** Stable cordis plugin name — must match the cordis.patch.yml row id. */
export const name = 'config-manager'

/** Services required before the engine can mount (present in every profile). */
export const inject = ['settings', 'credentials']

/** Plugin version, kept in sync with package.json ("version"). */
export const PLUGIN_VERSION = '0.20.0'

/** Plugin own package name — excluded from its own exported plugins list. */
const PLUGIN_NAME = 'dsh-config-manager'

/**
 * Star 引导弹窗指向的 GitHub 仓库（用户引导点 Star 的目标）。
 * 与 package.json 的 repository 字段保持一致；界面不可改（硬编码，参照
 * 「一键上传」目标仓库先例）。仅在 GET /star-prompt 响应中返回，供弹窗按钮跳转。
 */
export const STAR_PROMPT_REPO_URL = 'https://github.com/xiajiajun516/dsh-config-manager'

/** 缓存自动清理周期：24 小时（启动即清一次 + 此后每日一次；与 cache-cleaner 保留期独立） */
const CACHE_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000

/**
 * 内置 GitHub OAuth App 的 client_id（「使用 GitHub 登录」device flow 缺省值）。
 * Client ID 是公开标识（GitHub 官方明确非机密）：内置后所有安装者开箱即用，
 * 无需各自注册/配置 OAuth App；token 仍按用户私有（各自授权、各自存 credentials）。
 * 插件配置的 githubClientId 优先于本默认值（换自有 App 时覆盖）。
 */
export const DEFAULT_GITHUB_CLIENT_ID = 'Ov23liq4i7n8UsylGRfb'

/* -------------------------------------------------------------- dsh version */

/** 当前 DSH 应用语言（settings `locale` 命名空间的 preference；缺省 zh）。 */
function resolveAppLanguage(ctx: Context): 'zh' | 'en' {
  try {
    const descriptors = ctx.settings.describe({ redactSecrets: true })
    const locale = descriptors.find((d) => String(d.ns) === 'locale')
    const pref = (locale?.value as { preference?: unknown } | undefined)?.preference
    return pref === 'en' ? 'en' : 'zh'
  } catch {
    return 'zh'
  }
}

/* ------------------------------------------------------- HostContext facades */

/**
 * 把 DSH 的 `skills` 服务（@deepseek-ai/dsh-skill 的 SkillRegistry）适配成引擎的
 * `SkillStoreFacade`（issue #71）。
 *
 * 为什么在这里做适配而不是让 adapter 直接调服务：架构边界测试禁止 core / adapters import
 * `@deepseek-ai/*`（只有 src/index.ts 与 src/client/ 允许），所以适配层只能是宿主入口。
 *
 * 服务缺失（旧外壳）或形状不符 → 返回 undefined（skills 分区退回纯目录扫描，不报错）；
 * 单个方法的异常不在这里吞 —— 由 adapter 决定「这一个技能跳过」还是「整路跳过」。
 */
function resolveSkillStore(ctx: Context): SkillStoreFacade | undefined {
  const service = readService<{
    list?: (options?: unknown) => Promise<unknown>
    get?: (name: string, options?: unknown) => Promise<unknown>
  }>(ctx, 'skills')
  if (service === undefined || typeof service.list !== 'function' || typeof service.get !== 'function') {
    return undefined
  }
  return {
    // 不传 scope：外壳自身的技能 provider 都在 global 层（插件 apply 时注册、无 scope），传 scope 反而会丢掉它们；范围参数只在调用方明确要「某次会话/某个 preset 的视图」时才需要。
    async list(): Promise<SkillSummaryView[]> {
      const raw = await service.list?.({})
      if (!Array.isArray(raw)) return []
      const out: SkillSummaryView[] = []
      for (const item of raw) {
        if (item === null || typeof item !== 'object') continue
        const summary = item as Record<string, unknown>
        if (typeof summary['name'] !== 'string') continue
        out.push(toSkillSummaryView(summary))
      }
      return out
    },
    async get(name: string): Promise<SkillDefinitionView | undefined> {
      const raw = await service.get?.(name, {})
      if (raw === null || typeof raw !== 'object') return undefined
      const definition = raw as Record<string, unknown>
      if (typeof definition['name'] !== 'string' || typeof definition['content'] !== 'string') return undefined
      return { ...toSkillSummaryView(definition), content: definition['content'] }
    },
  }
}

/** Safe settings namespace converter compatible across DSH 0.1.1 and 0.1.2-alpha.x */
const SETTINGS_NAMESPACE_REGEX = /^[a-z][a-z0-9-]*$/
function safeSettingsNamespace(namespace: string): any {
  const fn = (dshSettings as Record<string, unknown>).settingsNamespace
  if (typeof fn === 'function') {
    return (fn as (ns: string) => any)(namespace)
  }
  if (!SETTINGS_NAMESPACE_REGEX.test(namespace)) {
    throw new TypeError(`settings namespace "${namespace}" must match ${String(SETTINGS_NAMESPACE_REGEX)}`)
  }
  return namespace
}



/** Settings facade over the real ctx.settings (describe() is namespace-less). */
class DshSettingsFacade implements SettingsFacade {
  private readonly ctx: Context

  constructor(ctx: Context) {
    this.ctx = ctx
  }

  private provider(): SettingsForms {
    return this.ctx.settings
  }

  /** DSH 描述符 → 核心 NamespaceInfo（describe/describeAll 共用，保证两条路径逐字段同口径） */
  private toNamespaceInfo(descriptor: SettingsDescriptor): NamespaceInfo {
    return {
      value: descriptor.value,
      base: descriptor.base,
      revision: descriptor.revision,
      // Real service reports a single applies value; the core contract is an array.
      applies: descriptor.applies === undefined ? undefined : [descriptor.applies],
      secrets: descriptor.secrets ?? [],
    }
  }

  async describe(namespace: string, opts?: { redactSecrets?: boolean }): Promise<NamespaceInfo> {
    const found = (await this.describeAll(opts)).find((d) => d.ns === namespace)
    if (!found) throw new Error(`namespace not found: ${namespace}`)
    return found.info
  }

  /**
   * 一次读回全部已注册 namespace。
   *
   * 真实服务侧 describe() 是「无参 = 全量」的：每次调用都对全部注册项重跑
   * schema.toJSON + structuredClone + redactSecrets。逐名调用因此是 O(N²)
   * （真机 24 个 namespace ≈1.7 s），调用方改用本方法后只需一次全量（≈70 ms）。
   */
  async describeAll(opts?: { redactSecrets?: boolean }): Promise<NamedNamespaceInfo[]> {
    return this.provider()
      .describe({ redactSecrets: opts?.redactSecrets ?? true })
      .map((descriptor) => ({ ns: String(descriptor.ns), info: this.toNamespaceInfo(descriptor) }))
  }

  async replace(namespace: string, value: unknown, expectedRevision?: number): Promise<void> {
    await this.provider().replace(safeSettingsNamespace(namespace), value as object, expectedRevision)
  }

  async update(namespace: string, patch: unknown, expectedRevision?: number): Promise<void> {
    await this.provider().update(safeSettingsNamespace(namespace), patch as object, expectedRevision)
  }
}

/** Credentials facade over the real ctx.credentials (values never round-trip). */
class DshCredentialsFacade implements CredentialsFacade {
  private readonly ctx: Context

  constructor(ctx: Context) {
    this.ctx = ctx
  }

  async describe(ref: string): Promise<{ configured: boolean; source?: string; writable?: boolean }> {
    const info = await this.ctx.credentials.describe(safeCredentialRef(ref))
    return { configured: info.configured, source: info.source, writable: info.writable }
  }

  async set(ref: string, value: string): Promise<void> {
    await this.ctx.credentials.set(safeCredentialRef(ref), value)
  }

  async unset(ref: string): Promise<void> {
    await this.ctx.credentials.unset(safeCredentialRef(ref))
  }
}

// 既有导入面：index.facade.test.ts 直接从这里取下面四个（实现在 core/host-session-shapes.ts）。
export { normalizeListedSession, sessionPersistenceShapeOf, workspaceAttachFailureChildId, workspaceAttachWarningOf } from './core/host-session-shapes.ts'

/** 会话存储门面已下沉到 ./adapters/host/session-store-facade.ts（体量棘轮）；此处再导出保兼容。 */
export { DshSessionStoreFacade }

/** Patch 文件门面已下沉到 ./adapters/host/patch-file-facade.ts（体量棘轮）；此处再导出保兼容。 */
export { DshPatchFileFacade }

/** File facade over $DSH_HOME, confined to the home root. */
/** `FileSystemFacade` 宿主实现已下沉到 ./adapters/host/fs-facade.ts（体量棘轮）；此处再导出保兼容。 */
export { DshFileSystemFacade }

/** The engine's HostContext over real DSH services. */
export class ConfigManagerHostContext implements HostContext {
  readonly platform: string = process.platform
  readonly arch: string = process.arch
  readonly homeDir: string
  readonly dshVersion: string
  readonly profile: string
  /** profile 目录绝对路径（profiles/<name>；宿主解析，避免拼接布局猜错） */
  readonly profileDir: string
  readonly log: Logger
  readonly msg: MsgFunc
  /** 应用语言（**调用期解析**：resolveAppLanguage 的活源；导出历史报告 locale 用） */
  get language(): 'zh' | 'en' {
    return getEngineLocale()
  }
  readonly settings: SettingsFacade
  readonly credentials: CredentialsFacade
  readonly plugins: PluginsFacade
  readonly workspace: WorkspaceFacade
  readonly patchFile: PatchFileFacade
  readonly fs: FileSystemFacade
  /** 系统 home（第三方插件数据分区 pluginData / pluginAssets 的根；见 HostContext 的说明） */
  readonly osHomeDir: string
  /** 以系统 home 为根的文件门面（同样越界即抛；只有上面两个分区能用） */
  readonly homeFs: FileSystemFacade
  private readonly absoluteFsCache = new Map<string, FileSystemFacade>()

  /** 为 `allowOutsideHome: true` 解析出的绝对目录构造受限文件门面（禁区返回 undefined）。 */
  absoluteFsOf(absRootDir: string): FileSystemFacade | undefined {
    if (typeof absRootDir !== 'string' || absRootDir.trim() === '') return undefined
    if (isForbiddenAbsolutePath(absRootDir, this.osHomeDir)) return undefined
    const root = resolve(absRootDir)
    const key = process.platform === 'win32' ? root.toLowerCase() : root
    let cached = this.absoluteFsCache.get(key)
    if (cached === undefined) {
      cached = new DshFileSystemFacade(root, this.msg)
      this.absoluteFsCache.set(key, cached)
    }
    return cached
  }
  /** 会话存储端口（issue #45 会话归位；对 ctx.sessionPersistence 的薄适配） */
  readonly sessions: SessionStoreFacade
  /**
   * 技能服务端口（issue #71；对 ctx.skills 的薄适配）。
   *
   * 为什么需要：真机上 89 个 SKILL.md 全在 `profiles/<p>/node_modules` 里（技能 provider 由
   * 插件注册），`$DSH_HOME/skills` 根本不存在 —— 只扫目录的分区必然是空的。
   *
   * 可选：宿主没有 skills 服务时（旧外壳）缺省 undefined，skills 分区退回纯目录扫描。
   */
  readonly skills: SkillStoreFacade | undefined
  /**
   * 本机 DSH 支持的**会话日志格式版本**（`SESSION_FORMAT_VERSION`；解析不到 = undefined）。
   *
   * 用于导入/同步的「这条对话目标机读不读得了」体检：DSH 对读不出的格式是**静默跳过**的
   * （不报错、不出现在工作区列表里）。解析不到时**不猜** —— 体检整体跳过，绝谎报兼容。
   */
  readonly sessionFormatVersion: number | undefined
  /** Phase 2 跨进程环境锁端口（宿主注入；测试 mock 不注入 → 无锁环境） */
  mutationLock?: MutationLockPort
  /** Phase 3 SAFE MODE：注入同步谓词（读内存标志，供 withMutationLock isBlocked 用；env-lock 不识 policy） */
  safeModeIsBlocked?: () => boolean
  /** Phase 3 恢复/事务（JournalStore + reconcile + SAFE MODE + runJournaled）。apply() 注入。 */
  phase3Recovery?: import('./core/phase3-host.ts').Phase3Recovery
  /**
   * 本机自请求能力（F-2：官方 session.export 通道的探测与代理）。
   *
   * 只有「让 DSH 自己的 /api/session.export 说一遍它自己的状态」这一种用法 ——
   * 绝不拿它去访问外部网络（插件对外的网络调用有各自的既有通道）。
   */
  fetch?: (input: string, init: RequestInit) => Promise<Response>
  /** 本实例 web 监听端口（webServer 就绪前为 undefined → 探测不发请求、如实降级）。 */
  webPort?: number

  constructor(ctx: Context, homeDir: string, profile: string) {
    this.homeDir = homeDir
    // 「当前 DSH 版本」= 拉起本宿主的那份 runtime（profileContext.installAnchor），
    // 而不是磁盘上可能早已过期的 hoisted 副本（Desktop 实测：0.2.0-rc.2 vs 0.1.5-rc.1）。
    const installAnchor = installAnchorFromProfileContext(readService<unknown>(ctx, 'profileContext'))
    this.dshVersion = resolveDshVersion(homeDir, profile, installAnchor)
    // 会话格式版本与 DSH 版本同源同候选（桌面端的运行时在 app.asar 内）。
    // tried 收集**所有尝试过的路径**：解析失败时写进日志 —— 「解析不到」这句话本身对排查没有价值
    // （issue #74 的直接诉求），真机要的是「都试了哪几处」。
    const sessionFormatTried: string[] = []
    this.sessionFormatVersion = resolveSessionFormatVersion(
      dshPackageJsonCandidates(homeDir, profile, installAnchor), sessionFormatTried)
    this.profile = profile
    this.profileDir = resolveProfileDir(homeDir, profile)
    // 引擎语言运行时（t2）：语言必须在「取文案那一刻」解析，而不是在装配那一刻 ——
    // 原先 this.msg = makeMsg(resolveAppLanguage(ctx)) 只在 apply() 时求值一次，用户切到
    // English 后宿主产出的报告/计划/错误文本永远停在加载时语言。
    // 构造期先按当前语言设定一次（未设定时行为等于 zh），再注册「调用期解析」的活源：
    // 之后每次取文案都跟随用户语言（resolveAppLanguage 走 ctx.settings.describe，
    // 非请求路径由 LANGUAGE_TTL_MS 兜底缓存）。
    setEngineLocale(resolveAppLanguage(ctx))
    setEngineLanguageSource(() => resolveAppLanguage(ctx))
    this.msg = engineMsg
    // 日志级别缺省 warn：启动 dsh web 后控制台只留 warn/error —— 挂载横幅、调度器跳过、
    // 导出/备份完成等常规 info 不再刷屏（用户要求移除启动后的日志噪音）；
    // 排查时 DSH_CONFIG_MANAGER_LOG_LEVEL=info|debug 恢复逐条输出。
    this.log = createLogger({ level: parseLogLevel(process.env.DSH_CONFIG_MANAGER_LOG_LEVEL) })
    if (this.sessionFormatVersion === undefined) {
      // 绝不静默：解析不到就明说体检不可用（用户仍能导出/导入，只是拿不到格式告警），
      // 并把已尝试的路径一并给出。
      const separator = this.msg('host.sessionFormatPathSeparator')
      const triedText = sessionFormatTried.length > 6
        ? this.msg('host.sessionFormatPathsTruncated', { paths: sessionFormatTried.slice(0, 6).join(separator) })
        : sessionFormatTried.join(separator)
      this.log.warn('无法解析本机 DSH 的会话格式版本：导入/同步不做「会话格式是否可读」体检'
        + `（已尝试 ${sessionFormatTried.length} 处：${triedText}）`)
    }
    this.settings = new DshSettingsFacade(ctx)
    this.credentials = new DshCredentialsFacade(ctx)
    this.patchFile = new DshPatchFileFacade(homeDir, profile, this.msg, installAnchor)
    this.plugins = new DshPluginsFacade(homeDir, profile, this.patchFile, undefined, this.msg)
    this.workspace = new DshWorkspaceFacade(ctx, this.msg)
    this.fs = new DshFileSystemFacade(homeDir, this.msg)
    // 系统 home：一部分第三方插件把数据放在 $DSH_HOME 之外（如 ~/.example …），
    // 那两个分区必须换根读写；门面本身与 $DSH_HOME 门面同一实现、同样被限制在它自己的根内。
    this.osHomeDir = homedir()
    this.homeFs = new DshFileSystemFacade(this.osHomeDir, this.msg)
    this.sessions = new DshSessionStoreFacade(ctx, homeDir, this.msg, this.log)
    // F-2：Cordis 的 fetch 服务（DSH 自己在用它转发 /api）。缺省回落进程全局 fetch（Node ≥18 恒有）。
    const fetchService = readService<unknown>(ctx, 'fetch')
    const fetchImpl = typeof fetchService === 'function' ? fetchService : globalThis.fetch
    if (typeof fetchImpl === 'function') {
      this.fetch = (input, init) => fetchImpl(input, init) as Promise<Response>
    }
    this.skills = resolveSkillStore(ctx)
  }
}

/* ---------------------------------------------------------------- routes */


/** WebDAV 单请求超时（ms）：慢速 WebDAV（如坚果云限速）上传大快照/读写索引
 * 需要比 git 通道更宽裕的窗口；错误消息会带上实际 ms，便于用户判断。 */
const WEBDAV_TIMEOUT_MS = 120_000



/** 路由组依赖已下沉至 `./routes/context.ts`（W6 断开 routes ↔ index 环），此处仅再导出保兼容。 */


export { mergePersistedWebDavUsername, parseSyncBody, webdavBaseUrl } from './routes/route-support.ts'
export type { ParseSyncBodyDeps } from './routes/route-support.ts'

/** Build the /api/dsh-config-manager route family. */
function makeRoutes(deps: RoutesDeps<ConfigManagerHostContext, CredentialProvider>): {
  routes: WebRoute[]
  scheduler: AutoSyncScheduler
  makeSyncEngine: (cfg: SyncConfig, engineOpts?: { optInSections?: readonly SectionId[] }) => SyncEngine
  profileRuntime: DshProfileRuntimeRegistry
  /** agent 工具面（D3/D5/D6）：装配见 routes/model-tools-deps.ts，与路由同一批依赖来源。 */
  agentToolDeps: ReturnType<typeof createAgentToolDeps>
} {
  const { host, adapters, exportsDir, tmpDir, snapshotsDir, runs, syncDir, syncRootDir, syncScope, marketDir, dataDir, credentials, githubClientId, githubClientSecret, backupScheduler, history } = deps
  const syncV2LockScope = configureSyncV2QueueLocks(syncDir, host.mutationLock)
  const roots = [exportsDir, tmpDir]
  /**
   * m-retention：快照保留策略提供者（缺省 = 从 sync/backup-schedule.json 实时读取）。
   * 用户改完策略即时生效（每次 prune 都重读）；读取失败 → 缺省策略（引擎侧兜底）。
   */
  const retentionPolicyProvider = deps.retentionPolicy
    ?? (async () => (await readBackupSchedule(syncRootDir)).retention ?? DEFAULT_RETENTION_POLICY)
  /**
   * m-retention：GFS 分层选择器（sync 层实现）+ 旧路径快速路径绑定。
   * 为什么由宿主注入：架构边界禁止 core → sync 反向依赖；core 只声明 PruneSelector 契约。
   * 绑定 selectPruneCandidates 作为缺省策略快速路径 → 与改造前**逐字等价**。
   */
  const retentionPruneSelector: PruneSelector = (metas, policy) =>
    selectPruneCandidatesByPolicy(metas, policy, selectPruneCandidates)

  /**
   * 会话格式处置（T1）：解析与阻断判定统一走 src/routes/session-format.ts（与 /execute、
   * 同步 preview/apply 共用同一条口径）。此处只做本地绑定，避免每个 handler 重复写路径。
   */
  const resolveDisposition = (raw: unknown): Promise<SessionFormatDisposition> =>
    resolveSessionFormatDisposition(syncDir, raw)
  const dispositionAbort = (plan: ImportPlan, disposition: SessionFormatDisposition): SessionFormatAbortBody | null =>
    sessionFormatAbortResponse(plan, disposition, msg)

  const msg = host.msg
  const { tryAppendHistory, snapshotEntrySections, tryAppendSnapshotPrune } = createRouteAuditHelpers({
    host, history, syncDir,
  })
  const bundleResolvable = async (name: string): Promise<boolean> => {
    const probe = (root: string): boolean => {
      try { return existsSync(join(root, 'node_modules', ...name.split('/'), 'package.json')) } catch { return false }
    }
    for (const root of [join(host.homeDir, 'profiles', host.profile ?? 'web'), host.homeDir, dataDir, process.cwd()]) {
      if (probe(root)) return true
    }
    return false
  }
  const bootSafetyAudit = async (): Promise<BootSafetyReport> => auditBootSafety({
    profile: host.profile ?? 'web',
    readText: async (relPath) => { try { return Buffer.from(await host.fs.readFile(relPath)).toString('utf8') } catch { return null } },
    writeText: async (relPath, text) => { await host.fs.writeFile(relPath, Buffer.from(text, 'utf8')) },
    resolveBundle: bundleResolvable,
    parseYaml: (text) => loadPatchDocument(text),
    msg,
  })

  /** m-github-oauth：宿主侧设备码登记表 + auth 客户端（进程生命周期；device_code 只存内存） */
  const githubFlows = new DeviceFlowStore()
  const githubAuth = new GitHubAuthClient()

  /** 导入 run 的「当前计划项」中止控制器（/execute 登记，/execute/skip 定位 abort）。 */
  const runAbortControllers = new Map<string, AbortController>()

  /** 运行中心：run 级终止通道（/runs/cancel → 安全点暂停 → /runs/cancel/decision）。 */
  const runCancels = new Map<string, { signal: AbortController; settle: (d: 'rollback' | 'keep') => void; decided: boolean }>()
  /** 等用户选择的超时（缺省 5 分钟）：超时按安全侧默认回滚，绝不让 run 永久卡在安全点。 */
  const CANCEL_DECISION_TIMEOUT_MS = 5 * 60 * 1000

  /** 已知 adapter id 集合（push 请求体 sections 校验用）。 */
  const knownSyncSectionIds = new Set(adapters.map((a) => a.id))
  /** 可同步分区目录（status 回填 UI「同步分区」勾选列表）。
   *  只含 portable + 显式可选项（OPT_IN_SYNC_SECTIONS，当前 mcp / workspaces / sessions）——
   *  后者是 deviceSpecific，UI 必须显示设备相关徽章，且只有用户主动勾选才进同步通道。 */
  const syncSectionCatalog = buildSyncSectionCatalog(adapters)

  // limits 由调用方决定：备份包传 BUNDLE_ZIP_LIMITS（2 GiB），市场包 / 外部来源 dry-run 不传 ⇒ DEFAULT
  const makeImporter = (limits?: ZipSafetyLimits): Importer => new Importer({
    ctx: host, limits,
    adapters,
    // 会话格式体检：宿主探针只解**首帧**，成本与分区大小无关（core 只消费数字，不碰存储格式）。
    sessionFormatProbe: (files) => probeSessionFormats(files),
    snapshotStore: new FileSnapshotStore({
      dir: snapshotsDir,
      // Phase 4 F3：active/quarantine 未收敛 journal 引用的 snapshot 绝不自动 prune
      referencedSnapshotIds: () => host.phase3Recovery?.store.listReferencedSnapshotIds() ?? Promise.resolve(new Set<string>()),
      // Phase 6：自动保留清理 → snapshot-prune 迁移历史（best-effort）
      onPrune: (removedIds) => { void tryAppendSnapshotPrune(removedIds) },
      // m-retention：可配置 GFS 保留策略（缺省「最近 10 个」，用户在 UI 可改分层）
      retentionPolicy: () => retentionPolicyProvider(),
      // m-retention：分层选择器由宿主注入（core 不反向依赖 sync）
      pruneSelector: retentionPruneSelector,
      // 保留清理被放弃/失败的唯一可见线索（core 不持 logger，由宿主接 host.log）
      onWarn: (message) => { host.log.warn(message) },
    }),
    parseZipOverride: createHardenedZipParser(),
    dependencyChecker: dependencyAvailable,
    msg,
  })

  /**
   * m-profiles：档案管理器（DSH 自带 profile：$DSH_HOME/profiles/<name>）。
   * currentProfile 惰性读取（config.profile / --profile / 缺省 web），列表里据此标注「当前运行」。
   * 只做目录级读写（列表/详情/新建/重命名/物理删）；进程操作全在下面的启动器里。
   */
  const withMutationGate = createWithMutationGate({ runs, host, syncV2LockScope })

  const prepareSync = createPrepareSync({
    syncDir,
    parseBody: (body) => parseSyncBody(body, { credentials, scope: syncScope }),
    mergeWebDavUsername: mergePersistedWebDavUsername,
    log: (line) => host.log.warn(line),
  })

  const {
    selectionCache,
    resolveSyncPassword,
    syncPasswordConfigured,
    syncCredentialsByChannelView,
    selectionView,
    selectionViewByChannel,
    selectionOptInSections,
  } = createSyncSelectionCache(syncDir, credentials, syncScope)

  /** 构造 SyncEngine：按 transport 分支构造对应传输（git → GitTransport；webdav → WebDavTransport）。
   *  同步范围（sections）来自持久化分区选择：advanced 模式 → 只处理勾选分区，
   *  自动同步（merge/apply/push 全链路）与手动 push 共用此配置。
   *  opts.optInSections：本次显式放行的可选分区集合 —— 用户驱动的手动 push/pull 传
   *  「选择里勾的全部可选分区」，自动同步只传 'auto' 档（sessions 绝不悄悄下行/上行）。 */
  /**
   * git 通道的工作副本根（`<dataDir>/sync/work`）——**唯一**决定路径的地方：
   * 同步引擎与「工作副本自检/重建」（issue #79）必须指向同一个目录，否则用户重建了 A 而同步在跑 B。
   */
  const v2GitWorkDir = join(syncDir, 'v2', 'work')
  const getGitToken = async (): Promise<string> => (await credentials.resolve(credentialRef(syncScope.tokenRef)))?.value ?? ''
  const makeV2GitWorkDir = (repoUrl: string, subdir?: string, branch?: string): V2GitWorkDir => new V2GitWorkDir({
    repoUrl, ...(subdir === undefined ? {} : { subdir }), ...(branch === undefined ? {} : { branch }), workDir: v2GitWorkDir, credentials: { getToken: getGitToken }, msg,
  })

  const makeSyncEngine = (cfg: SyncConfig, engineOpts: { optInSections?: readonly SectionId[] } = {}): SyncEngine => {
    const transport = createHostSyncTransport({
      cfg,
      syncDir,
      credentials,
      syncScope,
      webdavTimeoutMs: WEBDAV_TIMEOUT_MS,
      msg,
    })
    const channel: SyncTransportType = channelOf(cfg)
    const selection = selectionCache[channel] ?? defaultSyncSelection()
    const sections = effectiveSections(selection)
    return new SyncEngine({
      ctx: host,
      transport,
      stateDir: syncDir,
      adapters,
      importer: makeImporter(BUNDLE_ZIP_LIMITS),
      localSnapshotsDir: join(syncDir, 'snapshots'),
      zipDir: tmpDir,
      msg,
      ...(sections === undefined ? {} : { sections }),
      // M1（G-09 接线）/ #165：同步引擎必须拿到**强化**扫描器 —— 不传就是 `defaultSecretScanner()`，
      // 它没有 `scanText`，文件类分区会被整文件排除（或更早：静默不扫描 ⇒ 明文 token 推上远端）。
      // 与 HTTP 导出路由 / config_backup / 定时备份共用同一个实例（见 secretScanner 构造处）。
      ...(deps.scanner === undefined ? {} : { scanner: deps.scanner }),
      // issue #132/#152：两个插件环境开关（授权删 / 恢复时装，方向相反、缺省各自归一）；self 守卫防同步把自己删掉
      deletePlugins: selection.deletePlugins, installPlugins: selection.installPlugins, selfPluginName: PLUGIN_NPM_PACKAGE, ...(selection.pluginDataInclude === undefined ? {} : { pluginDataInclude: selection.pluginDataInclude }), ...(selection.pluginAssetsInclude === undefined ? {} : { pluginAssetsInclude: selection.pluginAssetsInclude }), ...(selection.customDataInclude === undefined ? {} : { customDataInclude: selection.customDataInclude }),
      ...(engineOpts.optInSections?.length ? { optInSections: engineOpts.optInSections } : {}),
      // m-retention：远端裁剪与本地备份共用 GFS 策略（缺省最近 10 个，每次 prune 重读 ⇒ 改完即时生效）。
      retentionPolicy: () => retentionPolicyProvider(),
    })
  }

  const syncSessions = new SyncSessionStore()
  const {
    profiles,
    profileRuntime,
    profileLauncher,
    v2RemoteCommitTree,
    syncV2Run,
    scheduler,
  } = createHostAutosyncWiring({
    dataDir,
    syncDir,
    syncRootDir,
    host,
    adapters,
    credentials,
    runs,
    history,
    msg,
    runtimePort: deps.runtimePort,
    syncV2LockScope,
    selectionCache,
    selectionOptInSections,
    makeSyncEngine,
  })
  // P1-B：调度器不再在 makeRoutes 内同步 start —— 由 apply() 在「启动 recovery 分类完成后、仅 NORMAL」时启动。

  const {
    marketCacheIndex,
    marketCacheItemDir,
    marketWorkDir,
    marketBootAutoRefreshed,
    makeMarketReader,
    marketStarCache,
    readCachedIndexObj,
    buildMarketSummary,
    itemCached,
    writeItemCache,
    pruneStagedMarketZips,
  } = createHostMarketHelpers(marketDir, tmpDir, msg)

  const { meTokenProvider, meGitHubRest, meService } = createHostMeService(credentials, syncScope)

  const { recoveryOrchestrator, makeRecoveryExecutors } = createHostRecoveryWiring({
    dataDir,
    snapshotsDir,
    runs,
    host,
    adapters,
    msg,
  })

  const syncWorkDir = {
    inspect: async (repoUrl: string, opts: { detail?: boolean; subdir?: string } = {}): Promise<{ facts: GitWorkDirFacts } | { error: string }> => {
      try {
        return { facts: await makeV2GitWorkDir(repoUrl, opts.subdir, (await readFullSyncConfig(syncDir).catch(() => null))?.git?.branch).inspectWorkDir({ detail: opts.detail !== false }) }
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) }
      }
    },
    rebuild: (repoUrl: string, mode: 'relink' | 'adopt' | 'reclone', subdir?: string): Promise<GitWorkDirFacts> => readFullSyncConfig(syncDir).catch(() => null).then((full) => rebuildWorkdirChecked(makeV2GitWorkDir(repoUrl, subdir, full?.git?.branch), mode, msg)),
  }

  function makeRouteEnv() {
    return buildRouteEnv({
      adapters, backupScheduler, buildMarketSummary, credentials, dataDir, exportsDir, githubAuth, githubClientId, githubClientSecret,
      githubFlows, history, host, itemCached, knownSyncSectionIds, makeImporter, makeMarketReader, makeRecoveryExecutors, makeSyncEngine,
      marketBootAutoRefreshed, marketCacheIndex, marketDir, marketCacheItemDir, marketStarCache, marketWorkDir, meGitHubRest, meService,
      meTokenProvider, msg, prepareSync, pluginVersion: PLUGIN_VERSION, profileLauncher, profileRuntime, profiles, pruneStagedMarketZips,
      readCachedIndexObj, recoveryOrchestrator, resolveSyncPassword, bootSafetyAudit, cancelDecisionTimeoutMs: CANCEL_DECISION_TIMEOUT_MS,
      roots, runAbortControllers, runCancels, runs, scheduler, selectionCache, selectionOptInSections, selectionView, selectionViewByChannel,
      snapshotEntrySections, snapshotsDir, starPromptRepoUrl: STAR_PROMPT_REPO_URL, syncCredentialsByChannelView, syncDir, syncRootDir,
      syncScope, syncV2LockScope, v2RemoteCommitTree, syncV2Run, syncWorkDir, syncPasswordConfigured, syncSectionCatalog, syncSessions,
      tmpDir, tryAppendHistory, withMutationGate, writeItemCache,
    })
  }

  /**
   * 路由表：本文件只保留被源码级守卫按**文件窗口**钉住的 7 条（host-entry 审计 F-04 记录的
   * tests/host/**、src/core/model-tools.test.ts、src/core/phase1-wiring.test.ts 的窗口断言）。
   * 其余 93 条已按域拆到 src/routes/*.ts，由 buildRoutes 组装。
   * 注册顺序不影响匹配：命名路由必须互不相同（webServer 契约）。
   */
  const routeEnv: RouteEnvInferred = makeRouteEnv()
  const routesList: WebRoute[] = [
    // ------------------------------------------------------------- status
    endpoint({ path: API.status, methods: ['GET'] }, async (req, res) => {
        // issue #28 诊断位：把「插件实际读的是哪个目录 / 哪个 profile / 看到几个插件」暴露出来。
        // 插件清单来自 <homeDir>/profiles/<profile>/package.json 的 dependencies，三处任一
        // 与实际情况不符（Desktop 用了别的 profile / 别的 DSH_HOME，或插件只写在 dsh.profile.bundles
        // 而不在 dependencies），就会出现「明明装了插件、备份里却识别不到」——用户此前无从自查。
        const pluginDiag = await readPluginDiagnostics(host)
        writeJson(res, 200, {
          ready: true,
          pluginVersion: PLUGIN_VERSION,
          dshVersion: host.dshVersion,
          platform: host.platform,
          arch: host.arch,
          ...pluginDiag,
        })
    }),
    // ------------------------------------------------------------- export
    endpoint({ path: API.export, methods: ['POST'] }, async (req, res) => {
        const body = await requireJsonObject(req)
        const includeSecrets = body['includeSecrets'] === true
        const only = Array.isArray(body['only'])
          ? body['only'].filter((x): x is SectionId => typeof x === 'string' && (SECTION_IDS as readonly string[]).includes(x))
          : undefined
        // Phase 1 条目级选择：{ '<section>': ['<unitId>', ...] }。
        // 只接受已知分区 + 非空字符串；**过滤后为空的白名单一律忽略**（回落该分区全量）——
        // 脏 body 绝不能静默缩小导出范围（宁可多导，不可静默少导）。
        const includeItems: Partial<Record<SectionId, string[]>> = {}
        const rawItems = body['includeItems']
        if (rawItems !== null && typeof rawItems === 'object' && !Array.isArray(rawItems)) {
          for (const [key, value] of Object.entries(rawItems as Record<string, unknown>)) {
            if (!(SECTION_IDS as readonly string[]).includes(key)) continue
            if (!Array.isArray(value)) continue
            const ids = value.filter((x): x is string => typeof x === 'string' && x !== '')
            if (ids.length > 0) includeItems[key as SectionId] = ids
          }
        }
        // issue #39 Feature 1：会话按数量筛选（0=不带 / 负数=全带 / 正数=最新 N 个）。
        // 只接受对象形状；limit 非数字（含缺省）→ 显式选中 sessions 但不限数量。
        // 形状非法（数组 / 标量）一律忽略 = 现有行为（不显式选中会话）。
        const sessionsBody = body['sessions']
        const sessions = sessionsBody !== null && typeof sessionsBody === 'object' && !Array.isArray(sessionsBody)
          ? (typeof (sessionsBody as Record<string, unknown>)['limit'] === 'number'
              ? { limit: (sessionsBody as Record<string, number>)['limit'] as number }
              : {})
          : undefined
        // P0-④：自定义导出文件名（可选；缺省自动命名）。安全：合法 zip 文件名才接受
        // （isValidExportFileName 拒绝路径分隔符/非法字符）；输出恒在 exportsDir 内。
        // 兼容两种 key：outPath（ExportFlow 透传，语义=文件名）与 fileName（显式自定义名）。
        const fileNameRaw = typeof body['outPath'] === 'string' && body['outPath'] !== ''
          ? body['outPath']
          : body['fileName']
        const customFileName = isValidExportFileName(fileNameRaw) ? fileNameRaw : null
        // P0-④：导出备注（可选；写入 exports/.backup-notes.json，随 self 分区迁移）
        const note = typeof body['note'] === 'string' && body['note'].trim() !== ''
          ? body['note'].trim().slice(0, 200)
          : null
        // Encryption password is in-memory only (never persisted / logged).
        // 加密是独立选项：只要提供了密码就注入 EncryptionProvider
        // （includeSecrets=false 时备份仍标记加密，但 secrets.enc 内容为空）。
        const password = typeof body['password'] === 'string' && body['password'] !== '' ? body['password'] : undefined
        // 同名去重（用户决策 2026-08-25）：自定义文件名若已存在，自动追加数字
        // （foo.zip → foo-1.zip → foo-2.zip）而非覆盖已有备份；自动命名自带随机
        // 后缀几乎不会撞名，同样走此逻辑（撞名时也递进而非覆盖）。
        // 读目录在 run 注册前做：exportsDir 缺失时 readdir 返回 []（自动命名原样）。
        let existingExportNames: string[] = []
        try {
          const entries = await fs.readdir(exportsDir, { withFileTypes: true })
          existingExportNames = entries.filter((e) => e.isFile() && e.name.endsWith('.zip')).map((e) => e.name)
        } catch {
          existingExportNames = [] // 目录尚不存在：自动命名，无需去重
        }
        const desiredName = customFileName !== null
          ? customFileName
          : `dsh-config-${formatDateOnly(new Date())}-${randomBytes(3).toString('hex')}.zip`
        const finalFileName = resolveNonCollidingExportName(desiredName, existingExportNames)
        const outPath = join(exportsDir, finalFileName)
        const gate = await openExportRun(res, msg, runs, host)
        if (gate === null) return
        const runId = gate.runId
        // 临时明文 ZIP 的路径必须在 try **之外**声明：失败分支也要能清理（见 finally）。
        const plainZipPath = join(tmpDir, `export-plain-${randomBytes(4).toString('hex')}.zip`)
        // 超时只是「不再等」，导出仍在后台跑；清理必须等它落地（见 finally 的 settleThenRemove）。
        let exportDone: Promise<unknown> = Promise.resolve()
        try {
          // 先由 Exporter 产出标准明文 ZIP（含 manifest/checksums；若 includeSecrets 需要
          // 加密提供者来生成 secrets.enc —— 整体容器的外层加密再保护整个文件）。core 不感知外层容器。
          const exporter = new Exporter({
            ctx: host,
            adapters,
            // includeSecrets=true 必须注入 EncryptionProvider（core 不变量：绝不明文写凭据）。
            // includeSecrets=false 时也注入，使 exporter 生成空的 secrets.enc、manifest.security.encrypted=true，
            // 与外层容器语义一致（备份打开需密码但不含凭据值）。
            encryption: password !== undefined ? createEncryptionProvider(password) : null,
            exporterVersion: PLUGIN_VERSION,
            // F1 文件级 vault：敏感文件（.credentials.yaml 等）镜像目录（<dataDir>/vault），
            // includeSecrets=false 导出时由 Exporter 自动刷新镜像（凭据明文只存本机）。
            vaultDataDir: deps.dataDir,
            // F2 强化扫描器（含部署者 personalPatterns 个人规则）
            scanner: deps.scanner,
            // m1 埋点：每导出一个分区实时更新 run 状态（/progress 轮询可见）
            onSection: (info) => {
              runs.update(runId, {
                section: info.section,
                sectionTotal: info.total,
                item: info.index,
                itemTotal: info.total,
                detail: info.section,
              })
            },
          })
          const exportPromise = exporter.export({
            includeSecrets, compressSessions: true,
            only,
            // 条目级选择：键存在才下发（空对象 = 未启用，与改造前完全一致）
            ...(Object.keys(includeItems).length > 0 ? { includeItems } : {}),
            // issue #39 Feature 1：会话按数量筛选（键存在才下发 = 现有行为不变）
            ...(sessions !== undefined ? { sessions } : {}),
            outPath: plainZipPath,
          })
          exportDone = exportPromise
          const result = await withTimeout(exportPromise, ROUTE_TIMEOUT_MS, msg('host.exportTimeout', { minutes: Math.round(ROUTE_TIMEOUT_MS / 60_000) }))
          // 若设置了密码 → 用外层容器加密整个明文 ZIP（AES-256-GCM，DCA1 容器）
          if (password !== undefined) {
            const plainZip = await fs.readFile(plainZipPath)
            const { blob } = await encryptArchive(plainZip, password)
            // 原子落盘：直接 writeFile 中途失败会留下一个**名字正常**的半截 .zip（会出现在产物库里）。
            // 临时明文 ZIP 的清理统一由 finally 负责（成功 / 失败都清）。
            await atomicWriteFile(outPath, blob)
          } else {
            await fs.rename(plainZipPath, outPath)
          }
          // 结束写结果：完成结果落账（供 /progress 查询与刷新恢复后下载）。
          // 注意必须回报实际落盘的 outPath 而非 result.zipPath（后者是 plainZipPath：
          // 加密分支已删除、无加密分支已 rename 成 outPath，此时已不存在，下载会 404）。
          runs.finish(runId, { zipPath: outPath, manifest: result.manifest, report: result.report })
          // P0-④：导出备注写入 exports/.backup-notes.json（尽力而为：失败不影响导出结果）
          if (note !== null) {
            try {
              await writeBackupNote(exportsDir, basename(outPath), note)
            } catch (err) {
              host.log.warn('导出备注写入失败', { error: err instanceof Error ? err.message : String(err) })
            }
          }
          writeJson(res, 200, { zipPath: outPath, manifest: result.manifest, report: result.report, runId })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          runs.fail(runId, message)
          host.log.error('导出失败', { error: message })
          writeJson(res, 500, { error: message, runId })
        } finally {
          // 明文临时 ZIP 必须在这里清：失败分支（加密失败 / 磁盘满 / 超时）此前**不清理**，
          // 含全部非敏感配置的明文会留在 <dataDir>/tmp 直到 24h 缓存清理 —— 与「磁盘不残留明文备份」
          // 的承诺不符。超时下后台导出还会写这份文件，所以要先等它落地再删（详见 settleThenRemove）。
          await settleThenRemove(exportDone, plainZipPath)
          await gate.release(exportDone, plainZipPath)
        }
    }),
    // ---------------------------------------------------- export-preview
    // P2-⑫：导出前只读预览（不落盘 ZIP）：对选中分区逐个 adapter.export 收集 counts
    // （与真实导出一致的 secret 剥离，不导出任何值），估算 JSON 载荷大小，返回可展示摘要。
    // 零写入；loopback fence 必备。
    endpoint({ path: API.exportPreview, methods: ['POST'] }, async (req, res) => {
        const body = await requireJsonObject(req)
        const only = Array.isArray(body?.['only'])
          ? body['only'].filter((x): x is SectionId => typeof x === 'string' && (SECTION_IDS as readonly string[]).includes(x))
          : undefined
        const persistedSelections = Array.isArray(body?.['persistedSelections'])
          ? body['persistedSelections'].filter((x): x is string => typeof x === 'string' && x !== '')
          : undefined
        const releasePreview = beginExportRead(res, msg)
        if (releasePreview === null) return
        try {
          const selected = adapters
            .filter((a) => (only === undefined ? a.defaultIncluded : only.includes(a.id)))
            .map((a) => a.id)
          const preview: {
            section: SectionId; count: number; sizeBytes: number; items: ExportUnit[]; hints?: DataDirHint[]
          }[] = []
          const migrationPreviews: IdentityMigrationPreview[] = []
          let totalSize = 0
          let sectionsFailed = 0
          // 失败分区的**精确 id 列表**（t7）：sectionsFailed 只是计数，客户端无法据此标注是哪几个
          // 分区读取失败（只能靠「请求了但没回来」推断）。两个字段同时保留：计数是既有契约（旧客户端
          // 仍按它渲染「N 个分区导出失败已跳过」），id 列表是新增的精确信息。
          const failedSections: SectionId[] = []
          /** sessions 的单元级活跃时间（会话日志 mtime）—— 选择器「历史对话按最新到最旧」的排序兜底 */
          let sessionActivityTimes: Map<string, number> | undefined
          for (const adapter of adapters) {
            if (!selected.includes(adapter.id)) continue
            try {
              // includeSecrets=false：与真实导出同口径（值剥离），只统计不落盘。
              // 分区实现了 preview() 时走它：选择器只要「单元 / 条目数 / 体积」，不需要文件内容
              // —— 实测本机会话树 941 个文件 / 528 MB，走 export() 要 2.27 s、+306 MiB 常驻。
              const summary = adapter.preview !== undefined
                ? await adapter.preview(host, { includeSecrets: false })
                : undefined
              const section = summary?.section ?? await adapter.export(host, { includeSecrets: false })
              // 文件类分区：大小按文件字节合计；JSON 分区：stringify 估算
              let size = summary?.sizeBytes ?? 0
              if (summary === undefined) {
                if (isFileSection(adapter.id)) {
                  const files = (section.data as { files?: { data: Uint8Array }[] }).files ?? []
                  size = files.reduce((acc, f) => acc + f.data.length, 0)
                } else {
                  size = Buffer.byteLength(stringifyJsonSafe(section.data), 'utf8')
                }
              }
              const count = section.counts ? Object.values(section.counts).reduce((a, b) => a + b, 0) : 0
              // Phase 1：可单独勾选的单元。listUnits 是**零 I/O** 纯函数（输入即本次 export 的产物），
              // 因此枚举明细不额外读盘；未实现 listUnits 的分区 items = [] = 不可细分（整体开关）。
              // preview() 的 items 与 listUnits 同口径，但体积来自 stat（不读内容）。
              let items: ExportUnit[] = summary?.items ?? []
              if (summary === undefined) {
                try {
                  items = adapter.listUnits?.(section) ?? []
                } catch {
                  // 单元枚举失败不拖垮预览：退化为「不可细分」，用户仍可整分区导出
                  items = []
                }
              }
              // 预览富化（G5）：附件挂在「用它的那条会话」下面（失败退回扁平，见 core/unit-enrichment.ts）
              items = await enrichExportUnits(host, adapter, items)
              // sessions：单元级活跃时间（日志 mtime），元数据缓存没覆盖的会话靠它排序
              if (adapter.id === 'sessions' && items.length > 0) sessionActivityTimes = await previewActivityTimes(host, adapter, section, summary?.statTimes)
              preview.push({ section: adapter.id, count, sizeBytes: size, items, hints: section.hints })
              totalSize += size
              const one = previewAdapterIdentityMigration(adapter, section, persistedSelections)
              if (one !== undefined) migrationPreviews.push(one)
            } catch {
              sectionsFailed += 1
              failedSections.push(adapter.id)
              // 单项失败不拖垮预览（与真实导出同语义：分区级失败跳过）
            }
          }
          // sessions 分区：补「界面标题 + 按工作区分组」，并按「工作区 → 最近活跃在前」排序（见 core/unit-enrichment.ts）。
          await enrichPreviewSessions(host, preview, sessionActivityTimes, (err) => {
            host.log.warn(msgOf(host)('host.parentRelationsUnavailable', { reason: errorMessage(err) }), {
              code: 'parent-relations-unavailable',
              source: 'exportPreview',
            })
          })
          const identityMigration = mergeIdentityMigrationPreviews(migrationPreviews)
          writeJson(res, 200, {
            ok: true,
            sections: preview,
            totalSections: preview.length,
            totalSizeBytes: totalSize,
            sectionsFailed,
            // 新增可选字段（向后兼容：旧客户端忽略未知字段；旧宿主不回该字段时客户端回退到推断）
            failedSections,
            ...(identityMigration !== undefined ? { identityMigration } : {}),
          })
        } catch (error) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        } finally {
          releasePreview()
        }
    }),
    // ------------------------------------------------------------- analyze
    endpoint({ path: API.analyze, methods: ['POST'] }, async (req, res) => {
        const body = await readJsonBody(req)
        const zipPath = typeof body?.['zipPath'] === 'string' ? body['zipPath'] : ''
        if (zipPath === '' || !isControlledPath(zipPath, roots)) {
          writeJson(res, 400, { error: 'zipPath is required and must reference a staged backup' })
          return
        }
        if ((await readContainerKind(zipPath)) === 'encrypted') {
          writeJson(res, 400, { error: msg('import.encryptedContainerNeedsUnlock'), code: ENCRYPTED_CONTAINER_CODE })
          return
        }
        const analyzePassword = typeof body?.['decryptPassword'] === 'string' && body['decryptPassword'] !== ''
          ? body['decryptPassword']
          : undefined
        try {
          let decryptedCredentials: Map<string, string> | undefined
          try {
            decryptedCredentials = await tryDecryptCredentials(zipPath, analyzePassword)
          } catch (error) {
            writeJson(res, 400, { error: decryptErrorText(error, msg) })
            return
          }
          writeJson(res, 200, await withImportReadTimeout(makeImporter(BUNDLE_ZIP_LIMITS).analyzeImport(zipPath, { decryptedCredentials }), msg))
        } catch (error) {
          writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
        }
    }),
    // ---------------------------------------------------------------- plan
    endpoint({ path: API.plan, methods: ['POST'] }, async (req, res) => {
        const body = await readJsonBody(req)
        const zipPath = typeof body?.['zipPath'] === 'string' ? body['zipPath'] : ''
        if (zipPath === '' || !isControlledPath(zipPath, roots)) {
          writeJson(res, 400, { error: 'zipPath is required and must reference a staged backup' })
          return
        }
        const decisions = body?.['decisions'] as ImportDecisions | undefined
        if (decisions === undefined || typeof decisions !== 'object') {
          writeJson(res, 400, { error: 'decisions is required' })
          return
        }
        if ((await readContainerKind(zipPath)) === 'encrypted') {
          writeJson(res, 400, { error: msg('import.encryptedContainerNeedsUnlock'), code: ENCRYPTED_CONTAINER_CODE })
          return
        }
        const planPassword = typeof body?.['decryptPassword'] === 'string' && body['decryptPassword'] !== ''
          ? body['decryptPassword']
          : undefined
        try {
          let decryptedCredentials: Map<string, string> | undefined
          try {
            decryptedCredentials = await tryDecryptCredentials(zipPath, planPassword)
          } catch (error) {
            writeJson(res, 400, { error: decryptErrorText(error, msg) })
            return
          }
          const plan = await withImportReadTimeout(makeImporter(BUNDLE_ZIP_LIMITS).createImportPlan(zipPath, decisions, { decryptedCredentials }), msg)
          const disposition = await resolveDisposition(body?.['sessionFormatDisposition'])
          const blocked = dispositionAbort(plan, disposition)
          if (blocked !== null) {
            writeJson(res, 409, blocked)
            return
          }
          plan.items = await annotateSessionsPlanItems(plan.items, host)
          writeJson(res, 200, plan)
        } catch (error) {
          writeJson(res, 400, { error: error instanceof Error ? error.message : String(error) })
        }
    }),
    // 崩溃归因（P0-5）：只读。上次启动是否异常 + 归因 + 建议动作。
    // 「最后正常快照 + 一键回退」随灾备快照库一起下线（定位收敛为迁移/同步/市场）：
    // 崩溃后的处置入口 = 事故恢复页的救援模式 + 备份页从最近备份恢复，不自建第二条恢复通道。
    endpoint({ path: API.crash, methods: ['GET'] }, async (req, res) => {
        try {
          const bootStateDir = join(dataDir, BOOT_STATE_DIR_NAME)
          await adoptLegacyBootState(join(dataDir, LEGACY_BOOT_STATE_DIR_NAME), bootStateDir)
          const prev = await readBootState(bootStateDir)
          const alert = computeBootAlert(prev, null)
          writeJson(res, 200, {
            crashed: alert.crashed,
            crashReason: alert.crashReason,
            lastGoodAt: alert.lastGoodAt,
            advice: adviceFor(alert.crashReason, alert.crashed),
          })
        } catch (error) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
    }),

    // 启动救援模式（P0-3）：on = 备份三处原件后，把 profile patch 改写成只挂载本插件的最小内容、
    // 置空 home patch，并把 dsh.profile.bundles 收窄为 DSH 核心（@deepseek-ai/*）与本插件自身
    // —— 其余用户插件本次启动不挂载（这才是「禁用其它插件」，只中和 patch 层救不了
    // 「插件代码自己把 DSH 搞挂」）；off = 从备份完整还原。两侧都只动
    // cordis.patch.yml / package.json / state.json，可完全回退。
    endpoint({ path: API.rescue, methods: ['GET', 'POST'] }, async (req, res) => {
      await handleRescueModeRoute(req, res, host, PLUGIN_NAME)
    }),
    ...buildRoutes(routeEnv),
  ]
  return {
    routes: routesList,
    scheduler,
    makeSyncEngine,
    profileRuntime: routeEnv.profileRuntime,
    agentToolDeps: createAgentToolDeps({
      host, adapters, exportsDir, snapshotsDir, syncDir, makeSyncEngine,
      resolveSyncPassword, syncPasswordRef, selectionOptInSections, makeImporter, roots, runs,
      ...(deps.scanner === undefined ? {} : { scanner: deps.scanner }),
      exporterVersion: PLUGIN_VERSION,
    }),
  }
}

/* ------------------------------------------------------------------ apply */

/**
 * Mount the config-manager engine: host context, adapters, and the
 * /api/dsh-config-manager routes (when a webServer is present).
 * @param ctx - host plugin context carrying settings/credentials/webServer.
 * @param config - resolved plugin config.
 */
export function apply(ctx: Context, config?: Config): void {
  if (config?.enabled === false) return

  const homeDir = resolveDshHome()
  const dataDir = config?.dataDir !== undefined && config.dataDir !== ''
    ? resolve(config.dataDir)
    : dshHomePath('dsh-config-manager')
  const profileResolution = resolveProfileNameWithSource(config, ctx)
  const syncScope = syncScopeWithSourceFor(dataDir, profileResolution)
  const syncDir = syncScope.dir
  const syncRootDir = syncScope.rootDir
  setRollbackEnabled(readRollbackEnabledSync(syncDir))
  const { exportsDir, tmpDir, snapshotsDir, marketDir, historyDir, bootState } = initHostBootDirs({
    dataDir,
    syncDir,
    homeDir,
    timeoutEnv: process.env['DCM_STARTUP_CLASSIFY_TIMEOUT_MS'],
    onTimeoutWarn: (waitedMs) => host.log.warn('启动分类超期未出结论：已按兜底把 boot-state 置 ok:true（调度器仍按 fail-closed 不启动）', { waitedMs }),
  })
  const host = new ConfigManagerHostContext(ctx, homeDir, profileResolution.name)
  // 非默认档案首次启动继承历史同步根（配置 + 凭据值，best-effort；见 src/sync/sync-scope-boot.ts）
  void bootSyncScope(syncScope, ctx.credentials, (line) => host.log.warn(line))
  // SYNC-SCOPE-01：档案名兜底必须留痕（不抛错、不阻断启动；判定与文案在 sync-scope-status.ts）。
  const fallbackWarning = profileFallbackWarning(profileResolution, syncScope.dir)
  if (fallbackWarning !== null) host.log.warn(fallbackWarning)
  // issue #30：出站代理（插件私有，不改全局）。仅在检测到 HTTP(S)_PROXY 时生效；未配置则完全直连。
  // 打一条脱敏日志，便于用户确认「插件当前到底走没走代理」（凭据不进日志）。
  const proxySummary = activeProxySummary()
  if (proxySummary !== null) {
    host.log.info(
      `出站请求经代理 / outbound requests via proxy: http=${proxySummary.http ?? '(none)'} https=${proxySummary.https ?? '(none)'} noProxyEntries=${proxySummary.noProxyEntries}`,
    )
  }
  // Phase 2 跨进程环境锁：全局唯一 GLOBAL EXCLUSIVE MUTATION LOCK（<dataDir>/locks/environment.lock）。
  // 所有 destructive mutation 入口经 runWithMutationLock(host.mutationLock, …) 获取；跨进程/跨 kind 互斥。
  // 随插件生命周期停止：停止 heartbeat 并清除本进程持有（release 由各入口 finally 保证；这里无需额外清理）。
  // 装配（含「心跳写失败 / 释放失败」留痕）在 core/env-lock-lifecycle.ts：此处只传依赖。
  host.mutationLock = createHostMutationLock({ dataDir, lockVersion: PLUGIN_VERSION, log: host.log })
  const envLockManager = host.mutationLock as EnvironmentLockManager
  // Phase 3：启动 reconcile（只读）+ SAFE MODE。宿主 apply() 为同步 →
  // ① 先同步探测 durable SAFE MODE 标记（scheduler.start() 前即被阻断），
  // ② 再异步跑完整只读 reconcile，刷新标志与 durable 标记。
  // 残留锁：只对**结构性可证** stale 自动回收（判定与理由见 core/env-lock-lifecycle.ts）。
  // Phase 4 F21/F11：注入真实 snapshotExists 正向校验——journal 引用的 snapshot 存在 + READY +
  // verified（manifest/blob hash）+ op/env/owner binding 匹配 journal，才视为可回滚的有效 recovery 证据。
  const lifecycleRef: { current: HostLifecycle | null } = { current: null }
  const startupVerdictRef: { value: StartupVerdict | null } = { value: null }
  const phase3Recovery = installStartupRecovery({
    dataDir,
    snapshotsDir,
    pluginVersion: PLUGIN_VERSION,
    envLockManager,
    bootState,
    log: host.log,
    lifecycleRef,
    startupVerdictRef,
  })
  host.safeModeIsBlocked = () => phase3Recovery.safeModeActive
  host.phase3Recovery = phase3Recovery
  // 缓存自动清理：启动即清一次 + 每 24h 定时清一次（调度语义见 core/host-schedulers/cache-cleanup.ts）。
  // 只清「可重建/一次性」缓存与临时文件（tmp 暂存、exports 导出副本、market cache/work），
  // 保留期内的文件不删（供刷新恢复导入/下载等窗口继续消费）；snapshots 与 sync 属用户数据/安全网不动。
  const cacheCleanup = createHostCacheCleanup({ tmpDir, exportsDir, marketDir, intervalMs: CACHE_CLEANUP_INTERVAL_MS, host })
  ctx.effect(() => () => cacheCleanup.dispose(), 'config-manager: cache cleanup scheduler')
  const selfDir = resolveSelfBackupDir(homeDir, dataDir, host)
  const adapters = createAdapters({
    namespaces: async () => (await ctx.settings.describe({ redactSecrets: true })).map((d) => String(d.ns)),
    includeSessions: true,
    selfPluginName: PLUGIN_NAME,
    pluginFiles: config?.pluginFiles,
    pluginFilesDir: config?.pluginFilesDir,
    selfDir,
    localPluginPack: createLocalPluginPackHook({ homeDir, dataDir }),
  })

  host.log.info('config-manager 已挂载', {
    homeDir,
    dataDir,
    dshVersion: host.dshVersion,
    adapters: adapters.map((a) => a.id),
  })

  const secretScanner = createConfiguredSecretScanner(config?.personalPatterns)
  const runs = new RunRegistry({ msg: host.msg })
  const historyStore = new MigrationStore({ dir: historyDir })
  const backupScheduler = createHostBackupScheduler({
    syncRootDir,
    exportsDir,
    host,
    adapters,
    runs,
    pluginVersion: PLUGIN_VERSION,
    scanner: secretScanner,
    historyStore,
  })
  // 本实例的 web 端口在 webServer 就绪前未知（心跳先报 null，就绪后再报一次）。
  const webPort: { value: number | null } = { value: null }
  const {
    routes,
    scheduler,
    profileRuntime,
    agentToolDeps,
  } = makeRoutes({
    host,
    adapters,
    exportsDir,
    tmpDir,
    snapshotsDir,
    runs,
    syncDir,
    syncRootDir,
    // RoutesEnv.syncScope 的类型是 SyncScope；附加的 `profileSource` 供 status 透出来源。
    syncScope,
    marketDir,
    dataDir,
    runtimePort: () => webPort.value,
    retentionPolicy: async () => (await readBackupSchedule(syncRootDir)).retention ?? DEFAULT_RETENTION_POLICY,
    // F2：部署者 personalPatterns → 强化 secret 扫描器（未配置 = 默认行为）。
    // 该扫描器实现了 scanText 与 redactText（文件类分区先脱敏再入包，#164；
    // 命中但无法安全改写的文本整文件排除）——
    // 换成任何没有 scanText 的扫描器都会静默关闭文件类分区扫描，改这里务必先看
    // exporter.ts 的 redactFileSectionSecrets。
    scanner: secretScanner, // M1：与 config_backup 同一实例（见上方 secretScanner 构造）
    credentials: ctx.credentials,
    githubClientId: config?.githubClientId ?? DEFAULT_GITHUB_CLIENT_ID,
    githubClientSecret: config?.githubClientSecret,
    backupScheduler,
    history: historyStore,
  })
  // 模型工具（P0-1）：与 HTTP 路由同一批依赖（装配见 routes/model-tools-deps.ts）；
  // 不依赖 webServer，tools 服务未组合时内部守卫跳过。
  registerModelTools(ctx, agentToolDeps)
  // P1-B：backupScheduler 与 autosync scheduler 都不在构造期启动 —— 由启动分类结论驱动（仅 NORMAL）。
  // 启停顺序、卸载清理、退出兜底释放环境锁、实例心跳统一在 lifecycle-hooks 里装配（可单测）。
  const lifecycle = createHostLifecycle({
    scheduler,
    backupScheduler,
    releaseLockOnExit: createExitLockReleaser(envLockManager),
    profileRuntime,
    effect: (label, setup) => { ctx.effect(setup, label) },
  })
  lifecycle.mount()
  lifecycleRef.current = lifecycle
  lifecycle.arm()
  // 分类结论若已先到（异步 barrier 抢在接线前跑完），补投一次；重复投递无副作用。
  const pendingVerdict = startupVerdictRef.value
  if (pendingVerdict !== null) lifecycle.onStartupClassified(pendingVerdict)
  // ------------------------------------------- S1：回合自动留点（宿主真接线）
  //
  // 订阅 `session/event`（@deepseek-ai/dsh-session 的 post-commit fire-and-forget feed）。
  // **留点在 `turn/start` 拍**（点的「工作区态」必须是该回合开始**之前**的样子 —— 这条口径不能动，
  // 见 rollback-point.ts RollbackAutoTracker.noteEvent）；`turn/end` 只更新「缺省边界」，不再拍点。
  // 没有手动「拍点」入口 —— 留点完全由回合驱动。
  //
  // 纪律（AGENTS.md 铁律 + captain 要求）：**订阅与每个回调都 try/catch 包裹**，任何异常
  // 只记 warn：改坏宿主启动 = blocker。事件回调用一条串行链喂给留点器，保证同一会话的
  // turn/start 与 turn/end **按到达顺序**处理（留点本身是异步 IO）。
  // fork 端口用**结构性窄化**读取：`SessionStoreFacade`（src/core/types.ts）不在本任务 scope 内，
  // 不为了这一处调用去改公共接口；端口上确实有 forkSession（DshSessionStoreFacade 实现）才走
  // 真 fork，否则如实结构化 `session-fork-unavailable`（绝不静默降级）。
  const { rollbackEngine, setupEffect } = createHostRollbackWiring({
    dataDir,
    homeDir,
    host,
    subscribeSessionEvent: (listener) => ctx.on('session/event', listener),
  })
  ctx.effect(setupEffect, 'config-manager: rollback auto points')
  // ------------------------------------------- 宿主斜杠命令 /rollback（t3）
  //
  // 与 HTTP 路由 /recovery/rollback-points/<id>/rewind **同源的那道写入门**：
  //   runWithMutationLock（= SAFE MODE 门 + 跨进程/跨 kind 环境锁）→ 引擎 preview（零写入）→ 引擎 rewind。
  // 顺序与路由**逐条一致**（预检在锁内、一切拒绝都发生在写入之前）；引擎回 confirmation-required /
  // protected-point / record-incomplete 时命令只回可读错误结果，**绝不绕过**（preview 已把
  // protected / incomplete 提前拦下，这里再挡一次 API 误用）。
  //
  // 命令服务**惰取**（调用期 ctx.get('commands')，绝不属性访问、绝不进 inject）+ 注册失败只 warn：
  // 未组合 commands 的部署照常启动。注册点在 webServer 早退**之前** —— 没有 web 端的部署一样能用 /rollback。
  const commandHost: RollbackCommandHost = {
    // 会话事实只服务于「列出本会话的点」：回退的写入面由回退点自己的记录决定，不在这里临时指定。
    agentSession: agentSessionFactsOf,
    // 只读列表：引擎的 RollbackListResult 天然满足命令层的子集形状（storage/points/error）。
    list: (sessionId) => rollbackEngine.list(),
    rewind: async ({ id }) => {
      // 与路由同一 op 名（审计/锁归属可对照）；target = 目标点 id。
      // ⚠️ 这道门必须与 HTTP 路由同源：runTrackedMutation(runs, host.mutationLock, {op:'rollback-rewind'}, …)。
      // 绕过它 = 绕过 SAFE MODE 与环境锁（本文件的 route-fence/parity 守卫之外没有第二道兜底）。
      return await runTrackedMutation(
        runs,
        host.mutationLock,
        { op: 'rollback-rewind', target: id, isBlocked: () => host.safeModeIsBlocked?.() ?? false },
        async () => {
          // ① 预检（零写入）：先拦住 protected / incomplete / 存储缺失，再动任何字节。
          const preview = await rollbackEngine.preview(id)
          if (!preview.ok || !preview.canRestore) {
            return {
              ok: false,
              outcome: 'denied',
              code: preview.code,
              id,
              ...(preview.detail !== undefined ? { detail: preview.detail } : {}),
              segments: [],
              skippedSegments: [],
              storage: preview.storage,
              guidance: preview.guidance,
              warnings: preview.warnings,
            } satisfies RollbackRewindResult
          }
          // ①b 与 HTTP 路径**同一道**「运行中对话」门：命令由会话循环派发、日志刚被 append，
          //     `session.active` 通常为真；缺这道门就会出现「HTTP 会 409 拒绝的『运行中改工作区』
          //     被命令入口放行」—— 写回的文件随即被运行中的步骤覆盖（撕裂态）。
          if (preview.session.active === true && sessionActiveGateApplies(preview, true, host.safeModeIsBlocked?.() ?? false)) {
            return sessionActiveDenied(id, preview)
          }
          // ② 真执行：userConfirmed **恒 true** —— 用户敲下 /rollback <id> 就是那次确认
          //    （命令入口没有第二个确认按钮；其余门全量生效）。
          return await rollbackEngine.rewind({ id, userConfirmed: true, removeCreated: true })
        },
        failureOfOkResult,
      )
    },
  }
  try {
    const disposeRollbackCommand = registerRollbackCommand({
      readCommands: () => readService<CommandServiceLike>(ctx, 'commands'),
      deps: { host: commandHost, mutationLock: host.mutationLock, isBlocked: () => host.safeModeIsBlocked?.() ?? false },
      log: host.log,
    })
    ctx.effect(() => () => disposeRollbackCommand(), 'config-manager: /rollback command')
  } catch (error) {
    host.log.warn('register /rollback failed: ' + (error instanceof Error ? error.message : String(error)))
  }
  const webServer = readService<WebServer>(ctx, 'webServer')
  if (webServer === undefined) {
    host.log.warn('webServer 服务不可用：跳过 /api/dsh-config-manager 路由注册（引擎能力仍可用）')
    return
  }
  // 端口就绪 → 重新自报一次心跳（其它实例的「运行中」徽章与端口信息靠它；token 永不落盘）。
  // 0.3 起 WebServer.port 在 listen 前是 undefined：端口赋值与重报等 appReady，路由与信任立即装配。
  installWebPortWhenReady({ webServer, webPort, host, ctx, onReady: () => profileRuntime.announce(), log: host.log })
  installHostRequestTrust(ctx, host.log)
  ctx.effect(() => {
    const disposers = registerRoutes(webServer, routes)
    return () => { for (const dispose of disposers) dispose() }
  }, 'config-manager: routes')
}
