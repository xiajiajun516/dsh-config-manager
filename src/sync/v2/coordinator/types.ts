/**
 * Sync 2.0 编排层共享类型（WS-E）。
 *
 * 为什么单独一个文件：`sync-group.ts` 与 `autosync.ts` 都要用 `TriggerSource`，
 * 放在实现文件里会制造「编排 ← 触发器」的反向依赖；这里只放零运行时语义的类型与
 * 纯函数，谁 import 都不会牵出执行代码。
 *
 * 约束：本文件只 `import type`，不引任何 v1 模块。
 */
import type { SectionId } from '../../../schema/types.ts';

/** 同步组模式（计划 §7 WS-E：独立 / 镜像 / 主备）。 */
export type GroupMode = 'independent' | 'mirror' | 'primary-standby';

/** 同步方向；决定 Provider 必须具备的能力位与状态机走 uploading 还是 downloading。 */
export type SyncDirection = 'push' | 'pull' | 'bidirectional';

/**
 * 触发源。计划 §10 A4 要求 7 种各有一条断言：
 * 手动 / 定时 / 启动 / 远端变化 / 本地变化 / 网络恢复 / 断点续跑。
 */
export type TriggerSource =
  | 'manual'
  | 'timer'
  | 'startup'
  | 'remote-change'
  | 'local-change'
  | 'network-recovery'
  | 'resume';

/** 一次运行的最小执行单元：provider × section。 */
export interface SectionPlanItem {
  sectionId: SectionId;
  providerId: string;
}

/**
 * 执行单元的去重键。
 *
 * 同一 provider 的同一分区在一轮里只执行一次：重复入队会变成「同一路径两个写者」，
 * 正是 R-12 要灭的形态（跨进程另算，见 core/ 的 StateStore）。
 */
export function planItemKey(item: SectionPlanItem): string {
  return `${item.providerId}::${item.sectionId}`;
}
