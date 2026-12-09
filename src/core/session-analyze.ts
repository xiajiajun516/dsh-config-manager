/**
 * 分析期的会话体检：格式版本探针、逐条比对、解析结果告警 —— 从 analyzer.ts 下沉。
 * （计划项标记不在这里：它只写展示字段、属于计划期，见 core/session-verdict-plan.ts。）
 *
 * 为什么独立成模块：analyzer 越过体量棘轮（tests/file-size-ratchet.test.ts），而这些函数的
 * 依赖全部由入参给出（探针、适配器表、文案函数、本机支持版本），搬出来不改变任何调用点的
 * 语义，也不新增对外契约。**判定口径仍只有一处**：纯比对算法在 core/session-compare.ts。
 */
import type { FilesSection, SectionId } from '../schema/types.ts';
import { attachmentIdOfRelPath } from '../utils/attachment-refs.ts';
import { scanZstdFrames } from '../utils/zstd-frame.ts';
import type { MsgFunc } from './messages.ts';
import { overwriteExposure } from './session-compare.ts';
import { isSessionLogFileName } from './session-select.ts';
import type {
  ConfigAdapter, HostContext, SessionCompareSummary, SessionFormatProbeResult,
} from './types.ts';

/** 会话格式体检的「已落定」结果（探针 + 本机支持版本；不可判定时整体缺省）。 */
export interface ResolvedSessionFormats {
  target: number;
  unreadable: { unitId: string; version: number }[];
  /** 本次体检真正看过的会话条数（解出 header 的 + 解不出的） */
  examined: number;
  /** 因抽样上限未检查的会话条数 */
  skipped: number;
}

/**
 * 会话格式体检（探针注入：core 不解析会话格式）。
 *
 * 「包里的版本 > 本机支持的版本」告警；本机版本解析不到时**不猜**（宁可不报，也不谎报兼容）。
 * 不可判定（无探针 / 无 sessions / 本机版本解析不到 / 探针抛错）一律返回 null。
 */
export function resolveSessionFormats(
  sections: Map<SectionId, unknown>,
  probe: ((files: readonly { relativePath: string; data: Uint8Array }[]) => SessionFormatProbeResult) | undefined,
  target: number | undefined,
): ResolvedSessionFormats | null {
  if (probe === undefined || !sections.has('sessions')) return null;
  if (target === undefined) return null;
  const rows = (sections.get('sessions') as { files?: unknown } | undefined)?.files;
  if (!Array.isArray(rows)) return null;
  const files: { relativePath: string; data: Uint8Array }[] = [];
  for (const row of rows) {
    const item = row as { relativePath?: unknown; data?: unknown };
    if (typeof item.relativePath === 'string' && item.data instanceof Uint8Array) {
      files.push({ relativePath: item.relativePath, data: item.data });
    }
  }
  try {
    const probed = probe(files);
    // 只有明确「版本更高」才算读不了；units 缺省（旧探针实现）时退化为空数组（不猜单元）。
    return {
      target,
      unreadable: (probed.units ?? []).filter((unit) => unit.version > target),
      examined: probed.sampled + probed.unreadable,
      skipped: probed.skipped,
    };
  } catch {
    // 体检失败绝不拖垮分析，也绝不因此宣称兼容（本条静默，另有导出报告可核对）。
    return null;
  }
}

export function sessionFormatWarnings(result: ResolvedSessionFormats | null, msg: MsgFunc): string[] {
  if (result === null) return [];
  const target = result.target;
  const newer = result.unreadable.map((unit) => unit.version);
  if (newer.length === 0) return [];
  const warnings = [msg('import.sessionsFormatUnsupported', {
    count: String(newer.length),
    newer: String(Math.max(...newer)),
    target: String(target),
  })];
  if (result.skipped > 0) {
    warnings.push(msg('import.sessionsFormatSampled', {
      sampled: String(result.examined),
      skipped: String(result.skipped),
    }));
  }
  return warnings;
}

/**
 * 会话逐条比对（包内同名会话 vs **本机**）—— 与格式体检一样**每份归档只跑一次**。
 *
 * 为什么由 sessions adapter 执行而不是这里：解会话日志要用 zstd 帧与首帧能力，那是会话字节
 * 工具（core 不 import 它）；纯比对算法在 core/session-compare.ts。此处只负责「找到适配器、
 * 调一次、再补上附件缺口」。
 *
 * 附件缺口是**纯包内判定**（包内会话引用到的 id ∩ 包内实际带上的附件对象），因此不读本机、
 * 也不会因为本机文件被用户删了而误报：它回答的是「按这个包恢复，哪些图会缺」。
 */
