# Walkthrough — issue #222 npm 脱敏 pack 文件名

> 状态：done

## 1 改动

- `src/core/local-plugin-pack.ts`：`parsePackOutput` 内抽出 `deterministic()` 复用既有 `safePackageFileFragment(expectedPkg).replace(/^@/,'').replace(/__/g,'-') + '-' + version + '.tgz'` 命名公式；JSON 数组/单对象与纯文本分支的 filename 若包含 npm 11 脱敏标记 `***` 时不用该名，直接返回确定性推导名；正常未脱敏 JSON/文本仍原样采用，空 stdout 仍返回 `null`，无可用信息的文本仍按约定推导；`packLocalPlugins` 调用面/返回类型/读文件与告警路径未改（推导名不存在仍 warning，不猜读目录里其他 `.tgz`）。更新该函数注释。
- `src/core/local-plugin-pack.test.ts`：新增 6 条 issue #222 回归（JSON 数组/单对象/混排日志 `***` → 真实 UUID 名；纯文本末行 `***` → 真实名；scoped UUID + 预发布版本回退；`packLocalPlugins` 假 exec 脱敏 JSON + 假 `readFile` 仅认真实 UUID 路径 → packed/rewritten/data 正确且 `warnings=[]`；脱敏纯文本同理；推导真实文件不存在时仍保留 warning 且只尝试真实路径）。既有全部用例保留。
- `CHANGELOG.md`：`## [Unreleased]` › `### 🐛 修复 · Fixed` 在 #221 条目后追加 #222 一条中英双语（保留统一页/#219/#220/#221 既有条目）。
- `docs/audits/agent-context-inventory.generated.md`：运行 `node scripts/audit-agent-context.mjs` 重生成后无 diff（当前文档口径已一致）。
- 未改 `src/core/local-plugin-host*.ts`（只 import/re-export `parsePackOutput`，缓存键按源路径/指纹/字节，不依赖 filename）、`docs/architecture/backup-restore.md`（无 npm pack 解析口径旧述）等；未 commit/push/暂存。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| 真实 npm 复现 | 系统 TEMP 临时包 `dsh-local-view-<uuid>` 版本 `1.0.0` 执行 `npm pack . --pack-destination <temp> --json`（npm 11.19.0 / node v24.13.0，临时目录已清理） | stdout `filename = "dsh-local-view-***-1.0.0.tgz"`、`name = "dsh-local-view-***"`；packDir 实际文件 `dsh-local-view-<uuid>-1.0.0.tgz`，确认 npm 11 `@npmcli/redact` 文件名脱敏 |
| 先红证据 | `node --test src/core/local-plugin-pack.test.ts`（实现前） | 新增用例失败：`parsePackOutput` 返回 `acme-dsh-local-view-***-2.3.4.tgz` 而非真实 UUID 名；`packLocalPlugins` 两条脱敏输出用例报 ENOENT warning（`1 !== 0`）；「真实文件不存在」用例实际读取的是 `\tmp\pack\dsh-local-view-***-1.0.0.tgz` 而非真实名 |
| 目标测试 | `node --test src/core/local-plugin-pack.test.ts` | **43 tests / 43 pass / 0 fail / exit 0** |
| 相关回归 | `node --test src/core/local-plugin-pack.test.ts src/core/local-plugin-host.test.ts src/adapters/plugins.test.ts` | **108 tests / 108 pass / 0 fail / exit 0** |
| 类型检查 | `npm run typecheck` | **exit 0** |
| 全量门 | `npm run check:all` | **exit 0**（含 shape/architecture/docs/css/layout/typecheck） |
| 计划守卫 | `node scripts/check-plans.mjs` | 51 个计划目录（archive 0）；OK，exit 0 |
| 文档盘点 | `node scripts/audit-agent-context.mjs` | 写入 119 文件，工作区无 diff |
| 全量测试（第一次） | `npm test`（系统 TEMP，后台运行） | `9534 tests / 9529 pass / 1 fail / 4 skipped / 339633ms / exit 1`；唯一失败为 `tests/check-plans.test.ts` 的「真实仓库：docs/plans 通过守卫」——运行期间本计划 task 已全勾而 walkthrough 状态暂为「进行中」（测试期间中间态，已改为 done）；复跑见下 |
| 全量测试（复跑） | `npm test`（系统 TEMP，后台运行） | **`9534 tests / 9530 pass / 0 fail / 4 skipped / 338306.9281ms / exit 0`**（无挂起） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 新测试覆盖 JSON 数组/单对象/混排日志、纯文本末行、scoped `@acme/...` 与预发布版本的 `***` 回退均得到真实确定性名；正常 JSON/文本、空输出返回 null、无法解析文本按约定推导的既有用例全部保留通过 |
| AC2 | PASS | `packLocalPlugins` 在假 exec 返回脱敏 JSON/文本、假 `readFile` 仅对真实 UUID 路径返回字节时成功 packed（data/`relativePath`/`rewritten` 正确、`warnings=[]`、`oversize=[]`）；先红时因 `***` 路径 ENOENT 出 warning，确认测试能拦住旧实现；推导文件不存在时仍只尝试真实名并保留 warning |
| AC3 | PASS | 目标 43/43、相关 108/108、`typecheck` exit 0、`check:all` exit 0、`check-plans` 51 目录 OK；全量 `npm test` exit 0（`9534 tests / 9530 pass / 0 fail / 4 skipped / 338306.9281ms`）；`git status` 仅本任务文件 + `.archify/` 原有未跟踪；暂存区空、remote GitHub |
| AC4 | PASS | 系统 TEMP 真实 npm 11 复现记录与单测假 exec 输出一致；CHANGELOG 与计划已同步，既有条目保留；inventory 重生成无 diff |

## 4 决策 / 偏差（Ruling）

- Ruling: 用 `filename.includes('***')` 作为 npm 11 脱敏判据并直接回退既有确定性命名公式（含 scoped 折叠），不删 `***` 拼接、不扫描 packDir — 最小稳健、不会错配其他插件/残留 tarball；合法 npm 包名不含 `*`，不会误伤正常文件名 — 代价是未来若 npm 改脱敏标记需同步判据与测试。
- Ruling: `parsePackOutput` 返回类型与 `packLocalPlugins` 调用面/告警逻辑保持不变 — 保持 host 导出与所有既有测试兼容；文件真不存在仍如实 warning — 代价是无额外恢复尝试（按设计不猜）。
- Ruling: 未改 `local-plugin-host*.ts` 与 `docs/architecture/backup-restore.md` — host 只 re-export/缓存不依赖 filename，相关文档无 npm pack 解析口径旧述 — 避免无谓扩大改动面。

## 5 未验证 / 遗留

- 未在真实 DSH 宿主里对安装/备份 UI 做端到端 UUID 插件打包验证；已用系统 TEMP 真 npm 11 复现 + 假 exec/假 readFile 单元测试覆盖。
- 全量 `npm test` 首跑仅因计划中间态（task 全勾但状态仍「进行中」）在 `check-plans` 测试 1 条失败；walkthrough 状态改为 done 后复跑已 exit 0（9534 / 9530 pass / 0 fail / 4 skipped）。
- `***` 判据依赖 npm 当前脱敏标记；若未来 npm 改变标记需同步。
