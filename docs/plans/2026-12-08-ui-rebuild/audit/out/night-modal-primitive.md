# 原语侧技术判断：`sha256` 徽章的契约面 + `Modal` 容器改造的可行性

- 只读调查，未改 `src/**` / `*.module.css` / `.tmp/design/**`
- 基线 `HEAD 63bca78c`
- 服务对象：`sync-conflict` 能否进门（§A）、分片官「弹窗族统一改造方案」（§B）

---

## A. `sha256:…` 徽章：**做得到，但当前不值得**（三选一里的第二档）

### A.1 数据源现状（四层，逐层点名）

| 层 | 文件 | 有没有 hash |
| --- | --- | --- |
| 落盘状态 `PendingMerge` | `src/sync/sync-state.ts:106`、`src/sync/pending-merge.ts` | **没有**。形状只有 `{ remoteSnapshotId, sections, since }` |
| 合并层 | `src/sync/merge.ts:62-76` `computeHashes()` | **有！** 每分区三方 hash 已算出：`TripleHashes { local?, remote?, ancestor? }`，由 `hashSection()`（`sync-state.ts:180`，返回 `sha256Hex`）产生 |
| v2 装配层 | `src/sync/v2/engine/assemble.ts:17-18` | **没有**。原注释写明：「`conflicts` 只接分区级 pendingMerge；**v1 没有对象级三侧 hash**，所以 `readConflict` 对 pending 分区返回读不出」 |
| UI 消费 | `src/client/sync/api/sync-api.ts:489-495` `SyncConfirmItem.conflict` | **没有**。`{ local, remote, ancestor, diff }` |

**关键事实：hash 不是「算不出」，是「算完丢了」。** `computeHashes()` 的结果只用于变更判定，没有附到 conflict 记录上。

### A.2 稿上的徽章是哪一级

`sync-conflict.html` 的卡片是「本地 / sha256:4b1d… / 整段 JSON」——一张卡 = **一个分区**（`config/settings.json`）的一侧内容。所以徽章是**分区级 hash**，正好是 `computeHashes()` 已经算出的那一级，不需要 v2 的对象级 hash。

### A.3 要扩契约的话，改哪些、破不破

| 项 | 结论 |
| --- | --- |
| 改哪里 | ① `merge.ts` 把 `TripleHashes` 附到 conflict 记录（同 section 直接带）；② 引擎组装 `SyncConfirmItem` 时透传；③ `sync-api.ts` 的 `conflict` 加 `hashes?: { local?: string; remote?: string; ancestor?: string }`（**可选**）；④ `SyncConflictDetail.tsx` 渲染徽章。约 4 个文件 |
| 动 `sync-state.json` 吗 | **不动**。`pendingMerge` 结构一字不改 ⇒ 无格式迁移、无 conformance 影响 |
| 动 `docs/contracts/` 吗 | **不需要**。`sync-channel-v1.md` 记的是「合并决策闭集 + 通道语义」，不是 confirm item 形状；全仓 `docs/**.md` 里 `SyncConfirmItem` 只出现 1 次（`sync-v2-audit-ui.md:89`），讲的是分组纯函数，不涉形状 |
| 兼容性 | 加**可选**字段 = 向后兼容；旧宿主不返回 ⇒ 前端不画徽章（与 `rollbackFull?` / `pendingMerge?` 同款降级），不误报 |
| 会破契约吗 | **不会** |

### A.4 为什么仍建议「不值得」

- **收益**：3 个徽章 ≈ 3 × 90×20 px ≈ 5,400 px² / 槽位内容区 373,168 px² ≈ **1.4%**；`sync-conflict` 现在差 0.4pp 进门。
- **成本**：4 个文件跨三层（engine → client 类型 → 视图）+ 一次全量回归；且它只解决「散装件」里的一小块，**不改容器**（任务面板 484 vs 专用页 562，仍是主块）。
- **结论**：**做得到，但单独为它动契约不划算。** 若将来走 §5.5 的方案 A（冲突详情做独立页），顺带做掉；不单独立项。

---

## B. `Modal` 原语：**改原语一次更稳；逐屏变体改不掉遮罩**

### B.1 原语现状（`src/client/common/primitives/Modal.tsx`）

```
Dialog.Root (open / onOpenChange / busy 守卫)
  └ Dialog.Portal container={#dsh-config-manager-root}   ← 不挂 body（宿主 z-index 1000 会盖住）
      ├ Dialog.Overlay className={css.dialogMask}        ← **遮罩在这一层**
      └ Dialog.Content className={placementClass + dialogCard [+ dialogWide] [+ className]}
            placementClass = dialogTop | dialogContentCenter | dialogDrawer
            data-cm-dialog=""                            ← Select 的弹层挂载判据
```

- **`placement` 已经存在**（`'top' | 'center' | 'drawer'`，2026-11-14 D-30 加，2026-12-09 加 drawer），每档带自己的 position/top/left/transform/animation，**同时挂会互相覆盖**，所以是「按 placement 装配一个」。
- **`className` 也存在**（`.dialogSync` 就是这么挂上去的）。
- `busy` 时 Esc / 点遮罩 / 外部交互三路都 `preventDefault`。

