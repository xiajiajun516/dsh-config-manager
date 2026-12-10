# `sync-confirm` 手风琴 + tag 结构方案（12.86%，差 2.86pp）

- 只出方案，不改代码。基线 `HEAD 3d7fac12`（文档）/ 夹具包 `01:12:07`
- 像素块级构成见 `night-sync-final.md` §3.5.1：`sy-conf-list` **7.57pp**（占屏 63.25%、块内残差 11.97%）是主块，其余四块合计 3.61 + 块外 1.68

---

## 0. 结论先行：**主块不是「缺手风琴」，是夹具只喂了一类分区**

实现**已经有**分组 + 折叠 + 组头：

- `SyncConfirmView.tsx:136` `groupSyncConfirmItems(displayItems)`；`:138` `const [collapsed, setCollapsed] = useState(...)`；`:331` `const open = collapsed[group.key] !== true`
- `src/ui/sync/sync-confirm-groups.ts:30` `export type SyncConfirmGroupKey = SectionId | 'danger' | 'unknown'` —— **分组键就是 `SectionId`（= `item.adapter`）**，本来就是按分区分的

而夹具的 11 项**全部 `adapter: 'settings'`**，所以 DOM 里只出**一组**「设置 11 项」；稿是**三组**（配置 3 / 插件 4 / 会话 2）。

⇒ 7.57pp 里最大的一块是**夹具数据单分区**造成的「1 组 ↔ 3 组」，不是渲染单元缺失。**先补夹具数据的收益比改代码大、风险为零。**

---

## 0.5 前提被证伪（本轮实测，**推翻上面那段**）

**「补夹具数据就能拆三组」不成立。** 依据是三行源码 + 一次 DOM 实证：

| 证据 | 内容 |
| --- | --- |
| `SyncConfirmView.tsx:128` | `const displayItems = useMemo(() => reviewItems(items), [items])` |
| `sync-view.ts:1148` | `reviewItems = items.filter((it) => isListedItem(it))` |
| `sync-view.ts:1143` | `isListedItem = CONFIRM_REVIEW_KINDS.has(it.kind) \|\| isToolchainChangeItem(it)` |

即：**只有「需人工决策」的 kind 才进列表**；`Update` / `Create` 这类默认自动采用的项**根本不渲染**（`SyncConfirmView.tsx:127` 的注释原话：「仅需人工决策的项进入确认列表；非决策项（Create/Update 等）默认自动采用，不逐项展示」）。

夹具的 9 项里只有 `c1` 是 `Conflict`，其余 8 条是 `Update` / `Create` ⇒ **只有 1 条进列表 ⇒ 只有 1 组**。DOM 实证（`sync-confirm.html`，包 `01:20:09`）：body 文本里**没有** `config/ui.json` / `sessions/2026-12-02-0905` / `wallpaper-engine`，只有「设置 11 项」那条内联冲突详情（11 = `config/settings.json` 里的 11 个键，来自 `c1.conflict`）。

**⇒ 改 `adapter` 不会多出组。** 要出 3 组，必须让三个分区各有 ≥1 条 **review-kind** 项 —— 那等于**伪造 3 条冲突/密钥缺失**，与稿画的「修改 / 新增行」不是同一件事。按本组纪律（不靠造假数据换像素），**不做**。

**真正的差是产品语义**：稿列**全量** 9 项（含「修改 / 新增」tag），实现只列**需决策**项。这是**结构/产品差**，需要用户点头（产品改成「列全量」）或改稿，不是夹具能修的。

**附带一层**：即便产品改成列全量，实现按 `SectionId` 分组（settings / ui / plugins / sessions）会出 **4 组**，而稿是按类分 **3 组**（ui 并入「配置」）⇒ 分组口径还差一层。

### 本轮补测（同一份包，`--settle 1600`）

| 屏 | 口径 | 值 |
| --- | --- | ---: |
| `sync-confirm` | 整槽位 562×664 | **12.86%** |
| `sync-confirm` | **清单区** `--clip .sy-conf-list`（562×420） | **14.09%** |
| `sync-conflict`（对照） | 整槽位 | **10.45%**（未变） |

---

## 1. 稿的形态取证（`sync-confirm.html`，`data-state=decide`，手测 DOM）

