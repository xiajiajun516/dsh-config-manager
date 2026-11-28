# 削减真实复杂度债务（不改公开契约、不改架构）

Status: proposed (v2，红队 Round 1 后重写)
Date: 2026-11-28
Owner: lead（队长）
Slug: 2026-11-28-code-quality-debt

## 0. 基线（跳过即任务失败，结论只有两种）

- `npm run typecheck` → **exit 0**，无诊断输出（2026-11-28 02:06 实测，约 11.7 s）。
- `npm test` → **exit 0**，`ℹ tests 6655 / pass 6651 / fail 0 / skipped 4`，duration 269.6 s（02:19 整跑，日志 `.tmp/baseline-test.log`）。
- 结论：**基线全绿**。本轮以 `npm test` 整跑退出码为唯一判据。

### 工作区归属（`git status --porcelain`，实测 2026-11-28 02:47：**50 改 + 17 未跟踪**，共 67 行）

同树有**第二个会话**在持续产出（02:30 时是 40/12，02:47 已是 50/17），清单每十几分钟就变一次。因此本计划**不依赖穷举清单**，依赖两条机制：① 提交前 `git diff --cached --name-only` 必须逐字等于本轮白名单；② 每次提交后 `git show --stat HEAD` 复核文件清单。

`OTHERS`（只读，绝不 add / commit / 顺手修）—— 已改的 50 个里，与本轮相邻的主要是：

```
AGENTS.md  CHANGELOG.md  DEVELOPERS.md
docs/architecture/{README,client-dependencies,core}.md  docs/contracts/sync-channel-v1.md
src/client/common/routes.ts  src/client/run-store.ts
src/client/sync/{AutosyncCard,SyncChannelEntryCard,SyncPanel,SyncSettingsDialog}.tsx
src/client/sync/{SyncSettingsView,apply-skipped,history-model,sync-view}.{ts,test.ts}
src/core/types.ts  src/index.ts
src/routes/{index,kit,route-support,sync}.ts  src/routes/{route-support,sync}.test.ts
src/sync/{autosync-config,autosync-scheduler,risk,sync-engine}.{ts,test.ts}
tests/file-size-ratchet.test.ts  tests/route/{route-fence,route-parity}.test.ts
```

`??`（未跟踪，一律先当 `OTHERS`）—— 实测 17 个：4 份对方计划（`2026-11-28-import-executables-and-loading-persistence.{md,state.json}`、`2026-11-28-loading-audit.md`、`2026-11-28-sync-auto-apply-picker-and-partial-rollback.{md,state.json}`）、`src/client/in-flight.{ts,test.ts}`、`src/client/sync/{AutoApplyPickerDialog.tsx,sync-locales.test.ts}`、`src/core/executable-entries.{ts,test.ts}`、`src/sync/{auto-apply-sections,partial-apply}.{ts,test.ts}`、以及本计划的两份文件（唯一属 `MINE`）。

`MINE`：本文件与 `.state.json`，以及第 4 节各步写作用域内的文件。四个写作用域此刻实测全 clean（`git status --porcelain src/cli/index.ts src/cli/actions.ts src/cli/write-gates.ts src/ui/i18n.ts docs/known-issues/tech-debt.md` 无输出）。

**结论性前提（红队 RT-1/RT-2 驱动）**：`tests/file-size-ratchet.test.ts` 与 `src/sync/**`、`src/routes/sync.ts`、`src/client/**`、`src/index.ts`、`CHANGELOG.md` 全在他人手上 —— 本轮**不做**任何会让文件跨过 1400 行棘轮、或需要改棘轮表的搬迁（因此 tech-debt #25② 顺延，见 §3 D3）。

## 1. 背景与目标

可观察结果（三个都能用一条命令判定）：
1. `src/core/` 里 5 个「零测试引用」的小模块各有一份 `*.test.ts`，且断言钉的是拒绝/回落分支而非「等于自己」；
2. SAFE MODE 的判定在 CLI 侧**单一来源**：`rg -n "readSafeModeMarkerSync" src/cli/index.ts src/cli/actions.ts` 无匹配（改前两个文件共 4 行），CLI 侧只剩 `control-state.ts`（报事实）与 `write-gates.ts`（给判定）两条读取路径；
3. `src/ui/i18n.ts` 的 `as any` 与失效 `eslint-disable` 计数为 0。

## 2. 约束与非目标

硬约束：
- 不改公开契约（`docs/contracts/` 任何格式或行为）、不改 API 路径、不改 bundle 格式、不改 patch YAML 行为。
- 不新增运行时依赖（运行时只有 `js-yaml`）、不新增 devDependency。
- 不改 `AGENTS.md`（预算剩 41 B）；不碰 `docs/known-issues/known-limits.md` 的技术限制项。
- 不改 `tests/file-size-ratchet.test.ts`（属 OTHERS）。
- 只用本地 git，不 push；提交前 `git diff --cached --name-only` 必须逐字等于本轮白名单。

