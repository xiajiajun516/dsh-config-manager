#!/usr/bin/env node
/**
 * check-css-orphans — 列出「定义在任一 CSS Module、代码零引用」的孤儿类。
 *
 * 为什么需要它：`css-layout-only-guard` 只统计「选择器里每个类都在 PAGE_SHELL 内」的规则，
 * 而孤儿类**根本不在 PAGE_SHELL 里**，所以那个守卫看不见它们（三页组重构 2026-12-08 发现）。
 *
 * 2026-12-09 阶段 6 CSS 拆分（W174 Step C）改造：
 *   ① 定义面：从「单个 config-manager.module.css」改成 **src/client 下所有 *.module.css**
 *   ② 引用面：不再写死 `css.` 前缀 —— 先收集每个文件里 **绑定到 *.module.css 的局部标识符**
 *      （`import css/base/page/xp from '…module.css'`），再按这些标识符找 `ID.<类>` / `ID['<类>']`。
 *      写死前缀的版本在拆分后会把 `page.foo` 当成「没人用」，把 23 个在用类误报成孤儿。
 *   ③ 可达闭包仍是**同类名跨文件合并**：`page.foo` 与 base 里的 `.foo` 同名即算可达 ——
 *      拆分后同一个语义类的定义可能还在旧聚合层里，引用换了模块不等于类失效。
 *
 * 模式：**报告，不阻断**（exit 0 恒成立）。
 * 等遗留孤儿收口后，可以把本脚本升成阻断模式（加 --fail 参数即退出 1）。
 *
 * 两档：
 *   [文档在描述] 孤儿 + `DESIGN.md` 里提到了类名 → 删之前要同步文档，**别先删代码**
 *   [可随时删]   孤儿 + 文档也没提 → 纯遗留
 *
 * 判据（类「可达」= 任一成立）：
 *   ① 任一 `*.tsx` / `*.ts` 里出现 `<模块标识符>.<name>` 或 `['<name>']`
 *   ② 与某个可达类出现在**同一条选择器分支**里（传递闭包，抓「父类被引用、子类只在后代选择器里定义」）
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
const CSS_DIR = join(ROOT, 'src/client');
const LEGACY_CSS = join(CSS_DIR, 'config-manager.module.css');
const DESIGN = join(ROOT, 'DESIGN.md');
const FAIL_MODE = process.argv.includes('--fail');
const JSON_MODE = process.argv.includes('--json');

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

/* ---------- 定义面：所有 *.module.css ---------- */
function collectModules(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) { collectModules(p, out); continue; }
    if (e.name.endsWith('.module.css')) out.push(p);
  }
  return out;
}

const MODULES = collectModules(CSS_DIR).sort();
if (!existsSync(LEGACY_CSS)) {
  console.error(`[css-orphans] 提示：${relative(ROOT, LEGACY_CSS)} 已不存在（聚合层已删除？）`);
}

/** 每个文件的规则（选择器 + 行号）。 */
const RULE_SET = MODULES.map((abs) => ({
  rel: relative(ROOT, abs).split('\\').join('/'),
  rules: parseRules(stripComments(readFileSync(abs, 'utf8'))),
}));

/* ---------- 递归收集源码（跳过 node_modules / 产物目录） ---------- */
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

/* ---------- ① 代码引用的类 ----------
 * 关键：先建立「局部标识符 → 它指向哪个 module.css」，再按标识符取属性名。
 * 这样 `css.` / `page.` / `base.` / `xp.`（以及将来任何命名）都被覆盖，
 * 且不会把 `styles.x` 这种非 CSS Module 的普通对象算进来。
 */
const sources = collectSources(join(ROOT, 'src')).concat(
  existsSync(join(ROOT, 'integrations')) ? collectSources(join(ROOT, 'integrations')) : [],
);

const MODULE_BINDINGS = new Map(); // identifier -> Set(css rel path)
const IMPORT_DEFAULT = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+\.module\.css)['"]/g;
const IMPORT_NS = /import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+\.module\.css)['"]/g;

const FILE_TEXTS = [];
for (const f of sources) {
  const src = readFileSync(f, 'utf8');
  FILE_TEXTS.push({ rel: relative(ROOT, f).split('\\').join('/'), src });
  for (const re of [IMPORT_DEFAULT, IMPORT_NS]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(src)) !== null) {
      const ident = m[1];
      if (ident === undefined) continue;
      const set = MODULE_BINDINGS.get(ident) ?? new Set();
      set.add(m[2]);
      MODULE_BINDINGS.set(ident, set);
    }
  }
}

