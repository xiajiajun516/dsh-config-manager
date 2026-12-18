# 自动同步远端轮询根治：检查与执行分离（implementation plan）

**Goal:** 让无变化的后台远端轮询只做一次廉价版本探测，不创建同步任务/运行卡片、不读取对象内容；有变化时才执行完整同步，并消除执行轮内逐对象回读远端正文的 O(N) 开销。

**依据：** 用户 2026-12-18 指出「自动同步的本机改动即时同步功能会在后台每隔 1m 就查一次」并询问资源消耗与活动页为何显示正在同步；实测 `sync-autosync.json`、`tasks.json` 与 `tasks.journal.jsonl` 显示每分钟一整轮约 41–49 秒、skills 122 个对象 36 秒且全是 in-sync/skipped。适用规则：`docs/architecture/sync-rules.md`、`docs/architecture/sync.md`、根 `AGENTS.md`、`docs/plans/README.md`。

## 0 已核实事实

- `sync-autosync.json` 的 git 通道：`enabled=true`、`realtime=true`、`remoteCheckMs=60000`、`interval=30m`。1 分钟定时器是 realtime 的远端轮询（`src/sync/autosync-scheduler.ts:691-716`），本地改动由 SyncWatcher 去抖后以 `local-change` 触发（`:747-752`），30 分钟 interval 只是兜底（`:647-685`）。
- `makeHostV2AutosyncRunner` 忽略 `opts.reason`，每次都把所选分区（10 个）以 `trigger:'timer'`、`direction:'bidirectional'` 入队并 `runOnce`（`src/sync/v2/coordinator/host-autosync.ts:75-129`）；`runOnceInternal` 在真正观察前就 `runs.register('autosync')`（`src/sync/autosync-scheduler.ts:940-947`），并把 v2 的逐对象 `onProgress` 绑定到该 run（`:984-989`、`src/index.ts:1360-1363`）。
- 现场数据：13:34:25→13:35:06（约 41s）、13:35:25→13:36:14（约 49s），每轮 10 个 `trigger=timer` 任务；skills 在 13:35:38.829 claim、13:36:14.918 complete（约 36s），处理 122 个对象，进度 `done 1..122` 而日志全是 `– skills/...`（in-sync/skipped）。13:39 轮因 `mutation-locked` 记 skipped。
- 执行轮观察本身已按轮缓存：runtime `getRoundHandle` 每个 group 一轮只观测一次（`src/sync/v2/engine/runtime.ts:698-734`、`:811-814`）；慢点在执行器：`listRemote` 取 provider 的 `listDetailed`（`src/sync/v2/engine/executor.ts:402-409`），`GitProvider.listDetailed` 只回 `key/size` 不给 hash（`src/sync/v2/providers/git-provider.ts:1044-1057`），于是 `resolveRemoteInfo` 对每个没有明文域 hash 的 ref 调 `readRemoteObject → provider.read` 现算哈希（`executor.ts:417-457`）；git 每次 read 又走 `ls-tree` + `cat-file`（`git-provider.ts:1441-1475`）。
- `observeRemote` 已有 P1-01 口径：远端 manifest 通过校验时，用 `manifest.objects[key].hash` 补全 listing 缺失的 hash（`src/sync/v2/providers/observe.ts:336-344`）；执行器自己的 `listRemote` 没有复用这份同轮观测事实。
- 活动页：2026-12-17 的可见性口径是「运行中必显、终态有工作/失败保留」；当前每 60s 都登记运行中的 autosync run，所以轮询进度被显示成「正在同步配置」，进度包含 in-sync/skipped 的逐对象比对，不是传输进度。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 检查与执行分离：`remote-poll`（且无本地 dirty 事件）先做一次廉价远端版本探测；版本令牌等于上次已确认观察到的令牌就跳过整轮，**不登记 `autosync` run、不入队任务、不取 GLOBAL、不写对象**，只更新 `lastCheckStatus/lastRunAt` | 没有事要做的检查不是同步，不应占用执行身份、锁与任务队列；这是活动页假“正在同步”与每轮成本的共同根因 |
| 2 | 令牌与 scope 绑定：`channel + repoUrl/subdir/branch + 凭据/加密指纹 + 分区选择` 任一变即作废；进程重启后首次轮询无令牌 → 执行一次完整轮并记录 | 不同通道/仓库/凭据/选择不能共用“远端没变”的结论；重启后首次建立基线是正确成本 |
| 3 | 令牌来源：Git 用远端分支 tip oid（`ls-remote`，一次只读网络调用，不 fetch/list）；WebDAV/S3 用清单对象的版本/ETag（`getVersion(manifestKey)` 等廉价元数据读）；通道无廉价版本能力、探测失败或返回不确定 → **回退完整轮**并按既有失败/退避记账，绝不判 up-to-date | 探测代价不随对象数增长；不确定不等于没变化，不能用静默跳过换性能 |
| 4 | 本地 `local-change`、`manual`、`startup` 与首次探测仍执行完整轮（dirty 时不被令牌挡住）；执行前记录本次探测到的远端令牌，仅在轮次 `success` 后落为“上次已观察令牌”，`partial/failed/skipped` 不推进令牌 | 保证远端在轮次进行中又被别处推进时下一轮还能发现；失败必须可重试，不能把失败当已同步 |
| 5 | 执行轮内用**同一轮观察到的远端清单哈希**补全 `RemoteObjectRef` 明文域身份（复用 P1-01 口径，保留 BUG-14 的 `logicalHash`/`hashDomain` 规则）；只有缺失哈希或需要合并/冲突取证/写入校验的对象才读 blob；清单损坏/无法证明时 fail-closed，不猜哈希 | 消除 in-sync 对象的逐对象 `ls-tree+cat-file`（122 个 skills 的 36 秒主要来源），让完整轮成本与差异量成正比；写前校验、CAS、加密通道完整性门保持不变 |
| 6 | 不把纯检查写进统一历史或活动页；手动 `POST /sync/v2/run` 的“无变化”仍走既有手动执行路径与展示；后台无变化轮只更新配置层的检查状态 | 不改变用户手动触发的语义；只消除后台自动检查的假活动 |
| 7 | 令牌保存在 scheduler 实例内存（按通道+scope），不新增磁盘状态格式；状态文件形状不变 | 无迁移风险；重启后最多多一次完整轮，符合“首次观察无令牌”语义 |

