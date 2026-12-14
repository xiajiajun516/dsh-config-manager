/**
 * Host 端 run 注册表（m1）：记录导出/导入任务的运行状态与真实进度。
 *
 * 浏览器侧通过 `/api/dsh-config-manager/progress?runId=…` 与
 * `/api/dsh-config-manager/runs` 轮询/恢复进度（m2 store 刷新恢复、m3 进度 UI
 * 消费）；本模块是 Host 侧的单一事实源，不依赖任何 DSH 运行时服务。
 *
 * 安全纪律：
 *  - runId 由 crypto.randomBytes(16) 生成（32 hex 字符），不可猜测；
 *  - RunState 只存非敏感摘要（分区/计数/详情文案），绝不写入密钥、密码、
 *    秘密补录值或任何敏感内容；
 *  - result 只存可 JSON 序列化的业务结果（导出为 { zipPath, manifest, report }，
 *    导入为 ImportResult），不含秘密值。
 *
 * 生命周期：register（running）→ update（进度）→ finish（done+result）/
 * fail（failed+error）；**终态** run 超过保留期（默认 30 分钟）在任意读操作时惰性清理。
 * running run 不受 retentionMs 影响（只受 stalledRunMs 兜底），原因见 prune()。
 * 并发纪律：同一 kind 已有 running 的 run 时，register 抛 RunConflictError
 * （宿主路由以 409 拒绝新任务，防止重复导出/导入）。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomBytes } from 'node:crypto'
import { zhMsg } from './messages.ts'
import { engineMsg } from './messages-core.ts'
import type { MsgFunc } from './messages.ts'

/**
 * run 类型：导出 / 导入 / 自动同步 / 一键同步逐项应用 / 定时备份 / 快照恢复 / 配置档案切换 / recovery 恢复 /
 * 通用写操作（`operation`：持环境锁的其余写入口，具体是哪一个写在 `RunState.op`）。
 */
export type RunKind = 'export' | 'import' | 'autosync' | 'sync-apply' | 'backup-schedule' | 'restore' | 'profile-switch' | 'recovery' | 'operation'

/** run 状态：进行中 / 完成 / 失败。 */
export type RunStatus = 'running' | 'done' | 'failed'

/** 单个 run 的实时状态（/progress 返回体；纯 JSON 可序列化）。 */
export interface RunState {
  /** 不可猜测的 run id（32 hex 字符）。 */
  runId: string
  kind: RunKind
  status: RunStatus
  /** 当前分区（adapter id 或导入阶段名）；无则 null。 */
  section: string | null
  /** 分区总数（导出 = 选中分区数；导入无此语义 = null）。 */
  sectionTotal: number | null
  /** 已完成的内部计数（导出 = 当前分区序号；导入 = 已处理计划项数）。 */
  item: number | null
  /** 内部计数总数（导出 = 分区总数；导入 = 计划项总数）。 */
  itemTotal: number | null
  /** 非敏感进度摘要（当前分区 / 当前计划项 id）。 */
  detail: string | null
  /** 执行日志行（导入为逐计划项操作 + 子进程命令；append-only，封顶 MAX_RUN_LOG_LINES）。
   * 只存非敏感文本（命令/操作摘要），绝不写入密钥、密码、秘密补录值。 */
  log: string[]
  /** 完成时的业务结果（仅 JSON 可序列化、不含秘密值）。 */
  result?: unknown
  /** 失败时的错误消息（非敏感）。 */
  error?: string
  /**
   * 「已暂停，等待用户决策」（用户终止导入后，宿主等 /runs/cancel/decision）。
   * 非 null 时 UI 必须弹出「回滚 / 保留已应用项」选择；轮询方据此区分
   * 「run 卡住了」与「run 在等人」——没有这个字段，界面只能干等。
   */
  pendingDecision?: 'cancel' | null
  /**
   * 终止请求到达时刻（毫秒；null/缺省 = 未请求终止）。
   * 终止是**协作式**的：请求先到、真正生效要等当前计划项结束。等多久用户必须看得见 ——
   * 没有这个时间戳，界面只能说一句「完成当前任务后终止」，用户无从判断是「在装插件（正常）」
   * 还是「卡死了（要重启）」。
   */
  cancelRequestedAt?: number | null
  /**
   * 通用写操作的入口名（= 环境锁的 op，如 `sync-push` / `profile-delete`；只在 kind=`operation` 时出现）。
   * 只是机器名，不含路径/目标等任何用户数据。
   */
  op?: string
  /**
   * 自动同步的**触发来源**（只在 kind=`autosync` 时出现；登记时写入，运行中一样可见）。
   *
   * 为什么必须在 register 时写：运行中的轮次还没有 result，若只在收尾写标记，运行中心与
   * 底部状态栏在「正在跑」的那几秒照样闪一次 —— 那正是用户抱怨的形态（2026-12-14 真机）。
   */
  trigger?: string
  createdAt: number
  updatedAt: number
}

