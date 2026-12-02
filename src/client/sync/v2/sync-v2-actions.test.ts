/**
 * Sync 2.0 写操作按钮的**结构性**测试（WS-F 第三棒）。
 *
 * 三个按钮看起来是 UI 小事，但队长这份要求里有四条只能从源码形状上证明的硬约束
 * （没有 jsdom，装配层与交互跑不起来）：
 *
 * 1. **可见性由矩阵决定，不是照抄引擎标志**：队列的真实判据是「`queued` 且 `pausedAt` 是否存在」，
 *    而 `read-models` 给的是 `canPause`（含 running，比队列宽）与 `canResume`（依赖契约里没有的
 *    `phase:'paused'`）。组件必须走 `ui/sync-v2/task-actions.ts` 的矩阵，不许把行上的布尔直接当门。
 * 2. **不可操作就不渲染**：不是灰按钮。灰按钮是对「我本来能点」的承诺。
 * 3. **确认前零请求**：点按钮只摆确认框；`POST` 只允许出现在 `confirmAction` 里，且全文只有一处。
 * 4. **成功只刷 tasks**：动作改的是队列，概览与设备表不跟着动 —— 顺带重取会制造因果错觉，
 *    也会白跑两条缺数据源的端点。失败则把原因码显示出来，不静默。
 *
 * 每条都带反向自检：同一个判据函数喂一段违规样本必须返回违规，避免正则失效后永远绿灯。
 */

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = dirname(fileURLToPath(import.meta.url))

/** 去注释再看形状：说明文字会引用被禁的 API 名，那是解释不是代码。 */
const stripComments = (code: string): string =>
  code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n')

const progressCode = stripComments(readFileSync(join(DIR, 'SyncV2TaskProgress.tsx'), 'utf8'))
const sectionCode = stripComments(readFileSync(join(DIR, 'SyncV2Section.tsx'), 'utf8'))

/**
 * 取一段源码（从 start 到 end 之间），用来判定「某个函数体里有没有做某事」。
 *
 * 两个边界都必须在**去注释后**的代码里存在：注释已在本文件顶部被剥掉，拿注释当边界会
 * 静默截到文件末尾（然后判据变成对整份文件成立，永远绿灯）。所以找不到边界时**返回空串**，
 * 由调用方的 `assert.ok(body.length > 0)` 当场报错。
 */
function sliceBetween(code: string, start: string, end: string): string {
  const from = code.indexOf(start)
  if (from < 0) return ''
  const to = code.indexOf(end, from + start.length)
  return to < 0 ? '' : code.slice(from, to)
}

const askActionBody = sliceBetween(sectionCode, 'const askAction =', '\n  const confirmAction')
const confirmBody = sliceBetween(sectionCode, 'const confirmAction =', '\n  return (')
const refreshBody = sliceBetween(sectionCode, 'const refreshTasks =', '\n  useEffect(')

/** 单条判据：函数体里是否出现某个 API 名（正反两用，天然防止正则写歪）。 */
const callsApi = (body: string, name: string): boolean => new RegExp(name + '\\s*\\(').test(body)

