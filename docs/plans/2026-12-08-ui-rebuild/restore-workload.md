# library-page 6 屏工作量分解（2026-12-09 · 只算不改）

> **状态数口径**：一屏的真实工作量 = 屏数 × 可见状态数。六空间实测 57 屏 = **206 个夹具**（3.6 倍），
> 详见 state-inventory.md。按「同树换数据」判据，实际约 110–130 页。

> 目的：回答「43 屏还要多久」的前置问题 —— 这 6 屏里有多少是**填表**（改 CSS 值）、
> 多少是**重写视图**（补结构）、多少是**改文案**。
> 结论先说：结构差只占 1.7%，且 5 个弹窗屏的结构**已经存在**（我上一批的「结构未实现」判错了，见 §7）。

## 0 数字从哪来（可复现）

```powershell
node docs/plans/2026-12-08-ui-rebuild/audit/harness/build.mjs
foreach ($s in 'library','restore','consult','inspect','delete','pull') {
  node docs/plans/2026-12-08-ui-rebuild/audit/style-diff.mjs --space library-page --screen $s `
    --md docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-$s.md `
    --json docs/plans/2026-12-08-ui-rebuild/audit/out/style-diff-$s.json
}
```

三分法口径：

| 类 | 判定 | 工具字段 |
| --- | --- | --- |
| **样式差** | 元素都在、层次一致，只是 CSS 值不同 | `改` 行折叠后的声明数 |
| **结构差** | 稿有而实现没有的元素/块，或元素数不一致 | `缺 / 多`（另用 DOM outline 复核块级） |
| **文案差** | 元素与样式一致，只有文字/相对时间不同 | `文案`（只比叶子元素、忽略空白） |

## 1 分解表（6 屏 · 默认状态）

| 屏 | 「改」行 | 样式差（折叠声明） | 结构差（缺/多） | 文案差 | 稿声明状态 | 已覆盖 |
| --- | --- | --- | --- | --- | --- | --- |
| library | 0 | 0 | 0 / 0 | 0 | 8 | 1（default） |
| restore | 305 | 115 | 5 / 1 | 12 | 3 | 1（plan） |
| consult | 276 | 121 | 0 / 1 | 13 | 2 | 1（report） |
| inspect | 468 | 170 | 0 / 10 | 18 | 2 | 1（result） |
| delete | 64 | 64 | 2 / 0 | 1 | 2 | 1（file） |
| pull | 78 | 78 | 0 / 1 | 2 | 3 | 1（pull） |
| **合计** | **1191** | **548** | **20** | **46** | **20 种状态** | **6 / 20** |

- **结构差 20 / 1191 = 1.7%**，远低于「5 屏都超过 50%」的预判线。
- 样式差 548 条唯一声明（去重后 442 条，见 §3），是工作量大头。
- 文案差 46 条里，绝大多数是相对时间口径（稿写死「上周 / 3 天前」，实现按冻结时刻算）。

## 2 结构差明细（这才是「要不要重写」的答案）

| 屏 | 结构差 | 判定 |
| --- | --- | --- |
| delete | 缺 2 行：稿有「等宽文件名」一段 + 「只删 exports 里这一份」第二段说明；实现只有一句 `confirmMessage` | **真缺元素**（改一处组件即可，不是重写） |
| restore | `.lb-stat` 13 vs 5、`.lb-group-name` 5 vs 4、`.lb-prow-stat` 7 vs 5 | 计数差：**数据行数不同**（稿 12 条还原 vs 实现 15 条），非结构 |
| consult | 多 1（`.lb-stat` 9 vs 13 的同一徽章重复计入） | 徽章数量：稿 9 枚、实现 13 枚（多出「硬阻断/需处理」两枚），**语义更细，不是缺陷** |
| inspect | 多 10（徽章 8 vs 18、组名 3 vs 7） | 实现把「分区徽章」与「摘要徽章」都算进 `inspectBadge`，计数翻倍；分组 3 vs 3 齐 | 
| pull | 多 1（转圈元素 1 vs 5：Spinner 内部有 4 个 SVG 部件） | 选择器粒度问题，非结构 |