非目标（明确不做）：
- 不做纯风格整理；不改字典措辞、不合并两套字典。
- 不搬 `src/cli/index.ts` 的 reinstall 集群（理由见 D3）。
- 不重写 `src/routes/sync.ts` / `src/index.ts` 的巨型路由函数（文件属 OTHERS，且属 tech-debt #23 明确不做的「为数字搬移」）。
- 不实现 `src/migrations/v1-to-v2.ts:14` 的 schema-v2 改写。

## 3. 决策

**D1（选）：三项改动，各占一块互不重叠的写作用域，独立可回滚。** 自动驾驶门禁是 `npm run typecheck` + 定向 `node --test` + 全链 `npm test`。

备选「一次性清理全部 7 个信号命中」→ 否：§9 实测显示信号 5 的热点全在 OTHERS 文件（`src/routes/sync.ts:131` 1316 行、`src/index.ts:2021` 1224 行……），一次性动它们等于接管别人的在途工作。

**D2（选）：SAFE MODE 判定收成单一分类器，而不是「合并成一个大函数」。** 现状是**三处**手写同一个三分判定：`src/cli/index.ts:518` `checkSafeModeBlocked`（中英双语）、`src/cli/actions.ts:1348` `checkSafeModeBlockedLocal`（纯中文）、`src/cli/write-gates.ts:84-99` `checkWriteGates` 的前两道 gate（经 `readSafeMode`），三处都是「遍历候选根 → blocked / unknown → 拒」，只有文案不同。

方案：在 `src/cli/write-gates.ts`（宪章原文「门的判据必须唯一」）加

```ts
export type SafeModeClassification =
  | { state: 'no-roots' }
  | { state: 'clear' }
  | { state: 'blocked'; root: string }
  | { state: 'unknown'; root: string }
export function classifySafeMode(controlRoots: readonly string[]): SafeModeClassification
```

内部复用 `control-state.ts` 的 `readSafeMode()`，**三处调用点各自只保留自己的文案映射**（index 双语、actions 中文、write-gates 拒因码），路径一律由各自调用 `safeModeMarkerPath(root)` 现算 —— 这样一个判据、三种呈现，文案逐字不变。

- 抽象准入五问（ADR 0007 原文逐条）：①今天 ≥2 真实调用点 → **是**（`index.ts:831`、`actions.ts:1273`、`write-gates.ts:84`）；②多个实现独立演化 → **否**（三分判定永远只有一种语义）；③隔离真正不稳定的外部依赖 → 否；④已有模块负责 → **是**（`write-gates.ts` 宪章原文「门的判据必须唯一」）；⑤间接层小于它消掉的重复/耦合 → **是**（新增 1 个约 20 行分类器，消掉 `index.ts:518-533` 12 行 + `actions.ts:1348-1359` 12 行两份手写遍历，以及 `write-gates.ts:84-99` 的前两段 16 行）。
- 结论：④⑤成立且①成立 ⇒ 扩展既有模块（不新建文件、不新建层）。反例检查：如果某天出现第二种判定语义（例如「只告警不阻断」），本抽象会变成假共用——今天没有这个需求，不预留。
- 否决替代：**把三处文案也统一** → 否。blocked 分支三处措辞**各不相同**（终端双语长句 / 网页中文短句 / 结构化 `reason`），合并意味着让一端接受另一端的措辞，属行为变化。注意 unknown 分支 `write-gates.ts:96` 与 `actions.ts:1354` 当前**逐字相同**——相同也不合并：它们是两个消费方的独立呈现，今天同字不代表明天同命（前者要拼进 `reason` 给页面，后者要拼进重装结果）。

**D3（顺延）：`src/cli/index.ts` 的 reinstall 集群外提（tech-debt #25②）本轮不做。**

- 技术前置：文件降到 1400 行以下后**必须**从棘轮表 `CEILINGS` 删除条目（`tests/file-size-ratchet.test.ts` 的 F-02「已低于登记阈值，请从表中移除」），否则 F-02 红。
- **该前置此刻已解除**（红队 Round 3 实测，02:42）：对方会话已提交 `28f9446f`，`git status --porcelain tests/file-size-ratchet.test.ts` 为空、四个写作用域文件全 clean ⇒ 棘轮表不再属于 OTHERS。因此本轮**不把它写成硬阻塞**，只写成「可做但本轮未做（S2 优先：判定收窄比搬文件更小、更可证）」；落笔任一文件前必须先跑 `git status --porcelain tests/file-size-ratchet.test.ts`，为空即不得再引用「硬阻塞」作为理由。
- **不是**阻塞（红队 RT2-6 更正）：P0-11-07。门可以留在 `index.ts`（函数体不变 ⇒ 四条断言仍真），新模块只需把「门结果字符串」或 `checkSafeMode: (roots) => string | null` 作为依赖传入 —— 与 S2 同一手法。上一版把这条写成硬阻塞是对下一轮的误导。
- 否决替代：调高棘轮上限 → 否，那是把守卫改弱；改 P0-11-07 扫描面 → 否，本轮没有理由为一个可以顺延的搬迁去放宽安全守卫；本轮先按 S2 把判定收窄，等棘轮表回到自己手上再做搬迁。
- 处置：写进 §9 与报告「未验证/顺延」，并在 tech-debt #25② 追加一行「可做但本轮未做（S2 优先）：棘轮表 `CEILINGS` 需同步删条目；搬迁时先 `git status --porcelain tests/file-size-ratchet.test.ts` 确认它不在他人在途工作里」。**不**把 #25 整条结项（#25① 的 run-store timers 本就未做且文件在他人手上）。


