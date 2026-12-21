/**
 * 路由组：定时全量备份与导出产物管理（backup-schedule / run / backup-files / delete）。
 *
 * W1（host-entry#F-02/#F-03）：路由只在这里声明一次 —— endpoint({ path, methods }, handler) 的
 * path/methods 就是唯一声明处；围栏、方法判定与顶层异常处理由 src/routes/kit.ts 在注册点统一提供。
 */

import { endpoint, queryParam, readJsonBody, requireJsonObject, writeJson } from './kit.ts'
import { engineMsg } from './messages.ts'
import { currentOperationRunId, updateCurrentOperation } from '../core/run-registry.ts'
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import { deleteBackupFile, isValidBackupFileName, listBackupFiles } from '../sync/backup-files.ts'
import { readBackupSchedule, writeBackupSchedule } from '../sync/backup-schedule-config.ts'
import type { BackupScheduleConfig } from '../sync/backup-schedule-config.ts'
import { DEFAULT_RETENTION_POLICY } from '../sync/retention-policy.ts'
import type { RetentionPolicy } from '../sync/retention-policy.ts'
import { AUTO_BACKUP_PREFIX } from '../sync/backup-files.ts'
import {
  MARKET_RETENTION_DEFAULT_MS,
  TMP_RETENTION_DEFAULT_MS,
  EXPORTS_RETENTION_DEFAULT_MS,
  cleanupCaches,
} from '../core/cache-cleaner.ts'
import type { CacheCleanupSection } from '../core/cache-cleaner.ts'
import { scanDiskUsage } from '../core/disk-usage.ts'
import type { DiskUsageArea, DiskUsageDirs, DiskUsagePolicyInput, DiskUsageReport, DiskUsageScanOptions } from '../core/disk-usage.ts'
import {
  applyDiskDelete,
  isDiskDeleteArea,
  normalizeDiskDeleteAreas,
  ownLockArtifactFilter,
  previewDiskDelete,
} from '../core/disk-delete.ts'
import type { DiskDeleteAreaId } from '../core/disk-delete.ts'
import { createSwrCache } from '../utils/cache/scan-cache.ts'
import type { SwrCache } from '../utils/cache/scan-cache.ts'
import type { DiskUsageCleanCategory } from '../ui/types.ts'
import { validateBackupScheduleDraft } from '../ui/backup-schedule.ts'
import { join as joinPath } from 'node:path'


/**
 * 磁盘体检子区 → 物理目录（`$DSH_HOME/dsh-config-manager` 下的固定布局，单一映射点）。
 *
 * 注意这里**没有** `rollback-points`：回滚点库与遗留 `checkpoints/` 的位置由 core 按
 * `dataDir + ROLLBACK_POINTS_DIR`（与引擎常量逐字一致，有源码级守卫）与 `LEGACY_DATA_DIRS`
 * 推导（见 `src/core/disk-usage.ts` 的 `diskUsageDirOf`）——宿主路由与离线 CLI 因此不可能
 * 各写一份目录名而漂移。
 */
function diskUsageDirsOf(env: RoutesEnv): DiskUsageDirs {
  const { dataDir, marketDir, tmpDir, snapshotsDir, exportsDir } = env
  // `syncRootDir` 缺省回落本档案作用域目录：只有 syncDir 的装配面（未类型化夹具 / 手工装配）
  // 就是历史单作用域布局，此时 syncDir === syncRootDir（见 syncScopeOrDefault）。
  const syncRootDir = env.syncRootDir ?? env.syncDir
  return {
    dataDir,
    exportsDir,
    snapshotsDir,
    // 同步历史/快照/工作副本都在 <dataDir>/sync 下（Git 通道另有 .git 工作副本，一并计入）。
    // 用 syncRootDir 而不是本档案的 syncDir：体检要看**整棵** sync/（含 sync-profiles/<p>/），
    // 否则切到别的档具体检会把其它档案的同步数据当成不存在。
    syncDir: syncRootDir,
    marketCacheDir: joinPath(marketDir, 'cache'),
    marketWorkDir: joinPath(marketDir, 'work'),
    tmpDir,
    logsDir: joinPath(dataDir, 'logs'),
    bootStateDir: joinPath(dataDir, 'boot-state'),
    migrationHistoryDir: joinPath(dataDir, 'migration-history'),
    transactionsDir: joinPath(dataDir, 'transactions'),
    locksDir: joinPath(dataDir, 'locks'),
    vaultDir: joinPath(dataDir, 'vault'),
  }
}