**结论：5 个弹窗屏的结构都在。** 还原 `restore` 的 DOM outline（`audit/out` 里可复跑）：

```
稿 : .lb-stats → .lb-group ×5（.lb-group-head + .lb-prow*）
实现: .restorePlan → .statRow + .restorePlanCard ×4（.restorePlanGroupHead + .collapse > .restorePlanList > .restorePlanRow）
```

分组卡、组头、行、行内 +/- 全有对应物，只是**类名与嵌套层级**不同。

## 3 样式差 548 条不是 548 次修改：根因只有 4 类

442 条唯一声明按「出现屏数」聚合：

| 命中屏数 | 条数 | 说明 |
| --- | --- | --- |
| 5 屏 | 14 | 弹窗壳（边框 0 vs 1px、阴影、overflow）|
| 4 屏 | 15 | 弹窗正文排版（字号 14 vs 12.5、行距、色）与底栏 |
| 3 / 2 屏 | 3 | — |
| 1 屏 | 410 | 每屏独有块（计划统计、维度卡、分组、进度条…） |

**根因 4 类**（改这四处，548 条里大部分一起消）：

1. **徽章只有 1 档，稿有 3 档**：
   - 稿 `.lb-badge` 12px/18、pad 0 6、r5 ← 实现 `.badge` **只对得上这一档**
   - 稿 `.lb-stat` 12px/17、pad 1 7、r6、tabular-nums（restore / consult / inspect 三个屏都在用）
   - 稿 `.lb-dim-score` 12.5px、pad 0 6、r4、tabular-nums（consult 用）
   → 仅 `.lb-stat` 一类就贡献 restore 46 + consult 27 + inspect 37 行。
2. **弹窗壳整套值不同**（14 条 × 5 屏）：稿 `border: 1px --dsh-line`、`radius-lg`、`0 24px 64px .28`；
   实现 `border: 0`、`0 0 0 .5px` 多层阴影。
3. **弹窗正文排版**（8 条 × 5 屏）：稿 14px/`--dsh-fg`、gap 12；实现 12.5px/`text-2`、无 gap。
4. **按钮原语**（弹窗底栏 12 条 × 4 屏）：稿 `.sy-btn` 32 高、pad 0 14、r 12、13px/1；
   实现 28 高、pad 0 10、r 8、12px/1.25。

## 4 每屏真实工作量（按根因去重后）

| 屏 | 独有块 | 估计改动面 |
| --- | --- | --- |
| restore | 计划统计徽章 / 分组卡 / 组头 / 行内 +/- / 路径 | 1 个视图（`RestorePlanView`）内的 5 个类 |
| consult | 维度卡 / 维度名 / 维度分 / 触发项 / 建议横幅 | `ConsultCard` 内 5 个类 |
| inspect | 分组卡 / 组头 / 明细行 / 行前点 / 分区徽章 | `BackupInspectView` 内 5 个类 |
| delete | 正文两段（结构缺） | `ConfirmDialog` 加 1 个可选槽位 |
| pull | 进度轨 / 进度条 / 转圈 / 文件名 | `pull` 那一段 4 个类 |

## 5 状态乘数（别漏）

稿共声明 **20 种状态**，现有夹具覆盖 **6 种**（每屏默认那一种）。下表是「把剩下的 14 种也做到能验收」的相对工作量（以同屏 default 为 100%）：

