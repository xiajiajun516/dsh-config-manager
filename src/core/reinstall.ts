/**
 * dsh-config-manager reinstall — 一键重装 DSH 程序（跨平台）。
 *
 * 场景：DSH 配置损坏 / 无法启动时，用户可用本命令迅速重装 `@deepseek-ai/dsh`
 * 启动器（连同可选清理），装好后启动 GUI 插件，再同步远程仓库中的快照恢复配置。
 *
 * 设计要点：
 *  - 纯 Node，零新增依赖；命令执行（child_process）由调用方注入，便于 TDD。
 *  - 动作按类别组织，CLI 层据此做交互式多选：
 *      program   重装 DSH 程序本体（卸载 -g + 清全局残留 + 重装 -g + 验证）
 *      cache     清理全局残留缓存（pnpm store / npm cache）
 *      settings  清空 ~/.dsh 设置（settings.yaml 等）
 *      plugins   清空 profile 已装插件依赖
 *      data      清空会话记录与凭据（最高风险，CLI 层强制二次确认）
 *  - 跨平台：npm 子命令（uninstall/install/cache clean）本身跨平台；目录删除用
 *    平台对应命令（Windows PowerShell `Remove-Item` / Unix `rm -rf`）；路径用
 *    node:os / process.env 动态解析，绝不硬编码机器路径。
 *  - 平台可注入：`isWindows(platform)` 与各命令构建器接受可选的 `platform`
 *    参数（缺省 process.platform），便于在任意宿主上测试 Windows / Unix 两套输出。
 *  - `NS` = 一律不删快照目录（snapshots/）：它是恢复的最后依靠，除非用户将来
 *    显式亮出独立开关删除。
 */

import { engineMsg } from './messages-core-domain.ts';
import os from 'node:os'
import path from 'node:path'

/* ------------------------------------------------------------ 类别定义 */

export type ReinstallItemId = 'program' | 'cache' | 'settings' | 'plugins' | 'data'

export interface ReinstallItemDef {
  id: ReinstallItemId
  /** 中文名（CLI 交互清单 / 日志用） */
  label: string
  /** 一句话影响说明（交互选择时展示） */
  desc: string
  /** 是否触及用户数据（即是否属于"清空 ~/.dsh"危险面，需二次确认） */
  destructive: boolean
  /** 是否默认勾选（program / cache 默认；数据类默认不勾） */
  defaultOn: boolean
}

/**
 * 类别清单。label/desc 写成 **getter**（访问时才解析语言）：本常量在模块加载期求值，
 * 若直接调用 engineMsg 会把文案冻结成加载时的语言 —— 正是本次 i18n 改造要修的根因。
 */
export const REINSTALL_ITEMS: readonly ReinstallItemDef[] = [
  {
    id: 'program',
    get label() { return engineMsg('core.reinstall.programLabel') },
    get desc() { return engineMsg('core.reinstall.programDesc') },
    destructive: false,
    defaultOn: true,
  },
  {
    id: 'cache',
    get label() { return engineMsg('core.reinstall.cacheLabel') },
    get desc() { return engineMsg('core.reinstall.cacheDesc') },
    destructive: false,
    defaultOn: true,
  },
  {
    id: 'settings',
    get label() { return engineMsg('core.reinstall.settingsLabel') },
    get desc() { return engineMsg('core.reinstall.settingsDesc') },
    destructive: true,
    defaultOn: false,
  },
  {
    id: 'plugins',
    get label() { return engineMsg('core.reinstall.pluginsLabel') },
    get desc() { return engineMsg('core.reinstall.pluginsDesc') },
    destructive: true,
    defaultOn: false,
  },
  {
    id: 'data',
    get label() { return engineMsg('core.reinstall.dataLabel') },
    get desc() { return engineMsg('core.reinstall.dataDesc') },
    destructive: true,
    defaultOn: false,
  },
]

export type ReinstallSelection = ReadonlySet<ReinstallItemId>

/* ------------------------------------------------------------ 跨平台命令 */

/**
 * 当前是否 Windows。platform 可注入以便测试 Unix 分支。
 */
export function isWindows(platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32'
}

/** 当前用户主目录。 */
export function resolveHomeDir(env: Record<string, string | undefined> = process.env): string {
  return os.homedir()
}

/** DSH 数据主目录：$DSH_HOME 优先，缺省 ~/.dsh（与 CLI resolveDshHome 一致）。 */
export function resolveDshHome(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env.DSH_HOME
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv
  return path.join(resolveHomeDir(env), '.dsh')
}

/** 全局 npm root（node_modules 所在目录）：`npm root -g`。 */
export function resolveNpmGlobalRoot(
  exec: (cmd: string) => Promise<string>,
): Promise<string> {
  return exec('npm root -g').then((s) => s.trim())
}

