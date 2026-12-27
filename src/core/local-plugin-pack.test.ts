/**
 * local-plugin-pack 单测：spec 分类 / 路径解析 / 命名安全 / 打包编排（假 exec，离线）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import {
  classifyPluginSpec,
  isLocalPluginSpec,
  safePackageFileFragment,
  tarballNameFor,
  resolveLocalPluginPath,
  rewriteLocalSpec,
  isPackedLocalSpec,
  isTarballLocalSpec,
  safeTarballFileNameFor,
  parsePackOutput,
  packLocalPlugins,
  normalizeDeterministicTgz,
  isBareLocalPath,
  LOCAL_PLUGIN_DIR,
  MAX_LOCAL_TARBALL_BYTES,
} from './local-plugin-pack.ts';
import type { PackExec, PackExecResult } from './local-plugin-pack.ts';

/* ---------------- classifyPluginSpec ---------------- */

test('T1 classify: link/file 本地源', () => {
  assert.equal(classifyPluginSpec('link:D:/Projects/x'), 'link');
  assert.equal(classifyPluginSpec('file:./x.tgz'), 'file');
  assert.equal(classifyPluginSpec('file:/abs/x.tgz'), 'file');
});

test('T1 classify: 大小写不敏感 + 首尾空白容忍', () => {
  assert.equal(classifyPluginSpec('Link:D:/x'), 'link');
  assert.equal(classifyPluginSpec('LINK:D:/x'), 'link');
  assert.equal(classifyPluginSpec('  link:D:/x  '), 'link');
  assert.equal(classifyPluginSpec('FILE:./x.tgz'), 'file');
  assert.equal(isLocalPluginSpec('  LiNk:/x  '), true);
});

test('T1 classify: git 类来源', () => {
  for (const s of [
    'github:user/repo',
    'gitlab:u/r',
    'bitbucket:u/r',
    'git+https://x/y.git',
    'https://example.com/a.tgz',
    'http://example.com/a.tgz',
    'GitHub:User/Repo',
  ]) {
    assert.equal(classifyPluginSpec(s), 'git', s);
  }
});

test('T1 classify: registry 类（版本区间 / workspace / 空）', () => {
  for (const s of ['^1.2.3', '~1.2', '1.2.3', 'latest', '*', 'workspace:*', 'workspace:^', '']) {
    assert.equal(classifyPluginSpec(s), 'registry', s);
  }
  assert.equal(classifyPluginSpec(undefined), 'registry');
});

test('T1 classify: 非本地源一律 isLocalPluginSpec=false', () => {
  for (const s of ['^1.0.0', 'github:u/r', 'workspace:*', '', undefined]) {
    assert.equal(isLocalPluginSpec(s), false, String(s));
  }
});

/* ---------------- 命名安全 ---------------- */

test('T1 tarballNameFor: 含 scope 的包名不含任何路径分隔符', () => {
  const rel = tarballNameFor('@scope/name', '1.2.3');
  assert.ok(!rel.includes('\\'), `不得含反斜杠: ${rel}`);
  // 只允许 local-plugins/ 这一层分隔，文件名部分不得再有斜杠
  const parts = rel.split('/');
  assert.equal(parts.length, 2, `路径层级应恰为 2: ${rel}`);
  assert.equal(parts[0], LOCAL_PLUGIN_DIR);
  assert.ok(!parts[1]!.includes('/'), `文件名不得含斜杠: ${parts[1]}`);
});

test('T1 tarballNameFor: 普通包名与版本拼装', () => {
  assert.equal(tarballNameFor('my-plugin', '0.1.0'), `${LOCAL_PLUGIN_DIR}/my-plugin-0.1.0.tgz`);
});

test('T1 tarballNameFor: 版本含非法字符被折叠', () => {
  const rel = tarballNameFor('pkg', '1.0.0+build/2');
  assert.ok(!rel.includes('/'.repeat(1) + 'b'), rel);
  assert.ok(rel.endsWith('.tgz'), rel);
  assert.equal(rel.split('/').length, 2);
});

test('T1 safePackageFileFragment: 各类危险字符被中和', () => {
  assert.equal(safePackageFileFragment('@scope/name'), '@scope__name');
  assert.equal(safePackageFileFragment('a\\b'), 'a__b');
  assert.ok(!safePackageFileFragment('x y:z').includes(':'));
  assert.ok(!safePackageFileFragment('x y:z').includes(' '));
});

