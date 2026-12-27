import type { PluginDataArea, PluginDataEntryRef, PluginDataRoot, PluginDataSource } from './types.ts';
import { areaBackup } from './builtin-sources.ts';

export function normalizeHomeRel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v === '' || v.startsWith('/') || /^[A-Za-z]:/.test(v) || /[\u0000-\u001f]/.test(v)) return null;
  if (v.endsWith('/')) return null;
  for (const part of v.split('/')) {
    if (part === '' || part === '.' || part === '..' || part === '~') return null;
  }
  return v;
}

/**
 * 声明字段（`dsh.dataDirs[].path` / `include` / `exclude`）专用严格相对路径归一化（P1-01）。
 *
 * 与 `normalizeHomeRel` 的唯一差异：严格拒绝反斜杠 `\`，与 JSON Schema Draft 2020-12
 * (`RelativeHomePath` / `AreaPattern`) 及协议 §2.1 / §5.1(5) 保持三端完全一致。
 */
export function normalizeDeclaredRel(value: unknown): string | null {
  if (typeof value !== 'string' || value.includes('\\')) return null;
  return normalizeHomeRel(value);
}

/**
 * `resolve.from` 的校验：相对主目录，且只允许 `~` 作为**首段**。
 *
 * 与 `normalizeHomeRel` 的差别只有这一处：`path` 里 `~` 一律非法，而配置文件常在主目录下的
 * 固定位置（如 `~/.example/config.json`），作者会自然写 `~`。
 * 裸 `~`、中间的 `~` 段仍然拒绝 —— 那不是文件路径。
 */
export function normalizeResolveFrom(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.includes('\u0000') || value.includes('\\')) return null;
  const v = value.trim();
  if (v === '' || /[\u0000-\u001f]/.test(v)) return null;
  if (v.startsWith('//') || /^[A-Za-z]:/.test(v) || v.startsWith('/')) return null;
  if (v.startsWith('~/')) {
    const rest = v.slice(2);
    if (rest.startsWith('@$')) return null;
    const norm = normalizeHomeRel(rest);
    return norm === null || norm !== rest ? null : '~/' + rest;
  }
  if (v.startsWith('@$') || v.startsWith('~')) return null;
  const norm = normalizeHomeRel(v);
  return norm === null || norm !== v ? null : v;
}

/**
 * 绝对路径的规范形态：盘符形态保留 `D:`（盘符转大写），POSIX 形态去掉前导 `/`。
 *
 * 为什么 POSIX 要去前导 `/`：这个值要进包内 ref（`//home/other/media`），而 ref 的前缀本身
 * 就是 `//`；留着前导 `/` 会拼出 `///home/other/media`，解码时前缀与路径分不开。存成不带 `/`
 * 的形态后，`//` + 值恒等于 ref，`areaKey` 与 `encodeRootRef` 也因此天然同形。
 *
 * 拒绝：空串、NUL、尾斜杠、`x:` 后没有段、`.git`/`..`/空段/`~` 段（`normalizeHomeRel` 的口径）。
 */
export function normalizeAbsolutePath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v === '' || v.includes('\u0000') || v.endsWith('/')) return null;
  if (/^[A-Za-z]:\//.test(v)) {
    const rest = normalizeHomeRel(v.slice(3));
    return rest === null ? null : v.slice(0, 1).toUpperCase() + ':/' + rest;
  }
  if (!v.startsWith('/')) return null;
  return normalizeHomeRel(v.slice(1));
}

/**
 * **存储形态**的绝对路径 → 规范值。与 `normalizeAbsolutePath` 的区别只有一处基准：
 *
 * 校验输入时用绝对形态（`/home/x`、`D:/x`），而存进 `relPath` / 包内 ref 的形态是去掉前导
 * `/` 的 POSIX（`home/x`）或盘符形态 —— 因为 ref 前缀本身就是 `//`，留着前导 `/` 会拼成
 * `///home/x`。两个函数各管一侧，混用会让同一条路径校验不过或算出两个身份。
 */
export function normalizeStoredAbsolute(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().replace(/\\/g, '/');
  if (v === '' || v.includes('\u0000') || v.endsWith('/')) return null;
  if (/^[A-Za-z]:\//.test(v)) {
    const rest = normalizeHomeRel(v.slice(3));
    return rest === null ? null : v.slice(0, 1).toUpperCase() + ':/' + rest;
  }
  if (v.startsWith('/')) return null;
  return normalizeHomeRel(v);
}

/**
 * 存储形态的绝对路径 → 当前平台可传给 `node:fs` / `path.resolve` 的绝对路径。
 *
 * Windows 盘符形态（`D:/GameData/media`）直接返回；POSIX 存储形态（`mnt/data/media`，不含前导 `/`）
 * 补回前导 `/`（`/mnt/data/media`）；非法形态返回 null。
 */
export function storedAbsoluteToOsPath(stored: string): string | null {
  const norm = normalizeStoredAbsolute(stored);
  if (norm === null) return null;
  return /^[A-Za-z]:\//.test(norm) ? norm : '/' + norm;
}

