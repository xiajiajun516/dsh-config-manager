/**
 * settings 分区 adapter（设计 §3.3/§4.1/§4.2）：
 * 数据源 = ~/.dsh/settings.yaml 中「非 UI 类」namespace（经 ctx.settings.describe({redactSecrets:true})）。
 *
 * 说明：DSH settings 服务没有「枚举全部 namespace」的 API（研究报告 §3.2），
 * 因此 namespace 清单由宿主注入（真实实现可从 settings.yaml 顶层 key 解析）。
 * 默认只导出名单内且不属于 UI 类（isUiNamespace）的 namespace，与 ui adapter 互斥并集 = 全部设置。
 */
import { isDeepStrictEqual } from 'node:util';
import { msgOf, zhMsg } from '../core/messages.ts';
import type { MsgFunc } from '../core/messages.ts';
import type { NamespaceRecord, SettingsSection } from '../schema/types.ts';
import type {
  ApplyResult, ClearLocalResult, ConfigAdapter, ExportOptions, ExportSection, ExportUnit, HostContext,
  ImportContext, NamespaceInfo, PlanItem, ValidationResult,
} from '../core/types.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import { validateJsonSection } from './json-section.ts';
import { pickRecord, recordUnits } from './units.ts';

/** UI 类 namespace 前缀名单（设计 §4.1；随新插件扩展，只影响「某一 namespace 归哪一边」，不影响数据完整性） */
export const KNOWN_UI_NAMESPACE_PREFIXES: readonly string[] = [
  'pet',
  'dsh-better-sidebar',
  'remote-web-ui',
  'ui-onboarding',
  'dsh-client-ui',
  'skin',
  'theme',
  'layout',
  'sidebar',
  'appearance',
];

/** namespace 名是否属于 UI 类（大小写不敏感前缀匹配） */
export function isUiNamespace(name: string): boolean {
  const lower = name.toLowerCase();
  return KNOWN_UI_NAMESPACE_PREFIXES.some((p) => lower.startsWith(p.toLowerCase()));
}

/** namespace 清单提供者：宿主从 settings.yaml 顶层 key / 插件注册表获得 */
export type NamespaceProvider = (ctx: HostContext) => Promise<string[]> | string[];

export async function resolveNamespaces(
  namespaces: string[] | NamespaceProvider,
  ctx: HostContext,
): Promise<string[]> {
  return typeof namespaces === 'function' ? namespaces(ctx) : namespaces;
}

/**
 * 一次读回全部 namespace 的 redacted 记录（仅当宿主实现了 `SettingsFacade.describeAll`）。
 *
 * 为什么需要：真实 DSH 的 `SettingsProvider.describe()` 是「无参 = 全量」的 —— 每次调用都对
 * 全部注册项重跑 `schema.toJSON()` + 多次 `structuredClone` + `redactSecrets`，所以「按名单
 * 逐个 describe」实际是 O(N²)：真机 24 个 namespace 实测 ≈1.7 s，而一次全量只需 ≈70 ms。
 * 宿主未实现 describeAll（或调用抛错）时返回 `null`，调用方退回逐名 describe —— 与改造前逐字一致。
 */
export async function readNamespaceMap(ctx: HostContext): Promise<Map<string, NamespaceInfo> | null> {
  const describeAll = ctx.settings.describeAll;
  if (typeof describeAll !== 'function') return null;
  try {
    const all = await describeAll.call(ctx.settings, { redactSecrets: true });
    return new Map(all.map((d) => [d.ns, d.info]));
  } catch {
    return null;
  }
}

/**
 * 从全量 Map 取单个 namespace；缺失时抛出与逐名 `describe()` **逐字相同**的错误
 * （`namespace not found: <name>`），保证快慢两条路径的告警文案与条目一致。
 */
export function namespaceFromMap(all: Map<string, NamespaceInfo>, name: string): NamespaceInfo {
  const info = all.get(name);
  if (info === undefined) throw new Error(`namespace not found: ${name}`);
  return info;
}

