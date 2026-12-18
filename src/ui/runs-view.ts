/**
 * 运行中心（Run Center）纯渲染模型：把宿主 /runs 的 RunState 列表变成「一张卡片 + 一次决策」。
 *
 * 为什么单独一层：卡片要区分「在跑 / 在等人 / 已结束」，决策框要算「已应用多少 / 剩下多少」
 * 并给出默认选项 —— 这些判据都必须可单测（UI 分层铁律：逻辑在 src/ui，React 壳只装配）。
 *
 * 三条设计约束（读码得出，不是偏好）：
 *  1. **可终止 ≠ 所有 run**：只有导入引擎实现了「计划项边界协作式取消」（/runs/cancel）；
 *     其余 run 类型（同步/恢复/备份/自动同步）没有安全点，UI 必须如实禁用而不是给个假按钮。
 *  2. **待决策态优先于一切**：pendingDecision 非空时 run 并没有卡住，它在等人 —— 卡片必须显性提示，
 *     否则用户会以为任务死了（这正是「终止需弹窗」的功能入口）。
 *  3. **默认选项跟随既有偏好**：用户此前勾过「失败不回滚」（rollbackOnError=false）时，决策框默认落在
 *     「保留已应用项」；没勾过则默认「回滚」。不推翻用户已有的心智，也不替他做更危险的选择。
 */
import type { RunKind, RunState } from '../core/run-registry.ts'
import { buildImportLogModel } from './import-log.ts'
import { isSkippablePluginInstall } from './import-wizard.ts'
import type { ImportLogCounts } from './import-log.ts'

/** 已知 `operation` run 的入口名白名单：命中时映射到 `runs.op.<op>`，未知入口兜底 `runs.kind.operation`。 */
export const KNOWN_RUN_OPS = new Set<string>([
  'backup-schedule-put',
  'disk-usage-cleanup',
  'foreign-import',
  'backup-file-delete',
  'history-retention',
  'plugin-update',
  'profile-create',
  'profile-copy',
  'profile-rename',
  'profile-delete',
  'snapshot-delete',
  'sync-v2-restore',
  'sync-v2-restore-copy',
  'sync-v2-conflict-resolve',
  'sync-v2-undo-apply',
  'sync-v2-run',
  'sync-workdir-reset',
  'sync-push',
  'sync-snapshot-delete',
  'sync-apply',
  'sync-rollback',
  'sync-merge-apply',
  'session-repair',
  'session-layout-repair',
  'rollback-cleanup',
  'rollback-rewind',
  'rollback-delete',
  'fork-reconcile',
  'recovery-confirm',
  'recovery-verify',
  'recovery-dismiss',
  'model-backup',
  'model-restore',
  'model-sync-push',
  'model-sync-apply',
  'model-import-apply',
])

/** 卡片标题字典键：通用写操作按已知 `op` 细化为 `runs.op.<op>`，未知兜底 `runs.kind.operation`。 */
export function runKindLabelKey(run: Pick<RunState, 'kind' | 'op'>): string {
  if (run.kind === 'operation' && typeof run.op === 'string' && KNOWN_RUN_OPS.has(run.op)) {
    return `runs.op.${run.op}`
  }
  return `runs.kind.${run.kind}`
}

/**
 * 运行中心卡片的点击跳转目标（`null` = 不可点击）。
 *  - `task`：切换到对应任务面板（如导入向导、导出页、迁移历史）；
 *  - `panel`：关闭运行中心并切到对应主页面（环境页支持直达子视图）。
 */
export type RunCardTarget =
  | { type: 'task'; kind: 'import' | 'export' | 'history'; payload?: unknown }
  | { type: 'panel'; panel: 'home' | 'library' | 'sync' | 'environment'; envSubView?: 'maintenance' | 'list' | 'space' }

/** 会写入「迁移历史」的专用 run kind（已结束卡片据此决定能否跳迁移历史）。 */
const HISTORY_KINDS = new Set<RunKind>(['import', 'autosync', 'restore', 'recovery', 'profile-switch', 'sync-apply'])

