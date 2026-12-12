/**
 * 覆盖地图：**home 相对路径 → 分区归属**的单一事实源（2026-11-24 extras 计划 §3k.1 冻结）。
 *
 * 三件事只在这里定义，别处只消费：
 *  1) `COVERAGE_ROOTS` —— 每个分区在 home 里的根（`Record<SectionId, …>` ⇒ 新增分区不补一行即
 *     tsc 报错；这就是「每分区有映射」的编译期强制点）；
 *  2) `classifyPath()` —— 体检引擎（`src/core/coverage-audit.ts`）与缺口清单共用的归属判据：
 *     只回答「这条路径归谁 / 谁都不归 / 结构性跳过」，**不读字节、不判敏感**；
 *  3) `EXTRAS_EXCLUDED_TOP_LEVEL` / `EXTRAS_META_BASENAMES` —— extras 适配器「未归属顶层条目」
 *     的唯一排除表（由 `COVERAGE_ROOTS` 派生，新增分区自动生效）。
 *
 * 分层约束：本文件属 schema 层，**只允许** import type 与 schema 内零依赖模块（不得 import
 * `src/core/**`；`src/schema/coverage-map.test.ts` 有一条断言扫源码钉住它）。
 *
 * 为什么 `classifyPath()` 不判敏感（`skipCode: 'sensitive'` 由体检引擎自己产出）：
 * 冻结的验收要求 `.env` → `unknown` —— 敏感是**内容/策略**判定，归属是**结构**判定；
 * 两件事混在一张表里会让「谁都不归」与「归谁但内容不可外带」无法区分，缺口文案只能二选一。
 */
import type { SectionId } from './types.ts';
import { SECTION_IDS } from './section-registry.ts';

/** 覆盖分桶（冻结签名，见计划 §3k.1） */
export type CoverageBucket = 'covered' | 'skipped' | 'unknown' | 'dynamic';

/** 结构性跳过原因（冻结签名，见计划 §3k.1；取值只许增、不许改语义） */
export type SkipCode =
  | 'sensitive'
  | 'too-large'
  | 'budget'
  | 'unreadable'
  | 'symlink'
  | 'nodeModules'
  | 'otherProfile'
  | 'cache'
  | 'log'
  | 'tmp'
  | 'dotGit'
  | 'envOverride'
  | 'sameContent';

/** 一条覆盖记录（冻结签名） */
export interface CoverageEntry {
  /** 相对 home 的 POSIX 路径 */
  relPath: string;
  bucket: CoverageBucket;
  /** 归属分区（`unknown` / `dynamic` 的 profile 内路径可以没有） */
  sectionId?: SectionId;
  skipCode?: SkipCode;
  sizeBytes?: number;
  mtimeMs?: number;
  /** 该路径只被本分区**部分**覆盖（如 `storages/` 里只有 workspace.json 归 workspaces） */
  coverage?: 'full' | 'partial';
  /** 只做了结构判定、没有读字节确认内容（体检从不读字节 ⇒ 恒 true） */
  contentUnverified?: boolean;
}

/**
 * 每个分区的 home 相对根。
 *
 * - `{ roots: [...] }`：静态可判的落点；目录根以 `/` 结尾（`storages/` 这类复合根直接用文件全路径）。
 * - `{ dynamic: '...' }`：落点不在 home 里或由宿主决定（凭据槽 / 系统主目录 / 插件自述白名单 /
 *   extras 的「未归属顶层」），结构扫描阶段无法静态归属。
 *
 * `Record<SectionId, …>` 是**故意**的：漏一个分区 = tsc 报错（计划 S1「每分区有映射」）。
 */
export const COVERAGE_ROOTS: Record<
  SectionId,
  { roots: string[]; profileScoped?: boolean } | { dynamic: string }
