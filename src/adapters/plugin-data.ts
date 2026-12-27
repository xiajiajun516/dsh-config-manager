/**
 * pluginData / pluginAssets 分区 adapter（第三方插件数据迁移）。
 * 已按职责拆入 `src/adapters/plugin-data/`，本文件保留 `PluginDataAdapter` 协调壳与对外导出面。
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';

import { osHomeDirOf } from '../core/backup.ts';
import { getEngineLocale } from '../core/engine-locale.ts';
import { buildPluginDataAreaManifest, checkPluginDataRootSafety, classifyPluginDataFile } from '../core/plugin-data-declared.ts';
import {
  BUILTIN_PLUGIN_DATA_SOURCES, areaKey, areaOfPath, areasForSection, buildIdentityTable,
  cacheHolesOf, encodeRootRef, isUnderCacheHole, resolveAreaLabel, splitRootRef, storedAbsoluteToOsPath,
  type IdentityRecord, type IdentityTable, type PluginDataArea, type PluginDataRoot, type PluginDataSection, type PluginDataSource,
} from '../core/plugin-data-registry.ts';
import type {
  ApplyResult, DataDirHint, ExportOptions, ExportSection, ExportUnit, HostContext,
  ImportContext, PlanItem, ReportDiagnostic, SectionPreview,
} from '../core/types.ts';
import type { FilesSection, ManifestArea } from '../schema/types.ts';
import { sectionMeta } from '../schema/section-registry.ts';
import { normalizePath } from '../utils/paths.ts';
import type { RecursiveListing } from '../utils/recursive-walk.ts';
import { FileCollectionAdapter } from './file-collection.ts';
import { listFilesDetailed } from './link-report.ts';
import { engineMsg } from './messages.ts';
import {
  DECLARED_TTL_MS,
  MAX_DECLARATION_WARNINGS,
  MAX_LISTED_PATHS,
  absoluteAreaSafetyError,
  addSqliteWalSizeEstimate,
  clipReportValue,
  envPositionOf,
  recordLedger,
  allSources,
  analyzeImportPluginData,
  applyPluginDataItem,
  codeOf,
  declaredPackageOf,
  facadeForAbsoluteArea,
  facadeForAbsoluteFile,
  facadeOf,
  isRegularFile,
  isSensitiveRef,
  isSqliteDbRel,
  isSqliteWalSidecarRel,
  judgeBundleAreas,
  reservedWarnings,
  storagesWarnings,
  tryReadSqliteSnapshot,
  type BundleAreaJudgement,
  type BundleAreaVerdict,
  type BundleAreasReview,
  type CollectScope,
  type DeclaredScanSnapshot,
  type PluginDataAdapterOptions,
  type PluginDataEntry,
  type PluginDataResolveDeps,
  type PluginDataRestoreDeps,
  type PluginDataScanDeps,
  type ResolveReadFailureReason,
  type ResolveReadResult,
} from './plugin-data/index.ts';
export {
  judgeBundleAreas,
  type BundleAreaJudgement,
  type BundleAreaVerdict,
  type BundleAreasReview,
  type PluginDataAdapterOptions,
  type PluginDataEntry,
  type ResolveReadFailureReason,
  type ResolveReadResult,
};

export class PluginDataAdapter extends FileCollectionAdapter {
  readonly id: PluginDataSection;
  readonly displayName: string;
  readonly defaultIncluded = false;
  readonly portability = 'deviceSpecific' as const;
  readonly baseDir = '';

  private readonly builtin: readonly PluginDataSource[];
  private readonly dynamicSources: ((ctx: HostContext) => Promise<readonly PluginDataSource[]> | readonly PluginDataSource[]) | undefined;
  private readonly declaredTtlMs: number;
  private readonly env: Readonly<Record<string, string | undefined>>;
  private readonly stableIdentity: boolean;
  private readonly identityTables = new WeakMap<readonly PluginDataEntry[], IdentityTable>();
  private readonly areasOf = new WeakMap<object, ManifestArea[]>();
  private declaredMemo: DeclaredScanSnapshot | undefined;
  private readonly scope = new AsyncLocalStorage<CollectScope>();
  private readonly unitsOf = new WeakMap<object, readonly PluginDataEntry[]>();

  constructor(section: PluginDataSection, options: PluginDataAdapterOptions = {}) {
    super();
    this.id = section;
    this.displayName = sectionMeta(section).displayName;
    this.builtin = options.sources ?? BUILTIN_PLUGIN_DATA_SOURCES;
    this.dynamicSources = options.dynamicSources;
    this.declaredTtlMs = options.declaredTtlMs ?? DECLARED_TTL_MS;
    this.env = options.env ?? process.env;
    this.stableIdentity = options.stableIdentity === true;
  }

  private get resolveDeps(): PluginDataResolveDeps {
    return {
      env: this.env,
      getScope: () => this.scope.getStore(),
      pushHint: (hint) => this.pushHint(hint),
      pushDiagnostic: (diag) => this.pushDiagnostic(diag),
    };
  }

  private get scanDeps(): PluginDataScanDeps {
    return {
      sectionId: this.id,
      builtin: this.builtin,
      dynamicSources: this.dynamicSources,
      declaredTtlMs: this.declaredTtlMs,
      resolveDeps: this.resolveDeps,
      getScope: () => this.scope.getStore(),
      getDeclaredMemo: () => this.declaredMemo,
      setDeclaredMemo: (snap) => { this.declaredMemo = snap; },
      pushHint: (hint) => this.pushHint(hint),
      pushDiagnostic: (diag) => this.pushDiagnostic(diag),
    };
  }

  private get restoreDeps(): PluginDataRestoreDeps {
    return {
      sectionId: this.id,
      displayName: this.displayName,
      builtin: this.builtin,
      stableIdentity: this.stableIdentity,
      runInScope: (scope, fn) => this.scope.run(scope, fn),
      unitIdOf: (relativePath) => this.unitIdOf(relativePath),
      allowedEntries: (ctx) => this.allowedEntries(ctx),
      allSources: (ctx) => allSources(this.scanDeps, ctx),
      identityTableFor: (entries) => this.identityTableFor(entries),
      superAnalyzeImport: (data, ctx) => super.analyzeImport(data, ctx),
      superApplyItem: (item, ctx) => super.applyItem(item, ctx),
    };
  }

  private static emptyListing(): RecursiveListing {
    return { paths: [], skippedLinks: [], skippedDepDirs: [], followedLinks: 0, unreadableDirs: [] };
  }

  protected override enforceReservedInternalRel(): boolean { return false; }
  protected override shouldPrefetchPreviewStat(): boolean { return false; }

  async resolveEffectiveSources(ctx: HostContext): Promise<readonly PluginDataSource[]> {
    return allSources(this.scanDeps, ctx);
  }

  private pushHint(hint: DataDirHint): void {
    const scope = this.scope.getStore();
    if (scope === undefined) return;
    if (scope.hints === undefined) scope.hints = [];
    scope.hints.push(hint);
  }

  private pushDiagnostic(diag: ReportDiagnostic): void {
    const scope = this.scope.getStore();
    if (scope === undefined) return;
    if (scope.diagnostics === undefined) scope.diagnostics = [];
    scope.diagnostics.push(diag);
  }

  private collectDiagnostics(scope: CollectScope): ReportDiagnostic[] {
    return [
      ...(scope.declared?.declarationDiagnostics ?? []),
      ...(scope.declared?.positionDiagnostics ?? []),
      ...(scope.diagnostics ?? []),
    ];
  }

  /**
   * 本轮的结构化提示：声明扫描快照那份（含 `notAuthorized` 与 `droppedRule`）+ 收集期那份（作用域）。
   *
   * 空数组、同一 (kind, plugin, area, field) 只留一条：界面按 kind 分组渲染，重复行只会是噪音。
   */
  private collectHints(scope: CollectScope): DataDirHint[] {
    const all = [...(scope.declared?.patternHints ?? []), ...(scope.hints ?? [])];
    const seen = new Set<string>();
    const out: DataDirHint[] = [];
    for (const hint of all) {
      const key = [hint.kind, hint.plugin, hint.area ?? '', hint.field ?? '', hint.envVar ?? ''].join('\u0000');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(hint);
    }
    return out;
  }

  /** 本分区可收集区域（内置 + 自述声明；父子扣除为 v1 固定语义） */
  private async allowedEntries(ctx: HostContext): Promise<readonly PluginDataEntry[]> {
    const sources = await allSources(this.scanDeps, ctx);
    return areasForSection(sources, this.id);
  }


  protected override async listRelPaths(ctx: HostContext): Promise<RecursiveListing> {
    // 作用域按调用持有（审计 P2-7）：没人包住本次调用时（直接调 listRelPaths 的测试）退化成丢弃用的空壳，
    // 绝不写回实例字段 —— 那正是并发串台的根因。
    const scope: CollectScope = this.scope.getStore() ?? { warnings: [] };
    const entries = await this.allowedEntries(ctx);
    scope.entries = entries;
    const sources = await allSources(this.scanDeps, ctx);
    const holes = cacheHolesOf(sources);
    const warnings: string[] = [];
    const paths: string[] = [];
    const listing = PluginDataAdapter.emptyListing();
    let noHomeWarned = false;
    let sensitiveSkipped = 0;
    let sensitiveSample = '';
    let overlapSkipped = 0;
    /**
     * 因**归属收敛**（`V3-D-01` 父子扣除）不再重复的文件数。
     *
     * 与 `overlapSkipped` 分开数、合并成一条报告：前者是「同一区域内撞名，只留一份」，这里是
     * 「这块已经归子区域了」。归属扣除是 v1 固定语义（P0-2b 的临时开关已被 `7b1fcb2e` 移除），
     * 这里统计的是实际被扣除的文件数，用于让用户看到包体积为什么变小。
     */
    let ownerConverged = 0;
    const seen = new Set<string>();
    const pushUnique = (ref: string): void => {
      if (seen.has(ref)) { overlapSkipped += 1; return; }
      seen.add(ref);
      paths.push(ref);
    };
    let unreadableAreas = 0;
    const declaredSnap = scope.declared;
    for (const w of await reservedWarnings(this.scanDeps, ctx)) warnings.push(w);
    for (const w of await storagesWarnings(this.scanDeps, ctx)) warnings.push(w);
    for (const w of declaredSnap?.driftWarnings ?? []) warnings.push(w);
    for (const w of declaredSnap?.declarationWarnings ?? []) warnings.push(w);
    for (const w of declaredSnap?.patternWarnings ?? []) warnings.push(w);
    for (const w of declaredSnap?.resolveWarnings ?? []) warnings.push(w);
    const unreadableSample: string[] = [];
    const shadowedAll = declaredSnap?.shadowed ?? [];
    const shadowedShown = shadowedAll.slice(0, MAX_DECLARATION_WARNINGS);
    for (const shadowed of shadowedShown) {
      const msg = engineMsg('adapter.pluginDataDeclaredShadowedDetail', {
        name: shadowed.name,
        path: shadowed.path,
        root: shadowed.root,
        sourceId: shadowed.shadowedBy.sourceId,
        ownerRoot: shadowed.shadowedBy.root,
        ownerPath: shadowed.shadowedBy.relPath,
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'overlap.shadowed',
        severity: 'info',
        packageName: shadowed.name,
        detail: {
          plugin: shadowed.name,
          path: shadowed.path,
          root: shadowed.root,
          shadowedBySource: shadowed.shadowedBy.sourceId,
          shadowedByRoot: shadowed.shadowedBy.root,
          shadowedByPath: shadowed.shadowedBy.relPath,
        },
        message: msg,
      });
    }
    const omittedDeclWarnings =
      (declaredSnap?.declarationWarningsOverflow ?? 0)
      + (declaredSnap?.resolveWarningsOverflow ?? 0)
      + Math.max(0, shadowedAll.length - shadowedShown.length);
    if (omittedDeclWarnings > 0) {
      const shownDeclWarnings =
        (declaredSnap?.declarationWarnings.length ?? 0)
        + (declaredSnap?.patternWarnings.length ?? 0)
        + (declaredSnap?.resolveWarnings.length ?? 0)
        + shadowedShown.length;
      const total = shownDeclWarnings + omittedDeclWarnings;
      const msg = engineMsg('adapter.pluginDataWarningsTruncated', {
        omitted: String(omittedDeclWarnings),
        total: String(total),
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'declaration.warnings-truncated',
        severity: 'info',
        detail: { omitted: omittedDeclWarnings, total },
        message: msg,
      });
    }
    for (const entry of entries) {
      const { area } = entry;
      const absInfo = area.root === 'absolute' ? facadeForAbsoluteArea(ctx, area) : null;
      const facade = area.root === 'absolute' ? absInfo?.facade : facadeOf(ctx, area.root);
      if (facade === undefined) {
        if (area.root === 'absolute') {
          // 主目录外的区域：宿主未提供受限通道或命中禁区，逐条点名并产出结构化诊断（P1-04）
          const msg = engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: area.relPath });
          warnings.push(msg);
          this.pushDiagnostic({
            code: 'position.absolute-unsupported',
            severity: 'warning',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'allowOutsideHome',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: area.relPath },
            message: msg,
          });
          continue;
        }
        // 旧宿主没有系统 home 门面：osHome 区域整块不可读（dshHome 走 ctx.fs，不受影响）
        if (!noHomeWarned) {
          warnings.push(engineMsg('adapter.pluginDataNoOsHome'));
          noHomeWarned = true;
        }
        continue;
      }
      const rel = area.relPath;
      const scanRoot = area.root === 'absolute' ? '' : rel;
      // 自述声明来源的 env 已经在 applyPosition 里变成「位置」了；只剩内置来源仍走
      // 「发现被覆盖就跳过」—— 内置区域是已取证来源，跳过比按未知路径收集更保守。
      if (!entry.source.id.startsWith('declared:')) {
        const env = envPositionOf(this.env, ctx, area);
        if (env !== null) {
          if (env.kind === 'invalid') {
            const msg = engineMsg('adapter.pluginDataEnvInvalid', {
              name: entry.source.id,
              path: rel,
              env: env.name,
              reason: env.reason,
            });
            warnings.push(msg);
            this.pushDiagnostic({
              code: 'position.env-invalid',
              severity: 'error',
              packageName: declaredPackageOf(entry.source) ?? entry.source.id,
              field: 'env',
              detail: { plugin: entry.source.id, path: rel, env: env.name, reason: env.reason },
              message: msg,
            });
            continue;
          }
          warnings.push(engineMsg('adapter.pluginDataEnvOverridden', { path: rel, env: env.name }));
          // `P1-12b`：让用户看见「哪个变量把它搬走了、现在指向哪」——这是他能动手改的那一项。
          this.pushHint({
            kind: 'envOverride',
            plugin: declaredPackageOf(entry.source) ?? entry.source.id,
            area: rel,
            envVar: env.name,
            target: clipReportValue(env.value),
          });
          continue;
        }
      }
      if (isUnderCacheHole(area.root, rel, holes)) continue;
      // P0-3：在真实磁盘上校验区域根本身及祖先段（拒绝符号链接 / Windows junction / 路径逃逸）
      if (area.root === 'absolute' && absInfo !== null) {
        const skipReason = absoluteAreaSafetyError(absInfo.areaRootAbs, osHomeDirOf(ctx));
        if (skipReason !== null) {
          listing.skippedLinks.push({ path: rel, reason: skipReason });
          this.pushDiagnostic({
            code: 'scan.unsafe-path',
            severity: 'error',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'path',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel, reason: skipReason },
            message: engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }),
          });
          continue;
        }
      } else {
        const rootAbs = area.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx);
        const safety = checkPluginDataRootSafety(rootAbs, rel);
        if (!safety.safe) {
          listing.skippedLinks.push({ path: rel, reason: safety.reason });
          this.pushDiagnostic({
            code: 'scan.unsafe-path',
            severity: 'error',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'path',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel, reason: safety.rawReason },
            message: engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }),
          });
          continue;
        }
      }
      // 这条区域本次真正收进了几个文件：required 的判据是「声明了却一个都没收到」
      let areaPushed = 0;
      if (await isRegularFile(facade, scanRoot)) {
        if (isSensitiveRef(rel)) {
          sensitiveSkipped += 1;
          if (sensitiveSample === '') sensitiveSample = rel;
          continue;
        }
        // 文件本身就是区域根：`include` 描述的是「目录里的哪些子路径」，对单文件没有意义 ⇒ 不参与过滤
        const ref = encodeRootRef(area.root, rel);
        if (ref !== null) {
          if (area.consistency === 'sqlite-wal' && isSqliteDbRel(rel)) {
            scope.sqliteWalRefs ??= new Set();
            scope.sqliteWalRefs.add(ref);
          }
          pushUnique(ref);
          areaPushed += 1;
        }
        continue;
      }
      let sub: RecursiveListing;
      try {
        // P0-3：dsh.dataDirs MVP 默认不跟随目录符号链接、Windows junction 及其他目录重解析点；
        // 同时按 deductedRel 做扫描期目录剪枝，避免父区域重复遍历已划出的子区域/大缓存子树。
        const pruneDirs = (area.deductedRel ?? []).map((d) => (scanRoot === '' ? d : scanRoot + '/' + d));
        sub = await listFilesDetailed(facade, scanRoot, {
          followLinks: false,
          ...(pruneDirs.length > 0 ? { pruneDirs } : {}),
        });
      } catch (err) {
        // 区域目录存在但读不出：**不得静默当空**（那会让「清单完整」变成假象）
        unreadableAreas += 1;
        const errCode = codeOf(err);
        const msg = engineMsg('adapter.pluginDataListingUnavailable', { path: rel, code: errCode });
        if (unreadableSample.length < MAX_LISTED_PATHS) {
          unreadableSample.push(rel);
          warnings.push(msg);
        }
        this.pushDiagnostic({
          code: 'scan.unreadable',
          severity: 'error',
          packageName: declaredPackageOf(entry.source) ?? entry.source.id,
          ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
          field: 'path',
          detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel, code: errCode },
          message: msg,
        });
        continue;
      }
      listing.skippedLinks.push(...sub.skippedLinks);
      listing.skippedDepDirs.push(...sub.skippedDepDirs);
      listing.unreadableDirs.push(...sub.unreadableDirs);
      listing.followedLinks += sub.followedLinks;
      for (const rawP of sub.paths) {
        const p = area.root === 'absolute' ? `${rel}/${rawP}` : rawP;
        // `include` 是**区域相对**白名单，而 p 是根内相对：先把区域前缀剥掉再比
        const inner = area.root === 'absolute'
          ? rawP
          : (p === rel ? '' : p.startsWith(rel + '/') ? p.slice(rel.length + 1) : p);
        const verdict = classifyPluginDataFile(area, area.root, p, inner, holes);
        if (verdict === 'deducted') {
          ownerConverged += 1;
          continue;
        }
        if (verdict === 'sensitive') {
          sensitiveSkipped += 1;
          if (sensitiveSample === '') sensitiveSample = p;
          continue;
        }
        if (verdict !== 'keep') continue;
        if (area.consistency === 'sqlite-wal' && isSqliteWalSidecarRel(p)) {
          // WAL / SHM 碎片文件随在线一致快照合并进主库，不单独裸拷进包
          continue;
        }
        const ref = encodeRootRef(area.root, p);
        if (ref !== null) {
          if (area.consistency === 'sqlite-wal' && isSqliteDbRel(p)) {
            scope.sqliteWalRefs ??= new Set();
            scope.sqliteWalRefs.add(ref);
          }
          pushUnique(ref);
          areaPushed += 1;
        }
      }
      // required：声明方说「这块目录必须存在」；仅在目录确实不存在时告警（空目录或全过滤不误报缺失，见 P2-04）。
      if (area.required === true && areaPushed === 0) {
        const existsOnDisk = await facade.exists(scanRoot).catch(() => false);
        if (!existsOnDisk) {
          const msg = engineMsg('adapter.pluginDataRequiredMissing', {
            name: resolveAreaLabel(area.label, getEngineLocale()) ?? rel,
          });
          warnings.push(msg);
          this.pushDiagnostic({
            code: 'area.required-missing',
            severity: 'warning',
            packageName: declaredPackageOf(entry.source) ?? entry.source.id,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'required',
            detail: { plugin: declaredPackageOf(entry.source) ?? entry.source.id, path: rel },
            message: msg,
          });
        }
      }
    }
    // 同一份文件只能进包一次：同一条区域里撞名时，包内重名条目会让读侧直接拒收
    // （zip.ts 的 duplicateEntryName），备份通道会静默自毁 —— 这里先收口并留痕。
    if (overlapSkipped > 0) {
      warnings.push(engineMsg('adapter.pluginDataAreaOverlap', { count: String(overlapSkipped) }));
    }
    // 归属收敛（父子扣除）为 v1 固定语义，统计实际扣除的文件数
    if (ownerConverged > 0) {
      warnings.push(engineMsg('adapter.pluginDataOwnerConverged', { count: String(ownerConverged) }));
    }
    // P0-3：非父子重叠冲突已安全跳过并产出结构化诊断
    const overlapConflicts = this.scope.getStore()?.overlapConflicts ?? [];
    for (const conflict of overlapConflicts) {
      const msg = engineMsg('adapter.pluginDataOverlapConflict', {
        name: conflict.pkg,
        path: conflict.area.relPath,
        other: conflict.otherSourceId,
        otherPath: conflict.otherPath,
        reason: conflict.reason,
      });
      warnings.push(msg);
      this.pushDiagnostic({
        code: 'overlap.conflict',
        severity: 'error',
        packageName: conflict.pkg,
        ...(conflict.area.areaId !== undefined ? { areaId: conflict.area.areaId } : {}),
        field: 'path',
        detail: {
          plugin: conflict.pkg,
          path: conflict.area.relPath,
          otherSource: conflict.otherSourceId,
          otherPath: conflict.otherPath,
          reason: conflict.reason,
        },
        message: msg,
      });
    }
    if (sensitiveSkipped > 0) {
      warnings.push(engineMsg('adapter.pluginDataSensitiveSkipped', {
        count: String(sensitiveSkipped), sample: sensitiveSample,
      }));
    }
    listing.paths = paths;
    scope.warnings = warnings;
    // 台账写回放在收集末尾：只有这次真的走完了收集，才把「本次声明」记成下一次的「上次声明」
    await recordLedger(this.scanDeps, ctx, declaredSnap);
    return listing;
  }

  /**
   * 敏感文件判据：路径形态（`.credentials.yaml` / `~/.ssh/...`）**或**文件名形态（`id_rsa`、
   * `secrets.json`、`*.pem`）。两道都必须有 —— 声明 `.dsh` 时靠前者，声明 `.ssh` / 某个包目录时
   * 靠后者（`<pkg>/id_rsa` 路径形态并不敏感）。
   */

  /**
   * 单元 = 区域（按根 + 最长前缀归属）。
   *
   * 用「本轮清单写入的区域表」而不是重新解析：listRelPaths 与本函数在同一次 collect 里成对调用，
   * 重算会让两次解析结果不一致时出现「单元 id 不在清单里」（选择器勾不上）。测试/异常路径下
   * 作用域可能没有区域表（例如直接调 listUnits），此时退回**内置来源**的最长前缀 —— 与清单口径同源。
   */
  protected override unitIdOf(relativePath: string): string {
    const entries = this.scope.getStore()?.entries
      ?? areasForSection(this.builtin, this.id);
    const decoded = splitRootRef(relativePath);
    if (decoded === null) return normalizePath(relativePath);
    const hit = areaOfPath(entries, decoded.root, decoded.rel);
    if (hit === null) return relativePath;
    // `stableIdentity` 开：身份走 `DataIdentity`（锚在声明路径上，`resolve` 搬家不换身份）。
    // 关（缺省）：保持旧形态，一字不改 —— 旧 unitIdOf 并行留一版，迁移期不许有静默行为变化。
    if (this.stableIdentity) {
      const record = this.identityRecordFor(entries, hit.area);
      if (record !== null) return record.identity.key;
    }
    // 声明方给了稳定 id 就用它（目录改名不换单元身份）；否则回退到根 + 相对路径。
    // 自述来源的 id 必须带包名：section 是共享的，两个插件同写 `id: "runtime"` 时只写 areaId
    // 会算出同一个单元 id（A 的勾选管到 B 的数据）—— 与 selection-model 的树侧同一条规则
    const pkg = declaredPackageOf(hit.source);
    const id = hit.area.areaId !== undefined
      ? 'id:' + (pkg !== null ? pkg + '/' : '') + hit.area.areaId
      : areaKey(hit.area.root, hit.area.relPath);
    return id === null ? relativePath : id;
  }

  /**
   * 一轮清单的身份表（按区域表缓存：一张表服务整轮，不逐文件重算）。
   *
   * 表从**本轮区域表**建而不是从实例字段：同样的 (根, 相对路径) 在两路并发里可能属于不同来源，
   * 实例字段会串台（审计 P2-7 的同一条根因）。
   */
  private identityTableFor(entries: readonly PluginDataEntry[]): IdentityTable {
    const cached = this.identityTables.get(entries);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    const sources: PluginDataSource[] = [];
    for (const entry of entries) {
      if (seen.has(entry.source.id)) continue;
      seen.add(entry.source.id);
      sources.push(entry.source);
    }
    const table = buildIdentityTable(sources);
    this.identityTables.set(entries, table);
    return table;
  }

  private identityRecordFor(
    entries: readonly PluginDataEntry[],
    area: PluginDataArea,
  ): IdentityRecord | null {
    for (const record of this.identityTableFor(entries).records) {
      if (record.root === area.root && record.relPath === area.relPath) return record;
    }
    return null;
  }

  /**
   * `P1-3` 写入侧：把本轮实际导出到本分区的区域摊成包内清单。
   *
   * 只写身份与位置，**不含内容**；`relPath` 是导出时的物理位置，`identity` 才是跨机器认得出的那串。
   * 必须按本轮实际导出的 `files` 收窄：未勾选的插件、空区域及归属另一分区的区域绝不得混入 `manifest.areas[]`。
   */
  private buildAreaManifest(
    entries: readonly PluginDataEntry[],
    files: readonly { relativePath: string }[],
  ): ManifestArea[] {
    return buildPluginDataAreaManifest(this.id, entries, files, this.identityTableFor(entries));
  }

  /** `P1-3` 导出侧入口（`exporter` 通过可选能力调用；没有清单就返回空，不产字段） */
  areaManifestOf(section: ExportSection): ManifestArea[] {
    return this.areasOf.get(section) ?? [];
  }

  /** `P1-1b`：本适配器是否开启了身份稳定（缺省 false；未开启前宿主不下发迁移预览）。 */
  isStableIdentityEnabled(): boolean {
    return this.stableIdentity;
  }

  /** `P1-1b`：返回某次 preview/export 产物对应的本轮身份表（零额外 I/O，复用本轮作用域缓存）。 */
  identityTableOf(section: ExportSection): IdentityTable | undefined {
    const entries = this.unitsOf.get(section);
    return entries === undefined ? undefined : this.identityTableFor(entries);
  }


  /**
   * 读一个成员文件：**按根换门面**（基类的其余逻辑 —— 体积、哈希、字节闸门 —— 一字不动）。
   *
   * 能走到这里说明 listRelPaths 产出过条目，因此解不出根 / 缺门面即**抛错**，
   * 不再造一个「空文件」出来（那会把缺通道伪装成空内容）。
   */
  protected override async readMember(
    ctx: HostContext, rel: string, mode: 'content' | 'size', statTimes?: Map<string, number>,
  ): Promise<{ data: Uint8Array; sizeBytes: number; contentHash: string }> {
    const decoded = splitRootRef(rel);
    if (decoded === null) throw new Error(engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }));
    const scope = this.scope.getStore();
    const isSqliteWalEntry = scope?.sqliteWalRefs?.has(rel) === true && isSqliteDbRel(decoded.rel);
    const useSqliteSnapshot = mode === 'content' && isSqliteWalEntry;
    if (decoded.root === 'absolute') {
      const entries = scope?.entries ?? await this.allowedEntries(ctx);
      const hit = areaOfPath(entries, 'absolute', decoded.rel);
      if (hit === null) throw new Error(engineMsg('adapter.pluginDataPathNotAllowed', { path: rel }));
      const innerRel = decoded.rel === hit.area.relPath ? '' : decoded.rel.slice(hit.area.relPath.length + 1);
      const absFile = facadeForAbsoluteFile(ctx, hit.area, innerRel);
      if (absFile === null) {
        throw new Error(engineMsg('adapter.pluginDataAbsoluteUnsupported', { path: decoded.rel }));
      }
      const areaRootAbs = storedAbsoluteToOsPath(hit.area.relPath);
      const srcAbs = areaRootAbs === null ? '' : (innerRel === '' ? areaRootAbs : path.resolve(areaRootAbs, innerRel));
      if (useSqliteSnapshot) {
        const snap = await tryReadSqliteSnapshot(srcAbs, rel);
        if (snap !== null) return snap;
      }
      const base = await super.readMember({ ...ctx, fs: absFile.facade }, absFile.fileRel, mode, statTimes);
      return mode === 'size' && isSqliteWalEntry ? addSqliteWalSizeEstimate(srcAbs, base) : base;
    }
    const facade = facadeOf(ctx, decoded.root);
    if (facade === undefined) {
      throw new Error(engineMsg('adapter.pluginDataNoOsHome'));
    }
    const rootAbs = decoded.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx);
    const srcAbs = rootAbs === '' ? '' : path.resolve(rootAbs, decoded.rel);
    if (useSqliteSnapshot) {
      const snap = await tryReadSqliteSnapshot(srcAbs, rel);
      if (snap !== null) return snap;
    }
    const base = await super.readMember({ ...ctx, fs: facade }, decoded.rel, mode, statTimes);
    return mode === 'size' && isSqliteWalEntry ? addSqliteWalSizeEstimate(srcAbs, base) : base;
  }

  /** 在 `preview(size)` 模式下将未 checkpoint 的 `-wal` 体积计入预估上界。 */

  override async export(ctx: HostContext, options: ExportOptions): Promise<ExportSection<FilesSection>> {
    // 每次导出各持一份作用域（审计 P2-7）：告警与区域表都属于**这一次**调用，收尾时从它合并/登记
    const scope: CollectScope = { warnings: [] };
    const out = await this.scope.run(scope, () => super.export(ctx, options));
    const diagnostics = this.collectDiagnostics(scope);
    const merged: ExportSection<FilesSection> = {
      ...out,
      warnings: [...out.warnings, ...scope.warnings],
      hints: this.collectHints(scope),
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
    if (scope.entries !== undefined) this.unitsOf.set(merged, scope.entries);
    if (scope.entries !== undefined) this.areasOf.set(merged, this.buildAreaManifest(scope.entries, merged.data.files));
    return merged;
  }

  /** 给单元附着所属插件/内置来源名（供导出/备份/同步树形选择器归组，避免未装插件或内置来源被平铺）。 */
  private attachUnitGroups(units: ExportUnit[], activeEntries: readonly PluginDataEntry[]): ExportUnit[] {
    const groupByUnitKey = new Map<string, { group: string; root: PluginDataRoot }>();
    for (const entry of activeEntries) {
      const group = entry.source.groupLabel ?? entry.source.packages[0] ?? entry.source.id;
      if (group === '') continue;
      const ref = encodeRootRef(entry.area.root, entry.area.relPath);
      if (ref === null) continue;
      const unitKey = this.unitIdOf(ref);
      if (!groupByUnitKey.has(unitKey)) groupByUnitKey.set(unitKey, { group, root: entry.area.root });
    }
    return units.map((u) => {
      const info = groupByUnitKey.get(u.label);
      return info === undefined ? u : { ...u, group: info.group, dataRoot: info.root };
    });
  }

  override async preview(ctx: HostContext, options: ExportOptions): Promise<SectionPreview<FilesSection>> {
    const scope: CollectScope = { warnings: [] };
    const out = await this.scope.run(scope, () => super.preview(ctx, options));
    const diagnostics = this.collectDiagnostics(scope);
    const section: ExportSection<FilesSection> = {
      ...out.section,
      warnings: [...out.section.warnings, ...scope.warnings],
      hints: this.collectHints(scope),
      ...(diagnostics.length > 0 ? { diagnostics } : {}),
    };
    if (scope.entries !== undefined) this.unitsOf.set(section, scope.entries);
    if (scope.entries !== undefined) this.areasOf.set(section, this.buildAreaManifest(scope.entries, section.data.files));
    const activeEntries = scope.entries ?? areasForSection(this.builtin, this.id);
    const items = out.items === undefined
      ? undefined
      : this.scope.run({ entries: activeEntries, warnings: [] }, () => this.attachUnitGroups(out.items!, activeEntries));
    return { ...out, ...(items === undefined ? {} : { items }), section };
  }

  /**
   * 收集结束后按**那一次收集**的区域表归组（审计 P2-7）。
   *
   * listUnits 通常在 export/preview 返回之后才被调用（作用域已退出），因此 export/preview 把区域表
   * 挂在产物对象上；这里重新铺作用域再交给基类，unitIdOf 规则只有一处实现。
   * 拿不到登记（例如消费者自己构造的 section、来自快照反序列化）→ 交给基类，走内置来源的兜底口径。
   */
  override listUnits(section: ExportSection<FilesSection>): ExportUnit[] {
    const entries = this.unitsOf.get(section);
    const activeEntries = entries ?? areasForSection(this.builtin, this.id);
    const run = (): ExportUnit[] => this.attachUnitGroups(super.listUnits(section), activeEntries);
    if (entries === undefined) return run();
    return this.scope.run({ entries, warnings: [] }, run);
  }

  /**
   * include 子路径白名单（写侧同口径）：`includeRel` 是**区域相对**前缀，空清单 = 全部允许。
   *
   * 区域本身就是一个文件时，白名单非空一律不放行 —— 文件没有「子路径」可匹配，
   * 否则声明 `include` 的文件区域会变成「写什么都过」的后门。
   */

  override async analyzeImport(data: FilesSection, ctx: ImportContext): Promise<PlanItem[]> {
    return analyzeImportPluginData(this.restoreDeps, data, ctx);
  }

  override async applyItem(item: PlanItem, ctx: ImportContext): Promise<ApplyResult> {
    return applyPluginDataItem(this.restoreDeps, item, ctx);
  }
}