```
.sy-conf-list  grid / gap 8 / h 420 / rows 146.75 · 32.75 · 99.75
├ .sy-conf-group  147   「配置 3 项」
│   ├ .sy-conf-gh  31   pad 6px 10? → 实测 6px 12px / 12.5px / lh 18.75   ← 组头：分区名 + 计数
│   ├ .sy-conf-item 46  pad 7px 12px / 13px / lh 19.5   「config/settings.json · 冲突 · 看三方」
│   ├ .sy-conf-item 34  「config/ui.json · 修改」
│   └ .sy-conf-item 34  「config/cordis.patch.yml · 修改」
├ .sy-conf-group   33   「插件 4 项」  ← **折叠**：组头 31 在，4 个 item 高度全 0
└ .sy-conf-group  100   「会话 2 项」
    ├ .sy-conf-gh  31
    ├ .sy-conf-item 33
    └ .sy-conf-item 34
```

**要点**：

| 项 | 值 |
| --- | --- |
| 组数 | **3**（配置 / 插件 / 会话） |
| 组头 | **31 高**，`padding 6px 12px`，`12.5px / 18.75px`；内容 = **分区名 + 计数**（如「配置 3 项」） |
| 行高 | **34**（普通）/ **46**（冲突行，多一个「看三方」按钮） |
| 行内距 | `padding 7px 12px`，文字 `13px / 19.5px` |
| 行内 tag | **三种**：`冲突` / `修改` / `新增`（跟在路径后面的小徽章） |
| 折叠 | **有**：插件组只留组头 |
| 批量动作位置 | **顶部独立一行** `.sy-conf-sum`（32 高：全部保留本地 / 全部用远端），**不在组头里** |

---

## 2. 实现的现状（`sync-confirm.html` 夹具，`sync-confirm` 空间）

```
[data-cm-dialog] → taskBody → viewBody 805
├ wizardStepperRow 25   （步骤条 4 步：逐项确认 / 确认 / 执行 / 完成）
├ blockStack 693
│   ├ statRow 18        （4 枚 badge：兼容性：优秀 / 需人工决策 / 采用远端 8/9 / 警告 × 1）
│   ├ hint 17           （勾选 = 导入该项…）
│   ├ actionRow 28      （全部保留当前配置 / 全部使用备份配置 + hint）
│   └ conflictList 557
│       └ conflictGroup 557  **一组**：「设置 11 项 未采纳 | 全部保留本机 | 全部用远端 | 冲突 | 警告 | config/settings.json…」
└ actionRow resultFooter 39  （下一步 / 取消）
```

| 稿 | 实现 | 差 |
| --- | --- | --- |
| 3 组（配置/插件/会话） | **1 组**（设置 11 项） | **夹具数据只有 settings** |
| 组头 = 分区名 + 计数 | 组头 = 分区名 + 计数 + **未采纳** + **两枚批量按钮** | 组头内容多 3 项 |
| 批量按钮在顶部 `.sy-conf-sum` | 批量按钮在**组头里**（顶部是 `statRow` 的 4 枚 badge） | 位置不同 |
| 行 34 / 46，pad 7 12，13/19.5 | 未逐行量（`conflictGroup` 内部未展开） | **NOT VERIFIED** |
| 行内 tag 冲突/修改/新增 | 未确认是否渲染 | **NOT VERIFIED** |
| 有 `.sy-field`「出错时整体回滚」 | 未见（需核 `SyncConfirmView` 是否有该开关） | **NOT VERIFIED** |
| 底部 34「取消 / 执行导入 9 项」 | 39「下一步 / 取消」 | 文案与高度 |

---

## 3. 改法：三批，按「成本 / 风险」排

### P1（**已证伪，不做**）：夹具补多分区数据

原设想是把 11（实为 9）项按 `adapter` 拆成 settings 3 / plugins 4 / sessions 2。**实测不可行**：非 review-kind 的项不进列表（见 §0.5），改 adapter 只会改变「那一条 review 项落在哪个组」，不会多出组。

⇒ **这一批取消**。真正的前置是**产品决定**：列表要不要列全量（含修改/新增）。若点头，改的是 `isListedItem` 的可见性口径（§0.5 三行源码），不是数据。

### P2（要动 tsx，1 处）：把批量按钮从组头移到顶部

