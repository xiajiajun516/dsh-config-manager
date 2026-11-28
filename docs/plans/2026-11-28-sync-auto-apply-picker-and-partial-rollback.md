# 自动应用分区选择器 + 失败回滚开关（分区级部分落地）

- 日期：2026-11-28
- 状态：PLAN（待红队）
- 队长：root（只规划/拆解/裁决，不改源码）
- 账本：`docs/plans/2026-11-28-sync-auto-apply-picker-and-partial-rollback.state.json`

## 1. 用户需求（原文，逐字）

> 1. 我需要你修改同步通道的自动应用范围按钮为当点击后会打开一个弹窗可以自由选择所有的同步通道的分区
> 2. 我需要你为同步通道设置页面添加一个按钮默认开启失败回滚功能,关闭后不会失败回滚; 使用分区级部分落地 + unlanded 可见

## 2. 已确认的产品取舍（用户 2026-11-28 回「按推荐」）

| 编号 | 问题 | 结论 |
| --- | --- | --- |
| Q1 | 弹窗能勾哪些分区 | **A**：只列本通道「自动同步允许面」。`sessions` / `workspaces` / 所有 `riskTier:'high'` 分区不出现 |
| Q2 | 与「同步内容」勾选的关系 | **A**：自动应用是新内容勾选的**子集**；未勾同步内容的分区置灰，不写进自动应用集合 |
| Q3 | 失败回滚开关作用面 | **A**：只管自动同步。手动「一键同步」（`applyItems`）保持恒整体回滚 |
| Q4 | unlanded 可见落点 | **A**：同步页通道卡一行「N 个分区未落地 · 查看」+ 展开明细 + 「立即重试」；不新增首页与历史入口 |

## 3. 现状证据（队长已核实，均为源码）

- UI 行：`src/client/sync/AutosyncCard.tsx:196-213`，`Select` 两档 `low` / `medium`。
- 配置：`src/sync/autosync-config.ts:85,142,161,322`；`autoApplyTier?: 'low'|'medium'`，缺省 `medium`，**per channel**（`AutosyncConfigByChannel`）。
- 风险表（`src/schema/section-registry.ts`）：low = settings/ui/providers/prompts/skills/agentPresets/agentInstructions/self；medium = plugins/mcp/workspaces；high = 其余 8 个。
- `syncOptIn` 只有 mcp='auto'、workspaces/sessions='manual'、其余（含 plugins/settings…）='off' —— **`syncOptIn` 不是候选面来源**，候选面来自 host 返回的 `syncSections`（`SyncSectionInfo`）即同步引擎实际处理的 portable 子集。
- `AUTO_SYNC_OPT_IN_SECTION_IDS` 当前仅 mcp；sessions/workspaces 为 manual-only（`src/sync/sync-selection.ts:99-108`）。
- 分流：`classifyMergePlan(plan, {firstSync, maxAutoTier})`（`src/sync/risk.ts:87-123`）；high 在类型层排除。
- 自动同步调用点：`src/sync/autosync-scheduler.ts:910-913` 传 `maxAutoTier`；失败分支 `:940-953` **直接 return**，跳过 Phase C。
- 引擎：`applyMergePlan`（`src/sync/sync-engine.ts:1910`）→ `executeImportPlan({rollbackOnError: DEFAULT_ROLLBACK_ON_ERROR})`（`:1994-1996`）→ 失败 `rollbackForFailure` + `clearApplyingSections` + return（`:2003-2011`），**跳过** `:2032 settleLandedSections`。
- `applyItems`（手动，`:2087`）同样恒 true（`:2155`）。
- 落地记账：`settleLandedSections(deps, applied, ineffective, exportApplied)`（`src/sync/apply-accounting.ts:143-155`）→ `recordUnlandedAfterApply` → `clearApplyingSections` → `exportApplied(landedAfterUnlanded(...))`。
- unlanded 判据：`nextUnlandedSections(prev, applied, ineffective)`（`src/sync/unlanded.ts:97`）；**只认 `ImportIneffectiveItem.sectionId`**，`dirty` 来自 ineffective；`hasUnattributedIneffective` ⇒ 本轮应用过的全部算未落地。
- `toIneffectiveItems` 只收 `status==='warning'`（`src/core/analyzer-ineffective.ts:36`）——**失败项不会自动进 ineffective**，这是需求 2 的关键缺口。
- `ApplyReport`（`src/sync/sync-engine.ts:391-425`）：`ok/applied/restoreId/rolledBack/rollbackFull/ineffective/warnings…`，无 `unlanded` 字段。
- 调度器已注入 `readUnlandedSections`（`:285,336,387`），在 `:1073,1201` 参与扣留；但 **status 路由不返回 unlanded**（`src/routes` 零命中）。
- `SyncSectionOption`（`src/client/sync/sync-view.ts:65-75`）无 `riskTier` / `autoSyncEligible` 字段。
- 写入白名单：`src/routes/sync.ts:1204-1206` 只接受 `'low'|'medium'`。
- 文件体量棘轮：`sync-engine.ts` 2233 行 / 135 KB 已顶上限；`tests/file-size-ratchet.test.ts` 会拦新增行数。

## 4. 设计（写死契约，供并行）

