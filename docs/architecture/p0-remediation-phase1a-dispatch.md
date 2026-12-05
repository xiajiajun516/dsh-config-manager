# P0 整改 · Phase 1a 派工方案（文件系统安全判定函数抽离，零行为）

> **前置**：`docs/architecture/p0-remediation-preflight-2026-12-05.md`（基线七项已核，四条 P0 前提成立）。
> **上位裁定**：`p0-remediation-plan-review.md` RV-09 要求把 Phase 1 拆成 **1a（抽离，零行为）** 与 **1b（接入，行为变化）**；本文件只覆盖 1a。
> **本阶段不许**：改行为、改判据、加围栏接线、动 i18n、动 `src/adapters/**`、动 `src/sync/v2/**`。
> **回滚边界**：两个提交，`git revert <c2>` 即可单独回退「改 import」，回到当前自包含实现。

## 1. 阶段定义（1a 与 1b 的分界）

| 阶段 | 做什么 | 行为变化 | 阻塞依赖 |
|---|---|---|---|
| **1a（本方案）** | 把恢复侧的目标安全判定函数**原样**搬到 `src/utils/target-safety.ts`，`restore.ts` 改为 import | **零**（逐字等价） | RV-04 补表、RV-09 拆分、RV-12 数字对账；Q14 只需挂"待裁决"标记 |
| 1b（不在本方案） | 判定接入 `writeThroughFacade` / 导入写点、写入原语改 `symlink:'reject'`、门面桩补能力、i18n 拒写文案 | 有（新增拒绝路径） | Q14、Q15、RV-05、RV-06、A5 门面桩方案 |

## 2. 抽取面（精确到行，缺一行都不算等价）

从 `src/core/restore.ts`（`e188d24a`）搬出：

| 符号 | 现位置 | 新位置 | 可见性变化 |
|---|---|---|---|
| `realpathOrNull` | `:314` | `utils/target-safety.ts` | 保持私有 |
| `foldPathKey` | `:323` | 同上 | 保持私有 |
| `projectedParentReal` | `:338-354`（`createTargetSafetyChecker` 内闭包） | 同上，仍在闭包内 | 不变 |
| `createTargetSafetyChecker` | `:333-380` | 同上 | 私有 → **导出**（供 `restore.ts` 引用） |

**留在原地不动**：`WRITE_TARGET_KINDS`（`:383-385`）、`assertPlanTargetsSafe`（`:391-403`，含 `msg('restore.pathEscape')` 与整单抛错语义）、字符串层判定（`:259`/`:279`）、`restore.ts:43` 的 `atomicCopyFile` 调用。

**抽取后的依赖面**（必须只有这些）：`node:fs`（`fssync`）、`node:path`、`./paths.ts` 的 `isPathInside`。**不得出现任何 `../core/*` 引用**——否则 `utils/` 反向依赖 `core/`，正是审查 A1 点名的环。

**五条不可越的细节**：

1. `ancestorCache`（`:335`）必须留在 `createTargetSafetyChecker` **闭包内**。提升为模块级会让不同 `homeDir` 的实例共用缓存 → 跨 home 误判。
2. `ENOTDIR` 保持**现状放行**（`:372-373` 原样搬，连同注释）。判据表写的是"拒绝"，但那是 1b 才能改的行为；1a 只钉住现状。
3. `:371` 注释里的 `docs/evidence/recovery-console.md` 指针随代码搬；注释内若含 `restore.ts:` 行号自指，**文本原样**（行号失效归 Phase 5 文档批，不在 1a 改）。
4. 不新增任何 `export` 除 `createTargetSafetyChecker` 之外的东西（不导出 `projectedParentReal`，避免 1b 绕过门面直接调）。
5. 不改 import 顺序、不整理 `restore.ts` 其他行、不动格式。

## 3. 人（2 名）

| 代号 | 名字 | 职责 | 写集（精确到文件） |
|---|---|---|---|
| **A** | `围栏抽离` | 先写测试 → 建新模块 → 搬函数 → 改 `restore.ts` 为 import → 自测 | `src/utils/target-safety.ts`（新建）<br>`src/utils/target-safety.test.ts`（新建）<br>`src/core/restore.ts`（**仅**删 `:314-380` + 加 1 行 import 与符号引入） |
| **B** | `仅移动审计` | 独立复核「是否只移动了代码」：逐字等价判据、提交面判据、全绿复跑 | **∅**（只读全仓；结论只在群里回报，不改任何文件） |