## 2 改动面

- `src/sync/autosync-scheduler.ts`：`runOnceInternal` 在 `watcher.suspend`、`runs.register('autosync')`、取锁**之前**接入廉价探测；新增按通道的令牌存储与 scope 失效；无变化轮走轻量状态收尾（不登记 run、不写任务/进度/统一历史）；执行轮记录 pre-round 令牌并在成功收尾后推进；dirty/重试/backoff/触发原因优先级保持不变。
- `src/sync/v2/coordinator/host-autosync.ts`：`HostV2AutosyncOptions` 增加可选 `probeRemoteChange`（探测端口注入）；`makeHostV2AutosyncRunner` 透传 `opts.reason` 与 pre-round 令牌信息；返回结果增加可判定观察成功的字段（或由 scheduler 用探测令牌 + outcome.status 判定，实施时选最小扩展并补测试）。
- 新增探测装配（放在 host-diff/engine 装配层复用现有通道配置→provider 构造与凭据注入，不复制凭据逻辑）：`probeRemoteChange(channel, cfg)` 返回 `{kind:'ok', token} | {kind:'unknown', reason}`；Git 走 `ls-remote`，WebDAV/S3 走清单版本/ETag；通道不支持/失败返回 unknown。
- `src/sync/v2/engine/executor.ts`：`listRemote` 的 refs 用本轮 `remote.manifest.objects` 的明文域身份哈希补全（按 `logicalHash`/`hashDomain` 规则，避免密文/分块摘要冒充身份）；`resolveRemoteInfo` 命中后不再 `readRemoteObject`；缺失时保留读取回退与 fail-closed 冲突语义。
- 测试：
  - `src/sync/autosync-scheduler.test.ts`（定时/远端轮询/本地改动/失败/退避/令牌推进场景；无变化轮无 run/无任务/无历史）。
  - `src/sync/v2/coordinator/host-autosync.test.ts` / `v2-autosync-round.test.ts`（reason 透传、探测端口、令牌与执行结果交互）。
  - 新增探测单测（真实 git 裸仓 `ls-remote`；webdav/s3 ETag fake；未知/错误回退；scope 变化失效）。
  - `src/sync/v2/engine/executor.test.ts`（或新 `executor-hash-reuse.test.ts`）：122/多对象 in-sync 场景 provider.read 次数为 0，缺 hash 才读；加密/分块/哈希域回归；写入/CAS/冲突行为不变。
  - `src/core/run-registry-runs.test.ts` / 活动页相关测试：后台无变化轮不产生 run，手动无变化仍可见。
