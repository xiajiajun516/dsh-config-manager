/**
 * 路由组：覆盖体检（`/api/dsh-config-manager/coverage-audit`）。
 *
 * 为什么一个 path 两个方法（计划 D7 / §3d.4，不是笔误）：DSH webServer 的硬约束是
 * 「同一 path 只能注册一次」，而体检要同时服务两种调用形态 —— 浏览器的 `postJson`（参数在
 * body：`src/ui/types.ts` 的 `CoverageAuditRequest`）与 CLI/调试的 `GET ?offset=&limit=`。
 * 拆成两个 path 会平白多一条路由（计数、围栏面、parity 快照都要跟着涨），所以按既有先例
 * （`path-browse`、`star-prompt`）在**同一条声明**里按 `req.method` 分发。
 *
 * 语义与边界
 * ----------
 * - **只读**：整条链路只有 `readdir` / `lstat`（`src/routes/audit-fs.ts`），不写盘、不读字节、
 *   不读 ZIP、不过 mutation gate —— 体检不该让任何写权限被牵进来；
 * - **有界**：预算取引擎冻结常量 `AUDIT_LIMITS`（30 s / 200k / 8 层），触顶如实回
 *   `partial:true` + `partialReason:'budget'` + `totals.unscanned`；外层再套 45 s 时限，
 *   防止「某个目录 stat 悬挂」把请求挂住（引擎的时间预算只在目录边界检查）；
 * - **分页**：`offset`/`limit` 只切 `entries`（一页最多 200 条，与 §3b「摘要行 ≤200」同口径）；
 *   `totals` / `buckets` / `sections` 始终是**整份体检**的结论，分页不改它们；
 * - **会话**：缺省把 `sessions/` 也算进覆盖（真话），要跳过时传 `includeSessions:false`
 *   （GET 用 `?sessions=0`）；
 * - **脱敏**（§3q.2）：`report.home` 在响应里折成 `<dsh-home>` —— 客户端不需要本机绝对路径，
 *   而绝对路径会带上用户名；引擎内部（与 TTL 缓存 key）仍用绝对路径；
 * - **失败**：`ok:false` 不抛异常，那是「这次体检没得出可信结论」这一正常结果
 *   （`audit-unreadable` / `audit-budget`），文案由客户端按字典键渲染 —— 引擎与路由都不写
 *   user-facing 文本；
 * - **对账（`mode:'compare'`）不在本条**：计划 line 198 把它归给 S6 `dcm audit --compare` 与
 *   S8 的视图，这里显式 501，绝不把 compare 请求静默当成本机体检。
 */
import type { IncomingMessage } from 'node:http'

import { endpoint, queryParam, readJsonBody, writeJson, writeJsonError } from './kit.ts'
import { engineMsg } from './messages.ts'
import type { WebRoute } from './kit.ts'
import type { RoutesEnv } from './context.ts'
import { withTimeout } from './route-support.ts'
import { createHostAuditFs } from './audit-fs.ts'
import { AUDIT_LIMITS, runCoverageAudit } from '../core/coverage-audit.ts'
import type { AuditClock, AuditFs, AuditLimits, CoverageAuditCache } from '../core/coverage-audit.ts'
import { createSwrCache } from '../utils/cache/scan-cache.ts'
import type { SwrCache } from '../utils/cache/scan-cache.ts'
import { parseAuditReport } from '../schema/audit-report.ts'
import type { AuditReport } from '../schema/audit-report.ts'
import { DEFAULT_MAX_JSON_BYTES } from '../utils/json.ts'
import type { CoverageAuditResponse } from '../ui/types.ts'

/**
 * 本组唯一一条路由的路径（计数口径见 `src/routes/kit.ts` 头注释）。
 *
 * ⚠️ 必须与 `auditRoutes()` 里 `endpoint({ path: '…' })` 的**字面量**逐字节相同：
 * `tests/route/route-parity.test.ts` 的解析器只认 `path: '<字面量>'` 或 `path: API.<键>`
 * （`API` 常量表只登记 `src/index.ts` 自己保留的那 7 条，且该文件行数已顶到棘轮上限、不允许再长），
 * 因此声明处只能内联字面量。两处一致由 `src/routes/audit.test.ts` 的
 * `spec.path === COVERAGE_AUDIT_PATH` 钉住 —— 漂移即红灯，不会静默少一条路由。
 */
export const COVERAGE_AUDIT_PATH = '/api/dsh-config-manager/coverage-audit'

/** `report.home` 在 HTTP 响应里的占位符（§3q.2；绝对路径只留给 CLI `--absolute`） */
export const HOME_PLACEHOLDER = '<dsh-home>'

/** 请求体上限：与「外部喂进来的巨型 JSON」同一个闸门（`src/utils/json.ts` 的 64 MiB） */
export const AUDIT_MAX_BODY_BYTES = DEFAULT_MAX_JSON_BYTES

