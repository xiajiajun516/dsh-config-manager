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

import { Exporter } from './exporter.ts';
import { createSecretScanner } from '../security/secret-scanner.ts';
import { makeContext } from '../adapters/test-helpers.ts';
import { parseZip } from '../utils/zip.ts';
import type { ConfigAdapter, EncryptionProvider, ExportSection } from './types.ts';
import type { SectionId } from '../schema/types.ts';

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

    const manifest = result.manifest;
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

    const manifest = result.manifest;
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

    const manifest = result.manifest;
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

/* ---------------- #164 放宽：加密备份（includeSecrets=true）不再排除/脱敏文件类分区 ---------------- */

const GHP_TOKEN = 'ghp_abcdefghijklmnopqrstuvwxyz012345';

/** 最小 encryption 桩：只满足 Exporter 的契约（blob + info），不做真加解密 */
function encryptionStub(): EncryptionProvider {
  return {
    async encrypt(plaintext: string) {
      return {
        blob: utf8(`ENC:${plaintext.length}`),
        info: {
          algorithm: 'aes-256-gcm' as const,
          kdf: 'scrypt' as const,
          kdfParams: { N: 1, r: 1, p: 1, keyLength: 32 },
          salt: '', iv: '', authTag: '', version: 1,
        },
      };
    },
    async decrypt() { return ''; },
  };
}

/** 加密导出（includeSecrets=true + encryption 桩）跑一次 */
async function runEncryptedExport(
  dir: string,
  files: { relativePath: string; data: Uint8Array }[],
): Promise<{ zip: ReturnType<typeof parseZip>; result: Awaited<ReturnType<Exporter['export']>> }> {
  const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
  const exporter = new Exporter({
    ctx: src,
    adapters: [skillsStub(files)],
    scanner: createSecretScanner(),
    encryption: encryptionStub(),
    now: () => new Date('2026-09-22T00:00:00.000Z'),
  });
  const zipPath = path.join(dir, 'export-encrypted.zip');
  const result = await exporter.export({ includeSecrets: true, only: ['skills' as SectionId], outPath: zipPath });
  const zip = parseZip(new Uint8Array(await fs.readFile(zipPath)));
  return { zip, result };
}

test('#164 放宽：明文导出仍排除 oauth.json / credentials*.json（放宽不得放松明文侧）', async () => {
  await withTmp(async (dir) => {
    const oauth = utf8(JSON.stringify({ accessToken: ACCESS_TOKEN, refreshToken: REFRESH_TOKEN }));
    const creds = utf8(JSON.stringify({ password: 'prod-db-password' }));
    const { zip, result } = await runExport(dir, [
      { relativePath: 'configs/oauth.json', data: oauth },
      { relativePath: 'configs/credentials-prod.json', data: creds },
      { relativePath: 'notes.md', data: utf8(`token: ${GHP_TOKEN}\n`) },
      { relativePath: 'configs/plain.json', data: utf8('{"note":"keep"}\n') },
    ], createSecretScanner());

    assert.equal(zip.has('custom/skills/configs/oauth.json'), false, '明文导出必须排除 oauth.json');
    assert.equal(zip.has('custom/skills/configs/credentials-prod.json'), false, '明文导出必须排除 credentials*.json');
    assert.equal(zip.has('custom/skills/notes.md'), false, '不可改写的 .md 命中凭据 → 整文件排除');
    assert.ok(zip.has('custom/skills/configs/plain.json'), '干净文件仍入包');
    assert.equal(result.report.security.containsSecrets, true, '命中即 containsSecrets=true');
    assertAbsentFromArchive(zip, ACCESS_TOKEN);
    assertAbsentFromArchive(zip, REFRESH_TOKEN);
    assertAbsentFromArchive(zip, GHP_TOKEN);
    // 报告逐条列路径与原因（只有路径，不含值）
    const listed = result.report.warnings.filter((w) => w.includes('configs/oauth.json') || w.includes('configs/credentials-prod.json'));
    assert.equal(listed.length, 2, `报告必须列出两个被排除的文件：${JSON.stringify(result.report.warnings)}`);
    const manifestEntries = result.manifest.fileSectionRedactions ?? [];
    assert.deepEqual(
      manifestEntries.map((e) => [e.path, e.action, e.reason ?? '']),
      [
        ['configs/oauth.json', 'excluded', 'oauth-token-file'],
        ['configs/credentials-prod.json', 'excluded', 'credentials-file'],
        ['notes.md', 'excluded', 'unsupported-file-type'],
      ],
      '明文侧清单逐条保留原因码',
    );
  });
});