/** `resolve` 读插件配置文件的字节上限（v2 §4.10：超过就不读，回落到 `path`） */
export const MAX_RESOLVE_CONFIG_BYTES = 64 * 1024;

/**
 * 主目录之外绝对路径的禁区（v2 §5.6）。
 *
 * 只按**规范化形态**比段，不做 realpath：解析符号链接要读盘，而声明解析必须保持纯函数。
 * 符号链接绕过由运行时兜底 —— 显示的是解析后的实际路径，且首次授权要用户确认。
 *
 * 盘符形态跳过首段（`D:`），所以 `D:/Windows` 与 `D:/Program Files` 都能命中；盘根（`D:/`）
 * 在 `normalizeAbsolutePath` 阶段已经因为「没有剩余段」被拒，不靠这张表。
 */
const FORBIDDEN_ABSOLUTE_SEGMENTS: readonly string[] = [
  // Windows
  'windows', 'program files', 'program files (x86)', 'programdata', '$recycle.bin',
  'system volume information', 'users', 'system32',
  // POSIX
  'etc', 'usr', 'var', 'bin', 'sbin', 'boot', 'dev', 'proc', 'sys', 'root', 'home',
  'lib', 'lib32', 'lib64', 'libx32', 'libexec',
];

/**
 * 绝对路径是否落在禁区（或与主目录重叠）。
 *
 * `homeAbs` 给定时额外要求「不得等于主目录、不得是主目录的祖先」：绝对路径区域本就只表达
 * 主目录之外，若解析结果又落回主目录里，说明声明与机器状态矛盾，按禁区处理并报码。
 */
export function isForbiddenAbsolutePath(
  abs: string,
  homeAbs?: string,
  platform: string = process.platform,
): boolean {
  const norm = normalizeAbsolutePath(abs);
  if (norm === null) return true;
  const segs = norm.split('/');
  const rest = /^[A-Za-z]:$/.test(segs[0] ?? '') ? segs.slice(1) : segs;
  const first = (rest[0] ?? '').toLowerCase();
  if (first === '') return true;
  if (FORBIDDEN_ABSOLUTE_SEGMENTS.includes(first)) return true;
  if (homeAbs !== undefined) {
    const home = normalizeAbsolutePath(homeAbs);
    if (home !== null) {
      const caseInsensitive = platform === 'win32' || /^[A-Za-z]:\//.test(norm) || /^[A-Za-z]:\//.test(home);
      const cmp = (v: string) => (caseInsensitive ? v.toLowerCase() : v);
      if (cmp(norm) === cmp(home) || isRelWithin(cmp(home), cmp(norm))) return true;
    }
  }
  return false;
}

/**
 * `resolve` 的结果落位（v2 §4.10 / §4.12 / §5.6 的实现口径）。
 *
 * 只做纯计算：**不读文件**，配置文件里的值由适配器读好后传进来。`fallback` 表示「值不成立，
 * 位置按声明的 `path` 走」（正常回落）；`not-allowed` / `forbidden` **不是**回落：它们是「这个位置
 * 不被授权」，适配器侧本轮必须**零收集**并保留告警（`F1-01`，见 `applyPosition`）：
 *  - `fallback`：值空/缺失/不是合法路径 —— 声明里的 `path` 本来就是默认，属正常回落；
 *  - `not-allowed`：解析到主目录之外，但该区域没写 `allowOutsideHome: true`；
 *  - `forbidden`：越界且命中了系统目录/主目录重叠的禁区（v2 §5.6）。
 *
 * 为什么两者必须分开：旧实现把 `not-allowed` 也当回落，于是用户看到一条「未授权」却照样把默认
 * 位置的数据带进包 —— 到目标机上它会落到默认位置，恢复结果比「没恢复」更难解释。
 *
 * 主目录内的绝对路径会转成 home 相对（仍走 `osHome` 根）：同一台机器上同一个目录不该因为
 * 作者写的是绝对路径而多出一个身份，否则 unit id 会随机器变化。
 */
export interface ResolvedAreaPosition {
  readonly root: PluginDataRoot;
  readonly relPath: string;
  readonly disposition: 'resolved' | 'fallback' | 'not-allowed' | 'forbidden';
}

/** v2 归类选项：给出 `$DSH_HOME` 绝对路径并把落在其内的结果归到 `dshHome`。 */
export interface ResolveAreaPositionOptions {
  readonly dshHomeAbs?: string;
  readonly classifyDshHome?: boolean;
}

