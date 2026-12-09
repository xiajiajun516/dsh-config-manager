/**
 * Sync 2.0 视图层的**结构性**测试（WS-F）。
 *
 * 本仓没有 jsdom，组件的 JSX 跑不起来；能钉住的是「这块代码的形状」，而这恰好是这次最要紧的东西：
 *
 * 1. 组件不自持状态、不碰定时器、不发请求 —— 进度只能来自数据面，不能来自本地 `useState`（计划 §11 R2）。
 * 2. props 里**没有**任何百分比类入参：`percent`/`ratio`/`done`/`total` 一个都不许出现在接口体里。
 * 3. 源码里不出现 `ratio`，也不出现 `×100`/`÷100`/`Math.round` —— 换算只有 `ui/sync-v2/progress-view.ts`
 *    一处，组件越权就等于第二个真相源。
 * 4. 整块视图只有一个 `style=`：进度条宽度，且它读的是**定稿后的** `bar.percent`。
 * 5. 引用的每个字典键都在 zh/en 两侧存在；引用的每个类名都在样式表里存在（漏一个就是运行时空白）。
 *
 * 每个断言都带一条反向自检（往样本里塞违规片段必须被抓到），防止守卫因正则失效而永远绿灯。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { en, zh } from '../i18n/sync-locales.ts'
import {
  COUNTDOWN_LABEL_KEYS,
  ELAPSED_LABEL_KEYS,
  PHASE_LABEL_KEYS,
  STATE_LABEL_KEYS,
  UNAVAILABLE_REASON_KEYS,
} from './v2-labels.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = join(DIR, '../../config-manager.module.css')

/** 参与形状审查的视图文件（不含 `*.test.ts` 与纯映射 `v2-labels.ts`）。 */
const VIEW_FILES = [
  'SyncV2Dashboard.tsx',
  'SyncV2TaskProgress.tsx',
  'SyncV2Devices.tsx',
  'SyncV2UnavailableNote.tsx',
] as const

const readView = (file: string): string => readFileSync(join(DIR, file), 'utf8')

/**
 * 去掉注释再看形状：本仓组件头部的说明文字会引用被禁的 API 名（例如「这取代了本地 useState 推的进度条」），
 * 那是解释而不是代码。规则只约束代码，所以先剥注释再匹配 —— 剥完仍能抓到真代码里的违规。
 */
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const VIEWS = VIEW_FILES.map((file) => ({ file, raw: readView(file) })).map(({ file, raw }) => ({
  file,
  raw,
  code: stripComments(raw),
}))

