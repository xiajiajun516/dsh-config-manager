/**
 * 统一上游防漂移与一致性守卫测试（对齐 xiajiajun516/dsh-data-dirs）。
 *
 * 一次运行同时校验：
 *  1. docs/contracts/dsh-data-dirs.upstream.json 锁定的全部 vendored 机器产物 sha256 与清单完整性（无未登记文件）；
 *  2. 双 Schema（plugin-data-declaration.schema.json & dsh-object.schema.json）的 $id 与 KNOWN_DECLARED_AREA_KEYS 对齐；
 *  3. 上游三层一致性向量（01-schema / 02-static-semantics / 03-resolution-and-safety 纯逻辑用例）与 3 个已发布外部插件回归；
 *  4. U1 = A 边界回归：插件 package.json 拒绝 v2 顶层直接绝对 path，而本地 customData 规则仍允许。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  KNOWN_DECLARED_AREA_KEYS,
  SUPPORTED_DATA_DIRS_VERSIONS,
  detectNonParentOverlaps,
  isForbiddenDshHomeRel,
  matchesAreaPatterns,
  normalizeEnvPath,
  parentDeductions,
  parseDeclaredAreas,
  resolveAreaPosition,
  type PluginDataArea,
  type PluginDataSource,
} from '../../src/core/plugin-data-registry.ts';
import { parseCustomDataRules } from '../../src/core/custom-data-rules.ts';
import { inspectDeclaredManifest } from '../../src/cli/doctor.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const LOCK_PATH = path.join(ROOT, 'docs/contracts/dsh-data-dirs.upstream.json');
const CONFORMANCE_DIR = path.join(ROOT, 'tests/conformance/dsh-data-dirs-conformance');

interface UpstreamLock {
  repo: string;
  url: string;
  tag: string;
  commit: string;
  supportedProtocolVersions: number[];
  files: Record<string, { upstreamPath: string; sha256: string }>;
}

interface ValidationReport {
  ok: boolean;
  areas: number;
  errors: { code: string; field: string; message: string }[];
  warnings: { path: string; field: string; value: string }[];
  diagnostics?: { code: string; severity: string; field?: string; message: string }[];
}

interface SuiteCase {
  id: string;
  description: string;
  target: 'protocol-normative' | 'consumer-recommended';
  protocolVersion: number | null;
  requiresFs: boolean;
  input: { packageName: string; dsh: unknown };
  context?: {
    platform?: string;
    caseSensitive?: boolean;
    osHome?: string;
    dshHome?: string;
    env?: Record<string, string | null>;
    resolveFiles?: Record<string, unknown>;
    virtualFs?: { dirs?: string[]; files?: string[]; symlinks?: { path: string; target: string; kind?: string }[] };
    extraPackages?: { packageName: string; dsh: unknown }[];
  };
  expect: {
    schemaValid?: boolean;
    arraySchemaValid?: boolean;
    offlineValid?: boolean;
    validAreaCount?: number;
    areasTruncated?: number;
    runtimeAreas?: Record<string, unknown>[];
    matchedFiles?: string[];
    diagnostics?: {
      requiredCodes?: string[];
      forbiddenCodes?: string[];
      minSeverity?: string;
    };
  };
}

interface SuiteFile {
  suiteId: string;
  layer: '01-schema' | '02-static-semantics' | '03-resolution-and-safety';
  cases: SuiteCase[];
}

async function loadValidateDeclarationManifest(): Promise<(manifest: unknown) => ValidationReport> {
  const modPath = '../../scripts/check-plugin-data-declaration.mjs';
  const mod = (await import(modPath)) as { validateDeclarationManifest: (m: unknown) => ValidationReport };
  return mod.validateDeclarationManifest;
}

async function listJsonFilesRecursive(dir: string, prefix = ''): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const out: string[] = [];
  for (const entry of entries) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listJsonFilesRecursive(full, rel)));
    else if (entry.isFile() && entry.name.endsWith('.json')) out.push(rel);
  }
  return out.sort();
}

function sha256Lf(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n');
  return crypto.createHash('sha256').update(Buffer.from(normalized, 'utf8')).digest('hex');
}

function collectCodes(report: ValidationReport): Set<string> {
  const codes = new Set<string>();
  for (const e of report.errors) codes.add(e.code);
  for (const d of report.diagnostics ?? []) codes.add(d.code);
  return codes;
}

function mapOfflineCodeAliases(code: string): string[] {
  if (code === 'declaration.unknown-key') return ['declaration.unknown-key', 'unknown-key'];
  if (code === 'declaration.field-ignored') return ['declaration.field-ignored', 'invalid-role', 'invalid-backup', 'invalid-required', 'invalid-label'];
  if (code === 'declaration.pattern-ignored') return ['declaration.pattern-ignored', 'invalid-include-pattern', 'invalid-exclude-pattern', 'invalid-env-item'];
  return [code];
}

test('upstream lock: vendored 文件 sha256 全匹配、无未登记文件、支持版本一致', async () => {
  const lock = JSON.parse(await fs.readFile(LOCK_PATH, 'utf8')) as UpstreamLock;
  assert.equal(lock.repo, 'xiajiajun516/dsh-data-dirs');
  assert.ok(lock.tag.length > 0);
  assert.match(lock.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(lock.supportedProtocolVersions, [...SUPPORTED_DATA_DIRS_VERSIONS]);

  for (const [relPath, meta] of Object.entries(lock.files)) {
    const abs = path.join(ROOT, relPath);
    const content = await fs.readFile(abs, 'utf8');
    assert.equal(sha256Lf(content), meta.sha256, `vendored 文件哈希漂移：${relPath}（严禁本地私改，请走人工 Sync PR）`);
  }

  const diskConformanceFiles = (await listJsonFilesRecursive(CONFORMANCE_DIR))
    .map((rel) => `tests/conformance/dsh-data-dirs-conformance/${rel}`);
  const lockedConformanceFiles = Object.keys(lock.files)
    .filter((rel) => rel.startsWith('tests/conformance/dsh-data-dirs-conformance/'))
    .sort();
  assert.deepEqual(diskConformanceFiles, lockedConformanceFiles, 'vendored conformance 目录不得出现未登记的额外 JSON 文件');
});

test('dual schemas: $id 命名空间与 KNOWN_DECLARED_AREA_KEYS 严格对齐', async () => {
  const arraySchema = JSON.parse(await fs.readFile(path.join(ROOT, 'docs/contracts/plugin-data-declaration.schema.json'), 'utf8')) as {
    $id: string;
    $defs: { DataDirArea: { additionalProperties: boolean; properties: Record<string, unknown> } };
  };
  assert.equal(arraySchema.$id, 'https://github.com/xiajiajun516/dsh-data-dirs/schemas/v1/data-dirs.schema.json');
  assert.equal(arraySchema.$defs.DataDirArea.additionalProperties, false);
  assert.deepEqual(Object.keys(arraySchema.$defs.DataDirArea.properties).sort(), [...KNOWN_DECLARED_AREA_KEYS].sort());

  const dshSchema = JSON.parse(await fs.readFile(path.join(ROOT, 'docs/contracts/dsh-object.schema.json'), 'utf8')) as {
    $id: string;
    additionalProperties: boolean;
    $defs: {
      DataDirAreaV1: { additionalProperties: boolean; properties: Record<string, unknown> };
      DataDirAreaV2: { additionalProperties: boolean; properties: Record<string, unknown> };
      DataDirAreaV3: { additionalProperties: boolean; properties: Record<string, unknown> };
    };
  };
  assert.equal(dshSchema.$id, 'https://github.com/xiajiajun516/dsh-data-dirs/schemas/v1/dsh-object.schema.json');
  assert.equal(dshSchema.additionalProperties, true, 'dsh 对象 Schema 必须允许 bundle/client 等同级键');
  assert.equal(dshSchema.$defs.DataDirAreaV1.additionalProperties, false);
  assert.equal(dshSchema.$defs.DataDirAreaV2.additionalProperties, false);
  assert.equal(dshSchema.$defs.DataDirAreaV3.additionalProperties, false);
  assert.deepEqual(Object.keys(dshSchema.$defs.DataDirAreaV3.properties).sort(), [...KNOWN_DECLARED_AREA_KEYS].sort());
  const expectedV2 = [...KNOWN_DECLARED_AREA_KEYS].filter((k) => k !== 'consistency').sort();
  assert.deepEqual(Object.keys(dshSchema.$defs.DataDirAreaV2.properties).sort(), expectedV2);
  const expectedV1 = [...KNOWN_DECLARED_AREA_KEYS].filter((k) => k !== 'root' && k !== 'consistency').sort();
  assert.deepEqual(Object.keys(dshSchema.$defs.DataDirAreaV1.properties).sort(), expectedV1);
});

test('conformance 01-schema: DCM 离线校验器对齐全部向量且 3 个已发布外部插件零错误零告警', async () => {
  const validate = await loadValidateDeclarationManifest();
  const files = await listJsonFilesRecursive(path.join(CONFORMANCE_DIR, '01-schema'));
  let checked = 0;

  for (const rel of files) {
    const suite = JSON.parse(await fs.readFile(path.join(CONFORMANCE_DIR, '01-schema', rel), 'utf8')) as SuiteFile;
    for (const tc of suite.cases) {
      checked += 1;
      const manifest = { name: tc.input.packageName, dsh: tc.input.dsh };
      const res = validate(manifest);
      if (typeof tc.expect.schemaValid === 'boolean') {
        assert.equal(res.ok, tc.expect.schemaValid, `[${tc.id}] ok 期望 ${tc.expect.schemaValid}，实际 ${res.ok}：${JSON.stringify(res.errors)}`);
      }
      if (rel === 'ecosystem-released-v1.json') {
        assert.deepEqual(res.errors, [], `[${tc.id}] 已发布插件不得产生离线错误`);
        assert.deepEqual(res.warnings, [], `[${tc.id}] 已发布插件不得产生离线告警`);
        const parsed = parseDeclaredAreas(tc.input.packageName, manifest);
        assert.deepEqual(parsed.dropped, [], `[${tc.id}] 已发布插件不得丢弃任何区域`);
        assert.deepEqual(parsed.warnings, [], `[${tc.id}] 已发布插件解析不得产生告警`);
      }
    }
  }
  assert.ok(checked >= 25, `01-schema 向量数过少：${checked}`);
});

test('conformance 02-static-semantics: validateDeclarationManifest 与 dcm doctor 全部对齐', async () => {
  const validate = await loadValidateDeclarationManifest();
  const files = await listJsonFilesRecursive(path.join(CONFORMANCE_DIR, '02-static-semantics'));
  let checked = 0;

  for (const rel of files) {
    const suite = JSON.parse(await fs.readFile(path.join(CONFORMANCE_DIR, '02-static-semantics', rel), 'utf8')) as SuiteFile;
    for (const tc of suite.cases) {
      checked += 1;
      const manifest = { name: tc.input.packageName, dsh: tc.input.dsh };
      const res = validate(manifest);
      const doc = inspectDeclaredManifest(tc.input.packageName, manifest);

      if (typeof tc.expect.offlineValid === 'boolean') {
        assert.equal(res.ok, tc.expect.offlineValid, `[${tc.id}] validate ok 不符：${JSON.stringify(res.errors)}`);
        const docOk = doc.issues.every((i) => i.severity !== 'error');
        assert.equal(docOk, tc.expect.offlineValid, `[${tc.id}] doctor ok 不符：${JSON.stringify(doc.issues)}`);
      }
      if (typeof tc.expect.validAreaCount === 'number') {
        assert.equal(res.areas, tc.expect.validAreaCount, `[${tc.id}] validAreaCount 不符`);
      }
      if (typeof tc.expect.areasTruncated === 'number') {
        const parsed = parseDeclaredAreas(tc.input.packageName, manifest, { unlimitedWarnings: true });
        assert.equal(parsed.areasTruncated, tc.expect.areasTruncated, `[${tc.id}] areasTruncated 不符`);
      }

      const codes = collectCodes(res);
      const docCodes = new Set(doc.issues.map((i) => i.code));
      for (const reqCode of tc.expect.diagnostics?.requiredCodes ?? []) {
        const aliases = mapOfflineCodeAliases(reqCode);
        assert.ok(aliases.some((c) => codes.has(c)), `[${tc.id}] validate 缺少诊断码 ${reqCode}（实际：${[...codes].join(', ')}）`);
        assert.ok(aliases.some((c) => docCodes.has(c)), `[${tc.id}] doctor 缺少诊断码 ${reqCode}（实际：${[...docCodes].join(', ')}）`);
      }
      for (const badCode of tc.expect.diagnostics?.forbiddenCodes ?? []) {
        assert.equal(codes.has(badCode), false, `[${tc.id}] validate 不得产生 ${badCode}`);
        assert.equal(docCodes.has(badCode), false, `[${tc.id}] doctor 不得产生 ${badCode}`);
      }
    }
  }
  assert.ok(checked >= 20, `02-static-semantics 向量数过少：${checked}`);
});

test('conformance 03-resolution-and-safety: 纯逻辑用例（requiresFs: false）与 DCM 解析引擎对齐', async () => {
  const files = await listJsonFilesRecursive(path.join(CONFORMANCE_DIR, '03-resolution-and-safety'));
  const cases = new Map<string, SuiteCase>();
  for (const rel of files) {
    const suite = JSON.parse(await fs.readFile(path.join(CONFORMANCE_DIR, '03-resolution-and-safety', rel), 'utf8')) as SuiteFile;
    for (const tc of suite.cases) {
      if (!tc.requiresFs) cases.set(tc.id, tc);
    }
  }

  // env first non-empty invalid skips without fallback
  {
    const tc = cases.get('resolve.env.first-non-empty-invalid-skips-without-fallback')!;
    const area = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).areas[0]!;
    const envVal = tc.context?.env?.['BAD_VAR'] ?? undefined;
    const norm = normalizeEnvPath(envVal, tc.context!.osHome!, area.relPath, tc.context!.platform);
    assert.equal(norm.kind, 'invalid');
  }

  // env outside home without opt-in -> not-allowed
  {
    const tc = cases.get('resolve.env.outside-home-without-opt-in')!;
    const area = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).areas[0]!;
    const pos = resolveAreaPosition(area, tc.context?.env?.['OUT_VAR'] ?? null, tc.context!.osHome!, tc.context!.platform);
    assert.equal(pos.disposition, 'not-allowed');
  }

  // env forbidden system path -> forbidden
  {
    const tc = cases.get('resolve.env.forbidden-system-path')!;
    const area = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).areas[0]!;
    const pos = resolveAreaPosition(area, tc.context?.env?.['FORB_VAR'] ?? null, tc.context!.osHome!, tc.context!.platform);
    assert.equal(pos.disposition, 'forbidden');
  }

  // v2 env classifies into dshHome and flags reserved-dsh-path
  {
    const tc = cases.get('resolve.v2.env-classifies-dsh-home-and-checks-forbidden')!;
    const area = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).areas[0]!;
    const pos = resolveAreaPosition(area, tc.context?.env?.['PLUGIN_DIR'] ?? null, tc.context!.osHome!, tc.context!.platform, {
      dshHomeAbs: tc.context!.dshHome,
      classifyDshHome: true,
    });
    assert.equal(pos.root, 'dshHome');
    assert.equal(isForbiddenDshHomeRel(pos.relPath), true);
  }

  // matching: shallow vs recursive glob & exact name
  {
    const tc = cases.get('match.shallow-vs-recursive-glob')!;
    const area = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).areas[0]!;
    const home = tc.context!.osHome!;
    const kept = (tc.context!.virtualFs!.files ?? [])
      .map((f) => f.slice(home.length + 1))
      .filter((rel) => {
        const inner = rel.slice(area.relPath.length + 1);
        return !matchesAreaPatterns(area.excludeRel ?? [], inner);
      })
      .sort();
    assert.deepEqual(kept, [...tc.expect.matchedFiles!].sort());
  }

  // matching: exclude always overrides include
  {
    const tc = cases.get('match.exclude-always-overrides-include')!;
    const area = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).areas[0]!;
    const home = tc.context!.osHome!;
    const kept = (tc.context!.virtualFs!.files ?? [])
      .map((f) => f.slice(home.length + 1))
      .filter((rel) => {
        const inner = rel.slice(area.relPath.length + 1);
        const included = (area.includeRel ?? []).length === 0 || matchesAreaPatterns(area.includeRel ?? [], inner);
        const excluded = matchesAreaPatterns(area.excludeRel ?? [], inner);
        return included && !excluded;
      })
      .sort();
    assert.deepEqual(kept, [...tc.expect.matchedFiles!].sort());
  }

  // parent deduction skips children and cache without cascading include
  {
    const tc = cases.get('deduction.parent-skips-children-and-cache')!;
    const source = parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).source!;
    const deducted = parentDeductions([source]);
    const home = tc.context!.osHome!;
    const collected = new Set<string>();
    for (const area of source.areas) {
      if (area.role === 'cache' || area.backup === 'skip') continue;
      const deds = deducted.get(area) ?? [];
      for (const f of tc.context!.virtualFs!.files ?? []) {
        const rel = f.slice(home.length + 1);
        if (!rel.startsWith(area.relPath + '/')) continue;
        const inner = rel.slice(area.relPath.length + 1);
        if (deds.some((d) => inner === d || inner.startsWith(d + '/'))) continue;
        const inc = area.includeRel ?? [];
        if (inc.length > 0 && !matchesAreaPatterns(inc, inner)) continue;
        if (matchesAreaPatterns(area.excludeRel ?? [], inner)) continue;
        collected.add(rel);
      }
    }
    assert.deepEqual([...collected].sort(), [...tc.expect.matchedFiles!].sort());
  }

  // non-parent overlap across sections
  {
    const tc = cases.get('overlap.non-parent-cross-section-skipped')!;
    const sources: PluginDataSource[] = [
      parseDeclaredAreas(tc.input.packageName, { dsh: tc.input.dsh }).source!,
      ...tc.context!.extraPackages!.map((p) => parseDeclaredAreas(p.packageName, { dsh: p.dsh }).source!),
    ];
    const overlap = detectNonParentOverlaps(sources);
    assert.ok(overlap.conflicts.length >= 1, '必须检出跨分区非父子重叠');
    const allAreas: PluginDataArea[] = sources.flatMap((s) => [...s.areas]);
    assert.equal(overlap.conflictAreas.size, allAreas.length, '冲突双方必须全部跳过');
  }
});

test('U1=A 边界回归：插件 package.json 拒绝 v2 顶层直接绝对 path，customData 本地规则仍允许', async () => {
  const validate = await loadValidateDeclarationManifest();
  const absManifest = {
    name: 'dsh-plugin-abs',
    dsh: {
      dataDirsVersion: 2,
      dataDirs: [{ path: 'D:/Data/plugin', id: 'main', role: 'assets', allowOutsideHome: true }],
    },
  };

  const parsed = parseDeclaredAreas('dsh-plugin-abs', absManifest);
  assert.equal(parsed.areas.length, 0);
  assert.equal(parsed.dropped[0]?.reason, 'invalid-path');

  const offline = validate(absManifest);
  assert.equal(offline.ok, false);
  assert.ok(offline.errors.some((e) => e.code === 'invalid-path'));
  assert.equal(offline.warnings.some((w) => w.value === 'unused-without-env-or-resolve'), false, '不应再发出自相矛盾的 declaration.unused-field 警告');

  const doc = inspectDeclaredManifest('dsh-plugin-abs', absManifest);
  assert.equal(doc.issues.some((i) => i.code === 'invalid-path'), true);
  assert.equal(doc.issues.some((i) => i.code === 'declaration.unused-field'), false);

  const custom = parseCustomDataRules({
    rules: [
      {
        id: 'local-media',
        name: '本地媒体',
        dataDirsVersion: 2,
        dataDirs: [{ path: 'D:/Data/plugin', id: 'main', role: 'assets', allowOutsideHome: true }],
      },
    ],
  });
  assert.deepEqual(custom.dropped, []);
  assert.equal(custom.sources.length, 1);
  assert.equal(custom.sources[0]?.areas[0]?.root, 'absolute');
  assert.equal(custom.sources[0]?.areas[0]?.relPath, 'D:/Data/plugin');
});
