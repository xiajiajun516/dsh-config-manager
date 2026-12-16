#!/usr/bin/env node
// 面向智能体的非结构化文本盘点器（零依赖，只读）。
//
// 目的：把「哪些文本真的进了上下文」变成可复算的数字，而不是印象。
// 三类输入：
//   1. injected  —— 每次会话无条件进系统提示的词（harness 按候选文件名自动读）
//   2. forced    —— AGENTS.md「域规则与文档路由」表点名的必读文档（任务一开始就被迫读）
//   3. ondemand  —— 其余文档，只有 agent 主动打开才花上下文
//
// 输出：docs/audits/agent-context-inventory.generated.md（含字节、估算 token、入边引用数）
// 用法：node scripts/audit-agent-context.mjs [--check]
//   --check：只比对生成结果与磁盘文件是否一致（CI 用），不一致 exit 1。
// 字节/行/节/列表项按 LF 归一化后计量：Windows 工作区里的 CRLF 与 Linux 干净检出的 LF
// 必须产出同一份清单，否则同一提交在本地与 CI 上会一绿一红。
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_REL = 'docs/audits/agent-context-inventory.generated.md';

/** harness 自动读入系统提示的候选文件（与 dsh agent-instructions 的候选名同源） */
const INJECTED = [
  { path: 'AGENTS.md', note: '仓库根；每会话必进' },
  { path: 'DESIGN.md', note: '仓库根；仅当 AGENTS.md 点名才被读' },
  { path: 'DEVELOPERS.md', note: '仓库根；仅当 AGENTS.md 点名才被读' },
];

/** 估算 token：CJK 逐字 1 token，其余 4 字符 1 token（保守偏差 <15%） */
export function estimateTokens(text) {
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    if (/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af\uff00-\uffef]/.test(ch)) cjk += 1;
    else other += 1;
  }
  return Math.round(cjk + other / 4);
}

function walkMd(dir, filter) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
      out.push(...walkMd(abs, filter));
    } else if (entry.name.endsWith('.md') && (!filter || filter(abs))) {
      out.push(abs);
    }
  }
  return out;
}

