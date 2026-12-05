/**
 * 选择键与数据身份的映射（`V3-A-01`、`F2-07`）。
 *
 * 单元 id = `<section>:<key>`；`key` 曾经只有两种形态（`id:<pkg>/<areaId>` 或路径派生的
 * `areaKey(root, relPath)`）。身份稳定之后 `key` 统一走 `DataIdentity`，但用户机器上的
 * **旧勾选**仍然拿着旧形态的串 —— 直接换键等于把用户的勾选全部清空。
 *
 * 这一层只做纯映射，不读盘、不碰 UI：
 *  - `mapped`：旧键靠别名表接回新身份（这些勾选**保住**了）；
 *  - `unmapped`：别名表里也没有的键（插件被卸了 / 区域被删了）——调用方必须显式提示，
 *    绝不静默当作「没勾过」。
 *
 * 为什么不在这里落盘：迁移要「预览后确认」（计划 §6.2）。写回是 UI 侧的动作，这里只回答
 * 「如果现在迁移，会映射多少、丢多少」。
 */
import type { IdentityTable } from './plugin-data-registry.ts';

export interface SelectionRemap {
  /** 这一轮生效的选择键（已带 section 前缀；等于新键 ∪ 未变化的旧键） */
  readonly effective: ReadonlySet<string>;
  /** 旧键 → 新键的映射明细（用于「M 个勾选将映射」的预览） */
  readonly mapped: readonly { readonly from: string; readonly to: string }[];
  /** 映射不上的键（用于「K 个无法映射」的预览；调用方必须显示） */
  readonly unmapped: readonly string[];
}

/**
 * 把持久化的旧选择键映射到当前身份。
 *
 * `section` 必须给：`pluginData` 与 `pluginAssets` 共用同一份区域表语义，但单元 id 前缀不同，
 * 不带前缀地映射会让两个分区的同名区域互相串（A 的勾选管到 B 的数据）。
 */
export function remapSelection(
  persisted: readonly string[],
  table: IdentityTable,
  section: string,
): SelectionRemap {
  const prefix = section + ':';
  const effective = new Set<string>();
  const mapped: { from: string; to: string }[] = [];
  const unmapped: string[] = [];
  for (const id of persisted) {
    if (typeof id !== 'string' || id === '') continue;
    const scoped = id.startsWith(prefix);
    const key = scoped ? id.slice(prefix.length) : id;
    if (table.byIdentity.has(key)) {
      effective.add(scoped ? id : prefix + key);
      continue;
    }
    const identity = table.byAlias.get(key);
    if (identity !== undefined) {
      const to = prefix + identity;
      effective.add(to);
      mapped.push({ from: id, to });
      continue;
    }
    // 认不出来的键：不猜、不丢，交给调用方提示（可能是插件被卸载，也可能是别的分区的 id）
    unmapped.push(id);
  }
  return { effective, mapped, unmapped };
}

/** 迁移预览（计划 §6.2 决策点：列出将获新身份 / 将映射 / 无法映射的数量） */
export interface IdentityMigrationPreview {
  readonly reidentified: number;
  readonly mappedSelections: number;
  readonly unmappedSelections: number;
}

export function previewIdentityMigration(
  table: IdentityTable,
  persisted: readonly string[],
  section: string,
): IdentityMigrationPreview {
  const remap = remapSelection(persisted, table, section);
  const derived = table.records.filter((r) => r.identity.derived).length;
  return {
    reidentified: derived,
    mappedSelections: remap.mapped.length,
    unmappedSelections: remap.unmapped.length,
  };
}

/**
 * P1-1b：只对**属于本分区**的持久化选择键做迁移预览。
 *
 * 必须先按 `section + ':'` 过滤：一个请求可能同时带回 `pluginData:*` 与 `pluginAssets:*`
 * 或 `skills:*` 的选择串，不过滤会把别的分区的键算成当前分区的 `unmappedSelections`。
 * 本分区没有任何持久化选择键时返回 `undefined`（无迁移事实 → 界面零渲染）。
 */
export function previewSectionIdentityMigration(
  table: IdentityTable,
  persistedSelections: readonly string[],
  section: string,
): IdentityMigrationPreview | undefined {
  const prefix = section + ':';
  const scoped = persistedSelections.filter((id) => typeof id === 'string' && id.startsWith(prefix));
  if (scoped.length === 0) return undefined;
  return previewIdentityMigration(table, scoped, section);
}

/**
 * P1-1b：把多分区的迁移预览汇总为一条供 UI 展示的预览（全 0 或空清单返回 `undefined`）。
 */
export function mergeIdentityMigrationPreviews(
  previews: readonly IdentityMigrationPreview[],
): IdentityMigrationPreview | undefined {
  if (previews.length === 0) return undefined;
  let reidentified = 0;
  let mappedSelections = 0;
  let unmappedSelections = 0;
  for (const p of previews) {
    reidentified += p.reidentified;
    mappedSelections += p.mappedSelections;
    unmappedSelections += p.unmappedSelections;
  }
  if (reidentified === 0 && mappedSelections === 0 && unmappedSelections === 0) return undefined;
  return { reidentified, mappedSelections, unmappedSelections };
}
