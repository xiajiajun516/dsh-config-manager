/**
 * 导入向导控制器的两处事务语义（审计 P9-7 / P9-8）。
 *
 * 为什么测纯函数而不是 hook：仓库没有组件测试环境（AGENTS.md：逻辑提炼到可 node 跑的函数）。
 * 于是把「解锁 → 继续分析」写成注入端口的异步事务、把「咨询失败 → 文案」写成纯函数，
 * 这里直接跑它们；再用一条源码断言锁住 hook 里**确实调用了**这两处（纯函数测绿但没接线 = 白测）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

import { ConfigManagerApiError } from '../common/infra/http.ts'
import {
  consultFailureError,
  unlockArchiveThenAnalyze,
  type ArchiveUnlockFlow,
} from './use-import-wizard-controller.ts'

/** 被实测的接线源码（断言 hook 里确实调用了下面两个纯函数） */
const CONTROLLER = fileURLToPath(new URL('./use-import-wizard-controller.ts', import.meta.url))

/* ---------------------------------------------------------------- P9-7 ---- */

test('P9-7 consultFailureError：404 = 宿主不支持（null），其余失败 = 可读消息', () => {
  // 404：老宿主没有 /consult 路由 —— 界面继续按「宿主不支持」渲染 info 横幅，不制造错误
  assert.equal(consultFailureError(new ConfigManagerApiError('Not Found', 404)), null)
  assert.equal(
    consultFailureError(new ConfigManagerApiError('404 no route', 404, 'not-found')),
    null,
    '带 code 的 404 同样是「不支持」',
  )
  // 其它状态码：必须变成可见错误（此前 catch 只 setConsultReport(null) ⇒ 用户看到「没有结论」）
  assert.equal(consultFailureError(new ConfigManagerApiError('boom', 500)), 'boom')
  assert.equal(consultFailureError(new ConfigManagerApiError('timeout', 504)), 'timeout')
  // 无 status（网络层 / 解析失败）
  assert.equal(consultFailureError(new Error('fetch failed')), 'fetch failed')
  // 非 Error 值兜底为字符串，不能变成 undefined / [object Object]
  assert.equal(consultFailureError('plain text'), 'plain text')
  assert.equal(consultFailureError(undefined), 'undefined')
})

test('P9-7 接线：consult 失败时把消息写进 import.error（而不是只清空报告）', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8')
  assert.match(src, /const message = consultFailureError\(err\)/, 'catch 必须经 consultFailureError 分档')
  assert.match(src, /if \(message !== null\) \{\s*runStore\.patch\(\{ import: \{ error: message \} \}\)/, '非 404 失败必须写 import.error 供 ErrorBanner 渲染')
})

/* ---------------------------------------------------------------- P9-8 ---- */

interface Trace {
  calls: string[]
}

function flow(
  trace: Trace,
  opts: {
    unlockFails?: boolean
    analyzeFails?: boolean
    /** 第 n 次调用 cancelled() 的返回值（默认恒 false） */
    cancelledAt?: (call: number) => boolean
  } = {},
): ArchiveUnlockFlow<string> {
  let cancelledCalls = 0
  return {
    unlock: async () => {
      trace.calls.push('unlock')
      if (opts.unlockFails === true) throw new Error('密码错误')
      return { refs: ['a', 'b'] }
    },
    commitUnlocked: (refs) => { trace.calls.push('commit:' + refs.join(',')) },
    analyze: async () => {
      trace.calls.push('analyze')
      if (opts.analyzeFails === true) throw new Error('ZIP 解析失败')
      return null
    },
    rollbackUnlocked: () => { trace.calls.push('rollback') },
    cancelled: () => {
      cancelledCalls += 1
      return opts.cancelledAt === undefined ? false : opts.cancelledAt(cancelledCalls)
    },
  }
}

test('P9-8 unlockArchiveThenAnalyze：成功路径按 解锁 → 提交 → 分析 顺序进行，不回滚', async () => {
  const trace: Trace = { calls: [] }
  const outcome = await unlockArchiveThenAnalyze(flow(trace))
  assert.deepEqual(outcome, { status: 'ok' })
  assert.deepEqual(trace.calls, ['unlock', 'commit:a,b', 'analyze'])
})

