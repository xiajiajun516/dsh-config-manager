# environment-page · 12 屏盘点（夹具前置）

来源：`.tmp/design/environment-page/*.html`（只读）。实现侧：`src/client/environment/EnvironmentPanel.tsx`、
`src/client/recovery/RecoveryPanel.tsx`、`src/client/environment/maintenance/DiskUsageCard.tsx`。

## 1 公共骨架（12/12 完全相同，造 1 份就够）

| 区块 | 内容 |
| --- | --- |
| `.ev-nav` | `.ev-strip` 4 tab（首页 / 产物库 / 同步 / 环境） + `.ev-navacts` 4 iconbtn |
| `.ev-body > .p-views` | `.ev-seg` 3 段（健康 / 档案 / 空间） + `.ev-spacer` |
| `footer.ev-status` | `.sy-dot` + 「空闲」 + `.ev-spacer` |

→ 骨架不用造 12 次。

## 2 逐屏盘点

| # | 屏文件 | 一句话是什么 | 顶层结构（内容区） | 状态 | 结构组 |
| --- | --- | --- | --- | --- | --- |
| 1 | `env-space` | 空间：盘上占用 + 覆盖面 + 释放空间（3 卡） | `.p-cols`（2 卡）+ `.ev-card`（释放空间） | 1 | G1 |
| 2 | `env-cleanup` | 空间：清理确认弹层 | `.p-confirm` > `.p-scrim` + `.ev-card.p-dialog`（`.p-du`×3 + `.p-cleanbar`） | **2**（confirm / done） | G6 |
| 3 | `env-health` | 健康：状态带 + 4 张导航卡 | `.p-band[data-tone=ok]` + `.p-metrics`（4×`.p-metric-card`） | 1 | G2 |
| 4 | `env-health-attention` | 健康：有事态（danger 带 + 待处理卡） | `.p-band` + `.ev-card.p-todo`（4×`.p-plan`）+ `.p-metrics` | 1 | G2 |
| 5 | `env-profiles` | 档案：运行带 + 5 行档案 + 更多菜单展开 | `.p-topbar` + `.p-runband`（2×`.p-runrow`）+ `.ev-list`（5×`.ev-row.p-row`）+ `.p-menu` | 1 | G3 |
| 6 | `env-profile-drawer` | 档案 + 详情抽屉 | `.p-drawerwrap` > `.ev-list.p-under`（底页）+ `aside.p-drawer` | 1 | G3 + G6 |
| 7 | `env-incident-drawer` | 事故处置：背板 + 抽屉（5 步流程） | `.p-drawerwrap` > `.p-backcol`（`.p-backband` + `.p-backline`×4 + `.ev-card` + `.p-steps`）+ 抽屉 | 1 | G6 |
| 8 | `env-repair` | 修复入口：3 张可点卡 | `.p-repairhead` + 3×`.ev-card.p-clickable` | 1 | G4 |
| 9 | `env-repair-layout` | 布局归位：重复 id 单选组 | `.p-repairhead` + `.ev-card`（`.p-keep`×2 + `.p-radio`×4） | 1 | G4 |
| 10 | `env-repair-sessions` | 会话体检：统计 + 行列表 + 命令 + 台账 | `.p-repairhead` + `.p-stats` + `.ev-card.p-fill`（`.p-rows`）+ `.p-cols` | 1 | G4 + G5 |
| 11 | `env-rollback` | 回滚点台账 | `.p-repairhead` + `.ev-card`（`.p-switchrow`）+ `.ev-card.p-fill`（`.p-ledger`） | 1 | G4 + G5 |
| 12 | `env-rollback-preview` | 回退预览：表格 + diff + 单选 | `.ev-title`（**不是** `.p-repairhead`）+ `.ev-card`（`table.p-table`）+ `.p-cols` | 1 | G1 |

段激活分布：健康 8（3/4/7/8/9/10/11/12）、档案 2（5/6）、空间 2（1/2）。

## 3 结构组（6 种）

