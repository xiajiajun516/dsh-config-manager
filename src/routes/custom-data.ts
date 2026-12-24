/**
 * 自定义数据规则路由（issue #179）。
 *
 * GET  /api/dsh-config-manager/custom-data       读取规则（原始声明 + 协议诊断）
 * PUT  /api/dsh-config-manager/custom-data       保存规则（协议校验；无效条目保留在文件里，读侧逐条跳过）
 * POST /api/dsh-config-manager/custom-data      只读发现扫描（两个 home 顶层目录；带预算）
 */
import { endpoint, requireJsonObject, writeJson, writeJsonError, writeMutationError } from './kit.ts'
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import { runWithMutationLock } from '../utils/env-lock.ts'
import {
  readCustomDataRules,
  writeCustomDataRules,
  type CustomDataRulesSnapshot,
} from '../core/custom-data-rules.ts'
import { scanCustomDataCandidates } from '../core/custom-data-scan.ts'
import {
  BUILTIN_PLUGIN_DATA_SOURCES,
  areasForSection,
  claimedDshHomeTopLevels,
} from '../core/plugin-data-registry.ts'
import { scanDeclaredDataSources } from '../core/plugin-data-declared.ts'
import path from 'node:path'

function ruleDocument(snapshot: CustomDataRulesSnapshot): {
  dataDirsVersion: number
  dataDirs: unknown[]
  diagnostics: {
    fileError?: string
    dropped: { path: string; reason: string }[]
    warnings: { path: string; field: string; value: string }[]
    areasTruncated: number
  }
} {
  const raw = snapshot.raw !== null && typeof snapshot.raw === 'object' && !Array.isArray(snapshot.raw)
    ? snapshot.raw as Record<string, unknown>
    : {}
  const dataDirs = Array.isArray(raw['dataDirs']) ? raw['dataDirs'] : []
  return {
    dataDirsVersion: typeof raw['dataDirsVersion'] === 'number' ? raw['dataDirsVersion'] : 2,
    dataDirs,
    diagnostics: {
      ...(snapshot.fileError === undefined ? {} : { fileError: snapshot.fileError }),
      dropped: snapshot.dropped.map((d) => ({ path: d.path, reason: String(d.reason) })),
      warnings: snapshot.warnings.map((w) => ({
        path: w.path,
        field: String(w.field),
        value: w.value,
      })),
      areasTruncated: snapshot.areasTruncated,
    },
  }
}

function topLevelOf(relPath: string): string | null {
  const first = relPath.replace(/\\/g, '/').split('/')[0]
  return first === undefined || first === '' ? null : first
}

export function customDataRoutes(env: RoutesEnv): WebRoute[] {
  const { host } = env

  const readRules = async () => ruleDocument(await readCustomDataRules(host.homeDir))

  return [
    endpoint({ path: '/api/dsh-config-manager/custom-data', methods: ['GET', 'PUT', 'POST'] }, async (req, res) => {
      if (req.method === 'GET') {
        try {
          writeJson(res, 200, { ok: true, ...(await readRules()) })
        } catch (error) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (req.method === 'POST') {
        try {
          const snapshot = await readCustomDataRules(host.homeDir)
          const osHome = new Set<string>()
          const dshHome = new Set<string>()
          for (const name of claimedDshHomeTopLevels()) dshHome.add(name)
          const dshTop = topLevelOf(path.relative(host.osHomeDir ?? '', host.homeDir))
          if (dshTop !== null) osHome.add(dshTop)
          const claimAreas = (
            sources: readonly typeof BUILTIN_PLUGIN_DATA_SOURCES[number][],
          ): void => {
            for (const section of ['pluginData', 'pluginAssets'] as const) {
              for (const entry of areasForSection(sources, section)) {
                if (entry.area.root === 'absolute') continue
                const top = topLevelOf(entry.area.relPath)
                if (top === null) continue
                if (entry.area.root === 'dshHome') dshHome.add(top)
                else osHome.add(top)
              }
            }
          }
          claimAreas(BUILTIN_PLUGIN_DATA_SOURCES)
          try {
            const declared = await scanDeclaredDataSources(host)
            claimAreas(declared.sources)
          } catch {
            // 插件声明读不出不影响发现清单（本机规则/内置认领仍生效）
          }
          if (snapshot.source !== null) claimAreas([snapshot.source])
          const candidates = await scanCustomDataCandidates({
            osHomeDir: host.osHomeDir ?? '',
            dshHomeDir: host.homeDir,
            claimedTopLevel: { osHome: [...osHome], dshHome: [...dshHome] },
          })
          writeJson(res, 200, { ok: true, candidates })
        } catch (error) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      // PUT
      let body: Record<string, unknown>
      try {
        body = await requireJsonObject(req)
      } catch (error) {
        writeJsonError(res, 400, error instanceof Error ? error.message : String(error))
        return
      }
      if (body['dataDirs'] !== undefined && !Array.isArray(body['dataDirs'])) {
        writeJsonError(res, 400, 'dataDirs must be an array when provided')
        return
      }
      if (body['dataDirsVersion'] !== undefined && body['dataDirsVersion'] !== 1 && body['dataDirsVersion'] !== 2) {
        writeJsonError(res, 400, 'dataDirsVersion must be 1 or 2')
        return
      }
      const declaration = {
        ...(body['dataDirsVersion'] === undefined ? {} : { dataDirsVersion: body['dataDirsVersion'] as 1 | 2 }),
        dataDirs: body['dataDirs'] ?? [],
      }
      try {
        await runWithMutationLock(
          host.mutationLock,
          { op: 'custom-data-rules', target: 'custom-data.json', isBlocked: () => host.safeModeIsBlocked?.() ?? false },
          async () => await writeCustomDataRules(host.homeDir, declaration),
        )
        writeJson(res, 200, { ok: true, ...(await readRules()) })
      } catch (error) {
        if (!writeMutationError(res, host, error)) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      }
    }),
  ]
}
