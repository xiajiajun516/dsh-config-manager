# 同步与档案（src/sync、src/profiles）

读者：要改同步通道、合并语义、自动同步、配置档案复制/启动的人。只写「代码现在是什么」，不写路线图。

## 1. 职责与边界

- **同步**：把本机配置按**分区**（section）收集成快照（snapshot），推到四个通道之一（git / webdav / s3 / gist），或拉回来做差异预览、三方合并、逐项应用。
- **自动同步**：宿主进程内的定时器 + 本地文件监听，按通道独立配置（schema v2）；不依赖浏览器。
- **档案**：DSH 的 `$DSH_HOME/profiles/<name>` 目录级复制、重命名、删除、启动独立实例、停止实例。
- **不做的事**（都有代码证据）：
  - pull 不直接写配置：`pull()` 只产出 importPlan，执行由上层确认后走 Importer（`src/sync/sync-engine.ts:1239` 注释）。
  - gist 不做 blob 外置、不做条件写（`src/sync/gist/gist-transport.ts:22`、`:58`）。
  - 凭据值与同步密码不落盘/不进日志/不回传浏览器（见 §6）。

## 2. 入口

### 2.1 HTTP（`src/routes/sync.ts`、`src/routes/profiles.ts`）

同步端点共 24 条，全部是 `endpoint({ path, methods }, …)`，实现都在 `src/routes/sync.ts`。行号随实现漂移（本文件此前维护的行号已整轮失效），这里只留端点名，定位靠在该文件里搜 `path:`：status、workdir/reset、config、ui-prefs、push、pull、github/start、github/poll、github/cancel、github/validate、github/repositories（GET 列 + POST 建，同一路径）、history、probe、download、snapshot-delete、snapshots-list、sync（预览）、apply-items、cancel、autosync、selection、rollback、merge-preview、apply-merge。

档案端点：list `src/routes/profiles.ts:70`、launch `:93`、detail `:118`、create `:130`、copy `:156`、rename `:189`、delete `:209`、stop `:232`。写操作过 `withMutationGate`（create/copy/rename/delete 四个），**例外是 launch（`:93`）与 stop（`:232`）**：它们操作子进程生命周期而不是配置字节，gate 会占全局写锁，而 launch 最长要等 30 s 子进程就绪（§7.2），塞进锁里会把其它写全堵住。

### 2.2 定时器

`AutoSyncScheduler` 在宿主装配期构造（`src/index.ts:3619`），在 `src/index.ts:4760` 调用 `scheduler.start()`（**不在 makeRoutes**——要等 recovery 分类完成），销毁在 `src/index.ts:4768`。

调度器内部的四类触发面（另加一次启动触发）：

- **启动触发**：`start()` 排完定时器后延迟 2 分钟（`STARTUP_TRIGGER_DELAY_MS`，issue #227）再对每个 enabled 通道跑一轮 `startupRuns()`，避开宿主插件激活期；触发时重读配置，按「上一次成功同步时间 `lastSuccessAt`」与各自 `startupMinIntervalMs` 判定（`lastRunAt` 仅作上次检查时间，`upToDate` 空轮不刷新 `lastSuccessAt`）。启动轮支持先合并下行、并在保留 SYN-05 冲突降级的前提下上行离线期间的本地改动。`BackupScheduler.start()` 同样延迟 2 分钟触发启动备份；两边 `stop()` 都清掉尚未触发的启动定时器，正在执行的任务允许自然结束。
- **每通道定时器**：按通道各排各的 interval，改动某通道只重排该通道（`src/sync/autosync-scheduler.ts:336-355`）。
- **本地改动监听**：`realtimeChannels` 驱动 watcher，回调里对每个 realtime 通道 `trigger('local-change')`（`:398-412`、`:417-421`）。
- **远端轮询**：`remoteTimers`（缺省 5 min，2026-11-09 由 60 s 上调；见 `src/sync/autosync-config.ts:41`）。本地改动的即时性由文件监听负责，远端新快照晚 5 分钟发现不影响上行。
- **收尾补跑**：`running` 期间的新触发按通道记进 `pendingTriggers`（`:233`、`:311-318`），本轮收尾逐通道补跑（`:450-457`）；`stop()` 清三张 timer 表、启动延迟定时器、`pendingTriggers.clear()` 并断 watcher（`:282-293`）。

### 2.2b 操作目标通道（issue #223）

- 通道卡上的 v2 动作显式寻址：`/sync/v2/diff`、`/run`、`/versions`、`/restore`、`/restore-batch`、`/snapshot-objects` 接受可选 `channel`，缺省才回落活动 `transport`（兼容旧调用）；非法值 400 `invalid-request`。显式通道请求在 `runWithSyncChannel` 上下文内执行（`src/sync/sync-config.ts`），`readSyncConfig` 在上下文内按 `readSyncConfigFor` 解析通道配置，扫描作用域 / host-diff / runtime / host-restore 因此都按目标通道读配置。
- 宿主 runtime 缓存按 `(channel, 配置/凭据指纹)` 分桶；任务 payload 记 `channel`，runtime 只 claim 本通道任务（升级前无 channel 的任务只允许活动通道 claim）；自动同步 v2 runner 按自己的通道读配置、入队与执行，不再被 `cfg.transport !== channel` 跳过。全局单轮锁保持不变，不做多通道并行。
- UI 通道卡动作用该卡 `channel`；`switchChannel` 只改 UI 选中态与 `lastSyncChannel` 偏好，不改 `sync-config.json.transport`；推送/恢复弹窗显示目标通道。页面级 `tasks` / `dashboard` / `devices` / `conflict` / `undo` / `ledger` 仍按活动通道 / 全局状态（本轮不在通道化范围）。
- 产物库不再展示「远端快照」来源：远端历史统一在同步页（v1 历史快照下拉与 v2「从某一版恢复对象」）；产物库只保留本机快照、备份文件与市场配置。

### 2.3 宿主工具与 CLI

- Agent 工具经 `registerModelTools`（依赖装配：`src/routes/model-tools-deps.ts`）复用同一 `makeSyncEngine`，只放行 `'auto'` 档分区。
- **CLI 没有同步/档案子命令**：`src/cli/index.ts:59-61` 的子命令枚举只有 snapshots/restore/reinstall/recover-stale-lock/verify/backup/import/sessions/web/help。

### 2.4 配置与选择（按通道独立，schema v2）

