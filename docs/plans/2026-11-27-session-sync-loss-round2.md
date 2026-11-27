# 2026-11-27 会话同步内容缺失 · 第二轮（v3：导入侧撕裂尾可见化 + 快照空分区哈希校验）

> 队长协议产出。执行者按 §3 任务单干活；§4 是唯一验收判据；§5 风险条款被触发时必须停下报告。
>
> **版本演进**
> - 第 1 版：G1 导入侧撕裂尾可见化（写在 PlanItem 上）、G2 认定 F8 不改码、T2 四条不变量。
> - 第 2 版：红队 11 条全部裁决，采纳 11 条。三处实质变更：① **G2 撤回「不改码」** —— `manifest.sectionHashes` 就是判据（`src/sync/layout.ts:69-70,139-145`），且 `.gitkeep` 占位对 sessions 分区**被显式跳过**（`src/sync/git/git-transport.ts:598-602`），F8 是真实静默缺失；② G1 的可见面从 PlanItem 改为 `analysis.warnings`（PlanItem 的 severity/detail 在导入向导里不渲染，见 RT-3）；③ T1 移出 `src/adapters/sessions.ts`（该文件工作树里带他人 +151 行未提交改动，见 RT-1）。
> - **第 3 版（本版）**：红队第 2 轮 7 条全部采纳。关键更正：① T1 判据由 `readSessionLogShapeFromBytes`（全帧 decode + 逐行 JSON.parse，约 12 s/353 MB，且无 zstd 时返回 `unavailable`）换成 `scanZstdFrames().tornStart`（纯帧头行走）；② 「超预算 skipped 零提示」不成立 —— 已有 `import.sessionCompareSampled`，真零提示只剩 `sessionCompare === null`；③ T2 夹具必须同时删 refs 与目录（sessions 是 blob 外置分区）；④ §4 判定改成「fail ⊆ 已登记偶发集合 + 新失败 0」并加基线漂移前置门。

## 1 背景与已确认事实

阶段 A 审计（12 条缺失点 F1–F12）与阶段 B 已落地 5 处：F1 导出侧撕裂尾、F2 整侧落地丢弃量可见化、F3 Windows 占用识别 + 长退避、F4 旁路 tmp+rename、F5 reindex 失败转 warning。

本轮补两个仍在的静默缺口：

**G1（P1）导入侧对撕裂尾不给用户任何提示（三种情形分开说，均已实测）**

| 情形 | 现状 | 证据 |
|---|---|---|
| ① 有同名会话、`compareSessions` 跑过 | **已提示**：该单元判 `unreadable`，向导渲染 `counts.unreadable` | `src/adapters/sessions.ts:1016-1029`（tornPack 分支，位于 `localDir` 判空之前）、`src/client/import/import-wizard-steps.tsx:454-457`、`src/client/locales/sessions.ts:94` |
| ②a 比对超预算（`skipped > 0`） | **已提示**：`import.sessionCompareSampled`「另有 {skipped} 条未比对（未比对不代表一致）」 | `src/core/session-analyze.ts:151-156`、文案 `src/core/messages.ts:79` |
| ②b `sessionCompare === null`（版本探针拿不到 / 未跑比对 / adapter 抛错） | **零提示**：`analyzeImport` 只按哈希判 Conflict/Create，撕裂帧本来就不在包内 | `src/core/session-analyze.ts:33-62`、`:107-112`（异常 → null，静默） |
| ③ >64 MiB 旁路条目（最可能撕裂的大日志） | **零提示，且连比对也不判**：`input.data` 是空数组（`src/core/analyzer-integrity.ts:346-356` `data: new Uint8Array(0)`），`tornPack` 明确 `log.external !== undefined → false`（`src/adapters/sessions.ts:1017-1018`） | 同左 + `src/core/bundle-memory.ts:119` `EXTERNAL_ENTRY_THRESHOLD = 64MiB` |

