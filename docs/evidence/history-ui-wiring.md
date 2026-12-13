# 迁移历史接线台账（2026-12-08）

> **2026-12-12 复核**：本页是 2026-12-08 快照，其中部分条目已被后续 UI 重建修掉。**仍存在**的缺口与**已修**清单在 `docs/known-issues/known-gaps.md` 的 G-46–G-52 与复核说明。
>
> 作用域：`src/client/history/HistoryPanel.tsx`（正文）+ `src/client/history/history-api.ts`（类型化 fetch）+ `src/client/history/history-locales.ts`（文案命名空间）+ `src/ui/history-model.ts`（纯渲染模型）+ `src/core/migration-history.ts`（存储/查询/导出）+ `src/routes/history.ts`（3 条端点）+ 壳层装配（`activeTask.kind === 'history'`）。
> 目的：回答「迁移历史面板上每一个能点的东西，点下去接了什��；哪些定义出来的能力到不了界面」。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读；**未运行 `npm test` / `npm run build`**；**未在真机上逐个点击**（§6 给复验口径）。
> 证据口径：每条带 `路径:行号`。行号 = 2026-12-08 工作副本（快照 `refs/agent-checkpoints/20261208-005028-ckpt`）。复验按符号名 grep。
> **命名提醒**：界面标题是「迁移历史」（`task.title.history`，`src/client/locales/sessions.ts:16`），不是「历史记录」。本节以下统一用「迁移历史」，并在 §7.1 把命名分歧单列。

---

## 0 结论

**面板 = 统计徽章行 + 条件损坏横幅 + 条件自动清理卡 + 过滤/导出卡 + 列表卡；可点项 10 个，10 个都接了真实端点，但其中 1 个点了什么也不产出（A1）。**

缺口集中在**「后端全有、前端没接」**：

| 类 | 数量 | 形态 |
| --- | --- | --- |
| A | 8 | 端点字段/查询参数/枚举定义了，界面零控件或零渲染（A1–A8） |
| B | 3 | 注释漂移 / 死字段 / 语义折叠（B1–B3） |
| C | 2 | 设计边界，需用户点头（C1–C2） |

最严重两条：

1. **A1「导出 JSON」点了拿不到任何东西** —— `handleExport('json')` 拿到 `{ok,generatedAt,text}` 后既不下载也不展示，只弹「已导出」toast（`HistoryPanel.tsx:142-156`）。
2. **A2 面板读全量** —— `historyApi.list()` 不带任何参数；同一端点首页调 `list({limit:100})`。路由注释实测「2360 条冷启动含回传 9.7 s」（`src/routes/history.ts:50-52`），所以历史面板首屏就是那 9.7 s。

---

## 1 层级与关系

### 1.1 挂载链

| 层 | 内容 | 证据 |
| --- | --- | --- |
| 壳 | `activeTask.kind === 'history'` → `<HistoryPanel historyApi t={historyT}/>` | `src/client/ConfigManagerSection.tsx:692` |
| TaskShell | 标题 `task.title.history` =「迁移历史」；`escToClose = true`；`resetKey = 'history'` | `:622`、`:626`、`:628` |
| 正文根节点 | `.viewBody`（**与活动面板的 `.runsCenter` 不同**，见交叉页台账） | `HistoryPanel.tsx:164`、`:221`、`:256` |
| 数据入口 | `HistoryApi`（注入单例，构造时拿 `t: UiT`） | `history-api.ts:82-86` |

### 1.2 正文区块树

| # | 区块 | 内容 | 何时出现 | 证据 |
| --- | --- | --- | --- | --- |
| 0 | 统计徽章行 `.statRow` | 全部 / 成功 / 失败 / 跳过 四枚 Badge | 恒在 | `HistoryPanel.tsx:258-263` |
| 1 | 损坏横幅 `Banner kind="warn"` | 结论句 + 计数 Badge（**不列文件名**） | `corrupted.length > 0` | `:266-273` |
| 2 | 自动清理卡 `.historyTightCard` | 标签 + 上限下拉 + 现状 Badge + 「立即清理」 | `retention !== null` | `:278-302` |
| 3 | 过滤/导出卡 `.historyTightCard` | 行 1：kind/result/recent 三下拉 + 搜索框；行 2：刷新 / 导出 JSON / 导出 Markdown | 恒在 | `:305-371` |
| 4 | 列表卡 `Card` | 按 kind 分组；组头 = 类型 Badge + 计数；行 = 元信息行 + 摘要行 | `filtered.length > 0` | `:376-400`、`:403-422` |
| 5 | 空态 `Empty` | 「暂无迁移历史记录」 | `filtered.length === 0` | `:374-375` + `:375` |