/** 体检/清理共用的保留期口径（与 cache-cleaner 缺省逐字一致；定时备份前缀豁免同源） */
async function diskUsagePolicyOf(env: RoutesEnv): Promise<{ policy: DiskUsagePolicyInput; retention: RetentionPolicy }> {
  // 定时备份配置全机一份（sync/backup-schedule.json）：排期与保留策略不属于任何单个档案。
  const schedule = await readBackupSchedule(env.syncRootDir ?? env.syncDir)
  return {
    policy: {
      tmpRetentionMs: TMP_RETENTION_DEFAULT_MS,
      exportsRetentionMs: EXPORTS_RETENTION_DEFAULT_MS,
      marketRetentionMs: MARKET_RETENTION_DEFAULT_MS,
      // 定时备份产物不按天回收（保留策略归 BackupScheduler）——「已超期」统计必须排除它们
      exportsExemptPrefix: AUTO_BACKUP_PREFIX,
    },
    retention: schedule.retention ?? DEFAULT_RETENTION_POLICY,
  }
}

/**
 * 体检报告（GET /disk-usage 与清理后的刷新共用同一份组装）。
 *
 * `usage`：已经扫好的结果（清理路径的「清理后复扫」直接喂进来，省掉一次整树遍历）。
 * 不传就现扫一遍。
 */
async function diskUsageReportOf(
  env: RoutesEnv,
  usage?: DiskUsageReport,
  scanOptions?: Pick<DiskUsageScanOptions, 'locksFilter'>,
): Promise<DiskUsageReport> {
  const { policy, retention } = await diskUsagePolicyOf(env)
  const scanned = usage ?? await scanDiskUsage({ dirs: diskUsageDirsOf(env), policy, ...scanOptions })
  // 定时备份产物的「保留最近 N 个」口径如实回传：界面要解释「为什么有的备份不会被自动回收」
  const backups = await listBackupFiles(env.exportsDir)
  const latest = backups[0]
  return {
    ...scanned,
    backupRetention: {
      keepLast: retention.keepLast,
      latestBackupBytes: latest?.sizeBytes ?? 0,
      latestBackupAt: latest === undefined ? null : new Date(latest.mtimeMs).toISOString(),
    },
  }
}

/**
 * 磁盘体检缓存的新鲜期。
 *
 * 10 s 的含义：同一屏上「点开环境页 → 点刷新 → 清理完自动刷新」这一串操作只走一次真实扫描；
 * 超过 10 s 后**读路径仍然立即返回旧值**，只是同时排一轮后台续扫（见 `core/scan-cache.ts`）。
 * 数字准确性由「过期续扫 + 写操作后 seed」保证，不靠让用户等。
 */
export const DISK_USAGE_CACHE_TTL_MS = 10_000

/**
 * 后台续扫的最小间隔：反复切页签回来不该把磁盘打满。
 *
 * 取值要小于 `DISK_USAGE_CACHE_TTL_MS`：否则「过期后立刻回来」会被冷却挡掉，
 * 界面就一直显示旧数字（10 s 新鲜期 + 3 s 冷却 = 最坏 13 s 内必有一轮续扫）。
 */
const DISK_USAGE_REFRESH_COOLDOWN_MS = 3_000

/** 按「目录布局」分桶缓存：不同 env（测试的临时目录、多个档案）不会互相命中。 */
const diskUsageCaches = new Map<string, SwrCache<DiskUsageReport>>()

function diskUsageCacheKey(env: RoutesEnv): string {
  const dirs = diskUsageDirsOf(env)
  // 这些目录决定「扫出来是什么」，任一变化（换档案 / 换 dataDir / 测试夹具）都必须是另一个 key
  return [
    dirs.dataDir,
    dirs.exportsDir,
    dirs.snapshotsDir,
    dirs.syncDir,
    dirs.marketCacheDir,
    dirs.marketWorkDir,
    dirs.tmpDir,
  ].join('\u0000')
}

/** 取本 env 的体检缓存（首次访问时建） */
export function diskUsageCacheOf(env: RoutesEnv): SwrCache<DiskUsageReport> {
  const key = diskUsageCacheKey(env)
  const cached = diskUsageCaches.get(key)
  if (cached !== undefined) return cached
  const cache = createSwrCache<DiskUsageReport>({
    ttlMs: DISK_USAGE_CACHE_TTL_MS,
    refreshCooldownMs: DISK_USAGE_REFRESH_COOLDOWN_MS,
    run: () => diskUsageReportOf(env),
  })
  diskUsageCaches.set(key, cache)
  return cache
}

