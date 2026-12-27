# 测试编写、池化运行与性能：硬判据

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-27
>
> 写新增测试、改 `scripts/run-tests.mjs` 或排查测试耗时回归时必读。
> 静态守卫见 `tests/test-speed-guard.test.ts`；运行器实现见 `scripts/run-tests.mjs`。

## 运行器与常用命令

- **默认入口**：`npm test` 走 `scripts/run-tests.mjs`（分片池化 + `--test-isolation=none`），支持单文件透传（`npm test -- <path>`）、`--real-fsync` 与 `npm run test:profile`。
- **分片下限与超时**：`--shards` 省略时按至少 16 分片切分，避免 4 核 CI runner 把过多文件压进同一分片触发超时与尾延迟失衡。

## Git 与 IO 接缝

- **Git 逻辑测试默认走内存替身**：使用 `createInMemoryGitHub()`（`tests/helpers/in-memory-git.ts`）并显式注入 `exec`，不要在单测里直接 spawn 真实 `git.exe`。
- **真实 git 契约集中管理**：需要验证真实 `git` 行为或 OS 级恢复的用例集中在 `tests/conformance/git-real-contract.test.ts` 等少数白名单文件；新增例外必须附理由写入 `tests/test-speed-guard.test.ts`。
- **禁止生产 env 绕过 `fsync`**：测试期跳过 `fsync` 仅通过显式测试 IO 适配器注入，不在 `src/utils/atomic-write.ts` 添加 `process.env` 后门。

## 池化隔离与单文件并发

- **优先用例级清理**：池化分片共享模块图，清理逻辑用 `t.after(...)` 而不是根级 `test.(before|after|beforeEach|afterEach)(...)`。
- **全局副作用显式隔离**：确实需要改 `process.env`、`globalThis`、`mock.module`、`mock.timers` 或测真实 `fsync` 的文件，登记到 `DEFAULT_ISOLATED_ALLOWLIST`（真实 `fsync` 同步登记到 `REAL_FSYNC_ALLOWLIST`）。
- **禁止恢复共享 IO 适配器**：池化测试不得调用 `restoreDefaultAtomicIo()`，以免覆盖同分片其他文件的非 `fsync` 适配器。
- **重文件并发与权重**：独立临时目录且单文件 solo 耗时超过 5s 的测试，可用 `describe('...', { concurrency: 4 })`（涉及时序、堆内存或共享目录的用例保持串行）；单文件超过 10s 时登记到 `DEFAULT_FILE_WEIGHTS`。
