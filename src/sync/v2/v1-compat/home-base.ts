/**
 * v1 文件类分区 → v2 对象路径的 home 基准目录。
 *
 * 唯一事实源是 `src/core/backup.ts` 的 `FILE_BASES`（该表自带注册表加载期自检：注册表新增文件类
 * 分区却忘了补基准目录时进程启动即失败）。这里**不复制那张表**，只做窄适配，理由：
 * - 复制一份必然漂移（skills 的 ZIP 前缀是 `custom/skills/`、home 基准却是 `skills`，两件事）；
 * - 漂移的后果是「按另一条路径读写」，属于静默写错位置，比缺一个分区严重得多。
 * `home-base.test.ts` 直接对 `FILE_BASES` 断言，任何一侧改动都会红。
 *
 * 三态返回值是刻意的（对应 `plan.ts` 里两种不同的 rescan 理由）：
 * - `string`：文件类分区，值即 home 相对基准（`''` = home 根）；
 * - `undefined`：该分区在 v1 里不是文件类分区（JSON / 无载荷）⇒ 调用方记 `no-object-level-hash`；
 * - `null`：是文件类分区但基准未知 ⇒ 调用方记 `home-base-unknown`（当前 `FILE_BASES` 不可能产生，
 *   保留这一态是为了让「查询失败」与「本来就没有」永远可区分）。
 */
import { FILE_BASES } from '../../../core/backup.ts';
import type { SectionId } from '../../../schema/types.ts';

export type HomeBaseResolution = string | null | undefined;

/** 查一个分区在 home 里的基准目录。 */
export function resolveHomeBase(section: SectionId): HomeBaseResolution {
  const base: string | undefined = FILE_BASES[section];
  return base === undefined ? undefined : base;
}

/** `PlanMigrationOptions.homeBaseOf` 的缺省实现。 */
export function defaultHomeBaseOf(): (section: SectionId) => HomeBaseResolution {
  return (section: SectionId) => resolveHomeBase(section);
}
