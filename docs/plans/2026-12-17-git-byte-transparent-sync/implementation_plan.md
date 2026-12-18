# 同步 git 通道字节透明与换行假冲突根治（implementation plan）

**Goal:** 让 git 同步通道写入和读取对内容字节完全透明，消除 CRLF/LF 造成的假冲突；并提供一次性迁移路径，把 web profile 现存的 1604 条换行假冲突按用户选择的方向收敛。

**依据：** 用户 2026-12-17 要求从第一性原理根治「本机删 skill 但远端没跟着删」的问题；已核实现场为 git 通道换行转换导致的假冲突。适用规则：`docs/architecture/sync-rules.md`（git 工作副本、未裁决冲突不上行）、根 `AGENTS.md`、`docs/plans/README.md`、`docs/agents/workflow.md`；证据落点 `docs/evidence/sync-channel.md`。

## 0 已核实事实

- git provider 写入经过工作树与 git 过滤器：`write()` 先 `writeFile` 到工作副本再 `stageAndCommit`（`git add -A -- <rel>` → `git commit -- <rel>`，`src/sync/v2/providers/git-provider.ts:1065-1110`、`:1529-1558`）；批量写入 `flushBatch()` 同样 `stageAndCommitPath(objectsRoot)` 后 `push`（`:238-313`）；`remove()` 也是 `rm` 后 `stageAndCommit`（`:1114-1164`）。读取面已经走 commit tree：`readBlobAtLocked` 用 `git cat-file blob`（`:1441-1475`），不读工作树。
- `GitExecFn` 只有 `(cmd, args, { cwd, timeoutMs, env })`，没有 stdin 入参（`src/sync/git/git-transport.ts:61-66`）；`this.git()` 也只能传固定 env（`git-provider.ts:1625-1661`）。
- 现场 `sync/v2/work/.git/config` 的 `core.autocrlf=true`。样本 `skills/canvas-design/canvas-fonts/CrimsonPro-OFL.txt`：本机归档原文与基线 `baseline/default.json` 均为 `sha256:fd2bc4…`（CRLF，4487 字节）；远端 git blob 实际字节为 `sha256:35680d…`（LF，4394 字节）；远端 `objects/manifest.json` 里该对象 hash 却写 `fd2bc4…`，清单与实际 blob 不一致。
- 抽样冲突 196/196 验证：归档原文哈希 == `ancestor.hash`；把归档原文 `CRLF→LF` 后哈希 == `remote.hash`。
- 本地 `~/.dsh/skills` 122 个文件，`~/.dsh/skills-archive` 1954 个文件（最后修改 12/14 23:31）；web profile 的 `sync/v2/conflicts.json` 有 1604 条 open `delete-vs-modify`，全部在 `skills`（`updatedAt 2026-12-17T21:25:38.587Z`）；基线 generation 127、2105 个对象。
- 合并规则：本机缺席且远端等于 base ⇒ `deleted`（删远端）；远端不等于 base ⇒ `delete-vs-modify` 冲突（`src/sync/v2/core/merge.ts:119-142`）；执行器用实际远端字节 hash 判冲突（`src/sync/v2/engine/executor.ts:1165-1177`）。
- 批写复核 `verifyBatchPushedLocked` 在 push 成功之后才执行（`git-provider.ts:289-307`），且只覆盖本次 `batchExpectations`；不覆盖历史遗留，也不能阻止已推送的偏差。
- 冲突库提供 `convergePath(path, evidence)`（`src/sync/v2/state/conflict-store.ts:272`），基线存储由 `createBaselineStore` 提供（`src/sync/v2/engine/baseline-store.ts:125`），清单模型有 `readManifestV2` / `writeManifestV2`（`src/sync/v2/model/manifest.ts:450`）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 保持内容身份为原始字节的 SHA-256，不做换行归一化 | 归一化需要文本判定与编码启发式，改变哈希语义、需迁移旧基线、破坏旧客户端兼容，还可能把必须 CRLF 的文件（如 `.bat`）写坏 |
| 2 | git 写面改走对象库 plumbing：`hash-object -w --no-filters` 生成 blob（用 `.git/` 下临时文件传字节，不改 `GitExecFn` 签名）→ 临时 index 基于 HEAD `read-tree`，`update-index --add --cacheinfo` / `--force-remove` → `write-tree` → `commit-tree`（`-c user.name/email`，空仓无父提交）→ `update-ref` 带旧值校验 | git 的 EOL 转换与 clean/smudge 过滤器只发生在工作树 ↔ 索引；绕过工作树即可对 `core.autocrlf`、`.gitattributes` 与自定义过滤器全部免疫，也不污染用户真实 index |
| 3 | 提交后刷新工作副本视图：受管 v2 工作副本 `reset --hard <newCommit>`；非受管工作副本只写/删受影响路径的原始字节，不整库 reset/clean；回滚用 `update-ref` 回 `prevHead` 并只恢复受影响路径 | 保留非受管目录「不碰用户其它文件」的既有边界；读取仍以 commit tree 为准，工作树只是视图 |
| 4 | 连接工作副本时幂等加固：在 `.git/info/attributes` 为 `<objectsRoot>/**` 写 `-text -filter -ident`；受管 v2 工作副本另设 `core.autocrlf=false`；不改用户全局 git 配置，也不提交 `.gitattributes` 到远端 | 防止其它代码路径手工 `git add` 把同步对象再次经过滤器；`info/attributes` 优先级高于仓库内 `.gitattributes`，作用域只覆盖同步对象路径 |
| 5 | 写前强校验：构造提交树后、push 前，逐个核对提交树中每个写入 key 的 blob 字节哈希 == 预期 body 哈希，删除 key 必须不在树中；不一致就回滚本地提交并报错，绝不 push；保留 push 后复核作为二次防线 | 把「对象字节 == 清单/基线记录的哈希」变成写入前强制的安全不变量，而不是事后靠冲突猜测 |
| 6 | 一次性修复工具默认 dry-run；只处理可证明「仅换行差异」的冲突（本机/归档字节与远端 blob 按 `CRLF→LF` 归一后字节相同）；真正内容不同的冲突一律拒绝；`--apply` 必须先由用户选定方向并二次确认 | 数据取舍必须由用户决定；不能把工具变成绕过冲突裁决的自动合并器 |
| 7 | 修复方向二选一由用户决定：`delete-remote`（以当前本机 122 个技能为准，删除远端旧对象并在新 manifest generation 写 tombstones）或 `restore-local`（把远端 LF 字节恢复到本机 `skills/`，并以远端字节重建基线与清单哈希）；两条路径都先做时间戳快照（conflicts、baseline、受影响的 base-blobs、旧远端 commit oid） | 对应此前给用户的两个选项；快照与旧远端 commit 记录保证可恢复，不 force-push、不删 `skills-archive` |
| 8 | 修复工具参数与安全预检：`objectsRoot` 按 `sync-config.json` 的 `git.subdir` 推导（web profile 为 `dsh备份/objects`）；连接前校验 `work-identity.json`，不一致直接报错，绝不交给 provider 隔离重建；归档原路径缺失时回退查 `_flat-md/`，且只接受字节哈希等于祖先的文件 | 现场 workdir 的 objectsRoot 非默认值；身份不符时 provider 会改名工作副本，工具必须 fail-closed；旧技能归档含 `_flat-md/` 扁平形态 |