export function resolveAreaPosition(
  area: PluginDataArea,
  value: string | null,
  homeAbs: string,
  platform: string = process.platform,
  options?: ResolveAreaPositionOptions,
): ResolvedAreaPosition {
  const fallback: ResolvedAreaPosition = { root: area.root, relPath: area.relPath, disposition: 'fallback' };
  if (value === null) return fallback;
  const raw = value.trim().replace(/\\/g, '/');
  if (raw === '') return fallback;

  const classify = options?.classifyDshHome === true;
  const homeNorm = normalizeAbsolutePath(homeAbs);
  const dshHomeNorm = classify && typeof options?.dshHomeAbs === 'string' && options.dshHomeAbs !== ''
    ? normalizeAbsolutePath(options.dshHomeAbs)
    : null;
  const caseInsensitiveOf = (v: string): boolean =>
    platform === 'win32' || /^[A-Za-z]:\//.test(v);

  /** v2 归类：先更具体的 `$DSH_HOME`，再 OS 主目录；落在根自身上视为不合法位置（fallback） */
  const classifyAbsolute = (absNorm: string): ResolvedAreaPosition | null | 'root-self' => {
    const cmp = (v: string) => (caseInsensitiveOf(absNorm) ? v.toLowerCase() : v);
    const a = cmp(absNorm);
    if (dshHomeNorm !== null) {
      const d = cmp(dshHomeNorm);
      if (a === d) return 'root-self';
      if (isRelWithin(a, d)) {
        const rel = normalizeHomeRel(absNorm.slice(dshHomeNorm.length + 1));
        if (rel !== null) return { root: 'dshHome', relPath: rel, disposition: 'resolved' };
        return null;
      }
    }
    if (homeNorm !== null) {
      const h = cmp(homeNorm);
      if (a === h) return 'root-self';
      if (isRelWithin(a, h)) {
        const rel = normalizeHomeRel(absNorm.slice(homeNorm.length + 1));
        if (rel !== null) return { root: 'osHome', relPath: rel, disposition: 'resolved' };
        return null;
      }
    }
    return null;
  };

  if (classify) {
    // 1) `~/...` 与相对形态先展开成绝对候选；相对值按声明 root 的基准解析
    if (raw.startsWith('~')) {
      if (!raw.startsWith('~/')) return fallback;
      const rel = normalizeHomeRel(raw.slice(2));
      if (rel === null || homeNorm === null) return fallback;
      const cls = classifyAbsolute(homeNorm + '/' + rel);
      if (cls === 'root-self' || cls === null) return fallback;
      return cls;
    }
    const asInput = normalizeAbsolutePath(raw);
    if (asInput === null) {
      const rel = normalizeHomeRel(raw);
      if (rel === null) return fallback;
      const base = area.root === 'dshHome' ? dshHomeNorm : homeNorm;
      if (base === null) return fallback;
      const cls = classifyAbsolute(base + '/' + rel);
      if (cls === 'root-self' || cls === null) return fallback;
      return cls;
    }
    const cls = classifyAbsolute(asInput);
    if (cls === 'root-self') return fallback;
    if (cls !== null) return cls;
    if (area.allowOutsideHome !== true) return { ...fallback, disposition: 'not-allowed' };
    if (isForbiddenAbsolutePath(raw, homeAbs, platform)) return { ...fallback, disposition: 'forbidden' };
    return { root: 'absolute', relPath: asInput, disposition: 'resolved' };
  }

  if (raw.startsWith('~/')) {
    const rel = normalizeHomeRel(raw.slice(2));
    return rel === null ? fallback : { root: 'osHome', relPath: rel, disposition: 'resolved' };
  }
  if (raw.startsWith('~')) return fallback;

  const asInput = normalizeAbsolutePath(raw);
  if (asInput === null) {
    // 相对形态：按主目录解析（与 `path` 同一基准），根仍是 osHome
    const rel = normalizeHomeRel(raw);
    return rel === null ? fallback : { root: 'osHome', relPath: rel, disposition: 'resolved' };
  }
  /**
   * 先判「是否落在主目录内」：落在里面就不是越界，不需要 `allowOutsideHome`，也不该产生
   * 第二种身份。顺序不能颠倒 —— 先判开关会把合法的「主目录内绝对路径」误判成越界。
   * P1-03：仅在 Windows 平台或盘符路径下执行大小写折叠；POSIX 大小写敏感系统必须严格区分，
   * 避免 `/home/Alice/data` 被误判落在 `/home/alice` 内。
   */
  if (homeNorm !== null) {
    const caseInsensitive = platform === 'win32' || /^[A-Za-z]:\//.test(asInput) || /^[A-Za-z]:\//.test(homeNorm);
    const cmp = (v: string) => (caseInsensitive ? v.toLowerCase() : v);
    if (cmp(asInput) === cmp(homeNorm)) return fallback;
    if (isRelWithin(cmp(asInput), cmp(homeNorm))) {
      const rel = normalizeHomeRel(asInput.slice(homeNorm.length + 1));
      if (rel !== null) return { root: 'osHome', relPath: rel, disposition: 'resolved' };
    }
  }
  if (area.allowOutsideHome !== true) return { ...fallback, disposition: 'not-allowed' };
  if (isForbiddenAbsolutePath(raw, homeAbs, platform)) return { ...fallback, disposition: 'forbidden' };
  return { root: 'absolute', relPath: asInput, disposition: 'resolved' };
}

/** rel 是否等于 base 或落在 base 之下（完整路径段边界，不看字符串前缀） */
export function isRelWithin(rel: string, base: string): boolean {
  return rel === base || rel.startsWith(base + '/');
}

/**
 * 单元 id 里的 root 前缀：dshHome 用 `@$`，osHome 不加前缀。
 *
 * 例：`areaKey('osHome','bot') === 'bot'`，`areaKey('dshHome','bot') === '@$bot'`。
 * rel 必须已经是 normalizeHomeRel 的结果（逐字相等）：编码函数不做「顺手修一下」，
 * 否则同一个物理目录会算出两个身份。非法输入返回 null。
 */
