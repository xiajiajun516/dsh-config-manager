import { formatMinuteStamp, parseDateInput } from '../../../utils/time.ts'

/** ISO 时间 → 本地可读字符串（短格式）；空串显示占位符、非法输入原样回显。 */
export function formatDateTime(iso: string): string {
  if (!iso) return '—'
  const d = parseDateInput(iso)
  return d === null ? iso : formatMinuteStamp(d)
}

/**
 * ISO 时间 → 完整本地时间字符串（用于 title 悬停提示与表格时间列）。
 * 非法/空输入回退 ''（不渲染 title，避免出现无意义的提示）。
 */
export function formatDateTimeFull(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const pad = (v: number): string => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
