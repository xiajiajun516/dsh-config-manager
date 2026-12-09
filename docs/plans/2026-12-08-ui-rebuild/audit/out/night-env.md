# environment-page · 12 屏夜间批报告（夹具 + 实测 + 施工单）

> 生成时刻：2026-12-09 22:2x（Europe/Berlin）
> 命令（一次 launch 跑完 12 屏）：
> `node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space environment-page --screens env-profiles,env-health,env-health-attention,env-incident-drawer,env-profile-drawer,env-space,env-cleanup,env-repair,env-repair-layout,env-repair-sessions,env-rollback,env-rollback-preview --settle 1500 --md …/out/night-env-rollup.md --json …/out/night-env-rollup.json`
> 实测耗时 33.2 s，退出码 **0**。

## 结论（先看这四行）

1. **12 屏全部能出数**：`rendered=true` / `console error=0` / build OK。节点级「改」**1933 行**，折叠成 **1044 条**，去重后**唯一待改声明 507 条**（真待改 437 / 待定 23 / 骨架 13 / 映射占位 34）。
2. **12 屏只有 6 个渲染单元**（健康×2、档案×2、空间×2、修复首页、修复子页×3、回滚×2），别按 12 屏各改一遍。
3. **最大的三条收益全在共享件**：徽章（1 条声明 40 命中）、卡片标签（3 条 26 命中）、环境页根（9 条 11 命中）。这三组改完，12 屏同时掉一大截。
4. **发现 2 个实现缺陷**（不是 CSS）：健康段「覆盖面体检」卡永远不渲染；布局归位「待归位」计数口径与稿不同。详见 §6。

## 一、12 屏清单与合并判定

| 屏 | 渲染单元 | 夹具 | 可合并 |
| --- | --- | --- | --- |
| `env-health` | 健康·静态（HealthCards） | `env-health.html` | 与 `env-health-attention` 同树，只换数据 |
| `env-health-attention` | 健康·有事态 | `env-health-attention.html` | 同上 |
| `env-incident-drawer` | 事故处置（维护页内一段） | `env-incident-drawer.html` | 稿是抽屉，实现无抽屉 → 落维护页 |
| `env-profiles` | 档案·列表 | `env-profiles.html` | 与 drawer 同树 |
| `env-profile-drawer` | 档案·详情（实现是弹窗） | `env-profile-drawer.html` | 同上 |
| `env-space` | 空间·磁盘占用 | `env-space.html` | 与 cleanup 同树 |
| `env-cleanup` | 空间·清理确认弹层 | `env-cleanup.html` | 同上（重放点击「立即清理」） |
| `env-repair` | 修复首页（3 张进入卡） | `env-repair.html` | 实现无子页 → 落维护页 |
| `env-repair-layout` | 修复·布局归位 | `env-repair-layout.html` | 同上 |
| `env-repair-sessions` | 修复·会话体检 | `env-repair-sessions.html` | 同上 |
| `env-rollback` | 修复·回滚台账 | `env-rollback.html` | 同上（重放点「查看回滚点」） |
| `env-rollback-preview` | 修复·回退预览 | `env-rollback-preview.html` | 同上（再点「预览回退」） |

**同组件不同数据的 4 组，必须只做一次**：健康（2）、档案（2）、空间（2）、回滚（2）。修复 4 屏（repair / layout / sessions / rollback）在实现里是同一页的不同滚到位置 —— 稿拆成子页是 W154 的导航决策，不是 4 套样式。

## 二、逐屏实测

| 屏 | 映射条数 | 节点级改动 | 其中样式 | 其中尺寸 | 折叠声明 | 缺 | 多 | 文案 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `env-profiles` | 35 | 447 | 407 | 40 | 161 | 3 | 2 | 17 |
| `env-health` | 25 | 125 | 116 | 9 | 63 | 7 | 0 | 8 |
| `env-health-attention` | 27 | 164 | 150 | 14 | 75 | 7 | 1 | 8 |
| `env-incident-drawer` | 29 | 185 | 179 | 6 | 115 | 2 | 10 | 11 |
| `env-profile-drawer` | 28 | 178 | 172 | 6 | 116 | 4 | 4 | 12 |
| `env-space` | 34 | 165 | 147 | 18 | 71 | 10 | 5 | 19 |
| `env-cleanup` | 20 | 65 | 59 | 6 | 65 | 3 | 0 | 1 |
| `env-repair` | 26 | 46 | 44 | 2 | 38 | 5 | 3 | 2 |
| `env-repair-layout` | 30 | 83 | 77 | 6 | 60 | 8 | 4 | 7 |
| `env-repair-sessions` | 30 | 108 | 102 | 6 | 83 | 7 | 4 | 8 |
| `env-rollback` | 38 | 302 | 296 | 6 | 148 | 2 | 10 | 8 |
| `env-rollback-preview` | 36 | 65 | 62 | 3 | 49 | 3 | 4 | 6 |
| **合计** | — | **1933** | **1811** | **122** | **1044** | **61** | **47** | **99** |

## 三、三分法（样式 / 结构 / 文案）

| 类别 | 数 | 占「改」 | 说明 |
| --- | --- | --- | --- |
| 样式差（CSS 可修） | 1811 | 93.7 % | 进施工单 |
| 尺寸差（geometry 条目） | 122 | 6.3 % | 进施工单，但受内容长度影响，按组件挑着改 |
| 结构差·缺 | 61 | — | 实现少元素（子页头、待办列表、覆盖体检卡、文件表…）→ W154 或单独立项 |
| 结构差·多 | 47 | — | 实现多出来（`viewBody` 嵌两层、磁盘行 14 vs 6、回滚点 12 vs 3）→ 先判「是不是稿只画了局部」 |
| 文案差 | 99 组 | — | 其中约一半是 **nth 对齐错位**（稿 4 张卡 / 实现 3 张卡），§6-A 修好后要重跑 |

## 四、施工单（按收益排序）

> 格式：组件 / 属性 / 期望（稿）/ 当前（实现）/ 命中 / 命中屏 / 选择器。选择器左边是稿，右边是实现。
> 尺寸类（width/height）已被过滤掉 —— 它们由文本长度决定，单独在 §4-E 说明。

### 批 A · 全空间骨架（改 3 个组件 = 12 屏同时受益）

| # | 组件 | 属性 | 期望 | 当前 | 命中 | 屏 | 选择器 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | 环境页根 | font-size | 13px | 14px | 11 | 11 | `.ev-body` → `[class*="viewBody"]` |
| A2 | 环境页根 | line-height | 19.5px | 21px | 11 | 11 | `.ev-body` → `[class*="viewBody"]` |
| A3 | 环境页根 | padding-right / -left / -bottom | 10px | 0px | 各 11 | 11 | 同上 |
| A4 | 环境页根 | row-gap / column-gap | 12px | 10px | 各 11 | 11 | 同上 |
| A5 | 环境页根 | overflow | auto | visible | 11 | 11 | 同上 |
| A6 | 卡片标签 | font-size | 12px | 11px | 26 | 11 | `.ev-label` → `[class*="groupLabel"]` |
| A7 | 卡片标签 | line-height | 18px | 21px | 26 | 11 | 同上 |
| A8 | 卡片标签 | color | `rgb(91,96,104)` | `rgb(129,133,140)` | 26 | 11 | 同上 |
| A9 | 卡片标签 | white-space | normal | nowrap | 7 | 7 | `.ev-label[3]` → 同上 |
| A10 | 徽章 | font-weight | 600 | 400 | 40 | 9 | `.ev-badge` → `[class*="badge"]` |
| A11 | 徽章 | 四角圆角 | 8px | 5px | 各 35 | 9 | 同上 |
| A12 | 徽章 | line-height | 18px | 21px | 5 | 5 | 同上 |
| A13 | 徽章 | padding-left / -right | 6px | 0px | 各 5 | 5 | 同上 |
| A14 | 徽章（info 色调）| color | `rgb(42,93,158)` | `rgb(57,103,199)` | 5 | 5 | 同上 |
| A15 | 徽章（info 底色）| background-color | `rgb(42,93,158 / .08)` | `rgb(65,118,230 / .1)` | 5 | 5 | 同上 |

**批 A 收益**：A1–A5 修「页面整体缩进/字号」，A6–A15 修「标签与徽章」。这 15 条覆盖 **约 400 个元素级改动（占 1933 的 21 %）**，且全部落在 `config-manager.module.css` 的两三个类上。

### 批 B · 指标卡（健康 2 屏）

| # | 组件 | 属性 | 期望 | 当前 | 命中 | 选择器 |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | 指标卡 | font-size | 13px | 14px | 6 | `.p-metric-card` → `[class*="metricCard"]` |
| B2 | 指标卡 | line-height | 19.5px | 21px | 6 | 同上 |
| B3 | 指标卡 | padding-top | 14px | 12px | 6 | 同上 |
| B4 | 指标卡·说明行 | line-height | 20px | 18.75px | 11 | `.p-metric-line` → `[class*="metricLine"]` |
| B5 | 指标卡·说明行 | color | `rgb(91,96,104)` | `rgb(129,133,140)` | 11 | 同上 |
| B6 | 指标卡·进入 | — | — | — | 4 | `.p-enter` → `[class*="metricEnter"]` |

> ⚠️ 批 B 的命中数里含 **错位成分**：稿 4 张卡 vs 实现 3 张（覆盖面卡缺失，见 §6-A），第 2 张之后是拿稿的「会场体检」比实现的「会话体检」。**先修 §6-A 再复跑，B 组数字会变。**

### 批 C · 分段导航（等用户裁定，不进施工单）

`分段项（待定-seg）` 23 条唯一声明、`分段项·选中` 4 条、`分段导航` 3 条 —— 共 **30 条**（占唯一待改 507 的 5.9 %）挂在 `group: pending`。Chief 已说明「按稿 3 段」是用户选的，但这 30 条的具体值（line-height 18.75 vs 21、圆角 12 vs 8、box-shadow 双层 vs 单层、font-weight 600 vs 500）**要等 seg 结构定稿才动**，现在改会白改。

### 批 D · 各屏专属（挑高命中的）