/** 会写入「迁移历史」的通用 `operation` 入口名（与各路由 `tryAppendHistory` 对齐）。 */
const HISTORY_OPS = new Set<string>([
  'sync-apply',
  'sync-rollback',
  'profile-create',
  'profile-copy',
  'profile-rename',
  'profile-delete',
  'snapshot-delete',
  'session-repair',
  'session-layout-repair',
  'rollback-cleanup',
  'rollback-rewind',
  'rollback-delete',
  'fork-reconcile',
  'recovery-verify',
  'recovery-dismiss',
])

/** 运行中通用 `operation` 的专属详情页落点；未收录的入口（如 `model-*`）无专属页，不可点击。 */
const RUNNING_OP_TARGETS: Readonly<Record<string, RunCardTarget>> = {
  'backup-schedule-put': { type: 'panel', panel: 'home' },
  'disk-usage-cleanup': { type: 'panel', panel: 'environment', envSubView: 'space' },
  'foreign-import': { type: 'task', kind: 'import', payload: { foreign: true } },
  'backup-file-delete': { type: 'panel', panel: 'library' },
  'snapshot-delete': { type: 'panel', panel: 'library' },
  'profile-create': { type: 'panel', panel: 'environment', envSubView: 'list' },
  'profile-copy': { type: 'panel', panel: 'environment', envSubView: 'list' },
  'profile-rename': { type: 'panel', panel: 'environment', envSubView: 'list' },
  'profile-delete': { type: 'panel', panel: 'environment', envSubView: 'list' },
  'sync-v2-restore': { type: 'panel', panel: 'sync' },
  'sync-v2-restore-copy': { type: 'panel', panel: 'sync' },
  'sync-v2-conflict-resolve': { type: 'panel', panel: 'sync' },
  'sync-v2-undo-apply': { type: 'panel', panel: 'sync' },
  'sync-v2-run': { type: 'panel', panel: 'sync' },
  'sync-workdir-reset': { type: 'panel', panel: 'sync' },
  'sync-push': { type: 'panel', panel: 'sync' },
  'sync-snapshot-delete': { type: 'panel', panel: 'sync' },
  'sync-apply': { type: 'panel', panel: 'sync' },
  'sync-rollback': { type: 'panel', panel: 'sync' },
  'sync-merge-apply': { type: 'panel', panel: 'sync' },
  'session-repair': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'session-layout-repair': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'rollback-cleanup': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'rollback-rewind': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'rollback-delete': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'fork-reconcile': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'recovery-confirm': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'recovery-verify': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
  'recovery-dismiss': { type: 'panel', panel: 'environment', envSubView: 'maintenance' },
}

/**
 * 解析运行中心卡片的点击跳转目标（`null` = 不可点击）：
 *  - `running`：有专属详情/执行页则直达（如导入卡片 → 导入详情页看完整进度），无专属页不可点击；
 *  - `done` / `failed`：有对应迁移历史记录的跳「迁移历史」，否则不可点击。
 */
export function runCardTarget(run: Pick<RunState, 'kind' | 'op' | 'status'>): RunCardTarget | null {
  if (run.status !== 'running') {
    if (run.kind === 'operation') {
      return typeof run.op === 'string' && HISTORY_OPS.has(run.op)
        ? { type: 'task', kind: 'history' }
        : null
    }
    return HISTORY_KINDS.has(run.kind) ? { type: 'task', kind: 'history' } : null
  }
  switch (run.kind) {
    case 'import': return { type: 'task', kind: 'import' }
    case 'export': return { type: 'task', kind: 'export' }
    case 'autosync':
    case 'sync-apply': return { type: 'panel', panel: 'sync' }
    case 'restore': return { type: 'panel', panel: 'library' }
    case 'recovery': return { type: 'panel', panel: 'environment', envSubView: 'maintenance' }
    case 'profile-switch': return { type: 'panel', panel: 'environment', envSubView: 'list' }
    case 'backup-schedule': return { type: 'panel', panel: 'home' }
    case 'operation': return typeof run.op === 'string' ? (RUNNING_OP_TARGETS[run.op] ?? null) : null
  }
}

/** 终止决策（与宿主 /runs/cancel/decision 的取值一一对应）。 */
export type CancelDecision = 'rollback' | 'keep'

