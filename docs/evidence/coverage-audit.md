# 覆盖体检与 `extras` 打包（coverage audit / extra files）

> 本文件只放**证据与判据**；规则一行回 `AGENTS.md` 的「会话 / 导入导出 / 外部来源」与
> 「Profile / 插件数据 / 打包」两节，并在那里留指针。界面归 `DESIGN.md`，对外契约归
> `docs/contracts/bundle-format-v1.md`。

## 1. 体检是什么口径：四桶，不是三桶

体检只做**结构**分类：`readdir` 与 `stat` 两个动作，不读任何文件内容。

| 桶 | 含义 | 判定位置 |
|---|---|---|
| `covered` | 落在某分区的**静态根**下、被该分区认领 | `src/schema/coverage-map.ts:211-215`（`classifyPath` 按 `SECTION_IDS` 序取第一个命中） |
| `skipped` | 有明确原因不进包（`sensitive` / `nodeModules` / `cache` / `log` / `tmp` / `dotGit` / `otherProfile` / `symlink` / `unreadable` / `budget` / `too-large` / `envOverride` / `sameContent`，共 13 个码） | `src/schema/coverage-map.ts:26`（`SkipCode` 闭集） |
| `unknown` | 没有任何分区声明这片路径 —— 可能是用户自己的文件（`extras` 会带走），也可能是某分区**动态**收集面的一角；体检**不下结论** | `src/schema/coverage-map.ts:216` |
| `dynamic` | **本档案内**、归属由运行时决定：`profiles/<本档案>/**` 的补丁层与 pnpm 布局归 `profileScoped` 分区管，结构层不静态归属 | `src/schema/coverage-map.ts:202-209` |

**`dynamic` 不等于「没有静态根的分区」**：`COVERAGE_ROOTS` 里写 `{ dynamic: … }` 的分区
（`pluginFiles` / `credentialsStatus` / `secrets` / `pluginData` / `pluginAssets` / `extras`，见
`src/schema/coverage-map.ts:82-93`）**没有可扫描的根**，引擎在分区结论那一步直接跳过
（`src/core/coverage-audit.ts:389-393`），因此报告里这些分区恒为 `covered: false`（初始值
`:68-70`，注释写明「绝不假装已覆盖」）；它们的落点由 `COVERAGE_LANDING`
（`src/schema/coverage-map.ts:101` 起）解释，实际收录面只能由导出告警与导入缺口清单回答。

**为什么第四桶单列**：`dynamic` 与 `unknown` 的下一步动作不同 —— 前者在本档案里、由分区与档案决定，
后者是没人声明的路径（`extras` 的候选）。视图把四桶并列（`src/ui/coverage-audit-view.ts:32` 的
`BUCKET_LABEL_KEYS` 是穷尽 `Record<CoverageBucket, …>`，少一个值编译不过），界面不必自己判断缺了哪桶。

计数恒等式（读报告先读这条，**完整报告口径**）：`buckets` 四值之和 === `totals.entries` ===
`entries.length`（`src/core/coverage-audit.ts:19`）。经 HTTP 取报告时 `entries` 只是一页、
`totals` / `buckets` 仍是整份（`src/routes/audit.ts` 的分页只切 `entries`），所以恒等式只在
`entriesScope:'full'` 时成立 —— 视图按 `src/ui/coverage-audit-view.ts:216` 显式区分 `page` / `full`，
`page` 时挂「本页口径」提示（`:258`）。
`totals.bytes` **只累加文件**的 `sizeBytes`，目录与符号链接不计（`src/core/coverage-audit.ts:15-20`
的头注释把三条计数口径写在最前面）。**一行 = 一条实测路径**：文件与链接必有一行；目录只在
「没有再下钻」时才有一行（结构性跳过 / 其他档案 / 读不出 / 深度或预算截断），正常展开的目录
不记行 —— 否则「未归属 N」会把目录本身也算成文件。

**`contentUnverified` 恒为 true**：`AuditFs` 接口只有 `readdir` 与 `stat`，**没有 `readFile`**
（`src/core/coverage-audit.ts:36-49`）。因此体检报告永远无法回答「内容有没有变」，这一档只能由
包内 `integrity/checksums.json` 或 `dcm audit --deep` 的侧车回答（见 §7）。

## 2. `partial` 与 `unscanned`：没扫到的必须点名

