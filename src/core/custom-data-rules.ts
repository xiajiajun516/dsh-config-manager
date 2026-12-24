/**
 * 自定义数据规则（issue #179）。
 *
 * 规则文件 `$DSH_HOME/dsh-config-manager/custom-data.json` 的内容直接使用插件的
 * `dsh.dataDirs` 协议（`{ dataDirsVersion?, dataDirs: [...] }`），因此解析/校验/诊断全部
 * 复用 `parseDeclaredAreas`（包成 `{ dsh: declaration }`），不复制第二套协议。
 *
 * 规则文件随 `self` 分区导出/导入（见 `SELF_CONFIG_FILES`）；读不到/坏 JSON 不抛错，
 * 返回带 fileError 的空快照，调用方（规则页 / 适配器）据此报告诊断。
 */
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { parseDeclaredAreas } from './plugin-data-registry.ts'
import type { PluginDataSource } from './plugin-data-registry.ts'

export const CUSTOM_DATA_SOURCE_ID = 'custom-data'
/** 相对插件自身配置目录（self adapter 的 `selfDir`，即 `$DSH_HOME/dsh-config-manager`）。 */
export const CUSTOM_DATA_RULES_FILE = 'custom-data.json'

/** 规则文件/规则 API 使用的声明形状（与插件 package.json 的 `dsh` 字段同形）。 */
export interface CustomDataDeclaration {
  readonly dataDirsVersion?: 1 | 2
  readonly dataDirs?: unknown
}

export interface CustomDataParseResult {
  readonly source: PluginDataSource | null
  readonly dropped: ReturnType<typeof parseDeclaredAreas>['dropped']
  readonly warnings: ReturnType<typeof parseDeclaredAreas>['warnings']
  readonly warningsOverflow: number
  readonly areasTruncated: number
}

export interface CustomDataRulesSnapshot extends CustomDataParseResult {
  /** 文件是否存在（false = 尚无规则） */
  readonly exists: boolean
  /** 原始 JSON（坏 JSON / 不存在时 null） */
  readonly raw: unknown
  /** 文件级错误（坏 JSON / 不可读；无错误省略） */
  readonly fileError?: string
}

function customRulesPath(homeDir: string): string {
  return path.join(homeDir, 'dsh-config-manager', CUSTOM_DATA_RULES_FILE)
}

/** 解析一份 `{ dataDirsVersion?, dataDirs }` 声明（包成 package.json 形状交给协议解析器）。 */
export function parseCustomDataDeclaration(declaration: unknown): CustomDataParseResult {
  const parsed = parseDeclaredAreas(CUSTOM_DATA_SOURCE_ID, { dsh: declaration })
  const source = parsed.source === null
    ? null
    : {
        ...parsed.source,
        id: CUSTOM_DATA_SOURCE_ID,
        packages: [CUSTOM_DATA_SOURCE_ID],
        evidence: 'measured' as const,
      }
  return {
    source,
    dropped: parsed.dropped,
    warnings: parsed.warnings,
    warningsOverflow: parsed.warningsOverflow,
    areasTruncated: parsed.areasTruncated,
  }
}

/** 读取并解析规则文件；不存在/坏 JSON 不抛错，交给调用方展示诊断。 */
export async function readCustomDataRules(homeDir: string): Promise<CustomDataRulesSnapshot> {
  let text: string
  try {
    text = await readFile(customRulesPath(homeDir), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      return {
        exists: false,
        raw: null,
        source: null,
        dropped: [],
        warnings: [],
        warningsOverflow: 0,
        areasTruncated: 0,
      }
    }
    return {
      exists: false,
      raw: null,
      source: null,
      dropped: [],
      warnings: [],
      warningsOverflow: 0,
      areasTruncated: 0,
      fileError: error instanceof Error ? error.message : String(error),
    }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return {
      exists: true,
      raw: null,
      source: null,
      dropped: [],
      warnings: [],
      warningsOverflow: 0,
      areasTruncated: 0,
      fileError: error instanceof Error ? error.message : String(error),
    }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      exists: true,
      raw,
      source: null,
      dropped: [],
      warnings: [],
      warningsOverflow: 0,
      areasTruncated: 0,
      fileError: 'custom-data.json must be an object with dataDirs',
    }
  }
  return { exists: true, raw, ...parseCustomDataDeclaration(raw) }
}

/**
 * 同步读取版本（sync v2 的对象路径解析/目标授权需要在同步函数里即时取规则）。
 * 与异步版本共用同一份解析；读不到/坏 JSON 同样返回带 fileError 的空快照。
 */
export function readCustomDataRulesSync(homeDir: string): CustomDataRulesSnapshot {
  const empty: CustomDataRulesSnapshot = {
    exists: false,
    raw: null,
    source: null,
    dropped: [],
    warnings: [],
    warningsOverflow: 0,
    areasTruncated: 0,
  }
  let text: string
  try {
    text = readFileSync(customRulesPath(homeDir), 'utf8')
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return empty
    return { ...empty, fileError: error instanceof Error ? error.message : String(error) }
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { ...empty, exists: true, raw: null, fileError: error instanceof Error ? error.message : String(error) }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...empty, exists: true, raw, fileError: 'custom-data.json must be an object with dataDirs' }
  }
  return { exists: true, raw, ...parseCustomDataDeclaration(raw) }
}

/** 保存规则声明（调用方负责协议校验/错误出口；此函数只写文件）。 */
export async function writeCustomDataRules(homeDir: string, declaration: CustomDataDeclaration): Promise<void> {
  const file = customRulesPath(homeDir)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, `${JSON.stringify(declaration, null, 2)}\n`, 'utf8')
}
