/**
 * 恢复面板「进行中的短写盘动作」—— 统一登记点（tech-debt #7）。
 *
 * 为什么单独一个文件：面板拆成 4 个文件后，体检卡 / 体检弹窗 / 布局归位 / 主面板都要读写同一份
 * 进行中态。state 的归属方是 `run-store.ts` 的 `recovery.write` 切片（内存瞬态、不落盘），
 * 这里只放三样东西：订阅 hook、动作 key 常量表、统一的登记/清除包装。
 *
 * **互斥口径（env-I11）**：按**族**互斥，不是全局一把锁。同族（写同一份持久态）只允许一个在飞，
 * 跨族可以并行；`beginRecoveryWrite` 拒绝同族第二个动作，而不是覆盖它的登记。族的划分见
 * `WRITE_FAMILY`，判定单点在 `writeFamilyOf()`。
 *
 * **为什么不全局互斥**：全锁会把「磁盘清理」与「锁回收」互相堵住 —— 清理还在删文件时用户就回收
 * 不了锁，界面看起来像卡住。反过来，单槽又不够：不同族的动作写的是不同持久态，单槽会让第二个
 * 动作覆盖第一个的登记，前一个按钮在飞行中重新变成可点（那正是 env-I11 的原始症状）。
 * 拒绝而不是排队：排队会把用户当时点的动作悄悄延后到另一个动作之后执行，语义已经变了。
 */
import { useSyncExternalStore } from 'react'
import { runStore } from '../run-store.ts'

/**
 * 动作 key 表：一个动作一个**稳定字符串**（切页 / 重挂后按键判定同一条，不能带随机成分）。
 * 单条会话修复用 unitId 派生 —— 它是会话库给的稳定 id，不是渲染序号。
 */
export const WRITE_KEY = {
  /** 单条会话修复的「预览 → 应用」 */
  sessionRepair: (unitId: string): string => `session-repair:${unitId}`,
  /** 一键修复：整批只占一个槽（取舍见 SessionHealthDialog 头注释） */
  sessionRepairAll: 'session-repair-all',
  sessionLayoutPreview: 'session-layout:preview',
  sessionLayoutApply: 'session-layout:apply',
  safeModeClear: 'safe-mode-clear',
  lockRecover: 'lock-recover',
  rescueOn: 'rescue:on',
  rescueOff: 'rescue:off',
  diskCleanup: 'disk-cleanup',
  rollbackRewind: 'rollback:rewind',
  rollbackDelete: 'rollback:delete',
  rollbackPrefs: 'rollback:prefs',
  rollbackPurge: 'rollback:purge',
} as const

/**
 * 互斥族（env-I11）：**写同一份持久态的动作归一族，同族只允许一个在飞，跨族并行。**
 *
 * 分族依据是「这些动作最终写的是哪个东西」，不是按钮在哪个卡片上：
 *  - `session`：会话日志与布局归位（同一棵会话树；布局归位会搬 storages 目录）
 *  - `env-lock`：环境锁文件与 SAFE MODE 标记（同一份控制面状态）
 *  - `rescue`：救援模式开关（成对改同一份 profile 依赖面）
 *  - `rollback`：回滚台账（台账文件 + 内容寻址载荷）
 *  - `disk`：磁盘清理（只删 `tmp` 与过期导出，与上面四族无交集）
 *
 * 关键验收：`disk-cleanup` 在飞时 `lock-recover` **必须仍可点**（反之亦然）—— 全锁会把清理与
 * 锁回收互相堵住，用户会以为界面卡住。`disk` 与其余四族分属不同族，天然不互斥。
 */
export const WRITE_FAMILY = {
  session: 'session',
  envLock: 'env-lock',
  rescue: 'rescue',
  rollback: 'rollback',
  disk: 'disk',
} as const

export type RecoveryWriteFamily = (typeof WRITE_FAMILY)[keyof typeof WRITE_FAMILY]

/**
 * key → 族。**必须覆盖 `WRITE_KEY` 的每一个 key**（单测逐条钉住）：
 * 漏一个就等于那个动作退化成「只和自己互斥」，跨 key 并发写又回来了。
 * 前缀派生（`session-repair:<unitId>`）走链式判断，不做 `startsWith` 的全部放开。
 */
