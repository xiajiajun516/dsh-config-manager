# ContentPicker（条目级内容选择器与插件树）

> 定位：UI 组件、交互模式与文案约束 ｜ 真源：src/client/ 与 DESIGN.md ｜ 最后核对：2026-12-27
>
> 全局设计系统与组件名册见仓库根 `DESIGN.md`。本文件收录 `common/data/ContentPicker.tsx` 与 `src/ui/selection-model.ts` 的展示与交互契约。

## 结构与交互细则

- **内容选择器**（ContentPicker，2026-09 Phase 1 条目级导出选择）：共享组件
  `common/data/ContentPicker.tsx` + 纯逻辑 `src/ui/selection-model.ts`（**全部选择语义在后者**，
  React 侧只装配，node 可测）。
  - 结构：`.pickerRoot`（纵向 flex）→ `.pickerToolbar`（搜索 + 全选/全不选）→
    `.pickerList`（**限高内滚**，与 `planScroll/reportScroll` 同规则，禁止把弹窗撑长）→
    `.pickerFooter`（实时合计）。类清单（全部登记于此，勿在别处另起）：
    `.pickerRoot / .pickerToolbar / .pickerList / .pickerGroup / .pickerRow / .pickerTreeRow /
    .pickerUnit / .pickerUnitName / .pickerUnitDetail / .pickerCount / .pickerMore / .pickerFooter /
    .pickerChevronSpacer / .pickerSubgroup / .pickerSubgroupName / .pickerUnitNested /
    .pickerChildGroupRow`。
    其中 `.pickerTreeRow` = 级联树行（左侧固定宽度 chevron + 可伸缩勾选框；与 `.pickerRow` 的唯一区别
    是首子节点不可伸缩），`.pickerChevronSpacer` = 无子节点行/子单元行用来对齐树左缘的等宽占位，
    `.pickerChildGroupRow` = 会话行下面那两个**组行**（「子代理会话」/「附件」，整组可折叠也可整组勾选）。
    组行**不再有** `.pickerCheckboxSpacer`（第一版用 16px 占位撑同构，现在换成了真 `Checkbox`）。
    大分区清单读取中不再用覆盖整个选择器的模糊遮罩，改为在展开的对应分区 `.pickerChildren` 内就地渲染一行
    `.pickerTreeRow` + `Spinner`（与定时备份选择器的行内加载样式一致，不阻塞浏览和勾选其他分区）；`.pickerUnitDetail` = 单元副标题
    （`max-width: 220px` + 省略号，与 `.pickerUnitName` 的 280px 分工：副标题更弱、更短）；
    `.pickerCount` = 「已选 n/m」「N 个文件」这类计数（`font-variant-numeric: tabular-nums`）。
  - 两级树：`.pickerTreeRow`（分区行；三态由 `Checkbox` 的 `indeterminate` 描边框 + 居中品牌色正方形点、
    「部分」徽章与 `已选 n/m` 共同表达）；`.pickerUnit`（单元行，左缩进 18px 表示从属）。
  - **捆绑（lockedWith）**：必须与同组条目同进同出的项显示 `捆绑` 徽章（warn）+ tooltip
    （如 pnpm-workspace ↔ patch 文件，见 issue #35 与 `src/adapters/units.ts`）。
  - **不可细分分区**（`units: []`）不渲染展开按钮，自然退化为整体开关 —— 不写第二套分支。
  - **分区行三态（UI-07）**：`读取中…`（在途）/ `读取失败 · 将整体导出`（该分区清单没拿到，
    引擎按整体导出处理）/ `已选 n/m`。**没读到清单时绝不显示 0/0** —— 那会被读成「这一项没有内容」。
    失败分区逐分区记账（`failedSections: SectionId[]`，不是一个数字），顶部复用
    `picker.unitsUnavailable` 提示；`failedSections` 缺省为空数组。判定**不写在 React 壳里**：宿主
    `/export-preview` 除既有 `sectionsFailed`（计数，必填）外还回精确 id 列表 `failedSections?: SectionId[]`
    （可选字段，旧宿主缺失即回退）；客户端由 API 层 `resolveFailedSections(requested, response)`
    （`src/client/api.ts`，node 可测）把「宿主点名」与「请求了但没回来」的推断取并集（推断复用
    `src/ui/export-flow.ts` 的 `failedSectionsFromResponse`），保持 `requested` 顺序并忽略本次请求之外的 id。
  - **勾选态的唯一口径（2026-09 用户实测：点「全不选」后子项仍然打勾）**：稀疏表示下「不在 `excluded`
    里」只等于「没有显式排除」，**分区整体没勾时同样成立** —— 所以渲染层一律走
    `unitChecked(sel, section, unitId)`（先看分区、再看排除集），分组的三态与计数同口径
    （`groupPickState` / `groupSelectedCount` 必须传所属分区）。直接在组件里写
    `!sel.excluded.includes(u.id)` 会渲染出「分区 已选 0/13、13 个子项却全部打勾」的自相矛盾
    （`src/ui/selection-model.test.ts` 有专门回归）。
  - **设备相关 / 敏感徽章（UI-09）**：`SelectionSection.portability === 'deviceSpecific'` 渲染
    `设备相关` 徽章、`sensitive === true` 渲染 `敏感` 徽章（均 `Badge kind="warn"`）。
    勾选含设备相关分区时，调用方在页内与弹窗内就地渲染 `export.selectionWarnings` 提示
    （**非阻断**）：一键「全选」不得静默把 sessions / pluginFiles / credentialsStatus 勾上。
    portability 来自调用方的分类目录（导出侧 `ExportFlow.categories`）；来源未知时留空 = 不猜、不渲染徽章。
  - **大列表实测（2026-09，真实会话库）**：sessions 为 **631 个单元 / 369.6 MB**，
    整列表在 `.pickerList` 内滚动渲染正常（弹窗不撑长）。
  - **渐进披露（UI-15；2026-09 按用户反馈调整上限）**：`.pickerMore`（居中，「显示全部（共 N 条）」
    按钮，`picker.showAll`）仍在，但 `UNIT_RENDER_LIMIT` 由 **100 提到 1000** —— 真实会话库是
    660 个单元，100 的上限让用户展开后只看到前 100 条，被读成「只有这些 / 只选了这些」，
    必须再点一次才敢确认（用户实测反馈）。现在真实规模**展开即全量**，折叠只在异常大的分区上兜底。
    纯前端方案，**不引入第三方虚拟列表**（AGENTS.md 默认禁止新增第三方 UI 库）；判定下沉为纯函数
    `visibleUnits(units, showAll, limit)`（`src/ui/selection-model.ts`，node 可测）。
    单元数**上万**时再谈虚拟化（届时按 `DEVELOPERS.md` 的「第三方 UI 库准入」7 步流程评估）。
  - **二级分组 + 级联树（2026-09，两轮用户要求：先「按工作区分类」、再「级联展开 + 展开控件放左边」）**：
    `.pickerSubgroup` = 分组标题行（左缩进 18px；标题 `.pickerSubgroupName` 11.5px/600/secondary，
    同行带组内 `已选 n/m` 与「部分」徽章，整组可一键勾选/取消）+ `.pickerUnitNested` = 组内单元
    （勾选框与父分组勾选框同一左缘，标签与父标签对齐 —— 树形层级靠 chevron 与标签缩进表达）。
    **展开控件是左侧的 chevron 图标**（`.iconBtn[data-size="sm"]` 18px + `Icon` 的
    `chevronRight`/`chevronDown`，14px）：右对齐的文字按钮已全部取消（用户明确要求），
    `aria-expanded` / `aria-controls` / `aria-label` / `title` 一个不少（图标按钮必须有可访问名）。
    **级联语义（默认全部折叠）**：展开分区只列出工作区分组；点某个分组的 chevron **只展开这一棵子树**，
    不会一次铺开全部分组。折叠**只影响渲染**：收起的工作区里已勾选的会话保持勾选，
    分组行的勾选框在折叠状态下照常可整组选/取消（不必先展开）。
    约束与语义：① 分组名（工作区标题）与单元名同为**宿主直出字符串**，渲染前必须过 `redact()`；
    ② 分组**只影响展示**，勾选/导出契约仍只认单元 id，`ExportUnit.group` 缺省 = 平铺（skills /
    pluginFiles / self 等分区的渲染零变化）；③ 点一个分组 = **只勾这一组** —— 稀疏表示下
    `toggleUnitGroup` 必须在分区未勾选时把其余单元**显式排除**，否则「勾一个工作区」会静默变成
    「该分区全选」（`src/ui/selection-model.test.ts` 有专门回归）。
  - **分区组标题（2026-10）**：`.pickerGroupTitle` = 只在**分组变化处**插一行的组标题
    （`.pickerGroupTitleName` 11px/600/secondary、字距 0.02em、非首组带 1px 分隔线），与
    `CommandPalette` 的分组标题同一口径：**它不是选项**（更小更淡、不可选中，用 `span` 而不是
    `Checkbox`），否则会被读成「灰掉的选项」。标题顺序 = 调用方给的节点顺序（宿主目录已按
    `EXPORT_GROUPS` 排好，UI **不重排**；`SelectionSection.group` 缺省 = 不渲染标题，
    导入向导 / 市场通道零变化）。
  - **「插件与扩展」组内嵌的插件树（2026-10；同日按用户反馈从「视图切换 tab」改为内嵌）**：
    这一组里的四个插件分区（plugins / pluginFiles / pluginData / pluginAssets）合并成**一棵按插件
    分组的树**，只在其中**第一个出现**的分区处渲染一次（其余成员就地跳过）—— 顺序仍由调用方给的
    节点顺序决定，不引入第二个排序来源；`self`（配置管理器设置）**不在**那四项里，照旧按普通分区行
    渲染。**没有视图切换控件**（用户明确要求移除「按分区 / 按插件」的 tab）：树就是这一组的渲染方式，
    不引入第二个视图状态。搜索把树过滤空时**回落完整树** —— 分区名命中（如搜「插件数据目录」）应当
    仍能看到这一组，否则组标题下面会出现一句自相矛盾的「没有匹配」。
    树仍是**纯展示**：叶子是原来的单元 id，勾选仍走 `toggleUnit` / `toggleSection`；
    `PLUGIN_TREE_SECTIONS` / `isPluginTreeSection` / `pluginTree` / `filterPluginTree` /
    `pluginEntryPickState` / `togglePluginEntry` 住在 `src/ui/selection-model.ts`（node 可测）。
    **入口是一个「插件」区块（2026-10 同日按用户要求补）**：全部插件收在这一行下面，**默认折叠**
    （展开才列出插件；搜索时**自动展开**，否则结果会藏在折叠节点里看起来像「没有匹配」）。
    它的勾选框 = 所有插件名下**存在的**单元（逐个 `toggleUnit`），**不含**两个桶 ——
    桶里是「没人认领的东西」，不该被「全选所有插件」顺手带上。
    **计数与三态的分母用「已知」叶子**（存在 + 还没读到的区域声明，`pluginEntryTotalCount` /
    `pluginTreeTotalCount`）：否则折叠时 1/1、展开（触发了读取）后变 1/3 —— 用户看到的是「数字自己变了」
    （2026-10-17 实测反馈）。`absent`（注册表说有、盘上没有）不进分母，它永远不可勾。
    **勾选会补齐**：清单是惰性的，勾一级区块/插件时它名下可能还有区域没读到 —— 此刻先勾已知的、
    把没到齐的键入队（`applyPluginPendingChecks`），清单到货后自动补勾并出队；绝不「假装全选」。
    取消勾选会把队列里对应的请求一并撤掉（否则到货后又把它勾回来）。
    **桶只有两个**（都在「插件」区块之外、组内同级渲染）：插件分区的其他条目（补丁行 /
    pnpm-workspace.yaml）与 pluginFiles（无归属配置）。**桶有普通分区行同款的三态勾选框**
    （`toggleSection`，2026-10-17 用户要求补）+ 设备相关徽章 —— 整块带走/整块不带不必先展开逐条勾。**「未安装插件的遗留数据」不再单列**
    （用户 2026-10-17 明确要求：不需要看到）——那些单元仍会随该分区整体勾选导出，只是不占一行。
    **不给「读取该分区」按钮**（用户明确要求移除）：**展开就是读取入口**，与其他分区行同一套惰性
    语义；插件清单自己没读到时，展开「插件」区块也会触发读取（`pluginTreeUnreadSections`）。
    **四条语义**：
    ① 插件节点 = `plugin:<包名>` 单元 + 它**声明的**数据区域（宿主下发的 `relatedAreas`，
    静态知识、零数据目录 I/O）；② **不猜归属** —— pluginFiles（白名单文件 + `plugin-config/`）
    没有任何包名信息，整块进「未归属」桶；
    ③ 「注册表说它在哪儿」与「磁盘上真有」分开渲染：分区清单没读到 = `未读取`（不可勾，展开时才读），
    读到却没有该单元 = `无内容`（不可勾）—— 绝不产生幽灵勾选（引擎只带走清单里真实存在的单元）；
    ④ 树节点标签是宿主直出文本（包名 / home 相对路径），渲染前同样过 `redact()`，文案按 `kind` 映射字典键。
  - **树的层级必须「看得出来」（2026-10-17，两轮用户实测）**：只靠缩进不够 ——「未归属到插件的配置」
  下面的 `pet.json` 会被读成同级；而**只给叶子行加缩进也不够** —— 中间层（「插件」→ 某个插件 →
  它的数据目录）会没有竖线也没有缩进，只要有中间层层级就又看不出来。
  定案 = **容器式逐层缩进**：每个 `<Collapse>` 的内容外面包一层 `.pickerChildren`
  （`margin-left: 8px; padding-left: 4px; border-left: 1px solid var(--dsw-alias-border-l1)`），
  层级因此**逐层累加**：父行勾选框 22px → 子层 35px → 孙层 48px（**每层只推进 13px**），
  每层都有自己的竖线，竖线落在父行 chevron 的中线下。`.pickerUnitNested` 只保留 `gap: 4px`（左缘由容器给），
  **分区下的单元行也走这套子行样式** —— 原先用 `.pickerUnit` 的 16px 内缩、比父级勾选框（22px）
  还靠左，正是「看起来平级」的根因之一。
  **间距的第二轮定案（同日）**：第一版 padding-left 14px（每层 23px）被用户判为「子项离父项太远」——
  层级感由**竖线**承担，**不靠大间距**；间距只用 8 / 4 两档（`css-scale-guard` 只放行 §4 的节奏档）。
  **新增任何一层嵌套，必须把该层的 Collapse 内容包进 `.pickerChildren`**，否则那一层会「断开」。
  **组行也必须与单元行同构（2026-11-21，真机截图 + 浏览器实测）**：会话行展开后的「子代理会话」/「附件」
  是**组行**，第一版只放 chevron、不放勾选框 —— 父行勾选框会把文字推右 16+6px，而
  `.pickerChildren` 只推进 13px，组行标题反而比父行**左移 25px**（浏览器实测 80px → 55px），
  用户判为「看不出是对话的子集」。定案 = 组行用 `.pickerChildGroupRow`（`padding-left: 16px`，
  chevron 之后接一个真 `Checkbox`）。**为什么第一版是 18px、现在回到 16px**：父行文字前是
  `checkboxRow` 的 6px gap、组行是自身 flex 的 4px gap，差 2px —— 占位版靠 padding 补；换成真勾选框后
  label 自带 6px gap，收回 2px 才回到同一条对齐线。实测组行 +13.00px、孙行再 +13.00px，与上一条的
  「每层 13px」完全一致。
  **组行现在能勾选（同日第二轮，用户原话「勾选框没有了我需要他们有」）**：勾它 = 对组内每条逐次
  `toggleUnit`（分区成员 / 稀疏排除 / 取消收口 / 附件白名单一字不改，组这一层不另写语义），部分选中时
  `Checkbox` 显示 `indeterminate`（居中品牌色正方形点）。**indeterminate 不是 HTML 属性、点一下会被浏览器清空**，
  所以 `Checkbox` 原语里在 `onChange` 与每次 `checked` 变化时都会同步重设。
  **勾子行连带父对话**：`applyChildUnitParentCoupling` 沿 `parentUnitIds` 向上补父链，父一被勾上就带它的
  全部子单元（与「勾会话带附件」同一口径，界面与包内容不会各说各话）；取消子行不动父。批量动作
  （分区 / 分组 / 全选）`change` 缺省时只做正向闭包，绝不取消任何东西。
