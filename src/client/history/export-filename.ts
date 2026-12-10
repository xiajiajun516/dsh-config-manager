/**
 * 导出附件名（history-A1）：本地时间到秒。
 *
 * 为什么要时间戳：浏览器对同名下载只会追加 " (1)"，用户分不清哪份才是刚导出的那份；
 * 导出是「把审计记录带走」的动作，文件名必须能自证时间。
 *
 * 为什么单独成模块而不是放在 `sync/history-model.ts` 或 `history/history-api.ts`：
 * `client-types.ts` 反向 import `history-api.ts`（注入 `HistoryApi`），而 `history-model.ts`
 * 又 import type `client-types.ts` —— 任一侧直接 import 另一侧都会闭合
 * `client-types → history-api → history-model → client-types` 的循环（arch:check no-circular）。
 * 本模块零依赖，两侧都能安全引用。
 *
 * @param ext 'json'（JSON 报告）| 'md'（Markdown 报告）
 */
export function historyExportFileName(ext: 'json' | 'md', now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `migration-history-${stamp}.${ext}`
}
