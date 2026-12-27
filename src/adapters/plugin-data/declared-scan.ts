import fsSync from 'node:fs';
import path from 'node:path';
import { osHomeDirOf } from '../../core/backup.ts';
import {
  collectReservedRootSourcesVia, declaredProfileName, isReservedSelfPackage, scanDeclaredDataSources,
} from '../../core/plugin-data-declared.ts';
import {
  EMPTY_LEDGER, classifyDrift, diffDeclarations, driftPaths, isEmptyDrift, ledgerKey, parseLedger, recordOf, withPackage,
  type DeclaredAreaRecord,
} from '../../core/plugin-data-drift.ts';
import {
  MAX_DECLARED_AREAS_PER_PACKAGE, MAX_TOTAL_DECLARED_AREAS, RESERVED_ROOT_MAX_ENTRIES,
  detectNonParentOverlaps, dshHomePrefixInOsHome, resolveDeclaredOverlaps, storedAbsoluteToOsPath,
  type PluginDataArea, type PluginDataSection, type PluginDataSource,
} from '../../core/plugin-data-registry.ts';
import type { DataDirHint, HostContext, ReportDiagnostic } from '../../core/types.ts';
import { isENOENT } from '../../utils/guards.ts';
import { engineMsg } from '../messages.ts';
import { clipReportValue, codeOf } from './bundle-review.ts';
import { applyPosition, type PluginDataResolveDeps } from './resolve-reader.ts';
import {
  DECLARATION_LEDGER_REL, DROP_REASON_KEYS, MAX_DECLARATION_WARNINGS, MAX_LISTED_PATHS, STORAGES_LISTING_MAX_ENTRIES,
  type CollectScope, type DeclaredScanSnapshot,
} from './types.ts';

export interface PluginDataScanDeps {
  readonly sectionId: PluginDataSection;
  readonly builtin: readonly PluginDataSource[];
  readonly dynamicSources: ((ctx: HostContext) => Promise<readonly PluginDataSource[]> | readonly PluginDataSource[]) | undefined;
  readonly declaredTtlMs: number;
  readonly resolveDeps: PluginDataResolveDeps;
  readonly getScope: () => CollectScope | undefined;
  readonly getDeclaredMemo: () => DeclaredScanSnapshot | undefined;
  readonly setDeclaredMemo: (snap: DeclaredScanSnapshot) => void;
  readonly pushHint: (hint: DataDirHint) => void;
  readonly pushDiagnostic: (diag: ReportDiagnostic) => void;
}

