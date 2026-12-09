# 还原映射表：稿类名 → 实现类名（2026-12-09）

> 目的：让「稿 `.lb-row`」与「实现 `li.H87Y1q_artifactRow`」在工具里配成一对，
> 于是差异能落到「改哪条声明」，而不是「看拼图猜」。
>
> **按组件组织，不按屏。** 同一个组件在 44 屏里出现，只登记一次；换屏只是换参与比对的那几行。

## 0 权威来源与再生成

机器可读的唯一源：`audit/style-map.json`。下表由它生成，**手改无效**：

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space library-page --screen library --emit-map
# → 重写 audit/style-map.generated.md；把它的表格段落覆盖到本文 §2
```

条目总数：**68 条组件**。三类按屏参与，互不重叠（`only` 字段）：
列表屏 26 条（列表、行、筛选、底栏）、弹窗壳 5 条（弹窗/头/标题/正文/底栏 + 按钮）、
每个弹窗屏各自的内部件（restore 恢复计划、consult 维度卡、inspect 分组、delete 正文、pull 进度）。
两类完全不重叠的原因见 §6 —— 同一空间里，列表屏与弹窗屏几乎不共用组件。

**先把工作量看一遍**：`restore-workload.md`（6 屏三分法分解 + 根因聚合 + 状态乘数）。

## 1 三条实现侧规则（不守就会配错、报假差异）

1. **哈希类名用 `[class*=…]` 匹配**：CSS Modules 出来的是 `H87Y1q_artifactRow`，哈希前缀每次构建都可能变。
2. **前缀互相包含的必须收紧**：`artifactRow` / `artifactRowHead`、`libraryFilter` / `libraryFilterRow` /
   `libraryFilters` / `libraryFilterCount` —— 不收的话 `[class*="artifactRow"]` 会数到 18 个（该是 9 个）。
   收紧手段：加标签名（`li[class*="artifactRow"]`）、加组件前缀（`button[class*="libraryFilter"]`）、或 `:not()`。
3. **稿侧必须 `:visible`**：稿把一屏 8 种状态写在同一个 DOM 里（`[data-for]` + `display:none`），
   不过滤的话 `.lb-row` 数到 31 个、`.lb-list` 数到 6 个。

## 2 映射表（生成物）

| 稿选择器 | 实现选择器 | 组件 | 尺寸比对 | 备注 |
| --- | --- | --- | --- | --- |
| `.lb-scroll` | `[data-scroll-region="artifact"]` | 列表滚动区 | 是 | 稿 .lb-scroll 包 .lb-list；实现合成一个 ul —— overflow / padding-bottom 差异在这里显形 |
| `.lb-row` | `li[class*="artifactRow"]` | 产物行（四源共用） | 是 | 稿 gap 10 / nowrap；实现 gap 0 10 + wrap（详情区要换到第二行，wrap 是刻意） |
| `.lb-axis` | `[class*="artifactAxis"]` | 时间线左列 | 是 |  |
| `.lb-dot` | `[class*="artifactDot"]` | 时间线轴点 | 是 |  |
| `.lb-head` | `[class*="artifactRowHead"]` | 行头 | 是 | min-height 42 + padding 5px 2px 5px 0 |
| `.lb-main` | `[class*="artifactMain"]` | 行主列 | 否 |  |
| `.lb-title` | `[class*="artifactTitle"]` | 标题行 | 否 |  |
| `.lb-tag` | `[class*="chip"]` | 来源标签（Chip） | 是 | 叶子只剩文本：display/align-items 是 blockify 噪音，不比 |
| `.lb-name:not(.lb-mono)` | `[class*="artifactName"]:not([class*="artifactNameMono"])` | 标题文本 | 否 | 14px/500：时间型标题 |
| `.lb-name.lb-mono` | `[class*="artifactNameMono"]` | 标题文本（文件名·等宽） | 否 | 12.5px/400 等宽：只该给文件名 |
| `.lb-chev` | `[class*="artifactExpand"]` | 展开键 | 是 |  |
| `.lb-meta` | `[class*="artifactMeta"]` | 元数据行 | 否 | 12.5px muted |
| `.lb-badges` | `[class*="artifactBadges"]` | 徽章组 | 否 |  |
| `.lb-badge-warn` | `[class*="badge"][data-kind="warn"]` | 徽章（warn） | 是 |  |
| `.lb-badge-ok` | `[class*="badge"][data-kind="ok"]` | 徽章（ok） | 是 |  |
| `.lb-acts` | `[class*="artifactActions"]` | 行内动作组 | 否 |  |
| `.lb-btn` | `[class*="artifactActions"] button[class*="ghostButton"], …[class*="dangerButton"]` | 行内主操作 | 是 | 稿 26 高 / 500 12.5px / color muted / border transparent；实现走 ghostButton 原语 |
| `.lb-icobtn` | `[class*="artifactActions"] button[class*="iconBtn"]` | 行内更多（⋯） | 是 | 稿 26×26 + border transparent；实现 iconBtn 28×28 无边框（库页另有覆盖到 26） |
| `.lb-filters` | `[class*="libraryFilters"]` | 筛选行 | 否 |  |
| `.lb-chip` | `button[class*="libraryFilter"]` | 筛选片 | 是 | 必须加 button：libraryFilterRow / libraryFilters / libraryFilterCount 都含 libraryFilter |
| `.lb-chip-n` | `[class*="libraryFilterCount"]` | 筛选片计数 | 是 |  |
| `.lb-sort` | `[class*="librarySort"]` | 排序键 | 是 | margin-left:auto 由布局算出来，不比 margin |
| `.lb-search` | `[class*="librarySearchWrap"]` | 搜索框 | 是 |  |
| `.lb-foot` | `[class*="libraryFooter"]` | 底栏 | 是 |  |
| `.lb-foot .sy-btn:not(.sy-btn-primary)` | `[class*="libraryFooter"] button[class*="ghostButton"]` | 底栏按钮 | 是 |  |
| `.lb-foot .sy-btn-primary` | `[class*="libraryFooter"] button[class*="primaryButton"]` | 底栏主按钮 | 是 |  |
| `.lb-dlg` | `[data-cm-dialog]` | 弹窗 | 是 | 只在弹窗屏比 |
| `.sy-dialog-head` | `[data-cm-dialog] [class*="dialogHead"], …[class*="dialogHeader"]` | 弹窗头 | 是 | 只在弹窗屏比 |

## 3 覆盖进度（library-page 6 屏）

| 屏 | 稿 | 夹具 | 状态 |
| --- | --- | --- | --- |
| `library` | `library.html` | `harness/library.html` | ✅ 66 行「改」→ **0**，`compare_design` 2.4% → **0.7%** |
| `restore` | `library-restore.html` | `harness/restore.html` | ✅ 已量：305 行 / 115 条声明 / 结构差 6 / 文案 12 |
| `consult` | `library-consult.html` | `harness/consult.html` | ✅ 已量：276 / 121 / 1 / 13 |
| `inspect` | `library-inspect.html` | `harness/inspect.html` | ✅ 已量：468 / 170 / 10 / 18 |
| `delete` | `library-delete.html` | `harness/delete.html` | ✅ 已量：64 / 64 / 2 / 1 |
| `pull` | `library-pull.html` | `harness/pull.html` | ✅ 已量：78 / 78 / 1 / 2 |

稿的 `library.html` 自己还声明了 8 种状态（`default` / `filtered` / `nomatch` / `empty` / `loading` /
`sourcefail` / `expanded` / `menu`），夹具目前只渲 `default` —— 其余 7 种状态没有可比的实现页，
这一条是「还没量」，不是「已达标」。

## 4 比对过程里确认的真差异（不是映射表问题，是要修的）

| # | 现象 | 状态 |
| --- | --- | --- |
| 1 | **市场条目被当成文件名走等宽**：稿 6 个非等宽标题 + 3 个等宽；实现是 5 + 4 | ✅ 已修：`ArtifactTitle` 文本型加 `mono?`，只备份文件置 true（`artifact-view.ts:118 / 262`），测试 `artifact-view.test.ts` 钉住 |
| 2 | 行内主按钮走 ghostButton 原语：稿 `color:#5b6068` / 边框透明，实现 `#0f1115` / `rgba(0,0,0,.12)` | ✅ 已修：`.artifactActions .rowPrimary` 补 `color: var(--cm-lib-muted)` + `border-color: transparent`（9 行 × 5 属性 = 45 行差异的来源） |
| 3 | 徽章间距：稿 4px，实现 2px | ✅ 已修：`.artifactBadges { gap: 4px }`（动作组仍 2px） |
| 4 | 分隔线色：稿 `--dsh-line` = rgba(0,0,0,.12)，实现 `--cm-line-1` = rgba(0,0,0,.04) | ✅ 已修：`.librarySort` 与 `.libraryFooter` 的 `border` 改用 `--cm-line-3` |
| 5 | 徽章色：稿 warn `#8f5406` / ok `#157a46`，实现 color-mix 出的 ≈`#94630f` / `#19743d` | ✅ 已修：`.badge[data-kind='ok'\|'warn']` 改用 `--cm-lib-ok/-warn`（含 soft tint），见 `DESIGN.md` §颜色 |
| 6 | 底栏按钮 `line-height`：稿 `13px/1`，原语 1.25 | ✅ 已修：`.libraryFooter .ghostButton/.primaryButton { line-height: 1 }` |
| 7 | ~~**`restore` 屏结构未实现**~~ **（2026-12-09 更正，误判）** 实际 `restorePlanCard` 分组卡、组头、行、行内 +/- **都在**；34% 来自弹窗宽度 514 vs 520、数据行数不同、壳与正文排版值 | ⬜ 已拆进 `restore-workload.md` §2/§7；真结构缺只有 `delete` 的两段正文 |