/* ---------------- resolveLocalPluginPath ---------------- */

test('T1 resolveLocalPluginPath: 绝对路径三种前缀形态', () => {
  const opts = { homeDir: '/home/u', profileDir: '/home/u/.dsh/profiles/web' };
  assert.equal(resolveLocalPluginPath('link:/abs/plugin', opts), path.normalize('/abs/plugin'));
  assert.equal(resolveLocalPluginPath('file:/abs/x.tgz', opts), path.normalize('/abs/x.tgz'));
  // 裸绝对路径（无前缀）
  assert.equal(resolveLocalPluginPath('/abs/bare', opts), path.normalize('/abs/bare'));
});

test('T1 resolveLocalPluginPath: 相对路径以 profileDir 为基准', () => {
  const opts = { homeDir: '/home/u', profileDir: '/home/u/.dsh/profiles/web' };
  assert.equal(
    resolveLocalPluginPath('link:./sub/plugin', opts),
    path.resolve('/home/u/.dsh/profiles/web', './sub/plugin'),
  );
  assert.equal(
    resolveLocalPluginPath('link:../up', opts),
    path.resolve('/home/u/.dsh/profiles/web', '../up'),
  );
});

test('T1 resolveLocalPluginPath: ~ 按 homeDir 展开', () => {
  const opts = { homeDir: '/home/u', profileDir: '/x' };
  assert.equal(resolveLocalPluginPath('link:~', opts), '/home/u');
  assert.equal(resolveLocalPluginPath('link:~/plugins/a', opts), path.resolve('/home/u', 'plugins/a'));
});

test('T1 resolveLocalPluginPath: 首尾空白被容忍', () => {
  const opts = { homeDir: '/home/u', profileDir: '/p' };
  assert.equal(resolveLocalPluginPath('  link:./a  ', opts), path.resolve('/p', './a'));
});

/* ---------------- rewriteLocalSpec / isPackedLocalSpec ---------------- */

test('T1 rewriteLocalSpec: 产出 file: 前缀且幂等', () => {
  const once = rewriteLocalSpec('link:D:/x', { tarballRel: `${LOCAL_PLUGIN_DIR}/a-1.0.0.tgz` });
  assert.equal(once, `file:${LOCAL_PLUGIN_DIR}/a-1.0.0.tgz`);
  const twice = rewriteLocalSpec(once, { tarballRel: `${LOCAL_PLUGIN_DIR}/a-1.0.0.tgz` });
  assert.equal(twice, once, '幂等：再次重写不改变结果');
});

test('T1 rewriteLocalSpec: 反斜杠归一为正斜杠', () => {
  const out = rewriteLocalSpec('link:x', { tarballRel: 'local-plugins\\a.tgz' });
  assert.ok(!out.includes('\\'), out);
  assert.equal(out, 'file:local-plugins/a.tgz');
});

test('T1 isPackedLocalSpec: 只认 local-plugins 下的 file: 形式', () => {
  assert.equal(isPackedLocalSpec('file:local-plugins/a.tgz'), true);
  assert.equal(isPackedLocalSpec('File:local-plugins/a.tgz'), true);
  assert.equal(isPackedLocalSpec('file:local-plugins\\a.tgz'), true);
  assert.equal(isPackedLocalSpec('file:/abs/elsewhere.tgz'), false);
  assert.equal(isPackedLocalSpec('link:local-plugins/a.tgz'), false);
  assert.equal(isPackedLocalSpec('^1.0.0'), false);
  assert.equal(isPackedLocalSpec(undefined), false);
});

/* ---------------- parsePackOutput ---------------- */

test('T1 parsePackOutput: --json 数组形态', () => {
  const out = JSON.stringify([{ filename: 'pkg-1.0.0.tgz', size: 10, entryCount: 3 }]);
  assert.equal(parsePackOutput(out, 'pkg', '1.0.0'), 'pkg-1.0.0.tgz');
});

test('T1 parsePackOutput: 单对象形态', () => {
  assert.equal(parsePackOutput(JSON.stringify({ filename: 'x.tgz' }), 'x', '1'), 'x.tgz');
});

