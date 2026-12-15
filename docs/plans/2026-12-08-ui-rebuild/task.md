# 任务分解（2026-12-09 00:30 按实际进度重排）

> 本文件在 2026-12-08 22:23 版基础上重写：**已完成的不再列 pending，已做的标注产出与 commit**。
> 作用域是**写权限**，越界即停。证据列填可复核的东西（命令 + 退出码 / 文件路径 + 行数 / 截图）。
>
> 图例：✅ 已完成（附产出与 commit）｜🟡 部分完成（说明剩什么）｜⬜ 未开始

---

## 进度总览（七个成员的实际产出）

| 成员 | 产出文档 | 已落地代码 |
| --- | --- | --- |
| **重构审计** | `screen-map.md` 307L + `.json`、`visual-smoke.md` 193L | 无（只读） |
| **设计系统官** | `design-system-skeleton.md` 491L、`css-budget.md` 373L、`page-shell-triage.md` 221L | `css-layout-only-guard.test.ts` 290L、删 16 孤岛类、棘轮下调 |
| **环境页重构** | `env-pilot-plan.md` 526L | Stepper 5 步、档案命令菜单、行规格 |
| **首页·导入导出·产物库** | `home-lib-plan.md` 229L | 四处接线（`ede56bb7`） |
| **同步页重构** | `sync-plan.md` 277L | 无（Phase A 只读） |
| **三页组与面板** | `three-pages-plan.md` 304L | 刚开始（`about/history` 12-09 00:09） |
| **总队长（我）** | `implementation_plan.md`、`task.md`、`walkthrough.md`、`audit/baseline.mjs` | `playwright.config.ts`、131 张基准图 |
| **市场聊天设计**（新，2026-12-09） | `market-chat-screen-list.md` | 无（只出设计台 Mockup，不写 `src/**`） |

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

### ✅ 3.3 同步页 13 屏 —— **Phase B 已收口（8 片 / 13 屏，已实现 13 · 部分 0 · 缺失 0）**

- [x] 13 屏差异表（5 已实现 / 6 部分 / 2 缺失 / 功能缺 3）→ `sync-plan.md`。commit `6af72fbf`
- [x] **Phase B 第 1 片**：SY-10 差异预览接线（`previewDiff` + 五类/六类投影）→ `sync-plan.md` §10
- [x] **Phase B 第 2 片**：SY-12 回到某一版（`snapshot-objects` + `restore` 串行）→ §11
- [x] **Phase B 第 3 片**：SY-01 主屏（页头五支副标题 + 概览四格）+ SY-02 通道卡（`⋯` 命令菜单 + 待推徽章）→ §12
- [x] **Phase B 第 4 片**：SY-13 任务队列 `log` 态（复用 `ui/import-log.ts` 解析器）+ SY-08 提示条（冲突 / 失败）→ §13
- [x] **Phase B 第 5 片**：SY-11 冲突详情（三分支，对象级按 F-3 诚实占位）+ 失败条「看详情」受控滚动 → §14
- [x] **Phase B 第 6 片**：`SyncPanel` 下沉 1589 → 1428（通道卡 + 推送弹窗）+ SY-05 插件数据占位 → §15
- [x] **Phase B 第 7 片**：SY-01 真实 `done/total` + 取消；SY-07 合计与远端最新快照；SY-09 / SY-06 诚实占位 → §16
- [x] **Phase B 第 8 片**：SY-04 状态进段头（关掉也说「已暂停」）+ SY-06 `healed` 卡内回执；SY-03 核对无实质缺口 → §17
- [ ] **控件级缺失**（原 7 条；不升状态，逐条在 `sync-plan.md` §17.6）：卡内文件列表 / 目录级勾选 / 提示条跳转 / 逐条时间线 / 对象级三侧 — **同步页重构**
  - [x] **提交清单（SY-06 / F-2）** → 2026-12-11，`5d761deb`：`GitWorkDirFacts.commits`（detail 自检内 `git log`，最多 5 条）+ `WorkDirCard` 逐条列 sha/标题，截断写「另有 N 个」、读不出写「读不出」。`sync-plan.md` §18.1
  - [x] **确定态进度条** → 2026-12-11，`f598596c`：新增原语 `ProgressFill`，v2 任务行传 `percent`。`sync-plan.md` §18.2
- [ ] **v2 端点契约族**：九条 `/sync/v2/*` 的契约节 + conformance 用例（现状缺，见 `sync-plan.md` §13.6） — **同步页重构**
- [x] **视图零内联样式** → 2026-12-11，`f598596c`：`view-04` 从「必须 1 处」收紧到「必须 0 处」，并反向钉住宽度仍只在原语 `ProgressFill` 里。

