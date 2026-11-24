/**
 * CLI 守卫单测（本轮修复的四条纪律，全部是「不能悄悄放过」的行为）：
 *  ① 参数白名单：verify 不再悄悄接受 --dry-run / --profile / --settings；
 *  ② snapshots / restore 的「快照目录读不出来」必须区别于「没有快照」（非 0 退出 + stderr）；
 *  ③ restore 的第三道写入门：本机有 DSH 在跑 → 拒绝（且 dry-run 不受影响）；
 *  ④ web 的四个目录从**同一个 root** 派生（--data-dir 尾段命中 snapshots/exports 时上溯一层）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parseCli, resolveWebPaths, runCli, type CliIo } from './index.ts';
import { parseAuditReport } from '../schema/audit-report.ts';

async function withTmp<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dsh-cm-cli-guards-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function captureIo(): { io: CliIo; out: string[] } {
  const out: string[] = [];
  const io: CliIo = { log: (s) => out.push(s), error: (s) => out.push(s) };
  return { io, out };
}

/* ---------------------------------------------------------------- ① 参数白名单 */

test('G-01 verify 必须拒绝 --dry-run / --profile / --settings（不得悄悄接受并忽略）', () => {
  for (const args of [
    ['verify', '--dry-run'],
    ['verify', '--profile', 'dev'],
    ['verify', '--settings', '/s/settings.yaml'],
  ]) {
    assert.equal(parseCli(args).ok, false, '应拒绝: ' + args.join(' '));
  }
  // --id 是 verify 位置参数的等价写法（见 help 的 verify 段），必须继续可用。
  const byId = parseCli(['verify', '--id', 'backup.zip']);
  assert.ok(byId.ok);
  assert.equal(byId.options.id, 'backup.zip');
});

test('G-02 其它命令也按「真正用到才放行」拒绝 restore 系参数', () => {
  assert.equal(parseCli(['snapshots', '--profile', 'dev']).ok, false, 'snapshots 不用 --profile');
  assert.equal(parseCli(['snapshots', '--settings', '/s']).ok, false, 'snapshots 不用 --settings');
  assert.equal(parseCli(['snapshots', '--dry-run']).ok, false, 'snapshots 不用 --dry-run');
  // 反向：真正用到这些参数的命令必须继续放行（不能为了「统一拒绝」把它们一起打死）。
  assert.ok(parseCli(['reinstall', '--dry-run']).ok, 'reinstall 真的用 --dry-run');
  assert.ok(parseCli(['backup', '--dry-run']).ok, 'backup 真的用 --dry-run');
  assert.ok(parseCli(['import', '--from', 'claude-code', '--dry-run']).ok, 'import 真的用 --dry-run');
  const web = parseCli(['web', '--profile', 'dev']);
  assert.ok(web.ok, 'web 真的用 --profile（救急台「恢复」页的目标档案）');
  assert.equal(web.options.profile, 'dev');
  assert.ok(parseCli(['restore', '--id', 'x', '--dry-run', '--profile', 'dev', '--settings', '/s']).ok, 'restore 全都要');
});

/* ---------------------------------------------------------------- ② 读不到 ≠ 没有 */

test('G-03 snapshots：快照目录读不出来 → stderr 说明 + 非 0 退出（绝不显示成「无快照」）', async () => {
  await withTmp(async (tmp) => {
    // 用一个**普通文件**占住快照目录路径：readdir 必失败（ENOTDIR），且不是「目录不存在」。
    const dataDir = path.join(tmp, 'snapshots-as-file');
    await fs.writeFile(dataDir, 'not a directory', 'utf8');
    const { io, out } = captureIo();
    const code = await runCli(['snapshots', '--data-dir', dataDir], io, { DSH_HOME: path.join(tmp, 'home') });
    assert.equal(code, 1, '读不出来必须非 0 退出');
    const text = out.join('\n');
    assert.match(text, /快照目录读不出来/, '必须把事实打到 stderr');
    assert.doesNotMatch(text, /无快照/, '不得显示成「没有快照」');
  });
});

test('G-04 restore：默认挑快照时目录读不出来 → 如实打印 + 非 0 退出', async () => {
  await withTmp(async (tmp) => {
    const dataDir = path.join(tmp, 'snapshots-as-file');
    await fs.writeFile(dataDir, 'not a directory', 'utf8');
    const { io, out } = captureIo();
    const code = await runCli(['restore', '--data-dir', dataDir], io, { DSH_HOME: path.join(tmp, 'home') });
    assert.equal(code, 1);
    assert.match(out.join('\n'), /快照目录读不出来/);
  });
});

