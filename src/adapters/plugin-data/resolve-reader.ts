import fsSync from 'node:fs';
import path from 'node:path';
import { osHomeDirOf } from '../../core/backup.ts';
import {
  dshHomePrefixInOsHome, isForbiddenDshHomeClaim, isValidFromSettingKey, MAX_RESOLVE_CONFIG_BYTES,
  normalizeEnvPath, normalizeResolveFrom, resolveAreaPosition,
  type PluginDataArea, type PluginDataSource,
} from '../../core/plugin-data-registry.ts';
import type { DataDirHint, HostContext, ReportDiagnostic } from '../../core/types.ts';
import { patchChainIndex, patchChainNamespacesOfPackage, type PatchChainEntry } from '../../core/patch-chain.ts';
import { isENOENT } from '../../utils/guards.ts';
import { parseJsonSafe } from '../../utils/json.ts';
import { engineMsg } from '../messages.ts';
import { clipReportValue, declaredPackageOf } from './bundle-review.ts';
import { createTargetSafetyChecker } from '../../utils/target-safety.ts';
import { MAX_DECLARATION_WARNINGS, RESOLVE_FAILURE_REASON_KEYS, type CollectScope, type ResolveReadFailureReason, type ResolveReadResult } from './types.ts';

export interface PluginDataResolveDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly getScope: () => CollectScope | undefined;
  readonly pushHint: (hint: DataDirHint) => void;
  readonly pushDiagnostic: (diag: ReportDiagnostic) => void;
}

