# 环境页接线台账（2026-12-08）

> 载体 = 接线台账，与 `home-ui-wiring.md` / `library-ui-wiring.md` / `sync-ui-wiring.md` 同型。
> 范围 = 环境页（`panel='environment'`）及其**全部可达下级**：档案列表 5 个弹窗、维护与诊断 11 块、诊断四卡及其弹窗/子组件、5 个 `ConfirmDialog`，直到没有下级为止。
> 方法 = 四人分工只读排查（外壳 / 档案 / 事故 / 诊断），逐条以 `file:line` + 符号名取证；行号以符号重定位优先。
> 状态词只用四个：**已实现**（代码在跑）· **未接线**（能力在，界面无入口）· **PROPOSED**（只在模型或文案里，缺一环）· **UNVERIFIED**（本次没验到）。
> 本页结论只描述**当前工作副本**；`docs/evidence/` 按仓规不做路径校验，环境页代码在 `src/client/environment/` 与 `src/client/recovery/`。
>
> issue #179（2026-12-24）：覆盖体检整套与 `extras` 分区已删除；本文中涉及 `CoverageAuditCard` / `coverage-audit` / `extras` 的记录仅作历史证据保留，实现已不存在。

---

## 0 结论摘要（最值钱的十条）

1. **当前档案在环境页永远删不掉**：路由前置 `instanceRunning`（`src/routes/profiles.ts:214`）会拒绝在跑实例，而当前档案那一行按 `!record.current` **不渲染停止按钮**（`EnvironmentPanel.tsx:468`）→ 无路可走（P07）。
2. **救援模式命令落不到救援卡**：`rescue.open` 只 `openMaintenance()`，没有 `rollback.open` 那样的定位动作（`ConfigManagerSection.tsx:445` vs `:447-450`），救援卡在十个块之后（I01）。
3. **同一事项两处横幅级别相反**：外壳按 `safeModeBlocked || lock` 给 warn、面板恒 `error`（`recovery-view.ts:159-167` vs `RecoveryPanel.tsx:522-525`）（I03）。
4. **覆盖面体检整套对账模式是死码**：端点显式 501、`buildCompareView` 算好四桶、九条文案中英齐备，客户端零入口（D04）。
5. **磁盘卡把遗留数据算出来却不画**：`legacyRows` + `LEGACY_DATA_DIRS` 都在，正文只渲染 `vm.rows`（D01）。
6. **中断复制残留的 423 死锁有出口，但会话体检的「下一步」不是宿主给的**：弹窗渲染硬编码命令表，宿主 `nextSteps.commands/notes` 零渲染（D06）。
7. **两步式确认只走了一步**：`POST /:operationId/confirm` 与 `recoveryApi.confirm()` 齐全，面板从不调用，`execute` 直接带 `userConfirmed=true`（I07）。
8. **写盘互斥只同 key 生效**：`withRecoveryWrite` 无在飞检查，12 个 `WRITE_KEY` 共用单槽 ⇒ 跨 key 可并发两写（I11）。
9. **两处注释与实现相反**：`EnvironmentPanel.tsx:120` 说「刷新不保留 subView」，`run-store.ts:742` 明确恢复；`EnvironmentPanel.tsx:424-425` 说「诊断三块、两卡缺省收起」，实际四块全展开（A02 / D-待确认）。
10. **会话格式风险徽章会整列沉默**：路由回传 `currentSessionFormatVersion`，客户端改用档案行自己的 `node_modules` 推导，当前档案没装依赖时基准恒 null（P03）。

---

## 1 页面层级与关系

```text
环境页 panel='environment'                       ConfigManagerSection.tsx:491-501（挂载）
└─ EnvironmentPanel                              EnvironmentPanel.tsx:406
   ├─ Segmented 两格：档案列表 | 维护与诊断        :409-420（写 runStore.profiles.subView）
   ├─ A 档案列表 subView='list'                  :436-921
   │  ├─ SectionTitle                            :438
   │  ├─ 运行状态卡（在跑实例 / 打开 / 停止）      :441-482
   │  ├─ 启动被挡横幅（managed / notWeb）         :485-501
   │  ├─ 启动未就绪横幅                          :506-522
   │  ├─ 复制回执横幅（warnings → 安装命令）      :525-543
   │  ├─ 新建卡（名称 + 模板 + 创建）             :546-571
   │  ├─ 列表（骨架 / ErrorBanner / Empty / 行）  :574-736
   │  └─ L3 弹窗 ×5                              :739 详情 Modal · :817 复制 · :853 重命名 · :876 停止 · :893 删除
   └─ B 维护与诊断 subView='maintenance'          :422-434 → RecoveryPanel.tsx（949 行）
      ├─ SectionTitle + 刷新                     RecoveryPanel.tsx:483-493
      ├─ 崩溃横幅（进入救援）                     :498-513
      ├─ recoveryRequired 横幅                   :522-526
      ├─ 加载 / 错误                             :528 / :530-532
      ├─ SAFE MODE 卡（仅 stuck）                 :536-545
      ├─ 空态状态行                              :550-552
      ├─ 残留锁卡                                :556-569
      ├─ 活跃操作卡                              :573-588
      ├─ incident 列表 + 选中详情                :598-626 / :629-780
      ├─ 救援模式卡（折叠体）                     :784-824
      ├─ 残留复制区                              :828-836 → IncompleteCopiesSection.tsx
      ├─ 残留枚举失败卡                          :840-848
      ├─ ① DiskUsageCard                        :853
      ├─ ② CoverageAuditCard                    :858
      ├─ ③ SessionHealthCard → Dialog           :861
      ├─ ④ RollbackCard → 台账/预览 Modal        :867
      └─ ConfirmDialog ×6                        :870 执行 · :885 重试 · :898 放弃 · :913 救援 · :925 解除SAFE · :936 锁回收
```

诊断四卡的下级（无独立路由，全部同页卡片 + 只在打开时挂载的 Modal）：

