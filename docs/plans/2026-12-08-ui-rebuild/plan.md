# UI 重构 · Design System · 真实接线（总计划）

> 依据：任务书 `Pasted text (4484 characters).txt`（357 行，四阶段 + 四类验收）
> 视觉依据：`.tmp/design/` 五空间 **45 屏**（sync 13 / home 7 / library 6 / three-pages 7 / environment 12）
> 判定：**LARGE FEATURE**（跨 4 页 + 45 屏 + 全量 DS + 5 条守卫），按任务书 §七 四阶段推进

---

## 1 核心决策：私有 CSS 怎么收敛

**判定：组件层装配（B 为主）+ 守卫强制；「逐页翻译」只在值对齐时用，不搬声明。**

### 1.1 为什么 A 路（逐页翻译）在这个仓库没有对象

实测（`node docs/plans/2026-12-08-ui-rebuild/audit/baseline.mjs`，去注释口径）：

| 事实 | 数值 | 含义 |
| --- | --- | --- |
| `config-manager.module.css` 行数 | **9124**（wc -l，棘轮口径） | 单文件，已分层；**随 DS 清理持续下降，以脚本实时输出为准** |
| 类选择器 | 1199 → 清理中 | 已有大量可复用类 |
| `var(--cm-*)` 引用 | **958** | token 中台已存在 |
| `--cm-*` 定义行 / 唯一名 | **95 / 92** | token 本体 |
| `var(--dsw-*)` 引用 | **453** | 原生层已在位 |
| 硬编码色值（去注释） | **0** | 颜色 100% 收敛 |
| 硬编码色值（含注释） | 14 | 全是注释里的反例说明 |

**口径备忘**（三个数容易被混用）：958 = `var(--cm-*)` **消费点**；1089 = `--cm-*` **全部出现**（958 引用 + 95 定义 + 36 其他）；1095 落在「全部出现」这层，与 1089 的 6 处差来自正则边界。三处都不含 TSX —— `src/client/**/*.tsx` 里 `var(--cm-` 与 `var(--dsw-` 均为 **0**。

**不要用 PowerShell 统计这个文件**：`Get-Content -Raw` 在 PS 5.1 默认编码下给出错数（同一文件读出 8684 / 7561 / 9239 三个行数，hex 5 vs 14）。一律用 `baseline.mjs`。

**行数已漂移过两轮**（记录，避免有人拿旧数派活）：`9239`（分节重排前）→ `92ff83bb` 分节重排 **9231** → `f2e9ace3` 删 16 个孤岛类 **9124**。棘轮上限同步下调，始终跟当前实测值。

结论：**token 层不需要从 Mockup 新建**。Mockup 的五套私有 CSS 里也没有 token 定义，只有布局与局部装饰——圆角已大量写成 `var(--dsh-radius-*)` / `var(--ev-r-*)`，说明 Mockup 自己是「半个 token 化」的。

「A 逐页把私有 CSS 翻译成 `--cm-*`」= 把 2454 行声明手抄进一个文件，然后每页再删一遍。做的是搬运，不是收敛。

### 1.2 真实形状：搬意图，不搬声明

| Mockup 里有什么 | 真实项目要什么 | 动作 |
| --- | --- | --- |
| `sy-*` / `hm-*` / `lb-*` / `tp-*` / `ev-*` 类名 | 一组语义化共享类 | **丢弃**，改由组件 props 决定 |
| 区域划分、信息层级、密度 | 组件树 + 布局 class | **搬**（这是设计意图） |
| 状态集合（空/错/加载/危险） | 组件 state props | **搬** |
| 具体 px / 色值 | `--cm-*` token | **对齐到档位**（见 §5） |

### 1.3 module.css 内部分层（单文件，注释分节）

```text
§0 body       tokens（已有 958 处引用，不动）
§1 原子       单元素：按钮 / 输入 / badge / 分隔线 / 图标位
§2 复合       多元素组合：卡片 / 行 / 工具条 / 空态 / 表格
§3 布局       页面骨架：grid / flex / gap / 顺序
§4 页面残留   每页剩余样式，只准布局属性 + 登记例外
```

**页面层（§3 / §4）只准写布局**：`display` `flex*` `grid*` `gap` `order` `align-*` `justify-*` `width/min/max-width` `min-height` `overflow*` `position/inset` `columns`。
颜色、字号、字重、控件尺寸、圆角、阴影、边框**一律禁止**——因为那等于绕过 §1/§2 重新发明一套。

### 1.4 把这条变成守卫（不是约定）

新增 `src/client/css-layout-layer-guard.test.ts`，与现有三条守卫同构（源级正则 + **豁免表 max 只减不增** + 反自检）：

