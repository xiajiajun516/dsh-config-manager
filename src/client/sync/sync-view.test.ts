/**
 * m-sync-ui：远程同步区块渲染模型单测（纯函数，node 可测，无需 DOM）。
 * 覆盖验收：报告渲染（push/pull）、按钮状态、私有仓库提示、状态行。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import type { PullChange, SyncPullReport, SyncPushReport } from '../../sync/sync-engine.ts'
import type { SectionId } from '../../schema/types.ts'
import type { AutosyncStatusResponse, GithubPollResponse, SyncSectionInfo, SyncStatusResponse } from './sync-api.ts'
import {
  autosyncEffectiveOptions, autosyncIntervalMs, channelAutosyncBadgeView, computeAutosyncCountdown, computeGithubLoginView, computeSyncButtons,
  computeSyncStatus, DEFAULT_SYNC_SESSIONS_LIMIT, defaultChannelSyncState, effectiveAutosyncCycleMs, encryptAutosyncNoticeKey, formatDateTime,
  formatIntervalDuration, formatLastSync, autosyncFailureMessage, autosyncSkipDetail,
  githubPollMessage, initialSyncSections, isManualOnlySyncSection, kindLabel, manualSyncOnlySectionIds, normalizeSessionsLimit, privateRepoHint,
  pullReportView, pushReportView, GIT_HOST_PRESETS, gitHostPresetById, gitHostPresetIdForUrl, isGitHubRepoUrl, presetById, presetIdForUrl, readStoredChannel, recommendedSyncSections, supportsRepoPickerPreset,
  severityLabel, summarizePullChanges, syncSectionGroups, syncSectionOptions, WEBDAV_PRESETS, writeStoredChannel,
  autoApplyEffectiveIds, autoApplyHiddenPicked, autoApplyOptionState, autoApplyScopeSummary, autoApplySelectableIds, autoApplyVisibleOptions,
  unlandedReasonText, isAutosyncUnavailable, failureDetailSuffix,
} from './sync-view.ts'
import {
  DEFAULT_AUTOSYNC_AUTO_APPLY_TIER,
  DEFAULT_AUTOSYNC_CONFLICT_POLICY,
  DEFAULT_AUTOSYNC_REALTIME,
  DEFAULT_AUTOSYNC_REMOTE_CHECK_MS,
} from '../../sync/autosync-config.ts'
import type { SyncTextFn } from './sync-view.ts'
import { en as syncEn, zh as syncZh } from './sync-locales.ts'
import { zhUiT } from '../../ui/i18n.ts'

/* ---------------------------------------------------------------- sessions 可选分区 */

test('sync-view: normalizeSessionsLimit / defaultChannelSyncState —— 历史会话默认只带最新 5 个', () => {
  assert.equal(DEFAULT_SYNC_SESSIONS_LIMIT, 5);
  assert.equal(normalizeSessionsLimit(undefined), 5);
  assert.equal(normalizeSessionsLimit(-1), 5);
  assert.equal(normalizeSessionsLimit(0), 0, '0 = 勾选但不带会话');
  assert.equal(normalizeSessionsLimit(999999), 10000);
  const fresh = defaultChannelSyncState();
  assert.equal(fresh.sessionsLimit, DEFAULT_SYNC_SESSIONS_LIMIT);
  assert.equal(fresh.encryptPasswordSaved, false, '「密码已保存」只由宿主状态回填');
  assert.equal(fresh.decryptPasswordSaved, false);
});

test('sync-view: initialSyncSections —— 首次打开预勾选推荐分区；用户主动清空则保持为空', () => {
  const catalog: SyncSectionInfo[] = [
    { id: 'settings', displayName: 'Settings', portability: 'portable', defaultIncluded: true },
    { id: 'providers', displayName: 'Providers', portability: 'portable', defaultIncluded: true },
    { id: 'sessions', displayName: 'Sessions', portability: 'deviceSpecific', defaultIncluded: false },
  ]
  assert.deepEqual(initialSyncSections(undefined, catalog), ['settings', 'providers'], '无持久化 → 预勾选推荐（仅 portable + 默认包含）')
  assert.deepEqual(initialSyncSections({ mode: 'default', sections: [] }, catalog), ['settings', 'providers'], '旧 default 模式 → 预勾选推荐（升级不缩水）')
  assert.deepEqual(
    initialSyncSections({ mode: 'advanced', sections: ['settings', 'sessions'] }, catalog),
    ['settings', 'sessions'],
    '用户勾选（含可选分区 sessions）原样保留',
  )
  assert.deepEqual(initialSyncSections({ mode: 'advanced', sections: [] }, catalog), [], '用户主动清空 → 保持为空，绝不悄悄填回推荐分区')
  assert.deepEqual(initialSyncSections({ mode: 'default', sections: [] }, []), [], '目录未加载 → 空数组（不编造分区）')
})

/* ---------------------------------------------------------------- 私有仓库提示 */

test('sync-view: 私有仓库强制提示文案存在且强调私有', () => {
  const hint = privateRepoHint(zhUiT)
  assert.match(hint, /私有/)
  assert.match(hint, /public/)
  assert.match(hint, /token/)
})

/* ---------------------------------------------------------------- 同步分区模式（默认/高级） */

const SYNC_CATALOG: SyncSectionInfo[] = [
  { id: 'settings', displayName: 'Settings', portability: 'portable', defaultIncluded: true },
  { id: 'providers', displayName: 'Providers & Models', portability: 'portable', defaultIncluded: true },
  { id: 'plugins', displayName: 'Plugins', portability: 'portable', defaultIncluded: true },
  { id: 'skills', displayName: 'Skills', portability: 'portable', defaultIncluded: true },
];

test('sync-view: syncSectionOptions 把 host 目录投影为勾选项（保 id 顺序 + 导出目录分组/描述补充）', () => {
  const opts = syncSectionOptions(SYNC_CATALOG, zhUiT)
  assert.deepEqual(opts.map((o) => o.id), ['settings', 'providers', 'plugins', 'skills'])
  assert.equal(opts[0]?.label, 'Settings')
  assert.equal(opts[0]?.defaultIncluded, true)
  // 分组/描述来自导出目录（单一事实源）：settings → general 组带描述；providers → ai 组
  assert.equal(opts[0]?.group, 'general')
  assert.match(opts[0]?.description ?? '', /DSH 全局设置/)
  assert.equal(opts[1]?.group, 'ai')
  assert.match(opts[1]?.description ?? '', /Provider/)
  assert.equal(opts[2]?.group, 'extensions')
  assert.equal(opts[3]?.group, 'customization')
});

test('sync-view: syncSectionOptions 未知分区 id → 兜底（description 空、group=general）', () => {
  const opts = syncSectionOptions([
    { id: 'nope' as SectionId, displayName: 'Nope', portability: 'portable', defaultIncluded: true },
  ], zhUiT)
  assert.equal(opts[0]?.label, 'Nope')
  assert.equal(opts[0]?.description, '')
  assert.equal(opts[0]?.group, 'general')
});