### ✅ 3.4 三页组 7 屏 —— 完成

- [x] 7 屏差异表（功能缺 0 / 待裁 1 / 命名已裁未落 7 个字典键）→ `three-pages-plan.md`。commit `3537019a`
- [x] `DESIGN.md` 两段偏差结论（**该改写不该整段删**） → §6
- [x] 样式归属实测：本组 105 个类，**81 个不受任何守卫约束** → §10
- [x] **`RunsCenter` 接线与结构**：日志行 `data-k` 级别、保留期改常驻、空态按稿补。commit `c2bba184`
- [x] **chat 正文委托守卫**：6 条，含变异测试。commit `c2bba184`
- [x] **history 接 `Toolbar` + `RowList`**、`about` 4 张卡改 `SectionCard`。commit `83d6df8b`
- [x] **`about` 第 5 张卡**：核后早就是 `<Card>` 终态（无 `title`），**不改**。不做假改动即交付
- [x] 7 个字典键落地（「活动」→「运行中」6 键；`snapshots.status.pending` 按裁定保留「进行中」）。commit `43fb4845`
- [x] `activity` 的 `.metaText`：**判为不该换** —— `.activityResultOk` 是复合类（6 条布局 + 1 条颜色），换掉会丢布局。归阶段 6.2 处理

### ✅ 3.5 面板 —— market / chat **9 屏全清**

- [x] **`market/` 接线审计**：真调 `api.status` / `refresh` / `browse`，四态原语齐，0 空壳 onClick、0 TODO
- [x] **`chat/` 硬规则满足**：正文委托 + `{ fallback: ownContent }`，6 条守卫锁死
- [x] **Mockup 定稿**：`.tmp/design/market-chat/` 12 HTML = 9 屏 + 3 暗色 / 48 浅色态 + 18 暗色态。commit `d2399685`
- [x] **裁决 1**：删两处区块 `h3`。commit `536b12e4`
- [x] **裁决 2**：`market/row-menu.ts` 纯函数 + 5 条断言（`e6adbbbf`）+ 行内 `⋯` 接线（`a63bc730`）
- [x] **M-1 浏览 / M-2 导入复核八态 / M-3 我的配置**：`a63bc730` / `3ae97630`
- [x] **M-4 上传向导页面化**（去 `Modal`、五步步进、六态、表单段抽出 `MyConfigsWizardForm.tsx`）：`92d0ffdf`
- [x] **M-5 装回本地**（删与 M-2 重复的 Banner）：`f1c74005` / `09eb30ef`
- [x] **M-6 免责 / 删除确认**（两段文案、busy 锁死遮罩/Esc）：`f1c74005`
- [x] **C-1 动作行**：`chatEntryRollbackSlot` 纯函数 + 4 条断言。**一次改回**：我给的文字规格说「只剩复制」，它照做并报了代价（看不到为什么不能回退）；稿画的是「置灰 + 原因」⇒ 以定稿稿为准改回。`b4379f16`
- [x] **C-2 回退预览五态**：回退按钮实心红（危险操作最终确认，保留）+ 次序「取消左 / 回退右」+ 回退中文案 + 无点态具体文案。`2e62c20f`
- [x] **C-3 回滚差异**：共享 `RollbackDiffPane` 加 `layout`（缺省 `side-by-side`，recovery 侧零改动），聊天侧栏与弹窗显式传 `unified`。`3109b705`
- [x] **一处冲突按用户原话裁**：稿画「差异过大，只显示前 400 行」，但 `DiffTable.tsx` 头注释记着 2026-10-15 用户原话「我需要能完整的加载」，400 行上限当时被删。⇒ **不截断**，用 `rollback.diff.degraded`（「按整块替换展示」）告知。**不推翻用户原话**
- [ ] `recovery/**` 剩余面板（除 `RollbackCard` 已随环境页） — **环境页重构**

### 数据缺口（已裁定：不做）

Mockup 的「设置 3/3 · 插件清单 1/1 · 提示词 2/4 · 技能 0/1」= **每分区完成数**。
`RunState` 只有 `section`（当前分区）+ `item/itemTotal`（当前计划项）+ `log: string[]`，**没有 per-section 计数**。

两条路：**(a)** core 在 `onItem` 累加 per-adapter 计数（改 `RunState` ⇒ 动 `/progress` JSON 契约，要兼容声明）；**(b)** 保持单条进度条，记进差异表当「不做」。

