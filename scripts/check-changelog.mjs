import fs from 'node:fs';
import path from 'node:path';

const changelogPath = path.resolve('CHANGELOG.md');
const content = fs.readFileSync(changelogPath, 'utf8');
const lines = content.split(/\r?\n/);

const unreleasedIdx = lines.findIndex((line) => /^## \[Unreleased\]\s*$/.test(line));
if (unreleasedIdx === -1) {
  console.error('CHANGELOG.md 缺少 `## [Unreleased]` 段落。');
  process.exit(1);
}

let endIdx = lines.length;
for (let i = unreleasedIdx + 1; i < lines.length; i += 1) {
  if (/^## \[/.test(lines[i])) {
    endIdx = i;
    break;
  }
}

const section = lines.slice(unreleasedIdx + 1, endIdx);
const errors = [];
const forbiddenRe = /(src\/|tests\/|\.test\.|\.ts\b|G-[0-9]|NOT VERIFIED)/;

let zhCount = 0;
let enCount = 0;
let currentHeading = null;
let headingHasItem = false;

for (let i = 0; i < section.length; i += 1) {
  const line = section[i];
  const lineNo = unreleasedIdx + 2 + i;
  if (/^### /.test(line)) {
    if (currentHeading && !headingHasItem) {
      errors.push(`L${currentHeading.lineNo}: 空分组标题 ${currentHeading.text}（无内容时不应保留）`);
    }
    currentHeading = { lineNo, text: line };
    headingHasItem = false;
  } else if (/^- \*\*/.test(line)) {
    zhCount += 1;
    headingHasItem = true;
    if (forbiddenRe.test(line)) {
      errors.push(`L${lineNo}: 条目包含禁止的技术细节或内部代号 -> ${line}`);
    }
  } else if (/^  \*\*/.test(line)) {
    enCount += 1;
  }
}

if (currentHeading && !headingHasItem) {
  errors.push(`L${currentHeading.lineNo}: 空分组标题 ${currentHeading.text}（无内容时不应保留）`);
}

if (zhCount !== enCount) {
  errors.push(`[Unreleased] 中英条目不配平：中文 ${zhCount} 条，英文续行 ${enCount} 条`);
}

if (errors.length > 0) {
  console.error('CHANGELOG [Unreleased] 校验失败：');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}

console.log(`check-changelog OK ([Unreleased] ${zhCount} entries)`);