test('P9-8 unlockArchiveThenAnalyze：解锁成功但 selectZip 抛错 ⇒ 回滚已提交的解锁态', async () => {
  const trace: Trace = { calls: [] }
  const outcome = await unlockArchiveThenAnalyze(flow(trace, { analyzeFails: true }))
  // 这就是审计的根因场景：archiveUnlocked 已 true 而 phase 停在 decrypt-archive
  assert.deepEqual(outcome, { status: 'failed', message: 'ZIP 解析失败', unlocked: true })
  assert.deepEqual(trace.calls, ['unlock', 'commit:a,b', 'analyze', 'rollback'], '提交过就必须回滚，且只回滚一次')
})

test('P9-8 unlockArchiveThenAnalyze：解锁本身失败 ⇒ 不提交、不回滚', async () => {
  const trace: Trace = { calls: [] }
  const outcome = await unlockArchiveThenAnalyze(flow(trace, { unlockFails: true }))
  assert.deepEqual(outcome, { status: 'failed', message: '密码错误', unlocked: false })
  assert.deepEqual(trace.calls, ['unlock'], '没提交过的解锁态没有可回滚的东西')
})

test('P9-8 unlockArchiveThenAnalyze：解锁期间向导被重置 ⇒ 丢弃结果，不提交', async () => {
  const trace: Trace = { calls: [] }
  const outcome = await unlockArchiveThenAnalyze(flow(trace, { cancelledAt: (n) => n === 1 }))
  assert.deepEqual(outcome, { status: 'cancelled' })
  assert.deepEqual(trace.calls, ['unlock'], 'reset 已清空状态，再提交会污染新一轮导入')
})

test('P9-8 unlockArchiveThenAnalyze：分析失败时若向导已被重置 ⇒ 不回滚（不覆盖新一轮）', async () => {
  const trace: Trace = { calls: [] }
  // 第 1 次（提交前）false，第 2 次（catch 里）true —— 用户恰在 analyze 期间点了重新选择
  const outcome = await unlockArchiveThenAnalyze(flow(trace, { analyzeFails: true, cancelledAt: (n) => n === 2 }))
  assert.deepEqual(outcome, { status: 'cancelled' })
  assert.deepEqual(trace.calls, ['unlock', 'commit:a,b', 'analyze'], '回滚会把已重置的向导再拽回 decrypt-archive')
})

