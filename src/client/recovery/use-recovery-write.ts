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
import { runStore, type RecoveryStoreSlice } from '../run-store.ts'
import { writeFamilyOf } from './write-slots.ts'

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
 * 互斥族与槽位转换都在 `write-slots.ts`（唯一事实源）；本文件只做 React 侧的订阅与登记包装。
 * 这里再导出一次，是为了让组件/单测的既有 import 路径不变。
 */
export { WRITE_FAMILY, writeFamilyOf, type RecoveryWriteFamily, type RecoveryWriteSlot } from './write-slots.ts'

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

/**
 * 缓存：只有 `writes` 的**数组引用**变了才重建 keys。
 *
 * 为什么必须缓存：`useSyncExternalStore` 用 Object.is 比较 getSnapshot 的返回值，selector 每次
 * `.map()` 都出新数组 ⇒ React 判定「store 每轮都在变」⇒ 强制重渲染 ⇒ 抛 Maximum update depth
 * exceeded（#185，真机症状 = 点「环境 → 维护与诊断」整块白屏）。
 *
 * 引用比较在这里是**精确**的，不是近似：`writes` 是替换式更新（`beginWriteSlot`/`endWriteSlot`
 * 返回新数组，经 `runStore.beginRecoveryWrite`/`endRecoveryWrite` 落进 store），所以数组引用变了
 * 必然对应「真有一次动作开始或结束」；其余 patch 只换 `recovery` 外层对象，`writes` 引用原样透传。
 */
let cachedWrites: RecoveryStoreSlice['writes'] | null = null
let cachedKeys: readonly string[] = EMPTY_KEYS

/** selector 本体（模块级常量，引用稳定）。导出供单测钉住「同状态同引用」。 */
export function selectWriteKeys(): readonly string[] {
  const writes = runStore.getSnapshot().recovery.writes
  if (writes !== cachedWrites) {
    cachedWrites = writes
    cachedKeys = writes.map((slot) => slot.key)
  }
  return cachedKeys
}

/** 订阅「所有在飞动作的 key」（selector 引用稳定，subscribe 才能跳过无变化重渲染）。 */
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
