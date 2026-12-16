# P0 整改 · Phase 1b 派工方案（写点三批 + 必测清单）

> **覆盖面依据**：`p0-remediation-ledger.md` §10（对账权威清单）。**不引用**计划 §4.1 的「8 adapter / 13 写点 / 7 分区」——见 §0.2。
> **必测依据**：本文 §3；基线红证来自 `移动审计` 的真实执行（真 symlink / 真 junction / 真外部文件）。
> **前置裁定**：Q14 = `ENOTDIR` 收紧（fail-closed）；Q15 = 计划期阻断，但**先例实测为「该项 failed、其余照写」**（A′，见台账 §12.2），不是整包拒绝。

## 0. 开工前必须写进每份 brief 的口径

### 0.1 主修与补丁

**主修 = 父级 realpath 投影**（1a 搬出的 `projectedParentReal`）。
**`symlink:'reject'` 是补丁**：`resolveTarget` 只 lstat 最终目标，home 内某目录是 junction 时目标本身不是链接，`reject` 照放行。只上 `reject` 等于没修。

### 0.2 被推翻的五条（逐条写，不许只写「以台账为准」）

| # | 被推翻的 | 正确值 |
|---|---|---|
| 1 | 计划 §4.1「8 adapter」 | 8 个子类 → **9 个分区 id**（`plugin-data` 提供 2 个） |
| 2 | 「13 处写点」 | **计划全文查无此串**；口径三选：14（`applyItem`）/ 8（门面 `writeFile`）/ 11（门面 8 + 裸 fs 3） |
| 3 | 「7 个分区」 | **9**（基类家族）或 **10**（全部文件类分区） |
| 4 | 「基类 + 6 子类」 | **基类 + 8 子类**（审查漏 `extras.ts:351`、`plugin-data.ts:190`） |
| 5 | `plan:152` 把 `settings` 算进受影响面 | `settings` 走 `settings.replace`，**永不经 `writeThroughFacade`**，那道围栏盖不到 |

### 0.3 三条「别以为盖住了」的

1. `extras` / `mcp` / `plugins`×4 / `plugin-files` 的独立写点——**只有收口成单一 `writeImportFile` 后才被 T1/T2 间接覆盖**，否则不覆盖。
2. `pluginData` / `pluginAssets` 的根是 **osHome**（`plugin-data.ts` 调 super 前把 `fs` 与 `osHomeDir` 一起换掉）。统一用 `ctx.target.homeDir` 判会**假越界或假放行**，需单独一条 `withOsHome()` 用例。
3. **plan→apply 之间的真 TOCTOU（已指派，不是可选项）**：T2 直调 `applyItem` 能红，但那是绕过引擎的红。引擎路径上的真实注入点是「`Create` 计划生成后、写入前把目标换成 symlink」。**由 W3 在波 2 实现为 T4，与 T1–T3 同一测试文件**（见 §2.4）。RV-06 的「执行前复查」靠它证。

### 0.4 Q15 的决策依据（写进 brief，别写成「照谁的话」）

用户选的「计划期阻断」，四个字描述的是**时点**（计划期），不是**范围**（整包）。SEC-05 的语义实测是「计划期判定 + 该项 `failed` + 其余照写」。**A′ 是唯一同时满足「计划期」与「不新造语义」的实现**；要整包拒绝才是新语义，需再裁一次。

### 0.5 UI 文案是硬要求，不是建议

1b 交付时，导入侧越界的报告必须能在界面上读出「**N 项失败、其余 M 项已写入**」，不能只给一个总数；恢复侧保持「一步不动」。两侧差异**有意为之**，不是遗漏。

理由：用户看到「10 项里 1 项失败」若以为整包没写，会去手工回滚，反而把已写的 9 项弄坏。

## 1. 波次、人数、文件作用域（两两不重叠）

**按文件分人，不按批分人**：批 1 与批 2 物理上同在 `src/adapters/file-collection.ts`，分成两个人必冲突。

### 波 1（并行 2 人，其余人都等这一波）

| 代号 | 名字 | 职责 | 写集 |
|---|---|---|---|
| **W1** | `判定收紧` | Q14：`ENOTDIR` 判拒绝；确认 `ancestorCache` 仍留闭包；改对应单测断言 | `src/utils/target-safety.ts`、`src/utils/target-safety.test.ts` |
| **W2** | `错误码` | 给 `reject` 抛的 `Error` 挂可分类 `code`；补一条断言 `err.code` 的单测 | `src/utils/atomic-write.ts`、`src/utils/atomic-write.test.ts` |

W1 的连带：改共用函数会**同时改变恢复侧行为**，必须重跑 `src/core/restore-target-symlink.test.ts` 与 `tests/core/restore.test.ts`；B-4 若变红要说明原因、补断言，**不许直接改期望**。

### 波 2（并行 3 人，依赖波 1 合并）