### 4.1 配置（`src/sync/autosync-config.ts`）

```ts
/** 自动应用的分区白名单（per channel）。undefined = 沿用 autoApplyTier（旧行为逐字不变）；[] = 一个都不自动。 */
autoApplySections?: SectionId[];
/** 失败时整体回滚（缺省 true = 既有行为逐字不变）。false ⇒ 分区级部分落地。 */
rollbackOnError?: boolean;
```

- 解析：`autoApplySections` 走 `normalizeAutoApplySections`（只留候选面内 id、去重排序）；非数组/空元素/未知 id 一律丢弃。`rollbackOnError` 只认 boolean，缺字段 → `true`。
- 写盘：两字段都进 `writeAutosyncConfig` 的规范化输出（缺省值也要落，避免「未写过」与「关掉」混淆）。

### 4.2 候选面（`src/sync/auto-apply-sections.ts` 新文件，零 IO）

```ts
export interface AutoApplyCandidate { id: SectionId; riskTier: SectionRiskTier }
/** host 侧：注册表 ∩ 同步面（由调用方传入已过滤的 syncSections id）∩ 非 manual-only ∩ riskTier !== 'high' */
export function autoApplyCandidates(syncSectionIds: readonly SectionId[]): AutoApplyCandidate[];
/** 归一化：undefined → undefined；数组 → 只在候选内的 id，去重排序 */
export function normalizeAutoApplySections(raw: unknown, candidates?: readonly SectionId[]): SectionId[] | undefined;
/** UI/报告用摘要：选了几个、共几个、等价表达 */
export function autoApplySelectionSummary(sections: readonly SectionId[] | undefined, candidates: readonly SectionId[]): { selected: SectionId[]; total: number };
```

- manual-only 判定单点：`AUTO_SYNC_OPT_IN_SECTIONS.includes(id)` 之外、且 `sectionMetaOf(id)?.syncOptIn === 'manual'` ⇒ 排除。
- `riskTier === 'high'` ⇒ 排除（与 `risk.ts` 的类型上限一致）。

### 4.3 分流（`src/sync/risk.ts`）

```ts
export interface ClassifyOptions {
  firstSync: boolean;
  maxAutoTier?: 'low' | 'medium';
  /** 有值时优先于 maxAutoTier：集合内自动应用，集合外进 review（conflict/firstSync 规则不变） */
  autoApplySections?: readonly SectionId[];
}
```

- 优先级：`decision==='skip'` → `'conflict'` → `firstSync` → `autoApplySections`（若给出）→ `maxAutoTier`。
- 未注册分区（`riskTierOf === undefined`）仍进 review，白名单也不能放行它。

### 4.4 host 同步分区信息

**生产者只有一处**：`src/index.ts:2174-2176` 的 `syncSectionCatalog`（filter `portability === 'portable' || OPT_IN_SYNC_SECTIONS.includes(a.id)`，再 map 四字段）与 `:1865` `RouteEnvInferred` 里的同名字段类型；`:2763` 注入 routeEnv。

三处同改：

```ts
// src/index.ts:1865 类型（同一行内追加，不新增行）
syncSectionCatalog: { id: SectionId; displayName: string; portability: Portability; defaultIncluded: boolean;
  riskTier: SectionRiskTier; autoSyncEligible: boolean; }[];

// src/index.ts:2176 映射（同一行内追加）
.map((a) => ({ id: a.id, displayName: a.displayName, portability: a.portability, defaultIncluded: a.defaultIncluded,
  riskTier: riskTierOf(a.id) ?? 'high', autoSyncEligible: isAutoSyncEligible(a.id) }));
```

`isAutoSyncEligible` 放在 `src/sync/auto-apply-sections.ts`（与候选面同一判据，避免两处规则漂移）：

```ts
export function isAutoSyncEligible(id: SectionId): boolean;  // = 非 manual-only ∧ riskTier !== 'high'
```

client 侧 `src/client/sync/sync-api.ts` 的 `SyncSectionInfo` 加两个**可选**只读字段（红队 F-14：`sync-view.test.ts:44/:71/:116` 三处 catalog 字面量只写四字段，而该文件归 S3；写成必填会让 S0 落地后 A1 红在别人文件里）：

```ts
riskTier?: SectionRiskTier;      // 缺省 = 老 host 未提供 ⇒ 不进候选、不显示
autoSyncEligible?: boolean;      // 同上；client 一律 `=== true` 收窄
```

**client 不复刻判据**，只用 host 给的布尔；`isAutoSyncEligible` 内部的 manual-only 判定取 `sectionMetaOf(id)?.syncOptIn === 'manual'`（host **不得** import client 的 `isManualOnlySyncSection`，`src/client/sync/sync-view.ts:1323`）。

### 4.5 引擎部分落地（`src/sync/partial-apply.ts` 新文件 + `sync-engine.ts` 窄改）