/** 全局 pnpm 缓存/存储目录：优先 $PNPM_STORE_PATH，其次 $LOCALAPPDATA/pnpm/store（Win）或 ~/.local/share/pnpm/store（Unix）。 */
export function resolvePnpmStoreDir(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const explicit = env.PNPM_STORE_PATH
  if (explicit !== undefined && explicit !== '') return explicit
  const home = resolveHomeDir(env)
  if (isWindows(platform)) {
    const local = env.LOCALAPPDATA
    if (local !== undefined && local !== '') return path.join(local, 'pnpm', 'store')
    return null
  }
  return path.join(home, '.local', 'share', 'pnpm', 'store')
}

/**
 * POSIX / sh 单引号逃逸：路径含单引号时按 `'...'\''...'` 拼接。
 * 用于 Unix 命令（rm -rf / cp -r）。
 */
export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

/**
 * PowerShell 单引号逃逸：内嵌单引号用 `''` 翻倍（PowerShell 语法），
 * 用于 Windows 命令（Remove-Item / Copy-Item）。
 */
export function psQuote(s: string): string {
  return `'${s.replace(/'/g, `''`)}'`
}

/**
 * 目录删除命令（平台差异）：Windows → PowerShell `Remove-Item -Recurse -Force`；
 * Unix → `rm -rf`。路径已做对应 shell 安全逃逸。
 */
export function rmCommand(
  dir: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const target = isWindows(platform) ? psQuote(dir) : shellQuote(dir)
  if (isWindows(platform)) {
    return `Remove-Item -Recurse -Force ${target} -ErrorAction SilentlyContinue`
  }
  return `rm -rf ${target}`
}

/**
 * 复制目录（Windows 用 Copy-Item / Unix 用 cp -r）。为避免残留旧备份，
 * 先删除目标再复制。
 */
export function copyDirCommand(
  src: string,
  dest: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const s = isWindows(platform) ? psQuote(src) : shellQuote(src)
  const d = isWindows(platform) ? psQuote(dest) : shellQuote(dest)
  if (isWindows(platform)) {
    // 删旧目标可失败（本来不存在）；复制失败必须让命令退出码非零 —— 备份是删除前唯一兜底。
    return `Remove-Item -Recurse -Force ${d} -ErrorAction SilentlyContinue; Copy-Item -Recurse ${s} ${d} -ErrorAction Stop`
  }
  // 同上：不吞 stderr、不用 `; true` 抹平退出码（审计 P11-7）。
  return `rm -rf ${d} && cp -r ${s} ${d}`
}

/* ------------------------------------------------------------ 计划 */

export interface ReinstallStep {
  /** 步骤中文描述（日志 / dry-run 展示） */
  label: string
  /** 实际执行的 shell 命令；dry-run 时不执行 */
  command: string
  /** 是否属于危险（触及 ~/.dsh 数据）动作 */
  dangerous: boolean
  /** 失败即中止后续所有步骤（仅备份步：它失败时后面的清空无兜底，必须停） */
  critical?: boolean
}

export interface ReinstallPlan {
  /** 目标 DSH 版本（'latest' 表示最新版） */
  version: string
  steps: ReinstallStep[]
  /** 是否涉及清空 ~/.dsh 数据（settings/plugins/data 任一勾选即 true） */
  wipeConfig: boolean
}

/**
 * 生成重装计划。exec 用于实时解析 npm root 等路径；plan 生成完成后，
 * 执行由调用方逐条跑 `exec(step.command)`（dry-run 则不跑）。
 *
 * @param selection 已选类别集合
 * @param version   DSH 版本号（空或 'latest' → latest）
 * @param exec      命令执行器（解析 npm 路径用；纯测试可注入假实现）
 * @param env       环境变量（home / DSH_HOME / pnpm 路径）
 * @param platform  平台判定（缺省 process.platform；测试可注入）
 */
