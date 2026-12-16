# P0 整改 · 阶段台账

> 一页看全：裁定、阶段状态、挂起决策、阻塞项、提交链。**群消息不算台账，这里才算。**
> 每次阶段状态变化必须回写本文件；本文件不替代阶段报告（任务书 §10）。

## 1. 裁定（用户已定，不再讨论）

| 项 | 裁定 | 日期 |
|---|---|---|
| 审查 §15.2 与 §12 的门槛矛盾（审查 C6） | **走方案乙**：按 §12 分阶段前置，不要求 7 条全清才开 1a | 2026-12-05 |
| 1a 前置 | RV-04（顺带补表+补测试）+ RV-09（拆 1a/1b）+ RV-12（数字对账）；**Q14 挂待裁决、1a 不裁决** | 同上 |
| RV-01 / RV-02 | Phase 2 开工前 | 同上 |
| RV-03 / RV-05 / RV-06 | 1b 开工前 | 同上 |
| RV-07 | Phase 3 开工前 | 同上 |

## 2. 阶段状态

| 阶段 | 状态 | 前置 | 出口条件 | 提交 |
|---|---|---|---|---|
| Phase 0 基线复核 | **完成** | — | 任务书 §3 八项全覆盖 | `c74ba0aa` / `0ae2f80f` |
| **1a 抽离（零行为）** | **完成**（c1–c4；独立复核 PASS；未获批准不进 1b） | RV-09 已执行；RV-04 实现侧已覆盖（V3 含 `parent-unresolvable`）、文档侧待与 RV-03/05 同批改判据表；RV-12 待 `移动审计` 对账 | V1a 67/67 IDENTICAL + V1b 18/0/0 + V2 23/23 + V3 8/8 + V4 0 命中 | `efc1deac` / `39afb304` / `8e359ded` / `53af36bd` |
| Phase 2 终态+闭环 | **完成**（含 `RECOVERED` 清 SAFE MODE 补单） | RV-01 闭环设计（Q12）+ RV-02 终态表（Q13） | 部分失败→`NEEDS_ATTENTION`；有「解决后释放」路径与测试；`ROLLED_BACK`/`RECOVERED` 对称自动清 SAFE MODE | `d459111c` / `586f1bdd` / `d3f68b53` |
| **1b 接入** | **完成**（波 1–2 + P0-A 收尾全部落盘） | Q14、Q15 已裁并已落；RV-06 父级投影已接 | T1–T5 红→绿；8 处门面收口 + 3 处裸 fs + `reject` 码 + patch 写链 + `ensureDir` 前缀 | `ed6aa3c3` / `ea118bbc` / `46e98f51` / `6dd96a3e` / `e39f12cb` / `0d098f82` / `00dd24af` / `4e4bdf14` / `befc53cd` / `104583d5` |
| **Phase 3 收集一致（P0-C）** | **完成**（三件全部收口） | RV-07（Q17=A） | self=5 项 + 漂移守卫绿 + GUI/CLI `pluginFiles` 统一敏感名黑名单（含 `dsh-ssh.json`）+ D17 契约/证据与 `conformance` 绿 | `8a66ec3f` / `0a35c839` / `6c3e0602` |
| **Phase 4 并发（P0-D）** | **完成**（HTTP + CLI + B2/证据收口） | Q1/Q2 回填（B2）、Q16（方案 A，RV-08） | `/export` L2→L1 + SAFE MODE 放行 + Q16-A 超时持锁落定；`dcm backup` GLOBAL 锁 + DSH 运行默认拒绝；并发用例全绿 | `2533b8f9` / `cd306754` / `7f806f32` |
| **Phase 5 全量回归** | **完成**（P0 零回归，全量收口） | 1a–4 全部合入 | `typecheck` 0、`depcruise` 0、`knip` 0（P0 新增无未使用）、4 组专项 437/436/0/1 skipped、`smoke` 12/12、全量 `npm test` 7869/7865/0/4 skipped；非 P0 子项与未测平台项已逐条归因入 E11 | 本轮 Phase 5 台账收口 |

## 3. 挂起决策（未答不许开工对应阶段）

| Q | 内容 | 卡住 |
|---|---|---|
| Q12 | `NEEDS_ATTENTION` 解决后其 pin 住的快照是否立即释放 / 时效豁免 / 永久保留 | **已裁（方案 A）并已落**（`586f1bdd`），见 §13 |
| Q13 | `RECOVERED` 是否豁免快照保护 | **已裁（算已消费）并已落**（`586f1bdd`），见 §13 |
| Q14 | `ENOTDIR` 收紧为拒绝，还是维持现状放行 | **已裁：收紧（fail-closed）**，见 §12.1；1b 执行 |
| Q15 | 导入越界是计划期整包阻断，还是写入时逐项失败 | **已裁：计划期阻断**，但先例实测为「逐项 `failed`、其余照写」（A′），与「整包拒绝」有冲突，见 §12.2 |
| Q16 | 导出超时后不释放锁等后台落定，还是标僵尸由后台释放 | **已裁（方案 A）并已落**（`2533b8f9`）：`gate.release(exportDone, plainZipPath)` 等落定+清理晚落盘明文 ZIP 后按 L1→L2 释放（含硬上限告警兜底） |
| Q17 | GUI `pluginFiles` 是否接入与 CLI 同源的敏感名黑名单 | **已裁（方案 A）并已落**（`0a35c839`）：`isSensitivePluginFile` 统一拦截且 `dsh-ssh.json` 入黑名单 |

## 4. 阻塞项台账（含跨阶段待回填）

| # | 项 | 状态 | 解除动作 |
|---|---|---|---|
| B1 | 审查 §15.2 与 §12 门槛矛盾（C6） | **已解除**（用户定方案乙） | — |
| **B2** | **计划 §3.3 头两行与 §14 的 Q1/Q2 已被任务书 §1 关闭**（Q1 不加锁外只读旁路；Q2 不给 `--force`/`--allow-running`），计划文本仍列为待定 | **已解除** | 已在 `docs/plans/2026-12-05-p0-remediation/p0-remediation-plan.md` §3.3 与 §14 回填裁定与落地 commit |
| B3 | 门面桩是否具备 `lstat`/`realpath`（审查 A5） | 未解除 | 1b 开工前读透 `src/adapters/test-helpers.ts`，给「有意拒绝 / 补能力」的裁决 |
| B4 | 5 个产品问题未答（Q12/13/14/15/17） | 部分挂起 | 见 §3 |
| B5 | 13 个 P0 文件 drift 现为 0，但整改期为活仓库 | 持续 | **每次开工前重跑**：`git log --oneline 5f56393a..HEAD -- <13 文件>`，非 0 即命中任务书 §11 第 2 条 |
| **B6** | **1a 不跑全量 `npm test`**。理由：他人未提交的在飞代码（`src/routes/*` +144 行、`src/sync/v2/**`）会混进结果，**不可归因**。任务书 §4 对本阶段只点名 `restore-target-symlink.test.ts` 与新增判定函数测试，故不跑全量**不违反 §4**——收窄的是仓库 `AGENTS.md` 的通用验证顺序，不是任务书 | **已解除** | Phase 5 全量回归已跑完：`npm test` 实测 `7869 tests / 7865 pass / 0 fail / 4 skipped / exit 0`（见 E11）；`npm run smoke` 实测 `12/12 pass / exit 0`；`typecheck:tests` 仅 `tests/sync-v2-engine-wiring.test.ts` 3 错（归因 sync-v2 `237f931f`，零 P0 错误） |
| **B7** | **`node --test A B C` 混入不存在的路径时，静默丢弃该文件、其余照跑、exit 0** —— 假绿源。1a 派工文本把 `tests/core/restore.test.ts` 误写成 `src/core/` 下的同名文件，首次跑得到「13 tests / all pass / exit 0」，而 `restore.test.ts` 一条没跑。单跑缺失路径才 exit 1 | **已消除，规则化** | 所有阶段的 V 命令：**先 `Test-Path` 每一步点名文件**，再跑；报告必须报用例数，不报「全绿」 |
| **B8** | `npm run check:all` 在 HEAD 上 **exit 1**，且**不止 markdownlint 一件**：① markdownlint 31 条 / 6 文件（audit 18 / plan 3 / review 1 / ledger 2 / dispatch 3 / preflight 6）；② `doc-paths` 两跳索引缺 3 条（我三份新文档未进 `docs/architecture/README.md`）；③ 修完 lint 后 `doc-paths` 又暴露我文档里 5 处失效路径引用。**零代码护栏错误** | **已解除** | 已清到 **exit 0**：lint `0 issues / 0 files`、`doc-paths missing=0`、`doc-index unlisted=0`、`doc-versions 不一致=0`、`typecheck` 0。代价：为过门禁在 `docs/architecture/README.md` 补了 3 行索引（内容新增，非格式改动，已单独披露） |
| **B9** | **计划/审查的数字与代码不符**（`移动审计` 只读对账，队长抽验 5/5 成立）：① 计划里**查无**「8 adapter」「13 处写点」这两串，审查却引用了它们并指责不可对账；② 「7 个分区」计划出现 4 处，代码实测 9（基类家族）或 10（全部文件类分区）；③ 审查的「基类 + 6 子类」漏 `extras.ts` 与 `plugin-data.ts`，实为**基类 + 8 子类**，且计划基线 `ce80ca8b` 上就已是 8；④ `plan:152` 把 `settings` 算进「受影响面」，但 settings/ui 走 `settings.replace`（`settings.ts:163`），**永不经过 `writeThroughFacade`** | **未解除** | **不给 1b 用计划数字**：以本台账 §10 为权威覆盖清单。计划/审查正文属前序产物，订正需授权，本批不改 |
| **B10** | **围栏在单测里恒放行 = 假覆盖**：`createTargetSafetyChecker` 用 `fssync.lstatSync` / `realpathSync.native` 直读真实磁盘，不走 `ctx.target.fs`。实测 6 个假 home 全返回 `null`（放行），因为假 home 不存在 → `ENOENT` → 父级投影落在 `rootReal` 内。**计划 §4.1 说的「桩不支持 → 全部导入被拒」不成立；相反，27 个 `makeContext` 适配器测试里围栏永远走放行分支，等于没测** | **未解除** | 1b 必须新增至少一个「真实临时目录 + 真 symlink 目标」的导入用例，且证明未打补丁时红。仅 6 个用 `mkdtemp` 的测试（attachments / external-entries / plugin-data / roundtrip / sessions / units）会真走围栏 |
| **B11** | **`writeThroughFacade` 手上没有分区的根**：`pluginData` / `pluginAssets` 的根是 **osHome**（`core/backup.ts:197` 的 `OS_HOME_FILE_SECTIONS`），`plugin-data.ts` 在调 `super.applyItem` 前把 `fs` 与 `osHomeDir` 一起换掉；而 `writeThroughFacade`（`file-collection.ts:768`）只有 `ctx` 与 relPath。围栏若统一用 `ctx.target.homeDir`，这两个分区会**假越界或假放行** | **未解除** | 1b 在加围栏前必须把 `sectionFileRoot(this.id)` 的根传进写路径；`file-collection.ts:726` 已有二选一的正确示范 |
| **B12** | **`symlink:'reject'` 抛的是无 `code` 的普通 `Error`**（`utils/atomic-write.ts:204`）。任何按 `err.code` 分类的调用方接不住，会退化成「未知错误」文案；且 `resolveTarget` **只 lstat 最终目标**（`:201`），不查中间目录——home 内某目录是 junction 时目标本身不是链接，`reject` 照放行 | **已解除**（2026-12-08 复验；导入写路径这条） | 两个「必须」都落地：① errno code → `atomic-write.ts:211` 定义 `SYMLINK_REJECTED_CODE`、`:219` 赋给 `err.code`；② 父级 realpath 投影 → `file-collection.ts:217-219` 的 `importWriteDenial` 直接走 `createTargetSafetyChecker`（`utils/target-safety.ts` 单一实现），且 `:188` 写入时 `symlink:'reject'`、`:214-215` 明确「祖先缓存不跨条目复用」以合上 TOCTOU。原判依据的 `resolveTarget` 只 lstat 最终目标这一形状仍存在于 `atomic-write` 自身，但导入写路径已不靠它 |

