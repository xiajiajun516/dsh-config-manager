import path from 'node:path';
import { osHomeDirOf } from '../../core/backup.ts';
import { isForbiddenAbsolutePath, storedAbsoluteToOsPath, type PluginDataArea, type PluginDataRoot } from '../../core/plugin-data-registry.ts';
import type { FileSystemFacade, HostContext } from '../../core/types.ts';
import { checkAncestorSymlinks, createTargetSafetyChecker, nearestExistingRealpath } from '../../utils/target-safety.ts';

export function facadeOf(ctx: HostContext, root: PluginDataRoot): FileSystemFacade | undefined {
  if (root === 'absolute') return undefined;
  return root === 'dshHome' ? ctx.fs : ctx.homeFs;
}

export function facadeForAbsoluteArea(
  ctx: HostContext,
  area: PluginDataArea,
): { facade: FileSystemFacade; areaRootAbs: string } | null {
  const osPath = storedAbsoluteToOsPath(area.relPath);
  if (osPath === null) return null;
  const areaRootAbs = path.resolve(osPath);
  if (isForbiddenAbsolutePath(areaRootAbs, osHomeDirOf(ctx))) return null;
  const facade = ctx.absoluteFsOf?.(areaRootAbs);
  if (facade === undefined) return null;
  return { facade, areaRootAbs };
}

export function facadeForAbsoluteFile(
  ctx: HostContext,
  area: PluginDataArea,
  innerRel: string,
): { facade: FileSystemFacade; areaRootAbs: string; facadeRootAbs: string; fileRel: string } | null {
  const absInfo = facadeForAbsoluteArea(ctx, area);
  if (absInfo === null) return null;
  if (innerRel !== '') {
    return {
      facade: absInfo.facade,
      areaRootAbs: absInfo.areaRootAbs,
      facadeRootAbs: absInfo.areaRootAbs,
      fileRel: innerRel,
    };
  }
  const parentDir = path.dirname(absInfo.areaRootAbs);
  if (isForbiddenAbsolutePath(parentDir, osHomeDirOf(ctx))) return null;
  const parentFacade = ctx.absoluteFsOf?.(parentDir);
  if (parentFacade === undefined) return null;
  return {
    facade: parentFacade,
    areaRootAbs: absInfo.areaRootAbs,
    facadeRootAbs: parentDir,
    fileRel: path.basename(absInfo.areaRootAbs),
  };
}

export function absoluteAreaSafetyError(
    areaRootAbs: string,
    osHome: string,
    innerRel?: string,
  ): 'outside-home' | 'link' | 'unreadable' | null {
    if (isForbiddenAbsolutePath(areaRootAbs, osHome)) return 'outside-home';
    const rootAnc = checkAncestorSymlinks(areaRootAbs);
    if (rootAnc !== null) return rootAnc === 'target-symlink' ? 'link' : 'unreadable';
    const nearestReal = nearestExistingRealpath(areaRootAbs);
    if (nearestReal !== null && isForbiddenAbsolutePath(nearestReal, osHome)) return 'outside-home';
    if (innerRel !== undefined && innerRel !== '') {
      const targetAbs = path.resolve(areaRootAbs, innerRel);
      const innerAnc = checkAncestorSymlinks(targetAbs, areaRootAbs);
      if (innerAnc !== null) return innerAnc === 'target-symlink' ? 'link' : 'unreadable';
      const denied = createTargetSafetyChecker(areaRootAbs)(targetAbs);
      if (denied !== null) {
        return denied === 'parent-escape' ? 'outside-home' : denied === 'target-symlink' ? 'link' : 'unreadable';
      }
    }
    return null;
  }

  /** 结构化提示只进本次调用的作用域（绝不放实例字段：审计 P2-7 的并发串台） */