- 稿：组头只有「分区名 + 计数」；批量动作在顶部 `.sy-conf-sum`（32 高、两个按钮）
- 实现：批量按钮在**每个组头**里（`SyncConfirmView.tsx:330` 起的组头 JSX），顶部是 4 枚 badge
- 改法：组头删掉「未采纳 + 两枚按钮」；把 `全部保留当前配置 / 全部使用备份配置` 提到 `statRow` 下方一行（与稿的 `sy-conf-sum` 同位置）。`countBulkDecidable(group, isBulkDecidable)` **语义不变**，只是渲染位置变——注意 `isBulkDecidable` 的覆盖规则（§AGENTS「批量按钮覆盖全部确认项、只排除 Error」）不要顺手改
- 风险：组头高度会从「带按钮」降到 31，等于把 3 个组头各缩一截——**这是纵向位移改动，必须两口径**

### P3（要动 tsx，1 处）：行内 tag 与行高

- tag：`SyncConfirmItem.kind: PlanItemKind` 已经能区分 `冲突 / 修改 / 新增`（`src/core/types.ts:863`），徽章文案走字典
- 行高：稿 34（`padding 7px 12px` / `13px / 19.5px`），冲突行 46（多一个「看三方」）
- 风险：行高是**全列表纵向位移**，先量 P1/P2 后的行高再定，不要一次把三批混做

---

## 4. 预期与能否进门

差 2.86pp 就进门（10.00）。主块 `sy-conf-list` 7.57pp：

| 批 | 收多少（推算） | 依据 |
| --- | --- | --- |
| P1 夹具补三组 | **2~4pp** | 组数 1↔3 是最大结构差；每缺一组 = 31 组头 + 若干行错位 |
| P2 批量按钮归位 | 0.5~1.5pp | 3 个组头各少 2 枚按钮 + 顶部多一行 32 高 |
| P3 tag + 行高 | 1~2pp | 行内徽章 + 行高 34/46 |

⇒ **P1 单独就有可能把 12.86 推到 9~11**；P1+P2 进门的概率明显。但三项都是**推算**，按今晚规律（window 内多次落空），**必须以两口径实测为准**。

**一条注意**：稿的 `sy-conf-list` 只 420 高（三组 + 折叠），实现 557（一组 11 行平铺）——补三组后实现会**变矮**，底部 `actionRow` 上移，**整屏纵向重排**。这正是「整槽位对纵向位移失明」的场景，验收必须同时给整槽位与清单区/卡区两个数。

---

## 5. 与 `sync-conflict` 的耦合判断（重要）

**结论：CSS 外壳同名，但渲染路径不共用 —— 改 confirm 的分组渲染不会动 conflict。**

| 证据 | 结果 |
| --- | --- |
| `SyncConflictDetail.tsx` 里搜 `conflictGroup` / `conflictList` / `groupSyncConfirmItems` | **0 命中** |
| 共用的是**类名**（`css.conflictGroup`，`SyncConfirmView.tsx:326` 注释说明「conflictGroup* 外壳与同一套排序」指的是命名与排序，不是同一组件） | 只共样式类 |
| `groupSyncConfirmItems` 只有 `SyncConfirmView` 一个消费者 | 分组逻辑单点 |

⇒ 改组头/行渲染只影响 `sync-confirm`；**但若为 P2/P3 新增 CSS 类，命名不要落到 `conflictGroup` 上**（那会连带影响正在 10.45 的 `sync-conflict`），新类走 `confirm*` 前缀。

---

## 6. 判定

| 项 | 判定 |
| --- | --- |
| 稿形态取证（3 组 / 组头 31 / 行 34·46 / pad 7 12 / tag 三种 / 折叠 / 批量在顶部） | **PASS**（DOM 实测，含第二组折叠 h=0） |
| 实现现状（已有分组 + 折叠；组头多 3 项；1 组因为数据单分区） | **PASS**（`SyncConfirmView.tsx:136/138/331` + `sync-confirm-groups.ts:30` 源码定位） |
| 分组键可用（`SectionId` = `adapter`） | **PASS**：`SyncConfirmGroupKey = SectionId \| 'danger' \| 'unknown'` |
| 改法三批与验收 | **PASS**（P1 零实现风险） |
| 与 conflict 的耦合 | **PASS**：`SyncConflictDetail` 0 命中，只共样式类名 |
| 实现侧行高 / tag 是否渲染 / 「整体回滚」开关 | **NOT VERIFIED**（`conflictGroup` 内部未展开，需再探一层） |
| 三批各自的真实像素 | **NOT VERIFIED**（全是推算） |