export async function allSources(
deps: PluginDataScanDeps,
ctx: HostContext): Promise<readonly PluginDataSource[]> {
    if (deps.dynamicSources !== undefined) {
      const sources = await deps.dynamicSources(ctx);
      const scope = deps.getScope();
      if (scope !== undefined) scope.declared = undefined;
      return sources;
    }
    const declaredSnap = await declaredSnapshot(deps, ctx);
    const scope = deps.getScope();
    if (scope !== undefined) scope.declared = declaredSnap;
    const declared = declaredSnap.sources;
    const reserved = await reservedSources(deps, ctx);
    const all = [...deps.builtin, ...declared, ...reserved];
    // P0-3 / P1-2：非父子区域物理路径重叠统一走保守安全跳过（跨 config/assets/cache 全分区，
    // 含真实磁盘符号链接指向同一真实目录与无法确认重叠时的安全降级），不再做自动优先级决胜。
    const osHome = osHomeDirOf(ctx);
    const dshHome = ctx.homeDir;
    const osExists = osHome !== '' && fsSync.existsSync(osHome);
    const dshExists = dshHome !== '' && fsSync.existsSync(dshHome);
    const resolveRealPath = (osExists || dshExists)
      ? (area: PluginDataArea): { ok: true; real: string | null } | { ok: false; reason: string } => {
        if (area.root === 'absolute') {
          const abs = storedAbsoluteToOsPath(area.relPath);
          if (abs === null) return { ok: true, real: null };
          try {
            return { ok: true, real: fsSync.realpathSync.native(path.resolve(abs)) };
          } catch (err) {
            if (isENOENT(err)) return { ok: true, real: null };
            return { ok: false, reason: codeOf(err) };
          }
        }
        const base = area.root === 'dshHome' ? dshHome : osHome;
        const baseExists = area.root === 'dshHome' ? dshExists : osExists;
        if (!baseExists) return { ok: true, real: null };
        const targetAbs = path.resolve(base, area.relPath);
        try {
          return { ok: true, real: fsSync.realpathSync.native(targetAbs) };
        } catch (err) {
          if (isENOENT(err)) return { ok: true, real: null };
          return { ok: false, reason: codeOf(err) };
        }
      }
      : undefined;
    const overlap = detectNonParentOverlaps(all, resolveRealPath);
    if (overlap.conflicts.length === 0) return all;
    if (scope !== undefined) scope.overlapConflicts = overlap.conflicts;
    const filtered: PluginDataSource[] = [];
    for (const source of all) {
      const areas = source.areas.filter((area) => !overlap.conflictAreas.has(area));
      if (areas.length > 0) filtered.push(areas.length === source.areas.length ? source : { ...source, areas });
    }
    return filtered;
  }

  /**
   * C 的读取侧：`$DSH_HOME/plugin-data/<pkg>/` = 磁盘上存在 ∩ 本 profile `dependencies`。
   *
   * 白名单取本 profile 装的 `package.json`（`$DSH_HOME` 是全局的，而安装是 per-profile，
   * 用别的 profile 的清单会漏收或越权收）；逐个 `exists` 比列举更稳 —— 不受 pnpm 布局与链接
   * 影响，也不遍历 `node_modules`（计划 D4）。目录不存在 = 空，DSH 未落地也不阻塞。
   */
export async function reservedSources(
deps: PluginDataScanDeps,
ctx: HostContext): Promise<PluginDataSource[]> {
    const res = await collectReservedRootSourcesVia(
      (rel) => ctx.fs.exists(rel),
      (rel) => ctx.fs.readFile(rel),
      ctx.profile,
    );
    const scope = deps.getScope();
    if (scope !== undefined) scope.reservedDeps = [...res.deps];
    return res.sources;
  }

  /**
   * 预留根的诚实面：「磁盘上有、白名单没有」与「超过读取上限」必须在导出告警里可见，
   * 否则这部分数据既没收进包、也不会出现在任何清单里（审计 AU-3 的形状）。
   */
export async function reservedWarnings(
deps: PluginDataScanDeps,
ctx: HostContext): Promise<string[]> {
    const warnings: string[] = [];
    const reservedList = deps.getScope()?.reservedDeps ?? [];
    let listing: string[];
    try {
      listing = await ctx.fs.listRecursive('plugin-data');
    } catch {
      return warnings; // 目录不存在 / 读不出：没有可报告的越权目录
    }
    if (listing.length > RESERVED_ROOT_MAX_ENTRIES) {
      warnings.push(engineMsg('adapter.pluginDataReservedTruncated', { count: String(RESERVED_ROOT_MAX_ENTRIES) }));
    }
    const known = new Set(reservedList);
    const unknown = new Set<string>();
    for (const rel of listing.slice(0, RESERVED_ROOT_MAX_ENTRIES)) {
      if (rel === '' || rel.includes('../')) continue;
      // listRecursive 返回的是相对门面根的路径（含首段目录名），先剥掉它再取包名
      const inner = rel.startsWith('plugin-data/') ? rel.slice('plugin-data/'.length) : rel;
      if (inner === '') continue;
      const seg = inner.split('/');
      const name = seg[0]?.startsWith('@') === true ? seg[0] + '/' + (seg[1] ?? '') : (seg[0] ?? '');
      if (name === '' || name.endsWith('/') || known.has(name)) continue;
      unknown.add(name);
    }
    const names = [...unknown].slice(0, 10);
    for (const name of names) {
      warnings.push(engineMsg('adapter.pluginDataReservedUnknownPackage', { name }));
    }
    return warnings;
  }

  /**
   * 已安装插件的自述声明（dsh.dataDirs）—— 本方法只做**缓存**，扫描实现见 plugin-data-declared.ts。
   *
   * 与内置来源的重叠在这里一次性消解（`resolveDeclaredOverlaps`）：内置可收集区域覆盖声明区域、
   * 内置 cache 区域不覆盖（cache 不参与收集，覆盖会让声明的 config 区域凭空消失）。
   * 被覆盖的包名进 `shadowed`，收集期如实报码（否则用户会以为「这插件没声明过」）。
   */
  /**
   * 声明里 `resolve` 指向的位置读出来，写进区域的 root/relPath（v2 §4.10）。
   *
   * 读文件的三道闸都在读之前定：普通文件（`statSize` 对目录与缺失都返回 null）、不超过
   * `MAX_RESOLVE_CONFIG_BYTES`、同一 (from,key) 一轮只读一次。任何一侧不成立都按 v2 §4.11
   * 「值不成立 ⇒ 回 path」处理 —— 声明里的 `path` 本身就是作者给的默认值，不必让区域消失。
   *
   * 必须在覆盖判定**之前**应用：内置覆盖按 root+relPath 比，拿声明里的旧 path 比会把
   * 「解析到主目录外」的区域误判成被内置目录覆盖，从而静默丢掉一个真实区域。
   */

