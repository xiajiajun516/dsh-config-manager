# snap 台账 · 219 条（Mockup 越界值 → 真实 token）

> 阶段 1 最后一项。作者：重构审计 · 2026-12-09。唯一派活方：重构总队长。
> 数据层脚本：`.tmp/gen-snap-ledger.mjs`（被 `.gitignore` 忽略，口径与 `audit/baseline.mjs` 逐字对齐）。
> 本文件由 `.tmp/write-snap-ledger.mjs` 生成，**表体不手写**。

## 0 · 条目数与对账（先说清 219 是怎么来的）

| 口径 | 数字 | 依据 |
| --- | --- | --- |
| Mockup CSS 文件数（当前） | **20** | `.tmp/design/**/*.css`，跳过 `.backup-*` 隐藏目录 |
| 去重前（每个空间各算一份共享层） | 676 | 5 份 `sync-ui.css` + 多份 `dsh-shell.css`/`home-ui.css` 副本 |
| 去重后（当前全量） | **229** | `selector\|prop\|value` 规则级去重 + 按值计数 |
| 其中 `market-chat/`（**第 6 空间，不在 45 屏内**） | **10** | 见附录 A |
| **45 屏口径（5 空间）** | **219** | ✅ 与 `implementation_plan.md` §5 的 219 逐项吻合 |

**为什么实测会看到 229**：`implementation_plan.md` 写 219 时 Mockup 是 **16 份** CSS；现在是 **20 份**，多出的是 `market-chat/`（4 份：`market-chat-ui.css` / `home-ui.css` / `sync-ui.css` / `dsh-shell.css`）。它做的是配置市场与聊天节点，属 45 屏之外的补屏，贡献 10 条。**219 + 10 = 229**，差额 0。

### 0.1 四级分布（45 屏口径，与 implementation_plan.md §5 逐格对齐）

| 级别 | 本轮实测 | implementation_plan.md §5 | 内容 |
| --- | --- | --- | --- |
| L1 机械 snap | **110** | 110 | 间距奇数档 3/5/7/9/11/13（80）+ 圆角 2/3/5/6px（30） |
| L2 token 替换 | **64** | 64 | 硬编码 hex 40 + rgb/hsl 24 |
| L3 需判断 | **21** | 21 | 间距 18/20/28/30/32/34（20）+ 圆角 24px（1） |
| L4 上报（字号） | **24** | 24 | 字号 14/15/16/18（23）+ 11.5（1） |
| **合计** | **219** | **219** | |

### 0.2 状态分布（逐条判定，判据是真实 `module.css` 的实测值）

| 状态 | 条数 | 判据（实测，非「我看过了」） |
| --- | --- | --- |
| **已落** | 173 | 见 §6 的四段实测命令 |
| **无需处理** | 15 | `css-scale-guard.test.ts` 的 `ALLOWED_RADIUS` 含 `6px`（口径冲突，见 §1） |
| **不做** | 24 | L4 上报项，按「产品四档为准」裁决不落地 |
| **待办** | 7 | 真实 `module.css` 仍有 3 处 `padding-left: 18px`，且守卫不覆盖该属性（见 §5.2） |

**为什么 L1 / L2 能整体判「已落」**：这不是推断——真实 `config-manager.module.css` 现在是
**hex 0 条 / rgb 0 条 / 圆角越界 0 条 / 字号越界 0 条**，奇数档间距 0 条。
也就是说 Mockup 侧这批值**没有一条被搬进产品**，产品保持了原 scale。台账记的是「决策点」，不是「待改文件」。

## 1 · 口径冲突（必须在台账开头写明）

| # | 冲突 | 本次按哪个 | 代价 |
| --- | --- | --- | --- |
| C-1 | `baseline.mjs` 的 `RADIUS` 集 = {4,8,12,16,20,999,0,50%}，**不含 6px**；`css-scale-guard.test.ts` 的 `ALLOWED_RADIUS` = {0,4,**6**,8,999,50%}，**不含 12/16/20** | **以守卫为准判状态**（守卫是执行者），但**条目数仍按 baseline 的 219 计**（那是派活口径） | 15 条 `6px` 圆角被标「无需处理」而非「已落」；若按 baseline 判会多 15 条待办，属假警报 |
| C-2 | `scale-05` 的 `SPACING_PROPS` = `padding` / `margin(-top..)` / `gap` / `row-gap` / `column-gap`，**不含 `padding-left/right` 等单边 padding** | 如实记为**守卫缺口**，台账 18px 那 7 条标「待办」 | 3 处真实代码的 `padding-left: 18px` 目前无人拦 |

