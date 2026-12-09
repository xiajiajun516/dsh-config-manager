/**
 * SY-06 `healed` / SY-04 段头状态 / SY-03 文案口径的守卫。
 *
 * 三件事各一条：
 *  1. SY-06：重建成功后**卡内**留一句（toast 结束即消失，卡上那句留到会话结束）；
 *  2. SY-04：段头显示「运行中 / 已暂停」，且**关掉开关时也说得出**（此前只在开启分支里渲染）；
 *  3. SY-03：仓库下拉那一行说的是「更新于 {time}」—— 它是**仓库更新时间**，不许被写成「最近推送」
 *     （差异表曾记「用更新时间冒充推送时间」，2026-12-09 核对：文案已是「更新于」，本条结清；
 *     这条守卫防的是回退成「推送」）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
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
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const WORKDIR = stripComments(read('WorkDirCard.tsx'))
const AUTOSYNC = stripComments(read('AutosyncCard.tsx'))
const PICKER = stripComments(read('SyncRepositoryPicker.tsx'))

/* ------------------------------------------------------- SY-06 healed */

test('H-01 重建成功后卡内留回执（不是只有 toast）', () => {
  assert.match(WORKDIR, /const \[healedAt, setHealedAt\] = useState<string \| null>\(null\)/)
  // 只在成功后设：放在 `workdirReset` 的 try 里、toast 之后（注释已被 stripComments 剥掉，故用 \s* 跨行）
  assert.match(WORKDIR, /toast\.ok\(t\(WORKDIR_TOAST\[mode\]\)\)\s*setHealedAt\(new Date\(\)\.toISOString\(\)\)/)
  // 失败分支不得设（catch 里没有 setHealedAt）
  const catchBlock = WORKDIR.slice(WORKDIR.indexOf('} catch (err)'), WORKDIR.indexOf('} finally'))
  assert.equal(catchBlock.includes('setHealedAt'), false, '失败不许留下「重建成功」的回执')
  assert.match(WORKDIR, /t\('workdir\.healedAt', \{ time: formatDateTime\(healedAt\) \}\)/)
  // 反向自检
  assert.match('catch (err) { setHealedAt(x) }', /setHealedAt/)
})

/* --------------------------------------------------- SY-04 段头状态 */

test('H-02 段头显示状态，且关掉开关时说「已暂停」', () => {
  assert.match(AUTOSYNC, /const headStatus = settings\.autosyncEnabled/)
  assert.match(AUTOSYNC, /t\('autosync\.paused'\)/, '关掉时必须说已暂停，不能什么都不说')
  assert.match(AUTOSYNC, /<Badge kind=\{headStatus\.kind\}>\{headStatus\.text\}<\/Badge>/)
  // 段头内（settingsGroupHead 之后、Switch 之前）
  const headStart = AUTOSYNC.indexOf('css.settingsGroupHead')
  const headBadge = AUTOSYNC.indexOf('{headStatus.text}')
  const enableSwitch = AUTOSYNC.indexOf('onChange={onToggleAutosync}')
  assert.ok(headStart > 0 && headBadge > headStart, '状态徽章必须在段头里')
  assert.ok(headBadge < enableSwitch, '状态必须在开关之前（标题 → 状态 → 开关）')
})

test('H-03 内容区不再重复同一个状态徽章', () => {
  // 原来 statRow 里第一条 Badge 就是状态；搬走后那里只剩「上次检查 / 下次运行」
  const statRow = AUTOSYNC.slice(AUTOSYNC.indexOf('css.statRow'))
  assert.equal(statRow.includes('{autosyncText}'), false, '同一状态不许在段头与内容区各画一次')
  assert.match(statRow, /lastCheckText !== null &&/)
})

/* ------------------------------------------------------ SY-03 文案口径 */

test('H-04 仓库行说的是「更新于」，不许被写成「最近推送」', () => {
  assert.ok(PICKER.includes("t('repoPicker.updatedAt'"), '仓库行必须走这一条键')
  assert.equal(zh['repoPicker.updatedAt'].includes('推送'), false,
    '它是仓库更新时间（updatedAt），写成「推送」就是在冒充推送时间')
  assert.equal(en['repoPicker.updatedAt'].toLowerCase().includes('push'), false)
  // 反向自检：「更新于」这一条才是正确口径
  assert.ok(zh['repoPicker.updatedAt'].includes('更新'))
})

test('H-05 新键 zh/en 都在且非空', () => {
  const KEYS = ['workdir.healedAt', 'autosync.paused'] as const
  const zhMissing = KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
  assert.ok(zh['workdir.healedAt'].includes('{time}') && en['workdir.healedAt'].includes('{time}'))
})
