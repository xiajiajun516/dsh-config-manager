/**
 * 统一「占用与删除」页的接线守卫（源码级，无 DOM 测试环境）。
 *
 * 钉住：
 *  - 客户端路由常量与宿主契约路径一字不差；
 *  - 磁盘删除 / 账本 wipe 的客户端方法与 action 名；
 *  - EnvironmentSpaceView → DiskUsageCard(fillViewport) → SpaceUsageCard 的唯一挂载；
 *  - 页面同时接入 GET disk-usage、GET ledger 与四个新写/预览方法，且不再走旧 cleanup。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('SDW-01 路由常量：新增 /disk-usage/delete（不改旧 cleanup 常量）', () => {
  const routes = read('src/client/common/infra/routes.ts')
  assert.match(routes, /diskUsageDelete:\s*`\$\{API_BASE\}\/disk-usage\/delete`/, '缺少 /disk-usage/delete 客户端常量')
  assert.match(routes, /diskUsageCleanup:\s*`\$\{API_BASE\}\/disk-usage\/cleanup`/, '旧 /disk-usage/cleanup 常量必须保留')
})

test('SDW-02 ConfigManagerApi：磁盘按区删除 preview/apply 走 POST，旧 cleanup 方法保留', () => {
  const api = read('src/client/api.ts')
  assert.match(api, /async previewDiskUsageDelete\(/, '缺少 previewDiskUsageDelete')
  assert.match(api, /async applyDiskUsageDelete\(/, '缺少 applyDiskUsageDelete')
  assert.match(api, /CONFIG_MANAGER_API\.diskUsageDelete,\s*\{\s*action:\s*'preview',\s*areas\s*\}/, 'preview 必须 POST { action: preview, areas }')
  assert.match(api, /CONFIG_MANAGER_API\.diskUsageDelete,\s*\{\s*action:\s*'apply',\s*planId\s*\}/, 'apply 必须 POST { action: apply, planId }')
  assert.match(api, /async cleanupDiskUsage\(/, '旧 cleanupDiskUsage 不得删除')
  assert.match(api, /async getDiskUsage\(/, '既有 getDiskUsage 不得改契约')
})

test('SDW-03 SyncApi：账本 wipe preview/apply 沿用 syncV2Answer/SYNC_V2_API.ledger，旧 cleanup 保留', () => {
  const api = read('src/client/sync/sync-api.ts')
  assert.match(api, /async previewSyncV2LedgerWipe\(/, '缺少 previewSyncV2LedgerWipe')
  assert.match(api, /async applySyncV2LedgerWipe\(/, '缺少 applySyncV2LedgerWipe')
  assert.match(api, /action:\s*'wipe-preview'/, 'wipe-preview action 名不对')
  assert.match(api, /action:\s*'wipe-apply',\s*planId/, 'wipe-apply 必须带 planId')
  assert.match(api, /previewSyncV2LedgerCleanup/, '旧 cleanup preview 保留')
  assert.match(api, /applySyncV2LedgerCleanup/, '旧 cleanup apply 保留')
})

test('SDW-04 空间页唯一挂载链：EnvironmentSpaceView → DiskUsageCard(fillViewport) → SpaceUsageCard', () => {
  const spaceView = read('src/client/environment/EnvironmentSpaceView.tsx')
  assert.match(spaceView, /<DiskUsageCard api=\{api\} fillViewport syncApi=\{syncApi\} syncT=\{syncT\}/, '空间页只挂一张磁盘占用入口，并透传同步数据源与文案')
  assert.doesNotMatch(spaceView, /SyncLedgerSpaceCard/, '旧同步账本卡不得再作为兄弟卡出现')
  assert.equal((spaceView.match(/<DiskUsageCard\b/g) ?? []).length, 1, '只能有一个卡片入口（内部为单卡页面）')

  const disk = read('src/client/recovery/DiskUsageCard.tsx')
  assert.match(disk, /from '\.\.\/environment\/SpaceUsageCard\.tsx'/, 'fillViewport 必须委托新单卡组件')
  assert.match(disk, /if \(props\.fillViewport === true\)[\s\S]*?<SpaceUsageCard/, 'fillViewport 分支必须直接返回 SpaceUsageCard（不跑旧磁盘卡数据流）')
  assert.match(disk, /vm\.legacy\.map\(/, '非 fillViewport 的旧遗留数据渲染仍保留给既有用途/测试')

  assert.equal(fs.existsSync(path.join(ROOT, 'src/client/environment/SyncLedgerSpaceCard.tsx')), false, '旧 SyncLedgerSpaceCard 已删除')
})

test('SDW-05 SpaceUsageCard 接齐两个读接口与四个写/预览接口，不再调用旧 cleanup', () => {
  const card = read('src/client/environment/SpaceUsageCard.tsx')
  for (const call of [
    'api.getDiskUsage(',
    'api.previewDiskUsageDelete(',
    'api.applyDiskUsageDelete(',
    'syncApi.getSyncV2LedgerSpace(',
    'syncApi.previewSyncV2LedgerWipe(',
    'syncApi.applySyncV2LedgerWipe(',
  ]) {
    assert.ok(card.includes(call), 'SpaceUsageCard 缺少调用：' + call)
  }
  for (const old of ['previewSyncV2LedgerCleanup', 'applySyncV2LedgerCleanup', 'cleanupDiskUsage', 'cleanupExtra', 'envCleanupCard']) {
    assert.equal(card.includes(old), false, 'SpaceUsageCard 不得再调用/引用旧路径：' + old)
  }
  assert.match(card, /<Card\b[\s\S]*?css\.spaceCard/, '页面必须是单张 Card（.spaceCard）')
  assert.match(card, /css\.spaceList/, '列表滚动容器存在')
  assert.match(card, /css\.spaceFooter/, '底栏固定在卡内')
  assert.match(card, /<SpaceDeleteDialog/, '确认弹窗复用独立弹窗组件')
})

test('SDW-06 SpaceDeleteDialog 沿用 Modal 约定：取消初始焦点、Esc/遮罩可关、知晓行固定、危险按钮必勾', () => {
  const dlg = read('src/client/environment/SpaceDeleteDialog.tsx')
  assert.match(dlg, /<Modal\b/, '必须复用 Modal 原语（Radix Dialog）')
  assert.match(dlg, /Modal\.Header/, '标题行走 Modal.Header')
  assert.match(dlg, /Modal\.Body/, '正文走 Modal.Body')
  assert.match(dlg, /Modal\.Footer/, '按钮走 Modal.Footer')
  assert.match(dlg, /onOpenAutoFocus/, '必须把初始焦点派给取消按钮')
  assert.match(dlg, /cancelRef\.current\?\.focus\(\)/, '取消按钮需要 ref 接焦点')
  assert.match(dlg, /aria-busy|busy=/, '执行中要禁闭/忙态')
  assert.match(dlg, /spaceDlgAck/, '危险确认知晓行固定在正文之外')
  assert.match(dlg, /ackRequired/, '危险确认必须要求勾选知晓')
  assert.match(dlg, /<Checkbox\b/, '知晓勾选复用 Checkbox 原语')
  const ackIndex = dlg.indexOf('css.spaceDlgAck')
  const bodyIndex = dlg.indexOf('<Modal.Body')
  assert.ok(bodyIndex >= 0 && ackIndex > bodyIndex, '知晓行必须位于可滚动正文之后（固定不随正文滚动）')
})

test('SDW-07 页面文案不硬编码中文：新组件只用 t()/syncT() 取文案', () => {
  for (const rel of ['src/client/environment/SpaceUsageCard.tsx', 'src/client/environment/SpaceDeleteDialog.tsx']) {
    const src = read(rel)
    // 去掉注释后再扫描字符串字面量里的中文字符（与 i18n 守卫同口径，但这里先做组件级自检）
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    const literals = [...code.matchAll(/'([^'\n]*)'/g)].map((m) => m[1] ?? '')
    const han = literals.filter((s) => /[\u4e00-\u9fff]/.test(s))
    assert.deepEqual(han, [], `${rel} 的字符串字面量出现硬编码中文：${han.join(' | ')}`)
  }
})

test('SDW-08 locks 是唯一不可删例外：模型标记不可删并给原因，计划/结果排除，行仍渲染并禁用', () => {
  const view = read('src/ui/environment/space-delete-view.ts')
  assert.match(
    view,
    /def\('locks'[\s\S]{0,300}?undeletable:\s*true[\s\S]{0,160}?undeletableReasonKey:\s*'spaceDelete\.meta\.locksUndeletable'/,
    'locks 必须标记 undeletable 并使用可见原因键',
  )
  assert.match(
    view,
    /DISK_DELETE_AREA_IDS\.filter\(\(id\) => id !== 'locks' && selected\.has\(id\)\)/,
    'planSpaceDelete 必须排除 locks（preview/apply 的 diskAreas 不含它）',
  )
  assert.equal((view.match(/id !== 'locks'/g) ?? []).length >= 4, true, '选择/确认/计划/结果四个出口都要防御性排除 locks')
  const card = read('src/client/environment/SpaceUsageCard.tsx')
  assert.match(card, /row\.disabled \|\| row\.undeletable/, '组件点击处理也拒绝 undeletable 行')
  assert.match(card, /disabled=\{row\.disabled \|\| deleting \|\| previewing\}/, 'locks 行复选框由 disabled 禁选')
  assert.match(card, /title=\{row\.disabledReason \?\? undefined\}/, '禁用原因同时作为悬停提示')
})

test('SDW-09 取消确认不改状态：预览/取消不清失败原因与横幅，apply 开始才清；取消勾选失败行重算横幅', () => {
  const card = read('src/client/environment/SpaceUsageCard.tsx')
  const previewStart = card.indexOf('const startPreview')
  const confirmStart = card.indexOf('const confirmDelete')
  assert.ok(previewStart >= 0 && confirmStart > previewStart, 'startPreview / confirmDelete 的源码顺序')
  const startPreview = card.slice(previewStart, confirmStart)
  assert.doesNotMatch(startPreview, /setNotice\(null\)/, 'startPreview 不得清空 notice（取消/预览失败不得丢上一轮提示）')
  assert.doesNotMatch(startPreview, /setFailedReasons\(\{\}\)/, 'startPreview 不得清空失败原因')
  const confirmDelete = card.slice(confirmStart, card.indexOf('const dialogModel'))
  assert.match(confirmDelete, /setNotice\(null\)/, '真正开始 apply 时才清空上一轮横幅')
  assert.match(confirmDelete, /setFailedReasons\(\{\}\)/, '真正开始 apply 时才清空失败原因')

  const toggleStart = card.indexOf('const toggleRow')
  const toggleEnd = card.indexOf('const toggleQuick')
  assert.ok(toggleStart >= 0 && toggleEnd > toggleStart, 'toggleRow / toggleQuick 的源码顺序')
  const toggleRow = card.slice(toggleStart, toggleEnd)
  assert.match(
    card,
    /const dismissFailures = \(ids: readonly string\[\]\): void => \{[\s\S]*?spaceDeleteDismissFailure\(next\.failureReasons, id, failureSummary, deps\)/,
    '取消勾选失败行必须经纯模型重算横幅',
  )
  assert.match(toggleRow, /if \(!checked\) dismissFailures\(\[row\.id\]\)/, '手动取消勾选失败行调用统一的失败原因清理')
  const toggleQuick = card.slice(toggleEnd, card.indexOf('const failPreview'))
  assert.match(toggleQuick, /if \(!selecting\) dismissFailures\(quick\.selectableIds\)/, '快捷取消勾选也会清理被取消失败行')
  assert.match(card, /if \(notice !== null && notice\.kind === 'warn'\)/, '只替换结果 warn 横幅，不覆盖错误提示')
  assert.match(card, /setFailureSummary\(outcome\.failedCount > 0/, '记录上一轮删除成果用于重算横幅')
  assert.match(card, /setFailureSummary\(null\)/, '清空失败原因时同步清空成果摘要')
})

test('SDW-10 弹窗关闭焦点还原：打开边沿捕获触发元素，关闭后在 Modal 退场外还原（不改共享 Modal）', () => {
  const dlg = read('src/client/environment/SpaceDeleteDialog.tsx')
  assert.match(dlg, /document\.activeElement/, '打开边沿捕获触发元素')
  assert.match(dlg, /returnFocusRef\.current = returnFocusTo/, '优先记录父组件在触发按钮禁用前传入的元素')
  assert.match(dlg, /active instanceof HTMLElement && active !== document\.body/, '缺省时只记录打开前位于页面上的元素')
  assert.match(dlg, /if \(open && !wasOpenRef\.current\)/, '只在 open 边沿捕获，避免重渲染覆盖')
  assert.match(dlg, /target\.isConnected/, '还原前确认触发元素仍在 DOM')
  assert.match(dlg, /target\.focus\(\{ preventScroll: true \}\)/, '关闭后还原焦点到触发元素')
  assert.match(dlg, /requestAnimationFrame/, '等 Modal 退场后再还原')
  assert.match(dlg, /'disabled' in target/, '触发按钮暂时禁用（apply 中）时等待其恢复')
  assert.match(dlg, /returnFocusTo\?: HTMLElement \| null/, '支持父组件传入禁用前捕获的触发元素')
  assert.match(dlg, /returnFocusFallback\?: HTMLElement \| null/, '支持触发元素不可用时的兜底目标')
  assert.match(dlg, /fallback\.focus\(\{ preventScroll: true \}\)/, '触发按钮仍禁用时把焦点交给兜底目标')
  const card = read('src/client/environment/SpaceUsageCard.tsx')
  assert.match(card, /dialogReturnFocusRef/, '卡片在 preview 禁用触发按钮前记录触发元素')
  assert.match(card, /returnFocusTo=\{dialogReturnFocusRef\.current\}/, '触发元素传给确认弹窗')
  assert.match(card, /returnFocusFallback=\{dialogFallbackFocusRef\.current\}/, '卡片区域作为兜底焦点目标传入')
  assert.match(card, /tabIndex=\{-1\}/, '卡片区域可程序化聚焦（不进 Tab 序列）')
  const captureAt = card.indexOf('const active = document.activeElement')
  const previewStart = card.indexOf('const startPreview')
  const previewingAt = card.indexOf('setPreviewing(true)', previewStart)
  assert.ok(captureAt > previewStart && captureAt < previewingAt, '必须在按钮被 preview 禁用前捕获焦点元素')
  const css = read('src/client/styles/pages/environment.css')
  assert.match(css, /\.spaceCard:focus\s*\{[^}]*outline:\s*none/, '兜底焦点不显示卡片焦点环')
  const modal = read('src/client/common/primitives/Modal.tsx')
  assert.doesNotMatch(
    dlg.replace(/\/\*[\s\S]*?\*\//g, ''),
    /Dialog\.Trigger/,
    '本轮不改共享 Modal / 不引入 Trigger',
  )
  assert.match(modal, /Dialog\.Content/, '共享 Modal 仍是 Radix Dialog.Content 原语')
})

test('SDW-11 轻微项：0 B 账本行给禁用理由；快捷选择后滚动到首个选中行', () => {
  const view = read('src/ui/environment/space-delete-view.ts')
  assert.match(
    view,
    /meta: zero \? `\$\{fullMeta\} · \$\{t\('spaceDelete\.meta\.noData'\)\}` : fullMeta/,
    '0 B 账本行追加「无可删除数据」',
  )
  const card = read('src/client/environment/SpaceUsageCard.tsx')
  assert.match(card, /requestAnimationFrame/, '快捷选中后用 rAF 等 DOM 提交再滚动')
  assert.match(card, /data-row-id=\{row\.id\}/, '行带 data-row-id 以供定位')
  assert.match(card, /quick\.selectableIds\[0\]/, '滚到首个被勾选的可重建行')
  assert.match(card, /list\.scrollTop/, '只在列表容器内滚动，不滚动整页')
  assert.match(card, /if \(!selecting\)/, '取消勾选时不滚动')
})
