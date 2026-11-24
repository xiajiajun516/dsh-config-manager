# 导出侧无损重打包：会话日志压到 ≈0.5×，导入行为等价

Status: proposed（round 6 = 用户授权的最后一轮；已吸收 round1 15 + round2 9 + round3 9 + round4 12 + round5 8 + round6 6 条，RT6 全部已落实，无 high 未解；待用户批准后进 EXECUTE）
Date: 2026-11-24
Owner: lead（队长）
Slug: 2026-11-24-session-log-repack

## 1. 背景与目标

用户（m00001）：当前对话导出不压缩、包体积很大；要加压缩，但导入时对话必须与以前没有任何差别。

可观察结果（实测 @2026-11-24T19:05+01:00，见 §8 与 `docs/plans/poc-corpus.mjs`；源文件是活会话日志，数字会随 DSH 追加漂移，只用于量级对照）：单份真样本（9,561,800 B / 5069 帧 / 明文 27,966,262 B）在导出包内降到 **4,826,631 B（0.505×）**；全库 399 份合计 **284,429,659 → 149,196,640 B（0.5245×，省 129 MiB）**，命中 397 份（`header-only` 1、`no-gain` 1），**命中文件平均 0.6529×、中位 0.6941×**。把该包导入后，**同 home 重导入该日志仍判 `Skip`、`Conflict` 计数为 0**，且 `npm test` 现有会话用例结论不变。

## 2. 约束与非目标

硬约束：

- 导入行为等价（不是包内字节等价）：包内字节可以变，但「同一份会话」的判定必须容忍「包内重打包字节 vs 盘上原始字节」这组等价（见 D6：在 `analyzeImport` 里补二次判定，**不碰**基类 `comparableContent`）。
- 包内首帧逐字节保留（DSH `assertZstdHeaderFrame`，`.../dsh-session-persistence-jsonl/lib/index.js:2298`：首帧必须「恰好一行 header + `\n` 结尾」）。
- 会话标题必须仍可读：重打包后日志前 1 MiB（`SESSION_TITLE_SCAN_BYTES`）内必须含至少 1 个完整数据帧，装不进就整文件降级（D9）。
- 每个完整帧必须以 JSONL 记录边界结束（同文件 `:1719` `assertCompleteFramesEndOnRecord`）。
- 切块只在字节 `0x0A` 之后切，全程 `Uint8Array`，**不经过 UTF-8 字符串**（防 `\r` 丢弃与非法序列变 U+FFFD）。
- 编码走异步 `zlib.zstdCompress`（promisify），禁止在导出路径用 `zstdCompressSync` 处理整文件（与 `src/utils/zip.ts:175-182` 为 deflate 定下的「不阻塞事件循环」口径一致）。
- 不新增运行时依赖：只用 `node:zlib` zstd（本机 Node v24.13.0，`zstdCompress`/`ZSTD_c_compressionLevel` 实测可用）。
- 同步路径零变化：`compressSessions` 缺省 false；`src/sync/` 里 4 文件 7 处 `adapter.export(...)` 与 1 处 `exporter.export(...)` 都不传该字段。

非目标：

- 不改 ZIP 层（`src/utils/zip.ts` 保持 method=8），不换 method 93 / STORE。
- 不压缩同步快照与自动备份。
- 不改离线 CLI（`src/core/backup-plan.ts` 的 `OFFLINE_BACKUP_SECTIONS` 本就不含 sessions）。
- 不改预览（preview）的实现：预览仍按原始字节给出 `sizeBytes`，它是**上界**（真实包约 0.52×），收益在导出报告里呈现（D7）。

## 3. 决策

**D1 用「会话日志字节级重打包」而非「ZIP 层换压缩算法」。**
备选 A（选中）：解码多帧 → 按字节行边界合并 → zstd L9 重编码为少量大帧，首帧原样。
备选 B（否）：ZIP 条目改 `method=93`（zstd）。收益 0.39×（单帧 L19），但需改 `zip.ts` 读写两侧、导入侧新增编码步骤与新失败面、外部工具兼容性下降。
备选 C（否）：会话日志条目改 STORE。只省 CPU、体积不变，与目标无关。
备选 D（部分采纳）：只对 ≥256 KiB 的日志重打包。收益相近但多一条分支与一类「为什么这个没压」的疑问；`no-gain` 回流已能兜住小文件，故不设阈值；若导出耗时超标，优先加 `REPACK_MIN_BYTES=256 KiB` 作为调参手段。
选 A 原因：改动面收敛在导出适配器 + 一个纯函数模块，ZIP 与导入侧零改动，0.505× 已足够。

**D2 参数 = 4 MiB 明文块 + level 9。**
实测（同一真样本，@2026-11-24T19:05+01:00）：L3 5,534,943 B / 94 ms；L6 5,007,679 B / 230 ms；**L9 4,826,577 B / 484 ms**；L12 4,778,263 B / 852 ms；L19 4,412,052 B / 6,495 ms。选 L9：L9 之后曲线趋平，再升一级只省 1% 却多花一倍时间。块大小同理：256 KiB→L19 5.47 MB、1 MiB→4.86 MB、4 MiB→4.41 MB、16 MiB→3.84 MB，但 16 MiB 单块内存与延迟陡增，4 MiB 是拐点。三个常量集中在模块顶部。
**统计口径**（别把这里的绝对值当断言）：`after` = 首帧（原样，182 B）+ 各 4 MiB 明文块按 `ZSTD_c_compressionLevel:9` + `ZSTD_c_checksumFlag:1` 编码后之和，块在字节 `0x0A` 之后切；同一参数两次实测得 4,826,577 与 4,855,225（差 0.6%，来自样本被 DSH 持续追加内容），故验收只用区间上限 `≤0.60×`，不钉绝对值。

**D3 落点在 `SessionsAdapter.export`，且在 `coupleSessionParents()` 之后。**
理由：连带补进来的父对话日志同样吃压缩；不碰基类 `file-collection.ts` 的 collect，`src/adapters/file-collection.test.ts:280-323` 的 preview/export 逐项相等断言不受影响（preview 走 `mode:'size'`，不读内容）。

**D4 开关 `ExportOptions.compressSessions?: boolean`，缺省 false。**
理由：`src/sync/` 里 4 文件 7 处 `adapter.export({ includeSecrets: false })`（`apply-bundle.ts:97`、`local-changes.ts:36`、`round-export-cache.ts:29` 与 `:34`、`sync-engine.ts:590`/`:1107`/`:1826`）+ `backup-scheduler.ts:285` 的 `exporter.export(...)` 都不传该字段；缺省开会让同步每轮重打包。GUI 装配点（`src/index.ts:2909-2917`）显式传 true；`src/index.ts:2987` 的 `adapter.export(host, { includeSecrets: false })`（预览摘要缺失时的内容态 fallback）**不传**该字段，保持 fallback 与主路径字节可比。

