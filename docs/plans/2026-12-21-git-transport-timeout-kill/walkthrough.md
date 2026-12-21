# Walkthrough — git 传输超时杀进程树健壮性修复（issue #122）

> 状态：done

## 1 改动

- **根因（实测确认）**：`src/sync/git/git-transport.ts` 的 `defaultGitExec` 在 Windows 超时/溢出路径里用无界 `spawn('taskkill', ['/pid', pid, '/T', '/F'], { stdio: 'ignore' })` 杀进程树：不等待退出、不看退出码、没有自身超时；随后 5000ms `graceTimer` 只 `settle(1)` resolve，不杀子进程/helper、不销毁 `child.stdout/stderr`、不 `unref` child；`overflow` 路径甚至不设宽限。本机实测：`taskkill /pid <node> /T /F` 单次约 326ms 正常，但 10 路并发 `defaultGitExec` 超时耗时升到 **1196–1931ms** 且 **2/10** 让孙进程在 1.5s 写成了 marker；当 `taskkill` 挂起（集成环境记录 5256ms = 200ms 超时 + 5000ms 宽限 + ~56ms）父/孙进程仍存活、管道句柄保持打开，测试进程打印完不退出。根因是**生产 Windows 杀树逻辑依赖无界 taskkill 且收尾不清理句柄**，本机 taskkill 挂起/高负载变慢是触发条件。
- **修复**：
  - 把默认执行器改成 `createDefaultGitExec(deps?)` 工厂（`defaultGitExec = createDefaultGitExec()` 保持 `GitExecFn` 签名与所有调用方不变）；新增导出 `GitExecDeps`/`GitExecTimings`/`DEFAULT_GIT_EXEC_TIMINGS` 仅用于测试注入假 spawn/假进程组 kill/短计时。
  - Windows 超时/溢出时并行启动两个**有界** helper：`taskkill`（上限 1500ms）与 PowerShell Toolhelp32 兜底（`powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command <内联 C# CreateToolhelp32Snapshot/Process32FirstW/Process32NextW + Process.Kill>`，上限 1800ms，按 `th32ParentProcessID` 枚举整棵子孙树、后代先根最后杀，只插入数字 pid）。任一 helper exit 0 即成功并终止另一个；两者都失败/超时/无法启动（含 spawn 抛错）则 `child.kill('SIGKILL')` 直接子进程兜底。不依赖 taskkill 之外的 tasklist/WMI/CIM，不新增依赖，正常命令不启动任何 helper。
  - 杀树序列期间 `child` 的 `close` 只记录退出码，等序列结束（或宽限到点）再 settle，避免直接子进程先死导致提前取消仍在杀孙进程的 helper。
  - 宽限上限 `EXEC_KILL_GRACE_MS` 5000ms → **2500ms**，超时与溢出路径统一启动；到点强制 settle。
  - `settle` 清理全部主超时/宽限/helper 定时器，取消并终止未退出的 helper（`kill('SIGKILL')` + `unref`），销毁 `child.stdout/stderr` 并 `unref` child，解决测试进程/调用方被管道和子进程句柄挂住的问题；`timedOut` 且 close code 为 0 时归约为非零 1，避免竞态误判成功；超时错误文案/分类不变。
  - POSIX 分支保持 detached 进程组 + `process.kill(-pid, 'SIGKILL')`，异常回落 `child.kill('SIGKILL')`，不启动外部 helper。
