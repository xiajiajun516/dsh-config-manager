/**
 * issue #168：把源机 manifest 的 `fileSectionRedactions` 变成目标机**看得懂的报告行**。
 *
 * 要解决的问题：同步下行时，被脱敏/被整文件排除的文件在目标机上与「源机本来就没有这个文件」
 * 字节级完全一致（前者是空的，后者不存在）。唯一能把两者分开的事实就是这份清单 ——
 * 它此前在类型契约（`ManifestSummary`）、`manifestSummaryFrom` 投影、落地临时快照与本地祖先副本
 * 重建处长链丢失（定位见 `file-section-redaction-report.test.ts` 的探针），于是目标机只能看到
 * 「文件没了 / 空了」。
 *
 * 三条不可让步的口径：
 * 1. **未知 ≠ 没有**。清单缺失有三种来源（旧快照 / 加密快照 / 形状不认识），一律落「未知」：
 *    不出行、不猜、不写成「源机没脱敏过任何文件」。加密快照尤其不能猜 ——
 *    `docs/contracts/bundle-format-v1.md` 明令加密快照不写该字段（manifest 是明文，
 *    列出文件名本身就等于泄露「哪些文件带凭据」）。
 * 2. **只报源机说过的话**。清单里没有的路径绝不补充说明，动作未知的条目不猜动作。
 * 3. **坏值不崩、不虚报**。非数组 / 缺 path / 动作不认识 → 该条丢弃，其余照报；
 *    整个清单形状不认识 → 落「未知」。
 *
 * 纯函数：零 fs、零网络、零时钟，`msg` 由调用方注入（复用 `src/sync/messages.ts:133-134`
 * 的两条既有键，不新增硬编码文案）。
 */
import type { MsgFunc } from '../core/messages.ts';

/**
 * 清单的三种状态。分成三档而不是「有/没有」两档，是因为「没读到」与「读到空」必须能自证：
 * - `unknown`：字段缺失或形状不认识（旧快照 / 加密快照 / 坏值）→ **不出行**；
 * - `empty`：确实读到 `[]`（源机声明本次没脱敏任何文件，生产端 `exporter.ts:633` 只在非空时写，
 *   所以正常不会出现，出现了也照实说「没有」而不是「未知」）；
 * - `recorded`：读到了条目（逐条出行）。
 */
export type FileSectionRedactionState = 'unknown' | 'empty' | 'recorded';

/** 判定清单状态：形状不认识一律 `unknown`（宁可未知，也不拿半条事实冒充全量）。 */
export function fileSectionRedactionState(raw: unknown): FileSectionRedactionState {
  if (!Array.isArray(raw)) return 'unknown';
  return raw.length === 0 ? 'empty' : 'recorded';
}

/** 一条能用的事实行（`section`/`path` 必填，`action` 只认两值）。 */
interface RedactionRow {
  section: string;
  path: string;
  action: 'redacted' | 'excluded';
  reason: string;
}

/**
 * 单条归一化：坏条目返回 undefined（调用方丢弃）。
 *
 * 为什么不给缺字段的值补默认：补出来的 `section`/`path` 会指向一个**可能不存在的位置**，
 * 那比不报更糟 —— 用户按报告去核对会一无所获。`excluded` 缺原因码时用机器码占位 `unknown`
 * （文案里明说「原因码：unknown」，不伪造成 `credentials-file` 之类具体原因）。
 */
function normalizeRow(raw: unknown): RedactionRow | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as { section?: unknown; path?: unknown; action?: unknown; reason?: unknown };
  if (typeof rec.section !== 'string' || rec.section === '') return undefined;
  if (typeof rec.path !== 'string' || rec.path === '') return undefined;
  if (rec.action !== 'redacted' && rec.action !== 'excluded') return undefined;
  const reason = typeof rec.reason === 'string' && rec.reason !== '' ? rec.reason : 'unknown';
  return { section: rec.section, path: rec.path, action: rec.action, reason };
}

/**
 * 生成报告行。
 *
 * @returns `undefined` = **未知**（清单缺失或形状不认识）→ 调用方**不要**出行，也不要把「未知」
 *          渲染成「没有脱敏」；数组 = 已知（可能是空数组：读到的是空清单）。
 *
 * 行序即清单原序（源机写入顺序，见 `exporter.ts:403-406`），不做重排或去重 —— 报告要能反查原清单。
 */
export function reportFileSectionRedactions(raw: unknown, msg: MsgFunc): string[] | undefined {
  const state = fileSectionRedactionState(raw);
  if (state === 'unknown') return undefined;
  const rows = (raw as unknown[]).map(normalizeRow).filter((r): r is RedactionRow => r !== undefined);
  return rows.map((row) =>
    row.action === 'redacted'
      ? msg('sync.fileSectionSecretRedacted', { section: row.section, path: row.path })
      : msg('sync.fileSectionSecretExcluded', { section: row.section, path: row.path, reason: row.reason }),
  );
}
