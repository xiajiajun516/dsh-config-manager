# 页面级模式、向导与离线救急台

> 定位：UI 组件、交互模式与文案约束 ｜ 真源：src/client/ 与 DESIGN.md ｜ 最后核对：2026-12-27
>
> 全局设计系统与 IA 骨架见仓库根 `DESIGN.md`。本文件收录首页、产物库、环境、恢复计划预览、冲突解决、路径映射、导出/导入向导、市场审阅、档案与离线救急台（`dcm web`）的页面级模式。

## 页面与流程模式

- **Overview 控制中心**：状态条 → 动作工具栏（主操作 + 活动入口右对齐）→
  最近活动（**首页最后一个数据块**：吃掉剩余高度、列表自身内滚 —— 用户真机反馈「太空旷」后由 fit-content 272px 上限改为填充）。**备份位置与配额整组下线**（首页与设置弹窗都没有，2026-10-06 用户要求；备份目录仍可从产物库行读到的路径得知）
  （fit-content 上限 8 行内滚；成功=绿点降噪，失败/跳过=徽章）。
  - **首用空态**（备份与快照均为空）不走上面这条流，而用 `Stepper`（`.emptySteps` 容器）给出
    **三步主线**：创建第一份备份 → 导出 ZIP 带走 → 在新机器导入回来。步骤序列来自纯函数
    `overviewFirstSteps()`（`ui/overview-view.ts`，有单测），组件不写死顺序与文案；
    首用恒为「第一步 current、其余 todo」——**不做状态推断**，推断属模型层职责。
- 状态条指标段**精确跳转**（v2 重写）：备份文件 / 安全快照 → **产物库并预置来源筛选**
  （`navMetric` 写 `panel: 'library'` + `library.sourceFilter`，只写 panel 会停在默认筛选）；
  定时备份 → **本页开设置弹窗**（它是设置不是对象，不必跳走）；远程同步 → 同步页。
- 健康段仅在「存在未解决恢复事项」时渲染为按钮，直达**环境页「维护与诊断」**；正常态是纯展示 span。
  - 活动行容器 `.activityRows` 取 `flex: 0 1 auto; min-height: 0`（**不可用 `flex: none`**）：
    页面被压缩时列表须随之收缩并自身内滚，否则内容溢出卡片边框（曾实测 274px 内容 vs 205px 卡片）。
- **产物库**（v2）：源筛选 Segmented（全部 / 本机快照 / 备份文件 / 远端快照 / 市场产物）+ **扁平列表**。
  行 = `Chip` 来源标签 + 标题 + 元信息 + 时间；展开态给详情对（`.artifactDetail`）。
  能力集合 `ArtifactCapability = restore|import|pull|install|inspect|download|consult|pin|unpin|delete`
  由 `src/ui/artifact-view.ts` 统一判定（四源共用一份模型），**行只冒泡能力，弹窗由页面级持有**。
  **不做批量操作**、排序只有时间/名称；「改备注」已砍（收益低、状态多）。
  - **高度契约（2026-10-04 用户要求）**：列表 `.artifactList` 与加载态 / 空态 `.libraryListState`
    都是 `flex: 1 1 auto`，**永远吃掉剩余高度**（哪怕只有一两行）；工具栏（`.libraryFilters` /
    `.librarySearch`）与底栏 `.libraryFooter` 是 `flex: none`。行数少时底栏恒贴底，不会吊在半空
    留一大片空洞；内容超出由列表**自身内滚**（页面不整页滚）。
  - **市场条目只有一个动作**：`install`（2026-10-04 用户要求）—— 它打开「逛市场」流程并**直达该条目**
    （下载 + 校验 + 免责 + 分步审阅），与它同入口的「查看与对比」是重复项，已从能力集合里移除。
- **环境**：Segmented 两子视图 ——「档案」（本机概况卡 + 档案列表；启动/停止/复制/删除沿用 v1 判定）
  与「维护与诊断」。
  - **维护与诊断（2026-10-12 重排，用户反馈「太杂乱」）**：顺序 = 崩溃归因 → **状态与待处理事项**
    （SAFE MODE 横幅 / 未解决事项 / 残留锁 / 空态；异常一律在诊断之前）→ 事故处置（救援模式）→
    复制残留 → **诊断三块**（会话体检与「工作区 + 会话回滚」**不折叠**（2026-10-12 用户要求）：卡上常驻标题 / 状态徽章 / 数字摘要 / 主操作，
    台账与体检结果各自搬进弹窗（`{open && …}` 条件挂载）；救援模式那一块仍有 `FoldToggle`，且只在真有明细时才渲染开关。
    **磁盘占用卡同样不参与折叠** —— 它是**固定高度 + 内滚视口**卡（`.diskUsageCard` 三值锁死高度、
    `.diskUsageScroll` 吃掉剩余高度）：折叠①会留下一个固定高的空盒，②会把内滚容器从纵向 flex 链里
    摘出去（`.collapse` 是 flex 项、自动最小尺寸 = 内容高度 ⇒ 撑破卡盒、内容溢出盖住后续卡片，
    2026-10-12 真机截图复现）。
    副标题只在**真有待处理事项**时渲染（`recoveryRequired` 口径）——健康态不再出现
    「检测到一次操作未正常完成…」这句假警报；空态只在**确知没有事项**时渲染（枚举失败 ≠ 没有）。
    页级副标题（档案说明）只在档案子视图下渲染。