test('T1 parsePackOutput: JSON 前有 npm 进度日志仍可解析', () => {
  const mixed = `npm notice something\n${JSON.stringify([{ filename: 'y-2.0.0.tgz' }])}`;
  assert.equal(parsePackOutput(mixed, 'y', '2.0.0'), 'y-2.0.0.tgz');
});

test('T1 parsePackOutput: 纯文本兜底取末行', () => {
  assert.equal(parsePackOutput('npm notice\nfoo-1.0.0.tgz\n', 'foo', '1.0.0'), 'foo-1.0.0.tgz');
});

test('T1 parsePackOutput: 空输出返回 null（不可判定，交由调用方告警）', () => {
  // 设计：stdout 为空说明 npm 什么都没产出 → 不猜文件名，返回 null
  // （猜一个不存在的文件名只会在 readFile 阶段变成更难懂的 ENOENT）
  assert.equal(parsePackOutput('', 'my-pkg', '3.1.0'), null);
});

test('T1 parsePackOutput: 非空但无可用信息时按约定推导', () => {
  // 非 JSON、末行不以 .tgz 结尾 → 退化为按包名+版本约定推导（含 scope 折叠）
  assert.equal(parsePackOutput('garbage', '@s/n', '1.0.0'), 's-n-1.0.0.tgz');
});

/* ---------------- packLocalPlugins（假 exec，离线） ---------------- */

/** 记录调用并返回预设结果的假 exec */
function makeExec(handler: (file: string, args: string[], cwd: string) => PackExecResult): {
  exec: PackExec;
  calls: { file: string; args: string[]; cwd: string }[];
} {
  const calls: { file: string; args: string[]; cwd: string }[] = [];
  const exec: PackExec = async (file, args, opts) => {
    calls.push({ file, args, cwd: opts.cwd });
    return handler(file, args, opts.cwd);
  };
  return { exec, calls };
}

const okResult = (filename: string): PackExecResult => ({ stdout: JSON.stringify([{ filename }]), stderr: '', code: 0 });

test('T1 packLocalPlugins: 成功产出 entries 与 rewritten 映射', async () => {
  const { exec, calls } = makeExec(() => okResult('my-plugin-1.0.0.tgz'));
  const res = await packLocalPlugins({
    plugins: [{ name: 'my-plugin', version: '1.0.0', spec: 'link:D:/dev/my-plugin' }],
    homeDir: '/home/u',
    profileDir: '/home/u/.dsh/profiles/web',
    packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array([1, 2, 3]),
    mkdir: async () => undefined,
  });

  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.packed.length, 1);
  assert.equal(res.packed[0]!.relativePath, `${LOCAL_PLUGIN_DIR}/my-plugin-1.0.0.tgz`);
  assert.equal(res.packed[0]!.rewrittenSpec, `file:${LOCAL_PLUGIN_DIR}/my-plugin-1.0.0.tgz`);
  assert.equal(res.rewritten['my-plugin'], `file:${LOCAL_PLUGIN_DIR}/my-plugin-1.0.0.tgz`);
  // 断言调用形状：cwd = 插件目录，args = ['pack','.','--pack-destination',packDir]
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.file, 'npm');
  assert.deepEqual(calls[0]!.args, ['pack', '.', '--pack-destination', '/tmp/pack']);
});

test('T1 packLocalPlugins: 非本地源被跳过且不产生告警', async () => {
  const { exec, calls } = makeExec(() => okResult('x.tgz'));
  const res = await packLocalPlugins({
    plugins: [
      { name: 'reg', version: '1.0.0', spec: '^1.0.0' },
      { name: 'gitp', version: '1.0.0', spec: 'github:u/r' },
      { name: 'ws', version: '1.0.0', spec: 'workspace:*' },
    ],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array(),
    mkdir: async () => undefined,
  });
  assert.equal(res.packed.length, 0);
  assert.equal(res.warnings.length, 0);
  assert.equal(calls.length, 0, '非本地源不得调用 npm pack');
});

