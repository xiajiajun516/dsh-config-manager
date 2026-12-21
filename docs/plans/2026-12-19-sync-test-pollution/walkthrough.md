# Walkthrough — git provider 子目录 workdir 误改父仓 origin 的修复

> 状态：done

## 1 改动

- **根因**：`src/sync/v2/providers/git-provider.ts` 的 `establishPinLocked` 与 `managedGitHealthyLocked` 用 `git rev-parse --is-inside-work-tree` 判断 workdir 是否已初始化。workdir 位于父 git 仓库工作树内（例如测试临时目录落在本仓工作树内）时该命令沿父目录返回 `true`，于是跳过 `git init`，随后 `ensureRepositoryLocked` 对父仓执行 `remote set-url origin` / `--push`，`establishPinLocked` 的提交与 push 也落在父仓。
- **修法**：新增 `GitProvider.isWorkdirRepoRootLocked()`，用 `git rev-parse --show-toplevel` 取真实仓库根，与 workdir 经 `sameDirectoryPath()` 规范化后比对（`fs.realpath` 解析符号链接，统一 `/` 分隔符与尾斜杠，Windows 下大小写不敏感；realpath 失败回落 `path.resolve`）。仅当 workdir 本身就是仓库根才视为已初始化；否则只在 workdir 内 `git init`。`establishPinLocked` 与 `managedGitHealthyLocked` 共用该判据；空远端 + 托管 v2 本地残留分支的「隔离改名 → mkdir → 显式 init」保持不变，`hasLocalStateLocked` 等后续步骤在独立的 workdir 仓库内运行。
- **同族排查**：v1 `src/sync/git/git-transport.ts` 的 `ensureRepo` / `inspectWorkDir` / `rebuildWorkDirLocked` 只按 `path.join(workDir, '.git')` 是否存在判断；`src/sync/workdir/v2-workdir.ts` 同样只认 workdir 下 `.git`，且无 `.git` 的非空目录直接拒绝、空目录才 `git init`。两者不沿父目录命中，已隔离，未改动。
- **测试**：`src/sync/v2/providers/git-provider.test.ts` 新增 `makeNestedFixture` 与两条回归用例（非托管 `parent/nested/work`、托管 `parent/sync/v2/work`），断言 connect 前后父仓 `.git/config` 字节一致、父仓 origin fetch/push URL 不变、父仓 HEAD 不被推进、workdir 内 `.git` 存在且 `--show-toplevel` 等于 workdir 规范路径、写入只推送到 provider 自己的 bare 远端且父仓工作树无 `objects/`。认证头测试的假 `exec` 打桩由 `--is-inside-work-tree` 改为按 `--show-toplevel` 返回 workdir 路径（覆盖分隔符归一，断言未削弱）。
- **计划文档**：新建 `docs/plans/2026-12-19-sync-test-pollution/` 三件套。
- **不写 CHANGELOG.md 的理由**：这是内部测试污染 / workdir 守卫修复，不改变用户可见功能或同步协议行为；同时避免与同轮界面队改动同一文件冲突。
- **未改动**：同步协议 / 端点 / 数据面 / provider 接口；`.archify/`；全局 `~/.dsh/AGENTS.md`；暂存区保持为空，未 commit/push。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 基线（改前） | `node --test --experimental-strip-types src/sync/v2/providers/git-provider.test.ts` | PASS：13/13 |
| 先红（未修代码跑新测试） | `node --test --test-name-pattern "回归：" src/sync/v2/providers/git-provider.test.ts` | FAIL：tests 2 / pass 0 / fail 2；两用例均失败于 `connect 不得改写父仓 .git/config（包括 origin fetch/push URL）`（actual 比 expected 多 46/48 字节）；运行后本仓 `git remote -v` 仍为正确地址 |
| 先绿（修复后同测试） | `node --test --test-name-pattern "回归：" src/sync/v2/providers/git-provider.test.ts` | PASS：2/2 |
| 相关测试 | `node --test src/sync/v2/providers/git-provider.test.ts src/sync/v2/engine/remote-commit-tree-source.test.ts src/sync/git/git-transport.test.ts` | PASS：tests 111 / pass 111 / fail 0，duration_ms 187149 |
| 相关 conformance | `node --test tests/conformance/sync-v2-api.test.ts` | PASS：3/3 |
| typecheck | `npm run typecheck` | PASS（无输出错误） |
| 一道门 | `npm run check:all` | PASS（exit 0；shape / architecture / docs / css / layout / typecheck 全过） |
| 构建 | `TEMP=TMP=.tmp/buildtmp npm run build`（仅 build 步骤覆盖 TEMP/TMP） | PASS（exit 0，1.95s） |
| 全量测试（系统 TEMP） | `npm test` | PASS：exit 0，tests 9424 / pass 9420 / fail 0，约 482.7s |
| 计划校验 | `node scripts/check-plans.mjs`；`node scripts/check-doc-paths.mjs` | PASS（43 个计划目录 OK；missing=0） |
| 收尾 remote | `git remote -v` | `origin https://github.com/xiajiajun516/dsh-config-manager.git`（fetch/push 均为该地址） |
| 收尾工作区 | `git status --short` | 仅 `M src/sync/v2/providers/git-provider.ts`、`M src/sync/v2/providers/git-provider.test.ts`、`?? docs/plans/2026-12-19-sync-test-pollution/`（以及他人已有的 `?? .archify/`）；无暂存改动 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 两条新回归用例断言 workdir 内 `.git` 存在且 `--show-toplevel` 规范路径等于 workdir（非托管 + 托管 v2 均通过） |
| AC2 | PASS | 两用例对父仓 `.git/config` 字节前后 `deepEqual`，并核对 origin fetch/push URL 仍为父仓原地址；先红阶段同一断言失败证明测试能抓住改写 |
| AC3 | PASS | 两用例写入后 bare 远端 `ls-tree` 均为 `['objects/skills/a.md']`，父仓工作树无 `objects/`，托管用例 `defaultReadPin.kind === 'git-commit'` |
| AC4 | PASS | 先红：tests 2 / fail 2 且失败信息为父仓 config 被改写；修复后同命令 2/2 通过 |
| AC5 | PASS | 相关测试 111/111、conformance 3/3、typecheck、check:all、build、全量 9424 项（fail 0）均通过 |
| AC6 | PASS | 收尾 `git remote -v` 正确；`git status --short` 无暂存改动；`check-plans` OK |

## 4 决策 / 偏差（Ruling）

- Ruling: 认证头测试的假 `exec` 打桩改为响应 `rev-parse --show-toplevel` 并返回 workdir（正斜杠形态） — 生产判据已从 `--is-inside-work-tree` 改为 toplevel 比对，旧桩会使假执行器误走 init 分支；新桩仍完整覆盖 connect 的认证头注入与脱敏断言 — 若漏改会导致该测试走偏或失败。
- Ruling: 不更新 `CHANGELOG.md` — 内部测试/workdir 守卫修复，无用户可见行为变化，且派工明确要求避免与界面队同轮冲突 — 若后续认定属用户可见修复，需另行补记。

## 5 未验证 / 遗留

- 未对真实网络远端（GitHub/HTTPS）复测；本次改动只涉及本地仓库根判据，相关回归用本地 bare 远端与假执行器覆盖。
- 符号链接路径的 realpath 归一由实现覆盖，但未单独构造符号链接夹具测试；Windows 分隔符归一已由认证头测试的正斜杠桩路径覆盖。
- 按派工禁止项未 commit / push / 建 PR；暂存区保持为空，改动留在工作区。