**D5 降级优先于收益。**
任何异常一律原样搬运 + 计数 + 一条 warning，导出照常成功。降级矩阵见 §7。

**D6 一致性口径：只在 `analyzeImport` 里补一次「解帧等价」判定，绝不覆写 `comparableContent()`。**
包内字节变了，而基类六态是按字节哈希比对（`src/adapters/file-collection.ts:395-408`），所以同 home 重导入会把每条被压缩的日志从 `Skip` 翻成 `Conflict`。
**为什么不能覆写 `comparableContent()`**：它的返回值**同时就是导出载荷**。`file-collection.ts:242-247` 的注释写明「身份内容（`comparableContent` 的返回值）同时作为**导出载荷**写出」，实现是 `const identity = mode === 'content' ? this.comparableContent(member.relPath, read.data) : read.data`，然后 `:253 data: identity`。覆写它 = 把 27.9 MB 明文写进 `.jsonl.zstd`，包体积暴涨且 DSH 读不出会话（rt2-1 实测判据见 §9）。
因此落点改为**新增覆写** `SessionsAdapter.analyzeImport(data, ctx)`（该类目前没有这个覆写）：先 `const items = await super.analyzeImport(data, ctx)`，随后只对 `kind === 'Conflict'` 且 `isSessionLogFileName(name)` 的项做二次判定 —— 用 `ctx.target.fs.readFile()` 取盘上字节，两侧都走 `zstd-repack` 模块的 `decodeZstdFramesToPlain()`；两边都解得出且 `Buffer.compare === 0` → 改判 `kind: 'Skip'`、`description: msg('adapter.fileSame', …)`，并累加 `repackedEqual` 计数供报告引用。任一侧解帧失败 / 非 zstd / 超闸门 → **保持 `Conflict`**（绝不把「判不出来」当成相同）。
快路径：`super` 已判 `Skip` 的项不进入解帧（字节相同已足够），只有真 Conflict 才付解码成本；收敛后盘上字节 == 包内字节，基类首判即 `Skip`，零解码。
实施细则（rt2/rt3 逼出来的四条，缺一条就出错）：
- **只动 `kind === 'Conflict'`**：`Error`（reserved-internal-namespace 拒绝项）/ `Create` / `Skip` 原样保留，一个字都不改。
- **文件名取 basename 且转 posix**：`isSessionLogFileName(toPosixRel(file.relativePath).split('/').pop() ?? '')`，与 `compareSessions`（`src/adapters/sessions.ts:531-533`）同口径；直接用含目录段的 `relativePath` 会让判定恒假、二次判定永不生效。
- **计数载体是 `WeakMap<ImportContext, number>`**（`repackedEqual`），与既有 `writtenSessionFiles`/`writtenSessionUnits`（同文件 `:43`/`:53`）同形：宿主每个进程只建一次适配器实例，实例字段会跨导入累积。
- **已解码字节预算口径独立**：新增常量 `COMPARE_MAX_DECODED_BYTES = 64 MiB`，累加的是**解码后的明文**字节；它**不等于**既有的 `COMPARE_MAX_BYTES`（同文件 `:86`，64 MiB，累加的是 `log.data.byteLength` 压缩字节，见 `:552`/`:566`）。两者换算实测 ≈1:2.93（本样本 9,561,800 → 27,966,262），即 64 MiB 明文预算 ≈ 18 份本样本日志。超预算即停止二次判定、剩余项保持 `Conflict` 并计数（不静默）。
- **判定结果不受勾选序列影响**：预算按「本包内所有待二次判定的 `Conflict` 项按 `relativePath` 字典序」消耗，不按遍历顺序；同一份包用任意勾选顺序跑 `analyzeImport`，任一文件的 `kind` 必须相同（A2 ⑪ 钉死）。
- **计数与解码观测走可选注入**：`SessionsAdapter` 新增可选构造参数 `deps?: { onDecode?: () => void }`（缺省 `undefined`，生产装配零变化），`analyzeImport` 每次调用 `decodeZstdFramesToPlain()` 前触发一次。**`onDecode` 的计数寿命 = 一次 `analyzeImport` 调用**（进入函数即清零内部计数，跨调用不累加，rt5-6）；`repackedEqual` 另用 `WeakMap<ImportContext, number>` 累计（寿命 = 一次导入操作）。两条计数互不共用变量：A2④ 用**局部** `new SessionsAdapter({ onDecode })` 断言解码次数为 0，A2⑨ 用 WeakMap 断言跨 `ImportContext` 不累加。不 stub 模块函数、不用模块级可变计数器（会与 `node:test` 并发/实例复用冲突）。
- 改判 `Skip` 时显式写 `description: msg('adapter.fileSame', …)`，**不伪造 `target`**（`Skip` 本就不进 `applyItem`，`src/core/backup.ts:58-64` 的 `planItemWritesTarget` 也随之不再为它做导入前快照）。
契约不变：`applyItem` 写盘后再分析必须是 `Skip`（同文件 `:356`）—— 写盘后盘上就是包内字节，天然满足。

**D7 预览体积口径不变，收益在导出报告呈现。**
`preview()` 走 `collect(ctx, options, 'size')` 只读 stat，不读内容（`file-collection.ts:146-160`）；让 sessions 覆写 preview 去真压一遍会把「约 X MB」从毫秒级变成秒级，并破坏 preview/export 逐项相等断言。因此：**预览仍显示原始字节，它是上界而非预测值**（实测全库真实包 = 0.5245× 预览值，单样本 0.505×），UI 文案不得暗示「这就是将写入的大小」。导出报告的 `section.warnings` 追加 `已重打包 N 个会话日志：before → after（省 saved）；M 个保持原样`，与既有 `export.sessionsWorkspacesCoupled` 同一条汇聚链（`src/core/exporter.ts:388` → report，不进 manifest）。A2 ⑫ 钉住「preview.sizeBytes ≥ 包内该分区字节合计 且 ≤ 源字节合计」。

**D8 编码异步、单文件流式。**
`repackSessionLogZstd` 为 `async`：解一帧即并入当前块，块满（≥4 MiB）就以 `await promisify(zstdCompress)` 编码并释放；明文驻留上限 ≈ 1.5 个块。双层闸门：输入 >64 MiB 或累计明文 >256 MiB（与 `MAX_FILE_SECTION_BYTES` 同量级）→ 原样搬运 + 计数。输出前做字节级 round-trip 校验（重新解帧拼接 == 输入各完整帧拼接），不等则整体降级。