**裁定：走 (b)。** 理由：这块是装饰性信息，不改变用户决策；改 `RunState` 要动对外 JSON 契约，成本远超收益。已记入 `three-pages-plan.md` 差异表。

---

## 阶段 4 · 全面测试

### 🔑 真机渲染路径已打通（2026-12-09，这是阶段 4 的前置门）

在此之前所有人都在报「本机无插件渲染路径，`127.0.0.1` 直连 401」，两面对不上账。**现在通了：**

```bash
# 起独立实例（不动用户那个窗口），stdout 第一行打印带 token 的 URL
dsh --profile web --port 0 --no-open
# → dsh web: http://127.0.0.1:<port>/?token=<token>

# 逐屏探测（自动走 账号菜单 → 设置 → 备份与迁移 → 你给的路径）
node docs/plans/2026-12-08-ui-rebuild/audit/real-device-probe.mjs "<URL>" "环境,维护与诊断"
```

| 能力 | 状态 |
| --- | --- |
| 进屏 / 点按钮 | ✅ Playwright（`@playwright/test` v1255；`browser_open` 锁 1248 用不了，所以走自建 context） |
| 根节点存活采样 | ✅ 500 ms × 13 次 |
| `pageerror` / console `#185` 捕获 | ✅ |
| 截图 | ✅ `.tmp/real-ui/` |
| **不可用**：像素 diff 对基准图 | 基准图是 **Mockup**（610×688 槽位），真机走真壳层；两者本来就有差异，不能直接 diff |

- [x] **真机验证首次落地**：P0「点维护与诊断白屏」→ 13 次采样全 `present: true`、0 pageerror、0 #185，面板正常渲染。证据在 `walkthrough.md` §P0
- [x] **Playwright 装上 + 配置统一** → `@playwright/test` 1.65.2 / Chromium v1255，`playwright.config.ts`（视口 1280×800、`maxDiffPixelRatio 0.03`、尺寸唯一来源 `audit/shot-spec.mjs`）。commit `f515d771` / `197a1b37`
- [x] **Mockup 基准图集** → 45 屏 / 131 张 / 610×688 / 4.12 MB / 0 空屏，`audit/capture-baseline.mjs` 可重建，`manifest.json` 进 git
- [x] **R1 严重缺陷修复**：核实后**代码不需要改** —— `.stepperDot[data-state='done']` 早在 R1 那轮就走了 `--cm-ok-label` 文字档。实测：浅色 **1.99 → 5.09**、暗色 **5.19 → 7.23**、最不利 6.20。commit `0657d01c`（只补证据 + DESIGN.md）
- [x] **snap 台账 219 条**（阶段 1 遗留）→ `audit/snap-ledger.md`（四级分类 + 逐条状态 + 口径冲突）。commit `e83a59fe`
- [ ] **真机巡检 45 屏**：`audit/real-device-sweep.mjs` → `audit/real-device-report.md`，看白屏 / pageerror / #185 — **审计与验收**（`W127` 在跑）
- [ ] 交互 / API 集成 / 持久化 / 边界 四面 — **审计与验收**
- [ ] 守卫全绿：`typecheck` `arch:check` `check:all` + 4 条 css 守卫 + i18n + 棘轮 — **审计与验收**
- [ ] 最终报告（任务书 §九 十项） — **总队长**

---

## 阶段 5 · 目录结构重组（2026-12-09 立，**等阶段 3/4 收口后才动**）

### 为什么单列一个阶段

顶层 `src/` 分域是清楚的：14 个目录各单一职责，根目录只散 `index.ts` 3795 行 + 两个 index 测试。**塌在第二层** —— 域内部几乎全平铺，命名空间靠文件名前缀。

实测口径：`.ts` / `.tsx` / `.css`，行数 = `split('\n').length`（不是 PowerShell `Measure-Object -Line`，那个数的是非空行，会系统性偏低 40–50%）。

| 目录 | 平铺在该层 | 该层行数 | 占该层 | 子目录 |
| --- | ---: | ---: | ---: | ---: |
| `src/core` | **231 文件** | 81 168 | 99% | 1（`host-schedulers`） |
| `src/foreign` | **122 文件** | 35 792 | 100% | 1（`fixtures`） |
| `src/ui` | **117 文件** | 29 074 | 95% | 1（`sync-v2`） |
| `src/utils` | **75 文件** | 24 018 | 100% | **0** |
| `src/adapters` | **58 文件** | 25 547 | 100% | **0** |
| `src/client/common` | **57 文件** | 9 442 | 93% | 2（`layout` / `controls`） |
| `src/client/sync` | **65 文件** | 16 526 | 93% | 1（`v2`） |
| `src/client`（根） | 20 文件 | 17 516 | 21% | 16（按页） |

