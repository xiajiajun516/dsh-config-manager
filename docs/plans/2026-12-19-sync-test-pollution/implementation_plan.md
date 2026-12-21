# git provider 子目录 workdir 误改父仓 origin 的修复

**Goal:** 让 `GitProvider` 只在 workdir 本身就是 git 仓库根时复用该仓库；workdir 位于另一已有仓库工作树内（含 `sync/v2/work` 托管形态）时必须在其内部独立 `git init`，绝不改写父仓 remote/config。

**依据：** 同步队长派工（2026-12-19，Timeline tree=tree-641cf694a6e97274）；事故记录见团队记忆 a837；适用规则 `AGENTS.md`、`docs/architecture/sync-rules.md`（git 工作副本条）、`docs/evidence/git-and-release.md`（TEMP 口径）。

## 0 已核实事实

- 事故：2026-12-19 测试把本仓 `.git/config` 的 origin URL 写成测试临时 bare 仓路径。触发链：`remote-commit-tree-source.test.ts` 的 M2 用例把临时 workdir 建在仓库工作树内。
- `src/sync/v2/providers/git-provider.ts:500` `establishPinLocked` 用 `git rev-parse --is-inside-work-tree` 判断是否已初始化；该命令在父仓工作树的任意子目录都返回 `true`，于是跳过 `git init`，随后 `ensureRepositoryLocked`（`git-provider.ts:708`）对父仓执行 `remote set-url origin` 与 `--push`，`ensureByteTransparentConfigLocked` 还会写父仓 `.git/info/attributes`（托管形态另写父仓 `core.autocrlf`）。
- `git-provider.ts:651` `managedGitHealthyLocked` 用同一判据。另：`establishPinLocked` 在空远端 + 托管 v2 有本地残留时的「隔离改名 → mkdir → init」分支（`git-provider.ts:552-570`）已有显式 `git init`，但前置 `prepareManagedWorkdirLocked` 会在空目录/新建目录路径直接返回，仍落入上面的错误判据。
- 同族排查：`src/sync/git/git-transport.ts` 的 `ensureRepo`（约 940-981 行）与 `rebuildWorkDirLocked`（约 1326-1346 行）、`inspectWorkDir`（约 1223 行）按 `path.join(workDir, '.git')` 是否存在判断，不沿父目录命中；`src/sync/workdir/v2-workdir.ts` 的 `inspectWorkDirLocked`（约 216 行）与 `rebuildWorkDirLocked` + `assertSafeToInitialize`（约 325-363 行）同样只认 workdir 下 `.git`，无 `.git` 且目录非空直接拒绝、空目录 `git init`。两者均已隔离。
- 现有测试 `src/sync/v2/providers/git-provider.test.ts:390` 的假 `exec` 按 `--is-inside-work-tree` 打桩返回 `true`，需随判据更新。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 「workdir 已初始化」唯一判据 = `git rev-parse --show-toplevel` 与 workdir 规范化后是同一目录 | `--is-inside-work-tree` 会沿父目录命中任意外层仓库；`--show-toplevel` 给出真实仓库根，可直接排除子目录 |
| 2 | 规范化用 `fs.realpath` 解析符号链接，再统一分隔符与尾斜杠，Windows 下大小写不敏感比较；失败回落 `path.resolve` | 覆盖 Windows 盘符大小写、正/反斜杠、尾分隔符与符号链接（派工要求） |
| 3 | `establishPinLocked` 与 `managedGitHealthyLocked` 共用同一私有判据方法 | 两处判据不能漂移；`hasLocalStateLocked`、空远端清理重建均在正确的独立仓库内运行 |
| 4 | 只改 v2 `GitProvider`；v1 与 `v2-workdir` 经核验已隔离，不加改动 | 根因集中在 `GitProvider` 的判据；不零散打补丁、不顺手重构 |
| 5 | 回归测试用系统临时目录里的「父仓（带独立 origin）+ 子目录 workdir」夹具，不指向本仓 | 先红阶段复现父仓 origin 被改写也不会污染本仓；父仓 `.git/config` 字节前后比对 |

## 2 改动面

- `src/sync/v2/providers/git-provider.ts`：新增 workdir 仓库根判据（`--show-toplevel` + realpath 规范化比对）；替换 `establishPinLocked` 与 `managedGitHealthyLocked` 的 `--is-inside-work-tree`；`managedGitHealthyLocked` 复用该判据。
- `src/sync/v2/providers/git-provider.test.ts`：新增非托管与托管 v2 两种嵌套 workdir 回归测试；更新认证头测试里的假 `exec` 打桩为新判据。
- 文档面：无（仅本计划三件套；不改 `CHANGELOG.md`，理由见 §5）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | workdir 位于另一已有 origin 的父仓工作树内（非托管、托管 `<parent>/sync/v2/work` 两种）时，`connect()` 后 workdir 自己是仓库根（`.git` 存在且 `rev-parse --show-toplevel` 等于 workdir 规范路径） |
| AC2 | `connect()`（含失败路径）前后父仓 `.git/config` 字节逐字节一致，父仓 origin fetch/push URL 未被改写 |
| AC3 | 两种形态下写入只推送到 provider 自己的 bare 远端（对象树正确、父仓工作树无 `objects/`），空远端 pin 正常建立 |
| AC4 | 先红后绿：新测试在未修代码上运行失败并复现父仓 origin 被改；修复后同一测试通过 |
| AC5 | 既有 `git-provider.test.ts`、`remote-commit-tree-source.test.ts`、`git-transport.test.ts` 及 conformance 全部通过；`npm run typecheck`、`npm run check:all`、`npm run build`、全量 `npm test` 通过 |
| AC6 | 收尾 `git remote -v` 仍为 `https://github.com/xiajiajun516/dsh-config-manager.git`，暂存区为空，`node scripts/check-plans.mjs` 通过 |

## 4 边界 / 风险

- 符号链接/Windows 大小写/尾斜杠：用 realpath 与归一比较覆盖，测试使用临时目录真实路径。
- `establishPinLocked` 里 `.git` 文件形态（linked worktree）仍被视为已初始化（toplevel 等于 workdir）；不新增对 worktree 的特殊逻辑。
- 非托管 workdir 在「远端确证为空 + 本地有残留」时的显式拒绝行为不变；被改写的只有此前会误命中父仓的路径。
- 不改 `managedGitHealthyLocked` 对 `.git` 必须是目录的要求（损坏即隔离重建的既有语义不变）。

## 5 非目标

- 不改 v1 `GitTransport`、`V2GitWorkDir`（已核验隔离）。
- 不改同步协议、端点、数据面、provider 接口；不顺手重构无关代码。
- 不改 `CHANGELOG.md`（内部测试/workdir 守卫修复，且避免与同轮界面改动冲突）。
- 不 commit / push / 建 PR；不动 `.archify/` 与全局 `~/.dsh/AGENTS.md`。