export function areaKey(root: PluginDataRoot, rel: string): string | null {
  if (root === 'absolute') {
    const abs = normalizeStoredAbsolute(rel);
    return abs === null || abs !== rel ? null : '//' + abs;
  }
  const norm = normalizeHomeRel(rel);
  if (norm === null || norm !== rel) return null;
  return root === 'dshHome' ? '@$' + norm : norm;
}

/**
 * 区域的数据身份（`V3-A-01`）—— 与物理路径解耦的那一半。
 *
 * 四个概念从这一版起分开，别再互相代用：
 *  - **物理路径** `PhysicalLocation`：`root + relPath`，`resolve`/`env` 每轮都可能改；
 *  - **数据身份** `DataIdentity`：`id:<pkg>/<areaId>`，跨路径变化保持同一串；
 *  - **选择键** `selectionKey`：`<section>:<identity|回退路径键>`，用户在界面上勾的那个；
 *  - **区域 id** `areaId`：作者手写的那个（`declaredId`），派生的不算作者意图。
 *
 * 为什么派生身份要锚在**声明路径**上：`resolve` 让路径搬家时 `relPath` 会变，若身份从它派生，
 * 路径一变勾选就丢（契约 §2.4 承诺的恰恰相反）。
 */
export interface DataIdentity {
  /** 身份串：`id:<pkg>/<areaId>`（pkg 对内置来源是来源 id） */
  readonly key: string;
  /** 命名空间：声明来源是 npm 包名，内置来源是来源 id */
  readonly packageName: string;
  readonly areaId: string;
  /** 是不是由路径派生（作者没写 `id`）；阶段一自动补，阶段二要求作者显式写 */
  readonly derived: boolean;
}

/** 身份的命名空间：声明来源 → 包名（`pluginData` 是所有插件共享的 section，必须靠它区分） */
export function packageNamespaceOf(source: PluginDataSource): string {
  if (source.id.startsWith('declared:')) return source.packages[0] ?? source.id;
  return source.id;
}

/** 派生 `areaId`：取声明路径的末段并按 `areaId` 字符集归一（`.mnemon/data` → `data`） */
export function derivedAreaId(relPath: string): string {
  const last = relPath.split('/').filter((s) => s !== '').pop() ?? relPath;
  const cleaned = last
    .replace(/^\.+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[-._]+/, '')
    .replace(/[-._]+$/, '');
  return cleaned === '' ? 'root' : cleaned.slice(0, 40);
}

/** 单区域的基础身份（同一包内撞名由 `buildIdentityTable` 消歧，见该函数） */

export function encodeRootRef(root: PluginDataRoot, rel: string): string | null {
  if (root === 'absolute') {
    const abs = normalizeStoredAbsolute(rel);
    return abs === null || abs !== rel ? null : '//' + abs;
  }
  const norm = normalizeHomeRel(rel);
  if (norm === null || norm !== rel) return null;
  return root === 'dshHome' ? '@$/' + norm : norm;
}

/**
 * 包内 ref 的解码：`@$/rel` → dshHome，其余合法 home 相对路径 → osHome。
 *
 * 明确拒绝（返回 null，不剥前缀猜根）：
 *  - 非字符串 / 空串 / 含反斜杠（编码形态只有 POSIX）；
 *  - 以 `@$` 开头但不是 `@$/rel` 的任何形状（裸 `@$`、`@$foo`、`@$$x`）——
 *    `@$` 是 dshHome 的保留前缀，绝不回退成 osHome 路径，避免与 dshHome 身份碰撞；
 *  - `@$/` 后为空、`..`、`.`、空段、绝对路径等 normalizeHomeRel 拒绝的形状。
 */
export function splitRootRef(ref: unknown): { root: PluginDataRoot; rel: string } | null {
  if (typeof ref !== 'string' || ref === '' || ref.includes('\\')) return null;
  /**
   * `//` 是绝对路径的保留前缀（v2 §5.5：`//D:/GameData/media`、`//home/other/media`）。
   *
   * 纯增量：此前任何以 `/` 开头的 ref 都被 `normalizeHomeRel` 拒掉，所以 `//` 不会撞上
   * 今天合法的 osHome 路径；而 `@abs/` 这类「看起来也能用」的前缀会撞 `@abs/x`（今天是合法
   * 的 home 相对路径）。UNC（`//server/share`）与这个前缀同形，因此无法表达 —— 按不支持处理。
   */
  if (ref.startsWith('//')) {
    const raw = ref.slice(2);
    if (raw === '') return null;
    const abs = normalizeStoredAbsolute(raw);
    if (abs === null || abs !== raw) return null;
    return { root: 'absolute', rel: abs };
  }
  if (ref.startsWith('@$/')) {
    const rel = ref.slice(3);
    const norm = normalizeHomeRel(rel);
    if (norm === null || norm !== rel) return null;
    return { root: 'dshHome', rel };
  }
  // `@$` 是 dshHome 的保留前缀：只接受 `@$/rel`，其余一律拒绝，绝不回退成 osHome 路径
  if (ref.startsWith('@$')) return null;
  const norm = normalizeHomeRel(ref);
  if (norm === null || norm !== ref) return null;
  return { root: 'osHome', rel: ref };
}

