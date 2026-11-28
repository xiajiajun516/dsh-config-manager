# 2026-11-27 导入：修复咨询误判 + 全面提速（第 3 版，红队 24 条已裁决）

> 队长协议产出。执行者按 §3 任务单干活；§4 的验收命令是唯一判据；§5 风险条款被触发时必须停下报告。
>
> **版本演进**
> - 第 2 版：采纳 RT-1 ~ RT-16。
> - **第 3 版（本版）**：采纳 RT-17 ~ RT-24。关键设计变更：**T3 走方案 B** —— 完整性校验移进 `analyzeBundleWith`，与 extract 合成一次 inflate；**删掉 Bundle 缓存放行**（RT-18：两者互斥，B 的收益远大于 A）。

## 1. 背景与已确认根因

### 1.1 咨询误判（问题 1）—— 已真机复现

实跑 `POST /consult {type:'export-zip', id:'...dsh-config-2026-11-26-bc723b.zip'}` → **630 ms 返回**：

```
healthScore 51, verdict critical, recommendation block, blockerCount 3, attentionCount 1
reasons: ["无法评估兼容性：manifest 缺失", "manifest 缺失，无法校验结构完整性",
          "ZIP 路径越界：ZIP 压缩数据总量超过上限", "未评估可迁移性（dry-run 未执行）"]
```

630 ms 就返回证明它**没跑 analyze/plan**，在解析阶段早退。因果链：

1. `src/core/consult-source.ts:38` `fs.readFile(zipPath)` 整包 493 MB 进内存；
2. `src/core/consult-source.ts:44` `parseZipHardened(raw)` **未传 limits** ⇒ `DEFAULT_ZIP_SAFETY_LIMITS`（`src/utils/zip.ts:44-50`，`maxCompressedBytes = 200 MiB`）；
3. `src/utils/zip.ts:1004-1005` 读中央目录时 468.1 MiB > 200 MiB ⇒ 抛 `utils.zip.compressedTotalExceeded`；
4. `src/core/consult-source.ts:45-64` catch 后 push 进 `zipSlipIssues`，返回 `manifest: null`、`sections: new Map()`、`migratability: null`；`computeMigratability` 在 `:151` 之后 ⇒ 永不执行；
5. `src/core/migration-consult.ts:213-216` + `:246-248` 因 `manifest === null` 两次判 0；`:269-272` 遍历 `zipSlipIssues` 产 `integrity.zipSlip`，模板「ZIP 路径越界：{path}」被塞进错误消息；
6. 加权 51 分（`:502-505`），3 个 blocker 全在 `HARD_BLOCKER_CODES`（`:165-174`）⇒ `block`。

**第二个入口**：同步确认页 `src/client/sync/SyncConfirmView.tsx:107` `api.consult({type:'remote-snapshot', ...})`。远端快照由本插件 `src/sync/snapshot-zip.ts:68` `writeZip(zipPath, entries)` 生成（不传 limits），读侧 `src/index.ts:2453` `importer: makeImporter()` 走 DEFAULT。

**测试把 bug 钉成规格**：`tests/bundle-limits-wiring.test.ts:51-59`（index.ts 的 `makeImporter(...)` 三元素 deepEqual）、`:89`（标题）、`:100-108`（`doesNotMatch` BUNDLE、`importer: makeImporter(),`）。

### 1.2 导入慢（问题 2）—— 一次向导 5 遍 `analyzeBundle` + 1 次独立整包解析

单次 `analyzeBundle` 分项实测（`493,356,952 B / 9231 条目 / 解压 723,397,400 B`）：

| 阶段 | 位置 | 实测 |
|---|---|---|
| 完整性 digest 全量遍 | `src/security/unverified-file-blocks.ts:174-184`（`readEntryDigest` 流式分支） | **47.14 s**（9229 条，每条一次 `createInflateRaw`+`pipeline`，固定开销 4.4 ms/条） |
| extractSections 同步遍 | `src/core/analyzer.ts:372-391` | **6.92–11.22 s**（同步 inflate + `sha256Hex`，无 yield） |
| 会话第一遍解码 | `src/adapters/sessions.ts:645` → `src/core/session-stream.ts:134-144` `scanLog`（行切分 + 附件 id 扫描，**无 `JSON.parse`**） | 20.71 s（zstd 2.0 s + 扫描） |
| attachments 第三遍解码 | `src/adapters/attachments.ts:424` `refsOfLogBytes` | **6.28 s** |
| 会话格式探针 | `src/core/session-analyze.ts` | 0.81 s |
| **合计** | | **≈82 s/次** |