- **新增测试**：`src/sync/git/git-exec-kill.test.ts`（9 条，假 spawn/假子进程/短计时）：默认计时有界、正常命令零 helper 与管道释放、POSIX 组杀与回落、win32 双 helper 参数/并行与挂起 taskkill 取消、taskkill 超时→PowerShell 兜底成功、taskkill 成功→取消 PowerShell、双失败→child.kill+宽限有界收尾与句柄释放、helper spawn 同步抛错→兜底。
- **未改**：`src/sync/git/git-transport.test.ts`（原 issue #122 用例断言原样保留：`elapsed < 4000`、超时非零、`timed out after 200ms`、2.5s 后 marker 不存在），未放宽/删除/skip；未触碰统一页三队任何未提交文件、`CHANGELOG.md`、`docs/evidence/**`、其他队计划、`.archify/`；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 定因探针（单次 taskkill） | 临时脚本 spawn `taskkill /pid <node> /T /F` 并计时 | `taskkill-exit code=0`，约 326ms；单次 `defaultGitExec` 超时复现 `elapsed=521ms`，父/孙均被杀死、marker 未写 |
| 定因探针（10 路并发旧实现） | 临时脚本并发 10 个 `defaultGitExec` 超时 | `elapsed` 1196–1931ms，**2/10 `markerExists=true`**（taskkill 变慢漏杀） |
| 兜底探针（PowerShell Toolhelp32） | 单次/10 路并发 PowerShell Add-Type 杀两层 node 树 | 单次 391ms；并发 703–890ms，10/10 杀掉、marker 均未写 |
| 先红（新增单元测试） | `node --test src/sync/git/git-exec-kill.test.ts` | FAIL：`SyntaxError: The requested module './git-transport.ts' does not provide an export named 'DEFAULT_GIT_EXEC_TIMINGS'`，tests 1 / fail 1 |
| 后绿（新增单元测试） | `node --test src/sync/git/git-exec-kill.test.ts` | PASS：tests 9 / pass 9 / fail 0，duration_ms 640 |
| 真实 issue #122 用例（修改后） | 用有界 wrapper 跑 `node --test --test-name-pattern "超时 kill 整棵进程树" src/sync/git/git-transport.test.ts` | PASS：1/1，用例 3281ms（含用例内 2.5s marker 等待），wrapper 总 3551ms，exit 0 正常退出无挂起 |
| 10 路并发复测（修改后） | 临时脚本并发 10 个 `defaultGitExec` 超时 | `elapsed` 1204–1568ms，10/10 `markerExists=false`、父/孙全死 |
| 单文件第 1 次 | `node --test src/sync/git/git-transport.test.ts` | exit 0，tests 84 / pass 84 / fail 0 / skipped 0，duration_ms 148799.68，墙钟约 149s |
| 单文件第 2 次 | 同上 | exit 0，tests 84 / pass 84 / fail 0 / skipped 0，duration_ms 149158.44，墙钟约 149.3s |
| 单文件第 3 次 | 同上 | exit 0，tests 84 / pass 84 / fail 0 / skipped 0，duration_ms 149303.09，墙钟约 149.4s |
| typecheck | `npm run typecheck` | PASS（exit 0） |
| 一道门 | `npm run check:all` | PASS（exit 0；含 docs/plans/layout/typecheck，当前三队改动盘面） |
| 全量测试 | `npm test`（系统 TEMP=`C:\Users\...\AppData\Local\Temp`，未指向仓库内 `.tmp/buildtmp`） | PASS：exit 0，tests 9496 / pass 9492 / fail 0 / skipped 4，duration_ms 335188.09，墙钟 335.8s；其中 `issue #122：超时 kill 整棵进程树，且有界收尾` 3168ms 通过 |
| 残留进程 | 全量测试前后 `Get-Process -Name node` 的 PID 列表（避开 tasklist/WMI） | 前后一致 `5876,6900,20544`（均既有 harness 进程），无残留测试子进程 |
| 收尾 remote | `git remote -v` | fetch/push 均为 `https://github.com/xiajiajun516/dsh-config-manager.git` |
| 收尾工作区 | `git status --short` | 本任务只新增/修改 `src/sync/git/git-transport.ts`、`src/sync/git/git-exec-kill.test.ts`、`docs/plans/2026-12-21-git-transport-timeout-kill/`；三队原有未提交改动保持原样未触碰；staged 空 |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | §2 探针：单次 taskkill 326ms / 10 路并发旧实现 1196–1931ms 且 2/10 marker；集成记录 5256ms 与 200+5000+56 吻合；PowerShell 兜底 391ms / 并发 703–890ms；根因为生产 Windows 树杀依赖无界 taskkill 且 settle 未清理句柄 |
| AC2 | PASS | 单文件 `git-transport.test.ts` 连续 3 次 exit 0、84/84、均有 summary、墙钟约 149s/次 |
| AC3 | PASS | 全量 `npm test`（系统 TEMP）exit 0：9496 tests / 9492 pass / 0 fail / 4 skipped，duration_ms 335188，墙钟 335.8s；前后 node PID 一致无残留 |
| AC4 | PASS | `git-transport.test.ts` 未被修改；issue #122 用例断言仍为 `elapsed < 4000`、超时非零、`timed out after 200ms`、2.5s 后 marker 不存在；未 skip |
| AC5 | PASS | 新增 `git-exec-kill.test.ts` 9 条先红后绿，覆盖 win32/POSIX、taskkill 挂起/失败/成功、PowerShell 兜底失败/超时、spawn 抛错、closeDuringKill 等待、helper 取消、settle 管道/unref 清理、正常路径零 helper |
| AC6 | PASS | `npm run typecheck` exit 0；`npm run check:all` exit 0；单文件 3 次 + 全量 9496 项全绿；其他 git 传输测试包含在单文件/全量中通过 |
| AC7 | PASS | `git remote -v` 为 GitHub 地址；`git status` 仅本任务文件与计划；三队未提交改动未被触碰；staged 空；未 commit/push |