```ts
/** plan.items 的 id → adapter(=SectionId)；只收真分区 id */
export function sectionOfPlanItem(plan: ImportPlan): ReadonlyMap<string, SectionId>;
/**
 * 把 executed 里「真的写了又失败」的项合成为 ImportIneffectiveItem。
 * 必须排除两类：① plan.items 里 kind==='Error' 的预判阻断项（analyzer 刻意让它们 status:'failed'，
 * 但一个字节都没写，算 dirty 会让该分区被永久扣住）；② 映射不到分区的项。
 */
export function failedAsIneffective(
  plan: ImportPlan,
  executed: readonly ExecutedItem[],
  sectionOfItem: ReadonlyMap<string, SectionId>,
): ImportIneffectiveItem[];
/** 部分落地收尾：先记 unlanded（failed ∪ warning），再摘标记，最后只导出真正落地的分区 */
export async function settlePartialApply(deps: ..., applied, ineffective, failed, exportApplied): Promise<{ landed: Record<string, SectionData> | null; unlanded: SectionId[] }>;
```

**分区映射的唯一来源是 analyzer 已经算好的那份**：`src/core/analyzer.ts:959` 的 `sectionOfItem.set(...)` 覆盖逐项与 `:finalize` / `:finalizeImport`（这两类 `itemId` = `${adapterId}:finalize` / `adapterId + ':finalizeImport'`，**不在 `plan.items` 里**，只按 plan 建表必然命中 `hasUnattributedIneffective` ⇒ 整轮 applied 全记 unlanded）。因此在 `ImportResult` 增可选字段透出：

```ts
// src/core/types.ts（ImportResult）
/** 本轮 executed 的 itemId → 分区 id（含 finalize 项）；缺省 = 老结果无此信息 */
executedSectionIds?: ReadonlyMap<string, SectionId>;
```

`src/core/analyzer.ts` **只在 `:1148` 的返回对象内**加一行 `executedSectionIds: sectionOfItem`（partial 路径的唯一出口；`:1215` 是 `rollbackApplied` 出口、`:1009` 是 cancelled 出口，两者本轮不改 —— `rollbackOnError:true` 时引擎本就不读该字段）。**禁止**在 `partial-apply.ts` 里靠字符串前缀反推分区（`plugins:install:xxx` 会误判）。

`applyMergePlan(apply, opts)` 新增 `rollbackOnError?: boolean`（缺省 `true`）：

- `true`：现路径逐字不变（`:1994-2011`）。
- `false`：
  1. `executeImportPlan({ rollbackOnError: false })`；
  2. `!result.ok` 时**不 return、不调** `rollbackForFailure`（没有整体回滚可做）；
  3. **继续走 `:2015-2030`**（`pluginRemovalPlan` / `applyPluginRemovalStep` / `projectApplyReport` / `recordPluginRemovalUndo` / `roundExportCache.invalidate`）—— 跳过这步会丢 `review`（叶级冲突）、插件删除与 `needsRestart`；
  4. `:2032` 按 `partialFailed` 分叉：`settlePartialApply(...)` 替代 `settleLandedSections(...)`，`unlanded` 落 `sync-state.json`。**`partialFailed` 的确切定义（P-5；原文只写了名字、从未定义，实现先按 `!result.ok` 判、被 audit-engine F-1 判为错）**：两支互斥 ——
     - **支 A「知道哪块写坏了」**：`result.executed` 里存在 `status === 'failed'` 且 `plan.items` 的 `kind !== 'Error'` 的项（与 `src/core/analyzer.ts` 的 `hardFailed` 同口径；`kind:'Error'` 是预判阻断，不写也不该触发）。此支走常规 partial：`unlanded` = 失败项分区 ∪ 既有扣留（由 `nextUnlandedSections` 统算），`applied` = 干净落地分区，报告 `ineffective` 用 `failedAsIneffective`（只含可归属项，与界面口径一致）。
     - **支 B「不知道写了什么」= fail-closed**：`!result.ok` 且支 A 为空（整体回滚 / 用户取消后保留已应用项的出口）。**绝不许**当成「部分成功」——那会清掉上一轮扣留（`unlanded.ts:104-110` 的清除条件是 `applied ∧ !dirty`）、把 `applied` 报成全部、把「不可证」当「已落地」。必须往 `ineffective` 塞一个无 `sectionId` 的哨兵，使 `hasUnattributedIneffective` 为真 ⇒ 本轮 `applied` 全部记 unlanded、既有 prev 扣留一个都不清除；报告 `applied: []`、`unlandedSections` = 本轮 applied ∪ prev，并附一条可区分的 warning（用户看到「部分成功」而实际一个都没落地，必须能分辨）；
  5. `landed === null` **或** `partialFailed`（支 A 或支 B 任一成立）⇒ 走「不推进基线」返回，`recordBaseline` 完全不调用；
  6. 返回体与成功路径**逐字段同源**（红队 F-17：漏 `pluginRemovals` 会让界面与成功路径不一致）：`withResidue({ ok:false, applied: 干净落地分区, restoreId, rolledBack:false, review: heldReview, warnings: [...], ineffective: [...projection.ineffective, ...failedAsIneffective(...)], skipped: projection.skipped, unlandedSections, ...(restartNeeded ? { ...(pluginStep.removals.length === 0 ? {} : { pluginRemovals: pluginStep.removals }), needsRestart: true } : {}) })`。
- `ApplyReport` 新增 `unlandedSections?: SectionId[]`（缺省不出现 = 没有）。