**一遍向导跑 5 次 `analyzeBundle` + 1 次独立解析**：

| # | 触发 | 位置 |
|---|---|---|
| 1 | 选包后 analyze | `src/ui/import-wizard.ts:369-395` `selectZip` |
| 2 | 兼容性页点下一步 | `:409-421` `confirmCompatibility` |
| 3+4 | 进预览页时 consult 内部再跑 analyze+plan | `src/routes/consult.ts:83-84` ← `src/client/import/use-import-wizard-controller.ts:397-418`（与第 2 步**串行**） |
| 5 | 点确认导入 | `src/core/analyzer.ts:868` `loadBundle('refresh')` → `:875` |
| 附 | consult 自己整包解析 | `src/core/consult-source.ts:38` + `:107-148` |

其他放大因子：`metaOf` 线性查找（`src/utils/zip.ts:723-727`）9231 次 = 270.6 ms，`has()` 用 `metas.some`；`crc32` 是 JS 逐字节查表（`:118-125`）= 1.32 s/遍；`readRange` 每条目 2 次 `openSync+closeSync`（`:617-635`、`:730-743`）⇒ 18,462 次/遍。

## 2. 范围

**做**
- 咨询：限额按包族（含远端快照与同步引擎）；解析失败拆成专属 issue；consult 改文件后端流式读取并加读超时。
- 速度：**integrity 与 extract 合成一次 inflate**；entries 分桶；同步循环分段 yield；sessions/attachments 去重解码；file-collection 并发读；zip 元数据索引、CRC、readRange 合并。

**不做**
- 咨询「独立解析」的产品语义不变（用户选 A+B）。
- **不做跨调用校验结论复用**：`executeImportPlan` 保持 `loadBundle('refresh')`（AGENTS.md 硬规则 + `analyzer.ts:252-255` TOCTOU 结论）。
- **不做 Bundle 缓存放行**（RT-18 裁决：与两遍合一互斥，选合并）。
- **不做 analysis 级结果复用**（RT-6：`sections` 被 `analyzer.ts:756-762` 原地改写）。
- 不碰市场包（`src/routes/market.ts`、`src/market/*`）与恢复包（`src/core/backup-verify.ts`）的 DEFAULT。
- 不改 `inflateEntry` 的流式骨架（RT-7：2 GiB 条目必须分块）。

## 3. 任务单

| id | 目标 | 写作用域 | 依赖 | 预计 |
|---|---|---|---|---|
| **T0** | 修复基线红测试（run-store 2152 > 棘轮 2144） | `src/client/run-store.ts` | — | 15 min |
| **T7** | 基准脚本 + 改前基线实测（必须最先做，否则基线丢失） | `scripts/bench-zip.mjs`、`scripts/bench-analyze.mjs` | T2/T3 的计数器就位前可先测 zip/analyze 现成指标 | 40 min |
| T1 | 修咨询误判（A+B，含远端快照与同步引擎） | `src/core/consult-source.ts`、`src/routes/consult.ts`、`src/core/migration-consult.ts`、`src/core/messages-core.ts`、`src/index.ts`（**仅 :2453，零行余量见下**）、`src/core/consult-source.test.ts`、`src/core/migration-consult.test.ts`、`src/routes/consult.test.ts`（新建）、`tests/bundle-limits-wiring.test.ts` | T0 | 120 min |
| T2 | zip 工具层提速 + 基准计数器 | `src/utils/zip.ts`、`src/utils/zip.test.ts` | — | 70 min |
| T3 | integrity 与 extract 合并（方案 B） | `src/core/analyzer.ts`（净增 ≤ 2 行，见 R-7）、`src/core/analyzer-integrity.ts`（新建）、`src/core/analyzer-integrity.test.ts`（新建）、`src/security/unverified-file-blocks.ts`、`src/core/analyzer-cache.test.ts` | T2 接口冻结 | 150 min |
| T4 | 会话解码去重 | `src/adapters/sessions.ts`、`src/adapters/attachments.ts`、`src/core/types.ts`（仅 `ImportContext` 新字段）、`src/adapters/sessions.test.ts`、`src/adapters/attachments.test.ts` | — | 90 min |
| T5 | file-collection 并发读 | `src/adapters/file-collection.ts`、`src/adapters/file-collection.test.ts` | — | 25 min |
| T6 | 文档与判据 | `AGENTS.md`（**追加半句，不删行**）、`docs/evidence/sessions-import-export.md`、`CHANGELOG.md` | T1 | 30 min |