- 分区放行：`sync-selection.json`，`schemaVersion:2`，按 git/webdav/s3/gist 各自存 `mode`/`sections`/`sessionsLimit`/`encrypt`/`includeSecrets`（`src/sync/sync-selection.ts:31-32`、`:161`）。`mode='default'` 用全部便携分区；`mode='advanced'` 且非空才用勾选（`:137-138`），空勾选回退全量以避免自动同步卡死。
- 自动同步开关：`sync-autosync.json`，`schemaVersion:2`，同样按通道独立（`src/sync/autosync-config.ts:25-26`、`:181`）；缺 schemaVersion 视为 v1，非 2 回退缺省（`:200`）。
- 引擎构造期只认 `optInSections`（`src/sync/sync-engine.ts:598`）；自动同步与 model-tools 传 `'auto'` 档（`src/index.ts:3925`，agent 侧再永久剔除 `sessions`，见 `docs/architecture/agent-tools.md`），所以「界面上勾了」不等于「自动同步会传」。
- 保留策略：GFS 四层（`keepDays` 年龄档 / `keepLast` / `keepMonthly` / `keepYearly`，缺省 0/10/0/0，`src/sync/retention-policy.ts:30-46`）；`keepDays` 先把「近 N 天」整段保住、再对更早的按后三层稀释（`selectRetentionKeepers`，`:177`），缺省走旧 FIFO 快路径以保持等价（`selectPruneCandidatesByPolicy`，`:299`）。
- **为什么按通道独立而不是全局一份**：老形态下 autosync / 模式 / 分区勾选 / 加密 / 远端快照全共享，切换通道就互相踩（GitHub 想 30 分钟自动、WebDAV 只想手动推加密快照这种组合无法表达）⇒ 才把配置改成按通道命名空间；v1 读入归一为 git 通道，旧 API 字段（`syncSelection`/`autosync`）保留返回以免破坏调用方。同一时刻仍**只允许一个通道在跑**（全局防重 `runs.register('autosync')` + `running`），另一通道的触发在收尾后补跑，不丢同步。
- **git 仓库选择器**（用户可见，2026-10 起）：配置弹窗的 git 分支在地址框上方有仓库选择器（`src/client/sync/SyncRepositoryPicker.tsx`；纯逻辑在 `src/ui/sync-repository-picker.ts`，可被 node:test 覆盖）。只列**当前 token 可见的私有仓库**、可内联新建私有仓库（请求体不传 `private`，宿主恒定建私有）；地址框保留给 ssh / 本地路径 / 列表外仓库。宿主端点 `/sync/github/repositories` 的 GET(列) 与 POST(建) **共用同一路径**（围栏按 `(kind, path)` 去重，拆成两条会撞车，同 `/sync/autosync` 先例），REST 能力在 `src/market/github-repos.ts`（`createRepo`/`listRepos`）；两条分支都**不挂 mutation gate**（列举只读、建仓是幂等元操作，挂上会让 SAFE MODE 用户连仓库都选不了）。

## 3. 关键调用链

### 3.1 push

1. 选项校验：`includeSecrets` 必须搭配 `encrypt`、`encrypt` 必须有密码（`src/sync/sync-engine.ts:867-873`）。
2. 远端推进检测 `remoteAdvancedCheck()`（`:1219`）：`base = state.lastSnapshotId`；`base === ''` 视为首次同步直接放行（`:1222`）；否则 `transport.list()` 取最新 id 比较，不一致即 `blocked`（`:1230-1231`）。`push` 在 `:876-881` 调用它；`blocked` 时返回 `ok:false` 并**零写入**（不 upload、不记基线、不改 sync-state）；`force:true` 才跳过。
3. 采集便携分区：`portableAdapters` + 本次放行可选分区（`:621` 附近），`FORBIDDEN_SECTIONS` 永远排除 `credentialsStatus`/`secrets`（`:436`）。
4. 加密：sections 逐分区加密、凭据独立密文载荷（`:921`、`:716`、`:740`），manifest 记 `encrypted:true`（`:962`）。
5. 本地散文件副本：**仅非加密**（`:970`）。
6. `transport.upload(snapshot)`（`:974`）。
7. 远端裁剪 `pruneRemoteSnapshots`（`:1170`；失败只进 warnings）。
8. 记基线 `recordBaseline`（`:1797`）：`snapshotId` = 本地祖先副本目录名 → `ancestorId`，`remoteSnapshotId` → `lastSnapshotId`；加密通道落**密文**祖先副本（`:1822-1839`，issue #107）；无密码不落副本（`:2067`）。

### 3.2 pull

`pull()`（`:1239`）→ `prepareSnapshot`（`:1250`，加密缺密码即抛）→ 解密凭据（`:1254`）→ 转临时标准 ZIP → Importer 预览（`:1257`）→ 清临时 ZIP（`:1294`）。**不写本机配置、不记基线**。

### 3.3 merge（三方）

`merge()`（`:1477`）：

1. 读远端并解密（`prepareSnapshot` `:1492`）。
2. 按墓碑剔除远端已删会话（`:1496`）。
3. **共同祖先 = `state.ancestorId`（本地祖先副本目录名），不是 `lastSnapshotId`**（`:1503-1507`，注释写明混用会导致每轮合并失败）。副本缺失/损坏 → `undefined` 降级两方（`:1509-1512`）。
4. 加密祖先副本用本次密码解密；密码缺失/不符/损坏一律降级为「无祖先」（`:1513-1523`）。
5. 决策表在 `src/sync/merge.ts:4-24`：无祖先 → `conflict(reason='no-ancestor')`，**拒绝猜测**；`local==ancestor` → `useRemote`；`remote==ancestor` → `keepLocal`；双侧改 → 文本行合并，残留冲突仍 `conflict`（`:363-372`）。

### 3.4 apply

`applyMergeResolutions`（`:1611`）→ 重新 `merge()` 取干净计划（`:1624`）→ `applyMergePlan`（`:1880`，逐分区写回，经 Importer 执行）→ `writeMergeBaseline`（`:1740`）：写回成功才推进；**写回成功但再导出失败**记 `baselineRexportFailed` 告警、不记基线（`:2008`、`:2144`）。服务器双向合并走 `applyItems`（`:2042`）。

## 4. 一致性模型

三个事实源，缺一不可：

| 事实 | 存储 | 语义 |
|---|---|---|
| 远端指针 | `sync-state.json` `lastSnapshotId` | **只**存远端快照 id；push 前一致性检查的 `base` |
| 本地祖先指针 | 同文件 `ancestorId` | **只**存本地祖先副本目录名；merge 的三方祖先来源 |
| 分区 hash | 同文件 `sections[].hash` | 与本机现算 hash 比 → 判定「本地有没有改」 |