## 5 已知边界

- 只比 computed style 与盒模型，**不比字形栅格**（字体落到不同字体时的细微宽度差不在这里）。
- `width` / `height` 只对 `geometry: true` 的条目比：文本长度差异会改尺寸，那不是样式问题。
- 颜色比到通道 ±1、alpha ±0.02（`color-mix` 与 sRGB 取整会造成不到 1 级的差）。
- 边框**颜色**只在至少一侧有可见边框（宽度 > 0 且不透明）时才计入 —— 0 宽边框的颜色差改不出任何像素。
- 稿把一屏的多种状态写在同一 DOM（`<meta name="dsh-states">`），工具只比**默认状态**；其余状态要有夹具页。

## 6 跨屏复用实测（2026-12-09 第二批）

改完 library 的 6 组声明后，同一命令重跑两屏：

| 屏 | 改前「改」行 | 改后「改」行 | 折叠后 | 复用到的 |
| --- | --- | --- | --- | --- |
| `library` | 66 | **0** | 18 → **0** | 6 组声明全收敛（9 行的按钮 / 徽章 / 底栏同时归零） |
| `restore` | 318 | **316** | 128 → **126** | 只有 2 行：`.badge[data-kind]` 的 ok/warn 色（其余 126 条是弹窗与计划列表独有组件） |