- 文档面：`CHANGELOG.md` Unreleased 修复组一条；`docs/architecture/sync-rules.md` 追加自动同步「检查与执行分离、探测不确定回退」硬规则（并入既有自动同步条目，保持条数上限）；`docs/evidence/sync-channel.md` 追加实测证据；`docs/audits/agent-context-inventory.generated.md` 重新生成；`docs/plans/2026-12-18-autosync-cheap-poll/walkthrough.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 远端令牌未变且无本地 dirty/手动/启动触发时：每个 60s 周期只发生一次廉价远端探测；不调用 `enqueue`/`runOnce`、不登记 `autosync` run、不触发活动页卡片/进度、不进入统一历史、不取 GLOBAL 锁；配置层 `lastCheck*` 仍如实更新 |
| AC2 | 远端令牌变化或本地 dirty 时执行且只执行一轮完整同步；远端在轮次进行中再次变化时（pre-round 令牌≠post 观察 token）下一轮仍能发现；探测失败/unknown、首次无令牌、配置/凭据/分区变化均走完整轮并保持既有失败/退避语义，绝不误报 up-to-date |
| AC3 | 完整轮中，远端清单已给出明文域身份哈希的 in-sync 对象不再调用 `provider.read`（122 对象实测 0 次内容读取 / 0 次逐对象 `ls-tree+cat-file`）；缺哈希/密文域/分块域仍按既有规则回退；写前校验、CAS 期望、完整性门、冲突与删除语义不回归 |
| AC4 | 后台无变化轮不产生活动页同步卡片（`runs` 无新 run、无“正在同步配置”进度）；手动无变化同步、真实发生变化/失败轮、本地改动轮及 2026-12-17 的终态保留口径不回归；统一历史不出现空检查条目 |
| AC5 | 现场重启新构建后连续 ≥3 分钟无变化：`sync/v2/tasks.json` 无新增任务、活动页无“正在同步配置”；随后制造本机改动或远端改动，≤60s 触发同步且内容正确。全量 `npm test`、`npm run typecheck`、`npm run build`、`npm run check:all` 全过 |

## 4 边界 / 风险

- 探测不是同步证明：仅当令牌与上次**已观察**令牌完全相同才跳过；`unknown`/错误/空远端/分支缺失一律回退完整轮，不能把“读不到”当“没变化”。
- 令牌必须覆盖所有影响远端内容的配置：repoUrl/subdir/branch/凭据指纹/加密模式/选择分区；任一变化（含用户改配置、换 token）立即失效，避免拿旧令牌跳过新仓库。
- 竞态：探测到 token T 后开始执行；执行轮固定 pin 观察 T；成功只用 T 推进“已观察”；若远端在轮中被推到 T2，下一轮探测到 T2≠T 会再跑，不能把 post-round 新 tip 当已观察。
- 退避/锁跳过：`mutation-locked`、连续失败、backoff 仍不得推进令牌；探测网络异常走完整轮/既有退避，不新增静默降级。
- 哈希复用边界：只用于生成 `RemoteObjectRef` 的明文域 `hash`；不得覆盖 `logicalHash`/`hashDomain` 规则；清单损坏或不含该 key 时回退到读取路径；任何写入/CAS 仍以 provider 端到端复核/完整性门为准。
- 非 Git 通道若拿不到廉价清单版本，保持原有每轮完整执行（仅不误报）；后续可补各自轻量 probe，不影响 Git 主路径。
- 不新增磁盘持久化格式，不改变自动同步配置 schema/默认 interval/remoteCheckMs，不改插件的客户端展示口径。

## 5 非目标

- 不调大 1 分钟轮询间隔或关闭自动同步。
- 不重写 v2 同步协调器/任务队列/冲突裁决流程。
- 不把清单哈希当作写安全的唯一依据（写前校验与完整性门继续保留）。
- 不给 v1 Gist 回退路径加新探测；不新增手动同步 UI 文案重构。