**D4（选）：C1 只放在「零测试引用」的 5 个模块上。** 见 §9 信号 1 的 36/14 分层：36 个无同名 `.test.ts`，其中 **14 个没有任何测试文件 import 过**；5 个入选（纯函数、单一入口、写得出拒绝分支），另 9 个按类别排除（4 个子进程入口、1 个纯类型、1 个单常量、3 个经 analyzer 套件间接覆盖）。
- 否决替代：给 `src/core/types.ts`(1673) / `bundle-types.ts`(97) 加测试 → 否，纯声明无运行时可断言分支，测试只能写「类型没变」这种同义反复。

## 4. 执行计划

| # | 步骤 | 写作用域 | 依赖 | 预计 | 验收 |
|---|------|----------|------|------|------|
| S1 | 5 个零测试引用核心模块补测 | `src/core/{section-sanitize,conflict-decisions,path-mapping,access-mode,extras-import-hooks}.test.ts`（全新建） | — | 60m（草案） | §6 A1–A4 |
| S2 | SAFE MODE 三分判定单一化 | `src/cli/write-gates.ts`、`src/cli/index.ts`、`src/cli/actions.ts`、`src/cli/write-gates.test.ts`（新建） | — | 60m（草案） | §6 B1–B5 |
| S3 | `src/ui/i18n.ts` 去 `as any` + 删失效 eslint 注释 | `src/ui/i18n.ts` | — | 15m（草案） | §6 C1–C3 |
| S4 | 文档：tech-debt #25② 追加阻塞说明（不结项） | `docs/known-issues/tech-debt.md` | S2 | 10m（草案） | §6 D0–D2 |

写作用域互斥自检：S1（`src/core/*.test.ts`）／S2（`src/cli/*`）／S3（`src/ui/i18n.ts`）／S4（`docs/known-issues/tech-debt.md`）四者无交集；S4 只追加一行。

## 5. 资源与工具

- 命令：`npm run typecheck`、`npm run typecheck:tests`、`node --test <file…>`、`npm test`、`npm run build`。
- 环境：Node v24.13.0 / npm 11.19.0；`TEMP`/`TMP` 只给 build/install；`npm test` 用系统 TEMP。
- 成员：执行 3 名（impl-core-tests / impl-safe-mode / impl-i18n）+ 审计 3 名 + 对抗测试 1 名 + 红队复查 1 名；全部 `subagent` 新上下文，审计禁止 `subagent_fork`。
- 队长只写 `docs/plans/**`、只跑只读验证。

## 6. 交付物与验收标准

### A（S1）