| 屏 | 状态 | 这状态改什么 | 相对工作量 | 类型 |
| --- | --- | --- | --- | --- |
| library | default | — | 已覆盖 | — |
| library | filtered | 只换数据（来源筛选 + 搜索），样式与行结构同 default | 10% | 数据 |
| library | nomatch | 空结果块（无结果文案 + 提示），替换列表 | 30% | 结构 |
| library | empty | 全空态（插画位 + 标题 + 引导文案） | 40% | 结构 |
| library | loading | 首屏骨架（6 行 skeleton） | 50% | 结构 |
| library | sourcefail | 来源失败提示条 + 降级列表 | 25% | 结构 |
| library | expanded | 行展开详情区（时间线/KV/操作），是**全新块** | 60% | 结构 |
| library | menu | 行内 ⋯ 菜单浮层（位置 + 菜单项） | 20% | 结构 |
| restore | plan | — | 已覆盖 | — |
| restore | diff | 单文件左右双栏逐行对照（新块：行号 + 增删行底色） | 80% | 结构 |
| restore | report | 执行报告（分组列表 + 路径 + 结论） | 40% | 结构 |
| consult | report | — | 已覆盖 | — |
| consult | loading | 取参数与评分中的骨架（5 行） | 15% | 结构 |
| inspect | result | — | 已覆盖 | — |
| inspect | encrypted | 加密包提示（不能分析 → 一句错误 + 说明） | 10% | 文案 |
| delete | file | — | 已覆盖 | — |
| delete | remote | 换标题/正文 + 「命中当前基线」警告盒 | 25% | 结构 |
| pull | pull | — | 已覆盖 | — |
| pull | download | 同一壳换文案（下载而非拉取） | 10% | 文案 |
| pull | failed | 失败横幅 + 边界说明 | 25% | 结构 |

合计：**14 种未覆盖状态 ≈ 4.4 个 default 屏**的工作量（10+30+40+50+25+60+20+80+40+15+10+25+10+25 = 440%）。
其中三块是大头：`library.expanded`（60）、`restore.diff`（80）、`library.loading`（50）。

## 6 建议顺序

1. 先改 2 个共享原语：`Modal` 壳 + `Badge` 三档尺寸（一次覆盖 5 屏的 29 条跨屏声明，并让后续屏不用再各自 hack）。
2. 再按屏补独有块（每屏 5 个类左右，`style-diff` 逐轮收敛）。
3. `delete` 的结构缺（两段正文）单独做，它需要 `ConfirmDialog` 加一个 description 槽位。
4. 状态屏最后做，每屏 1–2 种状态，按 `compare_design` 验收。

## 7 修正：上一批「restore 结构未实现」是误判

上一批我只看了 `compare_design` 的 34% 与两处红框就下结论。实际 DOM outline：

- 稿：`.lb-stats` + `.lb-group`(组头 + 行)
- 实现：`.restorePlan` → `.statRow` + `.restorePlanCard`(组头 + 列表 + 行)

**分组卡存在**。34% 的来源是：① 弹窗宽度 514 vs 520（`.dialogWide` 的 96% 上限压过了 `.dialogLibrary` 的 520）；
② 数据行数不同（稿 12 条还原 / 实现 15 条）；③ 壳与正文的排版值（见 §3 第 2、3 条）。

这条误判会直接影响工期判断（「重写 5 个视图」vs「改 2 个原语 + 5 个类」），在此更正。

## 8 sync-page：配对错位与结构差异（2026-12-09）

### 9.1 配对错位（永久剔除，不计入待改）

| 稿 | 实现 | 实情 |
| --- | --- | --- |
| `.sy-ch-badge`（**纯文字**：12px / `--sy-muted` / `flex:none`，无 padding 无圆角无底色） | `Badge` 药丸（12/18、pad 0 6、r5、四态淡底） | **不是同一个东西**：稿是通道卡头右侧的状态文字（「12 个待推」），实现把它做成了徽章组件。126 行是配对产物。 |

结论：**不改**（硬改它等于把 6 屏的状态文字包进胶囊）。要实现侧对齐，得把那个位置的 `Badge` 换成中性文字，属**组件选择**改动，待裁。

### 9.2 结构差异（不是样式差，单独待办）

| # | 稿 | 实现 | 影响 |
| --- | --- | --- | --- |
| 1 | 「概览」是**带边框卡片 + 5 格计数**（本地待推 / 远端待拉 / 冲突 / 失败 / 设备） | 一行裸数字，标签也不同（「仅远端 / 无法判定」） | `sync-main` 及复用该页头的屏 |
| 2 | 稿有 `sy-select`（「按历史快照同步」下拉） | 实现是图标按钮（刷新快照列表） | `sync-main` |