export async function applyPosition(
    deps: PluginDataResolveDeps,
    ctx: HostContext,
    sources: readonly PluginDataSource[],
    patternWarnings: string[],
    patternHints: DataDirHint[],
  ): Promise<{
    readonly sources: PluginDataSource[];
    readonly resolveWarnings: string[];
    readonly resolveWarningsOverflow: number;
    readonly positionDiagnostics: ReportDiagnostic[];
    readonly forbiddenDropped: readonly { readonly packageName: string; readonly path: string }[];
  }> {
    const resolveWarnings: string[] = [];
    let resolveWarningsOverflow = 0;
    const positionDiagnostics: ReportDiagnostic[] = [];
    const forbiddenDropped: { packageName: string; path: string }[] = [];
    const cache = new Map<string, ResolveReadResult>();
    const homeAbs = osHomeDirOf(ctx);
    const out: PluginDataSource[] = [];
    // issue #276：DSH 的设置命名空间 = profile 插件条目 id（不保证等于包名）；每轮至多读一次生效链，
    // 按包名缓存候选命名空间，只认链上 name 归属本包的条目 id，读不到映射时回退包名（旧宿主行为）。
    const settingNamespaces = new Map<string, Promise<readonly string[]>>();
    const readChain = ctx.patchFile?.readPatchChain;
    let chainIndexPromise: Promise<Map<string, PatchChainEntry> | null> | undefined;
    const settingNamespacesFor = (packageName: string): Promise<readonly string[]> => {
      const memo = settingNamespaces.get(packageName);
      if (memo !== undefined) return memo;
      const pending = (async (): Promise<readonly string[]> => {
        if (typeof readChain !== 'function') return [packageName];
        chainIndexPromise ??= (async () => {
          try {
            return patchChainIndex(await readChain.call(ctx.patchFile));
          } catch {
            return null;
          }
        })();
        const index = await chainIndexPromise;
        if (index === null) return [packageName];
        const ids = patchChainNamespacesOfPackage(index, packageName);
        return ids.length > 0 ? ids : [packageName];
      })();
      settingNamespaces.set(packageName, pending);
      return pending;
    };
    for (const source of sources) {
      const declaredPkg = declaredPackageOf(source);
      const pkgName = declaredPkg ?? source.id;
      const resolvedByIndex = new Map<number, { area: PluginDataArea; movedByOwn: boolean }>();
      for (let i = 0; i < source.areas.length; i += 1) {
        const area = source.areas[i]!;
        const envHit = envPositionOf(deps.env, ctx, area, source.id.startsWith('declared:'));
        if (envHit !== null && envHit.kind === 'invalid') {
          const msg = engineMsg('adapter.pluginDataEnvInvalid', {
            name: pkgName,
            path: area.relPath,
            env: envHit.name,
            reason: envHit.reason,
          });
          patternWarnings.push(msg);
          positionDiagnostics.push({
            code: 'position.env-invalid',
            severity: 'error',
            packageName: pkgName,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'env',
            detail: { plugin: pkgName, path: area.relPath, env: envHit.name, reason: envHit.reason },
            message: msg,
          });
          continue;
        }
        const resolve = area.resolve;
        let value: string | null = envHit !== null ? envHit.value : null;
        if (envHit === null && resolve !== undefined) {
          const isFromSetting = 'fromSetting' in resolve;
          const resolveFromLabel = isFromSetting ? 'settings.yaml' : resolve.from;
          const resolveKeyLabel = isFromSetting ? resolve.fromSetting : resolve.key;
          const fromResolve = isFromSetting
            ? await readPluginSettingValue(
                deps, ctx, pkgName, resolve.fromSetting, cache,
                declaredPkg !== null ? await settingNamespacesFor(pkgName) : [pkgName],
              )
            : await readResolveValue(deps, ctx, resolve.from, resolve.key, cache);
          if (fromResolve.ok) {
            value = fromResolve.value;
          } else {
            const msg = engineMsg('adapter.pluginDataResolveFallback', {
              name: pkgName,
              path: area.relPath,
              from: resolveFromLabel,
              key: resolveKeyLabel,
              reason: engineMsg(RESOLVE_FAILURE_REASON_KEYS[fromResolve.reason]),
            });
            if (resolveWarnings.length < MAX_DECLARATION_WARNINGS) {
              resolveWarnings.push(msg);
            } else {
              resolveWarningsOverflow += 1;
            }
            // P2-03：结构化诊断（尤其是 error 级 resolve.unsafe-path）绝不因 20 条展示上限丢弃
            positionDiagnostics.push({
              code: `resolve.${fromResolve.reason}`,
              severity: fromResolve.reason === 'unsafe-path' ? 'error' : 'warning',
              packageName: pkgName,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'resolve',
              detail: {
                plugin: pkgName,
                path: area.relPath,
                from: resolveFromLabel,
                key: resolveKeyLabel,
                reason: fromResolve.reason,
              },
              message: msg,
            });
            // 安全边界失败（符号链接/junction/路径越界/无法验证对象）：绝不静默回退到 path 继续收集
            if (fromResolve.reason === 'unsafe-path') {
              continue;
            }
          }
        }
        if (value === null) {
          resolvedByIndex.set(i, { area, movedByOwn: false });
          continue;
        }
        const pos = resolveAreaPosition(area, value, homeAbs, ctx.platform ?? process.platform, {
          dshHomeAbs: ctx.homeDir,
          classifyDshHome: (source.protocolVersion ?? 1) >= 2,
        });
        if (pos.disposition === 'fallback') {
          // AUD-03：第一个非空 env 变量若无法落到合法子目录（例如恰好指向用户主目录本身），
          // 必须按 position.env-invalid 跳过该区域，绝不静默回退默认 path。
          if (envHit !== null) {
            const msg = engineMsg('adapter.pluginDataEnvInvalid', {
              name: pkgName,
              path: area.relPath,
              env: envHit.name,
              reason: 'invalid-target',
            });
            patternWarnings.push(msg);
            positionDiagnostics.push({
              code: 'position.env-invalid',
              severity: 'error',
              packageName: pkgName,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'env',
              detail: { plugin: pkgName, path: area.relPath, env: envHit.name, reason: 'invalid-target' },
              message: msg,
            });
            continue;
          }
          if (resolve !== undefined) {
            const resolveFromLabel = 'fromSetting' in resolve ? 'settings.yaml' : resolve.from;
            const resolveKeyLabel = 'fromSetting' in resolve ? resolve.fromSetting : resolve.key;
            const msg = engineMsg('adapter.pluginDataResolveFallback', {
              name: pkgName,
              path: area.relPath,
              from: resolveFromLabel,
              key: resolveKeyLabel,
              reason: engineMsg(RESOLVE_FAILURE_REASON_KEYS['invalid-value']),
            });
            if (resolveWarnings.length < MAX_DECLARATION_WARNINGS) {
              resolveWarnings.push(msg);
            } else {
              resolveWarningsOverflow += 1;
            }
            positionDiagnostics.push({
              code: 'resolve.invalid-value',
              severity: 'warning',
              packageName: pkgName,
              ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
              field: 'resolve',
              detail: {
                plugin: pkgName,
                path: area.relPath,
                from: resolveFromLabel,
                key: resolveKeyLabel,
                reason: 'invalid-value',
              },
              message: msg,
            });
          }
          resolvedByIndex.set(i, { area, movedByOwn: false });
          continue;
        }
        // F1-01：`not-allowed` / `forbidden` 不是「值不成立」，是「这个位置不被授权」。
        // 本轮该区域**零 ref**，告警保留：用户必须知道「这里有块数据没带」。
        if (pos.disposition === 'not-allowed' || pos.disposition === 'forbidden') {
          const vars = {
            name: pkgName,
            path: area.relPath,
            value: clipReportValue(value ?? ''),
          };
          const msg = engineMsg(
            pos.disposition === 'not-allowed'
              ? 'adapter.pluginDataResolveOutsideNotAllowed'
              : 'adapter.pluginDataResolveForbidden',
            vars,
          );
          patternWarnings.push(msg);
          positionDiagnostics.push({
            code: `position.${pos.disposition}`,
            severity: 'error',
            packageName: pkgName,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: envHit !== null ? 'env' : 'resolve',
            detail: {
              plugin: pkgName,
              path: area.relPath,
              disposition: pos.disposition,
              ...(envHit !== null ? { env: envHit.name } : {}),
            },
            message: msg,
          });
          patternHints.push({
            kind: 'notAuthorized',
            plugin: pkgName,
            area: area.relPath,
            field: 'allowOutsideHome: true',
            target: clipReportValue(value ?? ''),
          });
          continue;
        }
        const nextArea = pos.root === area.root && pos.relPath === area.relPath
          ? area
          : {
            ...area,
            root: pos.root,
            relPath: pos.relPath,
            declaredRelPath: area.declaredRelPath ?? area.relPath,
          };
        resolvedByIndex.set(i, { area: nextArea, movedByOwn: true });
      }
      // 前序展开保证父恒在子之前：单遍顺序完成父子位置联动。
      // - 未自带 env/resolve 的子区域随父搬家；父不可用时按 position.parent-unavailable 丢弃；
      // - 自带 env/resolve 并搬出父目录/跨根的子区域允许脱离父目录独立生效（剥离 parentIndex，后续仍走非父子重叠校验）。
      const areas: PluginDataArea[] = [];
      const oldToNew = new Map<number, number>();
      const detachParent = (a: PluginDataArea): PluginDataArea => {
        const { parentIndex: _pi, parentRelPath: _pr, ...rest } = a;
        return rest;
      };
      for (let i = 0; i < source.areas.length; i += 1) {
        const entry = resolvedByIndex.get(i);
        if (entry === undefined) continue;
        const { area, movedByOwn } = entry;
        if (area.parentIndex === undefined) {
          oldToNew.set(i, areas.length);
          areas.push(area);
          continue;
        }
        const newParentIdx = oldToNew.get(area.parentIndex);
        if (movedByOwn) {
          if (newParentIdx !== undefined) {
            const parentArea = areas[newParentIdx]!;
            const stillInside = area.root === parentArea.root && area.relPath.startsWith(parentArea.relPath + '/');
            oldToNew.set(i, areas.length);
            areas.push(stillInside ? { ...area, parentIndex: newParentIdx } : detachParent(area));
          } else {
            oldToNew.set(i, areas.length);
            areas.push(detachParent(area));
          }
          continue;
        }
        if (newParentIdx === undefined) {
          const parentPath = source.areas[area.parentIndex]?.relPath ?? String(area.parentIndex);
          const msg = engineMsg('adapter.pluginDataChildParentUnavailable', {
            name: pkgName,
            path: area.relPath,
            parent: parentPath,
          });
          patternWarnings.push(msg);
          positionDiagnostics.push({
            code: 'position.parent-unavailable',
            severity: 'warning',
            packageName: pkgName,
            ...(area.areaId !== undefined ? { areaId: area.areaId } : {}),
            field: 'children',
            detail: { plugin: pkgName, path: area.relPath, parent: parentPath },
            message: msg,
          });
          continue;
        }
        const parentArea = areas[newParentIdx]!;
        let candidate: PluginDataArea = { ...area, parentIndex: newParentIdx };
        if (area.parentRelPath !== undefined) {
          const expectedRel = parentArea.relPath + '/' + area.parentRelPath;
          if (parentArea.root !== area.root || expectedRel !== area.relPath) {
            candidate = {
              ...candidate,
              root: parentArea.root,
              relPath: expectedRel,
              declaredRelPath: area.declaredRelPath ?? area.relPath,
            };
          }
        }
        oldToNew.set(i, areas.length);
        areas.push(candidate);
      }
      // 禁认领闸门（只作用于自述声明）：dshHome 声明、以及 osHome 声明经本机前缀映射后落进
      // $DSH_HOME 控制面/噪声入口的，都在收集/导入白名单之前剔除并留诊断。
      // 内置/预留来源不经 applyPosition，不受此限（内置 storages 等照旧可认领）。
      const prefix = dshHomePrefixInOsHome(osHomeDirOf(ctx), ctx.homeDir);
      const allowed: PluginDataArea[] = [];
      for (const candidate of areas) {
        if (isForbiddenDshHomeClaim(candidate.root, candidate.relPath, prefix)) {
          forbiddenDropped.push({
            packageName: pkgName,
            path: candidate.declaredRelPath ?? candidate.relPath,
          });
        } else {
          allowed.push(candidate);
        }
      }
      out.push({ ...source, areas: allowed });
    }
    return { sources: out, resolveWarnings, resolveWarningsOverflow, positionDiagnostics, forbiddenDropped };
  }

  /**
   * 读 Move 3 `resolve.fromSetting`。
   *
   * DSH 的设置命名空间是 profile 插件条目 id（`entry.options.id`），不保证等于 npm 包名
   * （issue #276）：`namespaces` 由调用方按生效 patch 链的 `name → id` 解析得到；缺省只有包名
   * （旧宿主 / 读不到链时的兼容回退）。多个候选一致或只有一个有效时采用；取值冲突时返回
   * `ambiguous-namespace`，绝不静默挑一个。
   */
