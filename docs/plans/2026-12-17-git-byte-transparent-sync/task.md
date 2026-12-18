# 任务清单 — 同步 git 通道字节透明与换行假冲突根治

- [x] T1 git 写路径改走对象库 plumbing 并补齐字节透明加固
  - 接口：Consumes `GitProviderOptions`、`GitExecFn`、既有 `write`/`remove`/`flushBatch`/`abortBatch` 公共签名；Produces `git-provider.ts` 私有 `writeBlobLocked` / `commitObjectsLocked` / 受管与非受管工作副本刷新逻辑，以及 `ensureByteTransparentAttributesLocked`
  - 阻塞：无
  - 步骤：写失败测试（真实 git 夹具强制 `core.autocrlf=true` + `.gitattributes` 含 text 规则，覆盖 CRLF/孤立 CR/BOM/无结尾换行/二进制、单写、批写、删除）→ 跑失败 → 实现 plumbing 提交与作用域加固 → 跑通过 → 提交
- [x] T2 写前字节校验与失败中止
  - 接口：Consumes T1 的提交构造结果与 `batchExpectations`；Produces push 前校验函数（写入 key 的树内 blob 哈希必须等于预期、删除 key 必须不在树中）与失败回滚（`update-ref` 回 `prevHead`、不 push）
  - 阻塞：T1
  - 步骤：写失败测试（注入不一致的提交树/期望哈希，断言不 push、HEAD 回到写前、错误显性）→ 跑失败 → 在单写/批写/删除路径接入 push 前校验并保留 push 后复核 → 跑通过 → 提交
- [x] T3 换行假冲突一次性修复工具（dry-run + 双方向 apply + 快照）
  - 接口：Consumes `createSyncV2ConflictStore`、`createBaselineStore`、`readManifestV2`/`writeManifestV2`、provider 读/写/删与 `convergePath`；Produces `planEolRepair` / `applyEolRepair`（`src/sync/v2/engine/eol-conflict-repair.ts`）与 CLI `scripts/repair-sync-v2-eol.mjs`
  - 阻塞：T1, T2（apply 写入依赖字节透明通道；检测与 dry-run 可先行）
  - 步骤：写失败测试（仅换行差异可识别、真实内容差异拒绝、dry-run 零写入、`delete-remote` 与 `restore-local` 夹具收敛、冲突关闭、快照可恢复）→ 跑失败 → 实现检测/计划/快照/双方向 apply 与 CLI → 跑通过 → 提交
- [x] T4 文档、变更记录与收尾验证
  - 接口：Consumes T1–T3 的实现与测试；Produces `CHANGELOG.md` Unreleased 条目、`docs/architecture/sync-rules.md` 规则更新、`docs/evidence/sync-channel.md` 证据段、walkthrough 验收记录
  - 阻塞：T1, T2, T3
  - 步骤：基线检查 → 更新文档与证据 → 跑 `npm run typecheck`、定向测试、全量 `npm test`、`npm run build`（TEMP/TMP→`.tmp/buildtmp`）、`npm run check:all`、`node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs` → 写 walkthrough 并逐条判定 AC
