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

