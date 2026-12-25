/**
 * 同步设置面板纯逻辑单测（t42：从 src/client/sync/SyncSettingsView.tsx 下沉后首次可测）。
 *
 * 覆盖此前**完全没有测试**的关键分支：
 * - sessions（可选分区）必须显式放行才进同步通道；includeSecrets ⇒ encrypt；
 * - 加密推送校验四条分支（没勾 / 填了且一致 / 填了不一致 / 留空且库里没密码）；
 * - 配置保存防重入状态机（在途排新改动 → 结束后补发）；
 * - GitHub device flow 轮询决策（服务端建议延迟 / interval 兜底下限 1 秒 / 终止态）；
 * - /sync/status 回填（缺省值 vs 持久化值；用户主动清空的分区保持为空）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  workdirBacklog, pickSyncPrimary,
  autosyncIntervalKey, buildSelectionRequest, buildSyncChannelBody, buildSyncConfigBody, buildSyncPushBody,
  channelBackfillFromStatus, computeEncryptInvalid, encryptToggle, formatSyncStatusTimestamp,
  formatSyncUrlPreview, githubPollDecision, hasSelectedSections, includeSecretsToggle, syncChannelCarriesSecrets,
  initialSessionPicks, pickedSessionIds, sessionPickerSelection,
  isSyncPluginDataUnitChecked, syncPluginDataGroupState, syncPluginDataSectionState,
  toggleSyncPluginDataSection, toggleSyncPluginDataUnits,
  isGithubFlowInFlight, resolveInitialChannel, saveQueueOnFlush, saveQueueOnRequest, saveQueueOnSettled,
  toggleSectionSelection, SYNC_CONFIG_SAVE_DEBOUNCE_MS,
  // 云端点通道（t12）：表单校验与请求体组装
  channelRemoteReady, syncChannelSkeletonPlan, cloudFieldIssues, cloudFormFromStatus, validateCloudApiBaseUrl, validateCloudBucket,
  validateCloudEndpoint, validateCloudForm, validateCloudPrefix, validateCloudRegion, validateGistForm,
  validateGistId, validateS3Form, DEFAULT_S3_PROVIDER, S3_PROVIDERS,
  validateGitBranchInput,
  // issue #79：工作副本自检 → 状态 / 入口判定
  workdirStateKey, workdirStateBadgeKind, needsWorkdirRelink, canRecloneWorkdir, canAdoptWorkdir, workdirDetail,
  type SaveQueueState, type SyncChannelSettings, type SyncFormSnapshot,

} from './sync-settings-view.ts'

/* ------------------------------------------------------------- 夹具 */

function form(overrides: Partial<SyncFormSnapshot> = {}): SyncFormSnapshot {
  return {
    channel: 'git',
    repoUrl: '  https://github.com/u/repo.git  ',
    gitSubdir: '',
    gitBranch: '',
    token: '  GIT-TOKEN  ',
    webdavUrl: '  https://dav.example.com/dav  ',
    webdavUsername: '  alice  ',
    webdavPassword: 'WEBDAV-PASS',
    // 云端点两组字段的缺省值（合法但不完整；按通道覆写后再断言）
    s3Provider: 's3',
    s3Endpoint: '',
    s3Region: '',
    s3Bucket: '',
    s3Prefix: '',
    s3AccessKeyId: '',
    s3PathStyle: false,
    s3Secret: '',
    gistId: '',
    gistApiBaseUrl: '',
    gistFilePrefix: '',
    gistToken: '',
    ...overrides,
  }
}

function settings(overrides: Partial<SyncChannelSettings> = {}): SyncChannelSettings {
  return {
    syncSections: ['settings', 'plugins'],
    sessionsLimit: 5,
    sessionsInclude: [],
    encrypt: false,
    includeSecrets: false,
    deletePlugins: false,
    installPlugins: true,
    encryptPassword: '',
    encryptPasswordConfirm: '',
    encryptPasswordSaved: false,
    decryptPassword: '',
    ...overrides,
  }
}

/* ------------------------------------------------------- 请求体组装 */

test('sync-settings-view: git 通道请求体 trim 地址、空 token 不携带', () => {
  assert.deepEqual(buildSyncChannelBody(form()), {
    transport: 'git',
    repoUrl: 'https://github.com/u/repo.git',
    token: '  GIT-TOKEN  ',
  })
  assert.deepEqual(buildSyncChannelBody(form({ token: '   ' })), {
    transport: 'git',
    repoUrl: 'https://github.com/u/repo.git',
    token: undefined,
  })
})

test('sync-settings-view: webdav 通道请求体扁平顶层、空 username/password 不携带', () => {
  assert.deepEqual(buildSyncChannelBody(form({ channel: 'webdav' })), {
    transport: 'webdav',
    url: 'https://dav.example.com/dav',
    username: 'alice',
    password: 'WEBDAV-PASS',
  })
  const bare = buildSyncChannelBody(form({ channel: 'webdav', webdavUsername: ' ', webdavPassword: '' }))
  assert.equal(bare.username, undefined)
  assert.equal(bare.password, undefined)
})

test('sync-settings-view: 保存配置在地址未就绪时返回 null（自动保存跳过）', () => {
  assert.equal(buildSyncConfigBody(form({ repoUrl: '   ' })), null)
  assert.equal(buildSyncConfigBody(form({ channel: 'webdav', webdavUrl: ' ' })), null)
  const ok = buildSyncConfigBody(form())
  assert.ok(ok !== null)
  assert.equal(ok.repoUrl, 'https://github.com/u/repo.git')
  // 既有差异：保存配置路径对 token 做 trim（push 路径沿用原值）—— 搬家不改行为
  assert.equal(ok.token, 'GIT-TOKEN')
})

test('sync-settings-view: push 请求体 —— sessions 必须显式放行才携带（安全默认）', () => {
  const withoutSessions = buildSyncPushBody(form(), settings({ syncSections: ['settings'] }))
  assert.equal('sessions' in withoutSessions, false, '未勾选 sessions → 绝不携带该选项')
  assert.deepEqual(withoutSessions.sections, ['settings'])

  const withSessions = buildSyncPushBody(form(), settings({ syncSections: ['settings', 'sessions'], sessionsLimit: 3 }))
  assert.deepEqual(withSessions.sessions, { limit: 3 })
  assert.deepEqual(withSessions.sections, ['settings', 'sessions'])
})

test('P0-3: push 请求体 —— 点名清单（sessionsInclude）随 sessions 一起下发（含 limit 以便回退）', () => {
  const picked = buildSyncPushBody(form(), settings({
    syncSections: ['settings', 'sessions'],
    sessionsLimit: 5,
    sessionsInclude: ['sessions:--p--/a', 'sessions:--p--/b'],
  }))
  assert.deepEqual(picked.sessions, { limit: 5, include: ['sessions:--p--/a', 'sessions:--p--/b'] })

  // 未勾选 sessions → 即使残留点名清单也绝不携带（安全默认优先）
  const off = buildSyncPushBody(form(), settings({ syncSections: ['settings'], sessionsInclude: ['sessions:--p--/a'] }))
  assert.equal('sessions' in off, false)

  // 空清单 = 不下发 include（宿主回退到「最新 N 个」）
  const empty = buildSyncPushBody(form(), settings({ syncSections: ['sessions'], sessionsInclude: [] }))
  assert.deepEqual(empty.sessions, { limit: 5 })
})

