/**
 * 三页组（运行中 / 迁移历史 / 关于 + 首页局部稿）**接线**的源码级守卫 + 保留清单守卫。
 *
 * 分两类，各自回答一个问题：
 *
 *  A. 接线（W-01…W-08）：差异表 `three-pages-plan.md` §3 列的 8 条「看着像缺、实测是接线」的活，
 *    真的接上了没有。断言一律钉在**调用表达式与渲染点**上 —— 把接线拆掉必红，改注释不会误绿。
 *     为什么不能只靠「点了没报错」：本机没有插件渲染路径（无 DOM/React 运行时），
 *     所以这里证明的是「源码里确实调了那条既有路径」，状态效果由 S-01/S-02 用真 RunStore 读回来证。
 *
 *  B. 保留（K-01…K-08）：差异表 §8 那 20 条「图里没有、代码里有」的功能，
 *    本轮接线顺手不许删。每一条都对应一个**用户卡住时唯一的出路**或一条安全闸。
 *
 * 附：N-01 反向自检 —— 不许出现「挂个空壳按钮」的写法（点了什么都不做的 onClick）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fsSync from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { RunStore } from '../run-store.ts'
import type { StoreStorage } from '../run-store.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const read = (rel: string): string => fsSync.readFileSync(path.join(root, rel), 'utf8')

const RUNS = read('src/client/common/data/RunsCenter.tsx')
const HISTORY = read('src/client/history/HistoryPanel.tsx')
const ABOUT = read('src/client/about/AboutPanel.tsx')
const UPDATE = read('src/client/about/PluginUpdateDialog.tsx')
const HOME = read('src/client/home/HomePanel.tsx')
const SHELL = read('src/client/ConfigManagerSection.tsx')

/* ================================================================ A 接线 */

test('W-01 TP-07：首页活动卡必须有「来自迁移历史」标注与「查看全部」入口', () => {
  assert.ok(
    HOME.includes('onOpenHistory?: () => void'),
    'HomePanel 必须接受 onOpenHistory（否则按钮无处可去，只能做成空壳）',
  )
  assert.ok(HOME.includes("t('overview.activity.fromHistory')"), '必须渲染数据来源标注')
  assert.ok(HOME.includes("t('overview.activity.viewAll')"), '必须渲染「查看全部」')
  assert.ok(HOME.includes('onClick={onOpenHistory}'), '「查看全部」必须真的调那个注入的回调')
  assert.ok(
    /css\.activityTitle\}>?\{t\('overview\.activity\.title'\)\}[\s\S]{0,600}t\('overview\.activity\.fromHistory'\)/.test(HOME),
    '来源标注必须与标题同处一个卡头（css.activityHeader）',
  )
})

test('W-02 TP-07 去向：必须是 task.kind=history，绝不是 runs', () => {
  assert.ok(
    SHELL.includes("onOpenHistory={() => { openTask('history') }}"),
    '壳层必须把「查看全部」接到 history —— 本页数据来自持久审计，跳运行中心会一行都对不上',
  )
  assert.ok(
    !/onOpenHistory=\{[^}]*openTask\('runs'\)/.test(SHELL),
    '「查看全部」不得接到 runs（那是内存瞬时态，另一套数据）',
  )
})

test('W-03 TP-04：「访问范围」卡必须能给出去维护与诊断的入口', () => {
  assert.ok(ABOUT.includes('onOpenMaintenance?: () => void'), 'AboutPanel 必须接受 onOpenMaintenance')
  assert.ok(ABOUT.includes("t('about.access.open')"), '必须渲染那颗钮')
  assert.ok(ABOUT.includes('onClick={onOpenMaintenance}'), '必须真的调注入的回调')
  assert.ok(
    SHELL.includes('onOpenMaintenance={openMaintenance}'),
    '壳层必须注入 openMaintenance（与命令面板 maintenance.open 同一条路径）',
  )
})

test('W-04 TP-01 错误态：必须有「重新读取」钮 + 「列表仍在屏上」的定心话', () => {
  assert.ok(RUNS.includes('const [retrying, setRetrying] = useState(false)'), '重读必须有在途态（否则点了没反馈）')
  assert.ok(RUNS.includes('await refresh()'), '重读必须复用同一次 refresh（不自建第二条请求路径）')
  assert.ok(RUNS.includes("t('runs.reread')"), '必须有「重新读取」文案')
  assert.ok(RUNS.includes("t('runs.staleList')"), '列表还在时刷新失败，必须说清「只是没能刷新」')
  assert.ok(
    RUNS.includes("error !== null && cards.length > 0 && <div className={css.hint}>{t('runs.staleList')}</div>"),
    '「列表仍在屏上」这句只在确实还有卡片时出现（首载失败时说这句是假的）',
  )
})

