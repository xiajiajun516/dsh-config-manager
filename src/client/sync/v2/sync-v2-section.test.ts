/**
 * Sync 2.0 区块（装配层）的**结构性**测试（WS-F 第二轮）。
 *
 * 本仓没有 jsdom，装配层跑不起来；但这一轮真正要紧的是「谁在什么时候取数」——
 * 而它恰好可以完全从源码形状上判定：
 *
 * 1. **默认收起**：`open` 的初值必须是 `false`（`useState(true)` 一出现就是「一进页面拉三发」）。
 * 2. **收起态零请求**：唯一的自动取数点是带 `!open || loaded` 守卫的 effect，且没有轮询。
 * 3. **只经 SyncApi**：不出现 `fetch(`，三个方法名齐全（AGENTS.md：组件禁止直接 fetch）。
 * 4. **失败不升级**：请求失败落成 `state-unreadable + request-failed`，不 `throw` 到整页。
 * 5. **O 兜底禁令**：不写 `?? 0` / `|| 0` / `Math.round` / `ratio` —— 读不出就说读不出，
 *    「0」只能来自引擎（计划 §11 R2）。
 * 6. **挂载点只有一处**：`SyncPanel` 里恰好渲染一次，且没有被塞进新页面。
 *
 * 每条都配一条反向自检（往样本里塞违规片段必须被抓到），避免守卫因正则失效而永远绿灯。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { en, zh } from '../i18n/sync-locales.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const SECTION_PATH = join(DIR, 'SyncV2Section.tsx')
const PANEL_PATH = join(DIR, '../views/SyncPanel.tsx')
const CSS_PATH = join(DIR, '../../config-manager.module.css')

const sectionRaw = readFileSync(SECTION_PATH, 'utf8')
const panelRaw = readFileSync(PANEL_PATH, 'utf8')
const cssRaw = readFileSync(CSS_PATH, 'utf8')

/** 去注释再看形状：头部说明文字会引用被禁的 API 名，那是解释不是代码。 */
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const section = stripComments(sectionRaw)
const panel = stripComments(panelRaw)

/* ------------------------------------------------------------ 默认收起 */

test('section-01：折叠初值是 false（默认收起，不是默认摊开）', () => {
  assert.match(section, /const \[open, setOpen\] = useState\(false\)/)
  assert.doesNotMatch(section, /useState\(true\)/)
  // 反向自检：默认摊开的样本必须被同一条规则抓到
  const bad = 'const [open, setOpen] = useState(true)'
  assert.match(bad, /useState\(true\)/)
})

/* ------------------------------------------------- 收起态零请求 / 无轮询 */

test('section-02：自动取数只有一处，且带「已展开且未取过」守卫', () => {
  assert.match(section, /if \(!open \|\| loaded\) return/)
  /** `void loadAll()` 的出现次数：效应里一次 + 刷新回调里一次。多出来的就是偷偷拉数。 */
  assert.equal(section.match(/void loadAll\(\)/g)?.length, 2)
  // 反向自检：去掉守卫的写法必须被同一条断言抓到
  assert.doesNotMatch('void loadAll()', /if \(!open \|\| loaded\) return/)
})