撕裂尾一旦落盘，宿主 DSH 打开会话时**自愈=截断**（`src/core/session-health.ts:237-240` 定级 `ok/self-healing`；文案 `src/client/recovery/recovery-locales.ts:183,274`「DSH 自己会截断自愈」）⇒ 该帧事件永久消失。故 ②③ 必须在**导入前**让用户看见。

**G2（P1/P2）快照文件分区「声明了但读成空」不校验哈希（F8 复核，v1 结论被推翻）**

- 写入侧记录内容哈希：`src/sync/layout.ts:69-70` `sectionHashes`、`:139-145` `sectionHashes[sid] = hashSection(data)`。
- 读取侧降级：`src/sync/layout.ts:262-268` —— `missingFileDir==='empty'` 时目录缺失直接给 `{version:1,files:[]}`，**从不比对 `manifest.sectionHashes[sid]`**。
- sessions 是唯一外置分区（`src/sync/blob-store.ts:31`），git 通道**对外置分区不写 `.gitkeep`**（`src/sync/git/git-transport.ts:598-602`），故 v1 用 `.gitkeep` 论证「目录缺失=合法空分区」对 sessions 不成立。
- 结果：远端快照声明 sessions 非空、但 `sessions.blobs.json` 与 `sessions/` 目录同时缺失（部分克隆、旧版本写入后目录被删、手工改远端）时，pull/merge 静默得到空分区 —— 用户以为远端没有会话。**这是静默内容缺失**，本轮修。

## 2 决策

- **DEC-1（G1）可见面 = `analysis.warnings`**：`src/core/analyzer.ts:416-421` 的 `sectionWarnings` 由 `zipWarnings`/`migrationWarnings`/`sectionWarnings`/`unverifiedNotice` 合成后进 `analysis.warnings`，向导逐行渲染（`src/client/import/ImportWizardView.tsx:164-166`，纯文本可换行、不截断）。PlanItem 的 `severity`/`detail` 在向导里**没有渲染面**（`src/ui/selection-model.ts` 的 `SelectionUnit` 无 severity；`.pickerUnitDetail` 220px + `nowrap` + `ellipsis`，`src/client/config-manager.module.css:4587-4593`），故不作为主渠道。
- **DEC-2（G2）哈希不符即硬失败**：`readSnapshotFromDir` 降级为空分区后，若 `manifest.sectionHashes[sid]` 存在且与 `hashSection({version:1,files:[]})` 不等 ⇒ 抛 `sync.layoutFileSectionHashMismatch`。理由：哈希相符时降级是正确的（合法空分区），不符时**必然是内容丢失**，没有第三种解释；抛错让调用方按已有错误面呈现，且不会把空分区喂给 merge/push 造成二次覆盖。
  - **已声明代价**：sparse/partial 克隆若某分区目录未物化，会从「静默空分区」变成整条 pull 失败。判断：我们的 cone 覆盖全部 `SECTION_FILE_PREFIXES`（`git-transport.ts:1613-1615`），未物化只出现在外部改过 cone 的副本上；此时读成空同样会丢内容，硬失败是更正确的一侧。该场景 **NOT VERIFIED**，验法：`writeSnapshotToDir` 造含 `pluginFiles` 的快照 → 手动把该目录从 sparse cone 移除 → 跑 git transport `downloadLocked`，应抛 hash mismatch 而非静默空分区。
- **DEC-3（G1 旁路）不新增文件级流式扫描器**：>64 MiB 条目按「本轮未做完整性检查」**计数并入同一条 warning**，不静默放过。理由：新增 `readSessionLogShapeFromFile` 需改 `src/core/session-stream.ts` 的分帧循环（当前只 yield 完整帧、丢弃 `tornStart`），收益/风险比不划算；诚实计数即可让用户选择是否重新导出。
- **DEC-4 CHANGELOG 由队长收尾统一写**（共享文件）。
- **DEC-5 提交纪律**：只 `git add` §3 白名单路径；提交前 `git diff --cached --name-only` 必须与白名单**逐行相等**；`src/adapters/sessions.ts` 当前带他人 +151 行未提交改动（`git status` 已实测），**本轮任何成员不得修改该文件**。