test('G-05 没有快照（目录不存在）仍照旧：snapshots 返回 0 并打印「无快照」', async () => {
  await withTmp(async (tmp) => {
    const { io, out } = captureIo();
    const code = await runCli(['snapshots', '--data-dir', path.join(tmp, 'missing')], io, { DSH_HOME: path.join(tmp, 'home') });
    assert.equal(code, 0, '目录不存在 ≠ 读不出来（core 的 listSnapshots 只有 ENOENT 才算没有）');
    assert.match(out.join('\n'), /无快照/);
  });
});

/* ---------------------------------------------------------------- ③ restore 的第三道门 */

/** 造一个「可恢复」的最小快照 + 当前 home 文件。 */
async function seedRestorableSnapshot(tmp: string): Promise<{ homeDir: string; dataDir: string; id: string }> {
  const homeDir = path.join(tmp, 'home');
  const dataDir = path.join(tmp, 'snapshots');
  const id = 'snap-guard-1';
  const dir = path.join(dataDir, id);
  await fs.mkdir(path.join(dir, 'blobs', 'host'), { recursive: true });
  await fs.writeFile(path.join(dir, 'blobs', 'host', 'settings'), 'SNAPSHOT settings\n', 'utf8');
  await fs.writeFile(path.join(dir, 'snapshot.json'), JSON.stringify({
    id, createdAt: '2026-08-14T12:00:00.000Z', sourceZip: 'backup.zip', status: 'done',
    entries: [],
    hostFileBackups: [{ relPath: 'settings.yaml', blobPath: 'blobs/host/settings', existed: true }],
    beforePlugins: [],
  }), 'utf8');
  await fs.mkdir(homeDir, { recursive: true });
  await fs.writeFile(path.join(homeDir, 'settings.yaml'), 'CURRENT settings\n', 'utf8');
  // 心跳落在候选控制根之一（--data-dir 本身）下：pid 用本进程 → 判定为「正在跑」
  await fs.mkdir(path.join(dataDir, 'running'), { recursive: true });
  return { homeDir, dataDir, id };
}

test('G-06 restore：本机有 DSH 在跑 → 拒绝执行（与救急台 checkWriteGates 同源）', async () => {
  await withTmp(async (tmp) => {
    const { homeDir, dataDir, id } = await seedRestorableSnapshot(tmp);
    await fs.writeFile(path.join(dataDir, 'running', 'web.json'), JSON.stringify({
      schemaVersion: 1, name: 'web', pid: process.pid, port: 3099,
      startedAt: new Date().toISOString(), updatedAt: Date.now(),
    }), 'utf8');

    const { io, out } = captureIo();
    const code = await runCli(['restore', '--id', id, '--data-dir', dataDir], io, { DSH_HOME: homeDir });
    assert.equal(code, 1, 'DSH 在跑时恢复必须被拒绝');
    const text = out.join('\n');
    assert.match(text, /检测到 DSH 正在运行/);
    assert.match(text, /dcm web/, '必须给出「起不来时」的出口');
    assert.equal(
      await fs.readFile(path.join(homeDir, 'settings.yaml'), 'utf8'),
      'CURRENT settings\n',
      '被拒绝时一个字节都不许改',
    );
  });
});

test('G-07 restore --dry-run：DSH 在跑也照旧只打印计划（门只在真实执行前）', async () => {
  await withTmp(async (tmp) => {
    const { homeDir, dataDir, id } = await seedRestorableSnapshot(tmp);
    await fs.writeFile(path.join(dataDir, 'running', 'web.json'), JSON.stringify({
      schemaVersion: 1, name: 'web', pid: process.pid, port: 3099,
      startedAt: new Date().toISOString(), updatedAt: Date.now(),
    }), 'utf8');

    const { io, out } = captureIo();
    const code = await runCli(['restore', '--dry-run', '--id', id, '--data-dir', dataDir], io, { DSH_HOME: homeDir });
    assert.equal(code, 0, 'dry-run 零写入，不受写入门影响');
    assert.match(out.join('\n'), /动作计划/);
    assert.equal(await fs.readFile(path.join(homeDir, 'settings.yaml'), 'utf8'), 'CURRENT settings\n');
  });
});

/* ---------------------------------------------------------------- ④ web 目录派生 */

