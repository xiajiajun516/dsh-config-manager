/**
 * 插件自述数据目录的**漂移记账**（`dsh.dataDirs` 从「一次性声明」变成「可核对的历史」）。
 *
 * 为什么需要它：插件升级后声明的目录可能改名 / 删除 / 新增。旧目录里的数据仍然躺在用户
 * 主目录下，却不再被任何来源认领 —— 既不会进备份，也不会出现在任何清单里。没有历史可比时，
 * 「这次声明的集合」和「上次声明的集合」无从对照，用户只能等到换机恢复才发现少了一块。
 *
 * 本模块只做纯函数（不 import node 内置模块）：
 *  ① 台账形状（版本 + 每来源一份区域记录 + 记录时间）；
 *  ② 两份记录之间的差异（新增 / 消失 / 改名）；
 *  ③ 台账的解析与写入（形状不认识 = 空台账，绝不把坏数据当历史）。
 *
 * 三条不变量：
 *  - 台账只记**声明本身**（id / 路径 / 分类 / 是否随包走），绝不记任何文件内容；
 *  - 差异按「稳定 id 优先、路径兜底」配对：同名同路径才算同一个区域，不猜相似路径；
 *  - 台账写坏 / 读不出 → 当作没有历史（只丢「上次声明」这一层提示，不丢区域、不阻塞收集）。
 */
import type { PluginDataArea, PluginDataBackup, PluginDataRole } from './plugin-data-registry.ts';

/** 台账里一条区域记录（只保留判定漂移必需的字段） */
export interface DeclaredAreaRecord {
  readonly areaId?: string;
  readonly relPath: string;
  readonly kind: PluginDataRole;
  readonly backup: PluginDataBackup;
}

/** 一个来源的历史声明（key = `profile|packageName`，跨档案不串味） */
export interface DeclaredPackageRecord {
  /** 最近一次见到这份声明的时间（ISO 8601） */
  readonly at: string;
  readonly areas: readonly DeclaredAreaRecord[];
}

export interface DeclarationLedger {
  readonly version: 1;
  readonly packages: Readonly<Record<string, DeclaredPackageRecord>>;
}

export interface DeclarationDrift {
  readonly added: readonly DeclaredAreaRecord[];
  readonly removed: readonly DeclaredAreaRecord[];
  readonly moved: readonly { readonly from: DeclaredAreaRecord; readonly to: DeclaredAreaRecord }[];
}

/** 台账上限：来源数 / 每来源区域数（防一次畸形 profile 把状态文件撑爆） */
export const LEDGER_MAX_PACKAGES = 200;
export const LEDGER_MAX_AREAS = 50;

export const EMPTY_LEDGER: DeclarationLedger = { version: 1, packages: {} };

export const EMPTY_DRIFT: DeclarationDrift = { added: [], removed: [], moved: [] };

/** 区域 → 台账记录（纯投影，字段一一对应，不做任何猜测） */
export function recordOf(area: PluginDataArea): DeclaredAreaRecord {
  return {
    relPath: area.relPath,
    kind: area.kind ?? area.role,
    backup: area.backup ?? ((area.kind ?? area.role) === 'cache' ? 'skip' : 'take'),
    ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
  };
}

/** 台账 key：同一包在不同档案里可以有不同的声明，必须分开记 */
export function ledgerKey(profile: string, packageName: string): string {
  return profile + '|' + packageName;
}

/**
 * 两份声明集合的差异。
 *
 * 配对规则（先 id 后路径，绝不按相似度猜）：
 *  - 双方都带 `areaId`：同 id = 同一个区域；路径变了记 `moved`，没变 = 未变化；
 *  - 至少一方没 id：按 `relPath` 精确配对，配不上的进 added / removed。
 */
