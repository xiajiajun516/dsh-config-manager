/**
 * core-F4 回归：Windows 形状路径的前缀映射必须**折叠大小写**比较。
 *
 * 现象（audit-core core-F4）：手工路径映射里 oldPrefix 与真实值只差大小写时，逐字比较静默失配 →
 * 目标机保留源机绝对路径（workspace.path 与会话 cwd 对不上）。根因 = src/utils/paths.ts 的
 * applyPrefixMappings（core 侧调用点 analyzer 不变）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { applyPrefixMappings, isPathInside, isSameOrChild, isPathSafe, isSensitiveHomeRel, normalizePath, normalizePathIdentity, pathRuleViolations } from './paths.ts';
import type { PathMapping } from '../core/types.ts';

/** 测试用映射（appliesTo 与语义无关，任选一个合法分区） */
function mapping(oldPrefix: string, newPrefix: string): PathMapping {
  return { oldPrefix, newPrefix, appliesTo: ['workspaces'] };
}

function pathOf(value: unknown): string {
  return (value as { workspace: { path: string } }).workspace.path;
}

test('core-F4：Windows 路径大小写不一致的前缀映射必须照样生效（不得静默保留源机路径）', () => {
  // ① 子路径命中（反斜杠形态，大小写全不一致）
  const backslash = applyPrefixMappings(
    { workspace: { path: 'C:\\Users\\Alice\\Proj\\sub\\a.ts' } },
    [mapping('c:\\users\\alice\\proj', 'D:\\Data\\Proj')],
  );
  assert.equal(pathOf(backslash), 'D:/Data/Proj/sub/a.ts');

  // ② 整串相等（只差大小写）
  const exact = applyPrefixMappings(
    { workspace: { path: 'C:/Users/Alice/Proj' } },
    [mapping('c:/users/alice/proj', 'E:/moved')],
  );
  assert.equal(pathOf(exact), 'E:/moved');

  // ③ 正斜杠形态（归一化后同一判据）
  const forward = applyPrefixMappings(
    { workspace: { path: 'c:/Users/ALICE/proj/sub' } },
    [mapping('C:/users/alice/PROJ', 'F:/x')],
  );
  assert.equal(pathOf(forward), 'F:/x/sub');

  // ④ UNC 形态同样折叠
  const unc = applyPrefixMappings(
    { workspace: { path: '//Server/Share/Proj/x.ts' } },
    [mapping('//server/share/proj', '//Other/Share')],
  );
  assert.equal(pathOf(unc), '//Other/Share/x.ts');
});

test('core-F4：POSIX 路径**不得**折叠大小写（不同目录不许误匹配），逐字匹配行为不变', () => {
  const mappings: PathMapping[] = [mapping('/home/Alice/proj', '/srv/proj')];
  // 大小写不同 = 不同目录 → 原样保留
  assert.equal(pathOf(applyPrefixMappings({ workspace: { path: '/home/alice/proj/x' } }, mappings)), '/home/alice/proj/x');
  // 一致 → 照常映射（既有行为）
  assert.equal(pathOf(applyPrefixMappings({ workspace: { path: '/home/Alice/proj/x' } }, mappings)), '/srv/proj/x');
  assert.equal(pathOf(applyPrefixMappings({ workspace: { path: '/home/Alice/proj' } }, mappings)), '/srv/proj');
  // 段边界仍然生效（/home/Alice/project 不得被 /home/Alice/proj 命中）
  assert.equal(pathOf(applyPrefixMappings({ workspace: { path: '/home/Alice/project/x' } }, mappings)), '/home/Alice/project/x');
  // 空映射 = 恒等
  assert.equal(pathOf(applyPrefixMappings({ workspace: { path: '/home/Alice/proj/x' } }, [])), '/home/Alice/proj/x');
});

/**
 * #8 越界判定收敛：四份同义守卫（paths / restore 的 isWithinHome / restore 的 isRealInside /
 * verify-recovery 的副本）合并为 isPathInside。三份旧实现用 `rel.startsWith('..')` 判越界，
 * 会把名字真叫 `..foo` 的兄弟目录误判成逃逸（path.relative('/a/b', '/a/b/..foo') === '..foo'）。
 */
