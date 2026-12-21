# Walkthrough — issue #220：sync-v2 skills 分区读写口径不一致与 both-modified-same-region 误标

> 状态：done

## 1 改动

- **根因 1（读写口径不一致）**：`SkillsAdapter.listRelPaths()` 把 `ctx.skills.list()` 中非 `bundled`/`user-agents` 的仅服务侧虚拟技能拼成 `skills/<name>/SKILL.md` 并入导出；`readMember()` 用 `buildSkillFile()` 内存重建文本并算 hash。v2 扫描/执行面共用该 `export()`，而 `executor.writeObject()` 只校验 `$DSH_HOME/skills` 下物理文件——虚拟技能不在磁盘 ⇒ `currentHash=null` ≠ 扫描 hash ⇒ 必现 `provider local conditional write conflict: … local file … changed before write`。
- **根因 2（`both-modified-same-region` 误标）**：`executor.ts` push 分支在 `baselineHash === undefined || remoteInfo.hash !== baselineHash` 时直接记 `both-modified-same-region`，未先判 `localOk.hash === baselineHash`。issue 的 `conflicts.json`（`ancestor.hash === local.hash`、remote 不同）即该路径在 push 方向产生的误标；任务日志里的 `changed before write` 则来自 pull/bidirectional 的本地写前条件失败。
- **根因 3（本地前置条件失败归类错误）**：`writeObject`/`removeObject` 与 JSON 分区写回用 `providerConflict('local', …)`（kind conflict、status 412、code provider-conflict），`classifyError` 判为 `conflict`/`retryable:false`，任务错误 `kind:'conflict'`，与远端冲突混为一谈。
- **旧 baseline 风险**：v2 收窄后旧虚拟技能路径不再出现在本机扫描；baseline 仍可能留旧条目。执行器「仅远端有」原逻辑会在远端未改时按「本机删除」自动删远端，远端已改时报 `delete-vs-modify`。
- **修复**：
  - `src/adapters/skills.ts`：新增 `SkillsAdapterOptions { physicalOnly? }`、`forSyncV2()`（幂等，返回物理收窄派生实例，不改默认实例）、`ignoredVirtualPaths()`（登记被排除的仅服务侧可迁移技能对象路径，含 `skills/` 前缀）；physicalOnly 的 `listRelPaths()` 只返回磁盘文件，不再把虚拟技能并入 listing/`serviceSkills`；默认导出/导入/v1 行为逐字不变。
  - `src/sync/v2/engine/section-scan.ts`：新增 `adaptersForSyncV2()` / `ignoredServicePathsOf()`；`collectSectionFiles` 与 `makeSectionSurfaceOf` 统一归一适配器（`makeSectionScanLocal` 经前者、执行器经 `makeSectionSurfaceOf` 同口径）。
  - `src/sync/v2/engine/executor.ts`：`makeAdapterSectionSource` 归一适配器并把 skills 的 `ignoredVirtualPaths()` 经可选 `LocalSectionSnapshot.ignoredServicePaths` 传给执行器；「仅远端有」分支对 ignored 路径：pull/bidirectional 以 `expectedHash=null` 物化远端字节为实体副本（写 base-blob、`converge` 收敛、记 `pulled`），push 跳过；绝不自动删远端/基线。真实物理技能（不在 ignored 集合）删除传播不变。push 分支增加 `baselineHash !== undefined && localOk.hash === baselineHash` ⇒ 显式 `skipped`（不写冲突、不覆盖远端）；只有无基线或双侧都偏离基线才记 `both-modified-same-region`。`writeObject`/`removeObject` 改用 `localChangedDuringSyncError`。
  - `src/sync/v2/engine/apply/json-apply.ts`：本地 JSON 分区写前条件失败改用 `localChangedDuringSyncError`。
  - `src/sync/v2/engine/local-errors.ts`（新增）：`localChangedDuringSyncError()`，`SyncTransportError` `kind:'protocol'`、`retryable:false`、`code:'local-changed-during-sync'`、消息前缀 `local-changed-during-sync:`；不写冲突记录；`classifyError` 归 `permanent`/`protocol`/`retryable:false`（与既有 `readLocalChecked` 的 `local-changed-during-sync` 同口径）；pending 冲突路径复用同一写/删实现。
  - 测试：`src/adapters/skills.test.ts` 新增 1 条（physical-only / ignored paths / 默认导出不变）；新增 `src/sync/v2/engine/issue-220-skills-virtual.test.ts` 8 条（扫描不含虚拟技能、旧远端 baseline 缺失/旧 hash/远端已改未改物化且不删远端、物化后第二轮 in-sync、push 遇旧虚拟跳过、push-only 本地未改不误报 + 双侧改仍冲突、本地缺失/外部改动任务错误归类、write/remove 直接错误码、旧错误冲突记录经真实 conflict-store 收敛清除）。
  - 文档：`docs/architecture/sync.md` 追加 §15（口径/旧 baseline 防护/本地失败归类）；`CHANGELOG.md` `## [Unreleased]` › `### 🐛 修复 · Fixed` 在 #219 条目后追加本 issue 一条中英双语（保留统一页与 #219 既有条目）。
  - 收尾：`scripts/check-layout.mjs` 的 `['sync/v2/engine', 79]` 登记改为 `81` 并加一行注释（#220 新增 `local-errors.ts` 与 `issue-220-skills-virtual.test.ts`；不改该文件其他行）；去掉 `src/adapters/skills.ts` 文件头误引入的 UTF-8 BOM，首字节恢复为普通 `/**`，与 HEAD 相比 diff 不再含首行 BOM 差异。
