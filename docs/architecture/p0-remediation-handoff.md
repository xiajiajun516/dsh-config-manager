# P0 整改 · 交接文档（2026-12-05 18:15，交接时 HEAD `834d1b07`）

> **读完这一份就能接手。** 更细的证据在台账 `p0-remediation-ledger.md`（唯一控制文档），本文件只给「现状 + 断点 + 约束」。
> 交接原因：队长会话 token 即将耗尽。**交接后原队长停止一切工作，不派单、不提交。**

## 1. 任务是什么

仓库 `D:\Projects\personal\dsh-config-manager`，修四条架构不变量（P0）。每条的「人话后果」写在括号里，便于判断优先级：

| 编号 | 内容 | 人话后果 |
|---|---|---|
| **INV-FS-008** | 导入写盘缺真实路径围栏 | 包内路径经 home 里的目录链接（junction）可写到 home 外，界面还显示「导入成功」 |
| **INV-RESTORE-007** | 部分失败被记 `COMMITTED` | 恢复失败一半却记成成功 ⇒ 源快照被当「已消费」淘汰 ⇒ 用户回滚不了 |
| **INV-COLLECTION-004** | CLI 白名单携带 SEC-01 禁区文件 | 命令行备份把 `sync-config.json`（同步目标）打进包，GUI 不带 |
| **INV-CONCURRENCY-003** | 导出游离在 GLOBAL 互斥外 | 两个导出同时跑 / 导出撞恢复 ⇒ 产出「半写状态」的包 |

## 2. 当前状态

| 阶段 | 状态 | 提交 |
|---|---|---|
| Phase 0 基线复核 | **完成** | `c74ba0aa` / `0ae2f80f` |
| 1a 判定函数抽离（零行为） | **完成**，独立复核 PASS | `efc1deac` `39afb304` `8e359ded` `53af36bd` |
| 1b 围栏接入（W1–W5 + 补丁 + 接线证明） | **完成** | `ed6aa3c3` `ea118bbc` `46e98f51` `6dd96a3e` `e39f12cb` `0d098f82` `00dd24af` |
| Phase 2 失败记账 + 快照保护 | **完成** | `d459111c` `586f1bdd` |
| P0-A 收尾（`reject` + patch 写链 + ensureDir 前缀） | **完成** | `4e4bdf14` `befc53cd` `104583d5` |
| **P0-C 收集一致** | **第一件完成，剩两件** | `8a66ec3f` |
| **P0-D 并发控制** | **零进度** | — |
| Phase 5 全量回归 | 未开始 | — |

进来时先跑这三条确认没漂：

```text
git rev-parse --short HEAD          # 应为 834d1b07 或其后
git status --porcelain              # 见 §8 的「别动清单」
npm run typecheck                   # 见 §7 已知红
```

## 3. 已完成的关键实现（改哪儿、为什么）

- **共用判定**：`src/utils/target-safety.ts` 的 `createTargetSafetyChecker(root)`，判三件事：目标自身是链接 / 父级 realpath 逃出 root / 目标不可读。**唯一判定点，勿再写第二份。**
- **导入写口收口**：`src/adapters/file-collection.ts` 的 `writeImportFile(ctx, {section, root, target, data})`。8 处门面写点已全部改调它（`extras` / `plugin-files` / `mcp` / `plugins`×4 + 基类）。
  - **根必须显式传**：`pluginData`/`pluginAssets` 的根是 **osHome**，不是 DSH home（否则假越界）。
  - 围栏放两处：`applyItem` 顶部（覆盖裸 fs 三分支）+ `writeImportFile` 内（覆盖 7 处独立写点）。