## 5. 提交链（只本地，绝不 push）

| SHA | 内容 | 回滚 |
|---|---|---|
| `e188d24a` | 基线（审查落盘） | — |
| `c74ba0aa` | Phase 0 基线复核 + 1a 派工方案 | `git revert c74ba0aa` |
| `0ae2f80f` | 回填任务书原文口径（七项对齐 + 核-8 + brief 原文） | `git revert 0ae2f80f` |
| `efc1deac` | **1a c1** — 新增 `utils/target-safety.ts` + 测试（无人引用） | `git revert efc1deac` |
| `39afb304` | **1a c2** — `restore.ts` 改 import（1 增 / 94 删） | `git revert 39afb304` 即回到「恢复侧自包含、导入侧无围栏」 |
| `8e359ded` | **1a c3** — 模块头改符号名 + 基线 sha 溯源（纯注释） | `git revert 8e359ded` |
| `53af36bd` | **1a c4** — 我三份文档清 11 条 markdownlint | `git revert 53af36bd` |

## 6. 本阶段（1a）验收清单

- [ ] `src/utils/target-safety.ts` 四符号原样搬入，只导出 `createTargetSafetyChecker`
- [ ] `src/core/restore.ts` 仅「删 `:314-380` + 加 import」，其他行零变化
- [ ] V1 逐字等价：归一化后 0 差异行
- [ ] V2 `restore-target-symlink.test.ts` B-1/B-2/B-3/B-3b/B-4 全绿；`restore.test.ts` 全绿
- [ ] V3 `target-safety.test.ts` 覆盖 5 个返回码 + home 不存在投影 + `ENOTDIR` 现状
- [ ] V4 未接入：`git grep target-safety` 在 adapters/routes/cli/phase3-host = 0；`createTargetSafetyChecker` 全仓恰 3 行
- [ ] V5 `npm run typecheck` 0 错
- [ ] V7 `npm run check:all` 0 违规
- [ ] 报告按任务书 §10 五段，含**存在性红**口径（不写「已验证测试能捕获缺陷」）

## 7. 事件记录

### E1 · 2026-12-05 01:35 · 1a 冻结（任务书 §11 第 1 条）

**触发**：`围栏抽离` 开工前自检报「工作区 4 条」，请求裁决是否按 pin 哈希开工。队长独立复核为 **7 条**，约一分钟后 **9 条**，且在持续增长：

```text
 M src/routes/index.ts                  M src/routes/sync-v2.ts
 M src/routes/kit.ts                    M src/routes/sync-v2-wiring.test.ts
 M src/sync/v2/engine/assemble.ts       M tests/route/route-fence.test.ts
 M tests/route/route-parity.test.ts     ?? src/sync/v2/engine/host-run.ts
 ?? src/sync/v2/engine/host-run.test.ts
```

**判定**：命中 §11 第 1 条（发现未提交的他人工作）与第 6 条（无法证明不覆盖他人工作）。1a 冻结，A 未写任何文件。

**两条硬理由**：① 条目在分钟级增长 ⇒ 对方在实时写入，「收工复验同一哈希」这条判据不成立；② V1 等价判据原锚 `git show HEAD:`，HEAD 被对方提交推动即失效。

**更正（A 回执指出，队长认）**：A 报的「4 条」是 T0 的**全量** `git status --porcelain` 快照，不是按目录筛的结果。4 → 7 → 9 → 10 是**树在分钟级变**，不是筛选漏项。队长最初把它归因为「按目录筛（`src/sync/v2/`）会漏外围文件」——**错误归因，此处更正**。

保留的操作规则（换成成立的理由）：工作区清单一律以 `git status --porcelain` 全量输出为准；**且每次读数必须带时点标签（T0/T1/T2/T3）**——否则相邻两次读数无法区分「筛选差别」与「树在变」，会把动态误记成方法缺陷。

**读数序列**：T0=4（A 开工前）→ T1=7（队长复核）→ T2=9（队长提交台账后）→ T3=10（A 冻结快照）。四次读数期间队长只提交了自己名下两份文档，其余增长全部来自对方团队。

**对后续阶段的影响**：这批在飞工作已伸到 `src/routes/*` 与 `tests/route/*`，而 Phase 4 的落点（`routes/export-gate.ts`、`src/index.ts`）与 `routes/kit.ts` 同族。**Phase 4 开工前必须重新对齐落点与行号，不得沿用今日判断。**

**解除**（2026-12-05，Chief 裁定；队长按 AGENTS.md §0 先声明冲突再执行）：不停、不等、不建 worktree。改用「锚不可变 commit + 显式路径 add」口径，见 §8。

### E2 · 2026-12-05 · 队长自提交 c3/c4（已获追认，规则化）

1a 期间由队长本人提交 `8e359ded`(c3 纯注释) 与 `53af36bd`(c4 文档)，未走「A 改 → B 核」。Chief 裁定**认这笔**，理由：纯注释 + 文档、逐字等价复测过（模块代码段起点 51→52，仍 67 行 IDENTICAL），不影响 V1a/V1b。

**规则（今后照办）**：同类自提交**先报告再提交**，不得事后补。台账记「谁提交、为什么可以不走 A/B、复测了什么」。

### E3 · 2026-12-05 · B8 清零过程中的两处自我纠错

- 序号归一脚本第一次把 `2. **…**` 改成 `1.. **…**`（双点）：`$map` 存了带点的值又拼 `Substring(1)`。已按 diff 逐行发现并修 4 行。**教训：批量改文档也要看 diff，lint 通过 ≠ 改对了。**
- 台账 §8.3 把 V2 的第二个文件写成 `src/core/` 下的同名文件（真值在 `tests/core/`）——`doc-paths` 抓到的失效引用**顺带暴露了我自己文档里的事实错误**，不是纯格式问题。

### E4 · 2026-12-05 · 1b 方案的三处口径修正 + T4 指派（Chief 裁定）

| # | 修正 | 落地 |
|---|---|---|
| ① | Q15 的**决策依据**不能写成「照 Chief 的话」，要写语义本身：用户选的「计划期阻断」描述的是**时点**不是**范围**；SEC-05 = 计划期判定 + 该项 failed + 其余照写，A′ 是唯一同时满足「计划期」与「不新造语义」的实现 | 台账 §12.2 已改；方案 §0.4 |
| ② | 「导入部分成功 vs 恢复整单拒」的**用户可见文案从建议升为硬要求**：导入报告必须能读出「N 项失败、其余 M 项已写入」，不能只给总数；恢复侧「一步不动」。理由：用户若以为整包没写会去手工回滚，反而弄坏已写的 M 项 | 方案 §0.5，指派 W5（波 2） |
| ③ | W1 的 `B-1..B-4` 变红 → **停下报 Chief 判**，不许自己判完改期望 | 方案 §5 第 5 条 |