test('P0-3: 会话选择器模型 —— 初始预选 / 白名单 ↔ Selection 往返', () => {
  const units = ['sessions:--p--/a', 'sessions:--p--/b', 'sessions:--p--/c']
  // 无语义点名 → 用「最新 N 个」预选（清单已是宿主按最新活动时间倒序）
  assert.deepEqual(initialSessionPicks(units, [], 2), ['sessions:--p--/a', 'sessions:--p--/b'])
  assert.deepEqual(initialSessionPicks(units, [], 0), [])
  // 已有点名 → 原样保留，绝不被 limit 覆盖
  assert.deepEqual(initialSessionPicks(units, ['sessions:--p--/c'], 2), ['sessions:--p--/c'])

  const value = sessionPickerSelection(units, ['sessions:--p--/c'])
  assert.deepEqual(value, { sections: ['sessions'], excluded: ['sessions:--p--/a', 'sessions:--p--/b'] })
  assert.deepEqual(pickedSessionIds(value, units), ['sessions:--p--/c'], '往返一致')
  // 一个都不勾 → 空清单（= 回到「最新 N 个」模式）
  assert.deepEqual(pickedSessionIds({ sections: ['sessions'], excluded: [...units] }, units), [])
  // 未勾选 sessions 分区 → 不产出点名
  assert.deepEqual(pickedSessionIds({ sections: [], excluded: [] }, units), [])
})

test('sync-settings-view: push 请求体 —— 空勾选不带 sections；加密选项按开关携带', () => {
  const empty = buildSyncPushBody(form(), settings({ syncSections: [] }))
  assert.equal('sections' in empty, false, '空勾选 = 不传 sections（Host 侧按默认推荐分区）')
  assert.equal('encrypt' in empty, false)
  assert.equal('encryptPassword' in empty, false)

  const plain = buildSyncPushBody(form(), settings({ encrypt: true, encryptPassword: 'P@ss', includeSecrets: false }))
  assert.deepEqual(
    { encrypt: plain.encrypt, encryptPassword: plain.encryptPassword, includeSecrets: plain.includeSecrets },
    { encrypt: true, encryptPassword: 'P@ss', includeSecrets: false },
  )
})

test('sync-settings-view: includeSecrets ⇒ encrypt（即使没勾加密也强制 true）', () => {
  const body = buildSyncPushBody(form(), settings({ encrypt: false, includeSecrets: true }))
  assert.equal(body.encrypt, true, '导出密钥必须伴随加密（密钥绝不明文上行）')
  assert.equal(body.includeSecrets, true)
})

/* --------------------------------------------------------- 派生计算 */

test('sync-settings-view: 勾选分区增删（不产生重复项）', () => {
  assert.deepEqual(toggleSectionSelection(['settings', 'plugins'], 'prompts', true), ['settings', 'plugins', 'prompts'])
  assert.deepEqual(toggleSectionSelection(['settings', 'plugins'], 'settings', true), ['settings', 'plugins'], '已勾选不重复添加')
  assert.deepEqual(toggleSectionSelection(['settings', 'plugins'], 'settings', false), ['plugins'])
  assert.deepEqual(toggleSectionSelection(['settings', 'plugins'], 'mcp', false), ['settings', 'plugins'], '取消不存在的项不改动集合')
  assert.equal(hasSelectedSections({ syncSections: [] }), false)
  assert.equal(hasSelectedSections({ syncSections: ['settings'] }), true)
})

test('sync-settings-view: 加密推送校验四条分支', () => {
  assert.equal(computeEncryptInvalid(settings()), false, '未勾选加密/密钥 → 不校验')
  assert.equal(
    computeEncryptInvalid(settings({ encrypt: true, encryptPassword: 'P@ss', encryptPasswordConfirm: 'P@ss' })),
    false,
    '填了且一致 → 合法',
  )
  assert.equal(
    computeEncryptInvalid(settings({ encrypt: true, encryptPassword: 'P@ss', encryptPasswordConfirm: 'nope' })),
    true,
    '填了但不一致 → 非法（半截密码不算数）',
  )
  assert.equal(
    computeEncryptInvalid(settings({ encrypt: true, encryptPassword: '', encryptPasswordSaved: false })),
    true,
    '留空且本机凭据库没有密码 → 非法',
  )
  assert.equal(
    computeEncryptInvalid(settings({ encrypt: true, encryptPassword: '', encryptPasswordSaved: true })),
    false,
    '留空但有已保存密码 → 合法（沿用）',
  )
  assert.equal(
    computeEncryptInvalid(settings({ includeSecrets: true, encryptPassword: 'a', encryptPasswordConfirm: 'b' })),
    true,
    '只勾「导出密钥」也走同一校验',
  )
})

test('sync-settings-view: 关闭加密 → 一并取消导出密钥、清空输入并删除已保存密码', () => {
  const off = encryptToggle(false, settings({ encrypt: true, includeSecrets: true, encryptPassword: 'x', encryptPasswordConfirm: 'x', encryptPasswordSaved: true }))
  assert.deepEqual(off.channelPatch, {
    encrypt: false, includeSecrets: false, encryptPassword: '', encryptPasswordConfirm: '', encryptPasswordSaved: false,
  })
  assert.deepEqual(off.selectionPatch, { encrypt: false, includeSecrets: false, clearEncryptPassword: true })

  const on = encryptToggle(true, settings({ includeSecrets: true }))
  assert.deepEqual(on.channelPatch, { encrypt: true, includeSecrets: true }, '打开加密不动「导出密钥」勾选')
  assert.equal('clearEncryptPassword' in on.selectionPatch, false)
})

test('sync-settings-view: 勾选导出密钥 → 自动打开加密', () => {
  const on = includeSecretsToggle(true, settings({ encrypt: false }))
  assert.deepEqual(on.channelPatch, { includeSecrets: true, encrypt: true })
  assert.deepEqual(on.selectionPatch, { includeSecrets: true, encrypt: true })

  const off = includeSecretsToggle(false, settings({ encrypt: true }))
  assert.deepEqual(off.channelPatch, { includeSecrets: false, encrypt: true }, '取消导出密钥不关闭加密')
})

test('sync-settings-view: 只有 Gist（v1 快照）支持导出密钥，v2 通道不搬运凭据', () => {
  assert.equal(syncChannelCarriesSecrets('gist'), true)
  assert.equal(syncChannelCarriesSecrets('git'), false)
  assert.equal(syncChannelCarriesSecrets('webdav'), false)
  assert.equal(syncChannelCarriesSecrets('s3'), false)
  assert.equal(syncChannelCarriesSecrets(undefined), false, '未知通道按不支持处理，不渲染无效开关')
})

test('sync-settings-view: GitHub 流程进行中判定（禁用 push/pull）', () => {
  for (const phase of ['starting', 'waiting', 'polling']) assert.equal(isGithubFlowInFlight(phase), true)
  for (const phase of ['idle', 'success', 'error']) assert.equal(isGithubFlowInFlight(phase), false)
})

test('sync-settings-view: GitHub 轮询决策（建议延迟 / interval 兜底下限 1 秒 / 终止态）', () => {
  assert.deepEqual(githubPollDecision({ status: 'pending', pollDelayMs: 7000 }, 5), { phase: 'waiting', delayMs: 7000 })
  assert.deepEqual(githubPollDecision({ status: 'pending' }, 5), { phase: 'waiting', delayMs: 5000 }, '无建议延迟 → interval 秒')
  assert.deepEqual(githubPollDecision({ status: 'pending' }, 0), { phase: 'waiting', delayMs: 1000 }, 'interval 下限 1 秒')
  assert.deepEqual(githubPollDecision({ status: 'success' }, 5), { phase: 'success', delayMs: null })
  for (const status of ['denied', 'expired', 'error'] as const) {
    assert.deepEqual(githubPollDecision({ status }, 5), { phase: 'error', delayMs: null })
  }
})