- ① `DiskUsageCard`：卡头刷新 → 分区列表（限高内滚）→ 清理块（tmp-market 行 / expired-exports 勾选）→ 释放量与「立即清理」→ `ConfirmDialog`（`DiskUsageCard.tsx:135-262`）。
- ② `CoverageAuditCard`：卡头三桶计数 + partial 徽章 + 刷新 → 汇总 / notices → 跳过原因（仅当前页）→ 分页 → 明细表（`CoverageAuditCard.tsx:180-321`）。
- ③ `SessionHealthDialog`：概览 → `SessionLayoutSection`（布局归位 / 重复 id 隔离）→ 一键修复 → batch / plan / applied 三块结果面板 → 行列表 → 离线命令表 → 修复台账 → 回滚确认（`SessionHealthDialog.tsx:299-660`）。
- ④ `RollbackCard`：开关 + 三态徽章 → 台账 Modal（左栏会话 / 右栏回滚点）→ 预览 Modal（文件清单 `RollbackFileChanges` + `RollbackDiffPane` 就地差异 + 范围 Select + 允许部分回退 + 结果区）→ 回退 / 清理 / 删除三个确认（`RollbackCard.tsx:437-990`）。

- [已实现] 共用组件只登记一次：`RollbackFileChanges` 一处渲染两入口（设置页预览 `RollbackCard.tsx:799`、聊天回退预览）；`RollbackDiffPane` 同理（`RollbackDiffPane.tsx:2` 头注释）。
- [未接线] 没有独立路由的详情页：档案的「详情」是 Modal，不是页面；路由层只有 7 条 JSON 端点（`src/routes/profiles.ts:70-228`）。

---

## 2 每页功能入口

### 2.1 跨页入口（外壳）

| 入口 | 落点 | 证据 |
|---|---|---|
| 页签「环境」 | `runStore.patch({panel:'environment'})` | `ConfigManagerSection.tsx:529` / `goto` `:306-308` |
| 「更多 ▾」溢出菜单 | 同一 `goto()` | `:536-545` |
| ⌘K「环境」 | `go.environment` | `commands.ts:90-93` → `:422` |
| ⌘K「维护与诊断」 | `openMaintenance()` 直达子视图 | `commands.ts:148-151` → `:438` |
| ⌘K「事故恢复」 | `openMaintenance()` | `commands.ts:171-174` → `:443` |
| ⌘K「救援模式」 | `openMaintenance()`（**无定位**，见 I01） | `commands.ts:179-182` → `:445` |
| ⌘K「工作区 + 会话回滚」 | 置一次性信号 + `openMaintenance()` | `commands.ts:189-192` → `:447-450` |
| 顶部全局恢复横幅按钮 | `openMaintenance()` | `:577-591` |
| 页签红点 | 仅提示，不可点 | `:531` |

### 2.2 档案列表

- [已实现] 首屏与刷新：挂载 `useEffect(load,[api])`，`load()` → `GET /profiles`（`EnvironmentPanel.tsx:181` / `:149-179`，路由 `src/routes/profiles.ts:70`）
- [已实现] 点行信息区 → 详情 Modal（`patch({selectedName})` + 按名重取，`:606` / `:203-206`；切页签回来按名重建 `:216-219`）
- [已实现] 行内启动 / 停止 / 复制 / 改名 / 删除（`:682` / `:671` / `:699` / `:715` / `:722`）
- [已实现] 运行卡「打开」（`record.url !== null` 才渲染）/「停止」（`!record.current` 才渲染）（`:464` / `:468-479`）
- [已实现] 新建：名称 + 模板 Select + 「创建」→ `POST /profiles/create`（过 mutation gate）（`:546-571` / `:221-243`）
- [已实现] 列表头「刷新」（`:588`）

### 2.3 维护与诊断（事故侧）

- [已实现] 面板唯一重拉入口：标题行 Refresh（`RecoveryPanel.tsx:489-491`）
- [未接线] **无轮询**：挂载各跑一次 `load()` 与 `loadIncident()`，之后只能手动刷新（`:281-289`）
- [已实现] 崩溃横幅 → 进入救援（只开确认框）→ `incidentApi.rescueOn()`（`:498-514` / `:292-304`）
- [已实现] incident 行 → `select()` 取 preview（代数作废迟到响应）→ 执行 / 重试 / 放弃（`:611-621` / `:321-338` / `:341-423`）
- [已实现] SAFE MODE 解除、残留锁回收：成功与被拒**都**重拉 status，不乐观改 UI（`:428-461`）
- [已实现] 残留复制区删除两段式，423 → 给「解除安全模式」出口（`IncompleteCopiesSection.tsx:44-125`）

### 2.4 诊断四卡

- [已实现] 磁盘：挂载即体检 `GET /disk-usage`、刷新、清理 `POST /disk-usage/cleanup`（`categories` 为分区白名单）（`DiskUsageCard.tsx:62-131`，`routes/backup.ts:228-246`）
- [已实现] 覆盖面：`POST /coverage-audit`、翻页只改 offset、越界夹回（`CoverageAuditCard.tsx:79-132` / `:266-279` / `:96-107`）
- [已实现] 会话体检：打开即扫 `GET /recovery/sessions`、单条/一键修复、下载原始日志、修复回滚、布局归位（`SessionHealthCard.tsx:74-83`、`SessionHealthDialog.tsx:163-294`、`SessionLayoutSection.tsx:86-131`）
- [已实现] 回滚：挂载拉台账、开关、预览、逐文件差异、回退、删除单点、清理、⌘K 直达台账（`RollbackCard.tsx:191-370`、`rollback-enabled.ts:48-70`）

---

## 3 每个按钮与交互元素的行为

### 3.1 档案列表（控件 → 行为 → 失败显示）