**作用域两两不重叠的证明**：

- A 的写集 = 3 个文件；B 的写集 = ∅。交集为空。
- B 不产出文件，故 A 不可能读到 B 的产物、B 也不可能与 A 争同一路径。
- 若 B 发现缺陷：**回报给 A，由 A 改**。B 手上有 `git show` / `node --test` 的只读权限，不动工作区。
- 交叉禁令：A 不得改 `src/adapters/**`、`src/routes/**`、`src/cli/**`、`src/sync/v2/**`、i18n 字典、`docs/`；B 不得改任何文件。

**为什么不是 3 人**：搬运量约 70 行 + 1 行 import。把「写测试」与「搬代码」再拆给两人，会产生「测试对尚不存在的模块」的时序耦合与两次上下文交接成本，收益为负。**1b 才是需要 3~4 人的地方**（7 个写口 + 门面桩 + 写入原语 + i18n，且有 4 个真实有界作用域）。

## 4. 顺序（测试先于生产，逐项可勾）

1. A 建 `src/utils/target-safety.test.ts`，对**尚不存在**的模块 `../../src/utils/target-safety.ts` 写断言 → 记录红（存在性红，口径见 §7）。
2. A 建 `src/utils/target-safety.ts`，搬运 §2 四符号 → 单测转绿。
3. A 改 `src/core/restore.ts`：删 `:314-380`，加 `import { createTargetSafetyChecker } from '../utils/target-safety.ts';` → 跑 V2。
4. B 独立复核 V1/V3/V4/V5，并与 A 的结论逐项对照（不一致即为冲突，停）。
5. 分两个提交（顺序不可颠倒，回滚粒度依赖它）：
   - `c1`：仅 `target-safety.ts` + `target-safety.test.ts`（新模块，**无人引用**）
   - `c2`：仅 `restore.ts`（删 + import）

## 5. 验收判据（可执行，逐条给命令）

| # | 判据 | 命令 / 方法 | 通过标准 |
|---|---|---|---|
| **V1a** | 代码逐字等价（RV-09 的「仅移动代码」判据） | `git show 0ae2f80f:src/core/restore.ts` 取 `:314-380`，与 `target-safety.ts` 代码段逐行比 | **0 差异**，唯一允许差异 = `createTargetSafetyChecker` 前多 `export` 前缀 |
| **V1b** | 注释完整性（专抓「代码搬了、文档留在原地」） | anchor `289-313` 的每行注释文本在 `target-safety.ts` 中逐行存在；`restore.ts` 中零残留 | 两个方向都 0 缺失 |
| **V2** | 恢复侧行为回归 | `node --test src/core/restore-target-symlink.test.ts tests/core/restore.test.ts`（**先 `Test-Path` 两个路径**） | B-1/B-2/B-3/B-3b/B-4 + R-01..R-09 + R-ghost-unreadable **全绿** |
| **V3** | 判定函数单测 | `node --test src/utils/target-safety.test.ts` | 5 个返回码逐一覆盖 + home 不存在投影 + `ENOTDIR` 现状 |
| **V4** | 未接入 | 见 §6 三道判据 | 三道全过 |
| **V5** | 类型 | `npm run typecheck` | 0 错 |
| **V6** | 零文案 | `node --test tests/i18n-hardcoded-guard.test.ts` | 0 命中 |
| **V7** | 治理护栏 | `npm run check:all` | 0 违规 |

V3 的六个必测点（对应 `restore.ts:364-379` 的**全部**返回值，含审查 RV-04 点名的漏项）：

