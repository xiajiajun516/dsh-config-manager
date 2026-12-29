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
import { loadBundledCss } from './css-bundle.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = join(ROOT, 'src/client/config-manager.module.css');
const DESIGN = join(ROOT, 'DESIGN.md');
const UI_DOCS_DIR = join(ROOT, 'docs/ui');
const FAIL_MODE = process.argv.includes('--fail');
const FAIL_UNDOCUMENTED = process.argv.includes('--fail-undocumented');
const JSON_MODE = process.argv.includes('--json');

if (!existsSync(CSS)) {
  console.error(`[css-orphans] 找不到 ${relative(ROOT, CSS)}`);
  process.exit(1);
}

const raw = loadBundledCss(CSS);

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

/* ---------- 已登记孤儿白名单（**只减不增**）----------
 *
 * 为什么需要白名单：孤儿检查器按**单个类名**计数，而「复合选择器组」里的类名可能
 * 只有一部分被 TSX 直接引用。2026-12-09 的实例：
 *   `.metaText, .previewScopeOff, .coverageDot { color: var(--cm-text-3) }`
 * 后两个在用、`.metaText` 还没接线（裁定「随页 Phase B 落地」）→ 规则零冗余，
 * 但 `.metaText` 被算成孤儿。
 *
 * 留着它而不用临时删掉的理由：三页组已被告知接线时换 `.metaText`，
 * 类名不存在会造成**静默无样式**（写了个不存在的类不报错、不渲染），比一个登记过的孤儿贵得多。
 *
 * 纪律：
 *   - 每条写清 类名 / 谁会用 / 归零条件。
 *   - **出现第二条即算违规** —— 那时说明「先建类后接线」成了常态，机制要重审。
 *   - 条目对应的类一旦真被引用（不再孤儿），本脚本会提示删掉条目（下面 DEAD_ALLOW 存档报）。
 */
const ALLOWED_ORPHANS = [
  {
    cls: 'metaText',
    why: 'page-shell-triage.md §5.1：4 处元数据文字的统一类；三页组随页 Phase B 换用',
    until: '4 处全换成 .metaText 后归零',
  },
];

const allowedSet = new Set(ALLOWED_ORPHANS.map((a) => a.cls));
const orphansAfterAllow = orphans.filter((c) => !allowedSet.has(c));
/** 白名单里已经不孤儿了的条目（补上了忘记删 = 白名单会掩盖下一个缺口）。 */
const deadAllow = ALLOWED_ORPHANS.filter((a) => !orphans.includes(a.cls));


/* ---------- 分档：DESIGN.md / docs/ui/*.md 是否在描述 ---------- */
const designParts = [existsSync(DESIGN) ? readFileSync(DESIGN, 'utf8') : ''];
if (existsSync(UI_DOCS_DIR)) {
  for (const name of readdirSync(UI_DOCS_DIR)) {
    if (name.endsWith('.md')) designParts.push(readFileSync(join(UI_DOCS_DIR, name), 'utf8'));
  }
}
const design = designParts.join('\n');
const documented = [];
const undocumented = [];
for (const cls of orphansAfterAllow) {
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
  orphanTotal: orphansAfterAllow.length,
  /** 被白名单吃掉的孤儿（应只有登记的那几条）。 */
  allowed: orphans.filter((c) => allowedSet.has(c)),
  /** 白名单里的死条目（已不 orphan，应删条目）。 */
  deadAllowEntries: deadAllow.map((a) => a.cls),
  documented: documented.map((c) => ({ cls: c, lines: orphanLines.get(c) ?? [] })),
  undocumented: undocumented.map((c) => ({ cls: c, lines: orphanLines.get(c) ?? [] })),
};

if (JSON_MODE) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log(`[css-orphans] 定义 ${report.defined} 类 / 代码引用 ${report.referenced} / 闭包后可达 ${report.reachableAfterClosure}`);
console.log(`[css-orphans] 孤儿 ${report.orphanTotal} 类：文档在描述 ${documented.length} + 可随时删 ${undocumented.length}`);
if (report.allowed.length) {
  console.log(`[css-orphans] 白名单吃掉 ${report.allowed.length} 条（已登记，不计入孤儿）：${report.allowed.map((c) => '.' + c).join(' ')}`);
}

if (documented.length) {
  console.log('\n[文档在描述] 删之前先同步 DESIGN.md（否则文档漂移）：');
  for (const c of report.documented) console.log(`  .${c.cls.padEnd(24)} L${c.lines.join(',')}`);
}
if (undocumented.length) {
  console.log('\n[可随时删] 代码与文档都没有：');
  for (const c of report.undocumented) console.log(`  .${c.cls.padEnd(24)} L${c.lines.join(',')}`);
}
if (report.deadAllowEntries.length) {
  console.log(`\n[白名单死条目] 这些类已不孤儿，请从 ALLOWED_ORPHANS 删掉：${report.deadAllowEntries.join(' ')}`);
}
if (!orphansAfterAllow.length) console.log('\n[css-orphans] 无孤儿类（白名单之外）。');

/* 白名单纪律：登记超过一条即算违规 —— 说明「先建类后接线」成了常态。 */
const ALLOW_LIMIT = 1;
const overLimit = report.allowed.length > ALLOW_LIMIT;

if (FAIL_MODE && (orphansAfterAllow.length || deadAllow.length || overLimit)) {
  console.error(
    `\n[css-orphans] --fail：孤儿 ${orphansAfterAllow.length} 个`
    + (deadAllow.length ? ` / 白名单死条目 ${deadAllow.length} 个` : '')
    + (overLimit ? ` / 白名单 ${report.allowed.length} 条超过上限 ${ALLOW_LIMIT}` : ''),
  );
  process.exit(1);
}
if (FAIL_UNDOCUMENTED && (undocumented.length || deadAllow.length || overLimit)) {
  console.error(
    `\n[css-orphans] --fail-undocumented：可随时删孤儿 ${undocumented.length} 个`
    + (deadAllow.length ? ` / 白名单死条目 ${deadAllow.length} 个` : '')
    + (overLimit ? ` / 白名单 ${report.allowed.length} 条超过上限 ${ALLOW_LIMIT}` : ''),
  );
  process.exit(1);
}
if (FAIL_UNDOCUMENTED) {
  console.log('\n[css-orphans] --fail-undocumented：OK（可随时删 0）。');
} else {
  console.log('\n[css-orphans] 报告模式（不阻断）。加 --fail 可升为阻断。');
}
