# 三页组（运行中 / 迁移历史 / 关于）—— Phase A 实现差异表

> 空间：`three-pages` **7 屏 / 15 个声明状态**（4 + 1 + 4 + 4 + 1 + 1 + 0）。
> 方法照 `home-lib-plan.md` / `env-pilot-plan.md` §10：**两侧都脚本实测**，不目测。本轮**零代码、零样式改动**。
> 写于 2026-12-08 · 前置快照 `refs/agent-checkpoints/20261208-234713-three-S7-PhaseA`。

## 四个数（先交这个）

| 项 | 值 |
| --- | --- |
| `已实现` | **6 屏**（TP-01 · TP-02 · TP-03 · TP-04 · TP-05 · TP-06） |
| `部分` | **1 屏**（TP-07 首页 · 最近活动局部稿） |
| `缺失` | **0 屏** |
| `功能缺` | **0 条** |
| 另有「待裁」 | **1 条**（T-1，继承 `home-lib-plan.md` 的同一条，已裁「不补」） |

**判定规则（写死，便于复核）**：

1. 状态列只看两件事 —— ① Mockup 的 `data-for` 声明在代码里**有无对应渲染分支**；② 有没有**已定案的形态**未落地。
2. **控件级 / 文案级缺失只记「差在哪」+ `类型`，不升状态** —— 否则 7 屏会全部变「部分」，表就没有分辨率。
3. 命名与文案**不升状态**：它不改任何 `data-for` 分支，也不改形态。但**已裁未落**的 7 个字典键单列在 §5，因为它们不是「差在哪」而是「已经决定要改、还没改」。

## 0. 两侧取证方式（可复跑）

| 侧 | 做法 | 产出 |
| --- | --- | --- |
| Mockup 状态 | `.tmp/tp/states.mjs` 读 `.tmp/design/three-pages/*.html` 的 `<meta name="dsh-states">` + `data-for` / `data-state` / `data-go` | 7 屏 / 15 状态（见 §2 各屏首列） |
| Mockup 结构 | `.tmp/tp/mockup.mjs` 剥 `<style>/<script>`，按 `data-slot="main"` 起解析：可见文案 + 带 `data-for` 的标签大纲 + 控件计数 | `.tmp/tp/mockup.out.txt`（311 行） |
| 产品 | 逐个组件读源码 + `.tmp/tp/counts.mjs`（行数）、`.tmp/tp/naming2.mjs`（字典键现值）、`.tmp/tp/shell.mjs`（样式类归属） | 本文件所有 `file:line` |
| 样式归属 | `.tmp/tp/shell.mjs` 复算 `PAGE_SHELL`（与 `css-layout-only-guard.test.ts:110` 同算法） | 105 类 → 24 在 / 81 不在（§10） |
| 孤儿类 | `.tmp/tp/deadv2.mjs` + `.tmp/tp/deadspan.mjs`（只认 `css.<name>` 真实调用，不认注释） | 15 类 / 22 块 / 127 行（§6） |

> `.tmp/**` 是 gitignored，不进库，所以下文只引 `.tmp/design/three-pages/` 的**文件名与状态名**，不引它的行号；产品侧一律给 `file:line`。
> **判定基准 = 工作区当前内容**（`git status` 里 `src/client/{common,history,about,home}` 与我这几屏相关的文件无未提交改动；他人未提交改动不落在本 7 屏的落点上）。

## 1. 7 屏归位

**这一组不是页**（派活前置情报，已逐行复核）：

```ts
// src/client/run-store.ts:87
export type PanelId = 'home' | 'library' | 'sync' | 'environment'   // 4 个页
// src/client/run-store.ts:95
export type TaskKind = 'export' | 'import' | 'market' | 'runs' | 'history' | 'about' | 'sync-merge'
```

`origin: PanelId`（`:100`）记发起页，面板只在 `panel === task.origin` 时渲染；`task` **不进持久化**（`parsePersistedState` 之后 `task: null`，`:1486`）。所以本 7 屏**不碰导航、不碰页 id、不进 `parsePersistedState`**。

| 屏 id | 名称 | TaskKind / 归属 | 落点（组件 · export · file:line） | 形态 | 性质 |
| --- | --- | --- | --- | --- | --- |
| TP-01 | 运行中（运行中心） | `runs` | `common/RunsCenter.tsx` · `RunsCenter` · `:67`（458 行） | task 面板 | 独立屏 |
| TP-02 | 运行中 · 终止导入决策 | `runs` | 同文件 · `RunCancelDialog` · `:364`（Modal `:378`） | modal | **同屏另一状态**（TP-01 的 `dialogRun !== null`） |
| TP-03 | 迁移历史 | `history` | `history/HistoryPanel.tsx` · `HistoryPanel` · `:69`（486 行） | task 面板 | 独立屏 |
| TP-04 | 关于 | `about` | `about/AboutPanel.tsx` · `AboutPanel` · `:84`（359 行） | task 面板 | 独立屏 |
| TP-05 | 关于 · 更新到新版本 | `about`（挂载在 TP-04 内） | `about/PluginUpdateDialog.tsx` · `:58`（187 行） | modal | 独立弹窗（`AboutPanel.tsx:341` 条件挂载） |
| TP-06 | 关于 · 更新内容 | `about`（挂载在 TP-04 内） | `about/ReleaseNotesDialog.tsx` · `:81`（271 行）+ `about/ReleaseBody.tsx` · `ReleaseBody` · `:103` | modal | 独立弹窗（`AboutPanel.tsx:323`） |
| TP-07 | 首页 · 最近活动（局部稿 X1） | **首页局部稿**（不是 TaskKind） | `home/HomePanel.tsx` · 活动卡 `:563`（731 行）+ `ui/overview-view.ts` · `overviewActivity` · `:346` | page 内区块 | 独立屏（首页最后一块数据，非面板） |

**两处「一屏多状态 / 一屏多载体」要说清**：

- **TP-02 不是独立屏**。它是 TP-01 的一颗 Modal，模型在 `src/ui/runs-view.ts:186` `cancelDialogModel()`；`screen-map.md` 记的 `surface=modal` 正确，但它没有自己的 `TaskKind`。
- **TP-05 / TP-06 挂在 TP-04 里**，不是三个独立 TaskKind。二者都由 `AboutPanel` 的本地 state 控开关（`:86` `releaseNotesOpen`、`:92` `updateDialogOpen`），不走 `run-store`。
- **TP-07 用的是首页的 `PanelId='home'`**，与 `runs` 是**两套数据**：`runs` = 宿主 `/runs` 内存态（终态 30 分钟被 prune，`RunsCenter.tsx:11-12`）；`history` = 持久审计。首页活动块读的是后者（`HomePanel.tsx:226` `historyApi.list`）。

## 2. 7 屏实现差异（核心）

### 2.1 运行中（`runs`）2 屏

