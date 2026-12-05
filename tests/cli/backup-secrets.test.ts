/**
 * W8：离线备份（`dcm backup` 与 `exportOfflineBackup`）接入内容级脱敏（#164 同一实现）
 * 并按实际处理结果推导 `manifest.security.containsSecrets`：
 *  1. 含明文凭据的 `.json` / `.yaml` 等可脱敏文本 → 在包内脱敏，原值不入 ZIP，`containsSecrets === true`；
 *  2. 含明文凭据的 `.md` 等不可脱敏文本 → 整文件排除不入 ZIP，`containsSecrets === true`；
 *  3. 干净配置导出 → `containsSecrets === false`；
 *  4. 救急台 `exportOfflineBackup` 同口径。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runCli } from '../../src/cli/index.ts';
import { exportOfflineBackup, type RescuePaths } from '../../src/cli/actions.ts';
import { MANIFEST_FILE } from '../../src/schema/manifest.ts';
import { parseZip } from '../../src/utils/zip.ts';

async function withTmp(fn: (tmp: string) => Promise<void>): Promise<void> {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-backup-secrets-'));
  try {
    await fn(tmp);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

const TOKEN_SECRET = 'sk-testsecretkey998877665544332211';
const BEARER_SECRET = 'Bearer live_token_998877665544332211';

test('W8-1：dcm backup 对可脱敏文本就地脱敏、对不可脱敏含密文件整文件排除，且 containsSecrets=true', async () => {
  await withTmp(async (tmp) => {
    const homeDir = path.join(tmp, 'home');
    const outPath = path.join(tmp, 'out', 'backup.zip');
    await fs.mkdir(path.join(homeDir, 'skills', 'demo'), { recursive: true });
    await fs.writeFile(
      path.join(homeDir, 'skills', 'demo', 'config.json'),
      JSON.stringify({ apiKey: TOKEN_SECRET, mode: 'fast' }),
      'utf8',
    );
    await fs.writeFile(
      path.join(homeDir, 'skills', 'demo', 'notes.md'),
      `# Notes\nAuthorization: ${BEARER_SECRET}\n`,
      'utf8',
    );
    await fs.writeFile(
      path.join(homeDir, 'skills', 'demo', 'SKILL.md'),
      '# Clean skill doc\nNothing secret here.\n',
      'utf8',
    );

    const logs: string[] = [];
    const code = await runCli(
      ['backup', '--out', outPath, '--sections', 'skills'],
      { log: (s) => logs.push(s), error: (s) => logs.push(s) },
      { DSH_HOME: homeDir },
    );
    assert.equal(code, 0, `dcm backup 应成功: ${logs.join('\n')}`);

    const archive = parseZip(await fs.readFile(outPath));
    const names = archive.entries().map((e) => e.name);
    assert.ok(names.includes('custom/skills/demo/SKILL.md'), '干净文件必须照常进包');
    assert.ok(names.includes('custom/skills/demo/config.json'), '可脱敏 JSON 脱敏后进包');
    assert.ok(!names.includes('custom/skills/demo/notes.md'), '不可脱敏且含凭据的 .md 必须整文件排除');

    const cfgText = new TextDecoder().decode(archive.readEntry('custom/skills/demo/config.json'));
    assert.ok(!cfgText.includes(TOKEN_SECRET), '原凭据明文绝不能进离线 ZIP');
    assert.ok(cfgText.includes('***REDACTED***') || !cfgText.includes('sk-testsecret'), '必须已做脱敏替换');

    const manifest = JSON.parse(new TextDecoder().decode(archive.readEntry(MANIFEST_FILE))) as {
      security: { containsSecrets: boolean };
    };
    assert.equal(manifest.security.containsSecrets, true, '命中脱敏/排除后 containsSecrets 必须为 true');
  });
});

test('W8-2：干净配置离线备份 containsSecrets 保持 false', async () => {
  await withTmp(async (tmp) => {
    const homeDir = path.join(tmp, 'home');
    const outPath = path.join(tmp, 'out', 'clean.zip');
    await fs.mkdir(path.join(homeDir, 'skills', 'clean'), { recursive: true });
    await fs.writeFile(path.join(homeDir, 'skills', 'clean', 'SKILL.md'), '# Clean\nNo secrets.\n', 'utf8');

    const code = await runCli(
      ['backup', '--out', outPath, '--sections', 'skills'],
      { log: () => {}, error: () => {} },
      { DSH_HOME: homeDir },
    );
    assert.equal(code, 0);
    const archive = parseZip(await fs.readFile(outPath));
    const manifest = JSON.parse(new TextDecoder().decode(archive.readEntry(MANIFEST_FILE))) as {
      security: { containsSecrets: boolean };
    };
    assert.equal(manifest.security.containsSecrets, false);
  });
});

test('W8-3：exportOfflineBackup 与 CLI backup 同口径（脱敏 + containsSecrets=true）', async () => {
  await withTmp(async (tmp) => {
    const homeDir = path.join(tmp, 'home');
    const dataDir = path.join(homeDir, 'dsh-config-manager');
    const exportsDir = path.join(dataDir, 'exports');
    await fs.mkdir(path.join(homeDir, 'skills', 'demo'), { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.writeFile(
      path.join(homeDir, 'skills', 'demo', 'env.json'),
      JSON.stringify({ token: TOKEN_SECRET }),
      'utf8',
    );
    const paths: RescuePaths = {
      homeDir,
      dataDir,
      snapshotsDir: path.join(dataDir, 'snapshots'),
      exportsDir,
      locksDir: path.join(dataDir, 'locks'),
      controlRoots: [dataDir],
      profile: 'web',
      exporterVersion: '0.14.0',
    };
    const out = await exportOfflineBackup(paths, ['skills']);
    assert.equal(out.ok, true);
    assert.ok(out.outPath);
    const archive = parseZip(await fs.readFile(out.outPath!));
    const envText = new TextDecoder().decode(archive.readEntry('custom/skills/demo/env.json'));
    assert.ok(!envText.includes(TOKEN_SECRET), 'exportOfflineBackup 同样不得带走明文令牌');
    const manifest = JSON.parse(new TextDecoder().decode(archive.readEntry(MANIFEST_FILE))) as {
      security: { containsSecrets: boolean };
    };
    assert.equal(manifest.security.containsSecrets, true);
  });
});