## 2 · 记账粒度说明（为什么表里是「空间 + 文件」不是「屏」）

一条 Mockup 规则由**整个空间共享**：`home-ui.css` 里的 `.hm-chip` 会同时出现在 `home.html` / `schedule.html` / `export.html`。
45 个屏文件里没有任何一个独占某条 CSS 规则的证据，**按屏归因就是编造**。
所以列取 `空间 + 文件 + 选择器`，三跳可复原：空间 → `screen-map.json` 的 `space` 字段 → 该空间的屏 ID 列表。
空间 ↔ 屏 ID 对照：

| 空间 | 屏 ID | 屏数 |
| --- | --- | --- |
| `home-page` | HP-01..HP-07 | 7 |
| `library-page` | LB-01..LB-06 | 6 |
| `sync-page` | SY-01..SY-13 | 13 |
| `three-pages` | TP-01..TP-07 | 7 |
| `environment-page` | EV-01..EV-12 | 12 |

---

## 3 · L4 专节 · 字号 24 条（改的是第一眼密度，单独成节）

这 24 条不是间距问题，是**两套字号体系的差**：真实产品 `--cm-fs-meta/table/base/title` = 11 / 12 / 12.5 / 13，
Mockup 用 14 / 15 做正文、16 / 18 做标题。**产品是对的，Mockup 是画松了。**

**裁决：不做。** 理由三条：

1. 改产品四档 = 全站字号地震（`--cm-fs-base` 守卫注释原话），影响面远大于「45 屏视觉稿对齐」；
2. Mockup 是视觉依据不是实现依据（`screen-map.md` §3 硬规矩）；
3. 真实 `module.css` 实测 **字号越界 0 条**、唯一字面量是合法的 `12px`，全站字号已全部走 `var(--cm-fs-*)`。

| # | 空间 `文件` | 选择器 | 原值 | snap 到 | 级别 | 方向理由 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | library-page `library-ui.css` | `[data-slot="main"] .lb-empty-title` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 2 | library-page `library-ui.css` | `[data-slot="main"] .lb-name` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 3 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-dtitle` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 4 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-ptitle` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 5 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-sumnum` | `18px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 6 | environment-page `dsh-shell.css` | `.dsh-app .dsh-acct` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 7 | environment-page `dsh-shell.css` | `.dsh-app .dsh-crumbs` | `16px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 8 | environment-page `dsh-shell.css` | `.dsh-app .dsh-msg-ai` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 9 | environment-page `dsh-shell.css` | `.dsh-app .dsh-msg-me` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 10 | environment-page `dsh-shell.css` | `.dsh-app .dsh-new` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 11 | environment-page `dsh-shell.css` | `.dsh-app .dsh-ph` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 12 | environment-page `dsh-shell.css` | `.dsh-app .dsh-row` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 13 | environment-page `dsh-shell.css` | `.dsh-app .dsh-scell` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 14 | environment-page `dsh-shell.css` | `.dsh-app .dsh-sec` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 15 | environment-page `dsh-shell.css` | `.dsh-app .dsh-sess` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 16 | environment-page `dsh-shell.css` | `.dsh-app .dsh-stitle` | `16px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 17 | environment-page `env-ui.css` | `[data-slot="main"] .ev-title h1` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 18 | environment-page `env-ui.css` | `[data-slot="main"] .p-repairhead h1` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 19 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-card-title` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 20 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-ch-name` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 21 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-dialog-title` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 22 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-item-name` | `14px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 23 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-menu-item .sy-kbd` | `11.5px` | `11px` | L4 | 等宽 kbd 的 +0.5px 视觉补偿，在等宽体下不可辨；kbd 属弱化信息归 meta 档（11px） | 不做 |
| 24 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-title` | `18px` | `13px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |

**给设计者的一句话**：这 24 条**不需要改任何文件**。若以后真要让 Mockup 与产品同密度，正确做法是重画 Mockup 的正文档为 12.5/13，而不是把产品加到 14/15。

---

## 4 · L2 · 颜色 64 条（全部已落）

真实 `module.css` 实测 **hex 0 条 / rgb 0 条**（去注释后）。颜色三层单向依赖已成立：组件只写 `--cm-*`，`--dsw-*` 只在 `--cm-*` 定义行出现。