**不变量**：`restoreId` 始终存在（快照在写第一个字节前建）；`unlanded` 分区绝不进上行集合；基线只在 `landed !== null && !partialFailed` 时推进（支 B 也属 partial，同样不推进）；`rollbackOnError: true` 时行为与今天逐字一致（含 `rollbackFull` 语义）；手动路径 `applyItems` 恒整体回滚，不受本开关影响（Q3-A 的产品边界）。
- **（2026-11-28 终审补，FE-2）回滚报告优先于 executed**：`result.rollback !== null` 表示「写了又被撤了」，此时 `executed` 里的 failed 项不再构成「部分落地」的证据 —— 一律走 fail-closed（本轮 `applied` 全记 unlanded、上一轮扣留一个都不清、报 `applied: []`、附 unproven 告警），即使 `failed` 非空也如此。判据：`unproven = failed.length === 0 || result.rollback !== null`。
- **（2026-11-28 终审补，FE-4）零落地轮次禁止破坏性步骤**：`!result.ok` 且本轮没有任何分区干净落地时，不得执行 `applyPluginRemovalStep`（`deletePlugins: true` 会真卸插件），并在代码里留一行理由注释。

### 4.6 调度器（`src/sync/autosync-scheduler.ts`）

- 分流传 `autoApplySections: cfg.autoApplySections`（有值时才传，避免改变旧路径）。
- `applyMergePlan` 传 `rollbackOnError: cfg.rollbackOnError ?? true`。
- `applyReport.ok === false` 且 `rollbackOnError === false` 且 `applyReport.applied.length > 0`：
  - **不 return**：`unlandedSections = applyReport.unlandedSections ?? ineffectiveSectionsOf(...)`，继续 Phase C；
  - 本轮 `status: 'partial'`（既有枚举）；
  - **两条收尾路径都必须带失败信号**（红队 F-1）：
    - 有本地改动路径（`:940-953`）：`status:'partial'`、`consecutiveFailures: cfg.consecutiveFailures + 1`、`error` = 失败项摘要、`failureCountAtRun` 同步；
    - 无本地改动路径（`:1195-1233`）：该处 `consecutiveFailures: 0` 与 `failureCountAtRun: 0` 是**成功路径字面量**，partial 时必须改成 `applyFailed ? cfg.consecutiveFailures + 1 : 0`，并在 `result` 里补 `...(applyFailed ? { error } : {})`；
    - ⚠ `applyFailed` / `applyError` 必须声明在 `:855-873` 那组外层 `let`（与 `appliedSections`、`unlandedSections` 同级）——Phase B 整体在 `if (conflictedSections.length === 0) {` 内，声明在分支里会让 `:1195-1233` 够不到（红队 F-16）；
  - **历史只写一条**（`appendHistory` 只允许调用一次）。
- `applied.length === 0`（一个分区都没落地）⇒ 仍按 `failed` 返回（否则「什么都没写却报 partial 并上行」）。
- **退避与定时器要认 partial**：`writeFinalConfig` 里的两处判据 `result.status === 'failed'`（`:1453` 算 `nextRetryAt`、`:1482` 重排远端定时器）改成「有失败信号」= `failed || (partial && consecutiveFailures > 0)`，否则部分失败会按正常间隔无限重跑。
- **partial 摘要的可见处**：`lastRunFailureMessage`（`src/sync/autosync-config.ts:266`）只认 `failed`，partial 的 `error` 上不了状态行 —— 本票**不改**该判据（避免把「失败」标签给 partial），摘要只走**历史条目 `error` 字段 + warnings**；A5 的断言查历史而非 `lastRunMessage`。
- 启动自洽审计：**不在本票范围内**（unlanded 已保证不上行；半应用插件由 `needsRestart` 透传）。

### 4.7 客户端

- `AutosyncCard` 那一行：`Select` → 只读摘要 + `Button`（文案如「8 / 10 个分区」）。点击开 picker。
- **摘要与可选性判定放 client 纯函数**（host 的 `autoApplyCandidates` 不能被 client import，跨端 import 会炸 bundle）：在 `src/client/sync/sync-view.ts` 新增
  - `autoApplyScopeSummary(options, selected, t): string` —— 「N / M 个分区」；
  - `autoApplyOptionState(option, selectedSyncSections): 'selectable' | 'disabled' | 'hidden'` —— `autoSyncEligible !== true` ⇒ `'hidden'`；未在同步内容勾选集合 ⇒ `'disabled'`；否则 `'selectable'`。
  **picker 只渲染非 hidden 项，过滤必须写在这个函数里**（红队 F-19：不留内联 `.filter(...)`，否则 A6 测不到）。输入全部来自 host 已给的 `SyncSectionInfo` 与「同步内容」勾选集合，**不复刻风险规则**。
- `AutoApplyPickerDialog.tsx`（新）：作为 `SyncSettingsDialog` 的第三个 `view`（`'autoApply'`）渲染，**不叠第二个 Radix 遮罩**（沿用 sessions view 的同层切换）。
  - 每行：分区名 + 风险徽章（低/中）+ Switch；`autoSyncEligible === false` 不出现；未在同步内容勾选集合里的置灰并附「先在同步内容勾选」提示。
  - 底部：全选 / 全不选 / 完成 / 取消（取消不写盘）。