> = {
  settings: { roots: ['settings.yaml'] },
  // ui 与 settings / providers 同住 settings.yaml：结构层只能判到文件，namespace 级归属交给适配器。
  ui: { roots: ['settings.yaml'] },
  providers: { roots: ['settings.yaml'] },
  plugins: { roots: ['cordis.patch.yml', 'profiles/'], profileScoped: true },
  mcp: { roots: ['cordis.patch.yml', 'profiles/', 'storages/mcp_connector.json'], profileScoped: true },
  prompts: { roots: ['cordis.patch.yml', 'profiles/'], profileScoped: true },
  skills: { roots: ['skills/'] },
  agentPresets: { roots: ['.agent-presets/'] },
  agentInstructions: { roots: ['AGENTS.md'] },
  workspaces: { roots: ['storages/workspace.json'] },
  // 插件文件：收集面由插件清单白名单决定（不是固定目录）⇒ 结构层不可静态归属。
  pluginFiles: { dynamic: 'plugin-manifest-whitelist' },
  // 凭据：状态与值都在宿主凭据槽（`.credentials.yaml` 只是镜像，值绝不进报告）。
  credentialsStatus: { dynamic: 'credential-slots' },
  secrets: { dynamic: 'credential-values' },
  sessions: { roots: ['sessions/'] },
  self: { roots: ['dsh-config-manager/', 'sync/', 'market/', 'exports/'] },
  // 第三方插件数据落在**系统主目录**（`HostContext.osHomeDir`），不是 `$DSH_HOME`。
  pluginData: { dynamic: 'os-home-plugin-data' },
  pluginAssets: { dynamic: 'os-home-plugin-assets' },
  attachments: { roots: ['attachments/'] },
  // 附加文件 = 未被其它分区归属的 home 顶层条目（逐个由适配器按排除表判定）。
  extras: { dynamic: 'unowned-top-level' },
  // 共享 Agents 目录落在系统主目录（~/.agents/skills + ~/.agents/AGENTS.md），非 $DSH_HOME。
  sharedAgents: { dynamic: 'os-home-shared-agents' },
};

/**
 * 非文件类分区的落点表：结构扫描拿不到「一个目录」，只能记它落在哪一载体上。
 *
 * 存在的理由：体检报告要能对每个分区回答「为什么这里没有可扫描的根」，而不是让读者以为漏扫。
 */
export const COVERAGE_LANDING: Record<SectionId, string> = {
  settings: 'settings.yaml (host namespace descriptions)',
  ui: 'settings.yaml (UI namespaces)',
  providers: 'settings.yaml (llm-* sections)',
  plugins: 'cordis.patch.yml + profiles/<p>/cordis.patch.yml + host plugin list',
  mcp: 'cordis.patch.yml + profiles/<p>/cordis.patch.yml + storages/mcp_connector.json',
  prompts: 'cordis.patch.yml + profiles/<p>/cordis.patch.yml',
  skills: 'skills/',
  agentPresets: '.agent-presets/',
  agentInstructions: 'AGENTS.md',
  workspaces: 'storages/workspace.json',
  pluginFiles: 'whitelisted files from the host plugin list (individually resolved absolute paths)',
  credentialsStatus: 'host credential slots (status only, never values)',
  secrets: 'host credential slots (values; never enter the report)',
  sessions: 'sessions/',
  self: 'dsh-config-manager/ + sync/ + market/ + exports/',
  pluginData: 'OS home dir/<plugin data dir> (HostContext.osHomeDir)',
  pluginAssets: 'OS home dir/<plugin asset dir> (HostContext.osHomeDir)',
  attachments: 'attachments/ (only objects referenced by sessions)',
  extras: 'home top-level entries not owned by any other section',
  sharedAgents: 'OS home dir/.agents/ (HostContext.osHomeDir)',
};

/**
 * 「被别的分区部分覆盖」的声明：分区自己的根之外，还有哪些分区**共享**同一片目录。
 *
 * 用途：缺口清单与体检报告要能说「这块不是我漏扫，是隔壁分区只带走了一部分」，
 * 而不是把 `storages/` 整片记成 extras 漏收或 workspaces 漏扫。
 * `Record<SectionId, …>` ⇒ 新增分区必须显式给一行（空数组也算表态）。
 */
