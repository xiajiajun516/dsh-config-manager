import {
  isSupportedDataDirsVersion,
  type PluginDataArea,
  type PluginDataAreaLabel,
  type PluginDataBackup,
  type PluginDataConsistency,
  type PluginDataResolve,
  type PluginDataRole,
  type PluginDataRoot,
  type PluginDataSource,
} from './types.ts';
import {
  isForbiddenAbsolutePath,
  matchesAreaPatterns,
  normalizeAbsolutePath,
  normalizeDeclaredRel,
  normalizeResolveFrom,
} from './paths.ts';
import {
  isForbiddenDshHomeRel,
  MAX_DECLARED_AREAS_PER_PACKAGE,
  MAX_DECLARED_NESTING_DEPTH,
  type PluginDataDroppedArea,
} from './convergence.ts';
export const KNOWN_DECLARED_AREA_KEYS: ReadonlySet<string> = new Set([
  'path', 'role', 'backup', 'id', 'children', 'include', 'exclude', 'env', 'required', 'label',
  'resolve', 'allowOutsideHome', 'root', 'consistency',
]);

const FROM_SETTING_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
const FORBIDDEN_SETTING_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

/** 校验 `resolve.key`（1..64 字符单层键名，不含 `.` 或控制字符）。 */
export function isValidResolveKey(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value.trim().length <= 64 &&
    !value.includes('.') &&
    !/[\u0000-\u001f]/.test(value)
  );
}

/** 校验 `resolve.fromSetting` 键名（1..64 字符，`[A-Za-z0-9_-]` 分段，禁止原型链键）。 */
export function isValidFromSettingKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 64) return false;
  if (!FROM_SETTING_RE.test(value)) return false;
  return !value.split('.').some((seg) => FORBIDDEN_SETTING_SEGMENTS.has(seg));
}

/**
 * 声明里「写了但不会生效」的**单项 / 字段**（`include` / `exclude` 里的非法路径、`env` 里的非字符串、
 * `role` / `backup` / `required` / `label` / `resolve` / `allowOutsideHome` 非法值、或未知键）。
 *
 * 为什么不能进 `dropped`：区域本身仍然有效，只是少了或降级了某条规则。把它们混进 dropped 会让调用方
 * 报成「这条区域被丢弃」，反而误导作者去删区域。但也不能静默兜底/忽略 —— 写错必须有可见线索。
 */
export interface PluginDataDeclaredWarning {
  /** 所在区域的 relPath（定位用，不是原值） */
  readonly path: string;
  /**
   * `include`/`exclude`/`env`：单项非法或非数组，区域保留、该项丢弃；
   * `resolve`/`allowOutsideHome`/`role`/`backup`/`required`/`label`：字段级非法，区域保留、按缺省处理；
   * `unknownKey`：声明对象里出现未知键（拼错字段名等），value 记录原键名。
   */
  readonly field:
    | 'include' | 'exclude' | 'env'
    | 'resolve' | 'allowOutsideHome'
    | 'role' | 'backup' | 'required' | 'label' | 'consistency'
    | 'unknownKey';
  /** 原值，只用于报告（`describeDeclaredPath` 的结果，或未知键名） */
  readonly value: string;
}

/** 逐区域解析结果：areas 是合法区域（与 source.areas 同一数组），source 全非法时为 null */
export interface ParsedDeclaredAreas {
  readonly source: PluginDataSource | null;
  readonly areas: readonly PluginDataArea[];
  readonly dropped: readonly PluginDataDroppedArea[];
  /** 写了但不生效的单项（见 {@link PluginDataDeclaredWarning}）；区域仍保留 */
  readonly warnings: readonly PluginDataDeclaredWarning[];
  /** 因超过单项上限而被截断未展开的告警条数（绝不静默截断） */
  readonly warningsOverflow: number;
  /** P2-11：超过 MAX_DECLARED_AREAS_PER_PACKAGE 被截断的条目数（绝不静默丢弃） */
  readonly areasTruncated: number;
}