- **恢复计划预览（git 风格，2026-09 用户要求）**：计划弹窗从「一行条流水账」改为
  「摘要条 → 状态分组 → 点开逐行对照」三级：
  - 摘要条（`.statRow` + `Badge`）：将被还原 / 新增 / 将被删除 / 卸载插件 / 需人工处理 /
    无动作（各自计数）+ 行数合计（`.diffStatAdd` 绿 / `.diffStatDel` 红）。
  - 分组顺序固定：`changes`（修改+新增）→ `deletes` → `plugins` → `hints` → `skips`；
    **`skips` 默认折叠**（`.diffGroupToggle`）—— 几十条「跳过」不再淹没真实变更。
  - 文件行（`.restorePlanRow`）：状态标签（四态走 `Badge`；`plugin`/`hint`/`skip` 这类非状态标签走 `Chip`）+ 等宽路径
    （`.restorePlanPath`，单行中段/尾部省略）+ 行数（`.restorePlanStat`）+ 展开箭头；
    不可展开的行（插件/提示/跳过）用 `.restorePlanRowStatic`（保留可读性，不置灰）。
  - 展开后为**左右双栏对照**（`.diffTable`：行号 + 内容 ×2，`table-layout: fixed`）：左=当前磁盘内容、
    右=快照内容；成对修改 = 左 `.diffCellDel` 红底 + 右 `.diffCellAdd` 绿底，单侧增/删只着色一侧；
    **行号栏同样按语义着色**（`.diffNoDel` / `.diffNoAdd`：红/绿行号 + 12% 底色），并用
    `box-shadow: inset 3px 0 0` 在**该栏左缘**画 3px 实心色条（左栏 = 整表左缘、右栏 = 两栏分界处）；
    块头 `@@ -a,b +c,d @@` 用 `.diffHunkRow`，**两栏各一格、同一段文本**（编辑器式单文件 diff 的观感）；
    两栏之间的竖线由 `.diffTable tbody td:nth-child(3)` + `.diffHunkRow td + td` 的左边框画（表头仍是
    `.diffNoHead + .diffNoHead`）——只画表头会让正文两栏看起来连成一片。
    **行节奏（2026-10-14 用户参考图）**：`font-size: 12px` + `line-height: 1.5` + 单元格上下 `1px` 内边距
    ⇒ 每行 **20px**。参考图是 22px，但 845px 宽的侧栏里 24 行会折成 35 个视觉行：22px 比宿主给的那一屏高
    一行 ⇒ 表格自己冒滚动条（用户两轮实测），故收到 20px 换掉它。
    块头与正文同档字号（`.diffHunkRow td` 不再单独写 11px），文件头 `.diffFileHead` 同 12px；
    列头 `.diffNoHead` 仍是 11px 的小字幕。正文仍 `pre-wrap` 折行（参考图是横向滚动不折行 ——
    `table-layout: fixed` 下改成不折行会让两栏互相挤压，不采用）。
    **不再截断渲染**（2026-10-15 用户：「为什么最多只能加载 400 行？我需要能完整的加载」）：宿主给多少行就画多少行 ——
    到渲染层的数据已被宿主侧的单文件字节上限收窄（回滚预览 1 MiB / 恢复计划 `maxSideBytes`），
    渲染层再砍一刀只会让同一份数据少半截、而用户无从看到剩下的（原先「最多 400 行对」的上限与
    「只画了前 N 行」话术连同字典键一起删除）。容器复用 `.diffScroll`，
    但**高度按上下文分两档**（2026-10-14 用户实测「22px 行高下一屏只剩 10 行」）：`.diffPane .diffScroll`
    吃满可用高度（`min(80vh, 800px)`，与市场审阅步内区同一上限），**弹窗内**
    （`.dialogCard .diffPane .diffScroll`）回落到列表那条 380px —— 卡片本身只有 600/620px 高，
    撑大会让正文溢出卡片边框。
  - **行号列宽 = 实际最宽行号的位数 + 18px 呼吸**（`maxLineDigits` → `.diffNoColW3/4/5/6` 四档 `calc(Nch + 18px)`，
    `<colgroup>` 固定；那 18px 落在色条与数字之间 —— 行号右对齐，不加时数字贴着 3px 语义色条）：
    fixed 布局下四列平分会让两条行号列吃掉一半宽度、代码列被挤到反复折行；行号列必须只占自身需要的宽度，
    剩余空间由两条代码列平分（`.diffPane` 左外边距归零，别在行号列左侧再留缩进）。
  - **行数统计一律分色**：`+N` 用 `.diffStatAdd`（绿）、`−M` 用 `.diffStatDel`（红）——单条
    `'+{added} −{removed}'` 字典文本无法分别着色，故该字典键已删除，改由 `RowStat` 两个 span 拼装。
  - **逐行差异是单列统一差异**（2026-12-08 用户定案，与同步页 `.sy-rs-diff` 同形）：红减绿增、等宽
    `--cm-fs-base`（12.5px）、左侧 20px 缩进、圆角描边（`.diffUnified` / `.diffUnifiedHead` /
    `.diffUnifiedLine` / `.diffUnifiedSign`，三档色由 `data-kind='del'|'add'|'ctx'` 承担）。
    实现是共享原语 `common/data/DiffTable.tsx` 的 `layout="unified"` 分支 —— **回滚点「查看」与聊天回退预览
    仍用缺省的 `side-by-side` 双栏**（同一个组件的两种布局，不是两套实现），改这个组件必须同时跑
    `src/ui/diff-view.test.ts` 与 `src/client/rollback/rollback-file-changes.test.ts`。
  - **分组头严格一行**（`.restorePlanGroupHead`）：`.groupLabel` 是卡内小节头（`display:block` +
    `margin-bottom:8px`），直接塞进 `.statRow` 会被下外边距顶得与徽章/行数不在同一视觉行，
    故分组头用独立类并复位 `.groupLabel` 的 `display`/外边距。
  - **弹窗不再内嵌「迁移前咨询」卡**（v3，用户要求）：恢复计划弹窗的职责是「这次恢复会改什么 +
    确认执行」，报告改由**独立入口**打开（产物库行 ⋯ 菜单 →「迁移前咨询」，走自己的弹窗）。
    原先的分割线类 `.sectionDivider` 随之删除（只剩这一处引用 = 死样式）。
  - 无法逐行对照时按原因给一句话（二进制 / 过大 / 不可读 / 快照缺内容 / 路径越界），
    两侧一致时显示「无逐行差异」——三种状态都占位，不出现空白面板。
  - 数据来源：宿主 `POST /restore`（dryRun）附带 `changeSummary`（轻量统计，带读取上限），
    单文件 hunks 由 `POST /snapshots/file-diff` 在点开时懒加载 —— 会话类快照几百个文件也不拖死弹窗。
  - 分层：分组/统计在 `src/ui/restore-plan-view.ts`、双栏对齐在 `src/ui/diff-view.ts`（纯函数 + node 单测）；
    行级 diff 内核 `src/utils/line-diff.ts`（零依赖 Myers，**超预算才**降级为整块替换）；
    **保真度预算**：编辑距离上限缺省 2000、回滚单文件按需查看 4000（400 那条老口径会让几千行文件的普通改动
    一律变成「整块替换」＝用户看到的假信号）；预算的时间与内存实测（≤115 ms / RSS ≤+175 MB）与取证见
    `docs/evidence/recovery-console.md`，再往上要换线性空间算法而不是继续加预算；
    组件 `src/client/library/RestorePlanView.tsx` 只装配（v3 随产物库归位搬移）。
  - **双栏表已抽成共享原语**（2026-10-12）：`src/client/common/data/DiffTable.tsx` —— 快照恢复计划与
    「回退预览 → 查看」共用同一副骨架（`.diffTable` / `.diffScroll` / `.diffCell*` / `.diffHunkRow` /
    `.diffNoColW*`），单元格文本**缺省即 redact**（`sanitize` 的缺省值就是 `redact`，调用方只能换成别的脱敏器）。
    **2026-10-14 起多一个可选文件头** `title`（`.diffFileHead` = 路径 + `+A`/`−R`，行数由 `diffLineCounts` 现算；
    **只画路径文字，不画文件类型图标** —— 曾经接过 `RollbackFileIcon`，同日用户改口径「文件路径前面不需要 icon」，
    整条链已撤掉；那颗图标改去画**芯片**（见 §「查看」的芯片段），别再加回文件头）：
    只在调用方**没在别处写过路径**时传 —— 回滚侧栏标签页与聊天/设置页的就地差异块传 path（它们原先各画一行
    `.hint.mono` 路径，已由该文件头顶掉）；恢复计划行自己那格已写路径，**不传**（同一路径不画两遍）。
