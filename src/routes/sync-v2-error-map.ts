/**
 * 宿主错误应答 → 客户端可判别形状（**薄转发**，SYNC-BUSY-03）。
 *
 * 实现在 `src/ui/sync-v2/host-error.ts` —— 那是**浏览器安全**的位置（纯函数、零 node 运行时依赖）。
 *
 * 为什么必须搬走：客户端 `src/client/sync/sync-api.ts` 值导入了 `describeHostError`，而本文件挂在
 * `src/routes/` 下，浏览器包于是顺带解析了一整片服务端模块（实测 23 个，含
 * `src/sync/state-writes.ts` → `src/utils/atomic-write.ts`；后者的顶层 `process.platform`
 * 在 web profile 里直接把插件打死：`import failed: process is not defined`）。
 *
 * 保留本文件只为**不一次性改动宿主侧的既有 import**；新增代码请直接 import
 * `src/ui/sync-v2/host-error.ts`，不要再经由这里。
 */
export * from '../ui/sync-v2/host-error.ts'
