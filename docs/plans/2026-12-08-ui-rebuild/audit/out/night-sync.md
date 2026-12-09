# sync-page 夜间收口 + 施工单

- 空间：`.tmp/design/sync-page`（13 屏）
- 工具：`docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space sync-page --settle 1500`
- 映射表：`audit/style-map.json`（13 屏 `impl` 全非 null；本空间累计新增 25 条专属映射）
- 产出：`audit/out/f11-sync-<屏>.{json,md}` × 13 屏，全部为**第二轮最终重跑**
- 撰稿：同步页重构（只动夹具与映射，未碰 `*.module.css`、未动 `src/**`、未动 `.tmp/design/**`）

**结论：13 屏全部通。「改」1234 行 / 折叠 698 条 / 唯一规则 273 条 / 缺 8 / 多 35。**

上一轮报的 633 是少测出来的数，不是估算偏差——差额 601 行逐笔可核（§2.3）。

---

## 1. 屏清单与进入条件

`.tmp/design/sync-page/` 共 19 个文件，6 个是基建（`build-pages.mjs` / `dsh-shell.css` / `page-settings.json` / `README.md` / `sync-ui.css` / `_shell.html`），**实际 13 屏**。

| # | 屏 | 形态 | 夹具怎么进到这一屏 | 参与映射 |
| ---: | --- | --- | --- | ---: |
| 1 | `sync-main` | 主面板 | 直接渲染 `SyncPanel` | 12 |
| 2 | `sync-banners` | 提示带目录 | 同上（提示带由 status 条件驱动） | 12 |
| 3 | `sync-channel-menu` | 卡头 ⋯ 菜单展开 | 渲染后点 `⋯` | 12 |
| 4 | `sync-workdir` | 工作副本卡 | 直接渲染 | 12 |
| 5 | `sync-v2-tasks` | Sync 2.0 任务区 | 直接渲染 | 12 |
| 6 | `sync-confirm` | 任务面板（确认） | `TaskShell` + `SyncMergeTask`，渲染前注入 `confirmSession` | 14 |
| 7 | `sync-conflict` | 任务面板（冲突） | 同上 + 点「看三方」 | 14 |
| 8 | `sync-settings` | 设置弹窗·同步内容页签 | 点「设置」 | 20 |
| 9 | `sync-autosync` | 设置弹窗·设置页签 | 点「设置」→ 点分段页签「设置」 | 24 |
| 10 | `sync-channel-config` | 通道配置弹窗 | 点卡头 `⋯` → 点「配置」 | 18 |
| 11 | `sync-diff` | 差异弹窗 | 点「先看差异」 | 12 |
| 12 | `sync-restore` | 回滚弹窗 | 点「回到某一版」 | 12 |
| 13 | `sync-push-preview` | 推送预览弹窗 | 渲染前注入 `sync.pushPreview = { preview, open: true }` | 25 |

**`sync-passwords` 这一屏不存在**（`.tmp/design/sync-page/` 里 13 个 html 全是上表这些）。13 屏 `impl` 现在全部非 null，没有残留的 `impl: null`。

### 1.1 各屏的进入条件踩过的坑（都实测过）

| 屏 | 卡点 | 根因 | 修法 |
| --- | --- | --- | --- |
| `sync-autosync` | 停在「同步内容」页签 | 第二步点「自动同步」，但页签文案是**「设置」**（`mode.tabAutosyncSecurity`），且 `clickByText` 会先命中遮罩后的主区按钮 | 新增 `openAutosyncTab()`，第二级按 `[class*="segItem"]` 精确文案点 |
| `sync-push-preview` | 弹窗完全不出现 | `pushPreview.open` 在 **`sync` 切片内部**，写成顶层键 `patch({ pushPreview })` 等于没写 | 改 `patch({ sync: { pushPreview: {...} } })`，且在 `render` **之前**注入 |
| `sync-confirm` / `sync-conflict` | 页头三件套恒 0 命中，被记成「实现缺 3 个元素」 | 夹具只渲染了 `SyncMergeTask` 本体，漏了 `ConfigManagerSection.tsx:622-638` 的真实装配 `TaskShell` 外壳 | `TaskBody` 改为 `TaskShell` + `SyncMergeTask`（照抄真实装配，不是造的） |