| 控件 | 行为 | 失败显示 | 证据 |
|---|---|---|---|
| Segmented | 写 `subView`（store 字段，非 useState） | 无失败路径 | `EnvironmentPanel.tsx:410-418` |
| 运行卡空态行 | 当前档案名或 `—` + `running.none` 徽章 | — | `:448-456` |
| 运行行「打开」 | `<a href={record.url}>` 新窗口 | 无 url 即不渲染 | `:464` |
| 运行行「停止」 | 开停止确认框（`owned` 决定文案与端口） | 失败关框 + toast + 表单横幅 | `:468-479`、`doStop:291-306` |
| 启动被挡（managed） | 只给文案，**不给命令** | — | `:487-488` |
| 启动被挡（notWeb） | `dsh --profile <名>` + 复制 | 复制失败 `toast.copyFailed` | `:489-499`、`copyText:98-103` |
| 启动未就绪横幅 | 文案 + 日志路径 + warnings + 关闭 | — | `:506-522` |
| 复制回执横幅 | 每条 warning 给安装命令 + 复制 + 关闭 | — | `:525-543` |
| 新建输入 / 模板 / 创建 | 名称四档校验；`disabled = 名空 或 createIssue` | 卡内红字 + 卡外横幅 + toast | `:549-571`、`dsh-profiles-view.ts:22-30` |
| 行信息区 | 打开详情；残留行换提示 | 详情失败 → 弹窗内 Banner（**无重试**） | `:606`、`:748` |
| 行徽章组 | current / 端口 / 形态 / 版本风险 / issues | — | `:615-636` |
| 行「启动」 | 非 web 形态**发请求前**就地转横幅 | 竞态下 `notLaunchable` | `:682-693`、`:313-318` |
| 行「复制」 | 预填 `suggestCopyName` 与「带 node_modules」勾选 | 框内红字 | `:699-714`、`:849` |
| 行「改名」/「删除」 | 铅笔 IconButton / danger 文字按钮 | 框内红字 | `:715-721` / `:722-728` |
| 详情正文 | 6 徽章 + dir + issues + bundles + deps + 两份原文（均过 `redact()`） | `patchTooLarge` / `patchMissing` | `:752-807` |

- [已实现] 错误码表 15 条（`ERROR_CODES`，`:80`）→ 文案；`launchFailed/stopFailed/deleteFailed` 的 `: <细节>` 会拼成「码文案 — 细节」并 `redact`（`:82-95`）
- [未接线] `copyFailed`（manager `:346`）不在码表、字典无键 → 用户看到英文码原文（P01）
- [未接线] `deleteFailed` 文案（`locales/profiles.ts:147`）真实路径不可达，manager 抛的是裸 OS 错误（P02）

### 3.2 五个弹窗

| 弹窗 | open 条件 | 关键交互 | 取消清场 | 证据 |
|---|---|---|---|---|
| 详情 | `selectedName !== null` | 两种关闭（Header ✕ / Footer）；`busy=detailLoading` | 清 `selectedName` + 正文三件 | `:739-814`、`:208-213` |
| 复制 | `copyTarget !== null` | 输入新名；有 node_modules 才给勾选，否则给「只拷清单」 | 清 `copyTargetName` + `copyValue` | `:817-850`、`:825` |
| 重命名 | `renameTarget !== null`（**条件挂载**） | 输入新名 | 清 `renameTargetName` + `renameValue` | `:853-873`、`:862` |
| 停止 | `stopTarget !== null` | `danger`；按 owned 分文案并带端口 | 只清 `stopTargetName` | `:876-890`、`:889` |
| 删除 | `deleteTarget !== null` | `danger`；当前档案追加警告段 + 必勾 checkbox | 清 `deleteTargetName` + 勾选 | `:893-914`、`:904` |

- [已实现] 表单级错误横幅只在 copy / rename / delete 都关着时渲染（`:917`）—— [异常] 未排除详情 Modal，删除/停止失败会被弹窗遮住（P-异常项）

### 3.3 事故侧

- [已实现] recoveryRequired 横幅恒 `error`，文案按 `safeModeBlocked` 二选一（`RecoveryPanel.tsx:522-526`）
- [已实现] SAFE MODE 卡仅 `ready && safeModeStuck`；解除按钮 busy 换文案并转 loading（`:536-542`）
- [已实现] 残留锁卡仅 `view.lock != null`（映射层要求 `attention === true`）；文案按 state 二选一（`:556-569`、`recovery-view.ts:112-114`）
- [已实现] 活跃操作卡：`operationType + startedAt + state` 徽章，行内无动作（`:577-585`）
- [已实现] incident 列表四列 + 行 `disabled={running}`；`decision` → 徽章 kind 与文案键（`:601-626`、`:147-164`）；`state` → 中文标签（`:203-212`）
- [已实现] 详情：快照有/无徽章、preview（只读 / 零写入常驻后缀）、verify（verdict + terminal + details + manualHints）、actionError、两态阻断原因、动作区三分支（`:629-780`、`recovery-view.ts:175-181`）
- [已实现] 救援卡：active 才渲染退出与折叠开关；短说明常显；机制说明挂悬停（`:784-824`）
- [已实现] 残留复制区：来源 / 开始时间 / 目录（`redact` 后）+ 两段式删除 + 423 出口（`IncompleteCopiesSection.tsx:85-126`）
- [已实现] 六个确认弹窗全部 `danger`（执行 / 重试 / 放弃 / 救援 / 解除 SAFE / 锁回收），取消只关弹窗（`:870-946`）

### 3.4 诊断四卡（要点）

