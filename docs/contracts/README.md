# docs/contracts/ — 对外契约

回答「**外部要照着实现什么**」。改这里的任何格式行为必须同步文档并重跑 `tests/conformance/`（规则在 `AGENTS.md`）。

| 文档 | 契约面 |
|---|---|
| `bundle-format-v1.md` | 备份包（config.zip）v1 的 ZIP 布局、manifest 字段、分区语义、加密与向前兼容 |
| `bundle-manifest.schema.json` | manifest 的机器可读 schema（上一份的配套文件，非 md） |
| `sync-channel-v1.md` | 同步通道的索引/快照/能力矩阵 |
| `sync-v2-api-v1.md` | Sync 2.0 数据面与执行 API（9 条 `/sync/v2/*` 端点、统一信封、账本与冲突契约） |
| `sync-v2-error-map.md` | 宿主错误应答 → 客户端可判别形状（423 锁家族拆 `retryable-now` / `blocked` 两档、未知 code fail-closed、`kind`/`bodyKind` 全集、判定顺序与禁止压平项） |
| `market-index-v1.md` | 第三方市场仓库 `index.json` 的字段、校验规则与安全边界 |
| `plugin-data-declaration.md` | `dsh.dataDirs` 协议跳转页与本仓 Reference Consumer #1 实现说明（权威规范已迁至 [`xiajiajun516/dsh-data-dirs`](https://github.com/xiajiajun516/dsh-data-dirs)） |
| `plugin-data-declaration.en.md` | 上一份的英文版跳转页与参考实现说明（English redirect & consumer notes） |
| `plugin-data-declaration.schema.json` | 上游 `schema/data-dirs.schema.json` 的只读 vendored 副本（`dataDirs` 数组 Schema，勿本地修改） |
| `dsh-object.schema.json` | 上游 `schema/dsh-object.schema.json` 的只读 vendored 副本（`dsh` 对象 Schema，含版本与 `root` 联动） |
| `dsh-data-dirs.upstream.json` | 上游 `dsh-data-dirs` 版本与全部 vendored 机器产物 `sha256` 锁定文件 |
| `custom-data.md` | 用户自定义数据分区 `customData` 的规则文件、协议复用、导出/同步（含 `@abs` 授权）契约（issue #179） |
| `plugin-data-reserved-root.md` | `$DSH_HOME/plugin-data/<pkg>/` 预留根的目录形状、包名校验、身份与兼容边界（DSH 尚未落地） |
| `headless-consumption.md` | 无 UI 消费契约：`/core` `/schema` `/client` 导出面与宿主注入要求 |
| `compat-matrix.md` | DSH 版本兼容矩阵（host 服务 / client 包 / peer / engines）与升级风险 R1–R15、M1–M8 |
| `disk-delete-api-v1.md` | 环境 › 空间「按区整块删除」宿主接口：14 区目录/语义、preview/apply、planId、错误码、locks/transactions/sync 安全边界 |

## 加一条

- 只有当**仓外的人需要照着实现**时才新建契约；仓内实现细节写 `docs/architecture/`。
- 文件名带版本后缀（`-v1`）表示不可静默变更；不兼容改动 = 新文件 + 旧文件标「已被 vN 取代」。
- 文首必须有一行版本声明（照抄 `docs/contracts/compat-matrix.md` 顶部那行的写法）；`check-doc-versions.mjs` 会把它钉成当前版本。

## 不变量

- 契约与代码同轮改；`tests/conformance/` 是契约的可执行副本。
- 缺口不写进契约里当承诺：缺口在 `docs/known-issues/known-gaps.md`。