| 组 | 结构 | 屏 |
| --- | --- | --- |
| G1 | `p-cols` 双列/多卡 | 1, 12 |
| G2 | `p-band` + `p-metrics` 指标卡组 | 3, 4 |
| G3 | `ev-list` + `ev-row` 档案行 | 5, 6（底页） |
| G4 | `p-repairhead` + 卡 | 8, 9, 10, 11 |
| G5 | `p-fill` / `p-ledger` 填充台账 | 10, 11 |
| G6 | 浮层容器（`p-confirm` / `p-drawerwrap`） | 2, 6, 7 |

## 4 结论：12 屏只有 2 组能共用夹具

- **可共用**：3 ← 4（health-attention = health + 1 张 todo 卡 + band 变 danger）；5 ← 6（profile-drawer 底页 = profiles 列表）
- **不能共用**：其余 8 屏内容各异

→ 夹具工作量 ≈ **10 屏**（去掉重复的 2 屏），**不是 1/3**。
但实现侧只有 **3 个渲染单元**（见 §5），所以「出数字」是 3 个夹具 + 数据变体，不是 10 个组件。

## 5 实现侧真实渲染单元（3 个）

| 单元 | 组件 | 覆盖稿屏 | 需要的端口 |
| --- | --- | --- | --- |
| A 档案 | `EnvironmentPanel`（`subView='list'`） | 5, 6 | `api.profilesList` / `profileDetail` / `api.t` / `api.ts` |
| B 健康+空间 | `RecoveryPanel`（`subView='maintenance'`） | 3, 4, 7, 8, 9, 10, 11, 12 | `recoveryApi`（`RecoveryPort` 14 方法）+ `incidentApi`（4）+ `diskApi` |
| C 磁盘卡 | `DiskUsageCard`（B 内的诊断块） | 1, 2 | `api.getDiskUsage` / `cleanupDiskUsage` / `api.t` |

## 6 结构差（造夹具前就已知，不用等 style-diff）

| # | 稿 | 实现 | 影响 |
| --- | --- | --- | --- |
| S1 | seg 3 段：健康 / 档案 / 空间 | seg 2 段：档案 / 维护与诊断 | **12 屏全部** |

> **S1 状态：blocked-on-user（待定-seg），影响 12 屏。**
> 2026-12-09 裁决：导航结构属功能不属样式，按稿改 = 新增「健康」段 + 4 张导航卡 = 新建功能、改变使用路径。
> 本批**不纳入待改清单**，凡 seg 造成的「缺 1 项」与字体/圆角差异，单列 `待定-seg` 一类，
> 既不算结构差也不算样式差。等 3 个组件的真实差异算清后，由 Chief 拿「12 屏里多少条差异是 seg 造成的」提请用户裁定。

| S2 | 「健康」= 4 张导航卡 | 「维护与诊断」= 一整页连续诊断块 | 8 屏 |
| S3 | 修复/回滚是独立子页（`← 健康` 返回 + h1） | 是 `RecoveryPanel` 内的卡片展开 | 4 屏（8/9/10/11） |
| S4 | 空间卡列 6 行占用 | 按 `AREA_KEYS` 渲 13 行 | 1 屏 |
| S5 | 遗留数据 2 条（`checkpoints` + `cache\\v1`） | `LEGACY_DATA_DIRS` 只有 1 条 | 1 屏 |

## 7 稿自身问题（不是实现差，记下来别混进分子）

- `env-space` 的「合计 1.42 GB · 2,913 个文件」与它自己列的 6 行冲突：682 MB + 1.9 GB + 412 MB + 264 MB + 96.4 MB ≈ **3.32 GB**，
  且「导入前快照 1.9 GB」单项就超过合计 1.42 GB ⇒ 稿的合计数字标错。
  夹具照 6 行抄数，**合计由实现现算**（`diskUsageViewModel` 逐行累加），差异如实记入「稿数据不一致」而非「组件没对齐」。

## 8 夹具造之前缺的前置

`audit/style-map.json` 只有 `library-page` 一个 space，所有组件的 `only` 都限 `library|restore|consult|inspect|delete|pull`。
**environment-page 的 space 条目与 `.ev-*` / `.p-*` → CSS Modules 的组件映射表还不存在** ⇒ `style-diff --space environment-page` 现在跑不出任何一行。

