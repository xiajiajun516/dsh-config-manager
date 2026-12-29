# 同步、远程合并与差异确认界面

> 定位：UI 组件、交互模式与文案约束 ｜ 真源：src/client/ 与 DESIGN.md ｜ 最后核对：2026-12-27
>
> 全局设计系统见仓库根 `DESIGN.md`；同步引擎架构见 `docs/architecture/sync.md`。本文件收录远程合并弹窗与一键同步差异确认弹窗的 UI 细则。

## 远程合并弹窗（2026-10-21 重设计，替代页内联的旧裁决视图）

> **已下线（2026-12-09 / Batch 3 移除）**：旧合并裁决任务页（原 `SyncMergeTask`）与弹窗已随 sync v1 一起移除，不再使用。
> 对应 12 个 `.merge*` 类（`mergeOverview` / `mergeTile` / `mergeTileValue` / `mergeTileLabel` /
> `mergeIconLabel` / `mergeFooterSummary` / `mergeSection` / `mergeSectionHead` / `mergeActionActive` /
> `mergeConflictRow` / `mergeKind` / `mergeScroll`）随组件一并从 CSS 删除（-123 行，`check-css-orphans` 归零）。
> 下面这节保留为**设计推理档案**：四层结构、条件渲染判据、执行通道唯一性这些结论仍然成立，
> 只是承载它们的组件换了。要重做弹窗形态时按这里的判据来，但**不要再造同名类**。

结构层次（**四层，表面与间距逐层收窄，不靠颜色堆叠**）：概览指标 → 分区卡 → 冲突片 → 结果卡。

- **概览指标块**：4 等分 grid（gap 8）+ 四瓦片，瓦片按 `data-tone='ok'|'info'|'warn'|'error'` 分流
  - 数值行（fs-title / 600 / tabular-nums）+ 标签行（fs-meta）。
  **语义走 `data-tone` 而不是四个类名**（与 Badge/Banner 同一套四态词表）；着色只用
  `color-mix(in srgb, var(--cm-<tone>) 8%, transparent)` 底 + 40% 边框 —— 数字先被读到，颜色只做分级。
  概览是**决策依据**（可自动应用 / 待裁决 / 冲突 / 无变化），因此常驻在正文最上方，不折叠、不收进 `title`。
- **分区卡**：0.5px `--cm-line-1` 外框 + `--cm-r-3` + `--cm-surface-1`，
  相邻卡之间用 `margin-top: 8px` **而不是分隔线**（卡片化后分隔线会与卡边框叠成双层）。
  卡头：名称 + 裁决 Badge + `.statusSpacer` + 冲突/自动并入计数。
- **冲突片**：卡内第二层，用 `--cm-r-2` + `color-mix(in srgb, var(--cm-text-1) 4%)`
  抬一档明度（**不再用 `--dsw-alias-bg-layer-1`**：弹窗底色本就随主题变，叠宿主层色会脏）；
  冲突类型芯片是字号 11 / 行高 1.5（padding `0 6px` + 8% tint），只标注类型。
- **裁决片**：ghost-active 配方（`--cm-ghost-active-fill/border`）+ `font-weight:600`
  - 按钮内 12px `CheckIcon`。**当前裁决必须同时有底色、描边与对勾**：
  只靠底色在暗色主题下几乎看不出差别。
- **动作按可用性条件渲染，而不是「灰着不能点」**（2026-10-21）：分区行的「采用自动合并」只在
  该分区 `decision === 'merge'`（有 merged 载荷）时出现；批量的「全部采用自动合并」只在至少一个分区
  可用时出现。「冲突留到下次」只在还有待裁决分区时出现。灰按钮在这类弹窗里无法自证原因
  （用户实测提问「为什么自动合并按钮永远都是灰色的」—— 它其实只对可自动合并的分区有意义，
  对冲突分区永远不可用，于是整屏都是灰），判据能量化到行时就不要用 `disabled` 表达。