**D9 首数据帧必须装进标题读取窗口，否则会话标题会退化成 id。**
`src/core/session-title.ts:24 SESSION_TITLE_SCAN_BYTES = 1 MiB`，`:114` 只读前 1 MiB（`:64 handle.read(buffer, 0, max, 0)`），`:85-91` 只遍历 `scanZstdFrames()` 返回的**完整**帧。风险形态：若首数据帧大到使窗口内只剩 182 B 的 header 帧 → `titleFromBytes` 返回 null → 会话列表回落成 unitId。**这正是「导入后跟以前一样」的反例**。
实测澄清（rt4-5）：本样本 4 MiB 明文块在 L9+checksum 下只压到 **776,405 B**，`182 + 776,405 = 776,587 ≤ 983,040`（= 1 MiB − 64 KiB），**本样本不会触发减半**；但高熵内容（已编码数据、压缩过的附件文本）能超过阈值，所以自适应分支必须实现，不能因为本样本不触发就省掉。
修法（不碰 `session-title.ts`）：首块自适应 = **丢尾部帧重编**，不是「把明文减半」（rt5-4：块边界只能落在帧边界，减半对**单帧**是空转）。步骤：① 按 `REPACK_BLOCK_BYTES` 装满首块并编码；② 若 `headerLen + 块字节 > SESSION_TITLE_SCAN_BYTES - 64 KiB`，把首块**末尾的帧退回流**（**FIFO 原序回推**，重编时首块只取原 n 帧中的前 `ceil(n/2)` 帧，其余帧不得进入本块，rt6-2）、帧数砍半后重编（最多 4 次）；③ 若此时首块只剩 **1 帧**且仍超阈值 ⇒ **直接判 `title-window` 整文件降级**，不再循环（单帧不可再分）；④ 若 4 次用尽、首块仍 >1 帧且仍超阈值 ⇒ 同 ③ 整文件降级（rt6-2 补的第 5 个出口，与 §7 表一致）；⑤ 退回流里的帧继续按 4 MiB 规则切块，**只有首块可能 < 4 MiB**，且帧顺序必须与输入完全一致（A5 的 `equal` 会抓住任何重排）。A2 ⑤a 在真样本上断言 `headerLen + 第一数据帧长 ≤ 983,040` 且窗口内 ≥1 完整数据帧；A2 ⑤b 用「N 个小帧 + 合计 4 MiB 高熵」真正触发丢帧重编；A2 ⑤c 用「单帧 4 MiB 随机字节」钉住 ③ 的直接降级。

## 4. 执行计划

| # | 步骤 | 写作用域 | 依赖 | 预计 | 验收 |
|---|------|----------|------|------|------|
| S1 | 重打包纯函数（async）+ 单测：首帧不变、字节级往返、行边界、6+ 降级分支、幂等。**`src/utils/zstd-repack.ts` 及其 import 的模块不得使用 `enum`/`namespace`/参数属性等需要 transform 的 TS 语法**（POC 直接 `import` .ts 走 Node strip-only 类型擦除） | `src/utils/zstd-repack.ts`<br>`src/utils/zstd-repack.test.ts` | — | 40m (草案) | `node --test src/utils/zstd-repack.test.ts` 退出码 0；输出 `ℹ fail 0` 且 `ℹ tests N` N≥20（口径见 §7 用例计数） |
| S2 | 开关字段 + 适配器挂钩（替换 data / 重算 contentHash / 计数与 warning）+ **覆写 `analyzeImport` 做解帧等价二次判定**（禁止改 `comparableContent`）+ 适配器测试（含重导入判 Skip、包内仍 zstd 魔数、Conflict 项才解码） | `src/core/types.ts`<br>`src/adapters/sessions.ts`<br>`src/adapters/sessions.test.ts` | S1 | 45m (草案) | `node --test src/adapters/sessions.test.ts` 退出码 0；含 `fail 0`；含重导入 Skip 用例 |
| S3 | 文案 zh/en（成功一条 + 降级一条），**落在 `src/core/messages-core.ts`（`core.` 前缀的追加目录，`registerMessageCatalog` 注册）**，因此 `src/core/engine-locale.test.ts` 的冻结指纹（`BASELINE_KEY_COUNT`）无需改动；仅当无法落 `core.` 目录时才改 `messages.ts` 并同步追加基线 | `src/core/messages-core.ts`<br>`src/core/messages.test.ts`<br>`src/core/engine-locale.test.ts` | S2 | 25m (草案) | `node --test src/core/engine-locale.test.ts src/core/messages.test.ts` 与 `node --test tests/i18n-hardcoded-guard.test.ts` 均退出码 0 |
| S4 | GUI 传参 + 证据文档 + AGENTS 一行判据（≤300 B）+ 契约文档（**必须改 `bundle-format-v1.md:85` 与 `:504` 两行的「真实文件（递归）」措辞 + 新增一节说明三点**，rt6-6）+ 版本四处（目标 0.13.0）+ CHANGELOG | `src/index.ts`<br>`CHANGELOG.md`<br>`docs/evidence/sessions-import-export.md`<br>`docs/contracts/bundle-format-v1.md`<br>`AGENTS.md`<br>`package.json`<br>`package-lock.json`<br>`docs/contracts/compat-matrix.md` | S2, S3 | 50m (草案) | `npm run typecheck` 0；`node scripts/check-doc-versions.mjs` 0；`node scripts/check-agents-budget.mjs` 0；`grep -c "重打包" docs/contracts/bundle-format-v1.md` ≥ 2（两行措辞 + 新增节） |
| S5 | 全量回归 + 真样本 POC（只读；POC 脚本写 `docs/plans/poc-repack.mjs`，不写仓库源码；**在未跑 typecheck 的干净树上也必须能直接跑通**）+ 全库统计（复用已提交的 `docs/plans/poc-corpus.mjs`：399 份 before/after 合计、命中数、平均/中位 ratio、各降级分支命中计数；实测基线 284,429,659 → 149,196,640，0.5245×，397 命中，27.9 s） | `docs/plans/poc-repack.mjs`、`docs/plans/poc-corpus.mjs`（补断言 + 退出码，rt5-3） | S1–S4 | 30m (草案) | A3–A12 全绿；S5 统计写入计划文件末节 |

写作用域互斥：S1 独立目录；S2 只碰 `src/core/types.ts` 与 `src/adapters/sessions*.ts`；S3 只碰字典与指纹；S4 的共享文件（版本四处、CHANGELOG、AGENTS、契约）不与任何步骤重叠；`src/index.ts` 不在 S2 内。串行执行（S1→S2→S3→S4→S5）：步骤间强依赖，拆并行只增加协调成本。

## 5. 资源与工具

