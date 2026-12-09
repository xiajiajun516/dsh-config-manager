/**
 * 文件体量棘轮（只许降，不许涨）。
 *
 * 为什么需要：巨型文件让「改一处要读多少」和 merge 冲突成本线性上升，
 * 但一次性拆分风险高。这里先把每个大文件的**当前行数**钉成上限 ——
 * 谁再往这些文件里加代码，测试就红，被迫先想「这点逻辑该放这吗」。
 *
 * 2026-12-09 阶段 6 CSS 拆分（W174 Step C）：
 *   样式从 1 个 9115 行的聚合层拆成 13 个 module.css。棘轮跟着换形态：
 *   ① 单文件上限从 CEILINGS 挪到独立的 CSS_CEILINGS（每个 module 一条，**含小分片**）
 *   ② 新增 **总行数上限** —— 拆完不能变成「每个文件都不超、加起来超了」
 *   ③ 新增「src/client 下每个 *.module.css 都必须登记」—— 新开分片不许绕开棘轮
 *
 * 规则：
 * - 拆小了就把这里的天花板一起下调（棘轮只往下走）。
 * - 真要上调，必须同时写清理由与拆解计划，并在 `docs/known-issues/tech-debt.md` 记一笔。
 * - 新文件超过 1400 行也要登记进来（否则它会绕开棘轮继续长）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** 路径 → 行数上限（当前实测值，只许下调）。
 *
 *  `src/client/config-manager.module.css` 已移出本表（进 CSS_CEILINGS）：
 *  拆分完成后它会整体删除，届时那条登记也一起删。 */
