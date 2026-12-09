/**
 * SY-01 主屏 + SY-02 通道卡的**接线守卫**（源码级，无 jsdom）。
 *
 * 这一轮改的失败模式有三种，各自钉一条：
 *  1. 概览只看当前通道（`v2/diff` 比的是 `sync-config.json` 的单一 transport）——
 *     给别的通道也塞「无改动」就是编数据；
 *  2. 页头/概览是**视图**：不许自持状态、不许自己取数（与 `view-01` 同口径）；
 *  3. 通道卡的低频动作必须走 `MoreMenu mode='command'`（5 颗并排按钮已删）——
 *     并排时每颗都像主行动，用户看不出先按哪颗。
 *
 * 每条源码断言都带反向自检：把违规片段塞进样本必须被抓到。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from './sync-locales.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const CSS_PATH = join(DIR, '../config-manager.module.css')

const read = (file: string): string => readFileSync(join(DIR, file), 'utf8')

/** 去注释再看形状：组件头部的说明会引用被禁的 API 名，那是解释不是代码。 */
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const PAGE_TOP = read('SyncPageTop.tsx')
const PAGE_TOP_CODE = stripComments(PAGE_TOP)
const PANEL = read('SyncPanel.tsx')
const PANEL_CODE = stripComments(PANEL)
const CARD = read('SyncChannelEntryCard.tsx')
const CARD_CODE = stripComments(CARD)
const HOOK = read('use-sync-diff.ts')
const HOOK_CODE = stripComments(HOOK)