### 1.3 行结构（`.historyRow`，两行式）

| 行 | 内容 | 证据 |
| --- | --- | --- |
| 元信息行 | 本地紧凑时间（悬停给完整本地时间）· 结果 Badge · 分区列表（最多 3 个，其余折 `+N`） | `:414-418`；`src/ui/history-model.ts:196-200`；`src/client/sync/history-model.ts`（`formatDateTime` / `formatDateTimeFull`，与同步历史共用时间观感） |
| 摘要行 | `summary` + （有则）`— error`，渲染前过 `redact()` | `:409`、`:419` |

---

## 2 功能入口（2 条，比活动少一条）

| # | 入口 | 行为 | 证据 |
| --- | --- | --- | --- |
| E1 | 导航条右侧「历史」图标（`HistoryIcon`，任何页面可见） | `openTask('history')` | `ConfigManagerSection.tsx:561-566` |
| E2 | 命令面板 `history.open` | `openTask('history')` | `:440`；`src/ui/commands.ts:162` |

**不存在第三条**：`ConfigManagerSection.tsx:679` 的注释写「首页的『迁移历史』按钮 = 本视图」，但 `src/client/home/HomePanel.tsx` 全文没有 `openTask('history')`（只有 `overview.activity.openMerge` 一条行内动作，`:634`）。→ 注释与实现相反（B1），且首页「最近活动」卡（消费同一份历史数据）**点不进**完整历史（A8 关联）。

---

## 3 每个按钮与交互元素的行为

### 3.1 自动清理卡（2 个控件，写路径）

| 控件 | 出现条件 | 点了做什么 | 端点 | 证据 |
| --- | --- | --- | --- | --- |
| 保留上限下拉 | `retention !== null` | **立刻** `applyRetention(Number(next))`：先存策略，再立即清理一次 | `POST /history/retention` | `:284-288`、`:111-131`；`history-api.ts:122-124`；`src/routes/history.ts:111-130` |
| 「立即清理」/「清理中…」 | 同上 | 用**当前**上限再跑一遍同一个 `applyRetention` | 同上 | `:293-299` |

- 两者调的是同一个函数，参数相同 → 「改下拉」与「点清理」在效果上重合（C2）。
- 清理只在 `saved.removed > 0` 时 `load(true)` 静默刷新列表（`:126`）。
- 只在 `maxEntries > 0 && total > maxEntries` 时现状 Badge 转 warn（`:289`）。

### 3.2 过滤/导出卡（7 个控件）

| 控件 | 行为 | 触发什么 | 证据 |
| --- | --- | --- | --- |
| 操作类型下拉 | `setFilter({kind})`；选项 = **当前数据里真实出现过的** kind（并强制并入当前选中值） | 纯前端过滤 | `:309-317`、`:241`；`history-model.ts:92-100` |
| 结果下拉 | `setFilter({result})` | 纯前端过滤 | `:318-325`、`:242` |
| 最近 N 条下拉 | `0` / `50` / `200` | 纯前端截断（**在文本过滤之前**） | `:326-335`、`:233-235` |
| 搜索框（`type=search`） | `setFilter({query})`；匹配 `kind` / `summary` / `error` / `sections`，大小写不敏感 | 纯前端过滤 | `:336-346`；`history-model.ts:176-185` |
| 「刷新」 | `load(true)` = **quiet 刷新**：不复位状态、不闪骨架；失败只 toast、不清列表 | `GET /history` | `:349-355`、`:78-95` |
| 「导出 JSON」 | `handleExport('json')` | `GET /history/export?format=json` → **返回值被丢弃** | `:356-362`、`:142-156` |
| 「导出 Markdown」 | `handleExport('markdown')` | `GET /history/export?format=markdown` → blob → `<a download="migration-history.md">` | `:363-369`；`history-api.ts:138-159` |

