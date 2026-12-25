/**
 * backup-schedule 纯函数测试：草稿校验 / 状态映射 / 脏判定 / 运行摘要。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  allBackupPrimarySectionIds,
  backupDraftDirty,
  backupRunBadgeKind,
  backupRunOutcome,
  backupRunSummary,
  backupScheduleSectionsCatalog,
  backupSectionsEquals,
  backupTreeGroupState,
  backupTreeSectionState,
  buildBackupAreaTree,
  combineTreeCheckStates,
  PLUGIN_TREE_CHILD_SECTIONS,
  defaultBackupSelectableSections,
  isBackupTreeUnitChecked,
  normalizeRetentionPolicy,
  retentionPolicyEquals,
  toggleBackupSection,
  toggleBackupTreeUnits,
  validateBackupScheduleDraft,
  type BackupScheduleStatus,
} from './backup-schedule.ts'

test('validateBackupScheduleDraft：合法草稿通过（4 档位全过）', () => {
  for (const interval of ['6h', '12h', '24h', '7d'] as const) {
    const r = validateBackupScheduleDraft({ enabled: true, interval })
    assert.deepEqual(r, { ok: true, value: { enabled: true, interval } })
  }
})

test('validateBackupScheduleDraft：custom 档要求合法 customSchedule（P0-⑤）', () => {
  const ok = validateBackupScheduleDraft({
    enabled: true, interval: 'custom',
    customSchedule: { dayOfWeek: 1, hour: 3, minute: 30 },
  })
  assert.deepEqual(ok, {
    ok: true,
    value: { enabled: true, interval: 'custom', customSchedule: { dayOfWeek: 1, hour: 3, minute: 30 } },
  })
  // 缺 customSchedule → 拒绝
  const missing = validateBackupScheduleDraft({ enabled: true, interval: 'custom' })
  assert.equal(missing.ok, false)
  // 非法值域（hour 25 / dayOfWeek 7 / minute -1）→ 拒绝
  for (const bad of [
    { dayOfWeek: 1, hour: 25, minute: 0 },
    { dayOfWeek: 7, hour: 3, minute: 0 },
    { dayOfWeek: 0, hour: 3, minute: -1 },
  ]) {
    const r = validateBackupScheduleDraft({ enabled: true, interval: 'custom', customSchedule: bad })
    assert.equal(r.ok, false, `应拒绝非法 customSchedule: ${JSON.stringify(bad)}`)
  }
})

test('backupDraftDirty：custom 档按周档字段比对（P0-⑤）', () => {
  const saved: BackupScheduleStatus = {
    enabled: true, interval: 'custom',
    customSchedule: { dayOfWeek: 1, hour: 3, minute: 30 },
    startupMinIntervalMs: 3600000, consecutiveFailures: 0,
  }
  assert.equal(
    backupDraftDirty({ enabled: true, interval: 'custom', customSchedule: { dayOfWeek: 1, hour: 3, minute: 30 } }, saved),
    false,
  )
  assert.equal(
    backupDraftDirty({ enabled: true, interval: 'custom', customSchedule: { dayOfWeek: 2, hour: 3, minute: 30 } }, saved),
    true,
    '周几不同 = 有修改',
  )
  assert.equal(
    backupDraftDirty({ enabled: true, interval: 'custom', customSchedule: { dayOfWeek: 1, hour: 4, minute: 0 } }, saved),
    true,
    '时刻不同 = 有修改',
  )
  // saved 无 customSchedule（旧配置）而草稿有 → 有修改
  const legacy: BackupScheduleStatus = { enabled: true, interval: 'custom', startupMinIntervalMs: 3600000, consecutiveFailures: 0 }
  assert.equal(
    backupDraftDirty({ enabled: true, interval: 'custom', customSchedule: { dayOfWeek: 1, hour: 3, minute: 30 } }, legacy),
    true,
  )
})

test('validateBackupScheduleDraft：非法 interval 拒绝', () => {
  const r = validateBackupScheduleDraft({ enabled: true, interval: '1h' as never })
  assert.equal(r.ok, false)
  if (!r.ok) assert.match(r.error, /interval/)
})

test('backupRunBadgeKind：状态 → 语义 kind', () => {
  assert.equal(backupRunBadgeKind('success'), 'ok')
  assert.equal(backupRunBadgeKind('failed'), 'error')
  assert.equal(backupRunBadgeKind('skipped'), 'info')
  assert.equal(backupRunBadgeKind(undefined), 'info')
})

test('backupDraftDirty：与已保存配置比对（未保存修改判定）', () => {
  const saved: BackupScheduleStatus = { enabled: true, interval: '24h', startupMinIntervalMs: 3600000, consecutiveFailures: 0 }
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h' }, saved), false)
  assert.equal(backupDraftDirty({ enabled: false, interval: '24h' }, saved), true)
  assert.equal(backupDraftDirty({ enabled: true, interval: '6h' }, saved), true)
  // 尚未加载配置（null）时视为有修改（按钮可点但保存会先拒绝？——由组件层决定，这里仅语义）
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h' }, null), true)
})

test('backupRunSummary：成功摘要（zip/大小保留，无错误）', () => {
  const s = backupRunSummary({ status: 'success', zip: 'dsh-config-20260823-120000-abc.zip', sizeBytes: 1024, consecutiveFailures: 0 })
  assert.deepEqual(s, { status: 'success', zip: 'dsh-config-20260823-120000-abc.zip', sizeBytes: 1024, skipReason: null, error: null })
})

test('backupRunSummary：跳过/失败摘要（reason/error 透传）', () => {
  const skipped = backupRunSummary({ status: 'skipped', skipReason: 'running', consecutiveFailures: 0 })
  assert.deepEqual(skipped, { status: 'skipped', zip: null, sizeBytes: null, skipReason: 'running', error: null })
  const failed = backupRunSummary({ status: 'failed', error: 'boom', consecutiveFailures: 2 })
  assert.deepEqual(failed, { status: 'failed', zip: null, sizeBytes: null, skipReason: null, error: 'boom' })
})

/* ---------------- m-retention：保留策略进草稿校验 / 脏判定 ---------------- */

