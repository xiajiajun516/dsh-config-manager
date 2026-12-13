import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const PROBE_DIR = path.resolve('tests/fixtures/dsh-data-dirs-probe');
const CHECKER_URL = pathToFileURL(path.resolve('scripts/check-plugin-data-declaration.mjs')).href;

type ValidationResult = {
  ok: boolean;
  areas: number;
  errors: unknown[];
  warnings: unknown[];
};

test('dsh-data-dirs-probe fixture passes offline declaration validator with zero errors/warnings', async () => {
  const { validateDeclarationManifest } = await import(CHECKER_URL) as {
    validateDeclarationManifest: (manifest: unknown) => ValidationResult;
  };
  const manifest = JSON.parse(
    await fs.readFile(path.join(PROBE_DIR, 'package.json'), 'utf8'),
  ) as Record<string, unknown>;

  const result = validateDeclarationManifest(manifest);
  assert.equal(result.ok, true, `unexpected errors: ${JSON.stringify(result.errors)}`);
  assert.equal(result.areas, 12);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
});

test('dsh-data-dirs-probe fixture is a valid no-op DSH bundle plugin', async () => {
  const mod = await import(pathToFileURL(path.join(PROBE_DIR, 'index.js')).href) as {
    name?: unknown;
    apply?: unknown;
  };
  assert.equal(mod.name, 'data-dirs-probe');
  assert.equal(typeof mod.apply, 'function');
  assert.equal((mod.apply as () => unknown)(), undefined);

  const patchYml = await fs.readFile(path.join(PROBE_DIR, 'cordis.patch.yml'), 'utf8');
  assert.match(patchYml, /id:\s*data-dirs-probe/);
  assert.match(patchYml, /name:\s*'dsh-data-dirs-probe'/);
});