### 9.3 syncPage 作用域（A 方案）A/B 实测

| 项 | 带 `.syncPage` | 摘掉 | 结论 |
| --- | --- | --- | --- |
| 页头行高 | 58 | 59 | 差 1px |
| 副标题 | 13px / #5b6068 | 11px / #81858c | **本批规则的效果** |
| ghost 按钮 | 82×32 | 70×28 | **本批规则的效果** |
| 渠道卡头各 span | 位置整体下移 3px | — | 同为页头高度传导，**尺寸/字号一字未变** |

即：卡片区那处「文字压字」与 `.syncPage` 三条规则无关（几何只有整体平移，无尺寸变化）。


改了 `Modal` 壳（`.dialogLibrary` 整套管径 + 宽度冲突修复）与 `Badge` 三档，再跑同样 6 条命令：

## 9 第三批结果：共享原语改完之后（2026-12-09 晚）

| 屏 | 改前 | 改后 | 消掉 |
| --- | --- | --- | --- |
| library | 0 | 0 | — |
| restore | 305 | **98** | 207 |
| consult | 276 | **148** | 128 |
| inspect | 468 | **240** | 228 |
| delete | 64 | **44** | 20 |
| pull | 78 | **59** | 19 |
| **合计** | **1191** | **589** | **602（50.5%）** |

- **「两处改动让 5 屏各消 30–45 行」的预测成立**（实测每屏 19–228 行，平均 120）。
- 剩下的 589 行里，**没有跨屏共用的了**：全是每屏独有块的字号/行高/内边距（如 `.lb-prow-path` 12.5 vs 12、
  `.lb-group-head` 的 padding 8 12 vs 0 10），属于「按屏补独有块」阶段。
- `delete` 的结构缺已补（`ConfirmDialog` 加 `description` 槽位），缺/多从 2 降到 0，`compare_design` 47.8% → **7.7%**。

---

# 6 同步页施工单（sync-page，给还原工兵）

> **开工前置**：设计系统官 正在把 `config-manager.module.css` 拆成多文件（用户已定「拆文件」，
> 让两个人能同时写 CSS）。**拆分完成前不要动那个文件**。开工时机由队长通知。
> 拆分完成后两条通道并行：一条 sync + market，一条 library + home + environment。

## 6.1 不要按屏做

13 屏 = **6 个渲染单元**（详见 `restore-class-map.md` §7.2）。同一棵 `SyncPanel` 树服务 5 屏，
同一弹窗壳服务 7 屏。**按组件改，改完再回屏验收**。

## 6.2 施工顺序（按覆盖屏数，不按屏号）

| 序 | 稿选择器 | 覆盖屏 | 声明 | 稿值 → 实现值（`style-diff` 实测） | 备注 |
| ---: | --- | ---: | ---: | --- | --- |
| 0 | **`.sy-dot`（缺元素）** | **10** | 6 | 无 → 无 | **先建元素**，见 §6.4 |
| 1 | `.sy-icon-btn` | 13 | 15 | 28×28 / `--dsh-radius-sm` / transparent | 原语 `iconBtn` |
| 2 | `.sy-svg` | 13 | 8 | 16×16 / stroke 1.6 / round | `lucide` 图标，尺寸走 `size={16}` |
| 3 | `.sy-btn` | 12 | 17 | 见 §6.3 明细 | `Button variant="ghost"` |
| 4 | `.sy-btn-primary` | 10 | 3 | — | `Button variant="primary"` |
| 5 | **`.sy-title`** | **9** | 4 | **18px/600/27px/-0.18px → 13px/700/19.5px/normal** | 差得最狠的一条 |
| 6 | `.sy-head` | 9 | 4 | gap 12→8 / align flow-start→center / wrap nowrap→wrap | |
| 7 | `.sy-meta` | 9 | 6 | 13px muted + **圆点** | 与 §6.4 一起做 |
| 8 | `.sy-ch-badge` | 9 | 3 | — | `Badge` 原语 |
| 9 | `.sy`（栅格） | 8 | 3 | **grid/12px/10px → flex/10px/0** | 容器从 flex 改 grid |
| 10 | `.sy-alert` | 8 | 8 | — | `Banner` 原语 |
| 11 | `.sy-dialog` | 7 | 15 | — | 弹窗壳，7 屏共用 |
| 12 | `.sy-select` | 6 | 16 | — | `Select` 原语 |

