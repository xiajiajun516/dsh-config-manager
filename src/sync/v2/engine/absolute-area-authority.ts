/**
 * 自定义数据 absolute 区域同步授权（issue #179，§6，仅 sync v2）。
 *
 * 对象路径 `@abs/<rootKey>[/<rel>]` 的 rootKey 是规范化后的绝对**规则路径**的哈希；
 * 同步对象面绝不出现原始绝对路径。读/写/恢复都必须有本地 customData 规则：
 * 规则路径与 rootKey 完全匹配，且实际读写经宿主 `absoluteFsOf(root)` 受限门面。
 * 任何缺失/不匹配/符号链接/禁区一律返回 null（调用方 fail-closed：跳过并报告、零写入）。
 */
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

import type { FileSystemFacade, HostContext } from '../../../core/types.ts'
import { readCustomDataRulesSync } from '../../../core/custom-data-rules.ts'
import {
  areasForSection,
  isForbiddenAbsolutePath,
  storedAbsoluteToOsPath,
} from '../../../core/plugin-data-registry.ts'
import {
  checkAncestorSymlinks,
  createTargetSafetyChecker,
  nearestExistingRealpath,
} from '../../../utils/target-safety.ts'

export const ABSOLUTE_OBJECT_PREFIX = '@abs/'
const ROOT_KEY_LENGTH = 32

/** 规范化后的绝对路径 → 稳定 rootKey（跨机同路径同 key；原始路径不进对象面）。 */
export function absoluteRootKey(absRoot: string): string {
  const normalized = path.resolve(absRoot).replace(/\\/g, '/')
  return createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, ROOT_KEY_LENGTH)
}

export interface AbsoluteObjectTarget {
  /** 实际读写的受限门面 */
  readonly fs: FileSystemFacade
  /** 门面内的相对路径（文件规则为 basename，目录规则为对象 rel） */
  readonly rel: string
  /** 规则声明的绝对路径（原样规范化） */
  readonly ruleAbs: string
  /** 目标的绝对路径（用于 lstat / 安全检查） */
  readonly targetAbs: string
}

export interface AbsoluteAreaAuthority {
  /** 本地规则生成的 rootKey 集合（用于报告/测试）。 */
  readonly rootKeys: readonly string[]
  /** 把适配器导出的 `//abs/path` 编码成 `@abs/<rootKey>[/<rel>]`；无匹配规则返回 null。 */
  encode(storedRelativePath: string): string | null
  /** 解析并授权 `@abs/...` 对象路径；无本地规则/越界/安全检查失败返回 null。 */
  resolve(objectPath: string): AbsoluteObjectTarget | null
}

function rootKeyOfObjectPath(objectPath: string): { rootKey: string; rel: string } | null {
  if (!objectPath.startsWith(ABSOLUTE_OBJECT_PREFIX)) return null
  const rest = objectPath.slice(ABSOLUTE_OBJECT_PREFIX.length)
  if (rest === '' || rest.includes('\\')) return null
  const parts = rest.split('/')
  const rootKey = parts[0] ?? ''
  if (rootKey === '' || !/^[0-9a-f]+$/.test(rootKey)) return null
  const relParts = parts.slice(1)
  for (const part of relParts) {
    if (part === '' || part === '.' || part === '..') return null
  }
  return { rootKey, rel: relParts.join('/') }
}

