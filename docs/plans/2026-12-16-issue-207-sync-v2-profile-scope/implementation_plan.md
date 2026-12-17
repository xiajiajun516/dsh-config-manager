# Issue #207：Sync v2 Profile 凭据作用域修复计划

日期：2026-12-16 ｜ 状态：待维护者确认（仅计划，未改业务代码）
基线：`origin/main` `6006b6b3` ｜ worktree：`dsh-a2569207-17a6`
Issue：https://github.com/xiajiajun516/dsh-config-manager/issues/207

- 文档面：无

## 1. Goal

修复 Sync v2 在非默认 Profile（如 `desktop`）下「写入按档案追加 `__<PROFILE>` 后缀、读取却落回默认档案裸槽位」的问题，使 observe / diff / push / pull / auto-sync / remote timeline / 版本恢复对所有通道使用与写入完全相同的逻辑凭据槽位。

完成判据：

1. `desktop` 档案下 Git / WebDAV / S3（含 oss/cos/minio/kodo）的 v2 读取 ref 与写入 ref 逐字相等，例如 `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD__DESKTOP`。
2. 默认档案 `web` 继续使用历史裸槽位，不生成也不读取 `__WEB`。
3. `desktop` 槽位缺失且默认裸槽位存在时，v2 必须报缺凭据，绝不读裸槽位 / 其他 Profile 的槽位。
4. observe / diff / push / pull / auto-sync 共用同一解析规则；不新增第二套槽位命名或回退。
5. 加密密码槽位与数据面凭据槽位口径一致，已有加密快照的 key 派生规则不变。

## 2. 现状与根因（已排查结论）

### 2.1 槽位规则

`src/sync/sync-scope.ts`：

- 默认档案 `SYNC_DEFAULT_PROFILE = 'web'`：`syncScopeSuffix('web') === ''`，沿用历史槽位名。
- 非默认档案：追加 `__` + 大写且非字母数字折成下划线的档案名；`desktop` → `__DESKTOP`。
- 非默认档案同步目录：`<dataDir>/sync-profiles/<profile>`。

### 2.2 写入侧正确

`POST /sync/config` → `src/routes/sync.ts` 的 `syncRoutes` 从 `env.syncScope` 取 `syncScope` → `prepareSync`（`src/index.ts`）显式传 `parseSyncBody(body, { credentials, scope: syncScope })` → `parseSyncBody` 写 `tokenRef` / `webdavPasswordRef` / `scopeRef(cloudSecretRef(...))`。

v1 读取侧同样使用 `syncScope.tokenRef`、`syncScope.webdavPasswordRef`、`syncScope.scopeRef(cloudSecretRef(...))` 与 `passwordRef(...)`；status 显示正常也来自这条正确链路。

### 2.3 v2 读取侧丢失 scope（根因）

`src/sync/v2/engine/host-diff.ts` 的 `specOf()` 第 125 行：

```ts
const scope = syncScopeOrDefault(options.syncDir)
```

`syncScopeOrDefault(syncDir, scope?)` 未收到第二个参数时返回默认档案 `web` 的历史槽位名（无后缀）。所有 v2 通道凭据都经 `specOf()` 解析：

- diff / observe：`makeSyncV2Engine` → `createLazyHostDiffSource` → `makeHostDiffDeps` → `specOf()`
- run / push / pull：`createSyncV2RunHost` → `makeSyncV2Runtime` → `resolveHostProviderSpec` → `specOf()`
- auto-sync：`AutoSyncScheduler` → `runV2Round` → 同一个 `syncV2Run` → `makeSyncV2Runtime` → `specOf()`
- v2 主动迁移：`runAutoMigration` 复用注入的 `diffPort` / `runPort`（即 `makeSyncV2Engine` 与 `syncV2Run`），间接命中同一根因
- remote timeline / 远端版本读取：`resolveHostProviderSpec` → `specOf()`
- 远端对象读取器：`createHostRemoteReader` → `specOf()`

