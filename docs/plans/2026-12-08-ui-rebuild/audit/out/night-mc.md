# night-mc · market-chat 4 屏夹具与测量

作者：首页夹具（只造夹具与测量，不改任何 CSS、不改 `src/**`）
时间：2026-12-09 夜 第三轮
数据：`audit/out/style-diff-mc-<屏>.{json,md}`

本轮按指派**只做 4 屏、只建测量、不出施工单**。

---

## 0 结论摘要

| 屏 | 渲染 | 改 | 折叠 | 缺 / 多 |
| --- | --- | --- | --- | --- |
| `market-browse` | ✅ | **379** | 86 | 0 / 1 |
| `market-myconfigs` | ✅ | **330** | 78 | 1 / 0 |
| `market-detail`（导入复核） | ❌ `impl: null` | — | — | — |
| `chat-entry` | ❌ `impl: null` | — | — | — |
| **合计（2 屏可测）** | 2 / 4 | **709** | **164** | 1 / 1 |

**徽章一组吃掉 474 / 709 行（67%）**：`market-browse` 246、`market-myconfigs` 228。
这与 `还原工兵` 在 sync 页量到的结论一致 —— 稿的 `.mc-badge` 是纯文本，实现的 `.badge` 是药丸。
Chief 已裁「走同步页作用域类」，**这条对 market 同样成立，且收益比 sync 更大（474 行 / 2 屏）**。

第 4 屏我选的是 **`market-myconfigs`（我的配置）**，理由见 §5。

---

## 1 为什么只有 2 屏能测（逐条原因，不硬凑）

### `market-detail`（条目详情 · 导入复核）—— `impl: null`

`MarketImportReview` 已经渲染器建好、fixture 按稿反推，但组件在挂载期抛 `TypeError`,
页面空白（`#root` 无子节点、`pageerror` ≥1 条）。这是**夹具形状没对齐**，不是设计问题：

```
① 缺 plan.pathMappings → TypeError: Cannot read properties of undefined (reading 'length')
   （MarketImportReview.tsx:261 读 plan.pathMappings.length）
   补 pathMappings: [] 后 →
② TypeError: Cannot read properties of undefined (reading 'replace')
   给 items 补 label / unitId 仍复现；栈只到组件本身，未定位到具体调用点
```

没有继续硬猜字段：再猜下去就是「为了让数字出来而调夹具」，违反纪律。
**下一步**（给后续接手的人）：从 `marketUnitIndex(plan, selection)` 与 `unitLabel()` 的入参逐字段核对
（`src/ui/import/market-import.ts`），特别是 `selection` 的 `sections/excluded` 与 plan item 的 `unitId` 语义。

### `chat-entry`（用户消息 · 回退入口）—— `impl: null`

`ChatEntryNodeView` 渲染成功但输出为空（无 `pageerror`）。试过两种节点形状：`{text}` 与
`{role,content,time,location:{kind:'turn',turn:{index,status:'closed'}}}`，都是空。
判据：该组件是**宿主 `conversation.chat.node` 槽位渲染器**，`ChatEntryViewProps = PropsRuntime<…>`
从宿主 Slots 映射出 `node / renderMessageImages / renderFactorySlot` 等字段，且「回滚点开关关闭时不得接管 user cell」——
没有宿主上下文与那个开关时它**按设计不渲染**。属夹具边界，不是实现差。

---

## 2 逐屏数字与组件聚合

### `market-browse`（M-1 default 态）

| 项 | 值 |
| --- | --- |
| 节点数（映射条目命中） | 24 |
| 改 / 折叠 | 379 / 86 |
| 缺 / 多 | 0 / 1（条目描述 稿 4 实 5，稿只画了 4 条描述） |

改行最多的组件：**徽章 246** / 分段切换 36 / 筛选下拉 36 / 搜索框 17 / 条目头 15 / 条目行 15 / 条目元信息 12

### `market-myconfigs`（M-3 list 态）

| 项 | 值 |
| --- | --- |
| 节点数 | 24 |
| 改 / 折叠 | 330 / 78 |
| 缺 / 多 | 1 / 0（徽章 稿 27 实 25） |

改行最多的组件：**徽章 228** / 分段切换 36 / 卡容器 26 / 登录卡 9 / 上传卡 9 / 条目行 8

---

## 3 上一版夹具错在哪（两处，都是我自己的错）

1. **`market-browse` 恒为空（「共 0 个条目」）**。两个原因叠加：
   - 条目用了 `badges: [...]`，而 `MarketListItem` 真实字段是 `cacheState: 'cached'|'fresh'|'none'` + `categories` + `sections`；
   - **`api.status()` / `api.refresh()` 没给**：启动序列（`MarketPanel.tsx:286`）是
     `status()` → `bootAutoRefreshed !== true` 才 `refresh()` + `browse()`。`status` 落到 Proxy 兜底的
     `null` ⇒ 整个拉取分支被跳过。**这条最像「实现没渲染」，其实是夹具缺两个方法。**