- **A1** `node --test src/core/section-sanitize.test.ts src/core/conflict-decisions.test.ts src/core/path-mapping.test.ts src/core/access-mode.test.ts src/core/extras-import-hooks.test.ts` → exit 0 且末行 `ℹ fail 0`。
- **A2 具名断言必须全部存在**（每条一个 `test('...')`，用 `rg -n "^test\('" src/core/{section-sanitize,conflict-decisions,path-mapping,access-mode,extras-import-hooks}.test.ts` 逐条核对；缺一条即 FAIL）：
  1. `extras: 无 extras 时返回空数组且不告警` — `extrasGapLines` 三条收窄条件全假（无 extras 项、`manifest.extrasSkipped` 缺省、`archive.has(EXTRAS_SYMLINKS_REL)=false`）→ 返回 `[]`，且注入的 `log.warn` 调用次数 = 0。
  2. `extras: symlinks 载体损坏 → 两条 warn 且按 null 继续` — `archive.has(...)=true` 且内容非法 JSON → `log.warn` **两次**（第一次入参是 `msg('core.gaps.skipped.unreadableSymlinks')`，第二次是 `err.message`），返回行含「链接结构未知」对应的 `msg` 文案，且**不抛错**。
  3. `extras: willWrite 由计划项决定（无 extras / 有可写项）` — `extrasWriteGate([], {homeDir: <不存在的目录>})` → `{willWrite:false, rescueRefuses:false}` 且不抛（钉缺省 profile + 全函数性）；`extrasWriteGate([extras 可写项], {homeDir: 干净 tmp})` → `{willWrite:true, rescueRefuses:false}`。**删掉**「不读救援标记」这半句：`isRescueActiveSync` 把一切读盘异常 catch 成 `false`（`src/core/boot-rescue.ts:772-782`），黑盒下「没读」与「读了得 false」同形，不可证。
  4. `extras: 救援激活时 rescueRefuses 为 true` — 用 tmp home + `enterRescueMode`（`src/core/boot-rescue.ts:520`，现成手法见 `src/core/boot-rescue.test.ts:798-812`）造激活态 → `extrasWriteGate([extras 可写项], {homeDir})` → `{willWrite:true, rescueRefuses:true}`。**这条是 `rescueRefuses` 不被写成恒 false 的唯一防线。** 两个 fixture 细节（红队 Round 3）：`RescueEnterOptions.rescueMount` 是**必填**（`{packageName, row:{id,name}}`，`src/core/boot-rescue.ts:410-413`）；**不要 import `boot-rescue.test.ts` 借 helper**（会把它的全部 test 重复注册进本文件），自带约 15 行 fixture。
  5. `extras: 拒写记为 warning 且不触发回滚` — `refusalOutcome` 返回 `status:'warning'`、`needsRestart:false`、`message === msg('core.import.extrasRefusedRescue', {path: item.target.ref})`（用桩 msg 断言入参对象）。
  6. `extras: 计划项是否落盘只看 planItemWritesTarget` — `adapter:'extras'` + `kind:'Create'` → true；`kind` 为 `Skip`/`Warning`/`MissingDependency`/`Error` → false；`kind:'Conflict'` 且 `conflict.resolution!=='useImported'` → false；`kind:'Conflict'` 且 `conflict.resolution==='useImported'` → true；**`MissingSecret` + `exec` 缺省（第二参数不传）→ true；`MissingSecret` + `exec.secretValueAvailable` 返回 false → false**（这是唯一带外部判据的分支，`src/core/backup.ts:66-68`）。**adapter 过滤不在 `planItemWritesTarget` 里**（它是快照范围判据，只看 kind）：`adapter` 非 extras 的收口断言在 `extrasWritePlanned([plugins 项])===false` 与 `extrasWriteGate([plugins 项], …).willWrite===false`（执行期更正，DV-2）。
  7. `sanitize: adapter 收到 sanitized 且 this 绑定正确` — 桩 adapter 记录 `this` 与第一实参；断言 `this === adapter`、第一实参与扫描器返回的 `sanitized` **同引用**、返回的 `hits` 与扫描结果的 `hits` **同引用**。
  8. `sanitize: 无 annotateRedactions 时原样透传` — `adapter` 缺该方法（或传 `undefined`）→ 返回值与扫描结果**同引用**，桩方法零调用。
  9. `path-mapping: 规则按声明序链式应用且反斜杠归一` — 链式（**不是**「首条命中即停」）：`applyPathMapping('/a/b', [{oldPrefix:'/a',newPrefix:'/x'},{oldPrefix:'/x',newPrefix:'/y'}])` → `'/y/b'`；两条颠倒 → `'/x/b'`（钉住「有序」）；`applyPathMapping('a\\b', [{oldPrefix:'a',newPrefix:'z'}])` → `'z/b'`；`[]` → `null`；`/a/b` + `[{/a→/a}]` → `null`（before===after）；`/c/d` + `[{/a→/x}]` → `null`；`/a` + `[{/a→/x}]` → `'/x'`。**以上七个期望值已由队长在 02:49 用 `node --experimental-strip-types` 实跑确认**，不是读代码猜的。
  10. `conflict: 非 Conflict 项返回同一引用` — `assert.equal(out, item)`（引用相等，不是深比较）。
  11. `conflict: 决议与策略的映射表` — 策略 `merge` + 决议 `useImported` → `kind==='Update'` 且 `conflict.resolution==='useImported'`；策略 `merge` + 决议 `keepCurrent` → `kind==='Skip'` 且 `detail` 含 `msg('import.conflictKeepCurrent')`；策略 `merge` + 无决议 → 原样返回；策略 `replace` → `Update` + `msg('import.conflictReplace')`；策略 `skipExisting` → `Skip` + `msg('import.conflictSkipExisting')`。
  12. `access-mode: 三个码是唯一字面量来源` — `assert.deepEqual([LOOPBACK_ONLY_CODE, UNTRUSTED_AUTHORITY_CODE, BROWSER_SESSION_CODE], ['loopback-only','untrusted-authority','browser-session'])`（钉公开字面量契约，**不能**用常量反过来构造期望 —— 那是自证）。
  13. `access-mode: isAccessModeCode 只认三码` — 三码 → true；`'loopback'`/`''`/`null`/`undefined`/`0`/`{}`/`[]` → false。
- **A3** `npm run typecheck` exit 0 且 `npm run typecheck:tests` exit 0。
- **A4** 五个文件的 `test(` 合计 ≥ 13，且 A2 十三条逐条 `rg -n "^test\('" src/core/*.test.ts` 各命中一次。
- **A5** `rg -n "'loopback-only'" src --glob '!*.test.ts'` → **只命中 `src/core/access-mode.ts:19`**（实测改前已是 1 处；这条钉「唯一字面量来源」不被新增副本破坏）。

### B（S2）

改前实测（2026-11-28 02:41，可复跑）：`rg -n "readSafeModeMarkerSync" src/cli --glob '!*.test.ts'` → **3 个文件 5 行**（`actions.ts:23,1352`、`control-state.ts:12,90,106`、`index.ts:45,522`）；`rg -n "state === 'blocked'" src/cli/{index,actions,write-gates}.ts` → **3 个文件各一处**（`index.ts:523`、`actions.ts:1353`、`write-gates.ts:85`）。