- 迁移与解析：`src/sync/sync-state.ts:17`（v3 语义）、`:202-217`（v2 及更早原 `lastSnapshotId` 双写为 `ancestorId`；非字符串 `ancestorId` 视为无祖先）。
- `pendingMerge` 非空时刻意不推进远端指针（`src/sync/sync-state.ts:37-48`），避免把「还没裁决的合并」当成已同步。
- 假冲突防护点：`merge.ts:340` `localHash === remoteHash → skip`；`:350-354` 无祖先直接 `conflict('no-ancestor')` 而不是随便挑一边；`:357-358` 单侧改走单侧；`:363-372` 精细合并后再用 hash 回退，避免「行合并产物与被改侧不一致」被记为已合并。
- 设备身份：`resolveDeviceIdentity`（`src/sync/sync-state.ts:241`，调用点 `src/sync/sync-engine.ts:939`），随快照 manifest 上行，用于历史展示与排查。
- 会话记账：`computeSessionBookkeeping`（`src/sync/sync-engine.ts:1108`）产出 `sessionUnits`/`deletedSessions` 墓碑（上限 5000，`src/sync/session-tombstones.ts:26`）。**`tracked=false` 的三种情形一律不动既有墓碑**——没推 sessions / 适配器不支持全量枚举 / 本机枚举抛错或为空（`:1113`、`:1120`、`:1123`）：用「读不到」覆盖成「全删了」会一次标错几百条，绝不猜；`pull` 与 `merge` 都按墓碑剔除已删会话（`stripTombstonedUnits`，`src/sync/session-tombstones.ts:83`），墓碑只删远端条目、不删本机数据。

## 5. 通道能力矩阵

| 能力 | git | webdav | s3 | gist |
|---|---|---|---|---|
| 索引条件写 | push 非快进即拒（`src/sync/git/git-transport.ts:341`、`:400`） | ETag → `If-Match`；无索引 → `If-None-Match: *`；**无 ETag 退化无条件写**（`src/sync/webdav/webdav-transport.ts:90-96`） | 按方言能力位 `conditionalWrite`（`src/sync/s3/s3-providers.ts`）二选一：`etag`（AWS/MinIO/COS/Kodo）→ `if-match` / `if-none-match: *`；`forbid-overwrite`（**阿里云 OSS，不支持 If-\***，issue #109）→ 首推 `x-oss-forbid-overwrite: true`，索引已存在则改**写前 HEAD 复核 ETag**（`src/sync/s3/s3-transport.ts` 的 `reassertIndexEtag`，非原子；409 按报文分 `FileAlreadyExists` / `FileImmutable`，桶在版本控制态时该头无效） | **无**（`src/sync/gist/gist-transport.ts:63-70`：端点对任何条件头回 400，issue #110）→ 改用写后复核 + 有界重做，见 §8 |
| blob 外置（sessions） | 有，与索引同一次 commit（`src/sync/git/git-transport.ts:315-336`） | 有，`blobs/` + `blobs-index.json`（`src/sync/webdav/webdav-transport.ts:63-71`） | 有，`blobs/<sha256>`（`src/sync/s3/s3-transport.ts:53-57`） | **无**（`:22-24`：一次 GET 全量、会截断、文件数上限） |
| 重定向跟随 | git 自身不管 | 自实现，上限 5（`:110`） | 无 | 自实现，上限 3（`:55`） |
| 失败重试 | 读路径可重试，写路径明确不重试（`src/sync/git/git-transport.ts:727-729`） | 共享 `withSyncRetry` | 同左 | 同左 |
| 单次载荷上限 | 无显式上限 | 无显式上限 | 无显式上限 | GitHub gist 文件截断 → 回落 `raw_url`（`src/sync/gist/gist-transport.ts:568-584`） |

git 通道另维护一个**只读派生视图** `latest/`（issue #141，契约 → `docs/contracts/sync-channel-v1.md` §1.1）：`uploadLocked` 写快照后立即把同一份快照按同样布局写进 `latest/`，与快照**共用一个 add/commit/push**（绝不 push 后再补提交）；`list` / `download` / 保留裁剪 / merge 都不读它（`listLocked` 只枚举两个快照目录，顶层多一个目录天然被忽略）。三个约束由代码守住：① `writeLatestMirror` 比 `createdAt`，out-of-order 补推更旧的快照不回退视图；② `deleteLocked` 删除的 id 正是视图镜像的那份时，同一提交内一并移除（不留悬空）；③ 加密快照不写视图，引擎侧显式 `sync.latestSkippedEncrypted` 告警。派生视图要进 sparse cone（`syncDirs()`），存量工作副本首次写前由 `ensureSparseConeCoversLatest` 补齐 —— cone 外的路径 `git add` 会拒收。

写入顺序（防止「索引指向不存在的 blob」）：webdav / s3 先把 blob 与 blob 索引落远端、**最后**写快照索引（`src/sync/webdav/webdav-transport.ts:408-422`、`src/sync/s3/s3-transport.ts:289-309`）；git 把索引与 `blobs/` 放进同一次 commit（`src/sync/git/git-transport.ts:315-336`）；gist 只有一次 PATCH，新载荷与合并后的索引一起写（`src/sync/gist/gist-transport.ts:284`）。

共享契约在 `src/sync/transport.ts:123`（`list/upload/download/delete/probe`）、`:119`（412 判定）、`:355`（`sectionsEqual`：本地 sections 空 = 加密 ⇒ 必上传）。blob 语义统一在 `src/sync/blob-store.ts:31`（只有 `sessions`）、`:98-99`（引用缺失即硬失败）、`:117`（GC 保护窗口 10 分钟）。

## 6. 失败语义

