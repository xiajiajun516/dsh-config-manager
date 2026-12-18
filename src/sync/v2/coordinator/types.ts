/**
 * Sync 2.0 编排层共享类型（WS-E）。
 *
 * 为什么单独一个文件：`sync-group.ts`、`runner.ts` 与 `run-trigger.ts` 都要用 `TriggerSource`，
 * 放在实现文件里会制造「编排 ← 触发器」的反向依赖；这里只放零运行时语义的类型与
 * 纯函数，谁 import 都不会牵出执行代码。
 *
 * 约束：本文件只 `import type`，不引任何 v1 模块。
 */
import type { SectionId } from '../../../schema/types.ts';
import type { ContentHash, ObjectPath } from '../contracts.ts';

/**
 * 自动同步的廉价远端变化探测结果（2026-12-18-autosync-cheap-poll）。
 * `token` 已包含作用域指纹与远端版本摘要；调度器只做不透明字符串比较，不解析。
 */
export type RemoteChangeProbeResult =
  | { readonly kind: 'ok'; readonly token: string }
  | { readonly kind: 'unknown'; readonly reason: string };

/** 探测端口：一次廉价只读远端版本读；绝不写远端/本机，绝不假报 unchanged。 */
export type RemoteChangeProbe = (channel: string) => Promise<RemoteChangeProbeResult>;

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

/**
 * 一个对象在本轮执行里的实际结局（R1 冻结面：BUG-02 的接口）。
 *
 * 为什么需要它：`status: 'succeeded'` 只说明「这个执行单元没抛错」，它回答不了
 * 「每个对象究竟和远端达成了什么一致」。拿分区级的 `succeeded` 去推进整区基线，
 * 正是 BUG-02 的根因（未推送的本机新建/编辑被写进基线，下一轮被当成删除/改动）。
 */
export type LandedObjectAction =
  /** 本机 → 远端：对象已带上远端，双方此后一致。 */
  | 'pushed'
  /** 远端 → 本机：对象已落到本机，双方此后一致。 */
  | 'pulled'
  /** 三方合并后两侧都写成了合并结果。 */
  | 'merged'
  /** 跟随远端（或合并结果）删除本机对象。 */
  | 'removed-local'
  /** 跟随本机删除（或合并结果）删除远端对象。 */
  | 'removed-remote'
  /** 双端本来就一致，一个字节都没写。 */
  | 'in-sync'
  /** 方向/能力不允许，本对象没动过。**不得推基线。** */
  | 'skipped';

/**
 * 一个对象的落地记录：路径 + 动作 + 两侧落地后的摘要。
 *
 * `localHash` / `remoteHash` 是**落地之后**的真相（`null` = 该侧此后无此对象），
 * 不是落地前的条件值 —— 基线推进只认这两个值。
 */
export interface LandedObjectRecord {
  readonly path: ObjectPath;
  readonly action: LandedObjectAction;
  readonly localHash: ContentHash | null;
  readonly remoteHash: ContentHash | null;
  /**
   * 落地后本机对象的清单形状面（BUG-02：基线推进只吃这份，不再回读本机目录）。
   * 双侧收敛（`localHash === remoteHash` 且非 null）时 `size`/`kind` 必填，缺失即 fail-closed。
   */
  readonly size?: number;
  readonly kind?: 'file' | 'symlink';
  readonly mode?: number;
  readonly mtimeMs?: number;
  /**
   * 该对象所属分区（BUG-06）：执行上下文本来就知道自己在跑哪个分区，随落地记录一起上报，
   * 由 `advanceLocalBaseline` / `buildRemoteManifest` 写进 `ObjectEntry.sectionId`。
   *
   * 缺失 = 该记录的来源不认识分区（外部构造的记录）；此时清单里不写该字段，
   * 读侧按「未知」回退路径前缀，绝不猜一个默认分区。
   */
  readonly sectionId?: SectionId;
}
