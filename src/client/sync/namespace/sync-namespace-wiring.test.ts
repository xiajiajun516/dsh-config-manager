/**
 * 统一同步命名空间 · 界面接线守卫（源码级，无 DOM）。
 *
 * 钉住：路由常量与 API 请求形状；数据位置卡位于同步概览与通道卡之间；多通道逐行渲染与
 * 单通道/加载/失败/空态；迁移弹窗结构（Modal 底座、blocked 只留关闭、焦点还原兜底）；
 * Git 分支字段只在 git 表单出现并接入自动保存/脏字段/回填链路；zh/en 文案键成对；CSS 类存在。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { loadBundledCss } from '../../../../scripts/css-bundle.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const CARD = read('src/client/sync/namespace/SyncNamespaceCard.tsx')
const DIALOG = read('src/client/sync/namespace/SyncNamespaceDialog.tsx')
const HOOK = read('src/client/sync/namespace/use-sync-namespace.ts')
const MODEL = read('src/ui/sync-namespace/model.ts')
const VIEW = read('src/ui/sync-settings-view.ts')
const DIALOG_CFG = read('src/client/sync/ChannelConfigDialog.tsx')
const PANEL = read('src/client/sync/SyncPanel.tsx')
const CTRL = read('src/client/sync/use-sync-panel-controller.ts')
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'))

test('NSW-01 路由与 API：SYNC_V2_API.namespace + 三个方法（GET / migrate-preview / migrate-apply，channel 可选）', () => {
  const routes = read('src/client/common/infra/routes.ts')
  assert.match(routes, /namespace:\s*`\$\{API_BASE\}\/sync\/v2\/namespace`/, 'SYNC_V2_API 缺少 namespace')
  const api = read('src/client/sync/sync-api.ts')
  assert.match(api, /async getSyncV2Namespace\(\)[\s\S]*?getJsonAnswer<unknown>\(SYNC_V2_API\.namespace/)
  assert.match(api, /async previewSyncV2NamespaceMigration\(channel\?: SyncNamespaceChannel\)[\s\S]*?\{ action: 'migrate-preview', channel \}/)
  assert.match(api, /async previewSyncV2NamespaceMigration[\s\S]*?action: 'migrate-preview' \}/, '不传 channel 时不携带 channel 字段')
  assert.match(api, /async applySyncV2NamespaceMigration\(planId: string, channel\?: SyncNamespaceChannel\)[\s\S]*?\{ action: 'migrate-apply', planId, channel \}/)
  assert.match(api, /branch\?: string;/, 'SyncStatusResponse / SyncPushPayload 需含 branch 字段')
})

test('NSW-02 纯逻辑落点：src/ui/sync-namespace.ts 无 React/client 依赖，解析/行模型/校验可 node 测', () => {
  assert.doesNotMatch(MODEL, /from 'react'/, 'ui 纯逻辑不得 import React')
  assert.doesNotMatch(MODEL, /from '\.\.\/client\//, 'ui 纯逻辑不得反向 import client')
  assert.match(MODEL, /export function parseSyncNamespaceViews\(/)
  assert.match(MODEL, /export function namespaceRowModel\(/)
  assert.match(MODEL, /export function namespaceBlockedText\(/)
  assert.match(MODEL, /export function validateGitBranchInput\(/)
  assert.match(MODEL, /payload\['views'\]/, '必须兼容 {views:[…]} 新形状')
  assert.match(MODEL, /typeof payload\['channel'\] === 'string'/, '必须兼容旧单 view（带 channel 的载荷）')
  assert.match(MODEL, /reason: 'invalid-mode'/, '未知 mode 落 error 不冒充统一')
  assert.match(MODEL, /view\.reason === 'channel-unconfigured'\) continue/, '未配置通道不出现在数据位置卡')
})

test('NSW-03 同步页装配：数据位置卡位于 SyncPageTop 与 SyncChannelSection 之间；刷新/迁移成功后刷新', () => {
  const topAt = PANEL.indexOf('<SyncPageTop')
  const nsAt = PANEL.indexOf('<SyncNamespaceCard')
  const sectionAt = PANEL.indexOf('<SyncChannelSection')
  assert.ok(topAt >= 0 && nsAt > topAt && sectionAt > nsAt, 'SyncNamespaceCard 必须在概览之后、通道卡之前')
  assert.match(PANEL, /import \{ namespaceCardEnabled \} from '\.\.\/\.\.\/ui\/sync-namespace\/model\.ts'/, '装配层使用纯函数启用判定')
  assert.match(PANEL, /<SyncNamespaceCard api=\{api\} t=\{t\} enabled=\{namespaceCardEnabled\(state\.statusInfo\)\} reloadKey=\{String\(saveTick\)\} refreshSignal=\{state\.loading \|\| pageTop\.refreshing\} refreshNonce=\{namespaceTick\} onAfterMigrate=\{\(\) => \{ void loadStatus\(\); pageTop\.reload\(\) \}\}/, '装配层以 namespaceCardEnabled(statusInfo) 作启用判定（含 configIssues 非空）')
  assert.doesNotMatch(PANEL, /enabled=\{state\.statusInfo\?\.configured === true\}/, '不得只用 configured 判定（单通道 config-invalid 会被静默隐藏）')
  assert.match(CARD, /useSyncNamespace\(api, t, \{ enabled, reloadKey, refreshSignal, \.\.\.\(refreshNonce === undefined \? \{\} : \{ refreshNonce \}\), onAfterMigrate \}\)/, '卡内自包含 namespace 状态机（不膨胀 controller）')
  assert.match(HOOK, /if \(!previous && refreshSignal && enabled && loadInFlightRef\.current === 0\) \{[\s\S]*?void load\(loadRef\.current\.status === 'ready'\)/, '页面刷新上升沿重读一次（已有在途刷新则跳过）')
  assert.doesNotMatch(CTRL, /useSyncNamespace/, 'controller 不再承载 namespace 装配（控制在行数棘轮内）')
  assert.doesNotMatch(PANEL, /SyncLedgerSpaceCard/, '不得回退旧结构')
})

test('NSW-04 数据位置卡：逐行渲染、不标当前/活动、无硬编码中文、未配置不渲染', () => {
  assert.match(CARD, /if \(!enabled\) return null/, '未配置任何通道整卡不渲染')
  assert.match(CARD, /views\.length === 0/, '无已配置通道行不渲染')
  assert.match(CARD, /views\.map\(\(view\) =>/, '多通道逐行渲染')
  assert.match(CARD, /namespaceRowModel\(view, t\)/, '行文案/徽标/动作来自纯模型')
  assert.match(CARD, /data-ns-channel=\{row\.channel\}/, '行带通道标记')
  assert.match(CARD, /row\.action\.kind === 'migrate'/, '每行自己的迁移入口')
  assert.match(CARD, /row\.action\.kind === 'blocked'/, 'blocked 行禁用按钮 + title 完整原因')
  assert.match(CARD, /disabled title=\{row\.action\.title\}/, 'blocked 按钮禁用且 title 放完整原因')
  assert.match(CARD, /row\.branchChip !== null/, 'Git 自动/已指定 chip')
  assert.match(CARD, /title=\{row\.hintTitle \?\? row\.locationTitle\}/, '行 title 放完整提示/原因')
  assert.match(CARD, /status === 'loading'/, '加载骨架存在')
  assert.match(CARD, /status === 'error'/, '读取失败态存在')
  assert.match(CARD, /namespace\.refresh/, '失败态提供重试')
  assert.match(CARD, /<SyncNamespaceDialog/, '迁移弹窗挂载')
  assert.doesNotMatch(CARD, /当前通道|活动通道|active\b/, '不特别标当前/活动通道')
  const labels = [...CARD.matchAll(/'([^'\n]*)'/g)].map((m) => m[1] ?? '').filter((s) => /[\u4e00-\u9fff]/.test(s))
  assert.deepEqual(labels, [], 'SpaceNamespaceCard 字符串字面量不得硬编码中文')
})

test('NSW-05 迁移弹窗：Modal 底座、确认/执行/blocked 结构、三条注意、焦点还原兜底', () => {
  assert.match(DIALOG, /import \{ Modal \} from '\.\.\/\.\.\/common\/primitives\/Modal\.tsx'/)
  assert.match(DIALOG, /<Modal\b[\s\S]*?<Modal\.Header[\s\S]*?<Modal\.Body[\s\S]*?<Modal\.Footer/, '走 Modal Header/Body/Footer 既有底座')
  assert.match(DIALOG, /onOpenAutoFocus/, '初始焦点派给取消按钮')
  assert.match(DIALOG, /cancelRef\.current\?\.focus\(\)/)
  assert.match(DIALOG, /const blocked = dialog\?\.phase === 'blocked'/, 'blocked 由流程 phase 决定')
  assert.match(DIALOG, /blocked \? \([\s\S]*?common\.close/, 'blocked 只留关闭')
  assert.match(DIALOG, /t\('syncV2\.namespace\.start'\)/, '确认按钮「开始迁移」')
  assert.match(DIALOG, /flowBusyTextKey\(dialog\)/, '进行中/重检中文案来自流程状态机')
  assert.match(DIALOG, /className=\{css\.nsDlgStatus\} role="status">\{t\(busyKey\)\}/, '进行中文案（正在迁移… / 正在重新检查… / 正在检查…）显示在弹窗状态行')
  assert.match(DIALOG, /\{t\('syncV2\.namespace\.start'\)\}/, '确认按钮仍以「开始迁移」为可访问名（loading 时禁用 + spinner）')
  assert.match(DIALOG, /flowCanConfirm\(dialog\)/, '按钮可用性由 flowCanConfirm 决定')
  assert.match(DIALOG, /const applying = dialog\?\.phase === 'applying'/, 'applying 在途禁闭；rechecking/refreshing 允许取消/关闭')
  assert.match(DIALOG, /disabled=\{!canConfirm\}/, '重检/阻塞/刷新期间确认按钮禁用')
  for (const key of ['noteKeepOld', 'noteFailureSafe', 'noteNoOtherDevices', 'from', 'to', 'contents', 'channelRow']) {
    assert.ok(DIALOG.includes(`syncV2.namespace.${key}`), `迁移弹窗缺少文案键 ${key}`)
  }
  assert.match(DIALOG, /namespaceCountsText\(preview\.objects, preview\.bytes, t, formatBytes\)/, '对象数/字节含未知兜底')
  assert.match(DIALOG, /returnFocusRef\.current = focusTo/, '打开边沿记录触发元素')
  assert.match(DIALOG, /fallbackFocusRef\.current = focusFallback/, '打开边沿记录兜底目标')
  assert.match(DIALOG, /requestAnimationFrame/, '退场后还原焦点')
  assert.match(DIALOG, /fallback\.focus\(\{ preventScroll: true \}\)/, '触发按钮已消失时退回数据位置卡')
  assert.match(DIALOG, /target\.isConnected/, '还原前确认触发元素仍在 DOM')
  assert.doesNotMatch(DIALOG, /Dialog\.Trigger/, '不改共享 Modal / 不引入 Trigger')
  const labels = [...DIALOG.matchAll(/'([^'\n]*)'/g)].map((m) => m[1] ?? '').filter((s) => /[\u4e00-\u9fff]/.test(s))
  assert.deepEqual(labels, [], 'SyncNamespaceDialog 字符串字面量不得硬编码中文')
})

test('NSW-06 迁移状态机：preview → 确认 → apply；already-unified、blocked、plan-changed 自动重检、失败保留弹窗；关闭作废令牌', () => {
  assert.match(HOOK, /api\.previewSyncV2NamespaceMigration\(channel\)/)
  assert.match(HOOK, /reduceSyncNamespaceMigrate\(migrateRef\.current, event\)/, '弹窗流程走纯 reducer')
  assert.match(HOOK, /api\.applySyncV2NamespaceMigration\(preview\.planId, dialog\.channel\)/)
  assert.match(HOOK, /if \(dialog === null \|\| !flowCanConfirm\(dialog\) \|\| dialog\.preview === null\) return/, '只有 confirm 态 + 有效 preview 才发 apply（重检中/旧 planId 不可能提交）')
  assert.match(HOOK, /if \(current\.dialog === null \|\| !flowCanClose\(current\.dialog\)\) return[\s\S]*?opSeqRef\.current \+= 1[\s\S]*?dispatchMigrate\(\{ type: 'close-dialog' \}\)/, '关闭前检查 phase；作废在途令牌并清空 busy')
  assert.match(HOOK, /const tokenAlive = \(token: number\): boolean => mountedRef\.current && token === opSeqRef\.current/, '迟到响应按令牌丢弃')
  assert.match(HOOK, /preview\.status === 'already-unified'[\s\S]*?finishUnified\(channel, true\)/, 'preview 已统一 → 提示 + 刷新')
  assert.match(HOOK, /preview\.status === 'blocked'[\s\S]*?namespaceBlockedText\(preview\.blockedReason, t\)/, 'preview blocked → 不弹确认框')
  assert.match(HOOK, /kind === 'plan-changed'[\s\S]*?type: 'apply-plan-changed'[\s\S]*?t\('syncV2\.namespace\.planChanged'\)[\s\S]*?await previewOnce\(channel\)/, '409 plan-changed → 进入 rechecking（旧 preview 作废）并自动重新 preview')
  assert.match(HOOK, /type: 'recheck-ready'[\s\S]*?preview,/, '重检成功 → 用新 preview/新 planId 回到 confirm')
  assert.match(HOOK, /type: 'recheck-failed',[\s\S]*?notice: \{ kind: 'error'/, '重检失败 → blocked 错误态（不保留旧 preview）')
  assert.match(HOOK, /type: 'recheck-blocked'/, '重检返回 blocked → blocked 态')
  assert.match(HOOK, /type: 'apply-blocked'[\s\S]*?await load\(true\)[\s\S]*?type: 'refresh-blocked'/, 'apply blocked → refreshing → blocked')
  assert.match(HOOK, /type: 'apply-other-failed'/, '普通失败保留当前 preview 可重试')
  assert.match(HOOK, /redact\(namespaceErrorDetail\(error\)\)/, '其他失败经 redact 后展示')
  assert.match(HOOK, /toast\.ok\(t\(channel === 'git' \? 'syncV2\.namespace\.migrated' : 'syncV2\.namespace\.migratedCloud'\)\)/, '成功 toast 带通道名')
  assert.match(HOOK, /void load\(true\)\s*\n\s*afterMigrateRef\.current\(\)/, '成功后刷新 namespace 与 status（不乐观改写）')
  assert.match(HOOK, /return \{\s*\.\.\.loadState,\s*\.\.\.migrate,\s*dialogFocus: focusRef\.current,/, 'controller 暴露 load/migrate/dialogFocus')
  assert.match(HOOK, /loadInFlightRef\.current === 0/, '迁移成功收尾已发起刷新时，页面刷新上升沿不重复读 namespace')
})

test('NSW-07 Git 分支字段只在 git 表单出现，并接入校验/自动保存/提示与错误行', () => {
  const gitStart = DIALOG_CFG.indexOf("channel === 'git' && (")
  const webdavStart = DIALOG_CFG.indexOf("channel === 'webdav' && (")
  assert.ok(gitStart >= 0 && webdavStart > gitStart, 'git / webdav 表单分支存在且 git 在前')
  const gitBlock = DIALOG_CFG.slice(gitStart, webdavStart)
  assert.match(gitBlock, /t\('config\.gitBranch'\)/, 'git 表单含仓库分支标签')
  assert.match(gitBlock, /t\('config\.gitBranchPlaceholder'\)/, 'placeholder「留空 = 自动（推荐）」')
  assert.match(gitBlock, /t\('config\.gitBranchHint'\)/, '提示行')
  assert.match(gitBlock, /onFormChange\(\{ gitBranch: e\.target\.value \}\)/, '改动走自动保存补丁')
  assert.match(gitBlock, /gitBranchInvalid[\s\S]*?css\.formError[\s\S]*?config\.gitBranchInvalid/, '非法分支名替换为红色内联错误（同一位置）')
  assert.match(gitBlock, /\? <div id=\{`\$\{channel\}-git-branch-note`\} className=\{css\.formError\}[\s\S]*?: <div id=\{`\$\{channel\}-git-branch-note`\} className=\{css\.hint\}/, '提示行与错误行同位置切换、不跳动')
  assert.equal((DIALOG_CFG.match(/gitBranchInvalid/g) ?? []).length >= 2, true)
  assert.match(DIALOG_CFG, /validateGitBranchInput\(gitBranch\)\.ok/, '与后端同规则的纯函数校验')
  // 分支字段位于子目录之后、token 之前
  const subdirAt = gitBlock.indexOf("t('config.gitSubdir')")
  const branchAt = gitBlock.indexOf("t('config.gitBranch')")
  const tokenAt = gitBlock.indexOf("t('config.token')")
  assert.ok(subdirAt >= 0 && branchAt > subdirAt && tokenAt > branchAt, '仓库分支位于子目录之后、认证 token 之前')
  const afterGit = DIALOG_CFG.slice(webdavStart)
  assert.equal(afterGit.includes('gitBranch'), false, 'WebDAV/S3/Gist 表单不出现 gitBranch 字段')
})

test('NSW-08 Git 分支全链路：表单快照/保存体/脏字段/回填/清空/存储', () => {
  assert.match(VIEW, /gitBranch: string/, 'SyncFormSnapshot 含 gitBranch')
  assert.match(VIEW, /const branch = opts\.includeBranch === true \? form\.gitBranch\.trim\(\) : ''/, '仅保存配置时携带 branch')
  assert.match(VIEW, /buildSyncConfigBody\(form: SyncFormSnapshot\)[\s\S]*?validateGitBranchInput\(form\.gitBranch\)\.ok[\s\S]*?includeBranch: true/, '非法分支阻止自动保存')
  assert.match(VIEW, /branch\?: string/, 'SyncPushBody 含 branch 字段')
  const dirty = read('src/client/sync/config-dirty.ts')
  assert.match(dirty, /gitBranch: string/, 'StatusFormFields 含 gitBranch')
  assert.match(dirty, /branch\?: string/, 'StatusFormSource 含 branch')
  assert.match(dirty, /gitBranch: info\.branch \?\? ''/, 'formPatchFromStatus 回填 branch')
  const guard = read('src/client/sync/config-clear-guard.ts')
  assert.match(guard, /gitBranch\?: string/, 'ClearedFormFields 含 gitBranch')
  assert.match(guard, /git: \{ repoUrl: '', gitBranch: '', token: '' \}/, '断开 git 通道清空 gitBranch')
  const store = read('src/client/run-store/types.ts')
  assert.match(store, /gitBranch: string/, 'SyncStoreSlice 含 gitBranch')
  assert.match(CTRL, /gitBranch: s\.gitBranch \?\? ''/, 'initFromStore 兼容旧持久化切片')
  const snapshot = read('src/client/sync/namespace/sync-form-snapshot.ts')
  assert.match(snapshot, /gitBranch: s\.gitBranch,/, 'formOfSyncUiState 透传 gitBranch')
  assert.match(CTRL, /export \{ formOfSyncUiState \} from '\.\/namespace\/sync-form-snapshot\.ts'/, 'controller 保持原导出名')
})

test('NSW-09 文案键 zh/en 成对且 en 无 CJK；CSS 类存在且颜色走 --cm-*', () => {
  const locales = read('src/client/sync/sync-locales.ts')
  for (const key of [
    'config.gitBranch', 'config.gitBranchPlaceholder', 'config.gitBranchHint', 'config.gitBranchInvalid',
    'syncV2.namespace.title', 'syncV2.namespace.mode.unified', 'syncV2.namespace.mode.legacy',
    'syncV2.namespace.mode.unsupported', 'syncV2.namespace.mode.error', 'syncV2.namespace.loc.git',
    'syncV2.namespace.loc.webdav', 'syncV2.namespace.loc.s3', 'syncV2.namespace.migrate',
    'syncV2.namespace.migrateCloud', 'syncV2.namespace.blocked.branchExplicit',
    'syncV2.namespace.planChanged', 'syncV2.namespace.migrated', 'syncV2.namespace.migratedCloud',
    'syncV2.namespace.error.configInvalid', 'syncV2.namespace.error.configInvalidTitle', 'syncV2.namespace.rechecking',
  ]) {
    const count = locales.split(`'${key}':`).length - 1
    assert.equal(count, 2, `键 ${key} 必须在 zh / en 各出现一次（实际 ${count}）`)
  }
  for (const cls of ['nsCardWrap', 'nsCard', 'nsHead', 'nsTitle', 'nsRow', 'nsChannel', 'nsMain', 'nsLine', 'nsLoc', 'nsChip', 'nsHint', 'nsAction', 'nsDlgList', 'nsDlgRow', 'nsDlgLabel', 'nsDlgValue', 'nsDlgNotice', 'nsDlgNotes', 'nsSkeleton', 'nsErrBody']) {
    assert.match(CSS, new RegExp(`\\.${cls}\\s*\\{`), `缺少 CSS 类 .${cls}`)
  }
  assert.ok(CARD.includes('css.nsRow') && CARD.includes('css.nsCardWrap') && CARD.includes('css.nsAction'), '组件使用的类与样式对齐')
  assert.ok(DIALOG.includes('css.nsDlgList') && DIALOG.includes('css.nsDlgNotes') && DIALOG.includes('css.nsDlgNotice'))
  const cardCss = /\.nsCardWrap\s*\{[\s\S]*?\}/.exec(CSS)?.[0] ?? ''
  const rowCss = /\.nsRow\s*\{[\s\S]*?\}/.exec(CSS)?.[0] ?? ''
  for (const body of [cardCss, rowCss]) {
    assert.doesNotMatch(body, /#[0-9a-fA-F]{3,8}\b|rgba?\(/, '新增样式不得硬编码颜色')
  }
  assert.match(CSS, /\.nsRow\[data-tone='warn'\]\s*\{[\s\S]*?var\(--cm-warn\)/, '旧位置行 warn 描边走 token')
})

test('NSW-10 单通道 config-invalid 启用：SyncStatusResponse 暴露 configIssues；判定不消费 message、卡片不渲染被拒 URL', () => {
  const api = read('src/client/sync/sync-api.ts')
  assert.match(api, /export interface SyncConfigIssueView \{[\s\S]*?readonly code: string[\s\S]*?readonly channel: string[\s\S]*?readonly message: string/, '本地镜像宿主 configIssues 条目（type-only，不 import 后端）')
  assert.match(api, /configIssues\?: readonly SyncConfigIssueView\[\]/, 'SyncStatusResponse.configIssues 可选（兼容旧宿主缺省）')
  assert.match(MODEL, /export function namespaceCardEnabled\(status: NamespaceCardStatusLike \| null \| undefined\): boolean \{[\s\S]*?if \(status\.configured === true\) return true[\s\S]*?Array\.isArray\(status\.configIssues\) && status\.configIssues\.length > 0/, '启用判定：configured===true 或 configIssues 非空')
  // 只读取 configIssues 长度，不读取 message；Card/Dialog 不引用 configIssues 或 message
  assert.doesNotMatch(MODEL, /\.message\b/, '纯模型不得消费 configIssues[].message（可能含被拒 URL/路径）')
  assert.doesNotMatch(CARD, /configIssues|\.message\b/, '数据位置卡不得渲染 configIssues.message')
  assert.doesNotMatch(DIALOG, /configIssues|\.message\b/, '迁移弹窗不得渲染 configIssues.message')
  // 单通道 config-invalid 行展示专用提示与完整 title（空按钮由 NS-14 行为测试断言）
  assert.match(MODEL, /view\.reason === 'config-invalid'[\s\S]*?syncV2\.namespace\.error\.configInvalid[\s\S]*?configInvalidTitle/, 'config-invalid 专属提示与完整 title')
  const locales = read('src/client/sync/sync-locales.ts')
  for (const key of ['syncV2.namespace.error.configInvalid', 'syncV2.namespace.error.configInvalidTitle']) {
    assert.equal(locales.split(`'${key}':`).length - 1, 2, `${key} 必须 zh/en 成对`)
  }
})

test('NSW-11 baseline 重置入口与流程接线：仅 unowned&&!initialized 出重置按钮，独立 reducer/hook/弹窗不复用迁移 planId/文案', () => {
  const RESET_FLOW = read('src/ui/sync-namespace/reset-flow.ts')
  const RESET_HOOK = read('src/client/sync/namespace/use-sync-baseline-reset.ts')
  const RESET_DIALOG = read('src/client/sync/namespace/SyncBaselineResetDialog.tsx')
  const LABELS = read('src/client/sync/v2/v2-labels.ts')
  const LOCALES = read('src/client/sync/sync-locales.ts')
  // 入口条件只在行模型里由 unowned+initialized=false 产生 reset-baseline 动作
  assert.match(MODEL, /view\.initialized === false && view\.baseline === 'unowned'/)
  assert.match(MODEL, /action = \{ kind: 'reset-baseline'/)
  assert.match(MODEL, /view\.initialized === false && view\.baseline === 'unowned'[\s\S]*?syncV2\.namespace\.resetBaseline/)
  // Card 渲染重置按钮并装配独立重置 hook/弹窗
  assert.match(CARD, /useSyncBaselineReset\(api, t,/)
  assert.match(CARD, /SyncBaselineResetDialog/)
  assert.match(CARD, /row\.action\.kind === 'reset-baseline'/)
  assert.match(CARD, /data-ns-reset=\{row\.channel\}/)
  assert.match(CARD, /reset\.startReset\(row\.channel\)/)
  assert.match(CARD, /reset\.confirmReset/)
  // 纯 reducer：只有 confirm+ready+非空 planId 可确认；rechecking 旧 preview 置 null；applying 禁闭；blocked 不可确认
  assert.match(RESET_FLOW, /dialog\.phase === 'confirm'[\s\S]*?dialog\.preview\.status === 'ready'/)
  assert.match(RESET_FLOW, /dialog\.preview\.planId !== ''/)
  assert.match(RESET_FLOW, /phase: 'rechecking', preview: null/)
  assert.match(RESET_FLOW, /dialog\.phase !== 'applying'/)
  assert.match(RESET_FLOW, /case 'close-dialog':[\s\S]*?!resetCanClose\(dialog\)/)
  assert.match(RESET_FLOW, /resetBlockedTextKey[\s\S]*?syncV2\.namespace\.resetBlocked\.generic/)
  // hook 只调用 baseline-reset 两个方法，不碰迁移方法/迁移 toast 文案；成功刷新与 toast
  assert.match(RESET_HOOK, /api\.previewSyncV2BaselineReset\(channel\)/)
  assert.match(RESET_HOOK, /api\.applySyncV2BaselineReset\(planId, dialog\.channel\)/)
  assert.doesNotMatch(RESET_HOOK, /previewSyncV2NamespaceMigration|applySyncV2NamespaceMigration/)
  assert.doesNotMatch(RESET_HOOK, /syncV2\.namespace\.migrat|syncV2\.namespace\.planChanged|syncV2\.namespace\.migrateTitle/)
  assert.match(RESET_HOOK, /toast\.ok\(t\('syncV2\.namespace\.resetSuccess'\)\)/)
  assert.match(RESET_HOOK, /afterResetRef\.current\(\)/)
  assert.match(RESET_HOOK, /opSeqRef\.current \+= 1[\s\S]*?dispatch\(\{ type: 'close-dialog' \}\)/)
  // 弹窗：blocked 只留关闭；确认只在 ready 且非 pending；不复用迁移文案
  assert.match(RESET_DIALOG, /blocked \?[\s\S]*?t\('common\.close'\)/)
  assert.match(RESET_DIALOG, /disabled=\{!canConfirm\}/)
  assert.match(RESET_DIALOG, /onClick=\{\(\) => \{ if \(canConfirm\) onConfirm\(\) \}\}/)
  assert.doesNotMatch(RESET_DIALOG, /syncV2\.namespace\.migrat|syncV2\.namespace\.start/)
  // 文案/错误映射：baseline-unowned 与 remote-vanished 有独立键且 zh/en 成对；不落 stateUnreadable
  assert.match(LABELS, /'baseline-unowned': 'v2\.unavailable\.reason\.baselineUnowned'/)
  assert.match(LABELS, /'remote-vanished': 'v2\.unavailable\.reason\.remoteVanished'/)
  for (const key of ['v2.unavailable.reason.baselineUnowned', 'v2.unavailable.reason.remoteVanished', 'syncV2.namespace.mode.unifiedUninitialized', 'syncV2.namespace.resetBaseline', 'syncV2.namespace.resetSuccess']) {
    assert.ok(LOCALES.includes(`'${key}'`), `locales 缺 ${key}`)
  }
  assert.equal(LOCALES.split("'v2.unavailable.reason.baselineUnowned'").length - 1, 2, 'zh/en 各一次')
  assert.equal(LOCALES.split("'v2.unavailable.reason.remoteVanished'").length - 1, 2, 'zh/en 各一次')
})
test('NSW-12 真机修复接线：fresh clean 抑制页面失败；成功 push/pull 递增显式 namespace 刷新 token', () => {
  const OVERVIEW = read('src/ui/sync-overview.ts')
  const DIFF = read('src/client/sync/use-sync-diff.ts')
  const HOOK = read('src/client/sync/namespace/use-sync-namespace.ts')
  const CTRL = read('src/client/sync/use-sync-panel-controller.ts')
  // T2：纯函数定义 fresh clean，标题 fresh clean 优先 upToDate，页面失败条由 overview 抑制
  assert.match(OVERVIEW, /export function isFreshCleanOverview\(overview: SyncOverview\): boolean/)
  assert.match(OVERVIEW, /if \(isFreshCleanOverview\(overview\)\) return \{ kind: 'upToDate' \}/)
  assert.match(OVERVIEW, /if \(input\.busy\) return \{ kind: 'busy' \}[\s\S]*?isFreshCleanOverview\(overview\)[\s\S]*?lastRunStatus === 'failed'/)
  assert.match(OVERVIEW, /const suppressed = input\.overview !== undefined && isFreshCleanOverview\(input\.overview\)/)
  // use-sync-diff 只传事实（overview），不改 AutosyncCard
  assert.match(DIFF, /syncPageAlerts\(\{[\s\S]*?lastFailure: unlandedReasonText\(statusInfo, channel\),[\s\S]*?overview,/)
  // T3：hook 接收 refreshNonce；token 变化即 load（不看 loadInFlight；不依赖 refreshSignal 上升沿）
  assert.match(HOOK, /refreshNonce\?: number/)
  assert.match(HOOK, /namespaceNonceChanged\(previous, refreshNonce, enabled\)/)
  const nonceBlock = HOOK.slice(HOOK.indexOf('const lastNonceRef'), HOOK.indexOf('const refresh = '))
  assert.ok(nonceBlock.length > 0, '缺少显式刷新 nonce effect')
  assert.match(nonceBlock, /void load\(/)
  assert.doesNotMatch(nonceBlock, /loadInFlightRef/, '显式刷新不得因在途而跳过')
  assert.doesNotMatch(nonceBlock, /lastRefreshSignalRef/, '显式刷新不得依赖 refreshSignal 上升沿')
  // Card 透传 refreshNonce；Panel 传 controller 的 namespaceTick
  assert.match(CARD, /refreshNonce\?: number/)
  assert.match(CARD, /refreshNonce === undefined \? \{\} : \{ refreshNonce \}/)
  assert.match(PANEL, /refreshNonce=\{namespaceTick\}/)
  assert.match(PANEL, /saveTick, namespaceTick/)
  // controller：成功 v2 推送/拉取（tone !== 'error'）、v1 推送 report.ok、迁移 onApplied 递增 tick；失败不递增
  assert.match(CTRL, /const \[namespaceTick, setNamespaceTick\] = useState\(0\)/)
  assert.match(CTRL, /if \(v2Notice\.tone !== 'error'\) setNamespaceTick\(\(n\) => n \+ 1\)/)
  assert.match(CTRL, /if \(report\.ok\) \{[\s\S]*?pageTop\.reload\(\)[\s\S]*?setNamespaceTick\(\(n\) => n \+ 1\)/)
  assert.match(CTRL, /if \(notice\.tone !== 'error'\) setNamespaceTick\(\(n\) => n \+ 1\)/)
  // 迁移 onApplied 的递增点随 v1→v2 自动迁移移除（原 async () => { await loadStatus(); pageTop.reload(); setNamespaceTick(...) }）
  assert.doesNotMatch(CTRL, /useSyncMigration\(/)
  assert.doesNotMatch(CTRL, /toast\.error\(t\('toast\.pushFailed'\)\)[\s\S]{0,80}setNamespaceTick/)
  assert.match(CTRL, /namespaceTick,/)
})
test('NSW-13 移除 v1→v2 自动迁移：界面无残留引用/无自动迁移请求；保留 namespace 迁移与 baseline reset', () => {
  for (const rel of [
    'src/client/sync/use-sync-migration.ts',
    'src/client/sync/sync-migration-blocked-wiring.test.ts',
    'src/ui/sync-v2/migrate-view.ts',
    'src/ui/sync-v2/migrate-view.test.ts',
  ]) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `${rel} 应已删除`)
  }
  const API = read('src/client/sync/sync-api.ts')
  const ROUTES = read('src/client/common/infra/routes.ts')
  const CTRL = read('src/client/sync/use-sync-panel-controller.ts')
  const PANEL = read('src/client/sync/SyncPanel.tsx')
  const LOCALES = read('src/client/sync/sync-locales.ts')
  // 移除：路由常量/端点、API 类型与方法、controller hook/返回、面板横幅、locale 键
  assert.doesNotMatch(ROUTES, /sync\/v2\/migration/)
  assert.doesNotMatch(ROUTES, /\bmigration:\s*`/)
  assert.doesNotMatch(API, /SyncV2Migration|getSyncV2Migration|runSyncV2Migration|resetSyncV2Migration|SYNC_V2_API\.migration/)
  assert.doesNotMatch(CTRL, /useSyncMigration|use-sync-migration|migrationBlocked|resetMigrationBlocked/)
  assert.doesNotMatch(CTRL, /getSyncV2Migration|runSyncV2Migration|resetSyncV2Migration/)
  assert.doesNotMatch(PANEL, /migrationBlocked|resetMigrationBlocked|sync-notice="migration"|migration\.blocked|migration\.reset/)
  assert.doesNotMatch(LOCALES, /'migration\.(blocked|reset)/)
  // 保留：namespace 迁移 / baseline reset（迁移旧位置，不是 v1→v2 自动迁移）与 T2/T3 修复
  assert.match(ROUTES, /namespace:\s*`\$\{API_BASE\}\/sync\/v2\/namespace`/)
  assert.match(API, /async previewSyncV2NamespaceMigration\(channel\?: SyncNamespaceChannel\)/)
  assert.match(API, /async applySyncV2NamespaceMigration\(planId: string, channel\?: SyncNamespaceChannel\)/)
  assert.match(API, /async previewSyncV2BaselineReset\(channel\?: SyncNamespaceChannel\)/)
  assert.match(API, /async applySyncV2BaselineReset\(planId: string, channel\?: SyncNamespaceChannel\)/)
  assert.match(API, /action: 'migrate-preview'/)
  assert.match(API, /action: 'migrate-apply'/)
  assert.match(API, /action: 'baseline-reset-preview'/)
  assert.match(API, /action: 'baseline-reset-apply'/)
  assert.match(LOCALES, /'syncV2\.namespace\.migrate'/)
  assert.match(LOCALES, /'syncV2\.namespace\.resetBaseline'/)
  // T2/T3 未回退：fresh clean 抑制 + namespaceTick 成功路径仍在
  assert.match(read('src/ui/sync-overview.ts'), /isFreshCleanOverview/)
  assert.match(CTRL, /if \(v2Notice\.tone !== 'error'\) setNamespaceTick/)
  assert.match(CTRL, /if \(notice\.tone !== 'error'\) setNamespaceTick/)
  assert.match(CTRL, /if \(report\.ok\) \{[\s\S]*?setNamespaceTick\(\(n\) => n \+ 1\)/)
  assert.match(PANEL, /refreshNonce=\{namespaceTick\}/)
})