- 未改：`src/index.ts`、`src/adapters/index.ts`、`src/client/**`、`src/ui/**`、`src/routes/**`、`src/core/**`、`src/sync/v2/contracts.ts`、`docs/contracts/**`、`docs/evidence/**`、`src/sync/git/**`、其他队计划、`.archify/`；未手动编辑 `docs/audits/agent-context-inventory.generated.md`；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 先红（issue 回归） | `node --test src/sync/v2/engine/issue-220-skills-virtual.test.ts`（未修代码） | FAIL：tests 8 / pass 0 / fail 8（扫描含虚拟技能、旧远端冲突/失败、push 误报、本地失败 kind=conflict、writeObject 仍 provider-conflict 等） |
| 先红（skills 适配器） | `node --test --test-name-pattern "issue #220" src/adapters/skills.test.ts`（未修代码） | FAIL：`TypeError: ...forSyncV2 is not a function`，tests 1 / fail 1 |
| 先绿（issue 回归） | `node --test src/sync/v2/engine/issue-220-skills-virtual.test.ts` | PASS：tests 8 / pass 8 / fail 0，duration_ms 1556.55 |
| 先绿（skills 适配器） | `node --test --test-name-pattern "issue #220" src/adapters/skills.test.ts` | PASS：tests 1 / pass 1 / fail 0，duration_ms 6.98 |
| 相关回归合集 | `node --test src/adapters/skills.test.ts src/adapters/file-collection.test.ts src/sync/v2/engine/issue-220-skills-virtual.test.ts src/sync/v2/engine/section-scan.test.ts src/sync/v2/engine/executor.test.ts src/sync/v2/engine/runtime.test.ts src/sync/v2/engine/conflict-state-machine.test.ts src/sync/v2/engine/conflict-partial-crash.test.ts src/sync/v2/engine/conflict-convergence.test.ts src/sync/v2/engine/diff-source.test.ts tests/conformance/sync-v2-api.test.ts src/routes/sync-v2.test.ts` | PASS：tests 222 / pass 222 / fail 0 / skipped 0，duration_ms 21695.53 |
| 追加引擎回归 | `node --test src/sync/v2/engine/e2e-diff.test.ts src/sync/v2/engine/scan-scope.test.ts src/sync/v2/engine/run-trigger.test.ts src/sync/v2/engine/read-only-no-seed.test.ts src/sync/v2/engine/sources.test.ts src/sync/v2/engine/version-catalog.test.ts` | PASS：tests 52 / pass 52 / fail 0，duration_ms 892.68 |
| typecheck | `npm run typecheck` | PASS（exit 0） |
| 计划/文档局部守卫 | `node scripts/check-plans.mjs`；`npm run docs:lint`；`node scripts/check-doc-paths.mjs` | PASS：plans 49 个 OK；markdownlint 0 issues（256 文件）；doc-paths missing=0 |
| build | `TEMP=TMP=.tmp/buildtmp npm run build`（仅 build 覆盖 TEMP/TMP） | PASS（exit 0，1928ms） |
| check:layout | `npm run check:layout`（登记 79→81 后） | PASS（exit 0，`[layout] 无问题`；`src/sync/v2/engine` 登记 81 与实际一致） |
| 收尾后复测 | `node --test src/adapters/skills.test.ts src/sync/v2/engine/issue-220-skills-virtual.test.ts`；`npm run typecheck` | PASS：tests 15 / pass 15 / fail 0 / skipped 0（duration_ms 445.83）；typecheck exit 0 |
| check:docs | `npm run check:docs` | FAIL（exit 1）：唯一阻断为 `docs/audits/agent-context-inventory.generated.md 与磁盘不一致：重新跑 node scripts/audit-agent-context.mjs`；按派工未手改该生成文件（集成阶段统一重生成） |
| check:all | `npm run check:all` | FAIL（exit 1）于同一 `check:docs` 盘点阻断；此前 shape/architecture/docs 到 `audit-agent-context --check` 均通过；typecheck 已单独 exit 0 |
| 收尾 remote/status | `git remote -v`；`git status --short`；`git diff --cached --name-only` | remote 仍为 `https://github.com/xiajiajun516/dsh-config-manager.git`；staged 空；本任务改动仅 `src/adapters/skills.ts`、`src/adapters/skills.test.ts`、`src/sync/v2/engine/section-scan.ts`、`src/sync/v2/engine/executor.ts`、`src/sync/v2/engine/apply/json-apply.ts`、`src/sync/v2/engine/local-errors.ts`、`src/sync/v2/engine/issue-220-skills-virtual.test.ts`、`docs/architecture/sync.md`、`CHANGELOG.md`、计划目录；三队与 #219 既有未提交改动未触碰 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `issue-220` 扫描用例：v2 `makeSectionScanLocal` 物理文件为 `skills/physical/SKILL.md`、虚拟路径不在清单；`skills.test.ts` physical-only 只导物理文件且默认实例仍导出 `virtual-custom/SKILL.md`，既有 #71/#102 导出/导入用例在 222 项合集中全过 |
| AC2 | PASS | 旧远端用例覆盖 baseline 缺失/旧 hash + 远端已改/未改三情形：结果 PASS、物化实体字节等于远端、远端仍保留、无冲突记录；push 方向旧虚拟条目跳过且不删远端；第二轮扫描到物理文件并 in-sync PASS |
| AC3 | PASS | push-only 本地未改 + 远端已变：PASS、无冲突记录、远端未被覆盖；对照双侧均改：CONFLICT 且 reason `both-modified-same-region`、ancestor 为 baseline hash、远端未被覆盖 |
| AC4 | PASS | 扫描后缺失/外部改动两变体：结果非 PASS、failure.class `permanent`、kind `protocol`、retryable false、message 含 `local-changed-during-sync` 且不含 `conditional write conflict`、冲突记录 0；直接 `writeObject`/`removeObject` 错误断言 code/kind/retryable/status 与文件未被改写；pending 路径复用同一 writer（既有 pending/冲突测试在 222 中通过） |
| AC5 | PASS | 真实 `createSyncV2ConflictStore` 写入旧 `both-modified-same-region`（ancestor==local）记录 → 物化收敛后 `store.get(path) === null`、无新冲突记录 |
| AC6 | PASS（check:docs/check:all 仅被生成盘点阻断） | 相关 222 + 52 测试全绿（含 conformance `sync-v2-api.test.ts`、`src/routes/sync-v2.test.ts`）；typecheck exit 0；check-layout exit 0（引擎目录登记已更新为 81）；check-plans/docs:lint/doc-paths 通过；build exit 0；check:docs/check:all 唯一失败为 `docs/audits/agent-context-inventory.generated.md` 过期（按派工不手改，归属集成阶段） |
| AC7 | PASS | `CHANGELOG.md` 已追加 #220 中英双语条目并保留统一页/#219 条目；`git remote -v` 正确；staged 空；未触碰三队/#219/其他队文件/`.archify/`；未 commit/push；`git diff --check` 无本任务空白错误 |

