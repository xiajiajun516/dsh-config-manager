/**
 * SY-01 `syncing`（进度与取消）/ SY-07（合计 + 最新快照）/ SY-09 running / SY-06 commits 的守卫。
 *
 * 四条口径，各自钉一条：
 *  1. SY-01：进度**只认 `running`**、`total <= 0` 视为拿不到（不许拿 0 顶替）、`active` 一落就清空；
 *  2. SY-01：取消必须走 `POST /sync/v2/tasks { action:'cancel' }`；
 *  3. SY-07：合计**排除沿用行**（`preserved` 的 count 是引擎占位）；
 *  4. SY-09 / SY-06：没有数据源的两处必须**说出不显示 + 为什么**，不留空白、不画假时间线。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from '../i18n/sync-locales.ts'
import { pushPreviewItemTotal } from '../store/sync-view.ts'
import type { PushPreviewRow } from '../store/sync-view.ts'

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

const PROGRESS = stripComments(read('use-sync-progress.ts'))
const CARD = stripComments(read('SyncChannelCard.tsx'))
const BAR = stripComments(read('SyncActivityBar.tsx'))
const PREVIEW = stripComments(read('PushPreviewCard.tsx'))
const DIALOGS = stripComments(read('SyncPushDialogs.tsx'))
const CONFIRM = stripComments(read('SyncConfirmView.tsx'))
const WORKDIR = stripComments(read('WorkDirCard.tsx'))
const PANEL = read('SyncPanel.tsx')

/* ------------------------------------------------------------ SY-01 进度 */

test('K-01 进度只认 running；分母为零视为拿不到（不许拿 0 顶替）', () => {
  assert.match(PROGRESS, /row\.state === 'running'/, '只有 running 的 done 是真进度（queued 恒 0）')
  assert.match(PROGRESS, /p\.total <= 0/, '分母为零 = 拿不到进度')
  assert.match(PROGRESS, /progress: null/, '拿不到时必须落 null')
  // 反向自检：把判据写成 >= 0 会给零分母画 0%
  assert.doesNotMatch(PROGRESS, /p\.total < 0/)
})