| # | 空间 `文件` | 选择器 | 原值 | snap 到 | 级别 | 方向理由 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-btn-danger` | `#fff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 2 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-dialog` | `0 24px 64px rgba(0, 0, 0, 0.28)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 3 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-veil` | `rgba(15, 17, 21, 0.32)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 4 | environment-page `dsh-shell.css` | `.dsh-app .dsh-composer` | `0 4px 16px rgba(0, 0, 0, 0.04)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 5 | environment-page `dsh-shell.css` | `.dsh-app .dsh-modal` | `0 24px 64px rgba(0, 0, 0, 0.18)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 6 | environment-page `dsh-shell.css` | `.dsh-app .dsh-send` | `#fff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 7 | environment-page `dsh-shell.css` | `.dsh-app .dsh-split` | `#fff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 8 | environment-page `dsh-shell.css` | `:root` | `#ffffff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 9 | environment-page `dsh-shell.css` | `:root` | `#f9fafb` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 10 | environment-page `dsh-shell.css` | `:root` | `#ffffff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 11 | environment-page `dsh-shell.css` | `:root` | `#0f1115` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 12 | environment-page `dsh-shell.css` | `:root` | `#81858c` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 13 | environment-page `dsh-shell.css` | `:root` | `rgba(0, 0, 0, 0.12)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 14 | environment-page `dsh-shell.css` | `:root` | `#ebeef2` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 15 | environment-page `dsh-shell.css` | `:root` | `#4176e6` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 16 | environment-page `dsh-shell.css` | `:root` | `#0f1115` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 17 | environment-page `dsh-shell.css` | `:root` | `#ffffff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 18 | environment-page `dsh-shell.css` | `:root` | `#4176e6` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 19 | environment-page `dsh-shell.css` | `:root` | `rgba(15, 17, 21, 0.24)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 20 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#151517` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 21 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#1b1b1c` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 22 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#1f1f22` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 23 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#f9fafb` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 24 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#adb2b8` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 25 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `rgba(255, 255, 255, 0.16)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 26 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#2c2c2f` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 27 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#7aaaff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 28 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#f9fafb` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 29 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#0f1115` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 30 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `#7aaaff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 31 | environment-page `dsh-shell.css` | `[data-theme="dark"]` | `rgba(0, 0, 0, 0.56)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 32 | environment-page `dsh-shell.css` | `[data-theme="dark"] .dsh-app .dsh-new` | `#3a3a3e` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 33 | environment-page `env-ui.css` | `[data-slot="main"] .ev-check input::after` | `solid #fff` | `var(--cm-*)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 34 | environment-page `env-ui.css` | `[data-slot="main"] .ev-seg-item[data-active]` | `0 1px 2px rgba(0, 0, 0, 0.08)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 35 | environment-page `env-ui.css` | `[data-slot="main"] .p-drawer` | `0 8px 24px rgba(0, 0, 0, 0.10)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 36 | environment-page `env-ui.css` | `[data-slot="main"] .p-menu` | `0 6px 16px rgba(0, 0, 0, 0.12)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 37 | environment-page `env-ui.css` | `[data-slot="main"] .p-switch::after` | `#fff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 38 | environment-page `env-ui.css` | `[data-slot="main"] .p-switch::after` | `0 1px 2px rgba(0, 0, 0, 0.2)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 39 | environment-page `sync-ui.css` | `[data-slot="main"]` | `#5b6068` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 40 | environment-page `sync-ui.css` | `[data-slot="main"]` | `#157a46` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 41 | environment-page `sync-ui.css` | `[data-slot="main"]` | `rgba(21, 122, 70, 0.10)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 42 | environment-page `sync-ui.css` | `[data-slot="main"]` | `#8f5406` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 43 | environment-page `sync-ui.css` | `[data-slot="main"]` | `rgba(143, 84, 6, 0.10)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 44 | environment-page `sync-ui.css` | `[data-slot="main"]` | `#ad2119` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 45 | environment-page `sync-ui.css` | `[data-slot="main"]` | `rgba(173, 33, 25, 0.08)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 46 | environment-page `sync-ui.css` | `[data-slot="main"]` | `#2a5d9e` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 47 | environment-page `sync-ui.css` | `[data-slot="main"]` | `rgba(42, 93, 158, 0.08)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 48 | environment-page `sync-ui.css` | `[data-slot="main"]` | `#4a4f57` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 49 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-btn-danger` | `#fff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 50 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-dialog` | `0 24px 64px rgba(0, 0, 0, 0.28)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 51 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-pop` | `0 8px 24px rgba(0, 0, 0, 0.14)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 52 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-switch::after` | `#fff` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 53 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-switch::after` | `0 1px 2px rgba(0, 0, 0, 0.2)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 54 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-veil` | `rgba(15, 17, 21, 0.32)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 55 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `#a6acb4` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 56 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `#4ec98a` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 57 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `rgba(78, 201, 138, 0.14)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 58 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `#e2a53c` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 59 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `rgba(226, 165, 60, 0.14)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 60 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `#ff9d94` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 61 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `rgba(255, 157, 148, 0.12)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 62 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `#8ab4f8` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 63 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `rgba(138, 180, 248, 0.14)` | `color-mix(in srgb, var(--cm-*) N%, transparent)` | L2 | `rgba()` 字面量绕过 token；半透明一律走 `color-mix(in srgb, var(--cm-*) N%, transparent)` | 已落 |
| 64 | environment-page `sync-ui.css` | `[data-theme="dark"] [data-slot="main"]` | `#c3c9d1` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |

---

## 5 · L1 + L3 · 间距与圆角 131 条

### 5.1 L1 机械 110 条

| # | 空间 `文件` | 选择器 | 原值 | snap 到 | 级别 | 方向理由 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | home-page `home-ui.css` | `[data-slot="main"] .hm-chip` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 2 | home-page `home-ui.css` | `[data-slot="main"] .hm-err` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 3 | home-page `home-ui.css` | `[data-slot="main"] .hm-err` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 4 | home-page `home-ui.css` | `[data-slot="main"] .hm-field` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 5 | home-page `home-ui.css` | `[data-slot="main"] .hm-health` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 6 | home-page `home-ui.css` | `[data-slot="main"] .hm-lossy-row` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 7 | home-page `home-ui.css` | `[data-slot="main"] .hm-lossy-tag` | `5px` | `8px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 8 | home-page `home-ui.css` | `[data-slot="main"] .hm-pend` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 9 | home-page `home-ui.css` | `[data-slot="main"] .hm-pend` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 10 | home-page `home-ui.css` | `[data-slot="main"] .hm-row` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 11 | home-page `home-ui.css` | `[data-slot="main"] .hm-run-bar` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 12 | home-page `home-ui.css` | `[data-slot="main"] .hm-run-bar i` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 13 | home-page `home-ui.css` | `[data-slot="main"] .hm-run-row2` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 14 | home-page `home-ui.css` | `[data-slot="main"] .hm-seg` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 15 | home-page `home-ui.css` | `[data-slot="main"] .hm-seg` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 16 | home-page `home-ui.css` | `[data-slot="main"] .hm-skel-row` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 17 | home-page `home-ui.css` | `[data-slot="main"] .hm-warn` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 18 | home-page `home-ui.css` | `[data-slot="main"] .hm-warn` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 19 | home-page `home-ui.css` | `[data-slot="main"] .sy-card > .hm-kv` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 20 | home-page `home-ui.css` | `[data-slot="main"] .sy-track .sy-fill` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 21 | library-page `library-ui.css` | `[data-slot="main"] .lb-badge` | `5px` | `8px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 22 | library-page `library-ui.css` | `[data-slot="main"] .lb-btn` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 23 | library-page `library-ui.css` | `[data-slot="main"] .lb-btn` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 24 | library-page `library-ui.css` | `[data-slot="main"] .lb-chev` | `5px` | `8px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 25 | library-page `library-ui.css` | `[data-slot="main"] .lb-chip` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 26 | library-page `library-ui.css` | `[data-slot="main"] .lb-chip` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 27 | library-page `library-ui.css` | `[data-slot="main"] .lb-foot` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 28 | library-page `library-ui.css` | `[data-slot="main"] .lb-group-n` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 29 | library-page `library-ui.css` | `[data-slot="main"] .lb-head` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 30 | library-page `library-ui.css` | `[data-slot="main"] .lb-head` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 31 | library-page `library-ui.css` | `[data-slot="main"] .lb-ifdiff-line` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 32 | library-page `library-ui.css` | `[data-slot="main"] .lb-item` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 33 | library-page `library-ui.css` | `[data-slot="main"] .lb-mi` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 34 | library-page `library-ui.css` | `[data-slot="main"] .lb-note` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 35 | library-page `library-ui.css` | `[data-slot="main"] .lb-note` | `11px` | `10px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 36 | library-page `library-ui.css` | `[data-slot="main"] .lb-prow` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 37 | library-page `library-ui.css` | `[data-slot="main"] .lb-prow-note` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 38 | library-page `library-ui.css` | `[data-slot="main"] .lb-reason-n` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 39 | library-page `library-ui.css` | `[data-slot="main"] .lb-secs` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 40 | library-page `library-ui.css` | `[data-slot="main"] .lb-secs` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 41 | library-page `library-ui.css` | `[data-slot="main"] .lb-sort` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 42 | library-page `library-ui.css` | `[data-slot="main"] .lb-sort` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 43 | library-page `library-ui.css` | `[data-slot="main"] .lb-sort` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 44 | library-page `library-ui.css` | `[data-slot="main"] .lb-stat` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 45 | library-page `library-ui.css` | `[data-slot="main"] .lb-stat` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 46 | library-page `library-ui.css` | `[data-slot="main"] .lb-stats` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 47 | library-page `library-ui.css` | `[data-slot="main"] .lb-tag` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 48 | library-page `library-ui.css` | `[data-slot="main"] .lb-track` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 49 | library-page `library-ui.css` | `[data-slot="main"] .lb-track i` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 50 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-alert` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 51 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-badge` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 52 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-btn-sm` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 53 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-chead` | `11px` | `10px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 54 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-chead` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 55 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-dfoot` | `11px` | `10px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 56 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-dhead` | `13px` | `12px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 57 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-filter` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 58 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-find` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 59 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-headline` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 60 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-headline` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 61 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-headline-gap` | `11px` | `10px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 62 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-logrow` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 63 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-lres` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 64 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-metric` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 65 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-metric` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 66 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-metric` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 67 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-opt` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 68 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-opttag` | `5px` | `8px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 69 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-opttop` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 70 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-phead` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 71 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-progress` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 72 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-progress > i` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 73 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-row` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 74 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-rungroups > span` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 75 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-search` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 76 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-sect-gap` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 77 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-skel` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 78 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-stack` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 79 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-status` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 80 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-status-act` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 81 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-status-act` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 82 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-tab` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 83 | three-pages `tp-ui.css` | `border-radius: var(--dsh-radius-md); [data-slot="main"] .tp-runlog-head` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 84 | three-pages `tp-x1.css` | `[data-slot="main"] .hm-card-act` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 85 | three-pages `tp-x1.css` | `[data-slot="main"] .hm-card-act` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 86 | three-pages `tp-x1.css` | `[data-slot="main"] .tp-frag-note` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 87 | environment-page `dsh-shell.css` | `.dsh-app .dsh-logo-tag` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 88 | environment-page `dsh-shell.css` | `.dsh-app .dsh-logo-tag` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 89 | environment-page `dsh-shell.css` | `.dsh-app .dsh-logo-tag` | `3px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 90 | environment-page `env-ui.css` | `[data-slot="main"] .ev-kv` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 91 | environment-page `env-ui.css` | `[data-slot="main"] .p-backband` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 92 | environment-page `env-ui.css` | `[data-slot="main"] .p-backline` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 93 | environment-page `env-ui.css` | `[data-slot="main"] .p-menu-item` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 94 | environment-page `env-ui.css` | `[data-slot="main"] .p-pre` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 95 | environment-page `env-ui.css` | `[data-slot="main"] .p-radio` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 96 | environment-page `env-ui.css` | `[data-slot="main"] .p-sess-row` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 97 | environment-page `env-ui.css` | `[data-slot="main"] .p-sess-row` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 98 | environment-page `env-ui.css` | `[data-slot="main"] .p-sess-row[data-active]` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 99 | environment-page `env-ui.css` | `[data-slot="main"] .p-step` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 100 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-card-desc` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 101 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-file-row` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 102 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-fill` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 103 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-meta` | `3px` | `2px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 104 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-opt` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 105 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-pd-badge` | `5px` | `8px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |
| 106 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-pd-note` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 107 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-state` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 108 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-tag` | `7px` | `6px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 109 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-tag` | `6px` | `8px` | L1 | 6px 在 `css-scale-guard` 的 `ALLOWED_RADIUS` 里本来就是合法档；`baseline.mjs` 的 RADIUS 集未含 → 无需处理 | 无需处理 |
| 110 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-track` | `2px` | `4px` | L1 | 2/3/5px 不在圆角档（4/8/12/16/20/999），就近并档；机械改动 | 已落 |

