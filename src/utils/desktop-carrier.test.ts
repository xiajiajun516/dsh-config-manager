/**
 * Desktop CLI 载体探测（桌面端兼容）单测。
 *
 * 背景：Desktop 把 profile `desktop` 定为保留档案，普通 dsh CLI 对 `--profile desktop`
 * 一律报 'profile "desktop" is managed exclusively by the Electron application'；只有桌面端
 * 自带的 CLI 载体放行。这里钉住「怎么认出那个载体」的两代布局：
 *  - 旧布局：`<…>/dsh-desktop-host/lib/index.js` + 同目录 `cli.js`，无前置参数；
 *  - 新布局（2.0.24-next）：`<resources>/app.asar/lib/host.js` + 同目录 `desktop-cli.js`，
 *    入口之前要 `--expose-internals`。
 * 判据写死为两条同时满足（末段 host.js/index.js + 父链有 app.asar/dsh-desktop-host 段），
 * 于是「不在那两类目录下的 lib/host.js」必须不中。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'

import { DESKTOP_PROFILE_NAME, isDesktopHostEntry, isDesktopHostProcess, isDesktopProfile, resolveDesktopCarrier } from './desktop-carrier.ts'
import { DESKTOP_PROFILE_NAME as SHARED_DESKTOP_NAME, isManagedProfileName } from '../profiles/dsh-profile-shared.ts'

// 用 node:path 拼路径：实现里也是 join/dirname，这样用例在 Windows 与 Linux CI 上同义
// （写死反斜杠的 Windows 字面量在 POSIX 上 dirname 会退化成 '.'，是自欺欺人的断言）
const HOST_DIR = join('Apps', 'DSH', 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib')
const HOST_ARGV1 = join(HOST_DIR, 'index.js')
const HOST_CLI = join(HOST_DIR, 'cli.js')
const ELECTRON_EXE = join('Apps', 'DSH', 'DeepSeek Harness.exe')

/** 新布局：`<resources>/app.asar/lib/host.js`（2.0.24-next 起宿主入口）。 */
const NEW_LAYOUT_DIR = join('Apps', 'DSH', 'resources', 'app.asar', 'lib')
const NEW_LAYOUT_HOST = join(NEW_LAYOUT_DIR, 'host.js')
const NEW_LAYOUT_CLI = join(NEW_LAYOUT_DIR, 'desktop-cli.js')

/** 只认指定文件名存在（`desktop-cli.js`.endsWith('cli.js') 为真，不能用后缀判）。 */
const onlyFiles = (...names: string[]) => (p: string): boolean => names.includes(basename(p))

test('resolveDesktopCarrier：old-layout（dsh-desktop-host 主入口 + 同目录真实存在的 cli.js），nodeArgs 为空数组', () => {
  const carrier = resolveDesktopCarrier({ argv1: HOST_ARGV1, execPath: ELECTRON_EXE, exists: onlyFiles('cli.js') })
  assert.equal(carrier?.cliPath, HOST_CLI)
  assert.deepEqual(carrier?.nodeArgs, [], '旧布局不需要额外前置参数（改动前行为逐字不变）')
  assert.equal(carrier?.execPath, ELECTRON_EXE, '载体用 Electron 主程序（Node 模式）启动')
  assert.deepEqual(carrier?.env, { ELECTRON_RUN_AS_NODE: '1' }, '必须带 ELECTRON_RUN_AS_NODE=1，否则会拉起 GUI')
  assert.equal(isDesktopHostProcess({ argv1: HOST_ARGV1, exists: onlyFiles('cli.js') }), true)
  // POSIX 形态同样识别（cliPath 由 path.join 拼，断言用 join 保持跨平台）
  assert.equal(
    resolveDesktopCarrier({ argv1: '/opt/dsh/dsh-desktop-host/lib/index.mjs', exists: onlyFiles('cli.js') })?.cliPath,
    join('/opt/dsh/dsh-desktop-host/lib', 'cli.js'),
  )
  // 同一个位置即便落在 app.asar 下，只要只有 cli.js，仍然按旧布局给空 nodeArgs（按实际入口判布局）
  assert.deepEqual(
    resolveDesktopCarrier({ argv1: NEW_LAYOUT_HOST, exists: onlyFiles('cli.js') })?.nodeArgs,
    [],
  )
})