test('sync-view: syncSectionGroups 按导出分组投影（与「导出备份·自定义模式」同构，空组省略）', () => {
  const groups = syncSectionGroups(syncSectionOptions(SYNC_CATALOG, zhUiT), zhUiT)
  // settings(general) + providers(ai) + plugins(extensions) + skills(customization)
  assert.deepEqual(groups.map((g) => g.group), ['general', 'ai', 'extensions', 'customization'])
  assert.equal(groups[0]?.label, 'General')
  assert.deepEqual(groups[0]?.items.map((i) => i.id), ['settings'])
  assert.deepEqual(groups[2]?.items.map((i) => i.id), ['plugins'])
});

test('sync-view: recommendedSyncSections 只取可移植且默认包含的分区（默认/快速导出模式）', () => {
  const rec = recommendedSyncSections(SYNC_CATALOG)
  assert.deepEqual(rec, ['settings', 'providers', 'plugins', 'skills'])
});

test('sync-view: recommendedSyncSections 排除非 portable / 非默认包含分区', () => {
  const catalog: SyncSectionInfo[] = [
    { id: 'settings', displayName: 'Settings', portability: 'portable', defaultIncluded: true },
    { id: 'credentialsStatus', displayName: 'Credentials', portability: 'deviceSpecific', defaultIncluded: true },
    { id: 'mcp', displayName: 'MCP', portability: 'platformSpecific', defaultIncluded: true },
    { id: 'pluginFiles', displayName: 'Plugin Files', portability: 'deviceSpecific', defaultIncluded: false },
  ];
  assert.deepEqual(recommendedSyncSections(catalog), ['settings'])
});

test('sync-view: 空/缺省目录 → 推荐分区为空数组（UI 显示「至少选一个」场景）', () => {
  assert.deepEqual(recommendedSyncSections([]), [])
  assert.deepEqual(syncSectionOptions([], zhUiT), [])
});

/* ---------------------------------------------------------------- 按钮状态 */

test('sync-view: 空闲 + 活动通道地址未就绪 → 两个按钮都禁用', () => {
  const b = computeSyncButtons(null, false, zhUiT)
  assert.equal(b.canPush, false)
  assert.equal(b.canPull, false)
  assert.equal(b.pushLabel, '推送到远端')
  assert.equal(b.pullLabel, '拉取差异预览')
})

test('sync-view: 空闲 + 活动通道地址就绪 → 两个按钮可用', () => {
  const b = computeSyncButtons(null, true, zhUiT)
  assert.equal(b.canPush, true)
  assert.equal(b.canPull, true)
})

test('sync-view: push 进行中 → 按钮禁用且文案切换为正在推送（防并发）', () => {
  const b = computeSyncButtons('push', true, zhUiT)
  assert.equal(b.canPush, false)
  assert.equal(b.canPull, false)
  assert.equal(b.pushLabel, '正在推送…')
  assert.equal(b.pullLabel, '拉取差异预览')
})

test('sync-view: pull 进行中 → 两个按钮都禁用，pull 文案切换', () => {
  const b = computeSyncButtons('pull', true, zhUiT)
  assert.equal(b.canPush, false)
  assert.equal(b.canPull, false)
  assert.equal(b.pullLabel, '正在拉取…')
})

// 「远端是否就绪」的判定已迁到 src/ui/sync-settings-view.ts 的 channelRemoteReady(form)（四通道统一），
// 用例随之移到 src/ui/sync-settings-view.test.ts —— 这里不再保留第二份实现与第二份用例。

/* ---------------------------------------------------------------- 变更摘要 */

function change(overrides: Partial<PullChange>): PullChange {
  return { id: 'x', adapter: 'settings', kind: 'Update', description: 'd', severity: 'info', ...overrides }
}

test('sync-view: summarizePullChanges 按 severity 计数', () => {
  const summary = summarizePullChanges([
    change({ severity: 'info' }),
    change({ severity: 'info' }),
    change({ severity: 'warning' }),
    change({ severity: 'error' }),
  ])
  assert.equal(summary.total, 4)
  assert.equal(summary.info, 2)
  assert.equal(summary.warning, 1)
  assert.equal(summary.error, 1)
  assert.equal(summary.needsReview, false)
})

test('sync-view: summarizePullChanges 对冲突/密钥/依赖项标记 needsReview（安装插件不算）', () => {
  // 插件安装随同步自动采用（product requirement），不标记 needsReview
  const summary = summarizePullChanges([
    change({ kind: 'Conflict' }),
    change({ kind: 'Install' }),
    change({ kind: 'Install' }),
  ])
  assert.equal(summary.needsReview, true)
  // 仅 Install 项 → 不作为需人工决策项
  const onlyInstall = summarizePullChanges([change({ kind: 'Install' })])
  assert.equal(onlyInstall.needsReview, false)
})

test('sync-view: summarizePullChanges 空数组 → total 0 且不需决策', () => {
  const summary = summarizePullChanges([])
  assert.equal(summary.total, 0)
  assert.equal(summary.needsReview, false)
})

test('sync-view: kindLabel / severityLabel 覆盖关键类型', () => {
  assert.equal(kindLabel('Conflict', zhUiT), '冲突')
  assert.equal(kindLabel('Install', zhUiT), '安装')
  assert.equal(kindLabel('MissingSecret', zhUiT), '凭据迁移')
  assert.equal(severityLabel('error', zhUiT), '错误')
  assert.equal(severityLabel('warning', zhUiT), '警告')
  assert.equal(severityLabel('info', zhUiT), '信息')
})

/* ---------------------------------------------------------------- push 报告渲染 */

test('sync-view: push 成功报告 → ok 头部含快照 id + 分区透传', () => {
  const report: SyncPushReport = { ok: true, snapshotId: 'sync-1', sections: ['settings', 'plugins'], warnings: [] }
  const view = pushReportView(report, zhUiT)
  assert.notEqual(view, null)
  assert.equal(view?.kind, 'ok')
  assert.match(view?.headline ?? '', /sync-1/)
  assert.deepEqual(view?.sections, ['settings', 'plugins'])
})

test('sync-view: push 报告带预览条数 → counts 透传（D-12 名称 · 条数）', () => {
  const report: SyncPushReport = { ok: true, snapshotId: 'sync-2', sections: ['settings', 'plugins'], warnings: [] }
  const view = pushReportView(report, zhUiT, { settings: 12, plugins: 3 })
  assert.deepEqual(view?.counts, { settings: 12, plugins: 3 })
  // 没有预览（缺省第三参）→ 空对象，渲染侧只显分区名
  assert.deepEqual(pushReportView(report, zhUiT)?.counts, {})
})

test('sync-view: push 失败报告 → error 显示引擎 message', () => {
  const report: SyncPushReport = { ok: false, snapshotId: '', sections: [], warnings: [], message: '全部导出失败' }
  const view = pushReportView(report, zhUiT)
  assert.equal(view?.kind, 'error')
  assert.equal(view?.headline, '全部导出失败')
})

