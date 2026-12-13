# UI 一致性审计 —— Mockup 设计稿（45 屏 + 1 外壳）

> 规则与口径：视觉唯一权威是 `DESIGN.md`；本文件只放**审计事实、基准取值与定位**。
> 审计基准：`.tmp/design/sync-page/`（13 屏 + `_shell.html`）的 `sync-ui.css` + `dsh-shell.css`。
> 状态：**已合并** —— §1–§9 全部定稿；431 条事实聚合成 27 个问题条目（P0×4 / P1×16 / P2×3 / P3×4）。
> 生成：2026-12-08 ｜ 只读审计，未修改任何 Mockup / CSS / 组件 / Token。
> **审计期间有两个目录被重新构建**（`three-pages` 19:44、`environment-page` 19:53），基准目录未动；重建后的复核结论见 §1.3。

---

## 1. 已扫描的设计空间及页面清单

`.tmp/design/` 下 5 个活跃设计空间，共 **45 屏 + 1 外壳**。`.backup-20261207-214329`、`.backup-20261207-2350-aligned` 是历史备份，**不审**；`environment-page/_archive/`（4 屏 + `build-env.mjs`）是归档，**不审**；各目录 `refs/`（22 张标注 PNG）是参考图，**不审**。

| 目录 | 屏数 | 文件 | 私有 CSS |
|---|---|---|---|
| `sync-page`（**基准**） | 13 + 1 外壳 | `sync-main` `sync-banners` `sync-conflict` `sync-diff` `sync-workdir` `sync-channel-config` `sync-channel-menu` `sync-push-preview` `sync-restore` `sync-autosync` `sync-settings` `sync-v2-tasks` `sync-confirm` + `_shell.html` | `sync-ui.css` **318 行**、`dsh-shell.css` **132 行** |
| `home-page` | 7 | `home` `export` `import` `import-detail` `foreign` `picker` `schedule` | `home-ui.css` **344 行** |
| `library-page` | 6 | `library` `library-consult` `library-delete` `library-inspect` `library-pull` `library-restore` | `library-ui.css` 237 行 |
| `three-pages` | **7** | `activity` `activity-cancel` `history` `about` `about-update` `about-release-notes` + **`home-recent-runs`**（首页›最近活动局部稿 X1） | `tp-ui.css` **704 行 / 30296 B** + `tp-x1.css` 71 行 / 2382 B |
| `environment-page` | 12 | `env-profiles` `env-profile-drawer` `env-space` `env-cleanup` `env-repair` `env-repair-layout` `env-repair-sessions` `env-rollback` `env-rollback-preview` `env-health` `env-health-attention` `env-incident-drawer` | `env-ui.css` **547 行** + 12 份内联 `<style>`（每份 176 行） |

> **行数口径**：按字节 `0x0A` 计（`[System.IO.File]::ReadAllBytes()`）。`Get-Content` 默认编码在 UTF-8 多字节处吞换行，曾得出 317 / 130 / 340 / 674 / 534 的偏小假数，**已作废**（三名审计员独立发现同一陷阱）。

### 1.1 共享层副本校验（先证基准唯一）

| 文件 | `sync-page` | `home` / `library` | `three` | `environment` |
|---|---|---|---|---|
| `sync-ui.css` | 20509 B / 318 行 / `C6BE9BDD14E8` | 20634 B / 319 行 / `03C5546646BF` | 20638 B / 319 行 / **`71DB5FE71073`** | 20635 B / 319 行 / `7DABA1416AF6` |
| `dsh-shell.css` | 10690 B / 132 行 / `CA73A5383135` | 10817 B / 133 行 / `40E966718369` | 10821 B / 133 行 / **`E3EC7334F30C`** | 10818 B / 133 行 / `949085530FD7` |

`Compare-Object`（UTF-8 解码）实测：差异**只有一行**生成器头注释（`build-pages.mjs` / `build-shared.mjs`）。规则字节一致。

**hash 是 4 种、不是 3 种**：`three-pages` 的头注释写「唯一源在**设计目录 ../sync-page**」，其余写「唯一源在**同步页设计目录**」；`environment` 用 `build-shared.mjs`。字节差（+4 / +1）全在注释行内，**不影响规则一致性**。
→ 其他目录的这两份是生成物（头注释自证「勿手改，唯一源在同步页」），**只作被审对象，不作基准**。

### 1.2 已知不存在的目录

设计工作台曾提示 `library-page-v2` —— 该目录**不存在**（实测 5 个目录，无此项）。记录在案，不计为缺陷。

### 1.3 审计期间的状态变化（必须记录）

审计启动（19:32）到合并（19:56）之间，**两个目录被重新构建**，基准目录未动：

| 目录 | 变动 | 时间 | 影响 |
|---|---|---|---|
| `sync-page` | **0 个文件** | — | **基准稳定**，唯一性成立 |
| `home-page` | **0 个文件** | — | — |
| `library-page` | **0 个文件** | — | P0-1 / P0-2 引用在合并时点复核仍成立 |
| `three-pages` | **14 / 16** | 19:44:29 | `build-pages.mjs` 重跑：**新增第 7 屏 `home-recent-runs.html`**，并带入 `tp-x1.css`、`home-ui.css` 生成副本；`about` / `about-release-notes` / `about-update` / `history` 四屏 html 行数各 **+1** |
| `environment-page` | **18 / 21** | 19:53:59 | `build-redesign.mjs` 重跑：**`env-ui.css` 仍 547 行**；12 屏 html 行数 296–384 |

**重建后的复核结果**（合并时点重测，不是沿用审计时点结论）：

| 结论 | 复核 |
|---|---|
| P0-1 `library-ui.css:70` 字面 `\n` | **仍在**（library-page 未变动） |
| P0-2 `library-restore.html:194-196` 三处 `undefined` | **仍在**，`--sy-undefined` 仍 0 定义 |
| P0-3 `.p-num` / `.p-table` / `.p-fix` 零定义 | **仍 10 / 1 / 1 处使用、0 处定义** |
| P0-4 `var(--dsh-emphasis)` | **仍 12 处引用、0 处定义** |
| P1-9 `history.html:175-180` 内联骨架 | **仍在原位**，`border-radius:8px`/`7px` 未改 |
| P1-4 / P1-6 关键行号 | `tp-ui.css:318` 模板值、`:568`、`:522` —— **重建后实测已变**：`:318` = `font-size:18px`、`:568` = `15px`、`.tp-select` 圆角为 `var(--tp-r)`=16。**旧值「20px / 14.5px / 7px」作废** |

→ **4 条 P0 与关键 P1 的结论在重建后全部成立。** 若某屏行号与审计时点差 1 行（three-pages 四屏），以本节复核时点为准。

**第 7 屏的处理**：`home-recent-runs.html`（105 行）为 19:44 构建产出的「首页 › 最近活动 **局部稿（X1）**」，`three-pages/README.md` 自述「整页首页仍属 `../home-page/`」。已在合并阶段补审，结论并入 P1-4（新增第 8 处 7px 圆角）与 P1-12（12×12 图标 + `stroke-width:1.8`）。

---

## 2. 统一视觉规范基准（以同步页为准）

> 完整签名表（11 节、逐条 `file:line`）在工作区 `.tmp/ui-audit/baseline-signature.md`。以下为判定用的关键轴线。

### 2.1 字号阶梯：7 档

