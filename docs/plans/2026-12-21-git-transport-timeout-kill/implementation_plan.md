# git 传输超时杀进程树健壮性修复（issue #122）

**Goal:** 修复 `defaultGitExec` 在 Windows 超时/溢出路径只依赖无界 `taskkill` 的缺陷：让整棵进程树在有界时间内被可靠杀掉（taskkill 有界尝试 + PowerShell Toolhelp32 兜底 + 直接子进程兜底），收尾 `settle` 清理全部定时器/helper/子进程句柄使调用方进程能立即退出；`src/sync/git/git-transport.test.ts` 的 issue #122 用例与全量 `npm test` 恢复稳定 exit 0。

**依据：** 同步队长派工（2026-12-21，Timeline tree=tree-5a007e469df7d644 / tasks=fix）；集成验收记录（`.tmp/integration-check/git-transport-alone.log`、`probe-fail.mjs`）；适用规则 `AGENTS.md`、`docs/architecture/sync-rules.md`（git 网络命令有界）、`docs/plans/README.md`。

## 0 已核实事实

- 失败用例：`src/sync/git/git-transport.test.ts:1308-1330`「issue #122：超时 kill 整棵进程树，且有界收尾（孙进程不再继续跑）」。夹具：parent.cjs spawn grandchild.cjs（1.5s 后写 marker）后常驻；`defaultGitExec(process.execPath, [parent], { timeoutMs: 200 })`；断言非零退出、stderr 含 `timed out after 200ms`、`elapsed < 4000`、2.5s 后 marker 不存在。集成记录失败时耗时 5256ms 且测试进程打印后不退出。
- 实现：`src/sync/git/git-transport.ts:395-512` `defaultGitExec`。Windows 超时 `killTree()` 仅 `spawn('taskkill', ['/pid', pid, '/T', '/F'], { windowsHide: true, stdio: 'ignore' })`，不等待退出、不看退出码、无超时；随后设置 5s `graceTimer` 仅 `settle(1)`；`settle` 只清定时器并 resolve，不杀子进程/helper、不销毁 `child.stdout/stderr`、不 `unref` child。`overflow` 路径调用 `killTree()` 甚至不设 grace。
- 本机实测（本次排查）：
  - 单次 `taskkill /pid <node> /T /F` 约 326ms 正常；单次 `defaultGitExec` 超时复现耗时 521ms 且树被杀干净。
  - 10 路并发 `defaultGitExec` 超时：耗时升到 **1196–1931ms**，其中 **2/10** 孙进程在 1.5s 写下 marker；说明 `taskkill` 在高负载下显著变慢，超过 5s 即触发宽限并留下存活子进程/孙进程。
  - 集成环境记录的 5256ms = 200ms 超时 + 5000ms 宽限 + ~56ms，符合 `taskkill` 挂起后从未杀掉父进程的路径；父进程 stdio 管道保持打开使 Node 测试进程不退出。
  - 本机实测 PowerShell `Add-Type` 内联 C# Toolhelp32（`CreateToolhelp32Snapshot/Process32FirstW/Process32NextW` + `Process.Kill`）：单次杀两层 node 树约 391ms；10 路并发 703–890ms 全部杀干净、marker 均未出现。
  - `Get-Process` 可用；`tasklist`、WMI/CIM、`taskkill` 基准测试在本环境曾出现挂起（队长探测），因此兜底不依赖 tasklist/WMI/CIM。
- 现有测试未覆盖 `defaultGitExec` 除该真实进程用例外的分支（taskkill 失败/超时、兜底失败、settle 清理、POSIX 分支）。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `defaultGitExec` 改为 `createDefaultGitExec(deps?)` 工厂导出，`defaultGitExec = createDefaultGitExec()` 保持 `GitExecFn` 签名与调用方不变 | 便于用假 spawn/假子进程确定性测试 win32/POSIX 分支、超时与清理；不改公共契约 |
| 2 | Windows 超时/溢出时**并行**启动两个有界 helper：`taskkill /pid <pid> /T /F`（上限 1500ms）与 PowerShell Toolhelp32 杀树（上限 1800ms）；任一 exit 0 即成功并终止另一个 helper | `taskkill` 正常时快；挂起/失败/高负载时由 PowerShell 兜底接管；并行保证 1.5s marker 前杀掉树；只在超时/溢出异常路径启动 |
| 3 | 两个 helper 都失败/超时/无法启动 → `child.kill('SIGKILL')` 直接子进程兜底 | 至少杀掉直接子进程；不依赖任何外部工具 |
| 4 | 杀树序列期间收到 child `close` 先记录退出码，不提前 settle；序列成功或两个分支都失败（或宽限到点）后再 settle | 避免直接子进程先死导致提前 `settle` 并取消仍在杀孙进程的 helper |
| 5 | 宽限上限 `EXEC_KILL_GRACE_MS` 从 5000ms 收到 2500ms，并在任何杀树开始（超时/溢出）时启动；宽限到点强制 settle，并杀掉/取消全部 helper、销毁 child stdout/stderr、`unref` child | 即使所有 helper 挂起/失败也保证 `elapsed < 4000ms` 有界收尾；释放管道与子进程句柄，避免调用方 Node 进程不退出 |
| 6 | PowerShell 兜底命令固定：`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command <内联 C# Toolhelp32 脚本>`；仅把 `child.pid`（数字）插入脚本；`stdio:'ignore'`、`windowsHide:true`、`unref()` | 不拼接不可信输入；不引入新依赖；不调用 tasklist/WMI/CIM；helper 不阻塞事件循环；按后代深→浅、根最后杀，避免根先死导致竞态 |
| 7 | 兜底脚本对桌面/无 PowerShell 环境如实失败：spawn error/非 0 退出/超时都计失败，走直接子进程兜底与宽限收尾 | 不静默挂起；不虚构成功 |
| 8 | POSIX 分支保持 `process.kill(-pid, 'SIGKILL')`（进程组），失败回落 `child.kill('SIGKILL')`；不启动外部 helper | 不回归 POSIX；无需额外开销 |
| 9 | `settle` 统一清理：清主超时/宽限/helper 定时器，取消并终止未退出的 helper（`kill('SIGKILL')`+`unref`），`child.stdout/stderr.destroy()` + `child.unref()`；错误文案/分类保持原样 | 解决测试进程不退出的句柄/管道残留；有界收尾 |
| 10 | 保留现有 issue #122 用例全部断言（`elapsed < 4000`、超时非零、`timed out after 200ms`、marker 不存在）不放宽；新增 `src/sync/git/git-exec-kill.test.ts` 假过程测试 | 先红后绿；防回归 |