**T4 指派（补方案缺口）**：plan→apply 之间的真 TOCTOU **不是可选项**，由 **W3 在波 2** 实现为 T4，与 T1–T3 同一测试文件。注入序列 = 真 home 无链接 → `analyzeImport` 得 `Create` → **apply 前**把目录换成 junction → 再写。**基线未实测**（机制同 T1，预期红），1b 首次跑必须记录真实输出，不得冒充已验证。

### E5 · 2026-12-05 · 波 1 交付与验收（W1 Q14 收紧 / W2 reject 错误码）

**提交**：`ed6aa3c3`（W1，2 文件）/ `ea118bbc`（W2，2 文件）。各自只含自己的写集，其余 7 条为他人未提交的在飞改动（`src/client/sync/*` + `src/client/common/infra/routes.ts`），未被带入。

**队长自跑（不采信回执）**：`target-safety.test.ts` 9/9、`atomic-write.test.ts` 22/22、`restore-target-symlink.test.ts` 5/5、`tests/core/restore.test.ts` 18/18，全 exit 0；`typecheck` exit 0；`check:all` exit 0。

**三处必须留档的事实**：

1. **W1 偏离了 brief 的字面口径，且偏离是对的**：brief 说「C-4 改成断言 `'target-unreadable'`」，但本机 win32 对「路径某段是普通文件」实测抛 **ENOENT**（四种构造全 ENOENT），照字面改会在修完后变红。故拆成 **C-4**（真实 fs，按平台实际 errno 断言）与 **C-4b**（受控 errno 注入，钉 Q14；win32 上唯一能红的判据）。注入的是 errno 形状而非判定结果，`t.after` 复原，基线照样走自己的 catch 分支 ⇒ 仍是判据红，不是自我实现。

2. **W1 的 typecheck 绿有一半不是它的功劳**：首次跑 9 条错误全在 `src/client/sync/sync-entry.ts`（`toast.syncV2*` 键缺失），来源是**他人未提交的在飞改动**；那批补齐后 typecheck 才 0。**结论：typecheck 的绿不能单独归因给 W1**，但它对 W1 的两个文件零诊断这一点可归因。

3. **1a 的 V1a 等价判据自此不再适用**：`target-safety.ts` 的代码段已因 Q14 改变（`if (code !== 'ENOENT')`），不再是「与 `0ae2f80f` 逐字等价」。**后人不得拿 V1a 去核 1b 之后的提交**——那会把「有意收紧」误判成「搬运走样」。1a 的等价性只在 `39afb304`..`53af36bd` 区间成立。

**同步版不对称的处置（W2 上报，队长裁定：本批不补）**：`atomicWriteFileSync` 的 reject 分支（`:359`，键 `utils.atomicWrite.symlinkRejectedSync`）仍抛无 `code` 的 `Error`。实测**无任何生产调用者向同步版传 `symlink` 策略**（`plugin-cli.ts` / `dsh-profile-launcher.ts` / `dsh-profile-manager.ts` 只传 `mode`）⇒ 该分支当前**不可达**。故不补：给不可达分支加码是死重量。**触发条件**：若将来有同步调用传 `symlink:'reject'`，同一行补同一个码。

### E6 · 2026-12-05 · 波 2 冻结：写集内出现来源不明的并发写入

**命中任务书 §11 第 1 条（未提交的他人工作）与第 6 条（无法证明不覆盖他人工作）。波 2 全部提交冻结。**

**证据（队长独立核，不采信回执）**

| 项 | 事实 |
|---|---|
| HEAD | `58ef4635`（他人提交「同步主按钮切 v2 任务」，落在我派单之后；我的 brief 写的是 `ab8d5844`，已过期） |
| 工作区 | 4 M + 3 ??（`file-collection.ts` / `analyzer.ts` / `engine-locale.test.ts` / `messages.ts`；`?? analyzer-target-fence.test.ts` / `?? target-fence.ts` / `?? tests/host/import-write-fence.test.ts`） |
| 来源不明的产出 | `src/core/target-fence.ts`（6.3 KB，mtime 15:41:59）+ `src/core/analyzer-target-fence.test.ts`；`messages.ts` 的 `import.targetFence` 键；`engine-locale.test.ts` 的一条追加 |
| **硬耦合** | `analyzer.ts:30` `import { applyTargetFence, planWriteOutcomeLine } from './target-fence.ts'` ⇒ **不能只提交自己那部分**，提交 `analyzer.ts` 必然带上未知方的模块 |
| 共同编辑 | `计划期阻断` 承认修过该文件的 TS2451/TS2554 并追加了 helper ⇒ 该模块已成**共同编辑**产物 |
| 当前状态 | typecheck **exit 0**、两个新测试 **7/7**、`check:all` **exit 0** |

**可辨识特征**：`target-fence.ts` 文件头引用了 `p0-remediation-phase1b-dispatch.md §0.4`、台账 §12.2、B10/B11、审查 A1——**这些都是队长本轮才写的文档**。⇒ 写它的人读过本群文档，**不是 sync 2.0 团队**，而是本群内的另一个实例（重复建人/重复会话）。

**影响**：① 同一任务被两处实现，已实际互相踩过（TS2451 重复声明、4 参调 3 参函数，随后被对方改掉）；② 队长无法把这段归属给任何一个已授权的人；③ 冻结期间 `写点外围` 的第二段（7 处接线）不应开工——它的上游签名与落点都在这棵树里。

**待裁决**（见群内消息）：查明并停掉重复实例 / 认这份实现 / 由队长按「合作产物」提交并声明来源不明。

### E7 · 2026-12-05 16:00 · 追查终止，接受并落盘（用户裁定）

**用户裁定**：「算了不需要追查了，继续工作吧」+ 此前「认这份实现，但需要那个实例自报身份与授权」。⇒ 不再追查身份，**实现保留**，按已验实质落盘。

**追查阶段的事实（留档，别丢）**

| 项 | 事实 |
|---|---|
| 写入窗口 | 15:35:37（测试）→ 15:41:59（模块）→ 15:42:33（messages）→ 15:42:53（engine-locale） |
| 无快照 | 该窗口内 `refs/agent-checkpoints` **零条**；已授权的三人各有（`-W5-Q15` 15:29:36、`-W3-import-write-fence` 15:30、`-W2`/`-W1` 早于此） |
| 节奏 | 测试先行 6 分钟再落实现 —— 一个完整切片，不是两人协作 |
| 引文档 | 文件头引用 `dispatch §0.4` / 台账 §12.2 / B10/B11 / 审查 A1；但 `dispatch` 的 mtime 是 02:27，**不代表作者是本群成员**（本仓任一 bot 都能读 `docs/architecture/`） |
| 会话日志 | `~/.dsh/sessions` 与 `sessions-archive` 全解压搜 `target-fence` → **0 命中**（活跃会话不实时落盘）⇒ 自报是唯一路径 |
| 广播 | Chief 向 `不变量审计` / `dataDirs v3` / `功能改造` / `缺陷修复` / `功能接力` 五群广播，要求四件并明写「若不是也回一个『无』」 |
| 结论 | **未认领**。用户决定不再追查 |

**另一处澄清**：`refs/agent-checkpoints/20261205-155018-ckpt` 是 v3 队 `恢复审计员` 跑测试前的 `git add -A` 快照，里面能看到 `target-fence.ts` 只是因为 `-A` 拍了整棵树；**HEAD 未动，不是作者仍在写的证据**。

**队长实质验收（这是接受的前提，不是礼貌）**

`target-fence.ts` 97 行，三条都对：① 复用 `createTargetSafetyChecker`，**没有第二份越界判据**（审查 A1 的环没踩）；② `rootOf()` 与 `resolveFileTarget` 三分支逐条对齐（`@$/`→DSH home；系统 home 分区再按 `splitRootRef` 二分）——比朴素实现更准，正是 B11 的位置；③ 契约收窄成 `FenceableItem`，`WRITING_KINDS` 排除 `Skip`/`Warning` 并给了理由。

**落盘**：`46e98f51`（W3）+ `6dd96a3e`（W5 与上述模块）。提交信息里写明「作者未自报，用户裁定接受」。自跑验证：typecheck 0、`check:all` 0、两个新测试 7/7、恢复侧 23/23、波 1 两组 31/31。

## 13. Phase 2 的产品裁定与终态×保护语义表（用户 2026-12-05 定）

| Q | 用户裁定 | 落法 |
|---|---|---|
| **Q12** | **A：用户处理完立刻释放**那份被 `NEEDS_ATTENTION` 钉住的快照 | 不新增时效机制。解决路径走既有合法迁移 `NEEDS_ATTENTION → RECOVERING → RECOVERED`（`journal.ts:77`）；一旦落到 `RECOVERED`，该终态不 pin ⇒ **引用自然释放** |
| **Q13** | **算：`RECOVERED` 算「已消费」，不保护快照** | 把 `RECOVERED` 加进 `scanSnapshotReferences` 的豁免集 |

### 13.1 一条重要结论：Q12 与 Q13 落在**同一处改动**

因为「释放」= 「迁移到 `RECOVERED`」，而 `RECOVERED` 本身按 Q13 不再 pin —— **两条裁定合并成一处豁免集变更**，不需要第二套机制、不需要定时器、不需要新状态。

### 13.2 终态 × 快照保护语义表（唯一依据，代码与测试都照它）

