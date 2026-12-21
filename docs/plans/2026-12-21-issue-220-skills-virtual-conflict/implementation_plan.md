# issue #220：sync-v2 skills 分区读写口径不一致与 both-modified-same-region 误标

**Goal:** Sync v2 的 `skills` 分区只扫描/管理 `$DSH_HOME/skills/` 下的物理文件，不再把 `ctx.skills.list()` 中仅服务侧可见的虚拟技能纳入 v2 扫描；旧远端/基线里的虚拟技能条目按普通远端文件处理（本机磁盘缺失时物化为实体副本，绝不自动删远端），并修正 `both-modified-same-region` 误标与本地写前条件失败的错误归类。

**依据：** GitHub issue #220；规划队长 2026-12-21 派工与用户已确认口径（同步队长转述）；适用规则 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、`docs/plans/README.md`。导出/导入与 v1 链路口径不变（issue #71/#102）。

## 0 已核实事实

- 扫描端：`src/adapters/skills.ts:186-226` 的 `SkillsAdapter.listRelPaths()` 在磁盘 `$DSH_HOME/skills` 之外合并 `ctx.skills.list()` 中非 `bundled`/`user-agents` 的服务侧技能为虚拟路径 `<name>/SKILL.md`；`readMember()`（:239-254）用 `buildSkillFile()` 在内存重建文本并算 hash。v2 扫描 `src/sync/v2/engine/section-scan.ts` 的 `collectSectionFiles`/`makeSectionSurfaceOf` 与运行时 `executor.ts:makeAdapterSectionSource` 都直接调用 `adapter.export(host,…)`，因此 v2 扫描与读取包含虚拟技能。
- 写入端：`src/sync/v2/engine/executor.ts:1837-1843` 的 `writeObject` 只校验 `$DSH_HOME/skills` 下真实文件：虚拟技能不在磁盘 ⇒ `currentHash=null`，与扫描得到的 `expectedHash`（虚拟文本 hash）不等 ⇒ 抛 `providerConflict('local', path, 'local file … changed before write')`（kind conflict / status 412 / code provider-conflict），每轮必现。
- 误标写入路径：`executor.ts:1363-1375` 的 push 分支在 `baselineHash === undefined || remoteInfo.hash !== baselineHash` 时写冲突记录 `both-modified-same-region`，**没有先判 `localOk.hash === baselineHash`**。issue 现场 `conflicts.json` 的 `ancestor.hash === local.hash`、`remote.hash` 不同，正是该条件在 push 方向下的产物；任务日志里的 `provider local conditional write conflict … changed before write` 则来自上述本地写前条件失败路径（pull/bidirectional）。
- 本地写前条件失败目前用 `providerConflict('local', …)`（`executor.ts:1841/1859`；JSON 分区在 `src/sync/v2/engine/apply/json-apply.ts:74`），被 `coordinator/errors.ts:classifyError` 因 `status:412` / `kind:'conflict'` 归为 `conflict` 且 `retryable:false`，任务错误 `kind:'conflict'`。真正的「本机扫描后文件被外部改动/缺失」已有结构化错误 `local-changed-during-sync`（`executor.ts:467-478` 的 `readLocalChecked`：kind protocol、retryable false、无 status）。
- 旧 baseline 风险：v2 收窄后本地扫描不再含旧虚拟技能路径；而 baseline 里可能仍留旧条目。`executor.ts:1276-1305`「仅远端有」分支在 baseline 存在且远端未改（`remoteInfo.hash === baselineHash`）时按「本机删除」处理，会在 push/bidirectional 调 `removeGuarded` **自动删除远端**；远端已改时则报 `delete-vs-modify` 冲突。语义上本机并没有执行删除，需防护。
- 导出/导入/v1：#71/#102 的 `SkillsAdapter` 导出/导入行为由 `src/adapters/skills.test.ts` 钉住（导出含服务侧可迁移技能、排除 `bundled`/`user-agents`、旧宿主无 source 放行；导入 bundled 降级 Skip）。`createAdapters()` 同时喂 v1 与 v2，本计划不改 `src/index.ts`。
- 现有 `MergeConflictReason` 联合（`src/sync/v2/contracts.ts:374-385`）含 `both-modified-same-region` / `delete-vs-modify` / `both-renamed-differently` / `type-changed` / `unparseable` / `binary-conflict`，冻结不得自造新成员；`conflict-store.ts` 与 `sources.ts` 按该集合校验。UI 不需要新枚举映射。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `SkillsAdapter` 增加 `{ physicalOnly?: boolean }` 构造选项与 `forSyncV2()`：physicalOnly 只返回磁盘文件，不把 `ctx.skills` 虚拟技能加入 listing/`serviceSkills`，但仍记录被排除的服务侧可迁移技能对象路径（`ignoredVirtualPaths`，含 `skills/` 前缀，仅供旧 baseline 防护）；默认构造/`export`/`import`/`analyzeImport` 行为逐字不变 | v2 专属收窄，不影响 v1/导出/导入（#71/#102），不改 `src/index.ts` |
| 2 | v2 三条适配器入口统一经 `adaptersForSyncV2(adapters)` 归一：`makeSectionScanLocal` / `makeSectionSurfaceOf` / `makeAdapterSectionSource`（`executor.ts`）都替换 `SkillsAdapter` 为其 physical-only 派生实例（幂等 `forSyncV2`） | 扫描/差异/运行时执行器/读写哈希共用同一口径，避免任何一条路径漏过滤 |
| 3 | `LocalSectionSnapshot` 增加可选 `ignoredServicePaths`；`makeAdapterSectionSource.scan` 在 skills 导出后从 physical-only adapter 取回被排除的虚拟技能路径并随快照返回 | 仅用可选字段，测试替身/非 skills 分区零改动；执行器可精确区分「旧虚拟技能条目」与「真实物理技能被删」 |
| 4 | 执行器「仅远端有」分支：若路径不在 `ignoredServicePaths` 保持现有语义（本机删除传播/delete-vs-modify）；若在 `ignoredServicePaths`（旧 baseline 虚拟技能）：pull/bidirectional 以 `expectedHash=null` 物化远端字节到 `$DSH_HOME/skills/<name>/SKILL.md`、写 base-blob、`converge` 收敛并记 `pulled`；push 跳过（不删远端、不冲突）；绝不自动删远端/基线；收敛会顺带清掉旧的错误冲突记录 | 满足「旧远端条目按普通远端文件处理、可写成实体副本、不得自动删远端」；真实物理技能的删除传播不受影响；服务列表失败时 ignored 集合为空，退化为原语义（记为残余风险） |
| 5 | push 分支仅在**双侧都偏离基线**（或无基线）时记 `both-modified-same-region`；`baselineHash !== undefined && localOk.hash === baselineHash && remoteInfo.hash !== baselineHash`（本机未改、远端前进）显式记 `skipped` 并继续，不写冲突、不覆盖远端 | 修 issue 现场 `ancestor==local` 的误标；push-only 本地未改远端已变不再报双侧冲突 |
| 6 | 新增 `localChangedDuringSyncError(path, detail)`（`src/sync/v2/engine/local-errors.ts`）：`SyncTransportError` `kind:'protocol'`、`retryable:false`、`code:'local-changed-during-sync'`、消息 `local-changed-during-sync: local object changed during sync: <path> (<detail>)`；`writeObject`/`removeObject`（`executor.ts`）与 `applyJsonSectionPayload`（`json-apply.ts`）改用它，不再用 `providerConflict('local', …)`/status 412 | 本地扫描后文件被外部改动/缺失是结构化本地状态失败，不是远端条件写冲突，也不写冲突记录；`classifyError` 归 `permanent`/`kind:'protocol'`/`retryable:false`，与既有 `readLocalChecked` 的 `local-changed-during-sync` 同口径（下一轮重新扫描才可能收敛，不重放失效快照）；pending 冲突路径复用同一 write/remove 实现 |
| 7 | 不新增 `MergeConflictReason` 成员、不改 `contracts.ts`、不改 UI 字典；不把 `delete-vs-modify` 用于「本机未改」 | 遵守冻结契约；错误冲突记录不再产生，旧 open 记录在物化收敛时清除 |
| 8 | 更新 `docs/architecture/sync.md`（记录 v2 skills 物理收窄、旧 baseline 防护、本地前置条件错误归类）与 `CHANGELOG.md` `## [Unreleased]` › `### 🐛 修复 · Fixed` 追加本 issue 一条中英双语；不改 `docs/evidence/**` | 派工要求；证据文档已被他人改动，禁止碰 |