- 条件写失败（412，webdav/s3 的 409 仅在确实带了条件头时）→ `SyncTransportError`，**中止且不覆盖远端**。
- 读不到远端列表（`remoteAdvancedCheck` 的 `reason`）→ **不拦**，继续 push 并如实告警（`:1219-1227`）；不把「读不到」当「没变」。
- 远端索引 404 **且远端已有任何历史内容** → 零写入中止（判据 `remoteHasPriorContent`：`src/sync/webdav/webdav-transport.ts:379`、`:538`；`src/sync/s3/s3-transport.ts:279`、`:592`）；与有无 blob 引用无关。
- 删除/GC 遇到索引 404 → 不写回、不 GC（`src/sync/webdav/webdav-transport.ts:470-471`）。
- 加密通道无密码 → 不落祖先副本、不写明文（`:2067`）。
- 自动同步：`runs.register('autosync')` 冲突 → 记 `skipped('conflict')` 且立刻释放 `running`（`src/sync/autosync-scheduler.ts:483-486`）；注释记录了 2026-09 真机 bug（mutation-locked 早退未 `finishRun` → run 永久 running，之后后台同步静默停摆，`:494-496`）。
- 凭据：同步密码只作为参数透传，存 DSH credentials 专用槽位；保存逻辑在 `src/routes/sync.ts:1208` 起（清空优先于写入），响应只回 `encryptPasswordConfigured`/`decryptPasswordConfigured` 布尔（`:1220-1221`），client 侧同样只有布尔（`src/client/sync/sync-api.ts:176-198`）。

## 7. 档案：复制与隔离实例

### 7.1 复制（`src/profiles/dsh-profile-manager.ts:213`）

1. 先写标记 `.dcm-copy-in-progress.json` 再拷文件（`:226-235`，常量 `src/profiles/dsh-profile-shared.ts:198`）——进程被强杀时半截副本可被列表辨识并物理删除。
2. 逐顶层条目 `fs.promises.cp`（异步，避免卡死宿主事件循环，`:241`）。
3. `includeNodeModules=false` 时同时跳过 `node_modules` 与 `.dsh-module-fallback`（`:239-240`；派生目录只搬会留悬空链接）。
4. `relinkCopiedTree` 把「指向源档案内部」的 junction 重指向副本自身，**指向源档案之外**的链接原样保留（`:302`）；不做就会出现「删掉源档案，副本缺包」。
5. 改 `package.json` 的 `name`（`:248`），删标记（`:261`）。
6. 失败回滚 = `rm -rf` 目标目录（`:251-257`）；回滚自身失败只记「请手动删」。**这不是原子回滚**：异常前已拷出的内容不会被逐个复原，靠「整目录删掉」达成净效果。
7. `includeNodeModules=false` 且声明了依赖 → 返回 `depsNotInstalled` 告警（`:266-268`），绝不静默。

### 7.2 隔离实例

- 启动：`DshProfileLauncher`（`src/profiles/dsh-profile-launcher.ts:261`）以 `detached` 起子进程、日志重定向到文件，30 秒就绪上限（`src/profiles/dsh-profile-shared.ts:154`）。**能反解出真入口才 `shell:false`**；反解不出退回 `.cmd`/`.bat` 包装脚本时是 `shell: needsShell`（`:179-190`）——此时孙进程 stdio 会被吞、日志抓不到带 token 的 URL（`:228-236`）。
- 运行注册表：`<dataDir>/running/<profile>.json` 心跳（`src/profiles/dsh-profile-runtime.ts:9`），20 s 刷新 / 60 s 判死（`:33-35`），**不写认证 token**（`:13`）；只能停别人（`:17`）。
- 保留限制：`desktop` 是 Electron 独占档案，启动/删除/改名一律以 `managedProfile` 拒绝（`src/profiles/dsh-profile-shared.ts:244`、`src/profiles/dsh-profile-manager.ts:276`、`src/profiles/dsh-profile-launcher.ts:348`）；保留名另见 `src/profiles/dsh-profile-shared.ts:252`。

## 8. 已知限制

- gist 通道**没有条件写**（`src/sync/gist/gist-transport.ts:63-70`，issue #110：PATCH 对任何条件头回 400），改用**写后复核 + 有界重做**：PATCH 之后重新 GET 索引，核对「本次条目在场（非加密快照还要求分区 hash 全等）」且「读前见过的其它条目一个都没少」；任一不成立就重读最新索引、重新合并再写，最多 3 轮（`MAX_INDEX_WRITE_ATTEMPTS`，间隔 200 ms），仍不成立抛 `sync.gist.indexConflict`（`kind:'conflict'`、`code:'index-conflict'`；upload `:263-298`、delete 同源防护 `:385-424`、复核实现 `verifyIndexLanded` `:309`）。**残余窗口仍在**：别人在「我们读索引」与「我们 PATCH」之间写入的条目我们读不到，无条件写发现不了 —— 要并发保护请用 git / webdav / s3。不要在此基础上宣传并发安全。
- webdav 在服务端不给 ETag 时退化为无条件写（`src/sync/webdav/webdav-transport.ts:92`）。
- 四个 transport 各自维护 HTTP 客户端（超时、状态分类、错误类），重复度高；只有重试策略共享（细节易漂移，证据见 `docs/evidence/sync-channel.md`）。
- 快照 JSON 自身载荷上限 512 MiB（`src/utils/json.ts:24`），超大快照仍会整体进内存。
- 自动同步的并发保护是宿主进程内单例（`running` 标志），跨进程多开不互斥。
- **同步 2.0 通道不搬运凭据**（issue #226）：git / webdav / s3 的对象/版本模型没有凭据载荷槽位（`src/sync/v2/engine/section-scan.ts:70-71` 恒 `includeSecrets: false`），通道设置不提供「导出密钥」，推送预览也不显示含凭据；只有仍走 v1 快照的 Gist 支持。跨机迁移凭据走导出页「加密备份 + 导出密钥」→ 导入；`sync-selection.json` 的 `includeSecrets` 字段保留只为兼容旧配置与 Gist。未来若让 v2 承载凭据：不进版本历史/归档、不参与自动同步、恢复逐条确认、覆盖写。

## 9. 测试锚点