export async function declaredSnapshot(
deps: PluginDataScanDeps,
ctx: HostContext): Promise<DeclaredScanSnapshot> {
    const now = Date.now();
    const memoKey = ctx.homeDir + '|' + declaredProfileName(ctx.profile) + '|' + osHomeDirOf(ctx);
    const memo = deps.getDeclaredMemo();
    if (
      memo !== undefined
      && memo.key === memoKey
      && now - memo.at < deps.declaredTtlMs
    ) {
      return memo;
    }
    const {
      sources: scanned, dropped, warnings: patterns, warningsOverflow: scanWarningsOverflow,
      areasTruncated, truncatedPackages, packagesTruncated,
    } = await scanDeclaredDataSources(ctx);
    const declDiagnostics: ReportDiagnostic[] = [];
    // 非法 include/exclude/env/枚举/未知键逐条点名（审计 B-1 + P1-10）：区域照常收集，但那条规则或字段不会生效
    const patternWarnings = patterns.slice(0, MAX_DECLARATION_WARNINGS).map((w) => {
      const vars = {
        name: w.packageName,
        path: w.path,
        field: w.field,
        value: clipReportValue(w.value),
      };
      // 三类后果不同：未知键是「不认识的字段（常见拼写错误）」；include/exclude/env 是「少了一条规则」；
      // role/backup/required/label/resolve/allowOutsideHome 是「该字段按缺省处理」。
      const key = w.field === 'unknownKey'
        ? 'adapter.pluginDataUnknownKey'
        : w.field === 'include' || w.field === 'exclude' || w.field === 'env'
          ? 'adapter.pluginDataPatternIgnored'
          : 'adapter.pluginDataFieldIgnored';
      const msg = engineMsg(key, vars);
      declDiagnostics.push({
        code: w.field === 'unknownKey'
          ? 'declaration.unknown-key'
          : w.field === 'include' || w.field === 'exclude' || w.field === 'env'
            ? 'declaration.pattern-ignored'
            : 'declaration.field-ignored',
        severity: 'warning',
        packageName: w.packageName,
        field: w.field === 'unknownKey' ? clipReportValue(w.value) : w.field,
        detail: {
          plugin: w.packageName,
          path: w.path,
          ...(w.field === 'unknownKey' ? { key: clipReportValue(w.value) } : { field: w.field, value: clipReportValue(w.value) }),
        },
        message: msg,
      });
      return msg;
    });
    // `P1-12b`：同一批事实的结构化出口。**不从中文串反推**（那正是要消灭的反模式），
    // `field` 写作者能照抄进 package.json 的键名；`unknownKey` 时原键名就在 `w.value` 里，绝不把内部枚举 `'unknownKey'` 放进提示。
    const patternHints: DataDirHint[] = patterns.slice(0, MAX_DECLARATION_WARNINGS).map((w) => ({
      kind: 'droppedRule' as const,
      plugin: w.packageName,
      area: w.path,
      field: w.field === 'unknownKey' ? clipReportValue(w.value) : w.field,
      value: clipReportValue(w.value),
    }));
    // 坏声明逐条点名（审计 A4）：人类可读告警最多展示 20 条 + 溢出计数；
    // AUD-15：error 级结构化诊断完整保留，不因 20 条展示上限而丢失。
    const declarationWarnings: string[] = [];
    for (let i = 0; i < dropped.length; i += 1) {
      const d = dropped[i]!;
      const msg = engineMsg(
        'adapter.pluginDataDeclarationDropped',
        { name: d.packageName, path: d.path, reason: engineMsg(DROP_REASON_KEYS[d.reason]) },
      );
      if (i < MAX_DECLARATION_WARNINGS) declarationWarnings.push(msg);
      declDiagnostics.push({
        code: `declaration.${d.reason}`,
        severity: 'error',
        packageName: d.packageName,
        detail: { plugin: d.packageName, path: clipReportValue(d.path), reason: d.reason },
        message: msg,
      });
    }
    if (areasTruncated > 0) {
      const capMsg = engineMsg('adapter.pluginDataAreaCapExceeded', {
        perPkg: String(MAX_DECLARED_AREAS_PER_PACKAGE),
        totalCap: String(MAX_TOTAL_DECLARED_AREAS),
        truncated: String(areasTruncated),
      });
      declarationWarnings.push(capMsg);
      if (truncatedPackages.length > 0) {
        for (const tp of truncatedPackages) {
          declDiagnostics.push({
            code: 'declaration.area-cap-exceeded',
            severity: 'warning',
            packageName: tp.packageName,
            detail: {
              plugin: tp.packageName,
              truncated: tp.truncated,
              totalTruncated: areasTruncated,
              perPkgCap: MAX_DECLARED_AREAS_PER_PACKAGE,
              totalCap: MAX_TOTAL_DECLARED_AREAS,
            },
            message: capMsg,
          });
        }
      } else {
        declDiagnostics.push({
          code: 'declaration.area-cap-exceeded',
          severity: 'warning',
          detail: {
            truncated: areasTruncated,
            perPkgCap: MAX_DECLARED_AREAS_PER_PACKAGE,
            totalCap: MAX_TOTAL_DECLARED_AREAS,
          },
          message: capMsg,
        });
      }
    }
    if (packagesTruncated > 0) {
      const capMsg = engineMsg('adapter.pluginDataAreaCapExceeded', {
        perPkg: String(MAX_DECLARED_AREAS_PER_PACKAGE),
        totalCap: String(MAX_TOTAL_DECLARED_AREAS),
        truncated: String(packagesTruncated),
      });
      declarationWarnings.push(capMsg);
      declDiagnostics.push({
        code: 'declaration.package-cap-exceeded',
        severity: 'warning',
        detail: { truncatedPackages: packagesTruncated },
        message: capMsg,
      });
    }
    let declarationWarningsOverflow =
      scanWarningsOverflow
      + Math.max(0, patterns.length - MAX_DECLARATION_WARNINGS)
      + Math.max(0, dropped.length - MAX_DECLARATION_WARNINGS);
    // 自己的声明不参与第三方数据收集：`plugin-data/dsh-config-manager/` 是本插件的台账目录，
    // 把它收进自己的包只会让每次导出都多带一份「上一轮导出的历史」
    const externalRaw = scanned.filter((s) => !s.packages.some((name) => isReservedSelfPackage(name)));
    // `resolve` 指向的位置先读出来，再参与覆盖/阴影判定（理由见 applyResolve 的注释）
    const positioned = await applyPosition(deps.resolveDeps, ctx, externalRaw, patternWarnings, patternHints);
    for (const forbidden of positioned.forbiddenDropped) {
      const msg = engineMsg('adapter.pluginDataDeclarationDropped', {
        name: forbidden.packageName,
        path: forbidden.path,
        reason: engineMsg(DROP_REASON_KEYS['reserved-dsh-path']),
      });
      if (declarationWarnings.length < MAX_DECLARATION_WARNINGS) declarationWarnings.push(msg);
      else declarationWarningsOverflow += 1;
      declDiagnostics.push({
        code: 'declaration.reserved-dsh-path',
        severity: 'error',
        packageName: forbidden.packageName,
        detail: { plugin: forbidden.packageName, path: clipReportValue(forbidden.path), reason: 'reserved-dsh-path' },
        message: msg,
      });
    }
    const external = positioned.sources;
    const prefix = dshHomePrefixInOsHome(osHomeDirOf(ctx), ctx.homeDir);
    const resolved = resolveDeclaredOverlaps(deps.builtin, external, prefix);
    const drift = await refreshDrift(deps, ctx, external);
    const snapshot: DeclaredScanSnapshot = {
      key: memoKey,
      at: now,
      sources: resolved.kept,
      shadowed: resolved.shadowed.map((s) => ({
        name: s.pkg,
        path: s.path,
        root: s.root,
        shadowedBy: s.shadowedBy,
      })),
      driftWarnings: drift.driftWarnings,
      declarationWarnings,
      patternWarnings,
      resolveWarnings: positioned.resolveWarnings,
      declarationWarningsOverflow,
      resolveWarningsOverflow: positioned.resolveWarningsOverflow,
      declarationDiagnostics: declDiagnostics,
      positionDiagnostics: positioned.positionDiagnostics,
      patternHints,
      driftPending: drift.pending,
      driftRemovedKeys: drift.removedKeys,
    };
    deps.setDeclaredMemo(snapshot);
    return snapshot;
  }

  /** AUD-09 / P2-01：核验已卸载插件的残留目录在磁盘上是否确实仍然存在（兼容 POSIX 与 Windows 绝对路径）。 */
