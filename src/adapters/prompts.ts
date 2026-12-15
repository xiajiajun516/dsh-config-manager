/**
 * prompts 分区 adapter（设计 §3.3/§1.2）：
 * 数据源 = 组合 patch config 中的 systemPrompt persona / plan-mode section（研究报告 §2.2：
 * DSH 无独立 prompt/rules 文件，persona 与 plan-mode 均经 patch config 注入）。
 *
 * v1 策略（诚实降级）：
 *  - 目标存在同 lineId 行 → 同内容 Skip / 不同 Conflict（更新该行 config）；
 *  - 目标无该行但存在同名 prompt → Conflict（更新其所在行）；
 *  - 均不存在 → Warning（不编造行名自动创建，提示手动配置）。
 * rules/commands 无独立存储（研究报告 §2.2），不实现。
 *
 * issue #71：数据源与 mcp 分区同因 —— patch 有 home 层与 profile 层两层，此前只读 home 层，
 * 于是写进 profile 层的 systemPrompt / planMode 在备份里全部丢失。现在两层都读、写回原层。
 */
import { isDeepStrictEqual } from 'node:util';
import { msgOf, zhMsg } from '../core/messages.ts';
import type { MsgFunc } from '../core/messages.ts';
// t6：注册 adapters 域追加目录（本模块只消费注入的 msg，故只引它的注册副作用）。
import './messages.ts';
import type { PromptEntry } from '../schema/types.ts';
import type {
  ApplyResult, ClearLocalResult, ConfigAdapter, ExportOptions, ExportSection, ExportUnit, HostContext,
  ImportContext, PatchChange, PlanItem, ValidationResult,
} from '../core/types.ts';
import { locatePatchLineLayer, patchLayerRels, readEffectivePatchLines, resolveWriteLayer } from '../core/patch-layers.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import { validateJsonSection } from './json-section.ts';
import { entryByteSize, filterByUnits } from './units.ts';

/** 导出记录：PromptEntry 之外记录来源行名与所在层（导入重建 / 写回定位用） */
export interface PromptExportEntry extends PromptEntry {
  sourceLineName?: string;
  /**
   * 来源 patch 层（相对 homeDir 的 POSIX 路径；见 core/patch-layers.ts）。
   * 缺省 = 用户层（旧备份包没有该字段 → 按旧行为写回 home 层）。
   */
  sourceFile?: string;
}

export interface PromptsExportSection { version: 1; prompts: PromptExportEntry[]; }

/**
 * 从 patch 行 config 中提取 prompt 条目（systemPrompt.persona / planMode.sections[].text）。
 *
 * 行对象可带 `file`（层身份）：带上时逐条目记录 `sourceFile`，导入写回落回原层。
 */
export function extractPrompts(lines: { lineId: string; raw: unknown; file?: string }[]): PromptExportEntry[] {
  const prompts: PromptExportEntry[] = [];
  for (const line of lines) {
    for (const entry of entriesOf(line.raw)) {
      const config = entry.config;
      if (config === null || typeof config !== 'object') continue;
      const c = config as Record<string, unknown>;
      const sourceLineName = typeof entry.name === 'string' ? entry.name : undefined;

      const sp = c['systemPrompt'];
      if (typeof sp === 'string' && sp.trim() !== '') {
        prompts.push({ id: `prompt:${line.lineId}:persona`, name: `${line.lineId}:persona`, kind: 'systemPrompt', text: sp, sourceLineId: line.lineId, sourceLineName, ...(line.file !== undefined ? { sourceFile: line.file } : {}) });
      } else if (sp !== null && typeof sp === 'object' && typeof (sp as Record<string, unknown>)['persona'] === 'string') {
        const persona = (sp as Record<string, unknown>)['persona'] as string;
        if (persona.trim() !== '') {
          prompts.push({ id: `prompt:${line.lineId}:persona`, name: `${line.lineId}:persona`, kind: 'systemPrompt', text: persona, sourceLineId: line.lineId, sourceLineName, ...(line.file !== undefined ? { sourceFile: line.file } : {}) });
        }
      }

      const pm = c['planMode'];
      if (pm !== null && typeof pm === 'object' && Array.isArray((pm as Record<string, unknown>)['sections'])) {
        const sections = (pm as Record<string, unknown>)['sections'] as Record<string, unknown>[];
        for (const [i, s] of sections.entries()) {
          if (s === null || typeof s !== 'object' || typeof s['text'] !== 'string' || (s['text'] as string).trim() === '') continue;
          const name = typeof s['name'] === 'string' && s['name'] !== '' ? s['name'] : `${line.lineId}:section${i}`;
          prompts.push({ id: `prompt:${line.lineId}:${name}`, name, kind: 'planMode', text: s['text'] as string, sourceLineId: line.lineId, sourceLineName, ...(line.file !== undefined ? { sourceFile: line.file } : {}) });
        }
      }
    }
  }
  return prompts;
}

