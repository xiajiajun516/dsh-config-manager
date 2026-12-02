/**
 * 编排层的状态机推进（WS-E）。
 *
 * 计划 §6.3 把判定函数划给 `core/fsm.ts`（WS-A），但那份实现尚未落地；编排层不能因此
 * 跳过状态校验（R-02「无无法解释状态」靠的就是非法转移必抛）。这里的口径：
 *
 * - 转移表是 `contracts.ts` 的 `LEGAL_TRANSITIONS`，**不复制、不改写**，只读；
 * - 本文件只是「按表推进 + 非法必抛」的薄壳，等 `core/fsm.ts` 落地后由上层注入替换，
 *   语义完全一致（表是唯一事实源，谁实现都不该有第二套判定）。
 *
 * 不含自环：同态赋值不是转移，`to(当前态)` 一律抛错。
 */
import { LEGAL_TRANSITIONS } from '../contracts.ts';
import type { SyncPhase } from '../contracts.ts';

/** 是否合法转移。表里没列出的边一律非法（白名单语义，不是黑名单）。 */
export function isLegalTransition(from: SyncPhase, to: SyncPhase): boolean {
  return LEGAL_TRANSITIONS[from].includes(to);
}

/** 非法转移的错误名；测试与日志按这个名字过滤。 */
export const PHASE_VIOLATION_NAME = 'SyncPhaseViolation';

/** 非法转移即抛。消息里带上 from/to，便于直接定位是哪一步调用越权。 */
export function assertLegalTransition(from: SyncPhase, to: SyncPhase): void {
  if (isLegalTransition(from, to)) return;
  const error = new Error(`illegal phase transition: ${from} -> ${to}`);
  error.name = PHASE_VIOLATION_NAME;
  throw error;
}

/** 一次运行内的阶段控制器。 */
export interface PhaseController {
  readonly current: SyncPhase;
  /** 前进到下一态；非法即抛，当前态不变。 */
  to(next: SyncPhase): SyncPhase;
}

export function createPhaseController(initial: SyncPhase = 'idle'): PhaseController {
  let current = initial;
  return {
    get current(): SyncPhase {
      return current;
    },
    to(next: SyncPhase): SyncPhase {
      assertLegalTransition(current, next);
      current = next;
      return current;
    },
  };
}
