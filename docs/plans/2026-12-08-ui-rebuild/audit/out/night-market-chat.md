# night-market-chat · 复核页定性 + chat-entry 结论 + 12 屏可行性

作者：首页夹具（只读源码与稿，不改 `src/**`、不改 `*.module.css`、不改 `.tmp/design/**`）
时间：2026-12-09 夜 第四轮

---

## 0 结论摘要

1. **`MarketImportReview` 挂载即崩 = 夹具问题，不是实现缺陷。** 三处**必填**字段我没给：
   `plan.pathMappings`、`itemName`、`source.warnings`。补上后该屏正常渲染并出数（**441 行**）。
2. 生产入口不存在白屏风险：两个真实调用点都传了这三个字段（证据见 §1.3）。
3. **`chat-entry` 测不了是设计使然**，不是缺陷：它是宿主 `conversation.chat.node` 槽位渲染器，需要宿主 Slots 上下文与接管开关（§2）。
4. 12 屏可行性：**3 屏已测 / 3 屏可测（成本低）/ 2 屏可测（成本中）/ 2 屏可测（需 stub 端口）/ 1 屏不可测（chat-entry）/ 2 屏是暗色副本**。
5. 三屏合计「改」**1 150 行 / 折叠 320**，徽章一组占 474（41%）。

---

## 1 `MarketImportReview` 定性：夹具问题（附源码与调用点证据）

### 1.1 崩在哪（三次，逐层剥开）

| 次序 | 报错 | 缺的字段 | 源码证据 |
| --- | --- | --- | --- |
| ① | `Cannot read properties of undefined (reading 'length')` | `plan.pathMappings` | `MarketImportReview.tsx:261` `String(plan.pathMappings.length)`，`:395` 同样读一次 |
| ② | `Cannot read properties of undefined (reading 'replace')` | `itemName` | `MarketImportReview.tsx:117` `itemName: string`（**必填**）、`:290` `redact(itemName)` → `redaction.ts` 的 `replaceSensitiveField` 对 `undefined` 调 `.replace` |
| ③ | `Cannot read properties of undefined (reading 'length')` | `source.warnings` | 渲染时 `source !== undefined && source.warnings.length > 0`（bundle 内对应 `source.warnings.map`），`source` 给了但没给 `warnings` |

### 1.2 为什么判定「夹具问题」而不是「实现缺陷」

**判据是类型 + 真实调用点，不是「能不能补」**：

1. `ImportPlan.pathMappings: PathMapping[]` 在 `src/core/types.ts` 里是**必填**（无 `?`、无 `| undefined`）。
2. `MarketImportReviewProps.itemName: string` 是**必填**（`MarketImportReview.tsx:117`），`source` 同样是必填对象。
3. 两个真实调用点都传了：

```tsx
// src/client/market/MarketPanel.tsx
:591   itemName={state.detail.name}
:592   source={{ … }}
:600   onBack={closeDownload}

// src/client/market/MyConfigsInstall.tsx
       itemName={detail.name}
       onBack={onBack}
```

而 `plan` 的唯一来源是 `state.detail.plan`（`MarketPanel.tsx:572` `plan={state.detail.plan}`），
`detail` 来自宿主 `/market/download` 的 dry-run（`createImportPlan`）—— 也就是**同一个 `ImportPlan` 类型**，
必填字段必然在场。所以「生产环境某类市场包会崩」不成立。

### 1.3 夹具缺的是什么（正确形状，未来可抄）

```tsx
plan: { items: [...], globalStrategy, pathMappings: [], missingSecrets: [], needsRestart,
        estimatedActions: {…}, items[].unitId / .label }   // pathMappings 必须有，哪怕 []
itemName: '前端工程规范'                                     // 市场条目名，外部文本 → 组件会 redact
source: { repoUrl, author, needsReview: true, warnings: [] } // warnings 必须有，哪怕 []
onBack: () => {}
```

补这三样后 `market-detail` 直接出数（`#root` 有子节点、`pageerror` 0 条）。

### 1.4 一条**加固建议**（不是 bug，交实现方裁）

`redact(undefined)` 会在 `replaceSensitiveField` 里抛 `TypeError`。当前靠类型保证不会传进来，
但 `redact` 是安全层，输入常来自外部（`itemName` 是市场 manifest 的外部文本）。**建议**在 `redact` 入口
`s == null` 时返回 `''`（一行防御），这样将来哪个调用点漏了也只会少一段文案，不会整页白屏。
本轮**没有改** `src/**`，只登记。