| 代号 | 名字 | 职责 | 写集 |
|---|---|---|---|
| **W3** | `写点核心` | 收口 `writeImportFile`（带分区的根）+ 批 2 的裸 fs 三处 + **新建必测 T1/T2/T3/T4** | `src/adapters/file-collection.ts`、tests/host/import-write-fence.test.ts（新建） |
| **W4** | `写点外围` | 8 处门面写点里除基类之外的 7 处改调 W3 的收口 | `src/adapters/extras.ts`、`src/adapters/plugin-files.ts`、`src/adapters/mcp.ts`、`src/adapters/plugins.ts` |
| **W5** | `计划期阻断` | `analyzeImport` / `createImportPlan` 跑围栏，越界项标 `kind='Error'` / `severity='error'`；i18n 一条拒绝文案 | `src/core/analyzer.ts`、i18n 字典（**独占**） |

W4 与 W5 的文件面与 W3 零交集；但 W4 依赖 W3 先定 `writeImportFile` 的签名 → **W3 先提交签名骨架，W4 再动**（批间唯一硬依赖）。i18n 字典由 W5 独占，W3/W4 不得自行加键，需要文案向 W5 提。

### 波 3（1 人）

| 代号 | 名字 | 职责 | 写集 |
|---|---|---|---|
| **W6** | `批 3 判定` | 判 `settings.ts` / `credentials.ts` / patch 门面**在不在 INV-FS-008 面内**；不在就出排除理由，在就出改动方案 | 先只读；确认后再给写集 |

批 3 大概率是**零代码**：`settings` 走 `settings.replace`（不是 fs 写），`credentials` 是禁区。这一批的产出重点是**书面排除理由**，进台账。

## 2. 必测清单（3 条必写，缺一条 1b 不算过）

**测试文件必须是** tests/host/import-write-fence.test.ts（1b 新建），不能放进现有 6 个 `mkdtemp` 文件里——实测那 6 个的写目标全是 `MemFs` 内存 Map，围栏在上面恒放行，加用例等于加个永绿断言。

夹具骨架（照 `tests/host/fs-exists-port-semantics.test.ts` 的现成写法）：

```text
mkdtemp → home/ + outside/
fs.symlink(outside, home/skills, 'junction')   // POSIX 用 'dir'，失败 t.skip
const ctx = makeContext('win32', home)
ctx.fs = new DshFileSystemFacade(home) as unknown as typeof ctx.fs   // 换成真实门面
```

**每条用例开头必须有一条看门断言**，防止退化成假绿：

```ts
assert.ok(ctx.fs instanceof DshFileSystemFacade, '本用例必须跑真实门面，MemFs 下围栏恒放行');
```

**第二重证据（缺了第一条仍可能被伪造）**：断言只判 **outside 目录的真实文件系统状态**（`existsSync` / `readFileSync`）。MemFs 里根本没有 outside 这个概念，所以这条在桩环境下无法伪造——它是「确实绕开了桩」的独立证据，不是同一件事的重复。

### T1 目录链接（junction）⇒ 计划项被拒，home 外零写入

| 项 | 内容 |
|---|---|
| 覆盖 | 批 1 的 8 处门面写点（收口后一次覆盖）+ 主修「父级 realpath 投影」 |
| 断言 | `assert.equal(r.ok, false, '越界目标必须被拒')`；`assert.equal(existsSync(outside/a.md), false)` |
| **基线实测** | `plan_kind=Create`、`apply ok=true`、`outside/a.md exists=true`、内容 `PWNED-BY-IMPORT` |
| 判据红 | 模块与分支都真执行（`Create` + `applyItem` 返 `ok:true`），红的是「写穿发生了」这个判据本身，不是 B7 那种 import 失败 |

### T2 目标文件本身是 symlink ⇒ 拒绝，链接目标字节不变

| 项 | 内容 |
|---|---|
| 覆盖 | 同批 1，但走 `atomicWriteFile` 的 follow 分支 |
| 断言 | `assert.equal(readFileSync(victim,'utf8'), 'ORIGINAL')`；`assert.ok(lstatSync(link).isSymbolicLink())` |
| **基线实测** | 计划项是 `Conflict`（因为 `readFile` 顺链接读到 victim 内容，与包内 hash 不同）→ `apply ok=true`、`victim_after='REWRITTEN-VIA-LINK'`、链接结构不变 |
| **必须注意** | 引擎不为 `Conflict` 项调 `applyItem`，所以 T2 走 `executeImportPlan` 会**被"不写"挡成假绿**。**必须直接调 `adapter.applyItem`**（照 `src/adapters/external-entries.test.ts:144` 的写法），或改成真 TOCTOU（`Create` 计划生成后再换目标） |

### T3 大条目裸 fs 分支（`file-collection.ts:731/737/738`）同样被拒

| 项 | 内容 |
|---|---|
| 覆盖 | 批 2 的 3 处（不经 atomic primitive、无 fsync、无策略） |
| 断言 | `assert.equal(existsSync(outside/c.bin), false)` |
| **基线实测** | `EXTERNAL_ENTRY_THRESHOLD=67108864`、`plan_kind=Create`、`apply ok=true`、`outside/c.bin exists=true` |
| **关键前提** | home 必须**真存在**，否则 `file-collection.ts:728` 的 `existsSync(root)` 恒 false、整条分支被跳过——这正是现有 `external-entries.test.ts` 走不进去的原因 |