- `layer-01`：§3/§4 段落内任何类规则，属性不在布局白名单 → 报错
- `layer-02`：豁免表每条仍命中；数量增长即红；清干净必须删条目
- `layer-03`：反自检——注入 `color: red` 到布局段落必须被抓到

**分批启用**（否则 1199 个历史类当天全红）：白名单初始登记全部既有页面前缀类，重构完一页就把该页类名从白名单删除。终态白名单清零。与 `file-size-ratchet` 的 DEMOTED 表同一思路。

### 1.5 顺带补一条体量保护（**已完成**）

`config-manager.module.css` 原先**不在** `file-size-ratchet` 的 `CEILINGS` 里——9239 行、1199 个类、293 669 字节的文件当时没有任何体量约束。

**2026-12-08 已落地**（`f2e9ace3`）：`tests/file-size-ratchet.test.ts:40` 登记 `'src/client/config-manager.module.css': 9124`，随 DS 清理同步下调。`node --test tests/file-size-ratchet.test.ts` → 3 pass。

后续规矩不变：**只许降**。DS 每删一批类就同轮下调上限，不要等攒起来。

---

## 2 Design System 的形状

### 2.1 tokens：10 类，8 类已完备

| 类 | 现状 | 缺口动作 |
| --- | --- | --- |
| 颜色 | `--cm-accent/ok/info/warn/error` + 结构色 | 无 |
| 字体 | 系统栈 | 无 |
| 字号/字重 | 4 档（11/12/13/16） | **补字重档**（现在 500/600 散写） |
| 间距 | 9 档（2/4/6/8/10/12/14/16/24） | 无 |
| 圆角 | 5 档 + 0/50% | 无 |
| 边框 | 0.5px 控件 / 1px 卡片 | 无 |
| 阴影 | 2 档（elevation） | 无 |
| 图标 | `lucide-react` 单一来源 | **补尺寸档**（现在 `size={12\|14\|16}` 散在 TSX） |
| 动效 | 3 档（120/180/300ms）+ 2 曲线 | 无 |
| 层级 | 7 档 `--cm-z-*` | 无 |

**新档位先改 `DESIGN.md` 再用**（`css-scale-guard` 判据）。补的两类（字重、图标尺寸）必须先落文档。

### 2.2 组件：三层，先合并再新建

**第一优先是「合并重复」，不是「新建」**（任务书 §4.4：同类组件只留一套）：

- Badge 家族（`DESIGN.md` 记过 5 份实现）→ 收敛为 1 套 + variant props
- Banner / 提示条（`ErrorBanner` + `.banner` + Mockup 的 `*-banners` 屏）→ 1 套 + tone props
- StatusDot / 状态点（散在 SyncPanel / EnvironmentPanel）→ 1 套

新增（Mockup 有、真实无，按出现频次排序）：`Switch` `Checkbox` `Radio` `SegmentedControl` `Table`（含列头/密度档）`EmptyState` `Tooltip` `StatTile` `KeyValueList` `SearchInput`。

复合组件（`src/client/common/layout/`）：`PageHeader` `Toolbar` `SectionCard` `TwoColumn`（侧栏 + 正文）`RowList` `Drawer` `DiffView`。

**全部落 `src/client/common/`**，页面只 import。`common/ui.tsx` 454 行已有 Button/IconButton 等原语，能扩展就扩展，不建第二套。

### 2.3 落实位置

- 样式：只进 `config-manager.module.css`（§1–§4 分节）
- 组件：`src/client/common/**`（原语）+ `src/client/common/layout/**`（复合）
- 规范：`DESIGN.md` 新增「§X 共享组件清单」一节，作为唯一名册

---

## 3 页面重构顺序

真实装配点只有一个：`src/client/ConfigManagerSection.tsx`（679 行）= shell + 4 个 page panel + task 面板体系。45 屏全部落在这 4 个 panel 与它们的 task 面板里，**不新增路由**。

```text
阶段 2 DS 层（所有页面依赖）
   ↓
① environment（6 文件 1392 行，env-ui.css 644 行 / 12 屏最完整）
   ↓   试点：压测 DS 是否够用（表格 / 抽屉 / 状态条 / 工具栏 / 三段流程）
② home + import + export（1513 + 3880 + 601 行）
   ↓
③ library（9 文件 1672 行）
   ↓
④ about + history + activity（1768 + 873 行，均在 task 面板）
   ↓
⑤ sync（69 文件 14015 行，自身有 Sync 2.0 架构，耦合最高）
   ↓
⑥ market + chat + recovery（4528 + 5905 + 6755 行）
```

**env 先做的理由**：文件最少、Mockup 最完整、且它是唯一同时含「健康 / 修复 / 回滚」三组形态的页面——一次能压测 DS 的全部复合组件。它跑通，后面才有可复制的模板。