- 命令：`npm run typecheck`、`npm test`、`npm run build`、`node --test <file>`、`node scripts/check-doc-versions.mjs`、`node scripts/check-agents-budget.mjs`、`node docs/plans/poc-repack.mjs`、`node docs/plans/poc-corpus.mjs`。
- 样本（只读引用，不复制进仓库）：`C:/Users/yzbtdmz1/.dsh/sessions/--D-Projects-personal-dsh-config-manager--/session-c87e336f-32bc-4a2e-b589-52fc9a965ffe/session.v4.jsonl.zstd`。
- Node v24.13.0 可直接 `import './src/utils/zstd-frame.ts'`（已实测 `ts-import-ok`），POC 脚本无需构建。
- **编码器不复用 `encodeZstdFrame`**：`src/utils/zstd-frame.ts:118-126` 的 `encodeZstdFrame(data)` 签名没有 level 参数，内部走 `zstdCompressSync` 且只带 checksumFlag（= L3）。S1 必须在 `src/utils/zstd-repack.ts` 内自建异步编码 `promisify(zlib.zstdCompress)(buf, { params: { [ZSTD_c_compressionLevel]: 9, [ZSTD_c_checksumFlag]: 1 } })`；`src/utils/zstd-frame.ts` 保持零改动（写作用域不变）。复用 `scanZstdFrames`/`decodeZstdFrame` 即可。
- 凭据：无。
- 成员：本单串行自做；红队 / 审计 / 对抗各 1 个独立上下文。

## 6. 交付物与验收标准

