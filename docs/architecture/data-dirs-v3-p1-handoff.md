# dataDirs v3 · P1 交接单（停工点）

> 交接时间：2026-12-05 18:14（Europe/Berlin）。上一任队长因 token 耗尽停工，三名员工已静默取消（未回执）。
> 本文件是**唯一的接手入口**：先读它，再读 `data-dirs-v3-migration-plan.md` §7.2（:1138 起，P1 表）。
> 判定口径：以**代码与测试的当前状态**为准；本文件与代码冲突时，代码赢，并当轮改本文件。

---

## 0. 一句话现状

P0 五项全部完成（`npm test` 全绿 7766 例）；P1 十二项**完成 7、部分完成 3、未开工 2**；工作区有**三份未提交的半成品**（P1-9 / P1-5 / P1-12b），都已进快照，**不要直接丢弃**。

| 项 | 值 |
|---|---|
| 分支 | `main`（本地，**从未 push**） |
| HEAD | `834d1b07`（P1-3b 包内 areas 端到端证明） |
| 未提交工作的快照 | `refs/agent-checkpoints/20261205-181452-P1-P1-9-drift-P1-5-revert-P1-12b` |
| 该快照回滚命令 | `node "$env:USERPROFILE\.dsh\scripts\git-checkpoint.mjs" restore refs/agent-checkpoints/20261205-181452-P1-P1-9-drift-P1-5-revert-P1-12b --apply` |

---

## 1. 已完成（可交付，逐个可 revert）

### P0（§7.1，5 项全完成）

| 项 | commit | 一句话 |
|---|---|---|
| P0-1 | `f3c507e8` | 备份自检按 `BUNDLE_ZIP_LIMITS` 校验，>500 MiB 合法包不再判 CORRUPT；同 commit 翻转了 `tests/bundle-limits-wiring.test.ts` 的反证断言 |
| P0-2 | `766c3e63` | `ownerOfRef` + 父子扣除（`ownerDeduction` **默认关**） |
| P0-2b | `437af5e5` | 报告按开关真值分流文案（关＝「可去重、本版默认关」，开＝「不再重复」） |
| P0-4 | `06cd5712` | `isSensitiveFileName` 上统一出口 + `id_rsa` 族扩表 |
| P0-4b | `0fb35762` | 链接目标按 realpath 判敏感 + `includeSecrets` 时 `containsSecrets` 如实置位 |
| P0-4c | `857391c2` | CLI 离线收集消费 `followedFileLinks` |
| P0-5 | `c633cde1`+`e7ab0188` | `not-allowed`/`forbidden` ⇒ 本轮零 ref；文案「未授权，已跳过」 |
| P0-3 | `91b273e6` | `planRestore` 缺省从 `dirname(resolve(snapshotDir))` 推导根并**无条件**校验 |

### P1（§7.2，7 项完成）

| 项 | commit | 状态要点 |
|---|---|---|
| P1-1 身份稳定 | `f4266517` | `DataIdentity`/`identityOf`/`buildIdentityTable`；`stableIdentity` **默认关** |
| P1-1b 勾选迁移预览 | `97b9e23f` | `ui/identity-migration.ts` + `client/export/IdentityMigrationHint.tsx`；**宿主侧接线未做**（见 §3） |
| P1-2 全来源收敛 | `c424dc11` | 三分组 + `convergeOwners`（当时**未接线**） |
| P1-2 接线 | `4b6bd266` | `ownerConvergence` 选项，**默认关** |
| P1-3 包内 areas | `045be30f` | `ManifestArea`/`manifest.areas` + 导入三条校验（legacy / unknown-package / declaration-changed） |
| P1-3b 端到端证明 | `834d1b07` | 真导出读回 `manifest.json` 断言 `areas[]`；旧包字节不变 |
| P1-4 区域级 staging | `4bf412e5` | `stagedWrite` **默认关**；区域内中途失败整体回退 |
| P1-6 执行期复查 | `990f6205` | 循环内复用 `createTargetSafetyChecker`，命中 ⇒ `failed` + WAL attention |
| P1-7 导出/恢复互斥 | `ca996d7a` | `ExportImportKind` 加 `'restore'`；busy 判据改成「有没有人持锁」 |
| P1-7b 文案 | `322e3c7b` | `core.lock.busyRestore` |
| P1-12 三条提示（渲染层） | `322c9e26` | `DataDirHint` 类型 + `ui/data-dir-hints.ts` + `DataDirHints.tsx`，**空则零输出** |

CHANGELOG 已在 `## [Unreleased]` 落了 P0 的四条（`c7d06b86` / `634d5cab` / `510327ca`）。**P1 的任何条目都还没写**。

---

## 2. 未提交的三份半成品（接手第一件事）

三份都被静默取消打断。**先 `git status --porcelain` 看清，再决定「接着做」还是「按快照丢弃」**。它们在同一个工作区里，彼此不共享文件，可以分别处理。