### 2.4 直接证据

| 通道 | 写入（desktop） | v2 读取（当前 `specOf`） |
|---|---|---|
| WebDAV | `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD__DESKTOP` | `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD` |
| S3 | `DSH_CONFIG_MANAGER_SYNC_S3_SECRET_ACCESS_KEY__DESKTOP` | `DSH_CONFIG_MANAGER_SYNC_S3_SECRET_ACCESS_KEY` |
| Git | `DSH_CONFIG_MANAGER_SYNC_TOKEN__DESKTOP` | `DSH_CONFIG_MANAGER_SYNC_TOKEN` |

同一文件中的加密密码辅助函数（`localSlotHasPassword` / `resolveHostChannelCipher`）已用 `profileOfSyncDir(syncDir)` 读到正确档案，只有 channel provider 凭据用了默认槽位，导致同一文件内两套解析口径并存。

错误表现：

- WebDAV / S3 / Gist：`specOf` 的 `hasSecret` 检查失败，直接抛 `credential-missing`。
- Git：token getter 返回空，不预检，通常表现为远端认证失败。
- 若默认裸槽位留有 `web` 的凭据，desktop 操作会静默使用 `web` 的凭据——比缺凭据更严重，属于跨 Profile 凭据隔离破坏。

影响范围：所有非默认 Profile；默认 `web` 不受影响。Desktop 通常运行非默认 Profile，因此普遍命中；普通浏览器通常运行 `web`，看起来正常。

## 3. 方案

### D1 在 `sync-scope.ts` 增加唯一的「从 syncDir 还原 scope」入口

```ts
export function syncScopeFromDir(syncDir: string): SyncScope {
  const parent = dirname(syncDir)
  if (basename(parent) === SYNC_SCOPES_DIR_NAME) {
    return syncScopeFor(dirname(parent), basename(syncDir))
  }
  return syncScopeOrDefault(syncDir)
}
```

语义：

- 标准非默认目录 `<dataDir>/sync-profiles/<profile>` → 与写入端 `syncScopeFor(dataDir, profile)` 完全相同的 scope。
- 标准默认目录 `<dataDir>/sync` 与测试/历史临时目录 → 保持历史默认语义（无后缀槽位），现有一大批使用 `mkdtemp` 顶层目录的测试不被破坏。
- 不回退读取其他 Profile 的带后缀槽位；`desktop` 缺失就是缺失。

选此方案而不是给所有 v2 options 增加必填 `scope`：调用链横跨 engine / runtime / assemble / timeline / host-restore 与大量测试夹具，改动面大；生产 `syncDir` 本身就是由 `syncScopeFor` 生成的，从目录还原与写入端是同一份 scope 数据，且能把现有的 `profileOfSyncDir` 局部推导收敛到 `sync-scope.ts` 的单一实现。若维护者更偏好编译期强制，可改为显式注入必填 `scope`，但需同步更新所有装配点与测试夹具，作为备选不在本轮默认实施。

### D2 `host-diff.ts` 统一走 `syncScopeFromDir`

- 删除 `host-diff.ts` 内的 `profileOfSyncDir`。
- `specOf`：`const scope = syncScopeFromDir(options.syncDir)`，所有凭据槽位从 `scope` 取：
  - Git：`scope.tokenRef`
  - WebDAV：`scope.webdavPasswordRef`
  - S3 / Gist：`scope.scopeRef(cloudSecretRef(...))`
- `localSlotHasPassword` 与 `resolveHostChannelCipher` 也改用 `syncScopeFromDir(syncDir)`，密码槽位用 `scope.passwordRef(...)`（或等价的 `syncPasswordRef(..., scope.profile)`）；`createPasswordSnapshotCipher` 的盐值 `${config.transport}:${scope.profile}` 保持不变。
- 更新文件头注释，不再写「读取凭据按默认槽位」的旧口径。

### D3 收敛 timeline 的 Git 分支路径推导