/** 把声明里的 path 原值变成可读的报告文本（不回读、不修正；toString 抛错时退回空串） */
function describeDeclaredPath(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return String(value);
  } catch {
    return '';
  }
}

/** 声明方显示名：支持单字符串或按 DSH 语言键（`zh` / `en` 及 BCP-47 标签）映射的多语言对象。 */

/** 显示名的长度上限（界面一行放得下；超出按非法处理，不截断也不丢区域） */
const MAX_AREA_LABEL_CHARS = 40;
/** 多语言 label 允许的最大语言键数（防恶意声明塞入海量键） */
const MAX_AREA_LABEL_LOCALES = 20;
const LOCALE_KEY_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

function normalizeLabelText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (text === '' || text.length > MAX_AREA_LABEL_CHARS) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(text)) return undefined;
  return text;
}

/**
 * 归一化声明方的显示名：**只影响文案**，所以形状不合就当成「没写」—— 不丢区域、不猜修正。
 * 支持两种形态：
 *  1. 单字符串：1–40 字符非空、不含控制字符；
 *  2. 多语言对象（如 `{ "zh": "上传素材", "en": "Uploads" }`）：1–20 个合法语言键，每个值为 1–40 字符非空无控制字符字符串。
 */
export function normalizeAreaLabel(value: unknown): PluginDataAreaLabel | undefined {
  if (typeof value === 'string') return normalizeLabelText(value);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_AREA_LABEL_LOCALES) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (!LOCALE_KEY_RE.test(k)) return undefined;
    const text = normalizeLabelText(v);
    if (text === undefined) return undefined;
    out[k] = text;
  }
  return out;
}

/**
 * 按当前语言解析声明方显示名（纯函数，可在宿主与 UI 共享）。
 *
 * 回退顺序：精确匹配（大小写不敏感）→ 主语言前缀匹配（`zh-CN` ↔ `zh`）→ `en` → `zh` → 首个键值。
 */
export function resolveAreaLabel(
  label: PluginDataAreaLabel | undefined,
  locale: string = 'zh',
): string | undefined {
  if (label === undefined) return undefined;
  if (typeof label === 'string') return label;
  const entries = Object.entries(label);
  if (entries.length === 0) return undefined;
  const target = locale.trim().toLowerCase();
  const primary = target.split('-')[0] ?? target;
  const findBy = (pred: (keyLower: string) => boolean): string | undefined => {
    for (const [k, v] of entries) {
      if (pred(k.toLowerCase())) return v;
    }
    return undefined;
  };
  return (
    findBy((k) => k === target)
    ?? findBy((k) => k === primary || k.startsWith(primary + '-'))
    ?? findBy((k) => k === 'en' || k.startsWith('en-'))
    ?? findBy((k) => k === 'zh' || k.startsWith('zh-'))
    ?? entries[0]?.[1]
  );
}

/**
 * 归一化声明方的稳定身份：小写字母/数字开头，其余只允许小写字母、数字、`.`、`_`、`-`，
 * 总长 1–40。
 *
 * 形状非法返回 null（调用方据此丢弃**整条区域**：身份是勾选状态的锚，静默改名会让用户
 * 的勾选悄悄漂到另一块数据上）。
 */
export function normalizeAreaId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '' || text.length > 40) return null;
  return /^[a-z0-9][a-z0-9._-]*$/.test(text) ? text : null;
}

/** 一份声明里允许点名的单项告警上限（一条坏声明不该把报告撑到几千行） */
const MAX_DECLARED_WARNINGS = 20;

interface WarningSink {
  readonly list: PluginDataDeclaredWarning[];
  readonly maxWarnings: number;
  overflow: number;
}

function pushDeclaredWarning(
  sink: WarningSink,
  next: PluginDataDeclaredWarning,
): void {
  if (sink.list.length >= sink.maxWarnings) {
    sink.overflow += 1;
    return;
  }
  sink.list.push(next);
}