/* -------------------------------------------- /sync/status 回填（派生） */

test('sync-settings-view: 通道回填 —— 无持久化 → 缺省值；密码「已保存」只认布尔', () => {
  const backfill = channelBackfillFromStatus({
    selection: undefined,
    autosync: undefined,
    credentials: undefined,
    persistedSections: ['settings', 'plugins'],
    sessionsLimit: 5,
  })
  assert.deepEqual(backfill, {
    syncMode: 'advanced',
    syncSections: ['settings', 'plugins'],
    sessionsLimit: 5,
    sessionsInclude: [],
    encrypt: false,
    includeSecrets: false,
    // 宿主没给 selection → 破坏性开关缺省关（issue #132）；安装开关方向相反，缺省开（issue #152）
    deletePlugins: false,
    installPlugins: true,
    encryptPasswordSaved: false,
    decryptPasswordSaved: false,
    autosyncEnabled: false,
    autosyncInterval: '30m',
  })
})

test('sync-settings-view: 通道回填 —— 持久化值优先；用户主动清空的分区保持为空', () => {
  const backfill = channelBackfillFromStatus({
    selection: { sessionsLimit: 12, encrypt: true, includeSecrets: true },
    autosync: { enabled: true, interval: '6h' },
    credentials: { encryptPasswordConfigured: true, decryptPasswordConfigured: true },
    persistedSections: [],
    sessionsLimit: 12,
  })
  assert.deepEqual(backfill.syncSections, [], '用户清空过 → 绝不悄悄填回推荐分区')
  assert.equal(backfill.sessionsLimit, 12)
  assert.equal(backfill.encrypt, true)
  assert.equal(backfill.includeSecrets, true)
  assert.equal(backfill.encryptPasswordSaved, true)
  assert.equal(backfill.decryptPasswordSaved, true)
  assert.equal(backfill.autosyncEnabled, true)
  assert.equal(backfill.autosyncInterval, '6h')
  // issue #132：开关以宿主 selection 为权威；宿主没给（undefined）= 关
  assert.equal(backfill.deletePlugins, false)

  const switchedOn = channelBackfillFromStatus({
    selection: { sessionsLimit: 12, deletePlugins: true },
    autosync: { enabled: true, interval: '6h' },
    credentials: { encryptPasswordConfigured: true, decryptPasswordConfigured: true },
    persistedSections: [],
    sessionsLimit: 12,
  })
  assert.equal(switchedOn.deletePlugins, true)
})

/* ------------------------------------ 分区选择请求体 + 配置保存状态机 */

test('sync-settings-view: 分区选择请求体 —— 未给出的字段沿用当前值，空密码不携带', () => {
  const current = settings({ encrypt: true, includeSecrets: true, sessionsLimit: 3 })
  assert.deepEqual(buildSelectionRequest('webdav', current), {
    transport: 'webdav',
    mode: 'advanced',
    sections: ['settings', 'plugins'],
    sessionsLimit: 3,
    sessionsInclude: [],
    encrypt: true,
    includeSecrets: true,
    // issue #132：破坏性开关必须显式随请求体发出（缺省关）
    deletePlugins: false,
    // issue #152：安装开关同样显式发出；缺省开
    installPlugins: true,
  })

  const patched = buildSelectionRequest('git', current, { sections: ['settings'], encryptPassword: '', decryptPassword: 'D' })
  assert.deepEqual(patched.sections, ['settings'])
  assert.equal('encryptPassword' in patched, false, '空密码 = 沿用本机凭据库，不写空串')
  assert.equal(patched.decryptPassword, 'D')

  const clearing = buildSelectionRequest('git', current, { clearEncryptPassword: true, encryptPassword: 'new' })
  assert.equal(clearing.clearEncryptPassword, true)
  assert.equal(clearing.encryptPassword, 'new', '删除与写入可同时出现（Host 侧删除优先）')

  // issue #132：开关只由 patch 携带；未给时沿用当前通道值，不会被静默关掉
  assert.equal(buildSelectionRequest('git', settings({ deletePlugins: true })).deletePlugins, true)
  assert.equal(buildSelectionRequest('git', current, { deletePlugins: true }).deletePlugins, true)
})

test('install-plugins-patch-merge: 只传 { installPlugins } 时其余字段（含 deletePlugins/sections/encrypt）保持不变', () => {
  const current = settings({ syncSections: ['settings', 'plugins'], sessionsLimit: 7, encrypt: true, includeSecrets: true, deletePlugins: true, installPlugins: true })
  const patched = buildSelectionRequest('git', current, { installPlugins: false })
  assert.equal(patched.installPlugins, false, 'patch 点名的字段生效')
  assert.equal(patched.deletePlugins, true, '另一条插件开关不受影响（两条方向相反、互不串）')
  assert.deepEqual(patched.sections, ['settings', 'plugins'], '分区集合保持')
  assert.equal(patched.sessionsLimit, 7, '会话上限保持')
  assert.equal(patched.encrypt, true, '加密开关保持')
  assert.equal(patched.includeSecrets, true, '导出密钥开关保持')
  assert.equal(patched.mode, 'advanced')
  assert.equal(patched.transport, 'git')
  // 反向：patch 不带 installPlugins 时沿用当前值（不得把 undefined 落成 false）
  assert.equal(buildSelectionRequest('git', current, { sections: ['settings'] }).installPlugins, true)
  // 缺省 settings（未显式给）走 SyncChannelSettings 缺省开
  assert.equal(buildSelectionRequest('webdav', settings()).installPlugins, true)
})

test('pluginDataInclude：请求体组装、推送体与状态回填保留三态语义', () => {
  // undefined（未播种）→ 不写 pluginDataInclude 键
  assert.equal('pluginDataInclude' in buildSelectionRequest('git', settings()), false)
  assert.equal('pluginDataInclude' in buildSyncPushBody(form(), settings({ syncSections: ['pluginData'] })), false)

  // 显式 [] → 携带空数组（绝不抹掉）
  const cleared = buildSelectionRequest('git', settings(), { sections: ['settings'], pluginDataInclude: [] })
  assert.deepEqual(cleared.pluginDataInclude, [])

  // 非空白名单 → push 勾选 pluginData 时携带，未勾 pluginData 时不带
  const withAreas = settings({ syncSections: ['settings', 'pluginData'], pluginDataInclude: ['pluginData:.a/data'] })
  assert.deepEqual(buildSyncPushBody(form(), withAreas).pluginDataInclude, ['pluginData:.a/data'])
  const withoutSec = settings({ syncSections: ['settings'], pluginDataInclude: ['pluginData:.a/data'] })
  assert.equal('pluginDataInclude' in buildSyncPushBody(form(), withoutSec), false)

  // channelBackfillFromStatus：有值回填，缺省不写键
  const filled = channelBackfillFromStatus({
    selection: { pluginDataInclude: ['pluginData:.a/data'] },
    autosync: undefined,
    credentials: undefined,
    persistedSections: ['settings', 'pluginData'],
    sessionsLimit: 5,
  })
  assert.deepEqual(filled.pluginDataInclude, ['pluginData:.a/data'])
})