- **没有「跳过」这个动作**（2026-10-21 移除）：跳过既没有解决冲突，又与「什么都不点」在引擎侧完全
  等价（空草稿 = 未点名的分区不应用），多一个动作只会让人以为「已经处理过」。草稿缺省为空，
  待裁决分区由正文脚注如实告知（「还有 N 个分区待裁决：本次不会应用它们，下次同步仍会出现」）。
- **执行通道只有一条（UI-23 的强化用例）**：脚注进度（裁决进度 `merge.apply.summary`
  · 本次会应用的分区数 `merge.apply.willApply`，可收窄换行）+ `.statusSpacer` + 关闭 ghost +
  「执行合并」primary 三件套**固定在 `Modal.Footer`**；正文里不再出现第二个执行按钮，也不放「关闭」。
  primary 的 disabled 只由「在途 / 预览未就绪 / `hasApplicableSections(preview) === false`」决定 ——
  **不再看草稿是否写了 skip**（草稿为空不代表无事可做：可自动合并的分区不需要用户裁决）。
- **长列表在受控容器内滚动**：轻量列表仍走「长列表限高内滚」组（见本文对应节）。
  合并任务页整体**不走弹窗内滚** —— 滚动交给 `TaskShell` 的 `.taskBody` 整页滚（2026-11-30，见「一键同步差异确认」节）。
- **职责切分（历史档案）**：原任务页壳 / 状态 / 请求由 `SyncMergeTask` 承担，分区组与逐项决策展示由 `SyncConfirmView` 承担，概览/分区/冲突判定在 `merge-view` 纯函数里；三者已在 Batch 3 随 sync v1 整体下线。
- **在途活动条**（`.syncActivity` + `.syncActivityTrack` + `.syncActivityLabel`，`SyncActivityBar.tsx`）：
  一键同步的触发按钮 `loading` **之外**，整张卡上再加一条不定态细条 + 阶段文案（先「正在检查远端变更」、
  确认要同步后转「正在同步」）。规则属 UI-25 的加强版：凡「点击后要等几秒才有第一个可见结果」的操作，
  **必须**在等待期间给出阶段文案，且不定态进度**不得**因 `prefers-reduced-motion` 被关掉（它是状态）。

---

## 一键同步差异确认弹窗（SyncConfirmView）