**结论（与「44 屏 = 1 次组件对齐 + 43 次装配」的预期相反）**：这一批 18 条的收益 **1.6%** 跨屏，远低于 30%。
原因不是工具，是**组件词表**：稿的每个屏用的是自己那套块（列表屏 = 行/徽章/底栏；弹窗屏 = 弹窗壳/分组/行），
两屏之间只共用原语（Badge、Button、Chip）与 token。

真正的杠杆在**同屏内**：一条声明修掉 45 行（9 个行内按钮 × 5 个属性）。
所以「改得少」靠的是「一个组件在多处重复」，不是「一个组件在多屏出现」。


---

# 7 同步页（`sync-page`，13 屏）盘点与映射（2026-12-09）

> 稿：`.tmp/design/sync-page/` **14 个 html**（13 屏 + `_shell.html` 外壳）。稿自己声明 **16 屏**（`page-settings.json`），
> 目录里实存 13 屏 —— 缺 `sync-snapshot` / `sync-autoapply` / `sync-snapshot-actions` 三份。
> 样式载体：`dsh-shell.css`（外壳）+ `sync-ui.css`（**136 条规则 / 597 条声明**，全部 `[data-slot="main"] .sy-*`）。

## 7.1 13 屏盘点

| # | 屏 | 一句话是什么 | 顶层结构（稿） | 状态数（`data-for`） | 实现的哪个组件 | 与哪几屏同构 |
| --- | --- | --- | --- | ---: | --- | --- |
| 1 | `sync-main` | 同步页主屏：页头 + 概览四格 + 两张通道卡 + 日志 | `.sy`(grid) > `.sy-head` + `.sy-alert` + `.sy-card` | **8** | `SyncPanel`（`SyncPageTop` + `SyncChannelSection` + `SyncLogList`） | banners / channel-menu / workdir / v2-tasks |
| 2 | `sync-banners` | 三类提示条：待裁决冲突 / 上次失败 / 中性信息 | `.sy` > `.sy-alert` ×3 | 1 | `SyncPageTop` 的 `alerts`（`Banner` 原语） | main 的 alert 段 |
| 3 | `sync-settings` | 设置弹窗，五个页签 | `.sy-veil` > `.sy-dialog` > head/body/foot | **5**（p1–p5） | `SyncSettingsDialog`（+ `SyncSecuritySection` / `AutosyncCard`） | channel-config / autosync（同弹窗壳） |
| 4 | `sync-confirm` | 一键同步：确认 → 运行 → 结果 | 任务面板（非弹窗） | **3**（decide/running/result） | `SyncMergeTask` > `SyncConfirmView` | conflict |
| 5 | `sync-diff` | 差异清单弹窗 | `.sy-veil` > `.sy-dialog` | 1 | `SyncDiffDialog` > `SyncDiffView` | restore / push-preview（同弹窗壳） |
| 6 | `sync-conflict` | 冲突详情：查看 → 裁决 → 不可渲染 | 任务面板 | **3**（view/resolve/norender） | `SyncMergeTask` > `SyncConflictDetail` | confirm |
| 7 | `sync-restore` | 回到某一版：选快照 → 文件 → 差异 → 确认 → 结果 | `.sy-veil` > `.sy-dialog` | **5** | `SyncRestoreDialog` > `SyncRestoreViews`（4 段） | diff（同弹窗壳） |
| 8 | `sync-workdir` | 工作副本卡：已自愈 / 有未推提交 / 提交清单 | `.sy-card` | **3**（healed/blocked/commits） | `WorkDirCard`（在通道卡折叠体内） | main 的卡 |
| 9 | `sync-channel-config` | 通道配置弹窗：git / 选仓库 / 新建 / webdav / s3 / gist | `.sy-veil` > `.sy-dialog` | **6** | `ChannelConfigDialog`（+ `SyncRepositoryPicker`） | settings |
| 10 | `sync-channel-menu` | 通道卡 `⋯` 命令菜单 | `.sy-pop` | 1 | `SyncChannelEntryCard` + `MoreMenu`（`mode="command"`） | main |
| 11 | `sync-v2-tasks` | v2 任务段：单任务 / 日志 / 多任务 / 失败 / 空 / 排队 | `.sy-card` | **6** | `SyncV2Section` > `SyncV2TaskProgress` | main 的卡 |
| 12 | `sync-push-preview` | 推送预览弹窗：将推 N 项 | `.sy-veil` > `.sy-dialog` | 1 | `SyncPushDialogs` > `PushPreviewCard` + `PushReportSections` | diff |
| 13 | `sync-autosync` | 自动同步：开 / 关 / 选间隔 | `.sy-card` | **3**（on/off/pick） | `AutosyncCard`（住在设置弹窗 P2） | settings |