| 屏 | Mockup 核心内容（控件 + 状态） | 产品现状（组件 · file:line） | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- | --- |
| **TP-01** | **4 态**：`live` 有任务在跑 · `attention` 环境锁需处理 · `empty` 全部结束 · `error` 读取失败。三张卡：① 环境锁（标题 + 「需处理」徽章 + 一句说明 + `回收残留锁` danger 钮）② 导入（标题 + 「执行中」徽章 + 相对时间 + 执行日志 6 行 + `收起` + `跳过当前` + `终止` danger）③ 恢复快照（相对时间 + 「已应用 27 项 · 剩余 8 项」）。空态 2 句（去哪看 + 去迁移历史）。错误态 = 结论句 + `重新读取` + 「列表仍在屏上，只是没能刷新」 | `RunsCenter.tsx`：`:238` 汇总行（`:239` 标题 + `:240` 运行中徽章 + `:241` 待你选择徽章）、`:245` 读锁失败 warn、`:248` `LockCard`（`:429`，attention 才给回收钮 `:451`）、`:251` 错误 `Banner`、`:252` 骨架、`:253` `Empty`、`:254-342` 卡片循环（`:259` 卡头 / `:261` 状态徽章 / `:262` 待决策徽章 / `:264` 相对时间 / `:268` 进度行 / `:276` 状态字 / `:282` 四计数 / `:292-298` 日志尾 8 行 / `:301-313` 等终止与卡住提示 / `:314-339` 动作组） | **已实现** | ① **面板标题仍是「活动记录」**（`task.title.runs`，`locales/sessions.ts:20`），稿为「运行中」；② 稿上「执行日志 · **收起**」未做 —— 产品日志尾常驻 8 行（`RUN_CARD_LOG_TAIL`，`runs-view.ts:68`），无折叠；③ 错误态缺 `重新读取` 钮与「列表仍在屏上，只是没能刷新」一句（产品靠 1.5s 轮询自愈 `:133`，用户看不见入口）；④ 汇总行多两枚计数徽章（稿无）；⑤ 进度行 + `data-status` 状态字是**产品超集**（稿只有「执行中」一句） | 视觉差 |
| **TP-02** | **1 态**（弹窗打开）。标题「终止导入」· 代价句「已应用 12 项，还有 2 项待写入。选一个处置方式…」· 两选项（`推荐` tag + 一句代价）· 「保留」的诚实边界 alert · `取消` / `确认终止` | `RunsCenter.tsx:364` `RunCancelDialog`：`:378` Modal、`:381` 代价句（`runs.cancelCost` / 未知时 `runs.cancelCostUnknown`）、`:382-398` 两选项（`:394` 推荐 tag）、`:400` `Banner` 诚实边界（`runs.cancelKeepWarn`）、`:402-406` 页脚；模型 `src/ui/runs-view.ts:186` | **已实现** | ① 标题 `runs.cancelTitle` = 「终止这个任务」，稿为「终止导入」；② 取消钮 `runs.cancelAbort` = 「继续运行」，稿为「取消」；③ 稿的代价数字是静止样例，产品在宿主未上报计数时退化为「已应用项数未知」（比稿更诚实，**保留**） | 视觉差 |

### 2.2 迁移历史（`history`）1 屏

| 屏 | Mockup 核心内容（控件 + 状态） | 产品现状（组件 · file:line） | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- | --- |
| **TP-03** | **4 态**：`ready` 有记录 · `corrupted` 有损坏条目 · `empty` 筛选无结果 · `loading` 首屏骨架。概览「128 次操作 / 共 2360 条 · 显示最近 500 条」· 损坏两档（结论句 + `看是哪 2 个` 钮）· 工具行（类型 / 结果 / 时间 + `导出`）· **按 kind 分组**列表（组头 = 小标题 + 延伸细线 + 计数；行 = 时间 72 / 结果 60 / 摘要 1fr / 分区 auto）· 空态（「换一个类型，或清掉搜索词。历史本身有 128 条。」+ `清空筛选`）· 自动清理行（保留 N 条下拉 + 现有 N 条 + `立即清理`） | `HistoryPanel.tsx`：`:181-236` 骨架（逐块照抄真实几何）、`:238-245` 错误、`:286-291` 4 枚统计徽章、`:294-299` 窗口提示、`:302-328` 损坏横幅 + **常驻文件名清单**（`:317`）、`:333-357` 自动清理行、`:360-434` 过滤行（三下拉 + 搜索 `:391`）与 `:403-425` 刷新 / 导出 JSON / 导出 Markdown、`:427` 导出失败常驻、`:437-438` 空态、`:446-464` 分组列表（`:450-454` 组头两枚 Badge）、`:466-486` 行（`:478` 时间 / `:479` 结果徽章 / `:480` 分区 / `:482` 摘要） | **已实现** | ① 空态只有一句 `history.empty`=「暂无迁移记录。」，缺「历史本身有 N 条」与 `清空筛选` 钮；② 损坏项是**常驻展开**文件名（稿是 `看是哪 2 个` 钮，产品更强），但计数文案是「N 条已跳过 · 不参与导出」而非稿的「N 个历史文件读不出来」；③ 组头是两枚 Badge，稿是「小标题 + 延伸细线 + 计数」；④ 概览是 4 枚徽章（总数/成功/失败/跳过），稿是「128 次操作」+ 合一句；⑤ 导出是两颗（JSON / Markdown），稿一颗（**超集**，见 §8-3） | 视觉差 |

> 分组口径**与稿一致**：稿的组头取自 `build-pages.mjs:252/257` 的 `hiGroup('导入', 3, …)` / `hiGroup('自动同步', 2, …)`，产品 `groupByKind`（`ui/history-model.ts`）同义；不是「按天分组」。

### 2.3 关于（`about`）3 屏