## 2 改动面

- `src/sync/git/git-transport.ts`：重构 `defaultGitExec` 为 `createDefaultGitExec(deps?)`；Windows 双有界 helper + PowerShell Toolhelp32 兜底 + 直接子进程兜底；杀树序列等待与宽限收尾；`settle` 全面清理。
- `src/sync/git/git-exec-kill.test.ts`（新增）：假 spawn 单元测试（POSIX 组杀/回落、win32 双 helper 参数与并行、taskkill 挂起/失败→兜底成功、双失败→child.kill+宽限、helper 超时终止、closeDuringKill 等待、settle 清理管道/unref、正常路径不启 helper）。
- `src/sync/git/git-transport.test.ts`：保留原用例断言不变（如需仅可加强，不放宽）。
- 文档面：无（`docs/evidence/**` 与 `CHANGELOG.md` 按派工禁止改；本修复为内部健壮性修复）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | 根因结论有可复现证据：单次/并发对比、taskkill 慢/挂起→5256ms 宽限路径、PowerShell 兜底实测耗时 |
| AC2 | 单文件 `node --test src/sync/git/git-transport.test.ts` 连续 ≥3 次 exit 0 且有 summary（86 tests，issue #122 用例通过） |
| AC3 | 全量 `npm test`（系统 TEMP）exit 0，记录 tests/pass/fail/skip/耗时；无残留测试子进程 |
| AC4 | 原断言未被放宽/删除/跳过：`elapsed < 4000`、超时非零/`timed out after 200ms`、2.5s 后 marker 不存在仍生效 |
| AC5 | 新增单元测试覆盖 win32/POSIX 分支、taskkill 失败/挂起→兜底、兜底失败/超时、helper 终止、close 等待、settle 清理、正常路径零 helper；先红后绿 |
| AC6 | 其他 git 传输行为/既有测试不受影响；`npm run typecheck`、`npm run check:all`（被并行队阻断则记录精确报错）、`node scripts/check-plans.mjs` 通过 |
| AC7 | `git remote -v` 仍为 `https://github.com/xiajiajun516/dsh-config-manager.git`；`git status --short` 只多出本任务文件/计划（三队未提交改动未被触碰）；staged 空；未 commit/push |

## 4 边界 / 风险

- 无 PowerShell 或被策略限制：helper spawn error/非 0 退出，taskkill 仍会尝试；两者都失败则由 `child.kill` 杀直接子进程并用 2500ms 宽限有界收尾，结果如实为超时错误（不假成功）。此场景下孙进程可能存活（环境限制），由测试的可注入分支覆盖逻辑并如实记录。
- helper 进程自身挂起：各有界超时后 `kill('SIGKILL')` + `unref`；`settle` 再兜底取消全部 helper，不会阻塞调用方退出。
- 并发超时：每个 `defaultGitExec` 独立 helper/定时器；PowerShell 与 taskkill 并行，预留 1.5s marker 前完成（10 路并发实测 0.7–0.9s）。
- 正常（未超时/未溢出）命令不启动任何 helper，无额外开销。
- 真实 git 子进程（git.exe + git-remote-https/index-pack）与测试 node 进程树在 Windows 上同为父子链，Toolhelp32 兜底按 `th32ParentProcessID` 枚举，适用；端到端由本次单文件/全量测试与既有集成测试覆盖；不单独构造真实网络 git 子进程树验证。

## 5 非目标

- 不改 `GitExecFn`/`GitTransport` 公共签名与超时分类/文案；不改同步协议/端点/数据面。
- 不改统一「占用与删除」页三队任何未提交文件、`CHANGELOG.md`、`docs/evidence/**`、其他队计划、`.archify/`、全局 `~/.dsh/AGENTS.md`。
- 不引入新 npm 依赖；不依赖 tasklist/WMI/CIM；不 commit/push/暂存。