## 2 改动面

- `src/sync/v2/providers/git-provider.ts`：新增私有 plumbing 写路径（临时文件 hash-object、临时 index/`GIT_INDEX_FILE`、write-tree、commit-tree、update-ref CAS）；单对象写/删与批处理 `flushBatch` 改用它；连接/初始化时写作用域 attributes 与受管 `core.autocrlf=false`；push 前字节校验与失败回滚；保持既有公共 provider 签名不变。
- `src/sync/v2/providers/git-provider.ts` 内私有 `git()` 增加可选额外 env 参数以传递 `GIT_INDEX_FILE`（不改公共 `GitExecFn` 类型）。
- `src/sync/v2/engine/eol-conflict-repair.ts`（新）：检测/分类「仅换行差异」冲突与清单-实际 blob hash 不一致；产出修复计划；快照 + apply 两个方向；全部通过既有 provider、baseline store、conflict store、manifest 模型完成。
- `scripts/repair-sync-v2-eol.mjs`（新）：修复工具的 CLI 入口，默认 dry-run；`--apply --direction delete-remote|restore-local` 需显式确认；参数不写死用户路径。
- `scripts/check-layout.mjs`：登记本计划在 `sync/v2/engine` 与 `sync/v2/providers` 新增的文件数（平铺目录只许减的记账口径）。
- 测试：`src/sync/v2/providers/git-byte-transparency.test.ts`（新，真实 git 仓库 + 强制 `core.autocrlf=true` + 含 text 规则的 `.gitattributes` 的字节往返、批处理、删除、非受管 index/工作区隔离、attributes 加固）；`src/sync/v2/providers/git-provider.test.ts` / `git-committed-tree.test.ts`（既有断言按 plumbing 语义更新，push 前校验失败不 push）；`src/sync/v2/engine/eol-conflict-repair.test.ts`（新，假冲突识别、真实内容差异拒绝、dry-run 零写入、两个方向 apply、快照回滚）。
- 文档面：`CHANGELOG.md` 的 `## [Unreleased]` 修复组补一条用户可读说明；`docs/architecture/sync-rules.md` 的「git 通道只碰同步内容」条补写对象库 plumbing 与字节一致要求；`docs/evidence/sync-channel.md` 追加本次证据段；`docs/audits/agent-context-inventory.generated.md` 如脚本要求则重新生成；`docs/plans/2026-12-17-git-byte-transparent-sync/walkthrough.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | git provider 的单对象写/删与批处理都不再经过工作树过滤器；在强制 `core.autocrlf=true` 且 `.gitattributes` 含 text 规则的测试仓库中，CRLF、孤立 CR、BOM、无结尾换行、含 NUL 的二进制写入后，远端 blob 字节与读回字节、预期 SHA-256 完全一致 |
| AC2 | 写前校验在 push 之前执行：制造提交树 blob 与预期哈希不一致时，写/批处理失败、不产生 push、本地 HEAD 回到写前；写入后提交树内每个对象哈希等于预期，清单记录 hash 与实际 blob hash 一致 |
| AC3 | 同步工作副本连接后幂等具备作用域加固（`objectsRoot` 下 `-text -filter -ident` 与受管 `core.autocrlf=false`）；单对象写/批处理提交不夹带用户真实 index 中其它已暂存改动，也不改写非受管工作副本的无关文件 |
| AC4 | 修复工具默认 dry-run 对现场 web profile 的 1604 条 open 冲突给出可证明判定（实测 1603 条仅换行差异可修复，其中 26 条来自 `_flat-md/`；1 条来源哈希不匹配明确跳过），并报告对应 manifest/blob hash 不一致，且不修改冲突库、基线、本机技能或远端；对真正内容不同的冲突拒绝处理；测试夹具上 `delete-remote` 与 `restore-local` 都能收敛并使目标冲突关闭、快照可恢复 |
| AC5 | `npm run typecheck`、定向测试、全量 `npm test`、`npm run build`（TEMP/TMP→`.tmp/buildtmp`）、`npm run check:all` 全部通过；`node scripts/check-plans.mjs` 与 `node scripts/check-doc-paths.mjs` 通过；`CHANGELOG.md` 与规则/证据文档同轮更新，`walkthrough.md` 对 AC 逐条给出 PASS/FAIL/NOT VERIFIED |

## 4 边界 / 风险

- 非受管工作副本可能有用户自己的暂存区/未提交文件：plumbing 提交必须用独立临时 index，回滚只恢复本次涉及的 key，不能 `reset --hard` 整库；测试需覆盖该场景。
- 稀疏工作副本与 `objectsRoot` 不在 cone 的情况：对象读写基于 commit tree 与对象库，不依赖工作树内容；刷新视图沿用既有 sparse 规则。
- 空远端/空仓（无 HEAD）：提交构造从空树起步且 `commit-tree` 不带父提交；需测试首次写入。
- 临时文件/临时 index 在失败、取消、进程中断时可能残留：放在 `.git/` 下唯一命名、`finally` 清理，残留不参与任何读取；不得让残留被当成对象。
- 修复工具 `--apply` 是不可逆的远端写入（删除对象或新提交），属于用户决策点：未选定方向前只允许 dry-run；执行前二次确认并留有快照与旧远端 commit 记录；若发现未分类的清单/blob 不一致或冲突已变化，中止且零写入。
- Windows 路径与大盘面：临时文件、锁与 workdir 既有互斥保持现状；不在网络共享盘假设原子 rename。
- 本次不改客户端、不改活动页展示、不改 WebDAV/S3/Gist 写路径；这些通道本身按原始字节读写。若后续要「跨平台编辑器只改换行不算改动」的产品策略，另立计划做成显式文本合并策略，不进入身份哈希。

## 5 非目标

- 不做换行归一化的身份哈希，不改 `hashBytes` / 合并身份语义。
- 不自动裁决真实内容冲突，不在用户选定方向前对 web profile 执行 `--apply`。
- 不恢复或删除 `~/.dsh/skills-archive`，不移动本地 122 个技能。
- 不重构 v1 同步链路，不改客户端 UI，不改用户全局 git 配置或其它仓库的 `.gitattributes`。
- 不新增同步通道或重写稀疏克隆/鉴权逻辑。