| 屏 | Mockup 核心内容（控件 + 状态） | 产品现状（组件 · file:line） | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- | --- |
| **TP-04** | **4 态**：`upToDate` 已是最新 · `available` 有新版本 · `loading` 读取中 · `error` 读取失败。错误条 + `重试` · 4 枚徽章（官方 / v / DSH / 平台）· 插件版本卡（当前 + 已是最新\|有新版本 + `立即更新` + 重启说明 + 终端命令 + 上次检查 + `检查更新`\|`重新检查`）· 相关链接（仓库 / 文档 / Issues / 更新内容 + 作者）· 命令行救援工具（可见徽章「DSH 挂了也能用」+ 安装命令 + `CLI 文档`）· 访问范围（说明 + `去维护与诊断`） | `AboutPanel.tsx`：`:160` Skeleton、`:162` `ErrorBanner` + 重试、`:165` 4 徽章、`:175` 诊断位、`:191` 复制环境信息、`:203-262` 更新卡（`:209` upToDate / `:210` applied / `:213` available / `:218` failed / `:223` 立即更新 / `:229` 命令 / `:243` 检查\|重新检查 / `:255` 上次检查 + 来源）、`:265-290` 链接卡（`:271` Star / `:273` 四链 / `:279` 作者）、`:293-313` CLI 卡（`:295` 命令 / `:300` 命令清单 / `:310` 文档）、`:317-320` 访问范围卡 | **已实现** | ① 访问范围卡缺 `去维护与诊断` 钮（动作已存在，见 §3-4）；② 「DSH 挂了也能用」在稿上是可见徽章，产品只在标签 `title`（`:294`）；③ 缺稿上「也可以在终端里更新（钉精确版本）」一句（现为 `about.update.commandHint`=「装完需重启 DSH」）；④ 卡头用 `span.groupLabel`，而 `SectionTitle` 原语带 `tooltip`/`action` 两槽（见 §7-3）；⑤ 产品**多**：诊断位、复制环境信息、Star 钮、已更新到 vX 徽章、缓存/刚查来源标注 | 视觉差 |
| **TP-05** | **1 态**（`available`）。弹窗「更新到 0.14.1」· 当前 → 目标 · 「本次更新 · 2026-12-06」· 精确版本说明（「装的是 npm 上的精确版本…装完提示重启，不会自己重启」）· `取消` / `立即更新` | `PluginUpdateDialog.tsx`：`:115` Modal（`:120` `cardStyle` 640）、`:126-130` 版本行、`:132` 说明骨架、`:139` 拉取失败（**不阻塞更新**）、`:148` 无说明、`:152-161` `ReleaseBody` + 两个 GitHub 钮、`:163` 更新失败、`:165-170` 已装好 + 重启提示、`:173-184` 页脚（done / applying / 双钮三态） | **已实现** | ① 缺「本次更新」小节与**发布日期** —— 数据在 `FormattedRelease.publishedDateStr`（`ReleaseNotesDialog.tsx:62` 在用），本弹窗只传 `body`（`:155`）；② 缺「装的是 npm 上精确版本」这句；③ 尺寸走 `cardStyle` 而非 `Modal wide`（`Modal.tsx:65` 有 `wide`） | 视觉差 |
| **TP-06** | **1 态**（`upToDate`）。弹窗「版本更新内容」· 版本卡（v0.14.0 `最新` + 日期 / v0.13.2 `预发布` + 日期）· 常驻提示「继续向下滚动会加载更早的版本」· `在 GitHub 查看全部` / `永不提示` / `确认` | `ReleaseNotesDialog.tsx`：`:186` Modal、`:210` 骨架、`:217` 错误（重试 + 去 GitHub）、`:232` 空、`:236-244` 版本卡（`:41` `ReleaseCardView`：`:56` 最新徽章 / `:59` 预发布 / `:62` 日期 / `:67` 单版本外链）、`:246` 加载更多 spinner、`:253` 已加载全部、`:258-268` 页脚三钮 | **已实现** | ① 稿的**常驻**提示「继续向下滚动会加载更早的版本」缺 —— 产品只在加载完时给 `allLoaded`（`:253`）；② 尺寸同 TP-05；③ 产品**多**：错误态重试、单版本外链、allLoaded、空态 | 视觉差 |

### 2.4 首页局部稿（TP-07）

| 屏 | Mockup 核心内容（控件 + 状态） | 产品现状（组件 · file:line） | 状态 | 差在哪 | 类型 |
| --- | --- | --- | --- | --- | --- |
| **TP-07** | **无 `data-for`**（静态局部稿，`states` 不声明）。只画首页「最近活动」区块：标题 + **`来自迁移历史` 标注** + 右上 **`查看全部`**（`data-go="task.kind=history"`）+ 4 列行（时间 / 动作 / 详情 / 结果）+ 10 行样例 | `HomePanel.tsx`：`:563` 活动卡、`:564-568` 卡头（`:565` 标题，**无来源标注、无查看全部**）、`:573-579` 列头、`:582-590` 骨架、`:592` 空态/不可用、`:596-641` 行（`:608` 时间 / `:614` 动作 / `:615-623` 摘要 + 复制 / `:624` 结果）、`:431-440` `resultNode`；数据 `overviewActivity(inputs.history, 30)`（`:391`）；**入口待接线的自证**在 `ConfigManagerSection.tsx:678-683` 注释 | **部分** | ① 缺「来自迁移历史」数据来源标注；② 缺「查看全部」钮及接线 —— 目标**必须** `task.kind='history'`（稿 `data-go` 与 `three-pages/README.md` §『查看全部』的去处都写明「不是运行中心」）；③ 稿上「导出」不是合法 `MigrationKind`（继承 `home-lib-plan.md` **T-1**，已裁不补）。其余（4 列结构、相对时间、结果三态、中段省略、复制、待裁决行可点）产品为**超集**，已在 `home-lib-plan.md` 保留清单 #7/#8 记 | 视觉差 |

**为什么只有 TP-07 是「部分」**：它是本组唯一有「2026-12-08 已定案形态（来源标注 + 查看全部 → `task.kind='history'`）尚未落地」的屏。其余 6 屏的 `data-for` 状态在产品里**都能找到渲染分支**（逐条见下表），差的全是控件级/文案级。

| 屏 | Mockup 声明的状态 | 产品渲染分支 | 判定 |
| --- | --- | --- | --- |
| TP-01 | `live` / `attention` / `empty` / `error` | 卡片循环 `:254` / `LockCard :248` / `Empty :253` / `Banner :251` | 4/4 有分支 |
| TP-02 | `live`（弹窗） | `dialogModel !== null` → `:343` | 1/1 |
| TP-03 | `ready` / `corrupted` / `empty` / `loading` | `:283` 主体 / `:302` / `:437` / `:181` | 4/4 |
| TP-04 | `upToDate` / `available` / `loading` / `error` | `:209` / `:213` / `:160` / `:161` | 4/4 |
| TP-05 | `available` | `:341` 条件挂载 | 1/1 |
| TP-06 | `upToDate` | `:323` 挂载（面板无状态依赖） | 1/1 |
| TP-07 | （无声明） | — | 见上 |

## 3. `功能缺` 汇总（**0 条**）

派活口径：**「宿主已有、只是客户端没接」不算功能缺，算接线活**。逐条对照后，本组没有一个候选是真功能缺 —— 全部是接线 / 文案 / 原语扩展，**不需要新端点、不需要新数据源、不需要 mock**。

| # | 候选（看起来像功能缺） | 定级 | 现成的东西在哪 |
| --- | --- | --- | --- |
| 1 | TP-07 `查看全部` | **接线活** | `openTask('history')` 已在 `ConfigManagerSection.tsx:440`（命令面板 `history.open` 同一条路径，`ui/commands.ts:162`）；缺的只是 `HomePanel` 的一个 prop，`AboutPanel` 那种「`onXxx` 回调 + `t`」已是本仓既有形态 |
| 2 | TP-01 错误态 `重新读取` | **接线活** | `api.runsRecent()` 每 1.5s 已调（`RunsCenter.tsx:101/133`），失败也不清列表（`:109-114`）；按钮只是把自愈过程显式化 |
| 3 | TP-03 空态 `清空筛选` + 「历史本身有 N 条」 | **接线活 + 文案** | 筛选是组件内 state（`HistoryPanel.tsx:152` `setFilter`），清空 = 一次 `setFilter({query:'', kind:undefined, result:undefined, recent:0})`；`summary.total`（`:255`）就是「历史本身有 N 条」 |
| 4 | TP-04 `去维护与诊断` | **接线活** | `maintenance.open` → `openMaintenance()`，`ConfigManagerSection.tsx:438`（命令面板同一入口，`ui/commands.ts:148`） |
| 5 | TP-05 `本次更新 · 发布日期` | **接线活** | `FormattedRelease.publishedDateStr` 已有，`ReleaseNotesDialog.tsx:62` 正在用；`PluginUpdateDialog` 的 `NotesState` 只存了 `release.body`（`:46`），多存一个字段即可 |
| 6 | TP-01 `执行日志 · 收起` | **接线活（原语现成）** | `FoldToggle`（`common/ui.tsx:152`）+ `Collapse`（`common/Motion.tsx`），同步页通道卡与 `ContentPicker` 分区行已用同一套 |
| 7 | TP-01/TP-03 空态第二句 | **文案** | 字典各加一行；`RunsCenter` 的保留期说明已在（`runs.retentionHint`，挂在标题 `title` 上 `:239`） |
| 8 | TP-03 组头「小标题 + 细线 + 计数」 | **视觉** | 纯 `module.css` + `HistoryList`（`:446`）的标记调整，无数据缺口 |

