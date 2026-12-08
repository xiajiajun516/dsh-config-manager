/**
 * 恢复面板「短写盘动作」的**互斥族与槽位转换**（env-I11）。
 *
 * 为什么单独一个文件：
 *  ① `run-store.ts` 有体量棘轮（`tests/file-size-ratchet.test.ts` 只许下调），族表与纯转换留在那里
 *     只会把它继续堆高；
 *  ② 族表是**只有一份**的事实（族按「写的是不是同一份持久态」划），组件、store、单测都从这一处读，
 *     散成两处就会出现「按钮以为空闲、store 却拒绝」的分歧。
 *
 * 这里只放纯函数与常量：不碰 React、不碰 store 实例，方便单测直接钉。
 */

/** 一次在飞的写盘动作 */
export interface RecoveryWriteSlot {
  /** 动作 key（稳定字符串；单条会话修复由 unitId 派生） */
  key: string
  /** 互斥族：写同一份持久态的一组动作共用同一个族名 */
  family: string
  startedAt: number
}

/**
 * 互斥族：**同族只允许一个在飞，跨族并行。**
 *
 * 分族依据是「这些动作最终写的是哪个东西」，不是按钮在哪个卡片上：
 *  - `session`：会话日志与布局归位（同一棵会话树；布局归位会搬 storages 目录）
 *  - `env-lock`：环境锁文件与 SAFE MODE 标记（同一份控制面状态）
 *  - `rescue`：救援模式开关（成对改同一份 profile 依赖面）
 *  - `rollback`：回滚台账（台账文件 + 内容寻址载荷）
 *  - `disk`：磁盘清理（只删 `tmp` 与过期导出，与上面四族无交集）
 *
 * 关键验收：`disk-cleanup` 在飞时 `lock-recover` **必须仍可点**（反之亦然）—— 全锁会把清理与
 * 锁回收互相堵住，用户会以为界面卡住。
 */
export const WRITE_FAMILY = {
  session: 'session',
  envLock: 'env-lock',
  rescue: 'rescue',
  rollback: 'rollback',
  disk: 'disk',
} as const

export type RecoveryWriteFamily = (typeof WRITE_FAMILY)[keyof typeof WRITE_FAMILY]

/** key → 族。**必须覆盖 `WRITE_KEY` 的每一个 key**（单测逐条钉住）。 */
export function writeFamilyOf(key: string): RecoveryWriteFamily {
  if (key.startsWith('session-repair:')) return WRITE_FAMILY.session
  switch (key) {
    case 'session-repair-all':
    case 'session-layout:preview':
    case 'session-layout:apply':
      return WRITE_FAMILY.session
    case 'safe-mode-clear':
    case 'lock-recover':
      return WRITE_FAMILY.envLock
    case 'rescue:on':
    case 'rescue:off':
      return WRITE_FAMILY.rescue
    case 'disk-cleanup':
      return WRITE_FAMILY.disk
    case 'rollback:rewind':
    case 'rollback:delete':
    case 'rollback:prefs':
    case 'rollback:purge':
      return WRITE_FAMILY.rollback
    default:
      // 未知 key 一律自成一族：宁可少互斥，也不能把它并进某一族去误挡别人。
      return `unknown:${key}` as RecoveryWriteFamily
  }
}

/** 登记结果：`ok=false` = 同族已有动作在飞，调用方必须**不执行任务体** */
export interface BeginSlotResult {
  ok: boolean
  next: RecoveryWriteSlot[]
}

/** 同族被占则拒绝（不排队、不覆盖 —— 覆盖会让前一个动作的按钮在飞行中重新变可点）。 */
export function beginWriteSlot(slots: readonly RecoveryWriteSlot[], key: string, family: string, at: number): BeginSlotResult {
  if (slots.some((slot) => slot.family === family)) return { ok: false, next: slots as RecoveryWriteSlot[] }
  return { ok: true, next: [...slots, { key, family, startedAt: at }] }
}

/** 只清自己那个 key：晚到的 `finally` 不得抹掉别人的在飞态。返回 null 表示没匹配上（不必 patch）。 */
export function endWriteSlot(slots: readonly RecoveryWriteSlot[], key: string): RecoveryWriteSlot[] | null {
  const next = slots.filter((slot) => slot.key !== key)
  return next.length === slots.length ? null : next
}

/** 兼容字段 `recovery.write` 的取值：最早那个在飞动作（`ConfigManagerSection` 按 `!== null` 判有没有写在飞）。 */
export function oldestWrite(slots: readonly RecoveryWriteSlot[]): { key: string; startedAt: number } | null {
  const first = slots[0]
  return first === undefined ? null : { key: first.key, startedAt: first.startedAt }
}