- **B1** `node --test tests/cli/backup-verify.test.ts src/cli/write-gates.test.ts` → exit 0，且逐条确认：
  - P0-11-05（标记不可读 → 拒绝，文案含 `无法读取 SAFE MODE 标记`）
  - P0-11-06（`JournalStore.writeSafeMode` 写出的标记必须被 CLI 门读到；`safeModeMarkerPath(root)` 仍由 journal 常量单点派生）
  - P0-11-07 的**四条**断言全真：`doesNotMatch /'safe-mode'/`、`doesNotMatch /'transactions'/`、`match /safeModeMarkerPath/`、`match /checkSafeModeBlocked\(resolveControlRoots\(/`
  - P0-11-08（`transactions` 是普通文件 → `unknown` → 拒绝）
  - P0-11-09（四种「确实不存在」都判 `clear`，不得误拒）
- **B2** `node --test tests/cli/backup-cli.test.ts tests/cli/cli.test.ts tests/cli/help.test.ts tests/cli/lock-recover-dir.test.ts tests/cli/reinstall.test.ts tests/cli/sessions-repair.test.ts src/cli/index-guards.test.ts src/cli/actions.test.ts src/cli/import-source.test.ts tests/route/lock-stale-message.test.ts` → exit 0（上面 10 个文件覆盖 `src/cli/index.ts` 的全部 importer；`tests/cli/backup-verify.test.ts` 归 B1 跑，合计 11 个）。
- **B3（判据单点）** `rg -n "readSafeModeMarkerSync" src/cli/index.ts src/cli/actions.ts` → **无匹配（exit 1）**。改前实测 4 行（`index.ts:45,522`、`actions.ts:23,1352`）。
- **B3b（三分判定单点）** 判据已按审计 A2-1 更正 —— 原判据「两文件不得出现 `state === 'blocked'`」自相矛盾（消费判别式**必然**要判它），会误杀正确实现：改为 `rg -c "readSafeModeMarkerSync|for \(const root of (roots|controlRoots)\)" src/cli/index.ts src/cli/actions.ts` → 0 命中；且 `rg -n "readSafeModeMarkerSync\(" src/cli` → 仅 `src/cli/control-state.ts:106` 一处（判定真源是 `write-gates.ts`）。
- **B4** `rg -c "^test\(" src/cli/write-gates.test.ts` ≥ 8，且**五态**各有具名 test：
  1. `classifySafeMode: 空根 → no-roots`
  2. `classifySafeMode: 干净 tmp → clear`
  3. `classifySafeMode: 标记存在 → blocked 且带 root`（用 `Phase3Recovery`/`JournalStore` 写标记，手法同 `tests/cli/backup-verify.test.ts:741-757`）
  4. `classifySafeMode: transactions 是普通文件 → unknown 且带 root`（同 P0-11-08 手法）
  5. `classifySafeMode: 混合根取首个非 clear` — 候选根 `[unknownRoot, blockedRoot]` → `unknown` 且 `root === unknownRoot`（**顺序敏感**：改前两处实现都是「按根序首个非 clear 生效」，合并后必须一致，否则文案里的标记路径会从「读不出」跳到「被阻断」）
- **B5** `npm run typecheck` exit 0；`npm run typecheck:tests` exit 0；`npm run build` exit 0。
- **B6（文案的机器判据，不靠人眼看 diff）** 在 `src/cli/write-gates.test.ts` 里加三条逐字断言：
  1. index 侧：`checkSafeModeBlocked([blockedRoot])` 的返回值 `===` 第 2 条长句（用 `` `存在未恢复的配置 transaction（SAFE MODE 激活，标记：${safeModeMarkerPath(root)}）。destructive 操作被阻断：请先用恢复流程处理（GUI 恢复 / 显式 recover）后再重试。` ``）；空数组 → 第 1 条双语句；`unknownRoot` → 第 3 条双语句。
  2. actions 侧：`runDshReinstall(...)`（`src/cli/actions.ts:1262`）在 SAFE MODE 根上返回 `{ok:false}` 且 `message === 'SAFE MODE 已激活（存在未结案的配置 transaction）：先处理恢复事项再重装。'`；`unknownRoot` → `'SAFE MODE 标记无法判定（按最保守口径处理）：先人工核对标记文件。'`。
  3. write-gates 侧：`checkWriteGates([blockedRoot])` → `{ok:false, code:'safe-mode'}` 且 `reason` 以 `` `SAFE MODE 已激活（存在未结案的配置 transaction）：先处理恢复事项再改磁盘。标记：${safeModeMarkerPath(root)}` `` 结尾。
- **B7（守住 P0-11-07 的形状约束）** `src/cli/index.ts` 必须仍然同时出现 `safeModeMarkerPath` 与 `checkSafeModeBlocked(resolveControlRoots(`；因此分类器**只返回 `root`、不返回拼好的 marker 字符串**，路径由各调用点自己 `safeModeMarkerPath(root)` 现算。`rg -c "safeModeMarkerPath" src/cli/index.ts` ≥ 2（注：`index.ts:464` 有一条注释也含该词，故这条只作粗筛；**真正的门是 B6 的三条逐字断言**）。



### C（S3）

- **C1** `rg -c "as any" src/ui/i18n.ts` → 无匹配（rg 退出码 1）。
- **C2** `rg -c "eslint-disable" src/ui/i18n.ts` → 无匹配。
- **C3** `node --test src/ui/i18n.test.ts` exit 0；`npm run typecheck` exit 0；`npm run build` exit 0；`node --test src/client/bundle-selfcontained.test.ts` exit 0。