> ⚠️ **停工瞬间的状态更正（必须读）**：本文件落盘提交（`b52ec821`）时实测，工作区**只剩两个文件有改动**：
> `src/adapters/plugin-data.ts`（+2）、`src/adapters/plugin-data.test.ts`（+62）——即 §2-C 的 P1-12b 起步。
> 而 §2-A（`plugin-data-drift.ts` +155 / `plugin-data-drift.test.ts` +95）与 §2-B（`restore.ts` +122 / `restore-revert.test.ts` 未跟踪）
> **在当前工作区已不存在**（取消后各自回退或清理）。这两份的内容只保留在前述快照
> `refs/agent-checkpoints/20261205-181452-…` 里。
> **接手动作**：先 `git diff <快照对象> -- src/core/plugin-data-drift.ts src/core/restore.ts` 之类比对，确认哪些工作值得捞回；
> 不比对就重写＝重复劳动，也容易丢掉它们已经拿到的红证。

### A. P1-9 漂移四分类（限额工，做到一半）

- 改动：`src/core/plugin-data-drift.ts`（+155）、`src/core/plugin-data-drift.test.ts`（+95）
- 已拿到两条红证（它自报）：模块级 `classifyDrift` 未导出；**行为级**「改前对卸载只能报 `removed`，无法表达数据还在」
- 它的设计意图（群内原话）：**旧三分类委托同一套配对**，保证单一事实源与逐字兼容
- 接手要点：`reidentified` / `rekeyed` / `reclassified` / `unclaimed` 四类；身份来源必须用 P1-1 的 `buildIdentityTable`，**不许自造第二套判据**；回滚方案＝新分类降级回三分类且旧状态文件可读

### B. P1-5 revert plan（恢复闸工，重做中）

- 改动：`src/core/restore.ts`（+122）、未跟踪 `src/core/restore-revert.test.ts`
- ⚠️ **事故记录**：该员工用 PowerShell 重写文件时把整份 UTF-8 中文注释转码搞坏，已按纪律从 HEAD 取回原文件重做。**接手时先确认 `restore.ts` 无乱码**（搜 `锟斤拷` / 连续 `?` / U+FFFD），再跑 `npm run typecheck`。
- 它确认的一条约束：`pre-restore/` 里只能放 attempt 目录，**计划文件（`plan.json`）挪到快照根**，别破坏该不变量
- 验收硬线：误恢复可一键回退；**敏感目标不落明文**要有专门断言

### C. P1-12b 生产端（归属工，刚起步）

- 改动：`src/adapters/plugin-data.ts`（+2）、`plugin-data.test.ts`（+62）——刚写完断言，生产端未接
- 要做的两件事：
  1. `plugin-data.ts` 三处各 push 一条 `DataDirHint`：`notAllowed`（`field:'allowOutsideHome: true'`）/ `envOverride`（带 `envVar`+`target`）/ `droppedRule`（带 `field`+`value`）。**保留**既有 `patternWarnings` 中文串，只多一个结构化出口
  2. `src/index.ts` 预览响应体（约 `:2987` / `:3033` 的 `preview.push`）加 `hints: section.hints`，否则客户端拿不到
- 类型终稿在 `src/core/types.ts`（`DataDirHint` / `DataDirHintKind`）；约定：`field` 写用户能照抄进 `package.json` 的名字；`target` 走 `clipReportValue`；`kind` 只用于选文案，**不许往 `warnings` 里拼机器码**

---

## 3. 未开工 / 未收口（P1 剩余）

| 项 | 状态 | 关键约束 |
|---|---|---|
| **P1-10** 声明读法统一 | 未开工 | 文件 `registry.ts` + `plugin-data.ts`；依赖无 |
| **P1-11** `resolve` 七因告警 | 未开工 | 文件 `plugin-data.ts`；返回原因联合 + 7 键文案 |
| **P1-5** revert plan | 半成品（§2B） | 见上 |
| **P1-8** 恢复元数据 | 未开工 | `backup.ts` + `restore.ts`；`mode`/`mtimeMs` **不进 hash**；最大风险＝hash 口径错会让**旧快照全坏**，必须先有「旧快照仍通过校验」的用例 |
| **P1-1b 宿主接线** | 缺一步 | `previewIdentityMigration` 的第一个参数是 `IdentityTable`，**只有宿主能 `buildIdentityTable`**；客户端拿不到。要在 `src/index.ts` 预览循环里接（一行），接完之前 `stableIdentity` **不许开**，否则旧勾选静默失效 |

---

## 4. 已定裁定（不要重新讨论，直接执行）