- **冲突解决**（ConflictList）：选边卡片模式——每项一张卡（`Chip` 适配器 + 等宽描述），
  两个并排 `.choiceCard` 选边（radio 语义，选中高亮），**可见文案取字典**
  `import.conflicts.keepCurrent` / `useImported`（zh「保留当前 / 使用备份」、en「Keep current / Use backup」）；
  批量决策在顶部。每个分区组头右侧同一行另有本组两枚 ghost 按钮（整组保留当前 / 整组使用备份），
  标题超宽省略、按钮不换行，且按钮是折叠开关的兄弟节点（点它不折叠；危险组不再特判）。
  安全：不做值级 diff。冲突明细里的 `current=…` / `imported=…` 是**宿主拼装的标记 + 配置值**
  （settings / providers 已在适配器侧按 `redactSecrets` 掩码，但 MCP 的 `env` / `headers` 等由
  `extractMcpServers` 原样给出）—— 标记本身**从不作为文案显示**，因此**不得**把这一行读成
  「冲突项不含当前值」，UI 侧仍必须逐点过 `redact()`（依据见 §7）。
- **配置更改明细**（`.conflictDetail`）：host 拼接的 `[prefix] current=… imported=…` 单行文本，
  在纯展示层用 `splitConflictDetail` 切成 prefix / current / imported 三段（切分只依赖 host 的
  `current=` / `imported=` 字面标记，两标记互不干扰），渲染为两行（`.conflictLine` +
  `.conflictLine + .conflictLine` 的 border-top 分隔），长 JSON 用 `overflow-wrap: anywhere` 折行。
  **可见的行内标签不是 host 标记**，而是字典文案：`import.conflicts.detailCurrent` / `detailImported`
  （zh「当前 / 备份」、en「Current / Backup」）—— 与代码一致（`ConflictList.tsx` 直接 `t(...)` 渲染，
  host 的 `current=` / `imported=` 永不显示），改文案只改字典。
  **不再用 `<pre>`**：`white-space: pre` 会让长配置横向溢出、出现左右滚动条。
  注意 `.conflictDetail` 亦被 `SyncConfirmView` 的 `<details>` 复用（该处非 pre，不受影响）。