- **计划期阻断（Q15）**：`src/core/target-fence.ts` 的 `applyTargetFence`，在计划生成后把越界项就地改 `kind='Error'`；执行侧既有语义 = 该项 `failed`、不写目标、其余照写（**A′，不是整包拒绝**）。
- **失败记账**：`src/core/phase3-host.ts` 的 `hasFailedRestoreSteps`，**只认 `adapter==='restore'` 的 step**（导入侧 warning 也记 attention，不设这道闸就是假失败）。
- **快照保护**：`src/core/journal.ts` 的 `SNAPSHOT_UNPROTECTED_TERMINAL_STATES`（`COMMITTED` / `RECOVERED`）+ `snapshotProtectionReleased()`（`ROLLED_BACK` 要判 `rollback.full`）。
- **CLI self 清单**：`src/core/backup-plan.ts` 的 `SELF_OFFLINE_FILES`（5 项），与 GUI `SELF_CONFIG_FILES` 集合相等；守卫 `tests/core/collection-drift-guard.test.ts` 5 条。

## 4. 文档地图（都在 `docs/architecture/`）

| 文件 | 用途 |
|---|---|
| `p0-remediation-ledger.md` | **唯一控制文档**：裁定、阶段表、阻塞项 B1–B12、Q 表、终态×保护语义表(§13)、C 类判定(§15)、事件记录 E1–E8 |
| `p0-remediation-phase1a-dispatch.md` | 1a 抽离方案（V1a/V1b 判据） |
| `p0-remediation-phase1b-dispatch.md` | 1b 派工 + T1–T4 必测 + 基线红证 |
| `p0-remediation-preflight-2026-12-05.md` | Phase 0 七项复核 |
| `p0-remediation-plan.md` / `-plan-review.md` / `architecture-invariants-audit.md` | 前序计划/审查/审计。**注意 B9**：计划里「8 adapter / 13 写点 / 7 分区」有两个数字不存在、一个含义错，**以台账 §10 为准，不改这三份正文** |

## 5. 未完成事项（按建议顺序）

### ① P0-C 第二件：`pluginFiles` 敏感名（**卡用户答 Q17**）

- 现状：CLI `SECTION_SPECS.pluginFiles.files` 含 `dsh-ssh.json`（**明文主机密码**）；GUI `plugin-files.ts` 敏感名过滤实测 **0 命中**。
- 三个选项：**A**（推荐，两侧接同一黑名单 + `dsh-ssh.json` 入黑名单）/ **B**（只从 CLI 白名单移除）/ **C**（现状 + 界面警示）。
- 落点：`src/core/backup-plan.ts`、`src/adapters/plugin-files.ts`、`src/utils/paths.ts`(`isSensitiveHomeRel`)、`src/core/messages.ts`(文案)。
- 已有肥料：`tests/cli/backup-verify.test.ts` 的 fixture 里就有 `dsh-ssh.json` 明文样本。

### ② P0-C 第三件：契约/证据文档（D17）

- `docs/contracts/bundle-format-v1.md` 写入 SEC-01 收集口径 + 修该文 `:599`/`:1216` 旧口径；`docs/evidence/` 对应域补证据。
- **注意**：改契约要重跑 `tests/conformance/`。

### ③ P0-D 并发控制（零进度，最重）

- 前置：**Q16**（导出超时后要不要继续占锁）+ **B2**（计划 §3.3/§14 里 Q1/Q2 已被任务书 §1 关掉，正文未回填）。
- 任务书 §8 要求：`/export` 进现有 GLOBAL 锁（L2→L1 顺序，不新增第二把锁）；CLI `dcm backup` 进锁且 **DSH 运行时默认拒绝**（不给 `--force`）；export-preview **保持只读不进锁**；SAFE MODE 下导出仍须成功。
- 落点：`src/routes/export-gate.ts`、`src/index.ts`（导出 handler，约 `:2918`/`:2951`）、`src/cli/index.ts`、`src/core/export-import-lock.ts`。
- **RV-08 必修**：超时后 `settleThenRemove` + `gate.release()` 会让「锁已释放、后台仍在写」，加锁效果被吃掉一半。

### ④ Phase 5 全量回归

`npm run typecheck` → `npm run check:all` → `npx depcruise src --config .dependency-cruiser.cjs --ignore-known` → 四条 P0 专项 + 跨平台。

## 6. 待用户裁决（三件，别自己拍）