test('core-E1：越界判定只有一份实现，且 `..foo` 这种合法兄弟目录不得被误判成逃逸', () => {
  const parent = path.resolve('sandbox', 'home');
  const inside = (...segs: string[]): string => path.resolve(parent, ...segs);
  const outside = path.resolve('sandbox', 'other');

  // ① 名字真叫 ..foo 的兄弟目录在 parent 之内 —— 旧实现（rel.startsWith('..')）在此误杀
  assert.equal(isPathInside(inside('..foo'), parent), true, '..foo 是子目录，不是 ..');
  assert.equal(isPathInside(inside('..foo', 'settings.yaml'), parent), true);

  // ② 等于父目录 / .. 折叠后仍在父目录内
  assert.equal(isPathInside(parent, parent), true);
  assert.equal(isPathInside(inside('a', '..', 'b'), parent), true);

  // ③ 真越界：.. 段本身、以 .. + 分隔符开头、完全在外
  assert.equal(isPathInside(inside('..'), parent), false);
  assert.equal(isPathInside(inside('..', 'other'), parent), false);
  assert.equal(isPathInside(outside, parent), false);

  // ④ 别名与正典同口径（既有调用点不必改语义）
  assert.equal(isSameOrChild(inside('..foo'), parent), true);
  assert.equal(isSameOrChild(inside('..', 'x'), parent), false);

  // ⑤ 大小写：缺省按平台（Windows 折叠、POSIX 不折叠），显式开关可覆盖
  assert.equal(isPathInside(parent.toUpperCase(), parent), process.platform === 'win32');
  assert.equal(isPathInside('/a/B', '/a/b', { foldCase: true }), true);
  // foldCase:false 只在 POSIX 生效：win32 的 path.relative 自己就折大小写（故此处结果仍 true）
  assert.equal(isPathInside('/a/B', '/a/b', { foldCase: false }), process.platform === 'win32');
});

test('审计 P2-1：isSensitiveHomeRel 认得出凭据形状（分区出包的单一判据）', () => {
  // 命中：vault 段 / 常见凭据文件名（大小写与分隔符不敏感）
  for (const rel of ['.mnemon/vault/key', '.mnemon/VAULT/key', '.mnemon/credentials.yaml', '.mnemon/CREDENTIALS.json',
    '.mnemon/credentials', '.dsh-x/secrets.yaml', '.dsh-x/auth.json', '.dsh-x/.env', '.dsh-x/.env.local', '.dsh-x/.credentials.yml',
    // 令牌类（opencode2dsh 真机：~/.opencode2dsh/agent-token.txt 是 sidecar 令牌）
    '.opencode2dsh/agent-token.txt', '.dsh-x/tokens.json', '.dsh-x/my_token.yaml', '.dsh-x/a.token', '.dsh-x/deep/AGENT-TOKEN.TXT',
    // Q17-A / RV-07：dsh-ssh.json（含明文 SSH 主机密码）
    'dsh-ssh.json', 'DSH-SSH.JSON', 'plugin-config/dsh-ssh.json']) {
    assert.equal(isSensitiveHomeRel(rel), true, `必须判敏感：${rel}`);
  }
  // 不命中：普通配置/资产/包含关键词但不是凭据名的文件
  for (const rel of ['.mnemon/runtime/MEMORY.md', '.dsh-x/config.json', '.dsh-x/uploads/wall.mp4',
    '.dsh-x/credentials-backup.txt', '.dsh-x/my-credentials-notes.md', '.dsh-x/vaulted/config.json',
    // 前缀必须落在分隔符上：tokenizer / token-budget 这类不是令牌文件
    '.dsh-x/tokenizer.json', '.dsh-x/token-budget.md', '.dsh-x/tokenizer.yaml']) {
    assert.equal(isSensitiveHomeRel(rel), false, `不得误判：${rel}`);
  }
});

/**
 * extras 计划 S13：`isPathSafe(..., { strict: true })` 的完整规则表。
 *
 * 背景（§3o RT18-6）：全局收紧 `isPathSafe` 会误伤 Linux 合法名（`a:b`、`x. `、`X~1`），
 * 因此严格规则**只对新分区 extras 生效**，缺省语义逐字节不变。本矩阵同时钉住
 * 「严格规则认得出什么」与「宽松规则保持原样」两件事。
 */