test('K-02 取消走 POST /sync/v2/tasks 的 cancel，而不是别的端点', () => {
  assert.match(PROGRESS, /postSyncV2TaskAction\('cancel', id\)/)
  // 反向自检：`/sync/cancel` 只清临时 ZIP，不能当中止用（sync-plan §7 的核对结论）
  assert.doesNotMatch(PROGRESS, /api\.cancel\(/)
})

test('K-03 active 一落就清空并清 timer（跑完不留「卡在 7」的进度）', () => {
  assert.match(PROGRESS, /if \(!active\) \{/, 'active 落时必须早退')
  assert.match(PROGRESS, /setState\(\{ progress: null, taskId: null \}\)/, '清空而不是保留最后那个数')
  assert.match(PROGRESS, /clearTimeout\(timer\)/, '卸载 / 停止时必须清掉定时器')
  assert.match(PROGRESS, /if \(!active\) return EMPTY/, '非活动期不暴露任何进度')
})

test('K-04 活动条与卡片把进度接上，且没有进度时只说「正在同步…」', () => {
  assert.match(BAR, /hasProgress\s*\?\s*t\('v2\.progress\.doneTotal'/)
  assert.match(BAR, /:\s*t\('syncflow\.syncing'\)/, '拿不到进度就只说正在同步，不报数字')
  assert.match(BAR, /progress\?: \{ readonly done: number; readonly total: number \} \| null/)
  assert.match(CARD, /<SyncActivityBar phase=\{syncPhase\} t=\{t\} progress=\{progress\} onCancel=\{onCancelSync\} \/>/)
  assert.match(PANEL, /useSyncV2LiveProgress\(api, state\.busy === 'sync'\)/)
  assert.match(PANEL, /onCancelSync=\{liveProgress\.taskId === null \? undefined : liveProgress\.cancel\}/)
})

/* ------------------------------------------------------------ SY-07 合计 */

function row(overrides: Partial<PushPreviewRow> & { count: number }): PushPreviewRow {
  return {
    section: 'settings',
    changed: true,
    sizeBytes: null,
    sizeText: '',
    ...overrides,
  } as PushPreviewRow
}

test('K-05 合计排除沿用行（preserved 的 count 是引擎占位）', () => {
  const rows = [row({ count: 10 }), row({ count: 4 }), row({ count: 99, preserved: true })]
  assert.equal(pushPreviewItemTotal(rows), 14, '沿用行不得计入本轮载荷')
  // 反向自检：全算会得到 113
  assert.notEqual(pushPreviewItemTotal(rows), 113)
})

test('K-06 合计为 0 时不显示（空行没有「约 0 项」）', () => {
  assert.equal(pushPreviewItemTotal([]), 0)
  assert.match(PREVIEW, /itemTotal > 0 &&/)
})

test('K-07 预览卡显示合计与远端最新快照（设备名缺失就不追加）', () => {
  assert.match(PREVIEW, /t\('syncflow\.pushPreviewTotal', \{ n: String\(itemTotal\) \}\)/)
  assert.match(PREVIEW, /t\('syncflow\.pushPreviewLatestRemote', \{ time: formatDateTime\(latestSnapshot\.createdAt\) \}\)/)
  assert.match(PREVIEW, /latestSnapshot\.deviceName === undefined \? '' : ' · ' \+ latestSnapshot\.deviceName/)
  // 一路接到页面：壳层传的是该通道最新那份快照
  assert.match(DIALOGS, /latestSnapshot=\{latestSnapshot\}/)
  assert.match(PANEL, /latestSnapshot=\{chState\.snapshots\[0\] \?\? null\}/)
})

/* ------------------------------------------- SY-09 / SY-06 的诚实占位 */

test('K-08 SY-09 running 态说「不显示逐条进度」，不画时间线', () => {
  assert.match(CONFIRM, /\{busy && <Banner kind="info">\{t\('syncflow\.applyNoTimeline'\)\}<\/Banner>\}/)
  // 不许出现「时间线」假结构（逐条时间戳行）
  assert.doesNotMatch(CONFIRM, /applyTimeline|timelineRow/)
})

test('K-09 SY-06 有未推提交时说不显示清单 + 为什么', () => {
  assert.match(WORKDIR, /backlog\.kind === 'ahead' && \(/)
  assert.match(WORKDIR, /t\('workdir\.noCommitList'\)/)
  assert.match(WORKDIR, /t\('workdir\.noCommitListWhy'\)/)
  // 反向自检：不许给一个空列表容器（那会被读成「没有提交」）
  assert.doesNotMatch(WORKDIR, /<ul[^>]*>\s*<\/ul>/)
})

test('K-10 新键 zh/en 都在且非空', () => {
  const KEYS = [
    'syncflow.applyNoTimeline',
    'syncflow.pushPreviewTotal',
    'syncflow.pushPreviewLatestRemote',
    'workdir.noCommitList',
    'workdir.noCommitListWhy',
  ] as const
  const zhMissing = KEYS.filter((key) => typeof zh[key] !== 'string' || zh[key].trim() === '')
  const enMissing = KEYS.filter((key) => typeof en[key] !== 'string' || en[key].trim() === '')
  assert.deepEqual(zhMissing, [], 'zh 缺键：' + JSON.stringify(zhMissing))
  assert.deepEqual(enMissing, [], 'en 缺键：' + JSON.stringify(enMissing))
  // 带占位符的键两侧都要有
  for (const key of ['syncflow.pushPreviewTotal', 'syncflow.pushPreviewLatestRemote'] as const) {
    assert.ok(zh[key].includes('{') && en[key].includes('{'), `${key} 两侧都要有占位符`)
  }
})
