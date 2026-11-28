/**
 * m-sync-flow：三方合并引擎（纯函数）。
 *
 * 输入：local / remote / ancestor 各分区的 SectionData + 分区 hash。
 * 输出：MergePlan（纯数据，不含副作用），由上层（SyncEngine.merge / previewMerge）交给 UI 决策。
 *
 * 每分区的决策链（顺序即优先级，与 git 的三方合并口径一致）：
 *   1. localHash == remoteHash    → skip（无变化，绝不产生多余写入）
 *   2. 仅一侧存在该分区           → 单边存在：不构成删除语义（见 §边界），按变化与否取舍
 *   3. ancestor 缺失              → conflict(reason='no-ancestor')：拒绝猜测共同祖先
 *   4. localHash == ancestorHash  → useRemote（仅远端改）
 *   5. remoteHash == ancestorHash → keepLocal（仅本地改）
 *   6. 双侧相对祖先都改           → 精细合并：
 *        - JSON 分区：递归对象合并（mergeJsonValues），冲突路径精确到叶子（'namespaces.general.value.theme'）
 *        - 分区专属钩子（GRANULAR_MERGES，当前 = workspaces）：按记录 id 做并集（sessionIds 取并集、
 *          其它字段逐键三方取舍），见 workspace-merge.ts —— 通用 JSON 合并对数组只会判冲突
 *        - FilesSection：逐 relativePath 合并，两侧都改的文本文件再走行级三方合并（mergeBytesThreeWay）
 *        - 无残留冲突 → decision='merge'（merged + autoMerged 计数）
 *        - 有残留冲突 → decision='conflict'（merged 为 undefined：绝不把半成品当结果）
 *
 * 安全约束（改这里前先读）：
 *  - 数组**绝不**按索引合并：双侧都改且不逐字相等 → 冲突（reason='array'）。语义不明的合并比冲突更危险。
 *  - 二进制 / 超大文件不做文本合并（mergeBytesThreeWay 会如实拒绝）→ 保留冲突交用户裁决。
 *  - 绝不静默丢弃任一侧的未知字段 / 插件配置 / 用户数据：递归合并只对「双侧都改同一处」报冲突，
 *    单侧新增/修改的键一律保留。
 *  - ancestor 缺失时退化为两方：差异一律整分区 conflict（拒绝猜测共同祖先）。
 *
 * 边界（有意如此，勿“修复”）：分区在某侧**缺失**不等于「该侧删了这个分区」—— 同步只搬本轮
 * 勾选的分区，可选分区（sessions/mcp）未勾选时为缺失。因此分区级缺失不判删除冲突；
 * 文件级（FilesSection 内的 relativePath）才是真正的删除语义，那里按 modify/delete 判冲突。
 */
import type { FilesSection, SectionData, SectionId } from '../schema/types.ts';
import { CONTENT_ADDRESSED_SECTIONS } from './companion-sections.ts';
import { hashSection } from './sync-state.ts';
import { mergeBytesThreeWay, mergeJsonValues, type TextMergeConflict } from './text-merge.ts';
import { mergePluginsSection } from './plugin-removals.ts';
import { mergeWorkspacesSection } from './workspace-merge.ts';
import type { GranularMergeHooks, GranularMerger } from './workspace-merge.ts';

/**
 * 分区级决胜结果（三方合并，2026-10 收口）：
 *  - 'skip'      ：双侧相对祖先都未改（或本就无变化）—— 不产生任何写入；
 *  - 'useRemote' ：仅远端相对祖先改了（本地未改）→ 远端整分区原值胜出；
 *  - 'keepLocal' ：仅本地相对祖先改了（远端未改）→ 本地整分区原值胜出；
 *  - 'merge'     ：双侧都改，但**精细合并成功**（无残留冲突）→ merged 为合并结果。
 *    'merge' 绝不等于 'useRemote'：把自动合并读成「用了远端」会让 UI/日志谎报数据来源。
 *  - 'conflict'  ：双侧都改且无法安全自动合并 → merged 为 undefined，仅 conflicts 有值。
 */
export type MergeDecision = 'useRemote' | 'keepLocal' | 'merge' | 'skip';