test('#164 放宽：加密导出（includeSecrets=true）oauth.json / credentials*.json 原样进包，不再列为排除', async () => {
  await withTmp(async (dir) => {
    const oauth = utf8(JSON.stringify({ accessToken: ACCESS_TOKEN, refreshToken: REFRESH_TOKEN }));
    const creds = utf8(JSON.stringify({ password: 'prod-db-password' }));
    const { zip, result } = await runEncryptedExport(dir, [
      { relativePath: 'configs/oauth.json', data: oauth },
      { relativePath: 'configs/credentials-prod.json', data: creds },
    ]);

    assert.deepEqual(Buffer.from(zip.readEntry('custom/skills/configs/oauth.json')), Buffer.from(oauth), '加密包里 oauth.json 必须逐字节等于源文件');
    assert.deepEqual(Buffer.from(zip.readEntry('custom/skills/configs/credentials-prod.json')), Buffer.from(creds), '加密包里 credentials*.json 必须逐字节等于源文件');
    assert.equal(zip.has('security/secrets.enc'), true, '确属加密导出（不是静默退化成明文包）');
    // 报告不再把它们列为排除/脱敏
    assert.equal(
      result.report.warnings.some((w) => w.includes('configs/oauth.json') || w.includes('configs/credentials-prod.json')),
      false,
      `加密导出不得再报「已排除」：${JSON.stringify(result.report.warnings)}`,
    );
    assert.equal(result.manifest.fileSectionRedactions, undefined, '加密导出不写脱敏清单（没做脱敏）');
    assert.equal(result.report.security.containsSecrets, true, '包里确实带着凭据字节 → containsSecrets 必须如实为 true');
  });
});

test('#164 放宽：加密导出时普通文本里的 token 也原样进包（同一语义，不是漏网）', async () => {
  await withTmp(async (dir) => {
    const note = utf8(`token: ${GHP_TOKEN}\n`);
    const redactable = utf8(JSON.stringify({ apiKey: API_KEY }));
    const { zip, result } = await runEncryptedExport(dir, [
      { relativePath: 'notes/deploy.md', data: note },
      { relativePath: 'configs/plugin.json', data: redactable },
    ]);

    assert.deepEqual(Buffer.from(zip.readEntry('custom/skills/notes/deploy.md')), Buffer.from(note), '加密导出：.md 原样入包');
    assert.deepEqual(Buffer.from(zip.readEntry('custom/skills/configs/plugin.json')), Buffer.from(redactable), '加密导出：可脱敏类型也原样入包');
    assert.equal(result.report.security.containsSecrets, true, '检测仍生效，containsSecrets 与落包字节一致');
    assert.equal(result.manifest.fileSectionRedactions, undefined, '没有改写就没有清单');
  });
});

/* ---------------- P0-4 · 敏感判据统一出口（F3-01 / F3-02） ---------------- */

