/**
 * 统一同步命名空间 · 界面纯逻辑测试（node，无 DOM）。
 *
 * 覆盖：旧单 view / 新 {views:[…]} / map / array 解析、排序/去重/过滤 channel-unconfigured、
 * 未知 mode 降级；行模型（徽标/位置/分支 chip/提示/迁移动作/blocked 原因）；计数文案（null）；
 * 迁移错误归类；Git 分支校验与后端 normalizeGitBranch 同规则。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SYNC_NAMESPACE_CHANNEL_ORDER,
  namespaceBlockedText,
  namespaceCardEnabled,
  namespaceNonceChanged,
  namespaceChannelShort,
  namespaceCountsText,
  namespaceMigrationErrorKind,
  namespaceRowModel,
  parseSyncNamespaceViews,
  validateGitBranchInput,
  type SyncNamespaceText,
  type SyncNamespaceTextKey,
  type SyncNamespaceView,
} from './model.ts'
import { formatBytes } from '../report.ts'

const zh: Partial<Record<SyncNamespaceTextKey, string>> = {
  'channel.git': 'Git 私有仓库',
  'channel.webdav': 'WebDAV 服务器',
  'channel.s3': '对象存储（S3 兼容）',
  'channel.gist': 'GitHub Gist',
  'syncV2.namespace.unknown': '未知',
  'syncV2.namespace.mode.unified': '统一',
  'syncV2.namespace.mode.legacy': '旧位置',
  'syncV2.namespace.mode.unsupported': '不支持',
  'syncV2.namespace.mode.error': '读取失败',
  'syncV2.namespace.branch.auto': '自动',
  'syncV2.namespace.branch.explicit': '已指定',
  'syncV2.namespace.loc.git': '分支 {branch} · {path}',
  'syncV2.namespace.loc.gitNoPath': '分支 {branch}',
  'syncV2.namespace.loc.webdav': '路径 {path}',
  'syncV2.namespace.loc.s3': '前缀 {path}',
  'syncV2.namespace.legacyNoticeShort': '旧数据不会自动删除',
  'syncV2.namespace.legacyNotice': '仍在旧位置，当前继续使用它；旧数据不会自动删除。',
  'syncV2.namespace.legacyLeftover': '旧位置还有不同的 v2 数据',
  'syncV2.namespace.legacyLeftoverTitle': '旧位置还留着一份不同的 v2 数据，不会自动合并或删除。',
  'syncV2.namespace.unsupportedNotice': '当前通道无需迁移，数据位置保持不变。',
  'syncV2.namespace.rowReadFailed': '读取失败，无法确认数据位置。',
  'syncV2.namespace.error.configInvalid': '配置无法读取，请检查通道配置',
  'syncV2.namespace.error.configInvalidTitle': '已配置的通道配置无法读取或未通过校验，请到通道配置检查地址等字段后重试。',
  'syncV2.namespace.rechecking': '正在重新检查…',
  'syncV2.namespace.migrate': '迁移到默认分支',
  'syncV2.namespace.migrateCloud': '迁移到新位置',
  'syncV2.namespace.objectsCount': '{objects} 个对象',
  'syncV2.namespace.objectsUnknown': '对象数未知',
  'syncV2.namespace.bytesUnknown': '大小未知',
  'syncV2.namespace.blocked.branchExplicit': '已指定分支，自动迁移不可用。',
  'syncV2.namespace.blocked.branchExplicitShort': '已指定分支，无法迁移',
  'syncV2.namespace.blocked.targetHasDifferentV2': '默认分支已有一份不同的 v2 数据。',
  'syncV2.namespace.blocked.targetHasDifferentV2Short': '默认分支已有不同数据',
  'syncV2.namespace.blocked.generic': '当前无法迁移，请稍后重试。',
  'syncV2.namespace.blocked.genericShort': '当前无法迁移',
  'syncV2.namespace.mode.unifiedUninitialized': '统一 · 尚无 v2 数据',
  'syncV2.namespace.baselineUnownedHint': '本机有旧 v2 基线，无法确认它属于当前远端',
  'syncV2.namespace.baselineUnownedHintTitle': '完整说明：只重置本机旧基线，远端不动。',
  'syncV2.namespace.resetBaseline': '重新开始…',
}

const t: SyncNamespaceText = (key, params = {}) => {
  const raw = zh[key] ?? key
  return raw.replace(/\{(\w+)\}/g, (_m, name: string) => params[name] ?? `{${name}}`)
}

function view(over: Partial<SyncNamespaceView> & { channel: SyncNamespaceView['channel'] }): SyncNamespaceView {
  return {
    mode: 'unified',
    initialized: true,
    baseline: 'none',
    active: { kind: 'git-branch', label: 'main', branch: 'main', path: 'objects/' },
    target: { kind: 'git-branch', label: 'main', branch: 'main', path: 'objects/' },
    configuredBranch: null,
    legacy: null,
    ...over,
  }
}

test('NS-01 解析旧单 view（带 channel 的载荷）→ 单元素列表', () => {
  const raw = view({ channel: 'git' })
  const parsed = parseSyncNamespaceViews(raw)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0]?.channel, 'git')
  assert.equal(parsed[0]?.mode, 'unified')
  assert.equal(parsed[0]?.target?.path, 'objects/')
})

test('NS-02 解析新 {views:[…]}：按 Git → WebDAV → S3 → Gist 排序并去重', () => {
  assert.deepEqual(SYNC_NAMESPACE_CHANNEL_ORDER, ['git', 'webdav', 's3', 'gist'])
  const s3 = view({
    channel: 's3', mode: 'legacy',
    active: { kind: 's3-prefix', label: 'dsh-config-manager/v2', path: 'dsh-config-manager/v2' },
    target: { kind: 's3-prefix', label: 'dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
    legacy: { present: true, location: { kind: 's3-prefix', label: 'dsh-config-manager/v2', path: 'dsh-config-manager/v2' }, canMigrate: true },
  })
  const git = view({ channel: 'git' })
  const webdav = view({
    channel: 'webdav',
    active: { kind: 'webdav-collection', label: 'https://dav.example.com/dav/dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
    target: { kind: 'webdav-collection', label: 'https://dav.example.com/dav/dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
  })
  const gist = view({ channel: 'gist', mode: 'unsupported', reason: 'channel-unsupported', active: null, target: null })
  const parsed = parseSyncNamespaceViews({ views: [s3, git, gist, webdav, git] })
  assert.deepEqual(parsed.map((v) => v.channel), ['git', 'webdav', 's3', 'gist'], '按固定顺序；重复通道只留首项')
})

test('NS-03 兼容 {views: map}、裸数组；空/缺 views/非法载荷返回空，不崩', () => {
  const git = view({ channel: 'git' })
  const s3 = view({ channel: 's3', active: { kind: 's3-prefix', label: 'p/objects', path: 'p/objects' }, target: null })
  assert.deepEqual(parseSyncNamespaceViews({ views: { s3, git } }).map((v) => v.channel), ['git', 's3'])
  assert.deepEqual(parseSyncNamespaceViews([s3, git]).map((v) => v.channel), ['git', 's3'])
  assert.deepEqual(parseSyncNamespaceViews(null), [])
  assert.deepEqual(parseSyncNamespaceViews(undefined), [])
  assert.deepEqual(parseSyncNamespaceViews({}), [])
  assert.deepEqual(parseSyncNamespaceViews({ views: [] }), [])
  assert.deepEqual(parseSyncNamespaceViews({ views: 'nope' }), [])
  assert.deepEqual(parseSyncNamespaceViews('text'), [])
  assert.deepEqual(parseSyncNamespaceViews({ channel: 'unknown' }), [])
  assert.deepEqual(parseSyncNamespaceViews({ views: [null, 3, {}, { channel: 'nope' }] }), [])
})

test('NS-04 未知 mode 落 error（不冒充统一）；channel-unconfigured 视为未配置、整行过滤', () => {
  const unknownMode = parseSyncNamespaceViews({
    views: [{ channel: 's3', mode: 'brand-new', active: null, target: null, configuredBranch: null, legacy: null }],
  })
  assert.equal(unknownMode.length, 1)
  assert.equal(unknownMode[0]?.mode, 'error')
  assert.equal(unknownMode[0]?.reason, 'invalid-mode')

  const unconfigured = parseSyncNamespaceViews({ views: [{ channel: 'git', mode: 'unsupported', reason: 'channel-unconfigured', active: null, target: null, configuredBranch: null, legacy: null }] })
  assert.deepEqual(unconfigured, [], '未配置通道不出现在数据位置卡')
  const mixed = parseSyncNamespaceViews({
    views: [
      { channel: 'git', mode: 'unsupported', reason: 'channel-unconfigured', active: null, target: null, configuredBranch: null, legacy: null },
      view({ channel: 's3' }),
    ],
  })
  assert.deepEqual(mixed.map((v) => v.channel), ['s3'], '未配置项不拖垮其它通道')
})

test('NS-05 非法位置/legacy 字段被安全归一；configuredBranch 仅接受字符串', () => {
  const parsed = parseSyncNamespaceViews({
    views: [{
      channel: 'webdav',
      mode: 'legacy',
      active: { kind: 'bogus', label: 'x' },
      target: null,
      configuredBranch: 42,
      legacy: { present: true, location: { kind: 'webdav-collection', label: 'https://dav.example.com/dav/v2' }, canMigrate: true },
    }],
  })
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0]?.active, null, '未知 location.kind 不展示')
  assert.equal(parsed[0]?.configuredBranch, null)
  assert.equal(parsed[0]?.legacy?.location.label, 'https://dav.example.com/dav/v2')
})

test('NS-06 Git 统一行：位置、自动/已指定 chip、徽标与无迁移动作', () => {
  const auto = namespaceRowModel(view({ channel: 'git' }), t)
  assert.equal(auto.channelShort, 'Git')
  assert.equal(auto.channelNameKey, 'channel.git')
  assert.equal(auto.badgeKey, 'syncV2.namespace.mode.unified')
  assert.equal(auto.badgeKind, 'ok')
  assert.equal(auto.tone, 'normal')
  assert.equal(auto.location, '分支 main · objects/')
  assert.equal(auto.branchChip, 'auto')
  assert.equal(auto.branchChipKey, 'syncV2.namespace.branch.auto')
  assert.equal(auto.branchChipTitleKey, 'syncV2.namespace.branch.autoTitle')
  assert.equal(auto.hint, null)
  assert.equal(auto.action.kind, 'none')

  const explicit = namespaceRowModel(view({ channel: 'git', configuredBranch: 'release' }), t)
  assert.equal(explicit.branchChip, 'explicit')
  assert.equal(explicit.branchChipKey, 'syncV2.namespace.branch.explicit')
  assert.equal(explicit.branchChipTitleKey, 'syncV2.namespace.branch.explicitTitle')

  const noPath = namespaceRowModel(view({
    channel: 'git',
    active: { kind: 'git-branch', label: 'main', branch: 'main' },
    target: { kind: 'git-branch', label: 'main', branch: 'main' },
  }), t)
  assert.equal(noPath.location, '分支 main')
})

test('NS-07 Git 旧位置：可迁移 → 短提示 + 迁移到默认分支；不可迁移 → 禁用 + blocked 精简原因与完整 title', () => {
  const legacyLocation = { kind: 'git-branch' as const, label: 'dsh-sync-v2', branch: 'dsh-sync-v2', path: 'objects/' }
  const legacy = namespaceRowModel(view({
    channel: 'git', mode: 'legacy',
    active: legacyLocation, target: { kind: 'git-branch', label: 'main', branch: 'main', path: 'objects/' },
    legacy: { present: true, location: legacyLocation, canMigrate: true },
  }), t)
  assert.equal(legacy.tone, 'warn')
  assert.equal(legacy.badgeKey, 'syncV2.namespace.mode.legacy')
  assert.equal(legacy.badgeKind, 'warn')
  assert.equal(legacy.location, '分支 dsh-sync-v2 · objects/')
  assert.equal(legacy.hint, '旧数据不会自动删除')
  assert.equal(legacy.hintTitle, '仍在旧位置，当前继续使用它；旧数据不会自动删除。')
  assert.deepEqual(legacy.action, { kind: 'migrate', labelKey: 'syncV2.namespace.migrate', title: '仍在旧位置，当前继续使用它；旧数据不会自动删除。' })
  assert.equal(legacy.branchChip, null, 'legacy 态不显示 自动/已指定 chip（由提示与 blocked 文案说明）')

  const blocked = namespaceRowModel(view({
    channel: 'git', mode: 'legacy',
    active: legacyLocation, configuredBranch: 'release',
    legacy: { present: true, location: legacyLocation, canMigrate: false, reason: 'branch-explicit' },
  }), t)
  assert.equal(blocked.hint, '已指定分支，无法迁移')
  assert.equal(blocked.hintTitle, '已指定分支，自动迁移不可用。')
  assert.deepEqual(blocked.action, { kind: 'blocked', labelKey: 'syncV2.namespace.migrate', title: '已指定分支，自动迁移不可用。' })

  const unknownReason = namespaceRowModel(view({
    channel: 'git', mode: 'legacy',
    legacy: { present: true, location: legacyLocation, canMigrate: false, reason: 'mystery-code' },
  }), t)
  assert.equal(unknownReason.hint, '当前无法迁移')
  assert.equal(unknownReason.hintTitle, '当前无法迁移，请稍后重试。')
})

test('NS-08 WebDAV/S3 行按 kind/path 渲染路径/前缀；旧位置用「迁移到新位置」', () => {
  const webdav = namespaceRowModel(view({
    channel: 'webdav',
    active: { kind: 'webdav-collection', label: 'https://dav.example.com/dav/dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
    target: { kind: 'webdav-collection', label: 'https://dav.example.com/dav/dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
  }), t)
  assert.equal(webdav.location, '路径 dsh-config-manager/objects')
  assert.equal(webdav.action.kind, 'none')
  assert.equal(webdav.channelShort, 'WebDAV')

  const s3Legacy = namespaceRowModel(view({
    channel: 's3', mode: 'legacy',
    active: { kind: 's3-prefix', label: 'dsh-config-manager/v2', path: 'dsh-config-manager/v2' },
    target: { kind: 's3-prefix', label: 'dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
    legacy: { present: true, location: { kind: 's3-prefix', label: 'dsh-config-manager/v2', path: 'dsh-config-manager/v2' }, canMigrate: true },
  }), t)
  assert.equal(s3Legacy.channelShort, 'S3')
  assert.equal(s3Legacy.location, '前缀 dsh-config-manager/v2')
  assert.equal(s3Legacy.action.kind, 'migrate')
  assert.equal(s3Legacy.action.kind === 'migrate' ? s3Legacy.action.labelKey : '', 'syncV2.namespace.migrateCloud')
  assert.equal(s3Legacy.hint, '旧数据不会自动删除')

  const missingPath = namespaceRowModel(view({
    channel: 'webdav',
    active: { kind: 'webdav-collection', label: 'https://dav.example.com/dav/v2' },
    target: null,
  }), t)
  assert.equal(missingPath.location, '路径 https://dav.example.com/dav/v2', '缺 path 时以 label 兜底（不含凭据由后端保证）')
  assert.equal(namespaceChannelShort('webdav'), 'WebDAV')
  assert.equal(namespaceChannelShort('s3'), 'S3')
})

test('NS-09 统一 + 旧位置残留：warn 提示但无按钮；重复副本（already-unified）不报残留；Gist 不支持、error 行无按钮', () => {
  const legacyLocation = { kind: 's3-prefix' as const, label: 'dsh-config-manager/v2', path: 'dsh-config-manager/v2' }
  const leftover = namespaceRowModel(view({
    channel: 's3', mode: 'unified',
    active: { kind: 's3-prefix', label: 'dsh-config-manager/objects', path: 'dsh-config-manager/objects' },
    legacy: { present: true, location: legacyLocation, canMigrate: false, reason: 'target-has-different-v2' },
  }), t)
  assert.equal(leftover.badgeKey, 'syncV2.namespace.mode.unified')
  assert.equal(leftover.tone, 'warn')
  assert.equal(leftover.hint, '旧位置还有不同的 v2 数据')
  assert.equal(leftover.hintTitle, '旧位置还留着一份不同的 v2 数据，不会自动合并或删除。')
  assert.equal(leftover.action.kind, 'none')

  const same = namespaceRowModel(view({
    channel: 's3', mode: 'unified',
    legacy: { present: true, location: legacyLocation, canMigrate: false, reason: 'already-unified' },
  }), t)
  assert.equal(same.hint, null)
  assert.equal(same.action.kind, 'none')

  const gist = namespaceRowModel(view({ channel: 'gist', mode: 'unsupported', reason: 'channel-unsupported', active: null, target: null }), t)
  assert.equal(gist.badgeKey, 'syncV2.namespace.mode.unsupported')
  assert.equal(gist.badgeKind, 'neutral')
  assert.equal(gist.location, '未知')
  assert.equal(gist.hint, '当前通道无需迁移，数据位置保持不变。')
  assert.equal(gist.action.kind, 'none')

  const failed = namespaceRowModel(view({ channel: 'webdav', mode: 'error', reason: 'probe-failed', active: null, target: null }), t)
  assert.equal(failed.badgeKey, 'syncV2.namespace.mode.error')
  assert.equal(failed.badgeKind, 'error')
  assert.equal(failed.tone, 'error')
  assert.equal(failed.hint, '读取失败，无法确认数据位置。')
  assert.equal(failed.action.kind, 'none')
})

test('NS-10 blocked 机器码映射：已知码取专属文案、未知码兜底通用；short/full 两档', () => {
  assert.equal(namespaceBlockedText('branch-explicit', t), '已指定分支，自动迁移不可用。')
  assert.equal(namespaceBlockedText('branch-explicit', t, 'short'), '已指定分支，无法迁移')
  assert.equal(namespaceBlockedText('target-has-different-v2', t), '默认分支已有一份不同的 v2 数据。')
  assert.equal(namespaceBlockedText('target-has-different-v2', t, 'short'), '默认分支已有不同数据')
  assert.equal(namespaceBlockedText('weird-code', t), '当前无法迁移，请稍后重试。')
  assert.equal(namespaceBlockedText('weird-code', t, 'short'), '当前无法迁移')
  assert.equal(namespaceBlockedText(undefined, t), '当前无法迁移，请稍后重试。')
})

test('NS-11 计数文案：数字/未知组合，0 是有效值不是未知', () => {
  assert.equal(namespaceCountsText(34, 8.4 * 1024 * 1024, t, formatBytes), `34 个对象 · ${formatBytes(8.4 * 1024 * 1024)}`)
  assert.equal(namespaceCountsText(null, 1024, t, formatBytes), `对象数未知 · ${formatBytes(1024)}`)
  assert.equal(namespaceCountsText(12, null, t, formatBytes), '12 个对象 · 大小未知')
  assert.equal(namespaceCountsText(null, null, t, formatBytes), '未知')
  assert.equal(namespaceCountsText(0, 0, t, formatBytes), '0 个对象 · 0 B')
  assert.equal(namespaceCountsText(undefined, undefined, t, formatBytes), '未知')
})

test('NS-12 迁移错误归类：plan-changed / migration-blocked / channel-unsupported / channel-unconfigured / 其它', () => {
  assert.equal(namespaceMigrationErrorKind({ available: false, reason: 'invalid-request', detail: 'plan-changed' }), 'plan-changed')
  assert.equal(namespaceMigrationErrorKind({ available: false, reason: 'state-unreadable', detail: 'migration-blocked' }), 'blocked')
  assert.equal(namespaceMigrationErrorKind({ available: false, reason: 'invalid-request', detail: 'channel-unsupported' }), 'unsupported')
  assert.equal(namespaceMigrationErrorKind({ available: false, reason: 'invalid-request', detail: 'channel-unconfigured' }), 'unconfigured')
  assert.equal(namespaceMigrationErrorKind({ status: 409, message: 'HTTP 409 plan-changed' }), 'plan-changed')
  assert.equal(namespaceMigrationErrorKind(new Error('boom')), 'other')
  assert.equal(namespaceMigrationErrorKind(null), 'other')
  assert.equal(namespaceMigrationErrorKind('x'), 'other')
})

test('NS-13 Git 分支校验与后端 normalizeGitBranch 同规则', () => {
  assert.deepEqual(validateGitBranchInput(undefined), { ok: true, value: '' })
  assert.deepEqual(validateGitBranchInput(null), { ok: true, value: '' })
  assert.deepEqual(validateGitBranchInput(''), { ok: true, value: '' })
  assert.deepEqual(validateGitBranchInput('   '), { ok: true, value: '' })
  assert.deepEqual(validateGitBranchInput('  main  '), { ok: true, value: 'main' })
  assert.deepEqual(validateGitBranchInput('release'), { ok: true, value: 'release' })
  assert.deepEqual(validateGitBranchInput('release/2026.12'), { ok: true, value: 'release/2026.12' })
  assert.deepEqual(validateGitBranchInput('v1.0'), { ok: true, value: 'v1.0' })
  for (const bad of [
    '-main', '@', 'a b', 'a..b', 'a@{b', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b',
    '.hidden', 'a/.hidden', 'a/b.lock', 'a/', 'a.', 'a//b', '..', 'a/./b', 'a\u0001b', 'x'.repeat(201),
  ]) {
    assert.deepEqual(validateGitBranchInput(bad), { ok: false, reason: 'gitBranchInvalid' }, `应判非法：${JSON.stringify(bad)}`)
  }
  assert.deepEqual(validateGitBranchInput(42), { ok: false, reason: 'gitBranchInvalid' })
})

test('NS-14 mode:error 的原因映射：config-invalid 给专属精简提示与完整 title；probe-failed/未知码走通用读取失败；config-invalid 行不被过滤', () => {
  const configInvalid = namespaceRowModel(view({ channel: 'git', mode: 'error', reason: 'config-invalid', active: null, target: null, configuredBranch: null, legacy: null }), t)
  assert.equal(configInvalid.badgeKey, 'syncV2.namespace.mode.error')
  assert.equal(configInvalid.badgeKind, 'error')
  assert.equal(configInvalid.tone, 'error')
  assert.equal(configInvalid.hint, '配置无法读取，请检查通道配置')
  assert.equal(configInvalid.hintTitle, '已配置的通道配置无法读取或未通过校验，请到通道配置检查地址等字段后重试。')
  assert.equal(configInvalid.action.kind, 'none')
  assert.equal(/config-invalid/.test(`${configInvalid.hint} ${configInvalid.hintTitle}`), false, '不得渲染裸机器码')

  const probeFailed = namespaceRowModel(view({ channel: 'webdav', mode: 'error', reason: 'probe-failed', active: null, target: null, legacy: null }), t)
  assert.equal(probeFailed.hint, '读取失败，无法确认数据位置。')
  assert.equal(probeFailed.hintTitle, '读取失败，无法确认数据位置。')
  const unknown = namespaceRowModel(view({ channel: 's3', mode: 'error', reason: 'mystery-error', active: null, target: null, legacy: null }), t)
  assert.equal(unknown.hint, '读取失败，无法确认数据位置。')
  assert.equal(unknown.hintTitle, '读取失败，无法确认数据位置。')

  // 解析层：config-invalid 行保留（与其它通道共存）；只有 channel-unconfigured 才过滤
  const parsed = parseSyncNamespaceViews({
    views: [
      { channel: 'git', mode: 'error', reason: 'config-invalid', active: null, target: null, configuredBranch: null, legacy: null },
      { channel: 'webdav', mode: 'unified', active: { kind: 'webdav-collection', label: 'x', path: 'x/objects' }, target: { kind: 'webdav-collection', label: 'x', path: 'x/objects' }, configuredBranch: null, legacy: null },
      { channel: 's3', mode: 'unsupported', reason: 'channel-unconfigured', active: null, target: null, configuredBranch: null, legacy: null },
    ],
  })
  assert.deepEqual(parsed.map((v) => v.channel), ['git', 'webdav'], 'config-invalid 行不得被静默过滤；channel-unconfigured 才视为未配置')
  assert.equal(parsed[0]?.mode, 'error')
  assert.equal(parsed[0]?.reason, 'config-invalid')
})

test('NS-15 数据位置卡启用判定：configured 或 configIssues 非空即启用（单通道 config-invalid 不再整卡静默）；缺省/空/非法不启用', () => {
  const issue = { code: 'repo-url-invalid', channel: 'git', message: 'repoUrl rejected: https://127.0.0.1/private.git' }
  assert.equal(namespaceCardEnabled({ configured: false, configIssues: [issue] }), true, 'configured:false + configIssues 非空 → 启用（渲染 config-invalid 行）')
  assert.equal(namespaceCardEnabled({ configured: true, configIssues: [] }), true)
  assert.equal(namespaceCardEnabled({ configured: true }), true, '旧宿主无 configIssues 字段仍按 configured')
  assert.equal(namespaceCardEnabled({ configured: false, configIssues: [] }), false)
  assert.equal(namespaceCardEnabled({ configured: false }), false)
  assert.equal(namespaceCardEnabled({}), false)
  assert.equal(namespaceCardEnabled(null), false)
  assert.equal(namespaceCardEnabled(undefined), false)
  // 非数组/脏值不误启用；结果与 message 内容无关（只看是否为非空列表）
  assert.equal(namespaceCardEnabled({ configured: false, configIssues: null }), false)
  assert.equal(namespaceCardEnabled({ configured: false, configIssues: 'not-array' as unknown as readonly unknown[] }), false)
  assert.equal(namespaceCardEnabled({ configured: false, configIssues: [null, 3, issue] }), true)
})

test('NS-16 initialized/baseline 解析兜底 + 尚无 v2 数据徽标 + 仅 unowned&&initialized=false 出重置入口', () => {
  // 旧响应缺字段：initialized 缺省 true、baseline 缺省 none（不误报未初始化/unowned）
  const legacy = parseSyncNamespaceViews({ channel: 'git', mode: 'unified', active: { kind: 'git-branch', label: 'main' }, target: null, configuredBranch: null, legacy: null })
  assert.equal(legacy.length, 1)
  assert.equal(legacy[0]!.initialized, true)
  assert.equal(legacy[0]!.baseline, 'none')
  const unknown = parseSyncNamespaceViews({ views: [{ channel: 'git', mode: 'unified', initialized: 'x', baseline: 'weird' }] })
  assert.equal(unknown[0]!.initialized, true)
  assert.equal(unknown[0]!.baseline, 'none')
  const parsed = parseSyncNamespaceViews({ views: [{ channel: 'git', mode: 'unified', initialized: false, baseline: 'unowned' }] })
  assert.equal(parsed[0]!.initialized, false)
  assert.equal(parsed[0]!.baseline, 'unowned')

  // unified + initialized:false → 「统一 · 尚无 v2 数据」，不再是误导的已统一文案
  const noData = namespaceRowModel(view({ channel: 'git', initialized: false }), t)
  assert.equal(noData.badgeKey, 'syncV2.namespace.mode.unifiedUninitialized')
  assert.equal(noData.action.kind, 'none')
  // initialized:true 不出「尚无 v2 数据」
  assert.equal(namespaceRowModel(view({ channel: 'git' }), t).badgeKey, 'syncV2.namespace.mode.unified')

  // 仅 initialized:false && baseline:'unowned' 出提示 + 重置入口
  const unowned = namespaceRowModel(view({ channel: 'git', initialized: false, baseline: 'unowned' }), t)
  assert.equal(unowned.action.kind, 'reset-baseline')
  assert.equal(unowned.tone, 'warn')
  assert.ok(unowned.hint !== null && unowned.hint.includes('无法确认'))
  assert.equal(unowned.badgeKey, 'syncV2.namespace.mode.unifiedUninitialized')
  // 其它组合不出重置入口
  for (const baseline of ['matched', 'none', 'unowned'] as const) {
    for (const initialized of [true, false] as const) {
      const row = namespaceRowModel(view({ channel: 'git', initialized, baseline }), t)
      assert.equal(row.action.kind === 'reset-baseline', initialized === false && baseline === 'unowned')
    }
  }
  // 同 origin remote-vanished（initialized:true, baseline:matched）同样不提供重置入口
  const vanished = namespaceRowModel(view({ channel: 'git', initialized: true, baseline: 'matched', mode: 'legacy', legacy: { present: true, location: { kind: 'git-branch', label: 'main' }, canMigrate: false, reason: 'remote-vanished' } }), t)
  assert.notEqual(vanished.action.kind, 'reset-baseline')
  // unified + initialized:false + legacy.canMigrate 仍优先给重置入口（不误给迁移）
  const both = namespaceRowModel(view({ channel: 'git', initialized: false, baseline: 'unowned', legacy: { present: true, location: { kind: 'git-branch', label: 'main' }, canMigrate: true } }), t)
  assert.equal(both.action.kind, 'reset-baseline')
})
test('NS-17 成功同步显式刷新 token：仅 enabled 且 refreshNonce 变化才触发重读（不看上升沿/不看在途）', () => {
  assert.equal(namespaceNonceChanged(0, 1, true), true)
  assert.equal(namespaceNonceChanged(undefined, 1, true), true)
  assert.equal(namespaceNonceChanged(1, 1, true), false)
  assert.equal(namespaceNonceChanged(0, 1, false), false)
  assert.equal(namespaceNonceChanged(0, undefined, true), false)
  assert.equal(namespaceNonceChanged(undefined, undefined, true), false)
})