前缀其实已经把子系统分好了，只是没落成目录：

| 前缀簇 | 文件 | 行 | 现在的位置 |
| --- | ---: | ---: | --- |
| `rollback-*` | 22 | 16 556 | `src/core/` |
| `read-*` | 32 | 14 175 | `src/foreign/` |
| `session-*` | 16 | 7 679 | `src/utils/` |
| `sync-*` | 14 | 3 076 | `src/ui/` |

### 明确**不动**的（防止下一轮有人「顺手收拾」）

- **`src/client/` 根上 5 个单例**：`config-manager.module.css`（9098 行，唯一 CSS 出口）、`run-store.ts`（唯一 store）、`api.ts`（唯一 api）、`ConfigManagerSection.tsx`（唯一壳）、`index.ts`。给单例建文件夹是仪式感；而且 AGENTS.md 的「样式只进一个 `module.css`」是硬规矩 —— 挪进 `styles/` 只会让规矩更难读，还会把 5 个 css 守卫的路径全打掉。
- **`src/client/<page>/` 特性目录** —— 已经是对的，别动。
- **全仓 6849 处相对 import、0 处 `src` 内别名**（无 tsconfig paths，是有意的）。重组必须走 codemod，不许手改。

### 前置门（缺一不开工）

1. 阶段 3 全部 Phase B + 阶段 4 收口，`npm test` 只剩 `walkthrough.md` 记的两条已知 flake
2. 工作树干净（当前 52 处未提交改动属 `dataDirs v3` 线，不是这条线）
3. 一个域一个提交，用 `git mv`，`git show --stat` 里重命名须识别成 `R`
4. **同轮改 AGENTS.md** 的「复用优先查库序（`client/common/*` → `ui/*` → `core/*` → `utils/*` → `security/*`）」—— 那份清单写的就是现在这个形状
5. **同轮改** 5 个 css 守卫 + `arch:check` 里按路径扫的地方

### 顺序（按收益 / 风险）

- [ ] **5.1 `src/client/common/` 剩余 57 个散文件** → `primitives/`（`ui.tsx` / `Icon` / `host-primitives`）、`feedback/`（`toast` / `Banner` / `Empty` / `Spinner`）、`data/`（`ContentPicker` 1068 行 / `RunsCenter` 558 / `plan` 701）。这轮刚建好 `layout/` + `controls/` 的范式，顺着推最省事 — **最小、最安全，先做这个**
- [ ] **5.2 `src/core/rollback-*` 22 文件 16 556 行** → `src/core/rollback/`
- [ ] **5.3 `src/foreign/read-*` 32 文件 14 175 行** → 按产品切（`claude-*` 6 / `codex-*` 2 / `cursor-*` 2 / `trae-*` 4 / `hermes-*` 2，前缀已分好）
- [ ] **5.4 `src/utils/session-*` 16 文件 7 679 行** → `src/utils/session/`
- [ ] **5.5 `src/ui/` 117 文件按流程切**（`sync` 14 / `import` 12 / `session` 10 / `rollback` 4 / `backup` 4 / `selection` 2 / `coverage` 2 / `i18n` 2）
- [ ] **5.6 防复发**：新增 `scripts/check-layout.mjs` —— 单目录平铺文件数上限（建议 40）+ 有子目录的必须带 `index.ts`，否则三个月后长回扁平

### 验收（每个域改完都要过）

`typecheck` **0** → `build` **0** → 全量测试 pass 数**不低于**改前 → 5 个 css 守卫 + 棘轮全绿 → `git show --stat` 只含本域文件且重命名识别为 `R`。

### 一句实话

**这块不做，用户可见质量一分不涨。** 它只是让人找得到文件、让 `git status` 别在 231 个文件里翻。所以排最后，且不许插队。

---

## 阶段 6 · 颜色中间层收口（2026-12-09 立，用户点名）

### 现状：颜色没换，是引用路径没走完

硬编码色值 **0 处**（去注释后实测）。这个目标是达成的。

但三层单向依赖只走了七成：

