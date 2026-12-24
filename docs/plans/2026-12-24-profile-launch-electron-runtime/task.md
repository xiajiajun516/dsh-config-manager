# 任务清单 — 档案启动 Electron 运行时指纹修复

- [x] T1 定位并锁定根因：`resolveDirectCliRunner()` 在 Electron 宿主无条件选 Electron；`defaultResolveCli()` 的 PATH shim 分支复用它。核对系统 Node 与 `dsh` CLI 可运行、Electron 运行时指纹错误文本来自 `node-addon-require-builtin`。
- [x] T2 修复运行时选择：Electron 下优先 PATH 的 `node`/`node.exe`，找不到才回退 Electron + `ELECTRON_RUN_AS_NODE=1`；`argv1` 直启 bin.js 也走同一 runner；补单测（Electron+node、Electron 无 node、shim 路径）。
- [x] T3 收尾：更新 CHANGELOG Unreleased；跑相关测试、`npm run typecheck`、`npm run check:all`；构建并在 web profile 独立实例上验证环境页启动档案；更新 walkthrough/task 状态并提交。