- [已实现] 磁盘行策略三种呈现：`regenerable` → ok 徽章、`retained` → info + 保留期、`protected` → **纯文本无按钮**；`unreadable` 写「未统计」而非 0 B（`DiskUsageCard.tsx:192-203`、`disk-usage-view.ts:180-185`）
- [已实现] 「立即清理」`variant = includeExpired ? danger : primary`，禁用原因进 `title`（`:239-247`）；清理后回填**清理后重新体检的报告**，不额外打 GET（`:113`）
- [已实现] 覆盖面三空态分离（未知 / 确知为空 / 本页为空），`known:false` 一律渲染「未知」（`CoverageAuditCard.tsx:284-289`、`:152-157`）
- [已实现] 体检行：修复 `loading=isBusy(unitId)`、下载三态（Spinner / disabled / title 给原因）；issue chips 最多 2 条进屏（`SessionHealthDialog.tsx:546-581`）
- [已实现] 布局归位：重复 id 用 `role=radiogroup` 单选，未选全出 `keepMissing` 并禁用执行；无动作时**根本不画**执行按钮（`SessionLayoutSection.tsx:206-239`）
- [已实现] 回滚开关 `disabled = prefsBusy || busy || prefsEnabled === null`（未读到就禁用，不显示「关」）；写盘成功才改显示值（`RollbackCard.tsx:443-452`、`:330-345`）
- [已实现] 文件勾选：foreign 行**默认不勾**并加提示；文件名只有给了 `view` 才是按钮（不给假入口）；删除行无勾选框（`RollbackFileChanges.tsx:135-217`）
- [已实现] 「回退」`disabled = busy || !canRewind || selectionBlocked`（清单非空却一个没勾就拦下，避免宿主 400）（`RollbackCard.tsx:932-934`、`rollback-view.ts:1102`）

---

## 4 触发条件与状态变化

- [已实现] 档案侧状态全住 `runStore.profiles` 切片（`PanelState = ProfilesStoreSlice`），组件私有只剩详情正文三件（`EnvironmentPanel.tsx:72,130`；`run-store.ts:268`）
- [已实现] 唯一写入口 `patch()`，基线取 `runStore.getSnapshot().profiles`（迟到回执不用旧快照覆盖新数据）（`EnvironmentPanel.tsx:143-145`）
- [已实现] `load()` 落地时清五个「幽灵目标」：`selectedName/renameTargetName/copyTargetName/deleteTargetName` 按列表存在性、`stopTargetName` 按运行列表存在性（`:159-173`）
- [已实现] `phase` 由切片派生：已加载后刷新不打回骨架（`dsh-profiles-view.ts:53-56`）
- [已实现] 排序：当前 → 在跑 → 其余按名（`dsh-profiles-view.ts:33-44`，调用 `EnvironmentPanel.tsx:371-374`）
- [已实现] 行动作判据 `profileRowAction`：无记录=launch / 有且非当前=stop / 当前=current（界面不渲染按钮）（`dsh-profiles-view.ts:245-249`）
- [已实现] 残留行只认宿主显式标记，不从 shape/空 bundles 猜；动作位只剩删除（`dsh-profiles-view.ts:278-280`、`EnvironmentPanel.tsx:624,641-648,722`）
- [已实现] 持久化白名单：保留 `profiles/current/selectedName/error/loadError/createName/createTemplate/subView`，其余回默认（`run-store.ts:1040-1076`、`:719-744`）
- [已实现] 事故侧：`recoveryRequired = incidents>0 ∪ lock!==null ∪ safeModeStuck ∪ incompleteCopies>0`（`recovery-view.ts:123-124`）；`safeModeStuck = blocked && clearable`（`:116-117`）
- [已实现] `execute` 的四处复位：execute 拒绝、verify 拒绝、末级 catch、成功 —— 任一处漏复位会让三个入口永久早退（`RecoveryPanel.tsx:341-375`）
- [已实现] SAFE MODE 解除判定看 `res.cleared` 而非 `res.ok`（`cleared=false` 也是成功响应）（`:454-455`）
- [已实现] 写槽单槽 + key 校验：`endRecoveryWrite` 只在 key 匹配时清，防晚到 finally 抹掉新动作（`use-recovery-write.ts:51-58`、`run-store.ts:1904-1916`）
- [已实现] 诊断侧 `busy` 由 `writeKey === WRITE_KEY.diskCleanup` 推导 ⇒ 跨页签仍生效（`DiskUsageCard.tsx:45-46`）
- [已实现] 覆盖面请求串行化 + 迟到响应按序号丢弃、卸载推进序号（`CoverageAuditCard.tsx:79-83,127-131`）
- [已实现] 回滚预览默认值每次打开重算，并清 `allowPartial/result/inlineDiff`（`RollbackCard.tsx:231-242`）；台账选中键失效回落 `groups[0]`（`:422`）

---

## 5 跳转与返回

- [已实现] 环境页**没有内部 URL 路由**：整个档案子系统只有 `subView` 一个视图维度，分段切换不产生历史，浏览器后退回不到上一个子视图（`EnvironmentPanel.tsx:416`、`run-store.ts:317`）
- [已实现] 唯一真实跳转 = 运行卡「打开」：新窗口打开另一个 DSH 实例，离开且不提供回到本页的入口（`:464`、`common/ui.tsx:46`）
- [已实现] 弹窗返回 = 关闭即原地；目标档案/实例消失时对应弹窗**自己关掉**（`:167-172`）
- [已实现] 确认框取消与成功回执各自的清场字段见 §3.2 表与 `:233,257,277,296,353`
- [已实现] 维护子视图：入口只写 store，落点是子视图**顶部**而非具体卡；返回 = 切子视图/切页签，状态由 `RecoveryStoreSlice` 承接，切回不重拉（`RecoveryPanel.tsx:116-128`）
- [已实现] 体检弹窗关闭即卸载、状态释放（`SessionHealthCard.tsx:117-131`）；台账弹窗可从 ⌘K 外部打开（`RollbackCard.tsx:152-155`）
- [未接线] 从详情弹窗跳到「该档案的运行实例」：不存在，详情是终点（`:811-813` Footer 只有一个关闭）

---

## 6 已接线 / 未接线 / 异常 / 待确认

### 6.1 已接线（端点 → 客户端方法，逐条对得上）

