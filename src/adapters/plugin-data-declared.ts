/**
 * 「已安装插件自述数据目录（dsh.dataDirs）」的**单一扫描实现**。
 *
 * 为什么单独一个模块：这份扫描有两个消费者 ——
 *  - \`pluginData\` / \`pluginAssets\` adapter（决定要收集哪些区域）；
 *  - \`plugins\` adapter（导出选择器「按插件看」需要知道**每个插件自己声明的数据区域**，
 *    才能在不读任何数据目录的前提下画出树骨架）。
 * 两处各写一份必然漂移（同一条铁律：同一事实只有一份实现）。
 *
 * 语义（与改造前 plugin-data.ts 的私有实现逐字一致）：
 *  - 读的是 **profile 实际安装**的那份 manifest（\`profiles/<profile>/node_modules/<pkg>/package.json\`），
 *    不是全局目录 —— 同一个包在不同 profile 可以是不同版本，声明必须取本 profile 装的；
 *  - 读不到（未安装 / 无声明 / 形状非法）一律跳过：本机制是**附加**信息，绝不因为一个包读不出来
 *    就影响内置来源或整次导出；
 *  - 本函数**不缓存**（缓存策略由调用方决定：pluginData 有实例级 TTL 缓存，plugins 有模块级缓存）。
 */
import { MAX_TOTAL_DECLARED_AREAS, parseDeclaredAreas } from '../core/plugin-data-registry.ts';
import type {
  PluginDataDeclaredWarning, PluginDataDroppedArea, PluginDataSource,
} from '../core/plugin-data-registry.ts';
import type { HostContext } from '../core/types.ts';

/** 单次扫描最多读取多少个已安装插件的 manifest（防御性上限：profile 依赖数量异常时不无限读） */
export const MAX_DECLARED_PACKAGES = 300;

/**
 * 解析声明时用的 profile 目录名。
 *
 * 与 DSH 的 profile 解析同口径：空 / undefined = \`web\`（与改造前的私有实现一致）。
 */
export function declaredProfileName(profile: string | undefined): string {
  return profile !== undefined && profile !== '' ? profile : 'web';
}

/** 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。 */
/**
 * 读本 profile 的 `dependencies` 键（C 的包白名单）。
 *
 * 与 `scanDeclaredDataSources` 同一份读取口径：只读本 profile 装的 manifest、读不到就是空；
 * 上限与声明扫描同一个 `maxPackages`（异常 manifest 不放大读取成本）。
 */
export async function readProfileDependencies(
  ctx: HostContext,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<string[]> {
  const base = 'profiles/' + declaredProfileName(ctx.profile);
  try {
    const raw = await ctx.fs.readFile(base + '/package.json');
    const parsed: unknown = JSON.parse(new TextDecoder().decode(raw));
    const dep = (parsed as { dependencies?: unknown } | null)?.dependencies;
    if (dep === null || typeof dep !== 'object') return [];
    return Object.keys(dep as Record<string, unknown>).slice(0, maxPackages);
  } catch {
    return [];
  }
}

/** 一条被忽略的区域声明：包名 + 声明的原始 path + 机器原因码 */
export interface DeclaredDrop {
  readonly packageName: string;
  readonly path: string;
  readonly reason: PluginDataDroppedArea['reason'];
}

/** 一条「写了但不生效」的单项：包名 + 所在区域 relPath + 字段 + 原值 */
export interface DeclaredPatternWarning {
  readonly packageName: string;
  readonly path: string;
  readonly field: PluginDataDeclaredWarning['field'];
  readonly value: string;
}

/** 扫描结果：可用来源 + 被忽略的逐区域明细 + 不生效的单项（调用方负责把它们变成告警文案） */
export interface DeclaredScanResult {
  readonly sources: PluginDataSource[];
  readonly dropped: DeclaredDrop[];
  /** 区域仍然有效、只是其中某个 `include` / `exclude` / `env` 项不生效 */
  readonly warnings: DeclaredPatternWarning[];
  /** 解析阶段超过上限被截断的告警条数（绝不静默截断） */
  readonly warningsOverflow: number;
  /** P2-11：因单包/全局区域上限而被截断的声明区域数 */
  readonly areasTruncated: number;
}

/**
 * 扫描本机已安装插件自述的数据目录声明（零副作用；读不到的一律跳过）。
 *
 * **逐区域**：某条区域写坏了只丢那一条，同一声明的其它区域照常返回，坏的那条进 dropped
 * 让调用方点名（旧实现走 parseDeclaredDataDirs，一条坏声明作废整个插件的数据 —— 审计 A4）。
 */
export async function scanDeclaredDataSources(
  ctx: HostContext,
  maxPackages: number = MAX_DECLARED_PACKAGES,
): Promise<DeclaredScanResult> {
  const base = 'profiles/' + declaredProfileName(ctx.profile);
  const sources: PluginDataSource[] = [];
  const dropped: DeclaredDrop[] = [];
  const warnings: DeclaredPatternWarning[] = [];
  let warningsOverflow = 0;
  let areasTruncated = 0;
  let totalAreasKept = 0;
  const deps = await readProfileDependencies(ctx, maxPackages);
  for (const name of deps) {
    try {
      const raw = await ctx.fs.readFile(base + '/node_modules/' + name + '/package.json');
      const manifest: unknown = JSON.parse(new TextDecoder().decode(raw));
      const parsed = parseDeclaredAreas(name, manifest);
      areasTruncated += parsed.areasTruncated;
      if (parsed.source !== null) {
        const room = MAX_TOTAL_DECLARED_AREAS - totalAreasKept;
        if (room <= 0) {
          areasTruncated += parsed.source.areas.length;
        } else if (parsed.source.areas.length > room) {
          areasTruncated += parsed.source.areas.length - room;
          sources.push({ ...parsed.source, areas: parsed.source.areas.slice(0, room) });
          totalAreasKept += room;
        } else {
          sources.push(parsed.source);
          totalAreasKept += parsed.source.areas.length;
        }
      }
      for (const d of parsed.dropped) dropped.push({ packageName: name, path: d.path, reason: d.reason });
      for (const w of parsed.warnings) warnings.push({ packageName: name, ...w });
      warningsOverflow += parsed.warningsOverflow;
    } catch {
      // 未安装 / 无 manifest → 无声明，跳过
    }
  }
  return { sources, dropped, warnings, warningsOverflow, areasTruncated };
}