export const PARTIALLY_COVERED_BY: Record<SectionId, SectionId[]> = {
  settings: [],
  ui: [],
  providers: [],
  plugins: ['mcp', 'prompts'],
  mcp: ['plugins', 'prompts'],
  prompts: ['plugins', 'mcp'],
  skills: [],
  agentPresets: [],
  agentInstructions: [],
  workspaces: ['mcp'],
  pluginFiles: [],
  credentialsStatus: [],
  secrets: [],
  sessions: ['attachments'],
  self: [],
  pluginData: [],
  pluginAssets: [],
  attachments: ['sessions'],
  // 未归属顶层里仍可能夹着别的分区只带走一部分的目录（如 storages/ 只归 workspaces 一个文件）。
  extras: ['workspaces', 'sessions', 'self'],
  sharedAgents: [],
};

/** 结构扫描的固定跳过目录（与 `src/utils/recursive-walk.ts` 的 node_modules 跳过同口径） */
const STRUCTURAL_SKIPS: readonly { match: (segments: readonly string[], relPath: string) => boolean; code: SkipCode }[] = [
  { match: (s) => s.includes('node_modules'), code: 'nodeModules' },
  { match: (s) => s.includes('.git'), code: 'dotGit' },
  { match: (s) => s[0] === 'cache' || (s[0] === 'market' && s[1] === 'cache'), code: 'cache' },
  { match: (s, rel) => s[0] === 'logs' || rel.toLowerCase().endsWith('.log'), code: 'log' },
  { match: (s) => s[0] === 'tmp' || s[0] === '.tmp', code: 'tmp' },
];

/** POSIX 归一化（只做分类需要的折叠：反斜杠、`./`、重复斜杠、尾部斜杠） */
function normalizeRel(relPath: string): string {
  let rel = relPath.replace(/\\/g, '/').trim();
  while (rel.startsWith('./')) rel = rel.slice(2);
  rel = rel.replace(/\/{2,}/g, '/');
  if (rel.endsWith('/')) rel = rel.slice(0, -1);
  return rel;
}

function staticRootsOf(sectionId: SectionId): readonly string[] {
  const spec = COVERAGE_ROOTS[sectionId];
  return 'roots' in spec ? spec.roots : [];
}

/** 根是否覆盖该路径（文件根 = 全等；目录根 = 前缀 + 段边界） */
function rootCovers(root: string, relPath: string): boolean {
  if (root.endsWith('/')) return relPath === root.slice(0, -1) || relPath.startsWith(root);
  return relPath === root;
}

/**
 * 归属判定（冻结签名）。
 *
 * 判定顺序（顺序即语义，别改）：结构性跳过 → 别的 profile → 其它 profile 的 profile 内路径（dynamic）
 * → 注册表静态根（按 `SECTION_IDS` 顺序取第一个命中）→ `unknown`。
 *
 * `unknown` = 「没有任何分区声明这片路径」：可能是用户自己的文件（extras 会带走它）、也可能是
 * 某个分区**动态**收集面的一角；区分交给 extras 适配器与缺口清单，本函数不下结论。
 */
export function classifyPath(
  relPath: string,
  opts: { otherProfiles: string[] },
): { bucket: CoverageBucket; sectionId?: SectionId; skipCode?: SkipCode } {
  const rel = normalizeRel(relPath);
  if (rel === '' || rel === '.') return { bucket: 'unknown' };
  const segments = rel.split('/');

  const structural = STRUCTURAL_SKIPS.find((rule) => rule.match(segments, rel));
  if (structural !== undefined) return { bucket: 'skipped', skipCode: structural.code };

  if (segments[0] === 'profiles') {
    const profile = segments[1] ?? '';
    if (profile !== '' && opts.otherProfiles.includes(profile)) {
      return { bucket: 'skipped', skipCode: 'otherProfile' };
    }
    // 本 profile 内的补丁层 / pnpm-workspace 由 profileScoped 分区按 profile 决定，结构层不可静态归属。
    return { bucket: 'dynamic' };
  }

  for (const sectionId of SECTION_IDS) {
    if (staticRootsOf(sectionId).some((root) => rootCovers(root, rel))) {
      return { bucket: 'covered', sectionId };
    }
  }
  return { bucket: 'unknown' };
}

