/**
 * 三态对象索引（R-03）。
 *
 * 为什么不能只返回 `RemoteObjectRef[]`：冻结契约里 `list()` 的返回类型是数组，
 * 「目录不存在」和「目录是空的」在数组上**不可区分**。R-03 记录的正是这个事故形态：
 * manifest 损坏被静默当成「什么都没有」，于是新一轮同步把远端对象当成了废弃对象。
 *
 * 因此 provider 额外暴露 `listDetailed()`（契约外增量，不改冻结接口）：
 *  - ok：读到了完整索引（**空数组是合法结果**）；
 *  - missing：索引/目录确实不存在 —— 上层可据此判「首次同步」；
 *  - corrupt：索引存在但读不懂 —— 上层必须判 conflict，绝不能当空。
 *
 * 冻结的 `list()` 由 `listOrThrow()` 派生：missing / corrupt 都抛带稳定 code 的错误，
 * 绝不返回 `[]`。
 */
import type { RemoteObjectRef } from '../contracts.ts';
import { objectListCorrupt, objectListMissing } from './errors.ts';

/** 对象索引读取结果（三态）。 */
export type ObjectListOutcome =
  | { kind: 'ok'; objects: RemoteObjectRef[] }
  | { kind: 'missing' }
  | { kind: 'corrupt'; reason: string; detail: string };

/** 具备三态列表能力的 provider（每个 v2 provider 都应实现）。 */
export interface DetailedListing {
  listDetailed(prefix: string): Promise<ObjectListOutcome>;
}

/** ok 结果构造器。 */
export function listOk(objects: RemoteObjectRef[]): ObjectListOutcome {
  return { kind: 'ok', objects };
}

/** missing 结果构造器。 */
export function listMissing(): ObjectListOutcome {
  return { kind: 'missing' };
}

/** corrupt 结果构造器。 */
export function listCorrupt(reason: string, detail: string): ObjectListOutcome {
  return { kind: 'corrupt', reason, detail };
}

/**
 * 把三态压成冻结契约的数组返回：ok → 数组；其余两态 → 抛错（带稳定 code）。
 *
 * providerId 只用于报错文案与 code 归属，不参与判定。
 */
export function listOrThrow(
  providerId: string,
  prefix: string,
  outcome: ObjectListOutcome,
): RemoteObjectRef[] {
  if (outcome.kind === 'ok') return outcome.objects;
  if (outcome.kind === 'missing') throw objectListMissing(providerId, prefix);
  throw objectListCorrupt(providerId, prefix, `${outcome.reason}: ${outcome.detail}`);
}

/** 按逻辑 key 前缀过滤（调用方可能只想看某个子命名空间）。 */
export function filterByPrefix(
  objects: readonly RemoteObjectRef[],
  prefix: string,
): RemoteObjectRef[] {
  if (prefix === '') return [...objects];
  return objects.filter((o) => o.key.startsWith(prefix));
}

/**
 * 判断一个字节序列是否是「目录/索引不存在」的**确证**。
 *
 * 只认明确的 not-found 语义；超时、认证失败、5xx 一律不算 —— 那是「不知道」，
 * 归入可重试错误而不是 missing（R-03 的反面：把读不出当不存在）。
 */
export function isDefiniteMissingStatus(status: number): boolean {
  return status === 404 || status === 410;
}
