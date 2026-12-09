/**
 * 收集一致守卫（P0-C / INV-COLLECTION-004，任务书 §7.5 / §7.6）。
 *
 * 守的是什么：同一个 `self` 分区有**两套收集面** ——
 *  - GUI 侧：`src/adapters/self.ts` 的 `SELF_CONFIG_FILES`（相对 `$DSH_HOME/dsh-config-manager/`）；
 *  - 离线（CLI）侧：`src/core/backup-plan.ts` 的 `SELF_OFFLINE_FILES`（home 相对，带 baseDir 前缀）。
 *
 * 两边是**手工维护的两份清单**，没有任何一处代码把它们绑在一起 —— 这正是 INV-COLLECTION-004
 * 的成因：CLI 侧曾比 GUI 多出 `sync/sync-config.json` 与 `sync/sync-autosync.json` 两项，
 * 于是「离线备份打包带走了同步目标与自动同步开关」，而 GUI 不带。
 *
 * 守卫的判据是**集合相等**，不是「谁包含谁」：只改一边（任一边新增/删除）都必须红。
 *
 * 坐标系：CLI 条目带 `dsh-config-manager/` 前缀（那是 `baseDir`），GUI 白名单是相对 baseDir 的。
 * 所以比对前统一剥前缀，并且**先单独钉住前缀形状** —— 否则以后有人写成裸 rel，剥离会静默变成
 * 空操作，守卫会在错误的坐标系上「相等」，比没有守卫更坏。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  PLUGIN_FILES_OFFLINE_FILES,
  SELF_OFFLINE_FILES,
  collectBackupEntries,
  isSensitiveFileName,
  isSensitivePluginFile,
} from '../../src/core/backup-plan.ts';
import { SELF_CONFIG_FILES, SELF_IMPORT_BLOCKED_RELS } from '../../src/adapters/self/self.ts';
import { DEFAULT_PLUGIN_FILE_WHITELIST, PluginFilesAdapter } from '../../src/adapters/plugin/plugin-files.ts';
import { makeContext } from '../../src/adapters/test-helpers.ts';
import { DshFileSystemFacade } from '../../src/index.ts';
import { isSensitiveHomeRel } from '../../src/utils/paths.ts';

/** `self` 分区在 `$DSH_HOME` 下的 baseDir（与 `SELF_CONFIG_FILES` 的上游契约一致）。 */
const SELF_BASE_PREFIX = 'dsh-config-manager/';

/**
 * 冻结基线：`self` 分区的可搬配置文件条数。
 *
 * 为什么要有这个数字：集合相等只能发现「两边不一致」，发现不了「两边被同时改宽」。
 * 这个数字是给人看的刹车 —— 想改它，必须同时改 GUI 白名单、CLI 清单与本行三处，
 * 并在变更说明里写清「新增的这份文件为什么可以跨机搬运」。
 */
const SELF_FILE_COUNT_BASELINE = 5;

function stripBasePrefix(rel: string): string {
  return rel.startsWith(SELF_BASE_PREFIX) ? rel.slice(SELF_BASE_PREFIX.length) : rel;
}

const CLI_RELS = SELF_OFFLINE_FILES.map(stripBasePrefix).sort();
const GUI_RELS = [...SELF_CONFIG_FILES].sort();

test('漂移守卫：CLI 清单的每一项都带 self 的 baseDir 前缀（否则下面的坐标换算会静默失效）', () => {
  for (const rel of SELF_OFFLINE_FILES) {
    assert.ok(
      rel.startsWith(SELF_BASE_PREFIX),
      `CLI 条目必须以 ${SELF_BASE_PREFIX} 开头（那是 baseDir），实际是 ${rel}`,
    );
  }
});

test('漂移守卫：CLI 离线清单 == GUI 白名单（集合相等，任一边改单边都红）', () => {
  assert.deepEqual(CLI_RELS, GUI_RELS, 'GUI 与离线 CLI 的 self 收集面必须逐项一致');
});

test('漂移守卫：导入侧挡下的 rel 绝不出现在导出清单里（导出侧也不带走）', () => {
  const cli = new Set(CLI_RELS);
  for (const blocked of SELF_IMPORT_BLOCKED_RELS) {
    assert.equal(
      cli.has(blocked),
      false,
      `${blocked} 被 SELF_IMPORT_BLOCKED_RELS 挡在导入侧，导出侧也不该打包带走（SEC-01）`,
    );
  }
});

test('漂移守卫：GUI 白名单每一项都在 CLI 清单里（防只改一边的另一半）', () => {
  const cli = new Set(CLI_RELS);
  for (const rel of SELF_CONFIG_FILES) {
    assert.equal(cli.has(rel), true, `GUI 白名单里的 ${rel} 在离线 CLI 清单里缺失`);
  }
});

test('漂移守卫：条目数钉在冻结基线（同时改宽两边也要被这行拦住）', () => {
  assert.equal(SELF_OFFLINE_FILES.length, SELF_FILE_COUNT_BASELINE, 'CLI 清单条目数偏离冻结基线');
  assert.equal(SELF_CONFIG_FILES.length, SELF_FILE_COUNT_BASELINE, 'GUI 白名单条目数偏离冻结基线');
});

test('Q17-A：dsh-ssh.json 进入双侧敏感名黑名单（大小写与嵌套路径均命中）', () => {
  for (const rel of ['dsh-ssh.json', 'DSH-SSH.JSON', 'plugin-config/dsh-ssh.json']) {
    assert.equal(isSensitiveFileName(rel), true, `isSensitiveFileName 必须命中 ${rel}`);
    assert.equal(isSensitiveHomeRel(rel), true, `isSensitiveHomeRel 必须命中 ${rel}`);
  }
});