## 3 任务单

### T1 导入侧撕裂尾警告（impl）

- 写作用域：`src/core/messages.ts`、`src/core/session-analyze.ts`、`src/core/analyzer.ts`、`src/core/session-torn-warning.test.ts`（新）
- 依赖：无（与 T2 无路径重叠）
- 步骤
  1. **消息键**：`src/core/messages.ts` zh + en 各追加 `import.sessionTornTail`，参数 `{units}` `{files}` `{unchecked}`，中文须含「末尾帧不完整」「DSH 打开时会截断」「另有 N 条超限会话未检查」；只追加，不改既有键（`src/core/engine-locale.test.ts:330-356` 冻结既有键取值、键数 385、en/zh 键集一致）。
  2. **纯函数**：`src/core/session-analyze.ts` 新增并导出
     `export function sessionTornTailWarning(section: FilesSection | undefined, externalEntries: ReadonlyMap<string, unknown> | undefined, msg: MsgFunc): string | null`
     - 逐条 `isSessionLogFileName(relativePath)`；`externalEntries?.get(relativePath) !== undefined` 的条目计入 `unchecked`（DEC-3），不读字节；
     - 其余用**廉价帧头行走**判撕裂：`const scan = scanZstdFrames(file.data); scan.tornStart !== undefined`（`src/utils/zstd-frame.ts:56`，只有 `readUInt32LE`/`readUInt8`/`readUIntLE`，不 decode、不 JSON.parse、**不依赖 zstd 库**）。**不得**用 `readSessionLogShapeFromBytes`（`src/utils/session-log.ts:102-160` 对健康日志全帧 decode + 逐行 JSON.parse；且它 `:106` 无 zstd 时返回 `unavailable` ⇒ 整轮静默失效）；
     - `unchecked` **只有一个来源**：本条既不判撕裂也未读字节的条目（旁路外部条目 + 扫描抛错的畸形帧头）。因 `scanZstdFrames` 不需要 zstd，**不存在「zstd 不可用」这一来源**（不要为此加注入口或 mock ESM）；文案写「另有 N 条超限/无法判定会话未检查」；
     - 撕裂单元名（`relativePath.split('/').slice(0,2).join('/')`）去重，最多列 3 个 + `(+ N)`；
     - 无撕裂且无未检查项 ⇒ 返回 `null`。
  3. **接线**：`src/core/analyzer.ts:416-421` 的 `sectionWarnings` 数组追加 `sessionTornTailWarning(...)`（`undefined` 会被展开剔除，用 `...(x === null ? [] : [x])` 形式）。取分区值时**先窄化**：`const raw = sections.get('sessions'); const filesSection = typeof raw === 'object' && raw !== null && Array.isArray((raw as { files?: unknown }).files) ? raw as FilesSection : undefined;`（`SectionData` 含 JSON 分支；core 不得 import `src/sync/blob-store.ts` 的 `isFilesSectionLike`，分层禁）。该步以 `npm run typecheck` 为判据。
  4. **测试**（新文件 `src/core/session-torn-warning.test.ts`）
     - ① 撕裂 2 个单元 + 1 个正常单元 ⇒ 返回串含两个单元名、`files=2`；
     - ② 只剩旁路条目 ⇒ `unchecked` 计数正确且**不**声称撕裂；
     - ③ 全完整 ⇒ 返回 `null`（negative control：把其中一份截断 40 字节后必须返回非 null）；
     - ④ **接线断言**：复用 `src/core/session-compare-wiring.test.ts` 的搭包方式，经过 `analyzeBundleWith` 后 `analysis.warnings` 里出现该串（不允许只断言纯函数）；
     - ⑤ **开销断言**：用 20 MB 级健康日志（多帧）跑纯函数，断言 `decodeZstdFrame` 未被调用（`node:test` 的 `mock.method`）或耗时 ≤ 5 ms/MB；再用一份帧头被破坏的字节断言 `unchecked` 计数 > 0 且返回串非 null（不得静默返回 null）。
  5. **禁止**改 `src/adapters/sessions.ts`、`src/adapters/file-collection.ts`。
