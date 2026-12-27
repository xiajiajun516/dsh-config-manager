/**
 * 宿主侧 DSH 版本候选解析与 `PluginsFacade` 实现（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { zhMsg, type MsgFunc } from '../core/messages.ts'
import { profilePatchRel, readEffectivePatchLines } from '../core/patch-layers.ts'
import {
  cleanupAbortedInstall,
  hasDshBundlePatch,
  installErrorFor,
  listInstalledPlugins,
  readInstalledVersion,
  readProfileManifest,
  reconcileBundlesAfterInstall,
  resolveProfileDir,
  runDshPlugin,
  uninstallViaCli,
} from '../core/plugin-cli.ts'
import {
  ImportUserSkippedError,
  type PatchFileFacade,
  type PluginInfo,
  type PluginsFacade,
  type SkillSummaryView,
} from '../core/types.ts'

/** 技能摘要的结构适配（只取引擎声明过的字段；多余字段不落地，避免快照体积被未知字段撑大）。 */
export function toSkillSummaryView(source: Record<string, unknown>): SkillSummaryView {
  const out: SkillSummaryView = {
    name: source['name'] as string,
    description: typeof source['description'] === 'string' ? source['description'] : '',
  }
  if (typeof source['whenToUse'] === 'string') out.whenToUse = source['whenToUse']
  if (typeof source['source'] === 'string') out.source = source['source']
  if (typeof source['provider'] === 'string') out.provider = source['provider']
  const invocation = source['invocation']
  if (invocation !== null && typeof invocation === 'object') {
    const policy = invocation as Record<string, unknown>
    const view: { modelInvocable?: boolean; userInvocable?: boolean } = {}
    if (typeof policy['modelInvocable'] === 'boolean') view.modelInvocable = policy['modelInvocable']
    if (typeof policy['userInvocable'] === 'boolean') view.userInvocable = policy['userInvocable']
    out.invocation = view
  }
  return out
}

/** 读一个 package.json 的 version；不可读 / 不是非空字符串 → null。 */
function readPackageVersion(path: string): string | null {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }
    return typeof parsed.version === 'string' && parsed.version !== '' ? parsed.version : null
  } catch {
    return null
  }
}

/**
 * 定位「本机 DSH」的候选 `@deepseek-ai/dsh/package.json`（只读，**顺序就是真伪顺序**）。
 *
 *  ① `profileContext.installAnchor` —— 拉起本宿主的那份 `@deepseek-ai/dsh/package.json`。
 *     Desktop 从 `app.asar` 内加载运行时（0.2.0-rc.2），**磁盘上其它任何位置都没有它**；
 *  ② 当前档案自己的依赖树 `<home>/profiles/<profile>/node_modules/...`；
 *  ③ `<home>/profiles/node_modules/...`（pnpm hoisted 树）与 <home>/profiles/web/...。
 */
export function dshPackageJsonCandidates(home: string, profile?: string, installAnchor?: string | null): string[] {
  const candidates: string[] = []
  if (typeof installAnchor === 'string' && installAnchor !== '') candidates.push(installAnchor)
  if (profile !== undefined && profile !== '') {
    candidates.push(join(home, 'profiles', profile, 'node_modules', '@deepseek-ai', 'dsh', 'package.json'))
  }
  candidates.push(
    join(home, 'profiles', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
    join(home, 'profiles', 'web', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'),
  )
  return candidates
}

/** 当前真正在跑的 DSH 版本（只读；候选顺序见 `dshPackageJsonCandidates`）。 */
export function resolveDshVersion(home: string, profile?: string, installAnchor?: string | null): string {
  for (const p of dshPackageJsonCandidates(home, profile, installAnchor)) {
    const version = readPackageVersion(p)
    if (version !== null) return version
  }
  return 'unknown'
}

/** 包名 → patch 行 id slug（仿 marketplace ensureRow）：去 @、非法字符→-、连续-合并、去首尾-。 */
export function slugOf(name: string): string {
  return name.replace(/^@/, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '')
}

/** 某 patch 行（raw）是否激活了指定包名（兼容单行与 insert 块成员）。 */
export function patchRowActivates(raw: unknown, name: string): boolean {
  if (raw === null || typeof raw !== 'object') return false
  const obj = raw as Record<string, unknown>
  const entries = Array.isArray(obj['insert']) ? obj['insert'] : [obj]
  return entries.some((e) => e !== null && typeof e === 'object' && (e as Record<string, unknown>)['name'] === name)
}

/**
 * 非 bundle 插件安装成功后，幂等补 profile cordis.patch.yml 激活行
 * （{id: pm-<slug>, name: <pkg>}，仿 marketplace ensureRow）。bundle 包不写行
 * （CLI 的 reconcile 已维护 dsh.profile.bundles）。
 */
export async function ensureActivationRow(
  patchFile: PatchFileFacade,
  pkgDir: string,
  pkg: string,
  profile?: string,
): Promise<void> {
  if (hasDshBundlePatch(pkgDir)) return
  const file = profilePatchRel(profile)
  const effective = await readEffectivePatchLines(patchFile, profile)
  if (effective.lines.some((l) => patchRowActivates(l.raw, pkg))) return
  const id = `pm-${slugOf(pkg)}`
  await patchFile.applyPatchChanges(file, [
    { lineId: id, raw: { id, name: pkg }, action: 'insert' },
  ])
}

/**
 * Plugins facade：官方 dsh plugin CLI 通道（任何 profile 可用）+ profile 文件
 * 实时清单 + 非 bundle 插件激活行幂等补写。
 */
export class DshPluginsFacade implements PluginsFacade {
  private readonly homeDir: string
  private readonly profile: string
  private readonly patchFile: PatchFileFacade
  private readonly msg: MsgFunc
  private readonly runner: typeof runDshPlugin

  constructor(
    homeDir: string,
    profile: string,
    patchFile: PatchFileFacade,
    runner: typeof runDshPlugin = runDshPlugin,
    msg: MsgFunc = zhMsg,
  ) {
    this.homeDir = homeDir
    this.profile = profile
    this.patchFile = patchFile
    this.runner = runner
    this.msg = msg
  }

  async listInstalled(): Promise<PluginInfo[]> {
    return listInstalledPlugins(this.homeDir, this.profile)
  }

  async install(pkg: string, target?: string, signal?: AbortSignal): Promise<{ needsRestart: boolean; installedVersion?: string | null }> {
    const profileDir = resolveProfileDir(this.homeDir, this.profile)
    const spec = target !== undefined && target !== '' ? target : pkg
    const result = await this.runner(profileDir, this.profile, ['add', spec], undefined, signal)
    if (result.aborted || (signal !== undefined && signal.aborted)) {
      cleanupAbortedInstall(profileDir, pkg)
      throw new ImportUserSkippedError(this.msg)
    }
    if (result.exitCode !== 0 || result.timedOut) throw installErrorFor(pkg, result)
    reconcileBundlesAfterInstall(profileDir)
    try {
      await ensureActivationRow(this.patchFile, join(profileDir, 'node_modules', pkg), pkg, this.profile)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(this.msg('host.activationRowFailed', { pkg, reason }))
    }
    return { needsRestart: true, installedVersion: readInstalledVersion(profileDir, pkg) }
  }

  uninstall(pkg: string, signal?: AbortSignal): Promise<{ needsRestart: boolean }> {
    return uninstallViaCli(this.homeDir, this.profile, pkg, this.runner, signal)
  }
}

export { readProfileManifest }
