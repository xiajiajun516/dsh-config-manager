/**
 * Issue #265 回归测试：`manifest.security.credentialsEmbedded` 与 `security/secrets.enc` 一致性不变量。
 *
 * 覆盖：
 *  1. includeSecrets=false + 文件类分区命中秘密 → containsSecrets=true、credentialsEmbedded=false、
 *     secrets.enc 解密 0 字节；导入分析不误报 import.secretsPayloadEmpty 且 inArchive=false；
 *  2. includeSecrets=true + `.credentials.yaml` ENOENT → 显式 export.credentialsMissing 告警、
 *     credentialsEmbedded=false、secrets.enc 解密 0 字节；导入分析不误报 import.secretsPayloadEmpty；
 *  3. includeSecrets=true + `.credentials.yaml` 仅空白 → 同样置 credentialsEmbedded=false、写入 0 字节；
 *  4. includeSecrets=true + `.credentials.yaml` 非 ENOENT 读失败（如 EACCES） → fail-fast，不产出 zip；
 *  5. includeSecrets=true + 合法非空 `.credentials.yaml` → credentialsEmbedded=true；解出空 Map 仍告警；
 *  6. 旧包无 credentialsEmbedded 且 containsSecrets=true → 回退旧口径（inArchive=true + 告警）；
 *  7. validateManifest 对非布尔 credentialsEmbedded 宽容降级为 warning，不拒绝整包。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Exporter } from './exporter.ts';
import { Analyzer } from './analyzer.ts';
import { zhMsg } from './messages.ts';
import { createEncryptionProvider, decryptCredentials } from '../security/encryption.ts';
import { createSecretScanner } from '../security/secret-scanner.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { parseZip, writeZip } from '../utils/zip.ts';
import { buildChecksums } from '../security/integrity.ts';
import { buildManifest, CHECKSUMS_FILE, MANIFEST_FILE, serializeManifest, validateManifest } from '../schema/manifest.ts';
import type { ConfigAdapter, ExportSection, HostContext, SnapshotStore } from './types.ts';
import type { Manifest, SectionId } from '../schema/types.ts';

const NOOP_SNAPSHOT_STORE = {} as SnapshotStore;

const PASSWORD = 'test-password-265';
const CRED_YAML = 'refs:\n  DEEPSEEK_API_KEY: sk-test-265\n';

function skillsStub(files: { relativePath: string; data: Uint8Array }[]): ConfigAdapter {
  return {
    id: 'skills' as SectionId,
    displayName: 'Skills',
    defaultIncluded: true,
    portability: 'portable',
    async export(): Promise<ExportSection> {
      return {
        sectionId: 'skills' as SectionId,
        data: { version: 1, files: files.map((file) => ({ ...file, contentHash: '' })) },
        counts: { files: files.length },
        warnings: [],
      };
    },
    async validate(): Promise<{ valid: boolean; issues: [] }> { return { valid: true, issues: [] }; },
    async analyzeImport(): Promise<never[]> { return []; },
    async applyItem(): Promise<{ ok: boolean }> { return { ok: true }; },
  } as unknown as ConfigAdapter;
}

function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-265-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function readSecretsPlaintext(zipPath: string, manifest: Manifest): Promise<string> {
  const archive = parseZip(new Uint8Array(await fs.readFile(zipPath)));
  const blob = archive.readEntry('security/secrets.enc');
  assert.ok(manifest.security.encryption !== null, 'encryption info should be present');
  return decryptCredentials(blob, manifest.security.encryption, PASSWORD);
}

test('#265：includeSecrets=false 且文件区命中秘密时，credentialsEmbedded=false 且导入不误报空凭据', async () => {
  await withTmp(async (dir) => {
    const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
    const outPath = path.join(dir, 'enc-no-secrets.zip');
    const adapter = skillsStub([
      { relativePath: 'oauth.json', data: utf8('{"access_token":"secret-value"}') },
    ]);
    const result = await new Exporter({
      ctx: src,
      adapters: [adapter],
      scanner: createSecretScanner(),
      encryption: createEncryptionProvider(PASSWORD),
      msg: zhMsg,
    }).export({ includeSecrets: false, only: ['skills' as SectionId], outPath });

    assert.equal(result.manifest.security.containsSecrets, true, '文件区排除 oauth.json 仍计入 containsSecrets');
    assert.equal(result.manifest.security.credentialsEmbedded, false, 'secrets.enc 未携带凭据原文');
    assert.equal(await readSecretsPlaintext(outPath, result.manifest), '');

    const dst = makeContext('win32', 'C:/dst-home/.dsh', 'web');
    const analysis = await new Analyzer({ ctx: dst, adapters: [adapter], snapshotStore: NOOP_SNAPSHOT_STORE, msg: zhMsg })
      .analyzeImport(outPath, { decryptedCredentials: new Map() });
    assert.equal(analysis.credentials?.inArchive, false);
    assert.equal(
      analysis.warnings.includes(zhMsg('import.secretsPayloadEmpty')),
      false,
      '已显式标明 credentialsEmbedded=false 时不得误报 import.secretsPayloadEmpty',
    );
  });
});

test('#265：includeSecrets=true 且 .credentials.yaml 不存在时，告警并标 credentialsEmbedded=false', async () => {
  await withTmp(async (dir) => {
    const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
    const outPath = path.join(dir, 'enc-enoent.zip');
    const adapter = skillsStub([]);
    const result = await new Exporter({
      ctx: src,
      adapters: [adapter],
      encryption: createEncryptionProvider(PASSWORD),
      msg: zhMsg,
    }).export({ includeSecrets: true, only: ['skills' as SectionId], outPath });

    assert.equal(result.manifest.security.credentialsEmbedded, false);
    assert.ok(result.report.warnings.includes(zhMsg('export.credentialsMissing')));
    assert.equal(await readSecretsPlaintext(outPath, result.manifest), '');

    const dst = makeContext('win32', 'C:/dst-home/.dsh', 'web');
    const analysis = await new Analyzer({ ctx: dst, adapters: [adapter], snapshotStore: NOOP_SNAPSHOT_STORE, msg: zhMsg })
      .analyzeImport(outPath, { decryptedCredentials: new Map() });
    assert.equal(analysis.credentials?.inArchive, false);
    assert.equal(analysis.warnings.includes(zhMsg('import.secretsPayloadEmpty')), false);
  });
});

test('#265：includeSecrets=true 且 .credentials.yaml 仅空白时，规范为空载荷并标 credentialsEmbedded=false', async () => {
  await withTmp(async (dir) => {
    const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
    await src.fs.writeFile(path.join(src.homeDir, '.credentials.yaml'), utf8('  \n\t  '));
    const outPath = path.join(dir, 'enc-blank.zip');
    const result = await new Exporter({
      ctx: src,
      adapters: [skillsStub([])],
      encryption: createEncryptionProvider(PASSWORD),
      msg: zhMsg,
    }).export({ includeSecrets: true, only: ['skills' as SectionId], outPath });

    assert.equal(result.manifest.security.containsSecrets, false);
    assert.equal(result.manifest.security.credentialsEmbedded, false);
    assert.ok(result.report.warnings.includes(zhMsg('export.credentialsMissing')));
    assert.equal(await readSecretsPlaintext(outPath, result.manifest), '');
  });
});

test('#265：includeSecrets=true 且 .credentials.yaml 非 ENOENT 读失败时 fail-fast', async () => {
  await withTmp(async (dir) => {
    const base = makeContext('win32', 'C:/src-home/.dsh', 'web');
    const credPath = path.join(base.homeDir, '.credentials.yaml');
    const failingFs = new Proxy(base.fs, {
      get(target, prop, receiver) {
        if (prop === 'readFile') {
          return async (filePath: string): Promise<Uint8Array> => {
            if (filePath === credPath) {
              const err = new Error('permission denied') as NodeJS.ErrnoException;
              err.code = 'EACCES';
              throw err;
            }
            return target.readFile(filePath);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    const ctx: HostContext = { ...base, fs: failingFs };
    const outPath = path.join(dir, 'should-not-exist.zip');

    await assert.rejects(
      () => new Exporter({
        ctx,
        adapters: [skillsStub([])],
        encryption: createEncryptionProvider(PASSWORD),
        msg: zhMsg,
      }).export({ includeSecrets: true, only: ['skills' as SectionId], outPath }),
      /读取凭据文件失败，已中止包含秘密的导出/,
    );
    await assert.rejects(() => fs.stat(outPath), { code: 'ENOENT' });
  });
});

test('#265：includeSecrets=true 且 .credentials.yaml 非空时标 credentialsEmbedded=true，解出空 Map 仍告警', async () => {
  await withTmp(async (dir) => {
    const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
    await src.fs.writeFile(path.join(src.homeDir, '.credentials.yaml'), utf8(CRED_YAML));
    const outPath = path.join(dir, 'enc-with-secrets.zip');
    const adapter = skillsStub([]);
    const result = await new Exporter({
      ctx: src,
      adapters: [adapter],
      encryption: createEncryptionProvider(PASSWORD),
      msg: zhMsg,
    }).export({ includeSecrets: true, only: ['skills' as SectionId], outPath });

    assert.equal(result.manifest.security.containsSecrets, true);
    assert.equal(result.manifest.security.credentialsEmbedded, true);
    assert.equal(await readSecretsPlaintext(outPath, result.manifest), CRED_YAML);

    const dst = makeContext('win32', 'C:/dst-home/.dsh', 'web');
    const analysis = await new Analyzer({ ctx: dst, adapters: [adapter], snapshotStore: NOOP_SNAPSHOT_STORE, msg: zhMsg })
      .analyzeImport(outPath, { decryptedCredentials: new Map() });
    assert.equal(analysis.credentials?.inArchive, true);
    assert.ok(analysis.warnings.includes(zhMsg('import.secretsPayloadEmpty')));
  });
});

test('#265：旧包缺省 credentialsEmbedded 且 containsSecrets=true 时回退旧口径', async () => {
  await withTmp(async (dir) => {
    const outPath = path.join(dir, 'legacy.zip');
    const payload = [{ name: 'sections/skills.json', data: utf8(JSON.stringify({ version: 1, files: [] })) }];
    const checksums = buildChecksums(payload);
    const manifest = buildManifest({
      exporterVersion: '0.19.1',
      dshVersion: '0.4.0-rc.1',
      platform: 'win32',
      arch: 'x64',
      sections: { skills: true } as Manifest['sections'],
      containsSecrets: true,
      encrypted: true,
      encryption: {
        algorithm: 'aes-256-gcm',
        kdf: 'scrypt',
        kdfParams: { N: 16384, r: 8, p: 1, keyLength: 32 },
        salt: 'c2FsdA==',
        iv: 'aXY=',
        authTag: 'dGFn',
        version: 1,
      },
      exportedAt: '2026-12-27T00:00:00.000Z',
    });
    assert.equal('credentialsEmbedded' in manifest.security, false);
    await writeZip(outPath, [
      ...payload,
      { name: CHECKSUMS_FILE, data: utf8(JSON.stringify(checksums)) },
      { name: MANIFEST_FILE, data: utf8(serializeManifest(manifest)) },
    ]);

    const dst = makeContext('win32', 'C:/dst-home/.dsh', 'web');
    const analysis = await new Analyzer({ ctx: dst, adapters: [skillsStub([])], snapshotStore: NOOP_SNAPSHOT_STORE, msg: zhMsg })
      .analyzeImport(outPath, { decryptedCredentials: new Map() });
    assert.equal(analysis.credentials?.inArchive, true);
    assert.ok(analysis.warnings.includes(zhMsg('import.secretsPayloadEmpty')));
  });
});

test('#265：validateManifest 对非布尔 credentialsEmbedded 仅产 warning 不拒收', () => {
  const manifest = buildManifest({
    exporterVersion: '0.19.3',
    dshVersion: '0.4.0-rc.1',
    platform: 'win32',
    arch: 'x64',
    sections: {} as Manifest['sections'],
    containsSecrets: true,
    encrypted: true,
    encryption: null,
    exportedAt: '2026-12-27T00:00:00.000Z',
  });
  const mutated = {
    ...manifest,
    security: { ...manifest.security, credentialsEmbedded: 'yes' },
  };
  const issues = validateManifest(mutated);
  assert.equal(issues.filter((i) => i.severity === 'error').length, 0);
  assert.ok(issues.some((i) => i.path === 'security.credentialsEmbedded' && i.severity === 'warning'));
});
