/**
 * 字典级守卫（审计 AC2-1 / AC2-3）。
 *
 * 背景：宿主 `translate()` 只做 `template.replace(/\{(\w+)\}/g, …)`
 * （`dsh-client-locale/lib/client.js`）——它**不认识** ICU 复数段。en 里写
 * `{n, plural, section|sections}` 会原样显示成 `This machine has 2 {n, plural, section|sections} …`。
 * 于是这条守卫的判据是**整个命名空间**（不是某几个键）：`en` 的任何值都不得匹配 plural 段。
 *
 * 为什么放这里：`apply-skipped.test.ts` 曾只钉 2 个键，那 2 个键早已没有 plural ⇒ 守卫空转；
 * 现在只留这一份全命名空间版（宁可多扫一遍字典，也不要「改了 19 条却没人拦下第 20 条」）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { en as syncEn, zh as syncZh } from './sync-locales.ts'
import { skipReasonKey } from './history-model.ts'

/** ICU 复数段：`{name, plural, …}`（宿主不解析，任何语言的值里都不该出现）。 */
const PLURAL = /\{\w+,\s*plural,/

test('AC2-1：整个 sync 命名空间没有任何 ICU 复数段（宿主 translate 只替换 {name}）', () => {
  const offenders = Object.entries(syncEn)
    .filter(([, value]) => PLURAL.test(value))
    .map(([key]) => key)
  assert.deepEqual(offenders, [], 'en 文案不得含 {x, plural, …}（宿主会原样露出语法串）：' + offenders.join(', '))
  const zhOffenders = Object.entries(syncZh)
    .filter(([, value]) => PLURAL.test(value))
    .map(([key]) => key)
  assert.deepEqual(zhOffenders, [], 'zh 文案同样不得含 plural 段：' + zhOffenders.join(', '))
})

test('AC2-1：en 目录零 CJK、两侧键集一致（zh 加键必须同时补 en）', () => {
  const cjk = Object.entries(syncEn)
    .filter(([, value]) => /[\u4e00-\u9fff]/.test(value))
    .map(([key]) => key)
  assert.deepEqual(cjk, [], 'en 文案不得含中文字符：' + cjk.join(', '))
  assert.deepEqual(Object.keys(syncEn).sort(), Object.keys(syncZh).sort(), 'zh / en 键集必须逐一对应')
})

test('AC2-3：回滚开关的文案必须披露「手动一键同步始终整体回滚」这条边界', () => {
  assert.match(syncZh['autosync.rollbackOnErrorHint'], /手动「一键同步」始终整体回滚/,
    'zh hint 必须写明手动同步不受该开关影响')
  assert.match(syncEn['autosync.rollbackOnErrorHint'], /manual sync always rolls back/,
    'en hint 必须写明手动同步不受该开关影响')
})

test('AC2-1 / AC2-2 / AC2-5：本轮新增的字典键两侧齐备（缺中文或英文都会让界面露出裸键）', () => {
  for (const key of [
    'autosync.autoApplyHiddenPicked',
    'autosync.autoApplyNoRiskTier',
    'autosync.autoApplyStaleNote',
    'autosync.rollbackOnErrorHint',
    'channel.unlanded',
    'channel.unlandedRetry',
    'history.autosyncReasonUnlanded',
    // FC-1：宿主显式回传的两类「没真跑」原因（`disabled` 是未落地重试最常见的落点）
    'history.autosyncReasonDisabled',
    'history.autosyncReasonRunning',
  ] as const) {
    assert.equal(typeof syncZh[key], 'string', 'zh 缺键：' + key)
    assert.equal(typeof syncEn[key], 'string', 'en 缺键：' + key)
    assert.notEqual(syncZh[key], '', 'zh 空值：' + key)
    assert.notEqual(syncEn[key], '', 'en 空值：' + key)
  }
})

test('文案必须能被代码证明：未落地 ≠ 一个字节都没写、重试按钮打的是整轮自动同步', () => {
  // ① rollbackOnError:false 时失败分区里**已经写成功的条目留在盘上**（只有 rollbackOnError:true && anyFailed
  // 才走补偿，见 src/core/analyzer.ts:968/:1009/:1109）；只是不进 applied、不推进基线、不上行。
  // 所以「没写进本机」是假话 —— 这句语义以后不得被改回去。
  assert.match(syncZh['channel.unlandedDetail'], /未能全部确认/, 'zh 必须说「未能全部确认」而不是「没写进本机」')
  assert.match(syncZh['channel.unlandedDetail'], /已写入的部分留在本机/)
  assert.doesNotMatch(syncZh['channel.unlandedDetail'], /没写进本机/, '「一个字节都没写」是假话（部分条目会留在盘上）')
  assert.match(syncEn['channel.unlandedDetail'], /could not be fully confirmed/i)
  // ② 按钮实际打 `POST /sync/autosync/run` —— 跑的是整轮自动同步，不是「只重试那几个分区」
  assert.equal(syncZh['channel.unlandedRetry'], '立即同步一次')
  assert.equal(syncEn['channel.unlandedRetry'], 'Sync now')
})

test('AC2-6：通用失败与 503 专用原因必须是两句话（不能同义撞车）', () => {
  assert.equal(syncZh['toast.autosyncRunFailed'], '自动同步失败')
  assert.notEqual(syncZh['toast.autosyncRunFailed'], syncZh['toast.autosyncRunUnavailable'])
  assert.match(syncEn['toast.autosyncRunFailed'], /failed/i)
  assert.notEqual(syncEn['toast.autosyncRunFailed'], syncEn['toast.autosyncRunUnavailable'])
})

test('AC2-5：宿主新跳因 unlanded 必须映射到字典键（不得落到「未知原因」）', () => {
  assert.equal(skipReasonKey('unlanded'), 'history.autosyncReasonUnlanded')
  // 与「上一轮遗留」（all-unlanded）分开：一个是本轮，一个是上轮，处置方向不同
  assert.equal(skipReasonKey('all-unlanded'), 'history.autosyncReasonAllUnlanded')
})

test('统一同步命名空间：Git 分支表单与数据位置/迁移文案 zh/en 成对且非空', () => {
  for (const key of [
    'config.gitBranch',
    'config.gitBranchPlaceholder',
    'config.gitBranchHint',
    'config.gitBranchInvalid',
    'syncV2.namespace.title',
    'syncV2.namespace.mode.unified',
    'syncV2.namespace.mode.legacy',
    'syncV2.namespace.mode.unsupported',
    'syncV2.namespace.mode.error',
    'syncV2.namespace.branch.auto',
    'syncV2.namespace.branch.explicit',
    'syncV2.namespace.loc.git',
    'syncV2.namespace.loc.webdav',
    'syncV2.namespace.loc.s3',
    'syncV2.namespace.legacyNotice',
    'syncV2.namespace.migrate',
    'syncV2.namespace.migrateCloud',
    'syncV2.namespace.migrateTitle',
    'syncV2.namespace.migrateTitleCloud',
    'syncV2.namespace.noteKeepOld',
    'syncV2.namespace.noteFailureSafe',
    'syncV2.namespace.noteNoOtherDevices',
    'syncV2.namespace.planChanged',
    'syncV2.namespace.migrated',
    'syncV2.namespace.migratedCloud',
    'syncV2.namespace.alreadyUnified',
    'syncV2.namespace.loadFailed',
    'syncV2.namespace.error.configInvalid',
    'syncV2.namespace.error.configInvalidTitle',
    'syncV2.namespace.rechecking',
  ] as const) {
    assert.equal(typeof syncZh[key], 'string', 'zh 缺键：' + key)
    assert.equal(typeof syncEn[key], 'string', 'en 缺键：' + key)
    assert.notEqual(syncZh[key], '', 'zh 空值：' + key)
    assert.notEqual(syncEn[key], '', 'en 空值：' + key)
  }
})
