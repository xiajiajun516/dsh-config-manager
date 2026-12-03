/**
 * 本机对象扫描器测试（#W29）。
 *
 * 断言口径全部落在「可复现的字节 / 结构」上，不碰真实 fs：面由 `makeSurface()` 造，
 * 于是「读不出」「列举后消失」「密文」这些在真机上难制造的态都能精确复现。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import type { ManifestV2, ObjectEntry } from '../contracts.ts';
import type { SectionId } from '../../../schema/types.ts';
import {
  createLocalScanner,
  LocalScanError,
  type LocalScanDeps,
  type LocalScanSectionSurface,
} from './scan.ts';

const NOW = '2026-12-03T00:00:00.000Z';

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function sha(text: string): string {
  return `sha256:${createHash('sha256').update(bytes(text)).digest('hex')}`;
}

interface SurfaceSpec {
  readonly encrypted?: boolean;
  readonly files: readonly string[];
  readonly data: Record<string, Uint8Array | Error>;
}

function makeSurface(section: SectionId, spec: SurfaceSpec): LocalScanSectionSurface {
  return {
    section,
    encrypted: spec.encrypted === true,
    async listRelPaths() {
      return spec.files;
    },
    async readBytes(relativePath: string) {
      const value = spec.data[relativePath];
      if (value === undefined) {
        const missing = new Error(`unknown fixture path: ${relativePath}`);
        (missing as { code?: string }).code = 'ENOENT';
        throw missing;
      }
      if (value instanceof Error) throw value;
      return value;
    },
  };
}

function ioError(code: string, message: string): Error {
  const error = new Error(message);
  (error as { code?: string }).code = code;
  return error;
}

function makeScanner(
  surfaces: Partial<Record<SectionId, LocalScanSectionSurface>>,
  overrides: Partial<LocalScanDeps> = {},
) {
  const asked: SectionId[] = [];
  const scanner = createLocalScanner({
    groupId: 'group-1',
    providerId: 'git',
    now: () => NOW,
    surfaceOf: (section) => {
      asked.push(section);
      return surfaces[section];
    },
    ...overrides,
  });
  return { scanner, asked };
}

function objectEntry(manifest: ManifestV2, path: string): ObjectEntry {
  const entry = manifest.objects[path];
  assert.ok(entry, `expected an object at ${path}`);
  return entry;
}

test('多分区正常：对象路径 / hash / 分区表都来自字节', async () => {
  const { scanner } = makeScanner({
    skills: makeSurface('skills', {
      files: ['alpha/SKILL.md', 'beta/SKILL.md'],
      data: { 'alpha/SKILL.md': bytes('alpha'), 'beta/SKILL.md': bytes('beta') },
    }),
    agentPresets: makeSurface('agentPresets', {
      files: ['review.md'],
      data: { 'review.md': bytes('review') },
    }),
  });

  const result = await scanner.scan({ deviceId: 'dev-1', sections: ['skills', 'agentPresets'] });

  assert.equal(result.unreadable.length, 0);
  assert.equal(result.stats.objects, 3);
  assert.equal(result.stats.bytes, bytes('alpha').length + bytes('beta').length + bytes('review').length);
  assert.equal(objectEntry(result.manifest, 'skills/alpha/SKILL.md').hash, sha('alpha'));
  assert.equal(objectEntry(result.manifest, 'skills/beta/SKILL.md').hash, sha('beta'));
  // home 基准来自 FILE_BASES：skills → 'skills'，agentPresets → '.agent-presets'（不是分区名）
  assert.equal(objectEntry(result.manifest, '.agent-presets/review.md').size, bytes('review').length);
  assert.deepEqual(Object.keys(result.manifest.sections).sort(), ['agentPresets', 'skills']);
  assert.equal(result.manifest.sections['skills']?.objectCount, 2);
  assert.equal(result.manifest.sections['skills']?.encrypted, false);
  assert.equal(result.manifest.deviceId, 'dev-1');
  assert.equal(result.manifest.generation, 1);
  assert.equal(result.manifest.parentGeneration, null);
});

test('空分区：0 对象但清单仍合法，分区仍在表里', async () => {
  const { scanner } = makeScanner({
    skills: makeSurface('skills', { files: [], data: {} }),
  });

  const result = await scanner.scan({ deviceId: 'dev-1', sections: ['skills'] });

  assert.deepEqual(result.manifest.objects, {});
  assert.equal(result.manifest.sections['skills']?.objectCount, 0);
  assert.equal(result.stats.objects, 0);
  assert.equal(result.stats.bytes, 0);
  assert.equal(result.unreadable.length, 0);
});

test('存在但读不出：进 unreadable，其余对象一个不丢（R-03）', async () => {
  const { scanner } = makeScanner({
    skills: makeSurface('skills', {
      files: ['a.md', 'b.md', 'c.md'],
      data: {
        'a.md': bytes('a'),
        'b.md': ioError('EACCES', 'denied'),
        'c.md': bytes('c'),
      },
    }),
  });

  const result = await scanner.scan({ deviceId: 'dev-1', sections: ['skills'] });

  assert.deepEqual(result.unreadable, ['skills/b.md']);
  assert.deepEqual(Object.keys(result.manifest.objects), ['skills/a.md', 'skills/c.md']);
  assert.equal(result.stats.objects, 2);
  // 分区仍记 objectCount=2：读不出的那条不冒充对象，也不让整个分区消失
  assert.equal(result.manifest.sections['skills']?.objectCount, 2);
});

test('ENOENT 不算 unreadable：列举后消失的文件按「不存在」处理', async () => {
  const { scanner } = makeScanner({
    skills: makeSurface('skills', {
      files: ['gone.md', 'kept.md'],
      data: { 'gone.md': ioError('ENOENT', 'no such file'), 'kept.md': bytes('k') },
    }),
  });

  const result = await scanner.scan({ deviceId: 'dev-1', sections: ['skills'] });

  assert.deepEqual(result.unreadable, []);
  assert.deepEqual(Object.keys(result.manifest.objects), ['skills/kept.md']);
});

test('字典序：清单对象键按 ObjectPath 排序，与输入顺序无关', async () => {
  const { scanner } = makeScanner({
    skills: makeSurface('skills', {
      files: ['z.md', 'a/b.md', 'm.md'],
      data: { 'z.md': bytes('z'), 'a/b.md': bytes('b'), 'm.md': bytes('m') },
    }),
  });

  const result = await scanner.scan({ deviceId: 'dev-1', sections: ['skills'] });
  const paths = Object.keys(result.manifest.objects);

  assert.deepEqual(paths, [...paths].sort());
  assert.deepEqual(paths, ['skills/a/b.md', 'skills/m.md', 'skills/z.md']);
});

test('两次扫描逐字节相同（同一时间源 / 同一内容）', async () => {
  const spec = {
    files: ['x.md', 'y.md'],
    data: { 'x.md': bytes('x'), 'y.md': bytes('y') },
  };
  const first = makeScanner({ skills: makeSurface('skills', spec) }).scanner;
  const second = makeScanner({ skills: makeSurface('skills', spec) }).scanner;

  const a = await first.scan({ deviceId: 'dev-1', sections: ['skills'] });
  const b = await second.scan({ deviceId: 'dev-1', sections: ['skills'] });

  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('加密分区：hash 来自密文字节，改明文不动密文则 hash 不变（R-02）', async () => {
  const plaintext = 'PLAINTEXT-BEFORE';
  const cipherSame = bytes('CIPHERTEXT-STABLE');
  const surfaceA = makeSurface('sessions', {
    encrypted: true,
    files: ['s1/log.jsonl'],
    data: { 's1/log.jsonl': cipherSame },
  });
  const surfaceB = makeSurface('sessions', {
    encrypted: true,
    files: ['s1/log.jsonl'],
    // 明文改了、密文没变（同一份 seal 产物被复用）
    data: { 's1/log.jsonl': cipherSame },
  });
  void plaintext;

  const a = await makeScanner({ sessions: surfaceA }).scanner.scan({ deviceId: 'dev-1', sections: ['sessions'] });
  const b = await makeScanner({ sessions: surfaceB }).scanner.scan({ deviceId: 'dev-1', sections: ['sessions'] });

  const path = Object.keys(a.manifest.objects)[0];
  assert.ok(path);
  assert.equal(objectEntry(a.manifest, path).hash, sha('CIPHERTEXT-STABLE'));
  assert.equal(objectEntry(b.manifest, path).hash, objectEntry(a.manifest, path).hash);
  assert.equal(a.manifest.sections['sessions']?.encrypted, true);
});

test('只扫点名分区：未点名的面不会被列举', async () => {
  let skillsListed = 0;
  const skillsSurface: LocalScanSectionSurface = {
    section: 'skills',
    encrypted: false,
    async listRelPaths() {
      skillsListed += 1;
      return ['a.md'];
    },
    async readBytes() {
      return bytes('a');
    },
  };
  const { scanner, asked } = makeScanner({
    skills: skillsSurface,
    agentPresets: makeSurface('agentPresets', { files: ['p.md'], data: { 'p.md': bytes('p') } }),
  });

  const result = await scanner.scan({ deviceId: 'dev-1', sections: ['agentPresets'] });

  assert.deepEqual(asked, ['agentPresets']);
  assert.equal(skillsListed, 0);
  assert.deepEqual(Object.keys(result.manifest.objects), ['.agent-presets/p.md']);
});

test('非文件分区被点名：报 section-unsupported 而不是静默丢（结果类型里没有 skip 位）', async () => {
  const { scanner } = makeScanner({});

  await assert.rejects(
    () => scanner.scan({ deviceId: 'dev-1', sections: ['settings'] }),
    (error: unknown) => {
      assert.ok(error instanceof LocalScanError);
      assert.equal(error.code, 'section-unsupported');
      assert.equal(/sync-v2-scan:section-unsupported: settings/.test(error.message), true);
      return true;
    },
  );
});

test('列举失败：报 listing-failed 并点名分区，不返回空清单', async () => {
  const failing: LocalScanSectionSurface = {
    section: 'skills',
    encrypted: false,
    async listRelPaths() {
      throw ioError('EACCES', 'cannot read directory');
    },
    async readBytes() {
      return bytes('x');
    },
  };
  const { scanner } = makeScanner({ skills: failing });

  await assert.rejects(
    () => scanner.scan({ deviceId: 'dev-1', sections: ['skills'] }),
    (error: unknown) => {
      assert.ok(error instanceof LocalScanError);
      assert.equal(error.code, 'listing-failed');
      assert.equal(error.message.includes('skills: cannot read directory'), true);
      return true;
    },
  );
});