const CEILINGS: Record<string, number> = {
  // 9239 → 9231（2026-12-08，DS-S2 分节重排）：只改注释与锚点、未动任何声明块 ——
  // 文件头索引 16 行压到 11 行、两处多行节头各压 1 行，净 −8；棘轮只许下调，同轮跟随。
  // 9231 → 9124（2026-12-08，DS-S2 删孤岛类）：删掉 16 个「代码零引用 + DESIGN.md 零描述」
  // 的遗留类（16 条规则 / 91 行 + 尾随空行合计 −107），同步下调上限 —— 这是棘轮正向工作的证明：
  // 清理让上限跟着降，而不是给人腾出继续长的空间。
  // 9124 → 9115（2026-12-09）：15 个 `merge*` / `settingsTab*` 死类随合并面板下线一并删除
  // （`85b3e2fc`，DESIGN.md:1087-1092 有记账），同轮把上限降到实测值。
  // 另有 15 个孤儿类的历史见 docs/plans/2026-12-08-ui-rebuild/css-budget.md。
  // 本文件的口径（9115）随阶段 6 拆分移入 CSS_CEILINGS：拆分后它是待删除的聚合层，
  // 由 CSS_CEILINGS / CSS_TOTAL_CEILING 一起守（总行数上限已经包含了它，删掉后自然下降）。

  // 1368 → 1402（2026-11-29，审计 AU-2）：带根 ref 的快照/回滚必须走「按根换门面」的解析，
  // `fileTargetFor` 改用新的 resolveFileTargetWithFs（含 import 展开成多行、一行 try 内的两次取值）；
  // 是真缺陷（@$/… 的 ref 原先会读到系统 home 下同名路径、快照等于没备）的修复本体，不是新功能。
  // 降回 1400 的拆解口径：`fileTargetFor` / `fileFp` 可整体下沉到 core/file-target.ts（留后续票）。
  'src/core/analyzer.ts': 1402,  'src/core/rollback/rollback-point.ts': 5980,
  // 4389 → 4135（2026-11-04）：调度/心跳/缓存清理下沉到 src/core/host-schedulers/，
  // parseSyncBody 家族下沉 route-support.ts；理由与残留见 tech-debt #23。
  // 4135 → 4128（2026-11-07）：环境锁装配（含失败留痕回调）下沉到 core/env-lock-lifecycle.ts 的
  // createHostMutationLock()，降回棘轮之内，不占新额度。
  // 4128 → 3811（2026-11-21，P1-P4）：工作区/会话存储门面下沉到
  // src/core/host-workspace-facade.ts（DshWorkspaceFacade）、会话存储形状工具下沉到
  // src/core/host-session-shapes.ts、readService 下沉到 src/core/host-service.ts。
  // 3811 → 3806（2026-11-21，G5）：预览富化与活跃时间这两段「调适配器钩子 + 兜失败」的逻辑
  // 下沉到 src/core/unit-enrichment.ts，路由只留两行调用。
  // 3806 → 3796（2026-11-21，导入侧附件）：计划项的「会话标题 + 子代理父子链接」合并到
  // src/core/session-meta.ts 的 annotateSessionsPlanItems()，路由只留一行调用。
  'src/index.ts': 3796,
  // 2213 → 2209（2026-11-14，同步缺陷 P2）：待裁决的纯状态写入下沉到 src/sync/pending-merge.ts，
  // 引擎只留 3 行委托（recordPendingMerge / pendingMergeFor / writeMergeBaseline）。
  // 2209 → 2237（2026-11-25，issue #155 / D-4）：未落地分区不得回推 —— 纯逻辑全部下沉到
  // src/sync/unlanded.ts，引擎只留接线：推进/清除判定两处调用、skipped:'all-unlanded' 两个新分支
  // （push 与 previewPush 各一处）+ 两处类型/文档注释；拆解计划见 tech-debt #26。
  // 2233 → 2237（2026-11-28，需求 2 / 分区级部分落地）：相对 HEAD 只 +4 —— rollbackOnError 归一化 1 行、
  // settleApplyOutcome 接线（替掉原 settleLandedSections 调用）1 行、早返回条件带 settled.partial 与
  // unlandedSections 透出 1 行、失败分支守卫改用归一化值 1 行；判定/结算/报告字段全在 src/sync/partial-apply.ts。
  'src/sync/sync-engine.ts': 2237,
  // 2166 → 2221（2026-11-04）：恢复面板「写盘进行中」瞬态切片 + begin/endRecoveryWrite
  // （不落盘，PersistedRecoveryState 显式 Omit 'write'），是 tech-debt #7 的修法本体。
  // 2221 → 2226（2026-11-09，issue 131）：git 子目录前缀 gitSubdir 进 sync 切片 ——
  // 类型声明 + 3 处映射/持久化白名单各 1 行，无新逻辑；拆解计划见 tech-debt #24。
  // 2226 → 2245（2026-11-13，审计 P8-1）：stop→start 会留下孤儿发现链（/runs 请求数按链数翻倍），
  // 修法 = 取消时撤回挂起句柄 + 覆盖前清旧句柄（clearWatchTimer 9 行 + 论证注释 4 行），
  // 是真缺陷的修复本体，不是新功能；拆解计划见 tech-debt #25。
  // 2245 → 2144（2026-11-21，P1-P4）：落盘前的值级脱敏（默认拒绝 + 引用/深度缓存）下沉到
  // src/client/run-store-redact.ts，导出面不变。
  // 2144 → 2149（2026-11-30，一键同步手动 apply 可取消整体回滚）：`SyncStoreSlice` 新增
  // `rollbackOnError` 布尔偏好 —— 类型 1 行 + defaultSyncState 1 行 + toSyncStoreSlice 1 行
  // + toPersistedState 白名单 1 行 + 旧载荷兜底 1 行（`!== false` ⇒ 缺字段回落 true，升级不改
  // 失败语义），**无新逻辑**；同轮已压缩本文件 5 行既有注释抵消一部分。拆解计划同 tech-debt #24
  // （sync 表单切片整体下沉），不另立条目。
  'src/client/run-store.ts': 2149,
  // 1481 → 1440（2026-11-21，P1-P4）：分析期会话体检（格式探针 / 逐条比对 / 计划项标记）
  // 下沉到 src/core/session-analyze.ts，纯函数 + 显式入参。
  // 1440 → 1489（2026-11-26，P2 导入内存）：整包不驻留 + 超大条目落盘旁路。+49 行全部是本轮
  // 修法本体：文件后端分支与峰值复核（loadBundle）、条目落盘与旁路表/分区集合（extractSections）、
  // analyzeBundle 拆成「临时目录生命周期 + 带旁路的一次分析」（外层 finally 清理 + 适配器守卫）。
  // 没有可外移的纯逻辑：临时目录生命周期必须贴住「一次 analyzeBundle 调用」，
  // 旁路表必须与 files[] 同一轮循环产出（外移就得把 archive/临时目录再传两层）。
  // 1489 → 1500（2026-11-26，P3 会话日志旁路）：executeImportPlan 自己持有旁路临时目录
  // （原先进 analyzeBundle 就被 finally 删掉，apply 阶段会读到不存在的文件），净 +11 行。
  // 增量是「一次调用本身的生命周期」，没有可外移的纯逻辑；缩进变化不计行数。
  // 1500 → 1501：同一工作区里另一路在途改动（issue #154 的分区归属投影）被共享树的
  // checkpoint 提交一并带进本文件（b6b16021），如实计入上限而不是把别人的改动算作我的。
  // 1501 → 1503（P3 指纹流式）：`fileFp` 对真实磁盘上的大文件改走分块 sha256（否则
  // 每条 2 GiB 会话日志会整读一份缓冲，apply 前后各一次）；测试门面仍走门面读。
  // 上限取**提交版**行数 1505（HEAD + 我的 fileFp 增量）：同工作区里另一个在途重构把
  // `needsRestart` 内联省掉两行，树内因此显示 1503；按提交版留额度，别让别人的省行
  // 变成我的「余量」。
  // analyzer.ts 不再登记（2026-11-27，T3 方案 B）：完整性扫描从 loadBundle 迁进
  // analyzeBundleWith 并与分区提取合并成一次 inflate（新模组 core/analyzer-integrity.ts），
  // 1505 → 1368 行，已低于 1400 阈值 —— 按 F-02 的口径出表；要它重新受棘轮约束，
  // 得等它再涨回 1400 以上并同轮登记新上限。
  'src/client/sync/views/SyncPanel.tsx': 1590,
  // src/cli/actions.ts 不再登记：2026-11-13 审计修复把只读事实层与写入门下沉到
  // src/cli/control-state.ts / src/cli/write-gates.ts，本文件 1610 → 1355 行，已低于 1400 阈值。
  // 1582 → 1530（2026-12-08，env-D09/D10 长上去后回线内）：路径格式化下沉到
  // src/ui/rollback/rollback-path.ts（纯字符串、零 import），数值/清单归一与脱敏清单下沉到
  // src/ui/rollback/rollback-normalize.ts（入参走结构类型，不 import 本族类型）；两份导出面均原样再导出。
  'src/ui/rollback/rollback-view.ts': 1530,
  'src/core/rollback/rollback-ledger.ts': 1462,
  // 1460 → 1478（2026-11-13，审计 P11-5）：CLI reinstall 的 --wipe-config 以前绕过「DSH 未运行」这道门
  // （会删掉运行中实例的 profiles / sessions），修法 = 清空前过 checkWriteGates（1 处调用 + 5 行注释）；
  // 拆解计划见 tech-debt #25（runReinstall 整体外提后移出本表）。
  'src/cli/index.ts': 1478,
};

