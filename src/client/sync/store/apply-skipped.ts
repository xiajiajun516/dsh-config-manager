/**
 * `/sync/apply-items` 跳过项的**两形归一**（ADV-3）。
 *
 * 为什么需要：一键同步有两条应用路径，宿主回的 `skipped` 形状目前不一致 ——
 *   - `applyMergePlan`（`/sync/apply-merge`）：`SkippedApplyItem[]`（`{ itemId, adapter, sectionId? }`）；
 *   - `applyItems`（`/sync/apply-items`）：仍是 `string[]`（历史形状；宿主侧统一留作后续，
 *     `src/sync/sync-engine.ts` 正卡在体量棘轮零余量）。
 * 客户端挑一种形状认都会丢数据：只认字符串 ⇒ 新宿主对象全被滤掉（计数恒 0，用户继续看不见）；
 * 只认对象 ⇒ 旧主机的字符串全被滤掉。所以这里**一处**归一，两形都收。
 *
 * 为什么不并进 `merge-view.ts`：那份 `skippedItems` 归一属于 `/sync/apply-merge` 的结果模型，
 * 而本条消费的是 `SyncConfirmView` 自己调 `applyItems` 拿到的响应（此前完全不 import merge-view）。
 * 单独小模块 = 依赖方向不变、能被 `node --test` 直接覆盖，也不去挤 `sync-view.ts` 的 4 行余量。
 *
 * 归一只解决「看得见」，**归因**另有一层：`skipped` 是「本轮未写入项全集」，产 `Skip` 的不只插件闸
 * （`src/sync/credential-plan.ts:37` 凭据同值、`src/core/conflict-decisions.ts:21` 保留本机、
 * `src/core/session-verdict-plan.ts:48` 会话裁决等）。整句说成「插件未安装」是错的，
 * 所以对外给两个都真的数：`n` = 全集（只说「未写入」），`m` = `plugin:` 前缀项数（这部分才是 npm 插件项）。
 */

/** 归一后的跳过项：`itemId` 必有；`sectionId` **只在宿主真的给了非空值时**才出现（绝不补默认值）。 */
export interface ApplySkippedItem {
  itemId: string;
  sectionId?: string;
}

/**
 * 两形（旧 `string[]` / 新对象数组）→ `{ itemId, sectionId? }[]`。
 * 认不出的条目**丢弃**，不抛错：跳过项只是提示，不该让整份应用结果渲染失败。
 * 空字符串 id 视为没有 id（否则会渲染出一条无标签的「跳过」）。
 */
export function normalizeApplySkipped(value: unknown): ApplySkippedItem[] {
  if (!Array.isArray(value)) return [];
  const out: ApplySkippedItem[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      if (entry !== '') out.push({ itemId: entry });
      continue;
    }
    if (typeof entry !== 'object' || entry === null) continue;
    const { itemId, sectionId } = entry as { readonly itemId?: unknown; readonly sectionId?: unknown };
    if (typeof itemId !== 'string' || itemId === '') continue;
    // 缺 sectionId（或给了空串）就不带这个键 —— `'sectionId' in item` 必须如实反映宿主给没给。
    if (typeof sectionId === 'string' && sectionId !== '') out.push({ itemId, sectionId });
    else out.push({ itemId });
  }
  return out;
}

/**
 * npm 插件计划项的 id 前缀 —— 与宿主 `src/adapters/plugin/plugins.ts:55` 的 `PLUGIN_NPM_ITEM_PREFIX`
 * 同一判据（`src/sync/plugin-removals.ts:360` 的 `isNpmInstallItem` 就用它，单源）。
 * 客户端不能 import 宿主模块，所以这里复刻字面量，并由 `apply-skipped.test.ts` 读宿源码钉住不许漂。
 *
 * 为什么**不**数 `sectionId === 'plugins'`：旧宿主回的是 `string[]`，根本没有 sectionId，
 * 按分区判会恒 0 —— 那恰好就是「用户看不见」的那一路。
 */
const PLUGIN_ITEM_PREFIX = 'plugin:';

/** 该跳过项是否 npm 插件项（判据同宿主，见上）。 */
export function isPluginSkipItemId(itemId: string): boolean {
  return itemId.startsWith(PLUGIN_ITEM_PREFIX);
}

/**
 * 结果区那一行的渲染判定：**0 项返回 null**（调用方据此整行不渲染）。
 * 只回两个数，不回列表 —— 跳过项逐条 id 不改变用户决定，逐条列出来只是噪音。
 */
export interface ApplySkippedNotice {
  /** 本轮未写入项全集（含 no-op、凭据同值、保留本机、插件被闸掉…）。 */
  n: number;
  /** 其中 id 带 `plugin:` 前缀的项数（= npm 插件项）。 */
  m: number;
}

/** 两形归一后数两个数：`n` 全集、`m` 其中的 npm 插件项。0 项 → `null`。 */
export function applySkippedNotice(value: unknown): ApplySkippedNotice | null {
  const items = normalizeApplySkipped(value);
  if (items.length === 0) return null;
  return { n: items.length, m: items.filter((item) => isPluginSkipItemId(item.itemId)).length };
}

/** 文案分支键：`m > 0` 才带插件归因，否则只说「未写入」（归因必须被代码逐条证明）。 */
export type ApplySkippedKey = 'syncflow.applySkipped' | 'syncflow.applySkippedPlugins';

/** 只收本模块这两条键的翻译器（`TranslateNS<'config-manager-sync'>` 可直接传入）。 */
export type ApplySkippedTranslate = (key: ApplySkippedKey, params: Record<string, string>) => string;

/** 拼出那一行：`m > 0` 走带插件归因的键，否则走纯「未写入」的键。 */
export function applySkippedText(notice: ApplySkippedNotice, t: ApplySkippedTranslate): string {
  return notice.m > 0
    ? t('syncflow.applySkippedPlugins', { n: String(notice.n), m: String(notice.m) })
    : t('syncflow.applySkipped', { n: String(notice.n) });
}