export async function unclaimedAreaExistsOnDisk(
deps: PluginDataScanDeps,
ctx: HostContext, area: DeclaredAreaRecord): Promise<boolean> {
    const isAbsoluteRecord = area.root === 'absolute'
      || /^[A-Za-z]:\//.test(area.relPath)
      || area.relPath.startsWith('/');
    if (isAbsoluteRecord) {
      const absOs = storedAbsoluteToOsPath(area.relPath);
      if (absOs !== null) return fsSync.existsSync(path.resolve(absOs));
    }
    if (area.root === 'dshHome') {
      try {
        return await ctx.fs.exists(area.relPath);
      } catch {
        return true;
      }
    }
    if (ctx.homeFs === undefined) return true;
    try {
      return await ctx.homeFs.exists(area.relPath);
    } catch {
      return true;
    }
  }

  /**
   * 漂移记账：比对「本次声明」与「上次声明」，把新增 / 消失 / 改名记进告警。
   *
   * 为什么在只读扫描里也要读一次台账：不做对比就只能看见「这一次有什么」，看不见
   * 「上次有什么而现在没了」—— 那正是插件升级后数据静默脱管的那一段。
   * 台账读不出 / 写坏 → 当作没有历史（只丢提示，不丢区域、不阻塞）。
   */