/** 目录比较前的折叠：去首尾空白、反斜杠折 POSIX、去尾斜杠（根 `/` 保留） */
function foldDir(value: string): string {
  const folded = value.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  return folded === '' ? '/' : folded;
}

/** 是否 Windows 形态的绝对目录（盘符或 UNC）；只有这种形态才按大小写不敏感比较 */
function looksLikeWindowsAbs(value: string): boolean {
  return /^[A-Za-z]:\//.test(value) || value.startsWith('//');
}

/**
 * `env` 环境变量路径的规范化与等价比较（P1-1）。
 *
 * 规则：
 *  1. 去首尾空白；空串返回 `empty`（视为未设置）；
 *  2. 拒绝含 NUL、UNC（`\\server\share` / `//server/share`）、盘符相对（`D:folder`）、
 *     `..` / `.` 段、空段（`a//b`）、裸 `~` 或中间 `~` 段 ⇒ 返回 `invalid`（绝不允许路径逃逸）；
 *  3. 反斜杠统一折为 `/`，去掉尾斜杠；
 *  4. `~/` 按 `baseDir` 展开；相对路径按 `baseDir`（`osHome` 或 `$DSH_HOME`）展开；
 *  5. 绝对路径盘符统一大写，按目标平台大小写语义比较是否等价于默认路径（Windows 折小写，POSIX 严格区分大小写）。
 */
export type NormalizedEnvPath =
  | { readonly kind: 'empty' }
  | { readonly kind: 'invalid'; readonly reason: string }
  | { readonly kind: 'ok'; readonly expanded: string; readonly sameAsDefault: boolean };

export function normalizeEnvPath(
  rawValue: string | undefined,
  baseDir: string,
  defaultRelPath: string,
  platform: string = process.platform,
): NormalizedEnvPath {
  if (rawValue === undefined) return { kind: 'empty' };
  const trimmed = rawValue.trim();
  if (trimmed === '') return { kind: 'empty' };
  if (trimmed.includes('\u0000')) return { kind: 'invalid', reason: 'nul-byte' };

  const slashed = trimmed.replace(/\\/g, '/');
  // 拒绝 UNC（//server/share）与 Windows 盘符相对路径（D:folder）
  if (slashed.startsWith('//')) return { kind: 'invalid', reason: 'unc-path' };
  if (/^[A-Za-z]:(?!\/|$)/.test(slashed)) return { kind: 'invalid', reason: 'drive-relative' };
  // 拒绝空段（重复分隔符 a//b）
  if (slashed.includes('//')) return { kind: 'invalid', reason: 'duplicate-separator' };

  const withoutTrailing = slashed.length > 1 && !/^[A-Za-z]:\/$/.test(slashed)
    ? slashed.replace(/\/+$/, '')
    : slashed;

  const baseNorm = baseDir.trim().replace(/\\/g, '/').replace(/\/+$/, '');

  let expanded: string;
  if (withoutTrailing === '~') {
    return { kind: 'invalid', reason: 'bare-tilde' };
  } else if (withoutTrailing.startsWith('~/')) {
    const rest = normalizeHomeRel(withoutTrailing.slice(2));
    if (rest === null) return { kind: 'invalid', reason: 'invalid-segments' };
    expanded = baseNorm === '' ? rest : baseNorm + '/' + rest;
  } else if (withoutTrailing.startsWith('~')) {
    return { kind: 'invalid', reason: 'invalid-tilde' };
  } else if (/^[A-Za-z]:\//.test(withoutTrailing)) {
    const restRaw = withoutTrailing.slice(3);
    if (restRaw === '') return { kind: 'invalid', reason: 'drive-root' };
    const rest = normalizeHomeRel(restRaw);
    if (rest === null) return { kind: 'invalid', reason: 'invalid-segments' };
    expanded = withoutTrailing.slice(0, 1).toUpperCase() + ':/' + rest;
  } else if (withoutTrailing.startsWith('/')) {
    const restRaw = withoutTrailing.slice(1);
    if (restRaw === '') return { kind: 'invalid', reason: 'fs-root' };
    const rest = normalizeHomeRel(restRaw);
    if (rest === null) return { kind: 'invalid', reason: 'invalid-segments' };
    expanded = '/' + rest;
  } else {
    const rel = normalizeHomeRel(withoutTrailing);
    if (rel === null) return { kind: 'invalid', reason: 'invalid-segments' };
    expanded = baseNorm === '' ? rel : baseNorm + '/' + rel;
  }

  const normalizedBase = /^[A-Za-z]:\//.test(baseNorm)
    ? baseNorm.slice(0, 1).toUpperCase() + baseNorm.slice(1)
    : baseNorm;
  const defaultAbs = normalizedBase === '' ? defaultRelPath : normalizedBase + '/' + defaultRelPath;
  const caseInsensitive = platform === 'win32' || looksLikeWindowsAbs(normalizedBase) || looksLikeWindowsAbs(expanded);
  const sameAsDefault = caseInsensitive
    ? expanded.toLowerCase() === defaultAbs.toLowerCase()
    : expanded === defaultAbs;

  return { kind: 'ok', expanded, sameAsDefault };
}

