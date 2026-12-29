import { osHomeDirOf } from '../../core/backup.ts';
import { CUSTOM_DATA_SOURCE_ID, parseCustomDataRules, readCustomDataRules, writeCustomDataRules, type CustomDataRuleDeclaration, type CustomDataRuleSnapshot } from '../../core/custom-data-rules.ts';
import { EXTERNAL_ENTRY_THRESHOLD } from '../../core/bundle-memory.ts';
import {
  areaOfPath, areasForSection, buildIdentityTable, cacheHolesOf, dshHomePrefixInOsHome, isExcludedRel, isForbiddenDshHomeClaim, isUnderCacheHole, isWithinAnyPrefix, splitRootRef,
  type PluginDataArea, type PluginDataSection,
} from '../../core/plugin-data-registry.ts';
import type { ApplyResult, FileSystemFacade, HostContext, ImportContext, PlanItem } from '../../core/types.ts';
import type { FilesSection } from '../../schema/types.ts';
import { errnoCodeOf, isENOENT } from '../../utils/guards.ts';
import { sha256Hex } from '../../utils/hashing.ts';
import { isReservedInternalRel, normalizePath } from '../../utils/paths.ts';
import { listFilesDetailed } from '../link-report.ts';
import { engineMsg } from '../messages.ts';
import { codeOf, isSensitiveRef, isSqliteDbRel, judgeBundleAreas } from './bundle-review.ts';
import { absoluteAreaSafetyError, facadeForAbsoluteFile, facadeOf } from './facade-helpers.ts';
import { CUSTOM_DATA_RULE_FILE_TARGET, type BundleAreaJudgement, type PluginDataEntry } from './types.ts';

function matchBundleAreaAnomaly(
  anomalies: readonly BundleAreaJudgement[],
  root: 'osHome' | 'dshHome' | 'absolute',
  rel: string,
): BundleAreaJudgement | null {
  const normalizedRel = normalizePath(rel);
  let best: BundleAreaJudgement | null = null;
  let bestLen = -1;
  for (const anomaly of anomalies) {
    if (anomaly.area.root !== root) continue;
    const areaRel = normalizePath(anomaly.area.relPath).replace(/\/+$/, '');
    if (areaRel === '') continue;
    if (normalizedRel !== areaRel && !normalizedRel.startsWith(areaRel + '/')) continue;
    if (areaRel.length > bestLen) {
      best = anomaly;
      bestLen = areaRel.length;
    }
  }
  return best;
}

export interface PluginDataRestoreDeps {
  readonly sectionId: PluginDataSection;
  readonly displayName: string;
  readonly builtin: readonly import('../../core/plugin-data-registry.ts').PluginDataSource[];
  readonly stableIdentity: boolean;
  readonly runInScope: <T>(scope: import('./types.ts').CollectScope, fn: () => Promise<T>) => Promise<T>;
  readonly unitIdOf: (relativePath: string) => string;
  readonly allowedEntries: (ctx: HostContext) => Promise<readonly PluginDataEntry[]>;
  readonly allSources: (ctx: HostContext) => Promise<readonly import('../../core/plugin-data-registry.ts').PluginDataSource[]>;
  readonly identityTableFor: (entries: readonly PluginDataEntry[]) => import('../../core/plugin-data-registry.ts').IdentityTable;
  readonly superAnalyzeImport: (data: FilesSection, ctx: ImportContext) => Promise<PlanItem[]>;
  readonly superApplyItem: (item: PlanItem, ctx: ImportContext) => Promise<ApplyResult>;
}

export function includeAllows(area: PluginDataArea, rel: string): boolean {
    const includes = area.includeRel ?? [];
    if (includes.length === 0) return true;
    if (rel === area.relPath) return false;
    const inner = rel.startsWith(area.relPath + '/') ? rel.slice(area.relPath.length + 1) : rel;
    return isWithinAnyPrefix(inner, includes);
  }

  /** 导入目标是否「存在但读不出」（按根 + 目录记忆化；只在白名单已通过后调用） */
