/**
 * 导出 / 窗口接线守卫（history-A1 / A6 / A3 / A2）。
 *
 * 为什么需要源码级守卫：这批缺陷全在 React 装配层 —— `handleExport` 拿到了 `{ ok, text }`
 * 却什么都不做、`list()` 零参数读全量、窗口字段一个都不渲染。纯函数单测（`ui/history-model`）、
 * 路由测试（`tests/route/history-*`）、类型检查都抓不到「组件把返回值丢掉」这类缺陷，
 * 只有真实渲染才看得见；仓库既有做法是把结构钉在源码里（见 `recovery-panel-layout.test.ts`）。
 *
 * 反向断言（改回旧实现必须红灯）：
 *  - 只 toast 不落盘 / 不传 recent·query / list() 零参数 / 不渲染窗口提示 / 失败只 toast。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const panel = readFileSync('src/client/history/HistoryPanel.tsx', 'utf8')
const api = readFileSync('src/client/history/history-api.ts', 'utf8')
const route = readFileSync('src/routes/history.ts', 'utf8')

test('A1：导出拿到 text 必须真的落盘（blob → a[download]），文件名带时间戳', () => {
  assert.match(panel, /downloadText\(/, 'JSON 导出必须把返回的 text 交给下载器（不能只 toast.ok）')
  assert.match(panel, /historyExportFileName\('json'\)/, 'JSON 下载文件名必须含时间戳')
  assert.match(api, /a\.download = filename/, '下载器必须设置 a.download')
  assert.match(api, /URL\.createObjectURL/, '必须走 blob objectURL')
  assert.match(api, /URL\.revokeObjectURL/, 'objectURL 必须回收（否则泄漏）')
  assert.match(api, /historyExportFileName\('md'\)/, 'markdown 附件下载文件名同样带时间戳')
})

test('A1：导出失败要落 ErrorBanner，不能只 Toast', () => {
  assert.match(panel, /exportFailure/, '导出失败必须进面板状态（不是只弹一条 toast）')
  assert.match(panel, /<ErrorBanner[\s\S]{0,240}exportFailure/, '失败必须在卡内渲染 ErrorBanner')
})

test('A6：导出参数与屏幕一致 —— recent / query 必须进请求，路由必须认', () => {
  assert.match(panel, /recent: state\.filter\.recent/, '导出必须带屏幕的「最近 N 条」')
  assert.match(panel, /query: state\.filter\.query/, '导出必须带屏幕的搜索词')
  assert.match(api, /params\.recent/, 'exportReport 必须把 recent 写进 query')
  assert.match(api, /params\.query/, 'exportReport 必须把 query 写进 query')
  assert.match(route, /searchParams\.get\('recent'\)/, '导出路由必须解析 recent')
  assert.match(route, /searchParams\.get\('query'\)/, '导出路由必须解析 query')
})

test('A2 / A3：列表必须带窗口上限，且把「窗口 ≠ 全量」渲染出来', () => {
  assert.match(panel, /historyApi\.list\(\{ limit:/, 'list 必须传上限（零参数 = 全量读，冷启动 9.7 s）')
  assert.match(panel, /state\.result\?\.scanned/, '提示必须用 scanned（本次实际读取条数）')
  assert.match(panel, /state\.result\?\.total/, '提示必须用 total（目录全量）')
  assert.match(panel, /history\.window\.hint/, '必须渲染窗口提示（用户要知道被截了）')
})