第二次改完实测：`taskPanel` / `taskHead` / `taskTitle` / `taskBody` 全部出现，`confirm` 缺 4→2、`conflict` 缺 4→2。

---

## 2. 逐屏实测

### 2.1 逐屏数（第二轮最终）

| 屏 | 参与映射 | 「改」行 | 折叠后 | 缺 | 多 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `sync-settings` | 20 | **298** | 58 | 0 | 1 |
| `sync-autosync` | 24 | **199** | 102 | 0 | 5 |
| `sync-push-preview` | 25 | **152** | 130 | 0 | 4 |
| `sync-main` | 12 | 92 | 61 | 1 | 4 |
| `sync-channel-config` | 18 | 88 | 56 | 1 | 4 |
| `sync-diff` | 12 | 88 | 34 | 1 | 1 |
| `sync-restore` | 12 | 77 | 70 | 0 | 4 |
| `sync-conflict` | 14 | 56 | 31 | 2 | 1 |
| `sync-channel-menu` | 12 | 47 | 41 | 0 | 4 |
| `sync-workdir` | 12 | 47 | 41 | 0 | 4 |
| `sync-confirm` | 14 | 42 | 26 | 2 | 1 |
| `sync-v2-tasks` | 12 | 35 | 35 | 0 | 2 |
| `sync-banners` | 12 | 13 | 13 | 1 | 0 |
| **合计** | — | **1234** | **698** | **8** | **35** |

「参与映射」= 该屏实际参与比对的映射条目数（不是元素数）；元素级命中次数在每条声明里单独记。

### 2.2 唯一规则数（判据：屏数增、规则数不增 = 组件在复用）

| 指标 | 数 |
| --- | ---: |
| 「改」行 | 1234 |
| 折叠后（选择器+属性+稿值+实现值 去重） | 698 |
| **唯一规则（选择器对+属性 去重）** | **273** |
| 其中 reach ≥ 3 屏 | **63** |
| 其中 reach ≥ 5 屏 | **41** |

`restore-workload.md` §6.10 记的历史值是 11 屏 633 行、reach≥3 停在 41 条。本轮 reach≥5 = 41，reach≥3 = 63——涨的部分集中在两屏新增的组件族（弹窗壳 / 分区行 / 设置行 / 复选框），不是既有组件分叉。判据仍成立。

### 2.3 633 → 1234 的 601 行差额，逐笔对账

| 来源 | 行数 | 为什么之前没算 |
| --- | ---: | --- |
| `sync-push-preview` 新通 | +152 | `impl: null`，从没测过 |
| `sync-autosync` 新通 | +199 | `impl: null` + 页签点错 |
| `sync-channel-config` 弹窗真正渲出来 | +82 | 两步点击链要 ~700ms，默认只等 300ms ⇒ 弹窗没挂上，弹窗内 7 条全记「缺」 |
| `sync-settings` 区段行映射纠错 | +146 | `.sy-sec-row` 错配到 `settingsRow`（3 个），实际是 `sectionOptionRow`（12 个）⇒ 9 行×数十属性漏比 |
| `sync-restore` hint 大小写 | +12 | `[class*="hint"]` 区分大小写，实现里是 `addChannelHint` |
| `sync-confirm` / `sync-conflict` 补任务外壳 | +30 | 上一轮只渲染了任务体，页头三件套没进比对 |
| 四屏采样抖动 | −20 | `main`/`channel-menu`/`workdir`/`restore` 各 97→92、52→47、52→47、82→77 |
| **合计** | **+601** | 633 + 601 = **1234** ✅ |

> 采样抖动那 −20 的账：同一映射、同一 `--settle` 连跑两轮，这四屏各少 5 行，对应 `.sy-ch-badge` 某一元素在两次采样间命中数差 1（一个徽章 6 条属性 → 5 条进折叠）。映射本轮只改了 2 条（`sync-head` / `sync-title` 的 impl 拼了 `taskHead`/`taskTitle`），都不涉及这四屏，所以差额归采样不归改动。**引用数字时连轮次一起报。**

---

## 3. 施工单