`src/sync/v2/timeline/remote-timeline.ts` 第 561-566 行当前用 `syncScopeFor(path.dirname(options.syncDir), profile)` 手动推导，且对非默认目录算出的 `rootDir` 不正确（当前只用到 `tokenRef` 才未暴露）。改为 `syncScopeFromDir(options.syncDir)`，使时间线与数据面共用同一 scope 解析。

### D4 明确不做

- 不改槽位命名规则、不加 `__WEB`、不做旧槽位迁移改造。
- 不加「带后缀找不到就回退读裸槽位」的兼容分支。
- 不改 v1 `makeSyncEngine` / `parseSyncBody` / `syncRoutes` 的正确链路。
- 不修 `bootSyncScope` 与 `mkdirSync(syncDir)` 的启动继承顺序问题（详见 §8 第 5 条，另行追踪，避免混入 #207）。
- 不改 UI 文案与客户端代码。

## 4. 预计改动清单

| 文件 | 改动 |
|---|---|
| `src/sync/sync-scope.ts` | 新增并导出 `syncScopeFromDir` |
| `src/sync/v2/engine/host-diff.ts` | 用 `syncScopeFromDir` 替换默认 scope 与 `profileOfSyncDir`；数据面与加密槽位统一 |
| `src/sync/v2/timeline/remote-timeline.ts` | Git 分支改用 `syncScopeFromDir`，移除局部路径推导 |
| `src/sync/sync-scope.test.ts` | 补 `syncScopeFromDir` 默认 / 非默认 / 非法路径 / 临时目录用例 |
| `tests/sync-v2-profile-credential-scope.test.ts`（新增） | #207 回归矩阵：三通道、默认档案、隔离、observe/diff、写读同槽位、加密 |
| `src/sync/v2/engine/runtime.test.ts` | desktop runtime：push/pull 所用 provider spec 读取 `__DESKTOP` |
| `src/sync/v2/coordinator/host-autosync.test.ts` | desktop 自动同步入口不读默认槽位 |
| `CHANGELOG.md` | `## [Unreleased]` 补一条用户可感知修复记录 |

不改 `docs/contracts/*`、schema、客户端样式与 v1 同步入口。若需要过程证据，补到 `docs/evidence/` 对应同步域文档，不扩大业务改动面。

## 5. 实施顺序与任务

见 `tasks.md`。核心顺序：先用现有 API 写 desktop 目录布局的回归测试（改前必须红）→ 新增 `syncScopeFromDir` → 替换 `host-diff.ts` 与 timeline 推导 → 跑类型检查与相关测试 → 补 CHANGELOG → 门禁验证 → 单个 commit。

## 6. 验证口径

见 `verify.md`。除相关单测外，最终跑 `npm run typecheck`、`npm test` 与 `npm run check:all`（worktree 干净，可归因）。

## 7. 风险与回滚

- **路径约定假设**：`syncScopeFromDir` 依赖 `<dataDir>/sync-profiles/<profile>` 布局，与 `sync-scope.ts` 现有文档及 `profileOfSyncDir` 一致；用默认目录、非默认目录、临时目录三类测试钉住。
- **默认档案兼容**：`web` 仍走无后缀槽位，`syncScopeFromDir` 必须保持与 `syncScopeOrDefault` 完全相同的默认槽位结果。
- **加密兼容**：密码槽位改用 `scope.passwordRef` 后，`profile` 字符串与盐值生成必须不变；用 desktop 加密槽位回归测试。
- **跨 Profile 泄露**：`desktop` 槽位缺失但裸槽位存在时必须继续报错，测试要断言「不能成功」。
- **回滚**：实现改动合并为一个独立 commit，回滚用 `git revert <sha>`；不改动既有工作区历史。

## 8. 其他潜在影响与相邻发现

以下条目用于避免修复范围被误判；其中只有第 1、2、3、6 条直接属于本轮改动面或验证面，第 4 条做审计不改设计，第 5 条明确另案处理。