报告有两个**不同层级**的「不完整」，界面不得混用：

- **报告级** `partial: true` + `partialReason: 'budget'` + `totals.unscanned: string[]`：整份报告没跑完；
- **条目级** `entries[].coverage: 'partial'`：个别条目只做了一半（共享载体 / provider 段只能归到
  分区级），与报告级 `partial` 分开计数（`src/ui/coverage-audit-view.ts:170-215`）。

`partial` 的三个来源，收尾语义各不相同（都在 `src/core/coverage-audit.ts` 的 `runCoverageAudit`）：

| 触顶 | 可见结果 |
|---|---|
| 时间（每个**目录**边界查一次钟，不是每条） | 当前目录与整条待展开队列进 `unscanned` |
| 深度（`maxDepth`） | 该层目录记一条 `skipped/budget` 行，目录整片进 `unscanned` |
| 条目数（`maxEntries`） | 当前目录剩余子项（根层）或当前目录本身 + 队列进 `unscanned`，立刻收尾 |

三条都是 `partial:true`；**根目录读不出**例外 —— 直接抛，由路由映射成 `audit-unreadable`，
绝不用空报告冒充「干净」（子目录读不出只记 `skipped/unreadable` 并继续）。

## 3. 为什么不跟随符号链接 / junction

体检侧：`AuditFs.readdir` 的 `kind` **必须按 `lstat` 判定**，符号链接与 Windows junction 一律报
`'symlink'`；引擎记一行 `skipped/symlink`，**不 stat、不跟随**
（`src/core/coverage-audit.ts:36-49`；两份实现都遵守：
`src/routes/audit-fs.ts` 的 `createHostAuditFs` 用 `lstat`，`src/cli/audit-fs-node.ts` 对
非 file/dir/link 的条目再 `lstat` 一次并按链接优先归类）。

打包侧：`walkExtrasTree(homeDir, io)` 遇链接即停，只把 `{path, target}` 记进包内载体
`meta/extras/symlinks.json`，**绝不复制它的内容**（`src/adapters/extras.ts:203-232`）。

实测成因（写进代码注释的原话保留在 `src/adapters/extras.ts:203-215`）：一条测试用的
junction 曾被当成真实目录整棵复制，于是它先撞上条目数上限，把真正的用户文件挤掉。三条理由叠起来：

1. 跟随会**越过 home 边界**（链接目标可以在 home 之外），而 extras 的全部语义都建立在
   「包内相对路径与 home 相对路径 1:1」上；
2. 跟随会**重复计数**：同一份内容既是 `extras` 单元又是别的分区内容，导入侧的去重与
   「已存在不覆盖」判据全部失真；
3. 跟随会让**预算不可预测**：一条指向 `node_modules` 或整个磁盘的链接就能吃掉 10000 条目上限，
   而用户看到的失败原因是「东西太多」，不是「有一个链接」。

`node_modules` 在 extras walk 里**任意深度整棵跳过**并记进 `skippedDepDirs`（不是静默丢），
深度上限 `MAX_WALK_DEPTH = 64`（`src/adapters/extras.ts:197`）。

## 4. 四道预算：常量、值与命中后的可见行为

数字全部来自源码，不是估计。

### 4.1 体检遍历（宿主引擎）

| 常量 | 值 | 位置 |
|---|---|---|
| `AUDIT_LIMITS.maxMs` | `30_000` | `src/core/coverage-audit.ts:57` |
| `AUDIT_LIMITS.maxEntries` | `200_000` | 同上 |
| `AUDIT_LIMITS.maxDepth` | `8` | 同上 |

命中 → 报告 `partial`（原因 `budget`）+ `totals.unscanned` 点名目录。CLI 人类摘要直接打印
`partial（budget：未扫 N 项）`，并把前 5 个未扫目录列进「告警」行。

### 4.2 HTTP 出口（`POST/GET /coverage-audit`）