test('G-08 resolveWebPaths：快照/导出/锁/数据根四处必须同源（--data-dir 只上溯一次）', () => {
  // 统一先 resolve：Windows 下 '\\root' 是「当前盘符根」，函数内部也会 resolve，避免断言口径不一致。
  const homeDsh = path.resolve(path.sep, 'home', 'dsh');
  const root = path.resolve(path.sep, 'root');
  const env = { DSH_HOME: homeDsh } as Record<string, string | undefined>;

  // 尾段命中 snapshots：上溯一层当作 root，四个目录都挂在它下面。
  const fromSnapshots = resolveWebPaths({ dataDir: path.join(root, 'snapshots') }, env);
  assert.equal(fromSnapshots.root, root);
  assert.equal(fromSnapshots.dataDir, root);
  assert.equal(fromSnapshots.snapshotsDir, path.join(root, 'snapshots'));
  assert.equal(fromSnapshots.exportsDir, path.join(root, 'exports'), '导出目录也必须上溯（不再挂到 leaf 下）');
  assert.equal(fromSnapshots.locksDir, path.join(root, 'locks'));

  // exports 同理
  const fromExports = resolveWebPaths({ dataDir: path.join(root, 'exports') }, env);
  assert.equal(fromExports.snapshotsDir, path.join(root, 'snapshots'));
  assert.equal(fromExports.exportsDir, path.join(root, 'exports'));

  // 直接给数据根
  const fromRoot = resolveWebPaths({ dataDir: root }, env);
  assert.equal(fromRoot.snapshotsDir, path.join(root, 'snapshots'));
  assert.equal(fromRoot.exportsDir, path.join(root, 'exports'));

  // --data-root 恒为准（即使同时给了 leaf 形态的 --data-dir）
  const other = path.resolve(path.sep, 'other');
  const explicitRoot = resolveWebPaths({ dataRoot: other, dataDir: path.join(root, 'snapshots') }, env);
  assert.equal(explicitRoot.root, other);
  assert.equal(explicitRoot.snapshotsDir, path.join(other, 'snapshots'));

  // 都没给：缺省根 = $DSH_HOME/dsh-config-manager
  const defaults = resolveWebPaths({}, env);
  assert.equal(defaults.root, path.join(homeDsh, 'dsh-config-manager'));
});
/* ---------------------------------------------------------------- ⑤ sessions repair 写入门（与救急台同源） */

/** 控制面根 = $DSH_HOME/dsh-config-manager（resolveControlRoots 的缺省候选）。 */
function controlRoot(home: string): string {
  return path.join(home, 'dsh-config-manager');
}

test('G-09 sessions repair --fix：SAFE MODE 激活 → 拒绝（不得只查「DSH 是否在跑」）', async () => {
  await withTmp(async (tmp) => {
    const home = path.join(tmp, 'home');
    const marker = path.join(controlRoot(home), 'transactions', 'safe-mode');
    await fs.mkdir(path.dirname(marker), { recursive: true });
    await fs.writeFile(marker, 'blocked: unfinished transaction\n', 'utf8');
    // 会话目录里放一份文件：被拒绝时它必须逐字节不变（写入门在 runSessionsRepair 之前）。
    const sessionDir = path.join(home, 'sessions');
    await fs.mkdir(sessionDir, { recursive: true });
    const log = path.join(sessionDir, 's1.jsonl');
    await fs.writeFile(log, 'ORIGINAL\n', 'utf8');

    const { io, out } = captureIo();
    const code = await runCli(['sessions', 'repair', '--fix'], io, { DSH_HOME: home });
    assert.equal(code, 1, 'SAFE MODE 下 --fix 必须被拒绝');
    const text = out.join('\n');
    assert.match(text, /拒绝执行/);
    assert.match(text, /SAFE MODE 已激活/);
    assert.match(text, /SAFE MODE is active/, '必须给出等价的英文提示');
    assert.equal(await fs.readFile(log, 'utf8'), 'ORIGINAL\n', '被拒绝时一个字节都不许改');
  });
});

test('G-10 sessions repair --fix：残留环境锁 → 拒绝并指出 recover-stale-lock 出口', async () => {
  await withTmp(async (tmp) => {
    const home = path.join(tmp, 'home');
    // 损坏的 ownership 文件 = 崩溃窗口残留（inspectLockState → UNKNOWN_STATE），门只看「锁存在」。
    const locksDir = path.join(controlRoot(home), 'locks');
    await fs.mkdir(locksDir, { recursive: true });
    await fs.writeFile(path.join(locksDir, 'environment.lock'), 'not-json', 'utf8');

    const { io, out } = captureIo();
    const code = await runCli(['sessions', 'repair', '--fix'], io, { DSH_HOME: home });
    assert.equal(code, 1, '存在环境锁时 --fix 必须被拒绝');
    const text = out.join('\n');
    assert.match(text, /拒绝执行/);
    assert.match(text, /环境锁/);
    assert.match(text, /recover-stale-lock/, '必须给出回收出口');
  });
});