| # | 发现 | 证据 / 位置 | 本轮处置 |
|---|---|---|---|
| 1 | **跨 Profile 凭据泄露风险（高）**：当前 v2 不是回退到其他带后缀槽位，而是直接读历史裸槽位，裸槽位就是默认档案 `web` 的槽位。若裸槽位有值，desktop 的 v2 操作会静默使用 `web` 的凭据成功 | `host-diff.ts:125` 的 `syncScopeOrDefault` 无 scope；`sync-scope.ts:83-87` 中 `web` 后缀为空 | 纳入本轮验收：desktop 槽位缺失且裸槽位存在时必须报 `credential-missing`，不得成功；见 T1 隔离用例与 `verify.md` #5 |
| 2 | **实际影响面比 Issue 描述更广**：除 diff / push / pull / auto-sync 外，v2 远程时间线（S3/WebDAV 归档）、版本恢复（`createHostRemoteReader` / 远端版本对象读取）、主动迁移（`diffPort` / `runPort`）都经过同一根因链路 | `src/sync/v2/timeline/remote-timeline.ts:584-589,634-638`；`src/sync/v2/engine/assemble.ts:146-176`；`src/routes/sync-v2.ts:1037-1075,1182-1213`；`src/sync/v2/migrate/auto-migrate.ts` 的端口注入 | 全部纳入同一方案（helper 统一解析后自动收敛）；回归测试覆盖 observe/diff、push/pull、auto-sync、timeline、版本恢复入口；迁移因复用端口归因到同一用例，不单独写重型集成测试 |
| 3 | **加密链路与数据面原本口径不一致**：`localSlotHasPassword` / `resolveHostChannelCipher` 已用 `profileOfSyncDir` 读对档案，channel provider 凭据却读默认槽位 | `host-diff.ts:365-391,400-408` | 本轮统一改用 `syncScopeFromDir` + `scope.passwordRef(...)`；回归测试覆盖 desktop 加密槽位与 key 派生兼容 |
| 4 | **`syncScopeOrDefault` 静默回落的设计风险**：其注释明说是测试夹具 / 手工装配面，但生产 v2 调用点漏传 scope 时没有编译期拦截；当前全仓只有 v2 `host-diff.ts:125` 这么误用 | 全仓 `syncScopeOrDefault` 调用点：`src/routes/sync.ts:189`（已传 `env.syncScope`，正确）、`src/sync/v2/engine/host-diff.ts:125`（漏传，根因） | 本轮用 `syncScopeFromDir` 单一入口收敛并审计调用点，不新建强制注入接口；若后续仍出现漏传，再考虑把 v2 options 的 `scope` 改为必填 |
| 5 | **相邻发现（另案，不混入 #207）**：`apply()` 先 `mkdirSync(syncDir, { recursive: true })`，再调 `bootSyncScope`；而 `adoptLegacySyncScope` 以“作用域目录已存在”为已采纳标记，会直接返回空数组，导致非默认 Profile 首次启动的历史配置/凭据继承逻辑可能从未真正执行 | `src/index.ts:2167` 先建目录，`src/index.ts:2173` 才调 `bootSyncScope`；`src/sync/sync-scope.ts:229-241` 目录存在即返回；`src/sync/sync-scope-boot.ts:43-53` 依赖 `adopted.length` | 仅记录，不在 #207 修复中改；建议另建 issue 复现验证（需要确认老用户升级路径中 config 是否丢失 / 是否需要补迁移），避免把两类根因混在一次提交 |
| 6 | **timeline Git 分支的路径推导有潜在 `rootDir` 错误**：`syncScopeFor(path.dirname(options.syncDir), profile)` 对非默认目录会算出错误的 `rootDir`，当前只用 `tokenRef` 才未暴露 | `src/sync/v2/timeline/remote-timeline.ts:561-566` | 本轮顺势改为 `syncScopeFromDir(options.syncDir)`（D3），并加 desktop Git timeline 凭据回归 |