test('sync-view: issue #140 内容未变 → skipped 头部说「已跳过」并给出沿用的远端快照', () => {
  const report: SyncPushReport = {
    ok: true, snapshotId: 'sync-1', sections: ['settings'], warnings: [],
    skipped: 'unchanged', adoptedSnapshotId: 'sync-1',
  }
  const view = pushReportView(report, zhUiT)
  assert.equal(view?.kind, 'skipped', '不是 ok（本轮什么都没写），也不是 error')
  assert.match(view?.headline ?? '', /已跳过/)
  assert.match(view?.headline ?? '', /sync-1/, '要说清沿用的是哪一份远端快照')
  assert.deepEqual(view?.sections, ['settings'], '分区列表照常透传（用户要知道范围）')
})

test('sync-view: null 报告 → null（不渲染卡片）', () => {
  assert.equal(pushReportView(null, zhUiT), null)
  assert.equal(pullReportView(null, zhUiT), null)
})

/* ---------------------------------------------------------------- pull 报告渲染 */

test('sync-view: pull 无变更 → empty 渲染（无差异列表）', () => {
  const report: SyncPullReport = { ok: true, snapshotId: 'sync-1', changes: [], needsReview: false }
  const view = pullReportView(report, zhUiT)
  assert.equal(view?.kind, 'empty')
  assert.equal(view?.summary, null)
})

test('sync-view: pull 差异报告 → ok + 摘要计数 + needsReview + 只读预览提示', () => {
  const report: SyncPullReport = {
    ok: true,
    snapshotId: 'sync-9',
    changes: [
      change({ id: 'settings:a', kind: 'Update', description: '更新设置 a', severity: 'info' }),
      change({ id: 'plugin:x', kind: 'Conflict', adapter: 'plugins', description: '插件 x 冲突', severity: 'warning' }),
    ],
    needsReview: true,
  }
  const view = pullReportView(report, zhUiT)
  assert.equal(view?.kind, 'ok')
  assert.match(view?.headline ?? '', /sync-9/)
  assert.equal(view?.summary?.total, 2)
  assert.equal(view?.summary?.needsReview, true)
  assert.equal(view?.summary?.items[0]?.description, '更新设置 a')
  assert.equal(view?.summary?.items[1]?.kind, 'Conflict')
  assert.notEqual(view?.previewHint, '')
  assert.match(view?.previewHint, /不会执行导入/)
})

test('sync-view: pull 失败 → error 渲染', () => {
  const report: SyncPullReport = { ok: false, snapshotId: '', changes: [], needsReview: false, message: '认证失败' }
  const view = pullReportView(report, zhUiT)
  assert.equal(view?.kind, 'error')
  assert.equal(view?.headline, '认证失败')
})

/* ---------------------------------------------------------------- 状态行 */

test('sync-view: 加载中 → loading 状态', () => {
  const s = computeSyncStatus(null, true, null, zhUiT)
  assert.equal(s.kind, 'loading')
})

test('sync-view: 加载失败 → error 状态带消息', () => {
  const s = computeSyncStatus(null, false, '网络错误', zhUiT)
  assert.equal(s.kind, 'error')
  assert.equal(s.text, '网络错误')
})

test('sync-view: 未配置仓库 → unconfigured 提示', () => {
  const s = computeSyncStatus(null, false, null, zhUiT)
  assert.equal(s.kind, 'unconfigured')
  assert.match(s.text, /尚未配置/)
})

test('sync-view: 已配置但缺凭据 → ready 文案提示未配置凭据', () => {
  const info: SyncStatusResponse = {
    ok: true, configured: true, repoUrl: 'https://github.com/u/r.git',
    credentialConfigured: false, credentialWritable: true, lastSyncAt: undefined, sectionCount: 0,
  }
  const s = computeSyncStatus(info, false, null, zhUiT)
  assert.equal(s.kind, 'ready')
  assert.match(s.text, /未配置凭据/)
})

test('sync-view: 已配置 + 凭据就绪 + 上次同步 → ready 文案含日期与通道', () => {
  const info: SyncStatusResponse = {
    ok: true, configured: true, repoUrl: 'https://github.com/u/r.git',
    credentialConfigured: true, credentialWritable: true,
    lastSyncAt: '2026-08-16T10:30:00.000Z', sectionCount: 3,
    transport: { type: 'git', ref: 'main' },
  }
  const s = computeSyncStatus(info, false, null, zhUiT)
  assert.equal(s.kind, 'ready')
  assert.match(s.text, /凭据已配置/)
  assert.match(s.text, /上次同步/)
  assert.match(s.text, /git\/main/)
})

test('sync-view: webdav 通道 → ready 文案回显通道类型（webdav + 服务器地址 ref）', () => {
  const info: SyncStatusResponse = {
    ok: true, configured: true, repoUrl: undefined,
    credentialConfigured: false, credentialWritable: true,
    webdav: { url: 'https://dav.example.com/dav/config', usernameConfigured: true, passwordConfigured: true },
    lastSyncAt: '2026-08-16T10:30:00.000Z', sectionCount: 2,
    transport: { type: 'webdav', ref: 'https://dav.example.com/dav/config' },
  }
  const s = computeSyncStatus(info, false, null, zhUiT)
  assert.equal(s.kind, 'ready')
  assert.match(s.text, /凭据已配置/)
  assert.match(s.text, /webdav/)
  assert.match(s.text, /https:\/\/dav\.example\.com\/dav\/config/)
})

/* ---------------------------------------------------------------- 时间格式化 */

test('sync-view: formatLastSync 空值 → 从未同步', () => {
  assert.equal(formatLastSync(undefined, zhUiT), '从未同步')
  assert.equal(formatLastSync('', zhUiT), '从未同步')
})

