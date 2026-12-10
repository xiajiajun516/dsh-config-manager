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
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'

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

test('P-02 复用布局原语；五计数允许走稿的设计层（2026-12-10 口径变更）', () => {
  assert.match(PAGE_TOP_CODE, /from '[^']*common\/layout\/index\.ts'/, '页头必须走 layout 原语')

  assert.match(PAGE_TOP_CODE, /<PageHeader\b/)
  assert.match(PAGE_TOP_CODE, /<Toolbar\b/)
  // 2026-12-10 口径变更（用户裁定）：五计数按设计稿（`sync-main.html` 的 `.sy-counts` 五列网格）
  // 渲染，不再强制 `StatTiles` —— 稿是视觉唯一依据，StatTiles 的格子宽度/字号与稿对不上。
  // 底线保留：必须存在一处计数渲染，防止整块被删掉。
  assert.ok(
    /<StatTiles\b/.test(PAGE_TOP_CODE) || /css\.syCounts\b/.test(PAGE_TOP_CODE),
    '必须有五计数渲染（StatTiles 或设计层 syCounts）',
  )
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
  assert.match(CARD_CODE, /\{ id: MENU_CLEAR, label: t\('channel\.clear'\), danger: true \}/)
  // 分隔线是数据不是伪元素（MoreMenu 2026-12-09 支持 kind: 'separator'）
  assert.match(CARD_CODE, /\{ kind: 'separator' \}/, '断开分组前必须有一条分隔线')
  // 反向自检
  assert.match('<div className={css.actionRowTop}>', /css\.actionRowTop/)
})

test('P-09 卡片上的「N 个待推」只在有数且大于 0 时出徽章', () => {
  assert.match(CARD_CODE, /pendingCount !== undefined && pendingCount > 0/)
  assert.match(CARD_CODE, /t\('syncflow\.pendingCount', \{ n: String\(pendingCount\) \}\)/)
  // 反向自检：把 > 0 去掉就会给 0 也画一枚「0 个待推」
  assert.doesNotMatch(CARD_CODE, /pendingCount !== undefined && pendingCount >= 0/)
})

/* ------------------------------------------------- SY-08 页面级提示条（2026-12-09） */

const PROGRESS = read('v2/SyncV2TaskProgress.tsx')
const PROGRESS_CODE = stripComments(PROGRESS)
const V2_SECTION = read('v2/SyncV2Section.tsx')
const V2_SECTION_CODE = stripComments(V2_SECTION)
const READ_MODELS = readFileSync(join(DIR, '../../../ui/sync-v2/read-models.ts'), 'utf8')

test('P-10 页头渲染两条提示条，冲突条带去处理动作', () => {
  assert.match(PAGE_TOP_CODE, /\{alerts\.map\(/)
  assert.match(PAGE_TOP_CODE, /alert\.kind === 'conflict'/)
  assert.match(PAGE_TOP_CODE, /t\('syncflow\.alertResolve'\)/, '冲突条必须有「去处理」')
  assert.match(PAGE_TOP_CODE, /t\('syncflow\.syncFailed'\)/, '失败条必须说明这是上次失败')
  assert.match(PAGE_TOP_CODE, /alert\.reason/, '失败条必须给原因原文')
  // 复用的两个既有键（不许另造两句同义文案）
  assert.match(PAGE_TOP_CODE, /t\('autosync\.pendingMerge'/)
  // 壳层把两份事实传进来
  assert.match(PANEL_CODE, /alerts=\{pageTop\.alerts\}/)
  assert.match(PANEL_CODE, /onResolveConflict=\{/)
  // 反向自检：提示条不许退化成 toast（一次性反馈会让人几分钟后什么都看不到）
  assert.doesNotMatch(PAGE_TOP_CODE, /toast\./)
})

test('P-11 执行日志的展开态在装配层，视图只读 props', () => {
  assert.match(V2_SECTION_CODE, /const \[logOpenIds, setLogOpenIds\] = useState/)
  assert.match(V2_SECTION_CODE, /logOpen=\{isLogOpen\}/)
  assert.match(V2_SECTION_CODE, /onToggleLog=\{toggleLog\}/)
  // 视图侧：不许自持状态（view-01 已管，这里钉日志这一块没破例）
  assert.doesNotMatch(PROGRESS_CODE, /\buseState\b/)
  assert.match(PROGRESS_CODE, /logOpen\?: \(taskId: string\) => boolean/)
})

test('P-12 日志行渲染前过 redact，且用现成的等宽块类', () => {
  assert.match(PROGRESS_CODE, /redact\(line\)/, '命令行里的远端地址与用户名必须脱敏')
  // 两个类各管一件事：v2LogBlock 定高（DS 官 W117）、conflictPreviewText 给等宽与 pre-wrap
  assert.match(PROGRESS_CODE, /css\.v2LogBlock \+ ' ' \+ css\.conflictPreviewText/, '限高用 W117 落地的 v2LogBlock')
  // 没有日志就没有折叠头
  assert.match(PROGRESS_CODE, /log !== null && onToggleLog !== undefined/)
  // 反向自检
  assert.match('const x = redact(line)', /redact\(line\)/)
})

test('P-13 任务行投影带 log（契约字段不再丢在投影层）', () => {
  assert.match(READ_MODELS, /log: readonly string\[\]/, 'SyncV2TaskRow 必须投影 log')
  assert.match(READ_MODELS, /log: task\.log \?\? \[\]/)
  // 反向自检：去掉 ?? [] 会让「没日志」变成 undefined，折叠判据当场失效
  assert.doesNotMatch(READ_MODELS, /log: task\.log,/)
})
