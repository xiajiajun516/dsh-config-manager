# 验证口径（Issue #207）

> 状态：done

## 1. 改前红证

在 T1 的回归测试写好后、T2/T3 实现前运行，预期失败：

```powershell
node --test tests/sync-v2-profile-credential-scope.test.ts
```

记录失败用例名与关键输出（应显示读取了无后缀槽位，或 desktop 槽位缺失时报 `credential-missing` / token `undefined`）。

## 2. 改后定向验证

```powershell
npm run typecheck
node --test src/sync/sync-scope.test.ts
node --test tests/sync-v2-profile-credential-scope.test.ts
node --test src/sync/v2/engine/host-diff.test.ts
node --test src/sync/v2/engine/e2e-diff.test.ts
node --test src/sync/v2/engine/runtime.test.ts
node --test src/sync/v2/engine/host-run.test.ts
node --test src/sync/v2/engine/host-restore.test.ts
node --test src/sync/v2/engine/assemble.test.ts
node --test src/sync/v2/engine/assemble-sources.test.ts
node --test src/sync/v2/coordinator/host-autosync.test.ts
node --test src/sync/v2/timeline/remote-timeline.test.ts
```

## 3. 无回归门禁

worktree 干净、没有他人在飞改动，可按仓库验证顺序执行：

```powershell
npm test
npm run check:all
```

本轮不修改客户端代码/样式，不需要 `npm run build` 与 `npm run smoke`；若后续改动意外触及客户端，再补这两步。

## 4. 行为验收清单

| # | 验收点 | 证据 |
|---|---|---|
| 1 | desktop + Git 读 `DSH_CONFIG_MANAGER_SYNC_TOKEN__DESKTOP` | `profile-credential-scope.test.ts` Git 用例 |
| 2 | desktop + WebDAV 读 `..._WEBDAV_PASSWORD__DESKTOP`，observe/diff 不报缺凭据 | WebDAV 用例 + `makeHostDiffDeps` 用例 |
| 3 | desktop + S3 读 `..._S3_SECRET_ACCESS_KEY__DESKTOP` | S3 用例 |
| 4 | 默认 web + 三通道仍读裸槽位，不读 `__WEB` | 默认档案用例 |
| 5 | desktop 缺失、裸槽位有值 ⇒ 仍报 `credential-missing`，不跨 Profile 读取 | 隔离用例 |
| 6 | 不同非默认 Profile 各自槽位隔离（`work` / `Test-1`） | Profile 用例 |
| 7 | observe / diff 使用 desktop 凭据 | `makeHostDiffDeps` + fake provider |
| 8 | runtime push / pull 使用 desktop 凭据 | `runtime.test.ts` 增补用例 |
| 9 | auto-sync 入口不读默认槽位 | `host-autosync.test.ts` 增补用例 |
| 10 | 缺 desktop 凭据错误码与 `ref=` 正确，且无凭据明文 | 缺凭据用例 |
| 11 | 加密槽位 desktop 正确识别，key 派生不变 | 加密槽位用例 |
| 12 | v2 无第二个绕过点：`syncScopeOrDefault` / `profileOfSyncDir` 生产调用审计通过 | T5 的 grep 结果；仅 `routes/sync.ts` 的显式 scope 与测试夹具遗留 |

## 5. 交付记录要求

- 每条命令写真实退出码；未运行/无法归因的标记 `NOT VERIFIED` 并说明原因。
- `npm run check:all` 若因无关基线失败，贴出失败项并说明归属；不得以「应该没问题」代替结果。
- 提交前 `git status --porcelain` 核对只含本轮文件；`CHANGELOG.md` 条目写入 `## [Unreleased]`。
