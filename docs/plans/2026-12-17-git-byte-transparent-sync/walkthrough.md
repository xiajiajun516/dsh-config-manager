# Walkthrough — 同步 git 通道字节透明与换行假冲突根治

> 状态：done

## 1 改动

- `src/sync/v2/providers/git-provider.ts`：写/删/批写从「写工作树 → `git add` → `git commit`」改为对象库 plumbing：`hash-object -w --no-filters`（临时文件传原始字节）→ 临时 index（`read-tree HEAD` + `update-index --add --cacheinfo` / `--force-remove`）→ `write-tree` → `commit-tree` → `update-ref` 带旧值 CAS；受管工作副本提交后 `reset --hard` 刷新视图，非受管只更新受影响路径与 index 条目；批内写/删只缓冲，flush 才构造提交。
- `src/sync/v2/providers/git-provider.ts`：连接时在 `.git/info/attributes` 幂等写 `<objectsRoot>/** -text -filter -ident`，受管 v2 工作副本设 `core.autocrlf=false`；push 前调用 `verifyCommitBytesLocked` 核对提交树内写入 blob 哈希 == 预期 body 哈希、删除对象不在树中，失败回滚 `prevHead` 且不 push（删除的幂等分支也校验对象确已不在树中）；保留 push 后既有复核。
- `src/sync/v2/providers/git-provider.ts` 私有 `git()` 增加额外 env 参数承载 `GIT_INDEX_FILE`（公共 `GitExecFn` 签名不变）。
- `src/sync/v2/engine/eol-conflict-repair.ts`（新）+ `scripts/repair-sync-v2-eol.mjs`（新）：默认 dry-run；只认「归档字节哈希 == 基线祖先，且 CRLF→LF 归一后与远端 blob 字节相同」的 open `delete-vs-modify`；归档原路径缺失时回退查 `_flat-md/` 并要求同样哈希匹配；`--apply --direction delete-remote|restore-local --yes` 先做时间戳快照（conflicts、baseline、remote-manifest、meta、plan），再用 `advanceLocalBaseline` / `buildRemoteManifest` / `projectSectionDigest` 生成新代次并 `conflictStore.resolve` 关闭已修复冲突；解析 `sync-config.json` 推导 `objectsRoot`，连接前预检 `work-identity.json`，不一致直接拒绝以免 provider 隔离改名工作副本。
- 测试：新增 `git-byte-transparency.test.ts`（7）、`eol-conflict-repair.test.ts`（4）；更新 `git-committed-tree.test.ts`、`git-workdir-recovery.test.ts`、`write-guard.test.ts` 中绑定旧「工作树 staging / commit 参数」的断言与 mock 为 plumbing/写前校验语义。
- 文档：`CHANGELOG.md` Unreleased 修复组、`docs/architecture/sync-rules.md`、`docs/evidence/sync-channel.md`、`docs/audits/agent-context-inventory.generated.md`。
- `scripts/check-layout.mjs`：按仓库既有记账口径登记本计划在 `sync/v2/engine`（75→77）与 `sync/v2/providers`（43→44）的新增文件，`check:layout` 恢复 0 违规。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run typecheck` / `npm run typecheck:tests` | PASS（exit 0） |
| T1/T2 字节透明与写前校验 | `node --test src/sync/v2/providers/git-byte-transparency.test.ts` | PASS：7 tests / 7 pass（autocrlf=true 下 CRLF、孤立 CR、BOM、无结尾换行、二进制往返；单写/批写/删除；写前校验不 push；非受管不夹带用户暂存） |
| T3 修复工具 | `node --test src/sync/v2/engine/eol-conflict-repair.test.ts` | PASS：4 tests / 4 pass（dry-run 零写入、配置预检不隔离 workdir、delete-remote 与 restore-local 收敛、真实内容冲突保留与快照） |
| 现场 dry-run | `node scripts/repair-sync-v2-eol.mjs --sync-dir C:\Users\yzbtdmz1\.dsh\dsh-config-manager\sync --local-dir C:\Users\yzbtdmz1\.dsh\skills --archive-dir C:\Users\yzbtdmz1\.dsh\skills-archive` | PASS：open 冲突 1604；可修复 1603（远端清单与实际 blob 哈希不一致 1603）；跳过 1（ancestor-mismatch）；未修改数据 |
| 现场执行 delete-remote | 同上追加 `--apply --direction delete-remote --yes` | PASS：修复 1603 条；快照 `eol-repair-1797549737035`；远端分支 HEAD `7cfb07cb64930222ff50fbfb715aefc72b4bbaf7` 与 `origin` 一致；远端清单 gen 18 / objects 502 / tombstones 1603；基线 gen 128；open 冲突 1（`skills/issue-intake-response/SKILL.md`）；本机 122 文件、工作副本干净 |
| 收尾单条 delete-remote | 用户确认后对 `skills/issue-intake-response/SKILL.md` 执行同口径删除（快照 + 批提交 + 基线/冲突更新） | PASS：快照 `manual-delete-1797550814770`；远端 HEAD `24790165242b37e4bb69f756346e2d1337a074bd`（`origin` 一致）；远端清单 gen 19 / objects 501 / tombstones 1604；基线 gen 129；open 冲突 0；本机仍 122 文件 |
| 受影响的旧测试（更新后） | `node --test --test-name-pattern "AUDIT-G1\|abortBatch\|崩溃注入：批写入" src/sync/v2/providers/git-committed-tree.test.ts src/sync/v2/providers/git-workdir-recovery.test.ts` | PASS：3 pass |
| 写保护真实路径（更新后） | `node --test --test-name-pattern "B-09 真实 Git\|B-09 真实 provider stack" src/sync/v2/providers/write-guard.test.ts` | PASS：8 pass |
| 全量测试（首轮） | `npm test` | FAIL 3：9348 tests，9341 pass、3 fail（均在 `write-guard.test.ts` 的旧 `skipCommit` mock 不匹配 `commit-tree`）；已更新 mock 后定向 8 pass |
| 全量测试（重跑） | `npm test` | PASS：9348 tests，9344 pass、0 fail、4 skipped，exit 0 |
| 构建 | `TEMP/TMP=.tmp/buildtmp npm run build` | PASS：exit 0，Build complete |
| 审计清单 | `node scripts/audit-agent-context.mjs` | PASS：写入 118 文件 |
| 计划/文档校验 | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs` | PASS（33 plans OK；missing=0） |
| 总门禁 | `npm run check:all` | PASS：exit 0（shape、architecture、docs、css、layout 无问题、typecheck 全过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 字节透明测试 7/7：真实 git + `core.autocrlf=true` + `.gitattributes text` 下 CRLF/孤立 CR/BOM/无结尾换行/二进制单写、批写、删除远端 blob 与回读字节一致 |
| AC2 | PASS | 写前校验测试：篡改 `hash-object` 或吞掉 `--force-remove` 时 provider 报 conflict、HEAD 不变、远端分支 oid 不变、不产生工作树对象；删除幂等分支同样校验 |
| AC3 | PASS | 加固测试：连接后 `core.autocrlf=false` 与 `objects/** -text -filter -ident` 存在且重复连接不重复追加；非受管测试确认用户已暂存文件与工作区内容不被提交/改写 |
| AC4 | PASS | 现场 dry-run 报告 1603 可修复 / 1 跳过且零写入；修复测试夹具覆盖两个方向收敛、冲突关闭、真实冲突保留、快照文件齐全、配置不符拒绝且不隔离 workdir |
| AC5 | PASS | `npm run typecheck`、`npm run typecheck:tests`、定向测试、全量 `npm test`（9344 pass / 0 fail / 4 skipped）、`npm run build`（TEMP/TMP→`.tmp/buildtmp`，exit 0）、`npm run check:all`（exit 0）、`check-plans`/`check-doc-paths` 通过；`CHANGELOG.md`、`sync-rules.md`、`sync-channel.md`、审计清单与 walkthrough 已同轮更新 |

