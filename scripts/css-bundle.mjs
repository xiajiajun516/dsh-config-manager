/**
 * CSS `@import` 扁平展开器 —— 供 `tsdown.config.ts`、CSS 守卫测试与 `scripts/check-css-orphans.mjs` 共用。
 *
 * 为什么需要它：`src/client/config-manager.module.css` 是显式层叠清单，真正样式按层/域拆在
 * `src/client/styles/<layer>/*.css`。打包前按清单顺序内联拼接后再送给 lightningcss，
 * 既保住单一 CSS Module 命名空间（`.section` 后代规则 / `@keyframes` / `@media` 零破坏），
 * 又让构建与所有源码级守卫共享同一份读取逻辑。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const IMPORT_LINE_RE = /^\s*@import\s+(?:url\(\s*)?['"]([^'"]+)['"]\s*\)?\s*;\s*$/

/** 去注释但保留换行结构（用于行号定位与语法扫描）。 */
export function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

/**
 * 提取文本中的顶级 `@import "..."` 列表（按出现顺序）。
 * 只识别整行 `@import`，注释内的 `@import` 会被忽略。
 */
export function parseCssImports(css) {
  const stripped = stripCssComments(css.replace(/\r\n?/g, '\n'))
  const out = []
  const lines = stripped.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(IMPORT_LINE_RE)
    if (m) out.push({ specifier: m[1], line: i + 1 })
  }
  return out
}

/**
 * 按 `@import` 顺序递归展开入口 CSS 文件。
 *
 * - 遇到缺失文件或循环 `@import` 立即抛错（绝不静默跳过）。
 * - `files`：所有被 `@import` 展开的子文件绝对路径（不含入口本身，供 bundler `addWatchFile`）。
 * - `sources`：每个被展开的叶子片段 `{ file, content }`（供按文件报准确行号）。
 */
export function loadCssBundle(entryPath) {
  const absEntry = resolve(entryPath)
  const files = []
  const seenFiles = new Set()
  const sources = []

  function expand(filePath, stack) {
    if (!existsSync(filePath)) {
      throw new Error(`Missing CSS @import target: ${filePath}`)
    }
    if (stack.has(filePath)) {
      const chain = [...stack, filePath].join(' -> ')
      throw new Error(`Circular CSS @import detected: ${chain}`)
    }
    stack.add(filePath)

    const raw = readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n')
    const imports = parseCssImports(raw)
    if (imports.length === 0) {
      sources.push({ file: filePath, content: raw })
      stack.delete(filePath)
      return raw
    }

    const dir = dirname(filePath)
    const strippedLines = stripCssComments(raw).split('\n')
    const rawLines = raw.split('\n')
    const outChunks = []
    let hasNonImportCode = false

    for (let i = 0; i < rawLines.length; i++) {
      const m = strippedLines[i].match(IMPORT_LINE_RE)
      if (m) {
        const target = resolve(dir, m[1])
        if (!seenFiles.has(target)) {
          seenFiles.add(target)
          files.push(target)
        }
        outChunks.push(expand(target, stack))
      } else {
        if (strippedLines[i].trim() !== '') hasNonImportCode = true
        outChunks.push(rawLines[i])
      }
    }

    if (hasNonImportCode) {
      sources.push({ file: filePath, content: raw })
    }

    stack.delete(filePath)
    return outChunks.join('\n')
  }

  const css = expand(absEntry, new Set())
  return { css, files, sources }
}

/** 便捷封装：直接返回展开后的完整 CSS 字符串（统一 LF 换行）。 */
export function loadBundledCss(entryPath) {
  return loadCssBundle(entryPath).css
}