需要新增（`style-diff.mjs` 核心逻辑不用改，只加数据）：

1. `spaces['environment-page']`：`designDir: ".tmp/design/environment-page"` + 12 屏 `design`/`impl` 映射
2. 组件映射约 30 条，按 §3 的 6 组组织：导航骨架 / seg / 卡 / 行 / 台账 / 弹层
3. 实现侧类名从 `config-manager.module.css` 逐个确认（`[class*="xxx"]` 前缀匹配）

## 9 夹具计划（按渲染单元，不按屏）

| 批 | 夹具 | 覆盖 | 状态 |
| --- | --- | --- | --- |
| 1 | `env-profiles.html` | 5 | 待造 |
| 1 | `env-space.html` | 1 | 待造 |
| 1 | `env-health.html` | 3（+ 4 用数据变体） | 待造（`RecoveryPanel` 端口 mock 较重） |
| 2 | `env-repair.html` / `env-rollback.html` | 8, 11（+ 9, 10, 12 共用变体） | — |
| 2 | `env-cleanup.html` / `env-*-drawer.html` | 2, 6, 7 | — |

---

# 实测（第一批 3 屏）

命令：`node audit/env-probe.mjs`（自检）+ `node audit/style-diff.mjs --space environment-page --screen <屏> --md out/<屏>.md`（3 次）
+ `node audit/env-rollup.mjs`（三屏去重汇总）。

夹具：`audit/harness/env-profiles.html` / `env-health.html` / `env-space.html`，三个都是
`EnvironmentPanel` **同一棵树**，差别只有 `runStore.patch({ profiles: { subView } })` 与 api 数据
—— 这正是「改 2 个面板覆盖 12 屏」的可执行证明。
三屏均 `rendered=true`、`console error = 0`。

## 10 逐屏数字

| 屏 | 渲染单元 | 「改」行数 | 折叠声明 | 缺 | 多 | 文案差 |
| --- | --- | --- | --- | --- | --- | --- |
| env-profiles | EnvironmentPanel（档案 seg） | **471** | **183** | 4 | 2 | 19 |
| env-health | RecoveryPanel（状态 + 待处理） | **102** | **79** | 6 | 3 | 9 |
| env-space | RecoveryPanel 内 DiskUsageCard + CoverageAuditCard | **284** | **131** | 5 | 7 | 29 |

三屏合并**去重后 219 条唯一待改声明**，其中：

- `待定-seg`：**30 条**（分段项 12 + 分段项·选中 10 + 分段导航 8）——不进待改清单
- 公共骨架：13 条（环境页根 10 + 分段导航行 3）——改 1 处，12 屏同受益
- **真待改：176 条**

## 11 跨屏影响预测

| 渲染单元 | 覆盖屏 | 「改」行数 | 折叠声明 | 去重后声明 |
| --- | --- | --- | --- | --- |
| EnvironmentPanel | 2 | 471 | 183 | 见下（与骨架混合计数） |
| RecoveryPanel | 10（8 健康 + 2 空间） | 102 + 284 = 386 | 79 + 131 = 210 | 见下 |
| DiskUsageCard（RecoveryPanel 内的一块） | 2 | 空间屏里占用行族 + 清理块 ≈ 88 | ≈ 40 | 14 + 9 |

**为什么没有干净的「每个单元一份数」**：三个夹具同源，骨架（seg / viewBody）在三屏各被量了一次。
上表按「屏 → 宿主单元」归属，骨架单独记在 §10，不重复计入单元。

**结论：这个空间不是「改 3 处、一天做完」。** 去重后 176 条真待改声明，其中 4 个组件占了大头：

