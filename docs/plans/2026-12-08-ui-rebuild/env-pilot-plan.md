# 环境页试点 · Phase A 逐屏改造方案

> 产物：`env-pilot-plan.md`（本文件，唯一新增文件）。
> 作者：环境页重构 · 2026-12-08 · 唯一派活方：重构总队长。
> 开工前快照：`refs/agent-checkpoints/20261208-224039-env-S3-PhaseA`。
> 本轮**零代码改动**：`src/**`、`DESIGN.md`、`config-manager.module.css`、`tests/**` 一行未动。
> 所有数字由 `.tmp/env-pilot/*.mjs` 用 node 现算（PowerShell 统计在本仓库不可信，同一 `module.css` 被读出过 8683 与 9239 两个行数）。

---

## 0. 先看这张表：派工单里引用的审计口径有一半已经过期

派工单说「`env-ui.css` 547 行 + 12 屏 / 2115 行内联 `<style>`」。实测**不是这个状态**。设计目录 12 个 html 与 `env-ui.css` 的 mtime 全是 **19:42**，而审计读数时间戳是 **19:53:59**——审计的数是那次重生成**之前**的。

| 派工单 / 审计的旧口径 | 实测（2026-12-08 22:45，`node .tmp/env-pilot/census.mjs`） | 判定 |
|---|---|---|
| `env-ui.css` **547 行** | **753 行**（206 条规则 / 880 条声明） | 已被重写，+206 行 |
| 12 屏各带一份 **176 行**内联 `<style>`，合计 **2115 行** | 12 个块，合计 **51 行**；唯一内容只有 **3 份**，唯一规则 **3 条** | P3-3 **已不成立** |
| 内联块 **79%–93% 死规则** | 51 行里死规则 **1 条**（`.ev-title-note`，4 条声明 / 2 个块） | P3-3 **已不成立** |
| 行内 `style` 属性 **41 处** | **40 处**（margin 31 / width 4 / grid 2 / flex 2 / color 1） | P3-4 基本不变，少 1 处 |
| `--dsh-emphasis` **引用 12 处、定义 0 处**（P0-4，开关变绿） | 设计目录 **0 引用 0 定义**；`module.css` **0 引用 0 定义** | P0-4 **已不存在** |
| `.p-num` / `.p-fix` **零定义**（P0-3） | 设计目录 **0 命中**（这两个类已从屏里移除）；`.p-table` 已在 `env-ui.css:553` 定义 | P0-3 **已不存在** |
| `--ev-r-*` 三档 **4/6/8，比基准低一档**（P1-5） | 定义是 `env-ui.css:17-19` 的 **8 / 12 / 16** —— 正是产品 `--cm-r-2 / -r-3 / -surface` 的值 | P1-5 **已不成立**（但换成另一个问题，见 §4） |
| `env-incident-drawer` 抽屉被行内改 **180px 左置**（P1-2） | 全目录 `grid-template-columns: 180px 1fr` **0 命中**；`180px` 只剩 `env-ui.css` 里一处 width | P1-2 **已不成立** |
| `font-size:` 字面量 **1 处** | **2 处**，都是 `15px`（`env-ui.css:196` / `:710`） | 变多 1 处 |

**结论：`build-redesign.mjs` 已经把那 2115 行内联样式收进了 `env-ui.css`。** Phase B 不是「分诊 2115 行死规则」，而是「753 行基座里 20 条死规则腾挪 + 3 条字号越界 + 11 条圆角档位 + 3 条间距越界」。工作量比派工单估计的小一个量级，但**下文 §7 有 5 条必须队长裁决的口径冲突**，那些才是真正的阻塞。

> 旧版仍在盘上，可作对照：`.tmp/design/environment-page/_archive/` 里有 4 个旧屏（`env-profiles-main` 181 行 / `env-maint-healthy` 219 / `env-disk` 231 / `env-coverage` 235，各带 **66 行**内联 `<style>`）和旧生成器 `build-env.mjs`（452 行）。`README.md:88` 已声明它们只作对照、不维护、不进 `page-settings.json`——**Phase B 不许拿它们的样式当依据**（它们是另一套四屏口径，与现在的 12 屏不是同一条线）。

---

## 1. 12 屏归位

### 1.1 一句话结论

**12 屏只对应 2 个真实视图**：`subView='list'`（档案）与 `subView='maintenance'`（恢复）。其余全是**卡片段**与**弹层**，不是独立页。

判据（源码，非推测）：

```ts
// src/client/run-store.ts:86   只有 4 个页 id
export type PanelId = 'home' | 'library' | 'sync' | 'environment'
// src/client/run-store.ts:318  环境页的两个子视图
subView: 'list' | 'maintenance'
// src/client/ConfigManagerSection.tsx:339  切维护视图的唯一入口
runStore.patch({ panel: 'environment', profiles: { subView: 'maintenance' } })
// src/client/ConfigManagerSection.tsx:438  ⌘K maintenance.open 同路
case 'maintenance.open': openMaintenance(); return
```

维护视图是**单页多卡顺序渲染**，不是四个页。证据是 `RecoveryPanel.tsx:912-929` 的注释与 JSX：`:915` `DiskUsageCard` → `:920` `CoverageAuditCard` → `:923` `SessionHealthCard` → `:929` `RollbackCard`，四张卡在同一条高度链里，没有 tab 切换。

### 1.2 12 屏 ↔ 真实组件

| 屏 id | 文件 | 真实身份 | 归属子视图 | 落点（file:line） | mockup 正文起点 |
|---|---|---|---|---|---|
| EV-01 | `env-profiles.html` | 视图级 · 档案列表 | `list` | `environment/EnvironmentPanel.tsx:127`（982 行） | `env-profiles.html:13` |
| EV-02 | `env-profile-drawer.html` | **弹层**（抽屉）· 档案详情 | `list` | 同上，详情态 `EnvironmentPanel.tsx:786`（`<Modal open={state.selectedName !== null}>`） | `env-profile-drawer.html:13` |
| EV-03 | `env-health.html` | 视图级 · 维护（空/健康态） | `maintenance` | `recovery/RecoveryPanel.tsx:226`（1012 行） | `env-health.html:13` |
| EV-04 | `env-health-attention.html` | **同屏另一状态**（有事态） | `maintenance` | 同上；横幅规格在 `recovery/recovery-view.ts` 的 `recoveryBannerSpec` / `recoveryBlockReason` | `env-health-attention.html:13` |
| EV-05 | `env-incident-drawer.html` | **弹层** · 事故处置（4 个确认弹窗） | `maintenance` | `RecoveryPanel.tsx:932` `ConfirmDialog` + `recovery/incident-api.ts` | `env-incident-drawer.html:13` |
| EV-06 | `env-space.html` | **卡片段** · 磁盘占用与清理 | `maintenance` | `environment/maintenance/DiskUsageCard.tsx:40`（306 行），挂载点 `RecoveryPanel.tsx:915` | `env-space.html:13` |
| EV-07 | `env-cleanup.html` | **弹层** · 清理确认 | `maintenance` | `DiskUsageCard.tsx:280` 一带 + `common/ConfirmDialog.tsx` | `env-cleanup.html:14` |
| EV-08 | `env-repair.html` | **卡片段** · 救援模式 + 恢复标题层 | `maintenance` | `RecoveryPanel.tsx:860-886`（`rescue` Card + `Collapse`） | `env-repair.html:13` |
| EV-09 | `env-repair-layout.html` | **卡片段** · 布局归位（**嵌在弹窗里**） | `maintenance` | `recovery/SessionLayoutSection.tsx:59`（285 行），挂载点 `SessionHealthDialog.tsx:378` | `env-repair-layout.html:13` |
| EV-10 | `env-repair-sessions.html` | **弹层** · 会话体检弹窗 | `maintenance` | `recovery/SessionHealthDialog.tsx:79`（666 行），入口 `SessionHealthCard.tsx:41` | `env-repair-sessions.html:13` |
| EV-11 | `env-rollback.html` | **卡片段** · 回滚点台账 | `maintenance` | `recovery/RollbackCard.tsx:106`（1005 行），挂载点 `RecoveryPanel.tsx:929` | `env-rollback.html:13` |
| EV-12 | `env-rollback-preview.html` | **弹层** · 回退预览 | `maintenance` | `RollbackCard.tsx:810` + `recovery/RollbackFileChanges.tsx:107`（221 行） | `env-rollback-preview.html:13` |