- [ ] **A1** `node --test src/utils/zstd-repack.test.ts` → 退出码 0，输出含 `ℹ fail 0` 与 `ℹ tests N`（**N ≥ 20**，按名点齐：§7 的 13 个 reason 各一条 + 5 种输入形态各一条（CRLF / 非 UTF-8 / 恰好 64 MiB / 末块恰好 4 MiB / 首帧超 4 MiB）+ `first-frame-identical`（`Buffer.equals`）+ `byte-roundtrip`）。只数总数不点名的用例集视为未达标：少写 5 种输入形态仍能凑够 20。
- [ ] **A2** `node --test src/adapters/sessions.test.ts` → 退出码 0 且含 `ℹ fail 0`；必须覆盖：①「包内为重打包字节、盘上为原始字节 → `analyzeImport` 判 `Skip`，且 `repackedEqual` 计数为 1」；②「开关 false 时包内字节与源相等」；③「重打包后包内条目仍以 zstd 魔数 `28 B5 2F FD` 开头、字节数 ≤ 源文件」（反向钉住 rt2-1：载荷不得变明文）；④ 快路径 —— 未压缩的老包（包内==盘上）二次判定解码次数为 0（经 `deps.onDecode` 注入计数，不 stub 模块函数、不用模块级计数器）；⑤a 标题窗口（真样本）—— `headerLen + 第一数据帧长 ≤ 983,040` 且窗口内 ≥1 完整数据帧；⑤b 标题窗口（合成多帧高熵）—— **N 个小帧**（每帧 ≤64 KiB、合计明文 4 MiB）的随机内容，真正触发首块**丢尾部帧**重编，重编后仍满足同一上界；⑤c 单帧不可减半（rt5-4）—— **单帧**明文 4 MiB 随机字节，期望整文件 `title-window` 降级且首帧逐字节不变（减半对单帧是空转，必须直接降级而不是循环 4 次）；⑥ 超预算 —— 累计解码超 `COMPARE_MAX_DECODED_BYTES`（64 MiB 明文）时剩余项保持 `Conflict` 且计数非零、零写入；⑦ reserved-internal-namespace 路径仍产出 `kind:'Error'`（二次判定不得碰它）；⑧ 带子目录的 relPath 仍能命中 `isSessionLogFileName`；⑨ 同一适配器实例连续两次导入（不同 `ImportContext`），`repackedEqual` 不累加；⑩ **复核门（三态，rt5-2）** —— `const r = await verifySessionLogBytes(repackedBytes)`（`src/utils/session-verify.ts:760`）；判据 `assert.ok(r.verified === true || r.reason === 'unavailable', JSON.stringify(r))`。**类型里没有 `ok` 字段**（`:177-179` 是 `{verified:true,...} | {verified:false, reason, equivalentToReadPath:false}`）；不传 `options.catalog` 时必然 `:771` 返回 `{verified:false, reason:'unavailable'}`，这是**未验证不是通过** ⇒ 测试里打印 `session-verify: unavailable（未验证）`，A2 的该项在报告里记 **NOT VERIFIED**，不得记 PASS；要真验只能显式传从 `installAnchor` 解析出的真实 catalog，属非 hermetic 真机口径、不进 CI。**禁止**注入 stub catalog（`decodeRow()`/`finish()` 对任何输入都不抛 ⇒ 恒真假绿）；⑪ **顺序无关** —— 同一份包用两种勾选顺序跑 `analyzeImport`，逐项 `kind` 序列完全相同（预算按 `relativePath` 字典序消耗）；⑫ **预览上界** —— `preview.sizeBytes ≥ 包内该分区字节合计` 且 `≤ 源字节合计`，且 preview 的 `warnings` 不含重打包收益条。
- [ ] **A3** `npm run typecheck` → 退出码 0，无 `error TS`。
- [ ] **A4** `npm test` → 退出码 0（含 `packaging-contract` 的 V-1、`engine-locale` 指纹）。
- [ ] **A5** `node docs/plans/poc-repack.mjs` → 打印 `before=<measured> after=<N> headerEqual=true equal=true framesOut=<M> ratio=<R> firstDataFrame=<F>`（`before` 必须是脚本现测的值：源文件是**活会话日志**，DSH 仍在追加，写死会漂移，rt5-7）；`F` 的**定义 = 输出包内最大单帧的解压后字节数**（不是压缩后长度）。脚本内断言：`N ≤ 5,740,800`（0.60×，本样本专属上限，不是通用性质）、`R ≤ 0.60`、`headerEqual && equal`（`equal` = 解帧字节流逐字节相等，不是文本相等）、`1 + floor(plainBytes / (B + F)) ≤ M ≤ floor(plainBytes / B) + 2`（切块允许每块超冲至多一个完整帧；`+2` 容纳首块可能被 D9 减半）。**再加第二条 corpus 断言（必须靠退出码，不靠人眼看 JSON）**：`node docs/plans/poc-corpus.mjs; echo exit=$?` 必须 **exit=0 且输出含 `[poc-corpus] PASS`**；若输出是 `[poc-corpus] SKIP (files=… < 100)`（rt6-1：新装/CI 机器日志不足），本项记 **NOT VERIFIED（样本不足）**，不得记 PASS —— 样本不足与压缩率回归是两种红，不能混。脚本末尾已加（rt5-3，S5 写作用域含该脚本）：`MIN_FILES` 守卫 → `MAX_RATIO`/`MIN_GAINED_FRACTION` 阈值 → 非空则 `console.error` + `process.exit(1)`。实测参考值（@2026-11-24T19:05+01:00，只作对照不作判据）：`corpusRatio 0.5232`、`gained 397 / files 399`、`before 284,429,659 → after 149,196,640`。
- [ ] **A6** `node scripts/check-doc-versions.mjs` → 退出码 0，且 `node -p "require('./package.json').version"` 输出正好 `0.13.0`。
- [ ] **A7** `npm run build` → 退出码 0；`node --test src/client/bundle-selfcontained.test.ts` → 退出码 0。
- [ ] **A8** 三条**独立**断言都要真跑并各自退出码 0：① `bash -c 'test -d src/sync'`（证明目录存在，避免后面那条被 `&&` 短路成空跑）；② `bash -c 'test -d src/sync && ! grep -rq "compressSessions" src/sync/'`（零命中）。不得合并成一条 `test -d X && grep -rq P X; test $? -eq 1`：目录不存在时 `test -d` 失败使 `&&` 短路返回 1，`test 1 -eq 1` 照样通过（rt3-4 实测 exit=0）。命中时先 `grep -rln` 打印文件清单再失败；③ **语义判据（rt6-4 收紧：计数不够，必须判行号落点）**：`grep -n compressSessions src/index.ts` 输出的**每一个行号**都必须落在 `2905..2940`（`exporter.export({…})` 实参块内），且 `sed -n '2960,3010p' src/index.ts` 区间内**零命中**（`:2987` 的内容态 fallback 不得带该字段）。可执行：`node -e "const L=require('fs').readFileSync('src/index.ts','utf8').split('\n');const hits=L.map((l,i)=>l.includes('compressSessions')?i+1:0).filter(Boolean);if(!hits.length)process.exit(1);if(hits.some(n=>n<2905||n>2940))process.exit(1)"`（命中为零也算失败：说明开关根本没接上）。报告里贴 `grep -n` 原文与命中行号。
- [ ] **A9** `node --test tests/conformance/roundtrip.test.ts` → 退出码 0（bundle 格式契约重跑，现有 18 条全绿）。通配只许写 `node --test "tests/conformance/**/*.test.ts"`：直接 `node --test tests/conformance/*` 会因 `README.md` 报 `TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".md"`（退出码 1）。**新增用例写在 `tests/conformance/roundtrip.test.ts` 里，不写进 `corpus.ts`**（rt5-5：`tests/conformance/corpus.ts` 是构造器模块，只有 `BundleMutation { manifest?, extraEntries?, recomputeChecksums? }` 与 `rebuildBundle(srcZipPath, outZipPath, mutation)`（`:40-80`），没有语料表；往里加导出会变成没有 `test()` 消费的死代码）。用例形如 `test('重打包包 × 原始 home：导入判 Skip', async () => { const out = await rebuildBundle(baseZip, outZip, { extraEntries: [{ name: 'sessions/<rel>', data: repackedBytes }] }); … })` —— 靠 `rebuildBundle` 的同名条目覆盖（`corpus.ts:55-60`）+ 自动重算 `integrity/checksums.json`（`:66-72`），不许让 `corpus.ts` 承担用例语义。**前置条件（rt6-3，否则用例测不到它声称的路径）**：现有 fixture 里没有 sessions 分区 —— `tests/conformance/roundtrip.test.ts:47-49 FIXTURE_SECTIONS` 七项不含 `'sessions'`，`:123` 的 `.export({ only: FIXTURE_SECTIONS })` 因此不会产任何 `sessions/**` 条目，`:84-109 seedSource` 也不写会话日志 ⇒ 直接 `rebuildBundle` 只能「新增」不能「同名覆盖」，包里也没有 sessions 分区与计数，与真实导出包不同构。做法：给 `exportBaseline`（`:112-124`）加可选 `sections?: SectionId[]`（缺省 `FIXTURE_SECTIONS`，不影响现有 18 条）；用例内先 `ctx.fs.writeFile('sessions/<rel>', zstdBytes)` 再 `exportBaseline(src, baseZip, { sections: [...FIXTURE_SECTIONS, 'sessions'] })`，之后才 `rebuildBundle(baseZip, out, { extraEntries: [{ name: 'sessions/<rel>', data: repackedBytes }] })`。另：manifest 只在传 `mutation.manifest` 时改写（`corpus.ts:62-64`），sessions 分区的计数由 `exportBaseline` 自带，不手工伪造。
- [ ] **A10** `node scripts/check-agents-budget.mjs` → 退出码 0，`AGENTS.md` ≤ 28672 B。
- [ ] **A11** 导出报告：在 `src/adapters/sessions.test.ts` 内用 `exporter.export(...)` 走一次真实导出到内存/临时目录，再用 `src/utils/zip.ts` 读回。`warnings` 是**已本地化成品文本**（`ExportReport.warnings: string[]`，`exporter.ts:388` 只搬 string），**不引入 key 通道、不改 `ExportReport` 类型**。断言三条（缺一即假绿，rt5-1）：
  ① `const expected = zhMsg('export.sessionsRepacked', { files, before, after, saved, kept })`（`src/core/messages.ts:1166` 的 `zhMsg`，测试默认 zh；**没有 `msg` 这个导出**，写 `msg(...)` 会 typecheck 失败）。**五个参数一律传原始整数**（个数/字节数），实现必须把**同一组整数**同时用于 `msg()` 与 `section.counts`（`engine-locale.ts:157-159` 的 `interpolate` 只做 `String(value)`，不做单位换算）；**不得在文案侧把字节格式化成 `12.3 MB`** —— 否则测试要么把数字写死进代码、要么被迫弱化 ④（rt6-5）；
  ② `assert.ok(expected !== 'export.sessionsRepacked')` —— 钉住字典条目真的加进去了（未知键回退键名本身，不查这条时漏加字典也能通过）；
  ③ `assert.ok(!/\{\w+\}/.test(expected))` —— 钉住占位符全部插值（`engine-locale.ts:157-159` 对缺失参数保留原样 `{name}`）；
  ④ `assert.ok(report.warnings.some((w) => w === expected))`。
  不写「语言切换自动跟随」——`zhMsg`/`msgOf` 不过滤 locale，做不到；需要 en 覆盖就单开一条用例显式 `setEngineLocale('en')` + `engineMsg(...)`。`sizeBytes` 取自实际 ZIP `stat`（`src/core/exporter.ts:521/539`），包内该会话条目字节 ≤ 源文件 0.60×。不做真实 home 导出。
- [ ] **A12** 隔离往返：不写真实 `$DSH_HOME/sessions`（用 `src/adapters/sessions.test.ts` 的内存 target fs），由 A2 的 Skip 用例承担；真实 home 导入只做人工确认并标 `NOT VERIFIED`。