| 档 | 值 | 代表位置 |
|---|---|---|
| H1 | 18px | `sync-ui.css:33` `.sy-title`（w600，`letter-spacing:-0.01em`） |
| H2 | 15px | `:65` `.sy-card-title`、`:238` `.sy-dialog-title`（w600） |
| H3 | 14px | `:110` `.sy-item-name`、`:137` `.sy-pick-row`、`:176` `.sy-ch-name` |
| Body | 13px | `:34` `:51` `:78` `:186` `:201` `:243` `:252` 等 20 处 |
| Small | 12.5px | `:60` `:70` `:112` `:118` `:206` `:270` 等 12 处 |
| Meta | 12px | `:71` `:177` `:194` `:246` `:256` `:290` 等 10 处 |
| Micro | 11.5px | `:191` `.sy-menu-item .sy-kbd`（唯一 <12px 档） |

行高：正文 `1.5`（`dsh-shell.css:44`）、控件 `1`、`sy-file` `1.5`、`pick-row` `1.4`、`opt` `1.45`、`tag` 固定 `17px`。

### 2.2 控件高度：声明三档，实测 7 值（→ §9-①）

`config-manager.module.css:131` 定义 `--cm-h-sm: 24px; --cm-h-md: 28px; --cm-h-lg: 32px;`。
Mockup 实测出现 **20 / 24 / 26 / 28 / 30 / 32 / 34** 共 7 个值（close 表见 `baseline-signature.md` §5）。

### 2.3 圆角：3 档 token + 5 处字面量

`--dsh-radius-sm: 8px` / `--dsh-radius-md: 12px` / `--dsh-radius-lg: 16px`（`dsh-shell.css:17-19`）。
字面量：`6px`（`.sy-tag:71`）、`5px`（`.sy-pd-badge:290`）、`2px`（`.sy-track:97`）、`999px`（`.sy-switch:247`）、`50%`（`.sy-dot:35`）。

### 2.4 语义色：11 个 `--sy-*` token

`--sy-muted/ok/ok-soft/warn/warn-soft/danger/danger-soft/info/info-soft/tag/ease`（`sync-ui.css:4-28`，含 dark 覆盖）。
约定（`:2`）：颜色只走 `--sy-*` / `--dsh-*`。硬编码仅 3 处且均为白字/阴影（`:248` `:317` `:225`）。

### 2.5 间距、边框、弹层、图标、过渡

- 页面骨架 `gap:12px; padding-top:10px`（`:31`）；卡头 `14 18 10`（`:64`）；列表项 `10 16`（`:105`）；槽位正文 `0 24 24`（`dsh-shell.css:130`）
- 边框一律 `1px solid var(--dsh-line)`，唯一虚线 `:148`（`.sy-add`）
- 弹窗 `520×max740`、遮罩 `rgba(15,17,21,.32)`+`blur(3px) saturate(.9)`、阴影 `0 24px 64px rgba(0,0,0,.28)`（`:229-235`）
- 弹层 `min-width:200`、阴影 `0 8px 24px rgba(0,0,0,.14)`、`padding:4px`（`:157-161`）
- 图标 `16×16` / `stroke-width:1.6` / `currentColor`（`:39`），小号 `14×14`（`:272` `:312`）
- 过渡 `150ms` / 弹层项 `120ms` / `transform 160ms` / `:active scale(.92|.97|.995)`，唯一缓动 `--sy-ease`

---

## 3. 所有发现的不一致

> **已合并**：三名审计员回传 **431 条事实四元组**（首页库 199 / 三页 141 / 环境 91）→ 按「同一成因」聚合为 **27 个问题条目**，逐条判定优先级。
> 原始事实表：`.tmp/ui-audit/findings-home-library.md`（448 行）、`findings-three-pages.md`（323 行）、`findings-environment.md`（360 行）。
> 判定原则：区分**有意的功能性差异**与**无意的视觉不一致**；P0 与 P1–P3 的分界是「样式是否真的生效」——不生效的不是风格问题，是缺陷。

### 3.0 判定规则（合并前定死，逐条机械套用，不按手感）

> **写者记录**：本节**非**本文件作者（UI 审计员）写入，出现在合并期间（mtime `2026-12-08 20:10:24`，与作者的改动窗口重叠）。已逐条核对：R1–R5 与作者 §3.1–§3.4 的判定**完全一致**（R5 = P0 定义、R4 = P3、R1a = §9-① 第 3 条、R3 = §9 的「待确认」口径），故**保留并采纳**。记录在案，避免后续误认为单一作者所写。

**R1 角色优先：先定角色，再比取值。**
同一组件先判它在本页担什么角色 —— 主操作 / 次操作 / 危险操作；行内 / 表单内 / 页头 / 弹层内；常规行 / 紧凑行。
角色不同 → **有意差异**，前提是该角色在基准里有对应档（基准自身就并列 `.sy-btn` 32 与 `.sy-link-btn` 26、`.sy-select` 30 与 `.sy-select-sm` 28，即「同组件按角色分档」是被允许的）。
**R1a（硬子条款，不看角色）**：**同一页同一排、同一列表、同一组内出现两个不同取值 → 一律不一致**。依据 `DESIGN.md` anti-pattern 21「同一排控件混高」。此条不接受「角色不同」豁免。

**R2 角色相同则比档，不比「看着差不多」。**

- 差 **≤1 档**（12 ↔ 12.5 字号、6 ↔ 8 圆角）→ 无意不一致；单页内 → **P2**，跨页并排 → **P1**
- 差 **≥2 档**或**跨体系**（8 ↔ 16 圆角、13 ↔ 18 字号）→ 无意不一致，**P1**（并排即见）
- 取值**不在基准任何一档之内**（字号 7 档 / 圆角 3 档 + 5 个结构性字面量 / 已登记布局高度 20·26·30·34·40·44）→ 无意不一致，同上两档判定

**R3 基准缺口不判错，只记待确认。**
基准里**没有**该场景（组件 / 容器 / 状态 / 密度）时，不得用「基准没有 ⇒ 它是错的」反推。记「待确认 + 缺的究竟是什么」，落 §9。**基准缺口 ≠ 不一致**。

**R4 值同、写法不同 = Token 化债务，不算视觉不一致。**
取值完全相同但一处硬编码、一处走 token（`#ad2119` vs `var(--sy-danger)`）→ **P3**，归 §8 而非 §3 视觉不一致。

**R5 样式未生效优先降维处理。**
一旦确认某条样式**根本没生效**（选择器写坏、token 零定义、字面 `undefined`），不再讨论「它本意差几档」——直接 **P0**。风格分歧只对**真正渲染出来**的取值成立。

### 3.1 P0 功能缺陷（样式未生效 / 渲染错误，**5 条**）