- 新开关行：`失败时整体回滚`（Switch，缺省开），hint 说明关掉后「失败分区整块记为未落地、其余分区正常落地并上行」。
- unlanded 行：`SyncChannelEntryCard`（或 `SyncChannelSection`，由成员定，**只选一处**）显示「本机有 N 个分区未落地 · 查看」，展开列分区名 + **本轮失败原因**（来自放宽判据后的 `lastRunMessage`；不新增 per-section 字段 —— P-4 裁决：`sync-state.json` 只存 id，扩到 message 要升格式 + 三文件改动，收益边际），附「立即同步一次」。该按钮必须打 **`POST /api/dsh-config-manager/sync/autosync/run`**（→ `scheduler.runOnce(channel, { reason: 'unlanded-retry' })`），**不得**走 `runSyncSmart` 的手动合并确认视图 —— 手动 `applyItems` 恒整体回滚，拿它重试等于让失败分区永远补不上（AC-4）。只在**当前激活通道**那张卡显示（AC-6）：unlanded 是设备级一份（`route-support.ts:550-551` 注释），四张卡同显会被读成「每条通道各自没落地 N 个」。
- 数据：`sync/status` 返回 `unlandedSections: SectionId[]`；**`src/routes/route-support.ts` 里 `buildAutosyncStatus`（`:495-554`）与 `buildAutosyncStatusByChannel` 各有一份返回对象字面量，两处必须同时加**（只改一处会让两个入口不一致）。
- 客户端两条必经通道：`src/client/sync/SyncPanel.tsx:1166` 的 `patch` 字面量要加 `autoApplySections?` / `rollbackOnError?`（否则 S3 传参过不了 A1）；`sync-view.ts:1292-1294` 的 `autosyncEffectiveOptions` 的 `Pick<>` 要放宽到新字段。
- **文案键全在 `src/client/sync/sync-locales.ts`（zh/en 同文件）**，该文件归 S3 独占（S0 只写 host 侧 `engineMsg` 键，若需要）。

## 5. 步骤（写作用域互不重叠）

| id | 目标 | 写作用域 | 依赖 | 验收 |
| --- | --- | --- | --- | --- |
| S0 | 契约层：配置字段 + 候选面 + 分流 + host 分区信息 + 路由 | `src/sync/autosync-config.ts`, `src/sync/auto-apply-sections.ts`(新), `src/sync/auto-apply-sections.test.ts`(新), `src/sync/risk.ts`, `src/sync/risk.test.ts`, `src/index.ts`(计数注释 2 处 + **auto-apply 接线 3 处**：`:178-181` 两条 import 用分号并进既有行（3796 只剩 1 行余量下的妥协）、`:1865` `RouteEnvInferred.syncSectionCatalog` 元素类型加 `riskTier`/`autoSyncEligible`、`:2176` catalog map 用 `riskTierOf(id) ?? 'high'`（fail-closed）与 `isAutoSyncEligible(id)`；`git diff --numstat` 应为 `5 5`、`wc -l` = 3795 ≤ 3796), `src/routes/route-support.ts`(两份 builder + `autoApplyTier` 回填), `src/routes/sync.ts`(写入白名单), `src/client/sync/sync-api.ts` | — | A1 A2 A3 A9a |
| S1 | 引擎：`applyMergePlan` 参数化 + 部分落地收尾 + `ApplyReport.unlandedSections` + analyzer 投影 | `src/sync/partial-apply.ts`(新), `src/sync/partial-apply.test.ts`(新), `src/sync/sync-engine.ts`(仅 1910-2110 区间与新字段), `src/core/analyzer.ts`(return 处一行), `src/core/types.ts`(`ImportResult` 一个可选字段), `tests/file-size-ratchet.test.ts` 与 `docs/known-issues/tech-debt.md`(仅当必须上调棘轮) | S0 | A1 A4 A8 A12 |
| S2 | 调度：传参 + partial 不中断 + 两条收尾路径的失败信号 + 退避判据 | `src/sync/autosync-scheduler.ts`, `src/sync/autosync-scheduler.test.ts` | S1 | A1 A5 |
| S3 | UI：摘要按钮 + picker 视图 + 回滚开关行 + unlanded 行 + client 派生 + zh/en 文案 | `src/client/sync/AutosyncCard.tsx`, `src/client/sync/AutoApplyPickerDialog.tsx`(新), `src/client/sync/SyncSettingsDialog.tsx`, `src/client/sync/SyncChannelEntryCard.tsx`, `src/client/sync/SyncPanel.tsx`, `src/client/sync/sync-view.ts`(S0 不动它；S3 独占), `src/client/sync/sync-view.test.ts`, `src/client/sync/sync-locales.ts` | S0 | A1 A6 A7 A9b A13 |
| S4 | 文档与变更日志 | `CHANGELOG.md`, `docs/contracts/sync-channel-v1.md`(若涉及), `DESIGN.md`(若新增形态) | S1 S2 S3 | A10 |

> S0 在 r2/r3 追加的写域（同属本票，均已交付）：`src/sync/autosync-config.test.ts`、`src/sync/risk.test.ts`、`src/routes/sync.test.ts`、`src/client/common/routes.ts`（`SYNC_API.autosyncRun` 唯一定义处，`sync-api.ts` 只重导出）、`tests/route/route-fence.test.ts` + `tests/route/route-parity.test.ts`（路由计数 76→77 / 合计 83→84）、`src/routes/index.ts` + `src/routes/kit.ts`（计数注释）、`AGENTS.md`（同一处数字，只改数字）。