**没有「需要新端点」的项**：本组 7 屏用到的端点（`/runs`、`/runs/cancel`、`/runs/cancel/decision`、`/runs/skip`、`/recovery/status`、`/recovery/lock`、`/history`、`/history/retention`、`/history/export`、`/status`、`/update-check`、`/update-apply`、GitHub Releases）在 `src/client/api.ts` / `history-api.ts` / `recovery-api.ts` 都已有对应方法。

## 4. `待裁` 1 条（继承，不重开）

| # | 屏 | 越界在哪 | 证据 | 结论 |
| --- | --- | --- | --- | --- |
| **T-1** | TP-07 | 稿上活动行出现「**导出**」这一动作（`build-pages.mjs:564` 的 `['上周','导出','bundle-2026-12-01.zip',…]`） | `MIGRATION_KINDS`（`src/core/migration-history.ts:71`，17 个）**无 `export`**，且 `migration-history.test.ts:62` 钉死 `isValidMigrationKind('export') === false` | **已裁「不补」**（`home-lib-plan.md` §4 同一条）。稿上那一行删掉；其余 9 行动作（手动备份 / 定时备份 / 导入 / 自动同步 / 恢复 / 删除快照 / 切换配置档案 / 恢复事项 / …）都在 17 个 kind 里 |

> 说明：稿上「恢复事项」不是越界 —— 它对应 `kind='recovery'`，只是文案不同（`overview.kind.recovery`）。

## 5. 命名：已裁未落（**7 个字典键**）

`three-pages/README.md` §命名 是 2026-12-08 用户裁定，但**代码一处未落**。两批分开记，避免混成一条：

**A 批「活动 → 运行中」**（README 首段的「导航图标标题 / 面板标题 / 页面 title / 状态栏句子全部统一」）

| 键 | 当前 zh | 位置 | 用途 |
| --- | --- | --- | --- |
| `task.title.runs` | `活动记录` | `locales/sessions.ts:20` | TaskShell 面板标题（`ConfigManagerSection.tsx:622`） |
| `overview.nav.activity` | `活动` | `locales/overview-control.ts:17` | 导航图标 `aria-label`（`ConfigManagerSection.tsx:557`） |

**B 批「进行中 → 运行中」词根**（README 明写「改 6 个键里的 5 个」）

| 键 | 当前 zh | 位置 |
| --- | --- | --- |
| `shell.status.running` | `{count} 个任务进行中` | `locales/shell.ts:20` |
| `shell.status.runningAction` | `查看进行中的任务` | `locales/shell.ts:23` |
| `runs.runningBadge` | `{count} 个进行中` | `locales/shell.ts:28` |
| `runs.status.running` | `进行中` | `locales/shell.ts:42` |
| `overview.quick.backupSkippedRunning` | `已跳过：上一次备份仍在运行中` | `locales/overview.ts:55` |

**故意不动（不是漏）**：`snapshots.status.pending` = `进行中`（`locales/restore.ts:16`）—— 它说的是快照「待处理」，改成「运行中」语义反了；`overview.activity.title` = `最近活动`（`locales/overview.ts:64`）—— 首页那块是迁移历史审计，按裁不改名，改为加「来自迁移历史」标注（TP-07 的差 ①）。

**改这 7 键的连带面（已查）**：`ui/commands.test.ts:24` 的 `'task.title.runs': '活动记录'` 是**测试自己的假标题表**（`TITLES`，`:14-36`），不是字典指纹 → 改真字典**不会**红；`engine-locale.test.ts` 冻结的是**键集**不是值 → 改值不红。`ui/commands.ts:159` 的 `keywords` 里有「活动 / 记录 / 进行中」，检索词不必跟着改（用户仍会搜旧词）。

## 6. `DESIGN.md` 两段偏差结论（本轮要求回答的裁决）

### 6.1 先订正派活情报里的数字

派活写「`merge*` / `settingsTab*` **共 14 个类，代码零引用**」。实测（`.tmp/tp/deadv2.mjs`，只认 `css.<name>` 真实调用，不认注释与字符串）：

| 结论 | 实测 |
| --- | --- |
| 孤儿类实际是 **15 个**（不是 14） | `mergeOverview` `mergeTile` `mergeTileValue` `mergeTileLabel` `mergeSection` `mergeSectionHead` `mergeConflictRow` `mergeKind` `mergeActionActive` `mergeIconLabel` `mergeFooterSummary` **`mergeScroll`**（这一个被漏了）+ `settingsTabs` `settingsTab` `settingsTabOn` |
| **`:1478` 那一段里 12 个 `settings*` 类是活的** | `settingsPage` `settingsGroup` `settingsGroupHead` `settingsGroupTitle` `settingsRow` `settingsRowMain` `settingsRowLabel` `settingsRowControl` `settingsSelect` `settingsInput` `settingsNote` `settingsGroupFoot` —— 在 `AutoApplyPickerDialog` / `AutosyncCard` / `SyncSecuritySection` / `SyncSettingsDialog` 四个文件里各被 `css.*` 调用 |
| 死规则体量 | **22 个规则块 / 127 行声明**；连续两段 **L7954–L8076（123 行）** 与 **L8708–L8741（34 行）**，合计 **157 行**（含块间注释与空行） |

### 6.2 `DESIGN.md:997-1019`（远程合并弹窗）

| 被判的东西 | 现状 | 结论 |
| --- | --- | --- |
| 12 个 `merge*` 类名 | `module.css` 里 17 条规则都在（L7960–L8076），`css.*` **零引用**；`MergeModal.tsx` / `MergePreviewView.tsx` **文件已不存在**，`SyncMergeTask.tsx`（77 行）→ `SyncConfirmView` | **类名段落全废** |
| `:1024`「`.mergeScroll` 已并入上面的长列表限高内滚组」 | 那句组（L2730–L2733：`reportScroll` / `confirmScroll` / `diffScroll` / `consultScroll`）**没有 `.mergeScroll`**；它只剩 `.mergeScroll[data-fit='modal']`（L8071，也零引用） | **这句话是假的**，且与同段 `:1025`「合并任务页整体不走弹窗内滚」**自相矛盾** |
| `:1011-1018` 三条判据（动作按可用性条件渲染、没有「跳过」、草稿缺省为空） | 仍是活纪律，与 `merge*` 类名无关 | **必须保留** |
| `:1019-1023`「执行通道只有一条」 | 活的（`SyncConfirmView` 页脚） | **必须保留** |
| `:1028-1031` 在途活动条 `.syncActivity*` | **活**：3 个类全被 `sync/SyncActivityBar.tsx` 使用 | **必须保留** |

**结论**：这一段**该改写，不该整段删**。要删的是 12 个类名与 `:1024` 那一句假话；要留的是 4 条判据 + 在途活动条那一段。派活说「那两段当设计依据」这个理由**对 `:997-1019` 已经不成立** —— 合并面板的实现早搬走了，照这段写只会照着不存在的类名写。

### 6.3 `DESIGN.md:1478`（同步 · 设置弹窗 D-39）