/** 单个 run 执行日志的行数上限（防无限增长；截断时保留最新行）。 */
export const MAX_RUN_LOG_LINES = 500

/** 进行中同 kind 已有 run 时注册被拒（宿主路由 → 409）。 */
export class RunConflictError extends Error {
  /** 已在进行中的 run id（供客户端定位既有任务）。 */
  readonly runId: string
  constructor(runId: string, kind: RunKind, msg: MsgFunc = zhMsg) {
    super(
      kind === 'export'
        ? msg('run.conflict.export', { runId })
        : kind === 'autosync'
          ? engineMsg('core.run.autosyncBusy')
          : kind === 'sync-apply'
            ? engineMsg('core.run.syncApplyBusy')
            : kind === 'backup-schedule'
              ? engineMsg('core.run.backupScheduleBusy')
              : kind === 'restore'
                ? engineMsg('core.run.restoreBusy')
                : kind === 'recovery'
                  ? engineMsg('core.run.recoveryBusy')
                  : msg('run.conflict.import', { runId }),
    )
    this.name = 'RunConflictError'
    this.runId = runId
  }
}

/** 完成/失败后的默认保留时长（30 分钟）。**只作用于终态 run**。 */
export const DEFAULT_RUN_RETENTION_MS = 30 * 60 * 1000

/**
 * running run 的兜底清理阈值（6 小时）。
 *
 * 为什么必须与 retentionMs 分开：本注册表**没有心跳** —— run 的 updatedAt 只在
 * update()/appendLog()/finish()/fail() 时刷新，而 autosync 与 backup-schedule 两条后台
 * 路径从 register 到 finish 一次 update 都不写，updatedAt 恒等于注册时刻。沿用 30 分钟
 * 阈值时，一次跨机大仓库自动同步（或大配置定时备份）跑到第 31 分钟就会被下一次
 * /progress 轮询顺带删掉：此后 /progress 恒 404、finish(runId,…) 静默返回 undefined
 * （业务结果永久丢失）、register() 的同 kind 防重同时失效。
 *
 * 取 6 小时：远长于任何正常后台任务，仍能回收「进程内永远不会 settle」的僵死 run，
 * 避免它永久堵住同 kind 的新任务。
 */
export const DEFAULT_RUN_STALLED_MS = 6 * 60 * 60 * 1000

export interface RunRegistryOptions {
  /** 完成/失败后保留时长（默认 30 分钟）；超期 run 在下次访问时清理。**只作用于终态 run**。 */
  retentionMs?: number
  /**
   * running run 的兜底清理阈值（默认 6 小时）。
   *
   * running 状态下 updatedAt 可能长期不变（本注册表无心跳，调度器不写 update），
   * 因此**不得**用 retentionMs 判定 running run —— 那会删掉仍在跑的长任务。
   * 只有超过本阈值仍未 settle 的 running run 才按僵死回收。
   */
  stalledRunMs?: number
  /** 时间源（测试注入）。 */
  now?: () => number
  /** 消息翻译器（缺省 zh；冲突错误文案随应用语言）。 */
  msg?: MsgFunc
}

/**
 * 内存 run 注册表。Node 单线程 + 同步 Map 读写，无并发竞争；
 * 所有公开读方法返回状态副本，防止外部直接篡改内部状态。
 */
/**
 * 自动同步「空转」run：60s 一次的远端探测拿到 upToDate —— 本轮既没上传也没下行、没应用任何分区。
 *
 * 为什么要过滤（2026-11-09 真机）：realtime 通道每轮都会 register('autosync')，于是运行中心每分钟
 * 多一张「自动同步 · 已完成」卡片，与「迁移历史」同一种噪音（那边已由 isAutosyncIdleRound 挡住）。
 * 轮询不是活动；真干活（push/pull/冲突/失败）的卡片必须留着 —— 它们才解释「刚才发生了什么」。
 *
 * 判定只认 run 自己的 result.idle（由调度器收尾时写入），不在 UI 猜 skipReason。
 */