**做完 0–9 就覆盖了 8–13 屏**；10–12 是弹窗与控件，覆盖 6–8 屏。

## 6.3 首轮实测数字（8 屏）

`style-diff --space sync-page --screens <8 屏>`：

| 屏 | 行 | **改** | 缺 | 多 |
| --- | ---: | ---: | ---: | ---: |
| `sync-main` | 102 | **97** | 1 | 4 |
| `sync-banners` | 14 | **13** | 1 | 0 |
| `sync-channel-menu` | 56 | **52** | 0 | 4 |
| `sync-workdir` | 56 | **52** | 0 | 4 |
| `sync-v2-tasks` | 37 | **35** | 0 | 2 |
| `sync-diff` | 90 | **88** | 1 | 1 |
| `sync-settings` | 157 | **152** | 5 | 0 |
| `sync-restore` | 75 | **70** | 1 | 4 |
| `sync-confirm` | 32 | **27** | 4 | 1 |
| `sync-conflict` | 46 | **41** | 4 | 1 |
| `sync-channel-config` | 13 | **6** | 7 | 0 |
| **合计（11 屏）** | **678** | **633** | 20 | 15 |

**`sync-settings` 补了 8 条映射后从「1 行 / 0 改」变成 157 行 / 152 改** —— 印证了那一轮
「不是达标，是没映射」的判断。它的差异集中在**弹窗壳**（`.sy-dialog` 的 box-shadow / border 1px /
overflow:hidden），而这套壳 7 屏共用。

## 6.4 `.sy-dot`：跨屏影响最大的缺元素

稿：6×6 实心圆，页头副标题（`.sy-meta`）前的状态点，10 屏都有。实现在 `sectionSubtitle` 里只有文字。

**补它需要三样**：

| 项 | 稿值 | 出处 |
| --- | --- | --- |
| 尺寸 | `width:6px; height:6px; border-radius:50%; flex:none; display:inline-block` | `sync-ui.css` 的 `.sy-dot` |
| 四档色 | `--sy-ok`（#157a46）/ `--sy-warn`（#8f5406）/ `--sy-danger`（#ad2119）/ `--sy-muted`（#5b6068） | `.sy-dot` / `.sy-dot-warn` / `.sy-dot-danger` / `.sy-dot-idle` |
| 布局 | 与 `.sy-meta` 同为 flex，`gap: 6px` | `.sy-meta` |

实现侧要动两处：`SyncPageTop` 的副标题行加一个 span；`module.css` 加一个类（走 `--cm-*` token，
不直接抄 `--sy-*`）。**这是「加元素」，不是「调样式」**，要在 `sync-plan.md` 的差异表里单列。

## 6.5 映射还缺的部分（下一轮补）

1. 设置弹窗一套：`.sy-settings-page` / `.sy-settings-group` / `.sy-settings-row-*` → `settingsPage / settingsGroup / settingsRow*`
2. 任务面板一套：`.sy-task-*` → `SyncConfirmView` 的类
3. 六条默认态 0 命中（`.sy-alert` / `.sy-card-title` / `.sy-card-desc` / `.sy-hint` / `.sy-file` / `.sy-stat-row`）
   —— 稿把 8 种状态写在同一 DOM，`:visible` 过滤后默认态没有；要给 `pending` / `multi` / `snapshot` 各造一页

## 6.6 未量的 5 屏与原因

| 屏 | 阻塞 |
| --- | --- |
| `sync-confirm` / `sync-conflict` | `SyncMergeTask` 依赖 runStore 里的任务会话，夹具未注入（要构造 `SyncStartResponse` 形状） |
| `sync-autosync` | 页签标签是「设置」，与卡上的「设置」按钮**同名**，`textContent.includes` 无法稳定定位第二个 |
| `sync-channel-config` | 入口是卡头 `⋯` 图标菜单（无文本），要先点图标再点菜单项 |
| `sync-push-preview` | 唯一在 store 里的开关（`state.pushPreview.open`），但需要完整 `SyncPushPreviewView` 形状 |