**分解**：视图级 3（EV-01 / EV-03 = EV-04 同屏两态）、卡片段 4（EV-06 / EV-08 / EV-09 / EV-11）、弹层 5（EV-02 / EV-05 / EV-07 / EV-10 / EV-12）。3 + 4 + 5 = 12。

**EV-03 与 EV-04 不算两屏**（同一 `RecoveryPanel` 的空态与事态）。按派工单口径「同屏不同状态不算独立屏」，环境页真实屏数 = **11**；但设计台按状态分文件，验收清单仍按 12 条走。

### 1.3 骨架态：**12 屏一屏都没有**

产品有骨架态，设计目录零覆盖：

- `RollbackCard` 手写 4 个骨架元素：`.rollbackSkeletonButton` / `.rollbackSkeletonPoint` / `.rollbackSkeletonSession` / `.rollbackSkeletonSummary`（`module.css` 内，由 `grep` 得 4 个类名）。
- `EnvironmentPanel.tsx:621` `<SkeletonList label={t('profiles.loading')} />`、`:794` `<Skeleton count={3} …>`。
- 设计目录：`ev-skel` / `p-skel` 类 **0 命中**。

⇒ 骨架态属「产品有、图里没有」，Phase B **不许为了对齐 mockup 删掉**（见 §6）。

---

## 2. 内联 `<style>` 与行内属性分诊

### 2.1 12 个 `<style>` 块：51 行，3 份唯一内容，4 条唯一规则

| 唯一内容 | 用在哪些屏（`file:起行`） | 规则 |
|---|---|---|
| A | 9 屏：`env-profiles:12` `env-health:12` `env-health-attention:12` `env-incident-drawer:12` `env-profile-drawer:12` `env-cleanup:13` `env-repair:12` `env-space:12` `env-rollback:12` | `[data-slot="main"] .p-link { text-decoration: none; }` |
| B | 2 屏：`env-repair-layout:12` `env-rollback-preview:12` | A + `.ev-title-note { font-size: var(--ev-fs-meta); color: var(--sy-muted); }` |
| C | 1 屏：`env-repair-sessions:12` | A + `.p-rows { display: flex; flex-direction: column; gap: 8px; }` |

**三档判定（可核对）**：

- **唯一规则 3 条**：`.p-link`（12 屏）、`.ev-title-note`（2 屏）、`.p-rows`（1 屏）；声明合计 19 条（12×1 + 2×2 + 1×3）。
- **活规则 2 条**：`.p-link` 在 12 屏正文都有类实例；`.p-rows` 在 `env-repair-sessions` 有 1 处。
- **死规则 1 条**：`.ev-title-note` —— 它只在 `env-repair-layout:13` 与 `env-rollback-preview:13` 的 `<style>` 里出现，**正文 class 属性 0 命中**（实测 `全文=1 / 正文=0`）。这句 `font-size: var(--ev-fs-meta); color: var(--sy-muted)` 是写完没挂上去的残渣，4 条声明，删。
- **与 `env-ui.css` 重复 0 条**：`p-link` / `p-rows` 在 `env-ui.css` 里**零定义**（见 2.3）。

### 2.2 `env-ui.css` 内部：20 条死规则（占 206 条的 9.7%）

「死」的定义：该规则的选择器类在 12 个 html 正文里**一次都没出现**。但这不等于可以删——要分两类。

**A 类 14 条：产品里有对应态或已被别处需要，只是这 12 屏没画**（Phase B 决定补画或保留）

| 行 | 选择器 | 声明数 | 产品侧对应 / 为什么留 |
|---|---|---|---|
| `:87` | `.ev-dot` | 5 | `common/ui.tsx` 的 `StatusDot` |
| `:468` | `.ev-input` | 9 | `EnvironmentPanel.tsx:596` 新建档案输入框 |
| `:480` | `.ev-input::placeholder` | 1 | 同上 |
| `:482` | `.ev-formerror` | 2 | 表单错误态 |
| `:486` | `.ev-banner` | 8 | `common/ui.tsx` 的 `Banner` |
| `:497/:499/:500/:501` | `.ev-banner[data-kind="warn\|error\|ok\|info"]` | 各 2 | 同上，四态 |
| `:502` | `.ev-empty` | 6 | `common/ui.tsx` 的 `Empty` |
| `:543` | `.ev-scroll` | 2 | 长列表内滚（`DESIGN.md` 硬规则） |
| `:546/:547` | `.ev-scroll[data-max="260"\|"180"]` | 各 1 | 同上 |
| `:616` | `.p-menu-sep`（`height:1px` 横分隔线） | 3 | **不能删**：`env-incident-drawer:124` 的行内 `border-top:1px solid var(--dsh-line)` 正是它要替代的东西（见 2.4 末行） |

**B 类 6 条：设计目录自造，产品无对应**（可直接删）

| 行 | 选择器 | 声明数 | 判断 |
|---|---|---|---|
| `:174` | `.ev-status-task` | 2 | 状态栏任务名，12 屏全未用 |
| `:351` | `.ev-listhead` | 4 | 列表头，被 `.p-topbar` 取代 |
| `:631` | `.p-counts` | 4 | 计数条，被 `.p-stats` 取代 |
| `:694` | `.p-box-none` | 2 | 「无」占位，被 `.ev-empty` 覆盖 |
| `:705` | `.p-3col` | 4 | 三列栅格，12 屏无三列布局 |
| `:706` | `.p-crumb` | 2 | 面包屑，产品无面包屑 |

### 2.3 零定义类：只剩 2 个

全目录（`dsh-shell.css` + `sync-ui.css` + `env-ui.css` 三份类名并集 = 301 个）**没有定义**的类只有 `p-link`、`p-rows`，两者都靠 2.1 的内联块兜住。

⇒ Phase B 把这两条搬进 `env-ui.css` 后，内联 `<style>` 可以**整块删除**（12 屏各 4–5 行），这是环境页唯一能「净删行数」的地方。

### 2.4 行内 `style` 属性：40 处，全部可用类替代

| 属性 | 处数 | 屏:行 | 替代方案 |
|---|---|---|---|
| `margin` / `margin-top` | **31** | `env-space:88,121,134,149,154,171,182`（7）`env-cleanup:90,106,110,125,134`（5）`env-incident-drawer:95,118,119,124`（4）`env-rollback-preview:94,145,154,168`(4) `env-rollback:95,101,109`（3）`env-repair:93,101,109`（3）`env-profile-drawer:104,109`（2）`env-repair-layout:95,131`（2）`env-repair-sessions:103`（1） | 全部是「卡内小节之间的纵向节奏」，应归 `.ev-card > * + *` 或 `.ev-label` 的下距（`README.md:39` 已定 8px） |
| `width` | 4 | 全在 `env-rollback-preview:96`（58% / 14% / 14% / 14%） | 差异表列宽应走 `<colgroup>`（产品 `RollbackFileChanges` 已是列表，不需要百分比列） |
| `grid-template-columns` | 2 | `env-repair-sessions:170`、`env-rollback-preview:147`（都是 `300px 1fr`） | 归一个 `.p-split` 类 |
| `flex` | 2 | `env-space:124,129`（`flex:1 1 auto;min-width:0`） | `.ev-spacer` 已有，直接换类 |
| `color` | 1 | `env-space:117` `color:var(--sy-muted)` | 用 `.ev-meta` |

**40 处里 39 处是「本可用类、当时图快写了行内」**。唯一需要留意的 1 处：`env-incident-drawer:124` 的 `border-top:1px solid var(--dsh-line)` 是**横分隔线**，不能拿 `.p-headsep`（`env-ui.css:711`，`width:1px;height:16px` 的**竖**分隔）顶，应改用 `.p-menu-sep`（`env-ui.css:616`，`height:1px` 横线）——那条规则当前是「12 屏没人用」的 A 类，正好被这处内联证明它该活。

