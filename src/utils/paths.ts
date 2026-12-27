/**
 * 路径处理唯一出口（node:path 不直接散落业务代码）：
 * 规范化、平台判定、绝对路径识别、前缀批量映射、ZIP 条目名安全校验。
 */
import path from 'node:path';

export interface PathMapping {
  oldPrefix: string;
  newPrefix: string;
  appliesTo: ('workspaces' | 'mcp' | 'pluginConfig' | 'skills')[];
}

/** 路径归一化选项（缺省保持历史字节级语义） */
export interface NormalizePathOptions {
  /**
   * 按 Unicode NFC 归一化字符组合（macOS APFS NFD vs Linux/Windows NFC）。
   * 只用于单元归并键与导入幂等比较，绝不写进包内 `relativePath` 载荷。
   */
  nfc?: boolean;
}

/** 归一化内部表示：统一 `/` 分隔、去尾部斜杠（空串保持）；可选 Unicode NFC */
export function normalizePath(p: string, options: NormalizePathOptions = {}): string {
  const input = options.nfc === true ? p.normalize('NFC') : p;
  if (input === '') return '';
  const norm = input.replaceAll('\\', '/');
  return norm.length > 1 ? norm.replace(/\/+$/, '') : norm;
}

/** 路径身份归一键（Unicode NFC + 分隔符归一 + 折叠 `.`/`..` 段；绝不用于载荷落盘） */
export function normalizePathIdentity(p: string): string {
  return normalizePathCollapsed(p, { nfc: true });
}

/** 转当前平台原生路径 */
export function toNativePath(p: string, platform: string = process.platform): string {
  const norm = normalizePath(p);
  if (platform === 'win32') return norm.replaceAll('/', '\\');
  return norm;
}

/** 跨平台绝对路径识别（POSIX `/x` 与 Windows `C:\x`、UNC `\\server\share`） */
export function isAbsolutePath(p: string): boolean {
  if (p === '') return false;
  if (p.startsWith('/')) return true;
  if (/^[a-zA-Z]:[\\/]/.test(p)) return true; // 盘符
  if (p.startsWith('\\\\') || p.startsWith('//')) return true; // UNC
  return false;
}

/** ZIP 条目名安全检查（Zip Slip / 绝对路径 / 盘符 / NUL，规范 §19.1-2）。
 * 规则与 node:path 解耦：纯分段校验，跨平台无歧义。
 *
 * `strict` 缺省关闭 ⇒ 语义与历史版本**逐字节相同**（既有分区/导入路径不受影响）。
 * 只有新分区 `extras` 传 `{ strict: true }` —— 它的载荷是「任意 home 文件」，要按**目标机
 * 文件系统**（当前实现口径 = Windows）判定可写性：`con.txt`、`x.`、`x `、`a:b`、`PROGRA~1`
 * 在 Linux 上合法，落到 Windows 会被静默重命名或直接写失败。规则表与判据见
 * `tests/conformance/paths-tightening.test.ts`。
 */
export function isPathSafe(entryName: string, options: ArchivePathSafeOptions = {}): boolean {
  if (options.strict === true) return pathRuleViolations(entryName).length === 0;
  if (entryName === '') return false;
  if (entryName.includes('\0')) return false;
  if (entryName.startsWith('/') || entryName.startsWith('\\')) return false; // 绝对路径
  if (/^[a-zA-Z]:[\\/]/.test(entryName)) return false; // 盘符
  if (/^\\\\/.test(entryName)) return false; // UNC
  const segments = entryName.split(/[\\/]+/);
  if (segments.some((s) => s === '..')) return false; // 目录穿越
  return true;
}

/** `isPathSafe` 的选项。`strict` 缺省 false（历史语义）。 */
export interface ArchivePathSafeOptions {
  /** 目标机可写性口径（Windows 保留名/尾点尾空格/ADS/8.3/超长）。仅 `extras` 使用。 */
  strict?: boolean;
}

/** 严格规则命中项（稳定枚举；顺序 = 检查顺序，同一规则只报一次）。 */
export type PathRuleViolation =
  | 'empty' | 'nul' | 'control-char' | 'absolute' | 'drive' | 'unc'
  | 'too-long' | 'empty-segment' | 'dot-segment' | 'parent-segment'
  | 'ads' | 'trailing-dot' | 'trailing-space' | 'reserved-name' | 'short-name';