| # | 屏 | 组件 | 属性 | 期望 | 当前 | 命中 | 选择器 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | rollback | 回滚台账·点动作 | 四角圆角 | 12px | 8px | 6 | `.p-point .ev-btn` → `[data-cm-dialog] [class*=rollbackPointActions] button` |
| D2 | space | 占用行 | font-size | 13px | 14px | 6 | `.p-du` → `[class*="duRow"]` |
| D3 | space | 占用行 | line-height | 19.5px | 21px | 6 | 同上 |
| D4 | space | 占用行 | width | 266px | 534px | 6 | 同上（稿两列、实现单列全宽） |
| D5 | space | 占用行 | border-bottom-color | `rgba(0,0,0,.12)` | `rgba(0,0,0,.04)` | 5 | 同上 |
| D6 | space | 占用行·名称 | font-size | 12.5px | 12px | 6 | `.p-du-name` → `[class*="duRowName"]` |
| D7 | space | 占用行·大小 | font-size | 12.5px | 12px | 6 | `.p-du-size` → `[class*="duRowSize"]` |
| D8 | space | 占用行·策略 | color | `rgb(91,96,104)` | `rgb(129,133,140)` | 5 | `.p-du-policy` → `[class*="duRowPolicy"]` |
| D9 | profiles | 行内按钮 | 四角圆角 | 12px | 8px | 6 | `.ev-btn` → `[class*="ghostButton"]` |
| D10 | profiles | 档案行 | 12 条唯一声明 | — | — | — | 明细见 `out/night-env-rollup-env-profiles.md` |
| D11 | incident | 事故处置·事故行 | 18 条唯一声明 | — | — | — | 明细见 `out/night-env-rollup-env-incident-drawer.md` |
| D12 | profile-drawer | 档案详情·按钮 / 原文块 | 14 + 14 条 | — | — | — | 明细见 `out/night-env-rollup-env-profile-drawer.md` |

> D10–D12 的完整声明表（每条含期望/当前/命中/选择器）在**逐屏 md** 里，文件名 `out/night-env-rollup-<屏>.md`，共 12 份。

## 五、结构差清单（CSS 修不了，进 W154 / 单独立项）

| 稿有 / 实现无 | 屏 | 影响 |
| --- | --- | --- |
| `.p-band` 状态带（静态 + 有事态） | health ×2 | 缺 2 个；`.ev-card-head` 也缺（稿卡头有行、实现无） |
| `.p-todo` 待办列表（4 条） | health-attention | 缺整块 —— 稿的「4 件事需要处理」只有状态带 + 待办两处载体，实现一处都没有 |
| `.p-repairhead` 子页头（返回 + h1） | repair ×4 | 缺；实现用 `sectionTitleRow`（出现 2 次 → 「多」） |
| `.ev-card.p-clickable` 3 张进入卡 | repair | 缺 3 个 —— 实现根本没有「修复首页」 |
| `.p-keep` / `.p-radio` 重复 id 选择块 | repair-layout | 缺 2 块 / 4 行；实现的 `choiceCard` 结构不同 |
| `.p-count` 体征计数 5 个 | repair-sessions | 缺；实现只给 `statRow` |
| `.p-rows` 待处理会话行 3 条 | repair-sessions | 缺；实现只在弹窗里出行 |
| `.p-table` 文件表 | rollback-preview | 缺；实现是列表不是表 |
| `.p-sub` 遗留数据块 | space / incident | 缺容器（`.p-subline` 也缺） |
| `.p-bucket` 覆盖计数容器 | space | 缺 3 个 |
| `.ev-check` 清理勾选项 | space / cleanup | 稿 2 / 实现 1 |
| `.p-dialog .ev-hint` 弹层说明句 | cleanup | 缺 1 |

## 六、两条实现缺陷（不是 CSS，别排进施工单）

**6-A｜健康段「覆盖面体检」卡永远不渲染（代码缺陷）——已修，见 §十 / `af3965fb`**
`HealthCards.tsx:89` 把 `api.runCoverageAudit()` 的返回值 `{ ok, report }` 整个传给 `buildCoverageSummary()`，
而该函数读的是 `report.buckets`（`src/ui/coverage/coverage-audit-view.ts`）。于是四个桶全 `unknown`，
`known.length === 0` → 整卡不建。实测：稿 4 张卡 / 实现 3 张；`.p-metric-card` 4 vs 3。
**影响**：不只是少一张卡 —— 后面所有「按 nth 比较」的第 2–4 张卡都在错位，导致 §3 的 99 组文案差里约一半是假差。
**修法（一行）**：`buildCoverageSummary(coverageRes.value.report)`（先判 `ok`）。归 `还原工兵` 或代码 owner，我不动 `src/**`。

**6-B｜「待归位」计数口径与稿不同（口径差）**
稿：待归位 2 条（需隔离 1 · 待选定 1）。实现：`sessionLayoutPlanActionableRows` 只数 `applies===true` 的条 → 1 条；
而 `isolate` 用 `actions.filter(kind==='quarantine')` 数，把「被 keep 挡住的隔离项」也算进去 → 2。
**影响**：卡上文案 `待归位 1 条 / 需隔离 2 · 待选定 1` 与稿 `2 / 1 · 1` 都不一致，但**数字本身是自洽的**（口径不同）。
**决定点**：改文案口径（稿为准）还是改计数函数 —— 这是产品口径，不是样式。需要 Chief 裁。

## 七、复测：徽章 / 覆盖计数 / 占用行（Chief 指定）

| 组件 | 复测结果 |
| --- | --- |
| 徽章 | 仍有 **12 条唯一声明 / 9 屏命中**。其中 `font-weight 600→400`（40 命中）与 `圆角 8→5`（35 命中）是**真样式差**，与数据无关；`color/background` 那批（6+5+3+2+1…）多数是 **kind 错位**（稿 warn 比实现 ok），属数据驱动，§6-A 修完要重跑再判。 |
| 覆盖计数 | **零样式差**（`cov.count/label/value` 无一条「改」）。只有结构差：`.p-bucket` 缺 3 个（稿有容器、实现直接铺文字）。 |
| 占用行 | **8 条唯一声明**，全部真差：字号 13→14、行高 19.5→21、`width 266 vs 534`（稿两列、实现单列）、分隔线 `.12` vs `.04`、名称/大小 12.5→12、策略色 `91,96,104` vs `129,133,140`。另有「多 8 行」（实现把 14 个区全铺出来，稿只画 6 行 + 遗留数据块）。 |

## 八、夹具与工具改动（已提交 `8db1d650`）

| 文件 | 改动 |
| --- | --- |
| `harness/entry.tsx` | 环境分支改**表驱动**（`ENV_SCREENS`，12 屏）；新增有事态数据（3 事故 / 残留锁 / 安全模式 / 中断复制）、布局计划、24 个回滚点（4 会话 × 12/6/4/2）、档案详情正文；`EnvBody({mode})` 切换数据；顺序点按重放（cleanup → 立即清理；rollback → 查看回滚点；rollback-preview → 再点预览回退）；**每屏开渲前 `sessionStorage.clear()`**（否则上一屏的「详情已打开」会漏到下一屏，实测 `env-profile-drawer` 污染了 `env-profiles`） |
| `harness/env-*.html` × 8 | 新增 8 个屏页（骨架同 `env-health.html`，562×664 + 宿主基线字号） |
| `style-map.json` | +8 屏条目、+51 条映射（`inc.* pd.* rp.* lay.* sh.* rb.* pv.*`）；`env.body/seg/cardLabel/row.badge` 等 7 条把新屏补进 `only`；`metric.*` 摘掉 `missing-component` 归类（HealthCards 已落地，它们现在真的存在） |
| `style-diff.mjs` | ① 新增 `--settle <ms>`（默认 300，交互重放型夹具要 1500；不传时行为不变）；② 修汇总「缺/多」表把实现列写成 `g.real`（恒 `undefined`）的笔误 → `g.impl`。**核心比对逻辑一行未动。** |

**提交方式（共享文件）**：`style-map.json` 工作区里有 `同步页重构` 的未提交条目（`as.*` / `pp.*`）。我用 `git hash-object` + `git update-index --cacheinfo` 只把我的版本（HEAD + 我的 51 条）放进提交，**对方的 25 条原样留在工作区**（已验证：HEAD 里 `as.dialog` 0 次、工作区 1 次）。

## 九、验证与状态

| 项 | 状态 | 证据 |
| --- | --- | --- |
| 12 屏夹具渲染 | **PASS** | `env-probe.mjs`：12/12 `rendered=true`、`errors=0`；弹层屏 dialogs = cleanup 1 / profile-drawer 1 / rollback 1 / rollback-preview 2 |
| 一次 launch 跑 12 屏 | **PASS** | 33.2 s，退出码 0（`cmd /c … > run2.log`，日志 164 KB） |
| 12 屏都能出数 | **PASS** | §2 表；12 屏「改」均 > 0（最小 `env-repair` 46） |
| 产物落盘 | **PASS** | `out/night-env-rollup-<屏>.md/.json` × 12 + 本文件 |
| 不碰 `.tmp/design/**` | **PASS** | `git status` 无该路径改动；只读副本落在 `.tmp/night-env/` |
| 不碰 `*.module.css` / `src/**` | **PASS** | `git show --stat 8db1d650` 只有 harness/audit 11 个文件 |
| `env-cleanup` 的 `done` 态 | **NOT VERIFIED** | 稿声明 `confirm,done` 两态，本轮只跑 `confirm`（done 需要等清理接口回执，夹具未重放） |
| 其余 11 屏多状态 | **NOT VERIFIED** | 稿未声明 `dsh-states`，按默认态比 |
| §6-A 覆盖率卡修复 | **NOT VERIFIED（不在我职责）** | 已定位到 `HealthCards.tsx:89`，未改 `src/**` |

**PASS**（夹具与测量全部通过；两处 NOT VERIFIED 是范围外或需别的成员动 `src/**`）。

## 十、第二轮（2026-12-09 22:2x）：修覆盖面卡 + 8 屏映射复测

**改动**（`af3965fb`，1 个 tsx，11+/4−）：`src/client/environment/maintenance/HealthCards.tsx`

| 位置 | 原来 | 现在 |
| --- | --- | --- |
| ② 覆盖面卡 | `buildCoverageSummary(coverageRes.value)` | 先判 `ok === true`，再传 `response.report`（`AuditReportInput`） |
| ② 运行时归属 | `summary.buckets.find(b => b.bucket === 'dynamic')` | `summary.dynamic.count.count`（`dynamic` 是 `buildCoverageSummary` 的**独立字段**，不在 `buckets` 里 → 原来恒 `undefined`，说明行永远少一句） |

