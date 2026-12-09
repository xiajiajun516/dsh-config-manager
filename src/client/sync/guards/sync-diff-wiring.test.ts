/**
 * SY-10 差异预览的**接线守卫**（源码级，无 jsdom）。
 *
 * 这一屏的失败模式不是「画错了」，而是**接错了**：端点没注册、客户端绕过类型化 api 自己 fetch、
 * `unknown` 被折进别的类、失败只给一句「出错了」。所以这里钉的是链条，不是像素：
 *
 * 1. 路由常量里有 `diff`，且 `SyncApi.previewDiff` 走 `postJsonAnswer` + `syncV2Answer` 两段；
 * 2. 装配层（`SyncDiffDialog`）持有状态、只经 api 取数，**不出现 `fetch`**；
 * 3. 展示层（`SyncDiffView`）**无状态**（与 `sync-v2-views.test.ts` 的 `view-01` 同口径）；
 * 4. `unknown` 有自己的组与自己的提示，不许被折；
 * 5. 用到的每个 `css.X` 都在样式表里有定义（漏一个就是运行时空白）；
 * 6. 新增的每个字典键 zh/en 两侧都存在且非空。
 *
 * 每条源码断言都带反向自检：把违规片段塞进样本必须被抓到，防止正则失效后永远绿灯。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'
import { SYNC_V2_API } from '../../common/infra/routes.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = join(DIR, '../../config-manager.module.css')

/**
 * 阶段 5.7 起 `client/sync` 按职责分目录，被读的部件不再与守卫同层。
 * 因此按**文件名**在整棵 `client/sync` 下递归定位 —— 以后再分目录也不会静默读空。
 */
const SYNC_ROOT = join(DIR, '..')
function findSyncSource(dir: string, name: string): string | null {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) {
      const hit = findSyncSource(p, name)
      if (hit !== null) return hit
    } else if (e.name === name) return p
  }
  return null
}
const read = (file: string): string => {
  const direct = join(SYNC_ROOT, file)
  if (existsSync(direct)) return readFileSync(direct, 'utf8')
  const hit = findSyncSource(SYNC_ROOT, file.split('/').pop() ?? file)
  if (hit === null) throw new Error('client/sync 树下找不到源文件: ' + file)
  return readFileSync(hit, 'utf8')
}

/** 去掉注释再看形状：组件头部的说明会引用被禁的 API 名，那是解释不是代码。 */
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const DIALOG = read('SyncDiffDialog.tsx')
const DIALOG_CODE = stripComments(DIALOG)
const VIEW = read('SyncDiffView.tsx')
const VIEW_CODE = stripComments(VIEW)
const API = read('sync-api.ts')
const PANEL = read('SyncPanel.tsx')