## 7.2 结论：13 屏 = **6 个渲染单元**

| 单元 | 组件树 | 覆盖屏 | 判据 |
| --- | --- | --- | --- |
| **U1 主栈** | `SyncPanel`（只需 `api / t / cmT` 三个 props） | main · banners · channel-menu · workdir · v2-tasks（**5**） | 五屏都是同一棵树：差别只在 status 数据与哪个段被展开 |
| **U2 设置弹窗** | `SyncPanel` 底页 + `SyncSettingsDialog` | settings · autosync · channel-config（**3**） | 三屏共用弹窗壳与 `settingsGroup/Row`；差别在页签 |
| **U3 任务面板** | `SyncMergeTask`（`SyncConfirmView` + `SyncConflictDetail`） | confirm · conflict（**2**） | 一屏两段，不是弹窗 |
| **U4 差异弹窗** | `SyncDiffDialog` > `SyncDiffView` | diff（1） | 弹窗壳 + 单表 |
| **U5 恢复弹窗** | `SyncRestoreDialog` > `SyncRestoreViews` | restore（1） | 弹窗壳 + 5 段 |
| **U6 推送预览** | `SyncPushDialogs` > `PushPreviewCard` | push-preview（1） | 弹窗壳 + 报告段 |

**可共用一份夹具的屏**（只换数据/状态，不换组件树）：U1 的 5 屏、U2 的 3 屏、U3 的 2 屏 ——
**13 屏只需 6 份夹具**，与「44 屏 = 同一批组件的反复组装」的判断一致。

