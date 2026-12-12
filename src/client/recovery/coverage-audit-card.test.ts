/**
 * 覆盖体检卡的**源码级形态守卫**（计划 §3j）。
 *
 * 判据来自 DESIGN.md:418-425：
 *  - 卡头必须留下「收起后仍读得懂的摘要」——状态标记、计数与主操作；
 *  - 固定高度 + 内滚视口的卡**不适用**折叠容器（折叠容器是 flex 项，会把内滚容器从高度链里摘出去）。
 * ⇒ 这张卡**整卡不折叠**：卡头常驻三桶计数 + partial 标记 + 重新体检，明细表自己限高内滚。
 *
 * 为什么只能靠源码守卫：折叠开关是渲染结构，typecheck / 纯函数单测 / bundle 自包含护栏
 * 都看不出「卡头多了一个 FoldToggle」。同为 recovery-panel-layout.test.ts 的写法。
 *
 * 另外钉住三条装配口径（计划 §3s）：
 *  - 装配顺序：runCoverageAudit → buildCoverageSummary → computePageSlice → buildEntryRows → summarizeSkips；
 *  - **翻页只改 offset 再请求**，不在前端按绝对偏移二次切页（服务端已切好一页，
 *    buildEntryRows 缺省 entriesScope:'page' 就是从 0 切）；
 *  - `known:false` 必须显示「未知」，不得退化成 0。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadBundledCss } from '../../../scripts/css-bundle.mjs';

const CARD_PATH = 'src/client/recovery/CoverageAuditCard.tsx';
const PANEL_PATH = 'src/client/recovery/RecoveryPanel.tsx';
const CSS_PATH = 'src/client/config-manager.module.css';

const CARD = readFileSync(CARD_PATH, 'utf8');
const PANEL = readFileSync(PANEL_PATH, 'utf8');
const CSS = loadBundledCss(CSS_PATH);

/**
 * 卡片**组件体**（去掉文件头注释与 import）：顺序类断言只在这个窗口里找，
 * 否则文件头注释里提到的 `summarizeSkips(...)` 会被当成第一处命中。
 */
const CARD_BODY = CARD.slice(CARD.indexOf('export function CoverageAuditCard'));

const HEAD_OPEN = "<div className={css.groupHeader + ' ' + css.coverageHead}>";

/** 卡头那一个 div 的源码窗口（卡头内只有 span 与自闭合组件，首个 `</div>` 就是它自己的收尾） */
function headerBlock(): string {
  const start = CARD.indexOf(HEAD_OPEN);
  assert.ok(start >= 0, '卡片必须用 .groupHeader + .coverageHead 作为卡头容器');
  const end = CARD.indexOf('</div>', start);
  assert.ok(end > start, '找不到卡头的收尾标签');
  return CARD.slice(start, end);
}

test('S8 卡整卡不折叠：卡头无 FoldToggle / Collapse / aria-expanded', () => {
  assert.equal(CARD_BODY.includes('<FoldToggle'), false, '体检卡不得渲染折叠开关（计划 §3j：整卡不可折叠）');
  assert.equal(CARD_BODY.includes('<Collapse'), false, '体检卡不得用折叠容器（会把内滚明细从高度链里摘出去）');
  assert.equal(CARD_BODY.includes('aria-expanded'), false, '体检卡不得有展开/收回语义');
  assert.equal(CARD_BODY.includes('ExpandedBody'), false, '体检卡不得引入折叠体 id');
});

test('S8 卡头常驻：三桶计数 + partial 标记 + 主操作都在卡头里', () => {
  const head = headerBlock();
  assert.ok(head.includes('summary.buckets.map('), '卡头必须逐桶渲染计数（三桶常驻可见）');
  assert.ok(head.includes('summary.partial && <Badge'), 'partial 标记必须在卡头（状态徽章不外移）');
  assert.ok(head.includes("t('coverageAudit.refresh')"), '卡头必须留主操作（重新体检）');
  assert.ok(head.includes('<IconButton'), '主操作走 IconButton（卡头行尾，与其它卡一致）');
  // 计数文案必须由 known 驱动：未知不是 0
  const counter = CARD.slice(CARD.indexOf('const countText ='), CARD.indexOf('const bytesText ='));
  assert.ok(counter.includes('count.known'), '计数文案必须看 known（未知 ≠ 0）');
  assert.ok(counter.includes("t('coverageAudit.unknown')"), '未知必须走 coverageAudit.unknown 字典键');
});