export function diffDeclarations(
  previous: readonly DeclaredAreaRecord[] | undefined,
  next: readonly DeclaredAreaRecord[],
): DeclarationDrift {
  if (previous === undefined || previous.length === 0) return EMPTY_DRIFT;
  const added: DeclaredAreaRecord[] = [];
  const removed: DeclaredAreaRecord[] = [];
  const moved: { from: DeclaredAreaRecord; to: DeclaredAreaRecord }[] = [];
  const byId = new Map<string, DeclaredAreaRecord>();
  const byPath = new Map<string, DeclaredAreaRecord>();
  for (const rec of previous) {
    if (rec.areaId !== undefined) byId.set(rec.areaId, rec);
    else byPath.set(rec.relPath, rec);
  }
  const matched = new Set<DeclaredAreaRecord>();
  for (const rec of next) {
    const prev = rec.areaId !== undefined ? byId.get(rec.areaId) : byPath.get(rec.relPath);
    if (prev === undefined) {
      added.push(rec);
      continue;
    }
    matched.add(prev);
    if (prev.relPath !== rec.relPath) moved.push({ from: prev, to: rec });
  }
  for (const rec of previous) {
    if (!matched.has(rec)) removed.push(rec);
  }
  return { added, removed, moved };
}

export function isEmptyDrift(drift: DeclarationDrift): boolean {
  return drift.added.length === 0 && drift.removed.length === 0 && drift.moved.length === 0;
}

/** 漂移里的路径清单（给告警文案用；超出上限折叠为「等 N 条」） */
export function driftPaths(drift: DeclarationDrift, limit: number): string[] {
  const out: string[] = [];
  for (const rec of drift.removed) out.push(rec.relPath);
  for (const pair of drift.moved) out.push(pair.from.relPath + ' → ' + pair.to.relPath);
  for (const rec of drift.added) out.push(rec.relPath);
  if (out.length <= limit) return out;
  return [...out.slice(0, limit), '+' + String(out.length - limit)];
}

/** 解析台账：形状不认识 = 空台账（只丢历史提示，绝不阻塞收集） */
export function parseLedger(raw: unknown): DeclarationLedger {
  if (raw === null || typeof raw !== 'object') return EMPTY_LEDGER;
  const rec = raw as { version?: unknown; packages?: unknown };
  if (rec.version !== 1) return EMPTY_LEDGER;
  if (rec.packages === null || typeof rec.packages !== 'object') return EMPTY_LEDGER;
  const packages: Record<string, DeclaredPackageRecord> = {};
  for (const [key, value] of Object.entries(rec.packages as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object') continue;
    const entry = value as { at?: unknown; areas?: unknown };
    if (typeof entry.at !== 'string' || !Array.isArray(entry.areas)) continue;
    const areas: DeclaredAreaRecord[] = [];
    for (const item of entry.areas) {
      if (item === null || typeof item !== 'object') continue;
      const area = item as { areaId?: unknown; relPath?: unknown; kind?: unknown; backup?: unknown };
      if (typeof area.relPath !== 'string' || area.relPath === '') continue;
      const kind: PluginDataRole =
        area.kind === 'assets' ? 'assets' : area.kind === 'cache' ? 'cache' : 'config';
      const backup: PluginDataBackup = area.backup === 'skip' ? 'skip' : 'take';
      areas.push({
        relPath: area.relPath,
        kind,
        backup,
        ...(typeof area.areaId === 'string' && area.areaId !== '' ? { areaId: area.areaId } : {}),
      });
      if (areas.length >= LEDGER_MAX_AREAS) break;
    }
    packages[key] = { at: entry.at, areas };
    if (Object.keys(packages).length >= LEDGER_MAX_PACKAGES) break;
  }
  return { version: 1, packages };
}

/** 写入一个来源的最新声明（不可变更新；超出上限时丢弃最早的一条 key） */
export function withPackage(
  ledger: DeclarationLedger,
  key: string,
  areas: readonly DeclaredAreaRecord[],
  at: string,
): DeclarationLedger {
  const packages: Record<string, DeclaredPackageRecord> = { ...ledger.packages, [key]: { at, areas } };
  const keys = Object.keys(packages);
  if (keys.length > LEDGER_MAX_PACKAGES) {
    for (const stale of keys.slice(0, keys.length - LEDGER_MAX_PACKAGES)) delete packages[stale];
  }
  return { version: 1, packages };
}