## 4 决策 / 偏差（Ruling）

- Ruling: `_flat-md/` 归档回退 —— 现场 27 条冲突在原归档路径缺失，其中 26 条在 `_flat-md/` 且哈希等于基线祖先；工具回退查找并要求哈希匹配，1 条不匹配保持原状 —— 漏查会让 26 条可证明冲突留在列表，接受不匹配文件则可能误删，代价可控。
- Ruling: `objectsRoot` 从 `sync-config.json` 推导 + 连接前预检 `work-identity.json` —— 首次 dry-run 用了默认 `objects` 导致 provider 把真实 `work` 隔离改名为 `work.stale-*`；已立即恢复原目录并删除本次创建的空 workdir，工具改为 fail-closed 预检 —— 若直接信任 provider 隔离逻辑会重复改名用户工作副本。
- Ruling: 更新旧测试的 mock/断言为 plumbing 与写前校验语义 —— 旧测试用 `args.includes('commit')` 跳过提交、断言工作树残留文件；新写路径不再经过 `git commit` 且失败前不碰工作树，保留原测试「失败不得假成功」的意图 —— 不改会让旧 mock 失效导致假通过/失败。

## 5 未验证 / 遗留

- 真实 web profile 已按用户选择的 `delete-remote` 执行：远端 1603 个假冲突对象删除并落墓碑，基线/远端清单推进，1603 条冲突关闭；剩余 1 条 `skills/issue-intake-response/SKILL.md`（`ancestor-mismatch`）随后经用户确认删除远端旧对象，现已 open 冲突 0。
- 本计划未改客户端展示；`lib/` 已重建，需用户重启承载同步页/同步进程加载新的 git 通道与展示逻辑。
