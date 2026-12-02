/**
 * model-tools 编排测试：5 个 Agent 模型工具的纯编排函数（createModelTools）+ 注册层（registerModelTools）。
 * - config_backup：导出真实 ZIP + 非敏感摘要（无凭据值）
 * - config_list_snapshots：非敏感 meta，按 createdAt 倒序
 * - config_restore：confirm:false 只预览（零写入）；快照不存在拒绝；非法 id 拒绝
 * - config_sync_push：复用 SyncEngine.push（内存 transport），返回 snapshotId
 * - config_sync_pull：空远端 → 零写入空差异（不改本地配置）
 * - registerModelTools：tools 存在注册 5 工具；tools 缺失静默跳过
 * 对齐 sync-engine.test.ts：真实 tmp 目录 + makeContext + createAdapters + 内存 transport。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import type { Context } from '@deepseek-ai/cordis'
import { createModelTools, registerModelTools, type ModelToolsDeps } from './model-tools.ts'
import { makeContext, MemSnapshotStore } from '../adapters/test-helpers.ts'
import { createAdapters } from '../adapters/index.ts'
import { SyncEngine } from '../sync/sync-engine.ts'
import { Importer } from './importer.ts'
import { writeSyncConfig } from '../sync/sync-config.ts'
import type { SyncConfig } from '../sync/sync-config.ts'
import type { SyncTransport, SyncSnapshot, SyncSnapshotMeta } from '../sync/transport.ts'
import { computeSnapshotMeta } from '../sync/transport.ts'
import { EnvironmentLockUnavailableError } from '../utils/env-lock.ts'
import type { MutationLockPort } from '../utils/env-lock.ts'
import { createSecretScanner } from '../security/secret-scanner.ts'
import type { SecretScanner } from './types.ts'
import type { SectionId } from '../schema/types.ts'

/** 内存 SyncTransport（spy：记录方法调用，供断言「pull 不写远端」）。 */
class MemSyncTransport implements SyncTransport {
  readonly type = 'memory'
  snapshots = new Map<string, SyncSnapshot>()
  metas: SyncSnapshotMeta[] = []
  calls: string[] = []
  async list(): Promise<SyncSnapshotMeta[]> {
    this.calls.push('list')
    return [...this.metas].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
  }
  async upload(snapshot: SyncSnapshot): Promise<SyncSnapshotMeta> {
    this.calls.push('upload')
    this.snapshots.set(snapshot.id, snapshot)
    this.metas.push(computeSnapshotMeta(snapshot))
    return computeSnapshotMeta(snapshot)
  }
  async download(id: string): Promise<SyncSnapshot> {
    this.calls.push('download')
    const s = this.snapshots.get(id)
    if (!s) throw new Error(`快照不存在: ${id}`)
    return s
  }
  async delete(id: string): Promise<void> {
    this.calls.push('delete')
    this.snapshots.delete(id)
    this.metas = this.metas.filter((m) => m.id !== id)
  }
}

const NS = ['general', 'theme']

function seedSettings(ctx: ReturnType<typeof makeContext>): void {
  ctx.settings.ns.set('general', { value: { theme: 'dark', language: 'zh-CN' }, revision: 3, secrets: [] })
  ctx.settings.ns.set('theme', { value: { mode: 'dark' }, revision: 1, secrets: [] })
}