---

## 3. 字号 snap 表（本轮验收核心）

### 3.1 实测分布：55 条 `font-size` 声明

| 生效值 | 条数 | 判定（`css-scale-guard.test.ts:25` `ALLOWED_FONT_SIZE` = 11/12/12.5/13px） |
|---|---|---|
| **18px** | **1** | 越界 |
| **15px** | **2** | 越界 |
| 13px | 2 | 合规 |
| 12.5px | 29 | 合规 |
| 12px | 21 | 合规 |
| 11px | **0** | 合规但**零使用** |

字面量只有 2 处（`.ev-title h1:196`、`.p-repairhead h1:710`），其余 53 条全走 `--ev-fs-*` 变量。变量定义在 `env-ui.css:20-24`：`--ev-fs-meta:12px` / `--ev-fs-table:12.5px` / `--ev-fs-base:13px` / `--ev-fs-metric:18px`。

### 3.2 越界值逐条（必改，3 条）

| # | 行 | 类 | 原值 | 目标值 | 依据 |
|---|---|---|---|---|---|
| F-01 | `env-ui.css:593` | `.p-metric-v`（指标卡大数字） | `var(--ev-fs-metric)` = **18px** | **13px**（`var(--cm-fs-title)`）+ `font-weight:700` + `font-variant-numeric:tabular-nums` | 18px 不在四档；`--cm-fs-*` 最高档就是 13px（`module.css:110`）。DOM 里**没有**任何 `--dsw-font-*` 提供 15/18px 档（实测 `module.css` 只用 4 个：`family` / `xxxs-11` / `xxs-12` / `xs-13`） |
| F-02 | `env-ui.css:196` | `.ev-title h1`（页标题） | **15px 字面量** | **13px**（`var(--cm-fs-title)`） | 同上；且 `DESIGN.md:510` 明确写「唯一留在内联样式里的东西是标题三级字号 15/14/13px —— 14/15px 不在 §4 的四档内，**写进 CSS 会让守卫红**」 |
| F-03 | `env-ui.css:710` | `.p-repairhead h1`（二级页标题） | **15px 字面量** | **13px**（`var(--cm-fs-title)`） | 同上 |

**F-01 的唯一替代**：把 18px 留成组件内联 `style`（照 `DESIGN.md:510` 的既有豁免）。代价是 `i18n-hardcoded-guard` 不管它、但「禁内联样式」这条会破。**建议按 13px 落，理由见 §3.3 第 2 条。**

### 3.3 层级塌清单（**报给队长，不自己定**）

snap 之后三处会失去字号差，逐条给补法：

| # | 位置 | 原字号 | snap 后 | 塌在哪 | 建议补法 |
|---|---|---|---|---|---|
| L-01 | 页标题 `.ev-title h1` / `.p-repairhead h1` vs 正文 `.ev-shell` | 15 vs 13（差 2px） | 13 vs 12.5（**差 0.5px**） | 标题与正文几乎同号 | ① `font-weight:600`（现已是 600，`env-ui.css:197` 一带）；② 标题下补 6px 分隔线（`.p-headsep` 类已存在）；③ 标题与首卡间距 12px（README:37 已定）。三条一起才够 |
| L-02 | 指标卡大数字 `.p-metric-v` vs 行值 `.p-metric-line` | 18 vs 12.5（差 5.5px） | 13 vs 12.5（**差 0.5px**） | 四张指标卡的数字不再有体量 | `font-weight:700` + `tabular-nums` + 数字独占一行 + 标签降到 12px/400 + 卡片上下 padding 10px |
| L-03 | 抽屉名 `.p-drawer-name` | 13（`--ev-fs-base`） | 12.5（`--cm-fs-base`） | 与正文同号 | `font-weight:600` + 标题行 6px 下距 |

**另有一条观察（不改，供你判断）**：11px 档当前**零使用**。mockup 把元信息定在 12px，理由是设计台 `check_design` 的可读性下限 12px（`README.md:69` 明写，且注明「产品侧不回改」）。产品真实 `--cm-fs-meta` 是 **11px**（`module.css:107`、`DESIGN.md` §4 把 11px 定为 meta 唯一档）。⇒ 21 条 12px 里的元信息/徽章类，Phase B 落进产品后**到底跟 11 还是留 12**，需要你一句话。留 12 = 视觉更松、但产品 11px 档继续空转；改 11 = 与其余三页一致。

### 3.4 行高（顺带发现，不在派工单里）

| 行 | 类 | 值 | 判定（`ALLOWED_LINE_HEIGHT` = 1.25 / 1.5） |
|---|---|---|---|
| `env-ui.css:594` | `.p-metric-line` | **1.6** | 越界 |
| `env-ui.css:695` | `.p-pre` | **18px** | 越界（`line-height` 写字面量长度而非倍数） |
| `env-ui.css:485` / `:493` | `.ev-hint` / `.ev-banner` | 1.5 | 合规 |

---

## 4. 圆角 / 间距归位

### 4.1 圆角：31 条声明，11 条不在允许集

允许集（`css-scale-guard.test.ts:26`）= `0 / 4 / 6 / 8 / 999 / 50%` + 任何 `var(--cm-r-*)`。

| 生效值 | 条数 | 行 | 判定 |
|---|---|---|---|
| **16px** | **6** | `:57` `.ev-strip` `:166` `.ev-status` `:208` `.ev-card` `:297` `.ev-row` `:491` `.ev-banner` `:518` `.ev-seg` | 越界（靠 `--ev-r-3`） |
| **12px** | **5** | `:70` `.ev-tab` `:112` `.ev-iconbtn` `:365` `.ev-btn` `:472` `.ev-input` `:527` `.ev-seg-item` | 越界（靠 `--ev-r-2`） |
| 8px | 9 | `:278 .ev-badge` `:584 .p-band` `:601 .p-runband` `:609 .p-menu` `:657 .p-stats` `:685 .p-point` `:691 .p-box` `:731 .p-scrim` `:749 .p-drawer` | 合规 |
| 6px | 7 | `:610 .p-menu-item` `:662 .p-radio` `:679 .p-sess-row` `:695 .p-pre` `:701 .p-step` `:738 .p-backband` `:739 .p-backline` | 合规但**非 token 档**（`DESIGN.md:202`：圆角一律写 `var(--cm-r-*)`） |
| 4px | 1 | `:439 .ev-check input::before` | 合规 |
| 50% / 999px | 4 | `:91` `:649` `:665` / `:647` | 合规 |

**四份文档互相打架（这就是必须裁决的原因）**：

| 出处 | 控件 | 容器 | 浮层 |
|---|---|---|---|
| `README.md:33`（设计意图） | **6px** | **8px** | — |
| `env-ui.css:5`（文件头注释） | `--cm-r-1` **4px** | `--cm-r-2` **6px** | `--cm-r-3` **8px** |
| `env-ui.css:17-19`（**实测定义**） | `--ev-r-1` **8px** | `--ev-r-2` **12px** | `--ev-r-3` **16px** |
| `DESIGN.md:198-202`（产品权威） | `--cm-r-2` **8px** | `--cm-r-3` **12px** | `--cm-r-surface` **16px** |

⇒ 「低一档」（审计 P1-5）实测不成立：现值 8/12/16 **正好等于产品 r-2/r-3/surface**。真实问题是**角色错位**：

| 角色（按 `DESIGN.md:198` 定义） | 类 | 现值 | 目标 |
|---|---|---|---|
| 小标记 | `.ev-badge` | 8px | `--cm-r-1`（4px）——`README.md:53` 也写「徽章圆角 4px」 |
| 紧凑控件 | `.ev-tab` `.ev-iconbtn` `.ev-btn` `.ev-input` `.ev-seg-item` | 12px | `--cm-r-2`（8px） |
| 行 / 卡片 / 输入 | `.ev-card` `.ev-row` `.ev-strip` `.ev-status` `.ev-banner` `.ev-seg` | 16px | `--cm-r-3`（12px） |
| 浮层表面 | `.p-drawer` `.p-menu` `.p-scrim` 那一批 | 8px | `--cm-r-surface`（16px） |
| 6px 那 7 条 | `.p-menu-item` `.p-radio` `.p-sess-row` `.p-pre` `.p-step` `.p-backband` `.p-backline` | 6px | `--cm-r-2`（8px），或保留 6px 字面量（守卫允许） |