export async function readPluginSettingValue(
    deps: PluginDataResolveDeps,
    ctx: HostContext,
    packageName: string,
    settingKey: string,
    cache: Map<string, ResolveReadResult>,
    namespaces?: readonly string[],
  ): Promise<ResolveReadResult> {
    if (packageName === '' || packageName === 'unknown-package' || !isValidFromSettingKey(settingKey)) {
      return { ok: false, reason: 'unreadable' };
    }
    const candidates = [...new Set(
      namespaces !== undefined && namespaces.length > 0 ? namespaces : [packageName],
    )];
    const readOne = async (namespace: string): Promise<ResolveReadResult> => {
      const memo = `setting:${namespace}\u0000${settingKey}`;
      const hit = cache.get(memo);
      if (hit !== undefined) return hit;
      const res = await readSettingInNamespace(deps, ctx, namespace, settingKey);
      cache.set(memo, res);
      return res;
    };
    const outcomes: ResolveReadResult[] = [];
    for (const namespace of candidates) outcomes.push(await readOne(namespace));
    const values = new Set<string>();
    let firstFailure: ResolveReadResult | null = null;
    let firstMeaningfulFailure: ResolveReadResult | null = null;
    for (const outcome of outcomes) {
      if (outcome.ok) {
        values.add(outcome.value);
        continue;
      }
      firstFailure ??= outcome;
      // 全部候选都失败时，优先报告 non-key-absent（如 invalid-value）而不是被一个缺键掩盖
      if (outcome.reason !== 'key-absent') firstMeaningfulFailure ??= outcome;
    }
    if (values.size === 1) return { ok: true, value: [...values][0]! };
    if (values.size > 1) return { ok: false, reason: 'ambiguous-namespace' };
    return firstMeaningfulFailure ?? firstFailure ?? { ok: false, reason: 'key-absent' };
  }

  /** 在单个设置命名空间里读取并校验 `settingKey`（不缓存；供多候选聚合复用）。 */