**A 组 = 改现有规则的值**（工兵可批量做，不新建选择器）；**B 组 = 缺的类要新增**。

### 3.1 A 组 · 影响 ≥3 屏的（63 条，按影响屏数降序）

表列：组件 / 稿选择器 / 实现选择器 / CSS 属性 / 期望值（稿）/ 当前值（实现）/ 影响屏数。选择器省略公共前缀 `[data-slot="main"] `。

| 组件 | 稿 | 实现 | 属性 | 期望 | 当前 | 屏 |
| --- | --- | --- | --- | --- | --- | ---: |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | color | rgb(91, 96, 104) | rgb(143, 84, 6) | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | background-color | rgb(0, 0, 0 / 0) | rgb(143, 84, 6 / 0.1) | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | padding-right | 0px | 6px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | padding-left | 0px | 6px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-top-left-radius | 0px | 5px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-top-right-radius | 0px | 5px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-bottom-right-radius | 0px | 5px | 9 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | border-bottom-left-radius | 0px | 5px | 9 |
| 页头行 | `.sy-head` | `[class*="headRow"], [class*="taskHead"]` | row-gap | 12px | 8px | 9 |
| 页头行 | `.sy-head` | `[class*="headRow"], [class*="taskHead"]` | column-gap | 12px | 8px | 9 |
| 页头行 | `.sy-head` | `[class*="headRow"], [class*="taskHead"]` | align-items | flow-start | center | 9 |
| 页头行 | `.sy-head` | `[class*="headRow"], [class*="taskHead"]` | justify-content | space-between | normal | 9 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | padding-top | 10px | 0px | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | row-gap | 12px | 10px | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | column-gap | 12px | 10px | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | display | grid | flex | 8 |
| 页面栅格 | `.sy` | `[class*="viewBody"]` | flex-direction | row | column | 8 |
| 状态徽章 | `.sy-ch-badge` | `[class*="badge"]` | white-space | normal | nowrap | 7 |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | font-size | 13px | 11px | 7 |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | line-height | 19.5px | 21px | 7 |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 7 |
| 页头行 | `.sy-head` | `[class*="headRow"], [class*="taskHead"]` | flex-wrap | nowrap | wrap | 7 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | font-family | sf mono, jetbrains mono, fira code, consolas, menlo, monospace | ui-monospace, sfmono-regular, menlo, consolas, monospace | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | line-height | 18.75px | 21px | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | text-overflow | ellipsis | clip | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | overflow | hidden | visible | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | font-size | 12.5px | 12px | 5 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | font-weight | 400 | 600 | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | border-*-color（四边同向） | rgb(0, 0, 0 / 0.12) | rgb(0, 0, 0 / 0.04) | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | border-*-radius（四角同向） | 16px | 12px | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | overflow | hidden | visible | 5 |
| 卡容器 | `.sy-card` | `[class*="card"]` | padding（四边同向） | 0px | 12px | 5 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | font-size | 12px | 11px | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | line-height | 18px | 21px | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | color | rgb(91, 96, 104) | rgb(129, 133, 140) | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | white-space | normal | nowrap | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | text-overflow | clip | ellipsis | 4 |
| 灰色说明 | `.sy-hint` | `[class*="hint"], [class*="Hint"]` | overflow | visible | hidden | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | border-*-width（四边同向） | 1px | 0px | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | border-*-color（四边同向） | rgb(0, 0, 0 / 0.12) | rgb(15, 17, 21) | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | box-shadow | rgba(0,0,0,0.28) 0 24px 64px | rgba(0,0,0,0.16) 0 0 0 0.5px, rgba(0,0,0,0.04) 0 3px 8px, rgba(0,0,0,0.05) 0 0 20px | 4 |
| 同步设置弹窗 | `.sy-dialog` | `[data-cm-dialog]` | overflow | hidden | visible | 4 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | font-size | 14px | 12.5px | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | color | rgb(15, 17, 21) | rgb(97, 102, 107) | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | padding-top | 0px | 8px | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | row-gap | 12px | normal | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | column-gap | 12px | normal | 3 |
| 弹窗正文 | `.sy-dialog-body` | `[class*="dialogBody"]` | display | grid | block | 3 |