| 被判的东西 | 现状 | 结论 |
| --- | --- | --- |
| 「页签条 44 高（padding 4 + 项高 34）、项 13px、选中项白底 + 1px 描边」 | 页签**已被 `Segmented` 原语替换**（`SyncSettingsDialog.tsx:217` `<Segmented>`），3 个页签类零引用 | **这一句过期**（`Segmented` 自带 28px 档，不是 44/34/13px） |
| 行式设置页那一段（四段 / 行高 34 / 行间 0.5px 细线 / 段头 11px/500/0.04em / 控件宽 240） | 12 个 `settings*` 类**全在用** | **必须保留**（它是当前实现的设计依据） |
| 末句「原 `.dialogSection` / `.dialogSectionDivide` / `.syncSubBlock` / `.subBlockHead` / `.toggleRow` 已随结构删除」 | 5 个类在 `css` 里命中 **0** 次（已删净）；`syncSubBlock` 在 `AutosyncCard.tsx:136` 只出现在**注释**里 | 这句话**是准的**（自更新的表述），不用改 |

**结论**：`:1478` **只删页签那一句**（换成「页签已换 `Segmented`」），其余照留。所以「`:1478` 描述的 15 个类该不该作废」这个问题本身要拆成两半：**3 个作废、12 个不能动**。

### 6.4 该不该作废、几时作废

| 问题 | 答案 |
| --- | --- |
| 该不该作废 | **该**。15 个孤儿类、22 个块、127 行声明，在 9124 行的封顶文件里是纯负债；`merge*` 的实现对象（`MergeModal` / `MergePreviewView`）文件已不存在 |
| 几时 | **本轮不动**（本组无权限改 `DESIGN.md` / `module.css`，且这三屏不碰同步域）。建议**同步页重构收口那一轮**一并做 —— 与 `design-system-skeleton.md:442` 记的原计划**同一时点**，只是把「14 类 / 预估 −90 行」订正为「**15 类 / 实测 −157 行**」，并加一条前提：「`:997-1019` 是改写不是删除，4 条判据 + 在途活动条必须留下」 |
| 谁能发现它 | **`css-layout-only-guard` 发现不了**：它只统计「选择器里每个类都在 `PAGE_SHELL` 内」的规则（`css-layout-only-guard.test.ts:207`），孤儿类不在 `PAGE_SHELL` 里 ⇒ 这批死规则对所有守卫都不可见。要靠人查或本次这类审计 |

## 7. 原语缺口（`common/ui.tsx` 20 原语 + `common/MoreMenu.tsx`）

| # | 结论 | 位置 | 处置 |
| --- | --- | --- | --- |
| 1 | **原语需扩展**：`Empty` 只有 `children` 一个槽，装不下「主句 + 次句 + 一颗按钮」 | `common/ui.tsx:403-410` | TP-01 空态 2 句（`RunsCenter.tsx:253`）、TP-03 空态 2 句 + `清空筛选`（`HistoryPanel.tsx:438`）都要这个形态。加 `desc?: ReactNode` + `action?: ReactNode`。**与 `page-shell-triage.md:87` 里 `activityEmpty` 要 `Empty.desc` 是同一条扩展**，一次做完，别做两遍 |
| 2 | **该复用没复用**：`FoldToggle` 已存在 | `common/ui.tsx:152` | TP-01「执行日志 · 收起」直接用它 + `Collapse`，不新造 |
| 3 | **该复用没复用**：`SectionTitle` 带 `tooltip` + `action` 两槽 | `common/ui.tsx:384` | `AboutPanel` 四张卡头用 `<span className={css.groupLabel}>`（`:204`/`:266`/`:294`/`:318`）。若卡头要挂徽章或按钮（「插件版本」旁已有两枚状态徽章），换 `SectionTitle`；不换就得每卡再手写一行 `actionRow`，两种摆法会漂 |
| 4 | **原语需扩展**：`Field` 无图标前缀槽 | `common/ui.tsx:350`；手写处 `HistoryPanel.tsx:391-401` | 搜索壳要「图标 + 输入 + focus-within 整框变色」。加 `leading?: ReactNode`；不做就明确接受这一个私有壳并登记进 `DESIGN.md`（否则下次同步页照抄第二份） |
| 5 | **尺寸来源应统一**：`Modal` 有 `wide` | `common/Modal.tsx:65/125` | TP-05（`:120`）/ TP-06（`:191`）都传 `cardStyle={{width:'min(640px,100%)'}}`。统一走 `wide`，别留两个尺寸来源 —— `DESIGN.md:1478` 的页签漂移就是「同一件事两处定义」的教训 |
| 6 | 已齐，无动作 | — | `Card` `Badge` `Banner` `Button` `CopyButton` `Skeleton*` `Spinner` `StatusDot` `Select` `ProgressBar` `ErrorBanner` `Modal` 在本 7 屏全部已用；`MoreMenu`（含 `mode='command'`）本组**不需要** —— 三屏没有任何 ⋯ 行内菜单 |
| 7 | 不需要新原语 | — | 本组没有抽屉（右置抽屉已裁不做）、没有新控件档、没有第二种弹层 |

## 8. 保留清单（硬规矩 3：图里没有、代码里有）

> 判据：删了会**丢能力**或**丢安全闸**。`runs` / `history` 是最容易被当成「没用」删掉的两个面板，所以逐条写清。