/** 构造 model-tools deps：真实 tmp 目录 + 内存 SyncTransport。 */
async function makeDeps(opts: {
  transport?: MemSyncTransport
  /** M1：可选注入强化 secret 扫描器（含 scanText）——验证 config_backup 文件类分区凭据告警 */
  scanner?: SecretScanner
} = {}): Promise<{ deps: ModelToolsDeps; tmp: string; transport: MemSyncTransport; ctx: ReturnType<typeof makeContext> }> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-model-tools-'))
  const ctx = makeContext('win32', path.join(tmp, 'home'))
  seedSettings(ctx)
  const adapters = createAdapters({ namespaces: NS })
  const syncDir = path.join(tmp, 'sync')
  const transport = opts.transport ?? new MemSyncTransport()
  // 第二参 engineOpts：agent 侧只按 'auto' 档放行分区（D5），这里必须透传给引擎构造。
  const makeSyncEngine = (cfg: SyncConfig, engineOpts?: { optInSections?: readonly SectionId[] }): SyncEngine => {
    const importer = new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() })
    return new SyncEngine({
      ctx,
      transport,
      stateDir: syncDir,
      localSnapshotsDir: path.join(syncDir, 'snapshots'),
      zipDir: path.join(tmp, 'tmp'),
      adapters,
      importer,
      ...(engineOpts?.optInSections === undefined ? {} : { optInSections: engineOpts.optInSections }),
      now: () => new Date('2026-08-16T12:00:00.000Z'),
    })
  }
  return {
    deps: {
      host: ctx,
      adapters,
      exportsDir: path.join(tmp, 'exports'),
      snapshotsDir: path.join(tmp, 'snapshots'),
      syncDir,
      makeSyncEngine,
      // D5/D6 真实装配口径：受控根 = 本用例 tmp、导入器与路由同一工厂、agent 只放行 'auto' 档分区。
      roots: [tmp],
      makeImporter: () => new Importer({ ctx, adapters, snapshotStore: new MemSnapshotStore() }),
      optInSections: (): readonly SectionId[] => ['settings'],
      exporterVersion: '0.1.45',
      // M1：缺省不传 scanner（保持旧行为：Exporter 落回 defaultSecretScanner，无 scanText）
      ...(opts.scanner === undefined ? {} : { scanner: opts.scanner }),
    },
    tmp,
    transport,
    ctx,
  }
}

/** 建一个空快照目录（restore 用例共用；entries 空 = 计划里没有写/删动作）。 */
async function seedEmptySnapshot(snapshotsDir: string, id = 'snap1'): Promise<void> {
  await fs.mkdir(path.join(snapshotsDir, id), { recursive: true })
  await fs.writeFile(
    path.join(snapshotsDir, id, 'snapshot.json'),
    JSON.stringify({ id, createdAt: '2026-08-16T12:00:00.000Z', sourceZip: 'x.zip', entries: [], beforePlugins: [], hostFileBackups: [] }),
  )
}

test('config_backup：导出真实 ZIP 到 exports 目录，返回非敏感摘要（无凭据值）', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const tools = createModelTools(deps)
    const out = (await tools.backup({})) as {
      ok: boolean; zip: string; sections: string[]; sizeBytes: number; containsSecrets: boolean; encrypted: boolean
    }
    assert.equal(out.ok, true)
    assert.match(out.zip, /^dsh-config-.*\.zip$/)
    assert.ok(out.sections.includes('settings'), 'settings 分区进入备份')
    assert.equal(out.containsSecrets, false, '默认不含 secret')
    assert.equal(out.encrypted, false)
    assert.ok(out.sizeBytes > 0)
    // ZIP 确实落盘
    const stat = await fs.stat(path.join(deps.exportsDir, out.zip))
    assert.ok(stat.size > 0)
    // 摘要不含任何配置内容/凭据值（只含文件名/分区/布尔/计数）
    const serialized = JSON.stringify(out)
    assert.ok(!serialized.includes('dark'), '摘要不泄漏配置值')
    assert.ok(!serialized.includes('DEEPSEEK'), '摘要不泄漏凭据/环境变量值')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})


/* ---------------- M1（G-09）：config_backup 模型工具路径必须与 HTTP 导出路由同档扫描 ---------------- */

