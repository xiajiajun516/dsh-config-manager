# 同步（`src/sync/`）：硬判据

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-29
>
> 由 `AGENTS.md` 迁出（2026-12-11），判据语义与证据指针原样保留。
> 改规则 = 改这里；实现形状与状态机 → `docs/architecture/sync.md`；对外协议 → `docs/contracts/sync-channel-v1.md`；实测证据 → `docs/evidence/sync-channel.md`。

## 16 条

- **分区放行逐分区、不是布尔**：`syncSectionCatalog` 由注册表派生；放行只看构造期 `optInSections`；自动同步与 model-tools 只传 `'auto'` 档。
- **索引条件写**：远端改过即中止、绝不覆盖别人；gist 例外 = 不做条件头（PATCH 回 400），改写后复核、冲突报 `index-conflict`。
- **快照不进机器专属路径**（导出剥 store/cache、写回保留本机）；S3 授权头逐字序列化；祖先副本只落密文。
- **「本地有改动」与导出载荷须同一份字节**：`hasLocalChanges` 比 `hashSection(export())` ⇒ 比对里剔掉的易变字段须同时从载荷剔除，否则每轮轮询都真推一次；身份字节只有 `src/adapters/file-collection.ts` 的 `comparableContent()` 一处。
- **脱敏剥空的叶子不覆盖本机明文**：patch 行带 `redactedPaths`（缺省=未知→保守）；导入为空、本机非空且未逐行确认时保留本机并告警（给行 id 与路径、不含值）；合并不得用全局 `replace` 兜底未裁决叶级 Conflict，留下的进 `review`，终态不得「成功且零告警」（判据 → `docs/evidence/sync-channel.md`）。
- **会话管理五条**：远端保留接 GFS（刚 push 恒保留）；重定基贯通（`sourceHome`，缺则不猜）；`sessionsInclude` 优先于 `sessionsLimit`；blob 仓缺 blob 硬失败、加密快照永不外置；墓碑不删本机数据。
- **git 工作副本**：`origin` 随 `repoUrl`（含 `--push`，不一致即 `set-url`）；同副本操作经 `withWorkdirLock`（对象级 `V2GitWorkDir`）；拉取只许 `fetch` + `merge --ff-only`，禁 `git pull`（坏 FETCH_HEAD ⇒ SAFE MODE）；Sync v2 共用默认/跟踪分支的 `<subdir>/objects/`，不新建孤立分支，旧 `dsh-sync-v2` 只自动沿用或由用户显式迁移，绝不静默切换/删除。
- **git 通道只碰同步内容**：v1 clone 走 partial+sparse（sparse 面 = v1 自身四目录，`ADOPT_ROOT_ALLOW` 仍接受 `objects`），老 git 回落全量；v2 managed workdir 用 `--filter=blob:none` + sparse cone 只落地 `objectsRoot`，失败回落全量；`--filter` 只给 promisor 副本；对象写入走对象库 plumbing（`hash-object --no-filters` / `commit-tree`），写前核对清单/基线哈希与 blob 字节一致。
- **WebDAV/S3 统一命名空间**：v2 数据落在 v1 命名空间内的 `objects/` 子集合/子前缀（WebDAV `<webdav.url>/dsh-config-manager/objects`，S3 `<prefix>/objects`）；旧 `/v2` 位置自动探测沿用，不静默切换；显式迁移只做原始字节复制、manifest 最后条件写并读回校验、旧位置零删除、失败可续跑；Gist 保持现状；`/sync/v2/namespace` GET 返回全部已配置通道视图（固定顺序，单通道探测失败隔离为 `mode:'error'` 不拖垮其他行；已配置但配置读取/校验失败的通道也须返回 `mode:'error'`/`config-invalid`，行不得静默消失），POST 迁移按可选 `channel` 选择通道（缺省活动通道）且 `planId` 绑定通道。
- **git 通道 `latest/` 是派生视图**：与快照同一次 commit、只写不读（`list`/`download`/合并/保留/冲突都不认）、按 `createdAt` 不回退、删快照时同提交移除、加密不写且告警；须同进 `ADOPT_ROOT_ALLOW` 与 `syncDirs()`，存量 cone 由 `ensureSparseConeCoversLatest` 补齐（→ `docs/contracts/sync-channel-v1.md` §1.1）。
- **未裁决冲突与未落地分区绝不上行**：目标 = 全量 −（点名 ∪ `pendingMerge.sections` ∪ unlanded），全扣 = `snapshotId:''` + 三种 `skipped`；隔离只认冲突类；未落地守卫拒绝自成一档 `skipped:'unlanded-dropped'`（不置 `conflict`），出口只有 `force` 与已沿用远端那份；加密快照仍拒（→ `docs/evidence/sync-channel.md`）。
- **git 网络命令有界**：稳态靠 `ls-remote` 短路（远端 sha 与本地跟踪引用相同**且** HEAD 已合并才跳过）；网络子命令恒带低速上限；超时 kill 整棵进程树、宽限到点强制收尾（证据 → `docs/evidence/sync-channel.md`）。
- **一键同步差异确认**：批量按钮覆盖「全部确认项」、只排除 Error（`sync-view.isBulkDecidable`）。
- **同步快照 JSON 与密码内存态**：同步快照 JSON 读写同口径（512 MiB）；客户端 `runStore.patch()` 后须 `patchSyncPasswords()`。
- **Sync 2.0 加密通道完整性门与队列锁**：加密通道每次清单 CAS 前校验新清单引用且提交前可读的远端对象，仅 `ok` 可提交（`mismatch`/`missing`/`unsupported` 拒绝、零清单写、基线不推进）；队列锁只在显式调用 `reclaimProvableStaleLock()` 时回收可证明失效的锁，常规路径永不自动删锁。
- **自动同步检查与执行分离**：无本地 dirty 的后台定时/远端轮询先做一次廉价远端版本探测（Git 分支 tip oid / WebDAV·S3 清单版本），scope+版本令牌未变时只更新检查状态，不登记 autosync run、不入队任务、不取 GLOBAL；探测 unknown/失败/首次/配置凭据分区变化/本地改动一律回退完整轮，执行成功才推进 pre-round 令牌、失败清令牌；完整轮用同轮清单明文域哈希补全 refs，缺哈希/异域才回读 blob（→ `docs/evidence/sync-channel.md`）。