| 终态 | 是否 pin 快照 | 依据 |
|---|---|---|
| `COMMITTED` | **否**（已消费） | 现状 `journal.ts:604` |
| `ROLLED_BACK` 且 `rollback.full === true` | **否**（已回到导入前） | 现状 `:605` |
| `ROLLED_BACK` 但非完整回滚 | **是** | 现状（`:606` 兜底） |
| `NEEDS_ATTENTION` | **是**（待人工处理，快照是唯一反悔底本） | 新，配 Q12 的出口 |
| `RECOVERED` | **否**（已消费，Q13） | **新**（RV-02 的缺口） |
| 非终态（`CREATED`/`APPLYING`/`RECOVERING` 等） | **是** | 现状 |

**判据**：这张表是唯一来源。`scanSnapshotReferences` 的跳过条件必须写成**显式终态集合**，不得再用「凡不等于 COMMITTED/部分回滚就 pin」的排除式写法——那种写法正是 RV-02 漏掉 `RECOVERED` 的原因。

## 14. Phase 2 派工（两人，文件面不重叠）

| 代号 | 名字 | 职责 | 写集 |
|---|---|---|---|
| **P2-A** | `失败记账` | 尾操作：有失败项时**不写 `COMMITTED`**，改 `NEEDS_ATTENTION`；history 记 `failed` | `src/core/phase3-host.ts`、`src/routes/snapshots.ts`、`src/core/restore-failure-state.test.ts`、`src/core/restore-wal.test.ts` |
| **P2-B** | `终态豁免` | `scanSnapshotReferences` 改显式终态集（含 `RECOVERED`）；写 §13.2 的表驱动测试 | `src/core/journal.ts`、`src/core/journal.test.ts` |

**依赖**：无硬依赖，可并行——A 只产出 `NEEDS_ATTENTION` 这个状态（迁移表早有），B 只改终态豁免集。
**只读共域**：`src/core/recovery-orchestrator.ts`（面板是否还显示已解决的 incident）由 B 顺带核，需要改再报我，不在写集内。
**判据红**：A 的用例在基线上必须得到 `state='COMMITTED'`（错），改后 `state='NEEDS_ATTENTION'`；B 的用例在基线上必须得到「`RECOVERED` 仍 pin」（错），改后「不 pin」。

## 15. C 类写口判定结果与两条新洞（`移动审计` 只读侦察，队长逐条核源码）

### 15.1 C 类清单（10 处调用点 / 6 类写口）

| # | 写口 | 位置 | 在 INV-FS-008 面内 | 理由 |
|---|---|---|---|---|
| 1 | `fs.ensureDir(rec.path)` | `workspaces.ts:213` | **在**（已实测能建到 home 外） | 路径来自包内 `workspaces[].path`；判据只有「完全限定 + 无 `..`」，无围栏、无 realpath |
| 2-5 | `patchFile.applyPatchChanges` | `mcp.ts:494`、`plugins.ts:1281`、`prompts.ts:238`、`prompts.ts:257` | **在**（已实测写穿 symlink） | 路径被白名单钉死，但**目标可能是链接**；写盘 `atomicWriteFile` 默认 `follow` |
| 6-7 | `settings.replace` | `settings.ts:163`、`providers.ts:205` | 不在 | 路径由 DSH settings 服务管理；我们只传命名空间名（正则约束） |
| 8 | `credentials.set` | `credentials.ts:140` | 不在 | DSH 凭据服务，值不可回读；ref 只有名称校验 |
| 9 | `workspace.writeRecord` | `workspaces.ts:223` | 不在 | 写 DSH 自己的注册表，`path` 只是被登记引用 |
| 10 | `plugins.install` | `plugins.ts:1193` | 不在（另一风险面） | 落点由 `dsh plugin add`/pnpm 推导；风险是安装脚本执行，归 bundle/market |

**测试债**：C 类越界行为**零覆盖**（`workspaces.test.ts:109` 甚至把 home 外绝对路径钉成合法）。

### 15.2 洞一：patch 写链可被 symlink 写穿（**修**）

`patchPath`（`index.ts:1348`）两道检查全是纯字符串：白名单 + `isSameOrChild`。无 `lstat`、无 `realpath`。实测：把 `cordis.patch.yml` 做成指向 home 外的 symlink → 导入**返回成功**、链接结构不变、home 外那份被整份改写。
**修法**：`atomicWriteFile(p, text)` 加 `{ symlink: 'reject' }` + 一条用户可读兜底文案（`reject` 抛的是无 `code` 的实现语汇）。

### 15.3 洞二：`ensureDir` 能在 home 外建目录（**用户裁定 A：允许，但拒绝系统关键前缀**）

**产品裁定（用户 2026-12-05）**：导入包**可以**在目标机 home 外建目录（换机后重建项目目录本就是这个功能的目的），但**必须拒绝系统关键前缀**。

**为什么不能直接套 home 围栏**：功能本意就是在原绝对路径上重建工作区目录，合法场景天然在 home 外；`workspaces.test.ts:109` 已把 `C:\Users\alice\ops` 钉成合法。套 `isSameOrChild(home)` 会把功能废掉。

**落法**：在 `isCreatableWorkspacePath` 之外**再加一层前缀拒绝**（保留「完全限定 + 无 `..`」的既有语义与既有测试），系统前缀清单要给可辩护的理由；破坏力边界要写清——它只能**建目录**，不能写文件、不能覆盖。

### E8 · 2026-12-05 16:19 · 波 2 收口：W4 接线 + 补测落盘

**背景**：E7 用户裁定接受 W3/W5 后，工作树出现 4 个 adapter 未提交改动（`extras.ts` / `mcp.ts` / `plugin-files.ts` / `plugins.ts`，mtime 16:03），内容 = 7 处写点全部替换为 `writeImportFile`。作者不明（同 E7 情形），按 E7 同一口径处理：不追查、接受实现、**先补测试再提交**。

**落盘**

| 提交 | 内容 |
|---|---|
| `e39f12cb` | W4 — 7 处门面写点改调 `writeImportFile`（纯调用面切换，错误形状未变） |
| `00dd24af` | W4 补测 — `tests/host/import-write-wiring.test.ts` 360 行，10 用例 |

**补测红证（队长自跑复核，非采信回执）**

- 现树 `node --test tests/host/import-write-wiring.test.ts` = 10/10 pass
- 基线 `46e98f51`（worktree `.dcm-base46`）= 2 pass / 8 fail
- 8 红分别对应 7 处接线 + 1 条端到端两数；2 绿是刻意保留的正常路径对照（防「一律拒绝」假绿）
- 判别手法：目标父目录做成指向 home 外的 junction，而非往 `ref` 塞 `../`（后者在计划期就被挡，测不到写入期收口）

**口径确认**

- **G4 接受**：裸 fs 三处（mkdir / copyFile / rename）走 `applyItem` 入口前置统一判，而非「指到 `writeImportFile`」。理由：流式 `copyFile` 不能整条进内存。功能等价（T3 有红证）。
- **G5 待统一（本轮不做）**：写入期拒绝走 `restore.pathEscape`（`file-collection.ts:232`），计划期走 `import.targetFence`（`target-fence.ts:47`）。同一语义两个文案键，用户会看到两种说法。**触发条件**：下次动这两处文案时一并统一，或用户点名要求。

**在飞未提交（不动）**

| 文件 | 归属 | 状态 |
|---|---|---|
| `src/adapters/file-collection.ts`（M） | T6 | 错误码保留（`busyErr.code = code`），**已提交 `0d098f82`（+7/−1）**｜2026-12-08 回填，原写「未提交」 |
| `tests/host/import-write-fence.test.ts`（M） | T6 | +36 行，**已提交 `0d098f82`**；该文件现 318 行｜2026-12-08 回填 |
| `docs/architecture/data-dirs-v3-migration-plan.md`（M） | v3 队 | MD040 一处（`check:all` 唯一红），已 note v3队长 |

**验证（队长自跑）**：typecheck 0、`import-write-wiring.test.ts` 10/10、`import-write-fence.test.ts` 5/5、6 个适配器测试 160/160、`check:all` 唯一红 = v3 文档 MD040。

### E9 · 2026-12-05 · P0-C 收口（Q17=A + D17）与 SAFE MODE `RECOVERED` 补单

**用户裁定执行**：① P0-C 全部收口；② Q17 取方案 A（GUI/CLI 共用敏感名黑名单并将 `dsh-ssh.json` 入黑名单）；③ SAFE MODE 在 `verify()` 落入 `RECOVERED` 路径自动清标记本轮补单；④ 全量 `npm test` 既有多团队红项仍留 Phase 5。

**提交链**

| 提交 | 内容 | 核验 |
|---|---|---|
| `0a35c839` | P0-C 第二件 — `dsh-ssh.json` 入双侧敏感名黑名单、`isSensitivePluginFile` 统一 GUI/CLI `pluginFiles` 过滤与 `followedFileLinks` 复核、默认白名单收窄为 `pet.json` | 基线红：`collection-drift-guard.test.ts` 8 tests / 5 pass / 3 fail / exit 1；改后 12 组单测 192/192 pass / exit 0、`typecheck` exit 0、`depcruise` 0 violations / exit 0 |
| `d3f68b53` | SAFE MODE 补单 — `recovery-orchestrator.ts` 的 `verify()` 对 `ROLLED_BACK` 与 `RECOVERED` 对称执行 `moveToCompleted` + `resolveSafeMode()`（仍有未解决 incident 时保守保留） | 基线红：`tests/core/recovery-api.test.ts` 36 tests / 32 pass / 4 fail / exit 1；改后 4 组恢复测试 101/101 pass / exit 0、`typecheck` exit 0 |
| `6c3e0602` | P0-C 第三件 — 更新 `docs/contracts/bundle-format-v1.md`（修正 `:598`/`:599` 并注记 `:1216` 历史探针口径）、`docs/evidence/security-and-credentials.md` 与本台账 | `tests/conformance/*`、`typecheck`、`depcruise` 与本批文档 lint/doc-paths/doc-versions 均 0 违规（既有 v3 文档违规单列，未触碰） |