test('pluginData 树三态与切换：空数组绝不退化成全选，勾叶子自动加分区，全取消移出分区并落 []', () => {
  const all = ['pluginData:.a/1', 'pluginData:.a/2', 'pluginData:.b/1']
  // 未勾分区 → 全部 unchecked
  assert.equal(syncPluginDataSectionState(['settings'], all, all), 'unchecked')
  assert.equal(syncPluginDataGroupState(['pluginData:.a/1'], ['settings'], all), 'unchecked')
  assert.equal(isSyncPluginDataUnitChecked('pluginData:.a/1', ['settings'], all), false)

  // 勾了分区但白名单为空 → 仍是 unchecked（绝不退化成全选）
  assert.equal(syncPluginDataSectionState(['pluginData'], [], all), 'unchecked')
  assert.equal(syncPluginDataSectionState(['pluginData'], undefined, all), 'unchecked')

  // 部分选中 → indeterminate；全选 → checked
  assert.equal(syncPluginDataSectionState(['pluginData'], ['pluginData:.a/1'], all), 'indeterminate')
  assert.equal(syncPluginDataSectionState(['pluginData'], all, all), 'checked')
  assert.equal(syncPluginDataGroupState(['pluginData:.a/1', 'pluginData:.a/2'], ['pluginData'], ['pluginData:.a/1']), 'indeterminate')
  assert.equal(syncPluginDataGroupState(['pluginData:.a/1', 'pluginData:.a/2'], ['pluginData'], ['pluginData:.a/1', 'pluginData:.a/2']), 'checked')

  // 未勾分区时直接勾单个目录 → 自动加入 pluginData 分区
  const pickedOne = toggleSyncPluginDataUnits(['pluginData:.a/1'], true, ['settings'], undefined)
  assert.deepEqual(pickedOne.sections, ['settings', 'pluginData'])
  assert.deepEqual(pickedOne.pluginDataInclude, ['pluginData:.a/1'])

  // 取消最后一个目录 → 移出 pluginData 分区并明确落 []
  const clearedAll = toggleSyncPluginDataUnits(['pluginData:.a/1'], false, ['settings', 'pluginData'], ['pluginData:.a/1'])
  assert.deepEqual(clearedAll.sections, ['settings'])
  assert.deepEqual(clearedAll.pluginDataInclude, [])

  // 顶层勾选：已加载目录则全选；取消则移出分区并落 []
  const secOn = toggleSyncPluginDataSection(true, all, ['settings'], undefined)
  assert.deepEqual(secOn.sections, ['settings', 'pluginData'])
  assert.deepEqual(secOn.pluginDataInclude, all)
  const secOff = toggleSyncPluginDataSection(false, all, ['settings', 'pluginData'], all)
  assert.deepEqual(secOff.sections, ['settings'])
  assert.deepEqual(secOff.pluginDataInclude, [])
  assert.deepEqual(secOff.pluginAssetsInclude, [])

  // 合并树：同时勾 pluginData 与 pluginAssets 叶子时自动分流到各自白名单与分区
  const mixed = toggleSyncPluginDataUnits(
    ['pluginData:.a/cfg', 'pluginAssets:.a/media'],
    true,
    ['settings'],
    undefined,
    undefined,
  )
  assert.deepEqual(mixed.sections, ['settings', 'pluginData', 'pluginAssets'])
  assert.deepEqual(mixed.pluginDataInclude, ['pluginData:.a/cfg'])
  assert.deepEqual(mixed.pluginAssetsInclude, ['pluginAssets:.a/media'])

  // 只取消 pluginData 叶子时保留 pluginAssets 分区
  const onlyAssetLeft = toggleSyncPluginDataUnits(
    ['pluginData:.a/cfg'],
    false,
    mixed.sections,
    mixed.pluginDataInclude,
    mixed.pluginAssetsInclude,
  )
  assert.deepEqual(onlyAssetLeft.sections, ['settings', 'pluginAssets'])
  assert.deepEqual(onlyAssetLeft.pluginDataInclude, [])
  assert.deepEqual(onlyAssetLeft.pluginAssetsInclude, ['pluginAssets:.a/media'])
})

test('sync-settings-view: 保存防重入状态机 —— 在途期间的改动结束后补发，flush 优先待发', () => {
  const idle: SaveQueueState = { inFlight: false, pending: null }
  const first = buildSyncConfigBody(form())
  const second = buildSyncConfigBody(form({ repoUrl: 'https://github.com/u/other.git' }))

  const send = saveQueueOnRequest(idle, first)
  assert.equal(send.action, 'send')
  assert.equal(send.state.inFlight, true)
  assert.equal(send.state.pending, null)

  const queue1 = saveQueueOnRequest(send.state, second)
  assert.equal(queue1.action, 'queue', '在途 → 不并发发请求，先排队')
  // 最新一次改动胜出
  const third = buildSyncConfigBody(form({ repoUrl: 'https://github.com/u/third.git' }))
  const queue2 = saveQueueOnRequest(queue1.state, third)
  assert.equal(queue2.state.pending?.repoUrl, 'https://github.com/u/third.git')

  const settled = saveQueueOnSettled(queue2.state)
  assert.equal(settled.state.inFlight, false)
  assert.equal(settled.state.pending, null)
  assert.equal(settled.next?.repoUrl, 'https://github.com/u/third.git', '结束后补发在途期间排入的改动')

  const flushPending = saveQueueOnFlush({ inFlight: false, pending: first }, second)
  assert.equal(flushPending.payload?.repoUrl, first?.repoUrl, 'flush 优先待发改动')
  assert.equal(flushPending.state.pending, null, '待发一次性消费')
  const flushRebuild = saveQueueOnFlush({ inFlight: false, pending: null }, second)
  assert.equal(flushRebuild.payload?.repoUrl, second?.repoUrl, '无待发 → 按当前表单值重建')
  const flushNothing = saveQueueOnFlush({ inFlight: false, pending: null }, null)
  assert.equal(flushNothing.payload, null, '地址未就绪 → 无 payload（手动点保存会提示）')
  assert.equal(SYNC_CONFIG_SAVE_DEBOUNCE_MS, 600)
})

/* ------------------------------------------------------------ 格式化 */

test('sync-settings-view: 间隔文案键与初始通道解析', () => {
  assert.equal(autosyncIntervalKey('5m'), 'autosync.interval5m')
  assert.equal(autosyncIntervalKey('24h'), 'autosync.interval24h')
  assert.equal(autosyncIntervalKey('bogus' as never), null, '未知间隔 → null（组件原样展示）')
  assert.equal(resolveInitialChannel('webdav', null), 'webdav', '持久化的 webdav 优先')
  assert.equal(resolveInitialChannel('git', 'webdav'), 'webdav', '缺省 git 时回退 localStorage 记忆')
  assert.equal(resolveInitialChannel('git', null), 'git')
})

test('sync-settings-view: 上次同步时间格式化与远端地址预览', () => {
  assert.equal(formatSyncStatusTimestamp(undefined), '—')
  // 固定 locale 做确定性断言（组件不传 locale，行为与原文 toLocaleString() 一致）
  const iso = '2026-01-02T03:04:05.000Z'
  assert.equal(formatSyncStatusTimestamp(iso, 'en-US'), new Date(iso).toLocaleString('en-US'))
  assert.ok(formatSyncStatusTimestamp(iso, 'en-US').length > 0)

  assert.equal(formatSyncUrlPreview('https://x.example.com/dav'), 'https://x.example.com/dav')
  assert.equal(formatSyncUrlPreview('a'.repeat(80)).length, 60, '超长地址截断到 60 字符（既有展示）')
  assert.equal(formatSyncUrlPreview('a'.repeat(80), 10), 'a'.repeat(10))
})

/* ------------------------------------------------ 云端点通道（t12：s3 / gist） */

test('云端点：兼容商清单与缺省值（清单镜像宿主，穷尽检查在编译期保证不漂移）', () => {
  assert.deepEqual([...S3_PROVIDERS], ['s3', 'oss', 'cos', 'minio', 'kodo'])
  assert.equal(DEFAULT_S3_PROVIDER, 's3')
})

