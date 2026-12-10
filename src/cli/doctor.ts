/**
 * `dcm doctor`（P2-4 / AC-DX2）：离线体检插件的 `dsh.dataDirs` 声明。
 *
 * 零 DSH 运行时依赖：只读指定 `package.json`（或指定 profile 下已安装插件的 `package.json`），
 * 对每条问题产出「第 N 条 / 哪个字段 / 稳定机器码 + 原因 / 怎么改」四要素。
 */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  KNOWN_DECLARED_AREA_KEYS,
  parseDeclaredAreas,
  type PluginDataDroppedArea,
} from '../core/plugin-data-registry.ts';

export interface DoctorIssue {
  readonly severity: 'error' | 'warning';
  readonly packageName: string;
  /** `dsh.dataDirs` 中第几条（1-based；无法归因到具体条目时为 0） */
  readonly index: number;
  readonly field: string;
  readonly code: string;
  readonly reason: string;
  readonly fix: string;
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly filesScanned: number;
  readonly validAreas: number;
  readonly issues: readonly DoctorIssue[];
}

export interface DoctorRunOptions {
  readonly profile?: string;
  readonly json?: boolean;
  readonly positionals?: readonly string[];
}

export interface DoctorIo {
  log: (line: string) => void;
  error: (line: string) => void;
}

function resolveHome(env: Record<string, string | undefined>): string {
  const fromEnv = env.DSH_HOME;
  return fromEnv !== undefined && fromEnv !== '' ? fromEnv : path.join(os.homedir(), '.dsh');
}

const DROP_REASON_GUIDE: Readonly<Record<PluginDataDroppedArea['reason'], { field: string; reason: string; fix: string }>> = {
  'not-an-object': {
    field: '$',
    reason: '数组元素不是对象',
    fix: '将该项改为包含 path 字段的对象 { "path": "..." }',
  },
  'reserved-prefix': {
    field: 'path',
    reason: 'path 使用了内部保留前缀 @$',
    fix: '移除 @$ 前缀，改写为相对系统主目录的路径（例如 .my-plugin）',
  },
  'invalid-path': {
    field: 'path',
    reason: 'path 不是合法的系统主目录内相对路径',
    fix: '使用不含 ~、..、反斜杠或盘符/前导斜杠的相对路径',
  },
  'invalid-id': {
    field: 'id',
    reason: 'id 格式不合法（仅允许小写字母开头及小写字母/数字/._-，最长 40）',
    fix: '将 id 改为符合 ^[a-z0-9][a-z0-9._-]{0,39}$ 的稳定标识',
  },
  'duplicate-id': {
    field: 'id',
    reason: '同一插件内存在重复的 id',
    fix: '为重复的区域分配互不相同的 id',
  },
  'unknown-parent': {
    field: 'parent',
    reason: 'parent 指向不存在或未显式声明 id 的父区域',
    fix: '确保父区域在同一 dsh.dataDirs 中且已显式写出匹配的 id',
  },
  'parent-cycle': {
    field: 'parent',
    reason: 'parent 引用构成循环',
    fix: '打破循环引用，保证父子声明呈严格树形结构',
  },
  'parent-not-ancestor': {
    field: 'path',
    reason: '子区域解析后的路径不在父区域目录内',
    fix: '将子区域 path 设为父区域内部的相对子路径，或取消 parent 声明',
  },
  'parent-is-cache': {
    field: 'parent',
    reason: '父区域 role=cache，默认不进包，无法在其下划分区域',
    fix: '将父区域改为 config/assets，或改为独立顶层声明',
  },
  'id-required': {
    field: 'id',
    reason: '设置了 allowOutsideHome: true 的区域必须提供固定 id',
    fix: '为该条目补写稳定的 "id" 字段',
  },
};

function findItemIndex(rawItems: readonly unknown[], dropPath: string): number {
  const m = /^\(dataDirs\[(\d+)\]\)$/.exec(dropPath);
  if (m !== null) return Number(m[1]) + 1;
  for (let i = 0; i < rawItems.length; i += 1) {
    const rec = rawItems[i] as { path?: unknown } | null;
    if (rec !== null && typeof rec === 'object' && typeof rec.path === 'string' && rec.path === dropPath) {
      return i + 1;
    }
  }
  return 0;
}