test('S8 装配顺序与分页口径：runCoverageAudit → summary → slice → rows → skips', () => {
  const order = [
    'api.runCoverageAudit(',
    'buildCoverageSummary(',
    'computePageSlice(',
    'buildEntryRows(',
    'summarizeSkips(',
  ].map((needle) => {
    const at = CARD_BODY.indexOf(needle);
    assert.ok(at >= 0, '缺少装配步骤：' + needle);
    return at;
  });
  const sorted = [...order].sort((a, b) => a - b);
  assert.deepEqual(order, sorted, '装配顺序必须是 runCoverageAudit → summary → slice → rows → skips');

  // 翻页只改 offset：两只按钮分别请求上一页/下一页的偏移
  assert.ok(CARD.includes('load(slice.offset - slice.limit)'), '上一页必须只改 offset 重新请求');
  assert.ok(CARD.includes('load(slice.offset + slice.limit)'), '下一页必须只改 offset 重新请求');
  // 入口页固定用视图模型缺省 limit（不是随手数字）
  assert.ok(CARD.includes('const PAGE_LIMIT = DEFAULT_PAGE_LIMIT'), '页大小必须钉在 DEFAULT_PAGE_LIMIT 上');
  // 不在前端二次按绝对偏移切页：没有 entries.slice(...)，且 buildEntryRows 不传 entriesScope
  assert.equal(CARD.includes('.entries.slice('), false, '不得在前端按绝对偏移二次切页（宿主已切好一页）');
  assert.ok(CARD.includes('buildEntryRows(report?.entries, slice)'), 'buildEntryRows 必须用缺省 entriesScope:page');
  // 跳过原因只能是本页口径
  assert.ok(CARD.includes("summarizeSkips(report?.entries, { scope: 'page' })"), '跳过原因统计必须声明 page 口径');
  assert.ok(CARD.includes("t(skips.titleKey)"), '跳过原因标题必须走视图模型给的键（含「仅当前页」）');
  assert.ok(
    CARD.includes('skips.rows.length > 0 || unattributed'),
    '跳过原因块必须也在「只有未标注条数」时出现（否则整页无 skip code 时这块被吞掉）',
  );
  assert.ok(CARD.includes("t(summary.scopeNoteKey)"), '条目级口径说明必须由视图模型给键并渲染');
});

test('S8 并发与卸载：同一时刻一个请求，卸载丢弃迟到响应', () => {
  assert.ok(CARD.includes('if (inFlightRef.current) return'), '必须挡住并发请求（体检不便宜）');
  assert.ok(CARD.includes('aliveRef.current = false'), '卸载必须让迟到响应失效');
  assert.ok(CARD.includes('seqRef.current += 1'), '卸载必须推进请求序号');
  assert.ok(CARD.includes("label={t('coverageAudit.loading')}"), '首次加载给骨架的读屏文案');
});

test('S8 失败口径：业务码走既有字典键，传输错误走 ErrorBanner', () => {
  assert.ok(
    CARD.includes("'audit-budget' ? 'coverageAudit.budget' : 'coverageAudit.error.unreadable'"),
    'audit-budget / audit-unreadable 必须一对一映射到既有字典键（预算撞顶 ≠ 读不到 = 没有结果）',
  );
  assert.ok(CARD.includes('<ErrorBanner'), '传输错误必须走 ErrorBanner（redact + 可操作文案）');
  assert.ok(CARD.includes('setReport(null)'), '失败必须清掉旧报告（不许把上一次数据挂在失败横幅下）');
});

test('S8 挂载位置：空间子视图挂载 DiskUsageCard，健康下钻视图挂载 CoverageAuditCard 与 SessionHealthDialog', () => {
  const spaceView = readFileSync('src/client/environment/EnvironmentSpaceView.tsx', 'utf8');
  assert.ok(spaceView.includes('<DiskUsageCard api={api}'), '空间子视图必须挂载 DiskUsageCard');
  assert.ok(PANEL.includes('<CoverageAuditCard') && PANEL.includes('api={diskApi}'), '健康下钻视图必须挂载 CoverageAuditCard');
  assert.ok(PANEL.includes('<SessionHealthDialog'), '健康下钻视图必须挂载 SessionHealthDialog');
  assert.ok(PANEL.includes("from './CoverageAuditCard.tsx'"), 'RecoveryPanel 必须 import 体检卡');
});

test('S8 样式落位：只进 CSS Modules，复用限高原语，窄窗三计数单列', () => {
  for (const cls of ['.coverageCard', '.coverageHead', '.coverageCounts', '.coverageCount', '.coverageTable', '.coveragePath', '.coverageSkipList', '.coveragePageRow']) {
    assert.ok(CSS.includes(cls + ' {'), '缺少样式类 ' + cls);
  }
  assert.ok(CARD.includes('css.tableScroll'), '明细表必须复用 .tableScroll（限高内滚，计划 §3j）');
  assert.equal(CARD.includes('<style'), false, '不得内联 <style>（样式只进 config-manager.module.css）');
  assert.match(CSS, /@media \(max-width: 420px\) \{[\s\S]{0,300}\.coverageCounts \{[\s\S]{0,120}flex-direction: column;/, '窄窗必须把三桶计数堆成单列');
});