/** 一张运行卡片的纯数据模型（文案一律给 key，由壳层翻译）。 */
export interface RunCardModel {
  runId: string
  kind: RunKind
  /** 卡片标题 key（`runs.kind.<kind>`）。 */
  kindLabelKey: string
  status: 'running' | 'done' | 'failed'
  /** 状态徽章 key（`runs.status.<status>`；待决策时另由 awaitingDecision 覆盖显示）。 */
  statusLabelKey: string
  /** 已到安全点、等用户选「回滚 / 保留」。 */
  awaitingDecision: boolean
  /** 可手动终止（只有导入支持计划项边界协作式取消；已请求过就不再显示按钮）。 */
  canCancel: boolean
  /**
   * 已请求终止、正等当前计划项结束（null = 未请求）。
   * `stuck` = 等待超过阈值 → 界面必须从「请稍候」升级为「给出路」。
   */
  cancelWait: { minutes: number; stuck: boolean } | null
  /** 可「跳过当前插件」（仅导入的插件安装阶段有意义）。 */
  canSkip: boolean
  /** 进度（item/itemTotal 优先；导出用 section 计数）。 */
  progress: {
    labelKey: string
    section: string | null
    item: number | null
    itemTotal: number | null
    detail: string | null
    percent: number | null
  }
  /** 日志聚合计数（无日志时为 null）。 */
  counts: ImportLogCounts | null
  /** 同步类 run 的真实结果摘要（来自宿主 `result.syncOutcome`；日志截断不参与统计）。 */
  syncOutcome: RunSyncOutcome | null
  /** 需要用户关注的项数（警告 + 失败）。 */
  problems: number
  /** 最近日志行（已截断；供折叠查看，不含敏感内容：宿主侧落账前已 redact）。 */
  logTail: string[]
  updatedAt: number
  /**
   * 「最近一次更新」的相对时间（复用 overview.time.* 字典）。
   * 为什么需要：没有它，「进行中」和「三小时前就结束的僵尸卡片」在界面上长得一模一样，
   * 用户只能得出「一直在加载」的结论（真机报告）。
   */
  time: { key: string; params?: { n: string } }
  /** 点击整张卡片时的跳转目标（`null` = 不可点击）。 */
  target: RunCardTarget | null
}

/** 同步类 run 的结构化结果摘要；都不合法时为 null（不编数）。 */
export interface RunSyncOutcome {
  readonly failedSections: readonly string[]
  readonly conflictCount?: number
}

/** 日志尾部保留行数（卡片里只给「最近发生了什么」，完整日志在所属页面）。 */
export const RUN_CARD_LOG_TAIL = 8

/**
 * 终止请求等多久算「可能卡住」（2 分钟）。
 * 为什么要有阈值：协作式取消只能等到**项边界**，而插件安装可以跑几十分钟。
 * 2 分钟内大概率是在装插件（正常），超过就该把出路摆到用户面前（跳过当前项 / 重启），
 * 否则用户只能一遍遍点「终止…」——而那个按钮此刻已经没有任何作用了。
 */
export const CANCEL_STUCK_AFTER_MS = 2 * 60 * 1000

/**
 * 相对时间（纯函数，now 显式传入 → 可单测）：刚刚 / N 分钟前 / N 小时前 / N 天前。
 * 键复用 config-manager 字典里既有的 overview.time.*（同字典，不新造文案）。
 */
export function relativeTimeLabel(updatedAt: number, now: number): { key: string; params?: { n: string } } {
  const diffMs = Math.max(0, now - updatedAt)
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return { key: 'overview.time.now' }
  if (minutes < 60) return { key: 'overview.time.min', params: { n: String(minutes) } }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { key: 'overview.time.hour', params: { n: String(hours) } }
  return { key: 'overview.time.day', params: { n: String(Math.floor(hours / 24)) } }
}

function percentOf(item: number | null, itemTotal: number | null): number | null {
  if (item === null || itemTotal === null || itemTotal <= 0) return null
  return Math.min(100, Math.max(0, Math.round((item / itemTotal) * 100)))
}

/** 同步类 run 的判定：自动同步、合并应用，以及 operation 里所有 `sync-` 入口。 */
function isSyncRunKind(run: Pick<RunState, 'kind' | 'op'>): boolean {
  return run.kind === 'sync-apply'
    || run.kind === 'autosync'
    || (run.kind === 'operation' && typeof run.op === 'string' && run.op.startsWith('sync-'))
}