test('T1 packLocalPlugins: 单个失败进 warnings 但不抛错，其余继续', async () => {
  // 假 exec 按 cwd 区分：bad 失败、good 成功（各返回自己的文件名，避免撞名掩盖行为）
  const { exec } = makeExec((_f, _a, cwd) => {
    if (cwd.endsWith('bad')) return { stdout: '', stderr: 'npm ERR! not found', code: 1 };
    return okResult(`${path.basename(cwd)}-1.0.0.tgz`);
  });
  const res = await packLocalPlugins({
    plugins: [
      { name: 'bad', version: '1.0.0', spec: 'link:/dev/bad' },
      { name: 'good', version: '1.0.0', spec: 'link:/dev/good' },
    ],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array([9]),
    mkdir: async () => undefined,
  });
  assert.equal(res.packed.length, 1);
  assert.equal(res.packed[0]!.packageName, 'good');
  assert.equal(res.warnings.length, 1, res.warnings.join('; '));
  assert.ok(res.warnings[0]!.includes('bad'), String(res.warnings[0]));
});

test('T1 packLocalPlugins: 读文件抛错（tgz 不存在）→ 该项告警，不中断', async () => {
  // 假 exec 按 cwd 返回**各自**的文件名（否则两个插件会撞同一文件名，测不出真实行为）
  const { exec } = makeExec((_f, _a, cwd) => okResult(`${path.basename(cwd)}-1.0.0.tgz`));
  const res = await packLocalPlugins({
    plugins: [
      { name: 'p', version: '1.0.0', spec: 'link:/dev/p' },
      { name: 'q', version: '1.0.0', spec: 'link:/dev/q' },
    ],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async (abs) => {
      if (abs.includes('p-1.0.0')) throw new Error('ENOENT'); // 只有 p 的 tgz 读不到
      return new Uint8Array([7]);
    },
    mkdir: async () => undefined,
  });
  assert.equal(res.packed.length, 1);
  assert.equal(res.packed[0]!.packageName, 'q');
  assert.equal(res.warnings.length, 1, res.warnings.join('; '));
  assert.ok(res.warnings[0]!.includes('p'), String(res.warnings[0]));
});