| # | 页面 | 组件 | 当前样式 | 基准样式 | 差异 | 优先级 |
|---|---|---|---|---|---|---|
| P0-1 | `library` 全部展开行 | 展开箭头 `.lb-chev` | `library-ui.css:70` 一行内塞 3 条规则，用**字面 `\n`** 分隔：`…opacity:0.55; }\n[data-slot="main"] .lb-row:hover .lb-chev…{opacity:1; }\n[data-slot="main"] .lb-chev:hover {background…}` | 基准无此写法；展开指示器应随 hover / `[data-open]` 变亮 | CSS 把 `\n` 解析为标识符转义（= 字符 `n`）→ 后两条规则的选择器实际变成 `n[data-slot="main"] …`，**永不命中**。后果：箭头 hover 无背景反馈、`[data-open]` 态不增亮；仅首条 `opacity:.55` 生效 | **P0** |
| P0-2 | `library-restore.html`（report 状态） | 失败行 `.lb-prow` | `:194` `<span class="lb-stat lb-stat-undefined">undefined</span>`、`:195` `title="undefined"`、`:196` `style="…color:var(--sy-undefined)"` | 应有真实统计值与已定义 token | 三处字面 `undefined` 直接渲染给用户；`lb-stat-undefined` 类**零定义**、`--sy-undefined` token **零定义**（实测全目录 `var(--sy-undefined)` 仅 1 处引用、0 处定义） | **P0** |
| P0-3 | `env-rollback-preview`（回退预览差异表） | `.p-table` / `.p-num` / `.p-fix` | 三组类被使用（`.p-num` **10 处**、`.p-table` **1 处**、`.p-fix` **1 处**），全目录 **0 处定义** | 差异表应有基准表格样式（`1px solid var(--dsh-line)` + 行高 32–34） | 类零定义 → 表格回落浏览器默认样式（默认边框/字体/间距），与同页其他区块视觉断裂。另：基座 `.ev-num`（`env-ui.css:179`，`tabular-nums`）**只在 `env-rollback.html` 用 13 次**，其余 11 屏零引用——迁移未完成的直接证据 | **P0** |
| P0-4 | `env-profiles` / `env-space` 等含开关的屏 | 开关开态 | `var(--dsh-emphasis)` 引用 **12 处**，全仓定义 **0 处** | 开态底应为 `--dsh-accent`（`dsh-shell.css` light `#4176e6` / dark `#7aaaff`） | 变量未定义 → `background` 声明失效，回退到上一级（`--sy-ok` 绿）。用户看到的是**绿色开关**，基准是**蓝色开关**；深浅两主题都错 | **P0** |
| P0-5 | `activity` / `activity-cancel` | 状态分流 `[data-state="attention"]` | `tp-ui.css:656-686` 只定义 **8 个状态**（live / empty / error / loading / ready / corrupted / available / upToDate），**无 `attention`**；而两屏各有 4–5 处 `attention`（`activity.html:5,76,82,98,144`、`activity-cancel.html:76,82,98,144`） | 8 个状态每个都是 3 行 `display:flex/block/grid`；`[data-for]{display:none}`（`:654`）无条件隐藏 | `[data-for~="attention"]` 的元素在**任何** `data-state` 下都命中「无条件隐藏」，且没有规则能把它打开 → `?state=attention` 这一态**永远渲染不出来**。design-state 声明与实际可渲染状态集**不一致** | **P0** |

### 3.2 P1 同一组件多值（跨屏/跨目录并排可辨，**16 条**）