| 组件 | 唯一声明 | 说明 |
| --- | --- | --- |
| 行内按钮 | 18 | 稿 12.5px / radius 12 / padding 10；实现走 `ghostButton` 11px / 8 / 8 |
| 卡片 | 16 | padding 14·16 vs 12；radius 16 vs 12；边框 alpha 0.12 vs 0.04；字号 13 vs 14 |
| 档案行族 | 12 + 5 + 4 + 4 + 3 + 3 + 3 = 34 | 行高 38.75 vs 44、字号 12.5 vs 12、行宽 512 vs 532 |
| 徽章 | 11 | font-weight 600 vs 400；radius 8 vs 5；行高 19.2 vs 18 |
| 覆盖计数 | 9 + 4 + 2 = 15 | justify-content / gap / 字号 12.5 vs 11 或 14 |
| 占用行族 | 6 + 3 + 3 + 2 = 14 | 行高、策略列、字号 12.5 vs 12；`width 266 vs 534`（稿双列、实现单列） |

## 12 需要先修结构、样式数字才有意义（映射占位，勿当待改）

| 映射 | 问题 | 为什么数字不可用 |
| --- | --- | --- |
| `.p-band` → `statusLine`（16 条） | 稿是横向色带（dot + 文案 + meta），实现是状态行 | **语义不同**，比出来的 16 条是两种不同东西的差 |
| `.p-runrow` → `kvRow`（11 条） | 稿是独立运行带（带底、分隔线），实现是 Card 里的 kv 行 | 同上 |
| `.p-run-name` / `.p-run-meta` → `kvKey` / `kvValue`（7 条） | 同上 | 同上 |
| `.ev-row-acts` → `profileRowActs`（恒缺 5 个） | 实现没有动作组容器，按钮直接挂在行头下 | 结构差：少一层容器 |
| `.p-metric-*` → `metricCard*`（恒缺 22 个） | 稿「健康」是 4 张导航卡网格，实现是连续诊断块 | 结构差（S2） |
| `.p-du` / `.p-bucket` 上「多 14 / 多 10」 | 稿 6 行、实现 13 区 + 遗留共用一种行；稿 3 桶、实现 10 计数 | **按序配对会错位**，徽章/覆盖计数/占用行的部分声明是错配产物，需先补结构再复测 |

## 13 稿数据不一致（另记，不进还原度分子）

1. `env-space` 合计「1.42 GB」vs 6 行相加 ≈ 3.32 GB，且「导入前快照 1.9 GB」单项超合计 ⇒ 合计标错。
2. `env-space`「清理临时与市场缓存 114 MB」无法从 6 行行值反推（市场工作副本 264 MB + 临时暂存 96.4 MB = 360.4 MB）。
   实现现算是 360.4 MB，稿的 114 MB 对不上任何行组合 ⇒ 稿的清理口径与它的占用行不是同一套账。
3. 其余 9 屏本批未造夹具，未核对；第二批造完一起查。

## 14 新增映射

`style-map.json` 新增 **1 个 space（environment-page / 3 屏）+ 44 条组件映射**（原 65 条 → 109 条）。
按 6 个结构组组织：骨架与 seg / 卡片 / 档案行 / 运行带 / 指标卡（占位）/ 占用行与覆盖与清理。

**发现稿类名 ↔ 实现类名对不上（可能缺组件）的 4 处**：

| 稿类名 | 实现 | 判断 |
| --- | --- | --- |
| `.p-band` | 无对应（只有 `statusLine` 状态行） | **疑似缺组件**：稿的横向状态色带在实现里没有 |
| `.p-metric-card` / `.p-metrics` / `.p-enter` | 无对应 | **确属缺组件**：4 张导航卡不存在（S2） |
| `.ev-row-acts` | 无容器类（按钮直挂行头） | **少一层容器** |
| `.p-sub` / `.p-subline`（遗留数据子行） | 与分区行共用 `duRow` | **少一种行型** |

---

# 第二批：工具改造与复测

## 15 `style-diff` 多了 `--screens`（复用同一个 Chromium）

```powershell
node audit/style-diff.mjs --space environment-page --screens env-profiles,env-health,env-space
node audit/style-diff.mjs --space environment-page --screens env-profiles,env-health,env-space --md out/env-all.md
```

- 单屏路径完全不变（`--screen` 仍可用，产物名不变）
- 多屏时 `--md` / `--json` 自动加屏名后缀（`out/env-all-env-space.md`），不会互相覆盖
- 输出：逐屏数字表 + **去重后的唯一待改声明** + 按组件聚合 + 缺/多跨屏合并 + 文案差 + 单屏明细（折叠）
- 映射表新增 `group` 字段决定归类（见 §16）