test('云端点：端点校验（必填 / http(s) / 无 userinfo / 无 query·hash）', () => {
  assert.equal(validateCloudEndpoint(''), 'cloud.endpointRequired')
  assert.equal(validateCloudEndpoint('   '), 'cloud.endpointRequired')
  assert.equal(validateCloudEndpoint('ftp://x.example.com'), 'cloud.endpointInvalid')
  assert.equal(validateCloudEndpoint('not a url'), 'cloud.endpointInvalid')
  assert.equal(validateCloudEndpoint('https://user:pass@x.example.com'), 'cloud.endpointUserinfo')
  assert.equal(validateCloudEndpoint('https://x.example.com/?a=1'), 'cloud.endpointInvalid')
  assert.equal(validateCloudEndpoint('https://s3.us-east-1.amazonaws.com'), null)
})

test('云端点：region / bucket / prefix 校验（与宿主同口径）', () => {
  assert.equal(validateCloudRegion(''), 'cloud.regionRequired')
  assert.equal(validateCloudRegion('us east 1'), 'cloud.regionRequired')
  assert.equal(validateCloudRegion('us-east-1'), null)

  assert.equal(validateCloudBucket(''), 'cloud.bucketRequired')
  assert.equal(validateCloudBucket('ab'), 'cloud.bucketInvalid', '桶名至少 3 位')
  assert.equal(validateCloudBucket('My-Bucket'), 'cloud.bucketInvalid', '必须小写')
  assert.equal(validateCloudBucket('my..bucket'), 'cloud.bucketInvalid')
  assert.equal(validateCloudBucket('my-bucket.1'), null)

  assert.equal(validateCloudPrefix(''), null, '空前缀 = 根前缀（合法）')
  assert.equal(validateCloudPrefix('/a/b/'), null, '首尾斜杠是书写噪声，归一后合法')
  assert.equal(validateCloudPrefix('a//b'), 'cloud.prefixInvalid')
  assert.equal(validateCloudPrefix('a/../b'), 'cloud.prefixInvalid')
})

test('云端点：gistId 与 API 根校验', () => {
  assert.equal(validateGistId(''), 'cloud.gistIdRequired')
  assert.equal(validateGistId('zzz'), 'cloud.gistIdInvalid')
  assert.equal(validateGistId('0123456789abcdef'), null)

  assert.equal(validateCloudApiBaseUrl(''), 'cloud.apiBaseUrlInvalid')
  assert.equal(validateCloudApiBaseUrl('ftp://host'), 'cloud.apiBaseUrlInvalid')
  assert.equal(validateCloudApiBaseUrl('https://user@host'), 'cloud.apiBaseUrlInvalid')
  assert.equal(validateCloudApiBaseUrl('https://api.github.com'), null)
})

test('云端点：s3 表单逐字段定位问题（缺什么报什么，无重复字段）', () => {
  const empty = validateS3Form(form({ channel: 's3', s3Endpoint: '', s3Region: '', s3Bucket: '', s3AccessKeyId: '' }))
  assert.deepEqual(
    empty.map((i) => i.code),
    ['cloud.endpointRequired', 'cloud.regionRequired', 'cloud.bucketRequired', 'cloud.accessKeyIdRequired'],
  )
  const fields = cloudFieldIssues(form({
    channel: 's3', s3Endpoint: 'ftp://x.example.com', s3Region: 'r', s3Bucket: 'bucket1', s3AccessKeyId: 'AKIA',
  }))
  assert.deepEqual(Object.keys(fields), ['endpoint'], '其余字段合法 → 只留端点这一条')
  assert.equal(fields.endpoint, 'cloud.endpointInvalid')
})

test('云端点：gist 表单必填 + 可选字段（空 = 用缺省，不报错）', () => {
  assert.deepEqual(validateGistForm(form({ channel: 'gist', gistId: '' })).map((i) => i.code), ['cloud.gistIdRequired'])
  assert.deepEqual(validateGistForm(form({ channel: 'gist', gistId: 'abcdef' })), [], '两个可选字段留空即缺省')
  assert.deepEqual(
    validateGistForm(form({ channel: 'gist', gistId: 'abcdef', gistApiBaseUrl: 'ftp://x' })).map((i) => i.code),
    ['cloud.apiBaseUrlInvalid'],
  )
  assert.deepEqual(validateCloudForm(form({ channel: 'git' })), [], 'git / webdav 不走云端点校验')
})

test('云端点：channelRemoteReady 是四通道唯一判据（git/webdav 行为与拆分前逐字一致）', () => {
  assert.equal(channelRemoteReady(form({ channel: 'git', repoUrl: 'https://github.com/u/r.git' })), true)
  assert.equal(channelRemoteReady(form({ channel: 'git', repoUrl: '   ' })), false)
  assert.equal(channelRemoteReady(form({ channel: 'webdav', webdavUrl: 'https://dav.example.com/dav' })), true)
  assert.equal(channelRemoteReady(form({ channel: 'webdav', webdavUrl: '   ' })), false)

  assert.equal(channelRemoteReady(form({ channel: 's3' })), false, '半截 s3 配置不就绪（按钮禁用 + 不自动保存）')
  assert.equal(
    channelRemoteReady(form({
      channel: 's3', s3Endpoint: 'https://s3.us-east-1.amazonaws.com', s3Region: 'us-east-1',
      s3Bucket: 'my-bucket', s3AccessKeyId: 'AKIA',
    })),
    true,
  )
  assert.equal(channelRemoteReady(form({ channel: 'gist', gistId: '0123456789abcdef' })), true)
  assert.equal(channelRemoteReady(form({ channel: 'gist', gistId: '' })), false)
})

test('云端点：s3 请求体只带非密字段 + 非空密钥，并归一化粘贴噪声', () => {
  const body = buildSyncChannelBody(form({
    channel: 's3', s3Provider: 'oss', s3Endpoint: ' https://oss-cn-hangzhou.aliyuncs.com/ ',
    s3Region: ' cn-hangzhou ', s3Bucket: ' my-bucket ', s3Prefix: '/dsh/', s3AccessKeyId: ' AK ',
    s3PathStyle: false, s3Secret: '',
  }))
  assert.deepEqual(body, {
    transport: 's3',
    provider: 'oss',
    endpoint: 'https://oss-cn-hangzhou.aliyuncs.com',
    region: 'cn-hangzhou',
    bucket: 'my-bucket',
    accessKeyId: 'AK',
    prefix: 'dsh',
  }, '端点去尾斜杠、前缀去首尾斜杠；pathStyle=false 与空密钥都不携带')

  assert.equal(buildSyncChannelBody(form({ channel: 's3', s3Secret: ' SECRET ' })).secret, 'SECRET',
    'push 路径沿用输入原值（与 git token 的既有差异一致）')
  assert.equal(buildSyncChannelBody(form({ channel: 's3', s3PathStyle: true })).pathStyle, true,
    '只有显式勾选才携带 pathStyle（缺省 = 跟随兼容商变体）')
})

test('云端点：gist 请求体用 secret 字段承载 token（与 s3 同一口径）', () => {
  assert.deepEqual(buildSyncChannelBody(form({ channel: 'gist', gistId: ' abcdef ', gistToken: ' tok ' })), {
    transport: 'gist', gistId: 'abcdef', secret: 'tok',
  })
  assert.equal(buildSyncChannelBody(form({ channel: 'gist', gistId: 'abcdef', gistToken: '' })).secret, undefined,
    '空 token 不携带（= 沿用已保存的）')
})