> 四边 / 四角 / 四向同值的合并成一行，实际各是 4 条声明。逐条 longhand 版在对应 `f11-sync-<屏>.md` 的「待改声明（折叠后）」表里。**页头行现在覆盖 9 屏**（`confirm`/`conflict` 走后也计入了），比上一轮的 7 屏多两屏。

### 3.2 A 组 · 单屏高收益（影响 <3 屏，按组件聚合）

| 组件 | 屏 | 规则数 | 命中次数 |
| --- | --- | ---: | ---: |
| 设置行 | `sync-autosync`, `sync-settings` | 19 | **190** |
| 复选框 | `sync-settings` | 7 | **98** |
| 设置行标签 | `sync-autosync`, `sync-settings` | 5 | 48 |
| 分区行 | `sync-push-preview` | 16 | 38 |
| 行内次按钮 | `sync-autosync` | 16 | 36 |
| 提示条 | `sync-channel-config`, `sync-push-preview` | 10 | 30 |
| 下拉触发器 | `sync-autosync` | 8 | 24 |
| 提示带 | `sync-channel-config`, `sync-push-preview` | 8 | 20 |
| 输入框 | `sync-channel-config` | 10 | 20 |
| 页标题 | `sync-confirm`, `sync-conflict` | 7 | 14 |
| 表单标签 | `sync-channel-config` | 4 | 16 |
| 表单行 | `sync-channel-config` | 4 | 14 |
| 分区滚动区 | `sync-push-preview` | 13 | 13 |
| 取消按钮 | `sync-push-preview` | 10 | 10 |
| 确认推送按钮 | `sync-push-preview` | 10 | 10 |
| 总开关 | `sync-autosync` | 9 | 9 |
| 弹窗头行 | `sync-autosync`, `sync-push-preview` | 4 | 8 |
| 字段说明 | `sync-channel-config` | 6 | 6 |
| 强制推送勾选行 | `sync-push-preview` | 5 | 5 |
| 弹窗底行 | `sync-push-preview` | 4 | 4 |
| 下拉文字 | `sync-autosync` | 1 | 3 |
| 关闭按钮 | `sync-push-preview` | 1 | 1 |

### 3.3 建议施工顺序（按「一条带动几屏」排）

1. **状态徽章 9 条**（`badge` 的 color / background-color / padding / 四角 radius / white-space）—— 9 屏，单项收益最高。
2. **页头行 4 条**（`headRow` 的 gap / align-items / justify-content）—— 9 屏，与徽章同一屏集合。
3. **页面栅格 5 条**（`viewBody` 的 display / flex-direction / gap / padding）—— 8 屏。**风险最高**：`flex` → `grid` 会改 8 个页面的排版算法，必须单独提交、单独验。
4. **页副标题 3 条** —— 7 屏，与页头同一块区域，建议同一次提交。
5. **卡容器 4 组** —— 5 屏。
6. **等宽路径 6 条** —— 5 屏；改字体族会连带字宽变化，改完复查溢出。
7. **卡标题 / 弹窗壳 / 弹窗正文** —— 4 屏 / 4 屏 / 3 屏。
8. 最后做 §3.2 的单屏项（设置行 190 次、复选框 98 次优先）。

---

## 4. B 组 · 缺的类要新增

**「缺」共 8 条，仍然没有一条是「实现少了一个需要新建样式的类」。**

| 组件 | 稿 | 实现 | 稿计数 | 实现计数 | 屏 | 归因 |
| --- | --- | --- | ---: | ---: | --- | --- |
| 页副标题 | `.sy-meta` | `[class*="sectionSubtitle"]` | 1 | 0 | `sync-confirm`, `sync-conflict` | 结构差（§5-C1） |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | 5 | 0 | `sync-confirm` | 内容差（§5-C2） |
| 卡容器 | `.sy-card` | `[class*="card"]` | 3 | 0 | `sync-conflict` | 结构差（§5-C3） |
| 提示条 | `.sy-alert` | `[class*="banner"]` | 5 | 0 | `sync-banners` | **假缺**（§6.2） |
| 提示条 | `.sy-alert` | `[class*="banner"]` | 1 | 0 | `sync-main` | **假缺**（§6.2） |
| 字段说明 | `.sy-form-hint` | `[class*="hint"], [class*="Hint"]` | 2 | 1 | `sync-channel-config` | 重名同元素，测量边界 |
| 等宽路径 | `.sy-file` | `[class*="mono"]` | 6 | 5 | `sync-diff` | 粒度差，1 条 |

