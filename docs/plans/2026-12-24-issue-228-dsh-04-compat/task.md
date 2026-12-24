# 任务清单 — issue #228 支持 DSH 0.4.x

- [x] T1 版本范围与 devDeps 升级：`package.json` 的 `engines.dsh` 与 16 条 DSH peer 上界改 `>=0.1.0-rc.6 <0.5.0-0`；30 个 DSH devDeps → `0.4.0-alpha.1`、`@deepseek-ai/cordis` → `4.2.2-alpha.3`、`@deepseek-ai/cordis-plugin-include`/`cordis-plugin-group` → `1.2.2-alpha.3`；`npm install --legacy-peer-deps`（TEMP/TMP→`.tmp/buildtmp`）更新锁文件与 node_modules
  - 阻塞：无
  - 步骤：先改 `tests/packaging-contract.test.ts` 期望（先红）→ 改 `package.json` → 重装 → 相关测试转绿
- [x] T2 打包契约与兼容闸回归：更新 `tests/packaging-contract.test.ts` 的 `DSH_PEER_RANGE`，新增 `tests/dsh-compat-gate.test.ts`（0.4 `evaluatePluginCompatibility` 对 manifest 的兼容/拒绝用例）；`npm run typecheck` / `typecheck:tests` exit 0，未发现需要改代码的类型差异
  - 阻塞：T1
- [x] T3 便携 Node 真实启动验证：npm 的 `node@24.22.3`（`.tmp/node24`）在临时 `DSH_HOME`（`.tmp/dsh04-home`）初始化 web profile 并用 `dsh plugin --profile web add link:...` 安装本插件；`@deepseek-ai/dsh@0.4.0-alpha.1` 启动成功并打印 URL，host 路由 `GET /api/dsh-config-manager/sync/status` 返回 200，页面插件 bundle 组合含 `dsh-config-manager`
  - 阻塞：T1, T2
- [x] T4 文档与变更记录：`docs/contracts/compat-matrix.md` 补 §3.6 与 §3.1 更新；README 徽章改 `<0.5.0-0`；`CHANGELOG.md` Unreleased › Added 中英条目；`config/knip.json` ignoreDependencies 补 `cordis-plugin-group`；重生成 `docs/audits/agent-context-inventory.generated.md`
  - 阻塞：T1, T2, T3
- [ ] T5 收尾验证与 issue 流程：`npm run typecheck`、相关测试、`npm run build`、`npm run check:all`、全量 `npm test`；提交（修复 + 台账）；写 walkthrough 验收；issue #228 回评论/标签/台账
  - 阻塞：T1, T2, T3, T4
