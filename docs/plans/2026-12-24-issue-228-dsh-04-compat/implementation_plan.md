# issue #228：支持 DSH 0.4.x（implementation plan）

**Goal:** 放开 `engines.dsh` 与 16 条 DSH peer 上界到 `<0.5.0-0`，把 DSH devDependencies 升到 `0.4.0-alpha.1`，并用便携 Node 真实验证 `@deepseek-ai/dsh@0.4.0-alpha.1` 下插件能通过兼容闸并加载。

**依据：** issue #228；`docs/contracts/compat-matrix.md`；`docs/contributing/versioning.md`；适用规则见 `AGENTS.md`。用户 2026-12-24 确认默认组合：1A（上界 `<0.5.0-0`）/ 2A（便携 Node 真实验证）/ 3A（devDeps 升 0.4.0-alpha.1）/ 4A（小 API 差异在本 issue 适配）/ 5（独立分支等默认项）。

## 0 已核实事实

- `package.json` 的 `engines.dsh` 与 16 条 `@deepseek-ai/dsh*` peer 上界均为 `<0.4.0-0`；30 个 DSH devDeps 固定在 `0.3.0-rc.1`，`@deepseek-ai/cordis` 为 `4.2.0`、`@deepseek-ai/cordis-plugin-include` 为 `1.2.0`。
- npm 0.4 线当前只有 `0.4.0-alpha.1`（dist-tag `alpha`；`latest` 为 `0.3.0-rc.4`）；16 条 peer 包与 30 个 devDep 包在 `0.4.0-alpha.1` 均有发布。
- `@deepseek-ai/dsh@0.4.0-alpha.1` 要求 Node `^24.22.3 || >=26.13.1`；本机 Node `v24.13.0`，npm 上 `node@24.22.3` / `node@26.13.1` 可用。
- 0.4 兼容闸 `evaluatePluginCompatibility`（`@deepseek-ai/dsh-app-boot@0.4.0-alpha.1` `lib/index.js:1399-1458`）：存在 `engines.dsh` 时只看它（`semver.satisfies(runtime, range, { includePrerelease: true })`），忽略 peer；无 `engines.dsh` 时才逐条检查 dsh peer。
- 0.4 依赖 `@deepseek-ai/cordis ~4.2.2-alpha.3`，`dsh-app-boot` peer 还要求 `cordis-plugin-loader/include/group ~1.2.2-alpha.3`。
- 静态比对 `0.3.0-rc.1` → `0.4.0-alpha.1`：运行时使用的 `dsh-settings` / `dsh-credentials` / `dsh-home-paths` 类型与导出未变；`dsh-tools` 仅内部方法可见性变化（`defineTool` 仍在）；client 侧 `SlotMap` / `TranslateNS` / `PropsRuntime` / `settings.section` / `ctx.slots.inject` / `ctx.locale.register`/`bind` 仍在，`settings.section` slot 契约仅注释变化。真实验证仍需按 2A 做。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | `engines.dsh` 与 16 条 peer 上界改 `>=0.1.0-rc.6 <0.5.0-0` | 覆盖 0.4 全线（含预发布），避免 0.4 rc 再被拦；用户选 1A |
| 2 | 用便携 Node 24.22.3 在临时 `DSH_HOME` / 临时 profile 真实安装并启动 `dsh@0.4.0-alpha.1` | 用户选 2A；本机 Node 24.13.0 低于 0.4 要求；便携 Node 放 `.tmp`，不动系统 |
| 3 | 30 个 DSH devDeps 升到 `0.4.0-alpha.1`；`@deepseek-ai/cordis` 升 `4.2.2-alpha.3`、`@deepseek-ai/cordis-plugin-include` 升 `1.2.2-alpha.3`；重装并更新锁文件 | 用户选 3A；类型面与 0.4 对齐，避免 peer 冲突 |
| 4 | 真实验证若发现小 API 差异，在 #228 内适配；架构级破坏才停下报告 | 用户选 4A |
| 5 | `engines.node` 不改（插件自身仍兼容 Node 22.19+/24+） | DSH 0.4 的 Node 要求属于宿主；插件无需收窄 |

## 2 改动面

- `package.json`：`engines.dsh`、16 条 DSH peer 范围；30 个 DSH devDeps 与 cordis 相关 devDeps 版本。
- `package-lock.json`：npm install 重新解析（预期大 diff）。
- `tests/packaging-contract.test.ts`：`DSH_PEER_RANGE` → `>=0.1.0-rc.6 <0.5.0-0`；新增用 0.4 `evaluatePluginCompatibility` 对本插件 manifest 的兼容闸回归用例（0.4.0-alpha.1 / 0.3.0-rc.4 / 0.4.0-rc.1 兼容，1.0.0 拒绝）。
- 若 typecheck / 测试因 0.4 类型变化报错：最小适配（不删测试、不放宽守卫）。
- `docs/contracts/compat-matrix.md`：补 0.4 取证记录（兼容闸规则、Node 要求、API 比对结论）。
- `CHANGELOG.md`：`## [Unreleased]` 补 #228 中英条目。
- `docs/audits/agent-context-inventory.generated.md`：重生成。
- 文档面：`docs/contracts/compat-matrix.md`、`CHANGELOG.md`；计划三件套在本目录。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `engines.dsh` 与 16 条 DSH peer 范围均为 `>=0.1.0-rc.6 <0.5.0-0`；`tests/packaging-contract.test.ts` 通过 |
| AC2 | 用 0.4.0-alpha.1 的 `evaluatePluginCompatibility` 对本插件 manifest：runtime `0.4.0-alpha.1` / `0.3.0-rc.4` / `0.4.0-rc.1` 判为兼容（返回 undefined），`1.0.0` 被判定不兼容；有回归测试 |
| AC3 | 便携 Node `24.22.3` 的临时 `DSH_HOME`/临时 profile 中，`dsh@0.4.0-alpha.1` 安装本插件后能启动、插件未被兼容闸跳过（有日志/页面正向证据），并记录最小验证步骤与结果 |
| AC4 | 升级后 `npm run typecheck`、`npm test`、`npm run check:all`、`npm run build` 通过（失败则如实报告，不伪造通过） |
| AC5 | CHANGELOG / compat-matrix / 计划三件套同步；issue #228 回评论并更新标签/台账；独立分支提交（推送与 PR 按用户确认） |

## 4 边界 / 风险

- 0.4 仍是 alpha：真机证据只代表 `0.4.0-alpha.1`，不等于 0.4 稳定版。
- 便携 Node 与临时 DSH 安装都在 `.tmp`/临时 `DSH_HOME` 内，不动系统 Node、不动用户 web/desktop profile。
- devDeps 升级可能带来类型/测试失败或 peer 解析失败；不删测试、不放宽守卫，按真实差异适配或停下报告。
- `npm install` 的 TEMP/TMP 指向 `.tmp/buildtmp`；安装可能较慢，放后台并继续推进可并行任务。
- 若 0.4 临时启动需要额外初始化/认证，记录最小步骤与未验证项，不把未完成写成已验证。

## 5 非目标

- 不承诺支持 0.5.x（`<0.5.0-0` 故意挡住）。
- 不实现 DSH 0.4 的新特性或新 API 能力，只保证现有功能在 0.4 可加载/可用。
- 不 bump 版本号、不发版。
