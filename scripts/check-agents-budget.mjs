#!/usr/bin/env node
// AGENTS.md 结构与预算 lint 守卫（零依赖、本地 check:all + npm test + CI 同源）。
// 设计前提：AGENTS.md 只放跨模块硬判据与域路由表；单域细则放 docs/architecture/*-rules.md；
// 真机证据/量化数据/复现脚本放 docs/evidence/<域>.md。
// 越界或结构失范即 exit 1（CI 红），并在输出里点名行号与建议落点。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_SECTIONS = [
  '全局红线与验证',
  '安全不变量',
  '架构与代码基线',
  '域规则与文档路由',
];

export const LIMITS = {
  hardCapBytes: 12 * 1024,
  warnBytes: 10 * 1024,
  maxLineBytes: 320,
  maxBulletsPerSection: 14,
  maxTotalBullets: 36,
  maxSemicolonsPerBullet: 2,
};

/** 纯函数：只吃文本与「路径是否存在」判定，便于单测注入 */
export function evaluateAgentsText(text, pathExists = () => true) {
  const errors = [];
  const warnings = [];
  const norm = String(text).replace(/\r\n/g, '\n');
  const bytes = Buffer.byteLength(norm, 'utf8');

  if (bytes > LIMITS.hardCapBytes) {
    errors.push(
      `AGENTS.md ${bytes} B 超过硬上限 ${LIMITS.hardCapBytes} B：把单域细则下沉到 docs/architecture/*-rules.md，证据搬到 docs/evidence/<域>.md`,
    );
  } else if (bytes > LIMITS.warnBytes) {
    warnings.push(`AGENTS.md ${bytes} B 已过警戒线 ${LIMITS.warnBytes} B（离硬上限很近）`);
  }

  const allowedSet = new Set(ALLOWED_SECTIONS);
  const seenSections = new Set();
  const bulletCounts = new Map();
  let currentSection = null;
  let totalBullets = 0;

  norm.split('\n').forEach((line, i) => {
    const lineNo = i + 1;
    const b = Buffer.byteLength(line, 'utf8');
    if (b > LIMITS.maxLineBytes) {
      errors.push(
        `AGENTS.md:${lineNo} 单行 ${b} B > ${LIMITS.maxLineBytes} B（过长，疑似把证据或多项细则硬塞进一行）`,
      );
    }

    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2) {
      const title = h2[1];
      if (!allowedSet.has(title)) {
        errors.push(
          `AGENTS.md:${lineNo} 未授权的顶级章节「${title}」（允许：${ALLOWED_SECTIONS.join(' / ')}；单域规则请放 docs/architecture/*-rules.md）`,
        );
      } else if (seenSections.has(title)) {
        errors.push(`AGENTS.md:${lineNo} 重复的顶级章节「${title}」`);
      } else {
        seenSections.add(title);
      }
      currentSection = title;
      bulletCounts.set(title, bulletCounts.get(title) ?? 0);
      return;
    }

    const subHeading = /^#{3,6}\s+(.+?)\s*$/.exec(line);
    if (subHeading) {
      errors.push(
        `AGENTS.md:${lineNo} 禁止新增子章节「${subHeading[1]}」：单域细则请下沉到 docs/architecture/*-rules.md`,
      );
      return;
    }

    if (/^-\s+/.test(line)) {
      totalBullets += 1;
      if (!currentSection) {
        errors.push(`AGENTS.md:${lineNo} 列表项不在任何 ## 章节下`);
      } else {
        bulletCounts.set(currentSection, (bulletCounts.get(currentSection) ?? 0) + 1);
      }

      const stripped = line.replace(/`[^`]*`/g, '');
      const semicolons = (stripped.match(/[；;]/g) ?? []).length;
      if (semicolons > LIMITS.maxSemicolonsPerBullet) {
        errors.push(
          `AGENTS.md:${lineNo} 单条规则含 ${semicolons} 个分号（上限 ${LIMITS.maxSemicolonsPerBullet}），疑似电报体硬拼多条规则，请拆条或下沉到域规则文档`,
        );
      }
    }
  });

  for (const required of ALLOWED_SECTIONS) {
    if (!seenSections.has(required)) {
      errors.push(`AGENTS.md 缺少必需章节「## ${required}」`);
    }
  }

  for (const [sec, count] of bulletCounts.entries()) {
    if (count > LIMITS.maxBulletsPerSection) {
      errors.push(
        `AGENTS.md 章节「## ${sec}」共 ${count} 条，超过上限 ${LIMITS.maxBulletsPerSection} 条（请将单域细则迁入 docs/architecture/*-rules.md）`,
      );
    }
  }

  if (totalBullets > LIMITS.maxTotalBullets) {
    errors.push(
      `AGENTS.md 总规则条数 ${totalBullets} 超过上限 ${LIMITS.maxTotalBullets} 条（请保持主文件只留跨模块硬判据）`,
    );
  }

  const refs = new Set([...norm.matchAll(/`(docs\/[A-Za-z0-9._\-/]+\.md)`/g)].map((m) => m[1]));
  for (const r of refs) {
    if (!pathExists(r)) errors.push(`AGENTS.md 指针指向不存在的文件：${r}`);
  }

  return { bytes, totalBullets, errors, warnings, refs: [...refs] };
}

export function checkAgentsDoc(root = resolve(dirname(fileURLToPath(import.meta.url)), '..')) {
  const text = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  const res = evaluateAgentsText(text, (rel) => existsSync(join(root, rel)));
  const errors = [...res.errors];

  const archDir = join(root, 'docs/architecture');
  if (existsSync(archDir)) {
    const refSet = new Set(res.refs);
    for (const f of readdirSync(archDir).filter((f) => f.endsWith('-rules.md'))) {
      const rel = `docs/architecture/${f}`;
      if (!refSet.has(rel)) {
        errors.push(`域规则文件 ${rel} 未登记到 AGENTS.md「域规则与文档路由」表`);
      }
    }
  }

  const lessonsDir = join(root, 'docs/evidence');
  const indexFile = join(lessonsDir, 'README.md');
  if (!existsSync(indexFile)) {
    errors.push('缺少 docs/evidence/README.md（域索引）');
  } else {
    const index = readFileSync(indexFile, 'utf8');
    for (const f of readdirSync(lessonsDir).filter((f) => f.endsWith('.md') && f !== 'README.md')) {
      if (!index.includes(f)) errors.push(`docs/evidence/${f} 未登记进 docs/evidence/README.md 索引`);
    }
  }
  return { ...res, errors, lessonsDir };
}

const invokedDirectly =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const r = checkAgentsDoc();
  for (const w of r.warnings) console.warn('warn  ' + w);
  for (const e of r.errors) console.error('error ' + e);
  console.log(
    `AGENTS.md ${r.bytes} B / 硬上限 ${LIMITS.hardCapBytes} B；条数 ${r.totalBullets} / ${LIMITS.maxTotalBullets}；指针 ${r.refs.length} 条；` +
      (r.errors.length ? `${r.errors.length} error` : 'OK'),
  );
  process.exit(r.errors.length ? 1 : 0);
}