export async function buildReinstallPlan(
  selection: ReinstallSelection,
  version: string,
  exec: (cmd: string) => Promise<string>,
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<ReinstallPlan> {
  const steps: ReinstallStep[] = []
  const dshHome = resolveDshHome(env)
  const versionSpec = version === '' || version === 'latest' ? 'latest' : version

  if (selection.has('program')) {
    const globalRoot = await resolveNpmGlobalRoot(exec)
    const dshGlobalDir = path.join(globalRoot, '@deepseek-ai', 'dsh')
    steps.push({
      label: engineMsg('core.reinstall.stepUninstallGlobal'),
      command: 'npm uninstall -g @deepseek-ai/dsh',
      dangerous: false,
    })
    steps.push({
      label: engineMsg('core.reinstall.stepCleanGlobal'),
      command: rmCommand(dshGlobalDir, platform),
      dangerous: false,
    })
    steps.push({
      label: engineMsg('core.reinstall.stepInstallGlobal', { version: versionSpec }),
      command: `npm install -g @deepseek-ai/dsh@${versionSpec}`,
      dangerous: false,
    })
    steps.push({
      label: engineMsg('core.reinstall.stepVerifyVersion'),
      command: 'dsh --version',
      dangerous: false,
    })
  }

  if (selection.has('cache')) {
    const pnpmStore = resolvePnpmStoreDir(env, platform)
    if (pnpmStore !== null) {
      steps.push({
        label: engineMsg('core.reinstall.stepCleanPnpmStore'),
        command: rmCommand(pnpmStore, platform),
        dangerous: false,
      })
    }
    steps.push({
      label: engineMsg('core.reinstall.stepCleanNpmCache'),
      command: 'npm cache clean --force',
      dangerous: false,
    })
  }

  const wipeConfig = selection.has('settings') || selection.has('plugins') || selection.has('data')

  // 删除 ~/.dsh 数据前先做一次同级备份（snapshots/ 由设计保证从不动它，
  // 但历史会话/凭据在此备份，作为抢救兜底）。
  if (wipeConfig) {
    steps.push({
      label: engineMsg('core.reinstall.stepBackupHome'),
      command: copyDirCommand(dshHome, `${dshHome}.reinstall-backup`, platform),
      dangerous: true,
      // 备份失败 → 后面的 settings/profiles/sessions/credentials 清空没有抢救副本，必须中止。
      critical: true,
    })
  }
  if (selection.has('settings')) {
    steps.push({
      label: engineMsg('core.reinstall.stepWipeSettings'),
      command: rmCommand(path.join(dshHome, 'settings.yaml'), platform),
      dangerous: true,
    })
  }
  if (selection.has('plugins')) {
    steps.push({
      label: engineMsg('core.reinstall.stepWipePlugins'),
      command: rmCommand(path.join(dshHome, 'profiles'), platform),
      dangerous: true,
    })
  }
  if (selection.has('data')) {
    steps.push({
      label: engineMsg('core.reinstall.stepWipeSessions'),
      command: rmCommand(path.join(dshHome, 'sessions'), platform),
      dangerous: true,
    })
    steps.push({
      label: engineMsg('core.reinstall.stepWipeCredentials'),
      command: rmCommand(path.join(dshHome, '.credentials.yaml'), platform),
      dangerous: true,
    })
  }

  return { version: versionSpec, steps, wipeConfig }
}

/* ------------------------------------------------------------ Phase 4：reinstall recovery point（F29/F30） */

/**
 * 探测当前已安装的全局 DSH 版本（`dsh --version` 输出末行 trim）。
 * 返回 null = 无法探测（reinstall program 步应 fail-closed，不允许继续 uninstall）。
 * exec 可注入（测试用假实现；真实 `exec('dsh --version')`）。
 */
export async function detectInstalledDshVersion(
  exec: (cmd: string) => Promise<string>,
): Promise<string | null> {
  try {
    const out = (await exec('dsh --version')).trim();
    if (out === '') return null;
    // 取最后一行（dsh --version 可能多行 banner）；去掉 v 前缀
    const last = out.split(/\r?\n/).filter((l) => l.trim() !== '').pop()?.trim() ?? '';
    return last.replace(/^v/, '') || null;
  } catch {
    return null;
  }
}

export interface ReinstallRecoveryPoint {
  /** 绑定 upgrade operation（journal.operationId ↔ recovery point.operationId） */
  operationId: string;
  environmentFingerprint: string;
  /** 重装前已安装 DSH 版本（recovery evidence：恢复目标版本） */
  previousInstalledVersion: string;
  /** 请求的目标版本 spec（'latest' 或缺省字符串） */
  requestedTargetSpec: string;
  createdAt: string;
  /** 供人工恢复参考的命令元数据 */
  recoveryHint: string;
}

/**
 * 写 durable reinstall recovery point（F29/F30）。
 * 必须在 `npm uninstall -g` 之前调用并把文件落盘成功，才允许继续 program 步。
 * 写入 <dataDir>/recovery/reinstall-<operationId>.json（atomic 0600）。
 * 返回写入的 recovery point；写失败抛错 → 调用方 fail-closed（不继续 uninstall）。
 */
export async function writeReinstallRecoveryPoint(
  dataDir: string,
  point: ReinstallRecoveryPoint,
  fs: {
    mkdir(p: string, opts?: { recursive?: boolean }): Promise<unknown>;
    writeFile(p: string, content: string, opts?: { mode?: number }): Promise<unknown>;
  } = { mkdir: (p, o) => import('node:fs/promises').then((m) => m.mkdir(p, o)), writeFile: (p, c, o) => import('node:fs/promises').then((m) => m.writeFile(p, c, o)) },
): Promise<string> {
  const dir = path.join(dataDir, 'recovery');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `reinstall-${point.operationId}.json`);
  // atomic + 0600（敏感：包含旧版本信息，虽非 secret 但属 recovery 关键证据）
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(point, null, 2)}\n`, { mode: 0o600 });
  await import('node:fs/promises').then((m) => m.rename(tmp, file));
  return file;
}

/** 读取 reinstall recovery point（供恢复/审计；不存在返回 null）。 */
export async function readReinstallRecoveryPoint(
  dataDir: string,
  operationId: string,
): Promise<ReinstallRecoveryPoint | null> {
  try {
    const raw = await import('node:fs/promises').then((m) => m.readFile(path.join(dataDir, 'recovery', `reinstall-${operationId}.json`), 'utf8'));
    return JSON.parse(raw) as ReinstallRecoveryPoint;
  } catch {
    return null;
  }
}

