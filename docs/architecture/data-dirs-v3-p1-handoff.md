# dataDirs v3 · P1 交接单（已收口）

> 收口时间：2026-12-05 18:56（Europe/Berlin）。P1 全部 12 项已完成并合入本地 `main`，并已补齐 §5 中遗留的 P1-4 改前红证。
> 判定口径：以**代码与测试的当前状态**为准；本文件已按当前代码与验证结果同步更新。

---

## 0. 一句话现状

P0 五项全部完成；P1 **十二项全部完成（12/12）**；全量 `npm test` 通过（7848 例 / 7844 pass / 0 fail / 4 skip），`npm run typecheck`、`npm run arch:check` 与 `npm run build` + `src/client/bundle-selfcontained.test.ts` 均通过，`CHANGELOG.md` 已在 `## [Unreleased]` 落库 P1 段落。

| 项 | 值 |
|---|---|
| 分支 | `main`（本地，**从未 push**） |
| 代码收口 HEAD | `e3a14762`（guardrail 收口：i18n plural / `index.ts` 体量棘轮下沉 / `exportPreview` 路由窗） |
| 参考历史停工快照 | `refs/agent-checkpoints/20261205-181452-P1-P1-9-drift-P1-5-revert-P1-12b` |

---

## 1. 已完成（可交付，逐个可 revert）

### P0（§7.1，5 项全完成）

| 项 | commit | 一句话 |
|---|---|---|
| P0-1 | `f3c507e8` | 备份自检按 `BUNDLE_ZIP_LIMITS` 校验，>500 MiB 合法包不再判 CORRUPT；同 commit 翻转了 `tests/bundle-limits-wiring.test.ts` 的反证断言 |
| P0-2 | `766c3e63` | `ownerOfRef` + 父子扣除（`ownerDeduction` **默认关**） |
| P0-2b | `437af5e5` | 报告按开关真值分流文案（关＝「可去重、本版默认关」，开＝「不再重复」） —— **已失效（2026-12-08 复验）**：该开关被 `7b1fcb2e` 整条删除，`src/` 现 0 命中；修正项 #7 判 **已被 `7b1fcb2e` 移除**，不是 UNVERIFIED。连带 `adapter.pluginDataOwnerConvergeable` 成死键（`src/adapters/messages.ts:60` zh / `:167` en，全仓零引用），en 版仍写着「off by default in this release」也已不成立 —— **该两行已于 2026-12-08 删除（`c28c8802`）**，现在 `src/` 内 0 命中 |
| P0-4 | `06cd5712` | `isSensitiveFileName` 上统一出口 + `id_rsa` 族扩表 |
| P0-4b | `0fb35762` | 链接目标按 realpath 判敏感 + `includeSecrets` 时 `containsSecrets` 如实置位 |
| P0-4c | `857391c2` | CLI 离线收集消费 `followedFileLinks` |
| P0-5 | `c633cde1`+`e7ab0188` | `not-allowed`/`forbidden` ⇒ 本轮零 ref；文案「未授权，已跳过」 |
| P0-3 | `91b273e6` | `planRestore` 缺省从 `dirname(resolve(snapshotDir))` 推导根并**无条件**校验 |

### P1（§7.2，12 项全部完成）