/** Windows 保留设备名：全表 + `CONIN$`/`CONOUT$` + `COM0..9`/`LPT0..9`。
 * 保留名的判定看**第一个点之前**的基名（`CON.txt`、`con.tar.gz` 一样被拒）。 */
const WINDOWS_RESERVED_BASE_RE = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9]|lpt[0-9])$/i;
/** 8.3 短名：`PROGRA~1`、`X~12`（`~` + 1..6 位数字收尾）。 */
const SHORT_NAME_RE = /~\d{1,6}$/;
/** 单段长度上限（NTFS 255 个字符）与整条相对路径上限（Win32 长路径留余量）。 */
const MAX_SEGMENT_CHARS = 255;
const MAX_REL_PATH_CHARS = 4096;

/**
 * 逐条吐出「落到 Windows 不可写」的规则命中项（空数组 = 合法）。
 *
 * 纯字符串、纯函数、无 IO：调用方拿到的是**可复现的判据**，不是「猜这台机器能不能写」。
 * 与 `isPathSafe(..., { strict: true })` 同一份规则（后者只是它的布尔投影）。
 */
export function pathRuleViolations(entryName: string): PathRuleViolation[] {
  const out = new Set<PathRuleViolation>();
  if (entryName === '') return ['empty'];
  if (entryName.includes('\0')) out.add('nul');
  // 控制字符（含 DEL 之前）：ZIP 里合法，落盘到任何平台都不合法
  if (/[\u0001-\u001f\u007f]/.test(entryName)) out.add('control-char');
  if (/^[\\/]{2}/.test(entryName)) out.add('unc');
  else if (entryName.startsWith('/') || entryName.startsWith('\\')) out.add('absolute');
  else if (/^[a-zA-Z]:[\\/]/.test(entryName)) out.add('drive');
  if (entryName.length > MAX_REL_PATH_CHARS) out.add('too-long');
  for (const segment of entryName.split(/[\\/]/)) {
    if (segment === '') { out.add('empty-segment'); continue; }
    if (segment === '.') { out.add('dot-segment'); continue; }
    if (segment === '..') { out.add('parent-segment'); continue; }
    if (segment.includes(':')) out.add('ads'); // NTFS 备用数据流
    if (segment.endsWith('.')) out.add('trailing-dot'); // Win32 会吃掉尾点
    if (segment.endsWith(' ')) out.add('trailing-space'); // 同理吃尾空格
    if (segment.length > MAX_SEGMENT_CHARS) out.add('too-long');
    const base = segment.split('.')[0] ?? '';
    if (WINDOWS_RESERVED_BASE_RE.test(base)) out.add('reserved-name');
    if (SHORT_NAME_RE.test(base)) out.add('short-name');
  }
  return [...out];
}

/** 越界判定选项。 */
export interface PathInsideOptions {
  /**
   * 比较前折叠大小写（Windows 文件系统大小写不敏感）。缺省按当前平台。
   * 显式传 false 的场景：拿另一台机器的路径做形状判定（跨平台导入）。
   */
  foldCase?: boolean;
}

/** 候选路径是否位于父目录之内（含等于父目录）。
 *
 * 全仓**唯一**的越界判定（restore / verify-recovery / zip / recursive-walk / 路由都走这里）：
 * 早期四处各写一份，其中三份用 `rel.startsWith('..')` 判越界 —— 名字真的叫 `..foo` 的
 * 兄弟目录会被误判为逃逸（`path.relative('/a/b','/a/b/..foo') === '..foo'`）。
 * 越界只有两种形态：相对结果是 `..` 段本身，或以 `..` + 分隔符开头；绝对结果（跨盘符）同样越界。
 *
 * 纯字符串语义（**不碰文件系统**）：两侧各自 `path.resolve` 后比较。调用方若混用
 * realpath 结果与原路径（Windows 8.3 短名、macOS `/var`→`/private/var`）仍会误判为越界 ——
 * `path.resolve` 不折叠短名，真实路径那一层必须两侧都先 realpath 再调用。
 */