- 验收命令
  ```bash
  node --test src/core/session-torn-warning.test.ts
  node --test src/core/engine-locale.test.ts
  npm run typecheck
  ```

### T2 快照空分区哈希校验（impl）

- 写作用域：`src/sync/layout.ts`、`src/sync/layout.test.ts`、`src/sync/messages.ts`
- 依赖：无
- 步骤
  1. **消息键**：`src/sync/messages.ts` zh + en 追加 `sync.layoutFileSectionHashMismatch`，参数 `{prefix}` `{section}`，说明「快照声明该分区有内容但读成空，疑似远端目录/外置引用被删」。
  2. **判定**：在 `src/sync/layout.ts` 内加一个局部助手 `const assertSectionHash = (sid: SectionId, loaded: FilesSection, prefix: string) => { const declared = manifest.sectionHashes[sid]; if (declared !== undefined && declared !== hashSection(loaded)) throw new Error(engineMsg('sync.layoutFileSectionHashMismatch', { prefix, section: sid })); }`，**两个取数分支都要过它**：
     - 目录缺失降级分支（`:262-268`）：`assertSectionHash(sid, { version: 1, files: [] }, prefix)` 后再 `sections[sid] = { version: 1, files: [] }`。哈希相符（真空分区）或无声明 ⇒ 保持现有降级语义。
     - refs 外置分支（`:249-259`）：`const loaded = await refsToSection(parsedRefs, opts.blobs); assertSectionHash(sid, loaded, prefix); sections[sid] = loaded;` —— 否则 `blobRefs: []`（`src/sync/blob-store.ts:50-54` 接受空数组、`:94-115` 循环零次返回空 files）会绕过同一道校验，静默丢会话（NEW-1）。
     - 注意类型：循环变量 `sid` 是 `string`（`:246` `Object.entries`），索引 `Partial<Record<SectionId,string>>` 必须 `sid as SectionId`（同文件 `:181`/`:184` 先例，strict + noUncheckedIndexedAccess）。
  3. **测试**（`src/sync/layout.test.ts` 追加，必须含 negative control）
     - ① **已存在，不要重写**：`src/sync/layout.test.ts:190-205`（`missingFileDir=empty → 目录缺失降级为空分区`）用的正是 `skills: {version:1,files:[]}` + 删目录 ⇒ 声明哈希 == `hashSection({version:1,files:[]})`，新守卫必须让它继续绿。保留即为「哈希相符不抛」的证据。
     - ② 有内容 + 目录缺失 ⇒ 抛 `sync.layoutFileSectionHashMismatch`。**用非外置分区 `skills`（前缀 `custom/skills/`）造，不要用 sessions**：sessions 是外置分区（`src/sync/blob-store.ts:31` `BLOB_SECTIONS=['sessions']`），写快照只产 `sessions.blobs.json`、不建 `sessions/`，且读侧 `src/sync/layout.ts:249-259`「refs 存在即 `refsToSection` 并 continue」⇒ 只删目录永远进不到 `:262-268`。`skills` 无 refs 文件，删目录即直达该分支。
     - ③ refs 在但调用方没给 `opts.blobs` ⇒ 仍抛 `sync.layoutBlobRefsNoSink`（`src/sync/layout.ts:255-257`），与 ② 区分开（用 sessions 或任一 `opts.sections` 命中的分区造）。
     - ③b refs 在、`blobRefs: []`、但 manifest 声明非空哈希 ⇒ 抛同一错误码（NEW-1：空 refs 不许静默成全空分区）；
     - ④ `missingFileDir:'throw'` ⇒ 仍抛原 `sync.layoutFileSectionDirMissing`（negative control，防止行为被合并；① 里的第一条断言已覆盖，保留即可）。