| # | 页面 | 组件 | 当前样式 | 基准样式 | 差异 | 优先级 |
|---|---|---|---|---|---|---|
| P1-1 | home / library / three / env 全部含弹窗的屏 | 弹窗 `.sy-dialog` 及其私有两套 | 四套并存：① home 继承 `fixed/520/max-h 740`；② `picker.html` 单独改 `max-height:620`；③ library 全改 `position:absolute` + `max-h 668`，**宽度三值 520 / 460（pull）/ 420（delete）**，遮罩同时从 `fixed` 改 `absolute`；④ tp 改 `max-h 620`、`radius:14`、`shadow:0 60px .24`、`z-index:40`、遮罩 `rgba(12,14,18,.34)` 且**缺 `saturate(.9)`** | `sync-ui.css:229-235`：`520×max 740`、`radius:16`（`--dsh-radius-lg`）、`shadow:0 24px 64px rgba(0,0,0,.28)`、`z-index:31`、遮罩 `rgba(15,17,21,.32)` + `backdrop-filter:blur(3px) saturate(.9)`、`z-index:30` | 同一弹窗组件 **6 项参数各写各的**：宽度 3 种、最大高 2 种、圆角 14 vs 16、阴影两套、z-index 40 vs 31、遮罩色与滤镜不一致。`position` 从 fixed 改 absolute 后，滚动时会随容器移动而非锁屏 | **P1** |
| P1-2 | `env-incident-drawer` | 右侧抽屉 | `.p-drawerwrap` 基座定义 `340px` 右置；`:253` 行内改 `180px 1fr` **左置**，并弃用 `.p-drawer*` 改用 `.ev-card` | 无抽屉组件；基准侧栏 `width:575`（`dsh-shell.css:106`） | 同一抽屉在基座与单屏是**两种布局方向**（右置 340 vs 左置 180），且不走同一套类 | **P1** |
| P1-3 | env 含开关的屏 | 开关 `.ev-switch` | `28×16`、`radius:8`、圆点 `12px`、圆点色 `--dsh-card` | `sync-ui.css:247-248`：`34×20`、`radius:999`、圆点 `16×16`、`#fff` + `shadow 0 1px 2px rgba(0,0,0,.2)` | 尺寸小两档（28×16 vs 34×20、圆点 12 vs 16）、圆角从全圆 999 变 8px 方块感、圆点用卡色而非白 | **P1** |
| P1-4 | `three-pages` 6 屏 | 圆角分派 | `tp-ui.css` 28 处声明：`var(--tp-r)`×**16**（全 = lg 16）、`50%`×3、`var(--dsh-radius-md)`×2、`2px`×2、`999px`×2、`5px`×1、`var(--dsh-radius-lg)`×1、**`4px`×1**（`:520` `.tp-skel`） | 3 档 token 按控件分派：sm `8`（icon-btn / link-btn / select / menu-item / opt）、md `12`（btn / alert / pop）、lg `16`（card / list / dialog）（`sync-ui.css:43,117,185,200,211` / `:53,79,159` / `:63,104,130,234`）+ 5 处字面量（6/5/2/999/50%） | **`--tp-r` 是扁平化的**：16 处一律 lg 16，没有接住 sm/md 两档 → 图标按钮 +8、链接按钮 +8、下拉 +8、主按钮 +4、徽章 +10/+11（逐对见 `.tmp/ui-audit` 交付一表）。`4px` 既不在 3 档 token 也不在 5 处字面量清单内。**旧记录「10 种圆角 / 7px×7 / 8px×5 / 3px×2」已作废**（重建后实测如上）；`tp-x1.css` 的 7px 属 `home-recent-runs` 局部稿，不计入这 6 屏 | **P1** |
| P1-5 | `environment-page` 12 屏 | 圆角三档 | `--ev-r-1:4px` / `--ev-r-2:6px` / `--ev-r-3:8px` | sm `8` / md `12` / lg `16` | 三档**统一低一档**（4/6/8 vs 8/12/16），全目录每个圆角都比基准小一半 | **P1** |
| P1-6 | `three-pages` | 字号对位 | `tp-ui.css:188` `.tp-ctitle` **13px** w600、`:190` `.tp-cdesc` **12.5px**、`:236` `.tp-btn` `400 12.5px/1`；全部声明值 12/12.5/13/14/15/18 **六档，均在基准 7 档内** | `.sy-card-title` **15**px w600（`sync-ui.css:65`）、`.sy-card-desc` **13**（`:66`）、`.sy-btn` `500 **13px**/1`（`:78`） | 档位本身不越界（**旧记录「`:318` 20px、`:568` 14.5px」已作废**——重建后实测为 18 / 15，均合规）。真正的问题是**同角色对位差**：卡片标题 13 vs 15（**−2 档**）、卡片说明 12.5 vs 13、按钮 12.5·w400 vs 13·w500（字号 −0.5、字重 −100） | **P1** |
| P1-7 | `library-page` 6 屏 | 字号 | `library-ui.css` **13.5px×2**；另 12.5/13 两档 | 7 档（同上） | 新增 **13.5px** 一档，基准无此值（介于 Body 13 与 H3 14 之间） | **P1** |
| P1-8 | `environment-page` 12 屏 | 字号四档 | `--ev-fs-base:12.5px`、`--ev-fs-table:12px`、`--ev-fs-meta`、`--ev-fs-metric:18px` | Body `13px`、Small `12.5px`、Meta `12px`、H1 `18px` | base **12.5 vs 13**、table **12 vs 12.5** 各低 0.5px；`--ev-fs-metric:18px` 是**同值异义**（借 H1 值当指标数字）；基准 7 档里 **H1/H3/Micro 三档无对应变量**，H2 由字面量 `env-ui.css:196` + 各屏 `:144` 承担 | **P1** |
| P1-9 | `history.html` vs `about.html` | 骨架屏 | `history.html:171-192` **内联手写** 11 段骨架，圆角混用 `8px` / `7px`（`:175-180`）；`about.html` 用 `.tp-skel-*` 组件（`.tp-skel` 圆角 **`4px`**，`tp-ui.css:520`） | 基准无骨架组件；同类元素应同值 | 同一目录**两套骨架实现**；history 内联的 `7px` 与同页真实控件 `.tp-select`（`var(--tp-r)`=**16**）差 9px，骨架与实物圆角对不上；about 侧 `4px` 又是第三个值 | **P1** |
| P1-10 | home vs library | 状态派发机制 | home：全在私有 CSS，**30 条 `[data-state]`**；library：私有层 `.lb-b-on` **0 处使用**，实际派发是 **6 份页内 `<style>` 副本** | 基准：状态类由 CSS 统一派发 | 同一件事**两套机制**（属性派发 vs 类派发）；library 的 CSS 里写着无人使用的 `.lb-b-on`，是死代码 | **P1** |
| P1-11 | home / library | 状态徽标 | 三套实现并存 | `.sy-tag`：12px / `padding:1px 7px` / radius 6 / `line-height:17px`（`sync-ui.css:71`）；`.sy-pd-badge`：12px / radius 5 / `line-height:18px`（`:290`） | 基准自己有 2 套（tag 与 badge），实做铺到 **3 套**，第三套无基准出处 | **P1** |
| P1-12 | home / library / three | 图标尺寸与描边 | **tp 一处就 5 个尺寸**：`15`（`.tp-icobtn svg:69`）、`13`（`.tp-btn svg:250`、`.tp-find svg:351`）、`12`（`.tp-select svg:415`、`.tp-search svg:434`）、`11`（`.tp-filter svg:372`）、`14`（`.tp-alert svg:540`）；**描边 3 个值**：`1.6` / `1.8`（`:351,415,434,540`）/ **`2`**（`:372`）。另有 `tp-x1.css` 的 12px+1.8 属 home 局部稿 | **两档**：`16×16` 标准（`sync-ui.css:39`）、`14×14` 小号（`:272` `:312`）；描边一律 **`1.6`**（`:39`） | 同一目录内图标尺寸 **5 值 vs 基准 2 值**、描边 **3 值 vs 基准 1 值**。`1.8`/`2` 在 11–15px 小图标上视觉明显更重（同屏并排可辨）。**旧记录「四档、1.8 仅 tp-x1 一处」已作废** | **P1** |
| P1-13 | home 7 屏 | 输入框 `.sy-input` | `home-ui.css:184` 用**同特异度后写**覆盖为 `background:var(--dsh-card)` | `sync-ui.css:252`：底 `--dsh-bg`（**明注与卡的 `--dsh-card` 区别**） | 输入框底被抬到卡片色 → 输入框在卡内**失去下沉感**，与基准刻意区分 bg/card 的用意相反 | **P1** |
| P1-14 | `environment-page` 12 屏 | 分隔线 | `0.5px` 共 **63 处**（html + css 实测） | 一律 `1px solid var(--dsh-line)`（`§3`），唯一虚线例外 | 半像素线在非 2x 屏会**消失或变灰**（浏览器把 <1px 渲染为 0 或 1px 不定），基准明确「一律 1px」 | **P1** |
| P1-15 | 四个目录 | 过渡 `transition` | 实测：`home-ui.css` **0 条**、`library-ui.css` **2 条**、`tp-ui.css` **2 条**（`:700` 含 `transform 160ms` + `var(--sy-ease)`，`:704` 仅 `background/color 150ms`）、`env-ui.css` **1 条**（勾选框）。`var(--sy-ease)` 引用：tp **6 处**，其余目录待核 | `§8`：`150ms`（背景/颜色，6 类元素）、`120ms`（菜单/选项）、`160ms`（transform）、唯一缓动 `--sy-ease` | 覆盖面不足：基准「凡可交互元素都有过渡」（icon-btn / link-btn / select / add / pick-row / pd-row 共 6 类各 150ms + 菜单项 120ms），四目录合计仅 5 条。**旧记录「tp 0 条、0 处 `--sy-ease`」已作废** | **P1** |
| P1-16 | `environment-page` 12 屏 | 派生色机制 | `color-mix()` **88 处** | 预定义 soft 色：`--sy-ok-soft` / `-warn-soft` / `-danger-soft` / `-info-soft`（`sync-ui.css:8-13`） | 基准用**具名 soft token**，实做改 `color-mix` 现算——同色在两主题下的派生结果**逐屏可漂移**，且多一套 tint 机制。按 `AGENTS.md` UI 段，`color-mix` 只允许 `var(--cm-*)` 的 tint 用法，此处是 mockup 层 | **P1** |

### 3.3 P2 单页自相矛盾（**4 条**）

| # | 页面 | 组件 | 当前样式 | 基准样式 | 差异 | 优先级 |
|---|---|---|---|---|---|---|
| P2-1 | `history.html` | 骨架 vs 真实控件 | 内联骨架 `8px`；同页 `.tp-select` **`7px`** | sm `8px` | 同一页里两个「小圆角」取不同值，视觉上同类元素不同 | **P2** |
| P2-2 | `env-repair-layout` / `env-repair-sessions` | `.p-cols` 栅格 | 基座声明 `300px`；行内改 **`330px`**（2 屏） | 无对应；按 `§4` 间距节奏应为 8 的倍数 | 基座与行内**两个值**，且 330 不是 8 栅格 | **P2** |
| P2-3 | library 三个弹窗屏 | 弹窗定位 | `pull` / `delete` 用 `position:absolute`，其余 520 屏用 `fixed` | 一律 `fixed` + 居中，z 30/31 | 同类弹窗**一种锁屏、一种随容器**，交互行为不同 | **P2** |
| P2-4 | `three-pages` 导航条 / 骨架 / 弹窗 | `.tp-nav` / `.tp-skel` / `.tp-dialog` | `.tp-nav` `height:**44px**`（`tp-ui.css:32`）；`.tp-row` / `.tp-logrow` `min-height:36px`（`:198` `:298`）；`.tp-skel` `border-radius:4px`（`:520`）；`.tp-dialog`（`:555-566`）**无 `z-index` 声明**，而同组 `.tp-veil` 有 `30`（`:553`） | 布局高度已登记档 20/26/30/32/34（基准 §2.2）；圆角 3 档 + 5 字面量；弹窗基准 `.sy-dialog` 显式 `z-index:31`（`sync-ui.css:230`） | 三处越界/缺失：① `44px` **超七档上限 34**（外壳 tab 条才 35），是 tp 最大的一个「控件条」高度且无基准出处；② `4px` 圆角不在任何清单内；③ 弹窗缺 `z-index` → 层叠只能靠 DOM 顺序**隐式保证**，一旦 veil 后移或插入新层就翻车 | **P2** |