- **路径映射**（`PathMappingForm`）：每条 issue 一块 `.pathRow`，**纵向**堆叠 ——
  「原路径」块（标题 + 等宽路径 + kind）在上、「新路径」块（标题 + input）在下，各自整宽。
  两个块内的标题用块级元素（`.fieldLabel` 无 display 时是行内元素，会与 input 挤同一行）；
  `.pathValue` 须 `white-space: pre-wrap`（长路径折行）。
- **迁移前咨询卡**（`ConsultCard`）：`.consultSection` 包裹「将应用 / 评分维度」两个小节
  （小节间距 10px）；「建议依据」用 `.reasonList`（`flex-basis: 100%`，在 `.banner` 的
  flex+wrap 中独占整行）+ `.reasonLine`（每条一行，重复项以 `×N` 徽章标注，去重见
  `consultReasonGroups`）。`.consultScroll` 带左右 6px 内边距 —— **评分维度行的徽章胶囊
  原本紧贴容器左边框**（实测 inset 仅 1px，即边框本身），必须留内边距。
  - **咨询是独立一页（2026-09，用户要求）**：导入预览拆成两页 —— 第 1 页「迁移前咨询」
    （`ConsultCard` + 「下一步：选择要导入的内容」），第 2 页才是内容选择面板（`ContentPicker`）。
    结论徽章旁恒显示**硬阻断 N 项 / 需处理 N 项**两个计数（`consult.blockers` / `consult.attention`），
    让「为什么是 review / block」可直接核对，而不是只有一个分数 —— 用户实测抱怨过
    「健康评分 89 / 建议：阻止执行」这种自相矛盾的展示（根因：结论曾由分数阈值决定，
    现在只由证据决定，见 `src/core/migration-consult.ts` 的 `HARD_BLOCKER_CODES`）。
- **导出页（Export）**：工具栏（只放「选择要导出的内容」与导出按钮，无图标）→ **安全选项**（`.groupLabel` = `export.security`）→
  **命名行**（`.groupLabel` = `export.naming`）→ 进度/报告 → **「本次将导出」构成卡**
  （最后一个数据块，`Card.fillViewport` + `.compositionViewport` 内滚；合计口径与选择器 footer
  同源 = 同一个 `pickerSummary`，构成行只列真正会导出的分区）。
  - **模式提示已删除**（2026-10 收进提示层 → 2026-11-14 连提示层一起删）：`export.hint`（默认导出推荐分区 + 去哪儿
    调整勾选）只是复述下面「本次将导出」构成卡已逐分区列出的内容，见 §7 t13。
  - **分组标题（UI-11）**：两组输入区（安全选项 / 文件名与备注）外观相同，必须各有分组标题，
    否则读不出边界；文件名的规则说明（UI-12 的 `export.fileNameHint`）挂字段标签的 `title`，备注说明
    （`export.noteHint`，只讲备注存在哪）已于 2026-11-14 删除 —— **常驻的只有非法时的 `.formError`**（`export.fileNameInvalid`，KEEP ①，
    它本身重申了允许的字符集）。UI-12 的「先说明规则后报错」随之改写为「出错时由错误文案重申规则」。
  - **并排字段间距（UI-21）**：`.secretFields` 双列栅格内的 `.field` 归零下边距
    （`.secretFields .field { margin-bottom: 0 }`），分组说明行用 `.groupHintRow`（10px）
    —— 不得用内联 `style` 覆盖（AGENTS.md：style 属性只允许极小修补）。
  - 该卡承担 Canvas 纪律（消灭底部空洞），且**恒常渲染**：无勾选时块内显示
    `export.compositionEmpty`（「无内容可导出」本身就是需要用户看到的状态，整块消失 = 空洞回归）。
  - **未读取的分区不显示 0**（F-03）：`SectionComposition` 的行带 `state`（loading / failed），
    未读到的行显示 `读取中…` / `读取失败 · 将整体导出` + 体积 `—`；只要存在未读取分区，
    合计改用 `export.compositionPartial`（「已读取 … 约 …（含未读取分区，实际不少于该值）」）。
    勾选状态是唯一事实（无「快速/自定义」第二套流程）。