### 4.2 间距：176 条声明，3 条越界

| 值 | 条数 | | 值 | 条数 |
|---|---|---|---|---|
| 8px | 50 | | 2px | 14 |
| 0 | 38 | | 12px | 11 |
| 6px | 19 | | 14px | 5 |
| 4px | 17 | | 16px | 2 |
| 10px | 17 | | **7px** | **2** ← 越界 |
| | | | **5px** | **1** ← 越界 |

越界三条逐条：

| 行 | 类 | 现值 | 目标 | 备注 |
|---|---|---|---|---|
| `:238` | `.ev-kv`（键值行） | `padding: 7px 0` | **6px 或 8px** | `README.md:40` 明令「键值行 = **7px 0** + 0.5px 下描边」——**文档与守卫直接冲突**，见 §7-4 |
| `:679` | `.p-sess-row` | `padding: 5px` | **4px 或 6px** | 无文档依据，属手滑 |
| `:681` | `.p-sess-row[data-active]` | `padding-left: 7px` | **6px 或 8px** | 与上一条同族，应同改 |

`ALLOWED_SPACING`（`css-scale-guard.test.ts:29`）= `0/1/2/4/6/8/10/12/14/16/24`，**11 个值**（含 `0` 与 `1px` 发丝线）——与派工单修正后的口径一致，实测无第三个值。

---

## 5. 组件复用清单

### 5.1 现有可复用面

`common/ui.tsx`（578 行）导出 **16 个原语**：`Button` `IconButton` `FoldToggle` `StatusDot` `Badge` `Chip` `Banner` `Card` `Spinner` `Field` `SectionTitle` `Empty` `Checkbox` `Switch` `Segmented` `Stepper`。

`common/` 另有 **17 个组件**可直接用：`Modal` `ConfirmDialog` `Skeleton` `Select` `ProgressBar` `ErrorBanner` `ReportView` `DiffTable` `CopyButton` `RunsCenter` `MoreMenu` `DataDirHints` `SectionComposition` `ContentPicker` `CommandPalette` `ToastViewport` `Icon`。

> 派工单写「20 个原语」，实测 `ui.tsx` 是 **16 个**；加上 `common/` 的组件共 33 个可用。口径按「16 + 17」记。

### 5.2 已复用良好（不用动）

| 组件 | ui.tsx import | Modal | ConfirmDialog | Badge | Banner | Empty | Card |
|---|---|---|---|---|---|---|---|
| `EnvironmentPanel.tsx`(982) | ✅ | 4 | 4 | 13 | 6 | 1 | 2 |
| `RecoveryPanel.tsx`(1012) | ✅ | 0 | 6 | 10 | 8 | 0 | 7 |
| `RollbackCard.tsx`(1005) | ✅ | 7 | 3 | 10 | 5 | 2 | 1 |
| `SessionHealthDialog.tsx`(666) | ✅ | 3 | 1 | 13 | 3 | 1 | 0 |
| 其余 5 个卡片 | ✅ | 0 | 0–1 | 1–7 | 0–4 | 0 | 0–1 |

### 5.3 该复用没复用（4 处，按「扩展优先于新建」排序）

| # | 位置 | 现状 | 应对 |
|---|---|---|---|
| R-01 | `RollbackFileChanges.tsx:136` `<input>` + `:159` `<button>` | **整个文件没 import `ui.tsx`**（221 行，全库唯一一个环境族里零原语的组件） | 换 `Checkbox`（勾选文件）+ `Button size="sm"`。这是复用缺口最大的一处 |
| R-02 | `RollbackCard.tsx` 的 4 个手写骨架（`.rollbackSkeletonButton/Point/Session/Summary`） | 自绘 div | 换 `common/Skeleton.tsx`（`EnvironmentPanel:621/794` 已在用同一原语） |
| R-03 | `EnvironmentPanel.tsx:596 / :876 / :913` 三个裸 `<input>` | 未包 `Field`（`Field` 自带 label / hint / tooltip 三件） | 三处都包 `Field`；`:876/:913` 若是同一表单的两个字段，合并成一个 `Field` 组 |
| R-04 | `EnvironmentPanel.tsx:653` `<button className={css.profileRowMain}>` | 「整行可点」的按钮语义，靠裸 `<button>` 撑 | **扩 `Button`**（新增 `variant="row"`），不新建原语。mockup 侧对应 `.ev-row-main` |

### 5.4 原语不够、需要扩展（2 处）

| # | 位置 | 缺什么 | 方案 |
|---|---|---|---|
| E-01 | EV-02 抽屉 | mockup 画**右置抽屉**（`.p-drawer`，`env-ui.css:749`），代码是 **`Modal wide`**（`EnvironmentPanel.tsx:786`）。`common/` 无 Drawer | 二选一：① 扩 `Modal` 加 `side="right"`；② 改 mockup 口径为 Modal。**归 §7-5 裁决** |
| E-02 | `.p-metric-v` 指标数字 | 无数字原语；`.ev-num`（`tabular-nums`）只是修饰类 | 扩 `Card`：加 `stat` 形态（大数字 + 标签），别新建 `Metric`（只有 4 张卡用） |

---

## 6. 保留清单（硬规矩 3：图里没有、代码里有）

先核 `screen-map.md` 的 7 组反向缺口——**只有第 4 组属环境页**，其余 6 组是市场 / 聊天 / ⌘K / 导入 / 同步 / 三页，不在你给我的作用域。

| # | 项 | 行数 | 干什么 | 为什么不能删 |
|---|---|---|---|---|
| P-01 | `recovery/CoverageAuditCard.tsx:57`（335）+ `recovery/IncompleteCopiesSection.tsx:36`（130） | **465** | 覆盖面三桶 + 分页明细；未完成副本分区 | 12 屏里只在 `env-health` / `env-health-attention` 各出现 **1 处「覆盖面」字样**（当一行摘要），**没有独立屏**。但它是「我的东西都带上了吗」的答案——`RecoveryPanel.tsx:917-919` 的注释原文：「一张说『盘上有什么』，一张说『哪些会被带走』，用户问『我的东西都带上了吗』时两条答案同屏。整卡**不折叠**」。删了等于砍掉磁盘卡的对偶面 |
| P-02 | 救援模式卡 `RecoveryPanel.tsx:860-886`（`rescue` Card + `Collapse` + `RESCUE_BODY_ID`） | ~27 | 进/出救援模式，危险动作的后果常显一句 | `RecoveryPanel.tsx:871-873` 注释写明这是**危险动作的后果说明**（「它会停用依赖校验」），不是机制背景，故意常显。12 屏只在 `env-incident-drawer` / `env-rollback` / `env-rollback-preview` 出现「救援」字样（合计 4 处），**没有独立卡形态**，但绝不能因为「图里没有」删 |
| P-03 | 残留枚举失败态 `RecoveryPanel.tsx:900-910` | 11 | 「读不到 ≠ 没有」的显式告知 + 唯一可行动作（重试） | `AGENTS.md` 硬规则「『读不出』≠『不存在』」。12 屏里 `env-profiles` 只有 1 处「未完成副本」、`env-health-attention` 1 处，**没有 unreadable 分支**。删了这道诚实边界就没了 |
| P-04 | 骨架态（`EnvironmentPanel.tsx:621/794` + `RollbackCard` 4 个 `.rollbackSkeleton*`） | ~20 | 首屏骨架与弹窗骨架 | 12 屏零覆盖（§1.3）。骨架是防止「单一慢请求垄断首屏」的实现，不是装饰 |
| P-05 | 运行中档案卡（`EnvironmentPanel.tsx` 的 `profiles.running.*`，86 个 i18n 键里的 5 个） | — | 端口 / 启动时刻 / 打开 / 复制端口 / 停止 | mockup **画了**（`env-profiles.html:87-105` 的 `.p-runband`），所以不是缺口；列在这里是因为它依赖真实 `startedAt` / `port`，**Phase B 不许把这两项换成假数据**（`README.md:80` 已挡 P08「启动时刻」、P09「复制耗时」——挡的是未接线能力，不是这两行本身） |