/** 归一化命名空间记录值：value 为 undefined 时按 base ?? {} 兜底（导出与读侧同口径）。 */
function resolveNamespaceValue(rec: { value?: unknown; base?: unknown }): unknown {
  return rec.value === undefined ? (rec.base === undefined ? {} : rec.base) : rec.value;
}

/** 批量读取 namespace 的 redacted 记录（settings/ui 共用；单项失败跳过并告警） */
export async function collectNamespaceRecords(
  ctx: HostContext,
  names: string[],
  warnings: string[],
): Promise<Record<string, NamespaceRecord>> {
  const namespaces: Record<string, NamespaceRecord> = {};
  // 快路径：宿主能一次读回全部 namespace 时只读一趟；否则逐名读（见 readNamespaceMap）
  const all = names.length > 0 ? await readNamespaceMap(ctx) : null;
  for (const name of names) {
    try {
      const info = all !== null ? namespaceFromMap(all, name) : await ctx.settings.describe(name, { redactSecrets: true });
      // DSH 的 settings.describe() 对「只有 base、没有任何用户覆盖」的命名空间会返回
      // value: undefined（真机实例：ui-mermaid，base={}）。JSON.stringify 会丢掉值为
      // undefined 的键 → 导出少一个 `value` → 本适配器的 validate 又要求 `'value' in rec`
      // ⇒ 导出产物被自己的校验拒绝；并且本机再导出与远端永远差一个键（v2「落地=本机再导出
      // 字节等于远端」的判据永远不成立 → 分区一直 unlanded）。这里把 undefined 归一为 base
      // （base 也缺省时用 {}）：语义仍是「未设置 = 默认值」，但 value 一定存在且可序列化。
      const value = resolveNamespaceValue(info);
      namespaces[name] = {
        value,
        base: info.base,
        revision: info.revision,
        applies: info.applies,
        secrets: info.secrets,
      };
    } catch (err) {
      warnings.push(msgOf(ctx)('adapter.settingsNsReadFailed', { name, reason: err instanceof Error ? err.message : String(err) }));
    }
  }
  return namespaces;
}

/**
 * 结构化清空：把若干 namespace 的当前值重置为 schema `base`（默认值）。
 *
 * `describe` 拿当前 revision 作乐观锁；已经等于 base 的跳过（不制造无谓写入与假清空计数）。
 * 调用方（settings / ui / providers 的 `clearLocal`）负责先证明「导出的数据 = 本机当前这一版」。
 */
export async function resetNamespaceValues(ctx: HostContext, names: readonly string[]): Promise<number> {
  let cleared = 0;
  for (const name of new Set(names)) {
    const current = await ctx.settings.describe(name, { redactSecrets: true });
    const base = current.base ?? {};
    if (isDeepStrictEqual(current.value, base)) continue;
    await ctx.settings.replace(name, base, current.revision);
    cleared += 1;
  }
  return cleared;
}

/** 值是否“空”（目标已注册但从未配置 → 视为待初始化，Create 而非 Conflict） */
export function isEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === 'object') return Object.keys(v as Record<string, unknown>).length === 0;
  return false;
}

/** 对比导入记录与目标当前值：一致（含两端皆空）→ Skip；目标为空且导入非空 → Create；其余不同 → Conflict；
 * 目标端 describe 抛错（命名空间未注册：提供它的插件在目标未激活/未安装）→ MissingDependency（§15 依赖检测），
 * 此时 Create/Update 必然失败，标记为“需注意”让导入继续，而不是整体失败。纯计算，零写入。
 *
 * **判定顺序不得回退**（issue #73）：一致判定必须排在「目标为空」之前 —— isEmptyValue({}) 为真，
 * 反序会把「{} 覆盖 {}」判成 Create，而写入 {} 是空写入 no-op，下一轮 describe 仍返回 {}，
 * 于是每次同步都重现同一项，永不收敛。 */