/** 冲突成因（可选字段：旧调用方/旧数据没有它，UI 缺省按 'both-modified' 措辞）。 */
export type MergeConflictReason =
  | 'both-modified'
  | 'modify-delete'
  | 'delete-modify'
  | 'no-ancestor'
  | 'binary'
  | 'too-large'
  | 'overlap'
  | 'array'
  | 'format'
  | 'section';

/** 分区内精细合并产生的单条冲突（JSON 叶子 / FilesSection 单文件）。 */
export interface MergeConflict {
  /** 冲突位置：JSON 分区是**点号路径**（'a.b.c'，整分区为 '$'）；FilesSection 是 relativePath。 */
  path: string;
  kind: 'key' | 'file';
  /** 冲突成因（可选：旧数据没有该字段；UI 缺省按 'both-modified' 措辞） */
  reason?: MergeConflictReason;
  /** 是否已尝试自动合并（true + reason='binary'/'too-large'/'array' = 试过但不安全，故留冲突） */
  autoMergeAttempted?: boolean;
  local?: unknown;
  remote?: unknown;
  ancestor?: unknown;
}

export interface MergeSectionResult {
  id: SectionId;
  /** 分区级决策；'skip' 时无 merged/conflicts；'conflict' 时 merged 为 undefined（仅 conflicts）。 */
  decision: MergeDecision | 'conflict';
  /** decision 为 'useRemote' / 'keepLocal' / 'merge' 时为整分区数据（原值或合并结果）。 */
  merged?: SectionData;
  /** 仅 decision === 'conflict' 时非空：分区级冲突或精细合并后剩余冲突。 */
  conflicts: MergeConflict[];
  /**
   * 自动合并并入的变更点数量（仅 decision === 'merge' 时有意义；缺省 undefined = 未统计）。
   * UI 用它区分「远端整分区覆盖」与「双方改动都保住了」。
   */
  autoMerged?: number;
}

export interface MergePlan {
  /** 每分区的合并结果；仅含 local/remote/ancestor 三者任一出现的分区。 */
  sections: MergeSectionResult[];
}

/**
 * `SyncEngine.merge()` 的返回形态（ADV2-B-1）。
 *
 * `ok` 只在**失败**时出现（成功时对象形状与 `MergePlan & {warnings?}` 逐字相同，既有断言不受影响）：
 * 读不到 sync-state（损坏/截断/schema 不认识）⇒ `{ ok:false, errorCode:'state-read-failed', sections: [] }`，
 * 且**一次远端调用都没发生**（`transport.list` 之前就返回）。调用方必须显式看 `ok === false`，
 * 不许把空 `sections` 当成「远端没有分区」继续走。
 */
export type MergePlanReport = MergePlan & { ok?: boolean; errorCode?: string; message?: string; warnings?: string[] }

/** 内部：三态分区 hash（缺则为 undefined）。 */
interface TripleHashes {
  local?: string;
  remote?: string;
  ancestor?: string;
}

/** 收集 local/remote/ancestor 三个快照中出现过的所有分区 id。 */
function unionSectionIds(
  local: Record<string, SectionData>,
  remote: Record<string, SectionData>,
  ancestor: Record<string, SectionData> | undefined,
): SectionId[] {
  const ids = new Set<SectionId>();
  for (const id of Object.keys(local)) ids.add(id as SectionId);
  for (const id of Object.keys(remote)) ids.add(id as SectionId);
  if (ancestor) for (const id of Object.keys(ancestor)) ids.add(id as SectionId);
  return [...ids];
}

function computeHashes(
  local: Record<string, SectionData>,
  remote: Record<string, SectionData>,
  ancestor: Record<string, SectionData> | undefined,
  ids: SectionId[],
): Map<SectionId, TripleHashes> {
  const m = new Map<SectionId, TripleHashes>();
  for (const id of ids) {
    const lh = local[id] !== undefined ? hashSection(local[id]) : undefined;
    const rh = remote[id] !== undefined ? hashSection(remote[id]) : undefined;
    const ah = ancestor && ancestor[id] !== undefined ? hashSection(ancestor[id]) : undefined;
    m.set(id, { local: lh, remote: rh, ancestor: ah });
  }
  return m;
}

