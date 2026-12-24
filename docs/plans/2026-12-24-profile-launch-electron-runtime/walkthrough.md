# Walkthrough — 档案启动 Electron 运行时指纹修复

> 状态：done

## 1 根因

环境页启动档案时，`DshProfileLauncher` 通过 PATH 的 `dsh.cmd` 反解出 `bin.js`，随后 `resolveDirectCliRunner()` 发现宿主是 Electron，便用宿主 `process.execPath`（Electron）+ `ELECTRON_RUN_AS_NODE=1` 启动 CLI。DSH 的 `node-addon-require-builtin` 原生 addon 在 Electron 模式下校验 Electron 指纹，当前宿主的 Node 24.22.3 / V8 15.2.124.45-electron.0 不在其支持列表（仅 43.0.0 / 44.0.0 / 44.7.0 / 45.0.0-alpha.6），抛出 `unsupported Electron runtime fingerprint`，启动失败。系统普通 Node 24.13.0 运行同一 `dsh` CLI 正常。

## 2 修复

- `src/profiles/dsh-profile-launcher.ts`：
  - `resolveDirectCliRunner(versions, findNode?)`：Electron 宿主下优先返回 PATH 上的普通 `node`/`node.exe`；只有找不到时才回退 `process.execPath` + `ELECTRON_RUN_AS_NODE=1`。普通 Node 宿主行为不变。
  - `defaultResolveCli()` 的 `argv1` 直启 `bin.js` 分支与 PATH `dsh.cmd` 反解分支都走同一 runner；新增可注入的 `resolveRunner` 便于测试。
- `src/profiles/dsh-profile-launcher.test.ts`：更新 Electron 运行时用例（有 node / 无 node）并新增 PATH shim 反解走指定 runner 的用例。
- `CHANGELOG.md`：Unreleased Fixed 增加中英条目。

## 3 验证

- 相关测试：`node --test src/profiles/dsh-profile-launcher.test.ts src/utils/desktop-carrier.test.ts` → 36/36 PASS。
- 构建：`npm run build`（TEMP=.tmp/buildtmp）PASS。
- `node scripts/check-plans.mjs`：PASS。
- `npm run check:all`：PASS（0 违规）。
- 全量 `npm test`：PASS（tests 9622 / pass 9618 / fail 0 / skipped 4）。
- 实机验证：用户此前在环境页触发 `unsupported Electron runtime fingerprint`；修复后重启桌面端并确认“现在能正常使用了”。

## 4 未验证 / 注意

- 桌面端宿主（DS Bot / Electron）加载的宿主半插件**没有热重载**（`DEVELOPERS.md`）：重启桌面端后修复生效，用户已确认可正常使用。
- 未在自动化里直接启动 Electron 桌面进程做端到端档案启动；该路径由 `resolveDirectCliRunner` 的 Electron+PATH node / 无 node 回退单测与 `defaultResolveCli` shim 反解单测钉住，实机由用户确认。