export function isIdleAutosyncRun(
  state: Pick<RunState, 'kind' | 'status' | 'result'>,
): boolean {
  if (state.kind !== 'autosync' || state.status === 'running') return false
  const result = state.result
  if (result === null || typeof result !== 'object') return false
  return (result as { idle?: unknown }).idle === true
}

/**
 * 自动同步「本地改动即时同步」触发的一轮（realtime 监听去抖后的 `local-change` 轮）。
 *
 * 为什么要单独认它（2026-12-14 用户要求）：开启「本地改动即时同步」后，每存一次配置就有一轮
 * 自动同步，于是运行中心每分钟多一张「自动同步」卡片、底部状态栏每分钟闪一次「同步执行」。
 * 这些轮次由用户自己的改动**必然**产生，与「轮询不是活动」同理：属于背景噪音，而不是
 * 用户发起（或需要盯着）的操作。
 *
 * 判定认 `trigger`（登记时写入；`result.trigger` 是旧一轮的收尾标记，一并兼容），不在 UI 猜：
 * 定时兜底（interval）/ 远端轮询（remote-poll）/ 手动（manual）等轮次不受本函数影响。
 * 失败与冲突照旧从同步页的自动同步状态、迁移历史与首页健康段透出 —— 这里只是不重复播报。
 */
export function isLocalChangeAutosyncRun(
  state: Pick<RunState, 'kind' | 'result' | 'trigger'>,
): boolean {
  if (state.kind !== 'autosync') return false
  if (state.trigger === 'local-change') return true
  const result = state.result
  if (result === null || typeof result !== 'object') return false
  return (result as { trigger?: unknown }).trigger === 'local-change'
}

/**
 * 用户**亲手发起**的自动同步触发来源；其余（定时兜底 / 远端轮询 / 本地改动即时同步 / 启动 /
 * 锁补偿重试）都是后台自己跑的 —— 它们在运行中心与底部状态栏里一律不出现。
 */
export const USER_INITIATED_AUTOSYNC_TRIGGERS: readonly string[] = ['manual', 'enable-toggle', 'unlanded-retry']

/**
 * 运行中心与底部状态栏都**不该**展示的自动同步 run：空转轮 + 一切后台触发的轮次。
 *
 * 两处消费方共用本判据（`GET /runs` 的两种 scope 都在宿主侧过滤），保证
 * 「运行中心看不见的，状态栏也不闪」；任何一处单独过滤都会让用户觉得两边对不上。
 *
 * 为什么**运行中**也要滤（2026-12-14 真机第二轮）：只在收尾写标记时，一次后台轮次仍会在
 * 「正在跑」的那几秒占一张卡片、闪一次状态栏。标记改到 register 时写入后，这里对 running 同样成立。
 * 后台轮次的结论照旧进迁移历史、同步页的自动同步状态与首页健康段。
 */
export function isBackgroundAutosyncRun(
  state: Pick<RunState, 'kind' | 'status' | 'result' | 'trigger'>,
): boolean {
  if (state.kind !== 'autosync') return false
  // 空转判据只对终态成立（running 时还没有 result）
  if (state.status !== 'running' && isIdleAutosyncRun(state)) return true
  const trigger = state.trigger
  if (trigger === undefined || trigger === '') return isLocalChangeAutosyncRun(state)
  return !USER_INITIATED_AUTOSYNC_TRIGGERS.includes(trigger)
}

export class RunRegistry {
  private readonly runs = new Map<string, RunState>()
  private readonly retentionMs: number
  private readonly stalledRunMs: number
  private readonly now: () => number
  private readonly msg: MsgFunc

  constructor(opts: RunRegistryOptions = {}) {
    this.retentionMs = opts.retentionMs ?? DEFAULT_RUN_RETENTION_MS
    this.stalledRunMs = opts.stalledRunMs ?? DEFAULT_RUN_STALLED_MS
    this.now = opts.now ?? (() => Date.now())
    this.msg = opts.msg ?? zhMsg
  }