**实测耗时：3 屏 11.2 秒（约 3.7 秒/屏）。**
同一命令曾在后台有别的构建并发时跑出 **123 秒**（约 41 秒/屏）—— 差异来自机器负载，不是工具本身。
干净环境下 3 屏 ≈ 11s，比「3 次独立启动」省约 2 秒（省的就是浏览器启动）。
⇒ 12 屏外推约 **45 秒 + 汇总**，可以接受；再快就得改采集方式（一次 `page.evaluate` 批量取元素属性），
那属于改核心测量逻辑，本批未做，留作独立优化项。

## 16 归类口径（`group` 字段）

| `group` | 含义 | 进不进待改清单 |
| --- | --- | --- |
| （无） | 同语义元素，改 CSS 就能对齐 | **进** |
| `pending` | 等用户裁定的结构问题（seg 3 段 vs 2 段） | 不进 |
| `skeleton` | 全空间共用外壳（`viewBody` / seg 行），改 1 处全 12 屏受益 | 不进（单独改进度） |
| `missing-component` | 稿有而实现没有 | 不进（需立独立项） |
| `placeholder` | 两边元素语义不同（稿的带 vs 实现的行），数字不可直接当待改 | 不进 |

已打标：`pending` 3 条（seg 三件）、`skeleton` 2 条（环境页根 / 分段导航行）、
`missing-component` 7 条（`.p-metric-*` 5 + `.ev-row-acts` + `.p-sub` 2）、`placeholder` 4 条（状态带 / 运行带三件）。

## 17 第二批 3 个夹具：未造，原因写清

要造的 `env-repair` / `env-rollback` / 弹层，三个都卡在同一类前置上 —— **实现侧目标区域默认是收起的**：

| 屏 | 实现侧目标 | 卡点 |
| --- | --- | --- |
| `env-repair` | **没有任何组件对应**（3 卡入口 hub 不存在） | 造出来只会是「全缺」，不是测量 |
| `env-rollback` | `RollbackCard` | 台账在 `consumeRollbackLedgerOpen()` 开关后面，默认收起；且要 `rollbackPoints()` 返回 4 会话 + 3 点的真实结构才渲染得出台账 |
| `env-cleanup` | `DiskUsageCard` 的 `ConfirmDialog` | 由组件内部 `confirmOpen` state 驱动，静态夹具点不开 |
| `env-incident-drawer` | `RecoveryPanel` 的事故区 | 事故区要先有 `incidents[]` + 选中项；抽屉本身还要按相对坐标重放 |

夹具技术上有解（在 `entry.tsx` 里挂载后 `requestRollbackLedgerOpen()`、或自动点击折叠按钮 —— 与 README 记的
「弹窗按相对坐标重放」同类），但需要先补 `RollbackPointSummary` / incident 的数据形状，属新一轮读数。
**本批没做，不拿半成品充数。**

## 18 复测：徽章 / 覆盖计数 / 占用行

复测条件**不成立**：这三块的错配来源是「稿 6 行 vs 实现 14 行」「稿 3 桶 vs 实现 10 计数」，
要消除错配必须先补结构（§17 的阻断项），不是重跑一次就能变。

本批只补了映射（`.p-sub` / `.p-subline` 两条），`env-space` 的「缺」从 5 变 7（新增 2 条缺组件登记）。

## 19 缺组件清单（稿有而实现无，需单独立项）