test('sync-view: formatLastSync / formatDateTime 合法 ISO → 本地可读格式', () => {
  const text = formatLastSync('2026-08-16T10:30:00.000Z', zhUiT)
  assert.match(text, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  assert.equal(formatDateTime('not-a-date'), 'not-a-date')
})

/* ------------------------------------------------ GitHub 登录视图模型 */

test('sync-view: github 登录 idle → 可开始、不展示代码区块、无错误', () => {
  const v = computeGithubLoginView('idle', '', '', null, zhUiT)
  assert.equal(v.phase, 'idle')
  assert.equal(v.canStart, true)
  assert.equal(v.canCancel, false)
  assert.equal(v.showCode, false)
  assert.match(v.startLabel, /GitHub/)
})

test('sync-view: github 登录 starting → 不可重复发起、显示进行中文案', () => {
  const v = computeGithubLoginView('starting', '', '', null, zhUiT)
  assert.equal(v.canStart, false)
  assert.equal(v.canCancel, true)
  assert.match(v.statusText, /发起/)
})

test('sync-view: github 登录 waiting → 展示设备码与授权链接、可取消', () => {
  const v = computeGithubLoginView('waiting', 'ABCD-EFGH', 'https://github.com/login/device', null, zhUiT)
  assert.equal(v.showCode, true)
  assert.equal(v.canCancel, true)
  assert.equal(v.userCode, 'ABCD-EFGH')
  assert.equal(v.verificationUri, 'https://github.com/login/device')
  assert.match(v.statusText, /ABCD-EFGH/)
})

test('sync-view: github 登录 polling → 仍展示代码区块且可取消', () => {
  const v = computeGithubLoginView('polling', 'ABCD-EFGH', 'https://github.com/login/device', null, zhUiT)
  assert.equal(v.showCode, true)
  assert.equal(v.canCancel, true)
  assert.equal(v.canStart, false)
  assert.match(v.statusText, /确认 GitHub 授权状态/)
})

test('sync-view: github 登录 success → 成功文案、代码区块隐藏', () => {
  const v = computeGithubLoginView('success', 'ABCD-EFGH', 'https://github.com/login/device', null, zhUiT)
  assert.equal(v.showCode, false)
  assert.equal(v.canStart, false)
  assert.match(v.statusText, /已安全写入/)
})

test('sync-view: github 登录 error → 展示错误 + 重新登录入口', () => {
  const v = computeGithubLoginView('error', '', '', '授权被拒绝', zhUiT)
  assert.equal(v.canStart, true)
  assert.equal(v.canCancel, false)
  assert.equal(v.error, '授权被拒绝')
  assert.match(v.statusText, /授权被拒绝/)
  assert.match(v.startLabel, /重新登录/)
})

test('sync-view: githubPollMessage 映射轮询终止态（denied/expired/error/success）', () => {
  const denied: GithubPollResponse = { status: 'denied' }
  assert.match(githubPollMessage(denied, zhUiT), /拒绝/)
  const expired: GithubPollResponse = { status: 'expired' }
  assert.match(githubPollMessage(expired, zhUiT), /过期/)
  const error: GithubPollResponse = { status: 'error', errorCode: 'incorrect_device_code', message: '设备码不匹配' }
  assert.match(githubPollMessage(error, zhUiT), /设备码不匹配/)
  const success: GithubPollResponse = { status: 'success', credentialConfigured: true }
  assert.match(githubPollMessage(success, zhUiT), /已安全写入/)
  const pending: GithubPollResponse = { status: 'pending', pollDelayMs: 5000 }
  assert.equal(githubPollMessage(pending, zhUiT), '', 'pending 不是终止态，不应产生消息')
})

/* ---------------------------------------------------------------- 自动同步倒计时 */

test('sync-view: autosyncIntervalMs 各档位换算正确', () => {
  assert.equal(autosyncIntervalMs('5m'), 5 * 60 * 1000)
  assert.equal(autosyncIntervalMs('15m'), 15 * 60 * 1000)
  assert.equal(autosyncIntervalMs('30m'), 30 * 60 * 1000)
  assert.equal(autosyncIntervalMs('60m'), 60 * 60 * 1000)
  assert.equal(autosyncIntervalMs('6h'), 6 * 60 * 60 * 1000)
  assert.equal(autosyncIntervalMs('12h'), 12 * 60 * 60 * 1000)
  assert.equal(autosyncIntervalMs('24h'), 24 * 60 * 60 * 1000)
})

test('sync-view: computeAutosyncCountdown 已到期 → 0；未到 → interval - elapsed；从未运行 → -1', () => {
  assert.equal(computeAutosyncCountdown(0, 5 * 60 * 1000), 5 * 60 * 1000)
  assert.equal(computeAutosyncCountdown(60 * 1000, 5 * 60 * 1000), 4 * 60 * 1000)
  assert.equal(computeAutosyncCountdown(5 * 60 * 1000, 5 * 60 * 1000), 0)
  assert.equal(computeAutosyncCountdown(6 * 60 * 1000, 5 * 60 * 1000), 0)
  assert.equal(computeAutosyncCountdown(-1, 5 * 60 * 1000), -1)
})

test('sync-view: formatIntervalDuration 输出真实剩余时长（不再把 <1 小时一律显示成 30 分钟）', () => {
  // 回归：旧实现 `if (minutes < 60) return '30 分钟'` 导致 5m 间隔永远显示「约 30 分钟后」
  assert.equal(formatIntervalDuration(4 * 60 * 1000, zhUiT), '4 分钟')
  assert.equal(formatIntervalDuration(5 * 60 * 1000, zhUiT), '5 分钟')
  assert.equal(formatIntervalDuration(30 * 60 * 1000, zhUiT), '30 分钟')
  // 整 60 分钟进位为 1 小时
  assert.equal(formatIntervalDuration(60 * 60 * 1000, zhUiT), '1 小时')
  // 向上取整：90 分钟 → 2 小时；6 小时整 → 6 小时
  assert.equal(formatIntervalDuration(90 * 60 * 1000, zhUiT), '2 小时')
  assert.equal(formatIntervalDuration(6 * 60 * 60 * 1000, zhUiT), '6 小时')
  // 跨天：24 小时 → 1 天；48 小时 → 2 天
  assert.equal(formatIntervalDuration(24 * 60 * 60 * 1000, zhUiT), '1 天')
  assert.equal(formatIntervalDuration(48 * 60 * 60 * 1000, zhUiT), '2 天')
  // 已到期/异常值兜底为 1 分钟，不出现 0 分钟
  assert.equal(formatIntervalDuration(0, zhUiT), '1 分钟')
})

/* ---------------------------------------------------------------- Git 托管方预设（issue #261） */

test('sync-view: GIT_HOST_PRESETS 含自定义、GitHub 与固定用户名托管方，首项为自定义', () => {
  assert.equal(GIT_HOST_PRESETS[0]?.id, 'custom')
  const ids = GIT_HOST_PRESETS.map((p) => p.id)
  assert.deepEqual(ids, ['custom', 'github', 'gitcode', 'gitee', 'gitlab', 'bitbucket', 'cnb'])
  assert.equal(gitHostPresetById('gitcode').tokenHintKey, 'git.tokenHint.gitcode')
  assert.equal(gitHostPresetById('gitee').tokenHintKey, 'git.tokenHint.gitee')
  assert.equal(gitHostPresetById('gitlab').tokenHintKey, 'git.tokenHint.gitlab')
  assert.equal(gitHostPresetById('bitbucket').tokenHintKey, 'git.tokenHint.bitbucket')
  assert.equal(gitHostPresetById('cnb').tokenHintKey, 'git.tokenHint.cnb')
  assert.equal(gitHostPresetById('unknown-host').id, 'custom')
})

test('sync-view: gitHostPresetIdForUrl / isGitHubRepoUrl 正确区分全部托管方', () => {
  assert.equal(gitHostPresetIdForUrl(''), 'custom')
  assert.equal(isGitHubRepoUrl(''), true, '空地址保留 GitHub 登录入口方便选仓')

  assert.equal(gitHostPresetIdForUrl('https://github.com/user/repo.git'), 'github')
  assert.equal(isGitHubRepoUrl('https://github.com/user/repo.git'), true)

  const nonGitHubCases: ReadonlyArray<[string, string]> = [
    ['https://gitcode.com/user/repo.git', 'gitcode'],
    ['https://gitee.com/user/repo.git', 'gitee'],
    ['https://gitlab.com/user/repo.git', 'gitlab'],
    ['https://bitbucket.org/ws/repo.git', 'bitbucket'],
    ['https://cnb.cool/user/repo.git', 'cnb'],
    ['https://codeberg.org/user/repo.git', 'custom'],
    ['https://codeup.aliyun.com/org/repo.git', 'custom'],
    ['https://git.example.com/u/r.git', 'custom'],
  ]
  for (const [url, expectedId] of nonGitHubCases) {
    assert.equal(gitHostPresetIdForUrl(url), expectedId, `${url} 应识别为 ${expectedId}`)
    assert.equal(isGitHubRepoUrl(url), false, `${url} 绝不得误判为 GitHub`)
  }
  assert.equal(supportsRepoPickerPreset('github'), true)
  assert.equal(supportsRepoPickerPreset('gitcode'), true)
  assert.equal(supportsRepoPickerPreset('gitee'), true)
  assert.equal(supportsRepoPickerPreset('gitlab'), true)
  assert.equal(supportsRepoPickerPreset('bitbucket'), false)
  assert.equal(supportsRepoPickerPreset('cnb'), false)
  assert.equal(supportsRepoPickerPreset('custom'), false)
})

/* ---------------------------------------------------------------- WebDAV 预设 */

test('sync-view: WEBDAV_PRESETS 含自定义与 6 个常见服务器,首项为自定义', () => {
  assert.equal(WEBDAV_PRESETS[0]?.id, 'custom')
  assert.ok(WEBDAV_PRESETS.length >= 6)
  const ids = WEBDAV_PRESETS.map((p) => p.id)
  assert.ok(ids.includes('jianguoyun'))
  assert.ok(ids.includes('nextcloud'))
  assert.ok(ids.includes('box'))
})

test('sync-view: presetById 已知 id → 对应预设；未知 → 自定义兜底', () => {
  assert.equal(presetById('jianguoyun').url, 'https://dav.jianguoyun.com/dav/')
  assert.equal(presetById('nextcloud').url, 'https://<server>/remote.php/dav/files/<user>/')
  assert.equal(presetById('unknown-xyz').id, 'custom', '未知 id 回退自定义')
})

test('sync-view: presetIdForUrl 空/自定义 → custom；匹配常见前缀 → 对应预设', () => {
  assert.equal(presetIdForUrl(''), 'custom')
  assert.equal(presetIdForUrl('https://anything.example/x'), 'custom')
  assert.equal(presetIdForUrl('https://dav.jianguoyun.com/dav/'), 'jianguoyun')
  assert.equal(presetIdForUrl('https://dav.box.com/dav/my-config/'), 'box')
})

/* ---------------------------------------------------------------- 通道选择持久化 */

/** 内存 mock storage（node 无 localStorage） */
function makeStorage(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const map = new Map<string, string>()
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v) },
  }
}