**验证：4 张卡都出来了**（`env-probe` 实渲染文本）：
`布局归位 待归位 1 条 / 覆盖面体检 1,380 · 已跳过 96 · 运行时归属 42 · 部分覆盖 · 受扫描预算限制… / 会话体检 128 条 需处理 0 条 / 工作区 + 会话回滚 24 个点`，`rendered=true`、`errors=0`。

**style-diff 前后（`--settle 800`，退出码 0）**：

| 屏 | 「改」前 → 后 | 缺 | 多 | 文案 |
| --- | --- | --- | --- | --- |
| `env-health` | 125 → **159** | 7 → **1** | 0 → 0 | 8 → **5** |
| `env-health-attention` | 164 → **204** | 7 → **3** | 1 → 1 | 8 → **5** |

> **「改」上升是正确结果，不是回归**：第 4 张卡从「缺」变成「可测」，它自带 64+18+16+4+2 条声明；同时 nth 错位消失，假文案差被清掉 3 组/屏。
> **同时更正 §3 那句「约一半是假差」**：实测每屏只有 3 组是错位（8→5），剩下 5 组全是真差（见下）。我当时按比例估的，估高了。

**剩下 5 组文案差全是真数据/口径，不是文案 bug**：
`待归位 2 条 vs 1 条`（§6-B 口径）、`1,284 vs 1,380`（口径：稿的合计 = covered，实现 = covered+skipped+unknown 求和）、`需隔离 1 vs 2`（同一处隔离计数）、`6 个会话 vs 4 个`（稿页头说 6、台账只有 4 行，稿自身矛盾，夹具照 4 行）、`留点开关 关 vs 开`（稿画「磁盘已开启、本进程未生效」，实现 `rollbackEnabled:true` 但 `rollbackActive:false` → 文案口径要统一）。

**8 屏映射复测**（映射早在 `8db1d650` 就提交了，本轮只复测）：

| 屏 | 改 | 折叠 | 缺 | 多 |
| --- | --- | --- | --- | --- |
| env-health-attention | 204 | 73 | 3 | 1 |
| env-incident-drawer | 185 | 115 | 2 | 10 |
| env-profile-drawer | 178 | 116 | 4 | 4 |
| env-repair | 46 | 38 | 5 | 3 |
| env-repair-layout | 83 | 60 | 8 | 4 |
| env-repair-sessions | 108 | 83 | 7 | 4 |
| env-rollback | 302 | 148 | 2 | 10 |
| env-rollback-preview | 65 | 49 | 3 | 4 |

8 屏 `rendered=true`、`改` 全部 > 0、退出码 0。**12 屏合计从 1933 变为 2007**（多出来的 74 行全是新出现的覆盖面卡）。

**映射清理**：`metric.*` 的 5 个 label 之前带「（实现缺）」后缀（卡没落地时代的标注），现已改成 `指标卡` / `指标卡·说明行` / `指标卡·进入` / `指标卡·主数字` / `指标卡网格` —— 否则逐屏报告里 64 条「指标卡（实现缺）」会误导施工的人。

**新增待裁（第 3 条）**：覆盖面卡的**主数字口径** —— 稿 1,284（只数 covered），实现 1,380（covered+skipped 求和）。这是产品口径，不是样式。

## 十一、需要 Chief 转达的三件事

1. ~~§6-A 一行代码缺陷（覆盖面卡）~~ → **已修**（`af3965fb`，另带同卡第二处 bug）。修完 `env-health` 125→159、`env-health-attention` 164→204，缺 7→1 / 7→3；「改」上升是因为第 4 张卡从「缺」变成「可测」，不是回归。
2. **§6-B 口径**：「待归位」按稿算 2（隔离 1 + 待选定 1）还是按实现算 1（只数 `applies`），要产品口径。
3. **覆盖面卡主数字口径**（第二轮新发现）：稿 1,284（只数 covered）vs 实现 1,380（covered+skipped+unknown 求和）。
4. **批 C（分段导航 30 条）** 继续挂在 `pending`，等 seg 定稿；现在改是白改。

## 十二、第三轮（2026-12-09 22:3x）：三条裁决落地 + 施工单（修正数字后）

### 1. 两处口径：改成「以稿为准」

| 裁决 | 落点 | 改法 |
| --- | --- | --- |
| 覆盖面主数字 = **1,284**（只数 covered） | 新增纯函数 `coverageHeadlineCount()`（`src/ui/coverage/coverage-audit-view.ts`） | 卡头取 `buckets` 里 `covered` 那一桶；`skipped` / `dynamic` 仍在说明行。**没有**去改 `totalOfThreeBuckets()` —— 那个和仍表示「扫过多少」，两者并存、各管一处 |
| 「待归位」= **2 条**（隔离 1 + 待选定 1） | 新增纯函数 `sessionLayoutPlanCounts()`（`src/ui/session/session-layout-view.ts`） | `isolate` 只数 `quarantine && applies`；`pendingChoice = needsKeep.length`；`toRepair = isolate + pendingChoice`。原来 `isolate` 把被 keep 挡住的也算进去（得 2），`toRepair` 走 `actionableRows`（得 1），两个数各自错一边 |

**单测**：`coverage-audit-view.test.ts` +2 例（26 pass）、`session-layout-view.test.ts` +2 例（合计 42 pass / 0 fail，退出码 0）。
其中覆盖面那例专门钉住「求和 = 1,380 仍可用，但主数字必须是 1,284」，防止下一任又合回去。

**界面实测（`env-probe` 真实渲染文本）**：
`布局归位 待归位 2 条 / 需隔离 1 · 待选定 1 / 只报告 1 · 首帧没有 cwd` · `覆盖面体检 1,284 / 已跳过 96 · 运行时归属 42 / 部分覆盖` —— **与稿逐位一致**。

**style-diff 前后（`--settle 800`，退出码 0）**

| 屏 | 改 | 缺 | 多 | 文案 |
| --- | --- | --- | --- | --- |
| env-health | 159 → **159** | 1 | 0 | 5 → **2** |
| env-health-attention | 204 → **204** | 3 | 1 | 5 → **2** |

「改」不动是正常的：这两处改的是**文案口径**，不是样式值。文案差从 5 掉到 2，剩下两条都是真口径（见下）。

**剩下 2 组文案差（都不在我这轮的裁决范围，没动）**：
1. `6 个会话 vs 4 个` —— 稿页头写 6、它自己的台账只画 4 行；夹具照 4 行。**稿自身矛盾**。
2. `留点开关 关 vs 开` —— 稿画「磁盘已开启，本进程未生效」，说明行写「关」；实现读 `rollbackEnabled` 写「开」。要改成读 `rollbackActive` 才对得上稿，但这会改「开关语义」，等你一句。

### 2. 批 C 分段导航：核对一致，已从「待定」释放

实测实现侧分段条就是 **健康 / 档案 / 空间 3 项**（`env-probe` 的 buttons：`健康 | 档案 | 空间 | …`），与稿一致 —— `93a12c1c` 已经把导航做对了。

于是剩下的分段差异**不是结构差，是纯样式值**，已把 `env.seg` / `env.segItem` / `env.segItemOn` 三组的 `group: "pending"` 去掉、label 去掉「（待定-seg）」：

- 待改 **437 → 449**（+12 条声明解冻）
- 待定 **23 → 11**（只剩子页头 `rp.head*` 6 条 + 事故流程步骤 `inc.steps` 5 条）
- 12 屏合计：元素级 **2007** / 去重后 **507**（真待改 449 · 待定 11 · 骨架 13 · 占位 34）· 缺 51 · 多 47 · 文案 95

### 3. 施工单（修正数字后，按元素级收益排序）

> 元素级 = 「改」的行数（同一组件同一属性命中几次就算几行）。选择器左稿右实现。

| 序 | 批 | 组件 | 属性 | 稿 | 实现 | 元素级 | 屏 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | A | 徽章 | 四角圆角 | 8px | 5px | 36×4 = 144 | 9 | 与同步页**冲突**，见 §4 |
| 2 | A | 徽章 | font-weight | 600 | 400 | 41 | 9 | 同上 |
| 3 | A | 分段项 | line-height / white-space | 18.75px / normal | 21px / nowrap | 33 + 33 | 11 | 刚解冻，可直接改 |
| 4 | A | 卡片标签 `.groupLabel` | font-size / line-height / color | 12px / 18px / `rgb(91,96,104)` | 11px / 21px / `rgb(129,133,140)` | 28×3 = 84 | 11 | |
| 5 | A | 环境页根 `.viewBody` | 字号+行高+padding 10+gap 12+overflow | 13px/19.5/10/12/auto | 14px/21/0/10/visible | 各 11（合计 88） | 11 | 与同步页**冲突**，见 §4 |
| 6 | A | 分段项 | color | `rgb(91,96,104)` | `rgb(97,102,107)` | 22 | 11 | 差 6 个色阶，肉眼几乎不可见，最后做 |
| 7 | A | 分段导航 | background-color / 字号 / 行高 | `rgb(235,238,242)` / 13px / 19.5px | `rgb(38,49,72 / .06)` / 14px / 21px | 11×3 | 11 | 底色要按稿的实色写 |
| 8 | A | 分段项·选中 | font-weight / line-height / box-shadow / white-space | 600 / 18.75 / 单层 `0 1px 2px rgba(0,0,0,.08)` / normal | 500 / 21 / 三层阴影 / nowrap | 各 11（合计 44） | 11 | 三层阴影改成稿的单层 |
| 9 | B | 指标卡·说明行 | line-height / color | 20px / `rgb(91,96,104)` | 18.75px / `rgb(129,133,140)` | 14×2 | 2 | |
| 10 | B | 指标卡 | font-size / line-height / padding / 边框色 / 圆角 | 13px / 19.5 / 14-16 / `.12` / 16px | 14px / 21 / 12 / `.04` / 12px | 128（17 条） | 2 | 一张卡 8 个属性，改 1 次 2 屏受益 |
| 11 | C | 档案行 | 12 条唯一声明 | — | — | 60 | 1 | 明细见 `r3-rollup-env-profiles.md` |
| 12 | C | 回滚台账·会话行 / 点行 / 点动作 | 21 + 15 + 24 条 | — | — | 60 / 42 / 41 | 1 | 明细见 `r3-rollup-env-rollback.md` |
| 13 | C | 事故处置·事故行 | 18 条 | — | — | 54 | 1 | |
| 14 | C | 占用行 | 字号/行高/宽/分隔线/策略色 | 13px/19.5/两列 266px/`.12`/text-2 | 14px/21/单列 534px/`.04`/text-3 | 6 条 ×6 | 1 | 稿两列布局，实现单列 |