- **导入向导**：6 阶段 Stepper + 分步页面；导入执行页含命令日志面板（`.logPanel`，
  智能贴底滚动 + 「↓ 新输出」提示）。稀疏步骤（选择 ZIP）用 `.sparseFill` **顶部对齐**
  （`justify-content: flex-start`）：内容贴顶、紧跟步骤条，不再垂直居中悬在页面中段。
  - **步骤条的阶段输入（2026-09 修复）**：向导 `step` 一旦进入 `importing`/`result`，它就压过
    `phase`（规则 = `ui/import-stepper.ts` 的 `importStepperSource`）。原因：`phase` 会**停在最后一道
    闸门 `confirm`**（向导流程不回退，也没有「执行/完成」这两个 `FlowPhase`），只看 `phase` 会让
    步骤条在执行中与导入完成后都卡在「4 确认」——用户报告的原始现场。
  - **执行日志面板（.logPanel，2026-09 可读性改造）**：宿主 `RunRegistry.log` 是扁平行流水
    （`▶ item` / `$ dsh plugin …` / `✓|⚠|✗|–|⏭ item`），由纯函数 `ui/import-log.ts`
    （`buildImportLogModel` / `filterImportLogEntries`）**按 itemId 合并成一条记录**：状态行
    按级别着色（`.logLine[data-level='fail'|'warn'|'ok'|'skip'|'running']`），命令与说明缩进为
    `.logDetail`（`data-kind='command'|'text'`），表头显示计数（`.logCounts`：
    成功/跳过/警告/失败）并提供 `.logFilterButton`「只看问题」（警告+失败+进行中）。
    组件在 `import/ImportLogPanel.tsx`；两条脱敏登记点随之指向该文件
    （`plan-text-redaction.test.ts` 的 `import-log-*`）。
  - **兼容性页·可执行文件清单（T2，2026-11）**：分析包内可执行条目（`.exe/.bat/.cmd/.sh/.ps1/
    .dll/.so/.dylib/.bin/.jar`）不再逐条进 `analysis.warnings`（114 个条目的备份会把这一页撑成
    三屏，且同一句话逐条重复）。改为结构化 `executableEntries`（`core/executable-entries.ts`：
    扩展名与分区归属的单一来源，`zip-security` 的解压拦截同源）+ 一个**默认折叠**的块
    （`import/ExecutableEntriesBlock.tsx`）：标题行 = 那句安全说明 + `（N 个）`，整行是 button
    （`aria-expanded`/`aria-controls`，命中面大于单个 chevron）；展开后按分区 applyOrder 分组
    （`sectionLabeler`，未归属组用独立字典键），组头带小计数，组内**只列路径**（`.mono` +
    `redact()`，脱敏登记点 `import-executable-entries`）。样式只用既有档位：
    `.executablesBlock`（1px `--cm-line-1` 框 + `--cm-r-3` + `--cm-surface-1`）、
    `.executablesHead`、`.executablesScroll`（**限高内滚 220px**，与 `*Scroll` 同族，禁止撑长整页）、
    `.executablesGroup(-Head)`、`.executablesPath`（`overflow-wrap: anywhere`，长 node_modules
    路径不撑横向滚动条）。**安全文案留在标题行、不搬进折叠体**（§7 KEEP 类不允许藏在收起态之后）。
  - **结果页布局纪律（用户报告「导入完成后没有完成按钮」）**：结果正文（报告卡 + 收尾清单）
    独占一个滚动区 `.resultScroll`（`flex: 1 1 auto; min-height: 0; overflow-y: auto`），
    收尾操作栏 `.resultFooter`（`flex: none`）固定在底部。**不得**把报告卡与操作按钮放在同一个
    受挤压的 flex 列里：`.reportView` 是 `overflow: hidden` 的 flex 项（自动最小尺寸为 0），
    被压缩后会把底部的动作行**整行裁掉** —— 特征现象是「内容都在、按钮凭空消失」。
    同类清单（收尾清单 `.nextStepsList`）按 §第 8 条限高内滚，避免把结果页撑成长页。
  - **导入结果报告（2026-09 结构化）**：`ReportView` 的 import 分支渲染
    总览徽章（`importTotals`：✓/≈/⚠/✗ 四个数）+「需要你关注」清单（`importProblems`：
    分区 + 计划项 id + 原因，限高内滚）+ 分区明细（`importSectionStats` + `sectionLabeler(t)`，
    不再让用户看见 `pluginFiles` 这类适配器 id）+ 回滚块 + **完整文本报告**（`<details>` 渐进披露，
    仍走 `renderImportReport` 过 `redact()`）。分区显示名走 `report.other` 兜底未知前缀。
    **动作按钮不在报告卡里**：导入的收尾动作（完成/重试）属于向导的 `.resultFooter`。
  - **空选择守卫（UI-05）**：预览步勾选被清空时，`Banner kind="warn"`（`import.nothingSelected`）
    就地提示并禁用「下一步」，确认页的「确认导入」同样禁用 —— 与导出侧 `nothingSelected`
    同一套语义（空选择不推进、也不允许执行成一次「成功但什么都没做」的导入）。
  - **补录密钥页是受控表单（UI-06）**：输入值直接来自 store 的 `secretInputs`（组件不持有输入
    状态），单字段改动经 `mergeSecretInput`（`src/ui/import-wizard.ts`）合并 ——
    该页可来回切换、组件会卸载重挂，**看到什么就提交什么**；否则会出现「回到该页输入框全空
    但旧值仍被提交」与「编辑一个字段丢掉其它 ref 的值」。
  - **确认页（UI-13/UI-14）**：提示语随「失败时整体回滚」勾选状态切换
    （`import.confirm.warning` / `import.confirm.warningNoRollback`）—— 复选框可取消，
    取消后仍承诺「失败时整体回滚」是自相矛盾的文案。确认页同时给出一行
    「将导入 N 个分区 · M 个条目」（`picker.summaryImport`，与预览步选择器**同源**）
    - 被取消项数（`import.excludedByUser`）：最后一道闸门必须能核对。
  - **路径映射页是中性提示（UI-18）**：留空 = 跳过该路径是合法操作且不拦截「下一步」，
    因此计数横幅用 `Banner kind="info"`（文案含「留空将跳过」），**不用 warn** ——
    黄色横幅在首屏会被读成「出错了」（§9 anti-pattern 3），与相邻「解决冲突」页的
    「未决策则禁用下一步」行为刻意不同。
