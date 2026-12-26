#!/usr/bin/env node
// DESIGN.md 结构与格式守卫（零外部新增依赖，复用 js-yaml）。
//
// 设计前提：DESIGN.md 采用 google-labs-code/design.md 的 8 段式骨架
// （Overview → Colors → Typography → Layout → Elevation → Shapes → Components → Do's and Don'ts），
// 同时保留本仓作为 DSH 宿主内嵌插件的运行时 token 约束（禁硬编码 hex 色值 + 体积预算，
// 防止非纯视觉细则与历史台账回流）。
//
// 用法：node scripts/check-design-format.mjs
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as yaml from 'js-yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const CANONICAL_SECTIONS = [
  'Overview',
  'Colors',
  'Typography',
  'Layout',
  'Elevation',
  'Shapes',
  'Components',
  "Do's and Don'ts",
];

/** 必须包含至少一个 ```yaml 代码块且顶层键与小节名匹配的章节 */
export const YAML_REQUIRED_SECTIONS = new Map([
  ['Colors', 'colors'],
  ['Typography', 'typography'],
  ['Layout', 'layout'],
  ['Elevation', 'elevation'],
  ['Shapes', 'shapes'],
]);

export const LIMITS = {
  hardCapBytes: 16 * 1024,
  maxLines: 260,
};

/** 纯函数：只吃文本，便于单测注入 */
export function evaluateDesignText(text) {
  const errors = [];
  const norm = String(text).replace(/\r\n/g, '\n');
  const bytes = Buffer.byteLength(norm, 'utf8');
  const lines = norm.replace(/\n$/, '').split('\n');

  if (lines.length > LIMITS.maxLines) {
    errors.push(
      `DESIGN.md 共 ${lines.length} 行，超过上限 ${LIMITS.maxLines} 行：IA/文案/历史台账请下沉到 docs/ui/`,
    );
  }

  if (bytes > LIMITS.hardCapBytes) {
    errors.push(
      `DESIGN.md ${bytes} B 超过硬上限 ${LIMITS.hardCapBytes} B：请精简散文并下沉细则到 docs/ui/`,
    );
  }

  const seenSections = [];
  const sectionYamlBlocks = new Map();
  let currentSection = null;
  let inFence = false;
  let fenceLang = '';
  let fenceLines = [];
  let fenceStartLine = 0;

  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const fenceMatch = /^```\s*([A-Za-z0-9_-]*)\s*$/.exec(line);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceLang = fenceMatch[1].toLowerCase();
        fenceLines = [];
        fenceStartLine = lineNo;
      } else {
        if (fenceLang === 'yaml' || fenceLang === 'yml') {
          const rawYaml = fenceLines.join('\n');
          let parsed;
          try {
            parsed = yaml.load(rawYaml);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            errors.push(`DESIGN.md:${fenceStartLine} YAML 代码块解析失败：${msg}`);
          }
          if (parsed !== undefined) {
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
              errors.push(`DESIGN.md:${fenceStartLine} YAML 代码块顶层必须是键值映射对象`);
            } else if (currentSection) {
              const list = sectionYamlBlocks.get(currentSection) ?? [];
              list.push({ line: fenceStartLine, data: parsed });
              sectionYamlBlocks.set(currentSection, list);
            }
          }
        }
        inFence = false;
        fenceLang = '';
        fenceLines = [];
      }
      return;
    }

    if (inFence) {
      fenceLines.push(line);
      if ((fenceLang === 'yaml' || fenceLang === 'yml') && currentSection === 'Colors') {
        const hexMatch = /#[0-9a-fA-F]{3,8}\b/.exec(line.replace(/(?:^|\s)#.*$/, ''));
        if (hexMatch) {
          errors.push(
            `DESIGN.md:${lineNo} Colors YAML 禁止硬编码十六进制色值「${hexMatch[0]}」，必须消费 --dsw-* token`,
          );
        }
      }
      return;
    }

    const h2 = /^##\s+(.+?)\s*$/.exec(line);
    if (h2) {
      const title = h2[1];
      if (!CANONICAL_SECTIONS.includes(title)) {
        errors.push(
          `DESIGN.md:${lineNo} 未授权的顶级章节「## ${title}」，只允许：${CANONICAL_SECTIONS.join(' / ')}`,
        );
      } else if (seenSections.includes(title)) {
        errors.push(`DESIGN.md:${lineNo} 重复章节「## ${title}」`);
      } else {
        seenSections.push(title);
      }
      currentSection = title;
      return;
    }

    if (currentSection === 'Colors') {
      const hexMatch = /#[0-9a-fA-F]{3,8}\b/.exec(line);
      if (hexMatch) {
        errors.push(
          `DESIGN.md:${lineNo} Colors 章节禁止硬编码十六进制色值「${hexMatch[0]}」，必须消费 --dsw-* / --cm-*`,
        );
      }
    }
  });

  if (inFence) {
    errors.push(`DESIGN.md:${fenceStartLine} 代码围栏未闭合`);
  }

  for (const required of CANONICAL_SECTIONS) {
    if (!seenSections.includes(required)) {
      errors.push(`DESIGN.md 缺少必需章节「## ${required}」`);
    }
  }

  // 校验章节顺序必须严格匹配 CANONICAL_SECTIONS
  const expectedOrder = CANONICAL_SECTIONS.filter((s) => seenSections.includes(s));
  for (let i = 0; i < seenSections.length; i += 1) {
    if (seenSections[i] !== expectedOrder[i]) {
      errors.push(
        `DESIGN.md 章节顺序错误：第 ${i + 1} 节应为「## ${expectedOrder[i]}」，实际为「## ${seenSections[i]}」`,
      );
      break;
    }
  }

  // 校验必须携带 YAML token 块的章节
  for (const [sec, expectedKey] of YAML_REQUIRED_SECTIONS.entries()) {
    if (!seenSections.includes(sec)) continue;
    const blocks = sectionYamlBlocks.get(sec) ?? [];
    if (blocks.length === 0) {
      errors.push(`DESIGN.md 章节「## ${sec}」必须包含至少一个 \`\`\`yaml token 块`);
      continue;
    }
    const hasKey = blocks.some((b) => Object.prototype.hasOwnProperty.call(b.data, expectedKey));
    if (!hasKey) {
      errors.push(
        `DESIGN.md 章节「## ${sec}」的 YAML 块缺少顶层键「${expectedKey}:」`,
      );
    }
  }

  return { bytes, lines: lines.length, seenSections, errors };
}

export function checkDesignDoc() {
  const filePath = join(ROOT, 'DESIGN.md');
  const text = readFileSync(filePath, 'utf8');
  return evaluateDesignText(text);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const r = checkDesignDoc();
  if (r.errors.length > 0) {
    console.error(`[design-format] FAIL (${r.bytes} B, ${r.lines} 行):`);
    for (const e of r.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(
    `[design-format] OK (${r.bytes} B / ${LIMITS.hardCapBytes} B, ${r.lines} / ${LIMITS.maxLines} 行, 8/8 标准章节)`,
  );
}