test('Q17-A：DEFAULT_PLUGIN_FILE_WHITELIST 不再默认包含 dsh-ssh.json', () => {
  assert.equal(DEFAULT_PLUGIN_FILE_WHITELIST.includes('dsh-ssh.json'), false);
});

test('RV-07 / G5：GUI PluginFilesAdapter 与 CLI collectBackupEntries 对 pluginFiles 敏感名行为一致且不读敏感文件', async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-q17-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, 'home');
  const write = async (rel: string, content: string): Promise<void> => {
    const abs = path.join(home, ...rel.split('/'));
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf8');
  };

  await write('dsh-ssh.json', '{"hosts":{"h1":{"password":"ssh-plaintext-password"}}}');
  await write('pet.json', '{"pet":"ok"}');
  await write('plugin-config/ok.json', '{"ok":1}');
  await write('plugin-config/dsh-ssh.json', '{"hosts":{"h2":{"password":"nested-ssh-password"}}}');
  await write('plugin-config/.env', 'TOKEN=leak\n');
  await write('plugin-config/id_rsa', 'placeholder-key\n');
  await write('plugin-config/auth.json', '{"token":"x"}');
  await write('plugin-config/api.key', 'key-body\n');
  await write('plugin-config/vault/secret.txt', 'vault-body\n');

  // CLI 侧
  const cli = await collectBackupEntries(home, ['pluginFiles']);
  const cliRels = cli.entries
    .map((e) => (e.name.startsWith('plugin-files/') ? e.name.slice('plugin-files/'.length) : e.name))
    .sort();

  // GUI 侧（真实磁盘门面 + readFile spy + 故意把 dsh-ssh.json 放进白名单验证黑名单仍拦截）
  const ctx = makeContext(process.platform, home);
  const facade = new DshFileSystemFacade(home);
  const readPaths: string[] = [];
  const origReadFile = facade.readFile.bind(facade);
  facade.readFile = async (rel: string) => {
    readPaths.push(rel.replaceAll('\\', '/'));
    return origReadFile(rel);
  };
  ctx.fs = facade as unknown as typeof ctx.fs;

  const adapter = new PluginFilesAdapter(['dsh-ssh.json', 'pet.json'], 'plugin-config');
  const gui = await adapter.export(ctx, { includeSecrets: false });
  const guiRels = gui.data.files.map((f) => f.relativePath).sort();

  assert.deepEqual(cliRels, ['pet.json', 'plugin-config/ok.json']);
  assert.deepEqual(guiRels, cliRels, 'GUI 与 CLI pluginFiles 收集面必须逐项一致');

  const cliText = cli.entries.map((e) => Buffer.from(e.data).toString('utf8')).join('\n');
  const guiText = gui.data.files.map((f) => Buffer.from(f.data).toString('utf8')).join('\n');
  for (const text of [cliText, guiText]) {
    assert.equal(text.includes('ssh-plaintext-password'), false);
    assert.equal(text.includes('nested-ssh-password'), false);
  }

  const sensitivePaths = [
    'dsh-ssh.json',
    'plugin-config/dsh-ssh.json',
    'plugin-config/.env',
    'plugin-config/id_rsa',
    'plugin-config/auth.json',
    'plugin-config/api.key',
    'plugin-config/vault/secret.txt',
  ];
  for (const s of sensitivePaths) {
    assert.equal(readPaths.includes(s), false, `敏感文件 ${s} 不得被 readFile 读取`);
  }

  assert.ok(
    gui.warnings.some((w) => w.includes('dsh-ssh.json')),
    `GUI warnings 应报告跳过的敏感文件（实际: ${JSON.stringify(gui.warnings)}）`,
  );
  const cliSec = cli.sections.find((s) => s.sectionId === 'pluginFiles');
  assert.ok((cliSec?.excludedCount ?? 0) > 0, 'CLI pluginFiles.excludedCount 必须大于 0');
});

test('漂移守卫：CLI pluginFiles 白名单 == GUI 默认白名单（均不含 dsh-ssh.json）且 followedFileLinks 敏感目标同样拒收', async () => {
  assert.deepEqual([...PLUGIN_FILES_OFFLINE_FILES].sort(), [...DEFAULT_PLUGIN_FILE_WHITELIST].sort());
  assert.equal(PLUGIN_FILES_OFFLINE_FILES.includes('dsh-ssh.json'), false);
  assert.equal(isSensitivePluginFile('dsh-ssh.json'), true);

  // 通过 listRecursiveDetailed 注入 followedFileLinks，验证 PluginFilesAdapter 与 FileCollectionAdapter 同口径剔除敏感目标链接
  const ctx = makeContext('win32', 'C:\\Users\\alice');
  await ctx.fs.writeFile('plugin-config/ok.json', Buffer.from('{"ok":1}', 'utf8'));
  await ctx.fs.writeFile('plugin-config/sneaky-link.json', Buffer.from('secret-via-link', 'utf8'));
  ctx.fs.listRecursiveDetailed = async () => ({
    paths: ['plugin-config/ok.json', 'plugin-config/sneaky-link.json'],
    skippedLinks: [],
    skippedDepDirs: [],
    followedLinks: 1,
    unreadableDirs: [],
    followedFileLinks: [
      { path: 'plugin-config/sneaky-link.json', target: 'dsh-ssh.json' },
    ],
  });

  const adapter = new PluginFilesAdapter([], 'plugin-config');
  const out = await adapter.export(ctx, { includeSecrets: false });
  assert.deepEqual(out.data.files.map((f) => f.relativePath), ['plugin-config/ok.json']);
  assert.ok(out.warnings.some((w) => w.includes('sneaky-link.json')), '敏感目标链接必须进入告警');
});