/** 某个分区是否有静态可扫描的根（体检引擎据此决定「走目录」还是「走宿主」） */
export function hasStaticRoots(sectionId: SectionId): boolean {
  return staticRootsOf(sectionId).length > 0;
}

/**
 * extras 包的元数据文件名（**不是**单元，永远不进 `FilesSection.files`）。
 *
 * 载体是包内 `extras/<basename>`（见计划 D5：链接信息在包内文件，不进 manifest）。
 * 只有这一份清单：适配器、缺口清单、导入端都从这里取。
 */
export const EXTRAS_META_BASENAMES: readonly string[] = ['symlinks.json', 'excluded.json'] as const;

/** 是否某个分区的静态根顶到 home 顶层的第一段（用于 extras 的顶层排除表） */
function topSegmentOf(root: string): string {
  return root.split('/')[0] ?? '';
}

/**
 * extras **绝不带走**的 home 顶层条目。
 *
 * 两个来源合并：
 *  1) 其它分区静态根的第一段（`settings.yaml` / `sessions` / `storages` …）+ `profiles`
 *     —— 由 `COVERAGE_ROOTS` 派生，新增分区自动生效，不会漏一行；
 *  2) 结构性噪声目录（`node_modules` / `.git` / `cache` / `logs` / `tmp`）—— 不是用户数据。
 *
 * 注意 `storages/` 也在列表里：extras 只收「整条」未归属顶层条目，`storages/` 里已有
 * `workspace.json` 归 workspaces，按计划 D3 不把半归属目录拆给 extras（partial 记录见
 * `PARTIALLY_COVERED_BY`）。
 */
/**
 * 已被 pluginData 内置来源认领的 DSH home 顶层段（A 方案）。
 *
 * **刻意不进** EXTRAS_EXCLUDED_TOP_LEVEL：extras 要先「看见」这些条目才能报
 * adapter.extrasYielded（让位必须可见），由 adapter 的 claimedTopLevel 过滤完成。
 *
 * 与 src/core/plugin-data-registry.ts 的 claimedDshHomeTopLevels() 必须一致 ——
 * 本文件属 schema 层、不得 import core，故此处是声明式副本，一致性由
 * src/schema/coverage-map.test.ts 的对照用例钉住（不一致即红）。
 */
export const CLAIMED_DSH_HOME_TOP_LEVELS: readonly string[] = Object.freeze(['bot', 'plugin-data', 'storages']);
export const EXTRAS_EXCLUDED_TOP_LEVEL: readonly string[] = Object.freeze(
  [...new Set([
    ...SECTION_IDS.flatMap((id) => staticRootsOf(id).map(topSegmentOf)),
    'profiles',
    'node_modules',
    '.git',
    'cache',
    'logs',
    'tmp',
    '.tmp',
  ].filter((seg) => seg !== ''))].sort(),
);

/**
 * 包内元数据目录（zip 根级，`meta/<sectionId>/<name>`）。
 *
 * 为什么不是 `extras/<name>`（RT20 收口后的修正，S3 回报暴露的真实冲突）：extras 的
 * 包内相对路径与 home 相对路径是 1:1 的，于是「载体」`extras/symlinks.json` 与用户 home
 * 里真的存在一个顶层 `symlinks.json` 会撞成同名 zip 条目 —— 谁覆盖谁取决于读侧去重顺序，
 * 且两个方向都错。放到 zip 根的 `meta/` 下（不是任何分区的 filePrefix），用户内容永远
 * 不会与载体同名，同时它仍在 `integrity/checksums.json` 里被逐条校验。
 *
 * 因此：`EXTRAS_META_BASENAMES` 只用于**识别包内载体**，**不**参与「顶层条目是否可收」
 * 的判定（用户的 `symlinks.json` 是普通单元，照常带走）。
 */
export const PACKAGE_META_PREFIX = 'meta/' as const;

/** 判断某个 home 相对路径的**顶层条目**是否允许作为 extras 单元（大小写按调用方决定：Windows 先折叠） */
export function isExtrasEligibleTopLevel(topSegment: string): boolean {
  const seg = topSegment;
  return seg !== '' && !EXTRAS_EXCLUDED_TOP_LEVEL.includes(seg);
}