test('resolveDesktopCarrier：new-layout（app.asar/lib/host.js + 同目录 desktop-cli.js）→ 前置参数含 --expose-internals', () => {
  assert.equal(isDesktopHostEntry(NEW_LAYOUT_HOST), true, '判据：末段 host.js + 父链含 app.asar 段')
  const carrier = resolveDesktopCarrier({
    argv1: NEW_LAYOUT_HOST,
    execPath: ELECTRON_EXE,
    exists: onlyFiles('desktop-cli.js', 'cli.js'),
  })
  assert.equal(carrier?.cliPath, NEW_LAYOUT_CLI, '必须指向同目录的 desktop-cli.js，而不是 cli.js')
  assert.ok(carrier?.nodeArgs.includes('--expose-internals'), 'desktop-cli.js 需要 --expose-internals')
  assert.deepEqual(carrier?.nodeArgs, ['--expose-internals'])
  assert.equal(carrier?.execPath, ELECTRON_EXE)
  assert.deepEqual(carrier?.env, { ELECTRON_RUN_AS_NODE: '1' }, '两代布局都要 ELECTRON_RUN_AS_NODE=1')

  // 目录段与文件名都大小写不敏感（Windows 真机路径形态）
  const upper = resolveDesktopCarrier({
    argv1: join('Apps', 'DSH', 'resources', 'APP.ASAR', 'Lib', 'HOST.JS'),
    exists: onlyFiles('desktop-cli.js'),
  })
  assert.ok(upper !== null, '大小写不敏感')
  assert.deepEqual(upper?.nodeArgs, ['--expose-internals'])
})

test('resolveDesktopCarrier：negative-non-host（<tmp>/lib/host.js 父链里既无 app.asar 也无 dsh-desktop-host）→ null', () => {
  const exists = (): boolean => true
  const plainHost = join(tmpdir(), 'dsh-carrier-negative', 'lib', 'host.js')
  assert.equal(isDesktopHostEntry(plainHost), false, '判据两条必须同时满足：文件名对、父链里没有宿主目录段')
  assert.equal(resolveDesktopCarrier({ argv1: plainHost, exists }), null, '同名文件不在宿主目录下 → 不许认成桌面载体')
  assert.equal(resolveDesktopCarrier({ argv1: join(tmpdir(), 'dsh-carrier-negative', 'lib', 'index.js'), exists }), null)
  assert.equal(isDesktopHostProcess({ argv1: plainHost, exists }), false)
  // 判据是「目录段」而不是子串：「not-app.asar-copy」不含 app.asar 段
  assert.equal(resolveDesktopCarrier({ argv1: join('x', 'not-app.asar-copy', 'host.js'), exists }), null)
  // 只认宿主入口文件名：同目录下的其它脚本不算
  assert.equal(resolveDesktopCarrier({ argv1: join('x', 'app.asar', 'lib', 'runner.js'), exists }), null)
})

test('resolveDesktopCarrier：非桌面宿主 → null（不猜、不误伤普通 dsh web）', () => {
  const exists = (): boolean => true
  assert.equal(resolveDesktopCarrier({ argv1: join('n', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), exists }), null, '普通 dsh web 的 bin.js')
  assert.equal(resolveDesktopCarrier({ argv1: HOST_CLI, exists }), null, 'argv1 是 cli.js 而不是 index.js → 不认（只认宿主主入口）')
  assert.equal(resolveDesktopCarrier({ argv1: NEW_LAYOUT_CLI, exists }), null, 'argv1 是 desktop-cli.js 而不是 host.js → 不认')
  assert.equal(resolveDesktopCarrier({ argv1: undefined, exists }), null)
  assert.equal(resolveDesktopCarrier({ argv1: '', exists }), null)
  assert.equal(
    resolveDesktopCarrier({ argv1: HOST_ARGV1, exists: () => false }),
    null,
    '宿主入口命中但同目录两个 CLI 都不存在 → null（版本不含载体时不能假装有）',
  )
  assert.equal(
    resolveDesktopCarrier({ argv1: NEW_LAYOUT_HOST, exists: () => false }),
    null,
    '新布局同样：desktop-cli.js 与 cli.js 都不存在 → null',
  )
})

test('desktop 保留档案名：shared（浏览器半）与 utils（宿主半）两份字面量互钉，且大小写口径一致', () => {
  assert.equal(DESKTOP_PROFILE_NAME, SHARED_DESKTOP_NAME, '两处字面量不得漂移')
  assert.equal(DESKTOP_PROFILE_NAME, 'desktop')
  for (const name of ['desktop', 'Desktop', ' DESKTOP ']) {
    assert.equal(isDesktopProfile(name), true, name)
    assert.equal(isManagedProfileName(name), true, name)
  }
  for (const name of ['web', 'cmtest', 'desktop-copy', '']) {
    assert.equal(isDesktopProfile(name), false, name)
    assert.equal(isManagedProfileName(name), false, name)
  }
})
