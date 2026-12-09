/**
 * 「数据没进备份」的三条**可动作**提示（P1-12）的渲染层。
 *
 * 分工（与 core 的边界）：
 *  - core 只提供**事实**：`DataDirHint`（kind / plugin / area / field / envVar / target / value，
 *    见 `core/types.ts`），挂在 `ExportSection.hints` 上；
 *  - 本模块只做「事实 → 字典键 + 参数」，句子一律来自 `ui/i18n/i18n.ts`。
 *
 * 三条硬判据（计划 §7.2 P1-12）：
 *  1. **不出现裸枚举**：`notAuthorized` / `not-allowed` / `forbidden` / `droppedRule` 这些机器码
 *     一个都不许进用户视野 —— 所以这里从不把 `kind` 拼进句子，只用来选字典键；
 *  2. **可动作**：每条都要点出用户下一步改什么（字段名 / 开关名 / 环境变量名），不是「出错了」；
 *  3. **只说能改变决定的事**：`hints` 缺失或为空 ⇒ **零输出**。没有结构化事实时宁可什么都不显示，
 *     也不退化成一条泛泛的说明（「只留能改变用户决定的信息」）。
 *
 * 为什么不在这里判断「有没有问题」：判据在适配器（它们才知道声明解析到哪儿、哪个键被丢）。
 * 这里只负责把已判定的事实讲成用户能照着做的一句话。
 */
import type { DataDirHint } from '../../core/types.ts';
import type { UiTextKey, UiT } from '../i18n/i18n.ts';

/** 每个 kind 最多逐条列多少句（其余折叠成一条计数；与其它报告档位的截断口径一致） */
export const MAX_HINT_LINES = 5;

/** kind → 句子模板键（顺序即渲染顺序：先「你写坏了」，再「位置被改了」，最后「没授权」） */
const KIND_ORDER: readonly { kind: DataDirHint['kind']; key: UiTextKey }[] = [
  { kind: 'droppedRule', key: 'hint.dataDir.droppedRule' },
  { kind: 'envOverride', key: 'hint.dataDir.envOverride' },
  { kind: 'notAuthorized', key: 'hint.dataDir.notAuthorized' },
];

/** 缺字段时的占位：不写「undefined」，也不编一个假值 */
const DASH = '—';

function param(hint: DataDirHint): Record<string, string> {
  return {
    plugin: hint.plugin,
    area: hint.area ?? hint.plugin,
    // 用户要改的字段：适配器没给就退回「声明」这个通用指代，绝不把 kind 拼进句子
    field: hint.field ?? DASH,
    envVar: hint.envVar ?? DASH,
    target: hint.target ?? DASH,
    value: hint.value ?? DASH,
  };
}

/** 同一条事实被多个来源重复上报时只讲一次（同 kind 同参数即重复） */
function dedupe(hints: readonly DataDirHint[]): DataDirHint[] {
  const seen = new Set<string>();
  const out: DataDirHint[] = [];
  for (const hint of hints) {
    const key = [
      hint.kind, hint.plugin, hint.area ?? '', hint.field ?? '', hint.envVar ?? '', hint.target ?? '', hint.value ?? '',
    ].join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hint);
  }
  return out;
}

/**
 * 把结构化原因渲染成用户可读的句子。
 *
 * @param hints `ExportSection.hints`（可能缺省 —— 旧宿主 / 生产端未接）
 * @returns 逐条句子；`hints` 缺失或为空时返回**空数组**（调用方据此整块不渲染）
 */
export function renderDataDirHints(hints: readonly DataDirHint[] | undefined, t: UiT): string[] {
  if (hints === undefined || hints.length === 0) return [];
  const unique = dedupe(hints);
  const lines: string[] = [];
  for (const { kind, key } of KIND_ORDER) {
    const same = unique.filter((hint) => hint.kind === kind);
    if (same.length === 0) continue;
    for (const hint of same.slice(0, MAX_HINT_LINES)) lines.push(t(key, param(hint)));
    if (same.length > MAX_HINT_LINES) {
      lines.push(t('hint.dataDir.more', { count: String(same.length - MAX_HINT_LINES) }));
    }
  }
  return lines;
}