/** patch 行 → 可枚举 entry（兼容单行与 insert 块；与 mcp.ts 共用形态） */
function entriesOf(raw: unknown): { id?: unknown; name?: unknown; config?: unknown }[] {
  if (raw === null || typeof raw !== 'object') return [];
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj['insert'])) {
    return obj['insert']
      .filter((e): e is Record<string, unknown> => e !== null && typeof e === 'object')
      .map((e) => e as { id?: unknown; name?: unknown; config?: unknown });
  }
  if (obj['id'] !== undefined || obj['name'] !== undefined) {
    return [obj as { id?: unknown; name?: unknown; config?: unknown }];
  }
  return [];
}

/** 把 prompt 文本合并进目标行 config（systemPrompt.persona 或 planMode.sections） */
export function mergePromptIntoLine(raw: unknown, prompt: PromptExportEntry): Record<string, unknown> {
  const cloned = structuredClone(raw) as Record<string, unknown>;
  if (cloned['config'] === null || typeof cloned['config'] !== 'object') cloned['config'] = {};
  const config = cloned['config'] as Record<string, unknown>;
  if (prompt.kind === 'systemPrompt') {
    const sp = config['systemPrompt'];
    if (typeof sp === 'string') config['systemPrompt'] = { persona: sp };
    else if (sp === null || typeof sp !== 'object') config['systemPrompt'] = { persona: prompt.text };
    else (config['systemPrompt'] as Record<string, unknown>)['persona'] = prompt.text;
  } else {
    if (config['planMode'] === null || typeof config['planMode'] !== 'object') config['planMode'] = {};
    const pm = config['planMode'] as Record<string, unknown>;
    if (!Array.isArray(pm['sections'])) pm['sections'] = [];
    const sections = pm['sections'] as Record<string, unknown>[];
    const sec = sections.find((s) => s !== null && typeof s === 'object' && s['name'] === prompt.name);
    if (sec) sec['text'] = prompt.text;
    else sections.push({ name: prompt.name, text: prompt.text });
  }
  return cloned;
}

/** 由导出条目构造「重建行」raw（Create 导入用；行名取自来源行，缺失时用占位名） */
export function buildPromptLine(lineId: string, prompt: PromptExportEntry): Record<string, unknown> {
  const name = prompt.sourceLineName ?? 'dsh-config-manager';
  if (prompt.kind === 'planMode') {
    return { id: lineId, name, config: { planMode: { sections: [{ name: prompt.name, text: prompt.text }] } } };
  }
  return { id: lineId, name, config: { systemPrompt: { persona: prompt.text } } };
}

/** 从一行 patch raw（单行或 insert 块）里移除 prompt 专有配置键；无变化时返回原引用。 */
function stripPromptFields(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object') return raw;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj['insert'])) {
    let changed = false;
    const insert = (obj['insert'] as unknown[]).map((entry) => {
      if (entry === null || typeof entry !== 'object') return entry;
      const e = entry as Record<string, unknown>;
      const cfg = e['config'];
      if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) return entry;
      const c = cfg as Record<string, unknown>;
      if (!('systemPrompt' in c) && !('planMode' in c)) return entry;
      const nextConfig = { ...c };
      delete nextConfig['systemPrompt'];
      delete nextConfig['planMode'];
      changed = true;
      return { ...e, config: nextConfig };
    });
    return changed ? { ...obj, insert } : raw;
  }
  const cfg = obj['config'];
  if (cfg === null || typeof cfg !== 'object' || Array.isArray(cfg)) return raw;
  const c = cfg as Record<string, unknown>;
  if (!('systemPrompt' in c) && !('planMode' in c)) return raw;
  const nextConfig = { ...c };
  delete nextConfig['systemPrompt'];
  delete nextConfig['planMode'];
  return { ...obj, config: nextConfig };
}

export class PromptsAdapter implements ConfigAdapter<PromptsExportSection> {
  readonly id = 'prompts' as const;
  // 元数据唯一来源 = 注册表（t31）：不再与 ui/export-flow.ts 的导出目录各写一份
  readonly displayName = sectionMeta('prompts').displayName;
  readonly defaultIncluded = sectionMeta('prompts').defaultIncluded;
  readonly portability = sectionMeta('prompts').portability;