| 项 | 实测 |
| --- | ---: |
| `var(--cm-*)` 引用 | **955** |
| `var(--dsw-*)` 引用 | **441** |
| 其中在 `--cm-*` 定义行内（正常中转） | 70 |
| **其中在组件规则里直接用（绕开中间层）** | **371** |
| **中间层覆盖率** | **72.0%** |

用到的 `--dsw-*` 唯一名 **52 个**，其中 48 个已进中间层。**4 个从没进过**：

| token | 直接用次数 | 位置 |
| --- | ---: | --- |
| `--dsw-alias-border-l4` | 4 | 输入框描边 |
| `--dsw-alias-border-l3` | 2 | 输入框 focus |
| `--dsw-alias-label-dimmed` | 2 | 禁用态文字 |
| `--dsw-font-family` | 1 | `body` 上定义字体栈 —— **这一处合理，不是缺口** |

它们是真 token，不是拼写错误。证据：`visual-smoke.md` 做过差集，58 个引用对 461 个原生定义，**56/58 解析成功、2 个有 fallback、0 个失效**。

### 代价是什么（说清，别当洁癖）

**主题切换照旧有效。** `--dsw-*` 本身随宿主亮/暗翻色，所以绕开中间层的地方也跟着翻。

**代价只有一项**：插件自己没法按语义调色。

`--cm-text-3` 是「次级文字」这个语义。现在等于 `--dsw-alias-label-tertiary`。要把全站次级文字调深半档：

- 改 `--cm-text-3` 一处 → 走中间层的 955 处全跟着变
- 绕过去的那 371 处**不跟**，得逐个改

### 守卫为什么没拦

`css-token-guard` 的 `token-01` 只钉**四态 + 主色**：

> token-01 四态/主色 token 只能出现在 `--cm-*` 定义行里

它不管 `--dsw-alias-label-primary` 这类中性色。所以 371 处属「规则没覆盖」，不是「违反规则没报错」。

### 六步

- [ ] **6.1 补 3 个中间层 token**（`--cm-line-3` / `--cm-line-4` / `--cm-text-dimmed`），值取对应的 `--dsw-*`。`--dsw-font-family` 保留直接引用，登记为唯一例外（它定义的是字体栈，不是颜色）
- [ ] **6.2 371 处机械替换**：`var(--dsw-X)` → `var(--cm-Y)`，48 个映射可查，**用脚本做，按域分批提交**（`common` → `home/library` → `sync` → `environment/recovery` → `three-pages` → `market/chat`）

  > **这一类里有个陷阱，`page-shell-triage.md` §5.1 判错过一次**：`.activityResultOk` 被算作「该换 `.metaText`」，但它其实是**复合类** —— `display:inline-flex` / `align-items` / `gap` / `line-height` / `font-size` / `white-space` + `color` 六条布局排版，`color` 只占一条。`.metaText` 只有颜色，**直接换会丢六条声明**。
  > 正确做法：把 `color: var(--dsw-alias-label-tertiary)` 从 `.activityResultOk` 里删掉（−1 行、少一处 `--dsw-*` 直用），JSX 改成 `className={`${css.activityResultOk} ${css.metaText}`}`（+0 行）。
  > 判据：**复合类不能整体换成单一职责类**，只能摘掉被收口的那一条声明。
- [ ] **6.3 收紧 `token-01`**：从「四态/主色」扩到「全部 `--dsw-*`」，白名单只留 `body` 上的 `--dsw-font-family`。带反自检（注入一处 `var(--dsw-alias-label-primary)` 必须报）
- [ ] **6.4 双主题实拍**：亮 / 暗各截一遍 45 屏，diff 不得比收口前多
- [ ] **6.5 抽样证明中间层真的通了**：临时把 `--cm-text-3` 改成显眼的红，截图确认**次级文字全站变红**（含原先绕过中间层的那些位置），改完还原
- [ ] **6.6 行数与守卫**：新增 3 行定义，`module.css` 9102 → **9105**，上限 9115 不动；`check:css` 39 pass、孤儿 0

### 6.5 是这一步唯一的验收判据

前五步都是「数变好了」。6.5 才回答「改一处语义色，全站跟不跟」。

抽样要覆盖三类位置：走中间层的、`color-mix` 派生的、原先直接写 `--dsw-*` 的。

### 为什么现在不做

1. 371 处替换会和 Phase B 的页面改动撞在同一批选择器上
2. 它与阶段 5 同性质 —— 都不改用户可见画面，只改「以后好不好改」。两件必须**串行**（都动 `module.css`）
3. 顺序：阶段 5 先（目录先定，替换才能按域分批）→ 阶段 6 后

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
      ↓
