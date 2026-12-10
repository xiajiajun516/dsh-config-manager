/**
 * `dcm doctor` 声明体检单测（P2-4 / AC-DX2）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { parseCli, runCli, type CliIo } from './index.ts';
import type { DoctorReport } from './doctor.ts';

async function withTmp(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dcm-cli-doctor-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function captureIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { log: (s) => out.push(s), error: (s) => err.push(s) },
    out,
    err,
  };
}

test('P2-4 parseCli：doctor 只放行 --profile / --json / 最多一个位置参数，拒绝无关开关', () => {
  const ok = parseCli(['doctor', 'pkg/package.json', '--json']);
  assert.ok(ok.ok);
  assert.equal(ok.options.command, 'doctor');
  assert.equal(ok.options.json, true);
  assert.deepEqual(ok.options.positionals, ['pkg/package.json']);

  const withProfile = parseCli(['doctor', '--profile', 'dev']);
  assert.ok(withProfile.ok);
  assert.equal(withProfile.options.profile, 'dev');

  for (const bad of [
    ['doctor', '--dry-run'],
    ['doctor', '--id', 'x'],
    ['doctor', '--settings', 's.yaml'],
    ['doctor', 'a.json', 'b.json'],
  ]) {
    assert.equal(parseCli(bad).ok, false, '应拒绝: ' + bad.join(' '));
  }
});

test('P2-4 runCli doctor：合法声明退出码 0；坏声明输出第 N 条 / 字段 / 原因码 / 建议四要素且退出码 1', async () => {
  await withTmp(async (tmp) => {
    const goodPkg = path.join(tmp, 'good.json');
    await fs.writeFile(
      goodPkg,
      JSON.stringify({ name: 'good-plugin', dsh: { dataDirs: [{ path: '.good', id: 'main' }] } }),
      'utf8',
    );
    const gCap = captureIo();
    assert.equal(await runCli(['doctor', goodPkg, '--json'], gCap.io), 0);
    const gJson = JSON.parse(gCap.out.join('\n')) as DoctorReport;
    assert.equal(gJson.ok, true);
    assert.equal(gJson.validAreas, 1);
    assert.equal(gJson.issues.length, 0);

    const badPkg = path.join(tmp, 'bad.json');
    await fs.writeFile(
      badPkg,
      JSON.stringify({
        name: 'bad-plugin',
        dsh: {
          dataDirs: [
            { path: '.ok', exculde: ['tmp'] },
            { path: '@$/internal' },
          ],
        },
      }),
      'utf8',
    );
    const bCap = captureIo();
    assert.equal(await runCli(['doctor', badPkg], bCap.io), 1, '存在 drop 应返回退出码 1');
    const errText = bCap.err.join('\n');
    const warnText = bCap.out.join('\n');
    // 核对四要素：第 N 条、字段、原因码、修改建议
    assert.match(errText, /第 2 条/, '需指出第几条');
    assert.match(errText, /"path"/, '需指出字段');
    assert.match(errText, /reserved-prefix/, '需指出机器码');
    assert.match(errText, /建议：/, '需给出修改建议');
    assert.match(warnText, /exculde/, '未知键警告应点名拼错键名');
  });
});

test('P2-4 runCli doctor：文件不存在返回退出码 1；支持按 --profile 扫描已装插件', async () => {
  await withTmp(async (tmp) => {
    const cap = captureIo();
    assert.equal(await runCli(['doctor', path.join(tmp, 'missing.json')], cap.io), 1);

    const home = path.join(tmp, 'home');
    const modDir = path.join(home, 'profiles', 'dev', 'node_modules', 'demo-plugin');
    await fs.mkdir(modDir, { recursive: true });
    await fs.writeFile(
      path.join(home, 'profiles', 'dev', 'package.json'),
      JSON.stringify({ dependencies: { 'demo-plugin': '1.0.0' } }),
      'utf8',
    );
    await fs.writeFile(
      path.join(modDir, 'package.json'),
      JSON.stringify({ name: 'demo-plugin', dsh: { dataDirs: [{ path: '.demo', allowOutsideHome: true }] } }),
      'utf8',
    );
    const pCap = captureIo();
    assert.equal(await runCli(['doctor', '--profile', 'dev', '--json'], pCap.io, { DSH_HOME: home }), 1);
    const report = JSON.parse(pCap.out.join('\n')) as DoctorReport;
    assert.equal(report.ok, false);
    assert.equal(report.issues[0]?.code, 'id-required');
    assert.equal(report.issues[0]?.index, 1);
    assert.equal(report.issues[0]?.field, 'id');
  });
});