- `src/sync/sync-engine.test.ts`：引擎主流程、推送/拉取/基线。
- `tests/sync-merge/baseline-discipline.test.ts`：场景 11 并发改远端被拒且 state 原文不变（`:71`）、11b 读不到列表不拦（`:114`）、12 中途失败整体回滚（`:134`）。
- `tests/sync-merge/scenarios.test.ts`、`merge-granular.test.ts`、`merge-resolution.test.ts`、`contract.test.ts`、`security.test.ts`、`transport-failures.test.ts`。
- `src/sync/gist/gist-conditional-write.test.ts`：强/弱 ETag 都不注入 `if-match`，删除路径同样不带（三条用例 `:108`/`:119`/`:130`，共同断言 `assertNoConditionalHeaders` `:100-104`）。
- `src/sync/gist/gist-overwrite-semantics.test.ts`：写后复核三轮仍被覆盖 ⇒ 抛 `index-conflict`（用例 `:181`，断言 `code` `:198`）；`src/sync/gist/gist-delete-concurrency.test.ts`：删除路径同源防护（用例 `:187`，断言 `:200`）。
- `src/sync/webdav/webdav-conditional-write.test.ts`、`src/sync/s3/s3-conditional-write.test.ts`：条件写头与 412/409 语义。
- `src/sync/git/git-transport.test.ts`：latest/ 派生视图（同一次提交内生成、与快照逐文件一致、二次 push 不产生新 commit、加密不写、out-of-order 不回退、远端删掉后读路径不报错且可重建、存量 sparse cone 自动补齐、删快照时视图一并移除）。
- `src/sync/autosync-scheduler.test.ts`、`src/sync/sync-state.test.ts`、`src/sync/merge.test.ts`、`src/sync/sync-selection.test.ts`、`src/sync/blob-store.test.ts`。
- 端到端与路由：`tests/e2e-sync-apply.test.ts`（apply-items 路径）、`tests/e2e/plugin-data-migration.test.ts`、`tests/route/sync-rollback-route.test.ts`、`tests/route/sync-download-route.test.ts`、`tests/route/sync-workdir-reset-route.test.ts`、`tests/route/sync-snapshot-delete-route.test.ts`。
- 档案：`src/profiles/dsh-profile-manager.test.ts`、`src/profiles/dsh-profile-incomplete-copy.test.ts`（标记契约，`:176`）、`src/profiles/dsh-profile-launcher.test.ts`。

## 10. 维护提示

- 改 `sync-state` 结构必须同改 `loadSyncState` 的迁移分支（`src/sync/sync-state.ts:191`），否则老状态会被当成缺省。
- 新增同步通道要同时改：`SYNC_CHANNELS`（`src/utils/shared-constants.ts:58`）、`sync-config.ts` 的 `channelMap`、selection/autosync 的按通道结构、`src/index.ts:3540` 的 transport 分派。
- 改合并决策必须先读 `src/sync/merge.ts:4-24` 的决策表；「无祖先就猜一边」是明确禁止的行为。
- 改档案复制时要维持「标记先行 + 只认自己的标记」（`src/profiles/dsh-profile-manager.ts:226`），不要引入「看着像残留就删」的启发式。

## 11. v2 R1 正确性收口（BUG-01 / 05 / 09 / 17）

v2 引擎（`src/sync/v2/`）R1 收口修掉四条**不报错但做错事**的缺陷；每条都配了正面证据用例，判据写在 `docs/evidence/sync-channel.md` 的「v2 R1 收口」段。

- **BUG-01 文件分区扫描读错字段**：文件类分区的对象提取改读 `section.data.files`（`src/adapters/file-collection.ts:678`、`:740`）。此前该字段没被读，10 个文件分区扫描结果恒为 0 文件 —— 表现是「远端有、本机永远判无改动」，而基线照常推进。判据：扫描出的对象数必须等于 `data.files` 条数。
- **BUG-05 基线不再事后重扫本机**：本机基线只按**本轮逐对象落地记录**（`landedObjects`）推进，删掉「执行完再扫一遍本机、拿扫描结果当新基线」那条路（`src/sync/v2/engine/landed-baseline.ts`，调用点 `src/sync/v2/engine/runtime.ts`）。重扫会把**未参与本轮**的对象一并写进基线，等于替对端宣称「这些已经同步过」。
- **BUG-09 队列首开自愈**：`recover()` 以前只在单测里被调用，生产里崩溃残留的 `running` 任务永远不会被重排队 —— `enqueue()` 撞同 `idempotencyKey` 的 `running` 会合并并保持 `running`，`claim()` 只认 `queued`，该分区从此静默空转（`claimed: 0, idle`）。现在首次读盘结束自动回收一次（`src/sync/v2/state/task-queue.ts:33-36`、`:402`），并接入宿主跨进程锁：`withRecoveryLock` / `attachRecoveryLock`（`:220-239`、`:334`），生产装配见 `e14bc8ad`。账本尾行残缺（崩溃时最后一行没换行）同轮修掉，不再让整份 journal 判损坏。
- **BUG-17 本机落盘根与围栏**：对象落在哪个根由**分区**决定 —— `pluginData` / `pluginAssets` 是系统 home，其余是 `$DSH_HOME`；取最长前缀，避免 home 嵌在 osHome 里时判错（`localTargetOf` 的根候选：`executor.ts:1055`）。门面缺 `homeFs` 时**显式抛错**而不是退回 `ctx.fs`（`executor.ts:1072`）；目标自身与祖先的 symlink / junction 一律拒绝，保留内部路径拒绝（`assertSafeRelativePath`：`executor.ts:872`；写入点 `writeFile(target.rel, …, { symlink: 'reject' })`：`executor.ts:1191`）。恢复侧同源口径（`host-restore.ts:53-54`、`:102`）。
- 测试锚点：`src/sync/v2/engine/executor.test.ts`、`executor-progress.test.ts`、`host-restore.test.ts`、`src/sync/v2/state/task-queue.test.ts`、`src/adapters/file-collection.test.ts`、`tests/integration/sync-v2-golden-path.test.ts`。

## 12. v2 数据面的并发与往返预算（SYNC-FAST）

同步墙钟按「对象数 × 每对象网络往返 ÷ 并发」算，不按字节数算。此前这三项里两项是最坏值：整个分区一个对象一个对象地串行（`runner.runPending` 逐任务、执行器逐对象），且每个对象自带 1–3 次多余往返。现状（改这里必须同时保住下列口径）：

