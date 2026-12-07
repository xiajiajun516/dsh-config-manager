/**
 * 自动档在生产路径上真的传到位了：**队列 → runPending → 扫描作用域**。
 *
 * 为什么这条断言必须跑调度器那一段而不是直接构造 scope：上一轮只证明了
 * `makeScanScope({trigger:'auto'})` 会剥掉 pluginData，但生产路径上根本没人传这个档位 ——
 * 「接线没接」和「接线接错了」在单测里长得一样。这里走真实队列 + 真实 `runPending`，
 * 只有当 trigger 真的从 `task.payload.trigger` 传进扫描作用域时，断言才会通过。
 *
 * 钉住三件事：
 *  ① `timer` 触发的任务 → 扫描档位 = auto ⇒ pluginData 被剥掉，`excluded` 读出 `auto-tier-excluded`，
 *     装配出来的载荷里确实没有 pluginData 对象；
 *  ② `manual` 触发的任务 → 档位 = manual ⇒ pluginData 照常按白名单参与；
 *  ③ 没有任务上下文时缺省 `manual`（直接预览不该被当成自动同步）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../../../core/types.ts'
import type { SectionId } from '../../../schema/types.ts'
import type { SyncRunResult } from '../coordinator/sync-group.ts'
import { defaultSyncSelection, SYNC_SELECTION_SCHEMA_VERSION } from '../../sync-selection.ts'
import type { SyncSelection } from '../../sync-selection.ts'
import { getSyncV2Queue } from './queue-registry.ts'
import { enqueueSyncTask, runPending } from './runner.ts'
import type { SyncRunnerEngine } from './runner.ts'
import { makeSectionScanLocal } from './section-scan.ts'
import { makeScanScope, readScanScope } from './scan-scope.ts'
import type { SyncScanScope } from './scan-scope.ts'
import { currentScanTrigger, scanTriggerOf, withScanTrigger } from './run-trigger.ts'

const HOST = {} as HostContext
const NOW = () => 1_764_000_000_000

function advanced(extra: Partial<SyncSelection>): SyncSelection {
  return {
    ...defaultSyncSelection(),
    schemaVersion: SYNC_SELECTION_SCHEMA_VERSION,
    mode: 'advanced',
    sections: ['skills', 'pluginData'],
    ...extra,
  }
}

function adapter(id: SectionId, files: Record<string, number>, units?: (o: ExportOptions) => readonly string[] | undefined): ConfigAdapter<unknown> {
  return {
    id,
    displayName: id,
    defaultIncluded: false,
    portability: 'deviceSpecific',
    fileCollection: true,
    export: async (_ctx: HostContext, options: ExportOptions) => {
      const allow = units?.(options)
      const picked = allow === undefined
        ? files
        : Object.fromEntries(Object.entries(files).filter(([rel]) => allow.some((u) => rel.startsWith(u.slice('pluginData:'.length)))))
      const entries = Object.entries(picked).map(([relativePath, size]) => ({ relativePath, data: new Uint8Array(size) }))
      const section: ExportSection<unknown> = {
        sectionId: id,
        data: { version: 1, files: [] },
        files: entries,
        counts: { files: entries.length },
        warnings: [],
      }
      return section
    },
  } as unknown as ConfigAdapter<unknown>
}

async function tmpPair(): Promise<{ base: string; syncDir: string; syncRootDir: string; cleanup: () => Promise<void> }> {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-run-trigger-'))
  const syncDir = path.join(base, 'profile', 'sync')
  const syncRootDir = path.join(base, 'root-sync')
  await fs.mkdir(syncDir, { recursive: true })
  await fs.mkdir(syncRootDir, { recursive: true })
  return { base, syncDir, syncRootDir, cleanup: async () => { await fs.rm(base, { recursive: true, force: true }) } }
}

test('档位映射：manual 之外一律自动档；没有上下文时缺省手动', async () => {
  assert.equal(scanTriggerOf('manual'), 'manual')
  assert.equal(scanTriggerOf('timer'), 'auto')
  assert.equal(scanTriggerOf('startup'), 'auto')
  assert.equal(scanTriggerOf('remote-change'), 'auto')
  assert.equal(scanTriggerOf(undefined), 'auto', '未知来源按自动档处理（fail-closed）')
  assert.equal(currentScanTrigger(), 'manual', '没有任务上下文 = 手动（预览不该被当成自动同步）')
  assert.equal(withScanTrigger('auto', () => currentScanTrigger()), 'auto')
  assert.equal(currentScanTrigger(), 'manual', '上下文不泄漏到外面')
  // 异步上下文同样成立
  assert.equal(await withScanTrigger('auto', async () => currentScanTrigger()), 'auto')
})

/** 造一个「通过真实队列跑一轮」的引擎：runSync 里按生产顺序调扫描作用域 + 扫一次载荷。 */
function captureEngine(deps: { syncDir: string; syncRootDir: string; selection: () => SyncSelection; seen: SyncScanScope[] }): SyncRunnerEngine {
  return {
    async runSync(): Promise<SyncRunResult> {
      // 与生产一致：作用域从**不显式传 trigger**（让它走环境档位），再拿它去扫
      const scope = makeScanScope({
        syncDir: deps.syncDir,
        syncRootDir: deps.syncRootDir,
        selection: () => deps.selection(),
        readBackup: async () => ({ includeItems: { pluginData: ['pluginData:.from/backup'] } }),
      })
      const facts = await scope()
      deps.seen.push(facts)
      const scan = makeSectionScanLocal({
        adapters: [
          adapter('skills', { 'alpha/SKILL.md': 3 }),
          adapter('pluginData', { '.a/data/x': 4, '.from/backup/y': 5 }, (o) => o.includeItems?.['pluginData']),
        ],
        host: HOST,
        now: NOW,
        scope,
      })
      const result = await scan(null)
      deps.seen.push({
        ...facts,
        // 复用同一结构传载荷路径：断言侧只看 objects 是否含 pluginData 前缀
        includeItems: { pluginData: Object.keys(result.manifest.objects) },
      })
      return { verdict: 'PASS', outcomes: [] } as unknown as SyncRunResult
    },
  }
}

