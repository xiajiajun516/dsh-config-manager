/**
 * 启动关键配置文件清单（相对 homeDir）。
 *
 * 为什么单独成文件：这份清单有两个互不相关的消费者，生命周期也不同 ——
 *  1. core/boot-safety.ts（导入安全闸门）：判断「盘面是否还自洽到能启动」，长期在用；
 *  2. 灾备快照线（已按产品定位收敛下线）：曾用它做变更监听与恢复回声候选文件。
 *
 * 灾备线删除时不能连带删掉这份清单 —— 导入/恢复的启动自洽审计仍在用它。
 * 因此把它放在一个与灾备无关的模块里，避免下次清理功能时被误删。
 *
 * 本模块**零依赖**（`src/client/import/ConflictList.tsx` 也 import 它）：折叠判定必须自己实现，
 * 不能借 `utils/paths.ts`（那里 `import path from 'node:path'`，会把 node 内建拉进浏览器包）。
 */

/** 启动关键配置文件（相对 homeDir；**大小写敏感**的字节口径，见 `isBootCriticalRel`） */
export const BOOT_CRITICAL_RELS: readonly string[] = [
  'settings.yaml',
  'settings.json',
  'cordis.patch.yml',
  '.env',
  'AGENTS.md',
];

/** 绕过结构化通道按原样写、且必须重启才生效的启动关键文件（相对 homeDir） */
const RAW_RESTART_RELS: readonly string[] = ['settings.yaml', 'settings.json', 'cordis.patch.yml'];

/**
 * 裸 home 相对路径的纯字符串归一：`\` → `/`、丢空段与 `.`、按段折叠 `..`（越根时保留原段）。
 *
 * 与 `utils/paths.ts` 的 `normalizePathCollapsed()` 同口径，但**不能 import** 那个模块
 * （它带 `node:path`，本模块要能被 client 打包）；两处都只做字符串运算，没有 IO 语义。
 */
function collapseRel(rel: string): string {
  const out: string[] = [];
  for (const segment of rel.replaceAll('\\', '/').split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (out.length > 0 && out[out.length - 1] !== '..') {
        out.pop();
        continue;
      }
      // 越根：保留原段（`../settings.json` 因此不等于 `settings.json`）——
      // 这类路径本就过不了 `pathRuleViolations`，这里只保证不因折叠而与真实目标撞上。
      out.push('..');
      continue;
    }
    out.push(segment);
  }
  return out.join('/');
}

/** 大小写折叠后的启动关键表（`BOOT_CRITICAL_RELS` 的派生视图，不替代原数组） */
const BOOT_CRITICAL_FOLDED: ReadonlySet<string> = new Set(BOOT_CRITICAL_RELS.map((rel) => rel.toLowerCase()));

/** 大小写折叠后的「按原样写 + 需重启」表（`RAW_RESTART_RELS` 的派生视图） */
const RAW_RESTART_FOLDED: ReadonlySet<string> = new Set(RAW_RESTART_RELS.map((rel) => rel.toLowerCase()));

/**
 * 这个 home 相对路径是否落在启动关键文件上 —— **大小写折叠 + 路径折叠**，宁严勿宽。
 *
 * 为什么折叠：Windows / macOS 的默认文件系统大小写不敏感，备份里的 `Settings.JSON` /
 * `AGENTS.MD` 落盘就是 `settings.json` / `AGENTS.md` 本体（NTFS 上连 `readdir` 的名字都不变）。
 * 拿它跟全小写的 `BOOT_CRITICAL_RELS` 做**大小写敏感**比较会判成「普通文件」，危险目标闸门
 * 直接放行 ⇒ 静默覆盖启动配置。因此凡是「判断某 rel 是否是启动关键文件」的调用点都必须走这里，
 * 语义取向是**保守**：宁可多给用户一次逐项决策，不可少给（判据 → `docs/evidence/coverage-audit.md` §4.5）。
 *
 * 例外：需要与**盘面字节**逐字对齐的地方（`core/boot-safety.ts` 的启动自洽审计按真实文件名读盘）
 * 仍用 `BOOT_CRITICAL_RELS.includes()` —— 那里折叠会去读一个不存在的名字。
 */
export function isBootCriticalRel(rel: string): boolean {
  const collapsed = collapseRel(rel);
  if (collapsed === '') return false;
  return BOOT_CRITICAL_FOLDED.has(collapsed.toLowerCase());
}

/**
 * 这个 home 相对路径是否属于「按原样写、必须重启才生效」的启动关键文件（同样大小写/路径折叠）。
 *
 * 用途：写侧决定 `needsRestart`、缺口清单决定 `raw-write` / `partial-coverage` 两类缺口的归属。
 */
export function isRawRestartRel(rel: string): boolean {
  const collapsed = collapseRel(rel);
  if (collapsed === '') return false;
  return RAW_RESTART_FOLDED.has(collapsed.toLowerCase());
}

/** profile 下启动关键配置文件（相对 homeDir） */
export function profileCriticalRels(profile: string): string[] {
  return [
    'profiles/' + profile + '/cordis.patch.yml',
    'profiles/' + profile + '/package.json',
    'profiles/' + profile + '/cordis.yml',
    'profiles/' + profile + '/pnpm-workspace.yaml',
  ];
}