/** 顶层 JSON 分区对象：键序无关判等（深度递归，深层数组也判等）。 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null) return a === b;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const aa = a as unknown[];
    const bb = b as unknown[];
    if (aa.length !== bb.length) return false;
    for (let i = 0; i < aa.length; i++) if (!deepEqual(aa[i], bb[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao).sort();
  const bk = Object.keys(bo).sort();
  if (ak.length !== bk.length) return false;
  for (let i = 0; i < ak.length; i++) if (ak[i] !== bk[i]) return false;
  for (const k of ak) if (!deepEqual(ao[k], bo[k])) return false;
  return true;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 与 sync-state 的判定保持一致（鸭子类型）：{ version: 1, files: [...] }。 */
/**
 * FilesSection 的鸭子类型判定。参数允许 undefined：ⓠ 段要判「单侧在场时的那一侧」，
 * 而调用点手里是 `SectionData | undefined`（缺侧），在这里收口比在调用点造死分支干净。
 */
function isFilesSectionData(data: SectionData | undefined): data is FilesSection {
  if (data === null || typeof data !== 'object') return false;
  const obj = data as { version?: unknown; files?: unknown };
  return obj.version === 1 && Array.isArray(obj.files);
}

/**
 * `files[]` 的**条目级**形态：每个元素都必须能被 `hashSection` 与精细合并安全解引用。
 *
 * 为什么需要它（审计 AUD-S5）：`isFilesSectionData` 只判 `version===1 && Array.isArray(files)`，
 * 而 `hashSection` 会逐项解引用 `f.relativePath` / `f.data`（sync-state.ts:181-185）。于是
 * `files:[null]`、`files:[{}]`、`files:[1]`、`files:[{relativePath:'a'}]`、`files:[{relativePath:'a',data:null}]`
 * 这类条目虽然「分区形态合法」，却会在 `merge()` 计算哈希时就抛 TypeError —— 整轮合并异常，
 * 与 D6「远端载荷不可信，畸形值必须变冲突」相反（异常点还早于任何闸门，冲突语义根本走不到）。
 *
 * `data` 允许 string：`sha256Hex(data: Uint8Array | string, …)` 本来就吃字符串
 * （src/utils/hashing.ts:24-25 会把它按 utf8 转字节）。契约类型 `FileEntry.data` 仍是
 * `Uint8Array`（src/schema/types.ts:356-360），所以这里的 string 容忍**只服务**测试夹具与
 * 历史载荷，不是放宽生产契约；收紧成只认字节反而会把既有字符串夹具从「能哈希」变成
 * 「整分区冲突」，属行为回归。
 */
function isWellFormedFileEntry(entry: unknown): boolean {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return false;
  const e = entry as { relativePath?: unknown; data?: unknown };
  if (typeof e.relativePath !== 'string') return false;
  return typeof e.data === 'string' || e.data instanceof Uint8Array;
}

/**
 * 分区是否「带 files 数组」但条目级畸形。`files` 不是数组（例如 `files:'x'`）不算：那种形态
 * 不是 files 分区，交给 ⓪ 形状闸门按 reason:'section' 处理，且它本来就不会让 `hashSection` 抛。
 */
function hasMalformedFiles(data: SectionData | undefined): boolean {
  if (data === null || typeof data !== 'object') return false;
  const files = (data as { files?: unknown }).files;
  if (!Array.isArray(files)) return false;
  return !files.every(isWellFormedFileEntry);
}