test('调度器路径：timer 任务 ⇒ 扫描档位 auto，pluginData 被剥且原因可读、载荷里没有它', async () => {
  const dirs = await tmpPair()
  try {
    const queue = getSyncV2Queue(dirs.syncDir)
    const sel = advanced({ pluginDataInclude: ['pluginData:.a/data'] })
    const seen: SyncScanScope[] = []
    const engine = captureEngine({ syncDir: dirs.syncDir, syncRootDir: dirs.syncRootDir, selection: () => sel, seen })
    await enqueueSyncTask(queue, { groupId: 'g1', providerId: 'p1', sections: ['skills', 'pluginData'], trigger: 'timer' })
    const report = await runPending(queue, engine, {
      buildRequest: (task) => ({ groupId: task.groupId, runKey: task.id, trigger: 'timer', direction: 'push', baseline: null, remote: { status: 'missing' }, plan: [] } as never),
    })
    assert.equal(report.claimed, 2, '两个分区各一条任务')

    const autoFacts = seen.filter((facts) => facts.excluded.some((e) => e.section === 'pluginData'))
    assert.ok(autoFacts.length > 0, `必须有一轮读到 excluded：${JSON.stringify(seen)}`)
    for (const facts of autoFacts) {
      assert.equal(facts.sections.includes('pluginData'), false, '自动档下 pluginData 不得进扫描面')
      assert.deepEqual(facts.excluded.find((e) => e.section === 'pluginData'), { section: 'pluginData', reason: 'auto-tier-excluded' })
      assert.ok(facts.sections.includes('skills'), 'portable 分区照旧参与')
    }

    // 载荷断言：没有任何 pluginData 对象路径（'.a/data/x' 或 '.from/backup/y'）
    const payloadPaths = seen.flatMap((facts) => facts.includeItems['pluginData'] ?? [])
    assert.equal(payloadPaths.some((p) => p.includes('.a/data/x') || p.includes('.from/backup/y')), false, JSON.stringify(payloadPaths))
  } finally { await dirs.cleanup() }
})

test('调度器路径：manual 任务 ⇒ pluginData 按白名单参与（自动档的剥离不会误伤手动同步）', async () => {
  const dirs = await tmpPair()
  try {
    const queue = getSyncV2Queue(dirs.syncDir)
    const sel = advanced({ pluginDataInclude: ['pluginData:.a/data'] })
    const seen: SyncScanScope[] = []
    const engine = captureEngine({ syncDir: dirs.syncDir, syncRootDir: dirs.syncRootDir, selection: () => sel, seen })
    await enqueueSyncTask(queue, { groupId: 'g2', providerId: 'p1', sections: ['pluginData'], trigger: 'manual' })
    await runPending(queue, engine, {
      buildRequest: (task) => ({ groupId: task.groupId, runKey: task.id, trigger: 'manual', direction: 'push', baseline: null, remote: { status: 'missing' }, plan: [] } as never),
    })
    const last = seen[seen.length - 1]!
    assert.equal(last.sections.includes('pluginData'), true, '手动档必须带 pluginData')
    assert.equal(last.excluded.some((e) => e.section === 'pluginData' && e.reason === 'auto-tier-excluded'), false)
    const paths = last.includeItems['pluginData'] ?? []
    assert.equal(paths.some((p) => p.includes('.a/data/x')), true, JSON.stringify(paths))
    assert.equal(paths.some((p) => p.includes('.from/backup/y')), false, '白名单外的区域不带')
  } finally { await dirs.cleanup() }
})

test('没有任务上下文时 readScanScope 走手动档（不显式传 trigger 也不会误剥）', async () => {
  const dirs = await tmpPair()
  try {
    const scope = await readScanScope({
      syncDir: dirs.syncDir,
      syncRootDir: dirs.syncRootDir,
      selection: () => advanced({ pluginDataInclude: ['pluginData:.a/data'] }),
      readBackup: async () => ({ includeItems: {} }),
    })
    assert.equal(scope.sections.includes('pluginData'), true)
    assert.equal(scope.excluded.some((e) => e.section === 'pluginData'), false)
  } finally { await dirs.cleanup() }
})
