# P0 整改 · Phase 0 基线复核（2026-12-05）

> **本轮性质**：只读核验。未修改生产代码、测试、类型、Schema、配置；未格式化、未重命名、未删除文件；**只新增本文件**（创建前 `Test-Path` → False）。
> **取证基线**：`e188d24a`（`main`，工作区 0 条）。
> **已有前置**：`docs/architecture/p0-remediation-plan.md`（`7aae203e`）、`docs/architecture/p0-remediation-plan-review.md`（`e188d24a`）、`docs/architecture/architecture-invariants-audit.md`（`e0828431`）。
> **回滚点**：`refs/agent-checkpoints/20261205-012852-Phase0`（本文件落盘前，1929 文件 / 对象 `37e8c7dfff20`）。

## 0. 一条必须先说清的事实

**任务书原文不在本仓，也未随本轮简报附上正文。** 因此 §1 的「七项」不是按任务书 §3 逐字复述，而是按计划 §2（`p0-remediation-plan.md:28-70`）与审查 §2.2（`p0-remediation-plan-review.md` 基线节）已固化的口径重述，并补了一项本轮新增的「回滚点可用性」。若任务书 §3 的七项与本表不同名，以任务书为准，本表仍可作对照证据用。**已标 UNVERIFIED 的部分不冒充已验。**

## 1. 复核结论（先行）

| # | 核验项 | 方法 | 结论 |
|---|---|---|---|
| 核-1 | 仓库身份与工作区 | `git rev-parse` / `git status --porcelain` / `git stash list` | **PASS**：`main` / 0 条 / stash 0 |
| 核-2 | P0 相关源码漂移 | 13 文件逐个 `git log --oneline 5f56393a..HEAD -- <f>` | **PASS**：13/13 均为 **0 次提交** |
| 核-3 | 在飞工作边界 | `git ls-files src/sync/v2` + 最近提交 | **PASS**：v2 122 文件在飞；**共享面被 v2 依赖**（改写点见 §2.3） |
| 核-4 | 四条 P0 代码前提 | 逐条回源码抽查（4/4） | **PASS**：四条全部**仍成立**，与审查一致 |
| 核-5 | 三份文档与迭代关系 | 目录清单 + 提交链 | **PASS**：plan 59,210 B / review 43,058 B / audit 80,335 B；`ce80ca8b`→`7aae203e`→`e188d24a` 三笔 |
| 核-6 | 验收测试基线可用性 | 文件存在 + 用例清单（**未执行**） | **PASS（存在性）**：`restore-target-symlink.test.ts` 224 行 / B-1..B-4+B-3b 五例俱在；**未跑，不判绿** |
| 核-7 | 回滚点与不可逆风险 | checkpoint 快照 | **PASS**：`refs/agent-checkpoints/20261205-012852-Phase0` 已建，工作区/暂存区未被改动 |

**Phase 0 出口：满足。** 基线、漂移、在飞边界、四条前提、文档链、测试存在性、回滚点七项均已查清。**但 Phase 0 的完成不等于可以开工**——开工闸口在审查的 7 条 P1（§4），不在基线。

## 2. 逐项证据

### 2.1 核-1 仓库身份

```
$ git rev-parse --short HEAD        → e188d24a
$ git rev-parse --abbrev-ref HEAD   → main
$ git status --porcelain | count    → 0
$ git stash list | count            → 0
```

最近三笔：`e188d24a` 审查 → `7aae203e` 最终计划 → `ce80ca8b` 二次验证。与简报一致，无需重查远端（本轮无 push，远端不影响落点）。

### 2.2 核-2 P0 相关 13 文件漂移

`5f56393a..HEAD`（原审计基线 → 当前）逐个计数，**全部 0**：

```
0  src/adapters/file-collection.ts    0  src/core/restore.ts
0  src/core/phase3-host.ts            0  src/core/journal.ts
0  src/core/backup.ts                 0  src/core/backup-plan.ts
0  src/adapters/self.ts               0  src/cli/index.ts
0  src/cli/actions.ts                 0  src/index.ts
0  src/core/export-import-lock.ts     0  src/routes/snapshots.ts
0  src/routes/export-gate.ts
```

**结论**：原审计的四条 P0 代码前提**语义未变**；计划与审查里的 `file:line` 全部仍可指向同一行。整改期间若这 13 个文件出现非本团队的提交，立即命中停止条件。

### 2.3 核-3 在飞工作边界

- `src/sync/v2`：**122 文件**在飞（`src/sync` 全量 297）；最近 5 笔提交中 3 笔直接命中。
- **交叉面（实测，非推测）**：`src/sync/v2/engine/host-restore.ts:30` 复用 `executeRestorePlan` / `makeRestoreExecutor`；锁来自 `src/routes/sync-v2.ts:467` 的 `withMutationGate('sync-v2-restore', …)`。
- **推论**：整改落点必须是**共享面**（`executeRestorePlan` / `makeRestoreExecutor` / `file-collection.writeThroughFacade`），只改 v1 调用点会让 v2 绕过。Phase 1a 不碰这三处的行为，只搬判定函数，故**与 v2 零冲突**；Phase 1b/4 改动前必须先与 v2 线对齐签名。