2. **`market-myconfigs` 恒显示「使用 GitHub 登录」**。数据入口是 `meStatus()` / `meItems()`（`MyConfigsApi`），
   不是 `browse` / `list`。改成 `meStatus → {loggedIn:true, login}` + `meItems → {items:[…]}` 后正常。

---

## 4 复核页与导入页：是不是同一套样式与组件（用重叠率说话）

拿 `ImportWizardView.tsx`（导入页 6 态的实现）与 `MarketImportReview.tsx`（市场复核页）做两维对照：

| 维度 | 结果 |
| --- | --- |
| **共用 UI 原语** | `ContentPicker` / `Stepper` / `Badge` / `Banner` / `Button` / `Card` / `SectionTitle` / `Select` —— **8 个同类原语全部共用** |
| **CSS 类重叠** | 导入页 16 个 `css.*` 类、复核页 10 个，**共用 6 个**（`groupLabel` / `hint` / `statRow` / `statusSpacer` / `actionRow` / `wizardStepperRow`），Jaccard **0.30** |

**结论一句话**：**是同一套组件与视觉原语（8 个原语全共用、含内容选择器与步骤条），但不是同一套页面样式
—— 页面级类只重合 30%，复核页是独立装配，一致性靠共享原语而非共享类**。

推论（给样式施工的人）：复核页的样式差**不能**指望「改导入页就顺带修好」；
`卡片 / 徽章 / 步骤条` 这些原语级差异会同步受益，但 `mc-*` 页面级布局要在复核页自己的装配里处理。
另外，导入页 6 态里的「选择文件」「执行中」在复核页**没有对应步**（文件由市场下载、执行与确认同一动作），
`market-chat-screen-list.md` 的「偏离 2」已记这条，本轮实测复核页 5 步与稿一致。

---

## 5 第 4 屏为什么选 `market-myconfigs`

从剩余 8 屏（market-detail / market-upload / market-install / market-dialogs / market-browse-dark /
market-detail-dark / chat-rollback-diff / chat-rollback-preview / chat-rollback-preview-dark）里选它，理由三条：

1. **它是三条下游流的枢纽**：`MyConfigsWizard`（上传/更新）、`MyConfigsInstall`（装回本地）、`ConfirmDialog`（删除/免责）
   都是它的子流；改这一屏的容器与行结构，三屏同时受影响。
2. **它有 7 个状态，是全空间状态最多的屏**，状态层施工一定先碰它。
3. **它不是暗色变体**：暗色版（`*-dark.html`）是同一结构的配色副本，测量价值低，等深色规则一起做更省。

---

## 6 映射表改动（只追加）

新增空间 `market-chat` + 4 屏对照（2 屏 `impl: null` 并注明原因）+ **24 条组件**，全部带 `only` 白名单。
`market-browse` 与 `market-myconfigs` 共用 `mc.badge` / `mc.segItem` 两条。

`[class*=]` 前缀碰撞按老办法收窄：`marketItem` 系列加 `:not(...)` 排除 `marketItemMain/Head/Desc/Meta/List`，
`marketMyItem` 同样处理。

---

## 7 复跑命令

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs
node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space market-chat `
  --screens market-browse,market-myconfigs --settle 1500 `
  --json docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-mc.json `
  --md   docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-mc.md
```

`--settle 1500`：`MarketPanel` 的启动序列是两跳（`status` → `refresh` → `browse`），实测 900ms 时列表还是空态。

---

## 8 跳过清单

动手前后 `git status --porcelain`：`AGENTS.md` 与他人 `audit/out/` 下 100+ 个 sync/env 产物未提交，一律没碰。
本轮提交只含：`market-page-screens.tsx`、3 个新 `*.html`、`style-map.json`（只追加）、`style-diff-mc-*`、本文件。

---

## 9 判定

| 项 | 判定 | 证据 |
| --- | --- | --- |
| 4 屏里 2 屏 `rendered=true` / `改>0` / `errors=0` | **PASS** | browse 379、myconfigs 330，两屏 `pageerror` 0 |
| 另 2 屏按规则标 `impl: null` + 原因 | **PASS** | §1 给出具体 TypeError 与组件边界判据 |
| 复核页与导入页重叠率结论 | **PASS** | §4，8 原语共用 / CSS Jaccard 0.30 |
| 4 屏全部 `rendered=true` | **FAIL** | 2 / 4（market-detail、chat-entry） |
| typecheck / build | **NOT VERIFIED（无需跑）** | 本轮只改 `audit/harness` 与 `audit/style-map.json`，未碰 `src/**`；`build.mjs`（夹具打包）退出码 **0** |

实测退出码：`build.mjs` → `0`；`style-diff --screens market-browse,market-myconfigs` → `0`。