/** 从宿主结构化结果读同步失败分区与未裁决冲突数；字段形状不合法就忽略，不做日志猜测。 */
function syncOutcomeOf(run: Pick<RunState, 'kind' | 'op' | 'result'>): RunSyncOutcome | null {
  if (!isSyncRunKind(run)) return null
  const result = run.result
  if (result === null || typeof result !== 'object') return null
  const raw = (result as { syncOutcome?: unknown }).syncOutcome
  if (raw === null || typeof raw !== 'object') return null
  const failedRaw = (raw as { failedSections?: unknown }).failedSections
  const failedSections = Array.isArray(failedRaw)
    ? failedRaw.filter((item): item is string => typeof item === 'string' && item !== '')
    : []
  const conflictRaw = (raw as { conflictCount?: unknown }).conflictCount
  const conflictCount = typeof conflictRaw === 'number' && Number.isInteger(conflictRaw) && conflictRaw >= 0
    ? conflictRaw
    : undefined
  if (failedSections.length === 0 && conflictCount === undefined) return null
  return { failedSections, ...(conflictCount === undefined ? {} : { conflictCount }) }
}

/** RunState[] → 卡片模型（按 updatedAt 倒序；终态与进行中同列，由 status 区分）。 */
export function runCards(
  runs: readonly RunState[],
  opts: { logTail?: number; now?: number } = {},
): RunCardModel[] {
  const tail = opts.logTail ?? RUN_CARD_LOG_TAIL
  const now = opts.now ?? Date.now()
  return [...runs]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((run) => {
      const syncRun = isSyncRunKind(run)
      const log = run.log ?? []
      // 同步日志有 500 行封顶，尾部不是本轮全量结果；同步卡片的真实结论只认 result.syncOutcome。
      const model = syncRun || log.length === 0 ? null : buildImportLogModel(log)
      const running = run.status === 'running'
      const awaitingDecision = running && run.pendingDecision === 'cancel'
      // 终止请求已到达、但还没走到安全点：把「等了多久」算出来给界面用（见 CANCEL_STUCK_AFTER_MS）
      const requestedAt = typeof run.cancelRequestedAt === 'number' ? run.cancelRequestedAt : null
      const waitedMs = requestedAt === null ? 0 : Math.max(0, now - requestedAt)
      const cancelWait = requestedAt !== null && running && !awaitingDecision
        ? { minutes: Math.floor(waitedMs / 60_000), stuck: waitedMs >= CANCEL_STUCK_AFTER_MS }
        : null
      return {
        runId: run.runId,
        kind: run.kind,
        kindLabelKey: runKindLabelKey(run),
        status: run.status,
        statusLabelKey: `runs.status.${run.status}`,
        awaitingDecision,
        // 只有导入实现了协作式取消；其余类型给禁用态（不给假按钮）。
        // 已请求过终止就不再给按钮：再点也不会有新效果（run 级信号是幂等的），
        // 留着一个亮着的主按钮只会让用户以为「多点几次就能好」。
        canCancel: running && run.kind === 'import' && !awaitingDecision && cancelWait === null,
        cancelWait,
        // 「跳过当前插件」复用向导的**同一判据**（isSkippablePluginInstall：detail 带 plugin: 前缀），
        // 绝不在这里另写一份「是不是插件安装项」的判断 —— 两份判据漂移会让两个页面对同一个 run
        // 给出不同的可操作性。skipRequested 由运行中心自己的在途状态抑制（见 RunsCenter）。
        canSkip: running && run.kind === 'import' && run.pendingDecision !== 'cancel'
          && isSkippablePluginInstall(run.detail ?? undefined, running, false),
        progress: {
          labelKey: `runs.progress.${running ? 'running' : run.status === 'done' ? 'done' : 'failed'}`,
          section: run.section,
          item: run.item,
          itemTotal: run.itemTotal,
          detail: run.detail,
          percent: percentOf(run.item, run.itemTotal),
        },
        counts: model === null ? null : model.counts,
        syncOutcome: syncOutcomeOf(run),
        problems: model === null ? 0 : model.problems,
        logTail: log.slice(-Math.max(0, tail)),
        updatedAt: run.updatedAt,
        time: relativeTimeLabel(run.updatedAt, now),
        target: runCardTarget(run),
      }
    })
}