export async function resolveSessionCompare(
  sections: Map<SectionId, unknown>,
  adapters: readonly ConfigAdapter[],
  ctx: HostContext,
  externalEntries?: ReadonlyMap<string, { path: string; size: number }>,
): Promise<SessionCompareSummary | null> {
  if (!sections.has('sessions')) return null;
  const data = sections.get('sessions') as { files?: unknown } | undefined;
  if (data === undefined || !Array.isArray(data.files) || data.files.length === 0) return null;
  const adapter = adapters.find(
    (candidate) => candidate.id === 'sessions' && typeof candidate.compareSessions === 'function',
  );
  if (adapter?.compareSessions === undefined) return null;
  let summary: SessionCompareSummary | null;
  try {
    summary = await adapter.compareSessions(ctx, data as never, externalEntries);
  } catch {
    // 比对失败绝不拖垮分析，也绝不因此宣称「无差异」（本条静默）
    return null;
  }
  if (summary === null) return null;
  const present = new Set<string>();
  const attachments = sections.get('attachments') as { files?: unknown } | undefined;
  if (attachments !== undefined && Array.isArray(attachments.files)) {
    for (const row of attachments.files) {
      const rel = (row as { relativePath?: unknown }).relativePath;
      if (typeof rel !== 'string') continue;
      const id = attachmentIdOfRelPath(rel);
      if (id !== null) present.add(id);
    }
  }
  const missing = summary.attachmentsMissing.filter((id) => !present.has(id));
  return { ...summary, attachmentsMissing: missing };
}

/**
 * 逐条比对的告警（只在**真会丢东西**时说话）：
 *  - 本机比包内多内容 → 「导入会覆盖掉本机 N 条消息」（这是本功能存在的理由）；
 *  - 引用了包内没有的附件 → 恢复后图会缺；
 *  - 预算截断 → 「另有 N 条未比对」（绝不让用户以为全都比过了）。
 */
export function sessionCompareWarnings(result: SessionCompareSummary | null, msg: MsgFunc): string[] {
  if (result === null) return [];
  const warnings: string[] = [];
  const exposure = overwriteExposure(result.rows);
  if (exposure.units > 0) {
    warnings.push(msg('import.sessionOverwrite', {
      units: String(exposure.units),
      events: String(exposure.events),
      total: String(result.rows.length),
    }));
  }
  if (result.attachmentsMissing.length > 0) {
    warnings.push(msg('import.sessionAttachmentsMissing', {
      count: String(result.attachmentsMissing.length),
      ids: result.attachmentsMissing.slice(0, 3).map((id) => id.slice(0, 19)).join(', '),
    }));
  }
  if (result.skipped > 0) {
    warnings.push(msg('import.sessionCompareSampled', {
      sampled: String(result.rows.length),
      skipped: String(result.skipped),
    }));
  }
  return warnings;
}

/** 撕裂告警里最多点名的单元数；其余折成 `(+ N)` 后缀（清单不为 0 长，但不撑爆一行）。 */
const TORN_TAIL_UNITS_SHOWN = 3;

/** 单元名展示白名单：只留 `[A-Za-z0-9._-]`，其余（换行、制表、分隔符等）一律折成 `_`。 */
const UNIT_LABEL_UNSAFE = /[^A-Za-z0-9._-]/g;

/**
 * 把 `relativePath` 的前两段变成**可展示**的单元名。
 *
 * 为什么不直接拼：包内路径是不可信输入（ZIP 一律视为不可信），`../../session.jsonl.zstd`
 * 这类穿越段、行名里塞 `\n` 的条目一旦原样进文案，会污染告警（凭空多一行，或让人以为真越界了）。
 * 展示层只需要「认得出是哪个单元」，所以按白名单折叠，不做任何还原。
 */
function unitLabel(rel: string): string {
  return rel
    .split('/')
    .slice(0, 2)
    .map((segment) => {
      const cleaned = segment.replace(UNIT_LABEL_UNSAFE, '_');
      // 纯点号段（`.`/`..`/`...`）折完仍是点号串：它们是路径语义不是单元名，整段替换掉，
      // 否则文案里会冒出 `会话：../..`。
      if (cleaned === '' || /^\.+$/.test(cleaned)) return '_';
      return cleaned;
    })
    .join('/');
}

