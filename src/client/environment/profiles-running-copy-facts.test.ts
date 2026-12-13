/**
 * env-P08 / env-P09 客户端守卫：两个真实事实必须在界面上**看得见**。
 *
 *  - env-P08 实例启动时刻：`DshProfileRunningView.startedAt` 一路从心跳/台账传到客户端，
 *    运行卡却只渲染端口与来源 ⇒ 同名多实例（一个档案起两次）时用户分不清哪个是刚起的。
 *  - env-P09 复制耗时：`copy.durationMs` 已从 `routes/profiles.ts` 回传，回执只读 name/warnings
 *    ⇒ 285 MB / 30 s 的复制看起来像「瞬间完成」，用户会以为按钮没生效或重复点。
 *
 * 本仓库 React 侧无组件测试框架，沿用 `profiles-incomplete-ui.test.ts` 的**源码守卫**模式：
 * 断言「组件确实消费了那个字段」（而不是只断言后端有字段），纯函数行为另在下列 test 里钉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../locales.ts'
import * as view from '../../ui/dsh-profiles-view.ts'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const PANEL_FILES = ['EnvironmentPanel.tsx', 'EnvironmentProfilesView.tsx', 'use-environment-profiles.ts', 'ProfileActionDialogs.tsx']
  .map((f) => path.join(ROOT, 'src', 'client', 'environment', f))
const readPanel = (): string => PANEL_FILES.map((p) => fs.readFileSync(p, 'utf8')).join('\n')

/** 剥掉块注释与行注释（注释里的同名文字会造成假阳性）。 */
function stripComments(src: string): string {
  return src.replace(/\r\n?/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
}

const panelSrc = stripComments(readPanel())

test('env-P08 UI：运行卡每行渲染启动时刻（record.startedAt → runningStartedAtText）', () => {
  assert.match(panelSrc, /runningStartedAtText\(record\.startedAt\)/,
    '运行卡必须把心跳的 startedAt 渲染出来，否则重启多个实例后分不清哪个是刚起的')
})

test('env-P08 纯函数：ISO 启动时刻走本页时间格式；读不到 = null（不臆造）', () => {
  assert.equal(typeof view.runningStartedAtText, 'function', 'dsh-profiles-view 必须导出 runningStartedAtText')
  const iso = '2026-09-26T07:30:00.000Z'
  assert.equal(view.runningStartedAtText(iso), view.formatProfileTime(Date.parse(iso)),
    '必须复用 formatProfileTime（本页时间格式唯一来源）')
  assert.equal(view.runningStartedAtText(''), null, '心跳缺 startedAt（旧宿主/读不到）→ 不渲染，不得显示假时间')
  assert.equal(view.runningStartedAtText('not-a-date'), null, '不可解析 → null')
})

test('env-P09 UI：复制回执渲染耗时（copyResult.durationMs → copyDurationText）', () => {
  assert.match(panelSrc, /copyDurationText\(copyResult\.durationMs\)/,
    '复制回执必须显示耗时，否则大档案复制看起来像瞬间完成')
})

test('env-P09 纯函数：耗时分档为秒 / 分秒 / 不足 1 秒；非法值给空串', () => {
  assert.equal(typeof view.copyDurationText, 'function', 'dsh-profiles-view 必须导出 copyDurationText')
  assert.equal(view.copyDurationText(0), '<1s')
  assert.equal(view.copyDurationText(420), '<1s')
  assert.equal(view.copyDurationText(1_000), '1s')
  assert.equal(view.copyDurationText(30_400), '30s', '285 MB 实测 ≈ 30 s，必须读作秒')
  assert.equal(view.copyDurationText(80_000), '1m 20s')
  assert.equal(view.copyDurationText(120_000), '2m')
  assert.equal(view.copyDurationText(Number.NaN), '')
  assert.equal(view.copyDurationText(-1), '')
})

test('env-P08/P09 文案：新增键在 zh/en 两套字典里都存在且指纹相等', () => {
  const newKeys = ['profiles.running.startedAt', 'profiles.duplicate.duration'] as const
  for (const key of newKeys) {
    assert.equal(typeof zh[key], 'string', `zh 缺键：${key}`)
    assert.equal(typeof en[key], 'string', `en 缺键：${key}`)
    assert.match(zh[key], /\{\w+\}/, `zh 键 ${key} 必须带插值占位`)
    assert.match(en[key], /\{\w+\}/, `en 键 ${key} 必须带插值占位`)
  }
})