共享文件纪律：`sync-view.ts` 只在 S3 写（S0 不碰）；`sync-locales.ts` 只在 S3 写；`src/index.ts` 只在 S0 写；`CHANGELOG.md` 只在 S4 写；`package.json` 任何人不动（本票不发版）。

## 6. 验收门槛（命令 + 预期）

| id | 命令 | 预期 |
| --- | --- | --- |
| A1 | `npm run typecheck` | exit 0，无输出错误 |
| A2 | `node --test src/sync/auto-apply-sections.test.ts` | 全 pass；含「未知 id 丢弃」「high 不能进候选」「undefined 保持 undefined」 |
| A3 | `node --test src/sync/risk.test.ts` | 全 pass；含「有白名单时 tier 不生效」「未注册分区仍进 review」 |
| A4 | `node --test src/sync/partial-apply.test.ts` | 全 pass；含「失败项 → 该分区 unlanded」「干净分区不 unlanded」「warnings 也算 dirty」「`kind:'Error'` 的 failed **不**进 dirty」「finalize 失败 ⇒ 只该分区 unlanded」「完全映射不到 ⇒ 全 applied 进 unlanded（兜底）」 |
| A5 | `node --test src/sync/autosync-scheduler.test.ts` | 全 pass；新增四条：① partial 继续上行且历史条目数 = 1；② `hasLocalChanges: async () => false` + 部分落地 ⇒ `status:'partial'` + `consecutiveFailures === 1` + 历史 `error` 非空；③ 该轮 `lastRunNextRetryAt` 出现；④ applied 为空仍按 `failed` |
| A6 | `node --test src/client/sync/sync-view.test.ts` | 全 pass；含「摘要 = N / M」「未勾同步内容 ⇒ `'disabled'`」「`autoSyncEligible !== true` ⇒ `'hidden'`」 |
| A7 | `npm test` | 全绿（含 `tests/file-size-ratchet.test.ts`） |
| A8 | `node --test src/sync/unlanded.test.ts` | 全 pass（既有语义未被改坏；`apply-accounting` 没有独立测试文件，其部分落地语义由 A4 的 `settlePartialApply` 用例覆盖） |
| A9a | `node --test src/core/engine-locale.test.ts` | exit 0（S0：若新增 engineMsg 键，只能追加，既有键指纹不动） |
| A9b | `node --test tests/i18n-hardcoded-guard.test.ts` | exit 0（S3：新 UI 文案零硬编码） |
| A10 | `npm run build` → `node --test src/client/bundle-selfcontained.test.ts` | build exit 0；bundle 护栏 0 命中 `require("node:` |
| A11 | `node --test tests/packaging-contract.test.ts` | 全 pass（未动版本号 ⇒ 不触发） |
| A12 | `node --test tests/file-size-ratchet.test.ts` | exit 0（S1 改完即跑；超限则按 R8 处置，不允许先破后补） |
| A13 | `node --test src/client/sync/SyncSettingsView.test.ts` | exit 0（该文件另有一道 `SyncPanel.tsx` ≤ 1600 守卫；**真正的棘轮在 A12**：`tests/file-size-ratchet.test.ts` 登记 `SyncPanel.tsx` 上限 **1590** —— P-2 已纠正） |

## 7. 风险与触发条件

| id | 风险 | 触发条件 | 处置 |
| --- | --- | --- | --- |
| R1 | `sync-engine.ts` 顶破体量棘轮 | `tests/file-size-ratchet.test.ts` 失败 | 把新逻辑全部挪进 `partial-apply.ts`，引擎只留 3 行调用 |
| R2 | 部分落地让半成品上行 | 失败分区未进 `unlandedSections` | A4 的「失败项 → 分区」用例必须先在测试里红；上线前用 `nextUnlandedSections` 单测钉住 |
| R3 | 历史/状态重复写 | `applyReport.ok === false` 分支仍走旧 `writeFinalConfig` | A5「历史条目数 = 1」用例 |
| R4 | 嵌套 Modal 被宿主 overlay 遮住 | 新 picker 挂 `document.body` | 必须复用 `common/Modal`（Portal 指 `#dsh-config-manager-root`）；同层 view 切换，不叠遮罩 |
| R5 | 旧配置行为漂移 | 无 `autoApplySections` 时分类结果变化 | A3「有白名单才生效」+ 既有 `autosync-risk-tier.test.ts` 全绿 |
| R6 | 客户端跨端 import 进 bundle | 新文件 import 了 node 模块 | A10 bundle 护栏 |
| R7 | 手动路径被误改 | `applyItems` 也被参数化 | S1 明确「`applyItems` 恒 true，只加注释说明」 |
| R8 | 体量棘轮余量不足 | 实测（2026-11-28，P-5 纠正原记）：`sync-engine.ts` **2237 / 上限 2237（余 0）**、`src/index.ts` 3795 / 上限 3796（余 1）、`SyncPanel.tsx` 1590 / 上限 1590（余 0）、`analyzer.ts` 1392 / 1400 | 先把新逻辑整体下沉进 `partial-apply.ts`（新文件不在棘轮表，是首选减压阀）；仍不够则同轮上调 `tests/file-size-ratchet.test.ts` 并在 `docs/known-issues/tech-debt.md` 记账（tech-debt #26 有先例）。`src/index.ts` 只许行内追加（不新增行）。**下一处动 `sync-engine.ts` 前先抽纯函数**（候选：`applyMergePlan` 的 4' / 4'' 段） |
| R9 | finalize 项映射不到分区 ⇒ 整轮被扣 | A4「finalize 失败 ⇒ 只该分区」失败 | 必须用 `ImportResult.executedSectionIds`；禁止按 `itemId` 字符串前缀反推（`plugins:install:xxx` 会误判） |
| R10 | partial 摘要不上状态行 | 用户关了回滚后看不到「哪些项失败」 | 已知取舍：`lastRunFailureMessage` 只认 `failed`；摘要只走历史条目 `error` + warnings。若用户要求上屏，另开票改该判据 |