/** 作废全部磁盘体检缓存（测试用；写操作走 `seed()` 而不是清空） */
export function clearDiskUsageCache(): void {
  diskUsageCaches.clear()
}

/**
 * 执行一次**手动**清理。缺省只清「可重建的缓存与暂存」（tmp + 市场缓存/工作副本）
 * —— 它们随时可重建，清掉不影响任何用户数据；`categories` 可选加入 `expired-exports`
 * （只删**已超过保留期**的导出产物）。snapshots 与 sync **永不在候选集内**（用户数据/安全网）。
 */
async function runDiskUsageCleanup(env: RoutesEnv, categories: readonly DiskUsageCleanCategory[]): Promise<Record<string, unknown>> {
  const dirs = diskUsageDirsOf(env)
  const { policy } = await diskUsagePolicyOf(env)
  updateCurrentOperation(env.runs, { item: 0, itemTotal: 3, detail: 'scan' })
  const before = await scanDiskUsage({ dirs, policy })
  const wantsTmpMarket = categories.includes('tmp')
  const wantsExpiredExports = categories.includes('expired-exports')

  // 分区白名单 = 用户这次**显式**勾选的动作：没勾 exports 就一个导出文件都不碰
  //（即使有过期项 —— 否则界面写着「只清缓存」却删掉用户的备份）
  const sections: CacheCleanupSection[] = wantsTmpMarket ? ['tmp', 'marketCache', 'marketWork'] : []
  if (wantsExpiredExports) sections.push('exports')
  updateCurrentOperation(env.runs, { item: 1, itemTotal: 3, detail: categories.join(',') })
  const result = await cleanupCaches({
    tmpDir: dirs.tmpDir,
    exportsDir: dirs.exportsDir,
    exportsExemptPrefix: policy.exportsExemptPrefix,
    marketCacheRoot: dirs.marketCacheDir,
    marketWorkRoot: dirs.marketWorkDir,
    // 立即清理只作用于可重建区；exports 仍按保留期（cleanupCaches 内部即如此实现）
    includeRecent: wantsTmpMarket,
    sections,
    tmpRetentionMs: policy.tmpRetentionMs,
    exportsRetentionMs: policy.exportsRetentionMs,
    marketRetentionMs: policy.marketRetentionMs,
  })

  const sectionToArea: Record<string, DiskUsageArea> = {
    tmp: 'tmp',
    marketCache: 'marketCache',
    marketWork: 'marketWork',
    exports: 'exports',
  }
  // 分区级释放量 = 清理前后该子区体积之差（比 result 的计数更贴用户看到的数字）；
  // 目录删空时 freedBytes（旧语义）恒为 0，所以界面/回执一律用这个差值。
  updateCurrentOperation(env.runs, { item: 2, itemTotal: 3, detail: 'rescan' })
  const after = await scanDiskUsage({ dirs, policy })
  updateCurrentOperation(env.runs, { item: 3, itemTotal: 3, detail: 'done' })
  const freedByArea: Partial<Record<DiskUsageArea, number>> = {}
  for (const section of result.sections) {
    const area = sectionToArea[section]
    if (area === undefined) continue
    const delta = (before.areas[area]?.sizeBytes ?? 0) - (after.areas[area]?.sizeBytes ?? 0)
    freedByArea[area] = delta > 0 ? delta : 0
  }

  // 清理后的报告直接复用这次复扫结果：同一份目录再整树走第三遍纯属浪费
  // （清理是用户盯着进度条的写操作，省下的每一秒都是可感知的）。
  const report = await diskUsageReportOf(env, after)
  // 顺手把缓存喂成「清理后」的真相：界面拿到回执与紧接着的 GET 不会回退到清理前的数字。
  diskUsageCacheOf(env).seed(report)
  return {
    ok: true,
    requested: categories,
    excluded: wantsExpiredExports ? [] : ['expired-exports'],
    removed: result.removed,
    freedBytes: result.freedBytesRecursive,
    freedByArea,
    errors: result.errors,
    detail: result.detail,
    report,
  }
}

/** 请求体 areas → 白名单区（去重、固定顺序）；非法返回 null */
function diskDeleteAreasOf(raw: unknown): DiskDeleteAreaId[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null
  for (const item of raw) {
    if (!isDiskDeleteArea(item)) return null
  }
  return normalizeDiskDeleteAreas(raw as DiskDeleteAreaId[])
}

