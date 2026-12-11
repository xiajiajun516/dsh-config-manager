/**
 * 弹窗布局守卫（2026-12-11 弹窗尺寸档位统一）。
 *
 * 实测问题：弹窗尺寸散落在调用点 —— `cardStyle` 内联宽高 4 处（3 处同为 640 / 85vh）、
 * `Modal.Body` 内联 `maxHeight` 8 处（56 / 60 / 65 / 66 / 70vh 五种值），
 * 而 `.dialogBodyScroll` 又把正文写死在 460px：卡片还有余量时正文就开始内滚、下方留白。
 * 标题行左右内边距 14px 与正文 16px 不齐。
 *
 * 判据：尺寸只走 `<Modal size>` 三档（sm / md / lg，`data-size` 驱动 CSS）；正文高度由卡片
 * `max-height` 决定（flex 填满），调用点不得再写宽高；标题、正文、底栏左右内边距同一档。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadBundledCss } from '../../../../scripts/css-bundle.mjs';

const CLIENT_DIR = 'src/client';
const CSS = loadBundledCss('src/client/config-manager.module.css').replace(/\/\*[\s\S]*?\*\//g, '');

function collectTsx(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...collectTsx(full));
    else if (name.endsWith('.tsx')) out.push(full);
  }
  return out;
}

/** 去掉注释，避免说明文字里的示例触发判据。 */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 取某个选择器（精确匹配）的声明块；找不到返回 null。 */
function ruleBody(selector: string): string | null {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp('(^|\\n|\\})\\s*' + escaped + '\\s*\\{([^}]*)\\}').exec(CSS);
  return m === null ? null : (m[2] ?? null);
}

/** 从 `padding` 简写里取左右内边距（支持 1~4 值）。 */
function horizontalPadding(body: string): string {
  const m = /(?:^|;|\s)padding:\s*([^;]+);/.exec(body);
  assert.ok(m?.[1] !== undefined, '缺少 padding 声明：' + body);
  const parts = m[1].trim().split(/\s+/);
  return (parts.length === 1 ? parts[0] : parts[1]) ?? '';
}

const SOURCES = collectTsx(CLIENT_DIR).map((file) => ({ file, src: stripComments(readFileSync(file, 'utf8')) }));

test('调用点不得再写弹窗宽高：无 cardStyle / wide，Modal.Body 不带内联 maxHeight', () => {
  const bad: string[] = [];
  for (const { file, src } of SOURCES) {
    if (/\bcardStyle\s*=/.test(src)) bad.push(file + ' 使用了 cardStyle');
    if (/\bdialogWide\b/.test(src)) bad.push(file + ' 引用了已删除的 dialogWide');
    for (const m of src.matchAll(/<Modal(?![.\w])(?:=>|[^>])*>/g)) {
      if (/\swide(\s|=|>|$)/.test(m[0])) bad.push(file + ' 的 <Modal> 仍传 wide');
    }
    for (const m of src.matchAll(/<Modal\.Body(?:=>|[^>])*>/g)) {
      if (/maxHeight/.test(m[0])) bad.push(file + ' 的 Modal.Body 写了内联 maxHeight');
    }
  }
  assert.deepEqual(bad, []);
});

test('size 只取 sm / md / lg 三档', () => {
  const bad: string[] = [];
  for (const { file, src } of SOURCES) {
    for (const m of src.matchAll(/<Modal(?![.\w])(?:=>|[^>])*?\ssize=(?:"([^"]*)"|\{([^}]*)\})/g)) {
      const value = m[1] ?? m[2] ?? '';
      if (!['sm', 'md', 'lg'].includes(value)) bad.push(file + ' size=' + value);
    }
  }
  assert.deepEqual(bad, []);
});

test('Modal 以 data-size 驱动尺寸，默认 md', () => {
  const modal = readFileSync('src/client/common/primitives/Modal.tsx', 'utf8');
  assert.match(modal, /size\?: ModalSize/);
  assert.match(modal, /data-size=\{size\}/);
  assert.match(modal, /size = 'md'/);
});

test('三档尺寸都有 CSS，lg 宽于 md 宽于 sm', () => {
  const widthOf = (body: string | null): number => {
    assert.ok(body !== null);
    const m = /width:\s*min\((\d+)px/.exec(body);
    assert.ok(m !== null, '尺寸档必须用 min(<px>, …) 收口：' + body);
    return Number(m[1]);
  };
  const md = widthOf(ruleBody('.dialogCard'));
  const sm = widthOf(ruleBody(".dialogCard[data-size='sm']"));
  const lg = widthOf(ruleBody(".dialogCard[data-size='lg']"));
  assert.ok(sm < md && md < lg, `sm(${sm}) < md(${md}) < lg(${lg})`);
});

test('正文高度跟随卡片：.dialogBodyScroll 不得再写死 max-height', () => {
  const body = ruleBody('.dialogBodyScroll');
  assert.ok(body !== null);
  assert.doesNotMatch(body, /max-height/);
  const base = ruleBody('.dialogBody');
  assert.ok(base !== null);
  assert.match(base, /flex:\s*1 1 auto/);
  assert.match(base, /min-height:\s*0/);
});

test('标题行、独立标题、正文、底栏的左右内边距一致', () => {
  const values = ['.dialogHeader', '.dialogHeaderRow', '.dialogBody', '.dialogFooter'].map((sel) => {
    const body = ruleBody(sel);
    assert.ok(body !== null, '找不到 ' + sel);
    return horizontalPadding(body);
  });
  assert.equal(new Set(values).size, 1, '左右内边距：' + values.join(' / '));
});

test('确认弹窗的说明与附加控件按统一纵向间距排布', () => {
  const confirm = readFileSync('src/client/common/primitives/ConfirmDialog.tsx', 'utf8');
  assert.match(confirm, /className=\{css\.confirmStack\}/);
  const stack = ruleBody('.confirmStack');
  assert.ok(stack !== null);
  assert.match(stack, /flex-direction:\s*column/);
  assert.match(stack, /gap:/);
});