## 8. 非目标

- 不发版、不改 `package.json.version`。
- 不给 sessions / workspaces 开放自动下行。
- 不改手动「一键同步」的回滚语义。
- 不在本票引入启动期自洽审计（`bootSafetyAudit`）。
- 不新增首页/历史页的 unlanded 入口。
- 不重构 `classifyMergePlan` 的既有风险模型。

## 9. 工时草案（可调整）

| 步骤 | 预计 | 里程碑 |
| --- | --- | --- |
| S0 | 3 h | 契约冻结，A1–A3、A9a 绿 |
| S1 ∥ S3 | 5 h / 4.5 h | A4、A12、A6 绿 |
| S2 | 3 h | A5 绿 |
| S4 | 0.5 h | A10 绿 |
| 审计（4 个并行） | 1 h | 逐条 PASS/FAIL |
| 对抗测试 | 2 h | 场景族覆盖 |
| 合计 | ≈ 14.5 h（2 个工作日） | |

## 10. 成员回报要求

- 改了哪些文件（绝对或工作区相对路径）。
- 跑了什么命令 + **原始输出**（失败也要贴）。
- 判定：PASS / FAIL / NOT VERIFIED，未验证项写原因。
- 不动 `docs/plans/**`；不动他人写作用域；不 `git commit`（由队长统一收尾）。

## 11. ADVERSARIAL 场景清单（预置，返工收敛后按此派测）

每个场景必须写「构造了什么输入 / 观察到什么 / 预期是什么」。**不许只看单测绿**：至少 6 条要走真实 `SyncEngine`（不是 mock）。

| id | 族 | 构造 | 预期 |
| --- | --- | --- | --- |
| X-1 | 空值 | `autoApplySections: []` | 全部分区进 `review`、autoApply 为空 ⇒ **零本地写入**、基线不动、状态 `skipped`（不是 failed）；不得因「没有可应用项」误判 partial |
| X-2 | 满值 | 10 个候选全选 | 与 `tier='medium'` 等价（plugins/mcp 自动落）；`workspaces` 仍不进候选面（Q1-A） |
| X-3 | 单点失败 | 关回滚、3 分区中 `plugins` 的 adapter 抛错 | `ok:false`；`applied` 只含另 2 个；`unlandedSections:['plugins']` 落 `sync-state.json`；基线已推进但**不含 plugins**；`previewPush` 不含 plugins（远端不被压小） |
| X-4 | 全失败 | 关回滚、所有 adapter 都抛 | `applied:[]`、`unlandedSections`=本轮全部、基线**不动**、不上行、状态 `failed`（不是 partial）；`consecutiveFailures` 递增 |
| X-5 | 支 B | 构造 `!result.ok` 且 executed 无 failed 项（cancelled / keptPartial 出口） | fail-closed：本轮 applied 全记 unlanded、**prev 扣留一个都不清**、报 `applied:[]`、附可区分 warning（zh/en 都有句子） |
| X-6 | 连败 | 同一分区连续 3 轮失败 | `consecutiveFailures=3`、退避生效（`lastRunNextRetryAt` 有值）、历史不膨胀（`autosync-repeat` 去重）、基线 3 轮都没动 |
| X-7 | 并发重入 | 自动同步运行中点「立即同步一次」 | `this.running` 分支返回、**不并发写**、不产生第二条历史；按钮期间 disabled |
| X-8 | 并发改配置 | 自动同步在跑时改白名单/开关 | 本轮按快照语义用旧值，下一轮生效；不得半轮切换判据 |
| X-9 | 中断恢复 | apply 中途 kill，重启 | `applyingSections` 残留被 `convergeApplyingResidue` 收敛，**不永久扣留**；未落地分区仍在 `unlandedSections` |
| X-10 | 恶意输入 | 手改 `sync-state.json` 的 `unlandedSections: ["secrets",123,null,"plugins","plugins"]` | 归一化剪成 `['plugins']`；不崩、不写回脏值 |
| X-11 | 恶意输入 | 手改 `autoApplySections: "settings"`（字符串） | fail-closed `[]`（AT-1 回归），且 `plugins`/`mcp` **不**被自动落盘 |
| X-12 | 旧宿主 | `syncSections` 不带 `riskTier`/`autoSyncEligible` | picker 全部 hidden + 说明「当前宿主不支持逐分区选择」；**不得**渲染成全可选 |
| X-13 | 超时 | `POST /sync/autosync/run` 触发长轮（可能含 `pendingTriggers` 补跑链） | **同步等待**（`await runOnce`）—— 2026-11-28 裁决 (b)：用户点「立即同步一次」必须直接看到本轮结论，不引入 202 + 轮询态。客户端上限 300 s > 单轮 120 s；超时给出可读错误不静默，且提示「宿主可能仍在写盘，再点会得到 skipped/running」 |
| X-14 | 依赖缺失 | 无 `scheduler`（纯配置态） | 503 `autosync-unavailable`，UI 显示原因而非「已触发」 |
| X-15 | 读不出 | `loadSyncState` 抛错 | `readUnlandedSections` 返 `[]` ⇒ 卡片不画（AT-2 已知取舍）；**不许**显示「0 个未落地」 |
| X-16 | 大值 | unlanded 20 个分区 + 文案超长 | 明细区限高内滚（`*Scroll` 范式），不撑破卡片、不顶出「完成」按钮 |
| X-17 | 开关回切 | partial 后把开关拨回「开」 | 下一轮恢复整体回滚语义；`unlandedSections` **不自动清**（保留到该分区干净落地），UI 摘要随之更新 |