**按组件占大头（元素级合计）**：徽章 327 · 指标卡 128 · 分段项 110 · 环境页根 110 · 卡片标签 91 · 卡片 82 · 行内按钮 79 · 档案行 60 · 回滚会话行 60 · 事故行 54。

### 4. 三处共享件 × 同步页作用域方案：谁冲突

| 组件 | env 要改什么 | 同步页这轮在做什么 | 是否冲突 | 结论 |
| --- | --- | --- | --- | --- |
| **徽章 `.badge`** | 加粗 600、圆角 8px、info 色 | 给渠道状态加 `.syncChannelBadge`，写成**纯文本**（`padding:0; border-radius:0; background:none`） | **冲突** | 两边都在动同一个基类。**env 也走作用域类**（`.envBadge`），只覆盖 env 页用到的：`font-weight/圆角/info 色`；`.badge` 基类谁都不改。否则谁后提交谁把对方的字重/圆角带走 |
| **卡片标签 `.groupLabel`** | 12px / 18px / text-2 | 未提（sync 的「卡容器 4 组」可能涉及） | **待确认** | 若 sync 也要改，同样各走各的作用域类；若只有 env 要改，可直接改基类（env 之外只有 home/library 用，改前要各量一次） |
| **环境页根 `.viewBody`** | 13px / 19.5 / padding 10 / gap 12 / overflow auto | 加 `.syncViewBody`，并明确「**其余属性从原 `.viewBody` 继承**（composes）」 | **明确冲突** | sync 的网格是从 env 的基类继承过去的：env 若改基类，sync 的 gap/padding/字号会被动跟着变，`compare_design` 数字会跳。**两边都必须作用域化**：env 加 `.envViewBody`，sync 用 `.syncViewBody`，基类保持现状 |

> 一句话给工兵：**`.badge` 和 `.viewBody` 这两个基类，这轮谁都别直接改**；env 和 sync 各加自己的作用域类，基类留给 57 屏改完之后统一决策。

### 5. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：两处口径函数 + 4 条单测（26 / 42 全绿，退出码 0）· 界面数字与稿逐位一致 · 文案差 5→2 · 分段 3 项核对一致并释放 12 条 · `typecheck` 0 · `build` 0 · style-diff 三次运行退出码 0
- **FAIL**：无
- **NOT VERIFIED**：① 施工单未执行（样式值只归还原工兵）；② `6 个会话 vs 4` 与「留点开关 关 vs 开」两条口径待裁，我没动；③ 12 屏的 `compare_design` 未量（本轮验收口径是「改/文案前后对比 + 数字与稿一致」，不是像素门）

**提交**：`src/**` 一处提交（`coverage-audit-view.ts` + `session-layout-view.ts` + `HealthCards.tsx` + 两个测试文件）。**为什么不拆两次**：两处改动都落在 `HealthCards.tsx` 同一个文件里，拆开会让中间那次提交引用尚不存在的函数、`typecheck` 必红；diff 里两段改动分别带注释，可逐段复核。

## 十三、第四轮（2026-12-09 22:4x）：裁决 A/B 落地 + 施工单可执行性自检

### 1. 裁决 B（改实现读 `rollbackActive`）—— 已落

| 落点 | 改动 |
| --- | --- |
| `src/ui/rollback/rollback-view.ts` | 新增纯函数 `rollbackSwitchInEffect(storage)`：`rollbackActive` 是布尔就用它；老宿主没有该字段 / 形状不符 → 回落 `rollbackEnabled === true` |
| `src/client/environment/maintenance/HealthCards.tsx` | 「启用回合自动留点：开/关」改读 `rollbackSwitchInEffect(res.storage)`（原来读 `rollbackEnabled`，那是**磁盘配置**，与本进程是否生效是两件事） |
| `src/ui/rollback/rollback-view.test.ts` | +2 例：**四种组合**（配置开/关 × 进程生效/未生效）+ 老宿主回落 + 坏形状回落 |

四种组合的单测断言（与稿的语义逐条对齐）：

| 配置 `rollbackEnabled` | 本进程 `rollbackActive` | 界面 | 依据 |
| --- | --- | --- | --- |
| 开 | **未生效** | **关** | 稿 env-rollback / env-health 画的正是这一态（「磁盘已开启，本进程未生效」） |
| 开 | 生效 | 开 | — |
| 关 | 未生效 | 关 | — |
| 关 | **生效** | **开** | 真的在留点就如实说「开」，不按配置猜 |

**实测**：`env-health` 文案差 **2 → 1**；`env-health-attention` **2 → 2**（三屏合计 3 组）。剩下的是裁决 A 的稿缺陷与一条稿两态结构不一致，都不是实现错。

### 2. 裁决 A：「6 个会话 vs 4 个」= 稿缺陷（不修，记档）

写进**稿缺陷清单**，等用户确认：

| # | 屏 | 稿写的 | 稿自证的矛盾 | 裁决（2026-12-09 夜，Chief） |
| --- | --- | --- | --- | --- |
| 稿缺陷-1 | env-health / env-health-attention | 回滚卡说明行「**6 个会话** · 台账 38.2 MB」 | 同一屏的台账只画了 **4 行**（整理会议记录 12 / 实验分支对比 6 / 迁移前咨询 4 / 新会话 2 = 24 个点），4 个会话才自洽 | **不改实现，记「稿缺陷·数据自相矛盾」**。稿自相矛盾时它不能当权威 ⇒ 以实现为准（夹具照 4 行建，界面显示 4）。等用户确认后再决定要不要改稿 |
| 稿缺陷-2 | env-health-attention | 回滚卡只有 2 行（「6 个会话 · 台账 · 上限」并成一行，没有开关行） | 与 env-health 的 3 行结构不一致；同一张卡在两态里用不同结构，实现无从同时满足 | **不改实现，记「稿缺陷·结构性不一致」**。理由：强行满足 attention 态会让 health 态变形。像素比里这一屏的对应块按 `state-mismatch` 同类处理 |
| 稿缺陷-3 | env-health-attention | 会话体检卡主数字 = 「需处理 3 条」，总数「128 条」挪到说明行 | env-health 同一张卡主数字 = 「128 条」+ 徽章「需处理 0 条」 | **已裁：按稿实现**（有需处理项就切主数字）→ 已在第五轮落地（`caf33aa9` + `sessionCardHeadline` + 4 例单测），两屏文字与稿逐字一致 |

### 3. 施工单可执行性自检（§十二 前三项逐条：工兵只改 CSS 能不能吃到）

**先说结论**：三项里 **只有「指标卡」是真的只改 CSS**；「徽章」与「分段项」都**需要一行 tsx 前置**（不是改样式，是给一个作用域挂点），而且这一行**三个共享件共用同一个挂点**。

| # | 项 | 元素级 | CSS 可吃？ | 为什么 / 需要什么 | 改了会不会漏到别的页 |
| --- | --- | --- | --- | --- | --- |
| 1 | **徽章** 327 | 327 | ❌ **需 tsx（1 行）** | `[class*="badge"]` 是 `Badge` 原语，**20+ 个 tsx 在用**（home / history / import / market / consult / library / recovery…）。env 要的 600 / 圆角 8 / info 色不能写进基类 | 写基类必漏（全站徽章一起变） |
| 2 | **指标卡** 128 | 128 | ✅ **只改 CSS** | `metricGrid / metricCard / metricValue / metricLine / metricEnter` **只有 `HealthCards.tsx` 一处用**（已 `grep` 确认）。直接改值，风险 0 | 不会 |
| 3 | **分段项** 110 | 110 | ⚠️ **CSS 可吃，但要作用域** | `segGroup / segItem` 定义在 `common/primitives/ui.tsx` 的 `Segmented`，**5 处**在用（EnvironmentPanel / MarketPanel / MarketImportReview / SyncDiffView / SyncSettingsDialog）。直接改会动市场与同步页的分段条 | 写基类必漏（5 处） |
| 4 | 环境页根 `.viewBody` | 110 | ⚠️ 同上 | `viewBody` 被 19 个 tsx 共用；同步页这轮已经用 `.syncViewBody` 作用域化 | 写基类必漏（19 处） |
| 5 | 分段项·选中 / 分段导航底色 | 44 + 33 | ⚠️ 同 #3 | 同一个 `Segmented` 原语 | 同 #3 |

### 4. 一个挂点解决三项：`.envPage`

环境页的整棵子树（含 `RecoveryPanel` / `HealthCards` / 弹窗）都挂在 `EnvironmentPanel` 的根 `<div className={css.viewBody}>` 下。所以：

| 谁 | 做什么 | 量 |
| --- | --- | --- |
| **工兵（1 行 tsx + CSS）** | `EnvironmentPanel.tsx` 根改成 `className={`${css.viewBody} ${css.envPage}`}`；CSS 新增 `.envPage`（块本身可空） | 1 行 tsx |
| **工兵（纯 CSS）** | 之后四组全部写成后代选择器：`.envPage .badge { font-weight:600; border-radius:8px; }`、`.envPage .segItem { line-height:18.75px; white-space:normal; }`、`.envPage .segGroup { background:rgb(235,238,242); }`、`.envPage { font-size:13px; line-height:19.5px; padding:10px; gap:12px; overflow:auto; }` | CSS 4 组 |
| 效果 | 徽章 327 + 分段 110+44+33 + 环境页根 110 = **624 元素级 / 约 20 条声明**，全部落进 env 作用域，**不影响 sync 的 `.syncViewBody` 与 market 的 Segmented** | — |

> 给工兵的一句话：**`.envPage` 这个挂点加上之后，env 的 624 条全变成纯 CSS**，不需要给 Badge / Segmented 加 className 透传，也不用碰基类。

### 5. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：裁决 B 落地（纯函数 + 四组合单测）· `typecheck` 0 · `node --test src/ui/rollback/rollback-view.test.ts` **34 pass / 0 fail** · 文案差 health 2→1 · 裁决 A 记档（未改实现）· 可执行性自检三项全部给出结论与依赖
- **FAIL**：无
- **NOT VERIFIED**：① 施工单未执行（样式值归工兵）· ② `.envPage` 挂点未加（要工兵动 1 行 tsx，我不写 CSS 也不给自己派样式活）· ③ 稿缺陷-3（有事态主数字切不切）待裁 · ④ 12 屏 `compare_design` 未量（本轮验收口径是数字与稿一致 + 文案差下降）

