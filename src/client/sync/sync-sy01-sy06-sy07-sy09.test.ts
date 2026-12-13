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
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { en, zh } from './sync-locales.ts'
import { pushPreviewItemTotal } from './sync-view.ts'
import type { PushPreviewRow } from './sync-view.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const read = (file: string): string => readFileSync(join(DIR, file), 'utf8')
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const PROGRESS = stripComments(read('use-sync-progress.ts'))
const ENTRY = stripComments(read('sync-entry.ts'))
const CARD = stripComments(read('SyncChannelCard.tsx'))
const BAR = stripComments(read('SyncActivityBar.tsx'))
const PREVIEW = stripComments(read('PushPreviewCard.tsx'))
const DIALOGS = stripComments(read('SyncPushDialogs.tsx'))
const CONFIRM = stripComments(read('SyncConfirmView.tsx'))
const WORKDIR = stripComments(read('WorkDirCard.tsx'))
const PANEL = [read('SyncPanel.tsx'), read('SyncDialogsHost.tsx'), read('use-sync-panel-controller.ts')].join('\n')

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
  assert.match(CARD, /<SyncActivityBar phase=\{syncPhase\} t=\{t\} progress=\{progress\} onCancel=\{onCancelSync\}/)
  assert.match(CARD, /cancelling=\{cancelPending\}/, '取消在飞时按钮要转「正在取消…」')
  assert.match(PANEL, /useSyncV2LiveProgress\(api, state\.busy === 'sync' \|\| state\.busy === 'push', ?\{/)
  assert.match(PANEL, /onCancelSync=\{liveProgress\.taskId === null \? undefined : liveProgress\.cancel\}/)
  assert.match(PANEL, /cancelPending=\{liveProgress\.cancelling\}/)
})

test('K-11 取消点下去立刻有反馈，失败必须说出来（不许静默吞错）', () => {
  // 立刻进 cancelling（修前点完毫无反应，用户只能反复点）
  assert.match(PROGRESS, /setCancelling\(true\)/)
  // 按钮文案/禁用跟着 cancelling
  assert.match(BAR, /cancelling \? t\('syncflow\.cancelling'\) : t\('syncflow\.cancel'\)/)
  assert.match(BAR, /disabled=\{cancelling\}/, '已发出就禁用，防连点成一串取消请求')
  // 失败经回调上报，不在 hook 里吞掉
  assert.match(PROGRESS, /onCancelErrorRef\.current\?\.\(error\)/)
  assert.doesNotMatch(PROGRESS, /postSyncV2TaskAction\('cancel', id\)\.catch\(\(\) => \{/)
  // active 落定后归零，不残留到下一轮
  assert.match(PROGRESS, /setCancelling\(false\)/)
})

test('K-12 取消后的结论是「已取消」，不是成功也不是失败', () => {
  assert.match(ENTRY, /report\.stopped === 'aborted'/)
  assert.match(ENTRY, /kind: 'cancelled'/)
  assert.match(ENTRY, /case 'cancelled':[\s\S]{0,160}t\('toast\.syncV2Cancelled'/)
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

test('K-09 SY-06 有未推提交时列出「哪几个」（F-2 接线后：从占位改为真清单）', () => {
  // 渲染条件：ahead 读得出且 > 0（null = 读不出/没查 detail，不画这一块）
  assert.match(WORKDIR, /aheadCount !== null && aheadCount > 0 && \(/)
  // 清单行：sha 用等宽字体，标题跟在后面
  assert.match(WORKDIR, /<span className=\{css\.mono\}>\{row\.sha\}<\/span>/)
  // 读不出就说读不出（不装成「没有」）
  assert.match(WORKDIR, /commitRows === null[\s\S]{0,120}workdir\.commitsUnreadable/)
  // 截断诚实：还有几个未列出 = ahead - 清单长度
  assert.match(WORKDIR, /t\('workdir\.commitsMore', \{ count: String\(aheadCount - commitRows\.length\) \}\)/)
  // 反向自检：不许给一个空列表容器（那会被读成「没有提交」）
  assert.doesNotMatch(WORKDIR, /<ul[^>]*>\s*<\/ul>/)
  // 旧占位已撤：卡片里再出现「本版不显示」就是假话（键本身仍留在字典里，指纹冻结不许删）
  assert.doesNotMatch(WORKDIR, /noCommitList/)
})

test('K-10 新键 zh/en 都在且非空', () => {
  const KEYS = [
    'syncflow.applyNoTimeline',
    'syncflow.pushPreviewTotal',
    'syncflow.pushPreviewLatestRemote',
    // F-2（2026-12-11）：工作副本卡的未推提交清单
    'workdir.commitsTitle',
    'workdir.commitsMore',
    'workdir.commitsUnreadable',
    // 2026-12-12：取消的在途反馈与如实结论
    'syncflow.cancelling',
    'syncflow.pushing',
    'syncflow.retrying',
    'toast.syncV2Cancelled',
    'toast.syncCancelFailed',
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