  /**
   * 注册新 run；同 kind 已有 running 时抛 RunConflictError。
   *
   * 例外：`operation` 不做同 kind 防重 —— 它总是在**已拿到环境锁之后**登记，互斥是锁的职责；
   * 在锁内再按 kind 拒绝只会把一次合法的写操作打断（锁内嵌套/并行的只读阶段都可能撞上）。
   */
  register(kind: RunKind, opts: { op?: string; trigger?: string } = {}): RunState {
    this.prune()
    if (kind !== 'operation') {
      for (const run of this.runs.values()) {
        if (run.kind === kind && run.status === 'running') throw new RunConflictError(run.runId, kind, this.msg)
      }
    }
    const now = this.now()
    const state: RunState = {
      runId: randomBytes(16).toString('hex'),
      kind,
      status: 'running',
      section: null,
      sectionTotal: null,
      item: null,
      itemTotal: null,
      detail: null,
      log: [],
      pendingDecision: null,
      cancelRequestedAt: null,
      ...(opts.op !== undefined ? { op: opts.op } : {}),
      ...(opts.trigger !== undefined ? { trigger: opts.trigger } : {}),
      createdAt: now,
      updatedAt: now,
    }
    this.runs.set(state.runId, state)
    return { ...state }
  }

  /** 更新进度；run 不存在返回 undefined；已完成/失败后的晚到更新被忽略（防御异步回调竞态）。 */
  update(
    runId: string,
    patch: Partial<Pick<RunState, 'section' | 'sectionTotal' | 'item' | 'itemTotal' | 'detail'>>,
  ): RunState | undefined {
    const run = this.runs.get(runId)
    if (run === undefined) return undefined
    if (run.status !== 'running') return { ...run }
    Object.assign(run, patch, { updatedAt: this.now() })
    return { ...run }
  }

  /**
   * 追加一行执行日志（导入逐计划项操作 / 子进程命令）；run 不存在返回 undefined，
   * 已完成/失败后的晚到追加被忽略（防御异步回调竞态）。行数封顶 MAX_RUN_LOG_LINES，
   * 超限时截断保留最新行。
   *
   * **不可变写入（性能正确性关键）**：每次 append 生成新数组（push + splice 会原地
   * mutation —— /progress 轮询返回的 RunState.log 与浏览器侧 store 共享同一引用，
   * 行数封顶后长度恒定，React memo 按引用/长度比较将无法感知新行，日志面板冻结）。
   * 调用方（mapRunProgress → ImportLogPanel）据此以「数组引用变化」判断有新输出。
   */
  appendLog(runId: string, line: string): RunState | undefined {
    const run = this.runs.get(runId)
    if (run === undefined) return undefined
    if (run.status !== 'running') return { ...run }
    // 不可变追加：保留最新 MAX_RUN_LOG_LINES 行（slice(-(MAX-1)) 在长度不足时取全量）
    run.log = [...run.log.slice(-(MAX_RUN_LOG_LINES - 1)), line]
    run.updatedAt = this.now()
    return { ...run }
  }

  /**
   * 记录「终止请求已到达」（幂等：重复请求保留首个时刻，界面显示的是真实等待时长）。
   * run 不存在或已终态返回 undefined / 当前状态副本（与 update() 同一防御语义）。
   */
  requestCancel(runId: string): RunState | undefined {
    const run = this.runs.get(runId)
    if (run === undefined) return undefined
    if (run.status !== 'running') return { ...run }
    run.cancelRequestedAt = run.cancelRequestedAt ?? this.now()
    run.updatedAt = this.now()
    return { ...run }
  }

  /**
   * 标记 / 清除「等待用户决策」。run 不存在或已终态返回 undefined / 当前状态副本
   * （与 update() 同一防御语义：终态后的晚到写入被忽略）。
   */
  setPendingDecision(runId: string, value: 'cancel' | null): RunState | undefined {
    const run = this.runs.get(runId)
    if (run === undefined) return undefined
    if (run.status !== 'running') return { ...run }
    run.pendingDecision = value
    run.updatedAt = this.now()
    return { ...run }
  }

  /**
   * 列出最近有更新的 run（含 running 与终态），按 updatedAt 倒序，供「运行中心」一次拿全。
   * 终态受 retentionMs 约束（30 分钟后被 prune 掉）——**不是**持久审计，迁移历史才是。
   */
  listRecent(limit = 20): RunState[] {
    this.prune()
    return [...this.runs.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, Math.max(0, limit))
      .map((r) => ({ ...r }))
  }

  /** 读单个 run；超过保留期或不存在返回 undefined。 */
  get(runId: string): RunState | undefined {
    this.prune()
    const run = this.runs.get(runId)
    return run === undefined ? undefined : { ...run }
  }

  /** 列出活跃（running）run（刷新恢复时经 /runs 重订阅用）。 */
  listActive(): RunState[] {
    this.prune()
    return [...this.runs.values()].filter((r) => r.status === 'running').map((r) => ({ ...r }))
  }