### 3.4 P3 Token 化债务（值相同或近似，写法不统一，**4 条**）

| # | 页面 | 组件 | 当前样式 | 基准样式 | 差异 | 优先级 |
|---|---|---|---|---|---|---|
| P3-1 | home / library / three | 字号硬编码 | `font-size:` 显式声明：home **56** / library **33** / tp **38** 处（若计入 `font:` 简写与内联属性，成员口径为 home 62 / library 39）；四层自定义属性 home 0、library 0 | 全部走档位（基准自己也用字面量，但只有 7 档且集中） | 字面量**覆盖面**与基准同级，但**档位集**更散（见 P1-6/7）；真正缺的是变量化，不是取值 | **P3** |
| P3-2 | home / library | 深色主题 | 两目录私有层**零自定义属性** → 无 `[data-theme="dark"]` 覆盖 | `sync-ui.css:17-28` 覆盖 10 个 `--sy-*` | 深色下私有层行为**未定义**（继承或被前级覆盖，取决于选择器优先级）。是有意只做浅色稿还是漏做，见 §9-③ | **P3** |
| P3-3 | `environment-page` 12 屏 | 内联 `<style>` 复制 | **12 屏各带一份 176 行 `<style>`**（9 屏 176 行、3 屏 177 行；合计 **2115 行**，是基座 `env-ui.css` 547 行的 **3.9 倍**）；9 屏字节相同（`sha 2D087C4D`）；共享块 **94 条规则**，单屏实际只用 **7–19 条**（**79%–93% 死规则**） | 生成物有唯一源（`sync-page`），私有层应只放该目录独有规则 | 基座 `env-ui.css:2` 自述「基座，勿在屏里重定义」——**12 屏全部违反了这条自述**。改一处样式要动 12 个文件 | **P3** |
| P3-4 | `environment-page` | 行内 `style` 属性 | **41 处** | 基准硬编码仅 3 处（且均为白字/阴影） | 行内 style 绕过全部变量与档位，是 P1-2 / P2-2 的直接成因 | **P3** |

---

## 4. 每个问题涉及的具体页面与组件

> 每个条目的 `file:line` + 选择器 + 属性 + 实测值已落在 §3 的「当前样式」「差异」两列；原始四元组在 `.tmp/ui-audit/findings-*.md`。
> 本节给**按目录的落点分布**，用于派活与工作量估算。

| 目录 | 屏数 | 命中条目 | 条数 | 重灾区 |
|---|---|---|---|---|
| `home-page` | 7 | P1-1、P1-10、P1-11、P1-12、P1-13、P3-1、P3-2 | 7 | 弹窗（picker 单独改 max-height）、`.sy-input` 底被覆盖 |
| `library-page` | 6 | **P0-1、P0-2**、P1-1、P1-7、P1-10、P1-11、P1-12、P2-3、P3-1、P3-2 | 10 | **本目录是唯一有 P0 的私有层之外的目录**：展开箭头规则失效 + report 屏渲染 `undefined` |
| `three-pages` | 6 | P1-1、P1-4、P1-6、P1-9、P1-12、P1-15、P2-1、P2-4、P0-5、P3-1 | 10 | 圆角 16 处全 lg（未接 sm/md）、图标 5 尺寸 + 3 描边、两套骨架、`attention` 态无规则、`.tp-nav` 44px |
| `environment-page` | 12 | P0-3、**P0-4**、P1-2、P1-3、P1-5、P1-8、P1-14、P1-15、P1-16、P2-2、P3-3、P3-4 | 12 | **12 份 176 行内联 `<style>`**（2115 行）、圆角整体低一档、`--dsh-emphasis` 未定义、零定义类 |
| 四目录共通 | — | P1-15、P3-1 | 2 | 过渡几乎全缺；字号字面量 |

**按屏的完整映射**（供逐屏修时对照）：

| 屏 | 命中 |
|---|---|
| `home` `import` `import-detail` `foreign` `schedule` | P1-1、P1-10、P1-11、P1-12、P1-13、P3-1、P3-2 |
| `export` | 同上（另含 encrypt 状态下的输入框，P1-13 直接可见） |
| `picker` | P1-1（单独改 `max-height:620`，与 home 其余 6 屏不一致） |
| `library` | P0-1（展开箭头）、P1-10、P1-11 |
| `library-restore` | **P0-2**（`undefined` ×3） |
| `library-pull` `library-delete` | P1-1、P2-3（`absolute` + 宽度 460/420） |
| `library-inspect` `library-consult` | P1-1、P1-7 |
| `activity` `about-update` `about-release-notes` | P1-1、P1-4、P1-6、P1-15 |
| `activity-cancel` | P1-1、P1-4、P1-15（取消弹窗常开，是过渡缺失最明显的一屏） |
| `history` | **P1-9、P2-1**（内联骨架 8px vs `.tp-select` 7px） |
| `about` | P1-4、P1-9（用组件骨架）、P1-15 |
| `home-recent-runs`（**审计期间新增第 7 屏**） | P1-4（第 8 处 7px 圆角，`tp-x1.css` `.hm-card-act`）、P1-12（12×12 图标 + `stroke-width:1.8`）、P1-15（hover 无过渡）。说明条 `.tp-frag-note` 自述「不是产品 UI」→ 虚线边框判**有意**，不计入 |
| `env-rollback-preview` | **P0-3**（`.p-table`/`.p-num`/`.p-fix` 零定义）、P3-3（177 行内联） |
| `env-rollback` | P0-3 关联（`.ev-num` 13 处，唯一用上基座变量的屏）、P0-4 |
| `env-profiles` `env-space` `env-health` `env-health-attention` `env-cleanup` | P0-4（开关）、P1-5、P1-8、P1-14、P3-3 |
| `env-incident-drawer` | **P1-2**（抽屉 180px 左置）、P0-3 |
| `env-profile-drawer` | P1-3、P3-3 |
| `env-repair` `env-repair-layout` `env-repair-sessions` | **P2-2**（`.p-cols` 300 vs 330）、P3-3（177 行） |

---

## 5. 当前样式 vs 基准样式的差异

> 差异一律以 §2 的基准取值（含 `file:line`）为对照面。本节按**十条检查维度**横向汇总，回答「哪个维度最破」。