### 2.4 核-4 四条 P0 代码前提（本轮重新打开源码抽查 4/4）

| P0 | 抽查位置 | 本轮观测 | 判定 |
|---|---|---|---|
| INV-FS-008 | `src/adapters/file-collection.ts:710-758` | `applyItem` 全程仅 `isReservedInternalRel`（`:715-718`）一道**字符串**判定；写盘两条路 = `:731` `mkdir`+`:737` `copyFile`+`:738` `rename`（无 fsync、无 symlink 策略）、`:768-770` 宿主门面 `writeFile`。零 realpath 层。 | **成立** |
| INV-RESTORE-007 | `src/core/journal.ts:604-606`；`TERMINAL_STATES` `:62-64`；`ALLOWED_TRANSITIONS` `:67-78` | 豁免集只跳过 `COMMITTED`（`:604`）与「完整回滚的 `ROLLED_BACK`」（`:605`），其余凡 `snapshotId` 非空即 `referenced.add`（`:606`）。`NEEDS_ATTENTION` 是 terminal（`:63`）且唯一出口需人工触发（`:77`）。**`RECOVERED` 同样 pin**（`COMMITTED→RECOVERED` 合法，`:72`）——审查 RV-02 的断言逐字成立。 | **成立**（且比原报告范围大） |
| INV-COLLECTION-004 | `src/adapters/plugin-files.ts` vs `src/core/backup-plan.ts` | 敏感名判定命中数：`plugin-files.ts` = **0**，`backup-plan.ts` = **2**。CLI 有、GUI 无的分叉实测成立（审查 RV-07 的前提）。 | **成立** |
| INV-CONCURRENCY-003 | `src/index.ts:2879/2918/2950-2952` | 导出走 `withTimeout(exportPromise, ROUTE_TIMEOUT_MS, …)`（`:2918`），`finally` 里 `settleThenRemove(exportDone, plainZipPath)`（`:2951`，最多等 2 s）后 `gate.release()`（`:2952`）。**导出不在 GLOBAL 锁内**；超时后可能「锁已释放、后台仍在写」。审查 RV-08 的前提逐字成立。 | **成立** |

**附**：`src/utils/atomic-write.ts:80` `SymlinkPolicy = 'follow' | 'reject'`、`:93-94` 默认 `'follow'`——RV-06「仓库内已有能力却未用」的前提成立；`restore.ts:43` 确实用 `atomicCopyFile`，未传策略。

### 2.5 核-5 文档链

| 文件 | 大小 | 提交 |
|---|---|---|
| `architecture-invariants-audit.md` | 80,335 B | `e0828431`（基线 `5f56393a`） |
| `p0-remediation-plan.md` | 59,210 B（14 章） | `7aae203e` |
| `p0-remediation-plan-review.md` | 43,058 B（15 章 / 12 findings） | `e188d24a` |

迭代关系：审计（找 P0）→ 计划（定方案）→ 审查（否掉计划，7 条 P1）。**当前有效裁定 = 审查的「不可直接进入实施阶段」。**

### 2.6 核-6 测试基线（存在性，未执行）

`src/core/restore-target-symlink.test.ts`（224 行）用例：

- `B-1` 快照 relPath 用 `..` 越界 → 计划降级 `skip`，home 外零写入（`:114`）
- `B-2` 目标侧目录是链接（→ home 外）→ 计划期整笔拒绝（`:129`）
- `B-3` 目标文件本身是 symlink（→ home 外）→ 整笔拒绝，链接目标字节未变（`:153`）
- `B-3b` 目标 symlink 指向 home 内另一份文件 → 同样整笔拒绝（`:177`）
- `B-4` home 位于链接祖先之下（macOS `/var`、Windows junction）→ **不得误拒**（`:196`）

这五例是 Phase 1a 的「逐字等价」判据。本轮**未执行**（只读轮，`npm test` 不在范围），故记为**存在性 PASS / 绿否 NOT VERIFIED**。

### 2.7 核-7 回滚点

`node ~/.dsh/scripts/git-checkpoint.mjs snapshot "Phase0 基线复核文档落盘前"` →
`refs/agent-checkpoints/20261205-012852-Phase0`，1929 文件，工作区/暂存区未受影响。回滚：`node git-checkpoint.mjs restore refs/agent-checkpoints/20261205-012852-Phase0 --apply`（默认只预览）。

## 3. 与审查的三处口径对齐（不改审查，只登记）

| # | 审查结论 | 本轮复核 | 处置 |
|---|---|---|---|
| 1 | RV-02「`RECOVERED` 也 pin 是原审计漏项」 | 逐字成立（`journal.ts:604` 只跳过 `COMMITTED`，`:72` 允许 `COMMITTED→RECOVERED`） | 进 Phase 2 前置，属**计划缺项**，不是新 P0 |
| 2 | A5「门面桩缺 `lstat`/`realpath` 会红全部导入测试」 | 未验证（`adapters/test-helpers.ts` 桩能力本轮未读透） | 归 Phase 1b 前置，标 UNVERIFIED |
| 3 | §10 五处矛盾 | C1/C2/C3/C4/C5 五条均可在计划文本内定位 | 见 §5 |