### B.2 `AutoApplyPickerDialog.tsx:8` 那条记录的**适用条件**

原文两条纪律，全部是实测来的：

1. **不叠第二层 Radix 遮罩**（同一交互再叠一层会和宿主 overlay 打架、`body` 的 `pointer-events` 残留）；
2. **不换掉外层 Modal**：「视图切换若把根元素从 `<Modal>` 换成别的组件，Radix 的 Portal / 遮罩 / 卡片会整棵 unmount → remount，遮罩淡入与卡片入场动画各重播一次 ⇒ 用户看到『先把设置弹窗关掉、再开一个新的』」。

**适用范围**：只约束「**换掉 `<Modal>` 组件**」这种结构改动。
**不约束**：改 `placement` / 改 `className` / 在 `Modal` 内部加一个新的条件分支——这些都不重建 `Dialog.Root` 与 `Portal`，React 复用同一 DOM 节点，**不会 remount，动画不重播**。

### B.3 为什么「逐屏变体」这条路走不通

`Dialog.Overlay` 是 `Dialog.Content` 的**兄弟节点**，`className` 只作用在 Content 上。
⇒ 逐屏传类名只能改**位置/尺寸**，**改不掉全屏遮罩**。
而环境夹具实测的大头恰恰是遮罩：`env-rollback` **36.5pp**、`env-rollback-preview` **34.2pp**、`env-profile-drawer` **14.9pp**，且按稿盒子仅挪位置是 **−0.6 / +0.6 / −3.6pp（几乎无效甚至更差）**。

### B.4 最小可行改法（推荐）

**在原语上加一个 `inline` 模式（默认关闭，全站 0 影响）**：

```
Modal({ ..., inline })
  inline !== true  →  现状逐字不变（渲染 Overlay + 现有 placementClass）
  inline === true  →  不渲染 Dialog.Overlay；Content 类换成 dialogInline
                      （position:static / inset:auto / width 继承父容器 / 无 translate）
```

- **一处改动**即可让任意弹窗屏变成「页内区块」，每屏只传 `inline`，**不动组件结构**；
- `Dialog.Root` / `Portal` 仍挂载 ⇒ 不 remount、动画不重播（§B.2 那两条都不触发）；
- 与现有 `placement` 正交：`inline` 优先，其余 placement 忽略。

**为什么不是「逐屏加变体」**：见 §B.3——遮罩改不掉，而那正是 34–36pp 的来源。

### B.5 必须由产品决定的三件事（改遮罩会动语义）

| 项 | 现状 | 页内模式后 | 需不需要决定 |
| --- | --- | --- | --- |
| ESC 关闭 | Radix 关 | 不变（Root 仍在） | 否 |
| **焦点陷阱** | Radix focus trap | 仍 trap（Root 仍 modal） | **是**：页内区块是否还要把人锁在里面 |
| **遮罩点击关闭** | Overlay + `onPointerDownOutside` | 无 Overlay ⇒ 「点外面关」语义消失 | **是**：要不要保留「点空白关闭」 |
| **`aria-modal` / `role`** | Radix 自动标 `aria-modal` + `role=dialog` | 页内其实不是模态 | **是**：应改 `role="region"`（`TaskShell` 已是 `role="region"`，可照抄） |
| body 滚动锁 | Radix RemoveScroll | 仍锁 | **是**：页内模式是否需要锁页面 |
| 卸载时机 | `open=false` 卸载 | 不变 | 否 |

> 这五条里三条要产品点头。技术上都做得到，但「页内还是模态」是交互语义，不是样式。

---

## C. 结论汇总

| 问题 | 结论 |
| --- | --- |
| `sha256` 徽章能不能做 | **做得到**（数据已在 `computeHashes()` 里），但不改 `sync-state.json`、不改 `docs/contracts/`，只加一个可选字段 |
| 值不值得为它动契约 | **不值得单独做**（收益 ≈1.4% 面积，成本 4 文件跨三层，且不改主块）。并入「冲突详情独立页」时顺带 |
| 弹窗族改造走哪条路 | **改原语（加 `inline`）**：一处改动、默认零影响、不触发 remount |
| 逐屏变体行不行 | **不行**：`className` 只作用 Content，改不掉遮罩，而遮罩是 34–36pp |
| `AutoApplyPickerDialog:8` 那条约束 | 只约束「换掉 `<Modal>` 组件」，不约束 `placement` / `className` / 原语内加分支 |

**PASS**：四层数据源逐层取证、hash 级别（分区级）确认、契约影响三问三答、Modal 结构与 `placement`/`className` 能力核实、遮罩为何只能改原语、五条交互语义逐项列出。
**NOT VERIFIED**：`hashSection()` 输出的字符串是否已带 `sha256:` 前缀（设计稿徽章是 `sha256:4b1d…`，实现侧需确认前缀加在哪一层）；`inline` 模式未做 POC，`dialogInline` 的具体声明值未定（要按稿盒子的 4 屏实测反推）。