### T0 细则（RT-17）

`src/client/run-store.ts` 现 2152 行，棘轮上限 2144（`tests/file-size-ratchet.test.ts:55`），只许下调（`:14`）。`38323d2a` 在 rehydrate 路径插了 8 行（1557-1564）。改法（**必须 −8 行**）：

```ts
// 3 行注释 + 5 行字段（1557-1564）压成 1 行：
        uploading: false, running: false, progress: null, error: null, runId: null, // 瞬态与错误绝不从存储恢复
// 再把相邻两行合并成一行：
        conflictCollector: null, skipRequested: false,
```

验收：`wc -l src/client/run-store.ts` **必须输出 2144**；`node --test tests/file-size-ratchet.test.ts` exit 0。2144 是硬底线，任何额外换行都算失败。

### T1 细则（RT-3 / RT-4 / RT-13 / RT-16 / RT-20 / RT-21）

1. **`src/core/consult-source.ts` 改文件后端**：
   - `fs.readFile` 整包 → `openZipFile(zipPath, limits)`（`src/utils/zip.ts:1031`）；
   - `:107-119` 的 `sectionFiles` 只留**摘要 + 命中样例**（红队已核实：`sectionFiles` 除本文件外**无任何消费方**，`migration-consult.ts:82` 只是类型声明）；
   - **`sections`（JSON 分区）与 `sensitiveHits` 数组必须原样保留**——`scoreSensitive` 读 `containsSecrets`/`encrypted`/`sensitiveHits`（`migration-consult.ts:386-403`），`scoreConsistency` 读 `sections.get('settings'|'providers'|'credentialsStatus')`（`:286-346`）；
   - `:143-148` 的整条 `toString('utf8')` → `readEntryStream` 流式扫描；
   - 新增 `zipParseFailure: string | null`；`zipSlipIssues` 只保留真正的路径越界。
2. **限额按包族**（RT-4）：
   - 本插件产物 = `export-zip`、`remote-snapshot` ⇒ `BUNDLE_ZIP_LIMITS`；
   - `local-snapshot` 分支**不解析 ZIP**（`consult.ts:138-180` 只做 `planRestore`），不加限额措辞；
   - `src/index.ts:2453` `importer: makeImporter()` → `makeImporter(BUNDLE_ZIP_LIMITS)`；
   - 市场包 / 恢复包继续 DEFAULT。
   - **`src/index.ts` 零行余量（3796 = 棘轮 3796）**：只做同一行内实参替换，不得新增行、不得拆调用、不动 import 块（`BUNDLE_ZIP_LIMITS` 已在 :3100/:3138 使用）。改完先跑 `wc -l src/index.ts`（必须仍为 3796）与 `node --test tests/file-size-ratchet.test.ts`。