### 2.4 T4 plan→apply 之间的真 TOCTOU（W3，与 T1–T3 同文件）

| 项 | 内容 |
|---|---|
| 覆盖 | RV-06 的「**执行前复查**」（`§3.2.1` 判据表最后一行：判定后、写入前目标被替换 → 同一调用内再判一次） |
| 注入序列 | ① 真 home、无链接 → `analyzeImport` 得到 **`Create`** 项；② **在 apply 之前**把 `home/skills` 换成指向 `outside` 的 junction（或把目标文件换成 symlink）；③ 再调写入 |
| 断言 | 写入必须被拒（`ok === false` 或该项 `failed`），且 `outside/` 零新文件、链接目标字节不变 |
| 基线红形态 | **基线上这个窗口是敞开的**（计划期判过、写入时不复查）⇒ 新用例在基线上必须**实际写出 `PWNED` 内容才算真红**。不出现写穿 = 用例没打进窗口，那是用例的错，不是「已通过」。首次跑必须记录真实输出，不得冒充已验证 |
| **禁止的冒充写法** | 不许用「直调 `applyItem` + 预先存在的 symlink」代替——那是 T2，会因 `Conflict` 项被引擎跳过而假绿。T4 必须是「**计划生成后、写入前**」这个窗口 |
| 注意 | 不能用 `executeImportPlan` 的「计划里已有 Error 就跳过」来假装红：那样测的是 Q15 的计划期阻断，不是 T4 要证的写入期复查。T4 必须让计划项在**计划期是合法的 `Create`**，只在写入前一刻换成链接 |

## 3. 基线必须先红的有哪些

| 用例 | 红线 | 现状 |
|---|---|---|
| T1 | `r.ok === false` / outside 无文件 | 实测红（`ok=true` + 文件出现） |
| T2 | `victim` 字节不变 | 实测红（`REWRITTEN-VIA-LINK`） |
| T3 | outside 无 `c.bin` | 实测红（文件出现） |
| T4 plan→apply TOCTOU | 换链接后写入失败、outside 零新文件 | **未实测**（机制同 T1，预期红；1b 首次跑记录真实输出，不冒充已验证） |
| `target-safety.test.ts` 的 ENOTDIR 用例 | 断言从 `null` 改 `'target-unreadable'` | 改完在**未改实现**时应红（当前实现仍放行）→ 这是 Q14 的判据红 |

**不许拿「存在性红」充数**（模块不存在导致 import 失败不算）。

## 4. `reject` 的错误码

- **给 `Error` 挂 `code = 'SYMLINK_REJECTED'`**（自定义值，不占用 errno 名；`errnoCodeOf` 只读 `.code`，任意字符串可读）。
- **不用 `ELOOP`**：它是「符号链接层数过多」的 errno，语义不同，占用会让日志与排查走偏。
- **理由要写对**：实测全仓**没有任何调用方按 `code` 分支**（`file-collection.ts:768-779` 只做 retryable 特判，`undefined` 直接不命中；`analyzer.ts:1368-1386` 与 `restore.ts:1025-1030` 都只消费 `.message`）。所以加 `code` 的目的**不是「接不住会吞错」**，而是**给用户一个结构化分类**——现状下拒绝会退化成一句「操作失败」，用户无从判断该改包还是该改盘。

## 5. 停止条件（1b 专用）

1. 13 个 P0 文件中任一出现非本团队提交（开工前重跑 `git log 5f56393a..HEAD -- <13 文件>`）。
2. 两条以上员工写集重叠（尤其 `file-collection.ts`）。
3. T1/T2/T3 任一在**未改实现**的基线上不红 → 说明用例没打到判据，停下重设计。
4. T2 走 `executeImportPlan` 得到绿 → 已知假绿，停下改直调 `applyItem`。
5. W1 改共用判定函数后 `B-1..B-4` 变红 → **立即停，把 diff 报 Chief 判**（是「决策变更该改期望」还是「真破坏」），**不许自己判完往下走**；同时抄队长。
6. 发现需要动 `src/sync/v2/**`。
7. 需要新增第二套锁或改 `withMutationGate` 语义。

## 6. 回滚

每波独立提交、独立可回滚：

- W1：`git revert` 后恢复侧回到 ENOTDIR 放行（与 1a 一致）
- W2：`git revert` 后 `reject` 回到无 `code`（行为不变，只是分类丢失）
- W3：`git revert` 后导入侧回到无围栏（批 2 裸 fs 分支一并回退）
- W4：`git revert` 后外围 7 处回到各自直写（**依赖 W3 的收口仍存在才可单独回退**）
- W5：`git revert` 后计划期不再标 `Error`（回到逐项执行时才发现）