## 4 决策 / 偏差（Ruling）

- Ruling: 旧 baseline 虚拟条目用 physical-only adapter 记录的 `ignoredVirtualPaths` 识别（仅当前仍在 `ctx.skills.list()` 且不在磁盘的可迁移技能路径）；对其 pull/bidirectional 物化远端实体副本、push 跳过，而不是靠「全 skills 不删远端」 — 这样真实物理技能的删除传播保持原语义，同时旧虚拟条目不会被自动删除/卡死 — 若技能服务列举失败或旧虚拟技能已从服务移除，ignored 集合为空，会退化回既有 delete/delete-vs-modify 语义（残余风险）。
- Ruling: 本地前置条件失败统一 `local-changed-during-sync`（kind protocol / retryable false / 无 status）并移出 `providerConflict` — 与既有 `readLocalChecked` 的同一错误码同口径，不写冲突记录、任务错误不再是 `conflict`；同一轮旧快照期望不自动重试，下一轮重新扫描收敛 — 若未来要求此类竞态自动重试，需要另行调整 `classifyError` 的瞬时分类。
- Ruling: push-only 下 `local==baseline && remote!=baseline` 记为 `skipped`/PASS 而非冲突 — 本机没有修改、push 无可推内容，不应报双侧冲突或覆盖远端；`both-modified-same-region` 仅留给双侧都偏离基线或缺基线 — 既有双侧冲突行为保持不变（对照测试钉住）。
- Ruling: 不新增/修改 `MergeConflictReason` 与 UI 映射 — 错误记录不再产生，旧 open 记录在物化收敛时经 `onPathConverged` 清除；UI 无需新枚举映射。
- Ruling: 未重生成 `docs/audits/agent-context-inventory.generated.md` — 派工明确禁止手改且要求如实记录；`check:docs`/`check:all` 因此 exit 1，其他文档守卫均通过 — 集成阶段统一重生成后应恢复绿。

