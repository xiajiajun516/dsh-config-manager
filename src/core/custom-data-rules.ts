/**
 * 自定义数据规则（issue #179 多规则版）。
 *
 * 规则文件 `$DSH_HOME/dsh-config-manager/custom-data.json` 的形状：
 *   { "rules": [ { "id", "name", "dataDirsVersion"?, "dataDirs": [...] } ] }
 *
 * 每条规则是一份独立的 `dsh.dataDirs` 声明：解析/校验/诊断仍复用 `parseDeclaredAreas`，
 * 一条规则的坏条目只影响自身。规则有稳定 `id` 与唯一展示名 `name`；解析后的来源用
 * `custom-data-<id>` 作来源 id（区域身份因此自动带规则作用域），`groupLabel` = 规则名。
 *
 * 规则文件随 `self` 分区导出/导入（见 `SELF_CONFIG_FILES`）；读不到/坏 JSON 不抛错，
 * 返回带 `fileError` 的空快照，调用方（规则页 / 适配器）据此报告诊断。
 */
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { areasForSection, parseDeclaredAreas } from './plugin-data-registry.ts'
import type { PluginDataArea, PluginDataSource } from './plugin-data-registry.ts'

export const CUSTOM_DATA_SOURCE_ID = 'custom-data'
/** 相对插件自身配置目录（self adapter 的 `selfDir`，即 `$DSH_HOME/dsh-config-manager`）。 */
export const CUSTOM_DATA_RULES_FILE = 'custom-data.json'

const RULE_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/
const RULE_NAME_MAX = 80
const MISSING_FILE_ERROR = 'custom-data.json must be an object with a rules array'

/** 规则文件/规则 API 使用的声明形状。 */
export interface CustomDataRuleDeclaration {
  readonly id: string
  readonly name: string
  readonly dataDirsVersion?: 1 | 2
  readonly dataDirs: readonly unknown[]
}

export interface CustomDataRulesFile {
  readonly rules: readonly CustomDataRuleDeclaration[]
}

export interface CustomDataRuleSnapshot {
  readonly id: string
  readonly name: string
  readonly dataDirsVersion: 1 | 2
  /** 原始 `dataDirs`（含未生效条目，供规则 JSON 编辑原样展示/回写）。 */
  readonly dataDirs: readonly unknown[]
  /** 解析后的区域来源；没有有效区域时为 null。 */
  readonly source: PluginDataSource | null
}

export interface CustomDataRuleError {
  readonly index: number
  readonly ruleId?: string
  readonly reason: string
}

export interface CustomDataDroppedDiagnostic {
  readonly ruleId: string
  readonly path: string
  readonly reason: string
}

export interface CustomDataWarningDiagnostic {
  readonly ruleId: string
  readonly path: string
  readonly field: string
  readonly value: string
}

export interface CustomDataRulesParseResult {
  readonly rules: readonly CustomDataRuleSnapshot[]
  readonly sources: readonly PluginDataSource[]
  readonly dropped: readonly CustomDataDroppedDiagnostic[]
  readonly warnings: readonly CustomDataWarningDiagnostic[]
  readonly areasTruncated: number
  /** 规则级问题（缺/非法 id、缺/非法 name、重名、非数组 dataDirs、非法版本）；对应规则被跳过。 */
  readonly ruleErrors: readonly CustomDataRuleError[]
  readonly fileError?: string
}

export interface CustomDataRulesSnapshot extends CustomDataRulesParseResult {
  /** 文件是否存在（false = 尚无规则） */
  readonly exists: boolean
  /** 原始 JSON（坏 JSON / 不存在时 null） */
  readonly raw: unknown
}

function customRulesPath(homeDir: string): string {
  return path.join(homeDir, 'dsh-config-manager', CUSTOM_DATA_RULES_FILE)
}

function emptyParse(fileError?: string): CustomDataRulesParseResult {
  return {
    rules: [],
    sources: [],
    dropped: [],
    warnings: [],
    areasTruncated: 0,
    ruleErrors: [],
    ...(fileError === undefined ? {} : { fileError }),
  }
}

