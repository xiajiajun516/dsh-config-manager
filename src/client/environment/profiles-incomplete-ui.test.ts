/**
 * cross-F3（t50）客户端守卫：中断的档案复制残留必须以**独立形态**呈现，且**只给删除**。
 *
 * 2026-12-08 换判据：动作行原来的「复制 / 改名 / 删除」三颗并排按钮收进了 `⋯` 命令菜单
 * （`profile-row-menu.ts`），所以**旧的两条源码模式断言**（「字面出现 `caps.duplicate &&`」、
 * 「删除按钮紧跟 `caps.rename` 块闭合」）已随实现失效。换成**行为断言**，证的是旧断言证不到的三件事：
 *   ① 三个动作各自可达（由能力层给出的项逐个在）；
 *   ② 点下去写的是**三种不同**的 state 片段（不是同一个 handler 兜住三个按钮）；
 *   ③ 删除是危险项，且**不受能力限制**（残留行的唯一动作）。
 * 强度高于原断言：原断言只能证明「源码里有个字符串」，行为断言能证明「动作与状态片段的对应关系」。
 *
 * 另保留 4 条**接线**断言（源码模式）：证明组件确实消费了能力层与纯函数，而不是自己另写一套判据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../locales.ts'
import { profileRowCapabilities } from '../../ui/dsh-profiles-view.ts'
import { profileRowMenuItems, profileRowMenuPatch } from './profile-row-menu.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const PANEL_FILES = ['EnvironmentPanel.tsx', 'EnvironmentProfilesView.tsx', 'use-environment-profiles.ts', 'ProfileActionDialogs.tsx']
  .map((f) => path.join(ROOT, 'src', 'client', 'environment', f))
const readPanel = (): string => PANEL_FILES.map((p) => fs.readFileSync(p, 'utf8')).join('\n')

/** 剥掉块注释与行注释（注释里的同名文字会造成假阳性，见 AGENTS.md 的 bundle 扫描教训）。 */
function stripComments(src: string): string {
  return src.replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

const panelSrc = stripComments(readPanel())

/** 档案行的动作行区块（从 data-inline 的 span 到它闭合）。 */
function actionRowBlock(): string {
  const start = panelSrc.indexOf('<span className={css.actionRow} data-inline>')
  assert.ok(start > 0, '找不到档案行动作行（<span className={css.actionRow} data-inline>）')
  const rest = panelSrc.slice(start)
  const end = rest.indexOf('</span>')
  assert.ok(end > 0, '动作行没有闭合')
  return rest.slice(0, end)
}

test('cross-F3 UI：残留行的形态徽章走 profileShapeLabelKey（不是裸 shapeLabelKey）', () => {
  assert.match(panelSrc, /<Badge kind=\{incomplete \? 'warn' : 'info'\}>\{t\(profileShapeLabelKey\(profile\)\)\}<\/Badge>/,
    '行内形态徽章必须由 profileShapeLabelKey 决定，且残留行用 warn 语义')
  assert.ok(!/\{t\(shapeLabelKey\(profile\.shape\)\)\}/.test(panelSrc),
    '行内不得再用裸 shapeLabelKey(profile.shape)（那样残留行会伪装成「自定义」档案）')
})

test('cross-F3 UI：动作行由能力层驱动（复制 / 改名 / 删除各自可达，删除不受限）', () => {
  const block = actionRowBlock()
  // 接线：菜单项来自能力层，组件不另写判据
  assert.match(block, /profileRowMenuItems\(caps\)/, '行内动作菜单的项必须由 profileRowCapabilities 推导')
  assert.match(block, /mode="command"/, '必须是命令语义（menuitem），不是导航用的 menuitemradio')
  // 行为：三项各在，且删除恒在
  const full = profileRowCapabilities({ incomplete: false, isCurrent: false })
  assert.deepEqual(profileRowMenuItems(full).map((i) => i.id), ['duplicate', 'rename', 'delete'])
  // 残留行：只剩删除（本文件的主题不变量）
  const incomplete = profileRowCapabilities({ incomplete: true, isCurrent: false })
  assert.deepEqual(profileRowMenuItems(incomplete).map((i) => i.id), ['delete'],
    '残留行不得出现复制/改名（源清单没写完，注定失败）；删除必须仍在')
  assert.equal(profileRowMenuItems(incomplete)[0]?.danger, true, '删除项必须是危险语义（红字）')
})

test('cross-F3 UI：三个动作写三种互不相同的 state 片段（不是同一个 handler）', () => {
  const ctx = { name: 'web', copyName: 'web-copy', hasNodeModules: false }
  const sigs = (['duplicate', 'rename', 'delete'] as const).map((id) => JSON.stringify(profileRowMenuPatch(id, ctx)))
  assert.equal(new Set(sigs).size, 3, '三个动作的 payload 必须两两不同 —— 这是「接错 handler」的唯一静态判据')
  assert.equal(profileRowMenuPatch('delete', ctx).deleteCurrentConfirmed, false, '删除必须先过二次确认位')
  // 接线：组件确实用纯函数产出 payload，不自己拼字段
  assert.match(panelSrc, /profileRowMenuPatch\(/, '组件必须调用 profileRowMenuPatch 产出状态片段')
})

test('cross-F3 UI：残留行展示来源 / 开始时间 / 目录（目录经 redact）', () => {
  assert.match(panelSrc, /const incomplete = isIncompleteProfileCopy\(profile\)/, '行内判据来自纯函数层')
  assert.match(panelSrc, /const caps = profileRowCapabilities\(profile\)/, '动作能力来自纯函数层')
  assert.match(panelSrc, /t\('profiles\.incomplete\.from', \{ name: copyFacts\.copiedFrom \}\)/, '必须显示来源档案')
  assert.match(panelSrc, /t\('profiles\.incomplete\.startedAt', \{ time: copyStartedText \}\)/, '必须显示开始时间')
  assert.match(panelSrc, /t\('profiles\.incomplete\.dir', \{ path: redact\(copyFacts\.dir\) \}\)/, '目录必须脱敏后展示')
  // 2026-11-14：`profiles.list.hint`（「点行看详情」）判为可删的省事提示，行 tooltip 只在残留行给解释
  assert.match(panelSrc, /title=\{incomplete \? t\('profiles\.incomplete\.hint'\) : undefined\}/, '残留行要给一段解释（tooltip）')
})

test('cross-F3 UI：删除确认对残留行给专属文案', () => {
  assert.match(panelSrc, /isIncompleteProfileCopy\(deleteTarget\) \? t\('profiles\.delete\.incompleteMessage'/, '删除残留行必须讲清删的是什么')
})

test('cross-F3 i18n：新增文案在 zh/en 两套字典里都存在且键集相等', () => {
  const keys = [
    'profiles.shape.incomplete',
    'profiles.incomplete.from',
    'profiles.incomplete.startedAt',
    'profiles.incomplete.dir',
    'profiles.incomplete.hint',
    'profiles.list.incompleteCount',
    'profiles.delete.incompleteMessage',
  ] as const
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort(), 'zh/en 键集必须相等')
  for (const key of keys) {
    assert.equal(typeof zh[key], 'string', 'zh 缺键：' + key)
    assert.equal(typeof en[key], 'string', 'en 缺键：' + key)
    assert.ok(zh[key].trim() !== '', 'zh 文案不得为空：' + key)
    assert.ok(en[key].trim() !== '', 'en 文案不得为空：' + key)
  }
  assert.equal(zh['profiles.shape.incomplete'], '未完成的副本')
  assert.equal(en['profiles.shape.incomplete'], 'Incomplete copy')
  assert.match(zh['profiles.incomplete.dir'], /\{path\}/, '目录文案必须带 {path} 占位符')
  assert.match(en['profiles.incomplete.dir'], /\{path\}/, 'en 目录文案必须带 {path} 占位符')
  assert.match(zh['profiles.incomplete.from'], /\{name\}/)
  assert.match(en['profiles.incomplete.from'], /\{name\}/)
  assert.match(zh['profiles.incomplete.startedAt'], /\{time\}/)
  assert.match(en['profiles.incomplete.startedAt'], /\{time\}/)
})