test('W-05 TP-01 日志折叠：FoldToggle 与 Collapse 必须共用同一个 id', () => {
  assert.ok(RUNS.includes('FoldToggle'), '折叠开关必须用既有原语（不手写 chevron）')
  assert.ok(RUNS.includes('controls={logBodyId(card.runId)}'), 'aria-controls 必须指向折叠体')
  assert.ok(
    RUNS.includes('<Collapse open={!collapsedLogs.has(card.runId)} id={logBodyId(card.runId)}>'),
    '折叠体 id 必须与 controls 同源（同一个 logBodyId）',
  )
  assert.ok(
    RUNS.includes('const [collapsedLogs, setCollapsedLogs] = useState<ReadonlySet<string>>(new Set())'),
    '折叠态必须按 runId 记（一个布尔会把同屏所有日志一起收起）',
  )
})

test('W-06 TP-03 空态：必须分流「被筛空」与「真没记录」，且能复位', () => {
  assert.ok(HISTORY.includes('const hasFilter ='), '必须有「是否有筛选生效」的判定')
  assert.ok(HISTORY.includes("t('history.emptyFiltered'"), '被筛空时要说明「历史本身有 N 条」')
  assert.ok(HISTORY.includes("String(entries.length)"), 'N 必须取**未过滤**的条数（不是筛后的）')
  assert.ok(HISTORY.includes("t('history.clearFilters')"), '必须给复位动作')
  assert.ok(HISTORY.includes("const clearFilters = (): void => { setState((s) => ({ ...s, filter: { query: '' } })) }"), '复位必须真的把四个维度一起清掉')
})

test('W-07 TP-05 更新弹窗：必须显示本次更新日期与「精确版本」语义', () => {
  assert.ok(UPDATE.includes('notes.release.publishedDateStr'), '日期必须取 release 的真实字段（此前只取了 body）')
  assert.ok(UPDATE.includes("t('about.update.dialog.published'"), '必须有「本次更新 · 日期」文案')
  assert.ok(UPDATE.includes("t('about.update.dialog.exactHint'"), '必须说清「装的是 npm 上精确版本、不会自己重启」')
  assert.ok(
    UPDATE.includes("notes.release.publishedDateStr !== ''"),
    '日期取不到时整行不渲染（不摆空壳）',
  )
})

test('W-08 TP-01 空态：必须有第二句把持久审计指出来', () => {
  assert.ok(RUNS.includes("t('runs.emptyHistoryHint')"), '空态要说明「已完成的操作记录在迁移历史里」')
})

/* ================================================================ B 保留清单 */

test('K-01 环境锁：held 分支与 attention 分支都必须在（活锁不得给回收钮）', () => {
  assert.ok(RUNS.includes("if (state === 'LOCKED') return 'held'"), 'held 必须单独分类（活锁不给回收钮）')
  assert.ok(RUNS.includes("if (state === 'FREE') return 'free'"), 'FREE 不得渲染卡片')
  assert.ok(RUNS.includes('{attention && ('), '回收钮只对需要处理的状态渲染')
  assert.ok(RUNS.includes("t('runs.lock.recoverRefused'"), '被拒必须如实说明，不得报成功')
})

test('K-02 终上等待：等多久 + 超阈值给出路（用户点终止后的唯一反馈）', () => {
  assert.ok(RUNS.includes('card.cancelWait !== null'), '必须渲染等待态')
  assert.ok(RUNS.includes("t('runs.cancelStuck')"), '超阈值必须给出「先跳过 / 否则重启」的出路')
})

test('K-03 忽略记忆：按 dialogKeyOf 记「这一次别再自动弹」', () => {
  assert.ok(RUNS.includes('dismissedRef.current = pruneDismissed('), '每轮必须裁掉已不在等待的键（集合有界）')
  assert.ok(RUNS.includes('dismissedRef.current.add(dialogKeyOf('), '关框/提交后必须登记忽略，否则框会自己弹回来')
})

test('K-04 陈旧守卫：两条通道各自记高水位（旧响应不得覆盖新数据）', () => {
  assert.ok(RUNS.includes('runsSeqRef') && RUNS.includes('lockSeqRef'), '两个通道各记一份')
  assert.ok(RUNS.includes('isStaleResponse(runsSeqRef.current, seq)'), 'runs 通道落地前必须判陈旧')
  assert.ok(RUNS.includes('isStaleResponse(lockSeqRef.current, seq)'), 'lock 通道同样要判')
})

test('K-05 运行卡：进度条与状态字、汇总徽章、失败不得渲染成成功绿', () => {
  assert.ok(RUNS.includes('data-status={card.status}'), '进度条尾部的状态字必须带 status')
  assert.ok(RUNS.includes('failed={card.status === \'failed\'}'), '失败任务不得渲染成成功绿')
  assert.ok(RUNS.includes("t('runs.runningBadge'") && RUNS.includes("t('runs.awaitingBadge'"), '汇总行两枚计数徽章必须留')
})

