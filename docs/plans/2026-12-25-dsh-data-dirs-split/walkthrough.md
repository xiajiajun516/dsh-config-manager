# Walkthrough：对接独立协议仓 `dsh-data-dirs`（`v1.0.0`）

> 状态：done

## 改动摘要

- **U1 = A 边界收敛**：`src/core/plugin-data-registry.ts` 的 `parseDeclaredAreas` 增加可选内部参数 `allowDirectAbsolutePath?: boolean`（默认 `false`），仅 `src/core/custom-data-rules.ts` 显式传 `true`；`scripts/check-plugin-data-declaration.mjs` 修正过时头注释，并在 `path` 本身非法时不再误报 `unused-without-env-or-resolve`。
- **机器产物 vendoring（U6）**：从 `xiajiajun516/dsh-data-dirs@v1.0.0`（`d2173151fcb72a3eac734297db986dc1440f1ecd`）同步锁定 13 个只读 JSON 文件（双 Schema + `conformance/` 向量），由 `docs/contracts/dsh-data-dirs.upstream.json` 记录 LF `sha256` 与 `supportedProtocolVersions: [1, 2]`。
- **统一防漂移与一致性守卫**：新增 `tests/conformance/dsh-data-dirs-upstream.test.ts`，一次性校验哈希锁、双 Schema 字段集对齐、`01-schema` / `02-static-semantics` / `03-resolution-and-safety` 纯逻辑向量、3 个已发布外部插件回归以及 U1 = A 边界。
- **极简跳转页与引用更新**：`docs/contracts/plugin-data-declaration(.en).md` 改写为永久跳转页 + DCM 参考实现说明；同步更新 `docs/contracts/{README,custom-data,plugin-data-reserved-root,bundle-format-v1,sync-channel-v1}.md`、`README(.zh-CN).md`、`DEVELOPERS.md`、`CHANGELOG.md` `[Unreleased]` 及 `docs/audits/agent-context-inventory.generated.md`。

## 验证证据

- `node --test tests/conformance/dsh-data-dirs-upstream.test.ts` → **6/6 pass**（176ms，exit 0）。
- 首次针对性测试（含 U1=A 与 `data-dirs-*`）发现 `scripts/check-plugin-data-declaration.mjs` 在 `invalid-path` 条目上误发 `declaration.unused-field` 警告，已修复并复验通过。
- `npm run typecheck` & `npm run typecheck:tests` → **exit 0**。
- `npm run check:all` → **exit 0**（`repo-shape` 17/17 OK、`depcruise` 901 modules 0 violations、`docs:lint` 323 files 0 issues、`doc-paths` 2549 refs 0 missing、`plans` 70 OK、`skills` 7 OK、`doc-versions` 7/0、`agents-budget` OK、`prose-duplication` OK、`audit-agent-context` OK、`check:css` 54/54、`check:layout` OK）。
- `npm test` → **9,012 tests: 9,008 pass / 0 fail / 4 skipped**；并行负载下 `shard-16` 触发 180s 超时（`src/core/host-schedulers/cache-cleanup.test.ts`），单独重跑该文件 **6/6 pass**（368ms，exit 0）。

## 验收标准判定

| AC | 状态 | 证据 |
|---|---|---|
| AC1 | PASS | `U1=A 边界回归` 断言插件 `package.json` 的 v2 顶层直接绝对 `path` 在 `parseDeclaredAreas` / `validateDeclarationManifest` / `inspectDeclaredManifest` 均报 `invalid-path` 且无 `declaration.unused-field` |
| AC2 | PASS | `U1=A 边界回归` 断言 `parseCustomDataRules` 仍接受 v2 顶层直接绝对 `path`（`root: 'absolute'`） |
| AC3 | PASS | `upstream lock` 断言 13 个 vendored 文件 LF `sha256` 全匹配且无未登记额外 JSON |
| AC4 | PASS | `dual schemas` 与 `conformance 01-schema` 通过（`dsh-wallpaper-engine@v1.5.5`、`dsh-mnemon@v1.0.5`、`dsh-warp-prism@v0.11.2` 零错误零告警） |
| AC5 | PASS | `conformance 01-schema`、`02-static-semantics`、`03-resolution-and-safety`（纯逻辑）全部通过 |
| AC6 | PASS | `typecheck` / `typecheck:tests` / `check:all` 均 exit 0；`npm test` 9008 pass / 0 fail（超时 shard 单测文件重跑 6/6 pass） |

## 未验证 / 遗留

- **Gate 3 正式锁定**：`dsh-data-dirs` 已发布正式 Release `v1.0.0`（`d2173151`），本分支已将 `dsh-data-dirs.upstream.json` 与全部跳转链接从 `v1.0.0-rc.1` 升级锁定至 `v1.0.0` 并重验通过。
- 未改动 DCM 运行时未知字段及非法 `backup`/`exclude`/`include` 兼容行为（U4=A）。