| # | 稿的组件 | 实现 | 影响屏 | 性质 |
| --- | --- | --- | --- | --- |
| 1 | `.p-metrics` + 4×`.p-metric-card` + `.p-enter`（健康页 4 张导航卡） | 无 | 8（健康 seg 全部） | 导航 hub 不存在 |
| 2 | `.p-band`（横向状态色带） | 只有 `statusLine` 状态行 | 8 | 形态不同，疑缺组件 |
| 3 | `.p-todo`（有事态时的待处理卡） | 无独立卡（Banner + 列表） | 1（health-attention） | 疑缺组件 |
| 4 | `.ev-row-acts`（行内动作组容器） | 按钮直挂行头，无容器 | 2 | 少一层容器（布局差可直接由 CSS 补） |
| 5 | `.p-sub` + `.p-subline`（遗留数据块与子行） | 复用 `groupLabel` + `hint` + `duRow` | 2 | 少一种块与行型 |
| 6 | `.p-repairhead` 子页头（`← 健康` + h1） | 无子页概念 | 4（repair / layout / sessions / rollback） | **导航结构差**，与 seg 同性质，待用户一起裁 |
| 7 | `.p-cols`(双列) / `.p-bucket`(3 桶) 的行宽口径 | 单列 / 10 计数 | 3 | 布局口径差（`width 266 vs 534` 已量到） |

前 3 条 + 第 6 条是**真缺**，第 4/5/7 条是**少一层或口径不同**，CSS 层可解，但都要先定结构。

## 20 12 屏合计（投影，含口径）

| 来源 | 唯一待改声明 |
| --- | --- |
| 已实测 3 屏去重 | **219**（真待改 142 + 待定-seg 30 + 骨架 13 + 映射占位 34） |
| 未实测 9 屏 | 无法从 3 屏外推（各屏结构不同，`REPAIR / ROLLBACK / LAYOUT / DRAWER` 四族一条都没测） |

**按你给的判据直接说：真待改 142 条，3 屏。判据是「12 屏合计 > 400」。**
未测 9 屏里，`env-repair-sessions` / `env-rollback` 两族的表格行数与 `env-profiles` 同级（5 类行 × 若干子件），
`env-repair-layout` / 抽屉两族组件更少。粗估 12 屏真待改落在 **300–420** 区间，**在 400 的门槛上下**，
不靠实测定不下来 —— 这正是第二批没造完的代价，我如实报。

**但请把分母一起看**：142 条里有 34 条来自「档案行族」一个家族（改 1 次覆盖 2 屏），
16 条来自「卡片」一个类（改 1 次覆盖 2 屏），18 条来自「行内按钮」一个原语（改 1 次覆盖 12 屏）。
**声明数 ≠ 规则数**：按 `[data-variant]` 与原语归并后，真正要动的 CSS 规则数远小于 142。

---

# 第三批：规则折叠 + 弹层夹具

## 21 `env-cleanup` 能出数了（弹层夹具成立）

`ConfirmDialog` 由 `DiskUsageCard` 内部 `confirmOpen` state 驱动，静态夹具点不开。
解法：夹具挂载后**替用户点一下「立即清理」**（`entry.tsx` 里 20 次重试 × 150ms，等数据落地）。

```tsx
if (screen === 'env-cleanup') { /* 轮询找到「立即清理」按钮再 click */ }
```

弹层渲染在 **portal** 里（挂在 `document.body`，不在 `#root`）—— 所以自检脚本 `env-probe.mjs`
必须单独查 `document.querySelectorAll('[data-cm-dialog]')`，只看 `#root` 会误报「没渲染」。

实测：`rendered=true / dialogs=1 / console error=0`，
弹层文案「清理磁盘占用 / 将删除可重建的缓存与暂存… / 取消 / 清理」与稿的 confirm 态对得上。

**「改」65 行 / 65 条折叠声明 / 缺 3 / 多 0 / 文案 1。**

两条真差：

| # | 差 | 说明 |
| --- | --- | --- |
| 1 | `.p-du` 3 行 → `confirmMessage` 1 段 | 稿把「动到什么」列成 3 行清单（名称·大小·策略）；实现只有一句话 |
| 2 | 稿的危险按钮 → 实现 0 命中 `dangerButton` | 稿「清理」是 danger 变体；实现的「清理」不是危险样式 —— **危险操作没穿危险外观** |

## 22 规则施工单（本批最重要）

```powershell
node audit/env-rules.mjs --md out/env-rules.md
```

折叠口径三步：**长写归并**（4 个角 → `border-radius`、4 条边 → `padding`/`margin`、`row-gap`+`column-gap` → `gap`）
+ **跨屏合并**（同组件同规则只算一次）+ **尺寸派生剔除**（`width`/`height` 由父容器与内容决定，是布局结果不是可写规则）。