function findItemIndexByPath(rawItems: readonly unknown[], relPath: string): number {
  for (let i = 0; i < rawItems.length; i += 1) {
    const rec = rawItems[i] as { path?: unknown } | null;
    if (rec !== null && typeof rec === 'object' && typeof rec.path === 'string') {
      const norm = rec.path.replaceAll('\\', '/').replace(/\/+$/, '');
      if (norm === relPath || rec.path === relPath) return i + 1;
    }
  }
  return 0;
}

/** 对单个解析后的 package.json 对象做离线声明诊断 */
export function inspectDeclaredManifest(packageName: string, manifest: unknown): { validAreas: number; issues: DoctorIssue[] } {
  const issues: DoctorIssue[] = [];
  if (manifest === null || typeof manifest !== 'object') {
    issues.push({
      severity: 'error',
      packageName,
      index: 0,
      field: '$',
      code: 'invalid-manifest',
      reason: 'package.json 根节点不是 JSON 对象',
      fix: '确保文件顶层为合法 JSON 对象并包含 dsh.dataDirs 数组',
    });
    return { validAreas: 0, issues };
  }
  const dsh = (manifest as { dsh?: unknown }).dsh;
  if (dsh === undefined) return { validAreas: 0, issues };
  if (dsh === null || typeof dsh !== 'object') {
    issues.push({
      severity: 'error',
      packageName,
      index: 0,
      field: 'dsh',
      code: 'invalid-dsh',
      reason: 'dsh 字段必须是对象',
      fix: '将 dsh 改为对象，并在其下放置 dataDirs 数组',
    });
    return { validAreas: 0, issues };
  }
  const raw = (dsh as { dataDirs?: unknown }).dataDirs;
  if (raw === undefined) return { validAreas: 0, issues };
  if (!Array.isArray(raw)) {
    issues.push({
      severity: 'error',
      packageName,
      index: 0,
      field: 'dsh.dataDirs',
      code: 'invalid-data-dirs',
      reason: 'dsh.dataDirs 必须是数组',
      fix: '将 dsh.dataDirs 改为对象数组，每项至少包含 "path"',
    });
    return { validAreas: 0, issues };
  }

  const parsed = parseDeclaredAreas(packageName, manifest);
  for (const drop of parsed.dropped) {
    const guide = DROP_REASON_GUIDE[drop.reason];
    issues.push({
      severity: 'error',
      packageName,
      index: findItemIndex(raw, drop.path),
      field: guide.field,
      code: drop.reason,
      reason: guide.reason,
      fix: guide.fix,
    });
  }

  for (const warn of parsed.warnings) {
    const idx = findItemIndexByPath(raw, warn.path);
    if (warn.field === 'unknownKey') {
      issues.push({
        severity: 'warning',
        packageName,
        index: idx,
        field: warn.value,
        code: 'unknown-key',
        reason: `存在未识别字段 "${warn.value}"（可能是拼写错误，运行时将被忽略）`,
        fix: `检查拼写并对照合法字段列表（${[...KNOWN_DECLARED_AREA_KEYS].join(', ')}）删除或更正`,
      });
    } else if (warn.field === 'include' || warn.field === 'exclude' || warn.field === 'env') {
      issues.push({
        severity: 'warning',
        packageName,
        index: idx,
        field: warn.field,
        code: 'pattern-ignored',
        reason: `${warn.field} 中包含不生效项 "${warn.value}"`,
        fix: warn.field === 'env'
          ? 'env 数组只允许非空环境变量名字符串'
          : 'include/exclude 只允许相对该区域路径的安全相对路径',
      });
    } else {
      issues.push({
        severity: 'warning',
        packageName,
        index: idx,
        field: warn.field,
        code: 'field-ignored',
        reason: `字段 ${warn.field} 的值（${warn.value}）不合法，将按缺省值处理`,
        fix: `对照 docs/contracts/plugin-data-declaration.md 修正字段 ${warn.field} 的类型或枚举值`,
      });
    }
  }
  return { validAreas: parsed.areas.length, issues };
}