test('M1 config_backup：注入含 scanText 的 scanner → 文件类分区凭据告警；未注入也照常告警（#165 返工）', async () => {
  // 1) 提供 scanner（与 HTTP 导出路由同一 createConfiguredSecretScanner 档位，含 scanText）：
  //    技能文件里的 sk-... 必须产生 export.fileSectionSecrets 告警 + 计入 redactedHits。
  const withScanner = await makeDeps({ scanner: createSecretScanner() })
  try {
    const secretValue = 'sk-live-m1-model-tool-9f3a2b7c'
    await withScanner.ctx.fs.writeFile('skills/deploy.md', Buffer.from(`# Deploy skill\napiKey: "${secretValue}"\n`, 'utf8'))
    const out = (await createModelTools(withScanner.deps).backup({})) as {
      ok: boolean; sections: string[]; redactedHits: number; warnings: string[]
    }
    assert.equal(out.ok, true)
    assert.ok(out.sections.includes('skills'), 'skills 分区进入备份')
    const warn = out.warnings.find((w) => w.includes('skills') && w.includes('deploy.md'))
    assert.ok(
      warn !== undefined,
      `注入 scanner 后文件类分区必须告警，实际 warnings=${JSON.stringify(out.warnings)}`,
    )
    assert.ok(warn!.includes('疑似凭据'), '告警文案应说明检测到疑似凭据')
    assert.ok(!warn!.includes(secretValue), '告警绝不能带凭据值')
    assert.ok(out.redactedHits >= 1, `文件类分区命中应计入 redactedHits，实际 ${out.redactedHits}`)
    assert.ok(!JSON.stringify(out).includes(secretValue), '工具出参不得泄漏凭据值')
  } finally {
    await fs.rm(withScanner.tmp, { recursive: true, force: true })
  }

  // 2) 未注入 scanner → Exporter 落回 defaultSecretScanner()（无 scanText）：#165 起检测走同一套
  //    模块级规则，不再静默放行 —— 命中照常告警/计数（干净文件仍原样入包）。
  const noScanner = await makeDeps()
  try {
    await noScanner.ctx.fs.writeFile('skills/plain.md', Buffer.from('apiKey: "sk-live-m1-no-scanner-111"\n', 'utf8'))
    const out = (await createModelTools(noScanner.deps).backup({})) as {
      ok: boolean; redactedHits: number; warnings: string[]
    }
    assert.equal(out.ok, true)
    assert.ok(out.redactedHits >= 1, '缺省扫描器也要计入命中（不再静默放行）')
    assert.ok(
      out.warnings.some((w) => w.includes('plain.md') && !w.includes('sk-live-m1-no-scanner-111')),
      '缺省扫描器必须告警且不带值：' + JSON.stringify(out.warnings),
    )
  } finally {
    await fs.rm(noScanner.tmp, { recursive: true, force: true })
  }
})