## 7.3 稿类名 → 实现类名（`sy-*` → `css.*`）

实现侧 `src/client/sync/**` 用到 **138 个** CSS Modules 类名；下面是**同名同义**的那批（已核过渲染 DOM）。

| 稿选择器 | 实现选择器 | 组件 | 跨屏 | 备注 |
| --- | --- | --- | ---: | --- |
| `.sy` | `[class*="viewBody"]` | 页面栅格 | 8 | `display:grid; gap:12px; padding-top:10px` |
| `.sy-head` | `[class*="headRow"]` | 页头 | 9 | |
| `.sy-title` | `h3[class*="sectionTitle"]` | 页标题 | 9 | 稿 18px/600，实现走原语 |
| `.sy-meta` | `[class*="sectionSubtitle"]` | 页副标题 | 9 | **稿带状态点，实现没有** → 见 §7.4 |
| `.sy-icon-btn` | `button[class*="iconBtn"]` | 图标按钮 | 13 | 稿 28×28 |
| `.sy-svg` | `svg.lucide` / `RefreshIcon` | 图标 | 13 | 原语（`common/Icon.tsx`） |
| `.sy-btn` | `button[class*="ghostButton"]` | 次按钮 | 12 | `Button variant="ghost"` |
| `.sy-btn-primary` | `button[class*="primaryButton"]` | 主按钮 | 10 | `Button variant="primary"` |
| `.sy-alert` / `.sy-alert-text` / `.sy-alert-go` | `[class*="banner"]` | 提示条 | 8 | `Banner` 原语（warn / error / info） |
| `.sy-card` | `[class*="card"]` | 卡容器 | 6 | |
| `.sy-card-title` / `.sy-card-desc` | `[class*="cardTitleRow"]` / `[class*="categoryDesc"]` | 卡标题/说明 | 4 | |
| `.sy-ch-head` / `.sy-ch-name` | `[class*="cardTitleRow"]` / `[class*="groupLabel"]` | 通道卡头 | 6 | |
| `.sy-ch-badge` | `[class*="badge"]` | 状态徽章 | 9 | |
| `.sy-ch-body` | `[class*="syncChannelBody"]` | 通道卡折叠体 | 5 | `Collapse` 原语 |
| `.sy-dialog` / `.sy-veil` / `.sy-dialog-head` / `.sy-dialog-body` / `.sy-dialog-foot` | `[data-cm-dialog]` + `dialogHead/dialogBody/dialogFoot` | 弹窗壳 | 7 | `Modal` 原语；`sy-veil` = 遮罩 |
| `.sy-select` / `.sy-select-label` | `[class*="selectRoot"]` | 下拉 | 6 | `Select` 原语 |
| `.sy-file` | `[class*="mono"]` | 等宽路径 | 6 | |
| `.sy-tag` / `.sy-tag-mod` / `.sy-tag-add` | `[class*="badge"]`（kind） | 变更标记 | 5 | |
| `.sy-list` | `[class*="reportList"]` | 列表 | 7 | |
| `.sy-hint` | `[class*="hint"]` | 灰色说明 | 8 | |
| `.sy-field-label` / `.sy-field-text` / `.sy-field-sub` | `[class*="fieldLabel"]` / `[class*="field"]` | 表单字段 | 4 | |
| `.sy-stat-row` / `.sy-count-v` / `.sy-count-l` | `StatTile` / `StatTiles`（原语） | 概览四格 | 1 | 只在 main；数据链未通，见 §7.5 |
| `.sy-state` / `.sy-state-live` | `[class*="statusSpacer"]` 附近 | 状态行 | 6 | 无一一对应，需人工判 |
| `.sy-more` | `button[class*="iconBtn"]`（`MoreMenu` 触发器） | `⋯` 菜单 | 4 | |
| `.sy-pop` | `Select` 的 `navMoreRoot` 弹出层 | 菜单弹层 | 2 | |
| `.sy-switch` / `.sy-switch-on` | `Switch` 原语 | 开关 | 2 | autosync / settings |
| `.sy-divider` | `[class*="divider"]` | 分隔线 | 3 | |