### D（S4）

- **D0（编辑前 gate）** `git status --porcelain docs/known-issues/tech-debt.md` **必须为空**；非空说明对方会话也在这份热文件上写，本步顺延并在报告里记为 NOT VERIFIED（不抢文件）。
- **D1** `rg -n "^\| 25 \|" docs/known-issues/tech-debt.md` → 命中，且该行**状态列仍为 `处理中`**、含「可做但本轮未做」与「棘轮」；**本次追加段内**不得出现「已完成」「硬阻塞」「P0-11-07」（行内 `tech-debt.md:50` 在本次改动**之前**就有「同轮已完成的同型拆分」字样，属他人历史记录，不据此判红；判据改为「追加段本身不含」）。同文件 `rg -n "② .*reinstall"` 会同时命中 #19（被 `tests/cli/reinstall.test.ts` 匹配），**不得**用它当判据。
- **D2** `node scripts/check-agents-budget.mjs` 仍 PASS。

### E（全链冷验证，队长亲跑）

`npm run typecheck` exit 0 → `npm test` exit 0 → `npm run build` exit 0 → `node --test src/client/bundle-selfcontained.test.ts` exit 0。

## 7. 风险与应对

| 风险 | 触发条件 | 应对 |
|------|----------|------|
| 同树两会话，整树提交卷走 OTHERS | `git diff --cached --name-only` 出现白名单外路径 | 提交前逐行核对；已误提交 → `git reset --soft HEAD^` + `git restore --staged <他人文件>` + 手动 commit；**每个提交后** `git show --stat HEAD` 复核 |
| 收窄 SAFE MODE 判定时改了语义（unknown 分支丢失） | P0-11-08 变红，或 B4-4「transactions 是普通文件」返回 `clear` | 立刻回滚 S2 该文件，按 P0-11-08 的构造重写 |
| 分类器的**根序**改掉用户可见链路 | B4-5 混合根 `[unknown, blocked]` 返回 `blocked`，或返回 `unknown` 时 `root !== unknownRoot` | 改前两处实现都是「按根序首个非 clear 生效」；分类器必须逐字复刻，否则文案里的标记路径会换人 |
| `write-gates.ts` 引入 core 依赖造成初始化环 | `node --test src/cli/*.test.ts` 报 `ERR_MODULE_NOT_FOUND` / 未定义 | `write-gates.ts` 只 import `core/phase3-host.ts` 的纯函数与 `control-state.ts`，**不得** import `./index.ts` 或 `./actions.ts` |
| C1 写成「等于自己」的空测试 | 审计指出断言只覆盖正常返回 | 按 A2 十条逐条核对，缺任一条即 FAIL 退回 |
| 五份测试跑得慢拖垮 `npm test` 单文件超时 | 全链 `npm test` duration 显著上升或单文件超时 | 单文件用 tmp 目录 + 纯函数，不 spawn、不写真实 home；超 5 s 的用例必须改成注入桩 |

## 8. 审查记录

- Round 1（redteam）：11 条 findings（blocker 4 / major 6 / minor 1），accept 9 / accept-with-rewrite 1（RT-5 改写 A2 十条）/ reject 1（RT-4 的「443 行」按实测 181 行写、并按 D3 改为不结项）。全文见 `.state.json`。
- Round 2（redteam）：REJECT（窄口径）9 条：RT2-1 blocker（`safeModeMarkerPath` 会从 index.ts 消失 → P0-11-07 第三条断言必红）、RT2-2/3/4/5/6 major（B3 口径不可能成立、path-mapping 是链式不是首条、`ACCESS_MODE_CODES` 未导出、`rescueRefuses` 恒 false 能过全部断言、D3「硬阻塞 1」不成立）、RT2-7/8/9 minor（漏 `MissingSecret`/`keepCurrent`、S2 三处描述型验收、工作区计数再次过期）。**9 条全 accept**，本文件已按条修正（v3）。
- Round 3（redteam 复查）：**APPROVE**。复查方自己重跑了七条 `applyPathMapping` 期望与两处计数（当时 `rg -c safeModeMarkerPath src/cli/index.ts` = 3、`rg -n readSafeModeMarkerSync` 四行）；三条 caveat 已并入 v3：D1 改用 `rg -n "^\| 25 \|"`（原命令另命中 #19）、B2 覆盖句补「10 个 import 中 backup-verify 属 B1」、B7 的 `≥2` 会把 `index.ts:464` 的无关注释算进来（真门是 B6 的逐字断言）、A2-4 fixture 必须自建 `rescueMount` 且不得 import `boot-rescue.test.ts`（会重复注册测试）。
- Round 4（audit，四名审计者按改动分片、各自独立上下文）：S1 `b6763165` / S2+S4 `a150bc69`+`9aa1272c` / S3 `9ae0dedf` 三片**全 PASS**。S1 47 runs / 40 变异 / 36 捕获，四条 minor（A1-1..A1-4）；S2 七项判据逐条复跑（含 8 条文案字节级 + 11 例运行时等价、棘轮与预算脚本），A2-1/A2-4/A2-5 必修、A2-2 info（后被对抗证伪）、A2-3/A2-6 不入；S3 6648/6648 新旧输出一致，A3-1 必修。修补提交逐笔再复查：`e814bca3`、`ebe8d93f`、`31b8522f`、`0fa39438`、`9bdbd644`、`2566461b`、`8eec4258` 全 PASS（`31b8522f` 复查又发现指针差一行 → `131d9a77`；`2566461b` 复查发现两处重复事实 → `5eafac86`）。
- Round 5（adversarial，独立上下文、只读）：8 个场景族。**1 BREAKS**：`classifySafeMode` 走急性 `readSafeMode(controlRoots)` 后，脏根（`undefined` 元素）抛 `TypeError: The "path" argument must be of type string`（改前返回拒绝文案），死 UNC 根 21 057 ms（改前 2 ms）⇒ `9bdbd644` 改回逐根惰性并补惰性断言（复查：43 组根序逐字节等价、fs 探针 0 触碰、eager 变异只红惰性那条）。2 SUSPECT：S1 测试断言强度四条变异存活 ⇒ `2566461b` + `8eec4258`；`src/core` 下 4 个 spawn-only harness（import 即写盘 / `process.exit(2)`）随 npm 包发布 —— 既有问题，**不入本轮**（ADV-8）。1 NOT VERIFIED：Windows 上 `chmod 000` 与 `icacls /deny` 对本进程都不产生读失败，只验到「结构不可读 → unknown」（ADV-3）。
- 签收：队长在隔离 worktree（detached `5eafac86`）亲自重跑四条命令 → typecheck 0 / typecheck:tests 0 / `npm test` 6692 测试 0 失败 / build 0 / bundle 自包含 1 pass。未修项与未验证项见交付报告。

