/**
 * 迁移步骤契约（供迁移链注册表与单步实现共享，避免 index ↔ step 互相 import）。
 */
export interface MigrationStep {
  from: number;
  to: number;
  /** 纯函数式转换：输入旧结构 → 输出新结构（不触碰目标 DSH） */
  migrate(doc: unknown): unknown;
}