## 十四、第五轮（2026-12-09 22:5x）：会话卡主数字随状态切换 + `.envPage` 挂点

### 1. 裁决 3（按期实现「有异常先看异常」）

| 落点 | 改动 |
| --- | --- |
| `src/ui/session/session-inventory-view.ts` | 新增纯函数 `sessionCardHeadline(summary)`：`needsAttention` = 四档非 ok 之和（`blocksStartup/unloadable/nextRequestFails/invisible`），夹在 `[0, total]`；`headlineIsAttention = needsAttention > 0` |
| `src/client/environment/maintenance/HealthCards.tsx` | 主数字按 `headlineIsAttention` 二选一；有异常时**只出 1 行**说明（`结构已校验 N 条 · 深度校验 M 条`）、不挂徽章；无异常时维持「总数 + 徽章 + 两行」 |
| `src/client/locales/sessions.ts` | 新增 `environment.health.session.line1Attention`（zh 逐字用稿的句子，en 补齐） |
| **夹具修正**（顺带发现） | 夹具里 `bySeverity` 原来写成 `{ok, warn, error}` —— **那不是真实形状**（真实是 `blocksStartup|unloadable|nextRequestFails|invisible|ok`，`src/core/session-health.ts:22`）。旧代码靠 `total - ok` 倒推才「看起来对」。已改成真实形状（有异常态 = `nextRequestFails:3`） |

**单测 4 例**（`session-inventory-view.test.ts`，27 pass）：无异常/有数据、无异常/零数据、有异常/总数 128、四档齐全 + 总数不足时夹紧（信息不全时不许编一个比总数大的数）。

**两屏实渲染（与稿逐字对）**

| 屏 | 会话体检卡（实现） | 稿 |
| --- | --- | --- |
| env-health | `128 条` / `[需处理 0 条] 结构已校验 128 条` / `深度校验 96 条 · 未深校验 32 条` | 同 |
| env-health-attention | `需处理 3 条` / `结构已校验 128 条 · 深度校验 96 条` | 同 |

回滚卡两屏也都已是 `启用回合自动留点：关 · 上限 每会话 20 / 全局 50`（第四轮的 `rollbackActive` 修复）。

**style-diff 前后**

| 屏 | 改 | 缺 | 多 | 文案 |
| --- | --- | --- | --- | --- |
| env-health | 159 → **159** | 1 | 0 | 1 → **1** |
| env-health-attention | 204 → **204** | 3 | 1 | 2 → **1** |

「改」不变（这是行为不是样式）。文案剩 **2 组唯一**，都是稿缺陷：`6 个会话 vs 4`（稿缺陷-1）、attention 态回滚卡少一行造成的错位（稿缺陷-2）。

### 2. `.envPage` 挂点（1 行 tsx，已在 HEAD）

`EnvironmentPanel.tsx` 根：`<div className={[css.viewBody, css.envPage].filter(Boolean).join(' ')}>`
—— 现在 `css.envPage` 还没在 CSS 里定义，`filter(Boolean)` 会把它滤掉，**当前渲染零变化**；工兵加上 `.envPage` 后自动生效。

### 3. 交给工兵的四组声明清单（共 20 条，全部写成 `.envPage` 后代选择器）

> 写法约束（照仓库守卫）：颜色一律经 `--cm-*` 或 `color-mix(in srgb, var(--cm-*) N%, transparent)`，**不要写字面量 rgb**（`css-token-guard` 会拦）；下面的「目标值」是稿的真实色值，token 由工兵按 `DESIGN.md` 选。

**组 A · `.envPage`（环境页根，覆盖 `.viewBody` 基线）** — 命中 11 屏 ×10

| # | 属性 | 稿值 | 当前（`.viewBody`） |
| --- | --- | --- | --- |
| A1 | `font-size` | 13px | 14px |
| A2 | `line-height` | 19.5px | 21px |
| A3 | `padding-right` | 10px | 0 |
| A4 | `padding-bottom` | 10px | 0 |
| A5 | `padding-left` | 10px | 0 |
| A6 | `row-gap` | 12px | 10px |
| A7 | `column-gap` | 12px | 10px |
| A8 | `overflow` | auto | visible |

> 顶部 padding 两边都是 0，**不要写**；若写简写请用 `padding: 0 10px 10px`。

**组 B · `.envPage .badge`（徽章）** — 9 屏，327 元素级

| # | 属性 | 稿值 | 当前 | 备注 |
| --- | --- | --- | --- | --- |
| B1 | `font-weight` | 600 | 400 | 41 命中 |
| B2 | `border-radius` | 8px | 5px | 四角各 36 命中 |
| B3 | `line-height` | 18px | 21px | 5 命中 |
| B4 | `padding-left` / `padding-right` | 6px | 0 | 各 5 命中 |
| B5 | `color`（info 档） | `rgb(42,93,158)` | `rgb(57,103,199)` | 5 命中；用 token 表达 |
| B6 | `background-color`（info 档） | 同色 8% | 同色 10% | 用 `color-mix` |

**组 C · `.envPage .segGroup`（分段条容器）** — 11 屏 ×3

| # | 属性 | 稿值 | 当前 |
| --- | --- | --- | --- |
| C1 | `background-color` | `rgb(235,238,242)` | `rgb(38,49,72 / .06)`（用 token 表达） |
| C2 | `font-size` | 13px | 14px |
| C3 | `line-height` | 19.5px | 21px |

**组 D · `.envPage .segItem` / `.envPage .segItem[data-active]`** — 11 屏，段项 110 + 选中 44

| # | 属性 | 稿值 | 当前 | 适用 |
| --- | --- | --- | --- | --- |
| D1 | `line-height` | 18.75px | 21px | 两态 |
| D2 | `white-space` | normal | nowrap | 两态 |
| D3 | `color` | `rgb(91,96,104)` | `rgb(97,102,107)` | 未选中（差 6 阶，肉眼几乎不可见，最后做） |
| D4 | `font-weight` | 600 | 500 | 两态 |
| D5 | `border-radius` | 12px | 8px | 两态 |
| D6 | `box-shadow`（选中） | `0 1px 2px rgba(0,0,0,.08)` | 三层阴影 | 只选中态 |

**合计 8 + 6 + 3 + 6 = 23 条声明**（约 20），覆盖 **624 元素级**。改完 env 12 屏里「骨架 13 + 徽章 77 + 分段 15 + 骨架类」几组一次掉完，而 sync / market 一点都不动。

### 4. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：行为落地 + 4 条单测（27 pass / 0 fail，退出码 0）· 两屏卡内文字与稿逐字一致（含主数字切换）· 夹具 `bySeverity` 形状修正 · `.envPage` 1 行在 HEAD · 四组声明清单 23 条齐 · `typecheck` 0 · `build` 0 · style-diff 退出码 0
- **FAIL**：无
- **NOT VERIFIED**：① 23 条声明未填值（样式值只归工兵）· ② 文案差剩 2 组，都是稿缺陷，等用户确认稿要不要改 · ③ 12 屏 `compare_design` 未量（本轮验收口径不是像素门）

## 十五、第六轮：env 12 屏 `compare_design` 实测（1280×800 · main 槽位）

### 0. 口径先说清

- 12 屏全部按 **页面态** 比：env 12 个 html 里只有 `env-cleanup` 有 `dsh-states`（`confirm,done`），其余 `data-for` / `data-state` 均为 0（同步页重构已用 `--list-states` 核过）。所以「档」这一列对 11 屏是**稿的 baked 页面态**，不是「无态」。
- `env-cleanup` 按 **`confirm`** 比（夹具重放的是「立即清理」弹层；`done` 态没重放）。
- 尺寸 1280×800，只比外壳里的 main 槽位（562×664）。

### 1. 12 屏真实百分比

| # | 屏 | 用的哪档 | 差异 | 主因（四分类） |
| --- | --- | --- | ---: | --- |
| 1 | `env-health` | 页面态（baked） | **17.8 %** | **混合**：稿把外壳画进槽位（nav+status = 11.2pp）+ 缺状态带（4.8pp）+ 卡片内距/字号（≈2pp） |
| 2 | `env-health-attention` | 页面态 | **19.5 %** | 混合：nav+status 11.2pp + **缺待办块（161px，面积 24.3pp 上界）** + 缺状态带 |
| 3 | `env-profiles` | 页面态 | **21.5 %** | 结构差：实现多出「运行状态 / 新建档案」两段 + 顶部空白（稿是一行紧凑表头） |
| 4 | `env-profile-drawer` | 页面态（抽屉） | **42.5 %** | 结构差：稿是**右侧抽屉 + 无全屏遮罩**，实现是**居中弹窗 + 全屏 mask** |
| 5 | `env-space` | 页面态 | **19.8 %** | 结构差：稿两列（盘上有什么 ｜ 哪些会被带走），实现单列 + 明细表 |
| 6 | `env-cleanup` | `confirm` | **93.2 %** | 夹具限制 + 结构：实现 `dialogMask` 铺满 562×664，稿只在页内画一张卡（还有 96.4 MB 等条目是稿有实现无的清单行） |
| 7 | `env-incident-drawer` | 页面态（抽屉） | **30.0 %** | 结构差：稿 drawer + `p-backcol` 背板；实现没有抽屉，处置 UI 长在维护页里 |
| 8 | `env-repair` | 页面态 | **12.7 %** | 结构差（3 张进入卡 ↔ 维护整页），但**是全 env 最低** |
| 9 | `env-repair-layout` | 页面态 | **19.3 %** | 结构差：缺 `p-keep` / `p-radio` 重复 id 选择块，实现给「没有条目」空态 |
| 10 | `env-repair-sessions` | 页面态 | **19.9 %** | 结构差：缺 `p-stats` 体征条与待处理会话行列表 |
| 11 | `env-rollback` | 页面态（台账） | **58.4 %** | 结构差：稿**页内**台账，实现**弹窗 + 全屏 mask** |
| 12 | `env-rollback-preview` | 页面态 | **60.4 %** | 同上 + 稿的文件表（4 行）实现没有 |

