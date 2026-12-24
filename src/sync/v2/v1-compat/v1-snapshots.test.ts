/**
 * `readSnapshotFacts`：把 v1 本地快照目录读成「事实」，不加解释。
 *
 * 两处必须显式失败的边界：
 * - 加密快照没密码 → `locked`（内容不可读，绝不猜，也绝不把密文当内容）；
 * - 声明里出现注册表不认识的分区 → `unknownSections`，由上层判 blocker（迁移无法接手）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readSnapshotFacts } from './v1-snapshots.ts';

const HASH_SKILLS = 'c'.repeat(64);

async function makeDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dcm-migrate-snap-'));
}

interface SnapshotFixtureOptions {
  readonly id?: string;
  readonly sectionIds?: readonly string[];
  readonly sectionHashes?: Readonly<Record<string, string>>;
  readonly redactions?: readonly Record<string, unknown>[];
  readonly skills?: Readonly<Record<string, string>>;
  readonly keepFile?: boolean;
  readonly encrypted?: boolean;
  readonly extraManifest?: Readonly<Record<string, unknown>>;
}

async function writeSnapshot(dir: string, opts: SnapshotFixtureOptions = {}): Promise<string> {
  await mkdir(dir, { recursive: true });
  const manifest = {
    schemaVersion: 1,
    sectionIds: opts.sectionIds ?? ['skills'],
    ...(opts.redactions === undefined ? {} : { fileSectionRedactions: opts.redactions }),
    ...(opts.extraManifest ?? {}),
  };
  await writeFile(
    join(dir, 'manifest.json'),
    JSON.stringify({
      id: opts.id ?? 'snap-1',
      createdAt: '2026-12-01T08:00:00.000Z',
      manifest,
      sectionHashes: opts.sectionHashes ?? { skills: HASH_SKILLS },
    }, null, 2),
    'utf8',
  );
  const skills = opts.skills ?? { 'alpha.md': '# alpha\n' };
  const skillsDir = join(dir, 'custom', 'skills');
  await mkdir(skillsDir, { recursive: true });
  for (const [rel, content] of Object.entries(skills)) {
    const target = join(skillsDir, ...rel.split('/'));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  if (opts.keepFile === true) {
    await writeFile(
      join(skillsDir, '.gitkeep'),
      'DSH Config Manager sync placeholder (keep empty section dir)',
      'utf8',
    );
  }
  if (opts.encrypted === true) {
    await writeFile(join(dir, 'sections.encrypted.json'), JSON.stringify({ encrypted: { info: {}, data: 'x' } }), 'utf8');
  }
  return dir;
}

test('missing：目录里没有 manifest.json 时是 missing，不是空快照', async () => {
  const root = await makeDir();
  try {
    const facts = await readSnapshotFacts(join(root, 'nope'));
    assert.equal(facts.status, 'missing');
    assert.equal(facts.id, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('corrupt：manifest.json 不是 JSON 时显式 corrupt', async () => {
  const root = await makeDir();
  try {
    await writeFile(join(root, 'manifest.json'), '{ broken', 'utf8');
    const facts = await readSnapshotFacts(root);
    assert.equal(facts.status, 'corrupt');
    assert.match(facts.detail ?? '', /manifest\.json/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ok：明文快照给出分区事实 + 逐文件内容 hash（v2 清单的唯一来源）', async () => {
  const root = await makeDir();
  try {
    await writeSnapshot(root, { skills: { 'alpha.md': '# alpha\n', 'nested/beta.md': '# beta\n' } });
    const facts = await readSnapshotFacts(root);
    assert.equal(facts.status, 'ok');
    assert.equal(facts.id, 'snap-1');
    assert.equal(facts.encrypted, false);
    assert.deepEqual(facts.sectionIds, ['skills']);
    assert.equal(facts.sectionFacts.length, 1);
    const skills = facts.sectionFacts[0];
    assert.equal(skills?.section, 'skills');
    assert.equal(skills?.declaredHash, HASH_SKILLS);
    assert.equal(skills?.entryCount, 2);
    assert.equal(skills?.contentAddressed, false);
    assert.deepEqual(skills?.redactedPaths, []);
    assert.deepEqual(facts.files.map((file) => file.relativePath).sort(), ['alpha.md', 'nested/beta.md']);
    for (const file of facts.files) {
      assert.match(file.contentHash ?? '', /^[0-9a-f]{64}$/);
      assert.ok((file.sizeBytes ?? 0) > 0);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ok：.gitkeep 占位按「名 + 内容」双匹配跳过，不冒充用户文件', async () => {
  const root = await makeDir();
  try {
    await writeSnapshot(root, { keepFile: true, skills: { 'alpha.md': '# alpha\n' } });
    const facts = await readSnapshotFacts(root);
    assert.equal(facts.status, 'ok');
    assert.deepEqual(facts.files.map((file) => file.relativePath), ['alpha.md']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ok：脱敏记录带出路径（只有路径、没有值），上层据此拒绝建基线', async () => {
  const root = await makeDir();
  try {
    await writeSnapshot(root, {
      redactions: [{ section: 'skills', path: 'alpha.md', action: 'redacted', reason: 'secret' }],
    });
    const facts = await readSnapshotFacts(root);
    assert.equal(facts.status, 'ok');
    assert.deepEqual(facts.sectionFacts[0]?.redactedPaths, ['alpha.md']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('locked：加密快照没密码时不可读也不猜（sectionFacts 恒空）', async () => {
  const root = await makeDir();
  try {
    await writeSnapshot(root, { encrypted: true });
    const facts = await readSnapshotFacts(root);
    assert.equal(facts.status, 'locked');
    assert.equal(facts.encrypted, true);
    assert.deepEqual(facts.sectionFacts, []);
    assert.match(facts.detail ?? '', /password/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('corrupt：加密快照给了错密码 → 解密失败显式失败，不降级成空分区', async () => {
  const root = await makeDir();
  try {
    await writeSnapshot(root, { encrypted: true });
    const facts = await readSnapshotFacts(root, { password: 'wrong-password' });
    assert.equal(facts.status, 'corrupt');
    assert.match(facts.detail ?? '', /decryption failed|sealed payload/);
    assert.deepEqual(facts.sectionFacts, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('unknownSections：声明里出现注册表不认识的分区名时带出，不静默丢', async () => {
  const root = await makeDir();
  try {
    await writeSnapshot(root, {
      sectionIds: ['skills', 'future-section'],
      sectionHashes: { skills: HASH_SKILLS, 'future-section': 'd'.repeat(64) },
    });
    const facts = await readSnapshotFacts(root);
    assert.equal(facts.status, 'ok');
    assert.deepEqual(facts.unknownSections, ['future-section']);
    assert.deepEqual(facts.sectionIds, ['skills']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// ── WS-I closing: F10 — the non-secret EncryptionInfo must survive migration ──
// The ciphertext body (`data`) must never enter the handoff document; format/KDF/salt must.
test('encryption info is carried verbatim, ciphertext body is stripped (F10)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dcm-migrate-snap-'));
  try {
    const dir = join(root, 'snap-1');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'manifest.json'), JSON.stringify({
      id: 'snap-1',
      createdAt: '2026-12-01T08:00:00.000Z',
      manifest: { schemaVersion: 1, sectionIds: ['skills'] },
      sectionHashes: {},
    }, null, 2), 'utf8');
    await writeFile(join(dir, 'sections.encrypted.json'), JSON.stringify({
      encrypted: {
        info: { format: 'dcm-sync-sealed', formatVersion: 1, keyId: 'k1', iterations: 600000, data: 'CIPHERTEXT-BODY' },
        data: 'CIPHERTEXT-BODY',
      },
    }, null, 2), 'utf8');

    const facts = await readSnapshotFacts(dir);
    assert.equal(facts.status, 'locked');
    assert.notEqual(facts.encryptionInfo, null);
    const info = facts.encryptionInfo as Record<string, unknown>;
    assert.equal(info['format'], 'dcm-sync-sealed');
    assert.equal(info['formatVersion'], 1);
    assert.equal(info['keyId'], 'k1');
    assert.equal(info['iterations'], 600000);
    // 密文本体一个字节都不该出现在事实里
    assert.equal(info['data'], undefined);
    assert.ok(!JSON.stringify(facts).includes('CIPHERTEXT-BODY'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