**sync 最后做的理由**：14015 行 + 自身 2.0 数据面。前面 DS 稳定了再动它，否则每改一次 DS 要回修 69 个文件。

---

## 4 成员与文件作用域

**数字分工（一套数字一个来源）**

| 谁算 | 算什么 | 脚本 |
| --- | --- | --- |
| `audit/baseline.mjs`（本线） | 行数（棘轮口径）/ token 消费点 / 类选择器 / **Mockup 越界值** | `node docs/plans/2026-12-08-ui-rebuild/audit/baseline.mjs` |
| `css-budget.md`（DS 线） | 规则数 / 声明数 / 分节密度 / 孤岛类 | `node .tmp/ds-budget.mjs` |

两边行数口径相同（`split('\n') - 1` + 末行修正）。2026-12-09 00:10 同时跑：**9130 / 9130，对齐**。
任一边报不同数，先查是不是读了不同时点的文件 —— 这个文件正在被 DS 官改。

**硬约束：`config-manager.module.css` 单写者制。** 9124 行单文件 + 1184 类，多人并发必冲突且无法合并。CSS 归 DS 官独占，其他成员提「样式需求单」（组件名 + 需要什么 + 用途），由 DS 官落地。

| 成员 | 独占作用域 | 只读依赖 |
| --- | --- | --- |
| **设计系统官** | `config-manager.module.css`、`common/ui.tsx`、`common/layout/**`（新建）、`common/controls/**`（新建）、`DESIGN.md`、`css-*.test.ts`（4 条） | 全部页面（读需求，不改） |
| **环境页重构** | `src/client/environment/**`、`src/client/recovery/**` | `common/**` |
| **首页·导入导出·产物库** | `src/client/home/**`、`src/client/import/**`、`src/client/export/**`、`src/client/library/**` | `common/**` |
| **同步页重构** | `src/client/sync/**` | `common/**` |
| **三页组与面板** | `src/client/about/**`、`src/client/history/**`、`src/client/market/**`、`src/client/chat/**` | `common/**` |
| **审计与验收** | `docs/plans/2026-12-08-ui-rebuild/audit/**`、新增 `tests/**` | 全部（只读） |
| **总队长（我）** | `ConfigManagerSection.tsx`、`api.ts`、`run-store*.ts`、`locales/**`、`docs/plans/**`、`src/index.ts`（极谨慎） | — |

**双写禁令**：任何成员不得改 `ConfigManagerSection.tsx` / `api.ts` / `run-store.ts` / `locales/**` / 守卫文件。需要改 → 提给对应 owner，由 owner 落。

---

## 5 Mockup 越界值 snap 口径

实测（`audit/baseline.mjs`，16 份 Mockup CSS，**按 `selector|prop|value` 规则级去重**）：**219 条**需处理。

去重前是 676 条——5 份 `sync-ui.css` 是跨空间共享副本，同一条规则会被算 5 次。去重后的数才是真实决策点。

**白名单是真 token / 真守卫的定义值，不是手抄**：字号 `--cm-fs-meta/table/base/title` = 11 / 12 / **12.5** / 13（**没有 14 及更大档**）；间距 `css-scale-guard.test.ts:29` 的 `ALLOWED_SPACING` **11 个值**（0 / 1 + 九档 2/4/6/8/10/12/14/16/24，早先按 9 档算把 1px 误判成越界）；圆角 `--cm-r-1/2/3/surface/pill/chat` = 4/8/12/16/20/999。

| 级别 | 内容 | 量 | 处理 |
| --- | --- | --- | --- |
| L1 机械 snap | 间距奇数档 3/5/7/9/11/13（80）→ 最近偶数档；圆角 2/3/5/6px（30）→ 最近圆角档 | 110 | 直接改，逐条记账 |
| L2 token 替换 | 硬编码 hex 40 条 + rgb/hsl 24 条 | 64 | 全换 `--cm-*` / `color-mix` |
| L3 需判断 | 间距 18/20/28/30/32/34（20 条）、圆角 24px（1 条） | 21 | 按上下文选档，逐条记账 |
| L4 **设计层冲突** | **字号 14 / 15 / 16 / 18（23）+ 11.5（1）** | 24 | **上报，不在本轮擅定** |

### L4 是什么问题

真实产品的字号只有四档：**11 / 12 / 12.5 / 13**。`--cm-fs-title` 的值就是 **13px**，没有 16px 档，更没有 18px 档。

而 Mockup 用 14 / 15 做正文、16 / 18 做标题——**整体比真实产品大 1–5px**。这不是几处笔误，是两套字号体系的差：

- 真实产品的判据（`DESIGN.md` §5）：「564px 画布下 13px 正文已是上限，再想更紧只能在行距上做」
- Mockup 的实际取值：正文 14–15px