- **对象级并发**：`createSectionExecutor({ concurrency })` 用共享游标开 N 个 worker，同时在飞的对象数**不超过**上限。**执行器缺省仍是 1（串行）**，串行是单测与契约断言的确定性口径；生产由 `engine/groups.ts` 填 `DEFAULT_OBJECT_CONCURRENCY = 8`，可用 `DSH_CONFIG_MANAGER_SYNC_V2_CONCURRENCY`（夹到 1–32）覆盖。
- **失败口径确定**：并发下「第一个失败」按**路径序号最小者**胜（`recordFailure`），与完成时序无关；失败后 worker 不再领新对象。取消（`AbortSignal`）不在 worker 里抛，而是等在飞的跑完再统一抛 `provider-aborted` —— 否则 `execute()` 先返回、后台仍在写。
- **落库回调串行**：`onLocalChange` / `onBaseBlob` / `onPathConverged` / `onConflict` 经 `serializeSectionCallbacks` 排成一条链（每分区一条）。账本 append 与冲突库都是「读—改—写」，并发会丢更新；该并发的是字节搬运，不是落库顺序。
- **每个对象只走一次往返**：`ExpectedCurrent` 多了两个「省往返但不放松断言」的形状 —— `absent-listed`（本轮列举已证明该键不存在 ⇒ 条件写通道直接发 `If-None-Match: *`，不再先 GET 一遍确认）与 `version-pinned`（列举在同一快照上给了内容身份与版本令牌 ⇒ 直接 `If-Match: version`，不再「取版本 → 读全文 → 复核版本」）。两个形状都只在通道声明 `conditional-write` 时生效；无条件写通道照旧走「写前核对 + 写后复核」。断言仍由服务端执行：被别人抢先创建/改写一律 412/409 → conflict，绝不覆盖。
- **基准与判据**：`scripts/bench/sync-v2-roundtrips.ts`（纯内存 + 人造时延的假 provider，真做条件写断言）给出往返计数与墙钟；实测数字与环境口径记在 `docs/evidence/sync-channel.md` 的「SYNC-FAST」段。测试锚点：`src/sync/v2/engine/executor.test.ts` 的 `SYNC-FAST-1x` 系列、`src/sync/v2/providers/write-guard.test.ts` 的 `SYNC-FAST-0x` 系列。

## 13. 同步概览缓存与任务队列写放大（2026-12-15）

- **概览缓存（cache-first + fresh 重验）**：`POST /sync/v2/diff` 接受 `preferCache`（缺省 false）。缓存文件 `<syncDir>/v2/diff-overview-cache.json` 只存上次成功的 `{path, class}` 条目与「通道配置 + 分区选择」指纹；命中返回 `SyncV2DiffView` + `cacheAgeMs`（stale），无缓存 / 指纹不符 / 形状不符回退完整计算。UI 首屏走 `previewDiffCached()` 先画四格（`stale` 时不出「已是最新 / 待推」徽章、页头不落 upToDate），紧接着发 fresh `previewDiff()` 重验并写回缓存。实现见 `src/sync/v2/state/diff-cache.ts`。
- **队列写放大**：`PersistentTaskQueue` 的写锁路径持有盘面 `size + mtime + ctime` 指纹，盘面没变时不再整份重放 journal；`journalLines` 按盘上实际行数起算，跨进程写锁路径的 compaction 阈值恢复生效（仍保留 journal 作为快照丢失时的回放真源）。实现见 `src/sync/v2/state/task-queue.ts`；证据见 `docs/evidence/sync-channel.md` 的「SYNC-SLOW」段。

## 14. 账本与祖先缓存的有界保留（2026-12-18）

- **保留**：`v2/ledger/` 只保留按 `.done` mtime + txId 倒序的最新前缀，上限 100 条已提交事务与 256 MiB（保留记录 + 去重后存活 blob），年龄上限可选（默认关闭）。最新一条单独超预算仍保留并标 `overBudget`；按事务整条淘汰。
- **可达性回收**：blob 存活 = 保留事务记录里的 `beforeHash ∪ afterHash`；mark-sweep 从记录真源重算，不记引用计数。`v2/ledger/retention.json` 记录淘汰水位（固定大小，随清理原子覆盖）。
- **触发与顺序**：只在 v2 同步轮首/轮末（`runtime.ts` 的 `runRetentionMaintenance`，调用方持 GLOBAL）与手动清理（`POST /sync/v2/ledger` 的 `apply`，写门内）执行；删除顺序 `.done` → `.jsonl` → 旧临时文件 → 不可达 blob，blob 过默认 10 分钟保护窗才删。缺 `.done` 的 `.jsonl`、缺 `.jsonl` 的 `.done` 与空事务按无主垃圾回收；任一已提交事务记录读坏则本轮零删除并告警。
- **base-blobs**：`v2/base-blobs/` 的存活根是当前所有 `v2/baseline/*.json` 的 `objects[*].hash`；任一 baseline 读不出即跳过清理并告警。`.sealed` 密文文件按明文 hash 归组、按实际文件名回收。
- **手动入口**：`GET/POST /sync/v2/ledger` 返回 `SyncV2LedgerSpaceStats` / `SyncV2SpaceCleanupPreview`；`apply` 必须带 `planId`，写门内重算比对，过期 409 `plan-changed`、阻塞 409 `cleanup-blocked`（`src/sync/v2/space-maintenance.ts`）。界面入口在「环境 › 空间」的 `SyncLedgerSpaceCard`，不并入 `/disk-usage/cleanup` 的可重建区白名单。
- **保留语义**：`VersionCatalog` 在无证据且水位显示发生过淘汰时返回 `absent + retentionExpired`，恢复报 `version-not-retained`（不是「从未存在」）；未发生淘汰时仍是 `version-record-invalid`。测试锚点：`src/sync/v2/state/ledger-retention.test.ts`、`base-blob-store.test.ts`、`src/sync/v2/engine/runtime.test.ts`、`version-catalog.test.ts`、`host-restore.test.ts`、`src/ui/sync-v2/ledger-space-view.test.ts`。

## 同步 2.0 历史恢复（2026-12-18）

「从某一版恢复对象」（原「回到某一版」）按所选版本工作：

- 版本 ID：v1 本机快照目录名、`v2git:<40hex>`（Git 提交）、`v2hist:<归档文件名>`（S3/WebDAV 归档清单）。
- 归属证据：所选版本清单是唯一证据；旧请求（无 `snapshotId`）才回退 `VersionCatalog` 四源。
- 批量入口 `POST /sync/v2/restore-batch`：单写门、整批先校验、逐项写入、失败不中断；进度写 operation run。
- S3/WebDAV 历史归档为包装清单 + 归档对象（随机键、经同一加密/分块栈、按 hash 复用、裁剪回收）。
- 安全副本统一在 `<syncDir>/v2/restore-tx/<token>/`；`restore-copies` 列表与 `planId` 退回。

详细边界与判据见 `docs/known-issues/known-limits.md` §39 与 `docs/contracts/sync-v2-api-v1.md` 端点 5/5b/5c。

## 15. Sync v2 skills 物理收窄与本地前置条件失败（issue #220）

