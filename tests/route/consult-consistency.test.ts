/**
 * ACC-3 一致性回归：**同一个真实备份包**，`/consult` 与 `/plan` 必须得出同一判断。
 *
 * 为什么需要它：`/consult` 曾对 470 MB 的**合法**自产包直接早退（parseZipHardened 走 DEFAULT 的
 * 200 MiB 压缩量上限），回一份「manifest 缺失 / ZIP 路径越界 / 可迁移性未评估」的报告，而同包的
 * `/analyze`、`/plan` 一切正常 —— 咨询与计划自相矛盾，用户拿到的是假线索。
 *
 * 这条用例同时钉住三件事（全部用**真实文件**，不 mock ZIP 读侧）：
 *  1. 真实 `Exporter` 产出的包 → 咨询不再报 `compatibility.noManifest` / `integrity.zipSlip` /
 *     `integrity.zipParseFailed`，`recommendation !== 'block'`、`blockerCount === 0`；
 *  2. 咨询里 fork 出来的 dry-run 与直接调 `/plan` 的对象数、冲突数**逐项相等**；
 *  3. 同一份包换回「对包而言太小」的限额 → 只报「读不出」，不冒充路径越界（原故障机理）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { consultRoutes } from '../../src/routes/consult.ts'
import type { WebRoute } from '../../src/routes/kit.ts'
import { Exporter } from '../../src/core/exporter.ts'
import { Importer } from '../../src/core/importer.ts'
import { readExportZipSource } from '../../src/core/consult-source.ts'
import type { ConsultReport } from '../../src/core/migration-consult.ts'
import { createAdapters } from '../../src/adapters/index.ts'
import { makeContext, MemSnapshotStore } from '../../src/adapters/test-helpers.ts'
import { BUNDLE_ZIP_LIMITS, DEFAULT_ZIP_SAFETY_LIMITS, openZipFile, writeZip } from '../../src/utils/zip.ts'
import { buildManifest } from '../../src/schema/manifest.ts'
import { buildChecksums } from '../../src/utils/hashing.ts'
import { buildSectionFlags } from '../../src/core/backup-plan.ts'

const CONSULT_PATH = '/api/dsh-config-manager/consult'
const NS = ['general', 'llm-deepseek']

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-consult-consistency-'))
  try {
    return await fn(dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

/** 源侧夹具：两个 settings 命名空间 + 一个文件类分区（skills）。 */
async function seedSource(ctx: ReturnType<typeof makeContext>): Promise<void> {
  ctx.settings.ns.set('general', { value: { theme: 'dark', language: 'zh-CN' }, revision: 3, secrets: [] })
  ctx.settings.ns.set('llm-deepseek', {
    value: { apiKeyEnv: 'DEEPSEEK_API_KEY', baseURL: 'https://api.deepseek.com', model: 'deepseek-chat' },
    revision: 5,
    secrets: [],
  })
  await ctx.fs.writeFile('skills/coding.md', Buffer.from('# Coding skill\nUse deepseek.\n', 'utf8'))
}

/** 真实导出包（同平台，避免路径映射噪声）。 */
async function buildBundle(dir: string): Promise<string> {
  const src = makeContext('win32', 'C:\\Users\\alice')
  await seedSource(src)
  const outPath = path.join(dir, 'dsh-config-consistency.zip')
  await new Exporter({
    ctx: src,
    adapters: createAdapters({ namespaces: NS }),
    now: () => new Date('2026-11-27T00:00:00.000Z'),
  }).export({ includeSecrets: false, outPath })
  return outPath
}

function fakeRequest(body: unknown): IncomingMessage {
  return {
    method: 'POST',
    url: '/',
    socket: { remoteAddress: '127.0.0.1' },
    headers: { host: '127.0.0.1:3080' },
    async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body), 'utf8') },
  } as unknown as IncomingMessage
}

interface FakeResponse { status: number; body: string }