/**
 * 非父子区域路径重叠检测（P0-3，跨全部分区 config/assets/cache）。
 *
 * 规则：
 *  - 同一自述声明来源内有合法 `parent` 链的父子区域（以及内置/预留来源内同源嵌套）不属于冲突；
 *  - 其余任意两区域（无论是否同分区）若规范化路径相同、或一方严格嵌套在另一方内，均判冲突；
 *  - 冲突双方**全部**安全跳过并产出诊断，绝不自行挑选一方覆盖另一方。
 */

export function dshHomePrefixInOsHome(osHomeDir: string | undefined, dshHomeDir: string): string | null {
  if (typeof osHomeDir !== 'string' || typeof dshHomeDir !== 'string') return null;
  const home = foldDir(osHomeDir);
  const dsh = foldDir(dshHomeDir);
  if (home === '/' || dsh === '/') return null;
  const caseFold = looksLikeWindowsAbs(home) || looksLikeWindowsAbs(dsh);
  const cmpHome = caseFold ? home.toLowerCase() : home;
  const cmpDsh = caseFold ? dsh.toLowerCase() : dsh;
  if (cmpDsh === cmpHome) return '';
  if (!cmpDsh.startsWith(cmpHome + '/')) return null;
  const rel = dsh.slice(home.length + 1);
  return rel === '' ? null : rel;
}

/**
 * 把「OS home 相对路径」换算成「dshHome 相对路径」：`('.dsh', '.dsh/bot')` → `'bot'`。
 *
 * 前缀必须按完整路径段匹配：`.dshx/bot` 不命中 `.dsh` → null。
 * rel 等于前缀 → 空串（dshHome 根本身）。prefix 为 null（未知）→ null；prefix 为空串
 * （两个根重合）→ rel 原样返回。Windows 下按大小写不敏感比较（NTFS）。
 * rel 必须已经归一化：本函数只做换算，不替调用方修路径。
 */
export function dshHomeRelOfOsHomeRel(prefix: string | null, rel: string): string | null {
  if (prefix === null) return null;
  const normRel = normalizeHomeRel(rel);
  if (normRel === null || normRel !== rel) return null;
  const foldedPrefix = prefix.replace(/\\/g, '/').replace(/\/+$/, '');
  if (foldedPrefix === '') return normRel;
  const normPrefix = normalizeHomeRel(foldedPrefix);
  if (normPrefix === null || normPrefix !== foldedPrefix) return null;
  const caseFold = process.platform === 'win32';
  const cmpPrefix = caseFold ? normPrefix.toLowerCase() : normPrefix;
  const cmpRel = caseFold ? normRel.toLowerCase() : normRel;
  if (cmpRel === cmpPrefix) return '';
  if (!cmpRel.startsWith(cmpPrefix + '/')) return null;
  return normRel.slice(normPrefix.length + 1);
}

/** 一个 cache 洞：某个 root 下的 home 相对路径（文件或目录），其本身与整棵子树都不收录 */
export interface PluginDataCacheHole {
  readonly root: PluginDataRoot;
  readonly rel: string;
}

/**
 * 收集所有 cache 区域的洞（只报告、不收录）。
 *
 * 内置来源里的 cache 区域与自述声明里的 cache 区域都算：只要区域角色是 cache，它的
 * relPath 与整棵子树就必须在收集侧被挖掉（否则「配置区域在前、cache 文件在后」的遍历顺序
 * 会把缓存悄悄带进包）。按 root + rel 去重，保持来源顺序。
 */
export function cacheHolesOf(sources: readonly PluginDataSource[]): PluginDataCacheHole[] {
  const holes: PluginDataCacheHole[] = [];
  const seen = new Set<string>();
  for (const source of sources) {
    for (const area of source.areas) {
      if (area.role !== 'cache' || areaBackup(area) !== 'skip') continue;
      const rel = area.root === 'absolute'
        ? normalizeStoredAbsolute(area.relPath)
        : normalizeHomeRel(area.relPath);
      if (rel === null) continue;
      const key = area.root + '\u0000' + rel;
      if (seen.has(key)) continue;
      seen.add(key);
      holes.push({ root: area.root, rel });
    }
  }
  return holes;
}

/**
 * rel 是否落在某个 cache 洞里（root 必须相等，按完整路径段判定）。
 *
 * `bot/chat-index.sqlite` 命中洞 `bot/chat-index.sqlite`；`bot/chat-index.sqlite.bak`
 * 与 `botx/chat-index.sqlite` 都不命中。rel 先归一化，非法路径一律不命中。
 */
export function isUnderCacheHole(
  root: PluginDataRoot,
  rel: string,
  holes: readonly PluginDataCacheHole[],
): boolean {
  const norm = root === 'absolute' ? normalizeStoredAbsolute(rel) : normalizeHomeRel(rel);
  if (norm === null) return false;
  for (const hole of holes) {
    if (hole.root !== root) continue;
    if (isRelWithin(norm, hole.rel)) return true;
  }
  return false;
}