- **v2 专属收窄**：`adaptersForSyncV2()`（`src/sync/v2/engine/section-scan.ts`）把 `SkillsAdapter` 归一为 `forSyncV2()` 的 physical-only 实例：v2 的扫描/差异/执行面只管理 `$DSH_HOME/skills/` 下的真实文件，不再把 `ctx.skills.list()` 中仅服务侧可见的可迁移技能拼成虚拟 `skills/<name>/SKILL.md`；默认 `SkillsAdapter` 与导出/导入/v1 行为不变（issue #71/#102）。
- **旧远端/基线虚拟条目**：physical-only 适配器把被排除的服务侧可迁移技能路径登记为 `ignoredVirtualPaths()`，经 `LocalSectionSnapshot.ignoredServicePaths`（`src/sync/v2/engine/executor.ts`）传给执行器。执行器「仅远端有」分支遇到这些路径时不按「本机删除」处理：pull/bidirectional 以 `expectedHash:null` 把远端字节物化为 `$DSH_HOME/skills/<name>/SKILL.md` 实体副本并收敛，push 跳过；绝不自动删除远端/基线条目，收敛同时清除旧错误冲突记录。真实物理技能的删除传播保持原语义；服务端技能列举失败时 ignored 集合为空，退化回原语义（残余风险）。
- **push-only 不误报**：`push` 分支仅在本机与远端都偏离基线（或无基线）时记 `both-modified-same-region`；`localHash === baselineHash` 且远端已前进时显式记 `skipped`，不覆盖远端、不写冲突记录。
- **本地前置条件失败归类**：`writeObject`/`removeObject` 与 JSON 分区 `applyJsonSectionPayload` 的本地写前条件不符统一抛 `localChangedDuringSyncError`（`src/sync/v2/engine/local-errors.ts`）：`kind:'protocol'`、`retryable:false`、`code:'local-changed-during-sync'`、消息带 `local-changed-during-sync` 前缀；不再伪装成 `provider local conditional write conflict`（kind conflict / status 412 / provider-conflict），也不写冲突记录；`classifyError` 归为 `permanent`/`protocol`，与 `readLocalChecked` 同口径；pending 冲突路径复用同一写/删实现。
- 测试锚点：`src/adapters/skills.test.ts`、`src/sync/v2/engine/issue-220-skills-virtual.test.ts`。不新增 `MergeConflictReason` 成员，无需 UI 字典/冲突类型映射变更。

## 16. Git 通道 Sync v2 单分支共存与旧分支迁移（阶段 1，2026-12-22）

- **布局**：Git v2 与 v1 共用默认/跟踪分支，v2 对象落在 `<subdir>/objects/`（缺省 `objects/`），v1 的 `snapshots/`、`snapshots-encrypted/`、`blobs/`、`latest/` 原地保留；非空远端只 fetch+checkout 目标分支，不再建 orphan；空远端才用本地默认分支或显式 `git.branch` 初始化。`git.branch`（可空=自动）进 `GitConfig`，`sync-config` schema 升到 5（可读 1–5、写 5）。
- **自动分支解析**（`src/sync/v2/namespace/git.ts`）：显式 `git.branch` → 默认分支已有 `<objectsRoot>/manifest.json` → 本机 identity 旧分支 / `dsh-sync-v2` 含 v2 对象 → 默认分支；无 HEAD symref 且多 head 又无旧 v2 分支时报 `git-default-branch-unknown`，探测失败 fail-closed。探测一律使用独立临时仓库，不在共享/非 managed workdir 上做浅 fetch。
- **迁移 API**：`GET/POST /api/dsh-config-manager/sync/v2/namespace`（`migrate-preview` 只读、`migrate-apply` 过 `withMutationGate('sync-v2-namespace-migrate')`）；apply 在 workdir 锁内重算 planId（绑定 from/to、默认与旧分支 tip、旧 manifest blob oid），`--allow-unrelated-histories` 合并后非 force push；旧分支保留；成功后 `SyncV2RunHost.invalidateRuntime('namespace-migrated')`；目标已有不同 v2 清单/无旧数据/显式分支分别 blocked（`target-has-different-v2`/`legacy-missing`/`branch-explicit`）。
- **并发恢复**：v2 push 非快进时 fetch；远端只改 `objectsRoot` 之外（常见 v1 并发）→ 合并并重试一次；远端改了 `objectsRoot` 或重试仍失败 → 不 force、不覆盖，managed workdir 重置到远端 pin 并清 `objectsRoot`，非 managed 目录保持原样失败。managed v2 workdir 优先 `--filter=blob:none` + `sparse-checkout set --cone <objectsRoot>`；不支持 filter 时回落全量 fetch。
- **其他入口**：`remote-timeline`、`V2GitWorkDir` inspect/rebuild、`probeRemoteTip`、`host-diff` git identity 均使用携带有效分支；`host-diff` 失败信封不回显路径/stderr；v1 `GitTransport.syncDirs()` 收窄为自身四目录，`ADOPT_ROOT_ALLOW` 仍接受 `objects`。
- **测试锚点**：`src/sync/v2/namespace/{git,api,branch-wiring}.test.ts`、`src/sync/v2/providers/git-shared-branch*.test.ts`、`src/routes/sync.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。

## 17. WebDAV / S3 统一同步命名空间（阶段 2，2026-12-22）

- **统一布局**：WebDAV v2 baseUrl = `<webdav.url>/dsh-config-manager/objects`；S3 v2 prefix = `<v1 prefix>/objects`（缺省 `dsh-config-manager/objects`）。provider 逻辑键仍为 `manifest.json` + 对象路径（含 `chunks/`、`history/`、密文），物理键落在 `objects/` 子集合/子前缀内；v1 的 `index.json`、快照与 `blobs/` 不受影响。
- **旧位置兼容**：`deriveWebDavLegacyV2BaseUrl` / `deriveS3LegacyV2Prefix` 逐字保留阶段 2 之前的 `/v2` 推导（含 WebDAV 已以 `/v2` 结尾幂等、S3 base `'v2'` 特例）。`src/sync/v2/namespace/cloud.ts` 用裸 provider 只读 `read({key:'manifest.json'})` 探测两个位置：统一有 → 统一；仅旧有 → 旧；都无 → 统一；认证/网络/5xx 抛错 fail-closed。
- **宿主接线**：`host-diff.ts` 的 `specOf`/`resolveHostProviderSpec` 对 WebDAV/S3 构造统一/旧候选 spec 并经注入工厂探测；候选 provider 探测前先 `connect()`（携带 WebDAV Basic 认证）；所有消费点（runtime、observe、remote probe、timeline、host remote reader、remote-commit-tree-source）自动使用同一结果；`hostProviderIdentity` 纳入解析后的实际位置与模式。
- **迁移**：复用 `/sync/v2/namespace` 与写门 `sync-v2-namespace-migrate`；`migrate-cloud.ts` 用裸 provider 列举/复制旧位置全部原始键（含 manifest、对象、chunks、history、密文），非 manifest 键先复制，`manifest.json` 最后以 `ifNoneMatch:'*'` 写入并读回校验；旧位置零删除；目标已有不同 manifest/不同字节对象/额外键时阻断不覆盖；已相同字节的对象跳过，中断后可续跑；apply 完成前重读旧 manifest 与 planId 哈希比对，不一致则 `plan-changed` 不写目标 manifest。成功后调用 `invalidateRuntime('namespace-migrated')`；`objects`/`bytes` 计数含 `manifest.json`。
- **WebDAV 深路径**：`WebDavProvider` 支持可选 `rootUrl`；统一 base 首次写入时在配置根下逐级 MKCOL `dsh-config-manager` 与 `objects`，不越过配置根；409 用 PROPFIND 确证，失败报 `webdav-collection-create-failed` 且零 PUT。
- **测试锚点**：`src/sync/v2/namespace/{cloud,migrate-cloud,api,cloud-auth}.test.ts`、`src/sync/v2/engine/host-diff.test.ts`、`src/sync/v2/providers/{webdav-provider,observe-webdav,observe-s3}.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。