## 5 未验证 / 遗留

- `ctx.skills.list()` 抛错（物理收窄时 ignored 集合为空）或旧虚拟技能已从技能服务移除的场景，旧 baseline 条目仍走普通「本机缺失」语义（远端未改时可能传播删除、远端已改时报 `delete-vs-modify`）；按用户口径不做专门迁移/清理，未额外防护，属已知残余风险。
- 已 `resolved-pending` 的旧错误冲突记录：intent 仍按原状态机消费/重开（`reopen` 沿用既有 `record.reason`），未做一次性重置；只有 open 记录在旧虚拟条目物化收敛时被清除。
- 全量 `npm test` 未跑（按派工留集成阶段）；`check:docs`/`check:all` 仅被并行工作区文档导致的 `agent-context-inventory.generated.md` 过期阻断，需集成阶段重新生成后复验；`check:layout` 已于收尾登记修复后 exit 0。
- `scripts/check-layout.mjs` 的 `core` 登记行改动属统一「占用与删除」页并行队，本任务仅改 `sync/v2/engine` 一行（+注释），保留他队改动未触碰。
- 未在真实 DSH 宿主/真机复现原 issue 场景（用 fake host `ctx.skills` + 真实 `SkillsAdapter` + 内存 provider + 真实 conflict-store 覆盖）；真机验证留集成/用户复验。