### 6.1 一条改动半径警告（不是保留项，是爆炸半径）

`RollbackFileChanges.tsx` **同时被两个面渲染**：

- `recovery/RollbackCard.tsx:810`（环境页 EV-12）
- `chat/RollbackReviewDialog.tsx:449`（**聊天节点接管**，属 `screen-map.md` 反向缺口第 2 组，2689 行 chat 族）

⇒ 改 `RollbackFileChanges` 的 DOM/样式 = 同时改聊天流里的回滚评审弹窗。Phase B 动它必须**两侧同验**，不能只看环境页。

---

## 7. 要你裁的五条（我不自己定）

| # | 冲突 | 选项 | 我的建议 |
|---|---|---|---|
| A-01 | **圆角三档按谁**：`README.md:33` 说控件 6 / 容器 8；`env-ui.css` 实测 8/12/16；`DESIGN.md:198` 说 4/8/12/16 | ① 按 `DESIGN.md` 角色表落（徽章 4、控件 8、容器 12、浮层 16）② 按 README 的 6/8 落（6px 是守卫允许字面量，但不是 token 档） | **①**。理由：Phase B 落地目标是 `module.css`，那里 token 是唯一的；README 是设计台文档，不约束产品代码 |
| A-02 | **15px / 18px 留不留**：`DESIGN.md:510` 承认标题 15/14/13 是「留在内联样式里的例外」，但 `ALLOWED_FONT_SIZE` 只到 13px | ① 全部 snap 到 13px，用字重/留白补层级（§3.3）② 18px 指标数字保留为组件内联 style | **①**。理由：环境页是试点，标准会被后 4 人抄；留内联例外等于教他们破「禁内联样式」 |
| A-03 | **元信息 12 还是 11**：mockup 12（设计台可读性下限），产品 11（`module.css:107`） | ① 留 12（现状）② 降 11 与其余三页一致 | **②**，但要你点头——因为 12→11 会让 21 条声明同时变，视觉变化不小 |
| A-04 | **键值行 7px**：`README.md:40` 明令 7px，守卫只允许 11 档（无 7） | ① 改 6 或 8 ② 给 guard 加 `SPACING_EXEMPT` | **①**（`SPACING_EXEMPT` 现有 3 条都带「最多几处」，新增要 captain 批；一条间距不值得开口子） |
| A-05 | **抽屉还是 Modal**：mockup 右置抽屉，代码 `Modal wide`，`common/` 无 Drawer | ① 扩 `Modal` 加 `side="right"` ② 改 mockup 口径为 Modal | **②**。理由：抽屉只此一处，为一个弹层扩共享原语不划算（`ponytail`：能不改共享原语就不改） |

---

## 8. 锚点归属（Phase B 前置实测，2026-12-08 23:00）

派工单点名要查的缺口。结论先说：**环境页没有页面级布局节，`PAGE_ONLY` 这条规则够不到它** —— 不是我漏判，是它压根不存在。

判据：`module.css` 现有 **20 个锚点**（`lineCount` 9231），`id` 里没有任何一个属于 env；`kind=page` 只有 5 个，正是设计系统官白名单里那 5 个（`home` / `backups` / `export-import` / `legacy-views` / `foreign-import`）。

### 8.1 env/recovery 的 91 条规则散在 8 个节

| 锚点 num | id | kind | 节起始行 | 含 env 规则 | 声明 | 类数 | 规则行区间 |
|---|---|---|---|---|---|---|---|
| 4 | `surfaces` | base | 2115 | **1** | 5 | 1 | 2248 |
| 7 | `home` | **page** | 3434 | **5** | 14 | 2 | 3635–3744 |
| 9 | `export-import` | **page** | 4320 | **2** | 9 | 2 | 5696 / 5880 |
| 10-13 | `legacy-views` | legacy | 6032 | **9** | 45 | 6 | 6216–6298 |
| 15b | `chat-entry` | mirror | 6836 | **22** | 75 | 13 | 7149–7370 |
| 17 | `rollback` | widget | 7372 | **31** | 137 | 26 | 7395–7640 |
| 18 | `merge-market` | widget | 7966 | **1** | 1 | 1 | 8918 |
| 19 | `coverage` | widget | 8920 | **20** | 60 | 17 | 8929–9052 |

合计 **91 条规则 / 346 条声明 / 69 个类，落在 8 个节**（与 Phase A `modulecss.mjs` 的 91 条一致，口径互证）。

### 8.2 三处「语义与节名不符」，是这次实测最值钱的发现

| 类 | 在哪个节 | 应该在哪个节 | 后果 |
|---|---|---|---|
| `.profileRow` 一族（6 个类，45 声明） | `legacy-views`（num=10-13，「历史 / 关于 / 档案（旧称过渡页）」） | 环境页档案列表（EV-01）的**唯一主视图** | 改档案列表样式要去「legacy 过渡页」节里找——正是审计那句「`profileRow` 一族躺在 §10-13 过渡页下」的复核确认 |
| `.diskUsageCard` / `.diskUsageScroll` | `home`（num=7，Page: Overview） | 环境页维护页的磁盘卡（EV-06） | 环境页最常改的卡，样式在**首页**节 |
| `.rollbackFile*` 13 个类（75 声明） | `chat-entry`（kind=**mirror**，每条用户消息一个回退入口） | 回滚文件清单（EV-12） | 见 8.3，这条是真风险 |

### 8.3 `chat-entry` 那 22 条 = 两侧共用的证据（对应派工单第 ①）

`RollbackFileChanges.tsx` 用到 **14 个类**：`rollbackFileList` / `rollbackFileRow` / `rollbackFileRowSelectable` / `rollbackFilePathCell` / `rollbackFilePath` / `rollbackFileDir` / `rollbackFileIcon` / `rollbackFileStat` / `rollbackFileToggleSlot` / `rollbackAdded` / `rollbackRemoved` / `rollbackDeleted` / `hint` / `mono`。

这 13 个 `rollbackFile*` **全部定义在 `chat-entry`（mirror）节 7149–7370**，而该组件被两处渲染：

- `recovery/RollbackCard.tsx:810`（环境页 EV-12）
- `chat/RollbackReviewDialog.tsx:449`（聊天流里的回滚评审）

⇒ **类名不可能分叉**（同一个函数、同一份 CSS Modules 映射），真正的风险是**容器宽度不同**：聊天侧容器是 `dialogWide`，环境页容器是 `.rollbackPoint`（`padding: 8px 10px`，在 `.rollbackLedger` 的 340px 高内滚里）。改 `rollbackFileRow` 的 `gap`/`padding`/是否换行，两侧观感会不同步。

本轮**没有改这 13 个类**，所以两侧同验留到真正改它们那一轮；届时必须：环境页看 `.rollbackPoint` 内、聊天侧看 `dialogWide` 内，各验一次。

### 8.4 死类实测：`module.css` 侧 **0 个**

派工单第 ③ 条说「Phase A 查出 20 条死规则，删它们是唯一安全降行数来源」。实测修正：

| 范围 | 死类 | 说明 |
|---|---|---|
| `module.css`（69 个 env/recovery 类，全部 §8.1 所列） | **0** | 逐类在 `src/**` 里查 `css.<类>` / `css['<类>']` / 字符串字面量，**69/69 全部有引用**；抽样 `rollbackTabIcon`→`chat/RollbackDiffTab.tsx:102`、`rollbackBox`→`chat/RollbackReviewDialog.tsx:517`、`recoveryEmptyBar`→`RecoveryPanel.tsx:613`、`rollbackSkeletonSummary`→`RollbackCard.tsx:494` |
| `env-ui.css`（设计目录，`.gitignore:51` 忽略） | **20** | Phase A §2.2 那 20 条。它们在**设计台**里，删它们不改变 `module.css` 行数 |