test('T1 packLocalPlugins: 超过体积上限 → 跳过并告警', async () => {
  const { exec } = makeExec(() => okResult('big-1.0.0.tgz'));
  const res = await packLocalPlugins({
    plugins: [{ name: 'big', version: '1.0.0', spec: 'link:/dev/big' }],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array(MAX_LOCAL_TARBALL_BYTES + 1),
    mkdir: async () => undefined,
  });
  assert.equal(res.packed.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.ok(res.warnings[0]!.includes('上限'), String(res.warnings[0]));
});

test('T1 packLocalPlugins: mkdir 失败 → 全部跳过并告警，不抛错', async () => {
  const { exec } = makeExec(() => okResult('x-1.0.0.tgz'));
  const res = await packLocalPlugins({
    plugins: [{ name: 'x', version: '1.0.0', spec: 'link:/dev/x' }],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array(),
    mkdir: async () => { throw new Error('EACCES'); },
  });
  assert.equal(res.packed.length, 0);
  assert.equal(res.warnings.length, 1);
});

test('T1 packLocalPlugins: 无本地源插件时零开销（不 mkdir、不 exec）', async () => {
  let mkdirCalled = false;
  const { exec, calls } = makeExec(() => okResult('x.tgz'));
  const res = await packLocalPlugins({
    plugins: [{ name: 'a', version: '1', spec: '^1.0.0' }],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array(),
    mkdir: async () => { mkdirCalled = true; },
  });
  assert.equal(mkdirCalled, false, '无本地源时不得创建目录');
  assert.equal(calls.length, 0);
  assert.equal(res.warnings.length, 0);
});

test('T1 packLocalPlugins: 两种多个本地插件全部打包', async () => {
  const { exec } = makeExec((_f, _a, cwd) => okResult(path.basename(cwd) + '-1.0.0.tgz'));
  const res = await packLocalPlugins({
    plugins: [
      { name: 'one', version: '1.0.0', spec: 'link:/dev/one' },
      { name: 'two', version: '1.0.0', spec: 'file:/dev/two' },
    ],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array([1]),
    mkdir: async () => undefined,
  });
  assert.equal(res.packed.length, 2);
  assert.equal(Object.keys(res.rewritten).length, 2);
  assert.ok(res.rewritten['one']!.startsWith('file:'), String(res.rewritten['one']));
  assert.ok(res.rewritten['two']!.startsWith('file:'), String(res.rewritten['two']));
});

/* ------------- issue #57：file: 指向已打包 tarball（直读收编，不再 spawn ENOTDIR） ------------- */

test('issue #57 isTarballLocalSpec: 只有本地源 + .tgz/.tar.gz 才算', () => {
  assert.equal(isTarballLocalSpec('file:/home/u/.plugin-tarballs/x-0.0.1.tgz'), true);
  assert.equal(isTarballLocalSpec('file:./x.tar.gz'), true);
  assert.equal(isTarballLocalSpec('FILE:./X.TGZ'), true);
  assert.equal(isTarballLocalSpec('link:/dev/plugin'), false, 'link: 是目录形态');
  assert.equal(isTarballLocalSpec('file:./x'), false, '目录形态');
  assert.equal(isTarballLocalSpec('^1.0.0'), false);
  assert.equal(isTarballLocalSpec(undefined), false);
});

test('issue #57 safeTarballFileNameFor: 保留源文件名但只留文件名部分', () => {
  assert.equal(safeTarballFileNameFor('@s/n', '/home/u/x/foo-0.0.1.tgz'), 'foo-0.0.1.tgz');
  assert.equal(safeTarballFileNameFor('@s/n', 'D:\\tarballs\\foo.tgz'), 'foo.tgz');
  // 路径穿越 / 非法字符一律被折叠，结果绝不含分隔符
  const evil = safeTarballFileNameFor('@s/n', '/tmp/../../etc/passwd$x.tgz');
  assert.ok(!evil.includes('/') && !evil.includes('\\'), evil);
  assert.ok(!evil.includes('$'), evil);
  // 源文件名不可用 → 回退到按包名推导（仍不含目录；与 tarballNameFor 的 fragment 规则一致）
  assert.equal(safeTarballFileNameFor('@s/n', '/tmp/'), tarballNameFor('@s/n', '').slice(`${LOCAL_PLUGIN_DIR}/`.length));
});

test('issue #57 packLocalPlugins: file: 指向 .tgz → 直读收编，跳过 npm pack，形态与目录一致', async () => {
  const { exec, calls } = makeExec(() => okResult('should-not-be-used.tgz'));
  const bytes = new Uint8Array([7, 7, 7]);
  const read: string[] = [];
  const res = await packLocalPlugins({
    plugins: [{ name: '@dsh-external/dsh-academic-research', version: '0.0.1', spec: 'file:/home/u/.plugin-tarballs/dsh-external-dsh-academic-research-0.0.1.tgz' }],
    homeDir: '/home/u',
    profileDir: '/home/u/.dsh/profiles/web',
    packDir: '/tmp/pack',
    exec,
    statKind: async (abs) => (abs.endsWith('.tgz') ? 'file' : 'dir'),
    readFile: async (abs) => { read.push(abs); return bytes; },
    mkdir: async () => undefined,
  });
  assert.equal(calls.length, 0, 'file 形态不得调用 npm pack（真机即 spawn ENOTDIR）');
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.packed.length, 1);
  assert.equal(res.packed[0]!.relativePath, `${LOCAL_PLUGIN_DIR}/dsh-external-dsh-academic-research-0.0.1.tgz`);
  assert.equal(res.packed[0]!.rewrittenSpec, `file:${LOCAL_PLUGIN_DIR}/dsh-external-dsh-academic-research-0.0.1.tgz`);
  assert.equal(res.rewritten['@dsh-external/dsh-academic-research'], res.packed[0]!.rewrittenSpec);
  assert.deepEqual([...res.packed[0]!.data], [...bytes]);
  // 读的是 spec 指向的原文件（不是 packDir 里的产物）；路径经 path.normalize（跨平台形态）
  assert.equal(read.length, 1);
  assert.ok(read[0]!.endsWith('dsh-external-dsh-academic-research-0.0.1.tgz'), String(read[0]));
  assert.ok(!read[0]!.includes('/tmp/pack'), '不得读 packDir 里的产物');
});

test('issue #57 packLocalPlugins: 判不出形态（statKind 缺省/unknown）→ 落回 npm pack 目录流程', async () => {
  const { exec, calls } = makeExec(() => okResult('dir-plugin-1.0.0.tgz'));
  const res = await packLocalPlugins({
    plugins: [{ name: 'dir-plugin', version: '1.0.0', spec: 'file:./dir-plugin' }],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    readFile: async () => new Uint8Array([1]),
    mkdir: async () => undefined,
  });
  assert.equal(calls.length, 1, '未注入 statKind → 必须维持既有 npm pack 行为');
  assert.equal(res.packed.length, 1);
});