export async function refreshDrift(
    deps: PluginDataScanDeps,
    ctx: HostContext,
    scanned: readonly PluginDataSource[],
  ): Promise<{
    readonly driftWarnings: string[];
    readonly pending: Map<string, { name: string; areas: DeclaredAreaRecord[] }>;
    readonly removedKeys: string[];
  }> {
    const driftWarnings: string[] = [];
    const pending = new Map<string, { name: string; areas: DeclaredAreaRecord[] }>();
    const removedKeys: string[] = [];
    let ledger = EMPTY_LEDGER;
    try {
      const bytes = await ctx.fs.readFile(DECLARATION_LEDGER_REL);
      ledger = parseLedger(JSON.parse(new TextDecoder().decode(bytes)) as unknown);
    } catch {
      ledger = EMPTY_LEDGER;
    }
    const profile = declaredProfileName(ctx.profile);
    const seenKeys = new Set<string>();
    for (const source of scanned) {
      const pkg = source.packages[0] ?? source.id;
      const key = ledgerKey(profile, pkg);
      seenKeys.add(key);
      const areas = source.areas.map(recordOf);
      pending.set(key, { name: pkg, areas });
      const drift = diffDeclarations(ledger.packages[key]?.areas, areas);
      if (isEmptyDrift(drift)) continue;
      const parts: string[] = [];
      if (drift.added.length > 0) parts.push(engineMsg('adapter.pluginDataDriftAdded', { count: String(drift.added.length) }));
      if (drift.removed.length > 0) parts.push(engineMsg('adapter.pluginDataDriftRemoved', { count: String(drift.removed.length) }));
      if (drift.moved.length > 0) parts.push(engineMsg('adapter.pluginDataDriftMoved', { count: String(drift.moved.length) }));
      driftWarnings.push(engineMsg('adapter.pluginDataDeclaredDrift', {
        name: pkg,
        detail: parts.join(' / '),
        sample: driftPaths(drift, MAX_LISTED_PATHS).join(', '),
      }));
    }
    // P1-9 & AUD-09 卸载可见：台账里有、本轮声明清单里已消失 ⇒ 核验对应目录在磁盘上是否仍存在；
    // 仍存在才报「原数据仍在磁盘上」，全部已清理则记入 removedKeys 供 recordLedger 清理台账。
    const profilePrefix = profile + '|';
    for (const [key, entry] of Object.entries(ledger.packages)) {
      if (!key.startsWith(profilePrefix) || seenKeys.has(key) || entry.areas.length === 0) continue;
      const cls = classifyDrift(entry.areas, []);
      if (cls.unclaimed.length === 0) continue;
      const stillPresent: DeclaredAreaRecord[] = [];
      for (const area of cls.unclaimed) {
        if (await unclaimedAreaExistsOnDisk(deps, ctx, area)) stillPresent.push(area);
      }
      if (stillPresent.length === 0) {
        removedKeys.push(key);
        continue;
      }
      const pkg = key.slice(profilePrefix.length);
      const listed = stillPresent.slice(0, MAX_LISTED_PATHS).map((a) => a.relPath);
      const sample = stillPresent.length > MAX_LISTED_PATHS
        ? [...listed, '+' + String(stillPresent.length - MAX_LISTED_PATHS)].join(', ')
        : listed.join(', ');
      driftWarnings.push(engineMsg('adapter.pluginDataDriftUnclaimed', {
        name: pkg,
        count: String(stillPresent.length),
        sample,
      }));
    }
    return { driftWarnings, pending, removedKeys };
  }

  /** 把本次声明写回台账（best-effort：写失败只影响下一次的「上次声明」，不影响本次收集） */