function parseWindowsShapePath(p: string): { root: string; segments: string[] } | null {
  const norm = p.replaceAll('\\', '/');
  const driveMatch = /^([a-zA-Z]:)(?:\/(.*))?$/.exec(norm);
  if (driveMatch !== null) {
    const segs: string[] = [];
    for (const seg of (driveMatch[2] ?? '').split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') { if (segs.length > 0) segs.pop(); continue; }
      segs.push(seg);
    }
    return { root: driveMatch[1]!, segments: segs };
  }
  if (norm.startsWith('//')) {
    const parts = norm.slice(2).split('/').filter((s) => s !== '' && s !== '.');
    if (parts.length < 2) return null;
    const root = `//${parts[0]!}/${parts[1]!}`;
    const segs: string[] = [];
    for (const seg of parts.slice(2)) {
      if (seg === '..') { if (segs.length > 0) segs.pop(); continue; }
      segs.push(seg);
    }
    return { root, segments: segs };
  }
  return null;
}

export function isPathInside(child: string, parent: string, options: PathInsideOptions = {}): boolean {
  const childWin = WINDOWS_STYLE_PATH_RE.test(child);
  const parentWin = WINDOWS_STYLE_PATH_RE.test(parent);
  if (childWin && parentWin) {
    const parsedChild = parseWindowsShapePath(child);
    const parsedParent = parseWindowsShapePath(parent);
    if (parsedChild !== null && parsedParent !== null) {
      const foldCase = options.foldCase ?? true;
      const fold = (v: string): string => (foldCase ? v.toLowerCase() : v);
      if (fold(parsedChild.root) !== fold(parsedParent.root)) return false;
      if (parsedChild.segments.length < parsedParent.segments.length) return false;
      for (let i = 0; i < parsedParent.segments.length; i += 1) {
        if (fold(parsedChild.segments[i]!) !== fold(parsedParent.segments[i]!)) return false;
      }
      return true;
    }
  }
  if ((childWin && parent.startsWith('/')) || (parentWin && child.startsWith('/'))) return false;
  const foldCase = options.foldCase ?? process.platform === 'win32';
  const fold = (v: string): string => (foldCase ? v.toLowerCase() : v);
  const rel = path.relative(fold(path.resolve(parent)), fold(path.resolve(child)));
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false; // 跨盘符（win32 relative 直接回绝对路径）
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

/** 候选目录是否位于父目录之内（含等于父目录）—— `isPathInside` 的读法友好别名。 */
export function isSameOrChild(p: string, parent: string): boolean {
  return isPathInside(p, parent);
}

/**
 * 内部 control-plane namespace（F23 修复）：不可信 import（pluginFiles/self/file adapters）
 * 不得把普通 config/file item 映射到这些 recovery storage 目录。
 * 相对 homeDir 的路径（正斜杠归一）命中任一前缀 → 拒绝。
 */
const RESERVED_INTERNAL_PREFIXES: readonly string[] = [
  'dsh-config-manager/snapshots/',
  'dsh-config-manager/transactions/',
  'dsh-config-manager/locks/',
  'dsh-config-manager/safe-mode',
  'dsh-config-manager/recovery-history/',
  'dsh-config-manager/environment-fingerprint.token',
  // Phase 6：迁移历史审计目录（统一历史引擎；防 F23 投毒链——不可信导入不得映射到该目录）。
  'dsh-config-manager/migration-history/',
  // Phase 6+（审计 P12-5）：敏感文件镜像目录（<dataDir>/vault）存的是 .credentials.yaml 等明文镜像，
  // 与上面几项同属「不可信归档不得映射进来」的 control-plane 区；isSensitiveHomeRel 已在**收集/打包**
  // 侧按 vault 段拦这种文件，这里补上**导入目标**侧的同一判据，免得 crafted 归档把条目写进镜像目录。
  'dsh-config-manager/vault/',
  // 注意：不得整段保留 dsh-config-manager/sync/ —— self 分区合法持有 sync/*.json 白名单配置
  //（sync-config / sync-selection / ui-prefs / backup-schedule），会误伤。
  'dsh-config-manager/sync/snapshots/',
  'dsh-config-manager/sync/work/',
];

/**
 * 归一化并折叠 `.` / `..` 路径段（Reviewer B P0 修复）。
 * 宿主 fs 经 `resolve(join(homeDir, rel))` 会折叠 `..`，因此「看似不在保留命名空间、实际经 `..` 落到保留区」
 * 的路径（如 `dsh-config-manager/../dsh-config-manager/snapshots/...`）必须在此折叠后再判，否则 F23 被绕过。
 * 纯字符串、跨平台（只用 `/`）语义与 node:path normalize 一致；`..` 超根时按根截断（不越到 home 外）。
 */
export function normalizePathCollapsed(p: string, options: NormalizePathOptions = {}): string {
  const norm = normalizePath(p, options);
  if (norm === '') return '';
  if (norm === '.') return '';
  const out: string[] = [];
  for (const seg of norm.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 0) out.pop();
      continue; // 超根 `..` 直接丢弃（home 相对路径不可能越出 homeDir）
    }
    out.push(seg);
  }
  return out.join('/');
}