test('m-retention：草稿带合法 retention 时透传（host 侧落盘依据）', () => {
  const r = validateBackupScheduleDraft({
    enabled: true, interval: '24h',
    retention: { keepLast: 5, keepMonthly: 12, keepYearly: 2, keepDays: 7 },
  })
  assert.deepEqual(r, {
    ok: true,
    value: { enabled: true, interval: '24h', retention: { keepLast: 5, keepMonthly: 12, keepYearly: 2, keepDays: 7 } },
  }, '年龄档随草稿透传（host 落盘依据）')
})

test('m-retention：草稿不带 retention 时字段缺席（向后兼容旧前端/旧 body）', () => {
  const r = validateBackupScheduleDraft({ enabled: false, interval: '6h' })
  assert.equal(r.ok, true)
  if (r.ok) {
    assert.equal('retention' in r.value, false, '未提供即不写入（宿主保留既有值）')
  }
})

test('m-retention：非法 retention 一律拒绝并注明字段（不静默回退）', () => {
  const bads: unknown[] = [
    { keepLast: -1, keepMonthly: 0, keepYearly: 0 },
    { keepLast: 1.5, keepMonthly: 0, keepYearly: 0 },
    { keepLast: 1, keepMonthly: 0 },
    { keepLast: '3', keepMonthly: 0, keepYearly: 0 },
    { keepLast: 99999, keepMonthly: 0, keepYearly: 0 },
    { keepLast: 1, keepMonthly: 0, keepYearly: 0, keepDays: -1 },
    { keepLast: 1, keepMonthly: 0, keepYearly: 0, keepDays: 99999 },
  ]
  for (const retention of bads) {
    const r = validateBackupScheduleDraft({ enabled: true, interval: '24h', retention })
    assert.equal(r.ok, false, `应拒绝非法 retention: ${JSON.stringify(retention)}`)
    if (!r.ok) assert.match(r.error, /retention invalid/, '错误文案应指明是 retention 校验失败')
  }
})

