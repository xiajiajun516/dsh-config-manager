# 对接独立协议仓 `dsh-data-dirs`（`v1.0.0-rc.1`）并收敛绝对路径边界

## 目标

将 `dsh-config-manager` 收敛为 [`xiajiajun516/dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs)（当前候选标签 `v1.0.0-rc.1`，commit `6d5a722e71d73e0e02deffe99fe5cb4b29a0a288`）的 **Reference Consumer Implementation #1**：消除绝对路径三方语义冲突（U1=A），停止在原仓维护第二份规范正文（U6），只 vendor 机器产物并以统一守卫测试锁死一致性。

## 依据

- 关联 Issue：#239
- 上游权威仓：`https://github.com/xiajiajun516/dsh-data-dirs`（`v1.0.0-rc.1`）
- 架构红线：`AGENTS.md`、`docs/architecture/core.md`、`docs/contributing/pr-workflow.md`
- 已确认决策：U1=A、U2=A、U3=A、U4=A、U5、U6（A+C 简化）、U7（分项审批）

## 非目标

- 不修改 `dsh-data-dirs` 仓库，不打正式 `v1.0.0` Tag，不发 GitHub Release（Gate 3）。
- 不合并本 PR，不在 Issue/Discussion 对外公告（Gate 4）。
- 不改变 DCM 运行时未知字段与错值 `backup`/`exclude`/`include` 的兼容行为（U4=A）。

## 已核实事实

- `src/core/plugin-data-registry.ts:2219-2239` 放宽了 v2 顶层直接绝对 `path`（`directAbs`），但未区分插件声明与本地 `customData` 规则，导致与 Schema 及规范正文冲突。
- `src/cli/doctor.ts:288-296` 与 `scripts/check-plugin-data-declaration.mjs:159` 对强制需要 `allowOutsideHome: true` 的直接绝对 `path` 同时发出 `declaration.unused-field` 警告，自相矛盾。
- `scripts/check-plugin-data-declaration.mjs:10-11` 头注释仍写着已废弃的 `parent` 引用/成环限制。

## 决策与理由

- **U1=A**：为 `parseDeclaredAreas` 增加内部选项 `allowDirectAbsolutePath?: boolean`（默认 `false`），仅 `src/core/custom-data-rules.ts` 显式传 `true`。
- **U6**：`docs/contracts/plugin-data-declaration(.en).md` 改写为永久极简跳转页 + DCM 参考实现说明；仅 vendor 双 Schema 与 `conformance/` JSON 向量，不 vendor Markdown。
- **防漂移**：`docs/contracts/dsh-data-dirs.upstream.json` 记录 `sha256`、`tag`、`commit`、`supportedProtocolVersions: [1, 2]`；`tests/conformance/dsh-data-dirs-upstream.test.ts` 统一检查哈希、字段集对齐与向量行为。

## 改动面

- 代码：`src/core/plugin-data-registry.ts`、`src/core/custom-data-rules.ts`、`scripts/check-plugin-data-declaration.mjs`（仅注释）
- 测试：`tests/conformance/dsh-data-dirs-upstream.test.ts`、vendored `tests/conformance/dsh-data-dirs-conformance/**`
- 机器产物：`docs/contracts/plugin-data-declaration.schema.json`、`docs/contracts/dsh-object.schema.json`、`docs/contracts/dsh-data-dirs.upstream.json`
- 文档面：docs/contracts/plugin-data-declaration(.en).md、docs/contracts/README.md、docs/contracts/custom-data.md、docs/contracts/plugin-data-reserved-root.md、docs/contracts/bundle-format-v1.md、docs/contracts/sync-channel-v1.md、README.md、README.zh-CN.md、DEVELOPERS.md、CHANGELOG.md

## 验收标准

- AC1：插件 `package.json` 中的 v2 顶层直接绝对 `path` 在 `parseDeclaredAreas`、`validateDeclarationManifest`、`inspectDeclaredManifest` 中均被拒绝（`invalid-path`），且无误导的 `declaration.unused-field` 警告。
- AC2：`parseCustomDataRules` 仍接受 v2 顶层直接绝对 `path`（配 `allowOutsideHome: true` + `id`）。
- AC3：`docs/contracts/dsh-data-dirs.upstream.json` 与全部 vendored 文件 `sha256` 一致，且无未登记的额外 `.json` 文件。
- AC4：双 Schema 字段集与 `KNOWN_DECLARED_AREA_KEYS` 对齐；3 个已发布外部插件（`dsh-wallpaper-engine@v1.5.5`、`dsh-mnemon@v1.0.5`、`dsh-warp-prism@v0.11.2`）零错误零告警通过。
- AC5：`01-schema`、`02-static-semantics` 及 `03-resolution-and-safety` 纯逻辑向量在 DCM 参考实现上全部通过。
- AC6：`npm run typecheck`、`npm test`、`npm run check:all` 全部 exit 0；PR 已创建且未合并。

## 边界与风险

- 仅收敛 `directAbs` 调用边界，不触碰其余 `plugin-data-registry.ts` / `adapters/plugin-data.ts` 逻辑。
- `.gitattributes` 已强制 `eol=lf`，vendored 文件先规范为 LF 再算 `sha256`，防止 Windows/Linux CI 哈希漂移。
- 当前锁定的上游版本为候选标签 `v1.0.0-rc.1`；待 Gate 3 打正式 `v1.0.0` 后需同步锁定正式 tag。