| 维度 | 命中条目 | 结论 |
|---|---|---|
| **颜色** | P0-4、P1-16 | 只有 2 条，但含 1 条 P0。真正的问题不是色值漂移，而是**取色机制**：`--dsh-emphasis` 未定义导致开关变绿、`color-mix` 88 处替代具名 soft token。home 0 处硬编码色、library 仅 1 处（`library-ui.css:187` `rgba(255,255,255,.5)`）——**颜色是全项目控制得最好的维度** |
| **字体** | P1-6、P1-7、P1-8、P3-1 | 4 条，全 P1/P3。四目录合计 128 处 `font-size:` 显式声明（56+33+38+1）；档位从基准 7 档散到 **10 档**（新增 13.5 / 14.5 / 20）。**最破的维度之一** |
| **间距** | P2-2 | 1 条。整体贴合基准（`gap:12` 骨架、`10 16` 列表项、`0 24 24` 槽位都能对上），仅 `.p-cols` 一处基座与行内两值。**最稳的维度** |
| **组件样式** | P0-1、P0-2、P0-3、P1-3、P1-10、P1-11、P1-13 | 7 条，含 3 条 P0。集中在「组件被私有层改写」：`.sy-input` 底色、开关尺寸、状态徽标第三套、派发机制两套 |
| **圆角边框** | P1-4、P1-5、P1-14、P2-1 | 4 条。**最破的维度**：tp 10 种取值、env 三档统一低一档、63 处 0.5px 线。基准只有 3 档 token + 5 处受控字面量 |
| **布局** | P1-1、P2-3、P3-3、P3-4 | 4 条。弹窗定位/宽度四套；env 内联 style 与行内属性让布局**不可能统一改** |
| **交互状态** | P0-1、P1-15 | 2 条，含 1 条 P0。`transition` 实测 0/2/0/1（基准 6 类元素）；`.lb-chev` 状态规则直接失效 |
| **图标** | P1-12 | 1 条。基准两档（16 / 14）＋描边 1.6，实做**四档**（多 12px）且 `tp-x1.css` 出现 `stroke-width:1.8`。四目录其余图标未偏离 1.6 |
| **弹窗抽屉** | P1-1、P1-2、P2-3 | 3 条。四目录共 **5 套**弹窗/抽屉参数（home / picker / library-520 / library-460-420 / tp / env 各一版） |
| **滚动条细节** | 0 条计入 | 外观定制**零差异**：全项目 `::-webkit-scrollbar` / `scrollbar-width` / `scrollbar-color` **0 处**，四目录与基准一致。**但有一条我最初写错、实测推翻的事实**：`environment-page` 12 屏各有 1 处 `scrollbar-gutter: stable`（同一规则，如 `env-profiles.html:156` 的 `.p-ledger-fill > .p-points`），基准与其余 3 目录为 0 处。它不是外观定制，是**有意的滚动防抖**（无滚动条时预留槽位，避免内容宽度跳动）→ 判为有意的功能性差异，**不计入不一致**（§6 排除项 4）。代价：容器右侧在无滚动条时永久留一条空白 |

---

## 6. 严重程度

> 定级是**四级 P0–P3**，不是原稿的高/中/低三档。加 P0 的理由：原三档全在描述「视觉一致性」，但 431 条事实里有 **4 条不是风格问题，是样式根本没生效**（选择器被解析坏、token 未定义、类零定义、字面 `undefined` 上屏）。混进「高」会被当成「换个值就行」处理，而它们改法完全不同。

| 级 | 判据 | 条数 |
|---|---|---|
| **P0** | 声明**不生效**或有渲染错误：选择器解析坏 / 变量未定义 / 类零定义 / 字面 `undefined` 上屏 | **4** |
| **P1** | 同一组件跨屏或跨目录给出不同取值，用户**并排可见**（尺寸、圆角、字号、过渡、派生色、弹窗参数） | **16** |
| **P2** | 同一屏内部自相矛盾，或与基准差 1 档 | **3** |
| **P3** | 值相同或近似，仅写法不统一（字面量、重复复制、内联 style）—— Token 化债务 | **4** |

**判定中排除、不计入不一致的四类**：

1. `check_design` 移动端口径（字号 <12px、点击区 <44×44）→ §9-④ 已裁定，按 `DESIGN.md`。
2. 有意的功能性差异 → `library-page/README.md:50-51` 自述「弹窗内边距比基准宽」为有意设计，未计入。
3. 设计台的生成式复用（5 份共享层副本）→ 不是重复债务，见 §8.1。
4. `environment-page` 12 屏各 1 处 `scrollbar-gutter: stable` → 有意的滚动防抖（基准 0 处），**不改变滚动条外观**，见 §5 滚动条维度。

---

## 7. 建议采用的统一样式及修改方向

> 只给方向（对齐到哪个 Token / 哪个 `file:line` 的取值），**不含排版实现**，且不得压缩页面原有信息层级。顺序按「收益/成本比」排，前 4 条是 P0。

| # | 条目 | 方向 | 对齐目标 |
|---|---|---|---|
| 1 | P0-1 | `library-ui.css:70` 拆回独立 3 行，删掉 3 个字面 `\n` | 与该文件其余规则同形（一条规则一行） |
| 2 | P0-4 | 给 `--dsh-emphasis` 定义，或把 12 处 `var(--dsh-emphasis)` 换成 `--dsh-accent` | `dsh-shell.css:53`：light `#4176e6` / dark `#7aaaff` |
| 3 | P0-3 | `.p-num` / `.p-table` / `.p-fix` 补定义，或改用基座已有的 `.ev-num` | 表格 `1px solid var(--dsh-line)`（`§3`）；数字 `tabular-nums`（`env-ui.css:179`） |
| 4 | P0-2 | `library-restore.html:194-196` 用真实统计值替换 3 处字面 `undefined`；`lb-stat-undefined` 与 `--sy-undefined` 要么定义要么删 | 「跳过/未知」语义由 `--sy-muted`（`sync-ui.css:6`）承担 |
| 5 | P1-4 / P1-5 / P1-14 / P2-1 | 圆角与线宽归位：tp 的 7px×7 提到 sm 8；env 的 4/6/8 提到 8/12/16；63 处 0.5px 线改 1px | `--dsh-radius-sm/md/lg`（`dsh-shell.css:18-20`）+ `1px solid var(--dsh-line)` |
| 6 | P1-6 / P1-7 / P1-8 / P3-1 | 字号回 7 档：`20→18`、`14.5→15`、`13.5→13 或 14`；env `base→13` / `table→12.5` | §2 七档（18/15/14/13/12.5/12/11.5） |
| 7 | P1-15 | 四目录补过渡：可交互元素统一 150ms，菜单/选项 120ms，transform 160ms | `--sy-ease` = `cubic-bezier(0.23,1,0.32,1)`（`sync-ui.css`，`§8`） |
| 8 | P1-1 / P1-2 / P2-3 | 弹窗抽屉收敛一套：`fixed` 居中、宽 520、max-h 740、radius 16、`shadow:0 24px 64px rgba(0,0,0,.28)`、遮罩 `rgba(15,17,21,.32)` + `blur(3px) saturate(.9)`、z 30/31 | `sync-ui.css:229-235` |
| 9 | P1-13 | 撤掉 `home-ui.css:184` 对 `.sy-input` 的同特异度覆盖 | `sync-ui.css:252`：底 `--dsh-bg`（审慎：这条覆盖可能是为加密态输入框特意做的，修前先确认用途） |
| 10 | P1-16 / P1-3 / P1-12 / P1-11 | 补色、开关、图标、徽标回基准件：`color-mix`→`--sy-*-soft`；开关 34×20/999/16 `#fff`；图标 16/14 两档；徽标 2 套 | `sync-ui.css:8-13` / `:247-248` / `:39` `:272` / `:71` `:290` |
| 11 | P3-3 / P3-4 | env 的 12 份 176 行内联 `<style>` 与 41 处行内属性并入 `env-ui.css`：先删 79–93% 死规则，再移活的 | 基座自述 `env-ui.css:2`「勿在屏里重定义」 |