/** 是否有除本次操作自身 run 之外的活跃 run（写门内 trackOperation 登记自己，必须排除） */
function hasOtherActiveRun(env: RoutesEnv): boolean {
  const runs = env.runs as RoutesEnv['runs'] | undefined
  if (runs === undefined) return false
  const selfRunId = currentOperationRunId()
  return runs.listActive().some((run) => run.runId !== selfRunId)
}

/**
 * sync v2 运行态探测：轮次在跑，或任务队列有 queued/running 即视为忙。
 * `syncV2Run` 尚无 RoutesEnv 类型成员（按结构读取）；缺探测能力时抛错让 sync 项 fail-closed。
 */
function diskDeleteSyncBusyProbe(env: RoutesEnv): () => Promise<boolean> {
  return async () => {
    const runHost = (env as RoutesEnv & { syncV2Run?: unknown }).syncV2Run
    if (runHost !== undefined) {
      const host = runHost as { isRunning?: unknown } | null
      if (host === null || typeof host !== 'object' || typeof host.isRunning !== 'function') {
        throw new Error('sync run host probe unavailable')
      }
      if (host.isRunning.call(host)) return true
    }
    const engine = env.syncV2Engine as (RoutesEnv['syncV2Engine'] | null)
    if (engine === undefined || engine === null || typeof engine.listTasks !== 'function') {
      throw new Error('sync task probe unavailable')
    }
    const tasks = await engine.listTasks()
    if (!Array.isArray(tasks)) throw new Error('sync task probe returned non-array')
    return tasks.some((task) => task?.state === 'queued' || task?.state === 'running')
  }
}