/**
 * 收集 `include` / `exclude`：合法项归一化后保留，非法项进 warnings 点名。
 *
 * 为什么逐项判而不是一次 `map(...).filter(...)`：`filter` 会让 `exclude: ["cache/"]` 这条规则
 * 整个消失，且没有任何可见痕迹 —— 作者以为排掉了缓存，包里照样有（静默失效比报错更贵）。
 */
/** 协议 §5.5 明确不支持的 glob 元字符（`?`、`[...]`、`{a,b}`、以 `!` 开头的取反）。 */
export function hasUnsupportedGlobSyntax(pattern: string): boolean {
  return pattern.startsWith('!') || /[?[\]{}]/.test(pattern);
}

function collectPatterns(
  raw: unknown,
  field: 'include' | 'exclude',
  path: string,
  warnings: WarningSink,
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    pushDeclaredWarning(warnings, { path, field, value: describeDeclaredPath(raw) });
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    const norm = normalizeDeclaredRel(item);
    if (norm === null || hasUnsupportedGlobSyntax(norm)) {
      pushDeclaredWarning(warnings, { path, field, value: describeDeclaredPath(item) });
    } else {
      out.push(norm);
    }
  }
  return out;
}

/** 收集 `env`：非字符串、空串或纯空白元素均按非法项告警并丢弃（P2-02：三端口径一致） */
function collectEnvNames(
  raw: unknown,
  path: string,
  warnings: WarningSink,
): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    pushDeclaredWarning(warnings, { path, field: 'env', value: describeDeclaredPath(raw) });
    return [];
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && item.trim() !== '') {
      out.push(item.trim());
      continue;
    }
    pushDeclaredWarning(warnings, { path, field: 'env', value: describeDeclaredPath(item) });
  }
  return out;
}

/**
 * `include` 白名单判定（与 `exclude` 共用 `matchesAreaPatterns` 同一套匹配语义；空清单 = 全部命中）。
 *
 * 注意：区域自身（`rel === ''`）对非空 `include` 返回 false（文件/目录自身不是子路径）。
 */
export function isWithinAnyPrefix(rel: string, prefixes: readonly string[]): boolean {
  if (prefixes.length === 0) return true;
  if (rel === '') return false;
  return matchesAreaPatterns(prefixes, rel);
}

/**
 * 解析一个已安装插件 package.json 里的自述声明（dsh.dataDirs），**逐区域**判定。
 *
 * 契约（对外文档见 docs/contracts/plugin-data-declaration.md）：
 *   { "dsh": { "dataDirs": [ { "path": ".my-plugin", "role": "config", "env": ["MY_PLUGIN_DIR"] } ] } }
 *
 * 与旧 parseDeclaredDataDirs 的差别：单个区域非法只丢该条（进 dropped），合法区域照常保留，
 * 不再「一条坏声明作废整包」。形状不认识（manifest/dsh/dataDirs 不是对象或数组）仍返回
 * source: null 且 dropped 为空 —— 那是「没有声明」，不是「声明坏了」。
 * role 缺省 config（只认 assets/cache）；`include`/`exclude` 里的非法路径、`env` 里的非字符串
 * 逐项进 `warnings`（区域照常保留，不再静默过滤 —— 作者写了 `exclude: ["cache/"]` 必须能看见它没生效）。
 * 新字段（都可不写）：`id`（稳定身份，形状非法或同源重复 → 整条丢弃）、`backup`（take/skip，
 * 与 role 正交）、`include`（只收这些子路径）、`required`
 * （没有就在导出时告警）。
 * path 以 dshHome 保留前缀 `@$` 开头的区域整条丢弃（reason: 'reserved-prefix'），不剥前缀猜根。
 */