导出按钮在 `summary.total === 0`（= **过滤后**为空）或已有导出在飞时禁用（`:358`、`:365`）。

### 3.3 列表行

**行不可点。** 没有展开、没有详情、没有复制、没有删除。`HistoryRow` 只渲两行文本（`:403-422`）。

### 3.4 面板级交互

| 元素 | 行为 | 证据 |
| --- | --- | --- |
| 「← 返回{page}」/ `Esc` | `closeTask()`，三页同款 | `TaskShell.tsx:74-79`、`:66-72` |

---

## 4 触发条件与状态变化

### 4.1 加载链（两条独立请求）

| 请求 | 失败后果 | 证据 |
| --- | --- | --- |
| `list()` | `status='error'` → 整页 `ErrorBanner` + 重试 | `:78-95`、`:219-226` |
| `getRetention()` | **静默吞掉**（`catch {}`）→ 自动清理卡整块消失，页面上没有任何提示 | `:100-105` |

两条都在同一个 `useEffect` 里发起，依赖只有 `[historyApi]`（`:133-136`）。

### 4.2 首屏骨架刻意「照抄真实页几何」

| 事实 | 证据 |
| --- | --- |
| 骨架 = 徽章行（4 条）+ 清理卡（标签/下拉/徽章/按钮四条）+ 过滤卡（3 控件 + 搜索）+ 列表卡（组头 + 5 行两行式） | `:158-217` |
| 理由（2026-11-14 用户反馈）：旧骨架是 3 列表格，真实页却是「徽章行 + 两控卡 + 两行式行卡」，两套几何 → 数据到货整页重排 | `:159-161` |

### 4.3 过滤链顺序（刻意的）

```text
entries → filterByKindResult → applyRecent(若 >0) → filterByText → summarize → groupByKind
```

`:233-237`。注释解释 recent 必须在文本过滤之前，否则「最近 N 条」语义会被命中数影响（`:229-232`）。

### 4.4 下拉选项的动态来源

| 下拉 | 选项来源 | 空数据时 |
| --- | --- | --- |
| kind | `collectHistoryKinds(entries, 当前选中值)` — 只列**真实出现过**的（17 类枚举里大多永不出现） | 只剩「全部」 |
| result | `collectHistoryResults(entries, 当前选中值)` | 同上 |
| 保留上限 | 硬编码 `[0,500,1000,5000,10000]` + （若不在预设里）当前真实值 | — |

证据：`:239-253`；`history-model.ts:92-114`。

### 4.5 组内排序与分组顺序

- 分组顺序 = `HISTORY_KIND_OPTIONS` 固定顺序（`history-model.ts:157`），不是按数量或时间。
- 组内按 `at` 倒序（`:160`）。
- 空组不渲染（`:159`）。

---

## 5 跳转与返回

| 动作 | 结果 | 证据 |
| --- | --- | --- |
| `← 返回` / `Esc` | 回到 `origin` 页 | `ConfigManagerSection.tsx:505-509`、`:623` |
| 切页 | 面板收起、task 保留、切回原地恢复 | `:505` |
| 面板内跳转 | **零跳转**（无 `runStore.patch`、无 `openTask`、无外链） | 全文 |
| 无**行级**跳转 | 行不可点 → 看不到「这条历史对应的产物/快照/会话」 | §3.3 |

→ 迁移历史是**只读终点视图**：能筛、能导、能清，不能去任何别处。

---

## 6 已接线 / 未接线 / 异常 / 待确认

### A 类：能力到不了