test('m-retention：normalizeRetentionPolicy 补齐缺省（宿主未返回/字段缺失）', () => {
  assert.deepEqual(normalizeRetentionPolicy(undefined), { keepLast: 10, keepMonthly: 0, keepYearly: 0, keepDays: 0 })
  assert.deepEqual(normalizeRetentionPolicy({ keepLast: 3 }), { keepLast: 3, keepMonthly: 0, keepYearly: 0, keepDays: 0 })
  // 旧持久化配置没有 keepDays：补齐 0（关闭），不得变成 undefined 漂进请求体
  assert.deepEqual(
    normalizeRetentionPolicy({ keepLast: 3, keepMonthly: 0, keepYearly: 0, keepDays: 14 }).keepDays,
    14,
  )
  assert.deepEqual(
    normalizeRetentionPolicy({ keepMonthly: 6 }),
    { keepLast: 10, keepMonthly: 6, keepYearly: 0, keepDays: 0 },
    '缺字段用缺省值补齐，绝不产出 undefined',
  )
})

test('m-retention：retentionPolicyEquals 把 undefined 视为缺省（避免伪脏）', () => {
  assert.equal(retentionPolicyEquals(undefined, undefined), true)
  assert.equal(
    retentionPolicyEquals(undefined, { keepLast: 10, keepMonthly: 0, keepYearly: 0 }),
    true,
    'undefined 与显式缺省值等价',
  )
  assert.equal(retentionPolicyEquals({ keepLast: 10, keepMonthly: 0, keepYearly: 0 }, { keepLast: 10, keepMonthly: 1, keepYearly: 0 }), false)
})

test('m-retention：backupDraftDirty 把策略改动算作未保存修改', () => {
  const saved: BackupScheduleStatus = {
    enabled: true, interval: '24h', startupMinIntervalMs: 3600000, consecutiveFailures: 0,
    retention: { keepLast: 10, keepMonthly: 0, keepYearly: 0 },
  }
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h', retention: { keepLast: 10, keepMonthly: 0, keepYearly: 0 } }, saved), false)
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h', retention: { keepLast: 10, keepMonthly: 6, keepYearly: 0 } }, saved), true, '加月度分层 = 有修改')
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h', retention: { keepLast: 3, keepMonthly: 0, keepYearly: 0 } }, saved), true, '改最近保留数 = 有修改')
  // 旧宿主未返回 retention 时：缺省草稿不应被误判为脏
  const legacy: BackupScheduleStatus = { enabled: true, interval: '24h', startupMinIntervalMs: 3600000, consecutiveFailures: 0 }
  assert.equal(
    backupDraftDirty({ enabled: true, interval: '24h', retention: { keepLast: 10, keepMonthly: 0, keepYearly: 0 } }, legacy),
    false,
    '未经改动的缺省策略不算脏（旧宿主兼容）',
  )
})

/* ---------------- issue #43：立即备份结果的提示语义（不得假报成功） ---------------- */

test('issue #43：success → ok 通道（唯一可报成功的状态）', () => {
  assert.deepEqual(
    backupRunOutcome({ status: 'success', zip: 'a.zip', sizeBytes: 1, consecutiveFailures: 0 }),
    { kind: 'ok' },
  )
})

test('issue #43：disabled（定时备份未启用）→ skipped 通道 + 结构化 reason', () => {
  // 上报场景：宿主返回 {status:'skipped', skipReason:'disabled'}，旧客户端无条件 toast.ok('备份完成')
  assert.deepEqual(
    backupRunOutcome({ status: 'skipped', skipReason: 'disabled', consecutiveFailures: 0 }),
    { kind: 'skipped', reason: 'disabled' },
  )
})

test('issue #43：已知 skipReason token 各自映射（running / conflict / locked 语义不同）', () => {
  const cases: [string, string][] = [
    ['running', 'running'],
    ['conflict', 'conflict'],
    ['mutation-locked', 'locked'],
    // 锁相关四类分档（宿主 lockSkipToken）：此前全部落成 'mutation-locked'，
    // 于是 locks 目录为空时界面也说「环境锁被占用」，把排查方向带偏（真机 issue）。
    ['mutation-lock-stale', 'lock-stale'],
    ['mutation-lock-unavailable', 'lock-unavailable'],
    ['mutation-safe-mode', 'safe-mode'],
  ]
  for (const [token, expected] of cases) {
    assert.deepEqual(
      backupRunOutcome({ status: 'skipped', skipReason: token, consecutiveFailures: 0 }),
      { kind: 'skipped', reason: expected },
      token + ' → ' + expected,
    )
  }
})