  /** 标记完成并写入业务结果；run 不存在返回 undefined。 */
  finish(runId: string, result: unknown): RunState | undefined {
    const run = this.runs.get(runId)
    if (run === undefined) return undefined
    run.status = 'done'
    run.result = result
    run.updatedAt = this.now()
    return { ...run }
  }

  /** 标记失败并写入错误消息；run 不存在返回 undefined。 */
  fail(runId: string, error: string): RunState | undefined {
    const run = this.runs.get(runId)
    if (run === undefined) return undefined
    run.status = 'failed'
    run.error = error
    run.updatedAt = this.now()
    return { ...run }
  }

  /**
   * 惰性清理：**按状态分两档**判定，绝不把仍在跑的 run 当成过期垃圾删掉。
   *
   *  - 终态（done/failed）：按 retentionMs 回收（原行为，供 /progress 刷新恢复窗口消费）；
   *  - running：按 stalledRunMs 回收 —— 本注册表没有心跳，autosync / backup-schedule
   *    从 register 到 finish 从不写 update/appendLog，updatedAt 恒为注册时刻，用
   *    retentionMs 判定等于「按注册时刻起算 30 分钟」无条件删除，长任务必然中招
   *    （实测形态：第 31 分钟的一次 /progress 轮询 → run 消失 → finish 静默失效）。
   *    stalledRunMs 缺省 6 小时，只回收真正永不 settle 的僵死 run。
   */
  private prune(): void {
    const now = this.now()
    const terminalCutoff = now - this.retentionMs
    const stalledCutoff = now - this.stalledRunMs
    for (const [id, run] of this.runs) {
      const cutoff = run.status === 'running' ? stalledCutoff : terminalCutoff
      if (run.updatedAt < cutoff) this.runs.delete(id)
    }
  }
}

/**
 * 把一次持环境锁的写操作登记成 `operation` run（运行中心据此显示「正在做什么」）。
 *
 * 为什么需要：环境锁只回答「有没有人在写」，不回答「在写什么」；没有登记的写操作在运行中心里
 * 完全不可见，用户只能看到别的操作被 423 拒绝。调用方必须在**拿到锁之后**调用（被锁挡住的请求
 * 不该留下一张失败卡片）。
 *
 * - `runs` 缺省（测试/无注册表环境）→ 直接执行，不登记；
 * - `fn` 抛错 → run 记失败（只记错误类名，不记 message：message 可能带路径等用户数据）并原样 rethrow；
 * - `failureOf` 返回非 null → run 记失败（用于「不抛错、但结果是失败」的入口，如 HTTP 4xx/5xx）。
 */
/** 当前异步上下文里正在执行的 `trackOperation` 对应 runId。 */
const operationRunStorage = new AsyncLocalStorage<string>()

/** 读取当前上下文里的 `operation` runId（不在 `trackOperation` 内时为 `undefined`）。 */
export function currentOperationRunId(): string | undefined {
  return operationRunStorage.getStore()
}

/**
 * 向当前正在执行的 `trackOperation` 上报真实进度。
 * 不在 `trackOperation` 内或未注入 `runs` 时为安全空操作。
 */
export function updateCurrentOperation(
  runs: RunRegistry | undefined,
  patch: Parameters<RunRegistry['update']>[1],
): void {
  if (runs === undefined) return
  const runId = operationRunStorage.getStore()
  if (runId !== undefined) runs.update(runId, patch)
}

/** 向当前正在执行的 `trackOperation` 追加一行非敏感执行日志（不在上下文内时安全空操作）。 */
export function appendCurrentOperationLog(
  runs: RunRegistry | undefined,
  line: string,
): void {
  if (runs === undefined) return
  const runId = operationRunStorage.getStore()
  if (runId !== undefined) runs.appendLog(runId, line)
}

export async function trackOperation<T>(
  runs: RunRegistry | undefined,
  op: string,
  fn: () => Promise<T>,
  failureOf?: (result: T) => string | null,
): Promise<T> {
  if (runs === undefined) return await fn()
  const { runId } = runs.register('operation', { op })
  let result: T
  try {
    result = await operationRunStorage.run(runId, fn)
  } catch (error) {
    runs.fail(runId, error instanceof Error ? error.name : 'Error')
    throw error
  }
  const failure = failureOf?.(result) ?? null
  if (failure === null) runs.finish(runId, { op })
  else runs.fail(runId, failure)
  return result
}
