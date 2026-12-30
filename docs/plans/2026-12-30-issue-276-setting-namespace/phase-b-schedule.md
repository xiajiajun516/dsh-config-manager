# 阶段 B 排期：`resolve.dirname`（需上游协议 v4）

> 定位：issue #276 卡点 2 的排期与依赖说明；本文件只排期，不在本轮实现 `resolve.dirname`。
> 关联：`implementation_plan.md`（阶段 A）、上游规范 <https://github.com/xiajiajun516/dsh-data-dirs>。

## 1 为什么必须等上游

- `resolve.dirname` 是 `dsh.dataDirs` 公共协议的**新增字段**；现行 v3 的 JSON Schema 对未知字段严格（`additionalProperties: false`），且 `docs/contracts/plugin-data-declaration.md:21-34` 明确本仓不单方面扩展公共协议（仅 `customData` 私有直接绝对路径例外）。
- 不先改协议就允许 `resolve.dirname`，会让声明在 Schema / `npx dsh-data-dirs validate` / `dcm doctor` 三端分叉，并破坏「协议版本门禁」。
- 上游按「新字段 → 新版本」治理（v2 加 `root`、v3 加 `fromSetting`/`consistency`），因此 `resolve.dirname` 应进 **v4**。

## 2 依赖与 Gate

| Gate | 内容 | 当前状态 |
|---|---|---|
| G1 上游提案 | 在 `xiajiajun516/dsh-data-dirs` 开 issue/PR：协议 v4 + `resolve.dirname` 语义、Schema、conformance 向量、中英文规范同步 | 已提交 [dsh-data-dirs#19](https://github.com/xiajiajun516/dsh-data-dirs/issues/19)（Draft，等维护者讨论/排期；与同批 v4 候选 #14、#15 统一编排） |
| G2 上游发布 | 上游合并并打 tag（如 `v1.3.0`，含 `supportedProtocolVersions: [1,2,3,4]`） | 阻塞 |
| G3 DCM 同步 PR | 本仓按「人工 Sync PR」流程覆盖 vendored schema / conformance / `upstream.json`，更新协议版本门禁 | 阻塞于 G2 |
| G4 运行时实现 | 本仓解析 `resolve.dirname` 并在 `applyPosition` 套用父目录变换 | 阻塞于 G3 |

## 3 上游 v4 提案要点（B0 交付物）

1. **字段**：`resolve` 两种形态都允许可选 `resolve.dirname: true`（严格布尔 true 生效；false/缺省 = 关闭；非布尔按非法字段告警并忽略）。仅在 `dsh.dataDirsVersion >= 4` 合法；v1–v3 出现时按未知字段/版本门禁处理（如 `dirname-requires-v4`）。
2. **语义**：仅当值来自 `resolve` 且读取与字符串校验成功后，对路径取父目录作为区域根；之后沿用现有 `osHome`/`dshHome`/`absolute` 归类、`allowOutsideHome`、禁区与禁认领校验。`env` 覆盖与失败回退到声明 `path` 时不施加变换。
3. **边界**：裸文件名、家目录根、盘根、文件系统根等无合法父目录的值 → `resolve.invalid-value` 并回退声明 `path`。
4. **布局示例**：memory-palace —— `path: ".deepseek-harness"`、`resolve: { fromSetting: "userMemoryPath", dirname: true }`、`include: ["MEMORY.md", "rules/*.md"]`、显式 `id`；`userMemoryPath` 指向 `~/.deepseek-harness/MEMORY.md` 时区域根为 `~/.deepseek-harness`。
5. **一致性**：`include`/`exclude` 仍相对派生后的区域根；`id` 保持跨路径变化的勾选身份。

## 4 DCM 侧改动清单（G2 之后）

- `src/core/plugin-data/types.ts`：`DATA_DIRS_PROTOCOL_VERSION = 4`、`SUPPORTED_DATA_DIRS_VERSIONS = [1,2,3,4]`、`isSupportedDataDirsVersion`、`PluginDataResolve` 增加 `readonly dirname?: true`。
- `src/core/plugin-data/declared-parser.ts`：`resolve.dirname` 只在 v4 接受；v1–v3 按未知字段告警；非 true 告警并忽略。
- `src/adapters/plugin-data/resolve-reader.ts`：resolve 值 → `parentDirOfResolvedPath()` → `resolveAreaPosition()`；变换拒绝（无父目录）按 `invalid-value` 处理。
- `src/cli/doctor.ts`、`scripts/check-plugin-data-declaration.mjs`、`docs/contracts/plugin-data-declaration.schema.json` / `dsh-object.schema.json`（vendored）：v4 版本门禁与 `dirname-requires-v4`。
- `docs/contracts/dsh-data-dirs.upstream.json` 与 conformance 向量（同步 sha 与 tag/commit）。
- `docs/contracts/plugin-data-declaration.md`、`.en.md`、`CHANGELOG.md`、`docs/plans/` 新计划目录三件套。

## 5 测试矩阵（G4 验收）

- memory-palace 真实布局：`fromSetting` 返回 `~/.deepseek-harness/MEMORY.md` + `dirname: true` → 收集 `MEMORY.md` 与 `rules/*.md`。
- 无 `dirname` 时行为不变（目录型配置值仍是区域根）。
- 主目录外路径 + `allowOutsideHome: true` + `id` 正常；未授权 → `position.not-allowed` 不回退。
- `~/x`、`D:/x`、裸 `file.md` → `resolve.invalid-value` 回退声明 `path`。
- v3 声明写 `resolve.dirname` → 不被当作有效字段（告警，区域仍按 `path`/原 resolve 工作）。
- 失败回退 `path` 与 `env` 覆盖不受 `dirname` 影响。
- 全量 `npm run check:all` 0 违规。

## 6 相对排期（Gate 驱动，不以日历承诺）

| 阶段 | 预计投入 | 前置 | 产出 |
|---|---|---|---|
| B0 上游提案 | 0.5 人日 | 用户确认发起 | 上游 issue/PR（规范 + Schema + 向量草稿） |
| B1 vendored 同步 | 0.5–1 人日 | G2 | 新 schema/向量/upstream.json、协议版本门禁更新 |
| B2 运行时与解析 | 0.5–1 人日 | G3 | `dirname` 解析与位置变换、单测 |
| B3 端到端与门禁 | 0.5 人日 | B2 | memory-palace 布局 e2e、doctor 校验器、`check:all` |
| B4 插件侧跟进 | 独立 | B3 + DCM 发版 | memory-palace 升 v4 声明（issue #276 卡点 2 闭环） |

## 7 风险与回退

- 上游拒绝新增字段：按契约不能私加；备选只能是插件侧新增目录型配置键（双键漂移）或 v2 静态声明（漏备自定义路径），均不根治 —— 需重新与用户确认方案。
- 上游 v4 语义变化（如采用 `resolve.base: "parent"` 而非布尔）：DCM 跟随上游命名，不在本仓另起别名。
- vendored 同步失败/sha 不一致：`tests/conformance/dsh-data-dirs-upstream.test.ts` 会拦截，禁止手改 vendored 文件。