export function backupRoutes(env: RoutesEnv): WebRoute[] {
  const {
    backupScheduler,
    exportsDir,
    withMutationGate,
  } = env
  // 定时备份**全机一份**（不是某个档案的同步态）：读写都落 syncRootDir，缺省回落 syncDir（同上）。
  const syncRootDir = env.syncRootDir ?? env.syncDir
  // W4（S6）：定时备份配置 PUT 进 GLOBAL 锁 + SAFE MODE 门；GET 保持只读无锁，同一 path 仍为单条 exact 路由。
  const putBackupSchedule = withMutationGate('backup-schedule-put', async (req, res) => {
    try {
      const body = await readJsonBody(req)
      const parsed = validateBackupScheduleDraft(body)
      if (!parsed.ok) {
        writeJson(res, 400, { error: parsed.error })
        return
      }
      const current = await readBackupSchedule(syncRootDir)
      const next: BackupScheduleConfig = {
        ...current,
        enabled: parsed.value.enabled,
        interval: parsed.value.interval,
        // m-retention：保留策略保存（草稿给了就用草稿值，否则保留既有；缺省由读取层补齐）
        retention: parsed.value.retention ?? current.retention ?? { ...DEFAULT_RETENTION_POLICY },
      }
      if (parsed.value.customSchedule !== undefined) next.customSchedule = parsed.value.customSchedule
      else if (parsed.value.interval !== 'custom') delete next.customSchedule
      // 自定义备份分区：未传（undefined）= 恢复默认推荐，必须显式删除旧值
      if (parsed.value.sections !== undefined) next.sections = parsed.value.sections
      else delete next.sections
      if (parsed.value.sections?.includes('sessions') && parsed.value.sessionsLimit !== undefined) {
        next.sessionsLimit = parsed.value.sessionsLimit
      } else {
        delete next.sessionsLimit
      }
      if (parsed.value.includeItems !== undefined) {
        next.includeItems = parsed.value.includeItems
      } else {
        delete next.includeItems
      }
      await writeBackupSchedule(syncRootDir, next)
      await backupScheduler.reload()
      writeJson(res, 200, { ok: true, schedule: next })
    } catch (error) {
      writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  })
  return [
    // ------------------------------------------------------- disk-usage（只读体检）
    // 界面「磁盘占用」卡的数据源：按子区回传字节数/文件数 + 各保留期的「已到期」量。
    // 零写入、零敏感（只有本机目录布局与体积）；子区读不到时如实标 unreadable（绝不显示 0 诱导）。
    //
    // 响应恒含两块**此前不可见**的占用（都是 protected，只报告、绝不进清理候选）：
    //  ① report.areas['rollback-points']   回滚点库（dataDir/rollback-points，工作区+会话两态的恢复入口）；
    //  ② report.legacy[]                   遗留数据（结构可容纳多条；当前一条 legacy-checkpoints =
    //                                      旧 checkpoints/ 目录，插件已不再读取、也不代删）。
    // 已超期/可回收字段只对 retained / regenerable 子区有值，这两块恒为空/undefined。
    //
    // 缓存（`core/scan-cache.ts`）：整树遍历是本插件最贵的只读动作（本机 19,295 文件 ≈ 1.4 s，
    // 真机 home 通常更大），而界面每次切回环境页都会请求它。因此：
    //  - 缺省：命中缓存立即返回；过期时**先回旧值**并排一轮后台续扫（用户不等第二轮扫描）；
    //  - `?fresh=1`：用户点了「刷新」/「重新体检」—— 绕过缓存与新鲜期，本次必须重算；
    //  - 写操作（清理）完成后 `seed()` 成清理后的真相，回执与下一次 GET 一致。
    endpoint({ path: '/api/dsh-config-manager/disk-usage', methods: ['GET'] }, async (req, res) => {
      try {
        const cache = diskUsageCacheOf(env)
        const url = new URL(req.url ?? '/', 'http://localhost')
        const report = queryParam(url, 'fresh') === '1'
          ? await cache.force()
          : (await cache.read()).value
        writeJson(res, 200, { ok: true, report })
      } catch (error) {
        writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }),
    // ------------------------------------------------- disk-usage/cleanup（手动清理）
    // 缺省只清可重建的缓存/暂存（tmp + 市场缓存 + 市场工作副本，忽略保留期整块清）；
    // categories 可加入 'expired-exports'（只删已超保留期的导出产物，豁免定时备份）。
    // **snapshots / sync 永不在候选集内**（用户数据与安全网）；**回滚点库
    // （report.areas['rollback-points']）与遗留数据（report.legacy[]）同样永不进候选** ——
    // 上面的 categories 白名单就是逐条判据（源级守卫见 src/core/disk-usage.test.ts）。
    // 走 mutation gate：同一时刻只允许一个写操作。
    endpoint({ path: '/api/dsh-config-manager/disk-usage/cleanup', methods: ['POST'] }, withMutationGate('disk-usage-cleanup', async (req, res) => {
      try {
        const body = await readJsonBody(req)
        const raw = typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)['categories']
          : undefined
        const categories: Array<'tmp' | 'expired-exports'> = []
        if (Array.isArray(raw)) {
          for (const item of raw) {
            if (item === 'tmp' || item === 'expired-exports') categories.push(item)
          }
        }
        if (categories.length === 0) {
          writeJson(res, 400, { error: "categories must be a non-empty array of 'tmp' | 'expired-exports'" })
          return
        }
        writeJson(res, 200, await runDiskUsageCleanup(env, categories))
      } catch (error) {
        writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    })),
    // ------------------------------------------------ disk-usage/delete（按区整块删除）
    // preview：只读零写入（不过写门），按当前盘面算出 bytes/fileCount 与确定性 planId；
    // apply：过写门（GLOBAL 环境锁 + SAFE MODE），锁内重算比对 planId，不符 409 plan-changed 零删除；
    // 逐区删除（单区失败不中断其它区），返回逐项结果 + fresh report 并把缓存 seed 成新真相。
    // `journaled: false`：本次不往待删的 transactions/ 写自己的 journal（否则会删掉收尾所需 journal）。
    endpoint({ path: '/api/dsh-config-manager/disk-usage/delete', methods: ['POST'] }, async (req, res) => {
      let body: Record<string, unknown>
      try {
        body = await requireJsonObject(req)
      } catch (error) {
        writeJson(res, 400, { error: error instanceof Error ? error.message : 'invalid JSON body' })
        return
      }
      const action = body['action']
      if (action !== 'preview' && action !== 'apply') {
        writeJson(res, 400, { error: "action must be 'preview' or 'apply'" })
        return
      }
      if (action === 'preview') {
        const areas = diskDeleteAreasOf(body['areas'])
        if (areas === null) {
          writeJson(res, 400, { error: 'areas must be a non-empty array of known disk area ids' })
          return
        }
        try {
          const preview = await previewDiskDelete({ dirs: diskUsageDirsOf(env), areas })
          writeJson(res, 200, { ok: true, ...preview })
        } catch (error) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      const rawPlanId = body['planId']
      if (typeof rawPlanId !== 'string' || rawPlanId.trim() === '') {
        writeJson(res, 400, { error: 'planId is required when action is apply' })
        return
      }
      const planId = rawPlanId.trim()
      const gated = withMutationGate('disk-usage-delete', async (_gatedReq, gatedRes, lockCtx) => {
        try {
          const ownLockInstanceId = lockCtx?.token?.instanceId ?? null
          const outcome = await applyDiskDelete({
            dirs: diskUsageDirsOf(env),
            planId,
            ownLockInstanceId,
            runtime: {
              otherRunActive: hasOtherActiveRun(env),
              syncBusy: diskDeleteSyncBusyProbe(env),
            },
          })
          if (outcome.kind === 'plan-changed') {
            writeJson(gatedRes, 409, { error: 'plan-changed' })
            return
          }
          const report = await diskUsageReportOf(env, undefined, {
            locksFilter: ownLockArtifactFilter(ownLockInstanceId),
          })
          diskUsageCacheOf(env).seed(report)
          writeJson(gatedRes, 200, {
            ok: true,
            freedBytes: outcome.freedBytes,
            items: outcome.items,
            report,
          })
        } catch (error) {
          writeJson(gatedRes, 500, { error: error instanceof Error ? error.message : String(error) })
        }
      }, { journaled: false })
      await gated(req, res)
    }),
    // 定时全量备份设置（GET 读 / PUT 存 sync/backup-schedule.json；无敏感字段）：
    // 保存后重排调度器（reload）；恒不含 secret、不加密（与自动同步同语义）。
    // 与全仓一致：每个方法分支都过 loopback fence（guard）——其他 /api/dsh-config-manager/*
    // 路由全部首行 guard，新增路由不得遗漏（安全不变量：仅 loopback + 同源可访问）。
    endpoint({ path: '/api/dsh-config-manager/backup-schedule', methods: ['GET', 'PUT'] }, async (req, res) => {
      if (req.method === 'GET') {
        try {
          writeJson(res, 200, { schedule: await readBackupSchedule(syncRootDir) })
        } catch (error) {
          writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
        }
        return
      }
      if (req.method === 'PUT') {
        await putBackupSchedule(req, res)
        return
      }
      writeJson(res, 405, { error: `method ${req.method} not allowed` })
    }),
    // ------------------------------------------------- backup-schedule/run
    // 立即执行一次全量备份（复用 BackupScheduler.runOnce，同一时刻防重）：
    // 返回执行结果（status/zip/skipReason/error）+ 最新配置（含 lastRun 状态）。
    // issue #43：这是**用户手动**触发（概览「立即备份」/ 快照空态 CTA），故 manual: true 绕过
    // 自动调度开关 enabled —— 缺省 enabled:false 时旧行为是按钮静默空转；自动/启动路径不受影响。
    // 同全仓：loopback fence（guard）——远程调用方不得触发宿主写盘操作。
    endpoint({ path: '/api/dsh-config-manager/backup-schedule/run', methods: ['POST'] }, async (req, res) => {
      try {
        const run = await backupScheduler.runOnce({ manual: true })
        const schedule = await readBackupSchedule(syncRootDir)
        writeJson(res, 200, { ok: true, run, schedule })
      } catch (error) {
        writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }),
    // ------------------------------------------------------ backup-files
    // 导出产物管理（m-backup-files）：列出 exports/*.zip（名称/大小/时间/来源，
    // 时间倒序）+ 删除单个备份文件。下载复用 /download（roots 已含 exportsDir）。
    // 安全：删除只接受文件名（服务端 basename 校验防路径穿越）；恒 loopback guard。
    endpoint({ path: '/api/dsh-config-manager/backup-files', methods: ['GET'] }, async (req, res) => {
      try {
        // 备份文件列表要驱动「导入」的解锁判定（issue #55）→ 逐文件探测容器形态；
        // 其它调用方（磁盘体检 / 保留策略）保持不探测的快速路径。
        writeJson(res, 200, { ok: true, files: await listBackupFiles(exportsDir, { withContainerKind: true }) })
      } catch (error) {
        writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    }),
    endpoint({ path: '/api/dsh-config-manager/backup-files/delete', methods: ['POST'] }, withMutationGate('backup-file-delete', async (req, res) => {
      try {
        const body = await readJsonBody(req)
        const name = typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>)['name']
          : undefined
        if (!isValidBackupFileName(name)) {
          writeJson(res, 400, { error: engineMsg('route.backup.fileNameInvalid') })
          return
        }
        const removed = await deleteBackupFile(exportsDir, name)
        writeJson(res, 200, { ok: true, removed })
      } catch (error) {
        writeJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
      }
    })),
  ]
}