test('issue #57 packLocalPlugins: tarball 超上限 → 跳过并告警（不读进备份）', async () => {
  const { exec, calls } = makeExec(() => okResult('x.tgz'));
  const res = await packLocalPlugins({
    plugins: [{ name: 'big-tgz', version: '1.0.0', spec: 'file:/t/big.tgz' }],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    statKind: async () => 'file',
    readFile: async () => new Uint8Array(MAX_LOCAL_TARBALL_BYTES + 1),
    mkdir: async () => undefined,
  });
  assert.equal(calls.length, 0);
  assert.equal(res.packed.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.ok(res.warnings[0]!.includes('上限'), String(res.warnings[0]));
});

test('issue #57 packLocalPlugins: 目录与 .tgz 混合 → 两条路径各走各的', async () => {
  const { exec, calls } = makeExec(() => okResult('from-dir-1.0.0.tgz'));
  const res = await packLocalPlugins({
    plugins: [
      { name: 'from-dir', version: '1.0.0', spec: 'link:/dev/from-dir' },
      { name: 'from-tgz', version: '2.0.0', spec: 'file:/dev/from-tgz-2.0.0.tgz' },
    ],
    homeDir: '/h', profileDir: '/p', packDir: '/tmp/pack',
    exec,
    statKind: async (abs) => (abs.endsWith('.tgz') ? 'file' : 'dir'),
    readFile: async (abs) => new Uint8Array(abs.endsWith('.tgz') ? [2] : [1]),
    mkdir: async () => undefined,
  });
  assert.equal(calls.length, 1, '只有目录形态走进 npm pack');
  assert.equal(res.packed.length, 2);
  assert.equal(res.rewritten['from-tgz'], `file:${LOCAL_PLUGIN_DIR}/from-tgz-2.0.0.tgz`);
  assert.equal(res.rewritten['from-dir'], `file:${LOCAL_PLUGIN_DIR}/from-dir-1.0.0.tgz`);
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
});

/* ---------------- isBareLocalPath ---------------- */

test('T1 isBareLocalPath: 识别裸本地路径', () => {
  assert.equal(isBareLocalPath('./x'), true);
  assert.equal(isBareLocalPath('../x'), true);
  assert.equal(isBareLocalPath('/abs/x'), true);
  assert.equal(isBareLocalPath('C:\\dev\\x'), true);
  assert.equal(isBareLocalPath('link:x'), false);
  assert.equal(isBareLocalPath('^1.0.0'), false);
  assert.equal(isBareLocalPath(''), false);
  assert.equal(isBareLocalPath(undefined), false);
});

/* ---------------- issue #222：npm 11 把 UUID 形文件名脱敏为 *** ---------------- */

const UUID_PKG = 'dsh-local-view-85ebbd99-985b-4552-b363-9107647119ad';
const UUID_REDACTED = 'dsh-local-view-***-1.0.0.tgz';
const UUID_REAL = `${UUID_PKG}-1.0.0.tgz`;

test('issue #222 parsePackOutput: JSON 数组/单对象/混排日志里 filename 含 *** → 回退真实 UUID 文件名', () => {
  const arr = JSON.stringify([{ name: 'dsh-local-view-***', filename: UUID_REDACTED }]);
  assert.equal(parsePackOutput(arr, UUID_PKG, '1.0.0'), UUID_REAL);
  const obj = JSON.stringify({ name: 'dsh-local-view-***', filename: UUID_REDACTED });
  assert.equal(parsePackOutput(obj, UUID_PKG, '1.0.0'), UUID_REAL);
  const mixed = `npm notice packing...\nnpm notice more\n${arr}`;
  assert.equal(parsePackOutput(mixed, UUID_PKG, '1.0.0'), UUID_REAL);
  // 正常未脱敏的 JSON 仍原样采用
  assert.equal(
    parsePackOutput(JSON.stringify([{ filename: UUID_REAL }]), UUID_PKG, '1.0.0'),
    UUID_REAL,
  );
});

test('issue #222 parsePackOutput: 纯文本末行含 *** → 回退真实 UUID 文件名；正常文本不变', () => {
  assert.equal(parsePackOutput(`npm notice\n${UUID_REDACTED}\n`, UUID_PKG, '1.0.0'), UUID_REAL);
  assert.equal(parsePackOutput(`npm notice\n${UUID_REAL}\n`, UUID_PKG, '1.0.0'), UUID_REAL);
});

test('issue #222 parsePackOutput: scoped UUID 包名与预发布版本回退也使用确定性 npm 命名', () => {
  const scoped = '@acme/dsh-local-view-11111111-2222-4333-8444-555555555555';
  assert.equal(
    parsePackOutput(
      JSON.stringify([{ filename: 'acme-dsh-local-view-***-2.3.4.tgz' }]),
      scoped,
      '2.3.4',
    ),
    'acme-dsh-local-view-11111111-2222-4333-8444-555555555555-2.3.4.tgz',
  );
  assert.equal(
    parsePackOutput(
      JSON.stringify([{ filename: 'dsh-local-view-***-1.0.0-beta.1.tgz' }]),
      UUID_PKG,
      '1.0.0-beta.1',
    ),
    `${UUID_PKG}-1.0.0-beta.1.tgz`,
  );
});

test('issue #222 packLocalPlugins: 脱敏 JSON 输出推导真实文件名并成功读回 tarball（无 warning）', async () => {
  const packDir = '/tmp/pack';
  const bytes = new Uint8Array([4, 5, 6]);
  const { exec } = makeExec(() => ({
    stdout: JSON.stringify([{ name: 'dsh-local-view-***', filename: UUID_REDACTED }]),
    stderr: '',
    code: 0,
  }));
  const reads: string[] = [];
  const res = await packLocalPlugins({
    plugins: [{ name: UUID_PKG, version: '1.0.0', spec: `link:/dev/${UUID_PKG}` }],
    homeDir: '/h',
    profileDir: '/p',
    packDir,
    exec,
    readFile: async (abs) => {
      reads.push(abs);
      if (abs.includes('***')) throw new Error('ENOENT (redacted filename)');
      if (abs !== path.join(packDir, UUID_REAL)) throw new Error('unexpected path: ' + abs);
      return bytes;
    },
    mkdir: async () => undefined,
  });
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.oversize.length, 0);
  assert.equal(res.packed.length, 1);
  assert.deepEqual([...res.packed[0]!.data], [...bytes]);
  assert.equal(res.packed[0]!.packageName, UUID_PKG);
  assert.equal(res.packed[0]!.relativePath, `${LOCAL_PLUGIN_DIR}/${UUID_REAL}`);
  assert.equal(res.rewritten[UUID_PKG], `file:${LOCAL_PLUGIN_DIR}/${UUID_REAL}`);
  assert.deepEqual(reads, [path.join(packDir, UUID_REAL)], '读取真实 UUID 文件名，绝不读 *** 路径');
});

