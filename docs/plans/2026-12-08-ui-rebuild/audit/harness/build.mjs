/**
 * 还原比对夹具的打包器 —— 用项目已装的 rolldown + lightningcss，复用 tsdown 的 CSS Modules 逻辑。
 * 输出单文件 IIFE（file:// 可直接加载），产物与本目录同级（`harness.js`，不进版本库）。
 *
 * 为什么 CSS 要当 JS 编：rolldown 1.x 不再打包 CSS，所以所有 .css 都在插件里编译成
 * 「注入 style + 导出模块」的虚拟 JS 模块。`@deepseek-ai/*` 一律 external：宿主运行时才提供。
 *
 * 跑法：node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'rolldown'
import { transform as transformCss } from 'lightningcss'

const CSS_VIRTUAL_PREFIX = '\0harness-css:'
const here = import.meta.dirname

function cssVirtualId(filePath) {
  return `${CSS_VIRTUAL_PREFIX}${filePath.replace(/\.css$/i, '.css.js')}`
}

function cssPlugin() {
  return {
    name: 'harness:css',
    resolveId(source, importer) {
      if (typeof source !== 'string' || !source.endsWith('.css')) return null
      if (source.startsWith('data:')) return null
      const base = importer ? dirname(importer) : process.cwd()
      return { id: cssVirtualId(resolve(base, source)), moduleSideEffects: true }
    },
    load(id) {
      if (!id.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const filePath = id.slice(CSS_VIRTUAL_PREFIX.length).replace(/\.css\.js$/i, '.css')
      const isModule = /\.module\.css$/i.test(filePath)
      const code = readFileSync(filePath, 'utf8')
      const result = transformCss({ filename: filePath, code: Buffer.from(code), cssModules: isModule, minify: false })
      const classes = {}
      if (result.exports) {
        for (const [key, value] of Object.entries(result.exports)) {
          if (value && typeof value === 'object' && typeof value.name === 'string') classes[key] = value.name
        }
      }
      const css = Buffer.from(result.code).toString('utf8')
      const tag = `harness:${filePath.replace(/[\\/]/g, '_')}`
      const lines = [
        `const css = ${JSON.stringify(css)};`,
        `if (typeof document !== "undefined" && document.querySelector('style[data-tag="${tag}"]') === null) {`,
        `  const el = document.createElement("style");`,
        `  el.dataset.tag = "${tag}";`,
        '  el.textContent = css;',
        '  document.head.appendChild(el);',
        '}',
      ]
      if (isModule) lines.push(`export default ${JSON.stringify(classes)};`)
      else lines.push('export default {};')
      return { code: lines.join('\n'), map: null, moduleType: 'js' }
    },
  }
}

const res = await build({
  input: resolve(here, 'entry.tsx'),
  output: { file: resolve(here, 'harness.js'), format: 'iife', name: 'Harness' },
  platform: 'browser',
  external: [/^@deepseek-ai\//, /^node:/],
  plugins: [cssPlugin()],
  onwarn(w) { if (!/PLUGIN_TIMINGS|SOURCEMAP|CIRCULAR_DEPENDENCY|MODULE_LEVEL_DIRECTIVE/.test(String(w.code))) console.warn('WARN', w.code, w.message) },
})
console.log('BUILD OK', JSON.stringify(res.output?.map?.((o) => o.fileName) ?? []))
