/**
 * 任务写动作的**可操作性判定**（WS-F 第二棒）。
 *
 * 这块之所以单独成模块，是因为按钮能不能出现必须只有一处判据：
 *
 * - `read-models.ts` 的 `canCancel/canPause/canResume` 是**数据面视角**的粗粒度提示，
 *   其中 `canPause` 连 `running` 也算「可暂停」；
 * - 而队列真的接受什么，只有 `src/sync/v2/state/task-queue.ts:setPausedLocked` 说了算 ——
 *   它只对 `queued` 放开，非 `queued` 一律 `TaskQueueError('task-state')`。
 *
 * 两边不一致时如果直接照抄 `canPause`，用户会在 `running` 任务上看到一个**必然失败**的按钮。
 * 所以这里以队列为准重算，`read-models` 一个字节都不动。
 *
 * 另一条同样来自队列：暂停不是 `state: 'paused'`（`SyncTask.state` 是冻结六值联合，没有它），
 * 而是「`state` 仍是 `queued` + `pausedAt` 锚点」。因此 `paused` 必须**显式传入** ——
 * 本模块不从 `phase` 猜（队列暂停时 `phase` 保持暂停前那一态，实测见
 * `docs/evidence/sync-v2-audit-ui.md` §10）。拿不到 `paused` 就传 `false`，
 * 效果只是「恢复」按钮不出现，而不是凭空造一个「已暂停」。
 */

import type { SyncTask } from '../../sync/v2/contracts.ts';

/** 三个写动作（与 `POST /sync/v2/tasks` 的 `action` 一一对应）。 */
export const SYNC_V2_TASK_ACTIONS = ['cancel', 'pause', 'resume'] as const;

export type SyncV2TaskAction = (typeof SYNC_V2_TASK_ACTIONS)[number];

/** 单条任务上应该出现哪些按钮。 */
export interface SyncV2ActionVisibility {
  readonly cancel: boolean;
  readonly pause: boolean;
  readonly resume: boolean;
}

/** 判定输入：队列状态 + 「是否有 `pausedAt` 锚点」。 */
export interface SyncV2ActionFacts {
  readonly state: SyncTask['state'];
  /** 任务是否处于暂停中（队列 `pausedAt !== undefined`）。拿不到就传 `false`。 */
  readonly paused: boolean;
}

/**
 * 队列真的接受的动作才置 true：
 * - `cancel`：`queued` / `running`（终态请开新任务，取消已无意义）；
 * - `pause`：只有 `queued` 且当前未暂停（`running` 会被队列拒掉；重复暂停是幂等空操作，不必给按钮）；
 * - `resume`：只有 `queued` 且已暂停（暂停只发生在 `queued`，所以 `running + paused` 不成立）。
 */
export function projectActionVisibility(facts: SyncV2ActionFacts): SyncV2ActionVisibility {
  const queued = facts.state === 'queued';
  const running = facts.state === 'running';
  return {
    cancel: queued || running,
    pause: queued && !facts.paused,
    resume: queued && facts.paused,
  };
}

/** 按固定顺序（取消 → 暂停 → 恢复）列出可见动作；空数组表示一个按钮都不出现。 */
export function visibleActions(visibility: SyncV2ActionVisibility): SyncV2TaskAction[] {
  const actions: SyncV2TaskAction[] = [];
  if (visibility.cancel) actions.push('cancel');
  if (visibility.pause) actions.push('pause');
  if (visibility.resume) actions.push('resume');
  return actions;
}