- **配置市场 · 条目导入审阅（MarketImportReview，2026-09）**：浏览条目详情 与「我的配置 → 装回本地」
  **共用同一个组件**（两处此前各写一套平铺分区批准表 + 导入执行 —— 即 AGENTS.md 明确要消灭的
  「同样的勾选框不一样的行为」）。
  - **页面级分步向导（P1 分步 + P2 换载体，2026-09 用户要求）**：`预览 → 选择内容 →（冲突）→ 确认 → 结果`，
    步骤条复用 `Stepper`（`.wizardStepperRow`），步骤序列由纯函数 `marketReviewSteps(hasConflicts)` 给出
    （**有冲突才有「冲突」步**），`nextMarketStep` / `prevMarketStep` 负责前后移动（首尾夹紧）。
    起因是实测 3 分区 / 61 个计划项：「警示 + 级联树 + 逐项摘要 + 冲突 + 按钮」同屏会出现
    **三重滚动**（弹窗自身 + 树内滚 320px + 摘要内滚 380px）。
    **载体是页面，不是弹窗（P2）**：市场侧「列表 → 点「查看详情」→ 免责确认 → 进入向导页」，
    我的配置侧「已上传列表 → 装回本地 → 进入向导页」；两侧都由父页给出**页头 = 标题 + 返回列表**
    （`.headRow` + `Button`），列表视图整块让位（我的配置侧用提前 return 实现，所有 hooks 仍在
    提前 return 之前声明）。Tab 栏（浏览市场 / 我的配置）保留，随时可切走。
  - **步内内容区的高度（2026-09 用户要求，自适应版；2026-10-04 修正 shrink）**：`.marketReviewPage`
    （`flex: 1 0 auto; min-height: 200px`）吃满 `.viewBody` 的剩余高度；**所有步骤的内容区共用同一条高度规则** ——
    `flex: 1 1 auto; min-height: 200px; max-height: 800px; overflow: auto`，适用对象是
    「预览 / 冲突 / 结果 / 确认」的 `.marketReviewScroll` 与「选择内容」的
    `.marketReviewPage .pickerList`（**不改导出页选择器弹窗与导入页的既有规则**）。
    要点：① 高度**随可用空间自适应**，200px 是硬下限（选择步的树曾因纯 flex 收缩压到 ~85px）、
    800px 是上限（超长内容不把步骤撑爆）；② 外层 `.marketReviewPage .pickerRoot` 保持
    `flex: 1 1 auto` 且**不写 `min-height: 0`** —— 保留 flex 项的自动最小尺寸（= 内容），
    否则空间不足时树会溢出根盒、把底部按钮顶到重叠位置；③ 空间不足时**整页由 `.shellMain` 滚动**
    （溢出的后代内容仍可达，不会被裁掉）；④ **`.marketReviewPage` 的 `flex-shrink` 必须为 0**
    （`flex: 1 0 auto`）：shrink:1 会在空间不足时把本页压得比内容矮，内容**视觉溢出**自己的盒子，
    最后一行按钮正好盖住 `.viewBody` 末尾那块 8px 呼吸区 —— 表现为「上一步 / 下一步」贴住底部
    状态栏、零间距（2026-10-04 用户实测截图定位）。
  - **分区小结的行间节奏**：小结卡片复用冲突卡的 `.conflictItem` + `.conflictHead`，**必须**包在
    `.conflictList` 容器里 —— 间距由容器的 `gap: 8px` 提供，`.conflictItem` 自己不带上外边距，
    直接并排会贴在一起（2026-09 实测反馈）。
  - **逐项摘要降维（同一批条目只渲染一遍）**：摘要不再铺 61 行，而是`marketSectionSummaries` 的
    **分区级小结**（一行一个分区：分区名 + 已选 n/m 个条目 + 将改动 / 已一致 + 高风险徽章）；
    逐项信息回到树上 —— `ContentPicker.unitBadge(section, unitId)` 在单元行渲染
    「将改动 / 已一致 / 不导入」。三处判定同源：`marketUnitIndex` / 筛选 / 执行都读同一个
    `isPlanItemExcluded`。
  - **选择步筛选**：复用 `Segmented`（全部 / 将改动 / 高风险 / 未勾选，带计数）。
    **筛选只影响渲染**，不改变勾选语义：`selectAll` 本来就作用于当前可见集合；
    不可细分分区（`units: []`）在任何筛选下都保留 —— 它没有单元可判断，藏起来只会让人以为分区消失。
  - **风险默认态与导入页一致（用户 2026-09 决策）**：默认**全选**（含 plugins / mcp / agentPresets /
    agentInstructions 等高风险分区），原「高风险分区默认不勾、须逐项批准」（`MarketApprovals` 布尔批准表）
    已删除。风险改由三层承担：**就地警示**（已勾选的高风险分区名 + 后果，`review.highRiskHint`）、
    进入向导页前的**免责确认**、以及**导入前快照 + 导入后一键回滚**。
  - **冲突决策**：决策变化后由**宿主重算计划**（`createImportPlan`，与导入向导 `execute()` 同一路径），
    **不在前端改 `planItem.kind`** —— 那等于把 `analyzer.applyItemResolution` 抄一份进 UI。
    未决策的冲突按「保留本机」处理（引擎记为 skipped，不覆盖）。
  - **回滚入口**：`ImportResult.snapshotId`（引擎在导入第一步创建）非空时给 `variant="danger"` 按钮，
    `ConfirmDialog danger` 二次确认后调 `restoreSnapshot(id, false)`，结果列恢复/卸载/失败计数；
    **没有快照就如实说明「无法回滚」，不给假入口**（结果步里呈现）。
  - 状态归属：勾选（`selectionState`，绑 `zipPath` 失效）与冲突决策（`conflictResolutions`）进
    run-store 市场切片（切 tab / 刷新不丢）；旧持久化载荷缺这两个字段时回落默认（全选 / 无决策）。
    **步骤与筛选是纯瞬态**（组件自持，刷新回到第一步 —— 勾选与决策不丢）。
