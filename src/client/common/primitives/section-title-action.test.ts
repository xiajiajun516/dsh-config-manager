/**
 * SectionTitle 的 `action` 槽守卫（W5，2026-11-14；2026-12-13 跟改到统一骨架）。
 *
 * 为什么需要这条：卡头要「标题 + 右侧动作」时，最省事的写法是调用方自己再拼一行
 * （历史上叫过 .recoveryHead 之类），于是同一页出现两套标题行 —— 字号、间距、图标基线各一套，
 * 下次改标题样式时只改到一半。口径固定为：需要标题行右侧动作时**只传 `action`**，
 * 由 SectionTitle 复用 .sectionTitleRow 的 flex 与 .statusSpacer 推尾，不新造容器类。
 *
 * 第二条判据是**纯增量**：不传 `action` 时 DOM 必须与旧版逐字一致（21 处既有调用点不受影响），
 * 所以分支必须是 `action !== undefined && …` 的条件渲染，不能无条件插一个空 `<span>`/占位节点。
 *
 * 第三条是需求级：恢复页唯一的重新拉取入口就在这个槽上 —— 它要是被顺手删掉，面板就退回
 * 「只能切页/刷新浏览器才能更新」，而那次改动的 diff 看起来很干净。
 *
 * 2026-12-13 跟改（`dab9043d` 页面骨架统一）：恢复页不再是自带标题行的子视图 —— 它是环境页
 * 「健康」子视图的正文，标题行由 `PageHeader` / `SectionCard`（`src/client/common/layout/`）提供，
 * 而这两个组件**内部**就是把 `actions` 透传给 SectionTitle 的 `action` 槽。所以：
 *   - 判据 1（槽本身）不动，仍钉在 ui.tsx 的 SectionTitle 上；
 *   - 判据 2（谁在用这个槽）从「RecoveryPanel 里出现 SectionTitle」改成「恢复页必须用骨架组件，
 *     且动作走它们的 actions 槽」—— 直接写死 `SectionTitle` 会逼着页面逆重构回两套标题行；
 *   - 判据 3（刷新入口不许消失）**加强**：不再只查「有没有 SectionTitle」，而是查
 *     ① 健康态状态条里有一枚真的接线到 `refreshAll` 的刷新图标按钮、文案走字典键；
 *     ② `refreshAll` 真的把四路数据（主状态 / 覆盖面 / 会话 / 回滚台账）都重拉；
 *     ③ 四个下钻页头都把动作接进 PageHeader 的 actions 槽。
 *     末尾还有一条**反自检**：把刷新接成空操作 / 少一路重拉 / 自建标题行，必须都被抓住。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const UI_PATH = 'src/client/common/primitives/ui.tsx';
const RECOVERY_PATH = 'src/client/recovery/RecoveryPanel.tsx';
const LAYOUT_BARREL = 'src/client/common/layout/index.ts';
const PAGE_HEADER_PATH = 'src/client/common/layout/PageHeader.tsx';
const SECTION_CARD_PATH = 'src/client/common/layout/SectionCard.tsx';

/** 截出 SectionTitle 的函数体（到下一个顶层 `function` / `export function` 为止）。 */
function sectionTitleBody(): string {
  const src = readFileSync(UI_PATH, 'utf8');
  const at = src.indexOf('export function SectionTitle(');
  assert.ok(at >= 0, UI_PATH + ' 里找不到 SectionTitle');
  const next = src.slice(at + 1).search(/\n(export )?function /);
  return next < 0 ? src.slice(at) : src.slice(at, at + 1 + next);
}

test('action 槽：props 可选、条件渲染、用共享 statusSpacer 推尾（不新造容器类）', () => {
  const src = readFileSync(UI_PATH, 'utf8')
  const body = sectionTitleBody();

  // 属性声明在 SectionTitleProps（函数体外），所以对整文件断言类型；渲染分支对函数体断言。
  assert.match(src, /\n  action\?: ReactNode\n/,
    'SectionTitleProps 必须声明可选的 action（不传即旧行为）')

  assert.match(body, /\{action !== undefined && \(\s*<>\s*<span className=\{css\.statusSpacer\} \/>\s*\{action\}\s*<\/>\s*\)\}/,
    'action 必须是条件渲染，且先渲共享的 statusSpacer 再渲 action（纯增量：不传时 DOM 逐字不变）')

  // 位置：动作必须在 .sectionTitleRow 内、标题 <h3> 之后 —— 放 subtitle 之后会另起一行
  // （视觉上回到两套标题行）。2026-11-14 起没有 info 槽（ⓘ 下线），标题行里只有标题与动作。
  const rowAt = body.indexOf('css.sectionTitleRow');
  const titleAt = body.indexOf('<h3');
  const actionAt = body.indexOf('{action !== undefined');
  const subtitleAt = body.indexOf('{subtitle !== undefined');
  assert.ok(rowAt >= 0 && titleAt > rowAt && actionAt > titleAt && subtitleAt > actionAt,
    'action 必须渲染在 .sectionTitleRow 内、<h3> 之后、subtitle 之前（不得另起一行）')
})