**当前停点**：Phase 1–3（P0-A / P0-B / P0-C）已全部收口。**停在 Phase 4（P0-D 并发控制）前**，等待用户拍板 **Q16**（导出超时后是不释放锁等后台落定，还是标僵尸由后台释放）与开工批准。

### E10 · 2026-12-05 · Phase 4（P0-D 并发控制）收口

**用户裁定执行**：Q16 选 **A**（导出路由超时后不提前释放锁，等后台落定并清晚落盘明文 ZIP 后再放锁，配合硬上限告警兜底）。

**提交链**

| 提交 | 内容 | 核验 |
|---|---|---|
| `2533b8f9` | P0-D 第一件 — `openExportRun` 按 L2→L1 取锁（省略 `isBlocked`，SAFE MODE 放行），L1 冲突立刻放 L2，`gate.release(exportDone, plainZipPath)` 落 Q16-A（RV-08），`/export-preview` 保持只读不取 L2 | 基线红：`tests/route/export-lock.test.ts` 8 tests / 3 pass / 5 fail / exit 1；改后 7 组测试 48/48 pass / exit 0、`typecheck` exit 0、`depcruise` 0 violations / exit 0 |
| `cd306754` | P0-D 第二件 — `src/cli/backup-run.ts` + `src/cli/index.ts`：`dcm backup` 非 `--dry-run` 经 `runWithMutationLock`（省略 `isBlocked`）+ `readRunningInstances` 默认拒绝（无 `--force`），`--dry-run` 零锁零写，守住 `src/cli/index.ts` 体量棘轮 | 基线红：`tests/cli/backup-lock.test.ts` 7 tests / 4 pass / 3 fail / exit 1；改后 5 组测试 74/74 pass / exit 0、`typecheck` exit 0、`depcruise` 0 violations / exit 0 |
| `7f806f32` | P0-D 第三件 — 回填 `p0-remediation-plan.md` §3.3/§14（解除 B2）、更新 `docs/evidence/recovery-console.md` 与本台账 | 本批文档 `markdownlint`/`check-doc-paths`/`check-doc-versions` 0 违规（既有 v3 文档违规单列，未触碰）、`typecheck` exit 0、`depcruise` 0 violations、`file-size-ratchet` 3/3 pass |

**当前停点**：Phase 1–4（P0-A / P0-B / P0-C / P0-D）已全部收口，全部挂起决策 Q12–Q17 均已关闭。**停在 Phase 5（全量回归）前**，等待用户批准开工。

### E11 · 2026-12-05 · Phase 5 全量回归与收口

**测试运行环境**：Windows 11（`win32`）、PowerShell 5.1、系统默认 `TEMP`（未切 `.tmp/buildtmp`），所有点名文件均先经 `Test-Path` 核实为 `True` 后再运行 `node --test`。

**1. 静态检查、架构护栏与文档子项拆解**

| 检查项 | 命令 | 结果 | 归因说明 |
|---|---|---|---|
| 主源码类型检查 | `npm run typecheck` | exit 0（0 errors） | 全仓通过 |
| 测试源码类型检查 | `npm run typecheck:tests` | exit 1（3 errors）→ **2026-12-08 实测 exit 1（15 errors）** | 3 错全在 `tests/sync-v2-engine-wiring.test.ts:37,44,45`（`SyncV2RouteEnv` 与旧桩不匹配，属 sync-v2 团队 `237f931f` / `a6f075e4`）；P0 测试文件 0 错。**恶化 12 条归因**：`tests/core/restore.test.ts:601-604` 4 条（`SnapshotEntry` 缺 `before`，引入者 `091ea1fc`/E12 W2，非 P0 1a/1b/Phase 1–4）；其余 11 条在非 P0 文件（`plugin-data-areas-manifest` 5、`w4-small-writes-lock` 3、`sync-v2-engine-wiring` 3）。**未计入 P0 缺口，但基线数字已订正** |
| 依赖架构护栏 | `npm run arch:check` | exit 0（757 modules / 4610 deps / 0 violations） | 忽略 227 条既定 known 规则 |
| 未使用导出探测 | `npm run arch:unused` | exit 0（既定列表 191 exports / 70 types） | 核对全部条目，零 P0 新增导出或文件上榜 |
| AGENTS 预算守卫 | `node scripts/check-agents-budget.mjs` | exit 0（28626 B / 28672 B 上限，OK） | 通过（已在警戒线附近） |
| 文档 lint 护栏 | `npm run docs:lint` | exit 1（68 files 检出 43 issues in 1 file）→ **2026-12-08 实测 exit 0（85 files / 0 issues）** | 原 43 条已由 `a310161b` 修掉（该 commit 同时修 15 条失效路径引用）。本行保留原判便于追溯，**当前已无红** |
| 文档路径与索引 | `node scripts/check-doc-paths.mjs` | exit 1（48 files / 3585 refs / missing=14 / unlisted=0）→ **2026-12-08 实测 exit 1（49 files / 3654 refs / missing=0 / unlisted=1）** | 原 14 条 missing 已由 `a310161b` 修净；现唯一红是当时新增的那份 UI 一致性修复清单未登记进证据区索引（他队新增文档，非 P0、非本次回填范围）；**该红已于 2026-12-09 了结**——那份清单对外的是 `.tmp/design/` Mockup 层（0 处 `src/` 引用），已归档到 `docs/archive/2026-12-08-ui-consistency-fixlist.md`，现 `missing=0 / unlisted=0` |
| 文档版本一致性 | `node scripts/check-doc-versions.mjs` | exit 0（`current=0.14.0` / 3 处声明 / 不一致 0） | 全仓一致 |
| 源码守卫三件套 | `i18n-hardcoded-guard` + `file-size-ratchet` + `route-parity` | 23 tests / 23 pass / 0 fail / exit 0 | `DCM_I18N_GUARD` 710 files 0 hits；路由 92/92 一致；`src/index.ts` 与 `src/cli/index.ts` 守住棘轮上限 |

**2. 四组 P0 专项回归 + smoke + 全量 `npm test`**

| 套件 | 文件数 | tests / pass / fail / skipped | exit code | 备注 |
|---|---|---|---|---|
| **P0-A（INV-FS-008）** | 8 | 111 / 111 / 0 / 0 | 0 | `target-safety` / `restore-target-symlink` / `restore` / `analyzer-target-fence` / `import-write-fence` / `import-write-wiring` / `atomic-write` / `workspaces` |
| **P0-B（INV-RESTORE-007 + SAFE MODE）** | 6 | 112 / 112 / 0 / 0 | 0 | `restore-failure-state` / `restore-wal` / `journal` / `recovery-api` / `recovery-orchestrator` / `tests/core/recovery-crash-window.test.ts` |
| **P0-C（INV-COLLECTION-004 + D17）** | 10 | 138 / 137 / 0 / 1 | 0 | skipped=1 为契约既有 `EX-09` |
| **P0-D（INV-CONCURRENCY-003 + S1 + Q16-A）** | 8 | 76 / 76 / 0 / 0 | 0 | HTTP `/export` 锁 + Q16-A + CLI `dcm backup` 锁 + D4 默认拒绝 + 守卫 |
| **`npm run smoke`** | 1 | 12 / 12 / 0 / 0 | 0 | 695.2ms |
| **全量 `npm test`** | 全仓 | **7869 / 7865 / 0 / 4** | **0** | 328.9s（约 5m29s）；零 fail；4 条 skipped 为本机条件门控（见下表） |

**全量 `npm test` 4 条 skipped 明细**：① `t9 真机取样：Copilot`（本机无 `~/.copilot`）；② `t12 真机取样：Cursor`（本机无 `~/.cursor`）；③ `sha256Hex：2 GiB + 1 字节`（`DCM_BIG_HASH=1` 门控）；④ `EX-09 旧版本读带 extras 的包`（既定跳过）。

**3. 明确未验证项（NOT VERIFIED，不得宣称已验）**

1. **POSIX 真实目录 symlink 越界分支**：本轮仅在本机 `win32` 通过 junction 验证；POSIX（macOS / Linux）下真实目录 symlink 的 `lstatSync` / `realpathSync.native` 行为未在目标系统实测。
2. **`win32` 文件所有者 `EACCES` 实盘路径**：Windows NTFS 下 `icacls /deny` 对文件所有者自身不拦截当前测试形态，`EACCES` 兜底依赖注入故障验证。
3. **Windows 非开发者模式 file symlink**：需管理员或开发者模式权限，未在非开发者模式环境实测。
4. **`npm run build`**：P0 整个交付链未修改 `src/client/**` 或 CSS，按 `AGENTS.md` 验证规则未执行 `npm run build`（既有 `lib/client.js` 自包含测试在全量 `npm test` 中通过）。

