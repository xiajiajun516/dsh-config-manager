/**
 * I 项：单轮自动同步的本地导出复用缓存（作用域只限一次 runOnceInternal 内部）。
 *
 * 解决的问题：单轮内 `detectPhase -> hasLocalChanges -> merge -> push` 对未变更分区重复调用
 * `adapter.export()`（无锁 3 次 / 有锁 4 次；当 `plugins` 含超限/软链/20k+ 本地插件导致
 * `local-plugin-host.packedCache` 放弃缓存时，每次导出都要重跑全树 stat / `npm pack`）。
 *
 * 边界不变量：
 * - 只缓存 `includeSecrets: false` 的导出结果（含 `warnings`/`counts`/`files`/`data`），含密导出恒绕过；
 * - cache key 的形状钉死在 `optionsKeyOf()`（D1-⑦）：**全部** `includeItems` 切片 + `sessions.limit`，
 *   而不是只有本分区那一项 —— 附件分区（`attachments`）的白名单放在 `includeItems.sessions` 里
 *   （计划 2026-11-28-sync-attachments D2），只按本分区 id 取 items 会让「整库导出」与「按会话白名单
 *   导出」共用同一个 key，先跑的那次结果被后一次错误复用（真机上表现为漏附件或带上孤儿对象）。
 * - 键首段恒为 `${id}\u0001`，`invalidate()` 靠这个前缀按分区失效，**不许把 id 挪出首段**；
 * - 磁盘写入（`applyMergePlan`）后按写入分区失效，失败回滚清空全池，绝不把写入前内容当落盘后状态；
 * - 有 `mutationLock` 时，锁前预检与锁内重检各自独立实例化缓存，不跨越锁边界复用（保住 TOCTOU 重检语义）。
 */
import type { ConfigAdapter, ExportOptions, ExportSection, HostContext } from '../core/types.ts';
import type { SectionId } from '../schema/types.ts';

/** 条目分隔符（切片 id 之间）：`\u0000` 已被「同一列表内的成员」占用，故用 `\u0002`。 */
const ITEM_GROUP_SEP = '\u0002';
/** 切片列表内成员分隔符（与旧实现一致，运行时是真 NUL）。 */
const ITEM_SEP = '\u0000';
/** 分区 id 与切片成员的连接符。 */
const SLICE_ASSIGN = '=';
/** 选项段落与 `sessions.limit` 段落的分隔符（D1-⑦ 的 `|`）。 */
const LIMIT_SEP = '|';

/**
 * 导出选项的键（D1-⑦ 逐字形状）：
 * `${adapter.id}\u0001` + 按 `SectionId` 排序的 `id=items.join('\u0000')` 列表 + `|${sessions.limit}`。
 *
 * 为什么把**全部**切片都写进键：`attachments` 的白名单来自 `includeItems.sessions`，它自己没有
 * 切片项；只看 `includeItems[adapter.id]` 会让「无切片（整库）」与「带会话白名单」撞键。
 */
function optionsKeyOf(opts: ExportOptions): string {
  const entries = Object.entries(opts.includeItems ?? {}) as [SectionId, string[] | undefined][];
  const slices: string[] = [];
  for (const [id, items] of entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (items === undefined) continue;
    slices.push(`${id}${SLICE_ASSIGN}${items.join(ITEM_SEP)}`);
  }
  const limit = opts.sessions?.limit ?? '';
  return `${slices.join(ITEM_GROUP_SEP)}${LIMIT_SEP}${limit}`;
}

export class RoundExportCache {
  private readonly entries = new Map<string, ExportSection>();

  async getOrExport(adapter: ConfigAdapter, ctx: HostContext, opts: ExportOptions): Promise<ExportSection> {
    if (opts.includeSecrets) {
      return adapter.export(ctx, opts);
    }
    const key = `${adapter.id}\u0001${optionsKeyOf(opts)}`;
    const hit = this.entries.get(key);
    if (hit !== undefined) return hit;
    const result = await adapter.export(ctx, opts);
    this.entries.set(key, result);
    return result;
  }

  /** 使指定分区的全部导出参数变体失效（applyMergePlan 写入磁盘后调用）。 */
  invalidate(ids: readonly SectionId[]): void {
    if (ids.length === 0) return;
    const prefixes = ids.map((id) => `${id}\u0001`);
    for (const key of this.entries.keys()) {
      if (prefixes.some((prefix) => key.startsWith(prefix))) {
        this.entries.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
  }
}
