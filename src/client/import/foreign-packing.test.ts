/**
 * 从其它 agent 导入：`packing`（打包中）**独立态**（稿 D-07 的第五态）。
 *
 * 此前产包只有按钮转圈，页面级没有任何反馈；用户看不出「正在生成包」发生过。
 * 判定口径（与 `library-pull` 同一纪律）：宿主一次 RPC、**不回报打包进度** ⇒ 只表达「在动」，
 * 不编百分比；包名要等返回才知道 ⇒ 产包前不写占位文件名；宿主无中止能力 ⇒ 不画取消。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const VIEW = fs.readFileSync(path.join(ROOT, 'src/client/import/ForeignImportView.tsx'), 'utf8');
const LOCALES = fs.readFileSync(path.join(ROOT, 'src/client/locales/foreign.ts'), 'utf8');

test('打包态：由 in-flight 驱动，且只有它出现在页面上', () => {
  assert.match(VIEW, /\{importing && \(\s*\n\s*<(Card|SectionCard)\b/, '打包态必须由 importing（in-flight）驱动并渲染成一张卡')
  assert.match(VIEW, /t\('foreign\.packing\.title'\)/, '标题走字典键')
})

test('打包态：接入真实进度事件（无事件时退化不定态）、不编百分比、不写占位文件名、不给假取消', () => {
  const block = VIEW.slice(VIEW.indexOf('{importing && ('), VIEW.indexOf('foreign.packing.hint'))
  assert.ok(block.length > 0, '定位到打包块')
  assert.match(VIEW, /useOperationProgress\(api,\s*'foreign-import',\s*importing\)/, '必须订阅宿主真实 foreign-import 进度流')
  assert.match(block, /<ProgressBar event=\{packProgress\} active t=\{uiT\} \/>/, '必须由真实 packProgress 驱动（无事件时退化不定态）')
  assert.doesNotMatch(block, /%/, '块内不得出现百分比')
  assert.doesNotMatch(block, /\.zip/, '产包前不得写占位文件名（真名等产包返回才知道）')
  assert.doesNotMatch(block, /t\('common\.cancel'\)|<Button[^>]*onClick=\{handleRefresh\}/, '不给「取消」：宿主没有中止能力')
})

test('打包态文案 zh/en 都在，且明说「不显示百分比」', () => {
  for (const key of ['foreign.packing.title', 'foreign.packing.badge', 'foreign.packing.hint']) {
    const hits = (LOCALES.match(new RegExp(key.replace(/\./g, '\\.'), 'g')) ?? []).length
    assert.ok(hits >= 2, `${key} 必须在 zh 与 en 各有一条（实际 ${hits}）`)
  }
  const zh = /'foreign\.packing\.hint': '([^']+)'/.exec(LOCALES)?.[1] ?? ''
  assert.match(zh, /不显示百分比/, 'zh 要说明为什么不显示百分比（宿不回报进度）')
  assert.match(zh, /导入向导/, 'zh 要说清完成后去哪（自动进入导入向导）')
})