test('K-06 迁移历史：损坏清单常驻、窗口提示、两种导出、导出失败常驻、quiet 刷新', () => {
  assert.ok(HISTORY.includes('corrupted.map('), '损坏文件名清单必须逐条列出（唯一能定位的方式）')
  assert.ok(HISTORY.includes("t('history.corruptedHint')"), '必须说明插件不读也不删（否则用户到处找删除键）')
  assert.ok(HISTORY.includes('windowHint'), '「屏上不是全部」必须提示')
  assert.ok(HISTORY.includes("handleExport('json')") && HISTORY.includes("handleExport('markdown')"), '两种导出格式都要留')
  assert.ok(HISTORY.includes('state.exportFailure'), '导出失败必须常驻（Toast 一闪而过的代价太贵）')
  assert.ok(HISTORY.includes('load(true)'), '刷新必须走 quiet（不把已筛好的清单打回骨架）')
})

test('K-07 关于：诊断位、复制环境信息、待重启版本持久、noCommand、拉取失败不阻塞更新', () => {
  assert.ok(ABOUT.includes('state.rows?.diagnostics != null'), '诊断位必须留（装了插件却没被识别时唯一自查面）')
  assert.ok(ABOUT.includes('buildFeedbackSnippet'), '复制环境信息必须留')
  assert.ok(ABOUT.includes('APPLIED_VERSION_KEY') && ABOUT.includes('writeAppliedVersion('), '待重启版本必须跨挂载持久（否则重复弹更新、走注定失败的安装）')
  assert.ok(ABOUT.includes("t('about.update.noCommand')"), 'desktop / 未知档案必须给去处，不撞错误码')
  assert.ok(UPDATE.includes("t('about.update.dialog.notesFailed'"), 'release 拉取失败不得阻塞更新')
})

test('K-08 渲染前脱敏 + 首页两件（复制摘要 / 待裁决行可点）', () => {
  assert.ok(RUNS.includes('redact(line)'), '日志行渲染前必须过 redact')
  assert.ok(HISTORY.includes('redact(name)'), '损坏文件名渲染前必须过 redact')
  assert.ok(UPDATE.includes('redact(notes.error)'), '更新说明失败文本必须过 redact')
  assert.ok(HOME.includes('midEllipsis('), '摘要中段省略必须留（尾部才是区分信息）')
  assert.ok(HOME.includes("item.jumpTo === 'sync'"), '待裁决行必须可点（不给去处就是死胡同）')
  assert.ok(HOME.includes('CopyButton'), '活动行复制摘要必须留')
})

/* ================================================================ 状态读回来（真 RunStore） */

/** 内存 storage：不碰 sessionStorage，node 下可用。 */
function memStorage(): StoreStorage {
  const map = new Map<string, string>()
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
  }
}

test('S-01 读回来：「查看全部」走 openTask 的补丁形状 → task 真的变成 history 且 origin=home', () => {
  const store = new RunStore({ storage: memStorage() })
  // 复刻 openTask 的那一行：origin 恒为当前页（= home）
  const origin = store.getSnapshot().panel
  assert.equal(origin, 'home', '初始页必须是 home（否则本用例前提不成立）')
  store.patch({ panel: origin, task: { kind: 'history', origin } })
  const snap = store.getSnapshot()
  assert.equal(snap.task?.kind, 'history', 'task.kind 必须是 history')
  assert.equal(snap.task?.origin, 'home', 'origin 必须是 home（面板只在 panel===origin 时渲染）')
  assert.equal(snap.panel, 'home', '页面不得被切走（面板是覆盖层，底下的页面保持挂载）')
})

test('S-02 读回来：openMaintenance 的补丁形状 → panel=environment 且 subView=maintenance', () => {
  const store = new RunStore({ storage: memStorage() })
  store.patch({ panel: 'environment', profiles: { subView: 'maintenance' } })
  const snap = store.getSnapshot()
  assert.equal(snap.panel, 'environment', '必须切到环境页')
  assert.equal(snap.profiles.subView, 'maintenance', '必须落在维护与诊断子视图（只切页面 = 没送到）')
})

test('S-03 task 不进持久化：「刷新后清空」是既有语义，本轮的接线没有破坏它', () => {
  const store = new RunStore({ storage: memStorage() })
  store.patch({ panel: 'home', task: { kind: 'history', origin: 'home' } })
  assert.notEqual(store.getSnapshot().task, null, '内存态里应当有 task')
  const reloaded = new RunStore({ storage: (store as unknown as { storage: StoreStorage }).storage })
  assert.equal(reloaded.getSnapshot().task, null, '新实例（模拟刷新）必须回到 task=null')
})

/* ================================================================ N 反向自检 */

test('N-01 不许挂空壳按钮：不得出现「点了什么都不做」的 onClick', () => {
  for (const [name, src] of [['RunsCenter', RUNS], ['HistoryPanel', HISTORY], ['AboutPanel', ABOUT], ['HomePanel', HOME], ['PluginUpdateDialog', UPDATE]] as const) {
    assert.ok(!/onClick=\{\(\) => \{\s*\}\}/.test(src), `${name} 里出现了空的 onClick（挂空壳按钮 = 假功能）`)
    assert.ok(!/onClick=\{\(\) => undefined\}/.test(src), `${name} 里出现了 onClick={() => undefined}`)
  }
})
