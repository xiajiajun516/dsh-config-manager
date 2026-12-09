/**
 * 推送预览里「远端现有快照数」这一行的**分档文案**（ADV2-B-2）—— 未知 / 确知为空 / 确知有几份。
 *
 * 为什么值得单独一个模块：引擎在「同步状态读不出」时返回结构化失败，并**故意**删掉
 * `remoteSnapshotCount`（`src/sync/push-skip.ts` 的 previewPush 失败分支：那一刻它根本
 * 不知道远端有几份快照）。客户端曾经把这个缺键当 0 读，于是「未知」被渲染成
 * 「远端暂无快照：本次将创建首个同步基线」—— 引擎侧刚修掉的那句谎话换个位置又说了一遍。
 *
 * 分档判定收在这里（纯函数、node 单测直测），渲染处只调用本函数：
 *  - `undefined` → 新增键 `syncflow.pushRemoteCountUnknown`（「远端快照数未知」）
 *  - `0`         → 既有键 `syncflow.pushFirstBaseline`（**逐字不动**：确知为空才是首次推送）
 *  - 正数        → 既有数字档 `probe.snapshotCount`（「远端现有快照：N 份」）
 */
import type { TranslateNS } from '../../client-types.ts';

/** 提示带档位：未知与「确知为空」都要警示（这次推送不是普通增量），正数只是信息。 */
export type RemoteCountTone = 'warn' | 'info';

/**
 * 三档文案。返回 `null` 表示「这一档不该上屏」—— 当前没有输入落到这一档，保留给调用方
 * 做「不渲染」判断（渲染处按 `countText !== null` 守卫，而不是自己再写一遍分档 if）。
 */
export function remoteCountText(
  count: number | undefined,
  t: TranslateNS<'config-manager-sync'>,
): string | null {
  if (count === undefined) return t('syncflow.pushRemoteCountUnknown');
  if (count === 0) return t('syncflow.pushFirstBaseline');
  return t('probe.snapshotCount', { count: String(count) });
}

/** 与 {@link remoteCountText} 同源的档位：未知 / 0 = warn，正数 = info。 */
export function remoteCountTone(count: number | undefined): RemoteCountTone {
  return count === undefined || count === 0 ? 'warn' : 'info';
}