test('云端点：自动保存只在表单全部校验通过时发出（否则每敲一个字吃一条失败提示）', () => {
  assert.equal(buildSyncConfigBody(form({ channel: 's3' })), null)
  assert.equal(buildSyncConfigBody(form({ channel: 'gist', gistId: 'zzz' })), null, '格式非法同样不自动保存')

  const ok = buildSyncConfigBody(form({
    channel: 's3', s3Provider: 's3', s3Endpoint: 'https://s3.us-east-1.amazonaws.com',
    s3Region: 'us-east-1', s3Bucket: 'my-bucket', s3AccessKeyId: 'AKIA', s3Secret: ' SEC ',
  }))
  assert.equal(ok?.transport, 's3')
  assert.equal(ok?.secret, 'SEC', '配置保存路径 trim 密钥（与 git token 同口径）')
})

test('云端点：/sync/status 视图只回填非密字段（密钥永不映射成表单值）', () => {
  const backfill = cloudFormFromStatus({
    s3: {
      provider: 'minio', endpoint: 'https://minio.local', region: 'us-east-1', bucket: 'b1',
      accessKeyId: 'AK', pathStyle: true,
    },
    gist: { gistId: 'abc123', apiBaseUrl: 'https://ghe.local/api', filePrefix: 'p' },
  })
  assert.deepEqual(backfill, {
    s3Provider: 'minio', s3Endpoint: 'https://minio.local', s3Region: 'us-east-1', s3Bucket: 'b1',
    s3Prefix: '', s3AccessKeyId: 'AK', s3PathStyle: true,
    gistId: 'abc123', gistApiBaseUrl: 'https://ghe.local/api', gistFilePrefix: 'p',
  })

  const empty = cloudFormFromStatus({})
  assert.equal(empty.s3Provider, DEFAULT_S3_PROVIDER, '未配置 → 兼容商回落缺省')
  assert.equal(empty.s3Endpoint, '')
  assert.equal(Object.prototype.hasOwnProperty.call(empty, 's3Secret'), false, '回填里没有任何密钥字段')
  assert.equal(Object.prototype.hasOwnProperty.call(empty, 'gistToken'), false)
})

/* ---------------------------------------------------------------- issue #79 工作副本 */

const workdirFacts = (over: Partial<{ exists: boolean; match: boolean }> = {}) => ({
  facts: { exists: true, match: true, ...over },
})

test('issue #79：workdirStateKey —— 一致/不一致/未创建/读不出来四态，不把「读不出」说成「不存在」', () => {
  assert.equal(workdirStateKey(undefined), null, '非 git 通道 / 无自检 → 无状态')
  assert.equal(workdirStateKey(workdirFacts()), 'workdir.match')
  assert.equal(workdirStateKey(workdirFacts({ match: false })), 'workdir.mismatch')
  assert.equal(workdirStateKey(workdirFacts({ exists: false })), 'workdir.missing')
  assert.equal(workdirStateKey({ error: 'git 不可用' }), 'workdir.unknown', '读不出来 ≠ 不存在')
  assert.equal(workdirStateKey({ error: 'git 不可用' }), 'workdir.unknown')
})

/**
 * 2026-12-12 修（用户实测「明细弹窗里没有任何有用信息」）：
 * 读不出时弹窗必须给**原因**，不许把 `workdir.unknown` 这句状态当 path / origin 的数据填两遍。
 */
test('workdirDetail —— 自检失败给原因（不是伪造事实），成功给事实，压根没有信息才 null', () => {
  assert.equal(workdirDetail(undefined), null, '非 git 通道 / 未配置 → 调用方给一句兜底标签')

  const ok = workdirDetail({ facts: { path: '/w', exists: true, origin: 'https://github.com/u/r.git' } })
  assert.equal(ok?.kind, 'facts')
  if (ok?.kind !== 'facts') throw new Error('unreachable')
  assert.equal(ok.facts.path, '/w', 'facts 原样带出（调用方不再自己判 `in`）')

  // 真机形态：宿主读不出时回的是 `{ error }`，压根没有 facts 字段
  const failed = workdirDetail({ error: '工作副本正被另一项同步占用，请稍后重试' })
  assert.equal(failed?.kind, 'unreadable')
  if (failed?.kind !== 'unreadable') throw new Error('unreachable')
  assert.equal(failed.reason, '工作副本正被另一项同步占用，请稍后重试', '原因必须原样带出（这是弹窗唯一的信息源）')

  // 运行时漏洞：既没 facts 也没 error —— 仍然走 unreadable，reason=null 由界面回退兜底标签，
  // **绝不**落进事实网格去渲染空的 path / origin。
  const blank = workdirDetail({ facts: undefined } as { facts?: undefined })
  assert.equal(blank?.kind, 'unreadable')
  if (blank?.kind !== 'unreadable') throw new Error('unreachable')
  assert.equal(blank.reason, null, '没有原因时给 null（界面回退 workdir.unknown，不出空白弹窗）')

  assert.equal(workdirDetail({ error: '   ' })?.kind, 'unreadable', '空白 error 不当原因')
  const whitespace = workdirDetail({ error: '   ' })
  if (whitespace?.kind !== 'unreadable') throw new Error('unreachable')
  assert.equal(whitespace.reason, null)
})

/**
 * 2026-12-12 SYNC-DIAG-01：把诊断粒度并进同一个 `workdirDetail`（**不建第二个平行模块**）。
 * 钉住：八类 stage 互斥、缺哪项列哪项、出口只指既有入口、两种「读不出」各有自己的键。
 */
const WD_PATH = 'D:\\Projects\\personal\\dsh-config-manager\\.data\\sync-workdir'
const WD_ORIGIN = 'https://github.com/acme/cfg.git'

const workdirDetailCases: [Parameters<typeof workdirDetail>[0], string][] = [
  [{ error: undefined, facts: undefined } as { facts?: undefined; error?: undefined }, 'probe-pending'],
  [{ error: 'git failed (code: EACCES)' }, 'probe-failed'],
  [{ facts: { path: WD_PATH, exists: false, origin: null, match: false } }, 'workdir-missing'],
  [{ facts: { path: WD_PATH } }, 'facts-incomplete'],
  [{ facts: { exists: true, origin: WD_ORIGIN, match: true } }, 'facts-partial-path'],
  [{ facts: { path: WD_PATH, exists: true, origin: null, match: true } }, 'facts-partial-origin'],
  [{ facts: { path: WD_PATH, exists: true, origin: WD_ORIGIN, match: false } }, 'workdir-mismatch'],
  [{ facts: { path: WD_PATH, exists: true, origin: WD_ORIGIN, match: true } }, 'workdir-ok'],
]

test('SYNC-DIAG-01：八类 stage 互斥且各有自己的判定（不把两种失败合成一句）', () => {
  const stages = new Set<string>()
  for (const [input, expected] of workdirDetailCases) {
    const detail = workdirDetail(input)
    assert.ok(detail !== null, '有 workDir 入参就必须给出分支: ' + expected)
    assert.equal(detail.stage, expected, 'stage 判定与输入不符')
    stages.add(detail.stage)
  }
  assert.equal(stages.size, workdirDetailCases.length, '八个 stage 必须两两不同（否则又合并成同一句）')
})

test('SYNC-DIAG-01：两种「读不出」各有自己的键，绝不回落成状态标签', () => {
  const pending = workdirDetail({ facts: undefined } as { facts?: undefined })
  const failed = workdirDetail({ error: '工作副本正被另一项同步占用' })
  if (pending?.kind !== 'unreadable' || failed?.kind !== 'unreadable') throw new Error('unreachable')
  assert.equal(pending.stage, 'probe-pending')
  assert.equal(failed.stage, 'probe-failed')
  assert.equal(pending.reasonKey, 'workdir.diag.pendingReason')
  assert.equal(failed.reasonKey, 'workdir.reason')
  assert.notEqual(pending.reasonKey, failed.reasonKey, '两种「读不出」必须给不同的文案键')
  assert.notEqual(pending.reasonKey, 'workdir.unknown')
  assert.notEqual(failed.reasonKey, 'workdir.unknown')
})