| 端点 | 客户端 | 证据 |
|---|---|---|
| `GET /profiles` | `profilesList()` | `routes/profiles.ts:70` · `api.ts:765` |
| `GET /profiles/detail` | `profileDetail(name)` | `:118` · `api.ts:770` |
| `POST /profiles/create`（gate） | `profileCreate` | `:130` · `api.ts:779` |
| `POST /profiles/copy`（gate） | `profileCopy` | `:156` · `api.ts:789` |
| `POST /profiles/rename`（gate） | `profileRename` | `:189` · `api.ts:800` |
| `POST /profiles/delete`（gate） | `profileDelete` | `:209` · `api.ts:806` |
| `POST /profiles/launch`（不过 gate，≤30 s） | `profileLaunch` | `:93` · `api.ts:830` |
| `POST /profiles/stop`（不过 gate） | `profileStop` | `:233` · `api.ts:818` |
| `/recovery/status`、`/:id` × 6、`lock/recover`、`safe-mode/clear` | `RecoveryApi` | `routes/recovery.ts:493-1117` · `recovery-api.ts:124-326` |
| `/disk-usage`、`/disk-usage/cleanup`、`/coverage-audit` | `getDiskUsage` / `cleanupDiskUsage` / `runCoverageAudit` | `api.ts:872,882,899` |
| `/recovery/sessions`(±repair/rollback/layout)、`/rollback-points`(±preview/file-diff/rewind/delete/prefs/cleanup) | `RecoveryApi` | `recovery-api.ts:135-273` |

- [已实现] `lock/recover` 与 `safe-mode/clear` **故意**不过 mutation gate：gate 正是它们要解开的东西，走 gate 必然 423 死锁（`routes/recovery.ts:1074-1077,1095-1098`）
- [已实现] 命令表与 dispatch 的一一对应有源码级守卫：`commands.test.ts:164-172` 读 `runCommand` 源码逐条比 case；五条环境相关命令全部有分支

### 6.2 未接线（能力在、界面无入口 → 明细见 §8）

- 档案：`copyFailed` / `deleteFailed` 文案、`currentSessionFormatVersion`、`ProfilesSummary` 五字段、`caps.detail`+`caps.delete`、外部实例的 open、`startedAt`、`durationMs`、`dir` 复制
- 事故：`POST /:id/confirm`、`rescue.open` 定位、`view.state`、`sortIncidentsByNewest`、`isContinue`、`lock.removed`、`safeMode.reason/unresolved`、`rescue.restored/needsRestart/code`、`running[].runId/status`、`copyT`
- 诊断：`legacyRows`、`latestBackupBytes/At`、`includeSessions`、`mode:'compare'`、`sessions(limit)`、`nextSteps`、`projectKey`、`structurallyChecked`、`preRewindGuard`、`maxRecords*`、`rollbackPoint(id)`、`removedPayloads/Objects`、`foreignSessionId`

### 6.3 异常（行为与意图不符）

- [已实现] 详情弹窗错误无重试（只有静态 Banner；列表层却有 `onRetry`）—— `EnvironmentPanel.tsx:748` vs `:576`
- [已实现] 「刷新」零 loading 反馈：已加载后 `phase` 恒 `ready`，点击期间界面无变化 —— `:149-150,588`、`dsh-profiles-view.ts:53-56`
- [已实现] 表单级错误横幅会被详情 Modal 遮住（条件没排除 `selectedName!==null`）—— `:917`
- [已实现] 停止确认框不显示 `state.error`（其余三个框都在框内显示红字）—— `:876-890`
- [已实现] `profileErrorText` 只读 `message`、丢弃 `ConfigManagerApiError.code`（`common/http.ts:102`）—— `:82-95`
- [已实现] `launchBlockedReason` 的 `launchBlocked===null ? 'notWeb'` 是死分支（横幅只在非 null 渲染）—— `:399-401,485`
- [已实现] 两处横幅同条件不同级别 —— `recovery-view.ts:159-167` vs `RecoveryPanel.tsx:522-525`
- [已实现] `rescueHintKey` 的 `restartHint` 被渲染守卫排除（守卫要求 `applied`，该键只在 `!applied` 返回）—— `recovery-view.ts:295` vs `RecoveryPanel.tsx:821`
- [已实现] crash / rescue 查询失败静默 ⇒ 「读不到当没有」，两块整块消失 —— `RecoveryPanel.tsx:284-287,498,784`
- [已实现] 跨 key 并发写：`withRecoveryWrite` 无在飞检查，12 个 key 共用单槽 —— `use-recovery-write.ts:15-31,51-58`
- [已实现] `RollbackCard.hasApi` 把 `rollbackPointStorage` 列为必需，卡片自身从不调用（只读 `list.storage`）⇒ 缺该方法时整卡退化为「能力缺失」—— `RollbackCard.tsx:114-118`
- [已实现] 体检「离线出路」来自静态 `sessionRepairCommands()`，与宿主 `nextSteps.commands/notes` 是两份数据 —— `SessionHealthDialog.tsx:594` vs `session-inventory-view.ts:56`
- [UNVERIFIED] 磁盘清理成功后的 `onBackupsChanged` 回调在环境页**未被传入**（`RecoveryPanel.tsx:853`）⇒「磁盘 → 产物库」刷新链在环境页断开，是否另有刷新未验 —— `DiskUsageCard.tsx:36-38,114`

### 6.4 待确认

