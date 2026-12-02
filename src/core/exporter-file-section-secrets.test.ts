/**
 * 文件类分区导出脱敏回归（issue #164）。
 *
 * 为什么必须钉住：修复前文件类分区只做「文本级扫描 + 告警」，命中凭据的文件字节**原样**写进 ZIP，
 * 而报告 `containsSecrets` 只由 `includeSecrets && plaintext !== ''` 置位 —— 于是包里躺着可用的
 * OAuth accessToken，报告却说「不含凭据」。本条把「最终落包字节」定为唯一判据，逐字节从产物 ZIP 读回验证。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { Exporter, type FileSectionSecretManifestEntry } from './exporter.ts';
import { createSecretScanner } from '../security/secret-scanner.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { parseZip } from '../utils/zip.ts';
import type { ConfigAdapter, ExportSection } from './types.ts';
import type { Manifest, SectionId } from '../schema/types.ts';

const ACCESS_TOKEN = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyLTEifQ.c2lnbmF0dXJlLXZhbHVl';
const REFRESH_TOKEN = 'rt_9f8e7d6c5b4a39281706f5e4d3c2b1a0';
const API_KEY = 'sk-live-7d1f2a3b4c5d6e7f8091a2b3';

/** skills 替身：产出一棵含 oauth.json / 普通 JSON / 纯文本 / 二进制的文件树 */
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
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-export-164-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function runExport(
  dir: string,
  files: { relativePath: string; data: Uint8Array }[],
  scanner?: ConstructorParameters<typeof Exporter>[0]['scanner'],
): Promise<{ zip: ReturnType<typeof parseZip>; result: Awaited<ReturnType<Exporter['export']>> }> {
  const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
  const exporter = new Exporter({
    ctx: src,
    adapters: [skillsStub(files)],
    ...(scanner === undefined ? {} : { scanner }),
    now: () => new Date('2026-09-22T00:00:00.000Z'),
  });
  const zipPath = path.join(dir, 'export.zip');
  const result = await exporter.export({ includeSecrets: false, only: ['skills' as SectionId], outPath: zipPath });
  const zip = parseZip(new Uint8Array(await fs.readFile(zipPath)));
  return { zip, result };
}

/** 断言某个字符串没有出现在 ZIP 的任何条目里（逐条目解码，覆盖 JSON 分区与文件类分区） */
function assertAbsentFromArchive(zip: ReturnType<typeof parseZip>, needle: string): void {
  for (const name of zip.names()) {
    const bytes = zip.readEntry(name);
    assert.ok(!Buffer.from(bytes).includes(needle), `凭据原文不得出现在 ZIP 条目 ${name} 中`);
  }
}

test('#164：skills/.system/x/oauth.json 默认排除，原始 token 不入包，containsSecrets=true', async () => {
  await withTmp(async (dir) => {
    const oauth = JSON.stringify({ accessToken: ACCESS_TOKEN, refreshToken: REFRESH_TOKEN, tokenType: 'Bearer' }, null, 2);
    const { zip, result } = await runExport(dir, [{ relativePath: '.system/x/oauth.json', data: utf8(oauth) }]);

    assert.ok(!zip.names().includes('custom/skills/.system/x/oauth.json'), 'oauth.json 按路径默认排除');
    assertAbsentFromArchive(zip, ACCESS_TOKEN);
    assertAbsentFromArchive(zip, REFRESH_TOKEN);

    assert.equal(result.report.security.containsSecrets, true, '排除掉真实 token 的包必须报 containsSecrets=true');
    assert.ok(
      result.report.warnings.some((line) => line.includes('.system/x/oauth.json')),
      '报告必须列出被排除路径：' + JSON.stringify(result.report.warnings),
    );

    const manifest = result.manifest as Manifest & { fileSectionRedactions?: FileSectionSecretManifestEntry[] };
    const entries = manifest.fileSectionRedactions ?? [];
    assert.ok(
      entries.some((e) => e.path === '.system/x/oauth.json' && e.action === 'excluded' && e.reason === 'oauth-token-file'),
      'manifest 脱敏清单必须记录被排除路径与原因（只路径）: ' + JSON.stringify(entries),
    );
    // 清单只有路径/动作/原因，绝不含值
    const serialized = JSON.stringify(entries);
    assert.ok(!serialized.includes(ACCESS_TOKEN) && !serialized.includes(REFRESH_TOKEN), 'manifest 清单不得含凭据值');
  });
});

