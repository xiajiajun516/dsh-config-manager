# 任务分解（2026-12-09 00:30 按实际进度重排）

> 本文件在 2026-12-08 22:23 版基础上重写：**已完成的不再列 pending，已做的标注产出与 commit**。
> 作用域是**写权限**，越界即停。证据列填可复核的东西（命令 + 退出码 / 文件路径 + 行数 / 截图）。
>
> 图例：✅ 已完成（附产出与 commit）｜🟡 部分完成（说明剩什么）｜⬜ 未开始

---

## 进度总览（六个成员的实际产出）

| 成员 | 产出文档 | 已落地代码 |
| --- | --- | --- |
| **重构审计** | `screen-map.md` 307L + `.json`、`visual-smoke.md` 193L | 无（只读） |
| **设计系统官** | `design-system-skeleton.md` 491L、`css-budget.md` 373L、`page-shell-triage.md` 221L | `css-layout-only-guard.test.ts` 290L、删 16 孤岛类、棘轮下调 |
| **环境页重构** | `env-pilot-plan.md` 526L | Stepper 5 步、档案命令菜单、行规格 |
| **首页·导入导出·产物库** | `home-lib-plan.md` 229L | 四处接线（`ede56bb7`） |
| **同步页重构** | `sync-plan.md` 277L | 无（Phase A 只读） |
| **三页组与面板** | `three-pages-plan.md` 304L | 刚开始（`about/history` 12-09 00:09） |
| **总队长（我）** | `plan.md`、`tasks.md`、`verify.md`、`audit/baseline.mjs` | `playwright.config.ts`、131 张基准图 |

---

## ✅ 阶段 1 · 全面审计 —— 已完成

- [x] **45 屏 ↔ 真实代码映射** → `screen-map.md`（307 行）+ `screen-map.json`（机读，其余成员按它查活）。三跳法：屏文件 → 生成源确认身份 → panel/组件 → `module.css` 类。commit `b3752453`
- [x] **各页 Phase A 差异表** ×4：`env-pilot-plan.md`（12 屏：已实现 6 / 部分 6 / 缺失 0）、`home-lib-plan.md`（13 屏：已实现 10 / 部分 3 / 缺失 0 / 功能缺 1）、`sync-plan.md`（13 屏：5 已实现 / 6 部分 / 2 缺失 / 功能缺 3）、`three-pages-plan.md`（7 屏：功能缺 0）
- [x] **真机 token 链验证** → `visual-smoke.md`（58 个 `var(--dsw-*/--dsh-*)` 引用 vs 461 个原生定义做差集；双主题 31/79 个 `--cm-*` 两侧解析不同；4 条对比度实测）。commit `0fc1910b`
- [x] **`pages.md` 过期落点全表** → `screen-map.md` 附录 C（11 条行号漂移 + 1 条错弹窗）。**结论：`pages.md` 只能当「有哪些屏」的索引，不要再引用它的行号**
- [x] **Sync 2.0 端点覆盖** → `screen-map.md` 附录 D

### 修正一条我说错的话

**`sync-diff` 有后端端点。** `POST /api/dsh-config-manager/sync/v2/diff` 在 `src/routes/sync-v2.ts:495` 已实现。我 12-08 22:23 版计划里写「diff/conflict 宿主无端点、界面今天不接」是错的 —— 那是 `routes.ts` 注释的旧状态，端点后来补上了。客户端差三条端点，不是没有。

### 仍缺（并入阶段 4）

- [ ] `audit/snap-ledger.md`：219 条 snap 的逐条台账（屏 / 选择器 / 原值 / snap 到 / 方向理由） — **审计与验收**

---

## ✅ 阶段 2 · Design System —— 大部分已完成

