/**
 * 宿主只读诊断与会话体检事实来源（从 `src/index.ts` 拆出，零 `@deepseek-ai/*` 依赖）。
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { msgOf } from '../core/messages.ts'
import { readProfileManifest, resolveProfileDir } from '../core/plugin-cli.ts'
import { readSessionMeta } from '../core/session-meta.ts'
import { projectKeyOf, sessionIdKey } from '../core/session-select.ts'
import type { HostContext } from '../core/types.ts'
import { errorMessage } from '../routes/kit.ts'

/** Minimal real dependency check (MCP §15): `which`/`where` probe. */
export async function dependencyAvailable(command: string): Promise<boolean> {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  try {
    await promisify(execFile)(probe, [command], { windowsHide: true })
    return true
  } catch {
    return false
  }
}

/** /status 的插件诊断位（issue #28）。仅回非敏感元信息：目录、profile 名、计数。 */
export interface PluginDiagnostics {
  homeDir: string
  profile: string
  /** profile 目录的 package.json 是否可读（不可读 → 清单必然为空） */
  profileManifestReadable: boolean
  /** 插件清单来源 = package.json 的 dependencies 里非 in-box 的包 */
  installedPluginCount: number
  installedPluginNames: string[]
  /** dsh.profile.bundles 声明（非空即「替换默认插件栈」） */
  bundles: string[]
}

/**
 * 读取插件诊断信息（issue #28）：best-effort，失败不抛出（诊断位缺失不应拖垮 /status）。
 */
export async function readPluginDiagnostics(host: HostContext): Promise<Partial<PluginDiagnostics>> {
  try {
    const profileDir = resolveProfileDir(host.homeDir, host.profile ?? 'web')
    const manifest = readProfileManifest(profileDir)
    const installed = await host.plugins.listInstalled()
    const bundles = manifest?.dsh?.profile?.bundles
    return {
      homeDir: host.homeDir,
      profile: host.profile ?? 'web',
      profileManifestReadable: manifest !== null,
      installedPluginCount: installed.length,
      installedPluginNames: installed.map((p) => p.name),
      bundles: Array.isArray(bundles) ? bundles : [],
    }
  } catch (err) {
    host.log.warn(`plugin diagnostics unavailable: ${err instanceof Error ? err.message : String(err)}`)
    return {}
  }
}

/**
 * 会话体检（T4）只读事实来源：本机工作区记录的 cwd 目录键（不抛错）。
 */
export async function sessionHealthWorkspaceKeys(host: HostContext): Promise<ReadonlySet<string>> {
  const keys = new Set<string>()
  try {
    for (const record of await host.workspace.listRecords()) {
      const p = (record as { path?: unknown }).path
      if (typeof p === 'string' && p !== '') keys.add(projectKeyOf(p))
    }
  } catch {
    // 读不到工作区注册表 → 空集合（调用方不据此下结论）
  }
  if (keys.size > 0) return keys
  try {
    const meta = await readSessionMeta(host)
    for (const key of meta.workspacePathByProjectKey.keys()) keys.add(key)
  } catch {
    /* 尽力而为 */
  }
  return keys
}

/** 本机全部已知会话 id 的**归一化键**（子代理会话的「父对话是否存在」判定用）。 */
export async function sessionHealthKnownIds(host: HostContext): Promise<ReadonlySet<string>> {
  const ids = new Set<string>()
  const facade = host.sessions
  if (facade?.parentRelations !== undefined) {
    try {
      for (const [childId, relation] of await facade.parentRelations()) {
        ids.add(sessionIdKey(childId))
        if (typeof relation.parent === 'string' && relation.parent !== '') ids.add(sessionIdKey(relation.parent))
      }
    } catch (err) {
      host.log.warn(msgOf(host)('host.parentRelationsUnavailable', { reason: errorMessage(err) }), {
        code: 'parent-relations-unavailable',
        source: 'sessionHealthKnownIds',
      })
    }
  }
  if (ids.size > 0) return ids
  try {
    const meta = await readSessionMeta(host)
    for (const key of meta.bySessionId.keys()) ids.add(sessionIdKey(key))
  } catch {
    /* 尽力而为 */
  }
  return ids
}