export async function recordLedger(
deps: PluginDataScanDeps,
ctx: HostContext, snap: DeclaredScanSnapshot | undefined): Promise<void> {
    if (snap === undefined) return;
    const { driftPending: pending, driftRemovedKeys: removedKeys } = snap;
    if (pending.size === 0 && removedKeys.length === 0) return;
    let ledger = EMPTY_LEDGER;
    try {
      const bytes = await ctx.fs.readFile(DECLARATION_LEDGER_REL);
      ledger = parseLedger(JSON.parse(new TextDecoder().decode(bytes)) as unknown);
    } catch {
      ledger = EMPTY_LEDGER;
    }
    if (removedKeys.length > 0) {
      const nextPackages = { ...ledger.packages };
      for (const key of removedKeys) delete nextPackages[key];
      ledger = { version: 1, packages: nextPackages };
    }
    const at = new Date().toISOString();
    for (const [key, entry] of pending) ledger = withPackage(ledger, key, entry.areas, at);
    try {
      await ctx.fs.writeFile(DECLARATION_LEDGER_REL, new TextEncoder().encode(JSON.stringify(ledger)));
    } catch {
      // 台账是辅助状态：写不进（只读档案 / 权限）只丢下一次的对比，不阻断导出
    }
  }

  /**
   * storages/ 的顶层枚举告警（审计 AU-6）。
   *
   * 为什么必须有：storages/ 整片被 extras 认领，而本来源只声明了其中 5 条 —— 其余条目
   * （如 mcp_connector.json.bak-*）若不报，就谁也导不出、用户也看不见（静默丢弃）。
   * 三条规则：读到的白名单外条目 → storagesUncovered（只列名字）；*.lock → storagesSkipped；
   * 读不出的目录 → dirsUnreadable（连名字都没读到，不计入 uncovered）。
   * 宿主没实现 listRecursiveDetailed 时静默返回：不猜、不假装是空目录。
   */