⑥ 阶段 5 目录结构重组（唯一前置 = 树是静的；不许插队到 ③ 之前）
      ↓  目录先定，替换才能按域分批
⑦ 阶段 6 颜色中间层收口（371 处 → 0；与⑥同性质，必须串行）
```

**market / chat 另开一条**：`市场聊天设计` 在新空间 `.tmp/design/market-chat/` 出稿 → 用户逐屏点头 → 才进 ③ 的实现。**没有点头的实现不算数**。

**并行约束**：`config-manager.module.css` 单写者（设计系统官）。三条线的样式需求都提给他，不自己动 CSS —— 这是 9124 行单文件 + 1199 类的物理约束。

---

## 双写禁令（写进每个 brief）

任何成员不得改：`ConfigManagerSection.tsx` / `api.ts` / `run-store.ts` / `locales/**` / `css-*.test.ts` / `tests/file-size-ratchet.test.ts`。
需要改 → 提给对应 owner。

**视觉用例必须 `.spec.ts`**，不能用 `.test.ts` —— `npm test` 的 `node --test "tests/**/*.test.ts"` 会把它抓去用错 runner。已确认 `tests/visual/` 当前无 `.test.ts`。

---

## 红灯归属判定（2026-12-09 立，当晚两次误判后）

工作区是活的。别人在途的文件会红，也会在几分钟内自愈。当晚发生过两次：

| 谁 | 报的红 | 我复核时 |
| --- | --- | --- |
| 设计系统官 | `scale-04 z-index:1` / `scale-05` 三条间距违规 | **已自愈**，7/7 pass |
| 三页组 | `src/ui/sync-overview.ts` TS6196 挡 typecheck、`module.css` 违规挡 check:css | **已自愈**，typecheck 0 错误、scale 全绿 |

报「这不是我的红灯」必须给三样，缺一样读的人无法判断：

1. **命令原文 + 原始退出码**
2. **`git status --porcelain <涉及文件>` 输出** —— 证明它是 `M` / `??`，即未提交状态
3. **该文件的 `LastWriteTime`** —— 证明它是活文件

**判据永远是 HEAD，不是工作区。** 要证明 HEAD 干净，用 `git show HEAD:<file>` 读内容比对，或让对方自己跑。

### 共享工作区里禁 `git stash`

`git stash` 收走的是**整棵树**的未提交改动，不是你的那几个文件。在这棵树里 stash，等于把四个人在途的活一起抽走。

要撇开别人的改动单跑，只有两条：

- `git show HEAD:<file>` 读出提交版本，写到 `.tmp/` 再比
- 让改动的人自己跑

### 三处已被验证的自愈机制

| 机制 | 证据 |
| --- | --- |
| 守卫是活的，写的人会自己改 | `scale-04/05` 从红到绿，无人指派 |
| 未跟踪文件由作者自己收口 | `sync-overview.ts` 的 TS6196 半小时内消失 |
| 棘轮只许降 | 9239 → 9124 → 9115 → 9111 → 9110 |

### 新守卫必踩的坑：`noUncheckedIndexedAccess`（当晚三次，一次收一个）

`matchAll` / `exec` 的捕获组在 `noUncheckedIndexedAccess` 下是 `string | undefined`。
新守卫的反自检都要取捕获组，所以每次新增守卫都会把全仓 typecheck 弄红。

**当晚记录**：

| 次 | 文件 | 症状 | 谁修 |
| --- | --- | --- | --- |
| 1 | `common/controls/controls-guard.test.ts` | `m[1]` 传 `includes(cls)` | 总队长 `ae537471` |
| 2 | `history-group-head` / `restore-unified-diff` / `timeline-row` 三个新测试 | 隐式 any | `fa71b2c7` |
| 3 | `css-ref-guard.test.ts` L70/L97、`css-token-guard.test.ts` L243/245/254 | `m[1]` / `hit[0]` | 设计系统官（在途） |

**写新守卫时照这个写，一次过**：

```ts
// 取捕获组：先过滤再断言
const names = [...src.matchAll(/\b(?:css|styles)\.([A-Za-z0-9_]+)/g)]
  .map((m) => m[1])
  .filter((s): s is string => s !== undefined)

// 或者就地断言
assert.ok(hit[0] !== undefined, '捕获组为空')
```

**判据**：`npm run typecheck` 是**全仓**命令。报「我这边 0 错误」之前，确认跑的是它，不是只跑了 `check:css` 或单个测试文件。