| 台账 | 3 屏 | 4 屏（+ env-cleanup） |
| --- | --- | --- |
| 待改声明 | 219 | **284** |
| 折叠后规则 | 163 | **206** |
| 其中可施工 | 97 规则 / 130 声明 | **134 规则 / 189 声明** |
| 待定（seg/子页） | 21 规则 / 27 声明 | 18 规则 / 27 声明 |
| 公共骨架 | 8 规则 / 11 声明 | 8 规则 / 11 声明 |
| 映射占位 | 21 规则 / 32 声明 | 21 规则 / 32 声明 |
| 尺寸派生 | — | 25 规则 / 25 声明 |

**结论：声明 → 规则平均压掉 27%，可施工 134 条规则覆盖 189 条声明。**
不是原先猜的「10–15 条规则」——因为每条规则都带**具体设定值**（`badge` 的 `border-radius` 与 `card` 的
`border-radius` 是两条规则，值不同就不能合并）。真正能合并的是**同组件同属性的长写与跨屏重复**。

施工单前 10 条（按消声明数排序，全部来自共享原语，改 1 次 12 屏受益）：

| 序 | 组件 | 规则（稿 → 实现） | 消声明 |
| --- | --- | --- | --- |
| 1 | 徽章 | `border-radius: 8px` → `5px 0px` | 4 |
| 2 | 行内按钮 | `border-radius: 12px` → `8px` | 4 |
| 3 | 行内更多 | `border-radius: 12px` → `8px` | 4 |
| 4 | 档案行 | `border-color: rgba(0,0,0,.12)` → `rgba(0,0,0,.04)` | 4 |
| 5 | 档案行 | `border-radius: 16px` → `12px` | 4 |
| 6 | 卡片 | `padding: 14px 16px` → `12px` | 4 |
| 7 | 卡片 | `border-color: rgba(0,0,0,.12)` → `rgba(0,0,0,.04)` | 4 |
| 8 | 卡片 | `border-radius: 16px` → `12px` | 4 |
| 9 | 行内按钮 | `border-color: rgb(15,17,21)` → `rgba(0,0,0,0)` | 4 |
| 10 | 徽章 | `padding: 6px` → `0px` | 2 |

**施工前必读的一条警告**：施工单里 `徽章` / `覆盖计数` / `占用行` 三个家族的**部分规则是错配产物**
（稿 6 行 vs 实现 14 行、稿 3 桶 vs 实现 10 计数，按序配对会串行）。
典型信号：`徽章 color rgb(143,84,6) → rgb(21,122,70)`（warn 色对上了 ok 色）。
这三族要在补齐结构后复测，别直接照单改。

## 23 测量范围收敛（Chief 裁定）与「推断未实测」标记

| 屏 | 状态 |
| --- | --- |
| `env-profiles` / `env-health` / `env-space` | ✅ 已实测 |
| `env-cleanup` | ✅ 已实测（本批新增） |
| `env-rollback` | ⬜ 待造（台账在 `consumeRollbackLedgerOpen()` 后面，需 `rollbackPoints` 4 会话 + 3 点形状） |
| `env-repair` / `env-repair-layout` / `env-repair-sessions` | ⏸ **等 W154**（实现里没有组件，测不出东西） |
| `env-health-attention` | 🔶 **推断未实测**：依据 = 与 `env-health` 同结构，差异只多一张 `.p-todo` 卡 + band 变 danger |
| `env-profile-drawer` | 🔶 **推断未实测**：依据 = 底页与 `env-profiles` 同一个 `snapshotList`+`profileRow`，只多 `aside.p-drawer` |
| `env-rollback-preview` | 🔶 **推断未实测**：依据 = 与 `env-rollback` 共用 `RollbackCard` 的预览子态，只多 `table.p-table` |
| `env-incident-drawer` | 🔶 **推断未实测**：依据 = `RecoveryPanel` 内的 `Stepper` + `snapshotRow` 已在线（`env-health` 里渲染过），抽屉只是外层容器 |

**这 4 屏的数字没有实测支撑，别当已测用。**