function bytesEqual(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** 文本/字节级合并产出的冲突成因 → 统一冲突成因。 */
function mapConflictReason(reason: TextMergeConflict['reason']): MergeConflictReason {
  switch (reason) {
    case 'array': return 'array';
    case 'format': return 'format';
    case 'binary': return 'binary';
    case 'too-large': return 'too-large';
    default: return 'both-modified'; // 'overlap'（文本行重叠）= 双侧改同一处，统一口径
  }
}

function fromTextConflicts(list: TextMergeConflict[]): MergeConflict[] {
  return list.map((c) => ({
    path: c.path === '' ? '$' : c.path,
    kind: 'key' as const,
    reason: mapConflictReason(c.reason),
    autoMergeAttempted: true,
    ...(c.local !== undefined ? { local: c.local } : {}),
    ...(c.remote !== undefined ? { remote: c.remote } : {}),
    ...(c.ancestor !== undefined ? { ancestor: c.ancestor } : {}),
  }));
}

/**
 * 统计「自动合并并入了几个变更点」：叶子级比较，双侧值不同且合并结果取到一侧即计 1。
 * 只统计对象叶子（数组按整体 1 个点），口径 = 用户能感知的「两边各自的改动都保住了」处数。
 */
function countMergePoints(local: unknown, remote: unknown, merged: unknown): number {
  if (isPlainObject(local) && isPlainObject(remote) && isPlainObject(merged)) {
    const keys = new Set<string>([...Object.keys(local), ...Object.keys(remote), ...Object.keys(merged)]);
    let n = 0;
    for (const k of keys) n += countMergePoints(local[k], remote[k], merged[k]);
    return n;
  }
  if (Array.isArray(local) || Array.isArray(remote) || Array.isArray(merged)) {
    return deepEqual(local, remote) ? 0 : 1;
  }
  return deepEqual(local, remote) ? 0 : 1;
}

/**
 * FilesSection 精细合并的可选项。
 */
export interface GranularFilesMergeOptions {
  /**
   * 禁止三方合并（内容寻址分区 attachments 用，计划 D6）：同一 relativePath 的两份不同字节
   * **直接判冲突**，绝不调 `mergeBytesThreeWay`。
   *
   * 为什么不是「先尝试合并、失败再冲突」：attachments 的 relativePath 里嵌着 sha256，同一路径
   * 出现**两份不同字节**本身就说明其中一份已损坏（或有人在远端手改过）。行级三方合并只会把
   * 「损坏」缝合成一份看起来正常的新字节，而附件是不可重建的原始素材（图片/PDF/录音），
   * 静默缝合比硬失败危险得多。故为真时连尝试都不做，`autoMergeAttempted` 如实报 false。
   */
  noThreeWay?: boolean;
}

/**
 * FilesSection 精细合并：按 relativePath 逐文件三方合并。
 *  - 双侧都改且内容不同 → 先尝试行级三方合并（文本/JSON）；成功并入，失败留冲突（reason 如实）；
 *  - 只有一侧改 → 采纳改动侧；
 *  - 一侧删、另一侧改/新增 → modify-delete / delete-modify 冲突（绝不直接删数据）；
 *  - 一侧删、另一侧未改 → 跟随删除。
 */
function mergeFilesSectionGranular(
  local: FilesSection,
  remote: FilesSection,
  ancestor: FilesSection | undefined,
  opts: GranularFilesMergeOptions = {},
): { merged: FilesSection; conflicts: MergeConflict[]; mergePoints: number } {
  const lMap = new Map<string, Uint8Array>();
  for (const f of local.files) lMap.set(f.relativePath, f.data);
  const rMap = new Map<string, Uint8Array>();
  for (const f of remote.files) rMap.set(f.relativePath, f.data);
  const aMap = new Map<string, Uint8Array>();
  if (ancestor) for (const f of ancestor.files) aMap.set(f.relativePath, f.data);

  const paths = new Set<string>([...lMap.keys(), ...rMap.keys(), ...aMap.keys()]);
  const mergedFiles: FilesSection['files'] = [];
  const conflicts: MergeConflict[] = [];
  let mergePoints = 0;
  const push = (relativePath: string, data: Uint8Array): void => {
    mergedFiles.push({ relativePath, data, contentHash: '' });
  };
  for (const path of [...paths].sort()) {
    const l = lMap.get(path);
    const r = rMap.get(path);
    const a = aMap.get(path);
    if (l !== undefined && r !== undefined) {
      if (bytesEqual(l, r)) { push(path, l); continue; }
      // 禁三方合并（计划 D6）：同路径两份不同字节直接判冲突，绝不缝合（见 GranularFilesMergeOptions）
      if (opts.noThreeWay === true) {
        conflicts.push({
          path,
          kind: 'file',
          reason: 'binary',
          autoMergeAttempted: false,
          local: l,
          remote: r,
          ancestor: a,
        });
        continue;
      }
      const lChanged = a === undefined || !bytesEqual(l, a);
      const rChanged = a === undefined || !bytesEqual(r, a);
      if (lChanged && rChanged) {
        const attempt = mergeBytesThreeWay(a, l, r);
        if (attempt.ok && attempt.merged !== undefined) {
          push(path, attempt.merged);
          mergePoints += 1;
          continue;
        }
        conflicts.push({
          path,
          kind: 'file',
          reason: attempt.kind === 'binary' || attempt.kind === 'too-large'
            ? (attempt.kind === 'binary' ? 'binary' : 'too-large')
            : 'both-modified',
          autoMergeAttempted: true,
          local: l,
          remote: r,
          ancestor: a,
        });
        continue;
      }
      if (lChanged) { push(path, l); mergePoints += 1; continue; }
      if (rChanged) { push(path, r); mergePoints += 1; continue; }
      push(path, l);
      continue;
    }
    if (l !== undefined && r === undefined) {
      const aExists = a !== undefined;
      if (aExists && bytesEqual(l, a)) continue; // 本地未改、远端删 → 跟随删除
      if (!aExists) { push(path, l); mergePoints += 1; continue; } // 纯本地新增
      conflicts.push({ path, kind: 'file', reason: 'modify-delete', local: l, remote: undefined, ancestor: a });
      continue;
    }
    if (l === undefined && r !== undefined) {
      const aExists = a !== undefined;
      if (aExists && bytesEqual(r, a)) continue; // 远端未改、本地删 → 跟随删除
      if (!aExists) { push(path, r); mergePoints += 1; continue; } // 纯远端新增
      conflicts.push({ path, kind: 'file', reason: 'delete-modify', local: undefined, remote: r, ancestor: a });
      continue;
    }
    // 双侧都删（或仅祖先有）：跟随删除，不产生动作。
  }
  return { merged: { version: 1, files: mergedFiles }, conflicts, mergePoints };
}

/**
 * 分区专属的记录级合并钩子（issue #127）。
 *
 * 缺省 = 走下面的通用 JSON / 文件合并。当前只有 workspaces：它的 `sessionIds` 必须取并集
 * （通用 JSON 合并对数组一律判冲突 —— 两侧各自挂过会话就永远冲突，且裁决任一侧都会丢另一侧的
 * 会话归属）。钩子返回 undefined = 形状不认识，仍交回通用路径（畸形数据由形状闸门拒绝）。
 */
const GRANULAR_MERGES: Partial<Record<SectionId, GranularMerger>> = {
  workspaces: mergeWorkspacesSection,
  // plugins（issue #132）：plugins 是**数组**，通用 JSON 合并对「两侧各自改过」一律判冲突 ——
  // 本机装了 Y、远端删了 X 就会整分区冲突，X 永远删不掉、Y 也永远同步不出去。
  // 钩子按包名做三方逐条判定（本地新增保留 / 远端删除跟随 / 版本冲突交人工）。
  plugins: mergePluginsSection,
};

/** 单分区三方合并（决策链见文件头注释）。 */
function mergeSectionTriple(
  id: SectionId,
  lData: SectionData | undefined,
  rData: SectionData | undefined,
  aData: SectionData | undefined,
  h: TripleHashes,
  hooks: GranularMergeHooks,
): MergeSectionResult {
  // ⓪ 形状闸门（先于一切取舍）：远端载荷来自不可信输入（解析层只保证整体是合法 JSON，
  //    不保证每个分区的值形状正确）。值形状不对时**绝不原样采用** —— 那等于把畸形数据
  //    写进本机配置；一律按 conflict(reason='format') 交用户裁决。
  if (lData !== undefined && !isPlainObject(lData)) {
    return {
      id,
      decision: 'conflict',
      conflicts: [{ path: '$', kind: 'key', reason: 'format', autoMergeAttempted: false, local: lData, remote: rData, ancestor: aData }],
    };
  }
  if (rData !== undefined && !isPlainObject(rData)) {
    return {
      id,
      decision: 'conflict',
      conflicts: [{ path: '$', kind: 'key', reason: 'format', autoMergeAttempted: false, local: lData, remote: rData, ancestor: aData }],
    };
  }
  // ⓠ 内容寻址分区（计划 D3/D6）：attachments 的载荷键就是内容本身（relativePath 里嵌 sha256），
  //    因此语义只有一条 —— **按 relativePath 逐文件并集**：不参与三方合并、不传播删除
  //    （缺侧按空集，缺失不是删除语义）、祖先不参与。
  //    位置必须在 ⓪ 形状闸门之后、①/② 之前：①/② 是「远端缺 ⇒ 冲突 / 本地缺 ⇒ useRemote」的
  //    非对称语义，与并集语义相反；③' 的 granular 钩子只登记 workspaces/plugins，落到后面的
  //    files 分支又会先撞 ③ 的 no-ancestor 闸门（attachments 常态无祖先）⇒ 首轮同步就整分区冲突。
  if (CONTENT_ADDRESSED_SECTIONS.has(id)) {
    // 1) 双侧字节相同（= 路径集合相同且逐文件字节相同；hashSection 不含 contentHash / 顺序）→ skip
    if (h.local === h.remote) return { id, decision: 'skip', conflicts: [] };
    // 1b) 双缺 ⇒ skip，不进形态闸门。它与 1) 在当前实现下等价（两侧都缺 ⇒ h.local === h.remote ===
    //     undefined），但那是**隐式**保护：形态闸门 `isFilesSectionData(lData ?? rData)` 对「两侧都缺」
    //     判 false，一旦哪天 1) 的判据放宽（例如改成只比在场侧），双缺会立刻变成 reason:'section'
    //     的整分区冲突。这里显式写出来，让「双缺不是冲突」由本行承担，不依赖上一行的巧合。
    if (lData === undefined && rData === undefined) return { id, decision: 'skip', conflicts: [] };
    /**
     * 分区形态不对 → 整分区冲突（与 ③ 的 reason:'section' 同形）。
     *
     * 事实核对（审计 AUD-S1 / 补充 2 / AUD-S5，实测而非推断）：这里要区分两种畸形，**别一概说「不抛」**。
     *  - 分区级畸形 `{version:2,files:'x'}`：**不抛**。`mergeFilesSectionGranular` 走
     *    `for (const f of section.files)`，字符串被按**字符**迭代出一条 `undefined → undefined` 的假条目，
     *    随后因两侧都取不到真字节被整体跳过 ⇒ 并集退化成「合法的那一侧」，畸形侧被**静默采纳**
     *    （本机缺 + 远端畸形 ⇒ useRemote 把畸形当合法载荷带进计划，直到下游 file-collection 才报错）。
     *  - 条目级畸形 `files:[null] / [{}] / [1] / [{relativePath:'a'}] / [{relativePath:'a',data:null}]`：
     *    **会抛** —— 但异常点在 `merge()` 的 `computeHashes`（→ `hashSection` 逐项解引用），
     *    比本函数早得多。所以条目级校验落在 `merge()` 入口（`hasMalformedFiles`），在这里加
     *    `isFilesSectionData` 拦不住它；本闸门只负责分区级形态。
     */
    const shapeConflict = (): MergeSectionResult => ({
      id,
      decision: 'conflict',
      conflicts: [{
        path: '$',
        kind: 'key',
        reason: 'section',
        autoMergeAttempted: false,
        local: lData,
        remote: rData,
        ancestor: undefined,
      }],
    });
    // 2) 两侧都在：先过形态闸门，再按 relativePath 并集；
    //    同路径两份不同字节直接冲突（noThreeWay，见 GranularFilesMergeOptions）
    if (lData !== undefined && rData !== undefined) {
      if (!isFilesSectionData(lData) || !isFilesSectionData(rData)) return shapeConflict();
      const { merged, conflicts, mergePoints } = mergeFilesSectionGranular(lData, rData, undefined, { noThreeWay: true });
      if (conflicts.length > 0) return { id, decision: 'conflict', conflicts };
      // 并集结果与某一侧逐字相同 → 如实报是哪一侧赢了（与 ③ 同口径，不谎称「合并」）
      const mh = hashSection(merged);
      if (mh === h.remote) return { id, decision: 'useRemote', merged, conflicts: [] };
      if (mh === h.local) return { id, decision: 'keepLocal', merged, conflicts: [] };
      return { id, decision: 'merge', merged, conflicts: [], autoMerged: mergePoints };
    }
    // 3) 一侧缺 → 缺侧按空集：本机有就 keepLocal、远端有就 useRemote。
    //    但「在场的那一侧」同样要过形态闸门（审计 AUD-S1）：否则「本机缺 + 远端畸形」会得到
    //    useRemote 且 merged 就是畸形数据，把坏载荷当成合法结果一路带到应用阶段。
    if (!isFilesSectionData(lData ?? rData)) return shapeConflict();
    //    四种返回都必须带 merged —— 引擎把「decision !== 'conflict' 但 merged 为 undefined」当
    //    pendingConflict（应用面丢掉这一侧），于是「本机有、远端缺」会静默丢附件。
    if (lData !== undefined) return { id, decision: 'keepLocal', merged: lData as SectionData, conflicts: [] };
    return { id, decision: 'useRemote', merged: rData as SectionData, conflicts: [] };
  }
  // ① 远端无该分区：本地未改 → 无变化；本地改了 → 冲突（不准把本地改动当垃圾丢掉）
  if (rData === undefined && lData !== undefined) {
    const lChanged = h.ancestor === undefined || h.local !== h.ancestor;
    if (!lChanged) return { id, decision: 'skip', conflicts: [] };
    return {
      id,
      decision: 'conflict',
      conflicts: [{
        path: '$',
        kind: 'key',
        reason: h.ancestor === undefined ? 'no-ancestor' : 'modify-delete',
        autoMergeAttempted: false,
        local: lData,
        remote: undefined,
        ancestor: aData,
      }],
    };
  }
  // ② 本地无该分区、远端有：远端未改 → 无变化；远端改了 → 采用远端（分区缺失不是删除语义，见文件头）
  if (lData === undefined && rData !== undefined) {
    const rChanged = h.ancestor === undefined || h.remote !== h.ancestor;
    if (!rChanged) return { id, decision: 'skip', conflicts: [] };
    return { id, decision: 'useRemote', merged: rData, conflicts: [] };
  }
  if (lData === undefined && rData === undefined) return { id, decision: 'skip', conflicts: [] };
  const local = lData as SectionData;
  const remote = rData as SectionData;
  if (h.local === h.remote) return { id, decision: 'skip', conflicts: [] };
  // 分区形态互换（一侧 FilesSection、一侧 JSON 分区）→ 早于 useRemote/keepLocal 判冲突：
  // 「远端改了、本地没改」不足以支撑把另一种形态的数据整分区写进本机（语义不同，采用必错）。
  if (isFilesSectionData(local) !== isFilesSectionData(remote)) {
    return {
      id,
      decision: 'conflict',
      conflicts: [{ path: '$', kind: 'key', reason: 'section', autoMergeAttempted: false, local, remote, ancestor: aData }],
    };
  }
  // ③' 分区专属记录级合并（**早于 ancestor 闸门**）：workspaces 的 sessionIds 是并集语义 ——
  //    没有祖先时也应并集（否则首轮同步就整分区冲突），字段取值分歧由钩子逐键如实报冲突。
  const granular = GRANULAR_MERGES[id];
  if (granular !== undefined) {
    const res = granular(local, remote, aData, hooks);
    if (res !== undefined) {
      if (res.conflicts.length > 0) return { id, decision: 'conflict', conflicts: res.conflicts };
      const merged = res.merged;
      const mh = hashSection(merged);
      if (mh === h.remote) return { id, decision: 'useRemote', merged, conflicts: [] };
      if (mh === h.local) return { id, decision: 'keepLocal', merged, conflicts: [] };
      return { id, decision: 'merge', merged, conflicts: [], autoMerged: res.mergePoints };
    }
  }
  if (h.ancestor === undefined) {
    return {
      id,
      decision: 'conflict',
      conflicts: [{ path: '$', kind: 'key', reason: 'no-ancestor', autoMergeAttempted: false, local, remote, ancestor: undefined }],
    };
  }
  if (h.local === h.ancestor) return { id, decision: 'useRemote', merged: remote, conflicts: [] };
  if (h.remote === h.ancestor) return { id, decision: 'keepLocal', merged: local, conflicts: [] };

  // ③ 双侧相对祖先都改 → 精细合并（形状与形态闸门已在 ⓪/前段通过）
  if (isFilesSectionData(local) && isFilesSectionData(remote)) {
    const aFiles = aData !== undefined && isFilesSectionData(aData) ? aData : undefined;
    const { merged, conflicts, mergePoints } = mergeFilesSectionGranular(local, remote, aFiles);
    if (conflicts.length === 0 && mergePoints > 0) {
      return { id, decision: 'merge', merged, conflicts: [], autoMerged: mergePoints };
    }
    if (conflicts.length === 0) {
      // 双侧都改但合并结果与某一侧逐字相同 → 如实报是哪一侧赢了（不谎称「合并」）
      const mh = hashSection(merged);
      if (mh === h.remote) return { id, decision: 'useRemote', merged, conflicts: [] };
      if (mh === h.local) return { id, decision: 'keepLocal', merged, conflicts: [] };
      return { id, decision: 'merge', merged, conflicts: [], autoMerged: 0 };
    }
    return { id, decision: 'conflict', conflicts };
  }
  if (isPlainObject(local) && isPlainObject(remote)) {
    const aJson = aData !== undefined && isPlainObject(aData) ? aData : undefined;
    const res = mergeJsonValues(aJson, local, remote);
    if (!res.ok || res.merged === undefined) {
      const conflicts = res.conflicts.length > 0
        ? fromTextConflicts(res.conflicts)
        : [{ path: '$', kind: 'key' as const, reason: 'format' as const, autoMergeAttempted: true, local, remote, ancestor: aData }];
      return { id, decision: 'conflict', conflicts };
    }
    const merged = res.merged as SectionData;
    if (res.conflicts.length === 0) {
      const mh = hashSection(merged);
      if (mh === h.remote) return { id, decision: 'useRemote', merged, conflicts: [] };
      if (mh === h.local) return { id, decision: 'keepLocal', merged, conflicts: [] };
      return { id, decision: 'merge', merged, conflicts: [], autoMerged: countMergePoints(local, remote, merged) };
    }
    return { id, decision: 'conflict', conflicts: fromTextConflicts(res.conflicts) };
  }
  // 类型不一致（一侧 FilesSection、一侧 JSON）或非对象 → 整分区冲突，交用户裁决
  return {
    id,
    decision: 'conflict',
    conflicts: [{ path: '$', kind: 'key', reason: 'section', autoMergeAttempted: false, local, remote, ancestor: aData }],
  };
}

/** 主入口：三方合并。纯函数，无副作用。 */
export function merge(
  local: Partial<Record<SectionId, SectionData>>,
  remote: Partial<Record<SectionId, SectionData>>,
  ancestor?: Partial<Record<SectionId, SectionData>>,
  hooks: GranularMergeHooks = {},
): MergePlan {
  const l = local as Record<string, SectionData>;
  const r = remote as Record<string, SectionData>;
  const a = ancestor as Record<string, SectionData> | undefined;
  const ids = unionSectionIds(l, r, a);
  // AUD-S5：条目级畸形必须在**计算哈希之前**拦下 —— hashSection 会逐项解引用 files[]
  // （sync-state.ts:181-185），畸形条目会让整轮合并抛 TypeError，冲突语义根本走不到。
  // 祖先侧畸形视为「无祖先」（本地缓存坏了不该阻塞同步，与 tryLoadAncestor 的降级一致）。
  const aClean: Record<string, SectionData> | undefined = a === undefined
    ? undefined
    : Object.fromEntries(Object.entries(a).filter(([, data]) => !hasMalformedFiles(data)));
  const malformed = new Set<SectionId>();
  for (const id of ids) {
    if (hasMalformedFiles(l[id]) || hasMalformedFiles(r[id])) malformed.add(id);
  }
  const hashes = computeHashes(l, r, aClean, ids.filter((id) => !malformed.has(id)));
  const results: MergeSectionResult[] = [];
  for (const id of ids) {
    if (malformed.has(id)) {
      // ADV-6：两侧是**同一份**畸形字节 ⇒ skip。否则同一份坏数据永久挂在待裁决面，
      // 用户没有任何可勾的选项能收敛（conflict 只能挑一侧，而两侧一模一样）。
      // 畸形载荷算不了 hashSection（那正是 AUD-S5 的抛点），因此这里直接按原始对象判等。
      if (r[id] !== undefined && deepEqual(l[id], r[id])) {
        results.push({ id, decision: 'skip', conflicts: [] });
        continue;
      }
      // 与 ⓪ 形状闸门同形：整分区冲突，且**不静默采纳任何一侧**（本机畸形同样不能 keepLocal）
      results.push({
        id,
        decision: 'conflict',
        conflicts: [{
          path: '$',
          kind: 'key',
          reason: 'section',
          autoMergeAttempted: false,
          local: l[id],
          remote: r[id],
          ancestor: aClean !== undefined ? aClean[id] : undefined,
        }],
      });
      continue;
    }
    results.push(mergeSectionTriple(id, l[id], r[id], aClean !== undefined ? aClean[id] : undefined, hashes.get(id)!, hooks));
  }
  return { sections: results };
}