test('issue #43：未知 skipReason 归一为 other（不把机器 token 摆给用户，也不当作成功）', () => {
  // PR #44（外部贡献者）意见：未知原因应给本地化的通用说明，而不是原样回传裸 token
  assert.deepEqual(
    backupRunOutcome({ status: 'skipped', skipReason: 'weird-future-token', consecutiveFailures: 0 }),
    { kind: 'skipped', reason: 'other' },
  )
  assert.deepEqual(
    backupRunOutcome({ status: 'skipped', consecutiveFailures: 0 }),
    { kind: 'skipped', reason: 'other' },
  )
})

test('issue #43：failed → error 通道（带宿主错误文本；缺失则 null）', () => {
  assert.deepEqual(
    backupRunOutcome({ status: 'failed', error: 'boom', consecutiveFailures: 3 }),
    { kind: 'error', message: 'boom' },
  )
  assert.deepEqual(
    backupRunOutcome({ status: 'failed', consecutiveFailures: 3 }),
    { kind: 'error', message: null },
  )
  // 空串 / 全空白同样回退（PR #44 意见：否则壳层会渲染出「备份失败：」这种半截提示）
  assert.deepEqual(
    backupRunOutcome({ status: 'failed', error: '', consecutiveFailures: 3 }),
    { kind: 'error', message: null },
  )
  assert.deepEqual(
    backupRunOutcome({ status: 'failed', error: '   ', consecutiveFailures: 3 }),
    { kind: 'error', message: null },
  )
})

test('issue #43：未知 status 落 error（fail-safe：绝不宣称成功）', () => {
  const weird = { status: 'weird', consecutiveFailures: 0 } as unknown as Parameters<typeof backupRunOutcome>[0]
  assert.deepEqual(backupRunOutcome(weird), { kind: 'error', message: null })
})

/* ---------------- 自定义定时备份分区 ---------------- */

test('validateBackupScheduleDraft：自定义 sections 与 sessionsLimit 校验', () => {
  // 合法子集：按 SECTION_IDS 顺序去重归一化
  const ok = validateBackupScheduleDraft({
    enabled: true,
    interval: '24h',
    sections: ['mcp', 'settings', 'mcp'],
  })
  assert.deepEqual(ok, {
    ok: true,
    value: { enabled: true, interval: '24h', sections: ['settings', 'mcp'] },
  })

  // sessions + attachments + sessionsLimit 合法
  const withSessions = validateBackupScheduleDraft({
    enabled: true,
    interval: '24h',
    sections: ['sessions', 'attachments'],
    sessionsLimit: 20,
  })
  assert.deepEqual(withSessions, {
    ok: true,
    value: { enabled: true, interval: '24h', sections: ['sessions', 'attachments'], sessionsLimit: 20 },
  })

  // 空数组拒绝
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: [] }).ok, false)
  // secrets 拒绝（安全不变量）
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: ['settings', 'secrets'] }).ok, false)
  // 未知分区拒绝
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: ['settings', 'bogus'] }).ok, false)
  // 孤立 attachments（不含 sessions）拒绝
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: ['settings', 'attachments'] }).ok, false)
  // sessionsLimit 越界 / 非整数拒绝
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: ['sessions'], sessionsLimit: 0 }).ok, false)
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: ['sessions'], sessionsLimit: 10001 }).ok, false)
  assert.equal(validateBackupScheduleDraft({ enabled: true, interval: '24h', sections: ['sessions'], sessionsLimit: 1.5 }).ok, false)
})

test('toggleBackupSection：取消 sessions 自动联动移除 attachments；无 sessions 时拒勾 attachments', () => {
  const withoutSessions = toggleBackupSection(['settings'], 'attachments', true)
  assert.deepEqual(withoutSessions, ['settings'])

  const withBoth = toggleBackupSection(['settings', 'sessions'], 'attachments', true)
  assert.deepEqual(withBoth, ['settings', 'sessions', 'attachments'])

  const afterUncheckSessions = toggleBackupSection(withBoth, 'sessions', false)
  assert.deepEqual(afterUncheckSessions, ['settings'])
})