## 9. 候选裁决（七信号全量）

测量口径与命令都写在条目里，审计可逐条复跑。

### 信号 1：无单测的核心模块

命令：`for f in src/core/*.ts; do [ -f "${f%.ts}.test.ts" ] || echo $f; done`（36 个，`src/core/*.test.ts` 现有 100 份）。
再加一层：`for f in src/core/*.ts; do …; rg -l "core/${n}\.ts|from '\./${n}\.ts'" --glob '*.test.ts' src tests | wc -l; done` → **14 个文件没有任何测试 import 过**。

| 文件 | 行 | test importers | 裁决 |
|------|----|----------------|------|
| `src/core/section-sanitize.ts` | 37 | 0 | **入 C1** |
| `src/core/conflict-decisions.ts` | 35 | 0 | **入 C1** |
| `src/core/path-mapping.ts` | 33 | 0 | **入 C1** |
| `src/core/access-mode.ts` | 37 | 0 | **入 C1** |
| `src/core/extras-import-hooks.ts` | 118 | 0 | **入 C1** |
| `src/core/bundle-types.ts` | 97 | 0 | 不入：纯类型声明 |
| `src/core/import-defaults.ts` | 13 | 0 | 不入：单常量，断言等于自己 |
| `src/core/analyzer-plan.ts` | 129 | 0 | 不入：经 `analyzer.ts`（13 份测试引用）间接覆盖 |
| `src/core/consult-text-scan.ts` | 231 | 0 | 同上 |
| `src/core/analyzer-ineffective.ts` | 45 | 0 | 不入：经 `sync/plugin-removals` 路径覆盖，纯判定 45 行 |
| `src/core/phase3-child-crash.ts` | 95 | 0 | 不入：子进程入口，行为在父进程测试下 |
| `src/core/phase3-prod-child.ts` | 36 | 0 | 同上 |
| `src/core/phase4-crash-child.ts` | 100 | 0 | 同上 |
| `src/core/restore-crash-child.ts` | 85 | 0 | 同上 |
| 其余 22 个（`analyzer.ts` 1392、`exporter.ts` 625、`restore.ts` 1278、`importer.ts` 152、`types.ts` 1673、`messages-core.ts` 863、`phase3-host.ts` 688、`import-planning.ts` 404、`reinstall.ts` 378、`backup-verify.ts` 304、`session-analyze.ts` 285、`host-session-shapes.ts` 270、`verify-recovery.ts` 263、`rollback-ignore-rules.ts` 178、`host-workspace-facade.ts` 153、`validator.ts` 130、`env-lock-lifecycle.ts` 103、`core/index.ts` 87、`unit-enrichment.ts` 46、`restore-plan-fingerprint.ts` 19、`host-service.ts` 17、`msg-types.ts` 9） | — | ≥1 | 不入：均被 ≥1 份测试直接 import（`analyzer.ts` 13、`exporter.ts` 35、`importer.ts` 49、`restore.ts` 20、`types.ts` 125…），缺的是**同名文件**而非覆盖 |

`src/ui/`：97 个 `.ts` / 48 个 `.test.ts`，缺口存在，但 UI 侧断言依赖 React 渲染或纯函数桩，单文件成本远高于 core；本轮**不入**，写进报告未验证项。

### 信号 2：类型逃逸