function relInside(absRoot: string, absTarget: string): string | null {
  const rel = path.relative(absRoot, absTarget)
  if (rel === '') return ''
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

function lstatKind(abs: string): 'file' | 'dir' | 'other' | 'missing' {
  try {
    const st = lstatSync(abs)
    if (st.isDirectory()) return 'dir'
    if (st.isFile()) return 'file'
    return 'other'
  } catch {
    return 'missing'
  }
}

export function createAbsoluteAreaAuthority(ctx: HostContext): AbsoluteAreaAuthority {
  const snapshot = readCustomDataRulesSync(ctx.homeDir)
  const entries = snapshot.sources.length === 0 ? [] : areasForSection(snapshot.sources, 'customData')
  const osHome = ctx.osHomeDir !== undefined && ctx.osHomeDir !== '' ? ctx.osHomeDir : homedir()
  const rules: { absRoot: string; rootKey: string }[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (entry.area.root !== 'absolute') continue
    const osPath = storedAbsoluteToOsPath(entry.area.relPath)
    if (osPath === null) continue
    const absRoot = path.resolve(osPath)
    const rootKey = absoluteRootKey(absRoot)
    if (seen.has(rootKey)) continue
    seen.add(rootKey)
    rules.push({ absRoot, rootKey })
  }
  // 长前缀优先：更具体的规则先匹配（编码时选择最长根）
  rules.sort((a, b) => b.absRoot.length - a.absRoot.length)
  const rootsByKey = new Map(rules.map((rule) => [rule.rootKey, rule.absRoot]))

  const safeFacade = (facadeRootAbs: string): FileSystemFacade | null => {
    if (isForbiddenAbsolutePath(facadeRootAbs, osHome)) return null
    if (checkAncestorSymlinks(facadeRootAbs) !== null) return null
    const real = nearestExistingRealpath(facadeRootAbs)
    if (real !== null && isForbiddenAbsolutePath(real, osHome)) return null
    return ctx.absoluteFsOf?.(facadeRootAbs) ?? null
  }

  const encode = (storedRelativePath: string): string | null => {
    // 适配器导出的是包内根引用 `//<stored-abs>`；规则区域的 relPath 是去掉 `//` 的存储形态。
    const osPath = storedAbsoluteToOsPath(
      storedRelativePath.startsWith('//') ? storedRelativePath.slice(2) : storedRelativePath,
    )
    if (osPath === null) return null
    const abs = path.resolve(osPath)
    for (const rule of rules) {
      const rel = relInside(rule.absRoot, abs)
      if (rel === null) continue
      return rel === ''
        ? `${ABSOLUTE_OBJECT_PREFIX}${rule.rootKey}`
        : `${ABSOLUTE_OBJECT_PREFIX}${rule.rootKey}/${rel}`
    }
    return null
  }

  const resolve = (objectPath: string): AbsoluteObjectTarget | null => {
    const parsed = rootKeyOfObjectPath(objectPath)
    if (parsed === null) return null
    const ruleAbs = rootsByKey.get(parsed.rootKey)
    if (ruleAbs === undefined) return null
    const isFileObject = parsed.rel === ''
    if (isFileObject) {
      const kind = lstatKind(ruleAbs)
      if (kind === 'dir') return null
      const parent = path.dirname(ruleAbs)
      const fs = safeFacade(parent)
      if (fs === null) return null
      const checker = createTargetSafetyChecker(parent)
      if (checker(ruleAbs) !== null) return null
      if (checkAncestorSymlinks(ruleAbs, parent) !== null) return null
      return { fs, rel: path.basename(ruleAbs), ruleAbs, targetAbs: ruleAbs }
    }
    const kind = lstatKind(ruleAbs)
    if (kind === 'file' || kind === 'other') return null
    const targetAbs = path.resolve(ruleAbs, parsed.rel)
    const normalizedRoot = path.resolve(ruleAbs)
    if (!targetAbs.startsWith(normalizedRoot + path.sep)) return null
    if (lstatKind(targetAbs) === 'dir') return null
    const fs = safeFacade(normalizedRoot)
    if (fs === null) return null
    if (checkAncestorSymlinks(targetAbs, normalizedRoot) !== null) return null
    const checker = createTargetSafetyChecker(normalizedRoot)
    if (checker(targetAbs) !== null) return null
    return { fs, rel: parsed.rel, ruleAbs: normalizedRoot, targetAbs }
  }

  return {
    rootKeys: rules.map((rule) => rule.rootKey),
    encode,
    resolve,
  }
}