## 18. 多通道命名空间视图与按通道迁移（增量，2026-12-23）

- **GET 多通道视图**：`GET /api/dsh-config-manager/sync/v2/namespace` 返回 `{ views: SyncV2NamespaceView[] }`，只含 `listConfiguredChannels` 认定的已配置通道，固定顺序 `git → webdav → s3 → gist`；无已配置通道时 `views: []`；单通道也返回 `{views:[view]}`。`options.config` 显式传入时保留为单通道来源（`null` → `views: []`）。已配置但 `readSyncConfigFor` 读不出/被 SEC-01 校验丢弃（如 repoUrl 非法、多 S3 provider 无活动指针）的通道不得静默消失，返回 `mode:'error'`、`reason:'config-invalid'`、`active/target/legacy: null`、`configuredBranch: null`，不泄露路径/凭据。
- **单通道错误隔离**：每个通道在独立 try/catch 中构建视图；某通道探测抛错时该行返回 `mode:'error'`、`reason:'probe-failed'`、`active/target/legacy: null`，不拖垮其他通道，不回显绝对路径/stderr/凭据；配置读取等整体失败仍走既有 failure 信封。
- **按通道迁移**：POST `migrate-preview`/`migrate-apply` 接受可选 `channel`，缺省 = 活动 transport；按该通道自己的 `SyncConfig` 分发 Git/WebDAV/S3 迁移，Gist 已配置返回 `channel-unsupported`；未配置通道及已配置但配置不可用/被校验丢弃的通道返回 `channel-unconfigured`，非法/空串 `channel` 返回 `invalid-request`。`planId` 含 channel，跨通道 apply 在写门内重算比对后返回 `plan-changed` 零写入；成功迁移仍调用 `invalidateRuntime('namespace-migrated')`。
- **测试锚点**：`src/sync/v2/namespace/multi-channel.test.ts`、`api.test.ts`、`cloud-auth.test.ts`、`src/routes/sync-v2.test.ts`、`tests/conformance/sync-v2-api.test.ts`。

## 19. Sync v2 baseline 归属与旧无主基线重置（2026-12-23 增量）

- **baseline 只对创建它的远端 origin 生效**：`dcm-sync-baseline-v2` 记录稳定 `origin = channel + 解析后远端位置指纹`（Git 规范化 repoUrl + 生效分支 + objectsRoot；WebDAV 解析后的 baseUrl；S3 endpoint/bucket/prefix；只存哈希，不含凭据），文件为 `<groupId>.<originHash>.json`；不同 origin 互不覆盖，切回原 origin 仍可读。runtime、host-diff/diff source、GC 使用当前 origin；旧 v1 baseline（无 origin）只识别为 unowned，不作为当前 origin 的 fallback；`collectBaselineKeepHashes` 扫描所有 origin 文件与 `archive/` 引用。
- **unowned 与 R-01**：unowned + 远端无 v2 清单 → `/sync/v2/diff` 返回标准 failure `{available:false, reason:'baseline-unowned', detail:'origin-unknown'}`（不落 `state-unreadable`）；unowned + 远端有 v2 清单 → 不阻塞、按无 baseline 两方差异继续；同 origin 新 baseline 远端清单 missing 且 baseline 非空 → 仍 R-01 `state-unreadable` detail `remote-vanished`。
- **namespace view 字段**：每个 view 新增 `initialized: boolean`（当前远端位置存在 v2 清单；unsupported/error 为 false）与 `baseline: 'matched'|'none'|'unowned'`（当前 origin 精确匹配：origin 文件存在→matched，否则旧 v1 文件存在→unowned，否则 none）。界面将 `unified + initialized:false` 显示为「统一 · 尚无 v2 数据」，仅 `unified + initialized:false + baseline:unowned` 提供「重新开始…」重置入口（T4 界面证据见 `docs/plans/2026-12-23-sync-baseline-origin/ui-evidence.md`）。
- **显式重置**：`POST /sync/v2/namespace` 新增 `baseline-reset-preview`（只读，返回 `{channel,status:'ready'|'blocked',blockedReason?,planId?}`；blockedReason：`no-legacy-baseline`/`remote-has-v2`/`baseline-corrupt`；仅旧 unowned baseline 存在且远端无 v2 清单时 ready）与 `baseline-reset-apply`（写门 `sync-v2-baseline-reset`；门内重算 planId，绑定 channel + 当前 origin + 旧 baseline 文件哈希 + 远端无 v2 清单，不符/盘面变化 409 `invalid-request` detail `plan-changed`；成功把旧文件改名归档到 `v2/baseline/archive/`（不删除）、远端零写入，返回 `{channel,status:'reset',reset:true}` 并 `invalidateRuntime('baseline-reset')`）。
- **测试锚点**：`tests/sync-v2-baseline-origin.test.ts`、`src/sync/v2/engine/baseline-store.test.ts`、`src/sync/v2/namespace/multi-channel.test.ts`、`src/routes/sync-v2.test.ts`。