四条都是**夹具问题，不是不可量** —— 下一轮各补一段注入代码即可。


## 6.7 任务面板注入三步法（可复用，别的空间遇到同款直接用）

组件读 store 还是读 props，决定夹具能不能靠数据打开。**三步**：

1. **看它读哪**：`const state = useSyncExternalStore(runStore.subscribe, runStore.getSnapshot)`
   ⇒ 读 store；若只有 `props`，直接传就行，不必注入。
2. **patch 那一片切片**：`runStore.patch({ sync: { confirmSession } })` —— 键与切片同名。
   **渲染前**执行（本夹具放在 `r.render` 之前）。`useState` 局部状态（`settingsOpen` 这类）patch 不开，
   只能点。
3. **照接口字段名造数据**：`SyncStartResponse` 里 `{ syncSessionId, items, needsReview, compatibility }`；
   每项照 `SyncConfirmItem`：`{ itemId, adapter, kind, description, severity, defaultAdopt, adopt }`。
   **漏 `adopt` 勾选态全空，漏 `severity` 徽章不出。** 数据从稿的文案反推（稿写「执行导入 9 项」
   就造 9 条，分组按 `adapter`）。

`sync-conflict` 屏是同一会话 + **不需要点击**：`SyncConflictDetail` 对带 `conflict` 字段的项
**内联渲染**（`SyncConfirmView:406`）。稿的「看三方」按钮实现**故意没有**（入口通向恒空视图）。


## 6.8 `sync-channel-config` 补映射后只有 13 行 —— 是**状态不足**，不是映射不足

补了 6 条第三套映射（`.sy-dialog` / `.sy-dialog-title` / `.sy-form-row` / `.sy-form-label` /
`.sy-input` / `.sy-form-hint` → `[data-cm-dialog]` / `dialogTitle` / `field`(`:not(fieldLabel)`) /
`fieldLabel` / `input` / `hint`）后：**1 行 / 0 改 → 13 行 / 6 改 / 缺 7**。

**远低于 settings 的 157 行，原因不是映射不够**：稿的 **26 个 `.sy-form-row`** 是
**6 种通道态（git / git-pick / git-new / webdav / s3 / gist）合起来**的 —— 稿把 6 态写在同一个 DOM
（`data-for` + `display:none`），`:visible` 过滤后默认 git 态只露少数；实现渲染的也正是 git 态。
比例一算就明白：`sy-input` 稿 18 个、实现 `input` 18 个（1:1 对上），但**可见的只有几个**。

所以这 6 条映射本身是对的（`输入框` 那条 1:1 命中），剩下 7 条「缺」是**被隐藏状态**，不是实现缺元素。

要拿全量必须**给 6 种通道态各造一页夹具**（`?state=webdav` / `s3` / `gist` …）—— 那是 6 屏的量，
不是补映射的量。**这是「状态数 ≠ 1」的屏第一次挡住测量**，后续空间遇到 `data-for` 多的屏要先数状态。

## 6.9 「稿有、实现故意不做」清单（这类不算还原差）

三条，都带实现里的原话注释，**不要派人去补**：

| # | 稿元素 | 屏 | 实现为什么不放（原话） |
| --- | --- | --- | --- |
| 1 | `.sy-track-lg` / `.sy-fill`（确定态进度条） | 3 | 与 SY-01「确定态进度条不做」决议绑定：`7 / 12` 已给确定信息，填充条是视觉冗余；要做须与「视图零内联样式」一起做（`view-04` 从「必须 1 处」改「必须 0 处」） |
| 2 | 「看三方」按钮 | 1（conflict） | `SyncConflictDetail.tsx:64`：「也不放『看三方』按钮 —— 入口通向一个恒空视图，比没有入口更糟」 |
| 3 | 目录级勾选（`.sy-pd-sum` / `.sy-pd-note` 那一族） | 1（push-preview） | `SyncSettingsDialog.tsx:177` / `sync-locales.ts:277`：「同步侧选择面只有分区级（无 includeItems），按目录勾选要扩契约，**已裁不做**」 |