| # | 功能 | 位置 | 为什么不能删 |
| --- | --- | --- | --- |
| 1 | 环境锁的 **`held`（使用中）分支** | `RunsCenter.tsx:416` `lockKind` / `:248` 的 `!== 'held' \|\| summary.running > 0` | 稿只画 `attention`（残留锁 + 回收钮）。活锁由宿主**按设计拒绝回收**（`runs.lock.recoverRefused`，`:209`），删掉 `held` 分支后「锁被谁占着」无处可见，用户只会反复点终止 |
| 2 | **终止等待与卡住判定**（`cancelWait` / `cancelStuck`） | `RunsCenter.tsx:301-313`；模型 `ui/runs-view.ts:76` `CANCEL_STUCK_AFTER_MS` | 稿上没有。协作式取消只能等到**计划项边界**，插件安装可跑几十分钟；没有「已等 N 分钟」和「卡住就重启 DSH」的出路，用户只能一遍遍点终止（真机事故） |
| 3 | **待决策自动弹框 + 「已忽略」记忆** | `RunsCenter.tsx:149`（`dismissedRef.current = pruneDismissed(...)`），`:196` | 稿只有手动打开。1.5s 轮询每轮送来新对象，不按 `dialogKeyOf` 记住忽略，框会**自己弹回来**；而 `dialogRun !== null` 会让后续所有等待都不再自动弹 |
| 4 | **两通道各自的最新高水位**（`runsSeqRef` / `lockSeqRef`） | `RunsCenter.tsx:88-89`、`:104`、`:118` | 非视觉，但是正确性：单计数器会让「同一次 refresh 的 lock」被判陈旧，锁状态再也写不进去；共用「最后完成」又让旧 runs 覆盖新 runs |
| 5 | **进度条 + `data-status` 状态字** | `RunsCenter.tsx:268-281` | 稿卡上只有「执行中」一句。没有进度条，「在动」与「僵尸卡」只能靠时间戳区分；且失败态必须渲染成红（`:273` `failed`），不能落成成功绿 |
| 6 | **汇总行两枚计数徽章** | `RunsCenter.tsx:240-241` | 稿无。长列表里「有几个在跑、几个在等我」是唯一的一眼总览 |
| 7 | **损坏历史文件名常驻清单** | `HistoryPanel.tsx:317-325` + `history.corruptedHint :326` | 稿是「看是哪 2 个」按钮。`corrupted` 本来就是**文件名清单**，宿主没有清理端点（`:310-316` 注释），常驻展开是唯一能定位的方式；且必须写明「插件不读也不删」，否则用户到处找一颗不存在的删除键 |
| 8 | **窗口 ≠ 全量的提示** | `HistoryPanel.tsx:294-299`；`HISTORY_PANEL_LIST_LIMIT`（`:38`）= 1000 | 稿有类似一句（「显示最近 500 条」）。列表带上限时不告诉用户，旧条目会被读成「被删了」 |
| 9 | **两种导出格式**（JSON / Markdown） | `HistoryPanel.tsx:411-424`；`HistoryApi.exportReport` | 稿只有一颗「导出」。JSON 走浏览器侧落盘（`downloadText`，`:167`），Markdown 由 api 内部下载 —— 一种归档、一种阅读 |
| 10 | **导出失败常驻 `ErrorBanner`** | `HistoryPanel.tsx:427-433` | 稿无。Toast 一闪而过，而导出恰恰是「以为成功了、其实没落盘」最伤人的动作（`:52-56` 注释记的就是这条） |
| 11 | **quiet 刷新**（不闪骨架） | `HistoryPanel.tsx:92-108`、`:403-410` | 稿无「刷新」。列表已在屏上时打回骨架，会被读成「我刚筛好的东西没了」（DESIGN UI-25 ②） |
| 12 | **诊断位**（插件清单来源：目录 / profile / 插件数 / manifest 读不出） | `AboutPanel.tsx:175-185` | 稿无。issue #28 的真实需求：装了插件却没被备份识别时，这是唯一自查面 |
| 13 | **复制环境信息** | `AboutPanel.tsx:189-197`、`buildFeedbackSnippet`（`about-view.ts`） | 稿无。删了提 issue 要手抄版本 / DSH / 平台 |
| 14 | **「已更新到 vX，重启后生效」+ 跨挂载持久**（`localStorage`） | `AboutPanel.tsx:41`/`:94`/`:210`；`PluginUpdateDialog.tsx:165-170` | 稿无。不持久化 ⇒ 重开面板再点「检查更新」宿主仍报有新版本 ⇒ 又弹「立即更新」，走的是一遍**注定失败**的安装（同版本已在盘上） |
| 15 | **`noCommand` 分支**（desktop / 未知档案 → 指到插件页） | `AboutPanel.tsx:238-240`；`about.view` `noCommand` | 稿无。desktop 是 Electron 独占保留档案（`AGENTS.md`），不拦就撞 `unsupportedProfile` 错误码 |
| 16 | **release 拉取失败不阻塞更新** | `PluginUpdateDialog.tsx:139-146` | 稿无。GitHub 限流 / 离线时，更新主路径必须仍然可用；只让说明区降级 |
| 17 | **CLI 命令清单**（逐条 + 复制） | `AboutPanel.tsx:300-309`、`ABOUT_CLI.commands` | 稿只有安装命令。删了就不知道 CLI 能干什么（「DSH 起不来时它是第一救援手段」这句话在 `about.cli.hint`） |
| 18 | **Star 引导钮**（已降为 ghost） | `AboutPanel.tsx:271` | 稿无。既有增长入口；2026-11-13 特意降为 ghost，避免与「立即更新」抢 primary |
| 19 | **`redact()` 渲染前脱敏** | `RunsCenter.tsx:40`、`HistoryPanel.tsx:242/321/429/472`、`PluginUpdateDialog.tsx:141`、`ReleaseNotesDialog.tsx:220` | 稿无。安全不变量：宿主错误与报告文本一律 `redact()` 再进 DOM |
| 20 | 首页活动行的**复制摘要** / **待裁决行可点 → 同步页** | `HomePanel.tsx:622` / `:603`+`:627` | 稿无。已在 `home-lib-plan.md` 保留清单 #7/#8 记过一次，本组不重复展开 |

## 9. 承载方式（按已裁口径，不重算）

| 稿上承载 | 产品承载 | 是否算差距 |
| --- | --- | --- |
| 三屏顶部的 `← 返回产物库` | **`TaskShell` 已有** `← 返回{page}`（`task/TaskShell.tsx:75`，文案 `task.back`，page 取 `task.origin`） | **不算** —— 不是「二级页导航不做」的例外，产品本来就有这颗钮 |
| 三屏顶部的 `.tp-tab`（首页 / 产物库 / 同步 / 环境） | 宿主导航条（`ConfigManagerSection.tsx` 的 `NAV_ITEMS`） | 不算（那是外壳画的，不属于本 7 屏） |
| TP-02 / TP-05 / TP-06 的弹窗 | `Modal`（居中，`Modal.tsx:87`）；尺寸建议统一 `wide` | 不算（已一致）；**尺寸来源要统一**见 §7-5 |
| 右置抽屉 | —（本组无抽屉） | 不适用 |
| TP-07 的「局部稿」 | 首页真实活动卡（4 列 + 复制 + 可点行） | 不算 —— 局部稿只补两件，其余按现有结构 |

`视觉`（排版 / 层级 / 间距 / 控件外观）仍按 Mockup —— 本轮不动样式，逐屏落地在实现轮用 `module.css` 现有分层做。

## 10. 样式归属实测：本组 105 个类，**81 个不受任何守卫约束**

`.tmp/tp/shell.mjs` 复算 `PAGE_SHELL`（与 `css-layout-only-guard.test.ts:110` 同算法：4 个页面入口的 `css.*` 引用 − `common/**` 的引用）：

| 项 | 数 |
| --- | --- |
| 页面入口引用 | 74 |
| `common/**` 引用 | 211 |
| **`PAGE_SHELL`** | **60**（与守卫实测一致） |
| 本 7 屏引用的样式类 | **105** |
| 其中在 `PAGE_SHELL` 内（受 `LAYOUT_ONLY` 管辖） | **24** —— 全部经 `HomePanel` 带进来：`activity*` **15** + `stat*` **6**（`statHealth` `statHealthAction` `statSeg` `statSegDim` `statStrip` `statValueSkeleton`）+ `toolRow` / `emptySteps` / `viewBody` |
| 其中**不在** `PAGE_SHELL` 内 | **81** —— 按族：`runs*` **20**（住在 `common/`，被减法剔掉）、`history*` **21**、`release*` **19**、`about*` 2、`updateVersion*` 3 + `updateNotesLoading`、`cli*` 2、`action*` 2、`statRow` / `statRowStack`、`dialogClose`、`fieldLabel`、`groupLabel`、`skeletonBar`、`mono`、`hint`、`reportList`、`authorRow`、`statusSpacer` |

**这条要说清，不然会被误读成「已经合规」**：