**算术平均 35.4 %**（424.4/12）。**只有 `env-repair` 12.7 %、`env-health` 17.8 %、`env-health-attention` 19.5 %、`env-space` 19.8 %、`env-repair-layout` 19.3 %、`env-repair-sessions` 19.9 % 六屏在 20 % 内**；4 个弹窗/抽屉屏（cleanup / profile-drawer / rollback / rollback-preview）全在 42–93 %，全部由「遮罩 + 容器形态」主导。

### 2. `env-health` 主块诊断（实测，不是估算）

用 Chromium 在稿与夹具同尺寸量真实盒子（`.tmp/night-env/measure-health.mjs`）：

| 块 | 稿 | 实现 | 占槽位（÷664） | 判定 |
| --- | --- | --- | ---: | --- |
| `.ev-nav` 页签条（首页/产物库/同步/环境 + 4 个图标） | **562×44** | **不存在** | **6.63 pp** | **稿把外壳画进了槽位**；真产品这条在 `shellNav`，main 槽位里没有 |
| `.ev-status` 底部状态条（「空闲」） | **546×30** | **不存在** | **4.52 pp** | 同上（真产品在 `statusBar`） |
| `.p-band` 状态带（「本机状态正常…」） | 542×33 | **不存在** | **4.79 pp** | **真结构差**（`HealthCards` 没渲染 band） |
| `.p-metrics` 四卡栅格 | 542×350，2 列 × 265×169，gap 12 | 542×369，2 列 × **265×169**，gap **12**，`display:grid` | 0 | **已一致**：外盒尺寸、列数、gap **逐像素相同** |
| `.ev-body` 内距 | `0 10px 10px 10px`，gap 12 | `0 10px 10px 10px`，gap **12** | 0 | 已一致（§十二 里「padding 10 vs 0」的条目是**映射取到了第二个 `viewBody`**（面板 + 面板内 `RecoveryPanel` 各有一个），属映射瑕疵，不是实现差） |
| 卡片内距 / 字体 | padding 14/16、13px/19.5 | padding 12、14px/21 | — | **CSS 可改**（剩余唯一真 CSS 面） |

**`env-health` 17.8 % 的归因（可加性上界）**：nav 6.63 + status 4.52 + band 4.79 = **15.94 pp**；剩 ~1.9 pp 是卡片内距与字号。

**改一处掉几 pp（判断）**

| 改动 | 性质 | 预计掉 | 依据 |
| --- | --- | ---: | --- |
| 把像素比从「整槽位」改成「`.ev-body` 区域」 | **测量口径**（不碰实现/夹具） | **−11.2 pp** → env-health 约 **6.6 %** | nav+status 的实测面积 |
| 页面里补状态带 `.p-band` | 结构（tsx，W154） | −4.8 pp | 33/664 |
| `.envPage .metricCard` 内距 12→14/16、字号 14→13 | **纯 CSS**（23 条那批） | −1.5~2 pp | 卡外盒已相同，只差内距与字 |
| （attention）补待办块 `.p-todo` | 结构（tsx） | 上界 −24.3 pp（161px） | 缺失块的面积，实测 diff 是 19.5 %，实际收益低于上界 |

> **给明天排序的一句话**：env 的 12 屏里，**11 pp 是「稿把外壳画进槽位」的测量口径**，不是任何人的实现差；剩下才是 band / todo / 抽屉形态这些结构差 + 约 2 pp 的 CSS。先定口径再动手，否则工兵按 17.8 % 去改卡片，最多只能掉 2 pp。

### 3. 与「改」条数的关系（两把尺子别混）

env 12 屏「改」2007 / 唯一 507（真待改 449）是**逐声明**尺子；本节是**像素**尺子。两者不单调对应：`env-cleanup` 改 65 条但像素差 93.2 %（遮罩），`env-rollback` 改 302 条、像素 58.4 %（弹窗）。**施工单按「改」排，像素门按本节排**，不要互相替代。

### 4. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：12 屏逐屏 `compare_design`（各给真实百分比 + 四分类主因）· `env-health` 主块用实测盒子定量（nav/status/band/栅格四组，含两处「已一致」的证伪）· 档位逐屏写明（11 屏页面态 / 1 屏 `confirm`）
- **FAIL**：12 屏里无屏进 10 %；4 个弹窗/抽屉屏 42–93 %，在容器形态改掉前不可比
- **NOT VERIFIED**：① 「改一处掉几 pp」中 band/todo 两行是**面积上界推算**（无法在不改实现的前提下做实测，没有为此造假数字）；② `env-cleanup` 的 `done` 态仍未重放；③ 只碰 audit，未跑 typecheck/build（本轮无 `src/**` 改动）

## 十六、第七轮：按 `.ev-body` 口径重测 env 12 屏（双口径对照）

### 0. 怎么量的（`compare_design` 只比整槽位，所以自建成对像素比）

`audit` 侧脚本 `.tmp/night-env/env-body-diff.mjs`：同一个 Chromium 打开稿（1280×800）与夹具（562×664），
稿按**实测盒子** clip（`.ev-body` / 环境带 / 卡栅格），夹具按整页截，两边裁到同宽同高后在页面内用 Canvas
逐像素比（每通道阈值 8，容忍字体抗锯齿）。

**对照组校准**：脚本同时输出「整槽位」一列，与 `compare_design` 逐屏对得上（17.7↔17.8、19.5↔19.5、
22.3↔21.5、42.7↔42.5、93.2↔93.2、58.5↔58.4、60.6↔60.4……），**同一把尺子**，差异 ≤0.8pp（阈值口径不同）。

### 1. 12 屏双口径

| 屏 | 整槽位（已知） | **`.ev-body`** | 外壳占 | 主因 |
| --- | ---: | ---: | ---: | --- |
| `env-repair` | 12.7 % | **9.3 %** ✅ | 11.14 pp | 结构差（3 张进入卡 ↔ 维护整页），但**按新口径已达标** |
| `env-health` | 17.7 % | 15.9 % | 11.14 pp | 缺状态带 5.7 pp + 卡内排版 8.2 pp（见 §2） |
| `env-repair-sessions` | 19.8 % | 17.5 % | 11.14 pp | 缺体征条与行列表（结构） |
| `env-repair-layout` | 19.4 % | 17.6 % | 11.14 pp | 缺重复 id 选择块（结构） |
| `env-health-attention` | 19.5 % | 17.7 % | 11.14 pp | 缺待办块 24.3 pp 面积（结构）+ 状态带 + 卡内排版 |
| `env-space` | 19.9 % | 18.2 % | 11.14 pp | 稿两列 ↔ 实现单列（结构） |
| `env-profiles` | 22.3 % | 19.9 % | 11.14 pp | 实现多出「运行状态 / 新建档案」两段（结构） |
| `env-incident-drawer` | 29.3 % | 27.8 % | 11.14 pp | 稿抽屉 + 背板 ↔ 实现维护页（结构） |
| `env-profile-drawer` | 42.7 % | 43.9 % | 11.14 pp | 稿侧抽屉 ↔ 实现居中弹窗 + 全屏 mask |
| `env-rollback` | 58.5 % | 58.7 % | 11.14 pp | 稿页内台账 ↔ 实现弹窗 + mask |
| `env-rollback-preview` | 60.6 % | 60.3 % | 11.14 pp | 同上 + 文件表缺 |
| `env-cleanup` | 93.2 % | 94.1 % | 11.14 pp | 实现 mask 铺满 ↔ 稿只在页内画卡 |

**结构差屏（4 个弹窗/抽屉）的 body 口径反而更高**：裁掉 nav/status 后分母变小，而这两条原本在两边都是「同色空白」，去掉它们等于把差异放在更小的分母上。**口径修正只对「页面型」屏有正向意义**，弹窗屏的差本质是容器形态，换口径不改变结论。

**首次有屏达标**：`env-repair` 按 `.ev-body` 口径 **9.3 %**，进 10 % 门。它是「结构差屏」这一点不变（稿 3 张进入卡 ↔ 实现整页维护），但按群口径它已达门槛。

### 2. `env-health` 分解（实测，不是推算）

| 区域 | 面积占 body | 实测差 | 折算占到 body 差 |
| --- | ---: | ---: | ---: |
| 状态带 `.p-band`（实现没有） | 33 px = **5.7 pp** | **99.8 %** | 5.7 pp |
| 四卡栅格（**对齐后**再比，542×350） | 60 % | **13.7 %** | 8.2 pp |
| 分段行 + 间隙 | 余下 | — | ≈2.0 pp |
| **合计** | 100 % | — | **15.9 pp** ✅ 与 body 实测吻合 |

**修正我上一轮的判断（§十五 说「卡内排版只值 1.5~2 pp」—— 错了）**：卡外盒虽然逐像素相同（265×169、gap 12、两列），
但**卡内是文字密集型**，内距 12 vs 14/16、`metricValue` 行高 21 vs 27、`metricLine` 18.75 vs 20、`metricEnter` 12.5/21 vs 12/18
——每一行字偏 1~3 px，几乎每个字形像素都不同。**卡内排版对像素的贡献是 8.2 pp，不是 2 pp。**

### 3. 给工兵的组 E（卡内排版，4 条，预计占 8.2 pp 里的大头）

写法同 `.envPage` 后代选择器（不改基类）：

| # | 选择器 | 属性 | 稿值 | 现值 |
| --- | --- | --- | --- | --- |
| E1 | `.envPage .metricCard` | `padding` | `14px 16px` | `12px` |
| E2 | `.envPage .metricCard` | `border-radius` / 边框色 | `16px` / 12 % 黑 | `12px` / 4 % |
| E3 | `.envPage .metricValue` | `line-height` | `27px` | `21px` |
| E4 | `.envPage .metricLine` / `.metricEnter` | `line-height` | `20px` / `18px`（enter 另加 `white-space:nowrap`） | `18.75px` / `21px` |

> 这 4 条不能只靠「改值」判断收益 —— 改完必须重跑本节脚本（`.ev-body` 一列），因为它是文字对齐问题，不是盒子问题。

### 4. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：12 屏双口径数字（整槽位 + `.ev-body`）+ 外壳 11.14 pp 逐屏一致 · 对照组与 `compare_design` 逐屏吻合（同一把尺子）· `env-health` 差异三块分解（带子 5.7 / 栅格 8.2 / 其余 2.0，合计对上 15.9）· **`env-repair` 9.3 % 首次达标** · 自我更正「卡内排版 1.5~2 pp」的错误估计
- **FAIL**：12 屏里只有 1 屏（`env-repair`）进 10 %；`env-health` 15.9 % 未达标；4 个弹窗/抽屉屏 43–94 %
- **NOT VERIFIED**：① 组 E 的实际像素收益未测（样式值只归工兵，我不写 CSS）· ② 「状态带 5.7 pp」是「缺了就差这么多」的上界，补齐后仍会有内容差 · ③ 只碰 audit，未跑 typecheck/build（本轮无 `src/**` 改动）

