# 环境页档案启动失败：Electron 运行时指纹不兼容

**Goal:** 修复环境页启动档案时，Electron 宿主用自身 `ELECTRON_RUN_AS_NODE` 运行时启动 `dsh` CLI，触发原生 addon 的 Electron 版本白名单失败（`unsupported Electron runtime fingerprint`）。启动器应优先用 PATH 上的普通 Node 启动 `dsh`，只在找不到 Node 时回退到 Electron 运行时。

**依据：** 用户截图错误；`src/profiles/dsh-profile-launcher.ts` 的 `resolveDirectCliRunner()`（Electron 时无条件使用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`）；`defaultResolveCli()` 在 PATH `dsh.cmd` 反解出 `bin.js` 后调用它。`dsh` 的 `node-addon-require-builtin` 在 Electron 模式下会校验 Electron 指纹，而宿主 Electron 版本不在该 addon 白名单内（Node 24.22.3 / V8 15.2.124.45-electron.0；白名单仅 43.0.0 / 44.0.0 / 44.7.0 / 45.0.0-alpha.6）。系统 `node` 为 24.13.0，`dsh` CLI 用普通 Node 可正常运行。

## 方案

1. `resolveDirectCliRunner(versions, findNode?)`：Electron 宿主下先查找 PATH 上的 `node`（Windows `node.exe`），找到则返回 `{ command: node }`；找不到才回退 `{ command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }`。普通 Node 宿主仍用 `process.execPath`。
2. `defaultResolveCli()` 的 `argv1` 直启分支也使用该 runner（避免 Electron 下直启 `bin.js` 时漏 `ELECTRON_RUN_AS_NODE` 或误用 Electron）。
3. 测试：更新/补充 `resolveDirectCliRunner` 的 Electron + PATH Node 用例与无 Node 回退用例；用 `defaultResolveCli` 注入 shim 与 runner 验证 `.cmd` 反解路径调用该策略。
4. CHANGELOG Unreleased 增加用户可见修复条目（中英）。

## 文档面

- 文档面：`CHANGELOG.md`；计划三件套在本目录。

## 验证

- 新增/相关测试 FAIL→PASS；
- `npm run typecheck`、`npm run check:all`；
- 重新构建并在 web profile 独立实例上实测：环境页点击启动档案不再触发 Electron 指纹错误（记录结果）；
- 更新 walkthrough 与 plan 状态。
