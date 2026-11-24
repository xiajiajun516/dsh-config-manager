/**
 * 包内元数据与用户文件的**同名撞车**回归（S3 回报 + RT20 收口）。
 *
 * 缺陷形状：extras 的包内相对路径与 home 相对路径是 1:1 的，于是「载体」若也落在 `extras/` 下，
 * 用户 home 里真有一个顶层 `symlinks.json` 就会生成**同名 zip 条目**（谁覆盖谁取决于读侧去重顺序，
 * 两个方向都错：用户文件丢失，或载体被顶掉导致链接信息丢失）。
 *
 * 修法：载体落 zip 根的 `meta/<sectionId>/<name>`。本文件用真实 Exporter 出包、真实 parseZip 读回，
 * 断言两条条目并存且内容各自正确、且都进 checksums（缺一条即坏包）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Exporter } from './exporter.ts';
import { parseZip } from '../utils/zip.ts';
import { CHECKSUMS_FILE, MANIFEST_FILE, parseManifest } from '../schema/manifest.ts';
import { PACKAGE_META_PREFIX } from '../schema/coverage-map.ts';
import type { ConfigAdapter, ExportSection } from './types.ts';
import type { FilesSection } from '../schema/types.ts';
import { makeContext } from '../adapters/test-helpers.ts';

const USER_SYMLINKS = '{"mine":"user-bytes"}\n';
const CARRIER_LINKS = '{"schemaVersion":1,"links":[{"path":"zz-link","target":"../elsewhere"}]}';

/** extras 替身：一个用户顶层 `symlinks.json` + 一份包内载体 —— 二者必须并存不撞名 */
function extrasAdapter(): ConfigAdapter {
  const enc = new TextEncoder();
  const userBytes = enc.encode(USER_SYMLINKS);
  return {
    id: 'extras',
    displayName: 'Extras',
    defaultIncluded: false,
    portability: 'deviceSpecific',
    async export(): Promise<ExportSection<FilesSection>> {
      return {
        sectionId: 'extras',
        data: { version: 1, files: [{ relativePath: 'symlinks.json', contentHash: 'x', data: userBytes }] },
        counts: { files: 1 },
        warnings: [],
        metaFiles: [{ relativePath: 'symlinks.json', data: enc.encode(CARRIER_LINKS) }],
      };
    },
  } as unknown as ConfigAdapter;
}

async function tmpDir(t: { after: (fn: () => Promise<void>) => void }): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-extras-meta-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

test('载体与用户同名文件：包内路径分别是 meta/extras/symlinks.json 与 extras/symlinks.json', async (t) => {
  const dir = await tmpDir(t);
  const outPath = path.join(dir, 'extras.zip');
  const ctx = makeContext('win32', 'C:/home/.dsh', 'web');
  await new Exporter({ ctx, adapters: [extrasAdapter()], now: () => new Date('2026-11-24T00:00:00.000Z') })
    .export({ includeSecrets: false, only: ['extras'], outPath });

  const archive = parseZip(await fs.readFile(outPath));
  const names = archive.names();
  assert.equal(new Set(names).size, names.length, 'zip 内不得有重名条目');

  assert.ok(archive.has('extras/symlinks.json'), '用户顶层 symlinks.json 必须原样带走');
  assert.ok(archive.has(`${PACKAGE_META_PREFIX}extras/symlinks.json`), '载体必须落 meta/extras/ 下');
  assert.equal(
    Buffer.from(archive.readEntry('extras/symlinks.json')).toString('utf8'),
    USER_SYMLINKS,
    '用户文件字节原样',
  );
  assert.equal(
    Buffer.from(archive.readEntry(`${PACKAGE_META_PREFIX}extras/symlinks.json`)).toString('utf8'),
    CARRIER_LINKS,
    '载体内容不丢',
  );

  // 两者都必须进 checksums：读侧逐条校验，缺一条就是坏包
  const checksums = JSON.parse(Buffer.from(archive.readEntry(CHECKSUMS_FILE)).toString('utf8')) as
    { files?: Record<string, string> } | Record<string, string>;
  const keys = Object.keys((checksums as { files?: Record<string, string> }).files ?? checksums);
  assert.ok(keys.includes('extras/symlinks.json'), '用户文件在 checksums 里');
  assert.ok(keys.includes(`${PACKAGE_META_PREFIX}extras/symlinks.json`), '载体在 checksums 里');

  const manifest = parseManifest(Buffer.from(archive.readEntry(MANIFEST_FILE)).toString('utf8'));
  assert.equal(manifest.sections.extras, true, 'manifest 认这个分区');
});