## 十七、第八轮：组 E 复测（阻塞）+ `env-cleanup` done 态结论 + 容器形态诊断

### 0. 先纠正一条归属（有人点名我用 `git add -A` 卷了映射）

群里说 `53c35fe3`（我的提交）用 `git add -A` 卷进了 `sync-restore-objects` 的映射条目。**证据不支持这个归属**：

| 核查 | 结果 |
| --- | --- |
| `git show --name-only 53c35fe3` | **只有 1 个文件**：`audit/out/night-env.md` |
| 我今晚 11 个提交里带 `style-map` 的 | **0 个**（`git log --grep` 空） |
| `sro.dialog` 首次出现的提交 | **`b23e3589`**（`audit(market-chat): 深色施工单…`，不是我） |

我这边的每一次提交都是 `git add <具体路径>` + `git commit -m`（不带 `-a`），`style-show --name-only` 每次都核过。
**`add -A` 这个习惯我认同要禁**（Chief 说得对），但这一笔不是我的。建议用 `git log -S 'sro.dialog' --oneline -- style-map.json` 复核，一条命令就能定位。

### 1. ① 组 E 复测：**阻塞**（不是我没做）

`git log --oneline -6 -- src/client/config-manager.module.css` 最新仍是 `166f6884`（market 徽章），**没有 `.metricCard` 相关提交**。
所以 `env-health` / `env-health-attention` 的 `.ev-body` 一列仍是 §十六 的数：**15.9 % / 17.7 %**（组 E 前）。
工兵一提交，我这边跑一次 `.tmp/night-env/env-body-diff.mjs` 就能出「组 E 后」——脚本已就绪，不需要再改。

### 2. ② `env-cleanup` 的 `done` 态：**实现缺该渲染单元**

**稿的 done 态长什么样**（`env-cleanup.html:2` 是 `<html data-state="confirm">`，两态写在同一个 DOM 里，CSS 按 `data-state` 分流；`done` 块从第 116 行起）：

| 元素 | 内容 |
| --- | --- |
| 整屏容器 | `.p-done` + `.p-scrim`（页内遮罩，非全屏 mask） |
| 卡头 | 「已清理」+ 徽章 `ok`「释放 362 MB」 |
| 说明行 | 「删除 758 个文件 · 跳过 2 项」 |
| 明细行 ×2 | `临时暂存\old.tmp` —「本来就不存在（不计失败）」；`市场缓存\lock` — 徽章 `warn`「被占用，已跳过」 |
| 尾注 | 「遗留数据不参与清理，需自行处理 —— 去空间页」 |

**实现侧有没有对应渲染单元**：**没有**。`DiskUsageCard.tsx` 清理完成后只做两件事（行号为证）：
- `L117 setReport(result.report)` —— 刷新同一张磁盘卡的数字；
- `L124-127 toast.ok(...)/toast.warn(...)` —— 用 toast 说「释放多少 / 跳过几项」。

**结论**：`env-cleanup` 的 `done` 档**不可测**，不是夹具没重放，是**实现没有结果页**。现在的 93.2 %（整槽位）/ 94.1 %（`.ev-body`）是 `confirm` 档的数，如实标注为「该档唯一可比态」。
要做 done 档得**新增一个结果渲染单元**（结果卡：释放体积 + 删除/跳过计数 + 逐条跳过明细 + 遗留数据尾注），归结构差，不进 CSS 施工单。

### 3. ③ 4 个弹窗/抽屉屏的容器形态诊断（harness-only，`addStyleTag` 注入，不建临时文件）

三档对照：现状 → **去全屏遮罩** → **再按稿的盒子摆**（`left/top/width/height` 取稿同名区块相对 `.ev-body` 的实测值）。

| 屏 | 现状 `.ev-body` | 去遮罩 | 遮罩值 | 再按稿盒子 | 位置值 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `env-rollback` | 58.7 % | **22.2 %** | **36.5 pp** | 22.8 % | −0.6 pp（无收益） |
| `env-rollback-preview` | 60.3 % | **26.1 %** | **34.2 pp** | 25.4 % | +0.6 pp（无收益） |
| `env-profile-drawer` | 43.9 % | **28.9 %** | **14.9 pp** | 32.6 % | **−3.6 pp（反而更差）** |

**三条结论**：

1. **全屏遮罩是弹窗屏最大的单一因素**：rollback 两屏 **34–36.5 pp**，profile-drawer 14.9 pp。稿这两屏**没有全屏遮罩**（rollback 是页内台账，drawer 是侧抽屉 + 页面仍可见）。
2. **位置几乎不值钱**（≤0.6 pp）；`profile-drawer` 按稿抽屉盒子摆反而 **差 3.6 pp** —— 因为弹窗内容是给居中的 480 宽盒子排的，塞进右侧 340 宽抽屉会挤坏。
3. **明天要不要动实现**：值钱的是「不再用全屏 mask」。若把 rollback 改成页内台账、profile-drawer 改成右侧抽屉（无 mask），两屏各有 **34 pp / 15 pp** 的空间；**只挪位置没有意义**。

`env-incident-drawer` 不在这张表里：实现根本没有弹窗/抽屉（处置 UI 长在维护页），**无 mask 可去**，它的 27.8 % 全是「缺抽屉容器 + 背板」的结构差。

### 4. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：`done` 态定性到「实现缺渲染单元」（带稿块清单与实现行号）· 容器形态三档诊断（遮罩 14.9/34.2/36.5 pp，位置 ≤3.6 pp 且 drawer 反向）· 归属核查（`53c35fe3` 单文件、我 0 个提交碰过 `style-map`、`sro.*` 源于 `b23e3589`）
- **FAIL**：组 E 未复测（上游未提交，非我方可控）
- **NOT VERIFIED**：① 组 E 后像素（等 `config-manager.module.css` 出现 `.metricCard` 提交）· ② `env-cleanup` done 档（实现无该态）· ③ 遮罩诊断为注入样式所得，与「真做成页内台账」的最终像素仍有差距（内容布局会再变）

## 十八、第九轮：组 E 复测 —— **单独落地会让像素变差，根因是栅格被撑破**

### 1. 组 E 前后（同一脚本 `.tmp/night-env/decompose-health.mjs`，`.ev-body` 口径）

| 屏 | 组 E 前 | 组 E 后 | 卡栅格对齐后 | 判定 |
| --- | ---: | ---: | ---: | --- |
| `env-health` | 15.9 % | **15.9 %** | 13.7 % → **16.9 %** | 净变差 |
| `env-health-attention` | 17.7 % | **18.0 %** | 15.0 % → **15.5 %** | 净变差 |

整槽位口径同步：17.7 → 17.7（健康）/ 19.5 → 19.5（有事态）。
**「改」条数会掉，像素不会掉** —— 今晚第三次撞到同一件事（前两次：market 徽章、push-preview）。

### 2. 根因（实测卡盒，不是猜）

组 E 落地后，四张卡从 `265×169`（两边逐像素相同）变成**宽窄不等、行高不等**：

| | 组 E 前 | 组 E 后 | 稿 |
| --- | --- | --- | --- |
| 卡盒 | 265×169 ×4（均匀） | **225×176 / 305×176 / 225×156 / 305×156** | 265×169 ×4 |
| 栅格 | 542×350 | 542×363 | 542×350 |

机制：`.metricGrid` 用的是 `1fr` 两列，而 `1fr` 的隐含最小值是 `auto`（= min-content）。组 E 的 `E4` 给 `metricLine` / `metricEnter` 加了 **`white-space: nowrap`**，把每张卡的 min-content 撑大；栅格于是按内容分配列宽 → 两列变 225 / 305（不等），行高也被内容顶成 176 / 156。

**这是 CSS 布局的经典坑（`1fr` 被 min-content 撑破），不是组 E 的值写错了** —— 值确实与稿一致（14/16、圆角 16、行高 27/20/18 都已实测确认）。

### 3. 修法验证（注入式实测，四档）

| 组合 | 卡盒 | 栅格差 |
| --- | --- | ---: |
| 现状（只有组 E） | 225×176 / 305×176 / 225×156 / 305×156 | 15.9 % |
| 两列 `repeat(2, minmax(0,1fr))` | **265×176 / 265×176 / 265×156 / 265×156** | 14.5 % |
| ＋ `grid-auto-rows: 169px` | **265×159 ×4（等高）** | **13.6 %** |
| ＋ `grid-auto-rows: 1fr`（等高但按内容） | 265×176 ×4（栅格 383 高） | 14.5 % |

**结论：组 E 要配上两条栅格约束才净赚**——
```css
.envPage .metricGrid {
  grid-template-columns: repeat(2, minmax(0, 1fr));  /* 必须 minmax(0,1fr)，不能用 1fr */
  grid-auto-rows: 169px;                              /* 与稿两行各 169 同高 */
}
```
加上后卡栅格 **16.9 % → 13.6 %**（比组 E 之前的 13.7 % 还略好），且卡盒回到稿的 265 宽、四张等高。
**若不加这两条，建议只保留 E3/E4 的行高、回滚 E1 的 padding 与 E2 的描边** —— 但那样文字密集区对不齐，收益不完整。**推荐加约束，不回滚。**

### 4. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：组 E 前后双屏双口径实测（含卡栅格一列）· 根因定位到具体属性（`white-space:nowrap` × `1fr` 的 min-content 撑破，带卡盒数字）· 修法四档注入验证（13.6 % 为最优，且优于组 E 前）· 值本身与稿一致（14/16、r16、27/20/18）
- **FAIL**：组 E 单独落地让两屏像素各变差 0 / 0.3 pp（栅格 −3.2 pp），需补栅格约束才能兑现收益
- **NOT VERIFIED**：补上两条约束后的**最终像素**要等工兵写入后复跑（本轮是注入式验证，不是落地验证）；`env-health-attention` 的待办块 (`.p-todo`) 仍缺，那 5.7 pp 上界还在

## 十九、第十轮：`.ev-body` 度量工具入仓 + 12 屏修正数 + 组 E 的真实收益（含一次自我更正）