⇒ **净额来源不在「删死规则」**。Phase B 每个 commit 的净 ≤ 0 只能靠：① 同轮把多行注释压成一行；② 删真实冗余（见 §9 第一处修复）；③ 改值不动行。第三条最常用——本轮就是靠它。

### 8.5 建议（**我不自己动**）

要不要新开 `/* ==== @section kind=page id=environment num=20 title=... ==== */` 把 8 个节里这 346 条声明收拢？**这属于移动声明块**，派工单明确禁止（会打散审计的 `file:line`），而且设计系统官的 `PAGE_ONLY` 白名单要同步改。要动单独立一轮，我不造这个节。

---

## 9. Phase B 轮次记录

### 第 1 轮（2026-12-08 23:00）

**改了什么（全在 `module.css`，值级改动 + 删 1 行行距）**

| 位置 | 改动 | 依据 | 行数影响 |
|---|---|---|---|
| `.profileRow`（`legacy-views` 节） | `padding: 8px 12px` → **`10px 14px`**；删 `margin-bottom: 6px`；留 1 行注释说明 | Mockup `README.md:41`「档案行 = 10px 14px，行间距 8px」。**删 margin 是修缺陷**：父级 `.snapshotList`（`:4209`）已有 `gap: 10px`，两者相加实际行距 16px，是规格的两倍 | 删 1 行 + 加 1 行注释 = **净 0** |
| `.recoveryEmptyBar`（`surfaces` 节） | `padding: 6px 8px` → **`6px 12px`**；`margin-bottom: 10px` → **`12px`** | `README.md:44`「状态带 = 6px 12px」+ `README.md:37`「区段之间 12px」 | 值改动，**净 0** |

**`lineCount()`：9231 → 9231（净 0）**。棘轮上限 9231 未动。

**层级塌三条（派工单要求单独写）**：本轮 **0 条处理，0 条失败**。原因是 **`.p-metric-v` / `.ev-title h1` / `.p-repairhead h1` 三个类不在 `module.css` 里** —— 它们是设计目录 `env-ui.css` 的类（`:593` / `:196` / `:710`，都在 `.tmp/design/`，被 `.gitignore:51` 忽略）。`module.css` 侧的 env/recovery 91 条规则**字号字面量 0 处、越界 0 处**（Phase A §3.1 已测）。所以 A-02 的「snap 到 13px」在产品的样式表里**无对象可改**；要落地得先决定「设计台的 15/18px 是否同步改」（改它不进版本库，只影响后四位成员看的视觉依据）。

---

## 10. 12 屏实现差异（2026-12-08 23:40）

判据来源：Mockup 侧取 12 个 html 的 `data-slot="main"` 之后全部可见文案与控件（`node .tmp/env-pilot/mockup-content.mjs`）；产品侧取组件的 i18n 键全表 + 原语清单 + `file:line`（`node .tmp/env-pilot/contents.mjs`）。

**计数：`已实现` 6 屏 / `部分` 6 屏 / `缺失` 0 屏；`功能缺` 1 条。**

> **裁决标注（2026-12-08，派工单）**：下表 `差在哪` 里凡属**承载方式**的（二级页 `← 返回` 导航、右置抽屉），一律**按产品架构维持现状，不算欠账**——「Mockup 是视觉唯一依据，但不是代码依据」（`AGENTS.md` 硬规矩 1）。受影响的是 EV-03 / EV-05 / EV-08 及 5 张带返回箭头的二级屏。**视觉（排版 / 层级 / 间距 / 控件外观）仍按 Mockup 走。**