test('section-03：没有定时器（无轮询、无自走时钟）', () => {
  assert.doesNotMatch(section, /setInterval\(/)
  assert.doesNotMatch(section, /setTimeout\(/)
  // 反向自检
  assert.match('setInterval(run, 5000)', /setInterval\(/)
})

test('section-04：卸载后有活标记，await 回来不再落状态', () => {
  assert.match(section, /const alive = useRef\(true\)/)
  assert.match(section, /alive\.current = false/)
  assert.match(section, /if \(!alive\.current\) return/)
})

/* ------------------------------------------------------------ 只经 api */

test('section-05：不发裸请求，三个读方法齐全（组件禁止直接 fetch）', () => {
  assert.doesNotMatch(section, /\bfetch\(/)
  for (const method of ['getSyncV2Tasks', 'getSyncV2Dashboard', 'getSyncV2Devices']) {
    assert.match(section, new RegExp(`api\\.${method}\\(`), `缺少 ${method}`)
  }
  // 反向自检：裸 fetch 必须被同一条规则抓到
  assert.match('await fetch(path)', /\bfetch\(/)
})

test('section-06：传输失败落成「读不出」，不 throw 到整页', () => {
  assert.match(section, /reason: 'state-unreadable', detail: 'request-failed'/)
  assert.match(section, /Promise\.allSettled/)
  assert.doesNotMatch(section, /throw new /)
})

/* ------------------------------------------------------- 诚实渲染（无 0 兜底） */

test('section-07：不写 0 兜底、不做换算（读不出就说读不出）', () => {
  for (const forbidden of ['?? 0', '|| 0', 'Math.round', 'ratio', 'percent']) {
    assert.equal(section.includes(forbidden), false, `装配层不得出现 ${forbidden}`)
  }
  // 反向自检
  assert.equal('const n = value ?? 0'.includes('?? 0'), true)
})

test('section-08：三张卡的顺序固定，且各拿自己的答案（直传，不加工）', () => {
  /** 必须带空白再匹配：`useState<SyncV2DashboardView>` 这类类型实参也以 `<SyncV2Dashboard` 开头。 */
  const order = ['SyncV2TaskProgress', 'SyncV2Dashboard', 'SyncV2Devices']
  const positions = order.map((tag) => section.search(new RegExp('<' + tag + '\\s')))
  for (const [i, pos] of positions.entries()) assert.ok(pos >= 0, `${order[i]} 未渲染为 JSX`)
  assert.ok(positions[0]! < positions[1]!, '任务进度必须在概览之前')
  assert.ok(positions[1]! < positions[2]!, '概览必须在设备之前')
  assert.match(section, /<SyncV2TaskProgress\s+result=\{tasks\}/)
  assert.match(section, /result=\{dashboard\}/)
  assert.match(section, /result=\{devices\}/)
})

test('section-09：props 只有 api 与 t（没有百分比类入参）', () => {
  const block = section.slice(section.indexOf('export interface SyncV2SectionProps'), section.indexOf('/** 折叠体 id'))
  assert.match(block, /api: SyncApi/)
  assert.match(block, /t: TranslateNS<'config-manager-sync'>/)
  for (const forbidden of ['percent', 'ratio', 'done', 'total']) {
    assert.equal(block.includes(forbidden), false, `props 不得出现 ${forbidden}`)
  }
})

/* -------------------------------------------------------- 字典与样式落点 */

test('section-10：引用的区块标题在中英两侧都存在', () => {
  assert.equal(typeof zh['v2.section.title'], 'string')
  assert.equal(typeof en['v2.section.title'], 'string')
  assert.ok(zh['v2.section.title'].length > 0)
  assert.ok(en['v2.section.title'].length > 0)
  assert.match(section, /t\('v2\.section\.title'\)/)
})

test('section-11：用到的类名都在样式表里（漏一个就是运行时空白）', () => {
  for (const name of ['v2Card', 'cardTitleRow', 'groupLabel', 'statusSpacer', 'iconBtn']) {
    assert.match(cssRaw, new RegExp(`\\.${name}[\\s,{:]`), `样式表缺少 .${name}`)
  }
})

/* -------------------------------------------------------------- 挂载点 */

test('section-12：SyncPanel 恰好挂载一次，且没有新增页面', () => {
  assert.match(panel, /import \{ SyncV2Section \} from '[^']*v2\/SyncV2Section\.tsx'/)
  assert.equal(panel.match(/<SyncV2Section /g)?.length, 1)
  // 挂载点在根 div 内部（不在文件外、不是自成页面）
  assert.ok(panel.indexOf('<SyncV2Section ') < panel.lastIndexOf('</div>'))
  assert.ok(panel.indexOf('<SyncV2Section ') > panel.indexOf('const channelSkeleton'))
  // 反向自检：出现两次必须被抓到
  assert.equal('<SyncV2Section /><SyncV2Section />'.match(/<SyncV2Section /g)?.length, 2)
})

/* -------------------------------------------- 读不出就说读不出（三张卡同一条铁律） */

test('section-13：三张卡对 available:false 都出 UnavailableNote，且不用 0 兜底', () => {
  const viewFiles = ['SyncV2TaskProgress.tsx', 'SyncV2Dashboard.tsx', 'SyncV2Devices.tsx'] as const
  for (const file of viewFiles) {
    const code = stripComments(readFileSync(join(DIR, file), 'utf8'))
    assert.match(code, /<SyncV2UnavailableNote/, `${file} 未在「读不出」分支出说明`)
    for (const forbidden of ['?? 0', '|| 0', '}: 0}']) {
      assert.equal(code.includes(forbidden), false, `${file} 不得出现 ${forbidden}`)
    }
  }
  // 反向自检：0 兜底样本必须被同一条规则抓到
  assert.equal('<span>{view.attention ?? 0}</span>'.includes('?? 0'), true)
})