## 2 改动面

- `src/adapters/skills.ts`：`SkillsAdapterOptions`、`forSyncV2()`、`ignoredVirtualPaths` 收集与读取、physicalOnly 分支；默认行为不变。
- `src/sync/v2/engine/section-scan.ts`：`adaptersForSyncV2`、`ignoredServicePathsOf`；`collectSectionFiles`/`makeSectionSurfaceOf` 归一适配器；导出测试用 helper（如需）。
- `src/sync/v2/engine/executor.ts`：`LocalSectionSnapshot.ignoredServicePaths`；`makeAdapterSectionSource` 归一适配器并在 scan 后带上 ignoredServicePaths；`execute`「仅远端有」旧虚拟技能物化/跳过分支；push 分支本机未改跳过；`writeObject`/`removeObject` 改用 `localChangedDuringSyncError`。
- `src/sync/v2/engine/apply/json-apply.ts`：本地条件写失败改用 `localChangedDuringSyncError`。
- `src/sync/v2/engine/local-errors.ts`（新增）：`localChangedDuringSyncError`。
- `src/adapters/skills.test.ts`：physical-only 只导物理文件、默认/原实例导出导入不变、ignored paths 记录。
- `src/sync/v2/engine/issue-220-skills-virtual.test.ts`（新增）：issue 场景回归（扫描不含虚拟技能、旧远端/baseline 物化且不删远端、旧冲突记录收敛清除、push-only 本地未改不误报、本地前置条件失败不写冲突且错误归类、真实物理技能删除传播仍生效）。
- 文档面：`docs/architecture/sync.md`、`CHANGELOG.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | v2 扫描/执行器使用 real `SkillsAdapter` + fake host（`ctx.skills` 仅服务侧虚拟技能、磁盘无文件）时，`skills` 扫描清单不含虚拟技能；磁盘技能照常出现；默认 `SkillsAdapter`/`createAdapters` 的导出、导入与 v1 行为不变（#71/#102 测试保留通过） |
| AC2 | 旧远端技能 + 本机磁盘无 + baseline 缺失：bidirectional/pull 物化为 `$DSH_HOME/skills/...` 实体文件、远端不删、无冲突记录；baseline 含旧虚拟 hash（远端未改与远端已改两情形）同样物化/或 push 跳过，不自动删远端、不写 `both-modified-same-region`，第二轮可进入 in-sync/无失败循环 |
| AC3 | push-only：local hash == baseline 且 remote != baseline → 不写冲突记录、不覆盖远端、结果如实（skipped/PASS）；local 与 remote 都偏离基线时仍写 `both-modified-same-region` 冲突（不误放宽） |
| AC4 | 本地前置条件失败（扫描后文件缺失或被外部改动、ancestor==local）：`writeObject`/`removeObject`/JSON 分区失败抛 `code:'local-changed-during-sync'`、`kind:'protocol'`、`retryable:false`，任务错误不再为 `conflict`/不含 `provider local conditional write conflict`，`onConflict` 不被调用（不写冲突记录）；pending 路径复用同一实现 |
| AC5 | 旧错误 open 冲突记录（reason `both-modified-same-region`、ancestor==local）在旧虚拟技能物化收敛时被 `onPathConverged` 清除（真实 conflict-store 验证），工作台/摘要不再显示 |
| AC6 | 新增/既有相关测试通过（`skills.test.ts`、`issue-220-skills-virtual.test.ts`、`section-scan`/`executor`/`runtime`/conflict/merge/conformance/route sync-v2 等）；`npm run typecheck`、`npm run check:docs`（被 `agent-context-inventory` 过期阻断则如实记录且不手改）、`npm run check:all`、`node scripts/check-plans.mjs` 通过或如实记录归属 |
| AC7 | `CHANGELOG.md` 追加一条中英双语且保留 #219/统一页等既有条目；`git remote -v` 仍 GitHub；staged 空；未触碰三队/#219/其他队文件/`.archify/`；未 commit/push |

## 4 边界 / 风险

- `ctx.skills.list()` 抛错时 physical-only 扫描仍只处理磁盘文件，但 `ignoredVirtualPaths` 为空，旧 baseline 虚拟条目可能退回既有「本机删除/delete-vs-modify」语义；属于降级风险，计划/回传记录。
- `ignoredVirtualPaths` 只覆盖当前仍在技能服务里、未在磁盘的旧虚拟路径；若旧虚拟技能已从服务移除，baseline 旧条目会按普通缺失处理（可能传播删除/冲突），不额外做清理。
- 旧 `resolved-pending` 冲突记录的 intent 仍按原状态机处理；仅 open 记录在物化收敛时清除；不自动改用户已做的裁决。
- 真实物理技能（不在 `ignoredServicePaths` 中）删除仍会按既有语义传播到远端，不改变 skills 正常删除行为。
- 不把 `both-modified-same-region` 从枚举中移除（其他真实双侧冲突仍使用）；不改 UI 映射。
- 全量 `npm test` 留集成阶段；本次只跑相关测试 + typecheck/check:docs/check:all（按派工）。

## 5 非目标

- 不改 `src/client/**`、`src/ui/**`、`src/routes/**`、`src/core/**`、`src/adapters/plugins.ts`、`src/index.ts`、`src/sync/git/**`、`docs/evidence/**`。
- 不新增/修 `MergeConflictReason` 成员、不改 `contracts.ts`、不改同步 HTTP 端点/信封/数据面格式。
- 不做旧虚拟技能的专门迁移/清理脚本；不自动删除远端条目。
- 不改 `CHANGELOG.md` 既有条目与其他并行 issue 条目；不 commit/push/暂存。