另有一条**能力边界**（不是缺元素，是中性态）：传输层未实现 `probe` 的通道，「该通道不提供自检」走中性 info，
不渲染成失败（`probe-view.ts:8`）。

## 6.10 收敛判据：屏数增、规则数不增 = 组件在复用

**判据**（后续空间通用）：

> 每加一屏或一轮映射，重跑 `style-diff` 看两个数：**「改」行数**与**唯一规则数**。
> **屏数/映射数增加而规则数不增 = 差都落在同一批组件上（健康）**；
> 规则数跟着涨 = 每屏都在引入新组件，施工会越来越慢，要回头看是不是映射切错了。

本轮实测：5 屏 301 改 → 8 屏 407 → 9 屏 586 → 11 屏 **633**，而**唯一规则数始终停在 41 条**（reach≥3 那批）。
新增的 330 条差全部落在同一批组件（页头三件套 / 图标按钮 / 弹窗壳 / 表单行）。

### 8.4 结构差异待立项（本批不做，CSS 规则收完之后做）

| # | 稿 | 实现 | 性质 | 影响 |
| --- | --- | --- | --- | --- |
| 1 | 「概览」= 带边框卡片 + 5 格计数（本地待推 / 远端待拉 / 冲突 / 失败 / 设备），每格「数值 + 标签」 | 一行裸数字，标签也不同（「仅远端 / 无法判定」） | **新建组件**（OverviewCard）+ 文案口径 | sync-main 及复用该页头的屏 |
| 2 | `sy-select`「按历史快照同步」下拉（带「最新」选项） | 图标按钮「刷新快照列表」 | **交互差异**（下拉 vs 按钮） | sync-main |

两条都占 sync-main 19.7% 里的大头；改它们要动组件结构，排在 CSS 规则之后。

### 8.5 卡片区「文字压字」：DOM 侧查过，不是渲染重复

实测夹具：`#root` 只有一个子节点（`viewBody syncPage`），`h3.sectionTitle` 只有 1 个（「远程同步」），
无正在播放的动画。所以不是双挂载 / StrictMode / 动画中间帧。该现象仍待查（可能是夹具数据里通道卡重复 + 差异图的红框叠加视觉效果）。

### 8.6 sync 收尾：四类差异的最终口径（2026-12-09）

| 类 | 含义 | 处置 |
| --- | --- | --- |
| 配对错位 | 稿与实现不是同一个元素（如 `.sy-ch-badge` 纯文字 vs `Badge` 药丸） | 剔除，不计数 |
| 结构差异 | 实现结构不同（缺 head/body 分段、缺概览卡、下拉 vs 按钮） | 立项，不在 CSS 批做 |
| 故意不做 | 实现明确裁决不做 | 剔除，附实现原话 |
| **不可消除** | 实现方式决定（如原生 `input[type=checkbox]` 的 UA 字体/行高/overflow） | 剔除，写清为什么改不掉 |

**不可消除清单（累计）**

| 项 | 行数 | 为什么改不掉 |
| --- | ---: | --- |
| 原生 `input[type=checkbox]` 的 UA 样式（font-family / font-size / line-height / overflow） | **56**（14×4） | 勾选框内无文字，这些属性不产生任何像素；要消掉得换掉原生控件（影响键盘、无障碍、表单语义） |
| 原生 input 的 `color` | 14 | 原生控件不读 `color`，勾选态由 `accent-color` 决定（已按稿设为 `--cm-accent`） |

**弹窗作用域铁律（写给后面所有空间）**

弹窗走 Portal，挂在 `body` 下，**不在页面根类之内** —— 用 `.syncPage` 这类页面作用域对弹窗内容完全无效，表现为「改了没反应」。
弹窗内一律用**弹窗自己的类**做作用域（本空间是 `.dialogSync`）。