export async function storagesWarnings(
deps: PluginDataScanDeps,
ctx: HostContext): Promise<string[]> {
    const listing = ctx.fs.listRecursiveDetailed;
    if (listing === undefined) return [];
    let result;
    try {
      result = await listing.call(ctx.fs, 'storages');
    } catch (error) {
      return [engineMsg('adapter.storagesUnreadable', { code: codeOf(error) })];
    }
    const out: string[] = [];
    const prefix = 'storages/';
    const entries = result.paths.filter((path) => path.startsWith(prefix));
    const unreadable = result.unreadableDirs.filter((path) => path === prefix.slice(0, -1) || path.startsWith(prefix));
    const sources = await allSources(deps, ctx);
    const declared = new Set<string>();
    for (const source of sources) {
      for (const area of source.areas) {
        if (area.root !== 'dshHome' || !area.relPath.startsWith(prefix)) continue;
        declared.add(area.relPath.slice(prefix.length).split('/')[0] ?? '');
      }
    }
    const uncovered = new Set<string>();
    const locks = new Set<string>();
    for (const path of entries) {
      const top = path.slice(prefix.length).split('/')[0] ?? '';
      if (top === '' || declared.has(top)) continue;
      if (top.startsWith('session_projcache')) continue;
      if (top.endsWith('.lock')) { locks.add(top); continue; }
      uncovered.add(top);
    }
    if (entries.length > STORAGES_LISTING_MAX_ENTRIES) {
      out.push(engineMsg('adapter.storagesListingTruncated', {
        count: String(entries.length),
        limit: String(STORAGES_LISTING_MAX_ENTRIES),
      }));
    }
    if (uncovered.size > 0) {
      const names = [...uncovered].sort();
      out.push(engineMsg('adapter.storagesUncovered', {
        count: String(names.length),
        sample: names.slice(0, MAX_LISTED_PATHS).join(', '),
      }));
    }
    if (locks.size > 0) {
      const names = [...locks].sort();
      out.push(engineMsg('adapter.storagesSkipped', {
        count: String(names.length),
        sample: names.slice(0, MAX_LISTED_PATHS).join(', '),
      }));
    }
    if (unreadable.length > 0) {
      out.push(engineMsg('adapter.dirsUnreadable', {
        type: 'storages',
        count: String(unreadable.length),
        detail: unreadable.slice(0, MAX_LISTED_PATHS).join(', '),
      }));
    }
    return out;
  }

  /**
   * 区域是否被环境变量覆盖（覆盖 → 返回变量名；未覆盖 / 未声明 → null）。
   *
   * 判定口径：变量**存在且解析结果与默认位置不同**才算覆盖 —— 仅仅 `EXAMPLE_DATA_DIR=~/.example`
   * 这种「设成同一个值」的写法不该让区域凭空消失（那会让用户以为「没有数据」）。
   * 解析只做 `~` 展开与分隔符归一（不做 realpath：不读盘、不猜）。
   */
