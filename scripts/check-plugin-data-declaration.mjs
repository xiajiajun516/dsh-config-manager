#!/usr/bin/env node
/**
 * dsh.dataDirs 离线声明校验脚本（P2-3）。
 *
 * 用法：
 *   node scripts/check-plugin-data-declaration.mjs <package.json> [--json]
 *
 * 校验内容：
 *  1. 静态 schema 约束（对齐 docs/contracts/plugin-data-declaration.schema.json：
 *     数组非空、必填 path、禁止未知键、role/backup/id/parent/resolve 形状与 allowOutsideHome+id）；
 *  2. 动态语义约束（复用 src/core/plugin-data-registry.ts 的 parseDeclaredAreas，
 *     一次性查出 10 类 dropped 原因、成环、父子 containment、字段级降级告警）。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { KNOWN_DECLARED_AREA_KEYS, parseDeclaredAreas } from '../src/core/plugin-data-registry.ts';

const ROLE_VALUES = new Set(['config', 'assets', 'cache']);
const BACKUP_VALUES = new Set(['take', 'skip']);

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
  if (dsh === null || typeof dsh !== 'object' || !Array.isArray(dsh.dataDirs) || dsh.dataDirs.length === 0) {
    errors.push({ index: 0, field: 'dsh.dataDirs', code: 'invalid-data-dirs', message: 'dsh.dataDirs 必须是非空数组' });
    return { ok: false, areas: 0, errors, warnings };
  }

  for (let i = 0; i < dsh.dataDirs.length; i += 1) {
    const item = dsh.dataDirs[i];
    const entryIndex = i + 1;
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
    if (item.label !== undefined && (typeof item.label !== 'string' || item.label.trim() === '' || item.label.trim().length > 40)) {
      errors.push({ index: entryIndex, field: 'label', code: 'invalid-label', message: 'label 必须是 1..40 字符非空字符串' });
    }
    if (item.resolve !== undefined) {
      if (item.resolve === null || typeof item.resolve !== 'object' || Array.isArray(item.resolve)) {
        errors.push({ index: entryIndex, field: 'resolve', code: 'invalid-resolve', message: 'resolve 必须是包含 from 与 key 的对象' });
      } else {
        for (const rKey of Object.keys(item.resolve)) {
          if (rKey !== 'from' && rKey !== 'key') {
            errors.push({ index: entryIndex, field: `resolve.${rKey}`, code: 'unknown-key', message: `resolve 未知字段 "${rKey}"` });
          }
        }
        if (typeof item.resolve.from !== 'string' || !item.resolve.from.startsWith('~/')) {
          errors.push({ index: entryIndex, field: 'resolve.from', code: 'invalid-resolve-from', message: 'resolve.from 必须以 ~/ 开头' });
        }
        if (typeof item.resolve.key !== 'string' || item.resolve.key.trim() === '' || item.resolve.key.includes('.')) {
          errors.push({ index: entryIndex, field: 'resolve.key', code: 'invalid-resolve-key', message: 'resolve.key 必须是单层非空键名（不含 .）' });
        }
      }
    }
  }

  const pkgName = typeof manifest.name === 'string' && manifest.name.trim() !== '' ? manifest.name.trim() : 'unknown-package';
  const parsed = parseDeclaredAreas(pkgName, manifest);
  for (const drop of parsed.dropped) {
    errors.push({ index: 0, field: 'path', code: drop.reason, message: `声明被丢弃（${drop.path}）：${drop.reason}` });
  }
  for (const warn of parsed.warnings) {
    warnings.push({ path: warn.path, field: warn.field, value: warn.value });
  }

  return { ok: errors.length === 0, areas: parsed.areas.length, errors, warnings };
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