## 7. 降级矩阵（**只收 `reason` 枚举里的 13 条代码分支**；命中即原样搬运 + 计数 + 一条 warning，导出不中断）

| 触发条件 | reason | 行为 |
|---|---|---|
| 无 zstd 魔数 / 非 `.jsonl.zstd` | `not-zstd` | 原样 |
| 运行环境无 zstd 能力（`zstdAvailable()` 为 false，`src/utils/zstd-frame.ts:41`） | `no-zstd` | 原样（与既有 `export.attachmentsNoZstd` 同一现象） |
| 0 帧、或空文件（0 字节） | `no-frames` | 原样 |
| 末尾有半帧（`tornStart` 有值：导出期间 DSH 仍在写） | `torn-tail` | 原样（**不截断尾部**，整文件搬运） |
| 首帧解出不是「单行 + `\n` 结尾」 | `header-not-single-line` | 原样 |
| 只有 header 一帧 | `header-only` | 原样 |
| 解帧抛错、非法序列 | `decode-failed` | 原样 |
| 输入 ≥ 64 MiB | `too-large` | 原样（边界统一为 `>=`，S1 常量注释、A1 用例、本表三处同一判据） |
| 首块只含 1 帧且压缩后 ≥ 983,040 B；或丢帧重编 4 次后仍装不进标题窗口 | `title-window` | 原样（见 D9；宁可放弃收益，不让标题退化） |
| 累计明文 > 256 MiB | `plaintext-too-large` | 原样（流式中止，已分配块释放） |
| 任一帧明文不以 `\n` 结尾 | `frame-not-on-record-boundary` | 原样 |
| 重打包后 ≥ 原始（含恰好相等） | `no-gain` | 原样 |
| 输出 round-trip 校验不等 | `roundtrip-mismatch` | 原样 |

补充输入形态（A1 必须覆盖）：CRLF 行尾（`\r\n` 原样保留，只按 `0x0A` 切）、非 UTF-8 字节序列（全程字节操作，不得出现 U+FFFD）、单文件恰好 64 MiB（`>=` 边界，走 `too-large`）、末块恰好 4 MiB、首帧超 4 MiB。
**用例计数口径**：本表 13 种降级形态（`foreign-imported-by-old-version` 是跨版本现象，不产代码分支、不计入）+ 上述 5 种输入形态 + 首帧 `Buffer.equals` + 字节级往返 = **≥20 条**；S1、A1 与本节引用同一份编号，不再各写一个数字。

### 7.1 跨版本现象（不产代码分支、不产 warning、不计入上表 13 条）
新包被**旧版本插件**（v0.12 及更早，按包内字节哈希比对、无二次判定）导入时：每份重打包日志都会判 `Conflict`（默认不覆盖），需逐项确认。本版本导入自己产出的包不受影响；旧版本导入未重打包的包不受影响。这一点必须写进 `docs/contracts/bundle-format-v1.md` 与 `docs/evidence/sessions-import-export.md`，不写成 reason 枚举。

## 8. 风险与应对

| 风险 | 触发条件（怎么知道发生了） | 应对 |
|------|--------------------------|------|
| 重打包后同 home 重导入被判 Conflict | A2 的 Skip 用例失败；或真实导入里该日志行显示「不同」 | D6 的 `analyzeImport` 二次判定是修法（**不得改 `comparableContent`，那会把明文写进包**）；解帧失败时保持 Conflict，不谎报相同 |
| 首帧被改写导致 DSH 拒读 | 导入后会话打不开；或 A5 的 `headerEqual=false` | 首帧不重建，直接复用原字节；A1 有 `Buffer.equals` 断言钉死 |
| 帧切在记录中间 | DSH 读日志抛 `assertCompleteFramesEndOnRecord`；或 A5 的 `equal=false` | 只在 `0x0A` 之后切块；任一帧不以 `\n` 结尾则整文件降级 |
| 导出期间事件循环被阻塞 | 导出时 `/progress` 不再按秒更新、web 面卡顿 | 编码走异步 `zstdCompress`（D8）；仍卡则把 `REPACK_BLOCK_BYTES` 降到 1 MiB 让出更频繁 |
| 导入侧二次判定成本（每份日志双解码） | 全库实测 399 份明文合计 986.9 MB（1.88 GiB 双侧）；单侧全库解码 6.5 s 量级 | 预算 `COMPARE_MAX_DECODED_BYTES = 64 MiB` 明文 ≈ 18 份本样本日志，超出即保 `Conflict` 并计数；真机若整轮导入超 30 s，把预算降到 16 MiB 或只对 ≤8 MiB 的日志做二次判定 |
| 会话标题退化（rt3-1 的真 high） | 导入后列表里该会话显示 id 而不是标题 | D9：首块自适应装进 1 MiB 标题窗口；A2 ⑤ 机械断言窗口内有完整数据帧；装不进就整文件降级 `title-window` |
| 导出变慢到用户可感 | 全库 399 份实测 **27.9 s**（@2026-11-24T19:05+01:00，含 986.9 MB 解码 + 重压 + 字节级往返校验；单份最大样本约 0.5 s）；导出后 `/progress` 明显迟滞 | 常量可调：`REPACK_LEVEL=6`（0.52×，耗时减半）、加 `REPACK_MIN_BYTES=256 KiB`；>30 s 视为超标，先降 level 再考虑阈值 |
| 内存峰值打爆 Windows 默认堆 | 大文件导出时 Node OOM 或进程被杀 | 双层闸门（输入 64 MiB / 明文 256 MiB）+ 流式块；超限原样搬运并计数 |
| 同步被意外拖入压缩 | A8 有命中（`grep` 退出码 0） | 该处当场去掉传参；开关缺省 false 兜底 |
| 版本四处漏改导致 CI 失败 | A6 退出码非 0 | `npm version` 不改 `PLUGIN_VERSION`；手工四处同步后跑 A6 |
| AGENTS.md 超预算 | A10 退出码非 0 | S4 只追加 ≤300 B 一行；超了先挪等价长度的旧内容（另起决策） |
| 契约文档未同步导致第三方误判 | `docs/contracts/bundle-format-v1.md:85`/`:504` 仍写 `sessions/**` = 「真实文件（递归）」而不提重打包；或旧版插件导入新包满屏 Conflict 却无文档解释 | S4 **必须改这两行**（「真实文件（递归）」→「真实文件（递归；重打包后允许不逐帧）」）**并**新增一节，写明三点：①`contentHash` 语义 = **包内 `data` 的 sha256**（与 `file-collection.ts:254-256` 一致）；②`data` 不保证是逐帧原始分解；③旧版本导入此类包一律判 `Conflict`、需逐项确认；判据 = S4 行的 `grep -c "重打包" docs/contracts/bundle-format-v1.md ≥ 2` + A9 重跑 conformance；同时同步 `docs/evidence/sessions-import-export.md` |