命令：`rg -n "as any|@ts-ignore|@ts-expect-error|\bas unknown as\b" src tests --glob '!*.test.ts'` → **52 行 / 25 文件**。
真实 `as any` 只有 1 行（`src/ui/i18n.ts:1212`，同文件 `uiEn: Record<UiTextKey, string>` 已证明键集相等）⇒ **入 C3**。
其余 50 行为宿主能力接缝（`src/client/index.ts:227/296/333`、`src/index.ts:3583`、`src/client/run-store-redact.ts:98-121`），`as unknown as` 是跨端类型收窄的唯一手段 ⇒ 不入。

### 信号 3：死代码

命令：`rg -n "from '.*analyzer-plan|consult-text-scan'" src` → `analyzer.ts:41/45`、`consult-source.ts:37` 均引用；`package.json` scripts 全部被 CI/文档引用。**0 命中**。

### 信号 4：重复逻辑

命令：`.tmp/dupes.mjs`（20 行归一化窗口）→ 86 组 ≥2 文件重复，主体是 `src/client/locales/foreign.ts` ↔ `src/ui/i18n.ts` 的字典文本。裁决：不入 —— 两套字典服务不同消费方（client 渲染层需经 `src/client/locales.ts` 聚合，ui 纯函数层经 `UiT` 注入），合并会触发 ADR 0007「过度简化」否决项并改用户可见文案。

### 信号 5：复杂度热点

> 80 行顶层函数实测 top-14（脚本：`awk` 以 `^function/^export function` 到行首 `^}` 计长）：

| 行数 | 位置 | 裁决 |
|------|------|------|
| 1316 | `src/routes/sync.ts:131` `syncRoutes` | 不入：文件属 OTHERS（他人正在改） |
| 1224 | `src/index.ts:2021` `makeRoutes` | 不入：属 OTHERS；且 tech-debt #23 已判「不做为数字搬移」 |
| 694 | `src/routes/recovery.ts:473` `recoveryRoutes` | 不入：路由注册表，拆分只改文件数不改可读性（ADR 第五级） |
| 542 | `src/index.ts:3254` `apply` | 不入：OTHERS |
| 489 | `src/core/model-tools.ts:374` `createModelTools` | 不入：agent 工具面（`docs/architecture/agent-tools.md` 准入清单管辖） |
| 410 | `src/routes/import.ts:55` `importRoutes` | 不入：同 `recoveryRoutes` |
| 368 | `src/core/recovery-orchestrator.ts:154` | 不入：编排器，拆分需改状态机（超范围） |
| 324 | `src/core/model-tools.ts:869` `registerModelTools` | 不入：同上 |
| 313 | `src/foreign/session-ir.ts:304` | 不入：外部来源 IR 合成，改它要动契约测试 |
| 296 | `src/core/restore.ts:639` `planRestore` | 不入：恢复引擎（tech-debt #4 未结） |
| 272 | `src/foreign/registry.ts:465` | 不入：数据表 |
| 264 | `src/core/reconcile.ts:177` | 不入：已由 tech-debt #26 排期（`sync-engine` 侧） |
| 254 | `src/client/index.ts:125` `apply` | 不入：OTHERS 邻域 + client 装配 |
| 253 | `src/routes/snapshots.ts:23` | 不入：同 `recoveryRoutes` |

嵌套 >4 层 / 位置参数 >5 个 / 同函数 >4 个 if-else 三档：**NOT VERIFIED** —— `typescript` 7.0.2 的 npm 包只暴露 `{version, versionMajorMinor}`，无 AST API；仓库未装 eslint/parser，写不出可复跑的扫描命令。缺的东西写清楚：需要一个能产出 `SyntaxNode` 的解析器（如 `@typescript-eslint/typescript-estree`），本轮不新增 devDependency。

### 信号 6：TODO/FIXME/HACK

命令：`rg -n "TODO|FIXME|HACK|XXX" src scripts tests` → 唯一实质命中 `src/migrations/v1-to-v2.ts:14`（`// TODO(schema-v2): …`，函数当前原样返回）。裁决：不入 —— 实现它等于发明 schema-v2 行为；删注释会丢意图。留报。

### 信号 7：判据有、守卫无

命令：对 AGENTS.md 每条硬判据反查 `tests/`+`src/**/*.test.ts`。命中 **1 条**（红队 RT-11 补测所得）：
- `src/cli/actions.ts:1348` `checkSafeModeBlockedLocal` 是 SAFE MODE 判定的**第二份手写实现**，与 `src/cli/index.ts:518` 的 `checkSafeModeBlocked` 三分逻辑重复，无任何 parity 测试或源码守卫（AGENTS.md 同域判据写的是「写动作的三道门……判据必须唯一」）⇒ **入 C2**（收成单一 `classifySafeMode`，两份调用点各自只留文案）。
已逐一核对**不成立**的：字节同一性（`adapters/self.test.ts:267/293/315/337/377`）、路由围栏（`tests/route/*`）、版本四处同步（`packaging-contract.test.ts` V-1）、CSS token/scale/motion（三份 guard）、i18n 硬编码（`tests/i18n-hardcoded-guard.test.ts`）、`import` 带 `.ts`（`allowImportingTsExtensions` 由 tsc 强制）。