- [x] **20 个分节锚点 + 机读判据** → `design-system-skeleton.md`（491 行）。锚点用字符串不用行号（行号会漂移导致守卫静默失效）。commit `92ff83bb`
- [x] **「页面 CSS 只准写布局」的可检出判定** → 同上 §3。**按分节边界锚点判定，不用选择器前缀**（前缀法不可行，理由见 §3.2）
- [x] **`module.css` 登记进棘轮** → `tests/file-size-ratchet.test.ts:40` = **9124**，只许降。commit `f2e9ace3`
- [x] **删 16 个孤岛类** 9231 → 9124，棘轮同轮下调。commit `f2e9ace3`
- [x] **CSS 预算实测** → `css-budget.md`（373 行）：安全可回收 213 行 / Mockup 5 空间私有层 2508 行 / 重写富余 +403 行 / 叠加缺口 2295 行。**判定：够重写一轮，不够两轮并行 —— 风险是并行节奏不是上限**。commit `e7f12266`
- [x] **PAGE_SHELL 60 类逐类归组** → `page-shell-triage.md`（221 行）：A27 / B12 / C17 / D4 四组，起步违规 17 条。commit `c4586f8b`
- [x] **`css-layout-only-guard.test.ts` 已建** 290 行（A 组 27 类零违规，C17 + D4 记基线）。commit `9b3063a9`
- [x] **原语 16 个已就位**（`common/ui.tsx`）：`Badge` `Banner` `Button` `Card` `Checkbox` `Chip` `Empty` `Field` `FoldToggle` `IconButton` `SectionTitle` `Segmented` `Spinner` `StatusDot` `Stepper` `Switch` —— 我原计划里「需新增 Switch/Checkbox/Segmented/Empty/Badge/Banner/StatusDot」**全部已完成**

### ✅ 仍缺（DS 收尾）

- [x] `DESIGN.md` 补**图标尺寸档** → 4 档 **12 / 13 / 14 / 16**（13 与 14 是两个对齐目标：12.5 正文 / 14 行高，不是两套层级）。commit `85b3e2fc`
- [x] `DESIGN.md` 补**组件名册** → 16 原语 + 7 layout + 5 原子，四列（名称/用途/props/详述）。commit `85b3e2fc`
- [x] `DESIGN.md` 补**字重档** → 4 档 400/500/600/700，**700 仅 10 处白名单（只减不增）**，新代码一律 600。commit `85b3e2fc`
- [x] 复合层组件（`common/layout/`）**七件全交付**：`PageHeader` `Toolbar` `SectionCard` `TwoColumn` `RowList` `Drawer` `DiffView` + `index.ts` + `layout-guard.test.ts`（L-01..L-05 含反自检）。前四件零新 CSS（复用 `headRow`/`actionRow`/`card`/`sectionTitle`），Drawer 是 `Modal` 的 `placement='drawer'` 薄壳。commit `85b3e2fc`
- [ ] 剩余原子：`Tooltip` `Table` `StatTile` `KeyValueList` `SearchInput` —— **先查复用**（`.dataTable` / `.factGrid` / `.statSeg`），能复用就不加行 — **设计系统官**
- [ ] 接三页组的需求单 4 条（见下「样式需求单」） — **设计系统官**
- [ ] `page-shell-triage.md` §5.1 的 `.metaText` 4 条（**未建，等视觉裁决**） — **设计系统官 + 总队长**

### ⚠ CSS 预算只剩 9 行

`85b3e2fc` 清 16 个死类（`.merge*` 12 + `.settingsTab*` 3 + `.mergeScroll` 1）腾出预算，**9115 / 上限 9124**。

**任何新增 CSS 类之前先算账**：要么复用现有类，要么同轮再删等量死类。`check:css` 的孤儿数必须保持 0。

### 样式需求单（三页组 → 设计系统官，值取自 `.tmp/design/three-pages/tp-ui.css`）

| # | 目标 | 要什么 | 为什么现有 token 不够 |
| --- | --- | --- | --- |
| 1 | `activity` 屏 `.runsSummary` | 横排 `gap:14px`、12px/muted、圆点 `5×5/50%/flex:none`、数字 `500/--cm-fg`，warn 项圆点与数字取 `--cm-warn` | 现汇总行是「标题 + `Badge`」，徽章自带边框底色；稿里是「圆点 + 文字 + 数字」三项，用 Badge 装多两圈框 |
| 2 | 新增 `.runsLogLine[data-k]` | `cmd`→`--cm-fg`、`ok`→`--cm-ok`、`warn`→`--cm-warn`、`err`→`--cm-danger`；块体 `400 12px/1.65 var(--dsh-font-code)`、`max-height:152px` 内滚 | `.runsLogLine` 只有一种颜色；级别是**属性**不是类，只写 4 条 `[data-k]` 规则即可，JSX 已就位 |
| 3 | `.runsProgressStatus` | 补 `[data-status="failed"]` 用 `--cm-danger` | 现役属性叫 `data-status`（稿用 `data-st`），**别改名**，改名要同步 K-05 守卫 |
| 4 | 每分区进度样式 | **暂不写** | 见下「数据缺口」 |