/** 状态栏 / 面板徽章用的计数。 */
export function runSummary(runs: readonly RunState[]): { running: number; awaiting: number; total: number } {
  let running = 0
  let awaiting = 0
  for (const run of runs) {
    if (run.status !== 'running') continue
    running += 1
    if (run.pendingDecision === 'cancel') awaiting += 1
  }
  return { running, awaiting, total: runs.length }
}

/** 底部状态栏的客户端本地在途标记（用于宿主 /runs 尚未轮询落地前的零延迟兜底）。 */
export interface StatusBarLocalRunning {
  export: boolean
  import: boolean
  sync: boolean
  restore: boolean
  recovery: boolean
}

/** 底部状态栏的运行态模型：汇总宿主 /runs 活跃任务与尚未落地的本地在途操作（已去重）。 */
export interface StatusBarRunningModel {
  /** 当前运行中的总事件数（= labelKeys.length）。 */
  count: number
  /** 全部运行中事件的字典键（宿主 run 按 updatedAt 倒序在先，未重叠的本地在途项追加在后）。 */
  labelKeys: string[]
}

function isHostSyncRun(run: Pick<RunState, 'kind' | 'op'>): boolean {
  return isSyncRunKind(run)
}

function isHostRecoveryRun(run: Pick<RunState, 'kind' | 'op'>): boolean {
  return run.kind === 'recovery'
    || (run.kind === 'operation' && typeof run.op === 'string' && run.op.startsWith('recovery-'))
}

/**
 * 合并宿主 `/runs` 活跃任务与本地 `runStore` 在途标记，产出底部状态栏要展示的**全部**运行中事件。
 *
 * 为什么不能只看本地 5 个布尔：宿主还有 `operation`（配置写操作、sync-v2、档案/维护/清理、Agent 工具等）、
 * `autosync`、`backup-schedule`、`profile-switch` 以及跨页签/刷新后仍在跑的 run；此前状态栏漏掉它们，
 * 导致运行中心里明明有任务在跑，底部栏却显示「就绪」。
 *
 * 去重规则：宿主已有同语义 running run 时优先用宿主那条（标题更精确，与运行中心 1:1 对齐）；
 * 仅在宿主列表尚未覆盖该本地在途标记时追加兜底项，避免同一操作在发出瞬间被算成 2 个任务。
 */
export function statusBarRunningModel(
  hostRuns: readonly Pick<RunState, 'kind' | 'op' | 'status' | 'updatedAt'>[],
  local: StatusBarLocalRunning,
): StatusBarRunningModel {
  const activeHost = [...hostRuns]
    .filter((run) => run.status === 'running')
    .sort((a, b) => b.updatedAt - a.updatedAt)

  const labelKeys: string[] = activeHost.map((run) => runKindLabelKey(run))

  if (local.export && !activeHost.some((r) => r.kind === 'export')) {
    labelKeys.push('runs.kind.export')
  }
  if (local.import && !activeHost.some((r) => r.kind === 'import')) {
    labelKeys.push('runs.kind.import')
  }
  if (local.sync && !activeHost.some(isHostSyncRun)) {
    labelKeys.push('nav.sync')
  }
  if (local.restore && !activeHost.some((r) => r.kind === 'restore')) {
    labelKeys.push('runs.kind.restore')
  }
  if (local.recovery && !activeHost.some(isHostRecoveryRun)) {
    labelKeys.push('runs.kind.recovery')
  }

  return { count: labelKeys.length, labelKeys }
}

/** 终止决策框模型。 */
export interface CancelDialogModel {
  runId: string
  kindLabelKey: string
  /** 已经应用的计划项数（引擎回传的 executed 长度不可得，故用进度计数近似并如实标注）。 */
  appliedCount: number | null
  /** 计划项总数（null = 宿主未上报）。 */
  totalCount: number | null
  /** 未执行项数（total - applied；无法计算时 null）。 */
  pendingCount: number | null
  defaultDecision: CancelDecision
  options: { id: CancelDecision; labelKey: string; descKey: string }[]
}

/**
 * 终止决策框模型。默认选项跟随用户既有的 rollbackOnError 偏好：
 * 勾过「失败不回滚」→ 默认保留（与他的心智一致）；否则默认回滚（安全侧）。
 */