test('#164：普通 JSON 命中密钥键名 → 先脱敏再入包，原值不入包', async () => {
  await withTmp(async (dir) => {
    const config = JSON.stringify({ name: 'demo-skill', apiKey: API_KEY, endpoint: 'https://example.test' }, null, 2);
    const { zip, result } = await runExport(
      dir,
      [{ relativePath: 'configs/plugin.json', data: utf8(config) }],
      createSecretScanner(),
    );

    assert.ok(zip.names().includes('custom/skills/configs/plugin.json'), '可脱敏文本文件仍然入包（不是排除）');
    assertAbsentFromArchive(zip, API_KEY);

    const packed = JSON.parse(zip.readEntryText('custom/skills/configs/plugin.json')) as { apiKey: string; name: string };
    assert.equal(packed.name, 'demo-skill', '非敏感字段保持原样');
    assert.notEqual(packed.apiKey, API_KEY, 'apiKey 的值必须被改写');
    assert.equal(packed.apiKey, '<REDACTED:REENTER>', '密钥值替换为可识别的占位符（导入时提示重新填写）');

    assert.equal(result.report.security.containsSecrets, true);
    assert.ok(result.report.security.redactedHits > 0, 'redactedHits 以最终落包字节为准');
    assert.ok(
      result.report.warnings.some((line) => line.includes('configs/plugin.json')),
      '报告必须列出被脱敏路径：' + JSON.stringify(result.report.warnings),
    );

    const manifest = result.manifest as Manifest & { fileSectionRedactions?: FileSectionSecretManifestEntry[] };
    assert.ok(
      (manifest.fileSectionRedactions ?? []).some((e) => e.path === 'configs/plugin.json' && e.action === 'redacted'),
      'manifest 脱敏清单必须记录被脱敏路径: ' + JSON.stringify(manifest.fileSectionRedactions),
    );
  });
});

test('#164：无改写能力的文本类型命中凭据 → 整文件排除（绝不原样带出）', async () => {
  await withTmp(async (dir) => {
    const plain = `# 凭据\napiKey: ${API_KEY}\n`;
    const { zip, result } = await runExport(
      dir,
      [{ relativePath: 'notes/creds.txt', data: utf8(plain) }],
      createSecretScanner(),
    );

    assert.ok(!zip.names().includes('custom/skills/notes/creds.txt'), '无法安全脱敏的文本文件命中凭据即整文件排除');
    assertAbsentFromArchive(zip, API_KEY);
    assert.equal(result.report.security.containsSecrets, true);

    const manifest = result.manifest as Manifest & { fileSectionRedactions?: FileSectionSecretManifestEntry[] };
    assert.ok(
      (manifest.fileSectionRedactions ?? []).some(
        (e) => e.path === 'notes/creds.txt' && e.action === 'excluded' && e.reason === 'unsupported-file-type',
      ),
      '排除原因必须写进清单: ' + JSON.stringify(manifest.fileSectionRedactions),
    );
  });
});

test('#164：二进制文件保持跳过（原样入包、不改写、不计命中）', async () => {
  await withTmp(async (dir) => {
    // 含 NUL 的二进制：即便字节里出现疑似 token 片段也不得被当作文本改写
    const binary = new Uint8Array([0x00, 0x01, 0x02, 0x41, 0x42, 0x00, 0x7f]);
    const { zip, result } = await runExport(dir, [{ relativePath: 'bin/blob.bin', data: binary }]);

    assert.ok(zip.names().includes('custom/skills/bin/blob.bin'), '二进制文件仍入包');
    assert.deepEqual(Array.from(zip.readEntry('custom/skills/bin/blob.bin')), Array.from(binary), '二进制字节逐字节不变');
    assert.equal(result.report.security.redactedHits, 0, '二进制不计命中');
    assert.equal(result.report.security.containsSecrets, false, '本包没有任何凭据 → false');
  });
});

test('#164：未实现 redactText 的 scanner 也走模块级同一套判定（不回退到「只告警」）', async () => {
  await withTmp(async (dir) => {
    const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
    // 只实现 scanText 的最小 scanner：模拟第三方/旧 scanner，确认导出侧不会因此退回「只报告不改写」
    const scanner = {
      scanText: (text: string) => {
        const hits: { path: string; field: string; severity: 'high' }[] = [];
        text.split('\n').forEach((line, i) => {
          if (line.includes('sk-live-')) hits.push({ path: 'line:' + (i + 1), field: 'value', severity: 'high' });
        });
        return hits;
      },
    } as unknown as ConstructorParameters<typeof Exporter>[0]['scanner'];
    const exporter = new Exporter({
      ctx: src,
      adapters: [skillsStub([{ relativePath: 'configs/legacy.json', data: utf8(JSON.stringify({ apiKey: API_KEY })) }])],
      scanner,
      now: () => new Date('2026-09-22T00:00:00.000Z'),
    });
    const zipPath = path.join(dir, 'legacy.zip');
    await exporter.export({ includeSecrets: false, only: ['skills' as SectionId], outPath: zipPath });
    const zip = parseZip(new Uint8Array(await fs.readFile(zipPath)));
    assertAbsentFromArchive(zip, API_KEY);
  });
});