test('issue #222 packLocalPlugins: 脱敏纯文本输出同样回退真实文件名并成功读回', async () => {
  const packDir = '/tmp/pack';
  const bytes = new Uint8Array([7, 8]);
  const { exec } = makeExec(() => ({
    stdout: `npm notice\n${UUID_REDACTED}\n`,
    stderr: '',
    code: 0,
  }));
  const res = await packLocalPlugins({
    plugins: [{ name: UUID_PKG, version: '1.0.0', spec: `link:/dev/${UUID_PKG}` }],
    homeDir: '/h',
    profileDir: '/p',
    packDir,
    exec,
    readFile: async (abs) => {
      if (abs !== path.join(packDir, UUID_REAL)) throw new Error('ENOENT');
      return bytes;
    },
    mkdir: async () => undefined,
  });
  assert.equal(res.warnings.length, 0, res.warnings.join('; '));
  assert.equal(res.packed.length, 1);
  assert.deepEqual([...res.packed[0]!.data], [...bytes]);
  assert.equal(res.rewritten[UUID_PKG], `file:${LOCAL_PLUGIN_DIR}/${UUID_REAL}`);
});

test('issue #222 packLocalPlugins: 脱敏输出推导的真实文件仍不存在 → 保留 warning，不静默跳过', async () => {
  const packDir = '/tmp/pack';
  const { exec } = makeExec(() => ({
    stdout: JSON.stringify([{ filename: UUID_REDACTED }]),
    stderr: '',
    code: 0,
  }));
  const reads: string[] = [];
  const res = await packLocalPlugins({
    plugins: [{ name: UUID_PKG, version: '1.0.0', spec: `link:/dev/${UUID_PKG}` }],
    homeDir: '/h',
    profileDir: '/p',
    packDir,
    exec,
    readFile: async (abs) => {
      reads.push(abs);
      throw new Error('ENOENT');
    },
    mkdir: async () => undefined,
  });
  assert.equal(res.packed.length, 0);
  assert.equal(res.warnings.length, 1);
  assert.ok(res.warnings[0]!.includes(UUID_PKG), '告警须点名插件，实际: ' + String(res.warnings[0]));
  assert.deepEqual(reads, [path.join(packDir, UUID_REAL)], '只尝试推导出的真实文件名，不扫描/回退 *** 路径');
});