> 第 5、6 条会**同时**消掉 6 条 P1 与 1 条 P2——它们根因相同：**变量建起来了，但刻度没接住**（`--tp-r` 纯转发后仍写字面量；`--ev-r-*` 建了但三档值都低一档）。
> 第 11 条是唯一「不改视觉只改结构」的条目，但对 `env` 后续任何样式改动的成本影响最大。

---

## 8. 重复 CSS / 重复组件 / Token 不统一

### 8.1 共享层：生成式复用，**不是**重复债务

| 事实 | 数据 |
|---|---|
| `sync-ui.css` ×5 | 20509 B（源）→ 20634 / 20638 / 20635 B（副本）；规则体字节相同，差异仅 1 行生成器头注释 |
| `dsh-shell.css` ×5 | 10690 B（源）→ 10817 / 10821 / 10818 B；同上 |
| hash 种类 | **4 种，不是 3 种**（见 §1.1）；`three-pages` 因头注释文本不同而独立 |
| 结论 | 由 `build-pages.mjs` / `build-shared.mjs` 生成，头注释自证「勿手改」。**属生成式复用，不计入重复债务** |

### 8.2 私有层：四份各造变量，层级差得远（实测）

| 目录 | 私有层 | 行数 | 自定义属性 | `transition` | `font-size:` 字面量 | 内联 `<style>` |
|---|---|---|---|---|---|---|
| `home-page` | `home-ui.css` | 344 | **0** | **0** | 56 | 0 |
| `library-page` | `library-ui.css` | 237 | **0** | 2 | 33 | **6 屏 / 38 行** |
| `three-pages` | `tp-ui.css` | **704** | 5（纯转发 `--dsh-*`，5/5 相等） | **2** | 38 | 0 |
| `environment-page` | `env-ui.css` | 547 | 10（`--ev-*`；4 个零差异、3 个圆角低一档） | **1** | 1 | **12 屏 / 2115 行** |

> 口径：`font-size:` 显式声明计数（`font:` 简写与内联属性另计，成员口径 home 62 / library 39）。行数按字节 `0x0A`。

### 8.3 同一组件多实现（三份事实表合计约 **17 组**）

| 组件 | 实现数 | 落点 |
|---|---|---|
| 弹窗 | **5** | home 继承 / `picker` / library-520 / library-460-420 / tp |
| 抽屉 | 2 | `.p-drawerwrap` 340 右置 / `env-incident-drawer:253` 180 左置 |
| 骨架 | 2 | `history.html:175-180` 内联 / `about.html:77-80` 组件 |
| 状态派发 | 2 | home `[data-state]` ×30 / library 6 份页内 `<style>` |
| 状态徽标 | 3 | `.sy-tag` / `.sy-pd-badge` / 私有第三套 |
| 开关 | 2 | 基准 34×20 / env 28×16 |
| tint 机制 | 2 | `--sy-*-soft` / `color-mix` ×88 |
| 圆角刻度 | 2 套体系 | token 三档 / 字面量 10 种（tp）+ 整体低一档（env） |
| 其余（env 内部） | 10 组 | `X1–X10`，见 `findings-environment.md` §5 |

### 8.4 Token 不统一（含**跨层断层**）

| 现象 | 数据 |
|---|---|
| Mockup 层 token 族 | `--sy-*` / `--dsh-*` / `--tp-*` / `--ev-*` |
| 实现层 token 族 | `--cm-*` / `--dsw-*`（`src/client/config-manager.module.css` + `DESIGN.md`） |
| 两层桥接 | **不存在**。按 §9-⑧ 口径，报告给三列映射（Mockup 值 → 基准 token → 实现层 token），不做实现层比对 |
| 未定义变量 | `--dsh-emphasis`（**12 引用 / 0 定义**）、`--sy-undefined`（1 引用 / 0 定义） |
| 零定义类 | `.p-num`(10) / `.p-table`(1) / `.p-fix`(1) / `.lb-stat-undefined`(1) |
| 定义未用 | `.ev-num`（`env-ui.css:179`：仅 `env-rollback.html` 用 13 次，其余 11 屏零引用）、`.lb-b-on`（0 处使用） |

---

## 9. 无法确认或需人工决策的问题

### ① 控件高度：`DESIGN.md` 三档 vs 实测 7 值 —— 归属已查清，**判定需设计规范侧做**

**规范侧（`DESIGN.md`）原文**

- `DESIGN.md:211-212`：「控件高度（**3 档** `--cm-h-sm/md/lg` = 24 / 28 / 32）：按钮 28px（sm 24）、输入/选择 28px、表格行 ~32px、活动行 28px、顶部页签条 32px（条内页签 24px）、状态条 32px、状态栏 28px、**图标按钮 26px**。」
  → **同一句里 26px 已破三档**。
- `DESIGN.md:310`：「IconButton | 原生关闭钮 = **28×28** / `radius-sm` …」
  → 与 `:212` 的 26px **互相冲突**（同一份文档两处给同一组件两个值）。
- `DESIGN.md:214-215`：活动列表行「从 32px 提到 **40px**」、数据表行「从 32px 提到 **44px**」。
- `DESIGN.md:1474`：设置弹窗「页签条 **44** 高（padding 4 + 项高 **34**）、项 13px」「段内每行高 **34**」。
- `DESIGN.md:1477`：产物库快照弹窗「组头 **30px** 铺顶边、行 **30px** 表行」。

**实现侧（`src/client/config-manager.module.css`，8683 行）实测**

| 值 | 出现 | 位置 |
|---|---|---|
| 20px ×4 | 图标/角标位 | `.artifactExpand:1125` `.skeletonRowIcon:1844` `.skeletonRowAction:1861` `.copyBtn:3360` |
| 24px ×4 | 导航/筛选/页签 sm 档 | `.navMore:229` `.dangerButton[data-size='sm']:720` `.libraryFilter:982` `.modeTab:2346` |
| 26px ×3 | 骨架按钮/维度行 | `.historySkeletonButton:5759` `.rollbackSkeletonButton:7125` `.consultDimensionRow:8006`(min) |
| 28px ×13 | 主力档 | `.iconBtn:318` `.input:728` `.selectTrigger:789` 等 |
| 30px ×7 | 排序/骨架/表行/组头 | `.librarySort:959` `.skeletonRow:1758` `.cellMain:2245`(min) `.restorePlanRowStatic:5220`(min) `.restorePlanGroupHead:5292` `.rollbackSkeletonPoint:7138` `.marketView .modeTabs:7709` |
| 32px ×2 | 状态条/表格行 | `.statStrip:3220`(min) + 表格行 |
| 34px ×3 | 列表头/设置页签/设置行 | `.marketMyListHead:7911` `.settingsTabOn:8289` `.settingsRow:8343`(min) |

**归属判定（只陈述，不裁决）**