  async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<PromptsExportSection>> {
    const warnings: string[] = [];
    // issue #71：两层都读（home 层优先），否则 profile 层里的 persona / planMode 全部丢失
    const read = await readEffectivePatchLines(ctx.patchFile, ctx.profile);
    for (const f of read.failures) {
      warnings.push(msgOf(ctx)('adapter.patchReadFailedPrompts', { reason: `${f.file}: ${f.reason}` }));
    }
    // 条目级白名单：未勾选的 persona / plan-mode section 不进包
    const prompts = filterByUnits(extractPrompts(read.lines), options.includeItems?.[this.id], (p) => this.unitId(p));
    return {
      sectionId: 'prompts',
      data: { version: 1, prompts },
      counts: { prompts: prompts.length },
      warnings,
    };
  }

  /** 单元 id：`prompts:<条目 id>`（条目 id 已含来源行与 persona/section 名，天然唯一） */
  private unitId(prompt: PromptExportEntry): string {
    return this.id + ':' + prompt.id;
  }

  /** 条目级单元清单（零 I/O）；label = 条目名，detail = 类型（数据，不是 UI 文案） */
  listUnits(section: ExportSection<PromptsExportSection>): ExportUnit[] {
    return (section.data.prompts ?? []).map((p) => ({
      id: this.unitId(p),
      label: p.name,
      detail: p.kind,
      sizeBytes: entryByteSize(p),
    }));
  }

  async analyzeImport(data: PromptsExportSection, ctx: ImportContext): Promise<PlanItem[]> {
    const msg = ctx.msg;
    const items: PlanItem[] = [];
    // issue #71：目标行跨两层；同一 lineId 只保留优先级最高的一层（与 DSH 合并序一致）
    const targetLines = (await readEffectivePatchLines(ctx.target.patchFile, ctx.target.profile)).lines;
    const targetPrompts = extractPrompts(targetLines);
    for (const p of data.prompts) {
      const id = p.id;
      const sameName = targetPrompts.find((t) => t.name === p.name);
      const targetLine = targetLines.find((l) => l.lineId === p.sourceLineId);
      if (targetLine && sameName && sameName.sourceLineId === p.sourceLineId) {
        if (sameName.text === p.text && sameName.kind === p.kind) {
          items.push({ id, kind: 'Skip', adapter: 'prompts', description: msg('adapter.promptSame', { name: p.name }), severity: 'info' });
        } else {
          items.push({
            id, kind: 'Conflict', adapter: 'prompts',
            description: msg('adapter.promptDiff', { name: p.name }),
            detail: msg('adapter.promptDiffDetail', {
              line: String(p.sourceLineId),
              current: JSON.stringify(sameName.text).slice(0, 80),
              imported: JSON.stringify(p.text).slice(0, 80),
            }),
            conflictPreview: { local: sameName.text, remote: p.text },
            severity: 'warning',
            // 层身份随计划项走：快照按这一层记原行、回滚才能写回原文件（issue #71）
            target: { adapter: 'prompts', ref: p.sourceLineId ?? '', file: targetLine.file },
          });
        }
      } else if (sameName) {
        // 目标存在同名 prompt（不同来源行）→ 更新其所在行
        if (sameName.text === p.text && sameName.kind === p.kind) {
          items.push({ id, kind: 'Skip', adapter: 'prompts', description: msg('adapter.promptSame', { name: p.name }), severity: 'info' });
        } else {
          items.push({
            id, kind: 'Conflict', adapter: 'prompts',
            description: msg('adapter.promptDiffWithLine', { name: p.name, line: sameName.sourceLineId ?? '' }),
            conflictPreview: { local: sameName.text, remote: p.text },
            severity: 'warning',
            target: {
              adapter: 'prompts', ref: sameName.sourceLineId ?? '',
              file: targetLines.find((l) => l.lineId === sameName.sourceLineId)?.file,
            },
          });
        }
      } else if (p.sourceLineName) {
        // 目标无来源行但记录到行名 → 重建行（Create）；幂等键 = 行 id
        const lineId = p.sourceLineId ?? `prompt-${p.name}`;
        items.push({
          id, kind: 'Create', adapter: 'prompts',
          description: msg('adapter.promptCreate', { name: p.name, line: lineId }), severity: 'info',
          target: { adapter: 'prompts', ref: lineId, file: resolveWriteLayer(p.sourceFile, ctx.target.profile) },
        });
      } else {
        items.push({
          id, kind: 'Warning', adapter: 'prompts',
          description: msg('adapter.promptManual', { name: p.name }),
          severity: 'info',
        });
      }
    }
    return items;
  }