test('SYNC-DIAG-01：缺哪一项就列哪一项（missing 只列事实字段，不拿「没有错误码」凑数）', () => {
  const noPath = workdirDetail({ facts: { exists: true, origin: WD_ORIGIN, match: true } })
  const noOrigin = workdirDetail({ facts: { path: WD_PATH, exists: true, origin: null, match: true } })
  const whole = workdirDetail({ facts: { path: WD_PATH, exists: true, origin: WD_ORIGIN, match: true } })
  const gone = workdirDetail({ facts: { path: WD_PATH, exists: false } })
  if (noPath?.kind !== 'facts' || noOrigin?.kind !== 'facts' || whole?.kind !== 'facts' || gone?.kind !== 'facts') {
    throw new Error('unreachable')
  }
  assert.deepEqual(noPath.fields.missing, ['path'])
  assert.equal(noPath.fields.path, null)
  assert.equal(noPath.fields.origin, WD_ORIGIN)
  assert.deepEqual(noOrigin.fields.missing, ['origin'])
  assert.equal(noOrigin.fields.origin, null)
  assert.equal(noOrigin.fields.path, WD_PATH)
  assert.deepEqual(whole.fields.missing, [], '字段齐全时不得报缺')
  assert.deepEqual(gone.fields.missing, ['origin'], '未创建时 origin 读不到，如实列出')
})

test('SYNC-DIAG-01：出口只指既有入口（重试探测 / 重指向仓库地址），不发明按钮', () => {
  const pending = workdirDetail({ facts: undefined } as { facts?: undefined })
  const failed = workdirDetail({ error: 'boom' })
  const partial = workdirDetail({ facts: { path: WD_PATH, exists: true, origin: null, match: true } })
  const mismatch = workdirDetail({ facts: { path: WD_PATH, exists: true, origin: WD_ORIGIN, match: false } })
  const missing = workdirDetail({ facts: { path: WD_PATH, exists: false } })
  const ok = workdirDetail({ facts: { path: WD_PATH, exists: true, origin: WD_ORIGIN, match: true } })
  for (const detail of [pending, failed, partial, missing, ok, mismatch]) {
    assert.ok(detail !== null)
    if (detail.nextStep.entry === 'none') {
      assert.equal(detail.nextStep.key, null)
      continue
    }
    assert.ok(
      detail.nextStep.key === 'workdir.retryProbe' || detail.nextStep.key === 'workdir.relink',
      '出口键必须是既有入口: ' + String(detail.nextStep.key),
    )
  }
  if (pending?.kind !== 'unreadable' || failed?.kind !== 'unreadable') throw new Error('unreachable')
  assert.deepEqual(pending.nextStep, { entry: 'retryProbe', key: 'workdir.retryProbe', hintKey: 'workdir.unreadableHint' })
  assert.deepEqual(failed.nextStep.hintKey, 'workdir.unreadableHint', '日志排查走既有长文案')
  if (partial?.kind !== 'facts') throw new Error('unreachable')
  assert.equal(partial.nextStep.entry, 'retryProbe', '字段没读全 → 就地重探')
  if (mismatch?.kind !== 'facts') throw new Error('unreachable')
  assert.deepEqual(mismatch.nextStep, { entry: 'relink', key: 'workdir.relink', hintKey: null })
  if (missing?.kind !== 'facts') throw new Error('unreachable')
  assert.deepEqual(missing.nextStep, { entry: 'none', key: null, hintKey: null }, '还没有副本时不给破坏性出口')
})

test('SYNC-DIAG-01：展示副本过 redact，facts 原文不动（远端 URL 的 userinfo 不得出现在界面）', () => {
  const secret = 'ghp_AbCdEf1234567890abcdef'
  const url = 'https://oauth2:' + secret + '@github.com/acme/cfg.git'
  const detail = workdirDetail({ facts: { path: url, exists: true, origin: url, match: true } })
  if (detail?.kind !== 'facts') throw new Error('unreachable')
  assert.equal(detail.facts.path, url, 'facts 原样带出（诊断函数不改数据源）')
  assert.ok(detail.fields.path !== null && !detail.fields.path.includes(secret), '路径展示副本必须掩码')
  assert.ok(detail.fields.origin !== null && !detail.fields.origin.includes(secret), 'origin 展示副本必须掩码')
  assert.ok(!JSON.stringify(detail.fields).includes(secret), '整个展示结构里都不得含凭据')

  const failed = workdirDetail({ error: 'fatal: unable to access ' + url + ' token=sk-live-abcdefghijklmn' })
  if (failed?.kind !== 'unreadable') throw new Error('unreachable')
  assert.ok(failed.reason !== null && !failed.reason.includes(secret))
  assert.ok(!failed.reason.includes('sk-live-abcdefghijklmn'))
})

test('SYNC-DIAG-01：facts 传了脏值（非对象）也退化成 unreadable，不抛异常', () => {
  const detail = workdirDetail({ facts: 'oops' as unknown as Record<string, unknown> })
  assert.equal(detail?.kind, 'unreadable')
  assert.equal(detail?.stage, 'probe-pending')
})

test('issue #79：workdirStateBadgeKind —— 只有真的不一致才给警告色，未创建给 info', () => {
  assert.equal(workdirStateBadgeKind('workdir.match'), 'ok')
  assert.equal(workdirStateBadgeKind('workdir.mismatch'), 'warn')
  assert.equal(workdirStateBadgeKind('workdir.unknown'), 'warn', '读不出给 warn（不给「正常」的绿）')
  assert.equal(workdirStateBadgeKind('workdir.missing'), 'info')
  assert.equal(workdirStateBadgeKind(null), null)
})

test('issue #79：入口判定 —— 只有地址不一致才给「重指向」；只有确实存在的工作副本才允许重新克隆', () => {
  assert.equal(needsWorkdirRelink(workdirFacts({ match: false })), true)
  assert.equal(needsWorkdirRelink(workdirFacts()), false, '已跟随 → 不给多余的按钮')
  assert.equal(needsWorkdirRelink(undefined), false, '非 git 通道不得出现该入口')

  assert.equal(canRecloneWorkdir(workdirFacts()), true)
  assert.equal(canRecloneWorkdir(workdirFacts({ exists: false })), false, '目录都不存在 → 没有「重新克隆」可言')
  assert.equal(canRecloneWorkdir({ error: '读取失败' }), false, '读不出来不得提供破坏性入口')
  assert.equal(canRecloneWorkdir(undefined), false)
})

/* ---------------------------------------------------------------- issue #104 采纳远端历史 */

test('issue #104：canAdoptWorkdir —— 只在工作副本确实存在时给「采纳远端历史」，且不要求 origin 已跟随', () => {
  // 触发路径恰恰是 mismatch：改仓库地址后 origin 仍指旧地址，pull --ff-only 因两条历史不相交失败。
  assert.equal(canAdoptWorkdir(workdirFacts({ match: false })), true, 'mismatch 才是主场景（内部会先 reconcile origin）')
  assert.equal(canAdoptWorkdir(workdirFacts()), true, '已跟随也能用：远端被重写后同样分叉')
  assert.equal(canAdoptWorkdir(workdirFacts({ exists: false })), false, '目录都不存在 → 没有可合并的工作副本（应走首次克隆）')
  assert.equal(canAdoptWorkdir({ error: '读取失败' }), false, '读不出来就不得提供写入口')
  assert.equal(canAdoptWorkdir(undefined), false, '非 git 通道不得出现该入口')
})