- 验收命令
  ```bash
  node --test src/sync/layout.test.ts
  npm run typecheck
  ```

### T3 唯一无覆盖不变量：`tracked:false` 守护（tests-only，必要时一处极小抽取）

- 写作用域：`src/sync/session-sync-invariants.test.ts`（新）；**仅当**需要抽取纯谓词时才追加 `src/sync/session-tombstones.ts`
- 依赖：无
- 已复核的既有覆盖（**不得重复造**，报告里引用即可）
  - blob 缺失 / 内容不符硬失败：`src/sync/blob-store.test.ts:78`、`:85`
  - 墓碑累积/撤销/FIFO/剔除：`src/sync/session-tombstones.test.ts:23-53`
- 必须钉住：`src/sync/sync-engine.ts:1209-1238` 的 `computeSessionBookkeeping` 在「adapter 无 `listAllUnitIds` / 枚举抛错 / 本机枚举为空」时 `tracked:false`，且 **`deletedSessions` 与 `sessionUnits` 都不被改写**（否则一次读取故障就会把「本机全部会话」判成已删除，进而从别人的快照里剔除内容）。
  - 首选做法：用 `src/sync/sync-engine.test.ts` 已有的假 transport + 假 adapter 搭一条 push，令 `listAllUnitIds` 抛错，断言 state 的两个字段逐字节不变、且远端 manifest 无 `deletedSessions`。
  - 若该 harness 成本过高（>15 分钟仍跑不通）：把判定抽成 `src/sync/session-tombstones.ts` 的纯函数 `shouldTrackSessionUnits(input)`（输入 = 有无枚举能力 / 枚举错误 / 枚举结果），引擎改为调用它，测试直接钉纯函数 + 一条引擎调用点断言。抽取值必须是**单一事实源**，不得保留两处判断。
- 验收命令
  ```bash
  node --test src/sync/session-sync-invariants.test.ts
  node --test src/sync/session-tombstones.test.ts
  npm run typecheck:tests
  ```

### T4 队长收尾

- `CHANGELOG.md` 的 `## [Unreleased]` → `### 🐛 修复 · Fixed` 追加两条（导入侧撕裂尾提示、快照空分区哈希校验）。
- 冷验证 §4 全部命令；逐条 PASS/FAIL/NOT VERIFIED。
- 提交：白名单 = §3 五个源文件 + 三个测试文件 + `CHANGELOG.md` + 本计划两份文件；提交前 `git diff --cached --name-only` 逐行核对；`git show --stat HEAD` 事后核对；不 push。

## 4 全局验收命令

```bash
npm run typecheck
npm run typecheck:tests
node --test src/core/session-torn-warning.test.ts
node --test src/sync/layout.test.ts
node --test src/sync/session-sync-invariants.test.ts
node --test src/core/engine-locale.test.ts
node --test tests/file-size-ratchet.test.ts
node --test tests/i18n-hardcoded-guard.test.ts
node --test tests/changelog-section.test.ts
npm test
```

基线（本轮实测，HEAD）：`tests 6529 / pass 6525 / fail 0 / skipped 4`，耗时约 280 s。
判定：前九条退出码 0；`npm test` 的 **fail 集合必须 ⊆ 已登记偶发集合**（当前仅 `src/sync/autosync-scheduler.test.ts:1322`，需附该次全量输出证明它确为偶发），且**新失败为 0**。
基线刷新前置门（执行 §4 前必做）：`git status --porcelain` + `git diff --stat src/adapters/sessions.ts`；若数值与基线记录的 `+151/−4` 不符 ⇒ 先重取基线并写入 `.state.json`，再开始验收（否则 pass/fail 数无可比性）。

## 5 风险（触发条件 + 触发后动作）