---

## 2 `chat-entry` 为什么测不了（不是缺陷，落档避免重复排查）

`ChatEntryView.tsx` 导出的渲染器是 `ChatEntryNodeView(props: ChatEntryViewProps)`，而

```ts
export type ChatEntryViewProps =
  PropsRuntime<'conversation.chat.node', 'user'> & PropsLocale<'config-manager-chat'> & ChatEntryViewInjected
```

三个来源共同决定它能不能渲染：

1. **`PropsRuntime<…>` 由宿主 Slots 推导** —— `node`、`renderMessageImages`、`renderFactorySlot`、`loadImage` 等；
   没有宿主就没有这些 props。
2. **接管开关**：AGENTS.md 铁律「回滚点开关关闭时不得接管 user cell」。开关关闭时它**按设计不渲染**，
   这正是我实测「渲染成功但输出为空、无 pageerror」的原因。
3. **内容来自宿主正文投影**（`renderFactorySlot('conversation.chat.user.content', …)`）。

**要测它需要什么**：一个真实 DSH 会话 + 至少一条 user 消息 + 接管开关打开（`rollbackActive`），
或 mock 出 `PropsRuntime` 那一整套（`renderFactorySlot` 要能返回节点）。**用静态夹具测不了**，
以后排班时不要再给它派「建夹具」的活。

---

## 3 12 屏可行性表（4 屏已做 + 8 屏预判）

| # | 屏 | 稿态数 | 实现组件 | 判断 | 理由 / 前置条件 |
| --- | --- | --- | --- | --- | --- |
| 1 | `market-browse` | 5 | `MarketPanel`(browse) | **已测 ✅ 379** | — |
| 2 | `market-myconfigs` | 7 | `MarketPanel`(myconfigs) | **已测 ✅ 330** | — |
| 3 | `market-detail` | 8 | `MarketImportReview` | **已测 ✅ 441** | 本轮解开（§1） |
| 4 | `market-dialogs` | 4 | `ConfirmDialog` | **可测·成本最低** | props 全是标量 + `description: ReactNode`；4 态靠 `open` + 按钮 busy 文案 |
| 5 | `market-browse-dark` | 5 | 同 #1 | **可测·低成本** | 复用 #1 夹具，只需在 `#dsh-config-manager-root` 上加 `data-theme="dark"` 并确认 tokens 生效 |
| 6 | `market-detail-dark` | 8 | 同 #3 | **可测·低成本** | 同 #5，复用 #3 |
| 7 | `market-install` | 3 | `MyConfigsInstall` | **可测·成本中** | 需造 `MyInstallState`（详情/下载/校验子状态）+ `pickerSelection`；可用 #3 的 plan 复用 |
| 8 | `market-upload` | 6 | `MyConfigsWizard` + `…Form` | **可测·成本高** | 需造 `MyWizardState`（向导全量状态，字段最多）+ `autoBadges` + `listingStatus`；比 #3 贵 2–3 倍 |
| 9 | `chat-rollback-diff` | 4 | `RollbackDiffTab` | **可测·需 stub 端口** | props 只 `{ port, rt, useTabInfo }`，但 `port` 要实现 `RollbackPointPort` 若干方法；`useTabInfo` 是 hook，需 mock 返回值 |
| 10 | `chat-rollback-preview` | 5 | `RollbackReviewDialog` | **可测·需 stub 端口** | 要 `sessionId/turn` + `port` + 三个异步回调（`openChildSession`/`archiveParentSession`/`startFreshSession`），全部可返回结构化成功值 |
| 11 | `chat-rollback-preview-dark` | 5 | 同 #10 | **可测·同 #10 + 深色** | 前置 = #10 先通 |
| 12 | `chat-entry` | 6 | `ChatEntryNodeView` | **不可测（夹具边界）** | 需宿主会话上下文 + 接管开关（§2） |

**排班建议（按性价比）**：`market-dialogs` → 两个 dark（复用、几乎零新增）→ `market-install` → `chat-rollback-diff/preview` → `market-upload`（最贵，最后做）。
`chat-entry` 单独走「真机/会话」路线，不占夹具工时。