export function writeFamilyOf(key: string): RecoveryWriteFamily {
  if (key.startsWith('session-repair:')) return WRITE_FAMILY.session
  switch (key) {
    case WRITE_KEY.sessionRepairAll:
    case WRITE_KEY.sessionLayoutPreview:
    case WRITE_KEY.sessionLayoutApply:
      return WRITE_FAMILY.session
    case WRITE_KEY.safeModeClear:
    case WRITE_KEY.lockRecover:
      return WRITE_FAMILY.envLock
    case WRITE_KEY.rescueOn:
    case WRITE_KEY.rescueOff:
      return WRITE_FAMILY.rescue
    case WRITE_KEY.diskCleanup:
      return WRITE_FAMILY.disk
    case WRITE_KEY.rollbackRewind:
    case WRITE_KEY.rollbackDelete:
    case WRITE_KEY.rollbackPrefs:
    case WRITE_KEY.rollbackPurge:
      return WRITE_FAMILY.rollback
    default:
      // 未知 key 一律自成一族：宁可少互斥，也不能把它并进某一族去误挡别人。
      return `unknown:${key}` as RecoveryWriteFamily
  }
}

/** 选择器必须是模块级常量（引用稳定，subscribe 才能跳过无变化的重渲染）。 */
const selectWriteKey = (): string | null => runStore.getSnapshot().recovery.write?.key ?? null

/**
 * 订阅「当前进行中的写盘动作 key」（**只给兼容/布尔读法**：多族并行时返回最早那个）。
 *
 * 读的是模块级单例 ⇒ 切 tab 卸载再挂载，读回的还是同一个动作 —— 这正是 tech-debt #7 的诉求
 * （「切页丢视图、用户不知道还在写」）。刷新则一律回 null（该字段不进 `toPersistedState` 白名单）。
 *
 * 需要判断「我这个按钮是不是在飞」时**必须**用 `useRecoveryWriteKeys()`：多族并行时本 hook 只有
 * 一个 key，另一族的按钮会误判成空闲。
 */
export function useRecoveryWriteKey(): string | null {
  return useSyncExternalStore(runStore.subscribe, selectWriteKey)
}

const EMPTY_KEYS: readonly string[] = []
const selectWriteKeys = (): readonly string[] => runStore.getSnapshot().recovery.writes.map((slot) => slot.key)

/** 订阅「所有在飞动作的 key」（数组引用只在 store 真变时换，subscribe 能跳过无变化重渲染）。 */
export function useRecoveryWriteKeys(): readonly string[] {
  return useSyncExternalStore(runStore.subscribe, selectWriteKeys, () => EMPTY_KEYS)
}

/**
 * 一次写盘动作的执行结果。
 *
 * `ran: false` = **被同族互斥拒绝**（同族已有动作在飞），任务体一行都没执行。
 * 用带标签的结果而不是 `T | undefined`：任务本身返回 `void` 时两者分不开，调用方会把
 * 「没跑」当成「跑完了、零结果」。
 */
export type RecoveryWriteOutcome<T> = { ran: true; value: T } | { ran: false }

/**
 * 登记 → 执行 → 清除。**所有**短写盘动作都走这里，别在组件里手写 begin/end：
 * 漏掉一次 end 就是一个永远不结束的进行中态（按钮永久禁用），比不登记更糟。
 * `finally` 保证抛错也清除；`endRecoveryWrite` 的 key 校验保证晚到的清除不抹掉后一个动作。
 *
 * **族级互斥**（env-I11）：同族被占时返回 `{ ran: false }`，任务体不执行；跨族照常执行。
 * 族的归属由 `writeFamilyOf(key)` 单点决定，调用方不需要知道自己是哪一族。
 */
export async function withRecoveryWrite<T>(
  key: string,
  task: () => Promise<T>,
): Promise<RecoveryWriteOutcome<T>> {
  if (!runStore.beginRecoveryWrite(key, writeFamilyOf(key))) return { ran: false }
  try {
    return { ran: true, value: await task() }
  } finally {
    runStore.endRecoveryWrite(key)
  }
}
