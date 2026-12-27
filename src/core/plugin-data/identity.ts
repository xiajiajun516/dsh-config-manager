import type { PluginDataArea, PluginDataRoot, PluginDataSource } from './types.ts';
import { areaKey, derivedAreaId, packageNamespaceOf, type DataIdentity } from './paths.ts';

export function identityOf(source: PluginDataSource, area: PluginDataArea): DataIdentity {
  const packageName = packageNamespaceOf(source);
  const declared = area.declaredId ?? area.areaId;
  if (declared !== undefined && declared !== '') {
    return { key: 'id:' + packageName + '/' + declared, packageName, areaId: declared, derived: false };
  }
  const areaId = derivedAreaId(area.declaredRelPath ?? area.relPath);
  return { key: 'id:' + packageName + '/' + areaId, packageName, areaId, derived: true };
}

/** 旧形态的路径键：改了身份之后仍要能被认出来（别名表用它把旧勾选接回来） */
export function identityAliasesOf(area: PluginDataArea): readonly string[] {
  const keys: string[] = [];
  const declaredRel = area.declaredRelPath ?? area.relPath;
  for (const rel of [declaredRel, area.relPath]) {
    const key = areaKey(area.root, rel);
    if (key !== null && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/** 一个区域的身份记录：身份 + 物理位置 + 旧键别名（选择键映射的唯一输入） */
export interface IdentityRecord {
  readonly identity: DataIdentity;
  readonly sourceId: string;
  readonly root: PluginDataRoot;
  readonly relPath: string;
  /** 旧形态的选择键（不含 section 前缀）；顺序：声明路径在前，当前路径在后 */
  readonly aliases: readonly string[];
}

export interface IdentityTable {
  readonly records: readonly IdentityRecord[];
  /** 身份串 → 记录 */
  readonly byIdentity: ReadonlyMap<string, IdentityRecord>;
  /** 旧键（别名）→ 身份串 */
  readonly byAlias: ReadonlyMap<string, string>;
  /** 同一包里派生 id 撞名、被迫退回「整串路径」形态的那些区域（报告要能解释） */
  readonly collisions: readonly IdentityRecord[];
}

/**
 * 全来源身份表（`V3-A-01` 的映射表）。
 *
 * 撞名消歧：同一命名空间里两个区域派生出同一个 `areaId`（`.pkg/x/data` 与 `.pkg/y/data`）
 * 时，**后到者**退回「整串路径归一」形态，而不是随机挑一个 —— 身份必须确定性，否则同一台机器
 * 两次解析出来的选择键不一样，勾选会自己漂。
 */
export function buildIdentityTable(sources: readonly PluginDataSource[]): IdentityTable {
  const base: { source: PluginDataSource; area: PluginDataArea; identity: DataIdentity }[] = [];
  for (const source of sources) {
    for (const area of source.areas) base.push({ source, area, identity: identityOf(source, area) });
  }
  const taken = new Set<string>();
  const records: IdentityRecord[] = [];
  const collisions: IdentityRecord[] = [];
  for (const item of base) {
    let identity = item.identity;
    if (taken.has(identity.key)) {
      const rel = item.area.declaredRelPath ?? item.area.relPath;
      const fallback = rel.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-._]+/, '').slice(0, 40) || 'root';
      let key = 'id:' + identity.packageName + '/' + fallback;
      let n = 2;
      while (taken.has(key)) { key = 'id:' + identity.packageName + '/' + fallback + '-' + n; n += 1; }
      identity = { ...identity, key, areaId: fallback };
    }
    taken.add(identity.key);
    const record: IdentityRecord = {
      identity,
      sourceId: item.source.id,
      root: item.area.root,
      relPath: item.area.relPath,
      aliases: identityAliasesOf(item.area),
    };
    if (identity.areaId !== item.identity.areaId) collisions.push(record);
    records.push(record);
  }
  const byIdentity = new Map<string, IdentityRecord>();
  const byAlias = new Map<string, string>();
  for (const record of records) {
    byIdentity.set(record.identity.key, record);
    for (const alias of record.aliases) {
      // 别名只登记一次：两个区域抢同一个旧键时，先到者保留（另一个的身份仍可按身份命中）
      if (!byAlias.has(alias)) byAlias.set(alias, record.identity.key);
    }
  }
  return { records, byIdentity, byAlias, collisions };
}

/**
 * 包内 ref 的编码：dshHome 用 `@$/`，osHome 不加前缀。
 *
 * 与 areaKey 分开是因为两种载体形状不同（单元 id 是 `<section>:<key>`，包内 ref 是
 * `<rel>` / `@$/rel`）；两者共用同一份 root 语义，编解码必须互逆。
 */