| 屏 id | Mockup 要求的核心内容（控件 + 状态） | 产品现状（组件 + file:line） | 状态 | 差在哪 | 类型 |
|---|---|---|---|---|---|
| EV-01 | 运行带 2 行（`:3277` / 启动于 / 打开 / 停止）+ 顶栏（刷新 / 新建档案 primary）+ 6 行（当前运行 / 本插件启动 / package.json 损坏 / 对话在此实例不可见 / 未完成的副本「只能删除」）+ 行内「启动」与 `⋯` 更多菜单 + 16 颗徽章 | `EnvironmentPanel.tsx:127`（982 行），94 个 i18n 键含 `profiles.running.*` / `create.*` / `launch.*` / `stop` / `incomplete.*`；`Badge` ×13、`Checkbox`/`Select`/`Segmented` 齐；行摘要**五段已在**（`:704` DSH 版本 + `:705` 会话格式 + `:706` bundles/patch/deps + `:707` 更新时间） | **部分** | **缺行内 `⋯` 菜单**：`common/MoreMenu.tsx` 是导航溢出专用（`role="menuitemradio"` + `aria-checked`），见 §10.3 卡点。~~行摘要 3 段 vs 5 段~~ ← **2026-12-08 更正：此条不成立**，五段早在 `:704-707`，Phase A 只 grep 了 `:706` 那一行 | 视觉差 |
| EV-02 | 右置抽屉：bundle 层 / patch 条目·KB / patch 生效 / node_modules / 会话格式 / 目录 + 复制目录 / `package.json` 与 `cordis.patch.yml` 原文 / 底部复制·改名·删除 | `EnvironmentPanel.tsx:786` `<Modal wide>`，含 `detail.info` / `bundles` / `patchEntries` / `patchReload` / `nodeModules` / `version.*` / `dir` + `profiles.copy` / `detail.manifest` / `patchMissing` / `patchTooLarge` | 已实现 | 形态是**居中 Modal 而非右置抽屉**——这条已被 A-05 裁决（改 Mockup 口径为 Modal），不是缺陷 | 视觉差 |
| EV-03 | 空态条 + 4 张卡：**布局归位** / 覆盖面体检 / 会话体检 / 工作区 + 会话回滚，每卡带摘要 + 「进入 ›」 | `RecoveryPanel.tsx:226`，空态条 `recoveryEmptyBar`（`:613`）+ 4 卡：`:915` 磁盘 / `:920` 覆盖面 / `:923` 会话体检 / `:929` 回滚 | **部分** | ① **「布局归位」卡不在健康页**：`SessionLayoutSection` 只在 `SessionHealthDialog.tsx:378` 渲染，全仓无第二处 ⇒ 健康页看不到它，也**没有**「进入 ›」入口；② 产品多一张 **磁盘卡**（Mockup 把磁盘单独做 EV-06，健康页里不出现） | 视觉差 |
| EV-04 | 横幅「有 4 件事需要处理」+ 去处理；事故 3 条；残留配置锁（持有进程已不存在）+ 回收；安全模式仍在生效 + 解除；中断复制残留 1 个 + 清理 | `RecoveryPanel.tsx:226`：`recoveryBannerSpec` / `recoveryBlockReason`（`recovery-view.ts`）+ 事故列表 `:662`（`role="listbox"`）+ `recovery.lock.*`（回收）/ `recovery.safeMode.*`（解除）/ `IncompleteCopiesSection`（清理） | 已实现 | 五类事项的键全在 | 视觉差 |
| EV-05 | 抽屉内 5 步流程指示（① 事故列表 ② 预览 ③ 确认 ④ 执行 ⑤ 校验）+ 事故行（rollback / import）+ 三张回执（回收成功但锁未删 / 解除被拒 / 救援已还原） | `RecoveryPanel.tsx:932`/`947`/`960`/`975` 四个 `ConfirmDialog` + `recovery.confirm.*` / `executing` / `completed` / `verified` / `verify.*` / `snapshot.verdict.*` | **部分** | **缺 5 步步骤指示**：`RecoveryPanel` 的原语清单是 Badge/Banner/Button/Card/ConfirmDialog/FoldToggle/SectionTitle/SkeletonList/Spinner——**没有 `Stepper`**（`common/ui.tsx` 有该原语，但本组件未用），流程靠折叠块与弹窗串，无「第几步」 | 视觉差 |
| EV-06 | 盘上有什么（合计 + 6 条分区行 + 策略标签）+ 遗留数据 2 行 + 「哪些会被带走」三桶摘要 + **覆盖口径「把 sessions 算进覆盖」开关** + 跳过原因 4 行 + 释放空间 3 个候选勾选 + 立即清理 | `DiskUsageCard.tsx:40`（306 行），26 键含 `diskUsage.total` / `policy.*` / `legacy.*` / `clean.*`；`Badge`/`Checkbox`/`ConfirmDialog` | **部分** | ① **覆盖面在产品是独立卡**（`CoverageAuditCard.tsx:57`，`RecoveryPanel.tsx:920`），Mockup 把它并进空间屏 ⇒ 布局归属不同；② **覆盖口径开关产品没有**（见 §10.1 功能缺 #1） | 视觉差 + 功能缺 |
| EV-07 | 确认弹窗 +「动到什么」3 行候选（大小·文件数·策略）+ 只清可重建的警告 + 取消/清理 + **已清理回执**（释放 362 MB · 删除 758 个文件 · 跳过 2 项 + 逐条跳过原因） | `DiskUsageCard.tsx:248-283`：`clean.title/hint/includeExpired/reclaimableLabel/nothing` + `ConfirmDialog`；回执走 `cleanupOutcome()`（`:120`）→ `toast.ok/warn/error`（`:124-127`） | **部分** | **卡内无回执块**：结果只经 `toast` 单句，没有「释放 / 删除 / 跳过」逐条；`DiskUsageCard` 的键表里**没有** `clean.done` 一类文案键。数据是有的（`removed` / `freedBytes` / `errors` / `report`） | 视觉差 |
| EV-08 | 二级页「← 健康 / 修复」+ 3 张入口卡（会话体检 / 布局归位 / 回滚点）各带「进入 ›」 | `RecoveryPanel.tsx:226` 是**同一个视图**（`view.recovery`），4 卡顺序渲染，无二级页、无「← 健康」返回 | **部分** | **没有二级页导航**：Mockup 的 5 张二级屏（EV-08/09/10/11/12）都带 `← 返回`，产品是单页滚动 + 弹窗；「3 张入口卡」在产品不存在（直接平铺 4 张诊断卡） | 视觉差 |
| EV-09 | 预览计划卡 + 重复 id「选定保留哪一份」**单选**（`sess-a1b2` 已选定 / `sess-c3d4`）+ 只读计划 4 行（搬目录 / 隔离 / 只报告）+ 执行布局归位 | `SessionLayoutSection.tsx:59`（285 行），21 键含 `planTitle` / `planReadOnly` / `planSkipped` / `onlyReported` / `keepTitle` / `keepMissing` / `quarantineNote` / `preview` / `apply` / `done` | 已实现 | 重复 id 的选定用**按钮**（`keepTitle`/`keepMissing`）而非单选控件；原语只有 Badge/Banner/Button | 视觉差 |
| EV-10 | 二级页「← 修复 / 会话体检」+ 布局归位 tab + 重新扫描 + 指标（总数 / 需要处理 / 格式 / 深度校验 / 结构已校验）+ 需要处理的会话（一键修复全部 + 分组 + 下载原始日志 + 加载更多）+ 「怎么修」CLI 两条 + 修复记录（可回滚） | `SessionHealthDialog.tsx:79`（666 行），60 键含 `sessions.metric.*` / `repair.apply` `repairAll` `plan` `history.*` `rollback*` / `zip.*`（下载原始日志）/ `issues.more` / `truncated` / `scan` `rescan`；内嵌 `SessionLayoutSection`（`:378`） | 已实现 | 二级页与 tab 在产品是**弹窗 + 内嵌段**；内容项逐条对得上 | 视觉差 |
| EV-11 | 二级页「← 修复 / 回滚点」+ 回合自动留点（磁盘已开启·本进程未生效 + 立即生效 + 开关）+ 清理台账 + 摘要（24 点 / 6 会话 / 38.2 MB / 上限 每会话 20 全局 50）+ 4 个会话分组 + 回滚点行（时间 / 回合 / 预览 / 文件 18 个·有会话游标 / 救援点·只能回退工作区 / 两态不全 / 详情 / 删除） | `RollbackCard.tsx:106`（1005 行），72 键含 `switch.apply` `diverged` `hint` `label` `reading` / `cleanup.*` / `ledger.budget` `overBudget` `summary` / `group.*` / `point*` / `preview.*` / `row.files` `sessionCursor` / `delete` | 已实现 | 二级页形态差异（同上）；点行内容逐条对得上 | 视觉差 |
| EV-12 | 回退预览弹窗 + 三列表格（路径 / 状态 / 行数 / 来源）+「其它对话改过」提示与勾选 + 合并结果 diff | `RollbackCard.tsx:810` → `RollbackFileChanges.tsx:107`（221 行，平铺清单）+ `RollbackDiffPane.tsx`（83 行，`DiffTable`）+ `preview.select.foreign` / `preview.select.toggle` / `diff.viewHint` | 已实现 | 文件清单是**平铺行**（`.rollbackFileRow`，无表头），Mockup 是**表格**（`.p-table` / `.p-num` / `.p-fix`——这三个类在 Mockup 自己目录里**零定义**，那个表在 Mockup 侧就是坏的） | 视觉差 |

### 10.1 功能缺（单独汇总：缺什么数据 / 端点 / 状态）

**共 1 条。**

| # | 屏 | 缺什么 | 归到哪 | 处置建议 |
|---|---|---|---|---|
| F-1 | EV-06 | **覆盖面「覆盖口径」开关**（「把 sessions 算进覆盖」）。产品 `CoverageAuditCard.tsx` 的原语只有 Badge/Banner/Button/Card/Empty/SkeletonList —— **无 Switch / Checkbox**，键表也无对应项；`README.md:80` 明确登记 D03「覆盖面 `includeSessions` 开关」为**未接线**（端点 501） | 后端能力（端点未实现） | **不补**。`README.md:80` 的「已确认不画」清单里就有它，是**Mockup 越界画了不该画的**。产品侧保持现状；要清干净得从 Mockup 删这一块（设计目录 gitignored，改不改都不进版本库） |

**另外三条听着像功能缺、实测不是（都是「数据有、没渲染」，归视觉差）**：

1. EV-07 清理回执的「逐条跳过原因」——`cleanupOutcome()` + `report` + `errors` 都在 `DiskUsageCard.tsx:117-127` 里算好了，只经 toast 单句。
2. EV-01 行摘要缺「DSH 版本 / 会话格式」两段——`profiles.version.dsh` / `profiles.version.format` 两个键已在组件里，只是没拼进 `row.summary`。
3. EV-05 的 5 步指示——`Stepper` 原语已在 `common/ui.tsx`，只是 `RecoveryPanel` 没用。

### 10.2 与 `screen-map.md` 状态列的交叉核对

审计那版 `状态` 列 12 屏全填 **`已实现`**。我判 **6 已实现 / 6 部分**，不一致 6 条，逐条给依据：

| 屏 | 审计判 | 我判 | 为什么（依据） |
|---|---|---|---|
| EV-01 | 已实现 | **部分** | 审计按「落点文件存在 + export 可 grep」判，这两条都成立；我按「Mockup 的控件逐项对得上」判，`⋯` 菜单与行摘要 2 段对不上（`EnvironmentPanel.tsx:706` 只传 3 个值）。**判据不同，不是谁错** |
| EV-03 | 已实现 | **部分** | 同上：`RecoveryPanel` 确实存在且渲染 4 张卡，但「布局归位」不是其中一张（`SessionLayoutSection` 全仓只被 `SessionHealthDialog.tsx:378` 渲染，`git grep` 可证） |
| EV-05 | 已实现 | **部分** | 四个 `ConfirmDialog` 都在（`:932/947/960/975`），但 Mockup 的 5 步指示无对应（无 `Stepper`） |
| EV-06 | 已实现 | **部分** | `DiskUsageCard` 存在；但覆盖面被拆成独立卡、覆盖口径开关不存在（F-1） |
| EV-07 | 已实现 | **部分** | `ConfirmDialog` 存在；回执形态从「卡内块」变成「toast 单句」 |
| EV-08 | 已实现 | **部分** | `RecoveryPanel` 存在；Mockup 的二级页 + 3 张入口卡在产品不存在（产品是单页 4 卡） |