function fakeResponse(): { res: ServerResponse; state: FakeResponse } {
  const state: FakeResponse = { status: 0, body: '' }
  const res = {
    headersSent: false,
    writeHead(status: number) { state.status = status; this.headersSent = true; return this },
    end(payload?: string) { state.body = payload ?? ''; return this },
  }
  return { res: res as unknown as ServerResponse, state }
}

async function callConsult(route: WebRoute, body: unknown): Promise<FakeResponse> {
  const { res, state } = fakeResponse()
  await route.handler(fakeRequest(body), res)
  return state
}

test('ACC-3：同一真实备份包，/consult 的结论与 /plan 一致（不再有假线索）', async () => {
  await withTmp(async (dir) => {
    const zipPath = await buildBundle(dir)
    // 注入固定内存预算：本用例验证咨询/计划同口径，不应随 CI runner 的 os.freemem() 波动
    // （macOS runner 可用内存常低至 240–426 MiB，256 MiB 峰值会被默认 60% 预算误拒）。
    const memoryBudget = { freeBytes: 16 * 1024 * 1024 * 1024, ratio: 0.75 }

    // 用包自己的源信息当目标（同版本同平台），让「兼容性」不掺入跨版本噪声
    const source = await readExportZipSource({ type: 'export-zip', id: zipPath }, zipPath, { memoryBudget })
    assert.equal(source.zipParseFailure, null, '合法自产包必须读得出来：' + String(source.zipParseFailure))

    const targetCtx = makeContext('win32', 'C:\\Users\\bob')
    const adapters = createAdapters({ namespaces: NS })
    // 与 src/index.ts 的 makeImporter 同形：限额由调用方给，缺省走 DEFAULT（市场包口径）
    const makeImporter = (limits?: typeof BUNDLE_ZIP_LIMITS): Importer =>
      new Importer({ ctx: targetCtx, adapters, snapshotStore: new MemSnapshotStore(), memoryBudget, ...(limits === undefined ? {} : { limits }) })

    const route = consultRoutes({
      host: { dshVersion: source.sourceDsh, platform: 'win32', homeDir: 'C:\\Users\\bob', profile: 'web' },
      msg: (key: string) => key,
      makeImporter,
      makeSyncEngine: () => ({ preview: async () => ({ ok: false, zipPath: '', message: 'stub' }) }),
      prepareSync: async () => ({}),
      snapshotsDir: path.join(dir, 'snapshots'),
      roots: [dir],
    } as never).find((r) => r.path === CONSULT_PATH)
    assert.ok(route !== undefined, '缺少 ' + CONSULT_PATH)

    const res = await callConsult(route, { type: 'export-zip', id: zipPath })
    assert.equal(res.status, 200, '咨询必须 200：' + res.body)
    const report = JSON.parse(res.body) as ConsultReport

    // ① 三条假线索一条都不许出现
    const codes = report.dimensions.flatMap((d) => d.issues.map((i) => i.code))
    for (const forbidden of ['compatibility.noManifest', 'integrity.noManifest', 'integrity.zipSlip', 'integrity.zipParseFailed']) {
      assert.equal(codes.includes(forbidden), false, `不得再报 ${forbidden}；实际：${codes.join(', ')}`)
    }
    assert.equal(report.blockerCount, 0, '合法包不得有硬阻断：' + report.recommendationReasons.join(' | '))
    assert.notEqual(report.recommendation, 'block', '合法包不得建议阻止执行')
    const integrity = report.dimensions.find((d) => d.id === 'integrity')
    assert.equal(integrity?.score, 100, '结构完整性必须满分：' + JSON.stringify(integrity?.issues))
    assert.ok(report.healthScore >= 60, '健康评分不得落进 critical 区间：' + report.healthScore)

    // ② 与 /plan 同口径：同一份包直接算计划，对象数/冲突数逐项相等
    const plan = await makeImporter(BUNDLE_ZIP_LIMITS).createImportPlan(zipPath, { strategy: 'merge', resolutions: {}, pathMappings: [] })
    assert.ok(plan.items.length > 0, '计划不得为空')
    assert.equal(report.willApply.itemCount, plan.items.length, '咨询的对象数必须等于 /plan 的对象数')
    assert.equal(report.willApply.conflicts, plan.items.filter((i) => i.kind === 'Conflict').length, '冲突数必须同口径')
    assert.equal(report.willApply.dryRun, true)

    // ③ 同一份包换个「对它而言太小」的限额 → 只报读不出，不冒充路径越界（原故障机理）
    const tight = await readExportZipSource({ type: 'export-zip', id: zipPath }, zipPath, {
      limits: { ...BUNDLE_ZIP_LIMITS, maxCompressedBytes: 64 },
      memoryBudget,
    })
    assert.ok(tight.zipParseFailure !== null, '限额不足必须报解析失败')
    assert.equal(tight.zipSlipIssues.length, 0, '限额不足不是路径越界')
  })
})