export async function targetUnreadable(
    deps: PluginDataRestoreDeps,
    facade: FileSystemFacade | undefined,
    keyPrefix: string,
    rel: string,
    memo: Map<string, string | null>,
  ): Promise<string | null> {
    const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
    if (dir === '') return null;
    const key = keyPrefix + '|' + dir;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;
    if (facade === undefined) {
      memo.set(key, null);
      return null;
    }
    // null = 可读（含「不存在」：不存在允许创建）；字符串 = 读不出的错误码
    let code: string | null = null;
    try {
      if (await facade.exists(dir)) {
        try {
          await listFilesDetailed(facade, dir);
        } catch (err) {
          code = codeOf(err);
        }
      }
    } catch (err) {
      // exists 本身抛错 = 状态不确定；按「读不出」处理（宁可跳过也不盲写）
      code = codeOf(err);
    }
    memo.set(key, code);
    return code;
  }

  /**
   * 导入分析 + **写入路径白名单**（本分区唯一的越界防线）。
   *
   * 判据：路径必须是本机可解析的某个区域（内置来源，或已安装插件的自述声明）之下、按 `(root, rel)`
   * 精确匹配，且未被该区域的 excludeRel 排除、不在 cache 洞里、不是敏感文件。
   * 不满足 → Error（计划里可见、执行期不写），绝不「尽力而为」地写出去。
   *
   * 三格决策（§3.4）：目标不存在 → 允许创建并写入；存在且目录可读 → 正常写；
   * 存在但目录读不出 → 该项 Skip（`adapter.pluginDataTargetUnreadable`），其余照写。
   * 判定不依赖任何导出期状态 —— 跨机恢复时本进程没有「上次列过什么」，白名单必须能独立重算。
   */