- **事故恢复**：仅在 `recoveryRequired === true` 时显示红色 SAFE MODE 横幅；
  正常态（无待处理事项）不渲染任何横幅——「已恢复正常，可继续操作」绿灯提示已移除
  （恢复成功后的确认由操作结果本身承载，常驻绿灯属冗余噪音）。
- **档案（Profiles，2026-09 语义替换）**：页面 = **DSH 自带 profile** 的管理器
  （`$DSH_HOME/profiles/<name>`），不再是插件自有的「配置快照」。四段垂直结构：
  ①**运行状态卡**（`.kvRow` 显示当前 profile；下接**在跑的实例**清单 —— 数据源是「台账 ∪ 心跳」的合并视图，
  所以手动 `dsh web` 起来的实例也在这里：每条 = 档案名 `.mono` + 「端口 N」（心跳没端口就省略）+ 来源标签
  （`当前实例` / `本插件启动` / `其他实例`）+ `打开`（`Button href` 新窗口，**只有本插件启动的才有带 token 的 URL**）
- `停止`（**当前实例禁用**：停自己会死在响应途中，tooltip 指向「关窗口」）；没有实例时一行 `.hint` 说明
  「点档案行的启动会另起一个独立实例」）；**没有实例 = 空态提示，绝不显示悬空的「下次启动」标记**
  （2026-09 移除：DSH 根本没有「默认 profile」状态，那个标记只会让用户以为切换成功了）；
  卡下是**启动/停止的反馈横幅**：非 web 形态被点「启动」→ `Banner kind="warn"` + 等宽终端命令
  `dsh --profile <name>` + 复制（**不静默失败**：发按钮却不告诉用户为什么不行最糟）；
  新实例就绪 → `Banner kind="ok"` + 「打开新实例」+ 复制带 token 的 URL；未就绪 → `Banner kind="warn"`
  - 逐条告警 + 日志路径（`.kvRow` + `.mono`），绝不谎报成功；
  ②**新建卡**（name `.input` + 模板 `.select` + primary 按钮，非空即内联 `.formError` 校验）；
  ③**列表**（`.listHeaderRow` = 标题（`title` = `profiles.list.hint`）+ 统计 + 刷新 —— 2026-10 迁移后
  **不再下接一行 `.hint`**；同一键仍保留在行内可点信息区的 `title=`（KEEP ⑥ 防截断全量提示）；
  行 = `.profileRow` 内 `.profileRowHeader`：左为**整块可点信息区** `button.profileRowMain`（两行：
  `.profileRowTitle` = 档案名 `.profileRowName` + `.badgeRow` 徽章组（当前运行 / `:端口 运行中` / 形态 / 损坏），
  `.profileRowMeta` = **计数摘要**「N 个层 · patch M 条 · 依赖 K」+ node_modules + patchReload + 更新时间），
  右为 `.actionRow[data-inline]` 操作组（**启动 / 停止 / 当前运行** 三态之一 / 复制 / 重命名 / danger 删除）；
  **同一个位置按运行状态换形态**（判据 `profileRowAction`，UI 不得各写一份）：该档案没有实例 → `启动`
  （primary，唯一真正生效的切换动作，见 README「档案」节的根因说明）；有实例在跑且**不是自己** → `停止`
  （ghost，先 `ConfirmDialog`：本插件启动的说「会中断那个实例里的会话」，别的实例/手动启动的说「停止会关闭那个实例」）；
  **就是当前这个实例** → `当前运行`（禁用，tooltip 指向关窗口）——**绝不给第二次「启动」**（同名多开是用户报过的 bug）；
  **进行中态是页面级状态**（`launching/stopping/creating/renaming/deleting` 住在 run-store 的档案切片里，见 `AGENTS.md` 状态管理）：
  按钮就地换成 `Spinner`（`启动中…` / `停止中…` / `创建中…`），同一时刻其余启动/停止按钮一律 `disabled`；
  **切页签（组件卸载重挂）不丢**（模块级单例 + 订阅），**刷新不恢复**（发起请求的页面已随刷新销毁——重放一个等不到回执的转圈只会骗人）；
  启动回执横幅（带认证 URL）同理只在内存，须由用户点「关闭」收起；
  **复制档案**（行内 `复制`，源档案在跑也能复制）→ `ConfirmDialog`：副本名 `.input`（预填 `suggestCopyName` =
  `<name>-copy`，被占用顺延 `-copy-2`…；超长只截前缀，免得一打开就吃 tooLong）+ 源档案有 node_modules 时给
  `Checkbox`「同时复制 node_modules」（默认勾选；`.hint` 如实写代价：与源档案同体积、实测 285 MB ≈ 30 秒；
  不勾选则只搬清单与 patch、秒级完成）；回执走 `Banner`：无告警 `ok`，缺依赖 `warn` + 安装命令
  `dsh plugin --profile <副本> install` + 复制按钮（**副本不能启动必须当场说清**，不静默成功）；
  **行内绝不铺开包名清单**：web 档案 13 个 bundle 名的实测回归会把元信息挤成窄列；
  完整清单只在详情弹窗展开（`profileRowFacts` 只给计数）。
  ④**详情弹窗**（`.detailLines` 逐行列 bundle 层（带序号 = patch 应用顺序）与依赖（按包名排序），
  概览徽章组给形态 / 层数 / patch 条目与体积 / patchReload / node_modules / 更新时间 + 目录 kv +
  损坏告警；其后是只读原文：`package.json` 与 `cordis.patch.yml` 进 `.reportScroll` + `<pre class="reportText">`，
  **两处原文均先过 `redact()`**，见 §7）。
  - 新增原语类：`.listHeaderRow`（表头行：`.groupLabel` 归零下边距、`.cellMeta` 占余宽）、
    `.badgeRow`（`inline-flex; flex: none`，徽章不与档案名抢宽）、`.actionRow[data-inline]`（同排操作组，去块级外边距）、
    `.profileRowTitle` / `.profileRowName`（名字省略，徽章不压缩）、`.profileRowMeta`（单行省略的计数摘要）、
    `.detailLines`（详情弹窗内清单：flex column + 等宽）。
  - 删除 = **物理删除目录**（含 node_modules，不可恢复）→ `ConfirmDialog danger`；目标为当前运行中的
    profile 时额外渲染 `Checkbox`（`profiles.deleteCurrentConfirm`），未勾选点确认只就地报错、不执行。
  - 旧的「切换预览」弹窗（计划项 diff + 咨询卡）随该功能一并移除；
    `ConsultCard` 仍在导入向导使用。

