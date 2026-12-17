# 任务分解（Issue #207）

> 纪律：先红后绿。所有目录布局用临时目录，不写用户真实 `$DSH_HOME`。不修改与本修复无关的 v1 / UI / 启动继承代码。

## T0 改前基线

- 确认当前 worktree 干净，基线 `6006b6b3`。
- 运行现有相关测试，记录全绿基线：

```powershell
node --test src/sync/sync-scope.test.ts
node --test src/sync/v2/engine/host-diff.test.ts
node --test src/sync/v2/engine/e2e-diff.test.ts
node --test src/sync/v2/engine/runtime.test.ts
```

## T1 先写回归测试（改前必须红）

新增 `tests/sync-v2-profile-credential-scope.test.ts`，使用 `<tmp>/sync-profiles/desktop` 与 `<tmp>/sync` 布局，只注入对应槽位凭据：

1. **desktop + WebDAV**：只提供 `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD__DESKTOP`；`resolveHostProviderSpec` 返回口令，`makeHostDiffDeps(...).observe(...)` 不抛 `credential-missing`。
2. **desktop + S3**：只提供 `DSH_CONFIG_MANAGER_SYNC_S3_SECRET_ACCESS_KEY__DESKTOP`；`resolveHostProviderSpec` 成功且 getter 返回 desktop 密钥。
3. **desktop + Git**：只提供 `DSH_CONFIG_MANAGER_SYNC_TOKEN__DESKTOP`；`resolveHostProviderSpec` 的 token getter 返回 desktop token。
4. **默认 web + 三通道**：`<tmp>/sync` 下仍只读无后缀槽位，且不读取 `__WEB`。
5. **Profile 隔离**：
   - 非默认档案只读自己的 `__<PROFILE>`；用 `work`（`__WORK`）与含符号的档案名（如 `Test-1` → `__TEST_1`）验证。
   - desktop 槽位缺失、裸槽位有值：WebDAV / S3 必须继续报 `credential-missing`，Git token getter 为 `undefined`，不能返回裸槽位凭据。
6. **写入与读取同槽位**：用 `parseSyncBody` + desktop `syncScope` 保存配置（写入 `__DESKTOP`），再用同一 credentials 存储构造 desktop `syncDir` 的 `makeHostDiffDeps`，断言读取 ref 与写入 ref 一致且不报错。
7. **observe / diff**：desktop + WebDAV + fake provider，`makeHostDiffDeps().observe()` 与 `preview()` 成功（使用 P1 fake provider 夹具）。
8. **runtime push / pull**：`makeSyncV2Runtime` 配 desktop `syncDir` + 仅 desktop 凭据 + 捕获 spec 的 `providerFactory`；断言构造成功、spec 凭据读取 `__DESKTOP`；用现有 runtime 夹具触发 `runOnce`（push 与 pull 各一条）确认 provider 侧拿到 desktop 凭据，不出现 `credential-missing`。
9. **auto-sync**：用 desktop `syncDir` + 仅 desktop 凭据构造 `createSyncV2RunHost`，经 `makeHostV2AutosyncRunner` 的 timer 路径触发 `enqueue` / `runOnce`；断言不因读默认槽位报 `credential-missing`，且 provider spec 取 `__DESKTOP`。
10. **缺凭据**：desktop 空凭据时 WebDAV / S3 错误码为 `credential-missing`，`detail` 的 `ref=` 指向带 `__DESKTOP` 后缀槽位，且错误文本不含凭据值。
11. **加密槽位**：desktop 布置 `DSH_CONFIG_MANAGER_SYNC_ENCRYPT_PASSWORD_WEBDAV__DESKTOP`，`resolveHostChannelEncryption` 判为 encrypted，`resolveHostChannelCipher` 读出可用 cipher；裸槽位有值不替代。
12. **remote timeline（桌面）**：S3/WebDAV desktop 目录下 `resolveHostProviderSpec` / timeline 读源使用 `__DESKTOP`（可用 fake provider 验证；若时间线集成夹具成本高，至少断言 spec 与 `listHostRemoteV2Timeline` 入口传入的 provider 凭据 getter）。

先在当前代码上运行该新测试，保存失败输出作为红证。预期 desktop 用例失败于读 `DSH_CONFIG_MANAGER_SYNC_WEBDAV_PASSWORD` / S3 裸槽位 / Git token 为空（`credential-missing` 或 token `undefined`）。

补充 `src/sync/sync-scope.test.ts` 用例（可在 T2 开始时写，导出未实现前先红）：

- `<dataDir>/sync-profiles/desktop` → `profile === 'desktop'`、`tokenRef` 带 `__DESKTOP`、`dir` 不变。
- `<dataDir>/sync` → 默认 `web`、无后缀。
- 临时顶层目录（现有测试形态）→ 默认无后缀，目录即传入 `syncDir`。

## T2 实现 `syncScopeFromDir`

- `src/sync/sync-scope.ts`：
  - 引入 `basename` / `dirname`。
  - 新增并导出 `syncScopeFromDir(syncDir)`，语义见 `plan.md` §D1。
  - 保持 `syncScopeOrDefault` 现有签名与语义不变。
- 补完 `sync-scope.test.ts` 的 helper 单测并转绿。

## T3 修复 host-diff 读取链路

- `src/sync/v2/engine/host-diff.ts`：
  - 引入 `syncScopeFromDir`。
  - 删除本文件 `profileOfSyncDir`。
  - `specOf` 使用 `syncScopeFromDir(options.syncDir)`；WebDAV 密码、S3/Gist 密钥、Git token 都从该 scope 取。
  - `localSlotHasPassword`、`resolveHostChannelCipher` 使用 `syncScopeFromDir(options.syncDir)` 与 `scope.passwordRef(...)` / `scope.profile`；key 派生字符串保持 `${config.transport}:${scope.profile}`。
  - 更新文件头注释，说明凭据与密码槽位统一按作用域目录解析。

## T4 收敛 timeline

- `src/sync/v2/timeline/remote-timeline.ts`：
  - `listHostRemoteV2Timeline` 的 Git 分支用 `syncScopeFromDir(options.syncDir)` 替代本地 `SYNC_SCOPES_DIR_NAME` 路径推导。
  - 保持 S3/WebDAV 分支通过 `resolveHostProviderSpec` 自动获得正确 scope。
  - 清理不再使用的 import。

## T5 回归转绿与记录

- 依次运行 T1 新测试、现有 host-diff / e2e-diff / runtime / host-run / host-autosync / remote-timeline / sync-scope 测试。
- 确认现有默认 web 用例全绿（零迁移）。
- 全仓审计 `syncScopeOrDefault(` 与 `profileOfSyncDir` 的生产调用点：确认 v2 侧仅剩本轮修复后的单一入口；`routes/sync.ts` 仍显式传 `env.syncScope`。把 grep 结果写进交付报告，不顺便改 v1 或 workdir 路径推导。
- `CHANGELOG.md` 的 `## [Unreleased]` 添加一条用户可读修复说明（desktop 等非默认 Profile 下 Sync v2 读取错误凭据槽位导致 `credential-missing`）。
- 不写 `docs/contracts`、不改版本号。

## T6 最终验证与交付

- 按 `verify.md` 运行全部命令；仅在本轮相关文件上 `git add`，提交一个独立 commit（不 push）。
- 汇报：改动文件、测试命令与真实退出码、PASS/FAIL/NOT VERIFIED、遗留项（含 §8 的启动继承顺序问题另案）。
