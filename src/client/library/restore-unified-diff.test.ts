/**
 * 单列统一差异（2026-12-08 用户定案）+ **共用原语的两种布局互不影响**。
 *
 * 这项改动的风险不在「单列画得像不像」，而在 `DiffTable` 是**共享原语**：
 * 它同时喂 `RestorePlanView`（要单列）与回滚点两处（`RollbackDiffPane` 走设置页/侧栏、
 * `DiffView` 走聊天回退预览，都要双栏）。改了缺省行为就是给那两处埋雷 ——
 * 所以这里同时钉两件事：① 只有恢复计划显式选 unified；② 双栏那一支结构未变。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadBundledCss } from '../../../scripts/css-bundle.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const TABLE = read('src/client/common/data/DiffTable.tsx')
const PLAN = read('src/client/library/RestorePlanView.tsx')
const ROLLBACK_PANE = read('src/client/rollback/RollbackDiffPane.tsx')
const CSS = loadBundledCss(path.join(ROOT, 'src/client/config-manager.module.css'))

test('布局按调用方选：恢复计划与 chat 用 unified，recovery 侧保持缺省双栏', () => {
  assert.match(PLAN, /layout="unified"/, '恢复计划必须显式选 unified')
  /*
   * 2026-12-09 改写（原因：`3109b705` 给 `RollbackDiffPane` 加了合法的 `layout` prop）。
   *
   * 原断言是 `doesNotMatch(ROLLBACK_PANE, /layout=/)` —— 它禁的是**prop 存在**，而不是禁
   * recovery 用 unified。C-3 定稿要求 chat 侧栏与弹窗传 `unified`，共享 pane 必然要转发这个
   * prop，所以旧写法把「合法扩展」判成了缺陷。
   *
   * 现在按**作用域**断言，比原来更强：整个 `recovery/` 目录里一个 `layout="unified"` 都不许有。
   */
  const recoverySrc = fs
    .readdirSync(path.join(ROOT, 'src/client/recovery'))
    // 只看**实现**文件：`recovery/` 里的测试会断言 chat 侧传了 unified，那是合法字面量，不该被这条扫到
    .filter((f) => (f.endsWith('.tsx') || f.endsWith('.ts')) && !f.includes('.test.'))
    .map((f) => read(`src/client/recovery/${f}`))
    .join('\n')
  assert.doesNotMatch(recoverySrc, /layout=["']unified["']/, 'recovery 实现侧不得选 unified（保持缺省 side-by-side）')
  assert.match(ROLLBACK_PANE, /layout = 'side-by-side'/, 'RollbackDiffPane 缺省布局必须是 side-by-side')
  // 缺省值必须在组件签名上，而不是在调用方
  assert.match(TABLE, /layout = 'side-by-side'/, 'DiffTable 缺省布局必须是 side-by-side')
})

test('双栏那一支结构未变（回滚点两处的既有断言依赖它）', () => {
  assert.match(TABLE, /className=\{css\.diffTable\}/, '双栏表格仍在')
  assert.match(TABLE, /group\.rows\.map\(/, '每个块的行仍然全部画出来（既有守卫：渲染层无行数上限）')
  assert.match(TABLE, /const cell = sanitize \?\? \(\(text: string\): string => redact\(text\)\)/, '脱敏登记点一字不动')
  assert.match(TABLE, /css\.diffFilePath \+ ' ' \+ css\.mono/, '文件头仍是路径文字')
})

test('单列：块头 → 符号 + 正文，红减绿增（稿 .sy-rs-diff 同形）', () => {
  assert.match(TABLE, /<UnifiedHunk key=\{group\.header\} group=\{group\} cell=\{cell\} \/>/, '单列按块渲染')
  assert.match(TABLE, /data-kind=\{line\.kind\}/, '三档色由 data-kind 承担')
  assert.match(TABLE, /aria-hidden="true">\{line\.sign\}<\/span>/, '符号列对读屏隐藏（符号是视觉提示，语义由行文本承担）')
  const line = /\.diffUnifiedLine \{[^}]*\}/.exec(CSS)?.[0] ?? ''
  assert.match(line, /font-size: var\(--cm-fs-base\)/, '等宽 12.5px 档（稿 12.5px）')
  assert.match(line, /white-space: pre/, '保留行内缩进')
  // 2026-12-09：del 档原先断言 `--cm-danger`，但本仓库四态词表只有 ok / warn / error / accent，
  // `--cm-danger` 从未被定义（`var()` 解析不到会把整条声明丢弃 ⇒ 红减档静默无色）。
  // 产品侧已改 `--cm-error`（css-token-guard 的 token-06 在守），断言随之对齐。
  const kindTokens: [string, string][] = [['del', '--cm-error'], ['add', '--cm-ok'], ['ctx', '--cm-text-3']]
  for (const [kind, token] of kindTokens) {
    assert.match(
      CSS,
      new RegExp(`\\.diffUnifiedLine\\[data-kind='${kind}'\\] \\{ [^}]*${token.replace(/-/g, '\\-')}`),
      `单列 ${kind} 档色缺失（${token}）`,
    )
  }
  assert.match(/\.diffUnified \{[^}]*\}/.exec(CSS)?.[0] ?? '', /border: 1px solid var\(--cm-line-1\)/, '差异块有描边')
})

test('成对修改拆成「先减后增」两行：单列里没有左右可比，两条都要出', () => {
  const fn = /function toUnifiedRows[\s\S]*?\n\}/.exec(TABLE)?.[0] ?? ''
  assert.ok(fn !== '', 'toUnifiedRows 必须存在')
  assert.match(fn, /row\.kind === 'change'/, '必须单独处理成对修改')
  const changeBranch = fn.slice(fn.indexOf("row.kind === 'change'"), fn.indexOf("row.kind === 'del'"))
  assert.match(changeBranch, /sign: '-'/, '成对修改必须先出减号行')
  assert.match(changeBranch, /sign: '\+'/, '再出加号行')
  assert.equal((changeBranch.match(/out\.push/g) ?? []).length, 2, '成对修改必须产出两行（一条不丢）')
})
