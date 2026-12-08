#!/usr/bin/env node
/**
 * check-css-orphans — 列出「定义在 CSS、代码零引用」的孤儿类。
 *
 * 为什么需要它：`css-layout-only-guard` 只统计「选择器里每个类都在 PAGE_SHELL 内」的规则，
 * 而孤儿类**根本不在 PAGE_SHELL 里**，所以那个守卫看不见它们（三页组重构 2026-12-08 发现）。
 *
 * 模式：**报告，不阻断**（exit 0 恒成立）。
 * 理由：当前已知有 15 个 `merge*` 孤儿在等同步页收口（先删会删掉 DESIGN.md 的设计依据）。
 * 等它们收口后，可以把本脚本升成阻断模式（加 --fail 参数即退出 1）。
 *
 * 两档：
 *   [文档在描述] 孤儿 + `DESIGN.md` 里提到了类名 → 删之前要同步文档，**别先删代码**
 *   [可随时删]   孤儿 + 文档也没提 → 纯遗留
 *
 * 判据（类「可达」= 任一成立）：
 *   ① `*.tsx` / `*.ts` 里出现 `css.<name>` 或 `css['<name>']`
 *   ② 与某个可达类出现在同一条选择器里（传递闭包，抓「父类被引用、子类只在后代选择器里定义」）
 *
 * 用法：
 *   node scripts/check-css-orphans.mjs            # 报告（exit 0）
 *   node scripts/check-css-orphans.mjs --fail     # 有孤儿即 exit 1
 *   node scripts/check-css-orphans.mjs --json     # 机器可读
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = join(ROOT, 'src/client/config-manager.module.css');
const DESIGN = join(ROOT, 'DESIGN.md');
const FAIL_MODE = process.argv.includes('--fail');
const JSON_MODE = process.argv.includes('--json');

if (!existsSync(CSS)) {
  console.error(`[css-orphans] 找不到 ${relative(ROOT, CSS)}`);
  process.exit(1);
}

const raw = readFileSync(CSS, 'utf8');

/** 去注释但保留行结构（报行号用）。 */
function stripComments(s) {
  return s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

/** 解析叶子规则：选择器 + 起始行。 */
function parseRules(css) {
  const out = [];
  const stack = [];
  let buf = '';
  let line = 1;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '\n') { line++; continue; }
    if (ch === '{') {
      const sel = buf.trim().replace(/\s+/g, ' ');
      buf = '';
      if (sel.startsWith('@')) { stack.push({ at: true }); continue; }
      stack.push({ at: false, selector: sel, line });
      continue;
    }
    if (ch === '}') {
      const top = stack.pop();
      if (top && !top.at) out.push(top);
      buf = '';
      continue;
    }
    if (ch === ';') { buf = ''; continue; }
    buf += ch;
  }
  return out;
}

/** 递归收集源码（跳过 node_modules / 产物目录）。 */
const SKIP = new Set(['node_modules', '.git', '.tmp', 'lib', 'dist', 'outputs', '.qa', 'coverage', '.graphflow', '.scratch']);
function collectSources(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) { collectSources(p, out); continue; }
    if (/\.(tsx?|jsx?|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}

/* ---------- ① 代码引用的类 ---------- */
const referenced = new Set();
const sources = collectSources(join(ROOT, 'src')).concat(
  existsSync(join(ROOT, 'integrations')) ? collectSources(join(ROOT, 'integrations')) : [],
);
for (const f of sources) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\bcss\.([A-Za-z_][\w]*)/g)) referenced.add(m[1]);
  for (const m of src.matchAll(/\bcss\[\s*['"`]([A-Za-z_][\w]*)['"`]\s*\]/g)) referenced.add(m[1]);
}

/* ---------- ② 规则 → 选择器分支 ----------
   逗号组必须拆开：`A, B { }` 是**两条独立选择器**，把同组成员当成「互相传染可达」会造成
   假阴性 —— 实测 `.tableScroll, .mergeScroll, …` 那一组里，`mergeScroll` 代码零引用（`css.mergeScroll` 全仓 0 处），
   却会被误判成可达。只有**同一条分支内**的祖先/后代关系才传染（`.a .b` ⇒ .a 可达则 .b 可达）。 */
const rules = parseRules(stripComments(raw));
const ruleBranches = rules.map((r) =>
  r.selector.split(',').map((alt) => [...new Set([...alt.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]))]),
);
const allDefined = new Set(ruleBranches.flat(2));

/* ---------- 传递闭包：只在同一选择器分支内传染 ---------- */
const reachable = new Set(referenced);
let changed = true;
while (changed) {
  changed = false;
  for (const alts of ruleBranches) {
    for (const cs of alts) {
      if (cs.length < 2) continue;
      if (!cs.some((c) => reachable.has(c))) continue;
      for (const c of cs) if (!reachable.has(c)) { reachable.add(c); changed = true; }
    }
  }
}

const orphans = [...allDefined].filter((c) => !reachable.has(c)).sort();

/* ---------- 分档：DESIGN.md 是否在描述 ---------- */
const design = existsSync(DESIGN) ? readFileSync(DESIGN, 'utf8') : '';
const documented = [];
const undocumented = [];
for (const cls of orphans) {
  const re = new RegExp('\\.' + cls + '(?![A-Za-z0-9_-])');
  (re.test(design) ? documented : undocumented).push(cls);
}

/* ---------- 每个孤儿规则的行区间（便于删） ---------- */
const orphanLines = new Map();
rules.forEach((r, i) => {
  const cs = ruleBranches[i].flat();
  if (!cs.length || cs.some((c) => reachable.has(c))) return;
  for (const c of cs) {
    const arr = orphanLines.get(c) ?? [];
    arr.push(r.line);
    orphanLines.set(c, arr);
  }
});

const report = {
  defined: allDefined.size,
  referenced: referenced.size,
  reachableAfterClosure: reachable.size,
  orphanTotal: orphans.length,
  documented: documented.map((c) => ({ cls: c, lines: orphanLines.get(c) ?? [] })),
  undocumented: undocumented.map((c) => ({ cls: c, lines: orphanLines.get(c) ?? [] })),
};

if (JSON_MODE) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log(`[css-orphans] 定义 ${report.defined} 类 / 代码引用 ${report.referenced} / 闭包后可达 ${report.reachableAfterClosure}`);
console.log(`[css-orphans] 孤儿 ${report.orphanTotal} 类：文档在描述 ${documented.length} + 可随时删 ${undocumented.length}`);

if (documented.length) {
  console.log('\n[文档在描述] 删之前先同步 DESIGN.md（否则文档漂移）：');
  for (const c of report.documented) console.log(`  .${c.cls.padEnd(24)} L${c.lines.join(',')}`);
}
if (undocumented.length) {
  console.log('\n[可随时删] 代码与文档都没有：');
  for (const c of report.undocumented) console.log(`  .${c.cls.padEnd(24)} L${c.lines.join(',')}`);
}
if (!orphans.length) console.log('\n[css-orphans] 无孤儿类。');

if (FAIL_MODE && orphans.length) {
  console.error(`\n[css-orphans] --fail：仍有 ${orphans.length} 个孤儿类`);
  process.exit(1);
}
console.log('\n[css-orphans] 报告模式（不阻断）。加 --fail 可升为阻断。');