/** 单页上限（与 `src/ui/types.ts` 的「宿主夹到 200」同一口径） */
export const AUDIT_PAGE_LIMIT_MAX = 200

/** 单页缺省（同上） */
export const AUDIT_PAGE_LIMIT_DEFAULT = 200

/**
 * 端点级时限：比引擎的 30 s 预算宽，只用来兜「引擎检查不到的地方」（根 readdir、单次 stat 悬挂）。
 * 引擎自己的预算正常会先触发并给出 `partial:true`。
 */
const AUDIT_ENDPOINT_TIMEOUT_MS = 45_000

const SYSTEM_CLOCK: AuditClock = { now: () => Date.now() }

/** 体检入参（两个方法共用；缺省值见各字段注释） */
export interface CoverageAuditRequestParams {
  /** 续取偏移（缺省 0，夹到 `[0, totals.entries]`） */
  offset?: number | undefined
  /** 单页上限（缺省 200，夹到 `[1, 200]`） */
  limit?: number | undefined
  /** 是否把 `sessions/` 算进覆盖（缺省 true） */
  includeSessions?: boolean | undefined
  /**
   * 强制重算（缺省 false）。
   *
   * 缺省路径走「缓存 + 过期后台续扫」：整棵 home 的结构遍历是本插件最贵的只读动作
   * （本机 19.3k 文件 ≈ 3.9 s），而这张卡在每次打开环境页时都会请求一次。
   * 用户在卡头点「重新体检」时传 true —— 那时他要的就是**现在**的数字，不给缓存。
   */
  fresh?: boolean | undefined
}

/**
 * 体检依赖（可注入 ⇒ 测试用伪造 `AuditFs` / 时钟 / 缓存，生产走真实 fs）。
 *
 * 为什么 `homeDir` 必需：`RunCoverageAudit` 的 `homeDir` 同时是报告溯源与 TTL 缓存 key 的一半，
 * 缺了它每轮都会绕过缓存（引擎的显式约定：`homeDir` 空 ⇒ 不缓存）。
 */
export interface CoverageAuditDeps {
  homeDir: string
  /** 其他档案名：`profiles/<name>` 命中即 `skipped/otherProfile` 且不下钻 */
  otherProfiles: readonly string[]
  /** 当前档案名（只进缓存 key；同一份 home 换档案结论不同） */
  profile?: string | undefined
  fs?: AuditFs | undefined
  clock?: AuditClock | undefined
  limits?: AuditLimits | undefined
  cache?: CoverageAuditCache | null | undefined
  /**
   * 覆盖体检结果的 SWR 缓存（缺省级：按 home/档案/入参分桶的模块级缓存）。
   *
   * - 传 `null` ⇒ 本次既不读也不写（测试构造用）；
   * - 注入了 `fs`（伪造文件系统）时**默认不用缓存**：假 fs 的内容与 home 路径没有强对应关系，
   *   按路径 memo 会把上一个用例的报告喂给下一个（真实 fs 才有「同一路径 = 同一棵树」的前提）。
   */
  scanCache?: SwrCache<AuditReport> | null | undefined
}

/** 传输层错误体（`{error, code}`，与 `kit.writeJsonError` 同形状） */
export interface CoverageAuditErrorBody {
  error: string
  code: string
}

export type CoverageAuditRouteResult =
  | { status: 200; body: CoverageAuditResponse }
  | { status: 413 | 500 | 501; body: CoverageAuditErrorBody }

/** 取请求头里声明的 body 体积（拿不到就返回 0，交给读取器的流式上限兜底） */
function declaredBodyBytes(req: IncomingMessage): number {
  const header = req.headers['content-length']
  const raw = Array.isArray(header) ? header[0] : header
  if (raw === undefined) return 0
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

/** query/body 里的整数参数：非数字一律视为未提供（不报错，走缺省值） */
function toInt(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : undefined
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined
  }
  return undefined
}

/** query/body 里的布尔开关：接受 `true/false` 与 `1/0`（GET 只能传字符串） */
function toBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (value === 'true' || value === '1') return true
  if (value === 'false' || value === '0') return false
  return undefined
}