---

## 7. P2 取证与判断（本轮，**未动手**）

### 7.1 两侧实测（同一份包 `01:20:09`）

| 侧 | 元素 | 盒子 | 内容 |
| --- | --- | --- | --- |
| 稿 | `.sy-head` | 562×50 | 标题「确认差异 / 正在导入」+ **一行 meta 文案**「同步结果 **12 项** · 保留本地 5 · 用远端 4 · 待…」+ 28×28 关闭 |
| 稿 | **`.sy-conf-sum`** | **562×32** | **只有两个按钮**：「全部保留本地」108×32 + 「全部用远端」95×32 |
| 稿 | `.sy-conf-gh`（组头） | 560×31，`pad 6px 12px`，12.5 | 「配置」+ badge「3 项」22×18 + 折叠箭头 16 |
| 实现 | `statRow`（y=100） | 4 枚 badge | 兼容性：优秀 84×18 / 需人工决策 72×18 / 采用远端 8/9 81×18 / 警告 ×1 57×18 |
| 实现 | 顶部 `actionRow`（y=169） | 2 按钮 **28 高** | 「全部保留**当前配置**」118×28 +「全部使用**备份配置**」118×28 + hint「批量作用于上面 1 项」 |
| 实现 | **组头**（y≈228，h=**40**） | 331×16 + 84×24 + 73×24 | 「设置」+「11 项**未采纳**」+「全部保留**本机**」+「全部用**远端**」 |
| 实现 | 底部（y=816） | 58×28 / 46×28 | 下一步 / 取消 |

### 7.2 判断一：4 枚 badge **不是**批量行，对应稿的 **head meta 文案**

稿把「12 项 · 保留本地 5 · 用远端 4 · 待…」写成 `sy-head` 里的**一行文字**；实现把它拆成 `statRow` 的 **4 枚 badge**。⇒ 这属 `sy-head` 那块（1.04pp）的形态差，**与批量行无关**，P2 不必替换它。

### 7.3 判断二：组头那对按钮与顶部那对是**重复功能**

| 位置 | 文案 | 作用域 |
| --- | --- | --- |
| 顶部（已存在） | 全部保留当前配置 / 全部使用备份配置 | 全量 |
| 组头（稿没有） | 全部保留本机 / 全部用远端 | 本组 |

**同一个动作实现了两遍、文案还不一致**。稿只有**一行**（`sy-conf-sum` 32 高，两个按钮），没有按组批量。

⇒ **P2 的实质不是「搬」，是「删掉按组批量」+「顶部文案与高度对齐稿」**：
1. 组头删掉「未采纳计数 + 两枚按钮」（组头 40 → 31）
2. 顶部那对改成稿的「全部保留本地 / 全部用远端」，高度 28 → 32

第 1 步是**删除一个已有功能**（按组批量），属产品决定，按本组纪律**不自行落地**。

### 7.4 本轮结论：P2 只出判断，未动手；两口径沿用

| 屏 | 口径 | 值（未变） |
| --- | --- | ---: |
| `sync-confirm` | 整槽位 | **12.86%** |
| `sync-confirm` | 清单区 `.sy-conf-list` | **14.09%** |

### 7.5 一句话可选方案（给用户）

**`sync-confirm` 与稿的两处产品分歧，各选一个即可：**

- **A｜改产品（列全量）**：确认列表改成「全量清单 + 行内 tag（修改/新增/冲突）」，并删掉按组批量按钮 —— 与稿一致，但**删掉一个已有功能**，且要改 `isListedItem` 的可见性口径。
- **B｜改稿（只列需决策项）**：稿改成「只画需决策的那一行 + 组头不带批量按钮」，产品不动，`sync-confirm` 的差改由稿侧消除。

> 附：即便选 A，实现按 `SectionId` 分是 **4 组**（settings/ui/plugins/sessions），稿按类分 **3 组**（ui 并入「配置」），分组口径还需再定一层。