/* ------------------------------------------------------------------ 统一骨架 */

/**
 * `common/layout/index.ts` 的真实导出面：守卫指向组件真身，不写死名字 ——
 * 骨架若被改名/替换，这里读出的是新名字，守卫跟着新契约走（而不是假装旧名字还在）。
 */
function layoutComponentNames(): string[] {
  const barrel = readFileSync(LAYOUT_BARREL, 'utf8');
  const names: string[] = [];
  const re = /export \{ (\w+) \} from '\.\/\w+\.tsx'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(barrel)) !== null) names.push(m[1] ?? '');
  return names;
}

/** 从 `openIdx` 处的 `<div` 起，截出配平到 `</div>` 的整块（源码里没有跨行标签技巧，够用）。 */
function divBlock(src: string, openIdx: number): string {
  const re = /<div\b|<\/div>/g;
  re.lastIndex = openIdx;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    if (m[0] === '</div>') {
      depth -= 1;
      if (depth === 0) return src.slice(openIdx, m.index + m[0].length);
    } else {
      depth += 1;
    }
  }
  throw new Error('未闭合的 <div>');
}

/**
 * 恢复页骨架与「刷新入口」的判据。返回违规清单（空数组 = 通过）。
 *
 * 返回清单而不是直接 assert，是为了末尾那条反自检能对**被改坏的源码**跑同一套判据 ——
 * 否则守卫可以慢慢退化成永远绿灯而没人知道。
 */