async function readSettingInNamespace(
    deps: PluginDataResolveDeps,
    ctx: HostContext,
    namespace: string,
    settingKey: string,
  ): Promise<ResolveReadResult> {
    let raw: unknown;
    try {
      if (typeof ctx.readPluginSetting === 'function') {
        // 端口收到的是已解析的设置命名空间（profile 条目 id），不再是 npm 包名
        raw = await ctx.readPluginSetting(namespace, settingKey);
      } else if (ctx.settings !== undefined) {
        let nsValue: unknown;
        if (typeof ctx.settings.describeAll === 'function') {
          const scope = deps.getScope();
          const loadAll = async (): Promise<ReadonlyMap<string, unknown> | null> => {
            const items = await ctx.settings.describeAll!({ redactSecrets: true });
            const map = new Map<string, unknown>();
            for (const item of items) map.set(item.ns, item.info.value);
            return map;
          };
          const allPromise = scope !== undefined
            ? (scope.settingsAllPromise ??= loadAll())
            : loadAll();
          const allMap = await allPromise;
          nsValue = allMap?.get(namespace);
        } else if (typeof ctx.settings.describe === 'function') {
          const info = await ctx.settings.describe(namespace, { redactSecrets: true });
          nsValue = info?.value;
        } else {
          return { ok: false, reason: 'unreadable' };
        }
        let cur: unknown = nsValue;
        for (const seg of settingKey.split('.')) {
          if (seg === '__proto__' || seg === 'constructor' || seg === 'prototype') {
            return { ok: false, reason: 'unsafe-path' };
          }
          if (typeof cur !== 'object' || cur === null || Array.isArray(cur) || !Object.prototype.hasOwnProperty.call(cur, seg)) {
            cur = undefined;
            break;
          }
          cur = (cur as Record<string, unknown>)[seg];
        }
        raw = cur;
      } else {
        return { ok: false, reason: 'unreadable' };
      }
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
    if (raw === undefined) return { ok: false, reason: 'key-absent' };
    if (typeof raw !== 'string') return { ok: false, reason: 'invalid-value' };
    const trimmed = raw.trim();
    if (trimmed === '') return { ok: false, reason: 'empty' };
    if (trimmed.length > 4096 || /[\u0000-\u001f]/.test(trimmed)) return { ok: false, reason: 'invalid-value' };
    return { ok: true, value: trimmed };
  }

  /** 读 `resolve` 指向的配置键（P1-11）：返回成功值或七类失败原因之一（不抛）。 */
export async function readResolveValue(
    deps: PluginDataResolveDeps,
    ctx: HostContext,
    from: string,
    key: string,
    cache: Map<string, ResolveReadResult>,
  ): Promise<ResolveReadResult> {
    const memo = from + '\u0000' + key;
    const hit = cache.get(memo);
    if (hit !== undefined) return hit;
    const fail = (reason: ResolveReadFailureReason): ResolveReadResult => {
      const res: ResolveReadResult = { ok: false, reason };
      cache.set(memo, res);
      return res;
    };
    const safeFrom = normalizeResolveFrom(from);
    if (safeFrom === null) return fail('unsafe-path');
    const rel = safeFrom.startsWith('~/') ? safeFrom.slice(2) : safeFrom;
    const osHome = osHomeDirOf(ctx);
    if (osHome !== '' && fsSync.existsSync(osHome)) {
      const targetAbs = path.resolve(osHome, rel);
      const fence = createTargetSafetyChecker(osHome)(targetAbs);
      if (fence !== null) return fail('unsafe-path');
      // 逐段 lstat：阻止符号链接文件、符号链接祖先目录与 Windows junction 绕过读取边界
      let cur = osHome;
      for (const seg of rel.split('/')) {
        if (seg === '') continue;
        cur = path.join(cur, seg);
        try {
          if (fsSync.lstatSync(cur).isSymbolicLink()) return fail('unsafe-path');
        } catch (err) {
          if (isENOENT(err)) break;
          // 无法验证的安全对象（如 lstat 非 ENOENT 失败）：归入安全边界失败，拒绝读取且不回退
          return fail('unsafe-path');
        }
      }
    }
    const facade = ctx.homeFs;
    if (facade === undefined) return fail('unreadable');
    const statSize = facade.statSize;
    if (typeof statSize !== 'function') return fail('unreadable');
    let size: number | null;
    try {
      size = await statSize.call(facade, rel);
    } catch (err) {
      return fail(isENOENT(err) ? 'missing' : 'unreadable');
    }
    // null 同时表示「不存在」与「不是普通文件」：借 exists() 区分，不再混成同一句「读不到」
    if (size === null) {
      const exists = await facade.exists(rel).catch(() => false);
      return fail(exists ? 'not-regular' : 'missing');
    }
    if (size > MAX_RESOLVE_CONFIG_BYTES) return fail('too-large');
    let text: string;
    try {
      text = new TextDecoder().decode(await facade.readFile(rel));
    } catch (err) {
      return fail(isENOENT(err) ? 'missing' : 'unreadable');
    }
    let parsed: unknown;
    try {
      parsed = parseJsonSafe(text, { maxBytes: MAX_RESOLVE_CONFIG_BYTES });
    } catch {
      return fail('bad-json');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fail('bad-json');
    if (!Object.prototype.hasOwnProperty.call(parsed, key) || (parsed as Record<string, unknown>)[key] === undefined) {
      return fail('key-absent');
    }
    const raw = (parsed as Record<string, unknown>)[key];
    if (typeof raw !== 'string') return fail('invalid-value');
    const value = raw.trim();
    if (value === '') return fail('empty');
    const okRes: ResolveReadResult = { ok: true, value };
    cache.set(memo, okRes);
    return okRes;
  }


export function envPositionOf(
    env: Readonly<Record<string, string | undefined>>,
    ctx: HostContext,
    area: PluginDataArea,
    isDeclared: boolean = false,
  ): { readonly kind: 'override'; readonly name: string; readonly value: string } | { readonly kind: 'invalid'; readonly name: string; readonly reason: string } | null {
    // 自述声明的 env 相对路径统一以用户主目录（osHome）为基准，绝不因 parent 改变基准，也不借 $DSH_HOME 绕过主目录限制
    const base = isDeclared
      ? osHomeDirOf(ctx)
      : (area.root === 'absolute'
        ? ''
        : (area.root === 'dshHome' ? ctx.homeDir : osHomeDirOf(ctx)));
    const platform = ctx.platform ?? process.platform;
    for (const name of area.envOverrides ?? []) {
      const norm = normalizeEnvPath(env[name], base, area.relPath, platform);
      if (norm.kind === 'empty') continue;
      if (norm.kind === 'invalid') return { kind: 'invalid', name, reason: norm.reason };
      if (!norm.sameAsDefault) return { kind: 'override', name, value: norm.expanded };
    }
    return null;
  }
