/**
 * autosync v2 触发器（WS-E）。
 *
 * 与 v1 的差别（对应审计 R-08 / R-10）：
 * - 「排队的触发」与「退避计划」在 v1 只活在内存里，重启即丢；v2 在这里把**决策**
 *   变成可断言的值（`TriggerDecision`），落库由 `SyncTask` / `TaskQueue` 负责，
 *   本模块不假装自己持久化。
 * - 判定全部用注入时钟，不读 `Date.now()`：同一条触发序列在任何机器上得到同一结果，
 *   否则「最小间隔」这类规则没法测。
 *
 * 七种触发源（计划 §10 A4）：
 * - manual：用户显式触发，绕过自动同步开关、暂停、防抖与最小间隔（人是最终裁决者）；
 * - timer：定时轮次，受 `timerIntervalMs` 与最小间隔约束；
 * - startup：进程启动触发，一次进程只消费一次；
 * - local-change / remote-change：防抖合并，避免编辑器连续保存触发连推；
 * - network-recovery / resume：补跑，立即执行（这段时间的变更不能等下一个轮次）。
 *
 * 共同约束：同一时刻只允许一轮在跑；运行中到达的触发一律 `defer` 到结束后，
 * 不丢、不并发 —— 并发是 R-12「两个写者互相覆盖」的入口。
 */
import type { TriggerSource } from './types.ts';

export interface AutosyncConfig {
  /** 自动同步总开关；关闭后只有 manual 放行。 */
  enabled: boolean;
  /** 暂停（冲突未决或用户手动暂停）；manual 仍放行。 */
  paused: boolean;
  /** 本地/远端连续变化的合并窗口。 */
  debounceMs: number;
  /** 两轮之间的最小间隔（从上一轮开始计）。 */
  minIntervalMs: number;
  /** 定时轮询间隔；<= 0 表示关闭定时轮次。 */
  timerIntervalMs: number;
}

export const DEFAULT_AUTOSYNC_CONFIG: AutosyncConfig = {
  enabled: true,
  paused: false,
  debounceMs: 2_000,
  minIntervalMs: 15_000,
  timerIntervalMs: 300_000,
};

export type TriggerAction = 'run' | 'defer' | 'drop';

/** 一次触发裁决。`defer` 一定带 `runAt`，调用方据此排定时器。 */
export interface TriggerDecision {
  action: TriggerAction;
  source: TriggerSource;
  reason: string;
  /** action === 'defer' 时的目标时间（epoch ms）。 */
  runAt?: number;
}

export interface AutosyncSnapshot {
  running: boolean;
  lastRunAt: number | null;
  lastRunSource: TriggerSource | null;
  pendingAt: number | null;
  pendingSource: TriggerSource | null;
  startupConsumed: boolean;
}

export interface AutosyncController {
  /** 外部事件到达（文件变化、网络恢复、用户点击…）。 */
  notify(source: TriggerSource): TriggerDecision;
  /** 时钟推进：到点的排队项与定时轮次在这里兑现。 */
  tick(): TriggerDecision;
  beginRun(source: TriggerSource): void;
  endRun(): void;
  snapshot(): AutosyncSnapshot;
  setConfig(patch: Partial<AutosyncConfig>): void;
}

export interface AutosyncDeps {
  now?: () => number;
}