/** wc -l 口径：按换行计数，末行无换行不计。 */
function lineCount(path: string): number {
  const text = readFileSync(path, 'utf8');
  let lines = text.split('\n').length - 1;
  if (text.length > 0 && !text.endsWith('\n')) lines += 1;
  return lines;
}

/**
 * 退场名单：曾受棘轮约束、因拆分降到 1400 行以下而移出 CEILINGS 的文件。
 * 它们不再需要天花板，但**必须继续证明自己没长回去** —— 否则「移出」就成了
 * 一次性的免死金牌，棘轮的实际保护面被悄悄缩小。
 * 任一项 >= 1400 时，把它按当前行数重新登记进 CEILINGS（而不是删掉这条断言）。
 */
const DEMOTED: Record<string, number> = {
  'src/cli/actions.ts': 1400,     // 2026-11-13 审计修复：1610 → 1357
};

/* ================================================================
 * CSS 分片棘轮（阶段 6 Step C）
 *
 * 拆分把「一个 9115 行的文件」变成「13 个文件加起来 18078 行」——
 * 单文件上限管不住总量，所以这里三条一起守：
 *   ① 每个分片各自的上限（含小于 1400 行的小分片，否则它们是棘轮外的自由区）
 *   ② 全部 module.css 的**总行数上限**（拆完不许变成「每个都不超、加起来超了」）
 *   ③ 每个存在的 *.module.css 都必须在表里（新开分片不许绕开棘轮）
 *
 * 总量口径：18078 = 拆分过渡期（旧聚合层 8968 仍在 + 12 个分片）。
 * 删掉聚合层后（Step 6）总量应落到 ≈9110，届时**必须把 TOTAL 下调到实测值**。
 * ================================================================ */
