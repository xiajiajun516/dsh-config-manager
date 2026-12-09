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

条目总数：**28 条组件**（library-page 全部）；其中 26 条参与 `library` 默认屏，2 条（弹窗）只在
`restore` / `consult` / `inspect` / `delete` / `pull` 屏参与（映射表里的 `only` 字段）。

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
| `library` | `library.html` | `harness/library.html` | ✅ 已比（默认状态） |
| `restore` | `library-restore.html` | `harness/restore.html` | ⚠️ 夹具在，未跑比对 |
| `consult` | `library-consult.html` | — | ⬜ 无夹具 |
| `inspect` | `library-inspect.html` | — | ⬜ 无夹具 |
| `delete` | `library-delete.html` | — | ⬜ 无夹具 |
| `pull` | `library-pull.html` | — | ⬜ 无夹具 |

稿的 `library.html` 自己还声明了 8 种状态（`default` / `filtered` / `nomatch` / `empty` / `loading` /
`sourcefail` / `expanded` / `menu`），夹具目前只渲 `default` —— 其余 7 种状态没有可比的实现页，
这一条是「还没量」，不是「已达标」。

## 4 比对过程里确认的真差异（不是映射表问题，是要修的）

| # | 现象 | 证据 |
| --- | --- | --- |
| 1 | **市场条目被当成文件名走等宽**：稿 6 个非等宽标题 + 3 个等宽；实现是 5 + 4 | `style-diff` 的「缺 1 / 多 1」；`ArtifactRow.tsx:125` 的条件是 `title.kind === 'text'`，市场条目也是 text |
| 2 | 行内主按钮用了 ghostButton 原语：稿 `color: #5b6068`（muted）/ 边框透明；实现 `#0f1115` / `rgba(0,0,0,.12)` | 本节表格第 1 组「待改声明」；token 逐条核对 `.lb-btn` vs `.ghostButton` |
| 3 | 徽章间距：稿 4px，实现 2px | `.lb-badges{gap:4px}` vs `.artifactBadges{gap:2px}` |
| 4 | 分隔线色：稿 `--dsh-line` = rgba(0,0,0,.12)，实现 `--cm-line-1` = rgba(0,0,0,.04)（排序键 + 底栏上边线） | token 值直接对比 |
| 5 | 徽章色：稿 warn `#8f5406` / ok `#157a46`，实现 color-mix 出的 ≈`#94630f` / `#19743d` | computed 逐通道比 + token 溯源 |

## 5 已知边界

- 只比 computed style 与盒模型，**不比字形栅格**（字体落到不同字体时的细微宽度差不在这里）。
- `width` / `height` 只对 `geometry: true` 的条目比：文本长度差异会改尺寸，那不是样式问题。
- 颜色比到通道 ±1、alpha ±0.02（`color-mix` 与 sRGB 取整会造成不到 1 级的差）。
- 边框**颜色**只在至少一侧有可见边框（宽度 > 0 且不透明）时才计入 —— 0 宽边框的颜色差改不出任何像素。