| 输入形态 | 期望返回 | 证据行 |
|---|---|---|
| 目标在 home 内、自身非链接 | `null`（允许） | `:366` 不命中 → `:378` |
| 目标自身是 symlink（含指向 home 内） | `'target-symlink'` | `:366` |
| `lstat` 抛 `EACCES` 等非 `ENOENT`/`ENOTDIR` | `'target-unreadable'` | `:373` |
| `lstat` 抛 `ENOTDIR` | **`null`（现状放行，标 `// 待 Q14`）** | `:373` 现状 |
| 父级投影解析不出（上溯到根仍不可解析） | `'parent-unresolvable'` | `:376` |
| 父级真实落点在 home 外 | `'parent-escape'` | `:377` |
| home 自身不存在 | 走「最近存在祖先 + 剩余段」，合法目标返回 `null` | `:362` |
| macOS `/var → /private/var`、Windows junction | 不误判 `parent-escape` | B-4 同法 |

## 6. 「抽离但不接入」的边界怎么守住（三道，全可复核）

1. **文件面**：`git show --stat c1 c2` 只含 3 个文件；`restore.ts` 的 diff 只允许「删 `:314-380` + 加 import」两处，**其他行零变化**。
2. **引用面**：`git grep -n "target-safety" -- src/adapters src/routes src/cli src/core/phase3-host.ts` = **0 命中**；`git grep -n "createTargetSafetyChecker" -- src/` 只允许 3 行（新模块定义、`restore.ts` import、`restore.ts` 调用 `:392`）。
3. **行为面**：V1 逐字等价 + V2 全绿 = 恢复侧未变；导入侧零改动（写集不含任何 adapter）= 未接入。

**为什么不写成常驻守卫测试**：守卫断言「adapters 不得引用 target-safety」在 1b 必然为假，加进去就是「加了又删」的一轮改动。1a 用一次性 git 判据；常驻化留 Phase 5 与前三次接入一起做。

## 7. 基线红测的诚实口径（审查 T9 的缺口，本阶段先立规矩）

1a 的 `target-safety.test.ts` 在 `HEAD` 上必然红，但那是**存在性红**（模块不存在，import 直接失败），**不是判据红**。

- 允许写：「新测试在基线上失败，原因是模块尚未抽出」。
- **不许写**：「已验证该测试能捕获缺陷」。真正的判据红证在 1b：越界写用例必须先在基线上红、接入后转绿。
- 反向验证的可操作方法按审查第 13 节：把测试文件临时拷到基线工作树执行，记录退出码，**不留副本在基线树**。

## 8. 停止条件（1a 专用，命中即停）

1. 13 个 P0 相关文件中任一出现非本团队提交（§2.2 drift 判据失效）。
2. `restore.ts` 抽取区段外出现任何改动（含顺手整理 import 顺序、改注释、改格式）。
3. V1 逐字等价出现**非注释**差异。
4. B-1..B-4 / R-07/R-08/R-ghost-unreadable 任一红且原因未查明。
5. 实施时发现 `realpathOrNull` / `foldPathKey` 在 `:314-380` 之外还有调用点（本轮 grep 仅 5 处，全在区段内）。
6. 发现 `src/sync/v2/**` 需要一起改（说明抽取面选错）。

## 9. 交给用户先定的一件事（不阻塞 1a，阻塞 1b）

**Q14：`ENOTDIR` 收紧为拒绝，还是保持与恢复侧一致的放行？**

1a 的做法：现状放行 + 测试里钉死 + 注释标「待 Q14」。无论用户选哪个，1a 的产物都不用改；1b 才知道往哪个方向改判据和测试期望。

## 10. 派工 brief 原文（照抄进 A / B 的成员 brief，不得改口径）

### 10.1 任务书 §4（Phase 1A）七种情形 → 本文档落点

| 任务书 §4 要求 | 本方案落点 | 备注 |
|---|---|---|
| 正常 home 内路径 | §5 V3 第 1 行 | 返回 `null` |
| symlink | §5 V3 第 2 行 | `target-symlink` |
| Windows junction | §5 V3 第 6 行 + B-4 | 解析后仍在 home 内 → 允许；越界 → `parent-escape` |
| 父目录越界 | §5 V3 第 6 行 | `parent-escape` |
| `ENOENT` | §5 V3 第 4 行 | **允许**（放行） |
| `EACCES` | §5 V3 第 3 行 | `target-unreadable` |
| `realpath` 失败 | §5 V3 第 5 行 | `parent-unresolvable` |
| 「首次创建条件」 | **归调用侧（1b）** | 1a 的判定函数只回答「路径安全否」，不判断「是否首次导入」——该条件在调用点表达，是 1b 的活 |
| 「不得仅凭字符串前缀」 | 现状已合规 | `assertPlanTargetsSafe:396` 是字符串**快筛**，`:397` 的 `check()` 再走 realpath 投影兜底；1a 只搬不改 |