/** 任意文件类分区替身：同一棵树，只换 `sectionId`（用来证明判据「与分区无关」） */
function fileSectionStub(sectionId: SectionId, files: { relativePath: string; data: Uint8Array }[]): ConfigAdapter {
  return {
    id: sectionId,
    displayName: String(sectionId),
    defaultIncluded: true,
    portability: 'portable',
    async export(): Promise<ExportSection> {
      return {
        sectionId,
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

/** 指定分区跑一次明文导出（不传 scanner：把「按文件名判定」这条路径单独分离出来） */
async function runExportFrom(
  dir: string,
  sectionId: SectionId,
  files: { relativePath: string; data: Uint8Array }[],
): Promise<{ zip: ReturnType<typeof parseZip>; result: Awaited<ReturnType<Exporter['export']>> }> {
  const src = makeContext('win32', 'C:/src-home/.dsh', 'web');
  const exporter = new Exporter({
    ctx: src,
    adapters: [fileSectionStub(sectionId, files)],
    now: () => new Date('2026-09-22T00:00:00.000Z'),
  });
  const zipPath = path.join(dir, `export-${sectionId}.zip`);
  const result = await exporter.export({ includeSecrets: false, only: [sectionId], outPath: zipPath });
  const zip = parseZip(new Uint8Array(await fs.readFile(zipPath)));
  return { zip, result };
}

test('P0-4 ①：skills/keys/id_rsa 不进包（文件名判据在统一出口生效，与分区无关）', async () => {
  await withTmp(async (dir) => {
    // 内容故意用**非秘密形态**：本条钉的是「按文件名判定」。若塞真私钥字节，scanner 会先一步整文件排除，
    // 修不修都绿 —— 红证就假了。名字是这里唯一的变量。
    const body = utf8('placeholder-private-key-body\n');
    const { zip, result } = await runExportFrom(dir, 'skills' as SectionId, [
      { relativePath: 'keys/id_rsa', data: body },
      { relativePath: 'keys/id_ed25519', data: body },
      { relativePath: 'docs/readme.md', data: utf8('# demo\n') },
    ]);

    assert.equal(zip.has('custom/skills/keys/id_rsa'), false, 'id_rsa 属「整文件即秘密」，不得进包');
    assert.equal(zip.has('custom/skills/keys/id_ed25519'), false, 'id_ed25519 同理');
    assert.ok(zip.has('custom/skills/docs/readme.md'), '同分区里的干净文件仍入包（不是整分区剔除）');
    assertAbsentFromArchive(zip, 'placeholder-private-key-body');

    const entries = result.manifest.fileSectionRedactions ?? [];
    assert.ok(
      entries.some((e) => e.path === 'keys/id_rsa' && e.action === 'excluded' && e.reason === 'credentials-file'),
      '清单必须记录被剔除路径与原因码: ' + JSON.stringify(entries),
    );
    assert.ok(
      result.report.warnings.some((line) => line.includes('keys/id_rsa')),
      '报告必须列出被剔除路径: ' + JSON.stringify(result.report.warnings),
    );
  });
});

test('P0-4 ③：self 分区的合法 auth.json 仍进包（凭据判据的分区作用域未被放宽）', async () => {
  await withTmp(async (dir) => {
    // `auth.json` 是 isSensitiveHomeRel 的命中项，但它**只**守 pluginData/pluginAssets；
    // self 分区是用户自己的插件设置，剔掉就等于恢复后设置丢失。本条是「别顺手扩大作用域」的守门。
    const auth = utf8(JSON.stringify({ account: 'demo', theme: 'dark' }, null, 2));
    const { zip, result } = await runExportFrom(dir, 'self' as SectionId, [
      { relativePath: 'auth.json', data: auth },
      { relativePath: 'settings.json', data: utf8('{"scale":"m"}\n') },
    ]);

    assert.ok(zip.has('self/auth.json'), 'self 分区的 auth.json 必须进包');
    assert.deepEqual(Buffer.from(zip.readEntry('self/auth.json')), Buffer.from(auth), '逐字节不变');
    assert.ok(zip.has('self/settings.json'), '同分区其余文件不受影响');
    assert.equal(result.manifest.fileSectionRedactions, undefined, 'self 分区没有被剔任何文件');
  });
});

test('P0-4 ④：containsSecrets 与最终落包字节一致（按名剔除不算带秘密）', async () => {
  await withTmp(async (dir) => {
    // (a) 只有「按文件名剔除」：包里一个秘密字节都没有 ⇒ containsSecrets 必须 false。
    //     与 pluginData 分区既有的 isSensitiveHomeRel 剔除同口径（那条也不置位），别把「处理过」说成「带着走」。
    const a = await runExportFrom(dir, 'skills' as SectionId, [
      { relativePath: 'keys/id_rsa', data: utf8('placeholder-body\n') },
      { relativePath: 'docs/readme.md', data: utf8('# demo\n') },
    ]);
    assert.equal(a.result.report.security.containsSecrets, false, '没带出秘密字节 ⇒ false');

    // (b) 同一条装配路径里出现可脱敏的秘密 ⇒ true（判据以落包字节为准，不以分区为准）
    const b = await runExport(dir, [
      { relativePath: 'configs/plugin.json', data: utf8(JSON.stringify({ apiKey: API_KEY })) },
    ], createSecretScanner());
    assert.equal(b.result.report.security.containsSecrets, true, '命中并被改写 ⇒ true');
    assertAbsentFromArchive(b.zip, API_KEY);
  });
});

test('P0-4b ⑤：加密导出时按名已知的私钥计入「本包处理过秘密」（内容扫描看不见的那些）', async () => {
  await withTmp(async (dir) => {
    // 为什么内容扫描抓不到这两类（实测过：PEM 头部**是**有规则的，`secret-scanner.ts:129` 的
    // `pem-private-key` 会命中，所以拿真 PEM 做夹具修复前后皆绿、红证不成立）：
    //  (a) 私钥内容不是 PEM 形态（备份里常见被改名 / 被截断 / 只留一行的副本）；
    //  (b) `*.p12` / `*.keystore` 是**二进制容器**，扫描器按二进制整文件跳过，一个字都扫不到。
    // 这两类的共性：只有**文件名**能证明它是秘密 —— 所以 containsSecrets 必须由文件名这一档兜住。
    const idPlain = utf8('not-a-pem-body\n');
    const p12 = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0x00, 0x7f]);
    const { zip, result } = await runEncryptedExport(dir, [
      { relativePath: 'keys/id_rsa', data: idPlain },
      { relativePath: 'certs/store.p12', data: p12 },
      { relativePath: 'docs/readme.md', data: utf8('# keep\n') },
    ]);

    assert.ok(zip.has('custom/skills/keys/id_rsa'), '#164 契约不变：加密导出整份带走，不排除');
    assert.ok(zip.has('custom/skills/certs/store.p12'), '同上：密钥库也在包里');
    assert.deepEqual(Buffer.from(zip.readEntry('custom/skills/certs/store.p12')), Buffer.from(p12), '二进制逐字节不变');
    assert.equal(
      result.report.security.containsSecrets,
      true,
      '包里确实躺着私钥与密钥库 ⇒ 必须 true；内容扫描看不见时只能靠文件名对上账，不许谎报 false',
    );
    assert.equal(result.manifest.fileSectionRedactions, undefined, '#164 契约不变：加密导出不写脱敏清单');
  });
});
