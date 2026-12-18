# Walkthrough — WebDAV v2 空远端观测误判与首推缺基集合（issue #213）

> 状态：done

## 1 改动

- `src/sync/v2/providers/webdav-provider.ts`
  - 新增共享集合链 `collectionPrefixesOf(key)`（基地址 `''` → key 各级父集合），读写共用。
  - `read()` / `getVersion()` / `remove()` 遇到 409 时调用 `parentCollectionMissing()`：父集合 `PROPFIND Depth:0` 返回 404/409/410 才判缺失，207/2xx 保持真实 conflict，401/403/5xx/网络错误原样上抛。
  - `listDetailed()` 根集合 `PROPFIND` 409 归 `missing`；子集合 409 仍抛错，不静默丢子树。
  - `ensureParentCollections()` 改为先 `ensureBaseCollection()`（MKCOL 基地址；409 用 PROPFIND 确证，确证不了抛 `webdav-collection-create-failed` 且不 PUT），再逐级 MKCOL key 的父集合；key 安全性校验提前到任何请求之前（保持 S-21 零请求拒绝）。
- `src/sync/v2/providers/observe.ts`
  - `listingMissing && manifest ok` 的矛盾观测返回 `corrupt/unparsable`，不返回 `ok + objects: []`。
- `src/client/sync/v2/v2-labels.ts` / `src/client/sync/sync-locales.ts`
  - 新增 `STATE_UNREADABLE_ENGINE_KEYS`，为 `remote-manifest-corrupt`、`diff-source-failed` 提供中英文专用文案，不再落入「未识别的读取失败：{code}」；`stateUnreadableTier` 抽出 `detailHead()` 共用首 token 解析并改为 `Object.hasOwn`。
- 测试：`src/sync/v2/providers/webdav-provider.test.ts`、`observe-webdav.test.ts`、`observe.test.ts`、`src/client/sync/v2/v2-labels.test.ts` 新增回归用例。
- 文档：`CHANGELOG.md` `## [Unreleased]` 修复条目；`docs/evidence/sync-channel.md` 证据小节。
- issue：已发确认评论并摘 `needs-triage`、加 `ready-for-agent` + `sync`（2026-12-18）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 定向回归测试 | `node --test src/sync/v2/providers/webdav-provider.test.ts src/sync/v2/providers/observe-webdav.test.ts src/sync/v2/providers/observe.test.ts src/client/sync/v2/v2-labels.test.ts` | PASS：53 tests / 53 pass |
| sync v2 全量测试 | `node --test "src/sync/v2/**/*.test.ts"` | PASS：1101 tests / 1101 pass（286 s） |
| typecheck（源码） | `npm run typecheck` | PASS（改动落地后首次运行；并发会话落定后复跑通过） |
| typecheck（测试） | `npm run typecheck:tests` | PASS |
| 构建 + 产物自检 | `TEMP/TMP=.tmp/buildtmp npm run build` → `node --test src/client/bundle-selfcontained.test.ts` | PASS：exit 0，Build complete（`lib/client.d.ts` 611.66 kB）；bundle 自检 1/1 |
| 计划 / 文档守卫 | `node scripts/check-plans.mjs`、`node scripts/check-doc-paths.mjs`、`node scripts/check-prose-duplication.mjs` | PASS（doc-paths 2485 refs missing=0） |
| 仓库总门禁 | `npm run check:all` | PASS（exit 0；首次运行时被共享工作区另一并发会话的未完成改动阻断，其落定后复跑全绿） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | `observe-webdav.test.ts` issue #213 用例（根 PROPFIND 404/409 + GET 409 → `missing/not-found/objects:[]`）；`webdav-provider.test.ts` 读 409 用例 |
| AC2 | PASS | `webdav-provider.test.ts`（父集合 207 → conflict；父集合 403 → auth；父集合 503 → retryable server）；`observe-webdav.test.ts`（父集合存在不伪装 missing） |
| AC3 | PASS | `webdav-provider.test.ts` 写路径用例（MKCOL 基地址 → PUT；409 → PROPFIND 207 继续 / 404、409 报 `webdav-collection-create-failed` 且零 PUT） |
| AC4 | PASS | `observe.test.ts` 矛盾观测用例；既有 corrupt/sealed/R-03 用例继续通过 |
| AC5 | PASS | 既有 S-21 恶意 href / key 零请求用例通过；`observe-webdav.test.ts` 断言观测路径零 MKCOL |
| AC6 | PASS | `v2-labels.test.ts` 已知引擎码用例（中英文键存在、非「未识别」、无 `{code}`） |
| AC7 | PASS | `npm run typecheck`、`npm run typecheck:tests`、定向测试 53 pass、sync v2 全量 1101 pass、`npm run build`（TEMP/TMP→`.tmp/buildtmp`）exit 0、`bundle-selfcontained` 1/1、`npm run check:all` exit 0、`check-plans`/`check-doc-paths` 通过 |

## 4 决策 / 偏差（Ruling）

- Ruling: 观测保持只读，不把 MKCOL 放进 observe/diff/preview — 与只读查询语义和只读凭据冲突 — 错了的代价是只读账号看状态即失败或在远端产生副作用。
- Ruling: 读路径仅凭父集合 PROPFIND 404/409/410 判缺失 — 409 状态码本身有二义，不能直接当 missing — 错了的代价是把真实冲突误判为缺失而放行覆盖。
- Ruling: 不向上创建配置根以外的目录（与 v1 `ensureAncestors` 不同） — 保持 S-21「请求留在基地址下」不变量 — 代价是配置根自身不存在时推送会明确报错而非自动创建。
- Ruling: 列表 missing 但清单可读判 corrupt — 无「ok 但对象列表缺失」合法态，矛盾证据不应产可执行差异 — 代价是 PROPFIND 异常但 GET 正常的服务端会被拒绝而不是勉强通过。

## 5 未验证 / 遗留

- 真实 WebDAV 服务端（坚果云等）无凭据，未做端到端实机复测；协议分支由注入 HTTP 桩覆盖。建议发版前/后由报告者在原环境验证「空远端 → 看差异 → 首次推送」。
- 本次未提交、未建 PR、未发版（未获用户明确要求）；issue 台账待提交后补记。