---

## 阶段 3 · 逐页重构

### ✅ 3.1 环境页（试点）12 屏 —— Phase A + B 已做

- [x] 12 屏归位 + 内联样式分诊 + 字号 snap 表 → `env-pilot-plan.md` §1–§4。commit `9444459f`
- [x] 锚点归属实测（91 条散 8 节 / **env 没有页面级布局节**）+ Phase B 第 1 轮 → §8–§9。commit `d28d585a`
- [x] 档案行按设计规格（10px 14px）+ 空态状态带 + 删双计行距 → `0c577fb8`
- [x] 事故处置接 5 步 Stepper（纯函数模型 + 8 条测试）→ `8a58e4fb`
- [x] 档案行动作收进命令菜单（`MoreMenu mode=command`）→ `ad4542da`
- [x] 三处接线结果 + 未接项（复制目录）→ `1be36838`
- [x] 已知偏差 1 条（经裁决保留不改）→ `env-pilot-plan.md` §11

### ✅ 3.2 首页 · 导入导出 · 产物库 13 屏 —— Phase A + B 已做

- [x] 13 屏差异表（已实现 10 / 部分 3 / 缺失 0 / 功能缺 1）→ `home-lib-plan.md`。commit `ff89edc0`
- [x] Phase B 四处接线（分析页条目数/体积、选择器命中计数、拉取失败边界声明）+ F-1 结清（功能缺 1 → 0）→ `ede56bb7` / `0151f7e7`

### 🟡 3.3 同步页 13 屏 —— Phase A 完成，**Phase B 未开工**

- [x] 13 屏差异表（5 已实现 / 6 部分 / 2 缺失 / 功能缺 3）→ `sync-plan.md`。commit `6af72fbf`
- [ ] **Phase B 全量**（`sync/**` 69 文件 14015 行，工作量最大） — **同步页重构**
- [ ] 功能缺 3 条中的 F-1：插件数据目录级勾选（Mockup 要「逐插件列目录 + 体积 + 勾选」） — **同步页重构**
- [ ] `sync-diff` / `sync-conflict`：**端点已存在**，按真实端点接线，不做「暂无数据源」 — **同步页重构**

### 🟡 3.4 三页组 7 屏 —— Phase A 完成，RunsCenter 已做，**7 屏待动（layout 已就绪）**

- [x] 7 屏差异表（功能缺 0 / 待裁 1 / 命名已裁未落 7 个字典键）→ `three-pages-plan.md`。commit `3537019a`
- [x] `DESIGN.md` 两段偏差结论（**该改写不该整段删**） → §6
- [x] 样式归属实测：本组 105 个类，**81 个不受任何守卫约束** → §10
- [x] **`RunsCenter` 接线与结构**：日志行 `data-k` 级别（六种行首符号，认不出归 `note`）、保留期从 `title` 悬停改常驻、空态按稿补「主句 + 保留期 + 迁移历史」。commit `c2bba184`
- [x] **chat 正文委托守卫**：6 条守卫钉死「正文必须 `renderFactorySlot`、自绘只能当 fallback」，含变异测试（临时加自绘 → C-04 报红 → 还原）。commit `c2bba184`
- [ ] **7 屏视觉改造**（`about` / `history` / `activity` 三组）—— **layout 七件已交付，可以开工** — **三页组与面板**
- [ ] 7 个字典键落地（已裁未落） — **三页组与面板**

### 🟡 3.5 面板收尾