test('sync-view: readStoredChannel 无值/非法 → null；git/webdav → 对应通道', () => {
  const s = makeStorage()
  assert.equal(readStoredChannel(s), null, '无记录 → null')
  s.setItem('dsh.configManager.syncChannel', 'webdav')
  assert.equal(readStoredChannel(s), 'webdav')
  s.setItem('dsh.configManager.syncChannel', 'git')
  assert.equal(readStoredChannel(s), 'git')
  s.setItem('dsh.configManager.syncChannel', 'garbage')
  assert.equal(readStoredChannel(s), null, '非法值 → null')
})

test('sync-view: writeStoredChannel 写回 localStorage,可被 readStoredChannel 读回', () => {
  const s = makeStorage()
  writeStoredChannel('webdav', s)
  assert.equal(readStoredChannel(s), 'webdav')
  writeStoredChannel('git', s)
  assert.equal(readStoredChannel(s), 'git')
})

test('sync-view: defaultChannelSyncState 每通道独立缺省值', () => {
  const git = defaultChannelSyncState()
  // 模式概念已从 UI 移除：勾选集合就是同步范围，落盘恒为 advanced
  assert.equal(git.syncMode, 'advanced')
  assert.deepEqual(git.syncSections, [])
  assert.equal(git.encrypt, false)
  assert.equal(git.includeSecrets, false)
  assert.equal(git.encryptPassword, '')
  assert.equal(git.decryptPassword, '')
  assert.equal(git.selectedSnapshotId, '')
  assert.deepEqual(git.snapshots, [])
  assert.equal(git.autosync, null)
  assert.equal(git.autosyncEnabled, false)
  assert.equal(git.autosyncInterval, '30m')
  // 两通道缺省互不影响（同一默认工厂，调用即得独立实例）
  const webdav = defaultChannelSyncState()
  webdav.syncSections = ['settings']
  assert.equal(git.syncMode, 'advanced', '修改一个通道缺省不影响另一个')
  assert.deepEqual(git.syncSections, [], '另一个通道的勾选不受影响')
})

/* ---------------------------------------------------------------- issue #79 */

/** 同步字典取词器（支持 {n} 插值；缺键回退键本身，与运行时同口径）。 */
function mkSyncText(dict: Record<string, string>): SyncTextFn {
  return ((key: string, params?: Record<string, unknown>): string => {
    const raw = dict[key] ?? key
    return params === undefined
      ? raw
      : raw.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m))
  }) as unknown as SyncTextFn
}

const syncZhText = mkSyncText(syncZh)
const syncEnText = mkSyncText(syncEn)

function autosyncStatus(overrides: Partial<AutosyncStatusResponse> = {}): AutosyncStatusResponse {
  return { enabled: true, interval: '30m', consecutiveFailures: 0, elapsedMs: 0, ...overrides }
}

test('issue #79：autosyncSkipDetail —— 冲突带「另有 N 个分区待确认」，其余码只给原因', () => {
  assert.equal(
    autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: 'conflict', lastRunSkipCount: 3 }), syncZhText),
    '冲突（远端另有 3 个分区待确认，可在同步页手动处理）',
  )
  assert.equal(autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: 'conflict' }), syncZhText), '冲突', '无计数时只给原因，不编数字')
  assert.equal(
    autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: 'upToDate' }), syncZhText),
    syncZh['history.autosyncReasonUpToDate'],
  )
  assert.equal(
    autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: 'unconfigured' }), syncZhText),
    syncZh['history.autosyncReasonNotConfigured'],
    '宿主两处命名同义 → 同一文案',
  )
})

test('issue #79：autosyncSkipDetail —— 未跳过时无明细；未知码给兜底而**不渲染裸码**', () => {
  assert.equal(autosyncSkipDetail(autosyncStatus(), syncZhText), null)
  assert.equal(autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: '' }), syncZhText), null)
  const unknown = autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: 'brand-new-code' }), syncZhText)
  assert.equal(unknown, syncZh['history.autosyncReasonUnknown'])
  assert.ok(!String(unknown).includes('brand-new-code'), '绝不把裸码当文案渲染')
})