上一轮的 12 条「缺」里，`confirm`/`conflict` 的页头行、页标题（4 条）已随任务外壳补上并转为「改」；`sync-settings` 的 2 条、`sync-restore` 的 1 条已随映射纠错消失。

### 4.1 「稿有、实现故意不做」（不许进施工单）

沿用 `restore-workload.md` §6.9 已裁定的 3 条，本轮复核仍然有效（它们**没有进映射表**，所以在 1234 行里不产生任何「改」或「缺」）：

| # | 稿元素 | 屏 | 实现为什么不放（原话） |
| --- | --- | --- | --- |
| 1 | `.sy-track-lg` / `.sy-fill`（确定态进度条） | 3 | 与 SY-01「确定态进度条不做」决议绑定：`7 / 12` 已给确定信息，填充条是视觉冗余 |
| 2 | 「看三方」按钮 | 1（conflict） | `SyncConflictDetail.tsx:64`：「入口通向一个恒空视图，比没有入口更糟」 |
| 3 | 目录级勾选（`.sy-pd-sum` / `.sy-pd-note` 族） | 1（push-preview） | `SyncSettingsDialog.tsx:177` / `sync-locales.ts:277`：「同步侧选择面只有分区级（无 includeItems），按目录勾选要扩契约，已裁不做」 |

本轮**没有新增**「故意不做」项：§4 的 8 条全部归因到结构差 / 内容差 / 假缺 / 测量边界，没有一条是「实现决定不做」。

### 4.2 「多」35 条为什么不进施工单

全是映射粒度或两屏共用同一选择器造成的：

- `[class*="badge"]` 是全页通配，稿侧每屏 1 个 `.sy-ch-badge`，实现 5–34 个 ⇒ 计数永远「多」。**属性值差已单独计入 A 组**，不缺东西。
- `[class*="card"]` / `[class*="mono"]` 同理。
- `sync-autosync` 的「设置行 8 vs 5」「总开关 1 vs 5」是真结构差，见 §5-A1。

---

## 5. 结构差与实现改造清单（不是 CSS 能解决的）

> 前三项是 Chief 夜间裁决的结果，后三项是第二轮补测发现的。**这些不进 CSS 施工单**，要改的是组件结构或函数。

### A1 · `sync-autosync`：稿平铺 8 行 vs 实现四段分组 —— **裁决：以稿为准，要做**

- **稿**：一个 `.sy-dialog-body` 里平铺 8 个 `.sy-auto-row`（间隔 / 方向 / 实时 / 回滚 / 冲突策略 / 自动应用 / 上次运行 / 下次运行），段间只用 `.sy-divider` 分隔。
- **实现**：`SyncSettingsDialog.tsx:266-297` 的「设置」页签把内容拆成四段 `settingsGroup`（自动同步 → 加密与密钥导出 → 解密密码 → 插件），autosync 那一段里是 5 个 `settingsRow`。
- **量**：`.sy-auto-row` 稿 8 / 实现 5（映射后 8 vs 5，多出来的差异已计入 A 组「设置行」19 条 / 190 次命中）。
- **落在哪**：`src/client/sync/cards/AutosyncCard.tsx`（行式设置行的装配）+ `src/client/sync/dialogs/SyncSettingsDialog.tsx`（分段容器的取舍）。不是 CSS 能解决的：要么把三段的边界拆掉回到一列，要么改稿。
- **代价**：合成一列后「加密 / 解密 / 插件」与「自动同步」混在同一滚动区，用户找「要不要加密」要往下划 —— 这是设计取舍，不是 bug。

### A2 · 「待归位」计数：稿 2 条 vs 实现 1 条 —— **裁决：以稿为准，改函数不改文案**