const referenced = new Set();
for (const { src } of FILE_TEXTS) {
  for (const [ident] of MODULE_BINDINGS) {
    const dot = new RegExp('\\b' + ident.replace(/\$/g, '\\$') + '\\.([A-Za-z_][\\w]*)', 'g');
    const idx = new RegExp('\\b' + ident.replace(/\$/g, '\\$') + '\\[\\s*[\'"`]([A-Za-z_][\\w]*)[\'"`]\\s*\\]', 'g');
    for (const m of src.matchAll(dot)) referenced.add(m[1]);
    for (const m of src.matchAll(idx)) referenced.add(m[1]);
  }
}

/* ---------- ② 规则 → 选择器分支 ----------
   逗号组必须拆开：`A, B { }` 是**两条独立选择器**，把同组成员当成「互相传染可达」会造成
   假阴性 —— 实测 `.tableScroll, .mergeScroll, …` 那一组里，`mergeScroll` 代码零引用，
   却会被误判成可达。只有**同一条分支内**的祖先/后代关系才传染（`.a .b` ⇒ .a 可达则 .b 可达）。 */
const BRANCHES = [];
const DEFINED_AT = new Map(); // cls -> [{rel,line}]
for (const { rel, rules } of RULE_SET) {
  for (const r of rules) {
    const alts = r.selector.split(',').map((alt) => [...new Set([...alt.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]))]);
    BRANCHES.push(alts);
    for (const a of alts) {
      for (const c of a) {
        const list = DEFINED_AT.get(c) ?? [];
        list.push({ rel, line: r.line });
        DEFINED_AT.set(c, list);
      }
    }
  }
}
const allDefined = new Set(DEFINED_AT.keys());

/* ---------- 传递闭包：只在同一选择器分支内传染 ---------- */
const reachable = new Set(referenced);
let changed = true;
while (changed) {
  changed = false;
  for (const alts of BRANCHES) {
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
 * 纪律：
 *   - 每条写清 类名 / 谁会用 / 归零条件。
 *   - **出现第二条即算违规** —— 那时说明「先建类后接线」成了常态，机制要重审。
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

/* ---------- 分档：DESIGN.md 是否在描述 ---------- */
const design = existsSync(DESIGN) ? readFileSync(DESIGN, 'utf8') : '';
const documented = [];
const undocumented = [];
for (const cls of orphansAfterAllow) {
  const re = new RegExp('\\.' + cls + '(?![A-Za-z0-9_-])');
  (re.test(design) ? documented : undocumented).push(cls);
}

/** 孤儿出现的位置：`相对路径:L行`（可能多处）。 */
const whereOf = (cls) => (DEFINED_AT.get(cls) ?? []).map((p) => `${p.rel}:L${p.line}`);

const report = {
  modules: MODULES.map((m) => relative(ROOT, m).split('\\').join('/')),
  defined: allDefined.size,
  referenced: referenced.size,
  reachableAfterClosure: reachable.size,
  orphanTotal: orphansAfterAllow.length,
  allowed: orphans.filter((c) => allowedSet.has(c)),
  deadAllowEntries: deadAllow.map((a) => a.cls),
  documented: documented.map((c) => ({ cls: c, where: whereOf(c) })),
  undocumented: undocumented.map((c) => ({ cls: c, where: whereOf(c) })),
};

if (JSON_MODE) {
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

console.log(`[css-orphans] 扫描 ${report.modules.length} 个 module.css / 定义 ${report.defined} 类 / 代码引用 ${report.referenced} / 闭包后可达 ${report.reachableAfterClosure}`);
console.log(`[css-orphans] 孤儿 ${report.orphanTotal} 类：文档在描述 ${documented.length} + 可随时删 ${undocumented.length}`);
if (report.allowed.length) {
  console.log(`[css-orphans] 白名单吃掉 ${report.allowed.length} 条（已登记，不计入孤儿）：${report.allowed.map((c) => '.' + c).join(' ')}`);
}

if (documented.length) {
  console.log('\n[文档在描述] 删之前先同步 DESIGN.md（否则文档漂移）：');
  for (const c of report.documented) console.log(`  .${c.cls.padEnd(24)} ${c.where.join(', ')}`);
}
if (undocumented.length) {
  console.log('\n[可随时删] 代码与文档都没有：');
  for (const c of report.undocumented) console.log(`  .${c.cls.padEnd(24)} ${c.where.join(', ')}`);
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
console.log('\n[css-orphans] 报告模式（不阻断）。加 --fail 可升为阻断。');