test('issue #79：autosyncSkipDetail —— en 界面下不得出现中文（文案只许来自字典）', () => {
  const en = autosyncSkipDetail(autosyncStatus({ lastRunSkipReason: 'conflict', lastRunSkipCount: 2 }), syncEnText)
  assert.doesNotMatch(String(en), /[\u4e00-\u9fff]/, 'en 界面不得出现中文：' + String(en))
  assert.match(String(en), /2/)
})

/* ------------------------------------------------- issue #105：卡片不得渲染上一轮的旧错误 */

test('sync-view: autosyncFailureMessage —— 只有本轮失败才渲染错误原文（issue #105）', () => {
  assert.equal(
    autosyncFailureMessage({ lastRunStatus: 'failed', lastRunMessage: '认证失败' }),
    '认证失败',
    'failed + 有原文 → 渲染',
  );
  // 关键回归：同步已成功，但宿主/文件里还留着十天前的错误 —— 不得渲染
  assert.equal(autosyncFailureMessage({ lastRunStatus: 'success', lastRunMessage: '十天前: 认证失败' }), null);
  assert.equal(autosyncFailureMessage({ lastRunStatus: 'skipped', lastRunMessage: '十天前: 认证失败' }), null);
  assert.equal(autosyncFailureMessage({ lastRunStatus: 'partial', lastRunMessage: '十天前: 认证失败' }), null);
  // 空串 / 缺字段 / 从未运行 → 都不渲染
  assert.equal(autosyncFailureMessage({ lastRunStatus: 'failed', lastRunMessage: '' }), null);
  assert.equal(autosyncFailureMessage({ lastRunStatus: 'failed' }), null);
  assert.equal(autosyncFailureMessage({}), null);
});

test('E3：客户端 autosyncEffectiveOptions 回落默认值必须与宿主 DEFAULT_AUTOSYNC_* 完全一致', () => {
  const fromNull = autosyncEffectiveOptions(null);
  assert.equal(fromNull.realtime, DEFAULT_AUTOSYNC_REALTIME);
  assert.equal(fromNull.autoApplyTier, DEFAULT_AUTOSYNC_AUTO_APPLY_TIER);
  assert.equal(fromNull.conflictPolicy, DEFAULT_AUTOSYNC_CONFLICT_POLICY);
  assert.equal(fromNull.conflictPolicy, 'ask', '缺失时绝不能回落成 local');

  // 宿主已写明字段时原样透传
  const overridden = autosyncEffectiveOptions({
    realtime: false,
    autoApplyTier: 'low',
    conflictPolicy: 'local',
  });
  assert.deepEqual(overridden, {
    realtime: false,
    autoApplyTier: 'low',
    conflictPolicy: 'local',
    // 2026-11-28：白名单「未设置」必须与「空集」区分开 —— 缺字段原样是 undefined，绝不当 []；
    // 回滚开关缺省 true（= 既有行为，宿主侧同一缺省）。
    autoApplySections: undefined,
    rollbackOnError: true,
  });
});

test('F 项：encryptAutosyncNoticeKey 开启加密返回提示键，未开启返回 null', () => {
  assert.equal(encryptAutosyncNoticeKey(true), 'mode.encryptAutosyncNotice');
  assert.equal(encryptAutosyncNoticeKey(false), null);
  assert.equal(encryptAutosyncNoticeKey(undefined), null);
  assert.ok((syncZh['mode.encryptAutosyncNotice'] ?? '').includes('手动'));
  assert.match(syncEn['mode.encryptAutosyncNotice'] ?? '', /manual/i);
});

test('H 项：effectiveAutosyncCycleMs 在 realtime 下取 interval 与 remoteCheckMs 较小值，关闭时用 interval', () => {
  assert.equal(
    effectiveAutosyncCycleMs({ interval: '30m', realtime: true, remoteCheckMs: undefined }),
    DEFAULT_AUTOSYNC_REMOTE_CHECK_MS,
    '默认 interval=30m + realtime=true 时下次轮询是 5m 而非 30m',
  );
  assert.equal(
    effectiveAutosyncCycleMs({ interval: '5m', realtime: true, remoteCheckMs: 10 * 60 * 1000 }),
    5 * 60 * 1000,
    'interval 更短时取 interval',
  );
  assert.equal(
    effectiveAutosyncCycleMs({ interval: '30m', realtime: false, remoteCheckMs: 60 * 1000 }),
    30 * 60 * 1000,
    'realtime 关闭时忽略 remoteCheckMs',
  );
  assert.equal(
    effectiveAutosyncCycleMs({ interval: '30m', realtime: true, remoteCheckMs: 1000 }),
    15 * 1000,
    '过短的 remoteCheckMs 受下限 15s 夹取',
  );
});

test('H 项：channelAutosyncBadgeView 通道卡直接透出自动同步状态与激活通道 pendingMerge 动作', () => {
  const baseStatus = {
    ok: true,
    configured: true,
    transport: 'git' as unknown as SyncStatusResponse['transport'],
    credentialConfigured: true,
    credentialWritable: true,
    sectionCount: 1,
    pendingMerge: { sections: ['settings', 'mcp'], since: '2026-11-18T10:00:00Z' },
    autosyncByChannel: {
      git: autosyncStatus({ enabled: true, lastRunStatus: 'failed', consecutiveFailures: 2 }),
      webdav: autosyncStatus({ enabled: true, lastRunStatus: 'success' }),
      s3: autosyncStatus({ enabled: false }),
      gist: autosyncStatus({ enabled: false }),
    },
  } as unknown as SyncStatusResponse;

  const gitView = channelAutosyncBadgeView('git', baseStatus);
  assert.deepEqual(gitView.badges, [
    { kind: 'error', key: 'channel.autosyncFailed' },
    { kind: 'warn', key: 'channel.pendingMerge', params: { n: '2' } },
  ]);
  assert.equal(gitView.showMergeAction, true);
  assert.equal(gitView.showAutosyncAction, true);

  const webdavView = channelAutosyncBadgeView('webdav', baseStatus);
  assert.deepEqual(webdavView.badges, [{ kind: 'ok', key: 'channel.autosyncOn' }]);
  assert.equal(webdavView.showMergeAction, false, '非激活通道不得错误挂上激活通道的 pendingMerge');
  assert.equal(webdavView.showAutosyncAction, false);
});

test('K 项：isManualOnlySyncSection / manualSyncOnlySectionIds 从注册表派生仅手动分区（sessions/workspaces）', () => {
  assert.equal(isManualOnlySyncSection('sessions'), true);
  assert.equal(isManualOnlySyncSection('workspaces'), true);
  assert.equal(isManualOnlySyncSection('mcp'), false);
  assert.equal(isManualOnlySyncSection('settings'), false);
  assert.deepEqual(
    manualSyncOnlySectionIds(['settings', 'mcp', 'workspaces', 'sessions']),
    ['workspaces', 'sessions'],
  );
  assert.ok((syncZh['mode.sectionManualOnly'] ?? '').includes('手动'));
  assert.match(syncEn['mode.sectionManualOnly'] ?? '', /manual/i);
  assert.doesNotMatch(syncEn['mode.manualOnlyAutosyncWarn'] ?? '', /[\u4e00-\u9fff]/);
});