/** 判断相对 homeDir 的路径是否落在内部 control-plane namespace（F23 投毒防护）。
 *  大小写不敏感（Windows 文件系统大小写不敏感，防 `DSh-Config-Manager/...` 绕过）；
 *  先折叠 `..`/`.` 段（宿主 fs 会折叠，此处必须同样折叠以免被路径穿越绕过）。 */
export function isReservedInternalRel(relPath: string): boolean {
  const norm = normalizePathCollapsed(relPath).toLowerCase();
  if (norm === '') return false;
  for (const prefix of RESERVED_INTERNAL_PREFIXES) {
    if (norm === prefix || norm.startsWith(prefix)) return true;
  }
  return false;
}

/**
 * 凭据文件（home 相对路径）判定 —— **全仓唯一出口**（审计 P2-1 P0 修复，2026-11-13）。
 *
 * 为什么必须有：pluginData / pluginAssets 的分区根是**系统主目录**，来源既可能是内置表，
 * 也可能是插件自己在 package.json 里声明的 `dsh.dataDirs`。声明方只要写 `.dsh`，就会把
 * `~/.dsh/.credentials.yaml` 当普通配置收进**明文 ZIP** —— 而 manifest 仍报「不含密钥」
 * （真机实测：包内出现 plugin-data/.dsh/.credentials.yaml，containsSecrets=false）。
 * 字段级脱敏只处理结构化值，管不到「整文件即秘密」的形态，所以按**文件名形态**判一次，
 * 收集侧（adapter）与打包侧（exporter）共用同一判据 —— 两处都在，缺一即回归。
 *
 * 只认名字、不做内容嗅探：收集期读全部字节既慢又读不完大资产。
 */
export function isSensitiveHomeRel(relPath: string): boolean {
  const norm = normalizePathCollapsed(relPath).toLowerCase();
  if (norm === '') return false;
  const segments = norm.split('/');
  // vault 目录本身即凭据明文镜像（<dataDir>/vault），任何形态都不得进归档
  if (segments.includes('vault')) return true;
  const base = segments[segments.length - 1] ?? '';
  return SENSITIVE_HOME_BASENAMES.some((re) => re.test(base));
}

/** 凭据文件名形态（小写比较；与 DEFAULT_SENSITIVE_RELS 的「整文件即秘密」同口径） */
const SENSITIVE_HOME_BASENAMES: readonly RegExp[] = [
  /^\.?credentials(\..*)?$/,      // .credentials.yaml / credentials.json / .credentials
  /^credentials\.(ya?ml|json)$/,
  /^secrets\.(ya?ml|json)$/,
  /^auth\.json$/,
  /^\.env(\..*)?$/,
  // 令牌类：`agent-token.txt`、`tokens.json`、`my_token.yaml`、`a.token`。
  // 前缀必须以分隔符收尾，否则 `tokenizer.json` 这类普通文件会被误判（真机：dsh-mnemon 的语料里就有）。
  /^(.*[._-])?tokens?\.(txt|json|ya?ml|ini|conf|cfg)$/,
  /\.token$/,
  // Q17-A / RV-07：dsh-ssh.json 存明文 SSH 主机密码，整文件即秘密，绝不进备份
  /^dsh-ssh\.json$/,
];