| # | 事实 | 证据 | 影响 |
| --- | --- | --- | --- |
| **A1** | **「导出 JSON」点了没有任何产出**：`exportReport('json')` 拿到 `{ok,generatedAt,text}`，`handleExport` 不读返回值、不建 blob、不展示 → 只有一条「已导出」toast | `HistoryPanel.tsx:142-156`；`history-api.ts:160`、`:73-77`；`src/routes/history.ts:80-82` | 用户以为导出了文件，磁盘上什么都没有。**本页唯一真实的「点了没结果」** |
| **A2** | 面板读**全量**：`historyApi.list()` 零参数；同一端点首页传 `{limit:100}` | `HistoryPanel.tsx:82`；`src/client/home/HomePanel.tsx:66`、`:226` | 路由注释实测「2360 条冷启动含回传 9.7 s」→ 历史面板首屏就是那 9.7 s（`src/routes/history.ts:50-52`） |
| **A3** | `total` / `scanned` / `limit` 三个字段服务端算了、回了，**UI 零渲染**（`history-api.ts:42-47` 注释明写「用于『仅显示最近 N 条』提示」，该提示不存在） | `HistoryPanel.tsx` 全文无这三个字段 | 「窗口 ≠ 全量」这个事实到不了界面 |
| **A4** | 服务端支持 `?from=&to=&sections=`（时间范围 + 分区过滤），`HistoryFilter` 只有 kind/result/recent/query → **界面无时间范围/分区控件** | `src/core/migration-history.ts:605-618`、`:537-551`；`history-model.ts:41-47` | 「只看昨天」「只看 sessions 分区」只能靠文本搜索近似 |
| **A5** | `filterToQuery()` 只被自己的单测调用，**零生产调用方** | `history-model.ts:50-55`；`src/ui/history-model.test.ts:123-125` | 死代码；同时坐实「前端收敛、后端 query 白做」 |
| **A6** | 导出的参数只带 `kind` / `result`，**不带 recent / query** → 屏幕上是「最近 50 条 + 搜索词命中的 3 条」，导出的是 kind/result 过滤后的**全集** | `HistoryPanel.tsx:145-148`；`history-api.ts:130-137` | 导出内容 ≠ 用户看到的清单 |
| **A7** | 保留上限下拉用硬编码预设，**忽略** `allowedMin`（0）/ `allowedMax`（100000）；`defaultMaxEntries` 零消费（`history-api.ts:57` 注释写「UI『恢复默认』用」，但**没有该控件**） | `HistoryPanel.tsx:246-253`；`src/core/migration-history.ts:44-45`；`history-api.ts:57` | 无「恢复默认」；未来宿主收窄区间时下拉会给出会被 400 拒掉的档位 |
| **A8** | `corrupted` 只渲染**计数**，不列文件名，也没有「清理损坏条目」动作 | `HistoryPanel.tsx:266-273`；`history-api.ts:41` | 用户知道有坏文件，但不知道是哪些、也没法处理 |

### B 类：注释漂移 / 死字段 / 语义折叠

| # | 事实 | 证据 |
| --- | --- | --- |
| **B1** | `ConfigManagerSection.tsx:679` 注释声称「首页的『迁移历史』按钮 = 本视图」→ 该按钮不存在 | `:679` vs `src/client/home/HomePanel.tsx` 全文 |
| **B2** | `history-model.ts:85` 注释写「全量枚举 14 类」，`HISTORY_KIND_OPTIONS` 实际 **17** 项（`MIGRATION_KINDS` 也是 17） | `history-model.ts:30-35`、`:85`；`migration-history.ts:71-76` |
| **B3** | `summarize()` 把 `pending` 折进 **skipped** 桶（`else` 分支）→ 「跳过」徽章数含 `pending`；而 `resultBadgeKind()` 又给 `pending` 琥珀色（不红不绿）。同一个 `pending` 在统计里算跳过、在行徽章里是告警 | `history-model.ts:133-143`、`:15-20` |

### C 类：设计边界（需用户点头）

| # | 事实 | 备注 |
| --- | --- | --- |
| **C1** | `list()` 一次性全量、前端过滤（不做服务端分页/窗口） | `history-model.ts:57-65` 承认这是现状并给出「后续可无缝切回 `filterToQuery`」的路径 |
| **C2** | 改上限下拉 = 立刻保存 + 立刻清理；「立即清理」再跑一遍同一调用 | 语义重叠，用户可能以为下拉只是选值 |

### 待确认（UNVERIFIED）