| 常量 | 值 | 位置 | 命中行为 |
|---|---|---|---|
| `AUDIT_MAX_REPORT_ENTRIES` | `50_000` | `src/routes/audit.ts:61` | `413` + `code:'audit-too-large'` |
| `AUDIT_PAGE_LIMIT_MAX` / `AUDIT_PAGE_LIMIT_DEFAULT` | `200` / `200` | `src/routes/audit.ts:64`、`:67` | 夹到 `[1,200]`；分页只切 `entries`，`totals`/`buckets`/`sections` 恒为整份 |
| `AUDIT_ENDPOINT_TIMEOUT_MS` | `45_000` | `src/routes/audit.ts:73` | 外层 `withTimeout` 超时 → 该请求失败，不是空报告 |
| `AUDIT_MAX_BODY_BYTES` | `DEFAULT_MAX_JSON_BYTES` = `64 * 1024 * 1024` | `src/routes/audit.ts:58`、`src/utils/json.ts:10` | 先看 `content-length`：超过即 `413` + `audit-too-large`（不把它误报成「非法 JSON」） |

另外两条**不是预算但同样是「说不清就不说」**：`partial && entries===0` → `200 {ok:false,code:'audit-budget'}`
（一份什么都没扫到的报告不能当「全覆盖」）；出口处再过一次 `parseAuditReport`，不合规 → `500 audit-invalid`。

### 4.3 `--deep` 摘要（CLI 侧车）

| 常量 | 值 | 位置 |
|---|---|---|
| `DEEP_LIMITS.maxFiles` | `20_000` | `src/cli/audit.ts:41` |
| `DEEP_LIMITS.maxBytes` | `256 * 1024 * 1024` | 同上 |
| `DEEP_LIMITS.maxMs` | `60_000` | 同上 |

命中 → 侧车写 `truncation: {reason:'files'|'bytes'|'ms', reached}`，并如实记录「N 条没算」；
`--deep` 但没给 `--out` 时 stderr 明说「摘要只在 `--out` 时落侧车，本次没有出口，对比时不会有内容判定力」。

### 4.4 `extras` 导出（适配器 + 写侧复核）

| 常量 | 值 | 位置 |
|---|---|---|
| `EXTRAS_BUDGET.maxEntries` | `10_000`（派生自 `DEFAULT_ZIP_SAFETY_LIMITS`） | `src/adapters/extras.ts:86`、`src/utils/zip.ts:41-47` |
| `EXTRAS_BUDGET.maxTotalBytes` | `500 * 1024 * 1024` | 同上 |
| `EXTRAS_BUDGET.maxSingleBytes` | `100 * 1024 * 1024` | 同上 |
| `EXTRAS_BUDGET.maxRatio` | `200` | 同上 |
| `EXTRAS_UNIT_CONFIRM` | `{ maxFiles: 200, maxBytes: 50 * 1024 * 1024 }` | `src/adapters/extras.ts:98` |
| `EXTRAS_MAX_HOME_PATH_CHARS` | `259`（判据是 `homeDir.length + 1 + rel.length`） | `src/adapters/extras.ts:107` |

命中行为（三条硬约定）：

1. **单元原子**：一个 extras 单元 = 一个未认领顶层条目；单元内任一文件超限，**整块**剔除，
   单元内每个成员逐条记进 `skipped`（带真实 `bytes` 与原因码），不留半个目录；
2. **写侧复核**：导出前再走 `planZipWrite(entries, limits, unitOf)` 复核压缩比与总量
   （`src/utils/zip.ts:363`），只在包含 `extras` 时调用，被复核条目压缩两遍 —— 这是「导出成功却导不回」
   的既有缺口不再复发的唯一保证；
3. **绝不静默**：超限项进导出报告告警、进包内 `meta/extras/excluded.json`，并合并进
   `manifest.extrasSkipped`（`src/core/exporter.ts:474-475`、`:545`）；单元 >200 文件或 >50 MiB 时
   `listUnits()` 挂 `needsConfirm: {fileCount, sizeBytes}`（`src/adapters/extras.ts:564`）——
   标记由界面决定怎么问，adapter 自己不弹窗。

`manifest.extrasSkipped` 的校验是**宽容**的：非数组 / 字段类型不对只产出一条 `warning`（`path` 恒为
`'extrasSkipped'`），**绝不拒绝包**（`src/schema/manifest.ts:118-152`）。

### 4.5 导入侧「危险目标」：恢复逐项决策（决策页独立分组）

`extras` 的「危险目标」= 启动关键文件（`BOOT_CRITICAL_RELS`：`settings.yaml` / `settings.json` /
`cordis.patch.yml` / `AGENTS.md`）+ 可执行面（`extrasRiskReason()`：`.env*` / `.npmrc` / 私钥扩展名 /
可执行脚本 / 带 `scripts` 的插件清单）+ `plugins/<name>/package.json` 内含 `scripts`。

