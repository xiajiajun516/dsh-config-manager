/**
 * P2-3：dsh.dataDirs JSON Schema 结构与离线校验脚本回归。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_DECLARED_AREA_KEYS } from '../core/plugin-data-registry.ts';
import { validateDeclarationManifest } from '../../scripts/check-plugin-data-declaration.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = path.resolve(HERE, '../../docs/contracts/plugin-data-declaration.schema.json');

test('P2-3 schema 文件为合法 Draft 2020-12 JSON 且字段集合与 KNOWN_DECLARED_AREA_KEYS 对齐', async () => {
  const raw = await fs.readFile(SCHEMA_PATH, 'utf8');
  assert.equal(/[\u200B\u200C\u200D\u2060\uFEFF]/.test(raw), false, '不得含零宽字符');
  const schema = JSON.parse(raw) as {
    $schema: string;
    $defs: { DataDirArea: { additionalProperties: boolean; properties: Record<string, unknown> } };
  };
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.$defs.DataDirArea.additionalProperties, false);
  const schemaKeys = new Set(Object.keys(schema.$defs.DataDirArea.properties));
  assert.deepEqual([...schemaKeys].sort(), [...KNOWN_DECLARED_AREA_KEYS].sort());
});

test('P2-3 validateDeclarationManifest：合法声明通过，拼错键/保留前缀/缺 id 均可离线查出', () => {
  const valid = validateDeclarationManifest({
    name: 'dsh-sample',
    dsh: {
      dataDirs: [
        { path: '.sample', id: 'main', role: 'config', exclude: ['tmp'] },
        { path: 'cache', parent: 'main', role: 'cache', backup: 'skip' },
      ],
    },
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.areas, 2);

  const typo = validateDeclarationManifest({
    name: 'dsh-typo',
    dsh: { dataDirs: [{ path: '.ok', exculde: ['tmp'] }] },
  });
  assert.equal(typo.ok, false);
  assert.ok(typo.errors.some((e) => e.code === 'unknown-key' && e.field === 'exculde'));

  const badRole = validateDeclarationManifest({
    name: 'dsh-role',
    dsh: { dataDirs: [{ path: '.ok', role: 'bogus' }] },
  });
  assert.equal(badRole.ok, false);
  assert.ok(badRole.errors.some((e) => e.code === 'invalid-role'));

  const reserved = validateDeclarationManifest({
    name: 'dsh-res',
    dsh: { dataDirs: [{ path: '@$/plugin-data/x' }] },
  });
  assert.equal(reserved.ok, false);
  assert.ok(reserved.errors.some((e) => e.code === 'reserved-prefix'));

  const outsideNoId = validateDeclarationManifest({
    name: 'dsh-out',
    dsh: { dataDirs: [{ path: '.out', allowOutsideHome: true }] },
  });
  assert.equal(outsideNoId.ok, false);
  assert.ok(outsideNoId.errors.some((e) => e.code === 'id-required'));
});