- **R1 他人未提交改动（实测存在）**：`git status --porcelain src/adapters/sessions.ts` = ` M`（+151/−4 性能优化，评审期间涨到 +158/−5 ⇒ 该树仍在被写）。触发 = 任何任务需要改该文件，或 §4 基线数值与记录不符。动作：**改设计不改文件**（T1 已因此移出该文件）；若确实必须改，先停下报告，不替他人提交；基线数值不符则按 §4 前置门重取。
- **R2 i18n 冻结基线**：触发 = `src/core/engine-locale.test.ts` 报「既有键取值变化」/「条目数不得变」/「目录不得净减」/en 与 zh 键集不一致。动作：只保留新增键，撤回对既有键的任何文本改动。
- **R3 偶发失败**：基线已知偶发 = `src/sync/autosync-scheduler.test.ts`（红队单跑遇 1 条 fail，我本轮全量 0 fail）。动作顺序：① 隔离重跑该文件；② 通过 ⇒ 记「既有偶发」并同时保留**基线运行**与**隔离运行**两份输出；③ 仍失败 ⇒ 按缺陷处理，禁止再归因偶发。
- **R4 断言假绿**：触发 = 某条测试删掉被测行为后仍绿。动作：每条新增用例必须附一个 negative control（构造反例断言反向结果），并在回报里给「删掉实现这条会红」的具体行。
- **R5 全量测试耗时/并发**：`npm test` ≈ 280 s，并行跑多个测试文件会拖慢并抬高偶发率。动作：冷验证串行执行；同时只跑一个全量。
- **R6 计划文件自身也是提交物**：触发 = `docs/plans/` 被 .gitignore 或校验脚本拒收。动作：先 `git check-ignore -v` 确认，再决定是否纳入提交（不纳入则报告里给出路径）。

## 6 成员与作用域

| 成员 | 任务 | 写作用域 | 依赖 |
|---|---|---|---|
| impl-torn-warning | T1 | `src/core/messages.ts`、`src/core/session-analyze.ts`、`src/core/analyzer.ts`、`src/core/session-torn-warning.test.ts` | — |
| impl-layout-hash | T2 | `src/sync/layout.ts`、`src/sync/layout.test.ts`、`src/sync/messages.ts` | — |
| test-invariants | T3 | `src/sync/session-sync-invariants.test.ts` | — |
| captain（我） | T4 | `CHANGELOG.md`、git 提交 | T1/T2/T3 完成 |

三名执行者写作用域两两不相交（含消息目录：core 与 sync 是两本独立目录），可并行；`src/adapters/sessions.ts` 被显式排除在所有作用域之外。

## 7 门禁记录（收口）

| 门 | 轮次 | 结果 | 收口方式 |
|---|---|---|---|
| REDTEAM | 3 | 第 3 轮 FAIL（1 medium + 2 low） | 三条机械修正折进计划并写进执行契约，由 AUDIT 逐条核对；达上限不开第 4 轮 |
| EXECUTE | 1 | T1 / T2 / T3 全交付，写作用域零重叠 | — |
| AUDIT | 3 | 第 1 轮全 PASS；第 2 轮 FAIL（测试假绿 1 major + 2 缺口）；第 3 轮 FAIL（AL-8 观测面 + 根级文案） | 第 3 轮遗留两条由执行者按审计给出的 requiredFix 修掉，队长按同批判据亲自复验（见 §8），不再开第 4 轮 |
| ADVERSARIAL | 3 | 第 1 轮 FAIL（ADV-1 blocker / ADV-2/3 major / 4-5 minor）；第 2 轮 FAIL（R2-1 major / R2-2、R2-3 minor）；第 3 轮 FAIL（R3-1 major） | ADV-1..5、R2-1、R3-1 全部修完并各有变异证据；R2-2 / R2-3 判为后续项（见 §9）；队长用对抗者给的最小复现亲自复验 |
| SIGN-OFF | — | 队长冷验证 §4 全命令 + 两条真实 junction 复现 | 逐条 PASS / FAIL / NOT VERIFIED 见下方 |