3. **`src/routes/consult.ts` 加读超时**：`withImportReadTimeout`（`src/routes/route-support.ts:139`）包住两个 zip 来源分支；fileBacked 路径复用 `assertBundleMemory` 口径。
4. `src/core/migration-consult.ts`：`integrity` 维度改读 `zipParseFailure`，新 code `integrity.zipParseFailed`（severity `error`，进 `HARD_BLOCKER_CODES`）；`integrity.zipSlip` 只由真越界产生。
5. `src/core/messages-core.ts`：新增 zh/en `core.consult.zipParseFailed`（示例：「无法读取备份包：{detail}。请确认包完整，或改用 GUI 导入本插件导出的大备份。」）。**只许新增，不许改既有键**（`src/core/engine-locale.test.ts` 冻结 385 键）。
6. `tests/bundle-limits-wiring.test.ts` 改四处（RT-13 + RT-21）：
   - `:51-59`：`src/index.ts` 的期望为**三元素全 `makeImporter(BUNDLE_ZIP_LIMITS)`**（analyze :3100 / plan :3138 / sync-engine :2453）；**另新增一条**对 `src/routes/import.ts` 的断言 `assert.match(..., /makeImporter\(BUNDLE_ZIP_LIMITS\)\.executeImportPlan/)`，把 :271 的 execute 调用点补回守卫；
   - 该 deepEqual 的第 3 参消息改成新口径：「本插件产物（备份包 / 本地导出 / 远端快照 / 同步快照）走 BUNDLE；市场包 / 恢复包 / 外部来源守 DEFAULT」；
   - `:60-66`：删掉「consult 裸调 `makeImporter()`」那条；
   - `:89`：标题改成「市场包 / 恢复包 / 外部来源守 DEFAULT；本插件产物走 BUNDLE」；
   - `:100-108`：`consult-source` 的 `doesNotMatch` 改 `match` BUNDLE；`importer: makeImporter(),` 改 `makeImporter(BUNDLE_ZIP_LIMITS)`。
7. **新建 `src/routes/consult.test.ts`**（RT-16）：用 `writeZip` 生成合成包（9231 条目、声明压缩量 > 200 MiB、含 manifest + checksums），断言 `recommendation !== 'block'`、`dimensions.integrity.score === 100`、issues 无 `compatibility.noManifest` / `integrity.zipSlip`；再断言同一包 consult 与 plan 的 `itemCount`/`conflict` 计数一致。

### T2 细则（RT-7 / RT-22 / RT-23）

1. `metaOf` / `has` 改 Map 索引（`parseCentralDirectory` 建 `name → meta`），O(1)；`entries()`/`names()` 顺序不变。
2. **`readEntryDigest` 保持流式**：`inflateEntry` 分块骨架不动；省时间靠「一个 inflate 实例复用 + 直接 `inflate.write/read` 分块」，**禁止 `zlib.inflateRaw*` 整条 Buffer**（`src/utils/zip.ts:820-827` 注释写明 2 GiB 条目会整段驻留）。
3. `crc32` 优先 Node 内置 `zlib.crc32`（feature-detect，缺失回落 JS），补逐字节对拍测试。
4. `readRange` 合并「头 30 B + 压缩段」为一次读；fd 复用须 `try/finally` close。
5. **基准计数器（RT-22，本轮新增）**：在 `src/utils/zip.ts` 内加模块级计数（`readRange` 调用次数、`metaOf` 查找次数），以 `process.env.DCM_BENCH === '1'` 门控，导出 `export function benchCounters(): { readRangeCalls: number; metaLookups: number }` 与 `resetBenchCounters()`；生产路径 `DCM_BENCH` 未设置时零副作用。这个计数器是 ACC-6 的 `readRangeCalls` 唯一来源。
6. **公开签名冻结**：T3 并行调用 `readEntryDigest` / `readEntry` / `readEntryAsync` / `readEntryStream` / `names()` / `entries()`，不得改签名。

### T3 细则（方案 B：integrity 与 extract 合并；RT-12 / RT-18 / RT-23）

1. **把 integrity 从 `loadBundle` 移到 `analyzeBundleWith`**：
   - 现状 `src/core/analyzer.ts:301-302` 在 `loadBundle` 内跑 `scanArchiveIntegrity(archive, this.msg)`，结果进 `Bundle`（`:330`）；
   - 改为：`Bundle` 只保留 `archive / manifest / checksums(表) / zipWarnings / migrationWarnings`（**不再携带 integrity 结果**），integrity 在 `analyzeBundleWith` 里与 `extractSections` 合成一次遍历；
   - `applyUnverifiedFileBlocks` 改接 analysis 结果（新建 `src/core/analyzer-integrity.ts` 承载合并逻辑与结果类型）。