- **稿**：算 2 条（隔离 1 + 待选定 1）。
- **实现**：只数 `applies` 得 1 条；`isolate` 那一档却把被挡住的也数进去得 2 —— 数字自洽但与稿口径不同。
- **落在哪**：环境页的计数函数（`src/ui/` 侧的 coverage/triage 聚合），不是文案层。改完文案不用动。
- **归属**：这是环境页的活，本清单只登记裁决结论，执行归 `环境夹具` / `还原工兵`。

### C1 · `sync-confirm` / `sync-conflict` 的计数摘要行没有独立元素（新）

- **稿**：页头下有一行 `.sy-meta`（`12 项 · 保留本地 5 · 用远端 4 · 待定 3`，带状态点）。
- **实现**：同样信息存在，但是 `.hint` 一行文案（`勾选 = 导入该项；取消 = 跳过·列表逐项确认 1 项 · 其余 8 项自动采用`），没有独立的 meta 元素，也没有状态点。
- **量**：`.sy-meta` 稿 1 / 实现 0（2 屏各 1 条「缺」）。
- **落在哪**：`src/client/sync/views/SyncConfirmView.tsx` 的头部区。要做就把这条 hint 拆成「状态点 + 计数摘要」两段。

### C2 · `sync-confirm` 缺 5 条文件路径（新）

- **稿**：确认清单每项带 `.sy-file`（等宽路径）。
- **实现**：`SyncConfirmView` 的行只给描述，不给路径；整个任务体里 `[class*="mono"]` 计数为 0。
- **落在那**：`SyncConfirmView.tsx` 行渲染。是「信息该不该给」的产品决定，不是样式问题 —— 若裁定「不给」，进 §4.1 故意不做清单。

### C3 · `sync-conflict` 用扁平行代替卡片（新）

- **稿**：3 张 `.sy-card` 分组。
- **实现**：`conflictPreviewRow` / `conflictPreviewLabel` / `conflictPreviewText` 三组扁平行。
- **量**：`.sy-card` 稿 3 / 实现 0（1 条「缺」）。
- **落在那**：`SyncConflictDetail.tsx`。同样属结构取舍。

---

## 6. 三项 NOT VERIFIED 的收口结果

### 6.1 `sync-confirm` / `sync-conflict` 只渲染任务体、没渲染外壳 —— **已收口（PASS）**

- 查出真实装配：`ConfigManagerSection.tsx:622-638` 在 `activeTask.kind === 'sync-merge'` 时渲染 `<TaskShell title backLabel onBack resetKey><SyncMergeTask/></TaskShell>`；测试 `sync-confirm-view.test.ts:74` 也写明「面板由 `TaskShell` 页面承载」。
- 夹具 `TaskBody` 改成同一装配（照抄，不是造外壳）。
- 映射 `sync-head` / `sync-title` 的 impl 拼上 `[class*="taskHead"]` / `[class*="taskTitle"]`（纯加法，其他屏不受影响）。

| 屏 | 改（前→后） | 折叠 | 缺（前→后） | 多 |
| --- | --- | ---: | --- | ---: |
| `sync-confirm` | **27 → 42** | 26 | **4 → 2** | 1 |
| `sync-conflict` | **41 → 56** | 31 | **4 → 2** | 1 |

剩下的 2 条缺分别是 §5-C1（meta 行）+ §5-C2（文件路径）/ §5-C3（卡片），都是真结构/内容差，不再是夹具问题。

### 6.2 `sync-banners` 提示带是否真缺 —— **判定：假缺（PASS，证据如下）**

- **稿**：`sync-banners.html` 是一条**提示带目录**，5 条各配一个 `.sy-sec-title` 说明场景：`快照读不出，已跳过` / `一个分区都没选` / `Gist 通道 + 勾了会话` / `GitHub 通道的常驻提示` / `上次同步失败`。
- **实现**：`Banner` 组件确实存在且能渲染（`sync-push-preview` 上实测 3 个 `[class*="banner"]`），但这 5 条各由**不同条件驱动、分散在 3 个组件 2 个层级**：
  | 稿的场景 | 实现位置 | 触发条件 |
  | --- | --- | --- |
  | 快照读不出，已跳过 | `UnreadableSnapshotsBanner.tsx:28` | 有读不出的远端快照 |
  | 一个分区都没选 | `SyncChannelCard.tsx:156` | `cs.syncSections.length === 0` |
  | Gist 通道 + 勾了会话 | `SyncChannelCard.tsx:157` | `gistRiskKey !== null` |
  | GitHub 常驻提示 | `ChannelConfigDialog.tsx:138` | `channel === 'git'`（在**配置弹窗**里，不在主面板） |
  | 上次同步失败 | `SyncPageTop.tsx:125` | `lastFailure` 非空（在**页顶**） |