- `runs*` 20 个类是因为**住在 `common/RunsCenter.tsx`** 而被 `PAGE_SHELL` 的减法排除（那一步本来是给共享原语豁免的）。
- `history*` / `about*` / `release*` 是因为 `HistoryPanel` / `AboutPanel` **不在 4 个页面入口里**，压根没被推导进来。
- 结论：**`LAYOUT_ONLY` 对本组 6 个面板屏零执行力**。要立约束，得先把 `PAGE_ENTRIES` 从「4 个页面」扩到「页面 + 流程面板」—— 那是设计系统官的活，不在本组边界。本组能做的是：不新增违反 `css-token-guard` / `css-scale-guard` 的写法（这两条守卫按声明判，不看归属，对本组照样有效）。

## 11. 已知偏差（本轮明确不做 / 未验的）

| # | 偏差 | 原因 |
| --- | --- | --- |
| D-1 | `screen-map.md` 的 TP-01 证据写「样式 **3077 起的 Overlays 长块** + §10-13 过渡页 **6039 之后的运行中块**」 | 实测 `.runs*` 的 33 处声明**全在 L3087–L3297**，落在 §6 `overlays`（L2753–L3417）之内；**6039 之后再无 `.runs*`** —— 第二块不存在。另：`design-system-skeleton.md` §8 待搬清单 #4 把「`runs*` 31 处 → 目标节 `home`」的**目标定错了**：`runs*` 是运行中心（`common/RunsCenter.tsx`），属**流程面板**，不是首页。建议目标节改成 `task`（或 `runs`），否则搬完会出现「面板类躺在首页节里」 |
| D-2 | `design-system-skeleton.md:442` 说 `DESIGN.md:997-1019`（合并面板）「是他唯一的设计依据，所以 14 个类先不删」 | **这个前提对合并面板已不成立**：12 个 `merge*` 类零引用、实现对象（`MergeModal` / `MergePreviewView`）文件已不存在（§6.2）。保留这批类的真实理由只剩「`:1478` 的 12 个活类要在同一轮一起处理」，与合并面板无关 |
| D-3 | 派活情报「`merge*` / `settingsTab*` 共 14 个类代码零引用」 | 实测 **15 个**（漏 `mergeScroll`），且同段 12 个 `settings*` 是**活的**（§6.1） |
| D-4 | 稿上「显示最近 500 条」 vs 产品 `HISTORY_PANEL_LIST_LIMIT = 1000` | 窗口值不同，不是缺功能（1000 与宿主缺省保留上限对齐，`HistoryPanel.tsx:33-37` 有理由注释） |
| D-5 | **视觉逐屏（间距/对齐/色彩/字号档位）未验** | 本机无插件渲染路径；本轮只做静态对照。要等 `visual-smoke.md` 那条路（`docs/evidence/ui-design-system.md` 的静态页拼装法）才看得见 |
| D-6 | TP-01 `attention` 态锁卡片与任务卡的**叠层关系** | 稿上是列表里的第一张卡；产品是列表之前的独立 `Card`（`:248`）。顺序一致，但「是不是同一叠」需真机看间距 |

## 12. PASS / FAIL / NOT VERIFIED

**PASS**

- 7 屏全部归位到组件 + `export` + `file:line`，并逐个标出 `TaskKind`（`runs` / `history` / `about`）或「首页局部稿」；三处「一屏多状态 / 一屏多载体」（TP-02 属 TP-01、TP-05/06 属 TP-04、TP-07 属首页）分开写清。
- **15 个 `data-for` 声明逐条对上产品渲染分支**（15/15 有分支：4+1+4+4+1+1），TP-07 = 部分、其余 = 已实现、缺失 0 —— 口径与 `home-lib-plan.md` 一致且写死在开头 §判定规则。
- `功能缺` 0 条，8 个候选逐条给了「现成的东西在哪」，无一条需要新端点或新数据源（**没有一个 mock**）。
- `DESIGN.md` 两段偏差给了可复核结论：15 个孤儿类、22 块、127 行、两段连续区间 157 行；`:1478` 拆成「3 个作废 / 12 个不能动」；`:1024` 那句证伪（L2730–L2733 组里没有 `.mergeScroll`）；`:997-1019` 判「改写不整删」并列出 4 条必留判据。
- 命名 7 键给出现值与位置，并核过「改它不会红哪个测试」（`commands.test.ts` 是假标题表、`engine-locale.test.ts` 冻结键集不冻结值）。
- 样式归属实测 105 / 24 / 81，并写清「`LAYOUT_ONLY` 对本组 6 屏零执行力」的原因（减法 + 入口清单不含流程面板）。
- 保留清单 20 条，`runs` / `history` 的「看起来没用」项（held 锁分支、卡住出路、忽略记忆、损坏清单）逐条给了「删了会怎样」。

**FAIL**

- 无（本轮零代码、零样式改动；`module.css` 9124 未变，`DESIGN.md` 未动，`src/**` 未动）。

**NOT VERIFIED**

1. **视觉**（D-5）：本机无渲染路径，7 屏一次真机都没看过。间距/层级/暗色翻转/对比度需 `visual-smoke.md` 那条路补。
2. **改这 7 个字典键的连带面只做了静态核对**：没实际改过一次再跑全套（本轮不许改 `src/**`）。`commands.test.ts` / `engine-locale.test.ts` 的结论来自读源码，不是跑过。
3. **TP-05 的发布日期能否直接渲染**：`FormattedRelease.publishedDateStr` 的类型与取值口径我读了 `ReleaseNotesDialog.tsx:62` 的用法，但没读 `release-notes-view.ts` 的 `FormattedRelease` 定义全文（365 行里只查了导出名），取值可能来自 release 发布时间而非版本日期 —— 真机要看一眼。
4. **`Segmented` 替换页签后的视觉档位**（28px 档 vs `DESIGN.md:1478` 记的 44/34/13px）：属同步页，本轮只作证据引用，没验。
5. **`HistoryPanel` 的骨架与真实页几何是否仍然「逐块对齐」**：`:181-236` 的骨架结构与 `:283` 起的真实结构我对照过类名与顺序，但高矮一致需要像素。

---

## 13. Phase B 接线结果（提交 `0f9a6ab9`）

> 上面 §1–§12 是 **Phase A 的原始判定，保留不动**（便于对照「差在哪」到底改了什么）。本节记 Phase B 实际落地的结果。

### 13.1 四个数的变化

| 项 | Phase A | Phase B | 变化 |
| --- | --- | --- | --- |
| `已实现` | 6 | **7** | +1（TP-07 两处差距补齐） |
| `部分` | 1 | **0** | −1 |
| `缺失` | 0 | **0** | — |
| `功能缺` | 0 | **0** | — |

### 13.2 §3 那 8 条接线：7 条接上、1 条不属接线