export function cancelDialogModel(
  run: Pick<RunState, 'runId' | 'kind' | 'op' | 'item' | 'itemTotal'>,
  opts: { defaultRollbackOnError: boolean },
): CancelDialogModel {
  const applied = run.item
  const total = run.itemTotal
  return {
    runId: run.runId,
    kindLabelKey: runKindLabelKey(run),
    appliedCount: applied,
    totalCount: total,
    pendingCount: applied !== null && total !== null ? Math.max(0, total - applied) : null,
    defaultDecision: opts.defaultRollbackOnError ? 'rollback' : 'keep',
    options: [
      { id: 'rollback', labelKey: 'runs.cancel.rollback', descKey: 'runs.cancel.rollbackDesc' },
      { id: 'keep', labelKey: 'runs.cancel.keep', descKey: 'runs.cancel.keepDesc' },
    ],
  }
}

/**
 * 执行日志行的展示级别（设计稿 `activity.html` 的 `tp-rl[data-k]`）。
 *
 * 为什么解析行首符号而不是让宿主给结构化级别：`RunState.log` 是 `string[]`（core 冻结的形状，
 * 改它要动 `/progress` 回传的 JSON），而宿主的**写法本身**已经稳定以符号开头 ——
 * 判据在产出行的一侧，不是猜：
 *  · `$ ` → 子进程命令行（`adapters/plugins.ts:1180`）
 *  · `✓ ` / `⚠ ` / `✗ ` → 成功 / 部分生效 / 失败（`core/analyzer.ts:1362`、`:1333/:1383`）
 *  · `– ` 未采纳 / `⏭ ` 用户跳过（`core/analyzer.ts:1345`、`:1371`）
 *  · `▶ ` 开始处理某一项（`core/analyzer.ts:1355`）
 *
 * 认不出的行一律 `note`：原样渲染，**绝不按内容猜级别**（猜错会把失败行染成绿的）。
 * 这个函数只做只读映射，不改变行文本 —— 渲染仍走 `redact(line)`。
 *
 * 取值与设计稿的 `data-k` 词表逐字对齐（`tp-ui.css` 里只有 `cmd` / `ok` / `warn` / `err` 四条着色规则），
 * 所以失败用 `err` 而不是另一个词 —— 多造同义词等于让样式表多一条永远匹配不上的规则。
 */
export type RunLogLineKind = 'cmd' | 'ok' | 'warn' | 'err' | 'skip' | 'step' | 'note'

export function runLogLineKind(line: string): RunLogLineKind {
  if (line.startsWith('$ ')) return 'cmd'
  if (line.startsWith('✓')) return 'ok'
  if (line.startsWith('⚠')) return 'warn'
  if (line.startsWith('✗')) return 'err'
  if (line.startsWith('–') || line.startsWith('⏭')) return 'skip'
  if (line.startsWith('▶')) return 'step'
  return 'note'
}

/** 运行中心的**主态**（设计稿 `activity.html` 的四个 `data-for`：live / attention / empty / error）。 */
export type RunsCenterState = 'live' | 'attention' | 'empty' | 'error'

/**
 * 判运行中心当前的主态（供 `data-state` 标记与验收断言用）。
 *
 * 为什么要有它：设计稿把四态写成 `data-for="…"`，而验收要能「按状态断言」—— 没有单一判定，
 * 就只能靠「有没有某段文案」去猜状态，猜不出「环境锁卡片该出现却没出现」这类空屏
 * （本组 `attention` 态就曾经因为样式表缺一条规则整屏空白）。
 *
 * 优先级 error > attention > empty > live：读取失败时必须先说失败；有残留锁要处理时，
 * 处理锁比「有没有卡片」更要紧。
 *
 * **注意：这是单值「主态」标记，不是显隐开关。** 设计稿把卡片标成 `live attention`
 * （两态共存），所以 attention 态下卡片照常渲染 —— 这个判定只回答「当前最该看的那件事是什么」。
 */
export function runsCenterState(input: {
  /** 屏上卡片数（首载未完成时不调用本函数）。 */
  cardCount: number
  /** 本轮读取是否失败（有卡片时也照样是 error 主态：先报失败，再看列表）。 */
  failed: boolean
  /** 环境锁的分类（`null` = 还没读到 / 无锁事项）。 */
  lock: 'free' | 'held' | 'attention' | null
}): RunsCenterState {
  if (input.failed) return 'error'
  if (input.lock === 'attention') return 'attention'
  if (input.cardCount === 0) return 'empty'
  return 'live'
}