23 条全部 snap 到 13/12.5 会让 Mockup 视觉明显变紧；保留 14/15 就等于给全站加档（`--cm-fs-base` 的守卫注释原话是「改它 = 全站字号地震」）。

**方向建议**：按既有判据 snap 到四档（产品是对的，Mockup 是画松了），但这 23 条作为一组上报——因为它改的是视觉观感的第一眼密度，不是个别间距。

### 11.5px 已经查清：1 条，不需裁决

去重后只有 1 条：`[data-slot="main"] .sy-menu-item .sy-kbd { font-size: 11.5px }` —— 菜单项右侧快捷键标签（等宽字体）。设计者给等宽体 +0.5px 做视觉补偿。

**不是「窄容器塞不下标题」**，所以不需要改布局。直接 snap 到 **11**（kbd 是弱化信息，归 meta 档），0.5px 在等宽字体下不可辨。

**每条 snap 记入 `audit/snap-ledger.md`**，格式：`| 屏 | 选择器 | 原值 | snap 到 | 为什么这个方向 |`。

---

## 6 「真实接线」的证据口径

不允许作为证据：「点了没报错」「控制台没 error」「代码里调了 api」。

每个功能点必须给：

1. **读回来**：操作后重新 GET 同端点，比对字段真的变了（给前后值）
2. **落盘**：数据进文件/库的证据——路径 + mtime + 关键字段 diff
3. **失败路径**：断网 / 权限不足 / 超时各走一次，错误码与 `toActionableError` 文案对上
4. **状态完整**：加载 / 空 / 错 / 危险确认 四态都渲染过（截图或 DOM 断言）

功能点清单进 `audit/wiring-matrix.md`：`| 屏 | 元素 | 期望行为 | API | 证据状态 PASS/FAIL/NOT VERIFIED |`

---

## 7 风险预判

### 7.1 高成本

1. **sync（14015 行 / 13 屏）**：`routes.ts` 已注明 diff / conflict / restore / undo 四条「界面今天不接（无数据源）」。Mockup 画了完整 UI 但宿主没有端点。
2. **chat / recovery（12660 行）**：rollback-review 形态要与 Mockup 对齐，但它是写路径，验证需要真实状态。
3. **环境页的 repair / incident 抽屉**：写路径 + 依赖真实进程环境。

### 7.2 可能真的做不到（提前说清）

| 项 | 性质 | 处理 |
| --- | --- | --- |
| sync 的 diff / conflict / undo 三屏 | 宿主缺端点（非 UI 问题） | UI 如实做「暂无数据源」+ 剩余工作写「后端 3 条端点」 |
| crash / rescue 场景 | 只在特定状态可复现 | 常态下 NOT VERIFIED，写明复现条件 |
| 像素级视觉一致 | Mockup 是独立 HTML，真实页面在宿主外壳内（564px 画布 + 主题变量） | 目标降为「结构 + token + 密度一致」，不给像素 diff 承诺 |

### 7.3 守卫风险

- `css-layout-layer-guard` 上线当天必须白名单全历史类，否则全红
- 补字重 / 图标尺寸 token **必须先改 `DESIGN.md`**，否则 `css-scale-guard` 红
- module.css 进 CEILINGS 后，DS 官每次加规则都要先算行数预算

---

## 8 回滚

- 每阶段开工前：`node "$env:USERPROFILE\.dsh\scripts\git-checkpoint.mjs" snapshot "<阶段>"`
- 每页一个 commit，短 sha 进阶段报告；`git add` 只加自己作用域路径
- 单页回滚：`git revert <sha>`
- 整阶段回退：`node git-checkpoint.mjs restore <ref> --apply`
- 绝不 push

---

## 9 四阶段切法（任务书 §七）

| 阶段 | 产出 | 出口判据 |
| --- | --- | --- |
| **1 全面审计** | `audit/screen-file-map.md`（45 屏 ↔ 真实组件）、`audit/component-inventory.md`、`audit/wiring-matrix.md`、`audit/gap-report.md` | 45 屏每屏都有归属文件；重复组件与缺功能清单成形 |
| **2 Design System** | `DESIGN.md` 补 3 类缺口、§1–§4 分节落定、组件名册、4 条守卫绿、白名单登记完毕 | `npm run typecheck` + 4 条 css 守卫 + `file-size-ratchet` 全绿 |
| **3 逐页重构** | 6 组页面按 §3 顺序落地，每页 = 视觉 + 接线 + 保留旧功能 | 每页三段报告（Changed / Validation / PASS·FAIL·NOT VERIFIED） |
| **4 全面测试** | 视觉一致性 / 交互 / API 集成 / 持久化 / 边界 / 回归 | 任务书 §八 四类验收逐条判定 |