### 5.2 L3 需判断 21 条

| # | 空间 `文件` | 选择器 | 原值 | snap 到 | 级别 | 方向理由 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | home-page `home-ui.css` | `[data-slot="main"] .hm-drop` | `32px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 2 | home-page `home-ui.css` | `[data-slot="main"] .hm-options` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 3 | home-page `home-ui.css` | `[data-slot="main"] .hm-tchild` | `34px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 4 | home-page `home-ui.css` | `[data-slot="main"] .sy-card > .hm-kv` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |
| 5 | library-page `library-ui.css` | `[data-slot="main"] .lb-dlg .sy-dialog-body` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 6 | library-page `library-ui.css` | `[data-slot="main"] .lb-dlg .sy-dialog-head` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 7 | library-page `library-ui.css` | `[data-slot="main"] .lb-ifdiff` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 8 | library-page `library-ui.css` | `[data-slot="main"] .lb-search input` | `30px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 9 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-empty` | `34px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 10 | three-pages `tp-ui.css` | `[data-slot="main"] .tp-empty` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |
| 11 | environment-page `dsh-shell.css` | `.dsh-app .dsh-chat` | `28px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 12 | environment-page `dsh-shell.css` | `.dsh-app .dsh-composer` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 13 | environment-page `dsh-shell.css` | `.dsh-app .dsh-head` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 14 | environment-page `dsh-shell.css` | `.dsh-app .dsh-modal` | `24px` | `16px` | L3 | 24px 超出最大档 16px；块级容器用 16px 与其它卡一致 | 已落 |
| 15 | environment-page `dsh-shell.css` | `.dsh-app .dsh-sess` | `34px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 16 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-acts` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |
| 17 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-card-head` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |
| 18 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-file-row` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |
| 19 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-more` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |
| 20 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-pd-dir` | `32px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 21 | environment-page `sync-ui.css` | `[data-slot="main"] .sy-track` | `18px` | `16px` | L3 | 18px 两侧都说得通：并入 16px 会更紧、24px 会散开；真实代码选择「保留 18」，见 §7 的 T-1 / T-2 | 待办 |

---

## 6 · 证据（命令 + 退出码 + 实际输出）

```text
$ node .tmp/gen-snap-ledger.mjs
Mockup CSS 文件 20 份 / 去重后 snap 决策点 229 条
  按级别 {"L2":65,"L1":112,"L4":26,"L3":26}
  按空间 {"environment-page":115,"home-page":24,"library-page":35,"market-chat":10,"three-pages":45}
  去掉 market-chat（第 6 空间，不在 45 屏内）= 219