  async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    const msg = ctx.msg;
    if (item.kind === 'Warning') return { ok: true, message: msg('adapter.promptWarningNoWrite') };
    const ref = item.target?.ref;
    if (!ref) return { ok: false, message: msg('adapter.missingTargetRef') };
    const data = ctx.sections.get('prompts') as PromptsExportSection | undefined;
    const prompt = data?.prompts.find((p) => p.id === item.id);
    if (!prompt) return { ok: false, message: msg('adapter.promptMissing', { id: item.id }) };
    // Create：目标无来源行 → 用记录的行名重建 patch 行（insert）
    if (item.kind === 'Create') {
      const raw = buildPromptLine(ref, prompt);
      // issue #71：备份里记了来源层就落「同语义层」（来源 profile 层 → 目标机当前 profile 层，
      // 跨机器照抄 profile 名会被宿主门面拒绝）；旧备份包无该字段 → 落 home 层（与改造前一致）
      const created = await ctx.target.patchFile.applyPatchChanges(resolveWriteLayer(prompt.sourceFile, ctx.target.profile), [
        { lineId: ref, raw, action: 'insert' },
      ]);
      // issue #144：降级成覆盖行时必须报出来（落盘形状变了，不能显示成「新增成功」）
      const createdDowngraded = created.downgraded.length > 0;
      return {
        ok: true, warning: createdDowngraded, needsRestart: true,
        message: msg('adapter.promptCreated', { name: prompt.name, ref })
          + (createdDowngraded ? ' ' + msg('adapter.patchLineDowngraded', { ids: created.downgraded.join(', ') }) : ''),
      };
    }
    // Update / Conflict(useImported)：合并进目标行 config
    // issue #71：先定位原行所在层（两层都没有 → home 层），再读该层的原行合并 —— 绝不把
    // profile 层的行搬到 home 层（同一 lineId 两层各一份会让 DSH 的合并语义变得不可预期）
    const file = await locatePatchLineLayer(ctx.target.patchFile, ctx.target.profile, ref);
    const lines = await ctx.target.patchFile.readPatchLines(file);
    const line = lines.find((l) => l.lineId === ref);
    if (!line) return { ok: false, message: msg('adapter.patchLineMissing', { ref }) };
    const newRaw = mergePromptIntoLine(line.raw, prompt);
    const written = await ctx.target.patchFile.applyPatchChanges(file, [
      { lineId: ref, raw: newRaw, action: 'update' },
    ]);
    const writtenDowngraded = written.downgraded.length > 0;
    return {
      ok: true, warning: writtenDowngraded, needsRestart: true,
      message: msg('adapter.promptWritten', { name: prompt.name, ref })
        + (writtenDowngraded ? ' ' + msg('adapter.patchLineDowngraded', { ids: written.downgraded.join(', ') }) : ''),
    };
  }

  /**
   * 结构化清空本机 prompts：跨 home / profile 两层，把所有 patch 行里的
   * `config.systemPrompt` / `config.planMode` 字段移除（保留行本身与其他配置）。
   * 两层都清，避免「上层行清空后把下层同名行暴露出来」。
   */
  async clearLocal(ctx: HostContext): Promise<ClearLocalResult> {
    let cleared = 0;
    for (const file of patchLayerRels(ctx.profile)) {
      const rows = await ctx.patchFile.readPatchLines(file);
      const changes: PatchChange[] = [];
      for (const row of rows) {
        const stripped = stripPromptFields(row.raw);
        if (isDeepStrictEqual(stripped, row.raw)) continue;
        changes.push({ lineId: row.lineId, raw: stripped, action: 'update' });
        cleared += 1;
      }
      if (changes.length > 0) await ctx.patchFile.applyPatchChanges(file, changes);
    }
    return { cleared, needsRestart: cleared > 0 };
  }

  async validate(data: PromptsExportSection, msg: MsgFunc = zhMsg): Promise<ValidationResult> {
    return validateJsonSection<PromptsExportSection>('prompts', data, msg, (section, issues) => {
      if (!Array.isArray(section.prompts)) {
        issues.push({ path: 'prompts', message: msg('adapter.validate.array', { subject: 'prompts' }), severity: 'error' });
      } else {
        for (const p of section.prompts) {
          if (p === null || typeof p !== 'object' || typeof p.name !== 'string' || typeof p.text !== 'string') {
            issues.push({ path: 'prompts[]', message: msg('adapter.validate.promptIdentity'), severity: 'error' });
          }
        }
      }
    });
  }
}