/**
 * extras 高风险目标的原因码（计划 §3p.1 第二类「可写但危险」）。
 *
 * 为什么放在 paths.ts 而不是适配器里：这条判据有两个消费者 —— 写侧（`ExtrasAdapter.applyItem`
 * 兜底拒绝）与计划侧（`analyzeImport` 产出 `severity:'error'` 的 Conflict 项），而 `src/core/**`
 * 不得反向 import `src/adapters/**`。放这里 = 两侧共用一份表，不会漂移。
 *
 * 边界：本函数**只判路径形态**，不判内容。`plugins/<name>/package.json` 是否含 `scripts` 由调用方读
 * 字节后再定性（内容判定需要 IO，不属于纯路径判据）；启动关键文件（`BOOT_CRITICAL_RELS`）也由
 * 调用方补判（那份清单在 core/boot-paths.ts，utils 层不得依赖 core）。
 */
export type ExtrasRiskReason =
  /** `.env` / `.env.*`：可注入 NODE_OPTIONS / NODE_PATH / PATH */
  | 'env'
  /** `.npmrc`：可注入 registry / 认证 / 生命周期脚本行为 */
  | 'npmrc'
  /** `*.pem` / `*.key` / `*.keystore`：私钥与签名材料 */
  | 'secret-key'
  /** `plugins/<name>/package.json`：`scripts` 会在安装期执行（调用方读字节后定性） */
  | 'plugin-manifest'
  /** `*.bat` / `*.cmd` / `*.ps1` / `*.exe`：可执行文件 */
  | 'executable-script';

const EXTRAS_RISK_EXTENSIONS: readonly { suffix: string; reason: ExtrasRiskReason }[] = [
  { suffix: '.pem', reason: 'secret-key' },
  { suffix: '.key', reason: 'secret-key' },
  { suffix: '.keystore', reason: 'secret-key' },
  { suffix: '.bat', reason: 'executable-script' },
  { suffix: '.cmd', reason: 'executable-script' },
  { suffix: '.ps1', reason: 'executable-script' },
  { suffix: '.exe', reason: 'executable-script' },
];

/** `plugins/<name>/package.json`（恰好三段：plugins 根下的直接子目录 → 该插件清单） */
const PLUGIN_MANIFEST_RE = /^plugins\/[^/]+\/package\.json$/;

/** 见 {@link ExtrasRiskReason}：命中返回原因码，否则 null（纯函数、只判路径形态） */
export function extrasRiskReason(relPath: string): ExtrasRiskReason | null {
  const norm = normalizePathCollapsed(relPath);
  if (norm === '') return null;
  const lower = norm.toLowerCase();
  const segments = lower.split('/');
  const base = segments[segments.length - 1] ?? '';
  if (/^\.env(\..*)?$/.test(base)) return 'env';
  if (base === '.npmrc') return 'npmrc';
  for (const { suffix, reason } of EXTRAS_RISK_EXTENSIONS) {
    if (base.endsWith(suffix)) return reason;
  }
  if (PLUGIN_MANIFEST_RE.test(lower)) return 'plugin-manifest';
  return null;
}

/**
 * Windows 语义路径（盘符 "C:/"、"C:\\"；UNC 以两个斜杠或两个反斜杠开头）。
 *
 * 判据是**路径形状**而不是 process.platform：映射的来源可能是另一台机器导出的 Windows 路径
 * （跨平台导入时在 Linux/macOS 上处理），形状决定它在自己的文件系统上大小写不敏感。
 */
const WINDOWS_STYLE_PATH_RE = /^[a-zA-Z]:[\\/]|^[\\/]{2}/;