### 10.2 给 A（`围栏抽离`）的 brief —— 以下为原文，逐条不可删改

```text
角色：Phase 1a 实施者。只做「把判定函数原样搬出」，不做任何行为变化。

仓库：D:\Projects\personal\dsh-config-manager，基线 c74ba0aa，分支 main。
先读：docs/architecture/p0-remediation-phase1a-dispatch.md（本方案）+ 任务书 §4。
禁止：改行为 / 改判据 / 动 i18n / 动 src/adapters/** / 动 src/routes/** / 动 src/cli/**
      / 动 src/sync/v2/** / 改测试期望 / 顺手整理 import 顺序或格式。

写集（超出即停）：src/utils/target-safety.ts（新建）
                  src/utils/target-safety.test.ts（新建）
                  src/core/restore.ts（仅删 314-380 + 加 1 行 import）

抽取面：realpathOrNull(:314)、foldPathKey(:323)、projectedParentReal(:338-354)、
        createTargetSafetyChecker(:333-380)。只导出 createTargetSafetyChecker。
原地不动：WRITE_TARGET_KINDS(:383)、assertPlanTargetsSafe(:391-403)、:259/:279 字符串层。
依赖面只允许：node:fs / node:path / ./paths.ts 的 isPathInside。不得出现 ../core/*。
ancestorCache(:335) 必须留在闭包内，不得提升为模块级。
ENOTDIR 保持现状放行（:372-373 原样搬），不得收紧——那是 1b 的行为变更。

顺序：1) 先写 target-safety.test.ts（对尚不存在的模块）并记录红；
      2) 建 target-safety.ts，搬函数，单测转绿；
      3) 改 restore.ts 为 import，跑 V2；
      4) 交 B 复核；
      5) 分两个提交：c1 = 新模块 + 新测试；c2 = restore.ts。

基线红测的诚实口径（原文，不得改写）：
  1a 的 target-safety.test.ts 在 HEAD 上必然红，但那是**存在性红**（模块不存在，
  import 直接失败），**不是判据红**。
  - 允许写：「新测试在基线上失败，原因是模块尚未抽出」。
  - 不许写：「已验证该测试能捕获缺陷」。真正的判据红证在 1b：越界写用例必须先在
    基线上红、接入后转绿。
  - 反向验证的可操作方法：把测试文件临时拷到基线工作树执行，记录退出码，
    **不留副本在基线树**。

停：写集外文件被改 / V1 逐字等价出现非注释差异 / B-1..B-4 或 R-07/R-08/
    R-ghost-unreadable 任一红且原因未查明 / 发现 realpathOrNull 或 foldPathKey
    在 :314-380 之外还有调用点 / 发现需要动 src/sync/v2/**。
```

### 10.3 给 B（`仅移动审计`）的 brief —— 以下为原文

```text
角色：Phase 1a 独立验证者。**只读**，不改任何文件，不产出文件。
仓库同上，基线 c74ba0aa。读：本方案 §5（验收）与 §6（边界）。

要交的四件（每件给命令 + 输出片段，不写「已确认」四个字了事）：
  V1 逐字等价：git show <base>:src/core/restore.ts 取 314-380，与
     src/utils/target-safety.ts 归一化后 diff，报差异行数（须 0）。
  V4 未接入：git grep -n "target-safety" -- src/adapters src/routes src/cli
     src/core/phase3-host.ts（须 0 命中）；
     git grep -n "createTargetSafetyChecker" -- src/（须恰 3 行：定义 / import / :392 调用）。
  V2 回归：node --test src/core/restore-target-symlink.test.ts src/core/restore.test.ts
     （报用例数与绿数，逐个 B-1/B-2/B-3/B-3b/B-4）。
  V5/V6：npm run typecheck（0 错）、node --test tests/i18n-hardcoded-guard.test.ts（0 命中）。

约束：发现缺陷回报给 A，由 A 改；B 不动手。不得复述 A 的结论作为自己的证据。
```