真实 module.css：hex 0 / rgb 0 / 字号 12
  越界 字号 0 / 间距 6 / 圆角 0
EXIT=0
```

```text
$ node docs/plans/2026-12-08-ui-rebuild/audit/baseline.mjs
  hex 色值（去注释）                    0
  rgb()/hsl()（去注释）               0
  font-size 声明                   228
EXIT=0
```

```text
$ node --test src/client/css-scale-guard.test.ts
✔ scale-01 字号只走 --cm-fs-*，且 token 必须取自原生字体 token
✔ scale-02 圆角只走 --cm-r-*（+ 药丸/50%/0 豁免），且 token 必须派生自原生 radius scale
✔ scale-03 行高只有 2 档（1.25 标题 / 1.5 正文）
✔ scale-04 z-index 一律走 --cm-z-* 语义 token（不得写字面量）
✔ scale-05 间距（padding/margin/gap）只用 9 档 + 显式豁免，且豁免数量不得增长
✔ scale-07 动效令牌必须有定义（引用侧的每个 var(--cm-motion-*) 都要能落地）
✔ scale-06 反自检：注入越界值必须被抓到（防止守卫因解析失效而永远绿灯）
ℹ tests 7  ℹ pass 7  ℹ fail 0
EXIT=0
```

```text
$ node -e "<复现 scale-05 的扫描逻辑>"
L1303 padding: 0 10px 0 38px
L1308 padding: 2px 10px 10px 38px
L5395 padding: 0 10px 0 22px
bad total 3
```

前两条 38px、第三条 22px 都在 `SPACING_EXEMPT` 里（登记上限 2 / 1，未超）。
`padding-left: 18px`（L4685 / L4856 / L5629）**一条都没被扫到** —— 因为 `SPACING_PROPS` 不匹配单边 padding（口径冲突 C-2）。

### 6.1 逐条状态与 git 的对应

Mockup 侧这 219 条**没有一条被搬进产品**，所以台账里没有「某条 snap 由某次提交落地」这种对应关系。
真正发生的是反向：产品一直守着自己的 scale，重构只是**用产品的 scale 去约束 Mockup 的落地形态**。
因此状态列给的是**真实代码的实测结论**，不是提交号。与之相关的提交（用来核对「产品 scale 确实没被这批值污染」）：

```text
$ git log --oneline -6 -- src/client/config-manager.module.css
8d4f758e style(css): .v2LogBlock 240px 执行日志块（SY-13）
b79b7b96 docs(css): 两处新规则注释压成指针，理由搬进 DESIGN.md（裕量 0 → 7）
a1264bd1 feat(ui): MoreMenu 分隔线（数据驱动）+ factGrid[data-emph]；token-06c 扩到测试断言
84b844ed feat(guard): 引用完整性 ref-01~04 + 悬空 token token-06；孤儿白名单；CSS 分拣工具正规化
a1f4f120 style(home-lib): 时间线列表 + 单列统一差异 + 其它 agent 打包态 + 迁移历史组头（module.css 净 -14）
1d40238e style(css)+docs: 建 .metaText 并入两条重复声明；数字单独着色改裁定；预算规则改判成文
```

---

## 7 · 待办与上报（不擅改，交回 owner）

| # | 事项 | 证据 | 该谁改 |
| --- | --- | --- | --- |
| T-1 | 真实 `module.css` 3 处 `padding-left: 18px`（L4685 / L4856 / L5629）不在九档 | 本文 §6 第四段命令输出 | 设计系统官（`module.css` 单写者） |
| T-2 | `scale-05` 的 `SPACING_PROPS` 不覆盖单边 `padding-left/right`，导致 T-1 无人拦 | `src/client/css-scale-guard.test.ts:27` 正则 | 设计系统官（`css-*.test.ts` 归他） |
| T-3 | `baseline.mjs` 的 `RADIUS` 集与 `ALLOWED_RADIUS` 不一致（6px / 12/16/20） | §1 冲突 C-1 | 重构总队长（`baseline.mjs` 归他） |
| T-4 | `market-chat` 10 条未进 45 屏口径 | 附录 A | 重构总队长裁决是否纳入第 6 空间台账 |

## 附录 A · `market-chat` 10 条（第 6 空间，不在 45 屏内，单列不混入 219）

| # | 空间 `文件` | 选择器 | 原值 | snap 到 | 级别 | 方向理由 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | market-chat `market-chat-ui.css` | `[data-theme="dark"] [data-slot="main"] .sy-btn-danger` | `#2b0d0a` | `var(--cm-*)` | L2 | 颜色三层单向依赖：组件只写 `--cm-*`，硬编码 hex 会让主题/暗色失效 | 已落 |
| 2 | market-chat `market-chat-ui.css` | `[data-slot="main"].mc-chatroot` | `28px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 3 | market-chat `market-chat-ui.css` | `[data-slot="main"].mc-chatroot` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 4 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-head-title` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 5 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-sec-title` | `15px` | `12.5px` | L4 | 真实产品只有 11/12/12.5/13 四档（`--cm-fs-*`），Mockup 整体大 1–5px；引擎注释原话「改它 = 全站字号地震」，故按产品为准不落地 | 不做 |
| 6 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-search input` | `30px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
| 7 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-skel-row` | `9px` | `8px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 8 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-filerow` | `5px` | `4px` | L1 | 奇数档不在九档白名单内，就近并入偶数档；机械改动，视觉无感 | 已落 |
| 9 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-filebar` | `1px` | `4px` | L3 | 24px 超出最大档 16px；块级容器用 16px 与其它卡一致 | 已落 |
| 10 | market-chat `market-chat-ui.css` | `[data-slot="main"] .mc-diffline` | `20px` | `24px` | L3 | 28/30/32/34 请并入 24 档，20 就近并入 24；保持块间距单档，不新增第二套密度 | 已落 |