### 1. 工具入仓：`audit/pixel-diff.mjs`（可复算）

前面几轮 `.ev-body` 的数只有我一个人能跑，这是硬伤。现已入仓：

```
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-health --clip .ev-body
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-health --clip slot      # 对照组（= compare_design 口径）
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-cleanup --clicks 立即清理
node docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs --screen env-rollback --clicks "查看回滚点" --json out.json
--clip <选择器> | slot   --design-state <token>   --threshold 8   --clicks a,b   --inject "<诊断CSS>"   --space <空间>
```

口径（写在文件头）：稿 1280×800 按**实测盒子** clip → 夹具按**槽位内容区**（562×664）打开、再裁同框 → Canvas 逐像素、每通道阈值 8。

**尺子证明（本轮实跑输出）**：
```
env-health · .ev-body → 14.96%（比对框 562×582，阈值 8）
env-health · slot     → 17.44%（比对框 562×664，阈值 8）    ← compare_design 同屏 17.8% ⇒ 差 0.36pp（≤0.8 ✅）
```
> 前几版脚本有个方法缺陷：夹具视口被设成 clip 高度（582），等于把面板挤矮、改变 flex/grid 伸缩。现已改成「夹具恒为槽位内容区，只裁比对框」，本节数字是修正后的。

### 2. 12 屏修正数（工具口径，替换 §十六 的旧数）

| 屏 | 旧（§十六/§十七） | **工具（修正）** |
| --- | ---: | ---: |
| `env-repair` | 9.3 % | **9.33 %** ✅ |
| `env-health` | 15.9 % | **14.96 %** |
| `env-health-attention` | 17.7 % | **17.04 %** |
| `env-repair-sessions` | 17.5 % | 16.80 % |
| `env-repair-layout` | 17.6 % | 17.02 % |
| `env-space` | 18.2 % | 18.46 % |
| `env-profiles` | 19.9 % | 19.97 % |
| `env-incident-drawer` | 27.8 % | 28.03 % |
| `env-profile-drawer` | 43.9 % | 42.53 % |
| `env-rollback` | 58.7 % | **52.76 %** |
| `env-rollback-preview` | 60.3 % | **55.38 %** |
| `env-cleanup` | 94.1 % | 94.26 % |

差最大的是两个弹窗屏（−6/−5 pp），因为旧脚本把 664 高的弹窗裁进 582 框、新工具先按 664 渲染再裁同框。**以本表为准**；`env-repair` 9.33 % 仍是 env 唯一达标屏。

### 3. 组 E 的真实收益：**工程对齐了，像素没有净改善**（更正 §十六）

三档 A/B（同一工具、同一屏，`--inject` 只作用在夹具页做对照）：

| 状态 | env-health | env-health-attention |
| --- | ---: | ---: |
| **现状（组 E + 栅格约束）** | **14.96 %** | **17.04 %** |
| 去掉栅格约束（`1fr 1fr` + auto 行高） | 15.41 % | 17.55 % |
| 去掉整批组 E（padding 12 / 无描边 / 行高继承 / 不 nowrap） | 14.94 % | 16.85 % |

三条读数一致指向一件事：
1. **栅格约束值 0.45 pp**（不加会更差），工兵的 `46a67236` 该保留；
2. **但整批组 E 相对组 E 之前是打平**（14.94 ↔ 14.96，attention 反而 +0.19）；
3. 所以 §十六 那句「卡内排版值 8.2 pp、是 CSS 可收的最大一块」**不成立** —— 那 8.2 pp 是「卡栅格区域内的残差」，主要来自**文本内容与字体度量的差异**（`4 个会话 vs 6 个会话`、`1,284`、字重/字距），不是 padding/行高这几个值能收的。**这条更正请以本轮为准。**

**env-health 剩下的 15 % 结构**：band 缺 5.7 pp（结构）+ 卡栅格残差 ~8 pp（内容/字体，CSS 收不动）+ 分段行与间隙 ~1.3 pp。
**结论**：env-health 想进门，CSS 这条路到头了；要么补 band（结构），要么承认「卡内文本口径已对齐、像素差来自内容差异」并入「稿/实现数据差」。

### 4. `env-cleanup` done 档：已落档，不再尝试

实现侧**没有 done 态渲染单元**（`DiskUsageCard.tsx` 清理后只 `setReport()` 刷数字 + toast，L117/L124-127），
稿的 done 块（「已清理」+ 释放 362 MB + 删除 758 个文件 · 跳过 2 项 + 两行跳过明细 + 遗留数据尾注）无对应物。
**结论：done 档不可测，归结构差**；现有 94.26 %（`.ev-body`）是 `confirm` 档的数。

### 5. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：工具入仓并可复算（两种口径实跑输出、对照组与 `compare_design` 差 0.36 pp）· 12 屏修正表 · 组 E 三档 A/B（含对 §十六 结论的更正）· done 档落档
- **FAIL**：组 E 未带来像素净收益（14.94 → 14.96）；`env-health` 仍 14.96 % 未达标；env 12 屏只有 `env-repair` 一门
- **NOT VERIFIED**：卡栅格残差 ~8 pp 的成因只归到「文本内容 + 字体度量」，未逐项拆（要逐字量字宽，成本高）；`--inject` 是诊断手段，不代表真改后的像素

## 二十、第十一轮：13.6% 与 14.96% 对齐 + env-health 最终账（CSS 到此为止）

### 1. 谁对：**14.96 % 对，13.6 % 作废**

用入仓脚本（`docs/plans/2026-12-08-ui-rebuild/audit/pixel-diff.mjs`）按**真实 CSS**（`46a67236`：组 E + 两条栅格）复跑：

| 命令 | 结果 |
| --- | --- |
| `--screen env-health --clip .ev-body` | **14.96 %** |
| `--screen env-health --clip slot`（对照） | 17.44 %（`compare_design` 17.5~17.8 ⇒ 差 ≤0.36 pp） |
| `--screen env-health-attention --clip .ev-body` | **17.04 %** |

**13.6 % 是我上一轮探针的两处方法错误**，不是工兵的数错：
1. 探针把夹具视口设成 clip 高度（582），**把面板挤矮**，改变 grid 行高与文字折行；
2. 探针两边裁剪原点不同（稿从 `.p-metrics` 顶裁、夹具从 `x=10` 偏移裁），不是同一块盒子。
两点叠加会系统性偏低约 1.3 pp。**以 14.96 % 为准**，`env-repair 9.33 %` 同样用入仓脚本复跑一致（逐位相同）。

### 2. 正式更正：§十六 那句「卡内排版值 8.2 pp、是 CSS 可收的最大一块」**收回**

依据不是推理，是实测天花板：把 style-diff 对 `env-health` 剩下的**全部**「改」声明（9 条组件 × 22 条声明：说明行 color/white-space、卡片标签 12/18/text-2、进入 12/text-2、分段项 500/text-2、徽章行高 19.2、分段条底色、卡描边 12 % 黑）一次性注入夹具再量：

| | 现状 | 注入「按稿全改」后 | CSS 天花板 |
| --- | ---: | ---: | ---: |
| `env-health` | 14.96 % | **14.82 %** | **−0.14 pp** |
| `env-health-attention` | 17.04 % | **17.01 %** | **−0.03 pp** |

**结论：剩下的差不是「值没对齐」，是文字本身不一样**（`4 个会话 vs 6 个会话`、`1,284`、`96/32` 这些内容差异，以及字体度量下的字形位置）。**把 CSS 改到「与稿逐条相同」，像素只能再降 0.14 pp。**

### 3. `env-health` 14.96 % 的最终分解

| 项 | 占 pp | 性质 | 能否靠 CSS 收 |
| --- | ---: | --- | --- |
| 缺 `.p-band` 状态带（33 px） | **5.7** | **结构**（`HealthCards` 不渲染 band） | ❌ 要加渲染单元 |
| 卡栅格区残差（文本内容 + 字体度量） | **≈8.2** | **内容/字体** | ❌ 实测天花板 0.14 pp |
| 分段行与间隙 | ≈1.0 | CSS + 少量结构 | 部分（已含在上面的 0.14 里） |
| **合计** | **14.96** | — | **CSS 可收 ≈0.14 pp** |

> 顺带澄清两条 style-diff 的**假差**（别让工兵去追）：
> `指标卡 width 231 vs 265`、`height 139 vs 159`、`环境页根 height 572 vs 654` —— 这三条是 **`box-sizing` 口径差**（稿 `content-box`、实现 `border-box`），两边**边框盒实测完全相同**（265×169 / 542×582）。

### 4. 「CSS 到头」的书面结论（本轮定稿）

1. **env 12 屏：纯 CSS 已无收益。** `env-health` 剩余 14.96 % 里 CSS 可收 0.14 pp；`env-health-attention` 0.03 pp。要再降只能动结构（band / 待办块 / 抽屉形态）。
2. **今晚最大值的一笔 CSS 已经是 `.envPage` 那批**（23 条声明 + 4 条组 E + 2 条栅格），它把「声明数」从 159 拉到 115 量级，但**像素从 15.9 只到 14.96**（−0.9 pp）—— 再次印证「声明数 ≠ 像素」。
3. **后续 env 的达路径只有结构**：补 band（−5.7 pp，上界）→ 再去掉待办块/抽屉这些形态差。**不要再派 CSS 单给 env。**
4. 全组同一结论已在别处得到印证：`sync-conflict` 差 1.1 pp 是稿三张卡、`sync-workdir` 差 0.0 pp 是实现多两个按钮、`market-browse` 徽章 −208 条而像素不动。

### 5. 本轮 PASS / FAIL / NOT VERIFIED

- **PASS**：两套数对齐（14.96 为准，13.6 作废并给出两处方法错误）· 对照组与 `compare_design` 差 ≤0.36 pp · 组 E 判断正式更正（实测天花板 0.14 pp 证伪「8.2 pp 可由 CSS 收」）· `env-health` 最终分解（结构 5.7 / 内容 8.2 / 其他 1.0）· 「CSS 到头」书面结论
- **FAIL**：`env-health` 仍 14.96 %，env 12 屏只有 `env-repair` 9.33 % 一门；本轮无纯 CSS 收益可交
- **NOT VERIFIED**：band 5.7 pp 是面积上界（不补渲染单元就测不到真值）；卡栅格 8.2 pp 只归到「内容 + 字体」，未逐字拆字宽（成本高、且已证明与 CSS 无关）
