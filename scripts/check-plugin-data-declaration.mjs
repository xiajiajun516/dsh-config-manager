#!/usr/bin/env node
/**
 * dsh.dataDirs 离线声明校验脚本（P2-3）。
 *
 * 用法：
 *   node scripts/check-plugin-data-declaration.mjs <package.json> [--json]
 *
 * 职责划分（与 docs/contracts/plugin-data-declaration.md §5.11 一致）：
 *  1. 静态结构校验（对齐标准 Draft 2020-12 Schema：类型、必填、枚举、格式、长度、禁止未知键、dsh.dataDirsVersion）；
 *  2. 离线语义校验（复用 src/core/plugin-data-registry.ts 的 parseDeclaredAreas：id 唯一性、
 *     最大嵌套深度、父级字面 exclude 与 children 冲突、@$ 保留前缀、root 与版本联动、$DSH_HOME 禁认领路径）；
 *  3. 运行时文件系统安全（真实路径、符号链接/junction、物理重叠、恢复围栏）不在本离线脚本职责内。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  KNOWN_DECLARED_AREA_KEYS,
  MAX_DECLARED_AREAS_PER_PACKAGE,
  MAX_DECLARED_NESTING_DEPTH,
  SUPPORTED_DATA_DIRS_VERSIONS,
  hasUnsupportedGlobSyntax,
  isSupportedDataDirsVersion,
  isValidFromSettingKey,
  isValidResolveKey,
  normalizeAreaLabel,
  normalizeDeclaredRel,
  normalizeResolveFrom,
  parseDeclaredAreas,
} from '../src/core/plugin-data-registry.ts';

const ROLE_VALUES = new Set(['config', 'assets', 'cache']);
const BACKUP_VALUES = new Set(['take', 'skip']);
const CONSISTENCY_VALUES = new Set(['default', 'sqlite-wal']);

function isValidResolveFrom(value) {
  return normalizeResolveFrom(value) !== null;
}

/** 对齐 schema 的离线校验（零外部依赖，既可被单测复用也可 CLI 独立执行） */
export function validateDeclarationManifest(manifest) {
  const errors = [];
  const warnings = [];

  if (manifest === null || typeof manifest !== 'object') {
    errors.push({ index: 0, field: '$', code: 'invalid-manifest', message: 'package.json 根节点必须是 JSON 对象' });
    return { ok: false, areas: 0, errors, warnings };
  }
  const dsh = manifest.dsh;
  if (dsh === undefined) {
    errors.push({ index: 0, field: 'dsh.dataDirs', code: 'missing-data-dirs', message: '未声明 dsh.dataDirs' });
    return { ok: false, areas: 0, errors, warnings };
  }
  if (dsh === null || typeof dsh !== 'object') {
    errors.push({ index: 0, field: 'dsh.dataDirs', code: 'invalid-data-dirs', message: 'dsh.dataDirs 必须是非空数组' });
    return { ok: false, areas: 0, errors, warnings, diagnostics: [{ code: 'invalid-data-dirs', severity: 'error', field: 'dsh.dataDirs', message: 'dsh.dataDirs 必须是非空数组' }] };
  }
  if (dsh.dataDirsVersion !== undefined && !isSupportedDataDirsVersion(dsh.dataDirsVersion)) {
    const msg = `dsh.dataDirsVersion 协议版本不受支持（当前支持版本 ${SUPPORTED_DATA_DIRS_VERSIONS.join('、')}）`;
    errors.push({ index: 0, field: 'dsh.dataDirsVersion', code: 'unsupported-protocol-version', message: msg });
    return { ok: false, areas: 0, errors, warnings, diagnostics: [{ code: 'unsupported-protocol-version', severity: 'error', field: 'dsh.dataDirsVersion', message: msg }] };
  }
  if (!Array.isArray(dsh.dataDirs) || dsh.dataDirs.length === 0) {
    errors.push({ index: 0, field: 'dsh.dataDirs', code: 'invalid-data-dirs', message: 'dsh.dataDirs 必须是非空数组' });
    return { ok: false, areas: 0, errors, warnings, diagnostics: [{ code: 'invalid-data-dirs', severity: 'error', field: 'dsh.dataDirs', message: 'dsh.dataDirs 必须是非空数组' }] };
  }

  const protocolVersion = dsh.dataDirsVersion === undefined ? 1 : dsh.dataDirsVersion;
  const validateList = (list, depth, version) => {
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const entryIndex = i + 1;
      if (depth > MAX_DECLARED_NESTING_DEPTH) {
        continue;
      }
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        errors.push({ index: entryIndex, field: '$', code: 'not-an-object', message: '区域声明必须是对象' });
        continue;
      }
      if (!('path' in item) || typeof item.path !== 'string' || item.path.trim() === '') {
        errors.push({ index: entryIndex, field: 'path', code: 'missing-path', message: '缺少必填字符串字段 path' });
      }
      for (const key of Object.keys(item)) {
        if (!KNOWN_DECLARED_AREA_KEYS.has(key)) {
          errors.push({ index: entryIndex, field: key, code: 'unknown-key', message: `未知字段 "${key}"（schema additionalProperties=false）` });
        }
      }
      if (item.role !== undefined && !ROLE_VALUES.has(item.role)) {
        errors.push({ index: entryIndex, field: 'role', code: 'invalid-role', message: 'role 只允许 config / assets / cache' });
      }
      if (item.backup !== undefined && !BACKUP_VALUES.has(item.backup)) {
        errors.push({ index: entryIndex, field: 'backup', code: 'invalid-backup', message: 'backup 只允许 take / skip' });
      }
      if (item.required !== undefined && typeof item.required !== 'boolean') {
        errors.push({ index: entryIndex, field: 'required', code: 'invalid-required', message: 'required 必须是布尔值' });
      }
      if (item.allowOutsideHome !== undefined && typeof item.allowOutsideHome !== 'boolean') {
        errors.push({ index: entryIndex, field: 'allowOutsideHome', code: 'invalid-allowOutsideHome', message: 'allowOutsideHome 必须是布尔值' });
      }
      if (item.root !== undefined) {
        if (version < 2) {
          errors.push({ index: entryIndex, field: 'root', code: 'root-requires-v2', message: 'root 字段仅在 dsh.dataDirsVersion: 2+ 中可用' });
        } else if (item.root !== 'osHome' && item.root !== 'dshHome') {
          errors.push({ index: entryIndex, field: 'root', code: 'invalid-root', message: 'root 只允许 osHome / dshHome' });
        }
      }
      if (item.consistency !== undefined) {
        if (version < 3) {
          errors.push({ index: entryIndex, field: 'consistency', code: 'consistency-requires-v3', message: 'consistency 字段仅在 dsh.dataDirsVersion: 3 中可用' });
        } else if (!CONSISTENCY_VALUES.has(item.consistency)) {
          errors.push({ index: entryIndex, field: 'consistency', code: 'invalid-consistency', message: 'consistency 只允许 default / sqlite-wal' });
        }
      }
      if (item.label !== undefined && normalizeAreaLabel(item.label) === undefined) {
        errors.push({ index: entryIndex, field: 'label', code: 'invalid-label', message: 'label 必须是 1..40 字符且不含控制字符的非空字符串，或按语言键（如 zh / en）映射的多语言对象' });
      }
      for (const patField of ['include', 'exclude']) {
        const rawList = item[patField];
        if (rawList === undefined) continue;
        if (!Array.isArray(rawList)) {
          errors.push({ index: entryIndex, field: patField, code: `invalid-${patField}`, message: `${patField} 必须是字符串数组` });
        } else {
          for (const pat of rawList) {
            const norm = normalizeDeclaredRel(pat);
            if (norm === null || hasUnsupportedGlobSyntax(norm)) {
              errors.push({
                index: entryIndex,
                field: patField,
                code: `invalid-${patField}-pattern`,
                message: `${patField} 包含非法模式 "${String(pat)}"（必须为合法相对路径且不含反斜杠、? / [...] / {a,b} / 前导 !）`,
              });
            }
          }
        }
      }
      if (item.env !== undefined) {
        if (!Array.isArray(item.env)) {
          errors.push({ index: entryIndex, field: 'env', code: 'invalid-env', message: 'env 必须是环境变量名数组' });
        } else {
          for (const envName of item.env) {
            if (typeof envName !== 'string' || envName.trim() === '') {
              errors.push({ index: entryIndex, field: 'env', code: 'invalid-env-item', message: `env 数组元素必须是非空字符串（收到 "${String(envName)}"）` });
            }
          }
        }
      }
      if (item.resolve !== undefined) {
        if (item.resolve === null || typeof item.resolve !== 'object' || Array.isArray(item.resolve)) {
          errors.push({ index: entryIndex, field: 'resolve', code: 'invalid-resolve', message: 'resolve 必须是包含 (from, key) 或 fromSetting 的对象' });
        } else {
          for (const rKey of Object.keys(item.resolve)) {
            if (rKey !== 'from' && rKey !== 'key' && rKey !== 'fromSetting') {
              errors.push({ index: entryIndex, field: `resolve.${rKey}`, code: 'unknown-key', message: `resolve 未知字段 "${rKey}"` });
            }
          }
          if ('fromSetting' in item.resolve) {
            if (version < 3) {
              errors.push({ index: entryIndex, field: 'resolve.fromSetting', code: 'from-setting-requires-v3', message: 'resolve.fromSetting 仅在 dsh.dataDirsVersion: 3 中可用' });
            }
            if ('from' in item.resolve || 'key' in item.resolve) {
              errors.push({ index: entryIndex, field: 'resolve', code: 'invalid-resolve', message: 'resolve.fromSetting 不能与 from / key 混用' });
            }
            if (!isValidFromSettingKey(item.resolve.fromSetting)) {
              errors.push({ index: entryIndex, field: 'resolve.fromSetting', code: 'invalid-resolve-fromSetting', message: 'resolve.fromSetting 必须是 1..64 字符的简单键名或受限点路径' });
            }
          } else {
            if (!isValidResolveFrom(item.resolve.from)) {
              errors.push({ index: entryIndex, field: 'resolve.from', code: 'invalid-resolve-from', message: 'resolve.from 必须是相对主目录的安全路径（可选 ~/ 开头）' });
            }
            if (!isValidResolveKey(item.resolve.key)) {
              errors.push({ index: entryIndex, field: 'resolve.key', code: 'invalid-resolve-key', message: 'resolve.key 必须是 1..64 字符的单层非空键名（不含 . 或控制字符）' });
            }
          }
        }
      }
      if (
        item.allowOutsideHome === true
        && item.env === undefined
        && item.resolve === undefined
        && normalizeDeclaredRel(item.path) !== null
      ) {
        warnings.push({
          path: typeof item.path === 'string' ? item.path : `(#${entryIndex})`,
          field: 'allowOutsideHome',
          value: 'unused-without-env-or-resolve',
        });
      }
      if (item.children !== undefined) {
        if (!Array.isArray(item.children) || item.children.length === 0) {
          errors.push({ index: entryIndex, field: 'children', code: 'invalid-children', message: 'children 必须是非空数组' });
        } else {
          validateList(item.children, depth + 1, version);
        }
      }
    }
  };
  validateList(dsh.dataDirs, 1, protocolVersion);

  const pkgName = typeof manifest.name === 'string' && manifest.name.trim() !== '' ? manifest.name.trim() : 'unknown-package';
  const parsed = parseDeclaredAreas(pkgName, manifest, { unlimitedWarnings: true });
  for (const drop of parsed.dropped) {
    errors.push({ index: 0, field: 'path', code: drop.reason, message: `声明被丢弃（${drop.path}）：${drop.reason}` });
  }
  if (parsed.areasTruncated > 0) {
    errors.push({
      index: 0,
      field: 'dsh.dataDirs',
      code: 'declaration.area-cap-exceeded',
      message: `声明区域总数超过单插件上限 ${MAX_DECLARED_AREAS_PER_PACKAGE}，超出 ${parsed.areasTruncated} 条将被运行时截断`,
    });
  }
  for (const warn of parsed.warnings) {
    warnings.push({ path: warn.path, field: warn.field, value: warn.value });
  }

  const errorDiagCode = (code) => {
    if (code === 'unknown-key') return 'declaration.unknown-key';
    if (code === 'invalid-include-pattern' || code === 'invalid-exclude-pattern' || code === 'invalid-env-item'
      || code === 'invalid-include' || code === 'invalid-exclude' || code === 'invalid-env') {
      return 'declaration.pattern-ignored';
    }
    if (code === 'invalid-role' || code === 'invalid-backup' || code === 'invalid-required'
      || code === 'invalid-allowOutsideHome' || code === 'invalid-label' || code === 'invalid-resolve'
      || code === 'invalid-resolve-from' || code === 'invalid-resolve-key'
      || code === 'invalid-resolve-fromSetting' || code === 'invalid-consistency') {
      return 'declaration.field-ignored';
    }
    return code;
  };

  const errorFieldKeys = new Set(errors.map((e) => `${errorDiagCode(e.code)}:${e.field}`));
  const diagnostics = [
    ...errors.map((e) => ({
      code: errorDiagCode(e.code),
      severity: 'error',
      packageName: pkgName,
      field: e.field,
      message: e.message,
    })),
    ...warnings
      .map((w) => {
        const code = w.field === 'unknownKey'
          ? 'declaration.unknown-key'
          : w.field === 'include' || w.field === 'exclude' || w.field === 'env'
            ? 'declaration.pattern-ignored'
            : w.value === 'unused-without-env-or-resolve'
              ? 'declaration.unused-field'
              : 'declaration.field-ignored';
        const field = w.field === 'unknownKey' ? w.value : w.field;
        return {
          code,
          severity: 'warning',
          packageName: pkgName,
          field,
          message: `${w.path} · ${w.field}: ${w.value}`,
        };
      })
      .filter((d) => !errorFieldKeys.has(`${d.code}:${d.field}`)),
  ];

  return { ok: errors.length === 0, areas: parsed.areas.length, errors, warnings, diagnostics };
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const fileArg = args.find((a) => !a.startsWith('-'));
  if (!fileArg) {
    process.stderr.write('Usage: node scripts/check-plugin-data-declaration.mjs <package.json> [--json]\n');
    process.exit(1);
  }
  const abs = path.resolve(fileArg);
  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(abs, 'utf8'));
  } catch (err) {
    const out = { ok: false, file: abs, areas: 0, errors: [{ index: 0, field: '$', code: 'read-failed', message: err instanceof Error ? err.message : String(err) }], warnings: [] };
    process.stdout.write(asJson ? JSON.stringify(out, null, 2) + '\n' : `FAIL ${abs}: ${out.errors[0].message}\n`);
    process.exit(1);
  }
  const result = { file: abs, ...validateDeclarationManifest(manifest) };
  if (asJson) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else if (result.ok) {
    process.stdout.write(`OK ${abs}: ${result.areas} valid area(s)\n`);
  } else {
    for (const err of result.errors) {
      process.stderr.write(`[#${err.index} ${err.field}] ${err.code}: ${err.message}\n`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