- **一键同步差异确认弹窗**（`SyncConfirmView`，2026-10-04 排版收敛）：
  - 顶部**两行**：状态 Banner（需人工决策 / 差异数）→ `.statRow` 徽章行（兼容性 + 差异数 + 采用数 +
    告警数，兼容性徽章并入本行，不再独占一行）；下面两行 `.hint`：勾选语义、**列表范围**
    （`syncflow.listScope`：列表逐项确认 N 项 / 其余 M 项自动采用 —— 摘要徽章统计全量差异、
    列表只渲染需人工决策项，必须把这个差集说出来，否则「共 57 项差异」而列表只有 1 行无解释）。
  - 批量按钮（`.actionRow`，**全部 ghost**）与说明文字**各占一行**：primary 只留给弹窗底部的「确认导入」；
    说明与按钮同排时换行位置随按钮文案乱跳。
  - 列表行 `.confirmItem`（分隔线代替间距，末行不画线）：首行 `.confirmItemHead` = 勾选 + 类型标签 +
    级别徽章 + `.confirmItemDesc`（`flex:1 1 200px` + `overflow-wrap:anywhere`，占满剩余宽度并允许折行）；
    冲突的解决方式（`.conflictItem`）**另起一行**（`.confirmItemHead + .conflictItem` 补 8px 上边距）——
    此前整条挤在一个 flex 行里，描述被压成窄列、勾选框被撑高的冲突块顶到垂直居中。
  - 判定与数字全部来自 `src/client/sync/sync-view.ts` 的纯函数（`reviewItems` / `isListedItem` /
    `confirmListSummary` / `hasBulkDecidable`），组件只装配。
  - **整页承载（2026-11-30 第三轮，用户要求「和导出页面一样」）**：差异确认不再是弹窗 ——
    由 `TaskShell` 的 `task.kind = 'sync-merge'` 面板承载（`SyncMergeTask` 只装配，会话/决策/开关
    仍在 run-store 的 sync 切片）。因此**没有深色卡片底、没有 `85vh` 卡体、没有 `72vh` 正文盒**：
    正文走 `.viewBody`（纵向 flex + 10px gap），滚动交给 `.taskBody` 整页滚，底部操作栏是
    `.actionRow.resultFooter`（`flex:none` + 上边框，恒贴面板底部）。`.wizardStepperBar` 随弹窗一起删除
    （那是给 `.dialogCard` 无内边距补的，页面里 `.taskBody` 已有边距）。
  - **分步向导（2026-11-30，与导入页同一套）**：4 步 —— 逐项确认 → 确认 → 执行 → 完成，
    步骤条复用 `Stepper`（`.wizardStepperRow`）。
    步骤输入 = `ui/sync-confirm-stepper.ts` 的 `syncConfirmStepperModel({ stage, phase })`：前两步由
    用户在屏上的 `stage` 决定，`applying` → 执行、`done`/`failed` → 完成（`phase` 接管），`cancelling`
    停在用户所在屏不推进。**这条流程对每一次「从远端合并到本机」都生效**（不再只在新机器第一次
    出现：`SyncPanel.dispatchSmartSync` 的 `merge` 分支直接进向导，`MergeModal` 没有挂载入口了）。
    **执行结果不另开屏**，落在「确认」屏的结果区（执行中刷新仍能看到失败明细与回滚入口）。
    （第 2 步原为「迁移前检查」，2026-11-30 第二轮按用户要求整步移除：`ConsultCard` 不再嵌进这里。）
  - **逐项确认按分区聚合**（与导入决策页 `ConflictList` 同一套口径，**容器也是** `.conflictList`）：
    分组容器必须用 `.conflictList`（`display:flex; column; gap:8px`、无边框无底色）—— 此前用
    `.confirmScroll`，那个类同时带 `max-height:380px` + 边框 + `bg-base` 底色、且**没有 gap**，
    于是「组与组贴在一起」+「黑底 + 限高」三条症状一起出现（用户 2026-11-30 报的就是这个）。分组来自
    `ui/sync-confirm-groups.ts` 的 `groupSyncConfirmItems`（`SECTION_IDS` = applyOrder → unknown →
    danger，空组不产出；`danger` = `severity === 'error'` 的不可批量项，固定排最后）。组头是折叠
    按钮（`ExpandChevron` + `.conflictGroup*` 外壳，缺省展开、`<Collapse>` 收组体），组头右侧是
    组内未采纳数（`syncflow.groupPending`）与两枚 `size="sm"` ghost「全部保留本机 / 全部用远端」
    （组内没有可批量项时禁用）。**为什么分组**：十几项平铺时用户分不清哪条属于哪个分区、哪几条
    能一起批量；导入决策页早就按分区聚合，两处同一件事两套读法。
  - **一项只留一行，勾选就是「保留当前 / 使用备份」**：行内容 = 勾选框 + 类型 + 级别 + 描述；冲突项
    不再另起一块展示 `current=` / `imported=` 正文，也没有「保留当前 / 使用备份」两枚单选
    （用户 2026-11-30 要求移除）。语义单一：勾上 = 用远端那份写本机，不勾 = 保留本机 —— 选择只由
    勾选表达，服务端要的 `resolution` 在提交时按勾选派生（`useRemote` / `keepLocal`），不读界面
    状态。此前一个决定挂在两套控件上，还让一屏只剩三条。
  - **整体回滚开关落在确认屏**：`syncflow.rollbackOnError`（缺省开）—— 与导入向导 `ConfirmStage`
    的同一个 `Checkbox` 语义；关掉后服务端按分区部分落地，结果卡改说「已保留 N 个已写入分区」而
    不是「已整体回滚」。**失败项逐条列名**（`syncflow.importFailedItems` + `.warnList`，`itemId`
    经 `sectionName` 翻成分区名，`message` 渲染前过 `redact()`）：此前只有一句「导入失败」，
    用户无法判断是哪个配置项坏了、要不要关掉回滚重试。