## 4. 阻断项：7 条 P1 的分阶段前置表

审查的 7 条 P1 不是同一类东西——它们的**阻塞对象**分属不同阶段。下表是本轮给出的前置归属（裁定权在用户，见 §6）：

| RV | 一句话 | 不变量 | 阻塞哪个阶段 | 需要什么裁决 |
|---|---|---|---|---|
| **RV-01** | `NEEDS_ATTENTION` 会**永久 pin** 快照且无归档闭环 → 「不再误删」变「永不删」 | INV-RESTORE-007 副作用 / INV-BACKUP-004 | **Phase 2** 开工前 | Q12（解决后是否立即释放 / 时效豁免 / 永久保留） |
| **RV-02** | `RECOVERED` 也 pin 快照 → 每次崩溃恢复都永久占一份 | INV-BACKUP-004 | **Phase 2** 开工前 | Q13（`RECOVERED` 是否豁免） |
| **RV-03** | 判据表写 `ENOTDIR→拒绝`，与「行为逐字等价」冲突（源码 `:373` 是**放行**） | INV-FS-008 | **1b** 开工前；1a 只需把现状钉住 | Q14（收紧 / 保持放行） |
| **RV-04** | 判据表漏 `parent-unresolvable`（源码 `:376` 已返回该码，表里没这行） | INV-FS-008 | **1a 内顺带**（补表 + 补测试，零行为） | 无需裁决 |
| **RV-05** | 同一围栏两侧失败粒度不同（恢复整单拒绝 vs 导入逐项失败），计划未裁决 | INV-FS-008 / 009 | **1b** 开工前 | Q15（计划期整包阻断 / 逐项失败） |
| **RV-06** | 「TOCTOU 只能缩窗」低估了仓库已有 `symlink:'reject'`；核心写路径仍 `follow` | INV-FS-008/009/010 | **1b** 开工前 | 无需产品裁决（技术决策），需改写入原语 |
| **RV-07** | D15 只覆盖路径围栏，未覆盖 GUI `pluginFiles` 零敏感名过滤（实测 0 命中） | INV-COLLECTION-004 邻域 | **Phase 3** 开工前 | Q17（是否接入同源黑名单） |

**三张「会让实施结果与计划宣称效果不一致」的牌**（审查 §1 自述）：**RV-01、RV-02、RV-03**。三者共性是「修完之后风险平移而非下降」：错误删除 → 磁盘单调增长（RV-01/02）；路径安全 → 判据表与实现二选一必违（RV-03）。

## 5. 本轮新增发现：审查自身一处矛盾（C6）

| 位置 | 原文 |
|---|---|
| 审查 **§12** Phase 1a 行 | 「依赖：判据表裁决（**Q14**）」——即 1a 只依赖一件事 |
| 审查 **§15.2** 最终裁定 | 「条件：**修完 RV-01…RV-07 七条 P1**、并解决 §10 的 5 处矛盾后，可进入 Phase 1a」 |

两处对「进 1a 的门」给出不同答案：**§12 只要求 Q14，§15.2 要求 7 条 + 5 矛盾全清**。这不是笔误级差异——按 §15.2，Phase 2/3/4 的设计决策会前置成 1a 的开工条件；按 §12，1a 是零行为抽离，本不该等 Phase 2 的闭环设计。

**本轮不替审查选边**，把两条读法并列交裁决（§6 方案甲/乙）。

## 6. Phase 0 出口判定

**Phase 0 已完成**（七项见 §1）。**是否可进 Phase 1a 取决于对 §5 的裁决**，两种读法给两条路径：

- **方案甲（严格按 §15.2 字面）**：7 条 P1 + 5 处矛盾全部修完再开 1a。代价 = 5 个产品问题（Q12/Q13/Q14/Q15/Q17）先答完，Phase 2/3/4 的设计先落定，1a 才能开工。
- **方案乙（按 §12 的分阶段前置）**：1a 只前置「RV-04（顺带）+ RV-09（拆 1a/1b）+ RV-12（数字对账）+ Q14 标为待裁决且 1a 不裁决」；RV-01/02 → Phase 2 前，RV-03/05/06 → 1b 前，RV-07 → Phase 3 前。

**两条路径都不接受「边做边想」**：区别只在「哪些决策必须先于哪一步」，不在「要不要先裁决」。

## 7. UNVERIFIED（不视为通过）

| 项 | 原因 |
|---|---|
| 任务书 §3 七项原文 | 原文未随附、不在仓内（§0） |
| 五份测试文件当前是否绿 | 只读轮不跑 `npm test`（AGENTS.md 验证顺序留给各阶段） |
| `adapters/test-helpers.ts` 门面桩是否具备 `lstat`/`realpath` | 未读透，A5 影响面无法本轮量化 |
| `RECOVERED` 在生产路径的实际写入频率 | 需真崩溃 + reconcile 实测（同审查 §15.3） |
| Windows junction / macOS `/var` 用例是否在 CI | 见审查 T7；本轮只确认用例代码存在（B-4），未确认 CI 平台矩阵 |