2. **一次 inflate 同时产出 Buffer 与增量 sha256**（RT-23 口径）：用 `readEntryStream`（`src/utils/zip.ts:899`）逐块消费，需要落盘的自己 `fs.open/write`，需要整条驻留的拼 Buffer 后 `sha256Hex`；**不要写「`readEntryToFile` 的 `onChunk` 钩子」**（它不暴露给调用方；落盘路径可直接用它返回的 `sha256`）。
3. **失败语义（必须写进实现）**：integrity 现状是逐条 `catch → digests.delete`（坏条目当 `missing` 继续扫完，`unverified-file-blocks.ts:174-184`）；extract 现状是 `readEntry` 直接抛（`analyzer.ts:388`）。合并后**以 `import.integrityFailed` 为最终错误**，不得让 extract 的原始 zlib 错误先冒出来；`import.extraEntries` 告警语义不得丢。
4. `for (const name of archive.names())`（`:372`、`:433-442`）改「一次 `entries()` 扫描按分区前缀分桶」。
5. 同步循环每 64 条 `await new Promise(setImmediate)`，单次阻塞 ≤ 200 ms。
6. **`executeImportPlan`（`:868`）保持 `refresh`**，不复用任何校验结论（RT-5）。
7. **棘轮约束（R-7 / RT-1）**：`src/core/analyzer.ts` 现 1503 行、上限 1505 ⇒ 余量 2 行。新增逻辑必须落 `src/core/analyzer-integrity.ts`，`analyzer.ts` 只接线，**净增 ≤ 2 行**；上限表不许上调。
8. **删掉第 2 版 T3#1**（Bundle 缓存放行 `VERIFIED_CACHE_MAX_ARCHIVE_BYTES`）：RT-18 裁决，两遍合一后 integrity 不再是被缓存 Bundle 的一部分，缓存放行无收益。

### T4 细则（RT-10 / RT-11 / RT-19）

1. **不做「scanLog 最小字段解析」**（`scanLog` 是行切分 + 附件 id 扫描，本来无 `JSON.parse`）。
2. 真正的重复解码：`sessions.ts:645` 的 `scanLog`（第一遍）与 `:713/:722` 的 `iterateCanonicalLinesFromFile`（比对第二遍）。第二遍复用第一遍产出的**规范行摘要**，不再重解 zstd。
3. 跨适配器共享（RT-19）：`ImportContext` **定义在 `src/core/types.ts:1190`**（不是 `src/adapters/types.ts`），加可选字段
   `sharedLogScan?: Map<string, { events: number; attachmentIds: Set<string> }>`（键 = 分区内相对路径）；
   sessions 在 `:645` 写入，attachments 在 `:424` 优先读、未命中再自己解。
4. 比对输出必须与改前一致：改前输出录成 fixture（`tests/fixtures/session-compare/`）再 `deepEqual`。

### T5 细则

1. `file-collection.ts:435-535` 串行 `await readFile` 改有界并发（复用 `:107` 的 `previewStatConcurrency = 16` 口径），冲突判定保持确定序。
2. 大条目同时读入的内存峰值限额，超阈值退回串行。

### T6 细则（RT-24）

1. **不删任何既有判据行**：把新判据作为半句**追加到 `AGENTS.md` 既有行「只读预览与导出同口径」末尾**：
   `；咨询按包族取限额：本插件产物含同步快照 = BUNDLE_ZIP_LIMITS，市场/恢复/外部来源 = DEFAULT。`（124 B）
   追加后该行 356 B（< 400 B 单行上限）、文件 28616 B（< 28672 B 硬上限）。
2. `docs/evidence/sessions-import-export.md` 补本次证据（consult 630 ms 早退返回体、五遍调用链、47.14 s 分量表）。
3. `CHANGELOG.md` `## [Unreleased]` 两条中英双语：① 咨询不再把大备份误判「阻止执行」；② 导入大备份明显变快。

## 4. 验收门槛（唯一判据）