- [x] **`market/` 接线审计**：`MarketPanel.tsx` 真调 `api.status():264` / `refresh():310` / `browse():311,327`，四态原语齐，错误走 `toast.error(redact(...))`，**全目录 0 空壳 onClick、0 TODO**。剩下的全是视觉 — **三页组与面板**
- [x] **`chat/` 硬规则满足**：正文委托 + `{ fallback: ownContent }`，6 条守卫锁死 — **三页组与面板**
- [ ] `market/**` 视觉（**只有 Stitch 稿** `.stitch-refactor/out/`，设计台无对应屏，视觉依据与其余五空间不同档） — **三页组与面板**
- [ ] `chat/**` 视觉（`rollback-entry` 形态对齐） — **三页组与面板**
- [ ] `recovery/**` 剩余面板（除 `RollbackCard` 已随环境页） — **环境页重构**

### 数据缺口（已裁定：不做）

Mockup 的「设置 3/3 · 插件清单 1/1 · 提示词 2/4 · 技能 0/1」= **每分区完成数**。
`RunState` 只有 `section`（当前分区）+ `item/itemTotal`（当前计划项）+ `log: string[]`，**没有 per-section 计数**。

两条路：**(a)** core 在 `onItem` 累加 per-adapter 计数（改 `RunState` ⇒ 动 `/progress` JSON 契约，要兼容声明）；**(b)** 保持单条进度条，记进差异表当「不做」。

**裁定：走 (b)。** 理由：这块是装饰性信息，不改变用户决策；改 `RunState` 要动对外 JSON 契约，成本远超收益。已记入 `three-pages-plan.md` 差异表。

---

## 阶段 4 · 全面测试

- [x] **Playwright 装上 + 配置统一** → `@playwright/test` 1.65.2 / Chromium v1255，`playwright.config.ts`（视口 1280×800、`maxDiffPixelRatio 0.03`、尺寸唯一来源 `audit/shot-spec.mjs`）。commit `f515d771` / `197a1b37`
- [x] **Mockup 基准图集** → 45 屏 / 131 张 / 610×688 / 4.12 MB / 0 空屏，`audit/capture-baseline.mjs` 可重建，`manifest.json` 进 git
- [ ] **R1 严重缺陷修复**：浅色 Stepper 已完成点「✓」对比度 **1.99:1**（门槛 4.5），影响所有用 `Stepper` 的地方 — **设计系统官**（`visual-smoke.md` §5 R1）
- [ ] 视觉一致性：45 屏 131 状态逐屏对照基准图，差异 < 3% — **审计与验收**
- [ ] 交互 / API 集成 / 持久化 / 边界 四面 — **审计与验收**
- [ ] 守卫全绿：`typecheck` `arch:check` `check:all` + 4 条 css 守卫 + i18n + 棘轮 — **审计与验收**
- [ ] 最终报告（任务书 §九 十项） — **总队长**

---

## 依赖顺序（剩下的活按这个排）

```text
① DESIGN.md 三节补齐（图标尺寸档 / 组件名册 / 字重确认）
      ↓  守卫要求文档先行
② common/layout/ 七个复合组件 + 5 个剩余原子
      ↓  所有页面 Phase B 依赖
③ 并行三条线（互不碰同一文件）：
     同步页 Phase B（sync/**）        ← 最大，14015 行
     三页组 Phase B（about/history/**）
     market + chat + recovery 面板
      ↓
④ snap 台账随 Phase B 逐页记（219 条，不是一次性做完）
      ↓
⑤ 阶段 4 五面验证 + R1 修复（R1 可随时插入，独立）
```

**并行约束**：`config-manager.module.css` 单写者（设计系统官）。三条线的样式需求都提给他，不自己动 CSS —— 这是 9124 行单文件 + 1199 类的物理约束。

---

## 双写禁令（写进每个 brief）

任何成员不得改：`ConfigManagerSection.tsx` / `api.ts` / `run-store.ts` / `locales/**` / `css-*.test.ts` / `tests/file-size-ratchet.test.ts`。
需要改 → 提给对应 owner。

**视觉用例必须 `.spec.ts`**，不能用 `.test.ts` —— `npm test` 的 `node --test "tests/**/*.test.ts"` 会把它抓去用错 runner。已确认 `tests/visual/` 当前无 `.test.ts`。
