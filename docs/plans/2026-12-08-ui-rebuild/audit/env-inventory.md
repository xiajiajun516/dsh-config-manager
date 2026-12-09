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