/**
 * 前缀批量映射（规范 §12）：把对象内所有字符串值中匹配 oldPrefix 的路径
 * 替换为 newPrefix（路径感知：必须落在段边界）。返回新对象（不改原对象）。
 *
 * **Windows 形状路径先折叠大小写再比较**（core-F4）：Windows 文件系统大小写不敏感，
 * 用户手输 / 两台机器用户名大小写不同都会让 oldPrefix 与真实值只差大小写 —— 只做逐字比较
 * 会让整条映射**静默失效**（目标机保留源机绝对路径，workspace.path 与会话 cwd 对不上）。
 * POSIX 路径仍逐字比较（/home/Alice 与 /home/alice 是不同目录，不得误匹配）。
 */
export function applyPrefixMappings(value: unknown, mappings: PathMapping[]): unknown {
  if (mappings.length === 0) return value;
  return mapStrings(value, (s) => {
    let out = s;
    for (const m of mappings) {
      const oldNorm = normalizePath(m.oldPrefix);
      if (oldNorm === '') continue;
      const candidate = normalizePath(out);
      // 只有两侧都是同一种大小写语义时才折叠：Windows 形状折叠，POSIX 保持逐字
      const fold = WINDOWS_STYLE_PATH_RE.test(oldNorm) || WINDOWS_STYLE_PATH_RE.test(candidate);
      const cmp = (v: string): string => (fold ? v.toLowerCase() : v);
      if (cmp(candidate) === cmp(oldNorm)) {
        out = normalizePath(m.newPrefix);
        continue;
      }
      // 段边界：先按**原串**切出等长头部再比较（折叠可能改变长度，避免切错位置）
      const head = candidate.slice(0, oldNorm.length);
      if (candidate.length > oldNorm.length && candidate[oldNorm.length] === '/' && cmp(head) === cmp(oldNorm)) {
        const rest = candidate.slice(oldNorm.length); // 含前导 /
        out = normalizePath(normalizePath(m.newPrefix) + rest);
      }
    }
    return out;
  });
}

/** 对对象内所有字符串叶节点做变换（迭代式，保留非字符串原样；二进制 Uint8Array 视为叶子） */
export function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === 'string') return fn(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Uint8Array) return value; // 二进制不按字段展开
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = mapStrings(v, fn);
  }
  return out;
}

/**
 * 收集对象中所有绝对路径叶值（供 analyzer 做跨设备路径检测）。
 * 返回 (value, jsonPath) 对；jsonPath 形如 "workspaces[0].path"。
 */
export function collectAbsolutePaths(value: unknown, prefix = ''): { value: string; path: string }[] {
  const hits: { value: string; path: string }[] = [];
  const visit = (v: unknown, p: string): void => {
    if (typeof v === 'string') {
      if (isAbsolutePath(v)) hits.push({ value: v, path: p });
      return;
    }
    if (v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) {
      v.forEach((item, i) => visit(item, `${p}[${i}]`));
      return;
    }
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      visit(val, p === '' ? k : `${p}.${k}`);
    }
  };
  visit(value, prefix);
  return hits;
}

/** 凭据类文件名黑名单（整文件即秘密，绝不进备份）。 */
export const SENSITIVE_FILE_BASENAMES: readonly string[] = [
  '.credentials.yaml',
  '.credentials.yml',
  '.credentials.json',
  '.env',
  'secrets.yaml',
  'secrets.yml',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'dsh-ssh.json',
];

/** 敏感扩展名（私钥/证书/密钥库整文件）：即便文件名不含 secret 也不收。 */
const SENSITIVE_EXTENSIONS: readonly string[] = ['.pem', '.key', '.p12', '.pfx', '.keystore'];

/** 文件名是否为凭据类（大小写不敏感；按 basename 判定，防子目录绕过）。 */
export function isSensitiveFileName(relPath: string): boolean {
  const base = path.posix.basename(relPath.replace(/\\/g, '/')).toLowerCase();
  if (SENSITIVE_FILE_BASENAMES.some((n) => n.toLowerCase() === base)) return true;
  return SENSITIVE_EXTENSIONS.some((ext) => base.endsWith(ext));
}

/** 统一敏感路径判据：同时覆盖文件名/私钥扩展名（`isSensitiveFileName`）与凭据/token/vault 形态（`isSensitiveHomeRel`）。 */
export function isSensitivePluginFile(relPath: string): boolean {
  return isSensitiveFileName(relPath) || isSensitiveHomeRel(relPath);
}