| 项 | commit | 状态要点 |
|---|---|---|
| P1-1 身份稳定 | `f4266517` | `DataIdentity`/`identityOf`/`buildIdentityTable`；`stableIdentity` **默认关** |
| P1-1b 勾选迁移预览（UI） | `97b9e23f` | `ui/identity-migration.ts` + `client/export/IdentityMigrationHint.tsx` |
| P1-1b 宿主接线 | `f9ed89a6` + `e3a14762` | `previewSectionIdentityMigration` / `mergeIdentityMigrationPreviews` + `PluginDataAdapter.identityTableOf` + `/export-preview` 与 `ExportView` 接线；`stableIdentity` 仍**默认关** |
| P1-2 全来源收敛 | `c424dc11` | 三分组 + `convergeOwners` |
| P1-2 接线 | `4b6bd266` | `ownerConvergence` 选项，**默认关** |
| P1-3 包内 areas | `045be30f` | `ManifestArea`/`manifest.areas` + 导入三条校验（legacy / unknown-package / declaration-changed） |
| P1-3b 端到端证明 | `834d1b07` | 真导出读回 `manifest.json` 断言 `areas[]`；旧包字节不变 |
| P1-4 区域级 staging | `4bf412e5` | `stagedWrite` **默认关**；区域内中途失败整体回退（已在 `ca996d7a` worktree 补跑改前红证） |
| P1-5 revert plan | `6bbec764` | `restore-plan.json` 落快照根 + `revertRestore` 反向执行；敏感目标不落明文 |
| P1-6 执行期复查 | `990f6205` | 循环内复用 `createTargetSafetyChecker`，命中 ⇒ `failed` + WAL attention |
| P1-7 导出/恢复互斥 | `ca996d7a` | `ExportImportKind` 加 `'restore'`；busy 判据改成「有没有人持锁」 |
| P1-7b 文案 | `322e3c7b` | `core.lock.busyRestore` |
| P1-8 恢复元数据 | `26c3e417` | `mode`/`mtimeMs` 采集与写回，**剥离于 `computeMetadataHash` 之外**；0.13 老快照通过 `verifySnapshot` |
| P1-9 漂移四分类（核心） | `be4dd6f6` | `classifyDrift`（`reidentified` / `rekeyed` / `reclassified` / `unclaimed`），旧三分类委托同源配对 |
| P1-9 卸载可见（adapter） | `014256d4` | `PluginDataAdapter.refreshDrift` 消费 `classifyDrift` 检测台账已消失包，产出 `adapter.pluginDataDriftUnclaimed` |
| P1-10 声明读法统一 | `d3902eb2` | `KNOWN_DECLARED_AREA_KEYS` 未知键差集 + 枚举/类型错字段级告警并回落缺省 |
| P1-11 `resolve` 七因告警 | `048b9a3a` | `ResolveReadFailureReason` 七因联合 + 7 键文案 + 回退默认声明路径 |
| P1-12 三条提示（渲染层） | `322c9e26` + `e3a14762` | `DataDirHint` 类型 + `ui/data-dir-hints.ts` + `DataDirHints.tsx`，**空则零输出**；补齐英文 `{count, plural, ...}` |
| P1-12b 生产端 | `fcfed9ab` | `plugin-data.ts` 产出三类 `DataDirHint` + `src/index.ts` `/export-preview` 回传 `hints` |

`CHANGELOG.md` 已在 `## [Unreleased]` 补齐 P0 与 P1 全部用户可见条目（含四个默认关开关与开启效果说明）。

---

## 2. 原停工半成品处置结果（已全部收口）

原停工点记录的三份工作均已正式提交并验证通过：`P1-9` 核心（`be4dd6f6`）与 adapter 卸载可见（`014256d4`）、`P1-5`（`6bbec764`，`restore.ts` 已核对无 UTF-8 乱码）、`P1-12b`（`fcfed9ab`）。工作区不再留有 P1 未提交半成品。

---

## 3. 原剩余 P1 项收口状态

| 项 | 状态 | 提交 |
|---|---|---|
| **P1-10** 声明读法统一 | 已完成 | `d3902eb2` |
| **P1-11** `resolve` 七因告警 | 已完成 | `048b9a3a` |
| **P1-5** revert plan | 已完成 | `6bbec764` |
| **P1-8** 恢复元数据 | 已完成 | `26c3e417` |
| **P1-1b** 宿主接线 | 已完成（`stableIdentity` 仍默认关） | `f9ed89a6` + `e3a14762` |

---

## 4. 已定裁定（不要重新讨论，直接执行）