test('act-01：按钮可见性来自 projectActionVisibility 矩阵，不照抄行上的 canPause/canResume', () => {
  assert.match(progressCode, /projectActionVisibility\(\{\s*state:\s*row\.state,\s*paused:/)
  assert.match(progressCode, /visibleActions\(/)
  /* 反向自检：把行上的布尔当按钮条件的老写法必须被判为违规。 */
  const bad = 'const show = row.canResume ? <Button /> : null'
  assert.doesNotMatch(progressCode, /row\.can(?:Pause|Resume|Cancel)\s*\?/)
  assert.match(bad, /row\.can(?:Pause|Resume|Cancel)\s*\?/)
})

test('act-02：取消是危险操作（danger），暂停与恢复是常规操作（ghost）', () => {
  assert.match(progressCode, /variant=\{action === 'cancel' \? 'danger' : 'ghost'\}/)
  /* 反向自检：把 danger 给 pause 也必须能被这条正则识别成「不是这个形状」。 */
  assert.doesNotMatch(progressCode, /action === 'pause' \? 'danger'/)
})

test('act-03：不可操作就不渲染 —— 没有 disabled 灰按钮，且缺 onAction 时整块为 null', () => {
  assert.match(progressCode, /onAction === undefined\s*\n?\s*\?\s*null/)
  /* 按钮块内不许出现 disabled：那是「本来能点」的承诺。 */
  const buttonBlock = sliceBetween(progressCode, '<Button', '</Button>')
  assert.ok(buttonBlock.length > 0, '按钮块没找到，正则可能失效')
  assert.doesNotMatch(buttonBlock, /disabled/)
  /* 反向自检。 */
  assert.match('<Button disabled>', /disabled/)
})

test('act-04：视图层不请求 —— 点按钮只回调上抛，TaskProgress 内没有任何 api 调用', () => {
  assert.match(progressCode, /onAction\(action, row\.taskId\)/)
  assert.doesNotMatch(progressCode, /\bapi\./, '视图不得自己发请求')
  assert.doesNotMatch(progressCode, /postSyncV2TaskAction|getSyncV2/)
  /* 反向自检：同一个判据喂违规样本必须命中。 */
  assert.match('api.getSyncV2Tasks()', /\bapi\./)
})

test('act-05：确认前零请求 —— askAction 不发请求，POST 全文只出现一次且在 confirmAction 里', () => {
  assert.ok(askActionBody.length > 0, 'askAction 函数体没截到')
  assert.equal(callsApi(askActionBody, 'postSyncV2TaskAction'), false)
  assert.equal(callsApi(askActionBody, 'api\\.postSyncV2TaskAction'), false)
  assert.ok(confirmBody.length > 0, 'confirmAction 函数体没截到')
  assert.equal(callsApi(confirmBody, 'postSyncV2TaskAction'), true)
  const occurrences = sectionCode.match(/postSyncV2TaskAction/g) ?? []
  assert.equal(occurrences.length, 1, '写请求只允许有唯一一处发出点')
  /* 反向自检：把同一判据用在 askAction + 一行 POST 上必须判为违规。 */
  assert.equal(callsApi(askActionBody + '\n api.postSyncV2TaskAction(action, id)', 'postSyncV2TaskAction'), true)
})

test('act-06：确认门用 ConfirmDialog，danger 只给取消，且缺省不弹', () => {
  assert.match(sectionCode, /<ConfirmDialog/)
  assert.match(sectionCode, /onConfirm=\{confirmAction\}/)
  assert.match(sectionCode, /danger=\{pending\.action === 'cancel'\}/)
  /* 缺省不弹：pending 初值必须是 null。 */
  assert.match(sectionCode, /useState<PendingAction \| null>\(null\)/)
  assert.doesNotMatch(sectionCode, /useState<PendingAction \| null>\(\{/)
  /* 反向自检：danger 写成 true 会被判为「无条件危险」。 */
  assert.match('danger={true}', /danger=\{true\}/)
})

test('act-07：成功后只刷 tasks 一张卡，概览与设备不跟着重取', () => {
  assert.ok(refreshBody.length > 0, 'refreshTasks 函数体没截到')
  assert.equal(callsApi(refreshBody, 'getSyncV2Tasks'), true)
  assert.equal(callsApi(refreshBody, 'getSyncV2Dashboard'), false)
  assert.equal(callsApi(refreshBody, 'getSyncV2Devices'), false)
  /* 全文计数：tasks 出现两次（首屏一次 + 写动作后一次），dashboard/devices 各一次。 */
  assert.equal((sectionCode.match(/getSyncV2Tasks/g) ?? []).length, 2)
  assert.equal((sectionCode.match(/getSyncV2Dashboard/g) ?? []).length, 1)
  assert.equal((sectionCode.match(/getSyncV2Devices/g) ?? []).length, 1)
  /* 反向自检。 */
  assert.equal(callsApi(refreshBody + '\n api.getSyncV2Devices()', 'getSyncV2Devices'), true)
})

test('act-08：失败不静默 —— 落 actionError 并用字典原因码渲染，且没有吞异常的 catch', () => {
  assert.match(sectionCode, /setActionError\(answer\)/)
  assert.match(sectionCode, /unavailableReasonKey\(actionError\.reason\)/)
  assert.match(sectionCode, /actionError === null \? null :/)
  /* 只用 Promise 的第二参数兜底，不写 try/catch 把错误吞掉。 */
  assert.doesNotMatch(sectionCode, /catch\s*\(/)
  /* 反向自检。 */
  assert.match('try { await api.x() } catch (error) {}', /catch\s*\(/)
})

test('act-09：写动作路径不引入任何本地算术或零兜底（百分比仍只由引擎给的 ratio 得出）', () => {
  const actionPaths = progressCode + sectionCode
  assert.doesNotMatch(actionPaths, /\?\?\s*0\b/)
  assert.doesNotMatch(actionPaths, /\|\|\s*0\b/)
  assert.doesNotMatch(actionPaths, /Math\.round/)
  assert.doesNotMatch(actionPaths, /\bratio\b/)
  /* 反向自检。 */
  assert.match('const total = count ?? 0', /\?\?\s*0\b/)
})