## 7.4 缺 / 多（真差异，不是映射问题）

**稿有、实现没有（要建元素）：**

| # | 元素 | 出现在 | 说明 |
| --- | --- | --- | --- |
| 1 | `.sy-dot`（6×6 圆点，页头副标题前） | **10 屏** | 稿的 `.sy-meta` 是「圆点 + 文字」，实现 `sectionSubtitle` 只有文字。**跨屏影响最大的缺元素** |
| 2 | `.sy-pd-sum` / `.sy-pd-note`（推送预览摘要与注记） | 1 屏 | 实现用 `reportList` 折叠，无这两块 |
| 3 | `.sy-track-lg` / `.sy-fill`（确定态进度条） | 3 屏 | 实现只有 `Spinner` + 数字。**与 SY-01 的「确定态进度条不做」决议绑定**（见 `sync-plan.md` §12） |

**实现有、稿没有：**

| # | 元素 | 说明 |
| --- | --- | --- |
| 1 | `[class*="statusSpacer"]` | 布局撑位，稿用 `margin-left:auto`；不必删，映射时标 `layout` 不比 margin |
| 2 | `skc*`（骨架态 9 个类） | `SyncChannelSkeleton`，稿没有加载骨架；属「状态多出来」，不是样式差 |

## 7.5 待改声明 → 可施工规则

`sync-ui.css` **136 条规则 / 597 条声明**（亮 135 / 暗 1）。按「该规则覆盖几屏」排序，
前 11 条 reach ≥ 10，占视觉面最大：

| 覆盖屏 | 稿选择器 | 声明数 |
| ---: | --- | ---: |
| 13 | `.sy-icon-btn` | 15 |
| 13 | `.sy-svg` | 8 |
| 12 | `.sy-btn` | 17 |
| 10 | `.sy-dot` | 6 |
| 10 | `.sy-btn-primary` | 3 |
| 9 | `.sy-meta` / `.sy-head` / `.sy-title` | 6 / 4 / 4 |
| 9 | `.sy-ch-badge` | 3 |
| 8 | `.sy-alert` | 8 |
| 7 | `.sy-dialog` | 15 |
| 6 | `.sy-select` | 16 |

**施工顺序（给还原工兵）**：先做 §7.4 的第 1 条（`.sy-dot`，10 屏）+ 上表前 6 条（图标按钮 / 图标 /
按钮 / 徽章 / 页头三件套），一次覆盖 9–13 屏；再做 `.sy-dialog` 壳（7 屏共用）与 `.sy-select`（6 屏）。
**不要**逐屏做 —— 13 屏里 5 屏是同一棵树。