**判定按大小写折叠**（2026-11-28）：`isBootCriticalRel()`（`src/core/boot-paths.ts`）先折叠 `\`/`./`/`..`
再 `toLowerCase()` 比较，`Settings.JSON` 视同 `settings.json`、`AGENTS.MD` 视同 `AGENTS.md`。理由是落盘语义：
Windows/macOS 的默认文件系统大小写不敏感，备份里的 `Settings.JSON` 写下去就是 `settings.json` 本体，
拿全小写清单做大小写敏感比较会把它判成「普通文件」而放行覆盖（对抗复现：`extras/Settings.JSON` →
`severity:'warning'`、无 `core.extras.dangerousTarget`、`applyItem` 直接写）。取向是**保守**：宁可多给一次
逐项决策，不可少给。反面例外只有一处 —— `src/core/boot-safety.ts` 的启动自洽审计要按**真实文件名**读盘，
仍用 `BOOT_CRITICAL_RELS.includes()` 逐字比较（折叠会去读一个不存在的名字）。

但**真正进决策页这一组的成员比这窄**：`.env` 与私钥扩展名（`.pem` / `.key` / `.keystore`）在
`analyzeImport` 里**先一步**被 `isSensitiveFileName` 判成 `kind:'Error'`（只读错误、任何决议都不写）——
它们连 `conflicts` 都进不来，根本到不了决策页。因此实际会置 `requiresPerItem` 的只有：启动配置
（`.env` 除外）、`.env.local` 一类**带后缀**的环境文件、`.npmrc`、bat/cmd/ps1/exe、含 `scripts` 的插件清单。

2026-11-27 曾把这些目标降级成「只标 `warning`、不再逐项确认」；用户 2026-11-28 明确要求把
「包含可执行文件」这一档的决策**加回来**，并让它单独成组、放在决策页最后。现在的口径：

| 阶段 | 2026-11-27 → 11-28（降级期） | 现在（2026-11-28 起） |
|---|---|---|
| 计划（`analyzeImport`） | 保持基类的 `Create`/`Update`，只把 `severity` 降成 `'warning'`、描述换成 `core.extras.dangerousTargetNotice`；不发 `conflict` 对象 | **本机没有 ⇒ 仍是 `Create`**（没有第二条边可选，不需要决策）；**本机已有且不同 ⇒ `kind:'Conflict'` + `severity:'error'`**，描述用 `core.extras.dangerousTarget`（点名是哪份文件），`target:{adapter:'extras',ref}` 保留；计划阶段不带决议，等用户选 |
| 写侧（`applyItem`） | 没有第二道门，`kind:'Update'` 也算覆盖许可 ⇒ 全局 `strategy:'replace'` 会静默写掉 boot-critical 文件 | `overwriteRequested()` **只认逐项决议**：`resolution === 'useImported' && decidedBy === 'item'`（与 `adapters/plugins.ts` 同口径）；危险目标覆盖已存在文件而未逐项确认时回 `core.extras.needsConfirm` 且**不写**。`strategy:'replace'` 产出的 `Update` 没有 `conflict` 对象、分区级决议是 `decidedBy:'section'` ⇒ 两者都不放行（`src/core/conflict-decisions.ts`） |
| 缺口清单 | 只有 boot-critical 产 `raw-write`（`RAW_WRITE_RELS` 再多一条 `partial-coverage`）；`executable-surface` 不再产出 | 判「真会写」只看计划项：`Create`，或 `conflict:{resolution:'useImported', decidedBy:'item'}`。**会写**的 boot-critical ⇒ `raw-write` +（`isRawRestartRel` ? `partial-coverage` : 无）；**不会写**的一律只报一条 `needsManual`/`executable-surface`（启动关键用 `core.gaps.manual.executableSurfaceUnconfirmed`：「危险目标未写入，需在决策页逐项选择」），既不宣称已按原样写入、也不宣称需重启（H3：适配器拒写时回 `{ok:true, warning:true}`，结果项记 `status:'warning'` 而不是 `'ok'`） |

界面（`src/client/import/ConflictList.tsx` + `src/ui/conflict-groups.ts`）：决策页按分区聚合、**默认全部展开**、
组头 = 分区名（单一映射 `common/section-labels.ts`）+ 计数 + 折叠开关；顺序 = `SECTION_IDS`（applyOrder）→
`unknown` → `danger` 固定最后。危险组标题「包含可执行文件」，每项保留「保留当前 / 使用备份」两侧、
`severity:'error'` 错误徽章与「启动关键」徽章（`import.extras.danger.bootCritical`，仅 boot-critical 文件），
组头另有**只作用于本组**的两个批量按钮（`ConflictCollector.resolveMany`）。顶部两个整批按钮改为
`resolveAll(res, { includePerItem: true })`：用户明确点击时一并覆盖危险项，写出的仍是逐项决议
（`decidedBy:'item'`），不走 `strategy:'replace'` 的隐式放行。其它分区组不给组内批量按钮。

判据是单一实现、两侧同构（parity 由测试钉住）：`src/adapters/extras.ts` 的 `analyzeImport` 危险目标分支、
`applyItem` ③/④ 与 `overwriteRequested`；`src/core/import-gaps.ts` 与 `src/ui/import-gaps-view.ts` 的可执行面
分支都要求 `adapter==='extras'` + `ref` 存在 +（`kind==='Conflict' && severity==='error'`，或启动关键的
`Create`/`Update`），而「会写」只有两种：`kind==='Create'`，或 `conflict` 是逐项 `useImported`（`decidedBy:'item'`）。
两个引擎**不**读执行结果（分析期就被 `extras-import-hooks.ts` 调用、结果页又只有客户端镜像），所以口径按
计划项判定 —— 这与写侧 `overwriteRequested` 是同一判据，不引入第三份真相。

**旧计划（升级前生成的 plan）不再归一**：`normalizeLegacyDangerItems()` 及三处调用已删。旧
sessionStorage 计划里被降级成 `Update` + `warning` 的危险项**不反向升级**，按普通覆盖项保留 ——
写侧只认逐项 `useImported`，所以它们会得到「危险目标未获逐项确认，本次未写入」，**重新生成计划**
（重扫备份）后才会变成可决策的 `Conflict`。这是有意的取舍：旧计划没有 `conflict` 对象，凭描述字符串
反推哪一项该升级等于把「界面文案」当判据。

覆盖的测试（`node --test`）：`src/core/boot-paths.test.ts`（大小写/路径折叠判定与 `README` 里的表逐条对位）、
`src/adapters/extras.test.ts`（三分法 ② 本机无/有两侧形态；写侧闸门「未逐项 useImported 一律不写、`decidedBy:'section'`
与 replace 的 Update 都不算许可」；`extras/Settings.JSON` 对 `settings.json` 必须 error + dangerousTarget）、
`src/core/import-gaps.test.ts`（未确认 ⇒ 只出 `executable-surface`；逐项确认后才出 `raw-write` / `partial-coverage`）、
`src/ui/import-gaps-view.test.ts`（view/core parity，含上述两种形状）、`src/ui/conflict-groups.test.ts`（分组定序）、
`src/ui/conflict-view.test.ts`（`includePerItem` / `resolveMany`）、
`tests/conformance/extras-roundtrip.test.ts` EX-05（空目标机照常写、已存在时 replace 零写入且结果项 `status:'warning'`、缺口码、回滚复原）。

## 5. `extras` 与 `pluginData` 的收录面差异（两个都叫「文件」，判据完全不同）

| 维度 | `extras` | `pluginData` / `pluginAssets` |
|---|---|---|
| 根 | **DSH home**（`$DSH_HOME`） | **系统主目录**（`HostContext.osHomeDir` / `homeFs`） |
| 收录面 | 别的分区**都不认领**的 home 顶层条目，整条带走 | 内置来源表 + 已安装插件自述的 `dsh.dataDirs`（包内声明不构成写入授权） |
| 归属判据 | 静态根首段不在 `EXTRAS_EXCLUDED_TOP_LEVEL` 里，且不是凭据形态、通过严格路径规则（`src/adapters/extras.ts:71`） | 声明表命中 + 不在 `excludeRel`，`role === 'cache'` 的区域**永不收录** |
| 单元粒度 | 一个未认领顶层条目 = 一个单元 | 一个「区域（area）」= 一个单元 |
| 默认勾选 / 同步 | `defaultIncluded:false`、`syncOptIn:'off'`、`portability:'deviceSpecific'`（`src/schema/section-registry.ts:426-446`） | 同左（两个分区都是 deviceSpecific、默认不勾） |
| 包内路径 | `extras/<home 相对路径>`（1:1） | `plugin-data/<home 相对路径>` / `plugin-assets/...` |
| 与分区覆盖的关系 | 只在「没有别的分区认领」处出现，因此 `PARTIALLY_COVERED_BY` 把 `workspaces`/`sessions`/`self` 记为它的部分覆盖来源（`src/schema/coverage-map.ts:150`） | 根不在 DSH home 内，体检的 `profiles` / 结构跳过与它无关 |

一句话：`extras` 的判据是**排除法**（谁都不认领才归我），`pluginData` 的判据是**白名单**
（声明过、且不是缓存才收）。两者都 deviceSpecific，都不默认勾选，都不进同步。

## 6. 为什么载体在 `meta/extras/` 而不是 `extras/`

载体两件：链接结构 `symlinks.json`、排除清单 `excluded.json`
（`src/adapters/extras.ts:129-138`；导入侧读的固定路径是 `meta/extras/symlinks.json`，
见 `src/core/extras-import-hooks.ts:24`）。

撞名是**结构性的**，不是巧合：extras 的包内相对路径与 home 相对路径 **1:1**，所以载体若写作
`extras/symlinks.json`，用户 home 里真的存在一个顶层 `symlinks.json` 时，两件事会变成同一个 zip 条目名
—— 谁覆盖谁取决于读侧去重顺序，而两个方向都错（用户文件被吞，或载体被用户文件顶掉）。
放到 zip 根的 `meta/`（不在任何分区的 `filePrefix` 下）后，「载体」与「用户内容」按构造不可能同名，
且载体仍在 `integrity/checksums.json` 里逐条受校验（`src/schema/coverage-map.ts:263-276`；
exporter 的组装点是 `src/core/exporter.ts:443-447`）。

两条边界必须同时成立，缺一就退化成「静默吞文件」：

- `EXTRAS_META_BASENAMES` 只用于**识别包内载体**，**不**参与「顶层条目是否可收」的判定 ——
  用户的 `symlinks.json` 是普通单元，照常带走（`src/schema/coverage-map.ts:230`、`:276-279`）；
- 写侧显式拒绝载体路径：`isExtrasCarrierRel(ref)` 命中即当内部保留路径拒写
  （`src/adapters/extras.ts:744`；`applyItem` 在 `:671` 起）。

## 7. `--deep` 侧车：能判什么、不能判什么

侧车是**报告旁边的第二个文件**：`<报告>.hashes.json`，形状
`{kind:'dcm-audit-hashes', schemaVersion:1, createdAt, home, algorithm:'sha256', files:{relPath: hex}, truncation, unreadable[]}`
（`src/cli/audit.ts:50-62` 的类型、`:262` 起的校验 —— `kind` / `schemaVersion` / `algorithm` 与 64 位 hex
都校验，坏了 exit 2；`truncation.reached` 是**命中时的实际数值**（条数 / 字节 / 毫秒），不是布尔）。
`--compare` 自动读同名侧车；侧车**不存在**是合法状态（= 没有摘要），不是错误。

判定力（`src/cli/audit-compare.ts:110-170`）：

| 观测 | 结论 |
|---|---|
| 任一侧路径缺失 | `added` / `removed` |
| 桶 / 分区 / 跳过码 / `coverage` 任一不同 | `changed`（reasons 逐项列出） |
| 两侧都有摘要且不同 | `changed`（`content`） |
| 两侧都有摘要且相同 | `unchanged`（不再看尺寸） |
| 都有尺寸但不同、无摘要 | `changed`（`size`）—— 尺寸不同即可证字节不同 |
| 都有尺寸且相同、无摘要 | **`unknowns` + `no-hash`（判不了）**，绝不冒充 `changed` |
| 至少一侧缺尺寸 | `unknowns` + `no-size`（结构行 / 读不出） |

因此「无摘要只能判不了」是**设计结论**，不是能力缺失的借口：同尺寸的两个文件在只看结构时
不可区分，报告必须说「判不了」。侧车里 `hashes` 可用数为 0 时，`--compare` 输出里的
`hashes:{left:0,right:0}` 就是「本次对比没有内容判定力」的机器可读证据。

> **`unchanged` 与 `unknowns` 不互斥**：同一条目可以既记在 `unchanged`（结构逐字段相同）又记在
> `unknowns`（内容判不了）。上面的表描述的是**单条条目落在哪一桶**，不是「四个数组互不相交」。
> 所以「`changed` 为 0」不等于「零差异风险」—— 判不了的部分要去 `unknowns` 里数；
> 人类摘要的结论行也是这么写的：「没有可证差异（但 N 条内容判不了，见上）」。

实测（2026-11-24，一次性探针，home 用 `.tmp/` 里的临时目录以免碰真实档案）：

```bash
mkdir -p .tmp/audit-probe-home && printf 'x' > .tmp/audit-probe-home/notes.txt
node lib/cli/index.js audit --home .tmp/audit-probe-home                      # 结构体检：4 桶摘要 + 「sessions 未纳入」
node lib/cli/index.js audit --home .tmp/audit-probe-home --out .tmp/a1.json --deep   # 同时落 a1.json 与 a1.json.hashes.json
printf 'y' > .tmp/audit-probe-home/notes.txt                                   # 同尺寸改内容
node lib/cli/index.js audit --home .tmp/audit-probe-home --out .tmp/a2.json --deep
node lib/cli/index.js audit --compare .tmp/a1.json .tmp/a2.json                # changed 1，原因「sha256 不同（内容变了）」
node lib/cli/index.js audit --home .tmp/audit-probe-home --out .tmp/a3.json    # 不带 --deep ⇒ 无侧车
node lib/cli/index.js audit --compare .tmp/a1.json .tmp/a3.json --json         # unchanged 1 + unknown 1（code:"no-hash"）
```

观察到的边界：`notes.txt` 这类**未被任何分区认领**的顶层文件在结构体检里落 `unknown`
（`extras` 是 `{dynamic}` 声明，没有静态根可判「已覆盖」），所以「`unknown` 非零」不等于出错。

## 8. 缓存与失效点（60 s）

`COVERAGE_AUDIT_CACHE_TTL_MS = 60_000`（`src/core/coverage-audit.ts:60`）；`createCoverageAuditCache(ttlMs)`
是闭包 TTL 缓存（`:103`），命中返回**同一个对象**。缓存键 = home + 档案名 + `includeSessions` +
预算 + 其他档案名 + 顶层摘要（`topLevelDigest` 用 FNV-1a 折 `name|kind|mtimeMs|sizeBytes`，
符号链接只折 `name|symlink`；`:172`、`:197`）。失效点**代码里只有两处**，都调
`clearCoverageAuditCache()`（`:132`）：① 导出包写出成功之后（`src/core/exporter.ts:553`）；
② 导入执行收尾、且本次确实要写 `extras`（`src/core/analyzer.ts:1028` 的 `extrasGate.willWrite`）。
`clearCoverageAuditCache()` 的注释还写着第三个「`/api/prefs` 写入后」（`src/core/coverage-audit.ts:129-130`），
但当前代码里没有对应调用点 —— 读这段以调用点为准。

为什么要顶层摘要：只按 home 做键的话，用户在 home 里新建/删除一个顶层目录后 60 s 内拿到的仍是旧结论 ——
体检的价值全在「现在到底有什么」，陈旧结论比没有更危险。CLI 一次性进程固定 `cache:null`，
不留跨进程缓存（`src/cli/audit.ts` 的 `runAudit`）。

## 9. 界面加载：SWR 缓存 + 打开环境页才预热（2026-12-10）

用户报「环境页的磁盘占用与覆盖面体检加载太慢」。实测（Windows / NTFS，`node_modules` 的
19,295 个文件当被扫树，串行整树遍历）：

| 动作 | 耗时 | 结论 |
| --- | --- | --- |
| 磁盘占用串行遍历（改造前） | 3.0–5.3 s | 每一屏都要等一整轮 |
| 覆盖面体检串行遍历 | 3.7–4.5 s | 同上，且翻页/切页签重来一遍 |
| 并发 `lstat`（8 / 32 / 128 路） | 1.25–1.35 s（**2.4–4.0 倍**） | 天花板是 libuv 线程池（默认 4 条） |

结论：并发堆不出「秒开」，**不重复扫**才是唯一出路。于是两层改造：

1. **`src/utils/cache/scan-cache.ts`（新）**：stale-while-revalidate + 单飞 + 冷却的缓存原语。
   - 新鲜（`ttl` 内）→ 直接给值，零 I/O；
   - 过期但有旧值 → **立即给旧值**并后台续扫（用户不等第二轮）；
   - 无值 → 等一次真实扫描；并发请求共享同一个 promise（挂载 + 刷新同时打过来只扫一份）；
   - 后台失败保留旧值、只通知；`force()` 才会把失败上抛（用户明确要求重算时不许糊过去）。
2. **路由层接线**：`GET /disk-usage`（ttl 10 s / 冷却 3 s）、`/coverage-audit`（ttl 30 s / 冷却 5 s）。
   两者都支持显式 `fresh`（`GET ?fresh=1` / `POST {fresh:true}`）供「刷新 / 重新体检」用 ——
   否则用户点了刷新却拿到 10 s 前的数字。覆盖面体检的缓存键是 home + 档案 + `includeSessions`
   + 其他档案名 + 预算；**分页发生在缓存之后**，所以翻页也不再触发遍历。注入 `fs`（假文件系统）
   时默认不用缓存：假 fs 与 home 路径没有强对应关系，按路径 memo 会把上个用例的报告喂给下一个。
3. **写操作后 `seed()`**：`POST /disk-usage/cleanup` 的回执直接把「清理后复扫」的结果喂进缓存
   （同一份目录也不再走第三遍），紧接着的 GET 不会回退到清理前的数字。
4. **预热时机 = 打开环境页**（`src/client/environment/EnvironmentPanel.tsx` 的 `warmEnvironmentScans`）：
   面板一挂载就把两份只读体检各打一枪（不等待、失败静默、进程内只打一次）。上一版放在宿主启动后
   3 s / 6 s，等于**没人在看的时候**先扫一遍 19k–200k 个文件的目录树 —— 那几秒 I/O 全砸在用户的
   第一个操作上。现在启动阶段一次都不扫；用户先落在「档案列表」时预热在后台跑，切到
   「维护与诊断」数字已在缓存；直接进维护页时，两枪与卡片自己的请求在宿主侧**单飞**合并，
   仍然只扫一遍。代价：**第一次**打开环境页仍要等一轮（磁盘 ≈1.4 s、覆盖面 ≈3.9 s，19.3k 文件口径）。

实测（12,000 个文件的合成 home，走**路由层**、含 JSON 序列化）：

| 请求 | 冷 | 缓存命中 | 倍数 |
| --- | --- | --- | --- |
| `GET /disk-usage` | 155 ms | **0.4 ms** | ≈417× |
| `/coverage-audit`（第 1 页） | 1 949 ms | **0.6 ms** | ≈3 275× |
| `/coverage-audit`（第 2 页） | — | **0.9 ms** | ≈2 214×（对比冷启动） |

冷路径本身：磁盘占用因「文件 `lstat` 按批并行 + 子区并行」在 19.3k 文件上由 3.1 s 降到 1.4 s
（≈2.2×）；覆盖面体检引擎保持**串行确定性**（预算按条目计、`unscanned` 按队列序，并行会改变
截断结论），它靠缓存 + 预热变快。

## 10. 复查入口

```bash
node --test src/core/coverage-audit.test.ts   # 四桶 / 预算 / 链接 / 缓存 / 未扫清单
node --test src/routes/audit.test.ts          # 分页 / 413 / audit-budget / audit-invalid / 501
node --test src/routes/env-scan-cache.test.ts # SWR：命中不重扫 / fresh 必须重扫 / 翻页不重扫 / 清理后 seed
node --test src/utils/cache/scan-cache.test.ts # 单飞 / 过期先给旧值 / 冷却 / 后台失败保留旧值
node --test src/cli/audit.test.ts             # 侧车 / exit code / 人类摘要四桶
node --test src/cli/audit-compare.test.ts     # 四桶对比 + no-hash / no-size
node --test src/adapters/extras.test.ts       # 收录面 / 单元原子 / 载体路径 / 危险目标
node --test src/ui/coverage-audit-view.test.ts # 未知≠0 / dynamic 单列 / 本页口径
```

以上命令的通过/失败属**当次实测**，不在本文件里存结论（`AGENTS.md` 的验证顺序才是权威）。