export function createAutosyncController(
  initial: AutosyncConfig = DEFAULT_AUTOSYNC_CONFIG,
  deps: AutosyncDeps = {},
): AutosyncController {
  const now = deps.now ?? (() => Date.now());
  let config: AutosyncConfig = { ...initial };
  let running = false;
  let lastRunAt: number | null = null;
  let lastRunSource: TriggerSource | null = null;
  let pendingAt: number | null = null;
  let pendingSource: TriggerSource | null = null;
  let startupConsumed = false;
  let nextTimerAt: number | null = config.timerIntervalMs > 0 ? now() + config.timerIntervalMs : null;

  /**
   * 排定一次触发。
   * `at` 是「理论上最早可以跑的时间」，真正时间还要抬高到 `lastRunAt + minIntervalMs`；
   * 抬高后如果已经过去，就直接判定为 `run`。
   */
  function schedule(source: TriggerSource, at: number, t: number, reason: string): TriggerDecision {
    const floor = lastRunAt === null ? at : lastRunAt + config.minIntervalMs;
    const target = Math.max(at, floor);
    if (target <= t) {
      pendingAt = null;
      pendingSource = null;
      return { action: 'run', source, reason };
    }
    pendingAt = target;
    pendingSource = source;
    return {
      action: 'defer',
      source,
      reason: `${reason} (min-interval ${config.minIntervalMs}ms, deferred to ${new Date(target).toISOString()})`,
      runAt: target,
    };
  }

  function guardAuto(source: TriggerSource): TriggerDecision | null {
    if (!config.enabled) return { action: 'drop', source, reason: 'autosync disabled' };
    if (config.paused) return { action: 'drop', source, reason: 'autosync paused (unresolved conflict or manual pause)' };
    return null;
  }

  function notify(source: TriggerSource): TriggerDecision {
    const t = now();

    if (source === 'manual') {
      if (running) {
        pendingAt = t;
        pendingSource = source;
        return { action: 'defer', source, reason: 'manual: run in progress, queued', runAt: t };
      }
      return { action: 'run', source, reason: 'manual: explicit trigger bypasses enable/pause/debounce/min-interval' };
    }

    const blocked = guardAuto(source);
    if (blocked !== null) return blocked;

    if (source === 'startup') {
      if (startupConsumed) return { action: 'drop', source, reason: 'startup: already consumed in this process' };
      startupConsumed = true;
      if (running) {
        pendingAt = t;
        pendingSource = source;
        return { action: 'defer', source, reason: 'startup: run in progress, queued', runAt: t };
      }
      return { action: 'run', source, reason: 'startup: triggered once on startup' };
    }

    if (running) {
      if (pendingAt === null || t < pendingAt) {
        pendingAt = t;
        pendingSource = source;
      }
      return { action: 'defer', source, reason: 'run in progress, merged into next', runAt: pendingAt };
    }

    if (source === 'local-change' || source === 'remote-change') {
      return schedule(source, t + config.debounceMs, t, `${source}: debounce ${config.debounceMs}ms`);
    }
    return schedule(source, t, t, `${source}: catch-up run`);
  }

  function tick(): TriggerDecision {
    const t = now();

    if (pendingAt !== null && pendingSource !== null && pendingAt <= t) {
      const source = pendingSource;
      if (running) {
        return { action: 'defer', source, reason: 'queued trigger due, but run in progress', runAt: t };
      }
      if (source !== 'manual') {
        const blocked = guardAuto(source);
        if (blocked !== null) {
          pendingAt = null;
          pendingSource = null;
          return blocked;
        }
      }
      pendingAt = null;
      pendingSource = null;
      return { action: 'run', source, reason: 'tick: queued trigger executed' };
    }

    // 已有排定中的触发（防抖窗口内）：不再判定时轮次，避免同一时刻出现两个 run。
    if (pendingAt !== null) {
      return {
        action: 'drop',
        source: pendingSource ?? 'timer',
        reason: 'scheduled trigger pending, waiting for it',
      };
    }

    const blocked = guardAuto('timer');
    if (blocked !== null) return blocked;

    if (config.timerIntervalMs <= 0) {
      nextTimerAt = null;
      return { action: 'drop', source: 'timer', reason: 'timer disabled' };
    }
    if (nextTimerAt === null) {
      nextTimerAt = t + config.timerIntervalMs;
      return { action: 'drop', source: 'timer', reason: 'next timer scheduled' };
    }
    if (t < nextTimerAt) {
      return { action: 'drop', source: 'timer', reason: 'next timer not due' };
    }

    nextTimerAt = t + config.timerIntervalMs;
    if (running) {
      return { action: 'defer', source: 'timer', reason: 'timer due, but run in progress', runAt: t };
    }
    const floor = lastRunAt === null ? t : lastRunAt + config.minIntervalMs;
    if (floor > t) {
      pendingAt = floor;
      pendingSource = 'timer';
      return { action: 'defer', source: 'timer', reason: 'timer due but min-interval not satisfied', runAt: floor };
    }
    return { action: 'run', source: 'timer', reason: 'timer: periodic round due' };
  }

  function beginRun(source: TriggerSource): void {
    running = true;
    lastRunAt = now();
    lastRunSource = source;
  }

  function endRun(): void {
    running = false;
    nextTimerAt = config.timerIntervalMs > 0 ? now() + config.timerIntervalMs : null;
  }

  function snapshot(): AutosyncSnapshot {
    return { running, lastRunAt, lastRunSource, pendingAt, pendingSource, startupConsumed };
  }

  function setConfig(patch: Partial<AutosyncConfig>): void {
    const previousTimer = config.timerIntervalMs;
    const next: AutosyncConfig = { ...config };
    if (patch.enabled !== undefined) next.enabled = patch.enabled;
    if (patch.paused !== undefined) next.paused = patch.paused;
    if (patch.debounceMs !== undefined) next.debounceMs = patch.debounceMs;
    if (patch.minIntervalMs !== undefined) next.minIntervalMs = patch.minIntervalMs;
    if (patch.timerIntervalMs !== undefined) next.timerIntervalMs = patch.timerIntervalMs;
    config = next;
    if (config.timerIntervalMs !== previousTimer) {
      nextTimerAt = config.timerIntervalMs > 0 ? now() + config.timerIntervalMs : null;
    }
  }

  return { notify, tick, beginRun, endRun, snapshot, setConfig };
}
