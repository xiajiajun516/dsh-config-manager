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

### 4.5 导入侧「危险目标」：只标 warning，不再逐项确认

`extras` 的「危险目标」= 启动关键文件（`BOOT_CRITICAL_RELS`：`settings.yaml` / `settings.json` /
`cordis.patch.yml` / `.env` / `AGENTS.md`）+ 可执行面（`extrasRiskReason()`：`.env*` / `.npmrc` / 私钥 /
脚本 / 带 `scripts` 的插件清单）+ `plugins/<name>/package.json` 内含 `scripts`。

| 阶段 | 2026-11-27 之前 | 现在 |
|---|---|---|
| 计划（`analyzeImport`） | 强制改写成 `kind:'Conflict'` + `severity:'error'` + `conflict:undefined` ⇒ 冲突页每行都带「需逐项确认」，批量按钮按 `severity!=='error'` 排除它们 | 保持基类的 `Create`/`Update`，只把 `severity` 降成 `'warning'`、描述换成 `core.extras.dangerousTargetNotice`；不发 `conflict` 对象 ⇒ 冲突页不出这些行 |
| 写侧（`applyItem`） | 第二道门 `confirmedPerItem()`（要求 `conflict.resolution==='useImported'` 且 `decidedBy==='item'`），不满足即零写入 | 没有第二道门，只按既有 ④ 判据走：目标已存在、内容不同、又没要求覆盖 ⇒ 跳过并告警；其余照写 |
| 缺口清单 | boot-critical → `raw-write` +（`RAW_WRITE_RELS` ? `partial-coverage` : `executable-surface`） | 只有 boot-critical 产 `raw-write`（`RAW_WRITE_RELS` 再多一条 `partial-coverage`）；`executable-surface` 不再产出 |

依据：用户 2026-11-27 明确要求「移除导入过程中需要逐项确认的限制」。裁决口径是「风险已知、只做提示」——
危险目标的字节按备份内容覆盖；导入前的强制快照与结果页回滚仍覆盖这批写入，所以不留不可逆面。

判据是单一实现、两侧同构（parity 由测试钉住）：`src/adapters/extras.ts` 的 `analyzeImport` 危险目标分支
与 `applyItem` ③ 注释；`src/core/import-gaps.ts` 与 `src/ui/import-gaps-view.ts` 的第 2 分支都要求
`adapter==='extras'` + `kind ∈ {Create, Update}` + `ref ∈ BOOT_CRITICAL_RELS`。

**旧计划（升级前生成的 plan）由客户端归一**：`src/ui/import-extras-view.ts` 的
`normalizeLegacyDangerItems()` 把 `adapter==='extras'` + `kind==='Conflict'` + `severity==='error'` 就地改成
`Update` + `warning` + `conflict: undefined`（敏感文件名 `kind:'Error'` 不动），`src/ui/import-wizard.ts` 在
`confirmCompatibility()` 与执行前重建计划两处套用。客户端那套逐项确认 UI（弹窗、`dangerConflicts`、
`defaultDangerResolutions`、`pendingDangerAdoptions`、`resolveDangerAdoptions`、「需逐项确认」Chip）已随
2026-11-27 的改动删除 —— 旧计划也不会再弹。`ConflictCollector.batchEligible` 仍排除 `severity:'error'`，
但这一集合现在只剩「永不写」的敏感文件项与未知的旧数据。

覆盖的测试（`node --test`）：`src/adapters/extras.test.ts`（三分法 ②：降级 warning + 直接落盘）、
`src/core/import-gaps.test.ts`（needsManual 分组不再含 `executable-surface`）、
`src/ui/import-gaps-view.test.ts`（core/视图 parity + 组内排序）、
`tests/conformance/extras-roundtrip.test.ts` EX-05（默认写入、缺口码只留 raw-write/partial-coverage、回滚删回原状）。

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

## 9. 复查入口

```bash
node --test src/core/coverage-audit.test.ts   # 四桶 / 预算 / 链接 / 缓存 / 未扫清单
node --test src/routes/audit.test.ts          # 分页 / 413 / audit-budget / audit-invalid / 501
node --test src/cli/audit.test.ts             # 侧车 / exit code / 人类摘要四桶
node --test src/cli/audit-compare.test.ts     # 四桶对比 + no-hash / no-size
node --test src/adapters/extras.test.ts       # 收录面 / 单元原子 / 载体路径 / 危险目标
node --test src/ui/coverage-audit-view.test.ts # 未知≠0 / dynamic 单列 / 本页口径
```

以上命令的通过/失败属**当次实测**，不在本文件里存结论（`AGENTS.md` 的验证顺序才是权威）。