export async function runDoctorCommand(
  options: DoctorRunOptions,
  io: DoctorIo,
  env: Record<string, string | undefined> = process.env,
): Promise<number> {
  const targetArg = options.positionals?.[0];
  const issues: DoctorIssue[] = [];
  let filesScanned = 0;
  let validAreas = 0;

  const inspectFile = async (pkgNameHint: string, filePath: string): Promise<void> => {
    let raw: string;
    try {
      raw = await fsp.readFile(filePath, 'utf8');
    } catch (err) {
      issues.push({
        severity: 'error',
        packageName: pkgNameHint,
        index: 0,
        field: '$file',
        code: 'read-failed',
        reason: `无法读取文件 ${filePath}: ${err instanceof Error ? err.message : String(err)}`,
        fix: '确认文件路径存在且当前用户拥有读取权限',
      });
      return;
    }
    filesScanned += 1;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch (err) {
      issues.push({
        severity: 'error',
        packageName: pkgNameHint,
        index: 0,
        field: '$json',
        code: 'invalid-json',
        reason: `JSON 解析失败（${filePath}）: ${err instanceof Error ? err.message : String(err)}`,
        fix: '修正 package.json 中的 JSON 语法错误',
      });
      return;
    }
    const nameFromFile =
      parsedJson !== null && typeof parsedJson === 'object' && typeof (parsedJson as { name?: unknown }).name === 'string'
        ? (parsedJson as { name: string }).name
        : pkgNameHint;
    const res = inspectDeclaredManifest(nameFromFile, parsedJson);
    validAreas += res.validAreas;
    issues.push(...res.issues);
  };

  if (targetArg !== undefined && targetArg !== '') {
    await inspectFile(path.basename(path.dirname(path.resolve(targetArg))), path.resolve(targetArg));
  } else {
    const homeDir = resolveHome(env);
    const profile = options.profile !== undefined && options.profile !== '' ? options.profile : 'web';
    const profilePkg = path.join(homeDir, 'profiles', profile, 'package.json');
    try {
      const raw = await fsp.readFile(profilePkg, 'utf8');
      const parsed = JSON.parse(raw) as { dependencies?: unknown };
      const deps = parsed?.dependencies !== null && typeof parsed?.dependencies === 'object'
        ? Object.keys(parsed.dependencies as Record<string, unknown>)
        : [];
      for (const pkgName of deps) {
        const pkgManifestPath = path.join(homeDir, 'profiles', profile, 'node_modules', ...pkgName.split('/'), 'package.json');
        await inspectFile(pkgName, pkgManifestPath);
      }
    } catch (err) {
      if ((err as { code?: string }).code !== 'ENOENT') {
        issues.push({
          severity: 'error',
          packageName: profile,
          index: 0,
          field: '$profile',
          code: 'profile-unreadable',
          reason: `读取档案依赖失败（${profilePkg}）: ${err instanceof Error ? err.message : String(err)}`,
          fix: '检查 DSH_HOME 或 --profile 名称是否正确',
        });
      }
    }
  }

  const ok = issues.every((i) => i.severity !== 'error');
  const report: DoctorReport = { ok, filesScanned, validAreas, issues };
  if (options.json === true) {
    io.log(JSON.stringify(report, null, 2));
  } else if (issues.length === 0) {
    io.log(`体检通过：共检查 ${filesScanned} 份声明文件，有效区域 ${validAreas} 个，0 个问题。`);
  } else {
    for (const issue of issues) {
      const prefix = issue.severity === 'error' ? 'ERROR' : 'WARN';
      const line = `[${prefix}] ${issue.packageName} 第 ${issue.index} 条 · 字段 "${issue.field}" · 原因码 ${issue.code}：${issue.reason} → 建议：${issue.fix}`;
      if (issue.severity === 'error') io.error(line);
      else io.log(line);
    }
    io.log(`体检结束：共 ${filesScanned} 份文件，有效区域 ${validAreas} 个，错误 ${issues.filter((i) => i.severity === 'error').length} 条，警告 ${issues.filter((i) => i.severity === 'warning').length} 条。`);
  }
  return ok ? 0 : 1;
}