## 9. 审查记录

- Round 1（redteam，独立上下文）：15 findings（high 2 / medium 9 / low 4），全部 accept；关键两条是「文件级六态按字节哈希，重打包会让 `Skip` 翻 `Conflict`」与「A9 写真实 home 与只读约束冲突」。
- Round 2（同一红队复查）：verdict BLOCK，9 findings（high 1 / medium 4 / low 4）。**RT2-1 推翻本版 D6 的修法**：`comparableContent` 的返回值同时是导出载荷（`file-collection.ts:242-247` + `:253`），覆写它会把 27.9 MB 明文写进 `.jsonl.zstd`；已改为覆写 `analyzeImport` 做解帧等价二次判定，并在 A2 加「包内仍 zstd 魔数」的反向断言。其余：RT2-2 快路径（只对 Conflict 解码）、RT2-3 `framesOut` 改公式、RT2-4 A9 精确文件、RT2-5 A8 要求退出码恰为 1、RT2-6 补 `no-zstd` 档、RT2-7 strip-only 语法约束、RT2-8 文案落 `messages-core.ts`、RT2-9 D2 补统计口径 —— 全部已改。
- Round 3（同一红队）：verdict BLOCK，9 findings（high 1 / medium 4 / low 4）。**RT3-1 是第 3 轮抓到的真 high**：`src/core/session-title.ts:24` 的标题读取窗口只有 1 MiB 且只遍历完整帧（`:85-91`），4 MiB 首块压缩后约 1.4 MB > 窗口 ⇒ 被重打包的日志标题会退化成 unitId，正违反用户「导入后没有任何差别」。已加 D9（首块自适应装进窗口 + 装不进就整文件降级）+ A2 ⑤ 机械断言。其余：RT3-2 `repackedEqual` 用 `WeakMap<ImportContext, number>`、RT3-3 已解码字节预算、RT3-4 A8 拆两条独立断言、RT3-5 A5 改区间断言、RT3-6 64 MiB 边界统一 `>=`、RT3-7 basename+posix 判定、RT3-8 用例数统一 ≥17、RT3-9 A11 改断言字典 key —— 全部已改。
- Round 4（redteam-2，全新上下文；用户 m00453 授权把上限从 3 轮扩到 6 轮）：verdict BLOCK，12 findings（high 4 / medium 5 / low 3）。
  - RT4-1（high）A11 断言「warnings 含字典 key」不可能成立 —— `ExportReport.warnings` 是已本地化 `string[]`（`exporter.ts:388` 只搬 string）。改为 `warnings.some(w => w === msg('export.sessionsRepacked', {...}))`，不改类型。
  - RT4-2（high）D6 预算单位错：既有 `COMPARE_MAX_BYTES` 累加**压缩**字节（`sessions.ts:552`/`:566`），D6 累加**明文**。改独立常量 `COMPARE_MAX_DECODED_BYTES = 64 MiB` 明文，并规定预算按 `relativePath` 字典序消耗（A2 ⑪ 两种勾选顺序 kind 序列相同）。
  - RT4-3（high）跨版本契约缺失：旧版插件按字节哈希比对（`file-collection.ts:398-401`）⇒ 新包在旧版满屏 Conflict。§7 增 `foreign-imported-by-old-version` 行，S4 在 `bundle-format-v1.md:85`/`:504` 补三点说明。
  - RT4-4（high）§8 原写「339 份 ≈7 s」「18.6 GB 解码」与实测差 3.6×/20×。队长独立复测（`docs/plans/poc-corpus.mjs`，本机）：399 份、284,429,659 → 149,196,640（0.5245×）、命中 397、明文 986,885,688、131,542 帧、全程 27,945 ms —— 全文数字已按此重写。
  - RT4-5（medium）D9 前提与实测相反：首数据帧实测 **776,405 B**（不是 1.4 MB），`182 + 776,405 ≤ 983,040` ⇒ 本样本不触发减半。A2 ⑤ 拆 ⑤a 真样本 / ⑤b 合成高熵；A5 给 `F` 下定义（解压后最大单帧）并把帧数上界改 `+2`。
  - RT4-6（medium）「≤0.60×」是单样本产物（命中文件平均 0.6529、中位 0.6941）；A5 增设 corpus 断言（`corpusRatio ≤ 0.60`、`gained ≥ 0.99 × files`），§1 三组数字并列。
  - RT4-7（medium）A2④ 无注入点（该类无 constructor）。增可选构造参数 `deps?: { onDecode?: () => void }`。
  - RT4-8（partial）预览与真实包永久分叉不违反「同一内核」，但必须写明「preview 是上界」；D7 加措辞 + A2 ⑫ 判据，不改 preview 实现。
  - RT4-9（medium）A9 的伪造实测输出（`✖ README.md 'test failed'`）实为 `TypeError [ERR_UNKNOWN_FILE_EXTENSION]`；且 `npm test` 的 glob 只采 `*.test.ts`。删伪造输出。（本条 v5 的修法「在 `corpus.ts` 追加重打包语料」已被 round 5 的 RT5-5 修正 —— `corpus.ts` 是构造器不是语料表。）
  - RT4-10（low）D4 漏 `src/index.ts:2987` 的内容态 fallback（不传开关）。
  - RT4-11（low）A1 计数口径自相矛盾（13+5+2=20 vs 写 ≥17）。改 ≥20 且点名 20 条。
  - RT4-12（low）计划正文残留外文词「身份 conteúdo」→ 改「身份内容」（与 `file-collection.ts:242` 注释一致）。
  - non-blocking：① 建议 A2 增「重打包包过 `session-verify` 复核门」→ 已落 A2 ⑩；② 已确认 `file-size-ratchet` 未登记 `sessions.ts`、四个 npm script 存在、`ROUTE_TIMEOUT_MS = 5 min` 不会撞超时；③ 已确认 `BASELINE_KEY_COUNT` 无需改（`messages-core.ts:763` 只在未命中时生效）。