---

## 4 本轮实测数字（3 屏）

| 屏 | 节点数 | 改 | 折叠 | 缺 | 多 | 改行最多的组件 |
| --- | --- | --- | --- | --- | --- | --- |
| `market-browse` | 24 | **379** | 86 | 0 | 1 | 徽章 246 / 分段切换 36 / 筛选下拉 36 / 搜索框 17 |
| `market-myconfigs` | 24 | **330** | 78 | 1 | 0 | 徽章 228 / 分段切换 36 / 卡容器 26 / 登录卡 9 |
| `market-detail` | 41 | **441** | 156 | 9 | 3 | 事实项 139 / 事实值 56 / 事实标签 55 / 卡容器 30 |
| **合计** | 89 | **1 150** | **320** | 10 | 4 | 徽章合计 474（41%） |

`market-detail` 的 9 条「缺」集中在事实项/标签/值（稿 26 组 ↔ 实现 11 组）—— 稿把导入复核的信息块画得比实现多，
与 `market-chat-screen-gap.md` 记的「复核页信息密度」一致，属实现真差，不是夹具。

---

## 5 提交与判定

本轮改动：`market-page-screens.tsx`（补必填 props + `market-detail` 屏）、`style-map.json`（`market-detail` 从 `impl:null` 改为可测 + 18 条 `md.*` 条目）、3 份 `style-diff-mc-*` 产物、本文件。

| 项 | 判定 | 证据 |
| --- | --- | --- |
| `MarketImportReview` 定性 | **PASS** | §1：三处必填字段 + 类型声明行 + 两个真实调用点行 |
| 补字段后该屏出数 | **PASS** | 441 行 / `pageerror` 0 / `#root` 有子节点 |
| `chat-entry` 结论落档 | **PASS** | §2（含「要测它需要什么」） |
| 12 屏可行性表 | **PASS** | §3 逐屏给判断与前置条件 |
| 剩余 8 屏实建夹具 | **NOT VERIFIED（本轮按指派只做预判）** | 指派原文「不建夹具，只判断」 |
| typecheck / build | **NOT VERIFIED（无需跑）** | 只碰 `audit/harness` 与 `audit/style-map.json`；`build.mjs` 退出码 **0** |

实测退出码：`build.mjs` → `0`；`style-diff --space market-chat --screens market-browse,market-myconfigs,market-detail` → `0`。

---

## 6 稿缺陷清单（Chief 裁决落档，等用户确认）

| # | 稿的问题 | 证据 | 裁决 |
| --- | --- | --- | --- |
| D1 | `market-install` 的步骤条画 **6 步**（选择 → 分析 → 预览与决策 → 确认 → 执行 → 完成），实现只有 **4 步** | 实测 `style-diff` 记「缺 3 条：步骤 / 步骤序号 / 步骤名，各 稿 6 实 4」；`market-chat-screen-list.md` 偏离 2 已写明「市场复核 5 步没有『选择文件』『执行中』两步」 | **以实现为准，记稿缺陷**。市场「装回本地」里没有「选择文件」这一步（下载代替），稿直接搬了导入页的 6 段，其中一截在本流程里不存在。**不为对齐稿去加一段不存在的步骤** |
| D2 | `market-detail` 事实块 **26 组** ↔ 实现 **11 组** | `style-diff` 记「事实项 稿 26 实 11 / 标签 26 实 11 / 值 26 实 11」 | 记「实现信息密度低」，属**真结构差**（走 tsx 加块），不改稿、不进 CSS 批次 |

> 两条都标「等用户确认」。D1 是稿自身流程错位，D2 是实现少画块 —— 性质不同，别混成一条。

### 6.1 后续实测补充（第七轮）

- `chat-rollback-preview` 已按 `nopoint` 档出数 **44 行**（稿声明 5 档，默认 baked 是 `preview`；`preview` 需
  `RollbackPreviewResult` 三层嵌套，本轮不硬凑）。明细见 `night-mc4.md`。
- 深色两屏（`market-browse-dark` / `market-detail-dark`）已解锁到「尺寸/结构可测」：可信 **267 / 369 行**，
  颜色 **248 行**单列为不可验（缺暗色 `--dsw-*` 快照）。施工单见 `night-mc4.md` §1、§2。