export async function analyzeImportPluginData(
deps: PluginDataRestoreDeps,
data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    const target = ctx.target;
    let sources = await deps.allSources(target);
    let entries = areasForSection(sources, deps.sectionId);
    let missingRules: { rule: CustomDataRuleSnapshot; finalName: string }[] = [];
    if (deps.sectionId === 'customData') {
      const localSnapshot = await readCustomDataRules(target.homeDir);
      const manifestRules = Array.isArray(ctx.manifest?.customDataRules) ? ctx.manifest.customDataRules : [];
      const bundleParsed = parseCustomDataRules({ rules: manifestRules });
      const localIds = new Set(localSnapshot.rules.map((rule) => rule.id));
      const takenNames = new Set(localSnapshot.rules.map((rule) => rule.name));
      for (const rule of bundleParsed.rules) {
        if (localIds.has(rule.id)) continue;
        let finalName = rule.name;
        if (takenNames.has(finalName)) {
          let n = 2;
          while (takenNames.has(`${rule.name} (${n})`)) n += 1;
          finalName = `${rule.name} (${n})`;
        }
        takenNames.add(finalName);
        missingRules.push({ rule, finalName });
      }
      if (missingRules.length > 0) {
        // 本机规则 + 包内缺失规则声明一起解析：沿用同一套跨规则重叠/身份判据，只是不落盘。
        const staged = parseCustomDataRules({
          rules: [
            ...localSnapshot.rules.map((rule) => ({
              id: rule.id,
              name: rule.name,
              dataDirsVersion: rule.dataDirsVersion,
              dataDirs: rule.dataDirs,
            })),
            ...missingRules.map(({ rule, finalName }) => ({
              id: rule.id,
              name: finalName,
              dataDirsVersion: rule.dataDirsVersion,
              dataDirs: rule.dataDirs,
            })),
          ],
        });
        sources = staged.sources;
        entries = areasForSection(sources, deps.sectionId);
      }
    }
    const holes = cacheHolesOf(sources);
    const memo = new Map<string, string | null>();
    // `P1-3` 包内区域清单的三条校验（老包降级 / 未装插件 / 声明已变）。
    // 三条都**不构成整包拒收**：事实进宿主日志，用户可见的可动作提示由 UI 那一层负责。
    const judged = judgeBundleAreas(ctx.manifest?.areas, buildIdentityTable(sources), deps.sectionId);
    if (judged.legacy) {
      ctx.log?.info('plugin-data: bundle carries no areas[] manifest, area list re-derived from local declarations');
    }
    for (const anomaly of judged.anomalies) {
      ctx.log?.warn('plugin-data: bundle area does not match this machine', {
        area: anomaly.area.identity,
        verdict: anomaly.verdict,
        pkg: anomaly.area.pkg,
      });
    }
    // 用**本机**白名单表铺作用域：unitIdOf 在这里按 (根, 相对路径) 归区域，不读实例字段（审计 P2-7）。
    return deps.runInScope({ entries, warnings: [] }, async () => {
      const out: PlanItem[] = [];
      for (const file of data.files) {
        const ref = file.relativePath;
        const id = `${deps.sectionId}:${ref}`;
        const unitId = `${deps.sectionId}:${deps.unitIdOf(ref)}`;
        const fail = (description: string): PlanItem => ({
          id, unitId, kind: 'Error', adapter: deps.sectionId, description, severity: 'error',
        });
        const decoded = splitRootRef(ref);
        if (decoded === null) {
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        if (decoded.root !== 'absolute') {
          const facade = facadeOf(target, decoded.root);
          // 旧宿主没有系统 home 门面：osHome 目标一律拒绝并说明（dshHome 走 ctx.fs，不受影响）
          if (facade === undefined) {
            out.push(fail(engineMsg('adapter.pluginDataNoOsHome')));
            continue;
          }
        }
        const area = areaOfPath(entries, decoded.root, decoded.rel);
        const declaredForbidden = area !== null && area.source.id.startsWith('declared:')
          && isForbiddenDshHomeClaim(decoded.root, decoded.rel, dshHomePrefixInOsHome(osHomeDirOf(target), target.homeDir));
        const securityBlocked = isSensitiveRef(decoded.rel)
          || (decoded.root === 'dshHome' && isReservedInternalRel(normalizePath(decoded.rel)));
        if (securityBlocked) {
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        if (area === null) {
          const anomaly = matchBundleAreaAnomaly(judged.anomalies, decoded.root, decoded.rel);
          if (anomaly?.verdict === 'unknown-package') {
            out.push({
              id,
              unitId,
              kind: 'MissingDependency',
              adapter: deps.sectionId,
              description: engineMsg('adapter.pluginDataPluginMissing', { pkg: anomaly.area.pkg, path: ref }),
              severity: 'warning',
              missingDependency: anomaly.area.pkg,
              target: { adapter: deps.sectionId, ref },
            });
            continue;
          }
          if (anomaly?.verdict === 'declaration-changed') {
            out.push(fail(engineMsg('adapter.pluginDataDeclarationChanged', { pkg: anomaly.area.pkg, path: ref })));
            continue;
          }
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        if (
          declaredForbidden
          || isExcludedRel(area.area, decoded.rel)
          || !includeAllows(area.area, decoded.rel)
          || isUnderCacheHole(decoded.root, decoded.rel, holes)
        ) {
          out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
          continue;
        }
        let facade: FileSystemFacade | undefined;
        let facadeRel = decoded.rel;
        let unreadableKeyPrefix: string = decoded.root;
        if (decoded.root === 'absolute') {
          const innerRel = decoded.rel === area.area.relPath ? '' : decoded.rel.slice(area.area.relPath.length + 1);
          const absFile = facadeForAbsoluteFile(target, area.area, innerRel);
          if (absFile === null) {
            out.push(fail(engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel })));
            continue;
          }
          if (absoluteAreaSafetyError(absFile.areaRootAbs, osHomeDirOf(target), innerRel) !== null) {
            out.push(fail(engineMsg('adapter.pluginDataPathNotAllowed', { path: ref })));
            continue;
          }
          facade = absFile.facade;
          facadeRel = absFile.fileRel;
          unreadableKeyPrefix = 'absolute|' + absFile.facadeRootAbs;
        } else {
          facade = facadeOf(target, decoded.root);
        }
        if (facade === undefined) {
          out.push(fail(engineMsg('adapter.pluginDataNoOsHome')));
          continue;
        }
        // 三格决策的第一格：目标目录存在但读不出 → 该项 Skip（其余照写）
        const unreadable = await targetUnreadable(deps, facade, unreadableKeyPrefix, facadeRel, memo);
        if (unreadable !== null) {
          out.push({
            id, unitId, kind: 'Skip', adapter: deps.sectionId,
            description: engineMsg('adapter.pluginDataTargetUnreadable', { path: ref, code: unreadable }),
            severity: 'warning',
            ...(area.source.groupLabel === undefined ? {} : { group: area.source.groupLabel }),
            // 带 target：Skip 永不写目标（planItemWritesTarget 对 Skip 恒 false），但缺口视图要靠
            // target.ref 才能把这条「目录读不出、没写」变成可点击的 importGaps 行。
            target: { adapter: deps.sectionId, ref },
          });
          continue;
        }
        const verdict = await decide(deps, facade, facadeRel, ref, file.contentHash, ctx);
        out.push({
          id, unitId, kind: verdict.kind, adapter: deps.sectionId,
          description: verdict.description,
          severity: verdict.kind === 'Error' ? 'error' : verdict.kind === 'Conflict' ? 'warning' : 'info',
          ...(area.source.groupLabel === undefined ? {} : { group: area.source.groupLabel }),
          ...(verdict.kind === 'Skip' ? {} : { target: { adapter: deps.sectionId, ref } }),
        });
      }
      if (missingRules.length === 0) return out;
      // 只为「本次确有可导入文件」的缺失规则生成创建项；按单元选择时它们与文件项同组。
      const usedRuleIds = new Set<string>();
      for (const item of out) {
        if (item.kind === 'Error' || item.target === undefined || item.target.adapter !== deps.sectionId) continue;
        const decoded = splitRootRef(item.target.ref);
        if (decoded === null) continue;
        const hit = areaOfPath(entries, decoded.root, decoded.rel);
        const sourceId = hit?.source.id;
        const prefix = CUSTOM_DATA_SOURCE_ID + '-';
        if (sourceId !== undefined && sourceId.startsWith(prefix)) usedRuleIds.add(sourceId.slice(prefix.length));
      }
      const createItems: PlanItem[] = [];
      for (const { rule, finalName } of missingRules) {
        if (!usedRuleIds.has(rule.id)) continue;
        createItems.push({
          id: `customData:rule:${rule.id}`,
          adapter: 'customData',
          kind: 'Create',
          severity: 'info',
          description: ctx.msg('adapter.customDataRuleCreate', { name: finalName }),
          label: finalName,
          group: finalName,
          target: { adapter: 'customData', ref: CUSTOM_DATA_RULE_FILE_TARGET },
          mergeTarget: true,
          customDataRule: {
            id: rule.id,
            name: finalName,
            dataDirsVersion: rule.dataDirsVersion,
            dataDirs: [...rule.dataDirs],
          },
        });
      }
      return [...createItems, ...out];
    });
  }

  /**
   * 一条包内条目的本机比对结论（Create / Skip / Conflict / Error）。
   *
   * 为什么不用基类 \`analyzeImport\` 逐条判定（2026-11 E2E 实测）：基类把 \`relativePath\` 当「本机根内
   * 相对路径」直接喂给 \`ctx.target.fs\`，而本分区的包内身份是**带根**的（dshHome 以 \`@$/\` 为前缀）——
   * 把编码后的 ref 交给基类，读盘必然 ENOENT，所有条目都被判成 Create，目标机既有文件因此**不会**
   * 被判冲突，一次导入就静默覆盖。所以这里按 (root, rel) 自己换门面判定，其余语义与基类逐条对齐：
   * 读不出只放行 ENOENT → Create，其余 errno → Error（「读不出」≠「不存在」）。
   */
export async function decide(
    deps: PluginDataRestoreDeps,
    facade: FileSystemFacade,
    rel: string,
    ref: string,
    importedHash: string,
    ctx: ImportContext,
  ): Promise<{ kind: 'Create' | 'Skip' | 'Conflict' | 'Error'; description: string }> {
    const msg = ctx.msg;
    const external = ctx.externalEntries?.get(ref);
    let local: Uint8Array | null = null;
    try {
      if (external !== undefined) {
        const size = facade.statSize === undefined ? null : await facade.statSize(rel);
        if (size === null) {
          local = await facade.readFile(rel);
          if (local.byteLength !== external.size) {
            return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
          }
        } else if (size !== external.size) {
          // 体积已不等 ⇒ 判冲突，不必再读一份全量内容（同基类旁路分支的短路）
          return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
        } else if (external.size > EXTERNAL_ENTRY_THRESHOLD) {
          // 体积相等且超大：门面没有流式哈希口，整读会把峰值拉回条目大小 ⇒ 保守判冲突
          // （冲突不默认覆盖，用户仍可逐项选「用导入覆盖」），绝不静默覆盖。
          return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
        }
      }
      if (local === null) local = await facade.readFile(rel);
    } catch (error) {
      if (isENOENT(error)) {
        return { kind: 'Create', description: msg('adapter.fileCreate', { type: deps.displayName, path: rel }) };
      }
      return {
        kind: 'Error',
        description: msg('adapter.fileUnreadable', { type: deps.displayName, path: rel, code: errnoCodeOf(error) ?? 'EIO' }),
      };
    }
    if (sha256Hex(local ?? new Uint8Array()) === importedHash) {
      return { kind: 'Skip', description: msg('adapter.fileSame', { path: rel }) };
    }
    return { kind: 'Conflict', description: msg('adapter.fileDiff', { path: rel }) };
  }

  /** 把一条缺失的 customData 规则合并进规则文件（保留其它规则；同 id 不覆盖；冲突则拒绝且不改文件）。 */
export async function applyCustomDataRule(
    deps: PluginDataRestoreDeps,
    rule: NonNullable<PlanItem['customDataRule']>,
    ctx: ImportContext,
  ): Promise<ApplyResult> {
    const snapshot = await readCustomDataRules(ctx.target.homeDir);
    if (snapshot.fileError !== undefined) {
      return { ok: false, message: ctx.msg('adapter.customDataRuleFileUnreadable', { name: rule.name }) };
    }
    const raw = snapshot.raw;
    const rawRules = raw !== null && typeof raw === 'object' && !Array.isArray(raw)
      && Array.isArray((raw as { rules?: unknown }).rules)
      ? (raw as { rules: unknown[] }).rules
      : [];
    if (rawRules.some((entry) => (
      entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      && (entry as { id?: unknown }).id === rule.id
    ))) {
      // 同 id 规则已存在（可能并发写入）：本地规则定义是权威，绝不覆盖。
      return { ok: true };
    }
    const names = new Set<string>();
    for (const entry of rawRules) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const name = (entry as { name?: unknown }).name;
      if (typeof name === 'string' && name.trim() !== '') names.add(name.trim());
    }
    let finalName = rule.name;
    if (names.has(finalName)) {
      let n = 2;
      while (names.has(`${rule.name} (${n})`)) n += 1;
      finalName = `${rule.name} (${n})`;
    }
    const declaration: CustomDataRuleDeclaration = {
      id: rule.id,
      name: finalName,
      dataDirsVersion: rule.dataDirsVersion,
      dataDirs: rule.dataDirs,
    };
    const nextRules = [...rawRules, declaration];
    const parsed = parseCustomDataRules({ rules: nextRules });
    const invalidNewRule = parsed.ruleErrors.some((error) => error.index === nextRules.length - 1);
    const overlapsExisting = parsed.dropped.some((drop) => (
      drop.ruleId === rule.id && drop.reason === 'duplicate-rule-path'
    ));
    if (parsed.fileError !== undefined || invalidNewRule || overlapsExisting) {
      return { ok: false, message: ctx.msg('adapter.customDataRuleConflict', { name: finalName }) };
    }
    try {
      await writeCustomDataRules(ctx.target.homeDir, {
        rules: nextRules as CustomDataRuleDeclaration[],
      });
    } catch (error) {
      return {
        ok: false,
        message: ctx.msg('adapter.customDataRuleWriteFailed', {
          name: finalName,
          reason: error instanceof Error ? error.message : String(error),
        }),
      };
    }
    return { ok: true };
  }

  /** 应用前再查一遍白名单（纵深防御：plan 可能来自消费者手工构造/缓存反序列化） */
