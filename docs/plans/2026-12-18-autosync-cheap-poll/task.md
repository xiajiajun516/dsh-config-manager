# 任务清单 — 自动同步远端轮询根治：检查与执行分离

- [x] T1 廉价远端探测端口与 Git/WebDAV/S3 探测实现
  - 接口：Consumes `SyncConfig`、`readSyncConfig`、`GitProvider`/通道凭据装配（复用 host-diff 构造）；Produces `probeRemoteChange(channel)` 返回 `{ kind: 'ok'; token: string } | { kind: 'unknown'; reason: string }`（由装配层绑定 `syncDir` 与配置读取）
  - 阻塞：无
  - 步骤：写失败测试（真实 git 裸仓 `ls-remote` 返回/变化/空远端/失败；WebDAV/S3 fake 版本；unknown 回退）→ 跑失败 → 实现 Git `ls-remote` 探测与 WebDAV/S3 清单版本探测、scope 令牌 → 跑通过 → 提交
- [x] T2 调度器/宿主轮询门：无变化不登记 run、不入队、不进锁
  - 接口：Consumes T1 探测端口、`AutoSyncScheduler.runOnceInternal`、`makeHostV2AutosyncRunner`；Produces 调度器按通道/scope 的令牌缓存、`remote-poll` 无变化直返（只更新 `lastCheck*`）、dirty/失败/首次回退完整轮、pre-round 令牌在成功收尾后推进
  - 阻塞：T1
  - 步骤：写失败测试（无变化轮无 `runV2Round`、无 `runs.register`、无 enqueue、无历史；变化/本地 dirty/首次/失败/退避/配置变更/轮中再变化各一例）→ 跑失败 → 接入门控与令牌生命周期、透传 `reason` → 跑通过 → 提交
- [x] T3 执行轮哈希复用：in-sync 对象不读远端 blob
  - 接口：Consumes 同轮 `remote.manifest.objects`、`logicalHash`/`hashDomain` 规则、`executor.listRemote`/`resolveRemoteInfo`；Produces 补全明文域 hash 的 `RemoteObjectRef`、缺失/异域/损坏回退读取
  - 阻塞：无（可与 T2 并行）
  - 步骤：写失败测试（多对象 in-sync provider.read 计数为 0；缺 hash 仍读；加密/分块/域规则与写前校验/CAS 回归）→ 跑失败 → 实现哈希补全与回退 → 跑通过 → 提交
- [x] T4 现场验收与文档收尾
  - 接口：Consumes T1–T3；Produces `CHANGELOG.md` 条目、`docs/architecture/sync-rules.md` 规则更新、`docs/evidence/sync-channel.md` 证据、重新生成的审计清单与 `walkthrough.md`
  - 阻塞：T1, T2, T3
  - 步骤：基线检查 → 更新文档与证据 → `npm run typecheck`、定向测试、全量 `npm test`、`npm run build`（TEMP/TMP→`.tmp/buildtmp`）、`npm run check:all`、`check-plans`/`check-doc-paths` → 重启新构建并观察 ≥3 分钟稳态无任务/无卡片、再验证改动可触发 → 记录 walkthrough AC 逐条判定
