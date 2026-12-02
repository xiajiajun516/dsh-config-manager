/**
 * Sync 2.0 数据面：诚实信封（WS-G）。
 *
 * 背景：计划 §11.2 把「审计 §3.3 的 7 个缺失端点」派给 WS-G，而 Sync 2.0 的**引擎**
 * （任务队列 `TaskQueue` / 设备注册表 / 差异引擎 / 合并与撤销器）此刻尚未落地
 * （`src/sync/v2/` 只有 contracts + model + core + providers + security）。
 * 于是这 7 个端点今天唯一诚实的答案是「我说不出」，而不是「空数组」「0」「0%」。
 *
 * 本模块因此把两种答案做成**不可互换**的类型：
 *
 * - `SyncV2Available`：`available: true` + `data` —— 引擎给出的真实数据。
 *   `data` 是空数组/全零也照样是真实数据（「我查过，确实没有」）。
 * - `SyncV2Unavailable`：`available: false` + `reason` —— 我说不出为什么，`data` **不存在**。
 *
 * 因为 `data` 只出现在 available 分支，任何「把 unavailable 当空列表渲染」的写法都会在
 * 编译期失败，而不是在界面上变成一句静默的「暂无数据」。
 *
 * 铁律（WS-G brief）：不许编造数据、不许假百分比、不许把「没有」写成空数组了事。
 */

/** 本构建里「说不出」的全部原因。每个都是机器码：文案由 UI 侧字典映射，绝不在数据面拼人话。 */
export const SYNC_V2_UNAVAILABLE_REASONS = [
  /** 产出该数据的 v2 引擎模块在本构建里不存在（队列 / 设备表 / 差异引擎 / 撤销器）。 */
  'engine-not-implemented',
  /** 状态文件存在但读不出（非 ENOENT 的 errno、形状不符）——**绝不**与「不存在」混同（R-03 同口径）。 */
  'state-unreadable',
  /** 取值超过宿主墙钟上限（只读端点必须有界，超时要能被识别成可重试，而不是空数据）。 */
  'timeout',
  /** 请求参数非法（缺字段、类型错、path 不满足 `<DSH_HOME>` 相对 POSIX 形状）。 */
  'invalid-request',
  /** 引擎明确回答「没有这条记录」（任务 id / 冲突 path）——**不是**「我不知道」。 */
  'not-found',
] as const

/** 「说不出」的机器码（`SYNC_V2_UNAVAILABLE_REASONS` 的成员联合）。 */
export type SyncV2UnavailableReason = (typeof SYNC_V2_UNAVAILABLE_REASONS)[number]

/* ------------------------------------------------------------ 状态盘面探测 */

/** 计划 §6.4 冻结的状态根目录名（挂在档案同步作用域目录下 → `<syncDir>/v2`）。 */
export const SYNC_V2_STATE_DIRNAME = 'v2'

/** 计划 §6.4 冻结的任务队列落盘文件名。 */
export const SYNC_V2_TASKS_FILE = 'tasks.json'

/** 计划 §6.4 冻结的任务日志追加文件名（`recover()` 的重放来源）。 */
export const SYNC_V2_TASKS_JOURNAL_FILE = 'tasks.journal.jsonl'

/**
 * 单个状态文件的**磁盘事实**（只 stat，不解析）。
 *
 * 为什么不解析：`tasks.json` 的顶层 JSON 形状计划 §6.4 未冻结（`docs/contracts/`
 * 里还没有对应的 v2 契约文档），谁先猜谁就把格式钉死 —— 这是 WS-A 的活。
 * 但「文件在不在、多大、什么时候写的」是**与格式无关的真实信息**：界面据此能区分
 * 「引擎从没跑过」与「引擎跑过但这一版还读不懂」，比一句「未就绪」有用得多。
 */
export interface SyncV2FileProbe {
  /** 是否存在（ENOENT = false；其余 errno 直接抛，见路由的 probeFile）。 */
  present: boolean
  /** 字节数；非普通文件（目录 / 设备）或读不到时为 null —— 不拿 0 冒充「空文件」。 */
  bytes: number | null
  /** 最后写入时间（毫秒时间戳）；读不到为 null。 */
  mtimeMs: number | null
}

/** 一次探测的结果：状态根 + 计划 §6.4 的两个文件。 */
export interface SyncV2StateProbe {
  /** 状态根绝对路径（`<syncDir>/v2`，随档案同步作用域走）。 */
  stateDir: string
  tasks: SyncV2FileProbe
  journal: SyncV2FileProbe
}

/* ---------------------------------------------------------------- 答案类型 */

/** 引擎给得出数据时的答案。 */
export interface SyncV2Available<R> {
  available: true
  data: R
  /** 盘面事实（只有状态类端点带；纯 provider 类读数不带，免得暗示「与本地状态有关」）。 */
  state?: SyncV2StateProbe
}

/** 引擎给不出数据时的答案：只有原因码，**没有任何**可被误当数据的字段。 */
export interface SyncV2Unavailable {
  available: false
  reason: SyncV2UnavailableReason
  /** 诊断补充（ASCII 机器可读碎片：errno、字段名、被拒参数）。**绝不**承载假装的数据。 */
  detail?: string
  state?: SyncV2StateProbe
}

/** 数据面答案：available 与 unavailable 的判别联合（`data` 只在 available 上存在）。 */
export type SyncV2Result<R> = SyncV2Available<R> | SyncV2Unavailable

/** 构造「有数据」。`state` 只在调用方真的探过盘时传入。 */
export function available<R>(data: R, state?: SyncV2StateProbe): SyncV2Available<R> {
  return state === undefined ? { available: true, data } : { available: true, data, state }
}

/** 构造「说不出」。 */
export function unavailable(
  reason: SyncV2UnavailableReason,
  extra: { detail?: string; state?: SyncV2StateProbe } = {},
): SyncV2Unavailable {
  const answer: SyncV2Unavailable = { available: false, reason }
  if (extra.detail !== undefined) answer.detail = extra.detail
  if (extra.state !== undefined) answer.state = extra.state
  return answer
}

/** 判别函数：写成谓词，`if (!isAvailable(answer)) return` 之后 `answer.data` 才可读。 */
export function isAvailable<R>(answer: SyncV2Result<R>): answer is SyncV2Available<R> {
  return answer.available
}

/**
 * 引擎用来表达「这条记录不存在」的唯一方式。
 *
 * 为什么要有独立错误类：`not-found` 与 `state-unreadable` 在界面上是两句完全不同的话
 * （「没有这条任务」vs「状态读不出，请重试」）。同理，端口**不得**用 `undefined` /
 * 空对象表示不存在 —— 那会在类型上退化成「有数据」。
 */
export class SyncV2NotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SyncV2NotFoundError'
  }
}