/* ---------------------------------------------------------------- 自动应用分区（2026-11-28） */

/**
 * 候选面样例：riskTier / autoSyncEligible 全部由宿主给（客户端只透传）。
 * 三档都写进来，才能测出「过滤规则只在 autoApplyOptionState 里」（红队 F-19）：
 * skills = high 且宿主**不给** autoSyncEligible（不候选），sessions = 显式 false（manual-only）。
 */
const AUTO_APPLY_INFO: SyncSectionInfo[] = [
  { id: 'settings', displayName: 'Settings', portability: 'portable', defaultIncluded: true, riskTier: 'low', autoSyncEligible: true },
  { id: 'providers', displayName: 'Providers', portability: 'portable', defaultIncluded: true, riskTier: 'medium', autoSyncEligible: true },
  { id: 'skills', displayName: 'Skills', portability: 'portable', defaultIncluded: true, riskTier: 'high' },
  { id: 'sessions', displayName: 'Sessions', portability: 'deviceSpecific', defaultIncluded: false, autoSyncEligible: false },
]

test('A6：syncSectionOptions 原样透传 riskTier / autoSyncEligible（缺字段不造值）', () => {
  const opts = syncSectionOptions(AUTO_APPLY_INFO, zhUiT)
  assert.equal(opts[0]?.riskTier, 'low')
  assert.equal(opts[0]?.autoSyncEligible, true)
  assert.equal(opts[1]?.riskTier, 'medium')
  assert.equal(opts[2]?.riskTier, 'high')
  assert.equal('autoSyncEligible' in (opts[2] ?? {}), false, '宿主没给就是 undefined，绝不补 false/true')
  assert.equal(opts[3]?.autoSyncEligible, false)
  // 旧宿主：两个字段都没有 ⇒ 两个键都不出现（读取侧一律 === true 收窄）
  const legacy = syncSectionOptions(SYNC_CATALOG, zhUiT)
  assert.equal('riskTier' in (legacy[0] ?? {}), false)
  assert.equal('autoSyncEligible' in (legacy[0] ?? {}), false)
})

test('A6：autoApplyOptionState 三态 —— 不可候选 hidden / 未勾同步内容 disabled / 两者都满足 selectable', () => {
  const opts = syncSectionOptions(AUTO_APPLY_INFO, zhUiT)
  const [settings, providers, skills, sessions] = opts
  const allSelected: SectionId[] = ['settings', 'providers', 'skills', 'sessions']
  assert.equal(autoApplyOptionState(settings!, allSelected), 'selectable')
  assert.equal(autoApplyOptionState(skills!, allSelected), 'hidden', 'high 风险（宿主不给 autoSyncEligible）⇒ 不候选')
  assert.equal(autoApplyOptionState(sessions!, allSelected), 'hidden', 'manual-only 显式 false ⇒ 不候选')
  assert.equal(autoApplyOptionState(providers!, ['settings', 'skills']), 'disabled', '没在「同步内容」放行 ⇒ 置灰')
  // 旧宿主缺字段 = 不候选（绝不放行）
  assert.equal(autoApplyOptionState({ id: 'settings' }, ['settings']), 'hidden')
  assert.deepEqual(autoApplySelectableIds(opts, ['settings', 'providers']), ['settings', 'providers'])
  assert.deepEqual(autoApplySelectableIds(opts, ['skills']), [], '不候选的分区勾了「同步内容」也不进全选')
  // 选择器渲染的行只由这一处给出（红队 F-19：组件里不得另写一份过滤）
  assert.deepEqual(autoApplyVisibleOptions(opts, ['settings']).map((o) => o.id), ['settings', 'providers'],
    'disabled 仍要渲染（置灰），只有 hidden 消失')
})

test('A6：autoApplyScopeSummary —— 「N / M 个分区」，M 只数「同步内容已放行且可候选」的分区', () => {
  const opts = syncSectionOptions(AUTO_APPLY_INFO, zhUiT)
  const allSelected: SectionId[] = ['settings', 'providers', 'skills', 'sessions']
  // 白名单已存在 = 权威：生效数只数白名单 ∩ selectable
  assert.equal(autoApplyScopeSummary(opts, allSelected, ['settings', 'providers'], 'medium', syncZhText), '2 / 2 个分区')
  assert.equal(
    autoApplyScopeSummary(opts, ['settings', 'sessions'], ['settings'], 'medium', syncZhText),
    '1 / 1 个分区',
    '未勾「同步内容」的分区（disabled）既不进分子也不进分母（审计 F-3②）',
  )
  assert.equal(
    autoApplyScopeSummary(opts, ['skills', 'sessions'], undefined, 'medium', syncZhText),
    '0 / 0 个分区',
    '不候选的分区（hidden）既不进 N 也不进 M',
  )
  assert.equal(autoApplyScopeSummary(opts, allSelected, ['settings', 'providers'], 'medium', syncEnText), '2 / 2 sections')
  assert.match(syncEn['autosync.autoApplySummary'] ?? '', /\{n\} \/ \{total\}/)
})

test('A6：autoApplyScopeSummary —— 白名单未设置时按 autoApplyTier 现算（审计 F-3①，硬编码风险阈值 = low ⇒ 只有 low 档）', () => {
  const opts = syncSectionOptions(AUTO_APPLY_INFO, zhUiT)
  const allSelected: SectionId[] = ['settings', 'providers', 'skills', 'sessions']
  // AUTO_APPLY_INFO 的 settings = low、providers = medium；tier='low' 只能带上 low
  assert.equal(autoApplyScopeSummary(opts, allSelected, undefined, 'low', syncZhText), '1 / 2 个分区')
  assert.deepEqual(autoApplyEffectiveIds(opts, allSelected, undefined, 'low'), ['settings'])
  assert.equal(autoApplyScopeSummary(opts, allSelected, undefined, 'medium', syncZhText), '2 / 2 个分区')
  assert.deepEqual(autoApplyEffectiveIds(opts, allSelected, undefined, 'medium'), ['settings', 'providers'])
  // 宿主没给 riskTier 的老快照：不敢猜档位 ⇒ 一律不生效（宁少不多）
  const legacy = syncSectionOptions(SYNC_CATALOG, zhUiT)
  assert.deepEqual(autoApplyEffectiveIds(legacy, ['settings', 'providers'], undefined, 'medium'), [])
})

