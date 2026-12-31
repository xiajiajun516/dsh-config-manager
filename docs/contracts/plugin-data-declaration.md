# `dsh.dataDirs` 协议（已外迁至独立仓库）

> 定位：对外数据格式与协议契约 ｜ 真源：src/schema/ 与 tests/conformance/ ｜ 最后核对：2026-12-27
>
> **语言 / Language**：中文 | [English](./plugin-data-declaration.en.md)
>
> **适用插件版本**：`dsh-config-manager@0.21.0`（支持协议版本 `dsh.dataDirsVersion = 1`、`2` 与 `3`）
>
> **本页为永久跳转页与参考实现附注。** `dsh.dataDirs` 公共协议的唯一权威来源已独立迁移至：
>
> - **规范正文（英文权威）**：https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/SPECIFICATION.md
> - **规范翻译（中文同步）**：https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/SPECIFICATION.zh-CN.md
> - **JSON Schema**：[`dsh-object.schema.json`](./dsh-object.schema.json) / [`plugin-data-declaration.schema.json`](./plugin-data-declaration.schema.json)（只读 vendored 副本，勿本地修改）
> - **独立离线校验 CLI（零依赖）**：`npx dsh-data-dirs validate [path/to/package.json]`（支持 `--strict` / `--json` / `--dsh-only`，覆盖 Schema 与静态语义）
> - **兼容性政策与安全模型**：[兼容性政策](https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/docs/compatibility.md) / [安全模型](https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/docs/security.md)
> - **语言无关一致性向量**：https://github.com/xiajiajun516/dsh-data-dirs/tree/v1.2.0/conformance
> - **兼容插件登记表**：https://github.com/xiajiajun516/dsh-data-dirs/blob/v1.2.0/ecosystem/compatible-plugins.md

## 本仓角色：Reference Consumer Implementation #1

`dsh-config-manager` 是 `dsh.dataDirs` 协议的消费者与参考实现之一，不单方面定义或推翻上游协议语义。本仓仅维护以下 **DCM 专属实现细节**：

| 维度 | `dsh-config-manager` 实现口径 |
|---|---|
| 上游锁定版本 | 见 [`dsh-data-dirs.upstream.json`](./dsh-data-dirs.upstream.json)（当前 `v1.2.0`，`supportedProtocolVersions: [1, 2, 3]`） |
| 协议 v3 能力 | `resolve.fromSetting` 严格限定在当前插件自己的设置命名空间内：DSH 的设置命名空间是 profile 插件条目 id（不保证等于 npm 包名），本仓按生效 patch 链（bundle → profile → home）中 `name` 归属该包的条目 id 解析候选，解析不到时回退包名；多个条目取值冲突时报 `resolve.ambiguous-namespace` 并回退声明 `path`；`consistency: "sqlite-wal"` 导出期通过 Node 内置 `node:sqlite` 做在线一致快照并跳过 `-wal`/`-shm` 碎片 |
| 分区映射 | `config` → `pluginData`；`assets` 及 `cache + backup: "take"` → `pluginAssets`；`customData` 独立归属用户规则 |
| 包内编码 | `osHome` 相对路径；`dshHome` 记 `@$/<rel>`（单元键 `@$<rel>`）；`absolute` 记 `//<abs>`；`manifest.areas[]` 记录归属元数据（见 [`bundle-format-v1.md`](./bundle-format-v1.md)） |
| 默认触发边界 | 默认不进入自动/定时备份，需用户在导出或定时备份分区树中显式勾选 |
| 规模与展示上限 | 单次扫描最多 `300` 个已安装依赖包；单包最多 `100` 个区域、全局最多 `500` 个区域；人类可读告警默认最多展开 `20` 条（超限均产结构化诊断） |
| 内置来源与漂移台账 | 可收集内置来源（`dsh-storages`、`ds-bot` 等）优先阴影自述声明（`overlap.shadowed`）；卸载残留由本地漂移台账保留提示 |
| 恢复与回滚边界 | 复用导入前快照（`createSnapshot`）、staging 与 `rollbackOnError`；目标路径须过本地白名单、`target-conflict` 与 `realpath` 围栏（无跨文件系统原子事务保证） |
| **私有扩展（非公共协议）** | 仅本地 `customData` 规则（`$DSH_HOME/dsh-config-manager/custom-data.json`）通过 `parseDeclaredAreas(..., { allowDirectAbsolutePath: true })` 允许 v2 顶层直接写绝对 `path`（见 [`custom-data.md`](./custom-data.md)）；插件 `package.json` 声明一律严格拒绝直接绝对路径 |
| 遗留运行时兼容模式（U4） | 离线 Schema / `check-plugin-data-declaration.mjs` / `dcm doctor` 对未知键与非法可选字段严格报 `error`；运行时当前维持既有 v1/v2 告警保留行为（安全收紧改进另行讨论） |

## 本仓防漂移与人工同步流程

1. 本仓**不 vendor Markdown 规范正文**，仅 vendor 只读机器产物（双 Schema 与 `tests/conformance/dsh-data-dirs-conformance/` JSON 向量）。
2. [`tests/conformance/dsh-data-dirs-upstream.test.ts`](../../tests/conformance/dsh-data-dirs-upstream.test.ts) 统一校验：vendored `sha256` 与 `dsh-data-dirs.upstream.json` 一致、双 Schema 字段集与 `KNOWN_DECLARED_AREA_KEYS` 对齐、上游三层向量与 3 个已发布外部插件回归。
3. **升级流程（仅人工 Sync PR）**：上游发布新 Tag → 覆盖同步 vendored 文件 → 更新 `dsh-data-dirs.upstream.json` 与本页链接 → 跑 `dsh-data-dirs-upstream.test.ts` + `npm run typecheck` + `npm test` + `npm run check:all` → 人工审查合并。