test('backupScheduleSectionsCatalog：不含 secrets，且 attachments 不作为独立主行', () => {
  const groups = backupScheduleSectionsCatalog()
  const ids = groups.flatMap((g) => g.categories.map((c) => c.id))
  assert.equal(ids.includes('secrets'), false)
  assert.equal(ids.includes('attachments'), false)
  assert.ok(ids.includes('sessions'))
  assert.ok(ids.includes('settings'))
  assert.deepEqual(ids.sort(), [...allBackupPrimarySectionIds()].sort())
  assert.ok(defaultBackupSelectableSections().includes('settings'))
})

test('backupDraftDirty：自定义分区与 sessionsLimit 参与脏判定且忽略顺序差异', () => {
  assert.equal(backupSectionsEquals(['mcp', 'settings'], ['settings', 'mcp']), true)
  assert.equal(backupSectionsEquals(undefined, ['settings']), false)

  const savedDefault: BackupScheduleStatus = {
    enabled: true,
    interval: '24h',
    startupMinIntervalMs: 3600000,
    consecutiveFailures: 0,
  }
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h' }, savedDefault), false)
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h', sections: ['settings'] }, savedDefault), true)

  const savedCustom: BackupScheduleStatus = {
    ...savedDefault,
    sections: ['settings', 'sessions'],
    sessionsLimit: 10,
  }
  // 顺序不同不算脏
  assert.equal(
    backupDraftDirty({ enabled: true, interval: '24h', sections: ['sessions', 'settings'], sessionsLimit: 10 }, savedCustom),
    false,
  )
  // sessionsLimit 变更算脏
  assert.equal(
    backupDraftDirty({ enabled: true, interval: '24h', sections: ['settings', 'sessions'], sessionsLimit: 20 }, savedCustom),
    true,
  )
  // 恢复默认（sections=undefined）算脏
  assert.equal(backupDraftDirty({ enabled: true, interval: '24h' }, savedCustom), true)
})