function auditRecoveryEntry(src: string): string[] {
  const problems: string[] = [];

  // ① 骨架真身：标题行只准来自 common/layout，且必须真的被用上。
  const names = layoutComponentNames();
  for (const required of ['PageHeader', 'SectionCard']) {
    if (!names.includes(required)) {
      problems.push(`${LAYOUT_BARREL} 不再导出 ${required}（骨架没了，标题行会退回各页手写）`);
    }
  }
  const fromAt = src.indexOf("from '../common/layout/index.ts'");
  const importStmt = fromAt < 0 ? '' : src.slice(src.lastIndexOf('import', fromAt), fromAt);
  if (fromAt < 0) problems.push(`${RECOVERY_PATH} 不再从 ${LAYOUT_BARREL} 取骨架组件`);
  for (const required of ['PageHeader', 'SectionCard']) {
    if (!new RegExp('\\b' + required + '\\b').test(importStmt)) {
      problems.push(`恢复页必须从 ${LAYOUT_BARREL} 导入 ${required}`);
    }
    if (!src.includes('<' + required)) {
      problems.push(`恢复页必须真的渲染 <${required}>（标题行只准来自骨架）`);
    }
  }

  // ② 不得自建卡头：页面自己渲标题标签或裸用 SectionTitle，就是第二套标题行。
  if (/<h[1-6][\s>]/.test(src)) {
    problems.push('恢复页不得自己渲染 <h1-6>：标题行只能由 PageHeader / SectionCard 提供');
  }
  if (/<SectionTitle[\s/>]/.test(src)) {
    problems.push('恢复页不得裸用 <SectionTitle>：卡头走 SectionCard、页头走 PageHeader');
  }

  // ③ 下钻页头：动作必须走 PageHeader 的 actions 槽（SectionTitle.action 的继任者）。
  const header = /<PageHeader\b[\s\S]*?\/>/.exec(src);
  if (header === null) {
    problems.push('下钻视图必须用 <PageHeader>（统一页头）');
  } else if (!/actions=\{/.test(header[0])) {
    problems.push('下钻页头的动作必须走 PageHeader 的 actions 槽（别在正文里另起一行按钮）');
  }
  const drillFrom = src.indexOf('const drillActions');
  const drillTo = drillFrom < 0 ? -1 : src.indexOf('\n    return (', drillFrom);
  const drillBlock = drillFrom < 0 || drillTo < 0 ? '' : src.slice(drillFrom, drillTo);
  if (drillBlock === '') {
    problems.push('找不到 drillActions（四个下钻页的页头动作）');
  } else {
    if (!drillBlock.includes('<RefreshIcon')) {
      problems.push('下钻页头必须带刷新图标（RefreshIcon）：下钻后要能重新拉数');
    }
    const wired = (drillBlock.match(/onClick=/g) ?? []).length;
    if (wired < 4) {
      problems.push(`drillActions 里只有 ${wired} 处可点动作：四个下钻页的页头都必须有真实动作`);
    }
  }

  // ④ 总览（2×2 健康视图）的刷新入口：必须在页面首屏直接可见、且真的接线。
  const barAt = src.indexOf('css.envHealthStatusBar');
  if (barAt < 0) {
    problems.push('健康态状态条（css.envHealthStatusBar）不见了：总览的刷新入口随之消失');
  } else {
    let bar = '';
    try {
      bar = divBlock(src, src.lastIndexOf('<div', barAt));
    } catch {
      problems.push('健康态状态条的 JSX 块无法配平（结构被改坏了）');
    }
    if (bar !== '') {
      if (!bar.includes('<RefreshIcon')) problems.push('健康态状态条缺刷新图标（RefreshIcon）');
      if (!bar.includes('onClick={refreshAll}')) problems.push('状态条刷新按钮没接到 refreshAll（点了不重拉）');
      if (!/t\(\s*'recovery\.refresh'\s*\)/.test(bar)) {
        problems.push('刷新文案必须走字典键 recovery.refresh（不得硬编码文案）');
      }
    }
  }

  // ⑤ refreshAll 必须真的重拉四路数据 —— 少接一路，刷新后那半边就是旧数据。
  const fnAt = src.indexOf('const refreshAll = (): void => {');
  if (fnAt < 0) {
    problems.push('缺少 refreshAll（恢复页的总刷新入口）');
  } else {
    const end = src.indexOf('\n  }', fnAt);
    const body = end < 0 ? src.slice(fnAt) : src.slice(fnAt, end);
    for (const call of ['load()', 'loadCoverage(true)', 'loadSessions(true)', 'rollbackCtrl.load(']) {
      if (!body.includes(call)) problems.push(`refreshAll 少了 ${call}：刷新后该路数据不会更新`);
    }
  }

  return problems;
}

test('恢复页（P-05）刷新入口挂在统一骨架的动作槽上，且不得自建卡头', () => {
  const src = readFileSync(RECOVERY_PATH, 'utf8');
  const problems = auditRecoveryEntry(src);
  assert.equal(problems.length, 0, '恢复页骨架 / 刷新入口不满足：\n  - ' + problems.join('\n  - '));
})

test('骨架的动作槽 = SectionTitle 的 action 槽（PageHeader / SectionCard 只做透传）', () => {
  const card = readFileSync(SECTION_CARD_PATH, 'utf8');
  assert.match(card, /<SectionTitle[^>]*action=\{actions\}/,
    'SectionCard 必须把 actions 透传给 SectionTitle 的 action 槽（否则「统一骨架的动作槽」是另造的一套）');

  const header = readFileSync(PAGE_HEADER_PATH, 'utf8');
  assert.match(header, /\{hasActions && <span className=\{css\.statusSpacer\} \/>\}/,
    'PageHeader 有动作时必须自己推右（调用方不要再塞 statusSpacer）');
  assert.match(header, /\n      \{actions\}\n/, 'PageHeader 必须把 actions 渲在标题之后');
})

test('反自检：刷新被接成空操作 / 少一路重拉 / 自建标题行，都必须红', () => {
  const src = readFileSync(RECOVERY_PATH, 'utf8');
  assert.equal(auditRecoveryEntry(src).length, 0, '基线自身必须先干净，否则反自检没有意义');

  const mutations: Array<[string, string]> = [
    ['总览刷新接成空操作', src.replace('onClick={refreshAll}', 'onClick={() => { void 0 }}')],
    ['refreshAll 少一路重拉', src.replace('    load()\n', '')],
    ['恢复页自建标题行', src.replace('<PageHeader', '<h3')],
  ];
  for (const [label, mutated] of mutations) {
    assert.notEqual(mutated, src, `反自检用例「${label}」没改到源码：锚点失效，该用例已失效`);
    assert.ok(auditRecoveryEntry(mutated).length > 0,
      `反自检用例「${label}」未被判据抓住 —— 守卫已退化成永远绿灯`);
  }
})