export async function planNamespaceItems(
  data: Record<string, NamespaceRecord>,
  adapter: 'settings' | 'ui',
  ctx: ImportContext,
): Promise<PlanItem[]> {
  const msg = ctx.msg;
  const items: PlanItem[] = [];
  for (const [name, rec] of Object.entries(data)) {
    // 老版本导出在 value===undefined 时会丢键：读侧把缺失的 value 视作 base ?? {}（未设置=默认值），
    // 与新版导出的归一化同口径。否则「Skip」判不出来，还会把 undefined 送进 replace。
    const importedValue = resolveNamespaceValue(rec);
    let current: NamespaceInfo | null = null;
    let targetUnavailable = false;
    try {
      current = await ctx.target.settings.describe(name, { redactSecrets: true });
    } catch {
      // 目标连 describe 都失败 → 命名空间未注册（缺少提供插件）或目标不可读：
      // 不能假定“不存在就创建”（replace 会同样失败），按依赖缺失处理。
      targetUnavailable = true;
    }
    const id = `${adapter}:${name}`;
    if (targetUnavailable) {
      items.push({
        id, kind: 'MissingDependency', adapter,
        description: msg('adapter.settingsUnregistered', { ns: name }),
        severity: 'warning', target: { adapter, ref: name },
      });
    } else if (current !== null && isDeepStrictEqual(current.value, importedValue)) {
      // 值相等优先于「目标为空」：两端皆空（如注册后从未配置的 {}）必须 Skip（issue #73）。
      items.push({ id, kind: 'Skip', adapter, description: msg('adapter.settingsSame', { name }), severity: 'info' });
    } else if (current === null || isEmptyValue(current.value)) {
      // 目标已注册但从未配置（空值）**且导入值非空** → 初始化（Create）
      items.push({
        id, kind: 'Create', adapter, description: msg('adapter.settingsCreate', { name }), severity: 'info',
        target: { adapter, ref: name },
      });
    } else {
      items.push({
        id, kind: 'Conflict', adapter, description: msg('adapter.settingsDiff', { name }),
        detail: `current=${JSON.stringify(current.value)} imported=${JSON.stringify(importedValue)}`.slice(0, 200),
        conflictPreview: { local: current.value, remote: importedValue },
        severity: 'warning', target: { adapter, ref: name },
      });
    }
  }
  return items;
}

/** 写入单个 namespace（settings/ui 共用）：读时锁 + expectedRevision 乐观锁，防覆盖并发修改 */
export async function applyNamespaceItem(
  item: PlanItem,
  sectionId: 'settings' | 'ui',
  ctx: ImportContext,
): Promise<ApplyResult> {
  const ref = item.target?.ref;
  if (!ref) return { ok: false, message: ctx.msg('adapter.missingTargetRef') };
  const data = ctx.sections.get(sectionId) as { namespaces?: Record<string, NamespaceRecord> } | undefined;
  const rec = data?.namespaces?.[ref];
  if (!rec) return { ok: false, message: ctx.msg('adapter.namespaceMissing', { ref }) };
  // 老版本导出缺 value 的载荷：value 视作 base ?? {}（与 planNamespaceItems / 导出侧同口径）。
  const value = resolveNamespaceValue(rec);
  // 写入前读当前 revision 作为 expectedRevision（读时锁）：目标不存在（Create）则不带锁提交
  let expected: number | undefined;
  try {
    expected = (await ctx.target.settings.describe(ref, { redactSecrets: true })).revision;
  } catch {
    expected = undefined;
  }
  await ctx.target.settings.replace(ref, value, expected);
  return { ok: true };
}

export class SettingsAdapter implements ConfigAdapter<SettingsSection> {
  readonly id = 'settings' as const;
  // 元数据唯一来源 = 注册表（t31）：不再与 ui/export-flow.ts 的导出目录各写一份
  readonly displayName = sectionMeta('settings').displayName;
  readonly defaultIncluded = sectionMeta('settings').defaultIncluded;
  readonly portability = sectionMeta('settings').portability;
  private readonly namespaces: string[] | NamespaceProvider;