- [UNVERIFIED] 注释与实现相反 #1：`EnvironmentPanel.tsx:120`「刷新不保留 subView」vs `run-store.ts:1075/742` 显式恢复（A02）
- [UNVERIFIED] 注释与实现相反 #2：`EnvironmentPanel.tsx:424-425`「诊断三块、会话体检与回滚卡缺省收起」vs 实际四块全展开，两卡 2026-10-12 已退出折叠（`SessionHealthCard.tsx:99`、`RollbackCard.tsx:436`）
- [UNVERIFIED] 六个 ConfirmDialog 的 open 全在 `useState`（不进 store）：切页签即关闭、切回不重开，代码无注释说明这是刻意 —— `RecoveryPanel.tsx:222-252`
- [UNVERIFIED] `incompleteCopiesUnreadable=true` 时 `recoveryRequired` 仍为 false（口径注释明确「失败只是不知道」）⇒ 无红点、无横幅，唯一线索在页面底部 —— `recovery-view.ts:357-359`、`RecoveryPanel.tsx:840`
- [UNVERIFIED] `rollbackPreviewRows` 客户端已无调用点（只剩定义与测试）；是否随 2026-10-13 删除的「工作区/会话计数面板」一起下线 —— `rollback-view.ts:1138`、`RollbackCard.tsx:755-758`
- [UNVERIFIED] 体检 plan/applied 共用 `sessionRepairVerifyKey`，`unavailable` 一律呈「未验证」，但界面无「离线再验」入口 —— `SessionHealthDialog.tsx:151-152`
- [UNVERIFIED] 模板下拉在 `templates=[]`（旧宿主不返回）时显示什么、能否创建 —— `EnvironmentPanel.tsx:557-565,166`

---

## 7 必要的页面间流程

1. [已实现] **事故发现 → 处置**：外壳横幅/红点 → 维护与诊断 → 崩溃横幅或 incident 列表 → 选行（preview）→ 执行（danger 确认）→ verify → 成功横幅；SAFE MODE 随之清除后 status 重拉、横幅消失。
2. [已实现] **纯残留锁（incidents 恒空）**：blocked 横幅 → 空态行不出现 → 锁卡 → 确认 → `lock/recover` → 重拉。
3. [已实现] **结案但保护仍开（423 与空面板并存）**：`safeModeStuck` 卡 → 确认 → `safe-mode/clear`；`cleared=false` 时改说「先处理下面的恢复事项」。
4. [已实现] **DSH 起不来**：崩溃横幅归因 → 进入救援（确认）→ toast + 重拉救援卡 → 在救援卡退出（从备份逐字节还原）。
5. [已实现] **非 Web 形态想启动**：UI 判不可启动就**不发请求**，就地给终端命令（managed 不给命令）。
6. [已实现] **复制档案不带 node_modules**：回执给安装命令 → 用户在终端装完才能启动副本。
7. [已实现] **清理中断复制残留**：残留行只有「删除」→ 423 时给「解除安全模式」→ 重拉 → 再删。
8. [已实现] **体检 → 布局归位 → 重扫**：apply 落盘后 `onScan()`，列表与台账刷新，结果面板保留到用户关闭。
9. [已实现] **回滚 → 聊天入口**：台账读回 `rollbackEnabled` 写进进程内信号，聊天区「↺ 回退」按它显隐；删除/清理后 `resetChatPointCache()`，否则 30 s 内入口仍可点。
10. [已实现] **回退 → 子会话**：`childSessionId` 只在结果区单列一句，**没有**「跳到新会话」的跳转（原会话日志只读）。
11. [UNVERIFIED] **磁盘 → 产物库**：清理成功后本应回调刷新备份列表，但环境页未传该回调（见 §6.3 末条）。

---

## 8 能力到不了（39 条）

> 每条口径：能力名 → 存在处 → 缺什么 → 用户可见后果。编号 A=外壳 / P=档案 / I=事故 / D=诊断。
> 状态：已登记为 backlog（2026-12-08），本轮不修。其中 P07 / I11 / D04 三条按用户可感知严重度提为 P0，条目落 `.dsh/issue-ledger.md`「环境页 backlog」节；其余 36 条只在本节登记，不拆 issue。

### A 外壳（2）

- **A01 页签溢出后事故红点消失** → `ConfigManagerSection.tsx:531`（页签有 `css.navDot`）vs `:536-541`（溢出菜单只传 `id`+`label`） → `MoreMenu` item 无角标字段 → 窄窗口下环境页被挤进「更多 ▾」，`recoveryRequired` 提示从页签条消失；`navMeasure` 仍按带红点宽度量，容量判定与实际绘制不一致。
- **A02 注释声称刷新不保留子视图** → `EnvironmentPanel.tsx:117-121` vs `run-store.ts:1075`（写入）+ `:742`（恢复） → 注释未随实现更新 → 无直接可见后果，但会让后续实现者按错口径设计。

### P 档案列表（10）

- **P01 复制失败专用文案** → `dsh-profile-manager.ts:346`（`copyFailed: <原因>`）+ `locales/profiles.ts:133-148`（无该键）+ `EnvironmentPanel.tsx:80`（码表不含） → 码与文案都缺 → 复制失败显示「操作失败：copyFailed: EACCES…」而非「复制失败（已回滚）」。
- **P02 删除失败的定位文案** → `locales/profiles.ts:147`（「档案仍在磁盘上」）vs manager 抛裸 OS 错误（`:457,460,481,484`） → `profileErrorText` 靠 `message.includes(code)` 匹配 → 最该出现的一句永不出现，用户看到 `EPERM…` 不知道档案还在盘上。
- **P03 当前实例的会话格式基准** → `routes/profiles.ts:79`（回传 `currentSessionFormatVersion`）→ 客户端从不读，改用档案行的 `sessionFormatVersion`（`EnvironmentPanel.tsx:380`，值来自该档案自己的 node_modules） → 当前档案没装依赖时基准恒 null，版本风险徽章整列沉默。
- **P04 列表概览统计** → `dsh-profiles-view.ts:59-81`（`ProfilesSummary` 六字段）→ 界面只用 `summary.total`（`EnvironmentPanel.tsx:585`） → 没有「几个损坏档案 / 有没有装依赖」的汇总。
- **P05 行能力层两个能力位** → `dsh-profiles-view.ts:311-331`（`detail`/`delete`）→ 全仓 grep 零命中，两个按钮都无条件渲染 → 能力层只有 3/5 生效，将来改 cap 不会改变界面。
- **P06 外部/心跳实例的打开与复制** → `routes/profiles.ts:41-47`（心跳来源 `url` 硬编码 null）→ 卡片只在 `url!==null` 给「打开」 → 「:3277 · 外部实例」是死文本，端口既不能打开也不能复制。
- **P07 删除有实例在跑的档案（含当前档案）** → 删除按钮无运行判据（`:722-728`）+ 路由前置 `instanceRunning`（`routes/profiles.ts:214`）+ 当前行不渲染停止（`:468`） → 行内无「先停止」联动 → 勾了确认仍只得到「请先停止再删除」，而停止按钮不存在 ⇒ 当前档案在环境页永远删不掉。
- **P08 实例启动时刻** → `dsh-profile-shared.ts:134`（`startedAt`）+ `routes/profiles.ts:44,55` → 运行卡只渲染端口与来源 → 重启后分不清哪个是自己刚起的。
- **P09 复制耗时** → `routes/profiles.ts:172`（`copy.durationMs`）→ 回执只读 `name`/`warnings` → 285 MB / 30 s 完全不可见，界面像「瞬间完成」。
- **P10 详情里的档案目录** → `EnvironmentPanel.tsx:763-766`（`dir` 只有 mono 文本）→ 无复制按钮（同页其它可复制文本都有） → 定位/清理档案目录只能手抄含反斜杠的长路径。

