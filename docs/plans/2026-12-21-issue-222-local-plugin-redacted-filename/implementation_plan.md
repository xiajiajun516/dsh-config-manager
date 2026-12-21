# issue #222：npm 11 脱敏 pack 文件名导致 UUID 本地插件被漏打包

**Goal:** 修复 GitHub issue #222：npm 11 在 `npm pack --json` / 文本输出中把 UUID 形文件名脱敏为 `***` 时，`parsePackOutput` 不再把它当成真实文件名，而是按现有 `safePackageFileFragment` 命名约定推导真实 tarball 名，使 `packLocalPlugins` 能读到真实产物而不是 `ENOENT` 后跳过该插件；正常（未脱敏）输出行为不变。

**依据：** 规划队长派工（2026-12-21，Timeline tree=tree-8586cd6bc24be258 / tasks=implement）；适用规则 `AGENTS.md`、`docs/plans/README.md`、`docs/architecture/backup-restore.md`。

## 0 已核实事实

- `src/core/local-plugin-pack.ts:295-321` 的 `parsePackOutput(stdout, expectedPkg, version): string | null`：
  - JSON 路径（`--json` 数组 `/` 单对象）只要 `filename` 是非空字符串就立即 `return filename`（`:308`）；
  - 纯文本路径只要末行 `.tgz` 就立即 `return last`（`:317`）；
  - 确定性回退（`:319-320`）：`safePackageFileFragment(expectedPkg).replace(/^@/,'').replace(/__/g,'-') + '-' + version + '.tgz'`，只在前面都没返回时执行。
- `src/core/local-plugin-pack.ts:408-415`：`packLocalPlugins` 取 `parsePackOutput(...)` 的 filename，`path.join(opts.packDir, filename)` 后 `readFile`；读到 `***` 名会 ENOENT（被外层 catch 成该插件 warning，静默漏掉 tarball）。
- `src/core/local-plugin-host.ts:16,472` 只 import/re-export `parsePackOutput`，缓存键按源路径 / 指纹 / 字节，不依赖输出 filename；本修复无需改 host 文件。
- 本机实测（npm 11.19.0 / node v24.13.0，系统 TEMP 临时包 `dsh-local-view-<uuid>` 版本 1.0.0）：`npm pack . --pack-destination <temp> --json` stdout 的 `filename` 为 `dsh-local-view-***-1.0.0.tgz`、`name` 为 `dsh-local-view-***`，而 packDir 实际文件是 `dsh-local-view-<uuid>-1.0.0.tgz`；确认根因是 npm 的 `@npmcli/redact` 文件名脱敏，不是插件源文件缺失。
- 既有 `src/core/local-plugin-pack.test.ts` 含 `parsePackOutput`（正常 JSON 数组/单对象/混排日志/纯文本/空/无法解析）与 `packLocalPlugins`（假 exec 正常/失败/超限/mkdir/直读 `.tgz`/混合）用例，均需保留。

## 1 决策

| # | 决策 | 理由 |
|---|---|---|
| 1 | 抽出内部 `deterministicPackFilename(expectedPkg, version)` 复用现有回退公式；`parsePackOutput` 在 JSON filename 或纯文本末行包含 `***`（npm 脱敏标记）时不再采用，返回确定性推导名 | 最小稳健；不猜目录里任意 `.tgz`、不删除 `***` 拼接、不改变导出包格式与归档内命名 |
| 2 | 正常未脱敏 JSON/文本分支行为逐字不变；空 stdout 仍返回 `null`；无法解析文本仍按约定推导；返回类型保持 `string \| null`，`packLocalPlugins` 调用面不变 | 保持既有 API 兼容；`parsePackOutput` 导出给 host/测试不变 |
| 3 | `packLocalPlugins` 不改逻辑：仍用推导名 `path.join(packDir, filename)` `readFile`，若真实文件名也不存在则仍走既有 warning（不吞错、不猜读其他文件） | 防止错配其他插件/旧残留 tarball；让缺文件仍如实告警 |
| 4 | 仅改 `src/core/local-plugin-pack.ts` 与其测试、计划、`CHANGELOG.md`；不修改 `local-plugin-host*.ts`（缓存不依赖 filename） | 最小改动，避免无谓碰相邻模块 |
| 5 | `CHANGELOG.md` Unreleased › Fixed 追加一条中英双语（issue #222）；计划三件套落 `docs/plans/2026-12-21-issue-222-local-plugin-redacted-filename/`；文档改动后按需重生成 `docs/audits/agent-context-inventory.generated.md`（派生文件） | 用户可见修复同轮记录；保持文档与生成物一致 |