import { gunzipSync, gzipSync } from 'node:zlib';

function makeSyntheticTarEntry(opts: {
  name: string;
  body: string;
  mtimeOctal: string;
  uidOctal: string;
  uname: string;
}): Buffer {
  const header = Buffer.alloc(512, 0);
  header.write(opts.name, 0, 'utf8');
  header.write('0000644\0', 100, 'ascii');
  header.write(opts.uidOctal, 108, 'ascii');
  header.write(opts.uidOctal, 116, 'ascii');
  const bodyBuf = Buffer.from(opts.body, 'utf8');
  header.write(`${bodyBuf.length.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  header.write(opts.mtimeOctal, 136, 'ascii');
  header.fill(0x20, 148, 156);
  header.write('0', 156, 'ascii');
  header.write('ustar\0', 257, 'ascii');
  header.write('00', 263, 'ascii');
  header.write(opts.uname, 265, 'utf8');
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i]!;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  const paddedLen = Math.ceil(bodyBuf.length / 512) * 512;
  const dataBlock = Buffer.alloc(paddedLen, 0);
  bodyBuf.copy(dataBlock);
  return Buffer.concat([header, dataBlock]);
}

test('normalizeDeterministicTgz: 消除 mtime / uid / uname / gzip OS / 条目顺序差异，产物仍可解压校验', () => {
  const tarA = Buffer.concat([
    makeSyntheticTarEntry({ name: 'package/b.js', body: 'console.log(2)', mtimeOctal: '14500000001\0', uidOctal: '0001000\0', uname: 'alice' }),
    makeSyntheticTarEntry({ name: 'package/a.js', body: 'console.log(1)', mtimeOctal: '14500000002\0', uidOctal: '0001000\0', uname: 'alice' }),
    Buffer.alloc(1024, 0),
  ]);
  const tarB = Buffer.concat([
    makeSyntheticTarEntry({ name: 'package/a.js', body: 'console.log(1)', mtimeOctal: '14600000099\0', uidOctal: '0000501\0', uname: 'bob' }),
    makeSyntheticTarEntry({ name: 'package/b.js', body: 'console.log(2)', mtimeOctal: '14600000088\0', uidOctal: '0000501\0', uname: 'bob' }),
    Buffer.alloc(1024, 0),
  ]);
  const gzA = gzipSync(tarA);
  gzA[4] = 0x11;
  gzA[9] = 0x00; // Windows/FAT
  const gzB = gzipSync(tarB);
  gzB[4] = 0x22;
  gzB[9] = 0x03; // Unix

  const normA = normalizeDeterministicTgz(gzA);
  const normB = normalizeDeterministicTgz(gzB);
  assert.deepEqual(normA, normB, '相同文件内容在不同打包元数据与条目顺序下必须产出完全一致的字节');
  assert.equal(normA[4], 0);
  assert.equal(normA[9], 3);

  const unpacked = gunzipSync(normA);
  assert.ok(unpacked.toString('utf8').includes('package/a.js'));
  assert.ok(unpacked.toString('utf8').includes('console.log(1)'));

  const mockBytes = new Uint8Array([1, 2, 3, 4]);
  assert.deepEqual(normalizeDeterministicTgz(mockBytes), mockBytes, '非 tgz 字节流原样返回');
});