/**
 * 导入侧的**撕裂可见性**：包内会话日志末帧不完整时给一条告警，否则 `null`。
 *
 * 为什么必须有：导出瞬间仍在追加的日志（以及被传输截断的日志）末尾会留半帧；仓库读取侧
 * （`readSessionLogShapeFromBytes` / DSH 自己）会**静默**截到最后一个完整帧 —— 于是那一帧里
 * 的消息在对面机器上永久消失。导出侧已有 `guardTornSessionLogs` 兜底，导入侧只在包外
 * （别的机器/旧版本导出的包）才可能见到撕裂，所以判断放在分析期、且只报事实不猜内容。
 *
 * 为什么用 `scanZstdFrames` 而不是 `readSessionLogShapeFromBytes`：
 *  - 成本：前者只走帧头 + 块头（O(帧数)），后者对健康日志**全帧解压 + 逐行 JSON.parse**
 *    （O(明文字节)，20 MB 级日志在 analyzeImport 里是秒级）。
 *  - 可用性：后者在没有 zstd 运行时返回 `unavailable`，会让整轮判定静默失效；前者是纯 JS
 *    的帧遍历，不依赖运行时。
 *  - 语义足够：本函数只需要「末帧是否完结」，不需要事件形状。
 *
 * 未检查项（计入 `unchecked`，三条成因各自独立判定、互不吞并）：
 *  - 外部条目（超限落盘，`file.data` 为空，字节在 `externalEntries` 指的文件里）；
 *  - 少于一个 zstd 魔数（`data.byteLength < 4`）：连容器都不成立 —— `scanZstdFrames` 对 0 字节
 *    返回空帧表（不抛）、对 1..3 字节返回 `tornStart = 0`，两个方向都会误判，故在调用前拦住；
 *  - 帧头不合法抛错的条目（魔数/保留位/保留块类型不合法，含 4+ 字节的明文 `session.jsonl`：
 *    有内容但没有帧结构 ⇒ 无法判定，不能当成「没撕裂」）。
 *
 * 三条都只加 `unchecked` 计数、不各自造文案：用户需要知道的是「有几条我没能检查」，
 * 而不是内部成因分类。
 *
 * 嵌套在 `session-analyze.ts` 而不是新建模块：它和同目录的 `sessionFormatWarnings` /
 * `sessionCompareWarnings` 是同一份「分析期会话告警」职责，入参同形（分区 + 外部条目 + msg）。
 *
 * @param section 包内 `sessions` 分区（形状已由调用点窄化；`undefined` = 包内没有该分区）
 * @param externalEntries 超限落盘条目表（key 与 `file.relativePath` 同口径）
 * @param msg 文案函数（zh/en 各一条）：`import.sessionTornTail` 撕裂本体、
 *   `import.sessionTornTailUncheckedSuffix` 混合场景的未检查尾句（仅 `unchecked > 0` 才拼）、
 *   `import.sessionTornTailUnchecked` 只有未检查项时的独立句；见 `messages.ts`
 */
export function sessionTornTailWarning(
  section: FilesSection | undefined,
  externalEntries: ReadonlyMap<string, unknown> | undefined,
  msg: MsgFunc,
): string | null {
  const files = section?.files;
  if (!Array.isArray(files) || files.length === 0) return null;
  let tornFiles = 0;
  let unchecked = 0;
  const units = new Set<string>();
  for (const file of files) {
    // 分区里的相对路径可能来自 Windows 侧（反斜杠），与导出侧同一口径先折成 POSIX（`toPosixRel`，
    // 见 src/adapters/sessions/sessions.ts:626）；不折就会把 `--proj--\s1\session.jsonl.zstd` 静默漏判。
    // `/\\/g` 替换对已是 POSIX 的路径是幂等的（不含反斜杠 ⇒ 一个字符都不动），重复调用结果不变。
    const rel = file.relativePath.replace(/\\/g, '/');
    if (!isSessionLogFileName(rel.split('/').pop() ?? '')) continue;
    // 注意：这里必须用**未归一的原值**查表 —— `externalEntries` 的 key 是抽取阶段原样写入的
    // `target.rel`（analyzer-integrity.ts:350），把归一后的值拿来查会把超限条目误判成「可读字节」。
    if (externalEntries?.get(file.relativePath) !== undefined) {
      unchecked += 1;
      continue;
    }
    // 少于一个 zstd 魔数（4 字节）⇒ 连容器都不成立：`scanZstdFrames` 对 0 字节返回空帧表（不抛，
    // 会被当成健康）、对 1..3 字节返回 `tornStart = 0`（会把「根本不是 zstd」说成「帧尾被截」）。
    // 两个方向都是误判，所以在这里归入未检查，不猜成因、不新增文案。
    if (file.data.byteLength < 4) {
      unchecked += 1;
      continue;
    }
    let torn = false;
    try {
      torn = scanZstdFrames(file.data).tornStart !== undefined;
    } catch {
      unchecked += 1;
      continue;
    }
    if (!torn) continue;
    tornFiles += 1;
    units.add(unitLabel(rel));
  }
  // 干净包（无撕裂、无未检查）⇒ 零告警：正常导出不该多出一行噪音。
  if (tornFiles === 0 && unchecked === 0) return null;
  // 只有未检查项时**不得**借用撕裂模板：那会在 count=0 的情况下断言「末尾帧不完整」。
  if (tornFiles === 0) {
    return msg('import.sessionTornTailUnchecked', { unchecked: String(unchecked) });
  }
  const names = [...units];
  const listed = names.slice(0, TORN_TAIL_UNITS_SHOWN).join(', ');
  const unitsText = names.length > TORN_TAIL_UNITS_SHOWN
    ? `${listed} (+ ${String(names.length - TORN_TAIL_UNITS_SHOWN)})`
    : listed;
  const tornText = msg('import.sessionTornTail', {
    count: String(names.length),
    files: String(tornFiles),
    units: unitsText,
  });
  // 未检查项是**另一件事**，且只有真的存在时才说：否则每次撕裂都会拖一句「另有 0 条…」（纯噪音，
  // 还会和 import.sessionTornTailUnchecked 形成同一事实的第二种措辞）。
  if (unchecked === 0) return tornText;
  return tornText + msg('import.sessionTornTailUncheckedSuffix', { unchecked: String(unchecked) });
}