| # | 活 | 落点 | 状态 |
| --- | --- | --- | --- |
| 1 | TP-07 「来自迁移历史」标注 | `HomePanel.tsx` 活动卡头（`css.activityHeader`） | **接上** |
| 2 | TP-07 「查看全部」→ `task.kind='history'` | `ConfigManagerSection.tsx` `onOpenHistory={() => { openTask('history') }}` | **接上** |
| 3 | TP-01 错误态「重新读取」+「列表仍在屏上」 | `RunsCenter.tsx`（`retrying` 态 + 复用同一次 `refresh()`；定心话只在 `cards.length > 0` 时出） | **接上** |
| 4 | TP-01 执行日志折叠 | `RunsCenter.tsx`：`FoldToggle` + `Collapse`，id 同源（`logBodyId`），折叠态按 `runId` 记 | **接上** |
| 5 | TP-01 空态第二句（持久审计在迁移历史） | `RunsCenter.tsx` `runs.emptyHistoryHint` | **接上** |
| 6 | TP-03 空态分流 + 「清空筛选」+ 未过滤条数 | `HistoryPanel.tsx` `hasFilter` / `clearFilters` / `history.emptyFiltered` | **接上** |
| 7 | TP-04「去维护与诊断」 | `AboutPanel.tsx` 访问范围卡 + `ConfigManagerSection.tsx` `onOpenMaintenance={openMaintenance}` | **接上** |
| 8 | TP-05 本次更新日期（+ 精确版本文案） | `PluginUpdateDialog.tsx`：`publishedDateStr` 行 + `about.update.dialog.exactHint` | **接上** |
| — | §3-8「TP-03 组头小标题 + 细线 + 计数」 | 纯 `module.css` 的标记与排版 | **不在接线范围**（`module.css` 归设计系统官那轮） |

### 13.3 读回来验证（真函数 / 真状态，不是「点了没报错」）

| 事 | 验证方式 | 改前 → 操作 → 改后 |
| --- | --- | --- |
| 「查看全部」真的开迁移历史 | 真 `RunStore`（内存 storage）复刻 `openTask` 的补丁形状 | `panel=home task=null` → `patch({panel:'home', task:{kind:'history', origin:'home'}})` → `panel=home task=history origin=home`，**`panel === origin` 成立**（面板渲染条件满足）；新实例（模拟刷新）`task=null`，既有「面板不持久化」语义未被破坏 |
| 「去维护与诊断」真的进子视图 | 真 `RunStore` 复刻 `openMaintenance` | `panel=home subView=list` → `panel=environment subView=maintenance` |
| 发布日期真的有值可渲 | 真 `parseReleaseItem` 解析一枚 release | `publishedAt=2026-12-06T10:00:00Z` → `publishedDateStr="2026-12-06"` → 渲染「本次更新 · 2026-12-06」；`formatReleaseDate(null)=""` ⇒ 空日期整行不渲染 |
| 空态计数是**未过滤**条数 | 真 `filterByKindResult` / `applyRecent` / `filterByText` / `summarize` | 12 条样本：无筛选 12 命中；`kind=restore` 2 命中；`recent=3` 3 命中；`query=zzz` **0 命中 → 空态出现**，此时「历史本身有 12 条」取的是 `entries.length`（不是筛后 0） |
| 折叠真的收放 | 读 `Collapse` / `FoldToggle` 原语实现 | `Collapse` 按 `open` 双写 `data-open` + `aria-hidden`；`FoldToggle` 暴露 `aria-expanded`/`aria-controls`；`logBodyId(card.runId)` 在源码里出现 **2 次**（开关的 `controls` 与折叠体的 `id` 同源） |
| 「重新读取」真的走既有请求 | 源码断言 `await refresh()`（`refresh` 内 `api.runsRecent()` + `recoveryApi.status()` 两条已在） | `W-04` 钉住；没有新增第二条请求路径 |

### 13.4 接线守卫（`src/client/task/three-pages-wiring.test.ts`，20 条）

| 组 | 条数 | 内容 |
| --- | --- | --- |
| **W-01…W-08** | 8 | 8 条接线逐条钉在**调用表达式与渲染点**上（改注释不会误绿） |
| **K-01…K-08** | 8 | §8 保留清单 20 条按文件分组钉住（held 锁分支 / 卡住出路 / 忽略记忆 / 陈旧守卫 / 进度与状态字 / 损坏清单 / 两种导出 / 诊断位 / 待重启持久 / noCommand / 拉取失败不阻塞 / 三处 `redact` / 首页复制与可点行） |
| **S-01…S-03** | 3 | 真 `RunStore` 状态读回来（两条去向 + 「task 不进持久化」） |
| **N-01** | 1 | 反向自检：五个文件里不许出现 `onClick={() => {}}` 这类空壳 |

**变异测试（8/8 双向）**：把每条接线拆掉 → 守卫**必红**；恢复 → **回绿**。

| 变异 | 改动 | 结果 |
| --- | --- | --- |
| M-1 | 「查看全部」改成 `openTask('runs')` | 红 → 回绿 |
| M-2 | `onOpenMaintenance={openMaintenance}` 改成空函数 | 红 → 回绿 |
| M-3 | 重读钮文案换成 `common.retry` | 红 → 回绿 |
| M-4 | 折叠体 `controls` 与 id 断开 | 红 → 回绿 |
| M-5 | 复位只清搜索词（留下 kind/result） | 红 → 回绿 |
| M-6 | 日期空值守卫放开 | 红 → 回绿 |
| M-7 | 删掉空态第二句 | 红 → 回绿 |
| M-8 | `held` 并回 `attention`（活锁会给回收钮） | 红 → 回绿 |

### 13.5 与派活边界的偏差（3 个文件，逐条记账）

派活可改：`src/client/task/**`、`history/**`、`about/**`、`locales/**`、对应测试。但 8 条活的事实落点有两处不在这四个目录里：

| 文件 | 为什么必须动 | 动了什么 |
| --- | --- | --- |
| `src/client/common/RunsCenter.tsx` | TP-01 的四条（错误态、日志折叠、空态第二句、`retrying`）都在这一个组件里。`common/` 不在可改清单，但**没有替代落点** | +82 行（含注释） |
| `src/client/home/HomePanel.tsx` | TP-07 的标注与入口只能画在首页活动卡的卡头上 | +23 行 |
| `src/client/ConfigManagerSection.tsx` | 两个回调只能由壳层注入（`openTask('history')` / `openMaintenance`） | 净 +9 行 |

**`ConfigManagerSection.tsx` 这一处要特别说明**：该文件里同时有**别人的未提交改动**（恢复横幅重构 `recoveryBannerSpec` / issue #169）。整文件 `git add` 或 `git commit -o` 会把他的活一起带走（本仓已发生过一次）。本轮做法：把我这两处抽成 **partial patch** 走 `git apply --cached`，只入我那两个 hunk；`git diff --cached` 逐行核对过只含我的 `onOpenHistory` / `onOpenMaintenance`，对方改动仍留在工作区未暂存。

### 13.6 保留清单：20 条一条未删

§8 的 20 条全部由 `K-01…K-08` 钉住（8 条测试覆盖 20 个锚点），且 M-8 变异证明这条守卫真的会红。本轮接线只**加**东西：没有替换、没有折叠、没有「顺手清理」。

### 13.7 仍然开着的（不是本轮范围）

| 项 | 为什么还开着 |
| --- | --- |
| **命名 7 键未改**（`task.title.runs`=活动记录、`overview.nav.activity`=活动、`shell.status.running` 等 5 个「进行中」词根） | 属 §5 的「已裁未落」清单，不在本轮 8 条接线里。改它要同轮改 7 个字典键 + 2 处英文镜像，**建议单独一轮做**（连带面已核过：`commands.test.ts` 是假标题表、`engine-locale.test.ts` 冻结键集不冻结值，不会红） |
| **TP-03 组头形态**（小标题 + 细线 + 计数 vs 两枚 Badge） | `module.css` 不归本组 |
| **TP-01 汇总行多两枚计数徽章**（稿无） | 产品超集，保留项，不改 |