## 7.6 夹具与首轮实测（U1 主栈 5 屏已出数字）

| 单元 | 夹具页 | 状态 |
| --- | --- | --- |
| U1 主栈 | `harness/sync-main.html` · `sync-banners.html` · `sync-channel-menu.html` · `sync-workdir.html` · `sync-v2-tasks.html` | ✅ **已量**（见下表） |
| U3 任务面板 | `harness/sync-confirm.html` · `sync-conflict.html` | ⚠️ 生成但**不出内容**：`SyncMergeTask` 依赖 runStore 里的任务会话，夹具未注入 |
| U2 / U4 / U5 / U6 | — | ⬜ 未造（弹窗类，需先按 `.sy-dialog` 重算相对坐标） |

**首轮实测**（`style-diff --space sync-page --screens <5 屏>`，12 条映射）：

| 屏 | 行 | **改** | 缺 | 多 | 属性 | 文案差 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `sync-main` | 121 | **117** | 0 | 4 | 34 | 0 |
| `sync-banners` | 34 | **33** | 1 | 0 | 26 | 0 |
| `sync-channel-menu` | 60 | **56** | 0 | 4 | 30 | 0 |
| `sync-workdir` | 60 | **56** | 0 | 4 | 30 | 0 |
| `sync-v2-tasks` | 41 | **39** | 0 | 2 | 28 | 0 |
| **合计** | **316** | **301** | 1 | 10 | — | 0 |

主屏最先命中的几条（都是**跨屏**条目，不是单屏独有）：

| 稿选择器 | 属性 | 稿 | 实现 | 覆盖屏 |
| --- | --- | --- | --- | ---: |
| `.sy` | display / gap / padding-top | grid / 12px / 10px | flex / 10px / 0 | 8 |
| `.sy-head` | gap / align-items / flex-wrap | 12px / flow-start / nowrap | 8px / center / wrap | 9 |
| **`.sy-title`** | font-size / weight / line-height / letter-spacing | **18px / 600 / 27px / -0.18px** | **13px / 700 / 19.5px / normal** | **9** |

**这批是同步页的施工起点**：`.sy-title` 一条就影响 9 屏（页标题每屏都在）。

**仍存在的两条数据差（不影响上面的布局/字号结论，但要修）**：

1. 「同步分区 已勾选 0 / 12」—— 稿是 12 个分区全勾；夹具喂的 `syncSelection.sections` 没被采纳（选区回填还读了别的来源）。
2. `sync.pushLabel` 在界面上**渲染成键名**（稿是「推送到远端」）—— 这是**实现缺字典键**，属 §7.4 的真差异，不是夹具问题。

**6 条映射在设计稿里 0 命中**（`sync-alert` / `sync-card-title` / `sync-card-desc` / `sync-hint` /
`sync-file` / `sync-stat-row`）：稿把 8 种状态写在同一 DOM（`[data-for]` + `display:none`），
`:visible` 过滤后默认态只剩部分元素。这六条要等对应状态的夹具页（`pending` / `multi` / `snapshot` …）才能比。


## 7.7 同步页与 library/environment 的结构性不同（影响到全局预期）

`restore-class-map.md` §6 的结论是「跨屏复用在同屏内，不在跨屏」。**同步页相反**：

- 同一棵 `SyncPanel` 树服务 5 屏，同一弹窗壳服务 7 屏；
- `sync-ui.css` 的 136 条规则里 **41 条 reach ≥ 3**，前 11 条 reach ≥ 10 ——
  改 1 条 `.sy-icon-btn` 影响 13 屏，这是 library 那批（1.6% 跨屏收益）里没有的杠杆。

原因：同步页是**一个页面组件 + 状态切换**，library 是**六个独立弹窗各自一套块**。
所以同步页该按「组件 × 覆盖屏」排优先级（§7.5），而不是按屏推进。