/**
 * 目录区域的排除判定（issue：**excludeRel 是区域相对路径，rel 是 home 相对路径**）。
 *
 * 必须先把 rel 折成区域相对再比：`excludeRel: ['uploads']` 配 `.mnemon` 区域时，
 * 真正的判别对象是 `uploads/a.mp4`（区域相对），不是 `.mnemon/uploads/a.mp4`（home 相对）——
 * 直接拿 home 相对路径去 startsWith，排除项永远不命中，缓存与大资产会悄悄跟着配置分区一起进包。
 */
export function isExcludedRel(area: PluginDataArea, rel: string): boolean {
  if (isExcludedByDeclaration(area, rel)) return true;
  // v1 固定语义：父子扣除恒生效，绝不可关闭
  return isDeductedRel(area, rel);
}
/** 作者手写的 `excludeRel` 是否命中（不含父子扣除 —— 报告要把两者分开数） */
export function isExcludedByDeclaration(area: PluginDataArea, rel: string): boolean {
  const inner = innerRelOf(area, rel);
  if (inner === null || inner === '') return false;
  return matchesAnyRel(area.excludeRel ?? [], inner);
}

/** 父子扣除（`V3-D-01` 派生的 `deductedRel`）是否命中 —— 「这块已经归子区域了」 */
export function isDeductedRel(area: PluginDataArea, rel: string): boolean {
  const inner = innerRelOf(area, rel);
  if (inner === null || inner === '') return false;
  return matchesAnyRel(area.deductedRel ?? [], inner);
}

/** 作者手写的 `includeRel` 白名单是否命中（空清单 = 全部允许） */
export function isIncludedByDeclaration(area: PluginDataArea, rel: string): boolean {
  const includes = area.includeRel ?? [];
  if (includes.length === 0) return true;
  const inner = innerRelOf(area, rel);
  if (inner === null || inner === '') return false;
  return matchesAnyRel(includes, inner);
}

/** rel 剥成区域相对（不在区域内 = null；区域自身 = 空串） */
function innerRelOf(area: PluginDataArea, rel: string): string | null {
  if (rel === area.relPath) return '';
  return rel.startsWith(area.relPath + '/') ? rel.slice(area.relPath.length + 1) : null;
}

/**
 * 区域相对路径模式匹配（`include` 与 `exclude` 共用同一套规则）：
 *  1. 不含通配符的普通名称：按区域根下的相对路径精确匹配（目录命中自身及子树，不命中 `nested/diag`）；
 *  2. 不含 `/` 且包含通配符（如 `*.log`）：按文件名在任意层级匹配；
 *  3. 包含 `/` 的模式（如 `diag/**`、`diag/*`）：按区域根下的相对路径匹配；
 *  4. `*` 不跨越 `/`，`**` 跨越任意层级（含 0 层，作为完整路径段时命中目录自身及其子树）。
 */
export function matchesAreaPatterns(patterns: readonly string[], inner: string): boolean {
  const normInner = inner.replace(/\\/g, '/');
  for (const rawEx of patterns) {
    const ex = rawEx.replace(/\\/g, '/');
    if (ex.includes('*')) {
      if (globSegmentMatch(ex, normInner)) return true;
      if (!ex.includes('/') && globSegmentMatch(ex, normInner.slice(normInner.lastIndexOf('/') + 1))) return true;
      continue;
    }
    if (normInner === ex || normInner.startsWith(ex + '/')) return true;
  }
  return false;
}

/** 区域相对路径是否命中任一条排除模式（手写排除与父子扣除共用同一套匹配口径） */
function matchesAnyRel(patterns: readonly string[], inner: string): boolean {
  return matchesAreaPatterns(patterns, inner);
}

/**
 * 通配匹配：`*` 只吃**一个路径段内**的字符，`**` 吃**任意多段**（含零段）。
 *
 * 为什么不把 pattern 拼成一条正则：`a/** /b`（去掉空格）要同时命中 `a/b`、`a/x/b`、`a/x/y/b`，
 * 而正则里没有「零或多段」的原语 —— `.*` 会把 `/` 一起吃掉变成跨层误配，`[^/]*` 又一层都跨不了，
 * 拼出来的正则要么多收要么少收（后者意味着 `exclude: ["diag/**"]` 只排掉一层）。
 * 段级动态规划没有这个问题，且 `a**b` 这类写法自然退化成「同一段里两个 `*`」。
 */