| id | 判定命令 | 预期 |
|---|---|---|
| ACC-0 | `wc -l src/client/run-store.ts` + `node --test tests/file-size-ratchet.test.ts` | 输出 `2144`；exit 0 |
| ACC-1 | `npm run typecheck` | exit 0 |
| ACC-2 | `node --test tests/bundle-limits-wiring.test.ts tests/core/consult-source.test.ts tests/core/migration-consult.test.ts tests/routes/consult.test.ts` | 全 pass |
| ACC-3 | `node --test src/utils/zip.test.ts src/core/analyzer-cache.test.ts src/core/analyzer-integrity.test.ts src/adapters/sessions.test.ts src/adapters/attachments.test.ts src/adapters/file-collection.test.ts "tests/conformance/*.test.ts"` | 全 pass |
| ACC-4 | `npm test` | **0 fail**（当前基线 6467 tests / 6462 pass / **1 fail** / 4 skipped；T0 后回到 0 fail） |
| ACC-5 | `npm run build`（`export TEMP='D:\Projects\personal\dsh-config-manager\.tmp\buildtmp' TMP=$TEMP`） | exit 0 |
| ACC-6 | `DCM_BENCH=1 node scripts/bench-zip.mjs`（**small 档判定**） | **exit 0 即达标**；输出一行 JSON（见下） |
| ACC-7 | `DCM_BENCH=1 node scripts/bench-analyze.mjs`（**small 档判定**） | **exit 0 即达标**；输出一行 JSON |
| ACC-8 | 57511 真机：470 MB 包「导入」→ 等 `/plan` → 预览页 | 咨询卡片**无「建议：阻止执行」「manifest 缺失」「ZIP 路径越界」**；健康评分 ≥ 60；`/consult` ≤ 60 s |
| ACC-9 | 同上，向导点完 | 确认页无红字，`/execute` 完成 |
| ACC-10 | `node scripts/check-agents-budget.mjs` | exit 0（T6 后） |
| ACC-11 | `node --test src/client/run-store.test.ts` | 全 pass（保留瞬态清零语义） |

**ACC-6/ACC-7 的脚本契约（RT-22，不可绕过）**

- 两个脚本进仓库 `scripts/`，**由 T7 在改代码前落地并跑出改前基线**（否则基线永久丢失）；`git hash-object` 记入 `state.json`；执行成员只运行、不改。
- 输出一行 JSON，字段与单位写死：

```json
{"fixtureSha256":"…","entries":N,"compressedTotalBytes":N,
 "metaLookupTotalMs":N,"readEntryDigestTotalMs":N,"readRangeCalls":N,
 "analyzeBundleMs":N,"maxEventLoopGapMs":N,"peakRssMb":N}
```

- **退出码即判据**：全项达标 exit 0；否则 exit 1 并打印 `measured / baseline / threshold` 三元组。
- **fixture 用脚本内 `writeZip` 确定性生成**（固定条目数、固定压缩率、固定内容），`fixtureSha256` 随包生成并打印；这样任何机器都能复现基线。仓库外 470 MB 包只作 `--zip <path>` 补充验证，其结果标 NOT VERIFIED（他人不可复现）。
- 门槛（**基线由 T7 实测回填，不得沿用本文数字**）：`metaLookupTotalMs`、`readEntryDigestTotalMs`、`readRangeCalls`、`analyzeBundleMs`、`maxEventLoopGapMs`、`peakRssMb` 六项都以「≤ 改前基线 × 0.4」为达标线（`maxEventLoopGapMs` 为目标绝对值 ≤ 500 ms）；T7 跑完把六个基线值写进 `state.json` 的 `benchBaseline`，之后成员不得修改。
- **档位分工（T7 实测后追加，2026-11-27）**：`--tier small`（17.77 MiB / 9000 条目 / 内存后端 / sha `557fe95f…`）波动 ≤ ±6%，**六项门槛只在 small 档判定，exit code 由它决定**；`--tier large`（103.03 MiB / 解压 841 MiB / 文件后端 / sha `dc914e7c…`）实测同参数两次 `metaLookupTotalMs` 634→338（−47%）、`readEntryDigestTotalMs` 7613→6097（−20%），且 `analyzeBundleMs` 冷缓存 74 423 ms vs 热缓存 28 087 ms（2.65×）——**large 档只作方向性证据写进报告，不作 exit code 判据**，判定时统一用「落盘后单独起进程、连续两次取第二次」的协议。
- `readRangeCalls` 由 T2 的 `DCM_BENCH` 门控计数器提供；T7 写脚本时若该导出尚不存在，先输出 `null` 并在 T2 完成后补测。

## 5. 风险与触发条件