- **单元行排版（UI-16）**：`.pickerUnitName` = 中段省略 + `title` 全文（`tailWeightedEllipsis(label, 44)`，
    保留尾部时间戳/版本等区分信息，见 §9 anti-pattern 5）+ `min-width:0 / max-width:280px /
    text-overflow: ellipsis` 兜底 —— 长路径/长会话标题不得撑宽列表产生横向滚动条。
    `.pickerUnitName` 的完整值进 `title`（值是脱敏后的）；`.pickerUnitDetail`（副标题）**只做 CSS 省略、不进 `title`**
    —— 两者分工不同，不要按「都进 title」理解。
  - **无障碍（UI-22）**：展开/收起是原生 `<button>`（复用 `.ghostButton[data-size="sm"]` 样式，
    共享 `Button` 原语不透传额外属性），带 `aria-expanded={open}` + `aria-controls`（指向单元列表容器
    `picker-units-<section>`）。
  - 与 **分区构成** 的分工：那个只读展示、这个可勾选，**禁止合并**。
  - **公告位恒定高度（2026-09，用户实测抖动后确立）**：提示类 Banner **不得**以「条件渲染」的方式直接插进内容流 —— 出现/消失会改变内容高度，垂直居中的弹窗与页面会跳。做法：把互斥的提示合并进同一个 `.noticeSlot`（`min-height` ≥ 单行 banner 盒高，并抵消 banner 自带 `margin`），提示文本用 `.noticeLine` 单行截断（完整文案放 `title`）。**底线：内容一旦会换行，不抖动的保证即失效。**
  - **三处复用同一个组件**（Phase 2 起导出/导入，2026-09 起含市场）：导出页（`mode="export"`，带体积）、
    导入向导 preview 步与**市场条目导入审阅**（均 `mode="import"`，**计划项没有体积，因此不渲染体积、
    也不要编一个数字**）。导入侧的单元由 `PlanItem.unitId`（适配器声明）归并 —— 与导出的 `listUnits()`
    同一套规则。**市场通道与导入页共用同一套选择语义**（默认全选、「全选」含高风险分区），
    差异只由调用方传入的 `highRisk` 回调表达（下一个要点）。
  - **高风险徽章（`highRisk?: (id: SectionId) => boolean`，2026-09 市场通道）**：命中时在分区行渲染
    `高风险` 徽章（`Badge kind="warn"`，`picker.highRisk`，tooltip 为 `picker.highRiskHint`）。
    **缺省不传 = 导出页/导入页零变化**（那两个调用点的分区风险由 portability/sensitive 表达，
    且没有「条目来自公共仓库」这层语义）。徽章**只是标记**：三态、全选、原子组联动仍全部由
    `selection-model.ts` 决定，**不得**在组件里为它写第二套勾选规则。
  - **单元级徽章（`unitBadge?: (section, unitId) => ReactNode`，2026-09 市场通道）**：渲染在单元行
    名称之后（市场传入「将改动 / 已一致 / 不导入」）。为什么开这个口子：市场审阅要在**树上**表达
    「这一项会不会写盘」；没有它，调用方只能在树旁边再铺一份逐项列表 —— 同一批条目渲染两遍正是
    「61 行挤爆弹窗」的根因。**缺省不传 = 导出页/导入页零变化**；文案与语义全部由调用方决定，
    组件不猜、也不为它推导任何勾选状态。