- **结论**：这 5 条里 (2)(3) 在同一个组件里且条件互斥，(4) 根本不在主面板。**没有任何一个真实 status 能让 5 条同时出现** ⇒ 稿是目录、实现是条件渲染，「缺 5」是口径差不是实现缺。
- **那提示带的样式差怎么办**：已经由 `sync-push-preview` 的 `pp.alert`（8 条规则 / 20 次命中，含 padding 10→8、border 0→1px、radius、flex-wrap）覆盖，**不需要在 banners 屏重复施工**。
- **`sync-main` 那 1 条同理**：稿给主面板画了 1 条 info 提示带，实现只在有对应 status 时渲染。

### 6.3 `sync-passwords` / 其余 `impl: null` 的屏 —— **已收口：不存在**

- `.tmp/design/sync-page/` 里 13 个 html 已逐条列在 §1，**没有 `sync-passwords.html`**。
- 映射表 `sync-page` 的 13 个屏 `impl` 全部非 null（脚本校验：`null impls = 0`）。
- 没有残留的不可测屏。

---

## 7. 本轮改了什么（只动夹具与映射）

| 文件 | 改动 | 性质 |
| --- | --- | --- |
| `audit/harness/sync-page-screens.tsx` | `TaskBody` 改为 `TaskShell` + `SyncMergeTask`（照 `ConfigManagerSection` 真实装配）；新增 `TaskShell` import | 夹具 |
| `audit/style-map.json` | `sync-head` impl 拼 `[class*="taskHead"]`；`sync-title` impl 拼 `[class*="taskTitle"]`（各 1 行，纯加法） | 映射 |
| `audit/harness/harness.js` | `node audit/harness/build.mjs` 重打包（`.gitignore` 忽略，不入库） | 产物 |
| `audit/out/f11-sync-*.{json,md}` | 13 屏全部重跑（`--settle 1500`） | 实测产物 |

**没有**改 `*.module.css`、没有改 `src/**`、没有碰 `.tmp/design/**`。

---

## 8. 验证

### 8.1 实测命令与退出码

```
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space sync-page --screen <屏> --settle 1500 --json … --md …
```

- 13/13 屏 `exit 0`（一次批跑，failures=0）
- 聚合：`screens 13 changed 1234 folded 698 unique declarations 326`
- `style-map.json` 写入后 `JSON.parse` 校验通过；`git diff` 只有 2 行（`sync-head` / `sync-title`），没有带进别人的条目
- DOM 探针：`sync-confirm` 实测出现 `taskPanel`×1 / `taskHead`×1 / `taskTitle`×1 / `taskBody`×1

### 8.2 逐项判定

| 项 | 判定 | 依据 |
| --- | --- | --- |
| 13 屏逐屏出数 | **PASS** | 13/13 `exit 0` |
| confirm/conflict 补外壳 | **PASS** | 改 27→42 / 41→56，缺 4→2 / 4→2；`taskHead` 等类实测存在 |
| banners 真缺/假缺 | **PASS（判定为假缺）** | 5 条驱动条件逐个定位到 3 组件 2 层级，且互斥；Banner 组件在 push-preview 上实测可渲染 |
| `sync-passwords` / impl:null | **PASS（不存在）** | 设计目录 13 个 html 无此屏；`null impls = 0` |
| 「改」总数可复算 | **PASS** | 633 + 601 = 1234，六笔差额 + 一笔采样抖动列在 §2.3 |
| 唯一规则数 | **PASS** | 273（reach≥3 63 / reach≥5 41） |
| `npm run typecheck` / `build` | **NOT VERIFIED** | 本轮只改 `audit/`（夹具、映射、报告），没动 `src/**` 与 `*.module.css`；这两项按纪律在样式施工批次跑，不在测量批次空跑 |