| # | 问题 | 怎么验 |
| --- | --- | --- |
| U1 | 长列表（>500 行）是否有明显卡顿 —— 无虚拟滚动，全靠 `.taskBody` 整页滚 | 造 2000 条历史，开面板测滚动 FPS |
| U2 | 行 key = `e.at + e.kind`，同毫秒同 kind 的两条会撞 key | `HistoryPanel.tsx:395`；看 `makeHistoryFilename` 的毫秒精度（`migration-history.ts:395`） |
| U3 | `history.retention.units` 的 zh/en 文案与 `0 = 不限制` 是否成对齐全 | 逐键 grep `src/client/locales/*.ts` |
| U4 | 服务端 `stats` 字段（`summarizeHistory`）是否真的零消费 | grep `\.stats` in `src/client` |

### 复验口径

```powershell
# A1：JSON 导出返回值是否仍被丢弃
Select-String -Path src/client/history/HistoryPanel.tsx -Pattern "exportReport|handleExport"
# A2：list() 是否仍无参数
Select-String -Path src/client/history/HistoryPanel.tsx -Pattern "historyApi.list"
# A3/A7：死字段
Select-String -Path src/client/history/HistoryPanel.tsx -Pattern "scanned|defaultMaxEntries|allowedMax"
# A5：filterToQuery 的生产调用方（应只有测试）
Select-String -Path src -Pattern "filterToQuery" -Recurse
```

---

## 7 必要的页面间流程

### 7.1 命名分歧（与活动页合并处理）

| 界面位置 | 文案 | 数据源 |
| --- | --- | --- |
| 导航图标 tooltip/label | `task.title.history` = 「迁移历史」 | —— |
| 面板标题（TaskShell） | 同上 | —— |
| 首页卡片 | `overview.activity.title` = 「最近活动」 | **同一份** migration history，`limit:100` |
| 用户口头 | 「历史记录」 | —— |

→ 三处文案 = 两个词（迁移历史 / 最近活动），用户嘴里是第三个（历史记录）。Mockup 需定一套。

### 7.2 首页「最近活动」→ 完整历史（当前不存在，PROPOSED）

- 首页那张卡消费的就是 `historyApi.list({limit:100})`（`HomePanel.tsx:226`），渲染 `overviewActivity(..., 30)`（`:391`）。
- 卡上没有「查看全部」，`ConfigManagerSection.tsx:679` 的注释是假事实（B1）。
- PROPOSED：卡标题行右侧给「查看全部」→ `openTask('history')`。成本 1 个按钮，补上「最近活动」与「完整历史」之间唯一的断链。

### 7.3 迁移历史 ← 各写操作（数据流，非 UI 跳转）

历史条目由宿主的 `tryAppendHistory` 在写路径末尾追加，来源至少 5 组：

| 来源 | 证据 |
| --- | --- |
| 导入 `execute` | `src/routes/import.ts:341-352` |
| 快照恢复 / 删除 | `src/routes/snapshots.ts:152`、`:237` |
| 档案 6 个写操作（启动/选择/复制/改名/删除/停止） | `src/routes/profiles.ts:105`、`:136`、`:175`、`:195`、`:217`、`:243` |
| 同步 apply / 自动同步 | `src/routes/sync.ts:1124`、`:1400` |
| 回收 / 备份 | `src/routes/backup.ts:57`（目录注入）+ 相应写路径 |

→ **属性**：历史是**只写不读回源**的审计流。所以 P1 的「从历史跳回对应产物/快照」在当前数据模型下**做不到**（历史条目没有指向源对象的 id）。记为 PROPOSED 前置条件：需要先在 `MigrationHistoryEntry` 增加源引用字段。

### 7.4 自动清理 ↔ 磁盘占用

- 策略存 `ui-prefs.json` 的 `historyRetentionMaxEntries`（缺省 1000，0 = 不限制），宿主在**每次写历史后**按该值节流清理最旧条目（`src/routes/history.ts:88-91`）。
- 面板 POST 时**先落策略再清理**（清理失败也要让新策略生效），`journaled: false`（删历史不写审计条目）→ 所以「清理」这个动作本身**不会**出现在历史列表里（`src/routes/history.ts:110-130`）。
