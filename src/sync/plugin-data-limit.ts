/**
 * pluginData 分区（= 一次同步包里插件数据这一块）的字节硬上限与超限错误。
 *
 * **单一来源**：取值直接引用 `SYNC_V2_MAX_OBJECT_BYTES`（64 MiB），不另写字面量 ——
 * 两条闸门必须一起变，写死两份就是下一次「改了一处、另一处还在旧档」的隐患。
 *
 * 为什么必须额外设一条分区级闸门（v2 已有对象级闸门）：对象级只能拒绝「单个文件太大」，
 * 一个分区由 N 个小文件凑到 300 MiB 时它一声不响；而 v2 没有流式入口 —— 整块进内存是结构性的。
 *
 * 超限**报码** `plugin-data-too-large`：绝不静默截断、绝不整块跳过（跳过等于远端那份被少带，
 * 报告还写着成功）。
 *
 * 为什么单独一个文件：v1 的 `section-export.ts` 与 v2 的 `engine/section-scan.ts` 都要用同一条判据，
 * 放在任一实现文件里都会让另一侧反向依赖执行器。
 */
import type { SectionId } from '../schema/types.ts'
import { SYNC_V2_MAX_OBJECT_BYTES } from './v2/contracts.ts'

/** pluginData 单个分区的字节硬上限（= 64 MiB，与对象级闸门同源）。 */
export const PLUGIN_DATA_SYNC_MAX_BYTES = SYNC_V2_MAX_OBJECT_BYTES

/** 超限错误码（与 `object-too-large` 并列，绝不混用）。 */
export const PLUGIN_DATA_TOO_LARGE_CODE = 'plugin-data-too-large' as const

/** pluginData 分区超过 {@link PLUGIN_DATA_SYNC_MAX_BYTES}（**不带截断的半截载荷**）。 */
export class PluginDataSectionTooLargeError extends Error {
  readonly code = PLUGIN_DATA_TOO_LARGE_CODE
  readonly section: SectionId
  readonly bytes: number
  readonly limit: number
  constructor(section: SectionId, bytes: number, limit: number) {
    super(`${PLUGIN_DATA_TOO_LARGE_CODE}: ${section} is ${bytes} bytes, over the ${limit}-byte section limit; nothing was shipped`)
    this.name = 'PluginDataSectionTooLargeError'
    this.section = section
    this.bytes = bytes
    this.limit = limit
  }
}

/**
 * 分区级字节闸门：**只对 pluginData 生效**，其余分区零行为变化（返回 undefined 即放行）。
 * 超过上限直接抛 {@link PluginDataSectionTooLargeError}（调用方按「该分区失败」处理，不写半截载荷）。
 */
export function assertPluginDataSectionBytes(
  section: SectionId,
  sizes: Iterable<number>,
  limit: number = PLUGIN_DATA_SYNC_MAX_BYTES,
): void {
  if (section !== 'pluginData') return
  let total = 0
  for (const size of sizes) total += size
  if (total > limit) throw new PluginDataSectionTooLargeError(section, total, limit)
}