1. **四个开关全部默认关**：`ownerDeduction`（P0-2）、`stableIdentity`（P1-1）、`stagedWrite`（P1-4）、`ownerConvergence`（P1-2）。本版行为与发布前一致，CHANGELOG 必须写清「默认关、开之前会发生什么」。
   - **2026-12-08 订正**：`ownerDeduction`（P0-2）已随 `7b1fcb2e` 删除，`src/` 现 0 命中 ⇒ 「四个开关」现只剩三个（`stableIdentity` 23 处 / `stagedWrite` 6 处 / `ownerConvergence` 6 处，均 `src/` 内实测）。P0-2b 那条分流文案与 `pluginDataOwnerConvergeable` 键同批失效。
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
- **P1-4 改前红证（已补齐）**：已在 `ca996d7a` 临时 worktree 拷贝当前 `src/core/restore-staging.test.ts` 实跑，`P1-4b mid-area failure rolls the whole area back (no mixed state)` 按预期红灯失败（`'SNAP-a' !== 'OLD-a'`，退出码 1，`P1-4a` 与 `P1-4c` 通过）；临时 worktree 已清理。
- **8.3 短名 / 大小写与 `snapshot.json` 的 `id` 不符**：P0-3 新增的拒绝路径（判 CORRUPT），风险低但未落 `known-limits`
- **`check-doc-paths` 基线红**：`docs/architecture/data-dirs-v3-migration-plan.md` `:1270` 引用标 PROPOSED 的待建文件（plugin-data-vectors conformance 测试），以及计划文档中若干未建/拟定路径。**不是本线引入**，该文档属并行线，未改动（见 §6）

---

## 6. 协作边界（踩过就会出事）

- **`P0 整改` 团队在同一棵树上并行**，存在长期未提交的 `docs/architecture/data-dirs-v3-migration-plan.md`（状态 `M`，**不属本线**），并在并行提交 P0-C/SAFE MODE 等改动。**开工与提交前必跑 `git status --porcelain`**，绝不误暂存其它线文件。
- 他们的提交名是 `P0 P2-A` / `P0-A` / `P0 洞一` 这类，**与 §7 的 P0/P1/P2 不是同一套编号**，别混。
- **同一文件同一时刻只许一个写者**；三个写域划分：A 族（`plugin-data.ts` / `plugin-data-registry.ts` / `selection-model.ts` / `schema/types.ts` / `exporter.ts`）、B 族（`restore.ts` / `transaction-coordinator.ts` / `export-import-lock.ts` / `backup.ts`）、C 族（`src/ui/**` + `src/client/**`）。
- **禁区**：`git add -A`、`git push`、`git reset --hard`、`git checkout --`、`git clean`、批量格式化。

---

## 7. 收口验证记录（2026-12-05）

1. `npm run typecheck` → 通过（0 报错）
2. `npm test` → 7848 例 / 7844 pass / 0 fail / 4 skip（win32 下 POSIX symlink 用例按既有口径跳过）
3. `npm run build` + `node --test src/client/bundle-selfcontained.test.ts` → 通过
4. `npm run arch:check`（depcruise）→ 756 模块 0 违规
5. `node --test tests/i18n-hardcoded-guard.test.ts` → 零硬编码命中；`src/core/engine-locale.test.ts` → 指纹基线不变

---

## 8. 员工班底（上一任的可用信息）

| 员工 | 强项 | 适合 |
|---|---|---|
| 归属工 | 插件数据族，能自查工序违规并如实上报 | A 族（P1-10/11/12b） |
| 恢复闸工 | 恢复链路，会自己发现「我说的结论错了」并撤回 | B 族（P1-5/8） |
| 敏感出口工 | i18n / UI / 敏感判据，写域严守 | C 族 + P1-1b 接线 |
| 限额工 | 会纠正队长给错的夹具方案 | P1-9（drift） |