export function parseDeclaredAreas(
  packageName: string,
  manifest: unknown,
  options?: {
    readonly unlimitedWarnings?: boolean;
    /** 仅 DCM 本地 `customData` 规则可开启：允许 v2 顶层直接写绝对 `path`（非公共 `dsh.dataDirs` 协议）。 */
    readonly allowDirectAbsolutePath?: boolean;
  },
): ParsedDeclaredAreas {
  const empty: ParsedDeclaredAreas = { source: null, areas: [], dropped: [], warnings: [], warningsOverflow: 0, areasTruncated: 0 };
  if (manifest === null || typeof manifest !== 'object') return empty;
  const dsh = (manifest as { dsh?: unknown }).dsh;
  if (dsh === null || typeof dsh !== 'object') return empty;
  const rawVersion = (dsh as { dataDirsVersion?: unknown }).dataDirsVersion;
  if (rawVersion !== undefined && !isSupportedDataDirsVersion(rawVersion)) {
    return {
      source: null,
      areas: [],
      dropped: [{ path: '(dsh.dataDirsVersion)', reason: 'unsupported-protocol-version' }],
      warnings: [],
      warningsOverflow: 0,
      areasTruncated: 0,
    };
  }
  const version: 1 | 2 | 3 = rawVersion === undefined ? 1 : rawVersion;
  const raw = (dsh as { dataDirs?: unknown }).dataDirs;
  if (raw === undefined) return empty;
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      source: null,
      areas: [],
      dropped: [{ path: '(dsh.dataDirs)', reason: 'invalid-data-dirs' }],
      warnings: [],
      warningsOverflow: 0,
      areasTruncated: 0,
    };
  }
  const areas: PluginDataArea[] = [];
  const dropped: PluginDataDroppedArea[] = [];
  const warningSink: WarningSink = {
    list: [],
    maxWarnings: options?.unlimitedWarnings === true ? Number.POSITIVE_INFINITY : MAX_DECLARED_WARNINGS,
    overflow: 0,
  };
  /** 同一来源内手写 id 去重表 */
  const seenIds = new Set<string>();
  let visitedNodes = 0;
  let areasTruncated = 0;

  interface ParentContext {
    readonly index: number;
    readonly relPath: string;
    readonly root: PluginDataRoot;
    readonly areaId?: string;
    readonly literalExcludes: readonly string[];
  }

  /** 统计超限时整棵未访问子树的节点总数（诚实计入 areasTruncated） */
  const countNodes = (node: unknown, depth: number): number => {
    let total = 1;
    if (depth < MAX_DECLARED_NESTING_DEPTH && node !== null && typeof node === 'object' && !Array.isArray(node)) {
      const ch = (node as { children?: unknown }).children;
      if (Array.isArray(ch)) {
        for (const sub of ch) total += countNodes(sub, depth + 1);
      }
    }
    return total;
  };

  /**
   * 前序 DFS 展开嵌套 `children` 为摊平 `PluginDataArea[]`：
   *  - 父恒在子之前进入 `areas`（`parentIndex < childIndex`）；
   *  - 位置随父（子 `path` 相对父），策略不继承（`role`/`backup`/`include`/`exclude`/`required` 各自独立）；
   *  - v2：`root` 顶层缺省 osHome、子区域省略随父继承；显式写另一根即脱离父（不拼父路径、不挂 parentIndex）；
   *    `dshHome` 根的路径命中 `$DSH_HOME` 禁认领集合时整条丢弃（`reserved-dsh-path`）；
   *  - 父级静态字面 `exclude` 直接覆盖子节点 `path` 时报 `child-excluded-by-parent` 并丢弃该子节点。
   */
  const visitList = (
    list: readonly unknown[],
    depth: number,
    parent: ParentContext | null,
    pathPrefix: string,
  ): void => {
    for (let index = 0; index < list.length; index += 1) {
      const item = list[index];
      if (visitedNodes >= MAX_DECLARED_AREAS_PER_PACKAGE) {
        areasTruncated += countNodes(item, depth);
        continue;
      }
      visitedNodes += 1;
      const loc = `${pathPrefix}[${index}]`;
      if (depth > MAX_DECLARED_NESTING_DEPTH) {
        const rawPath = item !== null && typeof item === 'object' && !Array.isArray(item)
          ? describeDeclaredPath((item as { path?: unknown }).path)
          : '';
        dropped.push({ path: rawPath !== '' ? rawPath : `(${loc})`, reason: 'max-depth-exceeded' });
        continue;
      }
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        dropped.push({ path: `(${loc})`, reason: 'not-an-object' });
        continue;
      }
      const rec = item as {
        path?: unknown; role?: unknown; backup?: unknown; id?: unknown; children?: unknown;
        include?: unknown; required?: unknown; env?: unknown; exclude?: unknown; label?: unknown;
        resolve?: unknown; allowOutsideHome?: unknown; root?: unknown; consistency?: unknown;
      };
      // `@$` 是 dshHome 的保留前缀：自述声明一律相对 OS home，出现该前缀说明条目在试探编码空间，
      // 整条丢弃（不剥前缀、不猜根），避免与 dshHome 区域撞同一身份。
      if (typeof rec.path === 'string' && rec.path.trim().startsWith('@$')) {
        dropped.push({ path: rec.path, reason: 'reserved-prefix' });
        continue;
      }
      const relSeg = normalizeDeclaredRel(rec.path);
      const directAbs = relSeg === null && options?.allowDirectAbsolutePath === true
        ? normalizeAbsolutePath(rec.path)
        : null;
      if (relSeg === null && directAbs === null) {
        dropped.push({ path: describeDeclaredPath(rec.path), reason: 'invalid-path' });
        continue;
      }
      // 仅当调用方显式开启 allowDirectAbsolutePath（DCM 本地 customData 规则，issue #179）时，
      // 才允许 v2 顶层直接写绝对路径（必须 allowOutsideHome: true + 固定 id + 非禁区）。
      // 公共插件 package.json 声明一律禁止直接写绝对路径。
      if (relSeg === null) {
        if (
          version !== 2
          || parent !== null
          || rec.allowOutsideHome !== true
          || typeof rec.id !== 'string'
          || rec.id.trim() === ''
          || directAbs === null
          || isForbiddenAbsolutePath(directAbs)
        ) {
          dropped.push({ path: describeDeclaredPath(rec.path), reason: 'invalid-path' });
          continue;
        }
      }
      // 根：v1 恒为 osHome（root 字段按未知键告警忽略）；v2 顶层缺省 osHome、子区域随父继承，
      // 显式写另一根视为脱离父目录独立生效。
      let root: PluginDataRoot;
      let fullRelPath: string;
      let detached = false;
      if (relSeg === null) {
        root = 'absolute';
        fullRelPath = directAbs!.startsWith('/') ? directAbs!.slice(1) : directAbs!;
      } else {
        if (version === 1 || rec.root === undefined) {
          root = version === 1 ? 'osHome' : (parent !== null ? parent.root : 'osHome');
        } else if (rec.root === 'osHome' || rec.root === 'dshHome') {
          root = rec.root;
        } else {
          dropped.push({ path: describeDeclaredPath(rec.path), reason: 'invalid-root' });
          continue;
        }
        detached = parent !== null && root !== parent.root;
        fullRelPath = parent !== null && !detached ? parent.relPath + '/' + relSeg : relSeg;
        if (parent !== null && !detached) {
          const excludedByParent = parent.literalExcludes.some((ex) => ex === relSeg || relSeg.startsWith(ex + '/'));
          if (excludedByParent) {
            dropped.push({ path: fullRelPath, reason: 'child-excluded-by-parent' });
            continue;
          }
        }
      }
      if (root === 'dshHome' && isForbiddenDshHomeRel(fullRelPath)) {
        dropped.push({ path: fullRelPath, reason: 'reserved-dsh-path' });
        continue;
      }
      if (version === 1 && rec.root !== undefined) {
        // 保持 v1 旧行为：未知字段告警并忽略，不因新增协议字段改变 v1 语义
        pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: 'root' });
      }
      for (const key of Object.keys(item as Record<string, unknown>)) {
        if (!KNOWN_DECLARED_AREA_KEYS.has(key)) {
          pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: key });
        }
      }
      let role: PluginDataRole = 'config';
      if (rec.role !== undefined) {
        if (rec.role === 'config' || rec.role === 'assets' || rec.role === 'cache') {
          role = rec.role;
        } else {
          pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'role', value: describeDeclaredPath(rec.role) });
        }
      }
      let backup: PluginDataBackup | undefined;
      if (rec.backup !== undefined) {
        if (rec.backup === 'take' || rec.backup === 'skip') {
          backup = rec.backup;
        } else {
          pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'backup', value: describeDeclaredPath(rec.backup) });
        }
      }
      let required = false;
      if (rec.required !== undefined) {
        if (typeof rec.required === 'boolean') required = rec.required;
        else pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'required', value: describeDeclaredPath(rec.required) });
      }
      const label = normalizeAreaLabel(rec.label);
      if (rec.label !== undefined && label === undefined) {
        pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'label', value: describeDeclaredPath(rec.label) });
      }
      const declaredId = rec.id === undefined ? null : normalizeAreaId(rec.id);
      if (rec.id !== undefined && declaredId === null) {
        dropped.push({ path: fullRelPath, reason: 'invalid-id' });
        continue;
      }
      if (declaredId !== null && seenIds.has(declaredId)) {
        dropped.push({ path: fullRelPath, reason: 'duplicate-id' });
        continue;
      }
      const includes = collectPatterns(rec.include, 'include', fullRelPath, warningSink);
      const envOverrides = collectEnvNames(rec.env, fullRelPath, warningSink);
      const excludes = collectPatterns(rec.exclude, 'exclude', fullRelPath, warningSink);
      let consistency: PluginDataConsistency | undefined;
      if (rec.consistency !== undefined) {
        if (version < 3) {
          pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: 'consistency' });
        } else if (rec.consistency === 'default' || rec.consistency === 'sqlite-wal') {
          consistency = rec.consistency;
        } else {
          pushDeclaredWarning(warningSink, {
            path: fullRelPath,
            field: 'consistency',
            value: describeDeclaredPath(rec.consistency),
          });
        }
      }
      // `resolve` 非法只丢这个字段（区域仍在，退回用 path），不像 path 非法那样整条丢。
      let resolve: PluginDataResolve | undefined;
      if (rec.resolve !== undefined) {
        const isObj = typeof rec.resolve === 'object' && rec.resolve !== null && !Array.isArray(rec.resolve);
        if (isObj) {
          for (const rKey of Object.keys(rec.resolve as Record<string, unknown>)) {
            if (rKey !== 'from' && rKey !== 'key' && rKey !== 'fromSetting') {
              pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: 'resolve.' + rKey });
            }
          }
        }
        if (isObj && 'fromSetting' in (rec.resolve as Record<string, unknown>)) {
          if (version < 3) {
            pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'unknownKey', value: 'resolve.fromSetting' });
          } else if (
            'from' in (rec.resolve as Record<string, unknown>) ||
            'key' in (rec.resolve as Record<string, unknown>) ||
            !isValidFromSettingKey((rec.resolve as { fromSetting?: unknown }).fromSetting)
          ) {
            pushDeclaredWarning(warningSink, {
              path: fullRelPath,
              field: 'resolve',
              value: describeDeclaredPath(rec.resolve),
            });
          } else {
            resolve = { fromSetting: (rec.resolve as { fromSetting: string }).fromSetting };
          }
        } else {
          const from = isObj
            ? normalizeResolveFrom((rec.resolve as { from?: unknown }).from)
            : null;
          const key = isObj
            ? (rec.resolve as { key?: unknown }).key
            : undefined;
          if (from !== null && isValidResolveKey(key)) resolve = { from, key: key.trim() };
          else pushDeclaredWarning(warningSink, { path: fullRelPath, field: 'resolve', value: describeDeclaredPath(rec.resolve) });
        }
      }
      let allowOutsideHome = false;
      if (rec.allowOutsideHome !== undefined) {
        if (rec.allowOutsideHome === true) allowOutsideHome = true;
        else if (rec.allowOutsideHome !== false) {
          pushDeclaredWarning(warningSink, {
            path: fullRelPath,
            field: 'allowOutsideHome',
            value: describeDeclaredPath(rec.allowOutsideHome),
          });
        }
      }
      const derivedId = parent?.areaId !== undefined && relSeg !== null ? parent.areaId + '/' + relSeg : undefined;
      const areaId = declaredId ?? derivedId;
      // 主目录外的位置无法用路径拼出稳定身份（换个盘就换身份），所以必须由作者给 id（或继承父的稳定 id）。
      if (allowOutsideHome && areaId === undefined) {
        dropped.push({ path: fullRelPath, reason: 'id-required' });
        continue;
      }
      if (rec.children !== undefined && (!Array.isArray(rec.children) || rec.children.length === 0)) {
        dropped.push({ path: fullRelPath, reason: 'invalid-children' });
        continue;
      }
      if (declaredId !== null) seenIds.add(declaredId);
      const myIndex = areas.length;
      areas.push({
        root,
        relPath: fullRelPath,
        role,
        ...(backup !== undefined ? { backup } : {}),
        ...(areaId !== undefined ? { areaId } : {}),
        ...(declaredId !== null ? { declaredId } : {}),
        ...(parent !== null && !detached && relSeg !== null ? { parentIndex: parent.index, parentRelPath: relSeg } : {}),
        ...(resolve !== undefined ? { resolve } : {}),
        ...(consistency !== undefined ? { consistency } : {}),
        ...(allowOutsideHome ? { allowOutsideHome: true } : {}),
        ...(includes.length > 0 ? { includeRel: includes } : {}),
        ...(required ? { required: true } : {}),
        ...(label !== undefined ? { label } : {}),
        ...(envOverrides.length > 0 ? { envOverrides } : {}),
        ...(excludes.length > 0 ? { excludeRel: excludes } : {}),
      });
      if (Array.isArray(rec.children) && rec.children.length > 0) {
        const literalExcludes = excludes.filter((p) => !p.includes('*'));
        visitList(
          rec.children,
          depth + 1,
          {
            index: myIndex,
            relPath: fullRelPath,
            root,
            ...(areaId !== undefined ? { areaId } : {}),
            literalExcludes,
          },
          `${loc}.children`,
        );
      }
    }
  };

  visitList(raw, 1, null, 'dataDirs');
  const source: PluginDataSource | null = areas.length === 0
    ? null
    : {
      id: 'declared:' + packageName,
      packages: [packageName],
      evidence: 'documented',
      areas,
      ...(version === 2 ? { protocolVersion: 2 as const } : {}),
    };
  return { source, areas, dropped, warnings: warningSink.list, warningsOverflow: warningSink.overflow, areasTruncated };
}

/**
 * 旧契约薄包装：形状不认识或**任一区域非法** → 整条 null（parseDeclaredDataDirs 的历史语义）。
 *
 * 收集侧已改用 scanDeclaredDataSources 的逐区域口径，本函数现在只有测试在用（钉住历史
 * 语义），新代码应改用 parseDeclaredAreas 拿到逐区域明细。这里只做转调，不复制解析逻辑，
 * 避免两套语义分叉。
 */
export function parseDeclaredDataDirs(packageName: string, manifest: unknown): PluginDataSource | null {
  const parsed = parseDeclaredAreas(packageName, manifest);
  if (parsed.dropped.length > 0) return null;
  return parsed.source;
}