function globSegmentMatch(pattern: string, value: string): boolean {
  const pSegs = pattern.split('/');
  const vSegs = value.split('/');
  // dp[j] = 「pattern 已用掉的段」能否匹配 value 的前 j 段
  let dp: boolean[] = new Array<boolean>(vSegs.length + 1).fill(false);
  dp[0] = true;
  for (const seg of pSegs) {
    const next: boolean[] = new Array<boolean>(vSegs.length + 1).fill(false);
    if (seg === '**') {
      // `**` 匹配 0..n 段：只要前面某一处已经可达，从这里往后的每个 j 都可达
      let reachable = false;
      for (let j = 0; j <= vSegs.length; j += 1) {
        reachable = reachable || dp[j] === true;
        next[j] = reachable;
      }
    } else {
      const re = new RegExp('^' + seg.split('').map((ch) => (ch === '*'
        ? '[^/]*'
        : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
      for (let j = 1; j <= vSegs.length; j += 1) {
        next[j] = dp[j - 1] === true && re.test(vSegs[j - 1] as string);
      }
    }
    dp = next;
  }
  return dp[vSegs.length] === true;
}

/** rel 是否属于该区域（文件区域 = 精确相等；目录区域 = 精确相等或前缀） */
export function relInArea(area: PluginDataArea, rel: string): boolean {
  if (rel === area.relPath) return true;
  return rel.startsWith(area.relPath + '/');
}

/**
 * 路径 → 区域（最长前缀优先，root 必须相等）。
 *
 * 为什么必须最长优先：.mnemon 与 .mnemon/data 同时是区域，
 * 短前缀先匹配会把上传的壁纸算进「配置」分区（用户取消勾选大资产也照样带走几百 MB）。
 *
 * 为什么必须带 root：`~/.dsh/bot` 与 `$DSH_HOME/bot` 的 relPath 都叫 `bot`，只按字符串匹配会
 * 把两个物理目录当成同一个区域（双 root 同名）。三参签名是正式契约；两参重载等价于
 * `root='osHome'`，仅为旧调用点保留。
 */
export function areaOfPath(
  entries: readonly { source: PluginDataSource; area: PluginDataArea }[],
  root: PluginDataRoot,
  rel: string,
): { source: PluginDataSource; area: PluginDataArea } | null;
export function areaOfPath(
  entries: readonly { source: PluginDataSource; area: PluginDataArea }[],
  rel: string,
): { source: PluginDataSource; area: PluginDataArea } | null;
export function areaOfPath(
  entries: readonly { source: PluginDataSource; area: PluginDataArea }[],
  rootOrRel: PluginDataRoot | string,
  maybeRel?: string,
): { source: PluginDataSource; area: PluginDataArea } | null {
  let root: PluginDataRoot;
  let rel: string;
  if (maybeRel === undefined) {
    root = 'osHome';
    rel = rootOrRel as string;
  } else {
    root = rootOrRel as PluginDataRoot;
    rel = maybeRel;
  }
  const norm = root === 'absolute' ? normalizeStoredAbsolute(rel) : normalizeHomeRel(rel);
  if (norm === null) return null;
  let best: { source: PluginDataSource; area: PluginDataArea } | null = null;
  for (const entry of entries) {
    if (entry.area.root !== root) continue;
    if (!relInArea(entry.area, norm)) continue;
    if (isExcludedRel(entry.area, norm)) continue;
    if (best === null || entry.area.relPath.length > best.area.relPath.length) best = entry;
  }
  return best;
}

/** 被内置区域挡掉的声明区域（报告与诊断用：含所属 root 与命中的内置来源） */

export function ownerOfRef(
  root: PluginDataRoot,
  rel: string,
  entries: readonly PluginDataEntryRef[],
): PluginDataEntryRef | null {
  const norm = root === 'absolute' ? normalizeStoredAbsolute(rel) : normalizeHomeRel(rel);
  if (norm === null) return null;
  let bestLength = -1;
  const winners: PluginDataEntryRef[] = [];
  for (const entry of entries) {
    if (entry.area.root !== root) continue;
    if (!relInArea(entry.area, norm)) continue;
    if (isExcludedByDeclaration(entry.area, norm)) continue;
    if (isDeductedRel(entry.area, norm)) continue;
    const length = entry.area.relPath.length;
    if (length > bestLength) {
      bestLength = length;
      winners.length = 0;
      winners.push(entry);
    } else if (length === bestLength) {
      winners.push(entry);
    }
  }
  if (winners.length === 0) return null;
  if (winners.length === 1) return winners[0] as PluginDataEntryRef;
  const ownerIds = [...new Set(winners.map((w) => w.source.id))];
  if (ownerIds.length > 1) {
    throw new Error(
      'duplicate-owner: ' + root + ':' + norm + ' is claimed by ' + ownerIds.join(', '),
    );
  }
  // 同一来源重复声明同一路径：按声明顺序后到者优先
  return winners[winners.length - 1] as PluginDataEntryRef;
}


/**
 * home 相对路径归一化 + 安全判定。
 *
 * 只接受 POSIX 相对路径：拒绝绝对路径（含 Windows 盘符写法 C:/x）、..、反斜杠、空段、
 * 以 / 结尾、含 NUL 的值。
 *
 * `~` 段同样拒绝（含 `~`、`~/x`、`a/~/b`）：本函数产出「相对 home 的路径」，而写 `~/.x` 的
 * 声明意图是家目录，拼出来的却是 `<home>/~/.x` —— 静默收错位置比直接判非法更糟。只有整段
 * 恰好是 `~` 才拒，`~backup` 这类合法目录名照常通过。
 *
 * 返回 null = 调用方必须报错/跳过，绝不「尽力而为」地拼一个路径出来。
 */