| id | 风险 | 触发条件（可观测） | 触发后 |
|---|---|---|---|
| R-1 | consult 文件后端改不彻底导致内存暴涨 | ACC-8 的 `peakRssMb` > 1500 | 补流式化（T1#1 的 ②③），不得回退到 `fs.readFile` |
| R-2 | 合并两遍破坏完整性语义 | `node --test tests/conformance/ src/security/` 任一失败 | 回退 T3#1/#2/#3，只保留 #4/#5；并把 T3 方案改回 A（Bundle 缓存 + 不合并），同步撤回 ACC-7 的 `analyzeBundleMs` 门槛 |
| R-3 | 会话比对口径漂移 | `tests/fixtures/session-compare/` 的 deepEqual 失败 | 回退 T4#2/#3，只保留 fixture |
| R-4 | 限额放宽后放过本该拒的包 | `tests/bundle-limits-wiring.test.ts` 的「市场/恢复守 DEFAULT」正向用例失败 | 回退 T1#2，按来源分支重新收窄 |
| R-5 | zip 内部改动破坏写包路径 | `tests/conformance/` 或 roundtrip 失败 | 回退 T2#1/#3，保留 #2 |
| R-6 | `AGENTS.md` 预算超限 | 改完 AGENTS.md 后 `check-agents-budget.mjs` 非 0 | 把新判据缩到 12 字以内指针，不改既有判据行 |
| R-7 | `src/core/analyzer.ts` 撑爆棘轮 | `wc -l src/core/analyzer.ts` > 1505 | 新增逻辑移进 `analyzer-integrity.ts`，不许上调上限 |
| R-8 | `src/index.ts` 撑爆棘轮（零余量） | `wc -l src/index.ts` ≠ 3796 | 回退成同行替换，不许为格式拆行 |
| R-9 | 合并后错误码被 extract 抢先 | `analyze-integrity` 用例里坏条目返回 zlib 原始错误 | 按 T3#3 的失败语义调整抛出顺序 |

## 6. 里程碑

1. M-1（+40 min）：T7 落地基准脚本并跑出六项改前基线，写入 `state.json` 的 `benchBaseline`。
2. M0（+15 min，与 T7 并行）：T0，ACC-0/ACC-4 回 0 fail。
2. M1（+120 min）：T1，ACC-2/ACC-8 通过。
3. M2（+70 min）：T2，ACC-6 达标。
4. M3（+150 min）：T3，ACC-7 的 `analyzeBundleMs`/`maxEventLoopGapMs` 达标。
5. M4（+90 min）：T4/T5。
6. M5（+30 min）：T6 + 全量 ACC 复跑。

## 7. 账本

`docs/plans/2026-11-27-import-consult-and-speed.state.json` —— 每次阶段流转、裁决、轮次递增都要写。

## 8. 追加轮次（2026-11-28）：consult 降到 40 秒以下

用户追加目标（m02163）：「放开 consult-source.ts 做「consult 内跨阶段复用」，把 54 s 压到 40 s 以内」。

| 轮 | 做法 | 结果 | 提交 |
|---|---|---|---|
| T8 | `analyzeImport`/`createImportPlan` 共用 `buildAnalysis`/`buildPlanFrom`，新增 `analyzeWithPlan`；consult 让融合分析与自有解析并发 | 预热 35.4 s；**孤立 39.4–42.2 s（跨线）**。并发无效：`readAt` 是 `fsSync.readSync`，两遍都是主线程 JS ⇒ 墙钟相加 | `954e19e2` |
| T9 | 三段计时定位：文本扫描 10.4 s（52%）+ inflate 等待 8.9 s（44%）+ SHA-256 0.35 s；把「analyzer 解压当口」的同一份字节喂 `EntryByteTap`、把 `digests` 暴露给 consult，删掉 consult 的第二遍整包读 | **孤立 29.0–30.2 s**（队长亲测 29 001 / 28 561；成员 30 219 / 29 558 / 29 027），报告 6 个判定字段与 21 处敏感命中逐字不变 | `47a6eaa5` |

等价性前提：tap 覆盖面 = `plan.fileTargets` = manifest 声明的文件分区，`SECTION_FILE_PREFIXES` 十个前缀互不为前缀；将来新增嵌套前缀须重证。