- Round 5（redteam-2 复查 round 4）：verdict BLOCK。12 条复查结果 = **fixed 8**（RT4-2/3/4/7/8/10/11/12）+ **partial 4**（RT4-1/5/6/9，均由下条 RT5 接管）。新 findings 8 条（high 3 / medium 2 / low 3），**全部 accept**：
  - RT5-1（high）A11 写了不存在的 `msg`（`src/core/messages.ts` 只有 `:1166 zhMsg`、`:1172 msgOf`）；更严重的是 `:1160 dict[key] ?? … ?? key` 未知键回退**键名本身**，漏加字典时导出侧与断言侧同为裸 key ⇒ 断言恒真。改四条断言（`zhMsg` + `expected !== 'export.sessionsRepacked'` + 无残留 `{placeholder}` + `warnings.some`），并删掉做不到的「语言切换自动跟随」。
  - RT5-2（high）A2⑩ 的 `ok:true` 不存在（`session-verify.ts:177-179` 是 `verified:true | reason`），不传 catalog 必 `unavailable`（`:771`），注入 stub 又恒真。改三态判据 + `unavailable` 记 **NOT VERIFIED**（不记 PASS），并禁止 stub catalog。
  - RT5-3（high）A5 的 corpus 断言无法变红：`poc-corpus.mjs` 全文无 assert/exit，且 S5 写作用域不含它。→ S5 作用域加该脚本 + 脚本补 `fail[] / process.exit(1)` + A5 改判退出码 `exit=0`。
  - RT5-4（medium）D9「把首块明文减半」对**单帧**结构上不成立（块边界只能落在帧边界）。→ D9 改为**丢尾部帧重编**，首块只剩 1 帧仍超阈值就直接 `title-window` 降级；A2 补 ⑤b（多小帧高熵）与 ⑤c（单帧 4 MiB 随机 ⇒ 直接降级）。
  - RT5-5（medium）A9 落点错：`tests/conformance/corpus.ts` 是构造器（只有 `BundleMutation` + `rebuildBundle`），没有语料表；按其字面执行会产出无人 `test()` 的死代码。→ 新用例写进 `tests/conformance/roundtrip.test.ts`，用 `rebuildBundle(..., { extraEntries })` 的同名覆盖 + 自动重算 checksums。
  - RT5-6（low）`deps.onDecode` 寿命未定义，而 `sessions.test.ts:17` 是模块级单例，A2④ 与 A2⑨ 会串味。→ D6 写明「寿命 = 一次 `analyzeImport`」，A2④ 用局部实例、A2⑨ 用 WeakMap。
  - RT5-7（low）实测数字跨三个时间快照且无时间戳，A5 还把 `before=9561800` 写死（活日志会漂移）。→ 全篇数字标 `@2026-11-24T19:05+01:00`，A5 改 `before=<measured>`，断言只保留比例。
  - RT5-8（low）`foreign-imported-by-old-version` 混进降级矩阵（它不是 reason 分支、不产 warning）。→ 移出为 §7.1「跨版本现象」，表头注明只收 13 条代码分支。
  - non-blocking：A8③「恰好 2 处」换成语义判据（已改）；A2⑪ 结构可执行（`analyzer.ts:478` 一次拿到整个 `FilesSection`）；A5 帧数公式对本样本成立（`framesOut=8`）。
- Round 6（redteam-2，用户授权的最后一轮）：verdict **BLOCK，但无 high** —— 判 BLOCK 的唯一理由是两条验收判据本身不可信（RT6-1 在非本机必然假红、RT6-3 的 A9 用例可能测不到它声称的路径），两条各 1–3 行即可修。6 条**全部 accept** 并已落进 v7：
  - RT6-1（medium）`MIN_FILES = 100` 走 `fail.push + exit(1)` ⇒ 任何日志不足 100 份的机器（新装 DSH / CI / 同事机）A5 必然假红，且与「压缩率回归」无法区分。→ 改成 **SKIP 分支**（`exit(0)` + `[poc-corpus] SKIP`），A5 写明「输出含 SKIP 时本项记 NOT VERIFIED（样本不足），不得记 PASS」。实测：正常 `PASS ... exit=0`、样本不足时 `SKIP ... exit=0`、阈值改成 0.1 时 `FAIL ... exit=1`。
  - RT6-2（low）D9 缺第 5 个出口（4 次用尽仍 >1 帧且仍超阈）且未规定回推顺序。→ D9 补 ④「4 次用尽仍超阈 ⇒ 同 ③ 整文件降级」，②写明「退回流 FIFO 原序回推，重编时首块只取前 `ceil(n/2)` 帧」。
  - RT6-3（medium）A9 用例在现有 fixture 上不成立：`roundtrip.test.ts:47-49 FIXTURE_SECTIONS` 不含 `'sessions'`、`:123` 的 `only:` 因此不产任何 `sessions/**` 条目、`:84-109 seedSource` 也不写会话日志 ⇒ `rebuildBundle` 只能「新增」不能「同名覆盖」，包与真实导出不同构。→ A9 明写前置：给 `exportBaseline` 加可选 `sections?`，用例内先 `writeFile('sessions/<rel>')` 再 `exportBaseline(..., { sections: [...FIXTURE_SECTIONS, 'sessions'] })`，之后才 `rebuildBundle`。
  - RT6-4（low）A8③ 的 `grep -c ≥ 1` 比它声明的判据弱（别处写一个也能过），`sed` 行窗是硬编码。→ 改「全部命中行号落在 `2905..2940` 且 `2960..3010` 零命中」，配可执行 node 断言，命中为零也算失败。
  - RT6-5（low）A11① 五个参数取值口径未定义（实现若格式化成 `12.3 MB`，④ 必然不等）。→ A11 写明「五个参数一律传原始整数，同一组整数同时用于 `msg()` 与 `section.counts`，文案侧不做单位换算」。
  - RT6-6（low）§7.1 要求改契约，但 S4 交付物只写「契约文档」、A9 不校文档，§8 那条风险无判据。→ S4 明写「必须改 `:85` 与 `:504` 两行措辞 + 新增一节」，判据 `grep -c "重打包" docs/contracts/bundle-format-v1.md ≥ 2`；§8 风险行同步补判据。
  - **红队同时纠正我的一处误判**：A2⑩ 的三态断言**不是**恒真 —— `SESSION_VERIFY_REASONS = ['unavailable','invalid-header','decode-failed','finish-failed']`（`session-verify.ts:124`），后三者正是「重打包弄坏帧结构」的失败模式，断言有效；我原先在 RT5-2 里写的「恒真」只适用于「注入 stub catalog」那条路。
- **红队列的必须让用户知道的残留风险（7 条，进最终汇报）**：①旧版（≤v0.12）导入新包 = 每份重打包日志判 Conflict，需逐项确认；②预览体积仍是上界（UI 270.7 MiB vs 实际 ~149 MiB），数字对不上是预期；③「DSH 真能读」未被机器验证（A2⑩ 恒 `unavailable` ⇒ 永远 NOT VERIFIED，只能靠解码往返 + 一次人工导入）；④导入侧二次判定有 64 MiB 明文预算，超预算后的日志保持 Conflict ⇒ 同一批包会出现「一部分一致、一部分不同」；⑤`title-window` 降级的文件零收益；⑥导出变慢（全库 27.9 s，`/progress` 无细化事件）；⑦耗时/内存随库线性增长，1000 份量级接近 `ROUTE_TIMEOUT_MS` 5 分钟。
