/**
 * rollback-point 展示模型的**数值 / 清单归一**小工具（框架无关纯函数，node 可测）。
 *
 * 从 `src/ui/rollback/rollback-view.ts` 下沉（2026-12-08，file-size-ratchet 上限 1558）：这些函数只处理
 * 宿主线协议里的「数字或清单」「可缺字段的布尔」两种形状，入参用结构类型声明，**不 import 本族
 * 任何类型**，因此搬得干净、可单独测。
 */
import { redact } from '../../security/redaction.ts'

/**
 * 计数或清单 → 数字：宿主回传数字就取数字，回传清单就取长度（两者都是「有多少项」）。
 * 非有限数 / 空 / 形状不符一律 0（调用方据此显示「0 项」，不显示 NaN）。
 */
export function countOf(value: number | readonly string[] | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (Array.isArray(value)) return value.length
  return 0
}

/** 可缺数值 → 数字或 null：只有有限数才算「有值」，其余（缺字段 / null / NaN）一律 null。 */
export function numberOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** 路径/事实清单：逐条脱敏（宿主技术细节不得明文上屏）。 */
export function redactLines(values: readonly string[] | undefined): string[] {
  return (values ?? []).map((line) => redact(line))
}

/** 段可用性：显式 available/restorable 为 false 才算不可用（缺字段 = 宿主没给否定信号）。 */
export function segmentAvailable(segment: { available?: boolean; restorable?: boolean }): boolean {
  return segment.available !== false && segment.restorable !== false
}