test('S13：严格规则表逐条命中（保留名全表 / 尾点尾空格 / 空段 / ADS / 8.3 / 超长）', () => {
  const mustReject: [string, string][] = [
    ['CON', 'reserved-name'],
    ['con.txt', 'reserved-name'],
    ['CON.tar.gz', 'reserved-name'],
    ['nested/PRN.log', 'reserved-name'],
    ['AUX', 'reserved-name'],
    ['NUL.json', 'reserved-name'],
    ['CONIN$', 'reserved-name'],
    ['CONOUT$.txt', 'reserved-name'],
    ['COM0', 'reserved-name'],
    ['com1.log', 'reserved-name'],
    ['COM9', 'reserved-name'],
    ['LPT0', 'reserved-name'],
    ['lpt1.txt', 'reserved-name'],
    ['x.', 'trailing-dot'],
    ['dir./a.txt', 'trailing-dot'],
    ['x ', 'trailing-space'],
    ['dir /a.txt', 'trailing-space'],
    ['a/./b', 'dot-segment'],
    ['a//b', 'empty-segment'],
    ['a/b/', 'empty-segment'],
    ['notes.txt:stream', 'ads'],
    ['C:notes.txt', 'ads'],
    ['PROGRA~1', 'short-name'],
    ['dir/NAME~12.txt', 'short-name'],
    ['a'.repeat(300), 'too-long'],
  ];
  for (const [rel, rule] of mustReject) {
    assert.equal(isPathSafe(rel, { strict: true }), false, `严格规则必须拒绝：${rel}`);
    assert.ok(pathRuleViolations(rel).includes(rule as never), `${rel} 应命中 ${rule}，实际 ${pathRuleViolations(rel).join(',')}`);
    // 宽松规则保持历史语义：只有真越界/绝对路径/NUL/盘符/UNC 才拒
    assert.equal(isPathSafe(rel), true, `宽松语义不得因 S13 变化：${rel}`);
  }
  // 宽松规则本来就拒的形态，严格规则也给同一结论（并给出更细的规则名）
  for (const rel of ['', '..', 'a/../b', '/etc/passwd', '\\\\srv\\share\\x', 'C:\\x', 'a\0b']) {
    assert.equal(isPathSafe(rel), false, `宽松规则拒绝：${JSON.stringify(rel)}`);
    assert.equal(isPathSafe(rel, { strict: true }), false, `严格规则同样拒绝：${JSON.stringify(rel)}`);
    assert.ok(pathRuleViolations(rel).length > 0);
  }
});

test('S13：严格规则放行普通文件路径（不误杀合法名）', () => {
  for (const rel of [
    'notes.txt', 'myapp/config.json', 'myapp/nested/deep.bin', 'README.md',
    'dir.with.dots/file.name.json', '.hidden', 'a-b_c.txt', '中文/说明.md',
    'x~.txt', 'x~abc.txt', 'con-artist.txt', 'nullable.md', 'console.log',
  ]) {
    assert.deepEqual(pathRuleViolations(rel), [], `不得误杀：${rel}`);
    assert.equal(isPathSafe(rel, { strict: true }), true, `严格规则放行：${rel}`);
  }
});

test('S13：默认参数 = 历史语义（调用点不传 strict 时行为逐字节不变）', () => {
  // 用真实历史用例钉住：`a:b` / `x. ` / `X~1` 在缺省参数下仍然合法
  for (const legacyLegal of ['a:b', 'x. ', 'X~1', 'CON', 'notes.txt.']) {
    assert.equal(isPathSafe(legacyLegal), true, `缺省语义必须保持：${JSON.stringify(legacyLegal)}`);
    assert.equal(isPathSafe(legacyLegal, {}), true);
    assert.equal(isPathSafe(legacyLegal, { strict: false }), true);
  }
});

test('P2-10/F3-15：pathRuleViolations 的 UNC 分支必须可达（\\\\ 与 //）', () => {
  assert.ok(pathRuleViolations('\\\\server\\share\\x').includes('unc'));
  assert.equal(pathRuleViolations('\\\\server\\share\\x').includes('absolute'), false);
  assert.ok(pathRuleViolations('//server/share/x').includes('unc'));
  assert.equal(pathRuleViolations('/etc/passwd').includes('absolute'), true);
});

test('P2-10/F3-10：Windows 形状路径在任意平台下均按大小写不敏感判越界', () => {
  assert.equal(isPathInside('C:/Users/A/x', 'c:/users/a'), true);
  assert.equal(isPathInside('C:\\Users\\Alice\\Proj\\sub\\f.txt', 'c:/users/alice/proj'), true);
  assert.equal(isPathInside('D:/Users/A/x', 'c:/users/a'), false);
  assert.equal(isPathInside('//Server/Share/Sub/a', '//server/share'), true);
  assert.equal(isPathInside('C:/Users/A/x', 'c:/users/a', { foldCase: false }), false);
  assert.equal(isPathInside('C:/Users/A/x', '/home/a'), false);
});

test('P2-6/F3-09：normalizePath({ nfc: true }) 与 normalizePathIdentity 把 NFD/NFC 统一成 NFC', () => {
  const nfc = 'caf\u00e9/SKILL.md';
  const nfd = 'cafe\u0301/SKILL.md';
  assert.notEqual(nfc, nfd);
  assert.equal(normalizePath(nfd), nfd, '缺省保持原样字节不变');
  assert.equal(normalizePath(nfd, { nfc: true }), nfc);
  assert.equal(normalizePathIdentity(nfd), nfc);
  assert.equal(normalizePathIdentity(`dir\\..\\${nfd}`), nfc);
});