function clampInt(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

/** 覆盖体检结果的新鲜期：结构不会每几秒变一次，翻页/切页签回来不该重走整棵树。 */
export const COVERAGE_AUDIT_REPORT_TTL_MS = 30_000

/**
 * 后台续扫的最小间隔。取比新鲜期小得多：`sessions/` 的 mtime 几乎每轮对话都在变，
 * 引擎的顶层摘要因此很容易失效 —— 冷却太长会让界面长时间停在旧数字上。
 */
const COVERAGE_AUDIT_REFRESH_COOLDOWN_MS = 5_000

/** 按「home + 档案 + 扫描口径」分桶的整份报告缓存（分页在缓存之后做，不重复扫） */
const reportCaches = new Map<string, SwrCache<AuditReport>>()

function reportCacheKey(deps: CoverageAuditDeps, includeSessions: boolean, limits: AuditLimits): string {
  return [
    deps.homeDir,
    deps.profile ?? '',
    includeSessions ? '1' : '0',
    [...deps.otherProfiles].sort().join(','),
    `${limits.maxMs},${limits.maxEntries},${limits.maxDepth}`,
  ].join('\u0000')
}

/**
 * 取本份 home 的报告缓存。
 *
 * 缓存的是**整份**报告（未分页）：`totals`/`buckets` 本来就表达整机口径，分页只在它之后切；
 * 于是翻页也不再触发第二次遍历 —— 而此前每翻一页都要等一次完整体检（引擎 60 s 缓存之外的翻页）。
 */
export function coverageReportCacheOf(
  deps: CoverageAuditDeps,
  includeSessions: boolean,
  limits: AuditLimits,
): SwrCache<AuditReport> {
  const key = reportCacheKey(deps, includeSessions, limits)
  const cached = reportCaches.get(key)
  if (cached !== undefined) return cached
  const cache = createSwrCache<AuditReport>({
    ttlMs: COVERAGE_AUDIT_REPORT_TTL_MS,
    refreshCooldownMs: COVERAGE_AUDIT_REFRESH_COOLDOWN_MS,
    // force（用户在卡头点「重新体检」）= 连引擎的 60 s 缓存一起绕过，否则拿回来的还是同一份
    run: (force) => scanCoverageReport(deps, includeSessions, limits, force),
  })
  reportCaches.set(key, cache)
  return cache
}

/** 作废全部报告缓存（测试用；真实失效走引擎摘要与 TTL） */
export function clearCoverageReportCache(): void {
  reportCaches.clear()
}

/** 真跑一次引擎（可抛：根目录读不出时引擎自己 throw） */
async function scanCoverageReport(
  deps: CoverageAuditDeps,
  includeSessions: boolean,
  limits: AuditLimits,
  force: boolean,
): Promise<AuditReport> {
  const auditFs = deps.fs ?? createHostAuditFs(deps.homeDir)
  const clock = deps.clock ?? SYSTEM_CLOCK
  return await runCoverageAudit(auditFs, clock, limits, {
    otherProfiles: [...deps.otherProfiles],
    includeSessions,
    homeDir: deps.homeDir,
    ...(deps.profile === undefined ? {} : { profile: deps.profile }),
    // 强制重算：连引擎的 60 s TTL 缓存一起绕过（null = 本次既不读也不写引擎缓存）
    ...(force ? { cache: null } : (deps.cache === undefined ? {} : { cache: deps.cache })),
  })
}

/**
 * 跑一次体检并组装响应（纯逻辑，不碰 req/res —— 单测直接打这里）。
 *
 * 分页只切 `entries`：`totals`/`buckets`/`sections` 表达的是**整份体检**，如果连它们也按页算，
 * 客户端就没法知道「一共多少条、还剩多少」。分页发生在缓存**之后**，所以翻页不再重扫。
 */
export async function runCoverageAuditRoute(
  deps: CoverageAuditDeps,
  params: CoverageAuditRequestParams = {},
): Promise<CoverageAuditRouteResult> {
  const limits = deps.limits ?? AUDIT_LIMITS
  const includeSessions = params.includeSessions ?? true
  // 注入 fs ⇒ 假文件系统；不按路径 memo（见 CoverageAuditDeps.scanCache）
  const cache = deps.scanCache !== undefined
    ? deps.scanCache
    : (deps.fs === undefined ? coverageReportCacheOf(deps, includeSessions, limits) : null)

  let report: AuditReport
  try {
    if (cache === null) {
      report = await scanCoverageReport(deps, includeSessions, limits, params.fresh === true)
    } else {
      report = params.fresh === true ? await cache.force() : (await cache.read()).value
    }
  } catch {
    // 引擎只在**根**目录读不出时抛（目录级失败会降级成 `skipped/unreadable` 继续跑）。
    // 「读不到 home」≠「home 是空的」：回 ok:false 让界面说清原因，绝不退化成空报告。
    return { status: 200, body: { ok: false, code: 'audit-unreadable' } }
  }

  // 预算一开始就撞死、一条都没扫到：这份报告什么都说明不了，别让界面把它当成「全都覆盖了」。
  // （注意这里**没有**「条目总数超上限就 413」的闸门：响应体只发一页 ≤ `AUDIT_PAGE_LIMIT_MAX`
  //  条，总量再大也不会撑爆传输；而真机 home 有 5 万+ 未归属条目，按总量拒绝等于把功能
  //  在「最需要它的机器上」直接关死 —— 实测 2026-11-24 用户报 `coverage audit report too large`。）
  if (report.partial && report.totals.entries === 0) {
    return { status: 200, body: { ok: false, code: 'audit-budget' } }
  }

  const offset = clampInt(params.offset ?? 0, 0, report.totals.entries)
  const limit = clampInt(params.limit ?? AUDIT_PAGE_LIMIT_DEFAULT, 1, AUDIT_PAGE_LIMIT_MAX)
  const page: AuditReport = {
    ...report,
    home: HOME_PLACEHOLDER,
    entries: report.entries.slice(offset, offset + limit),
  }

  // 出门前过一遍唯一那份契约解析器：引擎给了不合规的报告就当场红灯，绝不把坏形状发给客户端。
  const parsed = parseAuditReport(JSON.stringify(page))
  if (!parsed.ok) {
    return { status: 500, body: { error: engineMsg('route.audit.reportContractFailed'), code: 'audit-invalid' } }
  }
  return { status: 200, body: { ok: true, report: parsed.report } }
}

/**
 * 列「别的档案」名：`profiles/<name>` 只有在它不是当前档案时才算 `other-profile`。
 *
 * 列不出来时返回空数组（= 全部按本档案扫）：宁可让台账里出现几个「落在别的档案目录下」的
 * 落点，也不把整片 `profiles/**` 一刀切成跳过 —— 那会让真实覆盖凭空消失。
 */
function otherProfileNames(env: RoutesEnv): string[] {
  try {
    return env.profiles.list().filter((profile) => !profile.isCurrent).map((profile) => profile.name)
  } catch {
    return []
  }
}

function auditDepsFrom(env: RoutesEnv): CoverageAuditDeps {
  const deps: CoverageAuditDeps = { homeDir: env.host.homeDir, otherProfiles: otherProfileNames(env) }
  if (env.host.profile !== undefined) deps.profile = env.host.profile
  return deps
}

/** 把纯逻辑结果写回响应（一处出口，避免三条分支各写一遍状态码） */
async function respond(
  res: Parameters<typeof writeJson>[0],
  deps: CoverageAuditDeps,
  params: CoverageAuditRequestParams,
): Promise<void> {
  const result = await withTimeout(
    runCoverageAuditRoute(deps, params),
    AUDIT_ENDPOINT_TIMEOUT_MS,
    'coverage audit timed out',
  )
  if (result.status === 200) {
    writeJson(res, 200, result.body)
    return
  }
  writeJsonError(res, result.status, result.body.error, result.body.code)
}

export function auditRoutes(env: RoutesEnv): WebRoute[] {
  return [
    // ---------------------------------------------------- coverage-audit
    // GET  ?offset=&limit=&sessions=0|1&fresh=0|1  —— CLI/调试形态（参数在 query）
    // POST { offset?, limit?, includeSessions?, fresh? } —— 浏览器形态（`postJson`，见 src/ui/types.ts）
    // POST { mode: 'compare', a, b } —— 未实现（S6/S8），显式 501 而不是静默当成本机体检。
    //
    // 缓存语义见 `CoverageAuditRequestParams.fresh`：缺省走「缓存 + 过期后台续扫」，翻页与切页签
    // 回来都不再重走整棵树；`fresh` 只有卡头的「重新体检」会带。
    endpoint({ path: '/api/dsh-config-manager/coverage-audit', methods: ['GET', 'POST'] }, async (req, res) => {
      const deps = auditDepsFrom(env)
      if (req.method === 'POST') {
        // 先看声明的体积：64 MiB 以上直接拒（不把「太大」在 4 MiB 的通用闸门上误报成「非法 JSON」）。
        if (declaredBodyBytes(req) > AUDIT_MAX_BODY_BYTES) {
          writeJsonError(res, 413, engineMsg('route.audit.requestTooLarge'), 'audit-too-large')
          return
        }
        const body = await readJsonBody(req, AUDIT_MAX_BODY_BYTES)
        if (body === undefined) {
          writeJsonError(res, 400, engineMsg('route.error.invalidJsonBody'), 'invalid-body')
          return
        }
        if (body['mode'] === 'compare') {
          writeJsonError(res, 501, engineMsg('route.audit.compareUnimplemented'), 'audit-compare-unimplemented')
          return
        }
        await respond(res, deps, {
          offset: toInt(body['offset']),
          limit: toInt(body['limit']),
          includeSessions: toBool(body['includeSessions']),
          fresh: toBool(body['fresh']),
        })
        return
      }
      const url = new URL(req.url ?? '/', 'http://localhost')
      await respond(res, deps, {
        offset: toInt(queryParam(url, 'offset')),
        limit: toInt(queryParam(url, 'limit')),
        includeSessions: toBool(queryParam(url, 'sessions')),
        fresh: toBool(queryParam(url, 'fresh')),
      })
    }),
  ]
}