function sourceIdOf(ruleId: string): string {
  return `${CUSTOM_DATA_SOURCE_ID}-${ruleId}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** 交叉规则重叠：同根下路径相等或互为前缀都算同一份数据的重叠声明。 */
function overlapsEarlierArea(seen: ReadonlyMap<string, readonly string[]>, root: string, relPath: string): boolean {
  const earlier = seen.get(root)
  if (earlier === undefined) return false
  return earlier.some((other) => (
    other === relPath || other.startsWith(relPath + '/') || relPath.startsWith(other + '/')
  ))
}

/**
 * 解析规则文件/规则 API 的声明。对非法规则元数据（id/name/dataDirs/version）只跳过对应规则并在
 * `ruleErrors` 定位；合法的 dataDirs 条目错误沿用协议诊断（带 `ruleId`）。
 */
export function parseCustomDataRules(declaration: unknown): CustomDataRulesParseResult {
  if (!isRecord(declaration) || !Array.isArray(declaration['rules'])) return emptyParse(MISSING_FILE_ERROR)

  const rawRules = declaration['rules']
  const ruleErrors: CustomDataRuleError[] = []
  const dropped: CustomDataDroppedDiagnostic[] = []
  const warnings: CustomDataWarningDiagnostic[] = []
  let areasTruncated = 0
  const seenIds = new Set<string>()
  const seenNames = new Set<string>()

  interface InterimRule {
    readonly id: string
    readonly name: string
    readonly dataDirsVersion: 1 | 2
    readonly dataDirs: readonly unknown[]
    source: PluginDataSource | null
  }
  const interim: InterimRule[] = []

  for (let index = 0; index < rawRules.length; index += 1) {
    const raw = rawRules[index]
    if (!isRecord(raw)) {
      ruleErrors.push({ index, reason: 'not-an-object' })
      continue
    }
    const rawId = typeof raw['id'] === 'string' ? raw['id'].trim() : ''
    if (rawId === '' || !RULE_ID_PATTERN.test(rawId)) {
      ruleErrors.push({ index, ...(rawId === '' ? {} : { ruleId: rawId }), reason: 'invalid-rule-id' })
      continue
    }
    if (seenIds.has(rawId)) {
      ruleErrors.push({ index, ruleId: rawId, reason: 'duplicate-rule-id' })
      continue
    }
    const rawName = typeof raw['name'] === 'string' ? raw['name'].trim() : ''
    if (rawName === '' || rawName.length > RULE_NAME_MAX) {
      ruleErrors.push({ index, ruleId: rawId, reason: 'invalid-rule-name' })
      continue
    }
    if (seenNames.has(rawName)) {
      ruleErrors.push({ index, ruleId: rawId, reason: 'duplicate-rule-name' })
      continue
    }
    const rawVersion = raw['dataDirsVersion']
    if (rawVersion !== undefined && rawVersion !== 1 && rawVersion !== 2) {
      ruleErrors.push({ index, ruleId: rawId, reason: 'invalid-data-dirs-version' })
      continue
    }
    const rawDataDirs = raw['dataDirs']
    if (!Array.isArray(rawDataDirs)) {
      ruleErrors.push({ index, ruleId: rawId, reason: 'invalid-data-dirs' })
      continue
    }

    seenIds.add(rawId)
    seenNames.add(rawName)
    const dataDirsVersion: 1 | 2 = rawVersion === 1 ? 1 : 2
    let source: PluginDataSource | null = null
    if (rawDataDirs.length > 0) {
      const sourceId = sourceIdOf(rawId)
      const parsed = parseDeclaredAreas(sourceId, {
        dsh: { dataDirsVersion, dataDirs: rawDataDirs },
      }, { allowDirectAbsolutePath: true })
      for (const item of parsed.dropped) {
        dropped.push({ ruleId: rawId, path: String(item.path), reason: String(item.reason) })
      }
      for (const item of parsed.warnings) {
        warnings.push({ ruleId: rawId, path: String(item.path), field: String(item.field), value: String(item.value) })
      }
      areasTruncated += parsed.areasTruncated
      if (parsed.source !== null) {
        source = {
          ...parsed.source,
          id: sourceId,
          packages: [sourceId],
          evidence: 'measured',
          groupLabel: rawName,
        }
      }
    }
    interim.push({ id: rawId, name: rawName, dataDirsVersion, dataDirs: rawDataDirs, source })
  }

  // 跨规则重叠：先声明者拥有该区域；后来规则的重叠区域被剔除并报告（读取侧 fail-safe）。
  const seenByRoot = new Map<string, string[]>()
  const rules: CustomDataRuleSnapshot[] = []
  for (const rule of interim) {
    let source = rule.source
    if (source !== null) {
      const drop = new Set<PluginDataArea>()
      for (const entry of areasForSection([source], 'customData')) {
        const root = String(entry.area.root)
        const relPath = String(entry.area.relPath)
        if (overlapsEarlierArea(seenByRoot, root, relPath)) {
          drop.add(entry.area)
          dropped.push({ ruleId: rule.id, path: relPath, reason: 'duplicate-rule-path' })
          continue
        }
        const list = seenByRoot.get(root) ?? []
        list.push(relPath)
        seenByRoot.set(root, list)
      }
      if (drop.size > 0) {
        const areas = source.areas.filter((area) => !drop.has(area))
        source = areas.length === 0 ? null : { ...source, areas }
      }
    }
    rules.push({
      id: rule.id,
      name: rule.name,
      dataDirsVersion: rule.dataDirsVersion,
      dataDirs: rule.dataDirs,
      source,
    })
  }
  return {
    rules,
    sources: rules.flatMap((rule) => (rule.source === null ? [] : [rule.source])),
    dropped,
    warnings,
    areasTruncated,
    ruleErrors,
  }
}

function snapshotFromText(text: string): CustomDataRulesSnapshot {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { exists: true, raw: null, ...emptyParse(error instanceof Error ? error.message : String(error)) }
  }
  return { exists: true, raw, ...parseCustomDataRules(raw) }
}

/** 读取并解析规则文件；不存在/坏 JSON 不抛错，交给调用方展示诊断。 */
export async function readCustomDataRules(homeDir: string): Promise<CustomDataRulesSnapshot> {
  let text: string
  try {
    text = await readFile(customRulesPath(homeDir), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { exists: false, raw: null, ...emptyParse() }
    return { exists: false, raw: null, ...emptyParse(error instanceof Error ? error.message : String(error)) }
  }
  return snapshotFromText(text)
}

/**
 * 同步读取版本（sync v2 的对象路径解析/目标授权需要在同步函数里即时取规则）。
 * 与异步版本共用同一份解析。
 */
export function readCustomDataRulesSync(homeDir: string): CustomDataRulesSnapshot {
  let text: string
  try {
    text = readFileSync(customRulesPath(homeDir), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { exists: false, raw: null, ...emptyParse() }
    return { exists: false, raw: null, ...emptyParse(error instanceof Error ? error.message : String(error)) }
  }
  return snapshotFromText(text)
}

/** 保存规则文件（调用方负责协议校验/错误出口；此函数只写文件）。 */
export async function writeCustomDataRules(homeDir: string, declaration: CustomDataRulesFile): Promise<void> {
  const file = customRulesPath(homeDir)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(declaration, null, 2)}\n`, 'utf8')
}