## 12. 签收（2026-11-28）

| 项 | 结果 | 证据 |
|---|---|---|
| typecheck | **PASS** exit 0 | `npm run typecheck` |
| 全量测试 | **PASS** 6666 例 / 6662 pass / **0 fail** / 4 skipped | 主工作区一次、隔离 worktree @ `28f9446f` 复验一次，两次同结果 |
| i18n 守卫 | **PASS** 17/17（`i18n-08` 的 `syncflow.bulkHint` 已按「数字当标签」改写） | `node --test tests/i18n-hardcoded-guard.test.ts` |
| 路由守卫 | **PASS** route-fence + route-parity 12/12（77 + 7 = 84 六处一致） | 同上批 |
| build | **PASS** exit 0（隔离 worktree @ `28f9446f`） | 主工作区曾 exit 2：`src/ui/test-helpers.ts:169` TS2416 来自并发会话在途改动（`ImportPort.analyzeImport` → `Promise<ImportAnalysisWithExecutables>`），本票 48 文件不含 `src/ui/**`；worktree 复跑成功，产物 `lib/client.d.ts` 472 kB |
| 棘轮 + bundle | **PASS** 4/4（同一 worktree） | 主工作区 `F-03` 曾红（`src/core/analyzer.ts` 工作区 1403 行 = 并发会话在途，HEAD 1392 行）；worktree 里棘轮 3/3、build 之后 `bundle-selfcontained` 1/1 |
| 视觉 | **NOT VERIFIED** | 本机无浏览器实机；picker 弹窗、回滚开关行、unlanded 汇总/明细、en 文案变长后的窄卡换行均未实机看 |

### 两条对抗发现（已修）

- **X-1**（major）`autoApplySections: []` 曾报 `status='partial'` —— `degraded` 把「按策略扣下」渲染成「部分完成」。修法：`zeroAppliedPartial = degraded && appliedSections.length === 0 && !applyFailed ⇒ 'skipped'`；`skipReason` 仍为 `conflict`、`conflictedSections` 与 `pendingMerge` 写入不变、**不新增跳因码**（新增要连带 client 字典与 `skipReasonKey`）。判据刻意不收窄成「零应用一律 skipped」：`success(pull,unchanged)` 是既有对外契约（3 条既有用例）。
- **X-7**（critical）`running` 守卫在首个 `await`（`readConfig`）之后才置位 ⇒ 并发重入越过守卫、被 `runs.register` 的 `RunConflictError` 兜成 `conflict`，且结果带一个没有对应历史行的 `historyId`。修法：判据与置位放进 `runOnce` 的同一同步段 + `try/finally` 复位（覆盖 `readConfig` 抛错、`disabled` 早返回、各失败分支、`pendingTriggers` 补跑），`runOnceInternal` 内原守卫与 5 处手动复位删除（唯一调用点已 `grep` 确认），补跑循环留在 `finally` 之外。

### 残留与后继

- `src/sync/sync-engine.ts` 2237/2237、`src/client/sync/SyncPanel.tsx` 1590/1590 均**零余量**：下一处动它们必须先抽纯函数（候选：`applyMergePlan` 的 4′/4″ 段、`SyncPanel` 的重试接线）。
- `i18n-08` 对 client 侧字典的适用性建立在「宿主支持 plural」这一**不成立**前提上；client 侧既不许 plural 又不许 `(s)` ⇒ 只能「数字当标签」范式。
- `readUnlandedSections` 把「读不出」与「确知为空」都回 `[]`（AT-2 取舍，卡片不画）；`SyncSettingsView.test.ts:142` 的 `<=1600` 与棘轮 1590 是两套阈值（FC-5，已记 tech-debt）。
- 提交策略：显式 `git add` 本票 48 个文件，排除并发会话的 `src/core/analyzer.ts`、`src/ui/types.ts`、`src/ui/test-helpers.ts` 与两份他人 plan 文件。