**结论**：审计的 `已实现` 指「有落点、能打开」，我的 `部分` 指「落点里缺 Mockup 的某个控件/状态」。两列不冲突，是两种口径。**建议 `screen-map.md` 的列名从 `状态` 改成 `落点状态`**，避免后来的人把它当「视觉完成度」读——这属于审计的文件，我不动。

---

## 10.3 三处接线结果（2026-12-08 23:55）

| # | 项 | 结果 | 证据 |
|---|---|---|---|
| 1 | EV-01 行内 `⋯` 菜单（`common/MoreMenu.tsx`） | **已接线**（2026-12-09 第 4 轮，commit `ad4542da`） | `MoreMenu` 加 `mode='command'`：`role="menuitem"` 且**不带** `aria-checked`，默认值仍 `'nav'`；触发器改 `css.iconBtn` + lucide `more-horizontal`；菜单项 = 复制 / 改名 / 删除（删除 `danger`） |
| 2 | EV-05 5 步指示（`common/ui.tsx` 的 `Stepper`） | **已接线** | `RecoveryPanel.tsx` 的 `<Stepper` 命中数 **0 → 1**（`git show HEAD:` 对照）；`recovery-flow.test.ts` 8 条全绿 |
| 3 | EV-01 行摘要补「DSH 版本 / 会话格式」 | **本来就有，不成立的差** | `EnvironmentPanel.tsx:704` 与 `:705` 已在渲染；Phase A 只 grep 了 `:706` 那一行 ⇒ **我自己判错，已在上表划掉** |

### ② Stepper 的读回证据（改前 → 操作 → 改后）

- **改前**：`RecoveryPanel.tsx` 里 `<Stepper` / `recoveryFlowSteps` 命中 **0**（`git show HEAD:src/client/recovery/RecoveryPanel.tsx | Select-String` = 0）。
- **操作**：新增纯函数模型 `recovery-flow.ts`（`recoveryFlowCurrent` / `recoveryFlowSteps`）+ 把 4 个**真实**状态字段接进去：`selected` ← `state.selectedOperationId !== null`、`confirming` ← `confirmOpen`、`running` ← `state.running`、`verified` ← `state.verifyResult !== null`。
- **改后**：`<Stepper` 命中 **1**；`node --test src/client/recovery/recovery-flow.test.ts` → **8 pass / 0 fail**，其中：
  - `R-F3` 逐态推进：空态→`list`、选中→`preview`、确认中→`confirm`、执行中→`execute`、有校验结果→`verify`；
  - `R-F4` 后发生信号优先：`confirming+running` → **`execute`**（不退回确认步）、`running+verified` → **`verify`**（终态不被覆盖）；
  - `R-F7` 接线守卫：源码断言 4 个字段逐个命中，少一个就红——**「纯函数对了但界面没接」这条路被堵住**；
  - `R-F8` 六个文案键 zh/en 都存在且非空。

### ① 命令菜单（原卡点已解，2026-12-09）

原三条卡点的处理：

| 卡点 | 处理 |
|---|---|
| 语义不对（`menuitemradio` 装命令） | 加 `mode: 'nav' \| 'command'`，命令模式用 `role="menuitem"` 且不输出 `aria-checked`；默认 `'nav'` ⇒ **既有调用方零改动** |
| 形态不对（`.navMore` 文字钮） | 命令模式触发器改 `css.iconBtn` + lucide `more-horizontal`（独立模块路径导入，理由见 `MoreMenu.tsx` 注释） |
| 会破现有守卫 | 已按裁决把两条**源码断言**换成**行为断言**，强度更高（见下） |

**未接的菜单项（1 条）**：**「复制目录」**——它需要 `detail.dir`，而列表行只拿到 `DshProfileMeta`（`dir` 只在详情接口里，残留行例外）。要塞进行菜单得为每一行拉一次详情，代价大于收益 ⇒ **不接**，仍留在详情弹窗里。

1. **语义不对**：`MoreMenu` 是导航溢出菜单，`role="menuitemradio"` + `aria-checked`（`:197-198`），文件头自述「由 `nav-model.ts` 的 `navLayout` 判定哪几个页签放不下」。行内动作是**命令**（点一次执行一次），不是单选。硬套会让读屏软件把「改名」念成「未选中的单选项」。
2. **形态不对**：触发器渲染的是 `{label}` 文字 + chevron（`:188-189`），类名 `.navMore` 是页签外观；Mockup 要的是图标 `⋯`。改它要动 `src/client/common/MoreMenu.tsx`（不在本轮可改范围）**并且**加 CSS（`module.css` 本轮禁改）。
3. **会破一条现有守卫**：`src/client/environment/profiles-incomplete-ui.test.ts:56-57` 要求动作行里**字面出现** `caps.duplicate &&` / `caps.rename &&`，`:62-65` 还要求删除按钮**紧跟在 `caps.rename` 块闭合之后**。把复制/改名收进菜单，这两条源码断言必红。改断言属于放宽守卫，要你点头。

**裁决结果**：**A + B 同时批准**（2026-12-08），已按四条条件落地（新 role / nav 零变化 / 断言换行为 / CSS 净 0），证据见 §10.3 与 commit `ad4542da`。

---

## 11. 已知偏差（经派工单裁决，保留不改）

| 偏差 | Mockup 规格 | 产品现值 | 为什么不改 |
|---|---|---|---|
| 档案列表行距 | `README.md:41`「行间距 8px」 | **10px**（`.snapshotList` 的 `gap: 10px`，`module.css:4213`） | `.snapshotList` 被 **9 处**调用（`EnvironmentPanel` / `RecoveryPanel`×2 / `IncompleteCopiesSection` / `SessionHealthDialog`×3 / `SessionLayoutSection`×3），为 2px 动维护页所有列表，收益与风险不成比例（2026-12-08 派工单裁决）。`.profileRow` 的双计 `margin-bottom` 已删，行距现在是**单一来源**，语义正确 |
| 详情弹层形态 | 右置抽屉 | 居中 `Modal wide` | A-05 裁决：`common/` 无 Drawer，为一个弹层扩共享原语不划算 |
| 二级页导航 | 5 张屏带「← 返回」 | 单页滚动 + 弹窗 | 见 §10 EV-08；属产品信息架构，不是样式问题，需单独立项 |
| 设计目录字号 15/18px | `env-ui.css:196/593/710` | 产品侧 0 处（全走 `--cm-fs-*`） | A-02 裁决 + 设计目录 gitignored；产品样式表无对象可改（Phase B 第 1 轮已报） |

---

## 附. 复核命令（`.tmp/` 已 gitignore，脚本不入库）

```powershell
cd D:\Projects\personal\dsh-config-manager
node .tmp\env-pilot\census.mjs     # 12 屏行数 / <style> 块 / style 属性 / 零定义类
node .tmp\env-pilot\precise2.mjs   # env-ui.css 206 规则 / 字号 / 圆角 / 间距 / 死规则
node .tmp\env-pilot\scale2.mjs     # 圆角逐条（类→现值）/ 间距分布 / 行高 / 字重
node .tmp\env-pilot\reuse.mjs      # 10 个组件的原语复用矩阵
node .tmp\env-pilot\modulecss.mjs  # module.css 里 env/recovery 91 条规则的档位
node .tmp\env-pilot\anchors.mjs    # §8 锚点归属：91 条规则落在哪 8 个节、各多少行
node .tmp\env-pilot\envrules.mjs   # 91 条规则逐条（节 / 字号 / 圆角 / 行高）
node .tmp\env-pilot\deadrules.mjs  # module.css 侧 env 死类（实测 0）
node .tmp\env-pilot\spacing-delta.mjs  # 产品间距/高度 vs Mockup 规格
```

`env-ui.css` 基线：**753 行 / 206 规则 / 880 声明 / 301 类（三份 CSS 并集）**。Phase B 收工时用它对比净行数。