1. **不是「实现超纲」**：26/30/34/40/44 **每个值都能在 `DESIGN.md` 正文找到出处**（`:212` / `:1477` / `:1474` / `:214` / `:215`）。
2. **是「文档表述问题」**：`DESIGN.md:211` 把「token scale 三档」与「各控件布局高度」写在同一句，`26px` 自带反例；`:212` 与 `:310` 对 IconButton 给出 26 / 28 两个冲突值。
3. **实现侧真问题 1 处**：`.libraryFilter:982` = 24px 与 `.librarySort:959` = 30px **同排混高**，违反 `DESIGN.md` anti-pattern 21「同一排控件混高（如 28px 输入框配 24px 按钮）」。
4. **Mockup 侧**：7 值（20/24/26/28/30/32/34）与实现层同构 —— Mockup 抄的是实现层，不是 `DESIGN.md` 的三档表述。

**需决策**：三档是否应扩为「控件档（24/28/32）」+「布局档（20/26/30/34/40/44）」两套表达，以及 IconButton 取 26 还是 28。**本节不自行裁决。**

### ② 伪类状态无设计意图证据

`hover` / `focus` / `disabled` 在 CSS 有定义（`sync-ui.css:47` `:86` `:121` `:141` 等），但 Mockup 无状态切换标记。无法区分「有意不写状态」与「漏做」。→ 记实现事实，设计意图待确认。

### ③ 深色主题：**机制已完整，实测通过**（2026-12-08 实测定案，原判已推翻）

**机制**：`<html data-theme="dark">`（`dsh-shell.css:3` 注释明写）。`dsh-shell.css:24` 覆盖 12 个 `--dsh-*`、`sync-ui.css:17` 覆盖 10 个 `--sy-*`。

**原判「`home-ui.css` / `library-ui.css` 零自定义属性 ⇒ 深色下行为未定义」是过度担心**：

- 精确扫描（只匹配颜色属性后的字面量，排除 `white-space: nowrap` 里的 `white`）：home **0 处**、library **1 处**、tp 与 env 的字面量**全部落在基准容许的例外内**（危险按钮白字、遮罩、阴影、开关 `#fff` 圆点——`baseline §1.2` 已列为例外）。
- 零自定义属性 ≠ 未定义，而是**完全依赖 `--sy-*` / `--dsh-*`**；这两个变量族在深色下都有覆盖 → 私有层自动跟随。
- 唯一破口 `library-ui.css:189` 的 `rgba(255,255,255,.5)`（浅色专用提亮，`--dsh-bg` 换成深色后会在深底上过亮）已改为 `color-mix(in srgb, var(--dsh-bg) 50%, transparent)`——一处表达式同时适配两主题。

**实测证据**：造一份 `<html data-theme="dark">` 的副本跑 `check_design`，library 的 6 个状态（default / filtered / nomatch / empty / loading / sourcefail）**0 问题**。

**同时发现一个工具口径冲突**（**不计入不一致**，与 §9-④ 的移动端口径同类）：`check_design` 的 `dark: true` 模式**不写 `data-theme` 属性**，于是 `--sy-*` 仍是浅色值（实测 `#5B6068` 配深底 `#1F1F22` = 2.6:1），而 `--dsh-*` 因另有生效路径显示为深色——造成「一半深一半浅」的假象，同一批屏在该模式下列出 **50 条对比度告警**，换上属性后全部归零。

**结论**：深色主题无需补覆盖。后续要预览深色，请给 `<html>` 加 `data-theme="dark"` 再量，不要用 `check_design` 的 `dark` 参数。

### ④ `check_design` 口径冲突（**已裁定，不计入不一致**）

| 检查项 | `check_design` 报 | `DESIGN.md` 钉 |
|---|---|---|
| 字号 | <12px = 字太小 | meta 档 **11px** 合法 |
| 点击区 | <44×44 = 太小 | 控件 **24/28/32** 三档 |

这两类命中属**口径冲突不是缺陷**，不写进问题清单。

### ⑤ `library-page-v2` 不存在

设计工作台提示过该目录，实测不存在。记录在案，不计为缺陷。

### ⑥ 分支状态：本报告未提交

工作树有 **56 个未提交改动**（含 `src/`、`docs/`、`scripts/` 多处）。按 `AGENTS.md` §3 的 checkpoint 规则，`git add -A && git commit` 会把他人在途改动一并提交 → **跳过整树提交**，代价：本报告文件暂无 git 回滚点（新建文件，未覆盖任何既有内容）。

### ⑦ Token 映射口径（**已裁定：本轮只做 Mockup ↔ 基准，不做实现层**）

交付要求「给 Token 名（`--cm-*` / `--dsw-*`）」，但 Mockup 层实际只有 `--sy-*` / `--dsh-*` / `--tp-*` / `--ev-*`。

**裁定**：本轮对齐目标是**基准 token**（`--sy-*` / `--dsh-*`）—— §3 全部 27 条都给了基准取值与 `file:line`。
实现层 `--cm-*` / `--dsw-*` 是 `src/client/config-manager.module.css` 的独立 token 族，**不在本轮范围**：逐条映射的前提是「规范自身无矛盾」，而 §9-① 已证明 `DESIGN.md` 对 IconButton 给出 26 / 28 两个值 —— 映射目标本身不唯一，此刻做映射会把矛盾固化进交付物。

### ⑧ 比对范围（**已裁定 2026-12-08，不再挂起**）

本轮审计是 **Mockup 之间互比**：唯一视觉基准是 `sync-page` 的 `sync-ui.css` / `dsh-shell.css`（字节唯一性证明见 §1.1）。

- `--cm-*` / `--dsw-*` **本轮不逐条映射**（理由见 §9-⑦）。
- 实现层（`src/client/config-manager.module.css`）**只在 §9-① 这类「规范自身矛盾」时作旁证**，不进入 §3 问题清单。
- 推论：Mockup 的 7 个控件高度值是**基准事实**（§2.2），不因 `DESIGN.md` 写「三档」而自动成为缺陷；它是 §9-① 的证据输入，不是问题条目。

### ⑨ 审计期间两个目录被重新构建（**已在 §1.3 复核，不改变任何 P0 结论**）

`three-pages`（19:44:29）与 `environment-page`（19:53:59）在审计窗口内由各自的 build 脚本重跑；基准 `sync-page` 与 `home-page` / `library-page` 零变动。四条 P0 与关键 P1 的行号在合并时点逐条复核，**全部仍成立**。细节与复核表见 §1.3。

**建议**：后续再对这两个目录跑审计前，先冻结 build 脚本，否则行号会随构建漂移（本次 `three-pages` 四屏 html 已各 +1 行）。

### ⑩ `home-recent-runs.html` 的归属需明确

它是「首页 › 最近活动 **局部稿（X1）**」，物理位置在 `three-pages/`，语义归属是 `home-page`（`three-pages/README.md` 自述「整页首页仍属 `../home-page/`」）。

**影响**：`three-pages` 的「7 屏」里有 1 屏不是三页之一；它引了 **5 份 CSS**（`dsh-shell` / `sync-ui` / `tp-ui` / `home-ui` / `tp-x1`），是三页目录里唯一跨空间复用 `home-ui.css` 的屏。

**本轮处理**：已补审，结论并入 P1-4 / P1-12 / P1-15。
**待明确**：它算「三页」的第 7 屏，还是「首页」的第 8 屏？这决定后续「三页交叉一致性」核对待办清单要不要把它算进去。