test('G-11 sessions repair（无 --fix）：预览不受写入门影响，SAFE MODE 下仍只报告', async () => {
  await withTmp(async (tmp) => {
    const home = path.join(tmp, 'home');
    const marker = path.join(controlRoot(home), 'transactions', 'safe-mode');
    await fs.mkdir(path.dirname(marker), { recursive: true });
    await fs.writeFile(marker, 'blocked\n', 'utf8');
    await fs.mkdir(path.join(home, 'sessions'), { recursive: true });

    const { io, out } = captureIo();
    const code = await runCli(['sessions', 'repair', '--json'], io, { DSH_HOME: home });
    assert.equal(code, 0, 'dry-run 零写入，不受写入门影响');
    assert.doesNotMatch(out.join('\n'), /拒绝执行/);
  });
});

/* ---------------------------------------------------------------- ⑥ audit：flag 白名单 + 只读分派 */

test('G-12 audit 放行自己的参数（--json/--deep/--absolute/--out/--profile/--home/--compare）', () => {
  const full = parseCli([
    'audit',
    '--json',
    '--deep',
    '--absolute',
    '--out',
    'r.json',
    '--profile',
    'api',
    '--home',
    '/tmp/h',
  ]);
  assert.ok(full.ok, '全套参数应放行: ' + (full.ok ? '' : full.error));
  if (full.ok) {
    assert.equal(full.options.command, 'audit');
    assert.equal(full.options.json, true);
    assert.equal(full.options.deep, true);
    assert.equal(full.options.absolute, true);
    assert.equal(full.options.out, 'r.json');
    assert.equal(full.options.profile, 'api');
    assert.equal(full.options.home, '/tmp/h');
  }

  const cmp = parseCli(['audit', '--compare', 'a.json', 'b.json', '--json']);
  assert.ok(cmp.ok, '--compare 两个路径应放行: ' + (cmp.ok ? '' : cmp.error));
  if (cmp.ok) {
    assert.deepEqual(cmp.options.compare, ['a.json', 'b.json']);
    assert.equal(cmp.options.json, true);
  }
});

test('G-13 audit 的参数不得被别的命令借用（白名单是命令级的，不是全局开关）', () => {
  for (const args of [
    ['backup', '--deep'],
    ['verify', '--absolute'],
    ['restore', '--compare', 'a.json', 'b.json'],
    ['snapshots', '--home', '/tmp/h'],
    ['web', '--compare', 'a.json', 'b.json'],
    ['sessions', 'list', '--deep'],
  ]) {
    assert.equal(parseCli(args).ok, false, '应拒绝: ' + args.join(' '));
  }
});

test('G-14 audit 也不接受别人的参数；--compare 是两个只读路径，不许配写出口', () => {
  for (const args of [
    ['audit', '--sections', 'settings'],
    ['audit', '--dry-run'],
    ['audit', '--id', 'abc'],
    ['audit', '--settings', '/s/settings.yaml'],
    ['audit', '--compare', 'a.json'],
    ['audit', '--compare', 'a.json', 'b.json', '--out', 'x.json'],
    ['audit', '--compare', 'a.json', 'b.json', '--deep'],
    ['audit', '--compare', 'a.json', 'b.json', '--absolute'],
    ['audit', 'stray'],
  ]) {
    assert.equal(parseCli(args).ok, false, '应拒绝: ' + args.join(' '));
  }
});

test('G-15 audit --help 走 help 路由；runCli 的 audit 分派零写入且 --json 过严格校验', async () => {
  const help = parseCli(['audit', '--help']);
  assert.ok(help.ok);
  if (help.ok) {
    assert.equal(help.options.command, 'help');
    assert.equal(help.options.helpTopic, 'audit');
  }

  await withTmp(async (tmp) => {
    const home = path.join(tmp, 'home');
    await fs.mkdir(path.join(home, 'prompts'), { recursive: true });
    await fs.writeFile(path.join(home, 'prompts', 'p.md'), 'hello', 'utf8');

    const { io, out } = captureIo();
    const code = await runCli(['audit', '--json'], io, { DSH_HOME: home });
    assert.equal(code, 0, '只读体检应成功: ' + out.join('\n'));
    const parsed = parseAuditReport(out.join('\n'));
    assert.ok(parsed.ok, '--json 必须是一份能被 parseAuditReport 通过的完整报告');
    if (parsed.ok) {
      assert.equal(parsed.report.home, '<dsh-home>', '缺省必须折成占位，不回显绝对路径');
      assert.equal(parsed.report.totals.entries > 0, true);
    }
    // 零写入：目录里只有我们自己放进去的那一份
    assert.deepEqual(await fs.readdir(home), ['prompts']);
  });
});