const CSS_CEILINGS: Record<string, number> = {
  'src/client/base.module.css': 3954,
  // 主文件的上限仍是 **9115**（历史预算，不是「当前实测」）：57 屏施工在途，还原工兵随时在写，
  // 棘轮钉「实测」会每两分钟红一次、把人训练成忽略它。超预算的办法见
  // docs/plans/2026-12-08-ui-rebuild/css-split.md §11.10（可腾约 780 行的实测清单）。
  'src/client/config-manager.module.css': 9115,
  'src/client/legacy.module.css': 504,
  'src/client/mirror-chat.module.css': 543,
  'src/client/page-backups.module.css': 125,
  'src/client/page-export-import.module.css': 1214,
  'src/client/page-foreign-import.module.css': 151,
  'src/client/page-home.module.css': 757,
  // 368 → 370（2026-12-09 22:20）：文件头加了两行「Step B 推迟（4bd5a10f），按 css-split.md §11.3 接线」的
  // 说明。是**待命状态的标记**，不是新规则；Step B 重启重切时这一份会整体替换，上限届时按实测重设。
  'src/client/page-library.module.css': 370,
  'src/client/widget-consult.module.css': 332,
  'src/client/widget-coverage.module.css': 322,
  'src/client/widget-merge-market.module.css': 549,
  'src/client/widget-rollback.module.css': 291,
};

/** 全部 module.css 行数之和的上限（只许下调）。
 *
 *  口径 = **预算**，不是「当下实测」：主文件按自己的预算上限 9115 计，
 *  12 个分片按实测（合计 9112）计 —— 18227。用预算而不是实测，
 *  是因为 57 屏施工在途，钉实测会让这个测试每两分钟红一次。 */
const CSS_TOTAL_CEILING = 18227;

/** src/client 下实际存在的所有 *.module.css（递归，相对路径）。 */
function collectModuleCss(rel: string, out: string[] = []): string[] {
  const abs = join(repoRoot, rel);
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const childRel = `${rel}/${entry.name}`;
    if (entry.isDirectory()) collectModuleCss(childRel, out);
    else if (entry.name.endsWith('.module.css')) out.push(childRel);
  }
  return out;
}