test('A6：autoApplyEffectiveIds —— 白名单里已从「同步内容」取消勾选的分区不会被悄悄应用（审计 F-3②）', () => {
  const opts = syncSectionOptions(AUTO_APPLY_INFO, zhUiT)
  assert.deepEqual(
    autoApplyEffectiveIds(opts, ['settings'], ['settings', 'providers'], 'medium'),
    ['settings'],
    'providers 仍在白名单，但这次没同步它 ⇒ 本次不自动应用',
  )
  assert.deepEqual(autoApplyEffectiveIds(opts, ['settings', 'providers'], [], 'medium'), [], '[] = 一个都不自动')
})

test('AC2-2：autoApplyHiddenPicked —— 白名单里当前不在候选面的分区必须被列出来（否则看不见也取消不掉）', () => {
  const opts = syncSectionOptions(AUTO_APPLY_INFO, zhUiT)
  // AUTO_APPLY_INFO：settings=low+eligible / providers=medium+eligible / skills=high（宿主不给 eligible）/ sessions=manual-only
  assert.deepEqual(
    autoApplyHiddenPicked(opts, ['settings', 'providers', 'skills', 'sessions'], ['settings', 'skills', 'sessions']),
    ['skills', 'sessions'],
    'high 风险与 manual-only 的存量必须单独披露（它们永远进不了候选行）',
  )
  assert.deepEqual(autoApplyHiddenPicked(opts, ['settings'], ['settings']), [], '候选面里的分区不算 hidden')
  assert.deepEqual(autoApplyHiddenPicked(opts, ['settings'], ['mcp']), ['mcp'],
    'catalog 里根本没有的 id 也算「不在候选面」——宿主版本差异不能让存量彻底消失')
  assert.deepEqual(autoApplyHiddenPicked(opts, ['settings'], undefined), [], '从未设置白名单 ⇒ 没有 hidden 存量')
  // 旧宿主（整个目录都不给 riskTier / autoSyncEligible）时白名单不会一行都渲染不出来
  const legacy = syncSectionOptions(
    AUTO_APPLY_INFO.map(({ id }) => ({ id, displayName: id, portability: 'portable', defaultIncluded: true }) satisfies SyncSectionInfo),
    zhUiT,
  )
  assert.deepEqual(autoApplyHiddenPicked(legacy, ['settings'], ['settings']), ['settings'])
})

test('AC2-4：重试的进行态不能借「一键同步」的 busy —— retry 期间主按钮只 disabled、不 loading', () => {
  const retrying = computeSyncButtons('retry', true, zhUiT)
  assert.equal(retrying.canPush, false, 'retry 在飞时其它写操作必须关掉（与 sync 同档）')
  assert.equal(retrying.canPull, false)
  assert.equal(retrying.pushLabel, zhUiT('sync.pushLabel'), '主按钮文案不得被改成「同步中」—— 转圈属于重试那颗按钮')
  assert.equal(computeSyncButtons('sync', true, zhUiT).pushLabel, zhUiT('sync.syncing'), '对照：真·一键同步仍然显示同步中')
})

test('A6：autosyncEffectiveOptions 透传白名单与回滚开关（[] ≠ undefined）', () => {
  const unset = autosyncEffectiveOptions(autosyncStatus())
  assert.equal(unset.autoApplySections, undefined, '从没设置过 ⇒ undefined（宿主仍按 tier 分流）')
  assert.equal(unset.rollbackOnError, true, '缺省开启整体回滚（= 既有行为）')
  const explicit = autosyncEffectiveOptions(autosyncStatus({ autoApplySections: [], rollbackOnError: false }))
  assert.deepEqual(explicit.autoApplySections, [], '[] = 一个都不自动，必须与 undefined 分开')
  assert.equal(explicit.rollbackOnError, false)
})


/* ------------------ AC-1：未落地展开区的「本轮原因」（只认本轮 + 渲染前脱敏） */

test('AC-1：unlandedReasonText —— 仅 failed/partial 的**本轮**原因可见，且渲染前已脱敏', () => {
  const withChannel = (overrides: Partial<AutosyncStatusResponse>): SyncStatusResponse =>
    ({ autosyncByChannel: { git: autosyncStatus(overrides) } } as unknown as SyncStatusResponse)

  assert.equal(unlandedReasonText(null, 'git'), null, '状态未加载 → 不渲染原因行')
  assert.equal(
    unlandedReasonText(withChannel({ lastRunStatus: 'success', lastRunMessage: '十天前: 认证失败' }), 'git'),
    null,
    '成功的轮次不得把残留旧错误说成本轮原因',
  )
  assert.equal(unlandedReasonText(withChannel({ lastRunStatus: 'failed' }), 'git'), null, '无原因文本 → 不渲染（不得写成「原因：无」）')
  assert.equal(unlandedReasonText(withChannel({ lastRunStatus: 'partial' }), 'git'), null, 'partial 但没有原因文本 → 不渲染')
  assert.equal(unlandedReasonText(withChannel({ lastRunStatus: 'failed', lastRunMessage: '' }), 'git'), null, '空串不是原因')

  // 宿主 lastRunFailureMessage 已放宽：partial && consecutiveFailures>0 也回传原因 ⇒ 本函数必须放行 partial
  const partial = unlandedReasonText(withChannel({ lastRunStatus: 'partial', lastRunMessage: 'providers 写入失败' }), 'git')
  assert.equal(partial, 'providers 写入失败')

  // 仓库铁律：UI 渲染错误原文前一律 redact()
  const leaked = unlandedReasonText(withChannel({ lastRunStatus: 'failed', lastRunMessage: '推送失败 password=hunter2' }), 'git')
  assert.equal(leaked, '推送失败 password=***REDACTED***')
  assert.equal(unlandedReasonText(withChannel({ lastRunStatus: 'failed', lastRunMessage: 'x' }), 'webdav'), null, '只认本通道')
})


/* ------------------ AC-4：宿主没装调度器（503）与失败明细的可见文案 */

test('AC-4：isAutosyncUnavailable / failureDetailSuffix —— 503 走专用文案，裸原因码不铺给用户', () => {
  assert.equal(isAutosyncUnavailable({ code: 'autosync-unavailable' }), true)
  assert.equal(isAutosyncUnavailable(new Error('x')), false)
  assert.equal(isAutosyncUnavailable(null), false, 'null/undefined 不得抛')
  assert.equal(isAutosyncUnavailable('autosync-unavailable'), false, '只认结构化 code，不按字符串猜')

  // 裸码（含 503 的原因码）不渲染：界面只回字典文案
  assert.equal(failureDetailSuffix('autosync-unavailable', '：'), '')
  assert.equal(failureDetailSuffix('index-conflict', '：'), '')
  // 有自然语言原文 → 分隔符 + 脱敏后原文
  assert.equal(failureDetailSuffix(new Error('token=abc'), '：'), '：token=***REDACTED***')
  assert.equal(failureDetailSuffix('磁盘配额不足', '：'), '：磁盘配额不足')
  assert.equal(failureDetailSuffix('', '：'), '', '空串不留孤立分隔符')
  assert.equal(failureDetailSuffix(undefined, '：'), '')
  assert.equal(failureDetailSuffix(42, '：'), '', '非 Error/非字符串一律不渲染')
})