### I 事故侧（14）

- **I01 救援模式命令定位不到救援卡** → `commands.ts:179` + `ConfigManagerSection.tsx:445` → 只 `openMaintenance()`，无 `requestRollbackLedgerOpen` 那类定位动作（对比 `:447-450`） → 命令说「救援模式」，落地却在子视图顶部；救援卡在十块之后。
- **I02 `restartHint` 分支永不可达** → `recovery-view.ts:294-296` + `RecoveryPanel.tsx:821` → 守卫要求 `applied`，该键只在 `!applied` 返回 → 进入救援后看不到「需重启才生效」，误以为已生效。
- **I03 同一事实两处横幅级别相反** → `recovery-view.ts:159-167`（未阻断 → warn）vs `RecoveryPanel.tsx:522-525`（恒 error） → 面板未复用 `recoveryBannerSpec`，`lock` 也未参与 → 只有残留复制这类非阻断事项时，外壳黄色、面板红色说同一件事。
- **I04 `RecoveryView.state` 11 值分类零渲染点** → `recovery-view.ts:27-38,125-131` → 面板只消费 8 个字段，`view.state` 全仓仅测试引用 → 无法表达「正在恢复 / 正在验证」，`RECOVERING` 与 `NEEDS_ATTENTION` 界面同形。
- **I05 `sortIncidentsByNewest` 从未被调用** → `recovery-view.ts:242`（只被自身单测调用） → 面板直接 `view.incidents.map`（`RecoveryPanel.tsx:607`） → 列表顺序 = 宿主返回顺序，最新事故不一定在第一行。
- **I06 `isContinue` 无渲染点** → `recovery-view.ts:52,109` → 列表/详情都不读它 → 「续跑」类 incident 与普通回滚在列表上无视觉区分，要点开确认弹窗才知道。
- **I07 两步确认只走一步** → `routes/recovery.ts:1122,1138` + `recovery-api.ts:286` → 面板从不调 `confirm`，`execute` 直接带 `userConfirmed=true`（`:347`） → 若宿主把 confirm 当执行前必需步，两边口径无法从界面判断。
- **I08 `lockRecover.removed` 未判** → `ui/types.ts:408-412` + `RecoveryPanel.tsx:434`（只看 `ok`） → `ok=true, removed=false` 时仍弹「已回收」。
- **I09 SAFE MODE 被拒细节被丢** → `ui/types.ts:420-425` + `RecoveryPanel.tsx:454-455` → `reason`/`unresolved:N` 不渲染 → 只说「仍有未解决事项」，不告诉几条、不指向列表。
- **I10 救援回执三字段未渲染** → `incident-api.ts:52-60` + `RecoveryPanel.tsx:296-299`（只读 `ok`/`message`） → `restored`/`needsRestart`/`code` 丢弃 → 退出救援后没有「还原了什么」的回执，「需重启」还落在 I02 的死分支里。
- **I11 写盘互斥只在同 key 生效** → `run-store.ts:1904-1906`（无在飞检查）+ `use-recovery-write.ts:15-31`（12 个 key 单槽） → 各按钮只 disabled 自己的 key → 锁回收仍在写时 SAFE MODE 解除仍可点；第二动作覆盖单槽后第一个按钮飞行中变可点，可对同一控制面发两个并发写。
- **I12 crash/rescue 失败静默** → `RecoveryPanel.tsx:284-287`（两个 rejection 都是空函数） → 失败不落 `actionError` 也不落标志 → 两块整块消失，与「确实没崩溃」完全同形。
- **I13 `running[].runId/status` 未渲染** → `ui/types.ts:335` + `RecoveryPanel.tsx:593-595`（只一句固定文案） → 多个 recovery run 时看不出是哪一个、什么状态。
- **I14 `copyT` 零消费** → `RecoveryPanel.tsx:82`（声明）+ `:861`（唯一去处是 `SessionHealthCard`） → 事故侧不渲染复制按钮，无落地 → 无直接后果，但将来加复制入口时 recovery 命名空间里没有剪贴板 Toast 文案。

### D 诊断四卡（13）