  constructor(namespaces: string[] | NamespaceProvider = []) {
    this.namespaces = namespaces;
  }

  async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<SettingsSection>> {
    const warnings: string[] = [];
    const all = await resolveNamespaces(this.namespaces, ctx);
    const nonUi = all.filter((n) => !isUiNamespace(n));
    if (nonUi.length === 0) warnings.push(msgOf(ctx)('adapter.noSettingsNamespaces'));
    // 条目级白名单：未勾选的 namespace 整条不进包（勾了却全量搬 = 选择器在撒谎）
    const collected = await collectNamespaceRecords(ctx, nonUi, warnings);
    const namespaces = pickRecord(collected, options.includeItems?.[this.id], (ns) => this.unitId(ns));
    return {
      sectionId: 'settings',
      data: { version: 1, namespaces },
      counts: { namespaces: Object.keys(namespaces).length },
      warnings,
    };
  }

  /** 单元 id：`settings:<namespace>`（同一命名空间下的唯一键） */
  private unitId(namespace: string): string {
    return this.id + ':' + namespace;
  }

  /** 条目级单元清单（零 I/O：输入即 export 产物）；一个 namespace = 一个单元 */
  listUnits(section: ExportSection<SettingsSection>): ExportUnit[] {
    return recordUnits(this.id, section.data.namespaces ?? {});
  }

  async analyzeImport(data: SettingsSection, ctx: ImportContext): Promise<PlanItem[]> {
    return planNamespaceItems(data.namespaces, 'settings', ctx);
  }

  async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    return applyNamespaceItem(item, 'settings', ctx);
  }

  /**
   * 结构化清空本机 settings：把导出到的每个非 UI namespace 重置为默认值（base）。
   * 导出有告警（有 namespace 读不到）时拒绝——读不到的 namespace 可能还有本机数据，
   * 此时报成功等于谎称「已清空」。
   */
  async clearLocal(ctx: HostContext): Promise<ClearLocalResult> {
    const exported = await this.export(ctx, { includeSecrets: false });
    if (exported.warnings.length > 0) {
      throw new Error(`settings: cannot clear local section safely: ${exported.warnings.join('; ')}`);
    }
    const cleared = await resetNamespaceValues(ctx, Object.keys(exported.data.namespaces ?? {}));
    return { cleared };
  }

  async validate(data: SettingsSection, msg: MsgFunc = zhMsg): Promise<ValidationResult> {
    return validateJsonSection<SettingsSection>('settings', data, msg, (section, issues) => {
      if (section.namespaces === null || typeof section.namespaces !== 'object') {
        issues.push({ path: 'namespaces', message: msg('adapter.validate.missingObject', { subject: 'namespaces' }), severity: 'error' });
      } else {
        for (const [name, rec] of Object.entries(section.namespaces)) {
          if (rec === null || typeof rec !== 'object') {
            issues.push({ path: `namespaces.${name}`, message: msg('adapter.validate.recordObject', { subject: 'namespace' }), severity: 'error' });
            continue;
          }
          // `revision` 缺失 = 未知（v2 身份字节已剥离该单机易变字段，见 docs 的 BUG-16）：
          // 不填默认值、不据此推断任何东西；存在则仍必须是数字（别把字符串版本号当锁混进来）。
          if (rec.revision !== undefined && typeof rec.revision !== 'number') {
            issues.push({ path: `namespaces.${name}.revision`, message: msg('adapter.validate.number', { subject: 'revision' }), severity: 'error' });
          }
          // `value` 缺省合法：老版本导出在 value===undefined 时会丢键（真机实例：ui-mermaid），
          // 新版导出已把它归一为 base。读侧按「未设置=base」处理，不再把这种历史载荷拒之门外。
        }
      }
    });
  }
}