test('validateBackupScheduleDraft + 树形三态：pluginData/pluginAssets 的 includeItems 校验与联动', () => {
  const ok = validateBackupScheduleDraft({
    enabled: true,
    interval: '24h',
    sections: ['settings', 'pluginData'],
    includeItems: { pluginData: ['pluginData:.mnemon/data', 'pluginData:.mnemon/documents'] },
  })
  assert.deepEqual(ok, {
    ok: true,
    value: {
      enabled: true,
      interval: '24h',
      sections: ['settings', 'pluginData'],
      includeItems: { pluginData: ['pluginData:.mnemon/data', 'pluginData:.mnemon/documents'] },
    },
  })

  // 非白名单分区键拒绝
  assert.equal(
    validateBackupScheduleDraft({
      enabled: true, interval: '24h', sections: ['settings'], includeItems: { settings: ['a'] },
    }).ok,
    false,
  )
  // 空数组拒绝
  assert.equal(
    validateBackupScheduleDraft({
      enabled: true, interval: '24h', sections: ['pluginData'], includeItems: { pluginData: [] },
    }).ok,
    false,
  )

  const units = [
    { id: 'pluginData:.mnemon/data', label: '.mnemon/data', sizeBytes: 10 },
    { id: 'pluginData:.mnemon/documents', label: '.mnemon/documents', sizeBytes: 20 },
    { id: 'pluginData:.mnemon/runtime', label: '.mnemon/runtime', sizeBytes: 5 },
    { id: 'pluginData:id:dsh-probe/main', label: 'id:dsh-probe/main', sizeBytes: 40 },
    { id: 'pluginData:@$storages/schedule.json', label: '@$storages/schedule.json', sizeBytes: 100 },
  ]
  const pluginUnits = [
    {
      id: 'plugin:dsh-mnemon',
      label: 'dsh-mnemon',
      sizeBytes: 0,
      relatedAreas: [
        { section: 'pluginData' as const, root: 'osHome' as const, relPath: '.mnemon/data', role: 'config' as const, label: 'Mnemon 记忆数据' },
        { section: 'pluginData' as const, root: 'osHome' as const, relPath: '.mnemon/documents', role: 'config' as const, label: 'Mnemon 记忆文档' },
        { section: 'pluginData' as const, root: 'osHome' as const, relPath: '.mnemon/runtime', role: 'config' as const, label: 'Mnemon 运行态' },
      ],
    },
    {
      id: 'plugin:dsh-probe',
      label: 'dsh-probe',
      sizeBytes: 0,
      relatedAreas: [
        {
          section: 'pluginData' as const,
          root: 'osHome' as const,
          relPath: '.probe/main',
          role: 'config' as const,
          areaId: 'main',
          label: '探测插件主配置',
          source: { packageName: 'dsh-probe', profile: 'web' },
        },
        {
          section: 'pluginData' as const,
          root: 'osHome' as const,
          relPath: '.probe/empty',
          role: 'config' as const,
          areaId: 'empty',
          label: '空目录区域',
          source: { packageName: 'dsh-probe', profile: 'web' },
        },
      ],
    },
  ]
  const tree = buildBackupAreaTree('pluginData', units, pluginUnits)
  assert.deepEqual(tree.groups.map((g) => g.label), ['dsh-mnemon', 'dsh-probe'])
  assert.equal(tree.groups[0]!.leaves[0]!.displayName, 'Mnemon 记忆数据')
  assert.equal(tree.groups[1]!.leaves[0]!.displayName, '探测插件主配置')
  assert.equal(tree.groups[1]!.leaves[0]!.profile, 'web')
  assert.equal(tree.groups[1]!.leaves[1]!.state, 'absent')
  assert.deepEqual(tree.groups[1]!.presentIds, ['pluginData:id:dsh-probe/main'])
  assert.deepEqual(tree.ungrouped.map((u) => u.unitId), ['pluginData:@$storages/schedule.json'])

  const allIds = units.map((u) => u.id)
  // 未勾选 pluginData 时直接勾 mnemon/data → 自动把 pluginData 加入 sections 并置半选态
  const r1 = toggleBackupTreeUnits('pluginData', ['pluginData:.mnemon/data'], true, allIds, ['settings'], undefined)
  assert.deepEqual(r1.sections, ['settings', 'pluginData'])
  assert.deepEqual(r1.includeItems, { pluginData: ['pluginData:.mnemon/data'] })
  assert.equal(backupTreeSectionState('pluginData', r1.sections, r1.includeItems, units), 'indeterminate')
  assert.equal(backupTreeGroupState('pluginData', tree.groups[0]!.presentIds, r1.sections, r1.includeItems), 'indeterminate')
  assert.equal(isBackupTreeUnitChecked('pluginData', 'pluginData:.mnemon/data', r1.sections, r1.includeItems), true)
  assert.equal(isBackupTreeUnitChecked('pluginData', 'pluginData:id:dsh-probe/main', r1.sections, r1.includeItems), false)

  // 全部勾选后收敛为 includeItems === undefined（整分区）
  const r2 = toggleBackupTreeUnits('pluginData', allIds, true, allIds, r1.sections, r1.includeItems)
  assert.equal(r2.includeItems, undefined)
  assert.equal(backupTreeSectionState('pluginData', r2.sections, r2.includeItems, units), 'checked')

  // 全部取消后自动把 pluginData 移出 sections
  const r3 = toggleBackupTreeUnits('pluginData', allIds, false, allIds, r2.sections, r2.includeItems)
  assert.deepEqual(r3.sections, ['settings'])
  assert.equal(r3.includeItems, undefined)

  // 插件父节点三态汇总与子分区白名单
  assert.equal(PLUGIN_TREE_CHILD_SECTIONS.has('plugins'), true)
  assert.equal(PLUGIN_TREE_CHILD_SECTIONS.has('pluginFiles'), true)
  assert.equal(PLUGIN_TREE_CHILD_SECTIONS.has('pluginData'), true)
  assert.equal(PLUGIN_TREE_CHILD_SECTIONS.has('pluginAssets'), true)
  assert.equal(PLUGIN_TREE_CHILD_SECTIONS.has('self'), false)
  assert.equal(PLUGIN_TREE_CHILD_SECTIONS.has('customData'), false)
  assert.equal(combineTreeCheckStates([]), 'unchecked')
  assert.equal(combineTreeCheckStates(['checked', 'checked']), 'checked')
  assert.equal(combineTreeCheckStates(['unchecked', 'unchecked']), 'unchecked')
  assert.equal(combineTreeCheckStates(['checked', 'unchecked']), 'indeterminate')
  assert.equal(combineTreeCheckStates(['unchecked', 'indeterminate']), 'indeterminate')
  assert.equal(backupTreeSectionState('pluginData', r3.sections, r3.includeItems, units), 'unchecked')
})
