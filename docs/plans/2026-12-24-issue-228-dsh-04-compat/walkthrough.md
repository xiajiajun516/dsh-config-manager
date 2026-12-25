# Walkthrough — issue #228 支持 DSH 0.4.x

> 状态：done

## 1 改动

- `package.json`：`engines.dsh` 与 16 条 `@deepseek-ai/dsh*` peer 范围改 `>=0.1.0-rc.6 <0.5.0-0`；30 个 DSH devDeps 升 `0.4.0-alpha.1`；`@deepseek-ai/cordis` → `4.2.2-alpha.3`，`cordis-plugin-include` / `cordis-plugin-group` → `1.2.2-alpha.3`。
- `package-lock.json`：`npm install --legacy-peer-deps` 重装（changed 42 packages；再补 `cordis-plugin-group` 1 package）。
- `tests/packaging-contract.test.ts`：`DSH_PEER_RANGE` → `>=0.1.0-rc.6 <0.5.0-0`；新增 `tests/dsh-compat-gate.test.ts`（用 0.4 app-boot 的 `evaluatePluginCompatibility` 判定）。
- `config/knip.json`：ignoreDependencies 增加 `@deepseek-ai/cordis-plugin-group`（app-boot 运行时需要，避免 unused devDep 误报）。
- `README.md` / `README.zh-CN.md`：DSH support 徽章上界改 `<0.5.0-0`。
- `docs/contracts/compat-matrix.md`：§3.1 范围与 2026-12-24 说明、新增 §3.6 DSH 0.4 取证。
- `CHANGELOG.md`：Unreleased › Added 中英条目（issue #228）。
- `docs/audits/agent-context-inventory.generated.md`：重生成。
- 未改：任何运行时代码（0.4 类型/导出比对未发现需要适配的破坏）；`engines.node`；版本号。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 红：P-3 与兼容闸 | `node --test tests/packaging-contract.test.ts tests/dsh-compat-gate.test.ts`（改 `package.json` 前） | P-3 失败（实际 `<0.4.0-0` vs 期望 `<0.5.0-0`）；兼容闸测试失败 |
| 绿：P-3 与兼容闸 | `node --test tests/dsh-compat-gate.test.ts tests/packaging-contract.test.ts` | PASS 15/15（0.3.0-rc.4 / 0.4.0-alpha.1 / 0.4.0-rc.1 / 0.4.0 / 0.4.9 放行；0.5.0-0 / 0.5.0 / 1.0.0 被拒） |
| typecheck / 测试类型 | `npm run typecheck`；`npm run typecheck:tests` | 均 exit 0（对 0.4 devDeps） |
| build | `npm run build`（TEMP/TMP→`.tmp/buildtmp`） | exit 0，`lib/client.d.ts` 648.16 kB |
| 0.4 真实启动（隔离环境） | 便携 Node `v24.22.3`（`.tmp/node24`）+ `@deepseek-ai/dsh@0.4.0-alpha.1`（`.tmp/dsh04-cli2`，正常解析 peer 装 661 包）+ 隔离 `DSH_HOME=.tmp/dsh04-home` | `dsh plugin --profile web add link:D:/Projects/personal/dsh-config-manager` 成功；`dsh web --port 0 --no-open` 启动成功并打印 `http://127.0.0.1:53972/?token=…`；未见兼容闸跳过 |
| 0.4 插件 host 路由 | 带 token 会话 `GET /api/dsh-config-manager/sync/status` | 200 JSON（`ok:true, configured:false, transport:"git", …`） |
| 0.4 插件 client bundle | 页面插件 bundle 组合 `plugins/??…` 含 `dsh-config-manager`，拉取返回 200 / 7,128,437 字节，含 `config-manager-sync` | PASS |
| 全量测试（第一次） | `npm test` | 9622 tests / 9617 pass / **1 fail** / 4 skipped：`src/sync/v2/providers/git-committed-tree.test.ts` S-08 在 Windows 临时目录清理时 `EBUSY: rmdir …\sync\v2\work` |
| 失败项单独复跑 | `node --test src/sync/v2/providers/git-committed-tree.test.ts` | PASS 13/13（含 S-08 两条并发用例） |
| 全量测试（第二次） | `npm test` | 9622 tests / 9617 pass / **1 fail** / 4 skipped（同一用例 S-08：`EBUSY: rmdir …\sync\v2\work`，23459ms；duration 567685ms） |
| check:all | `npm run check:all` | exit 0（含 knip / typecheck / 文档守卫） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | peer 范围与 `DSH_PEER_RANGE` 均已 `>=0.1.0-rc.6 <0.5.0-0`；`tests/packaging-contract.test.ts` 通过 |
| AC2 | PASS | 兼容闸回归 15/15；0.4.0-alpha.1 / 0.3.0-rc.4 / 0.4.0-rc.1 放行，1.0.0 被拒 |
| AC3 | PASS（最小范围） | 0.4.0-alpha.1 隔离 web profile 启动成功；插件 host 路由 200；client bundle 被服务。未做完整 UI 交互（见 §5） |
| AC4 | **FAIL（仅全量测试）** | typecheck / typecheck:tests / build / check:all 均 exit 0；但全量 `npm test` 两次都在 `git-committed-tree.test.ts` S-08 的 Windows 临时目录清理上 `EBUSY` 失败（该文件单独复跑 13/13 通过）。本轮未改该测试或运行时代码；原因未完全定位（并发负载下的 Windows 目录锁/清理偶发）。其余 9617 条通过 |
| AC5 | PASS（本地） | 修复提交 `4fbc64ba`；issue #228 已回结论评论；ledger 已登记 `awaiting-release`；分支未推送、未开 PR（等用户确认） |

## 4 决策 / 偏差（Ruling）

- 测试环境备注（非产品改动）：`npm install`（不带 `--legacy-peer-deps`）因 0.4.0-alpha.1 的预发布 peer 语义 ERESOLVE，按仓库既定契约（`DEVELOPERS.md` / CI）改用 `npm install --legacy-peer-deps`。
- 测试环境备注：首次用 `--legacy-peer-deps` 安装 DSH 0.4 CLI 导致 `@deepseek-ai/dsh-session-data` 等 peer 包缺失、核心插件加载失败（本插件已加载并运行到 `apply`）；重新用正常 peer 解析装 CLI 后启动成功。验证脚本/临时依赖均在 `.tmp` 与隔离 `DSH_HOME` 内，未动用户 profile。
- 全量测试的 S-08 `EBUSY` 清理失败与本次改动无直接代码关联（未改该测试文件、未改同步引擎运行时代码）；单独运行该文件 13/13 通过。未在本轮扩大范围修该测试。

## 5 未验证 / 遗留

- 0.4 稳定版尚未在 npm 发布，只验证了 `0.4.0-alpha.1`。
- 未做 0.4 上的完整 UI 点击与全部功能交互（仅验证插件加载、host 路由、client bundle 被服务；设置页出现未逐项点验）。
- 未验证 `engines.node` 的关系说明（插件仍声明 `^22.19.0 || >=24.0.0`；0.4 宿主需 Node `^24.22.3 || >=26.13.1`）。