## 4 决策 / 偏差（Ruling）

- Ruling: Windows 上 taskkill 与 PowerShell Toolhelp32 兜底**并行**启动（不是等 taskkill 失败/超时后再启动） — taskkill 在本机单次 ~326ms、10 路并发升到 1.2–1.9s，若再串行等待有界超时（最坏 1.5s）会拖过用例 1.5s marker 时限；两者都只在超时/溢出异常路径启动，正常命令零开销，任一成功即终止另一个 — 代价是每次超时会多启一个 PowerShell helper（约 0.4–0.9s，但会被提前终止），换来整树在有界时间可靠被杀。
- Ruling: 宽限 `EXEC_KILL_GRACE_MS` 由 5000ms 收到 2500ms — 即使 kill helper 全部失败也能稳定满足 `elapsed < 4000ms` 的有界收尾，并如实返回非零超时错误；原用例未放宽 — 若极端环境下 kill 需要超过 2.5s 才会生效，会按失败如实收尾（但实测兜底均 <1s）。
- Ruling: `timedOut` 且 child close code 为 0 时把结果 code 归约为 1 — 避免「超时后子进程恰好以 0 退出」被上层误判成功；原用例断言超时非零不变 — 无已知反例。
- Ruling: 用 PowerShell 内联 C# Toolhelp32 作为 Windows 兜底（而非 tasklist/WMI/CIM） — 本机实测 taskkill 会挂起/变慢，tasklist/WMI/CIM 也会挂起；Toolhelp32 实测 391ms 单次、并发 703–890ms 稳定杀干净；仅超时路径触发、无新依赖 — 若目标机无 PowerShell/被策略限制，该分支 spawn error/非 0 退出计失败，仍走 taskkill 与直接子进程兜底 + 2500ms 宽限。
- Ruling: 导出 `createDefaultGitExec`/`GitExecDeps`/`GitExecTimings`/`DEFAULT_GIT_EXEC_TIMINGS` 增加测试注入点 — 任务允许在不破坏 `GitExecFn` 公共签名前提下增加测试钩子；`defaultGitExec` 行为与签名保持 — 仅为新增导出，无调用方破坏。

## 5 未验证 / 遗留

- 真实「无 PowerShell 或执行策略禁止 Add-Type」的机器未实测（本机 PowerShell 可用）；该失败路径由 `git-exec-kill.test.ts` 的假 helper error/超时/双失败用例覆盖逻辑（直接 child.kill + 2500ms 宽限有界收尾），此时孙进程是否存活取决于 taskkill 是否可用。
- 真实 git 进程树（git.exe → git-remote-https / index-pack）未构造挂起网络做人工杀树验证；Toolhelp32 与 taskkill 都按 Windows 父子链工作，本次用同形态的 node 父/孙进程树实测，且既有 git 传输测试与本文件 3 次 + 全量测试全部通过。
- 按派工未改 `CHANGELOG.md`（内部健壮性修复，且界面队统一写一条）；未 commit/push/暂存；三队未提交改动保持原样，集成阶段合流后由规划队长复跑全量门禁。