test('F-04 每个 CSS 分片不得超过各自上限', () => {
  const offenders: string[] = [];
  for (const [rel, ceiling] of Object.entries(CSS_CEILINGS)) {
    const abs = join(repoRoot, rel);
    assert.ok(existsSync(abs), `CSS 棘轮登记的分片已不存在：${rel}（删了就把条目一起删，并下调总上限）`);
    const lines = lineCount(abs);
    if (lines > ceiling) offenders.push(`${rel}: ${lines} 行 > 上限 ${ceiling} 行`);
  }
  assert.deepEqual(
    offenders,
    [],
    '以下分片越过体量棘轮 —— 请把规则搬去更合适的 module，或先删死类，而不是继续堆：\n' + offenders.join('\n'),
  );
});

test('F-05 全部 module.css 的总行数不得超过上限（拆完不许「每个都不超、加起来超了」）', () => {
  const files = collectModuleCss('src/client').sort();
  let total = 0;
  const per: string[] = [];
  for (const rel of files) {
    const n = lineCount(join(repoRoot, rel));
    total += n;
    per.push(`${rel}: ${n}`);
  }
  assert.ok(
    total <= CSS_TOTAL_CEILING,
    `样式总行数 ${total} > 上限 ${CSS_TOTAL_CEILING}（拆分不是总量增长的许可）：\n  ${per.join('\n  ')}`,
  );
});

test('F-06 每个 *.module.css 都必须在棘轮表里（新开分片不许绕开棘轮）', () => {
  const files = collectModuleCss('src/client').sort();
  const unregistered = files.filter((rel) => CSS_CEILINGS[rel] === undefined);
  assert.deepEqual(unregistered, [], '这些分片没有登记上限（新文件会绕开棘轮继续长）：' + JSON.stringify(unregistered));
  const stale = Object.keys(CSS_CEILINGS).filter((rel) => !files.includes(rel));
  assert.deepEqual(stale, [], '棘轮表里登记了不存在的分片（删文件时忘了删条目）：' + JSON.stringify(stale));
});


test('F-01 巨型文件不得超过登记上限（棘轮只许下调）', () => {
  const offenders: string[] = [];
  for (const [rel, ceiling] of Object.entries(CEILINGS)) {
    const abs = join(repoRoot, rel);
    assert.ok(existsSync(abs), `棘轮登记的文件已不存在：${rel}（拆分后请从表里移除并下调）`);
    const lines = lineCount(abs);
    if (lines > ceiling) offenders.push(`${rel}: ${lines} 行 > 上限 ${ceiling} 行`);
  }
  assert.deepEqual(
    offenders,
    [],
    '以下文件越过体量棘轮 —— 请先把逻辑下沉到新模块，而不是继续往上堆：\n' + offenders.join('\n'),
  );
});

test('F-02 棘轮表本身有效（无重复路径、行数已到阈值才算）', () => {
  const paths = Object.keys(CEILINGS);
  assert.equal(new Set(paths).size, paths.length, '棘轮表有重复路径');
  for (const rel of paths) {
    const lines = lineCount(join(repoRoot, rel));
    assert.ok(lines >= 1400, `${rel} 只有 ${lines} 行，已低于登记阈值，请从表中移除`);
  }
});

test('F-03 退场名单仍须证明自己没长回去（移出天花板 ≠ 免死金牌）', () => {
  const demoted = Object.keys(DEMOTED);
  assert.equal(new Set(demoted).size, demoted.length, '退场名单有重复路径');
  // 同一文件不许既在天花板表又在这张表：两处判定会互相打架（F-01 与 F-03 结论相反）。
  const overlap = demoted.filter((rel) => rel in CEILINGS);
  assert.deepEqual(overlap, [], `以下文件同时出现在 CEILINGS 与 DEMOTED：${overlap.join(', ')}`);
  for (const rel of demoted) {
    const abs = join(repoRoot, rel);
    assert.ok(existsSync(abs), `退场名单登记的文件已不存在：${rel}（删了就把这条一起删掉）`);
    const floor = DEMOTED[rel]!;
    const lines = lineCount(abs);
    assert.ok(
      lines < floor,
      `${rel} 已长回 ${lines} 行（>= ${floor}），请重新登记进 CEILINGS 并按当前行数设上限`,
    );
  }
});