1. **四个开关全部默认关**：`ownerDeduction`（P0-2）、`stableIdentity`（P1-1）、`stagedWrite`（P1-4）、`ownerConvergence`（P1-2）。本版行为与发布前一致，CHANGELOG 必须写清「默认关、开之前会发生什么」。
2. **`isSensitiveHomeRel` 保持分区作用域**（只守 pluginData/pluginAssets）；`isSensitiveFileName` 那一半才 section-agnostic。`tokens.json`/`auth.json` 仍只从 pluginData/pluginAssets 剔除。
3. **敏感判据单一来源在 `src/core/backup-plan.ts:127`**，`src/utils/paths.ts` 只读。
4. **`CHANGELOG.md` 单写者**：上一任队长独占。员工只把建议文案放回执。接手后**继续单写者**，别多人写。
5. **文案口径**：`engine-locale.test.ts` 的指纹基线**只许追加**；要改既有取值先报队长（P0-5 那两条键恰好不在基线里，所以改值时指纹没动）。
6. **`failed` 不改成 `attention`**：写入期拒绝（P1-6 + `symlink:'reject'`）比事后标注强。
7. **UI 空则不渲染**：`hints` / 迁移预览为空一律 `return null`，不做「泛泛说明卡」，不匹配引擎中文串反推原因。

---

## 5. 未验项（NOT VERIFIED，别写成通过）

- **POSIX 上的 symlink/junction 用例**：多轮只在 win32 实跑通；无建链接权限的环境走 `t.skip`。POSIX 跑法：`node --test src/adapters/file-collection.test.ts tests/cli/backup-verify.test.ts src/core/restore-exec-recheck.test.ts`
- **P1-4 磁盘峰值**：只有公式（最坏「恢复量 × 2」），无实测
- **P1-4 并发两次 restore 共用 staging 父目录**：无并发用例（已用「只删空目录」规避）
- **P1-4 改前红证**：员工自报「先写实现后写断言」，提出用 worktree 在 `ca996d7a` 上补跑，**尚未补**（指令已下，被停工打断）。补法：`git worktree add ../dcm-p1-4-base ca996d7a && cd ../dcm-p1-4-base && node --test src/core/restore-staging.test.ts`
- **8.3 短名 / 大小写与 `snapshot.json` 的 `id` 不符**：P0-3 新增的拒绝路径（判 CORRUPT），风险低但未落 `known-limits`
- **`check-doc-paths` 基线红**：计划文档 `:1270` 引用 `tests/conformance/plugin-data-vectors.test.ts`（标 PROPOSED 的待建文件）。**不是本线引入**，修它要动计划文档，而那份文档不属本线（见 §6）

---

## 6. 协作边界（踩过就会出事）

- **`P0 整改` 团队在同一棵树上并行**，曾有未提交：`docs/architecture/data-dirs-v3-migration-plan.md`（长期 ` M`，**不属本线**）、`src/index.ts`、`workspaces.ts`、`backup-plan.ts`、`tests/core/collection-drift-guard.test.ts` 等。**开工前必跑 `git status --porcelain`**，目标文件在飞就停。
- 他们的提交名是 `P0 P2-A` / `P0-A` / `P0 洞一` 这类，**与 §7 的 P0/P1/P2 不是同一套编号**，别混。
- **同一文件同一时刻只许一个写者**；三个写域划分：A 族（`plugin-data.ts` / `plugin-data-registry.ts` / `selection-model.ts` / `schema/types.ts` / `exporter.ts`）、B 族（`restore.ts` / `transaction-coordinator.ts` / `export-import-lock.ts` / `backup.ts`）、C 族（`src/ui/**` + `src/client/**`）。
- **禁区**：`git add -A`、`git push`、`git reset --hard`、`git checkout --`、`git clean`、批量格式化。

---

## 7. 接手后的建议顺序

1. `git status --porcelain` + `npm run typecheck` —— 确认三份半成品的真实状态（B 组还要查乱码）
2. 先把 **C 组（P1-12b）收尾**（最小、且解锁 P1-12 的用户可见面）
3. 再收 **A 组（P1-9）**，然后 **B 组（P1-5）**
4. 派 **P1-8**（风险最高，独立给一个人）、**P1-10 + P1-11**（同族串行）
5. 收尾：**P1-1b 宿主接线**（不接不许开 `stableIdentity`）
6. 全部绿后跑一次全量 `npm test`（上次数值：7766 例 / 7762 pass / 4 skip / exit 0），再统一写 CHANGELOG 的 P1 段落

---

## 8. 员工班底（上一任的可用信息）

| 员工 | 强项 | 适合 |
|---|---|---|
| 归属工 | 插件数据族，能自查工序违规并如实上报 | A 族（P1-10/11/12b） |
| 恢复闸工 | 恢复链路，会自己发现「我说的结论错了」并撤回 | B 族（P1-5/8） |
| 敏感出口工 | i18n / UI / 敏感判据，写域严守 | C 族 + P1-1b 接线 |
| 限额工 | 会纠正队长给错的夹具方案 | P1-9（drift） |
