# Walkthrough — Issue #281：sync-v2 冲突裁决远端 hash 口径统一

> 状态：done

## 1 改动

- [chunked-provider.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/providers/chunked-provider.ts)：`readLogical` 读取缺失分块时，将 `kind: 'notfound'` 转为 `SyncTransportError(kind: 'protocol', retryable: false, code: 'chunk-corrupt')`，保证 `provider.read` 抛 `notfound` 严格等价于对象本身不存在。
- [host-diff.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/engine/host-diff.ts)：拆出 `openHostProviderStackDetailed`（`openHostProviderStack` 行为不变），新增内部 `createHostConflictRemoteObserver`（不导出到 `src/sync/engine/index.ts`）：直读包装栈真实对象字节算明文域 sha256；未配密码遇 `SealedBlob`、密文损坏、缺块与其它异常一律 fail-closed 返回 `{ kind: 'undetermined', reason: <安全机器码> }`；批量 `observeRemoteSnapshot` 整批只开/连一次栈、去重并按上限 8 并发读取，任一项 `undetermined` 整批 fail-closed。
- [assemble.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/engine/assemble.ts)：按三级优先级接线冲突远端观测器——`options.observeConflictRemote`（且将 `observeConflictRemoteSnapshot` 置为 `undefined`，防止批量绕过注入）> `options.credentials`（生产默认直读真实对象）> `options.diff`（仅兼容无 `credentials` 的旧测试替身）。
- [remote-mutation.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/engine/remote-mutation.ts)：将 `case 'pulled'` 从 `case 'removed-local'` 拆出；仅当双侧已收敛（`localHash === remoteHash !== null`）且 `observed !== null && observed.objects[path]?.hash !== record.remoteHash` 时发出 `putMutation(path, record.remoteHash)`（并撤销同名墓碑），无漂移时保持 `manifestRequired: false`。
- [runtime.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/engine/runtime.ts)：`RoundGroupState` 新增 `canWriteRemote`，仅在 `!decryptOnly && (result.direction !== 'pull' || pendingRemoteMutation)` 时置为 `true`；统一由 `shouldCommitRemoteManifest` 守卫 `willCommitRemote`、清单提交循环与 `roundChanged`（文件行数 1727 → 1726，守住体量棘轮上限 1727）。
- 测试与变更日志：
  - [chunked-provider.test.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/providers/chunked-provider.test.ts)：补缺块返回 `protocol / chunk-corrupt` 断言。
  - [remote-mutation-set.test.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/src/sync/engine/remote-mutation-set.test.ts)：补 `pulled` 漂移发出 `put(path, remoteHash)` 单测。
  - [v2-issue-281-conflict-remote-hash.test.ts](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/tests/sync/v2-issue-281-conflict-remote-hash.test.ts)：新增 Issue #281 端到端回归测试（5 例，仅经公开 barrel 导入）。
  - [CHANGELOG.md](file:///D:/Projects/personal/dsh-config-manager/.agents/worktrees/issue-281-conflict-remote-hash/CHANGELOG.md)：`[Unreleased]` → `Fixed` 补充 `#281` 双语条目。

## 2 验证证据

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 分块单测（TDD 红→绿） | `node --test src/sync/providers/chunked-provider.test.ts` | PASS（14/14） |
| 专项回归 + 相关 sync-v2 单测 | `node --test src/sync/providers/chunked-provider.test.ts src/sync/engine/remote-mutation-set.test.ts src/sync/engine/assemble.test.ts src/sync/engine/conflict-state-machine.test.ts src/sync/engine/runtime.test.ts tests/sync/v2-issue-281-conflict-remote-hash.test.ts` | PASS（`tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 5/5；其余 88/88） |
| 构建 | 同盘 `TEMP`/`TMP` 下 `npm run build` | PASS（`BUILD_EXIT=0`，`tsdown` 1604ms，见 Ruling 2） |
| 类型检查 | `npm run typecheck && npm run typecheck:tests` | PASS（`TC_EXIT=0`, `TCT_EXIT=0`） |
| 全量测试 | `npm test` | PASS（8656 tests, 8652 pass, 0 fail, 4 skipped, 90.2s） |
| 全量门禁 | `npm run check:all` | PASS（`CHECK_ALL_EXIT=0`：shape / depcruise 959+847 / knip 114/114+103/103 / docs / css 54/54 / layout / typecheck 全 0 违规） |
| 计划/路径/文档 lint | `node scripts/check-plans.mjs && node scripts/check-doc-paths.mjs && npm run docs:lint` | PASS（以收尾复跑结果为准） |

## 3 验收判定

| AC | 判定 | 证据 |
| --- | --- | --- |
| AC1 | PASS | `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 覆盖 `M ≠ R`、孤儿对象（`M = null, R ≠ null`）、幽灵条目（`M ≠ null, R = null`）均通过；真实对象改为 `R2` 时 `resolve` 与 `resolve-batch` 均拒报 `conflict-plan-changed` |
| AC2 | PASS | `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 覆盖漂移下 `keep-local` / `use-remote` / `delete` 双向单轮收敛：清空冲突、推进基线、远端 `manifest.json` 同步自愈（`remote-mutation-set.test.ts` 同时覆盖 `pulled` 漂移规则） |
| AC3 | PASS | `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 验证纯 `pull` 与 `decrypt-only` 通道 `pull` 在漂移场景下 `writeCalls` 零增长 |
| AC4 | PASS | `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 验证有密码加密通道解密校验明文 hash 通过；无密码遇 `SealedBlob` 与错密码/密文损坏均报 `conflict-resolve-unavailable (sealed-unreadable)`；分块缺块报 `conflict-resolve-unavailable (chunk-corrupt)`（`chunked-provider.test.ts` 同口径验证） |
| AC5 | PASS | `tests/sync/v2-issue-281-conflict-remote-hash.test.ts` 验证 `resolve` / `resolve-batch` 零调用 `scanLocal` 与 `listDetailed`；批量仅开/连一次栈（2 次云端探测 `connect` + 1 次栈 `connect`）；显式注入 `options.observeConflictRemote` 时批量路径不绕过 |
| AC6 | PASS | `npm run build`（同盘 `TEMP`/`TMP`）、`npm run typecheck`、`npm run typecheck:tests`、`npm test`（8652/8656 pass, 0 fail）、`npm run check:all`（0 违规）、`check-plans`、`check-doc-paths` 全部通过 |

## 4 决策 / 偏差（Ruling）

- `Ruling: 将新回归测试从 src/sync/engine/issue-281-conflict-remote-hash.test.ts 迁至 tests/sync/v2-issue-281-conflict-remote-hash.test.ts 并改走公开 barrel 导入 — check:layout 拦截 src/sync/engine 平铺文件数 82/81 超限，且 tests/ 受 outside-sync-uses-barrels 规则约束 — 无生产行为变化，若后续需测内部非导出函数应先评估是否需要下沉或复用现有测试文件。`
- `Ruling: Windows 环境下 npm run build 使用同盘 TEMP/TMP 执行 — 默认跨盘（D:\ worktree → C:\Users\...\AppData\Local\Temp）触发 rolldown-plugin-dts / tsgo mkdir Access is denied — 仅影响本机临时目录环境变量，不修改构建配置或仓库脚本。`

## 5 未验证 / 遗留

- 尚未做真机 WebDAV（如坚果云等）端到端复现验证；本轮证据均来自内存模拟 provider 与全量自动测试。
- 改动位于隔离 worktree 分支 `fix/issue-281-conflict-remote-hash`，尚未提交、推送或合并至 `main`。
