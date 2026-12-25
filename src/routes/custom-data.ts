/**
 * 自定义数据规则路由（多规则版）。
 *
 * GET  /api/dsh-config-manager/custom-data       读取全部规则（有效规则 + 协议/规则级诊断）
 * PUT  /api/dsh-config-manager/custom-data       保存全部规则（`{ rules }`；规则级错误/跨规则重复 400 零写入）
 * POST /api/dsh-config-manager/custom-data      只读发现扫描（两个 home 顶层目录；按全部规则认领）
 */
import { endpoint, requireJsonObject, writeJson, writeJsonError, writeMutationError } from './kit.ts'
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import { runWithMutationLock } from '../utils/env-lock.ts'
import {
  parseCustomDataRules,
  readCustomDataRules,
  writeCustomDataRules,
  type CustomDataRuleDeclaration,
  type CustomDataRulesParseResult,
  type CustomDataRulesSnapshot,
} from '../core/custom-data-rules.ts'
import { scanCustomDataCandidates } from '../core/custom-data-scan.ts'
import {
  BUILTIN_PLUGIN_DATA_SOURCES,
  areasForSection,
  claimedDshHomeTopLevels,
} from '../core/plugin-data-registry.ts'
import type { PluginDataEntryRef } from '../core/plugin-data-registry.ts'
import { scanDeclaredDataSources } from '../core/plugin-data-declared.ts'
import path from 'node:path'

function diagnosticsOf(snapshot: Pick<
  CustomDataRulesParseResult,
  'fileError' | 'ruleErrors' | 'dropped' | 'warnings' | 'areasTruncated'
>): {
  fileError?: string
  ruleErrors: CustomDataRulesParseResult['ruleErrors']
  dropped: CustomDataRulesParseResult['dropped']
  warnings: CustomDataRulesParseResult['warnings']
  areasTruncated: number
} {
  return {
    ...(snapshot.fileError === undefined ? {} : { fileError: snapshot.fileError }),
    ruleErrors: snapshot.ruleErrors,
    dropped: snapshot.dropped,
    warnings: snapshot.warnings,
    areasTruncated: snapshot.areasTruncated,
  }
}

function ruleDocument(snapshot: CustomDataRulesSnapshot): {
  rules: CustomDataRuleDeclaration[]
  diagnostics: ReturnType<typeof diagnosticsOf>
} {
  return {
    rules: snapshot.rules.map((rule) => ({
      id: rule.id,
      name: rule.name,
      dataDirsVersion: rule.dataDirsVersion,
      dataDirs: rule.dataDirs,
    })),
    diagnostics: diagnosticsOf(snapshot),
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
          const claimEntries = (entries: readonly PluginDataEntryRef[]): void => {
            for (const entry of entries) {
              if (entry.area.root === 'absolute') continue
              const top = topLevelOf(entry.area.relPath)
              if (top === null) continue
              if (entry.area.root === 'dshHome') dshHome.add(top)
              else osHome.add(top)
            }
          }
          const claimAreas = (
            sources: readonly typeof BUILTIN_PLUGIN_DATA_SOURCES[number][],
          ): void => {
            for (const section of ['pluginData', 'pluginAssets'] as const) {
              claimEntries(areasForSection(sources, section))
            }
          }
          claimAreas(BUILTIN_PLUGIN_DATA_SOURCES)
          try {
            const declared = await scanDeclaredDataSources(host)
            claimAreas(declared.sources)
          } catch {
            // 插件声明读不出不影响发现清单（本机规则/内置认领仍生效）
          }
          claimEntries(areasForSection(snapshot.sources, 'customData'))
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
      if (!Array.isArray(body['rules'])) {
        writeJsonError(res, 400, 'rules must be an array')
        return
      }
      const parsed = parseCustomDataRules(body)
      if (parsed.fileError !== undefined) {
        writeJsonError(res, 400, parsed.fileError)
        return
      }
      const hasCrossRuleConflict = parsed.dropped.some((item) => item.reason === 'duplicate-rule-path')
      if (parsed.ruleErrors.length > 0 || hasCrossRuleConflict) {
        writeJson(res, 400, {
          error: parsed.ruleErrors.length > 0 ? 'rules contain invalid entries' : 'rules declare overlapping paths',
          diagnostics: diagnosticsOf(parsed),
        })
        return
      }
      const declaration = {
        rules: parsed.rules.map((rule) => ({
          id: rule.id,
          name: rule.name,
          dataDirsVersion: rule.dataDirsVersion,
          dataDirs: rule.dataDirs,
        })),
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