**4. 本地提交链收口（`0a35c839` 起本接力轮次，均仅本地提交、未执行 `git push`）**

`0a35c839`（P0-C 第二件 Q17-A）→ `d3f68b53`（SAFE MODE `RECOVERED` 自动清补单）→ `6c3e0602`（P0-C 第三件 D17 契约/证据/E9）→ `2533b8f9`（P0-D 第一件 HTTP `/export` L2→L1 + Q16-A）→ `cd306754`（P0-D 第二件 CLI `dcm backup` GLOBAL 锁 + D4/S1）→ `7f806f32`（P0-D 第三件 B2 回填 + 证据 + E10）→ `a0865d3a`（Phase 5 台账收口 E11 + B6 解除）。

### E12 · 2026-12-05 · W1–W8 延后项全部收口（Wave 1–6）与全量回归

**用户裁定执行**：① **W1** `FileSystemFacade.writeFile` / `writeHostFile` 增加 `{ symlink?: 'follow' | 'reject' }`，并在 `writeImportFile` 传入 `'reject'`；② **W2（Q3=补）+ W5**：抽取 `src/core/sec01.ts` 将 `sync-cloud-config.json`（含档案级路径）纳入 SEC-01 导入与恢复（`planRestore`）阻断、保持采集侧不收，并同步两份对外契约；③ **W3 + W4**：救援台 `runSnapshotRestore` 纳入 env-lock + `Phase3Recovery.runJournaled`，`backup-schedule` PUT 与 `sync/pull` 尾写 `writeSyncConfig` 纳入 GLOBAL 锁；④ **W6**：消解全部 227 条循环依赖并将 `.dependency-cruiser-known-violations.json` 清空至 `[]`；⑤ **W7（W7a）**：保留 `safeExtractHardened` 导出并修正误导注释；⑥ **W8**：抽离 `src/core/file-section-secrets.ts` 为离线 `dcm backup` 补齐文件分区明文脱敏，并将 `BackupCollection.secretsHandled` 透传至 `containsSecrets`。

**1. Wave 1–5 增量提交链（均仅本地提交、未执行 `git push`）**

| 提交 | 内容 | 基线红证 / 专项验证 |
|---|---|---|
| `54f0329d` | **W1 + W7**：门面 `symlink: 'reject'` 与 `writeImportFile` 接线；修正 `safeExtractHardened` 注释 | 红证 `import-write-fence.test.ts` 8 / 6 pass / 2 fail；改后 5 组 95/95 pass / exit 0、`typecheck` / `arch:check` exit 0 |
| `091ea1fc` | **W2 + W5**：新增 `src/core/sec01.ts`、`planRestore` SEC-01 阻断、`sync-cloud-config.json` 入阻断清单与两份契约更新 | 红证 `self.test.ts` 16/15/1 fail & `restore.test.ts` fail；改后 8 组 111/110/0/1 skipped（EX-09） |
| `3a498bf5` | **W3 + W4**：`runSnapshotRestore` env-lock + `runJournaled`、`PUT /backup-schedule` & `sync/pull` `writeSyncConfig` 加锁 | 红证 5 / 1 pass / 4 fail；改后 5 组 61/61 pass（`rescue-restore-journal` 3/3 pass） |
| `07f8a88b` | **W8**：`src/core/file-section-secrets.ts` 脱敏抽取与离线 `dcm backup` `containsSecrets` 透传 | 红证 3 / 1 pass / 2 fail；改后 12 组 163/163 pass |
| `e311948b` | **W6 第一批**：独立 `src/routes/context.ts`、收口 `src/foreign/types.ts`、`readSkillUnits` 移入 `session-read.ts` | `depcruise --no-ignore-known` 227→17；`file-size-ratchet` + `route-parity` + `src/foreign/*.test.ts` 416/414/0/2 skipped |
| `2769c8e6` | **W6 第二批**：消除其余 17 条循环依赖（`rollback-types.ts` / `migrations/types.ts` / `merge-types.ts` / `sync-report-types.ts` 等），清空 `.dependency-cruiser-known-violations.json` 为 `[]` | `depcruise --no-ignore-known` **0 violations / exit 0**（765 modules / 4641 deps）；`npm run build` exit 0；受影响域 + 自包含包 4392/4391/0/1 skipped |
| `684518dc` | **测试路径随 W6 同步**：`src/ui/rollback-view.test.ts` 读取 `RollbackCode` union 路径从 `rollback-point.ts` 改指 `rollback-types.ts` | 单测 31/31 pass、`typecheck` exit 0 |

**2. Wave 6 最终全量回归与护栏核验（Windows 11 `win32`，系统默认 `TEMP`，`684518dc` 代码基准）**

