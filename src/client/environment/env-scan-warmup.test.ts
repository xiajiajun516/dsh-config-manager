/**
 * 「预热时机」的源码守卫：这两块只读体检**只在用户打开环境页时**才开始准备，
 * 绝不能在宿主启动阶段自己扫盘。
 *
 * 为什么用源码断言而不是运行时单测：真实的触发点是「面板挂载」这一 React 生命周期，
 * 而代价（19k–200k 个文件的目录树）在单测里造不出来。能钉住的、也最容易被后人改回去的，
 * 正是这三件事：① 没有启动期预热模块；② 预热有进程内一次性标记；③ 两枪都不阻塞、失败静默。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const PANEL = new URL('./use-environment-profiles.ts', import.meta.url)
const ROUTES_INDEX = new URL('../../routes/index.ts', import.meta.url)
const OLD_WARMUP = new URL('../../routes/env-scan-warmup.ts', import.meta.url)

async function readPanel(): Promise<string> {
  return (await readFile(PANEL, 'utf8')).replace(/\r\n/g, '\n')
}

test('宿主启动阶段不预热这两块体检（旧的启动预热模块必须已删除、且不再被装配）', async () => {
  assert.equal(existsSync(OLD_WARMUP), false, '启动期预热模块必须已删除')
  const index = (await readFile(ROUTES_INDEX, 'utf8')).replace(/\r\n/g, '\n')
  assert.equal(index.includes('env-scan-warmup'), false, '路由装配点不得再引入启动期预热')
  assert.equal(index.includes('scheduleEnvironmentScanWarmup'), false, '装配点不得再排启动期预热')
})

test('预热挂在环境页挂载：进程内只打一次，两枪都不等待、失败静默', async () => {
  const src = await readPanel()

  assert.match(src, /let envScansWarmed = false/, '必须有进程内一次性标记')
  const fnStart = src.indexOf('function warmEnvironmentScans(')
  assert.ok(fnStart >= 0, '缺少 warmEnvironmentScans')
  const body = src.slice(fnStart, fnStart + 900)
  assert.match(body, /if \(envScansWarmed\) return/, '必须先生效一次性标记')
  assert.match(body, /envScansWarmed = true/)
  assert.match(body, /api\.getDiskUsage\(\)\.catch\(/, '磁盘体检必须 fire-and-forget 且失败静默')
  assert.match(body, /api\.runCoverageAudit\(\{\}\)\.catch\(/, '覆盖面体检必须 fire-and-forget 且失败静默')
  assert.equal(body.includes('await'), false, '预热不得阻塞面板挂载')

  assert.match(
    src,
    /useEffect\(\(\) => \{ warmEnvironmentScans\(api\) \}, \[api\]\)/,
    '必须由环境页挂载的 effect 触发（这就是「打开环境页才准备」）',
  )
})