1. **Q17**（`pluginFiles` 敏感名）——见 §5①，推荐 A。
2. **SAFE MODE 在 `RECOVERED` 路径不自动清**（旧有不对称：只有 `terminal==='ROLLED_BACK'` 会自动清标记，走 `RECOVERED` 只报 `clearable` 要用户点一次）。补单还是记单。
3. **全量 `npm test` 4 条红**：3 条单跑绿（他人在飞改动）、1 条 `doc-index-coverage` 在基线同样红（既有失败）。现在追还是留 Phase 5。

## 7. 已知阻塞与未验

- **`check:all` 红**：全部来自 `docs/architecture/data-dirs-v3-migration-plan.md`（v3 队正在大改，几十条 markdown 格式）。与 P0 无关，但**会挡 Phase 5**。我提交时只验自己名下文档的 lint。
- **跨平台未验**：POSIX 真 `dir` symlink 分支、`EACCES` 分支（本机 `icacls /deny` 对 owner 无效）、无开发者模式 Windows 的文件 symlink 用例。**只在本机 win32 跑过。**
- **typecheck 的红通常是别人的**：工作区常驻 4 个团队的未提交改动。归因方法 = 按报错文件路径判，落在 `src/sync/v2/**`、`src/ui/data-dir-*`、`plugin-data*` 等即非本项目。
- **D14 未闭口**：`FileSystemFacade.writeFile(relPath, data)` **只有 2 参**，表达不了 `symlink` 策略 ⇒ 导入侧挂不上 `reject`（靠 `writeImportFile` 里更强的判定顶上）。门面扩展需单独立项。
- **TOCTOU 剩两格未闭**：写入**途中**被换（`copyFile` 与 `rename` 之间）；`reject` 只管「目标此刻已是链接」。**任何声称「TOCTOU 已彻底消除」的说法都是假的。**

## 8. 硬约束（逐条不可破，都是踩过的坑）

1. **一次只做一个阶段**，做完停、等用户批准。
2. **先写测试再改生产**；新测试必须在未修复基线上**证明能失败**。
   - 判据红 ≠ 存在性红。模块不存在导致 import 失败**不算**。
   - **`node --test` 混入不存在的路径会静默丢弃该文件、其余照跑、exit 0**（B7）。每条命令先 `Test-Path`，报告必须给 tests / pass / fail 三数与 exit code。
3. **git**：禁 `reset --hard`、`checkout --`、`clean`、`add -A`、`stash`、切分支；只 add 本阶段点名的文件；提交后 `git show --name-only` 复核；**绝不 push**。
4. **不覆盖他人工作**：工作区常驻他人在飞改动。现在（交接时）有 7 条：`data-dirs-v3-migration-plan.md`、plugin-data 与 plugin-data-drift 两个模块（各自 .ts 与 .test.ts）、`restore.ts`、`?? restore-revert.test.ts`。**全部不要 add。** `restore.ts` 与 plugin-data 那两个模块又被人改过，与本项目的提交无关（我们的已落盘）。
5. **提交权集中在一处**；`p0-remediation-ledger.md` 只由一个人写（曾发生过别人代写台账、代提交）。
6. 不得新增第二套 GLOBAL 锁、不得绕三闸、不得削弱安全断言、不得把只读操作纳入全局互斥。
7. **不得把未验证写成已验证**。typecheck 绿可能不是你的功劳（他人在飞改动补齐的），要按文件路径归因。
8. 命中任务书 §11 停止条件（未提交的他人工作 / 计划与代码重大漂移 / 需改范围外模块 / 新不变量冲突 / 锁机制不够 / 无法证明不覆盖 / 新测试与产品决策冲突 / 测试失败原因未明 / 需改 Q1–Q11）**立即停**，只交证据与建议。
9. 新增 md 必须进 `docs/architecture/README.md` 的表格行（两跳索引），否则 `check:all` 的第二跳失败。

## 9. 接手第一步建议

1. 跑 §2 那三条确认命令；有漂移先停。
2. 读 `p0-remediation-ledger.md` 的 §3（挂起决策）、§13（语义表）、§15（C 类判定）。
3. 向用户确认 §6 三件待裁。
4. 从 **P0-C 第二件**（`pluginFiles` 敏感名）开始——最小、最快验证，且已有用户裁定 A 的路径。
5. P0-D 放最后：它改并发语义，用户能感知 423，风险最高。
