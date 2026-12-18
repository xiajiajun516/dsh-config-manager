# WebDAV v2 空远端观测误判与首推缺基集合（issue #213）

**Goal:** 让全新空 WebDAV 远端（`<配置根>/v2/` 集合不存在）的 Sync v2 观测得到 `missing/not-found` 并放行首次推送；推送时在基地址下幂等建出集合链并成功写入清单与对象；真实损坏与真实冲突的判定保持不变。

**依据：** GitHub issue #213；第一性原理方案经用户 2026-12-18 确认；适用规则 `AGENTS.md`、`docs/architecture/sync-rules.md`、`docs/evidence/sync-channel.md`（v1 `ensureCollection` 的 409 二义经验）。

## 0 已核实事实

- v2 WebDAV 基地址由 `deriveWebDavV2BaseUrl()` 派生（`src/sync/v2/engine/host-diff.ts:103-119`，在配置 URL 后追加 `/v2`）；空远端上 `<base>/v2/` 集合不存在。
- `WebDavProvider.read()`（`src/sync/v2/providers/webdav-provider.ts:249-258`）只把 404/410 判为 notfound；GET 遇到「父集合不存在」的 409 会走 `httpFailure`；`src/sync/v2/providers/listing.ts:75-77` 的 `isDefiniteMissingStatus` 只认 404/410。0.16.0 的 `observe.ts` 把非可重试错误收敛成 `corrupt/unparsable`，触发 `safety-gate.ts` R-03 `remote-manifest-corrupt`。
- `listDetailed()`（`webdav-provider.ts:159-238`）对根集合 409 直接抛错；`getVersion()`、`remove()` 也未处理父集合缺失的 409。
- `ensureParentCollections()`（`webdav-provider.ts:361-376`）只按对象 key 的父段 MKCOL，不确保基地址集合；`manifest.json` 为单段 key 时直接返回；MKCOL 409 一律当已存在继续。首次推送在 `src/sync/v2/engine/runtime.ts:1040` 写 `manifest.json` 时 PUT 到不存在的 `/v2/` 仍会 409。
- v1 `src/sync/webdav/webdav-transport.ts:824-870` 已记录坚果云对已存在目录回 409，并对 MKCOL 409 先补父级再重试。
- UI：`src/client/sync/v2/v2-labels.ts:224-249` 的 `stateUnreadableTier` 只按 errno 分档，`remote-manifest-corrupt` / `diff-source-failed` 落入 unknown 档，显示为「未识别的读取失败：{code}」。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 读路径只在正面确认父集合缺失时把 409 归为缺失 | 缺失与存疑不对称：不能把真实冲突猜成缺失；用父集合 PROPFIND 确证 |
| 2 | 观测与预览绝不发 MKCOL | 只读查询保持无副作用，只读凭据也能观测已有远端 |
| 3 | 写路径确保基地址集合与 key 的各级父集合；MKCOL 409 用 PROPFIND 确证 | 修首推 PUT 409；不盲信 409；不向基地址以上创建目录，保持 S-21 路径不变量 |
| 4 | 读与写共用「集合链」定义 | 存在性判断与物化不能再次漂移 |
| 5 | 列表 missing 但清单可读的矛盾观测判 corrupt | 矛盾证据 fail-closed，不返回 ok + 空对象列表 |
| 6 | UI 为已知引擎码补明确文案 | 真正损坏时用户能看懂，不再显示「未识别」 |

## 2 改动面

- `src/sync/v2/providers/webdav-provider.ts`：共享集合链辅助；`read` / `getVersion` / `remove` 的 409 父集合探测；`listDetailed` 根 409 → missing；写路径基集合 ensure 与 409 确证。
- `src/sync/v2/providers/observe.ts`：listing missing 与 manifest ok 的矛盾守卫。
- `src/sync/v2/providers/webdav-provider.test.ts`、`observe-webdav.test.ts`、`observe.test.ts`：回归测试。
- `src/client/sync/v2/v2-labels.ts`、`src/client/sync/sync-locales.ts`、`src/client/sync/v2/v2-labels.test.ts`：引擎码文案映射。
- 文档面：`CHANGELOG.md`、`docs/evidence/sync-channel.md`。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 空远端（根 PROPFIND 404/409、GET manifest 409 且父集合 PROPFIND 404/409）观测为 `{status:'missing', reason:'not-found', objects:[]}` |
| AC2 | GET 409 且父集合 PROPFIND 207 仍报 conflict；401/403/5xx/网络错误原样上抛，不折成 missing |
| AC3 | 写路径在基地址集合缺失时先 MKCOL 基地址再 PUT 成功；基地址 MKCOL 409 后 PROPFIND 207 视为已存在；PROPFIND 404/409 报明确错误 |
| AC4 | 列表 missing 而清单 ok 的矛盾观测返回 corrupt；真实 corrupt（坏 JSON / 解不开密文）仍被 R-03 拒绝 |
| AC5 | 所有请求 URL 仍位于基地址之下（S-21 测试通过），观测路径零 MKCOL |
| AC6 | UI 对 `remote-manifest-corrupt`、`diff-source-failed` 给出明确中文/英文文案，不再显示未识别 |
| AC7 | `npm run typecheck`、相关 `npm test`、`npm run check:all` 通过 |

## 4 边界 / 风险

- 父集合 PROPFIND 自身返回 404/409/410 视为父集合缺失；401/403/5xx/网络错误原样上抛。
- `listDetailed` 的子集合 409 仍按错误处理，避免静默丢子树。
- 基地址 ensure 只在写路径；成功后可在 provider 实例内记忆，避免每次写多一次 MKCOL。
- 若 PROPFIND 根 409 但 GET manifest 成功，由 observe 守卫判 corrupt（fail-closed）。
- 无真实 WebDAV 凭据做端到端复测：用注入 HTTP 桩覆盖协议分支，真实坚果云复测留待用户验证。

## 5 非目标

- 不改 v1 通道，不改 S3 / Git / Gist provider。
- 不改同步协议、manifest 格式与 R-03 安全门语义。
- 不做真实 WebDAV 凭据测试，不发版。