/** 收集正文里所有 markdown 反引号路径与 markdown 链接目标，作为「被引用」的入边 */
export function collectRefs(text) {
  const refs = new Set();
  for (const m of text.matchAll(/`([A-Za-z0-9._\-/]+\.md)`/g)) refs.add(m[1]);
  for (const m of text.matchAll(/\]\(([^)\s]+\.md)\)/g)) refs.add(m[1].replace(/^\.\//, ''));
  return refs;
}

export function buildInventory(root = ROOT) {
  const agentsPath = join(root, 'AGENTS.md');
  const agentsText = existsSync(agentsPath) ? readFileSync(agentsPath, 'utf8').replace(/\r\n/g, '\n') : '';
  const agentsRefs = collectRefs(agentsText);
  // 路由表第 2 列（必读硬规则）才是「一开工就被要求读」；第 3 列只是「需要时看」。
  // 两者都要分开算，否则「强制读取」的预算会被参考材料虚高十倍。
  const forcedRefs = new Set();
  for (const line of agentsText.split('\n')) {
    if (!/^\|\s*\S/.test(line) || /^\|\s*-+/.test(line)) continue;
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 3) continue;
    for (const m of cells[2].matchAll(/`([A-Za-z0-9._\-/]+\.md)`/g)) forcedRefs.add(m[1]);
  }

  // 排除本脚本自己的生成物：它会把自己的字节数写进表里，写一次就自相矛盾（--check 永远红）。
  const files = walkMd(
    join(root, 'docs'),
    (abs) => !abs.includes(`${join('docs', 'plans')}`) && !abs.endsWith('agent-context-inventory.generated.md'),
  );
  files.push(...INJECTED.filter((i) => existsSync(join(root, i.path))).map((i) => join(root, i.path)));
  // 项目级 skill 全部纳入盘点（不再逐个硬编码）；新增 .dsh/skills/<name>/SKILL.md 自动出现。
  const skillsDir = join(root, '.dsh', 'skills');
  if (existsSync(skillsDir)) {
    for (const name of readdirSync(skillsDir).sort()) {
      const skillDir = join(skillsDir, name);
      const skillPath = join(skillDir, 'SKILL.md');
      if (statSync(skillDir).isDirectory() && existsSync(skillPath)) files.push(skillPath);
    }
  }

  const rows = [];
  for (const abs of [...new Set(files)].sort()) {
    const rel = posix.join(...abs.slice(root.length + 1).split(/[\\/]/));
    const text = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
    const bytes = Buffer.byteLength(text, 'utf8');
    const kind = INJECTED.some((i) => i.path === rel)
      ? rel === 'AGENTS.md'
        ? 'injected'
        : 'root-doc'
      : rel.startsWith('.dsh/skills/')
        ? 'skill'
        : forcedRefs.has(rel)
          ? 'forced'
          : agentsRefs.has(rel)
            ? 'linked'
            : 'ondemand';
    rows.push({
      rel,
      bytes,
      tokens: estimateTokens(text),
      kind,
      h2: (text.match(/^## /gm) ?? []).length,
      lines: text.split('\n').length,
      bullets: (text.match(/^- /gm) ?? []).length,
    });
  }
  return { rows, agentsBytes: Buffer.byteLength(agentsText, 'utf8'), agentsTokens: estimateTokens(agentsText) };
}

export function renderMarkdown({ rows, agentsBytes, agentsTokens }) {
  const order = { injected: 0, forced: 1, skill: 2, 'root-doc': 3, linked: 4, ondemand: 5 };
  const sorted = [...rows].sort((a, b) => order[a.kind] - order[b.kind] || b.bytes - a.bytes);
  const byKind = new Map();
  for (const r of sorted) {
    const agg = byKind.get(r.kind) ?? { files: 0, bytes: 0, tokens: 0 };
    agg.files += 1;
    agg.bytes += r.bytes;
    agg.tokens += r.tokens;
    byKind.set(r.kind, agg);
  }
  const label = {
    injected: '无条件注入（每会话必付）',
    forced: '路由表「必读」列点名（一开工就要求读）',
    skill: '技能（按需加载）',
    'root-doc': '根目录长文（按需打开）',
    linked: '根指令里提到过（按需打开）',
    ondemand: '无人点名（只有主动搜索才会打开）',
  };
  const lines = [];
  lines.push('# 面向智能体的文本盘点（生成物）');
  lines.push('');
  lines.push(`> 由 \`node scripts/audit-agent-context.mjs\` 生成，勿手改。token 为估算（CJK 1/字，其余 4 字符/token）。`);
  lines.push('');
  lines.push('## 汇总');
  lines.push('');
  lines.push('| 类别 | 文件数 | 字节 | 估算 token |');
  lines.push('|---|---:|---:|---:|');
  for (const [kind, agg] of [...byKind.entries()].sort((a, b) => order[a[0]] - order[b[0]])) {
    lines.push(`| ${label[kind]} | ${agg.files} | ${agg.bytes} | ${agg.tokens} |`);
  }
  const total = sorted.reduce((n, r) => n + r.tokens, 0);
  lines.push(`| **合计** | ${sorted.length} | — | ${total} |`);
  lines.push('');
  lines.push(`根指令 \`AGENTS.md\`：${agentsBytes} B ≈ ${agentsTokens} token（占无条件上下文 100%）。`);
  lines.push('');
  lines.push('## 逐文件');
  lines.push('');
  lines.push('| 文件 | 类别 | 字节 | 估算 token | 行 | ## 节 | 列表项 |');
  lines.push('|---|---|---:|---:|---:|---:|---:|');
  for (const r of sorted) lines.push(`| \`${r.rel}\` | ${label[r.kind]} | ${r.bytes} | ${r.tokens} | ${r.lines} | ${r.h2} | ${r.bullets} |`);
  lines.push('');
  return lines.join('\n');
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const inv = buildInventory();
  const md = renderMarkdown(inv);
  const outAbs = join(ROOT, OUT_REL);
  if (process.argv.includes('--check')) {
    const current = existsSync(outAbs) ? readFileSync(outAbs, 'utf8') : '';
    if (current !== md) {
      console.error(`error ${OUT_REL} 与磁盘不一致：重新跑 node scripts/audit-agent-context.mjs`);
      process.exit(1);
    }
    console.log(`agent-context inventory OK（${inv.rows.length} 文件）`);
  } else {
    writeFileSync(outAbs, md);
    console.log(`写入 ${OUT_REL}：${inv.rows.length} 文件，合计 ≈${inv.rows.reduce((n, r) => n + r.tokens, 0)} token`);
  }
}