/**
 * 原故障的**直接**回归（470 MB 级包的最小复现）：中央目录声明的压缩总量超过 DEFAULT 的
 * 200 MiB 上限时，`parseZip` 会抛「ZIP 压缩数据总量超过上限」，而这份包本身完全合法。
 *
 * 造价 ≈ 5 s / ≈700 MiB 峰值（205 MiB 不可压缩载荷 + 同等大小的 deflate 输出），换来的是一条
 * 能真正复现「自产包被自己的咨询判死」的用例 —— 小包永远碰不到这个上限。
 */
test('回归：声明的压缩总量 > 200 MiB（DEFAULT 上限）的合法包，咨询读得出来且不报路径越界', async () => {
  await withTmp(async (dir) => {
    const MIB = 1024 * 1024;
    // 分区布尔表用注册表派生的 `buildSectionFlags`（与真实导出同一份实现）：只声明 settings，
    // 其余全 false。手抄 15 项清单既会出现字符串索引（TS7053），也会在新增分区时悄悄漏掉。
    const sectionFlags = buildSectionFlags(['settings']);
    const manifest = buildManifest({
      exporterVersion: '0.1.54',
      dshVersion: '0.1.54',
      platform: 'win32',
      arch: 'x64',
      sections: sectionFlags,
      containsSecrets: false,
      encrypted: false,
      encryption: null,
    });
    const entries = [
      { name: 'config/settings.json', data: Buffer.from(JSON.stringify({ version: 1, namespaces: { general: { value: { theme: 'dark' } } } }), 'utf8') },
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
      // 205 MiB 随机内容（deflate 压不动）→ 中央目录的压缩总量必然越过 DEFAULT 的 200 MiB
      { name: 'sessions/big.jsonl', data: crypto.randomBytes(205 * MIB) },
    ];
    const checksums = buildChecksums(entries.slice(0, 2));
    entries.push({ name: 'integrity/checksums.json', data: Buffer.from(JSON.stringify(checksums), 'utf8') });
    const zipPath = path.join(dir, 'big.zip');
    await writeZip(zipPath, entries);

    // ① 原故障机理：DEFAULT 限额下连解析都过不去
    assert.throws(() => openZipFile(zipPath, DEFAULT_ZIP_SAFETY_LIMITS), 'DEFAULT 限额必须拒绝这份包（否则本用例失去意义）');

    // ② 咨询走 BUNDLE ⇒ 读得出来，且失败语义正确（不是 zipSlipIssues）
    const ref = { type: 'export-zip' as const, id: zipPath };
    const data = await readExportZipSource(ref, zipPath, { memoryBudget: { freeBytes: 16 * 1024 * MIB, ratio: 0.75 } });
    assert.equal(data.zipParseFailure, null, 'BUNDLE 限额下必须读成功：' + String(data.zipParseFailure));
    assert.equal(data.zipSlipIssues.length, 0, '合法包不得报路径越界');
    assert.ok(data.manifest !== null);
    assert.equal(data.manifest?.schemaVersion, 1);
  });
});