| 检查项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` | exit 0（0 errors） |
| 零例外架构门禁 | `npx depcruise src --config .dependency-cruiser.cjs --no-ignore-known` | **exit 0（765 modules / 4641 deps / 0 violations）** |
| AGENTS 预算守卫 | `node scripts/check-agents-budget.mjs` | exit 0（28626 B / 28672 B） |
| 文档版本一致性 | `node scripts/check-doc-versions.mjs` | exit 0（`current=0.14.0` / 3 处 / 不一致 0） |
| 本批改动文档 lint | `npx markdownlint-cli2 --no-globs`（5 份已改文档） | exit 0（0 issues；未改且脏的 `docs/architecture/data-dirs-v3-migration-plan.md` 仍保持不触碰） |
| 全仓冒烟测试 | `npm run smoke` | exit 0（12 / 12 pass / 723.4 ms） |
| 全仓全量测试 | `npm test` | **exit 0（7901 / 7897 pass / 0 fail / 4 skipped / 250.9 s）** |

**全量 `npm test` 4 条 skipped 明细**：① `t9 Copilot 真机取样`（无 `~/.copilot`）；② `t12 Cursor 真机取样`（无 `~/.cursor`）；③ `sha256Hex 2 GiB + 1 B`（`DCM_BIG_HASH=1` 门控）；④ `EX-09 旧版本读 extras`（既定跳过）。

**未验证跨平台分支（NOT VERIFIED，延续并实话保留）**：POSIX 真实目录 symlink 越界、`win32` 文件所有者实盘 `EACCES`、Windows 非开发者模式 file symlink。

## 8. E1 之后的两处口径更正（Chief 裁定，队长复核后采纳）

### 8.1 冲突声明（AGENTS.md §0，必须写出来）

> **冲突**：任务书 §11 第 1 条要求「发现未提交的他人工作即停」／Chief 裁定「显式路径 `add` 不 sweep 他人改动、归因锚是不可变 commit，故不必停」。**本次按 Chief**。
> **理由**：本阶段写集与在飞条目零交集；A 不 add、不 commit；V1 锚固定 `0ae2f80f`（commit 不可变）。§11-1 要防的「覆盖他人工作」在本阶段**可证为零**。
> **效力边界**：该裁定**不推广**。1b 与 Phase 4 会改共享面（`writeThroughFacade`、`routes/export-gate.ts`、`src/index.ts`），与在飞工作可能真重叠——那些阶段命中 §11-1 仍照停。

### 8.2 两处更正

| # | 原口径（错） | 更正后（对） |
|---|---|---|
| ① | 「工作区必须 0 条」是 1a 的前置条件 | **伪前置，删除**。`git add <path>` 只暂存点名路径，不带走他人改动；别人 10 条原样留在工作区不影响提交，也不影响他的字节 |
| ② | 「归因」要求工作区不可变 | **错**。归因要求**锚点不可变**：`git show 0ae2f80f:src/core/restore.ts` 是 commit 内容，永远返回同一份字节；目录状态变多少次都不影响它 |

### 8.3 1a 重派口径（四条，已写进 A 的 brief 原文）

1. **V1 锚 `0ae2f80f`**，禁止拿工作区文件当锚。
2. **V2/V3 只跑三个单文件**：`src/core/restore-target-symlink.test.ts`、`tests/core/restore.test.ts`、`src/utils/target-safety.test.ts`（与 `src/sync/v2/**` 无依赖）。
3. **V5 typecheck 照跑**，回执必须附 `git status --porcelain` 快照；红则先按文件路径判归属（落在 `src/sync/v2/**`、`src/routes/sync-v2*` = 别人的，不算本阶段失败）。
4. **不跑全量 `npm test`**（见 B6）。

### 8.4 本阶段新增风险

**另一团队在同一棵树上改（T0=4 → T1=10，分钟级）。** 对策：A 的改动、队长 diff 自审、队长精确路径提交必须在**同一时间窗**完成，不隔夜；每次提交前重读 `git status --porcelain`，确认写集三文件未被他人触碰。

## 9. 从 1a 抽出的两条通用规则（后续阶段照用）

### 9.1 抽取边界必须含被抽符号的**文档注释**

1a 第一版把边界定成「`restore.ts:314-380`」（函数行区间），结果两段文档留在原地变成孤儿：

- `:289` 段落分隔注释（「目标侧真实路径围栏（junction / symlink 防写穿，D4）」）
- `:291-311` 设计 JSDoc（判据三条 / 为什么 home 侧也 realpath / 缓存策略）
- `:313` `realpathOrNull` 的 doc

后两段由 `围栏抽离` 只报了 `:313`，前两段被「归 Phase 5」盖过。**判据缺陷，不是执行缺陷**：V1 只比代码，比不出文档丢失。
**规则**：抽离类改动的边界 = 「符号自身 + 紧邻其上的文档注释」，且验收必须含 **V1b 注释完整性**（anchor 每行注释在目标文件逐行存在 + 原文件零残留）。文档不是 Phase 5 的事——它是代码的一部分。

### 9.2 验证命令必须先验路径

`node --test` 收到不存在的路径不报错，只把它丢掉，其余照跑并 exit 0（B7）。任何「全绿」都必须附**用例数**，且命令里的每个文件先 `Test-Path`。只写「全绿」不算证据。

### 9.3 判据要写到文件级，别写到目录级

1a 复核里有两条判据是队长自己写错的：

- `git grep "目标侧真实路径围栏" -- src/core/` 会把 `restore-target-symlink.test.ts` 算进去（那文件头部引用过这个段名），判据应写到 `src/core/restore.ts`；
- `git grep "\.\./core" -- src/utils/target-safety.ts` 命中的是模块头那句「**不得**引入任何 `../core/*`」的禁止性注释本身，判据应锚 `^import`。

**判据写宽 = 假 FAIL；写窄 = 假 PASS。** 两种都要在派工前自己跑一遍，别让复核者替我发现判据有病。

### 9.4 `check:all` 是三件事，不是一件

`npm run check:all` 依次跑：`markdownlint`（格式）+ `check-doc-paths`（两跳索引 + 反引号路径有效性）+ `check-doc-versions`（版本声明）+ `typecheck`。1a 的独立复核只报了「exit 1 = 31 条 markdownlint」，**漏了 doc-paths 的两跳索引缺失**；lint 清到 0 之后门禁仍是 exit 1。

规则：报「门禁 exit 1」必须**逐子检查列出各自的数字**（lint issues / doc-paths missing / doc-index unlisted / 版本不一致 / typecheck 错数），只报第一段等于没报。新增 md 必须同时进分区 README 的表格行，否则第二跳失败。

## 10. 1b 前对账（权威清单，覆盖计划/审查的数字）

> 来源：`移动审计` 只读侦察（`git grep` + 读实现），队长抽验 5/5 成立。**这一节是 1b 的覆盖面依据；计划 §4.1/§4.4 与审查 §4 的数字不作依据（见 B9）。**

### 10.1 文件类适配器：基类 + **8** 子类（不是 6）

`git grep -c "extends FileCollectionAdapter" -- src/adapters` →

| 类 | file | 分区 id |
|---|---|---|
| `FileCollectionAdapter`（abstract 基类，`applyItem` 定义处） | `src/adapters/file-collection.ts` | — |
| `SkillsAdapter` | `src/adapters/skills.ts` | `skills` |
| `AgentPresetsAdapter` | `src/adapters/agent-presets.ts` | `agentPresets` |
| `AgentInstructionsAdapter` | `src/adapters/agent-instructions.ts` | `agentInstructions` |
| `AttachmentsAdapter` | `src/adapters/attachments.ts` | `attachments` |
| `SessionsAdapter`（override 后调 super） | `src/adapters/sessions.ts` | `sessions` |
| `SelfAdapter`（override 后调 super） | `src/adapters/self.ts` | `self` |
| `ExtrasAdapter`（自写 + 调 super） | `src/adapters/extras.ts` | `extras` |
| `PluginDataAdapter`（override 时**换 fs 与 osHomeDir**） | `src/adapters/plugin-data.ts` | `pluginData` + `pluginAssets` |
| `PluginFilesAdapter`（**implements，不经基类**） | `src/adapters/plugin-files.ts` | `pluginFiles` |

审查列的 6 个 = 上表里「走 super」的前 6 个，**漏了 `extras` 与 `plugin-data`**；且计划基线 `ce80ca8b` 上就已是 8 个，不是后来新增。

### 10.2 写 home 的写入点（三类，性质不同）

| 类 | 数量 | 位置 | 特征 |
|---|---|---|---|
| **A 走宿主门面** `ctx.target.fs.writeFile` | 8 | `file-collection.ts:768`（被 `:753` / `:756` 调用）+ `extras.ts` + `plugin-files.ts` + `mcp.ts` + `plugins.ts`×4 | 同目录 tmp + fsync + rename；**基类只覆盖第 1 处** |
| **B 裸 fs**（大条目分支） | 3 | `file-collection.ts` 的 `:731` `mkdir` / `:737` `copyFile` / `:738` `rename` | **无 fsync、无 symlink 策略、不经门面** |
| **C 不经 fs 门面**（不在 INV-FS-008 面内） | — | `settings.ts`（settings/ui 走 `settings.replace`）、`credentials.ts`、providers/prompts/mcp/plugins 的行写走 patch 门面 | 围栏盖不到，**不得写进 1b 的覆盖面** |

`applyItem` 实现共 **14** 处（`file-collection` / `extras` / `plugin-data` / `self` / `sessions` / `credentials` / `mcp` / `plugin-files` / `plugins` / `prompts` / `providers` / `settings` / `ui` / `workspaces`）。

### 10.3 文件类分区：**10** 个（`payload.kind === 'files'`，`src/schema/section-registry.ts`）

`skills` / `agentPresets` / `agentInstructions` / `pluginFiles` / `sessions` / `self` / `pluginData` / `attachments` / `extras` / `pluginAssets`。
其中基类家族覆盖 9 个（plugin-data 提供 2 个 id）；`pluginFiles` 由直接实现的适配器提供。

### 10.4 「8 / 13 / 7」三个数字的失效情况

| 计划说法 | 实测 | 判定 |
|---|---|---|
| 8 adapter | 8 子类（但 8 子类 → 9 个分区 id，不等于分区数） | **数字对，含义错** |
| 13 处写点 | 计划全文**查无此串**（`13 处` / `13 个写点` / `8 个 adapter` 均 0 命中）；只在审查里被引用 | **审查引用了不存在的句子**（B9） |
| 7 个分区 | 实测 9（基类家族）或 10（全部文件类） | **数字错** |

### 10.5 对 1b 的三条硬结论

1. **「先接基类」会漏口**：基类只覆盖 A 类第 1 处；`pluginFiles` 不经基类，`plugins`×4 与 `mcp` 根本不是 adapter。1b 的覆盖面必须按 §10.2 的 A + B 逐点列，不能按「先基类」推。
2. **不要信「围栏会在测试里被触发」**：27 个 `makeContext` 用例里它恒走放行分支（B10）。1b 的验收必须有一个真实临时目录 + 真 symlink 的导入用例，且在基线上先红。
3. **两个必须同时做的动作**：传根（B11）+ 接父级投影（B12）。只做 `symlink:'reject'` 不解决 junction 中间段，等于修了个补丁。

### 10.6 Chief 裁定（2026-12-05，1b 的排法与口径）

**① 覆盖面：以本节为权威，不改计划/审查正文。** 理由（Chief 原话要点）：审查引用了一句计划里根本不存在的话（「13 处写点」），**这本身是要留档的事实**；改正文会让它消失、变成"审查当时就写对了"。台账保留「当时这么写 / 后来核出来是错的」两层结构才可追溯。

**硬要求：1b 的 brief 必须逐条写入被推翻的四处（实为五条），不得只写「以台账为准」。**

| # | 被推翻的 | 正确值 |
|---|---|---|
| 1 | 计划 §4.1「8 adapter」 | 8 个子类 → **9 个分区 id** |
| 2 | 「13 处写点」 | **查无此串**；口径三选：14（`applyItem`）/ 8（门面 `writeFile`）/ 11（门面 8 + 裸 fs 3） |
| 3 | 「7 个分区」 | **9**（基类家族）或 **10**（全部文件类） |
| 4 | 「基类 + 6 子类」 | **基类 + 8 子类**（漏 `extras.ts:351`、`plugin-data.ts:190`） |
| 5 | `plan:152` 把 `settings` 算进受影响面 | `settings` 走 `settings.replace`，**永不经 `writeThroughFacade`**，那道围栏盖不到 |

**② 「先接基类」作废，改为按写点分三批**：

- 批 1：8 处 `ctx.target.fs.writeFile` 门面写点
- 批 2：3 处裸 fs（`file-collection.ts` 大条目分支 `:731` / `:737` / `:738`）
- 批 3：不经 fs 门面的（`settings.ts`、`credentials.ts`、patch 门面）——先判「在不在 INV-FS-008 围栏面内」，不在就明写排除理由

**③ `symlink:'reject'` 降级为补丁**，不作 1b 主修；主修 = 父级 realpath 投影（`projectedParentReal`）。且 `reject` 抛的是无 `code` 的普通 `Error`，**1b 必须先给它可分类的错误码**，单列一条。

## 11. 1b 必测清单

> 完整方案见 `p0-remediation-phase1b-dispatch.md`。本节只记结论与**被推翻的前提**。

### 11.1 推翻了一条前提：6 个 `mkdtemp` 测试**没有一个真写盘**

`移动审计` 实测：那 6 个文件全部走 `makeContext(...)` → `MockHostContext` → `test-helpers.ts:332` 的 `MemFs`，**mkdtemp 出来的目录只装 ZIP 与外部条目，写目标永远是内存 Map**。

| 文件 | 是否驱动写路径 | 判据 |
|---|---|---|
| `attachments.test.ts` | 否（只读侧） | 10 处全是 `analyzeImport(`，`applyItem` / `executeImportPlan` 各 0 |
| `units.test.ts` | 否（只读侧） | 唯一命中 `analyzeImport(` |
| `external-entries.test.ts` | 驱动，但只到门面分支 | `applyItem` 真调；但 `file-collection.ts:728` 的 `existsSync(root)` 在假 home 上恒 false ⇒ 裸 fs 分支不可达 |
| `plugin-data.test.ts` | 驱动 | `applyItem` 真调；fs 仍 `MemFs` |
| `roundtrip.test.ts` | 驱动全引擎 | `executeImportPlan` 真调；dst 亦 `MemFs` |
| `sessions.test.ts` | 驱动 | `executeImportPlan` / `applyItem` 真调；dst 亦 `MemFs` |

⇒ **必测用例已建在** tests/host/import-write-fence.test.ts（318 行，8/8 零 skip，真实门面 `ctx.fs = new DshFileSystemFacade(home)`，先例 `tests/host/fs-exists-port-semantics.test.ts`）。**2026-12-08 回填：原写「1b 待建」，文件已存在。**

**一处口径更正**：`移动审计` 说「`new MemFs(` 全仓只有 1 处」不准确，实测 **10 处**（`test-helpers.ts:332` + `smoke.test.ts` / `security.test.ts` / `vault.test.ts`）。不影响结论——adapters 面确实只有 `test-helpers` 一处。

### 11.2 基线红证（真 symlink / 真 junction / 真外部文件，实测非推断）

| 用例 | 基线实际 |
|---|---|
| T1 目录 junction | `plan_kind=Create`、`apply ok=true`、`outside/a.md exists=true`、内容 `PWNED-BY-IMPORT` |
| T2 目标文件 symlink | 计划项 `Conflict`、`apply ok=true`、`victim_after=REWRITTEN-VIA-LINK`、链接结构不变 |
| T3 大条目裸 fs | `EXTERNAL_ENTRY_THRESHOLD=67108864`、`plan_kind=Create`、`outside/c.bin exists=true` |

**T2 的假绿陷阱（必须写进 brief）**：引擎不为 `Conflict` 项调 `applyItem`，T2 若走 `executeImportPlan` 会被「不写」挡成绿。**必须直调 `adapter.applyItem`**，或改成真 TOCTOU。

### 11.3 `MemFs` 结论：**不补**

围栏直读真实磁盘（`fssync.lstatSync` / `realpathSync.native`），桩有没有这两个方法它都看不见 ⇒ **补了也不能让围栏被测到**。若为让围栏走门面而把 `fssync` 换成端口，27 个 `makeContext` 用例会「走桩 → 桩里没有链接 → 恒返回 null」，把「恒放行」变成更隐蔽的「恒通过桩」。
「绕开桩」不靠约定靠断言：用例开头 `assert.ok(ctx.fs instanceof DshFileSystemFacade, ...)` + 只判 outside 目录的真实文件系统状态。

### 11.4 那 6 个测试改 `reject` 后**不红**

双保险：① 6 个文件构造 symlink 命中 **0**；② 全部走 `MemFs`，连 `atomicWriteFile` 都不执行。真会受影响的只有 restore 侧用真 fs 的那批（`tests/core/restore.test.ts`、`restore-target-symlink.test.ts`）——**这一条未判定**，需改完 5 处后跑一遍。

### 11.5 最小必测集（只能写 3 条时的取舍）与**盖不住的面**

必测 = T1（根因：父级投影）/ T2（目标自身是链接）/ T3（裸 fs 分支）/ **T4（plan→apply 真 TOCTOU）**。

**T4 的归属与判据红（2026-12-05 定死）**：归 **W3（波 2）**——它独占 `file-collection.ts` 与新建必测文件。形态 = `analyzeImport` 出 `Create` → **手动把目标换成 symlink** → 再写入 → 断言被拒且链接目标字节不变。**基线上这个窗口是敞开的（计划期判过、写入时不复查），所以新用例在基线上必须实际写出 `PWNED` 才算真红**；不出现写穿说明没打进窗口，是用例的错。禁止用「直调 `applyItem` + 预先存在的 symlink」冒充（那是 T2，会因 `Conflict` 被跳过而假绿）。

**盖不住、必须写进 brief 的三条**：独立写点（`extras`/`mcp`/`plugins`×4/`plugin-files`，只有收口后才被 T1/T2 间接覆盖）、`pluginData`/`pluginAssets` 的 osHome 根选择（唯一会「假越界」处）、以及 T4 之外**更细的时序窗口**（写入中途被替换，本轮不覆盖）。

### 11.6 `移动审计` 自己标的不确定项

T2 在 1b 落地后会不会失去判别力——`applyItem` 直调能红，但那是**绕过引擎**的红。引擎路径上的真实注入点（`Create` 计划生成后、写入前换目标）未实测，「T2 代表引擎真实攻击面」这句话**不能下**，需 1b 补一条并确认能红。

## 12. 用户裁定落地（Q14 / Q15）

### 12.1 Q14 = 收紧 `ENOTDIR`（fail-closed）

**三层记录（缺任一层，后人会以为 1a 当时判断错了）：**

1. **1a 当时为什么钉「放行」**：Q14 未裁，任务书 §4 要求「保留现有行为、禁止提前接入写入入口」，1a 是零行为抽离；`restore.ts` 原注释也写明 ENOTDIR 与 ENOENT 同义（路径某段是普通文件 ⇒ 目标必不存在 ⇒ 不可能是链接）。故 1a 把**现状（放行）**钉进 `target-safety.test.ts` 的一条用例，并标「待 Q14」。
2. **现在为什么改「拒绝」**：Q14 已裁 fail-closed。判据从「读不出 ≠ 不存在，但 ENOTDIR 视为不存在」改为「**只有 ENOENT** 视为不存在，其余 errno 一律拒绝」。
3. **改动落在哪**：`src/utils/target-safety.ts` 的 catch 分支——`if (code !== 'ENOENT' && code !== 'ENOTDIR')` → 去掉 `&& code !== 'ENOTDIR'`；`target-safety.test.ts` 的 ENOTDIR 用例断言从 `null`（放行）改为 `'target-unreadable'`（拒绝），注释从「现状 / 待 Q14」改为「Q14 已裁：收紧」。

**连带影响（不能只改测试）**：1a 已把判定函数搬成共用，改 `target-safety.ts` 会**同时改变恢复侧行为**。两条路：

- **(a) 两侧统一收紧（推荐）**：改共用函数，恢复侧 ENOTDIR 由放行变拒绝，重跑 `restore-target-symlink.test.ts` B-1..B-4 与 `tests/core/restore.test.ts`；若 B-4 变红必须说明原因并补断言，不得直接改期望。
- **(b) 只收紧导入侧**：给共用函数加开关 ⇒ 同一份围栏两种语义，正是 RV-05 批评的形态，不采纳。

### 12.2 Q15 = 计划期阻断：先例实测与一处口径冲突

**SEC-05 先例实测**：`applyUnverifiedFileBlocks`（`src/security/unverified-file-blocks.ts:108`）在**计划期**把命中项就地改成 `kind='Error'` / `severity='error'`；执行侧 `analyzer.ts:1331-1335` 对 `kind==='Error'` 的处理是——**「硬失败项：如实记 failed，不调用 applyItem（也不写目标）」**，然后 `continue` 下一个项。

⇒ 先例是 **A′（计划期判定 + 逐项拒绝）**，**不是**「整包拒绝执行」。

> **冲突声明（`AGENTS.md` §0）**：用户裁 Q15 = 计划期阻断；转述口径为「`executeImportPlan` 见 `Error` 即整包拒绝执行」。但 SEC-05 先例实测是逐项 `failed`、包内其余项继续。
>
> **决策依据（写依据，不写「照谁的话」）**：用户选的「计划期阻断」，四个字描述的是**时点**（计划期），不是**范围**（整包）。SEC-05 的语义正是「计划期判定 + 该项 `failed` + 其余照写」。**A′ 是唯一同时满足「计划期」与「不新造语义」的实现**——整包拒绝才是新语义，需再裁一次。

**两侧语义对照（现状，非目标）**：

| 侧 | 越界时的行为 | 证据 |
|---|---|---|
| 恢复 | **整单拒绝、零写入** | `assertPlanTargetsSafe` 在 `planRestore` 尾部抛错 |
| 导入（A′） | 该项 `failed`、不写目标，**其余项照写** | `analyzer.ts:1331-1335` |

**这个差异是有意的**，两条理由：① 导入是 N 个独立文件项，逐项 `failed` 用户能看见并逐项重试；恢复是一个原子事务（`restore.ts` 注释原话「半套恢复比不恢复更难收拾」）。② 逐项粒度已写进既有产品语义（`report.failed` 与 `summary`），改整包拒绝会让导入失去既有的"部分成功"能力。

**必须补一条用户可见说明**：同一次越界，导入报「N 项 failed、其余成功」，恢复报「一步不动」。文案要说清这不是 bug，否则用户会把导入的"部分成功"当缺陷报。

### 12.3 `reject` 的错误码（B12 的落法，1b 单列）

`src/utils/atomic-write.ts:204` 抛无 `code` 的普通 `Error`。1b 必须先给它可分类的标识，二选一：

- 给 `Error` 挂 `code`（如 `ELOOP` 家族里语义最近的值，或自定义 `SYMLINK_REJECTED`），保留 `utils.atomicWrite.symlinkRejected` 文案；
- 或定义 `SymlinkRejectedError extends Error`，调用点用 `instanceof` 分类。

**判据**：`restore.ts` 与 `file-collection.ts` 的 catch 链必须能把「围栏拒绝」与「未知错误」分开——否则拒绝会退化成一句「操作失败」，用户无从判断该改包还是该改盘。