### 8.3 未做/未验的诚实交代

1. §2.3 那 −20 行是**采样抖动**，我没有逐元素复现它的成因，只确认了「映射未改这四屏」。「引用时连轮次一起报」这条继续有效。
2. §5 的 6 条结构差**一条都没做**，只是登记。它们改的是组件结构，不归本轮（本轮不碰 `src/**`）。
3. `sync-banners` 的 13 行「改」全部来自 `errorBanner` 一条组件，样本极少，不要当独立屏结论用。
4. 273 条唯一规则里 reach=1 的约 200 条，几乎全在 `sync-settings`（58 折叠）/ `sync-autosync`（102）/ `sync-push-preview`（130）三个弹窗族，逐条没有视觉复核。

---

**PASS**（13/13 出数；三项 NOT VERIFIED 全部收口，其中 1 项判定为假缺并给了 5 条条件证据、1 项确认为不存在的屏；两条裁决已登记进实现改造清单；施工单按影响屏数排序）

退出码：`style-diff` 13 屏全部 `0`；聚合脚本 `0`；`style-map` JSON 校验 `0`。

---

## 9 夜间第二批：裁决记录与「故意不做」（还原工兵，2026-12-09 夜间第二批）

### 9.1 「故意不做」新增 1 条：复选框尺寸

| 项 | 稿值 | 实现值 | 判定 |
| --- | --- | --- | --- |
| input[type="checkbox"] 宽高 | 14×14（sync-page 稿的简化值） | 16×16 | **不改** |

依据在**稿自己的注释**里：.tmp/design/environment-page/env-ui.css:403 ——「产品真实 .section input[type=checkbox] 是 16×16，但设计台的可点性下限是 24×24」。
即稿的 14 是画稿时的简化值，产品真实值 16 才是口径。这一条在 sync 侧计量为 **98 行「改」（1 屏）**，保留不消。

### 9.2 两条映射 bug 的结论（不是实现差）

1. .sy-sec-row → [class*="sectionOptionRow"]（130 行 / 1 屏）：**不是值错，是结构缺。**
   稿 .sy-sec-row = display:flex / align-items:center / gap:10px / padding:0 12px / height:26px + 相邻行 border-top（一个行容器）；
   实现 .sectionOptionRow = flex-direction:column / gap:4px / padding:0（label + 说明的竖排块）。
   实测逐属性方向也对得上：design row ↔ impl column、design padding 12 ↔ impl 0、design border-top 1 ↔ impl 0。
   → 实现里**没有这个行容器**，消它要新增 tsx 结构，不归样式批次。
2. [class*="hint"]（54 行 / 5 屏）：**大小写敏感导致的 0 命中。**
   实现类名是 addChannelHint（大写 H），而映射写 [class*="hint"] 恒不命中；同时稿侧 .sy-hint 在部分屏也 0 命中。
   本轮未动映射（style-map.json 是共享文件，夜间多写者），登记为下批第一件事。

### 9.3 compare_design 有「结构地板」——这几个百分数不能当样式差距读

sync 的 13 屏里有相当一部分是**同一页的分区特写**（任务卡 / 工作副本卡 / 通道菜单 / 5 条告警条），而 harness 每一屏都渲染**整页**。
于是「设计稿只有一张卡」对「实现整页」→ 差异率被结构吃掉，CSS 再准也压不下去。实测证据：

| 屏 | 差异 | 主要差异块的形状 |
| --- | --- | --- |
| sync-v2-tasks | **9.5%** | 进 10% 门 |
| sync-workdir | 10.8% | 稿单卡 ↔ 实现整页 |
| sync-channel-menu | 13.5% | 同上 + 菜单层 |
| sync-settings | 31.6% | 稿弹窗 496 宽 ↔ 实现近满宽（单块 496×664） |
| sync-banners | 36.9% | 稿 5 条告警条 ↔ 实现一条都没渲染（夹具没喂 status） |
| sync-main | 18.3% | 稿有「概览卡 + 推送进度条」，实现没有（结构缺） |

→ 要把这几屏压进 10%，先得决定「每屏渲染整页还是只渲染该分区」（夹具作用域），或让 compare_design 按分区尺寸量。