test('P9-8 接线：onUnlockArchive 使用事务，且回滚同时写 wizard 与 store 两份状态', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8')
  assert.match(src, /const outcome = await unlockArchiveThenAnalyze\(\{/, 'onUnlockArchive 必须走事务，而不是 try 里直接 patch')
  // 回滚块：wizard 侧（setDecryptPassword('') / setArchiveEncrypted(true, …)）+ store 侧四个字段
  assert.match(src, /wizard\.setArchiveEncrypted\(true, encryptedPath\)/, '回滚必须把 wizard 恢复成「加密未解锁」')
  assert.match(src, /archiveUnlocked: false,[\s\S]{0,120}phase: 'decrypt-archive'/, '回滚必须把 phase 退回 decrypt-archive（与 archiveUnlocked 一致）')
  assert.match(src, /if \(outcome\.status === 'failed'\) \{/, '失败必须走可见错误（archiveUnlockError）')
})

/* -------------------------------------------- 导入页不许自相矛盾（真机回归） */

/**
 * 真机现场：一个 plan 完好的确认页顶着「操作失败 尚未完成分析，请先选择备份文件」。
 * 两个独立缺陷叠加成这一幕：
 *   ① `import.error` 从不随阶段推进清空 → 一次过去的失败跟着用户走过
 *      conflicts / path-mapping / secrets，最后挂在确认页上；
 *   ② 实例（内存）与 store（界面）会分裂 → 页面有分析结论、实例却是空的，
 *      点「确认导入」撞 `import.analysisIncomplete`。
 * 这里用源码断言锁住接线（纯函数测绿但没接线 = 白测，与文件头的既有约定一致）。
 */
test('回归：阶段推进必须顺带清空 import.error（陈旧错误不许跨阶段残留）', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8')
  assert.match(
    src,
    /runStore\.patch\(\{ import: \{ phase: next, error: null \} \}\)/,
    'setPhase 必须一次写完 phase 与 error: null',
  )
})

test('回归：动作入口用 store 快照补齐实例（goPreview / backToCompatibility / execute 各一次 adopt）', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8')
  const adoptCalls = src.match(/wizard\.adopt\(\{ zipPath: imp\.zipPath, analysis: imp\.analysis, plan: imp\.plan \}\)/g) ?? []
  assert.equal(adoptCalls.length, 3, '「生成计划」「退回分析」「确认导入」三个入口都要自愈')
  // goPreview：adopt 必须在 planning 闸门之后、请求之前（闸门读的是跨挂载 store，不是本地 state）
  assert.match(src, /if \(isInFlight\('import\.plan'\)\) return[\s\S]{0,300}?wizard\.adopt\(/, 'goPreview 先自愈再发请求')
  // execute：adopt 必须在置 running 之前（否则失败一次就再也补不上）
  assert.match(src, /const execute = async[\s\S]{0,400}?wizard\.adopt\([\s\S]{0,200}?running: true/, 'execute 先自愈再置 running')
})

/* ------------------------------------------------ 在途态跨挂载（T1） */

/**
 * 切页会以 `key={panel}` 重建整棵页面，而 `/plan`、`/unlock`、`/consult` 在宿主侧照跑。
 * 这三条 busy 必须来自 `in-flight` 模块（跨挂载保留、刷新即清），不能是本地 `useState`：
 * 本地态一随卸载消失，用户切回来看到「还没点」，再点一次就是第二份重活。
 * 同时锁住：闸门与界面显示同源（`isInFlight` 读同一份 store，不留 ref 副本），
 * 且三条收尾都无条件执行（夹在 `cancelled`/挂载守卫里会让按钮永远转圈）。
 */
test('planning / unlocking / consultLoading 走 in-flight，不再来自本地 useState', () => {
  const src = fs.readFileSync(CONTROLLER, 'utf8')
  assert.match(src, /const planning = useFlight\('import\.plan'\)/)
  assert.match(src, /const unlocking = useFlight\('import\.unlock'\)/)
  assert.match(src, /const consultLoading = useFlight\('import\.consult'\)/)
  assert.doesNotMatch(src, /setPlanning\b|planningRef/, '不许留第二份真相（state + ref 双写）')
  assert.doesNotMatch(src, /setUnlocking\(|setConsultLoading\(/, '这两个 setter 已无消费者')
  // 重入防线：同步读 store，连续点击时 state 尚未提交也拦得住
  assert.match(src, /if \(isInFlight\('import\.plan'\)\) return/, '防重入仍在')
  assert.match(src, /if \(imp\.zipPath === null\) return[\s\S]{0,400}?beginFlight\('import\.unlock'\)/, '解锁先过前置再进在途态')
  assert.equal(
    (src.match(/endPlan\(\)|endUnlock\(\)|endConsult\(\)/g) ?? []).length,
    3,
    'beginFlight 的 end 必须全部落在 finally 里（各一次）',
  )
  // 非请求态保持本地：预览子页与会话格式门禁不跨挂载（F18）
  assert.match(src, /const \[previewStage, setPreviewStage\] = useState<'consult' \| 'select'>\('consult'\)/)
  assert.match(src, /const \[sessionFormatBlocked, setSessionFormatBlocked\] = useState\(false\)/)
})

test('回归：换包先 mirror —— reset() 之后必须立刻 syncWizard()', () => {
  const lines = fs.readFileSync(CONTROLLER, 'utf8').split('\n')
  const resetLines = lines.flatMap((line, i) => (line.includes('wizard.reset()') ? [i] : []))
  assert.equal(resetLines.length >= 3, true, '至少三处 reset：换文件 / 产物库一键导入 / 重新选择')
  for (const i of resetLines) {
    const nearby = lines.slice(i + 1, i + 12).join('\n')
    assert.match(
      nearby,
      /runStore\.syncWizard\(\)/,
      `第 ${i + 1} 行 wizard.reset() 之后 12 行内没有 syncWizard：界面会继续展示上一份备份的计划`,
    )
  }
})