/** 自持状态 / 网络：展示层一律不许出现。 */
const SELF_DRIVEN = /\b(useState|useEffect|useReducer|useSyncExternalStore|setInterval|setTimeout|fetch\(|XMLHttpRequest)\b/

test('P-01 页头与概览是视图：无状态、无定时器、不发请求', () => {
  assert.doesNotMatch(PAGE_TOP_CODE, SELF_DRIVEN, 'SyncPageTop 出现了自持状态/定时器/网络调用')
  // 反向自检：塞一个 useState 必须被抓到
  assert.match('const [a, b] = useState(0)', SELF_DRIVEN)
})

test('P-02 复用布局与控件原语，不自绘页面骨架', () => {
  assert.match(PAGE_TOP_CODE, /from '\.\.\/common\/layout\/index\.ts'/, '页头必须走 layout 原语')
  assert.match(PAGE_TOP_CODE, /<PageHeader\b/)
  assert.match(PAGE_TOP_CODE, /<Toolbar\b/)
  assert.match(PAGE_TOP_CODE, /from '\.\.\/common\/controls\/index\.ts'/, '四格必须走 controls 原语')
  assert.match(PAGE_TOP_CODE, /<StatTiles\b/)
  // 不自绘 statusSpacer（PageHeader/Toolbar 内部已给）
  assert.doesNotMatch(PAGE_TOP_CODE, /statusSpacer/)
})

test('P-03 页头四格引用的每个 css.X 都在样式表里有定义', () => {
  const css = readFileSync(CSS_PATH, 'utf8')
  const used = new Set<string>()
  for (const match of PAGE_TOP_CODE.matchAll(/\bcss\.([A-Za-z0-9_]+)/g)) used.add(match[1]!)
  assert.ok(used.size >= 2, '收集到的类名太少，正则可能失效：' + String(used.size))
  const missing = [...used].filter((name) => !new RegExp('\\.' + name + '\\s*[,{]').test(css))
  assert.deepEqual(missing, [], '样式表里缺这些类：' + JSON.stringify(missing))
})

test('P-04 新增字典键 zh/en 都在，且占位符两侧一致', () => {
  const NEW_KEYS = [
    'syncflow.pendingCount',
    'syncflow.overviewUnreadable',
    'channel.actions',
    'channel.retryUnlanded',
  ] as const
  const zhMissing = NEW_KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = NEW_KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
  for (const key of ['syncflow.pendingCount', 'channel.retryUnlanded'] as const) {
    assert.ok(zh[key].includes('{n}'), `${key} 的 zh 缺 {n} 占位`)
    assert.ok(en[key].includes('{n}'), `${key} 的 en 缺 {n} 占位`)
  }
})

test('P-05 页面挂一个 SyncPageTop，且不再自己渲染标题区', () => {
  assert.equal((PANEL.match(/<SyncPageTop\b/g) ?? []).length, 1)
  assert.match(PANEL, /<SyncPageTop[\s\S]*?headline=\{pageTop\.headline\}/)
  assert.match(PANEL, /overview=\{pageTop\.overview\}/)
  // 标题区与入口行搬到组件里：主文件不再自己画 SectionTitle / actionRowTop
  assert.doesNotMatch(PANEL_CODE, /<SectionTitle\b/, 'SyncPanel 仍在自绘标题区')
  assert.doesNotMatch(PANEL_CODE, /css\.actionRowTop/, 'SyncPanel 仍在自绘入口行')
  // 反向自检
  assert.match('<SectionTitle title={x} />', /<SectionTitle\b/)
})

test('P-06 概览只喂当前生效通道（别的通道拿 undefined，不拿 0）', () => {
  // 收窄判定在 hook 里（主文件有体量棘轮），断言语义而不断言所在文件
  assert.match(HOOK_CODE, /target === channel && overview\.kind === 'ready'/, '待推数没有按通道收窄')
  assert.match(PANEL_CODE, /pendingCount=\{pageTop\.pendingOf\(channel\)\}/)
  // 反向自检：无条件传 overview.pending 会被抓（那会给每条通道都塞同一份事实）
  assert.doesNotMatch(PANEL_CODE, /pendingCount=\{overview\.pending\}/)
})

test('P-07 取数只在已配置时发生，且不轮询', () => {
  assert.match(HOOK_CODE, /useSyncDiff\(api: SyncApi, enabled: boolean\)/)
  assert.match(HOOK_CODE, /if \(!enabled\) \{/, '未配置时必须早退（不发请求）')
  assert.match(HOOK_CODE, /apiRef\.current\.previewDiff\(\)/, '取数必须走类型化 api')
  assert.doesNotMatch(HOOK_CODE, /\bfetch\(/, 'hook 禁止直接 fetch')
  assert.doesNotMatch(HOOK_CODE, /setInterval/, '禁止轮询')
  // 反向自检
  assert.match('window.setInterval(fn, 1000)', /setInterval/)
})

test('P-08 通道卡低频动作走 ⋯ 命令菜单，并排按钮行已删', () => {
  assert.match(CARD_CODE, /<MoreMenu\b[\s\S]*?mode="command"/, '通道卡必须用命令模式的 MoreMenu')
  assert.doesNotMatch(CARD_CODE, /css\.actionRowTop/, '旧的并排动作行必须删掉')
  // 五项 + 产品独有的裁决冲突
  for (const id of ['MENU_CONFIG', 'MENU_SETTINGS', 'MENU_AUTOSYNC', 'MENU_MERGE', 'MENU_RETRY', 'MENU_CLEAR']) {
    assert.ok(CARD_CODE.includes(id), '缺菜单项：' + id)
  }
  // 断开是 danger，不进折叠、不躲二级页
  assert.match(CARD_CODE, /id: MENU_CLEAR, label: t\('channel\.clear'\), danger: true/)
  // 反向自检
  assert.match('<div className={css.actionRowTop}>', /css\.actionRowTop/)
})

test('P-09 卡片上的「N 个待推」只在有数且大于 0 时出徽章', () => {
  assert.match(CARD_CODE, /pendingCount !== undefined && pendingCount > 0/)
  assert.match(CARD_CODE, /t\('syncflow\.pendingCount', \{ n: String\(pendingCount\) \}\)/)
  // 反向自检：把 > 0 去掉就会给 0 也画一枚「0 个待推」
  assert.doesNotMatch(CARD_CODE, /pendingCount !== undefined && pendingCount >= 0/)
})