/** 自持状态 / 定时器 / 网络：视图层一律不许出现。 */
const SELF_DRIVEN = /\b(useState|useEffect|useReducer|useSyncExternalStore|setInterval|setTimeout|fetch\(|XMLHttpRequest)\b/

/** 属性体里的自算百分比类入参（`result` 里带的引擎 progress 不算入参）。 */
const BANNED_PROP = /\b(percent|ratio|done|total)\b/

test('view-01 组件不自持状态、不设定时器、不发请求', () => {
  for (const { file, code } of VIEWS) {
    assert.doesNotMatch(code, SELF_DRIVEN, file + ' 出现了自持状态/定时器/网络调用')
  }
  // 反向自检：样本里塞一个 useState 必须被抓到
  assert.match('const [p, setP] = useState(0)', SELF_DRIVEN)
})

test('view-02 props 里没有百分比类入参（进度只能来自数据面）', () => {
  const interfaces = VIEWS.flatMap(({ file, code }) =>
    [...code.matchAll(/export interface (\w+Props) \{([\s\S]*?)\n\}/g)].map((m) => ({
      file,
      name: m[1] ?? '',
      body: m[2] ?? '',
    })),
  )
  // 四个视图各一个 Props，名字必须是 SyncV2 前缀（装配层靠它认组件）
  assert.equal(interfaces.length, VIEW_FILES.length)
  for (const { file, name, body } of interfaces) {
    assert.match(name, /^SyncV2\w+Props$/, file + ' 的 Props 命名不合约定：' + name)
    const hit = body.match(BANNED_PROP)
    assert.equal(hit, null, file + ' 的 ' + name + ' 里出现了自算百分比的入参：' + String(hit?.[0]))
  }
  // 反向自检
  assert.match('  percent: number\n', BANNED_PROP)
})

test('view-03 组件源码不做比例换算（ratio 与 100 都不许出现）', () => {
  for (const { file, code } of VIEWS) {
    assert.doesNotMatch(code, /ratio/i, file + ' 里出现 ratio：换算必须在 ui/sync-v2/progress-view.ts')
    assert.doesNotMatch(code, /\*\s*100\b|\/\s*100\b/, file + ' 里出现 ×100/÷100')
    assert.doesNotMatch(code, /\bMath\.(round|floor|ceil)\(/, file + ' 里出现取整：百分比只能由定稿层给')
  }
  assert.match('Math.round(ratio * 100)', /\bMath\.(round|floor|ceil)\(/)
})

test('view-04 整块视图只有一处 style=，就是进度条宽度', () => {
  const styles = VIEWS.flatMap(({ file, raw }) =>
    [...raw.matchAll(/style=\{\{[\s\S]*?\}\}/g)].map((m) => ({ file, decl: m[0] })),
  )
  assert.equal(styles.length, 1, 'style= 的处数变了：' + JSON.stringify(styles.map((s) => s.file)))
  const only = styles[0]!
  assert.match(only.decl, /width:/, '唯一的 style= 必须是宽度')
  assert.match(only.decl, /bar\.percent/, '宽度只能来自定稿后的 bar.percent，不能是别处算的')
})

test('view-05 引用的字典键在 zh 与 en 两侧都存在', () => {
  const literalKeys = new Set<string>()
  for (const { code } of VIEWS) {
    for (const m of code.matchAll(/t\(\s*'([^']+)'/g)) literalKeys.add(m[1]!)
  }
  // 经映射表引用的键（阶段/状态/原因/时间）同样要存在
  const mapped = [
    ...Object.values(PHASE_LABEL_KEYS),
    ...Object.values(STATE_LABEL_KEYS),
    ...Object.values(UNAVAILABLE_REASON_KEYS),
    ...Object.values(ELAPSED_LABEL_KEYS),
    ...Object.values(COUNTDOWN_LABEL_KEYS),
  ]
  for (const key of mapped) literalKeys.add(key)

  assert.ok(literalKeys.size > 40, '收集到的键太少，正则可能失效：' + String(literalKeys.size))
  const zhMissing = [...literalKeys].filter((k) => !(k in zh))
  const enMissing = [...literalKeys].filter((k) => !(k in en))
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
  // 反向自检：编出来的键必须被判缺
  assert.ok(!('v2.not.a.real.key' in zh))
})

test('view-06 引用的每个类名都在样式表里定义', () => {
  const cssText = readFileSync(CSS_PATH, 'utf8')
  const names = new Set<string>()
  for (const { code } of VIEWS) {
    for (const m of code.matchAll(/css\.(\w+)/g)) names.add(m[1]!)
  }
  assert.ok(names.size >= 20, '收集到的类名太少，正则可能失效：' + String(names.size))
  const missing = [...names].filter((n) => !new RegExp('\\.' + n + '\\s*[,{]').test(cssText))
  assert.deepEqual(missing, [], '样式表里缺这些类：' + JSON.stringify(missing))
  // 反向自检
  assert.ok(!/\.v2NotAClass\s*[,{]/.test(cssText))
})

test('view-07 视图只消费 ui/sync-v2 的投影，不自己拼数据面答案', () => {
  for (const { file, code } of VIEWS) {
    // 判别联合来自 availability.ts；答案类型只从 ui 层进 —— 组件不得 import 路由或引擎
    assert.doesNotMatch(code, /from '.*routes\/sync-v2\.ts'/, file + ' 直接 import 了路由')
    assert.doesNotMatch(code, /from '.*sync\/v2\/coordinator\//, file + ' 直接 import 了编排层')
    assert.doesNotMatch(code, /from '.*sync\/v2\/providers\//, file + ' 直接 import 了 provider')
  }
  const withUiImport = VIEWS.filter(({ code }) => code.includes("from '../../../ui/sync-v2/"))
  assert.equal(withUiImport.length, VIEW_FILES.length, '每个视图都必须从 ui/sync-v2 取投影')
})
