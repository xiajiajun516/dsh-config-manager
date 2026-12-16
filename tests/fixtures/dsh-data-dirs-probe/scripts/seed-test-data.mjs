#!/usr/bin/env node
/**
 * 为 dsh-data-dirs-probe 生成或清理本地测试数据，用于端到端验证
 * docs/contracts/plugin-data-declaration.md 的各项行为。
 *
 * 用法：
 *   node tests/fixtures/dsh-data-dirs-probe/scripts/seed-test-data.mjs seed
 *   node tests/fixtures/dsh-data-dirs-probe/scripts/seed-test-data.mjs seed --outside D:/dsh-probe-outside-media
 *   node tests/fixtures/dsh-data-dirs-probe/scripts/seed-test-data.mjs clean
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const ROOT = path.join(HOME, '.dsh-data-dirs-probe');
const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh');
const DSH_PROBE_ROOT = path.join(DSH_HOME, 'dsh-data-dirs-probe');

async function writeText(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, 'utf8');
}

async function seed(outsideDir) {
  const files = {
    // 1. main (role: config, required: true, exclude: secret-token.json, *.log, diag, **/tmp/**)
    'main/config.json': JSON.stringify({ probe: true, area: 'main' }, null, 2),
    'main/sub/nested-config.json': JSON.stringify({ ok: true }, null, 2),
    'main/sub/diag/keep.txt': 'SHOULD BE INCLUDED: root-only exclude "diag" does not match sub/diag\n',
    'main/secret-token.json': 'SHOULD BE EXCLUDED (root exact match)\n',
    'main/app.log': 'SHOULD BE EXCLUDED (*.log)\n',
    'main/sub/debug.log': 'SHOULD BE EXCLUDED (*.log at any depth)\n',
    'main/diag/dump.txt': 'SHOULD BE EXCLUDED (root dir "diag" and its subtree)\n',
    'main/a/b/tmp/scratch.txt': 'SHOULD BE EXCLUDED (**/tmp/**)\n',

    // 1a. main/assets (child, role: assets)
    'main/assets/theme.css': '/* SHOULD BE IN pluginAssets (deducted from main) */\n',
    // 1b. main/cache (child, role: cache -> default backup: skip)
    'main/cache/index.bin': 'SHOULD BE SKIPPED (role=cache default skip, deducted from main)\n',
    // 1c. main/cache-keep (child, role: cache, backup: take -> pluginAssets)
    'main/cache-keep/warm.bin': 'SHOULD BE IN pluginAssets (cache + backup=take)\n',
    // 1d. main/ignored-child (child, role: config, backup: skip)
    'main/ignored-child/local.json': 'SHOULD BE SKIPPED (backup=skip, deducted from main)\n',
    // 1e. main/nested (child, role: config) & main/nested/deep (grandchild, role: assets)
    'main/nested/layer2.json': JSON.stringify({ layer: 2 }, null, 2),
    'main/nested/deep/layer3.bin': 'SHOULD BE IN pluginAssets (3rd-level child, deducted from nested)\n',

    // 2. whitelist (include + exclude + independent child)
    'whitelist/settings.json': JSON.stringify({ whitelisted: true }, null, 2),
    'whitelist/unlisted.json': 'SHOULD BE EXCLUDED (not in include whitelist)\n',
    'whitelist/presets/default.json': JSON.stringify({ preset: 'default' }, null, 2),
    'whitelist/presets/sub/pro.json': JSON.stringify({ preset: 'pro' }, null, 2),
    'whitelist/presets/blocked.json': 'SHOULD BE EXCLUDED (exclude beats include)\n',
    'whitelist/presets/draft.tmp': 'SHOULD BE EXCLUDED (*.tmp beats include)\n',
    'whitelist/shallow/top.txt': 'SHOULD BE INCLUDED (shallow/* matches direct child)\n',
    'whitelist/shallow/sub/deep.txt': 'SHOULD BE EXCLUDED (shallow/* does not cross /)\n',
    'whitelist/child-free/banner.bin': 'SHOULD BE IN pluginAssets (child independent of parent include)\n',

    // 3. env-container (backup: skip parent + child profiles)
    'env-container/parent-ignored.txt': 'SHOULD BE SKIPPED (parent backup=skip)\n',
    'env-container/profiles/default.json': JSON.stringify({ profile: 'default' }, null, 2),

    // 4. external-media default path (used when neither env nor resolve applies)
    'default-media/sample.bin': 'SHOULD BE IN pluginAssets (fallback path when resolve/env unset)\n',

    // 5. explicit root: "osHome" top-level area
    'explicit-os/os-only.json': JSON.stringify({ root: 'osHome' }, null, 2),

    // 6. child detached from dshHome parent via root: "osHome"
    'detached-os-child/detached.bin': 'SHOULD BE IN pluginAssets (root: osHome detaches from dshHome parent)\n',
  };

  for (const [rel, content] of Object.entries(files)) {
    await writeText(path.join(ROOT, rel), content);
  }

  // 7. protocol v2 root: "dshHome" area and its same-root children
  const dshHomeFiles = {
    'home-config/config.json': JSON.stringify({ root: 'dshHome', area: 'dsh-home-main' }, null, 2),
    'home-config/inherited/inherited-asset.bin': 'SHOULD BE IN pluginAssets (child inherits parent root dshHome)\n',
    'home-config/explicit-dsh/note.json': JSON.stringify({ root: 'dshHome', explicit: true }, null, 2),
  };
  for (const [rel, content] of Object.entries(dshHomeFiles)) {
    await writeText(path.join(DSH_PROBE_ROOT, rel), content);
  }

  if (outsideDir) {
    const resolvedOutside = path.resolve(outsideDir);
    await writeText(
      path.join(resolvedOutside, 'outside-sample.bin'),
      'SHOULD BE IN pluginAssets via resolve + allowOutsideHome\n',
    );
    await writeText(
      path.join(ROOT, 'probe-config.json'),
      JSON.stringify({ mediaDir: resolvedOutside }, null, 2),
    );
    process.stdout.write(`Seeded probe files under: ${ROOT}\n`);
    process.stdout.write(`Seeded dshHome probe files under: ${DSH_PROBE_ROOT}\n`);
    process.stdout.write(`Seeded outside-home media under: ${resolvedOutside} (referenced by probe-config.json)\n`);
  } else {
    const resolvedInside = path.join(ROOT, 'resolved-media');
    await writeText(
      path.join(resolvedInside, 'resolved-sample.bin'),
      'SHOULD BE IN pluginAssets via resolve (inside home)\n',
    );
    await writeText(
      path.join(ROOT, 'probe-config.json'),
      JSON.stringify({ mediaDir: '.dsh-data-dirs-probe/resolved-media' }, null, 2),
    );
    process.stdout.write(`Seeded probe files under: ${ROOT}\n`);
    process.stdout.write(`Seeded dshHome probe files under: ${DSH_PROBE_ROOT}\n`);
    process.stdout.write(`resolve.from points to: .dsh-data-dirs-probe/resolved-media\n`);
    process.stdout.write(`Tip: pass --outside <dir> to also test allowOutsideHome.\n`);
  }
}

async function clean() {
  await fs.rm(ROOT, { recursive: true, force: true });
  process.stdout.write(`Removed: ${ROOT}\n`);
  await fs.rm(DSH_PROBE_ROOT, { recursive: true, force: true });
  process.stdout.write(`Removed: ${DSH_PROBE_ROOT}\n`);
}

const args = process.argv.slice(2);
const cmd = args[0];
const outsideIdx = args.indexOf('--outside');
const outsideDir = outsideIdx >= 0 ? args[outsideIdx + 1] : undefined;

if (cmd === 'seed') {
  await seed(outsideDir);
} else if (cmd === 'clean') {
  await clean();
} else {
  process.stderr.write(
    'Usage:\n'
    + '  node scripts/seed-test-data.mjs seed [--outside <dir>]\n'
    + '  node scripts/seed-test-data.mjs clean\n',
  );
  process.exit(1);
}