## 目录出口（barrel）边界

`src/sync/` 的每个目录以 `index.ts` 作为对外出口；以下四条是 2026-12-29 收口时的硬边界：

- **对外走 barrel**：`src/sync/` 之外的非浏览器模块（`src/routes/`、`src/host/`、`src/core/` 等）只经目录 `index.ts` 引用内部实现，不直接 import 内部文件；`tests/`、`scripts/` 同一口径。
- **模块内部保持直连**：`src/sync/` 内部跨目录 import 保留相对路径，不走 barrel；barrel 聚合会在 engine / coordinator / state / providers / model / namespace 之间制造新环（`no-circular` 会拦）。
- **浏览器层只碰安全模块**：`src/client/**`、`src/ui/**` 不得 import 任何 `src/sync/` barrel（根 barrel 聚合了服务端专用模块，会把 `js-yaml` 等带进 `lib/client.js`）；值导入只允许 `view-types.ts`、`contracts.ts`、`baseline/staleness.ts`、`retention-policy.ts`，其余模块只允许 `import type`。新增浏览器安全模块需同步改 `config/dependency-cruiser.cjs` 的白名单并说明理由。
- **最小出口**：每个 barrel 只重导出外部实际消费的符号/类型，不写 `export *`；新增导出必须同时有调用方（`knip` 棘轮会拦未用导出）。

守卫：`config/dependency-cruiser.cjs` 的 `outside-sync-uses-barrels`、`browser-no-sync-barrels`、`browser-no-server-sync-modules`；`tests/`、`scripts/` 的调用方边界由 `config/dependency-cruiser-callers.cjs` 在 `npm run arch:check` 中复核。改规则先改本节与 `docs/architecture/architecture-guardrails.md`。