## 8 队长冷验证（独立于成员自报）

复现 1（R3-1 形状 A：中间目录 `custom/` 换成 junction → 快照外，且快照外**也**有 `skills/` 才不会先撞「目录缺失」）：

```
BASELINE  {"skills":["custom/skills/a.md"]}
SHAPE_A   {"thrown":true,"msg":"快照根目录 custom/skills/ 是链接（符号链接/junction）：可能指向另一份快照，拒绝读取"}
```

复现 2（形状 B：快照根自身真实、其**祖先**目录是 junction）：按 DEC-5 保留可读 —— `{"thrown":false,"files":1,"body":"UNDER-LINK"}`。

## 9 Non-goals（本轮明确不做，逐条留证）

1. **写侧原子目录（R2-2）**：`writeSnapshotToDir` 改成「临时目录写完再 rename」属结构性改动，且产品内所有通道读写都经 `withWorkdirLock` 串行（`git-transport.ts:538`、`:656-657`）；暴露面是外部备份/云同步工具在写快照期间读 workdir。后续项，前置条件 = 先给出 `writeSnapshotToDir` 的失败回滚语义。
2. **恢复全文哈希比对（AL-1 扩面）**：对抗实测 zstd 载荷前 8 KiB 在 160/160 变体都含 NUL ⇒ git 按二进制处理 ⇒ `autocrlf` 往返字节不变；但 `layout.ts` 是**通用**文件分区守卫，`extras/pluginData` 里可能有 `.txt/.json` 文本载荷，误杀反例对那类分区仍可能存在。后续项前置条件：workdir 钉 `core.autocrlf=false` + 根 `.gitattributes` `* -text`，再逐分区评估。
3. **R2-3 压缩比原因被吞**：`readOrRecord` 把 `ZipSafetyError` 吞成 missing，用户只看到「备份完整性校验失败」。属 importer 域，后续项。
4. **形状 B（快照根祖先为链接）**：不修，属设计取舍（DEC-5）。macOS `var → private/var`、Windows 8.3/UNC 这类**合法**祖先链接会被误杀，与 `restore` 围栏同款教训；根路径来自本插件自己的代码，不来自快照内容。
5. **ADV-6..ADV-10**：非字符串 `relativePath`（当前调用点不可达）、`sectionHashes` 形态宽松、未知分区键硬拒、写侧不查重 `relativePath`（合并路径用 `Set` 收敛，不可达）、读回无内部超时（靠上层）。均为后续项。
6. **目录硬链接绕过**：POSIX `link()` 对目录返回 `EPERM`、Windows 只支持文件硬链接，构造不出；git 快照格式也无法表达。只作说明，不写测试。

## 10 剩余未验证（附验法）

1. 真实 `core.symlinks=true` 远端 clone 出的链接快照：验法 = Linux 或开发者模式 Windows 下 `git -c core.symlinks=true clone` 含 `120000` 条目的裸仓，再跑 §8 两条复现。
2. 非链接类 reparse point（卷挂载点、OneDrive 占位）：`lstat().isSymbolicLink()` 返回 false，仍可能穿透；验法 = `mountvol` 挂卷到 `custom/skills` 后读回。
3. ≥70 MiB 真实会话包上的导入侧撕裂尾告警：目前最大实测 6.29 MB / 50 080 帧；验法 = 取真 `session.jsonl.zstd` ≥70 MiB（会走外置旁路分支），确认告警恰好 1 条、`unchecked` 为 0、扫描耗时仍线性。
4. 5000+ 文件快照的读回耗时：子项 `lstat` 在 1000 文件时已占读回总时长约 26%（+175 ms）；验法 = 真会话库规模复测，若不可接受则改批量 lstat 或叶子读后校验。
5. macOS / Linux 上的链接语义与 `realpath` 行为：本轮全在 Windows。