test('issue #104 建议 3：workdirBacklog —— 本地领先且远端零快照才算「从没备份过」', () => {
  // 没有工作副本 / 自检失败 / 数字缺一项：一律不猜，不给告警
  assert.equal(workdirBacklog(undefined).kind, 'unknown');
  assert.equal(workdirBacklog({ error: 'git not found' }).kind, 'unknown');
  assert.equal(workdirBacklog({ facts: { ahead: null, remoteSnapshots: null } }).kind, 'unknown');
  assert.equal(workdirBacklog({ facts: { ahead: 3, remoteSnapshots: null } }).kind, 'unknown');
  // 没有未上传提交 → clean（不是告警）
  assert.deepEqual(workdirBacklog({ facts: { ahead: 0, remoteSnapshots: 14 } }), { kind: 'clean', ahead: 0, remoteSnapshots: 14 });
  // 关键现场：本地攒着提交、远端一个快照都没有
  assert.deepEqual(workdirBacklog({ facts: { ahead: 14, remoteSnapshots: 0 } }), { kind: 'never-synced', ahead: 14 });
  // 远端有过快照 ⇒ 只是没推完，语气不同
  assert.deepEqual(workdirBacklog({ facts: { ahead: 3, remoteSnapshots: 5 } }), { kind: 'ahead', ahead: 3, remoteSnapshots: 5 });
});

test('issue #115：pickSyncPrimary —— 只有远端确证零快照才让「推送到远端」当主按钮', () => {
  // 远端确实空（自检给出 0）→ 同步无事可做，第一次备份就是上传
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: 0, remoteSnapshots: 0 } } }, 'git'), 'push');
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: 14, remoteSnapshots: 0 } } }, 'git'), 'push', '本地攒着提交 + 远端零快照同样是首次备份');
  // 远端有快照（哪怕本地领先）→ 回落下行：同步会先合并，不覆盖远端历史
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: 0, remoteSnapshots: 14 } } }, 'git'), 'sync');
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: 3, remoteSnapshots: 5 } } }, 'git'), 'sync');
  // 没有事实（没走 detail 自检 / 自检失败 / 无状态）→ 一律回落下行，绝不把用户推向推送
  assert.equal(pickSyncPrimary(undefined, 'git'), 'sync');
  assert.equal(pickSyncPrimary(null, 'git'), 'sync');
  assert.equal(pickSyncPrimary({ workDir: { error: 'git not found' } }, 'git'), 'sync');
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: null, remoteSnapshots: null } } }, 'git'), 'sync');
  // 非 git 通道没有工作副本自检事实 ⇒ 即使 statusInfo 里带了别人的 workDir 也一律下行
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: 0, remoteSnapshots: 0 } } }, 'webdav'), 'sync');
  assert.equal(pickSyncPrimary({ workDir: { facts: { ahead: 0, remoteSnapshots: 0 } } }, 's3'), 'sync');
});

/* ------------------------------------------------- 首屏通道区骨架（2026-11-19） */

test('首屏骨架：零配置 → 只有「添加通道」行，且不铺任何卡', () => {
  const plan = syncChannelSkeletonPlan({
    form: form({ repoUrl: '   ', webdavUrl: '', s3Endpoint: '', gistId: '' }),
    channel: 'git',
  })
  assert.deepEqual(plan.cards, [], '没配任何通道就不铺卡（骨架不假装有内容）')
  assert.equal(plan.expanded, null)
  assert.equal(plan.addRow, true, '四个通道都没配 → 添加通道行必然出现')
})

test('首屏骨架：git 已配置且是活跃通道 → 一张展开卡 + 添加通道行', () => {
  const plan = syncChannelSkeletonPlan({
    form: form({ channel: 'git', repoUrl: 'https://github.com/u/r.git', webdavUrl: '' }),
    channel: 'git',
  })
  assert.deepEqual(plan.cards, ['git'])
  assert.equal(plan.expanded, 'git', '活跃通道缺省展开（与真实渲染 isChannelExpanded 同一条）')
  assert.equal(plan.addRow, true)
})

test('首屏骨架：git + webdav 都已配置、活跃通道是 webdav → 两张卡只展开 webdav', () => {
  const plan = syncChannelSkeletonPlan({
    form: form({ channel: 'webdav', repoUrl: 'https://github.com/u/r.git', webdavUrl: 'https://dav.example.com/dav' }),
    channel: 'webdav',
  })
  assert.deepEqual(plan.cards, ['git', 'webdav'], '顺序恒为 SYNC_CHANNELS 顺序（与真实渲染一致）')
  assert.equal(plan.expanded, 'webdav', '只有活跃通道那张带展开体（四张全展开会超画布）')
})

test('首屏骨架：活跃通道没配置 → 不展开任何卡（不铺会消失的展开体）', () => {
  const plan = syncChannelSkeletonPlan({
    form: form({ channel: 'webdav', repoUrl: 'https://github.com/u/r.git', webdavUrl: '   ' }),
    channel: 'webdav',
  })
  assert.deepEqual(plan.cards, ['git'])
  assert.equal(plan.expanded, null)
})

test('首屏骨架：四通道全部就绪 → 不再有添加通道行', () => {
  const plan = syncChannelSkeletonPlan({
    form: form({
      channel: 'gist',
      repoUrl: 'https://github.com/u/r.git',
      webdavUrl: 'https://dav.example.com/dav',
      s3Endpoint: 'https://s3.example.com',
      s3Region: 'us-east-1',
      s3Bucket: 'bucket',
      s3AccessKeyId: 'AKID',
      gistId: '0123456789abcdef',
    }),
    channel: 'gist',
  })
  assert.deepEqual(plan.cards, ['git', 'webdav', 's3', 'gist'])
  assert.equal(plan.expanded, 'gist')
  assert.equal(plan.addRow, false, 'AddChannelCard 在零未配置通道时不渲染（channels.length === 0 → null）')
})

test('Git 分支：保存体带 branch（trim；空不落字段），push 体不带 branch', () => {
  const withBranch = form({ gitBranch: '  release  ' })
  const saved = buildSyncConfigBody(withBranch)
  assert.ok(saved !== null)
  assert.equal(saved.transport, 'git')
  assert.equal(saved.branch, 'release', '保存配置时 trim 后携带 branch')
  assert.equal('branch' in buildSyncChannelBody(withBranch), false, 'push 请求体不携带 branch')
  assert.equal('branch' in buildSyncPushBody(withBranch, settings()), false)

  for (const blank of ['', '   ']) {
    const body = buildSyncConfigBody(form({ gitBranch: blank }))
    assert.ok(body !== null)
    assert.equal('branch' in body, false, '留空 = 自动，不落字段')
  }
})

test('Git 分支：非法分支名阻止自动保存（buildSyncConfigBody = null），不伪造保存成功；不影响远端就绪判定', () => {
  const bad = form({ gitBranch: 'feature..branch' })
  assert.equal(buildSyncConfigBody(bad), null, '非法分支名不得发送保存请求')
  assert.equal(channelRemoteReady(bad), true, '通道卡仍按地址就绪，不因草稿分支名抖动')
  assert.deepEqual(validateGitBranchInput('feature..branch'), { ok: false, reason: 'gitBranchInvalid' })
  assert.deepEqual(validateGitBranchInput('  release/1.0  '), { ok: true, value: 'release/1.0' })
})