test('M1 源码守卫：index.ts 把同一个 scanner 实例注入 HTTP 导出路由与 config_backup', async () => {
  const source = (await fs.readFile(new URL('../../src/index.ts', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  // 归一化行尾后再解析：本仓库 Windows 工作区（core.autocrlf=true）是 CRLF，
  // 而 CI（Linux）检出是 LF。守卫按文本解析源码，若把行尾写死成 \r\n，
  // 它就只在 Windows 通过、在 CI 必然红灯——这类「只在开发机有效的守卫」比没有守卫更糟。

  // 1) 单一实例来源：createConfiguredSecretScanner 在 index.ts 里只构造一次
  const ctorCall = 'createConfiguredSecretScanner(config?.personalPatterns)'
  const ctorCount = source.split(ctorCall).length - 1
  assert.equal(ctorCount, 1, `scanner 必须只构造一次（单一实例来源），实际 ${ctorCount} 次`)

  // 2) 捕获该实例的标识符
  const decl = source.match(/const ([A-Za-z_$][\w$]*) = createConfiguredSecretScanner\(/)
  assert.ok(decl !== null, '应能找到 scanner 实例构造（const <name> = createConfiguredSecretScanner(...)）')
  const name = decl![1] as string

  // 3) HTTP 导出路由（makeRoutes 注入 RoutesDeps.scanner）
  const routesStart = source.indexOf('makeRoutes({')
  assert.ok(routesStart > 0, '应能找到 makeRoutes 调用')
  const routesEnd = source.indexOf('\n  })', routesStart)
  assert.ok(routesEnd > routesStart, '应能找到 makeRoutes 调用结尾')
  const routesBody = source.slice(routesStart, routesEnd)
  assert.ok(routesBody.includes(`scanner: ${name},`), `makeRoutes 必须注入同一个 scanner 实例（scanner: ${name},）`)

  // 4) config_backup 模型工具：装配已下沉到 routes/model-tools-deps.ts，
  //    index.ts 只保留「同一实例 → agentToolDeps → registerModelTools」这条链。
  assert.ok(source.includes('registerModelTools(ctx, agentToolDeps)'), 'index.ts 必须把 agentToolDeps 交给 registerModelTools')
  const toolsStart = source.indexOf('agentToolDeps: createAgentToolDeps({')
  assert.ok(toolsStart > 0, '应能找到 agentToolDeps 装配')
  const toolsEnd = source.indexOf('\n    }),', toolsStart)
  assert.ok(toolsEnd > toolsStart, '应能找到 agentToolDeps 装配结尾')
  const toolsBody = source.slice(toolsStart, toolsEnd)
  assert.ok(toolsBody.includes('scanner: deps.scanner'), `agentToolDeps 必须注入同一个 scanner 实例（scanner: deps.scanner），实际：${toolsBody}`)
  const wiring = (await fs.readFile(new URL('../../src/routes/model-tools-deps.ts', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  assert.ok(wiring.includes('scanner: input.scanner'), 'model-tools-deps.ts 必须把 input.scanner 交给 ModelToolsDeps（否则注入了却没接上）')

  // 5) 路由内部确实把它交给 Exporter（防「注入了 deps 却没接上」）
  const exportRouteStart = source.indexOf('path: API.export,')
  assert.ok(exportRouteStart > 0, '应能找到导出路由（API.export）')
  const exportRouteEnd = source.indexOf('path: API.exportPreview,', exportRouteStart)
  assert.ok(exportRouteEnd > exportRouteStart, '应能找到紧随其后的 export-preview 路由')
  const exportRouteBody = source.slice(exportRouteStart, exportRouteEnd)
  assert.ok(exportRouteBody.includes('scanner: deps.scanner,'), '导出路由的 Exporter 必须使用 RoutesDeps.scanner')
})

test('config_backup：GLOBAL mutation lock 被其它任务占用时拒绝（EnvironmentLockUnavailableError）', async () => {  const { deps, tmp } = await makeDeps()
  try {
    // 模拟另一项 destructive 任务已持有 GLOBAL 锁：acquire 恒返回 LOCKED（token=null）
    const lockedPort: MutationLockPort = {
      async acquire() {
        return { state: 'LOCKED', token: null, detail: '另一项任务持有锁' }
      },
      validate(token: unknown): token is never { return false },
      async release() {},
    }
    deps.host.mutationLock = lockedPort
    const tools = createModelTools(deps)
    await assert.rejects(
      () => tools.backup({}),
      (err: unknown) => {
        assert.ok(err instanceof EnvironmentLockUnavailableError, `期望锁拒绝，得到 ${err instanceof Error ? err.message : String(err)}`)
        return true
      },
    )
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_list_snapshots：非敏感 meta，按 createdAt 倒序，损坏目录跳过', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const snapshotsDir = deps.snapshotsDir
    await fs.mkdir(snapshotsDir, { recursive: true })
    const snap = (id: string, createdAt: string) => ({
      id, createdAt, sourceZip: `${id}.zip`, entries: [], beforePlugins: [], hostFileBackups: [],
    })
    // 两个有效快照 + 一个损坏目录 + 一个非快照目录
    await fs.mkdir(path.join(snapshotsDir, 's1'), { recursive: true })
    await fs.mkdir(path.join(snapshotsDir, 's2'), { recursive: true })
    await fs.mkdir(path.join(snapshotsDir, 'corrupt'), { recursive: true })
    await fs.mkdir(path.join(snapshotsDir, 'notes'), { recursive: true })
    await fs.writeFile(path.join(snapshotsDir, 's1', 'snapshot.json'), JSON.stringify(snap('s1', '2026-08-16T10:00:00.000Z')))
    await fs.writeFile(path.join(snapshotsDir, 's2', 'snapshot.json'), JSON.stringify(snap('s2', '2026-08-16T12:00:00.000Z')))
    await fs.writeFile(path.join(snapshotsDir, 'corrupt', 'snapshot.json'), '{ not json')

    const tools = createModelTools(deps)
    const metas = (await tools.listSnapshots()) as { id: string; createdAt: string; status?: string }[]
    assert.deepEqual(metas.map((m) => m.id), ['s2', 's1'], '按 createdAt 倒序')
    assert.equal(metas[0]!.createdAt, '2026-08-16T12:00:00.000Z')
    assert.ok(!('status' in metas[0]!), '无 status 时不回显该字段（JsonValue 无 undefined）')
    // 损坏/非快照目录被跳过
    assert.ok(!metas.some((m) => m.id === 'corrupt' || m.id === 'notes'))
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_restore：confirm:false 只预览（零写入）；confirm:true 执行空快照（无副作用）', async () => {
  const { deps, tmp, ctx } = await makeDeps()
  try {
    const snapshotsDir = deps.snapshotsDir
    await fs.mkdir(snapshotsDir, { recursive: true })
    await fs.mkdir(path.join(snapshotsDir, 'snap1'), { recursive: true })
    await fs.writeFile(
      path.join(snapshotsDir, 'snap1', 'snapshot.json'),
      JSON.stringify({ id: 'snap1', createdAt: '2026-08-16T12:00:00.000Z', sourceZip: 'x.zip', entries: [], beforePlugins: [], hostFileBackups: [] }),
    )
    // homeDir 里放一个文件，验证预览不写、执行不删
    await ctx.fs.writeFile('settings.yaml', Buffer.from('foo: bar', 'utf8'))

    const tools = createModelTools(deps)
    const plan = (await tools.restore({ snapshotId: 'snap1', confirm: false })) as {
      dryRun: boolean; planId: string; actions: { kind: string }[]
    }
    assert.equal(plan.dryRun, true)
    const WRITE_KINDS = new Set(['hostFileRestore', 'hostFileRemove', 'pluginRemove', 'fileRestore', 'fileRemove'])
    assert.ok(plan.actions.every((a) => !WRITE_KINDS.has(a.kind)), '预览无任何写/删/卸载动作（只有 skip）')
    assert.ok(plan.planId.length > 0, 'D2：预览必须回 planId（执行侧凭它比对）')
    assert.ok(await ctx.fs.exists('settings.yaml'), '预览不写不删')

    // D2：执行必须带回预览给的 planId（参数契约见 config_restore 的 planId）。
    const exec = (await tools.restore({
      snapshotId: 'snap1', confirm: true, planId: plan.planId,
    })) as { dryRun: boolean; restored: string[] }
    assert.equal(exec.dryRun, false)
    assert.deepEqual(exec.restored, [])
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_restore：快照不存在 → 拒绝（不预览不执行）', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const tools = createModelTools(deps)
    await assert.rejects(() => tools.restore({ snapshotId: 'nope', confirm: false }), /快照不存在/)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_restore：非法快照 id（路径分隔符）→ 拒绝（防 join 越界）', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const tools = createModelTools(deps)
    await assert.rejects(() => tools.restore({ snapshotId: '../evil', confirm: false }), /非法快照 id/)
    await assert.rejects(() => tools.restore({ snapshotId: 'a/b', confirm: false }), /非法快照 id/)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_sync_push：复用 SyncEngine.push（内存 transport），返回 snapshotId', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    const tools = createModelTools(deps)
    const out = (await tools.syncPush({ channel: 'git' })) as { ok: boolean; snapshotId: string; sections: string[] }
    assert.equal(out.ok, true)
    assert.ok(out.snapshotId !== '')
    assert.ok(out.sections.length > 0, 'portable 分区进入同步')
    assert.ok(transport.calls.includes('upload'), 'push 写远端')
    const uploadedSections = transport.snapshots.get(out.snapshotId)!.sections as Record<string, unknown>
    assert.ok(!('secrets' in uploadedSections), '不含 secrets 分区')
    assert.ok(!('credentialsStatus' in uploadedSections), '不含 credentialsStatus 分区')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_sync_push：内容未变 → 如实回传 skipped=unchanged（issue #140：不再造重复快照）', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    const tools = createModelTools(deps)
    const first = (await tools.syncPush({ channel: 'git' })) as { ok: boolean; snapshotId: string }
    assert.equal(first.ok, true)
    const uploads = transport.calls.filter((c) => c === 'upload').length

    const second = (await tools.syncPush({ channel: 'git' })) as {
      ok: boolean; snapshotId: string; skipped?: string; adoptedSnapshotId?: string
    }
    assert.equal(second.ok, true)
    assert.equal(second.skipped, 'unchanged', '模型必须看到「内容没变」，而不是「又推了一版」')
    assert.equal(second.snapshotId, first.snapshotId, '沿用既有快照 id')
    assert.equal(second.adoptedSnapshotId, first.snapshotId)
    assert.equal(transport.calls.filter((c) => c === 'upload').length, uploads, '一次 upload 都不发')

    const forced = (await tools.syncPush({ channel: 'git', force: true })) as { ok: boolean; skipped?: string }
    assert.equal(forced.skipped, undefined, 'force 覆盖跳过判定')
    assert.equal(transport.calls.filter((c) => c === 'upload').length, uploads + 1, 'force 才真的上传')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_sync_push：用户放行的可选分区必须进引擎（issue #138：显式 mcp 不再 skipNonPortable）', async () => {
  const { deps, tmp, transport, ctx } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    // mcp adapter 的数据源：一行 dsh-mcp-client patch（与 sync-engine.test.ts 的 seedMcp 同形）
    ctx.patchFile.lines.set('mcp-citra', {
      lineId: 'mcp-citra',
      raw: {
        id: 'mcp-citra',
        name: 'dsh-mcp-client',
        config: { serverName: 'citra', command: 'npx', args: ['-y', '@sylphx/citra'] },
      },
    })
    // 真实装配口径：宿主把 'auto' 档交给 deps.optInSections；这里故意混入 sessions 验证永久排除。
    const seenOptIn: (readonly SectionId[])[] = []
    const inner = deps.makeSyncEngine
    const tools = createModelTools({
      ...deps,
      makeSyncEngine: (cfg, engineOpts) => {
        seenOptIn.push(engineOpts?.optInSections ?? [])
        return inner(cfg, engineOpts)
      },
      optInSections: () => ['mcp', 'sessions'],
    })
    const out = (await tools.syncPush({ channel: 'git', sections: ['settings', 'mcp'] })) as {
      ok: boolean; sections: string[]; warnings: string[]
    }
    assert.equal(out.ok, true)
    assert.ok(out.sections.includes('mcp'), '显式放行的 mcp 必须进入快照: ' + out.sections.join(','))
    assert.ok(!out.sections.includes('sessions'), 'sessions 永不上行')
    assert.deepEqual(seenOptIn[seenOptIn.length - 1], ['mcp'], '引擎收到的可选分区 = 放行集合 − sessions')
    assert.ok(
      !out.warnings.some((w) => w.includes('mcp')),
      '放行后不得再报 skipNonPortable: ' + out.warnings.join(' | '),
    )
    assert.ok(transport.calls.includes('upload'), 'push 写远端')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_sync_pull：空远端 → 零写入空差异', async () => {
  const { deps, tmp, transport, ctx } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    await ctx.fs.writeFile('settings.yaml', Buffer.from('foo: bar', 'utf8'))
    const before = await ctx.fs.listRecursive('')
    const tools = createModelTools(deps)
    const out = (await tools.syncPull({ channel: 'git' })) as { ok: boolean; snapshotId: string; changes: unknown[]; needsReview: boolean }
    assert.equal(out.ok, true)
    assert.equal(out.snapshotId, '')
    assert.deepEqual(out.changes, [], '空远端 → 无差异')
    // pull 零写入：本地文件集合不变
    assert.deepEqual(await ctx.fs.listRecursive(''), before)
    assert.ok(!transport.calls.includes('upload'), 'pull 不写远端')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

/* ---------------- D2：恢复预览-执行同指纹（GUI 409 的模型面等价物） ---------------- */

test('config_restore：confirm:true 缺 planId → plan-required（零写入）', async () => {
  const { deps, tmp, ctx } = await makeDeps()
  try {
    await seedEmptySnapshot(deps.snapshotsDir)
    await ctx.fs.writeFile('settings.yaml', Buffer.from('foo: bar', 'utf8'))
    const tools = createModelTools(deps)
    const out = (await tools.restore({ snapshotId: 'snap1', confirm: true })) as {
      ok: false; code: string; retryable: boolean; nextAction: string
    }
    assert.equal(out.ok, false)
    assert.equal(out.code, 'plan-required')
    assert.equal(out.retryable, true, '补一次预览就能继续 → 可重试')
    assert.ok(out.nextAction.length > 0, '必须告诉模型下一步做什么')
    assert.ok(await ctx.fs.exists('settings.yaml'), '拒绝后零写入')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_restore：planId 与当前盘面不符 → plan-changed（零写入）', async () => {
  const { deps, tmp, ctx } = await makeDeps()
  try {
    await seedEmptySnapshot(deps.snapshotsDir)
    await ctx.fs.writeFile('settings.yaml', Buffer.from('foo: bar', 'utf8'))
    const tools = createModelTools(deps)
    // 伪造指纹（等价于「预览后被别的设备/页面改过盘面」）
    const out = (await tools.restore({ snapshotId: 'snap1', confirm: true, planId: 'deadbeef' })) as {
      ok: false; code: string
    }
    assert.equal(out.code, 'plan-changed')
    assert.ok(await ctx.fs.exists('settings.yaml'), '拒绝后零写入')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

/* ---------------- D3/D4：同步密码槽优先、禁止 agent 触发凭据上行 ---------------- */

test('config_sync_push：encrypt 且无已存密码槽、无入参 → sync-password-missing（不写远端）', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    const tools = createModelTools(deps)
    const out = (await tools.syncPush({ channel: 'git', encrypt: true })) as { ok: false; code: string; message: string }
    assert.equal(out.ok, false)
    assert.equal(out.code, 'sync-password-missing')
    assert.ok(out.message.includes('git'), '错误要指明通道，模型才知道去配哪一条')
    assert.ok(!transport.calls.includes('upload'), '拿不到密码就绝不发远端')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_sync_push：加密密码优先取已存凭据槽（passwordSource=stored），入参不再是常态来源', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    const asked: string[] = []
    const depsWithSlot: ModelToolsDeps = {
      ...deps,
      syncPassword: async (kind, channel) => { asked.push(kind + ':' + channel); return 'slot-secret' },
    }
    const tools = createModelTools(depsWithSlot)
    const out = (await tools.syncPush({ channel: 'git', encrypt: true, password: 'typed-into-chat' })) as {
      ok: boolean; passwordSource?: string
    }
    assert.deepEqual(asked, ['ENCRYPT:git'], '只问加密槽，不碰解密槽')
    assert.equal(out.passwordSource, 'stored', '槽位优先于入参（入参会进会话历史）')
    assert.equal(out.ok, true)
    assert.ok(transport.calls.includes('upload'))
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('config_sync_push：includeSecrets:true → include-secrets-forbidden（不写远端，不构造引擎）', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    const tools = createModelTools(deps)
    const out = (await tools.syncPush({ channel: 'git', includeSecrets: true })) as { ok: false; code: string; retryable: boolean }
    assert.equal(out.code, 'include-secrets-forbidden')
    assert.equal(out.retryable, false, '这是硬边界，重试没有意义')
    assert.deepEqual(transport.calls, [], '连远端探测都不做')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

/* ---------------- D5：三方合并预览-落地（句柄 + 锁内重比对） ---------------- */

test('config_sync_preview / config_sync_apply：planId 句柄贯通；未知句柄 → plan-expired', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    await writeSyncConfig(deps.syncDir, { schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://github.com/u/r.git' } })
    const tools = createModelTools(deps)
    await tools.syncPush({ channel: 'git' })
    assert.ok(transport.calls.includes('upload'))

    const preview = (await tools.syncPreview({ channel: 'git' })) as {
      ok: boolean; planId: string; preview: { sections: { id: string; decision: string }[] }
    }
    assert.equal(preview.ok, true)
    assert.match(preview.planId, /^[0-9a-f]{64}$/, 'planId = 预览指纹')
    assert.ok(preview.preview.sections.length > 0, '预览要给出分区裁决清单')
    // 不下发三侧预览文本（GUI 逐键对比用的分段文本，体积大且含配置内容）
    const serialized = JSON.stringify(preview)
    assert.ok(!serialized.includes('localPreview'), '不下发 localPreview')
    assert.ok(!serialized.includes('remotePreview'), '不下发 remotePreview')

    const unknown = (await tools.syncApply({ planId: 'unknown', resolutions: [] })) as { ok: false; code: string }
    assert.equal(unknown.code, 'plan-expired')

    const badAction = (await tools.syncApply({ planId: preview.planId, resolutions: [{ id: 'settings', action: 'nuke' }] })) as {
      ok: false; code: string
    }
    assert.equal(badAction.code, 'invalid-resolution')

    const applied = (await tools.syncApply({ planId: preview.planId, resolutions: [] })) as {
      ok: boolean; applied: string[]; pendingConflicts: string[]
    }
    assert.equal(applied.ok, true, '无裁决项 = 全部保持现状（探针实测 9 分区全 skip）')
    assert.deepEqual(applied.applied, [])
    assert.deepEqual(applied.pendingConflicts, [])
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

/* ---------------- D6：导入计划 + 执行（受控路径 + 句柄） ---------------- */

test('config_import_plan / config_import_apply：受控 zip → planId → 执行；非受控路径与缺 confirm 拒绝', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const tools = createModelTools(deps)
    const backup = (await tools.backup({})) as { ok: boolean; zip: string }
    assert.equal(backup.ok, true)
    const zipPath = path.join(deps.exportsDir, backup.zip)

    const planned = (await tools.importPlan({ zipPath })) as {
      ok: boolean; planId: string; plan: { counts: Record<string, number>; items: { id: string }[] }
    }
    assert.equal(planned.ok, true)
    assert.match(planned.planId, /^[0-9a-f]{64}$/)
    assert.ok(Object.keys(planned.plan.counts).length > 0, '计划要给出各 kind 的计数')

    const noConfirm = (await tools.importApply({ planId: planned.planId })) as { ok: false; code: string }
    assert.equal(noConfirm.code, 'confirm-required')

    const applied = (await tools.importApply({ planId: planned.planId, confirm: true })) as {
      ok: boolean; executedCount: number
    }
    assert.equal(applied.ok, true)
    assert.ok(applied.executedCount >= 0)

    // 句柄已消费：同一 planId 不能重放
    const replay = (await tools.importApply({ planId: planned.planId, confirm: true })) as { ok: false; code: string }
    assert.equal(replay.code, 'plan-expired')

    // 受控根外的归档一律拒绝（roots 是宿主张有的可写根，不是模型自选路径）
    const outside = path.join(os.tmpdir(), 'not-controlled.zip')
    const denied = (await tools.importPlan({ zipPath: outside })) as { ok: false; code: string; message: string }
    assert.equal(denied.code, 'path-not-controlled')
    assert.ok(denied.message.includes(outside), '错误要带上被拒路径')

    const noRoots = createModelTools({ ...deps, roots: [] })
    const denied2 = (await noRoots.importPlan({ zipPath })) as { ok: false; code: string }
    assert.equal(denied2.code, 'path-not-controlled', '未装配 roots = 一律拒绝（fail-closed）')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

// ------------------------------------------------ 注册层（registerModelTools）

test('registerModelTools：tools 服务存在 → 注册 9 个工具（走 ctx.get 结果，属性访问守卫不崩）', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const names: string[] = []
    const toolsSvc = { register: (def: { name: string }) => { names.push(def.name); return () => {} } }
    // 模拟真实 Cordis ctx：ctx.get('tools') 返回服务，但 ctx.tools 属性访问因插件未声明
    // inject: ['tools'] 而抛 "cannot get property without inject"（回归：注册必须走 get
    // 结果而非属性——旧实现 ctx.tools.register 在这里会崩溃）。
    const wrapped = {
      get: (name: string) => (name === 'tools' ? toolsSvc : undefined),
      effect: () => {},
    } as unknown as Context
    Object.defineProperty(wrapped, 'tools', {
      get() { throw new Error('cannot get property "tools" without inject') },
    })
    // 不抛错 = 注册走 toolsSvc + defineTool schema 全部可编译（无效 schema 会在定义时抛错）
    registerModelTools(wrapped, deps)
    assert.deepEqual(names.sort(), [
      'config_backup', 'config_import_apply', 'config_import_plan', 'config_list_snapshots',
      'config_restore', 'config_sync_apply', 'config_sync_preview', 'config_sync_pull', 'config_sync_push',
    ].sort())
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('registerModelTools：tools 服务缺失 → 静默跳过（不抛错、不注册）', async () => {
  const { deps, tmp } = await makeDeps()
  try {
    const wrapped = {
      get: () => null,
      effect: () => {},
    } as unknown as Context
    registerModelTools(wrapped, deps)
    assert.ok(true, '不抛错即通过')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

/* ---------------- SEC-03 读侧可见性：被拒 repoUrl 的成因必须传到模型工具错误里 ---------------- */

/**
 * 审计 SEC-01/02/03：`resolveEngine` 读到的 git 通道若因白名单被丢弃（repoUrl 是内网/环回/
 * 带 userinfo/以 '-' 开头），修复前只抛「该通道未配置」——把「你配过但被拒」说成「你没配」，
 * Agent 于是让用户「去配一下」，用户配了还是被拒，彻底卡死。
 * 这里钉住：错误文本必须带上被拒地址与成因，且**绝不构造同步引擎**。
 */
test('SEC-03 config_sync_push：已存 repoUrl 被白名单拒绝 → 错误带真实成因（不是「未配置」）', async () => {
  const { deps, tmp, transport } = await makeDeps()
  try {
    await fs.mkdir(deps.syncDir, { recursive: true })
    await fs.writeFile(
      path.join(deps.syncDir, 'sync-config.json'),
      JSON.stringify({ schemaVersion: 2, transport: 'git', git: { repoUrl: 'https://192.168.1.10/owner/repo.git' } }),
      'utf8',
    )
    const tools = createModelTools(deps)
    await assert.rejects(
      () => tools.syncPush({ channel: 'git' }),
      (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        assert.ok(message.includes('192.168.1.10'), '错误必须带上被拒地址: ' + message)
        assert.ok(/repo-url-invalid/.test(message), '错误必须带上机读成因码: ' + message)
        return true
      },
    )
    assert.ok(!transport.calls.includes('upload'), '被拒地址绝不发起任何远端写入')
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})