- **D01 遗留数据占用清单** → `disk-usage-view.ts:194-206` `legacyRows` + `core/disk-usage.ts:122` `LEGACY_DATA_DIRS` → 正文只渲染 `vm.rows`（`DiskUsageCard.tsx:167-249`），`vm.legacy` 零读取 → `dataDir/checkpoints` 这类旧库既不显示也不进合计，用户看到「总计很小但磁盘在涨」。
- **D02 最新备份体积与时间** → `core/disk-usage.ts:172-178` `latestBackupBytes/latestBackupAt` → 卡只取 `keepLast` 拼 title（`DiskUsageCard.tsx:83-84,139-141`） → 界面答不了「最近一次备份多大、什么时候」。
- **D03 覆盖面是否把 sessions 算进** → `routes/audit.ts:80-81`（`includeSessions`，GET `?sessions=0`、POST body）→ `ui/types.ts:533-537` `CoverageAuditRequest` 只有 offset/limit，`api.ts:899-908` 只透传这两项 → 会话目录极大时无法关掉跑纯 home 体检，预算被吃光只能看 partial。
- **D04 覆盖面「对账模式」整套死码** → 端点 `routes/audit.ts:255-258`（显式 501）+ 视图 `coverage-audit-view.ts:612` `buildCompareView` + 文案 `i18n.ts:602-610` 中英齐备 → 卡片不 import、`api.ts:899` 不传 `mode` → 界面永远只回答「本机覆盖了什么」，回答不了「两台机器差在哪」。
- **D05 会话体检行数上限** → `recovery-api.ts:135` `sessions(limit?)` + `routes/recovery.ts:634-646` → `SessionHealthCard.tsx:79` 调用无参，全仓无第二处传 limit → 1000+ 条时永远全量扫描+回传，`truncated` 恒 0。
- **D06 宿主 nextSteps 被硬编码命令表替换** → `session-inventory-view.ts:56` + `routes/recovery.ts:669` `sessionHealthNextSteps(...)` → 弹窗渲染静态 `sessionRepairCommands()`（`SessionHealthDialog.tsx:594`），`nextSteps.commands/notes` 零渲染 → 用户拿到与本次现场无关的固定清单，`notes` 整段不可见。
- **D07 会话归属工作区键** → `session-inventory-view.ts:331-332`（已算好，`:386`）→ 行内 meta 不渲染，全文件无引用；而同屏布局区显示了 `projectKey`（`SessionLayoutSection.tsx:162`） → 无法从行上判断对话属于哪个工作区，两处口径不一致。
- **D08 结构校验条数** → `session-inventory-view.ts:47` `summary.structurallyChecked` → `SessionHealthSummaryView`（`:402-423`）未包含它 → 分不清「结构没问题」与「结构没查」。
- **D09 回退前的救援点策略** → `rollback-view.ts:660` `preRewindGuard` + 宿主 `routes/recovery.ts:933-934` 接该字段 → `RollbackCard.tsx:282-290` 不传（聊天入口固定 `'require'`），设置页无控件 → 两处行为不可见地不同，想省盘或强制留点只能去聊天入口。
- **D10 宿主真实留存上限** → `rollback-view.ts:379-384` `maxRecords/maxRecordsPerSession/maxGuards` → `RollbackCard.tsx:567-572` 用编译期常量 `ROLLBACK_MAX_POINTS_*`（`rollback-view.ts:247-257`），客户端无 `maxRecords` 引用 → 宿主调过上限时界面仍报「每会话 20 / 全局 50」，用户按错数字判断该删哪些。
- **D11 单点详情接口** → `recovery-api.ts:176` `rollbackPoint(id)` + `rollback-view.ts:387-392` `RollbackDetailResult` → 全客户端无调用点 → 没有「打开某个回滚点详情」的界面；列表未渲染的字段（含 `RollbackStorageStatus.root/requirements`）永远看不到。
- **D12 台账清理细项计数** → `rollback-view.ts:364-372` `removedPayloads/removedObjects` → `RollbackCard.tsx:360-363` 只用 `removedRecords` 与 `bytes` → 内容副本/对象各删多少不可见，体积对不上时无核对依据。
- **D13 归属对话 id（哪条对话改的）** → `rollback-view.ts:1052-1055` `foreignSessionId`（引擎写入）→ `RollbackCard.tsx:398` 只取 `foreign` 的 path 列表 → 知道「被动过」却查不到是谁，只能凭文件名猜。

---

## 9 未覆盖面与已知偏差

- **未跑运行态**：全部结论来自源码与单测阅读；磁盘清理 ENOENT 现场、体检 1024 条列表、回退 fork 后跳转、旧 localStorage 载荷迁移均未真机点按（对应条目已标 `UNVERIFIED`）。
- **外壳全局态只做静态核对**：`recoveryRequired` 驱动的红点/状态栏/横幅三处已核同一数据源，但未构造「窄窗口溢出 + 有待处理事项」组合实测。
- **成员口径修正**：原 brief 说名称校验「三档」，实为四档（`required/tooLong/illegal/reserved`）；原怀疑「残留行删不掉」，经核 `requireManagedDir` 接受「有 package.json 或 有进行中标记」，残留行**可删**。
- **两次写者冲突（已查）**：`s3-diagnostics.md` 在 0:45 被第二个写者以不同结构（按卡分节、279 行）覆盖，0:47 又被诊断排查员按 brief 重写回当前版本，旧版未留副本（禁写第二个文件）。
  - 时间戳证据：该文件 0:47:01 为 34813 B、0:47:48 为 31062 B，47 秒内两次整文件重写；同目录 `PLAN.md` / `s0` / `s1` / `s2` 各只写一次且时间连续，无第三次写入痕迹。
  - 范围证据：`.tmp` 被 `.gitignore` 忽略，无 git 历史；DSH 不落「谁写的」标记，故**无法证明写者身份**。
  - 排除证据：全团队 Bot 清点后，除三名环境成员与本文件作者外，无任何 Bot 的职责涉及 `.tmp/evidence/env/`；同时段唯一在跑的另一个队长做的是活动/历史/关于页，路径不同。该路径只出现在本轮的成员 brief 里。
  - 处置：接受当前版本（内容已复核），结论记为**高度疑似诊断排查员自身的并发重复实例**，不是外部写入者。后续多人协作的目录按「一人一文件、生成器分文件」隔离。