- **离线救急台（`dcm web`，2026-11 迭代，独立于 DSH 设置弹窗）**：这是**唯一不挂在 DSH GUI 内的界面** ——
  DSH 都起不来时它要在浏览器里可用，所以它**不消费 `--dsw-*` token、也不走 CSS Modules**：样式内联在
  `src/cli/web/page.ts` 的 `STYLE` 常量里，由**服务端直出 HTML + 一段 sha256 钉住的内联脚本**（CSP `default-src 'none'`）。
  仍遵守本文件的精神与结构：
  - **颜色与阶梯色板（2026-11）**：13 个语义色 token（`--fg/--muted/--bg/--card/--surface/--line/--accent/--accent-hover/--on-accent/--ok/--warn/--bad/--scrim`）
    - 2 个亮色专属圆角 token（`--radius: 8px` 卡片、`--radius-sm: 6px` 按钮与输入），暗色通过 `@media (prefers-color-scheme:dark)`
    与 `:root[data-theme="dark"]` 两处逐字同源覆盖并由 `R3-02` 守卫（两套全项 AA ≥ 5.3:1）。
  - **设计与视觉刻度（迁移说明见 `docs/architecture/cli-rescue-console.md`）**：
    ① **自研阶梯色板 + 保留 Carbon 交互无障碍纪律**（2px `--accent` 焦点环、40px 按钮高度、无框底线输入框、句首自然表头、系统字体栈）与 Raycast 三阶底色思路；
    ② **层次靠阶梯与留白，不靠边框**：取消卡片 / 动作卡 / 页脚 / 主题开关外框，全样式表仅保留页头底线与表行底线两处纯分隔边框（≤10），`.banner`/`.gateCard` 用 4px 内嵌左侧提示条；
    ③ **收敛尺度**：字号严格 4 档（12 / 13 / 15 / 20px，行高 1.5–1.55），边距严格 6 档（4 / 8 / 12 / 16 / 24 / 32px），同屏至多 1 个 `.btnPrimary` 主色按钮；
    ④ **三态主题（自动 / 浅色 / 深色）**：页头三方按钮 + cookie `dcm-theme`（不用 `localStorage`），首帧前 `<head>` 内脚本落盘 `[data-theme]`，禁用 JS 时 `:root[data-dcm-js="1"]` 隐藏开关；
    ⑤ **加载与微反馈**：表单提交按钮内联 `.btnSpinner`（`执行中…`），路径与 CLI 命令带 `[data-dcm-copy]` 一键复制微反馈，跨页切换走 CSS `@view-transition{navigation:auto}` 与 180ms 展开过渡；全部尊重 `prefers-reduced-motion: reduce`。
  - **结构与处境分组导航**：顶层 `<nav class="sitNav">` 按用户处境归为 3 组（`状态总览` / `救援动作` / `检查`，全部由 `CONSOLE_PAGE_NAV` 单一事实源派生，禁用 JS 时原生 `<details>` 仍可展开）；
    首页**第一屏**只回答「DSH 现在能不能起」+ 最多 3 张按当前症状排序、带「什么情况下点它」说明的建议卡；能力边界、全量 8 入口清单、快照/备份产物与环境路径详情折叠进**第二屏** `<details class="foldCard" data-dcm-persist>`；390px 窄屏下布局自动单列/横向表滚动且不溢出。
  - **写动作三阶段与安全门**：所有写动作页顶部渲染 `① 预览与前置检查 → ② 显式确认 → ③ 执行结果` 步进条，服务端直出 `<details open>` + `<form method="post">` + 一次性 token（有 JS 时渐进升级为 `<dialog>`；禁用 JS 原样可提交），结果页按 `ok`/`bad` 分色；展示文本恒经 `esc()` 先 `redact()` 再转义（仅能力 URL 例外走 `escCapability()`）。