## 2 改动面

- `src/core/local-plugin-pack.ts`：新增内部确定性命名 helper；`parsePackOutput` 对含 `***` 的 JSON/文本 filename 回退该 helper；更新函数注释说明 npm 11 脱敏。
- `src/core/local-plugin-pack.test.ts`：新增回归（JSON 数组含 `***`、单对象含 `***`、混排日志 JSON 含 `***`、纯文本末行含 `***`、scoped 包名含 `***`、正常 JSON/文本不变、`packLocalPlugins` 假 exec 返回脱敏 JSON/文本 + 假 `readFile` 只认识真实 UUID 文件名 → `packed` 成功且 `warnings=[]`、`relativePath`/`rewritten` 正确；保留既有全部用例）。
- 文档面：`docs/plans/2026-12-21-issue-222-local-plugin-redacted-filename/` 三件套、`CHANGELOG.md`（如文档守卫要求则重生成 `docs/audits/agent-context-inventory.generated.md`）。

## 3 验收标准

| AC | 判据 |
|---|---|
| AC1 | `parsePackOutput` 对 JSON 数组/单对象/混排日志与纯文本末行中 `filename` 含 `***` 的输出，按 `expectedPkg`/`version` 推导出真实 npm 命名（含 UUID 保留、scoped `@scope/name` → `scope-name`、版本非法字符折叠沿用既有公式），绝不返回含 `***` 的名字；正常未脱敏 JSON/文本、空输出返回 null、无法解析文本按约定推导等旧行为不变 |
| AC2 | `packLocalPlugins` 在假 `exec` 返回脱敏 JSON（及文本）输出、假 `readFile` 仅对真实 UUID 文件返回字节时成功产出 `packed`（data 正确、`relativePath = local-plugins/<name>.tgz`、`rewritten[plugin.name]` 正确）、`warnings=[]`、`oversize=[]`；旧实现会在 `***` 路径 ENOENT 失败（先红证据）；若推导名仍读不到则仍走原有 warning 不吞错 |
| AC3 | 既有 `local-plugin-pack.test.ts` 全部用例与相关 `local-plugin-host*)` 测试不回归；`npm run typecheck`、`node scripts/check-plans.mjs`、`npm run check:all` exit 0；相关文档守卫通过；全量 `npm test`（系统 TEMP）exit 0 并记录 tests/pass/fail/skipped/耗时 |
| AC4 | 系统 TEMP 真实 npm 11 `npm pack --json` 复现记录了脱敏现象（本计划已记录一次），实现后在假 exec 单测与真实 `parsePackOutput` 行为对上；文档/CHANGELOG 同步且不破坏既有条目 |

## 4 边界 / 风险

- `***` 是 npm 脱敏标记；合法 npm 包名/文件名不允许 `*`，故含 `***` 的 filename 可作为脱敏判据，不担心误伤正常包（若未来 npm 改变脱敏标记需同步判据与测试）。
- 确定性命名对 scoped 包沿用 `safePackageFileFragment` 的既有 `@scope__name → scope-name` 规则；若某包名含多个下划线，npm 实际命名与该公式的既有边界未在本 issue 改变（原兜底即同一公式）。
- 不扫描 packDir 猜测 tarball：规避多插件/旧残留错配风险；推导名不存在时保留既有 warning。
- 真实 npm 复现只在系统 TEMP 临时目录进行并清理；不改主仓；不运行其它 issue 文件；全量 `npm test` 按派工在后台跑并记录数字。

## 5 非目标

- 不改 npm / 宿主脱敏行为、不改导出包格式、不改 `local-plugin-host` 缓存语义、不改其它 issue/功能文件。
- 不修复与 npm pack 文件名解析无关的本地插件打包/导入路径；不提交/推送/暂存。