/** 自持状态 / 网络：展示层一律不许出现。 */
const SELF_DRIVEN = /\b(useState|useEffect|useReducer|useSyncExternalStore|setInterval|setTimeout|fetch\(|XMLHttpRequest)\b/

/** 新增的字典键（zh/en 必须都在）。 */
const NEW_KEYS = [
  'syncflow.previewDiff',
  'syncflow.diffTitle',
  'syncflow.diffReadOnly',
  'syncflow.diffTotal',
  'syncflow.diffFilterLabel',
  'syncflow.diffClass.all',
  'syncflow.diffClass.localOnly',
  'syncflow.diffClass.remoteOnly',
  'syncflow.diffClass.both',
  'syncflow.diffClass.new',
  'syncflow.diffClass.conflict',
  'syncflow.diffClass.unknown',
  'syncflow.diffUnknownHint',
  'syncflow.diffNoEntry',
  'syncflow.diffFilterEmpty',
  'syncflow.diffLoading',
  'syncflow.diffRetry',
  'syncflow.diffStageRequest',
  'syncflow.diffStageShape',
  'syncflow.diffStageData',
] as const

test('W-01 路由常量：SYNC_V2_API.diff 指向 /sync/v2/diff', () => {
  assert.match(SYNC_V2_API.diff, /\/sync\/v2\/diff$/)
  // 与宿主注册点同 path（src/routes/sync-v2.ts 的 endpoint path 逐字一致）
  assert.equal(SYNC_V2_API.diff.endsWith('/api/dsh-config-manager/sync/v2/diff'), true)
})

test('W-02 SyncApi.previewDiff 存在，且两段各自成段（request / shape 不混）', () => {
  assert.match(API, /async previewDiff\(\): Promise<SyncDiffFetch>/)
  assert.match(API, /postJsonAnswer<unknown>\(SYNC_V2_API\.diff/)
  assert.match(API, /syncV2Answer<SyncV2DiffView>\(raw, this\.t\)/)
  // 三段互斥的判别联合必须声明出来（不是一个 Result 包异常）
  assert.match(API, /type SyncDiffFetch =/)
  assert.match(API, /readonly stage: 'answer'/)
  assert.match(API, /readonly stage: 'request-failed'/)
  assert.match(API, /readonly stage: 'shape-mismatch'/)
  // 反向自检：把 postJsonAnswer 换成 postJson 必须被抓到（那会把原因码压成一整条错误）
  const broken = API.replace('postJsonAnswer<unknown>(SYNC_V2_API.diff', 'postJson<unknown>(SYNC_V2_API.diff')
  assert.doesNotMatch(broken, /postJsonAnswer<unknown>\(SYNC_V2_API\.diff/)
})

test('W-03 装配层持有状态、只经 api 取数、不自己 fetch', () => {
  assert.match(DIALOG_CODE, /\buseState\b/, '装配层必须持有三态')
  assert.match(DIALOG_CODE, /\buseEffect\b/, '打开即取一次要有 effect')
  assert.match(DIALOG_CODE, /api\.previewDiff\(\)/)
  assert.doesNotMatch(DIALOG_CODE, /\bfetch\(/, '组件禁止直接 fetch')
  // 三段失败各自有分支（不只给一句「出错了」）
  for (const stage of ["'request-failed'", "'shape-mismatch'", "'answer'"]) {
    assert.ok(DIALOG_CODE.includes(stage), '缺失败分支：' + stage)
  }
  // 数据面说不出时复用统一横幅（而不是自己写一句）
  assert.match(DIALOG_CODE, /SyncV2UnavailableNote/)
  // 反向自检
  assert.match('await fetch("/x")', /\bfetch\(/)
})

test('W-04 展示层无状态（与 view-01 同口径）', () => {
  assert.doesNotMatch(VIEW_CODE, SELF_DRIVEN, 'SyncDiffView 出现了自持状态/定时器/网络调用')
  assert.doesNotMatch(VIEW_CODE, /\bfetch\(/)
  // 反向自检：塞一个 useState 必须被抓到
  assert.match('const [a, b] = useState(0)', SELF_DRIVEN)
})

test('W-05 unknown 有自己的键与提示，不许折进别的类', () => {
  assert.ok(VIEW.includes("'syncflow.diffClass.unknown'"), 'unknown 必须有独立的类别键')
  assert.ok(VIEW.includes("'syncflow.diffUnknownHint'"), 'unknown 非空时必须出提示')
  // 分组只经纯模型来（不在组件里手写 filter/merge）
  assert.match(VIEW_CODE, /diffGroups\(view, filter\)/)
  assert.match(VIEW_CODE, /diffUnknownCount\(view\)/)
  assert.doesNotMatch(VIEW_CODE, /class === 'unknown' \? 'both'/, '不许把 unknown 归到 both')
})

test('W-06 页面只挂一个差异预览弹窗，且入口用字典键', () => {
  assert.equal((PANEL.match(/<SyncDiffDialog\b/g) ?? []).length, 1)
  assert.match(PANEL, /<SyncDiffDialog open=\{diffOpen\} api=\{api\}/)
  // 2026-12-09（SY-01 主屏）：入口按钮随页头一起搬进 `SyncPageTop`，键不许因此丢掉
  const pageTop = read('SyncPageTop.tsx')
  assert.match(pageTop, /t\('syncflow\.previewDiff'\)/, '入口按钮用字典键，不硬编码中文')
  // 反向自检：硬编码中文按钮文案必须能被 i18n 守卫口径抓到（这里只钉「用了键」）。
  // 比的是**去注释后的代码**：组件头部说明里会引用这两个中文名，那是解释不是文案。
  assert.equal(PANEL.includes('先看差异') || stripComments(read('SyncPageTop.tsx')).includes('先看差异'), false, '禁止硬编码文案')
})

test('W-07 两个新文件用到的每个 css.X 都在样式表里有定义', () => {
  const css = readFileSync(CSS_PATH, 'utf8')
  const used = new Set<string>()
  for (const src of [DIALOG_CODE, VIEW_CODE]) {
    for (const match of src.matchAll(/\bcss\.([A-Za-z0-9_]+)/g)) used.add(match[1]!)
  }
  assert.ok(used.size >= 5, '收集到的类名太少，正则可能失效：' + String(used.size))
  const missing = [...used].filter((name) => !new RegExp('\\.' + name + '\\s*[,{]').test(css))
  assert.deepEqual(missing, [], '样式表里缺这些类：' + JSON.stringify(missing))
})

test('W-08 新增字典键 zh/en 两侧都存在且非空', () => {
  const zhMissing = NEW_KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = NEW_KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
  // `{n}` / `{status}` 的占位两侧都要有（少一处就是运行时露出花括号）
  assert.ok(zh['syncflow.diffTotal'].includes('{n}') && en['syncflow.diffTotal'].includes('{n}'))
  assert.ok(zh['syncflow.diffStageShape'].includes('{status}') && en['syncflow.diffStageShape'].includes('{status}'))
})