export async function applyPluginDataItem(
deps: PluginDataRestoreDeps,
item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    if (deps.sectionId === 'customData' && item.customDataRule !== undefined) {
      return applyCustomDataRule(deps, item.customDataRule, ctx);
    }
    const target = item.target;
    const ref = target?.ref;
    if (target === undefined || ref === undefined) return deps.superApplyItem(item, ctx);
    const decoded = splitRootRef(ref);
    if (decoded === null) {
      return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
    }
    if (decoded.root !== 'absolute' && facadeOf(ctx.target, decoded.root) === undefined) {
      return { ok: false, message: engineMsg('adapter.pluginDataNoOsHome') };
    }
    const entries = await deps.allowedEntries(ctx.target);
    const sources = await deps.allSources(ctx.target);
    const area = areaOfPath(entries, decoded.root, decoded.rel);
    const declaredForbidden = area !== null && area.source.id.startsWith('declared:')
      && isForbiddenDshHomeClaim(decoded.root, decoded.rel, dshHomePrefixInOsHome(osHomeDirOf(ctx.target), ctx.target.homeDir));
    if (
      area === null
      || declaredForbidden
      || isExcludedRel(area.area, decoded.rel)
      || !includeAllows(area.area, decoded.rel)
      || isUnderCacheHole(decoded.root, decoded.rel, cacheHolesOf(sources))
      // AU-8：与 analyzeImport 同口径的纵深防御 —— dshHome 根的保留内部路径（sessions/ 等）
      // 由 DSH 自己维护，即便有人手工构造 plan 也不许经本分区写回。
      || (decoded.root === 'dshHome' && isReservedInternalRel(normalizePath(decoded.rel)))
      || isSensitiveRef(decoded.rel)
    ) {
      return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
    }
    let facade: FileSystemFacade | undefined;
    let writeRel = decoded.rel;
    let osHomeDir: string | undefined;
    if (decoded.root === 'absolute') {
      const innerRel = decoded.rel === area.area.relPath ? '' : decoded.rel.slice(area.area.relPath.length + 1);
      const absFile = facadeForAbsoluteFile(ctx.target, area.area, innerRel);
      if (absFile === null) {
        return { ok: false, message: engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel }) };
      }
      if (absoluteAreaSafetyError(absFile.areaRootAbs, osHomeDirOf(ctx.target), innerRel) !== null) {
        return { ok: false, message: engineMsg('adapter.pluginDataPathNotAllowed', { path: ref }) };
      }
      facade = absFile.facade;
      writeRel = absFile.fileRel;
      osHomeDir = absFile.facadeRootAbs;
    } else {
      facade = facadeOf(ctx.target, decoded.root);
      osHomeDir = decoded.root === 'dshHome' ? ctx.target.homeDir : ctx.target.osHomeDir;
    }
    if (facade === undefined) {
      return { ok: false, message: engineMsg('adapter.pluginDataNoOsHome') };
    }
    // 换门面 + 换回根内相对路径：基类的写入/比对逻辑一字不动。
    // 分区载荷里的 relativePath 是**带根**的包内身份（`@$/` / `//` 前缀），而基类按 ref 在 files 里查表，
    // 所以这里给它一份「只把这一个条目改写成根内相对路径」的临时视图。
    const section = ctx.sections.get(deps.sectionId) as FilesSection | undefined;
    const sections = new Map(ctx.sections);
    if (section !== undefined) {
      sections.set(deps.sectionId, {
        ...section,
        files: section.files.map((f) => (f.relativePath === ref ? { ...f, relativePath: writeRel } : f)),
      });
    }
    // AU-1：外部大条目的旁路表键是**包内身份**（带根前缀），基类按「根内相对路径」查表 ⇒
    // 这里把这一条重映射过去；否则基类取不到临时文件，会把空的 file.data 写成 0 字节文件
    // 还报 ok:true（>64 MiB 的条目必然命中）。只搬这一个键，其余条目原样保留。
    let externalEntries = ctx.externalEntries;
    const externalEntry = ctx.externalEntries?.get(ref);
    if (ctx.externalEntries !== undefined && externalEntry !== undefined) {
      const remapped = new Map(ctx.externalEntries);
      remapped.delete(ref);
      remapped.set(writeRel, externalEntry);
      externalEntries = remapped;
    }
    const res = await deps.superApplyItem(
      { ...item, target: { ...target, adapter: target.adapter ?? deps.sectionId, ref: writeRel } },
      { ...ctx, sections, externalEntries, target: { ...ctx.target, fs: facade, osHomeDir } },
    );
    if (res.ok && area.area.consistency === 'sqlite-wal' && isSqliteDbRel(writeRel)) {
      for (const sidecar of [`${writeRel}-wal`, `${writeRel}-shm`]) {
        try {
          if (await facade.exists(sidecar)) {
            await facade.remove(sidecar);
          }
        } catch {
          // 清理残留 WAL/SHM 碎片失败不阻断已成功写回的主库
        }
      }
    }
    return res;
  }
